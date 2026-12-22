import { log } from "../core/log.js";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { setDefaultWorkspace, Workspace } from "../core/workspace.js";
import { stopMachineCloud } from "./cloud.js";
import { disposeAllBackends, disposeWorkspaceBackends } from "../core/chat/sessions.js";
import { markWorkspaceStopped, registerInstance, registerWorkspace, unregisterInstance } from "../core/instances.js";
import { startGitSync, stopGitSync } from "../core/git.js";
import { disposeAllDevs, disposeWorkspaceDevs, safeVibeableSlug } from "../core/vibeables.js";
import { proxyUpgrade, serveVibeable, takeVibeablePass, vibeablePass } from "./preview.js";
import { disposeWorkspaceTerminals } from "../core/terminals.js";
import { startRoutineScheduler, stopRoutineScheduler } from "../core/routines.js";
import { startBoardWake, stopBoardWake } from "../core/board-wake.js";
import { startRunLinks, stopRunLinks } from "../core/chat/runs.js";
import { readWorkspaceDotenv } from "../core/env.js";
import { closeWatches } from "./live.js";
import { MACHINE_PATHS, runInHub } from "./hub-context.js";
import { apiRouter } from "./api/index.js";
import { serveSocket } from "./api/socket.js";
import { acceptWebSocket } from "./ws.js";
import { json, loadedAsCode } from "./api/router.js";
import { serveStatic } from "./static.js";
import { getPkgVersion, RESTART_EXIT_CODE } from "./version.js";
import { trustOf, trustOptionsFor, type Trust, type TrustOptions } from "./trust.js";
import { fromBrowser, handleAuth, signedIn, type SigninTarget } from "./users.js";
import { fromOutside, sandboxOrigin } from "./sandbox.js";
import { configAt, usersMode } from "../config.js";
import type { Duplex } from "node:stream";
import { targetOf, type Target } from "./target.js";
import { isDir, resolveWorkspace, workspaceSlug } from "../config.js";

export { RESTART_EXIT_CODE };

/**
 * The inspector server: a plain node:http server with no dependencies.
 * Serves the prebuilt SPA (web/dist), an app's files for its preview
 * (/vibeables/…), and the API (/api/…). The API's routes live in api/ — one
 * module per domain, each route named; this file is the HTTP transport
 * around them: who may talk to us, static files, startup and shutdown.
 */

type Res = http.ServerResponse;

import { forwardedHost, hostnameOf, IN_CONTAINER, INSPECTOR_HOST, LOOPBACK_BIND, loopbackName } from "./bind.js";

/**
 * Whether the Host header names this server. A loopback bind alone does not
 * keep other sites out: a page on evil.example can re-point that name at
 * 127.0.0.1 after it loaded (DNS rebinding) and then talk to us as if it
 * were same-origin — every check that compares Origin to Host passes,
 * because both say evil.example. So while bound to loopback, only loopback
 * names are served. Bound elsewhere (a container, a proxy in front) any
 * name is answered, and who counts as this machine there is decided by the
 * name too (trust.ts `namedAsOurs`): under a foreign one, a caller pairs.
 *
 * A reverse proxy on the same machine talks to the loopback bind with the
 * browser's Host, which is not a loopback name. It says so in
 * X-Forwarded-Host. A rebinding page can send that header as well (after
 * the rebind its requests are same-origin, so no preflight stands in the
 * way) — it only gets the request past this check, not trusted: a forwarded
 * request is never this machine (trust.ts), and the page has no device's
 * token, which is kept under the real name.
 */
function hostAllowed(req: http.IncomingMessage): boolean {
  if (!LOOPBACK_BIND) return true;
  if (forwardedHost(req)) return true;
  const host = req.headers.host;
  if (!host) return true;
  return loopbackName(hostnameOf(host));
}

/**
 * Whether a state-changing request came from this UI rather than from some
 * other page the user happens to have open. The inspector has no login of
 * its own: every POST here writes files, commits, pushes, or starts a coding
 * agent, and a cross-site form post needs no preflight to reach us. Browsers
 * attach Origin to every POST/PUT/DELETE, form submissions included, so a
 * mismatch is a forgery. A missing Origin is a non-browser client (curl, a
 * script), which was never the attack this guards against.
 */
