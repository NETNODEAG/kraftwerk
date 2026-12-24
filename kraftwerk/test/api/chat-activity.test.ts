import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeProject, startServer, type Fixture, type RunningServer } from "../helpers/project.js";
import type { ChatMeta, StoredChatEvent } from "../../src/core/chat/types.js";
import type { ChatRow } from "../../src/core/chat/sessions.js";
import { permissionAbout } from "../../src/core/chat/acp.js";
import { activityOf, lastActivity } from "../../src/core/chat/activity.js";

/**
 * What a list says an agent is doing mid-turn (`activity` on a chat's row):
 * thinking, working or writing, read from the turn's events. The agent is
 * the scripted fake (test/helpers/fake-acp-agent.mjs), whose turn stays
 * open on a permission request — no model, no coding agent.
 */
const here = path.dirname(fileURLToPath(import.meta.url));

describe("chats API: what the agent is doing", () => {
  let fx: Fixture;
  let srv: RunningServer;
  let origin: string;
  const send = (p: string, body?: unknown) => fetch(srv.url + p, { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify(body ?? {}) });
  const row = async (id: string) => ((await (await fetch(`${srv.url}/api/chats`)).json()) as { chats: ChatRow[] }).chats.find((c) => c.id === id)!;
  const events = async (id: string) => ((await (await fetch(`${srv.url}/api/chats/${id}`)).json()) as { events: StoredChatEvent[] }).events;
  async function until(id: string, what: string, done: (r: ChatRow) => boolean): Promise<ChatRow> {
    for (let i = 0; i < 150; i++) {
      const r = await row(id);
      if (done(r)) return r;
      await new Promise((ok) => setTimeout(ok, 100));
    }
    throw new Error(`the chat never was ${what}`);
  }
  /** Say something, wait for the agent's permission request, and answer the row as it stands then. */
  async function asked(text: string): Promise<{ id: string; row: ChatRow }> {
    const id = ((await (await send("/api/chats", { agent: "claude", scope: { kind: "general" } })).json()) as ChatMeta).id;
    assert.equal((await row(id)).activity, undefined, "nothing is going on in a chat nobody wrote in");
    assert.equal((await send(`/api/chats/${id}/message`, { text })).status, 200);
    return { id, row: await until(id, "waiting for an approval", (r) => r.awaitingApproval) };
  }
  /** Allow what the agent asked for and wait for the turn to end. */
  async function allow(id: string): Promise<ChatRow> {
    const request = (await events(id)).find((e) => e.type === "permission_request");
    assert.ok(request?.type === "permission_request");
    assert.equal((await send(`/api/chats/${id}/permission`, { requestId: request.requestId, optionId: "allow" })).status, 200);
    return until(id, "through", (r) => !r.busy);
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

  it("a turn that has shown nothing yet is thinking; once it ends the row says nothing", async () => {
    const { id, row: mid } = await asked("install it");
    assert.equal(mid.busy, true);
    assert.equal(mid.activity, "thinking");
    const end = await allow(id);
    assert.equal(end.activity, undefined);
    assert.equal("activity" in end, false, "left out, not null");
  });

  it("a tool that runs is working", async () => {
    const { id, row: mid } = await asked("think, run and ask");
    assert.deepEqual((await events(id)).filter((e) => e.type === "thought" || e.type === "tool_call").map((e) => e.type), ["thought", "tool_call"]);
    assert.equal(mid.activity, "working");
    assert.equal((await allow(id)).activity, undefined);
  });

  it("an approval says what will run, in full, and what it is for", async () => {
    const { id } = await asked("ask to push");
    const request = (await events(id)).find((e) => e.type === "permission_request");
    assert.ok(request?.type === "permission_request");
    assert.equal(request.command, "cd /srv/playbooks; git push -q origin HEAD:master 2>&1 | tail -3; ./check.sh web1 1");
    assert.equal(request.note, "Push the commit and check web1");
    await allow(id);
    const long = "x".repeat(5000);
    assert.deepEqual(permissionAbout({ rawInput: { command: long } }), { command: long }, "never clipped");
    assert.deepEqual(permissionAbout({ rawInput: { command: ["ls"] }, locations: [{ path: "/a.md" }] }), { paths: ["/a.md"] });
    assert.deepEqual(permissionAbout({}), {});
  });

  it("reads the activity off an event: thought, text, a tool that runs or is through, a subagent", () => {
    assert.equal(activityOf({ type: "user_message", text: "go" }), "thinking");
    assert.equal(activityOf({ type: "thought", text: "hm" }), "thinking");
    assert.equal(activityOf({ type: "text", text: "so" }), "writing");
    assert.equal(activityOf({ type: "tool_call", callId: "1", title: "npm test", status: "in_progress" }), "working");
    assert.equal(activityOf({ type: "tool_update", callId: "1", status: "completed" }), "thinking", "the model has the turn again");
    // A subagent that thinks or writes is the agent at work.
    assert.equal(activityOf({ type: "text", text: "so", subagent: "s1" }), "working");
    assert.equal(activityOf({ type: "thought", text: "hm", subagent: "s1" }), "working");
    assert.equal(activityOf({ type: "usage", used: 1, size: 2 }), undefined, "says nothing about it");
    // A transcript ends on the last event that says one; usage and the like are passed over.
    assert.equal(lastActivity([]), "thinking");
    assert.equal(lastActivity([{ type: "user_message", text: "go" }, { type: "text", text: "so" }, { type: "usage", used: 1, size: 2 }]), "writing");
  });
});
