import { Fragment, useState } from "react";
import { statusLine } from "../../src/core/status-line";
import { attentionFor, useAttention } from "./attention";
import { api, failure, useApi } from "./api";
import { Icon, Link, fmtAgo, focusOf, navigate, thingHref, useFeatures, useHashPath } from "./shared";
import { AGENTS_KEY, ARTIFACTS_KEY, FILES_KEY, PROJECTS_KEY, ROUTINES_KEY, SKILLS_KEY, WORKFLOWS_KEY, directoryOf, isEntityKind, parsePlace, placeHome, placeViewOf, usePlace } from "./place";
import { NEW_ROUTINE, WORKSPACE_ROUTINES, routineWhen, routineWho } from "./routines";
import { ROUTINE_SOON_MS, TRIGGER_KINDS } from "./artifacts";
import { SortableProjects, freshSectionName } from "./rail-sort";
import { Badge, Button, IconButton, ListPage, ListRow, MenuItem, MenuSep, Notice, Popover, ProjectName, SubLine, Tag, cn } from "./ui";
import { LiveSignal } from "./signal";
import type { Agent, AgentStatus, ProjectLayout, ProjectStatus, ProjectsView } from "./types";
import { kept } from "./storage";
import { t, tn, tr } from "./i18n";

/** A project's state (projects.ts `PROJECT_STATUSES`), in words. */
const PROJECT_STATUS: Record<string, string> = { active: t("active"), paused: t("paused"), done: t("done"), archived: t("archived") };

/** The type of the place's name, at the head of the sidebar and of a page that has none. */
export const PLACE_HEAD = "flex min-w-0 items-center gap-1 text-title leading-[1.15] font-[750] tracking-[-0.015em] not-phone:text-md";

/**
 * The workspace's name, at the head of the sidebar over its buttons: the same wherever you are, and a way Home. A
 * project or an agent is named in the workpane, by what is open (`PlaceCrumb`, and its overview's title). It is
 * not a menu: the ways to another place are the sidebar's buttons (`SideNav`), another workspace is the K's to
 * lead to (pulse.tsx). It had a tile of its initials before it; the tile is left to the lists that tell several
 * workspaces apart (Lukas, 2026-12-22). `page`: at the head of a page that has no such sidebar (`SpaceHead` in
 * place-title.tsx) — the columns wait under it with their own name, so the tests find this one by other names, and
 * a phone has the way Home alone.
 */
export function PlaceName({ title, page }: { title: string; page?: boolean }) {
  return (
    <>
      {page && (
        <Link
          href="/"
          aria-label={t("Home")}
          title={t("Home: the workspace's start")}
          className="inline-grid size-8 flex-none place-items-center rounded-full text-fg-2 no-underline transition-colors not-phone:hidden hover:bg-surface-2 hover:text-accent active:scale-96"
        >
          <Icon name="home" />
        </Link>
      )}
      {/* place-name: the tests read the workspace by it; space-home: they go Home from a page by it. */}
      <Link href="/" className={cn(page ? "space-home phone:hidden" : "place-name", "min-w-0 truncate rounded-control px-1 py-0.5 text-fg no-underline hover:bg-surface-2")} title={t("{title}: Home", { title })}>
        {title}
      </Link>
    </>
  );
}

/** A kind picked in the list stays picked from place to place: looking at tasks on Home and then in a project is looking at its tasks. (Not a trigger kind: a place may have none, and its list would open empty. Nor the contacts, the places or the events: they are a page of their own, and Home would lead back to it.) */
const keptKind = (kind?: string): string | undefined => (kind && kind !== "all" && !isEntityKind(kind) && !(TRIGGER_KINDS as readonly string[]).includes(kind) ? kind : undefined);

/** The workspace's records with a button of their own while their feature is on, in the order of the settings. */
const ENTITY_NAV = [
  { kind: "contacts", icon: "person", label: t("Contacts"), title: t("Every contact: people and organisations, and how to reach them") },
  { kind: "places", icon: "location_on", label: t("Places"), title: t("Every place, on a map") },
  { kind: "events", icon: "event", label: t("Events"), title: t("Every event, in a calendar") },
] as const;

