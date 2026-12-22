import { useCallback, useEffect, useState } from "react";
import type { ChatMeta, ProjectsView } from "./types";
import { api, failure, useApi } from "./api";
import { ChatThread } from "./chat";
import { Icon, Link, navigate, fmtAgo, PROJECT_ASSISTANT, useFeatures } from "./shared";
import { SessionHome, createSession } from "./session-home";

import { Button, Dot, EmptyState, Field, FormStack, Hint, ListRow, Notice, Panel, SideHead, SideList, SideNote, TextField, Title, Loading } from "./ui";
import { ProjectBoards } from "./board-glance";
import { ProjectPage } from "./project-page";
import { STATUS_DOT, STATUS_LABEL, HARNESSES, runsOn } from "./project-shared";
import { t, tr } from "./i18n";

/**
 * Projects: a goal with everything the agents need to reach it in one
 * folder (kraftwerk-data/projects/<slug>/): brief, systems of record,
 * links to knowledge, vibeables, repositories, workflows and agents.
 * Working in a project is chat. The project's overview starts sessions and
 * lists the recent ones; an open session is named next to the project's
 * title above it (context-panel.tsx), which leads back to the overview.
 * Routes:
 *   #/projects                       latest project (or the create form)
 *   #/projects/new                   create form
 *   #/projects/<slug>                the overview: a new session (assistant or an agent) and the recent ones
 *   #/projects/<slug>/chat/<chatId>  one chat thread
 *   #/projects/<slug>/info           the project page
 *   #/projects/<slug>/boards/…       the project's boards — a page of its own (app.tsx mounts boards.tsx there)
 */

export function ProjectsScreen({ seg }: { seg: string[] }) {
  // seg (after /projects): [] | [new] | [slug] | [slug, info] | [slug, chat, chatId]
  const slug = seg[0] && seg[0] !== "new" ? decodeURIComponent(seg[0]) : undefined;
  const mode = seg[0] === "new" ? "new" : seg[1] === "info" ? "info" : seg[1] === "chat" ? "chat" : slug ? "project" : "home";
  const chatId = mode === "chat" ? seg[2] : undefined;

  const [view, setView] = useState<ProjectsView | null>(null);
  const [loadError, setLoadError] = useState("");

  const reload = useCallback(async () => {
    try {
      const r = await api.request("projects.list");
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      setView(r.data);
      setLoadError("");
    } catch (err) {
      setLoadError((err as Error).message || t("Could not load projects"));
    }
  }, []);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      await reload();
      if (alive) timer = setTimeout(tick, 15_000);
    };
    void tick();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [reload]);

  // Route changes refetch, so a project created or removed elsewhere shows up now.
  useEffect(() => {
    void reload();
  }, [slug, mode, reload]);

  const projects = view?.projects ?? [];
  const current = slug ? projects.find((p) => p.slug === slug) : undefined;

  // A bare #/projects is every project, in the main content of Home (`ProjectsView` in rail.tsx).
  const any = projects.length > 0;
  useEffect(() => {
    if (mode === "home" && any) navigate("/?view=projects", { replace: true });
  }, [mode, any]);

  let main: React.ReactNode;
  if (view && !view.enabled)
    main = (
      <EmptyState icon="folder_off">
        {view.error && !/are off/.test(view.error) ? (
          <span className="text-bad">{view.error}</span>
        ) : (
          <>
            {tr("Projects are off. Turn them on in <1>settings</1> or add a <2>projects:</2> block to kraftwerk.yml.", null, <a href="#/settings" />, <code />)}
          </>
        )}
      </EmptyState>
    );
  else if (!view) main = <Loading />;
  else if (mode === "new" || (mode === "home" && projects.length === 0)) main = <NewProject root={view.root} onCreated={reload} />;
  else if (mode === "home") main = <Loading />;
  else if (slug && !current) main = <EmptyState icon="folder_off">{t("No project named {slug}", { slug })}</EmptyState>;

  else if (mode === "chat" && slug && chatId && chatId !== "new")
    main = (
      <div className="chat-main">
        <ProjectChatMain key={chatId} chatId={chatId} title={current?.title ?? slug} goal={current?.goal} />
      </div>
    );
  else if (mode === "info" && slug) main = <ProjectPage key={slug} slug={slug} onChanged={reload} />;
  // No chat open (a bare project, /chat/new): the composer. Everything in the project is in the list beside it.
  else if (slug) main = <ProjectHome key={slug} slug={slug} title={current?.title ?? slug} />;
  else main = <Loading />;

  return (
    <div className={`runs-screen agents-screen projects-screen ${slug && current ? "in-project" : ""}`}>
      <aside className="runs-side">
        <SideHead
          title={t("Projects")}
          count={view?.enabled ? projects.length : undefined}
          action={
            view?.enabled && (
              <Button size="sm" variant="quiet" icon="add" href="/projects/new">
                {t("New")}
              </Button>
            )
          }
        />
        <SideList>
          {projects.map((p) => (
            <ListRow
              key={p.slug}
              href={`/projects/${encodeURIComponent(p.slug)}`}
              active={p.slug === slug}
              size="sm"
              innerProps={{ "data-project": p.slug }}
              leading={<Dot tone={p.configError ? "bad" : STATUS_DOT[p.status]} title={STATUS_LABEL[p.status] ?? p.status} />}
              title={p.title}
              sub={p.configError ? p.configError : p.goal || (STATUS_LABEL[p.status] ?? p.status)}
              subTone={p.configError ? "bad" : "plain"}
              meta={p.updatedAt && <span title={p.updatedAt}>{fmtAgo(p.updatedAt)}</span>}
            />
          ))}
          {view && view.enabled && projects.length === 0 && <SideNote>{t("No projects yet")}</SideNote>}
          {loadError && <Notice tone="bad">{loadError}</Notice>}
        </SideList>
      </aside>
      <div className="runs-main">{main}</div>
    </div>
  );
}

