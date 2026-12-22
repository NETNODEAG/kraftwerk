import { useEffect, useMemo, useRef, useState } from "react";
import { api, useApi } from "./api";
import { AsIs, isColumnsPath, isEditPath, navigate, useFeatures, useHashPath } from "./shared";
import { AGENTS_KEY, ACTIVITY_KEY, ARTIFACTS_KEY, FILES_KEY, OVERVIEW_KEY, PROJECTS_KEY, ROUTINES_KEY, SKILLS_KEY, WORKFLOWS_KEY, chatShows, isContextView, parsePlace, placeViewOf, usePlace } from "./place";
import { VIBE_VIEW, closeBeside } from "./about";
import { ActivityView, DashboardScreen } from "./dashboard";
import { StartPanel } from "./start";
import { AgentsView, ProjectsView, RoutinesView, SkillsView, WorkflowsView } from "./rail";
import { ArtifactsView } from "./artifacts-view";
import { FileBrowser } from "./files";
import { Overview } from "./overview";
import { ProjectHome } from "./projects";
import { AgentHome, RalvHome } from "./agents/landing";
import { EditPlace, PlaceCrumb, PlaceMark, usePlaceName } from "./place-crumb";
import { Button, PaneEndSlot, PaneHead, Tabs, cn } from "./ui";
import { VIBE_ATTACH_EVENT, VIBE_SLOT_ID, VibePane, type VibeAttachment } from "./vibeables";
import { BROWSE_EVENT, ContextBrowser } from "./context-browser";
import type { AgentDetail, ProjectDetail } from "./types";
import { t } from "./i18n";

/** The views by name, for the region's label (`current` is a view id). */
const VIEW_LABEL: Record<string, string> = {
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
 * The place's own context: its info (what the project or agent is, and
 * for the workspace the dashboard) and its files — the title row's
 * switch asks for them — and what the chat brought with it: its app and its
 * browser, as tabs once there is one. A place with nothing open is on its
 * info, and that is where work starts: the place's composer heads it
 * (`compose`), so a chat is one sentence away. What a place holds (workflows, knowledge, boards, decks, …) is the
 * list's, not a tab here.
 */
