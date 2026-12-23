import { Fragment, Suspense, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { api, failure, useApi } from "./api";
import { FileBrowser } from "./files";
import { ChatCard, startChat, useOpen } from "./chat-card";
import { RALV, useOwner, useStartSettings, WhoPicker } from "./start-settings";
import { fmtAgo, Icon, Link, navigate, PROJECT_ASSISTANT, useFeatures } from "./shared";
import { Button, cn, Eyebrow, Hint, IconButton, Notice, Select, Tag, TextArea, TextField, Loading, Field } from "./ui";
import { readLog, span, stagesOf, standingOf, stepsOf, toggleStep, type LogEvent } from "./task-state";
import type { TaskSession } from "./types";
import { locale, t, tn, tr } from "./i18n";
import { BoardAt, queryOf, boardHref, workText, editorHelpers, render, doneColumn, assigneeLabel, today, taskHref, dayOf, whenOf, renderInline, DocEditor } from "./board-shared";
import { useDraft } from "./drafts";

/**
 * The task's page: in the panel beside its board (`onBoard`), or by itself.
 */
export function TaskPage({ project, board, task, onBoard = false }: BoardAt & { task: string; /** In the panel beside its board (`TaskDrawer`): the board is there, no way back to it is needed. */ onBoard?: boolean }) {
  const at: BoardAt = { project, board };
  const query = queryOf(project);
  const detail = useApi("tasks.get", { board, task, query }, { interval: 5000 });
  const boardData = useApi("boards.get", { board, query }, { interval: 15_000 });
  const agents = useApi("agents.list", {}, { interval: 30_000 });
  const columns = boardData?.columns ?? [];
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  /** The hand-over window in "next": what to tell the agent, and which one ("": the project's assistant, or Ralv; null: not picked, so the agent that has the task). */
  const [ask, setAsk] = useDraft(`tasks:${project ?? ""}:${board}:${task}`);
  const [picked, setWho] = useState<string | null>(null);
  const who = picked ?? (agents?.agents.some((a) => !a.archived && a.slug === detail?.assignee) ? detail?.assignee ?? "" : "");
  /** Whether that window is up where it is not the next thing to do anyway; null: not said, so it is up when something is already written in it. */
  const [asking, setAsking] = useState<boolean | null>(null);
  const on = useStartSettings(useOwner(who || undefined, project));
  const open = useOpen();
  // Edited in place; null = showing the server's value.
  const [title, setTitle] = useState<string | null>(null);
  const [due, setDue] = useState<string | null>(null);
  const [tags, setTags] = useState<string | null>(null);
  const [comment, setComment] = useDraft(`tasks:${project ?? ""}:${board}:${task}:comment`);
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
      const v = value.trim();
      if (v && v !== detail.title) void save({ title: v });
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
    if (actor.startsWith("human")) return { emoji: "🙂", name: t("You") };
    const slug = actor.split("/")[0];
    if (slug === "kraftwerk-chat") return project ? { emoji: "🧭", name: t("Assistant") } : { emoji: "🎩", name: "Ralv" };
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
      ? { name: t("You"), me: true }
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
  // Nobody has it: handing it over is what comes next, so its window is up. Else a button in "next" opens it in place.
  const handing = standing.act === "start" && !holder;
  const askOpen = handing || (asking ?? !!ask.trim());
  const askButton = { "aria-expanded": askOpen, onClick: () => setAsking(!askOpen) };
  const sendText = standing.act === "review" ? t("Send back") : who && who !== detail.assignee ? t("Hand over") : t("Start");
  const handOver = (
    <ChatCard
      label={t("Work on this task")}
      value={ask}
      onChange={setAsk}
      minRows={1}
      inputLabel={t("What to do on the task")}
      placeholder={standing.act === "review" ? t("What should change?") : t("Add what matters (optional)")}
      onSend={workOn}
      sendLabel={sendText}
      sendText={sendText}
      hint={t("Starts a chat about this task")}
      busy={busy}
      autoFocus={!handing && asking === true}
      skills
      who={who}
      onWho={(slug) => team.some((a) => a.slug === slug) && setWho(slug)}
      attach
      controls={<WhoPicker label={t("Work with")} value={who} onChange={setWho} agents={team} byDefault={project ? { ...PROJECT_ASSISTANT, sub: t("The project's assistant") } : RALV} />}
      expert={on.line}
    />
  );
  const toHistory = () => rootRef.current?.querySelector(`[aria-label="${t("Activity")}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" });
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
  const historyLink = <button type="button" className="cursor-pointer border-0 bg-transparent p-0 font-[inherit] text-fg underline decoration-dotted hover:text-accent" onClick={toHistory} />;
  const entriesSince =
    events.length === 1
      ? tr("<1>{n} entry</1> since {date}", { n: events.length, date: detail.created }, historyLink)
      : tr("<1>{n} entries</1> since {date}", { n: events.length, date: detail.created }, historyLink);
  /** "Last 3h ago, Developer:" — whichever of when and who is known. */
  const lastBy = (e: LogEvent): string => {
    const name = actorOf(e.actor).name;
    const when = Number.isNaN(e.at) ? "" : whenOf(e.at, now);
    if (when && name) return t("Last {when}, {name}:", { when, name });
    if (when) return t("Last {when}:", { when });
    if (name) return t("Last, {name}:", { name });
    return t("Last:");
  };
  const LABEL = "m-0 pt-0.5 text-2xs font-semibold text-fg-2";

  return (
    // One column at every width: the order is the hierarchy — what it is, where it stands and what to do, then what it says, what happened, and its facts.
    <div ref={rootRef} className={cn("task-page min-h-0", !onBoard && "overflow-y-auto", !onBoard && "chat-main")}>
      <div className="mx-auto flex w-full max-w-[760px] flex-col gap-6">
        <header className="flex flex-col gap-1.5">
          <div className="flex min-h-7 items-center gap-2 text-sm text-fg-2">
            {!onBoard && (
              <Link href={taskHref(at, detail.slug)} className="inline-flex items-center gap-1 text-fg-2 no-underline hover:text-fg" title={t("The board, with this task open on it")}>
                <Icon name="view_kanban" className="ms-sm" /> {boardData?.title ?? board}
              </Link>
            )}
            <span className="font-mono">#{detail.number}</span>
            {detail.stale && <Tag tone="ask">{t("stale@@task")}</Tag>}
            {detail.configError && <Tag tone="bad" title={detail.configError}>{t("unreadable frontmatter")}</Tag>}
            <span className="flex-1" />
            {confirmRemove ? (
              <>
                <Button size="sm" variant="danger" onClick={() => void remove()}>{t("Move to trash")}</Button>
                <Button size="sm" variant="quiet" onClick={() => setConfirmRemove(false)}>{t("Cancel")}</Button>
              </>
            ) : (
              <IconButton icon="delete" label={t("Remove")} size="sm" onClick={() => setConfirmRemove(true)} />
            )}
          </div>
          {/* A textarea, so a long title wraps instead of running out of the column. */}
          <textarea
            rows={1}
            value={title ?? detail.title}
            aria-label={t("Task title")}
            className="block w-full resize-none border-0 bg-transparent p-0 font-[inherit] text-xl leading-tight font-semibold text-fg shadow-none outline-none focus:shadow-none focus:outline-none focus-visible:outline-none [field-sizing:content]"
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

        <section className="task-standing flex flex-col gap-4 rounded-card border border-line p-3.5" aria-label={t("Where it stands")} data-tone={standing.tone}>
          {/* The way through the board: a column is a step, pressed to move the task there. */}
          {columns.length > 0 && (
            <div className="flex gap-1" role="radiogroup" aria-label={t("Status")}>
              {stages.map((s) => {
                const current = s.state === "current";
                return (
                  <button
                    key={s.column.slug}
                    type="button"
                    role="radio"
                    aria-checked={current}
                    disabled={busy}
                    title={current ? (s.since ? t("In {column} since {day}", { column: s.column.label, day: dayOf(s.since) }) : t("In {column}", { column: s.column.label })) : t("Move to {column}", { column: s.column.label })}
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
          {!column && <Tag tone="ask" title={t("The task's status names no column of this board")}>{detail.status || t("no column")}</Tag>}

          <dl className="m-0 grid grid-cols-[48px_minmax(0,1fr)] gap-x-3 gap-y-3.5 text-sm">
            <dt className={LABEL}>{t("Now")}</dt>
            <dd className="m-0 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-semibold">{column?.label ?? (detail.status || t("no column"))}</span>
              {since !== undefined && <span className="text-fg-2" title={t("Since {when}", { when: new Date(since).toLocaleString(locale) })}>{t("for {span}", { span: span(Math.max(0, now - since)) })}</span>}
              {detail.due && <Tag tone={overdue ? "bad" : "neutral"}>{overdue ? t("overdue {date}", { date: detail.due }) : t("due {date}", { date: detail.due })}</Tag>}
              <span className="flex-1" />
              <Select value={detail.assignee ?? ""} aria-label={t("Assignee")} title={t("Who has it")} className="h-7 w-auto max-w-[190px] border-transparent bg-surface-2 px-2 text-sm shadow-none hover:bg-surface-3" disabled={busy} onChange={(e) => void save({ assignee: e.target.value || null })}>
                <option value="">{t("Unassigned")}</option>
                {me && <option value={me.actor}>👤 {t("{handle} (me)", { handle: me.handle })}</option>}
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

            <dt className={LABEL}>{t("Next")}</dt>
            <dd className="m-0 flex min-w-0 flex-col gap-2" aria-label={t("Next")}>
              <p className="m-0 flex items-start gap-1.5 text-md leading-snug font-semibold text-fg">
                <Icon name={toneIcon} className={cn("ms-sm mt-0.5 flex-none", toneColor)} />
                <span className="min-w-0">{standing.text}</span>
              </p>
              {handover && (
                <div className="flex min-w-0 flex-col gap-0.5 rounded-control border border-line bg-surface px-2.5 py-2" aria-label={t("Handed over with")}>
                  <span className="text-2xs font-semibold text-fg-2">
                    {actorOf(handover.actor).name || t("Handed over")}{Number.isNaN(handover.at) ? "" : ` · ${whenOf(handover.at, now)}`}
                  </span>
                  <LogText text={handover.note} lines={5} />
                </div>
              )}
              {nextStep >= 0 && (
                <label className="flex cursor-pointer items-start gap-2.5 rounded-control border border-line bg-surface px-2.5 py-2">
                  <input type="checkbox" className="mt-[3px] flex-none" checked={false} aria-label={t("Tick off the next step")} onChange={() => void tick(nextStep)} />
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-2xs font-semibold text-fg-2">{t("Next open step")}</span>
                    <span className="task-step line-clamp-3 [overflow-wrap:anywhere]" dangerouslySetInnerHTML={{ __html: renderInline(steps[nextStep].text) }} />
                  </span>
                </label>
              )}
              {/* Handing it over, where it is the next thing: what to add, who, send. */}
              {handing && handOver}
              <div className="flex flex-wrap items-center gap-2 empty:hidden">
                {standing.act === "watch" && working && (
                  <Button size="sm" variant="primary" icon="forum" onClick={() => open(working.href)}>{t("Watch it work")}</Button>
                )}
                {standing.act === "review" && done && (
                  <Button size="sm" variant="primary" icon="check" disabled={busy} onClick={() => void move(done.slug)} title={t("Move to {column}", { column: done.label })}>{t("Approve · mark {column}", { column: done.label.toLowerCase() })}</Button>
                )}
                {standing.act === "review" && <Button size="sm" icon="edit_note" {...askButton}>{t("Ask for changes")}</Button>}
                {handing && me && <Button size="sm" icon="person" disabled={busy} onClick={() => void save({ assignee: me.actor })}>{t("Take it myself")}</Button>}
                {standing.act === "continue" && sessions[0] && <Button size="sm" variant="primary" icon="forum" onClick={() => open(sessions[0].href)}>{t("Open its chat")}</Button>}
                {standing.act === "continue" && <Button size="sm" icon="play_arrow" {...askButton}>{t("Say what to do next")}</Button>}
                {!handing && standing.act !== "review" && standing.act !== "continue" && <Button size="sm" variant={holder?.me && standing.act === "start" ? "secondary" : "quiet"} icon="play_arrow" {...askButton}>{t("Get an agent's help")}</Button>}
                {following && standing.act !== "watch" && (
                  <Button size="sm" variant="quiet" icon="arrow_forward" disabled={busy} onClick={() => void move(following.slug)} title={t("Move to {column}", { column: following.label })}>{following.label}</Button>
                )}
              </div>
              {!handing && askOpen && handOver}
            </dd>

            <dt className={LABEL}>{t("So far")}</dt>
            <dd className="m-0 flex min-w-0 flex-col gap-1.5" aria-label={t("So far")}>
              {steps.length > 0 && (
                <div className="flex items-center gap-2.5">
                  <span className="h-1.5 w-28 flex-none overflow-hidden rounded-full bg-surface-3" aria-hidden>
                    <span className="block h-full rounded-full bg-ok" style={{ width: `${(stepsDone / steps.length) * 100}%` }} />
                  </span>
                  <span>{tr("<1>{done} of {total}</1> steps done", { done: stepsDone, total: steps.length }, <b className="font-semibold" />)}</span>
                </div>
              )}
              {last && last !== handover ? (
                <div className="flex min-w-0 flex-col gap-0.5 text-fg-2">
                  <span>
                    {entriesSince}
                    {sessions.length > 0 && ` · ${tn(sessions.length, "{n} chat", "{n} chats")}`}
                    {!detail.cloud && detail.files > 0 && ` · ${tn(detail.files, "{n} file", "{n} files")}`}
                  </span>
                  <span className="line-clamp-2 [overflow-wrap:anywhere]">
                    <span className="text-fg">{lastBy(last)}</span> {last.text}
                  </span>
                </div>
              ) : last ? (
                <span className="text-fg-2">
                  {entriesSince}
                  {sessions.length > 0 && ` · ${tn(sessions.length, "{n} chat", "{n} chats")}`}
                  {!detail.cloud && detail.files > 0 && ` · ${tn(detail.files, "{n} file", "{n} files")}`}
                </span>
              ) : (
                <span className="text-fg-2">{t("Nothing happened yet. Created {date}.", { date: detail.created })}</span>
              )}
            </dd>
          </dl>
        </section>

        <section className="flex flex-col gap-2" aria-label={t("Description")}>
          <div className="flex min-h-7 items-center gap-2">
            <h3 className={H3}>{t("Description")}</h3>
            {state !== "saved" && <span className={cn("text-xs", state === "error" ? "text-bad" : "text-fg-2")}>{state === "saving" ? t("Saving…") : state === "unsaved" ? t("Unsaved") : t("Not saved")}</span>}
            <span className="flex-1" />
            {editing && markdown === null && (
              <Button size="sm" variant="quiet" icon="code" title={t("Edit the text as markdown")} onClick={() => setMarkdown(notesNow)}>
                {t("Markdown")}
              </Button>
            )}
            {editing ? (
              markdown === null && <Button size="sm" icon="check" onClick={() => void closeEditor()}>{t("Done")}</Button>
            ) : (
              notesNow.trim() && <Button size="sm" variant="quiet" icon="edit" onClick={() => setEditing(true)}>{t("Edit")}</Button>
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
                {t("Add a description: what it is about, its steps as a checklist, when it is done.")}
              </button>
            )
          ) : (
            <div className="overflow-hidden rounded-card border border-line bg-surface">
              {markdown !== null ? (
                <>
                  <TextArea value={markdown} aria-label={t("Task markdown")} rows={14} className="rounded-none border-0 font-mono text-sm" onChange={(e) => setMarkdown(e.target.value)} />
                  <div className="flex items-center gap-2 border-t border-line px-[18px] py-2">
                    <Button size="sm" variant="primary" busy={busy} onClick={() => void saveMarkdown()}>{t("Save")}</Button>
                    <Button size="sm" variant="quiet" onClick={() => { setMarkdown(null); lastNotesRef.current = null; }}>{t("Cancel")}</Button>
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
                    <Suspense fallback={<Hint className="px-[18px] py-2">{t("Loading the editor…")}</Hint>}>
                      <DocEditor key={doc.key} markdown={doc.body} autoFocus onChange={schedule} onError={() => setMarkdown(detail.notes)} />
                    </Suspense>
                  ) : (
                    <Hint className="px-[18px] py-2">{t("Loading…")}</Hint>
                  )}
                </div>
              )}
            </div>
          )}
        </section>

        <section className="flex flex-col gap-2" aria-label={t("Activity")}>
          <div className="flex min-h-7 items-center gap-2">
            <h3 className={H3}>{t("History")}</h3>
            {events.length > 0 && <span className="text-xs text-fg-2 tabular-nums">{events.length}</span>}
            <span className="flex-1" />
            {mixed && (
              <Button size="sm" variant={milestones ? "secondary" : "quiet"} icon="flag" aria-pressed={milestones} title={milestones ? t("Show every entry") : t("Only where it was made, moved and handed over")} onClick={() => setMilestones((v) => !v)}>
                {t("Milestones")}
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <TextField value={comment} placeholder={t("Add a comment…")} aria-label={t("Log entry")} disabled={busy} onChange={(e) => setComment(e.target.value)} onKeyDown={onEnter(() => void log())} />
            <Button icon="send" busy={busy} disabled={!comment.trim()} onClick={() => void log()}>
              {t("Comment")}
            </Button>
          </div>
          {events.length === 0 ? (
            <Hint className="py-2">{t("Nothing happened yet")}</Hint>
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
                              {e.kind === "created"
                                ? who
                                  ? t("Created in {column}, assigned to {who}", { column: e.to ?? "", who })
                                  : t("Created in {column}", { column: e.to ?? "" })
                                : e.kind === "moved"
                                  ? `${e.from} → ${e.to}`
                                  : who
                                    ? t("Assigned to {who}", { who })
                                    : t("Unassigned@@no longer assigned")}
                            </span>
                          ) : (
                            by.name && <span className="font-semibold text-fg" title={e.actor}>{by.name}</span>
                          )}
                          {mark && by.name && <span title={e.actor}>{by.name}</span>}
                          <span className="tabular-nums">{e.time}</span>
                          {s && (
                            <Link href={s.href} className="text-fg-2 underline decoration-dotted hover:text-fg" title={t("Open the session {name} worked in", { name: s.name ?? s.agent })}>
                              {t("Open session")}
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
          <section className="flex flex-col gap-1" aria-label={t("Sessions")}>
            <h3 className={H3}>{t("Chats")}</h3>
            <div className="-mx-2 flex flex-col">
              {sessions.map((s) => (
                <Link key={s.id} href={s.href} className="flex items-center gap-2 rounded-control px-2 py-1 text-sm text-fg no-underline hover:bg-surface-2" title={s.title || s.id}>
                  <span className="flex-none">{s.emoji || "💬"}</span>
                  <span className="min-w-0 flex-1 truncate">{s.name ?? s.agent}</span>
                  <span className={cn("flex-none text-xs", s.busy ? "font-semibold text-accent" : "text-fg-2")}>{s.busy ? t("working") : fmtAgo(s.updatedAt)}</span>
                </Link>
              ))}
            </div>
          </section>
        )}

        {!detail.cloud && <section className="flex flex-col gap-2" aria-label={t("Files")}>
          <h3 className={H3}>{t("Files")}</h3>
          <div className="rounded-card border border-line bg-surface px-2 py-1" title={t("The task's folder: drop files on the list")}>
            <FileBrowser key={detail.ref} compact scope={`task:${detail.ref}`} dir={filesAt.dir} file={filesAt.file} onOpen={(dir, file) => setFilesAt({ dir, file })} />
          </div>
        </section>}

        {/* The facts, last: looked up, not read. */}
        <section className="flex flex-col gap-2" aria-label={t("Details")}>
          <h3 className={H3}>{t("Details")}</h3>
          <dl className="m-0 -mx-2 grid grid-cols-[76px_minmax(0,1fr)] items-center gap-x-2 gap-y-1 px-2 text-sm">
            <dt className="text-fg-2">{t("Due")}</dt>
            <dd className="m-0">
              <TextField type="date" value={due ?? detail.due ?? ""} aria-label={t("Due date")} className={cn(QUIET, "w-full max-w-[220px]")} onChange={(e) => setDue(e.target.value)} onBlur={() => commit("due", due)} onKeyDown={onEnter(() => commit("due", due))} />
            </dd>
            <dt className="text-fg-2">{t("Tags")}</dt>
            <dd className="m-0">
              <TextField value={tags ?? detail.tags.join(", ")} placeholder={t("None")} aria-label={t("Tags")} title={t("Comma-separated")} className={QUIET} onChange={(e) => setTags(e.target.value)} onBlur={() => commit("tags", tags)} onKeyDown={onEnter(() => commit("tags", tags))} />
            </dd>
          </dl>
          <TaskLinks refs={detail.refs} busy={busy} onChange={(refs) => void save({ refs })} />
          <div className="flex flex-col gap-0.5 text-xs text-fg-2">
            <span>{detail.updatedAt ? t("created {date} · changed {ago}", { date: detail.created, ago: fmtAgo(detail.updatedAt) }) : t("created {date}", { date: detail.created })}</span>
            <code className="font-mono text-2xs [overflow-wrap:anywhere]" title={t("How agents and the CLI refer to this task")}>task:{detail.slug}</code>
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
          {open ? t("Show less") : t("Show more")}
        </button>
      )}
    </div>
  );
}

/* ---------- a task ---------- */

const REF_ICONS: Record<string, string> = { presentations: "slideshow", contacts: "person", places: "location_on", events: "event", projects: "folder", knowledge: "menu_book", workflows: "account_tree", agents: "smart_toy", repos: "source", vibeables: "web", boards: "view_kanban", tasks: "task_alt" };

/**
 * What the task points at (its `refs:` — presentation:town-hall, contact:anna-meier …): one chip per
 * target opening its page, a missing one struck through; decks are linked from a list of them. The
 * agent working the task gets the same list in its context (taskContext), a deck with its folder.
 */
export function TaskLinks({ refs, busy, onChange }: { refs: string[]; busy: boolean; onChange: (refs: string[]) => void }) {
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
    <Field label={t("Links")} hint={t("What this task is about: its agent gets them with the task")}>
      <div className="flex flex-wrap items-center gap-1.5" role="list" aria-label={t("Links")}>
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
                <span className={cn("min-w-0 truncate", r && "text-fg-2 line-through")} title={r ? t("{token} — not found", { token }) : token}>{token}</span>
              )}
              <IconButton icon="close" label={t("Unlink {token}", { token })} size="sm" disabled={busy} onClick={() => onChange(refs.filter((x) => x !== token))} />
            </span>
          );
        })}
        {features.presentations && unlinked.length > 0 && (
          <Select value="" aria-label={t("Link a presentation")} className="h-7 w-auto max-w-full text-xs" disabled={busy} onChange={(e) => e.target.value && onChange([...refs, e.target.value])}>
            <option value="">{t("+ link a presentation…")}</option>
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
