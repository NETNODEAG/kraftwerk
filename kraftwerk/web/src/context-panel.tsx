import { useEffect, useMemo, useRef, useState } from "react";
import { api, useApi } from "./api";
import { isEditPath, useHashPath } from "./shared";
import { AGENTS_KEY, ACTIVITY_KEY, ARTIFACTS_KEY, FILES_KEY, OVERVIEW_KEY, PROJECTS_KEY, ROUTINES_KEY, SKILLS_KEY, WORKFLOWS_KEY, placeViewOf, usePlace } from "./place";
import { ActivityView } from "./activity";
import { DashboardScreen } from "./dashboard";
import { RecentlyUsed } from "./recent";
import { AgentsView, ProjectsView, RoutinesView, SkillsView, WorkflowsView } from "./rail";
import { ArtifactsView } from "./artifacts-view";
import { FileBrowser } from "./files";
import { Overview } from "./overview";
import { ProjectHome } from "./projects";
import { AgentHome, RalvHome } from "./agents/landing";
import { EditPlace, PlaceCrumb, PlaceMark, usePlaceName } from "./place-crumb";
import { PaneEndSlot, PaneHead, cn } from "./ui";
import type { AgentDetail, ProjectDetail } from "./types";
import { t } from "./i18n";

/** The views by name, for the region's label (`current` is a view id). */
export const VIEW_LABEL: Record<string, string> = {
  overview: t("Overview"),
  activity: t("Activity"),
  files: t("Files"),
  projects: t("Projects"),
  agents: t("Agents"),
  workflows: t("Workflows"),
  routines: t("Routines"),
  skills: t("Skills"),
  artifacts: t("Artifacts"),
};

/** The views' marks in the pane's head: the sidebar's own for the views its buttons ask for. */
const VIEW_ICON: Record<string, string> = {
  overview: "info",
  activity: "history",
  files: "folder_open",
  projects: "folder",
  agents: "smart_toy",
  workflows: "account_tree",
  routines: "schedule",
  skills: "extension",
  artifacts: "category",
};

/** What the middle column talks to, read off its route. */
type Context =
  | { kind: "general" }
  | { kind: "agent"; slug: string }
  | { kind: "project"; slug: string };

export function contextOf(chatPath: string): Context {
  const seg = chatPath.split("/").filter(Boolean);
  const slug = seg[1] ? decodeURIComponent(seg[1]) : "";
  if (seg[0] === "projects" && slug && slug !== "new") return { kind: "project", slug };
  if ((seg[0] === "agents" || seg[0] === "team") && slug && slug !== "new" && slug !== "chats") return { kind: "agent", slug };
  return { kind: "general" };
}

/** The place itself, for its overview; null while it loads. */
interface Links {
  project?: ProjectDetail;
  agent?: AgentDetail;
  /** An agent's journal.md, its memory between sessions. */
  journal?: string;
}

/**
 * The place in the workpane: its info (what the project or agent is, and
 * for the workspace the dashboard), its files, or one of the lists the
 * sidebar's buttons ask for. A place with nothing open is on its
 * info, and that is where work starts: the place's composer heads it
 * (`compose`), so a chat is one sentence away. What a place holds (workflows, knowledge, boards, decks, …) is the
 * list's, not a tab here.
 */
