import { useApi } from "./api";
import { fmtAgo, useFeatures, type Features } from "./shared";
import { usePlace, type Place, type PlaceState } from "./place";
import { type ChatLike } from "./about";

import { chatHref, chatOwner } from "./dashboard";
import { NEW_ROUTINE, WORKSPACE_ROUTINES, routineWhen, routineWho } from "./routines";
import { type SignalState } from "./signal";
import { chatSignal } from "./sessions";
import type { ChatMeta, EntitiesView, EntityBase } from "./types";
import { assigneeLabel, boardHref } from "./board-shared";
import { t, tn } from "./i18n";

/**
 * What a place holds, in one stream (the shell's sidebar, `ArtifactsList`): for the workspace everything
 * in it — chats, workflows, their runs, routines, knowledge, skills, apps (vibeables), presentations, whiteboards, boards,
 * repositories, contacts, places and events, its own and every project's — for a project or an agent what is
 * theirs, newest first. What is going on right now (a run under way or waiting for a decision, a chat whose
 * agent is working or asks for approval) is pinned on top under "Now". The menu on top, in three groups (what
 * you work with, what came out, what the agents know), is the filter (one kind, or everything) and each kind
 * has a + to make a new one; the filter field goes by title. A chat row opens the
 * conversation in the chat column; every other row leads to the thing's own page (`thingHref`),
 * but for contacts, places and events while the list is filtered to them (`ArtifactPreview`, `?open=<key>`). Only the kinds whose feature is on show.
 */
export type Kind = "chats" | "workflows" | "runs" | "tasks" | "routines" | "knowledge" | "skills" | "vibeables" | "presentations" | "whiteboards" | "boards" | "repos" | "contacts" | "places" | "events";

/** The tiles' groups: what you start and steer work with, what the work made, what the agents work from. */
type Group = "create" | "results" | "context";
export const GROUPS: { id: Group; label: string }[] = [
  { id: "create", label: t("Create") },
  { id: "results", label: t("Results") },
  { id: "context", label: t("Context") },
];

/** Made in the "new" window a moment ago: shown in the preview before the lists have caught up. */
export const justMade = new Set<string>();
/** Where a row stands in time, as the list's dividers name it: going on now, or the day it last changed — by the calendar, so "Yesterday" is the day before and not "24 hours ago". A thing with no time (a routine that never ran) is with the oldest. */
export function dayOf(i: Item): "Now" | "Recent" | "Today" | "Yesterday" | "This week" | "Older" {
  if (i.live) return "Now";
  // What changed in the last hours is still at hand, whatever the calendar says: it stays right under what is going on.
  if (i.updatedAt && Date.now() - new Date(i.updatedAt).getTime() < RECENT_MS) return "Recent";
  const at = atOf(i);
  if (!at) return "Older";
  const then = new Date(at);
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const days = Math.ceil((midnight.getTime() - then.getTime()) / 86_400_000);
  return days <= 0 ? "Today" : days === 1 ? "Yesterday" : days < 7 ? "This week" : "Older";
}

/** How long something that changed stays under "Recent" (Lukas, 2026-12-08). */
const RECENT_MS = 3 * 3_600_000;
/** How long a task that was worked on stays in the unfiltered list, under its board (Lukas, 2026-12-19). */
export const TASK_ACTIVE_MS = 6 * 3_600_000;
/** The start of the day the page was loaded on: where something with no time of its own, but a place among today's, stands in the stream — last of today's, never among what really changed. */
const TODAY_0 = (() => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
})();
/** The time a row is sorted and filed under a day by. */
const atOf = (i: Item): string | undefined => i.sortAt ?? i.updatedAt;
/**
 * Routines, workflows and skills are triggers (Lukas, 2026-12-09): they start something and hold no work themselves;
 * the work is in what they start (a routine's chats, a workflow's runs). They are kinds of the list's filter like
 * any other (they were rows of a column of their own, the rail, beside a second filter in the list: one state,
 * two controls). The list by itself keeps to the work: unfiltered, the triggers have no row in its stream, and
 * what a trigger started is one row per trigger, the newest.
 */
