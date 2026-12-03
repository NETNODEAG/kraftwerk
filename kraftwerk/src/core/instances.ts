import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fsSync, { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { absolutePath, isDir, resolveWorkspace, slugFromFolder, workspaceSlug } from "../config.js";
import { selfCommand } from "./self-command.js";
import { DAEMON_PORT, daemonCall, findDaemon } from "./daemon.js";
import { currentWorkspace } from "./workspace.js";
import type { AgentSummary } from "./agents.js";
import type { ChannelSummary } from "./channels.js";
import type { ProjectHit } from "./projects.js";

/**
 * Two registries under ~/.kraftwerk, two lifecycles:
 *
 * instances/<pid>.json — ephemeral. Every running inspector writes one so
 * other local instances can discover it (the workspace switcher lists
 * running workspaces automatically, no kraftwerk.yml `switcher:` needed).
 * Registered ports are verified by probing /api/meta on read; entries
 * that stop answering are pruned, so crashes leave no ghosts.
 *
 * workspaces/<hash(root)>.json — durable. One record per workspace root that
 * ever ran the inspector on this machine, keyed by the root and never
 * pruned automatically. Everything else (name, icon, port) is derived from
 * the root's kraftwerk.yml at read time, so it is always current. A
 * project that is not running can be started again from the switcher or
 * `kraftwerk workspaces start` — that is what makes a killed UI findable.
 * The record also carries the project's agent roster (written whenever the
 * instance reads it), so the ⌘K palette can list every workspace's agents
 * from a handful of small files without probing anything.
 */

// Resolved on every use, not at import: a test swaps HOME after some module already imported this one.
const kwHome = () => path.join(os.homedir(), ".kraftwerk");
const instancesDir = () => path.join(kwHome(), "instances");
const workspacesDir = () => path.join(kwHome(), "workspaces");
/** Where the records lived before 0.49 (`kraftwerk projects`); moved over once, see migrateRegistry. */
export const legacyWorkspacesDir = () => path.join(kwHome(), "projects");
const logsDir = () => path.join(kwHome(), "logs");

interface InstanceFile {
  pid: number;
  port: number;
  startedAt: string;
  /** Absolute project root this instance serves (absent in pre-0.33 files). */
  root?: string;
  /** Where it answers, when not plain localhost:port (a daemon's workspace: <slug>.localhost:<port>). */
  url?: string;
  /** Its slug, when served by a daemon (probed at /w/<slug>/…). */
  slug?: string;
  /** Served by a daemon next to other workspaces: stopping it closes it there, never the process. */
  hub?: boolean;
}

/** Durable per-project record. The root is the key; everything else derives from it. */
export interface WorkspaceRecord {
  root: string;
  /** The workspace's address on this machine (kraftwerk.yml `slug`, else its folder name), as of its last start. */
  slug?: string;
  firstSeen: string;
  lastStarted: string;
  /** Set on clean shutdown; older than lastStarted means the last run died. */
  lastStopped?: string;
  startCount: number;
  /** Active agents, as last seen by the instance serving this root. */
  agents?: AgentSummary[];
  /** Channels, as last seen by the instance serving this root. */
  channels?: ChannelSummary[];
  /** Projects (not archived), as last seen by the instance serving this root. */
  projects?: ProjectHit[];
}

/** A verified running instance, shaped like a switcher entry. */
export interface DiscoveredInstance {
  name: string;
  url: string;
  icon?: string;
  /** kraftwerk.yml `color`, if set. */
  color?: string;
  /** True when the name comes from kraftwerk.yml (false = folder name). */
  named?: boolean;
  live: true;
  root?: string;
  /** Server process id (what to signal to stop it — unless `hub`). */
  pid: number;
  /** The kraftwerk version the instance runs. */
  version?: string;
  /** Its slug, when a daemon serves it. */
  slug?: string;
  /** Served by a daemon next to other workspaces: stopped by closing it there. */
  hub?: boolean;
}

/**
 * One workspace as the switcher shows it: a known project (running or
 * not) or a running instance the workspace registry doesn't know yet.
 */
export interface WorkspaceEntry {
  name: string;
  /** Where the inspector answers (live) or would answer once started. */
  url: string;
  icon?: string;
  /** kraftwerk.yml `color`, if set; the UI derives one from the root otherwise. */
  color?: string;
  /** True when the name comes from kraftwerk.yml, false when it is just the folder name. */
  named?: boolean;
  /** Its slug (kraftwerk.yml `slug`, else the folder name): how a daemon addresses it. */
  slug?: string;
  live: boolean;
  root?: string;
  /** Root with ~ for the home dir — what the UI prints. */
  rootLabel?: string;
  /** False when the root directory is gone (or no longer a project of its own); start is impossible. */
  exists?: boolean;
  lastStarted?: string;
  lastStopped?: string;
}

/** What this process serves, by root: one workspace for `kraftwerk ui`, several for the daemon. */
interface OwnInstance {
  port: number;
  url: string;
  file: string;
}
const own = new Map<string, OwnInstance>();

/** The workspace the caller runs in (a request, a timer), or null outside any. */
function currentRoot(): string | null {
  try {
    return currentWorkspace().root;
  } catch {
    return null;
  }
}

/** File name of a root's record: a hash of the absolute root, the same under the old and the new directory. */
export const workspaceRecordName = (root: string): string =>
  `${createHash("sha1").update(absolutePath(root)).digest("hex").slice(0, 16)}.json`;

const recordFile = (root: string): string => path.join(workspacesDir(), workspaceRecordName(root));

/** ~/… for display. */
export const tildify = (p: string): string => {
  const home = os.homedir();
  return p === home || p.startsWith(home + path.sep) ? "~" + p.slice(home.length) : p;
};

/* ---------- instances (ephemeral) ---------- */

/**
 * Write a served workspace's registry file (call once the server listens).
 * A daemon's workspaces carry their slug and address and get a file each;
 * a standalone server keeps the one `<pid>.json` it always had.
 */
export async function registerInstance(port: number, root: string, opts: { url?: string; slug?: string; hub?: boolean } = {}): Promise<void> {
  const abs = absolutePath(root);
  const file = path.join(instancesDir(), opts.hub ? `${process.pid}-${workspaceRecordName(abs)}` : `${process.pid}.json`);
  const url = opts.url ?? `http://localhost:${port}`;
  const mine: OwnInstance = { port, url, file };
  own.set(abs, mine);
  try {
    await fs.mkdir(instancesDir(), { recursive: true });
    const rec: InstanceFile = { pid: process.pid, port, startedAt: new Date().toISOString(), root: abs, ...(opts.hub ? { url, slug: opts.slug, hub: true } : {}) };
    await fs.writeFile(file, JSON.stringify(rec));
    // Closed while this wrote (an open and a close in quick succession): the file must not outlive it.
    if (own.get(abs) !== mine) await fs.unlink(file).catch(() => {});
  } catch {} // best-effort — without it discovery just won't see us
  cache = null;
  wsCache.clear();
}

/** The registry file this process wrote for a workspace it serves (it may be gone: see hub-doctor.ts). */
export const instanceFileOf = (root: string): string | undefined => own.get(absolutePath(root))?.file;

/** Where the current workspace answers, as the switcher links it (null before listen). */
export const currentInstanceUrl = (): string | null => own.get(currentRoot() ?? "")?.url ?? null;

/** Remove a served workspace's registry file — every one this process wrote when no root is given. Sync so exit handlers can call it. */
export function unregisterInstance(root?: string): void {
  const roots = root ? [absolutePath(root)] : [...own.keys()];
  for (const r of roots) {
    try {
      fsSync.unlinkSync(own.get(r)?.file ?? "");
    } catch {}
    own.delete(r);
  }
  cache = null;
  wsCache.clear();
}

/**
 * Probe one registered port: is a kraftwerk inspector answering? `probe=1`
 * tells the other side to skip its own discovery — two instances probing
 * each other's /api/meta must not recurse.
 */
async function probe(port: number, slug?: string): Promise<Omit<DiscoveredInstance, "root" | "pid"> | null> {
  // `listen(port, "localhost")` binds one address family, whichever the
  // resolver returns first (::1 on this platform), so an instance started
  // with KRAFTWERK_UI_HOST=localhost or ::1 is not on 127.0.0.1. A refused
  // connection returns at once, so the second try costs nothing when the
  // first one answers.
  return (await probeAt("127.0.0.1", port, slug)) ?? (await probeAt("[::1]", port, slug));
}

async function probeAt(host: string, port: number, slug?: string): Promise<Omit<DiscoveredInstance, "root" | "pid"> | null> {
  try {
    // A daemon's workspace answers under its slug; the path form needs no name resolution.
    const r = await fetch(`http://${host}:${port}${slug ? `/w/${slug}` : ""}/api/meta?probe=1`, {
      signal: AbortSignal.timeout(400),
    });
    if (!r.ok) return null;
    // Instances before 0.64 answer with project* names only.
    const meta = (await r.json()) as {
      version?: string;
      workspaceName?: string;
      workspaceIcon?: string;
      workspaceColor?: string;
      workspaceNamed?: boolean;
      projectName?: string;
      projectIcon?: string;
      projectColor?: string;
      projectNamed?: boolean;
    };
    if (typeof meta.version !== "string") return null; // some other app took the port
    const named = meta.workspaceNamed ?? meta.projectNamed;
    return {
      name: meta.workspaceName || meta.projectName || `localhost:${port}`,
      url: `http://localhost:${port}`,
      icon: meta.workspaceIcon || meta.projectIcon || undefined,
      color: meta.workspaceColor || meta.projectColor || undefined,
      named: typeof named === "boolean" ? named : undefined,
      version: meta.version,
      live: true,
    };
  } catch {
    return null;
  }
}

let cache: { at: number; entries: DiscoveredInstance[] } | null = null;

/** Does a process with this pid exist (also one of another user: EPERM)? */
function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * All other running instances, verified live. Cached briefly — /api/meta is
 * polled. `fresh` probes now; `readOnly` leaves the records of instances that
 * did not answer in place (doctor: a busy server is not a dead one).
 */
export async function discoverInstances(opts: { fresh?: boolean; readOnly?: boolean } = {}): Promise<DiscoveredInstance[]> {
  if (!opts.fresh && cache && Date.now() - cache.at < 5_000) return notSelf(cache.entries);
  let files: string[];
  try {
    files = await fs.readdir(instancesDir());
  } catch {
    return [];
  }
  const probed = await Promise.all(
    files
      .filter((f) => f.endsWith(".json"))
      .map(async (f) => {
        let rec: InstanceFile;
        try {
          rec = JSON.parse(await fs.readFile(path.join(instancesDir(), f), "utf8")) as InstanceFile;
        } catch {
          return null;
        }
        const found = await probe(rec.port, rec.hub ? rec.slug : undefined);
        if (!found) {
          // Stale — prune. Not while its process lives: a server too busy to answer within the probe's
          // time is not a dead one, and nothing writes its record again (it removes it itself when it closes).
          if (!opts.readOnly && !processAlive(rec.pid)) await fs.unlink(path.join(instancesDir(), f)).catch(() => {});
          return null;
        }
        return { ...found, root: rec.root, pid: rec.pid, ...(rec.hub ? { url: rec.url ?? found.url, slug: rec.slug, hub: true } : {}) } as DiscoveredInstance;
      })
  );
  const entries = probed
    .filter((e): e is DiscoveredInstance => e != null)
    .sort((a, b) => a.name.localeCompare(b.name));
  cache = { at: Date.now(), entries };
  return notSelf(entries);
}

/** Leave out the asking workspace itself (an older instance file without a root: by this process and port). */
function notSelf(entries: DiscoveredInstance[]): DiscoveredInstance[] {
  const me = currentRoot();
  const port = me ? own.get(me)?.port : undefined;
  return entries.filter((e) => (e.root ? e.root !== me : !(e.pid === process.pid && e.url === `http://localhost:${port}`)));
}

/* ---------- workspaces (durable) ---------- */

let migrated: Promise<void> | null = null;

/**
 * Records were written under ~/.kraftwerk/projects until 0.48. Copy them
 * into the new directory once per process, never overwriting a record
 * that is already there, so a machine that upgrades keeps every workspace
 * it knew. The old directory stays: an inspector of an older version may
 * still be running and reading it. forgetWorkspace drops a record from
 * both, so a forgotten workspace does not come back on the next start.
 * Best-effort like everything else in this registry.
 */
function migrateRegistry(): Promise<void> {
  return (migrated ??= (async () => {
    let legacy: string[];
    try {
      legacy = await fs.readdir(legacyWorkspacesDir());
    } catch {
      return;
    }
    try {
      await fs.mkdir(workspacesDir(), { recursive: true });
      for (const f of legacy) {
        if (!f.endsWith(".json")) continue;
        await fs.copyFile(path.join(legacyWorkspacesDir(), f), path.join(workspacesDir(), f), fsSync.constants.COPYFILE_EXCL).catch(() => {});
      }
    } catch {}
  })());
}

async function readRecord(file: string): Promise<WorkspaceRecord | null> {
  try {
    const rec = JSON.parse(await fs.readFile(file, "utf8")) as Partial<WorkspaceRecord>;
    if (typeof rec.root !== "string") return null;
    return {
      root: rec.root,
      ...(typeof rec.slug === "string" ? { slug: rec.slug } : {}),
      firstSeen: rec.firstSeen ?? rec.lastStarted ?? "",
      lastStarted: rec.lastStarted ?? rec.firstSeen ?? "",
      lastStopped: rec.lastStopped,
      startCount: rec.startCount ?? 1,
      ...(Array.isArray(rec.agents) ? { agents: rec.agents } : {}),
      ...(Array.isArray(rec.channels) ? { channels: rec.channels } : {}),
      ...(Array.isArray(rec.projects) ? { projects: rec.projects } : {}),
    };
  } catch {
    return null;
  }
}

/** Upsert the project record for a root (call on every inspector start). */
export async function registerWorkspace(root: string): Promise<void> {
  const abs = absolutePath(root);
  // Where it goes is decided now: the registry of the home this was called in, whatever HOME is by the time it writes.
  const dir = workspacesDir();
  const file = path.join(dir, workspaceRecordName(abs));
  await migrateRegistry();
  const now = new Date().toISOString();
  try {
    await fs.mkdir(dir, { recursive: true });
    const prev = await readRecord(file);
    const slug = await resolveWorkspace(abs).then(workspaceSlug, () => slugFromFolder(path.basename(abs)));
    const rec: WorkspaceRecord = {
      root: abs,
      slug,
      firstSeen: prev?.firstSeen || now,
      lastStarted: now,
      startCount: (prev?.startCount ?? 0) + 1,
      ...(prev?.agents ? { agents: prev.agents } : {}),
      ...(prev?.channels ? { channels: prev.channels } : {}),
      ...(prev?.projects ? { projects: prev.projects } : {}),
    };
    await fs.writeFile(file, JSON.stringify(rec, null, 2));
  } catch {} // best-effort, like the instance file
}

const synced = new Map<string, string>();

/**
 * Write the roster (or the channel or project list) into the workspace's record. Called
 * on every read (the UI polls it, routines tick it), so a record only
 * changes when the list did. Roots with no record (a CLI run in a project
 * that never started the inspector) are left alone.
 */
async function syncWorkspaceList<K extends "agents" | "channels" | "projects">(root: string, key: K, list: NonNullable<WorkspaceRecord[K]>): Promise<void> {
  await migrateRegistry();
  const stamp = `${root}\n${JSON.stringify(list)}`;
  if (synced.get(key) === stamp) return;
  try {
    const file = recordFile(root);
    const rec = await readRecord(file);
    if (!rec) return;
    await fs.writeFile(file, JSON.stringify({ ...rec, [key]: list }, null, 2));
    synced.set(key, stamp);
  } catch {}
}

export const syncWorkspaceAgents = (root: string, agents: AgentSummary[]): Promise<void> => syncWorkspaceList(root, "agents", agents);
export const syncWorkspaceChannels = (root: string, channels: ChannelSummary[]): Promise<void> => syncWorkspaceList(root, "channels", channels);
export const syncWorkspaceProjects = (root: string, projects: ProjectHit[]): Promise<void> => syncWorkspaceList(root, "projects", projects);

/** Stamp lastStopped on a clean stop — every workspace this process serves when no root is given. Sync so exit handlers can call it. */
export function markWorkspaceStopped(root?: string): void {
  for (const r of root ? [absolutePath(root)] : [...own.keys()]) {
    try {
      const file = recordFile(r);
      const rec = JSON.parse(fsSync.readFileSync(file, "utf8")) as WorkspaceRecord;
      rec.lastStopped = new Date().toISOString();
      fsSync.writeFileSync(file, JSON.stringify(rec, null, 2));
    } catch {}
  }
}

/** All known workspaces, most recently started first. */
export async function listWorkspaceRecords(): Promise<WorkspaceRecord[]> {
  await migrateRegistry();
  let files: string[];
  try {
    files = await fs.readdir(workspacesDir());
  } catch {
    return [];
  }
  const recs = await Promise.all(
    files.filter((f) => f.endsWith(".json")).map((f) => readRecord(path.join(workspacesDir(), f)))
  );
  return recs
    .filter((r): r is WorkspaceRecord => r != null)
    .sort((a, b) => b.lastStarted.localeCompare(a.lastStarted));
}

/** A record's slug: as registered, or (records from before 0.66) its folder name made into one. */
export const recordSlug = (r: WorkspaceRecord): string => r.slug ?? slugFromFolder(path.basename(r.root));

/** Other registered workspaces with this slug — two workspaces cannot share an address. */
export async function slugClashes(slug: string, root: string): Promise<WorkspaceRecord[]> {
  const abs = absolutePath(root);
  return (await listWorkspaceRecords()).filter((r) => r.root !== abs && recordSlug(r) === slug);
}

/** Drop a workspace record (the root itself is untouched) — from the legacy directory too, see migrateRegistry. */
export async function forgetWorkspace(root: string): Promise<boolean> {
  await migrateRegistry();
  const legacy = fs.unlink(path.join(legacyWorkspacesDir(), workspaceRecordName(root))).catch(() => {});
  try {
    await fs.unlink(recordFile(root));
    await legacy;
    return true;
  } catch {
    await legacy;
    return false;
  }
}

/**
 * Name, icon and port a root would run with right now — read from its
 * kraftwerk.yml. `exists` is false when the directory is gone or when the
 * project resolves to an ancestor (its kraftwerk.yml was removed, or it
 * sits inside another project): resolveWorkspace walks up and never fails,
 * so without this check a stale record would wear its parent's identity.
 */
async function describeRoot(
  root: string
): Promise<{ name: string; icon?: string; color?: string; named: boolean; slug: string; port: number; exists: boolean }> {
  const fallback = { name: path.basename(root), named: false, slug: slugFromFolder(path.basename(root)), port: 1981, exists: false };
  if (!(await isDir(root))) return fallback;
  try {
    const project = await resolveWorkspace(root);
    if (path.resolve(project.root) !== path.resolve(root)) return fallback;
    return {
      name: project.config.name ?? path.basename(project.root),
      named: !!project.config.name,
      slug: workspaceSlug(project),
      icon: project.config.icon || undefined,
      color: project.config.color || undefined,
      port: project.config.port ?? 1981,
      exists: true,
    };
  } catch {
    return fallback;
  }
}

/** Per asking workspace: each leaves itself out of its list. */
const wsCache = new Map<string, { at: number; entries: WorkspaceEntry[] }>();

/**
 * The switcher's view: every known project joined with the live instances,
 * plus running instances with no project record yet. The calling instance
 * itself is left out. Live entries first, then by last start. Cached like
 * discoverInstances — /api/meta is polled and this stats every root.
 */
export async function discoverWorkspaces(): Promise<WorkspaceEntry[]> {
  const me = currentRoot() ?? "";
  const hit = wsCache.get(me);
  if (hit && Date.now() - hit.at < 5_000) return hit.entries;
  const [projects, live] = await Promise.all([listWorkspaceRecords(), discoverInstances()]);
  const liveByRoot = new Map(live.filter((i) => i.root).map((i) => [i.root!, i]));
  const consumed = new Set<DiscoveredInstance>();

  const entries = (
    await Promise.all(
      projects
        .filter((p) => p.root !== me)
        .map(async (p): Promise<WorkspaceEntry> => {
          const base = { root: p.root, rootLabel: tildify(p.root), lastStarted: p.lastStarted, lastStopped: p.lastStopped };
          let running = liveByRoot.get(p.root);
          let d: Awaited<ReturnType<typeof describeRoot>> | undefined;
          if (!running) {
            d = await describeRoot(p.root);
            // A pre-0.33 inspector still serving this root registered no
            // root — match it by the port the root would use, else the
            // switcher shows the same project twice (live + stopped).
            running = live.find((i) => !i.root && i.url === `http://localhost:${d!.port}`);
          }
          if (running) {
            consumed.add(running);
            // An instance from before 0.38 answers without color/named — read them from its root.
            if (running.named === undefined) d = await describeRoot(p.root);
            return {
              ...base,
              name: running.name,
              url: running.url,
              icon: running.icon,
              color: running.color ?? d?.color,
              named: running.named ?? d?.named,
              slug: running.slug ?? recordSlug(p),
              live: true,
              exists: true,
            };
          }
          return { ...base, name: d!.name, url: `http://localhost:${d!.port}`, icon: d!.icon, color: d!.color, named: d!.named, slug: d!.slug, live: false, exists: d!.exists };
        })
    )
  ).concat(
    await Promise.all(
      live
        .filter((i) => !consumed.has(i))
        .map(async (i): Promise<WorkspaceEntry> => ({
          name: i.name,
          url: i.url,
          icon: i.icon,
          color: i.color,
          named: i.named,
          slug: i.slug,
          live: true,
          root: i.root,
          rootLabel: i.root ? tildify(i.root) : undefined,
          exists: i.root ? await isDir(i.root) : undefined,
        }))
    )
  );
  entries.sort((a, b) => {
    if (a.live !== b.live) return a.live ? -1 : 1;
    return (b.lastStarted ?? "").localeCompare(a.lastStarted ?? "") || a.name.localeCompare(b.name);
  });
  wsCache.set(me, { at: Date.now(), entries });
  return entries;
}

/* ---------- admin view ---------- */

export type WorkspaceState = "running" | "stopped" | "died" | "missing" | "orphaned";

/** A workspace with everything the admin screen shows. */
export interface WorkspaceDetail extends WorkspaceEntry {
  /** The instance answering this request. */
  current?: boolean;
  /** kraftwerk.yml present in the root itself (not inherited from an ancestor). */
  hasConfig?: boolean;
  /** The root directory itself is gone (vs. still there but no longer a project). */
  dirGone?: boolean;
  state: WorkspaceState;
  firstSeen?: string;
  startCount?: number;
  counts?: { agents: number; workflows: number; runs: number; chats: number };
}

const countDirs = async (dir: string, marker?: string): Promise<number> => {
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    const dirs = entries.filter((e) => e.isDirectory() && !e.name.startsWith("."));
    if (!marker) return dirs.length;
    const flags = await Promise.all(dirs.map((d) => fs.stat(path.join(dir, d.name, marker)).then(() => true, () => false)));
    return flags.filter(Boolean).length;
  } catch {
    return 0;
  }
};

