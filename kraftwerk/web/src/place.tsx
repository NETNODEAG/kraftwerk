import { createContext, useContext } from "react";
import { useHashPath } from "./shared";
import { keptInTab } from "./storage";

/**
 * A place is where you work: the workspace itself, a project or an agent.
 * The columns read everything about it from one location (the hash,
 * or the remembered one while a modal or a page is over the columns): the
 * place, the chat open in it (the path), the kind its list is filtered to
 * (`?kind=`) and what else is open (`?open=`): a thing of the list by its key
 * (`presentations:<project>:<name>`), or a view of the place's own context
 * column by its name (`files`, `overview`, a tab — no colon). The workpane
 * shows what is open and nothing else, one thing in front at a time — the
 * chat or the thing, as tabs — or both side by side (`paneOf`, `about.ts`).
 */
export type Place = { kind: "workspace" } | { kind: "project" | "agent"; slug: string };

const enc = encodeURIComponent;

export function placeOf(path: string): Place {
  const seg = path.split("?")[0].split("/").filter(Boolean);
  const slug = seg[1] ? decodeURIComponent(seg[1]) : "";
  if (seg[0] === "projects" && slug && slug !== "new") return { kind: "project", slug };
  if ((seg[0] === "agents" || seg[0] === "team") && slug && slug !== "new" && slug !== "chats") return { kind: "agent", slug };
  return { kind: "workspace" };
}

/** The place's own route: its overview with nothing picked and no chat open. */
export function placeHome(place: Place): string {
  if (place.kind === "workspace") return "/";
  return `/${place.kind}s/${enc(place.slug)}`;
}

/** Where a new chat in the place starts: its composer. */
export function placeNewChat(place: Place): string {
  if (place.kind === "workspace") return "/agents/chats";
  return `${placeHome(place)}/chat/new`;
}

export const samePlace = (a: Place, b: Place): boolean => a.kind === b.kind && ("slug" in a ? a.slug : "") === ("slug" in b ? b.slug : "");

/** The chat a path shows, if any ("new" is the composer, not a chat). */
export function chatOfPath(path: string): string | undefined {
  const seg = path.split("?")[0].split("/").filter(Boolean);
  const id = seg[0] === "agents" && seg[1] === "chats" ? seg[2] : (seg[0] === "projects" || seg[0] === "agents" || seg[0] === "team") && seg[2] === "chat" ? seg[3] : undefined;
  return id && id !== "new" ? id : undefined;
}

export interface PlaceState {
  place: Place;
  /** The path without its query: the place and the chat open in it. */
  path: string;
  chatId?: string;
  /** A conversation is open: a chat. */
  talking: boolean;
  /** The composer was asked for (`…/chat/new`, `/agents/chats/new`): it shows whatever else is open. */
  composing: boolean;
  /** The list's filter, as the hash has it (the list decides which kinds it knows). */
  kind?: string;
  /** What is open besides the chat: a thing's key, or what the chat brought into the context column (its app, its browser). */
  open?: string;
  /** The place's info or its files, asked for from the title row: shown in place of the workpane, which keeps what is open in it. */
  view?: string;
  /** A project's app opened by itself (`?app=<vibeable>`). */
  app?: string;
  /** The chat is in front while a thing stays open behind it (`front=chat`): the workpane's tabs (workpane-tabs.tsx). Side by side it means nothing. */
  front?: "chat";
  /** The location as it is. */
  location: string;
  /** A link that changes the filter, the pick or the view and keeps the path; `path` moves the chat (or the place) too. A link without `view` leaves the place's views for the workpane. */
  href: (o: { kind?: string; open?: string; path?: string; view?: string; front?: boolean }) => string;
}

export function parsePlace(location: string): PlaceState {
  const [path, qs] = location.split("?");
  const q = new URLSearchParams(qs ?? "");
  const href: PlaceState["href"] = ({ kind, open, path: to, view, front }) => {
    const out = new URLSearchParams();
    if (kind && kind !== "all") out.set("kind", kind);
    if (open) out.set("open", open);
    if (view) out.set("view", view);
    if (front && open) out.set("front", "chat");
    const str = out.toString();
    return str ? `${to ?? path}?${str}` : (to ?? path);
  };
  const place = placeOf(path);
  const chatId = chatOfPath(path);
  const opened = q.get("open") ?? undefined;
  // `open=files` / `open=overview` is how a view was named before it had its own parameter.
  const viewAsOpen = opened === FILES_KEY || opened === OVERVIEW_KEY;
  return {
    place,
    path: path || "/",
    chatId,
    talking: chatId !== undefined,
    // The chat column has a screen of its own that was asked for: a composer ("+" in a place, the rail's Chats row)
    // or a landing (#/agents, a form). Only the place's own address (and #/today, an older name for Home) is the place with nothing open.
    composing: chatId === undefined && !["/", "", "/today", placeHome(place)].includes(path),
    kind: q.get("kind") ?? undefined,
    open: viewAsOpen ? undefined : opened,
    view: q.get("view") ?? (viewAsOpen ? opened : undefined),
    app: q.get("app") ?? undefined,
    front: q.get("front") === "chat" ? "chat" : undefined,
    location,
    href,
  };
}