export function ContextPanel({ chatPath, hidden, compose }: {
  chatPath: string;
  /** The place has nothing open: its composer heads the info. */
  compose?: boolean;
  /** Something picked from the list shows in the column instead: this one waits with its state (the attached app, the browser). */
  hidden?: boolean;
}) {
  const ctx = contextOf(chatPath);
  const key = `${ctx.kind}:${"slug" in ctx ? ctx.slug : ""}`;
  const features = useFeatures();
  const [links, setLinks] = useState<Links | null>(null);
  const [version, setVersion] = useState(0);
  const [browserTabs, setBrowserTabs] = useState(0);
  // The end of the pane's head: the view under it puts its count and its actions there (`PaneEnd`).
  const [headAfter, setHeadAfter] = useState<HTMLElement | null>(null);
  const [headEnd, setHeadEnd] = useState<HTMLElement | null>(null);
  const headSlots = useMemo(() => ({ after: headAfter, end: headEnd }), [headAfter, headEnd]);
  // One view at a time. Which one is in the location (`open=<view>`, place.tsx), so the list's links and the chat
  // can ask for one whatever the workpane shows; a place with nothing open is on its overview.
  const at = usePlace();
  const view = isContextView(at.open) ? at.open : undefined;
  const placeView = placeViewOf(at);
  const named = usePlaceName(at.place);
  const pickTab = (id: string) => navigate(at.href({ kind: at.kind, open: id }));
  // Brought to the front by something that happened in the chat (an app attached, a link opened): it shows beside
  // the chat. Reads the location as it is now: the listeners are bound once.
  const frontTab = (id: string) => {
    const hash = window.location.hash.slice(1) || "/";
    if (!isColumnsPath(hash)) return;
    const now = parsePlace(hash);
    if (now.open !== id) navigate(now.href({ kind: now.kind, open: id }));
  };
  // A link opened from the chat brings the browser to the front.
  useEffect(() => {
    const onBrowse = () => frontTab("browser");
    window.addEventListener(BROWSE_EVENT, onBrowse);
    return () => window.removeEventListener(BROWSE_EVENT, onBrowse);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // The app open in the column, as its route path (/vibeables/<slug>).
  const [open, setOpen] = useState<Record<string, string | null>>({});
  useEffect(() => setOpen(attachedRef.current ? { vibeables: `/vibeables/${encodeURIComponent(attachedRef.current.slug)}` } : {}), [key]);
  // A project's pinned app opened by itself (#/projects/<slug>?app=<vibeable>): it has the workpane.
  const hashPath = useHashPath();
  const appParam = ctx.kind === "project" ? new URLSearchParams(hashPath.split("?")[1] ?? "").get("app") : null;
  useEffect(() => {
    if (!appParam) return;
    setOpen((o) => ({ ...o, vibeables: `/vibeables/${encodeURIComponent(appParam)}` }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appParam, key]);
  // Where the files tab is, per conversation.
  const [filesAt, setFilesAt] = useState<{ scope?: string; dir: string; file?: string }>({ dir: "" });
  useEffect(() => setFilesAt({ dir: "" }), [key]);
  // Closing the app's pane leaves the chat alone (or the place as it starts); an attached app stays the chat's.
  const closeApp = () => {
    if (!attachedRef.current) setOpen((o) => ({ ...o, vibeables: null }));
    if (at.chatId) closeBeside(at.chatId);
    navigate(at.href({ kind: at.kind }));
  };
  // The app attached to the current chat (announced by the chat, rendered by it into the slot below).
  const [attached, setAttached] = useState<VibeAttachment | null>(null);
  const attachedRef = useRef<VibeAttachment | null>(null);
  useEffect(() => {
    const onAttach = (e: Event) => {
      const detail = (e as CustomEvent<VibeAttachment | null>).detail;
      attachedRef.current = detail;
      setAttached(detail);
      if (detail) {
        // The app is one of the chat's things from now on: a press away, behind the button in the title row (in-context.tsx).
        setOpen((o) => ({ ...o, vibeables: `/vibeables/${encodeURIComponent(detail.slug)}` }));
      } else setOpen((o) => (o.vibeables?.startsWith("/vibeables/") ? { ...o, vibeables: null } : o));
    };
    window.addEventListener(VIBE_ATTACH_EVENT, onAttach);
    return () => window.removeEventListener(VIBE_ATTACH_EVENT, onAttach);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Files is one explorer, the workspace's with every project's files in it; a project's opens it at the project (Lukas, 2026-12-22).
  const filesScope = ctx.kind === "project" ? `project:${ctx.slug}` : "workspace";
  // The projects' files, as folders of the explorer's first column.
  const fileRoots = useApi("files.scopes", placeView === FILES_KEY ? {} : null, { interval: 30_000 });
  // The app open in the column: the one attached to the chat, or a project's pinned one (?app=).
  const appPath = features.vibeables ? (open.vibeables ?? null) : null;
  // What shows: the place's own overview or files (the list's two links ask for them), or what the chat brought —
  // its app, its browser. The kinds a place holds (workflows, knowledge, boards, …) are rows of the list, not tabs here.
  const current =
    placeView ?? (appParam && appPath ? VIBE_VIEW : view === VIBE_VIEW && appPath ? VIBE_VIEW : view === "browser" ? view : OVERVIEW_KEY);
  // Tabs only between what the chat brought, when it brought both; the place's info and files are the list's links.
  const brought = [
    ...(appPath ? [{ id: VIBE_VIEW, label: t("App") }] : []),
    ...(browserTabs > 0 || view === "browser" ? [{ id: "browser", label: t("Browser"), count: browserTabs }] : []),
  ];
  const tabs = brought.length > 1 ? brought : [];
  const attachedShown = !!attached && current === VIBE_VIEW && appPath === `/vibeables/${encodeURIComponent(attached.slug)}`;
  const appOpen = current === VIBE_VIEW && !!appPath;

  // Links change when an agent or project is edited: reload with the route and every 15s.
  useEffect(() => {
    const timer = setInterval(() => setVersion((v) => v + 1), 15_000);
    return () => clearInterval(timer);
  }, []);
  // The editing happens in a modal over this very conversation, so the route
  // key does not change: reload the moment the modal closes instead of
  // waiting for the next tick.
  const editing = isEditPath(hashPath);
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
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, version]);

  return (
    <>
      <aside className="ctx" aria-label={t("Context")} hidden={hidden}>
        {tabs.length > 0 && <Tabs className="flex-none gap-y-0.5 pt-2" label={t("Beside the chat")} items={tabs} value={current} onChange={pickTab} />}
        {appOpen && appPath && (
          <PaneHead icon="web" before={!chatShows(at) && <PlaceCrumb />} kind={t("App")} title={decodeURIComponent(appPath.split("/").filter(Boolean)[1] ?? "")}>
            {/* More room and everything that runs the app is one step: the app at full width. */}
            <AsIs>
              <Button variant="quiet" size="sm" icon="open_in_full" href={appPath} title={t("Full width: the app takes the room, with its chat and what runs it")}>
                {t("Full width")}
              </Button>
            </AsIs>
            <Button variant="quiet" size="sm" icon="close" onClick={closeApp} aria-label={t("Close the app")} title={attached ? t("Close the pane; the app stays with the chat") : t("Close the app")} />
          </PaneHead>
        )}
        {/* The place's own view names itself at the head of the pane: the same small row a chat and a thing have. A project's or an agent's overview carries its name; Home is the workspace's, as its button in the sidebar says. */}
        {current !== "browser" && !appOpen && (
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
        )}
        {appOpen && appPath && !attachedShown && (
          <div className="ctx-body ctx-embed ctx-embed-vibe">
            <VibePane key={appPath} slug={decodeURIComponent(appPath.split("/").filter(Boolean)[1] ?? "")} />
          </div>
        )}
        {/* The chat renders its attached app in here (a portal); always in the DOM so the portal has a target. */}
        <div id={VIBE_SLOT_ID} className="ctx-body ctx-embed ctx-embed-vibe" hidden={!attachedShown} />
        <div className="ctx-body ctx-embed ctx-browser" hidden={current !== "browser"}>
          <ContextBrowser
            key={key}
            storeKey={key}
            onTabs={setBrowserTabs}
            onClose={() => {
              if (at.chatId) closeBeside(at.chatId);
              navigate(at.href({ kind: at.kind }));
            }}
          />
        </div>
        <div key={current} className={cn("ctx-body", current === FILES_KEY && "ctx-files")} role={tabs.length > 0 ? "tabpanel" : "region"} aria-label={VIEW_LABEL[current] ?? current} hidden={current === "browser" || appOpen}>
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
              {/* What starts work that is already defined (start.tsx): right under the composer, before what happened. */}
              {ctx.kind === "general" && (
                <div className="px-7 pt-6 phone:px-3 phone:pt-3">
                  <StartPanel />
                </div>
              )}
              {ctx.kind === "general" && <DashboardScreen />}
              {links && (
                <Overview
                  key={key}
                  of={
                    links.project
                      ? { kind: "project", project: links.project }
                      : links.agent
                        ? { kind: "agent", agent: links.agent, journal: links.journal ?? "" }
                        : { kind: "workspace", brief: true }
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
