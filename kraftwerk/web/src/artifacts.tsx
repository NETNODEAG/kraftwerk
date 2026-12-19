import { Fragment, useEffect, useState } from "react";
import { useApi } from "./api";
import { AsIs, Elapsed, Icon, Link, LocalNav, boardOfPath, fmtAgo, focusOf, isFocusPath, navigate, thingAt, useFeatures, useHashPath, type Features } from "./shared";
import { chatOfPath, chatShows, isContextView, placeCompose, placeHome, placeNewChat, placeOf, samePlace, usePlace, type Place, type PlaceState } from "./place";
import { VIBE_VIEW, aboutOf, closeBeside, isGiven, link, openOf, ownApp, thingsOf, unlink, useClosed, type ChatLike } from "./about";
import { PlacesMap, type MapPlace } from "./places-map";
import { EventsCalendar, type CalEvent } from "./events-calendar";
import { BoardGlance, TaskPage, boardHref } from "./boards";
import { DeckGlance } from "./presentations";
import { WhiteboardGlance } from "./whiteboards";
import { ContactsDirectory, EntityPage } from "./entities";
import { VibePane } from "./vibeables";
import { WorkflowView, type WorkflowTab } from "./workflow-view";
import { RunDetailView } from "./runs";
import { BundleView } from "./knowledge";
import { RepoPage } from "./repos";
import { SkillView } from "./skills";
import { OpenHere, chatIdOf } from "./chat-card";
import { widenFrom } from "./focus-page";
import { NEW_KINDS, NewThingModal, type NewKind } from "./new-thing";
import { chatHref, chatOwner } from "./dashboard";
import { NEW_ROUTINE, RoutinePreview, WORKSPACE_ROUTINES, routineWhen, routineWho } from "./routines";
import { Button, cn, EmptyState, Eyebrow, IconButton, ListRow, Popover } from "./ui";
import { LiveSignal, Signal, type SignalState } from "./signal";
import { chatSignal } from "./sessions";
import type { ChatMeta, EntitiesView, EntityBase } from "./types";

/**
 * What a place holds, in one stream (the shell's sidebar, `ArtifactsList`): for the workspace everything
 * in it — chats, workflows, their runs, routines, knowledge, skills, apps (vibeables), presentations, whiteboards, boards,
 * repositories, contacts, places and events, its own and every project's — for a project or an agent what is
 * theirs, newest first. What is going on right now (a run under way or waiting for a decision, a chat whose
 * agent is working or asks for approval) is pinned on top under "Now". The menu on top, in three groups (what
 * you work with, what came out, what the agents know), is the filter (one kind, or everything) and each kind
 * has a + to make a new one; the filter field goes by title. A chat row opens the
 * conversation in the chat column; every other row selects the thing, which shows beside the chat
 * (`ArtifactPreview`, `?open=<key>`) with "open" leading to where it lives. Only the kinds whose feature is on show.
 */
export type Kind = "chats" | "workflows" | "runs" | "tasks" | "routines" | "knowledge" | "skills" | "vibeables" | "presentations" | "whiteboards" | "boards" | "repos" | "contacts" | "places" | "events";

/** The tiles' groups: what you start and steer work with, what the work made, what the agents work from. */
type Group = "create" | "results" | "context";
const GROUPS: { id: Group; label: string }[] = [
  { id: "create", label: "Create" },
  { id: "results", label: "Results" },
  { id: "context", label: "Context" },
];

/** Made in the "new" window a moment ago: shown in the preview before the lists have caught up. */
const justMade = new Set<string>();
/** Where a row stands in time, as the list's dividers name it: going on now, or the day it last changed — by the calendar, so "Yesterday" is the day before and not "24 hours ago". A thing with no time (a routine that never ran) is with the oldest. */
function dayOf(i: Item): "Now" | "Recent" | "Today" | "Yesterday" | "This week" | "Older" {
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
const ofTrigger = (key: string): boolean => TRIGGER_KINDS.some((k) => key.startsWith(`${k}:`));
/** Whether a trigger of this kind started the row (`Item.started`): a workflow's run, a chat in which a routine's or a skill's turn runs. While it is live it lights the filter's row of the kind and leads the list filtered to it. */
export const startedBy = (i: Pick<Item, "started">, kind: Kind): boolean => !!i.started?.some((k) => k.startsWith(`${kind}:`));
/** The unfiltered list shows at least this many rows before it ends after yesterday. */
const RECENT_MIN = 12;
/** A bare "3h": that it is ago goes without saying in a list of what was. */
const short = (iso?: string): string => fmtAgo(iso).replace(/ ago$/, "");
/** How long until a time to come: "in 4m", "in 20h", "in 3d". */
function fmtIn(iso: string): string {
  const m = Math.round((Date.parse(iso) - Date.now()) / 60e3);
  if (m < 1) return "now";
  if (m < 60) return `in ${m}m`;
  return m < 48 * 60 ? `in ${Math.round(m / 60)}h` : `in ${Math.round(m / 1440)}d`;
}
/** A routine that fires within this time shows it: its tile counts down (the signal's `queued`). */
export const ROUTINE_SOON_MS = 10 * 60_000;

/** What the "+" of a kind says when it opens a window. */
const NEW_TITLES: Partial<Record<Kind, string>> = { workflows: "describe a workflow and Ralv makes it", skills: "describe a skill and Ralv makes it", runs: "run a workflow", tasks: "add a task to a board" };

const KINDS: { id: Kind; group: Group; label: string; /** Under its tile, where the label does not fit. */ short?: string; one: string; icon: string; hue: string; newHref: string; newTitle?: string }[] = [
  // Chats are here to try out: the rail keeps listing them too. A row shows the conversation itself in the right column.
  { id: "chats", group: "create", label: "Chats", one: "Chat", icon: "chat", hue: "#4f46e5", newHref: "/agents/chats", newTitle: "new chat" },
  // The order is how often they are reached for (Lukas, 2026-12-09): chats, then what runs by itself and what it runs with — routines, skills, workflows and their runs.
  // A routine made here is the workspace's own (not an agent's): its form opens in the right column.
  { id: "routines", group: "create", label: "Routines", one: "Routine", icon: "schedule", hue: "#b45309", newHref: `/?kind=routines&open=${encodeURIComponent(`routines:${WORKSPACE_ROUTINES}:${NEW_ROUTINE}`)}` },
  // Skills, like workflows, are written by Ralv (or by hand, as <skills root>/<name>/SKILL.md); one is used from its page, which starts a chat with its command.
  { id: "skills", group: "create", label: "Skills", one: "Skill", icon: "extension", hue: "#9333ea", newHref: "/agents/chats", newTitle: "ask Ralv to make a skill" },
  // Workflows have no form of their own: Ralv (or the CLI) writes them.
  { id: "workflows", group: "create", label: "Workflows", one: "Workflow", icon: "account_tree", hue: "#0e7490", newHref: "/agents/chats", newTitle: "ask Ralv to make a workflow" },
  // A run is started from its workflow: the + leads to them.
  { id: "runs", group: "create", label: "Workflow runs", short: "Runs", one: "Workflow run", icon: "play_circle", hue: "#0f766e", newHref: "/?kind=workflows", newTitle: "pick a workflow to run" },
  { id: "boards", group: "create", label: "Boards", one: "Board", icon: "view_kanban", hue: "#15803d", newHref: "/boards/new" },
  // A task is added on its board: the + leads to them.
  { id: "tasks", group: "results", label: "Tasks", one: "Task", icon: "task_alt", hue: "#166534", newHref: "/?kind=boards", newTitle: "pick a board to add a task" },
  { id: "presentations", group: "results", label: "Presentations", short: "Slides", one: "Slides", icon: "slideshow", hue: "#c2410c", newHref: "/presentations/new" },
  { id: "whiteboards", group: "results", label: "Whiteboards", short: "Boards", one: "Whiteboard", icon: "draw", hue: "#0d9488", newHref: "/whiteboards/new" },
  { id: "vibeables", group: "results", label: "Apps", one: "App", icon: "web", hue: "#2563eb", newHref: "/vibeables/new" },
  { id: "knowledge", group: "context", label: "Knowledge", one: "Knowledge bundle", icon: "menu_book", hue: "#4d7c0f", newHref: "/knowledge/new" },
  { id: "repos", group: "context", label: "Repos", one: "Repository", icon: "source", hue: "#475569", newHref: "/repos", newTitle: "clone a repository" },
  { id: "contacts", group: "context", label: "Contacts", one: "Contact", icon: "person", hue: "#7c3aed", newHref: "/contacts/new" },
  { id: "places", group: "context", label: "Places", one: "Place", icon: "location_on", hue: "#be123c", newHref: "/places/new" },
  { id: "events", group: "context", label: "Events", one: "Event", icon: "event", hue: "#a16207", newHref: "/events/new" },
];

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
  /** More about it on the row's second line ("12 concepts"). */
  sub?: string;
  /** A task: the board it is on. The list filtered to tasks is grouped by it, under a heading that leads to the board. */
  board?: { key: string; title: string; href: string };
  /** A place's coordinates, for the map. */
  lat?: number;
  lng?: number;
  /** An event's dates, for the calendar. */
  start?: string;
  end?: string;
}

