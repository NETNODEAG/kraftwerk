import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { listChats } from "../core/chat/sessions.js";
import { daemonLogPath, readDaemonFile } from "../core/daemon.js";
import { discoverInstances, instanceFileOf, listWorkspaceRecords, recordSlug, registerInstance, tildify } from "../core/instances.js";
import { absolutePath, cloudIncluded, configAt, usersMode, type WorkspaceConfig } from "../config.js";
import { git, withoutCredentials } from "../core/git.js";
import { cloudStatus, hostingFor } from "./cloud.js";
import type { Hub, OpenWorkspace } from "./server.js";
import { getDiskVersion, getPkgVersion } from "./version.js";

/**
 * The daemon looking at itself: what `http://kraftwerk.localhost:<port>/doctor`
 * shows (the doctor screen of the web UI, web/src/doctor.tsx) and hub.doctor answers. For the questions
 * "which kraftwerk runs here, from where, and is it well", and "what does it
 * know of each workspace" — the things that are otherwise spread over
 * `kraftwerk daemon status`, `kraftwerk workspaces list`, the daemon file,
 * the registry under ~/.kraftwerk and the log.
 *
 * - `daemon`: the process (pid, uptime, memory, how long its event loop was
 *   held up), the code it runs (version, folder, source or build), what is
 *   on disk there now, the `kraftwerk` a shell would find, node, who starts
 *   it again, the cloud.
 * - `workspaces`: every one this machine knows. A workspace is a folder;
 *   it is `running` while a kraftwerk serves it — this daemon, or a server
 *   of its own (`kraftwerk ui --standalone`) — and only then has an
 *   address, firing routines and git sync. The ones this daemon serves come
 *   with how fast they answer, their chats and whether the registry lists
 *   them; the others with when they last ran.
 * - `checks`: what follows from the two, each with what to do about it.
 * - `log`: the end of the daemon log.
 *
 * This machine only (the routes are `access: local`): it names folders.
 */
export type DoctorLevel = "ok" | "info" | "warn" | "fail";

export interface DoctorCheck {
  level: DoctorLevel;
  label: string;
  detail?: string;
  /** What the page can do about it: write the registry records again (hub.repair). */
  fix?: "registry";
}

export interface DoctorWorkspace {
  name: string;
  slug: string;
  root: string;
  rootLabel: string;
  /** running: a kraftwerk serves it; stopped: nothing does (no address, no routines); missing: its folder is gone. */
  state: "running" | "stopped" | "missing";
  /** Running: who serves it — this daemon, or a server of its own. */
  served?: "daemon" | "standalone";
  /** Running: where it answers, and its own port when the daemon also listens there. */
  url?: string;
  aliasPort?: number;
  /** Served here: how long /api/meta took from the daemon to itself, or the error. */
  answerMs?: number;
  answerError?: string;
  /** Served here: whether ~/.kraftwerk/instances lists it (the CLI, the desktop app and the switcher read that). */
  registered?: boolean;
  chats?: number;
  working?: number;
  waiting?: number;
  lastActive?: string;
  /** Why its kraftwerk.yml does not load. */
  configError?: string;
  lastStarted?: string;
  lastStopped?: string;
  /**
   * kraftwerk cloud: connected — this daemon is connected and lists it there;
   * ready — it would be listed, but is not now (not running here, or the
   * daemon is not connected); off — its kraftwerk.yml leaves it out
   * (`cloud.enabled: false`). Absent when its kraftwerk.yml does not load.
   */
  cloud?: "connected" | "ready" | "off";
  /** People sign in with their kraftwerk cloud account (`users.mode: cloud`). */
  cloudSignIn?: boolean;
  /**
   * Where its git remote is: kraftwerk — its own repository in kraftwerk
   * cloud (kraftwerk sync); custom — another provider (`remote`, without
   * credentials); none — no remote, or no repository. `sync` says whether
   * the workspace syncs with it (kraftwerk.yml `git:`).
   */
  git?: { hosting: "kraftwerk" | "custom" | "none"; remote?: string; sync: boolean };
}