export const TRIGGER_KINDS: readonly Kind[] = ["routines", "workflows", "skills"];
export const ofTrigger = (key: string): boolean => TRIGGER_KINDS.some((k) => key.startsWith(`${k}:`));
/** Whether a trigger of this kind started the row (`Item.started`): a workflow's run, a chat in which a routine's or a skill's turn runs. While it is live it lights the filter's row of the kind and leads the list filtered to it. */
export const startedBy = (i: Pick<Item, "started">, kind: Kind): boolean => !!i.started?.some((k) => k.startsWith(`${kind}:`));
/** The unfiltered list shows at least this many rows before it ends after yesterday. */
export const RECENT_MIN = 12;
/** A bare "3h": that it is ago goes without saying in a list of what was. */
/** fmtAgo without its "ago" (English), "vor" (German) or "il y a" (French): "3m", "3 Min.", "3 min". */
export const short = (iso?: string): string => fmtAgo(iso).replace(/ ago$/, "").replace(/^(vor|il y a) /, "");
/** How long until a time to come: "in 4m", "in 20h", "in 3d". */
function fmtIn(iso: string): string {
  const m = Math.round((Date.parse(iso) - Date.now()) / 60e3);
  if (m < 1) return t("now");
  if (m < 60) return t("in {n}m", { n: m });
  return m < 48 * 60 ? t("in {n}h", { n: Math.round(m / 60) }) : t("in {n}d", { n: Math.round(m / 1440) });
}
/** A routine that fires within this time shows it: its tile counts down (the signal's `queued`). */
export const ROUTINE_SOON_MS = 10 * 60_000;

/** What the "+" of a kind says when it opens a window. */
export const NEW_TITLES: Partial<Record<Kind, string>> = { workflows: t("Describe a workflow and Ralv makes it"), skills: t("Describe a skill and Ralv makes it"), runs: t("Run a workflow"), tasks: t("Add a task to a board") };

export const KINDS: { id: Kind; group: Group; label: string; /** Under its tile, where the label does not fit. */ short?: string; one: string; /** "new chat": its + says so. */ add: string; /** "New chat": what one just made is called. */ made: string; icon: string; hue: string; newHref: string; newTitle?: string }[] = [
  // Chats are here to try out: the rail keeps listing them too. A row shows the conversation itself in the right column.
  { id: "chats", group: "create", label: t("Chats"), one: t("Chat"), add: t("New chat"), made: t("New chat"), icon: "chat", hue: "#4f46e5", newHref: "/agents/chats", newTitle: t("New chat") },
  // The order is how often they are reached for (Lukas, 2026-12-09): chats, then what runs by itself and what it runs with — routines, skills, workflows and their runs.
  // A routine made here is the workspace's own (not an agent's): its form opens in the right column.
  { id: "routines", group: "create", label: t("Routines"), one: t("Routine"), add: t("New routine"), made: t("New routine"), icon: "schedule", hue: "#b45309", newHref: `/routines/${WORKSPACE_ROUTINES}/${NEW_ROUTINE}` },
  // Skills, like workflows, are written by Ralv (or by hand, as <skills root>/<name>/SKILL.md); one is used from its page, which starts a chat with its command.
  { id: "skills", group: "create", label: t("Skills"), one: t("Skill"), add: t("New skill"), made: t("New skill"), icon: "extension", hue: "#9333ea", newHref: "/agents/chats", newTitle: t("Ask Ralv to make a skill") },
  // Workflows have no form of their own: Ralv (or the CLI) writes them.
  { id: "workflows", group: "create", label: t("Workflows"), one: t("Workflow"), add: t("New workflow"), made: t("New workflow"), icon: "account_tree", hue: "#0e7490", newHref: "/agents/chats", newTitle: t("Ask Ralv to make a workflow") },
  // A run is started from its workflow: the + leads to them.
  { id: "runs", group: "create", label: t("Workflow runs"), short: t("Runs"), one: t("Workflow run"), add: t("New workflow run"), made: t("New workflow run"), icon: "play_circle", hue: "#0f766e", newHref: "/?kind=workflows", newTitle: t("Pick a workflow to run") },
  { id: "boards", group: "create", label: t("Boards"), one: t("Board"), add: t("New board"), made: t("New board"), icon: "view_kanban", hue: "#15803d", newHref: "/boards/new" },
  // A task is added on its board: the + leads to them.
  { id: "tasks", group: "results", label: t("Tasks"), one: t("Task"), add: t("New task"), made: t("New task"), icon: "task_alt", hue: "#166534", newHref: "/?kind=boards", newTitle: t("Pick a board to add a task") },
  { id: "presentations", group: "results", label: t("Presentations"), short: t("Slides"), one: t("Slides"), add: t("New slides"), made: t("New slides"), icon: "slideshow", hue: "#c2410c", newHref: "/presentations/new" },
  { id: "whiteboards", group: "results", label: t("Whiteboards"), short: t("Boards"), one: t("Whiteboard"), add: t("New whiteboard"), made: t("New whiteboard"), icon: "draw", hue: "#0d9488", newHref: "/whiteboards/new" },
  { id: "vibeables", group: "results", label: t("Apps"), one: t("App"), add: t("New app"), made: t("New app"), icon: "web", hue: "#2563eb", newHref: "/vibeables/new" },
  { id: "knowledge", group: "context", label: t("Knowledge"), one: t("Knowledge bundle"), add: t("New knowledge bundle"), made: t("New knowledge bundle"), icon: "menu_book", hue: "#4d7c0f", newHref: "/knowledge/new" },
  { id: "repos", group: "context", label: t("Repos"), one: t("Repository"), add: t("New repository"), made: t("New repository"), icon: "source", hue: "#475569", newHref: "/repos", newTitle: t("Clone a repository") },
  { id: "contacts", group: "context", label: t("Contacts"), one: t("Contact"), add: t("New contact"), made: t("New contact"), icon: "person", hue: "#7c3aed", newHref: "/contacts/new" },
  { id: "places", group: "context", label: t("Places"), one: t("Place"), add: t("New place"), made: t("New place"), icon: "location_on", hue: "#be123c", newHref: "/places/new" },
  { id: "events", group: "context", label: t("Events"), one: t("Event"), add: t("New event"), made: t("New event"), icon: "event", hue: "#a16207", newHref: "/events/new" },
];

