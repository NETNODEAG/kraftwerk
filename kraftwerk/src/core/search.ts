import path from "node:path";
import { resolveWorkspace } from "../config.js";
import { workspaceRoot } from "./context.js";
import { listAgents, toSummary, type AgentSummary } from "./agents.js";
import { currentInstanceUrl, discoverWorkspaces, listWorkspaceRecords } from "./instances.js";
import { CONTACTS, EVENTS, listEntities, PLACES, type EntityKindDef } from "./entities.js";
import { listProjects, toProjectHit, type ProjectHit } from "./projects.js";
import { getBoard, listAllBoards } from "./boards.js";

/** The presentations code (templates, slide HTML) loads when decks are first asked for, not with every command that can name one. */
const listAllDecks = async () => (await import("./presentations/index.js")).listAllDecks();
const listAllWhiteboards = async () => (await import("./whiteboards/index.js")).listAllWhiteboards();

/**
 * The ⌘K palette: every active agent and project in every workspace
 * this machine knows, so a user can jump to one without switching
 * workspaces first. This instance reads its own lists from disk; the others
 * come from the workspace registry, where each instance records them
 * whenever it reads them (see instances.ts). Stopped workspaces are listed too — the
 * palette starts them on the way to the agent.
 */

export interface WorkspaceAgents {
  name: string;
  icon?: string;
  /** Where the workspace's UI lives — hits link to `${url}/#/agents/<slug>`. */
  url: string;
  /** Its slug: how a daemon addresses it. */
  slug?: string;
  /** Project root (what /api/projects/start takes for a stopped workspace). */
  root?: string;
  /** The instance answering this request: hits navigate in place. */
  current: boolean;
  live: boolean;
  agents: AgentSummary[];
  /** Projects that are not archived; empty when the feature is off. */
  projects: ProjectHit[];
  /** Contacts, places and events of this instance (the registry does not carry them); empty for other workspaces and while the features are off. */
  entities: EntityHit[];
  /** Open tasks of this instance's boards; empty for other workspaces and while boards are off. */
  tasks: TaskHit[];
  /** Decks of this instance; empty for other workspaces and while presentations are off. */
  decks: DeckHit[];
  /** Whiteboards of this instance; empty for other workspaces and while whiteboards are off. */
  whiteboards: WhiteboardHit[];
}

/** What the palette needs of a whiteboard. */
export interface WhiteboardHit {
  name: string;
  title: string;
  project?: string;
  /** What is on it, in words. */
  holds: string;
  href: string;
}

async function whiteboardHits(): Promise<WhiteboardHit[]> {
  return (await listAllWhiteboards().catch(() => [])).map((w) => ({ name: w.name, title: w.title, ...(w.project ? { project: w.project } : {}), holds: w.holds, href: w.project ? `/projects/${w.project}/whiteboards/${w.name}` : `/whiteboards/${w.name}` }));
}

/** What the palette needs of a presentation. */
export interface DeckHit {
  name: string;
  title: string;
  project?: string;
  slides: number;
  href: string;
}

async function deckHits(): Promise<DeckHit[]> {
  return (await listAllDecks().catch(() => [])).map((d) => ({ name: d.name, title: d.title, ...(d.project ? { project: d.project } : {}), slides: d.slides, href: d.project ? `/projects/${d.project}/presentations/${d.name}` : `/presentations/${d.name}` }));
}

/** What the palette needs of a task. */
export interface TaskHit {
  slug: string;
  title: string;
  board: string;
  project?: string;
  status: string;
  /** Where it opens. */
  href: string;
}

async function taskHits(): Promise<TaskHit[]> {
  const out: TaskHit[] = [];
  for (const b of await listAllBoards().catch(() => [])) {
    const detail = await getBoard(b).catch(() => null);
    if (!detail) continue;
    const done = new Set(detail.columns.filter((c) => c.done).map((c) => c.slug));
    for (const t of detail.items) {
      if (t.configError || done.has(t.status)) continue;
      const base = b.project ? `/projects/${b.project}/boards/${b.board}` : `/boards/${b.board}`;
      out.push({ slug: t.slug, title: t.title, board: b.board, ...(b.project ? { project: b.project } : {}), status: t.status, href: `${base}/${t.slug}` });
    }
  }
  return out;
}

/** What the palette needs of a contact, place or event. */
export interface EntityHit {
  kind: "contacts" | "places" | "events";
  slug: string;
  title: string;
  /** The rest of its one-line description (role and org, address, date). */
  detail?: string;
}

async function entityHits(def: EntityKindDef<any>): Promise<EntityHit[]> {
  const view = await listEntities(def).catch(() => ({ items: [] as Array<{ slug: string; title: string; configError?: string }> }));
  return view.items
    .filter((e) => !e.configError)
    .map((e) => {
      const detail = def.detail(e);
      return { kind: def.kind, slug: e.slug, title: e.title, ...(detail ? { detail } : {}) };
    });
}

export interface AgentSearch {
  workspaces: WorkspaceAgents[];
}

export async function searchAgents(): Promise<AgentSearch> {
  const project = await resolveWorkspace(workspaceRoot()).catch(() => null);
  const self: WorkspaceAgents = {
    name: project?.config.name ?? path.basename(project?.root ?? workspaceRoot()),
    icon: project?.config.icon || undefined,
    url: currentInstanceUrl() ?? "",
    root: project?.root ?? workspaceRoot(),
    current: true,
    live: true,
    agents: (await listAgents().catch(() => [])).filter((a) => !a.archived).map(toSummary),
    projects: (await listProjects().catch(() => ({ projects: [] }))).projects.filter((p) => p.status !== "archived").map(toProjectHit),
    entities: (await Promise.all([CONTACTS, PLACES, EVENTS].map(entityHits))).flat(),
    tasks: await taskHits(),
    decks: await deckHits(),
    whiteboards: await whiteboardHits(),
  };
  const [workspaces, known] = await Promise.all([discoverWorkspaces(), listWorkspaceRecords()]);
  const records = new Map(known.map((p) => [p.root, p]));
  const others = workspaces
    .filter((w) => w.root && w.exists !== false)
    .map((w): WorkspaceAgents => ({
      name: w.name,
      icon: w.icon,
      url: w.url,
      slug: w.slug,
      root: w.root,
      current: false,
      live: w.live,
      agents: records.get(w.root!)?.agents ?? [],
      projects: records.get(w.root!)?.projects ?? [],
      entities: [],
      tasks: [],
      decks: [],
      whiteboards: [],
    }));
  return { workspaces: [self, ...others] };
}
