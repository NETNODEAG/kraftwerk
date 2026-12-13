import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { makeProject, type Fixture } from "../helpers/project.js";
import type { Hub } from "../../src/server/server.js";

/**
 * The bell's first notifications after a start: the list is read from disk
 * when the first one arrives, and whatever arrives while it is being read
 * must end up on the same list. Each used to read a list of its own, and
 * the last to write kept only its item — two agents asking for approval in
 * the same moment after a restart, and one request never reached the bell.
 */
describe("notifications arriving together, before the list was ever read", () => {
  let fx: Fixture;
  let hub: Hub;
  const prevEnv = { HOME: process.env.HOME, KRAFTWERK_CLOUD_URL: process.env.KRAFTWERK_CLOUD_URL };

  before(async () => {
    fx = await makeProject();
    process.env.HOME = fx.home;
    process.env.KRAFTWERK_CLOUD_URL = "off";
    const { startHub } = await import("../../src/server/server.js");
    hub = await startHub({ port: 0, staticDir: fx.root, daemon: true });
    await hub.open(fx.root);
  });
  after(async () => {
    await hub?.stop();
    await fx?.cleanup();
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it("none is lost: all of them are on the list, and in the file", async () => {
    const { pushNotification, listNotifications, dismissKey, markNotificationsRead } = await import("../../src/core/notifications.js");
    const { ws, slug } = hub.list()[0];
    const titles = ["first needs approval", "second needs approval", "third failed", "fourth failed"];
    // Nothing has asked for the list yet: these four are the first, in the same moment.
    await ws.run(() => Promise.all(titles.map((title, i) => pushNotification({ kind: i < 2 ? "approval" : "run_failed", title, href: `/runs/${i}`, key: `k${i}` }))));
    const listed = await ws.run(() => listNotifications());
    assert.deepEqual(listed.items.map((n) => n.title).sort(), [...titles].sort());
    const served = (await (await fetch(`http://127.0.0.1:${hub.port}/w/${slug}/api/notifications`)).json()) as { items: Array<{ title: string }>; unread: number };
    assert.equal(served.unread, 4);

    // And what changes the list in the same moment as a new item keeps both changes.
    await ws.run(() => Promise.all([dismissKey("k0"), pushNotification({ kind: "run_failed", title: "fifth failed", href: "/runs/5" }), markNotificationsRead([listed.items.find((n) => n.key !== "k0")!.id])]));
    const after_ = await ws.run(() => listNotifications());
    assert.deepEqual(after_.items.map((n) => n.title).sort(), ["fifth failed", ...titles.slice(1)].sort());
    assert.equal(after_.unread, 3, "the first is gone, one of the others is read, the fifth is new");
  });
});
