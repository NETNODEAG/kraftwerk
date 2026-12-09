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
    case "turn_start":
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
