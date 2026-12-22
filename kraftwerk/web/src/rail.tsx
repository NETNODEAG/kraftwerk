import { Fragment, useState, type ReactNode } from "react";
import { statusLine } from "../../src/core/status-line";
import { attentionFor, useAttention } from "./attention";
import { api, useApi } from "./api";
import { Icon, Link, fmtAgo, focusOf, useFeatures, useHashPath } from "./shared";
import { AGENTS_KEY, ARTIFACTS_KEY, FILES_KEY, PROJECTS_KEY, ROUTINES_KEY, SKILLS_KEY, WORKFLOWS_KEY, placeHome, placeViewOf, usePlace } from "./place";
import { NEW_ROUTINE, WORKSPACE_ROUTINES, routineWhen, routineWho } from "./routines";
import { ROUTINE_SOON_MS, TRIGGER_KINDS } from "./artifacts";
import { SortableProjects, freshSectionName } from "./rail-sort";
import { Badge, Button, EmptyState, ListRow, Loading, PaneEnd, Tag, cn } from "./ui";
import { LiveSignal } from "./signal";
import type { Agent, AgentStatus, ProjectLayout, ProjectsView } from "./types";
import { kept } from "./storage";
import { t, tn, tr } from "./i18n";

/** A project's state (projects.ts `PROJECT_STATUSES`), in words. */
const PROJECT_STATUS: Record<string, string> = { active: t("active"), paused: t("paused"), done: t("done"), archived: t("archived") };

/** The head of the title row: the space's tile and the place's name beside it, in the title's type — at the head of the sidebar and of a page that has none. */
export const PLACE_HEAD = "flex min-w-0 items-center gap-1 text-title leading-[1.15] font-[750] tracking-[-0.015em] not-phone:text-md";

/**
 * The name of the place you are in, at the head of the one sidebar: the space's tile, which leads Home, and the
 * place's name — the space's own on Home, a project's or an agent's in theirs with the space's small above it. It
 * says where you are and leads to that place's start; it is not a menu: the ways to another place are the sidebar's
 * three buttons (`SideNav`).
 * Another workspace is the K's to lead to (pulse.tsx): the logo is every workspace's.
 * A page that has no sidebar beside it shows the same two, the space's own (`SpaceHead` in place-title.tsx): `page`.
 */
export function PlaceName({
  title,
  href,
  lead,
  over,
  home,
  page,
}: {
  title: string;
  /** The start of the place the name names: its overview, nothing open. */
  href: string;
  /** Above the name, small: the space's name, in a place that is not the space itself (a project, an agent). */
  over?: string;
  /** Before the name: the space's tile — the sidebar's head is where the space says which one it is. It leads Home. */
  lead?: ReactNode;
  /** Home is up with nothing open: the tile leads where you are. */
  home?: boolean;
  /** At the head of a page, not of the sidebar: the columns wait under the page with their own name, so the tests find this one by other names. A phone keeps the tile. */
  page?: boolean;
}) {
  return (
    <>
      {lead && (
        // place-home: the tests go Home by it.
        <Link
          href="/"
          aria-label={t("Home")}
          aria-current={home ? "page" : undefined}
          title={home ? t("Home") : t("Home: the workspace's start")}
          className={cn(!page && "place-home", "flex-none rounded-full no-underline outline-offset-2 transition-[box-shadow,scale] hover:ring-2 hover:ring-line active:scale-96")}
        >
          {lead}
        </Link>
      )}
      {/* place-name: the tests read where they are by it; space-home: they go Home from a page by it. */}
      <Link
        href={href}
        className={cn(page ? "space-home phone:hidden" : "place-name", "flex min-w-0 flex-col rounded-control px-1 py-0.5 text-fg no-underline hover:bg-surface-2")}
        title={page ? t("{title}: Home", { title }) : t("{title}: its start, with nothing open", { title })}
      >
        {/* place-space: the tests read which space a project's or an agent's place is in by it. */}
        {over && <span className="place-space truncate pb-px text-2xs leading-none font-medium tracking-normal text-fg-2">{over}</span>}
        <span className="min-w-0 truncate">{title}</span>
      </Link>
    </>
  );
}