/* ---------- create ---------- */

/** The create form on its own (the modal over a conversation): reads the root it will write to. */
export function NewProjectPage() {
  const view = useApi("projects.list", {}, { interval: 60_000 });
  if (view && !view.enabled) return <EmptyState icon="folder_off">{tr("Projects are off. Turn them on in <1>settings</1>.", null, <a href="#/settings" />)}</EmptyState>;
  return <NewProject root={view?.root} onCreated={async () => {}} />;
}

function NewProject({ root, onCreated }: { root?: string; onCreated: () => Promise<void> }) {
  const [title, setTitle] = useState("");
  const [goal, setGoal] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = title.trim();
    if (!name || busy) return;
    setBusy(true);
    setError("");
    try {
      const r = await api.request("projects.create", { body: { title: name, goal: goal.trim() } });
      if (!r.ok) throw new Error(failure(r));
      const d = r.data;
      // Navigate before the list refreshes: the bare-projects redirect fires
      // once the list has a project, and must not race this route change.
      navigate(`/projects/${encodeURIComponent(d.slug)}/info`);
      void onCreated();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="new-chat mx-auto flex w-full max-w-[640px] animate-rise flex-col gap-4" onSubmit={(e) => void create(e)}>
      <Title size="lg">{t("New project")}</Title>
      <Panel>
        <FormStack className="max-w-[680px]">
          <Field label={t("Title")}>
            <TextField value={title} placeholder={t("e.g. Relaunch netnode.ch")} aria-label={t("Project title")} autoFocus onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <Field label={t("Goal (one line)")}>
            <TextField value={goal} placeholder={t("e.g. Ship the new site on NodeHive by November")} aria-label={t("Project goal")} onChange={(e) => setGoal(e.target.value)} />
          </Field>
          <div>
            <Button variant="primary" type="submit" icon="add" busy={busy} disabled={!title.trim()}>
              {busy ? t("Creating…") : t("Create project")}
            </Button>
          </div>
          {error && <Notice tone="bad">{error}</Notice>}
          <Hint>
            {tr("One folder each under <1/> with project.yml, brief.md, state.md and log.md; part of the workspace, commit it from the git screen. Chats opened in the project carry all of it as context.", null, <code title={root}>{root}</code>)}
          </Hint>
        </FormStack>
      </Panel>
    </form>
  );
}

/* ---------- overview: new session + recents ---------- */

