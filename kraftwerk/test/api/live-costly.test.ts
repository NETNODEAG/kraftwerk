import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { changed } from "../../src/core/changes.js";
import { Workspace } from "../../src/core/workspace.js";
import { closeWatches, touch, watch } from "../../src/server/live.js";
import { makeEmptyDir } from "../helpers/project.js";

/**
 * A change re-evaluates every watch of the workspace. One that is costly every time (the repositories' list
 * runs git) is held back for changes that do not name it — a chat's activity, a file written — and evaluated
 * once more when they stop; a change made through the API evaluates it at once. A quick watch is never held.
 */
describe("live watches: a costly one takes its turn", () => {
  let dir: Awaited<ReturnType<typeof makeEmptyDir>>;
  let ws: Workspace;
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  before(async () => {
    dir = await makeEmptyDir();
    ws = new Workspace({ outputDir: dir.root, root: dir.root });
  });
  after(async () => {
    ws.run(() => closeWatches());
    await dir.cleanup();
  });

  it("holds a costly watch through a burst of changes, runs it once after, and at once for an API change", async () => {
    let slow = 0;
    let quick = 0;
    const seen: number[] = [];
    ws.run(() => {
      watch("slow", async () => ((slow++, await sleep(60)), { ok: true, data: slow }), 60_000, (d) => seen.push(d as number));
      watch("quick", async () => ({ ok: true, data: ++quick }), 60_000, () => {});
    });
    // Three evaluations tell that it is costly every time: the first, then two API changes.
    await sleep(150);
    for (let i = 0; i < 2; i++) {
      ws.run(() => touch());
      await sleep(250);
    }
    assert.equal(slow, 3);
    const quickBefore = quick;

    // A burst of changes nobody names (a chat working): the quick watch follows each, the costly one waits.
    for (let i = 0; i < 6; i++) {
      ws.run(() => changed());
      await sleep(100);
    }
    assert.ok(quick >= quickBefore + 4, `the quick watch kept up (${quick - quickBefore} evaluations)`);
    assert.equal(slow, 3, "the costly watch was held back during the burst");

    // After its wait (forty times its cost since it last ran: 2.4 s) it runs once, for all of them — what it shows is not left behind.
    await sleep(2100);
    assert.equal(slow, 4);
    assert.equal(seen.at(-1), 4, "and the new value was pushed");

    // A change made through the API is never held back, however lately it ran.
    ws.run(() => touch());
    await sleep(250);
    assert.equal(slow, 5);
  });

  it("does not hold a watch for one slow evaluation among quick ones", async () => {
    let runs = 0;
    const stop = ws.run(() => watch("mostly-quick", async () => ((runs++ === 1 ? await sleep(80) : undefined), { ok: true, data: runs }), 60_000, () => {}));
    await sleep(100);
    for (let i = 0; i < 3; i++) {
      ws.run(() => touch());
      await sleep(200);
    }
    const before = runs;
    for (let i = 0; i < 3; i++) {
      ws.run(() => changed());
      await sleep(120);
    }
    assert.equal(runs, before + 3, "every change evaluated it");
    stop();
  });
});