/**
 * The sidebar's way around, above its list: Home, Projects, Agents, Workflows, Routines, Skills, Artifacts, Files — each one
 * click from anywhere, in two columns so the list below has the height (Lukas, 2026-12-22). Home is the workspace itself, and Files are the files of where you are (they were a tab of
 * the title row). The others open in the main content (`ProjectsView`, `AgentsView`,
 * `WorkflowsView`, `RoutinesView`, `SkillsView`, `ArtifactsView` in artifacts-view.tsx), where
 * there is room for what each one is about, what waits there and what its agents are doing; the sidebar stays as
 * lean as its list. Under them are the contacts, the places and the events, each while its feature is on: the button
 * filters the list to them, which shows them in the workpane (artifact-preview.tsx). They were a menu under the place's name, two clicks to anywhere, and before that a
 * column. `onDirectory`: one of these three was picked (a phone goes on to it from the list).
 */
export function SideNav({ onDirectory }: { onDirectory?: () => void }) {
  const features = useFeatures();
  const now = usePlace();
  const kind = keptKind(now.kind);
  const waiting = useAttention() ?? [];
  const view = now.place.kind === "workspace" ? placeViewOf(now) : undefined;
  // The files of where you are — the workspace's, or a project's own: the last button, and the one that is current while they are up.
  const inFiles = placeViewOf(now) === FILES_KEY;
  const to = (v?: string) => now.href({ kind, view: v, path: "/" });
  // A workflow is open — beside the list, or its page or one of its runs' is up: Workflows is where you are, before the place it is open in.
  const address = useHashPath();
  const hash = address.split("?")[0];
  const openKey = focusOf(hash)?.key;
  const inWorkflows = !inFiles && (view === WORKFLOWS_KEY || !!openKey?.startsWith("workflows:") || !!openKey?.startsWith("runs:"));
  // Likewise a routine that is open: Routines is where you are.
  const inRoutines = !inFiles && (view === ROUTINES_KEY || !!openKey?.startsWith("routines:"));
  // And a skill.
  const inSkills = !inFiles && (view === SKILLS_KEY || !!openKey?.startsWith("skills:"));
  // And what was made: slides, a whiteboard, an app, a knowledge bundle.
  const inArtifacts = !inFiles && (view === ARTIFACTS_KEY || /^(presentations|whiteboards|vibeables|knowledge):/.test(openKey ?? ""));
  // And the contacts, the places or the events: all of them in the workpane, one of them open, or the form for a new one.
  const inEntity = inFiles ? undefined : ENTITY_NAV.find((e) => hash.split("/")[1] === e.kind || (now.place.kind === "workspace" && directoryOf(parsePlace(address)) === e.kind))?.kind;
  const inProjects = !inFiles && !inEntity && !inWorkflows && !inRoutines && !inSkills && !inArtifacts && (now.place.kind === "project" || view === PROJECTS_KEY);
  const inAgents = !inFiles && !inEntity && !inWorkflows && !inRoutines && !inSkills && !inArtifacts && (now.place.kind === "agent" || view === AGENTS_KEY);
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
        active={!inFiles && !inEntity && !inProjects && !inAgents && !inWorkflows && !inRoutines && !inSkills && !inArtifacts}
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
      {ENTITY_NAV.filter((e) => features[e.kind]).map((e) => (
        <ListRow
          key={e.kind}
          size="sm"
          className={row}
          href={`/?kind=${e.kind}`}
          active={inEntity === e.kind}
          leading={icon(e.icon)}
          title={e.label}
          innerProps={{ "data-nav": e.kind, title: e.title }}
          onClick={onDirectory}
        />
      ))}
    </nav>
  );
}

/** Whether what is searched for is in one of these. */
const matches = (q: string, ...of: Array<string | undefined>): boolean => {
  const needle = q.trim().toLowerCase();
  return !needle || of.some((x) => x?.toLowerCase().includes(needle));
};
/** What a list says when the search leaves nothing. */
const nothing = (q: string): string => t("Nothing matches “{q}”.", { q: q.trim() });

