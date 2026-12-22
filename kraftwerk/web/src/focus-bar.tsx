import { useEffect, type ReactNode } from "react";
import { useApi } from "./api";
import { Icon, focusOf, navigate } from "./shared";
import { parsePlace } from "./place";
import { VIBE_VIEW, openOf } from "./about";
import { chatHref } from "./dashboard";
import { FOCUS_TOOLS, useFocusShown } from "./focus-page";
import { Button, IconButton, ProjectName } from "./ui";
import { TitleRow } from "./place-title";
import { t } from "./i18n";

const enc = encodeURIComponent;

/**
 * The bar above a thing at full width: the thing at its own address
 * (`focusOf` in shared.tsx), where it has the workpane's room, all its
 * tools and its chat narrow beside it. It is the head the thing has in the
 * workpane, one step wider: what it is, the page's switches (the chat
 * beside the thing: `FOCUS_TOOLS`, filled by `FocusFrame`), "full width"
 * — on here; pressing it (or Escape, while nothing else wants the key)
 * narrows the thing again: back to the columns with it in the workpane,
 * beside the chat the page's panel shows, in that chat's place, the same
 * conversation at both widths — and a close, which leaves the columns as
 * they were without it. The thing has the window: `nav` opens the sidebar
 * over the page from here, and names the space where the sidebar's head
 * has it (`TitleRow` in place-title.tsx).
 * With no chat in the panel (none yet, or the panel hidden) "full width"
 * leads back to the columns as they were: a project's thing in its project;
 * anything else belongs to no place and comes back in the place the columns
 * are in.
 */
export function FocusBar({ path, columns, nav }: { path: string; /** Where the columns are (they keep their place under a page). */ columns: string; /** What opens the sidebar over the page. */ nav?: ReactNode }) {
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
  // Closed: the columns as they were, without the thing if they had it open.
  const shut = cols.open === thing.key ? cols.href({ kind: cols.kind }) : cols.location;
  const what = thing.what;
  const where = project ? <ProjectName>{projectTitle}</ProjectName> : thing.name;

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
    // thing-bar: the tests find a thing at full width by it.
    <TitleRow bar as="nav" className="thing-bar gap-3 phone:gap-2" aria-label={t("Full width")}>
      {nav}
      <span className="flex min-w-0 items-center gap-1 text-sm text-fg-2">
        <span className="truncate">{where}</span>
        <Icon name="chevron_right" className="ms-sm flex-none" />
        <span className="flex-none font-medium text-fg">{what}</span>
      </span>
      <span className="flex-1" />
      {/* What the page switches: its chat panel (focus-page.tsx renders into it). */}
      <span id={FOCUS_TOOLS} className="flex flex-none items-center gap-1" />
      {/* On: the same button the thing has in the workpane, and the way back to it. */}
      <Button variant="secondary" size="sm" icon="close_fullscreen" href={exit} className="text-accent" title={project ? t("Full width is on. Back to {project}, with this beside its chat (Esc)", { project: projectTitle }) : t("Full width is on. Back to the workpane, with this beside its chat (Esc)")}>
        {t("Full width")}
      </Button>
      <IconButton size="sm" icon="close" label={t("Close")} href={shut} />
    </TitleRow>
  );
}
