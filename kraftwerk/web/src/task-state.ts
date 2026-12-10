/*
 * What a task's own text says about where it stands — read from its log.md
 * and its description, nothing kept anywhere else: the columns it went
 * through and when, the steps of its checklist, what happens next. Pure, so
 * the task view (boards.tsx) only lays it out; test/unit/task-state.test.ts.
 */

export interface LogLine {
  day: string;
  time: string;
  text: string;
  actor?: string;
}

/** log.md (`## YYYY-MM-DD` days, `* HH:MM text (actor)` lines, newest first) as a list. */
export function parseLog(md: string): LogLine[] {
  const out: LogLine[] = [];
  let day = "";
  for (const line of md.split("\n")) {
    const h = /^##\s+(\S+)/.exec(line);
    if (h) {
      day = h[1];
      continue;
    }
    const m = /^[*-]\s+(\d{1,2}:\d{2})\s+(.*)$/.exec(line);
    if (!m) continue;
    let text = m[2].trim();
    let actor: string | undefined;
    const a = /\s\(([^()]+)\)$/.exec(text);
    if (a) {
      actor = a[1];
      text = text.slice(0, a.index).trim();
    }
    out.push({ day, time: m[1], text, ...(actor ? { actor } : {}) });
  }
  return out;
}

/** A log line as what happened: the task was made, changed column or hands (a milestone), or somebody wrote something down. */
export interface LogEvent extends LogLine {
  kind: "created" | "moved" | "assigned" | "note";
  /** Column labels, as the log names them. */
  from?: string;
  to?: string;
  /** Who it went to (`assigned`; absent = unassigned). */
  who?: string;
  /** What was said with it: a milestone's reason, a note's whole text. */
  note: string;
  /** When, in the browser's time zone (the log has no zone); NaN when unreadable. */
  at: number;
}

/** The lines the server writes itself (core/boards.ts): "Created in X", "Moved A → B", "Picked up (A → B)", "Assigned …", "Unassigned". */
export function readLog(md: string): LogEvent[] {
  return parseLog(md).map((l) => {
    const at = Date.parse(`${l.day}T${l.time.padStart(5, "0")}:00`);
    const t = l.text;
    let m = /^Created in (.+?)(?:, assigned to (.+?))?(?::\s+(.*))?$/.exec(t);
    if (m) return { ...l, at, kind: "created", to: m[1], who: m[2], note: m[3] ?? "" };
    m = /^Moved (.+?) → (.+?)(?::\s+(.*))?$/.exec(t);
    if (m) return { ...l, at, kind: "moved", from: m[1], to: m[2], note: m[3] ?? "" };
    m = /^Picked up \((.+?) → (.+?)\)(?::\s+(.*))?$/.exec(t);
    if (m) return { ...l, at, kind: "moved", from: m[1], to: m[2], note: m[3] ?? "" };
    m = /^Assigned (?:(.+?) → )?(.+?)(?::\s+(.*))?$/.exec(t);
    if (m) return { ...l, at, kind: "assigned", who: m[2], note: m[3] ?? "" };
    m = /^Unassigned(?: \(was .+?\))?(?::\s+(.*))?$/.exec(t);
    if (m) return { ...l, at, kind: "assigned", note: m[1] ?? "" };
    return { ...l, at, kind: "note", note: t };
  });
}

/* ---------- the checklist in the description ---------- */

export interface Step {
  done: boolean;
  /** The item's first line, as markdown. */
  text: string;
}

