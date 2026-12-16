import { useState } from "react";
import { kindOfKey, useArtifacts, type Item } from "./artifacts";
import { ViewHead } from "./rail";
import { fmtAgo, useFeatures } from "./shared";
import { LiveSignal, Signal } from "./signal";
import { Button, EmptyState, Eyebrow, ListRow, Loading } from "./ui";

/** What the page lists, in its order: the things that are made and come back to. */
const MADE = ["presentations", "vibeables", "boards", "knowledge"] as const;
type Made = (typeof MADE)[number];
/** A kind shows this many until "show all". */
const FIRST = 6;

/**
 * Artifacts (`/?view=artifacts`, the sidebar's fourth button): what was made in the workspace and its projects —
 * slides, apps, boards, knowledge — a section per kind, the newest first, each row saying which project it is in.
 * A row has the thing's glyph, alive as in the list, and opens the thing in the workpane, as a row of the list does. Chats, runs, tasks and what starts work
 * (routines, workflows, skills) are not here: the list beside it and Home's Start have them.
 */
export function ArtifactsView() {
  const features = useFeatures();
  const { all, loading, projectTitle } = useArtifacts({ kind: "workspace" });
  const [whole, setWhole] = useState<Partial<Record<Made, boolean>>>({});
  const on: Record<Made, boolean> = { presentations: features.presentations, vibeables: features.vibeables, boards: features.boards, knowledge: true };
  const kinds = MADE.filter((k) => on[k]);
  const of = (k: Made): Item[] => all.filter((i) => i.kind === k);
  const total = kinds.reduce((n, k) => n + of(k).length, 0);
  return (
    // places-view: laid out as the projects' and the agents' pages are (rail.tsx).
    <div data-view="artifacts" className="places-view mx-auto w-full max-w-[900px] px-7 pt-5 pb-10 max-[800px]:px-3">
      <ViewHead title="Artifacts" count={loading ? undefined : total} />
      {loading ? (
        <Loading />
      ) : (
        <div className="flex flex-col gap-6">
          {kinds.map((k) => {
            const meta = kindOfKey(`${k}:`);
            const items = of(k);
            const shown = whole[k] ? items : items.slice(0, FIRST);
            return (
              <section key={k} data-kind={k} aria-label={meta?.label ?? k}>
                <header className="flex items-center gap-2 border-b border-line pb-1.5">
                  <Signal glyph={k} state="idle" bare tone="ink" size={18} />
                  <Eyebrow className="text-fg">{meta?.label ?? k}</Eyebrow>
                  <span className="text-xs tabular-nums text-fg-2">{items.length}</span>
                  <span className="flex-1" />
                  {meta && (
                    <Button variant="quiet" size="sm" icon="add" href={meta.newHref} title={meta.newTitle}>
                      new
                    </Button>
                  )}
                </header>
                {items.length === 0 ? (
                  <EmptyState className="py-5">None yet.</EmptyState>
                ) : (
                  <div className="flex flex-col gap-0.5 pt-1.5">
                    {shown.map((i) => (
                      <ListRow
                        key={i.key}
                        href={i.href}
                        innerProps={{ "data-artifact": i.key }}
                        // The thing's glyph, as its row in the list has it (signal.tsx): alive while something goes on in it, the sweep when it changed.
                        leading={<LiveSignal calm glyph={i.kind} state={i.signal} failed={i.broken} tone={i.broken ? "bad" : undefined} rest="idle" changed={i.updatedAt} size={24} className="text-fg-2" />}
                        title={i.title}
                        sub={[i.project ? `📁 ${projectTitle(i.project) ?? i.project}` : undefined, i.sub, i.broken ? (i.brokenWhy ?? "cannot be read") : undefined].filter(Boolean).join(" · ") || undefined}
                        meta={i.updatedAt ? <span title={new Date(i.updatedAt).toLocaleString()}>{fmtAgo(i.updatedAt)}</span> : undefined}
                      />
                    ))}
                    {items.length > shown.length && (
                      <Button variant="quiet" size="sm" className="self-start" onClick={() => setWhole((w) => ({ ...w, [k]: true }))}>
                        show all {items.length}
                      </Button>
                    )}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
