import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { makeProject, startServer, type Fixture, type RunningServer } from "../helpers/project.js";
import type { FilesListing, FilesScopeInfo } from "../../src/core/files.js";
import type { TrashEntry } from "../../src/core/trash.js";
import { projectContext } from "../../src/core/projects.js";
import { clipboard } from "../../src/core/clipboard.js";
import { createPairCode, redeemPairCode } from "../../src/core/devices.js";
import { mayCopyFiles } from "../../src/server/api/files.js";
import { agentFilesContext } from "../../src/core/chat/sessions.js";

/**
 * Files over the HTTP API: the workspace root and a project's own root,
 * upload (a taken name gets " (2)"), folders, the raw file served
 * sandboxed, moves, paths that try to leave the root, delete to the trash
 * and back, a big file kept out of git, and the context agents get.
 */
describe("files API", () => {
  let fx: Fixture;
  let srv: RunningServer;
  let origin: string;
  const headers = () => ({ "content-type": "application/json", origin });
  const send = (p: string, method: string, body?: unknown) =>
    fetch(srv.url + p, { method, headers: headers(), body: body === undefined ? undefined : JSON.stringify(body) });
  const upload = (scope: string, dir: string, name: string, body: BodyInit) =>
    fetch(`${srv.url}/api/files/upload?scope=${encodeURIComponent(scope)}&path=${encodeURIComponent(dir)}`, {
      method: "POST",
      headers: { origin, "x-file-name": encodeURIComponent(name), "content-type": "application/octet-stream" },
      body,
    });
  const list = async (scope: string, dir = ""): Promise<FilesListing> =>
    (await fetch(`${srv.url}/api/files/list?scope=${encodeURIComponent(scope)}&path=${encodeURIComponent(dir)}`)).json();
  const ws = (rel = "") => path.join(fx.root, "kraftwerk-data/files", rel);

  before(async () => {
    fx = await makeProject();
    srv = await startServer(fx);
    origin = new URL(srv.url).origin;
    assert.equal((await send("/api/settings", "PUT", { projects: { enabled: true } })).status, 200);
    assert.equal((await send("/api/projects", "POST", { title: "Relaunch", slug: "relaunch" })).status, 201);
  });
  after(async () => {
    await srv.close();
    await fx.cleanup();
  });

  it("lists the roots: the workspace first, then each project", async () => {
    const { scopes } = (await (await fetch(srv.url + "/api/files")).json()) as { scopes: FilesScopeInfo[] };
    assert.deepEqual(scopes.map((s) => [s.scope, s.label, s.root, s.count]), [
      ["workspace", "Workspace", "kraftwerk-data/files", 0],
      ["project:relaunch", "Relaunch", "kraftwerk-data/projects/relaunch/files", 0],
    ]);
    assert.deepEqual((await list("workspace")).entries, [], "an empty root lists as empty");
  });

  it("upload and folders: a taken name gets a suffix, folders come first", async () => {
    assert.equal((await send("/api/files/folder", "POST", { scope: "workspace", path: "brand" })).status, 201);
    let r = await upload("workspace", "brand", "logo.svg", "<svg xmlns='http://www.w3.org/2000/svg'/>");
    assert.equal(r.status, 201, await r.clone().text());
    r = await upload("workspace", "brand", "logo.svg", "<svg/>");
    assert.equal(((await r.json()) as { name: string }).name, "logo (2).svg");
    await upload("workspace", "", "notes.md", "# hi");
    const root = await list("workspace");
    assert.deepEqual(root.entries.map((e) => [e.name, e.type]), [["brand", "dir"], ["notes.md", "file"]]);
    assert.equal(root.entries[0].count, 2);
    const brand = await list("workspace", "brand");
    assert.deepEqual(brand.entries.map((e) => e.path), ["brand/logo (2).svg", "brand/logo.svg"]);
    assert.equal(brand.entries[1].mime, "image/svg+xml");
    assert.equal((await send("/api/files/folder", "POST", { scope: "workspace", path: "brand" })).status, 400, "exists");
  });

  it("serves a file sandboxed, inline or as a download", async () => {
    const r = await fetch(`${srv.url}/api/files/raw?scope=workspace&path=brand/logo.svg`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("content-type"), "image/svg+xml");
    assert.equal(r.headers.get("content-security-policy"), "sandbox");
    assert.match(r.headers.get("content-disposition") ?? "", /^inline;/);
    assert.match(await r.text(), /<svg/);
    const d = await fetch(`${srv.url}/api/files/raw?scope=workspace&path=notes.md&download=1`);
    assert.match(d.headers.get("content-disposition") ?? "", /^attachment; filename\*=UTF-8''notes\.md$/);
    assert.equal((await fetch(`${srv.url}/api/files/raw?scope=workspace&path=missing.pdf`)).status, 404);
  });

  it("refuses paths that leave the root or touch hidden files", async () => {
    for (const p of ["../kraftwerk.yml", "brand/../../x", ".gitignore", "/etc/passwd"]) {
      const r = await fetch(`${srv.url}/api/files/raw?scope=workspace&path=${encodeURIComponent(p)}`);
      assert.ok(r.status === 400 || r.status === 404, `${p}: ${r.status}`);
    }
    assert.equal((await upload("workspace", "../..", "evil.txt", "x")).status, 400);
    assert.equal((await fetch(`${srv.url}/api/files/list?scope=project:nope`)).status, 404);
    assert.equal((await fetch(`${srv.url}/api/files/list?scope=bogus`)).status, 400);
  });

  /** A link inside the folder that leads out of it (a clone's committed link to ~/.ssh) is not one of its files. */
  it("does not follow a link out of the root: not to read, not to list, not to write", async () => {
    const outside = path.join(fx.root, "outside");
    await mkdir(outside, { recursive: true });
    await writeFile(path.join(outside, "private.txt"), "secret\n");
    await mkdir(ws(), { recursive: true });
    await writeFile(ws("plain.txt"), "plain\n");
    await symlink(path.join(outside, "private.txt"), ws("link.txt"));
    await symlink(outside, ws("linked"));
    await symlink(ws("plain.txt"), ws("alias.txt"));
    await symlink(path.join(outside, "not-there-yet.txt"), ws("dangling.txt"));
    const raw = (p: string) => fetch(`${srv.url}/api/files/raw?scope=workspace&path=${encodeURIComponent(p)}`);
    try {
      for (const p of ["link.txt", "linked/private.txt", "dangling.txt"]) {
        const r = await raw(p);
        assert.ok(r.status === 400 || r.status === 404, `${p}: ${r.status}`);
        assert.doesNotMatch(await r.text(), /secret/);
      }
      const names = (await list("workspace")).entries.map((e) => e.name);
      assert.ok(!names.includes("link.txt") && !names.includes("linked") && !names.includes("dangling.txt"), names.join(", "));
      assert.equal((await fetch(`${srv.url}/api/files/list?scope=workspace&path=linked`)).status, 400);
      assert.equal((await upload("workspace", "linked", "new.txt", "x")).status, 400);
      assert.ok(!existsSync(path.join(outside, "new.txt")), "nothing was written outside");
      assert.equal((await send("/api/files/move", "POST", { scope: "workspace", from: "plain.txt", to: "linked/moved.txt" })).status, 400);
      assert.ok(existsSync(ws("plain.txt")) && !existsSync(path.join(outside, "moved.txt")));
      // A link that stays inside the root is an ordinary file.
      assert.ok(names.includes("alias.txt"));
      assert.equal(await (await raw("alias.txt")).text(), "plain\n");
    } finally {
      for (const n of ["link.txt", "linked", "alias.txt", "dangling.txt", "plain.txt"]) await rm(ws(n), { force: true });
    }
  });

  it("a project's files live in its own folder; moves stay inside the scope", async () => {
    await upload("project:relaunch", "briefing", "brief.pdf", "%PDF-1.4");
    assert.ok(existsSync(path.join(fx.root, "kraftwerk-data/projects/relaunch/files/briefing/brief.pdf")));
    assert.equal((await send("/api/files/move", "POST", { scope: "project:relaunch", from: "briefing/brief.pdf", to: "archive/brief-v1.pdf" })).status, 200);
    assert.deepEqual((await list("project:relaunch", "archive")).entries.map((e) => e.name), ["brief-v1.pdf"]);
    assert.equal((await send("/api/files/move", "POST", { scope: "project:relaunch", from: "archive", to: "archive/inner" })).status, 400);
  });

  it("delete goes to the trash, mirrored under trash/files, and comes back", async () => {
    assert.equal((await send("/api/files?scope=workspace&path=brand/logo.svg", "DELETE")).status, 200);
    assert.ok(!existsSync(ws("brand/logo.svg")));
    const trash = ((await (await fetch(srv.url + "/api/trash")).json()) as { entries: TrashEntry[] }).entries;
    const e = trash.find((x) => x.kind === "files")!;
    assert.equal(e.id, "files/workspace/brand/logo.svg");
    assert.equal(e.file, "logo.svg");
    assert.equal(e.from, "kraftwerk-data/files/brand/logo.svg");
    assert.equal((await send("/api/trash/restore", "POST", { id: e.id })).status, 200);
    assert.match(await readFile(ws("brand/logo.svg"), "utf8"), /<svg/);
    // A whole folder too.
    assert.equal((await send("/api/files?scope=project:relaunch&path=archive", "DELETE")).status, 200);
    assert.ok(((await (await fetch(srv.url + "/api/trash")).json()) as { entries: TrashEntry[] }).entries.some((x) => x.id === "files/projects/relaunch/archive"));
  });

  /** The clipboard is stood in for: the tests leave the person's own alone. */
  it("copy: a file goes on the Mac's clipboard, for the browser on that Mac only, and never one from outside the root", async () => {
    const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
    const as = (value: NodeJS.Platform) => Object.defineProperty(process, "platform", { ...platform, value });
    const real = clipboard.putFile;
    const put: string[] = [];
    clipboard.putFile = async (abs) => void put.push(abs);
    const outside = path.join(fx.root, "copy-secret.txt");
    await writeFile(outside, "secret\n");
    await mkdir(ws("offers"), { recursive: true });
    await writeFile(ws("offers/it's an \"offer\".pdf"), "%PDF-1.4\n");
    await symlink(outside, ws("copy-link.txt"));
    const file = { scope: "workspace", path: "offers/it's an \"offer\".pdf" };
    const copy = (body: unknown, more: Record<string, string> = {}) =>
      fetch(`${srv.url}/api/files/copy`, { method: "POST", headers: { ...headers(), ...more }, body: JSON.stringify(body) });
    try {
      as("darwin");
      assert.equal((await list("workspace")).clipboard, true);
      assert.equal((await copy(file)).status, 200);
      assert.deepEqual(put.splice(0), [ws(file.path)]);

      for (const p of ["copy-link.txt", "../../copy-secret.txt", outside, ".gitignore", "offers", "missing.pdf", ""]) {
        const r = await copy({ scope: "workspace", path: p });
        assert.ok(r.status === 400 || r.status === 404, `${p}: ${r.status}`);
      }
      assert.equal((await copy(file, { origin: "http://localhost:3000" })).status, 403, "another site's page");

      // A paired phone reads the files, and has no say over this machine's clipboard.
      const proxied = { "x-forwarded-for": "10.0.0.9" };
      assert.equal((await copy(file, proxied)).status, 401);
      const phone = { ...proxied, authorization: `Bearer ${(await redeemPairCode((await createPairCode()).code, "a phone")).token}` };
      assert.equal((await copy(file, phone)).status, 403);
      const seen = (await (await fetch(`${srv.url}/api/files/list?scope=workspace`, { headers: phone })).json()) as FilesListing;
      assert.equal(seen.clipboard, false, "and is told so");

      // Where the network counts as this machine, whoever asks need not sit at it.
      process.env.KRAFTWERK_UI_TRUST_NETWORK = "1";
      assert.equal((await copy(file)).status, 403);
      delete process.env.KRAFTWERK_UI_TRUST_NETWORK;
      assert.equal(mayCopyFiles({ kind: "local", outside: true }), false);

      as("linux");
      assert.equal((await copy(file)).status, 403);
      assert.equal((await list("workspace")).clipboard, false);
      assert.deepEqual(put, [], "nothing refused was copied");

      as("darwin");
      clipboard.putFile = async () => Promise.reject(new Error("could not copy the file: no clipboard"));
      const failed = await copy(file);
      assert.equal(failed.status, 400);
      assert.match(((await failed.json()) as { error: string }).error, /no clipboard/);
    } finally {
      delete process.env.KRAFTWERK_UI_TRUST_NETWORK;
      Object.defineProperty(process, "platform", platform);
      clipboard.putFile = real;
      await rm(ws("offers"), { recursive: true, force: true });
      await rm(ws("copy-link.txt"), { force: true });
      await rm(outside, { force: true });
    }
  });

  it("marking a big file leaves the folder's own .gitignore lines alone — also when the last big file goes", async () => {
    // Someone (a person, an agent) keeps a secret and a build folder out of git in the project's files folder.
    const dir = path.join(fx.root, "kraftwerk-data/projects/relaunch/files");
    const own = "# ours\n.env\nnode_modules/\n";
    await writeFile(path.join(dir, ".gitignore"), own);
    await writeFile(path.join(dir, ".env"), "TOKEN=secret\n");
    await mkdir(path.join(dir, "raw"), { recursive: true });
    // Dropped in by hand, seen by a listing (a GET): marked, and nothing else in the file touched.
    await writeFile(path.join(dir, "raw/take.mov"), new Uint8Array(26 * 1024 * 1024));
    assert.equal((await list("project:relaunch", "raw")).entries[0].local, true);
    const marked = await readFile(path.join(dir, ".gitignore"), "utf8");
    assert.ok(marked.startsWith(own), `the folder's lines stand as they were:\n${marked}`);
    assert.match(marked, /^\/raw\/take\.mov$/m);
    assert.equal(fx.git("check-ignore", "kraftwerk-data/projects/relaunch/files/.env"), "kraftwerk-data/projects/relaunch/files/.env");
    // The big file goes: its line goes, the file and the folder's lines stay.
    assert.equal((await send("/api/files?scope=project:relaunch&path=raw/take.mov", "DELETE")).status, 200);
    assert.equal(await readFile(path.join(dir, ".gitignore"), "utf8"), own);
    assert.equal(fx.git("check-ignore", "kraftwerk-data/projects/relaunch/files/.env"), "kraftwerk-data/projects/relaunch/files/.env", "the secret is still kept out of git");
    await rm(path.join(dir, ".gitignore"));
    await rm(path.join(dir, ".env"));
  });

  it("a file over 25 MB stays out of git and says so", async () => {
    const big = new Uint8Array(26 * 1024 * 1024);
    const r = await upload("workspace", "video", "demo.mp4", big);
    assert.equal(r.status, 201);
    assert.equal(((await r.json()) as { local?: boolean }).local, true);
    assert.match(await readFile(ws(".gitignore"), "utf8"), /^\/video\/demo\.mp4$/m);
    assert.equal(fx.git("check-ignore", "kraftwerk-data/files/video/demo.mp4"), "kraftwerk-data/files/video/demo.mp4");
    assert.equal((await list("workspace", "video")).entries[0].local, true);
    // Deleted: the ignore line goes with it.
    await send("/api/files?scope=workspace&path=video/demo.mp4", "DELETE");
    assert.ok(!existsSync(ws(".gitignore")), "no big files, no ignore file");
  });

  it("agents and projects are told where the files are", async () => {
    const project = await projectContext("relaunch", "kraftwerk-chat/claude");
    assert.match(project, /## Files\nThe project's files .* are in kraftwerk-data\/projects\/relaunch\/files\//);
    const agent = await agentFilesContext({ files: ["brand"] });
    assert.match(agent, /in kraftwerk-data\/files\/ \(\d+ files?\)/);
    assert.match(agent, /- kraftwerk-data\/files\/brand\//);
    // What an agent makes without a project stays with its chat.
    const inChat = await agentFilesContext({}, "chat-2026-01-02-0304-05-abcd");
    assert.match(inChat, /stays with this chat: write it to \S+\/chats\/chat-2026-01-02-0304-05-abcd\/attachments\//);
    assert.doesNotMatch(inChat, /inbox/);
  });
});
