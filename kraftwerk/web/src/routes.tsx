import { useEffect, type ReactNode } from "react";
import { boardOfPath, isAppFocusPath, isBoardPath, isFocusPath, isPresentationPath, isWhiteboardPath, navigate, type BoardUp } from "./shared";
import { AGENTS_KEY, PROJECTS_KEY, ROUTINES_KEY, SKILLS_KEY, WORKFLOWS_KEY } from "./place";
import { Loading } from "./ui";
import { inSettingsSection } from "./workspace-tabs";
import { RunsScreen } from "./runs";
import { WorkflowsScreen } from "./workflows";
import { KnowledgeScreen } from "./knowledge";
import { SkillsScreen } from "./skills";
import { RoutineScreen } from "./routine-page";
import { AgentsScreen } from "./agents";
import { ProjectsScreen } from "./projects";
import { SettingsScreen } from "./settings";
import { CloudScreen } from "./cloud-mode";
import { TrashScreen } from "./trash";
import { FilesScreen } from "./files";
import { FilePage } from "./file-page";
import { UiGallery } from "./ui-gallery";
import { SignalLab } from "./signal-lab";
import { WorkspacesScreen } from "./workspaces";
import { GitScreen } from "./git";
import { ReposScreen } from "./repos";
import { VibeablesScreen } from "./vibeables";
import { AppFocus } from "./app-focus";
import { EntitiesScreen } from "./entities";

import { PresentationsScreen } from "./presentations";
import { WhiteboardsScreen } from "./whiteboards";
import { KnowledgeAdmin } from "./knowledge-admin";
import { BoardsAdmin } from "./boards-admin";
import { AppsAdmin } from "./apps-admin";
import { HarnessesAdmin } from "./harnesses-admin";
import { BoardsScreen } from "./board-settings";

/**
 * The shape the shell takes for an address (app.tsx lays it out):
 * - `columns`: the sidebar and the workpane — a place, or a chat;
 * - `board`: the columns' shell with a board where the workpane is, the sidebar beside it;
 * - `page`: a page under the top bar with no sidebar beside it (the settings and the overviews, the trash);
 * - `focus`: the columns' shell with a thing where the workpane is: the thing at its own address, its chat beside it (focus-page.tsx);
 * - `stage`: a deck being presented — it has the screen to itself.
 */
export type Layout = "columns" | "board" | "page" | "focus" | "stage";

export interface Route {
  layout: Layout;
  /** What a page, a thing or the stage shows; nothing where the columns are up. */
  screen: ReactNode;
  /** The settings' navigation follows the space's name above the page. */
  nav: boolean;
  /** The board that is up, and the task open on it. */
  board?: BoardUp;
}

const dec = decodeURIComponent;

/** The overviews under the gear (#/settings/<id>): what has no list of its own in the sidebar. Any other address there is the base settings. */
const SETTINGS: Record<string, () => ReactNode> = {
  knowledge: () => <KnowledgeAdmin />,
  boards: () => <BoardsAdmin />,
  apps: () => <AppsAdmin />,
  harnesses: () => <HarnessesAdmin />,
  cloud: () => <CloudScreen />,
};

/** What had an overview here beside its list in the sidebar (Lukas, 2026-12-22: one list): the address leads there. */
const LISTS = new Set([PROJECTS_KEY, AGENTS_KEY, WORKFLOWS_KEY, ROUTINES_KEY, SKILLS_KEY]);

/** An old address: on to the list in the workpane. */
function ToList({ view }: { view: string }) {
  useEffect(() => navigate(`/?view=${view}`, { replace: true, leave: true }), [view]);
  return <Loading />;
}

const entities = (kind: "contacts" | "places" | "events") => (seg: string[]) => <EntitiesScreen kind={kind} slug={seg[1] ? dec(seg[1]) : undefined} />;