const countEntries = async (dir: string): Promise<number> => {
  try {
    return (await fs.readdir(dir)).filter((n) => !n.startsWith(".")).length;
  } catch {
    return 0;
  }
};

/**
 * Every workspace including this one, with config presence, counts of
 * what lives in the root, and a single derived state. Not cached — the
 * admin screen polls slowly and wants fresh counts.
 */
export async function listWorkspacesDetailed(): Promise<WorkspaceDetail[]> {
  const others = await discoverWorkspaces();
  const all: WorkspaceEntry[] = [...others];
  const me = currentRoot();
  const mine = me ? own.get(me) : undefined;
  if (me && mine) {
    const d = await describeRoot(me);
    const rec = await readRecord(recordFile(me));
    all.unshift({
      name: d.name,
      icon: d.icon,
      color: d.color,
      named: d.named,
      slug: d.slug,
      url: mine.url,
      live: true,
      root: me,
      rootLabel: tildify(me),
      exists: true,
      lastStarted: rec?.lastStarted,
      lastStopped: rec?.lastStopped,
    });
  }
  return Promise.all(
    all.map(async (e): Promise<WorkspaceDetail> => {
      const current = !!me && e.root === me;
      const base: WorkspaceDetail = { ...e, current, state: e.live ? "running" : "stopped" };
      if (!e.root) return base;
      const rec = await readRecord(recordFile(e.root));
      base.firstSeen = rec?.firstSeen;
      base.startCount = rec?.startCount;
      // "missing" = the folder is gone; "orphaned" = it is still there but
      // no longer a project of its own (kraftwerk.yml removed, or it now
      // resolves to an ancestor). Both are removable from the registry.
      const dirGone = !(await isDir(e.root));
      base.dirGone = dirGone;
      if (!e.live) {
        if (dirGone) base.state = "missing";
        else if (e.exists === false) base.state = "orphaned";
        else if (!(rec?.lastStopped && rec.lastStarted && rec.lastStopped >= rec.lastStarted)) base.state = "died";
      }
      if (e.exists === false) {
        base.hasConfig = false;
        return base;
      }
      try {
        const project = await resolveWorkspace(e.root);
        base.hasConfig = !!project.configPath && path.dirname(project.configPath) === path.resolve(e.root);
        const [agents, workflows, runs, chats] = await Promise.all([
          countDirs(path.resolve(project.root, project.config.agents ?? "agents"), "agent.yml"),
          project.workflowsRoot ? countDirs(project.workflowsRoot, "workflow.yml") : Promise.resolve(0),
          countDirs(path.join(project.outputDir, "runs")),
          countEntries(path.join(project.outputDir, "chats")),
        ]);
        base.counts = { agents, workflows, runs, chats };
      } catch {
        base.hasConfig = false;
      }
      return base;
    })
  );
}

