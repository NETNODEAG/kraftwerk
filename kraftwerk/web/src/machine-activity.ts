import type { ApiResult } from "./api";
import { kept } from "./storage";
import { t } from "./i18n-core";

/**
 * What the machine's page (machine-home.tsx) makes of hub.activity: what
 * needs someone — one entry per thing that waits or failed, the same thing
 * again counted, not listed again — the list of recent work — one entry per
 * chat, a routine's runs folded into one row with a count — and each
 * workspace's numbers. And what this browser remembers between visits
 * (localStorage `kraftwerk.hub`): since when it looks (`base`), which rows
 * were opened at which state (`seen`), and what was put away (`hidden`: its
 * `since`, so it is back once it moves).
 */

type Activity = ApiResult<"hub.activity">;
type Waiting = Activity["waiting"][number];

/** The counters' filters, and what a badge narrows to. */
export type Only = "working" | "waiting" | "failed";

export interface Need {
  ws: string;
  id?: string;
  cls: "waiting" | "failed";
  /** approval, question, review, runner, failed — or chat: a chat that waits without an item of its own. */
  kind: string;
  title: string;
  owner?: string;
  path: string;
  at: string;
  n: number;
  /** What holds an agent up: an approval, a question, a chat that waits. Never old news. */
  first: boolean;
  /** Put away, and unchanged since. */
  hid: boolean;
  /** Not first, and older than a week: behind a fold. */
  old: boolean;
  members: { k: string; since: string }[];
  notes: string[];
  diagnose?: boolean;
  chatId?: string;
  options?: Waiting["options"];
}

export interface Item {
  ws: string;
  cls: "working" | "idle";
  kind: "chat" | "run" | "project";
  key: string;
  title: string;
  owner?: string;
  /** A run: what it was asked to do. */
  detail?: string;
  /** A chat: what its agent ended on. */
  result?: string;
  path: string;
  at: string;
  n: number;
  failed?: boolean;
}

interface Numbers {
  working: number;
  waiting: number;
  old: number;
  failed: number;
  at?: string;
}

export interface Memory {
  base: string;
  seen: Record<string, string>;
  hidden: Record<string, string>;
}

const STORE = "kraftwerk.hub";
const WEEK = 7 * 864e5;

export function loadMemory(): Memory {
  let mem: Memory = { base: new Date().toISOString(), seen: {}, hidden: {} };
  try {
    const m = kept.json(STORE, null);
    if (m && typeof m.base === "string") mem = { base: m.base, seen: m.seen || {}, hidden: m.hidden || {} };
  } catch {}
  saveMemory(mem);
  return mem;
}

export function saveMemory(mem: Memory): void {
  kept.setJson(STORE, mem);
}

export const NO_NUMBERS: Numbers = { working: 0, waiting: 0, old: 0, failed: 0 };

/**
 * `known`: the slugs of the workspaces on the page (anything else is not listed). `away`: the put-away ones are
 * asked for. `pruned` is the memory without what no longer waits or is no longer listed — only for the workspaces in
 * `known`: any other says nothing — or null when nothing was dropped.
 */