const STEP = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\]\s+)(.*)$/;
const FENCE = /^\s*(```|~~~)/;

/** Every `- [ ]` / `- [x]` item of the description, in order — not those inside a code block, which are text. */
function eachStep(notes: string, fn: (line: number, m: RegExpExecArray) => void): string[] {
  const lines = notes.split("\n");
  let fenced = false;
  lines.forEach((line, i) => {
    if (FENCE.test(line)) return void (fenced = !fenced);
    if (fenced) return;
    const m = STEP.exec(line);
    if (m) fn(i, m);
  });
  return lines;
}

export function stepsOf(notes: string): Step[] {
  const out: Step[] = [];
  eachStep(notes, (_, m) => out.push({ done: m[2] !== " ", text: m[4].trim() }));
  return out;
}

/** The description with its n-th step ticked or unticked (n counts as `stepsOf` does); unchanged when there is no such step. */
export function toggleStep(notes: string, n: number): string {
  const hits: Array<[number, RegExpExecArray]> = [];
  const lines = eachStep(notes, (line, m) => hits.push([line, m]));
  const hit = hits[n];
  if (!hit) return notes;
  const [line, m] = hit;
  lines[line] = `${m[1]}${m[2] === " " ? "x" : " "}${m[3]}${m[4]}`;
  return lines.join("\n");
}

/* ---------- the way through the board ---------- */

export interface ColumnLike {
  slug: string;
  label: string;
  done?: boolean;
  review?: boolean;
}

export interface Stage<C extends ColumnLike = ColumnLike> {
  column: C;
  state: "passed" | "current" | "ahead";
  /** When the task last came into this column; absent = it never was there. */
  since?: number;
}

/** The board's columns as the task's way: which it is in, which are behind it, and when it came into each (from the log). */
export function stagesOf<C extends ColumnLike>(columns: C[], status: string, events: LogEvent[]): Stage<C>[] {
  const here = columns.findIndex((c) => c.slug === status);
  return columns.map((column, i) => {
    const label = column.label.toLowerCase();
    // Newest first: the first hit is the latest arrival.
    const came = events.find((e) => (e.kind === "created" || e.kind === "moved") && e.to?.toLowerCase() === label && !Number.isNaN(e.at));
    return { column, state: here < 0 ? "ahead" : i < here ? "passed" : i === here ? "current" : "ahead", ...(came ? { since: came.at } : {}) };
  });
}

/** How long, in words a person says: "less than an hour", "5 hours", "3 days", "2 weeks", "4 months". */
export function span(ms: number): string {
  const n = (v: number, unit: string) => `${v} ${unit}${v === 1 ? "" : "s"}`;
  const h = Math.floor(ms / 3600e3);
  if (h < 1) return "less than an hour";
  if (h < 24) return n(h, "hour");
  const d = Math.floor(h / 24);
  if (d < 14) return n(d, "day");
  if (d < 60) return n(Math.floor(d / 7), "week");
  return n(Math.floor(d / 30), "month");
}

/* ---------- what happens next ---------- */

export interface Standing {
  /** How it reads at a glance: somebody is on it, it waits for you, it is finished, or nothing presses. */
  tone: "live" | "ask" | "ok" | "neutral";
  /** One sentence: whose move it is. */
  text: string;
  /** The one thing to do about it. */
  act: "watch" | "review" | "start" | "continue" | "none";
}

/**
 * Whose move it is, in the order a person asks: is somebody on it right now;
 * does it wait for me; is it finished; has anybody got it; has it stalled.
 */
export function standingOf(t: {
  column?: ColumnLike;
  /** The assignee as a name, and whether that is the reader or an agent. */
  assignee?: { name: string; me?: boolean; agent?: boolean };
  /** The agent at work in one of the task's chats right now. */
  working?: string;
  stale?: boolean;
  /** The newest log line, and now. */
  lastAt?: number;
  now: number;
}): Standing {
  const quiet = t.lastAt !== undefined && !Number.isNaN(t.lastAt) ? span(Math.max(0, t.now - t.lastAt)) : "";
  if (t.working) return { tone: "live", text: `${t.working} is working on it right now.`, act: "watch" };
  if (t.column?.done) return { tone: "ok", text: "Finished. Nothing left to do.", act: "none" };
  if (t.column?.review) return { tone: "ask", text: "It waits for your review: approve it, or say what to change.", act: "review" };
  if (!t.assignee) return { tone: "neutral", text: "Nobody has it yet. Hand it to an agent, or take it yourself.", act: "start" };
  if (t.assignee.me) return { tone: "neutral", text: "It is yours.", act: "start" };
  if (!t.assignee.agent) return { tone: "neutral", text: `${t.assignee.name} has it.`, act: "none" };
  if (t.stale) return { tone: "ask", text: `Stalled: ${t.assignee.name} has it${quiet ? `, but nothing was logged for ${quiet}` : " and logged nothing lately"}.`, act: "continue" };
  return { tone: "neutral", text: `${t.assignee.name} has it and is not working on it right now${quiet ? ` (last entry ${quiet} ago)` : ""}.`, act: "continue" };
}