/** What an agent does in a chat, in words. */
const CHAT_DOES: Record<string, string> = { thinking: t("thinking"), working: t("working"), writing: t("writing") };

export interface Item {
  key: string;
  kind: Kind;
  title: string;
  /** Where it lives, for "open"; absent when it lives right here (a workspace routine). */
  href?: string;
  project?: string;
  /** The agent it belongs to ("agent:<slug>"): an agent's sessions and routines. */
  owner?: string;
  updatedAt?: string;
  /** What the row says on the right instead of "Edited …" (a routine: when it fires next). */
  when?: string;
  /** `when` only says in words what the moving glyph shows ("working"): the row keeps it under the pointer (Lukas, 2026-12-22). */
  plain?: boolean;
  broken?: boolean;
  /** Going on right now, pinned on top: a run under way, a chat whose agent is working; "waiting" when it needs you. */
  live?: "working" | "waiting";
  /**
   * The thing this one is a trace of, by its key: a run's workflow, the routine or the task a chat was opened for.
   * The list shows the thing and folds its traces into it — a trace has a row of its own only while it is going on,
   * and where the list is filtered to its kind or searched.
   */
  parent?: string;
  /**
   * The triggers that started what the row is, or what goes on in it right now (`startedBy`). A run: its workflow,
   * for good — a run is nothing else. A chat: the routine or the skill (`skills:<name>`) whose turn runs in it, for
   * that turn only (`TurnOrigin` on the server): a chat a routine opened is a conversation once its turn ended, and
   * a message somebody adds to it is not the routine running; a chat that ran a skill is not running it in the
   * turns after. What a row belongs to for good — and is folded into — is its `parent`.
   */
  started?: string[];
  /** Where it stands in the stream when that is not when it last changed: a routine that never ran but will is with today's, not at the very end behind "show older". */
  sortAt?: string;
  /** Why it is `broken`, for the tooltip, where it is not that the thing cannot be read. */
  brokenWhy?: string;
  /** What its signal shows while something is going on in it (`signal.tsx`): what a chat's agent is doing, how far a run is, a workflow one of whose runs is under way, a routine that runs, waits for you or is about to fire. */
  signal?: SignalState;
  /** A run under way whose steps are known: the share that is done, 0–1. */
  progress?: number;
  /** A run under way: since when, for the ticking time on the row. */
  since?: string;
  /** A chat: what opens with it (`about.ts`) — the `?open=` value. */
  about?: string;
  /** A chat: the chat itself, for the things linked to it (`thingsOf`), by which a thing finds its chat. */
  chat?: ChatLike;
  /** A chat: something happened in it since you last looked (core/chat/marks.ts). */
  unread?: boolean;
  /** A chat you pinned, and when: it stands above the stream. */
  pinnedAt?: string;
  /** More about it on the row's second line ("12 concepts"). */
  sub?: string;
  /** A task: its number on its board (`#13`), the short handle people and agents name it by. The row has it before the title. */
  no?: string;
  /** A task in a finished column: the unfiltered list leaves it out. */
  done?: boolean;
  /** More about it for whoever hovers the row, a line each: a task's assignee, due day and newest log line; a board's tasks by column. */
  hover?: string[];
  /** A task: the board it is on. The list filtered to tasks is grouped by it, under a heading that leads to the board. */
  board?: { key: string; title: string; href: string };
  /** A place's coordinates, for the map. */
  lat?: number;
  lng?: number;
  /** An event's dates, for the calendar. */
  start?: string;
  end?: string;
}

