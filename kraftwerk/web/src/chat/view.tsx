/** The chat view: loads a chat, follows its live events, and wires the thread and composer. */
import { useEffect, useMemo, useRef, useState } from "react";
import type { ChatAgentId, ChatMeta, StoredChatEvent } from "../types";
import { api, live as socket, useApi } from "../api";
import { Icon, Link, navigate, setPageTitle, useExpertMode, useFeatures } from "../shared";
import { announceTouched } from "../about";
import { VibeOffNote } from "../vibeables";
import { StripEnd } from "../sessions";
import { Button, EmptyState, Select, Tag } from "../ui";
import { liveState, mainSpeaker, SpeakerContext } from "./helpers";
import { Thread } from "./thread";
import { Composer } from "./composer";
import { AgentStatus } from "./agent-status";
import { t } from "../i18n";

export function ChatThread({
  id,
  agentName,
  agentDescription,
}: {
  id: string;
  agentName?: string;
  agentDescription?: string;
}) {
  const [meta, setMeta] = useState<ChatMeta | null>(null);
  // Renamed anywhere (its tab, another device): the pushed chat list carries the new title.
  const listedTitle = useApi("chats.list", {})?.chats.find((c) => c.id === id)?.title;
  useEffect(() => {
    if (listedTitle !== undefined) setMeta((m) => (m && m.title !== listedTitle ? { ...m, title: listedTitle } : m));
  }, [listedTitle]);
  const [events, setEvents] = useState<StoredChatEvent[]>([]);
  const [gone, setGone] = useState(false);
  const [forking, setForking] = useState(false);
  const [forkNote, setForkNote] = useState<string | null>(null);
  const features = useFeatures();
  const expert = useExpertMode();
  const allAgents = useApi("agents.list", {}, { interval: 30_000 })?.agents ?? [];
  // Its app is attached and taken off elsewhere too (in-context.tsx), and the agent's folder goes with it.
  const listed = useApi("chats.list", {})?.chats.find((c) => c.id === id);
  useEffect(() => {
    if (listed) setMeta((m) => (m && (m.vibeable !== listed.vibeable || m.cwd !== listed.cwd) ? { ...m, vibeable: listed.vibeable, cwd: listed.cwd } : m));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listed?.vibeable, listed?.cwd]);
  useSeen(id, !!listed?.unread && !listed.busy);
  const live = useMemo(() => liveState(events), [events]);

  useEffect(() => {
    let alive = true;
    let stop: (() => void) | undefined;
    api
      .call("chats.get", { id })
      .then((d) => {
        if (!alive) return;
        setMeta(d.meta);
        setEvents(d.events);
        const last = d.events[d.events.length - 1]?.seq ?? 0;
        let newest = last;
        stop = socket.subscribe(`chat.${id}`, { after: last }, (data) => {
          const ev = data as StoredChatEvent;
          // What the agent made or changed just now is marked on the chat's things (in-context.tsx); a replayed event is history.
          if (ev.seq > newest) {
            newest = ev.seq;
            if (ev.type === "touched") announceTouched({ chatId: id, things: ev.things });
          }
          // Switched to another harness (here or on another device): the chat runs on it from now on, without a session yet.
          if (ev.type === "agent_switched") setMeta((m) => (m && m.agent !== ev.agent ? { ...m, agent: ev.agent, sessions: undefined } : m));
          setEvents((prev) =>
            prev.some((p) => p.seq === ev.seq) ? prev : [...prev, ev]
          );
        });
      })
      .catch(() => alive && setGone(true));
    return () => {
      alive = false;
      stop?.();
    };
  }, [id]);

  // One turn at a time: the user's message opens it, turn_end or an error closes it.
  const busy = useMemo(() => {
    for (let i = events.length - 1; i >= 0; i--) {
      const type = events[i].type;
      if (type === "user_message") return true;
      if (type === "turn_end" || type === "error") return false;
    }
    return false;
  }, [events]);

  // Session title: server names the chat after the first message, but the
  // meta we hold was fetched before that — fall back to the first user
  // message so the heading + tab update live.
  const title = useMemo(() => {
    if (meta?.title) return meta.title;
    const first = events.find((e) => e.type === "user_message");
    return first && first.type === "user_message"
      ? first.text.replace(/\s+/g, " ").trim().slice(0, 80)
      : "";
  }, [meta, events]);

  // Browser tab: "<session> · <who> — <workspace>": what tells this tab from the next comes first (shared.tsx applyTitle).
  useEffect(() => {
    if (!meta) return;
    const who = agentName ?? (meta.scope.kind === "agent" ? meta.scope.slug : meta.agent);
    setPageTitle([title || t("New chat"), who].filter(Boolean).join(" · "));
    return () => setPageTitle("");
  }, [meta, title, agentName]);

  if (gone) return <EmptyState icon="chat_error">{t("Chat not found")}</EmptyState>;
  if (!meta) return <EmptyState>{t("Loading…")}</EmptyState>;

  // The chat names itself in its tab, and the tab's dot says whether it works or waits: no header of
  // its own. Expert detail keeps a quiet line here; the agent and model to pick are there for everyone.
  const noFork = meta.agent === "codex" || meta.agent === "antigravity";
  // What the chat runs on and with (fork, harness, context use, model, thinking, scope, folder): the bottom line of the input box, not a row above the conversation.
  const details = (
    <>
        {expert && meta.agent !== "pi" && meta.sessions?.main && (
          <Button
            size="sm"
            variant="quiet"
            icon="call_split"
            busy={forking}
            className={noFork ? "opacity-50" : undefined}
            disabled={busy}
            aria-disabled={noFork}
            title={noFork ? t("Not supported: {agent} has no session fork", { agent: meta.agent }) : t("Branch this conversation: a new chat with the same history, the original stays as it is")}
            onClick={async () => {
              if (noFork) return setForkNote(t("Fork is not supported by {agent}", { agent: meta.agent }));
              setForking(true);
              const r = await api.request("chats.fork", { id });
              setForking(false);
              if (!r.ok || !r.data?.id) return alert(r.error ?? t("Fork failed ({status})", { status: r.status }));
              const body = r.data;
              navigate(body.scope?.kind === "agent" ? `/agents/${encodeURIComponent(body.scope.slug)}/chat/${body.id}` : `/agents/chats/${body.id}`);
            }}
          >
            {forking ? t("Forking…") : t("Fork")}
          </Button>
        )}
        {expert && forkNote && <span className="text-2xs text-fg-2">{forkNote}</span>}
        {/* A phone keeps fork, the agent, the status and the model: the rest is detail for a wider screen. */}
        <AgentSwitch id={id} agent={meta.agent} busy={busy} onSwitched={setMeta} />
        <AgentStatus id={id} live={live} />
        {expert && meta.scope.kind === "run" && <TagLink href={`/runs/${meta.scope.runId}`}>{meta.scope.runId}</TagLink>}
        {expert && meta.scope.kind === "kraftwerk" && <Tag>{t("kraftwerk-aware")}</Tag>}
        {expert && meta.scope.kind === "knowledge" && (
          <TagLink href={meta.scope.bundle ? `/knowledge/${encodeURIComponent(meta.scope.bundle)}` : "/knowledge"}>
            knowledge{meta.scope.bundle ? `:${meta.scope.bundle}` : ""}
          </TagLink>
        )}
        {expert && meta.scope.kind === "agent" && (
          <span className="phone:hidden">
            <TagLink href={`/agents/${encodeURIComponent(meta.scope.slug)}/info`}>agent:{meta.scope.slug}</TagLink>
          </span>
        )}
        {expert && (
          <span className="rid max-w-[26ch] min-w-0 truncate font-mono text-2xs text-fg-2 [direction:rtl] phone:hidden" title={meta.cwd}>
            {meta.cwd}
          </span>
        )}
    </>
  );
  return (
    <>
    <div className="chat-thread flex min-h-0 w-full flex-1 animate-rise flex-col">
      {meta.scope.kind === "agent" && !meta.scope.routine && (
        <StripEnd>
          <ChatProject id={id} project={meta.project} onFiled={(project) => setMeta((m) => (m ? { ...m, project } : m))} />
        </StripEnd>
      )}
      {meta.vibeable && !features.vibeables && <VibeOffNote chatId={id} slug={meta.vibeable} onClosed={setMeta} />}
      <SpeakerContext.Provider value={() => mainSpeaker(meta.scope, allAgents, agentName)}>
        <Thread id={id} events={events} busy={busy} />
        <Composer id={id} busy={busy} scope={meta.scope} footer={details} commands={live.commands} canSteer={meta.agent !== "pi"} account={live.auth && live.auth.kind !== "none" ? live.auth.email ?? live.auth.label : undefined} />
      </SpeakerContext.Provider>
    </div>
    </>
  );
}

