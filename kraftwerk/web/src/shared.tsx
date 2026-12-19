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
 * A thing at full width — "focus" in the code, from when it was a mode of its own: one thing — a deck, an app, a
 * workflow — at its own address, with the workpane's room and everything it takes to work on it (the full editor,
 * its chat, what runs it). It is the workpane's thing one step wider, and the one way to more room: "full width"
 * on a thing in the workpane leads here, the same button in the bar above leads back (`focus-bar.tsx`).
 */
export const isFocusPath = (path: string): boolean => focusOf(path) !== undefined;

/** What a focus page shows: the thing's list key (`?open=` in place.tsx — none on a project's boards or decks page with nothing open), what to call it, its name, its project. */
export interface FocusThing {
  key?: string;
  /** The list's kind (`Kind` in artifacts.tsx): the chat panel's fold is remembered by it. */
  kind: string;
  what: string;
  name: string;
  project?: string;
}

const FOCUS_KINDS: Record<string, string> = { workflows: t("Workflow"), runs: t("Workflow run"), knowledge: t("Knowledge bundle"), skills: t("Skill"), repos: t("Repository"), contacts: t("Contact"), places: t("Place"), events: t("Event"), vibeables: t("App") };

/**
 * The focus page at `path`, if it is one. Every thing's own address is its focus page: a workflow, a run, a
 * knowledge bundle, a skill, a repository, a contact, place or event, an app, a deck or a whiteboard — the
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
  return { key: `${kind}:${a}`, kind, what: FOCUS_KINDS[kind], name: a };
}
/**
 * The list key of the thing whose own address `path` is — the address itself, not a part of the thing (a workflow's
 * runs, a bundle's page, a deck being edited) —, if it is one. From the columns such an address opens the thing in
 * the workpane (`workpane` below); a part of a thing has only the thing's full width to show in.
 */
export function thingAt(path: string): string | undefined {
  const [p] = path.split("?");
  const thing = focusOf(p);
  if (!thing?.key) return undefined;
  return p.split("/").filter(Boolean).length === (thing.project ? 4 : 2) ? thing.key : undefined;
}

/**
 * Where a thing's own address leads while the columns are up: into the workpane, beside the chat that is open —
 * the shell says where (app.tsx), for a link (`Link`) and for `navigate` alike. Nothing while a page is up:
 * from a thing at full width the next thing has the full width too.
 */
export const workpane: { take?: (to: string) => string | undefined } = {};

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

