import { createContext, useContext, useEffect, useState, useSyncExternalStore, type CSSProperties } from "react";
// cn straight from its module: ui/ imports this file, the index would be a cycle.
import { cn } from "./ui/cn";
import { api, failure, workspaceInPath } from "./api";
import { kept } from "./storage";
import { t } from "./i18n";

/* ---------- icons ---------- */

/**
 * Material Symbols Rounded (self-hosted variable font, imported in
 * main.tsx). `name` is the symbol's ligature name, e.g. "edit",
 * "play_arrow". `fill` switches to the filled variant (M3 active state).
 */
export function Icon({ name, fill, className }: { name: string; fill?: boolean; className?: string }) {
  return (
    <span
      className={`ms material-symbols-rounded${fill ? " ms-fill" : ""}${name === "progress_activity" ? " ms-spin" : ""}${className ? ` ${className}` : ""}`}
      aria-hidden
    >
      {name}
    </span>
  );
}

/* ---------- hash routing ---------- */

/** Current route path from the hash: "#/runs/x" → "/runs/x". */
export function useHashPath(): string {
  const [path, setPath] = useState(() => window.location.hash.slice(1) || "/");
  useEffect(() => {
    const onChange = () => setPath(window.location.hash.slice(1) || "/");
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return path;
}

/**
 * Browser-tab title, the most specific part first — a tab is cut from the
 * right, and with several open the workspace's name alone tells none apart:
 * "<chat> · <place> — <workspace>". app.tsx owns the base (the workspace),
 * a chat prepends itself while mounted (chat/view.tsx), tab.tsx names the
 * place where no chat is open and sets the mark: what this tab's own thing
 * is doing ("●" at work, "!" waits for you, "✓" through while you were away).
 */
let baseTitle = "Kraftwerk AI";
let pageTitle = "";
let ownTitle = "";
let placeTitle = "";
let tabMark = "";
let attention = 0;
function applyTitle(): void {
  const head = ownTitle || pageTitle || placeTitle;
  const title = `${tabMark ? `${tabMark} ` : ""}${head && head !== baseTitle ? `${head} — ${baseTitle}` : baseTitle}`;
  // Unread bell items lead the title so a background tab shows "(2) …".
  document.title = attention > 0 ? `(${attention}) ${title}` : title;
}
/** The place and the kind its list shows, where no chat names the tab. */
export function setPlaceTitle(title: string): void {
  if (title === placeTitle) return;
  placeTitle = title;
  applyTitle();
}
/** What the tab's own thing is doing, as one character before its name; "" for nothing. */
export function setTabMark(m: string): void {
  if (m === tabMark) return;
  tabMark = m;
  applyTitle();
}
/** Unread attention items (the bell) — shown as a "(n)" prefix in the tab title. */
export function setAttentionCount(n: number): void {
  if (n === attention) return;
  attention = n;
  applyTitle();
}
export function setBaseTitle(title: string): void {
  baseTitle = title;
  applyTitle();
}
/** A place that names the tab itself, whatever chat shows inside it (a board: the chat of its open task is in the drawer). */
export function setOwnTitle(title: string): void {
  if (title === ownTitle) return;
  ownTitle = title;
  applyTitle();
}
export function setPageTitle(title: string): void {
  pageTitle = title;
  applyTitle();
}

/** Routes that are a conversation (the middle column); everything else is the workspace column. */
export const CHAT_ROUTES = new Set(["agents", "team", "chats", "projects"]);
/** A project's board page (#/projects/<slug>/boards/…): a page of its own, not the project's conversation. */
export const isBoardPath = (path: string): boolean => {
  const seg = path.split("?")[0].split("/").filter(Boolean);
  return seg[0] === "projects" && seg[2] === "boards";
};
/** A board that is up, and the task open on it. */
export interface BoardUp {
  project?: string;
  board: string;
  task?: string;
}
/**
 * The board at `path`, if it shows one: the workspace's (#/boards/<board>) or a project's
 * (#/projects/<slug>/boards/<board>), with the task open on it (…/<task>). A board is a place of the rail,
 * shown in the columns' shell with the rail beside it (app.tsx, boards.tsx); its settings, the form for a new
 * one and a project's bare boards address are pages.
 */
export function boardOfPath(path: string): BoardUp | undefined {
  const seg = path.split("?")[0].split("/").filter(Boolean).map((s) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  });
  const inProject = seg[0] === "projects" && seg[2] === "boards";
  if (!inProject && seg[0] !== "boards") return undefined;
  const [board, task, more] = inProject ? seg.slice(3) : seg.slice(1);
  if (!board || board === "new" || task === "settings" || more) return undefined;
  return { ...(inProject ? { project: seg[1] } : {}), board, ...(task ? { task } : {}) };
}
/** A phone: one column at a time (`phone:` in styles.css and shell.css have the same number). */
export const PHONE = "(max-width: 800px)";
/** Whether a media query matches, live. */
export function useMedia(query: string): boolean {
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
/** A project's presentations page (#/projects/<slug>/presentations/…): a page of its own, like its boards. */
export const isPresentationPath = (path: string): boolean => {
  const seg = path.split("?")[0].split("/").filter(Boolean);
  return seg[0] === "projects" && seg[2] === "presentations";
};
/** A project's whiteboards page (#/projects/<slug>/whiteboards/…): a page of its own, like its decks. */
export const isWhiteboardPath = (path: string): boolean => {
  const seg = path.split("?")[0].split("/").filter(Boolean);
  return seg[0] === "projects" && seg[2] === "whiteboards";
};
/** An app's page (#/vibeables/<slug>) is its focus mode: the app, its chat and what runs it (`app-focus.tsx`). */
export const isAppFocusPath = (path: string): boolean => {
  const seg = path.split("?")[0].split("/").filter(Boolean);
  return seg[0] === "vibeables" && !!seg[1] && seg[1] !== "new";
};
/**
 * A thing's page — "focus" in the code, from when it was a mode of its own: one thing — a deck, an app, a
 * workflow — at its own address, in the workpane beside the sidebar, with its chat beside it and everything it
 * takes to work on it. It is the one way a thing shows (Lukas, 2026-12-22: a chat is alone, a thing has its chat).
 */
export const isFocusPath = (path: string): boolean => focusOf(path) !== undefined;

/** What a thing's page shows: the thing's list key (none on a project's boards or decks page with nothing open), what to call it, its name, its project. */
export interface FocusThing {
  key?: string;
  /** The list's kind (`Kind` in artifacts.tsx): the chat panel's fold is remembered by it. */
  kind: string;
  what: string;
  name: string;
  project?: string;
}

const FOCUS_KINDS: Record<string, string> = { routines: t("Routine"), workflows: t("Workflow"), runs: t("Workflow run"), knowledge: t("Knowledge bundle"), skills: t("Skill"), repos: t("Repository"), contacts: t("Contact"), places: t("Place"), events: t("Event"), vibeables: t("App") };

/**
 * The focus page at `path`, if it is one. Every thing's own address is its focus page: a workflow, a run, a
 * knowledge bundle, a skill, a routine (#/routines/<owner>/<id>), a repository, a contact, place or event, an app, a deck or a whiteboard — the
 * workspace's (#/presentations/<name>, #/whiteboards/<name>) and a project's. A kind's bare address (#/repos, #/contacts) and its "new" form are
 * not: they are lists and forms, not a thing. Nor is a board or a task on it: a board is a place (`boardOfPath`),
 * its settings a page with its own way back.
 */
export function focusOf(path: string): FocusThing | undefined {
  const seg = path.split("?")[0].split("/").filter(Boolean).map((s) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  });
  const inProject = seg[0] === "projects" && (seg[2] === "boards" || seg[2] === "presentations" || seg[2] === "whiteboards");
  const project = inProject ? seg[1] : undefined;
  const kind = inProject ? seg[2] : seg[0];
  const [a] = inProject ? seg.slice(3) : seg.slice(1);
  if (kind === "boards") return undefined;
  if (kind === "presentations") {
    if (!a || a === "new") return project ? { kind, what: t("Presentations"), name: "", project } : undefined;
    return { key: `presentations:${project ?? ""}:${a}`, kind, what: t("Slides"), name: a, project };
  }
  if (kind === "whiteboards") {
    if (!a || a === "new") return project ? { kind, what: t("Whiteboards"), name: "", project } : undefined;
    return { key: `whiteboards:${project ?? ""}:${a}`, kind, what: t("Whiteboard"), name: a, project };
  }
  if (!a || a === "new" || !FOCUS_KINDS[kind]) return undefined;
  // A routine is named by whose it is and its id; "new" is the form for one, on the same page.
  if (kind === "routines") return seg[2] ? { key: `routines:${a}:${seg[2]}`, kind, what: FOCUS_KINDS[kind], name: seg[2] } : undefined;
  return { key: `${kind}:${a}`, kind, what: FOCUS_KINDS[kind], name: a };
}
/** The list key of what `hash` has open at its own address: a thing, a board, or the task open on one. */
export function thingOn(hash: string): string | undefined {
  const [path] = hash.split("?");
  const board = boardOfPath(path);
  if (board) return board.task ? `tasks:${board.project ?? ""}:${board.board}:${board.task}` : `boards:${board.project ?? ""}:${board.board}`;
  return focusOf(path)?.key;
}

/** The way back: `thingOn` for a list key. `chat`: the chat the thing is opened from, which comes along (`broughtChat`). */
export function thingHref(key: string, chat?: string): string {
  const [kind, a = "", b = "", c = ""] = key.split(":");
  const enc = encodeURIComponent;
  const at =
    kind === "presentations" || kind === "whiteboards" || kind === "boards" || kind === "tasks"
      ? `${a ? `/projects/${enc(a)}` : ""}/${kind === "tasks" ? "boards" : kind}/${enc(b)}${c ? `/${enc(c)}` : ""}`
      : kind === "routines"
        ? `/routines/${enc(a)}/${enc(b)}`
        : `/${kind}/${enc(a)}`;
  return chat ? `${at}?chat=${enc(chat)}` : at;
}

/**
 * The chat a thing was opened from (`?chat=` in its address): it is beside the thing instead of the thing's own
 * chat, and the way back leads to it. It stays while the thing is up — its tabs and parts are addresses of their
 * own — and is let go of with the next thing.
 */
let brought: { key: string; chat: string } | undefined;
export function broughtChat(hash: string): string | undefined {
  const key = thingOn(hash);
  const chat = new URLSearchParams(hash.split("?")[1] ?? "").get("chat");
  if (key && chat) brought = { key, chat };
  else if (brought && brought.key !== key) brought = undefined;
  return brought?.chat;
}

/** A press on a link in a conversation: a thing it leads to is opened from this chat, and brings it along. For the chat's own element, as it goes down (`onClickCapture`). */
export function bringChat(e: React.MouseEvent, chat: string | undefined): void {
  if (!chat || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const href = (e.target as HTMLElement).closest?.('a[href^="#/"]')?.getAttribute("href")?.slice(1);
  if (!href || !thingOn(href) || /[?&]chat=/.test(href)) return;
  e.preventDefault();
  navigate(`${href}${href.includes("?") ? "&" : "?"}chat=${encodeURIComponent(chat)}`);
}

/**
 * Whether `path` shows the columns (places | contents | chat | context): the workspace itself (#/, and the
 * older #/today and #/artifacts, which lead there) and every conversation route; a project's deck is a page of
 * its own (focus mode), and a board is a place of its own in the same shell (`boardOfPath`).
 */
export const isColumnsPath = (path: string): boolean => {
  const first = path.split("?")[0].split("/").filter(Boolean)[0];
  if (first === undefined || first === "artifacts" || first === "today") return true;
  return CHAT_ROUTES.has(first) && !isBoardPath(path) && !isPresentationPath(path) && !isWhiteboardPath(path);
};
export const columnOf = (path: string): "chat" | "side" => (isColumnsPath(path) ? "chat" : "side");

/** A column's screen resolved where it wants to be without touching the hash (see navigate). */
export const COLUMN_PATH_EVENT = "kw-column-path";

/** A conversation's edit or create route: rendered as a modal over the columns, not in them (edit-modal.tsx). */
export function isEditPath(path: string): boolean {
  const seg = path.split("/").filter(Boolean);
  const slug = seg[1] ? decodeURIComponent(seg[1]) : "";
  if (!slug || slug === "chats") return false;
  if (slug === "new") return ["projects", "agents", "team"].includes(seg[0]) && !seg[2];
  if (seg[0] === "projects") return seg[2] === "info";
  if (seg[0] === "agents" || seg[0] === "team") return seg[2] === "info" || seg[2] === "edit";
  return false;
}

/** `leave`: a page that leads on to the columns (a bare #/workflows to the list in the workpane): the address goes with it. */
export function navigate(to: string, opts?: { replace?: boolean; leave?: boolean }): void {
  // Two columns share one hash. A screen that redirects on landing (a bare
  // #/runs to the latest run, a bare #/agents/chats to the latest chat) may
  // be the column the hash is not about — another column, or the
  // conversation under an edit modal: then the hash stays, and the column
  // alone follows the redirect.
  const at = window.location.hash.slice(1) || "/";
  if (opts?.replace && !opts.leave && (columnOf(to) !== columnOf(at) || (isEditPath(at) && !isEditPath(to) && columnOf(to) === "chat"))) {
    window.dispatchEvent(new CustomEvent(COLUMN_PATH_EVENT, { detail: to }));
    return;
  }
  if (opts?.replace) window.location.replace(`#${to}`);
  else window.location.hash = to;
}

/** What a link to another workspace needs: where it answers, and whether the hub serving this page serves it too. */
export interface WorkspaceLink {
  url: string;
  slug?: string;
  /** Served (or, started, opened) by the hub that serves this page. */
  here?: boolean;
}

/**
 * The address to open another workspace at. One the same hub serves is
 * linked in the form this page was reached by: the path form stays in it,
 * <slug>.localhost keeps this page's port, and a device on the network
 * (which cannot resolve <slug>.localhost) gets /w/<slug>/ on the address it
 * used. Anything else is its own server: its url as it is.
 */
export function workspaceHref(w: WorkspaceLink): string {
  if (!w.here || !w.slug) return w.url;
  const { protocol, hostname, port } = window.location;
  if (workspaceInPath) return `/w/${w.slug}/`;
  if (hostname.endsWith(".localhost")) return `${protocol}//${w.slug}.localhost${port ? `:${port}` : ""}/`;
  if (hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]") return w.url;
  return `/w/${w.slug}/`;
}

/**
 * Ask this instance to spawn `kraftwerk ui` for a stopped workspace and
 * resolve with its URL once the new inspector answers. The target is
 * another origin (no CORS), so our own server does the probing and reports
 * the entry live through /api/meta.
 */
export async function startWorkspace(root: string): Promise<string> {
  const r = await api.request("workspaces.start", { body: { root } });
  if (!r.ok) throw new Error(failure(r));
  const d = r.data;
  if (d.live && d.url) return workspaceHref({ url: d.url, slug: d.slug, here: d.here });
  for (let i = 0; i < 12; i++) {
    await new Promise((res) => setTimeout(res, 1_000));
    try {
      const m = await api.call("meta.get");
      // Manual entries carry no root or live flag; only discovered ones match.
      const hit = (m.switcher as (WorkspaceLink & { root?: string; live?: boolean })[]).find((e) => e.root === root && e.live);
      if (hit) return workspaceHref(hit);
    } catch {}
  }
  throw new Error(t("Started, but the UI did not answer yet — see ~/.kraftwerk/logs"));
}

/**
 * A screen embedded somewhere other than its route (a task in the
 * panel beside its board) hands its links to the host: the handler
 * gets the href and answers true when it took it — the hash then stays and
 * the host re-renders the screen at that path. Links it declines (a run's
 * page, the editor) still go to the hash as usual.
 */
export const LocalNav = createContext<((href: string) => boolean) | null>(null);

export function Link({
  href,
  onClick,
  ...rest
}: { href: string } & Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "href">) {
  const local = useContext(LocalNav);
  return (
    <a
      href={`#${href}`}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented) return;
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; // a new tab still gets the real route
        if (local?.(href)) e.preventDefault();
      }}
      {...rest}
    />
  );
}

