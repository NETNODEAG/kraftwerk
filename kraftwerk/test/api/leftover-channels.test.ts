import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { makeProject, startServer, type Fixture, type RunningServer } from "../helpers/project.js";
import { workspaceRecordName } from "../../src/core/instances.js";

/**
 * Channels were removed (2026-12-13). A workspace from before still has a
 * `channels/<slug>/channel.yml`, a channel's chat (scope `{kind: "channel"}`,
 * events with `from`) and a registry record with a `channels` key. None of it
 * may break anything: the chat list, attention, the agents' status and the ⌘K
 * search answer as if it were not there, the old chat answers like an unknown
 * one, and every file stays byte for byte as it was.
 */
describe("leftover channel data", () => {
  let fx: Fixture;
  let srv: RunningServer;
  const chatId = "chat-2026-01-01-0000-00-crew";
  const files: Record<string, string> = {};
  const ev = (o: Record<string, unknown>) => JSON.stringify(o) + "\n";
  const dhh = { kind: "agent", slug: "dhh" };

  before(async () => {
    fx = await makeProject();
    await fx.write("agents/dhh/agent.yml", "name: DHH\nharness: claude\n");
    files["channels/crew/channel.yml"] = "name: Crew\npurpose: ship it\nmembers: [dhh]\nresponder: dhh\n";
    files[`output/chats/${chatId}/meta.json`] = JSON.stringify({
      id: chatId,
      agent: "claude",
      title: "Crew",
      cwd: fx.root,
      scope: { kind: "channel", slug: "crew" },
      sessions: { dhh: "sess-1" },
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    // Left mid-turn with an unanswered approval: were it loaded, the restart cleanup would append to it.
    files[`output/chats/${chatId}/events.jsonl`] =
      ev({ type: "user_message", text: "@dhh push it", seq: 1, ts: "2026-01-01T00:00:00.000Z", from: { kind: "human", name: "you" } }) +
      ev({ type: "turn_start", seq: 2, ts: "2026-01-01T00:00:01.000Z", from: dhh }) +
      ev({ type: "permission_request", requestId: "orphan", title: "push", options: [{ optionId: "allow", name: "Yes" }], seq: 3, ts: "2026-01-01T00:00:02.000Z", from: dhh });
    for (const [rel, content] of Object.entries(files)) await fx.write(rel, content);

    // The registry record an older kraftwerk wrote for this workspace, channels included.
    const dir = path.join(fx.home, ".kraftwerk", "workspaces");
    await mkdir(dir, { recursive: true });
    await writeFile(
      path.join(dir, workspaceRecordName(fx.root)),
      JSON.stringify({ root: fx.root, firstSeen: "2026-01-01T00:00:00Z", lastStarted: "2026-01-01T00:00:00Z", startCount: 1, agents: [], channels: [{ slug: "crew", name: "Crew" }] })
    );
    srv = await startServer(fx);
  });
  after(async () => {
    await srv?.close();
    await fx?.cleanup();
  });

  const get = async (p: string) => {
    const r = await fetch(srv.url + p);
    return { status: r.status, body: (await r.json()) as unknown };
  };

  it("the chat list answers and leaves the channel's chat out", async () => {
    const r = await get("/api/chats");
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const { chats } = r.body as { chats: Array<{ id: string }> };
    assert.ok(Array.isArray(chats));
    assert.equal(chats.some((c) => c.id === chatId), false);
  });

  it("the channel's chat answers like an unknown chat", async () => {
    assert.equal((await get(`/api/chats/${chatId}`)).status, 404);
    const del = await fetch(`${srv.url}/api/chats/${chatId}`, { method: "DELETE", headers: { origin: new URL(srv.url).origin } });
    assert.equal(del.status, 404, "nor can it be deleted from here");
  });

  it("attention answers without the channel's waiting approval", async () => {
    const r = await get("/api/attention");
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.doesNotMatch(JSON.stringify(r.body), new RegExp(chatId));
  });

  it("the agents' status answers; the channel member is not working or waiting", async () => {
    const r = await get("/api/agent-status");
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const dhhStatus = (r.body as Record<string, { waiting?: unknown[]; working?: unknown[] }>).dhh;
    assert.deepEqual(dhhStatus?.waiting ?? [], []);
    assert.deepEqual(dhhStatus?.working ?? [], []);
  });

  it("the ⌘K search answers with agents and projects only", async () => {
    const r = await get("/api/search/agents");
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const self = (r.body as { workspaces: Array<Record<string, unknown> & { current: boolean; agents: Array<{ slug: string }> }> }).workspaces.find((w) => w.current);
    assert.ok(self);
    assert.deepEqual(self.agents.map((a) => a.slug), ["dhh"]);
    assert.equal("channels" in self, false);
  });

  it("leaves every file of the old channel as it was", async () => {
    for (const [rel, content] of Object.entries(files)) assert.equal(await readFile(path.join(fx.root, rel), "utf8"), content, rel);
  });
});
