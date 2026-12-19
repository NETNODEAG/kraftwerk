import type { ChatAgentId, ProjectDetail, ProjectStatus } from "./types";
import { api, failure } from "./api";
import { type DotTone } from "./ui";
import { t } from "./i18n";

export const STATUSES: ProjectStatus[] = ["active", "paused", "done", "archived"];
/** A status as a person reads it; the value stays what project.yml says. */
export const STATUS_LABEL: Record<ProjectStatus, string> = { active: t("active"), paused: t("paused"), done: t("done"), archived: t("archived") };
export const STATUS_DOT: Record<ProjectStatus, DotTone> = { active: "working", paused: "idle", done: "ok", archived: "idle" };

export const RECORD_KINDS: Record<string, string> = {
  "my-netnode": "my.netnode.ch",
  "google-drive": "Google Drive",
  github: "GitHub",
  bitbucket: "Bitbucket",
  notion: "Notion",
  slack: "Slack",
  crm: "CRM",
  newsletter: t("Newsletter tool"),
  calendar: t("Calendar"),
  "google-maps": "Google Maps",
  url: t("Link"),
};
export const kindLabel = (kind: string): string => RECORD_KINDS[kind] ?? kind;

export const HARNESSES: Array<{ id: ChatAgentId; label: string; hint: string }> = [
  { id: "claude", label: "claude", hint: "Claude Code via ACP" },
  { id: "codex", label: "codex", hint: "Codex (ChatGPT) via ACP" },
  { id: "pi", label: "pi", hint: "pi coding agent" },
  { id: "antigravity", label: "antigravity", hint: "Google Antigravity (agy) via ACP" },
];

/** "claude · sonnet · effort high" — what a project's chats run on. */
export const runsOn = (p: { harness: ChatAgentId; model?: string; effort?: string }): string =>
  [p.harness, p.model, p.effort ? t("effort {effort}", { effort: p.effort }) : ""].filter(Boolean).join(" · ");

export async function putProject(slug: string, patch: Record<string, unknown>, keepalive = false): Promise<ProjectDetail> {
  const r = await api.request("projects.save", { slug, body: patch, keepalive });
  if (!r.ok) throw new Error(failure(r));
  return r.data;
}