/** A project's next states, as what one does. */
const STATUS_DO: { status: ProjectStatus; icon: string; title: string }[] = [
  { status: "active", icon: "play_arrow", title: t("Set active") },
  { status: "paused", icon: "pause", title: t("Pause") },
  { status: "done", icon: "check", title: t("Mark as done") },
  { status: "archived", icon: "archive", title: t("Archive") },
];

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
  const [q, setQ] = useState("");
  const [archive, setArchive] = useState(false);
  const [error, setError] = useState("");
  // What waits for you, counted on every row that leads there.
  const waiting = useAttention() ?? [];
  const agentBySlug = new Map((agents?.agents ?? []).filter((a) => !a.archived).map((a) => [a.slug, a]));

  // An archived project is behind the filter: from there it comes back.
  const projectList = (projects?.projects ?? []).filter((p) => p.status !== "archived");
  const archived = (projects?.projects ?? []).filter((p) => p.status === "archived");
  const inArchive = archive && archived.length > 0;
  const found = (inArchive ? archived : projectList).filter((p) => matches(q, p.title, p.slug, p.goal));
  const teamOf = (p: ProjectsView["projects"][number]) =>
    (p.agents ?? []).map((slug) => agentBySlug.get(slug)).filter((a): a is Agent => !!a);
  const projectBySlug = new Map(projectList.map((p) => [p.slug, p]));
  // The order and sections are the workspace's (order.yml); saving refetches the list at once.
  const saveLayout = async (layout: ProjectLayout): Promise<boolean> => {
    const r = await api.request("projects.saveLayout", { body: layout }).catch(() => null);
    return !!r?.ok;
  };
  const setStatus = async (p: (typeof projectList)[number], status: ProjectStatus) => {
    setError("");
    const r = await api.request("projects.save", { slug: p.slug, body: { status } }).catch((err: Error) => err);
    if (r instanceof Error) setError(`${p.title}: ${r.message}`);
    else if (!r.ok) setError(`${p.title}: ${failure(r)}`);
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
            {p.configError && <Tag tone="bad" title={p.configError}>{t("error")}</Tag>}
            {p.status !== "active" && <Tag className="project-state">{PROJECT_STATUS[p.status] ?? p.status}</Tag>}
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
        actions={
          <Popover
            align="end"
            trigger={({ open, toggle }) => <IconButton size="sm" icon="more_horiz" label={t("What to do with {title}", { title: p.title })} aria-haspopup="menu" aria-expanded={open} onClick={toggle} />}
          >
            {(close) => (
              <div role="menu" aria-label={p.title} className="min-w-[180px] p-1">
                <MenuItem icon="edit" title={t("Edit")} onClick={() => (close(), navigate(`/projects/${encodeURIComponent(p.slug)}/info`))} />
                <MenuSep />
                {STATUS_DO.filter((x) => x.status !== p.status).map((x) => (
                  <MenuItem key={x.status} icon={x.icon} title={x.title} onClick={() => (close(), void setStatus(p, x.status))} />
                ))}
              </div>
            )}
          </Popover>
        }
      />
    );
  };

  const off = projects && !projects.enabled;
  return (
    <ListPage
      view="projects"
      label={t("Projects")}
      count={projects?.enabled ? projectList.length : undefined}
      search={projects?.enabled ? { value: q, onChange: setQ, label: t("Search the projects"), placeholder: t("Search") } : undefined}
      filters={archived.length > 0 ? { label: t("Filter the projects"), value: inArchive ? "archived" : "current", onChange: (id) => setArchive(id === "archived"), items: [{ id: "current", label: t("Current"), count: projectList.length }, { id: "archived", label: t("Archived"), count: archived.length }] } : undefined}
      notice={error && <Notice tone="bad">{error}</Notice>}
      actions={
        <>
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
        </>
      }
      loading={!projects}
      icon={off ? "folder_off" : "folder"}
      empty={off ? tr("Projects are off. Turn them on in <1>settings</1>.", null, <a href="#/settings" />) : found.length === 0 && q.trim() ? nothing(q) : projectList.length === 0 && !inArchive ? t("No projects yet. A project keeps a goal, its chats, its files and its agents together.") : undefined}
    >
      {/* The sections are the whole list's: what is found, and the archive, is a plain list. */}
      {projects?.layout && !inArchive && !q.trim() ? (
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
        found.map((p) => <Fragment key={p.slug}>{renderProject(p)}</Fragment>)
      )}
    </ListPage>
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
  const [q, setQ] = useState("");
  const [archive, setArchive] = useState(false);
  const current = (agents?.agents ?? []).filter((a) => !a.archived);
  const archived = (agents?.agents ?? []).filter((a) => a.archived);
  const inArchive = archive && archived.length > 0;
  const list = (inArchive ? archived : current).filter((a) => matches(q, a.name, a.slug, a.description, a.group, a.harness, a.model));
  return (
    <ListPage
      view="agents"
      label={t("Agents")}
      count={agents ? current.length : undefined}
      search={{ value: q, onChange: setQ, label: t("Search the agents"), placeholder: t("Search") }}
      filters={archived.length > 0 ? { label: t("Filter the agents"), value: inArchive ? "archived" : "current", onChange: (id) => setArchive(id === "archived"), items: [{ id: "current", label: t("Current"), count: current.length }, { id: "archived", label: t("Archived"), count: archived.length }] } : undefined}
      actions={
        <Button variant="primary" size="sm" icon="add" href="/agents/new">
          {t("New agent")}
        </Button>
      }
      loading={!agents}
      icon="smart_toy"
      empty={list.length === 0 ? q.trim() ? nothing(q) : t("No agents yet. An agent is a coworker with a profile, its own memory and its own chats.") : undefined}
    >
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
            // What it runs on.
            meta={[a.harness, a.model, a.effort].filter(Boolean).join(" · ")}
            actions={<IconButton icon="edit" label={t("Edit {name}", { name: a.name })} size="sm" href={`/agents/${encodeURIComponent(a.slug)}/edit`} />}
          />
        );
      })}
    </ListPage>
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
  const [q, setQ] = useState("");
  const list = (wfs?.workflows ?? []).filter((w) => matches(q, w.name, w.slug, w.description)).sort((a, b) => (a.name || a.slug).localeCompare(b.name || b.slug));
  // A run names its workflow by slug (older ones by name); newest first.
  const runsOf = (w: (typeof list)[number]) =>
    (runs?.runs ?? []).filter((r) => r.workflow === w.slug || (!!w.name && r.workflow === w.name)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return (
    <ListPage
      view="workflows"
      label={t("Workflows")}
      count={wfs ? wfs.workflows.length : undefined}
      search={{ value: q, onChange: setQ, label: t("Search the workflows"), placeholder: t("Search") }}
      actions={
        <Button variant="primary" size="sm" icon="add" href="/agents/chats" title={t("Describe a workflow and Ralv makes it")}>
          {t("New workflow")}
        </Button>
      }
      loading={!wfs}
      icon="account_tree"
      empty={list.length === 0 ? q.trim() ? nothing(q) : t("No workflows yet. A workflow is work in steps that runs by itself; describe one to Ralv and it makes it.") : undefined}
    >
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
            href={thingHref(`workflows:${w.slug}`)}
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
                <span className="phone:hidden">{tn(w.steps, "{n} step", "{n} steps")}</span>
                {mine.length > 0 && <span className="tabular-nums">{tn(mine.length, "{n} run", "{n} runs")}</span>}
                <span className={asks ? "text-accent" : last?.status === "failed" && !going.length ? "text-on-bad-soft" : undefined} title={last?.updatedAt}>
                  {says}
                </span>
              </span>
            }
          />
        );
      })}
    </ListPage>
  );
}