const enc = encodeURIComponent;
// Chats, workflows, routines, knowledge and skills are always there; every other kind is a feature that can be off.
const on = (f: Features, k: Kind) => k === "chats" || k === "workflows" || k === "runs" || k === "routines" || k === "knowledge" || k === "skills" || !!f[k === "tasks" ? "boards" : k];
export const specOf = (k: Kind) => KINDS.find((x) => x.id === k)!;
/** The kind a list key names (`presentations:<project>:<name>`), if it is one the list knows. */
export const kindOfKey = (key: string): (typeof KINDS)[number] | undefined => KINDS.find((x) => key.startsWith(`${x.id}:`));

type HrefOf = (o: { kind?: Kind | "all"; open?: string; path?: string; front?: boolean }) => string;

/**
 * The list's state in the location (`place.tsx`): the place it lists, the kind filtered to (`?kind=places`) and
 * the thing open (`&open=<key>`; a view of the context column is not the list's business). `project` is set in a project's place.
 */
export function useArtifactsQuery(): { kind: Kind | "all"; open?: string; place: Place; project?: string; state: PlaceState; href: HrefOf } {
  const state = usePlace();
  const { place, kind, open } = state;
  return {
    kind: KINDS.some((k) => k.id === kind) ? (kind as Kind) : "all",
    open: isContextView(open) ? undefined : open,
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
  // A chat whose side was closed in this browser opens alone (`aboutOf` reads it).
  useClosed();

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
      title: (c.title || "New chat").replace(/^(?:⏰|📋)\s*/u, ""),
      parent,
      // Whose turn runs in it: its routine's, a skill's.
      started: c.startedBy ? [...(c.startedBy.routine && parent?.startsWith("routines:") ? [parent] : []), ...(c.startedBy.skill ? [`skills:${c.startedBy.skill}`] : [])] : undefined,
      href: chatHref(c),
      about: aboutOf(c),
      chat: c,
      owner: c.scope.kind === "agent" ? `agent:${c.scope.slug}` : undefined,
      project: c.scope.kind === "project" ? c.scope.slug : c.project,
      updatedAt: c.updatedAt,
      live: c.awaitingApproval ? ("waiting" as const) : c.busy ? ("working" as const) : undefined,
      signal: chatSignal(c),
      when: c.awaitingApproval ? "needs approval" : c.busy ? (c.activity ?? "working") : undefined,
      // The project is on the row already: here only who is talked to.
      sub: c.scope.kind === "project" ? "assistant" : chatOwner({ ...c, project: undefined }, agents, (slug) => slug),
    })),
    // A workflow one of whose runs is under way says so on its own tile; the run itself is the row that leads the list.
    // Its runs are folded into it: it says how many there are, and that the newest one failed.
    ...(wfs?.workflows ?? []).map((w) => {
      const last = lastRun.get(w.slug);
      const failed = !w.error && last?.status === "failed";
      const n = runCount.get(w.slug) ?? 0;
      // While a run is under way the row says so in words, not when the workflow last changed: the lit glyph alone left "3m" to be read as an age (Lukas, 2026-12-13).
      const under = runningCount.get(w.slug) ?? 0;
      const goes = runningOf.get(w.slug) === "waiting" ? "decision needed" : under > 1 ? `${under} running` : under ? "running" : undefined;
      return {
        key: `workflows:${w.slug}`,
        kind: "workflows" as const,
        title: w.name || w.slug,
        href: `/workflows/${enc(w.slug)}`,
        updatedAt: w.updatedAt,
        broken: !!w.error || failed,
        brokenWhy: failed ? "last run failed" : undefined,
        when: goes ?? (failed ? `failed ${short(last?.updatedAt)}` : undefined),
        sub: n ? `${n} run${n === 1 ? "" : "s"}` : undefined,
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
        title: r.workflow ?? "unknown workflow",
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
        when: waiting ? "decision needed" : running ? (r.currentPhase ?? "running") : `${r.status === "ok" ? "" : r.status === "aborted" ? "stopped " : "failed "}${short(r.updatedAt)}`,
        broken: r.status === "failed",
        sub: r.request || undefined,
      };
    }),
    ...(know?.bundles ?? []).map((b) => ({ key: `knowledge:${b.name}`, kind: "knowledge" as const, title: b.name, href: `/knowledge/${enc(b.name)}`, updatedAt: b.updatedAt, sub: `${b.concepts} concept${b.concepts === 1 ? "" : "s"}` })),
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
      when: r.goes === "waiting" ? "needs approval" : r.goes === "working" ? "running" : r.enabled && r.nextRunAt ? fmtIn(r.nextRunAt) : routineWhen(r),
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
      sub: [r.branch, r.dirty ? `${r.dirty} changed` : r.ahead ? `${r.ahead} to push` : r.behind ? `${r.behind} behind` : r.error ? "" : "clean"].filter(Boolean).join(" · "),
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
    })),
    // Every task of every board: its number, board and column on the second line.
    ...(tasks?.tasks ?? []).map((t) => ({
      key: `tasks:${t.project ?? ""}:${t.board}:${t.slug}`,
      kind: "tasks" as const,
      title: t.title,
      href: `${boardHref({ project: t.project, board: t.board })}/${enc(t.slug)}`,
      project: t.project,
      updatedAt: t.updatedAt,
      broken: !!t.configError,
      sub: [`#${t.number}`, t.boardTitle, t.column].filter(Boolean).join(" · "),
      board: { key: `${t.project ?? ""}:${t.board}`, title: t.boardTitle || t.board, href: boardHref({ project: t.project, board: t.board }) },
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
  const chatOf = new Map<string, Item>();
  for (const i of items) if (i.kind === "chats" && i.chat && i.href) for (const key of thingsOf(i.chat)) if (!chatOf.has(key)) chatOf.set(key, i);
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
      skill.when = chat.live === "waiting" ? "needs approval" : "running";
    }
  }
  if (place.kind === "workspace") return { items, all: items, chatOf, loading, projectTitle };
  // In a project its own title goes without saying; an agent's sessions say which project they are filed under.
  return { items: own, all: items, chatOf, loading: !chats && !tasks && !decks && !boards && !links && !self, projectTitle: only ? () => undefined : projectTitle };
}