/** A kind picked in the list stays picked from place to place: looking at tasks on Home and then in a project is looking at its tasks. (Not a trigger kind: a place may have none, and its list would open empty.) */
const keptKind = (kind?: string): string | undefined => (kind && kind !== "all" && !(TRIGGER_KINDS as readonly string[]).includes(kind) ? kind : undefined);

/**
 * The sidebar's way around, above its list: Home, Projects, Agents, Workflows, Routines, Skills, Artifacts, Files — each one
 * click from anywhere, in two columns so the list below has the height (Lukas, 2026-12-22). Home is the workspace itself, and Files are the files of where you are (they were a tab of
 * the title row). The others open in the main content (`ProjectsView`, `AgentsView`,
 * `WorkflowsView`, `RoutinesView`, `SkillsView`, `ArtifactsView` in artifacts-view.tsx), where
 * there is room for what each one is about, what waits there and what its agents are doing; the sidebar stays as
 * lean as its list. They were a menu under the place's name, two clicks to anywhere, and before that a column.
 */
export function SideNav() {
  const features = useFeatures();
  const now = usePlace();
  const waiting = useAttention() ?? [];
  const view = now.place.kind === "workspace" ? placeViewOf(now) : undefined;
  // The files of where you are — the workspace's, or a project's own: the last button, and the one that is current while they are up.
  const inFiles = placeViewOf(now) === FILES_KEY;
  const kind = keptKind(now.kind);
  const to = (v?: string) => now.href({ kind, view: v, path: "/" });
  // A workflow is open — beside the list, or its page or one of its runs' is up: Workflows is where you are, before the place it is open in.
  const hash = useHashPath().split("?")[0];
  const openKey = focusOf(hash)?.key ?? now.open;
  const inWorkflows = !inFiles && (view === WORKFLOWS_KEY || !!openKey?.startsWith("workflows:") || !!openKey?.startsWith("runs:"));
  // Likewise a routine that is open: Routines is where you are.
  const inRoutines = !inFiles && (view === ROUTINES_KEY || !!openKey?.startsWith("routines:"));
  // And a skill.
  const inSkills = !inFiles && (view === SKILLS_KEY || !!openKey?.startsWith("skills:"));
  const inProjects = !inFiles && !inWorkflows && !inRoutines && !inSkills && (now.place.kind === "project" || view === PROJECTS_KEY);
  const inAgents = !inFiles && !inWorkflows && !inRoutines && !inSkills && (now.place.kind === "agent" || view === AGENTS_KEY);
  const inArtifacts = view === ARTIFACTS_KEY;
  const icon = (name: string) => <Icon name={name} className="ms-sm text-fg-2" />;
  // A button's icon and name sit where a row of the list below has its glyph and its name.
  const row = "min-w-0 [&>a]:gap-2 [&>a]:pr-1.5 [&>a]:pl-1.5";
  return (
    // side-nav: the tests go to a place by it.
    <nav className="side-nav grid flex-none grid-cols-2 gap-x-1 gap-y-px px-2.5 pt-1 pb-3" aria-label={t("Places")}>
      <ListRow
        size="sm"
        className={row}
        href={to()}
        active={!inFiles && !inProjects && !inAgents && !inWorkflows && !inRoutines && !inSkills && !inArtifacts}
        leading={icon("home")}
        title={t("Home")}
        titleExtra={<Badge tone="neutral" n={attentionFor.general(waiting).length} title={t("Waiting for you in the workspace's chats")} />}
        innerProps={{ "data-nav": "home", title: t("The workspace: what needs you, what happened, and everything in it") }}
      />
      {features.projects && (
        <ListRow
          size="sm"
          className={row}
          href={to(PROJECTS_KEY)}
          active={inProjects}
          leading={icon("folder")}
          title={t("Projects")}
          titleExtra={<Badge tone="neutral" n={waiting.filter((i) => i.owner.project).length} title={t("Waiting for you in the projects")} />}
          innerProps={{ "data-nav": "projects", title: t("Every project: what it is about, what waits there, who works on it") }}
        />
      )}
      <ListRow
        size="sm"
        className={row}
        href={to(AGENTS_KEY)}
        active={inAgents}
        leading={icon("smart_toy")}
        title={t("Agents")}
        titleExtra={<Badge tone="neutral" n={waiting.filter((i) => i.owner.agent).length} title={t("Waiting for you with an agent")} />}
        innerProps={{ "data-nav": "agents", title: t("Every agent: what it does, and what it is doing now") }}
      />
      <ListRow
        size="sm"
        className={row}
        href={to(WORKFLOWS_KEY)}
        active={inWorkflows}
        leading={icon("account_tree")}
        title={t("Workflows")}
        titleExtra={<WorkflowsBadge />}
        innerProps={{ "data-nav": "workflows", title: t("Every workflow: what it does, what runs and what waits for a decision") }}
      />
      <ListRow
        size="sm"
        className={row}
        href={to(ROUTINES_KEY)}
        active={inRoutines}
        leading={icon("schedule")}
        title={t("Routines")}
        titleExtra={<RoutinesBadge />}
        innerProps={{ "data-nav": "routines", title: t("Every routine: what runs by itself, when, and what waits for your approval") }}
      />
      <ListRow
        size="sm"
        className={row}
        href={to(SKILLS_KEY)}
        active={inSkills}
        leading={icon("extension")}
        title={t("Skills")}
        innerProps={{ "data-nav": "skills", title: t("Every skill: what the agents know how to do, each a command in a chat") }}
      />
      <ListRow
        size="sm"
        className={row}
        href={to(ARTIFACTS_KEY)}
        active={inArtifacts}
        leading={icon("category")}
        title={t("Artifacts")}
        innerProps={{ "data-nav": "artifacts", title: t("What was made: slides, apps, boards, knowledge") }}
      />
      <ListRow
        size="sm"
        className={row}
        href={now.href({ view: FILES_KEY, path: placeHome(now.place) })}
        active={inFiles}
        leading={icon("folder_open")}
        title={t("Files")}
        innerProps={{ "data-nav": "files", title: now.place.kind === "project" ? t("The files of the workspace, open at this project's") : t("The files of the workspace, with every project's") }}
      />
    </nav>
  );
}

