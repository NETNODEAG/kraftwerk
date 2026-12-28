import { promises as fs } from "node:fs";
import path from "node:path";
import { changed } from "../changes.js";
import { readAccountFile } from "../cloud.js";
import { getOutputDir } from "../context.js";
import { replaceFile } from "../replace-file.js";
import { perWorkspace } from "../workspace.js";
import { chatsDir } from "./store.js";
import type { ChatMeta, ChatPerson } from "./types.js";

/**
 * What a person marked on the chats: read up to when, and pinned. It is theirs, not the chat's — two people of
 * one workspace each have their own — and the same on every device they open the workspace with: the browser
 * on this machine, a paired phone, a remote member's session. Run-state, not config: it lives in
 * <output>/chat-marks.json and is not in the workspace's git.
 *
 * Nothing is unread for a person who never opened a chat since this exists: their marks begin with the first
 * one (`since`), so the past does not come up as news.
 */

interface PersonMarks {
  /** When the person's marks began: a chat that changed before is read. */
  since: string;
  /** By chat: read up to when. */
  seen: Record<string, string>;
  /** By chat: pinned when. */
  pinned: Record<string, string>;
}

/** By person (`keyOf`). */
type Marks = Record<string, PersonMarks>;

/** What a list says about a chat for the person who asks. */
export interface ChatMarks {
  /** Something happened in it since they last looked. Only a chat they started or opened: another person's, or a routine's run, is no news of theirs. */
  unread: boolean;
  pinnedAt?: string;
}

const store = perWorkspace(() => ({ cache: null as Marks | null, reading: null as Promise<void> | null, writeChain: Promise.resolve() }));
const file = (): string => path.join(getOutputDir(), "chat-marks.json");

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const times = (v: unknown): Record<string, string> => (isObject(v) ? Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === "string")) : {});

/** Read once per workspace, by whoever asks first; a file that cannot be read is as good as none. */
async function load(): Promise<void> {
  const st = store();
  if (st.cache) return;
  st.reading ??= fs
    .readFile(file(), "utf8")
    .then((raw): unknown => JSON.parse(raw))
    .catch(() => ({}))
    .then((parsed) => {
      const of = (m: Record<string, unknown>): PersonMarks => ({ since: typeof m.since === "string" ? m.since : new Date().toISOString(), seen: times(m.seen), pinned: times(m.pinned) });
      st.cache ??= isObject(parsed) ? Object.fromEntries(Object.entries(parsed).flatMap(([k, m]) => (isObject(m) ? [[k, of(m)]] : []))) : {};
    });
  await st.reading;
}

/**
 * Who the marks belong to: the account's email where the person has one. This machine's person without one is
 * the account that claimed the machine, so that the machine's browser and that account coming in from afar are
 * one person; else the handle.
 */
async function keyOf(person: ChatPerson): Promise<string> {
  const email = person.email ?? (await readAccountFile().catch(() => null))?.email;
  return email ? `email:${email.toLowerCase()}` : `handle:${person.handle}`;
}

/** The person's marks as they are now; those made under the handle before there was an account count until the first new one. */
const marksOf = (all: Marks, key: string, person: ChatPerson): PersonMarks | undefined => all[key] ?? all[`handle:${person.handle}`];

/** Whether the chat is the person's to follow: they started it, themselves. A run nobody started by hand is not. */
function theirs(chat: Pick<ChatMeta, "author" | "scope">, person: ChatPerson): boolean {
  const s = chat.scope;
  if (("routine" in s && s.routine) || ("task" in s && s.task)) return false;
  const a = chat.author;
  if (!a) return false;
  return a.email && person.email ? a.email.toLowerCase() === person.email.toLowerCase() : a.handle === person.handle;
}

/** The chats with what the person marked on each. */
export async function withMarks<C extends Pick<ChatMeta, "id" | "updatedAt" | "author" | "scope">>(chats: C[], person: ChatPerson): Promise<Array<C & ChatMarks>> {
  await load();
  const mine = marksOf(store().cache!, await keyOf(person), person);
  return chats.map((c) => {
    if (!mine) return { ...c, unread: false };
    const seen = mine.seen[c.id];
    const pinnedAt = mine.pinned[c.id];
    const read = seen !== undefined && seen > mine.since ? seen : mine.since;
    return { ...c, unread: (seen !== undefined || theirs(c, person)) && c.updatedAt > read, ...(pinnedAt ? { pinnedAt } : {}) };
  });
}

/** Change the person's marks and write them. What belongs to a chat that is gone goes with it. */
async function change(person: ChatPerson, fn: (mine: PersonMarks) => boolean): Promise<void> {
  await load();
  const key = await keyOf(person);
  const there = new Set(await fs.readdir(chatsDir()).catch(() => [] as string[]));
  const st = store();
  // From here to the write no `await`: two changes at once each start from what the other left.
  const all = st.cache!;
  const was = marksOf(all, key, person);
  const mine: PersonMarks = { since: was?.since ?? new Date().toISOString(), seen: { ...was?.seen }, pinned: { ...was?.pinned } };
  if (!fn(mine)) return;
  for (const marks of [mine.seen, mine.pinned]) for (const id of Object.keys(marks)) if (!there.has(id)) delete marks[id];
  const next = { ...all, [key]: mine };
  st.cache = next;
  changed();
  const target = file();
  st.writeChain = st.writeChain.then(() => replaceFile(target, JSON.stringify(next, null, 2))).catch(() => {});
  await st.writeChain;
}

/**
 * The person has read the chat up to `at`: now, unless a device says when it was (it was offline meanwhile).
 * Never later than now, and never back: what was read stays read.
 */
export async function markChatSeen(id: string, person: ChatPerson, at?: string): Promise<void> {
  const now = new Date().toISOString();
  const asked = at === undefined ? NaN : Date.parse(at);
  const upTo = Number.isNaN(asked) ? now : new Date(Math.min(asked, Date.parse(now))).toISOString();
  await change(person, (mine) => {
    if (mine.seen[id] !== undefined && mine.seen[id] >= upTo) return false;
    mine.seen[id] = upTo;
    return true;
  });
}

/** Pin the chat for the person, or take the pin off. */
export async function pinChat(id: string, person: ChatPerson, pinned: boolean): Promise<void> {
  await change(person, (mine) => {
    if (pinned === (mine.pinned[id] !== undefined)) return false;
    if (pinned) mine.pinned[id] = new Date().toISOString();
    else delete mine.pinned[id];
    return true;
  });
}
