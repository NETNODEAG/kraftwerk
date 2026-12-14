import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeProject, startServer, type Fixture, type RunningServer } from "../helpers/project.js";
import type { ChatMeta, StoredChatEvent } from "../../src/core/chat/types.js";

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * Switching a chat's harness (chats.setAgent): the chat goes on with another
 * agent, which starts fresh and is handed the conversation so far; a running
 * session is not handed it again. Every harness here is the scripted fake
 * (KRAFTWERK_ACP_ADAPTER) — no coding agent runs, and pi (whose models come
 * from the real `pi` binary) is never picked.
 */
describe("switching a chat's agent", () => {
  let fx: Fixture;
  let srv: RunningServer;
  let origin: string;
  const send = (p: string, body: unknown) =>
    fetch(srv.url + p, { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify(body) });
  const chat = async (id: string) => (await (await fetch(`${srv.url}/api/chats/${id}`)).json()) as { meta: ChatMeta; events: StoredChatEvent[] };
  const texts = (evs: StoredChatEvent[]) => evs.flatMap((e) => (e.type === "text" ? [e.text] : []));
  /** Poll until the predicate holds (the fake agent answers asynchronously). */
  async function until(id: string, ok: (evs: StoredChatEvent[]) => boolean, what: string): Promise<StoredChatEvent[]> {
    for (let i = 0; i < 100; i++) {
      const { events } = await chat(id);
      if (ok(events)) return events;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`timed out waiting for ${what}`);
  }
  /** Say something and wait for the turn to end. */
  async function say(id: string, text: string): Promise<string> {
    const before = (await chat(id)).events.filter((e) => e.type === "turn_end").length;
    assert.equal((await send(`/api/chats/${id}/message`, { text })).status, 200);
    const evs = await until(id, (xs) => xs.filter((e) => e.type === "turn_end").length > before, `the answer to "${text}"`);
    return texts(evs).at(-1) ?? "";
  }
  const newChat = async (): Promise<string> => ((await (await send("/api/chats", { agent: "claude", scope: { kind: "general" } })).json()) as ChatMeta).id;

  before(async () => {
    process.env.KRAFTWERK_ACP_ADAPTER = path.join(here, "../helpers/fake-acp-agent.mjs");
    fx = await makeProject();
    srv = await startServer(fx);
    origin = new URL(srv.url).origin;
  });
  after(async () => {
    delete process.env.KRAFTWERK_ACP_ADAPTER;
    const { disposeAllBackends } = await import("../../src/core/chat/sessions.js");
    await disposeAllBackends();
    await srv.close();
    await fx.cleanup();
  });

  it("goes on with another harness, which reads the conversation so far and offers its own settings", async () => {
    const id = await newChat();
    assert.equal(await say(id, "remember the word pelican"), "noted");
    // The same session remembers on its own: it is not handed the conversation again.
    assert.equal(await say(id, "what did we talk about?"), "earlier: none");

    const r = await send(`/api/chats/${id}/agent`, { agent: "codex" });
    assert.equal(r.status, 200);
    const meta = (await r.json()) as ChatMeta;
    assert.equal(meta.agent, "codex");
    assert.equal(meta.sessions, undefined);
    const { meta: stored, events } = await chat(id);
    assert.equal(stored.agent, "codex");
    const at = events.findIndex((e) => e.type === "agent_switched");
    assert.deepEqual({ ...events[at], seq: 0, ts: "" }, { type: "agent_switched", agent: "codex", from: "claude", seq: 0, ts: "" });
    // The new agent's settings replace the old one's, so its model can be picked before the next message.
    const offered = events.slice(at).find((e) => e.type === "config");
    assert.ok(offered && offered.type === "config" && offered.options.some((o) => o.category === "model"));
    assert.equal((await send(`/api/chats/${id}/config`, { configId: "model", value: "smart" })).status, 200);

    assert.equal(await say(id, "what did we talk about?"), "earlier: remember the word pelican");
    assert.equal(await say(id, "which model now?"), "model: smart");
  });

  it("keeps the chat as it is for its own agent, and refuses an unknown agent or chat and a running turn", async () => {
    const id = await newChat();
    const same = await send(`/api/chats/${id}/agent`, { agent: "claude" });
    assert.equal(same.status, 200);
    assert.ok(!(await chat(id)).events.some((e) => e.type === "agent_switched"));
    assert.equal((await send(`/api/chats/${id}/agent`, { agent: "gpt" })).status, 400);
    assert.equal((await send(`/api/chats/${id}/agent`, {})).status, 400);
    assert.equal((await send("/api/chats/chat-2026-01-01-0000-00-none/agent", { agent: "codex" })).status, 404);

    // A turn waiting on a question is still running: the agent stays until it ends.
    assert.equal((await send(`/api/chats/${id}/message`, { text: "ask a question" })).status, 200);
    await until(id, (xs) => xs.some((e) => e.type === "elicitation_request"), "the question");
    assert.equal((await send(`/api/chats/${id}/agent`, { agent: "codex" })).status, 409);
    assert.equal((await chat(id)).meta.agent, "claude");
    assert.equal((await send(`/api/chats/${id}/cancel`, {})).status, 200);
  });
});
