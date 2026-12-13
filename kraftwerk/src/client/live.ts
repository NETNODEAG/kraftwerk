import type { ApiName, ApiResult, CallInput, Client } from "./index.js";

/**
 * Live data over the control plane's socket (/api/ws): route results that
 * stay current (`watch`) and event streams (`subscribe`). One connection
 * carries them all; the server pushes a watched result when it changes,
 * and replays a chat's events from the last one seen after a reconnect.
 *
 * Watches of the same route with the same input are one watch: a page has many
 * hooks that ask for the same list (the chats are shown in eight places), and
 * each used to be a watch of its own — the server sent the same result once per
 * hook on every change. Now it is asked for once and handed to each listener
 * as a copy of its own, so none can change what another one holds, and only
 * when it differs from what the listener already has.
 *
 * A listener that joins never gets the result kept from before: a screen acts
 * on the first result it sees (it leaves when its list is empty, or not), and
 * the kept one may be a moment behind. Joining asks the server again under a
 * new key, so the first thing a joiner hears was worked out after it joined —
 * as it was when every hook had its own watch. Several that join in one go
 * (a page being built) are one question.
 *
 * Without a socket — none in this runtime, or the connection is down — a
 * watch polls over HTTP at its interval and a stream uses the server-sent
 * events route where the runtime has EventSource, so callers never notice
 * which one they got. A poll names the result it has (`if-none-match`), and
 * the server sends a result only when it is another one. One-off calls stay
 * on the HTTP client.
 *
 * The server says hello first on every connection: its protocol and its
 * version (`onHello`). That is how a client learns the server was replaced
 * under it.
 */

export interface WatchOptions {
  /** How stale the result may get when nothing announces a change, in ms (default 6 s). */
  interval?: number;
}

export interface Live {
  watch<N extends ApiName>(name: N, input: CallInput<N> | undefined, opts: WatchOptions, onData: (data: ApiResult<N>) => void): () => void;
  /** `chat.<id>` (from the event after seq `after`) or `vibeable.<slug>`. */
  subscribe(topic: string, opts: { after?: number }, onEvent: (event: unknown) => void): () => void;
  /** Whether the socket is up (else watches poll and streams use EventSource). */
  readonly connected: boolean;
  close(): void;
}

/** What the server says first on every connection: the protocol it speaks and its version. */
export interface ServerHello {
  protocol: number;
  version: string;
}

export interface LiveOptions {
  /** The HTTP client: its baseUrl (workspace prefix included) is where the socket connects too. */
  client: Client;
  /**
   * The server's hello, on every connection — also the one after a restart.
   * A client built for another protocol (`PROTOCOL`) or that saw another
   * version before is running code older than the server: a page reloads.
   */
  onHello?: (hello: ServerHello) => void;
  WebSocket?: typeof WebSocket;
  EventSource?: typeof EventSource;
}

interface WatchEntry {
  /** What makes two watches the same one: the route and its input. */
  id: string;
  /** Its name on the socket; a new one each time the server is asked again (see above). */
  key: string;
  name: ApiName;
  input: Record<string, unknown>;
  /** The shortest any listener asked for. */
  interval: number;
  /** Who listens, and whether they have heard a result yet. */
  listeners: Map<(data: never) => void, { got: boolean }>;
  /** The last result, as JSON. */
  last?: string;
  /** The server's tag of `last` when it came from a poll: the next poll asks only for something else. */
  etag?: string;
  /** The server is asked when this turn of the event loop ends. */
  asking?: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

/** JSON with the keys in order, so `{a, b}` and `{b, a}` are the same input. */
const stable = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x)) ?? "";

interface SubEntry {
  topic: string;
  after: number;
  onEvent: (event: unknown) => void;
  source?: EventSource;
}

const MAX_BACKOFF = 10_000;

