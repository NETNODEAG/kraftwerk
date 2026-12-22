import { useState } from "react";
import { useApi, type ApiResult } from "./api";
import { fmtAgo, Link } from "./shared";
import { Button, Tag, Tr, TitleCell, AdminList } from "./ui";
import { t, tn } from "./i18n";

type Board = ApiResult<"boards.list">["boards"][number];
type Task = ApiResult<"tasks.list">["tasks"][number];

const enc = encodeURIComponent;
const keyOf = (at: { project?: string; board: string }) => `${at.project ?? ""}:${at.board}`;

/**
 * Every board of the workspace on one page (#/settings/boards): the
 * workspace's own and each project's, with how many tasks it holds, how
 * many are still open or wait for review, and when it last changed — the
 * admin's view. A row opens the board.
 */
export function BoardsAdmin() {
  const data = useApi("boards.list", { query: { all: "1" } }, { interval: 30_000 });
  const tasks = useApi("tasks.list", {}, { interval: 30_000 });
  const projects = useApi("projects.list", {}, { interval: 60_000 });
  const [q, setQ] = useState("");

  const all = data?.boards ?? [];
  const title = (slug: string) => projects?.projects.find((p) => p.slug === slug)?.title ?? slug;
  const needle = q.trim().toLowerCase();
  const shown = all
    .filter((b) => !needle || [b.title, b.board, b.project, b.project && title(b.project)].some((v) => v?.toLowerCase().includes(needle)))
    // The workspace's own first, then each project's, by title.
    .sort((a, b) => (a.project ?? "").localeCompare(b.project ?? "") || a.title.localeCompare(b.title));
  const total = all.reduce((n, b) => n + b.tasks, 0);
  const byBoard = new Map<string, Task[]>();
  for (const t of tasks?.tasks ?? []) byBoard.set(keyOf(t), [...(byBoard.get(keyOf(t)) ?? []), t]);

  return (
    <AdminList
      icon="view_kanban"
      title={t("Boards")}
      sub={data ? `${tn(all.length, "{n} board", "{n} boards")} · ${tn(total, "{n} task", "{n} tasks")}` : undefined}
      filterLabel={t("Filter boards")}
      q={q}
      onQ={setQ}
      action={<Button variant="primary" size="sm" icon="add" href="/boards/new">{t("New board")}</Button>}
      loading={!data}
      total={all.length}
      shown={shown.length}
      empty={t("No boards yet. Create the first one with \"new board\".")}
      noMatch={t("No board matches \"{q}\".", { q })}
      name="boards-admin"
      columns={[t("Board"), t("Project"), t("Tasks"), t("Open@@tasks still open"), t("Changed")]}
    >
      {shown.map((b) => (
        <Row key={keyOf(b)} b={b} tasks={tasks ? (byBoard.get(keyOf(b)) ?? []) : undefined} projectTitle={b.project ? title(b.project) : undefined} />
      ))}
    </AdminList>
  );
}

function Row({ b, tasks, projectTitle }: { b: Board; tasks?: Task[]; projectTitle?: string }) {
  const href = b.project ? `/projects/${enc(b.project)}/boards/${enc(b.board)}` : `/boards/${enc(b.board)}`;
  const done = new Set(b.columns.filter((c) => c.done).map((c) => c.slug));
  const review = new Set(b.columns.filter((c) => c.review).map((c) => c.slug));
  const open = tasks?.filter((t) => !done.has(t.status));
  const inReview = tasks?.filter((t) => review.has(t.status)).length ?? 0;
  const stale = tasks?.filter((t) => t.stale).length ?? 0;
  return (
    <Tr data-board={keyOf(b)}>
      <TitleCell href={href} title={b.title} tags={b.configError && <Tag tone="bad" title={b.configError}>{t("error")}</Tag>} sub={b.columns.map((c) => c.label).join(" · ") || b.board} />
      <td className="whitespace-nowrap text-fg-2">
        {b.project ? <Link href={`/projects/${enc(b.project)}`}>{projectTitle}</Link> : "—"}
      </td>
      <td className="whitespace-nowrap text-fg-2 tabular-nums">{tasks ? tasks.length : b.tasks}</td>
      <td className="whitespace-nowrap text-xs text-fg-2">
        {!open ? (
          ""
        ) : open.length === 0 ? (
          "—"
        ) : (
          <>
            {t("{n} open", { n: open.length })}
            {inReview > 0 && <div><Tag tone="ask" title={t("Tasks in a review column: they wait for a human")}>{t("{n} in review", { n: inReview })}</Tag></div>}
            {stale > 0 && <div title={t("Assigned, in a work column, and nothing logged for a while")}>{t("{n} stale", { n: stale })}</div>}
          </>
        )}
      </td>
      <td className="whitespace-nowrap text-xs text-fg-2" title={b.updatedAt}>{fmtAgo(b.updatedAt)}</td>
    </Tr>
  );
}
