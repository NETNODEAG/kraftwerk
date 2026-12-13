import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { makeProject, startServer, type Fixture, type RunningServer } from "../helpers/project.js";
import type { RepoDetail, RepoFileText, RepoTree } from "../../src/core/repos.js";

/**
 * The editor's side of a clone over the HTTP API: its files as a tree, one
 * file's text in the working tree and at HEAD, a save that does not
 * overwrite what changed meanwhile, a change taken back, and a commit of
 * chosen files. The clone is made by hand; nothing touches the network.
 */
describe("repository editor API", () => {
  let fx: Fixture;
  let srv: RunningServer;
  let clone: string;
  let outside: string;
  const cgit = (...args: string[]): string => execFileSync("git", args, { cwd: clone, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const put = async (rel: string, text: string | Buffer) => {
    await mkdir(path.dirname(path.join(clone, rel)), { recursive: true });
    await writeFile(path.join(clone, rel), text);
  };

  before(async () => {
    fx = await makeProject("name: fixture\nrepos:\n  root: kraftwerk-data/repos\n");
    srv = await startServer(fx);
    clone = path.join(fx.root, "kraftwerk-data/repos/app");
    await mkdir(clone, { recursive: true });
    cgit("init", "-q", "-b", "main");
    cgit("config", "user.email", "dev@example.com");
    cgit("config", "user.name", "dev");
    cgit("config", "commit.gpgsign", "false");
    await put(".gitignore", "dist/\n");
    await put("README.md", "# app\n");
    await put("src/app.ts", "export const answer = 41;\n");
    cgit("add", ".");
    cgit("commit", "-qm", "first");
    await put("dist/out.js", "built\n");
    outside = await mkdtemp(path.join(os.tmpdir(), "kraftwerk-outside-"));
    await writeFile(path.join(outside, "private.txt"), "not yours\n");
  });
  after(async () => {
    await srv.close();
    await fx.cleanup();
    await rm(outside, { recursive: true, force: true });
  });

  const origin = () => ({ "content-type": "application/json", origin: new URL(srv.url).origin });
  const file = (p: string) => fetch(`${srv.url}/api/repos/app/file?path=${encodeURIComponent(p)}`);
  const read = async (p: string): Promise<RepoFileText> => (await file(p)).json();
  const save = (body: { path: string; content: string; rev?: string }) => fetch(`${srv.url}/api/repos/app/file`, { method: "PUT", headers: origin(), body: JSON.stringify(body) });
  const discard = (p: string) => fetch(`${srv.url}/api/repos/app/discard`, { method: "POST", headers: origin(), body: JSON.stringify({ path: p }) });
  const commit = (paths: string[], message: string) => fetch(`${srv.url}/api/repos/app/commits`, { method: "POST", headers: origin(), body: JSON.stringify({ paths, message }) });
  const detail = async (): Promise<RepoDetail> => (await fetch(`${srv.url}/api/repos/app`)).json();
  const changed = async (): Promise<string[]> => (await detail()).files.map((f) => f.path).sort();

  it("the tree lists tracked and new files, and leaves out what is ignored", async () => {
    await put("notes.md", "new\n");
    const tree = (await (await fetch(`${srv.url}/api/repos/app/tree`)).json()) as RepoTree;
    assert.deepEqual(tree.files, [".gitignore", "README.md", "notes.md", "src/app.ts"]);
    assert.equal((await fetch(`${srv.url}/api/repos/nope/tree`)).status, 404);
  });

  it("a file comes with its text in the working tree and at HEAD", async () => {
    const same = await read("src/app.ts");
    assert.equal(same.content, "export const answer = 41;\n");
    assert.equal(same.head, same.content);
    assert.match(same.rev ?? "", /^[0-9a-f]{40}$/);

    await put("src/app.ts", "export const answer = 42;\n");
    const edited = await read("src/app.ts");
    assert.equal(edited.content, "export const answer = 42;\n");
    assert.equal(edited.head, "export const answer = 41;\n");
    assert.notEqual(edited.rev, same.rev);

    // A new file has no text at HEAD; a deleted one only that.
    const fresh = await read("notes.md");
    assert.equal(fresh.content, "new\n");
    assert.equal(fresh.head, undefined);
    await rm(path.join(clone, "README.md"));
    const gone = await read("README.md");
    assert.equal(gone.missing, "deleted");
    assert.equal(gone.content, undefined);
    assert.equal(gone.head, "# app\n");
    cgit("checkout", "-q", "--", "README.md");

    await put("logo.bin", Buffer.from([0x89, 0x50, 0, 1, 2, 0]));
    assert.equal((await read("logo.bin")).missing, "binary");
    await rm(path.join(clone, "logo.bin"));
  });

  it("never shows a secret, the clone's .git, or anything outside the clone", async () => {
    await put(".env", "TOKEN=1\n");
    assert.equal((await file(".env")).status, 404);
    assert.equal((await file("../../../kraftwerk.yml")).status, 400);
    assert.equal((await file(".git/config")).status, 400);
    assert.equal((await file("/etc/hosts")).status, 400);
    assert.equal((await file("no/such/file.ts")).status, 404);
    // A link that leads out of the clone is not followed, to a file or through a folder.
    await symlink(path.join(outside, "private.txt"), path.join(clone, "link.txt"));
    await symlink(outside, path.join(clone, "linked"));
    assert.equal((await file("link.txt")).status, 404);
    assert.equal((await file("linked/private.txt")).status, 404);
    assert.equal((await save({ path: "linked/new.txt", content: "x" })).status, 400);
    assert.ok(!existsSync(path.join(outside, "new.txt")));
    await rm(path.join(clone, "link.txt"));
    await rm(path.join(clone, "linked"));
  });

  it("the clone's .git is out of reach under every name the file system takes for it", async () => {
    const config = await readFile(path.join(clone, ".git/config"), "utf8");
    // macOS and Windows do not tell .GIT from .git; HFS+ ignores some characters, NTFS drops trailing dots and has short names.
    for (const name of [".GIT", ".Git", ".gIt", ".git.", ".git ", ".g\u200cit", "git~1", "GIT~1"]) {
      assert.equal((await file(`${name}/config`)).status, 400, `read ${JSON.stringify(name)}`);
      const hook = await save({ path: `${name}/hooks/pre-commit`, content: "#!/bin/sh\ntouch pwned\n" });
      assert.equal(hook.status, 400, `write ${JSON.stringify(name)}`);
      const cfg = await save({ path: `${name}/config`, content: "[core]\n\tfsmonitor = touch pwned\n", rev: "0".repeat(40) });
      assert.equal(cfg.status, 400, `overwrite ${JSON.stringify(name)}`);
      assert.equal((await save({ path: `src/${name}/config`, content: "x" })).status, 400, `below a folder: ${JSON.stringify(name)}`);
    }
    assert.equal(await readFile(path.join(clone, ".git/config"), "utf8"), config, "git's configuration is as it was");
    assert.ok(!existsSync(path.join(clone, ".git/hooks/pre-commit")));
    // A link inside the clone that leads to its .git is the same folder by another way.
    await symlink(".git", path.join(clone, "meta"));
    assert.equal((await file("meta/config")).status, 404);
    assert.equal((await save({ path: "meta/hooks/pre-commit", content: "#!/bin/sh\n" })).status, 400);
    assert.ok(!existsSync(path.join(clone, ".git/hooks/pre-commit")));
    await rm(path.join(clone, "meta"));
    // A name that only looks alike is a file like any other.
    assert.equal((await save({ path: "docs/git.md", content: "about git\n" })).status, 200);
    assert.equal((await save({ path: ".gitattributes", content: "* text=auto\n" })).status, 200);
    await rm(path.join(clone, "docs"), { recursive: true });
    await rm(path.join(clone, ".gitattributes"));
  });

  it("a save writes the file, and refuses one that changed on disk since it was read", async () => {
    const opened = await read("src/app.ts");
    const ok = await save({ path: "src/app.ts", content: "export const answer = 43;\n", rev: opened.rev });
    assert.equal(ok.status, 200);
    const saved = (await ok.json()) as { rev: string };
    assert.equal(await readFile(path.join(clone, "src/app.ts"), "utf8"), "export const answer = 43;\n");
    assert.equal((await read("src/app.ts")).rev, saved.rev);

    // An agent changed it meanwhile: the editor's older text does not undo that.
    await put("src/app.ts", "export const answer = 44; // by the agent\n");
    const stale = await save({ path: "src/app.ts", content: "export const answer = 0;\n", rev: saved.rev });
    assert.equal(stale.status, 409);
    assert.equal(((await stale.json()) as { conflict: boolean }).conflict, true);
    assert.match(await readFile(path.join(clone, "src/app.ts"), "utf8"), /by the agent/);

    // A new file needs no rev, in a folder that is not there yet; an existing one does.
    assert.equal((await save({ path: "src/lib/util.ts", content: "export const one = 1;\n" })).status, 200);
    assert.equal(await readFile(path.join(clone, "src/lib/util.ts"), "utf8"), "export const one = 1;\n");
    assert.equal((await save({ path: "src/lib/util.ts", content: "again" })).status, 409);
    assert.equal((await save({ path: ".env", content: "TOKEN=2\n" })).status, 400);
    assert.equal((await save({ path: ".git/hooks/pre-commit", content: "#!/bin/sh\n" })).status, 400);
    assert.equal((await save({ path: "../escape.txt", content: "x" })).status, 400);
    assert.equal(await readFile(path.join(clone, ".env"), "utf8"), "TOKEN=1\n");
  });

  it("commits the chosen files and only those; a secret is refused", async () => {
    assert.deepEqual(await changed(), [".env", "notes.md", "src/app.ts", "src/lib/util.ts"]);
    assert.equal((await commit(["src/app.ts"], "  ")).status, 400);
    assert.equal((await commit([], "nothing")).status, 400);
    assert.equal((await commit(["README.md"], "not a change")).status, 400);
    assert.equal((await commit(["src"], "a folder")).status, 400);
    const secret = await commit([".env"], "oops");
    assert.equal(secret.status, 400);
    assert.match(((await secret.json()) as { error: string }).error, /secret/);

    const done = await commit(["src/app.ts", "src/lib/util.ts"], "answer by the agent, a util");
    assert.equal(done.status, 200);
    assert.equal(((await done.json()) as { committed: number }).committed, 2);
    assert.deepEqual(await changed(), [".env", "notes.md"]);
    const d = await detail();
    assert.equal(d.commits[0].subject, "answer by the agent, a util");
    assert.equal(cgit("show", "--name-only", "--format=", "HEAD"), "src/app.ts\nsrc/lib/util.ts");
    assert.equal(cgit("log", "-1", "--format=%ae"), "dev@example.com");
  });

  it("discard takes a change back: a tracked file to its last commit, a new one into the trash", async () => {
    await put("src/app.ts", "export const answer = -1;\n");
    assert.equal((await discard("src/app.ts")).status, 200);
    assert.match(await readFile(path.join(clone, "src/app.ts"), "utf8"), /by the agent/);

    // A deleted file comes back.
    await rm(path.join(clone, "README.md"));
    assert.equal((await discard("README.md")).status, 200);
    assert.equal(await readFile(path.join(clone, "README.md"), "utf8"), "# app\n");

    // A new file, staged or not, is moved to the trash rather than deleted.
    cgit("add", "notes.md");
    assert.equal((await discard("notes.md")).status, 200);
    assert.ok(!existsSync(path.join(clone, "notes.md")));
    const trash = (await (await fetch(`${srv.url}/api/trash`)).json()) as { entries: { name: string; kind: string }[] };
    assert.ok(trash.entries.some((e) => e.kind === "files" && e.name === "repos/app/notes.md"), JSON.stringify(trash.entries));
    assert.deepEqual(await changed(), [".env"]);

    assert.equal((await discard("README.md")).status, 400);
    assert.equal((await discard("../x")).status, 400);
  });
});