/**
 * A view's part of its pane's head (`PaneHead`: the context column names the view there): how many it lists, and
 * what adds one. It was a heading of the view's own, large, above its rows.
 */
export function ViewHead({ count, children }: { count?: number; children?: ReactNode }) {
  return <PaneEnd after={count !== undefined && <span className="text-xs tabular-nums text-fg-2">{count}</span>}>{children}</PaneEnd>;
}

/**
 * Every project, in the main content (`view=projects` on Home): its name and what it is about on a row, with what
 * waits for you there, whether its agents are at work and when it last changed. The order and the sections are the
 * workspace's (order.yml): rows are dragged, a section is folded by its head. A click enters the project.
 */
export function ProjectsView() {
  const agents = useApi("agents.list", {}, { interval: 15_000 });
  // A pin, an unpin or a new order arrives pushed, like any other change.
  const projects = useApi("projects.list", {}, { interval: 15_000 });
  const status = useApi("agents.status", {}, { interval: 5000 });
  const now = usePlace();
  const kind = keptKind(now.kind);
  const [fold, setFold] = useFold();
  // What waits for you, counted on every row that leads there.
  const waiting = useAttention() ?? [];
  const agentBySlug = new Map((agents?.agents ?? []).filter((a) => !a.archived).map((a) => [a.slug, a]));

  // An archived project is not listed here (Settings → projects lists it and brings it back).
  const projectList = (projects?.projects ?? []).filter((p) => p.status !== "archived");
  const teamOf = (p: ProjectsView["projects"][number]) =>
    (p.agents ?? []).map((slug) => agentBySlug.get(slug)).filter((a): a is Agent => !!a);
  const projectBySlug = new Map(projectList.map((p) => [p.slug, p]));
  // The order and sections are the workspace's (order.yml); saving refetches the list at once.
  const saveLayout = async (layout: ProjectLayout): Promise<boolean> => {
    const r = await api.request("projects.saveLayout", { body: layout }).catch(() => null);
    return !!r?.ok;
  };
  const [newSection, setNewSection] = useState<string>();
  const addSection = async () => {
    if (!projects?.layout) return;
    const name = freshSectionName(projects.layout);
    if (await saveLayout({ ...projects.layout, sections: [...projects.layout.sections, { name, projects: [] }] })) setNewSection(name);
  };

  /** One project's row: its name, what it is about under it, and at its end who works on it, what waits and when it changed. */
  const renderProject = (p: (typeof projectList)[number]) => {
    const team = teamOf(p);
    const busy = team.map((a) => status?.[a.slug]).filter((s): s is AgentStatus => !!s);
    const working = busy.some((s) => s.working.length && !s.waiting.length);
    return (
      <ListRow
        href={`/projects/${encodeURIComponent(p.slug)}${kind ? `?kind=${encodeURIComponent(kind)}` : ""}`}
        innerProps={{ "data-project": p.slug, title: p.goal ? `${p.title}: ${p.goal}` : p.title }}
        title={p.title}
        titleExtra={
          <>
            {p.status !== "active" && (
              <span className="project-state flex-none text-xs" title={PROJECT_STATUS[p.status] ?? p.status} aria-label={PROJECT_STATUS[p.status] ?? p.status}>
                {p.status === "done" ? "✅" : "⏸️"}
              </span>
            )}
            <Badge n={attentionFor.project(waiting, p.slug, p.agents).length} title={t("Waiting for you")} />
            {/* An agent of the project is at work: the signal, and a check for a moment when it is through. */}
            <LiveSignal glyph="chats" state={working ? "working" : undefined} size={18} title={t("An agent is working")} label={working ? t("An agent is working") : undefined} />
          </>
        }
        sub={p.goal || undefined}
        meta={
          <span className="flex items-center gap-2">
            {team.length > 0 && (
              <span className="project-team" title={team.map((a) => a.name).join(", ")} aria-label={t("Agents: {names}", { names: team.map((a) => a.name).join(", ") })}>
                {team.map((a) => a.emoji || "🤖").join(" ")}
              </span>
            )}
            {p.updatedAt && <span title={p.updatedAt}>{fmtAgo(p.updatedAt)}</span>}
          </span>
        }
      />
    );
  };

  const off = projects && !projects.enabled;
  return (
    // places-view: the tests find the projects and the agents by it.
    <div data-view="projects" className="places-view mx-auto w-full max-w-[900px] px-7 pt-5 pb-10 phone:px-3">
      <ViewHead count={projects?.enabled ? projectList.length : undefined}>
        {projects?.layout && projectList.length > 0 && (
          <Button variant="quiet" size="sm" icon="create_new_folder" title={t("New section: drag projects into it")} onClick={() => void addSection()}>
            {t("New section")}
          </Button>
        )}
        {projects?.enabled && (
          <Button variant="primary" size="sm" icon="add" href="/projects/new">
            {t("New project")}
          </Button>
        )}
      </ViewHead>
      {!projects ? (
        <Loading />
      ) : off ? (
        <EmptyState icon="folder_off">
          {tr("Projects are off. Turn them on in <1>settings</1>.", null, <a href="#/settings" />)}
        </EmptyState>
      ) : projectList.length === 0 ? (
        <EmptyState icon="folder">{t("No projects yet. A project keeps a goal, its chats, its files and its agents together.")}</EmptyState>
      ) : (
        <div className="flex flex-col gap-0.5" role="group" aria-label={t("Projects")}>
          {projects.layout ? (
            <SortableProjects
              layout={projects.layout}
              visible={() => false}
              render={(slug) => (projectBySlug.get(slug) ? renderProject(projectBySlug.get(slug)!) : null)}
              onSave={saveLayout}
              collapsed={(name) => !!fold.sections[name]}
              onCollapse={(name) => setFold((f) => ({ ...f, sections: { ...f.sections, [name]: !f.sections[name] } }))}
              editing={newSection}
              onEdited={() => setNewSection(undefined)}
            />
          ) : (
            projectList.map((p) => <Fragment key={p.slug}>{renderProject(p)}</Fragment>)
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Every agent, in the main content (`view=agents` on Home): who it is and, under its name, what it is doing —
 * waiting for you, working, or when it runs next. A click enters the agent's own place.
 */
export function AgentsView() {
  const agents = useApi("agents.list", {}, { interval: 15_000 });
  const status = useApi("agents.status", {}, { interval: 5000 });
  const waiting = useAttention() ?? [];
  const list = (agents?.agents ?? []).filter((a) => !a.archived);
  return (
    <div data-view="agents" className="places-view mx-auto w-full max-w-[900px] px-7 pt-5 pb-10 phone:px-3">
      <ViewHead count={agents ? list.length : undefined}>
        <Button variant="primary" size="sm" icon="add" href="/agents/new">
          {t("New agent")}
        </Button>
      </ViewHead>
      {!agents ? (
        <Loading />
      ) : list.length === 0 ? (
        <EmptyState icon="smart_toy">{t("No agents yet. An agent is a coworker with a profile, its own memory and its own chats.")}</EmptyState>
      ) : (
        <div className="flex flex-col gap-0.5" role="group" aria-label={t("Agents")}>
          {list.map((a) => {
            const line = statusLine(status?.[a.slug], a.description);
            return (
              <ListRow
                key={a.slug}
                href={`/agents/${encodeURIComponent(a.slug)}`}
                innerProps={{ title: a.description || undefined }}
                leading={<span aria-hidden>{a.emoji || "🤖"}</span>}
                title={a.name}
                titleExtra={<AgentMarks n={attentionFor.agent(waiting, a.slug).length} st={status?.[a.slug]} />}
                sub={line ? <span className={`rail-status${line.tone === "plain" ? "" : ` ${line.tone}`}`}>{line.text}</span> : undefined}
                subTone={line?.tone === "waiting" ? "bad" : line?.tone === "working" ? "accent" : "plain"}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Beside the Workflows button: how many runs wait for a decision. */
function WorkflowsBadge() {
  const runs = useApi("runs.list", {}, { fast: true });
  const n = (runs?.runs ?? []).filter((r) => r.status === "running" && r.awaitingDecision).length;
  return <Badge tone="neutral" n={n} title={t("Runs waiting for a decision")} />;
}

/**
 * Every workflow, in the main content (`view=workflows` on Home), like the projects and the agents: its name and
 * what it does, what waits for a decision, whether a run is under way and when it last ran. A click opens the
 * workflow beside the list, where its runs are marked (artifacts.tsx).
 */
export function WorkflowsView() {
  const wfs = useApi("workflows.list", {}, { interval: 15_000 });
  const runs = useApi("runs.list", {}, { fast: true });
  const now = usePlace();
  const kind = keptKind(now.kind);
  const list = [...(wfs?.workflows ?? [])].sort((a, b) => (a.name || a.slug).localeCompare(b.name || b.slug));
  // A run names its workflow by slug (older ones by name); newest first.
  const runsOf = (w: (typeof list)[number]) =>
    (runs?.runs ?? []).filter((r) => r.workflow === w.slug || (!!w.name && r.workflow === w.name)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return (
    <div data-view="workflows" className="places-view mx-auto w-full max-w-[900px] px-7 pt-5 pb-10 phone:px-3">
      <ViewHead count={wfs ? list.length : undefined}>
        <Button variant="primary" size="sm" icon="add" href="/agents/chats" title={t("Describe a workflow and Ralv makes it")}>
          {t("New workflow")}
        </Button>
      </ViewHead>
      {!wfs ? (
        <Loading />
      ) : list.length === 0 ? (
        <EmptyState icon="account_tree">{t("No workflows yet. A workflow is work in steps that runs by itself; describe one to Ralv and it makes it.")}</EmptyState>
      ) : (
        <div className="flex flex-col gap-0.5" role="group" aria-label={t("Workflows")}>
          {list.map((w) => {
            const mine = runsOf(w);
            const going = mine.filter((r) => r.status === "running");
            const asks = going.filter((r) => r.awaitingDecision).length;
            const last = mine[0];
            const state = asks ? "waiting" : going.length ? "working" : undefined;
            const says = asks ? t("decision needed") : going.length > 1 ? t("{n} running", { n: going.length }) : going.length ? t("running") : !last ? t("never ran") : last.status === "failed" ? t("failed {when}", { when: fmtAgo(last.updatedAt) }) : t("ran {when}", { when: fmtAgo(last.updatedAt) });
            return (
              <ListRow
                key={w.slug}
                href={now.href({ kind, open: `workflows:${w.slug}`, path: "/" })}
                innerProps={{ "data-workflow": w.slug, title: w.description ? `${w.name || w.slug}: ${w.description}` : w.name || w.slug }}
                title={w.name || w.slug}
                titleExtra={
                  <>
                    {w.error && <Tag tone="bad" title={w.error}>{t("error")}</Tag>}
                    <Badge n={asks} title={t("Waiting for a decision")} />
                    <LiveSignal glyph="workflows" state={state} size={18} title={says} label={state ? says : undefined} />
                  </>
                }
                sub={w.description || undefined}
                meta={
                  <span className="flex items-center gap-2">
                    {mine.length > 0 && <span className="tabular-nums">{tn(mine.length, "{n} run", "{n} runs")}</span>}
                    <span className={asks ? "text-accent" : last?.status === "failed" && !going.length ? "text-on-bad-soft" : undefined} title={last?.updatedAt}>
                      {says}
                    </span>
                  </span>
                }
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

/**
 * Every skill of the workspace, in the main content (`view=skills` on Home), like the workflows: its command, what
 * it is for and when it changed. A click opens it beside the list, where it is used from. The agents' own and the
 * personal ones of this machine are counted at the end: the settings list those too.
 */
export function SkillsView() {
  const data = useApi("skills.list", {}, { interval: 30_000 });
  const now = usePlace();
  const kind = keptKind(now.kind);
  const all = data?.skills ?? [];
  // The same ones the list has (artifacts.tsx).
  const list = all.filter((s) => s.source === "workspace" || s.source === "project").sort((a, b) => a.name.localeCompare(b.name));
  const others = all.length - list.length;
  return (
    <div data-view="skills" className="places-view mx-auto w-full max-w-[900px] px-7 pt-5 pb-10 phone:px-3">
      <ViewHead count={data ? list.length : undefined}>
        <Button variant="primary" size="sm" icon="add" href="/agents/chats" title={t("Ask Ralv to make a skill")}>
          {t("New skill")}
        </Button>
      </ViewHead>
      {!data ? (
        <Loading />
      ) : list.length === 0 ? (
        <EmptyState icon="extension">{t("No skills yet. A skill is a way of working the agents can follow; describe one to Ralv and it makes it.")}</EmptyState>
      ) : (
        <div className="flex flex-col gap-0.5" role="group" aria-label={t("Skills")}>
          {list.map((s) => (
            <ListRow
              key={`${s.source}:${s.name}`}
              href={now.href({ kind, open: `skills:${s.name}`, path: "/" })}
              innerProps={{ "data-skill": s.name, title: s.description ? `/${s.name}: ${s.description}` : `/${s.name}` }}
              title={`/${s.name}`}
              sub={s.description || undefined}
              meta={<span title={s.updatedAt}>{fmtAgo(s.updatedAt)}</span>}
            />
          ))}
        </div>
      )}
      {others > 0 && (
        <div className="flex justify-end pt-3">
          <Button variant="quiet" size="sm" href="/settings/skills" title={t("The agents' own skills and the personal ones on this machine, in the settings")}>
            {tn(others, "{n} more, personal or an agent's", "{n} more, personal or an agent's")}
          </Button>
        </div>
      )}
    </div>
  );
}

/** Beside the Routines button: how many routines wait for your approval. */
function RoutinesBadge() {
  const list = useApi("routines.list", {}, { interval: 30_000 });
  const n = (list?.routines ?? []).filter((r) => r.awaitingApproval).length;
  return <Badge tone="neutral" n={n} title={t("Routines waiting for your approval")} />;
}

/**
 * Every routine, in the main content (`view=routines` on Home), like the workflows: its name, who gets the prompt,
 * what waits for your approval, whether it is running and when it fires next (or why not). The workspace's own and
 * each agent's. A click opens the routine beside the list, where its runs are marked (artifacts.tsx).
 */
export function RoutinesView() {
  const list = useApi("routines.list", {}, { interval: 15_000 });
  const chats = useApi("chats.list", {}, { fast: true });
  const now = usePlace();
  const kind = keptKind(now.kind);
  const busy = new Set((chats?.chats ?? []).filter((c) => c.busy && c.startedBy?.routine).map((c) => c.id));
  // Paused ones last, then by name.
  const rows = [...(list?.routines ?? [])].sort((a, b) => Number(!a.enabled) - Number(!b.enabled) || a.name.localeCompare(b.name));
  return (
    <div data-view="routines" className="places-view mx-auto w-full max-w-[900px] px-7 pt-5 pb-10 phone:px-3">
      <ViewHead count={list ? rows.length : undefined}>
        <Button variant="primary" size="sm" icon="add" href={now.href({ kind, open: `routines:${WORKSPACE_ROUTINES}:${NEW_ROUTINE}`, path: "/" })} title={t("A prompt that runs by itself, on a schedule")}>
          {t("New routine")}
        </Button>
      </ViewHead>
      {!list ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState icon="schedule">{t("No routines yet. A routine is a prompt that runs by itself on a schedule — a morning brief, a weekly digest.")}</EmptyState>
      ) : (
        <div className="flex flex-col gap-0.5" role="group" aria-label={t("Routines")}>
          {rows.map((r) => {
            const key = `routines:${r.owner}:${r.id}`;
            const running = !!r.lastChatId && busy.has(r.lastChatId);
            const due = r.enabled && r.nextRunAt ? Date.parse(r.nextRunAt) - Date.now() : NaN;
            const state = r.awaitingApproval ? "waiting" : running ? "working" : due > 0 && due <= ROUTINE_SOON_MS ? "queued" : undefined;
            const says = r.awaitingApproval ? t("needs approval") : running ? t("running") : routineWhen(r);
            return (
              <ListRow
                key={key}
                href={now.href({ kind, open: key, path: "/" })}
                innerProps={{ "data-routine": key, title: `${r.name}: ${r.schedule}` }}
                title={r.name}
                titleExtra={
                  <>
                    {r.lastError && <Tag tone="bad" title={r.lastError}>{t("last run failed")}</Tag>}
                    <Badge n={r.awaitingApproval ? 1 : 0} title={t("Waiting for your approval")} />
                    <LiveSignal glyph="routines" state={state} size={18} title={says} label={state ? says : undefined} />
                  </>
                }
                sub={routineWho(r)}
                meta={
                  <span className="flex items-center gap-2">
                    {r.lastRunAt && <span title={r.lastRunAt}>{t("ran {when}", { when: fmtAgo(r.lastRunAt) })}</span>}
                    <span className={r.awaitingApproval ? "text-accent" : !r.enabled ? "text-fg-2" : undefined}>{says}</span>
                  </span>
                }
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Beside an agent's name: the red count of what waits for you, or its signal while it works (and a check for a moment when it is through). */
function AgentMarks({ n, st }: { n: number; st?: AgentStatus }) {
  return (
    <>
      <Badge n={n} title={t("Waiting for you")} />
      <LiveSignal glyph="chats" state={!n && st?.working.length && !st.waiting.length ? "working" : undefined} size={18} title={t("Working")} label={!n && st?.working.length && !st.waiting.length ? t("Working") : undefined} />
    </>
  );
}

const FOLD_KEY = "kw-rail-fold";
interface Fold {
  /** Per section (by name): folded away. */
  sections: Record<string, boolean>;
}

/** Which sections of the projects are folded, remembered per browser. */
function useFold(): [Fold, (f: (prev: Fold) => Fold) => void] {
  const [fold, setFold] = useState<Fold>(() => {
    try {
      const v = kept.json(FOLD_KEY, null) as Partial<Fold> | null;
      return { sections: v?.sections && typeof v.sections === "object" ? v.sections : {} };
    } catch {
      return { sections: {} };
    }
  });
  const update = (f: (prev: Fold) => Fold) =>
    setFold((prev) => {
      const next = f(prev);
      kept.setJson(FOLD_KEY, next);
      return next;
    });
  return [fold, update];
}