/* ---------- expert mode ---------- */

// Expert mode = the full view (tool activity, harness names, paths).
// Off = radically simplified UI for non-technical use. Persisted per
// browser; also mirrored to <html data-expert> so CSS can hide chrome.
const EXPERT_KEY = "kw-expert";
let expertOn = (() => {
  return kept.get(EXPERT_KEY) !== "off";
})();
const expertListeners = new Set<() => void>();
document.documentElement.dataset.expert = expertOn ? "on" : "off";

export function setExpertMode(on: boolean): void {
  expertOn = on;
  document.documentElement.dataset.expert = on ? "on" : "off";
  kept.set(EXPERT_KEY, on ? "on" : "off");
  expertListeners.forEach((fn) => fn());
}

export function useExpertMode(): boolean {
  return useSyncExternalStore(
    (cb) => {
      expertListeners.add(cb);
      return () => expertListeners.delete(cb);
    },
    () => expertOn
  );
}

/* ---------- feature flags ---------- */

// Which optional features kraftwerk.yml turns on (git, repos, vibeables, projects, contacts, places, events, boards).
// app.tsx sets them from /api/meta; screens read them to show or hide
// entry points, so a chat never offers a vibeable in a workspace without them.
export interface Features {
  git: boolean;
  repos: boolean;
  vibeables: boolean;
  projects: boolean;
  contacts: boolean;
  places: boolean;
  events: boolean;
  boards: boolean;
  presentations: boolean;
  whiteboards: boolean;
}
const FEATURE_KEYS = ["git", "repos", "vibeables", "projects", "contacts", "places", "events", "boards", "presentations", "whiteboards"] as const;
let features: Features = { git: false, repos: false, vibeables: false, projects: false, contacts: false, places: false, events: false, boards: false, presentations: false, whiteboards: false };
const featureListeners = new Set<() => void>();

