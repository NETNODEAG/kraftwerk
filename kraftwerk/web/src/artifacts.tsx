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
import { Button, cn, Dot, EmptyState, Eyebrow } from "./ui";
import type { EntitiesView, EntityBase } from "./types";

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

/** What the "+" of a kind says when it opens a window. */
const NEW_TITLES: Partial<Record<Kind, string>> = { workflows: "describe a workflow and Ralv makes it", skills: "describe a skill and Ralv makes it", runs: "run a workflow", tasks: "add a task to a board" };

const KINDS: { id: Kind; group: Group; label: string; /** Under its tile, where the label does not fit. */ short?: string; one: string; icon: string; hue: string; newHref: string; newTitle?: string }[] = [
  // Chats are here to try out: the rail keeps listing them too. A row shows the conversation itself in the right column.
  { id: "chats", group: "create", label: "Chats", one: "Chat", icon: "chat", hue: "#4f46e5", newHref: "/agents/chats", newTitle: "new chat" },
  // Workflows have no form of their own: Ralv (or the CLI) writes them.
  { id: "workflows", group: "create", label: "Workflows", one: "Workflow", icon: "account_tree", hue: "#0e7490", newHref: "/agents/chats", newTitle: "ask Ralv to make a workflow" },
  // Skills, like workflows, are written by Ralv (or by hand, as <skills root>/<name>/SKILL.md); one is used from its page, which starts a chat with its command.
  { id: "skills", group: "create", label: "Skills", one: "Skill", icon: "extension", hue: "#9333ea", newHref: "/agents/chats", newTitle: "ask Ralv to make a skill" },
  // A routine made here is the workspace's own (not an agent's): its form opens in the right column.
  { id: "routines", group: "create", label: "Routines", one: "Routine", icon: "schedule", hue: "#b45309", newHref: `/?kind=routines&open=${encodeURIComponent(`routines:${WORKSPACE_ROUTINES}:${NEW_ROUTINE}`)}` },
  { id: "boards", group: "create", label: "Boards", one: "Board", icon: "view_kanban", hue: "#15803d", newHref: "/boards/new" },
  // A run is started from its workflow: the + leads to them.
  { id: "runs", group: "results", label: "Workflow runs", short: "Runs", one: "Workflow run", icon: "play_circle", hue: "#0f766e", newHref: "/?kind=workflows", newTitle: "pick a workflow to run" },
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
  /** A run under way: since when, for the ticking time on the row. */
  since?: string;
  /** A chat: what opens with it (`about.ts`) — the `?open=` value. */
  about?: string;
  /** A chat: the chat itself, for the things linked to it (`thingsOf`), by which a thing finds its chat. */
  chat?: ChatLike;
  /** More about it on the row's second line ("12 concepts"). */
  sub?: string;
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
function useArtifactsQuery(): { kind: Kind | "all"; open?: string; place: Place; project?: string; state: PlaceState; href: HrefOf } {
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

/** The kinds a project can hold: what is filed under it (chats, routines, boards, tasks, slides) and what it links to. */
const PROJECT_KINDS = new Set<Kind>(["chats", "routines", "boards", "tasks", "presentations", "runs", "workflows", "knowledge", "vibeables", "repos", "contacts", "places", "events"]);
/** An agent's: its sessions and routines, and what it is linked to. A channel's: its conversation. */
const AGENT_KINDS = new Set<Kind>(["chats", "routines", "runs", "workflows", "knowledge", "vibeables"]);
const CHANNEL_KINDS = new Set<Kind>(["chats"]);
const kindsOf = (place: Place): Set<Kind> | null => (place.kind === "project" ? PROJECT_KINDS : place.kind === "agent" ? AGENT_KINDS : place.kind === "channel" ? CHANNEL_KINDS : null);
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

  const items: Item[] = ([
    // Every conversation, a channel's included; whose it is on the second line.
    ...(chats?.chats ?? []).map((c) => ({
      key: `chats:${c.id}`,
      kind: "chats" as const,
      title: c.title || "New chat",
      href: chatHref(c),
      about: aboutOf(c),
      chat: c,
      owner: c.scope.kind === "agent" || c.scope.kind === "channel" ? `${c.scope.kind}:${c.scope.slug}` : undefined,
      project: c.scope.kind === "project" ? c.scope.slug : c.project,
      updatedAt: c.updatedAt,
      live: c.awaitingApproval ? ("waiting" as const) : c.busy ? ("working" as const) : undefined,
      when: c.awaitingApproval ? "needs approval" : c.busy ? "working" : undefined,
      // The project is on the row already: here only who is talked to.
      sub: c.scope.kind === "project" ? "assistant" : chatOwner({ ...c, project: undefined }, agents, (slug) => slug),
    })),
    ...(wfs?.workflows ?? []).map((w) => ({ key: `workflows:${w.slug}`, kind: "workflows" as const, title: w.name || w.slug, href: `/workflows/${enc(w.slug)}`, updatedAt: w.updatedAt, broken: !!w.error })),
    // Every run of every workflow: named after its workflow, the request on the second line, how it stands on the right.
    ...(runs?.runs ?? []).map((r) => {
      const waiting = !!r.awaitingDecision && r.status !== "ok" && r.status !== "aborted";
      const running = r.status === "running";
      return {
        key: `runs:${r.id}`,
        kind: "runs" as const,
        title: r.workflow ?? "unknown workflow",
        href: `/runs/${enc(r.id)}`,
        updatedAt: r.updatedAt,
        live: waiting ? ("waiting" as const) : running ? ("working" as const) : undefined,
        since: running && !waiting ? r.startedAt : undefined,
        when: waiting ? "decision needed" : running ? (r.currentPhase ?? "running") : r.status === "ok" ? `Ran ${fmtAgo(r.updatedAt)}` : `${r.status === "aborted" ? "Stopped" : "Failed"} ${fmtAgo(r.updatedAt)}`,
        broken: r.status === "failed",
        sub: r.request || undefined,
      };
    }),
    ...(know?.bundles ?? []).map((b) => ({ key: `knowledge:${b.name}`, kind: "knowledge" as const, title: b.name, href: `/knowledge/${enc(b.name)}`, updatedAt: b.updatedAt, sub: `${b.concepts} concept${b.concepts === 1 ? "" : "s"}` })),
    // Every routine: the workspace's own (owner "_") and each agent's; newest run first, the ones that never ran last.
    ...(routines?.routines ?? []).map((r) => ({
      key: `routines:${r.owner}:${r.id}`,
      kind: "routines" as const,
      title: r.name,
      ...(r.owner === WORKSPACE_ROUTINES ? {} : { href: `/agents/${enc(r.owner)}/info` }),
      owner: r.owner === WORKSPACE_ROUTINES ? undefined : `agent:${r.owner}`,
      project: r.project,
      updatedAt: r.lastRunAt,
      when: routineWhen(r),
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
  ] as Item[]).sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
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
    const slug = i.key.slice(i.kind.length + 1);
    if (i.kind === "runs") return workflowsHere.some((w) => i.title === w || slug.endsWith(`-${w}`));
    return linkedTo(i.kind, slug);
  };
  const loading = !chats && !wfs && !runs && !routines && !know && !skills && !repos && !vibes && !decks && !boards && !contacts && !places && !events;
  // The chat a thing belongs beside: the one working on it that was active last.
  const chatOf = new Map<string, Item>();
  for (const i of items) if (i.kind === "chats" && i.chat && i.href) for (const key of thingsOf(i.chat)) if (!chatOf.has(key)) chatOf.set(key, i);
  if (place.kind === "workspace") return { items, all: items, chatOf, loading, projectTitle };
  // In a project its own title goes without saying; an agent's sessions say which project they are filed under.
  return { items: items.filter(mine), all: items, chatOf, loading: !chats && !tasks && !decks && !boards && !links && !self, projectTitle: only ? () => undefined : projectTitle };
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
  const kinds = KINDS.filter((k) => on(features, k.id) && (!scope || scope.has(k.id)));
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
  const shown = items.filter((i) => (filter === "all" || i.kind === filter) && (!needle || `${i.title} ${projectTitle(i.project) ?? ""}`.toLowerCase().includes(needle)));
  const loading = kinds.length > 0 && none;
  // What is going on right now leads the stream: what waits for you first, then what is working.
  const rank = (i: Item) => (i.live === "waiting" ? 0 : i.live === "working" ? 1 : 2);
  const stream = [...shown].sort((a, b) => rank(a) - rank(b));
  const now = stream.filter((i) => i.live).length;
  // Inside this place the filter stays; a chat that lives in another place opens there.
  const to = (path: string, opens?: string): string => (samePlace(placeOf(path), place) ? artifactsHref({ kind: filter, open: opens, path }) : opens ? `${path}?open=${enc(opens)}` : path);
  // The open chat: a thing opens beside it. A channel is its own conversation and has no id to link to.
  const chatHere = state.chatId;
  const here = chatHere ? all.find((i) => i.key === `chats:${chatHere}`)?.chat : undefined;
  // A chat opens with what it worked on last, or alone; a thing beside the open chat, else with the chat that worked on it last, or alone.
  const rowHref = (i: Item): string => {
    if (i.kind === "chats" && i.href) return to(i.href, i.about);
    if (chatHere) return artifactsHref({ kind: filter, open: here ? openOf(here, i.key) : i.key });
    const chat = chatOf.get(i.key);
    return chat?.href && chat.chat ? to(chat.href, openOf(chat.chat, i.key)) : artifactsHref({ kind: filter, open: i.key, path: placeHome(place) });
  };
  // The chat's own app is the context column's apps view, and still this row.
  const current = (i: Item): boolean =>
    i.kind === "chats" ? state.chatId === i.key.slice("chats:".length) : open === i.key || (state.open === VIBE_VIEW && !!here && ownApp(here) === i.key);

  return (
    <div className="artifacts-list flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-2.5 pt-2 pb-6">
      {adding && (
        <OpenHere.Provider value={openHere}>
          <NewThingModal kind={adding} project={only} onClose={() => setAdding(null)} onMade={(key) => (justMade.add(key), navigate(artifactsHref({ kind: filter, open: key })))} />
        </OpenHere.Provider>
      )}

      {kinds.length > 1 && (
        // The tiles are the filter: one per kind, pressed again to show everything; the + on its corner makes a new one.
        <section className="group/kinds flex flex-col gap-2 px-0.5" aria-label="kinds">
          {GROUPS.filter((g) => kinds.some((k) => k.group === g.id)).map((g) => (
            <div key={g.id} role="group" aria-label={g.label} className="grid grid-cols-5 gap-1.5">
              {kinds.filter((k) => k.group === g.id).map((k) => {
                const pressed = filter === k.id;
                return (
                  <div key={k.id} className="relative flex min-w-0 flex-col gap-1 text-fg">
                    <button
                      type="button"
                      aria-pressed={pressed}
                      aria-label={`show only ${k.label.toLowerCase()}`}
                      title={pressed ? "show everything" : `show only ${k.label.toLowerCase()}`}
                      className={cn(
                        "grid h-10 cursor-pointer place-items-center rounded-xl outline-offset-2 transition-[filter,box-shadow] hover:brightness-95",
                        pressed && "shadow-[0_0_0_2px_currentColor]",
                        filter !== "all" && !pressed && "opacity-55",
                      )}
                      style={{ background: `color-mix(in srgb, ${k.hue} 20%, var(--color-surface))`, color: k.hue }}
                      onClick={() => setFilter(pressed ? "all" : k.id)}
                    >
                      <Icon name={k.icon} className="text-[20px]" />
                    </button>
                    {NEW_KINDS.has(k.id) ? (
                      // Made in a window over the columns: nothing to leave for.
                      <button
                        type="button"
                        aria-label={`new ${k.one.toLowerCase()}`}
                        title={NEW_TITLES[k.id] ?? `new ${k.one.toLowerCase()}`}
                        className="absolute -top-1 -right-1 grid size-5 cursor-pointer place-items-center rounded-full border border-line bg-surface p-0 opacity-0 transition-opacity group-hover/kinds:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
                        style={{ color: k.hue }}
                        onClick={() => setAdding(k.id as NewKind)}
                      >
                        <Icon name="add" className="text-[14px]" />
                      </button>
                    ) : (
                      <Link
                        href={newHref(k)}
                        aria-label={`new ${k.one.toLowerCase()}`}
                        title={k.newTitle ?? `new ${k.one.toLowerCase()}`}
                        className="absolute -top-1 -right-1 grid size-5 place-items-center rounded-full border border-line bg-surface no-underline opacity-0 transition-opacity group-hover/kinds:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
                        style={{ color: k.hue }}
                      >
                        <Icon name="add" className="text-[14px]" />
                      </Link>
                    )}
                    <span className={cn("-mx-1.5 truncate text-center text-[10px] leading-tight", pressed ? "font-medium text-fg" : "text-fg-2")} title={k.label}>{k.short ?? k.label}</span>
                  </div>
                );
              })}
            </div>
          ))}
        </section>
      )}

      <div className="-mb-2 flex min-h-8 items-center gap-2 px-1.5">
        <h2 className="m-0 flex-1 text-xs font-normal text-fg-2">{filter === "all" ? "Everything" : specOf(filter).label}</h2>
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
            ) : filter === "boards" && only ? (
              // A project's first board is its tasks board, made by opening it.
              <>
                No board yet. <Link href={`${at}/boards`} className="text-accent">Open the tasks board</Link> — it is created on first use.
              </>
            ) : (
              "Nothing here yet."
            )}
          </p>
        )}
        {stream.map((i, n) => {
          const k = specOf(i.kind);
          const project = projectTitle(i.project);
          // "Now" over what is going on, "Earlier" where the rest begins.
          const head = now === 0 ? undefined : n === 0 ? "Now" : n === now ? "Earlier" : undefined;
          const when = i.live || i.when ? i.when : i.updatedAt ? fmtAgo(i.updatedAt) : undefined;
          return (
            <Fragment key={i.key}>
            {head && <Eyebrow className={cn("block px-1.5 pb-1", n > 0 && "pt-3")}>{head}</Eyebrow>}
            <div className="group/row relative">
            <Link
              data-live={i.live}
              href={rowHref(i)}
              data-artifact={i.kind}
              data-key={i.key}
              aria-current={current(i) ? "true" : undefined}
              title={i.title}
              className="artifact-row flex items-center gap-2.5 rounded-lg px-1.5 py-1.5 text-fg no-underline hover:bg-surface-2 aria-[current=true]:bg-accent-soft aria-[current=true]:text-on-accent-soft"
            >
              <span className="grid size-7 flex-none place-items-center rounded-md" style={{ background: `color-mix(in srgb, ${k.hue} 16%, var(--color-surface))`, color: k.hue }} title={k.one}>
                <Icon name={k.icon} className="text-[16px]" />
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className={cn("truncate text-sm", i.broken && "text-on-bad-soft")}>{i.title}</span>
                <span className="flex min-w-0 items-center gap-1 text-2xs text-fg-2">
                  {i.live && <Dot tone={i.live === "waiting" ? "ask" : "working"} />}
                  <span className="min-w-0 truncate">
                    {k.one}
                    {i.sub ? ` · ${i.sub}` : ""}
                    {project ? ` · 📁 ${project}` : ""}
                    {i.broken && i.kind !== "runs" ? (i.kind === "routines" ? " · last run failed" : " · unreadable") : ""}
                  </span>
                  {when && (
                    <span className={cn("ml-auto flex-none pl-1 tabular-nums", i.live === "waiting" && "text-accent")} title={i.kind === "routines" ? (i.updatedAt ? `last run ${i.updatedAt}` : "never ran") : i.updatedAt}>
                      {when}
                      {i.since && <> <Elapsed since={i.since} /></>}
                    </span>
                  )}
                </span>
              </span>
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
  const head = item && k && (
    <div className="flex flex-none items-center gap-2.5 border-b border-line px-3 py-2.5">
      <span className="grid size-8 flex-none place-items-center rounded-lg" style={{ background: `color-mix(in srgb, ${k.hue} 16%, var(--color-surface))`, color: k.hue }} title={k.one}>
        <Icon name={k.icon} className="ms-sm" />
      </span>
      <h2 className="m-0 min-w-0 flex-1 truncate text-base font-semibold text-fg" title={item.title}>
        {item.title}
      </h2>
      {item.href &&
        (focusHref ? (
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
