import { promises as fs } from "node:fs";
import path from "node:path";
import { resolveWorkspace, whiteboardsRootFor, type ResolvedWorkspace } from "../../config.js";
import { changed } from "../changes.js";
import { workspaceRoot } from "../context.js";
import { openProjects, safeProjectSlug } from "../projects.js";
import { replaceFile } from "../replace-file.js";
import { SLUG_RE, slugify } from "../slug.js";
import { moveToTrash } from "../trash.js";
import { COLOR_NAMES, describeElements, parseWhiteboard, readWhiteboard, serializeWhiteboard, starterWhiteboard, type WbElement, type WhiteboardDoc, type WhiteboardWarning } from "./doc.js";
import { WHITEBOARD_FILE, WHITEBOARDS_DIR } from "./names.js";
import { PAPER, viewOf, whiteboardSvg } from "./svg.js";

export { parseWhiteboard, readWhiteboard, serializeWhiteboard, describeElements, boundsOf, COLORS, COLOR_NAMES, ELEMENT_TYPES, type WbElement, type WhiteboardDoc, type WhiteboardWarning, type ColorName, type ElementType, type Point } from "./doc.js";
export { whiteboardSvg, elementSvg, viewOf } from "./svg.js";
export { mergeWhiteboards } from "./merge.js";
export { WHITEBOARD_FILE, WHITEBOARDS_DIR };

/**
 * Whiteboards: a free canvas of sticky notes, shapes, text, connectors and
 * pen strokes — one folder per board with a whiteboard.json (doc.ts) and
 * exports/ (what `render` wrote). A project's boards live in
 * projects/<p>/whiteboards/, the workspace's under the whiteboards root.
 * The drawing is SVG (svg.ts), the same for the editor, the glance, a
 * chat's inline picture and the files an agent looks at. People move things
 * around in the editor; agents write the JSON and look at `render --png`.
 */

export const EXPORTS_DIR = "exports";

export interface WhiteboardRef {
  project?: string;
  name: string;
}

export interface WhiteboardSummary extends WhiteboardRef {
  title: string;
  /** How many elements are on it. */
  elements: number;
  /** The same in words: "3 notes, 2 shapes, 1 connector". */
  holds: string;
  path: string;
  updatedAt?: string;
  /** Set when whiteboard.json cannot be read; the page shows the raw file. */
  error?: string;
}

export interface WhiteboardDetail extends WhiteboardSummary {
  doc: WhiteboardDoc;
  /** whiteboard.json as it is on disk. */
  source: string;
  warnings: WhiteboardWarning[];
  /** What exports/ holds. */
  exports: string[];
}

export interface WhiteboardsView {
  enabled: boolean;
  root?: string;
  whiteboards: WhiteboardSummary[];
  error?: string;
}

/* ---------- root ---------- */

export async function openWhiteboards(): Promise<{ project?: ResolvedWorkspace; root?: string; off?: boolean; error?: string }> {
  let project: ResolvedWorkspace;
  try {
    project = await resolveWorkspace(workspaceRoot());
  } catch (err) {
    return { error: (err as Error).message };
  }
  const root = whiteboardsRootFor(project);
  if (!root) return { off: true, error: "whiteboards are off (enable them in settings or add `whiteboards:` to kraftwerk.yml)" };
  return { project, root };
}

/** Make sure the workspace whiteboards root exists; runs when the feature is switched on. */
export async function ensureWhiteboardsRoot(): Promise<void> {
  const opened = await openWhiteboards();
  if (opened.root) await fs.mkdir(opened.root, { recursive: true });
}

async function requireRoot(): Promise<string> {
  const opened = await openWhiteboards();
  if (!opened.root) throw new Error(opened.error ?? "whiteboards are off");
  return opened.root;
}

export function safeWhiteboardSlug(slug: string): string {
  if (!SLUG_RE.test(slug)) throw new Error(`invalid whiteboard name "${slug}"`);
  return slug;
}

/** The folder a board lives in: inside its project (projects must be on) or under the workspace root. */
export async function whiteboardDir(ref: WhiteboardRef): Promise<string> {
  const root = await requireRoot();
  const name = safeWhiteboardSlug(ref.name);
  if (!ref.project) return path.join(root, name);
  const projects = await openProjects();
  if (!projects.root) throw new Error(projects.error ?? "projects are off");
  const dir = path.join(projects.root, safeProjectSlug(ref.project));
  if (!(await fs.stat(path.join(dir, "project.yml")).catch(() => null))) throw new Error(`no project "${ref.project}"`);
  return path.join(dir, WHITEBOARDS_DIR, name);
}