function sameOrigin(req: http.IncomingMessage): boolean {
  if (req.headers["sec-fetch-site"] === "cross-site") return false;
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  // A sandboxed iframe or a redirected form sends "null", which matches no host.
  if (origin === "null") return false;
  // A reverse proxy that rewrites Host to the upstream (nginx by default)
  // says who the browser addressed in X-Forwarded-Host. Trusting it is safe
  // here: a browser cannot set that header without a CORS preflight, which
  // this API never answers, and a form post cannot set headers at all.
  const host = forwardedHost(req) || req.headers.host;
  if (!host) return false;
  try {
    // Parse the host under the origin's scheme so a default port written
    // out by the proxy ("kw.example.com:443") compares equal to the
    // browser's Origin, which never carries one.
    const o = new URL(origin);
    return o.host === new URL(`${o.protocol}//${host}`).host;
  } catch {
    return false;
  }
}


export interface InspectorOptions {
  outputDir: string;
  staticDir: string;
  port: number;
  /** The workspace root (where kraftwerk.yml lives); defaults to the parent of outputDir. */
  root?: string;
  /**
   * A loopback peer is this machine and needs no token (default true).
   * False makes every request pair first — tests, or a hardened setup
   * behind a local reverse proxy that serves the network.
   */
  trustLoopback?: boolean;
}


/** A workspace a hub serves. */
export interface OpenWorkspace {
  slug: string;
  root: string;
  name: string;
  /** Where it is reached: <slug>.localhost:<port> under a daemon, localhost:<port> standalone. */
  url: string;
  /** Its own port too (kraftwerk.yml `port`), when the hub listens there for it — old links keep working. */
  aliasPort?: number;
  ws: Workspace;
  /** Its instance file being written (see openNow): closing waits for it, so no file lands after the close. */
  registered?: Promise<void>;
}

/**
 * One HTTP server serving workspaces by slug (see target.ts): a daemon
 * (`kraftwerk daemon`) serves every workspace that is open on the machine,
 * a standalone `kraftwerk ui` exactly one — its default, also reached
 * without a slug, as before. Each open workspace runs in its own Workspace
 * (core/workspace.ts) with its own .env, background jobs (routines, git
 * sync), registry entry and live state; closing one ends all of that
 * and leaves the others running. The daemon's hub also carries the
 * machine's cloud record (server/cloud.ts), which lists the open workspaces.
 */
export interface Hub {
  readonly server: http.Server;
  /** The port it listens on. */
  readonly port: number;
  /** Whether it is the machine's daemon (workspaces addressed by slug, none by default). */
  readonly daemon: boolean;
  /** Serve a workspace (idempotent: an open one is returned as it is). */
  open(root: string, opts?: { outputDir?: string }): Promise<OpenWorkspace>;
  /** Stop serving one; false when it was not open. */
  close(root: string): Promise<boolean>;
  list(): OpenWorkspace[];
  /** Close every workspace and the server. */
  stop(): Promise<void>;
}

export interface HubOptions {
  port: number;
  staticDir: string;
  trustLoopback?: boolean;
  /** The machine's daemon: workspaces get `hub` instance files, their own ports as aliases, and no default. */
  daemon?: boolean;
  /** After a workspace opened or closed (the daemon notes what to reopen after a restart). */
  onChange?: (hub: Hub) => void | Promise<void>;
}

const hubs = new Set<Hub>();
let exitHandlers = false;

