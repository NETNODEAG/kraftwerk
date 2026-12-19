import type http from "node:http";
import { isIP } from "node:net";
import os from "node:os";
import { hostnameOf, loopbackName } from "./bind.js";
import { sandboxOrigin } from "./sandbox.js";
import { deviceForToken, type Device } from "../core/devices.js";
import { MEMBER_HEADER, memberSession, type Member } from "./members.js";
import type { SignedIn } from "./users.js";

/**
 * Who is asking. Every request and socket gets one of:
 *
 * - `local`: this machine — a loopback peer that addresses a loopback name
 *   (localhost, 127.0.0.1, ::1) and was not forwarded by a proxy. Everything,
 *   device management included. The name matters: a page in this machine's
 *   browser can point its own domain at 127.0.0.1 (DNS rebinding), and its
 *   requests then come from loopback with Host evil.example — not local. A
 *   reverse proxy on this machine also connects from loopback; it says so in
 *   X-Forwarded-For/-Host/-Proto (a proxy that sends none of them must not be
 *   used — or set KRAFTWERK_UI_REQUIRE_PAIRING=1, which makes every request
 *   pair). Inside a container — where the published port mapping is the
 *   boundary — and with KRAFTWERK_UI_TRUST_NETWORK=1, other peers count as
 *   local too (the behaviour before devices existed), under the same
 *   condition: they address the server by a name it goes by (`namedAsOurs`).
 *   The port mapping keeps other machines out, not a page in the host's own
 *   browser, which reaches the published port under its own rebound name.
 * - `device`: a paired device's token — `Authorization: Bearer` (apps),
 *   the `kw_device` cookie (a phone's browser, set on pairing), or `?token=`
 *   on the socket for runtimes whose WebSocket cannot send headers.
 *   `relay`: the request came through the relay (server/relay.ts marks
 *   it) — a remote caller, who does not see private routines' chats.
 * - `member`: a remote member of ONE workspace, over the relay: the relay
 *   verified their member token with the cloud (server/members.ts) and
 *   tags each request with the session's random id, which only this
 *   process knows. Scoped to that workspace: server.ts refuses every other
 *   address, router.ts every machine-level route.
 * - `none`: anyone else. Gets the web UI's shell (to show the pairing
 *   screen), the protocol description and the pairing route — nothing else.
 */
export type Trust =
  /**
   * `user`: the person signed in with their cloud account (kraftwerk.yml `users: cloud`, server/users.ts).
   * `outside`: they came in from outside a sandbox (server/sandbox.ts). `local` is the sandbox trusting its
   * network there, not a person at the machine: what they may do is what their role on the workspace allows
   * (`actsAsMember`).
   */
  | { kind: "local"; user?: SignedIn; outside?: true }
  | { kind: "device"; device: Device; relay?: true }
  | { kind: "member"; member: Member; workspaceId: string; slug: string }
  | { kind: "none" };

/**
 * A caller with a member's rights — the workspace's content and nothing of the machine (router.ts): a member
 * session over the relay, and a person signed in to a sandbox from outside who is not an owner of its workspace.
 * (A browser on the machine itself is the machine's person whatever their role: the shell beside it needs no
 * sign-in at all. Only what a role decides about the workspace is asked of them, route by route.)
 */
export const actsAsMember = (t: Trust): boolean => t.kind === "member" || (t.kind === "local" && t.outside === true && t.user?.role !== "owner");

/** A caller from afar: a member session, or a paired device over the relay. Private routines' chats are not theirs to see. */
export const remoteCaller = (t: Trust): boolean => t.kind === "member" || (t.kind === "device" && t.relay === true);

export const DEVICE_COOKIE = "kw_device";

const LOOPBACK_PEER = /^(127\.|::1$|::ffff:127\.)/;
/** The Host names a loopback name, and no proxy forwarded the request. */
function addressedLocally(req: http.IncomingMessage): boolean {
  if (req.headers["x-forwarded-for"] || req.headers["x-forwarded-host"] || req.headers["x-forwarded-proto"] || req.headers.forwarded) return false;
  const host = req.headers.host;
  return !!host && loopbackName(hostnameOf(host));
}

