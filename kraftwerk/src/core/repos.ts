import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { gitignoreHas, ignoreEntryFor, reposRootFor, resolveWorkspace, type ResolvedWorkspace } from "../config.js";
import { workspaceRoot } from "./context.js";
import { moveToTrash } from "./trash.js";
import { newestMtime } from "./mtime.js";
import { authorEnv, commitLog, commitPatch, DENY, diffAgainstHead, git, gitNet, label, literal, NET_TIMEOUT, parseStatus, sshCommandFor, type GitCommit, type GitDiff } from "./git.js";
import { reallyInside } from "./inside.js";

/**
 * Repositories: the git clones an agent works on, kept under one root
 * inside the project (`repos.root` in kraftwerk.yml, default repos/). The
 * folder is the registry: whatever has a .git directory directly under the
 * root is a repository, whoever put it there — this module, the CLI, or an
 * agent running plain `git clone`. Everything shown about a clone is read
 * from git on request, so nothing here can go stale.
 *
 * The root lives inside the project on purpose: chat sessions run in the
 * project root, so every harness reaches the clones without extra grants.
 * It must stay out of the workspace git: `kraftwerk init` ignores it, and
 * the workspace sync never stages it.
 *
 * Like git.ts, every call passes an argument array (nothing reaches a
 * shell), never prompts, and times out — a clone from a web UI must fail
 * loudly, not park on a credential prompt nobody sees.
 */

export interface RepoInfo {
  /** Folder name under the root; the id everywhere. */
  slug: string;
  /** Absolute path of the clone. */
  path: string;
  /** origin url, absent when the clone has no origin. */
  url?: string;
  /** Checked-out branch, or "HEAD" when detached. */
  branch?: string;
  /** Short hash of HEAD. */
  head?: string;
  /** Subject of the HEAD commit. */
  subject?: string;
  /** ISO timestamp of the HEAD commit. */
  committedAt?: string;
  /** Modified, added, deleted or untracked paths (porcelain count). */
  dirty: number;
  /** Commits not on the upstream, or not on any remote when the branch tracks nothing. Absent when git could not tell. */
  ahead?: number;
  /** Commits on the upstream not here. Absent when the branch tracks nothing. */
  behind?: number;
  /** Newest change in the working tree (.git, node_modules and dot entries excluded); lists sort by it. */
  updatedAt?: string;
  /** Set when git could not be read for this folder. */
  error?: string;
}

/** One changed path in a clone's working tree. */
export interface RepoFile {
  path: string;
  /** Two-letter porcelain code. */
  code: string;
  /** modified, added, deleted, renamed, untracked, conflicted. */
  status: string;
  /** A secret or a key: neither shown nor committed from the UI. */
  secret?: boolean;
}

export type RepoCommit = GitCommit;

/**
 * The detail page's view of a clone: the listing's summary plus what is
 * happening inside — changed files, line counts against HEAD, the recent
 * commits with the unpushed ones marked, and the branch's upstream.
 */
export interface RepoDetail extends RepoInfo {
  upstream?: string;
  files: RepoFile[];
  commits: RepoCommit[];
  /** Working tree against HEAD, tracked files only. */
  insertions: number;
  deletions: number;
}

export interface ReposView {
  enabled: boolean;
  root?: string;
  repos: RepoInfo[];
  /** Set when the feature is on but unusable, or off. */
  error?: string;
}

export interface AddRepoInput {
  url: string;
  name?: string;
  branch?: string;
  /** Shallow clone with this many commits of history (`git clone --depth`). */
  depth?: number;
  /** The machine itself asks (its CLI, its own browser): a path on this machine or its own address may be cloned too. */
  local?: boolean;
}

/**
 * A clone is the one call here that can legitimately take long: a large
 * repository on a slow link is minutes, not seconds. Prompts are already
 * disabled (git.ts), so a long timeout only ever cuts a transfer that is
 * still running, and the partial clone is deleted when it does.
 */
export const CLONE_TIMEOUT = 30 * 60_000;

const SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export function safeRepoSlug(slug: string): string {
  if (!SLUG_RE.test(slug) || slug === "." || slug === "..") throw new Error(`invalid repository name "${slug}"`);
  return slug;
}