/**
 * The second column: everything in the place you are in, in one stream. A chat row opens the conversation, with
 * the thing it worked on last beside it (`about.ts`). Any other row opens the thing (`?open=<key>`): beside the
 * chat that is open — a look that leaves the chat as it is, until the row's pin (or the one in the thing's head)
 * links it to that chat — and with no chat open, with the chat that worked on it last, or alone.
 * The tiles above are the filter and each has a + to make a new one.
 */
export function ArtifactsList() {
  const features = useFeatures();
  const { kind: filter, open, place: at0, project: only, state, href: artifactsHref } = useArtifactsQuery();
  /**
   * The list is the workspace's wherever you are (Lukas, 2026-12-17): going to a project or an agent, or opening
   * one of their chats, does not narrow it — the rows of the place you are in (`ctx`) are marked instead, and the
   * line above the list narrows it to them when asked. That stays only while you are in that place. A workflow
   * that is open (or one of its runs) is such a context too, and comes first: its runs are marked.
   */
  const placeCtx = at0.kind === "workspace" ? undefined : at0;
  const placeKey = placeCtx ? `${placeCtx.kind}:${placeCtx.slug}` : "";
  const [narrowedTo, setNarrowedTo] = useState<string>("");
  const place: Place = placeCtx && narrowedTo === placeKey ? placeCtx : { kind: "workspace" };
  const scope = kindsOf(place);
  // The filter's kinds: every kind the place can hold.
  const kinds = KINDS.filter((k) => on(features, k.id) && (!scope || scope.has(k.id)));
  // In a project the + makes the thing in the project where there is a way to; the rest lead where they do on Home.
  const at = only ? `/projects/${enc(only)}` : "";
  const newHref = (k: (typeof KINDS)[number]): string => {
    if (k.id === "chats") return placeNewChat(at0);
    if (!only) return k.newHref;
    if (k.id === "boards" || k.id === "presentations" || k.id === "whiteboards") return `${at}/${k.id}/new`;
    if (k.id === "routines") return artifactsHref({ kind: "routines", open: `routines:${WORKSPACE_ROUTINES}:${NEW_ROUTINE}` });
    if (k.id === "runs") return artifactsHref({ kind: "workflows" });
    if (k.id === "tasks") return artifactsHref({ kind: "boards" });
    return k.newHref;
  };
  // Filtering keeps the pick only when it is of the kind filtered to.
  const setFilter = (kind: Kind | "all") => navigate(artifactsHref({ kind, open: kind === "all" || open?.startsWith(`${kind}:`) ? open : undefined }), { replace: true });
  const [q, setQ] = useState("");
  const [searching, setSearching] = useState(false);
  const [adding, setAdding] = useState<NewKind | null>(null);
  const openHere = useOpenStarted();
  const { items: placeItems, all, chatOf, loading: none, projectTitle } = useArtifacts(place);
  // A thing's own address is up: the thing at full width (`wide`); a thing's page or a board is up over the workpane (`up`): its row is the one that is current, whatever waits under it.
  const hashPath = useHashPath();
  const wide = isFocusPath(hashPath.split("?")[0]);
  const up = upOf(hashPath);
  // The workflow that is open — itself, or one of its runs — or the routine (its runs are chats): the sidebar's Workflows or Routines button is lit for it too (rail.tsx).
  const openKey = up ?? open;
  const wf =
    openKey?.startsWith("workflows:") || (openKey?.startsWith("routines:") && openKey !== `routines:${WORKSPACE_ROUTINES}:${NEW_ROUTINE}`)
      ? openKey
      : openKey?.startsWith("runs:")
        ? all.find((i) => i.key === openKey)?.parent
        : undefined;
  const isRoutine = !!wf?.startsWith("routines:");
  const ctx: { kind: "project" | "agent"; slug: string } | { kind: "workflow"; key: string } | undefined = wf ? { kind: "workflow", key: wf } : placeCtx;
  const ctxKey = wf ?? placeKey;
  // Leaving the context lets go of it: back in it, the list is whole again.
  useEffect(() => setNarrowedTo((n) => (n === ctxKey ? n : "")), [ctxKey]);
  const narrowed = !!ctx && narrowedTo === ctxKey;
  // Narrowed to a workflow: it and its runs, every one of them (not folded into the newest).
  const items = narrowed && wf ? placeItems.filter((i) => i.key === wf || i.parent === wf) : placeItems;
  // The context: its rows are marked (not while the list is narrowed to it: then every row is), and the line above the list names it.
  const agentsList = useApi("agents.list", {}, { interval: 30_000 })?.agents;
  const ctxName = !ctx ? undefined : ctx.kind === "workflow" ? (all.find((i) => i.key === ctx.key)?.title ?? ctx.key.split(":").pop()) : ctx.kind === "project" ? (projectTitle(ctx.slug) ?? ctx.slug) : (agentsList?.find((a) => a.slug === ctx.slug)?.name ?? ctx.slug);
  const ctxMark = !ctx ? undefined : `${ctx.kind === "workflow" ? (isRoutine ? "⏰" : "⚙️") : ctx.kind === "project" ? "📁" : "🤖"} ${ctxName}`;
  const ctxOf = !ctx ? "" : ctx.kind === "workflow" ? (isRoutine ? "of the routine" : "of the workflow") : ctx.kind === "project" ? "in the project" : "with the agent";
  const inCtx = (i: Item): boolean =>
    !!ctx && !narrowed && (ctx.kind === "workflow" ? i.key === ctx.key || i.parent === ctx.key : ctx.kind === "project" ? i.project === ctx.slug : i.owner === `agent:${ctx.slug}`);

  const needle = q.trim().toLowerCase();
  // Unfiltered, the list shows the work, and a board among it (one click to its columns: Lukas, 2026-12-10). The
  // triggers are a filter away; a trace (`Item.parent`) that is going on keeps
  // its row; of what a trigger started the newest has the row (items are newest first) and stands for the earlier
  // ones; a thing's traces (a task's chats) are folded into the thing.
  const folding = filter === "all" && !needle && !(narrowed && wf);
  const keys = new Set(items.map((i) => i.key));
  const newest = new Map<string, string>();
  for (const i of items) if (i.parent && ofTrigger(i.parent) && !newest.has(i.parent)) newest.set(i.parent, i.key);
  /** The row that stands for a folded trace: the newest of its trigger, or its thing. */
  const standsFor = (i: Item): string | undefined => (!i.parent ? undefined : ofTrigger(i.parent) ? newest.get(i.parent) : keys.has(i.parent) ? i.parent : undefined);
  const folded = (i: Item): boolean => folding && (TRIGGER_KINDS.includes(i.kind) || (!i.live && !!standsFor(i) && standsFor(i) !== i.key));
  // Filtered to a trigger kind, the list leads with what those triggers started that is going on
  // right now — a workflow's run, a routine's chat, a chat that runs a skill: the row's signal is lit by them, and a list of definitions only
  // did not say which one, nor lead to it (Lukas, 2026-12-13: "I see all workflows, but not actually the runs").
  // A run that is open stays listed when it ends: a row does not vanish under the reader. (Not a chat: a routine's
  // row opens with the chat that ran it last, which is no news.)
  const started = (i: Item): boolean => filter !== "all" && TRIGGER_KINDS.includes(filter) && startedBy(i, filter) && (!!i.live || (i.kind !== "chats" && open === i.key));
  const shown = items.filter((i) => (filter === "all" || i.kind === filter || started(i)) && (!needle || `${i.title} ${projectTitle(i.project) ?? ""}`.toLowerCase().includes(needle)) && !folded(i));
  const loading = kinds.length > 0 && none;
  // What is going on right now leads the stream: what waits for you first, then what is working.
  const rank = (i: Item) => (i.live === "waiting" ? 0 : i.live === "working" ? 1 : 2);
  const ranked = [...shown].sort((a, b) => rank(a) - rank(b));
  // Filtered to tasks, the list is the boards one after another (the one that changed last first), each under its name, which leads to its columns.
  const byBoard = filter === "tasks" && !needle;
  const boardOrder = [...new Set(ranked.map((i) => i.board?.key ?? ""))];
  const stream = byBoard ? [...ranked].sort((a, b) => boardOrder.indexOf(a.board?.key ?? "") - boardOrder.indexOf(b.board?.key ?? "")) : ranked;
  const [older, setOlder] = useState(false);
  // How many of each kind the place holds: a kind it has none of is still in the filter (the menu is the same in every
  // place of a sort, and its + is how the first one is made), greyed, and says on hover that there is none and how to add one.
  const countOf = new Map<Kind, number>();
  for (const i of items) countOf.set(i.kind, (countOf.get(i.kind) ?? 0) + 1);
  const where = place.kind === "project" ? "in this project" : place.kind === "agent" ? "with this agent" : "in this workspace";
  const many = (k: (typeof KINDS)[number]) => (k.id === "knowledge" ? "knowledge bundles" : k.label.toLowerCase());
  const single = (k: (typeof KINDS)[number]) => (k.id === "presentations" ? "presentation" : k.one.toLowerCase());
  const plusOf = (k: (typeof KINDS)[number]) => (NEW_KINDS.has(k.id) ? NEW_TITLES[k.id] : k.newTitle) ?? `new ${single(k)}`;
  const kindTitle = (k: (typeof KINDS)[number], pressed: boolean): string => {
    const n = countOf.get(k.id) ?? 0;
    if (none) return pressed ? "show everything" : `show only ${many(k)}`;
    if (n === 0) return `No ${many(k)} ${where} yet. Press + (${plusOf(k)}) to add the first.`;
    const what = `${n} ${n === 1 ? single(k) : many(k)} ${where}`;
    return pressed ? `Showing only the ${what} — click to show everything` : `${what} — click to show only ${n === 1 ? "it" : "them"}`;
  };
  // A chat that lives in another place opens there, and the list stays where it is, with its filter.
  const to = (path: string, opens?: string, front?: boolean): string => artifactsHref({ kind: filter, open: opens, path, front });
  // The open chat: a thing opens beside it.
  const chatHere = state.chatId;
  const here = chatHere ? all.find((i) => i.key === `chats:${chatHere}`)?.chat : undefined;
  // A chat opens with what it worked on last, or alone — the chat in front, the thing its tab (side by side: beside it); a thing
  // with the open chat, else with the chat that worked on it last, or alone.
  const rowHref = (i: Item): string => {
    if (i.kind === "chats" && i.href) return to(i.href, i.about, true);
    // A board is a place: its row goes there.
    if (i.kind === "boards" && i.href) return i.href;
    // A thing is at full width: the next one picked has the full width too.
    if (wide && i.href && thingAt(i.href)) return i.href;
    if (chatHere) return artifactsHref({ kind: filter, open: here ? openOf(here, i.key) : i.key });
    const chat = chatOf.get(i.key);
    return chat?.href && chat.chat ? to(chat.href, openOf(chat.chat, i.key)) : artifactsHref({ kind: filter, open: i.key, path: placeHome(at0) });
  };
  // The chat's own app is the context column's apps view, and still this row.
  const open1 = (i: Item): boolean =>
    up ? i.key === up :
    i.kind === "chats" ? state.chatId === i.key.slice("chats:".length) : open === i.key || (state.open === VIBE_VIEW && !!here && ownApp(here) === i.key);
  // What is open may be a trace folded into its thing: then the thing's row is the one that is current.
  const openItem = items.find(open1);
  const openIn = openItem && folded(openItem) ? standsFor(openItem) : undefined;
  const current = (i: Item): boolean => open1(i) || i.key === openIn;
  // Unfiltered, the list ends after yesterday (but not before a dozen rows): most visits are about the last day or two. The rest is one press away, and shown when what is open is in it.
  const firstOld = folding && !older ? stream.findIndex((i) => dayOf(i) === "This week" || dayOf(i) === "Older") : -1;
  const cut = firstOld < 0 ? stream.length : Math.max(firstOld, RECENT_MIN);
  const visible = stream.slice(cut).some(current) ? stream : stream.slice(0, cut);
  const hidden = stream.length - visible.length;

  return (
    <div className="artifacts-list flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-2.5 pt-2 pb-6">
      {adding && (
        <OpenHere.Provider value={openHere}>
          <NewThingModal kind={adding} project={only} onClose={() => setAdding(null)} onMade={(key) => (justMade.add(key), navigate(artifactsHref({ kind: filter, open: key })))} />
        </OpenHere.Provider>
      )}

      {/*
        The filter: one labelled control. It reads what the list shows ("Everything", or the kind), and opens the
        kinds by name, each with how many the place holds — or, for a trigger, what it started that is going on
        ("1 running", "needs you") — and a + to make one. It was a strip of glyphs learnt by hovering here, and
        three rows of the rail besides.
      */}
      <div className="-mb-2 flex min-h-8 items-center gap-1 px-0.5">
        <Popover
          closeOnMove
          className="kinds-menu max-h-[min(70vh,640px)] w-[284px] overflow-y-auto"
          trigger={({ open: up, toggle }) => (
            // kind-filter: the tests open the kinds by it.
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={up}
              title={filter === "all" ? "Showing everything — pick a kind to show only it" : `Showing only ${specOf(filter).label.toLowerCase()} — pick another kind, or everything`}
              className={cn(
                "kind-filter flex min-w-0 cursor-pointer items-center gap-1.5 rounded-full border border-line py-1 pr-1.5 pl-2.5 font-[inherit] text-sm hover:bg-surface-2 aria-expanded:bg-surface-2",
                filter === "all" ? "bg-transparent text-fg-2" : "bg-accent-soft text-on-accent-soft hover:bg-accent-soft",
              )}
              onClick={toggle}
            >
              {filter === "all" ? <Icon name="filter_list" className="ms-sm" /> : <Signal glyph={filter} state="idle" bare tone="ink" size={18} />}
              <span className="min-w-0 truncate">{filter === "all" ? "Everything" : specOf(filter).label}</span>
              {filter !== "all" && !none && <span className="text-2xs tabular-nums opacity-70">{countOf.get(filter) ?? 0}</span>}
              <Icon name="expand_more" className="ms-sm flex-none" />
            </button>
          )}
        >
          {(close) => (
            <section className="flex flex-col gap-0.5" aria-label="kinds">
              <ListRow
                size="sm"
                leading={<Icon name="filter_list" className="ms-sm" />}
                title="Everything"
                active={filter === "all"}
                innerProps={{ "aria-pressed": filter === "all" ? "true" : "false", title: "show everything" }}
                onClick={() => (setFilter("all"), close())}
              />
              {GROUPS.filter((g) => kinds.some((k) => k.group === g.id)).map((g) => (
                <div key={g.id} role="group" aria-label={g.label} className="flex flex-col gap-0.5">
                  <Eyebrow className="block px-2.5 pt-2 pb-0.5">{g.label}</Eyebrow>
                  {kinds.filter((k) => k.group === g.id).map((k) => {
                    const pressed = filter === k.id;
                    const rows = items.filter((i) => i.kind === k.id);
                    const empty = !none && rows.length === 0;
                    // A trigger says what it started that is going on right now instead of how many there are: a lit glyph beside a number did not say what it was lit by (Lukas, 2026-12-13).
                    const trigger = TRIGGER_KINDS.includes(k.id);
                    const going = trigger ? (rows.find((i) => i.signal === "waiting") ?? rows.find((i) => i.signal && i.signal !== "queued") ?? rows.find((i) => i.signal)) : undefined;
                    const begun = trigger ? items.filter((i) => i.live && startedBy(i, k.id)) : [];
                    const waits = going?.signal === "waiting" || begun.some((i) => i.live === "waiting");
                    const runs = going?.signal && going.signal !== "queued" ? Math.max(begun.length, 1) : begun.length;
                    const says = waits ? "needs you" : runs ? `${runs} running` : undefined;
                    // Named by the triggers that are going (a chat that runs a skill has a title of its own).
                    const lit = rows.filter((i) => i.signal && i.signal !== "queued");
                    const names = [...new Set((lit.length ? lit : begun).map((i) => i.title))].join(", ");
                    const title = says ? `${names}: ${says} — ${pressed ? "show everything again" : `show ${begun.length > 1 ? "them" : "it"} and the ${k.label.toLowerCase()} in the list`}` : kindTitle(k, pressed);
                    return (
                      // data-kind: the tests pick a kind by it; data-triggers: the same for the three triggers, as when they were rows of the rail.
                      <div key={k.id} data-kind={k.id} data-triggers={trigger ? k.id : undefined}>
                        <ListRow
                          size="sm"
                          dim={empty && !pressed}
                          leading={<LiveSignal calm glyph={k.id} state={going?.signal} rest="idle" size={20} className="text-fg-2" />}
                          title={k.label}
                          active={pressed}
                          label={`show only ${k.label.toLowerCase()}`}
                          innerProps={{ "aria-pressed": pressed ? "true" : "false", "data-empty": empty ? "" : undefined, title }}
                          onClick={() => (setFilter(pressed ? "all" : k.id), close())}
                          meta={
                            none ? undefined : says ? (
                              // trigger-live: the tests read what the row says is going on by it.
                              <span className={cn("trigger-live text-2xs", waits ? "text-accent" : "text-fg-2")}>{says}</span>
                            ) : (
                              <span className="section-count">{rows.length || ""}</span>
                            )
                          }
                          actionsAlways
                          actions={
                            NEW_KINDS.has(k.id) ? (
                              // Made in a window over the columns: nothing to leave for.
                              <IconButton size="sm" icon="add" label={`new ${k.one.toLowerCase()}`} title={NEW_TITLES[k.id] ?? `new ${k.one.toLowerCase()}`} onClick={() => (setAdding(k.id as NewKind), close())} />
                            ) : (
                              <IconButton size="sm" icon="add" label={`new ${k.one.toLowerCase()}`} href={newHref(k)} />
                            )
                          }
                        />
                      </div>
                    );
                  })}
                </div>
              ))}
            </section>
          )}
        </Popover>
        {filter !== "all" && <IconButton size="sm" icon="close" label="show everything" title="show everything again" onClick={() => setFilter("all")} />}
        <span className="flex-1" />
        {searching ? (
          <input
            autoFocus
            type="search"
            aria-label="filter the list"
            placeholder="Filter"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onBlur={() => !q && setSearching(false)}
            className="w-32 min-w-0 rounded-full border border-line bg-surface px-3 py-1 text-sm text-fg outline-none focus:border-accent"
          />
        ) : (
          <button type="button" aria-label="filter the list" className="grid size-7 cursor-pointer place-items-center rounded-full text-fg-2 hover:bg-surface-2 hover:text-fg" onClick={() => setSearching(true)}>
            <Icon name="search" className="ms-sm" />
          </button>
        )}
      </div>

      {ctx && ctxMark && (
        // list-context: the place you are in; its rows are marked, and a press narrows the list to it (and back).
        <button
          type="button"
          aria-pressed={narrowed ? "true" : "false"}
          title={narrowed ? `Showing only what is ${ctxOf} ${ctxName} — click to show everything` : `What is ${ctxOf} ${ctxName} is marked — click to show only it`}
          onClick={() => setNarrowedTo(narrowed ? "" : ctxKey)}
          className={cn(
            "list-context -mb-1.5 flex min-w-0 cursor-pointer items-center gap-1.5 self-start rounded-full border-0 py-0.5 pr-2 pl-1.5 font-[inherit] text-2xs",
            narrowed ? "bg-accent-soft text-on-accent-soft" : "bg-transparent text-fg-2 hover:bg-surface-2 hover:text-fg",
          )}
        >
          <span aria-hidden className="h-3 w-[3px] flex-none rounded-full bg-accent" />
          <span className="min-w-0 truncate">{ctxMark}</span>
          <span className="flex-none opacity-70">· {narrowed ? "show everything" : `${items.filter(inCtx).length} marked · show only`}</span>
        </button>
      )}

      <section className="flex flex-col" aria-label="everything">
        {kinds.length === 0 && (
          <p className="m-0 px-1.5 py-3 text-sm text-fg-2">
            Nothing to list yet: turn on apps, presentations, whiteboards, boards, contacts, places or events in <Link href="/settings" className="text-accent">settings</Link>.
          </p>
        )}
        {!loading && kinds.length > 0 && shown.length === 0 && (
          <p className="m-0 px-1.5 py-3 text-sm text-fg-2">
            {needle ? (
              `Nothing matches “${q.trim()}”.`
            ) : (filter === "boards" || filter === "tasks") && only && !items.some((i) => i.kind === "boards") ? (
              // A project's first board is its tasks board, made by opening it.
              <>
                No board yet. <Link href={`${at}/boards`} className="text-accent">Open the tasks board</Link> — it is created on first use.
              </>
            ) : filter === "tasks" && items.some((i) => i.kind === "boards") ? (
              <>
                No tasks yet. Add the first on{" "}
                <Link href={items.find((i) => i.kind === "boards")!.href ?? "/"} className="text-accent">
                  {items.find((i) => i.kind === "boards")!.title}
                </Link>
                .
              </>
            ) : (
              "Nothing here yet."
            )}
          </p>
        )}
        {visible.map((i, n) => {
          const k = specOf(i.kind);
          const project = projectTitle(i.project);
          // "Now" over what is going on, "Earlier" where the rest begins.
          // A divider where the stream goes on to another time: what is going on now, then today, yesterday, the week, the rest.
          const head = byBoard ? undefined : n === 0 || dayOf(visible[n - 1]) !== dayOf(i) ? dayOf(i) : undefined;
          const board = byBoard && i.board && (n === 0 || visible[n - 1].board?.key !== i.board.key) ? i.board : undefined;
          const when = i.live || i.when ? i.when : i.updatedAt ? short(i.updatedAt) : undefined;
          // What the glyph stands for, in words: the kind, whose it is, where it is filed, that it is broken.
          const marked = inCtx(i);
          const about = `${k.one}${i.sub ? ` · ${i.sub}` : ""}${project ? ` · 📁 ${project}` : ""}${marked && ctx?.kind === "agent" ? ` · ${ctxMark}` : ""}${i.broken && i.kind !== "runs" ? ` · ${i.brokenWhy ?? (i.kind === "routines" ? "last run failed" : "unreadable")}` : ""}`;
          return (
            <Fragment key={i.key}>
            {/* list-day: the tests read the dividers by it. */}
            {head && <Eyebrow className={cn("list-day block px-1.5 pb-1", n > 0 && "mt-2 border-t border-line pt-3")}>{head}</Eyebrow>}
            {board && (
              // list-board: the tests go from a board's tasks to the board by it.
              <Eyebrow className={cn("list-day block px-1.5 pb-1", n > 0 && "mt-2 border-t border-line pt-3")}>
                <Link href={board.href} className="list-board inline-flex items-center gap-1 text-inherit no-underline hover:text-accent" title={`${board.title}: open the board, its columns${projectTitle(i.project) ? ` (📁 ${projectTitle(i.project)})` : ""}`}>
                  {board.title} <Icon name="arrow_forward" className="text-[13px]" />
                </Link>
              </Eyebrow>
            )}
            <div className="group/row relative" data-context={marked ? "" : undefined}>
            {/* Of the project or agent you are in. */}
            {marked && <span aria-hidden className="pointer-events-none absolute top-1.5 bottom-1.5 -left-1.5 w-[3px] rounded-full bg-accent" />}
            <Link
              data-live={i.live}
              href={rowHref(i)}
              data-artifact={i.kind}
              data-key={i.key}
              aria-current={current(i) ? "true" : undefined}
              title={`${i.title} — ${about}`}
              className="artifact-row flex items-center gap-2 rounded-lg px-1.5 py-1 text-fg no-underline hover:bg-surface-2 aria-[current=true]:bg-accent-soft aria-[current=true]:text-on-accent-soft"
            >
              {/*
                One line a row: what it is (the glyph), its name, and when — or, while something is going on, what. The
                glyph is the thing's signal (`signal.tsx`): at rest it stands in the text's ink without a tile, red when
                the thing is broken; the dark tile is there only while something is going on in it (lit and moving), for
                the check or cross when that ends, and for the sweep when the thing was just made or changed — a chat
                and a run change with every step, their signal says what goes on instead. Whose it is and where it is
                filed are in the tooltip and read to a screen reader, not on the row: with them every row was two lines
                and the list a wall (Lukas, 2026-12-08).
              */}
              <LiveSignal
                calm
                glyph={i.kind}
                state={i.signal}
                progress={i.progress}
                failed={i.broken}
                tone={i.broken ? "bad" : undefined}
                rest="idle"
                changed={i.kind === "chats" || i.kind === "runs" ? undefined : i.updatedAt}
                fresh={justMade.has(i.key)}
                size={24}
                className="text-fg-2"
              />
              <span className={cn("min-w-0 flex-1 truncate text-sm", i.broken && "text-on-bad-soft")}>{i.title}</span>
              <span className="sr-only"> {about} </span>
              {when && (
                <span className={cn("flex-none text-2xs tabular-nums text-fg-2", i.live === "waiting" && "text-accent")} title={i.kind === "routines" ? (i.updatedAt ? `last run ${i.updatedAt}` : "never ran") : i.updatedAt}>
                  {when}
                  {i.since && <> <Elapsed since={i.since} /></>}
                </span>
              )}
            </Link>
            {chatHere && here && i.kind !== "chats" && !thingsOf(here).includes(i.key) && (
              // row-link: the tests link a thing to the open chat by it.
              <button
                type="button"
                aria-label={`link ${i.title} to the chat`}
                title="link to the chat that is open: one of the things it works on, kept with it"
                className="row-link absolute top-1/2 right-1 grid size-7 -translate-y-1/2 cursor-pointer place-items-center rounded-full border border-line bg-surface p-0 text-fg-2 opacity-0 shadow-sm transition-opacity group-hover/row:opacity-100 hover:text-accent focus-visible:opacity-100 pointer-coarse:opacity-100"
                onClick={() => {
                  void link(chatHere, i.key);
                  navigate(artifactsHref({ kind: filter, open: i.key }));
                }}
              >
                <Icon name="push_pin" className="text-[16px]" />
              </button>
            )}
            </div>
            </Fragment>
          );
        })}
        {hidden > 0 && (
          // list-older: the tests show the rest of the list by it.
          <button type="button" className="list-older mt-2 cursor-pointer self-start rounded-full px-2.5 py-1 text-xs text-fg-2 hover:bg-surface-2 hover:text-fg" onClick={() => setOlder(true)}>
            show {hidden} older
          </button>
        )}
      </section>
    </div>
  );
}

