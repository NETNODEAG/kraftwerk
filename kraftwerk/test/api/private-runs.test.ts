import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createDecipheriv, randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeProject, type Fixture } from "../helpers/project.js";
import { SKIP, sweep } from "../helpers/sweep.js";
import type { Hub } from "../../src/server/server.js";
import type { PushContent, PushMessage } from "../../src/server/push.js";

/**
 * A private routine's run stays on this machine and its network on every
 * path, not only the chat routes (test/api/members.test.ts): a caller from
 * afar — here a paired device whose requests come through the relay — does
 * not get its events over the socket, is not told that it waits or works,
 * does not learn its chat from the routine's row, cannot have its failure
 * diagnosed, does not see it on the hub's list, and its phone is not rung
 * about it. The same device on the LAN sees all of it. The agent is the
 * scripted fake (KRAFTWERK_ACP_ADAPTER), which asks for one permission per
 * prompt — so each run waits for an approval.
 */
const here = path.dirname(fileURLToPath(import.meta.url));

describe("a private routine's run, for a caller from afar", { timeout: 60_000 }, () => {
  let fx: Fixture;
  let hub: Hub;
  let token = "";
  let privateChat = "";
  let publicChat = "";
  const key = randomBytes(32).toString("base64");
  const prevEnv = { HOME: process.env.HOME, KRAFTWERK_CLOUD_URL: process.env.KRAFTWERK_CLOUD_URL, KRAFTWERK_ACP_ADAPTER: process.env.KRAFTWERK_ACP_ADAPTER };

  const base = () => `http://127.0.0.1:${hub.port}`;
  /** The paired device on the LAN, or (`afar`) through the relay: the relay marks every request it forwards. */
  const as = (afar: boolean) => (p: string, init: RequestInit = {}) =>
    fetch(base() + p, { ...init, headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(afar ? { "x-kraftwerk-relay": "1" } : {}), ...(init.headers ?? {}) } });
  const lan = as(false);
  const afar = as(true);
  const json = async <T>(r: Promise<Response>): Promise<T> => (await r).json() as Promise<T>;
  const until = async <T>(read: () => Promise<T>, ok: (v: T) => boolean, what: string): Promise<T> => {
    const deadline = Date.now() + 10_000;
    for (;;) {
      const v = await read();
      if (ok(v)) return v;
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
      await new Promise((r) => setTimeout(r, 50));
    }
  };

  /** Follow `chat.<id>` over a socket opened the way the caller would, and say what came first: an event or a refusal. */
  const follow = (afarCaller: boolean, chat: string): Promise<{ event?: unknown; error?: string }> =>
    new Promise((resolve, reject) => {
      const headers = { authorization: `Bearer ${token}`, origin: base(), ...(afarCaller ? { "x-kraftwerk-relay": "1" } : {}) };
      // Node's WebSocket takes headers as an undocumented option (test/api/socket.test.ts).
      const ws = new WebSocket(`${base().replace(/^http/, "ws")}/w/alpha/api/ws`, { headers } as unknown as string[]);
      const timer = setTimeout(() => (ws.close(), reject(new Error("no answer on the socket"))), 5000);
      ws.onerror = () => (clearTimeout(timer), reject(new Error("socket refused")));
      ws.onmessage = (m) => {
        const msg = JSON.parse(String(m.data)) as { hello?: unknown; event?: string; sub?: string; data?: unknown; error?: string };
        if (msg.hello) return ws.send(JSON.stringify({ sub: "k", topic: `chat.${chat}`, after: 0 }));
        if (msg.event !== "k" && msg.sub !== "k") return;
        clearTimeout(timer);
        ws.close();
        resolve(msg.error ? { error: msg.error } : { event: msg.data });
      };
    });

  before(async () => {
    process.env.KRAFTWERK_ACP_ADAPTER = path.join(here, "../helpers/fake-acp-agent.mjs");
    process.env.KRAFTWERK_CLOUD_URL = "off";
    fx = await makeProject("id: ws_alpha00001\nname: Alpha\nslug: alpha\ngit:\n  interval: 0\n");
    // As `kraftwerk init` leaves it: what a session makes on this machine is not in git, so not in its status.
    await fx.write(".gitignore", "output/\nkraftwerk-data/temp/\n");
    process.env.HOME = fx.home;
    const { startHub } = await import("../../src/server/server.js");
    // trustLoopback off: every request is a paired device's, on the LAN or (marked by the relay) from afar.
    hub = await startHub({ port: 0, staticDir: fx.root, daemon: true, trustLoopback: false });
    await hub.open(fx.root);
    const { createPairCode, redeemPairCode } = await import("../../src/core/devices.js");
    token = (await redeemPairCode((await createPairCode()).code, "phone")).token;

    assert.equal((await lan("/w/alpha/api/agents/lisa", { method: "PUT", body: JSON.stringify({ name: "Lisa", emoji: "🦊", harness: "claude" }) })).status, 200);
    for (const [name, priv] of [["Secret digest", true], ["Daily digest", false]] as const) {
      const r = await lan("/w/alpha/api/agents/lisa/routines", { method: "POST", body: JSON.stringify({ name, schedule: "0 9 * * *", prompt: "digest", private: priv }) });
      assert.equal(r.status, 200, await r.clone().text());
    }
    const run = async (id: string) => (await json<{ chatId: string }>(lan(`/w/alpha/api/agents/lisa/routines/${id}/run`, { method: "POST" }))).chatId;
    privateChat = await run("secret-digest");
    publicChat = await run("daily-digest");
    // Both runs now wait for the approval the scripted agent asks for.
    await until(
      () => json<{ items: Array<{ chatId?: string }> }>(lan("/w/alpha/api/attention")),
      (v) => [privateChat, publicChat].every((id) => v.items.some((i) => i.chatId === id)),
      "both runs to ask for approval",
    );
  });

  after(async () => {
    await hub?.stop();
    await fx?.cleanup();
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it("the socket does not hand out its events", async () => {
    assert.ok((await follow(false, privateChat)).event, "the LAN follows it");
    assert.ok((await follow(true, publicChat)).event, "from afar, another chat is followed");
    const refused = await follow(true, privateChat);
    assert.equal(refused.event, undefined, "no event of the private run");
    assert.match(refused.error ?? "", /no such chat/, "as if it did not exist");
  });

  it("the agents' status does not say it waits", async () => {
    type Status = Record<string, { waiting: Array<{ chatId: string }>; working: Array<{ chatId: string }> }>;
    const here_ = await json<Status>(lan("/w/alpha/api/agent-status"));
    assert.deepEqual(here_.lisa.waiting.map((w) => w.chatId).sort(), [privateChat, publicChat].sort(), "the LAN sees both wait");
    assert.ok(here_.lisa.working.some((w) => w.chatId === privateChat), "and both at work");
    const there = await json<Status>(afar("/w/alpha/api/agent-status"));
    assert.deepEqual(there.lisa.waiting.map((w) => w.chatId), [publicChat]);
    assert.deepEqual(there.lisa.working.map((w) => w.chatId), [publicChat], "nor that it works");
    // The routine itself is the workspace's and stays named (as the next one due); the run's chat is not.
    assert.ok(!JSON.stringify(there).includes(privateChat));
  });

  it("Files does not have its files", async () => {
    type Listing = { entries: Array<{ path: string }> };
    for (const id of [privateChat, publicChat])
      assert.equal((await lan(`/w/alpha/api/chats/${id}/attachments`, { method: "POST", headers: { "x-file-name": "figures.txt", "content-type": "text/plain" }, body: "42" })).status, 200);
    const folders = async (as: typeof lan) => (await json<Listing>(as("/w/alpha/api/files/list?scope=chats"))).entries.map((e) => e.path).sort();
    assert.deepEqual(await folders(lan), [privateChat, publicChat].sort());
    assert.deepEqual(await folders(afar), [publicChat]);
    const [file] = (await json<Listing>(lan(`/w/alpha/api/files/list?scope=chats&path=${privateChat}`))).entries;
    const raw = `/w/alpha/api/files/raw?scope=chats&path=${encodeURIComponent(file.path)}`;
    assert.equal((await lan(raw)).status, 200);
    for (const p of [raw, `/w/alpha/api/files/list?scope=chats&path=${privateChat}`, `/w/alpha/api/files/list?scope=chats&path=.%2F${privateChat}`]) assert.ok((await afar(p)).status >= 400, p);
    const scopes = (await json<{ scopes: Array<{ scope: string; count: number }> }>(afar("/w/alpha/api/files"))).scopes;
    assert.equal(scopes.find((s) => s.scope === "chats")?.count, 1);
  });

  it("the routine's row does not name its run", async () => {
    type Rows = { routines: Array<{ id: string; private?: boolean; lastChatId?: string; awaitingApproval?: boolean; lastRunAt?: string }> };
    for (const p of ["/w/alpha/api/routines", "/w/alpha/api/agents/lisa/routines"]) {
      const row = (rows: Rows, id: string) => rows.routines.find((r) => r.id === id)!;
      const here_ = await json<Rows>(lan(p));
      assert.equal(row(here_, "secret-digest").lastChatId, privateChat, `${p}: the LAN gets the run`);
      const there = await json<Rows>(afar(p));
      assert.equal(row(there, "daily-digest").lastChatId, publicChat, p);
      const secret = row(there, "secret-digest");
      assert.ok(secret, `${p}: the routine itself is listed`);
      assert.ok(secret.lastRunAt, `${p}: and that it ran`);
      assert.equal(secret.lastChatId, undefined, `${p}: not where`);
      assert.equal(secret.awaitingApproval, undefined, `${p}: nor that it waits`);
    }
  });

  it("the hub's list of what waits leaves it out", async () => {
    type Activity = { waiting: Array<{ path: string; title: string }> };
    const there = await json<Activity>(afar("/api/hub/activity"));
    assert.ok(there.waiting.some((w) => w.path.includes(publicChat)), "the other run waits there");
    assert.ok(!there.waiting.some((w) => w.path.includes(privateChat)), "the private one does not");
  });

  it("its failure cannot be diagnosed from afar", async () => {
    const { pushNotification } = await import("../../src/core/notifications.js");
    const alpha = hub.list()[0];
    const note = await alpha.ws.run(() =>
      pushNotification({ kind: "routine_failed", title: "Secret digest failed", body: "the secret figures: 42", href: `/agents/lisa/chat/${privateChat}`, diagnose: { kind: "routine", agent: "lisa", routine: "secret-digest", chatId: privateChat } }),
    );
    const chats = async () => (await json<{ chats: unknown[] }>(lan("/w/alpha/api/chats"))).chats.length;
    const before_ = await chats();
    const r = await afar(`/w/alpha/api/notifications/${note.id}/diagnose`, { method: "POST" });
    assert.equal(r.status, 404, await r.text());
    assert.equal(await chats(), before_, "no chat was opened about it");
  });

  it("no phone is rung about it", async () => {
    const apns = "a1".repeat(32);
    assert.equal((await lan("/api/devices/push", { method: "POST", body: JSON.stringify({ token: apns, environment: "sandbox", key }) })).status, 200);
    const open = (sealed: string): PushContent => {
      const raw = Buffer.from(sealed, "base64");
      const d = createDecipheriv("aes-256-gcm", Buffer.from(key, "base64"), raw.subarray(0, 12));
      d.setAuthTag(raw.subarray(raw.length - 16));
      return JSON.parse(Buffer.concat([d.update(raw.subarray(12, raw.length - 16)), d.final()]).toString("utf8"));
    };
    const { startPushWatcher } = await import("../../src/server/push.js");
    const { pushNotification } = await import("../../src/core/notifications.js");
    const alpha = hub.list()[0];
    const sent: PushMessage[][] = [];
    const watcher = startPushWatcher(hub, (p) => (sent.push(p), true), 60_000);
    try {
      assert.equal(await watcher.scan(), 0, "the first look only learns what is there");
      await alpha.ws.run(async () => {
        await pushNotification({ kind: "routine_failed", title: "Secret digest died", body: "the secret figures: 43", href: `/agents/lisa/chat/${privateChat}`, diagnose: { kind: "routine", agent: "lisa", routine: "secret-digest", chatId: privateChat } });
        await pushNotification({ kind: "routine_failed", title: "Daily digest died", body: "nothing secret", href: `/agents/lisa/chat/${publicChat}`, diagnose: { kind: "routine", agent: "lisa", routine: "daily-digest", chatId: publicChat } });
      });
      assert.equal(await watcher.scan(), 1, "one notification, for the run that is not private");
      const [push] = sent[0];
      assert.match(open(push.sealed).body, /Daily digest died/);
      // What the phone finds when it asks from afar is what the badge counted.
      const listed = (await json<{ items: unknown[] }>(afar("/w/alpha/api/attention"))).items.length;
      assert.equal(push.badge, listed, "the badge counts what the phone is shown");
    } finally {
      watcher.stop();
    }
  });

  // The tests above name the paths that once forgot it; this one asks all there are, and those still to come.
  it("no address at all names it from afar", async () => {
    const opts = { values: [privateChat, "lisa", "secret-digest", "chats"], words: [privateChat, "the secret figures"], skip: SKIP };
    const near = await sweep((p, signal) => lan(`/w/alpha${p}`, { signal }), opts);
    assert.ok(near.found.length >= 8, `the LAN finds it on ${near.found.length} addresses only: does the sweep still reach anything?`);
    assert.deepEqual((await sweep((p, signal) => afar(`/w/alpha${p}`, { signal }), opts)).found, []);
  });
});
