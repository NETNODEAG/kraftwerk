import type { ChatActivity, ChatEvent } from "./types.js";

/**
 * What an agent is doing mid-turn, read off the turn's events. Pure, so the
 * server (a chat's row in a list, `state.ts`) and a client that follows the
 * stream itself (the open chat) say the same.
 */

/** What an event says the agent is doing; undefined for one that says nothing about it (usage, a plan, settings). */
export function activityOf(ev: ChatEvent): ChatActivity | undefined {
  switch (ev.type) {
    case "user_message":
      return "thinking";
    case "thought":
      return ev.subagent ? "working" : "thinking";
    case "text":
      return ev.subagent ? "working" : "writing";
    case "tool_call":
    case "tool_update":
      // A tool that is through hands back to the model.
      return ev.status === "completed" || ev.status === "failed" ? "thinking" : "working";
    case "subagent":
    case "task":
    case "permission_resolved":
    case "elicitation_resolved":
      return "working";
    default:
      return undefined;
  }
}

/** The activity a transcript ends on: the last event that says one. A turn that has shown nothing yet is thinking. */
export function lastActivity(events: readonly ChatEvent[]): ChatActivity {
  for (let i = events.length - 1; i >= 0; i--) {
    const a = activityOf(events[i]);
    if (a) return a;
  }
  return "thinking";
}

/* ---------- steps in plain words ---------- */

/**
 * The thread's plain view (not expert mode) tells what an agent did without its raw tool lines: a
 * working line that names the step under way, and one folded line per stretch of work ("7 steps ·
 * ran 4 commands, read 2 files"). Until 2026-12-18 it showed "is working…" and nothing else, and
 * only expert mode said what the agent was doing (Lukas).
 */

export type StepKind = "command" | "read" | "edit" | "search" | "fetch" | "helper" | "background" | "other";

/** What a step is told from: a tool call as the thread holds it. */
export interface StepSource {
  title: string;
  kind?: string;
  /** The agent's own words for it (types.ts `note`). */
  note?: string;
  paths?: string[];
  compaction?: unknown;
}

const KIND_OF: Record<string, StepKind> = { execute: "command", read: "read", edit: "edit", delete: "edit", move: "edit", search: "search", fetch: "fetch" };

/** The kind of step an ACP tool kind is. */
export const stepKind = (kind?: string): StepKind => KIND_OF[kind ?? ""] ?? "other";

const baseName = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p;
const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
/** Titles a harness shows before it knows more: they say nothing about the step. */
const GENERIC = /^(terminal|preparing file…?|read file|edit file|write file|tool|search|fetch)$/i;

/** A shell command fit for one line: no leading `cd … &&`, its first line, clipped. */
function shortCommand(cmd: string): string {
  const first = cmd.replace(/^\s*cd\s+\S+\s*(&&|;)\s*/, "").split("\n")[0].trim();
  return clip(first, 70);
}

/** The file a read or an edit is about: the path the call names, else the one in its title ("Read notes/a.md"). */
function fileOf(s: StepSource): string | undefined {
  if (s.paths?.length) return baseName(s.paths[0]);
  const m = /^(?:read|write|edit|update|create|delete|move)\s+(\S.*)$/i.exec(s.title.trim());
  return m ? baseName(m[1].trim()) : undefined;
}

/**
 * One step in plain words. `live`: it is under way ("reading notes.md"), else what was done
 * ("read notes.md"). The agent's own note wins where there is one.
 */