/** "https://github.com/org/repo.git" → "repo"; "git@host:org/repo" → "repo". */
export function slugFromUrl(url: string): string {
  const last = url.replace(/[/:]+$/, "").split(/[/:]/).pop() ?? "";
  const slug = last.replace(/\.git$/, "");
  return safeRepoSlug(slug);
}

/** Where a network address points: `https://host/…`, `ssh://host/…`, `git://host/…`, or the scp form `user@host:path` (a host of two characters or more: `C:\x` is a path). */
function networkHost(url: string): string | null {
  if (/^(https?|ssh|git):\/\//i.test(url)) {
    try {
      return new URL(url).hostname.toLowerCase() || null;
    } catch {
      return null;
    }
  }
  return /^(?:[\w.-]+@)?([\w.-]{2,}):(?!\/\/)[^:\s]/.exec(url)?.[1]?.toLowerCase() ?? null;
}
const LOOPBACK_HOST = /^(localhost|.+\.localhost|127(\.\d+){3}|0\.0\.0\.0|\[?::1\]?|\[?::\]?)$/;

/**
 * The url git gets. `github:org/repo` is the same shorthand `--from`
 * accepts. Anything starting with a dash would be read as an option, and
 * empty is empty.
 *
 * Anyone who may add a repository names a network address. Only the machine
 * itself (`local`) names what is the machine's: a folder on it, a `file://`
 * url, a transport of git's own (`ext::…`), its own address — a member or a
 * paired device could otherwise clone any repository on the host into the
 * workspace and read it there, or have the host ask its own services.
 */
