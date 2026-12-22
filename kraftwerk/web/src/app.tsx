import { ChatAsideHost } from "./chat-aside";
import { PageHeadSlot } from "./ui";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { useApi } from "./api";
import { NextButton, useFocusRequest } from "./attention";
import { EditModal, editScreenOf } from "./edit-modal";
import { COLUMN_PATH_EVENT, columnOf, isColumnsPath, Icon, PHONE, useMedia, navigate, thingAt, workpane, setBaseTitle, useHashPath, setFeatures } from "./shared";

import { COLUMNS_KEY, OVERVIEW_KEY, PlaceLocation, besideOf, chatOfPath, chatShows, isContextView, paneOf, parsePlace, placeHome, placeOf, placeViewOf, samePlace } from "./place";
import { aboutOf, link, migratePairs, openOf, reopen } from "./about";
import { refKey } from "./refs";
import { ChatWatch } from "./in-context";
import { ChatHead } from "./chat-head";
import { OpenHere } from "./chat-card";
import { NavButtons, PlaceTitle, SpaceHead, TitleRow } from "./place-title";
import { chatScreenOf, routeOf } from "./routes";
import { FocusBar } from "./focus-bar";
import { ModeChip } from "./cloud-mode";
import { useRemember } from "./recent";
import { Pulse } from "./pulse";
import { useTab } from "./tab";
import { SideNav } from "./rail";
import { BoardPlace } from "./boards";
import { SearchPalette } from "./search";
import { BarMenu, GitAlert, PhoneTools, SettingsNav } from "./workspace-tabs";
import { ContextPanel } from "./context-panel";
import { BarRow, NotificationBell, PersonMenu, RelaunchNote, Topbar } from "./topbar";
import { SpaceMenu, type SwitcherEntry } from "./space-menu";
import { kept, keptInTab } from "./storage";
import { ArtifactPreview } from "./artifact-preview";
import { ArtifactsList } from "./artifacts-list";
import { t } from "./i18n";

