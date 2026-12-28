import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, promises as fsp } from "node:fs";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { namesDotGit, whereInside } from "./inside.js";
import { replaceFile } from "./replace-file.js";

/**
 * kraftwerk sync's second lane: large files go to the workspace's file store
 * in kraftwerk cloud (beside its git repository, kraftwerk-cloud
 * git-files.ts), not into git. git keeps every version forever and takes at
 * most 100 MB per push; a 250 MB zip in one commit blocked a workspace's sync
 * for ten days (2026-12-18).
 *
 * - A new file over LARGE_FILE_BYTES under the synced roots is uploaded (by
 *   its SHA-256, in chunks that go on where they broke off) and recorded in
 *   the manifest, MANIFEST: path → hash and size. The manifest is a small
 *   text file in git, so it travels, merges and has history like any other.
 * - The file itself stays out of git through the repo's own
 *   .git/info/exclude (a block kraftwerk writes), on every machine alike.
 * - After a round's pull, what the manifest names and this machine lacks or
 *   has older is downloaded; what the manifest dropped goes to the trash here.
 *   Where both sides changed a file, the remote's version wins and this
 *   machine's is kept beside it, as with text (git.ts mergeTheirs).
 * - What this machine last agreed with the manifest is kept in
 *   .git/kraftwerk/large-files.json (path → hash, size, mtime): the base that
 *   tells "I changed it" from "they changed it", and a hash cache.
 *
 * A file git already tracks stays in git (no migration, nothing vanishes for
 * an older kraftwerk); the size guard in git.ts holds back one that grew too
 * large. Only a remote that is the workspace's kraftwerk cloud repository has
 * a store; anything else keeps the guard alone.
 */

export const LARGE_FILE_BYTES = 5 * 1024 * 1024;
/** The manifest, relative to the workspace root. */
export const MANIFEST = "kraftwerk-data/large-files.json";
const CHUNK_BYTES = 16 * 1024 * 1024;
const CHECK_BATCH = 500;
const EXCLUDE_BEGIN = "# kraftwerk sync: large files, kept in the file store (see kraftwerk-data/large-files.json)";
const EXCLUDE_END = "# kraftwerk sync: end of large files";

export interface LargeFileEntry {
  sha256: string;
  size: number;
}
interface LocalEntry extends LargeFileEntry {
  mtimeMs: number;
}

/** Where a workspace's file store is and how to sign in to it. */
export interface FileStore {
  /** Ends with a slash: <cloud>/git/<ws>.files/ */
  base: string;
  /** "Authorization: Basic …" */
  header: string;
}

export interface LargeFilesContext {
  repoRoot: string;
  /** Absolute .git directory. */
  gitDir: string;
  /** Absolute manifest path. */
  manifest: string;
  store: FileStore;
  /** Untracked files over LARGE_FILE_BYTES the git status lists (repo-relative). */
  candidates: string[];
  /** Where this machine's version of a file both sides changed is kept (git.ts conflictPath). */
  copyName: (file: string, taken: (p: string) => boolean) => string;
  /** A file the manifest dropped, moved out of the way (the workspace trash). */
  discard: (abs: string, file: string) => Promise<void>;
}

export interface LargeFilesResult {
  ok: boolean;
  error?: string;
  /** The cloud has no file store (an older kraftwerk cloud): nothing was touched. */
  unavailable?: boolean;
  uploaded?: string[];
  downloaded?: string[];
  removed?: string[];
  kept?: { path: string; copy: string }[];
  /** Manifest paths that are not a place inside the repository on this machine: nothing was read or written there. */
  refused?: string[];
}

/** One path as a .gitignore line that matches it and nothing else: anchored, wildcards and trailing blanks escaped. */
export function ignoreLineFor(file: string): string {
  const escaped = file.replace(/[\\*?[\]]/g, "\\$&").replace(/ +$/, (sp) => sp.replace(/ /g, "\\ "));
  return `/${escaped}`;
}

/** The file store of a kraftwerk cloud repository URL, or undefined for any other remote. */
export function fileStoreUrl(remoteUrl: string): string | undefined {
  try {
    const u = new URL(remoteUrl);
    const m = /^\/git\/(ws_[a-z0-9]+)\.git$/.exec(u.pathname);
    return m && !u.username && !u.password ? `${u.origin}/git/${m[1]}.files/` : undefined;
  } catch {
    return undefined;
  }
}

/* ---------- manifest and local state ---------- */