/** Every hub of this process lets go of its workspaces — on SIGINT/SIGTERM and exit (sync parts only there). */
function installExitHandlers(): void {
  if (exitHandlers) return;
  exitHandlers = true;
  // Something still running for a workspace that was closed (a late callback) finds its state gone and throws
  // "workspace closed". That must not take the other workspaces down with it; anything else still crashes, as by default.
  const closedOnly = (err: unknown): boolean => err instanceof Error && err.message === "workspace closed";
  // Logged with the time, so `kraftwerk daemon logs` says when; the supervisor starts the server again.
  process.on("unhandledRejection", (err) => {
    if (closedOnly(err)) return;
    throw err;
  });
  process.on("uncaughtException", (err) => {
    if (closedOnly(err)) return;
    log("error", "server", `crashed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
    process.exit(1);
  });
  // Chat agent subprocesses must die with the server — signals bypass "exit" handlers, so hook the signals themselves.
  for (const sig of ["SIGINT", "SIGTERM"] as const) {
    process.once(sig, () => {
      disposeAllBackends();
      disposeAllDevs();
      // Stamp first: unregistering forgets which workspaces this process served.
      markWorkspaceStopped();
      unregisterInstance();
      // The machine's cloud goodbye is bounded and a no-op outside the daemon, so the exit stays prompt.
      void stopMachineCloud().finally(() => process.exit(sig === "SIGINT" ? 130 : 143));
    });
  }
  process.once("exit", (code) => {
    disposeAllBackends();
    disposeAllDevs();
    // A self-restart (new version) is not a stop — the workspaces stay "running".
    if (code !== RESTART_EXIT_CODE) markWorkspaceStopped();
    unregisterInstance();
  });
}

/**
 * Listen on `port`. On the default bind (127.0.0.1), and on 0.0.0.0
 * (KRAFTWERK_UI_HOST in a container, IPv4 only), the same port on ::1 feeds the same server: macOS resolves localhost and <slug>.localhost to
 * ::1 first, and a client that does not fall back to IPv4 (a native app's
 * HTTP library) would find nothing there. Best effort — without IPv6, or
 * with ::1:port taken, it stays IPv4 only, as before.
 */
async function listen(server: http.Server, port: number): Promise<number> {
  const bound = await new Promise<number>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, INSPECTOR_HOST, () => {
      server.off("error", reject);
      const addr = server.address();
      resolve(typeof addr === "object" && addr ? addr.port : port);
    });
  });
  if (INSPECTOR_HOST !== "127.0.0.1" && INSPECTOR_HOST !== "0.0.0.0") return bound;
  const twin = net.createServer((socket) => server.emit("connection", socket));
  const ok = await new Promise<boolean>((resolve) => {
    twin.once("error", () => resolve(false));
    twin.listen(bound, "::1", () => resolve(true));
  });
  if (!ok) return bound;
  twin.on("error", () => {});
  // Closing the server stops the twin from taking connections at once (its "close" event waits for open ones).
  const close = server.close.bind(server);
  server.close = ((cb?: (err?: Error) => void) => {
    twin.close();
    return close(cb);
  }) as typeof server.close;
  return bound;
}

/** The name this kraftwerk answers to itself: http://kraftwerk.localhost:<port> is its own page (see targetIn). */
export const HUB_NAME = "kraftwerk";

/**
 * A `users: cloud` workspace (kraftwerk.yml, server/users.ts): what signing
 * in there needs, or undefined for a `users: local` one.
 */
async function cloudUsers(open: OpenWorkspace | undefined, prefix: string): Promise<SigninTarget | undefined> {
  if (!open) return undefined;
  const config = await configAt(open.root);
  // A sandbox's UI is reached from the internet (server/sandbox.ts): people sign in there, whatever `users:` says.
  if (usersMode(config) !== "cloud" && !sandboxOrigin()) return undefined;
  return { workspaceId: config.id, name: open.name, prefix };
}

/**
 * This machine's browser in a `users: cloud` workspace must be signed in:
 * its trust names the person (`user`), or it has none yet (`signin`).
 * Scripts and tools on this machine (not a browser, users.ts fromBrowser: the CLI,
 * curl) are the machine's own shell and pass as before; paired devices
 * and remote members have their own credentials. A person who signed in
 * from outside a sandbox is marked so (`outside`): the role they have on
 * the workspace bounds them (trust.ts `actsAsMember`).
 */
async function withUser(req: http.IncomingMessage, trust: Trust, cu: SigninTarget | undefined): Promise<{ trust: Trust; signin?: true }> {
  const outside = fromOutside(req);
  // From outside a sandbox there is no machine's person: without a workspace to sign in to (none open yet, or
  // more than one and the address names none) the caller is nobody — not `local` because the network is trusted.
  if (!cu && outside && trust.kind === "local") return { trust: { kind: "none" } };
  if (!cu || trust.kind !== "local" || !(fromBrowser(req) || outside)) return { trust };
  const user = cu.workspaceId ? await signedIn(req, cu.workspaceId) : null;
  return user ? { trust: { kind: "local", user, ...(outside ? { outside: true as const } : {}) } } : { trust, signin: true };
}

/** The `/w/<slug>` a path-form request came in under, else "". */
const prefixOf = (req: http.IncomingMessage, target: Target): string => (target.slug !== undefined && /^\/w\//.test(req.url ?? "") ? `/w/${target.slug}` : "");

export async function startHub(opts: HubOptions): Promise<Hub> {
  // Inside a container (the port mapping is the boundary) or with KRAFTWERK_UI_TRUST_NETWORK=1 other peers count as this machine;
  // KRAFTWERK_UI_REQUIRE_PAIRING=1 makes every request pair, wherever it runs (trust.ts).
  const trustOpts: TrustOptions = trustOptionsFor({ inContainer: IN_CONTAINER, env: process.env, trustLoopback: opts.trustLoopback });
  const bySlug = new Map<string, OpenWorkspace>();
  const aliasServers = new Map<string, http.Server>();
  /** The workspace reached without a slug on the hub's own port (standalone: the one it serves). */
  let fallback: OpenWorkspace | undefined;
  /** Open sockets and the workspace each was opened for: closing that workspace closes them. */
  const sockets = new Set<{ slug?: string; close: () => void }>();
  const version = await getPkgVersion();
  installExitHandlers();

  /** Which open workspace a request is for: its slug, else the port it came in on, else the default. */
  const pick = (target: Target, portDefault: OpenWorkspace | undefined): OpenWorkspace | undefined =>
    target.slug !== undefined ? bySlug.get(target.slug) : (portDefault ?? (sandboxOrigin() && bySlug.size === 1 ? [...bySlug.values()][0] : undefined));

  /**
   * Which workspace a request names (target.ts) — except that
   * `kraftwerk.localhost` names this kraftwerk itself, like the bare
   * address: the daemon's own page. A workspace whose slug is "kraftwerk"
   * keeps the name while it is open, and `/w/kraftwerk/` always means it.
   */
  const targetIn = (req: http.IncomingMessage): Target => {
    const target = targetOf(req, new URL(req.url ?? "/", "http://localhost"));
    const itself = target.slug === HUB_NAME && !bySlug.has(HUB_NAME) && !/^\/w\//.test(req.url ?? "");
    return itself ? { url: target.url } : target;
  };

  const handler = (portDefault: () => OpenWorkspace | undefined) => async (req: http.IncomingMessage, res: Res): Promise<void> => {
    try {
      if (!hostAllowed(req)) return json(res, { error: "unexpected Host header" }, 421);
      const target = targetIn(req);
      const open = pick(target, portDefault());
      if (target.slug !== undefined && !open) {
        // The machine's own routes answer under any name, so the web UI can start the workspace from where it is.
        const { pathname } = target.url;
        const machine = MACHINE_PATHS.test(pathname);
        // A browser opening the address gets the web UI — its own files load from there too — which says that the
        // workspace is not running and starts it (web/src/machine.tsx). The page is a 404: nothing is served here yet.
        const page = (req.method === "GET" || req.method === "HEAD") && !pathname.startsWith("/api/") && pathname !== "/vibeables" && !pathname.startsWith("/vibeables/");
        if (!machine && opts.daemon && page) return await serveStatic(req, res, opts.staticDir, pathname, { shellStatus: 404, kind: "not-running" });
        if (!machine) return json(res, { error: `no workspace "${target.slug}" here` }, 404);
      }
      const { url } = target;
      const prefix = prefixOf(req, target);
      // An app's files under a pass (preview.ts): the pass is what lets the request in — the sandboxed page sends no cookie.
      const isVibeable = url.pathname === "/vibeables" || url.pathname.startsWith("/vibeables/");
      if (isVibeable) {
        const pass = takeVibeablePass(open?.slug, url.pathname);
        url.pathname = pass.pathname;
        if (pass.valid && open) return await runInHub(hub, () => open.ws.run(() => serveVibeable(req, res, url)));
      }
      const cu = await cloudUsers(open, prefix);
      const gate = await withUser(req, await trustOf(req, url, trustOpts), cu);
      const { trust } = gate;
      // A member session (members.ts) reaches its one workspace and nothing else: not another, not the hub page.
      if (trust.kind === "member" && open?.slug !== trust.slug) {
        return json(res, { error: `a member session reaches only its workspace — /w/${trust.slug}/…` }, 403);
      }
      // Signing in (users: cloud): the way there and back is open; everything else waits for it.
      if (cu && url.pathname.startsWith("/auth/") && trust.kind === "local") {
        if (req.method === "POST" && !sameOrigin(req)) return json(res, { error: "cross-origin request refused" }, 403);
        if (await handleAuth(req, res, url, cu)) return;
      }
      if (gate.signin) {
        const signin = `${prefix}/auth/signin`;
        if (url.pathname.startsWith("/api/")) return json(res, { error: "sign in first", signin }, 401);
        // The UI's own files (hashed, no data) load on the sign-in redirect's way back; pages and app files wait.
        if (!url.pathname.startsWith("/assets/") && !/^\/[^/]+\.(ico|png|svg|webmanifest)$/.test(url.pathname)) {
          res.writeHead(302, { location: `${signin}?next=${encodeURIComponent(`${prefix}${url.pathname}${url.search}`)}`, "cache-control": "no-store" });
          return void res.end();
        }
      }
      const run = <T>(fn: () => T): T => runInHub(hub, () => (open ? open.ws.run(fn) : fn()));
      if (url.pathname.startsWith("/api/")) {
        const method = req.method ?? "GET";
        if (method !== "GET" && method !== "HEAD" && !sameOrigin(req)) return json(res, { error: "cross-origin request refused" }, 403);
        if (!open && !MACHINE_PATHS.test(url.pathname)) {
          return json(res, { error: "name a workspace: <slug>.localhost or /w/<slug>/", workspaces: [...bySlug.keys()] }, 404);
        }
        return await run(() => apiRouter.handle(req, res, url, trust));
      }
      // /vibeables/<slug>/… is an app's own files, served for the preview pane — workspace data, so not for unpaired callers.
      if (isVibeable) {
        if (trust.kind === "none") return json(res, { error: "pair this device first", pair: true }, 401);
        if (!open) return json(res, { error: "name a workspace: <slug>.localhost or /w/<slug>/" }, 404);
        // Whoever is let in goes on to the address with a pass, and only that address answers with the app's files.
        // For a caller let in by a cookie (a signed-in user, a device, a member) it is what lets the page's own
        // files load; for this machine's browser it is what keeps other sites out: a preview answers any origin
        // (preview.ts PREVIEW_HEADERS), and without the pass every site open in that browser could fetch
        // http://localhost:<port>/vibeables/<app>/… and read it. The redirect itself answers no other origin.
        // An app's script is the app's: it runs in the preview, a sandboxed page with an origin of its own, whose
        // requests are another site's to the browser. Asked for by a page of this origin — the inspector's — it
        // would run as the inspector: the page's policy lets it run what its own address serves (page-policy.ts).
        if (req.headers["sec-fetch-site"] === "same-origin" && loadedAsCode(req)) return json(res, { error: "an app's script runs in its preview, not in this page" }, 403);
        const app = url.pathname.split("/")[2];
        if (app && (req.method === "GET" || req.method === "HEAD")) {
          let slug: string | undefined;
          try {
            slug = safeVibeableSlug(decodeURIComponent(app));
          } catch {
            /* not an app's name: serveVibeable says so */
          }
          if (slug) {
            const rest = url.pathname.split("/").slice(3).join("/");
            res.writeHead(302, { location: `${prefix}/vibeables/${encodeURIComponent(slug)}/${vibeablePass(open.slug, slug)}/${rest}${url.search}`, "cache-control": "no-store" });
            return void res.end();
          }
        }
        return await run(() => serveVibeable(req, res, url));
      }
      // The daemon's doctor is this machine's: anyone else is sent to the way in. Its data is too (hub.doctor, hub.log: access local).
      if (!open && opts.daemon && url.pathname === "/doctor" && trust.kind !== "local") {
        res.writeHead(302, { location: "/", "cache-control": "no-store" });
        return void res.end();
      }
      // The web UI's shell, at every address — the daemon's own (/, /doctor) is its machine page — and public: an unpaired browser needs it to pair.
      await serveStatic(req, res, opts.staticDir, url.pathname, { kind: open ? "workspace" : "machine" });
    } catch (err) {
      json(res, { error: (err as Error).message }, 500);
    }
  };

  // WebSocket upgrades: the control plane's socket (/api/ws), and a vibeable's dev server (HMR).
  const upgrade = (portDefault: () => OpenWorkspace | undefined) => (req: http.IncomingMessage, socket: Duplex, head: Buffer): void => {
    if (!hostAllowed(req)) return void socket.destroy();
    (async () => {
      const target = targetIn(req);
      const open = pick(target, portDefault());
      if (target.slug !== undefined && !open) return void socket.end("HTTP/1.1 404 Not Found\r\nconnection: close\r\n\r\n");
      const { url } = target;
      // A dev server's HMR socket under a pass (preview.ts), opened by the sandboxed page: no cookie comes with it.
      if (url.pathname.startsWith("/vibeables/")) {
        const pass = takeVibeablePass(open?.slug, url.pathname);
        url.pathname = pass.pathname;
        if (pass.valid && open) {
          req.url = url.pathname + url.search;
          return runInHub(hub, () => open.ws.run(() => proxyUpgrade(req, socket, head)));
        }
      }
      const cu = await cloudUsers(open, prefixOf(req, target));
      const gate = await withUser(req, await trustOf(req, url, trustOpts, true), cu);
      const { trust } = gate;
      if (trust.kind === "none" || gate.signin) return void socket.end("HTTP/1.1 401 Unauthorized\r\nconnection: close\r\n\r\n");
      // A socket may name any workspace per message; a member session's scope is per request, so it gets none.
      if (trust.kind === "member") return void socket.end("HTTP/1.1 403 Forbidden\r\nconnection: close\r\n\r\n");
      if (url.pathname !== "/api/ws") {
        if (!open) return void socket.destroy();
        // Without a pass only our own pages get a dev server's socket: another site's page must not listen to it.
        if (!sameOrigin(req)) return void socket.end("HTTP/1.1 403 Forbidden\r\nconnection: close\r\n\r\n");
        // The dev server's HMR socket: what it sees is the path without the workspace prefix.
        req.url = url.pathname + url.search;
        return runInHub(hub, () => open.ws.run(() => proxyUpgrade(req, socket, head)));
      }
      // A socket is not covered by CORS: a page from another site could open one, so the Origin must be ours.
      if (!sameOrigin(req)) return void socket.end("HTTP/1.1 403 Forbidden\r\nconnection: close\r\n\r\n");
      const conn = acceptWebSocket(req, socket, head);
      if (!conn) return;
      // The connection's workspace is the one it was opened for; a message may name another (`ws`).
      // Looked up per message: a workspace closed meanwhile is not served, a reopened one is the new one.
      const own = open?.slug;
      const resolve = (slug?: string): Workspace | undefined => {
        // A person signed in to a workspace has a socket for that workspace: their sign-in is not one for the others.
        if (trust.kind === "local" && trust.user && slug !== undefined && slug !== own) return undefined;
        return bySlug.get(slug ?? own ?? "")?.ws;
      };
      const entry = { slug: own, close: () => conn.close(4404, "workspace closed") };
      sockets.add(entry);
      conn.onClose(() => sockets.delete(entry));
      // Re-checked per message and every few seconds (socket.ts): a person signed out (or removed in the cloud) loses the socket.
      // For the workspace a message names: one that wants a sign-in asks for it of a browser on any socket.
      const recheck = async (slug?: string): Promise<Trust> => {
        const at = slug === undefined || slug === own ? prefixOf(req, target) : "";
        const g = await withUser(req, await trustOf(req, url, trustOpts, true), await cloudUsers(bySlug.get(slug ?? own ?? ""), at));
        return g.signin ? { kind: "none" } : g.trust;
      };
      runInHub(hub, () => serveSocket(conn, resolve, version, trust, recheck, hub));
    })().catch(() => socket.destroy());
  };

  const server = http.createServer(handler(() => fallback));
  server.on("upgrade", upgrade(() => fallback));
  const port = await listen(server, opts.port);
  server.once("close", () => {
    for (const s of aliasServers.values()) s.close();
  });

  const hub: Hub = {
    server,
    port,
    daemon: !!opts.daemon,
    list: () => [...bySlug.values()],
    // One open or close at a time: two overlapping opens of a root (the daemon reopening while `kraftwerk ui`
    // asks, two clicks) must find each other, not make two copies of the workspace.
    open: (root, o = {}) => serial(() => openNow(root, o)),
    close: (root) => serial(() => closeNow(root)),
    async stop() {
      // Closing for good, not one by one: what was open stays noted for the next start.
      const notify = opts.onChange;
      opts.onChange = undefined;
      for (const o of [...bySlug.values()]) await hub.close(o.root);
      opts.onChange = notify;
      hubs.delete(hub);
      // The daemon's machine client (started by `kraftwerk daemon`) says goodbye with the hub it reports.
      if (opts.daemon) await stopMachineCloud(hub);
      // A connected browser tab (its socket, a keep-alive connection) must not hold the stop open.
      for (const s of [...sockets]) s.close();
      const closing = new Promise<void>((r) => server.close(() => r()));
      server.closeAllConnections();
      for (const s of aliasServers.values()) s.closeAllConnections();
      await closing;
    },
  };

  let lock: Promise<unknown> = Promise.resolve();
  function serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = lock.then(fn, fn);
    lock = run.catch(() => {});
    return run;
  }

  /** Tell the daemon what is open; a failure there is reported, the workspace stays as it is. */
  async function noteChange(): Promise<void> {
    try {
      await opts.onChange?.(hub);
    } catch (err) {
      log("warn", "daemon", `could not note the open workspaces: ${(err as Error).message}`);
    }
  }

  async function openNow(root: string, o: { outputDir?: string }): Promise<OpenWorkspace> {
    // A folder that is gone (or a kraftwerk.yml that does not parse) is refused, not served as an empty workspace.
    if (!(await isDir(path.resolve(root)))) throw new Error(`no such folder: ${root}`);
    const ws0 = await resolveWorkspace(root);
    const abs = ws0.root;
    const already = [...bySlug.values()].find((x) => x.root === abs);
    if (already) return already;
    const slug = workspaceSlug(ws0);
    const clash = bySlug.get(slug);
    if (clash) throw new Error(`slug "${slug}" is already served for ${clash.root} — set \`slug:\` in one of the two kraftwerk.yml files`);
    const ws = new Workspace({ outputDir: o.outputDir ?? ws0.outputDir, root: abs, slug, env: readWorkspaceDotenv(abs) });
    const name = ws0.config.name ?? path.basename(abs);
    const entry: OpenWorkspace = { slug, root: abs, name, ws, url: opts.daemon ? `http://${slug}.localhost:${port}` : `http://localhost:${port}` };
    // A daemon also listens on the workspace's own port, so its old address keeps working — when that port is free.
    const own = ws0.config.port;
    if (opts.daemon && own && own !== port) {
      const alias = http.createServer(handler(() => entry));
      alias.on("upgrade", upgrade(() => entry));
      try {
        entry.aliasPort = await listen(alias, own);
        aliasServers.set(abs, alias);
      } catch {
        alias.close();
      }
    }
    bySlug.set(slug, entry);
    if (!opts.daemon) fallback ??= entry;
    runInHub(hub, () =>
      ws.run(() => {
        startRoutineScheduler();
        startBoardWake();
        startRunLinks();
        startGitSync();
        // Best-effort, in the background: none of them may hold up (or, failing, break) the open.
        entry.registered = registerInstance(entry.aliasPort ?? port, abs, opts.daemon ? { hub: true, slug, url: entry.url } : {}).catch(() => {});
        void registerWorkspace(abs).catch(() => {});
      }),
    );
    await noteChange();
    return entry;
  }

  async function closeNow(root: string): Promise<boolean> {
    const abs = path.resolve(root);
    const entry = [...bySlug.values()].find((x) => x.root === abs);
    if (!entry) return false;
    bySlug.delete(entry.slug);
    if (fallback === entry) fallback = undefined;
    for (const s of [...sockets]) if (s.slug === entry.slug) s.close();
    const alias = aliasServers.get(abs);
    alias?.close();
    alias?.closeAllConnections();
    aliasServers.delete(abs);
    await runInHub(hub, () =>
      entry.ws.run(async () => {
        stopRoutineScheduler();
        stopBoardWake();
        stopRunLinks();
        stopGitSync();
        closeWatches();
        disposeWorkspaceBackends();
        disposeWorkspaceDevs();
        disposeWorkspaceTerminals();
      }),
    );
    await entry.registered;
    unregisterInstance(abs);
    markWorkspaceStopped(abs);
    entry.ws.close();
    await noteChange();
    return true;
  }
  hubs.add(hub);
  return hub;
}

/**
 * A standalone server for one workspace (`kraftwerk ui`, tests): a hub
 * serving it as its default, reached with or without its slug. Resolves
 * once it listens.
 */
export async function startInspector(opts: InspectorOptions): Promise<http.Server> {
  const hub = await startHub({ port: opts.port, staticDir: opts.staticDir, trustLoopback: opts.trustLoopback });
  const open = await hub.open(opts.root ?? path.dirname(path.resolve(opts.outputDir)), { outputDir: opts.outputDir });
  // Code that runs outside any request (the CLI side of this process) still finds its workspace.
  setDefaultWorkspace(open.ws);
  hub.server.once("close", () => void hub.stop());
  return hub.server;
}
