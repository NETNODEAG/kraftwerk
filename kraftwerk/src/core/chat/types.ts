/**
 * Chat data model shared across the chat backend modules. Every chat is a
 * folder under <output>/chats/ holding meta.json plus events.jsonl — the
 * same files-on-disk philosophy as runs. Events are the single source of
 * truth: the UI replays them to render the thread, and the SSE stream just
 * appends live ones.
 */

export type ChatAgentId = "claude" | "codex" | "pi" | "antigravity";

export type ChatScope =
  | { kind: "general" }
  /** Ralv. `routine`: a scheduled run of a workspace routine with no project and no agent — unattended. */
  | { kind: "kraftwerk"; routine?: string }
  | { kind: "run"; runId: string }
  | { kind: "knowledge"; bundle?: string }
  /** `routine`: a scheduled run; `task`: opened for a task (<project>/<board>/<task>) the agent was assigned — both unattended. */
  | { kind: "agent"; slug: string; routine?: string; task?: string }
  /** A project: the chat carries its brief, state, systems of record and links; see projects.ts. `routine`: a scheduled run for the project's assistant — unattended. */
  | { kind: "project"; slug: string; routine?: string };

/**
 * What started a turn, where that was not a person's plain message: a routine's schedule (or its "run now"), a
 * skill's command ("/name …", by its name). It holds for that turn only: a chat a routine opened is the routine's
 * run until that turn ends and a conversation after it, and a chat that ran a skill once is not running it in the
 * turns that follow. What a chat belongs to for good is its scope (`routine`) and its things (`ChatMeta.things`).
 */
export interface TurnOrigin {
  routine?: true;
  skill?: string;
}

/**
 * The person behind a chat or a message: this machine's identity handle
 * (local use, a paired device) or a remote member of the workspace (the
 * cloud vouched for their handle and email; see server/members.ts).
 * Absent on chats and messages from before authors were recorded.
 */
export interface ChatPerson {
  handle: string;
  /** The cloud account's uuid (a person signed in with `users: cloud`): the same person on every machine. */
  id?: string;
  /** A remote member's account email; absent for this machine's own person. */
  email?: string;
}

/**
 * What an agent is doing mid-turn, as a list shows it: thinking (the turn
 * began, or it reasons), working (a tool or a subagent runs) or writing
 * (its answer streams). Live state only, read from the events as they pass.
 */
export type ChatActivity = "thinking" | "working" | "writing";

export interface ChatMeta {
  id: string;
  agent: ChatAgentId;
  title: string;
  /**
   * Set while the title is the one the agent gave its own session (a short
   * line it generates once it has read the first message): a later one
   * replaces it. Gone once a person renames the chat.
   */
  titledBy?: "agent";
  cwd: string;
  scope: ChatScope;
  /** Slug of the vibeable open in this chat's preview pane (cwd is its folder while set). */
  vibeable?: string;
  /**
   * The things this chat works on, by their key (`presentations:<project>:<name>`,
   * `workflows:<slug>`, `vibeables:<slug>`, `knowledge:<bundle>`, ...; see
   * core/things.ts), the one linked or changed last at the end. A person
   * links one (a chat started from a thing, a thing pinned beside the
   * chat), and the agent's own work does: what it makes or changes in a
   * turn is linked when the turn finds it (chat/things.ts). A client shows
   * them with the chat and opens one beside it.
   */
  things?: string[];
  /**
   * The project an agent's chat is filed under (its scope is the agent):
   * lists the chat under the project and gives the agent the project's
   * boards and decks.
   */
  project?: string;
  /**
   * The board task this chat works on (<project>/<board>/<task> or
   * <board>/<task>) when the scope is not the agent's task session itself:
   * "work on this" from the task page. The task page lists the chat as one
   * of its sessions, and the agent gets the task block in its context.
   */
  task?: string;
  /**
   * The agent's own session id, under "main": after a restart or the idle
   * reaper, the next backend resumes it (session/resume) so the agent keeps
   * its context instead of starting over with the transcript as a summary.
   */
  sessions?: Record<string, string>;
  /**
   * Settings (model, thinking depth, ...) picked while the chat's agent was
   * not running, by config id. The next backend applies
   * them before its first prompt, then they are dropped: switching away
   * from a model that hit its limit must not need a message on that model.
   */
  pendingConfig?: Record<string, string | boolean>;
  /** Who started the chat (a routine's run: this machine's person). */
  author?: ChatPerson;
  /**
   * A run of a `private: true` routine: left out of what remote callers see
   * (member sessions, paired devices over the relay); this machine and the
   * LAN still see it.
   */
  private?: boolean;
  createdAt: string;
  updatedAt: string;
}

/** A context compaction the agent ran, as reported on its synthetic tool call (`_meta.contextCompaction`). */
export interface Compaction {
  trigger?: "manual" | "automatic";
  preTokens?: number;
  postTokens?: number;
  durationMs?: number;
  error?: string;
}

/**
 * A failure the agent's session ran into, as the harness reports it
 * (AIR `sessionFailure`): what broke, how bad, and what a human can do.
 * The same `id` with a higher `revision` replaces an earlier report.
 */
export interface SessionFailure {
  id: string;
  revision: number;
  category: "connection" | "access" | "limit" | "request" | "service" | "unknown";
  severity: "warning" | "error";
  title: string;
  details?: string;
  /** Machine-readable refinement of the failure (e.g. why a login was refused). */
  reason?: string;
  actions: Array<"retry" | "login" | "new_session">;
}

