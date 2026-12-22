import { useState } from "react";
import { kindOfKey, useArtifacts } from "./artifacts";
import { fmtAgo, navigate, useFeatures } from "./shared";
import { LiveSignal } from "./signal";
import { t, locale } from "./i18n";
import { Button, ListPage, ListRow, MenuItem, Popover, ProjectName, SubLine } from "./ui";

/** What the page lists, in the order of its filters: the things that are made and come back to. */
const MADE = ["presentations", "whiteboards", "vibeables", "boards", "knowledge", "repos"] as const;
type Made = (typeof MADE)[number];
/** None of a kind yet, by the kind. */
const NONE: Record<Made, string> = { presentations: t("No presentations yet."), whiteboards: t("No whiteboards yet."), vibeables: t("No apps yet."), boards: t("No boards yet."), knowledge: t("No knowledge yet."), repos: t("No repositories yet.") };
/** The list shows this many until "show all". */
const FIRST = 40;

/**
 * Artifacts (`/?view=artifacts`, the sidebar's fourth button): what was made in the workspace and its projects —
 * slides, whiteboards, apps, boards, knowledge, and the repositories worked in (Lukas, 2026-12-22) — as one list, the newest first, with the kinds as filters above it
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
  const on: Record<Made, boolean> = { presentations: features.presentations, whiteboards: features.whiteboards, vibeables: features.vibeables, boards: features.boards, knowledge: true, repos: features.repos };
  const kinds = MADE.filter((k) => on[k]);
  const made = all.filter((i) => (kinds as readonly string[]).includes(i.kind)).sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
  const filter = only !== "all" && kinds.includes(only) ? only : "all";
  const items = filter === "all" ? made : made.filter((i) => i.kind === filter);
  const shown = whole ? items : items.slice(0, FIRST);
  const labelOf = (k: Made): string => kindOfKey(`${k}:`)?.label ?? k;
  const newOf = (k: Made) => kindOfKey(`${k}:`);
  return (
    <ListPage
      view="artifacts"
      label={t("Artifacts")}
      role="list"
      count={loading ? undefined : made.length}
      actions={
        filter !== "all" ? (
          <Button variant="quiet" size="sm" icon="add" href={newOf(filter)?.newHref} title={newOf(filter)?.newTitle}>
            {newOf(filter)?.add}
          </Button>
        ) : (
          <Popover
            align="end"
            closeOnMove
            trigger={({ open, toggle }) => (
              <Button variant="quiet" size="sm" icon="add" aria-haspopup="menu" aria-expanded={open} onClick={toggle}>
                {t("New")}
              </Button>
            )}
          >
            {(close) => (
              <div role="menu" aria-label={t("New artifact")} className="min-w-[200px] p-1">
                {kinds.map((k) => {
                  const meta = newOf(k);
                  return meta?.newHref ? <MenuItem key={k} icon={meta.icon} title={meta.one} onClick={() => (close(), navigate(meta.newHref!))} /> : null;
                })}
              </div>
            )}
          </Popover>
        )
      }
      filters={{
        label: t("Filter the artifacts"),
        value: filter,
        onChange: (id) => (setOnly(id), setWhole(false)),
        // Every kind with how many there are; one picked shows only it.
        items: [{ id: "all" as const, label: t("All"), count: loading ? undefined : made.length }, ...kinds.map((k) => ({ id: k, label: labelOf(k), count: loading ? undefined : made.filter((i) => i.kind === k).length }))],
      }}
      loading={loading}
      empty={items.length === 0 ? (filter === "all" ? t("Nothing made yet.") : NONE[filter]) : undefined}
      more={items.length > shown.length && { label: t("Show all {n}", { n: items.length }), onClick: () => setWhole(true) }}
    >
      {shown.map((i) => (
        <ListRow
          key={i.key}
          href={i.href}
          innerProps={{ "data-artifact": i.key, "data-kind": i.kind }}
          // The thing's glyph, as its row in the list has it (signal.tsx): alive while something goes on in it, the sweep when it changed.
          leading={<LiveSignal calm glyph={i.kind} state={i.signal} failed={i.broken} tone={i.broken ? "bad" : undefined} rest="idle" changed={i.updatedAt} size={24} className="text-fg-2" />}
          title={i.title}
          sub={<SubLine parts={[kindOfKey(i.key)?.one, i.project && <ProjectName>{projectTitle(i.project) ?? i.project}</ProjectName>, i.sub, i.broken && (i.brokenWhy ?? t("cannot be read"))]} />}
          meta={i.updatedAt ? <span title={new Date(i.updatedAt).toLocaleString(locale)}>{fmtAgo(i.updatedAt)}</span> : undefined}
          // What it is for, one click away (Lukas, 2026-12-17): a deck is shown. An app's row opens it running, a board's its columns.
          actionsAlways={i.kind === "presentations" && !!i.href}
          actions={
            i.kind === "presentations" && i.href ? (
              // deck-present: the tests present a deck by it.
              <Button size="sm" variant="quiet" icon="play_arrow" href={`${i.href}/present`} className="deck-present" title={t("Present the slides")}>
                {t("Present")}
              </Button>
            ) : undefined
          }
        />
      ))}
    </ListPage>
  );
}
