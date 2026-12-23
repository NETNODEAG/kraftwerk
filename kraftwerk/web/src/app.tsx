import { ChatAsideHost } from "./chat-aside";
import { PageHeadSlot } from "./ui";
import { useEffect, useRef, useState } from "react";
import { useApi } from "./api";
import { NextButton, useFocusRequest } from "./attention";
import { EditModal, editScreenOf } from "./edit-modal";
import { broughtChat, COLUMN_PATH_EVENT, bringChat, columnOf, focusOf, isColumnsPath, Icon, PHONE, useMedia, navigate, setBaseTitle, useHashPath, setFeatures } from "./shared";

import { COLUMNS_KEY, OVERVIEW_KEY, PlaceLocation, chatShows, directoryOf, movedTo, paneOf, parsePlace, placeViewOf } from "./place";
import { migratePairs } from "./about";
import { ChatWatch } from "./in-context";
import { ChatHead } from "./chat-head";
import { PlaceTitle, SpaceHead, TitleRow } from "./place-title";
import { chatScreenOf, routeOf } from "./routes";
import { FocusBar } from "./focus-bar";
import { ChatColumn } from "./focus-page";
import { CloudAlert } from "./cloud-mode";
import { useRemember } from "./recent";
import { Pulse } from "./pulse";
import { useTab } from "./tab";
import { SideNav } from "./rail";
import { BoardPlace } from "./boards";
import { SearchPalette } from "./search";
import { BarMenu, GitAlert, PhoneTools, SettingsNav } from "./workspace-tabs";
import { ContextPanel, VIEW_LABEL } from "./context-panel";
import { specOf } from "./artifacts";
import { BarRow, NotificationBell, PersonMenu, RelaunchNote, Topbar } from "./topbar";
import { TerminalButton, TerminalDock } from "./terminal-dock";
import { SpaceMenu, type SwitcherEntry } from "./space-menu";
import { kept, keptInTab } from "./storage";
import { ArtifactPreview } from "./artifact-preview";
import { ArtifactsList } from "./artifacts-list";
import { t } from "./i18n";

const CHAT_PATH_KEY = COLUMNS_KEY;
/** Below this width there is no room for the sidebar: it waits in the drawer. */
const NO_LIST = "(max-width: 1099px)";
const NAV_KEY = "kw-nav";

/** A location of the columns without the thing an older link names in it (`movedTo`): that is not theirs any more. */
const settled = (location: string): string => {
  const at = parsePlace(location);
  return movedTo(at) ? at.href({ kind: at.kind, view: at.view }) : location;
};

/**
 * The shell: it lays out what the address shows, in the shape `routeOf` says (routes.tsx: the columns, a board or a
 * thing in them, a page, the stage), under the top bar (topbar.tsx). One sidebar and the workpane. The sidebar has
 * the workspace's name, the ways around (`SideNav` in rail.tsx) and what there is (`ArtifactsList`), and stays where
 * it is. The workpane shows one thing at a time (Lukas, 2026-12-22): a chat, alone; a place — its overview, its
 * files, one of the lists (`ContextPanel`); a board; or a thing on its own page with its chat beside it
 * (focus-page.tsx). The place and the chat are the path, the list's filter its query (`place.tsx`).
 * Routes: #/ (the workspace: its overview and everything in it; #/today is an older name for it), #/runs (redirect to latest
 * run), #/runs/<id>, #/workflows, #/workflows/<slug>[/details | /runs],
 * #/knowledge[/<bundle>[/<concept-path>]], #/skills[/<name>],
 * #/agents[/new | /chats[/new | /<chatId>] | /<slug>[/info | /edit | /chat/<chatId>]],
 * #/routines/<owner>/<id>, #/repos, #/git, #/settings, #/workspaces.
 * A bare #/agents/<slug> is the agent's composer; the profile
 * lives at /info. Legacy #/team/* and #/chats[/<id>] links still land here.
 * ⌘K opens the agent palette (search.tsx) from anywhere.
 */
