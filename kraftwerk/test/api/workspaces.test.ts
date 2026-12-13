import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { makeProject, startServer, type Fixture, type RunningServer } from "../helpers/project.js";

/**
 * /api/workspaces — the registry under $HOME/.kraftwerk/workspaces. Roots are
 * stored absolute whatever a caller sends: a `~/…` root in a request body
 * (no shell expands it there) must hit the same record as its expanded
 * form, never `<cwd>/~/…` or a literal tilde on disk.
 */
describe("/api/workspaces", () => {
  let fx: Fixture;
  let srv: RunningServer;
  let otherRoot: string;
  let legacyRoot: string;
  before(async () => {
    fx = await makeProject();
    // A record last written before 0.66: no slug in it. Such records are still around and still count.
    legacyRoot = path.join(fx.home, "legacy");
    await mkdir(legacyRoot, { recursive: true });
    await writeFile(path.join(legacyRoot, "kraftwerk.yml"), "name: Legacy\n");
    process.env.HOME = fx.home; // the registry paths are resolved when the module loads
    const { workspaceRecordName } = await import("../../src/core/instances.js");
    const registry = path.join(fx.home, ".kraftwerk", "workspaces");
    await mkdir(registry, { recursive: true });
    await writeFile(path.join(registry, workspaceRecordName(legacyRoot)), JSON.stringify({ root: legacyRoot, firstSeen: "2026-01-01T00:00:00.000Z", lastStarted: "2026-01-01T00:00:00.000Z", startCount: 1 }));
    // What a kraftwerk before 0.49 left in the old registry folder is no longer read.
    const oldRegistry = path.join(fx.home, ".kraftwerk", "projects");
    await mkdir(oldRegistry, { recursive: true });
    await writeFile(path.join(oldRegistry, "aaaaaaaaaaaaaaaa.json"), JSON.stringify({ root: path.join(fx.home, "long-gone"), firstSeen: "2026-01-01T00:00:00.000Z", lastStarted: "2026-01-01T00:00:00.000Z", startCount: 1 }));
    // A second project *inside* the private HOME, so `~/other` addresses it.
    otherRoot = path.join(fx.home, "other");
    await mkdir(otherRoot, { recursive: true });
    await writeFile(path.join(otherRoot, "kraftwerk.yml"), "name: Other\n");
    srv = await startServer(fx);
  });
  after(async () => {
    await srv.close();
    await fx.cleanup();
  });

  const post = async (route: string, body: unknown) => {
    const r = await fetch(srv.url + route, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, body: (await r.json()) as Record<string, unknown> };
  };
  // Registration is fire-and-forget after listen: wait until this instance's own record is there.
  const roots = async (): Promise<string[]> => {
    const dir = path.join(fx.home, ".kraftwerk", "workspaces");
    const read = async (): Promise<string[]> => {
      const files = await readdir(dir).catch(() => [] as string[]);
      const roots = await Promise.all(
        files.map(async (f) => {
          try {
            return (JSON.parse(await readFile(path.join(dir, f), "utf8")) as { root: string }).root;
          } catch {
            return undefined; // mid-write: not there yet
          }
        })
      );
      return roots.filter((r): r is string => typeof r === "string");
    };
    let found = await read();
    for (let i = 0; i < 50 && !found.includes(fx.root); i++) {
      await new Promise((r) => setTimeout(r, 50));
      found = await read();
    }
    return found;
  };

  it("records this instance's root as an absolute path", async () => {
    const stored = await roots();
    assert.ok(stored.includes(fx.root), `expected ${fx.root} in ${stored.join(", ")}`);
    assert.ok(stored.every((r) => path.isAbsolute(r)));
  });

  it("records the workspace's slug — the folder name by default — and finds another workspace using it", async () => {
    await roots();
    const { recordSlug, slugClashes, listWorkspaceRecords, workspaceRecordName } = await import("../../src/core/instances.js");
    const own = (await listWorkspaceRecords()).find((r) => r.root === fx.root);
    assert.equal(own?.slug, "project", "makeProject's root folder is project/");
    assert.equal(((await (await fetch(srv.url + "/api/meta?probe=1")).json()) as { workspaceSlug: string }).workspaceSlug, "project");
    assert.deepEqual(await slugClashes("project", fx.root), []);
    // Another folder named project/ elsewhere would take the same address.
    const twin = path.join(fx.home, "elsewhere", "project");
    await writeFile(path.join(fx.home, ".kraftwerk", "workspaces", workspaceRecordName(twin)), JSON.stringify({ root: twin, firstSeen: "2026-01-01T00:00:00.000Z", lastStarted: "2026-01-01T00:00:00.000Z", startCount: 1 }));
    assert.deepEqual((await slugClashes("project", fx.root)).map(recordSlug), ["project"], "a record from before slugs counts by its folder name");
    await rm(path.join(fx.home, ".kraftwerk", "workspaces", workspaceRecordName(twin)));
  });

  it("lists a record without a slug under its folder name; the pre-0.49 ~/.kraftwerk/projects is left alone and not read", async () => {
    const stored = await roots();
    assert.ok(stored.includes(legacyRoot), `record missing in ${stored.join(", ")}`);
    assert.ok(!stored.some((r) => r.endsWith("long-gone")), "nothing is copied over from the old folder");
    assert.equal((await readdir(path.join(fx.home, ".kraftwerk", "projects"))).length, 1, "the old folder is not touched");
  });

  it("expands ~ in a root sent to the registry and stores the absolute form", async () => {
    const { registerWorkspace } = await import("../../src/core/instances.js");
    await registerWorkspace("~/other");
    const stored = await roots();
    assert.ok(stored.includes(otherRoot), `expected ${otherRoot} in ${stored.join(", ")}`);
    assert.ok(stored.every((r) => !r.includes("~")), `tilde stored: ${stored.join(", ")}`);

    const list = (await (await fetch(srv.url + "/api/workspaces")).json()) as { root?: string; name: string; slug?: string }[];
    const entry = list.find((e) => e.root === otherRoot);
    assert.ok(entry, "listed under its absolute root");
    assert.equal(entry.name, "Other");
    assert.equal(list.find((e) => e.root === legacyRoot)?.name, "Legacy", "a record reads its name from its root");
    assert.equal(list.find((e) => e.root === legacyRoot)?.slug, "legacy", "and without a slug of its own, its folder name is its address");
    assert.ok(!list.some((e) => e.root?.endsWith("long-gone")), "the old registry folder is not read");
  });

  it("forget and stop address a record by its ~ form too", async () => {
    const stop = await post("/api/workspaces/stop", { root: "~/other" });
    assert.equal(stop.status, 409);
    assert.equal(stop.body.error, "not running");

    const r = await post("/api/workspaces/forget", { root: "~/other" });
    assert.equal(r.status, 200);
    assert.equal(r.body.ok, true);
    assert.ok(!(await roots()).includes(otherRoot));
  });

  it("forget drops a record for good", async () => {
    const r = await post("/api/workspaces/forget", { root: legacyRoot });
    assert.equal(r.status, 200);
    assert.ok(!(await roots()).includes(legacyRoot));
    const list = (await (await fetch(srv.url + "/api/workspaces")).json()) as { root?: string }[];
    assert.ok(!list.some((e) => e.root === legacyRoot), "and it does not come back");
  });

  it("start rejects a ~ root that does not exist with the expanded path in the error", async () => {
    const r = await post("/api/workspaces/start", { root: "~/nowhere" });
    assert.equal(r.status, 409);
    assert.match(String(r.body.error), new RegExp(path.join(fx.home, "nowhere").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.doesNotMatch(String(r.body.error), /~/);
  });
  /**
   * A record is read back by everything that lists workspaces. Written in place, two writers once left one file
   * with the end of the other's text (a record on a real machine no longer parsed, and its workspace was gone
   * from every list). Now each write is a new file moved into place: a reader sees the old record or the new one.
   */
  it("a record is replaced whole on every write, never written in place", async () => {
    const { registerWorkspace, syncWorkspaceAgents, syncWorkspaceProjects, markWorkspaceStopped, workspaceRecordName } = await import("../../src/core/instances.js");
    const file = path.join(fx.home, ".kraftwerk", "workspaces", workspaceRecordName(otherRoot));
    const { stat } = await import("node:fs/promises");
    const inode = async () => (await stat(file)).ino;
    await registerWorkspace(otherRoot);
    // A file moved into place is a different file than the one it replaces; one written in place stays the same file.
    let before = await inode();
    await registerWorkspace(otherRoot);
    assert.notEqual(await inode(), before, "registerWorkspace");
    before = await inode();
    await syncWorkspaceAgents(otherRoot, [{ slug: "a", name: "A" }] as never);
    assert.notEqual(await inode(), before, "syncWorkspaceAgents");
    before = await inode();
    markWorkspaceStopped(otherRoot);
    assert.notEqual(await inode(), before, "markWorkspaceStopped");

    for (let i = 0; i < 20; i++) {
      const agents = Array.from({ length: 1 + (i % 7) * 5 }, (_, n) => ({ slug: `agent-${i}-${n}`, name: `Agent ${n}`, description: "x".repeat(40 * (i % 5)) }));
      const projects = Array.from({ length: (i * 3) % 11 }, (_, n) => ({ slug: `p-${i}-${n}`, title: `Project ${n}`, status: "active" as const, goal: "y".repeat(25 * (i % 4)) }));
      await Promise.all([registerWorkspace(otherRoot), syncWorkspaceAgents(otherRoot, agents as never), syncWorkspaceProjects(otherRoot, projects as never), registerWorkspace(otherRoot)]);
      const text = await readFile(file, "utf8");
      assert.doesNotThrow(() => JSON.parse(text), `round ${i}: ${text.slice(-80)}`);
    }
    assert.deepEqual((await readdir(path.dirname(file))).filter((f) => f.endsWith(".tmp")), [], "no temporary file left behind");
  });
});