export interface HubDoctor {
  at: string;
  daemon: {
    pid: number;
    port: number;
    /** A daemon (every workspace by slug) or a standalone `kraftwerk ui`. */
    daemon: boolean;
    startedAt: string;
    /** The version this process loaded, and the one in its folder now (an update not yet restarted into). */
    version: string;
    diskVersion: string;
    /** The package folder it runs from; `source` when that is a checkout run through tsx. */
    codeRoot: string;
    source: boolean;
    /** The `kraftwerk` first on this process's PATH: its package folder and version, when it can be read. */
    cli?: { bin: string; root?: string; version?: string };
    node: string;
    nodePath: string;
    platform: string;
    arch: string;
    /** An Intel node on an Apple chip. */
    rosetta: boolean;
    rssMb: number;
    /** The longest the event loop was held up since the last look, and the mean, in ms. */
    loopMaxMs: number;
    loopMeanMs: number;
    /** The supervisor that starts it again when it exits, if one is around it. */
    supervisor?: number;
    /** Whether the login item is installed (macOS LaunchAgent). */
    loginItem: boolean;
    /** ~/.kraftwerk/daemon.json: the pid it names (other commands find the daemon by it). */
    filePid?: number;
    logPath: string;
    cloud: { state: string; url: string; error?: string; account?: string | null; machine?: string };
  };
  workspaces: DoctorWorkspace[];
  checks: DoctorCheck[];
  log: string[];
}

/** A registry probe gives up after this long (core/instances.ts probeAt). */
const PROBE_MS = 400;
const LOG_LINES = 40;
const LOGIN_PLIST = "ch.netnode.kraftwerk.daemon.plist";

// From the first look on: how long the event loop was held up between two looks.
let loop: ReturnType<typeof monitorEventLoopDelay> | undefined;
const startedAt = new Date(Date.now() - process.uptime() * 1000).toISOString();

const codeRoot = (): string => fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");

/** The `kraftwerk` a command would run: the first on PATH, followed to its package. */
async function cliOnPath(): Promise<HubDoctor["daemon"]["cli"]> {
  for (const dir of (process.env.PATH ?? "").split(path.delimiter).filter(Boolean)) {
    const bin = path.join(dir, "kraftwerk");
    try {
      const real = await fs.realpath(bin);
      // <package>/bin/kraftwerk.js
      const root = path.dirname(path.dirname(real));
      const pkg = JSON.parse(await fs.readFile(path.join(root, "package.json"), "utf8").catch(() => "{}")) as { version?: string; name?: string };
      return pkg.version ? { bin, root, version: pkg.version } : { bin };
    } catch {}
  }
  return undefined;
}

async function logTail(): Promise<string[]> {
  try {
    const fh = await fs.open(daemonLogPath(), "r");
    try {
      const { size } = await fh.stat();
      const start = Math.max(0, size - 16 * 1024);
      const buf = Buffer.alloc(size - start);
      await fh.read(buf, 0, buf.length, start);
      return buf.toString("utf8").split("\n").filter(Boolean).slice(-LOG_LINES);
    } finally {
      await fh.close();
    }
  } catch {
    return [];
  }
}

/**
 * The daemon log from byte `from` on, for a page that follows it: the text
 * of whole lines only, and where to ask next. Without `from` (or with one
 * past the end: the log was cut or replaced) the last lines.
 */
export async function logSince(from?: number): Promise<{ text: string; next: number }> {
  const TAIL = 16 * 1024, MOST = 256 * 1024;
  try {
    const fh = await fs.open(daemonLogPath(), "r");
    try {
      const { size } = await fh.stat();
      const fresh = from === undefined || !Number.isFinite(from) || from < 0 || from > size;
      const start = fresh ? Math.max(0, size - TAIL) : Math.max(from!, size - MOST);
      const buf = Buffer.alloc(size - start);
      await fh.read(buf, 0, buf.length, start);
      let text = buf.toString("utf8");
      // A tail begins inside a line; a line still being written waits for the next ask.
      if (fresh && start > 0) text = text.slice(text.indexOf("\n") + 1);
      const end = text.lastIndexOf("\n") + 1;
      return { text: text.slice(0, end), next: size - Buffer.byteLength(text.slice(end)) };
    } finally {
      await fh.close();
    }
  } catch {
    return { text: "", next: 0 };
  }
}

