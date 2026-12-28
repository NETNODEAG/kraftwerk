import { randomInt } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parse } from "yaml";
import { readParsed } from "./core/file-cache.js";
import { replaceFile } from "./core/replace-file.js";

/**
 * Project resolution + optional project config.
 *
 * `kraftwerk.yml` at the project root is both the config file and the
 * root marker, so every CLI command works from any subdirectory. Without
 * it, the walk-up falls back to the first ancestor containing a workflows
 * root (src/workflows/ or workflows/), then to the first .git directory,
 * then to the starting cwd.
 *
 * All fields are optional — a valid kraftwerk.yml may be empty:
 *
 *   id: ws_k3f9x2m7q1          # the workspace's identity across machines and clones (committed; `kraftwerk init` writes it)
 *   name: my-project           # display name (inspector header, "environment")
 *   icon: "⚡"                  # emoji shown as inspector favicon
 *   color: "#c2410c"           # accent for this workspace in the switcher (default: derived from the root)
 *   slug: team-blau            # this workspace's address (team-blau.localhost); default: the folder name
 *   port: 1981                 # port `kraftwerk ui` listens on
 *   workflows: src/workflows   # workflows root, relative to the file
 *   output: output             # run-artifact directory, relative to the file
 *   knowledge: knowledge       # OKF knowledge-bundle root, relative to the file
 *   agents: agents             # agent-definition root, relative to the file
 *   skills: skills             # workspace skill root, relative to the file
 *   switcher:                  # other kraftwerk workspaces, linked from the header dropdown
 *     - name: other space
 *       url: https://localhost:1985
 *       icon: "🛰"              # optional emoji shown next to the entry
 *   git:                       # workspace git sync (absent = off, bare key = on with defaults)
 *     remote: origin
 *     interval: 300            # seconds between background fetches
 *     autosync: pull           # off | pull | push | sync (push = pull, then push what is committed; sync = commit what changed too)
 *   repos:                     # git repositories the agents work on (absent = off, bare key = on)
 *     root: kraftwerk-data/repos   # where clones land, relative to the file. Default: repos
 *   vibeables:                 # small apps built live in a chat, rendered in the inspector (absent = off, bare key = on)
  *     root: apps               # one folder per app, part of the workspace. Default: kraftwerk-data/vibeables
 *   projects:                  # goal-scoped folders (brief, systems of record, links) that chats work in (absent = off, bare key = on)
 *     root: kraftwerk-data/projects   # one folder per project, part of the workspace. Default: kraftwerk-data/projects
 *   cloud:                     # the machine's kraftwerk cloud record lists this workspace — `enabled: false` leaves it out
 *     enabled: false           # a per-workspace veto; the machine's switch is `kraftwerk cloud on|off` (~/.kraftwerk/cloud.json)
 *   # No key here: the daemon registers the MACHINE (its relay id) and `kraftwerk login` claims it.
 *   # `url` and `interval` are deprecated: the cloud's origin is the machine's (cloud.json / KRAFTWERK_CLOUD_URL).
 *   users:                     # who works here (see UsersConfig)
 *     mode: cloud              # local (default): this machine's handle · cloud: sign in with a kraftwerk cloud account
 */

/** Stable, versionless URL of the workflow JSON schema (editor validation). */
export const SCHEMA_URL =
  "https://raw.githubusercontent.com/NETNODEAG/kraftwerk/main/kraftwerk/schema/workflow.schema.json";

/** Stable, versionless URL of the kraftwerk.yml JSON schema (editor validation). */
export const CONFIG_SCHEMA_URL =
  "https://raw.githubusercontent.com/NETNODEAG/kraftwerk/main/kraftwerk/schema/kraftwerk.schema.json";

export const CONFIG_FILENAMES = ["kraftwerk.yml", "kraftwerk.yaml"];

const WORKFLOW_ROOT_CANDIDATES = ["src/workflows", "workflows"];

/**
 * Git sync for the workspace. The synced paths are not configurable: they
 * are the roots this file already declares (workflows, knowledge, agents,
 * skills, ...), README.md and kraftwerk.yml itself. Commits stay manual; the
 * interval fetches, pulls when `autosync` allows it, and pushes only with `autosync: push`.
 */
/**
 * A remote or branch name kraftwerk will hand to git as a positional
 * argument. Git reads a leading dash as an option ("--upload-pack=<cmd>"
 * runs a command), so such values are refused wherever they enter — config
 * load, settings API — and the git calls add --end-of-options as well.
 */
export function isSafeGitName(value: string): boolean {
  return value.length > 0 && !value.startsWith("-") && !/[\s\x00-\x1f]/.test(value);
}

