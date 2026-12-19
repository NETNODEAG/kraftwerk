import { useState } from "react";
import { kindOfKey, useArtifacts } from "./artifacts";
import { ViewHead } from "./rail";
import { fmtAgo, navigate, useFeatures } from "./shared";
import { LiveSignal } from "./signal";
import { t, locale } from "./i18n";
import { Button, EmptyState, ListRow, Loading, MenuItem, Popover, Tabs } from "./ui";

/** What the page lists, in the order of its filters: the things that are made and come back to. */
const MADE = ["presentations", "whiteboards", "vibeables", "boards", "knowledge"] as const;
type Made = (typeof MADE)[number];
/** None of a kind yet, by the kind. */
const NONE: Record<Made, string> = { presentations: t("No presentations yet."), whiteboards: t("No whiteboards yet."), vibeables: t("No apps yet."), boards: t("No boards yet."), knowledge: t("No knowledge yet.") };
/** The list shows this many until "show all". */
const FIRST = 40;

/**
 * Artifacts (`/?view=artifacts`, the sidebar's fourth button): what was made in the workspace and its projects —
 * slides, whiteboards, apps, boards, knowledge — as one list, the newest first, with the kinds as filters above it
 * (Lukas, 2026-12-17: one list and filters, not a section per kind). A row has the thing's glyph, alive as in
 * the list, says what kind it is and which project it is in, and opens the thing in the workpane, as a row of the
 * list does; what it is for is one click away (a deck has Present on its row). Chats, runs, tasks and what starts work (routines, workflows, skills) are not here: the list beside
 * it and Home's Start have them.
 */
export function ArtifactsView() {
  const features = useFeatures();
  const { all, loading, projectTitle } = useArtifacts({ kind: "workspace" });
  const [only, setOnly] = useState<Made | "all">("all");
  const [whole, setWhole] = useState(false);
  const on: Record<Made, boolean> = { presentations: features.presentations, whiteboards: features.whiteboards, vibeables: features.vibeables, boards: features.boards, knowledge: true };
  const kinds = MADE.filter((k) => on[k]);
  const made = all.filter((i) => (kinds as readonly string[]).includes(i.kind)).sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
  const filter = only !== "all" && kinds.includes(only) ? only : "all";
  const items = filter === "all" ? made : made.filter((i) => i.kind === filter);
  const shown = whole ? items : items.slice(0, FIRST);
  const labelOf = (k: Made): string => kindOfKey(`${k}:`)?.label ?? k;
  const newOf = (k: Made) => kindOfKey(`${k}:`);
  return (
    // places-view: laid out as the projects' and the agents' pages are (rail.tsx).
    <div data-view="artifacts" className="places-view mx-auto w-full max-w-[900px] px-7 pt-5 pb-10 phone:px-3">
      <ViewHead title={t("Artifacts")} count={loading ? undefined : made.length}>
        {filter !== "all" ? (
          <Button variant="quiet" size="sm" icon="add" href={newOf(filter)?.newHref} title={newOf(filter)?.newTitle}>
            {newOf(filter)?.add}
          </Button>
        ) : (
          <Popover
            align="end"
            closeOnMove
            trigger={({ open, toggle }) => (
              <Button variant="quiet" size="sm" icon="add" aria-haspopup="menu" aria-expanded={open} onClick={toggle}>
                {t("new")}
              </Button>
            )}
          >
            {(close) => (
              <div role="menu" aria-label={t("new artifact")} className="min-w-[200px] p-1">
                {kinds.map((k) => {
                  const meta = newOf(k);
                  return meta?.newHref ? <MenuItem key={k} icon={meta.icon} title={meta.one} onClick={() => (close(), navigate(meta.newHref!))} /> : null;
                })}
              </div>
            )}
          </Popover>
        )}
      </ViewHead>
      {/* The filters: every kind with how many there are; one picked shows only it. */}
      <Tabs
        bare
        label={t("filter the artifacts")}
        className="border-b border-line"
        value={filter}
        onChange={(id) => (setOnly(id), setWhole(false))}
        items={[{ id: "all" as const, label: t("All"), count: loading ? undefined : made.length }, ...kinds.map((k) => ({ id: k, label: labelOf(k), count: loading ? undefined : made.filter((i) => i.kind === k).length }))]}
      />
      {loading ? (
        <Loading />
      ) : items.length === 0 ? (
        <EmptyState className="py-8">{filter === "all" ? t("Nothing made yet.") : NONE[filter]}</EmptyState>
      ) : (
        <div className="flex flex-col gap-0.5 pt-2" role="list" aria-label={t("artifacts")}>
          {shown.map((i) => (
            <ListRow
              key={i.key}
              href={i.href}
              innerProps={{ "data-artifact": i.key, "data-kind": i.kind }}
              // The thing's glyph, as its row in the list has it (signal.tsx): alive while something goes on in it, the sweep when it changed.
              leading={<LiveSignal calm glyph={i.kind} state={i.signal} failed={i.broken} tone={i.broken ? "bad" : undefined} rest="idle" changed={i.updatedAt} size={24} className="text-fg-2" />}
              title={i.title}
              sub={[kindOfKey(i.key)?.one, i.project ? `📁 ${projectTitle(i.project) ?? i.project}` : undefined, i.sub, i.broken ? (i.brokenWhy ?? t("cannot be read")) : undefined].filter(Boolean).join(" · ") || undefined}
              meta={i.updatedAt ? <span title={new Date(i.updatedAt).toLocaleString(locale)}>{fmtAgo(i.updatedAt)}</span> : undefined}
              // What it is for, one click away (Lukas, 2026-12-17): a deck is shown. An app's row opens it running, a board's its columns.
              actionsAlways={i.kind === "presentations" && !!i.href}
              actions={
                i.kind === "presentations" && i.href ? (
                  // deck-present: the tests present a deck by it.
                  <Button size="sm" variant="quiet" icon="play_arrow" href={`${i.href}/present`} className="deck-present" title={t("present the slides")}>
                    {t("Present")}
                  </Button>
                ) : undefined
              }
            />
          ))}
          {items.length > shown.length && (
            <Button variant="quiet" size="sm" className="self-start" onClick={() => setWhole(true)}>
              {t("show all {n}", { n: items.length })}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