/** "<project>/<name>" or "<name>". */
export const whiteboardKey = (ref: WhiteboardRef): string => (ref.project ? `${ref.project}/${ref.name}` : ref.name);

const missing = (ref: WhiteboardRef): Error => new Error(`no whiteboard "${whiteboardKey(ref)}"`);

/* ---------- reads ---------- */

async function slugsIn(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  const out: string[] = [];
  for (const e of entries) {
    if (!e.isDirectory() || !SLUG_RE.test(e.name)) continue;
    if (await fs.stat(path.join(dir, e.name, WHITEBOARD_FILE)).catch(() => null)) out.push(e.name);
  }
  return out.sort();
}

async function readSummary(ref: WhiteboardRef, dir: string, raw?: string): Promise<WhiteboardSummary> {
  const file = path.join(dir, WHITEBOARD_FILE);
  const source = raw ?? (await fs.readFile(file, "utf8"));
  const st = await fs.stat(file).catch(() => null);
  const base = { ...ref, path: dir, ...(st ? { updatedAt: new Date(st.mtimeMs).toISOString() } : {}) };
  try {
    const { doc } = parseWhiteboard(source);
    return { ...base, title: doc.title || ref.name, elements: doc.elements.length, holds: describeElements(doc) };
  } catch (err) {
    return { ...base, title: ref.name, elements: 0, holds: "unreadable", error: (err as Error).message };
  }
}

/** The boards of a project, or the workspace's when no project is given. */
export async function listWhiteboards(project?: string): Promise<WhiteboardsView> {
  const opened = await openWhiteboards();
  if (!opened.root) return { enabled: false, whiteboards: [], error: opened.error };
  let dir: string;
  if (project) {
    const projects = await openProjects();
    if (!projects.root) return { enabled: true, root: opened.root, whiteboards: [], error: projects.error };
    dir = path.join(projects.root, safeProjectSlug(project), WHITEBOARDS_DIR);
  } else dir = opened.root;
  const whiteboards = await Promise.all((await slugsIn(dir)).map((name) => readSummary({ ...(project ? { project } : {}), name }, path.join(dir, name))));
  return { enabled: true, root: opened.root, whiteboards };
}

/** Every board of the workspace: the workspace's first, then each project's. */
export async function listAllWhiteboards(): Promise<WhiteboardSummary[]> {
  const opened = await openWhiteboards();
  if (!opened.root) return [];
  const out = (await listWhiteboards()).whiteboards;
  const projects = await openProjects();
  if (projects.root) {
    const slugs = (await fs.readdir(projects.root, { withFileTypes: true }).catch(() => [])).filter((e) => e.isDirectory() && SLUG_RE.test(e.name)).map((e) => e.name);
    for (const p of slugs.sort()) out.push(...(await listWhiteboards(p).catch(() => ({ whiteboards: [] as WhiteboardSummary[] }))).whiteboards);
  }
  return out;
}

async function filesIn(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  return entries.filter((e) => e.isFile() && !e.name.startsWith(".")).map((e) => e.name).sort();
}

export async function getWhiteboard(ref: WhiteboardRef): Promise<WhiteboardDetail | null> {
  const dir = await whiteboardDir(ref);
  const source = await fs.readFile(path.join(dir, WHITEBOARD_FILE), "utf8").catch(() => null);
  if (source === null) return null;
  const summary = await readSummary(ref, dir, source);
  const exports = await filesIn(path.join(dir, EXPORTS_DIR));
  if (summary.error) return { ...summary, doc: { title: ref.name, elements: [] }, source, warnings: [{ message: `whiteboard.json cannot be read: ${summary.error}` }], exports };
  const { doc, warnings } = parseWhiteboard(source);
  return { ...summary, doc, source, warnings, exports };
}

async function requireWhiteboard(ref: WhiteboardRef): Promise<WhiteboardDetail> {
  const d = await getWhiteboard(ref);
  if (!d) throw missing(ref);
  return d;
}

/** The board's document; throws when there is none or its file cannot be read. */
async function docOf(ref: WhiteboardRef): Promise<WhiteboardDoc> {
  const d = await requireWhiteboard(ref);
  if (d.error) throw new Error(`whiteboard.json cannot be read: ${d.error}`);
  return d.doc;
}

/* ---------- the picture ---------- */