export function createLive(opts: LiveOptions): Live {
  const WS = opts.WebSocket ?? (typeof WebSocket === "undefined" ? undefined : WebSocket);
  const ES = opts.EventSource ?? (typeof EventSource === "undefined" ? undefined : EventSource);
  const { client } = opts;
  const watches = new Map<string, WatchEntry>();
  /** The same entries by what they watch, to find the one a new listener joins. */
  const shared = new Map<string, string>();
  const subs = new Map<string, SubEntry>();
  let socket: WebSocket | null = null;
  let connected = false;
  let closed = false;
  let backoff = 500;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let counter = 0;

  const socketUrl = (): string => {
    // The client's base carries the workspace prefix; a relative one is on this page's origin.
    const base = /^https?:/.test(client.baseUrl) ? client.baseUrl : (typeof location === "undefined" ? "" : location.origin) + client.baseUrl;
    // A browser's socket carries the device cookie; other runtimes cannot send headers on a WebSocket, so the token rides in the query.
    return `${base.replace(/^http/, "ws").replace(/\/+$/, "")}/api/ws${client.token ? `?token=${encodeURIComponent(client.token)}` : ""}`;
  };
  const send = (msg: unknown) => {
    if (connected) socket?.send(JSON.stringify(msg));
  };

  /** A watch's result: to every listener for whom it is news, each a copy of its own. `etag`: the server's tag of it (a poll's answer). */
  const arrived = (w: WatchEntry, data: unknown, etag?: string) => {
    const json = JSON.stringify(data) ?? "null";
    const changed = json !== w.last;
    w.last = json;
    w.etag = etag;
    for (const [fn, l] of [...w.listeners]) {
      if (!w.listeners.has(fn) || (l.got && !changed)) continue;
      l.got = true;
      fn(JSON.parse(json) as never);
    }
  };

  /** Ask the server for a watch's result (again) when this turn ends: it answers with the current one, changed or not. */
  const ask = (w: WatchEntry) => {
    if (w.asking) return;
    w.asking = true;
    queueMicrotask(() => {
      w.asking = false;
      // Everyone left in the meantime.
      if (watches.get(w.key) !== w) return;
      if (connected) send({ watch: w.key, name: w.name, input: w.input, interval: w.interval });
      else {
        // Until the socket is up (or for good, without one), poll.
        poll(w.key);
        connect();
      }
    });
  };

  /* ---------- fallbacks ---------- */

  const poll = (key: string) => {
    const w = watches.get(key);
    if (!w || connected) return;
    clearTimeout(w.timer);
    // Asked with the tag of what is kept: the server answers 304 and sends nothing while that is still the result.
    const input = w.etag ? { ...w.input, headers: { ...(w.input.headers as Record<string, string> | undefined), "if-none-match": w.etag } } : w.input;
    void (client.request as (n: ApiName, i: unknown) => Promise<{ ok: boolean; status: number; data: unknown; etag?: string }>)(w.name, input)
      .then((r) => {
        if (watches.get(key) !== w || connected) return;
        if (r.ok) arrived(w, r.data, r.etag);
        // Still what is kept — news only to a listener that joined since.
        else if (r.status === 304 && w.last !== undefined) arrived(w, JSON.parse(w.last), w.etag);
      })
      .catch(() => {})
      .finally(() => {
        if (watches.get(key) === w && !connected) w.timer = setTimeout(() => poll(key), w.interval);
      });
  };

  const stream = (key: string) => {
    const s = subs.get(key);
    if (!s || connected || s.source || !ES) return;
    const [kind, ...rest] = s.topic.split(".");
    const name = rest.join(".");
    const url =
      kind === "chat"
        ? client.url("chats.events", { id: name, query: { after: s.after } })
        : kind === "vibeable"
          ? client.url("vibeables.events", { slug: name })
          : "";
    if (!url) return;
    s.source = new ES(url);
    s.source.onmessage = (m) => deliver(key, JSON.parse(m.data as string));
  };

  const deliver = (key: string, data: unknown) => {
    const s = subs.get(key);
    if (!s) return;
    const seq = (data as { seq?: unknown } | null)?.seq;
    if (typeof seq === "number") {
      // A replay after a reconnect may overlap what arrived already.
      if (seq <= s.after) return;
      s.after = seq;
    }
    s.onEvent(data);
  };

  // Over the socket the server pushes after a change; while polling, this client's own change re-polls at once.
  const stopOnChange = client.onChange(() => {
    if (!connected) for (const key of watches.keys()) poll(key);
  });

  /* ---------- the socket ---------- */

  const resume = () => {
    for (const [key, w] of watches) {
      clearTimeout(w.timer);
      send({ watch: key, name: w.name, input: w.input, interval: w.interval });
    }
    for (const [key, s] of subs) {
      s.source?.close();
      s.source = undefined;
      send({ sub: key, topic: s.topic, after: s.after });
    }
  };

  const fallBack = () => {
    for (const key of watches.keys()) poll(key);
    for (const key of subs.keys()) stream(key);
  };

  const connect = () => {
    if (closed || socket || !WS) return;
    let ws: WebSocket;
    try {
      ws = new WS(socketUrl());
    } catch {
      return fallBack();
    }
    socket = ws;
    ws.onopen = () => {
      connected = true;
      backoff = 500;
      resume();
    };
    ws.onmessage = (m) => {
      let msg: { watch?: string; event?: string; data?: unknown; hello?: Partial<ServerHello> };
      try {
        msg = JSON.parse(String(m.data));
      } catch {
        return;
      }
      if (msg.hello) opts.onHello?.({ protocol: Number(msg.hello.protocol) || 0, version: String(msg.hello.version ?? "") });
      else if (msg.watch && "data" in msg) {
        const w = watches.get(msg.watch);
        if (w) arrived(w, msg.data);
      } else if (msg.event) deliver(msg.event, msg.data);
    };
    ws.onclose = () => {
      socket = null;
      connected = false;
      if (closed) return;
      fallBack();
      retry = setTimeout(connect, backoff);
      backoff = Math.min(MAX_BACKOFF, backoff * 2);
    };
  };


  return {
    get connected() {
      return connected;
    },
    watch(name, input, o, onData) {
      const listener = onData as (d: never) => void;
      const interval = o.interval ?? 6000;
      const id = `${name} ${stable(input ?? {})}`;
      const found = watches.get(shared.get(id) ?? "");
      let entry: WatchEntry;
      if (!found) {
        entry = { id, key: `w${++counter}`, name, input: (input ?? {}) as Record<string, unknown>, interval, listeners: new Map([[listener, { got: false }]]) };
        watches.set(entry.key, entry);
        shared.set(id, entry.key);
        ask(entry);
      } else {
        entry = found;
        entry.listeners.set(listener, { got: false });
        if (interval < entry.interval) entry.interval = interval;
        // Not yet asked in this turn: ask again under a new key. What is still on its way under the old one
        // was worked out before this listener joined, and is dropped.
        if (!entry.asking) {
          const old = entry.key;
          watches.delete(old);
          entry.key = `w${++counter}`;
          watches.set(entry.key, entry);
          shared.set(id, entry.key);
          ask(entry);
          // After the new one is asked for, so the server's watch (and what it knows of its cost) carries over.
          queueMicrotask(() => send({ unwatch: old }));
        }
      }
      return () => {
        if (!entry.listeners.delete(listener) || entry.listeners.size || watches.get(entry.key) !== entry) return;
        clearTimeout(entry.timer);
        watches.delete(entry.key);
        if (shared.get(id) === entry.key) shared.delete(id);
        send({ unwatch: entry.key });
      };
    },
    subscribe(topic, o, onEvent) {
      const key = `s${++counter}`;
      subs.set(key, { topic, after: o.after ?? 0, onEvent });
      if (connected) send({ sub: key, topic, after: o.after ?? 0 });
      else {
        stream(key);
        connect();
      }
      return () => {
        subs.get(key)?.source?.close();
        subs.delete(key);
        send({ unsub: key });
      };
    },
    close() {
      closed = true;
      stopOnChange();
      clearTimeout(retry);
      socket?.close();
      for (const w of watches.values()) clearTimeout(w.timer);
      for (const s of subs.values()) s.source?.close();
      watches.clear();
      shared.clear();
      subs.clear();
    },
  };
}
