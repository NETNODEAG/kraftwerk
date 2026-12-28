import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { makeProject, type Fixture } from "../helpers/project.js";
import { until } from "../helpers/until.js";
import type { Hub, OpenWorkspace } from "../../src/server/server.js";

/**
 * A change announced from outside any request — a shell that ended, a child process, a timer — reaches what a page
 * watches. It did not: worked out again without its hub, `meta.get` failed ("no hub here") and the change was dropped,
 * so the terminal's button stayed after the terminal was switched off. On a Mac the watched folder made up for it a
 * second later; so here the folder is not watched, as on Linux.
 */
describe("a change from outside a request", () => {
  let fx: Fixture;
  let hub: Hub;
  let open: OpenWorkspace;
  const home = process.env.HOME;
  before(async () => {
    const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
    Object.defineProperty(process, "platform", { ...platform, value: "linux" });
    try {
      await import("../../src/server/live.js");
    } finally {
      Object.defineProperty(process, "platform", platform);
    }
    fx = await makeProject("name: Before\nslug: outside\ngit:\n  interval: 0\n");
    process.env.HOME = fx.home;
    process.env.KRAFTWERK_CLOUD_URL = "off";
    const { startHub } = await import("../../src/server/server.js");
    hub = await startHub({ port: 0, staticDir: fx.root, daemon: true });
    open = await hub.open(fx.root);
  });
  after(async () => {
    await hub?.stop();
    process.env.HOME = home;
    await fx?.cleanup();
  });

  it("is pushed to who watches meta.get", async () => {
    const { changed } = await import("../../src/core/changes.js");
    const names: string[] = [];
    const ws = new WebSocket(`ws://127.0.0.1:${hub.port}/w/outside/api/ws`);
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data)) as { watch?: string; data?: { workspaceName?: string } };
      if (m.watch === "m") names.push(m.data?.workspaceName ?? "?");
    };
    await until(() => ws.readyState === WebSocket.OPEN, "the socket");
    ws.send(JSON.stringify({ watch: "m", name: "meta.get", interval: 600_000 }));
    await until(() => names.length, "the first answer");
    await fx.write("kraftwerk.yml", "name: After\nslug: outside\ngit:\n  interval: 0\n");
    open.ws.run(changed);
    await until(() => names.length > 1, "the change to arrive", 5_000);
    assert.deepEqual(names, ["Before", "After"]);
    ws.close();
  });
});
