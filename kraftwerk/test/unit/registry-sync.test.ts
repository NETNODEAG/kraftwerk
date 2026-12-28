import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { quiet } from "../helpers/until.js";

/**
 * A workspace's record in the registry holds its roster for the other
 * workspaces' palettes, and is brought up to date by reads (the roster is
 * listed, the record follows). A read that finds nothing new writes
 * nothing — also when one process serves several workspaces and their
 * reads take turns, as in the daemon.
 */
describe("the registry's copy of a workspace's roster", () => {
  let home: string;
  const prevHome = process.env.HOME;
  before(async () => {
    home = await mkdtemp(path.join(os.tmpdir(), "kraftwerk-registry-"));
    process.env.HOME = home;
  });
  after(async () => {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    await rm(home, { recursive: true, force: true });
  });

  it("is written when the roster changed and left alone when workspaces are read in turn", async () => {
    const { syncWorkspaceAgents, workspaceRecordName } = await import("../../src/core/instances.js");
    const dir = path.join(home, ".kraftwerk", "workspaces");
    await mkdir(dir, { recursive: true });
    const roots = ["/tmp/kw-registry-a", "/tmp/kw-registry-b"];
    const file = (root: string) => path.join(dir, workspaceRecordName(root));
    for (const root of roots) await writeFile(file(root), JSON.stringify({ root, firstSeen: "2026-01-01T00:00:00.000Z", lastStarted: "2026-01-01T00:00:00.000Z", startCount: 1 }));
    const roster = (name: string) => [{ slug: name, name, title: name }] as unknown as Parameters<typeof syncWorkspaceAgents>[1];
    const changed = async () => Promise.all(roots.map(async (r) => (await stat(file(r))).mtimeMs));

    for (const root of roots) await syncWorkspaceAgents(root, roster(path.basename(root)));
    const first = await changed();
    await quiet(25, "a second write would have a later file time");
    for (let i = 0; i < 3; i++) for (const root of roots) await syncWorkspaceAgents(root, roster(path.basename(root)));
    assert.deepEqual(await changed(), first, "nothing new, nothing written");

    await syncWorkspaceAgents(roots[0], roster("someone-new"));
    const [a, b] = await changed();
    assert.ok(a > first[0], "a changed roster is written");
    assert.equal(b, first[1], "the other workspace's record is not touched");
  });
});
