import { Fragment, useEffect, useState } from "react";
import { useApi } from "./api";
import { Elapsed, Icon, Link, LocalNav, fmtAgo, isFocusPath, navigate, useFeatures, type Features } from "./shared";
import { chatOfPath, chatShows, isContextView, placeCompose, placeHome, placeNewChat, placeOf, samePlace, usePlace, type Place, type PlaceState } from "./place";
import { VIBE_VIEW, aboutOf, closeBeside, isGiven, link, openOf, ownApp, thingsOf, unlink, useClosed, type ChatLike } from "./about";
import { PlacesMap, type MapPlace } from "./places-map";
import { EventsCalendar, type CalEvent } from "./events-calendar";
import { BoardGlance, TaskPage, boardHref } from "./boards";
import { DeckGlance } from "./presentations";
import { EntityPage } from "./entities";
import { VibePane } from "./vibeables";
import { WorkflowView, type WorkflowTab } from "./workflow-view";
import { RunDetailView } from "./runs";
import { BundleView } from "./knowledge";
import { RepoPage } from "./repos";
import { SkillView } from "./skills";
import { OpenHere, chatIdOf } from "./chat-card";
import { NEW_KINDS, NewThingModal, type NewKind } from "./new-thing";
import { chatHref, chatOwner } from "./dashboard";
import { NEW_ROUTINE, RoutinePreview, WORKSPACE_ROUTINES, routineWhen, routineWho } from "./routines";
import { Button, cn, EmptyState, Eyebrow } from "./ui";
import { LiveSignal, Signal, type SignalState } from "./signal";
import { chatSignal } from "./sessions";
import type { ChatMeta, EntitiesView, EntityBase } from "./types";

/**
 * What a place holds, in one stream (the shell's second column, `ArtifactsList`): for the workspace everything
 * in it — chats, workflows, their runs, routines, knowledge, skills, apps (vibeables), presentations, boards,
 * repositories, contacts, places and events, its own and every project's — for a project or an agent what is
 * theirs, newest first. What is going on right now (a run under way or waiting for a decision, a chat whose
 * agent is working or asks for approval) is pinned on top under "Now". The tiles on top, in three groups (what
 * you work with, what came out, what the agents know), are the filter (one kind each, pressed again for
 * everything) and each has a + to make a new one; the filter field goes by title. A chat row opens the
 * conversation in the chat column; every other row selects the thing, which shows beside the chat
 * (`ArtifactPreview`, `?open=<key>`) with "open" leading to where it lives. Only the kinds whose feature is on show.
 */
export type Kind = "chats" | "workflows" | "runs" | "tasks" | "routines" | "knowledge" | "skills" | "vibeables" | "presentations" | "boards" | "repos" | "contacts" | "places" | "events";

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
 * the work is in what they start (a routine's chats, a workflow's runs). As triggers they stand in the rail
 * (rail.tsx `Triggers`), whose rows show them here, in the list column. The list by itself keeps to the work: the
 * triggers have no button in its strip and no row in its stream, and what a trigger started is one row per trigger,
 * the newest.
 */
export const TRIGGER_KINDS: readonly Kind[] = ["routines", "workflows", "skills"];
const ofTrigger = (key: string): boolean => TRIGGER_KINDS.some((k) => key.startsWith(`${k}:`));
/** Whether a trigger of this kind started the row (`Item.started`): a workflow's run, a chat in which a routine's or a skill's turn runs. While it is live it lights the rail's row of the kind and leads the list filtered to it. */
export const startedBy = (i: Pick<Item, "started">, kind: Kind): boolean => !!i.started?.some((k) => k.startsWith(`${kind}:`));
/**
 * What the rail holds, and the list's strip and stream therefore do not: the triggers, and the boards — a board is
 * a place (Lukas, 2026-12-10: rail.tsx `Boards`, boards.tsx `BoardPlace`), gone to like a project; its tasks are
 * the work, and stay in the list. Filtered to (`?kind=boards`, the rail's "more"), the list shows every board.
 */
