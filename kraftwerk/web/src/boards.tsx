import { Fragment, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from "react";
import { api, failure, useApi } from "./api";
import { link } from "./about";
import { ChatThread } from "./chat";
import { OpenHere, chatIdOf } from "./chat-card";
import { AgentChat, useFocusChat } from "./focus-page";
import { useBack } from "./focus-bar";
import { Icon, Link, LocalNav, bringChat, navigate, setOwnTitle, useHashPath, type BoardUp } from "./shared";
import { Badge, Button, Checkbox, cn, Eyebrow, Field, FieldRow, FormStack, Hint, IconButton, Modal, Notice, PaneHead, Panel, Select, SideNote, Tag, TextArea, TextField, Loading, Segmented } from "./ui";
import type { Column, TaskSummary } from "./types";
import { TaskPage } from "./board-task";
import { t, tn } from "./i18n";
import { BoardAt, queryOf, byOrder, render, taskHref, boardHref, enc, assigneeLabel, shortName, today } from "./board-shared";
import { asHtml } from "./safe-html";

/**
 * Boards and tasks: the work of a project (or of the whole workspace) as
 * columns of cards, each task a folder with task.md, log.md and its files
 * (src/core/boards.ts). A board is columns side by side with the tasks
 * dragged between them; a task is its page: fields, the markdown in the
 * editor, its files and its log. A board is a place of the rail (rail.tsx):
 * a workspace board at #/boards/<board>, a project's under
 * #/projects/<slug>/boards/<board>, shown in the shell with the rail beside
 * it (`BoardPlace`); a task's address (…/<task>) is the board with that task
 * open beside its columns, never a page instead of the board.
 */

/* ---------- a board ---------- */

/** What a drop would do: into `status`, above `before` (null: at the end). */
type Over = { status: string; before: string | null };

/**
 * A board in the workpane: its columns where the chat is, and the task that is open on it (`task`,
 * the last part of the address) in a panel beside them — the board stays, a task never replaces it. With a task
 * open J and K (and the arrows, while the panel is not what is used) go down and up its column, so a column is
 * read through without going back to the board; Escape closes the task. The sidebar stays beside it, under the
 * place's name (the shell's title row).
 */
export function BoardPlace({ project, board, task, from }: BoardUp & { /** Where the shell's columns wait: the chat the board was opened from may be there. */ from: string }) {
  // Opened from a chat: that chat is in the panel, and the way back leads to it.
  const back = useBack(useHashPath(), from);
  const wayBack = back.chat ? <IconButton size="sm" icon="arrow_back" label={back.label} href={back.href} className="thing-back" /> : null;
  const at: BoardAt = { project, board };
  const query = queryOf(project);
  const data = useApi("boards.get", { board, query }, { interval: 5000 });
  // The agents, for the cards: an assignee shows as "🐻 Max", not a bare slug.
  const agents = useApi("agents.list", {}, { interval: 60_000 });
  const who = (slug: string) => (agents?.agents ?? []).find((a) => a.slug === slug);
  // The server's items, with a move shown at once; the next push takes over.
  const [local, setLocal] = useState<TaskSummary[] | null>(null);
  const serverKey = JSON.stringify(data?.items ?? null);
  useEffect(() => setLocal(null), [serverKey]);
  const items = local ?? data?.items ?? [];
  const [error, setError] = useState("");
  const [rules, setRules] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [q, setQ] = useState("");
  const [assignee, setAssignee] = useState("");
  const [tag, setTag] = useState("");
  /** null = the default: finished cards hidden when a done column holds more than 10. */
  const [showDone, setShowDone] = useState<boolean | null>(null);
  /** The chat about the board, in the panel beside the columns: asked for, a board is looked at first. An open task has the panel. */
  const [talking, setTalking] = useState(!!back.chat);
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<Over | null>(null);

  const columns = data?.columns ?? [];
  const known = new Set(columns.map((c) => c.slug));
  const orphans = items.filter((t) => !known.has(t.status));
  const lanes: { col: Column; tasks: TaskSummary[] }[] = [
    ...columns.map((col) => ({ col, tasks: items.filter((t) => t.status === col.slug).sort(byOrder) })),
    ...(orphans.length ? [{ col: { slug: "", label: t("No column") }, tasks: orphans.sort(byOrder) }] : []),
  ];
  const assignees = [...new Set(items.map((t) => t.assignee).filter((a): a is string => !!a))].sort();
  const tags = [...new Set(items.flatMap((t) => t.tags))].sort();
  const manyDone = lanes.some((l) => l.col.done && l.tasks.length > 10);
  const doneShown = showDone ?? !manyDone;
  const needle = q.trim().toLowerCase();
  const visible = (t: TaskSummary): boolean =>
    (!needle || `${t.title} ${t.slug} ${t.assignee ?? ""} ${t.tags.join(" ")}`.toLowerCase().includes(needle)) && (!assignee || t.assignee === assignee) && (!tag || t.tags.includes(tag));
  const filtering = !!needle || !!assignee || !!tag;
  const notes = useMemo(() => render(data?.notes ?? ""), [data?.notes]);
  /** What a column shows: its cards as filtered, none while the finished are hidden. */
  const shownIn = (l: { col: Column; tasks: TaskSummary[] }): TaskSummary[] => (l.col.done && !doneShown ? [] : l.tasks.filter(visible));

  // The task that is open (its folder name, or its bare number as the CLI and a cloud event name it), and its neighbours in the column.
  const openTask = task ? items.find((t) => t.slug === task || String(t.number) === task) : undefined;
  const openLane = openTask ? lanes.find((l) => l.tasks.includes(openTask)) : undefined;
  const around = openLane ? (shownIn(openLane).includes(openTask!) ? shownIn(openLane) : openLane.tasks) : [];
  const openIdx = openTask ? around.indexOf(openTask) : -1;
  const prev = openIdx > 0 ? around[openIdx - 1] : undefined;
  const next = openIdx >= 0 ? around[openIdx + 1] : undefined;
  // Up and down a column replace one another in the history: Back leaves the board, not the last sixteen tasks.
  const go = (t?: TaskSummary) => t && navigate(taskHref(at, t.slug), { replace: true });
  useEffect(() => {
    if (!task) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      // The keys belong to whatever is being typed in or is open over the board first.
      const el = e.target as HTMLElement | null;
      if (el?.closest?.("input, textarea, select, [contenteditable]:not([contenteditable=false])")) return;
      const over = document.querySelectorAll<HTMLElement>("[role=dialog], [role=menu], [aria-haspopup][aria-expanded=true]");
      if ([...over].some((x) => x.getClientRects().length > 0)) return;
      // Inside the task's panel the arrows scroll what is read there.
      const reading = !!el?.closest?.(".board-task");
      if (e.key === "Escape") navigate(boardHref(at));
      else if (e.key === "j" || (e.key === "ArrowDown" && !reading)) go(next);
      else if (e.key === "k" || (e.key === "ArrowUp" && !reading)) go(prev);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task, prev?.slug, next?.slug]);
  // The open task's card is in sight; a board opened with nothing picked starts where something waits for you.
  const lanesRef = useRef<HTMLDivElement>(null);
  const loaded = !!data;
  useEffect(() => {
    if (!loaded) return;
    const root = lanesRef.current;
    const el = openTask ? root?.querySelector<HTMLElement>(`[data-task="${CSS.escape(openTask.slug)}"]`) : !task ? root?.querySelector<HTMLElement>("[data-waiting]") : null;
    // The whole column first (sideways), then the card in it.
    el?.closest("section")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    el?.scrollIntoView({ block: "nearest", inline: "nearest" });
    // Gone to by key from a card: the keyboard's place goes along.
    if (openTask && root?.contains(document.activeElement)) el?.querySelector("a")?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, openTask?.slug]);
  // The tab names the board, and the task open on it first — not the chat in the task's panel.
  const projectTitle = useApi("projects.list", project ? {} : null, { interval: 60_000 })?.projects.find((x) => x.slug === project)?.title;
  const tabTitle = data ? [openTask ? `#${openTask.number} ${openTask.title}` : "", data.title, openTask ? "" : (projectTitle ?? "")].filter(Boolean).join(" · ") : "";
  useEffect(() => {
    setOwnTitle(tabTitle);
    return () => setOwnTitle("");
  }, [tabTitle]);

  const move = async (slug: string, status: string, before: string | null) => {
    const t = items.find((x) => x.slug === slug);
    if (!t || !status || before === slug) return;
    const lane = items.filter((x) => x.status === status && x.slug !== slug).sort(byOrder);
    const idx = before ? lane.findIndex((x) => x.slug === before) : -1;
    const next = [...lane];
    next.splice(idx < 0 ? lane.length : idx, 0, { ...t, status });
    // Onto its own place: nothing to do.
    if (t.status === status && next.map((x) => x.slug).join() === items.filter((x) => x.status === status).sort(byOrder).map((x) => x.slug).join()) return;
    const orders = new Map(next.map((x, i) => [x.slug, (i + 1) * 10]));
    setLocal(items.map((x) => (orders.has(x.slug) ? { ...x, status, order: orders.get(x.slug)! } : x)));
    setError("");
    const r = await api.request("tasks.move", { board, task: slug, query, body: { status, ...(before ? { before } : {}) } });
    if (!r.ok) {
      setError(failure(r));
      setLocal(null);
    }
  };
  const end = () => {
    setDrag(null);
    setOver(null);
  };
  /** The card: drags, and takes a drop above or below itself. */
  const cardProps = (t: TaskSummary, lane: TaskSummary[]) => ({
    draggable: true,
    onDragStart: (e: DragEvent) => {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", t.slug);
      setDrag(t.slug);
    },
    onDragEnd: end,
    onDragOver: (e: DragEvent) => {
      if (!drag || !t.status || !known.has(t.status)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "move";
      const r = e.currentTarget.getBoundingClientRect();
      const lower = e.clientY > r.top + r.height / 2;
      const i = lane.findIndex((x) => x.slug === t.slug);
      const before = lower ? (lane[i + 1]?.slug ?? null) : t.slug;
      if (over?.status !== t.status || over.before !== before) setOver({ status: t.status, before });
    },
    onDrop: (e: DragEvent) => {
      if (!drag || !over) return;
      e.preventDefault();
      e.stopPropagation();
      const { status, before } = over;
      end();
      void move(drag, status, before);
    },
  });
  /** The column's body: a drop at the end. */
  const laneProps = (col: Column) => ({
    onDragOver: (e: DragEvent) => {
      if (!drag || !col.slug) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      if (over?.status !== col.slug || over.before !== null) setOver({ status: col.slug, before: null });
    },
    onDrop: (e: DragEvent) => {
      if (!drag || !over) return;
      e.preventDefault();
      const { status, before } = over;
      end();
      void move(drag, status, before);
    },
  });
  const line = (status: string, before: string | null) =>
    drag && over && over.status === status && over.before === before ? (
      <div className="relative h-0" aria-hidden>
        <div className="absolute inset-x-1 -top-1 h-0.5 rounded-full bg-accent" />
      </div>
    ) : null;

  const remove = async () => {
    const r = await api.request("boards.delete", { board, query });
    if (!r.ok) return setError(failure(r));
    navigate(project ? `/projects/${enc(project)}` : "/", { replace: true });
  };

  if (!data)
    return (
      <section className="col-board" aria-label={t("Board")}>
        <div className="board-main">
          <Loading />
        </div>
      </section>
    );

  return (
    <section className="col-board" aria-label={t("Board {title}", { title: data.title })} data-board={board}>
    <div className="board-main">
      {/* The board's name as every pane has it (PaneHead): small, at the top. The board is not a framed pane, so no line under it. */}
      <PaneHead
        level={1}
        lead={!task && wayBack ? <>{wayBack}<Icon name="view_kanban" className="ms-sm flex-none text-fg-2" /></> : undefined}
        icon="view_kanban"
        title={data.title}
        className="flex-wrap border-b-0 px-0 py-0"
        after={
          <>
            <Tag title={t("Tasks on the board")}>{tn(data.tasks, "{n} task", "{n} tasks")}</Tag>
            <Badge n={data.review} title={t("Waiting for review")} />
            {data.agent && <Tag tone="accent" title={t("Tasks entering todo without an assignee go to this agent")}>→ {data.agent}</Tag>}
          </>
        }
      >
        {data.notes.trim() && (
          <Button size="sm" variant="quiet" icon={rules ? "expand_less" : "gavel"} aria-expanded={rules} onClick={() => setRules((v) => !v)}>
            {t("Rules")}
          </Button>
        )}
        {/* Not on a phone, where the panel is the open task's. */}
        <Button size="sm" variant={talking && !task ? "secondary" : "quiet"} icon="forum" aria-pressed={talking && !task} className="phone:hidden" title={talking && !task ? t("Hide the chat: the columns take the width") : t("A chat about this board, beside its columns")} onClick={() => (task ? (setTalking(true), navigate(boardHref(at))) : setTalking((v) => !v))}>
          {t("Chat")}
        </Button>
        <IconButton size="sm" icon="settings" label={t("Board settings: columns, default agent, rules")} href={`${boardHref(at)}/settings`} />
        {!project &&
          (confirmRemove ? (
            <>
              <Button size="sm" variant="danger" onClick={() => void remove()}>{t("Move to trash")}</Button>
              <Button size="sm" variant="quiet" onClick={() => setConfirmRemove(false)}>{t("Cancel")}</Button>
            </>
          ) : (
            <IconButton size="sm" icon="delete" label={t("Move the board, tasks and all, to the trash")} onClick={() => setConfirmRemove(true)} />
          ))}
      </PaneHead>
      {data.configError && <Notice tone="bad">{t("board.md: {error} — the columns show defaults; fix the file by hand.", { error: data.configError })}</Notice>}
      {error && <Notice tone="bad">{error}</Notice>}
      {rules && (
        <Panel title={t("Rules")} className="flex-none">
          {notes ? <div className="md-body px-[18px] py-3 text-sm" dangerouslySetInnerHTML={asHtml(notes)} /> : <Hint className="px-[18px] py-3">{t("No rules yet — the body of board.md")}</Hint>}
        </Panel>
      )}

      <div className="flex flex-none flex-wrap items-center gap-2">
        <TextField value={q} className="h-8 w-auto min-w-[180px] text-sm" placeholder={t("Filter tasks…")} aria-label={t("Filter tasks")} onChange={(e) => setQ(e.target.value)} />
        {assignees.length > 0 && (
          <Select className="h-8 w-auto text-sm" value={assignee} aria-label={t("Assignee")} onChange={(e) => setAssignee(e.target.value)}>
            <option value="">{t("Anyone")}</option>
            {assignees.map((a) => (
              <option key={a} value={a}>{assigneeLabel(a)}</option>
            ))}
          </Select>
        )}
        {tags.length > 0 && (
          <Select className="h-8 w-auto text-sm" value={tag} aria-label={t("Tag")} onChange={(e) => setTag(e.target.value)}>
            <option value="">{t("Any tag")}</option>
            {tags.map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </Select>
        )}
        {filtering && (
          <Button size="sm" variant="quiet" icon="close" onClick={() => { setQ(""); setAssignee(""); setTag(""); }}>
            {t("Clear")}
          </Button>
        )}
        <span className="flex-1" />
        {lanes.some((l) => l.col.done && l.tasks.length > 0) && (
          <Checkbox checked={doneShown} onChange={setShowDone} className="text-xs">{t("Show finished")}</Checkbox>
        )}
      </div>

      {/* The columns side by side; a narrow window scrolls them sideways. */}
      <div ref={lanesRef} className="flex min-h-0 flex-1 items-start gap-3 overflow-x-auto overflow-y-hidden pb-2">
        {lanes.map(({ col, tasks }) => {
          const shown = shownIn({ col, tasks });
          const exceeded = col.limit !== undefined && tasks.length > col.limit;
          return (
            <section key={col.slug || "~"} className="flex max-h-full min-w-[208px] max-w-[360px] flex-1 basis-0 flex-col rounded-card border border-line bg-surface-2" aria-label={col.label} data-column={col.slug || undefined} data-waiting={col.review && tasks.length > 0 ? "" : undefined}>
              <div className="flex flex-none items-center gap-2 px-3 pt-2.5 pb-1.5">
                <Eyebrow className="truncate text-fg">{col.label}</Eyebrow>
                <span className={cn("text-2xs font-semibold tabular-nums", exceeded ? "rounded-full bg-ask-soft px-1.5 text-on-ask-soft" : "text-fg-2")} title={col.limit !== undefined ? t("{n} of a limit of {limit}", { n: tasks.length, limit: col.limit }) : tn(tasks.length, "{n} task", "{n} tasks")}>
                  {tasks.length}
                  {col.limit !== undefined && `/${col.limit}`}
                </span>
                {col.review && <Icon name="rate_review" className="ms-sm text-fg-2" />}
                {col.done && <Icon name="check_circle" className="ms-sm text-fg-2" />}
              </div>
              <div className="flex min-h-[48px] flex-col gap-1.5 overflow-y-auto px-2 pb-1" {...laneProps(col)}>
                {shown.map((t) => (
                  <Fragment key={t.slug}>
                    {line(col.slug, t.slug)}
                    <TaskCard at={at} task={t} agent={t.assignee ? who(t.assignee) : undefined} dragging={drag === t.slug} current={t === openTask} {...cardProps(t, tasks)} />
                  </Fragment>
                ))}
                {line(col.slug, null)}
                {col.done && !doneShown && tasks.length > 0 && <SideNote className="px-1 py-1.5">{t("{n} finished, hidden", { n: tasks.length })}</SideNote>}
                {/* While dragging, room to drop under the last card. */}
                {drag && <div className="h-6" />}
              </div>
              {col.slug && !data.configError && <AddTask at={at} status={col.slug} onError={setError} />}
            </section>
          );
        })}
      </div>
    </div>
    {!task && talking && <BoardChat at={at} title={data.title} onClose={() => setTalking(false)} />}
    {task && (
      <TaskDrawer
        at={at}
        task={openTask?.slug ?? task}
        back={wayBack}
        where={openTask && openLane ? t("{n} of {total} · {column}", { n: openIdx + 1, total: around.length, column: openLane.col.label }) : undefined}
        onPrev={prev ? () => go(prev) : undefined}
        onNext={next ? () => go(next) : undefined}
      />
    )}
    </section>
  );
}

/** The chat about the board as a whole ("add the tasks from these notes", "what is stuck in review?"), in the panel beside its columns. */
function BoardChat({ at, title, onClose }: { at: BoardAt; title: string; onClose: () => void }) {
  const thing = `boards:${at.project ?? ""}:${at.board}`;
  const chat = useFocusChat(thing);
  return (
    <aside className="board-task" role="region" aria-label={t("Agent chat")} data-chat={chat.id}>
      <AgentChat
        thing={thing}
        chat={chat}
        project={at.project}
        about={`This chat is about the board "${title}" (board ${at.board}${at.project ? ` of the project ${at.project}` : ", a workspace board"}).`}
        empty={t("Say what to do on this board: “add the tasks from these notes”, “what is stuck in review?”.")}
        onClose={onClose}
      />
    </aside>
  );
}

/**
 * The task that is open on a board, in the panel beside its columns: the task itself, and the chat that works on
 * it as the panel's second view — a chat started here ("work on this") or picked from the task's chats shows
 * there, the board still beside it. The head goes up and down the task's column and closes the panel.
 */
function TaskDrawer({ at, task, back, where, onPrev, onNext }: { at: BoardAt; task: string; back?: ReactNode; where?: string; onPrev?: () => void; onNext?: () => void }) {
  // Which view is up stays from task to task: going through a column's chats, or its tasks.
  const [view, setView] = useState<"task" | "chat">("task");
  return (
    <aside className="board-task" aria-label={t("Task")} data-open-task={task}>
      <TaskPanel key={task} at={at} task={task} back={back} where={where} onPrev={onPrev} onNext={onNext} view={view} setView={setView} />
    </aside>
  );
}

function TaskPanel({ at, task, back, where, onPrev, onNext, view, setView }: { at: BoardAt; task: string; back?: ReactNode; where?: string; onPrev?: () => void; onNext?: () => void; view: "task" | "chat"; setView: (v: "task" | "chat") => void }) {
  const thing = `tasks:${at.project ?? ""}:${at.board}:${task}`;
  const chat = useFocusChat(thing);
  // A chat started on the task or picked from its chats shows here, not at its own address.
  const take = (href: string): boolean => {
    const id = chatIdOf(href);
    if (!id) return false;
    void link(id, thing);
    chat.pick(id);
    setView("chat");
    return true;
  };
  const talking = view === "chat" && !!chat.id;
  return (
    <>
      <div className="flex flex-none items-center gap-1 border-b border-line px-2 py-1.5 text-sm">
        {back}
        <IconButton size="sm" icon="keyboard_arrow_up" label={t("Previous task in the column")} title={t("Previous task in the column (K)")} disabled={!onPrev} onClick={() => onPrev?.()} />
        <IconButton size="sm" icon="keyboard_arrow_down" label={t("Next task in the column")} title={t("Next task in the column (J)")} disabled={!onNext} onClick={() => onNext?.()} />
        {/* task-where: the tests read where the task is in its column by it. */}
        {where && <span className="task-where min-w-0 truncate px-1 text-xs tabular-nums text-fg-2">{where}</span>}
        <span className="flex-1" />
        {chat.id && (
          <Segmented
            label={t("Task or its chat")}
            value={talking ? "chat" : "task"}
            onChange={setView}
            items={[
              { id: "task", label: t("Task"), icon: "task_alt" },
              { id: "chat", label: t("Chat"), icon: "forum" },
            ]}
          />
        )}
        <IconButton size="sm" icon="close" label={t("Close the task")} title={t("Close the task: the board alone (Esc)")} href={boardHref(at)} />
      </div>
      {talking ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-4 pb-3" onClickCapture={(e) => bringChat(e, chat.id)}>
          <ChatThread key={chat.id} id={chat.id!} />
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <OpenHere.Provider value={take}>
            <LocalNav.Provider value={take}>
              <TaskPage {...at} task={task} onBoard />
            </LocalNav.Provider>
          </OpenHere.Provider>
        </div>
      )}
    </>
  );
}

/** One card of the board: the title (a link to the task), its number, who (always: an unassigned task says so), when, files, tags and the last line of its log. */
export function TaskCard({ at, task, agent, dragging, current, actions, ...drag }: { at: BoardAt; task: TaskSummary; agent?: { name: string; emoji: string }; dragging: boolean; /** Open in the panel beside the board. */ current?: boolean; /** What can be done with it right here (the project's home). */ actions?: ReactNode } & Record<string, unknown>) {
  const overdue = !!task.due && task.due.slice(0, 10) < today();
  return (
    <article
      {...drag}
      className={cn("flex cursor-grab flex-col gap-1 rounded-card border px-2.5 py-2 active:cursor-grabbing", current ? "border-accent bg-accent-soft" : "border-line bg-surface", dragging && "opacity-40")}
      data-task={task.slug}
      aria-current={current ? "true" : undefined}
    >
      <div className="flex items-start gap-2">
        <Link href={taskHref(at, task.slug)} className="min-w-0 flex-1 text-sm font-medium leading-snug text-fg no-underline [overflow-wrap:anywhere] hover:underline">
          {task.title}
        </Link>
        <span className="flex-none font-mono text-2xs text-fg-2">#{task.number}</span>
      </div>
      {task.configError && <span className="text-2xs text-bad">{t("Unreadable frontmatter")}</span>}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-fg-2">
        {task.assignee ? (
          <span className="inline-flex h-5 max-w-full items-center gap-1 rounded-full bg-surface-2 px-1.5 font-medium text-fg" title={agent ? t("Assigned to {name} ({id})", { name: agent.name, id: task.assignee }) : t("Assigned to {id}", { id: task.assignee })}>
            {agent?.emoji ? <span aria-hidden>{agent.emoji}</span> : <Icon name="person" className="ms-sm text-[13px]" />}
            <span className="truncate">{agent ? shortName(agent.name) : assigneeLabel(task.assignee)}</span>
          </span>
        ) : (
          <span className="inline-flex h-5 items-center gap-1 rounded-full px-1.5 text-fg-2 ring-1 ring-inset ring-line" title={t("Nobody is assigned")}>
            <Icon name="person_off" className="ms-sm text-[13px]" /> {t("Unassigned")}
          </span>
        )}
        {task.due && (
          <span className={cn("inline-flex items-center gap-0.5", overdue && "text-bad")} title={overdue ? t("Overdue") : t("Due")}>
            <Icon name="event" className="ms-sm text-[13px]" /> {task.due}
          </span>
        )}
        {task.files > 0 && (
          <span className="inline-flex items-center gap-0.5" title={t("Files in the task folder")}>
            <Icon name="attach_file" className="ms-sm text-[13px]" /> {task.files}
          </span>
        )}
        {task.stale && <Tag tone="ask" title={t("Assigned, in a work column, and nothing logged for a while")}>{t("stale@@task")}</Tag>}
        {task.tags.map((x) => (
          <Tag key={x}>{x}</Tag>
        ))}
      </div>
      {/* With actions on it (the project's home) the card is for moving the task on: the last log line is on the board. */}
      {task.lastLog && !actions && (
        <div className="truncate text-2xs text-fg-2 opacity-80" title={task.lastLog}>
          {task.lastLog}
        </div>
      )}
      {actions && <div className="task-actions flex flex-wrap items-center gap-1 pt-0.5">{actions}</div>}
    </article>
  );
}

/** "+ task" under a column: a title, Enter creates it there, the field stays for the next. */
export function AddTask({ at, status, onError }: { at: BoardAt; status: string; onError: (e: string) => void }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const create = async () => {
    const name = title.trim();
    if (!name || busy) return;
    setBusy(true);
    const r = await api.request("tasks.create", { board: at.board, query: queryOf(at.project), body: { title: name, status } });
    setBusy(false);
    if (!r.ok) return onError(failure(r));
    onError("");
    setTitle("");
  };
  if (!open)
    return (
      <Button size="sm" variant="quiet" icon="add" className="m-1 justify-start" onClick={() => setOpen(true)}>
        {t("Task")}
      </Button>
    );
  return (
    <div className="flex items-center gap-1 p-1.5">
      <TextField
        autoFocus
        value={title}
        className="h-8 text-sm"
        placeholder={t("Task title — Enter adds")}
        aria-label={t("New task in {column}", { column: status })}
        disabled={busy}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e: KeyboardEvent) => {
          if (e.key === "Enter") {
            e.preventDefault();
            void create();
          }
          if (e.key === "Escape") {
            setOpen(false);
            setTitle("");
          }
        }}
        onBlur={() => !title.trim() && setOpen(false)}
      />
      <IconButton size="sm" icon="close" label={t("Close")} onClick={() => { setOpen(false); setTitle(""); }} />
    </div>
  );
}

