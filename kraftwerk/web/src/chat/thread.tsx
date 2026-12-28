/** The thread: the blocks in order, the waiting line, and how each block renders (messages, activity, plans, files, failures). */
import { useEffect, useMemo, useRef, useState } from "react";
import { marked } from "marked";
import { asHtml, safeHtml, vouchedHtml, type SafeHtml } from "../safe-html";
import { outLinks } from "../refs";
import { linkRefs } from "../refs";
import type {
  Compaction,
  SessionFailure,
  StoredChatEvent,
} from "../types";
import { api, withBase } from "../api";
import { Icon, Link, chatFilesKey, fileOfKey, fmtDuration, thingHref, useExpertMode } from "../shared";
import { fileUrl, iconOfName } from "../files";
import { Button, cn, Dot, EmptyState, Eyebrow, type DotTone } from "../ui";
import { awaitsAnswer, useSpeaker } from "./helpers";
import { toBlocks, type Block } from "./blocks";
import { PermissionCard, QuestionCard } from "./asks";
import { currentStep, lastActivity, stepKind, stepText, summarizeSteps, turnStartedAt, type StepKind } from "../../../src/core/chat/activity";
import { Signal } from "../signal";
import { t, tn } from "../i18n";

/** The states a helper (subagent) or a background task reports, in words. */
const STATE: Record<string, string> = {
  running: t("running"),
  paused: t("paused"),
  completed: t("completed"),
  failed: t("failed"),
  cancelled: t("cancelled"),
  stopped: t("stopped"),
  disconnected: t("disconnected"),
};
const stateWord = (s: string): string => STATE[s] ?? s;

/** The kinds of tool calls the harnesses report (ACP), for the expert view's lines. */
const TOOL_KIND: Record<string, string> = {
  read: t("read"),
  edit: t("edit"),
  delete: t("delete"),
  move: t("move"),
  search: t("search"),
  execute: t("execute"),
  think: t("think"),
  fetch: t("fetch"),
  other: t("other"),
};

/** What a failure is about (SessionFailure.category). */
const FAILURE_CATEGORY: Record<string, string> = {
  connection: t("connection"),
  access: t("access"),
  limit: t("limit"),
  request: t("request"),
  service: t("service"),
  unknown: t("unknown"),
};

/** What the agent did between its messages: one folded line in the plain view, a line each in expert mode. */
const STEP_KINDS = new Set(["tool", "subagent", "task", "files"]);

/** A stretch of work in the plain view: the activity blocks between two messages, folded into one line. */
type StepsBlock = { kind: "steps"; items: Block[]; key: string };

/**
 * The plain view's thread: the conversation, with each stretch of work folded into one line
 * ("7 steps · ran 4 commands, read 2 files") that opens into the steps in plain words. The agent's
 * thinking stays out; expert mode shows that and every raw line.
 */
function foldSteps(all: Block[]): Array<Block | StepsBlock> {
  const out: Array<Block | StepsBlock> = [];
  let open: StepsBlock | undefined;
  for (const b of all) {
    if (b.kind === "thought") continue;
    if (STEP_KINDS.has(b.kind)) {
      if (!open) out.push((open = { kind: "steps", items: [], key: `s${b.key}` }));
      open.items.push(b);
    } else {
      open = undefined;
      out.push(b);
    }
  }
  return out;
}