/** One entry per line, sorted: two machines adding different files merge without a conflict. */
export function formatManifest(files: Record<string, LargeFileEntry>): string {
  const keys = Object.keys(files).sort();
  const lines = keys.map((k, i) => `    ${JSON.stringify(k)}: ${JSON.stringify({ sha256: files[k].sha256, size: files[k].size })}${i < keys.length - 1 ? "," : ""}`);
  return `{\n  "version": 1,\n  "files": {\n${lines.join("\n")}${lines.length ? "\n" : ""}  }\n}\n`;
}

export async function readManifest(file: string): Promise<Record<string, LargeFileEntry>> {
  const raw = await fsp.readFile(file, "utf8").catch(() => "");
  if (!raw.trim()) return {};
  const parsed = JSON.parse(raw) as { files?: Record<string, LargeFileEntry> };
  const out: Record<string, LargeFileEntry> = {};
  for (const [k, v] of Object.entries(parsed.files ?? {})) {
    if (v && /^[0-9a-f]{64}$/.test(String(v.sha256)) && Number.isSafeInteger(v.size) && safeRel(k)) out[k] = { sha256: v.sha256, size: v.size };
  }
  return out;
}

/**
 * A manifest path names a file inside the repo, never above it or in a .git — under any name a file system
 * takes for it (.GIT on macOS and Windows). The manifest comes with a pull: whoever can push writes it.
 */
function safeRel(p: string): boolean {
  if (!p || p.startsWith("/") || p.includes("\\") || p.includes("\0")) return false;
  return p.split("/").every((seg) => seg && seg !== "." && seg !== ".." && !namesDotGit(seg));
}

/**
 * Where a manifest path is on this machine, or null when that is not inside the repository on disk: behind
 * a link that leads out of it (a committed link to ~/.ssh), or in a .git a link leads into. A download
 * moves the file that is there aside and puts the store's in its place, so the text of the path is not
 * enough. A file that is not there yet is judged by the folder it would be in.
 */
async function placeOf(repoRoot: string, file: string): Promise<string | null> {
  if (!safeRel(file)) return null;
  const abs = path.join(repoRoot, file);
  const real = await whereInside(repoRoot, abs);
  return real === null || real.split(path.sep).some(namesDotGit) ? null : abs;
}

async function writeAtomic(file: string, text: string): Promise<void> {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await replaceFile(tmp, text);
  await fsp.rename(tmp, file);
}

const statePath = (gitDir: string): string => path.join(gitDir, "kraftwerk", "large-files.json");

async function readState(gitDir: string): Promise<Record<string, LocalEntry>> {
  try {
    return (JSON.parse(await fsp.readFile(statePath(gitDir), "utf8")) as { files: Record<string, LocalEntry> }).files ?? {};
  } catch {
    return {};
  }
}

const writeState = (gitDir: string, files: Record<string, LocalEntry>): Promise<void> => writeAtomic(statePath(gitDir), JSON.stringify({ files }, null, 1));

/** The managed block in .git/info/exclude: the store's files and the ones on their way there stay out of git. */
export async function writeExclude(gitDir: string, paths: string[]): Promise<void> {
  const file = path.join(gitDir, "info", "exclude");
  const raw = await fsp.readFile(file, "utf8").catch(() => "");
  const lines = raw.split("\n");
  const begin = lines.indexOf(EXCLUDE_BEGIN);
  const end = lines.indexOf(EXCLUDE_END);
  const others = begin >= 0 && end > begin ? [...lines.slice(0, begin), ...lines.slice(end + 1)] : lines;
  while (others.length && !others[others.length - 1].trim()) others.pop();
  const block = paths.length ? [EXCLUDE_BEGIN, ...[...new Set(paths)].sort().map(ignoreLineFor), EXCLUDE_END] : [];
  const next = `${[...others, ...(others.length && block.length ? [""] : []), ...block].join("\n")}\n`;
  if (next !== raw) await writeAtomic(file, next);
}

/* ---------- hashing ---------- */

async function hashFile(abs: string): Promise<string> {
  const h = createHash("sha256");
  await pipeline(createReadStream(abs), h);
  return h.digest("hex");
}

/** A file's hash, from the local state when its size and mtime say it is unchanged. */
async function hashOf(abs: string, st: { size: number; mtimeMs: number }, known?: LocalEntry): Promise<string> {
  return known && known.size === st.size && known.mtimeMs === st.mtimeMs ? known.sha256 : hashFile(abs);
}

/* ---------- the store ---------- */

class StoreError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function storeCall(store: FileStore, rest: string, init: RequestInit = {}): Promise<Response> {
  const colon = store.header.indexOf(":");
  const headers = new Headers(init.headers);
  headers.set(store.header.slice(0, colon).trim(), store.header.slice(colon + 1).trim());
  const r = await fetch(store.base + rest, { ...init, headers });
  if (r.status >= 400 && r.status !== 409) {
    const text = await r.text().catch(() => "");
    let msg = text;
    try {
      msg = (JSON.parse(text) as { error?: string }).error ?? text;
    } catch {}
    throw new StoreError(`file store: HTTP ${r.status} ${msg.trim()}`.trim(), r.status);
  }
  return r;
}