/** Who a new session is with: the project's assistant ("") or an agent's slug. */
/**
 * The project's composer (`SessionHome`), at the head of its info (a bare #/projects/<slug>) and alone at /chat/new:
 * it starts a session with the project's assistant or with any agent, filed
 * under the project; the apps pinned to it under it. The project's sessions and
 * everything else in it are in the list beside it.
 */
export function ProjectHome({ slug, title }: { slug: string; title: string }) {
  const features = useFeatures();
  const project = useApi("projects.get", { slug });
  const harness = HARNESSES.find((h) => h.id === project?.harness) ?? HARNESSES[0];
  // The apps pinned to the project (its linked vibeables), between the composer and the recents.
  const apps = features.vibeables ? (project?.links.vibeables ?? []).filter((l) => l.found).map((l) => l.slug) : [];
  const href = (id: string) => `/projects/${encodeURIComponent(slug)}/chat/${id}`;
  return (
    <SessionHome
      placeholder={t("New session in {title}", { title })}
      byDefault={{
        ...PROJECT_ASSISTANT,
        sub: project ? `${t("The project's assistant")} · ${runsOn(project)}` : t("The project's assistant"),
        hint: project ? runsOn(project) : "",
      }}
      // The project's agents first, then everyone else: any agent can work in the project's context.
      firstGroup={{ label: t("Agents of the project"), slugs: new Set((project?.links.agents ?? []).map((l) => l.slug)) }}
      agentHint={t("Works with the project's context")}
      owner={project ? { name: project.title, harness: harness.id, model: project.model, effort: project.effort } : undefined}
      create={(agent, _project, on) => {
        const config = on.config ? { config: on.config } : {};
        return createSession(agent ? { agent: "claude", scope: { kind: "agent", slug: agent }, project: slug, ...config } : { agent: harness.id, scope: { kind: "project", slug }, ...config }, href);
      }}
    >
      {/* The project's boards, to act on right here (boards.tsx). */}
      <ProjectBoards slug={slug} />
      {apps.length > 0 && (
        <section className="flex flex-col gap-1" aria-label={t("Pinned apps")}>
          <h2 className="m-0 px-3 pb-1 text-sm font-medium text-fg-2">{t("Apps")}</h2>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-2 px-1">
            {apps.map((v) => (
              <Link
                key={v}
                href={`/projects/${encodeURIComponent(slug)}?app=${encodeURIComponent(v)}`}
                className="pinned-app flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2.5 text-sm text-fg no-underline hover:bg-surface-2"
                title={t("Open {app} beside the project's chat", { app: v })}
                data-app={v}
              >
                <Icon name="web" className="ms-sm text-fg-2" />
                <span className="min-w-0 truncate font-medium">{v}</span>
              </Link>
            ))}
          </div>
        </section>
      )}
    </SessionHome>
  );
}

/**
 * One chat of the project: the project assistant's thread, or an agent's
 * chat filed under the project (the agent speaks, the project is around it).
 */
function ProjectChatMain({ chatId, title, goal }: { chatId: string; title: string; goal?: string }) {
  const [scope, setScope] = useState<ChatMeta["scope"] | null>(null);
  const [gone, setGone] = useState(false);
  useEffect(() => {
    let alive = true;
    api
      .call("chats.get", { id: chatId })
      .then((d) => alive && setScope(d.meta.scope))
      .catch(() => alive && setGone(true));
    return () => {
      alive = false;
    };
  }, [chatId]);
  const agentSlug = scope?.kind === "agent" ? scope.slug : undefined;
  const agents = useApi("agents.list", agentSlug ? {} : null, { interval: 8000 });
  if (gone) return <EmptyState icon="chat_error">{t("Chat not found")}</EmptyState>;
  if (!scope) return <Loading />;
  if (agentSlug) {
    const a = agents?.agents.find((x) => x.slug === agentSlug);
    if (!agents) return <Loading />;
    return <ChatThread key={chatId} id={chatId} agentName={a ? `${a.emoji || "🤖"} ${a.name}` : agentSlug} agentDescription={a?.description} />;
  }
  return <ChatThread key={chatId} id={chatId} agentName={title} agentDescription={goal} />;
}