/** The list key of what is up over the workpane at `hash`: a thing's page (focus mode), a board, or the task open on it. */
function upOf(hash: string): string | undefined {
  const [path] = hash.split("?");
  const board = boardOfPath(path);
  if (board) return board.task ? `tasks:${board.project ?? ""}:${board.board}:${board.task}` : `boards:${board.project ?? ""}:${board.board}`;
  return focusOf(path)?.key;
}

/** A run started from the list or from a thing shows in the thing's place. */
const runOf = (href: string): string | undefined => {
  const run = /^\/runs\/([^/?]+)$/.exec(href)?.[1];
  return run ? `runs:${decodeURIComponent(run)}` : undefined;
};

/** Where something started from the list (a tile's +) goes: a chat opens on its own, in its place; a run is shown as the thing. */
function useOpenStarted(): (href: string) => boolean {
  const { kind, place, state, href: artifactsHref } = useArtifactsQuery();
  return (href) => {
    const run = runOf(href);
    if (run) return navigate(artifactsHref({ kind, open: run, path: state.talking ? undefined : placeHome(place) })), true;
    if (!chatIdOf(href)) return false;
    const [to] = href.split("?");
    navigate(samePlace(placeOf(to), place) ? artifactsHref({ kind, path: to }) : to);
    return true;
  };
}

