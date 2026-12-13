import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { getOutputDir } from "./context.js";
import { perWorkspace } from "./workspace.js";
import { changed } from "./changes.js";
import type { ChatMeta } from "./chat/types.js";
import { replaceFile } from "./replace-file.js";

/**
 * Attention items: things that happened while nobody was looking and that
 * the user should see — a session waiting for a permission answer, a routine
 * that finished or failed, a workflow run that ended, a cloud-board task
 * someone handed to the person this machine belongs to (server/cloud-events.ts). The inspector shows
 * them behind the bell in the top bar (count, list, browser notification);
 * this module is the one writer. Items are run-state, not config, so they
 * live in <output>/notifications.json (capped, newest first).
 *
 * Approval items carry a `key` so the same request is never listed twice
 * and disappears again the moment someone answers (dismissKey).
 */

export type NotificationKind = "approval" | "routine_done" | "routine_failed" | "run_done" | "run_failed" | "task_woken" | "task_wake_failed" | "task_assigned";

/**
 * What a "diagnose" on a failure item should look at: a workflow run (chat
 * in the run folder) or a routine (its agent, and the session that failed
 * when there was one). The prompt is built when the chat starts, from the
 * current state of the run/session.
 */
export type DiagnoseRef =
  | { kind: "run"; runId: string }
  | { kind: "routine"; agent: string; routine: string; chatId?: string };

export interface Notification {
  id: string;
  kind: NotificationKind;
  /** One line: who/what — "⏰ Morning digest needs approval". */
  title: string;
  /** Optional detail: the tool title, the summary's first lines, the error. */
  body?: string;
  /** Inspector route without the leading "#" — "/agents/<slug>/chat/<id>". */
  href: string;
  at: string;
  readAt?: string;
  /** Dedupe/dismiss handle for items that represent a live state. */
  key?: string;
  /** Present on failure items that a chat can investigate ("diagnose" in the bell). */
  diagnose?: DiagnoseRef;
}

export interface NotificationsView {
  items: Notification[];
  unread: number;
}

const MAX_ITEMS = 200;
const BODY_MAX = 280;

/** The in-memory copy, the one read that fills it, and the write queue — one per workspace. */
const store = perWorkspace(() => ({ cache: null as Notification[] | null, reading: null as Promise<void> | null, writeChain: Promise.resolve() }));

const file = (): string => path.join(getOutputDir(), "notifications.json");

/**
 * The list as it is now. It is read from disk once, by whoever asks first, and everyone who asks meanwhile
 * waits for that same read: each used to read a list of its own, and of several notifications arriving in
 * the same moment after a start only the last to write was kept. What changes the list takes it from here and
 * writes it back (`persist`) without an `await` between — the list a caller got before waiting may be old.
 */
async function load(): Promise<Notification[]> {
  const st = store();
  if (!st.cache) {
    st.reading ??= fs
      .readFile(file(), "utf8")
      .then((raw): unknown => JSON.parse(raw))
      .catch(() => [])
      .then((parsed) => {
        st.cache ??= Array.isArray(parsed) ? (parsed as Notification[]) : [];
      });
    await st.reading;
  }
  return st.cache!;
}

/** The list this instant, for a change to it: only after `await load()`, and with no `await` before `persist`. */
const current = (): Notification[] => store().cache!;

function persist(items: Notification[]): void {
  const st = store();
  const target = file();
  st.cache = items;
  changed();
  st.writeChain = st.writeChain
    // Replaced whole: a reader (the UI, a test) never sees a half-written file.
    .then(() => replaceFile(target, JSON.stringify(items, null, 2)))
    .catch(() => {});
}

/** Trim a summary/error to a short body; first paragraph, no markdown noise. */
export function clipBody(text: string | undefined): string | undefined {
  const t = (text ?? "").replace(/\r/g, "").trim();
  if (!t) return undefined;
  const para = t.split(/\n{2,}/)[0].replace(/\s+/g, " ").replace(/^#+\s*/, "").trim();
  return para.length > BODY_MAX ? para.slice(0, BODY_MAX - 1).trimEnd() + "…" : para;
}

/** Inspector route for a chat — mirrors chatHref in the UI. */
export function chatHref(meta: ChatMeta): string {
  if (meta.scope.kind === "channel") return `/channels/${meta.scope.slug}`;
  if (meta.scope.kind === "project") return `/projects/${meta.scope.slug}/chat/${meta.id}`;
  return meta.scope.kind === "agent" ? `/agents/${meta.scope.slug}/chat/${meta.id}` : `/agents/chats/${meta.id}`;
}

export async function pushNotification(input: {
  kind: NotificationKind;
  title: string;
  body?: string;
  href: string;
  key?: string;
  diagnose?: DiagnoseRef;
}): Promise<Notification> {
  await load();
  const items = current();
  const item: Notification = {
    id: randomUUID(),
    kind: input.kind,
    title: input.title,
    ...(input.body ? { body: clipBody(input.body) } : {}),
    href: input.href,
    at: new Date().toISOString(),
    ...(input.key ? { key: input.key } : {}),
    ...(input.diagnose ? { diagnose: input.diagnose } : {}),
  };
  // Same live state again (e.g. the request re-emitted): replace, don't stack.
  const rest = input.key ? items.filter((n) => n.key !== input.key) : items;
  persist([item, ...rest].slice(0, MAX_ITEMS));
  return item;
}

/** Drop the item(s) for a live state that no longer exists (a permission got answered). */
export async function dismissKey(key: string): Promise<void> {
  await load();
  const items = current();
  const next = items.filter((n) => n.key !== key);
  if (next.length !== items.length) persist(next);
}

export async function getNotification(id: string): Promise<Notification | null> {
  return (await load()).find((n) => n.id === id) ?? null;
}

export async function listNotifications(): Promise<NotificationsView> {
  const items = await load();
  return { items, unread: items.filter((n) => !n.readAt).length };
}

/** Mark the given ids (or everything) read. */
export async function markNotificationsRead(ids: string[] | "all"): Promise<NotificationsView> {
  await load();
  const items = current();
  const now = new Date().toISOString();
  const pick = ids === "all" ? null : new Set(ids);
  persist(items.map((n) => (!n.readAt && (!pick || pick.has(n.id)) ? { ...n, readAt: now } : n)));
  return listNotifications();
}

export async function clearNotifications(): Promise<void> {
  await load();
  persist([]);
}

