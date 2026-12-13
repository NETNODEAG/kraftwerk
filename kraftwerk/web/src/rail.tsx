import { Fragment, useState } from "react";
import { statusLine } from "../../src/core/status-line";
import { attentionFor, useAttention } from "./attention";
import { api, useApi } from "./api";
import { Link, useFeatures, type BoardUp } from "./shared";
import { usePlace } from "./place";
import { RAIL_KINDS, TRIGGER_KINDS, kindsOf, specOf, startedBy, useArtifacts } from "./artifacts";
import { NEW_ROUTINE, WORKSPACE_ROUTINES } from "./routines";
import { SortableProjects, freshSectionName } from "./rail-sort";
import { Badge, Button, IconButton, ListRow, cn } from "./ui";
import { LiveSignal, Signal } from "./signal";
import type { Agent, AgentStatus, ProjectLayout, ProjectsView } from "./types";

/**
 * The first column: the places. The workspace itself (Home, and its chats
 * as a view of it), every project and every
 * agent, each a link into the routes the screens already answer. It
 * replaces the roster sidebars those screens carry (shell.css hides them).
 */
export function ConversationsRail({ chatPath, board }: { chatPath: string; /** The board that is up: it is where you are, not the place the columns wait in. */ board?: BoardUp }) {
  const features = useFeatures();
  const agents = useApi("agents.list", {}, { interval: 15_000 });
  // A pin, an unpin or a new order arrives pushed, like any other change.
  const projects = useApi("projects.list", features.projects ? {} : null, { interval: 15_000 });
  const status = useApi("agents.status", {}, { interval: 5000 });
  const seg = chatPath.split("/").filter(Boolean);
  const at = (kind: string, slug?: string) =>
    !board && seg[0] === kind && (slug === undefined || (seg[1] ? decodeURIComponent(seg[1]) : undefined) === slug);
  // The workspace is one row: Home, whether its overview is open or one of its chats (#/agents/chats…).
  const now = usePlace();
  const workspaceHere = !board && now.place.kind === "workspace";
  // A kind picked in the list stays picked from place to place: looking at tasks on Home and then in a project is looking at its tasks.
  const withKind = (href: string): string => (now.kind && now.kind !== "all" && !(RAIL_KINDS as readonly string[]).includes(now.kind) ? `${href}?kind=${encodeURIComponent(now.kind)}` : href);
  const [fold, setFold] = useFold();
  // What waits for you, counted on every row that leads there.
  const waiting = useAttention() ?? [];
  const agentBySlug = new Map((agents?.agents ?? []).filter((a) => !a.archived).map((a) => [a.slug, a]));

  // An archived project leaves the rail (Settings → projects lists it and brings it back) — unless it is the one open.
  const projectList = (projects?.projects ?? []).filter((p) => p.status !== "archived" || at("projects", p.slug));
  const teamOf = (p: ProjectsView["projects"][number]) =>
    (p.agents ?? []).map((slug) => agentBySlug.get(slug)).filter((a): a is Agent => !!a);
  // Where you are: in the project.
  const here = (p: ProjectsView["projects"][number]) => at("projects", p.slug);
  const projectBySlug = new Map(projectList.map((p) => [p.slug, p]));
  const ordered = projects?.layout
    ? [...projects.layout.top, ...projects.layout.sections.flatMap((x) => x.projects)].map((slug) => projectBySlug.get(slug)).filter((p): p is (typeof projectList)[number] => !!p)
    : projectList;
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

  /**
   * One project's row: its name on one line, as tall as a row of the list beside it. No sublinks (its agents are in the
   * session picker, its apps, boards and decks in its overview) and no mark in front: every active project had the same
   * folder, which said nothing and cost the name its width. Only one that is not active says so, after the name.
   */
  const renderProject = (p: (typeof projectList)[number]) => {
    const busy = teamOf(p).map((a) => status?.[a.slug]).filter((s): s is AgentStatus => !!s);
    const working = busy.some((s) => s.working.length && !s.waiting.length);
    return (
      <ListRow
        size="sm"
        href={withKind(`/projects/${encodeURIComponent(p.slug)}`)}
        active={at("projects", p.slug)}
        innerProps={{ "data-project": p.slug, title: p.goal ? `${p.title}: ${p.goal}` : p.title }}
        title={p.title}
        titleExtra={
          <>
            {p.status !== "active" && (
              <span className="project-state flex-none text-xs" title={p.status} aria-label={p.status}>
                {p.status === "done" ? "✅" : p.status === "paused" ? "⏸️" : "🗄️"}
              </span>
            )}
            <Badge n={attentionFor.project(waiting, p.slug, p.agents).length} title="waiting for you" />
            {/* An agent of the project is at work: the signal, and a check for a moment when it is through. */}
            <LiveSignal glyph="chats" state={working ? "working" : undefined} size={18} title="an agent is working" label={working ? "an agent is working" : undefined} />
          </>
        }
      />
    );
  };

  return (
    <nav className="rail" aria-label="Conversations">
      <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pt-2 pb-4">
        {/* The workspace is one place and one row: Home. Its chats are the same list filtered (the chat glyph above it), so
            a second row for them only doubled the first; what waits in them is counted here. */}
        <ListRow
          href={withKind("/")}
          active={workspaceHere}
          leading={<Signal glyph="home" state="idle" bare tone="ink" size={24} className="text-fg-2" />}
          title="Home"
          titleExtra={<Badge n={attentionFor.general(waiting).length} title="waiting for you in the workspace's chats" />}
          innerProps={{ title: "The workspace: what needs you, what happened, and everything in it" }}
        />

        <Triggers />

        {features.boards && <Boards up={board} />}

        {features.projects && (
          <Group
            label="projects"
            href="/projects"
            add={projects?.enabled ? { href: "/projects/new", label: "new project" } : undefined}
            badge={
              fold.all ? (
                <Badge
                  n={new Set(projectList.filter((p) => !here(p)).flatMap((p) => attentionFor.project(waiting, p.slug, p.agents).map((i) => i.id))).size}
                  title="waiting in the projects folded away"
                />
              ) : undefined
            }
            fold={
              projectList.length > 0 ? (
                <>
                  {!fold.all && projects?.layout && (
                    <IconButton size="sm" icon="create_new_folder" label="new section" title="new section: drag projects into it" onClick={() => void addSection()} />
                  )}
                  <IconButton
                    size="sm"
                    icon={fold.all ? "chevron_right" : "expand_more"}
                    label={fold.all ? "show all projects" : "collapse projects"}
                    aria-expanded={!fold.all}
                    onClick={() => setFold((f) => ({ ...f, all: !f.all }))}
                  />
                </>
              ) : undefined
            }
          >
            {/* Collapsed, the group keeps only the project you are in; open, the projects in their order and sections. */}
            {fold.all || !projects?.layout ? (
              ordered.filter((p) => !fold.all || here(p)).map((p) => <Fragment key={p.slug}>{renderProject(p)}</Fragment>)
            ) : (
              <SortableProjects
                layout={projects.layout}
                visible={(slug) => !!projectBySlug.get(slug) && here(projectBySlug.get(slug)!)}
                render={(slug) => (projectBySlug.get(slug) ? renderProject(projectBySlug.get(slug)!) : null)}
                onSave={saveLayout}
                collapsed={(name) => !!fold.sections[name]}
                onCollapse={(name) => setFold((f) => ({ ...f, sections: { ...f.sections, [name]: !f.sections[name] } }))}
                editing={newSection}
                onEdited={() => setNewSection(undefined)}
              />
            )}
            {fold.all && projectList.length > 0 && (
              <Button variant="quiet" size="sm" icon="expand_more" className="justify-start" onClick={() => setFold((f) => ({ ...f, all: false }))}>
                {projectList.filter((p) => !here(p)).length} more
              </Button>
            )}
          </Group>
        )}

        <Group label="agents" href="/agents" add={{ href: "/agents/new", label: "new agent" }}>
          {(agents?.agents ?? []).filter((a) => !a.archived).map((a) => {
            const line = statusLine(status?.[a.slug], a.description);
            return (
              <ListRow
                key={a.slug}
                href={`/agents/${encodeURIComponent(a.slug)}`}
                active={at("agents", a.slug) || at("team", a.slug)}
                innerProps={{ title: a.description || undefined }}
                leading={<span aria-hidden>{a.emoji || "🤖"}</span>}
                title={a.name}
                titleExtra={<AgentMarks n={attentionFor.agent(waiting, a.slug).length} st={status?.[a.slug]} />}
                sub={line ? <span className={`rail-status${line.tone === "plain" ? "" : ` ${line.tone}`}`}>{line.text}</span> : undefined}
                subTone={line?.tone === "waiting" ? "bad" : line?.tone === "working" ? "accent" : "plain"}
              />
            );
          })}
        </Group>
      </div>
    </nav>
  );
}