export interface GitConfig {
  /** false keeps the block but turns the feature off. Default: true. */
  enabled?: boolean;
  /** Remote to fetch, pull and push. Default: origin. */
  remote?: string;
  /** Branch to sync. Default: whatever is checked out. */
  branch?: string;
  /** Seconds between background fetches. 0 disables the timer. Default: 300. */
  interval?: number;
  /** off = fetch only. pull = also fast-forward when behind and clean. push = pull, and push commits that are ahead. Default: pull. */
  autosync?: "off" | "pull" | "push" | "sync";
}

/**
 * Repositories: git clones the agents work on, kept under one root inside
 * the project so every agent finds them at a known path. The root is never
 * synced by the workspace git and should be git-ignored.
 */
export interface ReposConfig {
  /** false keeps the block but turns the feature off. Default: true. */
  enabled?: boolean;
  /** Where clones land, relative to the project root. Default: repos */
  root?: string;
}

/** Where clones land when `repos.root` is not set. */
export const REPOS_DEFAULT_ROOT = "repos";

/**
 * Absolute repos root when the feature is on, undefined otherwise. The one
 * place that reads the block, so the sync exclude, the doctor check, the
 * settings save and the module itself cannot disagree.
 */
export function reposRootFor(project: ResolvedWorkspace): string | undefined {
  const r = project.config.repos;
  if (!r || r.enabled === false) return undefined;
  return path.resolve(project.root, r.root ?? REPOS_DEFAULT_ROOT);
}

/**
 * Vibeables: small applications the user builds live with an agent — a chat
 * with a preview pane. Each is one folder under the root, plain files the
 * inspector serves (or a dev command it runs). The root is part of the
 * workspace and synced by the workspace git like agents and knowledge.
 */
export interface VibeablesConfig {
  /** false keeps the block but turns the feature off. Default: true. */
  enabled?: boolean;
  /** Where the apps live, relative to the project root. Default: kraftwerk-data/vibeables */
  root?: string;
}

/** Where vibeables live when `vibeables.root` is not set. */
export const VIBEABLES_DEFAULT_ROOT = "kraftwerk-data/vibeables";

/** Absolute vibeables root when the feature is on, undefined otherwise. */
export function vibeablesRootFor(project: ResolvedWorkspace): string | undefined {
  const v = project.config.vibeables;
  if (!v || v.enabled === false) return undefined;
  return path.resolve(project.root, v.root ?? VIBEABLES_DEFAULT_ROOT);
}

/**
 * Projects: a goal with everything the agents need to reach it in one
 * folder — a brief, the systems of record where the truth lives, and links
 * to the workspace's knowledge, vibeables, repositories, workflows and
 * agents. Each is one folder under the root; part of the workspace and
 * synced by the workspace git like agents and knowledge.
 */
export interface ProjectsConfig {
  /** false keeps the block but turns the feature off. Default: true. */
  enabled?: boolean;
  /** Where the projects live, relative to the project root. Default: kraftwerk-data/projects */
  root?: string;
}

/** Where projects live when `projects.root` is not set. */
export const PROJECTS_DEFAULT_ROOT = "kraftwerk-data/projects";

/** Absolute projects root when the feature is on, undefined otherwise. */
export function projectsRootFor(project: ResolvedWorkspace): string | undefined {
  const p = project.config.projects;
  if (!p || p.enabled === false) return undefined;
  return path.resolve(project.root, p.root ?? PROJECTS_DEFAULT_ROOT);
}

/**
 * Contacts, places and events: the workspace's own records of who, where
 * and when — one Markdown file with YAML frontmatter per entry under the
 * kind's root, so humans, agents and projects can reference them reliably
 * (`contact:anna-meier`). Three features with one shape, each switched on
 * by its own block; part of the workspace and synced by the workspace git.
 */
export interface EntitiesConfig {
  /** false keeps the block but turns the feature off. Default: true. */
  enabled?: boolean;
  /** Where the files live, relative to the project root. Default: kraftwerk-data/<kind> */
  root?: string;
}

export const ENTITY_KINDS = ["contacts", "places", "events"] as const;

/**
 * Boards: the work as columns of tasks, one folder per task (task.md, log.md,
 * files) under a board folder — inside a project (projects/<p>/boards/) or
 * at the workspace level under the boards root. Part of the workspace and
 * synced by the workspace git; agents are woken by events on this machine.
 */
export interface BoardsConfig {
  /** false keeps the block but turns the feature off. Default: true. */
  enabled?: boolean;
  /** Where the workspace boards live, relative to the project root. Default: kraftwerk-data/boards */
  root?: string;
  /** Default columns for boards that name none (slugs or {slug, label, limit, done, review}). Default: draft, todo, progress, review, done. */
  columns?: unknown;
}

export const BOARDS_DEFAULT_ROOT = "kraftwerk-data/boards";

