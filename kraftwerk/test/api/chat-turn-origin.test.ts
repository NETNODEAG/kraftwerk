import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeProject, startServer, type Fixture, type RunningServer } from "../helpers/project.js";
import type { ChatMeta, StoredChatEvent } from "../../src/core/chat/types.js";
import type { ChatRow } from "../../src/core/chat/sessions.js";
import type { ListedRoutine } from "../../src/core/routines.js";

/**
 * Whose turn runs in a chat (`startedBy` on a chat's row, `TurnOrigin`): a
 * routine's, a skill's — for that turn only. A chat a routine opened is a
 * conversation once its turn ended, and a chat that ran a skill does not
 * run it in the turns that follow; a list that says "running" reads this,
 * not what the chat belongs to. The agent is the scripted fake
 * (test/helpers/fake-acp-agent.mjs), whose turn stays open on a permission
 * request — no model, no coding agent.
 */
const here = path.dirname(fileURLToPath(import.meta.url));

describe("chats API: what started the turn that runs", () => {
  let fx: Fixture;
  let srv: RunningServer;
  let origin: string;
  const send = (p: string, body?: unknown) => fetch(srv.url + p, { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify(body ?? {}) });
  const row = async (id: string) => ((await (await fetch(`${srv.url}/api/chats`)).json()) as { chats: ChatRow[] }).chats.find((c) => c.id === id)!;
  const routine = async (id: string) => ((await (await fetch(`${srv.url}/api/routines`)).json()) as { routines: ListedRoutine[] }).routines.find((r) => r.id === id)!;
  async function until(id: string, what: string, done: (r: ChatRow) => boolean): Promise<ChatRow> {
    for (let i = 0; i < 150; i++) {
      const r = await row(id);
      if (done(r)) return r;
      await new Promise((ok) => setTimeout(ok, 100));
    }
    throw new Error(`the chat never was ${what}`);
  }
  const newChat = async () => ((await (await send("/api/chats", { agent: "claude", scope: { kind: "general" } })).json()) as ChatMeta).id;
  /** Say something and wait for the agent's permission request: the row as it stands then. */
  async function asked(id: string, text: string): Promise<ChatRow> {
    assert.equal((await send(`/api/chats/${id}/message`, { text })).status, 200);
    return until(id, "waiting for an approval", (r) => r.awaitingApproval);
  }
  /** Allow what the agent asked for last and wait for the turn to end. */
  async function allow(id: string): Promise<ChatRow> {
    const { events } = (await (await fetch(`${srv.url}/api/chats/${id}`)).json()) as { events: StoredChatEvent[] };
    const request = events.filter((e) => e.type === "permission_request").pop();
    assert.ok(request?.type === "permission_request");
    assert.equal((await send(`/api/chats/${id}/permission`, { requestId: request.requestId, optionId: "allow" })).status, 200);
    return until(id, "through", (r) => !r.busy);
  }

  before(async () => {
    process.env.KRAFTWERK_ACP_ADAPTER = path.join(here, "../helpers/fake-acp-agent.mjs");
    fx = await makeProject();
    await fx.write("skills/digest/SKILL.md", "---\nname: digest\ndescription: writes the weekly digest\n---\n# Digest\nWrite it.\n");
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

  it("a person's plain message starts a turn that is nobody's", async () => {
    const id = await newChat();
    const mid = await asked(id, "install it");
    assert.equal(mid.busy, true);
    assert.equal("startedBy" in mid, false, "left out, not null");
    await allow(id);
  });

  it("a skill's command makes the turn the skill's, by the name it is listed under, until the turn ends — not the turns after it", async () => {
    const id = await newChat();
    // Typed in another case: the row names the skill as the list does.
    const mid = await asked(id, "/Digest install it");
    assert.deepEqual(mid.startedBy, { skill: "digest" });
    assert.equal("startedBy" in (await allow(id)), false, "the turn ended");

    // The same chat, a message that is no command: the skill is not running.
    assert.equal("startedBy" in (await asked(id, "install it again")), false);
    await allow(id);

    // A command that names no skill is a message like any other.
    assert.equal("startedBy" in (await asked(id, "/no-such-skill install it")), false);
    await allow(id);
  });

  it("a routine's run is the routine's turn; somebody who goes on in its chat is not the routine running", async () => {
    // Fires tomorrow at the earliest: only "run now" starts it.
    const due = new Date(Date.now() + 86_400_000);
    assert.equal((await send("/api/routines", { name: "Nightly", schedule: `0 3 ${due.getDate()} ${due.getMonth() + 1} *`, prompt: "install it" })).status, 200);
    const { chatId } = (await (await send("/api/routines/nightly/run")).json()) as { chatId: string };
    const mid = await until(chatId, "waiting for an approval", (r) => r.awaitingApproval);
    assert.deepEqual(mid.startedBy, { routine: true });
    assert.equal((await routine("nightly")).awaitingApproval, true, "its run waits for you");
    assert.equal("startedBy" in (await allow(chatId)), false, "the run ended");
    assert.equal((await routine("nightly")).awaitingApproval, undefined);

    // A follow-up in the chat of that run: the chat waits, the routine does not.
    const later = await asked(chatId, "install it again");
    assert.equal("startedBy" in later, false);
    assert.equal((await routine("nightly")).lastChatId, chatId);
    assert.equal((await routine("nightly")).awaitingApproval, undefined, "a conversation, not the routine's run");
    await allow(chatId);
  });

  it("a routine whose prompt is a skill's command runs the skill too", async () => {
    const due = new Date(Date.now() + 86_400_000);
    assert.equal((await send("/api/routines", { name: "Weekly digest", schedule: `0 3 ${due.getDate()} ${due.getMonth() + 1} *`, prompt: "/digest install it" })).status, 200);
    const { chatId } = (await (await send("/api/routines/weekly-digest/run")).json()) as { chatId: string };
    const mid = await until(chatId, "waiting for an approval", (r) => r.awaitingApproval);
    assert.deepEqual(mid.startedBy, { routine: true, skill: "digest" });
    await allow(chatId);
  });
});