/**
 * The chat on screen is read: when it opens, and when something came in while it is looked at (`news`) — once the
 * agent is through, so that leaving in the middle of its turn leaves the end of it new. In a tab nobody looks at,
 * nothing is read until somebody does. The mark is the person's, on every device (core/chat/marks.ts).
 */
function useSeen(id: string, news: boolean) {
  const opened = useRef<string | undefined>(undefined);
  useEffect(() => {
    const mark = () => {
      if (document.visibilityState !== "visible" || (opened.current === id && !news)) return;
      opened.current = id;
      void api.request("chats.seen", { id, body: {} }).catch(() => null);
    };
    mark();
    document.addEventListener("visibilitychange", mark);
    return () => document.removeEventListener("visibilitychange", mark);
  }, [id, news]);
}

const HARNESSES: ChatAgentId[] = ["claude", "codex", "antigravity", "pi"];

/**
 * Which harness the chat runs on, switchable between turns: the next
 * message starts the picked one fresh, with the conversation so far as
 * context (chats.setAgent).
 */
function AgentSwitch({ id, agent, busy, onSwitched }: { id: string; agent: ChatAgentId; busy: boolean; onSwitched: (meta: ChatMeta) => void }) {
  const [switching, setSwitching] = useState(false);
  return (
    <Select
      className="h-7 w-auto rounded-full border-transparent bg-transparent px-2 pr-6 text-xs text-fg-2 shadow-none hover:bg-surface-2"
      value={agent}
      disabled={busy || switching}
      aria-label={t("Agent")}
      title={busy ? t("Wait for the turn to finish to switch the agent") : t("Go on with another agent: it starts fresh and reads the conversation so far")}
      onChange={async (e) => {
        setSwitching(true);
        const r = await api.request("chats.setAgent", { id, body: { agent: e.target.value } }).catch(() => null);
        setSwitching(false);
        if (r?.ok) onSwitched(r.data);
        else alert(r?.error ?? t("Could not switch the agent"));
      }}
    >
      {HARNESSES.map((a) => (
        <option key={a} value={a}>
          {a}
        </option>
      ))}
    </Select>
  );
}