/** Absolute workspace boards root when the feature is on, undefined otherwise. */
export function boardsRootFor(project: ResolvedWorkspace): string | undefined {
  const b = project.config.boards;
  if (!b || b.enabled === false) return undefined;
  return path.resolve(project.root, b.root ?? BOARDS_DEFAULT_ROOT);
}
export type EntityKind = (typeof ENTITY_KINDS)[number];

/**
 * Presentations: slide decks as folders (deck.md, assets/, exports/) under a
 * project (projects/<p>/presentations/) or the workspace root below. Part of
 * the workspace and synced by the workspace git.
 */
export interface PresentationsConfig {
  /** false keeps the block but turns the feature off. Default: true. */
  enabled?: boolean;
  /** Where the workspace decks (and templates/) live, relative to the project root. Default: kraftwerk-data/presentations */
  root?: string;
}

export const PRESENTATIONS_DEFAULT_ROOT = "kraftwerk-data/presentations";

/** Absolute workspace presentations root when the feature is on, undefined otherwise. */
export function presentationsRootFor(project: ResolvedWorkspace): string | undefined {
  const b = project.config.presentations;
  if (!b || b.enabled === false) return undefined;
  return path.resolve(project.root, b.root ?? PRESENTATIONS_DEFAULT_ROOT);
}

/**
 * Whiteboards: free canvases of notes, shapes and connectors as folders
 * (whiteboard.json, exports/) under a project (projects/<p>/whiteboards/)
 * or the workspace root below. Part of the workspace and synced by the
 * workspace git.
 */
export interface WhiteboardsConfig {
  /** false keeps the block but turns the feature off. Default: true. */
  enabled?: boolean;
  /** Where the workspace whiteboards live, relative to the project root. Default: kraftwerk-data/whiteboards */
  root?: string;
}

export interface TerminalConfig {
  /** Default: true when the block exists. */
  enabled?: boolean;
}

/** Whether the workspace has the terminal switched on (whose it is: server/terminal-access.ts). */
export const terminalOn = (config: WorkspaceConfig | undefined): boolean => !!config?.terminal && config.terminal.enabled !== false;

export const WHITEBOARDS_DEFAULT_ROOT = "kraftwerk-data/whiteboards";

/** Absolute workspace whiteboards root when the feature is on, undefined otherwise. */
export function whiteboardsRootFor(project: ResolvedWorkspace): string | undefined {
  const b = project.config.whiteboards;
  if (!b || b.enabled === false) return undefined;
  return path.resolve(project.root, b.root ?? WHITEBOARDS_DEFAULT_ROOT);
}

/** Where a kind's files live when its `root` is not set. */
export const entityDefaultRoot = (kind: EntityKind): string => `kraftwerk-data/${kind}`;

/** Absolute root of a kind when its feature is on, undefined otherwise. */
export function entitiesRootFor(project: ResolvedWorkspace, kind: EntityKind): string | undefined {
  const e = project.config[kind];
  if (!e || e.enabled === false) return undefined;
  return path.resolve(project.root, e.root ?? entityDefaultRoot(kind));
}

/**
 * kraftwerk.yml `cloud:` — since the cloud knows machines (core/cloud.ts,
 * server/cloud.ts), this block only vetoes: `enabled: false` leaves the
 * workspace out of the machine's reports. The machine's switch and the
 * cloud's origin are ~/.kraftwerk/cloud.json (`kraftwerk cloud on|off`) and
 * KRAFTWERK_CLOUD_URL. `url` is still honored for one release (with a
 * warning) when the machine names none; `interval` is ignored — the cloud
 * sets the cadence.
 */
export interface CloudConfig {
  /** false leaves this workspace out of the machine's cloud record. Default: true. */
  enabled?: boolean;
  /** @deprecated The machine's (cloud.json / KRAFTWERK_CLOUD_URL); used only when the machine names none. */
  url?: string;
  /** @deprecated Ignored: the cloud sets the heartbeat interval. */
  interval?: number;
}

/**
 * kraftwerk.yml `users:` — who the person working in this workspace is.
 *
 *   users:
 *     mode: local    # default: whoever sits at this machine, named by its handle (~/.kraftwerk/identity.json)
 *     mode: cloud    # people sign in with their kraftwerk cloud account: the UI asks first, and
 *                    # what they do is signed with their account (uuid, handle) — the same person
 *                    # on every machine and clone
 *
 * `cloud` needs the machine's daemon connected to the cloud (it redeems the
 * sign-in) and the workspace's `id`. The machine's own shell (the CLI) acts
 * as the account that claimed the machine (`kraftwerk login`).
 */
export interface UsersConfig {
  mode?: UsersMode;
}
export type UsersMode = "local" | "cloud";

/** A workspace's users mode: `cloud` only when kraftwerk.yml says so. */
export const usersMode = (config: WorkspaceConfig): UsersMode => (config.users?.mode === "cloud" ? "cloud" : "local");