/** The board as an SVG document (`maxWidth` scales a wide one down). */
export async function whiteboardPicture(ref: WhiteboardRef, opts: { maxWidth?: number } = {}): Promise<string> {
  return whiteboardSvg(await docOf(ref), opts);
}

/** Why the last PNG could not be drawn. */
let pngProblem = "";
export const whiteboardPngProblem = (): string => pngProblem;

/**
 * The board as a PNG, drawn by a headless browser (the one that draws the
 * slides, presentations/browser.ts); null when the machine has none.
 * `width` is the picture's width in pixels (the board is scaled to it, at
 * most twice its own size).
 */
export async function whiteboardPng(ref: WhiteboardRef, opts: { width?: number } = {}): Promise<Uint8Array | null> {
  const doc = await docOf(ref);
  const view = viewOf(doc);
  const width = Math.round(Math.min(4096, Math.max(160, opts.width ?? Math.min(2400, view.w * 2))));
  const height = Math.max(1, Math.round((width * view.h) / view.w));
  const svg = whiteboardSvg(doc).replace(/ width="\d+" height="\d+"/, ` width="${width}" height="${height}"`);
  const html = `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;background:${PAPER}">${svg}</body></html>`;
  const { browserProblem, withDeckPage } = await import("../presentations/browser.js");
  const png = await withDeckPage(html, { width, height }, async (page) => new Uint8Array(await page.locator("svg").nth(0).screenshot({ type: "png" })));
  if (!png) pngProblem = browserProblem();
  return png;
}

export type ExportFormat = "svg" | "png";

export interface ExportResult {
  /** Files written, absolute. */
  files: string[];
  /** Why a format was left out (no browser for the PNG). */
  skipped: string[];
}

/** Write the board's SVG or PNG into exports/ (or `outDir`). */
export async function exportWhiteboard(ref: WhiteboardRef, formats: ExportFormat[], opts: { outDir?: string; width?: number } = {}): Promise<ExportResult> {
  const dir = await whiteboardDir(ref);
  const doc = await docOf(ref);
  const out = opts.outDir ? path.resolve(opts.outDir) : path.join(dir, EXPORTS_DIR);
  await fs.mkdir(out, { recursive: true });
  const files: string[] = [];
  const skipped: string[] = [];
  for (const format of formats) {
    const file = path.join(out, `${ref.name}.${format}`);
    if (format === "svg") {
      await fs.writeFile(file, whiteboardSvg(doc));
      files.push(file);
    } else {
      const png = await whiteboardPng(ref, opts.width ? { width: opts.width } : {});
      if (!png) skipped.push(`png: ${pngProblem}`);
      else {
        await fs.writeFile(file, png);
        files.push(file);
      }
    }
  }
  changed();
  return { files, skipped };
}

/* ---------- writes ---------- */

export async function createWhiteboard(input: { project?: string; title: string; slug?: string; source?: string }): Promise<WhiteboardDetail> {
  const title = (input.title ?? "").trim();
  if (!title) throw new Error("title is required");
  const name = safeWhiteboardSlug((input.slug ?? "").trim() || slugify(title) || "whiteboard");
  const ref: WhiteboardRef = { ...(input.project ? { project: safeProjectSlug(input.project) } : {}), name };
  const dir = await whiteboardDir(ref);
  if (await fs.stat(dir).catch(() => null)) throw new Error(`whiteboard "${whiteboardKey(ref)}" already exists`);
  let doc: WhiteboardDoc;
  if (typeof input.source === "string" && input.source.trim()) {
    doc = parseWhiteboard(input.source).doc;
    if (!doc.title) doc.title = title;
  } else doc = starterWhiteboard(title);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, WHITEBOARD_FILE), serializeWhiteboard(doc), { flag: "wx" });
  changed();
  return (await getWhiteboard(ref))!;
}

/** A save made over a whiteboard.json that changed since the caller read it (an agent, another window). */
export class StaleWhiteboardError extends Error {
  constructor(readonly current: string) {
    super("the whiteboard changed since you loaded it");
  }
}

export interface SaveWhiteboardInput {
  /** The `updatedAt` the caller's copy was read at; a newer file refuses the save (StaleWhiteboardError). */
  base?: string;
  /** The whole whiteboard.json; wins over the structured fields. */
  source?: string;
  title?: string;
  /** Replace the elements (the editor sends them all). */
  elements?: unknown[];
}

