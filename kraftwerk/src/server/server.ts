import { logoSvg } from "../core/logo.js";
import { promises as fs } from "node:fs";
import { log } from "../core/log.js";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setDefaultWorkspace, Workspace } from "../core/workspace.js";
import { stopMachineCloud } from "./cloud.js";
import { disposeAllBackends, disposeWorkspaceBackends } from "../core/chat/sessions.js";
import type { AgentSummary } from "../core/agents.js";
import type { ChannelSummary } from "../core/channels.js";
import { discoverWorkspaces, listWorkspaceRecords, markWorkspaceStopped, recordSlug, registerInstance, registerWorkspace, tildify, unregisterInstance } from "../core/instances.js";
import { existsSync } from "node:fs";
import type { ProjectHit } from "../core/projects.js";
import { startGitSync, stopGitSync } from "../core/git.js";
import { disposeAllDevs, disposeWorkspaceDevs, safeVibeableSlug } from "../core/vibeables.js";
import { proxyUpgrade, serveVibeable, takeVibeablePass, vibeablePass } from "./preview.js";
import { startRoutineScheduler, stopRoutineScheduler } from "../core/routines.js";
import { startBoardWake, stopBoardWake } from "../core/board-wake.js";
import { readWorkspaceDotenv } from "../core/env.js";
import { closeWatches } from "./live.js";
import { hubActivity } from "./hub-activity.js";
import { hubDoctor } from "./hub-doctor.js";
import { MACHINE_PATHS, runInHub } from "./hub-context.js";
import { apiRouter } from "./api/index.js";
import { serveSocket } from "./api/socket.js";
import { acceptWebSocket } from "./ws.js";
import { json } from "./api/router.js";
import { MIME } from "./api/mime.js";
import { getPkgVersion, RESTART_EXIT_CODE } from "./version.js";
import { trustOf, type Trust, type TrustOptions } from "./trust.js";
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

import { IN_CONTAINER, INSPECTOR_HOST, LOOPBACK_BIND, LOOPBACK_NAMES } from "./bind.js";

/**
 * Whether the Host header names this server. A loopback bind alone does not
 * keep other sites out: a page on evil.example can re-point that name at
 * 127.0.0.1 after it loaded (DNS rebinding) and then talk to us as if it
 * were same-origin — every check that compares Origin to Host passes,
 * because both say evil.example. So while bound to loopback, only loopback
 * names are served. Bound elsewhere (a container behind a proxy) the name
 * is whatever the proxy forwards, and the proxy is the boundary.
 *
 * A reverse proxy on the same machine talks to the loopback bind with the
 * browser's Host, which is not a loopback name. It says so in
 * X-Forwarded-Host, and that header cannot come from a rebinding page: a
 * browser only sends it after a CORS preflight, which this server never
 * answers, and a form post cannot set headers at all.
 */
function hostAllowed(req: http.IncomingMessage): boolean {
  if (!LOOPBACK_BIND) return true;
  if (forwardedHost(req)) return true;
  const host = req.headers.host;
  if (!host) return true;
  const name = hostnameOf(host);
  return LOOPBACK_NAMES.has(name) || name.endsWith(".localhost");
}

