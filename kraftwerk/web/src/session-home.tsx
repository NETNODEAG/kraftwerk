import { useEffect, useRef, useState } from "react";
import { api, failure, useApi } from "./api";
import { ChatCard, ProjectSelect, sendFirst, useOpen, useProjectChoices } from "./chat-card";
import { Icon, PROJECT_ASSISTANT } from "./shared";
import { Popover } from "./ui";
import type { Agent, ChatAgentId } from "./types";

/**
 * A place's composer — at the head of its info while nothing is open in it
 * (`ContextPanel`), and alone in the chat column when a new chat is asked
 * for: it starts
 * a session — with the place's default (a project's assistant, Ralv) or
 * with a specific agent from the picker — then whatever the place pins
 * (`children`, e.g. a project's apps). The place's sessions are in the list
 * beside it (`ArtifactsList`), not here. Used by a project (`ProjectHome` in
 * projects.tsx), by Ralv (`RalvHome`) and by an agent (`AgentHome`, both in
 * agents/landing.tsx).
 */

export interface HomeDefault {
  emoji: string;
  name: string;
  /** Under the name in the picker. */
  sub?: string;
  /** Beside the send button while the default is picked. */
  hint?: string;
}

export function SessionHome({
  placeholder,
  byDefault,
  firstGroup,
  agentHint,
  exclude,
  create,
  pickProject,
  defaultControls,
  children,
}: {
  placeholder: string;
  byDefault: HomeDefault;
  /** Agents listed first under their own heading (a project's team). */
  firstGroup?: { label: string; slugs: Set<string> };
  /** Beside the send button while an agent is picked. */
  agentHint?: string;
  /** An agent left out of the picker: the default itself, on an agent's overview. */
  exclude?: string;
  /** Start a session: with the default (agent undefined) or the agent picked; resolves to the new chat's id and route, or an error. */
  create: (agent: string | undefined, project?: { slug: string; harness: ChatAgentId }) => Promise<{ id: string; href: string } | { error: string }>;
  /**
   * Offer the projects beside who the session is with. "assistant": with a project picked the default becomes
   * that project's assistant (Ralv's overview); "filed": the default stays, the session is filed under the project.
   */
  pickProject?: "assistant" | "filed";
  /** Beside the pickers while the default itself (no agent, no project) is picked: what it runs on (Ralv's agent and model). */
  defaultControls?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const agents = useApi("agents.list", {}, { interval: 30_000 });
  const [who, setWho] = useState("");
  const [project, setProject] = useState("");
  const choices = useProjectChoices();
  const inProject = pickProject ? choices.find((p) => p.slug === project) : undefined;
  if (inProject && pickProject === "assistant") byDefault = { ...PROJECT_ASSISTANT, sub: `the assistant of ${inProject.title}`, hint: `in ${inProject.title}` };
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Focus the composer on arrival — unless a dialog (the edit modal over the columns) has the focus.
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!document.querySelector("[role=dialog]")) input.current?.focus();
  }, []);
  const roster = (agents?.agents ?? []).filter((a) => !a.archived);
  const all = roster.filter((a) => a.slug !== exclude);
  const first = firstGroup ? all.filter((a) => firstGroup.slugs.has(a.slug)) : [];
  const others = firstGroup ? all.filter((a) => !firstGroup.slugs.has(a.slug)) : all;
  const picked = who ? all.find((a) => a.slug === who) : undefined;

  const open = useOpen();
  const start = async (files: File[]) => {
    if (busy) return;
    setBusy(true);
    setError("");
    const r = await create(who || undefined, inProject);
    if ("error" in r) {
      setBusy(false);
      return setError(r.error), false;
    }
    const failed = await sendFirst(r.id, text, files);
    if (failed) {
      setBusy(false);
      return setError(failed), false;
    }
    // Through the screen's own way of opening, so a chat started beside a thing keeps the thing (app.tsx).
    open(r.href);
  };

  const whoLabel = picked ? `${picked.emoji || "🤖"} ${picked.name}` : `${byDefault.emoji} ${byDefault.name}`;
  const agentItem = (a: Agent, close: () => void) => (
    <WhoItem
      key={a.slug}
      emoji={a.emoji || "🤖"}
      name={a.name}
      sub={a.description}
      on={who === a.slug}
      onClick={() => {
        setWho(a.slug);
        close();
      }}
    />
  );

  return (
    // session-home: where it sits — the middle of the chat column, the head of a place's info — is the shell's (shell.css).
    <div className="session-home flex animate-rise flex-col gap-7">
      <ChatCard
        label="start a session"
        value={text}
        onChange={setText}
        inputRef={input}
        inputLabel="new session"
        placeholder={placeholder}
        onSend={start}
        sendLabel="start session"
        busy={busy}
        error={error}
        skills
        who={who}
        onWho={(slug) => all.some((a) => a.slug === slug) && setWho(slug)}
        attach
        hint={picked ? (agentHint ?? "") : (byDefault.hint ?? "")}
        controls={
          <>
            <Popover
              className="max-h-[50vh] overflow-y-auto"
              trigger={({ open, toggle }) => (
                <button
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={open}
                  aria-label="session with"
                  className="inline-flex cursor-pointer items-center gap-1 rounded-full border-0 bg-transparent px-2.5 py-1 text-sm font-medium text-fg transition-colors hover:bg-surface-2"
                  onClick={toggle}
                >
                  {whoLabel}
                  <Icon name="expand_more" className="ms-sm text-fg-2" />
                </button>
              )}
            >
              {(close) => (
                <>
                  <WhoItem
                    emoji={byDefault.emoji}
                    name={`${byDefault.name} (default)`}
                    sub={byDefault.sub}
                    on={!who}
                    onClick={() => {
                      setWho("");
                      close();
                    }}
                  />
                  {first.length > 0 && firstGroup && <MenuHead>{firstGroup.label}</MenuHead>}
                  {first.map((a) => agentItem(a, close))}
                  {others.length > 0 && <MenuHead>{first.length > 0 ? "other agents" : "agents"}</MenuHead>}
                  {others.map((a) => agentItem(a, close))}
                </>
              )}
            </Popover>
            {pickProject && <ProjectSelect value={project} onChange={setProject} projects={choices} />}
            {!picked && !inProject && defaultControls}
          </>
        }
      />

      {children}
    </div>
  );
}

/** A start function for `SessionHome`: create the chat, answer its id and where it opens. */
export async function createSession(body: { agent: ChatAgentId; scope: Record<string, unknown>; project?: string; config?: Record<string, string> }, hrefOf: (id: string) => string) {
  const r = await api.request("chats.create", { body: body as never });
  return r.ok ? { id: r.data.id, href: hrefOf(r.data.id) } : { error: failure(r) };
}

function MenuHead({ children }: { children: React.ReactNode }) {
  return <div className="mt-1.5 border-t border-line px-2 pt-2 pb-1 text-2xs font-semibold tracking-[0.06em] text-fg-2 uppercase">{children}</div>;
}

function WhoItem({ emoji, name, sub, on, onClick }: { emoji: string; name: string; sub?: string; on: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={on}
      className="flex w-full cursor-pointer items-start gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-surface-2"
      onClick={onClick}
    >
      <span className="w-5 flex-none text-center text-base leading-5">{emoji}</span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-sm text-fg">{name}</span>
        {sub && <span className="truncate text-xs text-fg-2">{sub}</span>}
      </span>
      {on && <Icon name="check" className="ms-sm mt-0.5 text-accent" />}
    </button>
  );
}