export async function saveWhiteboard(ref: WhiteboardRef, input: SaveWhiteboardInput): Promise<WhiteboardDetail> {
  const dir = await whiteboardDir(ref);
  const file = path.join(dir, WHITEBOARD_FILE);
  const raw = await fs.readFile(file, "utf8").catch(() => null);
  if (raw === null) throw missing(ref);
  if (input.base) {
    const now = new Date((await fs.stat(file)).mtimeMs).toISOString();
    if (now !== input.base) throw new StaleWhiteboardError(now);
  }
  let next: string;
  if (typeof input.source === "string") {
    parseWhiteboard(input.source); // must be readable; a hand-written file keeps its own layout
    next = input.source.endsWith("\n") ? input.source : `${input.source}\n`;
  } else {
    // A file that cannot be read is replaced by what the editor sends (its title falls back to the name).
    let current: WhiteboardDoc;
    try {
      current = parseWhiteboard(raw).doc;
    } catch {
      current = { title: ref.name, elements: [] };
    }
    const title = input.title !== undefined ? String(input.title).trim() || current.title : current.title;
    const elements: WbElement[] = input.elements !== undefined ? readWhiteboard({ title, elements: input.elements }).doc.elements : current.elements;
    next = serializeWhiteboard({ title, elements });
  }
  if (next !== raw) await replaceFile(file, next);
  changed();
  return (await getWhiteboard(ref))!;
}

/** Move the board's folder, exports included, to the trash. */
export async function deleteWhiteboard(ref: WhiteboardRef): Promise<void> {
  const d = await requireWhiteboard(ref);
  await moveToTrash("whiteboards", whiteboardKey(ref), d.path);
  changed();
}

/* ---------- context for chats and agents ---------- */

export const whiteboardCliScope = (ref: WhiteboardRef): string => (ref.project ? `--project ${ref.project}` : "");

/**
 * The "## Whiteboards" block of a project chat (its boards) or the
 * workspace's: what exists, the file format in short, and the CLI.
 */
export async function whiteboardsContext(project: string | undefined): Promise<string> {
  const view = await listWhiteboards(project).catch(() => ({ enabled: false, whiteboards: [] as WhiteboardSummary[] }));
  if (!view.enabled) return "";
  const scope = project ? `--project ${project}` : "";
  const list = view.whiteboards.length ? view.whiteboards.map((w) => `- ${w.name}: "${w.title}" (${w.holds})${w.error ? ` — broken: ${w.error}` : ""}`).join("\n") : "(none yet)";
  return (
    `## Whiteboards${project ? "" : " (workspace)"}\n` +
    `A whiteboard is a free canvas people and agents think on together: a folder with a whiteboard.json — \`{"title": "…", "elements": [ … ]}\`, one element a line, in pixels (x right, y down, any origin), later elements on top. ` +
    `Elements: \`{"id","type":"note","x","y","w","h","text","color"}\` a sticky note (180 × 120 when w/h are left out); \`rect\`, \`ellipse\`, \`diamond\` shapes with the same keys; \`frame\` a named area to group things (\`text\` is its name); ` +
    `\`{"type":"text","x","y","text","size"}\` free text (\`w\` wraps it); \`{"type":"arrow"|"line","from","to","text","dashed"}\` a connector whose ends are an element's id or a point \`[x, y]\` — it follows the elements it joins; \`{"type":"pen","points":[[x,y],…]}\` a stroke. ` +
    `Colors: ${COLOR_NAMES.join(", ")}. Give every element a short id of its own; words wrap and shrink to fit their note or shape.\n` +
    `${list}\n` +
    `Work with the CLI (${scope ? `${scope} on every command` : "no --project: these are the workspace's boards"}):\n` +
    `- \`npx kraftwerk whiteboards create "<title>" ${scope}\` makes the folder and prints the path; then write its whiteboard.json directly (the person who has it open sees your change within seconds, and you keep theirs: read the file again right before you write it)\n` +
    `- \`npx kraftwerk whiteboards show <name> ${scope}\` lists every element with its place and text; \`whiteboards check <name> ${scope}\` fails when the file cannot be read and names what is wrong\n` +
    `- \`npx kraftwerk whiteboards render <name> --png ${scope}\` writes exports/<name>.png (\`--svg\` the vector file) — look at it to judge your layout: nothing overlapping by accident, related things near each other, a grid of equal gaps\n` +
    `\`whiteboard:<name>\` in a message, a task's refs or a note points at one of these boards; write it in your answers so people can click through, and show the board inline with \`![<title>](/api/whiteboards/<name>/svg${project ? `?project=${project}` : ""})\`.`
  );
}