export function Thread({ id, events, busy }: { id: string; events: StoredChatEvent[]; busy: boolean }) {
  const expert = useExpertMode();
  const blocks = useMemo<Array<Block | StepsBlock>>(() => {
    const all = toBlocks(events);
    return expert ? all : foldSteps(all);
  }, [events, expert]);
  const speaker = useSpeaker();
  const waiting = useMemo(() => awaitsAnswer(events), [events]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [blocks, busy]);

  return (
    <div
      className="-mx-5 flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto px-[22px] pt-3.5 pb-5 [&>:nth-last-child(-n+3)]:animate-rise"
      ref={scrollRef}
      onScroll={(e) => {
        const el = e.currentTarget;
        stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
      }}
    >
      {blocks.length === 0 && (
        <EmptyState className="m-auto">{t("Say something — the agent starts on your first message")}</EmptyState>
      )}
      {blocks.map((b, i) => (
        <div key={b.key} className="contents">
          {b.kind === "steps" ? <Steps g={b} live={busy && blocks.slice(i + 1).every((x) => x.kind === "made")} /> : <BlockView b={b} chatId={id} />}
        </div>
      ))}
      {busy && waiting && (
        // A turn that stopped for an approval or a question is not working: it waits for you.
        <div className="chat-working waiting flex items-center gap-2 text-xs font-semibold text-bad">
          <Signal glyph="chats" state="waiting" size={20} /> <span className="animate-breathe">{t("{name} is waiting for you", { name: speaker() })}</span>
        </div>
      )}
      {busy && !waiting && <WorkingLine events={events} name={speaker()} />}
    </div>
  );
}

/** The time now, ticking once a second while something is under way. */
function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [on]);
  return now;
}

/** "Max is thinking": the whole line, so each language says it its own way. */
const activityLine = (activity: "thinking" | "working" | "writing", name: string): string =>
  activity === "thinking" ? t("{name} is thinking", { name }) : activity === "writing" ? t("{name} is writing", { name }) : t("{name} is working", { name });

/**
 * What the agent is doing right now, read off the events as they come in: whether it thinks, works or
 * writes, the step under way in plain words ("Run the tests", "reading notes.md"), and how long the
 * turn has taken. It used to say "is working…" whatever happened.
 */
function WorkingLine({ events, name }: { events: StoredChatEvent[]; name: string }) {
  const activity = lastActivity(events);
  const step = activity === "working" ? currentStep(events) : undefined;
  const started = turnStartedAt(events);
  const now = useNow(true);
  const elapsed = started ? Math.max(0, now - Date.parse(started)) : 0;
  return (
    <div className="chat-working flex min-w-0 items-center gap-2 text-xs text-fg-2">
      <Signal glyph="chats" state={activity} size={20} />{" "}
      <span className="animate-breathe flex-none">
        {activityLine(activity, name)}
        {step ? "" : "…"}
      </span>
      {step && (
        <span className="chat-step min-w-0 truncate" title={step}>
          · {step}
        </span>
      )}
      {elapsed >= 5000 && <span className="chat-elapsed flex-none tabular-nums opacity-70">· {fmtDuration(elapsed)}</span>}
    </div>
  );
}

const upperFirst = (s: string): string => (s ? s[0].toUpperCase() + s.slice(1) : s);
const fileName = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p;

/** One step of a folded stretch, as the plain view tells it: how it went, what kind it is, and the words for it. */
function stepRow(b: Block, live: boolean): { tone: DotTone; kind?: StepKind; text: string } {
  switch (b.kind) {
    case "tool": {
      const through = b.status === "completed" || b.status === "failed";
      const running = !through && live;
      const text = stepText({ title: b.title, kind: b.toolKind, note: b.note, paths: b.paths, compaction: b.compaction }, running);
      return { tone: b.status === "completed" ? "ok" : b.status === "failed" ? "bad" : running ? "working" : "idle", kind: stepKind(b.toolKind), text: b.status === "failed" ? `${text} · ${t("did not work")}` : text };
    }
    case "subagent":
      return { tone: stateTone(b.state, live ? "working" : "idle"), kind: "helper", text: `${t("A helper, {name}: {task}", { name: b.name, task: b.task })}${b.state && b.state !== "completed" ? ` · ${stateWord(b.state)}` : ""}` };
    case "task":
      return { tone: stateTone(b.state, live ? "working" : "idle"), kind: "background", text: `${t("In the background, {name}: {what}", { name: b.name, what: b.summary ?? b.description })}${b.state && b.state !== "running" && b.state !== "completed" ? ` · ${stateWord(b.state)}` : ""}` };
    case "files": {
      const names = b.paths.map(fileName);
      const shown = names.slice(0, 6).join(", ");
      const n = names.length;
      const changed = !shown
        ? tn(n, "{n} file changed", "{n} files changed")
        : n > 6
          ? t("{n} files changed: {files} and {more} more", { n, files: shown, more: n - 6 })
          : tn(n, "{n} file changed: {files}", "{n} files changed: {files}", { files: shown });
      return { tone: "ok", text: `${changed}${b.note ? ` · ${b.note}` : ""}` };
    }
    default:
      return { tone: "idle", text: "" };
  }
}

