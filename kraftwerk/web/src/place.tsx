import { createContext, useContext } from "react";
import { useHashPath } from "./shared";

/**
 * A place is where you work: the workspace itself, a project, an agent or a
 * channel. The columns read everything about it from one location (the hash,
 * or the remembered one while a modal or a page is over the columns): the
 * place, the chat open in it (the path), the kind its list is filtered to
 * (`?kind=`) and what else is open (`?open=`): a thing of the list by its key
 * (`presentations:<project>:<name>`), or a view of the place's own context
 * column by its name (`files`, `overview`, a tab — no colon). The workpane
 * shows what is open and nothing else: the chat alone, the thing alone, or
 * both (`besideOf`, `about.ts`).
 */
export type Place = { kind: "workspace" } | { kind: "project" | "agent" | "channel"; slug: string };

const enc = encodeURIComponent;

export function placeOf(path: string): Place {
  const seg = path.split("?")[0].split("/").filter(Boolean);
  const slug = seg[1] ? decodeURIComponent(seg[1]) : "";
  if (seg[0] === "projects" && slug && slug !== "new") return { kind: "project", slug };
  if (seg[0] === "channels" && slug && slug !== "new") return { kind: "channel", slug };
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
  if (place.kind === "channel") return placeHome(place);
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
  /** A conversation is open: a chat, or a channel (which is its conversation). */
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
  /** The location as it is. */
  location: string;
  /** A link that changes the filter, the pick or the view and keeps the path; `path` moves the chat (or the place) too. A link without `view` leaves the place's views for the workpane. */
  href: (o: { kind?: string; open?: string; path?: string; view?: string }) => string;
}

export function parsePlace(location: string): PlaceState {
  const [path, qs] = location.split("?");
  const q = new URLSearchParams(qs ?? "");
  const href: PlaceState["href"] = ({ kind, open, path: to, view }) => {
    const out = new URLSearchParams();
    if (kind && kind !== "all") out.set("kind", kind);
    if (open) out.set("open", open);
    if (view) out.set("view", view);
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
    talking: chatId !== undefined || place.kind === "channel",
    // The chat column has a screen of its own that was asked for: a composer ("+" in a place, the rail's Chats row)
    // or a landing (#/agents, #/channels, a form). Only the place's own address (and #/today, an older name for Home) is the place with nothing open.
    composing: chatId === undefined && place.kind !== "channel" && !["/", "", "/today", placeHome(place)].includes(path),
    kind: q.get("kind") ?? undefined,
    open: viewAsOpen ? undefined : opened,
    view: q.get("view") ?? (viewAsOpen ? opened : undefined),
    app: q.get("app") ?? undefined,
    location,
    href,
  };
}

/** Where the columns are, kept for the tab (sessionStorage): they wait there while a page is over them. */
export const COLUMNS_KEY = "kw-chat-path";

/** The chat open in the columns, also while a page (a thing's focus page) is over them. */
export function columnsChat(): string | undefined {
  try {
    return chatOfPath(sessionStorage.getItem(COLUMNS_KEY) ?? "");
  } catch {
    return undefined;
  }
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

/** An `open` without a colon names what a chat brought into the context column (its app, its browser); with one, a thing of the list. */
export const isContextView = (open?: string): boolean => !!open && !open.includes(":");

/**
 * The place's own view that is up — its info or its files — or none: the workpane shows. They take the whole
 * workpane, no chat beside them (Lukas, 2026-12-06). Asked for with `view=`; a place with nothing open is on its info.
 */
export function placeViewOf(s: PlaceState): typeof OVERVIEW_KEY | typeof FILES_KEY | undefined {
  if (s.view) return s.view === FILES_KEY ? FILES_KEY : OVERVIEW_KEY;
  if (s.open || s.app || s.talking || s.composing || s.kind === "places" || s.kind === "events") return undefined;
  return OVERVIEW_KEY;
}

/**
 * What shows besides the chat column: a thing of the list, the context column (the place's view, or what the chat
 * brought), or nothing. A chat or a composer is alone until something is opened with it; the places' map and the
 * events' calendar are the thing while the list is filtered to them.
 */
export function besideOf(s: PlaceState): "thing" | "context" | "none" {
  if (placeViewOf(s) || (s.app && !s.open)) return "context";
  if (s.open) return isContextView(s.open) ? "context" : "thing";
  if (s.talking || s.composing) return "none";
  return "thing";
}

/** Whether the chat column shows: a conversation, or a composer that was asked for — never beside the place's info or files. */
export const chatShows = (s: PlaceState): boolean => (s.talking || s.composing) && !placeViewOf(s) && !(s.app && !s.open);

/** Where the composer of a place is while a thing stays open beside it. */
export function placeCompose(place: Place): string {
  return place.kind === "workspace" ? "/agents/chats/new" : placeNewChat(place);
}