/**
 * Where something started from a thing shown here goes: a chat started from a thing works on it — it opens in
 * the chat column (in its own place when it belongs to one) with the thing beside it, linked to it from then on;
 * a run takes the thing's place.
 */
function useOpenHere(): (href: string) => boolean {
  const { kind, open, place, href: artifactsHref } = useArtifactsQuery();
  return (href) => {
    const run = runOf(href);
    if (run) return navigate(artifactsHref({ kind, open: run })), true;
    if (!chatIdOf(href)) return false;
    const [to] = href.split("?");
    const id = chatOfPath(to);
    if (id && open) void link(id, open);
    // The chat is in front (what was asked is answered there); the thing keeps its tab, or shows beside it.
    navigate(samePlace(placeOf(to), place) ? artifactsHref({ kind, open, path: to, front: true }) : open ? `${to}?open=${enc(open)}&front=chat` : to);
    return true;
  };
}

/**
 * The workpane's thing: what was opened from the list, alone or beside the chat it belongs with — the thing itself — a deck's
 * slides, an app running, a board's columns, a contact, place or event to
 * edit — under its name, with "full width" (the thing at its own address, with the room and all its
 * tools; a board or a task has its board instead), and a close back to
 * the list. Places (filtered to, or one selected) are on an OpenStreetMap
 * map, all of them; a selected one is zoomed to with its details under the
 * map, and a dot on the map selects its place. Events the same way on a
 * dense month calendar: the overview while filtered to them, the selected
 * one's month and details under it. A chat is never shown here: `open=chats:<id>`
 * (an older link) leads to the conversation in the chat column.
 */