/**
 * A stretch of work, folded: how many steps and of what kind, one click from the list of them in
 * plain words. `live`: the turn is still at it, so the count grows and the last step may be under way.
 */
function Steps({ g, live }: { g: StepsBlock; live: boolean }) {
  const rows = g.items.map((b) => ({ key: b.key, ...stepRow(b, live) }));
  const steps = rows.filter((r) => r.kind);
  const failed = rows.filter((r) => r.tone === "bad").length;
  const working = live && rows.some((r) => r.tone === "working");
  const summary = steps.length
    ? `${live ? tn(steps.length, "{n} step so far", "{n} steps so far") : tn(steps.length, "{n} step", "{n} steps")} · ${summarizeSteps(steps.map((r) => r.kind!))}${failed ? ` · ${t("{n} did not work", { n: failed })}` : ""}`
    : rows.map((r) => r.text).join(" · ");
  return (
    <details className="chat-steps group/steps max-w-[min(90ch,100%)] self-start text-xs text-fg-2" data-steps={steps.length}>
      <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-control px-0.5 py-0.5 select-none hover:text-fg [&::-webkit-details-marker]:hidden">
        <Dot tone={failed ? "bad" : working ? "working" : live ? "idle" : "ok"} />
        <span className="chat-steps-summary min-w-0 [overflow-wrap:anywhere]">{upperFirst(summary)}</span>
        {steps.length > 0 && <Icon name="expand_more" className="ms-sm flex-none opacity-70 group-open/steps:rotate-180" />}
      </summary>
      {steps.length > 0 && (
        <ol className="chat-steps-list m-0 mt-1 ml-[3px] flex max-h-72 list-none flex-col gap-1 overflow-y-auto border-l-2 border-line py-1 pl-3">
          {rows.map((r) => (
            <li key={r.key} className="flex items-start gap-2 leading-[1.45]">
              <span className="mt-[5px] grid flex-none">
                <Dot tone={r.tone} />
              </span>
              <span className="min-w-0 [overflow-wrap:anywhere]">{upperFirst(r.text)}</span>
            </li>
          ))}
        </ol>
      )}
    </details>
  );
}

/**
 * The inspector's own addresses an agent writes (`/api/chats/<id>/attachments/…`, `/api/runs/…/file`) are the
 * workspace's: behind the hub's `/w/<slug>` they get that prefix, or the picture would ask the hub for it.
 */
