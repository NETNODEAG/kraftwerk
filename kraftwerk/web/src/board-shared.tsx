import { NO_HTML, safeHtml, type SafeHtml } from "./safe-html";
import { marked } from "marked";
import { lazy } from "react";
import { linkRefs } from "./refs";
import { fmtAgo } from "./shared";
import { locale, t } from "./i18n";
import type { Column, TaskSummary } from "./types";

export const DocEditor = lazy(() => import("./editor").then((m) => ({ default: m.DocEditor })));
export const editorHelpers = () => import("./editor");

/** Where a board is: in a project, or at the workspace level. */
export interface BoardAt {
  project?: string;
  board: string;
}

/** An agent's name where there is little room: "Kai" of "Kai - Kraftwerk Architect". */
export const shortName = (name: string): string => name.split(/\s+[-–—]\s+/)[0] || name;

export const enc = encodeURIComponent;
/** The `?project=` a project's board needs on every call. */
export const queryOf = (project?: string) => (project ? { project } : {});
export const boardHref = (at: BoardAt): string => (at.project ? `/projects/${enc(at.project)}/boards/${enc(at.board)}` : `/boards/${enc(at.board)}`);
export const taskHref = (at: BoardAt, task: string): string => `${boardHref(at)}/${enc(task)}`;

export const byOrder = (a: TaskSummary, b: TaskSummary) => a.order - b.order || a.number - b.number;
export const render = (md: string): SafeHtml => (md.trim() ? linkRefs(safeHtml(marked.parse(md, { async: false }) as string)) : NO_HTML);
/** One line of a description (a step of its checklist) as it reads. */
export const renderInline = (md: string): SafeHtml => linkRefs(safeHtml(marked.parseInline(md, { async: false }) as string));
export const today = (): string => new Date().toISOString().slice(0, 10);
/** When something was, said the short way: "3h ago" within the week, the day after that. */
export const whenOf = (at: number, now: number): string => (now - at < 7 * 86400e3 ? fmtAgo(new Date(at).toISOString()) : t("on {day}", { day: dayOf(at) }));
/** A day as a stage of the task's way names it: "6 Dec". */
export const dayOf = (at: number): string => new Date(at).toLocaleDateString(locale, { day: "numeric", month: "short" });
/** What a chat that is to work on a task is told first: which task, and how to read it; then what the user added. */
export const workText = (t: { number: number; title: string; slug: string }, at: BoardAt, extra = ""): string => {
  const show = `npx kraftwerk tasks show ${t.number}${at.project ? ` --project ${at.project}` : ""} --board ${at.board}`;
  return `Work on task ${t.number} ${t.title} (task:${t.slug} on board ${at.board}): read it with \`${show}\`${extra ? `\n\n${extra}` : ""}`;
};
/** The first finished column — the same rule as the server's. */
export const doneColumn = (columns: Column[]): Column | undefined => columns.find((c) => c.done);

/** A person assignee (`human:<handle>`) reads as its handle; an agent slug stays as it is. */
export const assigneeLabel = (a: string): string => (a.startsWith("human:") ? a.slice("human:".length) : a);
