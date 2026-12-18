import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { makeProject, startServer, type Fixture, type RunningServer } from "../helpers/project.js";
import type { ChatMeta } from "../../src/core/chat/types.js";
import type { RoutineStatus } from "../../src/core/routines.js";

type ChatRow = ChatMeta & { busy: boolean; awaitingApproval: boolean };

/**
 * The chat list and routine status carry the "a human needs to answer" flag
 * the UI turns into the needs-approval chip. No agent is spawned here (a
 * chat only gets its backend on the first message), so both read false.
 */
describe("chats API: approval state", () => {
  let fx: Fixture;
  let srv: RunningServer;
  before(async () => {
    fx = await makeProject();
    srv = await startServer(fx);
  });
  after(async () => {
    await srv.close();
    await fx.cleanup();
  });

  const post = (url: string, body: unknown) =>
    fetch(srv.url + url, {
      method: "POST",
      headers: { "content-type": "application/json", origin: new URL(srv.url).origin },
      body: JSON.stringify(body),
    });

  it("lists every chat with busy and awaitingApproval flags", async () => {
    const created = await post("/api/chats", { agent: "claude", scope: { kind: "general" } });
    assert.equal(created.status, 200);
    const meta = (await created.json()) as ChatMeta;
    const list = (await (await fetch(srv.url + "/api/chats")).json()) as { chats: ChatRow[] };
    const row = list.chats.find((c) => c.id === meta.id);
    assert.ok(row, "created chat is listed");
    assert.equal(row.busy, false);
    assert.equal(row.awaitingApproval, false);
  });

  /**
   * An agent's chat names no project in its scope, so one started in a
   * project (or moved there later) carries it in meta.project, and is
   * listed with that project.
   */
  it("files an agent's chat under a project at the start and later; other chats and unknown projects are refused", async () => {
    const on = await fetch(srv.url + "/api/settings", {
      method: "PUT",
      headers: { "content-type": "application/json", origin: new URL(srv.url).origin },
      body: JSON.stringify({ projects: { enabled: true, root: "kraftwerk-data/projects" } }),
    });
    assert.equal(on.status, 200, await on.text());
    assert.equal((await post("/api/agents", { name: "Crm", emoji: "💼", harness: "claude", system: "crm" })).status, 200);
    for (const title of ["Pistor", "Webinars"]) assert.equal((await post("/api/projects", { title })).status, 201);
    const row = async (id: string) => ((await (await fetch(srv.url + "/api/chats")).json()) as { chats: ChatRow[] }).chats.find((c) => c.id === id);

    const started = await post("/api/chats", { agent: "claude", scope: { kind: "agent", slug: "crm" }, project: "pistor" });
    assert.equal(started.status, 200);
    const meta = (await started.json()) as ChatMeta;
    assert.equal(meta.project, "pistor");
    assert.equal((await row(meta.id))?.project, "pistor", "listed with the project");

    const plain = (await (await post("/api/chats", { agent: "claude", scope: { kind: "agent", slug: "crm" } })).json()) as ChatMeta;
    assert.equal(plain.project, undefined);
    assert.equal((await post("/api/chats", { agent: "claude", scope: { kind: "agent", slug: "crm" }, project: "nope" })).status, 404);
    assert.equal((await post("/api/chats", { agent: "claude", scope: { kind: "general" }, project: "pistor" })).status, 400);

    let r = await post(`/api/chats/${plain.id}/project`, { project: "webinars" });
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as ChatMeta).project, "webinars");
    assert.equal((await row(plain.id))?.project, "webinars");
    r = await post(`/api/chats/${plain.id}/project`, { project: null });
    assert.equal(r.status, 200);
    assert.equal((await row(plain.id))?.project, undefined, "under no project again");

    assert.equal((await post(`/api/chats/${plain.id}/project`, { project: "nope" })).status, 404);
    assert.equal((await post("/api/chats/chat-2026-01-01-0000-00-zzzz/project", { project: "pistor" })).status, 404);
    const general = (await (await post("/api/chats", { agent: "claude", scope: { kind: "general" } })).json()) as ChatMeta;
    assert.equal((await post(`/api/chats/${general.id}/project`, { project: "pistor" })).status, 409);
  });

  it("renames a chat; an empty name, an unknown chat and a cross-origin rename are refused", async () => {
    const meta = (await (await post("/api/chats", { agent: "claude", scope: { kind: "general" } })).json()) as ChatMeta;
    const patch = (id: string, body: unknown, origin = new URL(srv.url).origin) =>
      fetch(`${srv.url}/api/chats/${id}`, { method: "PATCH", headers: { "content-type": "application/json", origin }, body: JSON.stringify(body) });
    let r = await patch(meta.id, { title: "  Repo   setup " + "x".repeat(100) });
    assert.equal(r.status, 200);
    const title = ((await r.json()) as { meta: ChatMeta }).meta.title;
    assert.equal(title.length, 80);
    assert.ok(title.startsWith("Repo setup x"));
    const row = ((await (await fetch(srv.url + "/api/chats")).json()) as { chats: ChatRow[] }).chats.find((c) => c.id === meta.id);
    assert.equal(row?.title, title);
    assert.equal((await patch(meta.id, { title: "   " })).status, 400);
    assert.equal((await patch("chat-2000-01-01-0000-00-none", { title: "x" })).status, 404);
    assert.equal((await patch(meta.id, { title: "evil" }, "https://evil.example")).status, 403);
  });

  /**
   * Forking needs a session the agent already holds; refusing early keeps
   * these cases from spawning an agent. A chat the agent never answered
   * in has nothing to fork, and pi has no session to fork at all.
   */
  it("refuses to fork a chat without a session, a pi or antigravity chat, and an unknown chat", async () => {
    const created = await post("/api/chats", { agent: "claude", scope: { kind: "general" } });
    const meta = (await created.json()) as ChatMeta;
    const fresh = await post(`/api/chats/${meta.id}/fork`, {});
    assert.equal(fresh.status, 409);
    assert.match(((await fresh.json()) as { error: string }).error, /nothing to fork yet/);

    const pi = (await (await post("/api/chats", { agent: "pi", scope: { kind: "general" } })).json()) as ChatMeta;
    const piFork = await post(`/api/chats/${pi.id}/fork`, {});
    assert.equal(piFork.status, 409);
    assert.match(((await piFork.json()) as { error: string }).error, /pi chats/);

    // Antigravity chats are made like any other; agy has no session fork.
    const agy = await post("/api/chats", { agent: "antigravity", scope: { kind: "general" } });
    assert.equal(agy.status, 200);
    const agyFork = await post(`/api/chats/${((await agy.json()) as ChatMeta).id}/fork`, {});
    assert.equal(agyFork.status, 409);
    assert.match(((await agyFork.json()) as { error: string }).error, /not supported by antigravity/);

    const missing = await post("/api/chats/chat-2026-01-01-0000-00-none/fork", {});
    assert.equal(missing.status, 404);
  });

  /** Resetting forgets the stored session and tells the thread; no agent is spawned for it. */
  it("resets a chat's session and refuses an unknown chat", async () => {
    const created = await post("/api/chats", { agent: "claude", scope: { kind: "general" } });
    const meta = (await created.json()) as ChatMeta;
    const r = await post(`/api/chats/${meta.id}/reset-session`, {});
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as ChatMeta).sessions, undefined);
    const chat = (await (await fetch(`${srv.url}/api/chats/${meta.id}`)).json()) as { events: Array<{ type: string; message?: string }> };
    assert.ok(chat.events.some((e) => e.type === "error" && /session reset/.test(e.message ?? "")));
    assert.equal((await post("/api/chats/chat-2026-01-01-0000-00-none/reset-session", {})).status, 404);
  });

  /** The agent-facing controls refuse cleanly when no agent is up (nothing is spawned for them). */
  it("steering, settings, task stop and questions refuse without an agent or a pending request", async () => {
    const created = await post("/api/chats", { agent: "claude", scope: { kind: "general" } });
    const meta = (await created.json()) as ChatMeta;
    assert.equal((await post(`/api/chats/${meta.id}/config`, { configId: "model", value: "x" })).status, 409);
    assert.equal((await post(`/api/chats/${meta.id}/task-stop`, { taskId: "t" })).status, 409);
    assert.equal((await post(`/api/chats/${meta.id}/elicitation`, { requestId: "nope", action: "accept", content: {} })).status, 409);
    assert.equal((await post(`/api/chats/${meta.id}/elicitation`, { requestId: "nope", action: "maybe" })).status, 400);
    assert.equal((await post("/api/chats/chat-2026-01-01-0000-00-none/steer", { text: "hi" })).status, 409);
  });

  /** Files dropped into a chat are stored under it and served back; names are sanitized. */
  it("stores and serves attachments", async () => {
    const created = await post("/api/chats", { agent: "claude", scope: { kind: "general" } });
    const meta = (await created.json()) as ChatMeta;
    const up = await fetch(`${srv.url}/api/chats/${meta.id}/attachments`, {
      method: "POST",
      headers: { "content-type": "image/png", "x-file-name": encodeURIComponent("my shot (1).png"), origin: new URL(srv.url).origin },
      body: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
    });
    assert.equal(up.status, 200);
    const a = (await up.json()) as { name: string; mimeType: string; size: number };
    assert.match(a.name, /^\d{8}-\d{6}-my-shot-1-\.png$|^\d{8}-\d{6}-my-shot-1\.png$/);
    assert.equal(a.mimeType, "image/png");
    assert.equal(a.size, 4);
    const got = await fetch(`${srv.url}/api/chats/${meta.id}/attachments/${a.name}`);
    assert.equal(got.status, 200);
    assert.equal(got.headers.get("content-type"), "image/png");
    assert.equal(Buffer.from(await got.arrayBuffer()).length, 4);
    assert.equal((await fetch(`${srv.url}/api/chats/${meta.id}/attachments/..%2Fmeta.json`)).status, 404);
    assert.equal((await fetch(`${srv.url}/api/chats/${meta.id}/attachments/nope.png`)).status, 404);
  });

  /** Whoever may write to a chat may attach a page or an SVG; opened in a tab it must not run as the inspector. */
  it("serves an attached page or SVG without scripts, in an origin of its own", async () => {
    const meta = (await (await post("/api/chats", { agent: "claude", scope: { kind: "general" } })).json()) as ChatMeta;
    const attach = async (name: string, type: string, body: string) => {
      const up = await fetch(`${srv.url}/api/chats/${meta.id}/attachments`, {
        method: "POST",
        headers: { "content-type": type, "x-file-name": encodeURIComponent(name), origin: new URL(srv.url).origin },
        body,
      });
      assert.equal(up.status, 200, name);
      const a = (await up.json()) as { name: string };
      return fetch(`${srv.url}/api/chats/${meta.id}/attachments/${a.name}`);
    };
    const svg = await attach("logo.svg", "image/svg+xml", `<svg xmlns="http://www.w3.org/2000/svg"><script>fetch("/api/chats")</script></svg>`);
    assert.equal(svg.headers.get("content-type"), "image/svg+xml");
    assert.equal(svg.headers.get("content-security-policy"), "sandbox");
    const page = await attach("report.html", "text/html", "<script>fetch('/api/chats')</script>");
    assert.match(page.headers.get("content-type") ?? "", /^text\/html/);
    assert.equal(page.headers.get("content-security-policy"), "sandbox");
    assert.equal(page.headers.get("x-content-type-options"), "nosniff");
    // A picture is shown as it is.
    const png = await attach("shot.png", "image/png", "\x89PNG");
    assert.equal(png.headers.get("content-security-policy"), null);
  });

  /** A fork carries the attachments along, so the copy survives the original's deletion. */
  it("copies attachments into a forked chat", async () => {
    const created = await post("/api/chats", { agent: "claude", scope: { kind: "general" } });
    const meta = (await created.json()) as ChatMeta;
    const up = await fetch(`${srv.url}/api/chats/${meta.id}/attachments`, {
      method: "POST",
      headers: { "content-type": "text/plain", "x-file-name": "note.txt", origin: new URL(srv.url).origin },
      body: "hello",
    });
    const a = (await up.json()) as { name: string };
    // The fork itself needs a live agent (never from a test); the copy step is what carries the files.
    const copy = (await (await post("/api/chats", { agent: "claude", scope: { kind: "general" } })).json()) as ChatMeta;
    const { copyChatFiles } = await import("../../src/core/chat/store.js");
    await copyChatFiles(meta.id, copy.id);
    const got = await fetch(`${srv.url}/api/chats/${copy.id}/attachments/${a.name}`);
    assert.equal(got.status, 200);
    assert.equal(await got.text(), "hello");
    // And a chat without attachments copies cleanly too.
    const bare = (await (await post("/api/chats", { agent: "claude", scope: { kind: "general" } })).json()) as ChatMeta;
    await copyChatFiles(bare.id, copy.id);
  });

  it("answering a permission nobody asked for is a 409, not a crash", async () => {
    const created = await post("/api/chats", { agent: "claude", scope: { kind: "general" } });
    const meta = (await created.json()) as ChatMeta;
    const r = await post(`/api/chats/${meta.id}/permission`, { requestId: "nope", optionId: "allow" });
    assert.equal(r.status, 409);
  });

  /**
   * An inspector restart kills every agent process. What the transcript
   * still shows as in flight (a permission request nobody answered, an
   * agent mid-turn) can never finish, so the first load from disk closes
   * it out in the transcript: the request resolves to dismissed, the open
   * turn ends with an error naming the restart. Reading again adds nothing.
   */
  it("closes permission requests and turns a restart left open", async () => {
    const id = "chat-2026-01-01-0000-00-stale";
    const ev = (o: Record<string, unknown>) => JSON.stringify(o) + "\n";
    await fx.write(
      `output/chats/${id}/meta.json`,
      JSON.stringify({
        id,
        agent: "claude",
        title: "Push it",
        cwd: fx.root,
        scope: { kind: "agent", slug: "dhh" },
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      })
    );
    await fx.write(
      `output/chats/${id}/events.jsonl`,
      ev({ type: "user_message", text: "push it", seq: 1, ts: "2026-01-01T00:00:00.000Z" }) +
        ev({ type: "permission_request", requestId: "done", title: "lint", options: [{ optionId: "allow", name: "Yes" }], seq: 2, ts: "2026-01-01T00:00:02.000Z" }) +
        ev({ type: "permission_resolved", requestId: "done", optionId: "allow", seq: 3, ts: "2026-01-01T00:00:03.000Z" }) +
        ev({ type: "permission_request", requestId: "orphan", title: "push", options: [{ optionId: "allow", name: "Yes" }], seq: 4, ts: "2026-01-01T00:00:04.000Z" })
    );
    type Ev = { type: string; seq: number; requestId?: string; optionId?: string | null; message?: string };
    const load = async () => ((await (await fetch(`${srv.url}/api/chats/${id}`)).json()) as { events: Ev[]; busy: boolean }).events;
    const events = await load();
    const added = events.filter((e) => e.seq > 4);
    assert.deepEqual(
      added.map((e) => e.type),
      ["permission_resolved", "error"]
    );
    assert.equal(added[0].requestId, "orphan");
    assert.equal(added[0].optionId, null);
    assert.match(added[1].message ?? "", /the agent was interrupted by an inspector restart — send another message/);
    assert.equal((await load()).length, events.length, "a second read settles nothing new");
    const again = await post(`/api/chats/${id}/permission`, { requestId: "orphan", optionId: "allow" });
    assert.equal(again.status, 409);
  });

  it("closes the open turn of an ordinary chat a restart interrupted", async () => {
    const id = "chat-2026-01-01-0000-00-plain";
    const ev = (o: Record<string, unknown>) => JSON.stringify(o) + "\n";
    await fx.write(
      `output/chats/${id}/meta.json`,
      JSON.stringify({ id, agent: "claude", title: "t", cwd: fx.root, scope: { kind: "general" }, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" })
    );
    await fx.write(
      `output/chats/${id}/events.jsonl`,
      ev({ type: "user_message", text: "hi", seq: 1, ts: "2026-01-01T00:00:00.000Z" }) +
        ev({ type: "turn_end", stopReason: "end_turn", seq: 2, ts: "2026-01-01T00:00:01.000Z" }) +
        ev({ type: "user_message", text: "and now?", seq: 3, ts: "2026-01-01T00:00:02.000Z" })
    );
    const { events } = (await (await fetch(`${srv.url}/api/chats/${id}`)).json()) as { events: Array<{ type: string; seq: number; message?: string }> };
    assert.deepEqual(events.filter((e) => e.seq > 3).map((e) => e.type), ["error"]);
    assert.match(events[events.length - 1].message ?? "", /the agent was interrupted by an inspector restart — send another message/);
  });

  /**
   * A phone reads a chat through the relay: it names the event types it shows and the last event it
   * holds, and gets only those — most of a long transcript is command lists it never reads.
   */
  it("leaves out the events a reader did not ask for: ?types and ?after, in the chat and in its stream", async () => {
    const id = "chat-2026-01-01-0000-00-slim";
    const ev = (o: Record<string, unknown>) => JSON.stringify(o) + "\n";
    await fx.write(
      `output/chats/${id}/meta.json`,
      JSON.stringify({ id, agent: "claude", title: "t", cwd: fx.root, scope: { kind: "general" }, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" })
    );
    await fx.write(
      `output/chats/${id}/events.jsonl`,
      ev({ type: "user_message", text: "hi", seq: 1, ts: "2026-01-01T00:00:00.000Z" }) +
        ev({ type: "commands", commands: [{ name: "a-long-list" }], seq: 2, ts: "2026-01-01T00:00:01.000Z" }) +
        ev({ type: "text", text: "hello", seq: 3, ts: "2026-01-01T00:00:02.000Z" }) +
        ev({ type: "turn_end", stopReason: "end_turn", seq: 4, ts: "2026-01-01T00:00:03.000Z" })
    );
    type Chat = { meta: { id: string }; busy: boolean; events: Array<{ type: string; seq: number }> };
    const read = async (query: string) => (await (await fetch(`${srv.url}/api/chats/${id}${query}`)).json()) as Chat;
    const seqs = (c: Chat) => c.events.map((e) => e.seq);

    assert.deepEqual(seqs(await read("")), [1, 2, 3, 4], "everything, as before, when nothing is asked");
    const typed = await read("?types=user_message,text,turn_end");
    assert.deepEqual(seqs(typed), [1, 3, 4]);
    assert.equal(typed.meta.id, id, "the meta comes with it");
    assert.equal(typed.busy, false);
    assert.deepEqual(seqs(await read("?after=2")), [3, 4]);
    assert.deepEqual(seqs(await read("?types=user_message,text&after=1")), [3]);
    assert.deepEqual(seqs(await read("?after=4")), [], "nothing new: the meta and busy alone");
    assert.deepEqual(seqs(await read("?types=&after=nonsense")), [1, 2, 3, 4], "an empty or unreadable ask is no ask");

    // The stream replays and follows by the same types.
    const ctrl = new AbortController();
    const res = await fetch(`${srv.url}/api/chats/${id}/events?after=1&types=text,turn_end`, { signal: ctrl.signal });
    const reader = res.body!.getReader();
    let got = "";
    while (!got.includes('"seq":4')) {
      const { value, done } = await reader.read();
      if (done) break;
      got += new TextDecoder().decode(value);
    }
    ctrl.abort();
    const streamed = got.split("\n").filter((l) => l.startsWith("data: ")).map((l) => (JSON.parse(l.slice(6)) as { seq: number }).seq);
    assert.deepEqual(streamed, [3, 4]);
  });

  it("routine status omits awaitingApproval while no run is waiting", async () => {
    await fx.write("agents/watcher/agent.yml", "name: Watcher\nharness: claude\n");
    const up = await post("/api/agents/watcher/routines", {
      name: "morning",
      schedule: "0 9 * * 1-5",
      prompt: "say hello",
      enabled: false,
    });
    assert.equal(up.status, 200, await up.text());
    const st = (await (await fetch(srv.url + "/api/agents/watcher/routines")).json()) as { routines: RoutineStatus[] };
    const r = st.routines.find((x) => x.name === "morning");
    assert.ok(r, "routine listed");
    assert.equal(r.awaitingApproval, undefined);
    assert.equal(r.lastChatId, undefined);
  });
});
