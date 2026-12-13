import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ApiRequestError, createClient, createLive, PROTOCOL, type ApiName, type ApiResponse, type ApiResult, type CallInput } from "../../src/client";

/**
 * The web UI's way to the server: the kraftwerk client (src/client) for
 * this page's origin. Screens call routes by name — `api.call("projects.get",
 * { slug })` — and never build /api URLs or call fetch themselves; the
 * result types are the server handlers' own.
 */
/* ---------- pairing ---------- */

let unpaired = false;
const pairingListeners = new Set<() => void>();

/** True once the server said this browser is not a paired device (on the network, not on its machine): show the pairing screen. */
export function usePairingNeeded(): boolean {
  return useSyncExternalStore(
    (fn) => {
      pairingListeners.add(fn);
      return () => pairingListeners.delete(fn);
    },
    () => unpaired,
  );
}

/** The workspace this page is for when it is served under `/w/<slug>/` (the path form); the host or port names it otherwise. */
export const workspaceInPath = /^\/w\/([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\//.exec(location.pathname)?.[1];

export const api = createClient({
  workspace: workspaceInPath,
  onUnauthorized: () => {
    if (unpaired) return;
    unpaired = true;
    for (const fn of pairingListeners) fn();
  },
  // users: cloud — the session ended (signed out elsewhere, removed in the cloud): sign in again, back to this very view.
  onSignin: (url) => {
    if (signingIn) return;
    signingIn = true;
    location.assign(`${url}?next=${encodeURIComponent(location.pathname + location.search + location.hash)}`);
  },
});
let signingIn = false;
/** A server-relative URL from a route's result (an app preview's `/vibeables/<app>/`), under this page's workspace prefix. */
export const withBase = (url: string): string => (url.startsWith("/") ? api.baseUrl + url : url);

/* ---------- a page older than its server ---------- */

/** The server version this page first heard of, and the one it runs now when that is another. */
let loadedWith: string | undefined;
let replacedBy: string | null = null;
const outdatedListeners = new Set<() => void>();

/**
 * The server says hello on every connection (src/client/live.ts). When it
 * speaks another protocol than this page was built for, or is another
 * version than the one the page first met — it was updated and restarted
 * under an open tab — the page runs the old UI against the new server:
 * `usePageOutdated` gives the server's version then, for a note that
 * reloads. A restart of the same version changes nothing.
 */
function heard(hello: { protocol: number; version: string }): void {
  if (loadedWith === undefined) {
    loadedWith = hello.version;
    for (const fn of versionListeners) fn();
  }
  if (replacedBy !== null || (hello.protocol === PROTOCOL && hello.version === loadedWith)) return;
  replacedBy = hello.version;
  for (const fn of outdatedListeners) fn();
}

/** The version of the server that replaced the one this page was loaded from, or null while the page is current. */
export function usePageOutdated(): string | null {
  return useSyncExternalStore(
    (fn) => {
      outdatedListeners.add(fn);
      return () => outdatedListeners.delete(fn);
    },
    () => replacedBy,
  );
}

const versionListeners = new Set<() => void>();

/** The version of the server this page talks to, once its socket said hello (the machine's page names it). */
export function useServerVersion(): string | undefined {
  return useSyncExternalStore(
    (fn) => {
      versionListeners.add(fn);
      return () => versionListeners.delete(fn);
    },
    () => loadedWith,
  );
}

/** The page's one socket: watched results and event streams (see src/client/live.ts). */
export const live = createLive({ client: api, onHello: heard });
export { ApiRequestError };
export type { ApiName, ApiResponse, ApiResult, CallInput };

/** What went wrong with a `request`: the server's message, else `HTTP <status>`; "" when it went through. */
export function failure(r: ApiResponse<unknown>): string {
  return r.ok ? "" : (r.error ?? `HTTP ${r.status}`);
}

export interface UseApiOptions {
  /** Refetch every 1.5 s instead of `interval` (something is running). */
  fast?: boolean;
  /** Poll interval in ms (default 6 s). */
  interval?: number;
  /** Changing it refetches at once (after a mutation the screen knows about). */
  refresh?: unknown;
}

/**
 * A route's result, kept current: pushed over the socket whenever it
 * changes (polled over HTTP while there is no socket). `null` until the
 * first answer; a failed fetch keeps the last good value. Passing `null` as
 * input pauses it (a screen that only needs the data in one state); a
 * changed input or `refresh` restarts it, which delivers the current value
 * at once.
 */
export function useApi<N extends ApiName>(name: N, input: CallInput<N> | null, opts: UseApiOptions = {}): ApiResult<N> | null {
  const [data, setData] = useState<ApiResult<N> | null>(null);
  const key = input === null ? "" : `${name} ${JSON.stringify(input)}`;
  const inputRef = useRef(input);
  inputRef.current = input;
  const { fast = false, interval = 6000, refresh } = opts;

  useEffect(() => {
    if (!key) return;
    return live.watch(name, inputRef.current ?? undefined, { interval: fast ? 1500 : interval }, setData);
  }, [key, fast, interval, refresh]);

  return data;
}
