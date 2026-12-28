/**
 * One of every event a chat can hold, with every field set: what a client written elsewhere (the iOS app) has to read.
 * The type asks for all of it — a new event or a new field does not compile until it has a sample here, and the app's
 * tests read the file made from it (schema/chat-events.sample.json, in the npm package). The app's first version failed
 * on 77 of 80 real chats because one field name means two things.
 */
import type { ChatEvent, ChatMeta } from "../../src/core/chat/types.js";

type Full<T> = T extends unknown ? { [K in keyof T]-?: Exclude<T[K], undefined> } : never;
/** The first of each has every field; more may follow as they come. */
type Samples = { [T in ChatEvent["type"]]: [Full<Extract<ChatEvent, { type: T }>>, ...Array<Extract<ChatEvent, { type: T }>>] };

const compaction = { trigger: "automatic", preTokens: 180_000, postTokens: 20_000, durationMs: 4000, error: "" } as const;

const events: Samples = {
  user_message: [{ type: "user_message", text: "Read the brief", steered: true, attachments: [{ name: "brief.pdf", mimeType: "application/pdf", size: 2000 }], by: { handle: "mia", id: "u-1", email: "mia@example.com" } }],
  text: [{ type: "text", text: "Here is the plan.", subagent: "s-1" }, { type: "text", text: "It is short." }],
  thought: [{ type: "thought", text: "They want it short.", subagent: "s-1" }],
  tool_call: [{ type: "tool_call", callId: "t-1", title: "npm test", kind: "execute", status: "pending", paths: ["/ws/a.ts"], note: "Run the tests", subagent: "s-1", compaction }, { type: "tool_call", callId: "t-2", title: "Read a.ts" }],
  tool_update: [{ type: "tool_update", callId: "t-1", title: "npm test", status: "completed", paths: ["/ws/a.ts"], note: "Run the tests", subagent: "s-1", compaction }],
  subagent: [{ type: "subagent", sessionId: "s-1", name: "reviewer", task: "Read the diff" }],
  subagent_state: [{ type: "subagent_state", sessionId: "s-1", state: "completed" }],
  task: [{ type: "task", taskId: "k-1", name: "watch", taskType: "shell", description: "Watches the build", toolCallId: "t-1", canStop: true }],
  task_update: [{ type: "task_update", taskId: "k-1", state: "completed", description: "Watches the build", summary: "Built", outputFilePath: "/ws/out.txt" }],
  failure: [{ type: "failure", id: "f-1", revision: 1, category: "limit", severity: "error", title: "Limit reached", details: "Resets at 5 pm", reason: "usage", actions: ["retry", "login"] }],
  plan: [
    { type: "plan", entries: [{ content: "Write the draft", priority: "high", status: "in_progress" }] },
    { type: "plan", entries: null },
  ],
  usage: [{ type: "usage", used: 1000, size: 200_000, costUsd: 0.12 }],
  commands: [{ type: "commands", commands: [{ name: "review", description: "Reviews the diff", hint: "level" }] }],
  config: [
    {
      type: "config",
      options: [
        { id: "model", name: "Model", description: "Which one answers", category: "model", type: "select", value: "a", choices: [{ value: "a", name: "A", description: "The fast one", group: "All" }] },
        { id: "fast", name: "Fast", description: "Quicker answers", category: "mode", type: "boolean", value: true },
      ],
    },
  ],
  auth: [{ type: "auth", kind: "account", label: "Mia", detail: "Team", email: "mia@example.com", organization: "Example", plan: "team" }],
  touched: [{ type: "touched", things: ["knowledge:brand"] }],
  files_changed: [{ type: "files_changed", paths: ["/ws/a.ts"], complete: false, uncertainty: "a shell ran", unavailable: "no git" }],
  elicitation_request: [
    {
      type: "elicitation_request",
      requestId: "q-1",
      message: "Which one?",
      fields: [
        { key: "pick", title: "Pick", description: "One of them", kind: "select", options: [{ value: "a", label: "A", description: "First" }], required: true, custom: true },
        { key: "note", kind: "text" },
      ],
    },
  ],
  elicitation_resolved: [
    { type: "elicitation_resolved", requestId: "q-1", action: "accept", content: { pick: "a", count: 2, sure: true, many: ["a", "b"] } },
    { type: "elicitation_resolved", requestId: "q-1", action: "decline" },
    { type: "elicitation_resolved", requestId: "q-1", action: "cancel" },
  ],
  permission_request: [{ type: "permission_request", requestId: "r-1", title: "Run it?", options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }], command: "npm test", note: "Run the tests", paths: ["/ws/a.ts"] }],
  permission_resolved: [
    { type: "permission_resolved", requestId: "r-1", optionId: "allow" },
    { type: "permission_resolved", requestId: "r-1", optionId: null },
  ],
  turn_end: [{ type: "turn_end", stopReason: "end_turn" }],
  agent_switched: [{ type: "agent_switched", agent: "codex", from: "claude" }],
  error: [{ type: "error", message: "The agent stopped" }],
};

const meta: Full<ChatMeta> = {
  id: "chat-2026-01-01-0900-00-demo",
  agent: "claude",
  title: "Every event",
  titledBy: "agent",
  cwd: "/ws",
  scope: { kind: "agent", slug: "crm", routine: "weekly" },
  vibeable: "app",
  things: ["knowledge:brand"],
  project: "spring",
  task: "spring/board/1",
  sessions: { main: "x" },
  pendingConfig: { model: "a", fast: true },
  author: { handle: "mia" },
  private: false,
  createdAt: "2026-01-01T09:00:00.000Z",
  updatedAt: "2026-01-01T09:05:00.000Z",
};

/** As `GET /api/chats/:id` answers it. */
export const wireSample = `${JSON.stringify({ meta, busy: false, events: Object.values(events).flat().map((e, i) => ({ ...e, seq: i + 1, ts: "2026-01-01T09:00:00.000Z" })) }, null, 2)}\n`;
