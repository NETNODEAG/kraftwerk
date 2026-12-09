import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeProject, startServer, type Fixture, type RunningServer } from "../helpers/project.js";
import type { ChatMeta, StoredChatEvent } from "../../src/core/chat/types.js";

/**
 * A chat's title: the start of its first message until the agent names its
 * own session (a short generated title, ACP `session_info_update`), which
 * then is the chat's — until a person renames it. The agent is the scripted
 * fake (test/helpers/fake-acp-agent.mjs): `call this chat "<title>"` names
 * the session — no model, no coding agent.
 */
const here = path.dirname(fileURLToPath(import.meta.url));

describe("chats API: the title the agent gives its session", () => {
  let fx: Fixture;
  let srv: RunningServer;
  let origin: string;
  const send = (p: string, method: string, body?: unknown) =>
    fetch(srv.url + p, { method, headers: { "content-type": "application/json", origin }, body: body === undefined ? undefined : JSON.stringify(body) });
  const chat = async (id: string) => (await (await fetch(`${srv.url}/api/chats/${id}`)).json()) as { meta: ChatMeta; events: StoredChatEvent[] };
  const listed = async (id: string) => ((await (await fetch(`${srv.url}/api/chats`)).json()) as { chats: ChatMeta[] }).chats.find((c) => c.id === id)!;
  /** Say something and wait for the turn to end. */
  async function turn(id: string, text: string): Promise<void> {
    const from = (await chat(id)).events.length;
    assert.equal((await send(`/api/chats/${id}/message`, "POST", { text })).status, 200);
    for (let i = 0; i < 150; i++) {
      if ((await chat(id)).events.slice(from).some((e) => e.type === "turn_end" || e.type === "error")) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`the turn "${text}" did not end`);
  }

  before(async () => {
    process.env.KRAFTWERK_ACP_ADAPTER = path.join(here, "../helpers/fake-acp-agent.mjs");
    fx = await makeProject();
    srv = await startServer(fx);
    origin = new URL(srv.url).origin;
  });
  after(async () => {
    delete process.env.KRAFTWERK_ACP_ADAPTER;
    // The fake agents are child processes: stop them, or the test process stays alive.
    const { disposeAllBackends } = await import("../../src/core/chat/sessions.js");
    await disposeAllBackends();
    await srv.close();
    await fx.cleanup();
  });

  it("replaces the first message as the title, and a later title of the agent's replaces its earlier one", async () => {
    const id = ((await (await send("/api/chats", "POST", { agent: "claude", scope: { kind: "general" } })).json()) as ChatMeta).id;
    await turn(id, 'please look at the numbers of the third quarter and call this chat "Quarterly numbers"');
    let meta = (await chat(id)).meta;
    assert.equal(meta.title, "Quarterly numbers");
    assert.equal(meta.titledBy, "agent");
    assert.equal((await listed(id)).title, "Quarterly numbers", "the list has it");

    await turn(id, 'now call this chat "Q3 numbers,   reviewed"');
    meta = (await chat(id)).meta;
    assert.equal(meta.title, "Q3 numbers, reviewed", "on one line, like any title");
    assert.equal(meta.titledBy, "agent");
  });

  it("leaves a name a person chose alone", async () => {
    const id = ((await (await send("/api/chats", "POST", { agent: "claude", scope: { kind: "general" } })).json()) as ChatMeta).id;
    await turn(id, 'call this chat "Agent’s idea"');
    assert.equal((await chat(id)).meta.title, "Agent’s idea");
    const renamed = await send(`/api/chats/${id}`, "PATCH", { title: "Mine" });
    assert.equal(renamed.status, 200);
    assert.equal(((await renamed.json()) as ChatMeta).titledBy, undefined, "no longer the agent's");

    await turn(id, 'call this chat "Agent again"');
    const meta = (await chat(id)).meta;
    assert.equal(meta.title, "Mine");
    assert.equal(meta.titledBy, undefined);
  });

  it("a chat whose agent names nothing keeps the start of its first message", async () => {
    const id = ((await (await send("/api/chats", "POST", { agent: "claude", scope: { kind: "general" } })).json()) as ChatMeta).id;
    await turn(id, "which model   are you?");
    const meta = (await chat(id)).meta;
    assert.equal(meta.title, "which model are you?");
    assert.equal(meta.titledBy, undefined);
  });
});