/** A group of the rail: its heading (a link to the full page), a "+" to add one, and its rows. */
function Group({
  label,
  href,
  add,
  badge,
  fold,
  children,
}: {
  label: string;
  href: string;
  add?: { href: string; label: string };
  badge?: React.ReactNode;
  fold?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="mt-3 flex flex-col gap-0.5" role="group" aria-label={label[0].toUpperCase() + label.slice(1)}>
      <div className="group/head flex items-center gap-1 pl-2.5 pr-1">
        <Link href={href} className="flex-1 px-0 py-1 text-2xs font-semibold uppercase tracking-[0.08em] text-fg-2 no-underline hover:text-fg">
          {label}
        </Link>
        {badge}
        {/* The group's own controls show on hover (always on a touch screen, which has none). */}
        <span className="flex items-center gap-1 opacity-0 transition-opacity group-hover/head:opacity-100 group-focus-within/head:opacity-100 pointer-coarse:opacity-100">
          {add && <IconButton size="sm" icon="add" label={add.label} href={add.href} />}
          {fold}
        </span>
      </div>
      {children}
    </div>
  );
}

/** Beside an agent's name: the red count of what waits for you, or its signal while it works (and a check for a moment when it is through). */
function AgentMarks({ n, st }: { n: number; st?: AgentStatus }) {
  return (
    <>
      <Badge n={n} title="waiting for you" />
      <LiveSignal glyph="chats" state={!n && st?.working.length && !st.waiting.length ? "working" : undefined} size={18} title="working" label={!n && st?.working.length && !st.waiting.length ? "working" : undefined} />
    </>
  );
}

