import { existsSync } from "node:fs";
import type http from "node:http";

/**
 * Interface to bind. On a person's machine that is loopback, and nothing in
 * the CLI or the UI offers more: the UI's chat runs coding agents against the
 * repo, and plain http on the network would carry a device's token in the
 * clear. Devices reach a machine through the relay (`kraftwerk remote on`,
 * end to end encrypted, see relay.ts). Inside a container the default flips
 * to all interfaces — loopback there would make the published port
 * unreachable while the in-container health check keeps passing, and the
 * port mapping (compose publishes to 127.0.0.1) is the boundary anyway.
 * KRAFTWERK_UI_HOST overrides either way: it is for a container or a reverse
 * proxy in front (a Kubernetes sandbox sets it, and is not detected as a
 * container), where only paired devices get in (see trust.ts) — not a way to
 * put a laptop on the Wi-Fi (`kraftwerk doctor` warns about that).
 */
export const IN_CONTAINER = existsSync("/.dockerenv") || existsSync("/run/.containerenv");
export const INSPECTOR_HOST = process.env.KRAFTWERK_UI_HOST || (IN_CONTAINER ? "0.0.0.0" : "127.0.0.1");
export const LOOPBACK_NAMES = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
export const LOOPBACK_BIND = LOOPBACK_NAMES.has(INSPECTOR_HOST);

/** First X-Forwarded-Host value, or undefined when no proxy set one. */
export function forwardedHost(req: http.IncomingMessage): string | undefined {
  const forwarded = req.headers["x-forwarded-host"];
  return (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(",")[0].trim() || undefined;
}

/** "localhost:1981" → "localhost", "[::1]:1981" → "[::1]"; "" when unparsable. */
export function hostnameOf(host: string): string {
  try {
    return new URL(`http://${host}`).hostname;
  } catch {
    return "";
  }
}

/** A name of this machine itself: a loopback name or anything under `.localhost`. */
export const loopbackName = (name: string): boolean => LOOPBACK_NAMES.has(name) || name.endsWith(".localhost");