export function digest(A: Activity, known: Set<string>, mem: Memory, away: boolean, now = Date.now()) {
  const needs: Need[] = [];
  const items: Item[] = [];
  const per: Record<string, Numbers> = {};
  let put = 0;
  const of = (slug: string) => (per[slug] ||= { ...NO_NUMBERS, at: A.workspaces[slug]?.lastActive });
  const seen = new Map<string, Need>();
  const there = new Set<string>();
  const hiddenNow = (k: string, since: string) => {
    there.add(k);
    const h = mem.hidden[k] === since;
    if (h) put++;
    return h;
  };
  for (const w of A.waiting) {
    if (!known.has(w.ws)) continue;
    const k = `${w.ws}|${w.id}`;
    const hid = hiddenNow(k, w.since);
    if (hid && !away) continue;
    const key = [w.ws, w.kind, w.owner || "", w.title, hid].join("|");
    const again = seen.get(key);
    if (again) {
      again.n++;
      again.members.push({ k, since: w.since });
      if (w.notificationId) again.notes.push(w.notificationId);
      if (w.since > again.at) {
        again.at = w.since;
        again.path = w.path;
      }
      continue;
    }
    // "Ada · Daily report" under "Basecamp · Ada" says Ada twice.
    const title = w.owner && w.title.startsWith(`${w.owner} · `) ? w.title.slice(w.owner.length + 3) : w.title;
    const it: Need = {
      ws: w.ws,
      id: w.id,
      cls: w.kind === "failed" ? "failed" : "waiting",
      kind: w.kind,
      title,
      owner: w.owner,
      path: w.path,
      at: w.since,
      n: 1,
      first: w.kind === "approval" || w.kind === "question",
      hid,
      old: false,
      members: [{ k, since: w.since }],
      notes: w.notificationId ? [w.notificationId] : [],
      diagnose: !!w.diagnose,
      chatId: w.chatId,
      options: w.options,
    };
    seen.set(key, it);
    needs.push(it);
  }
  const runs = new Map<string, Item>();
  for (const c of A.chats) {
    if (!known.has(c.ws)) continue;
    if (c.state === "working") of(c.ws).working++;
    if (c.state === "waiting") {
      // A chat that waits is already there as what it waits for.
      if (A.waiting.some((w) => w.ws === c.ws && w.path.split("?")[0] === c.path)) continue;
      const k = `${c.ws}|chat:${c.id}`;
      const hid = hiddenNow(k, c.updatedAt);
      if (!hid || away)
        needs.push({ ws: c.ws, cls: "waiting", kind: "chat", title: c.title, owner: c.owner, path: c.path, at: c.updatedAt, n: 1, first: true, hid, old: false, members: [{ k, since: c.updatedAt }], notes: [] });
      continue;
    }
    // Idle chats of one owner and title are runs of the same thing; the chats come newest first, so the row is the latest
    // and the others are counted. A row is still one chat: two at work under one title are two rows with keys of their own.
    const fold = [c.ws, c.owner, c.title].join("|");
    const run = c.state === "idle" ? runs.get(fold) : undefined;
    if (run) {
      run.n++;
      continue;
    }
    const it: Item = { ws: c.ws, cls: c.state, kind: "chat", key: `${c.ws}|chat|${c.id}`, title: c.title, owner: c.owner, path: c.path, at: c.updatedAt, n: 1, result: c.result };
    if (c.state === "idle") runs.set(fold, it);
    items.push(it);
  }
  // The runs and the projects: with the chats, the recent work.
  for (const r of A.runs ?? [])
    if (known.has(r.ws))
      items.push({ ws: r.ws, cls: r.status === "running" ? "working" : "idle", kind: "run", key: `${r.ws}|run|${r.id}`, title: r.title, detail: r.detail, path: r.path, at: r.at, n: 1, failed: r.status === "failed" });
  for (const p of A.projects ?? []) if (known.has(p.ws)) items.push({ ws: p.ws, cls: "idle", kind: "project", key: `${p.ws}|project|${p.slug}`, title: p.title, path: p.path, at: p.at, n: 1 });
  for (const slug in A.workspaces) of(slug);
  for (const x of needs) {
    // What holds an agent up is never old news; a review or a setup note from before last week is.
    x.old = !x.first && x.cls === "waiting" && now - Date.parse(x.at) > WEEK;
    if (!x.hid) of(x.ws)[x.cls === "failed" ? "failed" : x.old ? "old" : "waiting"]++;
  }
  needs.sort((a, b) => Number(a.hid) - Number(b.hid) || Number(b.first) - Number(a.first) || Number(a.old) - Number(b.old) || b.at.localeCompare(a.at));
  items.sort((a, b) => Number(b.cls === "working") - Number(a.cls === "working") || b.at.localeCompare(a.at));
  // What no longer waits needs no memory, nor a row that is no longer shown: it is new again when it moves. Only a
  // workspace on the page speaks for its keys — one not listed yet (hub.list still loading) or stopped says nothing.
  let pruned: Memory | null = null;
  const shown = new Set(items.map((x) => x.key));
  const gone = (k: string, here: Set<string>) => known.has(k.split("|")[0]) && !here.has(k);
  for (const k in mem.hidden)
    if (gone(k, there)) {
      pruned ??= { ...mem, hidden: { ...mem.hidden }, seen: { ...mem.seen } };
      delete pruned.hidden[k];
    }
  for (const k in mem.seen)
    if (gone(k, shown)) {
      pruned ??= { ...mem, hidden: { ...mem.hidden }, seen: { ...mem.seen } };
      delete pruned.seen[k];
    }
  return { needs, items, per, put, pruned };
}

/** A project is not news each time a file in it changes: chats and runs are. */
export const isNew = (x: Item, mem: Memory): boolean => x.cls === "idle" && x.kind !== "project" && x.at > mem.base && x.at > (mem.seen[x.key] || "");

/** The day group of the list of recent work. */
export function dayOf(x: Item, now = new Date()): string {
  if (x.cls === "working") return t("Working now");
  const at = Date.parse(x.at);
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return at >= start ? t("Today") : at >= start - 864e5 ? t("Yesterday") : at >= start - 6 * 864e5 ? t("This week") : t("Earlier");
}

/** "3 min ago", "just now". */
export function agoLong(iso: string): string {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  return s < 60
    ? t("just now")
    : s < 3600
      ? t("{n} min ago", { n: Math.floor(s / 60) })
      : s < 86400
        ? t("{n} h ago", { n: Math.floor(s / 3600) })
        : t("{n} d ago", { n: Math.floor(s / 86400) });
}

/** "now", "5m", "3h", "2d". */
export function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  return s < 60 ? t("now") : s < 3600 ? t("{n}m", { n: Math.floor(s / 60) }) : s < 86400 ? t("{n}h", { n: Math.floor(s / 3600) }) : t("{n}d", { n: Math.floor(s / 86400) });
}
