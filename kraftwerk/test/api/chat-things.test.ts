import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeProject, startServer, type Fixture, type RunningServer } from "../helpers/project.js";
import type { ChatMeta, StoredChatEvent } from "../../src/core/chat/types.js";
import { quiet } from "../helpers/until.js";

/**
 * The things a chat works on (meta.things): a client links and unlinks
 * them by key, and a turn links what the agent made or changed while it
 * ran. The agent is the scripted fake (test/helpers/fake-acp-agent.mjs),
 * which writes files and reports tool calls the way a harness does — no
 * model, no coding agent.
 */
const here = path.dirname(fileURLToPath(import.meta.url));

describe("chats API: the things a chat works on", () => {
  let fx: Fixture;
  let srv: RunningServer;
  let origin: string;
  const send = (p: string, method: string, body?: unknown) =>
    fetch(srv.url + p, { method, headers: { "content-type": "application/json", origin }, body: body === undefined ? undefined : JSON.stringify(body) });
  const newChat = async (): Promise<string> => ((await (await send("/api/chats", "POST", { agent: "claude", scope: { kind: "general" } })).json()) as ChatMeta).id;
  const chat = async (id: string) => (await (await fetch(`${srv.url}/api/chats/${id}`)).json()) as { meta: ChatMeta; events: StoredChatEvent[] };
  const listed = async (id: string) => ((await (await fetch(`${srv.url}/api/chats`)).json()) as { chats: ChatMeta[] }).chats.find((c) => c.id === id);
  /** Say something and wait for the turn to end; answers the turn's events. */
  async function turn(id: string, text: string): Promise<StoredChatEvent[]> {
    const from = (await chat(id)).events.length;
    assert.equal((await send(`/api/chats/${id}/message`, "POST", { text })).status, 200);
    for (let i = 0; i < 150; i++) {
      const events = (await chat(id)).events.slice(from);
      if (events.some((e) => e.type === "turn_end" || e.type === "error")) return events;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`the turn "${text}" did not end`);
  }
  const touched = (events: StoredChatEvent[]): string[] => events.flatMap((e) => (e.type === "touched" ? e.things : []));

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
    disposeAllBackends();
    await srv.close();
    await fx.cleanup();
  });

  it("links and unlinks a thing by its key; the latest is last, and the list carries them", async () => {
    const id = await newChat();
    const link = async (thing: string) => send(`/api/chats/${id}/things`, "POST", { thing });
    const first = await link("workflows:alpha");
    assert.equal(first.status, 200);
    assert.deepEqual(((await first.json()) as ChatMeta).things, ["workflows:alpha"]);
    assert.equal((await link("presentations:relaunch:kickoff")).status, 200);
    // Linked again, it is the one worked on last.
    assert.deepEqual(((await (await link("workflows:alpha")).json()) as ChatMeta).things, ["presentations:relaunch:kickoff", "workflows:alpha"]);
    assert.deepEqual((await listed(id))?.things, ["presentations:relaunch:kickoff", "workflows:alpha"]);
    assert.deepEqual((await chat(id)).meta.things, ["presentations:relaunch:kickoff", "workflows:alpha"]);

    const gone = await send(`/api/chats/${id}/things/${encodeURIComponent("presentations:relaunch:kickoff")}`, "DELETE");
    assert.equal(gone.status, 200);
    assert.deepEqual(((await gone.json()) as ChatMeta).things, ["workflows:alpha"]);
    // One that was not linked changes nothing.
    assert.deepEqual(((await (await send(`/api/chats/${id}/things/${encodeURIComponent("skills:nope")}`, "DELETE")).json()) as ChatMeta).things, ["workflows:alpha"]);
    assert.equal((await send(`/api/chats/${id}/things/${encodeURIComponent("workflows:alpha")}`, "DELETE")).status, 200);
    assert.equal((await listed(id))?.things, undefined);
  });

  it("files have a limit of their own: many of them never push out the chat's other things", async () => {
    const id = await newChat();
    const link = async (thing: string) => send(`/api/chats/${id}/things`, "POST", { thing });
    assert.equal((await link("workflows:alpha")).status, 200);
    let last: ChatMeta | undefined;
    for (let i = 0; i < 45; i++) last = (await (await link(`files:workspace:f${i}.md`)).json()) as ChatMeta;
    const things = last?.things ?? [];
    assert.ok(things.includes("workflows:alpha"), "the workflow stays");
    assert.equal(things.filter((k) => k.startsWith("files:")).length, 40);
    assert.ok(things.includes("files:workspace:f44.md") && !things.includes("files:workspace:f0.md"), "the oldest file goes");
  });

  it("refuses what is no thing's key, and a chat that is not there", async () => {
    const id = await newChat();
    for (const thing of ["", "alpha", "nonsense:alpha", "workflows:", "workflows:a b", "workflows:../x"]) {
      assert.equal((await send(`/api/chats/${id}/things`, "POST", { thing })).status, 400, `"${thing}"`);
    }
    assert.equal((await send(`/api/chats/${id}/things`, "POST", {})).status, 400);
    assert.equal((await send("/api/chats/chat-2020-01-01-0000-00-none/things", "POST", { thing: "workflows:alpha" })).status, 404);
    assert.equal((await send(`/api/chats/chat-2020-01-01-0000-00-none/things/${encodeURIComponent("workflows:alpha")}`, "DELETE")).status, 404);
    assert.equal((await listed(id))?.things, undefined);
  });

  it("a turn links what the agent made: the thing is reported before the turn ends and stays the chat's", async () => {
    const id = await newChat();
    const events = await turn(id, "make workflow flow-a");
    assert.deepEqual(touched(events), ["workflows:flow-a"]);
    assert.ok(events.findIndex((e) => e.type === "touched") < events.findIndex((e) => e.type === "turn_end"), "reported before the turn ends");
    // The tool call's files travel with its event.
    const call = events.find((e) => e.type === "tool_call");
    assert.ok(call?.type === "tool_call" && call.paths?.[0]?.endsWith(path.join("workflows", "flow-a", "workflow.yml")));
    assert.deepEqual((await listed(id))?.things, ["workflows:flow-a"]);
    // Nothing made or changed: nothing new is linked.
    assert.deepEqual(touched(await turn(id, "which model")), []);
    assert.deepEqual((await listed(id))?.things, ["workflows:flow-a"]);
  });

  it("reading a thing links nothing; changing it does, named by a file or by its name in a command", async () => {
    const id = await newChat();
    // Not in the second the workflow was written in: "changed since the turn began" is told by the file's time.
    await quiet(1100, "file times have moved on by a whole second");
    assert.deepEqual(touched(await turn(id, "read workflow flow-a")), []);
    assert.equal((await listed(id))?.things, undefined);
    assert.deepEqual(touched(await turn(id, "refine workflow flow-a")), ["workflows:flow-a"]);
    assert.deepEqual((await listed(id))?.things, ["workflows:flow-a"]);
  });

  it("a new thing nothing names is the turn's when no other turn ran", async () => {
    const id = await newChat();
    assert.deepEqual(touched(await turn(id, "make bundle quiet-notes quietly")), ["knowledge:quiet-notes"]);
    assert.deepEqual((await listed(id))?.things, ["knowledge:quiet-notes"]);
  });

  it("a run is linked to the chat that started it, also when it starts after the turn; one no chat started is nobody's", async () => {
    const id = await newChat();
    const other = await newChat();
    await turn(other, "which model");
    await fx.write("output/runs/2026-01-02-0304-05-by-hand/trace.jsonl", JSON.stringify({ ts: new Date().toISOString(), event: "run_start", workflow: "alpha", request: "" }) + "\n");
    assert.deepEqual(touched(await turn(id, "start run 2026-01-02-0304-06-alpha")), []);
    const key = "runs:2026-01-02-0304-06-alpha";
    for (let i = 0; i < 100 && !(await listed(id))?.things; i++) await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual((await listed(id))?.things, [key]);
    assert.deepEqual(touched((await chat(id)).events), [key], "reported once, to who has the chat open");
    assert.equal((await listed(other))?.things, undefined);
    // Taken off, it stays off.
    await send(`/api/chats/${id}/things/${encodeURIComponent(key)}`, "DELETE");
    await fx.write("output/runs/2026-01-02-0304-07-by-hand/trace.jsonl", "{}\n");
    await quiet(800, "the thing taken off is not linked again");
    assert.equal((await listed(id))?.things, undefined);
  });
});