/** A status tag that links somewhere: the run, the bundle, the agent a chat is about. */
function TagLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="no-underline hover:opacity-80">
      <Tag>{children}</Tag>
    </Link>
  );
}

/**
 * Which project an agent's chat is filed under: the agent reads that
 * project's context from its next message on, and the chat is listed with
 * the project. Nothing to pick while the workspace has no projects.
 */
function ChatProject({ id, project, onFiled }: { id: string; project?: string; onFiled: (project: string | undefined) => void }) {
  const projects = useApi("projects.list", {}, { interval: 60_000 });
  const [saving, setSaving] = useState(false);
  const list = projects?.enabled === false ? [] : (projects?.projects ?? []);
  if (!list.length && !project) return null;
  return (
    <label className="inline-flex items-center gap-1 text-fg-2" title={t("File this chat under a project: the agent works in its context")}>
      <Icon name="folder" className="ms-sm" />
      <Select
        aria-label={t("Project")}
        className="h-7 w-auto max-w-[180px] py-0 pl-2 text-sm"
        value={project ?? ""}
        disabled={saving}
        onChange={async (e) => {
          const next = e.target.value || null;
          setSaving(true);
          const r = await api.request("chats.setProject", { id, body: { project: next } }).catch(() => null);
          setSaving(false);
          if (r?.ok) onFiled(next ?? undefined);
        }}
      >
        <option value="">{t("No project")}</option>
        {list.map((p) => (
          <option key={p.slug} value={p.slug}>
            {p.title}
          </option>
        ))}
      </Select>
    </label>
  );
}