const exists = (p: string): Promise<boolean> => fs.access(p).then(() => true, () => false);

/** A workspace's cloud and git, read from its folder: the same for one that runs and one that does not. */
async function linksOf(root: string, config: WorkspaceConfig | undefined, here: boolean): Promise<Pick<DoctorWorkspace, "cloud" | "cloudSignIn" | "git">> {
  if (!config) return {};
  const sync = !!config.git && config.git.enabled !== false;
  const r = await git(["remote", "get-url", config.git?.remote ?? "origin"], root).catch(() => null);
  const url = r?.ok && r.stdout.trim() ? withoutCredentials(r.stdout.trim()) : undefined;
  const hosting = hostingFor(config.id, url);
  return {
    cloud: !cloudIncluded(config) ? "off" : here && cloudStatus().state === "connected" ? "connected" : "ready",
    ...(usersMode(config) === "cloud" ? { cloudSignIn: true } : {}),
    // Shown without scheme and user: bitbucket.org/TEAM/repo.git
    git: { hosting, ...(url && hosting === "custom" ? { remote: url.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/^[^@/]+@/, "").replace(":", "/") } : {}), sync },
  };
}

async function openWorkspace(hub: Hub, o: OpenWorkspace): Promise<DoctorWorkspace> {
  const out: DoctorWorkspace = { name: o.name, slug: o.slug, root: o.root, rootLabel: tildify(o.root), state: "running", served: "daemon", url: o.url, ...(o.aliasPort ? { aliasPort: o.aliasPort } : {}) };
  // As the registry's probe asks, from this process to itself: what a `kraftwerk workspaces list` would wait for.
  const t = performance.now();
  try {
    const r = await fetch(`http://127.0.0.1:${hub.port}${hub.daemon ? `/w/${o.slug}` : ""}/api/meta?probe=1`, { signal: AbortSignal.timeout(5000) });
    if (r.ok) out.answerMs = Math.round(performance.now() - t);
    else out.answerError = `HTTP ${r.status}`;
  } catch (err) {
    out.answerError = (err as Error).name === "TimeoutError" ? "no answer in 5 s" : (err as Error).message;
  }
  await o.registered;
  const file = o.ws.run(() => instanceFileOf(o.root));
  out.registered = !!file && (await exists(file));
  const chats = await o.ws.run(() => listChats()).catch(() => []);
  out.chats = chats.length;
  out.working = chats.filter((c) => c.busy).length;
  out.waiting = chats.filter((c) => c.awaitingApproval).length;
  const last = chats.reduce<string | undefined>((at, c) => (!at || c.updatedAt > at ? c.updatedAt : at), undefined);
  if (last) out.lastActive = last;
  const config = await configAt(o.root).catch((err: Error) => void (out.configError = err.message.split("\n")[0]));
  Object.assign(out, await linksOf(o.root, config ?? undefined, hub.daemon));
  return out;
}