const CHAT_PATH_KEY = COLUMNS_KEY;
/** Width of the context column in px, set by dragging the divider; absent = two thirds. */
const CTX_W_KEY = "kw-ctx-w";
const readCtxW = (): number | null => {
  const n = Number(kept.get(CTX_W_KEY));
  return n > 0 ? n : null;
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
      aria-label={t("Resize chat and context")}
      title={t("Drag to resize · double-click for the usual split")}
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

/** Below this width there is no room for the sidebar: it waits in the drawer. */
const NO_LIST = "(max-width: 1099px)";
const NAV_KEY = "kw-nav";

/**
 * The shell: it lays out what the address shows, in the shape `routeOf` says (routes.tsx: the columns, a board in
 * them, a page, a thing at full width, the stage), under the top bar (topbar.tsx). One sidebar and the workpane: the sidebar is the
 * place you are in — its name heads it, and three buttons under it lead
 * to another (Home, Projects, Agents: `SideNav` in rail.tsx; the projects
 * and the agents open in the workpane) — and what
 * it holds (`ArtifactsList`); the workpane is the chat and what is beside
 * it — the thing picked from the list, or the place's own overview and
 * files (`ContextPanel`). The place and the chat are the path, the list's
 * filter and the pick its query (`place.tsx`).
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
  const seed = meta?.workspaceRoot || workspaceName;
  useEffect(() => {
    const d = meta;
    if (d) setFeatures({ git: !!d.git, repos: !!d.repos, vibeables: !!d.vibeables, projects: !!d.projects, contacts: !!d.contacts, places: !!d.places, events: !!d.events, boards: !!d.boards, presentations: !!d.presentations, whiteboards: !!d.whiteboards });
  }, [meta]);
  // What the address shows and the shape the shell takes for it (routes.tsx): the columns, a board in their shell,
  // or a page under the top bar — one with no sidebar beside it, a thing at full width, a deck being presented.
  // The columns keep their last location while a page is up and come back with the next link into them.
  const { layout, screen, nav: settingsNav, board: boardUp } = routeOf(hash);
  const page = layout === "page" || layout === "focus" || layout === "stage";
  const isColumns = isColumnsPath(path);
  const [colsAt, setColsAt] = useState(() => keptInTab.get(CHAT_PATH_KEY) || "/");
  // Editing the thing you talk to (its /info or /edit route) is a modal over the columns.
  const editScreen = isColumns ? editScreenOf(path) : null;
  // Where the columns are: the hash, or where they were while a modal or a page is up.
  const effLoc = isColumns && !editScreen ? hash : colsAt;
  const [effPath] = effLoc.split("?");
  const at = parsePlace(effLoc);
  // The workpane shows what is open and nothing else: the chat, and a thing in a panel beside it once one is
  // opened — from the list, a link in the conversation, or the chat's things behind the button in the title row
  // (in-context.tsx). A place with nothing open starts on its composer and its overview. A phone shows one column
  // at a time anyway, so there every column stays reachable from the bar.
  const phone = useMedia(PHONE);
  const beside = besideOf(at);
  const chatIn = phone || chatShows(at);
  const pane = boardUp ? "board" : phone ? undefined : paneOf(at);
  // Things put beside a chat were remembered per browser before the server kept them: handed over once.
  useEffect(() => void migratePairs(), []);
  // A chat reached by a link that names only the chat (the bell, "next", the rail) opens alone — or, where a panel
  // was left open beside it in this browser, with what it worked on last, once (`aboutOf`).
  const openChats = useApi("chats.list", at.chatId ? {} : null, { interval: 30_000 });
  const landed = useRef<string | undefined>(undefined);
  const brought = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!at.chatId) return void (landed.current = undefined);
    if (landed.current === at.chatId) return;
    const meta = openChats?.chats.find((c) => c.id === at.chatId);
    if (!meta) return;
    landed.current = at.chatId;
    const about = aboutOf(meta);
    // Appended, not rebuilt: the link's own parameters (?focus=) stay.
    if (about && at.open === undefined) brought.current = about;
    if (about && at.open === undefined) navigate(`${effLoc}${effLoc.includes("?") ? "&" : "?"}open=${encodeURIComponent(about)}`, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at.chatId, openChats]);
  // A panel opened beside a chat stays with it: the chat comes back with it until the panel is closed (`closeBeside`, about.ts).
  useEffect(() => {
    if (at.chatId && at.open && !at.view) reopen(at.chatId);
  }, [at.chatId, at.open, at.view]);
  // A chat started from the composer while a thing is open works on that thing: it opens with it beside it, linked to it.
  const openBeside = (href: string): boolean => {
    const [to] = href.split("?");
    const id = chatOfPath(to);
    const thing = at.open && !isContextView(at.open) ? at.open : undefined;
    if (!id || !thing || at.talking) return false;
    void link(id, thing);
    navigate(samePlace(placeOf(to), at.place) ? at.href({ kind: at.kind, open: thing, path: to }) : `${to}?open=${encodeURIComponent(thing)}`);
    return true;
  };
  // One way to open a thing: its own address, reached from the columns — a link in the top bar's panels, the
  // overview, the list, a search — opens it in the workpane, beside the chat that is open, as a row of the list
  // does; "full width" on it there leads on to the address itself. Not while a page is up: from a thing at full
  // width the next one has the full width too, and a settings page leads to the thing it lists. `Link` and
  // `navigate` ask here (`workpane` in shared.tsx).
  const inPane = (to: string): string | undefined => {
    const key = isColumns ? thingAt(to) : undefined;
    if (!key) return undefined;
    const meta = openChats?.chats.find((c) => c.id === at.chatId);
    return at.talking ? at.href({ kind: at.kind, open: meta ? openOf(meta, key) : key }) : at.href({ kind: at.kind, open: key, path: placeHome(at.place) });
  };
  workpane.take = inPane;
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
  // The sidebar folds away: the chat and what is beside it take the window. Remembered per browser.
  const [navOpen, setNavOpen] = useState(() => {
    return kept.get(NAV_KEY) !== "closed";
  });
  // The sidebar is a column while it is unfolded and the window has room for it; otherwise it waits in the drawer,
  // which the title row opens over the columns (`side` below; shell.css lays the grid out by it).
  const canFold = !useMedia(NO_LIST);
  const listIn = canFold && navOpen;
  const [pageHead, setPageHead] = useState<HTMLElement | null>(null);
  // Out of the columns it waits in a drawer. So it does under a thing at full width (its own address), which has the
  // window: that is what the width is — its bar opens the sidebar over it, with its row marked. Under any other page
  // it is away.
  const [drawer, setDrawer] = useState(false);
  const side: "in" | "out" | "open" | "away" | "over" = page ? (layout === "focus" && drawer ? "over" : "away") : listIn ? "in" : drawer ? "open" : "out";
  const drawerButton = { open: drawer, toggle: () => setDrawer((d) => !d) };
  const toggleNav = () => {
    setDrawer(false);
    setNavOpen((o) => {
      kept.set(NAV_KEY, o ? "closed" : "open");
      return !o;
    });
  };
  useEffect(() => {
    if (!drawer) return;
    // Escape closes the drawer and nothing else: a page under it does not take the key as its way out (focus-bar.tsx).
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
  const [ctxW, setCtxW] = useState<number | null>(readCtxW);
  const resizeCtx = (px: number | null) => {
    setCtxW(px);
    kept.set(CTX_W_KEY, px === null ? null : String(px));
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
    // A composer asked for from a thing ("Chat" on it): the conversation it starts.
    else if (at.composing && !prev.composing) setFocus("chat");
    // A thing picked: the column beside the chat — not what the chat brought along as it opened.
    else if (prev.open !== at.open && at.open) {
      if (brought.current !== at.open) setFocus("context");
      brought.current = undefined;
    }
    // The panel closed: the conversation.
    else if (prev.open && !at.open && (at.talking || at.composing)) setFocus("chat");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hash]);
  useEffect(() => {
    if (isColumns && !editScreenOf(path)) {
      setColsAt(hash);
      keptInTab.set(CHAT_PATH_KEY, hash);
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
      inline={side === "away" || side === "over"}
      workspace={{ name: workspaceName }}
      fold={canFold && side !== "over" ? { open: navOpen, toggle: toggleNav } : undefined}
      drawer={side === "out" || side === "open" ? drawerButton : undefined}
    />
  );
  return (
    <BarRow.Provider value={phone ? null : barRow}>
      <Topbar
        logo={
          <Pulse
            alert={phone && <GitAlert />}
            menu={(close) => (
              <>
                {phone && <PhoneTools path={path} close={close} />}
                {workspaceName && <SpaceMenu name={workspaceName} named={meta?.workspaceNamed !== false} root={meta?.workspaceRootLabel ?? ""} seed={seed} entries={Array.isArray(meta?.switcher) ? (meta.switcher as SwitcherEntry[]) : []} close={close} />}
              </>
            )}
          />
        }
        // Where you are is the sidebar's head, and in the bar while there is no such column (place-title.tsx); what is open names itself in its pane.
        row={setBarRow}
        tools={
          <>
        <SearchPalette />
        <ModeChip />
        <NextButton />
        <NotificationBell />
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
      {layout === "focus" && <FocusBar path={path} columns={colsAt} nav={<><NavButtons drawer={drawerButton} />{spaceHead}</>} />}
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
      {/* The sidebar as a drawer, over the columns or over a thing at full width: a click beside it closes it. */}
      {(side === "open" || side === "over") && <button type="button" className="side-scrim" aria-label={t("Close the list")} onClick={() => setDrawer(false)} />}
      <main className="shell cols" data-focus={focus} data-pane={pane} data-side={side} hidden={side === "away"} style={ctxW ? ({ "--ctx-w": `${ctxW}px` } as CSSProperties) : undefined}>
        <PlaceLocation.Provider value={effLoc}>
          {side !== "in" && placeTitle}
          {/* A board is up: its columns take the workpane's room, the open task is beside them. The chat and what is beside it wait under it as they were. */}
          {boardUp && <BoardPlace key={`${boardUp.project ?? ""}/${boardUp.board}`} {...boardUp} />}
          <section className="col-list" aria-label={t("Contents")}>
            {side === "in" && placeTitle}
            <SideNav />
            <ArtifactsList />
          </section>
          {chatIn && (
            <section className="col-chat" aria-label={t("Conversation")} onClickCapture={openRef}>
              {/* What the agent makes or changes in the open chat is marked on the chat's things, or shows in the panel that is open (in-context.tsx). */}
              {at.chatId && <ChatWatch key={at.chatId} chatId={at.chatId} />}
              {/* The chat's name, at the head of its own pane (chat-head.tsx). */}
              <ChatHead />
              <OpenHere.Provider value={openBeside}>{chatScreenOf(effPath)}</OpenHere.Provider>
              <SplitHandle onResize={resizeCtx} />
            </section>
          )}
          {/* Beside the chat, or alone: the thing opened from the list, else the place's own context. The context waits hidden with its state (the attached app, the browser). */}
          {/* A place with nothing open is on its info, and starts there: its composer heads the info (a phone has it in the chat column). */}
          <ContextPanel chatPath={effPath} hidden={beside === "thing" || (beside === "none" && !phone)} compose={!phone && !at.view && placeViewOf(at) === OVERVIEW_KEY} />
          {beside === "thing" && <ArtifactPreview />}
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
          ) : (
            <>
              <button className={focus === "chat" ? "active" : ""} onClick={() => setFocus("chat")}><Icon name="forum" /> {t("Chat")}</button>
              <button className={focus === "context" ? "active" : ""} onClick={() => setFocus("context")}><Icon name="account_tree" /> {t("Beside")}</button>
            </>
          )}
        </nav>
      )}
    </BarRow.Provider>
  );
}