/** The pages, by the first part of their address. `seg` is the address in parts as written: each page decodes what it reads. */
const PAGES: Record<string, (seg: string[], at: { path: string; hash: string }) => ReactNode> = {
  // A bare #/runs and a bare #/boards lead on to the list filtered to them (app.tsx): nothing to show meanwhile.
  runs: (seg) => (seg[1] ? <RunsScreen id={dec(seg[1])} /> : <Loading />),
  boards: (seg) => (seg[1] ? <BoardsScreen seg={seg.slice(1)} /> : <Loading />),
  workflows: (seg) => <WorkflowsScreen slug={seg[1] ? dec(seg[1]) : undefined} tab={seg[2] === "details" || seg[2] === "runs" ? seg[2] : "overview"} />,
  // An app's own address is the app; the bare address is the list, "new" the form.
  vibeables: (seg, { path }) => (isAppFocusPath(path) ? <AppFocus key={seg[1]} slug={dec(seg[1])} /> : <VibeablesScreen slug={seg[1] ? dec(seg[1]) : undefined} />),
  // Concept ids are paths — everything after the bundle segment.
  knowledge: (seg) => <KnowledgeScreen bundle={seg[1] ? dec(seg[1]) : undefined} conceptId={seg.length > 2 ? seg.slice(2).map(dec).join("/") : undefined} />,
  skills: (seg) => <SkillsScreen name={seg[1] ? dec(seg[1]) : undefined} />,
  // A routine is named by whose it is and its id; anything shorter is the list.
  routines: (seg) => (seg[2] ? <RoutineScreen owner={dec(seg[1])} id={dec(seg[2])} /> : <ToList view={ROUTINES_KEY} />),
  settings: (seg) => LISTS.has(seg[1] ?? "") ? <ToList view={seg[1]} /> : (Object.hasOwn(SETTINGS, seg[1] ?? "") ? SETTINGS[seg[1]]() : <SettingsScreen />),
  trash: () => <TrashScreen />,
  ui: () => <UiGallery />,
  // The signal study (signal.tsx): an experiment, not linked anywhere.
  signal: () => <SignalLab />,
  files: (seg, { hash }) => (
    <FilesScreen scope={seg[1] ? dec(seg[1]) : "workspace"} dir={seg.slice(2).map(dec).join("/")} file={new URLSearchParams(hash.split("?")[1] ?? "").get("file") ?? undefined} />
  ),
  // One file on its own page, with the chat it was made in beside it; its path is one part of the address.
  file: (seg) => (seg[2] ? <FilePage key={`${seg[1]}/${seg[2]}`} scope={dec(seg[1])} path={dec(seg[2])} /> : <FilesScreen scope="workspace" dir="" />),
  workspaces: () => <WorkspacesScreen />,
  git: () => <GitScreen />,
  repos: (seg) => <ReposScreen slug={seg[1] ? dec(seg[1]) : undefined} />,
  contacts: entities("contacts"),
  places: entities("places"),
  events: entities("events"),
  presentations: (seg) => <PresentationsScreen seg={seg.slice(1)} />,
  whiteboards: (seg) => <WhiteboardsScreen seg={seg.slice(1)} />,
};

/**
 * What the address `hash` (the path with its query) shows, and in which shape of the shell.
 * A column route — a place, a chat — is not a page: the columns show it (`chatScreenOf`), and they keep their last
 * location while a page is up. A board shows in the columns' shell (Lukas, 2026-12-10: one click to its columns);
 * what else lives under a board's address (its settings, the form for a new one) is a page. A project's boards and
 * decks are pages under the project's address.
 */
export function routeOf(hash: string): Route {
  const [path] = hash.split("?");
  const seg = path.split("/").filter(Boolean);
  const board = boardOfPath(path);
  if (board) return { layout: "board", board, screen: null, nav: false };
  const screen = isBoardPath(path) ? (
    <BoardsScreen seg={seg.slice(3)} project={dec(seg[1])} />
  ) : isPresentationPath(path) ? (
    <PresentationsScreen seg={seg.slice(3)} project={dec(seg[1])} />
  ) : isWhiteboardPath(path) ? (
    <WhiteboardsScreen seg={seg.slice(3)} project={dec(seg[1])} />
  ) : Object.hasOwn(PAGES, seg[0] ?? "") ? (
    PAGES[seg[0]](seg, { path, hash })
  ) : null;
  if (!screen) return { layout: "columns", screen: null, nav: false };
  // A deck being presented has the screen to itself: no bar.
  const mode = isPresentationPath(path) ? seg[4] : seg[0] === "presentations" ? seg[2] : undefined;
  if (mode === "present" || mode === "presenter") return { layout: "stage", screen, nav: false };
  if (isFocusPath(path)) return { layout: "focus", screen, nav: false };
  // A board's settings are a page with its own way back, not an overview: no settings navigation above them.
  return { layout: "page", screen, nav: inSettingsSection(path) && !(seg[0] === "boards" && seg[2] === "settings") };
}

/** The chat column: the screens the conversation routes already answer. The workspace itself (#/) talks to Ralv. */
export function chatScreenOf(path: string): ReactNode {
  const seg = path.split("/").filter(Boolean);
  if (seg.length === 0 || seg[0] === "artifacts" || seg[0] === "today" || seg[0] === "chats") return <AgentsScreen seg={seg[0] === "chats" ? seg : ["chats"]} />;
  if (seg[0] === "projects") return <ProjectsScreen seg={seg.slice(1)} />;
  return <AgentsScreen seg={seg.slice(1)} />;
}