export function cloneUrl(input: string, opts: { local?: boolean } = {}): string {
  const url = input.trim();
  if (!url) throw new Error("url is required");
  if (url.startsWith("-")) throw new Error(`invalid url "${url}"`);
  const gh = /^github:([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(url);
  if (gh) return `https://github.com/${gh[1]}.git`;
  if (opts.local) return url;
  const host = networkHost(url);
  if (!host) throw new Error(`invalid url "${url}": a repository is added by its network address (https://…, ssh://…, git@host:…, github:org/repo) — a folder on the machine only from the machine itself`);
  if (LOOPBACK_HOST.test(host)) throw new Error(`invalid url "${url}": the machine's own address is the machine's to clone from`);
  return url;
}

/** Resolve the project and its repos block. `off` when the feature is not on. */
export async function openRepos(): Promise<{ project?: ResolvedWorkspace; root?: string; off?: boolean; error?: string }> {
  let project: ResolvedWorkspace;
  try {
    project = await resolveWorkspace(workspaceRoot());
  } catch (err) {
    return { error: (err as Error).message };
  }
  const root = reposRootFor(project);
  if (!root) return { off: true, error: "repositories are off (enable them in settings or add `repos:` to kraftwerk.yml)" };
  return { project, root };
}

/**
 * Everything about a clone in three git calls. `status --porcelain=v2
 * --branch` carries the branch, its upstream, ahead/behind and the change
 * list in one spawn; `log` the head; `remote` the origin. Only a branch
 * without upstream costs one more call.
 */
async function inspect(root: string, slug: string): Promise<RepoInfo> {
  const dir = path.join(root, slug);
  const info: RepoInfo = { slug, path: dir, dirty: 0 };
  const [status, log, origin, newest] = await Promise.all([
    // Every untracked file counts, so the listing's "N changed" and the page's file list agree.
    git(["status", "--porcelain=v2", "--branch", "--untracked-files=all"], dir),
    git(["log", "-1", "--format=%h%x00%s%x00%cI"], dir),
    git(["remote", "get-url", "origin"], dir),
    newestMtime(dir),
  ]);
  if (newest) info.updatedAt = new Date(newest).toISOString();
  if (!status.ok) return { ...info, error: status.stderr || "not a git repository" };
  if (origin.ok) info.url = origin.stdout.trim();
  if (log.ok) {
    const [head, subject, committedAt] = log.stdout.trim().split("\0");
    info.head = head;
    info.subject = subject;
    info.committedAt = committedAt;
  }
  let hasUpstream = false;
  for (const line of status.stdout.split("\n")) {
    if (!line.trim()) continue;
    if (!line.startsWith("# ")) {
      info.dirty++;
      continue;
    }
    const [key, ...rest] = line.slice(2).split(" ");
    const value = rest.join(" ");
    if (key === "branch.head") info.branch = value === "(detached)" ? "HEAD" : value;
    else if (key === "branch.upstream") hasUpstream = true;
    else if (key === "branch.ab") {
      const m = /^\+(\d+) -(\d+)$/.exec(value);
      if (m) {
        info.ahead = Number(m[1]);
        info.behind = Number(m[2]);
      }
    }
  }
  if (!hasUpstream || info.ahead === undefined) {
    // No upstream (a branch made locally, a detached HEAD): count what no
    // remote has, so the remove guard still knows about unpushed work.
    const local = await git(["rev-list", "--count", "HEAD", "--not", "--remotes"], dir);
    if (local.ok && /^\d+$/.test(local.stdout.trim())) info.ahead = Number(local.stdout.trim());
  }
  return info;
}

const COMMITS = 40;

async function cloneDir(slug: string): Promise<{ root: string; dir: string }> {
  safeRepoSlug(slug);
  const opened = await openRepos();
  if (!opened.root) throw new Error(opened.error ?? "repositories are off");
  const dir = path.join(opened.root, slug);
  if (!(await fs.stat(path.join(dir, ".git")).catch(() => null))) throw new Error(`no repository "${slug}"`);
  return { root: opened.root, dir };
}

/** What is happening in one clone; null when there is no such clone. */
export async function repoDetail(slug: string): Promise<RepoDetail | null> {
  let root: string;
  let dir: string;
  try {
    ({ root, dir } = await cloneDir(slug));
  } catch (err) {
    if (/^no repository/.test((err as Error).message)) return null;
    throw err;
  }
  const info = await inspect(root, slug);
  const detail: RepoDetail = { ...info, files: [], commits: [], insertions: 0, deletions: 0 };
  if (info.error) return detail;
  const [status, commits, stat, upstream] = await Promise.all([
    git(["status", "--porcelain=v1", "-z", "--untracked-files=all"], dir),
    commitLog(dir, COMMITS),
    git(["diff", "HEAD", "--shortstat"], dir),
    git(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"], dir),
  ]);
  if (status.ok) detail.files = parseStatus(status.stdout).map((f) => ({ path: f.path, code: f.code, status: label(f.code), ...(DENY.some((re) => re.test(f.path)) ? { secret: true } : {}) }));
  detail.commits = commits;
  if (stat.ok) {
    const ins = /(\d+) insertion/.exec(stat.stdout);
    const del = /(\d+) deletion/.exec(stat.stdout);
    detail.insertions = ins ? Number(ins[1]) : 0;
    detail.deletions = del ? Number(del[1]) : 0;
  }
  if (upstream.ok && upstream.stdout.trim()) detail.upstream = upstream.stdout.trim();
  return detail;
}

/**
 * Unified diff of one changed file in a clone, against HEAD (the whole
 * file for an untracked one). Same rule as the workspace diff: only a path
 * the status lists is shown, and never a secret — a clone's untracked .env
 * is the file itself.
 */
export async function repoDiff(slug: string, file: string): Promise<GitDiff> {
  if (!file || file.includes("\0") || path.isAbsolute(file) || file.split("/").includes("..")) return { diff: "", error: "invalid path" };
  const { dir } = await cloneDir(slug);
  if (DENY.some((re) => re.test(file))) return { diff: "", error: "not shown: secret or key" };
  const status = await git(["status", "--porcelain=v1", "-z", "--untracked-files=all", "--", literal(file)], dir);
  const entry = status.ok ? parseStatus(status.stdout).find((f) => f.path === file) : undefined;
  if (!entry) return { diff: "", error: "not shown: not a changed file in this repository" };
  return diffAgainstHead(dir, file, entry.code);
}

/**
 * One commit of a clone as a patch: header, stat, then the diff. The
 * commit's own path list decides what is shown: a denied path (a committed
 * key, a renamed-in .env) is left out of both the stat and the patch by
 * pathspec, so no header shape git emits can smuggle it through.
 */
export async function repoCommitDiff(slug: string, hash: string): Promise<GitDiff> {
  if (!/^[0-9a-f]{7,40}$/.test(hash)) return { diff: "", error: "invalid commit" };
  const { dir } = await cloneDir(slug);
  return commitPatch(dir, hash);
}

/* ---------- the editor: a clone's files, read and written ---------- */

/** The files of a clone, for the editor's tree. */
export interface RepoTree {
  /** Tracked and untracked paths (what .gitignore names is left out), sorted. */
  files: string[];
  /** The clone has more files than a tree is given; the rest is reached in a terminal. */
  truncated?: boolean;
}

/** One file of a clone, as the editor opens it. */
export interface RepoFileText {
  path: string;
  /** The working tree's text. Absent for a file that is gone from it, is binary, or is larger than an editor takes. */
  content?: string;
  /** The text of the last commit, for the diff. Absent when HEAD has no such file (a new one). */
  head?: string;
  /** Why there is no content. */
  missing?: "deleted" | "binary" | "large";
  /** What was read, to be sent back with a save: a file somebody else changed meanwhile is not overwritten. */
  rev?: string;
  size: number;
}

/** A tree lists at most this many files. */
const MAX_TREE = 20_000;
/** An editor is given a file up to this size. */
const MAX_FILE = 2 * 1024 * 1024;

const revOf = (data: Buffer | string): string => createHash("sha1").update(data).digest("hex");

/**
 * Whether a file system may take a path segment for `.git`: in another case (macOS and Windows do not tell
 * `.GIT` from `.git`), with characters HFS+ ignores, with the dots and blanks NTFS drops at the end, or by
 * its short name there (`git~1`). The same names git itself refuses to check out.
 */
const HFS_IGNORED = /[\u200c-\u200f\u202a-\u202e\u206a-\u206f\ufeff]/g;
export function namesDotGit(segment: string): boolean {
  const s = segment.normalize("NFKC").replace(HFS_IGNORED, "").replace(/[. ]+$/, "").toLowerCase();
  return s === ".git" || s === "git~1";
}

/**
 * A path inside a clone, as the API takes it: relative, forward slashes, no
 * way up and nothing inside .git — under any name that reaches it. Null for
 * anything else.
 */
function repoPath(file: string): string | null {
  if (!file || file.includes("\0") || file.includes("\\") || path.isAbsolute(file)) return null;
  const parts = file.split("/");
  if (parts.some((s) => !s || s === "." || s === ".." || namesDotGit(s))) return null;
  return parts.join("/");
}

/**
 * Where a clone's path is on disk — only when it really is inside the clone:
 * a symlink that leads out of it (a committed link to ~/.ssh) is refused,
 * for a read as for a write. A file that is not there yet is judged by the
 * folder it would be in.
 */
async function inClone(dir: string, file: string): Promise<string | null> {
  const root = await fs.realpath(dir);
  const abs = path.join(root, ...file.split("/"));
  if (!(await reallyInside(dir, abs))) return null;
  // Whatever the path is called: what it is, or lies in, on disk must not be the clone's .git. A file written
  // there is git's own configuration, and git runs what that names (core.fsmonitor, a hook) on its next call.
  const dotGit = await fs.stat(path.join(root, ".git")).catch(() => null);
  for (let at = abs; dotGit && at.length > root.length; at = path.dirname(at)) {
    const st = await fs.stat(at).catch(() => null);
    if (st && st.dev === dotGit.dev && st.ino === dotGit.ino) return null;
  }
  return abs;
}

/** The files of a clone: what git tracks plus what is new and not ignored. */
export async function repoTree(slug: string): Promise<RepoTree> {
  const { dir } = await cloneDir(slug);
  const r = await git(["ls-files", "-z", "--cached", "--others", "--exclude-standard"], dir);
  if (!r.ok) throw new Error(r.stderr || "could not list the files");
  const files = [...new Set(r.stdout.split("\0").filter(Boolean))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return files.length > MAX_TREE ? { files: files.slice(0, MAX_TREE), truncated: true } : { files };
}

/**
 * One file of a clone: its text in the working tree and at HEAD. The rule
 * of the diff holds here too — a secret or a key is never sent.
 */
export async function repoFile(slug: string, file: string): Promise<RepoFileText | { error: string }> {
  const p = repoPath(file);
  if (!p) return { error: "invalid path" };
  const { dir } = await cloneDir(slug);
  if (DENY.some((re) => re.test(p))) return { error: "not shown: secret or key" };
  const abs = await inClone(dir, p);
  if (!abs) return { error: "not shown: outside the repository" };
  const st = await fs.stat(abs).catch(() => null);
  if (st && !st.isFile()) return { error: "not shown: not a file" };
  const out: RepoFileText = { path: p, size: st?.size ?? 0 };
  if (!st) out.missing = "deleted";
  else if (st.size > MAX_FILE) out.missing = "large";
  else {
    const data = await fs.readFile(abs);
    if (data.subarray(0, 8000).includes(0)) out.missing = "binary";
    else {
      out.content = data.toString("utf8");
      out.rev = revOf(data);
    }
  }
  if (out.missing === "binary" || out.missing === "large") return out;
  // `HEAD:<path>` is not a pathspec: the path is taken as it is.
  const size = await git(["cat-file", "-s", `HEAD:${p}`], dir);
  if (size.ok && Number(size.stdout.trim()) <= MAX_FILE) {
    const head = await git(["show", `HEAD:${p}`], dir);
    if (head.ok && !head.stdout.slice(0, 8000).includes("\0")) out.head = head.stdout;
  }
  if (!st && out.head === undefined) return { error: "not shown: no such file" };
  return out;
}

/**
 * Write a file of a clone. `rev` is what the editor read (`repoFile`): when
 * the file is no longer that — an agent is working in the clone too — the
 * save is refused as a conflict instead of undoing their change. Without
 * `rev` only a new file is written.
 */
export async function saveRepoFile(slug: string, file: string, content: string, rev?: string): Promise<{ ok: boolean; error?: string; conflict?: boolean; rev?: string }> {
  const p = repoPath(file);
  if (!p) return { ok: false, error: "invalid path" };
  const { dir } = await cloneDir(slug);
  if (DENY.some((re) => re.test(p))) return { ok: false, error: "not written: secret or key" };
  if (Buffer.byteLength(content) > MAX_FILE) return { ok: false, error: "not written: larger than an editor takes" };
  const abs = await inClone(dir, p);
  if (!abs) return { ok: false, error: "not written: outside the repository" };
  const st = await fs.stat(abs).catch(() => null);
  if (st && !st.isFile()) return { ok: false, error: "not written: not a file" };
  if (st) {
    const now = revOf(await fs.readFile(abs));
    if (now !== rev) return { ok: false, conflict: true, error: rev ? "the file changed on disk since it was opened" : "there is a file of this name already" };
  } else if (rev) return { ok: false, conflict: true, error: "the file is gone from disk since it was opened" };
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, content);
  return { ok: true, rev: revOf(content) };
}

/** The change of one path as the status has it, or nothing when the path is not a change. */
async function changeOf(dir: string, p: string): Promise<{ path: string; code: string } | undefined> {
  const status = await git(["status", "--porcelain=v1", "-z", "--untracked-files=all", "--", literal(p)], dir);
  return status.ok ? parseStatus(status.stdout).find((f) => f.path === p) : undefined;
}

/**
 * Take back the change of one file: back to what the last commit has. A file
 * the last commit does not have (a new one, staged or not) is not deleted
 * but moved to the trash, where it can be put back.
 */
export async function discardRepoFile(slug: string, file: string): Promise<{ ok: boolean; error?: string }> {
  const p = repoPath(file);
  if (!p) return { ok: false, error: "invalid path" };
  const { dir } = await cloneDir(slug);
  if (!(await changeOf(dir, p))) return { ok: false, error: "not a changed file in this repository" };
  if ((await git(["cat-file", "-e", `HEAD:${p}`], dir)).ok) {
    const r = await git(["restore", "--source=HEAD", "--staged", "--worktree", "--", literal(p)], dir);
    return r.ok ? { ok: true } : { ok: false, error: r.stderr || "git restore failed" };
  }
  const drop = await git(["rm", "-q", "--cached", "--ignore-unmatch", "--", literal(p)], dir);
  if (!drop.ok) return { ok: false, error: drop.stderr || "git rm --cached failed" };
  const abs = await inClone(dir, p);
  if (abs) await moveToTrash("files", `repos/${slug}/${p}`, abs);
  return { ok: true };
}

/**
 * Commit the given changed files of a clone, and only those. Like the
 * workspace commit: every path must be a change the status lists (a folder
 * would stage what is beneath it), a secret or a key is refused, and only
 * untracked files are staged — `git commit -- <paths>` takes a tracked
 * file's content from the working tree, so what was staged otherwise stays
 * as it was, also when a hook rejects the commit. Pushing is not done here.
 */
export async function commitRepo(slug: string, paths: string[], message: string): Promise<{ ok: boolean; error?: string; committed?: number }> {
  const text = message.trim();
  if (!text) return { ok: false, error: "commit message required" };
  if (paths.length === 0) return { ok: false, error: "no files selected" };
  const { dir } = await cloneDir(slug);
  const status = await git(["status", "--porcelain=v1", "-z", "--untracked-files=all"], dir);
  if (!status.ok) return { ok: false, error: status.stderr || "git status failed" };
  const changed = new Map(parseStatus(status.stdout).map((f) => [f.path, f.code]));
  for (const p of paths) {
    if (!changed.has(p)) return { ok: false, error: `${p} is not a changed file in this repository` };
    if (DENY.some((re) => re.test(p))) return { ok: false, error: `${p} is a secret or a key: commit it in a terminal if it is meant to be in the repository` };
  }
  const fresh = paths.filter((p) => changed.get(p) === "??");
  if (fresh.length) {
    const add = await git(["add", "--", ...fresh.map(literal)], dir);
    if (!add.ok) return { ok: false, error: add.stderr || "git add failed" };
  }
  // A hook (lint, tests) may take its time.
  const commit = await git(["commit", "-m", text, "--", ...paths.map(literal)], dir, NET_TIMEOUT, await authorEnv(dir, "git"));
  if (!commit.ok) {
    let error = commit.stderr || commit.stdout.trim() || "git commit failed";
    if (fresh.length) {
      const specs = fresh.map(literal);
      let reset = await git(["reset", "-q", "HEAD", "--", ...specs], dir);
      if (!reset.ok) reset = await git(["rm", "-q", "--cached", "--", ...specs], dir);
      if (!reset.ok) error += ` (${fresh.length} path(s) left staged)`;
    }
    return { ok: false, error };
  }
  return { ok: true, committed: paths.length };
}

/** Every clone under the root, alphabetically. Folders without .git are skipped. */
export async function listRepos(): Promise<ReposView> {
  const opened = await openRepos();
  if (!opened.root) return { enabled: false, repos: [], error: opened.error };
  const root = opened.root;
  const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
  const slugs: string[] = [];
  for (const e of entries) {
    if (!e.isDirectory() || !SLUG_RE.test(e.name)) continue;
    if (await fs.stat(path.join(root, e.name, ".git")).catch(() => null)) slugs.push(e.name);
  }
  slugs.sort((a, b) => a.localeCompare(b));
  const repos = await Promise.all(slugs.map((s) => inspect(root, s)));
  return { enabled: true, root, repos };
}

const cloneError = (r: { stderr: string; stdout: string }): string =>
  (r.stderr || r.stdout || "git clone failed").split("\n").filter((l) => l.trim()).slice(-3).join(" ");

/**
 * Clone into <root>/<slug>. The folder is claimed with a plain mkdir first:
 * it fails when anything is there already, whatever it is, and two adds of
 * the same name racing each other cannot both win. Only what this call
 * created is deleted when the clone fails.
 */
export async function addRepo(input: AddRepoInput): Promise<RepoInfo> {
  const opened = await openRepos();
  if (!opened.root || !opened.project) throw new Error(opened.error ?? "repositories are off");
  const url = cloneUrl(input.url, { local: input.local === true });
  const slug = input.name?.trim() ? safeRepoSlug(input.name.trim()) : slugFromUrl(url);
  const branch = input.branch?.trim();
  if (branch && (branch.startsWith("-") || /\s/.test(branch))) throw new Error(`invalid branch "${branch}"`);
  if (input.depth !== undefined && (!Number.isInteger(input.depth) || input.depth < 1)) throw new Error(`invalid depth "${input.depth}"`);
  const dest = path.join(opened.root, slug);
  await prepareRoot(opened.project, opened.root);
  try {
    await fs.mkdir(dest);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") throw new Error(`"${slug}" already exists under ${opened.root}`);
    throw err;
  }
  const args = [
    "-c", "protocol.ext.allow=never", "clone",
    ...(branch ? ["--branch", branch] : []),
    ...(input.depth ? ["--depth", String(input.depth)] : []),
    "--", url, dest,
  ];
  const r = await git(args, opened.root, CLONE_TIMEOUT, { GIT_SSH_COMMAND: await sshCommandFor(opened.project.root) });
  if (!r.ok) {
    await fs.rm(dest, { recursive: true, force: true }).catch(() => {});
    throw new Error(cloneError(r));
  }
  return inspect(opened.root, slug);
}

/**
 * Fetch, then fast-forward when the clone is behind and clean. Never merges:
 * a diverged or dirty clone is reported, and the agent (or a terminal)
 * sorts it out inside the repo.
 */
export async function updateRepo(slug: string): Promise<{ ok: boolean; error?: string; off?: boolean; repo?: RepoInfo }> {
  safeRepoSlug(slug);
  const opened = await openRepos();
  if (!opened.root) return { ok: false, off: true, error: opened.error };
  const dir = path.join(opened.root, slug);
  if (!(await fs.stat(path.join(dir, ".git")).catch(() => null))) return { ok: false, error: `no repository "${slug}"` };
  const fetched = await gitNet(["fetch", "--prune"], dir);
  if (!fetched.ok) return { ok: false, error: fetched.stderr || "git fetch failed", repo: await inspect(opened.root, slug) };
  let repo = await inspect(opened.root, slug);
  if (repo.behind && !repo.ahead && repo.dirty === 0) {
    const pulled = await git(["merge", "--ff-only", "@{upstream}"], dir);
    if (!pulled.ok) return { ok: false, error: pulled.stderr || "fast-forward failed", repo };
    repo = await inspect(opened.root, slug);
  } else if (repo.behind && (repo.ahead || repo.dirty)) {
    return { ok: true, error: repo.ahead ? "diverged from upstream, not fast-forwarded" : "local changes, not fast-forwarded", repo };
  }
  return { ok: true, repo };
}

/**
 * Delete the clone. Refuses while it holds unpushed or uncommitted work, or
 * while git cannot tell, unless forced: the clone may be the only copy.
 */
export async function removeRepo(slug: string, force = false): Promise<{ ok: boolean; error?: string; off?: boolean; conflict?: boolean }> {
  safeRepoSlug(slug);
  const opened = await openRepos();
  if (!opened.root) return { ok: false, off: true, error: opened.error };
  const dir = path.join(opened.root, slug);
  if (!(await fs.stat(path.join(dir, ".git")).catch(() => null))) return { ok: false, error: `no repository "${slug}"` };
  if (!force) {
    const repo = await inspect(opened.root, slug);
    if (repo.error) return { ok: false, conflict: true, error: `"${slug}" cannot be read (${repo.error}); remove it with --force` };
    if (repo.dirty) return { ok: false, conflict: true, error: `"${slug}" has ${repo.dirty} uncommitted change(s)` };
    if (repo.ahead === undefined) return { ok: false, conflict: true, error: `"${slug}": cannot tell whether it has unpushed commits; remove it with --force` };
    if (repo.ahead) return { ok: false, conflict: true, error: `"${slug}" has ${repo.ahead} unpushed commit(s)` };
  }
  await moveToTrash("repos", slug, dir);
  return { ok: true };
}

/**
 * Make sure the root exists and is ignored by the workspace git: a clone
 * inside a tracked tree shows up as an untracked gitlink for everyone.
 * Best effort — a missing .gitignore is created, one that already covers
 * the root is left alone. Runs before every clone as well as when the
 * feature is switched on, so a root enabled by editing kraftwerk.yml is
 * ignored by the time the first clone lands.
 */
export async function ensureReposRoot(): Promise<void> {
  const project = await resolveWorkspace(workspaceRoot());
  const root = reposRootFor(project);
  if (!root) return;
  await prepareRoot(project, root);
}

async function prepareRoot(project: ResolvedWorkspace, root: string): Promise<void> {
  await fs.mkdir(root, { recursive: true });
  const entry = ignoreEntryFor(project.root, root);
  if (!entry) return;
  const ignorePath = path.join(project.root, ".gitignore");
  const existing = await fs.readFile(ignorePath, "utf8").catch(() => null);
  if (existing !== null && gitignoreHas(existing, entry)) return;
  const line = `${entry}/\n`;
  await fs.writeFile(ignorePath, existing === null ? line : `${existing}${existing.endsWith("\n") ? "" : "\n"}${line}`).catch(() => {});
}
