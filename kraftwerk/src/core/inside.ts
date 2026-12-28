import { promises as fs } from "node:fs";
import path from "node:path";
import { replaceFile } from "./replace-file.js";

/**
 * A path that must stay inside a folder — a file of the workspace's files, a deck's picture, a clone's
 * source, an app's page. Two questions, both answered here so every place asks them the same way:
 * does the path say so (`below`), and is it so on disk (`reallyInside`)? The second is the one a plain
 * text check misses: a link inside the folder that leads out of it (a committed link to ~/.ssh) reads
 * and writes whatever it points at.
 */

/**
 * `rel` below `root`, going by its text: relative, forward or back slashes, no way up, no NUL.
 * `hidden: false` refuses dot segments too (.env, .git, .gitignore). Null for anything else;
 * an empty `rel` is the root itself.
 */
export function below(root: string, rel: string, opts: { hidden?: boolean } = {}): string | null {
  if (rel.includes("\0") || path.isAbsolute(rel) || /^[a-z]:/i.test(rel)) return null;
  const parts = rel.split(/[\\/]/).filter((s) => s !== "" && s !== ".");
  if (parts.some((s) => s === ".." || (opts.hidden === false && s.startsWith(".")))) return null;
  const base = path.resolve(root);
  const abs = path.resolve(base, ...parts);
  return abs === base || abs.startsWith(base + path.sep) ? abs : null;
}

/**
 * Where a path is on disk with every link followed. What is not there yet is taken as written, below
 * the nearest folder that is; a link that leads nowhere is null (a write would create its target).
 */
async function onDisk(p: string): Promise<string | null> {
  const rest: string[] = [];
  let at = path.resolve(p);
  for (;;) {
    const real = await fs.realpath(at).catch(() => null);
    if (real) return path.join(real, ...rest);
    if ((await fs.lstat(at).catch(() => null))?.isSymbolicLink()) return null;
    const up = path.dirname(at);
    if (up === at) return path.join(at, ...rest);
    rest.unshift(path.basename(at));
    at = up;
  }
}

/**
 * Whether `abs` is inside `root` on disk. The root may itself be a link (the owner put it there);
 * what is refused is a link inside it that leads out, for a read as for a write. A file that does
 * not exist yet is judged by the folder it would be in.
 */
export async function reallyInside(root: string, abs: string): Promise<boolean> {
  return (await whereInside(root, abs)) !== null;
}

/**
 * Where `abs` is below `root` on disk, with every link followed: its path from the root ("" for the root
 * itself), or null when it is outside. For a place that must also not be a certain folder inside the root
 * (a repository's .git), whatever name or link leads there.
 */
export async function whereInside(root: string, abs: string): Promise<string | null> {
  const [base, at] = await Promise.all([onDisk(root), onDisk(abs)]);
  if (!base || !at) return null;
  if (at === base) return "";
  return at.startsWith(base + path.sep) ? at.slice(base.length + 1) : null;
}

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

/** Both at once: `rel` inside `root` by its text and on disk, as an absolute path; null otherwise. */
export async function resolveInside(root: string, rel: string, opts: { hidden?: boolean } = {}): Promise<string | null> {
  const abs = below(root, rel, opts);
  return abs && (await reallyInside(root, abs)) ? abs : null;
}

/**
 * The text of `file`, which must lie inside `root` on disk. Null when it is not there or cannot be read — and
 * when it is, or lies behind, a link that leads out of `root`. The workspace's own records (a project's brief,
 * a contact, a concept) are read by name; the folder they are in comes with the workspace, and a link someone
 * committed there (brief.md → ~/.ssh/id_ed25519) would hand that file to whoever may read the record.
 */
export async function readTextInside(root: string, file: string): Promise<string | null> {
  if (!(await reallyInside(root, file))) return null;
  return fs.readFile(file, "utf8").catch(() => null);
}

/**
 * A file of one of the workspace's things: `name` in its folder `dir` (an agent's journal.md, a deck's deck.md).
 * Null when it is not there, or is, or lies behind, a link that leads away from the folder all things of its kind
 * are in. The lint rule kw/record-reads keeps plain readFile out of the modules that read such things.
 */
export const readRecord = (dir: string, name: string): Promise<string | null> => readTextInside(path.dirname(dir), path.join(dir, name));

/** The same where the file has to be there: throws when it is not. */
export async function needRecord(dir: string, name: string): Promise<string> {
  const text = await readRecord(dir, name);
  if (text === null) throw Object.assign(new Error(`${path.basename(dir)}/${name} is not there`), { code: "ENOENT" });
  return text;
}

/** Write `file`, which must lie inside `root` on disk: through a link that leads out of `root` nothing is written. */
export async function writeInside(root: string, file: string, data: string): Promise<void> {
  if (!(await reallyInside(root, file))) throw new Error(`not written: ${path.basename(file)} is a link that leads out of ${path.basename(root)}/`);
  // A link that stays inside is a file like any other: written through, not replaced.
  await replaceFile(file, data, { follow: true });
}
