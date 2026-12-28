import { createReadStream, createWriteStream, promises as fs } from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type { Readable } from "node:stream";
import { resolveWorkspace } from "../config.js";
import { workspaceRoot } from "./context.js";
import { findTask, noteTaskFile, TASK_FILE, TASK_LOG } from "./boards.js";
import { listProjects, openProjects, safeProjectSlug } from "./projects.js";
import { moveToTrash } from "./trash.js";
import { largeFilesSynced } from "./git.js";
import { reallyInside, resolveInside } from "./inside.js";
import { attachmentsDir, chatsDir, listChatMetas, readMeta } from "./chat/store.js";
import { noteGiven } from "./given-files.js";
import { replaceFile } from "./replace-file.js";

/**
 * Files: the material of the work, any format, as plain folders. Two
 * owners, by how long a file lives:
 *
 *   kraftwerk-data/files/                    workspace files: shared, outlive any project
 *   kraftwerk-data/projects/<slug>/files/    a project's files: briefing, drafts, deliverables
 *
 * Agents own none (they link folders; see agentFilesContext). Being plain
 * folders, agents read and write them like any directory, the workspace
 * git keeps their history, and a delete goes to the trash. Files over
 * LOCAL_OVER_BYTES stay out of git: listed in the root's own .gitignore,
 * shown as "local only". Knowledge is separate: a file becomes evidence in
 * a bundle's references/ through "learn from this" (later).
 *
 * What belongs to a chat stays with the chat (Lukas, 2026-12-25): the files
 * attached to it, shown in it and made in it are in the chat's own folder.
 * The scope "chats" shows them here, a folder per chat that has any
 * (`<chat id>/<file>`), to look at and hand on — never to change: the
 * conversation points at them.
 */

export const WORKSPACE_FILES_DIR = "kraftwerk-data/files";
export const PROJECT_FILES_DIR = "files";
/** Bigger files stay local: kept out of the workspace git. */
export const LOCAL_OVER_BYTES = 25 * 1024 * 1024;
/** Upload cap: a guard against a runaway request, not a policy. */
export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024;
const IGNORE_HEAD = "# kraftwerk: files over 25 MB stay local (not in git)";

/** The files of every chat, a folder per chat: read-only. */
export const CHATS_SCOPE = "chats";

/** "workspace", "chats", "project:<slug>" or "task:<board>/<task>" / "task:<project>/<board>/<task>" (a task's folder). */
export type FilesScope = string;

export interface FileEntry {
  name: string;
  /** Path inside the scope's root, forward slashes. */
  path: string;
  type: "dir" | "file";
  size?: number;
  modifiedAt: string;
  /** dirs: files below it (recursive, capped). */
  count?: number;
  mime?: string;
  /** Over the size limit: kept out of git. */
  local?: boolean;
  /** A chat's folder: its title (`name` stays the folder's, the chat's id). */
  title?: string;
}

export interface FilesListing {
  scope: FilesScope;
  label: string;
  /** The folder, inside the root ("" = the root). */
  path: string;
  /** The root relative to the workspace, for the agent and the UI. */
  root: string;
  entries: FileEntry[];
  /** To look at only: no upload, folder, rename or delete (the chats' files). */
  readOnly?: boolean;
  /** Whoever asks may put a file on this machine's clipboard (`files.copy`); the server adds it. */
  clipboard?: boolean;
}

export interface FilesScopeInfo {
  scope: FilesScope;
  label: string;
  root: string;
  count: number;
  status?: string;
}

const MIME: Record<string, string> = {
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".avif": "image/avif",
  ".heic": "image/heic",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".wav": "audio/wav",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".tsv": "text/tab-separated-values; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".yml": "text/yaml; charset=utf-8",
  ".yaml": "text/yaml; charset=utf-8",
  ".xml": "text/xml; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".log": "text/plain; charset=utf-8",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".zip": "application/zip",
};

export const mimeOf = (name: string): string => MIME[path.extname(name).toLowerCase()] ?? "application/octet-stream";