/** Whose skills are listed. */
type SkillsOf = "workspace" | "agent" | "user";

/**
 * Every skill of the workspace, in the main content (`view=skills` on Home), like the workflows: its command, what
 * it is for and when it changed. A click opens it beside the list, where it is used from. The agents' own and the
 * personal ones of this machine have a filter each.
 */
export function SkillsView() {
  const data = useApi("skills.list", {}, { interval: 30_000 });
  const all = data?.skills ?? [];
  const agents = useApi("agents.list", {}, { interval: 30_000 })?.agents ?? [];
  const [q, setQ] = useState("");
  const [from, setFrom] = useState<SkillsOf>("workspace");
  // The workspace's own are the ones the sidebar's list has (artifacts.tsx); an agent's and the personal ones of this machine have a filter each.
  const of: Record<SkillsOf, typeof all> = { workspace: all.filter((s) => s.source === "workspace" || s.source === "project"), agent: all.filter((s) => s.source === "agent"), user: all.filter((s) => s.source === "user") };
  const at: SkillsOf = of[from].length ? from : "workspace";
  const owner = (slug?: string) => agents.find((a) => a.slug === slug)?.name ?? slug;
  const list = of[at].filter((s) => matches(q, s.name, s.description, s.agent)).sort((a, b) => a.name.localeCompare(b.name));
  // An agent with a list of its skills may use only those; the others may use every one.
  const limitedTo = (name: string) => agents.filter((a) => !a.archived && a.skills?.includes(name));
  return (
    <ListPage
      view="skills"
      label={t("Skills")}
      count={data ? of.workspace.length : undefined}
      search={{ value: q, onChange: setQ, label: t("Search the skills"), placeholder: t("Search") }}
      filters={
        of.agent.length + of.user.length > 0
          ? {
              label: t("Filter the skills"),
              value: at,
              onChange: setFrom,
              items: ([["workspace", t("Workspace")], ["agent", t("Of an agent")], ["user", t("Personal, on this machine")]] as const).filter(([id]) => id === "workspace" || of[id].length > 0).map(([id, label]) => ({ id, label, count: of[id].length })),
            }
          : undefined
      }
      actions={
        <Button variant="primary" size="sm" icon="add" href="/agents/chats" title={t("Ask Ralv to make a skill")}>
          {t("New skill")}
        </Button>
      }
      loading={!data}
      icon="extension"
      empty={list.length === 0 ? q.trim() ? nothing(q) : t("No skills yet. A skill is a way of working the agents can follow; describe one to Ralv and it makes it.") : undefined}
    >
      {list.map((s) => (
        <ListRow
          key={`${s.source}:${s.agent ?? ""}:${s.name}`}
          href={thingHref(`skills:${s.name}`)}
          innerProps={{ "data-skill": s.name, title: s.description ? `/${s.name}: ${s.description}` : `/${s.name}` }}
          title={`/${s.name}`}
          sub={s.description || undefined}
          meta={
            <span className="flex items-center gap-2">
              {s.source === "agent" && <span>{owner(s.agent)}</span>}
              {limitedTo(s.name).length > 0 && (
                <span title={t("Agents that may use only the skills named to them, this one among them: {names}", { names: limitedTo(s.name).map((a) => a.name).join(", ") })}>{limitedTo(s.name).map((a) => a.emoji || "🤖").join(" ")}</span>
              )}
              <span title={s.updatedAt}>{fmtAgo(s.updatedAt)}</span>
            </span>
          }
        />
      ))}
    </ListPage>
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
  const busy = new Set((chats?.chats ?? []).filter((c) => c.busy && c.startedBy?.routine).map((c) => c.id));
  const projects = useApi("projects.list", {}, { interval: 60_000 })?.projects ?? [];
  const [q, setQ] = useState("");
  const projectOf = (slug?: string) => slug && (projects.find((p) => p.slug === slug)?.title ?? slug);
  // Paused ones last, then by name.
  const rows = (list?.routines ?? []).filter((r) => matches(q, r.name, r.prompt, r.schedule, r.agent?.name, projectOf(r.project), r.runsOn)).sort((a, b) => Number(!a.enabled) - Number(!b.enabled) || a.name.localeCompare(b.name));
  return (
    <ListPage
      view="routines"
      label={t("Routines")}
      count={list ? list.routines.length : undefined}
      search={{ value: q, onChange: setQ, label: t("Search the routines"), placeholder: t("Search") }}
      actions={
        <Button variant="primary" size="sm" icon="add" href={thingHref(`routines:${WORKSPACE_ROUTINES}:${NEW_ROUTINE}`)} title={t("A prompt that runs by itself, on a schedule")}>
          {t("New routine")}
        </Button>
      }
      loading={!list}
      icon="schedule"
      empty={rows.length === 0 ? q.trim() ? nothing(q) : t("No routines yet. A routine is a prompt that runs by itself on a schedule — a morning brief, a weekly digest.") : undefined}
    >
      {rows.map((r) => {
        const key = `routines:${r.owner}:${r.id}`;
        const running = !!r.lastChatId && busy.has(r.lastChatId);
        const due = r.enabled && r.nextRunAt ? Date.parse(r.nextRunAt) - Date.now() : NaN;
        const state = r.awaitingApproval ? "waiting" : running ? "working" : due > 0 && due <= ROUTINE_SOON_MS ? "queued" : undefined;
        const says = r.awaitingApproval ? t("needs approval") : running ? t("running") : routineWhen(r);
        return (
          <ListRow
            key={key}
            href={thingHref(key)}
            innerProps={{ "data-routine": key, title: `${r.name}: ${r.schedule}` }}
            title={r.name}
            titleExtra={
              <>
                {r.lastError && <Tag tone="bad" title={r.lastError}>{t("last run failed")}</Tag>}
                {r.private && <Tag>{t("private")}</Tag>}
                <Badge n={r.awaitingApproval ? 1 : 0} title={t("Waiting for your approval")} />
                <LiveSignal glyph="routines" state={state} size={18} title={says} label={state ? says : undefined} />
              </>
            }
            sub={<SubLine parts={[routineWho(r), r.project && <ProjectName>{projectOf(r.project)}</ProjectName>, r.schedule]} />}
            meta={
              <span className="flex items-center gap-2">
                {r.lastRunAt && <span title={r.lastRunAt}>{t("ran {when}", { when: fmtAgo(r.lastRunAt) })}</span>}
                <span className={r.awaitingApproval ? "text-accent" : !r.enabled ? "text-fg-2" : undefined}>{says}</span>
              </span>
            }
          />
        );
      })}
    </ListPage>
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