export function navigate(to: string, opts?: { replace?: boolean }): void {
  // A thing opens in the workpane (see `workpane`); a redirect is not somebody opening a thing.
  if (!opts?.replace) to = workpane.take?.(to) ?? to;
  // Two columns share one hash. A screen that redirects on landing (a bare
  // #/runs to the latest run, a bare #/agents/chats to the latest chat) may
  // be the column the hash is not about — another column, or the
  // conversation under an edit modal: then the hash stays, and the column
  // alone follows the redirect.
  const at = window.location.hash.slice(1) || "/";
  if (opts?.replace && (columnOf(to) !== columnOf(at) || (isEditPath(at) && !isEditPath(to) && columnOf(to) === "chat"))) {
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
  throw new Error(t("started, but the UI did not answer yet — see ~/.kraftwerk/logs"));
}

/**
 * A screen embedded somewhere other than its route (the context column shows
 * a bundle, a workflow, a vibeable) hands its links to the host: the handler
 * gets the href and answers true when it took it — the hash then stays and
 * the host re-renders the screen at that path. Links it declines (a run's
 * page, the editor) still go to the hash as usual.
 */
export const LocalNav = createContext<((href: string) => boolean) | null>(null);

/** Links in it lead where they say: "full width" on a thing in the workpane is the one link that means the thing's own address. */
const Direct = createContext(false);
export function AsIs({ children }: { children: React.ReactNode }) {
  return <Direct.Provider value={true}>{children}</Direct.Provider>;
}

export function Link({
  href,
  onClick,
  ...rest
}: { href: string } & Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "href">) {
  const local = useContext(LocalNav);
  const direct = useContext(Direct);
  return (
    <a
      href={`#${href}`}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented) return;
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; // a new tab still gets the real route
        if (local?.(href)) return e.preventDefault();
        // A thing's own address, from the columns: the thing opens in the workpane (`workpane`).
        const pane = direct ? undefined : workpane.take?.(href);
        if (!pane) return;
        e.preventDefault();
        navigate(pane);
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

/** The workspace accent: kraftwerk.yml `color`, else derived from the seed. */
export function workspaceColor(color: string | undefined, seed: string): string {
  return color || `hsl(${workspaceHue(seed)} 58% 46%)`;
}

type Rgb = [number, number, number];

/** "#rgb", "#rrggbb" or "hsl(h s% l%)" (what workspaceColor returns) → sRGB 0–255; null for anything else. */
function parseColor(c: string): Rgb | null {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c.trim());
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].split("").map((x) => x + x).join("") : hex[1];
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;
  }
  const hsl = /^hsl\(\s*([\d.]+)[ ,]+([\d.]+)%[ ,]+([\d.]+)%/i.exec(c.trim());
  if (!hsl) return null;
  const h = +hsl[1] / 360, sat = +hsl[2] / 100, l = +hsl[3] / 100;
  const q = l < 0.5 ? l * (1 + sat) : l + sat - l * sat, pp = 2 * l - q;
  const f = (x: number) => {
    x = (x + 1) % 1;
    if (x < 1 / 6) return pp + (q - pp) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return pp + (q - pp) * (2 / 3 - x) * 6;
    return pp;
  };
  return [f(h + 1 / 3), f(h), f(h - 1 / 3)].map((v) => Math.round(v * 255)) as Rgb;
}
const mix = (a: Rgb, b: Rgb, k: number): Rgb => a.map((v, i) => Math.round(v + (b[i] - v) * k)) as Rgb;
const hex = (c: Rgb) => "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("");
function luminance([r, g, b]: Rgb): number {
  const f = (v: number) => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function contrast(a: Rgb, b: Rgb): number {
  const la = luminance(a), lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
/** Mix `c` toward `to` in small steps until it reads at `min` contrast against `on`. */
function settle(c: Rgb, on: Rgb, min: number, to: Rgb): Rgb {
  let out = c;
  for (let k = 0; k <= 1 && contrast(out, on) < min; k += 0.04) out = mix(c, to, k);
  return out;
}
const WHITE: Rgb = [255, 255, 255], BLACK: Rgb = [0, 0, 0];
const DARK_CARD: Rgb = [0x26, 0x25, 0x23];

/**
 * M3 primary and secondary-container roles for both schemes, derived from the
 * workspace colour so every button, toggle, selected state and focus ring
 * carries it. Each text/ground pair is pushed until it reads at 4.5:1, so a
 * pastel or a near-black workspace colour still produces usable buttons.
 * Keys are the CSS custom properties tokens.css reads under [data-ws-accent].
 */
export function wsPalette(color: string): Record<string, string> | null {
  const ws = parseColor(color);
  if (!ws) return null;
  const lp = settle(ws, WHITE, 4.5, BLACK);
  const lpc = mix(ws, WHITE, 0.84);
  const lsc = mix(ws, WHITE, 0.88);
  const dp = settle(mix(ws, WHITE, 0.4), DARK_CARD, 4.5, WHITE);
  const dpc = mix(ws, BLACK, 0.42);
  const dsc = mix(ws, BLACK, 0.6);
  return {
    "--wsp-l-primary": hex(lp),
    "--wsp-l-on-primary": hex(WHITE),
    "--wsp-l-primary-container": hex(lpc),
    "--wsp-l-on-primary-container": hex(settle(mix(ws, BLACK, 0.6), lpc, 4.5, BLACK)),
    "--wsp-l-secondary-container": hex(lsc),
    "--wsp-l-on-secondary-container": hex(settle(mix(ws, BLACK, 0.65), lsc, 4.5, BLACK)),
    "--wsp-d-primary": hex(dp),
    "--wsp-d-on-primary": hex(settle(mix(ws, BLACK, 0.7), dp, 4.5, BLACK)),
    "--wsp-d-primary-container": hex(dpc),
    "--wsp-d-on-primary-container": hex(settle(mix(ws, WHITE, 0.8), dpc, 4.5, WHITE)),
    "--wsp-d-secondary-container": hex(dsc),
    "--wsp-d-on-secondary-container": hex(settle(mix(ws, WHITE, 0.85), dsc, 4.5, WHITE)),
  };
}

/** "NETNODE Base Camp" → NB, "agent-playground" → AP, "Fireplace" → FI. */
export function monogram(name: string): string {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (words.length === 0) return "?";
  const m = words.length >= 2 ? words[0][0] + words[1][0] : words[0].slice(0, 2);
  return m.toUpperCase();
}

/**
 * The icon tile of a workspace: the emoji on a tinted square in the
 * workspace colour. No emoji → the monogram fills the tile; an emoji that
 * another listed workspace also uses gets the monogram as a corner badge
 * (`ambiguous`), so two ⚡ workspaces still tell apart at a glance.
 */
export function WorkspaceTile({
  icon,
  name,
  color,
  seed,
  ambiguous,
  size = "md",
  className,
}: {
  icon?: string;
  name: string;
  color?: string;
  seed: string;
  ambiguous?: boolean;
  /** sm: the 32px home link in the top bar; md: the 40px list avatar. */
  size?: "sm" | "md";
  className?: string;
}) {
  const style = { "--ws-c": workspaceColor(color, seed) } as CSSProperties;
  return (
    <span
      className={cn(
        "relative grid flex-none place-items-center rounded-full leading-none",
        "bg-[color-mix(in_srgb,var(--ws-c,var(--text))_22%,var(--surface-2))]",
        size === "sm" ? "size-8" : "size-10",
        icon
          ? size === "sm" ? "text-[18px]" : "text-[22px]"
          : cn("font-sans font-medium tracking-[0.15px] text-[var(--ws-c,var(--text))]", size === "sm" ? "text-sm" : "text-base"),
        className
      )}
      style={style}
      aria-hidden
    >
      {icon || monogram(name)}
      {icon && ambiguous && (
        <span className="absolute -right-[3px] -bottom-[3px] grid h-[18px] min-w-[18px] place-items-center rounded-full bg-[var(--ws-c,var(--text))] px-1 font-sans text-3xs font-medium leading-none tracking-[0.4px] text-white shadow-[0_0_0_2px_var(--surface-1)]">
          {monogram(name)}
        </span>
      )}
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
