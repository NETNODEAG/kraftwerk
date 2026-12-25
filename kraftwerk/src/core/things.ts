import { promises as fs } from "node:fs";
import path from "node:path";
import { presentationsRootFor, projectsRootFor, resolveWorkspace, vibeablesRootFor, whiteboardsRootFor } from "../config.js";
import { knowledgeRoot } from "../okf.js";
import { workspaceRoot } from "./context.js";
import { DECK_FILE, PRESENTATIONS_DIR, TEMPLATES_DIR } from "./presentations/names.js";
import { listSkills } from "./skills.js";
import { WHITEBOARD_FILE, WHITEBOARDS_DIR } from "./whiteboards/names.js";
import { SLUG_RE } from "./slug.js";
import { workflowPaths } from "./workflows.js";

/**
 * A thing is something of the workspace a person works on and a chat can be
 * about: a deck, an app, a workflow, a knowledge bundle, a skill, a board,
 * a task, a run. Its key names it in one string, the kind first:
 *
 *   workflows:<slug>             knowledge:<bundle>          skills:<name>
 *   vibeables:<slug>             presentations:<project>:<name>   (project empty for the workspace's own)
 *   boards:<project>:<board>     tasks:<project>:<board>:<task>
 *   runs:<id>                    repos:<slug>                routines:<owner>:<id>
 *   contacts:<slug>              places:<slug>               events:<slug>
 *   whiteboards:<project>:<name>      (project empty for the workspace's own)
 *   files:<scope>:<path>         a file (core/files.ts), scope and path URI-encoded (`fileKey`)
 *
 * A chat keeps the keys of the things it works on (`ChatMeta.things`), and a
 * client opens a thing by its key.
 */
export const THING_KINDS: readonly string[] = ["workflows", "knowledge", "skills", "vibeables", "presentations", "boards", "tasks", "runs", "repos", "routines", "contacts", "places", "events", "whiteboards", "files"];

/** A file's key. */
export const fileKey = (scope: string, rel: string): string => `files:${encodeURIComponent(scope)}:${encodeURIComponent(rel)}`;

/** Whether a string is a thing's key: a known kind, then what names the thing. */
export function isThingKey(key: string): boolean {
  // A file's path is long once encoded.
  if (key.length > (key.startsWith("files:") ? 2000 : 240) || /[\s/\\]/.test(key)) return false;
  const cut = key.indexOf(":");
  return cut > 0 && THING_KINDS.includes(key.slice(0, cut)) && key.slice(cut + 1).replace(/:/g, "") !== "";
}

/** A thing on disk: its key and its folder (a workflow that is one yml: the file). */
export interface ThingOnDisk {
  key: string;
  path: string;
}

const dirsIn = async (dir: string): Promise<string[]> =>
  (await fs.readdir(dir, { withFileTypes: true }).catch(() => [])).filter((e) => e.isDirectory() && !e.name.startsWith(".")).map((e) => e.name);

async function decksIn(dir: string, project: string): Promise<ThingOnDisk[]> {
  const out: ThingOnDisk[] = [];
  for (const name of await dirsIn(dir)) {
    if (!SLUG_RE.test(name) || name === TEMPLATES_DIR) continue;
    if (await fs.stat(path.join(dir, name, DECK_FILE)).catch(() => null)) out.push({ key: `presentations:${project}:${name}`, path: path.join(dir, name) });
  }
  return out;
}

async function whiteboardsIn(dir: string, project: string): Promise<ThingOnDisk[]> {
  const out: ThingOnDisk[] = [];
  for (const name of await dirsIn(dir)) {
    if (!SLUG_RE.test(name)) continue;
    if (await fs.stat(path.join(dir, name, WHITEBOARD_FILE)).catch(() => null)) out.push({ key: `whiteboards:${project}:${name}`, path: path.join(dir, name) });
  }
  return out;
}

/**
 * The things an agent makes by writing files, where they are on disk:
 * workflows, knowledge bundles, the workspace's skills, apps, decks and
 * whiteboards (the workspace's and each project's). Only folders are read, nothing is
 * parsed: this runs while an agent works (chat/things.ts). Boards and tasks
 * are left out — a chat names the task it works on itself (`ChatMeta.task`).
 */
export async function thingsOnDisk(): Promise<ThingOnDisk[]> {
  const ws = await resolveWorkspace(workspaceRoot()).catch(() => null);
  if (!ws) return [];
  const out: ThingOnDisk[] = [];
  for (const w of await workflowPaths().catch(() => [])) out.push({ key: `workflows:${w.slug}`, path: w.path });
  const bundles = knowledgeRoot(ws.root, ws.config.knowledge);
  for (const name of await dirsIn(bundles)) out.push({ key: `knowledge:${name}`, path: path.join(bundles, name) });
  for (const s of await listSkills().catch(() => [])) if (s.source === "workspace" || s.source === "project") out.push({ key: `skills:${s.name}`, path: s.dir });
  const apps = vibeablesRootFor(ws);
  if (apps) for (const slug of await dirsIn(apps)) if (SLUG_RE.test(slug)) out.push({ key: `vibeables:${slug}`, path: path.join(apps, slug) });
  const decks = presentationsRootFor(ws);
  const whiteboards = whiteboardsRootFor(ws);
  const projects = decks || whiteboards ? projectsRootFor(ws) : undefined;
  const projectSlugs = projects ? (await dirsIn(projects)).filter((p) => SLUG_RE.test(p)) : [];
  if (decks) {
    out.push(...(await decksIn(decks, "")));
    for (const p of projectSlugs) out.push(...(await decksIn(path.join(projects!, p, PRESENTATIONS_DIR), p)));
  }
  if (whiteboards) {
    out.push(...(await whiteboardsIn(whiteboards, "")));
    for (const p of projectSlugs) out.push(...(await whiteboardsIn(path.join(projects!, p, WHITEBOARDS_DIR), p)));
  }
  return out;
}
