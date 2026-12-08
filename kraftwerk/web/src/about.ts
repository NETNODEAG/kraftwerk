import { useSyncExternalStore } from "react";
import { api } from "./api";
import type { ChatMeta } from "./types";

/**
 * What a chat works on: the things linked to it, each of which can show
 * beside it. The workpane shows what was opened — a chat, a thing, or both —
 * and this file answers which things are a chat's:
 *
 * - the app open in the chat (`meta.vibeable`): the chat's own app pane, the
 *   context column's apps view (`VIBE_VIEW`);
 * - the board task the chat works on (`meta.task`, or an agent's task
 *   session), the run a chat was opened on, the knowledge bundle it curates;
 * - the things linked on the chat itself (`meta.things`, kept by the
 *   server): what the agent made or changed in a turn, what a chat was
 *   started from, and what the user pinned beside it. The one worked on
 *   last is last.
 *
 * A chat opened by itself brings the last of them along (`aboutOf`), unless
 * the user closed what was beside it: that is remembered in this browser
 * (`kw-beside-closed`) until something is opened beside the chat again. The
 * link itself stays — closing is not unlinking (`unlink`).
 *
 * A thing is named by its list key (`tasks:<project>:<board>:<slug>`); the
 * value of `?open=` (`place.tsx`) is that key, or a view of the context
 * column for the chat's own app.
 */

/** `open=vibeables`: the context column on its apps, where the chat's attached app runs. */
export const VIBE_VIEW = "vibeables";

export type ChatLike = Pick<ChatMeta, "id" | "scope" | "vibeable" | "task" | "things">;

/** The list key of the app attached to a chat, if it has one. */
export const ownApp = (c: Pick<ChatMeta, "vibeable">): string | undefined => (c.vibeable ? `vibeables:${c.vibeable}` : undefined);

/** What the chat names itself: its task, its run, its bundle. These cannot be unlinked. */
function given(c: ChatLike): string[] {
  const out: string[] = [];
  const task = c.task ?? (c.scope.kind === "agent" ? c.scope.task : undefined);
  if (task) {
    const seg = task.split("/").filter(Boolean);
    if (seg.length === 3) out.push(`tasks:${seg[0]}:${seg[1]}:${seg[2]}`);
    if (seg.length === 2) out.push(`tasks::${seg[0]}:${seg[1]}`);
  }
  if (c.scope.kind === "run") out.push(`runs:${c.scope.runId}`);
  if (c.scope.kind === "knowledge" && c.scope.bundle) out.push(`knowledge:${c.scope.bundle}`);
  return out;
}

/** Every thing linked to a chat, by list key: what it names itself, its app, then what was linked, the latest last. */
export function thingsOf(c: ChatLike): string[] {
  const app = ownApp(c);
  return [...new Set([...given(c), ...(app ? [app] : []), ...(c.things ?? [])])];
}

/** Whether a link is the chat's own (its app, task, run or bundle) and so cannot be taken off. */
export const isGiven = (c: ChatLike, key: string): boolean => key === ownApp(c) || given(c).includes(key);

/** The `?open=` value that shows a thing beside this chat: its own app is the context column's apps view. */
export const openOf = (c: Pick<ChatMeta, "vibeable">, key: string): string => (key === ownApp(c) ? VIBE_VIEW : key);

/** What shows beside a chat when it is opened by itself: the thing worked on last (as `?open=`), or nothing. */
export function aboutOf(c: ChatLike): string | undefined {
  if (closed().has(c.id)) return undefined;
  const last = thingsOf(c).at(-1);
  return last ? openOf(c, last) : undefined;
}

/** Link a thing to a chat for good (`chats.link`): it is one of the chat's things on every device. */
export async function link(chatId: string, key: string): Promise<void> {
  reopen(chatId);
  await api.request("chats.link", { id: chatId, body: { thing: key } }).catch(() => null);
}

/** Take a thing off a chat (`chats.unlink`). */
export async function unlink(chatId: string, key: string): Promise<void> {
  await api.request("chats.unlink", { id: chatId, thing: key }).catch(() => null);
}

/** The agent made or changed things in a chat that is on screen (`touched` in the chat's events): the workpane shows the last of them. */
export const TOUCHED_EVENT = "kw-chat-touched";
export interface Touched {
  chatId: string;
  things: string[];
}
export const announceTouched = (detail: Touched): void => void window.dispatchEvent(new CustomEvent<Touched>(TOUCHED_EVENT, { detail }));

/* ---------- closed beside a chat: per browser ---------- */

const CLOSED = "kw-beside-closed";
const CHANGED = "kw-about-changed";
let cached: ReadonlySet<string> | null = null;

function closed(): ReadonlySet<string> {
  if (cached) return cached;
  try {
    cached = new Set(JSON.parse(localStorage.getItem(CLOSED) ?? "[]") as string[]);
  } catch {
    cached = new Set();
  }
  return cached;
}

function writeClosed(ids: string[]): void {
  try {
    // The chats closed longest ago are forgotten first.
    localStorage.setItem(CLOSED, JSON.stringify(ids.slice(-200)));
  } catch {
    /* not remembered */
  }
  cached = null;
  window.dispatchEvent(new Event(CHANGED));
}

/** The user closed what was beside a chat: the chat opens alone from now on. */
export function closeBeside(chatId: string): void {
  if (!closed().has(chatId)) writeClosed([...closed(), chatId]);
}

/** Something was opened beside a chat again: it brings its thing along as before. */
export function reopen(chatId: string): void {
  if (closed().has(chatId)) writeClosed([...closed()].filter((id) => id !== chatId));
}

const subscribe = (fn: () => void): (() => void) => {
  const on = () => {
    cached = null;
    fn();
  };
  window.addEventListener(CHANGED, on);
  window.addEventListener("storage", on);
  return () => {
    window.removeEventListener(CHANGED, on);
    window.removeEventListener("storage", on);
  };
};

/** The chats whose side the user closed in this browser; re-renders when that changes. */
export function useClosed(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, closed);
}

/* ---------- pairs remembered per browser before the server kept the links ---------- */

const PAIRS = "kw-about";
const DECK = "kw-deck-chat:";

/**
 * Before 0.112 a thing put beside a chat was remembered in this browser
 * only (`kw-about`, and the deck page's `kw-deck-chat:<project>/<name>`).
 * Hand those to the server once and forget them here; a pair whose chat is
 * gone is dropped by the server's 404.
 */
export async function migratePairs(): Promise<void> {
  const pairs: Array<[string, string]> = [];
  const keys: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k?.startsWith(DECK)) continue;
      const at = k.slice(DECK.length);
      const cut = at.indexOf("/");
      const id = localStorage.getItem(k);
      if (id && cut >= 0) pairs.push([id, `presentations:${at.slice(0, cut)}:${at.slice(cut + 1)}`]);
      keys.push(k);
    }
    pairs.push(...Object.entries(JSON.parse(localStorage.getItem(PAIRS) ?? "{}") as Record<string, string>));
    if (localStorage.getItem(PAIRS) !== null) keys.push(PAIRS);
  } catch {
    return;
  }
  if (!keys.length) return;
  // Kept for the next visit while the server cannot be reached.
  for (const [id, key] of pairs) if (!(await api.request("chats.link", { id, body: { thing: key } }).catch(() => null))) return;
  try {
    for (const k of keys) localStorage.removeItem(k);
  } catch {
    /* tried */
  }
}
