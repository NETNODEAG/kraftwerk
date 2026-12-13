import { ChatAsideHost } from "./chat-aside";
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from "react";
import type { AttentionItem, Notification, NotificationKind, NotificationsView, RunListItem } from "./types";
import { api, useApi, usePageOutdated, type ApiResponse, type ApiResult } from "./api";
import { attentionIcon, attentionLabel, NextButton, openAttention, ownerText, useAttention, useFocusRequest } from "./attention";
import { Button, cn, Dot, Eyebrow, IconButton, ListRow, Popover, Section, Loading } from "./ui";
import { EditModal, editScreenOf } from "./edit-modal";
import { COLUMN_PATH_EVENT, boardOfPath, columnOf, isAppFocusPath, isBoardPath, isColumnsPath, isFocusPath, isPresentationPath, Icon, fmtAgo, navigate, setAttentionCount, setBaseTitle, startWorkspace, useHashPath, workspaceColor, wsPalette, WorkspaceTile, setFeatures, workspaceHref } from "./shared";
import { RunsScreen } from "./runs";
import { WorkflowsScreen } from "./workflows";
import { ArtifactPreview, ArtifactsList } from "./artifacts";
import { COLUMNS_KEY, OVERVIEW_KEY, PlaceLocation, besideOf, chatOfPath, chatShows, isContextView, parsePlace, placeOf, placeViewOf, samePlace } from "./place";
import { aboutOf, link, migratePairs, openOf } from "./about";
import { refKey } from "./refs";
import { ChatThings } from "./chat-things";
import { OpenHere } from "./chat-card";
import { NavButtons, PlaceTitle } from "./place-title";
import { FocusBar } from "./focus-bar";
import { KnowledgeScreen } from "./knowledge";
import { SkillsScreen } from "./skills";
import { AgentsScreen } from "./agents";
import { SettingsScreen } from "./settings";
import { CloudScreen, ModeChip } from "./cloud-mode";
import { TrashScreen } from "./trash";
import { FilesScreen } from "./files";
import { UiGallery } from "./ui-gallery";
import { SignalLab } from "./signal-lab";
import { Pulse } from "./pulse";
import { useTab } from "./tab";
import { WorkspacesScreen } from "./workspaces";
import { GitScreen } from "./git";
import { ReposScreen } from "./repos";
import { VibeablesScreen } from "./vibeables";
import { AppFocus } from "./app-focus";
import { ProjectsScreen } from "./projects";
import { EntitiesScreen } from "./entities";
import { BoardPlace, BoardsScreen } from "./boards";
import { PresentationsScreen } from "./presentations";
import { SearchPalette } from "./search";
import { ConversationsRail } from "./rail";
import { AgentsAdmin } from "./agents/admin";
import { RoutinesAdmin } from "./routines-admin";
import { WorkflowsAdmin } from "./workflows-admin";
import { KnowledgeAdmin } from "./knowledge-admin";
import { BoardsAdmin } from "./boards-admin";
import { AppsAdmin } from "./apps-admin";
import { HarnessesAdmin } from "./harnesses-admin";
import { ProjectsAdmin } from "./projects-admin";
import { SkillsAdmin } from "./skills-admin";
import { inSettingsSection, SettingsNav, TopbarTools } from "./workspace-tabs";
import { ContextPanel } from "./context-panel";

const CHAT_PATH_KEY = COLUMNS_KEY;
/** Width of the context column in px, set by dragging the divider; absent = two thirds. */
const CTX_W_KEY = "kw-ctx-w";
const readCtxW = (): number | null => {
  try {
    const n = Number(localStorage.getItem(CTX_W_KEY));
    return n > 0 ? n : null;
  } catch {
    return null;
  }
};

/**
 * The divider between the conversation and its context: drag to resize,
 * double-click to go back to one third and two thirds. The width is remembered per browser.
 */
function SplitHandle({ onResize }: { onResize: (px: number | null) => void }) {
  const [drag, setDrag] = useState(false);
  return (
    <div
      className={`split-handle${drag ? " dragging" : ""}`}
      role="separator"
      aria-orientation="vertical"
      aria-label="resize chat and context"
      title="drag to resize · double-click for the usual split"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        const shell = e.currentTarget.closest(".shell") as HTMLElement | null;
        if (!shell) return;
        e.preventDefault();
        // The context column ends at the shell's content edge; its width is the distance from the pointer.
        const right = shell.getBoundingClientRect().right - parseFloat(getComputedStyle(shell).paddingRight);
        const move = (ev: PointerEvent) => onResize(Math.round(right - ev.clientX));
        const up = () => {
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", up);
          window.removeEventListener("pointercancel", up);
          document.body.classList.remove("kw-resizing");
          setDrag(false);
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
        window.addEventListener("pointercancel", up);
        document.body.classList.add("kw-resizing");
        setDrag(true);
      }}
      onDoubleClick={() => onResize(null)}
    />
  );
}

const remembered = (key: string, fallback: string): string => {
  try {
    return sessionStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
};
const remember = (key: string, value: string): void => {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    /* the column simply starts over next time */
  }
};

/** Below these widths there is no room for the places, then none for the contents either: they wait in the drawer. */
const NO_RAIL = "(max-width: 1319px)";
const NO_LIST = "(max-width: 1099px)";
/** A phone: one column at a time (shell.css has the same number). */
const PHONE = "(max-width: 800px)";
const NAV_KEY = "kw-nav";

/** Whether a media query matches, live. */
function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const onChange = () => setOn(m.matches);
    onChange();
    m.addEventListener("change", onChange);
    return () => m.removeEventListener("change", onChange);
  }, [query]);
  return on;
}

/**
 * Shell + hash router. Four columns, each with one job: the places (the
 * workspace, the projects, the agents: `rail.tsx`), what the place you are
 * in holds (`ArtifactsList`), the chat, and what is beside the chat — the
 * thing picked from the list, or the place's own overview and files
 * (`ContextPanel`). The place and the chat are the path, the list's filter
 * and the pick its query (`place.tsx`).
 * Routes: #/ (the workspace: its overview and everything in it; #/today is an older name for it), #/runs (redirect to latest
 * run), #/runs/<id>, #/workflows, #/workflows/<slug>[/details | /runs],
 * #/knowledge[/<bundle>[/<concept-path>]], #/skills[/<name>],
 * #/agents[/new | /chats[/new | /<chatId>] | /<slug>[/info | /edit | /chat/<chatId>]],
 * #/repos, #/git, #/settings, #/workspaces.
 * A bare #/agents/<slug> is the agent's composer; the profile
 * lives at /info. Legacy #/team/* and #/chats[/<id>] links still land here.
 * ⌘K opens the agent palette (search.tsx) from anywhere.
 */
