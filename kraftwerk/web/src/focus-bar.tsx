import { useEffect } from "react";
import { useApi } from "./api";
import { Icon, focusOf, navigate } from "./shared";
import { parsePlace } from "./place";
import { VIBE_VIEW, openOf } from "./about";
import { chatHref } from "./dashboard";
import { FOCUS_TOOLS, useFocusShown } from "./focus-page";
import { Button, Kbd } from "./ui";

const enc = encodeURIComponent;

/**
 * Focus mode, named: the bar above a page that gives one thing the whole
 * window (`focusOf` in shared.tsx: every thing's own address). It says which
 * mode this is and where you are, carries the page's switches (the chat
 * beside the thing: `FOCUS_TOOLS`, filled by `FocusFrame`), and "Exit focus"
 * (or Escape, while nothing else wants the key) leads back to the columns
 * with the thing open in the workpane: beside the chat the page's panel
 * shows, in that chat's place — the same conversation in both layouts.
 * With no chat in the panel (none yet, or the panel hidden) the columns
 * come back as they were: a project's thing in its project; anything else
 * belongs to no place and comes back in the place the columns are in.
 */
export function FocusBar({ path, columns }: { path: string; /** Where the columns are (they keep their place under a page). */ columns: string }) {
  const cols = parsePlace(columns);
  const thing = focusOf(path) ?? { kind: "", what: "", name: "" };
  const project = thing.project;
  const projectTitle = useApi("projects.list", project ? {} : null, { interval: 30_000 })?.projects.find((p) => p.slug === project)?.title ?? project ?? "";
  let exit: string;
  if (project) {
    const here = cols.place.kind === "project" && cols.place.slug === project;
    const home = `/projects/${enc(project)}`;
    exit = here ? cols.href({ kind: cols.kind, open: thing.key ?? cols.open }) : thing.key ? `${home}?open=${enc(thing.key)}` : home;
  } else {
    // The columns already have it — the row picked, the chat's own app, a project's pinned one: back as they were.
    const has = cols.open === thing.key || (thing.kind === "vibeables" && (cols.open === VIBE_VIEW || cols.app === thing.name));
    exit = has && !cols.view ? cols.location : cols.href({ kind: cols.kind, open: thing.key });
  }
  // The chat in the page's panel: back to it, with the thing beside it.
  const shown = useFocusShown();
  const beside = useApi("chats.list", shown?.chat ? {} : null)?.chats.find((c) => c.id === shown?.chat && shown.thing === thing.key);
  if (beside && thing.key) exit = `${chatHref(beside)}?open=${enc(openOf(beside, thing.key))}`;
  const what = thing.what;
  const where = project ? `📁 ${projectTitle}` : thing.name;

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
      <Button variant="secondary" size="sm" icon="close_fullscreen" href={exit} title={`Exit focus: back to ${project ? projectTitle : "the columns"}, with this in the workpane (Esc)`}>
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
      {/* What the page switches: its chat panel (focus-page.tsx renders into it). */}
      <span id={FOCUS_TOOLS} className="flex flex-none items-center gap-1" />
      <span className="flex flex-none items-center gap-1.5 text-xs text-fg-2 max-[800px]:hidden">
        <Kbd>esc</Kbd> exits
      </span>
    </nav>
  );
}