export function App() {
  const hash = useHashPath();
  // Asked on every move, so a chat brought along to a thing is let go of when the thing is left.
  broughtChat(hash);
  useFocusRequest();
  // For Home's "Recently used".
  useRemember(hash);
  // "#/runs/<id>?workflow=x": the query rides along the hash path.
  const [path] = hash.split("?");
  const seg = path.split("/").filter(Boolean);
  // Who the workspace is (kraftwerk.yml: name, icon, colour) and what it has. Watched (not fetched once): settings
  // saves push at once, and the switcher auto-discovers other running instances via ~/.kraftwerk/instances, so
  // entries come and go (the 30 s interval).
  const meta = useApi("meta.get", {}, { interval: 30_000 });
  const workspaceName = meta?.workspaceName ?? "";
  // What its colour is derived from where none is configured: the root, the same one other instances hash.
  useEffect(() => {
    const d = meta;
    if (d) setFeatures({ git: !!d.git, repos: !!d.repos, vibeables: !!d.vibeables, projects: !!d.projects, contacts: !!d.contacts, places: !!d.places, events: !!d.events, boards: !!d.boards, presentations: !!d.presentations, whiteboards: !!d.whiteboards });
  }, [meta]);
  // What the address shows and the shape the shell takes for it (routes.tsx): the columns, a board in their shell,
  // a thing in it, or a page under the top bar — one with no sidebar beside it, a deck being presented.
  // The columns keep their last location while a page or a thing is up and come back with the next link into them.
  const { layout, screen, nav: settingsNav, board: boardUp } = routeOf(hash);
  const page = layout === "page" || layout === "stage";
  const thingUp = layout === "focus";
  const isColumns = isColumnsPath(path);
  const [colsAt, setColsAt] = useState(() => settled(keptInTab.get(CHAT_PATH_KEY) || "/"));
  // Editing the thing you talk to (its /info or /edit route) is a modal over the columns.
  const editScreen = isColumns ? editScreenOf(path) : null;
  // Where the columns are: the hash, or where they were while a modal or a page is up.
  const effLoc = settled(isColumns && !editScreen ? hash : colsAt);
  const [effPath] = effLoc.split("?");
  const at = parsePlace(effLoc);
  // A phone shows one column at a time, picked from the bar at the bottom: there the chat's column is always one of them.
  const phone = useMedia(PHONE);
  const chatIn = phone || chatShows(at);
  const directory = directoryOf(at);
  const pane = boardUp ? "board" : thingUp ? "page" : phone ? undefined : paneOf(at);
  // A link of before things had the workpane to themselves (`…/chat/<id>?open=<thing>`): on to the thing, with that chat.
  const moved = isColumns ? movedTo(parsePlace(hash)) : undefined;
  useEffect(() => {
    if (moved) navigate(moved, { replace: true, leave: true });
  }, [moved]);
  // Things put beside a chat were remembered per browser before the server kept them: handed over once.
  useEffect(() => void migratePairs(), []);
  // The sidebar folds away: what is open takes the window. Remembered per browser.
  const [navOpen, setNavOpen] = useState(() => {
    return kept.get(NAV_KEY) !== "closed";
  });
  // The sidebar is a column while it is unfolded and the window has room for it; otherwise it waits in the drawer,
  // which the title row opens over the columns (`side` below; shell.css lays the grid out by it).
  const canFold = !useMedia(NO_LIST);
  const listIn = canFold && navOpen;
  const [chatColumn, setChatColumn] = useState<HTMLElement | null>(null);
  const [pageHead, setPageHead] = useState<HTMLElement | null>(null);
  // Out of the columns it waits in a drawer. Under a page it is away.
  const [drawer, setDrawer] = useState(false);
  const side: "in" | "out" | "open" | "away" = page ? "away" : listIn ? "in" : drawer ? "open" : "out";
  const toggleNav = () => {
    setDrawer(false);
    setNavOpen((o) => {
      kept.set(NAV_KEY, o ? "closed" : "open");
      return !o;
    });
  };
  useEffect(() => {
    if (!drawer) return;
    // Escape closes the drawer and nothing else: a thing under it does not take the key as its way out (focus-bar.tsx).
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      setDrawer(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [drawer]);
  // Phones show one column at a time.
  const [focus, setFocus] = useState<"list" | "chat" | "context">("chat");
  // A pick goes one column on, on a phone: a place shows its list, a chat the conversation, a thing itself.
  const was = useRef(at);
  useEffect(() => {
    const prev = was.current;
    was.current = at;
    setDrawer(false);
    // A board on a phone: its columns, or the task that is open on it.
    if (boardUp) setFocus(boardUp.task ? "context" : "chat");
    else if (thingUp) setFocus("context");
    // Another chat, or back in the one that is open.
    else if (at.chatId) setFocus("chat");
    // A composer asked for, or a place with nothing open.
    else if (prev.view !== at.view) setFocus(at.view ? "context" : at.composing ? "chat" : "context");
    else if (at.composing && !prev.composing) setFocus("chat");
    // An entry of the contacts, the places or the events picked.
    else if (prev.open !== at.open && at.open) setFocus("context");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hash]);
  useEffect(() => {
    if (isColumns && !editScreenOf(path)) {
      setColsAt(settled(hash));
      keptInTab.set(CHAT_PATH_KEY, settled(hash));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hash]);
  // Today was a second row for the workspace's overview; Home is that now, and old links land there.
  useEffect(() => {
    if (seg[0] === "today") navigate(`/${hash.includes("?") ? hash.slice(hash.indexOf("?")) : ""}`, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hash]);
  // A run's page is #/runs/<id>; the list of runs is the workspace's list filtered to them, where a bare #/runs leads.
  // All the boards are the list filtered to them, where a bare #/boards leads.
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
        keptInTab.set(CHAT_PATH_KEY, to);
      } else window.location.replace(`#${to}`);
    };
    window.addEventListener(COLUMN_PATH_EVENT, onPath);
    return () => window.removeEventListener(COLUMN_PATH_EVENT, onPath);
  }, []);
  // The browser tab carries the workspace's identity, so several open kraftwerks stay apart (kraftwerk.yml: name, icon);
  // what is open in it, and what that is doing, is the tab's own (tab.tsx).
  useEffect(() => {
    setBaseTitle(workspaceName || "Kraftwerk AI");
  }, [workspaceName]);
  useTab();

  // The space's name on a page: over the settings' list, in the bar of a page that has none.
  const [barRow, setBarRow] = useState<HTMLElement | null>(null);
  const spaceHead = workspaceName ? <SpaceHead name={workspaceName} /> : null;

  // Where you are: the head of the sidebar while it is a column, else in the bar (a phone: a row under it).
  const placeTitle = (
    <PlaceTitle
      side={side === "in"}
      inline={side === "away"}
      workspace={{ name: workspaceName }}
      fold={canFold ? { open: navOpen, toggle: toggleNav } : undefined}
      drawer={side === "out" || side === "open" ? { open: drawer, toggle: () => setDrawer((d) => !d) } : undefined}
    />
  );
  return (
    <BarRow.Provider value={phone ? null : barRow}>
      <Topbar
        logo={
          <Pulse
            alert={
              <>
                <CloudAlert />
                {phone && <GitAlert />}
              </>
            }
            menu={(close) => (
              <SpaceMenu
                name={workspaceName}
                root={meta?.workspaceRootLabel ?? ""}
                entries={Array.isArray(meta?.switcher) ? (meta.switcher as SwitcherEntry[]) : []}
                hub={meta?.hub}
                cloudUrl={meta?.cloud?.webUrl}
                tools={phone && <PhoneTools path={path} close={close} />}
                close={close}
              />
            )}
          />
        }
        // Where you are is the sidebar's head, and in the bar while there is no such column (place-title.tsx); what is open names itself in its pane.
        row={setBarRow}
        tools={
          <>
        <SearchPalette />
        <NextButton />
        <NotificationBell />
        {!phone && meta?.terminal && <TerminalButton />}
        {/* Expert mode, git, the trash and the settings: one menu. A phone has them under the K (PhoneTools). */}
        {!phone && <BarMenu path={path} />}
        <PersonMenu />
        <RelaunchNote />
          </>
        }
      />
      {/* A page: the space's name, in the bar or over the settings' list. The settings' navigation is beside the pages of that section (below); without the room for it, a row under the bar, and on a phone the end of this one. */}
      {layout === "page" && (
        // space-bar: the tests find the row by it.
        <TitleRow bar className="space-bar gap-3">
          {!(settingsNav && canFold) && spaceHead}
          {settingsNav && phone && <SettingsNav path={path} />}
        </TitleRow>
      )}
      {settingsNav && !phone && !canFold && (
        <div className="settings-strip">
          <SettingsNav path={path} />
        </div>
      )}
      {page && (
        <div className={settingsNav && canFold ? "settings-frame" : "contents"}>
          {settingsNav && canFold && <SettingsNav side path={path} head={spaceHead} />}
          <div className="page-pane">
            {/* The page's own head (`PageHeader`) comes here: over the page, at the top while it scrolls. */}
            {layout === "page" && <div ref={setPageHead} className="page-head-slot" />}
            <main className="shell shell-global">
              <PageHeadSlot.Provider value={layout === "page" ? pageHead : null}>
                <ChatAsideHost>{screen}</ChatAsideHost>
              </PageHeadSlot.Provider>
            </main>
          </div>
        </div>
      )}
      {/* The sidebar as a drawer, over the workpane: a click beside it closes it. */}
      {side === "open" && <button type="button" className="side-scrim" aria-label={t("Close the list")} onClick={() => setDrawer(false)} />}
      <main className="shell cols" data-focus={focus} data-pane={pane} data-side={side} hidden={side === "away"}>
        <PlaceLocation.Provider value={effLoc}>
          {side !== "in" && placeTitle}
          {/* A board is up: its columns take the workpane's room, the open task is beside them. The chat and what is beside it wait under it as they were. */}
          {boardUp && <BoardPlace key={`${boardUp.project ?? ""}/${boardUp.board}`} {...boardUp} from={colsAt} />}
          {/* A thing on its own page: its chat, and beside it the thing under its head. What is in it reads the address, not where the columns are. */}
          {thingUp && (
            <section className="col-page" aria-label={focusOf(path)?.what}>
              {/* The chat's column, filled by the thing's frame (focus-page.tsx): it stands beside the thing and its head, with a head of its own. */}
              <div ref={setChatColumn} className="contents" />
              <div className="page-thing">
                <FocusBar hash={hash} columns={colsAt} />
                <div className="page-body">
                  <PlaceLocation.Provider value={null}>
                    <ChatColumn.Provider value={chatColumn}>
                      <ChatAsideHost>{screen}</ChatAsideHost>
                    </ChatColumn.Provider>
                  </PlaceLocation.Provider>
                </div>
              </div>
            </section>
          )}
          <section className="col-list" aria-label={t("Contents")}>
            {side === "in" && placeTitle}
            <SideNav onDirectory={() => setFocus("context")} />
            <ArtifactsList />
          </section>
          {chatIn && (
            <section className="col-chat" aria-label={t("Conversation")} onClickCapture={(e) => bringChat(e, at.chatId)}>
              {/* What the agent makes or changes in the open chat is marked on the chat's things (in-context.tsx). */}
              {at.chatId && <ChatWatch key={at.chatId} chatId={at.chatId} />}
              {/* The chat's name, at the head of its own pane (chat-head.tsx). */}
              <ChatHead />
              {chatScreenOf(effPath)}
            </section>
          )}
          {/* The place: its overview, its files, one of the lists — or the contacts, the places' map, the events' calendar. A place with nothing open starts on its overview, headed by its composer (a phone has that in the chat's column). */}
          <ContextPanel chatPath={effPath} hidden={!!directory || (chatShows(at) && !phone)} compose={!phone && !at.view && placeViewOf(at) === OVERVIEW_KEY} />
          {directory && <ArtifactPreview />}
          {editScreen && <EditModal back={effLoc}>{editScreen}</EditModal>}
        </PlaceLocation.Provider>
      </main>
      {/* Phones show one column at a time; this picks which. */}
      {!page && (
        <nav className="places" aria-label={t("Sections")}>
          <button className={focus === "list" ? "active" : ""} onClick={() => setFocus("list")}><Icon name="list" /> {t("List")}</button>
          {boardUp ? (
            <>
              <button className={focus === "chat" ? "active" : ""} onClick={() => setFocus("chat")}><Icon name="view_kanban" /> {t("Board")}</button>
              {boardUp.task && <button className={focus === "context" ? "active" : ""} onClick={() => setFocus("context")}><Icon name="task_alt" /> {t("Task")}</button>}
            </>
          ) : thingUp ? (
            <>
              <button className={focus === "chat" ? "active" : ""} onClick={() => setFocus("chat")}><Icon name="forum" /> {t("Chat")}</button>
              <button className={focus === "context" ? "active" : ""} onClick={() => setFocus("context")}><Icon name={specOf((focusOf(path)?.kind ?? "") as Parameters<typeof specOf>[0])?.icon ?? "draft"} /> {focusOf(path)?.what}</button>
            </>
          ) : (
            <>
              <button className={focus === "chat" ? "active" : ""} onClick={() => setFocus("chat")}><Icon name="forum" /> {t("Chat")}</button>
              {/* A chat is alone; a place has its overview, or the view that is up. */}
              {!chatShows(at) && <button className={focus === "context" ? "active" : ""} onClick={() => setFocus("context")}><Icon name="info" /> {directory ? specOf(directory).label : (VIEW_LABEL[placeViewOf(at) ?? OVERVIEW_KEY] ?? t("Overview"))}</button>}
            </>
          )}
        </nav>
      )}
      {/* The shell on this machine, for the browser on this machine (the server says whether that is who asks). */}
      {meta?.terminal && <TerminalDock />}
    </BarRow.Provider>
  );
}