/**
 * The triggers — routines, workflows, skills — as rows of the rail (see `TRIGGER_KINDS` in artifacts.tsx). They start something and hold no work, like the places and agents above and below them. A row is a way to
 * the list, not a list itself (Lukas, 2026-12-09: "I want to see the routines in the second col not in the left
 * sidebar"): it shows the place's routines (workflows, skills) in the list column, and pressed again gives the list
 * back to everything. It says how many the place has and plays the signal of one that is going — and while one is,
 * says that instead of the count ("1 running", "needs you"): a lit glyph beside the number of workflows did not say
 * what it was lit by (Lukas, 2026-12-13). What is going on is what the trigger started (a workflow's run, a routine's
 * chat, a chat that runs a skill: `startedBy` in artifacts.tsx), and leads the list the row shows. A place that has no such kind (a channel has no routines)
 * sends the row to the workspace's.
 */
function Triggers() {
  const now = usePlace();
  const { items } = useArtifacts(now.place);
  const scope = kindsOf(now.place);
  const NEW = `routines:${WORKSPACE_ROUTINES}:${NEW_ROUTINE}`;
  return (
    <div className="mt-3 flex flex-col gap-0.5" role="group" aria-label="Triggers">
      <span className="px-2.5 py-1 text-2xs font-semibold uppercase tracking-[0.08em] text-fg-2" title="What starts something: a schedule, a workflow, a skill. The work they start is in the list.">
        triggers
      </span>
      {TRIGGER_KINDS.map((kind) => {
        const here = !scope || scope.has(kind);
        const rows = here ? items.filter((i) => i.kind === kind) : [];
        const active = here && now.kind === kind;
        const going = rows.find((i) => i.signal === "waiting") ?? rows.find((i) => i.signal && i.signal !== "queued") ?? rows.find((i) => i.signal);
        const t = specOf(kind);
        // What the kind's triggers started that is going on right now, what waits for you first.
        const started = here ? items.filter((i) => i.live && startedBy(i, kind)) : [];
        const waits = going?.signal === "waiting" || started.some((i) => i.live === "waiting");
        const runs = going?.signal && going.signal !== "queued" ? Math.max(started.length, 1) : started.length;
        const says = waits ? "needs you" : runs ? `${runs} running` : undefined;
        // Named by the triggers that are going (a chat that runs a skill has a title of its own).
        const lit = rows.filter((i) => i.signal && i.signal !== "queued");
        const names = [...new Set((lit.length ? lit : started).map((i) => i.title))].join(", ");
        // A new routine is defined beside the list, in the place you are in (a project's is the project's); workflows and skills are asked for in a chat.
        const add = kind === "routines" && now.place.kind === "project" ? now.href({ kind, open: NEW }) : t.newHref;
        return (
          <div key={kind} className="group/sec relative" data-triggers={kind}>
            <ListRow
              size="sm"
              href={here ? now.href({ kind: active ? undefined : kind, open: active || now.open?.startsWith(`${kind}:`) ? now.open : undefined }) : `/?kind=${kind}`}
              active={active}
              innerProps={{ title: `${says ? `${names}: ${says} — ` : ""}${active ? "show everything again" : says ? `show ${started.length > 1 ? "them" : "it"} and the ${t.label.toLowerCase()} in the list` : `show the ${t.label.toLowerCase()} in the list`}` }}
              leading={<LiveSignal calm glyph={kind} state={going?.signal} rest="idle" size={20} className="text-fg-2" />}
              title={t.label}
              meta={
                here &&
                (says ? (
                  // trigger-live: the tests read what the row says is going on by it.
                  <span className={cn("trigger-live text-2xs tabular-nums group-hover/sec:invisible group-focus-within/sec:invisible pointer-coarse:invisible", waits ? "text-accent" : "text-fg-2")}>{says}</span>
                ) : (
                  <span className="section-count tabular-nums group-hover/sec:invisible group-focus-within/sec:invisible pointer-coarse:invisible">{rows.length}</span>
                ))
              }
            />
            <span className="absolute right-1 top-1/2 flex -translate-y-1/2 items-center opacity-0 transition-opacity group-hover/sec:opacity-100 group-focus-within/sec:opacity-100 pointer-coarse:opacity-100">
              <IconButton size="sm" icon="add" label={t.newTitle ?? `new ${t.one.toLowerCase()}`} href={add} />
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** How many boards the rail lists before the rest waits behind "all boards". */
const BOARDS_SHOWN = 5;

/**
 * The boards, as places of the rail (Lukas, 2026-12-10): a board is where tasks are worked through, gone to like a
 * project — one click to its columns (`BoardPlace` in boards.tsx), not a row of the list to open and then enlarge.
 * A row says what waits for you on the board (the tasks in a review column), else how many tasks are open, and
 * plays the signal of a task an agent is working on. Only boards with open tasks are listed, those that need
 * you first, five at most: the rest — the finished, the empty — are the list filtered to boards, one row away.
 */
function Boards({ up }: { up?: BoardUp }) {
  const now = usePlace();
  const boards = useApi("boards.list", { query: { all: "1" } }, { interval: 30_000 });
  const { all } = useArtifacts(now.place);
  const list = boards?.boards ?? [];
  const isUp = (b: (typeof list)[number]) => !!up && b.board === up.board && (b.project ?? "") === (up.project ?? "");
  const openOf = (b: (typeof list)[number]) => b.tasks - b.columns.filter((c) => c.done).reduce((n, c) => n + (b.counts[c.slug] ?? 0), 0);
  const ranked = list
    .filter((b) => openOf(b) > 0 || isUp(b))
    .sort((a, b) => b.review - a.review || (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
  // The board you are on is listed whatever its rank.
  const top = ranked.slice(0, BOARDS_SHOWN);
  const here = ranked.find(isUp);
  const shown = here && !top.includes(here) ? [...top.slice(0, BOARDS_SHOWN - 1), here] : top;
  const more = list.length - shown.length;
  // A new board is the project's you are in (on its board, or in its columns), else the workspace's.
  const project = up ? up.project : now.place.kind === "project" ? now.place.slug : undefined;
  const add = project ? `/projects/${encodeURIComponent(project)}/boards/new` : "/boards/new";
  return (
    <Group label="boards" href="/?kind=boards" add={{ href: add, label: "new board" }}>
      {shown.map((b) => {
        const key = `${b.project ?? ""}:${b.board}`;
        const tasks = all.filter((i) => i.kind === "tasks" && i.key.startsWith(`tasks:${key}:`));
        const going = tasks.find((i) => i.signal === "waiting") ?? tasks.find((i) => i.signal && i.signal !== "queued") ?? tasks.find((i) => i.signal);
        const open = openOf(b);
        return (
          <ListRow
            key={key}
            size="sm"
            href={b.project ? `/projects/${encodeURIComponent(b.project)}/boards/${encodeURIComponent(b.board)}` : `/boards/${encodeURIComponent(b.board)}`}
            active={isUp(b)}
            innerProps={{ "data-board": key, title: `${b.title}${b.project ? ` · 📁 ${b.project}` : ""}: ${b.review ? `${b.review} waiting for your review, ` : ""}${open} open ${open === 1 ? "task" : "tasks"}` }}
            leading={<LiveSignal calm glyph="boards" state={going?.signal} rest="idle" size={20} className="text-fg-2" />}
            title={b.title}
            titleExtra={<Badge n={b.review} title="waiting for your review" />}
            meta={!b.review && <span className="section-count tabular-nums">{open}</span>}
          />
        );
      })}
      {boards && list.length === 0 && (
        <Button variant="quiet" size="sm" icon="add" className="justify-start" href={add}>
          new board
        </Button>
      )}
      {more > 0 && (
        <ListRow size="sm" href="/?kind=boards" active={!up && now.kind === "boards"} innerProps={{ title: "every board, also the finished and the empty ones, in the list" }} title={shown.length ? `${more} more` : "all boards"} />
      )}
    </Group>
  );
}

const FOLD_KEY = "kw-rail-fold";
interface Fold {
  /** The projects group collapsed to the project you are in. */
  all: boolean;
  /** Per section (by name): folded away, the project you are in excepted. */
  sections: Record<string, boolean>;
  /** Unused since projects have no sublinks; kept so stored values still parse. */
  open: Record<string, boolean>;
}

/** The rail's folding, remembered per browser. */
function useFold(): [Fold, (f: (prev: Fold) => Fold) => void] {
  const [fold, setFold] = useState<Fold>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(FOLD_KEY) ?? "null") as Partial<Fold> | null;
      const obj = <T,>(x: T | undefined): T | Record<string, never> => (x && typeof x === "object" ? x : {});
      return { all: !!v?.all, open: obj(v?.open), sections: obj(v?.sections) };
    } catch {
      return { all: false, open: {}, sections: {} };
    }
  });
  const update = (f: (prev: Fold) => Fold) =>
    setFold((prev) => {
      const next = f(prev);
      try {
        localStorage.setItem(FOLD_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  return [fold, update];
}
