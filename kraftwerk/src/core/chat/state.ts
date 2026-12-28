import { perWorkspace } from "../workspace.js";
import { changed } from "../changes.js";
import { getAgent } from "../agents.js";
import { getProject } from "../projects.js";
import { dismissKey, type DiagnoseRef } from "../notifications.js";
import type { ChatBackend } from "./backend.js";
import type { ChatActivity, ChatEvent, ChatMeta, ChatScope, ElicitationAnswer, StoredChatEvent, TurnOrigin } from "./types.js";
import { appendEvent, readEvents, readMeta, writeMeta } from "./store.js";
import { activityOf } from "./activity.js";
import { logged } from "../log.js";

/**
 * A chat's live state: its seat (the agent process), the events in
 * memory, pending questions; loading it from disk (closing work a restart
 * interrupted), emitting events, and dropping idle agent processes.
 */

/** The chat's agent process (the chat's harness, `meta.agent`) and its turn. */
export interface Seat {
  backend: ChatBackend | null;
  busy: boolean;
  /** When the running turn started (ISO); meaningful while busy. */
  busySince?: string;
  /** What started the running turn, where that was not a person's plain message (`TurnOrigin`); meaningful while busy. */
  origin?: TurnOrigin;
  /** True right after a backend spawn: the next prompt must carry scope context. */
  needsContext: boolean;
  /** The agent process that is starting (seats.ts ensureBackend): whoever asks meanwhile waits for it instead of starting a second one. */
  starting?: Promise<ChatBackend>;
  /** How often the backend was dropped: a start that ends after a drop is not this chat's agent any more. */
  drops: number;
  /** When the backend started (ms): an agent warmed up for a message gets its idle time before the reaper takes it. */
  startedAt?: number;
}

export interface ChatState {
  meta: ChatMeta;
  events: StoredChatEvent[];
  subscribers: Set<(ev: StoredChatEvent) => void>;
  seat: Seat;
  pendingPermissions: Map<string, (optionId: string | null) => void>;
  /** Questions the agent asked (form elicitations) waiting for a human, by request id. */
  pendingElicitations: Map<string, (answer: ElicitationAnswer) => void>;
  /** What each pending request asks and since when, by request id: the attention list (waitingRequests). An approval carries its choices, so it can be answered from outside the chat (the hub page). */
  pendingInfo: Map<string, { kind: "approval" | "question"; title: string; since: string; options?: Array<{ optionId: string; name: string; kind?: string }> }>;
  /** Serializes appendEvent calls so events.jsonl stays ordered. */
  writeChain: Promise<void>;
  /** What the agent did last in the turn that runs (`noteActivity`); says nothing once the seat is not busy. */
  activity?: ChatActivity;
  /** When a change of `activity` was last announced, and the announcement that is still due. */
  activityTold?: number;
  activityTimer?: ReturnType<typeof setTimeout>;
}

/** The key of the agent's session in `meta.sessions`. */
export const MAIN = "main";
/** Chats with a loaded state, by id — one table per workspace. */
export const chatStates = perWorkspace(() => new Map<string, ChatState>());

/** A chat's live state before anything ran in it: no process, nothing pending. */
export const newState = (meta: ChatMeta, events: StoredChatEvent[] = []): ChatState => ({
  meta,
  events,
  subscribers: new Set(),
  seat: { backend: null, busy: false, needsContext: true, drops: 0 },
  pendingPermissions: new Map(),
  pendingElicitations: new Map(),
  pendingInfo: new Map(),
  writeChain: Promise.resolve(),
});

export const isBusy = (state: ChatState): boolean => state.seat.busy;

/** Routine-fired sessions: nobody is expected to be watching live. */
export const isUnattended = (scope: ChatScope): boolean =>
  scope.kind === "agent" ? !!scope.routine || !!scope.task : (scope.kind === "project" || scope.kind === "kraftwerk") && !!scope.routine;

/** Diagnose handle for a failed routine session (only called for unattended scopes); `agent` is "" when a project's assistant or Ralv ran it. */
export function routineRef(meta: ChatMeta): DiagnoseRef | undefined {
  const scope = meta.scope;
  if ((scope.kind !== "agent" && scope.kind !== "project" && scope.kind !== "kraftwerk") || !scope.routine) return undefined;
  return { kind: "routine", agent: scope.kind === "agent" ? scope.slug : "", routine: scope.routine, chatId: meta.id };
}

/** How the bell names a chat: its title ("⏰ Morning digest"), else the agent, else "chat". */
export function chatLabel(meta: ChatMeta): string {
  if (meta.title) return meta.title;
  return meta.scope.kind === "agent" ? meta.scope.slug : "chat";
}

