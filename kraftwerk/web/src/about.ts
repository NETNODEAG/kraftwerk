import { api } from "./api";
import type { ChatMeta } from "./types";
import { kept } from "./storage";

/**
 * What a chat works on: the things linked to it. The chat is alone in the
 * workpane; its things are behind the button in its head (in-context.tsx),
 * and each opens on its own page with the chat beside it. This file answers
 * which things are a chat's:
 *
 * - the app attached to the chat (`meta.vibeable`);
 * - the board task the chat works on (`meta.task`, or an agent's task
 *   session), the run a chat was opened on, the knowledge bundle it curates;
 * - the things linked on the chat itself (`meta.things`, kept by the
 *   server): what the agent made or changed in a turn, what a chat was
 *   started from, and what the user linked to it. The one worked on
 *   last is last.
 *
 * A thing is named by its list key (`tasks:<project>:<board>:<slug>`).
 */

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

/** Link a thing to a chat for good (`chats.link`): it is one of the chat's things on every device. */
export async function link(chatId: string, key: string): Promise<void> {
  await api.request("chats.link", { id: chatId, body: { thing: key } }).catch(() => null);
}

/** Take a thing off a chat (`chats.unlink`). */
export async function unlink(chatId: string, key: string): Promise<void> {
  await api.request("chats.unlink", { id: chatId, thing: key }).catch(() => null);
}

/** The agent made or changed things in a chat that is on screen (`touched` in the chat's events): it is marked on the chat's things (in-context.tsx). */
export const TOUCHED_EVENT = "kw-chat-touched";
export interface Touched {
  chatId: string;
  things: string[];
}
export const announceTouched = (detail: Touched): void => void window.dispatchEvent(new CustomEvent<Touched>(TOUCHED_EVENT, { detail }));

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
    for (const k of kept.keys()) {
      if (!k.startsWith(DECK)) continue;
      const at = k.slice(DECK.length);
      const cut = at.indexOf("/");
      const id = kept.get(k);
      if (id && cut >= 0) pairs.push([id, `presentations:${at.slice(0, cut)}:${at.slice(cut + 1)}`]);
      keys.push(k);
    }
    pairs.push(...Object.entries(kept.json(PAIRS, {}) as Record<string, string>));
    if (kept.get(PAIRS) !== null) keys.push(PAIRS);
  } catch {
    return;
  }
  if (!keys.length) return;
  // Kept for the next visit while the server cannot be reached.
  for (const [id, key] of pairs) if (!(await api.request("chats.link", { id, body: { thing: key } }).catch(() => null))) return;
  try {
    for (const k of keys) kept.set(k, null);
  } catch {
    /* tried */
  }
}
