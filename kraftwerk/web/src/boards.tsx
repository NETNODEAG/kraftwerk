import { safeHtml } from "./safe-html";
import { marked } from "marked";
import { Fragment, Suspense, lazy, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from "react";
import { api, failure, useApi } from "./api";
import { FileBrowser } from "./files";
import { linkRefs } from "./refs";
import { link } from "./about";
import { ChatThread } from "./chat";
import { ChatCard, OpenHere, chatIdOf, startChat, useOpen } from "./chat-card";
import { ProjectPicker, RALV, useOwner, useStartSettings, WhoPicker } from "./start-settings";
import { AgentChat, FocusComposer, useFocusChat, useFocused } from "./focus-page";
import { fmtAgo, Icon, Link, LocalNav, navigate, PROJECT_ASSISTANT, setOwnTitle, useFeatures, type BoardUp } from "./shared";
import {
  Badge,
  Button,
  Checkbox,
  cn,
  EmptyState,
  Eyebrow,
  Field,
  FieldRow,
  FormStack,
  Hint,
  IconButton,
  ListRow,
  Modal,
  Notice,
  Page,
  Panel,
  Select,
  SideNote,
  Tag,
  TextArea,
  TextField,
  Title,
  Loading,
} from "./ui";
import { readLog, span, stagesOf, standingOf, stepsOf, toggleStep, type LogEvent } from "./task-state";
import type { BoardSummary, Column, TaskSession, TaskSummary } from "./types";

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

const DocEditor = lazy(() => import("./editor").then((m) => ({ default: m.DocEditor })));
const editorHelpers = () => import("./editor");

/** Where a board is: in a project, or at the workspace level. */
export interface BoardAt {
  project?: string;
  board: string;
}

const enc = encodeURIComponent;
/** The `?project=` a project's board needs on every call. */
const queryOf = (project?: string) => (project ? { project } : {});
export const boardHref = (at: BoardAt): string => (at.project ? `/projects/${enc(at.project)}/boards/${enc(at.board)}` : `/boards/${enc(at.board)}`);
export const taskHref = (at: BoardAt, task: string): string => `${boardHref(at)}/${enc(task)}`;

const byOrder = (a: TaskSummary, b: TaskSummary) => a.order - b.order || a.number - b.number;
const render = (md: string): string => (md.trim() ? linkRefs(safeHtml(marked.parse(md, { async: false }) as string)) : "");
/** One line of a description (a step of its checklist) as it reads. */
const renderInline = (md: string): string => linkRefs(safeHtml(marked.parseInline(md, { async: false }) as string));
const today = (): string => new Date().toISOString().slice(0, 10);
/** When something was, said the short way: "3h ago" within the week, the day after that. */
const whenOf = (at: number, now: number): string => (now - at < 7 * 86400e3 ? fmtAgo(new Date(at).toISOString()) : `on ${dayOf(at)}`);
/** A day as a stage of the task's way names it: "6 Dec". */
const dayOf = (at: number): string => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
/** What a chat that is to work on a task is told first: which task, and how to read it; then what the user added. */
const workText = (t: { number: number; title: string; slug: string }, at: BoardAt, extra = ""): string => {
  const show = `npx kraftwerk tasks show ${t.number}${at.project ? ` --project ${at.project}` : ""} --board ${at.board}`;
  return `Work on task ${t.number} ${t.title} (task:${t.slug} on board ${at.board}): read it with \`${show}\`${extra ? `\n\n${extra}` : ""}`;
};
/** The first finished column — the same rule as the server's. */
const doneColumn = (columns: Column[]): Column | undefined => columns.find((c) => c.done);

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
export function BoardPlace({ project, board, task }: BoardUp) {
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
  const [talking, setTalking] = useState(false);
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<Over | null>(null);

  const columns = data?.columns ?? [];
  const known = new Set(columns.map((c) => c.slug));
  const orphans = items.filter((t) => !known.has(t.status));
  const lanes: { col: Column; tasks: TaskSummary[] }[] = [
    ...columns.map((col) => ({ col, tasks: items.filter((t) => t.status === col.slug).sort(byOrder) })),
    ...(orphans.length ? [{ col: { slug: "", label: "No column" }, tasks: orphans.sort(byOrder) }] : []),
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
      <section className="col-board" aria-label="Board">
        <div className="board-main">
          <Loading />
        </div>
      </section>
    );

  return (
    <section className="col-board" aria-label={`Board ${data.title}`} data-board={board}>
    <div className="board-main">
      <div className="flex flex-none flex-wrap items-center gap-x-3 gap-y-2">
        <Icon name="view_kanban" className="text-[26px] text-fg-2" />
        <Title>{data.title}</Title>
        <Tag title="tasks on the board">{data.tasks} {data.tasks === 1 ? "task" : "tasks"}</Tag>
        <Badge n={data.review} title="waiting for review" />
        {data.agent && <Tag tone="accent" title="tasks entering todo without an assignee go to this agent">→ {data.agent}</Tag>}
        <span className="flex-1" />
        {data.notes.trim() && (
          <Button size="sm" variant="quiet" icon={rules ? "expand_less" : "gavel"} aria-expanded={rules} onClick={() => setRules((v) => !v)}>
            rules
          </Button>
        )}
        {/* Not on a phone, where the panel is the open task's. */}
        <Button size="sm" variant={talking && !task ? "secondary" : "quiet"} icon="forum" aria-pressed={talking && !task} className="max-[800px]:hidden" title={talking && !task ? "hide the chat: the columns take the width" : "a chat about this board, beside its columns"} onClick={() => (task ? (setTalking(true), navigate(boardHref(at))) : setTalking((v) => !v))}>
          chat
        </Button>
        <IconButton size="sm" icon="settings" label="board settings: columns, default agent, rules" href={`${boardHref(at)}/settings`} />
        {!project &&
          (confirmRemove ? (
            <>
              <Button size="sm" variant="danger" onClick={() => void remove()}>move to trash</Button>
              <Button size="sm" variant="quiet" onClick={() => setConfirmRemove(false)}>cancel</Button>
            </>
          ) : (
            <IconButton size="sm" icon="delete" label="move the board, tasks and all, to the trash" onClick={() => setConfirmRemove(true)} />
          ))}
      </div>
      {data.configError && <Notice tone="bad">board.md: {data.configError} — the columns show defaults; fix the file by hand.</Notice>}
      {error && <Notice tone="bad">{error}</Notice>}
      {rules && (
        <Panel title="rules" className="flex-none">
          {notes ? <div className="md-body px-[18px] py-3 text-sm" dangerouslySetInnerHTML={{ __html: notes }} /> : <Hint className="px-[18px] py-3">no rules yet — the body of board.md</Hint>}
        </Panel>
      )}

      <div className="flex flex-none flex-wrap items-center gap-2">
        <TextField value={q} className="h-8 w-auto min-w-[180px] text-sm" placeholder="filter tasks…" aria-label="filter tasks" onChange={(e) => setQ(e.target.value)} />
        {assignees.length > 0 && (
          <Select className="h-8 w-auto text-sm" value={assignee} aria-label="assignee" onChange={(e) => setAssignee(e.target.value)}>
            <option value="">anyone</option>
            {assignees.map((a) => (
              <option key={a} value={a}>{assigneeLabel(a)}</option>
            ))}
          </Select>
        )}
        {tags.length > 0 && (
          <Select className="h-8 w-auto text-sm" value={tag} aria-label="tag" onChange={(e) => setTag(e.target.value)}>
            <option value="">any tag</option>
            {tags.map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </Select>
        )}
        {filtering && (
          <Button size="sm" variant="quiet" icon="close" onClick={() => { setQ(""); setAssignee(""); setTag(""); }}>
            clear
          </Button>
        )}
        <span className="flex-1" />
        {lanes.some((l) => l.col.done && l.tasks.length > 0) && (
          <Checkbox checked={doneShown} onChange={setShowDone} className="text-xs">show finished</Checkbox>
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
                <span className={cn("text-2xs font-semibold tabular-nums", exceeded ? "rounded-full bg-ask-soft px-1.5 text-on-ask-soft" : "text-fg-2")} title={col.limit !== undefined ? `${tasks.length} of a limit of ${col.limit}` : `${tasks.length} tasks`}>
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
                {col.done && !doneShown && tasks.length > 0 && <SideNote className="px-1 py-1.5">{tasks.length} finished, hidden</SideNote>}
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
        where={openTask && openLane ? `${openIdx + 1} of ${around.length} · ${openLane.col.label}` : undefined}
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
    <aside className="board-task" role="region" aria-label="agent chat" data-chat={chat.id}>
      <AgentChat
        bare
        thing={thing}
        chat={chat}
        project={at.project}
        about={`This chat is about the board "${title}" (board ${at.board}${at.project ? ` of the project ${at.project}` : ", a workspace board"}).`}
        empty="Say what to do on this board: “add the tasks from these notes”, “what is stuck in review?”."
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
function TaskDrawer({ at, task, where, onPrev, onNext }: { at: BoardAt; task: string; where?: string; onPrev?: () => void; onNext?: () => void }) {
  // Which view is up stays from task to task: going through a column's chats, or its tasks.
  const [view, setView] = useState<"task" | "chat">("task");
  return (
    <aside className="board-task" aria-label="Task" data-open-task={task}>
      <TaskPanel key={task} at={at} task={task} where={where} onPrev={onPrev} onNext={onNext} view={view} setView={setView} />
    </aside>
  );
}

function TaskPanel({ at, task, where, onPrev, onNext, view, setView }: { at: BoardAt; task: string; where?: string; onPrev?: () => void; onNext?: () => void; view: "task" | "chat"; setView: (v: "task" | "chat") => void }) {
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
        <IconButton size="sm" icon="keyboard_arrow_up" label="previous task in the column" title="previous task in the column (K)" disabled={!onPrev} onClick={() => onPrev?.()} />
        <IconButton size="sm" icon="keyboard_arrow_down" label="next task in the column" title="next task in the column (J)" disabled={!onNext} onClick={() => onNext?.()} />
        {/* task-where: the tests read where the task is in its column by it. */}
        {where && <span className="task-where min-w-0 truncate px-1 text-xs tabular-nums text-fg-2">{where}</span>}
        <span className="flex-1" />
        {chat.id && (
          <span className="flex flex-none items-center gap-0.5 rounded-control bg-surface-2 p-0.5" role="group" aria-label="task or its chat">
            {(["task", "chat"] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={(v === "chat") === talking}
                className={cn("flex cursor-pointer items-center gap-1.5 rounded-md border-0 px-2 py-1 text-xs", (v === "chat") === talking ? "bg-surface font-medium text-fg shadow-sm" : "bg-transparent text-fg-2 hover:text-fg")}
                onClick={() => setView(v)}
              >
                <Icon name={v === "task" ? "task_alt" : "forum"} className="ms-sm" /> {v}
              </button>
            ))}
          </span>
        )}
        <IconButton size="sm" icon="close" label="close the task" title="close the task: the board alone (Esc)" href={boardHref(at)} />
      </div>
      {talking ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-4 pb-3">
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

/** A person assignee (`human:<handle>`) reads as its handle; an agent slug stays as it is. */
const assigneeLabel = (a: string): string => (a.startsWith("human:") ? a.slice("human:".length) : a);

/** One card of the board: the title (a link to the task), its number, who (always: an unassigned task says so), when, files, tags and the last line of its log. */
function TaskCard({ at, task: t, agent, dragging, current, actions, ...drag }: { at: BoardAt; task: TaskSummary; agent?: { name: string; emoji: string }; dragging: boolean; /** Open in the panel beside the board. */ current?: boolean; /** What can be done with it right here (the project's home). */ actions?: ReactNode } & Record<string, unknown>) {
  const overdue = !!t.due && t.due.slice(0, 10) < today();
  return (
    <article
      {...drag}
      className={cn("flex cursor-grab flex-col gap-1 rounded-card border px-2.5 py-2 active:cursor-grabbing", current ? "border-accent bg-accent-soft" : "border-line bg-surface", dragging && "opacity-40")}
      data-task={t.slug}
      aria-current={current ? "true" : undefined}
    >
      <div className="flex items-start gap-2">
        <Link href={taskHref(at, t.slug)} className="min-w-0 flex-1 text-sm font-medium leading-snug text-fg no-underline [overflow-wrap:anywhere] hover:underline">
          {t.title}
        </Link>
        <span className="flex-none font-mono text-2xs text-fg-2">#{t.number}</span>
      </div>
      {t.configError && <span className="text-2xs text-bad">unreadable frontmatter</span>}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-fg-2">
        {t.assignee ? (
          <span className="inline-flex h-5 items-center gap-1 rounded-full bg-surface-2 px-1.5 font-medium text-fg" title={`assigned to ${agent ? `${agent.name} (${t.assignee})` : t.assignee}`}>
            {agent?.emoji ? <span aria-hidden>{agent.emoji}</span> : <Icon name="person" className="ms-sm text-[13px]" />}
            {agent?.name ?? assigneeLabel(t.assignee)}
          </span>
        ) : (
          <span className="inline-flex h-5 items-center gap-1 rounded-full px-1.5 text-fg-2 ring-1 ring-inset ring-line" title="nobody is assigned">
            <Icon name="person_off" className="ms-sm text-[13px]" /> unassigned
          </span>
        )}
        {t.due && (
          <span className={cn("inline-flex items-center gap-0.5", overdue && "text-bad")} title={overdue ? "overdue" : "due"}>
            <Icon name="event" className="ms-sm text-[13px]" /> {t.due}
          </span>
        )}
        {t.files > 0 && (
          <span className="inline-flex items-center gap-0.5" title="files in the task folder">
            <Icon name="attach_file" className="ms-sm text-[13px]" /> {t.files}
          </span>
        )}
        {t.stale && <Tag tone="ask" title="assigned, in a work column, and nothing logged for a while">stale</Tag>}
      </div>
      {t.tags.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {t.tags.map((x) => (
            <Tag key={x}>{x}</Tag>
          ))}
        </div>
      )}
      {t.lastLog && (
        <div className="truncate text-2xs text-fg-2 opacity-80" title={t.lastLog}>
          {t.lastLog}
        </div>
      )}
      {actions && <div className="task-actions flex flex-wrap items-center gap-1 pt-0.5">{actions}</div>}
    </article>
  );
}

/** "+ task" under a column: a title, Enter creates it there, the field stays for the next. */
function AddTask({ at, status, onError }: { at: BoardAt; status: string; onError: (e: string) => void }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const create = async () => {
    const t = title.trim();
    if (!t || busy) return;
    setBusy(true);
    const r = await api.request("tasks.create", { board: at.board, query: queryOf(at.project), body: { title: t, status } });
    setBusy(false);
    if (!r.ok) return onError(failure(r));
    onError("");
    setTitle("");
  };
  if (!open)
    return (
      <Button size="sm" variant="quiet" icon="add" className="m-1 justify-start" onClick={() => setOpen(true)}>
        task
      </Button>
    );
  return (
    <div className="flex items-center gap-1 p-1.5">
      <TextField
        autoFocus
        value={title}
        className="h-8 text-sm"
        placeholder="task title — Enter adds"
        aria-label={`new task in ${status}`}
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
      <IconButton size="sm" icon="close" label="close" onClick={() => { setOpen(false); setTitle(""); }} />
    </div>
  );
}

/**
 * A new task, in a modal over wherever the board is shown small (a preview, a context tab): its title,
 * the column it starts in (todo where the board has one, else the first), who gets it and what it is about.
 * Escape or a click beside it closes; the board under it shows the task as soon as it exists.
 */
function NewTaskModal({ at, columns, agents, onClose }: { at: BoardAt; columns: Column[]; agents: { slug: string; name: string; emoji?: string }[]; onClose: () => void }) {
  const [title, setTitle] = useState("");
  const [status, setStatus] = useState(() => (columns.find((c) => c.slug === "todo") ?? columns[0])?.slug ?? "");
  const [assignee, setAssignee] = useState("");
  const me = useApi("me.get", {});
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const create = async () => {
    const t = title.trim();
    if (!t || busy) return;
    setBusy(true);
    const r = await api.request("tasks.create", { board: at.board, query: queryOf(at.project), body: { title: t, ...(status ? { status } : {}), ...(assignee ? { assignee } : {}), ...(notes.trim() ? { notes: notes.trim() + "\n" } : {}) } });
    setBusy(false);
    if (!r.ok) return setError(failure(r));
    onClose();
  };
  return (
    <Modal label="new task" title="New task" width={520} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <FormStack>
          <Field label="title">
            <TextField autoFocus value={title} aria-label="new task title" placeholder="what is to be done" disabled={busy} onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <FieldRow>
            <Field label="column">
              <Select value={status} aria-label="new task column" disabled={busy} onChange={(e) => setStatus(e.target.value)}>
                {columns.map((c) => (
                  <option key={c.slug} value={c.slug}>
                    {c.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="assignee">
              <Select value={assignee} aria-label="new task assignee" disabled={busy} onChange={(e) => setAssignee(e.target.value)}>
                <option value="">unassigned</option>
                {me && <option value={me.actor}>👤 {me.handle} (me)</option>}
                {agents.map((a) => (
                  <option key={a.slug} value={a.slug}>
                    {a.emoji ? `${a.emoji} ` : ""}
                    {a.name}
                  </option>
                ))}
              </Select>
            </Field>
          </FieldRow>
          <Field label="notes" hint="what the task is about; an assigned agent in a work column starts on it right away">
            <TextArea value={notes} aria-label="new task notes" rows={4} disabled={busy} onChange={(e) => setNotes(e.target.value)} />
          </Field>
          {error && <Notice tone="bad">{error}</Notice>}
          <div className="flex justify-end gap-2">
            <Button variant="quiet" onClick={onClose}>
              cancel
            </Button>
            <Button type="submit" variant="primary" icon="add" disabled={busy || !title.trim()}>
              add task
            </Button>
          </div>
        </FormStack>
      </form>
    </Modal>
  );
}

/* ---------- a task ---------- */

const REF_ICONS: Record<string, string> = { presentations: "slideshow", contacts: "person", places: "location_on", events: "event", projects: "folder", knowledge: "menu_book", workflows: "account_tree", agents: "smart_toy", repos: "source", vibeables: "web", boards: "view_kanban", tasks: "task_alt" };

/**
 * What the task points at (its `refs:` — presentation:town-hall, contact:anna-meier …): one chip per
 * target opening its page, a missing one struck through; decks are linked from a list of them. The
 * agent working the task gets the same list in its context (taskContext), a deck with its folder.
 */
function TaskLinks({ refs, busy, onChange }: { refs: string[]; busy: boolean; onChange: (refs: string[]) => void }) {
  const features = useFeatures();
  const decks = useApi("presentations.list", features.presentations ? { query: { all: "1" } } : null, { interval: 30_000 });
  const [resolved, setResolved] = useState<{ kind: string; token: string; found: boolean; label?: string; href: string }[]>([]);
  const key = refs.join(",");
  useEffect(() => {
    if (!refs.length) return setResolved([]);
    let alive = true;
    void api.request("refs.resolve", { body: { tokens: refs } }).then((r) => alive && r.ok && setResolved(r.data.refs));
    return () => {
      alive = false;
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const unlinked = (decks?.presentations ?? []).filter((d) => !refs.includes(`presentation:${d.name}`));
  if (!refs.length && !features.presentations) return null;
  return (
    <Field label="Links" hint="what this task is about: its agent gets them with the task">
      <div className="flex flex-wrap items-center gap-1.5" role="list" aria-label="links">
        {refs.map((token) => {
          const r = resolved.find((x) => x.token === token);
          return (
            <span key={token} role="listitem" className="inline-flex max-w-full items-center gap-1 rounded-full border border-line bg-surface py-0.5 pl-2 pr-1 text-xs">
              <Icon name={REF_ICONS[r?.kind ?? ""] ?? "link"} className="ms-sm text-fg-2" />
              {r?.found ? (
                <Link href={r.href} className="min-w-0 truncate text-fg no-underline hover:underline" title={token}>
                  {r.label || token}
                </Link>
              ) : (
                <span className={cn("min-w-0 truncate", r && "text-fg-2 line-through")} title={r ? `${token} — not found` : token}>{token}</span>
              )}
              <IconButton icon="close" label={`unlink ${token}`} size="sm" disabled={busy} onClick={() => onChange(refs.filter((x) => x !== token))} />
            </span>
          );
        })}
        {features.presentations && unlinked.length > 0 && (
          <Select value="" aria-label="link a presentation" className="h-7 w-auto max-w-full text-xs" disabled={busy} onChange={(e) => e.target.value && onChange([...refs, e.target.value])}>
            <option value="">+ link a presentation…</option>
            {unlinked.map((d) => (
              <option key={`${d.project ?? ""}/${d.name}`} value={`presentation:${d.name}`}>
                {d.title}{d.project ? ` · ${d.project}` : ""}
              </option>
            ))}
          </Select>
        )}
      </div>
    </Field>
  );
}

/**
 * The task's page; `embedded` is the same task beside a chat that works on
 * it (the context column): no "work on this" window there — the chat is it.
 */
export function TaskPage({ project, board, task, embedded = false, onBoard = false }: BoardAt & { task: string; embedded?: boolean; /** In the panel beside its board (`TaskDrawer`): the board is there, no way back to it is needed. */ onBoard?: boolean }) {
  const at: BoardAt = { project, board };
  const query = queryOf(project);
  const detail = useApi("tasks.get", { board, task, query }, { interval: 5000 });
  const boardData = useApi("boards.get", { board, query }, { interval: 15_000 });
  const agents = useApi("agents.list", {}, { interval: 30_000 });
  const columns = boardData?.columns ?? [];
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  /** The "work on this" window: what to tell the agent, and which one (none: the project's assistant, or Ralv). */
  const [ask, setAsk] = useState("");
  const [who, setWho] = useState("");
  const on = useStartSettings(useOwner(who || undefined, project));
  const open = useOpen();
  // In focus mode "work on this" is the chat panel's composer.
  const focused = useFocused();
  // Edited in place; null = showing the server's value.
  const [title, setTitle] = useState<string | null>(null);
  const [due, setDue] = useState<string | null>(null);
  const [tags, setTags] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const [filesAt, setFilesAt] = useState<{ dir: string; file?: string }>({ dir: "" });

  const save = async (body: { title?: string; status?: string; assignee?: string | null; due?: string | null; tags?: string[]; refs?: string[] }) => {
    setBusy(true);
    setError("");
    const r = await api.request("tasks.save", { board, task, query, body });
    setBusy(false);
    if (!r.ok) return setError(failure(r));
  };
  const move = async (status: string) => {
    setBusy(true);
    setError("");
    const r = await api.request("tasks.move", { board, task, query, body: { status } });
    setBusy(false);
    if (!r.ok) return setError(failure(r));
  };
  const log = async () => {
    const entry = comment.trim();
    if (!entry) return;
    setBusy(true);
    setError("");
    const r = await api.request("tasks.log", { board, task, query, body: { entry } });
    setBusy(false);
    if (!r.ok) return setError(failure(r));
    setComment("");
  };
  const remove = async () => {
    const r = await api.request("tasks.delete", { board, task, query });
    if (!r.ok) return setError(failure(r));
    navigate(boardHref(at), { replace: true });
  };
  /** A chat about the task — with the picked agent, else in the project (Ralv for a workspace board) — whose first message points the agent at the task and carries what the user added. */
  const workOn = async (files: File[]) => {
    if (!detail || busy) return;
    setBusy(true);
    setError("");
    const extra = ask.trim();
    // Tagged with the task: the chat gets the task block in its context and shows up in the task's sessions.
    const r = await startChat({
      who: who || undefined,
      project,
      scope: who ? undefined : project ? undefined : { kind: "general" },
      task: detail.ref,
      harness: on.harness,
      config: on.config,
      text: workText(detail, at, extra),
      files,
    });
    if ("error" in r) {
      setBusy(false);
      return setError(r.error), false;
    }
    // Whoever is asked to work on it has it: an agent picked here becomes the assignee.
    if (who && detail.assignee !== who) await api.request("tasks.save", { board, task, query, body: { assignee: who, wake: false } }).catch(() => null);
    setBusy(false);
    setAsk("");
    open(r.href);
  };

  /* The notes in the editor, saved ~1 s after the last change (knowledge.tsx does the same for a page). */
  const [doc, setDoc] = useState<{ key: number; body: string } | null>(null);
  const [state, setState] = useState<"saved" | "unsaved" | "saving" | "error">("saved");
  const [markdown, setMarkdown] = useState<string | null>(null);
  const lastNotesRef = useRef<string | null>(null);
  const latestRef = useRef<string | null>(null);
  const touchedRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savingRef = useRef<Promise<void> | null>(null);
  /** Hands what was just saved to the read view (set below, where the server's copy is known). */
  const localRef = useRef<(saved: string) => void>(() => undefined);
  const notes = detail?.notes;
  useEffect(() => {
    if (notes === undefined || notes === lastNotesRef.current || latestRef.current !== null || savingRef.current || markdown !== null) return;
    let alive = true;
    void editorHelpers().then(({ unwrapParagraphs }) => {
      if (!alive) return;
      lastNotesRef.current = notes;
      touchedRef.current = false;
      setDoc((d) => ({ key: (d?.key ?? 0) + 1, body: unwrapParagraphs(notes) }));
    });
    return () => {
      alive = false;
    };
  }, [notes, markdown]);
  async function flush(): Promise<void> {
    if (savingRef.current) await savingRef.current;
    const body = latestRef.current;
    if (body === null) return;
    latestRef.current = null;
    setState("saving");
    const run = (async () => {
      const r = await api.request("tasks.save", { board, task, query, body: { notes: body }, keepalive: true });
      if (r.ok) {
        lastNotesRef.current = r.data.notes;
        localRef.current(r.data.notes);
        setError("");
        setState(latestRef.current === null ? "saved" : "unsaved");
      } else {
        setError(failure(r));
        setState("error");
        if (latestRef.current === null) latestRef.current = body;
      }
    })();
    savingRef.current = run;
    await run;
    savingRef.current = null;
  }
  function schedule(body: string): void {
    if (!touchedRef.current) return;
    latestRef.current = body;
    setState("unsaved");
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => void flush(), 1000);
  }
  useEffect(() => {
    const onUnload = () => {
      if (latestRef.current !== null) void flush();
    };
    window.addEventListener("beforeunload", onUnload);
    window.addEventListener("pagehide", onUnload);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      window.removeEventListener("pagehide", onUnload);
      if (timerRef.current) clearTimeout(timerRef.current);
      if (latestRef.current !== null) void flush();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  /** The whole file's body as text, with an explicit save (what the editor cannot show). */
  const saveMarkdown = async () => {
    if (markdown === null) return;
    setBusy(true);
    const r = await api.request("tasks.save", { board, task, query, body: { notes: markdown } });
    setBusy(false);
    if (!r.ok) return setError(failure(r));
    lastNotesRef.current = null; // the editor restarts from the saved text
    localRef.current(r.data.notes);
    setMarkdown(null);
    setEditing(false);
  };

  const events = useMemo(() => readLog(detail?.log ?? ""), [detail?.log]);
  const sessions: TaskSession[] = detail?.sessions ?? [];
  // A log actor is "<agent>/<harness>" for an agent's session, "kraftwerk-chat/<harness>" for a project chat; the newest session of that agent is where it worked.
  const sessionOf = (actor: string): TaskSession | undefined => {
    const [slug, harness] = actor.split("/");
    return sessions.find((s) => s.agent === slug) ?? (slug === "kraftwerk-chat" && harness ? sessions.find((s) => s.agent === harness) : undefined);
  };
  const team = (agents?.agents ?? []).filter((a) => !a.archived);
  const me = useApi("me.get", {});
  // A cloud board names the people on the workspace (server/cloud-boards.ts).
  const people = (boardData as { people?: { id: string; handle: string }[] } | null)?.people ?? [];

  /** The description is read first and edited when asked: a task is read far more often than written, and mostly by its agent. */
  const [editing, setEditing] = useState(false);
  /** What was just saved here, shown until the server's copy has moved on from the one it was laid over. */
  const [local, setLocal] = useState<{ notes: string; over: string } | null>(null);
  localRef.current = (saved: string) => setLocal({ notes: saved, over: detail?.notes ?? "" });
  const notesNow = local && local.over === detail?.notes ? local.notes : detail?.notes ?? "";
  const steps = useMemo(() => stepsOf(notesNow), [notesNow]);
  // The description as read, its checklist live: marked writes the boxes disabled.
  const read = useMemo(() => render(notesNow).replace(/(<input\b[^>]*?)\sdisabled(?:="")?/g, (_, tag: string) => tag), [notesNow]);
  const [milestones, setMilestones] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  if (!detail) return <Loading />;
  const done = doneColumn(columns);
  const column = columns.find((c) => c.slug === detail.status);
  const commit = (field: "title" | "due" | "tags", value: string | null) => {
    if (value === null) return;
    if (field === "title") {
      const t = value.trim();
      if (t && t !== detail.title) void save({ title: t });
      setTitle(null);
    } else if (field === "due") {
      const d = value.trim();
      if (d !== (detail.due ?? "")) void save({ due: d || null });
      setDue(null);
    } else {
      const list = value.split(",").map((x) => x.trim()).filter(Boolean);
      if (list.join(",") !== detail.tags.join(",")) void save({ tags: list });
      setTags(null);
    }
  };
  const onEnter = (fn: () => void) => (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      fn();
      (e.target as HTMLInputElement).blur();
    }
  };
  /** Who wrote a log line, as a person reads it: the agent's name, the assistant, or you. */
  const actorOf = (actor?: string): { emoji: string; name: string } => {
    if (!actor) return { emoji: "•", name: "" };
    // Someone else on a cloud board is named; you (or the single player's plain "human") are you.
    if (actor.startsWith("human:") && actor !== me?.actor) return { emoji: "👤", name: actor.slice("human:".length) };
    if (actor.startsWith("human")) return { emoji: "🙂", name: "You" };
    const slug = actor.split("/")[0];
    if (slug === "kraftwerk-chat") return project ? { emoji: "🧭", name: "Assistant" } : { emoji: "🎩", name: "Ralv" };
    const a = (agents?.agents ?? []).find((x) => x.slug === slug);
    return a ? { emoji: a.emoji || "🤖", name: a.name } : { emoji: "🤖", name: slug };
  };
  // A field that reads as a fact until it is pointed at.
  const QUIET = "h-8 border-transparent bg-transparent px-2 text-sm shadow-none hover:bg-surface-2 focus:bg-surface";

  /* Where it stands: the way through the board, whose move it is, what was done. All read from the task's own text (task-state.ts). */
  const now = Date.now();
  const stages = stagesOf(columns, detail.status, events);
  const here = stages.findIndex((s) => s.state === "current");
  const since = stages[here]?.since;
  const following = here >= 0 && !column?.done && !column?.review ? columns[here + 1] : undefined;
  const working = sessions.find((s) => s.busy);
  const holder = !detail.assignee
    ? undefined
    : detail.assignee === me?.actor || detail.assignee === "human"
      ? { name: "You", me: true }
      : detail.assignee.startsWith("human:")
        ? { name: assigneeLabel(detail.assignee) }
        : { name: team.find((a) => a.slug === detail.assignee)?.name ?? detail.assignee, agent: true };
  const standing = standingOf({ column, assignee: holder, working: working ? working.name ?? working.agent : undefined, stale: detail.stale, lastAt: events[0]?.at, now });
  const stepsDone = steps.filter((s) => s.done).length;
  const nextStep = column?.done ? -1 : steps.findIndex((s) => !s.done);
  const overdue = !!detail.due && !column?.done && detail.due < today();
  const last = events[0];
  // What was said when it was handed over for review is what there is to decide.
  const handover = column?.review ? events.find((e) => e.kind === "moved" && e.to?.toLowerCase() === column.label.toLowerCase() && !!e.note) : undefined;
  const toneIcon = { live: "bolt", ask: "front_hand", ok: "check_circle", neutral: "arrow_forward" }[standing.tone];
  const toneColor = { live: "text-accent", ask: "text-ask", ok: "text-ok", neutral: "text-fg-2" }[standing.tone];
  /** The "work on this" window is where an agent is told what to do: the buttons of "next" lead into it. */
  const toAsk = () => {
    const field = rootRef.current?.querySelector<HTMLTextAreaElement>('[aria-label="what to do on the task"]');
    field?.scrollIntoView({ block: "center", behavior: "smooth" });
    field?.focus({ preventScroll: true });
  };
  const toHistory = () => rootRef.current?.querySelector('[aria-label="activity"]')?.scrollIntoView({ block: "start", behavior: "smooth" });
  const tick = async (n: number) => {
    const next = toggleStep(notesNow, n);
    if (next === notesNow) return;
    setLocal({ notes: next, over: detail.notes });
    const r = await api.request("tasks.save", { board, task, query, body: { notes: next } });
    if (!r.ok) {
      setLocal(null);
      setError(failure(r));
    }
  };
  const closeEditor = async () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    await flush();
    setMarkdown(null);
    setEditing(false);
  };
  /** A milestone's mark: where it went decides the colour (into review: it waits for you; into a finished column: done). */
  const markOf = (e: LogEvent): { icon: string; cls: string } => {
    if (e.kind === "created") return { icon: "add", cls: "bg-surface-3 text-fg-2" };
    if (e.kind === "assigned") return { icon: e.who ? "person" : "person_off", cls: "bg-surface-3 text-fg-2" };
    const to = columns.find((c) => c.label.toLowerCase() === e.to?.toLowerCase());
    if (to?.done) return { icon: "check", cls: "bg-ok-soft text-ok" };
    if (to?.review) return { icon: "rate_review", cls: "bg-ask-soft text-ask" };
    return { icon: "arrow_forward", cls: "bg-accent-soft text-accent" };
  };
  const shown = milestones ? events.filter((e) => e.kind !== "note") : events;
  const mixed = events.some((e) => e.kind === "note") && events.some((e) => e.kind !== "note");
  const H3 = "m-0 text-sm font-semibold text-fg";
  const LABEL = "m-0 pt-0.5 text-2xs font-semibold uppercase tracking-[0.08em] text-fg-2";

  return (
    // One column at every width: the order is the hierarchy — what it is, where it stands and what to do, then what it says, what happened, and its facts.
    <div ref={rootRef} className={cn("task-page min-h-0", !onBoard && "overflow-y-auto", !embedded && !onBoard && "chat-main")} data-embedded={embedded || undefined}>
      <div className="mx-auto flex w-full max-w-[760px] flex-col gap-6">
        <header className="flex flex-col gap-1.5">
          <div className="flex min-h-7 items-center gap-2 text-sm text-fg-2">
            {!onBoard && (
              <Link href={taskHref(at, detail.slug)} className="inline-flex items-center gap-1 text-fg-2 no-underline hover:text-fg" title="the board, with this task open on it">
                <Icon name="view_kanban" className="ms-sm" /> {boardData?.title ?? board}
              </Link>
            )}
            <span className="font-mono">#{detail.number}</span>
            {detail.stale && <Tag tone="ask">stale</Tag>}
            {detail.configError && <Tag tone="bad" title={detail.configError}>unreadable frontmatter</Tag>}
            <span className="flex-1" />
            {confirmRemove ? (
              <>
                <Button size="sm" variant="danger" onClick={() => void remove()}>move to trash</Button>
                <Button size="sm" variant="quiet" onClick={() => setConfirmRemove(false)}>cancel</Button>
              </>
            ) : (
              <IconButton icon="delete" label="remove" size="sm" onClick={() => setConfirmRemove(true)} />
            )}
          </div>
          {/* A textarea, so a long title wraps instead of running out of the column. */}
          <textarea
            rows={1}
            value={title ?? detail.title}
            aria-label="task title"
            className="block w-full resize-none border-0 bg-transparent p-0 font-[inherit] text-[22px] leading-tight font-semibold text-fg shadow-none outline-none focus:shadow-none focus:outline-none focus-visible:outline-none [field-sizing:content]"
            onChange={(e) => setTitle(e.target.value.replace(/\n/g, " "))}
            onBlur={() => commit("title", title)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                e.currentTarget.blur();
              }
            }}
          />
        </header>
        {error && <Notice tone="bad">{error}</Notice>}

        <section className="task-standing flex flex-col gap-4 rounded-card border border-line p-3.5" aria-label="where it stands" data-tone={standing.tone}>
          {/* The way through the board: a column is a step, pressed to move the task there. */}
          {columns.length > 0 && (
            <div className="flex gap-1" role="radiogroup" aria-label="status">
              {stages.map((s) => {
                const current = s.state === "current";
                return (
                  <button
                    key={s.column.slug}
                    type="button"
                    role="radio"
                    aria-checked={current}
                    disabled={busy}
                    title={current ? `in ${s.column.label}${s.since ? ` since ${dayOf(s.since)}` : ""}` : `move to ${s.column.label}`}
                    className="group flex min-w-0 flex-1 cursor-pointer flex-col gap-1 border-0 bg-transparent p-0 text-left font-[inherit] disabled:cursor-default"
                    onClick={() => !current && void save({ status: s.column.slug })}
                  >
                    <span className={cn("h-1.5 rounded-full transition-colors", current ? (s.column.done ? "bg-ok" : s.column.review ? "bg-ask" : "bg-accent") : s.state === "passed" ? "bg-accent/35" : "bg-surface-3 group-hover:bg-line-strong")} />
                    <span className={cn("truncate text-xs", current ? "font-semibold text-fg" : "text-fg-2 group-hover:text-fg")}>{s.column.label}</span>
                    <span className="-mt-1 truncate text-2xs text-fg-2 tabular-nums">{s.since && s.state !== "ahead" ? dayOf(s.since) : "\u00a0"}</span>
                  </button>
                );
              })}
            </div>
          )}
          {!column && <Tag tone="ask" title="the task's status names no column of this board">{detail.status || "no column"}</Tag>}

          <dl className="m-0 grid grid-cols-[48px_minmax(0,1fr)] gap-x-3 gap-y-3.5 text-sm">
            <dt className={LABEL}>Now</dt>
            <dd className="m-0 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-semibold">{column?.label ?? (detail.status || "no column")}</span>
              {since !== undefined && <span className="text-fg-2" title={`since ${new Date(since).toLocaleString()}`}>for {span(Math.max(0, now - since))}</span>}
              {detail.due && <Tag tone={overdue ? "bad" : "neutral"}>{overdue ? "overdue" : "due"} {detail.due}</Tag>}
              <span className="flex-1" />
              <Select value={detail.assignee ?? ""} aria-label="assignee" title="who has it" className="h-7 w-auto max-w-[190px] border-transparent bg-surface-2 px-2 text-sm shadow-none hover:bg-surface-3" disabled={busy} onChange={(e) => void save({ assignee: e.target.value || null })}>
                <option value="">unassigned</option>
                {me && <option value={me.actor}>👤 {me.handle} (me)</option>}
                {/* A cloud board: everyone on the workspace can take it. */}
                {people.filter((p) => `human:${p.handle}` !== me?.actor).map((p) => (
                  <option key={p.id} value={`human:${p.handle}`}>👤 {p.handle}</option>
                ))}
                {detail.assignee && detail.assignee !== me?.actor && !people.some((p) => `human:${p.handle}` === detail.assignee) && !team.some((a) => a.slug === detail.assignee) && <option value={detail.assignee}>{assigneeLabel(detail.assignee)}</option>}
                {team.map((a) => (
                  <option key={a.slug} value={a.slug}>{a.emoji ? `${a.emoji} ` : ""}{a.name}</option>
                ))}
              </Select>
            </dd>

            <dt className={LABEL}>Next</dt>
            <dd className="m-0 flex min-w-0 flex-col gap-2" aria-label="next">
              <p className="m-0 flex items-start gap-1.5 text-[15px] leading-snug font-semibold text-fg">
                <Icon name={toneIcon} className={cn("ms-sm mt-0.5 flex-none", toneColor)} />
                <span className="min-w-0">{standing.text}</span>
              </p>
              {handover && (
                <div className="flex min-w-0 flex-col gap-0.5 rounded-control border border-line bg-surface px-2.5 py-2" aria-label="handed over with">
                  <span className="text-2xs font-semibold tracking-[0.08em] text-fg-2 uppercase">
                    {actorOf(handover.actor).name || "Handed over"}{Number.isNaN(handover.at) ? "" : ` · ${whenOf(handover.at, now)}`}
                  </span>
                  <LogText text={handover.note} lines={5} />
                </div>
              )}
              {nextStep >= 0 && (
                <label className="flex cursor-pointer items-start gap-2.5 rounded-control border border-line bg-surface px-2.5 py-2">
                  <input type="checkbox" className="mt-[3px] flex-none" checked={false} aria-label="tick off the next step" onChange={() => void tick(nextStep)} />
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-2xs font-semibold tracking-[0.08em] text-fg-2 uppercase">Next open step</span>
                    <span className="task-step line-clamp-3 [overflow-wrap:anywhere]" dangerouslySetInnerHTML={{ __html: renderInline(steps[nextStep].text) }} />
                  </span>
                </label>
              )}
              <div className="flex flex-wrap items-center gap-2 empty:hidden">
                {standing.act === "watch" && working && (
                  <Button size="sm" variant="primary" icon="forum" onClick={() => open(working.href)}>watch it work</Button>
                )}
                {standing.act === "review" && done && (
                  <Button size="sm" variant="primary" icon="check" disabled={busy} onClick={() => void move(done.slug)} title={`move to ${done.label}`}>approve · mark {done.label.toLowerCase()}</Button>
                )}
                {standing.act === "review" && !embedded && <Button size="sm" icon="edit_note" onClick={toAsk}>ask for changes</Button>}
                {standing.act === "start" && !embedded && <Button size="sm" variant="primary" icon="play_arrow" onClick={toAsk}>{holder?.me ? "get an agent's help" : "hand it to an agent"}</Button>}
                {standing.act === "continue" && sessions[0] && <Button size="sm" variant="primary" icon="forum" onClick={() => open(sessions[0].href)}>open its chat</Button>}
                {standing.act === "continue" && !embedded && <Button size="sm" icon="play_arrow" onClick={toAsk}>say what to do next</Button>}
                {following && standing.act !== "watch" && (
                  <Button size="sm" variant="quiet" icon="arrow_forward" disabled={busy} onClick={() => void move(following.slug)} title={`move to ${following.label}`}>{following.label}</Button>
                )}
              </div>
            </dd>

            <dt className={LABEL}>So far</dt>
            <dd className="m-0 flex min-w-0 flex-col gap-1.5" aria-label="so far">
              {steps.length > 0 && (
                <div className="flex items-center gap-2.5">
                  <span className="h-1.5 w-28 flex-none overflow-hidden rounded-full bg-surface-3" aria-hidden>
                    <span className="block h-full rounded-full bg-ok" style={{ width: `${(stepsDone / steps.length) * 100}%` }} />
                  </span>
                  <span><b className="font-semibold">{stepsDone} of {steps.length}</b> steps done</span>
                </div>
              )}
              {last && last !== handover ? (
                <div className="flex min-w-0 flex-col gap-0.5 text-fg-2">
                  <span>
                    <button type="button" className="cursor-pointer border-0 bg-transparent p-0 font-[inherit] text-fg underline decoration-dotted hover:text-accent" onClick={toHistory}>
                      {events.length} {events.length === 1 ? "entry" : "entries"}
                    </button>{" "}
                    since {detail.created}
                    {sessions.length > 0 && ` · ${sessions.length} ${sessions.length === 1 ? "chat" : "chats"}`}
                    {!detail.cloud && detail.files > 0 && ` · ${detail.files} ${detail.files === 1 ? "file" : "files"}`}
                  </span>
                  <span className="line-clamp-2 [overflow-wrap:anywhere]">
                    <span className="text-fg">Last{Number.isNaN(last.at) ? "" : ` ${whenOf(last.at, now)}`}{actorOf(last.actor).name ? `, ${actorOf(last.actor).name}` : ""}:</span> {last.text}
                  </span>
                </div>
              ) : last ? (
                <span className="text-fg-2">
                  <button type="button" className="cursor-pointer border-0 bg-transparent p-0 font-[inherit] text-fg underline decoration-dotted hover:text-accent" onClick={toHistory}>
                    {events.length} {events.length === 1 ? "entry" : "entries"}
                  </button>{" "}
                  since {detail.created}
                  {sessions.length > 0 && ` · ${sessions.length} ${sessions.length === 1 ? "chat" : "chats"}`}
                  {!detail.cloud && detail.files > 0 && ` · ${detail.files} ${detail.files === 1 ? "file" : "files"}`}
                </span>
              ) : (
                <span className="text-fg-2">Nothing happened yet. Created {detail.created}.</span>
              )}
            </dd>
          </dl>
        </section>

        {/* Work on it: the chat window — the task where the message starts, what to add, who, send. */}
        {!embedded && <FocusComposer><ChatCard
          label="work on this task"
          chip={
            <>
              <Icon name="task_alt" className="ms-sm" /> #{detail.number}
            </>
          }
          chipTitle="the chat starts with this task"
          value={ask}
          onChange={setAsk}
          minRows={1}
          inputLabel="what to do on the task"
          placeholder="Work on this — add what to do or look at (optional)"
          onSend={workOn}
          sendLabel="work on this"
          busy={busy}
          skills
          who={who}
          onWho={(slug) => team.some((a) => a.slug === slug) && setWho(slug)}
          attach
          controls={<WhoPicker label="work with" value={who} onChange={setWho} agents={team} byDefault={project ? { ...PROJECT_ASSISTANT, sub: "the project's assistant" } : RALV} />}
          expert={on.line}
          hint={focused || onBoard ? undefined : "starts a chat about this task"}
        /></FocusComposer>}

        <section className="flex flex-col gap-2" aria-label="description">
          <div className="flex min-h-7 items-center gap-2">
            <h3 className={H3}>Description</h3>
            {state !== "saved" && <span className={cn("text-xs", state === "error" ? "text-bad" : "text-fg-2")}>{state === "saving" ? "saving…" : state === "unsaved" ? "unsaved" : "not saved"}</span>}
            <span className="flex-1" />
            {editing && markdown === null && (
              <Button size="sm" variant="quiet" icon="code" title="edit the text as markdown" onClick={() => setMarkdown(notesNow)}>
                markdown
              </Button>
            )}
            {editing ? (
              markdown === null && <Button size="sm" icon="check" onClick={() => void closeEditor()}>done</Button>
            ) : (
              notesNow.trim() && <Button size="sm" variant="quiet" icon="edit" onClick={() => setEditing(true)}>edit</Button>
            )}
          </div>
          {!editing ? (
            notesNow.trim() ? (
              <div
                className="md-body task-read h-auto overflow-visible p-0 text-sm"
                // onClick, not onChange: the boxes are not React's own (the HTML is set as text), and React hands a change only to an element it made.
                onClick={(e) => {
                  const box = e.target;
                  if (!(box instanceof HTMLInputElement) || box.type !== "checkbox") return;
                  void tick([...e.currentTarget.querySelectorAll('input[type="checkbox"]')].indexOf(box));
                }}
                dangerouslySetInnerHTML={{ __html: read }}
              />
            ) : (
              <button type="button" className="cursor-pointer rounded-card border border-dashed border-line bg-transparent px-3 py-3 text-left font-[inherit] text-sm text-fg-2 hover:border-line-strong hover:text-fg" onClick={() => setEditing(true)}>
                Add a description: what it is about, its steps as a checklist, when it is done.
              </button>
            )
          ) : (
            <div className="overflow-hidden rounded-card border border-line bg-surface">
              {markdown !== null ? (
                <>
                  <TextArea value={markdown} aria-label="task markdown" rows={14} className="rounded-none border-0 font-mono text-[13px]" onChange={(e) => setMarkdown(e.target.value)} />
                  <div className="flex items-center gap-2 border-t border-line px-[18px] py-2">
                    <Button size="sm" variant="primary" busy={busy} onClick={() => void saveMarkdown()}>save</Button>
                    <Button size="sm" variant="quiet" onClick={() => { setMarkdown(null); lastNotesRef.current = null; }}>cancel</Button>
                  </div>
                </>
              ) : (
                <div
                  className="task-doc"
                  onPointerDownCapture={() => (touchedRef.current = true)}
                  onKeyDownCapture={() => (touchedRef.current = true)}
                  onPasteCapture={() => (touchedRef.current = true)}
                  onDropCapture={() => (touchedRef.current = true)}
                >
                  {doc ? (
                    <Suspense fallback={<Hint className="px-[18px] py-2">loading the editor…</Hint>}>
                      <DocEditor key={doc.key} markdown={doc.body} autoFocus onChange={schedule} onError={() => setMarkdown(detail.notes)} />
                    </Suspense>
                  ) : (
                    <Hint className="px-[18px] py-2">loading…</Hint>
                  )}
                </div>
              )}
            </div>
          )}
        </section>

        <section className="flex flex-col gap-2" aria-label="activity">
          <div className="flex min-h-7 items-center gap-2">
            <h3 className={H3}>History</h3>
            {events.length > 0 && <span className="text-xs text-fg-2 tabular-nums">{events.length}</span>}
            <span className="flex-1" />
            {mixed && (
              <Button size="sm" variant={milestones ? "secondary" : "quiet"} icon="flag" aria-pressed={milestones} title={milestones ? "show every entry" : "only where it was made, moved and handed over"} onClick={() => setMilestones((v) => !v)}>
                milestones
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <TextField value={comment} placeholder="Add a comment…" aria-label="log entry" disabled={busy} onChange={(e) => setComment(e.target.value)} onKeyDown={onEnter(() => void log())} />
            <Button icon="send" busy={busy} disabled={!comment.trim()} onClick={() => void log()}>
              comment
            </Button>
          </div>
          {events.length === 0 ? (
            <Hint className="py-2">nothing happened yet</Hint>
          ) : (
            <ol className="task-history m-0 flex list-none flex-col p-0">
              {shown.map((e, i) => {
                const s = e.actor ? sessionOf(e.actor) : undefined;
                const by = actorOf(e.actor);
                const mark = e.kind === "note" ? null : markOf(e);
                const who = e.who ? team.find((a) => a.slug === e.who)?.name ?? assigneeLabel(e.who) : "";
                return (
                  <Fragment key={i}>
                    {(i === 0 || shown[i - 1].day !== e.day) && (
                      <li className="pt-3 pb-1">
                        <Eyebrow>{e.day}</Eyebrow>
                      </li>
                    )}
                    <li className="task-entry flex gap-3 py-2" data-kind={e.kind}>
                      {mark ? (
                        <span className={cn("grid size-7 flex-none place-items-center rounded-full", mark.cls)} aria-hidden><Icon name={mark.icon} className="ms-sm" /></span>
                      ) : (
                        <span className="grid size-7 flex-none place-items-center rounded-full bg-surface-2 text-[14px] leading-none" aria-hidden>{by.emoji}</span>
                      )}
                      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <div className="flex min-h-7 flex-wrap items-baseline gap-x-2 text-xs text-fg-2">
                          {mark ? (
                            <span className="text-sm font-semibold text-fg">
                              {e.kind === "created" ? `Created in ${e.to}` : e.kind === "moved" ? `${e.from} → ${e.to}` : who ? `Assigned to ${who}` : "Unassigned"}
                              {e.kind === "created" && who ? `, assigned to ${who}` : ""}
                            </span>
                          ) : (
                            by.name && <span className="font-semibold text-fg" title={e.actor}>{by.name}</span>
                          )}
                          {mark && by.name && <span title={e.actor}>{by.name}</span>}
                          <span className="tabular-nums">{e.time}</span>
                          {s && (
                            <Link href={s.href} className="text-fg-2 underline decoration-dotted hover:text-fg" title={`open the session ${s.name ?? s.agent} worked in`}>
                              open session
                            </Link>
                          )}
                        </div>
                        {e.note && <LogText text={e.note} quiet={!!mark} />}
                      </div>
                    </li>
                  </Fragment>
                );
              })}
            </ol>
          )}
        </section>

        {sessions.length > 0 && (
          <section className="flex flex-col gap-1" aria-label="sessions">
            <h3 className={H3}>Chats</h3>
            <div className="-mx-2 flex flex-col">
              {sessions.map((s) => (
                <Link key={s.id} href={s.href} className="flex items-center gap-2 rounded-control px-2 py-1 text-sm text-fg no-underline hover:bg-surface-2" title={s.title || s.id}>
                  <span className="flex-none">{s.emoji || "💬"}</span>
                  <span className="min-w-0 flex-1 truncate">{s.name ?? s.agent}</span>
                  <span className={cn("flex-none text-xs", s.busy ? "font-semibold text-accent" : "text-fg-2")}>{s.busy ? "working" : fmtAgo(s.updatedAt)}</span>
                </Link>
              ))}
            </div>
          </section>
        )}

        {!detail.cloud && <section className="flex flex-col gap-2" aria-label="files">
          <h3 className={H3}>Files</h3>
          <div className="rounded-card border border-line bg-surface px-2 py-1" title="the task's folder: drop files on the list">
            <FileBrowser key={detail.ref} compact scope={`task:${detail.ref}`} dir={filesAt.dir} file={filesAt.file} onOpen={(dir, file) => setFilesAt({ dir, file })} />
          </div>
        </section>}

        {/* The facts, last: looked up, not read. */}
        <section className="flex flex-col gap-2" aria-label="details">
          <h3 className={H3}>Details</h3>
          <dl className="m-0 -mx-2 grid grid-cols-[76px_minmax(0,1fr)] items-center gap-x-2 gap-y-1 px-2 text-sm">
            <dt className="text-fg-2">Due</dt>
            <dd className="m-0">
              <TextField type="date" value={due ?? detail.due ?? ""} aria-label="due date" className={cn(QUIET, "w-full max-w-[220px]")} onChange={(e) => setDue(e.target.value)} onBlur={() => commit("due", due)} onKeyDown={onEnter(() => commit("due", due))} />
            </dd>
            <dt className="text-fg-2">Tags</dt>
            <dd className="m-0">
              <TextField value={tags ?? detail.tags.join(", ")} placeholder="none" aria-label="tags" title="comma-separated" className={QUIET} onChange={(e) => setTags(e.target.value)} onBlur={() => commit("tags", tags)} onKeyDown={onEnter(() => commit("tags", tags))} />
            </dd>
          </dl>
          <TaskLinks refs={detail.refs} busy={busy} onChange={(refs) => void save({ refs })} />
          <div className="flex flex-col gap-0.5 text-xs text-fg-2">
            <span>created {detail.created}{detail.updatedAt ? ` · changed ${fmtAgo(detail.updatedAt)}` : ""}</span>
            <code className="font-mono text-2xs [overflow-wrap:anywhere]" title="how agents and the CLI refer to this task">task:{detail.slug}</code>
          </div>
        </section>
      </div>
    </div>
  );
}

/** A log line's text: long ones (an agent's report) fold to a few lines until asked for. `quiet`: what was said with a milestone. */
function LogText({ text, quiet, lines = 3 }: { text: string; quiet?: boolean; lines?: 3 | 5 }) {
  const [open, setOpen] = useState(false);
  const long = text.length > (lines === 5 ? 460 : 280);
  return (
    <div className={cn("text-sm [overflow-wrap:anywhere]", quiet && "text-fg-2")}>
      <span className={cn(long && !open && (lines === 5 ? "line-clamp-5" : "line-clamp-3"))}>{text}</span>
      {long && (
        <button type="button" className="mt-0.5 block cursor-pointer border-0 bg-transparent p-0 text-xs text-accent hover:underline" onClick={() => setOpen(!open)}>
          {open ? "show less" : "show more"}
        </button>
      )}
    </div>
  );
}

/* ---------- board settings ---------- */

type ColumnRow = { slug: string; label: string; limit: string; review: boolean; done: boolean };

export function BoardSettings({ project, board }: BoardAt) {
  const at: BoardAt = { project, board };
  const query = queryOf(project);
  const agents = useApi("agents.list", {}, { interval: 30_000 });
  const features = useFeatures();
  const projectList = useApi("projects.list", !project && features.projects ? {} : null, { interval: 60_000 });
  const [loaded, setLoaded] = useState<BoardSummary | null>(null);
  const [linked, setLinked] = useState<string[]>([]);
  const [gone, setGone] = useState("");
  const [title, setTitle] = useState("");
  const [columns, setColumns] = useState<ColumnRow[]>([]);
  const [agent, setAgent] = useState("");
  const [staleAfter, setStaleAfter] = useState("");
  const [notes, setNotes] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    api.request("boards.get", { board, query }).then((r) => {
      if (!alive) return;
      if (!r.ok) return setGone(failure(r));
      const d = r.data;
      setLoaded(d);
      setTitle(d.title);
      setColumns(d.columns.map((c) => ({ slug: c.slug, label: c.label, limit: c.limit === undefined ? "" : String(c.limit), review: !!c.review, done: !!c.done })));
      setAgent(d.agent ?? "");
      setStaleAfter(d.staleAfter ?? "");
      setLinked(d.projects ?? []);
      setNotes(d.notes);
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board, project]);

  const touch = () => {
    setDirty(true);
    setSaved(false);
    setError("");
  };
  const setCol = (i: number, patch: Partial<ColumnRow>) => {
    setColumns((cs) => cs.map((c, j) => (j === i ? { ...c, ...patch } : c)));
    touch();
  };
  const moveCol = (i: number, d: -1 | 1) => {
    setColumns((cs) => {
      const j = i + d;
      if (j < 0 || j >= cs.length) return cs;
      const next = [...cs];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
    touch();
  };
  const save = async () => {
    setSaving(true);
    setError("");
    const body = {
      title: title.trim(),
      columns: columns.map((c) => ({
        slug: c.slug.trim(),
        label: c.label.trim() || c.slug.trim(),
        ...(c.limit.trim() ? { limit: Number(c.limit) } : {}),
        ...(c.review ? { review: true } : {}),
        ...(c.done ? { done: true } : {}),
      })),
      agent: agent || null,
      staleAfter: staleAfter.trim() || null,
      ...(project ? {} : { projects: linked }),
      notes,
    };
    const r = await api.request("boards.save", { board, query, body });
    setSaving(false);
    if (!r.ok) return setError(failure(r));
    setLoaded(r.data);
    setDirty(false);
    setSaved(true);
  };

  if (gone) return <EmptyState icon="view_kanban">{gone}</EmptyState>;
  if (!loaded) return <Loading />;
  const team = (agents?.agents ?? []).filter((a) => !a.archived);
  const linkable = (projectList?.projects ?? []).filter((p) => p.status !== "archived" || linked.includes(p.slug));

  return (
    <div className="chat-main flex min-h-0 flex-col gap-3 overflow-y-auto">
      <Page className="animate-none">
        <div className="flex flex-wrap items-center gap-3">
          <Link href={boardHref(at)} className="inline-flex items-center gap-1 text-sm text-fg-2 no-underline hover:text-fg">
            <Icon name="arrow_back" className="ms-sm" /> {loaded.title}
          </Link>
          <Title>board settings</Title>
          <span className="flex-1" />
          {error && <span className="text-sm text-bad">{error}</span>}
          {saved && !dirty && <span className="text-sm text-fg-2">saved</span>}
          <Button variant="primary" icon="save" busy={saving} disabled={!dirty || saving || !title.trim() || columns.length === 0} onClick={() => void save()}>
            save
          </Button>
        </div>
        {loaded.configError && <Notice tone="bad">board.md: {loaded.configError} — the values below are defaults; saving overwrites the file.</Notice>}

        <Panel title="board">
          <FormStack className="max-w-[760px]">
            <Field label="title">
              <TextField value={title} aria-label="board title" onChange={(e) => { setTitle(e.target.value); touch(); }} />
            </Field>
            {!loaded.cloud && <FieldRow>
              <Field label="default agent" hint="a task entering the pick column without an assignee goes to this agent, which is woken" className="flex-1">
                <Select value={agent} aria-label="default agent" onChange={(e) => { setAgent(e.target.value); touch(); }}>
                  <option value="">none</option>
                  {agent && !team.some((a) => a.slug === agent) && <option value={agent}>{agent}</option>}
                  {team.map((a) => (
                    <option key={a.slug} value={a.slug}>{a.emoji ? `${a.emoji} ` : ""}{a.name}</option>
                  ))}
                </Select>
              </Field>
              <Field label="stale after" hint="a task in a work column with nothing logged for this long is marked stale (default 1d)">
                <TextField value={staleAfter} placeholder="1d" aria-label="stale after" className="w-[120px]" onChange={(e) => { setStaleAfter(e.target.value); touch(); }} />
              </Field>
            </FieldRow>}
          </FormStack>
        </Panel>

        {!project && !loaded.cloud && features.projects && (
          <Panel title="linked projects">
            <FormStack>
              {linkable.length === 0 ? (
                <Hint>No projects yet.</Hint>
              ) : (
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  {linkable.map((p) => (
                    <Checkbox
                      key={p.slug}
                      checked={linked.includes(p.slug)}
                      onChange={(on) => {
                        setLinked((ls) => (on ? [...ls, p.slug] : ls.filter((s) => s !== p.slug)));
                        touch();
                      }}
                    >
                      {p.title}
                    </Checkbox>
                  ))}
                </div>
              )}
              <Hint>
                The board stays a workspace board. Each linked project lists it with its own boards, shows it in its context column, and its chats are briefed with it.
              </Hint>
            </FormStack>
          </Panel>
        )}

        <Panel title="columns" actions={<Button size="sm" variant="quiet" icon="add" onClick={() => { setColumns((cs) => [...cs, { slug: "", label: "", limit: "", review: false, done: false }]); touch(); }}>column</Button>}>
          <div className="flex flex-col divide-y divide-line">
            {columns.map((c, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2 px-[18px] py-2" data-column-row={i}>
                <TextField value={c.slug} placeholder="slug" aria-label={`column ${i + 1} slug`} className="h-8 w-[130px] font-mono text-xs" onChange={(e) => setCol(i, { slug: e.target.value })} />
                <TextField value={c.label} placeholder="label" aria-label={`column ${i + 1} label`} className="h-8 w-[160px] text-sm" onChange={(e) => setCol(i, { label: e.target.value })} />
                <TextField value={c.limit} placeholder="limit" inputMode="numeric" aria-label={`column ${i + 1} limit`} className="h-8 w-[70px] text-sm" onChange={(e) => setCol(i, { limit: e.target.value.replace(/\D/g, "") })} />
                <Checkbox checked={c.review} onChange={(on) => setCol(i, { review: on })} className="text-xs">review</Checkbox>
                <Checkbox checked={c.done} onChange={(on) => setCol(i, { done: on })} className="text-xs">done</Checkbox>
                <span className="flex-1" />
                <IconButton size="sm" icon="arrow_upward" label={`move column ${c.label || c.slug || i + 1} up`} disabled={i === 0} onClick={() => moveCol(i, -1)} />
                <IconButton size="sm" icon="arrow_downward" label={`move column ${c.label || c.slug || i + 1} down`} disabled={i === columns.length - 1} onClick={() => moveCol(i, 1)} />
                <IconButton size="sm" icon="close" label={`remove column ${c.label || c.slug || i + 1}`} onClick={() => { setColumns((cs) => cs.filter((_, j) => j !== i)); touch(); }} />
              </div>
            ))}
          </div>
          <Hint className="px-[18px] py-3">
            In order, left to right. The first column is where drafts sit; agents pick from <code>todo</code> (else the second column); a <b>review</b> column waits for a human and counts as attention; a <b>done</b> column is finished work. Tasks in a removed column keep their status and show under "No column".
          </Hint>
        </Panel>

        {!loaded.cloud && <Panel title="rules">
          <FormStack>
            <TextArea value={notes} aria-label="rules" rows={8} className="font-mono text-[13px]" placeholder="What the board is for and the rules agents follow — Markdown, the body of board.md" onChange={(e) => { setNotes(e.target.value); touch(); }} />
            <Hint>
              Everything here is <code>board.md</code> in <code title={loaded.path}>{loaded.path}</code>: frontmatter (title, columns, agent, stale_after{project ? "" : ", projects"}) and these rules as its body. The file can be edited by hand just as well.
            </Hint>
          </FormStack>
        </Panel>}
      </Page>
    </div>
  );
}

/* ---------- workspace boards ---------- */

/** #/boards, #/boards/new, #/boards/<board>, #/boards/<board>/settings, #/boards/<board>/<task>. */
/**
 * What lives under a board's address besides the board itself (`BoardPlace`, in the shell): the form for a new
 * one (…/new), a board's settings (…/<board>/settings), and a project's bare boards address, which opens its
 * tasks board (made on first use). All the boards are the rail's group, and the list filtered to them.
 */
export function BoardsScreen({ seg, project }: { seg: string[]; project?: string }) {
  const board = seg[0] && seg[0] !== "new" ? decodeURIComponent(seg[0]) : undefined;
  const creating = seg[0] === "new";
  const data = useApi("boards.list", project ? { query: { project } } : {}, { interval: 10_000 });
  const boards = data?.boards ?? [];
  /** A listed board where it lives: a project's own, or a workspace board linked to this project. */
  const where = (b: BoardSummary): BoardAt => ({ ...(b.project ? { project: b.project } : {}), board: b.board });
  const own = boards.filter((b) => b.project === project);
  const linkedHere = project ? boards.filter((b) => !b.project) : [];

  let main: React.ReactNode;
  // A cloud board: served like a local one, whether local boards are on or not.
  if (board?.startsWith("@") && !project) main = <BoardSettings key={`${board}/settings`} board={board} />;
  else if (creating) main = <NewBoard root={data?.root} project={project} cloudState={data && "cloud" in data ? data.cloud : undefined} />;
  else if (data && !data.enabled)
    main = (
      <EmptyState icon="view_kanban">
        {data.error && !/are off/.test(data.error) ? <span className="text-bad">{data.error}</span> : <>Boards are off. Turn them on in <a href="#/settings">settings</a> or add a <code>boards:</code> block to kraftwerk.yml.</>}
      </EmptyState>
    );
  else if (!data) main = <Loading />;
  else if (data.error) main = <EmptyState icon="view_kanban"><span className="text-bad">{data.error}</span></EmptyState>;
  else if (board) main = <BoardSettings key={`${project ?? ""}/${board}/settings`} {...(project ? { project } : {})} board={board} />;
  else if (project) main = own.length === 0 && linkedHere.length === 0 ? <ProjectBoardsLanding slug={project} /> : <Redirect to={boardHref(where(own[0] ?? linkedHere[0]))} />;
  else main = <NewBoard root={data.root} />;

  // focus-page: one column at the window's width (shell.css).
  return (
    <div className="runs-screen focus-page" data-chat="closed">
      <div className="runs-main focus-main">{main}</div>
    </div>
  );
}

/**
 * Link a workspace board to this project, under the form for a new board of
 * the project's own: the workspace boards not linked yet, one pick adds the
 * project to the board's `projects:` and opens the board. Unlinking is in
 * the board's settings.
 */
function LinkBoard({ project }: { project: string }) {
  const workspace = useApi("boards.list", {}, { interval: 30_000 });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const free = (workspace?.boards ?? []).filter((b) => !b.projects?.includes(project));
  if (!workspace?.enabled || free.length === 0) return null;
  const linkTo = async (slug: string) => {
    const b = free.find((x) => x.board === slug);
    if (!b) return;
    setBusy(true);
    setError("");
    const r = await api.request("boards.save", { board: b.board, query: {}, body: { projects: [...(b.projects ?? []), project] } });
    setBusy(false);
    if (!r.ok) return setError(failure(r));
    navigate(boardHref({ board: b.board }));
  };
  return (
    <Panel title="or use a workspace board">
      <FormStack className="max-w-[680px]">
        <Field label="workspace board" hint="a board that belongs to no project can be linked to several: it shows with this project's boards">
          <Select value="" disabled={busy} aria-label="link a workspace board" onChange={(e) => void linkTo(e.target.value)}>
            <option value="">link a workspace board…</option>
            {free.map((b) => (
              <option key={b.board} value={b.board}>{b.title}</option>
            ))}
          </Select>
        </Field>
        {error && <span className="text-sm text-bad">{error}</span>}
      </FormStack>
    </Panel>
  );
}

/** Go somewhere else as soon as this renders (a bare boards route that has a board to show). */
function Redirect({ to }: { to: string }) {
  useEffect(() => navigate(to, { replace: true }), [to]);
  return <EmptyState>opening the board…</EmptyState>;
}

function NewBoard({ root, project, cloudState }: { root?: string; project?: string; cloudState?: { local?: boolean; offline?: boolean; error?: string } }) {
  const [title, setTitle] = useState("");
  // Only a workspace board can live in the cloud; offered while the cloud answers.
  const cloudOk = !project && !!cloudState && !cloudState.error && !cloudState.local;
  const [where, setWhere] = useState<"local" | "cloud">("local");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const create = async () => {
    const t = title.trim();
    if (!t || busy) return;
    setBusy(true);
    setError("");
    const r = await api.request("boards.create", { body: { title: t, ...(project ? { project } : {}), ...(where === "cloud" ? { cloud: true } : {}) } });
    setBusy(false);
    if (!r.ok) return setError(failure(r));
    navigate(boardHref({ ...(project ? { project } : {}), board: r.data.board }), { replace: true });
  };
  return (
    <Page>
      <div className="flex items-center gap-3">
        <Icon name="view_kanban" className="text-[26px] text-fg-2" />
        <Title>new board</Title>
      </div>
      <Panel>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <FormStack className="max-w-[680px]">
            <Field label="title">
              <TextField value={title} aria-label="board title" autoFocus placeholder="e.g. Marketing" onChange={(e) => setTitle(e.target.value)} />
            </Field>
            {!project && (
              <Field label="where">
                <Select value={where} aria-label="where the board lives" onChange={(e) => setWhere(e.target.value as "local" | "cloud")}>
                  <option value="local">this workspace's files — single player</option>
                  <option value="cloud" disabled={!cloudOk}>kraftwerk cloud — shared with everyone on the workspace{cloudOk ? "" : cloudState?.local ? " (needs cloud mode)" : cloudState?.offline ? " (offline)" : " (not available)"}</option>
                </Select>
                {cloudState?.local && (
                  <Hint className="mt-1.5">
                    <Icon name="cloud" className="ms-sm align-[-3px] text-accent" /> Want to share a board with others? Cloud boards need the workspace in cloud mode —{" "}
                    <a href="#/settings/cloud" className="text-accent">switch to cloud</a>.
                  </Hint>
                )}
              </Field>
            )}
            <FieldRow>
              <Button variant="primary" type="submit" icon="add" busy={busy} disabled={!title.trim() || busy}>
                create board
              </Button>
              <Button variant="quiet" href={project ? `/projects/${enc(project)}/boards` : "/boards"}>cancel</Button>
              {error && <span className="text-sm text-bad">{error}</span>}
            </FieldRow>
            <Hint>
              {where === "cloud" ? <>Kept in kraftwerk cloud, not in this workspace's files: everyone on the workspace sees and edits it, here or in the cloud's web app. Tasks go to people on the workspace or to agents.</> : <>
              One folder {project ? <>under the project's <code>boards/</code></> : <>under <code title={root}>{root ?? "the boards root"}</code></>} with board.md and a tasks/ folder; the columns start as Draft, Todo, In progress, Review, Done and are changed in the board's settings.</>}
            </Hint>
          </FormStack>
        </form>
      </Panel>
      {project && <LinkBoard project={project} />}
    </Page>
  );
}

/** A project's bare #/projects/<slug>/boards: the default board, created on first use, then its page. */
export function ProjectBoardsLanding({ slug }: { slug: string }) {
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    api.request("boards.ensure", { body: { project: slug } }).then((r) => {
      if (!alive) return;
      if (r.ok) navigate(`/projects/${enc(slug)}/boards/${enc(r.data.board)}`, { replace: true });
      else setError(failure(r));
    });
    return () => {
      alive = false;
    };
  }, [slug]);
  if (error)
    return (
      <EmptyState icon="view_kanban">
        <span className="text-bad">{error}</span>
      </EmptyState>
    );
  return <EmptyState>opening the board…</EmptyState>;
}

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
  const lanes = [...data.columns, ...(data.items.some((t) => !known.has(t.status)) ? [{ slug: "", label: "No column" } as Column] : [])];
  const groups = lanes.map((c) => ({ col: c, tasks: data.items.filter((t) => (c.slug ? t.status === c.slug : !known.has(t.status))).sort(byOrder) }));
  const who = (slug: string) => (agents?.agents ?? []).find((a) => a.slug === slug);
  const n = data.tasks;
  return (
    <section className="flex flex-col gap-2.5 pb-3" aria-label={`board ${data.title}`}>
      {adding && <NewTaskModal at={at} columns={data.columns} agents={agents?.agents ?? []} onClose={() => setAdding(false)} />}
      <ListRow
        href={boardHref(at)}
        size="sm"
        leading={<Icon name="view_kanban" className="ms-sm" />}
        title={data.title}
        titleExtra={<Badge n={data.review} title="waiting for review" />}
        meta={n === 0 ? "empty" : `${n} task${n === 1 ? "" : "s"}`}
      />
      <div className="flex items-center gap-2 px-2.5">
        <Button size="sm" icon="add" onClick={() => setAdding(true)}>
          new task
        </Button>
        {n === 0 && <span className="text-xs text-fg-2">Nothing on the board yet.</span>}
      </div>
      {/* The board itself, small: its columns side by side, left to right, scrolling sideways. */}
      <div className="board-glance flex gap-2 overflow-x-auto px-2.5 pb-1" aria-label="columns">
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
                title={`${c.label}: ${tasks.length}${c.limit !== undefined ? ` of ${c.limit}` : ""}`}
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
                  {tasks.length - max} more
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
    <section className="project-board flex flex-col gap-2" aria-label={`board ${data.title}`} data-board={at.board}>
      {adding && <NewTaskModal at={at} columns={columns} agents={agents} onClose={() => setAdding(false)} />}
      <header className="flex flex-wrap items-center gap-2 px-3">
        <Link href={boardHref(at)} className="flex min-w-0 items-center gap-1.5 text-sm font-medium text-fg-2 no-underline hover:text-fg" title="the board: its columns, with room">
          <Icon name="view_kanban" className="ms-sm" />
          <span className="truncate">{data.title}</span>
        </Link>
        <Badge n={data.review} title="waiting for your review" />
        <span className="text-xs tabular-nums text-fg-2">{n === 0 ? "empty" : `${n} task${n === 1 ? "" : "s"}`}</span>
        <span className="flex-1" />
        <Button size="sm" variant="quiet" icon="add" onClick={() => setAdding(true)}>
          new task
        </Button>
        <Button size="sm" variant="quiet" icon="open_in_full" href={boardHref(at)}>
          open board
        </Button>
      </header>
      {error && <Notice tone="bad">{error}</Notice>}
      <div className="flex gap-2 overflow-x-auto px-1 pb-1" aria-label="columns">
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
                col.done ? "w-[136px] flex-none" : "min-w-[176px] flex-1 basis-0",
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
              {!col.done && tasks.slice(0, max).map((t) => {
                const chat = chatOf(t);
                const agent = who(t.assignee);
                return (
                    <TaskCard
                      key={t.slug}
                      at={at}
                      task={t}
                      agent={agent ? { name: agent.name, emoji: agent.emoji ?? "" } : undefined}
                      dragging={drag === t.slug}
                      draggable
                      onDragStart={(e: DragEvent) => {
                        e.dataTransfer.effectAllowed = "move";
                        e.dataTransfer.setData("text/plain", t.slug);
                        setDrag(t.slug);
                      }}
                      onDragEnd={() => {
                        setDrag(null);
                        setOver(null);
                      }}
                      actions={
                          <>
                            {col.review && done && (
                              <Button size="sm" variant="primary" icon="check" onClick={() => void move(t, done.slug)} title={`approve: move to ${done.label}`}>
                                approve
                              </Button>
                            )}
                            {chat ? (
                              <Button size="sm" icon="forum" onClick={() => open(chatHref(chat))} title={chat.busy ? "an agent is working on it: open its chat" : "open the chat that works on it"}>
                                {chat.busy ? "watch" : "open chat"}
                              </Button>
                            ) : (
                              !col.review && (
                                <Button size="sm" icon="play_arrow" disabled={busy === t.slug} onClick={() => void start(t)} title={`start a chat that works on it, with ${agent ? agent.name : "the project's assistant"}`}>
                                  start
                                </Button>
                              )
                            )}
                            {next && <IconButton size="sm" icon="arrow_forward" label={`move to ${next.label}`} className="ml-auto" onClick={() => void move(t, next.slug)} />}
                          </>
                      }
                    />
                );
              })}
              {tasks.length > max && (
                <Link href={boardHref(at)} className="px-1 text-2xs text-fg-2 no-underline hover:text-fg">
                  {tasks.length - max} more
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