/**
 * Whose a chat is, owner first, for a notification: "📁 Relaunch",
 * "🦊 Lisa", "Ralv · <chat title>". The project or agent comes before the
 * chat because that is where you go.
 */
export async function ownerLabel(meta: ChatMeta): Promise<string> {
  const agentName = async (slug: string) => {
    const a = await getAgent(slug).catch(() => null);
    return a ? `${a.emoji ? `${a.emoji} ` : ""}${a.name}` : slug;
  };
  const projectName = async (slug: string) => `📁 ${(await getProject(slug).catch(() => null))?.title ?? slug}`;
  const { scope } = meta;
  if (scope.kind === "agent") return agentName(scope.slug);
  if (scope.kind === "project") return projectName(scope.slug);
  return `Ralv${meta.title ? ` · ${meta.title}` : ""}`;
}

/** Text of the agent's final message (or last error) after `afterSeq`, for a notification body. */
export function lastEventText(state: ChatState, afterSeq: number, type: "text" | "error"): string | undefined {
  const parts: string[] = [];
  for (const e of state.events) {
    if (e.seq <= afterSeq) continue;
    if (e.type === "user_message") parts.length = 0;
    if (type === "text" && e.type === "text") parts.push(e.text);
    if (type === "error" && e.type === "error") parts.push(e.message);
    // A turn the agent ended on a provider failure (usage limit, rate
    // limit) reports no error event — the failure card is the outcome.
    if (type === "error" && e.type === "failure" && e.severity === "error") parts.push(e.title);
  }
  const text = parts.join("").trim();
  if (!text) return undefined;
  // Agents end with the summary: keep the last paragraph(s), the bell clips the rest.
  const paras = text.split(/\n{2,}/).filter((p) => p.trim());
  return paras.slice(-2).join("\n\n");
}

/** A turn failed: a resumed session that never took a prompt is gone for good — stop resuming it. */
export function forgetFailedResume(state: ChatState): void {
  if (!state.seat.backend?.resumeFailed || !state.meta.sessions?.[MAIN]) return;
  const { [MAIN]: _gone, ...rest } = state.meta.sessions;
  state.meta.sessions = rest;
  emit(state, { type: "error", message: "the previous session could not be continued — the next message starts a fresh one" });
}

/** Kill a chat's agent subprocess; the next message spawns a fresh one. */
export function dropBackend(state: ChatState): void {
  state.seat.backend?.dispose();
  state.seat.backend = null;
  // An agent that is still starting was started for what the chat was before: it ends itself when it is up (seats.ts).
  state.seat.drops++;
  state.seat.starting = undefined;
}

// Idle reaper: a finished chat must not keep its agent subprocess alive
// forever (one ACP adapter + one harness binary per chat adds up fast —
// hourly routines used to leak a process pair per tick). History is on
// disk and ensureBackend re-sends scope context, so reaping just costs
// the next message one respawn. busy=true covers the whole turn including
// pending permission prompts, so nothing is killed mid-work.
const IDLE_BACKEND_MS = 15 * 60_000;
const reaper = setInterval(() => {
  const cutoff = Date.now() - IDLE_BACKEND_MS;
  for (const [ws, states] of chatStates.entries()) {
    ws.run(() => {
      for (const state of states.values()) {
        if (state.seat.backend && !isBusy(state) && Math.max(Date.parse(state.meta.updatedAt), state.seat.startedAt ?? 0) < cutoff) {
          dropBackend(state);
        }
      }
    });
  }
}, 60_000);
reaper.unref?.();

/** Server shutdown: no agent subprocess may outlive the inspector. */
export function disposeAllBackends(): void {
  for (const [ws, states] of chatStates.entries()) ws.run(() => states.forEach((state) => dropBackend(state)));
}

/** The current workspace's agent processes end (the workspace closes); transcripts stay on disk. */
export function disposeWorkspaceBackends(): void {
  for (const state of chatStates().values()) dropBackend(state);
}

export async function loadState(id: string): Promise<ChatState | null> {
  const existing = chatStates().get(id);
  if (existing) return existing;
  const meta = await readMeta(id);
  if (!meta) return null;
  const state = newState(meta, await readEvents(id));
  // Two racing loads: keep whichever registered first.
  const registered = chatStates().get(id) ?? (chatStates().set(id, state), state);
  if (registered === state) closeInterruptedWork(state);
  return registered;
}