export const RAIL_KINDS: readonly Kind[] = [...TRIGGER_KINDS, "boards"];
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
const ROUTINE_SOON_MS = 10 * 60_000;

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
  /** The agent or channel it belongs to ("agent:<slug>", "channel:<slug>"): an agent's sessions and routines, a channel's conversation. */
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

type HrefOf = (o: { kind?: Kind | "all"; open?: string; path?: string }) => string;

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
const PROJECT_KINDS = new Set<Kind>(["chats", "workflows", "skills", "routines", "boards", "tasks", "presentations", "runs", "knowledge", "vibeables", "repos", "contacts", "places", "events"]);
/** An agent's: its sessions and routines, and what it is linked to. A channel's: its conversation. */
const AGENT_KINDS = new Set<Kind>(["chats", "routines", "runs", "workflows", "knowledge", "vibeables"]);
const CHANNEL_KINDS = new Set<Kind>(["chats"]);
export const kindsOf = (place: Place): Set<Kind> | null => (place.kind === "project" ? PROJECT_KINDS : place.kind === "agent" ? AGENT_KINDS : place.kind === "channel" ? CHANNEL_KINDS : null);
const LINKED: Partial<Record<Kind, "knowledge" | "vibeables" | "repos" | "workflows" | "contacts" | "places" | "events">> = { knowledge: "knowledge", vibeables: "vibeables", repos: "repos", workflows: "workflows", contacts: "contacts", places: "places", events: "events" };

