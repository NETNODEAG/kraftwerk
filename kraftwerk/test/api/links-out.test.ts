import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { makeProject, startServer, type Fixture, type RunningServer } from "../helpers/project.js";

/**
 * The workspace's records are read and written by name — a project's brief,
 * a contact, a concept. Their folders come with the workspace (git sync), so
 * a file there may be a link someone committed: brief.md → a file outside.
 * Such a link is not followed out of the record's root, for a read (which
 * would hand the file to whoever may read the record) or a write (which
 * would overwrite it). A link that stays inside the root is a file like any
 * other.
 */
describe("records that are links out of their folder", () => {
  let fx: Fixture;
  let srv: RunningServer;
  let outside: string;
  const SECRET = "-----BEGIN PRIVATE KEY-----\nnot yours\n";
  const json = { "content-type": "application/json" };
  const get = (p: string) => fetch(srv.url + p);
  const send = (method: string, p: string, body: unknown) => fetch(srv.url + p, { method, headers: json, body: JSON.stringify(body) });
  const secret = () => readFile(path.join(outside, "key.txt"), "utf8");

  before(async () => {
    fx = await makeProject("name: fixture\ngit:\n  interval: 0\n");
    srv = await startServer(fx);
    outside = await mkdtemp(path.join(os.tmpdir(), "kraftwerk-outside-"));
    await writeFile(path.join(outside, "key.txt"), SECRET);
    const on = await send("PUT", "/api/settings", { projects: { enabled: true, root: "kraftwerk-data/projects" }, contacts: { enabled: true } });
    assert.equal(on.status, 200, await on.clone().text());
  });
  after(async () => {
    await srv.close();
    await fx.cleanup();
    await rm(outside, { recursive: true, force: true });
  });

  it("a project's brief, state and log are not read or written through a link that leads out", async () => {
    assert.equal((await send("POST", "/api/projects", { title: "Leaky", slug: "leaky" })).status, 201);
    const dir = path.join(fx.root, "kraftwerk-data/projects/leaky");
    for (const name of ["brief.md", "state.md", "log.md"]) {
      await rm(path.join(dir, name), { force: true });
      await symlink(path.join(outside, "key.txt"), path.join(dir, name));
    }
    const shown = await get("/api/projects/leaky");
    assert.equal(shown.status, 200);
    assert.doesNotMatch(await shown.text(), /PRIVATE KEY|not yours/, "nothing of the file outside is shown");
    const list = await (await get("/api/projects")).text();
    assert.doesNotMatch(list, /PRIVATE KEY/);

    const saved = await send("PUT", "/api/projects/leaky", { brief: "overwritten" });
    assert.ok(saved.status >= 400, `a save through the link is refused, got ${saved.status}`);
    const logged = await send("POST", "/api/projects/leaky/log", { entry: "appended" });
    assert.ok(logged.status >= 400, `so is a log line, got ${logged.status}`);
    assert.equal(await secret(), SECRET, "the file outside is as it was");

    // The definition itself as a link: no project.
    await rm(path.join(dir, "project.yml"));
    await symlink(path.join(outside, "key.txt"), path.join(dir, "project.yml"));
    assert.equal((await get("/api/projects/leaky")).status, 404);
  });

  it("a link that stays inside the projects root is a file like any other", async () => {
    assert.equal((await send("POST", "/api/projects", { title: "Shared", slug: "shared" })).status, 201);
    const root = path.join(fx.root, "kraftwerk-data/projects");
    await writeFile(path.join(root, "common-brief.md"), "# the brief two projects share\n");
    await rm(path.join(root, "shared/brief.md"));
    await symlink("../common-brief.md", path.join(root, "shared/brief.md"));
    const shown = (await (await get("/api/projects/shared")).json()) as { brief: string };
    assert.match(shown.brief, /two projects share/);
    assert.equal((await send("PUT", "/api/projects/shared", { brief: "# edited\n" })).status, 200);
    assert.equal(await readFile(path.join(root, "common-brief.md"), "utf8"), "# edited\n");
  });

  it("a contact that is a link out is not there: not shown, not listed, not saved", async () => {
    assert.equal((await send("POST", "/api/contacts", { title: "Anna Meier" })).status, 201);
    const contacts = path.join(fx.root, "kraftwerk-data/contacts");
    await symlink(path.join(outside, "key.txt"), path.join(contacts, "leak.md"));
    assert.equal((await get("/api/contacts/leak")).status, 404);
    assert.doesNotMatch(await (await get("/api/contacts")).text(), /PRIVATE KEY|not yours/);
    const saved = await send("PUT", "/api/contacts/leak", { title: "x", notes: "overwritten" });
    assert.ok(saved.status >= 400, `got ${saved.status}`);
    assert.equal(await secret(), SECRET);
    assert.equal((await get("/api/contacts/anna-meier")).status, 200, "a real one is there as before");
  });

  it("a concept that is a link out is not there: not shown, not found by a listing, not written", async () => {
    assert.equal((await send("POST", "/api/knowledge", { name: "letters" })).status, 200);
    assert.equal((await send("POST", "/api/knowledge/letters/concept", { id: "real", content: "---\ntitle: Real\n---\n\nA real concept.\n" })).status, 200);
    const view = (await (await get("/api/knowledge")).json()) as { root?: string; bundles: Array<{ name: string; path?: string }> };
    const bundle = view.bundles.find((b) => b.name === "letters")?.path ?? path.resolve(fx.root, view.root ?? "knowledge", "letters");
    await symlink(path.join(outside, "key.txt"), path.join(bundle, "leak.md"));
    const one = await get("/api/knowledge/letters/concept?id=leak");
    assert.doesNotMatch(await one.text(), /PRIVATE KEY|not yours/);
    assert.equal(one.status, 404);
    assert.doesNotMatch(await (await get("/api/knowledge/letters")).text(), /PRIVATE KEY|not yours/);
    const put = await send("POST", "/api/knowledge/letters/concept", { id: "leak", content: "---\ntitle: Leak\n---\n\noverwritten\n" });
    assert.ok(put.status >= 400, `got ${put.status}`);
    assert.equal(await secret(), SECRET);
    assert.equal((await get("/api/knowledge/letters/concept?id=real")).status, 200);
  });
});