/** Where the columns are, kept for the tab (sessionStorage): they wait there while a page is over them. */
export const COLUMNS_KEY = "kw-chat-path";

/** The chat open in the columns, also while a page (a thing's focus page) is over them. */
export function columnsChat(): string | undefined {
  return chatOfPath(keptInTab.get(COLUMNS_KEY) ?? "");
}

/** The location the columns show: the shell provides it, so a modal's or a page's route over the columns does not move them. */
export const PlaceLocation = createContext<string | null>(null);

export function usePlace(): PlaceState {
  const provided = useContext(PlaceLocation);
  const hash = useHashPath();
  return parsePlace(provided ?? hash);
}

/** `view=files`: the place's files. */
export const FILES_KEY = "files";
/** `view=overview`: the place's info; a place with nothing open is on it anyway. */
export const OVERVIEW_KEY = "overview";

/** `view=projects` on Home: every project, in the main content (rail.tsx). */
export const PROJECTS_KEY = "projects";
/** `view=agents` on Home: every agent, in the main content (rail.tsx). */
export const AGENTS_KEY = "agents";
/** `view=workflows` on Home: every workflow, in the main content (rail.tsx). */
export const WORKFLOWS_KEY = "workflows";
/** `view=routines` on Home: every routine, in the main content (rail.tsx). */
export const ROUTINES_KEY = "routines";
/** `view=artifacts` on Home: what was made — slides, apps, boards, knowledge — in the main content (artifacts-view.tsx). */
export const ARTIFACTS_KEY = "artifacts";
/** `view=activity` on Home: everything that happened, and how much there is of each (dashboard.tsx). */
export const ACTIVITY_KEY = "activity";
/** The kinds the workpane has a tab for beside Files (workpane-tabs.tsx): the list filtered to one shows its view — the contacts, the places' map, the events' calendar. */
export const ENTITY_KINDS = ["contacts", "places", "events"] as const;
export const isEntityKind = (kind?: string): kind is (typeof ENTITY_KINDS)[number] => (ENTITY_KINDS as readonly string[]).includes(kind ?? "");

/** The workspace's pages the sidebar's buttons open: not views of one place's work. */
export const isPageView = (view?: string): boolean => view === PROJECTS_KEY || view === AGENTS_KEY || view === WORKFLOWS_KEY || view === ROUTINES_KEY || view === ARTIFACTS_KEY || view === ACTIVITY_KEY;

/** An `open` without a colon names what a chat brought into the context column (its app, its browser); with one, a thing of the list. */
export const isContextView = (open?: string): boolean => !!open && !open.includes(":");

/**
 * The place's own view that is up — its info or its files — or none: the workpane shows. They take the whole
 * workpane, no chat beside them (Lukas, 2026-12-06). Asked for with `view=`; a place with nothing open is on its info.
 */
export function placeViewOf(s: PlaceState): typeof OVERVIEW_KEY | typeof FILES_KEY | typeof PROJECTS_KEY | typeof AGENTS_KEY | typeof WORKFLOWS_KEY | typeof ROUTINES_KEY | typeof ARTIFACTS_KEY | typeof ACTIVITY_KEY | undefined {
  // The projects, the agents, the workflows, the routines and the artifacts are views of the workspace's own place: the sidebar's buttons ask for them.
  if (s.place.kind === "workspace" && (s.view === PROJECTS_KEY || s.view === AGENTS_KEY || s.view === WORKFLOWS_KEY || s.view === ROUTINES_KEY || s.view === ARTIFACTS_KEY || s.view === ACTIVITY_KEY)) return s.view;
  if (s.view) return s.view === FILES_KEY ? FILES_KEY : OVERVIEW_KEY;
  if (s.open || s.app || s.talking || s.composing || isEntityKind(s.kind)) return undefined;
  return OVERVIEW_KEY;
}

/**
 * What shows besides the chat column: a thing of the list, the context column (the place's view, or what the chat
 * brought), or nothing. A chat or a composer is alone until something is opened with it; the contacts, the places'
 * map and the events' calendar are the thing while the list is filtered to them.
 */
export function besideOf(s: PlaceState): "thing" | "context" | "none" {
  if (placeViewOf(s) || (s.app && !s.open)) return "context";
  if (s.open) return isContextView(s.open) ? "context" : "thing";
  if (s.talking || s.composing) return "none";
  return "thing";
}

/** Whether the chat column shows: a conversation, or a composer that was asked for — never beside the place's info or files. */
export const chatShows = (s: PlaceState): boolean => (s.talking || s.composing) && !placeViewOf(s) && !(s.app && !s.open);

/**
 * What the workpane shows of the chat and what is open with it: one of them in front, as tabs (the thing, unless
 * the location says the chat: `front=chat`), or both side by side where the browser is set to that (`useSplit` in
 * workpane-tabs.tsx). A view of the place, or a thing with no chat, is the thing alone.
 */
export function paneOf(s: PlaceState, split: boolean): "chat" | "thing" | "both" {
  if (!chatShows(s)) return "thing";
  if (besideOf(s) === "none") return "chat";
  return split ? "both" : s.front === "chat" ? "chat" : "thing";
}

/** Where the composer of a place is while a thing stays open beside it. */
export function placeCompose(place: Place): string {
  return place.kind === "workspace" ? "/agents/chats/new" : placeNewChat(place);
}
