import { listChatMetas, readMeta } from "../core/chat/store.js";
import { remoteCaller, type Trust } from "./trust.js";

/**
 * A private routine's run (ChatMeta.private, core/routines.ts) stays on this
 * machine and its network. For a caller from afar (trust.ts remoteCaller: a
 * member session, a paired device over the relay) it is not there — on any
 * path, not only the chat's own routes: what waits or failed in it, that an
 * agent works in it, its events on the socket, the routine's pointer to it,
 * the diagnosis of its failure, the push to a phone. Everything that answers
 * with something of a chat asks here whether the caller may know of it.
 *
 * All of these read the current workspace's chats: call them inside its
 * context (a route's handler is; the daemon's own loops use `ws.run`).
 */

/** The chats that are private routines' runs. */
export async function privateChats(): Promise<Set<string>> {
  return new Set((await listChatMetas()).filter((c) => c.private).map((c) => c.id));
}

/** Whether chat `id` is not there for this caller. */
export async function hiddenChat(trust: Trust, id: string): Promise<boolean> {
  if (!remoteCaller(trust)) return false;
  return (await readMeta(id).catch(() => null))?.private === true;
}

/** The chats this caller is not told about: none on this machine and its network. */
export async function hiddenChats(trust: Trust): Promise<Set<string>> {
  return remoteCaller(trust) ? privateChats() : new Set();
}

/** The chat a link leads to: it ends in `/chat/<id>` (plus a focus). */
export const chatInHref = (href: string): string | undefined => /\/chat\/([^/?#]+)/.exec(href)?.[1];

/** `items` without those of a hidden chat; `chatOf` names the chat an item belongs to. Items of no chat stay. */
export const notOf = <T>(hidden: ReadonlySet<string>, items: T[], chatOf: (item: T) => string | undefined): T[] =>
  hidden.size ? items.filter((item) => !hidden.has(chatOf(item) ?? "")) : items;

/**
 * A private routine as a caller from afar gets it listed: the routine is the workspace's (it travels with its
 * git), its last run is not — neither the chat nor that it waits there.
 */
export function withoutRuns<T extends { private?: boolean; lastChatId?: string; awaitingApproval?: boolean }>(trust: Trust, routines: T[]): T[] {
  if (!remoteCaller(trust)) return routines;
  return routines.map((r) => {
    if (!r.private) return r;
    const { lastChatId: _chat, awaitingApproval: _waits, ...rest } = r;
    return rest as T;
  });
}