export function ArtifactPreview() {
  const { kind, open, place, state, href: artifactsHref } = useArtifactsQuery();
  // Looked up in the whole workspace, not the place's own list: a thing stays beside a chat that opens in another place.
  const { all: items, loading } = useArtifacts(place);
  // "+ routine": nothing to find yet — the form for a new one.
  const NEW_KEY = `routines:${WORKSPACE_ROUTINES}:${NEW_ROUTINE}`;
  // A chat or a run started a moment ago (from a skill, a task, a workflow in this column) is not in the list yet: it shows all the same.
  const fresh = (): Item | undefined => {
    if (!open) return undefined;
    if (open.startsWith("runs:")) return { key: open, kind: "runs", title: "Workflow run" };
    const made = justMade.has(open) ? KINDS.find((x) => open.startsWith(`${x.id}:`)) : undefined;
    return made ? { key: open, kind: made.id, title: `New ${made.one.toLowerCase()}` } : undefined;
  };
  const item: Item | undefined = open === NEW_KEY ? { key: NEW_KEY, kind: "routines", title: "New routine" } : open ? (items.find((i) => i.key === open) ?? fresh()) : undefined;
  const openHere = useOpenHere();
  // The chat this shows beside, and whether the thing is one of its things or only looked at.
  const here = state.chatId ? items.find((i) => i.key === `chats:${state.chatId}`)?.chat : undefined;
  const linked = !!here && !!open && thingsOf(here).includes(open);
  // A chat belongs in the chat column: an `open=chats:<id>` link goes to the conversation.
  const chatKey = open?.startsWith("chats:") ? open : undefined;
  const chatTo = chatKey ? (items.find((i) => i.key === chatKey)?.href ?? (loading ? undefined : `/agents/chats/${chatKey.slice("chats:".length)}`)) : undefined;
  useEffect(() => {
    if (chatTo) navigate(chatTo, { replace: true });
  }, [chatTo]);
  const k = item ? specOf(item.kind) : undefined;
  const [, a = "", b = "", c = ""] = (open ?? "").split(":");
  const mapped = kind === "places" || item?.kind === "places";
  const places = items.filter((i) => i.kind === "places");
  const pins: MapPlace[] = places.flatMap((p) => (p.lat !== undefined && p.lng !== undefined ? [{ slug: p.key.slice("places:".length), title: p.title, lat: p.lat, lng: p.lng }] : []));
  const unmapped = places.length - pins.length;
  const close = artifactsHref({ kind });
  // Under the Contacts tab (no chat up): the list of everyone stays, the one picked is beside it.
  const contactsUp = kind === "contacts" && !chatShows(state) && !state.app && (!open || open.startsWith("contacts:"));
  const dated = kind === "events" || item?.kind === "events";
  const cal: CalEvent[] = items.flatMap((i) => (i.kind === "events" && i.start ? [{ slug: i.key.slice("events:".length), title: i.title, start: String(i.start), end: i.end ? String(i.end) : undefined }] : []));
  // Where the thing has the window and everything it takes to work on it.
  const focusHref = item?.href && isFocusPath(item.href) ? item.href : undefined;
  // A board is a place and a task is on it: their way to more room is the board (with the task open on it).
  const boardTo = item?.href && (item.kind === "boards" || item.kind === "tasks") ? item.href : undefined;
  const head = item && k && (
    <div className="flex flex-none items-center gap-2.5 border-b border-line px-3 py-2.5">
      <span className="grid size-8 flex-none place-items-center rounded-lg" style={{ background: `color-mix(in srgb, ${k.hue} 16%, var(--color-surface))`, color: k.hue }} title={k.one}>
        <Icon name={k.icon} className="ms-sm" />
      </span>
      <h2 className="m-0 min-w-0 flex-1 truncate text-base font-semibold text-fg" title={item.title}>
        {item.title}
      </h2>
      {item.href &&
        (boardTo ? (
          <Button variant="quiet" size="sm" icon="view_kanban" href={boardTo} title={item.kind === "tasks" ? "the board, with this task open on it" : "the board: its columns"}>
            board
          </Button>
        ) : focusHref ? (
          // The thing at full width, at its own address: the room, its full tools, the chat narrow beside it. The same button there leads back.
          // Beside this chat here, beside it there; alone here, alone there (`widenFrom`): the width changes and nothing else.
          <AsIs>
            <Button
              variant="quiet"
              size="sm"
              icon="open_in_full"
              href={focusHref}
              // Beside a composer, the panel there is the composer too, as it is remembered.
              onClick={() => (chatShows(state) && !state.chatId ? widenFrom(undefined) : widenFrom(item.key, state.chatId))}
              title={`full width: the ${k.one.toLowerCase()} takes the window, with all its tools${chatShows(state) ? ", and the chat stays beside it" : ""}`}
            >
              full width
            </Button>
          </AsIs>
        ) : (
          // A routine has no page of its own (it is edited right here): an agent's own leads to its agent.
          <Button variant="quiet" size="sm" icon="smart_toy" href={item.href} title="this routine is the agent's own: open the agent's profile">
            agent
          </Button>
        ))}
      {!chatShows(state) && (
        <Button variant="quiet" size="sm" icon="add_comment" href={artifactsHref({ kind, open, path: placeCompose(place), front: true })} title="start a chat about this: it stays open with the chat">
          chat
        </Button>
      )}
      {here && open && item.kind !== "chats" && (
        // thing-link: the tests link the thing to the chat, and take it off, by it.
        <Button
          variant="quiet"
          size="sm"
          icon={linked ? "keep" : "push_pin"}
          aria-pressed={linked}
          disabled={linked && isGiven(here, open)}
          className={cn("thing-link", linked && "text-accent")}
          onClick={() => void (linked ? unlink(here.id, open) : link(here.id, open))}
          title={
            !linked
              ? "link to this chat: one of the things it works on, kept with it"
              : isGiven(here, open)
                ? "this chat is about it"
                : "linked to this chat: it comes back with it. Click to take it off"
          }
        >
          {linked ? "linked" : "link"}
        </Button>
      )}
      {/* Closed, the thing stays the chat's: its tab brings it back (workpane-tabs.tsx). */}
      <span className="contents" onClickCapture={() => state.chatId && closeBeside(state.chatId)}>
        <Button variant="quiet" size="sm" icon="close" href={close} aria-label="close the preview" />
      </span>
    </div>
  );
  return (
    <>
      <aside className="ctx artifact-preview" aria-label="Preview" data-open={item?.key}>
        {dated ? (
          <>
            {head}
            <div className={cn("flex min-h-0 flex-col p-3", item ? "h-[52%] flex-none" : "flex-1")}>
              <EventsCalendar events={cal} selected={item ? a : undefined} onPick={(slug) => navigate(artifactsHref({ kind, open: `events:${slug}` }))} />
            </div>
            {item ? (
              <div key={item.key} className="ctx-body ctx-embed border-t border-line">
                <EntityPage kind="events" slug={a} />
              </div>
            ) : (
              <p className="m-0 flex-none px-3 pb-3 text-sm text-fg-2">Pick an event on the left or in the calendar to see its details.</p>
            )}
          </>
        ) : mapped ? (
          <>
            {head}
            <div className={cn("flex min-h-0 flex-col gap-1.5 p-3", item ? "h-[48%] flex-none" : "flex-1")}>
              <PlacesMap places={pins} selected={item ? a : undefined} onPick={(slug) => navigate(artifactsHref({ kind, open: `places:${slug}` }))} />
              {(unmapped > 0 || (item && item.lat === undefined)) && (
                <p className="m-0 text-xs text-fg-2">
                  {item && item.lat === undefined ? "This place has no coordinates yet: add latitude and longitude below to put it on the map." : `${unmapped} of ${places.length} places have no coordinates and are not on the map.`}
                </p>
              )}
            </div>
            {item ? (
              <div key={item.key} className="ctx-body ctx-embed border-t border-line">
                <EntityPage kind="places" slug={a} />
              </div>
            ) : (
              <p className="m-0 flex-none px-3 pb-3 text-sm text-fg-2">Pick a place on the left or a dot on the map to zoom in and see its details.</p>
            )}
          </>
        ) : contactsUp ? (
          // The Contacts tab: everyone on the left, and the one picked beside them — its details, to read and to edit.
          <div className="flex min-h-0 flex-1">
            <ContactsDirectory
              className={cn("flex-1", open && "max-[1000px]:hidden")}
              selected={open ? a : undefined}
              // In a project or with an agent: the place's contacts, as the list beside it has them.
              only={place.kind === "workspace" ? undefined : new Set(items.filter((i) => i.kind === "contacts").map((i) => i.key.slice("contacts:".length)))}
              hrefOf={(slug) => artifactsHref({ kind, open: `contacts:${slug}` })}
            />
            {open && (
              // contact-pane: the tests read the picked contact by it.
              <div className="contact-pane flex w-[46%] min-w-[380px] flex-none flex-col border-l border-line max-[1000px]:w-full max-[1000px]:min-w-0 max-[1000px]:border-0">
                {head}
                <div key={open} className="ctx-body ctx-embed">
                  <EntityPage kind="contacts" slug={a} />
                </div>
              </div>
            )}
          </div>
        ) : !item || !k ? (
          <EmptyState icon="preview" className="my-auto">
            {open && !loading ? "That one is gone." : "Pick something on the left to see it here."}
          </EmptyState>
        ) : (
          <>
            {head}
            {item.kind === "chats" ? null : item.kind === "vibeables" ? (
              <div className="ctx-body ctx-embed ctx-embed-vibe">
                <VibePane key={item.key} slug={a} />
              </div>
            ) : (
              <div key={item.key} className="ctx-body ctx-embed">
                <OpenHere.Provider value={openHere}>
                {item.kind === "workflows" && <WorkflowPreview slug={a} />}
                {item.kind === "runs" && <div className="p-3"><RunDetailView id={a} /></div>}
                {item.kind === "routines" && <RoutinePreview owner={a} id={b} onOpen={(key) => navigate(artifactsHref({ kind, open: key }), { replace: true })} />}
                {item.kind === "knowledge" && <BundlePreview name={a} />}
                {item.kind === "skills" && <SkillView name={a} />}
                {/* Beside a chat the clone needs no chat window of its own. */}
                {item.kind === "repos" && <RepoPage slug={a} embedded ask={!chatShows(state)} />}
                {item.kind === "presentations" && <DeckGlance project={a || undefined} name={b} />}
                {item.kind === "whiteboards" && <WhiteboardGlance project={a || undefined} name={b} />}
                {item.kind === "boards" && <BoardPreview project={a || undefined} board={b} kind={kind} href={artifactsHref} />}
                {/* Beside a chat the task is what that chat works on: no "work on this" of its own. */}
                {item.kind === "tasks" && <div className="p-3"><TaskPage project={a || undefined} board={b} task={c} embedded={state.talking} /></div>}
                {item.kind === "contacts" && <EntityPage kind={item.kind} slug={a} />}
                </OpenHere.Provider>
              </div>
            )}
          </>
        )}
      </aside>
    </>
  );
}

