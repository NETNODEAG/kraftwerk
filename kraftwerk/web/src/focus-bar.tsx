import { useEffect } from "react";
import { useApi } from "./api";
import { Icon, isAppFocusPath, navigate } from "./shared";
import { parsePlace } from "./place";
import { VIBE_VIEW } from "./about";
import { Button, Kbd } from "./ui";

const enc = encodeURIComponent;

/** The thing a project's focus page shows, as the list's key (`place.tsx`: `?open=`), and what to call it. */
function thingOf(seg: string[]): { key?: string; what: string } {
  const project = decodeURIComponent(seg[1] ?? "");
  const [a, b] = seg.slice(3).map(decodeURIComponent);
  if (seg[2] === "presentations") return a && a !== "new" ? { key: `presentations:${project}:${a}`, what: "Slides" } : { what: "Presentations" };
  if (!a || a === "new") return { what: "Boards" };
  if (b && b !== "settings") return { key: `tasks:${project}:${a}:${b}`, what: "Task" };
  return { key: `boards:${project}:${a}`, what: "Board" };
}

/**
 * Focus mode, named: the bar above a page that gives one thing the whole
 * window (a project's board, task or deck, an app — `isFocusPath` in
 * shared.tsx). It says which mode this is and where you are, and "Exit
 * focus" (or Escape, while nothing else wants the key) leads back to the
 * columns as they were, with the thing open in the workpane — beside its
 * chat, if one was open. An app (#/vibeables/<slug>) belongs to no place:
 * it comes back in the place the columns are in.
 */
export function FocusBar({ path, columns }: { path: string; /** Where the columns are (they keep their place under a page). */ columns: string }) {
  const seg = path.split("?")[0].split("/").filter(Boolean);
  const cols = parsePlace(columns);
  const app = isAppFocusPath(path) ? decodeURIComponent(seg[1]) : undefined;
  const project = app ? "" : decodeURIComponent(seg[1] ?? "");
  const projectTitle = useApi("projects.list", app ? null : {}, { interval: 30_000 })?.projects.find((p) => p.slug === project)?.title ?? project;
  let exit: string;
  let what: string;
  let where: string;
  if (app) {
    const key = `vibeables:${app}`;
    // The columns already have it — the row picked, the chat's own app, a project's pinned one: back as they were.
    const has = cols.open === key || cols.open === VIBE_VIEW || cols.app === app;
    exit = has && !cols.view ? cols.location : cols.href({ kind: cols.kind, open: key });
    what = "App";
    where = app;
  } else {
    const thing = thingOf(seg);
    const here = cols.place.kind === "project" && cols.place.slug === project;
    const home = `/projects/${enc(project)}`;
    exit = here ? cols.href({ kind: cols.kind, open: thing.key ?? cols.open }) : thing.key ? `${home}?open=${enc(thing.key)}` : home;
    what = thing.what;
    where = `📁 ${projectTitle}`;
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      // Escape belongs to whatever is open or being typed in first: a dialog, a menu, a field, a slide being edited.
      const el = e.target as HTMLElement | null;
      if (el?.closest?.("input, textarea, select, [contenteditable]:not([contenteditable=false])")) return;
      // Only what shows counts: the columns wait hidden under the page with their own expanded groups.
      const open = document.querySelectorAll<HTMLElement>("[role=dialog], [role=menu], [aria-haspopup][aria-expanded=true]");
      if ([...open].some((x) => x.getClientRects().length > 0)) return;
      navigate(exit);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [exit]);

  return (
    // focus-bar: the tests find the mode by it.
    <nav className="focus-bar sticky top-[var(--topbar-h)] z-[9] flex h-11 items-center gap-3 bg-bg px-5 shadow-[inset_0_-1px_0_var(--line)] max-[800px]:gap-2 max-[800px]:px-3" aria-label="Focus mode">
      <Button variant="secondary" size="sm" icon="close_fullscreen" href={exit} title={`Exit focus: back to ${app ? "the columns" : projectTitle}, with this in the workpane (Esc)`}>
        Exit focus
      </Button>
      <span className="inline-flex flex-none items-center gap-1 rounded-full bg-accent-soft px-2.5 py-1 text-xs font-semibold text-on-accent-soft" title="One thing with the window to itself; the lists are one step back">
        <Icon name="center_focus_strong" className="ms-sm" /> Focus mode
      </span>
      <span className="flex min-w-0 items-center gap-1 text-sm text-fg-2">
        <span className="truncate">{where}</span>
        <Icon name="chevron_right" className="ms-sm flex-none" />
        <span className="flex-none font-medium text-fg">{what}</span>
      </span>
      <span className="flex-1" />
      <span className="flex flex-none items-center gap-1.5 text-xs text-fg-2 max-[800px]:hidden">
        <Kbd>esc</Kbd> exits
      </span>
    </nav>
  );
}