export function ContextPanel({ chatPath, hidden, compose }: {
  chatPath: string;
  /** The place has nothing open: its composer heads the info. */
  compose?: boolean;
  /** A chat or a list of entries has the workpane: this waits with its state (where the files are). */
  hidden?: boolean;
}) {
  const ctx = contextOf(chatPath);
  const key = `${ctx.kind}:${"slug" in ctx ? ctx.slug : ""}`;
  const [links, setLinks] = useState<Links | null>(null);
  const [version, setVersion] = useState(0);
  // The end of the pane's head: the view under it puts its count and its actions there (`PaneEnd`).
  const [headAfter, setHeadAfter] = useState<HTMLElement | null>(null);
  const [headEnd, setHeadEnd] = useState<HTMLElement | null>(null);
  const headSlots = useMemo(() => ({ after: headAfter, end: headEnd }), [headAfter, headEnd]);
  // One view at a time. Which one is in the location (`view=<view>`, place.tsx); a place with nothing open is on its overview.
  const at = usePlace();
  const placeView = placeViewOf(at);
  const named = usePlaceName(at.place);
  // Where the files tab is, per conversation.
  const [filesAt, setFilesAt] = useState<{ scope?: string; dir: string; file?: string }>({ dir: "" });
  useEffect(() => setFilesAt({ dir: "" }), [key]);
  // Files is one explorer, the workspace's with every project's files in it; a project's opens it at the project (Lukas, 2026-12-22).
  const filesScope = ctx.kind === "project" ? `project:${ctx.slug}` : "workspace";
  // The projects' files, as folders of the explorer's first column.
  const fileRoots = useApi("files.scopes", placeView === FILES_KEY ? {} : null, { interval: 30_000 });
  const current = placeView ?? OVERVIEW_KEY;

  // Links change when an agent or project is edited: reload with the route and every 15s.
  useEffect(() => {
    const timer = setInterval(() => setVersion((v) => v + 1), 15_000);
    return () => clearInterval(timer);
  }, []);
  // The editing happens in a modal over this very conversation, so the route
  // key does not change: reload the moment the modal closes instead of
  // waiting for the next tick.
  const editing = isEditPath(useHashPath());
  const wasEditing = useRef(editing);
  useEffect(() => {
    if (wasEditing.current && !editing) setVersion((v) => v + 1);
    wasEditing.current = editing;
  }, [editing]);

  useEffect(() => {
    let alive = true;
    (async () => {
      let next: Links = {};
      if (ctx.kind === "agent") {
        const agent = await api.call("agents.get", { slug: ctx.slug }).catch(() => null);
        if (agent) next = { agent, journal: (await api.call("agents.journal", { slug: ctx.slug }).catch(() => null))?.journal ?? "" };
      } else if (ctx.kind === "project") {
        const project = await api.call("projects.get", { slug: ctx.slug }).catch(() => null);
        if (project) next = { project };
      }
      if (alive) setLinks(next);
    })().catch(() => {});
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, version]);

  return (
    <>
      <aside className="ctx" aria-label={t("Context")} hidden={hidden}>
        {/* The place's own view names itself at the head of the pane: the same small row a chat and a thing have. A project's or an agent's overview carries its name; Home is the workspace's, as its button in the sidebar says. */}
          <PaneHead
            icon={VIEW_ICON[current] ?? "info"}
            lead={current === OVERVIEW_KEY ? <PlaceMark /> : undefined}
            before={current !== OVERVIEW_KEY && <PlaceCrumb />}
            title={current !== OVERVIEW_KEY ? (VIEW_LABEL[current] ?? current) : (named?.name ?? t("Home"))}
            after={<span ref={setHeadAfter} className="contents" />}
            // A view's actions go under its name where the pane is narrow (a phone).
            className="flex-wrap gap-y-1"
          >
            <span ref={setHeadEnd} className="flex min-w-0 items-center gap-2" />
            {current === OVERVIEW_KEY && <EditPlace />}
          </PaneHead>
        <div key={current} className={cn("ctx-body", current === FILES_KEY && "ctx-files")} role="region" aria-label={VIEW_LABEL[current] ?? current}>
          <PaneEndSlot.Provider value={headSlots}>
          {current === "overview" && (
            // place-info: a column that reads — the info alone has the whole workpane (shell.css).
            <div className="place-info">
              {compose && (
                // Inset like what follows it: the dashboard's cards, the overview's sections.
                <div className={ctx.kind === "general" ? "px-7" : "px-1.5"}>
                  {ctx.kind === "general" && <RalvHome />}
                  {ctx.kind === "project" && links?.project && <ProjectHome key={key} slug={ctx.slug} title={links.project.title} />}
                  {ctx.kind === "agent" && links?.agent && <AgentHome slug={ctx.slug} />}
                </div>
              )}
              {/* What was used last (recent.tsx), to go on with: right under the composer, before what needs you. */}
              {ctx.kind === "general" && (
                <div className="px-7 pt-6 phone:px-3 phone:pt-3">
                  <RecentlyUsed />
                </div>
              )}
              {ctx.kind === "general" && <DashboardScreen />}
              {(links?.project || links?.agent) && (
                <Overview
                  key={key}
                  of={
                    links.project
                      ? { kind: "project", project: links.project }
                      : { kind: "agent", agent: links.agent!, journal: links.journal ?? "" }
                  }
                />
              )}
            </div>
          )}

          {/* Every project, every agent: asked for by the sidebar's buttons, with the room of the main content (rail.tsx). */}
          {current === PROJECTS_KEY && <ProjectsView />}
          {current === AGENTS_KEY && <AgentsView />}
          {current === WORKFLOWS_KEY && <WorkflowsView />}
          {current === ROUTINES_KEY && <RoutinesView />}
          {current === SKILLS_KEY && <SkillsView />}
          {current === ARTIFACTS_KEY && <ArtifactsView />}
          {current === ACTIVITY_KEY && <ActivityView />}

          {current === "files" && (
            <FileBrowser
              key={filesScope}
              compact
              // It moves between the roots: into a project's files, to another's, back to the workspace's own.
              scope={filesAt.scope ?? filesScope}
              dir={filesAt.dir}
              file={filesAt.file}
              roots={(fileRoots?.scopes ?? []).filter((r) => r.scope !== "workspace")}
              onOpen={(dir, file, _replace, scope) => setFilesAt({ scope, dir, file })}
            />
          )}
          </PaneEndSlot.Provider>
        </div>
      </aside>
    </>
  );
}