/** A workflow in the preview: its own view (request box, board, details, runs), its tab links kept in the column. */
function WorkflowPreview({ slug }: { slug: string }) {
  const [tab, setTab] = useState<WorkflowTab>("overview");
  const base = `/workflows/${enc(slug)}`;
  const take = (href: string) => {
    if (href !== base && !href.startsWith(`${base}/`)) return false;
    const t = href.slice(base.length + 1);
    setTab(t === "details" || t === "runs" ? t : "overview");
    return true;
  };
  return (
    <LocalNav.Provider value={take}>
      <WorkflowView key={slug} slug={slug} tab={tab} />
    </LocalNav.Provider>
  );
}

/** A board in the preview: its columns at a glance; a task's link opens the task right here, in the column. */
function BoardPreview({ project, board, kind, href: artifactsHref }: { project?: string; board: string; kind: Kind | "all"; href: HrefOf }) {
  const base = `${boardHref({ project, board })}/`;
  const take = (href: string) => {
    const task = href.startsWith(base) ? href.slice(base.length) : "";
    if (!task || task.includes("/") || task === "settings") return false;
    navigate(artifactsHref({ kind: kind === "boards" ? "all" : kind, open: `tasks:${project ?? ""}:${board}:${decodeURIComponent(task)}` }));
    return true;
  };
  return (
    <LocalNav.Provider value={take}>
      <BoardGlance project={project} board={board} />
    </LocalNav.Provider>
  );
}

/** A knowledge bundle in the preview: its own view, a concept link opening the concept in the column. */
function BundlePreview({ name }: { name: string }) {
  const [concept, setConcept] = useState<string | undefined>(undefined);
  const base = `/knowledge/${enc(name)}`;
  const take = (href: string) => {
    if (href !== base && !href.startsWith(`${base}/`)) return false;
    const rest = href.slice(base.length + 1);
    setConcept(rest ? rest.split("/").map(decodeURIComponent).join("/") : undefined);
    return true;
  };
  return (
    <LocalNav.Provider value={take}>
      <BundleView key={name} name={name} conceptId={concept} />
    </LocalNav.Provider>
  );
}