/* ---------- start a project ---------- */

export interface StartResult {
  ok: boolean;
  url?: string;
  /** True once the new inspector answered its probe within the wait. */
  live?: boolean;
  pid?: number;
  log?: string;
  error?: string;
}

/**
 * Launch `kraftwerk ui` for a root as a detached process (selfCommand:
 * the bin this process runs from), logging to ~/.kraftwerk/logs/<key>.log.
 * The reported pid is the `kraftwerk ui` supervisor, which forwards
 * SIGTERM/SIGINT to its server child, so `kill <pid>` stops the whole UI.
 * Waits up to ~5s for the new inspector to answer so callers can link
 * straight to it.
 */
export async function startWorkspace(root: string): Promise<StartResult> {
  const abs = absolutePath(root);
  const { name, port, exists } = await describeRoot(abs);
  if (!exists) return { ok: false, error: `not a project directory (missing or moved): ${abs}` };
  const url = `http://localhost:${port}`;
  if (abs === currentRoot()) return { ok: false, url, live: true, error: "that is this workspace" };

  // Already running, or the port is taken by another kraftwerk?
  cache = null;
  wsCache.clear();
  const live = await discoverInstances();
  const byRoot = live.find((i) => i.root === abs);
  if (byRoot) return { ok: true, url: byRoot.url, live: true };

  // The machine runs a daemon: it serves this workspace next to the others.
  const daemon = await findDaemon();
  if (daemon) {
    const r = await daemonCall<{ url?: string }>(daemon.port, "open", abs).catch((err: Error) => ({ ok: false, status: 0, data: { error: err.message } as { url?: string; error?: string } }));
    cache = null;
    wsCache.clear();
    return r.ok ? { ok: true, url: r.data.url, live: true, pid: daemon.pid } : { ok: false, error: r.data.error ?? `the daemon refused (${r.status})` };
  }

  const mine = own.get(currentRoot() ?? "");
  if (mine && port === mine.port) return { ok: false, url, error: `port ${port} is used by this workspace` };
  const byPort = live.find((i) => i.url === url);
  if (byPort) return { ok: false, url, error: `port ${port} is used by "${byPort.name}"` };

  let log: string | undefined;
  let stdio: ("ignore" | number)[] = ["ignore", "ignore", "ignore"];
  try {
    await fs.mkdir(logsDir(), { recursive: true });
    log = path.join(logsDir(), workspaceRecordName(abs).replace(/\.json$/, ".log"));
    const fd = fsSync.openSync(log, "a");
    fsSync.writeSync(fd, `\n--- ${new Date().toISOString()} start ${name} (${abs}) ---\n`);
    stdio = ["ignore", fd, fd];
  } catch {}

  const { cmd, args } = selfCommand(["ui"]);
  let child: ReturnType<typeof spawn>;
  try {
    const env = { ...process.env };
    delete env.KRAFTWERK_UI_SUPERVISED; // the new one runs its own supervisor
    child = spawn(cmd, args, { cwd: abs, detached: true, stdio, env });
    child.unref();
  } catch (err) {
    return { ok: false, url, log, error: (err as Error).message };
  }
  if (typeof stdio[1] === "number") {
    try {
      fsSync.closeSync(stdio[1]);
    } catch {}
  }

  let exited: string | null = null;
  child.once("exit", (code, signal) => {
    exited = signal ? `killed by ${signal}` : `exited with code ${code}`;
  });
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 300));
    if (exited) return { ok: false, url, pid: child.pid, log, error: `kraftwerk ui ${exited}` };
    if (await probe(port)) {
      cache = null;
      wsCache.clear();
      return { ok: true, url, live: true, pid: child.pid, log };
    }
  }
  return { ok: true, url, live: false, pid: child.pid, log };
}