/** The root folder of a scope, its display label, and the root relative to the workspace. */
export async function scopeRoot(scope: FilesScope): Promise<{ abs: string; rel: string; label: string; workspace: string }> {
  const project = await resolveWorkspace(workspaceRoot());
  const workspace = project.root;
  if (scope === "workspace") {
    const abs = path.join(workspace, WORKSPACE_FILES_DIR);
    return { abs, rel: WORKSPACE_FILES_DIR, label: "Workspace", workspace };
  }
  if (scope === CHATS_SCOPE) {
    const abs = chatsDir();
    return { abs, rel: toPosix(path.relative(workspace, abs)), label: "Chats", workspace };
  }
  const task = /^task:(.+)$/.exec(scope);
  if (task) {
    const t = await findTask(task[1]);
    if (!t) throw new Error(`no task "${task[1]}"`);
    return { abs: t.path, rel: path.relative(workspace, t.path).split(path.sep).join("/"), label: `${t.number} ${t.title}`, workspace };
  }
  const m = /^project:(.+)$/.exec(scope);
  if (!m) throw new Error(`invalid files scope "${scope}"`);
  const slug = safeProjectSlug(m[1]);
  const opened = await openProjects();
  if (!opened.root) throw new Error(opened.error ?? "projects are off");
  const dir = path.join(opened.root, slug);
  if (!(await fs.stat(path.join(dir, "project.yml")).catch(() => null))) throw new Error(`no project "${slug}"`);
  const abs = path.join(dir, PROJECT_FILES_DIR);
  const title = (await listProjects()).projects.find((p) => p.slug === slug)?.title ?? slug;
  return { abs, rel: path.relative(workspace, abs).split(path.sep).join("/"), label: title, workspace };
}

/** A path inside a root: no escaping it — by its text or through a link — and no hidden segments (.gitignore and friends are kraftwerk's). */
async function inside(root: string, rel: string): Promise<string> {
  const abs = await resolveInside(root, rel, { hidden: false });
  if (!abs) throw new Error("invalid path");
  return abs;
}

/** The chat a path of the scope "chats" is in. */
export const chatOfFile = (scope: FilesScope, rel: string): string | undefined => (scope === CHATS_SCOPE ? rel.split("/")[0] || undefined : undefined);

/** The folder of a chat's files, and the path inside it, for a path of the scope "chats". */
async function inChat(rel: string): Promise<{ id: string; root: string; rest: string }> {
  const [id, ...rest] = rel.split("/");
  // readMeta refuses a malformed id before any path is made of it.
  if (!(await readMeta(id))) throw new Error(`no folder "${id}"`);
  return { id, root: attachmentsDir(id), rest: rest.join("/") };
}

function writable(scope: FilesScope): void {
  if (scope === CHATS_SCOPE) throw new Error("a chat's files are read-only here");
}

const toPosix = (p: string) => p.split(path.sep).join("/");

/** Number of files below a folder, stopping at `cap`. */
async function countFiles(dir: string, cap = 5000): Promise<number> {
  let n = 0;
  const walk = async (d: string): Promise<void> => {
    if (n >= cap) return;
    const kids = await fs.readdir(d, { withFileTypes: true }).catch(() => []);
    for (const k of kids) {
      if (k.name.startsWith(".")) continue;
      if (k.isDirectory()) await walk(path.join(d, k.name));
      else if (k.isFile()) n++;
      if (n >= cap) return;
    }
  };
  await walk(dir);
  return n;
}

/* ---------- local-only (over the size limit) ---------- */

async function readIgnore(root: string): Promise<string[]> {
  const raw = await fs.readFile(path.join(root, ".gitignore"), "utf8").catch(() => "");
  return raw.split("\n").filter((l) => l.startsWith("/"));
}

/**
 * Keep `rel` out of git (on) or let it back in (off), in the root's .gitignore. Only kraftwerk's own lines change
 * (the heading and the `/path` lines under it). The file is not offered for writing, but a person or an agent can
 * put lines of their own there by hand — it used to be rewritten down to the `/` lines, and removed with the last
 * of them, which took a `.env` or `node_modules/` line with it and let the next sync commit what it had kept out.
 */