/**
 * A new task, in a modal over wherever the board is shown small (a preview, a context tab): its title,
 * the column it starts in (todo where the board has one, else the first), who gets it and what it is about.
 * Escape or a click beside it closes; the board under it shows the task as soon as it exists.
 */
export function NewTaskModal({ at, columns, agents, onClose }: { at: BoardAt; columns: Column[]; agents: { slug: string; name: string; emoji?: string }[]; onClose: () => void }) {
  const [title, setTitle] = useState("");
  const [status, setStatus] = useState(() => (columns.find((c) => c.slug === "todo") ?? columns[0])?.slug ?? "");
  const [assignee, setAssignee] = useState("");
  const me = useApi("me.get", {});
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const create = async () => {
    const name = title.trim();
    if (!name || busy) return;
    setBusy(true);
    const r = await api.request("tasks.create", { board: at.board, query: queryOf(at.project), body: { title: name, ...(status ? { status } : {}), ...(assignee ? { assignee } : {}), ...(notes.trim() ? { notes: notes.trim() + "\n" } : {}) } });
    setBusy(false);
    if (!r.ok) return setError(failure(r));
    onClose();
  };
  return (
    <Modal label={t("New task")} title={t("New task")} width={520} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <FormStack>
          <Field label={t("Title")}>
            <TextField autoFocus value={title} aria-label={t("New task title")} placeholder={t("What is to be done")} disabled={busy} onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <FieldRow>
            <Field label={t("Column")}>
              <Select value={status} aria-label={t("New task column")} disabled={busy} onChange={(e) => setStatus(e.target.value)}>
                {columns.map((c) => (
                  <option key={c.slug} value={c.slug}>
                    {c.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t("Assignee")}>
              <Select value={assignee} aria-label={t("New task assignee")} disabled={busy} onChange={(e) => setAssignee(e.target.value)}>
                <option value="">{t("Unassigned")}</option>
                {me && <option value={me.actor}>👤 {t("{handle} (me)", { handle: me.handle })}</option>}
                {agents.map((a) => (
                  <option key={a.slug} value={a.slug}>
                    {a.emoji ? `${a.emoji} ` : ""}
                    {a.name}
                  </option>
                ))}
              </Select>
            </Field>
          </FieldRow>
          <Field label={t("Notes")} hint={t("What the task is about; an assigned agent in a work column starts on it right away")}>
            <TextArea value={notes} aria-label={t("New task notes")} rows={4} disabled={busy} onChange={(e) => setNotes(e.target.value)} />
          </Field>
          {error && <Notice tone="bad">{error}</Notice>}
          <div className="flex justify-end gap-2">
            <Button variant="quiet" onClick={onClose}>
              {t("Cancel")}
            </Button>
            <Button type="submit" variant="primary" icon="add" disabled={busy || !title.trim()}>
              {t("Add task")}
            </Button>
          </div>
        </FormStack>
      </form>
    </Modal>
  );
}