export const enc = encodeURIComponent;
// Chats, workflows, routines, knowledge and skills are always there; every other kind is a feature that can be off.
export const on = (f: Features, k: Kind) => k === "chats" || k === "workflows" || k === "runs" || k === "routines" || k === "knowledge" || k === "skills" || !!f[k === "tasks" ? "boards" : k];
export const specOf = (k: Kind) => KINDS.find((x) => x.id === k)!;
/** The kind a list key names (`presentations:<project>:<name>`), if it is one the list knows. */
/** A file is a chat's thing too, but no kind of the sidebar's: the files have a view of their own (files.tsx). */
const FILE_KIND: Omit<(typeof KINDS)[number], "id"> = { group: "results", label: t("Files"), one: t("File"), add: "", made: "", icon: "draft", hue: "#475569", newHref: "/files" };
const CHAT_FILES_KIND: Omit<(typeof KINDS)[number], "id"> = { ...FILE_KIND, one: t("Files"), icon: "folder_open" };
export const kindOfKey = (key: string): Omit<(typeof KINDS)[number], "id"> | undefined =>
  (key.startsWith("files:") ? FILE_KIND : key.startsWith("chatfiles:") ? CHAT_FILES_KIND : undefined) ?? KINDS.find((x) => key.startsWith(`${x.id}:`));

export type HrefOf = (o: { kind?: Kind | "all"; open?: string; path?: string }) => string;

/**
 * The list's state in the location (`place.tsx`): the place it lists, the kind filtered to (`?kind=places`) and
 * the entry open in the contacts, the places or the events (`&open=<key>`). `project` is set in a project's place.
 */
export function useArtifactsQuery(): { kind: Kind | "all"; open?: string; place: Place; project?: string; state: PlaceState; href: HrefOf } {
  const state = usePlace();
  const { place, kind, open } = state;
  return {
    kind: KINDS.some((k) => k.id === kind) ? (kind as Kind) : "all",
    open,
    place,
    project: place.kind === "project" ? place.slug : undefined,
    state,
    href: state.href,
  };
}

/**
 * The kinds a project shows: what is filed under it (chats, routines, boards, tasks, slides), what it links to, and
 * the workspace's skills — they are not the project's, but every session in it can use them, so the rail's Skills
 * row shows them in a project as on Home.
 */
const PROJECT_KINDS = new Set<Kind>(["chats", "workflows", "skills", "routines", "boards", "tasks", "presentations", "whiteboards", "runs", "knowledge", "vibeables", "repos", "contacts", "places", "events"]);
/** An agent's: its sessions and routines, and what it is linked to. */
const AGENT_KINDS = new Set<Kind>(["chats", "routines", "runs", "workflows", "knowledge", "vibeables"]);
export const kindsOf = (place: Place): Set<Kind> | null => (place.kind === "project" ? PROJECT_KINDS : place.kind === "agent" ? AGENT_KINDS : null);
const LINKED: Partial<Record<Kind, "knowledge" | "vibeables" | "repos" | "workflows" | "contacts" | "places" | "events">> = { knowledge: "knowledge", vibeables: "vibeables", repos: "repos", workflows: "workflows", contacts: "contacts", places: "places", events: "events" };

/**
 * Everything made in the workspace, newest first, with the projects' titles (`all`), and the place's own (`items`).
 * A project's: what is filed under it, what it links to, and the runs of the workflows it links to (a run names
 * no project). An agent's: its sessions and routines and what it is linked to.
 */