/** First X-Forwarded-Host value, or undefined when no proxy set one. */
function forwardedHost(req: http.IncomingMessage): string | undefined {
  const forwarded = req.headers["x-forwarded-host"];
  return (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(",")[0].trim() || undefined;
}

/** "localhost:1981" → "localhost", "[::1]:1981" → "[::1]"; "" when unparsable. */
function hostnameOf(host: string): string {
  try {
    return new URL(`http://${host}`).hostname;
  } catch {
    return "";
  }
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

async function serveStatic(res: Res, staticDir: string, pathname: string): Promise<void> {
  // SPA: unknown paths fall back to index.html (routing is client-side).
  const rel = pathname === "/" ? "index.html" : pathname.slice(1);
  let abs = path.resolve(staticDir, rel);
  if (!abs.startsWith(path.resolve(staticDir) + path.sep) && abs !== path.resolve(staticDir)) {
    return json(res, { error: "not found" }, 404);
  }
  let buf = await fs.readFile(abs).catch(() => null);
  if (buf === null) {
    abs = path.join(staticDir, "index.html");
    buf = await fs.readFile(abs).catch(() => null);
  }
  if (buf === null) return json(res, { error: "inspector assets missing" }, 500);
  const ext = path.extname(abs).toLowerCase();
  res.writeHead(200, {
    "content-type": MIME[ext] ?? "application/octet-stream",
    // Vite emits content-hashed asset names; index.html must stay fresh.
    "cache-control": abs.endsWith("index.html") ? "no-store" : "public, max-age=31536000, immutable",
  });
  res.end(buf);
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

/** Other peers count as this machine inside a container (the port mapping is the boundary) or when asked to — the behaviour before devices. */
const TRUST_NETWORK = IN_CONTAINER || process.env.KRAFTWERK_UI_TRUST_NETWORK === "1";
/** Every request pairs, this machine's too — behind a local reverse proxy that does not send X-Forwarded-* headers. */
const REQUIRE_PAIRING = process.env.KRAFTWERK_UI_REQUIRE_PAIRING === "1";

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
 * (`--lan`, IPv4 only), the same port on ::1 feeds the same server: macOS resolves localhost and <slug>.localhost to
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

/** Stable 0–359 hue for a workspace root: the same colour the web UI gives it (web/src/shared.tsx workspaceHue). */
function hubHue(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return (h >>> 0) % 360;
}

/** The hub page's look: the ⌘K palette's panels (web/src/search.tsx) on the web UI's grounds and accent (web/src/tokens.css), light or dark with the system. */
const HUB_STYLE =
  `:root{color-scheme:light dark;--bg:#f6f5f2;--s1:#fff;--s2:#f1efea;--line:#e3e0d9;--text:#1d1c1a;--text2:#64615a;--accent:#5b3fd6;--on-accent:#fff;--bad:#b3261e;--ask:#9a5b00;--live:#2457c5;--line2:#b5b1a8;--pop:0 12px 32px rgb(0 0 0/.08)}` +
  `@media(prefers-color-scheme:dark){:root{--bg:#151514;--s1:#1e1e1c;--s2:#272725;--line:#33322f;--text:#ecebe7;--text2:#a3a099;--accent:#a996ff;--on-accent:#151514;--bad:#f2867e;--ask:#e5ac52;--live:#86a8f5;--line2:#5a5851;--pop:0 12px 32px rgb(0 0 0/.35)}}` +
  `*{box-sizing:border-box}[hidden]{display:none!important}body{margin:0;background:var(--bg);color:var(--text);font:14px/1.45 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased}` +
  `main{--top:clamp(20px,5vh,56px);max-width:1112px;margin:0 auto;padding:var(--top) 16px 24px}main.narrow{max-width:652px;--top:clamp(28px,10vh,120px)}` +
  `h1{margin:0 0 18px;text-align:center;font-size:22px;font-weight:650;letter-spacing:-.02em}main.narrow h1{margin-bottom:4px;font-size:26px}` +
  `.sub{margin:4px 0 22px;text-align:center;color:var(--text2)}main{position:relative}.tools{position:absolute;top:calc(var(--top) + 6px);right:20px;font-size:12px}.tools{display:flex;gap:14px;align-items:baseline}.tools a,.tools button{font:inherit;color:var(--text2);background:none;border:0;padding:0;cursor:pointer;text-decoration:underline}.tools a:hover,.tools button:hover{color:var(--text)}` +
  `form.create{display:grid;gap:10px;margin:14px 0 0;padding-bottom:14px}form.create .head{margin-bottom:4px}form.create label{display:grid;grid-template-columns:70px minmax(0,1fr);align-items:center;gap:10px;padding:0 16px;font-size:12px;color:var(--text2)}` +
  `form.create input{height:36px;padding:0 12px;font-size:14px;border-radius:10px;background:var(--bg)}form.create .hint{margin:0;padding:0 16px 0 96px;font-size:12px;color:var(--text2)}` +
  `.row2{display:flex;align-items:center;justify-content:flex-end;gap:8px;padding:0 16px}.row2 .do{width:auto;height:30px;padding:0 14px;font-size:12.5px}.row2 .do:not(.yes){background:none;color:var(--text2);border:1px solid var(--line)}#cerr{margin:0 auto 0 80px;text-align:left;color:var(--bad);font-size:12px}` +
  `code,kbd{font:11px ui-monospace,SFMono-Regular,Menlo,monospace}code{color:var(--text2);font-size:12px}` +
  `kbd{flex:none;padding:1px 6px;border:1px solid var(--line);border-radius:6px;background:var(--s2);color:var(--text2)}` +
  `.panel{display:flex;flex-direction:column;overflow:hidden;background:var(--s1);border:1px solid var(--line);border-radius:18px;box-shadow:var(--pop)}` +
  `.bar{display:flex;align-items:center;gap:10px;padding:14px 16px;color:var(--text2)}.bar svg{flex:none}` +
  `.bar input{flex:1;min-width:0;border:0;padding:0;background:none;font:inherit;font-size:16px;color:var(--text);outline:0}.bar input::placeholder{color:var(--text2)}` +
  `.bar input::-webkit-search-cancel-button{display:none}.top{position:sticky;top:8px;z-index:2}.top:focus-within{border-color:var(--accent)}` +
  `.stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:14px 0}@media(max-width:640px){.stats{grid-template-columns:repeat(2,minmax(0,1fr))}}` +
  `.stat{display:block;padding:12px 16px;text-align:left;font:inherit;color:inherit;background:var(--s1);border:1px solid var(--line);border-radius:14px;cursor:pointer}` +
  `.stat:hover:enabled{background:var(--s2)}.stat:disabled{cursor:default}.stat:disabled b{color:var(--text2);opacity:.6}.stat[aria-pressed=true]{border-color:var(--accent);box-shadow:inset 0 0 0 1px var(--accent)}.stat:focus-visible{outline:2px solid var(--accent);outline-offset:2px}` +
  `.stat b{display:block;font-size:26px;font-weight:650;line-height:1.15;font-variant-numeric:tabular-nums}.stat span{font-size:12px;color:var(--text2)}` +
  `.stat.working b{color:var(--live)}.stat.waiting b{color:var(--ask)}.stat.failed b{color:var(--bad)}` +
  `.cols{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.15fr);gap:14px;align-items:start}.cols.searching{grid-template-columns:minmax(0,1fr)}.cols.searching .side{display:none}.side{display:grid;gap:14px;min-width:0}` +
  `@media(min-width:901px){.cols:not(.searching)>.panel{position:sticky;top:74px}}` +
  `@media(max-width:900px){.cols{grid-template-columns:minmax(0,1fr)}}` +
  `.head{display:flex;align-items:center;gap:8px;padding:12px 16px;border-bottom:1px solid var(--line);font-size:11px;font-weight:600;letter-spacing:.4px;text-transform:uppercase;color:var(--text2)}` +
  `.live{margin-left:auto;font-weight:400;letter-spacing:0;text-transform:none}` +
  `#list,#act,#wait{list-style:none;margin:0;padding:6px}` +
  `@media(min-width:901px){.cols:not(.searching) #list{max-height:max(220px,calc(100dvh - 176px));overflow-y:auto;overscroll-behavior:contain}}` +
  `.side .row{scroll-margin:84px 0 12px;cursor:default}.side .row.cur{background:var(--s2)}.row[aria-selected=true],.side .row{scroll-margin-top:84px}` +
  `.go{flex:1;min-width:0;display:flex;align-items:center;gap:10px;color:inherit;text-decoration:none;cursor:pointer;border-radius:8px}.go:focus-visible{outline:2px solid var(--accent);outline-offset:2px}` +
  `.need{border-color:color-mix(in srgb,var(--ask) 40%,var(--line))}.need .head{color:var(--ask)}.need .row{flex-wrap:wrap}.need .name{white-space:normal;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2}` +
  `@media(max-width:640px){.need .go{flex-basis:100%}.need .go+.tag{margin-left:34px}.need .when{margin-right:auto}.foot .wide{display:none}}` +
  `.row.away{opacity:.6}.acts{flex-basis:100%;display:flex;flex-wrap:wrap;gap:6px;padding-left:34px}` +
  `.do{flex:none;height:24px;padding:0 10px;font:inherit;font-size:11.5px;font-weight:600;color:var(--text2);background:none;border:1px solid var(--line);border-radius:999px;cursor:pointer}` +
  `.do:hover{color:var(--text);border-color:var(--line2)}.do.yes{color:var(--on-accent);background:var(--accent);border-color:var(--accent)}.do.x{width:24px;padding:0}.do:focus-visible{outline:2px solid var(--accent);outline-offset:1px}` +
  `.res{font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.side .name{font-weight:450}.row.new .name{font-weight:650}` +
  `.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}` +
  `.mini{font:inherit;font-weight:400;letter-spacing:0;text-transform:none;color:var(--text2);background:none;border:0;padding:0;cursor:pointer;text-decoration:underline}.mini:hover{color:var(--text)}` +
  `.chip{justify-self:start;height:28px;padding:0 12px;font:inherit;font-size:12px;font-weight:600;color:var(--accent);background:color-mix(in srgb,var(--accent) 12%,transparent);border:0;border-radius:999px;cursor:pointer}` +
  `.pin{flex:none;width:22px;height:22px;display:grid;place-items:center;border-radius:50%;font-size:12px;color:var(--text2);visibility:hidden;cursor:pointer}.pin:hover{background:var(--line);color:var(--text)}` +
  `.row:hover .pin,.row[aria-selected=true] .pin,.row.scoped .pin{visibility:visible}.row.scoped{box-shadow:inset 2px 0 0 var(--accent)}.row.scoped .pin{color:var(--accent)}` +
  `.group{display:flex;align-items:center;gap:6px;padding:12px 10px 4px;font-size:11px;font-weight:600;letter-spacing:.4px;text-transform:uppercase;color:var(--text2)}.group:first-child{padding-top:6px}` +
  `.group b{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}` +
  `.row{display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:12px;color:inherit;text-decoration:none;cursor:pointer}.row[aria-selected=true]{background:var(--s2)}` +
  `.mark{flex:none;width:24px;text-align:center;font-size:18px;line-height:1}.mark.hash{color:var(--text2);font-weight:600}` +
  `.tile{flex:none;display:grid;place-items:center;width:24px;height:24px;border-radius:50%;background:var(--c);color:#fff;font-weight:650;font-size:12px;line-height:1}` +
  `.txt{flex:1;min-width:0;display:flex;flex-direction:column}.name{font-size:13.5px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}` +
  `.desc{font-size:12px;color:var(--text2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}` +
  `.tag{flex:none;padding:1px 6px;border:1px solid var(--line);border-radius:999px;font-size:10px;font-weight:600;letter-spacing:.4px;text-transform:uppercase;color:var(--text2)}` +
  `.tag.ask{color:var(--ask);border-color:currentColor}.tag.live{color:var(--live);border-color:currentColor}.tag.bad{color:var(--bad);border-color:currentColor}` +
  `.n{flex:none;padding:1px 8px;border-radius:999px;font-size:11px;font-weight:600;font-variant-numeric:tabular-nums}` +
  `.n.live{color:var(--live);background:color-mix(in srgb,var(--live) 14%,transparent)}.n.ask{color:var(--ask);background:color-mix(in srgb,var(--ask) 16%,transparent)}.n.bad{color:var(--bad);background:color-mix(in srgb,var(--bad) 13%,transparent)}.n.old{color:var(--text2);background:var(--s2)}.n[role=button]{cursor:pointer}.n[role=button]:hover{filter:brightness(1.15)}` +
  `.fold{display:block;width:100%;padding:8px 10px 8px 44px;text-align:left;font:inherit;font-size:12px;color:var(--text2);background:none;border:0;border-radius:12px;cursor:pointer}.fold:hover{background:var(--s2)}` +
  `.dot{flex:none;width:24px;display:grid;place-items:center}.dot i{width:9px;height:9px;border-radius:50%;border:1.5px solid var(--line2)}` +
  `.dot.new i{border:0;background:var(--accent)}.dot.working i{border:0;background:var(--live);animation:pulse 1.4s ease-in-out infinite}.dot.waiting i{border:0;background:var(--ask)}.dot.failed i{border:0;background:var(--bad)}` +
  `@keyframes pulse{50%{opacity:.35}}@media(prefers-reduced-motion:reduce){.dot.working i{animation:none}}` +
  `.when{flex:none;min-width:26px;text-align:right;font-size:11px;color:var(--text2);font-variant-numeric:tabular-nums}` +
  `.empty{padding:28px 16px;text-align:center;color:var(--text2)}` +
  `.foot{display:flex;align-items:center;gap:14px;padding:8px 14px;border-top:1px solid var(--line);font-size:11px;color:var(--text2)}.foot span{display:inline-flex;align-items:center;gap:4px}` +
  `#status{margin-left:auto;max-width:60%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}#status.bad{color:var(--bad)}` +
  `form{display:grid;gap:10px;margin-top:8px}form input,form button{width:100%;height:48px;padding:0 16px;font:inherit;font-size:16px;color:inherit;background:var(--s1);border:1px solid var(--line);border-radius:14px;outline:0}` +
  `form input:focus{border-color:var(--accent)}input[name=code]{letter-spacing:.2em;text-transform:uppercase}` +
  `form button{background:var(--accent);color:var(--on-accent);border:0;font-weight:600;cursor:pointer}#err{margin:0;color:var(--bad);text-align:center}`;

/**
 * The hub page: a search over a small dashboard.
 *
 * - The search, after the ⌘K palette (web/src/search.tsx): the workspaces
 *   and each one's agents, projects and channels. A query is matched as the
 *   palette does — every word has to be in the hit's name, slug,
 *   description, kind or workspace name — and the hits come in workspace
 *   groups, ranked by where the first word lands; while one is typed the
 *   dashboard steps aside. Arrows move (and wrap), Enter opens, Escape
 *   clears; a hit of a stopped workspace starts it first (/api/hub/open).
 * - The counters: chats at work, what waits for someone (this week's; the
 *   older ones are named beside it), what failed, the open workspaces. One
 *   clicked (alt+1…3) narrows the lists below to it; the workspaces counter
 *   shows everything again.
 * - The workspaces, each with what goes on in it: at work first, then what
 *   needs someone, then the most recent; the stopped ones folded into a
 *   line. A badge, the arrow on a row or → narrows the right column to that
 *   workspace.
 * - Needs you: everything that waits or failed, whatever its age — what
 *   holds an agent up (an approval, a question) first, what is older than a
 *   week behind a fold, the same thing again as one row with a count. It is
 *   dealt with here: an approval is answered with the agent's own choices
 *   (chats.permission), a failure is put away (notifications.read) or
 *   handed to a chat (notifications.diagnose). What only reflects a state
 *   (a task in review, a routine without a runner) is put away in this
 *   browser, until it changes.
 * - The feed: the chats, newest first, each with the line its agent ended
 *   on. Chats of one name (a routine's runs) are one row with a count. A
 *   filled dot is a chat that moved since this browser last looked and was
 *   not opened from here yet.
 *
 * Tab changes the column the arrows move in. Everything opens in a new tab,
 * so the page stays open as the place to come back to; it reads the activity
 * again every few seconds (hub.activity). The page scrolls as one: the search
 * and the workspaces stay in view, the right column runs on.
 */
/**
 * The left sidebar of the daemon's own pages (the way in and the doctor), on
 * this machine's own browser: the brand, "new workspace", Home, and the
 * doctor's sections. On the doctor the section links switch in place (its
 * script reads #tabs); below 860px it lies flat as a strip on top.
 */
const NAV_STYLE =
  `.shell{display:flex;min-height:100dvh}.shell main{flex:1 1 0;min-width:0;max-width:1280px;margin:0 auto;--top:20px;padding:20px 28px 32px}` +
  `.nav{position:sticky;top:0;flex:none;display:flex;flex-direction:column;gap:2px;width:236px;height:100dvh;padding:16px 12px 14px;overflow-y:auto;background:var(--s1);border-right:1px solid var(--line)}` +
  `.nav .brand{display:flex;align-items:center;gap:9px;padding:2px 10px 16px;font-size:17px;font-weight:650;letter-spacing:-.02em;color:var(--text);text-decoration:none}` +
  // The logo (core/logo.ts): the K in dots, as in a workspace's top bar. While something works in any workspace, light sweeps across it.
  `.nav .brand .klogo{flex:none;display:block}.nav .brand.live .klogo .on{animation:ksweep 1.8s ease-in-out infinite;animation-delay:calc(var(--d)*-1.8s)}` +
  `@keyframes ksweep{0%,100%{opacity:1}50%{opacity:.35}}@media(prefers-reduced-motion:reduce){.nav .brand.live .klogo .on{animation:none}}` +
  `.nav .item{display:flex;align-items:center;gap:10px;height:34px;padding:0 10px;border-radius:8px;font-size:13.5px;font-weight:550;color:var(--text2);text-decoration:none;white-space:nowrap}` +
  `.nav .item svg{flex:none;opacity:.85}.nav .item:hover{color:var(--text);background:var(--s2)}.nav .item[aria-current=page]{color:var(--text);background:var(--s2)}.nav .item[aria-current=page] svg{color:var(--accent);opacity:1}.nav .item:focus-visible,.newbtn:focus-visible{outline:2px solid var(--accent);outline-offset:1px}` +
  `.nav .lab{margin:18px 10px 6px;font-size:11px;font-weight:600;letter-spacing:.4px;text-transform:uppercase;color:var(--text2)}.nav .grp{display:flex;flex-direction:column;gap:2px}` +
  `.nav .n{margin-left:auto;padding:0 7px;border-radius:999px;font-size:11px;font-weight:600;font-variant-numeric:tabular-nums;color:var(--text2);background:var(--bg)}.nav .n:empty{display:none}.nav .n.fail{color:var(--bad);background:color-mix(in srgb,var(--bad) 13%,transparent)}.nav .n.warn{color:var(--ask);background:color-mix(in srgb,var(--ask) 16%,transparent)}` +
  `.newbtn{display:flex;align-items:center;justify-content:center;gap:7px;height:34px;margin:0 0 14px;font:inherit;font-size:13px;font-weight:600;color:var(--on-accent);background:var(--accent);border:0;border-radius:9px;cursor:pointer;text-decoration:none}.newbtn:hover{filter:brightness(1.08)}` +
  `.nav .grow{flex:1}.nav .foot{display:block;padding:10px 10px 0;border-top:1px solid var(--line);font-size:11.5px;color:var(--text2)}` +
  `@media(max-width:860px){.shell{display:block}.shell main{padding:14px 12px 28px}.nav{position:static;flex-direction:row;align-items:center;gap:4px;width:auto;height:auto;padding:8px 10px;border-right:0;border-bottom:1px solid var(--line);overflow-x:auto}` +
  `.nav .lab,.nav .foot,.nav .grow{display:none}.nav .brand{padding:0 8px 0 2px}.nav .brand span{display:none}.nav .grp{flex-direction:row;gap:4px}.nav .item{flex:none}.newbtn{flex:none;order:9;margin:0 0 0 6px;padding:0 12px}}`;

/**
 * The way in's main column, "Everything": recent work of every running
 * workspace in one flat list by day — a tinted icon for its kind, the title,
 * whose it is, the workspace and when — under a kind switch, a workspace
 * select and a filter. The workspaces themselves are the narrow column
 * beside it.
 */
const EVERY_STYLE =
  `.cols{grid-template-columns:minmax(0,1fr) 320px}.cols>.panel{order:2}@media(max-width:1000px){.cols{grid-template-columns:minmax(0,1fr)}.cols>.panel{order:0;position:static}}` +
  `.cols:not(.searching)>.panel .foot .wide{display:none}` +
  `.every{min-width:0}.ehead{display:flex;align-items:baseline;gap:12px;padding:6px 8px 0}.ehead h2{margin:0;font-size:17px;font-weight:600;letter-spacing:-.01em}.ehead p{margin:0;font-size:13px;color:var(--text2)}.ehead .live{font-size:12px;color:var(--text2)}.ehead .mini{font-size:12px}.ehead .live+.mini{margin-left:0}` +
  `.etools{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:12px 0 2px;padding:0 8px}` +
  `.kinds{display:inline-flex;padding:2px;background:var(--s2);border-radius:9px}.kinds button{height:28px;padding:0 12px;font:inherit;font-size:12.5px;font-weight:550;color:var(--text2);background:none;border:0;border-radius:7px;cursor:pointer}` +
  `.kinds button:hover{color:var(--text)}.kinds button[aria-pressed=true]{color:var(--text);background:var(--s1);box-shadow:0 1px 2px rgb(0 0 0/.14)}.kinds button:focus-visible{outline:2px solid var(--accent);outline-offset:1px}` +
  `#fws{width:auto;height:32px;max-width:220px;padding:0 8px;font:inherit;font-size:12.5px;color:var(--text);background:var(--s1);border:1px solid var(--line);border-radius:9px}` +
  `.efind{margin-left:auto;display:flex;align-items:center;gap:6px;width:220px;height:32px;padding:0 10px;color:var(--text2);background:var(--s1);border:1px solid var(--line);border-radius:9px;cursor:text}.efind:focus-within{border-color:var(--accent)}` +
  `.efind input{flex:1;min-width:0;width:auto;height:auto;padding:0;border:0;border-radius:0;outline:0;background:none;font:inherit;font-size:13px;color:var(--text)}` +
  `#act{padding:0}#act .day{padding:18px 8px 4px;font-size:11px;font-weight:600;letter-spacing:.5px;text-transform:uppercase;color:var(--text2)}` +
  `.erow{gap:14px;padding:9px 8px}.erow .go{gap:14px}.erow .name{font-size:14px;line-height:19px}.erow .desc{font-size:12.5px;line-height:17px}` +
  `.kind{--t:#7c7ff5;flex:none;display:grid;place-items:center;width:36px;height:36px;border-radius:9px;color:var(--t);background:color-mix(in srgb,var(--t) 16%,transparent)}.erow.run .kind{--t:#14a394}.erow.project .kind{--t:#ea6a1f}.erow.failed .kind{--t:var(--bad)}` +
  `.emark{flex:none;padding:2px 9px;border-radius:999px;font-size:11px;font-weight:600;color:var(--live);background:color-mix(in srgb,var(--live) 15%,transparent)}.emark.bad{color:var(--bad);background:color-mix(in srgb,var(--bad) 13%,transparent)}.emark.n{color:var(--text2);background:var(--s2)}` +
  `.ews{flex:none;display:flex;align-items:center;gap:7px;width:190px;padding:3px 4px;border-radius:8px;font-size:12.5px;font-weight:500}.ews[role=button]{cursor:pointer}.ews[role=button]:hover{background:var(--line)}` +
  `.ews .mark{width:20px;font-size:14px}.ews .tile{width:20px;height:20px;border-radius:6px;font-size:10.5px}.ewn{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}` +
  `.eat{flex:none;width:108px;text-align:right;font-size:12.5px;color:var(--text2);white-space:nowrap}` +
  `@media(max-width:1280px){.ews{width:auto}.ewn{display:none}}@media(max-width:640px){.efind{width:100%;margin-left:0}.eat{width:auto}}`;

const navIcon = (d: string) => `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const NAV_SECTIONS: [tab: string, label: string, icon: string, badge: string][] = [
  ["overview", "Health", `<path d="M3 12h4l3-8 4 16 3-8h4"/>`, "n-look"],
  ["workspaces", "Workspaces", `<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>`, "n-ws"],
  ["daemon", "Daemon", `<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>`, ""],
  ["log", "Log", `<path d="M5 4h14v16H5zM9 9h6M9 13h6M9 17h3"/>`, ""],
];
function hubNav(at: "home" | "doctor", version: string): string {
  const plus = navIcon(`<path d="M12 5v14M5 12h14"/>`);
  return (
    `<aside class="nav" aria-label="Kraftwerk AI"><a class="brand" href="/" title="Kraftwerk AI">${logoSvg(28)}<span>Kraftwerk AI</span></a>` +
    (at === "home"
      ? `<button type="button" class="newbtn" id="newws" aria-expanded="false" aria-controls="create">${plus}New workspace</button>`
      : `<a class="newbtn" href="/#new">${plus}New workspace</a>`) +
    `<a class="item" href="/"${at === "home" ? ' aria-current="page"' : ""}>${navIcon(`<path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>`)}Home</a>` +
    `<div class="lab">This machine</div><div class="grp" id="tabs">` +
    NAV_SECTIONS.map(([tab, label, icon, badge]) => `<a class="item" data-tab="${tab}" href="/doctor${tab === "overview" ? "" : `#${tab}`}">${navIcon(icon)}${label}${badge && at === "doctor" ? `<span class="n" id="${badge}"></span>` : ""}</a>`).join("") +
    `</div><span class="grow"></span><span class="foot">kraftwerk ${version}</span></aside>`
  );
}

const HUB_SCRIPT = String.raw`(() => {
const D = JSON.parse(document.getElementById("data").textContent);
let A = JSON.parse(document.getElementById("activity").textContent);
const $ = (id) => document.getElementById(id);
const q = $("q"), list = $("list"), act = $("act"), wait = $("wait"), need = $("need"), nlive = $("nlive"), side = $("side"), chip = $("scope");
const status = $("status"), cols = $("cols"), stats = $("stats"), lhead = $("lhead"), fhead = $("fhead"), live = $("live"), seenAll = $("seen");
const kinds = $("kinds"), fws = $("fws"), ff = $("ff");
const MAX = 40, FEED = 100, WEEK = 7 * 864e5, MARK = { active: "📁", paused: "⏸️", done: "✅", archived: "🗄️" }, enc = encodeURIComponent;
const LABEL = { working: "working now", waiting: "waiting for you", failed: "failed" };
const KIND = { approval: "approval", question: "question", review: "review", runner: "no runner", failed: "failed", chat: "waits" };
const where = Object.fromEntries(D.filter((w) => w.slug).map((w) => [w.slug, w]));
const hits = [];
D.forEach((ws, i) => {
  hits.push({ ws, i, kind: "workspace", name: ws.name, sub: [ws.slug, ws.folder].filter(Boolean).join(" · "), own: [ws.slug || "", ws.folder || "", "workspace"], path: "" });
  for (const a of ws.agents) hits.push({ ws, i, kind: "agent", name: a.name, sub: a.description, mark: a.emoji, own: [a.slug, a.description || "", a.group || "", "agent"], path: "#/agents/" + enc(a.slug) });
  for (const p of ws.projects) hits.push({ ws, i, kind: "project", name: p.title, sub: p.goal || (p.status !== "active" ? p.status : ""), mark: MARK[p.status] || "📁", own: [p.slug, p.goal || "", p.status, "project"], path: "#/projects/" + enc(p.slug) });
  for (const c of ws.channels) hits.push({ ws, i, kind: "channel", name: c.name, sub: c.purpose, mark: "#", own: [c.slug, c.purpose || "", "channel"], path: "#/channels/" + enc(c.slug) });
});
// What this browser remembers: since when it looks (base), which feed rows were opened at which state (seen), what was put away (hidden: its "since", so it is back when it moves).
const STORE = "kraftwerk.hub";
let mem = { base: new Date().toISOString(), seen: {}, hidden: {} };
try { const m = JSON.parse(localStorage.getItem(STORE) || "null"); if (m && typeof m.base === "string") mem = { base: m.base, seen: m.seen || {}, hidden: m.hidden || {} }; } catch {}
const keep = () => { try { localStorage.setItem(STORE, JSON.stringify(mem)); } catch {} };
keep();
// shown: the rows of the left list; col: the column the arrows move in; only: the counter that narrows the lists; scope: the workspace the right column is narrowed to;
// needs/items/per: what waits or failed, the feed and each workspace's numbers, from A; put: how many are put away.
let kindF = "all", shown = [], sel = 0, fsel = 0, col = "list", starting = false, only = null, scope = null, unfolded = false, older = false, away = false, needs = [], items = [], per = {}, put = 0;
const say = (text, bad) => { status.textContent = text; status.className = bad ? "bad" : ""; };
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const ago = (iso) => { const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000); return s < 60 ? "now" : s < 3600 ? Math.floor(s / 60) + "m" : s < 86400 ? Math.floor(s / 3600) + "h" : Math.floor(s / 86400) + "d"; };
const numbers = (ws) => per[ws.slug] || { working: 0, waiting: 0, old: 0, failed: 0 };
const searching = () => q.value.trim() !== "";

// From what the server said: what needs someone (one entry per thing that waits or failed — the same thing again is counted, not listed again)
// and the feed (one entry per chat — a routine's runs, or the same question asked again, are one row with a count).
const digest = () => {
  needs = [];
  items = [];
  per = {};
  put = 0;
  const of = (slug) => (per[slug] ||= { working: 0, waiting: 0, old: 0, failed: 0, at: A.workspaces[slug]?.lastActive });
  const seen = new Map(), there = new Set();
  // Put away and unchanged since: not shown, unless the put-away ones are asked for.
  const hiddenNow = (k, since) => { there.add(k); const h = mem.hidden[k] === since; if (h) put++; return h; };
  for (const w of A.waiting) {
    if (!where[w.ws]) continue;
    const k = w.ws + "|" + w.id, hid = hiddenNow(k, w.since);
    if (hid && !away) continue;
    const key = [w.ws, w.kind, w.owner || "", w.title, hid].join("|"), again = seen.get(key);
    if (again) {
      again.n++;
      again.members.push({ k, since: w.since });
      if (w.notificationId) again.notes.push(w.notificationId);
      if (w.since > again.at) { again.at = w.since; again.path = w.path; }
      continue;
    }
    const cls = w.kind === "failed" ? "failed" : "waiting";
    // "Ada · Daily report" under "Basecamp · Ada" says Ada twice.
    const title = w.owner && w.title.startsWith(w.owner + " · ") ? w.title.slice(w.owner.length + 3) : w.title;
    const it = { ws: w.ws, id: w.id, cls, kind: w.kind, title, owner: w.owner, path: w.path, at: w.since, n: 1, first: w.kind === "approval" || w.kind === "question", hid,
      members: [{ k, since: w.since }], notes: w.notificationId ? [w.notificationId] : [], diagnose: !!w.diagnose, chatId: w.chatId, options: w.options };
    seen.set(key, it);
    needs.push(it);
  }
  const runs = new Map();
  for (const c of A.chats) {
    if (!where[c.ws]) continue;
    if (c.state === "working") of(c.ws).working++;
    if (c.state === "waiting") {
      // A chat that waits is already there as what it waits for.
      if (A.waiting.some((w) => w.ws === c.ws && w.path.split("?")[0] === c.path)) continue;
      const k = c.ws + "|chat:" + c.id, hid = hiddenNow(k, c.updatedAt);
      if (!hid || away) needs.push({ ws: c.ws, cls: "waiting", kind: "chat", title: c.title, owner: c.owner, path: c.path, at: c.updatedAt, n: 1, first: true, hid, members: [{ k, since: c.updatedAt }], notes: [] });
      continue;
    }
    const key = [c.ws, c.owner, c.title].join("|"), run = c.state === "idle" && runs.get(key);
    // The chats come newest first: the row is the latest run, the others are counted.
    if (run) { run.n++; continue; }
    const it = { ws: c.ws, cls: c.state, kind: "chat", key, title: c.title, owner: c.owner, path: c.path, at: c.updatedAt, n: 1, result: c.result };
    if (c.state === "idle") runs.set(key, it);
    items.push(it);
  }
  // The runs and the projects: with the chats, the recent work.
  for (const r of A.runs || []) if (where[r.ws]) items.push({ ws: r.ws, cls: r.status === "running" ? "working" : "idle", kind: "run", key: r.ws + "|run|" + r.id, title: r.title, detail: r.detail, path: r.path, at: r.at, n: 1, failed: r.status === "failed" });
  for (const p of A.projects || []) if (where[p.ws]) items.push({ ws: p.ws, cls: "idle", kind: "project", key: p.ws + "|project|" + p.slug, title: p.title, path: p.path, at: p.at, n: 1 });
  for (const slug in A.workspaces) of(slug);
  for (const x of needs) {
    // What holds an agent up is never old news; a review or a setup note from before last week is.
    x.old = !x.first && x.cls === "waiting" && Date.now() - Date.parse(x.at) > WEEK;
    if (!x.hid) of(x.ws)[x.cls === "failed" ? "failed" : x.old ? "old" : "waiting"]++;
  }
  needs.sort((a, b) => Number(a.hid) - Number(b.hid) || Number(b.first) - Number(a.first) || Number(a.old) - Number(b.old) || b.at.localeCompare(a.at));
  items.sort((a, b) => Number(b.cls === "working") - Number(a.cls === "working") || b.at.localeCompare(a.at));
  // What no longer waits needs no memory (only for workspaces that are open: a stopped one says nothing).
  let dropped = false;
  for (const k in mem.hidden) if (A.workspaces[k.split("|")[0]] && !there.has(k)) { delete mem.hidden[k]; dropped = true; }
  if (dropped) keep();
  // The logo is this kraftwerk's pulse: it moves while something works in any of its workspaces.
  const atWork = Object.values(per).reduce((n, p) => n + p.working, 0);
  const brand = document.querySelector(".nav .brand");
  if (brand) { brand.classList.toggle("live", atWork > 0); brand.title = "Kraftwerk AI · " + (atWork ? atWork + " at work" : "all quiet"); }
};

// Nothing typed: the workspaces, the busiest first, the stopped ones behind their fold.
const board = () => {
  // Open before stopped, at work before idle, what needs someone before the rest, then by when something last moved.
  const key = (h) => { const n = numbers(h.ws); return [h.ws.live ? 0 : 1, -n.working, n.waiting + n.failed ? 0 : 1, n.at ? -Date.parse(n.at) : 0, h.i]; };
  let rows = hits.filter((h) => h.kind === "workspace").map((h) => ({ h, k: key(h) }));
  rows.sort((a, b) => { for (let i = 0; i < 5; i++) if (a.k[i] !== b.k[i]) return a.k[i] - b.k[i]; return 0; });
  rows = rows.map((r) => r.h);
  if (only) return rows.filter((h) => { const n = numbers(h.ws); return n[only] + (only === "waiting" ? n.old : 0) > 0; });
  return unfolded ? rows : rows.filter((h) => h.ws.live);
};
const find = () => {
  const tokens = q.value.toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return board();
  const out = [];
  for (const h of hits) {
    const name = h.name.toLowerCase();
    const hay = [name, ...h.own, h.ws.name].join(" ").toLowerCase();
    if (!tokens.every((t) => hay.includes(t))) continue;
    out.push({ h, s: name.startsWith(tokens[0]) ? 0 : name.includes(tokens[0]) ? 1 : 2 });
  }
  // The workspaces themselves are always among the shown: they are what this page is for.
  const own = out.filter((x) => x.h.kind === "workspace");
  const rest = out.filter((x) => x.h.kind !== "workspace").sort((a, b) => a.s - b.s).slice(0, Math.max(MAX - own.length, 0));
  return [...own, ...rest].sort((a, b) => a.h.i - b.h.i || (b.h.kind === "workspace") - (a.h.kind === "workspace") || a.s - b.s).map((x) => x.h);
};
const hrefOf = (h) => (h.ws.href ? h.ws.href + h.path : "#");
// A workspace's own icon as it is; without one, its initial on its colour.
const tile = (ws) => { const t = ws.icon ? el("span", "mark", ws.icon) : el("span", "tile", [...ws.name.trim()][0]?.toUpperCase() || "?"); if (!ws.icon) t.style.setProperty("--c", ws.color); t.setAttribute("aria-hidden", "true"); return t; };
const sideRows = () => [...side.querySelectorAll(".row")];
const mark = (scroll) => {
  const rows = list.querySelectorAll(".row"), right = sideRows();
  if (col === "side" && !right.length) col = "list";
  fsel = Math.min(fsel, Math.max(right.length - 1, 0));
  rows.forEach((r, i) => r.setAttribute("aria-selected", String(col === "list" && i === sel)));
  right.forEach((r, i) => r.classList.toggle("cur", col === "side" && i === fsel));
  if (scroll) (col === "side" ? right[fsel] : rows[sel])?.scrollIntoView({ block: "nearest" });
};
// Everything opens in a tab of its own: this page stays where it is, to come back to.
const open = async (h) => {
  if (starting) return;
  if (h.ws.href) return void window.open(hrefOf(h), "_blank", "noopener");
  // A workspace that is not running: start it here, then go. The tab is opened now, while the click still allows it.
  starting = true;
  say("starting " + h.ws.name + "…");
  const tab = window.open("", "_blank");
  try {
    const r = await fetch("/api/hub/open", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ root: h.ws.root }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.url) throw new Error(d.error || "could not start it");
    h.ws.href = d.url.replace(/\/+$/, "") + "/";
    h.ws.live = true;
    if (tab) { tab.opener = null; tab.location.replace(hrefOf(h)); } else location.assign(hrefOf(h));
    say("");
    paint();
  } catch (err) {
    tab?.close();
    say(h.ws.name + ": " + err.message, true);
  } finally {
    starting = false;
  }
};
// Something inside a row that is a link: a click on it is its own, not the link's.
const press = (node, label, fn) => {
  node.setAttribute("role", "button");
  node.title = label;
  node.setAttribute("aria-label", label);
  node.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); fn(); q.focus(); });
  return node;
};
// The right column shows one workspace only (and, from a badge, one kind of thing in it).
const narrow = (slug, kind) => { scope = slug; if (kind !== undefined) only = kind; fsel = 0; paint(); };
const render = () => {
  const grouped = searching(), at = list.scrollTop;
  shown = find();
  sel = Math.min(sel, Math.max(shown.length - 1, 0));
  cols.classList.toggle("searching", grouped);
  stats.hidden = grouped;
  lhead.textContent = grouped ? "Results" : only ? "Workspaces · " + LABEL[only] : "Workspaces";
  list.textContent = "";
  let last = null;
  shown.forEach((h, idx) => {
    if (grouped && h.ws !== last) {
      const g = el("li", "group");
      g.setAttribute("role", "presentation");
      if (h.ws.icon) g.append(el("span", "", h.ws.icon));
      g.append(el("b", "", h.ws.name));
      if (!h.ws.live) g.append(el("span", "tag", "not running"));
      list.append(g);
    }
    last = h.ws;
    const li = el("li"), a = el("a", "row");
    li.setAttribute("role", "presentation");
    a.setAttribute("role", "option");
    a.href = hrefOf(h);
    a.target = "_blank";
    a.rel = "noopener";
    if (h.kind === "workspace") a.append(tile(h.ws));
    else { const m = el("span", h.kind === "channel" ? "mark hash" : "mark", h.mark || "•"); m.setAttribute("aria-hidden", "true"); a.append(m); }
    const txt = el("span", "txt"), n = numbers(h.ws);
    // On the board a workspace says what goes on in it; among search hits, where it is.
    const sub = grouped || h.kind !== "workspace" ? h.sub : !h.ws.live ? h.sub : n.working ? "working now" : n.at ? (ago(n.at) === "now" ? "just now" : ago(n.at) + " ago") : "no chats yet";
    txt.append(el("span", "name", h.name));
    if (sub) txt.append(el("span", "desc", sub));
    a.append(txt);
    if (!grouped && h.kind === "workspace") {
      const slug = h.ws.slug, badge = (cls, text, kind) => a.append(press(el("span", "n " + cls, text), "show only what is " + LABEL[kind] + " in " + h.name, () => narrow(slug, kind)));
      if (n.working) badge("live", n.working + " working", "working");
      if (n.waiting) badge("ask", n.waiting + " waiting", "waiting");
      else if (n.old) badge("old", n.old + " older", "waiting");
      if (n.failed) badge("bad", n.failed + " failed", "failed");
      if (!h.ws.live) a.append(el("span", "tag", "not running"));
      else if (slug && per[slug]) {
        if (scope === slug) a.classList.add("scoped");
        a.append(press(el("span", "pin", scope === slug ? "✕" : "→"), scope === slug ? "show every workspace again" : "show only " + h.name + " on the right", () => narrow(scope === slug ? null : slug)));
      }
    } else if (grouped && h.kind !== "agent") a.append(el("span", "tag", h.kind));
    a.addEventListener("mousemove", () => { if (sel !== idx || col !== "list") { sel = idx; col = "list"; mark(false); } });
    a.addEventListener("click", (e) => { if (!h.ws.href) { e.preventDefault(); open(h); } });
    li.append(a);
    list.append(li);
  });
  if (!shown.length) list.append(el("li", "empty", grouped ? "no workspace, agent, project or channel matches “" + q.value.trim() + "”" : only ? "No workspace has anything " + LABEL[only] + "." : D.length ? "No workspace is running." : "No workspace yet. Run kraftwerk ui in a workspace folder."));
  const stopped = D.filter((w) => !w.live).length;
  if (!grouped && !only && stopped) list.append(fold((unfolded ? "▾ hide the " : "▸ ") + stopped + " not running", () => { unfolded = !unfolded; render(); }));
  list.scrollTop = at;
};
const fold = (text, fn) => {
  const li = el("li"), b = el("button", "fold", text);
  b.type = "button";
  b.addEventListener("click", () => { fn(); q.focus(); });
  li.append(b);
  return li;
};
const counters = () => {
  const sum = (k) => Object.values(per).reduce((n, x) => n + x[k], 0);
  stats.textContent = "";
  ["working", "waiting", "failed", null].forEach((key, i) => {
    const n = key ? sum(key) : D.filter((w) => w.live).length, old = key === "waiting" ? sum("old") : 0;
    const b = el("button", "stat" + (key && n ? " " + key : ""));
    b.type = "button";
    b.title = (key ? "show only what is " + LABEL[key] : "show everything") + " (alt+" + (i + 1) + ")";
    // The workspaces are a number and the way back to everything, not a filter of their own.
    if (key) { b.setAttribute("aria-pressed", String(only === key)); b.disabled = !n && !old && only !== key; }
    b.append(el("b", "", String(n)), el("span", "", (key ? LABEL[key] : n === 1 ? "workspace running" : "workspaces running") + (old ? " · +" + old + " older" : "")));
    b.addEventListener("click", () => { only = !key || only === key ? null : key; if (!key) scope = null; sel = 0; fsel = 0; paint(); q.focus(); });
    stats.append(b);
  });
};
// POST to a workspace's own API, by the path form: this page's origin, whatever name the workspace is opened under.
const send = async (x, path, body, doing) => {
  say(doing + "…");
  try {
    const r = await fetch("/w/" + enc(x.ws) + "/api" + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || "that did not work");
    say("");
    return d;
  } catch (err) {
    say(x.title + ": " + err.message, true);
    return null;
  } finally {
    refresh();
  }
};
const button = (cls, text, label, fn) => {
  const b = el("button", "do" + (cls ? " " + cls : ""), text);
  b.type = "button";
  if (label) { b.title = label; b.setAttribute("aria-label", label); }
  b.addEventListener("click", () => { fn(b); q.focus(); });
  return b;
};
// A row of the right column: the link (what it is, where, and what came of it), then what can be done with it here.
const sideRow = (x, dot, extra) => {
  const ws = where[x.ws];
  const li = el("li"), row = el("div", "row" + (extra ? " " + extra : "")), a = el("a", "go"), d = el("span", "dot " + dot), txt = el("span", "txt");
  if (ws.href) { a.href = ws.href + "#" + x.path; a.target = "_blank"; a.rel = "noopener"; }
  d.append(el("i"));
  d.setAttribute("aria-hidden", "true");
  txt.append(el("span", "name", x.title), el("span", "desc", ws.name + (x.owner ? " · " + x.owner : "")));
  a.append(d, txt);
  row.append(a);
  row.addEventListener("mousemove", () => { const i = sideRows().indexOf(row); if (i !== fsel || col !== "side") { fsel = i; col = "side"; mark(false); } });
  li.append(row);
  return { li, row, a, txt };
};
const mine = (rows) => rows.filter((x) => (!scope || x.ws === scope) && (!only || x.cls === only));
// What needs someone: every one of them, whatever its age — what holds an agent up first, last week's and older behind a fold.
const asks = () => {
  wait.textContent = "";
  const all = only === "working" ? [] : mine(needs), old = all.filter((x) => x.old && !x.hid);
  const openOld = older || only === "waiting";
  const rows = all.filter((x) => openOld || !x.old || x.hid);
  for (const x of rows) {
    const { li, row } = sideRow(x, x.cls, x.hid ? "away" : "");
    row.append(el("span", "tag " + (x.cls === "failed" ? "bad" : "ask"), (KIND[x.kind] || x.kind) + (x.n > 1 ? " " + x.n + "×" : "")), el("span", "when", ago(x.at)));
    if (x.hid) row.append(button("", "bring back", "", () => { for (const m of x.members) delete mem.hidden[m.k]; keep(); digest(); paint(); }));
    else if (x.cls === "failed") {
      if (x.diagnose && x.n === 1) row.append(button("", "diagnose", "have a chat look into it", async () => {
        const tab = window.open("", "_blank");
        const d = await send(x, "/notifications/" + enc(x.notes[0]) + "/diagnose", {}, "starting a chat that looks into it");
        const ws = where[x.ws];
        if (d?.href && tab && ws.href) { tab.opener = null; tab.location.replace(ws.href + "#" + d.href); } else tab?.close();
      }));
      row.append(button("x", "✕", "seen: put it away", () => send(x, "/notifications/read", { ids: x.notes }, "putting it away")));
    } else {
      row.append(button("x", "✕", "put it away until it changes", () => { for (const m of x.members) mem.hidden[m.k] = m.since; keep(); digest(); paint(); }));
      if (x.options && x.chatId && x.n === 1) {
        // An approval is answered here, with the choices the agent gave.
        const acts = el("div", "acts");
        for (const o of x.options.slice(0, 4)) acts.append(button(/^allow/.test(o.kind || "") ? "yes" : "", o.name, "", () => send(x, "/chats/" + enc(x.chatId) + "/permission", { requestId: x.id, optionId: o.optionId }, "answering")));
        row.append(acts);
      }
    }
    wait.append(li);
  }
  if (old.length && only !== "waiting") wait.append(fold((older ? "▾ hide the " : "▸ ") + old.length + " older than a week", () => { older = !older; paint(); }));
  if (put && only !== "working") wait.append(fold((away ? "▾ hide the " : "▸ ") + put + " put away", () => { away = !away; digest(); paint(); }));
  need.hidden = !wait.children.length;
  const n = all.filter((x) => !x.hid).length;
  nlive.textContent = n ? String(n) : "";
};
// A project is not news each time a file in it changes: chats and runs are.
const isNew = (x) => x.cls === "idle" && x.kind !== "project" && x.at > mem.base && x.at > (mem.seen[x.key] || "");
// The list of recent work, as the web UI lists it: what it is (a tinted icon, the title, its kind and whose it is), the workspace, when — by day.
const svg = (d) => '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + d + "</svg>";
const KICON = { chat: svg('<path d="M4 5h16v11H9l-5 4z"/>'), run: svg('<path d="M7 5l11 7-11 7z"/>'), project: svg('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/>') };
const KNAME = { chat: "Chat", run: "Workflow run", project: "Project" };
const agoLong = (iso) => { const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000); return s < 60 ? "just now" : s < 3600 ? Math.floor(s / 60) + " min ago" : s < 86400 ? Math.floor(s / 3600) + " h ago" : Math.floor(s / 86400) + " d ago"; };
const dayOf = (x) => {
  if (x.cls === "working") return "Working now";
  const t = Date.parse(x.at), n = new Date(), start = new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime();
  return t >= start ? "Today" : t >= start - 864e5 ? "Yesterday" : t >= start - 6 * 864e5 ? "This week" : "Earlier";
};
const feed = () => {
  act.textContent = "";
  fhead.textContent = only ? "Everything · " + LABEL[only] : "Everything";
  for (const b of kinds.children) b.setAttribute("aria-pressed", String(b.dataset.kind === kindF));
  // The workspaces to choose from: built again only when they change, so an open menu stays open.
  const opts = D.filter((w) => w.live && w.slug && per[w.slug]), sig = opts.map((w) => w.slug + ":" + w.name).join("|");
  if (fws.dataset.sig !== sig) {
    fws.dataset.sig = sig;
    fws.textContent = "";
    fws.append(new Option("All workspaces", ""));
    for (const w of opts) fws.append(new Option(w.name, w.slug));
  }
  fws.value = scope || "";
  const needle = ff.value.trim().toLowerCase();
  const all = mine(items).filter((x) => (kindF === "all" || x.kind === kindF) && (!needle || [x.title, where[x.ws].name, x.owner || "", x.detail || ""].join(" ").toLowerCase().includes(needle)));
  const rows = all.slice(0, FEED);
  let day = null;
  for (const x of rows) {
    const d = dayOf(x);
    if (d !== day) { const g = el("li", "day", d); g.setAttribute("role", "presentation"); act.append(g); day = d; }
    const fresh = isNew(x), ws = where[x.ws];
    const li = el("li"), row = el("div", "row erow " + x.kind + (fresh ? " new" : "") + (x.failed ? " failed" : "")), a = el("a", "go"), k = el("span", "kind"), txt = el("span", "txt");
    if (ws.href) { a.href = ws.href + "#" + x.path; a.target = "_blank"; a.rel = "noopener"; }
    k.innerHTML = KICON[x.kind];
    k.setAttribute("aria-hidden", "true");
    // Its kind and whose it is; then what was asked (a run) or what came of it (a chat whose agent said so).
    const more = x.detail || x.result;
    txt.append(el("span", "name", x.title), el("span", "desc", [KNAME[x.kind], x.owner].filter(Boolean).join(" · ") + (more ? " · " + more : "")));
    if (fresh) txt.prepend(el("span", "sr", "new: "));
    a.append(k, txt);
    a.addEventListener("click", () => { if (isNew(x)) { mem.seen[x.key] = x.at; keep(); setTimeout(paint); } });
    row.append(a);
    if (x.cls === "working") row.append(el("span", "emark", "Working"));
    else if (x.failed) row.append(el("span", "emark bad", "Failed"));
    else if (fresh) row.append(el("span", "emark", "New"));
    else if (x.n > 1) { const t = el("span", "emark n", x.n + "×"); t.title = "the latest of " + x.n + " chats with this name"; row.append(t); }
    const w = el("span", "ews");
    w.append(tile(ws), el("span", "ewn", ws.name));
    row.append(scope === x.ws ? w : press(w, "show only " + ws.name, () => narrow(x.ws)), el("span", "eat", (x.kind === "run" ? "Ran " : "Edited ") + agoLong(x.at)));
    row.addEventListener("mousemove", () => { const i = sideRows().indexOf(row); if (i !== fsel || col !== "side") { fsel = i; col = "side"; mark(false); } });
    li.append(row);
    act.append(li);
  }
  if (!rows.length) act.append(el("li", "empty", needle || kindF !== "all" ? "Nothing matches." : only === "working" ? "Nothing working now." : only ? "What is " + LABEL[only] + " is above." : scope ? "Nothing here yet." : "Nothing yet. Chats, runs and projects of your workspaces show here."));
  live.textContent = all.length > rows.length ? "the latest " + rows.length : "";
  seenAll.hidden = !items.some(isNew);
  // With a counter that is not about chats, the list steps aside when there is something above it.
  act.parentElement.hidden = (only === "waiting" || only === "failed") && !need.hidden;
};
const paint = () => {
  if (scope && !where[scope]) scope = null;
  const y = scrollY;
  counters();
  render();
  asks();
  feed();
  // The workspace the lists are narrowed to is named by the select above the list.
  chip.hidden = true;
  mark(false);
  scrollTo(scrollX, y);
};
async function refresh() {
  if (document.hidden) return;
  try { const r = await fetch("/api/hub/activity"); if (r.ok) { A = await r.json(); digest(); paint(); } } catch {}
}
// New workspace: a name and a folder (suggested from the name until it is edited); the daemon makes it one and starts it.
const form = $("create"), opener = $("newws");
if (form && opener) {
  const name = form.elements.name, folder = form.elements.folder, err = $("cerr"), parent = form.dataset.parent;
  let typed = false;
  const slugOf = (t) => t.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const show = (on) => { form.hidden = !on; opener.setAttribute("aria-expanded", String(on)); err.textContent = ""; if (on) name.focus(); else q.focus(); };
  opener.addEventListener("click", () => show(form.hidden));
  $("ccancel").addEventListener("click", () => show(false));
  name.addEventListener("input", () => { if (!typed) folder.value = name.value.trim() ? parent + "/" + slugOf(name.value) : ""; });
  folder.addEventListener("input", () => { typed = folder.value !== ""; });
  form.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Escape") show(false); });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const go = form.querySelector(".yes");
    go.disabled = true;
    err.textContent = "";
    try {
      const r = await fetch("/api/hub/create", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: name.value, folder: folder.value }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.url) throw new Error(d.error || "could not create it");
      // Into the new workspace, in this tab: the way back is the browser's.
      location.assign(d.url.replace(/\/+$/, "") + "/");
    } catch (x) {
      err.textContent = x.message;
      go.disabled = false;
    }
  });
  if (location.hash === "#new") show(true);
}
chip.addEventListener("click", () => { narrow(null); q.focus(); });
for (const b of kinds.children) b.addEventListener("click", () => { kindF = b.dataset.kind; fsel = 0; paint(); });
fws.addEventListener("change", () => narrow(fws.value || null));
ff.addEventListener("input", () => { fsel = 0; feed(); mark(false); });
ff.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Escape") { ff.value = ""; feed(); q.focus(); } });
seenAll.addEventListener("click", () => { mem.base = new Date().toISOString(); mem.seen = {}; keep(); paint(); q.focus(); });
q.addEventListener("input", () => { sel = 0; col = "list"; say(""); paint(); });
q.addEventListener("keydown", (e) => {
  const right = col === "side" && !searching(), n = right ? sideRows().length : shown.length;
  const step = (d) => { if (right) fsel = n ? (fsel + d + n) % n : 0; else sel = n ? (sel + d + n) % n : 0; mark(true); };
  if (e.key === "ArrowDown") { e.preventDefault(); step(1); }
  else if (e.key === "ArrowUp") { e.preventDefault(); step(-1); }
  else if (e.key === "Enter") { e.preventDefault(); if (right) sideRows()[fsel]?.querySelector("a.go")?.click(); else if (shown[sel]) open(shown[sel]); }
  // Nothing typed: Tab changes the column, → narrows the right one to the workspace, ← comes back.
  else if (e.key === "Tab" && !searching() && !e.metaKey && !e.ctrlKey && !e.altKey) { if (sideRows().length) { e.preventDefault(); col = right ? "list" : "side"; mark(true); } }
  else if (e.key === "ArrowRight" && !q.value && !right) { const h = shown[sel]; if (h?.kind === "workspace" && h.ws.slug && per[h.ws.slug]) { e.preventDefault(); narrow(h.ws.slug); col = "side"; mark(true); } }
  else if (e.key === "ArrowLeft" && !q.value && right) { e.preventDefault(); col = "list"; narrow(null); mark(true); }
  else if (e.key === "Escape") { e.preventDefault(); if (q.value) q.value = ""; else if (scope) scope = null; else only = null; col = "list"; sel = 0; say(""); paint(); }
});
const inForm = () => !!document.activeElement?.closest?.("#create,#etools");
document.addEventListener("keydown", (e) => {
  if (inForm()) return;
  // alt+1…4: the counters (by the key, not what alt makes of it).
  if (e.altKey && !e.metaKey && !e.ctrlKey && /^Digit[1-4]$/.test(e.code)) { e.preventDefault(); if (!stats.hidden) stats.children[Number(e.code.slice(5)) - 1]?.click(); return; }
  if (e.target !== q && !e.metaKey && !e.ctrlKey && !e.altKey && e.key.length === 1 && e.key !== " ") q.focus();
});
// A page restored from the back/forward cache keeps its old text but not the focus.
addEventListener("pageshow", () => { say(""); q.focus(); refresh(); });
// Coming back to this tab from one it opened: typing starts at once again.
addEventListener("focus", () => { if (!inForm()) q.focus(); });
document.addEventListener("visibilitychange", refresh);
setInterval(refresh, 10000);
digest();
paint();
q.focus();
})();`;

/**
 * The doctor page's own look, on the hub page's grounds and colours: an
 * admin screen. The sidebar (NAV_STYLE) names its sections, a bar holds the
 * verdict and the actions, and one section shows at a time: Overview (four cards for what to know at a glance, and
 * what needs a look), Workspaces (the table, with its filter and the start
 * and stop buttons), Daemon (its details, a card per group) and Log (the
 * daemon log, followed as it is written: hub.log). Only what is wrong is
 * said in words: a passed check and a workspace's registry record are quiet
 * while they are fine.
 */
const DOCTOR_STYLE =
  `:root{--ok:#1f7a4d}@media(prefers-color-scheme:dark){:root{--ok:#6fcf97}}` +
  `.shell main.doc{padding-bottom:40px}` +
  `.dbar{display:flex;align-items:center;gap:12px;margin-bottom:20px}.dbar .brand{display:flex;align-items:baseline;gap:8px;font-size:17px;font-weight:650;letter-spacing:-.01em}` +
  `.dbar .brand a{color:var(--text2);font-weight:500;text-decoration:none}.dbar .brand a:hover{color:var(--text)}.dbar .brand i{font-style:normal;color:var(--line2)}` +
  `.dbar .when{font-size:12px;color:var(--text2)}.dbar .gap{flex:1}#status{margin:0;max-width:none;font-size:12px;color:var(--text2)}` +
  `.pill{padding:3px 10px;border-radius:999px;font-size:12px;font-weight:600}.pill.ok{color:var(--ok);background:color-mix(in srgb,var(--ok) 14%,transparent)}` +
  `.pill.warn{color:var(--ask);background:color-mix(in srgb,var(--ask) 16%,transparent)}.pill.fail{color:var(--bad);background:color-mix(in srgb,var(--bad) 13%,transparent)}` +
  `.btn{display:inline-flex;align-items:center;height:32px;padding:0 13px;font:inherit;font-size:13px;font-weight:550;color:var(--text);background:var(--s1);border:1px solid var(--line);border-radius:9px;cursor:pointer;text-decoration:none;white-space:nowrap}` +
  `.btn:hover:enabled,a.btn:hover{background:var(--s2);border-color:var(--line2)}.btn:focus-visible{outline:2px solid var(--accent);outline-offset:2px}.btn:disabled{opacity:.55;cursor:default}` +
  `.btn.sm{height:26px;padding:0 10px;font-size:12px;border-radius:7px}.btn.primary{color:var(--on-accent);background:var(--accent);border-color:var(--accent)}.btn.primary:hover:enabled,a.btn.primary:hover{background:var(--accent);filter:brightness(1.08)}` +
  `.btn.danger{color:var(--on-accent);background:var(--bad);border-color:var(--bad)}` +
  `.cards{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px;margin-bottom:14px}@media(max-width:900px){.cards{grid-template-columns:repeat(2,minmax(0,1fr))}}` +
  `.card{display:flex;flex-direction:column;gap:2px;padding:16px 18px;background:var(--s1);border:1px solid var(--line);border-radius:14px}` +
  `.card .k{font-size:12px;color:var(--text2)}.card b{font-size:22px;font-weight:650;letter-spacing:-.02em;line-height:1.25;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}` +
  `.card .s{font-size:12px;color:var(--text2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.card.ok b{color:var(--ok)}.card.warn b{color:var(--ask)}.card.fail b{color:var(--bad)}` +
  `button.card{font:inherit;color:inherit;text-align:left;cursor:pointer}button.card:hover{border-color:var(--line2)}button.card:focus-visible{outline:2px solid var(--accent);outline-offset:2px}` +
  `.facts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;align-items:start}@media(max-width:900px){.facts{grid-template-columns:minmax(0,1fr)}}` +
  `.facts dl{display:grid;grid-template-columns:150px minmax(0,1fr);gap:9px 14px;margin:0;padding:2px 18px 18px;font-size:13px}.facts dt{color:var(--text2)}.facts dd{margin:0;overflow-wrap:anywhere}` +
  `.livedot{width:8px;height:8px;border-radius:50%;background:var(--line2)}.livedot.on{background:var(--ok);animation:pulse 1.6s ease-in-out infinite}@media(prefers-reduced-motion:reduce){.livedot.on{animation:none}}` +
  `.follow{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;font-weight:400;color:var(--text2);cursor:pointer}.follow input{accent-color:var(--accent)}` +
  `#log{height:max(320px,calc(100dvh - 250px));overflow:auto;padding:12px 18px;border-top:1px solid var(--line);font:12px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--text2);white-space:pre}#log .bad{color:var(--bad)}#log .ask{color:var(--ask)}#log .dim{font-family:inherit;white-space:normal}` +
  `.box{background:var(--s1);border:1px solid var(--line);border-radius:14px;overflow:hidden}.bhead{display:flex;align-items:center;gap:10px;padding:14px 18px;font-size:14px;font-weight:650}.bhead .gap{flex:1}` +
  `.seg{display:inline-flex;padding:2px;background:var(--s2);border-radius:9px}.seg button{display:inline-flex;align-items:center;gap:6px;height:26px;padding:0 10px;font:inherit;font-size:12px;font-weight:550;color:var(--text2);background:none;border:0;border-radius:7px;cursor:pointer}` +
  `.seg button[aria-pressed=true]{color:var(--text);background:var(--s1);box-shadow:0 1px 2px rgb(0 0 0/.12)}.seg button span{font-weight:400;font-variant-numeric:tabular-nums;color:var(--text2)}` +
  `.find{width:190px;height:30px;padding:0 10px;font:inherit;font-size:13px;color:var(--text);background:var(--bg);border:1px solid var(--line);border-radius:9px;outline:0}.find:focus{border-color:var(--accent)}` +
  `.tscroll{overflow-x:auto}.doc table{width:100%;border-collapse:collapse;font-size:13px}.doc th{padding:8px 18px;text-align:left;font-size:11px;font-weight:600;letter-spacing:.3px;text-transform:uppercase;color:var(--text2);background:var(--s2);white-space:nowrap}` +
  `.doc td{padding:11px 18px;vertical-align:middle;border-top:1px solid var(--line);white-space:nowrap}.doc tbody tr:hover{background:color-mix(in srgb,var(--s2) 55%,transparent)}.doc th.num,.doc td.num{text-align:right;font-variant-numeric:tabular-nums}` +
  `td.who{white-space:normal;min-width:220px}.wname{display:block;font-weight:600;color:var(--text);text-decoration:none}a.wname:hover{text-decoration:underline}` +
  `.wpath{display:block;margin-top:1px;font:11.5px ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--text2);overflow-wrap:anywhere}tr.stopped .wname,tr.missing .wname{color:var(--text2);font-weight:500}` +
  `.state{display:inline-flex;align-items:center;gap:7px}.state::before{content:"";width:8px;height:8px;border-radius:50%;background:var(--line2)}.state.running::before{background:var(--ok)}.state.missing::before{background:var(--bad)}` +
  `.state.stopped,.state.missing{color:var(--text2)}.sub{display:block;margin:1px 0 0 15px;font-size:11.5px;color:var(--text2)}` +
  `.flag{display:block;width:fit-content;margin:4px 0 0 15px;padding:1px 7px;border-radius:999px;font-size:11px;font-weight:600;color:var(--bad);background:color-mix(in srgb,var(--bad) 13%,transparent)}` +
  `.badge{margin-left:6px;padding:1px 7px;border-radius:999px;font-size:11px;font-weight:600}.badge.live{color:var(--live);background:color-mix(in srgb,var(--live) 14%,transparent)}.badge.ask{color:var(--ask);background:color-mix(in srgb,var(--ask) 16%,transparent)}` +
  `.doc .tag{display:inline-block;padding:1px 8px;border:0;border-radius:999px;font-size:11.5px;font-weight:600;letter-spacing:0;text-transform:none;color:var(--text2);background:var(--s2)}.tag.on{color:var(--ok);background:color-mix(in srgb,var(--ok) 14%,transparent)}.tag.kw{color:var(--accent);background:color-mix(in srgb,var(--accent) 14%,transparent)}` +
  `.dimtxt{color:var(--text2)}.sub2{display:block;margin-top:2px;font-size:11.5px;color:var(--text2)}.sub2.mono{font:11px ui-monospace,SFMono-Regular,Menlo,monospace;max-width:230px;overflow:hidden;text-overflow:ellipsis}` +
  `td.dim{color:var(--text2)}td.bad{color:var(--bad)}td.act{width:1%;text-align:right}.none{padding:26px 18px;text-align:center;color:var(--text2);list-style:none}` +
  `#checks{list-style:none;margin:0;padding:0 8px 8px}.check{display:flex;align-items:flex-start;gap:10px;padding:9px 10px;border-radius:10px}.check.fail{background:color-mix(in srgb,var(--bad) 8%,transparent)}.check.warn{background:color-mix(in srgb,var(--ask) 9%,transparent)}.check+.check{margin-top:4px}` +
  `.ctext{flex:1;min-width:0}.cname{display:block;font-size:13px;font-weight:550}.cdesc{display:block;margin-top:2px;font-size:12px;line-height:1.45;color:var(--text2);overflow-wrap:anywhere}` +
  `.sign{flex:none;display:grid;place-items:center;width:18px;height:18px;margin-top:1px;border-radius:50%;font-size:10.5px;font-weight:700;color:var(--text2);background:var(--s2)}` +
  `.check.ok .sign{color:var(--ok)}.check.warn .sign{color:var(--on-accent);background:var(--ask)}.check.fail .sign{color:var(--on-accent);background:var(--bad)}` +
  `.linkish{font:inherit;font-size:12px;font-weight:400;color:var(--text2);background:none;border:0;padding:0;cursor:pointer;text-decoration:underline}.linkish:hover{color:var(--text)}` +
  `@media(max-width:640px){main.doc{padding:14px 12px 28px}.dbar{flex-wrap:wrap}.dbar .gap{flex-basis:100%;height:0}.bhead{flex-wrap:wrap}.find{flex:1}}`;

/** The doctor page's script: paints hub.doctor, reads it again every few seconds, filters the workspaces, starts and stops them, copies the report as text, and writes the registry again when asked. */
const DOCTOR_SCRIPT = String.raw`(() => {
let R = JSON.parse(document.getElementById("report").textContent);
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const ago = (iso) => { if (!iso) return "–"; const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000); return s < 60 ? "just now" : s < 3600 ? Math.floor(s / 60) + "m ago" : s < 86400 ? Math.floor(s / 3600) + "h ago" : Math.floor(s / 86400) + "d ago"; };
const since = (iso) => { const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000), d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60); return d ? d + "d " + h + "h" : h ? h + "h " + m + "m" : m ? m + "m" : "just now"; };
const SIGN = { ok: "✓", info: "i", warn: "!", fail: "✕" };
// The words for a workspace's state, the same as on the way in: it runs (and who serves it), or it does not.
const STATE = { running: "running", stopped: "not running", missing: "folder gone" }, SERVED = { daemon: "in this daemon", standalone: "on a server of its own" };
// What the page remembers between two paints: the filter, the search, what is unfolded.
let busy = false, show = "all", find = "", passed = false, armed = null;
// The sections (the sidebar's links): one at a time, named in the address so a reload stays on it.
const TABS = ["overview", "workspaces", "daemon", "log"];
let tab = TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : "overview";
const go = (t) => {
  tab = t;
  if (location.hash.slice(1) !== t) history.replaceState(null, "", t === "overview" ? location.pathname : "#" + t);
  for (const b of $("tabs").children) { if (b.dataset.tab === t) { b.setAttribute("aria-current", "page"); $("title").textContent = b.firstChild.nextSibling.textContent; } else b.removeAttribute("aria-current"); }
  for (const t2 of TABS) $("tab-" + t2).hidden = t2 !== t;
  if (t === "log") { pullLog(); if (follow.checked) logEl.scrollTop = logEl.scrollHeight; }
};
const note = (text) => { $("status").textContent = text; if (text) setTimeout(() => { if ($("status").textContent === text) $("status").textContent = ""; }, 4000); };
// What the daemon says of itself, in groups of label and value: the details panel and the copied report.
const facts = () => {
  const d = R.daemon;
  return [
    ["Process", [["pid", String(d.pid)], ["port", String(d.port)], ["kind", d.daemon ? "daemon" : "standalone"], ["up", since(d.startedAt)], ["memory", d.rssMb + " MB"], ["held up", "at most " + d.loopMaxMs + " ms since the last look (mean " + d.loopMeanMs + " ms)"]]],
    ["Code", [["version", d.version + (d.diskVersion && d.diskVersion !== d.version ? " (its folder holds " + d.diskVersion + ")" : "")], ["runs from", d.codeRoot], ["as", d.source ? "source, through tsx" : "a build"], ["kraftwerk command", d.cli ? (d.cli.root || d.cli.bin) + (d.cli.version ? " · " + d.cli.version : "") : "none on its PATH"]]],
    ["Runtime", [["node", d.node + " · " + d.arch + (d.rosetta ? " (Rosetta)" : "")], ["node path", d.nodePath], ["system", d.platform]]],
    ["Start and stop", [["started again by", d.supervisor ? "supervisor pid " + d.supervisor : "nothing while it runs"], ["login item", d.loginItem ? "installed" : "not installed"], ["daemon file", d.filePid ? "names pid " + d.filePid : "missing"], ["log", d.logPath]]],
    ["Cloud", [["state", d.cloud.state], ["address", d.cloud.url || "–"], ["account", d.cloud.account || "–"], ["machine", d.cloud.machine || "–"]].concat(d.cloud.error ? [["error", d.cloud.error]] : [])],
  ];
};
const answer = (w) => (w.answerError ? w.answerError : w.answerMs != null ? w.answerMs + " ms" : "–");
// A workspace's cloud and git, in words: the table's cells and the copied report.
const CLOUD = { connected: "connected", ready: "not now", off: "off" }, GIT = { kraftwerk: "kraftwerk sync", custom: "own git", none: "none" };
const cloudWhy = (w) => (w.cloud === "connected" ? "this daemon is connected to kraftwerk cloud and lists this workspace there" : w.cloud === "off" ? "its kraftwerk.yml leaves it out (cloud.enabled: false)" : w.served === "daemon" ? "it would be listed, but this daemon is not connected to kraftwerk cloud" : "it is listed in kraftwerk cloud while it runs in a connected daemon");
const gitWhy = (w) => (w.git.hosting === "kraftwerk" ? "its repository is in kraftwerk cloud" : w.git.hosting === "custom" ? "its remote is " + w.git.remote : "no git remote") + (w.git.hosting !== "none" && !w.git.sync ? " — but git sync is off in its kraftwerk.yml" : "");
const chats = (w) => (w.chats == null ? "–" : w.chats + (w.working ? " · " + w.working + " working" : "") + (w.waiting ? " · " + w.waiting + " waiting" : ""));
const report = () => {
  const out = ["kraftwerk doctor · " + R.at, "", "Checks"];
  for (const c of R.checks) out.push("  [" + c.level + "] " + c.label + (c.detail ? " — " + c.detail : ""));
  for (const [group, rows] of facts()) { out.push("", group); for (const [k, v] of rows) out.push("  " + k + ": " + v); }
  out.push("", "Workspaces");
  for (const w of R.workspaces) out.push("  " + w.name + " (" + w.slug + ") · " + STATE[w.state] + (w.served ? " (" + SERVED[w.served] + ")" : "") + (w.served === "daemon" ? " · " + w.url + (w.aliasPort ? " · also :" + w.aliasPort : "") + " · answers " + answer(w) + " · registry " + (w.registered ? "yes" : "NO") + " · chats " + chats(w) + " · active " + ago(w.lastActive) : (w.url ? " · " + w.url : "") + " · last started " + ago(w.lastStarted)) + (w.cloud ? " · cloud " + CLOUD[w.cloud] + (w.cloudSignIn ? " (cloud sign-in)" : "") : "") + (w.git ? " · git " + GIT[w.git.hosting] + (w.git.remote ? " (" + w.git.remote + ")" : "") + (w.git.hosting !== "none" && !w.git.sync ? ", sync off" : "") : "") + " · " + w.rootLabel + (w.configError ? " · kraftwerk.yml: " + w.configError : ""));
  out.push("", "Log", ...R.log.map((l) => "  " + l));
  return out.join("\n");
};
// A start or stop button of one workspace. Stopping one with chats at work asks once more: their turns end with it.
const turn = (w, verb, path, doing) => {
  const sure = verb === "stop" && w.working > 0 && armed === w.root;
  const b = el("button", "btn sm" + (verb === "start" ? " primary" : "") + (sure ? " danger" : ""), sure ? "stop " + w.working + " working?" : verb);
  b.type = "button";
  b.title = verb === "start" ? "serve " + w.name + " in this daemon: its address works, its routines fire" : "stop serving " + w.name + ": its address, routines and git sync stop; the other workspaces keep running";
  b.addEventListener("click", async () => {
    if (verb === "stop" && w.working > 0 && armed !== w.root) { armed = w.root; paint(); setTimeout(() => { if (armed === w.root) { armed = null; paint(); } }, 4000); return; }
    armed = null;
    b.disabled = true;
    b.textContent = doing + "…";
    const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ root: w.root }) }).catch(() => null);
    const d = r ? await r.json().catch(() => ({})) : {};
    note(r && r.ok ? w.name + (verb === "start" ? " runs" : " is stopped") : w.name + ": " + (d.error || "that did not work"));
    busy = false;
    refresh();
  });
  return b;
};
// A card of the overview; one that stands for a section leads there.
const card = (label, value, sub, tone, to) => {
  const c = el(to ? "button" : "div", "card" + (tone ? " " + tone : ""));
  if (to) { c.type = "button"; c.addEventListener("click", () => go(to)); }
  c.append(el("span", "k", label), el("b", "", value), el("span", "s", sub));
  return c;
};
const check = (c) => {
  const li = el("li", "check " + c.level), s = el("span", "sign", SIGN[c.level]), txt = el("div", "ctext");
  s.setAttribute("aria-label", c.level);
  txt.append(el("span", "cname", c.label));
  if (c.detail) txt.append(el("span", "cdesc", c.detail));
  li.append(s, txt);
  if (c.fix === "registry") {
    const b = el("button", "btn sm primary", "write them again");
    b.type = "button";
    b.addEventListener("click", async () => {
      b.disabled = true;
      const r = await fetch("/api/hub/doctor/repair", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).catch(() => null);
      note(r && r.ok ? "written again" : "that did not work");
      refresh();
    });
    li.append(b);
  }
  return li;
};
const paint = () => {
  const d = R.daemon, ws = R.workspaces;
  const bad = R.checks.filter((c) => c.level === "fail").length, warn = R.checks.filter((c) => c.level === "warn").length;
  const running = ws.filter((w) => w.state === "running"), working = ws.reduce((n, w) => n + (w.working || 0), 0);
  $("verdict").textContent = bad ? bad + " problem" + (bad === 1 ? "" : "s") : warn ? warn + " warning" + (warn === 1 ? "" : "s") : "all well";
  $("verdict").className = "pill " + (bad ? "fail" : warn ? "warn" : "ok");
  $("when").textContent = "checked " + new Date(R.at).toLocaleTimeString();
  // The four things to know at a glance.
  const cards = $("cards");
  cards.textContent = "";
  cards.append(
    card("Health", bad ? bad + " problem" + (bad === 1 ? "" : "s") : warn ? warn + " warning" + (warn === 1 ? "" : "s") : "All well", bad && warn ? "and " + warn + " warning" + (warn === 1 ? "" : "s") : R.checks.filter((c) => c.level === "ok").length + " checks passed", bad ? "fail" : warn ? "warn" : "ok"),
    card("Version", d.version, (d.source ? "from source" : "installed") + (d.diskVersion && d.diskVersion !== d.version ? " · " + d.diskVersion + " on disk" : "") + " · node " + d.node, "", "daemon"),
    card("Workspaces", running.length + " running", "of " + ws.length + " known" + (working ? " · " + working + " chat" + (working === 1 ? "" : "s") + " working" : ""), "", "workspaces"),
    card("Daemon", "up " + since(d.startedAt), d.rssMb + " MB · held up ≤ " + d.loopMaxMs + " ms", d.loopMaxMs > 400 ? "warn" : "", "daemon"),
  );
  // What needs a look; what passed stays folded.
  const open = R.checks.filter((c) => c.level !== "ok"), ok = R.checks.filter((c) => c.level === "ok");
  const list = $("checks");
  list.textContent = "";
  for (const c of open) list.append(check(c));
  if (!open.length) list.append(el("li", "none", "Nothing needs a look."));
  if (passed) for (const c of ok) list.append(check(c));
  $("passed").hidden = !ok.length;
  $("passed").textContent = (passed ? "hide the " : "show the ") + ok.length + " that passed";
  // The workspaces: filtered by state and by what is typed.
  const counts = { all: ws.length, running: running.length, stopped: ws.filter((w) => w.state !== "running").length };
  for (const b of $("seg").children) { b.setAttribute("aria-pressed", String(b.dataset.show === show)); b.lastChild.textContent = String(counts[b.dataset.show]); }
  const needle = find.trim().toLowerCase();
  const rows = ws.filter((w) => (show === "all" || (show === "running") === (w.state === "running")) && (!needle || (w.name + " " + w.slug + " " + w.rootLabel).toLowerCase().includes(needle)));
  const body = $("ws");
  body.textContent = "";
  for (const w of rows) {
    const here = w.served === "daemon";
    const tr = el("tr", w.state), name = el("td", "who");
    const a = w.url ? el("a", "wname", w.name) : el("span", "wname", w.name);
    if (w.url) { a.href = w.url + "/"; a.target = "_blank"; a.rel = "noopener"; a.title = w.url + (w.aliasPort ? " · also on port " + w.aliasPort : ""); }
    const where = el("span", "wpath", w.rootLabel);
    where.title = w.root;
    name.append(a, where);
    const st = el("td"), dot = el("span", "state " + w.state, STATE[w.state]);
    st.append(dot);
    if (w.served === "standalone") st.append(el("span", "sub", SERVED.standalone));
    // Only what is wrong is said: a record missing from the registry, a kraftwerk.yml that does not load.
    if (here && !w.registered) st.append(el("span", "flag", "not in the registry"));
    if (w.configError) { const f = el("span", "flag", "kraftwerk.yml does not load"); f.title = w.configError; st.append(f); }
    const cl = el("td"), gi = el("td");
    if (!w.cloud) cl.append(el("span", "dimtxt", "–"));
    else {
      const c = el("span", w.cloud === "connected" ? "tag on" : "dimtxt", CLOUD[w.cloud]);
      c.title = cloudWhy(w);
      cl.append(c);
      if (w.cloudSignIn) cl.append(el("span", "sub2", "cloud sign-in"));
    }
    if (!w.git || w.git.hosting === "none") gi.append(el("span", "dimtxt", "–"));
    else {
      const g = el("span", "tag " + (w.git.hosting === "kraftwerk" ? "kw" : "own"), GIT[w.git.hosting]);
      g.title = gitWhy(w);
      gi.append(g);
      if (w.git.remote) gi.append(el("span", "sub2 mono", w.git.remote));
      if (!w.git.sync) gi.append(el("span", "sub2", "sync off"));
    }
    const ch = el("td", "num");
    if (w.chats == null) ch.textContent = "–";
    else { ch.append(el("span", "", String(w.chats))); if (w.working) ch.append(el("span", "badge live", w.working + " working")); if (w.waiting) ch.append(el("span", "badge ask", w.waiting + " waiting")); }
    const last = el("td", "dim", here ? ago(w.lastActive) : w.lastStarted ? "ran " + ago(w.lastStarted) : "–");
    const ans = el("td", "num" + (w.answerError || w.answerMs > 400 ? " bad" : " dim"), here ? answer(w) : "–");
    // Start one that is not running, stop one this daemon serves (a server of its own is stopped where it was started).
    const act = el("td", "act");
    if (w.state === "stopped") act.append(turn(w, "start", "/api/hub/open", "starting"));
    else if (here) act.append(turn(w, "stop", "/api/hub/close", "stopping"));
    tr.append(name, st, cl, gi, ch, last, ans, act);
    body.append(tr);
  }
  $("none").hidden = rows.length > 0;
  // The daemon's details, a card per group.
  const facts2 = $("facts");
  facts2.textContent = "";
  for (const [group, pairs] of facts()) {
    const box = el("section", "box"), dl = el("dl");
    box.append(el("div", "bhead", group));
    for (const [k, v] of pairs) dl.append(el("dt", "", k), el("dd", "", v));
    box.append(dl);
    facts2.append(box);
  }
  $("n-ws").textContent = String(running.length);
  $("n-look").textContent = open.length && (bad || warn) ? String(bad + warn) : "";
  $("n-look").className = "n " + (bad ? "fail" : "warn");
};
// The log, followed: what is new since the last ask is appended once a second while its tab is shown.
const logEl = $("log"), follow = $("follow"), lines = [];
let logNext, logBusy = false, logFind = "";
const logRow = (line) => el("div", /\bERROR\b/.test(line) ? "bad" : /\bWARN\b/.test(line) ? "ask" : "", line);
const logShown = (line) => !logFind || line.toLowerCase().includes(logFind);
const logPaint = () => { logEl.textContent = ""; for (const l of lines) if (logShown(l)) logEl.append(logRow(l)); if (!logEl.children.length) logEl.append(el("div", "dim", lines.length ? "no line matches" : "no log yet")); if (follow.checked) logEl.scrollTop = logEl.scrollHeight; };
async function pullLog() {
  if (tab !== "log" || document.hidden || logBusy) return;
  logBusy = true;
  try {
    const r = await fetch("/api/hub/log" + (logNext == null ? "" : "?from=" + logNext));
    if (!r.ok) throw new Error();
    const d = await r.json(), first = logNext == null;
    logNext = d.next;
    const fresh = d.text.split("\n").filter(Boolean);
    $("live").className = "livedot on";
    $("live").title = "following the log";
    if (fresh.length || first) {
      const empty = !lines.length;
      lines.push(...fresh);
      // Not without end: the oldest lines go.
      if (lines.length > 3000) { lines.splice(0, lines.length - 3000); logPaint(); }
      else if (first || empty) logPaint();
      else { for (const l of fresh) if (logShown(l)) logEl.append(logRow(l)); if (follow.checked) logEl.scrollTop = logEl.scrollHeight; }
    }
  } catch { $("live").className = "livedot"; $("live").title = "the daemon does not answer"; }
  finally { logBusy = false; }
}
async function refresh() {
  if (document.hidden || busy) return;
  busy = true;
  try { const r = await fetch("/api/hub/doctor"); if (r.ok) { R = await r.json(); paint(); } else $("when").textContent = "the daemon answered " + r.status; }
  catch { $("when").textContent = "the daemon does not answer"; $("verdict").textContent = "no answer"; $("verdict").className = "pill fail"; }
  finally { busy = false; }
}
$("copy").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(report()); note("report copied"); } catch { note("could not copy"); }
});
$("again").addEventListener("click", refresh);
$("passed").addEventListener("click", () => { passed = !passed; paint(); });
for (const b of $("seg").children) b.addEventListener("click", () => { show = b.dataset.show; paint(); });
$("find").addEventListener("input", (e) => { find = e.target.value; paint(); });
for (const b of $("tabs").children) b.addEventListener("click", (e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); go(b.dataset.tab); });
addEventListener("hashchange", () => { const t = location.hash.slice(1); go(TABS.includes(t) ? t : "overview"); });
$("logfind").addEventListener("input", (e) => { logFind = e.target.value.trim().toLowerCase(); logPaint(); });
follow.addEventListener("change", () => { if (follow.checked) logEl.scrollTop = logEl.scrollHeight; });
// Scrolling up to read stops the following; back at the end it goes on.
logEl.addEventListener("scroll", () => { follow.checked = logEl.scrollTop + logEl.clientHeight >= logEl.scrollHeight - 6; });
document.addEventListener("visibilitychange", () => { refresh(); pullLog(); });
setInterval(refresh, 5000);
setInterval(pullLog, 1000);
paint();
go(tab);
})();`;

/**
 * The daemon's doctor page, at /doctor of its own address: what it runs,
 * from where and how it is, every workspace it knows, and what is wrong
 * (hub-doctor.ts). This machine's own browser only — it names folders.
 */
async function hubDoctorPage(res: Res, hub: Hub): Promise<void> {
  const report = await hubDoctor(hub);
  res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  res.end(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>doctor — kraftwerk</title>` +
      `<style>${HUB_STYLE}${NAV_STYLE}${DOCTOR_STYLE}</style><div class="shell">${hubNav("doctor", report.daemon.version)}<main class="doc">` +
      `<header class="dbar"><div class="brand"><span id="title">Health</span></div><span class="pill" id="verdict"></span><span class="when" id="when"></span>` +
      `<span class="gap"></span><span id="status" role="status"></span><button type="button" class="btn" id="again">Check again</button><button type="button" class="btn" id="copy">Copy report</button></header>` +
      `<div id="tab-overview"><div class="cards" id="cards"></div>` +
      `<section class="box"><div class="bhead"><span>Needs a look</span><span class="gap"></span><button type="button" class="linkish" id="passed"></button></div><ul id="checks"></ul></section></div>` +
      `<div id="tab-workspaces" hidden><section class="box"><div class="bhead"><span>Workspaces</span><span class="gap"></span>` +
      `<div class="seg" id="seg" role="group" aria-label="which workspaces"><button type="button" data-show="all">All <span></span></button><button type="button" data-show="running">Running <span></span></button><button type="button" data-show="stopped">Not running <span></span></button></div>` +
      `<input class="find" id="find" type="search" placeholder="Filter…" aria-label="filter the workspaces" autocomplete="off" spellcheck="false"></div>` +
      `<div class="tscroll"><table><thead><tr><th>Workspace</th><th>Status</th><th title="whether kraftwerk cloud lists it now">Cloud</th><th title="where its git remote is">Git</th><th class="num">Chats</th><th>Last active</th><th class="num" title="how long it takes to answer a request from the daemon to itself">Answers in</th><th></th></tr></thead><tbody id="ws"></tbody></table></div>` +
      `<p class="none" id="none" hidden>No workspace matches.</p></section></div>` +
      `<div id="tab-daemon" hidden><div class="facts" id="facts"></div></div>` +
      `<div id="tab-log" hidden><section class="box"><div class="bhead"><span>Daemon log</span><span class="livedot" id="live"></span><span class="gap"></span>` +
      `<label class="follow"><input type="checkbox" id="follow" checked> Follow</label><input class="find" id="logfind" type="search" placeholder="Filter lines…" aria-label="filter the log lines" autocomplete="off" spellcheck="false"></div>` +
      `<div id="log" role="log" aria-live="off"></div></section></div>` +
      `<script type="application/json" id="report">${JSON.stringify(report).replace(/</g, "\\u003c")}</script>` +
      `<script>${DOCTOR_SCRIPT}</script></main></div>`,
  );
}

/**
 * The page at the address of a workspace this daemon does not serve
 * (<slug>.localhost or /w/<slug>/, opened in a browser). On this machine a
 * workspace it knows by that slug is named, with why nothing is there and a
 * button that starts it (hub.open) and loads the address again. Anyone
 * else, and any other slug, is told there is nothing here and shown the way
 * in — no names.
 */
async function notRunningPage(req: http.IncomingMessage, res: Res, slug: string, local: boolean, port: number): Promise<void> {
  const host = hostnameOf(forwardedHost(req) ?? req.headers.host ?? "");
  // <slug>.localhost names the workspace; the way in is the bare name.
  const home = host.endsWith(".localhost") ? `http://localhost:${port}/` : "/";
  const esc = (t: string) => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  let known: { name: string; root: string } | undefined;
  if (local) {
    for (const r of await listWorkspaceRecords().catch(() => [])) {
      if (recordSlug(r) !== slug || !existsSync(r.root)) continue;
      const config = await configAt(r.root).catch(() => undefined);
      known = { name: config?.name || path.basename(r.root), root: r.root };
      break;
    }
  }
  const body = known
    ? `<h1>${esc(known.name)}</h1><p class="sub">This workspace is not running: nothing is served at this address, and its routines do not fire. <code>${esc(tildify(known.root))}</code></p>` +
      `<form id="start"><button>start it</button><p id="err"></p></form><p class="sub"><a href="${home}">all workspaces</a></p>` +
      `<script>document.getElementById("start").onsubmit=async(e)=>{e.preventDefault();const b=e.target.querySelector("button");b.disabled=true;b.textContent="starting…";` +
      `const r=await fetch("/api/hub/open",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({root:${JSON.stringify(known.root).replace(/</g, "\\u003c")}})}).catch(()=>null);` +
      `if(r&&r.ok)location.reload();else{b.disabled=false;b.textContent="start it";document.getElementById("err").textContent=(r&&(await r.json().catch(()=>({}))).error)||"could not start it"}}</script>`
    : `<h1>kraftwerk</h1><p class="sub">No workspace is running at this address.</p><p class="sub"><a href="${home}">all workspaces</a></p>`;
  res.writeHead(404, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  res.end(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${known ? esc(known.name) : "kraftwerk"} — not running</title>` +
      `<style>${HUB_STYLE}.sub a{color:var(--text2)}</style><main class="narrow">${body}</main>`,
  );
}

/** What the hub page knows of one workspace (its search reads this list). */
interface HubEntry {
  name: string;
  slug?: string;
  icon?: string;
  color: string;
  /** Where it opens; absent for a stopped one, which `root` starts. */
  href?: string;
  root?: string;
  /** The folder, with ~ for home: this machine's browser only. */
  folder?: string;
  live: boolean;
  agents: AgentSummary[];
  channels: ChannelSummary[];
  projects: ProjectHit[];
}

/**
 * The page at a daemon's own address: the way in to everything on this
 * machine. A search field (focused, so typing starts at once) over the
 * workspaces and, as in the ⌘K palette, each one's agents, projects and
 * channels (from the workspace registry, where every instance records them).
 * A workspace links to <slug>.localhost on this machine, to the path form on
 * the address a paired device used (it cannot resolve <slug>.localhost).
 * This machine's own browser also sees the folders and the workspaces that
 * are not running — opening one starts it; a paired device sees what is
 * open. A device that is not paired yet gets a pairing form instead, and no
 * workspace names: the code comes from this machine (`kraftwerk devices
 * pair`), and the cookie it earns covers every workspace on this address.
 */
async function hubPage(req: http.IncomingMessage, res: Res, open: OpenWorkspace[], trust: Trust): Promise<void> {
  // Behind a proxy on this machine the browser's name is the forwarded one.
  const host = hostnameOf(forwardedHost(req) ?? req.headers.host ?? "");
  const local = LOOPBACK_NAMES.has(host) || host.endsWith(".localhost");
  const head =
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>kraftwerk</title>` +
    `<style>${HUB_STYLE}${NAV_STYLE}${EVERY_STYLE}</style>`;
  // With the sidebar (this machine's own browser) the brand is there; without it the page is a centred column under its name.
  const send = (body: string, nav = "") => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    res.end(nav ? `${head}<div class="shell">${nav}<main>${body}</main></div>` : `${head}<main${trust.kind === "none" ? ' class="narrow"' : ""}><h1>kraftwerk</h1>${body}</main>`);
  };
  if (trust.kind === "none") {
    return send(
      `<p class="sub">Pair this device to use kraftwerk on this computer. On the computer, run <code>kraftwerk devices pair</code> (or settings → devices → pair a device) and enter the code here.</p>` +
        `<form id="pair"><input name="code" placeholder="code" autocomplete="one-time-code" autocapitalize="characters" autofocus required>` +
        `<input name="name" placeholder="this device's name, e.g. Lukas' iPhone"><button>pair</button><p id="err"></p></form>` +
        `<script>document.getElementById("pair").onsubmit=async(e)=>{e.preventDefault();const f=new FormData(e.target);` +
        `const r=await fetch("/api/pair",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({code:String(f.get("code")).trim(),name:String(f.get("name")||navigator.platform||"device")})});` +
        `if(r.ok)location.reload();else document.getElementById("err").textContent=(await r.json().catch(()=>({}))).error||"pairing failed"}</script>`,
    );
  }
  // This machine's own browser: the folders, and what is not running.
  const mine = local && trust.kind === "local";
  const records = new Map((await listWorkspaceRecords().catch(() => [])).map((r) => [r.root, r]));
  const found = (root: string) => ({ agents: records.get(root)?.agents ?? [], channels: records.get(root)?.channels ?? [], projects: records.get(root)?.projects ?? [] });
  // kraftwerk.yml `color` when it is a plain hex colour, else the one derived from the folder — as in the web UI.
  const colorOf = (color: string | undefined, root: string) => (/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(color ?? "") ? color! : `hsl(${hubHue(root)} 58% 46%)`);
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
  const entries: HubEntry[] = await Promise.all(
    [...open].sort(byName).map(async (o): Promise<HubEntry> => {
      const config = await configAt(o.root).catch(() => undefined);
      return {
        name: o.name,
        slug: o.slug,
        ...(config?.icon ? { icon: config.icon } : {}),
        color: colorOf(config?.color, o.root),
        href: local ? `${o.url}/` : `/w/${o.slug}/`,
        ...(mine ? { folder: tildify(o.root) } : {}),
        live: true,
        ...found(o.root),
      };
    }),
  );
  if (mine) {
    const here = new Set(open.map((o) => o.root));
    const others = (await discoverWorkspaces().catch(() => [])).filter((w) => w.root && w.exists !== false && !here.has(w.root));
    for (const w of others.sort(byName))
      entries.push({
        name: w.name,
        ...(w.slug ? { slug: w.slug } : {}),
        ...(w.icon ? { icon: w.icon } : {}),
        color: colorOf(w.color, w.root!),
        // Running on a port of its own (`kraftwerk ui --standalone`): it is reached there. Stopped: `root` starts it.
        ...(w.live ? { href: `${w.url.replace(/\/+$/, "")}/` } : { root: w.root }),
        folder: w.rootLabel ?? tildify(w.root!),
        live: w.live,
        ...found(w.root!),
      });
  }
  const activity = await hubActivity(open, trust);
  // Where a new workspace would go: next to the one started last, else ~/kraftwerk.
  const latest = [...records.values()].filter((r) => existsSync(r.root)).sort((a, b) => (b.lastStarted ?? "").localeCompare(a.lastStarted ?? ""))[0];
  const suggestParent = tildify(latest ? path.dirname(latest.root) : path.join(os.homedir(), "kraftwerk"));
  send(
    `<div class="panel top"><div class="bar"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>` +
      `<input id="q" type="search" placeholder="jump to a workspace, agent, project or channel…" aria-label="search" autocomplete="off" autocapitalize="off" spellcheck="false" autofocus><kbd>esc</kbd></div></div>` +
      (mine
        ? `<form class="panel create" id="create" hidden data-parent="${suggestParent.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)}"><div class="head">New workspace</div>` +
          `<label>Name<input name="name" placeholder="e.g. Team Marketing" autocomplete="off" required></label>` +
          `<label>Folder<input name="folder" placeholder="~/kraftwerk/team-marketing" autocomplete="off" autocapitalize="off" spellcheck="false" required></label>` +
          `<p class="hint">A new folder gets a kraftwerk.yml and example content; a folder that already is a workspace is started as it is. Its address is the folder's name.</p>` +
          `<div class="row2"><p id="cerr" role="alert"></p><button type="button" class="do" id="ccancel">cancel</button><button class="do yes">create and start</button></div></form>`
        : "") +
      `<div class="stats" id="stats" aria-label="what is going on, in numbers"></div>` +
      `<div class="cols" id="cols"><section class="panel"><div class="head" id="lhead">Workspaces</div><ul id="list" role="listbox" aria-label="workspaces, agents, projects and channels"></ul>` +
      `<div class="foot"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>↵</kbd> open</span><span class="wide"><kbd>tab</kbd> other column</span><span class="wide"><kbd>→</kbd> only this one</span><span id="status" role="status"></span></div></section>` +
      `<div class="side" id="side"><button type="button" class="chip" id="scope" title="show every workspace again" hidden></button>` +
      `<section class="panel need" id="need" aria-label="what needs you" hidden><div class="head"><span>Needs you</span><span class="live" id="nlive"></span></div><ul id="wait"></ul></section>` +
      `<section class="every" aria-label="recent work"><header class="ehead"><h2 id="fhead">Everything</h2><p>Recent work in all your workspaces</p><span class="live" id="live"></span><button type="button" class="mini" id="seen" hidden>mark all seen</button></header>` +
      `<div class="etools" id="etools"><div class="kinds" id="kinds" role="group" aria-label="what to show"><button type="button" data-kind="all">All</button><button type="button" data-kind="chat">Chats</button><button type="button" data-kind="run">Runs</button><button type="button" data-kind="project">Projects</button></div>` +
      `<select id="fws" aria-label="workspace"></select><label class="efind"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input id="ff" type="text" placeholder="Filter" aria-label="filter the list" autocomplete="off" spellcheck="false"></label></div>` +
      `<ul id="act"></ul></section></div></div>` +
      // "<" is escaped so no name can close the element.
      `<script type="application/json" id="data">${JSON.stringify(entries).replace(/</g, "\\u003c")}</script>` +
      `<script type="application/json" id="activity">${JSON.stringify(activity).replace(/</g, "\\u003c")}</script>` +
      `<script>${HUB_SCRIPT}</script>`,
    // The sidebar leads to the doctor, which names folders and the daemon's insides: this machine's own browser only.
    mine ? hubNav("home", await getPkgVersion()) : "",
  );
}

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
 * and remote members have their own credentials.
 */
async function withUser(req: http.IncomingMessage, trust: Trust, cu: SigninTarget | undefined): Promise<{ trust: Trust; signin?: true }> {
  if (!cu || trust.kind !== "local" || !(fromBrowser(req) || fromOutside(req))) return { trust };
  const user = cu.workspaceId ? await signedIn(req, cu.workspaceId) : null;
  return user ? { trust: { kind: "local", user } } : { trust, signin: true };
}

/** The `/w/<slug>` a path-form request came in under, else "". */
const prefixOf = (req: http.IncomingMessage, target: Target): string => (target.slug !== undefined && /^\/w\//.test(req.url ?? "") ? `/w/${target.slug}` : "");

export async function startHub(opts: HubOptions): Promise<Hub> {
  const trustOpts: TrustOptions = { trustLoopback: opts.trustLoopback !== false && !REQUIRE_PAIRING, trustNetwork: TRUST_NETWORK };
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
        // The machine's own routes answer under any name, so the page below can start the workspace from where it is.
        const machine = MACHINE_PATHS.test(target.url.pathname);
        // Someone opening the address in a browser gets a page that says so and starts it, not an error to read.
        if (!machine && opts.daemon && req.method === "GET" && !target.url.pathname.startsWith("/api/") && /text\/html/.test(req.headers.accept ?? "")) {
          return await notRunningPage(req, res, target.slug, (await trustOf(req, target.url, trustOpts)).kind === "local", port);
        }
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
        // Let in by a cookie (a signed-in user, a device, a member): on to the address with a pass, so the page's own files load too.
        const app = url.pathname.split("/")[2];
        if (app && (trust.kind !== "local" || trust.user) && (req.method === "GET" || req.method === "HEAD")) {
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
      // A daemon's own address lists its workspaces; anywhere else, the web UI's shell (public: an unpaired browser needs it to pair).
      if (!open && (url.pathname === "/" || url.pathname === "/index.html")) return await hubPage(req, res, [...bySlug.values()], trust);
      // The daemon's doctor page: this machine only; anyone else is sent to the way in.
      if (!open && opts.daemon && url.pathname === "/doctor") {
        if (trust.kind === "local") return await hubDoctorPage(res, hub);
        res.writeHead(302, { location: "/", "cache-control": "no-store" });
        return void res.end();
      }
      await serveStatic(res, opts.staticDir, url.pathname);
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
      const resolve = (slug?: string): Workspace | undefined => bySlug.get(slug ?? own ?? "")?.ws;
      const entry = { slug: own, close: () => conn.close(4404, "workspace closed") };
      sockets.add(entry);
      conn.onClose(() => sockets.delete(entry));
      // Re-checked per message: a person signed out (or removed in the cloud) loses the socket's rights with the next one.
      const recheck = async (): Promise<Trust> => {
        const g = await withUser(req, await trustOf(req, url, trustOpts, true), cu);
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
        stopGitSync();
        closeWatches();
        disposeWorkspaceBackends();
        disposeWorkspaceDevs();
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
