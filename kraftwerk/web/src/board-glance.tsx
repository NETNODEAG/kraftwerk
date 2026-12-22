import { useEffect, useState, type DragEvent } from "react";
import { api, failure, useApi } from "./api";
import { startChat, useOpen } from "./chat-card";
import { Icon, Link, useFeatures } from "./shared";
import { Badge, Button, cn, Eyebrow, IconButton, ListRow, Notice } from "./ui";
import type { Column, TaskSummary } from "./types";
import { t, tn } from "./i18n";
import { NewTaskModal, TaskCard, AddTask } from "./boards";
import { BoardAt, queryOf, byOrder, boardHref, taskHref, assigneeLabel, doneColumn, enc, workText } from "./board-shared";

/**
 * The context column's glance at a board. The board row first (title, the
 * review badge, how many tasks); then the pipeline — every column as a pill
 * with its count, so the shape of the board is one line, the busy columns in
 * ink and the empty ones faint; then only the columns that hold something,
 * each task a card with its number, title, agent and due date. Empty columns
 * take no vertical space: with one task on the board, that task is what
 * you see. Everything links into the board.
 */
export function BoardGlance({ project, board }: BoardAt) {
  const at: BoardAt = { project, board };
  const data = useApi("boards.get", { board, query: queryOf(project) }, { interval: 10_000 });
  const agents = useApi("agents.list", {}, { interval: 60_000 });
  const [adding, setAdding] = useState(false);
  if (!data) return null;
  const known = new Set(data.columns.map((c) => c.slug));
  const lanes = [...data.columns, ...(data.items.some((t) => !known.has(t.status)) ? [{ slug: "", label: t("No column") } as Column] : [])];
  const groups = lanes.map((c) => ({ col: c, tasks: data.items.filter((t) => (c.slug ? t.status === c.slug : !known.has(t.status))).sort(byOrder) }));
  const who = (slug: string) => (agents?.agents ?? []).find((a) => a.slug === slug);
  const n = data.tasks;
  return (
    <section className="flex flex-col gap-2.5 pb-3" aria-label={t("Board {title}", { title: data.title })}>
      {adding && <NewTaskModal at={at} columns={data.columns} agents={agents?.agents ?? []} onClose={() => setAdding(false)} />}
      <ListRow
        href={boardHref(at)}
        size="sm"
        leading={<Icon name="view_kanban" className="ms-sm" />}
        title={data.title}
        titleExtra={<Badge n={data.review} title={t("Waiting for review")} />}
        meta={n === 0 ? t("empty") : tn(n, "{n} task", "{n} tasks")}
      />
      <div className="flex items-center gap-2 px-2.5">
        <Button size="sm" icon="add" onClick={() => setAdding(true)}>
          {t("New task")}
        </Button>
        {n === 0 && <span className="text-xs text-fg-2">{t("Nothing on the board yet.")}</span>}
      </div>
      {/* The board itself, small: its columns side by side, left to right, scrolling sideways. */}
      <div className="board-glance flex gap-2 overflow-x-auto px-2.5 pb-1" aria-label={t("Columns")}>
        {groups.map(({ col: c, tasks }) => {
          const over = c.limit !== undefined && tasks.length > c.limit;
          const max = c.done ? 3 : 8;
          return (
            <div
              key={c.slug || "~"}
              role="group"
              aria-label={c.label}
              className={cn(
                "flex w-[168px] flex-none flex-col gap-1 rounded-card bg-surface-2 p-1.5",
                c.review && tasks.length > 0 && "bg-ask-soft",
                over && "bg-bad-soft",
              )}
            >
              <Link
                href={boardHref(at)}
                title={c.limit !== undefined ? t("{column}: {n} of {limit}", { column: c.label, n: tasks.length, limit: c.limit }) : `${c.label}: ${tasks.length}`}
                className="flex items-baseline gap-1.5 px-1 pt-0.5 pb-1 no-underline"
              >
                <Eyebrow className={cn("truncate", c.review && "text-on-ask-soft", over && "text-on-bad-soft")}>{c.label}</Eyebrow>
                <span className="text-2xs tabular-nums text-fg-2">
                  {tasks.length}
                  {c.limit !== undefined ? `/${c.limit}` : ""}
                </span>
              </Link>
              {tasks.slice(0, max).map((t) => {
                const a = t.assignee ? who(t.assignee) : undefined;
                return (
                  <Link
                    key={t.slug}
                    href={taskHref(at, t.slug)}
                    title={t.title}
                    className={cn("flex min-w-0 flex-col gap-1 rounded-control border border-line bg-surface px-2 py-1.5 text-xs text-fg no-underline transition-colors hover:border-accent", c.done && "opacity-70")}
                  >
                    <span className="line-clamp-2 font-medium">{t.title}</span>
                    <span className="flex items-center gap-1.5 text-2xs text-fg-2">
                      <span className="font-mono">#{t.number}</span>
                      {t.due && <span className="tabular-nums">{t.due.slice(5)}</span>}
                      {t.stale && <Icon name="hourglass_bottom" className="ms-sm text-[13px] text-on-ask-soft" />}
                      {t.assignee && (
                        <span className="ml-auto" title={a ? `${a.name} (${t.assignee})` : t.assignee}>
                          {a?.emoji ? a.emoji : assigneeLabel(t.assignee)}
                        </span>
                      )}
                    </span>
                  </Link>
                );
              })}
              {tasks.length > max && (
                <Link href={boardHref(at)} className="px-1 text-2xs text-fg-2 no-underline hover:text-fg">
                  {t("{n} more", { n: tasks.length - max })}
                </Link>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/* ---------- a project's boards on its home ---------- */

/** A column of a board on a project's home shows this many cards; a finished one this many titles. */
const HOME_CARDS = 6;
const HOME_DONE = 5;

/**
 * The boards of a project on its home, under the composer: its own, and the workspace boards linked to it. Each
 * is the board itself, to act on without going there (Lukas, 2026-12-16): its columns with their cards, a card
 * dragged from one to the next, and on every card the one thing that moves it on — approve what waits for your
 * review, start an agent on what nobody works on, open the chat of what is worked on — and the step to the next
 * column. A task is added in the first column, or with all its fields from the head. The card's title opens the
 * task on its board. What is finished needs nothing: its column is a narrow list of titles, and still takes a drop.
 */
export function ProjectBoards({ slug }: { slug: string }) {
  const features = useFeatures();
  const list = useApi("boards.list", features.boards ? { query: { all: "1" } } : null, { interval: 30_000 });
  const mine = (list?.boards ?? []).filter((b) => b.project === slug || (!b.project && !b.cloud && b.projects?.includes(slug)));
  if (mine.length === 0) return null;
  return (
    <>
      {mine.map((b) => (
        <HomeBoard key={`${b.project ?? ""}/${b.board}`} at={{ project: b.project, board: b.board }} home={slug} />
      ))}
    </>
  );
}

function HomeBoard({ at, home }: { at: BoardAt; /** The project whose home this is: a chat started here is filed in it. */ home: string }) {
  const query = queryOf(at.project);
  const data = useApi("boards.get", { board: at.board, query }, { interval: 5000 });
  const agents = useApi("agents.list", {}, { interval: 60_000 })?.agents ?? [];
  const chats = useApi("chats.list", {}, { interval: 15_000 })?.chats ?? [];
  const open = useOpen();
  // The server's items, with a move shown at once; the next push takes over.
  const [local, setLocal] = useState<TaskSummary[] | null>(null);
  const serverKey = JSON.stringify(data?.items ?? null);
  useEffect(() => setLocal(null), [serverKey]);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  if (!data) return null;
  const items = local ?? data.items;
  const columns = data.columns;
  const done = doneColumn(columns);
  const who = (a?: string) => (a ? agents.find((x) => x.slug === a) : undefined);
  /** The chat that works on a task, the one active last. */
  const chatOf = (t: TaskSummary) => chats.find((c) => (c.task ?? (c.scope.kind === "agent" ? c.scope.task : undefined)) === t.ref);
  const chatHref = (c: (typeof chats)[number]): string =>
    c.scope.kind === "project" ? `/projects/${enc(c.scope.slug)}/chat/${c.id}` : c.scope.kind === "agent" ? `/agents/${enc(c.scope.slug)}/chat/${c.id}` : `/agents/chats/${c.id}`;

  const move = async (t: TaskSummary, status: string) => {
    if (!status || t.status === status) return;
    // At the end of its new column, as the server puts it.
    setLocal(items.map((x) => (x.slug === t.slug ? { ...x, status, order: Number.MAX_SAFE_INTEGER } : x)));
    setError("");
    const r = await api.request("tasks.move", { board: at.board, task: t.slug, query, body: { status } });
    if (!r.ok) {
      setError(failure(r));
      setLocal(null);
    }
  };
  /** A chat that works on the task, in this project: with the agent the task is assigned to, else the project's assistant. */
  const start = async (t: TaskSummary) => {
    if (busy) return;
    setBusy(t.slug);
    setError("");
    const r = await startChat({ who: who(t.assignee)?.slug, project: home, task: t.ref, text: workText(t, at) });
    setBusy(null);
    if ("error" in r) return setError(r.error);
    open(r.href);
  };

  const n = data.tasks;
  return (
    // project-board: the tests act on a project's board on its home by it.
    <section className="project-board flex flex-col gap-2" aria-label={t("Board {title}", { title: data.title })} data-board={at.board}>
      {adding && <NewTaskModal at={at} columns={columns} agents={agents} onClose={() => setAdding(false)} />}
      <header className="flex flex-wrap items-center gap-2 px-3">
        <Link href={boardHref(at)} className="flex min-w-0 items-center gap-1.5 text-sm font-medium text-fg-2 no-underline hover:text-fg" title={t("The board: its columns, with room")}>
          <Icon name="view_kanban" className="ms-sm" />
          <span className="truncate">{data.title}</span>
        </Link>
        <Badge n={data.review} title={t("Waiting for your review")} />
        <span className="text-xs tabular-nums text-fg-2">{n === 0 ? t("empty") : tn(n, "{n} task", "{n} tasks")}</span>
        <span className="flex-1" />
        <Button size="sm" variant="quiet" icon="add" onClick={() => setAdding(true)}>
          {t("New task")}
        </Button>
        <Button size="sm" variant="quiet" icon="open_in_full" href={boardHref(at)}>
          {t("Open board")}
        </Button>
      </header>
      {error && <Notice tone="bad">{error}</Notice>}
      <div className="flex gap-2 overflow-x-auto px-1 pb-1" aria-label={t("Columns")}>
        {columns.map((col, i) => {
          const tasks = items.filter((t) => t.status === col.slug).sort(byOrder);
          const max = col.done ? HOME_DONE : HOME_CARDS;
          // The step on: not out of a review (that is approving it) and not out of what is finished.
          const next = !col.done && !col.review ? columns[i + 1] : undefined;
          return (
            <div
              key={col.slug}
              role="group"
              aria-label={col.label}
              data-column={col.slug}
              onDragOver={(e: DragEvent) => {
                if (!drag) return;
                e.preventDefault();
                setOver(col.slug);
              }}
              onDragLeave={() => setOver((o) => (o === col.slug ? null : o))}
              onDrop={(e: DragEvent) => {
                e.preventDefault();
                const t = items.find((x) => x.slug === drag);
                setDrag(null);
                setOver(null);
                if (t) void move(t, col.slug);
              }}
              className={cn(
                "flex flex-col gap-1.5 self-start rounded-card bg-surface-2 p-1.5 transition-shadow",
                col.done ? "w-[136px] flex-none" : tasks.length ? "min-w-[176px] max-w-[320px] flex-1 basis-0" : "w-[124px] flex-none",
                col.review && tasks.length > 0 && "bg-ask-soft",
                over === col.slug && "ring-2 ring-accent",
              )}
            >
              <div className="flex items-baseline gap-1.5 px-1 pt-0.5">
                <Eyebrow className={cn("truncate", col.review && tasks.length > 0 && "text-on-ask-soft")}>{col.label}</Eyebrow>
                <span className="text-2xs tabular-nums text-fg-2">
                  {tasks.length}
                  {col.limit !== undefined ? `/${col.limit}` : ""}
                </span>
              </div>
              {col.done &&
                tasks.slice(0, max).map((t) => (
                  <Link key={t.slug} href={taskHref(at, t.slug)} data-task={t.slug} title={t.title} className="flex items-center gap-1 rounded-control px-1 py-0.5 text-xs text-fg-2 no-underline hover:bg-surface hover:text-fg">
                    <Icon name="check" className="ms-sm flex-none text-[13px] text-ok" />
                    <span className="truncate">{t.title}</span>
                  </Link>
                ))}
              {!col.done && tasks.slice(0, max).map((task) => {
                const chat = chatOf(task);
                const agent = who(task.assignee);
                return (
                    <TaskCard
                      key={task.slug}
                      at={at}
                      task={task}
                      agent={agent ? { name: agent.name, emoji: agent.emoji ?? "" } : undefined}
                      dragging={drag === task.slug}
                      draggable
                      onDragStart={(e: DragEvent) => {
                        e.dataTransfer.effectAllowed = "move";
                        e.dataTransfer.setData("text/plain", task.slug);
                        setDrag(task.slug);
                      }}
                      onDragEnd={() => {
                        setDrag(null);
                        setOver(null);
                      }}
                      actions={
                          <>
                            {col.review && done && (
                              <Button size="sm" icon="check" onClick={() => void move(task, done.slug)} title={t("Approve: move to {column}", { column: done.label })}>
                                {t("Approve")}
                              </Button>
                            )}
                            {chat ? (
                              <Button size="sm" variant={col.review ? "quiet" : "secondary"} icon="forum" onClick={() => open(chatHref(chat))} title={chat.busy ? t("An agent is working on it: open its chat") : t("Open the chat that works on it")}>
                                {chat.busy ? t("Watch") : t("Open chat")}
                              </Button>
                            ) : (
                              !col.review && (
                                <Button size="sm" icon="play_arrow" disabled={busy === task.slug} onClick={() => void start(task)} title={agent ? t("Start a chat that works on it, with {name}", { name: agent.name }) : t("Start a chat that works on it, with the project's assistant")}>
                                  {t("Start")}
                                </Button>
                              )
                            )}
                            {next && <IconButton size="sm" icon="arrow_forward" label={t("Move to {column}", { column: next.label })} className="ml-auto" onClick={() => void move(task, next.slug)} />}
                          </>
                      }
                    />
                );
              })}
              {tasks.length > max && (
                <Link href={boardHref(at)} className="px-1 text-2xs text-fg-2 no-underline hover:text-fg">
                  {t("{n} more", { n: tasks.length - max })}
                </Link>
              )}
              {i === 0 && <AddTask at={at} status={col.slug} onError={setError} />}
            </div>
          );
        })}
      </div>
    </section>
  );
}