export function stepText(s: StepSource, live = false): string {
  if (s.compaction) return live ? "tidying up the conversation so far" : "tidied up the conversation so far";
  if (s.note) return s.note;
  const title = s.title.trim();
  const generic = !title || GENERIC.test(title);
  switch (stepKind(s.kind)) {
    case "read": {
      const file = fileOf(s);
      return file ? `${live ? "reading" : "read"} ${file}` : live ? "reading a file" : "read a file";
    }
    case "edit": {
      const file = fileOf(s);
      return file ? `${live ? "editing" : "edited"} ${file}` : live ? "editing a file" : "edited a file";
    }
    case "command":
      return generic ? (live ? "running a command" : "ran a command") : `${live ? "running" : "ran"} ${shortCommand(title)}`;
    case "fetch": {
      const url = /https?:\/\/[^\s)]+/.exec(title)?.[0];
      let host: string | undefined;
      try {
        host = url ? new URL(url).host : undefined;
      } catch {
        host = undefined;
      }
      return host ? `${live ? "opening" : "opened"} ${host}` : generic ? (live ? "opening a page" : "opened a page") : clip(title, 80);
    }
    case "search":
      return generic ? (live ? "searching" : "searched") : `${live ? "searching" : "searched"}: ${clip(title, 70)}`;
    default:
      return generic ? (live ? "working" : "a step") : clip(title, 80);
  }
}

const COUNTED: [StepKind, (n: number) => string][] = [
  ["command", (n) => `ran ${n} command${n === 1 ? "" : "s"}`],
  ["read", (n) => `read ${n} file${n === 1 ? "" : "s"}`],
  ["edit", (n) => `changed ${n} file${n === 1 ? "" : "s"}`],
  ["search", (n) => `${n} search${n === 1 ? "" : "es"}`],
  ["fetch", (n) => `opened ${n} page${n === 1 ? "" : "s"}`],
  ["helper", (n) => `${n} helper${n === 1 ? "" : "s"}`],
  ["background", (n) => `${n} background task${n === 1 ? "" : "s"}`],
  ["other", (n) => `${n} other step${n === 1 ? "" : "s"}`],
];

/** A stretch of work in one line: "ran 4 commands, read 2 files, changed 1 file". */
export function summarizeSteps(kinds: readonly StepKind[]): string {
  const count = new Map<StepKind, number>();
  for (const k of kinds) count.set(k, (count.get(k) ?? 0) + 1);
  return COUNTED.filter(([k]) => count.has(k))
    .map(([k, say]) => say(count.get(k)!))
    .join(", ");
}

/** The events of the turn under way: what follows the last finished turn. */
function openTurn<E extends ChatEvent>(events: readonly E[]): readonly E[] {
  for (let i = events.length - 1; i >= 0; i--) if (events[i].type === "turn_end") return events.slice(i + 1);
  return events;
}

/**
 * The step under way in the turn that runs, in plain words: the newest tool call of the main agent
 * that is not through, else a helper (subagent) that still works. Undefined while it thinks or writes.
 */
export function currentStep(events: readonly ChatEvent[]): string | undefined {
  const calls = new Map<string, StepSource & { done: boolean }>();
  const helpers = new Map<string, { name: string; done: boolean }>();
  for (const ev of openTurn(events)) {
    if (ev.type === "tool_call" && !ev.subagent) {
      calls.set(ev.callId, { title: ev.title, kind: ev.kind, note: ev.note, paths: ev.paths, compaction: ev.compaction, done: ev.status === "completed" || ev.status === "failed" });
    } else if (ev.type === "tool_update" && !ev.subagent) {
      const c = calls.get(ev.callId);
      if (!c) continue;
      if (ev.title) c.title = ev.title;
      if (ev.note) c.note = ev.note;
      if (ev.paths) c.paths = ev.paths;
      if (ev.status) c.done = ev.status === "completed" || ev.status === "failed";
    } else if (ev.type === "subagent") helpers.set(ev.sessionId, { name: ev.name, done: false });
    else if (ev.type === "subagent_state") {
      const h = helpers.get(ev.sessionId);
      if (h) h.done = true;
    }
  }
  const running = [...calls.values()].filter((c) => !c.done).pop();
  if (running) return stepText(running, true);
  const helper = [...helpers.values()].filter((h) => !h.done).pop();
  return helper ? `a helper is at it: ${helper.name}` : undefined;
}

/** When the turn under way began: its first message's time. Undefined for a transcript without one. */
export function turnStartedAt(events: readonly (ChatEvent & { ts?: string })[]): string | undefined {
  return openTurn(events).find((e) => e.type === "user_message")?.ts;
}