export function setFeatures(next: Features): void {
  if (FEATURE_KEYS.every((k) => next[k] === features[k])) return;
  features = next;
  featureListeners.forEach((fn) => fn());
}

export function useFeatures(): Features {
  return useSyncExternalStore(
    (cb) => {
      featureListeners.add(cb);
      return () => featureListeners.delete(cb);
    },
    () => features
  );
}

/* ---------- workspace identity ---------- */

/** Stable 0–359 hue for a key (a root path or url): the same workspace gets the same colour everywhere. */
export function workspaceHue(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return (h >>> 0) % 360;
}

/** The colour of a workspace's tile: derived from the seed (its root or url), so every list shows the same one. The interface itself has one accent (tokens.css). */
export function workspaceColor(seed: string): string {
  return `hsl(${workspaceHue(seed)} 58% 46%)`;
}

/** "NETNODE Base Camp" → NB, "agent-playground" → AP, "Fireplace" → FI. */
export function monogram(name: string): string {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (words.length === 0) return "?";
  const m = words.length >= 2 ? words[0][0] + words[1][0] : words[0].slice(0, 2);
  return m.toUpperCase();
}

/**
 * The tile of a workspace: its initials on a tinted square in the workspace's own colour (derived from where it is,
 * `workspaceColor`), so several of them tell apart at a glance. It was an emoji and a colour picked in the settings.
 */
