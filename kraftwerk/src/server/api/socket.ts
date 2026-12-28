import { subscribeChat } from "../../core/chat/sessions.js";
import { watch } from "../live.js";
import { resolveVibeable, subscribeVibeable } from "../../core/vibeables.js";
import { followTerminal } from "../../core/terminals.js";
import { mayUseTerminals } from "../terminal-access.js";
import { existingDeckDir } from "../../core/presentations/index.js";
import { leavePresence, subscribePresence, watchDeckFiles } from "../../core/presentations/presence.js";
import { changed } from "../../core/changes.js";
import { AsyncResource } from "node:async_hooks";
import type { Workspace } from "../../core/workspace.js";
import { MACHINE_ROUTES, runInHub } from "../hub-context.js";
import type { Hub } from "../server.js";
import type { Trust } from "../trust.js";
import { hiddenChat } from "../private.js";
import type { Socket } from "../ws.js";
import { apiRouter, PROTOCOL_VERSION, routes } from "./index.js";
import { MAX_BODY } from "./router.js";

/**
 * The control plane over one WebSocket (`/api/ws`): every JSON route by
 * name, live route results, and event streams — what a native app needs
 * from one connection, and what the web UI uses instead of polling.
 *
 * Server → client, first: `{hello: {protocol, version}}`.
 *
 * Client → server, each a JSON text message:
 * - `{id, call, input?}` runs route `call` (input = path params by name, `query`, `body`)
 *   → `{id, status, data}`. Raw and upload routes stay HTTP.
 * - `{watch: key, name, input?, interval?}` keeps a GET route's result live
 *   → `{watch: key, data}` now and whenever it changes. `{unwatch: key}` stops.
 * - `{sub: key, topic, after?}` follows an event stream: `chat.<id>` (events
 *   after seq `after`, then new ones) or `vibeable.<slug>` (file changes, dev
 *   server state) or `deck.<project>/<name>[@<client>]` (who has the deck
 *   open, where: the whole list on each change; with `@<client>`, that
 *   editor leaves the deck when the subscription or the socket ends) → `{event: key, data}` per event.
 *   `{unsub: key}` stops.
 *
 *   `terminal.<id>[@<view>]`: what a terminal prints, after `after` (only for the browser on this machine).
 *
 * `key`s are the client's own names, unique per connection. A refusal of a
 * message is `{id?, watch?, sub?, error}`.
 *
 * Two limits, so a connection costs no more than HTTP would let it: a
 * call's body is as large as a request's may be (router.ts MAX_BODY, else
 * 413 — the socket's own cap on a message is higher, and is the
 * transport's), and a connection keeps at most MAX_FOLLOWED watches and
 * subscriptions (each watch is a route the server works out again and
 * again).
 */

const DEFAULT_INTERVAL = 5000;
/** A machine route watched without a workspace is worked out again at most this often. */
const MIN_MACHINE_INTERVAL = 1000;
/** Watches and subscriptions one connection may keep. The web UI holds a few dozen. */
const MAX_FOLLOWED = 500;

const GET_ROUTES = new Set(routes.filter((r) => r.method === "GET" && !r.raw).map((r) => r.name as string));

type Message = {
  /** The workspace the message is for (its slug); absent: the connection's own. */
  ws?: unknown;
  id?: unknown;
  call?: unknown;
  input?: unknown;
  watch?: unknown;
  name?: unknown;
  interval?: unknown;
  unwatch?: unknown;
  sub?: unknown;
  topic?: unknown;
  after?: unknown;
  unsub?: unknown;
};

/** A caller's standing is re-checked this often while its socket is open (and before each of its messages). */
const RECHECK_MS = 5_000;

/**
 * Who a trust is, as far as a result may depend on it: the device (and whether it came through the relay,
 * which hides private routines' chats), the signed-in person with their role, or just the kind. Two
 * connections share a watch only when this is the same — `me.get` and `devices.self` answer who asks —
 * and a connection whose standing is no longer the one it opened with is closed.
 */