/**
 * Everything made in the workspace, newest first, with the projects' titles (`all`), and the place's own (`items`).
 * A project's: what is filed under it, what it links to, and the runs of the workflows it links to (a run names
 * no project). An agent's: its sessions and routines and what it is linked to. A channel's: its conversation.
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
    // Every conversation, a channel's included; whose it is on the second line.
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
      owner: c.scope.kind === "agent" || c.scope.kind === "channel" ? `${c.scope.kind}:${c.scope.slug}` : undefined,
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
    if (place.kind === "channel") return i.owner === `channel:${place.slug}`;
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
  const { kind: filter, open, place, project: only, state, href: artifactsHref } = useArtifactsQuery();
  const scope = kindsOf(place);
  // The strip's kinds: the triggers and the boards are in the rail.
  const kinds = KINDS.filter((k) => on(features, k.id) && (!scope || scope.has(k.id)) && !RAIL_KINDS.includes(k.id));
  // In a project the + makes the thing in the project where there is a way to; the rest lead where they do on Home.
  const at = only ? `/projects/${enc(only)}` : "";
  const newHref = (k: (typeof KINDS)[number]): string => {
    if (k.id === "chats") return placeNewChat(place);
    if (!only) return k.newHref;
    if (k.id === "boards" || k.id === "presentations") return `${at}/${k.id}/new`;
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
  const { items, all, chatOf, loading: none, projectTitle } = useArtifacts(place);

  const needle = q.trim().toLowerCase();
  // Unfiltered, the list shows the work. The triggers are in the rail; a trace (`Item.parent`) that is going on keeps
  // its row; of what a trigger started the newest has the row (items are newest first) and stands for the earlier
  // ones; a thing's traces (a task's chats) are folded into the thing.
  const folding = filter === "all" && !needle;
  const keys = new Set(items.map((i) => i.key));
  const newest = new Map<string, string>();
  for (const i of items) if (i.parent && ofTrigger(i.parent) && !newest.has(i.parent)) newest.set(i.parent, i.key);
  /** The row that stands for a folded trace: the newest of its trigger, or its thing. */
  const standsFor = (i: Item): string | undefined => (!i.parent ? undefined : ofTrigger(i.parent) ? newest.get(i.parent) : keys.has(i.parent) ? i.parent : undefined);
  const folded = (i: Item): boolean => folding && (RAIL_KINDS.includes(i.kind) || (!i.live && !!standsFor(i) && standsFor(i) !== i.key));
  // Filtered to a trigger kind (the rail's row), the list leads with what those triggers started that is going on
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
  const [hint, setHint] = useState<Kind>();
  // How many of each kind the place holds: a kind it has none of is still in the strip (the strip is the same in every
  // place of a sort, and its + is how the first one is made), greyed, and says on hover that there is none and how to add one.
  const countOf = new Map<Kind, number>();
  for (const i of items) countOf.set(i.kind, (countOf.get(i.kind) ?? 0) + 1);
  const where = place.kind === "project" ? "in this project" : place.kind === "agent" ? "with this agent" : place.kind === "channel" ? "in this channel" : "in this workspace";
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
  // Inside this place the filter stays; a chat that lives in another place opens there.
  const to = (path: string, opens?: string): string => (samePlace(placeOf(path), place) ? artifactsHref({ kind: filter, open: opens, path }) : opens ? `${path}?open=${enc(opens)}` : path);
  // The open chat: a thing opens beside it. A channel is its own conversation and has no id to link to.
  const chatHere = state.chatId;
  const here = chatHere ? all.find((i) => i.key === `chats:${chatHere}`)?.chat : undefined;
  // A chat opens with what it worked on last, or alone; a thing beside the open chat, else with the chat that worked on it last, or alone.
  const rowHref = (i: Item): string => {
    if (i.kind === "chats" && i.href) return to(i.href, i.about);
    // A board is a place: its row goes there.
    if (i.kind === "boards" && i.href) return i.href;
    if (chatHere) return artifactsHref({ kind: filter, open: here ? openOf(here, i.key) : i.key });
    const chat = chatOf.get(i.key);
    return chat?.href && chat.chat ? to(chat.href, openOf(chat.chat, i.key)) : artifactsHref({ kind: filter, open: i.key, path: placeHome(place) });
  };
  // The chat's own app is the context column's apps view, and still this row.
  const open1 = (i: Item): boolean =>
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

      {kinds.length > 1 && (
        // The filter: one small button per kind, drawn with the glyph its rows carry (the strip is where a glyph is
        // learnt: hover names it), pressed again to show everything; the + on its corner makes a new one. Fourteen
        // coloured tiles with labels were as tall as ten rows, in icons the rows do not use (Lukas, 2026-12-08).
        <section className="grid grid-cols-7 justify-items-center gap-y-0.5 px-0.5" aria-label="kinds" onMouseLeave={() => setHint(undefined)}>
          {GROUPS.filter((g) => kinds.some((k) => k.group === g.id)).map((g) => (
            <div key={g.id} role="group" aria-label={g.label} className="contents">
              {kinds.filter((k) => k.group === g.id).map((k) => {
                const pressed = filter === k.id;
                const empty = !none && !countOf.get(k.id);
                const plus = "absolute -top-1 -right-1 grid size-4 place-items-center rounded-full border border-line bg-surface p-0 text-fg-2 opacity-0 transition-opacity group-hover/kind:opacity-100 hover:text-accent focus-visible:opacity-100";
                return (
                  <div key={k.id} className="group/kind relative" onMouseEnter={() => setHint(k.id)}>
                    <button
                      type="button"
                      aria-pressed={pressed}
                      aria-label={`show only ${k.label.toLowerCase()}`}
                      title={kindTitle(k, pressed)}
                      data-empty={empty ? "" : undefined}
                      className={cn(
                        "grid size-8 cursor-pointer place-items-center rounded-lg outline-offset-2 transition-[background-color,opacity] hover:bg-surface-2",
                        pressed && "bg-accent-soft hover:bg-accent-soft",
                        // Nothing of this kind here: there, but grey. Another kind is picked: stepped back.
                        empty && !pressed ? "opacity-35 hover:opacity-80" : filter !== "all" && !pressed && "opacity-55",
                      )}
                      onFocus={() => setHint(k.id)}
                      onBlur={() => setHint(undefined)}
                      onClick={() => setFilter(pressed ? "all" : k.id)}
                    >
                      <Signal glyph={k.id} state="idle" bare tone="ink" size={24} className={pressed ? "text-on-accent-soft" : "text-fg-2"} />
                    </button>
                    {NEW_KINDS.has(k.id) ? (
                      // Made in a window over the columns: nothing to leave for.
                      <button type="button" aria-label={`new ${k.one.toLowerCase()}`} title={NEW_TITLES[k.id] ?? `new ${k.one.toLowerCase()}`} className={cn(plus, "cursor-pointer")} onClick={() => setAdding(k.id as NewKind)}>
                        <Icon name="add" className="text-[12px]" />
                      </button>
                    ) : (
                      <Link href={newHref(k)} aria-label={`new ${k.one.toLowerCase()}`} title={k.newTitle ?? `new ${k.one.toLowerCase()}`} className={cn(plus, "no-underline")}>
                        <Icon name="add" className="text-[12px]" />
                      </Link>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </section>
      )}

      <div className="-mb-2 flex min-h-8 items-center gap-2 px-1.5">
        <h2 className="m-0 text-xs font-normal text-fg-2">{filter === "all" ? "Everything" : specOf(filter).label}</h2>
        {/* A kind that has no button in the strip (a trigger, reached from the rail or an address): the way back to everything. */}
        {filter !== "all" && !kinds.some((k) => k.id === filter) && (
          <button type="button" className="cursor-pointer rounded-full border-0 bg-transparent px-1.5 text-xs text-fg-2 hover:text-fg" onClick={() => setFilter("all")}>
            show everything
          </button>
        )}
        {/* The kind under the pointer, named: how a glyph is learnt. */}
        <span className="kind-hint min-w-0 flex-1 truncate text-xs text-fg-2 opacity-70" aria-hidden>
          {hint && hint !== filter ? `→ ${specOf(hint).label}${none ? "" : countOf.get(hint) ? ` · ${countOf.get(hint)}` : " · none yet"}` : ""}
        </span>
        {searching ? (
          <input
            autoFocus
            type="search"
            aria-label="filter the list"
            placeholder="Filter"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onBlur={() => !q && setSearching(false)}
            className="w-40 rounded-full border border-line bg-surface px-3 py-1 text-sm text-fg outline-none focus:border-accent"
          />
        ) : (
          <button type="button" aria-label="filter the list" className="grid size-7 cursor-pointer place-items-center rounded-full text-fg-2 hover:bg-surface-2 hover:text-fg" onClick={() => setSearching(true)}>
            <Icon name="search" className="ms-sm" />
          </button>
        )}
      </div>

      <section className="flex flex-col" aria-label="everything">
        {kinds.length === 0 && (
          <p className="m-0 px-1.5 py-3 text-sm text-fg-2">
            Nothing to list yet: turn on apps, presentations, boards, contacts, places or events in <Link href="/settings" className="text-accent">settings</Link>.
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
          const about = `${k.one}${i.sub ? ` · ${i.sub}` : ""}${project ? ` · 📁 ${project}` : ""}${i.broken && i.kind !== "runs" ? ` · ${i.brokenWhy ?? (i.kind === "routines" ? "last run failed" : "unreadable")}` : ""}`;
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
            <div className="group/row relative">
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
    navigate(samePlace(placeOf(to), place) ? artifactsHref({ kind, open, path: to }) : open ? `${to}?open=${enc(open)}` : to);
    return true;
  };
}

/**
 * The workpane's thing: what was opened from the list, alone or beside the chat it belongs with — the thing itself — a deck's
 * slides, an app running, a board's columns, a contact, place or event to
 * edit — under its name, with "focus" (a project's board, task or deck, an
 * app: its page with the window to itself) or "open" to where it lives, and a close back to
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
          // Every thing's own page is its focus mode: the window to itself, its full tools and its chat beside it.
          <Button variant="quiet" size="sm" icon="open_in_full" href={focusHref} title={`focus mode: the ${k.one.toLowerCase()} with the window to itself, its chat beside it`}>
            focus
          </Button>
        ) : (
          // A routine has no page of its own (it is edited right here): an agent's own leads to its agent.
          <Button variant="quiet" size="sm" icon="smart_toy" href={item.href} title="this routine is the agent's own: open the agent's profile">
            agent
          </Button>
        ))}
      {!chatShows(state) && (
        <Button variant="quiet" size="sm" icon="add_comment" href={artifactsHref({ kind, open, path: placeCompose(place) })} title="start a chat about this, beside it">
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
      {/* Closed beside a chat, the thing stays the chat's: its chip brings it back (chat-things.tsx). */}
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