/**
 * Whether the machine's cloud record lists this workspace. `cloud.enabled:
 * false` leaves a workspace in local mode out (its minimal usage report);
 * a workspace in cloud mode is always in, since cloud mode needs the cloud
 * to know it — and switching back to local finds the opt-out still there.
 */
export const cloudIncluded = (config: WorkspaceConfig): boolean => usersMode(config) === "cloud" || config.cloud?.enabled !== false;

/**
 * The default cloud has two hosts. Machines (the CLI, daemons, sync, the relay) talk to its API host;
 * people's browsers (sign-in, claim, join, the workspace's page) go to its web host. Machine traffic
 * can so be routed, measured and limited (a proxy, a load balancer) apart from the UI (2026-12-18).
 */
export const CLOUD_DEFAULT_URL = "https://api.kraftwerkai.cloud";
export const CLOUD_DEFAULT_WEB_URL = "https://kraftwerkai.cloud";
/**
 * The other addresses of the default cloud: its host before 2026-12-17, and its web host. A machine that
 * stored one, a join link or a git remote that names one, means the cloud at its API host. The machine's
 * key goes to all of them (server/cloud.ts), and kraftwerk sync moves a remote off them (core/git.ts).
 */
export const CLOUD_FORMER_URLS: readonly string[] = ["https://srv.kraftwerk-cloud.netnode.cloud", CLOUD_DEFAULT_WEB_URL];

const bareUrl = (url: string): string => url.trim().replace(/\/+$/, "");

/** A cloud's origin as machines use it: no trailing slash, and any address of the default cloud is its API host. */
export function cloudOrigin(url: string): string {
  const u = bareUrl(url);
  return CLOUD_FORMER_URLS.includes(u.toLowerCase()) ? CLOUD_DEFAULT_URL : u;
}

/** Whether `url` names the default cloud, by any of its addresses. */
export const isDefaultCloudUrl = (url: string | undefined): boolean => !!url && cloudOrigin(url).toLowerCase() === CLOUD_DEFAULT_URL;

/** The cloud as browsers reach it: the default cloud's web host; another cloud's `api.<domain>` is `<domain>`. */
export function cloudWebUrl(url: string): string {
  const bare = bareUrl(url);
  if (isDefaultCloudUrl(bare)) return CLOUD_DEFAULT_WEB_URL;
  try {
    const u = new URL(bare);
    if (u.hostname.startsWith("api.") && u.hostname.split(".").length > 2) {
      u.hostname = u.hostname.slice(4);
      return bareUrl(u.toString());
    }
  } catch {
    /* not a URL: as it is */
  }
  return bare;
}

/** Whether two addresses name the same cloud (its API host, its web host, a former address). */
export const sameCloud = (a: string, b: string): boolean => cloudWebUrl(a) === cloudWebUrl(b);

/** A directory as a .gitignore entry: relative, forward slashes, no trailing slash; undefined outside the root. */
export function ignoreEntryFor(projectRoot: string, dir: string): string | undefined {
  const rel = path.relative(projectRoot, path.resolve(projectRoot, dir)).split(path.sep).join("/");
  if (!rel || rel === "." || rel.startsWith("..")) return undefined;
  return rel;
}

