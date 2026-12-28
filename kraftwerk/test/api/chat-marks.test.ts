import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { makeProject, type Fixture } from "../helpers/project.js";
import { quiet } from "../helpers/until.js";
import { apiRouter } from "../../src/server/api/index.js";
import { Workspace } from "../../src/core/workspace.js";
import type { Trust } from "../../src/server/trust.js";

/**
 * What a person marks on a chat (core/chat/marks.ts): read and pinned. The same on this machine and on its
 * paired phone, never another person's to see or to change, and nothing old comes up as news.
 */
type Row = { id: string; unread: boolean; pinnedAt?: string };
const here: Trust = { kind: "local" };
const phone = { kind: "device", relay: true, device: { id: "d1", name: "phone" } } as unknown as Trust;
const member = (name: string): Trust => ({ kind: "member", member: { email: `${name}@example.com`, handle: name, role: "member" }, workspaceId: "ws_alpha00001", slug: "alpha" });
const mia = member("mia");

describe("read marks and pins of chats", () => {
  let fx: Fixture;
  let ws: Workspace;
  const home = process.env.HOME;
  const HOUR = 3_600_000;
  const at = (ms: number) => new Date(Date.now() + ms).toISOString();

  const call = (trust: Trust, name: string, input: Record<string, unknown> = {}) => ws.run(() => apiRouter.invoke(name, input, trust));
  const row = async (trust: Trust, id: string): Promise<Row | undefined> => ((await call(trust, "chats.list")).data as { chats: Row[] }).chats.find((c) => c.id === id);
  /** A chat as it is on disk; writing it again with a later time is something that happened in it. */
  const chat = async (id: string, updatedAt: string, more: Record<string, unknown> = {}) => {
    const dir = path.join(ws.outputDir, "chats", id);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "meta.json"), JSON.stringify({ id, agent: "claude", title: id, cwd: fx.root, scope: { kind: "general" }, author: { handle: "owner" }, createdAt: at(-HOUR), updatedAt, ...more }));
  };

  before(async () => {
    fx = await makeProject("id: ws_alpha00001\nname: Alpha\nslug: alpha\ngit:\n  interval: 0\n");
    process.env.HOME = fx.home;
    await mkdir(path.join(fx.home, ".kraftwerk"), { recursive: true });
    await writeFile(path.join(fx.home, ".kraftwerk", "identity.json"), JSON.stringify({ handle: "owner", machine: "studio", previous: [] }));
    ws = new Workspace({ root: fx.root, outputDir: path.join(fx.root, "output"), slug: "alpha" });
    await chat("chat-old", at(-HOUR));
    await chat("chat-mine", at(-HOUR));
    await chat("chat-mia", at(-HOUR), { author: { handle: "mia", email: "Mia@example.com" } });
    await chat("chat-routine", at(-HOUR), { scope: { kind: "kraftwerk", routine: "digest" } });
    await chat("chat-private", at(-HOUR), { private: true });
  });
  after(async () => {
    process.env.HOME = home;
    await fx.cleanup();
  });

  it("nothing is new before the person opened a first chat, and what was there before is not new after it", async () => {
    assert.deepEqual([(await row(here, "chat-mine"))?.unread, (await row(here, "chat-old"))?.unread], [false, false]);
    assert.equal((await call(here, "chats.seen", { id: "chat-mine", body: {} })).status, 200);
    assert.deepEqual([(await row(here, "chat-mine"))?.unread, (await row(here, "chat-old"))?.unread], [false, false]);
  });

  it("what happens later is new, on this machine and on the phone; read on the phone, it is read here", async () => {
    await chat("chat-mine", at(50));
    assert.deepEqual([(await row(here, "chat-mine"))?.unread, (await row(phone, "chat-mine"))?.unread], [true, true]);
    await quiet(80, "the clock moves past what happened, dated 50 ms ahead above");
    assert.equal((await call(phone, "chats.seen", { id: "chat-mine", body: {} })).status, 200);
    assert.deepEqual([(await row(here, "chat-mine"))?.unread, (await row(phone, "chat-mine"))?.unread], [false, false]);
  });

  it("a mark sent late counts for when it was made, never for later than now, and does not go back", async () => {
    await call(phone, "chats.seen", { id: "chat-mine", body: { at: at(-2 * HOUR) } });
    assert.equal((await row(here, "chat-mine"))?.unread, false, "an older mark takes nothing back");
    await call(phone, "chats.seen", { id: "chat-mine", body: { at: at(24 * HOUR) } });
    await chat("chat-mine", at(HOUR));
    assert.equal((await row(here, "chat-mine"))?.unread, true, "a clock that runs ahead does not hide what is to come");
    assert.equal((await call(phone, "chats.seen", { id: "chat-mine", body: { at: "yesterday" } })).status, 400);
  });

  it("another person's chat and a routine's run are no news, until the person opened them", async () => {
    await chat("chat-mia", at(HOUR), { author: { handle: "mia", email: "Mia@example.com" } });
    await chat("chat-routine", at(HOUR), { scope: { kind: "kraftwerk", routine: "digest" } });
    assert.deepEqual([(await row(here, "chat-mia"))?.unread, (await row(here, "chat-routine"))?.unread], [false, false]);
    await call(here, "chats.seen", { id: "chat-mia", body: {} });
    assert.equal((await row(here, "chat-mia"))?.unread, true);
  });

  it("a pin is on every device of the person, and on nobody else's", async () => {
    assert.equal((await call(phone, "chats.pin", { id: "chat-old", body: { pinned: true } })).status, 200);
    const pinned = (await row(here, "chat-old"))?.pinnedAt;
    assert.ok(pinned);
    assert.equal((await row(mia, "chat-old"))?.pinnedAt, undefined);
    await call(mia, "chats.pin", { id: "chat-old", body: { pinned: true } });
    await call(mia, "chats.pin", { id: "chat-old", body: { pinned: false } });
    assert.equal((await row(here, "chat-old"))?.pinnedAt, pinned, "taking her own pin off leaves his");
    await call(here, "chats.pin", { id: "chat-old", body: { pinned: false } });
    assert.equal((await row(phone, "chat-old"))?.pinnedAt, undefined);
  });

  it("two changes at once are both kept, also on disk", async () => {
    await Promise.all([call(here, "chats.pin", { id: "chat-old", body: { pinned: true } }), call(mia, "chats.pin", { id: "chat-mia", body: { pinned: true } }), call(here, "chats.pin", { id: "chat-mine", body: { pinned: true } })]);
    const kept = JSON.parse(await readFile(path.join(ws.outputDir, "chat-marks.json"), "utf8")) as Record<string, { pinned: Record<string, string> }>;
    assert.deepEqual(Object.keys(kept["handle:owner"].pinned).sort(), ["chat-mine", "chat-old"]);
    assert.deepEqual(Object.keys(kept["email:mia@example.com"].pinned), ["chat-mia"]);
  });

  it("the account that claimed the machine is the machine's person, also when it comes in from afar", async () => {
    await writeFile(path.join(fx.home, ".kraftwerk", "account.json"), JSON.stringify({ id: "u1", email: "owner@example.com", handle: "owner" }));
    assert.ok((await row(here, "chat-old"))?.pinnedAt, "what was pinned before the machine had an account stays");
    await call(here, "chats.pin", { id: "chat-routine", body: { pinned: true } });
    assert.ok((await row(member("owner"), "chat-routine"))?.pinnedAt);
    assert.ok((await row(member("owner"), "chat-old"))?.pinnedAt);
  });

  it("a private run cannot be marked from afar, and a chat that is not there by nobody", async () => {
    for (const [trust, id, status] of [[phone, "chat-private", 404], [mia, "chat-private", 404], [here, "chat-private", 200], [here, "chat-gone", 404]] as const) {
      assert.equal((await call(trust, "chats.pin", { id, body: { pinned: true } })).status, status, `pin ${id}`);
      assert.equal((await call(trust, "chats.seen", { id, body: {} })).status, status, `seen ${id}`);
    }
    assert.notEqual((await call(here, "chats.pin", { id: "../x", body: { pinned: true } })).status, 200);
  });
});