export function App() {
  const hash = useHashPath();
  useFocusRequest();
  // "#/runs/<id>?workflow=x": the query rides along the hash path.
  const [path] = hash.split("?");
  const seg = path.split("/").filter(Boolean);
  const [workspaceName, setWorkspaceName] = useState("");
  const [workspaceIcon, setWorkspaceIcon] = useState("");
  const [configuredColor, setConfiguredColor] = useState("");
  const [workspaceNamed, setWorkspaceNamed] = useState(true);
  const [workspaceRootLabel, setWorkspaceRootLabel] = useState("");
  const [workspaceRootAbs, setWorkspaceRootAbs] = useState("");
  const [switcher, setSwitcher] = useState<SwitcherEntry[]>([]);
  // A column route shows the four columns; every other route is a page of the workspace (workflows, knowledge,
  // settings, …) under the top bar. The columns keep their last location meanwhile and come back with the next link into them.
  // A project's decks (#/projects/<slug>/presentations/…) are pages: they need the width. That is focus mode,
  // and the bar above them says so and leads back (focus-bar.tsx); a deck being presented has the screen to itself.
  // A board is a place of the rail (Lukas, 2026-12-10): it shows in this shell with the rail beside it — its columns
  // where the list and the chat are, the task open on it beside them (boards.tsx). What else lives under a board's
  // address (its settings, the form for a new one) is a page.
  const boardUp = boardOfPath(path);
  const isBoardPage = isBoardPath(path);
  const isDeckPage = isPresentationPath(path);
  // An app's page is its focus mode too (#/vibeables/<slug>): the app, its chat and what runs it.
  // A deck being presented has the screen to itself: no bar.
  const presenting = (isDeckPage && (seg[4] === "present" || seg[4] === "presenter")) || (seg[0] === "presentations" && (seg[2] === "present" || seg[2] === "presenter"));
  const focusPage = isFocusPath(path) && !presenting;
  const isColumns = isColumnsPath(path);
  const [colsAt, setColsAt] = useState(() => remembered(CHAT_PATH_KEY, "/"));
  // Editing the thing you talk to (its /info or /edit route) is a modal over the columns.
  const editScreen = isColumns ? editScreenOf(path) : null;
  // Where the columns are: the hash, or where they were while a modal or a page is up.
  const effLoc = isColumns && !editScreen ? hash : colsAt;
  const [effPath] = effLoc.split("?");
  const at = parsePlace(effLoc);
  // The workpane shows what is open and nothing else: the chat alone, the thing alone, or both where they belong
  // together (place.tsx, about.ts). A place with nothing open starts on its composer and its overview. A phone
  // shows one column at a time anyway, so there every column stays reachable from the bar.
  const phone = useMedia(PHONE);
  const beside = besideOf(at);
  const chatIn = phone || chatShows(at);
  const pane = boardUp ? "board" : phone ? undefined : !chatIn ? "thing" : beside === "none" ? "chat" : "both";
  // Things put beside a chat were remembered per browser before the server kept them: handed over once.
  useEffect(() => void migratePairs(), []);
  // A chat reached by a link that names only the chat (the bell, "next", the rail) opens with what it worked on last, once.
  const openChats = useApi("chats.list", at.chatId ? {} : null, { interval: 30_000 });
  const landed = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!at.chatId) return void (landed.current = undefined);
    if (landed.current === at.chatId) return;
    const meta = openChats?.chats.find((c) => c.id === at.chatId);
    if (!meta) return;
    landed.current = at.chatId;
    const about = aboutOf(meta);
    // Appended, not rebuilt: the link's own parameters (?focus=) stay.
    if (about && at.open === undefined) navigate(`${effLoc}${effLoc.includes("?") ? "&" : "?"}open=${encodeURIComponent(about)}`, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at.chatId, openChats]);
  // A chat started from the composer while a thing is open works on that thing: it opens beside it, linked to it.
  const openBeside = (href: string): boolean => {
    const [to] = href.split("?");
    const id = chatOfPath(to);
    const thing = at.open && !isContextView(at.open) ? at.open : undefined;
    if (!id || !thing || at.talking) return false;
    void link(id, thing);
    navigate(samePlace(placeOf(to), at.place) ? at.href({ kind: at.kind, open: thing, path: to }) : `${to}?open=${encodeURIComponent(thing)}`);
    return true;
  };
  // A reference in the conversation (`workflow:deploy`, `presentation:kickoff`) opens its thing beside the chat instead of
  // leaving for the thing's page: a look, like a row of the list (a modified click still follows the link).
  const openRef = (e: React.MouseEvent) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !at.talking) return;
    const key = refKey((e.target as HTMLElement).closest?.("a.md-ref")?.getAttribute("href") ?? "");
    if (!key) return;
    e.preventDefault();
    const meta = openChats?.chats.find((c) => c.id === at.chatId);
    navigate(at.href({ kind: at.kind, open: meta ? openOf(meta, key) : key }));
  };
  // The two lists (places, contents) fold away: the chat and what is beside it take the window. Remembered per browser.
  const [navOpen, setNavOpen] = useState(() => {
    try {
      return localStorage.getItem(NAV_KEY) !== "closed";
    } catch {
      return true;
    }
  });
  // A list is a column while it is unfolded and the window has room for it; otherwise it waits in the drawer, which
  // the title row opens over the columns. shell.css lays the grid out by these two (data-rail, data-list).
  const railIn = !useMedia(NO_RAIL) && navOpen;
  const canFold = !useMedia(NO_LIST);
  const listIn = canFold && navOpen;
  const [drawer, setDrawer] = useState(false);
  const toggleNav = () => {
    setDrawer(false);
    setNavOpen((o) => {
      try {
        localStorage.setItem(NAV_KEY, o ? "closed" : "open");
      } catch {}
      return !o;
    });
  };
  useEffect(() => {
    if (!drawer) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setDrawer(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawer]);
  // Phones show one column at a time.
  const [focus, setFocus] = useState<"side" | "list" | "chat" | "context">("chat");
  const [ctxW, setCtxW] = useState<number | null>(readCtxW);
  const resizeCtx = (px: number | null) => {
    setCtxW(px);
    try {
      if (px === null) localStorage.removeItem(CTX_W_KEY);
      else localStorage.setItem(CTX_W_KEY, String(px));
    } catch {}
  };
  // A pick goes one column on, on a phone: a place shows its list, a chat the conversation, a thing the column beside it.
  const was = useRef(at);
  useEffect(() => {
    const prev = was.current;
    was.current = at;
    setDrawer(false);
    // A board on a phone: its columns, or the task that is open on it.
    if (boardUp) setFocus(boardUp.task ? "context" : "chat");
    else if (prev.chatId !== at.chatId && at.chatId) setFocus("chat");
    else if (prev.view !== at.view) setFocus(at.view ? "context" : at.talking || at.composing ? "chat" : "context");
    else if (prev.open !== at.open && at.open) setFocus("context");
    else setFocus((f) => (f === "side" ? "list" : f));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hash]);
  useEffect(() => {
    if (isColumns && !editScreenOf(path)) {
      setColsAt(hash);
      remember(CHAT_PATH_KEY, hash);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hash]);
  // Today was a second row for the workspace's overview; Home is that now, and old links land there.
  useEffect(() => {
    if (seg[0] === "today") navigate(`/${hash.includes("?") ? hash.slice(hash.indexOf("?")) : ""}`, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hash]);
  // A run's page is #/runs/<id>; the list of runs is the workspace's list filtered to them, where a bare #/runs leads.
  // The boards are in the rail; all of them are the list filtered to them, where a bare #/boards leads.
  useEffect(() => {
    if (seg[0] === "boards" && !seg[1]) window.location.replace("#/?kind=boards");
    if (seg[0] === "runs" && !seg[1]) window.location.replace("#/?kind=runs");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hash]);
  // A redirect of the columns while the hash is not about them (see navigate in shared.tsx).
  useEffect(() => {
    const onPath = (e: Event) => {
      const to = (e as CustomEvent<string>).detail;
      if (columnOf(to) === "chat") {
        setColsAt(to);
        remember(CHAT_PATH_KEY, to);
      } else window.location.replace(`#${to}`);
    };
    window.addEventListener(COLUMN_PATH_EVENT, onPath);
    return () => window.removeEventListener(COLUMN_PATH_EVENT, onPath);
  }, []);
  // Watched (not fetched once): settings saves push at once, and the switcher
  // auto-discovers other running instances via ~/.kraftwerk/instances, so
  // entries come and go (the 30 s interval).
  const meta = useApi("meta.get", {}, { interval: 30_000 });
  useEffect(() => {
    const d = meta;
    if (!d) return;
        setWorkspaceName(d.workspaceName ?? "");
        setWorkspaceIcon(d.workspaceIcon ?? "");
        setConfiguredColor(d.workspaceColor ?? "");
        setWorkspaceNamed(d.workspaceNamed !== false);
        setWorkspaceRootLabel(d.workspaceRootLabel ?? "");
        setWorkspaceRootAbs(d.workspaceRoot ?? "");
        setFeatures({ git: !!d.git, repos: !!d.repos, vibeables: !!d.vibeables, projects: !!d.projects, contacts: !!d.contacts, places: !!d.places, events: !!d.events, boards: !!d.boards, presentations: !!d.presentations });
        setSwitcher(Array.isArray(d.switcher) ? (d.switcher as SwitcherEntry[]) : []);
  }, [meta]);
  // The browser tab carries the workspace's identity, so several open kraftwerks stay apart (kraftwerk.yml: name, icon);
  // what is open in it, and what that is doing, is the tab's own (tab.tsx).
  useEffect(() => {
    setBaseTitle(workspaceName || "Kraftwerk AI");
  }, [workspaceName]);
  useTab(workspaceIcon);

  const chatSeg = effPath.split("/").filter(Boolean);
  // The chat column: the screens the conversation routes already answer. The workspace itself (#/) talks to Ralv.
  let chatScreen: React.ReactNode;
  if (chatSeg.length === 0 || chatSeg[0] === "artifacts" || chatSeg[0] === "today") chatScreen = <AgentsScreen seg={["chats"]} />;
  else if (chatSeg[0] === "chats") chatScreen = <AgentsScreen seg={chatSeg} />;
  else if (chatSeg[0] === "projects") chatScreen = <ProjectsScreen seg={chatSeg.slice(1)} />;
  else chatScreen = <AgentsScreen seg={chatSeg.slice(1)} />;

  let globalScreen: React.ReactNode = null;
  if (boardUp) globalScreen = null;
  else if (isBoardPage) globalScreen = <BoardsScreen seg={seg.slice(3)} project={decodeURIComponent(seg[1])} />;
  else if (isDeckPage) globalScreen = <PresentationsScreen seg={seg.slice(3)} project={decodeURIComponent(seg[1])} />;
  else if (seg[0] === "runs" && seg[1]) globalScreen = <RunsScreen id={decodeURIComponent(seg[1])} />;
  else if (seg[0] === "runs") globalScreen = <Loading />;
  else if (seg[0] === "workflows")
    globalScreen = <WorkflowsScreen slug={seg[1] ? decodeURIComponent(seg[1]) : undefined} tab={seg[2] === "details" || seg[2] === "runs" ? seg[2] : "overview"} />;
  else if (isAppFocusPath(path)) globalScreen = <AppFocus key={seg[1]} slug={decodeURIComponent(seg[1])} />;
  else if (seg[0] === "vibeables") globalScreen = <VibeablesScreen slug={seg[1] ? decodeURIComponent(seg[1]) : undefined} />;
  else if (seg[0] === "knowledge") {
    // Concept ids are paths — everything after the bundle segment.
    globalScreen = (
      <KnowledgeScreen
        bundle={seg[1] ? decodeURIComponent(seg[1]) : undefined}
        conceptId={seg.length > 2 ? seg.slice(2).map(decodeURIComponent).join("/") : undefined}
      />
    );
  }
  else if (seg[0] === "skills") globalScreen = <SkillsScreen name={seg[1] ? decodeURIComponent(seg[1]) : undefined} />;
  else if (seg[0] === "settings") globalScreen =
      seg[1] === "agents" ? <AgentsAdmin />
      : seg[1] === "routines" ? <RoutinesAdmin />
      : seg[1] === "workflows" ? <WorkflowsAdmin />
      : seg[1] === "knowledge" ? <KnowledgeAdmin />
      : seg[1] === "boards" ? <BoardsAdmin />
      : seg[1] === "apps" ? <AppsAdmin />
      : seg[1] === "harnesses" ? <HarnessesAdmin />
      : seg[1] === "projects" ? <ProjectsAdmin />
      : seg[1] === "skills" ? <SkillsAdmin />
      : seg[1] === "cloud" ? <CloudScreen />
      : <SettingsScreen />;
  else if (seg[0] === "trash") globalScreen = <TrashScreen />;
  else if (seg[0] === "ui") globalScreen = <UiGallery />;
  // The signal study (signal.tsx): an experiment, not linked anywhere.
  else if (seg[0] === "signal") globalScreen = <SignalLab />;
  else if (seg[0] === "files")
    globalScreen = (
      <FilesScreen
        scope={seg[1] ? decodeURIComponent(seg[1]) : "workspace"}
        dir={seg.slice(2).map(decodeURIComponent).join("/")}
        file={new URLSearchParams(hash.split("?")[1] ?? "").get("file") ?? undefined}
      />
    );
  else if (seg[0] === "workspaces") globalScreen = <WorkspacesScreen />;
  else if (seg[0] === "git") globalScreen = <GitScreen />;
  else if (seg[0] === "repos") globalScreen = <ReposScreen slug={seg[1] ? decodeURIComponent(seg[1]) : undefined} />;
  else if (seg[0] === "contacts" || seg[0] === "places" || seg[0] === "events") globalScreen = <EntitiesScreen kind={seg[0]} slug={seg[1] ? decodeURIComponent(seg[1]) : undefined} />;
  else if (seg[0] === "boards") globalScreen = seg[1] ? <BoardsScreen seg={seg.slice(1)} /> : <Loading />;
  else if (seg[0] === "presentations") globalScreen = <PresentationsScreen seg={seg.slice(1)} />;

  // Board and deck pages of a project are not overviews: no settings navigation above them.
  const subnav = !!globalScreen && !isFocusPath(path) && inSettingsSection(path) && !(seg[0] === "boards" && seg[2] === "settings");

  // The workspace colour is the accent: derive the primary roles from it and
  // hand them to the stylesheet ([data-ws-accent] in tokens.css). Set only
  // once the project is known, so the default accent shows until then instead
  // of a colour derived from an empty seed.
  useEffect(() => {
    const el = document.documentElement;
    const seed = workspaceRootAbs || workspaceName;
    const pal = seed ? wsPalette(workspaceColor(configuredColor, seed)) : null;
    if (!pal) {
      delete el.dataset.wsAccent;
      return;
    }
    for (const [k, v] of Object.entries(pal)) el.style.setProperty(k, v);
    el.dataset.wsAccent = "";
  }, [configuredColor, workspaceRootAbs, workspaceName]);

  return (
    <>
      <Topbar
        color={workspaceColor(configuredColor, workspaceRootAbs || workspaceName)}
        logo={<Pulse />}
        place={
          <>
          <a
            href="#/"
            className="grid size-8 place-items-center rounded-full text-[15px] leading-none transition-shadow hover:shadow-[0_0_0_4px_color-mix(in_srgb,var(--ws-c,var(--text))_16%,transparent)]"
            title="Home"
          >
            {workspaceName ? (
              <WorkspaceTile size="sm" icon={workspaceIcon} name={workspaceName} color={configuredColor} seed={workspaceRootAbs || workspaceName} />
            ) : (
              <Icon name="home" />
            )}
          </a>
          {workspaceName && (
            <WorkspaceSwitcher
              name={workspaceName}
              icon={workspaceIcon}
              color={configuredColor}
              named={workspaceNamed}
              root={workspaceRootLabel}
              seed={workspaceRootAbs || workspaceName}
              entries={switcher}
            />
          )}
          </>
        }
        tools={
          <>
        <SearchPalette />
        <TopbarTools path={path} />
        <ModeChip />
        <IconButton icon="settings" label="settings" href="/settings" aria-current={seg[0] === "settings" ? "page" : undefined} />
        <NextButton />
        <NotificationBell />
        <PersonMenu />
        <RelaunchNote />
          </>
        }
      />
      {/* The settings section: its navigation under the top bar, and the page below counts both as the bar above it. */}
      {subnav && <SettingsNav path={path} />}
      {focusPage && <FocusBar path={path} columns={colsAt} />}
      {globalScreen && (
        <main className="shell shell-global" style={subnav || focusPage ? ({ "--topbar-h": "108px" } as CSSProperties) : undefined}>
          <ChatAsideHost>{globalScreen}</ChatAsideHost>
        </main>
      )}
      <main
        className="shell cols"
        data-focus={focus}
        data-pane={pane}
        data-rail={railIn ? undefined : "out"}
        data-list={listIn ? undefined : "out"}
        data-drawer={drawer && !railIn ? "open" : undefined}
        hidden={!!globalScreen}
        style={ctxW ? ({ "--ctx-w": `${ctxW}px` } as React.CSSProperties) : undefined}
      >
        <PlaceLocation.Provider value={effLoc}>
          <ConversationsRail chatPath={effPath} board={boardUp} />
          <PlaceTitle workspace={{ name: workspaceName, icon: workspaceIcon }} fold={canFold ? { open: navOpen, toggle: toggleNav } : undefined} drawer={railIn ? undefined : { open: drawer, toggle: () => setDrawer((d) => !d) }} />
          {/* A board is up: its columns take the list's and the chat's room, the open task is beside them. The columns wait under it as they were. */}
          {boardUp && (
            <BoardPlace
              key={`${boardUp.project ?? ""}/${boardUp.board}`}
              {...boardUp}
              lead={<NavButtons fold={canFold ? { open: navOpen, toggle: toggleNav } : undefined} drawer={railIn ? undefined : { open: drawer, toggle: () => setDrawer((d) => !d) }} />}
            />
          )}
          <section className="col-list" aria-label="Contents">
            <ArtifactsList />
          </section>
          {chatIn && (
            <section className="col-chat" aria-label="Conversation" onClickCapture={openRef}>
              {/* What the open chat works on: chips that show a thing beside it (chat-things.tsx). */}
              {at.chatId && <ChatThings key={at.chatId} chatId={at.chatId} />}
              <OpenHere.Provider value={openBeside}>{chatScreen}</OpenHere.Provider>
              <SplitHandle onResize={resizeCtx} />
            </section>
          )}
          {/* Beside the chat, or alone: the thing opened from the list, else the place's own context. The context waits hidden with its state (the attached app, the browser). */}
          {/* A place with nothing open is on its info, and starts there: its composer heads the info (a phone has it in the chat column). */}
          <ContextPanel chatPath={effPath} hidden={beside === "thing" || (beside === "none" && !phone)} compose={!phone && !at.view && placeViewOf(at) === OVERVIEW_KEY} />
          {beside === "thing" && <ArtifactPreview />}
          {drawer && !railIn && <button type="button" className="nav-scrim" aria-label="close the lists" onClick={() => setDrawer(false)} />}
          {editScreen && <EditModal back={effLoc}>{editScreen}</EditModal>}
        </PlaceLocation.Provider>
      </main>
      {/* Phones show one column at a time; this picks which. */}
      {!globalScreen && (
        <nav className="places" aria-label="Sections">
          <button className={focus === "side" ? "active" : ""} onClick={() => setFocus("side")}><Icon name="menu" /> places</button>
          {boardUp ? (
            <>
              <button className={focus !== "side" && focus !== "context" ? "active" : ""} onClick={() => setFocus("chat")}><Icon name="view_kanban" /> board</button>
              {boardUp.task && <button className={focus === "context" ? "active" : ""} onClick={() => setFocus("context")}><Icon name="task_alt" /> task</button>}
            </>
          ) : (
            <>
              <button className={focus === "list" ? "active" : ""} onClick={() => setFocus("list")}><Icon name="list" /> list</button>
              <button className={focus === "chat" ? "active" : ""} onClick={() => setFocus("chat")}><Icon name="forum" /> chat</button>
              <button className={focus === "context" ? "active" : ""} onClick={() => setFocus("context")}><Icon name="account_tree" /> beside</button>
            </>
          )}
        </nav>
      )}
    </>
  );
}

/** One workspace-switcher entry (kraftwerk.yml `switcher:` or auto-discovered). */
export interface SwitcherEntry {
  name: string;
  url: string;
  icon?: string;
  /** kraftwerk.yml `color`; derived from the root/url when absent. */
  color?: string;
  /** false = the name is just the folder name (no `name:` in kraftwerk.yml). */
  named?: boolean;
  /** true = verified running (probe); false = known project, not running; absent = manual entry. */
  live?: boolean;
  /** Absolute project root (known workspaces only) — the key for start/forget. */
  root?: string;
  /** Root with ~ for home, for display. */
  rootLabel?: string;
  /** false when the root folder is gone (start impossible). */
  exists?: boolean;
  /** Its slug, and whether the hub serving this page serves it too (see workspaceHref). */
  slug?: string;
  here?: boolean;
}

/**
 * The bar at the top of every screen: the logo on the left, the place (the workspace's name, or the machine) in the
 * middle, the tools on the right. The workspace's UI and the machine's own screens (machine.tsx) share it.
 */
export function Topbar({ color, logo, place, tools }: { color?: string; logo: ReactNode; place: ReactNode; tools: ReactNode }) {
  return (
    // topbar: the global nav and the search button still style through it (workspace-tabs.tsx, search.tsx).
    <header
      className="topbar sticky top-0 z-10 flex h-[var(--topbar-h)] items-center gap-3.5 bg-bg px-5 min-[801px]:grid min-[801px]:grid-cols-[minmax(max-content,1fr)_auto_minmax(max-content,1fr)] shadow-[inset_0_-1px_0_var(--line)] max-[1520px]:gap-2.5 max-[800px]:gap-1.5 max-[800px]:px-3"
      style={color ? ({ "--ws-c": color } as CSSProperties) : undefined}
    >
      {/* The logo as the workspace's pulse (pulse.tsx) on the left, the workspace's name in the middle of the bar:
          the two sides are columns of equal width wherever the tools on the right fit theirs, so the name is centred
          there, and stands as near the middle as the tools allow where they do not. A phone keeps one row from the left. */}
      <span className="flex flex-none items-center">{logo}</span>
      {/* topbar-place: the tests measure where the workspace's name stands by it. */}
      <span className="topbar-place flex min-w-0 flex-none items-center gap-2.5 max-[800px]:flex-[0_1_auto] max-[800px]:gap-1">{place}</span>
      <span className="hidden flex-[1_1_8px] max-[800px]:block" />
      <span className="flex items-center justify-end gap-3.5 max-[1520px]:gap-2.5 max-[800px]:contents">{tools}</span>
    </header>
  );
}

/** "localhost:2027" → ":2027"; anything else keeps its host. */
function shortHost(url: string): string {
  try {
    const u = new URL(url);
    return u.hostname === "localhost" || u.hostname === "127.0.0.1" ? `:${u.port || (u.protocol === "https:" ? 443 : 80)}` : u.host;
  } catch {
    return url.replace(/^https?:\/\//, "");
  }
}

/** A switcher row's second line. */
const SUB = "truncate text-sm text-fg-2 group-aria-[current=true]/ws:text-on-accent-soft group-aria-[current=true]/ws:opacity-80";
/** One row of the switcher: the tile, name and path, then what is on the right. */
const ROW = "group/ws relative flex min-h-[60px] items-center gap-3.5 px-4 py-2.5 text-fg no-underline transition-colors";

/** Path line under a workspace name, left-truncated so the tail stays readable. */
function RootLine({ label }: { label?: string }) {
  if (!label) return null;
  return (
    // Truncated from the left, so the distinguishing tail of the path stays visible.
    <span className={cn(SUB, "[direction:rtl] text-left")} title={label}>
      <span dir="ltr" className="[unicode-bidi:isolate]">{label}</span>
    </span>
  );
}

/** Name line; a folder-derived name is set lighter so it is obvious `name:` is unset. */
function NameLine({ name, named }: { name: string; named?: boolean }) {
  const unnamed = named === false;
  return (
    <span
      className={cn("truncate text-md tracking-[0.2px]", unnamed && "italic text-fg-2", "group-data-[missing]/ws:line-through group-data-[stopped]/ws:text-fg-2")}
      title={unnamed ? `${name} — folder name; set name: in kraftwerk.yml` : name}
    >
      {name}
    </span>
  );
}

/** Open what `url` resolves to: here, or in a tab of its own opened at once (while the click still allows it) and sent there after. */
export async function openWhenReady(url: Promise<string>, newTab?: boolean): Promise<void> {
  const tab = newTab ? window.open("", "_blank") : null;
  try {
    const to = await url;
    if (!tab) return window.location.assign(to);
    tab.opener = null;
    tab.location.replace(to);
  } catch (err) {
    tab?.close();
    throw err;
  }
}

/**
 * A known project that is not running: no link, a Start button instead.
 * Start asks this instance to spawn `kraftwerk ui` in the project's root
 * (detached) and follows the link once the new inspector answers. The
 * machine's page (machine-home.tsx) lists them too: there `start` is the
 * daemon's (hub.open) and the workspace opens in a tab of its own.
 */
export function StoppedWorkspace({
  entry,
  ambiguous,
  start: starter = startWorkspace,
  newTab,
  role = "menuitem",
  extra,
  selected,
}: {
  entry: SwitcherEntry;
  ambiguous: boolean;
  start?: (root: string) => Promise<string>;
  newTab?: boolean;
  role?: string;
  /** More on the right: what the machine's page says of it. */
  extra?: ReactNode;
  /** The row the arrow keys are on (the machine's page). */
  selected?: boolean;
}) {
  const [state, setState] = useState<"idle" | "starting" | "error">("idle");
  const [error, setError] = useState("");
  const missing = entry.exists === false;

  const start = async () => {
    setState("starting");
    setError("");
    try {
      await openWhenReady(starter(entry.root!), newTab);
      setState("idle");
    } catch (err) {
      setState("error");
      setError((err as Error).message);
    }
  };

  return (
    <span
      className={cn(ROW, "cursor-default", selected && "bg-surface-2")}
      role={role}
      aria-selected={role === "option" ? !!selected : undefined}
      data-start-root={entry.root}
      data-stopped=""
      data-missing={missing ? "" : undefined}
      style={{ "--ws-c": workspaceColor(entry.color, entry.root ?? entry.url) } as CSSProperties}
    >
      <WorkspaceTile className="opacity-60 grayscale-50" icon={entry.icon} name={entry.name} color={entry.color} seed={entry.root ?? entry.url} ambiguous={ambiguous} />
      <span className="flex min-w-0 flex-1 flex-col">
        <NameLine name={entry.name} named={entry.named} />
        {state === "error" ? (
          <span className={cn(SUB, "text-bad")} title={error}>{error}</span>
        ) : missing ? (
          <span className={SUB}>folder missing</span>
        ) : (
          <RootLine label={entry.rootLabel} />
        )}
      </span>
      <span className="ml-auto inline-flex flex-none items-center gap-3">
        {extra}
        <Port entry={entry} />
        <Button
          variant="quiet"
          size="sm"
          icon="play_arrow"
          busy={state === "starting"}
          className="text-accent hover:text-accent"
          disabled={missing}
          title={missing ? "The project folder no longer exists" : "Start the UI for this project"}
          onClick={(e) => {
            e.stopPropagation();
            void start();
          }}
        >
          {state === "starting" ? "starting" : "start"}
        </Button>
      </span>
    </span>
  );
}

/**
 * Where a workspace answers (":2027"), with a green light when it is running.
 * One this daemon serves shows no address: it is reached by its name, and
 * <slug>.localhost means nothing on a phone. Phones show the light only —
 * the name needs the room.
 */
function Port({ entry }: { entry: SwitcherEntry }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-2xs font-medium tracking-[0.5px] text-fg-2">
      {entry.live && <Dot tone="ok" title="running" />}
      {!entry.here && <span className="max-[800px]:hidden">{shortHost(entry.url)}</span>}
    </span>
  );
}

/**
 * A running or linked workspace: a link to its inspector. The machine's page (machine-home.tsx) lists its workspaces
 * with it too: opening in a tab of its own, with a line of its own under the name (what goes on in it), and `extra`
 * beside the link — what is at work there, each a button.
 */
export function LinkedWorkspace({
  entry,
  ambiguous,
  newTab,
  role = "menuitem",
  sub,
  extra,
  selected,
}: {
  entry: SwitcherEntry;
  ambiguous: boolean;
  newTab?: boolean;
  role?: string;
  sub?: ReactNode;
  extra?: ReactNode;
  selected?: boolean;
}) {
  const seed = entry.root ?? entry.url;
  const link = (
    <a
      className={cn(ROW, "hover:bg-surface-2 active:bg-surface-2", extra !== undefined && "min-w-0 flex-1", selected && "bg-surface-2")}
      role={role}
      aria-selected={role === "option" ? !!selected : undefined}
      href={workspaceHref(entry)}
      {...(newTab ? { target: "_blank", rel: "noopener" } : {})}
      style={{ "--ws-c": workspaceColor(entry.color, seed) } as CSSProperties}
    >
      <WorkspaceTile icon={entry.icon} name={entry.name} color={entry.color} seed={seed} ambiguous={ambiguous} />
      <span className="flex min-w-0 flex-1 flex-col">
        <NameLine name={entry.name} named={entry.named} />
        {sub !== undefined ? <span className={SUB}>{sub}</span> : <RootLine label={entry.rootLabel ?? (entry.root ? undefined : entry.url.replace(/^https?:\/\//, ""))} />}
      </span>
      <span className="ml-auto inline-flex flex-none items-center gap-3">
        <Port entry={entry} />
      </span>
    </a>
  );
  if (extra === undefined) return link;
  return (
    <div className="flex items-center gap-1.5 pr-3">
      {link}
      {extra}
    </div>
  );
}

/**
 * The workspace name in the header. Becomes a dropdown when other
 * workspaces are known — running local instances are discovered
 * automatically (~/.kraftwerk/instances), workspaces that ran before are
 * remembered (~/.kraftwerk/workspaces) and can be started from here, and
 * `switcher:` entries in kraftwerk.yml add manual/remote ones. Plain label
 * otherwise. Rows are grouped running / stopped / linked, each carries
 * its workspace colour (rail + tile) and its root path, so which is
 * which is readable without memorising ports.
 */
function WorkspaceSwitcher({
  name,
  icon,
  color,
  named,
  root,
  seed,
  entries,
}: {
  name: string;
  icon: string;
  color: string;
  named: boolean;
  /** Root with ~ for display. */
  root: string;
  /** Absolute root: the colour seed, the same one other instances hash. */
  seed: string;
  entries: SwitcherEntry[];
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest("[data-switcher]")) setOpen(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);

  // An emoji shared by two listed workspaces (this one included) is no
  // identifier — those tiles get the monogram badge.
  const iconCount = new Map<string, number>();
  for (const i of [icon, ...entries.map((e) => e.icon)]) if (i) iconCount.set(i, (iconCount.get(i) ?? 0) + 1);
  const ambiguous = (i?: string) => !!i && (iconCount.get(i) ?? 0) > 1;

  const groups: { key: string; label: string; items: SwitcherEntry[] }[] = [
    { key: "running", label: "running", items: entries.filter((e) => e.live === true) },
    { key: "stopped", label: "stopped", items: entries.filter((e) => e.live === false) },
    { key: "linked", label: "linked", items: entries.filter((e) => e.live === undefined) },
  ].filter((g) => g.items.length > 0);
  const selfSeed = seed || name;

  return (
    <span className="relative inline-flex min-w-0" data-switcher="">
      <button
        type="button"
        // env-switch: the tests open the workspace menu by it.
        className="env-switch inline-flex max-w-[220px] min-w-0 cursor-pointer items-center gap-[5px] rounded-xl border-0 bg-transparent px-2 py-1 font-[inherit] text-[15px] font-bold tracking-[0.02em] whitespace-nowrap text-fg transition-colors hover:bg-surface-2 max-[1520px]:max-w-[250px]"
        title={root ? `${root} — workspace menu` : "Workspace menu"}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="min-w-0 truncate">{name}</span>
        <Icon name="expand_more" className="flex-none opacity-55" />
      </button>
      {open && (
        <div
          className="absolute top-[calc(100%+8px)] left-0 z-20 max-h-[calc(100dvh-120px)] max-w-[min(480px,92vw)] min-w-[360px] max-[800px]:fixed max-[800px]:inset-x-2 max-[800px]:top-[calc(var(--topbar-h)-4px)] max-[800px]:max-w-none max-[800px]:min-w-0 overflow-y-auto overscroll-contain rounded-card border border-line bg-surface py-2 shadow-pop"
          role="menu"
        >
          {entries.length > 0 && <Eyebrow className="block px-4 pt-1 pb-2">workspaces</Eyebrow>}
          <span
            className={cn(ROW, "cursor-default bg-accent-soft text-on-accent-soft")}
            aria-current="true"
            style={{ "--ws-c": workspaceColor(color, selfSeed) } as CSSProperties}
          >
            <WorkspaceTile icon={icon} name={name} color={color} seed={selfSeed} ambiguous={ambiguous(icon)} />
            <span className="flex min-w-0 flex-1 flex-col">
              <NameLine name={name} named={named} />
              {root ? <RootLine label={root} /> : <span className={SUB}>this workspace</span>}
            </span>
            <span className="ml-auto inline-flex flex-none items-center gap-3">
              <Icon name="check" className="text-[24px] text-on-accent-soft" />
            </span>
          </span>
          {groups.map((g) => (
            <div key={g.key} className="mt-2 border-t border-line pt-1" role="group" aria-label={g.label}>
              <Eyebrow className="block px-4 pt-2 pb-1">{g.label}</Eyebrow>
              {g.items.map((e) =>
                e.live === false && e.root ? (
                  <StoppedWorkspace key={e.root} entry={e} ambiguous={ambiguous(e.icon)} />
                ) : (
                  <LinkedWorkspace key={e.root ?? e.url} entry={e} ambiguous={ambiguous(e.icon)} />
                )
              )}
            </div>
          ))}
          {entries.length > 0 && (
            <a
              className="mt-2 flex min-h-12 items-center gap-4 border-t border-line px-4 text-md text-fg no-underline transition-colors hover:bg-surface-2"
              href="#/workspaces"
              role="menuitem"
              onClick={() => setOpen(false)}
            >
              <Icon name="hub" className="text-[22px] text-fg-2" /> manage workspaces
            </a>
          )}
          <WorkspaceMenu onClose={() => setOpen(false)} />
        </div>
      )}
    </span>
  );
}

/**
 * "vX ready — relaunch": shown when a newer install landed on disk while
 * this server keeps running the old code (npm upgrade, dev release). Click
 * restarts the supervised server (POST /api/restart), waits for the new
 * version to answer, then reloads the page.
 */
/** Restart the supervised server and reload once it answers with `target`. */
async function relaunchTo(target: string): Promise<void> {
  await api.request("server.restart").catch(() => {});
  // Wait until the respawned server answers with the on-disk version.
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 500));
    try {
      const d = await api.call("meta.get");
      if (d.version === target) break;
    } catch {}
  }
  location.reload();
}

const NOTE_PILL =
  "mr-2.5 inline-flex flex-none cursor-pointer items-center gap-1 rounded-full border border-accent bg-accent/10 px-3 py-1 font-[inherit] text-xs text-accent hover:bg-accent/18 disabled:cursor-default disabled:opacity-70";

function RelaunchNote() {
  // A finished self-update changes diskVersion; the server pushes it at once.
  const meta = useApi("meta.get", {}, { interval: 30_000 });
  const [restarting, setRestarting] = useState(false);
  const outdated = usePageOutdated();

  const target =
    meta?.restartable && meta.diskVersion && meta.diskVersion !== meta.version
      ? meta.diskVersion
      : null;

  async function relaunch(): Promise<void> {
    if (!target) return;
    setRestarting(true);
    await relaunchTo(target);
  }

  // The server was replaced under this page (updated from another tab, the CLI): the page is the old UI. Reloading gets the new one.
  if (outdated !== null && !restarting) {
    return (
      <button
        type="button"
        data-page-outdated
        className={NOTE_PILL}
        title={`kraftwerk was updated${outdated ? ` to v${outdated}` : ""} while this page was open. Click to reload it.`}
        onClick={() => location.reload()}
      >
        <Icon name="refresh" className="ms-sm" /> updated — reload
      </button>
    );
  }
  if (!target && !restarting) return null;
  return (
    <button
      type="button"
      className={NOTE_PILL}
      disabled={restarting}
      title={`v${target} is installed on disk, the server still runs v${meta?.version}. Click to relaunch with the new version.`}
      onClick={() => void relaunch()}
    >
      {restarting ? "relaunching…" : <><Icon name="restart_alt" className="ms-sm" /> v{target} ready — relaunch</>}
    </button>
  );
}

/**
 * Who is signed in, where the workspace signs people in with their cloud
 * account (kraftwerk.yml `users: cloud`): their handle as an initial, the
 * account and a way to sign out. Nothing where the workspace is local.
 */
function PersonMenu() {
  const me = useApi("me.get", {}, { interval: 60_000 });
  const [busy, setBusy] = useState(false);
  if (!me || me.mode !== "cloud" || !me.signedIn) return null;
  const signOut = async () => {
    setBusy(true);
    const r = await fetch(`${api.baseUrl}/auth/signout`, { method: "POST" }).catch(() => null);
    const to = r?.ok ? ((await r.json()) as { signin?: string }).signin : undefined;
    location.assign(to ?? `${api.baseUrl}/`);
  };
  return (
    <Popover
      align="end"
      trigger={({ toggle }) => (
        <button
          type="button"
          aria-label={`signed in as ${me.handle}`}
          title={`${me.handle} · ${me.email ?? ""}`}
          onClick={toggle}
          className="grid size-7 cursor-pointer place-items-center rounded-full border-0 bg-accent/15 text-xs font-semibold text-accent uppercase hover:bg-accent/25"
        >
          {me.handle.slice(0, 1)}
        </button>
      )}
    >
      {() => (
        <div className="flex min-w-[220px] flex-col gap-1 p-3 text-sm">
          <span className="font-medium">@{me.handle}</span>
          {me.email && <span className="text-xs text-fg-2">{me.email}</span>}
          <span className="text-xs text-fg-2">{me.role} · signed in with kraftwerk cloud</span>
          <Button size="sm" variant="quiet" icon="logout" busy={busy} onClick={() => void signOut()} className="mt-2 self-start">
            sign out
          </Button>
        </div>
      )}
    </Popover>
  );
}

const NOTIF_ICON: Record<NotificationKind, string> = {
  approval: "gavel",
  routine_done: "schedule",
  routine_failed: "schedule",
  run_done: "account_tree",
  run_failed: "account_tree",
  task_woken: "view_kanban",
  task_wake_failed: "view_kanban",
  task_assigned: "assignment_ind",
};

const NOTIF_TOAST_DISMISSED = "kw.notif.toast.dismissed";

/**
 * The bell: attention items (a session waiting for approval, a routine or
 * run that ended). Unread count on the badge and in the tab title; a browser
 * notification for each new item while the tab is open but not looking at
 * that very page. The list itself comes from /api/notifications.
 */
function NotificationBell() {
  const [open, setOpen] = useState(false);
  const data = useApi("notifications.list", {}, { interval: 5000 });
  const [perm, setPerm] = useState<NotificationPermission | "unsupported">(() =>
    typeof Notification === "undefined" ? "unsupported" : Notification.permission
  );
  const [toastDismissed, setToastDismissed] = useState(() => {
    try {
      return localStorage.getItem(NOTIF_TOAST_DISMISSED) === "1";
    } catch {
      return false;
    }
  });
  const seen = useRef<Set<string> | null>(null);
  // Actions (read, clear) answer with the fresh view: show it at once and
  // let the next poll take over again.
  const [fresh, setFresh] = useState<NotificationsView | null>(null);
  const [diagnosing, setDiagnosing] = useState<string | null>(null);
  useEffect(() => setFresh(null), [data]);
  const view = fresh ?? data;
  const items = view?.items ?? [];
  // Needs you: what blocks an agent (live requests) and failures nobody opened yet. The count and the title follow it.
  const needs = useAttention() ?? [];
  const needIds = new Set(needs.map((i) => i.notificationId).filter(Boolean));
  // Updates: everything else the bell keeps — finished runs and routines, failures already seen. Approvals live in "needs you".
  const updates = items.filter((n) => n.kind !== "approval" && !needIds.has(n.id));
  const unreadUpdates = updates.filter((n) => !n.readAt).length;
  const unread = needs.length;

  useEffect(() => setAttentionCount(needs.length), [needs.length]);

  // Browser notifications: the first poll seeds "seen" silently (no toast
  // storm for history); afterwards every new unread item that is not the
  // page currently on screen gets one. Clicking it opens the item.
  useEffect(() => {
    if (!data) return;
    if (!seen.current) {
      seen.current = new Set(items.map((n) => n.id));
      return;
    }
    for (const n of items) {
      if (seen.current.has(n.id)) continue;
      seen.current.add(n.id);
      if (n.readAt || perm !== "granted") continue;
      if (!document.hidden && location.hash === `#${n.href}`) continue;
      try {
        const toast = new Notification(n.title, { body: n.body, tag: n.id });
        toast.onclick = () => {
          window.focus();
          openItem(n);
          toast.close();
        };
      } catch {}
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest("[data-bell]")) setOpen(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);

  async function act(req: Promise<ApiResponse<ApiResult<"notifications.read"> | ApiResult<"notifications.clear">>>): Promise<void> {
    try {
      const r = await req;
      if (!r.ok) return;
      const d = r.data;
      setFresh("items" in d ? d : { items: [], unread: 0 });
    } catch {}
  }
  const markRead = (ids: string[]) => act(api.request("notifications.read", { body: { ids } }));
  const clearAll = () => act(api.request("notifications.clear"));

  function openItem(n: Notification): void {
    setOpen(false);
    if (!n.readAt) void markRead([n.id]);
    navigate(n.href);
  }

  /** Failure items: open a chat that investigates and fixes the cause. */
  async function diagnose(n: Notification): Promise<void> {
    setDiagnosing(n.id);
    try {
      const r = await api.request("notifications.diagnose", { id: n.id });
      if (r.ok) {
        setOpen(false);
        navigate(r.data.href);
      } else if (r.error) alert(r.error);
    } catch {}
    setDiagnosing(null);
  }

  async function enableToasts(): Promise<void> {
    if (typeof Notification === "undefined") return;
    setPerm(await Notification.requestPermission());
  }

  function dismissToastHint(): void {
    setToastDismissed(true);
    try {
      localStorage.setItem(NOTIF_TOAST_DISMISSED, "1");
    } catch {}
  }

  const showToastHint = perm === "default" && !toastDismissed;
  return (
    <span className="relative inline-flex" data-bell="">
      <button
        type="button"
        className={cn(
          "relative grid size-8 cursor-pointer place-items-center rounded-full border-0 bg-transparent transition-colors hover:bg-surface-2 hover:text-fg",
          unread ? "text-fg" : "text-fg-2"
        )}
        title={unread ? `${unread} thing${unread === 1 ? "" : "s"} waiting for you` : unreadUpdates ? `${unreadUpdates} update${unreadUpdates === 1 ? "" : "s"}` : "Notifications"}
        aria-label="Notifications"
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name={unread ? "notifications_active" : "notifications"} />
        {/* What waits is counted on "next"; the bell only marks unread updates. */}
        {unreadUpdates > 0 && <span className="absolute top-1.5 right-1.5 size-[7px] rounded-full bg-accent" />}
      </button>
      {open && (
        <div className="notif-pop absolute right-0 top-[calc(100%+8px)] z-50 flex max-h-[min(80dvh,640px)] w-[min(460px,92vw)] flex-col overflow-hidden rounded-card border border-line bg-surface shadow-pop" role="menu">
          <div className="flex items-center gap-1 border-b border-line px-4 py-2">
            <Eyebrow className="text-fg">notifications</Eyebrow>
            <span className="flex-1" />
            {unreadUpdates > 0 && (
              <Button variant="quiet" size="sm" onClick={() => void markRead(updates.filter((n) => !n.readAt).map((n) => n.id))}>
                mark updates read
              </Button>
            )}
            {items.length > 0 && (
              <Button variant="quiet" size="sm" onClick={() => void clearAll()}>
                clear
              </Button>
            )}
          </div>
          <div className="min-h-0 overflow-y-auto overscroll-contain pb-1.5">
            {showToastHint && (
              <div className="m-2 flex flex-col gap-2 rounded-control bg-surface-2 p-3 text-sm">
                <span>Get a system notification when something needs you, even with this tab in the background.</span>
                <span className="flex gap-2">
                  <Button variant="primary" size="sm" onClick={() => void enableToasts()}>enable</Button>
                  <Button variant="quiet" size="sm" onClick={dismissToastHint}>not now</Button>
                </span>
              </div>
            )}
            {perm === "denied" && (
              <p className="m-0 px-4 pt-2 text-xs text-fg-2">Browser notifications are blocked for this site — allow them in the address bar to get system alerts.</p>
            )}
            <Section title="needs you" count={needs.length || undefined} className="px-1.5 pt-1.5">
              {needs.length === 0 ? (
                <p className="m-0 px-2.5 py-2 text-sm text-fg-2">nothing is waiting for you</p>
              ) : (
                groupByOwner(needs).map(([owner, group]) => (
                  <div key={owner}>
                    <div className="notif-owner px-2.5 pb-0.5 pt-2 text-xs font-semibold text-fg">{owner}</div>
                    {group.map((i) => {
                      const n = i.notificationId ? items.find((x) => x.id === i.notificationId) : undefined;
                      return (
                        <ListRow
                          key={i.id}
                          className="notif-row need"
                          onClick={() => {
                            setOpen(false);
                            openAttention(i);
                          }}
                          leading={<Icon name={attentionIcon(i.kind)} className="ms-sm text-bad" />}
                          title={i.title}
                          sub={`${attentionLabel(i.kind)}${i.chatTitle ? ` · in ${i.chatTitle}` : ""}`}
                          meta={fmtAgo(i.since)}
                          actionsAlways
                          actions={n?.diagnose ? <DiagnoseButton busy={diagnosing === n.id} onClick={() => void diagnose(n)} /> : undefined}
                        />
                      );
                    })}
                  </div>
                ))
              )}
            </Section>
            <Section title="updates" className="px-1.5 pt-1.5">
              {updates.length === 0 ? (
                <p className="m-0 px-2.5 py-2 text-sm text-fg-2">no updates</p>
              ) : (
                updates.slice(0, 50).map((n) => (
                  <ListRow
                    key={n.id}
                    className={cn("notif-row", !n.readAt && "bg-accent/5")}
                    onClick={() => openItem(n)}
                    leading={<Icon name={NOTIF_ICON[n.kind]} className={cn("ms-sm", n.kind.endsWith("failed") ? "text-bad" : n.kind.endsWith("done") ? "text-ok" : "")} />}
                    title={n.title}
                    sub={n.body}
                    meta={fmtAgo(n.at)}
                    actionsAlways
                    actions={n.diagnose ? <DiagnoseButton busy={diagnosing === n.id} onClick={() => void diagnose(n)} /> : undefined}
                  />
                ))
              )}
            </Section>
          </div>
        </div>
      )}
    </span>
  );
}

/** A failure's way out: a chat that finds the cause and proposes the fix. */
function DiagnoseButton({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  return (
    <Button
      variant="secondary"
      size="sm"
      icon="troubleshoot"
      busy={busy}
      title="Open a chat that finds the cause and proposes the fix"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      {busy ? "starting…" : "diagnose"}
    </Button>
  );
}

/** "Needs you" items grouped by whose they are, the group waiting longest first. */
function groupByOwner(xs: AttentionItem[]): Array<[string, AttentionItem[]]> {
  const groups = new Map<string, AttentionItem[]>();
  for (const i of xs) {
    const k = ownerText(i.owner);
    groups.set(k, [...(groups.get(k) ?? []), i]);
  }
  return [...groups.entries()];
}

/** Project facts behind an ⓘ icon: dirs, workflow + run counts. */
/**
 * The workspace menu's own part (under the workspace switcher): the theme
 * and which kraftwerk runs it. The trash sits beside the search. What sat in the top bar as the ⓘ
 * popover; the expert switch and settings sit beside the search.
 */
function WorkspaceMenu({ onClose }: { onClose: () => void }) {
  const [runs, setRuns] = useState<{ outputDir: string; runs: RunListItem[] } | null>(null);
  const [wfs, setWfs] = useState<{ root?: string; workflows: unknown[] } | null>(null);
  const [version, setVersion] = useState("");
  useEffect(() => {
    api
      .call("meta.get")
      .then((d) => setVersion(d.version))
      .catch(() => {});
    api.call("runs.list").then(setRuns).catch(() => {});
    api.call("workflows.list").then(setWfs).catch(() => {});
  }, []);
  return (
    <div className="ws-menu mt-1.5 flex flex-col gap-0.5 border-t border-line px-1.5 pb-1 pt-2">
      <MenuLine label="Theme"><ThemeToggle /></MenuLine>
      {(
        <div className="flex flex-col gap-1 px-2.5 py-1.5 text-xs">
          <div><Eyebrow>Workflows</Eyebrow> {wfs ? `${wfs.workflows.length} discovered` : "…"} <code className="block break-all text-2xs text-fg-2" title={wfs?.root}>{wfs?.root ?? ""}</code></div>
          <div><Eyebrow>Runs</Eyebrow> {runs ? `${runs.runs.length} total` : "…"} <code className="block break-all text-2xs text-fg-2" title={runs?.outputDir}>{runs?.outputDir ?? ""}</code></div>
        </div>
      )}
      <MenuLine label={<span className="font-mono">{version ? `kraftwerk ${version}` : "…"}</span>}>
        <UpdateCheck />
      </MenuLine>
    </div>
  );
}

/** One line of the workspace menu: what it is on the left, its control on the right. */
function MenuLine({ label, children }: { label: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 px-2.5 py-1.5">
      <span className="text-sm text-fg-2">{label}</span>
      {children}
    </div>
  );
}

function semverLt(a: string, b: string): boolean {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) < (pb[i] ?? 0);
  }
  return false;
}

/**
 * "check for updates" asks the server to query the npm registry; a newer
 * version gets an "update now" that runs `npm i -g` through the server
 * (POST /api/update) with its output shown here, then hands over to the
 * relaunch. Where the server refuses (container, global folder not
 * writable) the command is shown to run by hand, as before.
 */
function UpdateCheck() {
  const [state, setState] = useState<"idle" | "busy" | "done" | "err">("idle");
  const [info, setInfo] = useState<{ name: string; current: string; latest: string } | null>(null);
  const [job, setJob] = useState<UpdateJob | null>(null);
  const [refused, setRefused] = useState("");
  const [relaunching, setRelaunching] = useState(false);

  async function check(): Promise<void> {
    setState("busy");
    try {
      const d = await api.call("update.check");
      if (!d.latest) throw new Error();
      setInfo(d);
      setState("done");
    } catch {
      setState("err");
    }
  }

  // Follow a running install until it ends; then tell the relaunch pill.
  const running = job?.state === "running";
  useEffect(() => {
    if (!running) return;
    let alive = true;
    const timer = setInterval(async () => {
      try {
        const d = (await api.call("update.status")) as UpdateJob;
        if (!alive) return;
        setJob(d);
      } catch {}
    }, 1000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [running]);

  async function install(): Promise<void> {
    if (!info) return;
    setRefused("");
    const r = await api.request("update.start", { body: { version: info.latest } });
    if (!r.ok) setRefused(r.error ?? "update refused");
    else setJob(r.data);
  }

  if (job && job.state !== "idle" && info) {
    const last = job.log[job.log.length - 1] ?? "";
    if (job.state === "running")
      return (
        <span className={cn(RESULT, "basis-full flex-wrap")}>
          <Icon name="progress_activity" className="ms-sm" /> installing v{info.latest}…
          {last && <code className="max-w-full truncate text-2xs text-fg-2" title={job.log.join("\n")}>{last}</code>}
        </span>
      );
    if (job.state === "done")
      return (
        <span className={cn(RESULT, NEWER)}>
          v{info.latest} installed —{" "}
          {job.restartable ? (
            <Button size="sm" icon="restart_alt" busy={relaunching} onClick={() => { setRelaunching(true); void relaunchTo(info.latest); }}>
              {relaunching ? "relaunching…" : "relaunch"}
            </Button>
          ) : (
            <>restart <code>kraftwerk ui</code> to use it</>
          )}
        </span>
      );
    return (
      <span className={cn(RESULT, "basis-full flex-wrap text-bad")} title={job.log.join("\n")}>
        <Icon name="error" className="ms-sm" /> install failed{last ? ` — ${last}` : ""} · <code>npm i -g {info.name}@latest</code>
      </span>
    );
  }

  if (state === "done" && info) {
    const newer = semverLt(info.current, info.latest);
    return newer ? (
      <span className={cn(RESULT, NEWER)}>
        v{info.latest} available —{" "}
        {refused ? (
          <>
            <span className="font-normal text-fg-2" title={refused}>{refused}</span> · <code className="text-2xs">npm i -g {info.name}@latest</code>
          </>
        ) : (
          <Button size="sm" icon="download" onClick={() => void install()}>
            update now
          </Button>
        )}
      </span>
    ) : (
      <span className={RESULT}>
        <Icon name="check" className="ms-sm text-ok" /> up to date
      </span>
    );
  }
  return (
    <Button size="sm" icon={state === "busy" || state === "err" ? undefined : "sync"} disabled={state === "busy"} onClick={() => void check()}>
      {state === "busy" ? "checking…" : state === "err" ? "npm unreachable — retry" : "check for updates"}
    </Button>
  );
}

/** How the update check reads: a small line; a newer version takes the whole row in the accent. */
const RESULT = "inline-flex items-center gap-[5px] text-xs text-fg-2";
const NEWER = "basis-full flex-wrap font-medium text-accent";

interface UpdateJob {
  state: "idle" | "running" | "done" | "failed";
  version?: string;
  log: string[];
  exitCode?: number | null;
  restartable?: boolean;
}

function ThemeToggle() {
  return (
    <Button
      size="sm"
      icon="contrast"
      onClick={() => {
        const el = document.documentElement;
        const next = el.dataset.theme === "light" ? "dark" : "light";
        el.dataset.theme = next;
        try {
          localStorage.setItem("kw-theme", next);
        } catch {}
      }}
    >
      day / night
    </Button>
  );
}
