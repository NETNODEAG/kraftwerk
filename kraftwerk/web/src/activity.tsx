import { useState, type ReactNode } from "react";
import { dayOf, kindOfKey, useArtifacts, type Item, type Kind } from "./artifacts";
import { DAY } from "./artifacts-list";
import { fmtAgo } from "./shared";
import { LiveSignal } from "./signal";
import { locale, t } from "./i18n";
import { Eyebrow, ListPage, ListRow, ProjectName, SubLine } from "./ui";

/** The filters: what each one shows. What starts work (routines, workflows, skills) and what only holds it (boards, repositories) is no event of its own. */
const FILTERS: { id: string; label: string; kinds: readonly Kind[] }[] = [
  { id: "chats", label: t("Chats"), kinds: ["chats"] },
  { id: "runs", label: t("Workflow runs"), kinds: ["runs"] },
  { id: "tasks", label: t("Tasks"), kinds: ["tasks"] },
  { id: "made", label: t("Artifacts"), kinds: ["presentations", "whiteboards", "vibeables", "knowledge"] },
];
const SHOWN = new Set(FILTERS.flatMap((f) => f.kinds));
/** So many rows, and as many more with each press. */
const PAGE = 50;

/** The divider a row stands under: the list's own as far as they tell days apart, then the month. */
const divider = (i: Item): string => {
  const day = dayOf(i);
  return day === "Older" ? new Date(i.updatedAt!).toLocaleString(locale, { month: "long", year: "numeric" }) : DAY[day];
};

/**
 * Activity (`/?view=activity`): everything that happened in the workspace, the newest first — the sidebar's list
 * with room, and to its very beginning. The list ends after yesterday and "Show older" leads here (Lukas,
 * 2026-12-22); what is going on leads, under the same dividers. A row says what the narrow list keeps in its
 * tooltip: whose it is and where it is filed. Nothing is folded: every chat of a routine and every run has its row.
 */
export function ActivityView() {
  const { all, loading, projectTitle } = useArtifacts({ kind: "workspace" });
  const [only, setOnly] = useState("all");
  const [q, setQ] = useState("");
  const [rows, setRows] = useState(PAGE);
  const rank = (i: Item) => (i.live === "waiting" ? 0 : i.live === "working" ? 1 : 2);
  const needle = q.trim().toLowerCase();
  // A task's line has its number (it is before the title here) and its board, which is often named as the project.
  const about = (i: Item): ReactNode[] =>
    i.kind === "tasks"
      ? [kindOfKey(i.key)?.one, ...new Set([projectTitle(i.project), ...(i.sub ?? "").split(" · ").filter((x) => x !== i.no)])]
      : [i.kind !== "chats" && kindOfKey(i.key)?.one, i.project && <ProjectName>{projectTitle(i.project) ?? i.project}</ProjectName>, i.sub];
  const words = (i: Item): string => [i.no, i.title, kindOfKey(i.key)?.one, i.project && (projectTitle(i.project) ?? i.project), i.sub].filter(Boolean).join(" ");
  const found = all
    .filter((i) => SHOWN.has(i.kind) && !!i.updatedAt && (!needle || words(i).toLowerCase().includes(needle)))
    .sort((a, b) => rank(a) - rank(b) || b.updatedAt!.localeCompare(a.updatedAt!));
  const failed = found.filter((i) => i.broken);
  const of = (id: string): Item[] => (id === "all" ? found : id === "failed" ? failed : found.filter((i) => FILTERS.find((f) => f.id === id)?.kinds.includes(i.kind)));
  // A kind there is none of has no filter, unless it is the one picked (a search may leave it empty).
  const tabs = [{ id: "all", label: t("All") }, ...FILTERS, { id: "failed", label: t("Failed") }].map(({ id, label }) => ({ id, label, count: loading ? undefined : of(id).length })).filter((x) => x.id === "all" || x.id === only || !!x.count);
  const items = of(only);
  const shown = items.slice(0, rows);
  return (
    <ListPage
      view="activity"
      // activity-feed: the tests find the page by it.
      className="activity-feed"
      label={t("Activity")}
      role="list"
      search={{ value: q, onChange: (v) => (setQ(v), setRows(PAGE)), label: t("Search the activity"), placeholder: t("Title, project, agent…") }}
      filters={{ label: t("Filter the activity"), value: only, onChange: (id) => (setOnly(id), setRows(PAGE)), items: tabs }}
      loading={loading}
      empty={items.length > 0 ? undefined : needle ? t("Nothing matches “{q}”.", { q: q.trim() }) : t("Nothing yet — run a workflow or start a chat")}
      more={items.length > shown.length && { label: t("Show {n} more", { n: Math.min(PAGE, items.length - shown.length) }), onClick: () => setRows(rows + PAGE) }}
    >
      {shown.map((i, n) => {
        const head = divider(i);
        return (
          <div key={i.key} role="listitem">
            {/* activity-day: the tests read the dividers by it. */}
            {(n === 0 || divider(shown[n - 1]) !== head) && <Eyebrow className="activity-day block px-2.5 pt-5 pb-1">{head}</Eyebrow>}
            <ListRow
              href={i.href}
              innerProps={{ "data-activity": i.key }}
              leading={<LiveSignal calm glyph={i.kind} state={i.signal} progress={i.progress} failed={i.broken} tone={i.broken ? "bad" : undefined} rest="idle" size={24} className="text-fg-2" />}
              title={`${i.no ? `${i.no} ` : ""}${i.title}`}
              sub={about(i).some(Boolean) ? <SubLine parts={about(i)} /> : undefined}
              meta={
                <span className={i.live === "waiting" ? "text-accent" : i.broken ? "text-bad" : undefined} title={new Date(i.updatedAt!).toLocaleString(locale)}>
                  {i.plain ? <span className="sr-only">{i.when}</span> : (i.live || i.broken) && i.when ? i.when : fmtAgo(i.updatedAt!)}
                </span>
              }
            />
          </div>
        );
      })}
    </ListPage>
  );
}