function onBase(html: SafeHtml): SafeHtml {
  return api.baseUrl ? vouchedHtml(html.replace(/(\s(?:src|href)=")\/api\//g, (_, attr: string) => `${attr}${withBase("/api/")}`)) : html;
}

/** Agent replies are markdown — render them (sanitized; images/links included). */
function AgentMessage({ text, small }: { text: string; small?: boolean }) {
  // Links to the web open in a new tab.
  // References (contact:anna-meier, place:…, project:…) link to their pages.
  const html = useMemo(() => outLinks(linkRefs(onBase(safeHtml(marked.parse(text, { async: false }))))), [text]);
  return (
    <div
      className={cn(
        "md-body h-auto self-stretch overflow-visible p-0 break-words text-fg",
        small ? "font-sans text-sm leading-[1.6]" : "font-sans text-reading",
        "[&_img]:my-1 [&_img]:block [&_img]:rounded-xl [&_pre]:max-w-full"
      )}
      dangerouslySetInnerHTML={asHtml(html)}
    />
  );
}

/** What the agent did, one line each: a dot for how it went, the kind, then the command or title. */
function Activity({ tone, kind, kindTone, children, extra }: { tone: DotTone; kind?: string; kindTone?: "ask"; children: React.ReactNode; extra?: React.ReactNode }) {
  return (
    // On a phone the text goes under the kind instead of a column beside it, which left it a third of the width.
    <div className="flex max-w-[min(90ch,100%)] items-start gap-2 self-start px-0.5 font-mono text-2xs text-fg-2 phone:flex-wrap phone:gap-y-0.5">
      <span className="mt-[3px] grid">
        <Dot tone={tone} />
      </span>
      <span className={cn("min-w-16 shrink-0 first-letter:uppercase", kindTone === "ask" && "text-ask")}>{kind}</span>
      <span className="min-w-0 leading-[1.5] [overflow-wrap:anywhere] whitespace-pre-wrap phone:basis-full phone:ps-4">{children}</span>
      {extra}
    </div>
  );
}

const stateTone = (state?: string, running: DotTone = "working"): DotTone =>
  state === "completed" ? "ok" : state === "failed" ? "bad" : state === "running" || state === undefined ? running : "idle";

function BlockView({ b, chatId, nested }: { b: Block; chatId: string; nested?: boolean }) {
  switch (b.kind) {
    case "user":
      return (
        // What a person said is a bubble on the right, as wide as its text; the agent's reply keeps the full width.
        <div
          className={cn(
            "msg user my-1.5 max-w-[min(72ch,85%)] self-end rounded-2xl rounded-br-md bg-[color-mix(in_srgb,var(--accent)_7%,var(--surface-1))] px-4 py-2.5 text-md leading-[1.55] break-words whitespace-pre-wrap text-fg",
            b.steered && "border border-ask"
          )}
        >
          {b.steered && <Eyebrow className="mb-0.5 block text-3xs opacity-70">{t("Steered in")}</Eyebrow>}
          {/* A remote member's message says who sent it; this machine's own stay as they were. */}
          {b.by?.email && (
            <Eyebrow className="mb-0.5 block text-3xs normal-case opacity-70">
              <span title={b.by.email}>@{b.by.handle}</span>
            </Eyebrow>
          )}
          {b.text}
          {b.attachments && b.attachments.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-2">
              {b.attachments.map((a) => {
                const href = api.url("chats.attachment", { id: chatId, name: a.name });
                return a.mimeType.startsWith("image/") ? (
                  <a key={a.name} href={href} target="_blank" rel="noreferrer" title={a.name}>
                    <img src={href} alt={a.name} className="block max-h-60 max-w-full rounded-lg" />
                  </a>
                ) : (
                  <a key={a.name} className="inline-flex items-center gap-1 text-xs text-inherit underline" href={href} target="_blank" rel="noreferrer">
                    <Icon name="attach_file" className="ms-sm" /> {a.name}
                  </a>
                );
              })}
            </div>
          )}
        </div>
      );
    case "agent":
      return <AgentMessage text={b.text} small={nested} />;
    case "thought":
      return (
        <details className="self-stretch">
          <summary className="cursor-pointer text-xs font-medium text-fg-2 select-none">{t("Thinking")}</summary>
          <div className="mt-1 border-l-2 border-line px-3 py-2 text-xs break-words whitespace-pre-wrap text-fg-2">{b.text}</div>
        </details>
      );
    case "tool":
      return (
        <Activity tone={b.status === "completed" ? "ok" : b.status === "failed" ? "bad" : "working"} kind={b.compaction ? t("compact") : b.toolKind && (TOOL_KIND[b.toolKind] ?? b.toolKind)} kindTone={b.compaction ? "ask" : undefined}>
          {b.compaction ? compactionLabel(b.compaction, b.status) : b.title}
        </Activity>
      );
    case "subagent":
      return (
        <details className="max-w-[90ch] self-stretch" open={!b.state}>
          <summary className="cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden">
            <Activity tone={stateTone(b.state)} kind={t("subagent")}>
              <b>{b.name}</b> — {b.task}
              {b.state && b.state !== "completed" && <span className="opacity-70"> · {stateWord(b.state)}</span>}
            </Activity>
          </summary>
          <div className="mt-1.5 mb-1 ml-[3px] flex flex-col gap-2.5 border-l-2 border-line py-1.5 pl-3.5">
            {b.children.length === 0 && <div className="font-mono text-2xs text-fg-2 opacity-70">{t("Working…")}</div>}
            {b.children.map((c) => (
              <BlockView key={c.key} b={c} chatId={chatId} nested />
            ))}
          </div>
        </details>
      );
    case "task":
      return (
        <Activity
          tone={stateTone(b.state, "working")}
          kind={b.taskType}
          kindTone="ask"
          extra={
            b.canStop &&
            (b.state === "running" || b.state === "paused") && (
              <button
                type="button"
                className="ml-2 cursor-pointer rounded-lg border border-line bg-transparent px-1.5 py-px font-[inherit] text-3xs text-inherit first-letter:uppercase hover:border-bad hover:text-bad"
                title={t("Stop this background task (the turn goes on)")}
                onClick={() =>
                  api.request("chats.stopTask", { id: chatId, body: { taskId: b.taskId } }).catch(() => {})
                }
              >
                {t("Stop")}
              </button>
            )
          }
        >
          <b>{b.name}</b> — {b.summary ?? b.description}
          {b.state && b.state !== "running" && b.state !== "completed" && <span className="opacity-70"> · {stateWord(b.state)}</span>}
        </Activity>
      );
    case "plan":
      return (
        <div className={cn("max-w-[76ch] self-start rounded-xl bg-surface-2 px-3.5 py-2.5 text-sm text-fg-2", b.removed && "opacity-55")}>
          <div className="mb-1 flex items-baseline gap-2">
            <Eyebrow>{t("Plan")}</Eyebrow>
            <span className="font-mono text-2xs">
              {b.entries.filter((e) => e.status === "completed").length}/{b.entries.length}
            </span>
          </div>
          <ul className="m-0 flex list-none flex-col gap-[3px] p-0">
            {b.entries.map((e, i) => (
              <li
                key={i}
                className={cn(
                  "flex items-start gap-1.5 leading-[1.45]",
                  e.status === "completed" && "line-through opacity-60",
                  e.status === "in_progress" && "font-semibold text-fg"
                )}
              >
                <Icon
                  name={e.status === "completed" ? "check_circle" : e.status === "in_progress" ? "play_circle" : "radio_button_unchecked"}
                  className={cn("ms-sm mt-0.5 shrink-0", e.status === "in_progress" && "text-accent")}
                />
                <span>{e.content}</span>
              </li>
            ))}
          </ul>
        </div>
      );
    case "files":
      return (
        <Activity tone="ok" kind={t("changed")}>
          {b.paths.join("\n")}
          {(!b.complete || b.note) && <span className="opacity-70"> · {b.note ?? t("list may be incomplete")}</span>}
        </Activity>
      );
    case "made":
      return <MadeFiles files={b.files} chatId={chatId} />;
    case "question":
      return <QuestionCard b={b} chatId={chatId} />;
    case "permission":
      return <PermissionCard b={b} chatId={chatId} />;
    case "error":
      return (
        <div className="flex items-center gap-1 self-start text-sm text-bad">
          <Icon name="error" className="ms-sm" /> {b.text}
        </div>
      );
    case "failure":
      return <FailureCard b={b} chatId={chatId} />;
    case "switch":
      return (
        <div className="flex items-center gap-2 self-stretch text-2xs text-fg-2" title={t("The chat went on with {agent} instead of {from}", { agent: b.agent, from: b.from })}>
          <span className="h-px flex-1 bg-line" />
          <Icon name="swap_horiz" className="ms-sm" /> {t("now on {agent} · it reads the conversation so far", { agent: b.agent })}
          <span className="h-px flex-1 bg-line" />
        </div>
      );
  }
}

/** The files a turn made or changed: a card each, which opens the chat's files at it, with this chat beside them. */
function MadeFiles({ files, chatId }: { files: string[]; chatId: string }) {
  return (
    // made-files: the tests find the cards by it.
    <div className="made-files flex max-w-full flex-wrap gap-2 self-start" role="group" aria-label={t("Files from this turn")}>
      {files.map((key) => {
        const f = fileOfKey(key);
        if (!f) return null;
        const icon = iconOfName(f.name);
        return (
          <Link
            key={key}
            href={`${thingHref(chatFilesKey(chatId), chatId)}&file=${encodeURIComponent(key)}`}
            data-file={key}
            title={t("Open {name} beside the chat", { name: f.name })}
            className="flex max-w-[min(320px,100%)] min-w-0 items-center gap-2.5 rounded-control border border-line bg-surface py-1.5 pr-3 pl-1.5 text-fg no-underline transition-colors hover:bg-surface-2"
          >
            <span className="grid size-9 flex-none place-items-center overflow-hidden rounded-md bg-surface-2 text-fg-2">
              {icon === "image" ? <img src={fileUrl(f.scope, f.path)} alt="" loading="lazy" className="size-full object-cover" /> : <Icon name={icon} />}
            </span>
            <span className="min-w-0 truncate text-sm font-medium">{f.name}</span>
          </Link>
        );
      })}
    </div>
  );
}

const FAILURE_ACTION_LABEL: Record<SessionFailure["actions"][number], string> = {
  retry: t("Try again"),
  login: t("Sign in again"),
  new_session: t("Start a fresh session"),
};

/**
 * What the harness reported about its session (a rate limit, an expired
 * login, a provider outage) with the action it recommends. Live until the
 * next turn ends; then it stays as history, without buttons.
 */
function FailureCard({ b, chatId }: { b: Extract<Block, { kind: "failure" }>; chatId: string }) {
  const [sending, setSending] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const f = b.failure;
  const live = !b.resolved && !note;

  async function act(action: SessionFailure["actions"][number]) {
    if (action === "login") {
      setNote(t("Sign in again in a terminal (claude login, codex login, or agy acp --login), then send your message again."));
      return;
    }
    setSending(true);
    try {
      if (action === "retry") {
        if (!b.retryText) return setNote(t("Nothing to retry — send a message"));
        await api.request("chats.message", { id: chatId, body: { text: b.retryText } });
      } else {
        const r = await api.request("chats.resetSession", { id: chatId });
        if (!r.ok) setNote(r.error ?? t("Reset failed ({status})", { status: r.status }));
      }
    } catch {
      /* offline: the buttons stay */
    } finally {
      setSending(false);
    }
  }

  return (
    <div
      className={cn(
        "max-w-[76ch] self-start rounded-2xl px-4 py-3",
        f.severity === "warning" ? "bg-ask-soft text-on-ask-soft" : "bg-bad-soft text-on-bad-soft",
        !live && "opacity-70"
      )}
    >
      <div className="flex items-center gap-1.5 text-base">
        <Icon name={f.severity === "warning" ? "warning" : "error"} className="ms-sm" />
        <Eyebrow className="mr-1 font-bold text-inherit">{FAILURE_CATEGORY[f.category] ?? f.category}</Eyebrow> {f.title}
      </div>
      {f.details && <div className="mt-1.5 text-xs break-words whitespace-pre-wrap">{f.details}</div>}
      {note && <div className="mt-1.5 text-xs break-words whitespace-pre-wrap">{note}</div>}
      {live && f.actions.length > 0 && (
        <div className="mt-2.5 flex flex-wrap gap-2">
          {f.actions.map((a) => (
            <Button key={a} size="sm" disabled={sending} className="border-current text-inherit" onClick={() => act(a)}>
              {FAILURE_ACTION_LABEL[a]}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}

/** "Compact conversation · 142k → 31k tokens · automatic" */
function compactionLabel(c: Compaction, status?: string): string {
  const k = (n: number) => (n >= 10_000 ? `${Math.round(n / 1000)}k` : String(n));
  const parts = [status === "completed" ? t("Context compacted") : status === "failed" ? t("Compaction failed") : t("Compacting context")];
  if (c.preTokens != null && c.postTokens != null) parts.push(t("{pre} → {post} tokens", { pre: k(c.preTokens), post: k(c.postTokens) }));
  else if (c.preTokens != null) parts.push(t("{n} tokens", { n: k(c.preTokens) }));
  if (c.trigger) parts.push(c.trigger === "manual" ? t("manual") : c.trigger === "automatic" ? t("automatic") : c.trigger);
  if (c.error) parts.push(c.error);
  return parts.join(" · ");
}