export function useArtifacts(place: Place) {
  const only = place.kind === "project" ? place.slug : undefined;
  const agent = place.kind === "agent" ? place.slug : undefined;
  const features = useFeatures();
  const chats = useApi("chats.list", {});
  const agents = useApi("agents.list", {}, { interval: 30_000 })?.agents ?? [];
  const wfs = useApi("workflows.list", {}, { interval: 30_000 });
  // Watched closely: a run that starts or ends moves in and out of "Now".
  const runs = useApi("runs.list", {}, { fast: true });
  const know = useApi("knowledge.list", {}, { interval: 30_000 });
  const routines = useApi("routines.list", {}, { interval: 30_000 });
  const skills = useApi("skills.list", {}, { interval: 30_000 });
  const repos = useApi("repos.list", features.repos ? {} : null, { interval: 30_000 });
  const vibes = useApi("vibeables.list", features.vibeables ? {} : null, { interval: 30_000 });
  const decks = useApi("presentations.list", features.presentations ? { query: { all: "1" } } : null, { interval: 30_000 });
  const whiteboards = useApi("whiteboards.list", features.whiteboards ? { query: { all: "1" } } : null, { interval: 30_000 });
  const boards = useApi("boards.list", features.boards ? { query: { all: "1" } } : null, { interval: 30_000 });
  const tasks = useApi("tasks.list", features.boards ? {} : null, { interval: 30_000 });
  const contacts = useApi("contacts.list", features.contacts ? {} : null, { interval: 30_000 }) as EntitiesView<EntityBase> | null;
  const places = useApi("places.list", features.places ? {} : null, { interval: 30_000 }) as EntitiesView<EntityBase> | null;
  const events = useApi("events.list", features.events ? {} : null, { interval: 30_000 }) as EntitiesView<EntityBase> | null;
  const projects = useApi("projects.list", features.projects ? {} : null, { interval: 60_000 });
  const projectTitle = (slug?: string) => (slug ? (projects?.projects.find((p) => p.slug === slug)?.title ?? slug) : undefined);

  // What the runs under way say about their workflows: one waits for a decision, or one is working.
  const runningOf = new Map<string, SignalState>();
  const runningCount = new Map<string, number>();
  for (const r of runs?.runs ?? []) {
    if (!r.workflow || r.status !== "running") continue;
    runningCount.set(r.workflow, (runningCount.get(r.workflow) ?? 0) + 1);
    if (r.awaitingDecision) runningOf.set(r.workflow, "waiting");
    else if (!runningOf.has(r.workflow)) runningOf.set(r.workflow, "working");
  }
  const chatById = new Map((chats?.chats ?? []).map((c) => [c.id, c]));
  // A board's columns, by the key its tasks name it by: which of them is a finished one.
  const columnsOf = new Map((boards?.boards ?? []).map((b) => [`${b.project ?? ""}:${b.board}`, b.columns]));
  // An assignee as it reads: an agent by its name, a person by their handle.
  const agentName = (who: string): string => {
    const a = agents.find((x) => x.slug === who);
    return a ? `${a.emoji ? `${a.emoji} ` : ""}${a.name}` : assigneeLabel(who);
  };
  // A routine's tile: its run waits for you, its run is under way, or it fires within the next minutes.
  const routineSignal = (r: { enabled: boolean; nextRunAt?: string; lastChatId?: string; awaitingApproval?: boolean }): SignalState | undefined => {
    // Its run is the turn it started: somebody who goes on with the conversation in that chat is not the routine running.
    const last = r.lastChatId ? chatById.get(r.lastChatId) : undefined;
    const run = last?.startedBy?.routine ? last : undefined;
    if (r.awaitingApproval || run?.awaitingApproval) return "waiting";
    if (run?.busy) return "working";
    const due = r.enabled && r.nextRunAt ? Date.parse(r.nextRunAt) - Date.now() : NaN;
    return due > 0 && due <= ROUTINE_SOON_MS ? "queued" : undefined;
  };

  // The routine or the task a chat was opened for (an unattended session): the chat is a trace of it.
  const chatParent = (c: { scope: ChatMeta["scope"] }): string | undefined => {
    const sc = c.scope;
    if (sc.kind === "agent" && sc.task) {
      const at = sc.task.split("/");
      return at.length === 3 ? `tasks:${at[0]}:${at[1]}:${at[2]}` : at.length === 2 ? `tasks::${at[0]}:${at[1]}` : undefined;
    }
    if ((sc.kind !== "agent" && sc.kind !== "project" && sc.kind !== "kraftwerk") || !sc.routine) return undefined;
    const list = routines?.routines ?? [];
    // An agent's own routine, else one of the workspace's (which may name the agent or the project it runs for).
    const r = (sc.kind === "agent" ? list.find((x) => x.owner === sc.slug && x.id === sc.routine) : undefined) ?? list.find((x) => x.owner === WORKSPACE_ROUTINES && x.id === sc.routine);
    return r ? `routines:${r.owner}:${r.id}` : undefined;
  };
  // Each workflow's newest run (the list is newest first) and how many it has.
  const lastRun = new Map<string, NonNullable<typeof runs>["runs"][number]>();
  const runCount = new Map<string, number>();
  for (const r of runs?.runs ?? []) {
    if (!r.workflow) continue;
    if (!lastRun.has(r.workflow)) lastRun.set(r.workflow, r);
    runCount.set(r.workflow, (runCount.get(r.workflow) ?? 0) + 1);
  }

  const items: Item[] = ([
    // Every conversation.
    ...(chats?.chats ?? []).map((c) => ({ ...c, parent: chatParent(c) })).map(({ parent, ...c }) => ({
      key: `chats:${c.id}`,
      kind: "chats" as const,
      // A routine's run is titled "⏰ <routine>" and a task's session "📋 <task>" (core/routines.ts, board-wake.ts) for the bell; in the list the emoji only repeats the glyph of the routine or the task.
      title: (c.title || t("New chat")).replace(/^(?:⏰|📋)\s*/u, ""),
      parent,
      // Whose turn runs in it: its routine's, a skill's.
      started: c.startedBy ? [...(c.startedBy.routine && parent?.startsWith("routines:") ? [parent] : []), ...(c.startedBy.skill ? [`skills:${c.startedBy.skill}`] : [])] : undefined,
      href: chatHref(c),
      chat: c,
      owner: c.scope.kind === "agent" ? `agent:${c.scope.slug}` : undefined,
      project: c.scope.kind === "project" ? c.scope.slug : c.project,
      updatedAt: c.updatedAt,
      live: c.awaitingApproval ? ("waiting" as const) : c.busy ? ("working" as const) : undefined,
      signal: chatSignal(c),
      unread: c.unread,
      pinnedAt: c.pinnedAt,
      when: c.awaitingApproval ? t("needs approval") : c.busy ? (c.activity ? (CHAT_DOES[c.activity] ?? c.activity) : t("working")) : undefined,
      plain: !!c.busy && !c.awaitingApproval,
      // The project is on the row already: here only who is talked to.
      sub: c.scope.kind === "project" ? t("Assistant") : chatOwner(c, agents),
    })),
    // A workflow one of whose runs is under way says so on its own tile; the run itself is the row that leads the list.
    // Its runs are folded into it: it says how many there are, and that the newest one failed.
    ...(wfs?.workflows ?? []).map((w) => {
      const last = lastRun.get(w.slug);
      const failed = !w.error && last?.status === "failed";
      const n = runCount.get(w.slug) ?? 0;
      // While a run is under way its words are that, never when the workflow last changed: "3m" beside a lit glyph is read as an age (Lukas, 2026-12-13).
      const under = runningCount.get(w.slug) ?? 0;
      const goes = runningOf.get(w.slug) === "waiting" ? t("decision needed") : under > 1 ? t("{n} running", { n: under }) : under ? t("running") : undefined;
      return {
        key: `workflows:${w.slug}`,
        kind: "workflows" as const,
        title: w.name || w.slug,
        href: `/workflows/${enc(w.slug)}`,
        updatedAt: w.updatedAt,
        broken: !!w.error || failed,
        brokenWhy: failed ? t("last run failed") : undefined,
        when: goes ?? (failed ? t("failed {ago}", { ago: short(last?.updatedAt) }) : undefined),
        plain: under === 1 && runningOf.get(w.slug) !== "waiting",
        sub: n ? tn(n, "{n} run", "{n} runs") : undefined,
        signal: runningOf.get(w.slug),
      };
    }),
    // Every run of every workflow: named after its workflow, the request on the second line, how it stands on the right.
    ...(runs?.runs ?? []).map((r) => {
      const waiting = !!r.awaitingDecision && r.status !== "ok" && r.status !== "aborted";
      const running = r.status === "running";
      return {
        key: `runs:${r.id}`,
        kind: "runs" as const,
        title: r.workflow ?? t("Unknown workflow"),
        parent: r.workflow ? `workflows:${r.workflow}` : undefined,
        started: r.workflow ? [`workflows:${r.workflow}`] : undefined,
        href: `/runs/${enc(r.id)}`,
        updatedAt: r.updatedAt,
        live: waiting ? ("waiting" as const) : running ? ("working" as const) : undefined,
        // A run whose steps are known shows how far it is; one that names none is simply working.
        signal: waiting ? ("waiting" as const) : running ? (r.phasesTotal ? ("progress" as const) : ("working" as const)) : undefined,
        progress: r.phasesTotal ? r.phasesDone / r.phasesTotal : undefined,
        since: running && !waiting ? r.startedAt : undefined,
        // One that went through says only when; one that did not says how it ended.
        when: waiting ? t("decision needed") : running ? (r.currentPhase ?? t("running")) : r.status === "ok" ? short(r.updatedAt) : r.status === "aborted" ? t("stopped {ago}", { ago: short(r.updatedAt) }) : t("failed {ago}", { ago: short(r.updatedAt) }),
        plain: running && !waiting && !r.currentPhase,
        broken: r.status === "failed",
        sub: r.request || undefined,
      };
    }),
    ...(know?.bundles ?? []).map((b) => ({ key: `knowledge:${b.name}`, kind: "knowledge" as const, title: b.name, href: `/knowledge/${enc(b.name)}`, updatedAt: b.updatedAt, sub: tn(b.concepts, "{n} concept", "{n} concepts") })),
    // Every routine: the workspace's own (owner "_") and each agent's; newest run first, the ones that never ran last.
    ...(routines?.routines ?? []).map((r) => ({ ...r, goes: routineSignal(r) })).map((r) => ({
      key: `routines:${r.owner}:${r.id}`,
      kind: "routines" as const,
      title: r.name,
      ...(r.owner === WORKSPACE_ROUTINES ? {} : { href: `/agents/${enc(r.owner)}/info` }),
      owner: r.owner === WORKSPACE_ROUTINES ? undefined : `agent:${r.owner}`,
      project: r.project,
      updatedAt: r.lastRunAt,
      sortAt: !r.lastRunAt && r.enabled && r.nextRunAt ? TODAY_0 : undefined,
      // How long until it fires; why it does not, where it does not. While its run is under way, that.
      plain: r.goes === "working",
      when: r.goes === "waiting" ? t("needs approval") : r.goes === "working" ? t("running") : r.enabled && r.nextRunAt ? fmtIn(r.nextRunAt) : routineWhen(r),
      signal: r.goes,
      broken: !!r.lastError,
      sub: routineWho(r),
    })),
    // The workspace's own skills: its skills root and its .claude/skills, not the personal ~/.claude/skills.
    ...(skills?.skills ?? [])
      .filter((sk) => sk.source === "workspace" || sk.source === "project")
      .map((sk) => ({ key: `skills:${sk.name}`, kind: "skills" as const, title: `/${sk.name}`, href: `/skills/${enc(sk.name)}`, updatedAt: sk.updatedAt, sub: sk.description || undefined })),
    ...(repos?.repos ?? []).map((r) => ({
      key: `repos:${r.slug}`,
      kind: "repos" as const,
      title: r.slug,
      href: `/repos/${enc(r.slug)}`,
      updatedAt: r.updatedAt ?? r.committedAt,
      broken: !!r.error,
      sub: [r.branch, r.dirty ? t("{n} changed", { n: r.dirty }) : r.ahead ? t("{n} to push", { n: r.ahead }) : r.behind ? t("{n} behind", { n: r.behind }) : r.error ? "" : t("clean")].filter(Boolean).join(" · "),
    })),
    ...(vibes?.vibeables ?? []).map((v) => ({ key: `vibeables:${v.slug}`, kind: "vibeables" as const, title: v.slug, href: `/vibeables/${enc(v.slug)}`, updatedAt: v.updatedAt, broken: !!v.configError })),
    ...(decks?.presentations ?? []).map((d) => ({
      key: `presentations:${d.project ?? ""}:${d.name}`,
      kind: "presentations" as const,
      title: d.title,
      href: d.project ? `/projects/${enc(d.project)}/presentations/${enc(d.name)}` : `/presentations/${enc(d.name)}`,
      project: d.project,
      updatedAt: d.updatedAt,
      broken: !!d.error,
    })),
    ...(whiteboards?.whiteboards ?? []).map((w) => ({
      key: `whiteboards:${w.project ?? ""}:${w.name}`,
      kind: "whiteboards" as const,
      title: w.title,
      href: w.project ? `/projects/${enc(w.project)}/whiteboards/${enc(w.name)}` : `/whiteboards/${enc(w.name)}`,
      project: w.project,
      updatedAt: w.updatedAt,
      broken: !!w.error,
      sub: w.error ? undefined : w.holds,
    })),
    ...(boards?.boards ?? []).map((b) => ({
      key: `boards:${b.project ?? ""}:${b.board}`,
      kind: "boards" as const,
      title: b.title,
      href: b.project ? `/projects/${enc(b.project)}/boards/${enc(b.board)}` : `/boards/${enc(b.board)}`,
      project: b.project,
      updatedAt: b.updatedAt,
      broken: !!b.configError,
      // How many tasks each column holds, the empty ones left out.
      hover: [b.columns.filter((c) => b.counts[c.slug]).map((c) => `${c.label} ${b.counts[c.slug]}`).join(" · ")].filter(Boolean),
    })),
    // Every task of every board: its number, board and column on the second line.
    ...(tasks?.tasks ?? []).map((tk) => ({
      key: `tasks:${tk.project ?? ""}:${tk.board}:${tk.slug}`,
      kind: "tasks" as const,
      title: tk.title,
      no: `#${tk.number}`,
      href: `${boardHref({ project: tk.project, board: tk.board })}/${enc(tk.slug)}`,
      project: tk.project,
      updatedAt: tk.updatedAt,
      broken: !!tk.configError,
      sub: [`#${tk.number}`, tk.boardTitle, tk.column].filter(Boolean).join(" · "),
      done: !!columnsOf.get(`${tk.project ?? ""}:${tk.board}`)?.find((c) => c.slug === tk.status)?.done,
      hover: [
        [tk.assignee ? t("assigned to {name}", { name: agentName(tk.assignee) }) : t("unassigned"), tk.due ? t("due {date}", { date: tk.due }) : "", tk.stale ? t("stale: nothing logged for a while") : "", tk.files ? tn(tk.files, "{n} file", "{n} files") : ""].filter(Boolean).join(" · "),
        tk.tags.length ? t("tags: {tags}", { tags: tk.tags.join(", ") }) : "",
        tk.lastLog ? t("last: {log}", { log: tk.lastLog.length > 160 ? `${tk.lastLog.slice(0, 159)}…` : tk.lastLog }) : "",
        tk.updatedAt ? t("changed {ago}", { ago: fmtAgo(tk.updatedAt) }) : "",
      ].filter(Boolean),
      board: { key: `${tk.project ?? ""}:${tk.board}`, title: tk.boardTitle || tk.board, href: boardHref({ project: tk.project, board: tk.board }) },
    })),
    ...(
      [
        ["contacts", contacts],
        ["places", places],
        ["events", events],
      ] as const
    ).flatMap(([kind, view]) =>
      (view?.items ?? []).map((e) => {
        const at = e as EntityBase & { lat?: number; lng?: number; start?: string; end?: string };
        return { key: `${kind}:${e.slug}`, kind, title: e.title || e.slug, href: `/${kind}/${enc(e.slug)}`, updatedAt: e.updatedAt, broken: !!e.configError, lat: at.lat, lng: at.lng, start: at.start, end: at.end };
      }),
    ),
  ] as Item[]);
  // A thing stands for its traces: it is as recent as the newest of them, and what goes on in one goes on in it (waiting for you before working, either before "about to").
  const byKey = new Map(items.map((i) => [i.key, i]));
  // Started by a trigger that is there: a skill the list does not hold (a personal one, one deleted while its turn runs) would light the Skills row for nothing in it.
  for (const i of items) if (i.started) i.started = i.started.filter((k) => byKey.has(k));
  for (const trace of items) {
    const thing = trace.parent ? byKey.get(trace.parent) : undefined;
    if (!thing) continue;
    if (trace.updatedAt && (!thing.updatedAt || trace.updatedAt > thing.updatedAt)) thing.updatedAt = trace.updatedAt;
    // A routine's chat is the routine going on only while the routine's own turn runs in it (`Item.started`); a task's chat is work on the task whoever writes.
    if (trace.kind === "chats" && ofTrigger(thing.key) && !trace.started?.includes(thing.key)) continue;
    if (trace.signal === "waiting") thing.signal = "waiting";
    else if (trace.signal && thing.signal !== "waiting") thing.signal = thing.signal && thing.signal !== "queued" ? thing.signal : "working";
  }
  items.sort((a, b) => (atOf(b) ?? "").localeCompare(atOf(a) ?? ""));
  const links = useApi("projects.get", only ? { slug: only } : null, { interval: 30_000 })?.links;
  const self = useApi("agents.get", agent ? { slug: agent } : null, { interval: 30_000 });
  // What the place is linked to, by kind: a project's links, an agent's own lists.
  const linkedTo = (kind: Kind, slug: string): boolean => {
    if (agent) return kind === "workflows" ? !!self?.workflows.includes(slug) : kind === "knowledge" ? !!self?.knowledge.includes(slug) : kind === "vibeables" ? !!self?.vibeables?.includes(slug) : false;
    const lk = LINKED[kind];
    return !!lk && !!links?.[lk]?.some((l) => l.slug === slug);
  };
  const workflowsHere = agent ? (self?.workflows ?? []) : (links?.workflows ?? []).map((l) => l.slug);
  const mine = (i: Item): boolean => {
    if (agent ? i.owner === `agent:${agent}` : i.project === only) return true;
    if (agent ? i.owner : i.project) return false;
    // The workspace's skills are usable in every project: they are there, behind the skills filter.
    if (only && i.kind === "skills") return true;
    const slug = i.key.slice(i.kind.length + 1);
    if (i.kind === "runs") return workflowsHere.some((w) => i.title === w || slug.endsWith(`-${w}`));
    return linkedTo(i.kind, slug);
  };
  const loading = !chats && !wfs && !runs && !routines && !know && !skills && !repos && !vibes && !decks && !boards && !contacts && !places && !events;
  // The chat a thing belongs beside: the one working on it that was active last.
  const own = place.kind === "workspace" ? items : items.filter(mine);
  // A skill is run by a chat's turn (`Item.started`): while it runs, the skill's row is lit and says so. By the place's own
  // chats only — the workspace's skills are listed in every project, and one lit by a chat that is not in the list
  // would lead nowhere.
  for (const chat of own) {
    if (!chat.live) continue;
    for (const key of chat.started ?? []) {
      const skill = key.startsWith("skills:") ? byKey.get(key) : undefined;
      if (!skill || skill.signal === "waiting") continue;
      skill.signal = chat.live;
      skill.plain = chat.live !== "waiting";
      skill.when = chat.live === "waiting" ? t("needs approval") : t("running");
    }
  }
  if (place.kind === "workspace") return { items, all: items, loading, projectTitle };
  // In a project its own title goes without saying; an agent's sessions say which project they are filed under.
  return { items: own, all: items, loading: !chats && !tasks && !decks && !boards && !links && !self, projectTitle: only ? () => undefined : projectTitle };
}