export function WorkspaceTile({ name, seed, size = "md", className }: { name: string; seed: string; /** sm: the 32px home link in the top bar; md: the 40px list avatar. */ size?: "sm" | "md"; className?: string }) {
  return (
    <span
      className={cn(
        "grid flex-none place-items-center leading-none font-sans font-semibold tracking-[0.2px] text-[var(--ws-c,var(--text))]",
        "bg-[color-mix(in_srgb,var(--ws-c,var(--text))_18%,var(--surface-2))]",
        size === "sm" ? "size-8 rounded-[9px] text-xs" : "size-10 rounded-[11px] text-sm",
        className
      )}
      style={{ "--ws-c": workspaceColor(seed) } as CSSProperties}
      aria-hidden
    >
      {monogram(name)}
    </span>
  );
}

/** Every project's own chat, shown as its first agent: what Ralv is to the workspace, the assistant is to one project. */
export const PROJECT_ASSISTANT = { emoji: "🧭", name: t("Assistant") };


/* ---------- formatting ---------- */

export function fmtDuration(ms?: number): string {
  if (ms == null) return "—";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return `${m}m${String(s % 60).padStart(2, "0")}s`;
}

export function fmtCost(usd?: number): string {
  if (usd == null) return "—";
  return `$${usd.toFixed(2)}`;
}