async function missingOf(store: FileStore, hashes: string[]): Promise<Set<string>> {
  const missing = new Set<string>();
  for (let i = 0; i < hashes.length || i === 0; i += CHECK_BATCH) {
    const r = await storeCall(store, "missing", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ hashes: hashes.slice(i, i + CHECK_BATCH) }) });
    for (const h of ((await r.json()) as { missing: string[] }).missing) missing.add(h);
    if (hashes.length === 0) break;
  }
  return missing;
}

async function readChunk(abs: string, offset: number, length: number): Promise<Buffer> {
  const fh = await fsp.open(abs, "r");
  try {
    const buf = Buffer.alloc(length);
    const { bytesRead } = await fh.read(buf, 0, length, offset);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

/** Upload one file in chunks; a 409 says where the store's copy of the upload stands, and it goes on from there. */
async function upload(store: FileStore, abs: string, sha: string, size: number): Promise<void> {
  let offset = 0;
  for (let guard = 0; offset < size && guard < 10_000; guard++) {
    const chunk = await readChunk(abs, offset, Math.min(CHUNK_BYTES, size - offset));
    if (!chunk.length) throw new Error(`${abs} shrank while it was uploaded`);
    const r = await storeCall(store, `${sha}?size=${size}&offset=${offset}`, { method: "PUT", headers: { "content-type": "application/octet-stream" }, body: new Uint8Array(chunk) });
    const body = (await r.json()) as { received?: number; stored?: boolean };
    if (body.stored) return;
    if (typeof body.received !== "number") throw new Error("file store: no progress reported");
    offset = body.received;
  }
}

/** Download into .git/kraftwerk/tmp, check the hash, then move into place. */
async function download(ctx: LargeFilesContext, file: string, abs: string, e: LargeFileEntry): Promise<void> {
  const r = await storeCall(ctx.store, e.sha256);
  if (!r.body) throw new Error(`file store: no body for ${file}`);
  const tmpDir = path.join(ctx.gitDir, "kraftwerk", "tmp");
  await fsp.mkdir(tmpDir, { recursive: true });
  const tmp = path.join(tmpDir, `${e.sha256}.${process.pid}.download`);
  const h = createHash("sha256");
  const tap = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      h.update(chunk);
      cb(null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(r.body as never), tap, createWriteStream(tmp));
    if (h.digest("hex") !== e.sha256) throw new Error(`file store: ${file} arrived damaged (hash differs)`);
    await fsp.mkdir(path.dirname(abs), { recursive: true });
    await fsp.rename(tmp, abs);
  } finally {
    await fsp.rm(tmp, { force: true });
  }
}

const fail = (err: unknown): LargeFilesResult =>
  err instanceof StoreError && err.status === 404 && /not a kraftwerk sync repository path/i.test(err.message)
    ? { ok: true, unavailable: true }
    : { ok: false, error: (err as Error).message || String(err) };

/* ---------- the two halves of a round ---------- */

/**
 * Before the commit: what changed here goes up. New and changed large files
 * are uploaded and recorded in the manifest; a file deleted here leaves it.
 * The manifest only ever names a file the store has.
 */
export async function largeFilesUp(ctx: LargeFilesContext): Promise<LargeFilesResult> {
  try {
    // Asked first, even with nothing to send: an older cloud without a store says so here, before anything is touched.
    await missingOf(ctx.store, []);
    const manifest = await readManifest(ctx.manifest);
    const base = await readState(ctx.gitDir);
    const candidates = new Set(ctx.candidates.filter(safeRel));
    const send: { file: string; sha: string; size: number; mtimeMs: number }[] = [];
    let changed = false;
    const removed: string[] = [];
    for (const file of new Set([...Object.keys(manifest), ...Object.keys(base), ...candidates])) {
      // A path that is not a place in this repository is neither read (and uploaded) nor taken for deleted.
      const abs = await placeOf(ctx.repoRoot, file);
      if (!abs) continue;
      const st = await fsp.stat(abs).catch(() => null);
      const m = manifest[file];
      const b = base[file];
      if (st?.isFile()) {
        const sha = await hashOf(abs, st, b);
        if (m && m.sha256 === sha) {
          base[file] = { sha256: sha, size: st.size, mtimeMs: st.mtimeMs };
          continue;
        }
        // The manifest moved on since this machine last agreed with it: that is the down half's to settle.
        if (m && (!b || b.sha256 !== m.sha256)) continue;
        send.push({ file, sha, size: st.size, mtimeMs: st.mtimeMs });
      } else if (m && b && b.sha256 === m.sha256) {
        // Gone here, and it was the manifest's version: deleted here.
        delete manifest[file];
        delete base[file];
        removed.push(file);
        changed = true;
      } else if (!m && b) delete base[file];
    }
    const missing = send.length ? await missingOf(ctx.store, [...new Set(send.map((s) => s.sha))]) : new Set<string>();
    const uploaded: string[] = [];
    for (const s of send) {
      if (missing.has(s.sha)) {
        await upload(ctx.store, path.join(ctx.repoRoot, s.file), s.sha, s.size);
        missing.delete(s.sha);
      }
      manifest[s.file] = { sha256: s.sha, size: s.size };
      base[s.file] = { sha256: s.sha, size: s.size, mtimeMs: s.mtimeMs };
      uploaded.push(s.file);
      changed = true;
    }
    if (changed) await writeAtomic(ctx.manifest, formatManifest(manifest));
    await writeState(ctx.gitDir, base);
    await writeExclude(ctx.gitDir, [...Object.keys(manifest), ...candidates]);
    return { ok: true, uploaded, removed };
  } catch (err) {
    const result = fail(err);
    if (result.unavailable) return result;
    // Whatever was not uploaded stays out of git all the same: it must never land in a commit.
    await writeExclude(ctx.gitDir, [...Object.keys(await readManifest(ctx.manifest).catch(() => ({}))), ...ctx.candidates.filter(safeRel)]).catch(() => {});
    return result;
  }
}

/**
 * After the pull: what changed elsewhere comes down. A file the manifest
 * names that is missing here or older is downloaded; one it dropped is
 * discarded where this machine did not change it; where both changed it,
 * this machine's version is kept beside the remote's.
 */
export async function largeFilesDown(ctx: LargeFilesContext): Promise<LargeFilesResult> {
  try {
    const manifest = await readManifest(ctx.manifest);
    const base = await readState(ctx.gitDir);
    const downloaded: string[] = [];
    const removed: string[] = [];
    const kept: { path: string; copy: string }[] = [];
    const refused: string[] = [];
    for (const [file, e] of Object.entries(manifest)) {
      const abs = await placeOf(ctx.repoRoot, file);
      if (!abs) {
        refused.push(file);
        continue;
      }
      const st = await fsp.stat(abs).catch(() => null);
      const b = base[file];
      if (st?.isFile()) {
        if (b && b.sha256 === e.sha256 && b.size === st.size && b.mtimeMs === st.mtimeMs) continue;
        const sha = await hashOf(abs, st, b);
        if (sha === e.sha256) {
          base[file] = { ...e, mtimeMs: st.mtimeMs };
          continue;
        }
        if (!b || b.sha256 !== sha) {
          // Changed here too: ours goes beside theirs, and up the next round as a file of its own.
          const copy = ctx.copyName(file, (p) => Object.prototype.hasOwnProperty.call(manifest, p) || existsSync(path.join(ctx.repoRoot, p)));
          await fsp.rename(abs, path.join(ctx.repoRoot, copy));
          kept.push({ path: file, copy });
        }
      } else if (st) continue; // a folder where the file should be: left for a person
      await download(ctx, file, abs, e);
      const now = await fsp.stat(abs);
      base[file] = { ...e, mtimeMs: now.mtimeMs };
      downloaded.push(file);
    }
    for (const [file, b] of Object.entries(base)) {
      if (manifest[file]) continue;
      const abs = await placeOf(ctx.repoRoot, file);
      const st = abs ? await fsp.stat(abs).catch(() => null) : null;
      if (abs && st?.isFile() && (await hashOf(abs, st, b)) === b.sha256) {
        await ctx.discard(abs, file);
        removed.push(file);
      }
      delete base[file];
    }
    await writeState(ctx.gitDir, base);
    await writeExclude(ctx.gitDir, [...Object.keys(manifest), ...ctx.candidates.filter(safeRel)]);
    return { ok: true, downloaded, removed, kept, refused };
  } catch (err) {
    return fail(err);
  }
}

/** What the manifest holds, for the git screen. */
export async function largeFilesSummary(manifestPath: string): Promise<{ count: number; bytes: number } | undefined> {
  const m = await readManifest(manifestPath).catch(() => ({}) as Record<string, LargeFileEntry>);
  const entries = Object.values(m);
  return entries.length ? { count: entries.length, bytes: entries.reduce((n, e) => n + e.size, 0) } : undefined;
}
