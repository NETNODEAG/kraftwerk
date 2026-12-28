import { fetchCloudEvents } from "./cloud-events.js";
import { createHash, randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import {
  daemonHandshake,
  exportKeyPair,
  generateKeyPair,
  importKeyPair,
  relayId,
  toBase64,
  fromBase64,
  fromBase64Url,
  type Channel,
  type Hello,
  type KeyPair,
  type TunnelToClient,
  type TunnelToDaemon,
} from "../client/relay.js";
import { CLOUD_DEFAULT_URL, cloudOrigin, isDefaultCloudUrl } from "../config.js";
import { machineCloud } from "../core/cloud.js";
import { dropPushToken } from "../core/devices.js";
import { checkMemberSession, closeMemberSession, MEMBER_HEADER, openMemberSession } from "./members.js";
import type { PushMessage } from "./push.js";
import { replaceFile } from "../core/replace-file.js";

/**
 * The daemon's end of the relay (see src/client/relay.ts for the protocol):
 * an outgoing socket to the relay, one encrypted channel per client behind
 * it, and every request that comes through answered by this daemon's own
 * server — as a request from a network device, never as this machine. So a
 * client needs a paired device's token (or pairs with a code) exactly as on
 * the LAN. Every request is marked `x-kraftwerk-relay: 1`, so a paired
 * device over the relay counts as a remote caller (trust.ts).
 *
 * Or a channel is a remote member's: its first sealed message is
 * {t:"auth", memberToken, workspaceId} (see members.ts for the answer and
 * the cache). From then on every request of the channel carries the
 * session's tag (members.ts MEMBER_HEADER) and is re-checked against the
 * cache first; a membership the cloud revoked closes the channel.
 *
 * Machine settings live in ~/.kraftwerk/relay.json (owner-only): whether
 * the relay is on, which relay, the machine's key pair, and the secret the
 * relay knows it by (the first connection claims the machine's id; later
 * ones must present the same secret, so nobody else can take the id over).
 *
 * The relay socket, daemon side:
 *
 *   → {t:"auth", id, key, secret, version}     first
 *   ← {t:"ok"} | close 4401
 *   ← {t:"open", c} · {t:"msg", c, d} · {t:"close", c}
 *   → {t:"msg", c, d} · {t:"close", c}
 *   → {t:"ping"}  ← {t:"pong"}                  every 25 s; no pong in 60 s reconnects
 */

export interface RelaySettings {
  enabled: boolean;
  /** The cloud whose relay to use; the client endpoint and the pairing page derive from it. */
  url: string;
  publicKey: string;
  privateKey: JsonWebKey;
  secret: string;
}

export type RelayState = "off" | "connecting" | "connected" | "error";

export interface RelayStatus {
  state: RelayState;
  url?: string;
  /** The machine's id at the relay. */
  id?: string;
  /** The machine's public key (base64url) — what a pairing link carries. */
  key?: string;
  error?: string;
  /** Clients connected right now. */
  clients: number;
  since?: string;
}

const settingsFile = (): string => path.join(os.homedir(), ".kraftwerk", "relay.json");

export async function readRelaySettings(): Promise<RelaySettings | null> {
  try {
    const s = JSON.parse(await fs.readFile(settingsFile(), "utf8")) as Partial<RelaySettings>;
    if (typeof s.publicKey !== "string" || !s.privateKey || typeof s.secret !== "string") return null;
    return { enabled: s.enabled === true, url: typeof s.url === "string" && s.url ? cloudOrigin(s.url) : CLOUD_DEFAULT_URL, publicKey: s.publicKey, privateKey: s.privateKey, secret: s.secret };
  } catch {
    return null;
  }
}

async function writeRelaySettings(s: RelaySettings): Promise<void> {
  await replaceFile(settingsFile(), JSON.stringify(s, null, 2), { mode: 0o600 });
}

/**
 * Turn the relay on or off (creating the machine's key on first use).
 * `url` switches relays explicitly and sticks across off/on. Without it,
 * turning ON re-derives the URL only while the stored one is the untouched
 * default — a machine whose cloud is elsewhere (env, cloud.json) then
 * relays through that cloud, while an explicit `--url` choice is kept.
 */
export async function setRelay(enabled: boolean, url?: string): Promise<RelaySettings> {
  let s = await readRelaySettings();
  const follow = !url && enabled && (!s || isDefaultCloudUrl(s.url));
  const effective = url ?? (follow ? (await machineCloud()).url : undefined);
  if (!s) {
    const pair = await exportKeyPair(await generateKeyPair());
    s = { enabled, url: effective || CLOUD_DEFAULT_URL, ...pair, secret: randomBytes(32).toString("base64url") };
  }
  s = { ...s, enabled, ...(effective ? { url: effective.replace(/\/+$/, "") } : {}) };
  await writeRelaySettings(s);
  return s;
}

/**
 * The machine's key pair and secret, created (with the relay staying off)
 * when relay.json is missing: the daemon's first start, `kraftwerk login`.
 * The cloud knows the machine by the same id and secret the relay does; a
 * damaged file is refused, never overwritten (it holds the id).
 */
export async function ensureRelayKeys(): Promise<RelaySettings> {
  const s = await readRelaySettings();
  if (s) return s;
  try {
    await fs.access(settingsFile());
    throw new Error(`${settingsFile()} is damaged — fix it or remove it (removing gives this machine a new id)`);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
  const pair = await exportKeyPair(await generateKeyPair());
  const fresh: RelaySettings = { enabled: false, url: (await machineCloud()).url, ...pair, secret: randomBytes(32).toString("base64url") };
  await writeRelaySettings(fresh);
  return fresh;
}

/** The machine's id (its relay id), public key and secret: what the cloud knows it by. */
export async function machineCredentials(): Promise<{ id: string; key: string; secret: string }> {
  const s = await ensureRelayKeys();
  return { id: await relayId(fromBase64Url(s.publicKey)), key: s.publicKey, secret: s.secret };
}

/** wss://host/api/relay/<role> for a cloud URL. */
export const relayEndpoint = (cloudUrl: string, role: "server" | "client"): string =>
  `${cloudUrl.replace(/\/+$/, "").replace(/^http/, "ws")}/api/relay/${role}`;

/**
 * The pairing page on the cloud's remote host, with what the phone needs in
 * the fragment (never sent to any server): the machine's key, and a pairing
 * code when one is given. `remote.<host>` unless the cloud says otherwise.
 */
export function remoteLink(cloudUrl: string, key: string, code?: string, remoteUrl = process.env.KRAFTWERK_REMOTE_URL): string {
  const base = remoteUrl?.replace(/\/+$/, "") || (() => {
    const u = new URL(cloudUrl);
    u.hostname = `remote.${u.hostname.replace(/^srv\./, "")}`;
    return u.origin;
  })();
  const params = new URLSearchParams({ k: key, ...(code ? { c: code.replace(/[^A-Za-z0-9]/g, "") } : {}), n: os.hostname().replace(/\.local$/, "") });
  return `${base}/_kw/#${params}`;
}

/** Headers a client may not choose: who it is, where it came from, how the hop works. */
const DROP_REQUEST = new Set([
  "host", "connection", "keep-alive", "upgrade", "te", "trailer", "transfer-encoding", "proxy-authorization",
  "cookie", "forwarded", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "content-length", "accept-encoding",
]);
/**
 * A client that unpacks an answer itself (the phone's app) asks for it packed with this header: gzip or br.
 * `accept-encoding` itself stays dropped — a browser's page through the tunnel gets a Response made by hand,
 * which unpacks nothing. A chat or a list of chats is a third to a sixth of its size packed, and through the
 * relay every byte is carried twice over (base64, then sealed).
 */
const PACKED_HEADER = "x-relay-accept-encoding";
const PACKINGS = /^(gzip|br)(\s*,\s*(gzip|br))*$/;
/** Headers the client's Response cannot use or must not see. */
const DROP_RESPONSE = new Set(["connection", "keep-alive", "transfer-encoding", "set-cookie", "content-length"]);
const CHUNK = 192 * 1024;
const PING_MS = 25_000;
const STALE_MS = 60_000;

interface Conn {
  channel: Channel | null;
  /** Requests in flight, by the client's id: aborting one destroys it. */
  inflight: Map<number, http.ClientRequest>;
  /** Opens and handles messages one after another: the channel counts them. */
  queue: Promise<unknown>;
  /** The member session the channel opened with ({t:"auth"}), if any. */
  member?: string;
  /** A request went through: too late to authenticate as a member. */
  used?: boolean;
}

export interface RelayLink {
  status(): RelayStatus;
  /** Hand push notifications to the relay (server/push.ts); false while not connected. */
  push(pushes: PushMessage[]): boolean;
  stop(): void;
}

export interface RelayOptions {
  /** This daemon's port: tunnelled requests go to 127.0.0.1:<port>. */
  port: number;
  settings: RelaySettings;
  version: string;
  /** Opens the relay socket (default: Node's global WebSocket) — tests pass their own. */
  connect?: (url: string) => WebSocket;
  /** Give up on a connection the relay has not accepted (`ok`) within this long, and try again (default 15 s). */
  handshakeTimeoutMs?: number;
  /** One relay event, leveled — the daemon writes it as a standard log line. */
  log?: (level: "info" | "warn", line: string) => void;
}

/** Hold the daemon's socket to the relay, reconnecting with backoff, and answer every client behind it. */
export async function startRelay(opts: RelayOptions): Promise<RelayLink> {
  const keys: KeyPair = await importKeyPair(opts.settings);
  const id = await relayId(keys.publicKey);
  const url = relayEndpoint(opts.settings.url, "server");
  const log = opts.log ?? (() => {});
  const status: RelayStatus = { state: "connecting", url: opts.settings.url, id, key: opts.settings.publicKey, clients: 0 };
  const conns = new Map<string, Conn>();
  let ws: WebSocket | null = null;
  let stopped = false;
  let attempt = 0;
  let retry: NodeJS.Timeout | null = null;
  let pinger: NodeJS.Timeout | null = null;
  let lastHeard = 0;

  const send = (msg: unknown) => {
    if (ws?.readyState === 1) ws.send(JSON.stringify(msg));
  };

  const dropConn = (c: string) => {
    const conn = conns.get(c);
    if (!conn) return;
    for (const r of conn.inflight.values()) r.destroy();
    if (conn.member) closeMemberSession(conn.member);
    conns.delete(c);
    status.clients = conns.size;
  };

  const reply = async (c: string, conn: Conn, msg: TunnelToClient) => {
    if (!conn.channel || !conns.has(c)) return;
    send({ t: "msg", c, d: await conn.channel.seal(JSON.stringify(msg)) });
  };

  /** One tunnelled request, answered by this daemon's own server as a network device's request. */
  const forward = (c: string, conn: Conn, req: Extract<TunnelToDaemon, { t: "req" }>) => {
    const headers: Record<string, string> = {};
    // x-kraftwerk-* are the daemon's own marks (relay, member session): never the client's to set.
    for (const [k, v] of Object.entries(req.headers ?? {})) if (!DROP_REQUEST.has(k.toLowerCase()) && !k.toLowerCase().startsWith("x-kraftwerk-")) headers[k.toLowerCase()] = String(v);
    if (conn.member) headers[MEMBER_HEADER] = conn.member;
    const packed = (headers[PACKED_HEADER] ?? "").trim().toLowerCase();
    delete headers[PACKED_HEADER];
    if (PACKINGS.test(packed)) headers["accept-encoding"] = packed;
    const clientHost = typeof req.headers?.host === "string" && /^[A-Za-z0-9.:[\]-]+$/.test(req.headers.host) ? req.headers.host : "relay.invalid";
    // Marked as forwarded: trust.ts never takes a forwarded request for this machine, whatever its peer address.
    Object.assign(headers, { host: `127.0.0.1:${opts.port}`, "x-forwarded-for": "relay", "x-forwarded-host": clientHost, "x-forwarded-proto": "https", "x-kraftwerk-relay": "1" });
    const body = req.body ? Buffer.from(fromBase64(req.body)) : undefined;
    if (body) headers["content-length"] = String(body.length);
    const path = typeof req.url === "string" && req.url.startsWith("/") ? req.url : "/";
    const out = http.request({ host: "127.0.0.1", port: opts.port, method: req.method || "GET", path, headers }, (res) => {
      const h: Record<string, string> = {};
      for (const [k, v] of Object.entries(res.headers)) if (v !== undefined && !DROP_RESPONSE.has(k)) h[k] = Array.isArray(v) ? v.join(", ") : v;
      let chain = reply(c, conn, { t: "res", id: req.id, status: res.statusCode ?? 502, headers: h });
      res.on("data", (chunk: Buffer) => {
        for (let i = 0; i < chunk.length; i += CHUNK) {
          const part = chunk.subarray(i, i + CHUNK);
          chain = chain.then(() => reply(c, conn, { t: "data", id: req.id, chunk: toBase64(part) }));
        }
      });
      res.on("end", () => {
        conn.inflight.delete(req.id);
        chain = chain.then(() => reply(c, conn, { t: "end", id: req.id }));
      });
      res.on("error", () => {
        conn.inflight.delete(req.id);
        chain = chain.then(() => reply(c, conn, { t: "fail", id: req.id, error: "the response broke off" }));
      });
    });
    out.on("error", (err) => {
      if (!conn.inflight.has(req.id)) return; // aborted by the client
      conn.inflight.delete(req.id);
      void reply(c, conn, { t: "fail", id: req.id, error: err.message }).catch(() => {});
    });
    conn.inflight.set(req.id, out);
    out.end(body);
  };

  const onClientMessage = async (c: string, conn: Conn, d: string) => {
    if (!conn.channel) {
      try {
        const { ready, channel } = await daemonHandshake(keys, JSON.parse(d) as Hello);
        // oxlint-disable-next-line kw/shared-load -- a connection's messages are taken one after the other (conn.queue)
        conn.channel = channel;
        send({ t: "msg", c, d: JSON.stringify(ready) });
      } catch (err) {
        log("warn", `handshake refused — ${(err as Error).message}`);
        send({ t: "close", c, reason: "handshake failed" });
        dropConn(c);
      }
      return;
    }
    let msg: TunnelToDaemon;
    try {
      msg = JSON.parse(await conn.channel.open(d)) as TunnelToDaemon;
    } catch {
      // A message that does not open is tampering or loss: this channel is done.
      send({ t: "close", c, reason: "bad message" });
      dropConn(c);
      return;
    }
    if (msg.t === "auth") {
      if (conn.member || conn.used) {
        await reply(c, conn, { t: "auth", ok: false, error: "authenticate once, before the first request" });
        return;
      }
      const r = await openMemberSession(msg.memberToken, msg.workspaceId).catch((err: Error) => ({ ok: false as const, error: err.message }));
      if (!conns.has(c)) {
        if (r.ok) closeMemberSession(r.id);
        return;
      }
      if (!r.ok) {
        log("warn", `member refused — ${r.error}`);
        await reply(c, conn, { t: "auth", ok: false, error: r.error });
        send({ t: "close", c, reason: r.error.slice(0, 100) });
        dropConn(c);
        return;
      }
      conn.member = r.id;
      await reply(c, conn, { t: "auth", ok: true, member: r.member, workspace: r.workspace });
      return;
    }
    if (msg.t === "req" && typeof msg.id === "number") {
      conn.used = true;
      if (conn.member) {
        // Past the cache's TTL this asks the cloud again; a revoked membership ends the channel.
        const check = await checkMemberSession(conn.member);
        if (!check.ok) {
          await reply(c, conn, { t: "fail", id: msg.id, error: check.error });
          if (check.ended) {
            log("warn", `member session dropped — ${check.error}`);
            send({ t: "close", c, reason: check.error.slice(0, 100) });
            dropConn(c);
          }
          return;
        }
      }
      forward(c, conn, msg);
    } else if (msg.t === "abort") {
      const r = conn.inflight.get(msg.id);
      conn.inflight.delete(msg.id);
      r?.destroy();
    }
  };

  const schedule = () => {
    if (stopped) return;
    const delay = Math.min(30_000, 1000 * 2 ** Math.min(attempt++, 5)) * (0.75 + Math.random() / 2);
    retry = setTimeout(connect, delay);
    retry.unref?.();
  };

  function connect(): void {
    if (stopped) return;
    status.state = "connecting";
    let socket: WebSocket;
    try {
      socket = opts.connect ? opts.connect(url) : new WebSocket(url);
    } catch (err) {
      status.state = "error";
      status.error = (err as Error).message;
      return schedule();
    }
    ws = socket;
    // A relay that restarts can leave a new socket hanging half-open, neither opening nor
    // closing: without this, the link would wait for it forever.
    const handshake = setTimeout(() => {
      if (ws !== socket || status.state === "connected") return;
      ws = null;
      try {
        socket.close();
      } catch {}
      status.state = "error";
      status.error = "the relay did not answer";
      log("warn", "no answer from the relay — trying again");
      schedule();
    }, opts.handshakeTimeoutMs ?? 15_000);
    handshake.unref?.();
    socket.addEventListener("open", () => {
      lastHeard = Date.now();
      socket.send(JSON.stringify({ t: "auth", id, key: opts.settings.publicKey, secret: opts.settings.secret, version: opts.version }));
    });
    socket.addEventListener("message", (ev: MessageEvent) => {
      lastHeard = Date.now();
      let msg: { t?: string; c?: string; d?: string; error?: string };
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (msg.t === "ok") {
        clearTimeout(handshake);
        attempt = 0;
        status.state = "connected";
        status.error = undefined;
        status.since = new Date().toISOString();
        log("info", `connected to ${opts.settings.url} as ${id}`);
      } else if (msg.t === "open" && msg.c) {
        dropConn(msg.c);
        conns.set(msg.c, { channel: null, inflight: new Map(), queue: Promise.resolve() });
        status.clients = conns.size;
      } else if (msg.t === "msg" && msg.c && typeof msg.d === "string") {
        const conn = conns.get(msg.c);
        if (!conn) return;
        const c = msg.c;
        const d = msg.d;
        conn.queue = conn.queue.then(() => onClientMessage(c, conn, d)).catch(() => {});
      } else if (msg.t === "close" && msg.c) dropConn(msg.c);
      else if (msg.t === "poke") {
        // The cloud has events for this machine (a task handed to its person, one for an agent): fetch them now.
        void fetchCloudEvents().catch(() => {});
      } else if (msg.t === "push_invalid" && typeof (msg as { token?: unknown }).token === "string") {
        // Apple no longer knows the token (the app was deleted, or pushes turned off): stop sending to it.
        void dropPushToken((msg as { token: string }).token).catch(() => {});
      }
    });
    socket.addEventListener("close", (ev: CloseEvent) => {
      clearTimeout(handshake);
      if (ws !== socket) return;
      ws = null;
      for (const c of [...conns.keys()]) dropConn(c);
      if (stopped) return;
      if (status.state === "connected") log("warn", "connection lost — reconnecting");
      status.state = "error";
      status.error = ev.code === 4401 ? `the relay refused this machine: ${ev.reason || "wrong secret"}` : ev.reason || "the relay connection closed";
      if (ev.code === 4401) log("warn", `${status.error}`);
      schedule();
    });
    socket.addEventListener("error", () => {});
  }

  pinger = setInterval(() => {
    if (!ws || ws.readyState !== 1) return;
    if (Date.now() - lastHeard > STALE_MS) {
      // Silent for too long: the socket is dead without knowing it (a sleeping Mac, a lost route).
      const dead = ws;
      ws = null;
      for (const c of [...conns.keys()]) dropConn(c);
      try {
        dead.close();
      } catch {}
      status.state = "connecting";
      return schedule();
    }
    send({ t: "ping" });
  }, PING_MS);
  pinger.unref?.();

  connect();
  return {
    status: () => ({ ...status }),
    push(pushes) {
      if (status.state !== "connected" || !pushes.length) return false;
      // At most 100 per message: a burst (a routine failing in every workspace) stays well under the relay's message limit.
      for (let i = 0; i < pushes.length; i += 100) send({ t: "push", pushes: pushes.slice(i, i + 100) });
      return true;
    },
    stop() {
      stopped = true;
      if (retry) clearTimeout(retry);
      if (pinger) clearInterval(pinger);
      for (const c of [...conns.keys()]) dropConn(c);
      try {
        ws?.close(1000, "bye");
      } catch {}
      ws = null;
      status.state = "off";
    },
  };
}

/** A short fingerprint of the machine key, to compare what a phone shows with what this machine shows. */
export const keyFingerprint = (key: string): string =>
  createHash("sha256").update(key).digest("hex").slice(0, 8).replace(/(.{4})/, "$1-");


/* ---------- the daemon's one link ---------- */

let link: RelayLink | null = null;

/** Start, restart or stop this daemon's relay link to match ~/.kraftwerk/relay.json. */
export async function applyRelay(port: number, version: string, log?: (level: "info" | "warn", line: string) => void): Promise<RelayStatus> {
  link?.stop();
  link = null;
  const settings = await readRelaySettings();
  if (settings?.enabled) link = await startRelay({ port, settings, version, log });
  return relayStatus();
}

/** Hand push notifications to this daemon's relay link; false without one. */
export const relayPush = (pushes: PushMessage[]): boolean => link?.push(pushes) ?? false;

/** The link's state; "off" when this process holds none (not the daemon, or the relay is off). */
export const relayStatus = (): RelayStatus => link?.status() ?? { state: "off", clients: 0 };

export function stopRelay(): void {
  link?.stop();
  link = null;
}