export function fmtTokens(n?: number): string {
  if (!n) return "0";
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

export function fmtSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} K`;
  return `${(n / 1024 / 1024).toFixed(1)} M`;
}

export function fmtWhen(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  const hm = d.toTimeString().slice(0, 5);
  return sameDay ? hm : `${d.toISOString().slice(5, 10)} ${hm}`;
}

/** Relative recency ("just now", "5m ago", "3d ago"); older than a week falls back to the date. */
export function fmtAgo(iso?: string): string {
  if (!iso) return "—";
  const ms = Date.now() - Date.parse(iso);
  if (ms < 60e3) return t("just now");
  const m = Math.floor(ms / 60e3);
  if (m < 60) return t("{m}m ago", { m });
  const h = Math.floor(m / 60);
  if (h < 24) return t("{h}h ago", { h });
  const d = Math.floor(h / 24);
  if (d < 7) return t("{d}d ago", { d });
  return new Date(iso).toISOString().slice(5, 10);
}

/** Live elapsed time for a running phase/run. */
export function Elapsed({ since }: { since?: string }) {
  const [, force] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => force((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  if (!since) return null;
  return <span className="tabular-nums">{fmtDuration(Date.now() - Date.parse(since))}</span>;
}

/** Reasoning effort a project or an agent can pin; "" is the harness default. */
export const EFFORTS = ["", "low", "medium", "high", "xhigh", "max"];