/* ---------- stop a project ---------- */

/**
 * Stop a running workspace. A daemon's workspace is closed there — the
 * daemon and every other workspace in it keep running. A standalone one
 * gets SIGTERM to its server process, which unregisters, stamps
 * lastStopped and exits; the `kraftwerk ui` supervisor follows. Matched by
 * root, or by url for instances from older versions that registered no
 * root. Waits up to ~5s for it to go quiet.
 */
export async function stopWorkspace(target: { root?: string; url?: string }): Promise<{ ok: boolean; error?: string }> {
  if (target.root && absolutePath(target.root) === currentRoot()) {
    return { ok: false, error: "that is this workspace — stop it from its own terminal or pid" };
  }
  cache = null;
  wsCache.clear();
  const live = await discoverInstances();
  const inst = live.find((i) => (target.root && i.root === absolutePath(target.root)) || (target.url && i.url === target.url));
  if (!inst) return { ok: false, error: "not running" };
  if (inst.hub && inst.root) {
    const port = Number(new URL(inst.url).port) || DAEMON_PORT;
    const r = await daemonCall(port, "close", inst.root).catch((err: Error) => ({ ok: false, status: 0, data: { error: err.message } }));
    cache = null;
    wsCache.clear();
    return r.ok ? { ok: true } : { ok: false, error: r.data.error ?? `the daemon refused (${r.status})` };
  }
  try {
    process.kill(inst.pid, "SIGTERM");
  } catch (err) {
    return { ok: false, error: `could not signal pid ${inst.pid}: ${(err as Error).message}` };
  }
  const port = Number(new URL(inst.url).port);
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 250));
    if (!(await probe(port))) {
      cache = null;
      wsCache.clear();
      return { ok: true };
    }
  }
  return { ok: false, error: `pid ${inst.pid} still answers on ${inst.url} after 5s` };
}
