import { useSyncExternalStore } from "react";
import type { ChatMeta } from "./types";

/**
 * What a chat is about: the one thing it belongs beside. The workpane shows
 * what was opened and nothing else — a chat alone, a thing alone — and both
 * only where they belong together, which is what this file answers:
 *
 * - the app open in the chat (`meta.vibeable`): the chat's own app pane, the
 *   context column's apps view (`VIBE_VIEW`);
 * - the board task the chat works on (`meta.task`, or an agent's task
 *   session);
 * - the run a chat was opened on, the knowledge bundle it curates;
 * - the deck a chat was started beside (the deck page keeps one chat per
 *   deck in this browser: `kw-deck-chat:<project>/<name>`);
 * - what the user put beside it: "open beside the chat" in the list, a chat
 *   started from a thing. Those pairs are remembered in this browser
 *   (`kw-about`) and win over the rest; closing the thing forgets the pair.
 *
 * The answer is the value of `?open=` (`place.tsx`): a list key
 * (`tasks:<project>:<board>:<slug>`) or a view of the context column.
 */

/** `open=vibeables`: the context column on its apps, where the chat's attached app runs. */
export const VIBE_VIEW = "vibeables";

type ChatLike = Pick<ChatMeta, "id" | "scope" | "vibeable" | "task">;
export type Pairs = Readonly<Record<string, string>>;

const KEY = "kw-about";
const DECK = "kw-deck-chat:";
const CHANGED = "kw-about-changed";

function read(): Pairs {
  const out: Record<string, string> = {};
  try {
    // The deck page's own record first: one chat per deck.
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k?.startsWith(DECK)) continue;
      const at = k.slice(DECK.length);
      const cut = at.indexOf("/");
      const id = localStorage.getItem(k);
      if (id && cut >= 0) out[id] = `presentations:${at.slice(0, cut)}:${at.slice(cut + 1)}`;
    }
    Object.assign(out, JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, string>);
  } catch {
    /* no storage: nothing is paired */
  }
  return out;
}

let cached: Pairs | null = null;
const snapshot = (): Pairs => (cached ??= read());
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

/** The pairs this browser remembers, by chat id. */
export function usePairs(): Pairs {
  return useSyncExternalStore(subscribe, snapshot);
}

function write(change: (own: Record<string, string>) => void): void {
  try {
    const own = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, string>;
    change(own);
    localStorage.setItem(KEY, JSON.stringify(own));
  } catch {
    /* not remembered */
  }
  cached = null;
  window.dispatchEvent(new Event(CHANGED));
}

/** Put a thing beside a chat for good: opening either brings the other. A thing has one chat: the one paired last. */
export function pair(chatId: string, key: string): void {
  // A deck's older record of its one chat (the deck page wrote it) gives way to the pair.
  const [kind, project, name] = key.split(":");
  if (kind === "presentations" && name) {
    try {
      localStorage.removeItem(`${DECK}${project}/${name}`);
    } catch {
      /* no storage */
    }
  }
  write((own) => {
    for (const [id, k] of Object.entries(own)) if (k === key) delete own[id];
    own[chatId] = key;
  });
}

/** Forget what the user put beside a chat (what the chat itself records — its app, its task — stays). */
export function unpair(chatId: string): void {
  if (!(chatId in snapshot())) return;
  write((own) => {
    delete own[chatId];
  });
}

/** The chat this browser keeps beside a thing (the pair, or a deck's own chat), by the thing's list key. */
export function chatBeside(key: string): string | undefined {
  return Object.entries(snapshot()).find(([, k]) => k === key)?.[0];
}

/** What shows beside a chat when it is opened: the `?open=` value, or nothing — the chat alone. */
export function aboutOf(c: ChatLike, pairs: Pairs): string | undefined {
  if (pairs[c.id]) return pairs[c.id];
  if (c.vibeable) return VIBE_VIEW;
  const task = c.task ?? (c.scope.kind === "agent" ? c.scope.task : undefined);
  if (task) {
    const seg = task.split("/").filter(Boolean);
    if (seg.length === 3) return `tasks:${seg[0]}:${seg[1]}:${seg[2]}`;
    if (seg.length === 2) return `tasks::${seg[0]}:${seg[1]}`;
  }
  if (c.scope.kind === "run") return `runs:${c.scope.runId}`;
  if (c.scope.kind === "knowledge" && c.scope.bundle) return `knowledge:${c.scope.bundle}`;
  return undefined;
}

/** The list key of the thing a chat is about (its attached app is a view of the context column, but a row of the list). */
export function thingOf(c: ChatLike, pairs: Pairs): string | undefined {
  const about = aboutOf(c, pairs);
  return about === VIBE_VIEW ? `vibeables:${c.vibeable}` : about;
}
