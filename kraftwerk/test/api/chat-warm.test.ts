import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { makeProject, startServer, type Fixture, type RunningServer } from "../helpers/project.js";
import type { ChatMeta, StoredChatEvent } from "../../src/core/chat/types.js";
import { quiet } from "../helpers/until.js";

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * `chats.warm`: the chat's agent starts while a message is written, so the
 * message does not wait for it. One agent per chat whatever arrives while
 * it starts, and an agent that was started for what the chat no longer is
 * (another harness since) never becomes the chat's. The agent is the
 * scripted fake (KRAFTWERK_ACP_ADAPTER); it announces its settings once
 * per start, which is how a start shows in the thread.
 */
describe("chats API: warming the agent up", () => {
  let fx: Fixture;
  let srv: RunningServer;
  let origin: string;
  const post = (p: string, body: unknown = {}) =>
    fetch(srv.url + p, { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify(body) });
  const chat = async (id: string) => (await (await fetch(`${srv.url}/api/chats/${id}`)).json()) as { meta: ChatMeta; events: StoredChatEvent[] };
  const starts = (evs: StoredChatEvent[]) => evs.filter((e) => e.type === "config").length;
  async function until<T>(fn: () => Promise<T>, ok: (v: T) => boolean, what: string): Promise<T> {
    for (let i = 0; i < 150; i++) {
      const v = await fn();
      if (ok(v)) return v;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`timed out waiting for ${what}`);
  }
  const create = async (agent = "claude") => (await (await post("/api/chats", { agent, scope: { kind: "kraftwerk" } })).json()) as ChatMeta;

  before(async () => {
    process.env.KRAFTWERK_ACP_ADAPTER = path.join(here, "../helpers/fake-acp-agent.mjs");
    fx = await makeProject();
    srv = await startServer(fx);
    origin = new URL(srv.url).origin;
  });
  after(async () => {
    delete process.env.KRAFTWERK_ACP_ADAPTER;
    (await import("../../src/core/chat/sessions.js")).disposeAllBackends();
    await srv.close();
    await fx.cleanup();
  });

  it("starts the agent without a message: a session, no turn", async () => {
    const meta = await create();
    assert.equal((await chat(meta.id)).meta.sessions?.main, undefined, "no agent before anyone writes");
    const r = await post(`/api/chats/${meta.id}/warm`);
    assert.equal(r.status, 200, await r.text());
    const warm = await until(() => chat(meta.id), (c) => !!c.meta.sessions?.main, "the agent's session");
    assert.equal(starts(warm.events), 1);
    assert.equal(warm.events.some((e) => e.type === "user_message"), false, "nobody said anything");

    // Asked again while the agent is there: nothing happens.
    assert.equal((await post(`/api/chats/${meta.id}/warm`)).status, 200);
    await quiet(300, "no second start");
    assert.equal(starts((await chat(meta.id)).events), 1);

    // The message goes to the agent that is already up.
    assert.equal((await post(`/api/chats/${meta.id}/message`, { text: "remember the word plum" })).status, 200);
    const done = await until(() => chat(meta.id), (c) => c.events.some((e) => e.type === "turn_end"), "the turn");
    assert.equal(starts(done.events), 1, "no second agent for the message");
    assert.equal(done.meta.sessions?.main, warm.meta.sessions?.main);
    assert.ok(done.events.some((e) => e.type === "text" && e.text === "noted"), "the agent answered");
  });

  it("a message sent while the agent still starts waits for that start", async () => {
    const meta = await create();
    // Neither is waited for: the message arrives while the warm-up's agent is on its way.
    const [w, m] = await Promise.all([post(`/api/chats/${meta.id}/warm`), post(`/api/chats/${meta.id}/message`, { text: "remember the word pear" })]);
    assert.equal(w.status, 200);
    assert.equal(m.status, 200);
    const done = await until(() => chat(meta.id), (c) => c.events.some((e) => e.type === "turn_end"), "the turn");
    assert.equal(starts(done.events), 1, "one agent, not one per caller");
    assert.ok(done.events.some((e) => e.type === "text" && e.text === "noted"), "the agent answered");
  });

  it("an agent started for another harness never becomes the chat's", async () => {
    const meta = await create("claude");
    const [w, s] = await Promise.all([post(`/api/chats/${meta.id}/warm`), post(`/api/chats/${meta.id}/agent`, { agent: "codex" })]);
    assert.equal(w.status, 200);
    assert.equal(s.status, 200, await s.text());
    // Long enough for the start that was under way to end.
    await quiet(1500, "the start that was under way ends without leaving a session");
    const c = await chat(meta.id);
    assert.equal(c.meta.agent, "codex");
    assert.equal(c.meta.sessions?.main, undefined, "the chat has no session until codex starts");
    // The switch itself shows what the new harness offers; the old one, up after it, adds nothing.
    const switched = c.events.findIndex((e) => e.type === "agent_switched");
    assert.equal(starts(c.events.slice(switched + 1)), 1, "the old harness says nothing in the chat after the switch");
  });

  it("an unknown chat is refused", async () => {
    assert.equal((await post("/api/chats/chat-2026-01-01-0000-00-none/warm")).status, 409);
  });
});