/** One step of the agent's plan (Claude's todo list), as ACP reports it. */
export interface PlanEntry {
  content: string;
  priority: "high" | "medium" | "low";
  status: "pending" | "in_progress" | "completed";
}

/** A slash command the agent offers (`available_commands_update`). */
export interface AgentCommand {
  name: string;
  description: string;
  /** What the command takes after its name, if anything. */
  hint?: string;
}

/** One session setting the agent lets the client change (`configOptions`). */
export type ConfigOption = {
  id: string;
  name: string;
  description?: string;
  /** model | thought_level | model_config | mode | ... (agent-defined) */
  category?: string;
} & (
  | { type: "select"; value: string; choices: Array<{ value: string; name: string; description?: string; group?: string }> }
  | { type: "boolean"; value: boolean }
);

/** Who the agent is signed in as (`_auth/status_update`). */
export interface AuthStatus {
  kind: "account" | "api_key" | "gateway" | "external" | "none";
  label: string;
  detail?: string;
  email?: string;
  organization?: string;
  plan?: string;
}

/** One field of a question the agent asks (an ACP form elicitation, e.g. Claude's AskUserQuestion). */
export interface ElicitationField {
  key: string;
  title?: string;
  description?: string;
  kind: "select" | "multiselect" | "text" | "number" | "boolean";
  options?: Array<{ value: string; label: string; description?: string }>;
  required?: boolean;
  /** A free-text alternative to the select above it ("Other"). */
  custom?: boolean;
}

/** A file that travels with a message (dropped or pasted into the composer); stored under the chat's folder. */
export interface Attachment {
  /** File name inside the chat's attachments/ folder (unique, safe). */
  name: string;
  mimeType: string;
  size: number;
}

export type ElicitationAnswer = { action: "accept"; content: Record<string, string | number | boolean | string[]> } | { action: "decline" } | { action: "cancel" };

/**
 * One thread event; `seq` orders them and drives SSE resume (?after=seq).
 * `subagent` on text/thought/tool events names the child session that
 * produced them (see the `subagent` event); absent = the main agent.
 */
export type ChatEvent =
  /** `steered`: handed into the running turn instead of starting the next one. */
  /** `by`: the person who sent it (see ChatPerson). */
  | { type: "user_message"; text: string; steered?: boolean; attachments?: Attachment[]; by?: ChatPerson }
  | { type: "text"; text: string; subagent?: string }
  | { type: "thought"; text: string; subagent?: string }
  /**
   * `paths`: the files the call names (ACP `locations`, and the files of its diffs), absolute as the agent reports them.
   * `note`: what the call is for, in the agent's own words (its input's `description`, where the tool has one):
   * "Run the tests" beside a title that is the command itself. The thread's plain view tells the steps by it.
   */
  | { type: "tool_call"; callId: string; title: string; kind?: string; status?: string; paths?: string[]; note?: string; subagent?: string; compaction?: Compaction }
  | { type: "tool_update"; callId: string; title?: string; status?: string; paths?: string[]; note?: string; subagent?: string; compaction?: Compaction }
  /** The agent delegated to a subagent running as its own session; its events follow tagged with `subagent: sessionId`. */
  | { type: "subagent"; sessionId: string; name: string; task: string }
  | { type: "subagent_state"; sessionId: string; state: "completed" | "failed" | "cancelled" | "disconnected" }
  /** Background work the agent started (a backgrounded shell, a monitor, a workflow) — outlives the tool call that started it. */
  | { type: "task"; taskId: string; name: string; taskType: string; description: string; toolCallId?: string; canStop?: boolean }
  | ({ type: "failure" } & SessionFailure)
  /** The agent's current plan; null when it dropped it. Replaces the previous one. */
  | { type: "plan"; entries: PlanEntry[] | null }
  /** Context window use (tokens used of size) and the session's cost so far. */
  | { type: "usage"; used: number; size: number; costUsd?: number }
  | { type: "commands"; commands: AgentCommand[] }
  | { type: "config"; options: ConfigOption[] }
  | ({ type: "auth" } & AuthStatus)
  /** Things of the workspace the agent made or changed in this turn, by key: linked to the chat from here on (`ChatMeta.things`). */
  | { type: "touched"; things: string[] }
  /** What the agent says it changed this turn (AIR file change report); `unavailable` names why there is no list. */
  | { type: "files_changed"; paths: string[]; complete: boolean; uncertainty?: string; unavailable?: string }
  | { type: "elicitation_request"; requestId: string; message: string; fields: ElicitationField[] }
  | ({ type: "elicitation_resolved"; requestId: string } & ElicitationAnswer)
  | {
      type: "task_update";
      taskId: string;
      state?: "running" | "paused" | "completed" | "failed" | "stopped";
      description?: string;
      summary?: string;
      outputFilePath?: string;
    }
  | ({
      type: "permission_request";
      requestId: string;
      title: string;
      options: Array<{ optionId: string; name: string; kind?: string }>;
    } & PermissionAbout)
  | { type: "permission_resolved"; requestId: string; optionId: string | null }
  | { type: "turn_end"; stopReason: string }
  /** The chat goes on with another harness from here (chats.setAgent); it read the conversation so far. */
  | { type: "agent_switched"; agent: ChatAgentId; from: ChatAgentId }
  | { type: "error"; message: string };

/**
 * What a permission request is about, as far as the harness says. `command` is what will run, in
 * full; `note` is what it is for in the agent's own words. The note is a claim: never show it alone.
 */
export interface PermissionAbout {
  command?: string;
  note?: string;
  paths?: string[];
}

export type StoredChatEvent = ChatEvent & { seq: number; ts: string };