async function markLocal(root: string, rel: string, on: boolean): Promise<void> {
  const line = `/${rel}`;
  const file = path.join(root, ".gitignore");
  const all = (await fs.readFile(file, "utf8").catch(() => "")).split("\n");
  const lines = all.filter((l) => l.startsWith("/"));
  if (on === lines.includes(line)) return;
  const next = on ? [...lines, line] : lines.filter((l) => l !== line);
  const others = all.filter((l) => !l.startsWith("/") && l !== IGNORE_HEAD);
  while (others.length && !others[others.length - 1].trim()) others.pop();
  if (next.length === 0 && others.length === 0) return void (await fs.rm(file, { force: true }));
  const own = next.length ? [IGNORE_HEAD, ...next.sort()] : [];
  await replaceFile(file, `${[...others, ...(others.length && own.length ? [""] : []), ...own].join("\n")}\n`, { follow: true });
}

/* ---------- reading ---------- */

/** The chats that have files, the one used last first. `hidden`: chats the caller is not told about. */
async function chatFolders(hidden: ReadonlySet<string>): Promise<FileEntry[]> {
  const metas = (await listChatMetas()).filter((m) => !hidden.has(m.id)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const all = await Promise.all(
    metas.map(async (m): Promise<FileEntry> => ({ name: m.id, path: m.id, type: "dir", modifiedAt: m.updatedAt, count: await countFiles(attachmentsDir(m.id), 1000), title: m.title || m.id })),
  );
  return all.filter((e) => e.count);
}

const NONE: ReadonlySet<string> = new Set();

async function listChatFiles(rel: string, hidden: ReadonlySet<string>): Promise<FilesListing> {
  const { rel: root, label } = await scopeRoot(CHATS_SCOPE);
  const head = { scope: CHATS_SCOPE, label, path: rel, root, readOnly: true };
  if (!rel) return { ...head, entries: await chatFolders(hidden) };
  const chat = await inChat(rel);
  if (hidden.has(chat.id)) throw new Error(`no folder "${rel}"`);
  const dir = await inside(chat.root, chat.rest);
  if (chat.rest && !(await fs.stat(dir).catch(() => null))?.isDirectory()) throw new Error(`no folder "${rel}"`);
  const entries: FileEntry[] = [];
  for (const k of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const abs = path.join(dir, k.name);
    if (k.name.startsWith(".") || (k.isSymbolicLink() && !(await reallyInside(chat.root, abs)))) continue;
    const s = await fs.stat(abs).catch(() => null);
    if (!s) continue;
    const at = { name: k.name, path: `${chat.id}/${toPosix(path.relative(chat.root, abs))}`, modifiedAt: s.mtime.toISOString() };
    if (s.isDirectory()) entries.push({ ...at, type: "dir", count: await countFiles(abs, 1000) });
    else if (s.isFile()) entries.push({ ...at, type: "file", size: s.size, mime: mimeOf(k.name) });
  }
  entries.sort(byName);
  return { ...head, entries };
}

/** Folders first, then by name. */
const byName = (a: FileEntry, b: FileEntry): number => (a.type === b.type ? a.name.localeCompare(b.name, undefined, { numeric: true }) : a.type === "dir" ? -1 : 1);

export async function listScopes(hidden: ReadonlySet<string> = NONE): Promise<FilesScopeInfo[]> {
  const ws = await scopeRoot("workspace");
  const out: FilesScopeInfo[] = [{ scope: "workspace", label: ws.label, root: ws.rel, count: await countFiles(ws.abs) }];
  const chats = await chatFolders(hidden);
  if (chats.length) {
    const c = await scopeRoot(CHATS_SCOPE);
    out.push({ scope: CHATS_SCOPE, label: c.label, root: c.rel, count: chats.length });
  }
  const projects = await listProjects().catch(() => ({ projects: [] }));
  for (const p of projects.projects) {
    const r = await scopeRoot(`project:${p.slug}`).catch(() => null);
    if (!r) continue;
    out.push({ scope: `project:${p.slug}`, label: p.title, root: r.rel, count: await countFiles(r.abs), status: p.status });
  }
  return out;
}

export async function listFiles(scope: FilesScope, rel = "", hidden: ReadonlySet<string> = NONE): Promise<FilesListing> {
  if (scope === CHATS_SCOPE) return listChatFiles(rel, hidden);
  const root = await scopeRoot(scope);
  const dir = await inside(root.abs, rel);
  const st = await fs.stat(dir).catch(() => null);
  if (rel && !st?.isDirectory()) throw new Error(`no folder "${rel}"`);
  const local = new Set(await readIgnore(root.abs));
  // With kraftwerk sync's file store, a big file syncs like any other instead of staying local (large-files.ts).
  let synced: Promise<boolean> | undefined;
  const kids = st ? await fs.readdir(dir, { withFileTypes: true }) : [];
  const entries: FileEntry[] = [];
  const taskScope = scope.startsWith("task:");
  for (const k of kids) {
    if (k.name.startsWith(".")) continue;
    // A task's own markdown and log are the task, not its files.
    if (taskScope && dir === root.abs && (k.name === TASK_FILE || k.name === TASK_LOG)) continue;
    const abs = path.join(dir, k.name);
    // A link that leads out of the folder is not one of its files.
    if (k.isSymbolicLink() && !(await reallyInside(root.abs, abs))) continue;
    const s = await fs.stat(abs).catch(() => null);
    if (!s) continue;
    const p = toPosix(path.relative(root.abs, abs));
    if (s.isDirectory()) {
      entries.push({ name: k.name, path: p, type: "dir", modifiedAt: s.mtime.toISOString(), count: await countFiles(abs, 1000) });
    } else if (s.isFile()) {
      // A big file dropped in by hand (Finder, an agent) is kept out of git the moment it is seen — unless the file store takes it.
      const big = local.has(`/${p}`) || (s.size > LOCAL_OVER_BYTES && !(await (synced ??= largeFilesSynced())));
      if (big && !local.has(`/${p}`)) await markLocal(root.abs, p, true);
      entries.push({ name: k.name, path: p, type: "file", size: s.size, modifiedAt: s.mtime.toISOString(), mime: mimeOf(k.name), ...(big ? { local: true } : {}) });
    }
  }
  entries.sort(byName);
  return { scope, label: root.label, path: toPosix(path.relative(root.abs, dir)), root: root.rel, entries };
}

/** A file to stream to the browser. */
/** Where a file of a scope is on this machine; throws when there is none, or when it leads out of the root. */
export async function filePath(scope: FilesScope, rel: string): Promise<string> {
  const chat = scope === CHATS_SCOPE ? await inChat(rel) : undefined;
  const abs = chat ? await inside(chat.root, chat.rest) : await inside((await scopeRoot(scope)).abs, rel);
  if (!(await fs.stat(abs).catch(() => null))?.isFile()) throw new Error(`no file "${rel}"`);
  return abs;
}

export async function openFile(scope: FilesScope, rel: string): Promise<{ stream: Readable; size: number; mime: string; name: string }> {
  const abs = await filePath(scope, rel);
  const st = await fs.stat(abs);
  return { stream: createReadStream(abs), size: st.size, mime: mimeOf(abs), name: path.basename(abs) };
}

/* ---------- writing ---------- */

/** A name for an upload: no folders, no control characters, no leading dot. */
function cleanName(name: string): string {
  const base = path.basename(name.replace(/\\/g, "/")).replace(/[\u0000-\u001f\u007f/]/g, "").trim().replace(/^\.+/, "");
  if (!base) throw new Error("invalid file name");
  return base.slice(0, 200);
}

/** "report.pdf" taken -> "report (2).pdf". */
async function freeName(dir: string, name: string): Promise<string> {
  const ext = path.extname(name);
  const stem = name.slice(0, name.length - ext.length);
  let candidate = name;
  for (let n = 2; await fs.stat(path.join(dir, candidate)).then(() => true, () => false); n++) candidate = `${stem} (${n})${ext}`;
  return candidate;
}

/** Stream an upload into a folder; a name already taken gets " (2)". */
export async function saveUpload(scope: FilesScope, dirRel: string, name: string, body: Readable): Promise<FileEntry> {
  writable(scope);
  const root = await scopeRoot(scope);
  const dir = await inside(root.abs, dirRel);
  await fs.mkdir(dir, { recursive: true });
  const final = await freeName(dir, cleanName(name));
  const abs = path.join(dir, final);
  const tmp = path.join(dir, `.upload-${process.pid}-${Date.now()}`);
  let size = 0;
  body.on("data", (c: Buffer) => {
    size += c.length;
    if (size > MAX_UPLOAD_BYTES) body.destroy(new Error("file too large"));
  });
  try {
    await pipeline(body, createWriteStream(tmp));
    if (size === 0) throw new Error("empty file");
    noteGiven(abs);
    await fs.rename(tmp, abs);
  } catch (err) {
    await fs.rm(tmp, { force: true });
    throw err;
  }
  const p = toPosix(path.relative(root.abs, abs));
  const local = size > LOCAL_OVER_BYTES && !(await largeFilesSynced());
  if (local) await markLocal(root.abs, p, true);
  if (scope.startsWith("task:")) await noteTaskFile(scope.slice(5), "added", p).catch(() => {});
  return { name: final, path: p, type: "file", size, modifiedAt: new Date().toISOString(), mime: mimeOf(final), ...(local ? { local: true } : {}) };
}

export async function makeFolder(scope: FilesScope, rel: string): Promise<FileEntry> {
  writable(scope);
  const root = await scopeRoot(scope);
  const abs = await inside(root.abs, rel);
  if (abs === root.abs) throw new Error("folder name is required");
  if (await fs.stat(abs).catch(() => null)) throw new Error(`"${path.basename(abs)}" already exists`);
  await fs.mkdir(abs, { recursive: true });
  return { name: path.basename(abs), path: toPosix(path.relative(root.abs, abs)), type: "dir", modifiedAt: new Date().toISOString(), count: 0 };
}

/** Rename or move inside the scope. Refused when the target exists. */
export async function moveFile(scope: FilesScope, fromRel: string, toRel: string): Promise<void> {
  writable(scope);
  const root = await scopeRoot(scope);
  const from = await inside(root.abs, fromRel);
  const to = await inside(root.abs, toRel);
  if (from === root.abs || to === root.abs) throw new Error("invalid path");
  const st = await fs.stat(from).catch(() => null);
  if (!st) throw new Error(`no file "${fromRel}"`);
  if (await fs.stat(to).catch(() => null)) throw new Error(`"${toRel}" already exists`);
  if (st.isDirectory() && (to + path.sep).startsWith(from + path.sep)) throw new Error("cannot move a folder into itself");
  await fs.mkdir(path.dirname(to), { recursive: true });
  noteGiven(to);
  await fs.rename(from, to);
  if (st.isFile() && st.size > LOCAL_OVER_BYTES) {
    await markLocal(root.abs, toPosix(path.relative(root.abs, from)), false);
    await markLocal(root.abs, toPosix(path.relative(root.abs, to)), true);
  }
}

/** Move a file or folder to the trash (trash/files/<workspace | projects/slug>/<path>). */
export async function deleteFile(scope: FilesScope, rel: string): Promise<void> {
  writable(scope);
  const root = await scopeRoot(scope);
  const abs = await inside(root.abs, rel);
  if (abs === root.abs) throw new Error("invalid path");
  const st = await fs.stat(abs).catch(() => null);
  if (!st) throw new Error(`no file "${rel}"`);
  const p = toPosix(path.relative(root.abs, abs));
  if (scope.startsWith("task:") && (p === TASK_FILE || p === TASK_LOG)) throw new Error("the task's own files cannot be removed");
  const owner = scope === "workspace" ? "workspace" : scope.startsWith("task:") ? `tasks/${scope.slice(5)}` : `projects/${scope.slice("project:".length)}`;
  await moveToTrash("files", `${owner}/${p}`, abs);
  if (st.isFile() && st.size > LOCAL_OVER_BYTES) await markLocal(root.abs, p, false);
  if (scope.startsWith("task:")) await noteTaskFile(scope.slice(5), "removed", p).catch(() => {});
}

/* ---------- what a turn makes ---------- */

/** A file of the files folders on disk, as a turn is followed by it (chat/made-files.ts). */
export interface FileOnDisk {
  scope: FilesScope;
  path: string;
  abs: string;
  changedAt: number;
}

/** What a build leaves in a folder is nobody's result. */
const NO_RESULT = /^(node_modules|vendor|dist|build|target|__pycache__)$/;
/** A folder with more than this is not followed to its end. */
const FOLLOWED = 5000;

/** The files of the workspace, of every project, and of one chat. */
export async function filesOnDisk(chatId: string): Promise<FileOnDisk[]> {
  const out: FileOnDisk[] = [];
  const walk = async (scope: FilesScope, root: string, prefix: string): Promise<void> => {
    let left = FOLLOWED;
    const into = async (dir: string): Promise<void> => {
      for (const k of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
        if (left <= 0) return;
        if (k.name.startsWith(".")) continue;
        const abs = path.join(dir, k.name);
        if (k.isDirectory()) {
          if (!NO_RESULT.test(k.name)) await into(abs);
        } else if (k.isFile()) {
          left--;
          const s = await fs.stat(abs).catch(() => null);
          if (s) out.push({ scope, path: prefix + toPosix(path.relative(root, abs)), abs, changedAt: s.mtimeMs });
        }
      }
    };
    await into(root);
  };
  await walk("workspace", (await scopeRoot("workspace")).abs, "");
  await walk(CHATS_SCOPE, attachmentsDir(chatId), `${chatId}/`);
  const opened = await openProjects().catch(() => null);
  if (opened?.root)
    for (const k of await fs.readdir(opened.root, { withFileTypes: true }).catch(() => []))
      if (k.isDirectory() && !k.name.startsWith(".")) await walk(`project:${k.name}`, path.join(opened.root, k.name, PROJECT_FILES_DIR), "");
  return out;
}

/* ---------- context for agents ---------- */

/** "files/ (23 files; recent: designs/home-v3.png 2026-10-05, …)" — where the files are, not every file. */
export async function filesSummary(scope: FilesScope, recent = 5): Promise<{ root: string; count: number; recent: { path: string; at: string }[] } | null> {
  // The chats' folder holds their transcripts too: it is browsed (listChatFiles), never walked.
  const root = scope === CHATS_SCOPE ? null : await scopeRoot(scope).catch(() => null);
  if (!root) return null;
  const all: { path: string; at: string }[] = [];
  const walk = async (d: string): Promise<void> => {
    if (all.length > 5000) return;
    for (const k of await fs.readdir(d, { withFileTypes: true }).catch(() => [])) {
      if (k.name.startsWith(".")) continue;
      const abs = path.join(d, k.name);
      if (k.isDirectory()) await walk(abs);
      else if (k.isFile()) {
        const s = await fs.stat(abs).catch(() => null);
        if (s) all.push({ path: toPosix(path.relative(root.abs, abs)), at: s.mtime.toISOString() });
      }
    }
  };
  await walk(root.abs);
  all.sort((a, b) => b.at.localeCompare(a.at));
  return { root: root.rel, count: all.length, recent: all.slice(0, recent) };
}

/** The "## Files" block of a session's context: the folder to use, what is in it lately. */
export async function filesContext(scope: FilesScope, heading: string, intro: string): Promise<string> {
  const s = await filesSummary(scope);
  if (!s) return "";
  const recent = s.recent.map((r) => `  - ${r.path} (${r.at.slice(0, 10)})`).join("\n");
  return (
    `## ${heading}\n${intro} ${s.root}/ — ${s.count} file${s.count === 1 ? "" : "s"}` +
    (recent ? `, most recently changed:\n${recent}\n` : " (empty so far)\n") +
    `Read and write them there like any folder; put what you produce for the user in ${s.root}/deliverables/. ` +
    `Only finished work and the material the user gave you belong here — scratch, intermediate and downloaded files go to your temp folder (see Temporary files), never into this folder. ` +
    `Files over 25 MB stay out of git automatically. Delete nothing there unless asked.`
  );
}
