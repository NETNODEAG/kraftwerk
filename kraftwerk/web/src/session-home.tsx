import { useEffect, useRef, useState } from "react";
import { api, failure, useApi } from "./api";
import { ChatCard, sendFirst, useOpen, useProjectChoices } from "./chat-card";
import { PROJECT_ASSISTANT } from "./shared";
import { ProjectPicker, useOwner, useStartSettings, WhoPicker, type Owner } from "./start-settings";
import type { ChatAgentId } from "./types";
import { t } from "./i18n";
import { useDraft } from "./drafts";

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
  /** In the send button's tooltip while the default is picked. */
  hint?: string;
}

/** What a session starts on: the harness and, in expert mode, the model and thinking picked for it. */
export interface StartOn {
  harness: ChatAgentId;
  config?: Record<string, string>;
}

export function SessionHome({
  draft,
  placeholder,
  byDefault,
  owner,
  firstGroup,
  agentHint,
  exclude,
  create,
  pickProject,
  head,
  children,
}: {
  /** The place the session starts in, as what is written here is kept under it (drafts.ts). */
  draft: string;
  placeholder: string;
  byDefault: HomeDefault;
  /** The default's own settings (the agent's, the project's); absent for Ralv, whose harness is picked in the expert line. */
  owner?: Owner;
  /** Agents listed first under their own heading (a project's team). */
  firstGroup?: { label: string; slugs: Set<string> };
  /** In the send button's tooltip while an agent is picked. */
  agentHint?: string;
  /** An agent left out of the picker: the default itself, on an agent's overview. */
  exclude?: string;
  /** Start a session: with the default (agent undefined) or the agent picked; resolves to the new chat's id and route, or an error. */
  create: (agent: string | undefined, project: { slug: string; harness: ChatAgentId } | undefined, on: StartOn) => Promise<{ id: string; href: string } | { error: string }>;
  /**
   * Offer the projects beside who the session is with. "assistant": with a project picked the default becomes
   * that project's assistant (Ralv's overview); "filed": the default stays, the session is filed under the project.
   */
  pickProject?: "assistant" | "filed";
  /** Over the composer: Home's greeting. */
  head?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const agents = useApi("agents.list", {}, { interval: 30_000 });
  // What is written and who it is for stay while another page is up.
  const [who, setWho] = useDraft(`home:${draft}:who`);
  const [project, setProject] = useDraft(`home:${draft}:project`);
  const choices = useProjectChoices();
  const inProject = pickProject ? choices.find((p) => p.slug === project) : undefined;
  const assistant = inProject && pickProject === "assistant";
  if (assistant) byDefault = { ...PROJECT_ASSISTANT, sub: t("The assistant of {project}", { project: inProject.title }), hint: t("In {project}", { project: inProject.title }) };
  const [text, setText] = useDraft(`home:${draft}`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Focus the composer on arrival — unless a dialog (the edit modal over the columns) has the focus.
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!document.querySelector("[role=dialog]")) input.current?.focus();
  }, []);
  const all = (agents?.agents ?? []).filter((a) => !a.archived && a.slug !== exclude);
  const picked = who ? all.find((a) => a.slug === who) : undefined;
  // Whose settings the session starts with: the agent picked, else the project's assistant, else the place's default.
  const chosen = useOwner(who || undefined, assistant ? inProject.slug : undefined);
  const on = useStartSettings(who || assistant ? chosen : owner);

  const open = useOpen();
  const start = async (files: File[]) => {
    if (busy) return;
    setBusy(true);
    setError("");
    const r = await create(who || undefined, inProject, { harness: on.harness, ...(on.config ? { config: on.config } : {}) });
    if ("error" in r) {
      setBusy(false);
      return setError(r.error), false;
    }
    const failed = await sendFirst(r.id, text, files);
    if (failed) {
      setBusy(false);
      return setError(failed), false;
    }
    setText("");
    setWho("");
    setProject("");
    // Through the screen's own way of opening, so a chat started beside a thing keeps the thing (app.tsx).
    open(r.href);
  };

  return (
    // session-home: where it sits — the middle of the chat column, the head of a place's info — is the shell's (shell.css).
    <div className="session-home flex animate-rise flex-col gap-7">
      {head}
      <ChatCard
        label={t("Start a session")}
        value={text}
        onChange={setText}
        inputRef={input}
        inputLabel={t("New session")}
        placeholder={placeholder}
        onSend={start}
        sendLabel={t("Start session")}
        busy={busy}
        error={error}
        skills
        who={who}
        onWho={(slug) => all.some((a) => a.slug === slug) && setWho(slug)}
        attach
        hint={picked ? agentHint : byDefault.hint}
        controls={
          <>
            <WhoPicker label={t("Session with")} value={who} onChange={setWho} agents={all} byDefault={byDefault} firstGroup={firstGroup} />
            {pickProject && <ProjectPicker value={project} onChange={setProject} projects={choices} />}
          </>
        }
        expert={on.line}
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