/** True when .gitignore text already covers the entry (with or without a leading or trailing slash). */
export function gitignoreHas(text: string, entry: string): boolean {
  return text.split("\n").some((l) => l.trim().replace(/^\//, "").replace(/\/$/, "") === entry);
}

/** One entry of the workspace switcher: another kraftwerk instance to link to. */
export interface SwitcherEntry {
  /** Display name of the other workspace. */
  name: string;
  /** URL the other workspace's inspector runs on, e.g. https://localhost:1985 */
  url: string;
  /** Optional emoji shown next to the entry. */
  icon?: string;
}

export interface WorkspaceConfig {
  /**
   * The workspace's identity wherever it is cloned: `ws_` + 10 base36
   * characters, committed with kraftwerk.yml. Unlike the slug (an address on
   * one machine) it is the same on every clone. Nothing reads it yet.
   */
  id?: string;
  /** Display name of the project ("environment"), shown in the inspector header. */
  name?: string;
  /**
   * The workspace's address on this machine: `<slug>.localhost`, `/w/<slug>/`.
   * Unique per machine. Default: the folder name (see workspaceSlug). The
   * name above may change freely; the slug only when you mean to move it.
   */
  slug?: string;
  /** Emoji used as the inspector favicon (browser-tab icon). */
  icon?: string;
  /** Accent colour (#rgb / #rrggbb) for this workspace in the switcher. Default: derived from the root path. */
  color?: string;
  /** Port `kraftwerk ui` listens on. Default: 1981 (CLI --port wins). */
  port?: number;
  /** Workflows root relative to the project root. */
  workflows?: string;
  /** Run-artifact directory relative to the project root. Default: output */
  output?: string;
  /** OKF knowledge-bundle root relative to the project root. Default: knowledge */
  knowledge?: string;
  /** Agent-definition root relative to the project root. Default: agents */
  agents?: string;
  /** Workspace skill root relative to the project root. Default: skills */
  skills?: string;
  /** Other kraftwerk workspaces, shown as a switcher dropdown in the inspector header. */
  switcher?: SwitcherEntry[];
  /** Workspace git sync. Absent = off. */
  git?: GitConfig;
  /** Repositories the agents work on. Absent = off. */
  repos?: ReposConfig;
  /** Vibeables: apps built live in a chat. Absent = off. */
  vibeables?: VibeablesConfig;
  /** Projects: goal-scoped folders the chats work in. Absent = off. */
  projects?: ProjectsConfig;
  /** Contacts: people and organisations, one Markdown file each. Absent = off. */
  contacts?: EntitiesConfig;
  /** Places: addresses and points of interest, one Markdown file each. Absent = off. */
  places?: EntitiesConfig;
  /** Events: dated entries (one-off), one Markdown file each. Absent = off. */
  events?: EntitiesConfig;
  /** Boards: tasks as folders in columns, per project and workspace-wide. Absent = off. */
  boards?: BoardsConfig;
  /** Presentations: slide decks as folders, per project and workspace-wide. Absent = off. */
  presentations?: PresentationsConfig;
  /** Whiteboards: free canvases as folders, per project and workspace-wide. Absent = off. */
  whiteboards?: WhiteboardsConfig;
  /** The terminal in the web UI (⌘J), for the browser on the machine itself. Absent = off. */
  terminal?: TerminalConfig;
  /** The machine's cloud record lists this workspace. Absent = listed; `enabled: false` leaves it out. */
  cloud?: CloudConfig;
  /** Who the people working here are: local (default) or signed in with a cloud account. */
  users?: UsersConfig;
}

export interface ResolvedWorkspace {
  /** Absolute project root the CLI operates on. */
  root: string;
  /** Parsed kraftwerk.yml, {} if none exists. */
  config: WorkspaceConfig;
  /** Absolute path of the config file, if one exists. */
  configPath?: string;
  /** kraftwerk.yml `id`, when set. */
  id?: string;
  /** Absolute workflows root, if one exists. */
  workflowsRoot?: string;
  /** Absolute run-artifact directory (may not exist yet). */
  outputDir: string;
}

const exists = async (p: string): Promise<boolean> => !!(await stat(p).catch(() => null));

/** True when the path exists and is a directory. */
/**
 * A user-supplied path as an absolute one: a leading `~` is the home
 * directory (shells expand it, JSON bodies and quoted args do not), then
 * path.resolve. Every path that gets stored or compared — registry roots,
 * `--output`, project refs — goes through here so nothing ever persists
 * `~/…` or `<cwd>/~/…`.
 */
export function absolutePath(p: string, from: string = process.cwd()): string {
  if (p === "~" || p.startsWith("~/") || p.startsWith("~\\")) p = path.join(os.homedir(), p.slice(1));
  return path.resolve(from, p);
}

export const isDir = async (p: string): Promise<boolean> =>
  (await stat(p).catch(() => null))?.isDirectory() ?? false;

async function findConfigFile(dir: string): Promise<string | undefined> {
  for (const name of CONFIG_FILENAMES) {
    const candidate = path.join(dir, name);
    if (await exists(candidate)) return candidate;
  }
  return undefined;
}

async function findWorkflowsDir(dir: string, configured?: string): Promise<string | undefined> {
  const candidates = configured ? [configured] : WORKFLOW_ROOT_CANDIDATES;
  for (const candidate of candidates) {
    const abs = path.resolve(dir, candidate);
    if (await isDir(abs)) return abs;
  }
  return undefined;
}

/**
 * Resolve the project for a cwd: walk up until a kraftwerk.yml or a
 * workflows root appears; a .git directory is the fallback root, the cwd
 * itself the last resort. A bare workflows root is only a candidate: a
 * kraftwerk.yml further up whose `workflows:` is that very folder wins, so
 * a command run inside the workspace's own data (kraftwerk-data/projects/<slug>,
 * next to kraftwerk-data/workflows) still finds the workspace.
 */
export async function resolveWorkspace(cwd: string): Promise<ResolvedWorkspace> {
  const start = path.resolve(cwd);
  let gitFallback: string | undefined;
  let bare: ResolvedWorkspace | undefined;

  for (let dir = start; ; dir = path.dirname(dir)) {
    const configPath = await findConfigFile(dir);
    if (configPath) {
      // Above a bare candidate an unreadable kraftwerk.yml is someone else's problem.
      const config = bare ? await loadConfig(configPath).catch(() => null) : await loadConfig(configPath);
      if (!config) return bare!;
      const workflowsRoot = await findWorkflowsDir(dir, config.workflows);
      if (!bare || (workflowsRoot && path.resolve(workflowsRoot) === bare.workflowsRoot)) {
        return { root: dir, config, configPath, ...(config.id ? { id: config.id } : {}), workflowsRoot, outputDir: path.resolve(dir, config.output ?? "output") };
      }
      return bare;
    }
    if (!bare) {
      const workflowsRoot = await findWorkflowsDir(dir);
      if (workflowsRoot) bare = { root: dir, config: {}, workflowsRoot, outputDir: path.join(dir, "output") };
    }
    if (!gitFallback && (await exists(path.join(dir, ".git")))) gitFallback = dir;
    if (dir === path.dirname(dir)) break;
  }

  if (bare) return bare;
  const root = gitFallback ?? start;
  return { root, config: {}, outputDir: path.join(root, "output") };
}


/** A workspace slug: a DNS label, so `<slug>.localhost` is a valid host name. */
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** A folder name as a slug: "Team Blau (2024)" → "team-blau-2024". */
export function slugFromFolder(folder: string): string {
  const s = folder
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63)
    .replace(/-+$/, "");
  return s || "workspace";
}

/** The workspace's slug: kraftwerk.yml `slug`, else its folder name made into one. */
export function workspaceSlug(ws: { root: string; config: { slug?: string } }): string {
  return ws.config.slug ?? slugFromFolder(path.basename(ws.root));
}

/** A workspace id: `ws_` and 10 lowercase base36 characters. */
export const WORKSPACE_ID_RE = /^ws_[a-z0-9]{10}$/;

/** A fresh workspace id for kraftwerk.yml. */
export function newWorkspaceId(): string {
  const alphabet = "0123456789abcdefghijklmnopqrstuvwxyz";
  let id = "ws_";
  for (let i = 0; i < 10; i++) id += alphabet[randomInt(alphabet.length)];
  return id;
}

/**
 * Give an existing kraftwerk.yml an id, textually: one line inserted after
 * the leading comments, the rest of the file byte for byte as it was (a
 * re-serialised YAML document would lose the comments people keep there).
 * Returns the id, or the one already there.
 */
export async function addWorkspaceId(configPath: string): Promise<string> {
  const text = await readFile(configPath, "utf8");
  const existing = /^id:\s*["']?(ws_[a-z0-9]{10})["']?\s*(#.*)?$/m.exec(text);
  if (existing) return existing[1];
  const id = newWorkspaceId();
  const line = `id: ${id}   # this workspace's identity on every machine and clone — commit it, keep it`;
  const lines = text.split("\n");
  const first = lines.findIndex((l) => !/^\s*(#|$)/.test(l));
  // Nothing but comments (or nothing at all): the id goes at the end.
  const out = first === -1 ? `${text.replace(/\n*$/, text.trim() ? "\n" : "")}${line}\n` : [...lines.slice(0, first), line, ...lines.slice(first)].join("\n");
  await replaceFile(configPath, out, { follow: true });
  return id;
}

const KNOWN_KEYS = ["id", "name", "slug", "icon", "color", "port", "workflows", "output", "knowledge", "agents", "skills", "switcher", "git", "repos", "vibeables", "projects", "contacts", "places", "events", "boards", "presentations", "whiteboards", "terminal", "cloud", "users"];

/**
 * kraftwerk.yml, parsed and checked — from the file cache while the file is
 * unchanged (every request resolves the workspace, so this runs constantly).
 * Each caller gets its own copy.
 */
/**
 * The config of a known workspace root, cheap enough for every request (one
 * stat while kraftwerk.yml is unchanged); {} without one or when it does not
 * parse.
 */
export async function configAt(root: string): Promise<WorkspaceConfig> {
  for (const name of CONFIG_FILENAMES) {
    const loaded = await loadConfig(path.join(root, name)).catch(() => null);
    if (loaded) return loaded;
  }
  return {};
}

async function loadConfig(configPath: string): Promise<WorkspaceConfig> {
  try {
    return await readParsed(configPath, (text) => checkConfig(configPath, text), (r) => structuredClone(r));
  } catch (err) {
    // The file could not be read at all (gone, no permission); a parse or validation error is already worded.
    if ((err as NodeJS.ErrnoException).code) throw new Error(`${path.basename(configPath)}: unreadable YAML: ${(err as Error).message}`);
    throw err;
  }
}

function checkConfig(configPath: string, text: string): WorkspaceConfig {
  let raw: unknown;
  try {
    raw = parse(text);
  } catch (err) {
    throw new Error(`${path.basename(configPath)}: unreadable YAML: ${(err as Error).message}`);
  }
  if (raw === null || raw === undefined) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`${path.basename(configPath)}: expected a mapping (${KNOWN_KEYS.join(", ")})`);
  }
  const config = raw as Record<string, unknown>;
  const known = KNOWN_KEYS;
  for (const key of Object.keys(config)) {
    if (!known.includes(key)) {
      throw new Error(
        `${path.basename(configPath)}: unknown key "${key}" (allowed: ${known.join(", ")})`
      );
    }
    if (key === "id" && (typeof config[key] !== "string" || !WORKSPACE_ID_RE.test(config[key] as string))) {
      throw new Error(`${path.basename(configPath)}: id must be "ws_" followed by 10 lowercase letters or digits (like ws_k3f9x2m7q1), got ${JSON.stringify(config[key])} — delete the line and run \`kraftwerk doctor --fix\` for a fresh one`);
    }
    if (key === "slug" && (typeof config[key] !== "string" || !SLUG_RE.test(config[key] as string))) {
      throw new Error(`${path.basename(configPath)}: slug must be lowercase letters, digits and dashes, starting with a letter or digit (at most 63)`);
    }
    if (key === "port") {
      if (typeof config[key] !== "number" || !Number.isInteger(config[key])) {
        throw new Error(`${path.basename(configPath)}: port must be an integer`);
      }
    } else if (key === "color") {
      if (typeof config[key] !== "string" || !/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(config[key] as string)) {
        throw new Error(`${path.basename(configPath)}: color must be a hex colour like "#c2410c"`);
      }
    } else if (key === "switcher") {
      validateSwitcher(configPath, config[key]);
    } else if (key === "git") {
      // A bare `git:` line parses as null. Every field has a default, so read
      // it as "on, with defaults" instead of failing the whole config load
      // and taking the rest of the inspector down with it.
      if (config[key] === null) config[key] = {};
      validateGit(configPath, config[key]);
    } else if (key === "repos") {
      if (config[key] === null) config[key] = {};
      validateRootBlock(configPath, "repos", config[key]);
    } else if (key === "vibeables") {
      if (config[key] === null) config[key] = {};
      validateRootBlock(configPath, "vibeables", config[key]);
    } else if (key === "projects" || key === "contacts" || key === "places" || key === "events" || key === "presentations" || key === "whiteboards") {
      if (config[key] === null) config[key] = {};
      validateRootBlock(configPath, key, config[key]);
    } else if (key === "terminal") {
      if (config[key] === null) config[key] = {};
      validateTerminal(configPath, config[key]);
    } else if (key === "boards") {
      if (config[key] === null) config[key] = {};
      validateBoards(configPath, config[key]);
    } else if (key === "cloud") {
      if (config[key] === null) config[key] = {};
      validateCloud(configPath, config[key]);
    } else if (key === "users") {
      if (config[key] === null) config[key] = {};
      const u = config[key];
      const bad = typeof u !== "object" || Array.isArray(u) || Object.keys(u as object).some((k) => k !== "mode");
      const mode = (u as { mode?: unknown } | null)?.mode;
      if (bad || (mode !== undefined && mode !== "local" && mode !== "cloud")) {
        throw new Error(`${path.basename(configPath)}: users must be a mapping with mode: local (default) or mode: cloud`);
      }
    } else if (typeof config[key] !== "string") {
      throw new Error(`${path.basename(configPath)}: ${key} must be a string`);
    }
  }
  return config as WorkspaceConfig;
}

/** cloud: { enabled?, url?, interval? } */
function validateCloud(configPath: string, value: unknown): void {
  const file = path.basename(configPath);
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${file}: cloud must be a mapping (enabled, url, interval)`);
  }
  const c = value as Record<string, unknown>;
  for (const key of Object.keys(c)) {
    if (key === "token") {
      throw new Error(`${file}: cloud.token does not belong in kraftwerk.yml — the cloud knows the machine, and \`kraftwerk login\` claims it`);
    }
    if (!["enabled", "url", "interval"].includes(key)) {
      throw new Error(`${file}: cloud.${key} is unknown (allowed: enabled, url, interval)`);
    }
  }
  if (c.enabled !== undefined && typeof c.enabled !== "boolean") {
    throw new Error(`${file}: cloud.enabled must be true or false`);
  }
  if (c.url !== undefined) {
    let ok = false;
    try {
      const u = new URL(String(c.url));
      ok = typeof c.url === "string" && /^https?:$/.test(u.protocol) && !u.search && !u.hash && !u.username;
    } catch {}
    if (!ok) throw new Error(`${file}: cloud.url must be an http(s) origin like "https://kraftwerk.start"`);
  }
  if (c.interval !== undefined && (typeof c.interval !== "number" || !Number.isInteger(c.interval) || c.interval < 1)) {
    throw new Error(`${file}: cloud.interval must be a positive integer (seconds between heartbeats)`);
  }
}