/**
 * A chat loaded from disk has no live process: whatever the transcript
 * still shows as in flight died with the previous inspector (restart,
 * relaunch after an update, crash). Left alone, the UI keeps rendering a
 * permission card nobody can answer any more and a "working" lamp that
 * never goes out. Close those out once, in the transcript itself, so
 * every reader sees the same settled thread: dropped permission requests
 * resolve to "dismissed", open turns end with an error that says why.
 */
function closeInterruptedWork(state: ChatState): void {
  const pending = new Set<string>();
  const asked = new Set<string>();
  // The user's message opens a turn, turn_end or an error closes it.
  let open = false;
  for (const e of state.events) {
    switch (e.type) {
      case "permission_request":
        pending.add(e.requestId);
        break;
      case "permission_resolved":
        pending.delete(e.requestId);
        break;
      case "elicitation_request":
        asked.add(e.requestId);
        break;
      case "elicitation_resolved":
        asked.delete(e.requestId);
        break;
      case "user_message":
        open = true;
        break;
      case "turn_end":
      case "error":
        open = false;
        break;
    }
  }
  for (const requestId of pending) {
    emit(state, { type: "permission_resolved", requestId, optionId: null });
    void dismissKey(`approval:${state.meta.id}:${requestId}`).catch(logged("chat"));
  }
  for (const requestId of asked) {
    emit(state, { type: "elicitation_resolved", requestId, action: "cancel" });
    void dismissKey(`question:${state.meta.id}:${requestId}`).catch(logged("chat"));
  }
  if (open) emit(state, { type: "error", message: "the agent was interrupted by an inspector restart — send another message to continue" });
  if (pending.size || asked.size || open) void writeMeta(state.meta).catch(() => {});
}

export function emit(state: ChatState, ev: ChatEvent): StoredChatEvent {
  const stored: StoredChatEvent = {
    ...ev,
    seq: (state.events[state.events.length - 1]?.seq ?? 0) + 1,
    ts: new Date().toISOString(),
  };
  state.events.push(stored);
  state.meta.updatedAt = stored.ts;
  state.writeChain = state.writeChain
    .then(() => appendEvent(state.meta.id, stored))
    .catch(() => {});
  for (const fn of state.subscribers) fn(stored);
  // What a list shows about a chat (busy, waiting for you) changed: live watches re-evaluate.
  if (STATUS_EVENTS.has(ev.type)) {
    // Told with the status itself: no announcement of its own.
    state.activity = activityOf(ev) ?? state.activity;
    changed();
  } else noteActivity(state, ev);
  return stored;
}

/** The name a chat gets from its first message, until something better is known: the message on one line, cut at 80 characters. */
export const titleFromMessage = (text: string): string => text.replace(/\s+/g, " ").trim().slice(0, 80);

/**
 * The agent named its session: that is the chat's title while nobody chose
 * one — the chat still carries the start of its first message (or nothing),
 * or an earlier title of the agent's. A title a person typed, a routine's,
 * or a task's stays.
 */
export function agentTitled(state: ChatState, title: string): void {
  const clean = titleFromMessage(title);
  const { meta } = state;
  if (!clean || clean === meta.title) return;
  const first = state.events.find((e) => e.type === "user_message");
  const byDefault = !meta.title || (first?.type === "user_message" && meta.title === titleFromMessage(first.text));
  if (!byDefault && meta.titledBy !== "agent") return;
  meta.title = clean;
  meta.titledBy = "agent";
  void writeMeta(meta).catch(() => {});
  changed();
}

/** Activity changes are announced to the lists at most this often per chat: an agent can go from thought to text to tool many times a second. */
const ACTIVITY_EVERY_MS = 700;

/**
 * Keep `state.activity` with the events and tell the lists when it changed
 * — not on every chunk: only when the kind of work changes, and then at
 * most every ACTIVITY_EVERY_MS (the last change is told when that time is
 * up, so a list never keeps an activity that has passed).
 */
function noteActivity(state: ChatState, ev: ChatEvent): void {
  const next = activityOf(ev);
  if (!next || next === state.activity) return;
  state.activity = next;
  if (state.activityTimer) return;
  const wait = (state.activityTold ?? 0) + ACTIVITY_EVERY_MS - Date.now();
  const tell = (): void => {
    state.activityTimer = undefined;
    state.activityTold = Date.now();
    changed();
  };
  if (wait <= 0) return tell();
  state.activityTimer = setTimeout(tell, wait);
  state.activityTimer.unref?.();
}

/** Events that change a chat's state as lists show it — not the streamed text in between. */
const STATUS_EVENTS = new Set<string>(["user_message", "turn_end", "error", "failure", "permission_request", "permission_resolved", "elicitation_request", "elicitation_resolved", "files_changed", "touched"]);
