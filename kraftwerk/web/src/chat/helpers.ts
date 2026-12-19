/** Chat state shared by the thread, the cards and the composer: what the event log says the agent announced and waits for, and who speaks. */
import { createContext, useContext } from "react";
import type {
  Agent,
  AgentCommand,
  AuthStatus,
  ChatScope,
  ConfigOption,
  PlanEntry,
  StoredChatEvent,
} from "../types";
import { PROJECT_ASSISTANT } from "../shared";
import { t } from "../i18n";

/**
 * What the agent last announced about itself: its plan, context and cost
 * use, slash commands, settings, and who it is signed in as. The last
 * event of each kind wins.
 */
export function liveState(events: StoredChatEvent[]) {
  let plan: PlanEntry[] | null = null;
  let usage: { used: number; size: number; costUsd?: number } | undefined;
  let commands: AgentCommand[] = [];
  let config: ConfigOption[] = [];
  let auth: AuthStatus | undefined;
  for (const e of events) {
    if (e.type === "plan") plan = e.entries;
    else if (e.type === "usage") usage = { used: e.used, size: e.size, costUsd: e.costUsd };
    else if (e.type === "commands") commands = e.commands;
    else if (e.type === "config") config = e.options;
    else if (e.type === "auth") auth = e;
    // Another harness took over: what the old one said about itself no longer holds (its settings follow in a config event).
    else if (e.type === "agent_switched") {
      plan = null;
      usage = undefined;
      commands = [];
      config = [];
      auth = undefined;
    }
  }
  return { plan, usage, commands, config, auth };
}

/**
 * Who an agent's turn is from, the way a reader says it: "🐻 Max", "🎩 Ralv".
 * The waiting line, the approval and question cards and the composer all
 * name the agent instead of saying "the agent".
 */
export const SpeakerContext = createContext<() => string>(() => t("The agent"));
export const useSpeaker = () => useContext(SpeakerContext);

/** The agent asked for an approval or an answer that nobody gave yet. */
export function awaitsAnswer(events: StoredChatEvent[]): boolean {
  const open = new Set<string>();
  for (const e of events) {
    if (e.type === "permission_request" || e.type === "elicitation_request") open.add(e.requestId);
    if (e.type === "permission_resolved" || e.type === "elicitation_resolved") open.delete(e.requestId);
  }
  return open.size > 0;
}

/** The name a chat's single agent goes by. */
export function mainSpeaker(scope: ChatScope, agents: Agent[], agentName?: string): string {
  if (scope.kind === "agent") {
    const a = agents.find((x) => x.slug === scope.slug);
    return a ? `${a.emoji ? `${a.emoji} ` : ""}${a.name}` : (agentName ?? scope.slug);
  }
  if (scope.kind === "general" || scope.kind === "kraftwerk") return "🎩 Ralv";
  if (scope.kind === "project") return `${PROJECT_ASSISTANT.emoji} ${PROJECT_ASSISTANT.name}`;
  return t("The assistant");
}