function validateSwitcher(configPath: string, value: unknown): void {
  const file = path.basename(configPath);
  if (!Array.isArray(value)) {
    throw new Error(`${file}: switcher must be a list of { name, url, icon? } entries`);
  }
  value.forEach((entry, i) => {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      throw new Error(`${file}: switcher[${i}] must be a mapping with name and url`);
    }
    const e = entry as Record<string, unknown>;
    for (const key of Object.keys(e)) {
      if (!["name", "url", "icon"].includes(key)) {
        throw new Error(`${file}: switcher[${i}]: unknown key "${key}" (allowed: name, url, icon)`);
      }
    }
    if (typeof e.name !== "string" || !e.name.trim()) {
      throw new Error(`${file}: switcher[${i}]: name must be a non-empty string`);
    }
    if (typeof e.url !== "string" || !/^https?:\/\//.test(e.url)) {
      throw new Error(`${file}: switcher[${i}]: url must be an http(s) URL`);
    }
    if (e.icon !== undefined && typeof e.icon !== "string") {
      throw new Error(`${file}: switcher[${i}]: icon must be a string`);
    }
  });
}

function validateGit(configPath: string, value: unknown): void {
  const file = path.basename(configPath);
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${file}: git must be a mapping (enabled, remote, branch, interval, autosync)`);
  }
  const g = value as Record<string, unknown>;
  const known = ["enabled", "remote", "branch", "interval", "autosync"];
  for (const key of Object.keys(g)) {
    if (!known.includes(key)) {
      throw new Error(`${file}: git.${key} is unknown (allowed: ${known.join(", ")})`);
    }
  }
  if (g.enabled !== undefined && typeof g.enabled !== "boolean") {
    throw new Error(`${file}: git.enabled must be true or false`);
  }
  for (const key of ["remote", "branch"] as const) {
    if (g[key] !== undefined && (typeof g[key] !== "string" || !(g[key] as string).trim())) {
      throw new Error(`${file}: git.${key} must be a non-empty string`);
    }
    if (typeof g[key] === "string" && !isSafeGitName((g[key] as string).trim())) {
      throw new Error(`${file}: git.${key} must be a plain name (no leading "-", no whitespace)`);
    }
  }
  if (g.interval !== undefined && (typeof g.interval !== "number" || !Number.isInteger(g.interval) || g.interval < 0)) {
    throw new Error(`${file}: git.interval must be a whole number of seconds (0 disables the timer)`);
  }
  if (g.autosync !== undefined && g.autosync !== "off" && g.autosync !== "pull" && g.autosync !== "push" && g.autosync !== "sync") {
    throw new Error(`${file}: git.autosync must be "off", "pull", "push" or "sync"`);
  }
}

/**
 * `repos`, `vibeables`, `projects`, `contacts`, `places` and `events` share one
 * shape: { enabled?, root? }. The root must never be the project itself or
 * anything outside it — it is what remove/delete operate under, and what
 * the workspace git may stage.
 */
/** `boards`: the root block plus `columns`, which core/boards.ts reads (a bad list falls back to the defaults there). */
function validateBoards(configPath: string, value: unknown): void {
  const file = path.basename(configPath);
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${file}: boards must be a mapping (enabled, root, columns)`);
  const { columns, ...rest } = value as Record<string, unknown>;
  if (columns !== undefined && columns !== null && !Array.isArray(columns)) throw new Error(`${file}: boards.columns must be a list of columns`);
  validateRootBlock(configPath, "boards", rest);
}