/** The device token a request carries, if any. `?token=` only counts where asked (the socket). */
export function tokenOf(req: http.IncomingMessage, url: URL, allowQuery: boolean): string | undefined {
  const auth = req.headers.authorization;
  if (auth?.startsWith("Bearer ")) return auth.slice(7).trim();
  const cookie = req.headers.cookie
    ?.split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${DEVICE_COOKIE}=`));
  if (cookie) return decodeURIComponent(cookie.slice(DEVICE_COOKIE.length + 1));
  return allowQuery ? (url.searchParams.get("token") ?? undefined) : undefined;
}

/**
 * Whether the request addresses this server by a name it goes by: a loopback name (localhost, <slug>.localhost),
 * an IP address, this machine's hostname (a compose service reached by its name), a sandbox's public origin, or a
 * name listed in KRAFTWERK_UI_ALLOWED_HOSTS (comma separated; `.example.com` takes every name below it) — for a
 * reverse proxy that passes the browser's Host on.
 *
 * What it keeps out is DNS rebinding where the network counts as this machine: a page on evil.example points
 * its name at the published port and talks to it same-origin, so Origin and Host agree and the peer is the
 * container's gateway like everyone's. The one thing the page cannot choose is the Host its browser sends — and
 * a name has to be the page's own to rebind, which an IP address and the names above never are. Forwarding
 * headers are not asked: after the rebind the page's requests are same-origin and may carry any X-Forwarded-*.
 * A request without a Host is not a browser's.
 */
export function namedAsOurs(req: http.IncomingMessage): boolean {
  const host = req.headers.host;
  if (!host) return true;
  const name = hostnameOf(host).toLowerCase();
  if (!name) return false;
  if (loopbackName(name) || isIP(name.replace(/^\[|\]$/g, "")) !== 0) return true;
  if (name === os.hostname().toLowerCase() || name === sandboxOrigin()?.hostname.toLowerCase()) return true;
  return (process.env.KRAFTWERK_UI_ALLOWED_HOSTS ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .some((h) => !!h && (h.startsWith(".") ? name.endsWith(h) || name === h.slice(1) : name === h));
}

/**
 * Who is trusted without a token, from where the server runs and what its environment asks for.
 * KRAFTWERK_UI_REQUIRE_PAIRING=1 means every request pairs: it switches the network's trust off as well as
 * loopback's, in a container too.
 */
export function trustOptionsFor(o: { inContainer: boolean; env: NodeJS.ProcessEnv; trustLoopback?: boolean }): TrustOptions {
  const pairing = o.env.KRAFTWERK_UI_REQUIRE_PAIRING === "1";
  return { trustLoopback: o.trustLoopback !== false && !pairing, trustNetwork: (o.inContainer || o.env.KRAFTWERK_UI_TRUST_NETWORK === "1") && !pairing };
}

export interface TrustOptions {
  /** A loopback peer is this machine (default). Off, every request needs a token — for tests and hardened setups. */
  trustLoopback: boolean;
  /** Non-loopback peers count as local where they address the server by one of its names (`namedAsOurs`): a container behind its port mapping, or KRAFTWERK_UI_TRUST_NETWORK=1. */
  trustNetwork: boolean;
}

/** The request's trust: this machine (or a trusted network), else a paired device's token, else none. */
export async function trustOf(req: http.IncomingMessage, url: URL, opts: TrustOptions, allowQueryToken = false): Promise<Trust> {
  const peer = req.socket.remoteAddress ?? "";
  // A member session's tag wins over anything else the request says: its scope must hold whatever token rides along.
  const tag = req.headers[MEMBER_HEADER];
  if (typeof tag === "string" && tag) {
    const s = memberSession(tag);
    return s ? { kind: "member", member: s.member, workspaceId: s.workspaceId, slug: s.slug } : { kind: "none" };
  }
  if ((opts.trustLoopback && LOOPBACK_PEER.test(peer) && addressedLocally(req)) || (opts.trustNetwork && !LOOPBACK_PEER.test(peer) && namedAsOurs(req))) return { kind: "local" };
  const token = tokenOf(req, url, allowQueryToken);
  const device = token ? await deviceForToken(token) : null;
  if (!device) return { kind: "none" };
  return req.headers["x-kraftwerk-relay"] === "1" ? { kind: "device", device, relay: true } : { kind: "device", device };
}