export const standingOf = (t: Trust): string =>
  t.kind === "device"
    ? `device:${t.device.id}${t.relay ? ":relay" : ""}`
    : t.kind === "local" && t.user
      ? `user:${t.user.user.id}:${t.user.role}${t.outside ? ":outside" : ""}`
      : t.kind === "member"
        ? `member:${t.workspaceId}:${t.member.email}:${t.member.role}`
        : t.kind;

/**
 * `recheck` re-derives the connection's trust, for the workspace a message
 * names (its own without one): a device's token may have been revoked since
 * it connected, a person may have signed out, been removed from the
 * workspace or changed role. A connection whose standing is no longer the
 * one it opened with is closed at once (close code 4401); the client
 * connects again and gets what it now has. A message for another workspace
 * that wants a sign-in the caller has not is refused (401), and the
 * connection stays.
 */
/**
 * `workspaceOf` finds the workspace a message is for: its `ws` (a slug), or
 * the connection's own (the one the socket was opened for) when it names
 * none. A daemon's socket opened at its root has no workspace of its own:
 * there, a message without `ws` reaches only the machine's routes (hub,
 * devices, protocol) — called, or watched at their interval (no workspace's
 * changes announce them).
 */
export function serveSocket(
  conn: Socket,
  workspaceOf: (slug?: string) => Workspace | undefined,
  version: string,
  trust: Trust,
  recheck: (slug?: string) => Promise<Trust>,
  hub: Hub,
): void {
  const trustKey = standingOf(trust);
  const stops = new Map<string, () => void>();
  const send = (msg: unknown) => conn.send(JSON.stringify(msg));
  const stop = (key: string) => {
    stops.get(key)?.();
    stops.delete(key);
  };
  const objectOf = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

  /** `placeholder` holds the key's place while the subscription is set up; a newer sub or unsub on the key replaces it. */
  async function follow(key: string, topic: string, after: number, placeholder: () => void): Promise<void> {
    const [kind, ...rest] = topic.split(".");
    const name = rest.join(".");
    let unsubscribe: (() => void) | null = null;
    // Only the key's current subscription speaks: a superseded one may still be replaying.
    const push = (data: unknown) => {
      const current = stops.get(key);
      if (current === placeholder || (current && current === unsubscribe)) send({ event: key, data });
    };
    // A private routine's run is not there for a caller from afar, as on the chat's routes (../private.ts).
    if (kind === "chat" && name) unsubscribe = (await hiddenChat(trust, name)) ? null : await subscribeChat(name, after, push).catch(() => null);
    else if (kind === "vibeable" && name) {
      const dir = await resolveVibeable(name).then((v) => v.dir, () => null);
      if (dir) unsubscribe = subscribeVibeable(name, dir, push);
    } else if (kind === "deck" && name) {
      const [deck, client] = name.split("@");
      const [a, b] = deck.split("/");
      const dir = await existingDeckDir(b ? { project: a, name: b } : { name: a }).catch(() => null);
      if (dir) {
        const stopFollowing = subscribePresence(dir, (viewers) => push({ viewers }));
        // A file changed on disk (an agent, the CLI): the watched routes re-evaluate now, in this connection's workspace.
        const stopFiles = watchDeckFiles(dir, AsyncResource.bind(() => changed()));
        unsubscribe = () => {
          stopFollowing();
          stopFiles();
          if (client) leavePresence(dir, client);
        };
      }
    } else if (kind === "terminal" && name) {
      // As its routes: the browser on this machine, nobody else (../terminal-access.ts).
      const [id, view] = name.split("@");
      if (mayUseTerminals(trust)) unsubscribe = followTerminal(id, after, view ?? key, push, () => conn.backlog);
    } else {
      if (stops.get(key) === placeholder) stops.delete(key);
      return send({ sub: key, error: `unknown topic ${topic}` });
    }
    if (!unsubscribe) {
      if (stops.get(key) === placeholder) stops.delete(key);
      return send({ sub: key, error: `no such ${kind}: ${name}` });
    }
    // Unsubscribed (or closed) while subscribing: let go at once.
    if (!conn.open || stops.get(key) !== placeholder) return unsubscribe();
    stops.set(key, unsubscribe);
  }

  /** A refusal answered the way the message expects one (its id, watch or sub key). */
  const refuse = (msg: Message, status: number, error: string) =>
    send({ id: msg.id, ...(typeof msg.watch === "string" ? { watch: msg.watch } : {}), ...(typeof msg.sub === "string" ? { sub: msg.sub } : {}), status, data: { error }, error });

  /** Whether the connection may keep (another) `key`: one it holds is replaced, a new one needs room. */
  const room = (key: string): boolean => stops.has(key) || stops.size < MAX_FOLLOWED;
  const full = `too many watches and subscriptions on this connection (${MAX_FOLLOWED})`;

  /**
   * Keep a machine route's result pushed without a workspace: worked out now and again `interval` after each answer, sent
   * when it changed. One run at a time: a slow answer (hub.activity reads every recent chat) delays the next, so runs never
   * pile up and an older answer never lands after a newer one.
   */
  function machineWatch(key: string, name: string, input: Record<string, unknown>, interval: number): () => void {
    let last: string | undefined;
    let ended = false;
    let timer: NodeJS.Timeout | undefined;
    const tick = async () => {
      const r = await apiRouter.invoke(name, input, trust).catch((err: Error) => ({ status: 500, data: { error: err.message } }));
      if (ended || stops.get(key) !== end) return;
      timer = setTimeout(() => void tick(), interval);
      // A failed call is not a result: the page keeps the last one, as a workspace's watch does (live.ts).
      if (r.status >= 300) return;
      const json = JSON.stringify(r.data);
      if (json === last) return;
      last = json;
      send({ watch: key, data: r.data });
    };
    const end = () => {
      ended = true;
      clearTimeout(timer);
    };
    queueMicrotask(() => void tick());
    return end;
  }

  async function handle(msg: Message, bytes: number, inWorkspace: boolean): Promise<void> {
    if (typeof msg.call === "string") {
      // Only a message larger than a body may be is looked at more closely: its envelope (path, query) is not the body.
      if (bytes > MAX_BODY && Buffer.byteLength(JSON.stringify(objectOf(msg.input).body ?? null)) > MAX_BODY)
        return send({ id: msg.id, status: 413, data: { error: "body too large" } });
      const r = await apiRouter.invoke(msg.call, objectOf(msg.input), trust);
      return send({ id: msg.id, status: r.status, data: r.data });
    }
    if (typeof msg.watch === "string") {
      const key = msg.watch;
      const name = String(msg.name ?? "");
      if (!GET_ROUTES.has(name)) return send({ watch: key, error: `${name} cannot be watched` });
      const refused = apiRouter.allowed(name, trust);
      if (refused) return send({ watch: key, error: refused.error });
      if (!room(key)) return send({ watch: key, error: full });
      const input = objectOf(msg.input);
      const interval = typeof msg.interval === "number" && msg.interval > 0 ? msg.interval : DEFAULT_INTERVAL;
      stop(key);
      // A machine route watched where no workspace is (the daemon's own page): no workspace's changes announce it, so it is
      // worked out again at its interval, and pushed when it differs.
      if (!inWorkspace) return void stops.set(key, machineWatch(key, name, input, Math.max(interval, MIN_MACHINE_INTERVAL)));
      stops.set(
        key,
        watch(
          // Shared by callers of the same standing only: a result may depend on who asks (devices.self).
          `${trustKey} ${name} ${JSON.stringify(input)}`,
          async () => {
            // In this hub, whatever asked for it: a shell that ended or a timer comes from outside any.
            const r = await runInHub(hub, () => apiRouter.invoke(name, input, trust));
            return { ok: r.status < 300, data: r.data };
          },
          interval,
          (data) => send({ watch: key, data }),
        ),
      );
      return;
    }
    if (typeof msg.unwatch === "string") return stop(msg.unwatch);
    if (typeof msg.sub === "string" && typeof msg.topic === "string") {
      if (!room(msg.sub)) return send({ sub: msg.sub, error: full });
      stop(msg.sub);
      const placeholder = () => {};
      stops.set(msg.sub, placeholder);
      return follow(msg.sub, msg.topic, Number(msg.after) || 0, placeholder);
    }
    if (typeof msg.unsub === "string") return stop(msg.unsub);
    send({ id: msg.id, error: "unknown message" });
  }

  /** Still who connected — the device, the signed-in person in their role? Otherwise drop the connection. */
  const stillStanding = async (): Promise<boolean> => {
    const now = await recheck().catch((): Trust => ({ kind: "none" }));
    if (standingOf(now) === trustKey) return true;
    conn.close(4401, trust.kind === "device" ? "unpaired" : "signed out");
    return false;
  };
  /** May this message run? In the connection's own workspace when the caller is still who connected; in another one when they are that there too. */
  const mayRun = async (msg: Message, slug: string | undefined): Promise<boolean> => {
    if (slug === undefined) return stillStanding();
    const there = await recheck(slug).catch((): Trust => ({ kind: "none" }));
    if (standingOf(there) === trustKey) return true;
    // The connection's own standing may be gone as well: then it closes; otherwise only this message is refused.
    if (await stillStanding()) refuse(msg, 401, `sign in to "${slug}" first`);
    return false;
  };
  // Whose standing can end while the socket is open: a device's, a signed-in person's. What is watched keeps being pushed without a message.
  const personal = trust.kind === "device" || (trust.kind === "local" && !!trust.user);
  const watchdog = personal ? setInterval(() => void stillStanding(), RECHECK_MS) : undefined;
  watchdog?.unref?.();

  let checked: Promise<void> = Promise.resolve();
  conn.onMessage((text) => {
    let msg: Message;
    try {
      msg = objectOf(JSON.parse(text)) as Message;
    } catch {
      return send({ error: "invalid JSON" });
    }
    // Every message runs in the connection's workspace, whatever started the read; a message of someone who is no longer who connected runs nowhere.
    const slug = typeof msg.ws === "string" ? msg.ws : undefined;
    const ws = workspaceOf(slug);
    if (msg.ws !== undefined && !ws) return refuse(msg, 404, `no workspace "${String(msg.ws)}" here`);
    // Letting go of a key the connection holds needs no workspace: on the daemon's own page there is none to name.
    const machine =
      (typeof msg.call === "string" && MACHINE_ROUTES.test(msg.call)) ||
      (typeof msg.watch === "string" && MACHINE_ROUTES.test(String(msg.name ?? ""))) ||
      typeof msg.unwatch === "string" ||
      typeof msg.unsub === "string";
    if (!ws && !machine) return refuse(msg, 404, "name a workspace: `ws` on the message");
    const run = (fn: () => Promise<void>) => runInHub(hub, () => (ws ? ws.run(fn) : fn()));
    const failed = (err: Error) => send({ id: msg.id, error: err.message });
    // One after the other: a connection's messages are checked in the order they came, so a watch and its
    // unwatch — or the last watch a connection may keep and the one past it — are taken in that order. What
    // a message then starts (a call that takes long) does not hold the next one up.
    checked = checked
      .then(() =>
        run(async () => {
          if (await mayRun(msg, slug)) void handle(msg, Buffer.byteLength(text), !!ws).catch(failed);
        }),
      )
      .catch(failed);
  });
  conn.onClose(() => {
    clearInterval(watchdog);
    // A subscription of a workspace that closed meanwhile has nothing left to let go of.
    for (const fn of stops.values()) {
      try {
        fn();
      } catch {}
    }
    stops.clear();
  });
  send({ hello: { protocol: PROTOCOL_VERSION, version } });
}
