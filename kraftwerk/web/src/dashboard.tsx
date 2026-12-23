import { useState } from "react";
import type { Agent, ChatMeta } from "./types";
import { Icon, fmtAgo, useHashPath } from "./shared";
import { attentionIcon, attentionLabel, nextItem, openAttention, ownerText, useAttention } from "./attention";
import { Button, cn, ListRow, Panel, ProjectName } from "./ui";
import { ACTIVITY_KEY, parsePlace, usePlace } from "./place";
import { t } from "./i18n";

/** Home under its composer (`DashboardScreen`): what needs you, and the way to what happened (`ActivityView`, activity.tsx). */

export function chatHref(c: ChatMeta): string {
  if (c.scope.kind === "project") return `/projects/${c.scope.slug}/chat/${c.id}`;
  return c.scope.kind === "agent" ? `/agents/${c.scope.slug}/chat/${c.id}` : `/agents/chats/${c.id}`;
}

/** A chat alone in the workpane, what was beside it closed: in the columns as they are (`columns`), if they have it, else at its own address. */
export function chatAlone(id: string, columns: string, meta?: ChatMeta): string {
  const cols = parsePlace(columns);
  if (cols.chatId === id) return cols.href({ kind: cols.kind });
  return meta ? chatHref(meta) : `/agents/chats/${id}`;
}

/** Whose a chat is, the way a person says it: "🐻 Max", "🎩 Ralv". A project's own chat is its assistant's: the caller says so. */
export function chatOwner(c: ChatMeta, agents: Agent[]): string {
  switch (c.scope.kind) {
    case "agent": {
      const slug = c.scope.slug;
      const a = agents.find((m) => m.slug === slug);
      const who = a ? `${a.emoji || "🤖"} ${a.name}` : slug;
      return who;
    }
    case "run": return `⚙️ ${t("run {id}", { id: c.scope.runId })}`;
    case "knowledge": return c.scope.bundle ? `📚 ${c.scope.bundle}` : `📚 ${t("knowledge")}`;
    default: return "🎩 Ralv";
  }
}

/** What is open on Home; what happened is a page of its own (`ActivityView`), a link away. */
export function DashboardScreen() {
  const now = usePlace();
  return (
    <div className="w-full px-7 pt-6 pb-2 phone:px-3 phone:pt-3">
      <Today />
      <div className="flex justify-end">
        <Button variant="quiet" size="sm" href={now.href({ view: ACTIVITY_KEY, path: "/" })}>
          {t("All activity")} <Icon name="arrow_forward" className="ms-sm" />
        </Button>
      </div>
    </div>
  );
}

/* ---------- today ---------- */

/** So many rows of what needs you before the rest folds away. */
const NEEDS_SHOWN = 5;

/**
 * What needs you (the attention list, with "next"), and only while something does: an empty card told nobody
 * anything. Every row says whose it is first. What is in progress had a card of its own under it; the sidebar's
 * list leads with it, under "Now" (Lukas, 2026-12-22).
 */
function Today() {
  const waiting = useAttention() ?? [];
  const hash = useHashPath();
  const next = nextItem(waiting, hash);
  // The same thing from the same one is one row that says how often: a routine that fails every night is one problem.
  const [all, setAll] = useState(false);
  const same = new Map<string, { item: (typeof waiting)[number]; times: number }>();
  for (const i of waiting) {
    // An answer is owed to each request; only failures repeat.
    const key = i.kind === "failed" ? `${ownerText(i.owner)}\n${i.title}` : i.id;
    const g = same.get(key);
    if (g) g.times++;
    else same.set(key, { item: i, times: 1 });
  }
  const groups = [...same.values()];
  const shown = all ? groups : groups.slice(0, NEEDS_SHOWN);
  if (waiting.length === 0) return null;

  return (
    <div className="today mb-3.5 flex flex-col gap-3.5">
      <Panel
        className="today-section"
        title={t("Needs you")}
        count={waiting.length}
        actions={
          next && (
            <Button size="sm" onClick={() => openAttention(next)}>
              {t("Start")} <Icon name="arrow_forward" className="ms-sm" />
            </Button>
          )
        }
      >
        <div className="p-1.5">
          {shown.map(({ item: i, times }) => (
            <ListRow
              key={i.id}
              className="today-row waiting"
              onClick={() => openAttention(i)}
              leading={<Icon name={attentionIcon(i.kind)} className={cn("ms-sm", i.kind === "failed" && "text-bad")} />}
              over={i.owner.project ? <ProjectName>{ownerText(i.owner)}</ProjectName> : ownerText(i.owner)}
              title={i.title}
              titleExtra={times > 1 && <span className="flex-none text-xs tabular-nums text-fg-2" title={t("The same, {n} times", { n: times })}>×{times}</span>}
              meta={`${attentionLabel(i.kind)} · ${fmtAgo(i.since)}`}
            />
          ))}
          {groups.length > shown.length && (
            <Button variant="quiet" size="sm" className="mt-1 ml-1" onClick={() => setAll(true)}>
              {t("Show {n} more", { n: groups.length - shown.length })}
            </Button>
          )}
        </div>
      </Panel>
    </div>
  );
}