function validateTerminal(configPath: string, value: unknown): void {
  const file = path.basename(configPath);
  if (typeof value !== "object" || value === null || Array.isArray(value) || Object.keys(value).some((k) => k !== "enabled")) throw new Error(`${file}: terminal must be a mapping (enabled)`);
  const { enabled } = value as Record<string, unknown>;
  if (enabled !== undefined && typeof enabled !== "boolean") throw new Error(`${file}: terminal.enabled must be true or false`);
}

function validateRootBlock(configPath: string, block: "repos" | "vibeables" | "projects" | "boards" | "presentations" | "whiteboards" | EntityKind, value: unknown): void {
  const file = path.basename(configPath);
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${file}: ${block} must be a mapping (enabled, root)`);
  }
  const r = value as Record<string, unknown>;
  for (const key of Object.keys(r)) {
    if (!["enabled", "root"].includes(key)) {
      throw new Error(`${file}: ${block}.${key} is unknown (allowed: enabled, root)`);
    }
  }
  if (r.enabled !== undefined && typeof r.enabled !== "boolean") {
    throw new Error(`${file}: ${block}.enabled must be true or false`);
  }
  if (r.root !== undefined && (typeof r.root !== "string" || !r.root.trim())) {
    throw new Error(`${file}: ${block}.root must be a non-empty string`);
  }
  if (typeof r.root === "string" && !ignoreEntryFor(path.dirname(configPath), r.root.trim())) {
    throw new Error(`${file}: ${block}.root must be a directory inside the project (not ".", ".." or an absolute path outside it)`);
  }
}