export async function hubDoctor(hub: Hub): Promise<HubDoctor> {
  loop ??= (() => {
    const h = monitorEventLoopDelay({ resolution: 20 });
    h.enable();
    return h;
  })();
  const open = hub.list();
  const [version, diskVersion, cli, file, records, log, opened, instances] = await Promise.all([
    getPkgVersion(),
    getDiskVersion(),
    cliOnPath(),
    readDaemonFile().catch(() => null),
    listWorkspaceRecords().catch(() => []),
    logTail(),
    Promise.all(open.map((o) => openWorkspace(hub, o))),
    // Servers of their own on this machine (read only: looking must not prune anything).
    discoverInstances({ readOnly: true }).catch(() => []),
  ]);
  const alone = new Map(instances.filter((i) => i.root && !i.hub).map((i) => [i.root!, i]));
  const here = new Set(open.map((o) => o.root));
  const others: DoctorWorkspace[] = await Promise.all(
    records
      .filter((r) => !here.has(r.root))
      .map(async (r): Promise<DoctorWorkspace> => {
        const there = await exists(r.root);
        const config = there ? await configAt(r.root).catch(() => undefined) : undefined;
        const own = there ? alone.get(r.root) : undefined;
        const links = there ? await linksOf(r.root, config, false) : {};
        if (own) return { name: own.name, slug: recordSlug(r), root: r.root, rootLabel: tildify(r.root), state: "running", served: "standalone", url: own.url, ...(r.lastStarted ? { lastStarted: r.lastStarted } : {}), ...links };
        return {
          name: config?.name || path.basename(r.root),
          slug: recordSlug(r),
          root: r.root,
          rootLabel: tildify(r.root),
          state: there ? "stopped" : "missing",
          ...(r.lastStarted ? { lastStarted: r.lastStarted } : {}),
          ...(r.lastStopped ? { lastStopped: r.lastStopped } : {}),
          ...links,
        };
      }),
  );
  const byName = (a: DoctorWorkspace, b: DoctorWorkspace) => a.name.localeCompare(b.name);
  const workspaces = [...opened.sort(byName), ...["running", "stopped", "missing"].flatMap((state) => others.filter((w) => w.state === state).sort(byName))];

  const root = codeRoot();
  const source = import.meta.url.endsWith(".ts");
  const rosetta = process.platform === "darwin" && process.arch === "x64" && /apple/i.test(os.cpus()[0]?.model ?? "");
  const loopMaxMs = Math.round(loop.max / 1e6);
  const loopMeanMs = Math.round((loop.mean || 0) / 1e6);
  loop.reset();
  const supervisor = Number(process.env.KRAFTWERK_SUPERVISOR_PID) || undefined;
  const loginItem = process.platform === "darwin" && (await exists(path.join(os.homedir(), "Library", "LaunchAgents", LOGIN_PLIST)));
  const cloud = cloudStatus();

  const checks: DoctorCheck[] = [];
  const say = (level: DoctorLevel, label: string, detail?: string, fix?: DoctorCheck["fix"]) => checks.push({ level, label, ...(detail ? { detail } : {}), ...(fix ? { fix } : {}) });
  // Which kraftwerk this is.
  if (diskVersion && diskVersion !== version) say("warn", `runs ${version}, its folder holds ${diskVersion}`, "restart the daemon to run what is installed: `kraftwerk daemon restart`");
  else say("ok", `kraftwerk ${version}`, source ? `from source (tsx) in ${tildify(root)}` : `installed in ${tildify(root)}`);
  if (cli?.root && absolutePath(cli.root) !== absolutePath(root))
    say("warn", "the `kraftwerk` command is another install than the one running", `${tildify(cli.root)}${cli.version ? ` (${cli.version})` : ""} — \`kraftwerk daemon start\` and \`restart\`, and the login item, start that one, not ${tildify(root)}`);
  else if (!cli) say("info", "no `kraftwerk` on this process's PATH", "the daemon was started by a path; a shell may still have one");
  if (rosetta) say("warn", `node ${process.versions.node} runs under Rosetta`, `${process.execPath} is an Intel build on an Apple chip: slower, and tools it starts run translated too`);
  else say("ok", `node ${process.versions.node}`, `${process.arch} · ${process.execPath}`);
  // Who finds it, and who brings it back.
  if (hub.daemon) {
    if (!file) say("fail", "no daemon file", "~/.kraftwerk/daemon.json is missing: `kraftwerk daemon status` and `kraftwerk ui` do not find this daemon");
    else if (file.pid !== process.pid) say("fail", `the daemon file names pid ${file.pid}, this is ${process.pid}`, "other commands look for the daemon under that pid; `kraftwerk daemon restart` writes it again");
    if (supervisor) say("ok", `supervised by pid ${supervisor}`, "started again when it exits");
    else say("info", "not supervised", `nothing starts it again when it exits${loginItem ? "; the login item starts the installed `kraftwerk` at the next login" : ""}`);
    if (!loginItem && process.platform === "darwin") say("info", "no login item", "`kraftwerk daemon install` starts the daemon at login");
  }
  // Is it well.
  if (loopMaxMs > PROBE_MS) say("warn", `was held up for ${loopMaxMs} ms`, `longer than a registry probe waits (${PROBE_MS} ms): while it lasts, pages hang and \`kraftwerk workspaces list\` may show workspaces as stopped`);
  else say("ok", "answers promptly", `held up for at most ${loopMaxMs} ms since the last look`);
  const slow = opened.filter((w) => (w.answerMs ?? 0) > PROBE_MS || w.answerError);
  for (const w of slow) say("warn", `${w.name} ${w.answerError ? `does not answer: ${w.answerError}` : `took ${w.answerMs} ms to answer`}`, `a registry probe waits ${PROBE_MS} ms`);
  // The registry: what everything outside this process believes.
  const unlisted = opened.filter((w) => !w.registered);
  if (unlisted.length)
    say("fail", `${unlisted.length} running workspace${unlisted.length === 1 ? " is" : "s are"} missing from the registry`, `${unlisted.map((w) => w.name).join(", ")} — the CLI, the desktop app and the workspace switcher show ${unlisted.length === 1 ? "it" : "them"} as not running`, "registry");
  else if (opened.length) say("ok", `the registry lists all ${opened.length} running workspace${opened.length === 1 ? "" : "s"}`);
  for (const w of opened.filter((w) => w.configError)) say("fail", `${w.name}: kraftwerk.yml does not load`, w.configError);
  // Two folders, one address.
  const slugs = new Map<string, DoctorWorkspace[]>();
  for (const w of workspaces.filter((w) => w.state !== "missing")) slugs.set(w.slug, [...(slugs.get(w.slug) ?? []), w]);
  for (const [slug, same] of slugs) if (same.length > 1) say("warn", `slug ${slug} is used by ${same.length} workspaces`, `${same.map((w) => w.rootLabel).join(", ")} — only one can run in the daemon at a time; set \`slug:\` in one kraftwerk.yml`);
  const missing = workspaces.filter((w) => w.state === "missing");
  if (missing.length) say("info", `${missing.length} known workspace${missing.length === 1 ? "'s folder is" : "s' folders are"} gone`, `${missing.map((w) => w.rootLabel).join(", ")} — \`kraftwerk workspaces forget <folder>\``);
  if (cloud.state === "error") say("warn", "cloud: not reachable", cloud.error ?? cloud.url);
  else if (cloud.state === "off") say("info", "cloud: off", cloud.reason);
  else say("ok", `cloud: ${cloud.state}`, `${cloud.url}${cloud.account ? ` · claimed by ${cloud.account}` : ""}`);

  const rank = { fail: 0, warn: 1, info: 2, ok: 3 };
  checks.sort((a, b) => rank[a.level] - rank[b.level]);
  return {
    at: new Date().toISOString(),
    daemon: {
      pid: process.pid,
      port: hub.port,
      daemon: hub.daemon,
      startedAt,
      version,
      diskVersion,
      codeRoot: root,
      source,
      ...(cli ? { cli } : {}),
      node: process.versions.node,
      nodePath: process.execPath,
      platform: `${process.platform} ${os.release()}`,
      arch: process.arch,
      rosetta,
      rssMb: Math.round(process.memoryUsage.rss() / 1048576),
      loopMaxMs,
      loopMeanMs,
      ...(supervisor ? { supervisor } : {}),
      loginItem,
      ...(file ? { filePid: file.pid } : {}),
      logPath: tildify(daemonLogPath()),
      cloud: { state: cloud.state, url: cloud.url, ...(cloud.error ? { error: cloud.error } : {}), ...(cloud.account !== undefined ? { account: cloud.account } : {}), ...(cloud.machine ? { machine: cloud.machine } : {}) },
    },
    workspaces,
    checks,
    log,
  };
}

/** Write the registry record of every workspace served here again; says how many were missing. */
export async function repairRegistry(hub: Hub): Promise<{ written: number }> {
  let written = 0;
  for (const o of hub.list()) {
    await o.registered;
    const file = o.ws.run(() => instanceFileOf(o.root));
    if (file && (await exists(file))) continue;
    o.registered = o.ws.run(() => registerInstance(o.aliasPort ?? hub.port, o.root, hub.daemon ? { hub: true, slug: o.slug, url: o.url } : {})).catch(() => {});
    await o.registered;
    written++;
  }
  return { written };
}
