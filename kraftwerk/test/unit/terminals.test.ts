import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { Workspace } from "../../src/core/workspace.js";
import { closeTerminal, followTerminal, listTerminals, openTerminal, writeTerminal, type TerminalEvent } from "../../src/core/terminals.js";
import { makeProject, type Fixture } from "../helpers/project.js";

/** What needs a follower that reads slowly, or a workspace that closes in between (core/terminals.ts). */
describe("terminals, underneath", () => {
  let fx: Fixture;
  let ws: Workspace;
  const shell = process.env.SHELL;
  before(async () => {
    process.env.SHELL = "/bin/sh";
    fx = await makeProject("name: fixture\nterminal:\n");
    ws = new Workspace({ outputDir: `${fx.root}/output`, root: fx.root });
  });
  after(async () => {
    process.env.SHELL = shell;
    await fx.cleanup();
  });
  const until = async (ok: () => boolean, what: string) => {
    const deadline = Date.now() + 15_000;
    while (!ok()) {
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
      await new Promise((r) => setTimeout(r, 20));
    }
  };

  it("a page that reads nothing holds up neither the program nor the memory; back, it starts afresh with what is kept", () =>
    ws.run(async () => {
      const { id } = await openTerminal({ cols: 80, rows: 24 });
      let backlog = 0;
      let got = 0;
      let last: TerminalEvent | undefined;
      const slow: string[] = [];
      const stop = followTerminal(id, 0, "slow", (e) => {
        // Nothing leaves: all that is sent stays on its way.
        backlog += e.data?.length ?? 0;
        slow.push(e.data ?? "");
        last = e;
      }, () => backlog)!;
      const stopFast = followTerminal(id, 0, "fast", (e) => {
        got += e.data?.length ?? 0;
        if (e.data?.includes("all-out")) done = true;
      })!;
      let done = false;
      writeTerminal(id, "head -c 6000000 /dev/zero | tr '\\0' 'x'; echo; echo all''-out\r");
      await until(() => done, "the program's end");
      assert.ok(got > 6_000_000, "the other window has it all");
      assert.ok(backlog < 2_600_000, `the slow one's backlog stays bounded: ${backlog}`);
      const n = slow.length;
      backlog = 0;
      await until(() => slow.length > n, "the slow one catching up");
      assert.match(slow[n], /^\x1bc/, "from a clean screen: some of it is gone");
      assert.match(slow.slice(n).join(""), /all-out/);
      assert.equal(last?.replay, true);
      stop();
      stopFast();
      closeTerminal(id);
    }));

  it("none opens in a workspace that closes meanwhile", async () => {
    const closing = new Workspace({ outputDir: `${fx.root}/output`, root: fx.root });
    const opening = closing.run(() => openTerminal({ cols: 80, rows: 24 }));
    closing.close();
    await assert.rejects(opening, /closed/);
    ws.run(() => assert.deepEqual(listTerminals(), []));
  });
});
