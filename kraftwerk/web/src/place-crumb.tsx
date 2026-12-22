import { useApi } from "./api";
import { shortName } from "./board-shared";
import { t } from "./i18n";
import { placeHome, usePlace, type Place } from "./place";
import { Icon, Link } from "./shared";
import { Button } from "./ui";

/** What a project or an agent is called, and an agent's emoji; its slug while the list loads. Nothing for the workspace, which the sidebar's head names. */
export function usePlaceName(place: Place): { name: string; emoji?: string } | undefined {
  const agents = useApi("agents.list", place.kind === "agent" ? {} : null, { interval: 30_000 });
  const projects = useApi("projects.list", place.kind === "project" ? {} : null, { interval: 30_000 });
  if (place.kind === "workspace") return undefined;
  if (place.kind === "project") return { name: projects?.projects.find((p) => p.slug === place.slug)?.title ?? place.slug };
  const agent = agents?.agents.find((a) => a.slug === place.slug);
  return { name: agent ? shortName(agent.name) : place.slug, emoji: agent?.emoji };
}

/**
 * The project or the agent what is open belongs to, before its title at the head of the pane ("Feature
 * Development / Files"): it leads to that place's start. The sidebar's head names the workspace wherever you are
 * (Lukas, 2026-12-22), so this is where a pane says whose it is. Nothing in the workspace's own place.
 */
export function PlaceCrumb() {
  const { place } = usePlace();
  const named = usePlaceName(place);
  if (!named) return null;
  const title = t("{title}: its start, with nothing open", { title: named.name });
  return (
    // It gives way before the title does. place-crumb: the tests go to the place's start by it.
    <span className="flex min-w-10 shrink-[99] items-center gap-1.5 text-sm text-fg-2">
      <Link href={placeHome(place)} className="place-crumb min-w-0 truncate rounded-control text-inherit no-underline hover:text-accent" title={title}>
        {named.emoji ? `${named.emoji} ` : ""}
        {named.name}
      </Link>
      <span aria-hidden="true" className="flex-none opacity-60">
        /
      </span>
    </span>
  );
}

/** The mark of the place you are in, before its name at the head of its own start: an agent's emoji, else what kind of place it is. */
export function PlaceMark() {
  const { place } = usePlace();
  const emoji = usePlaceName(place)?.emoji;
  return (
    <span className="grid size-6 flex-none place-items-center text-fg-2" aria-hidden="true">
      {emoji ?? <Icon name={place.kind === "workspace" ? "home" : place.kind === "project" ? "folder" : "smart_toy"} className="ms-sm" />}
    </span>
  );
}

/** What edits the project or the agent you are in, at the end of the head that names it. Nothing in the workspace's own place. */
export function EditPlace() {
  const { place } = usePlace();
  if (place.kind === "workspace") return null;
  return (
    // ctx-edit: the tests open the editor by it.
    <Button
      variant="quiet"
      size="sm"
      icon="edit"
      className="ctx-edit"
      href={`${placeHome(place)}/info`}
      title={place.kind === "project" ? t("Edit the project: brief, state, records, links") : t("Edit the agent: profile and settings")}
    >
      {t("Edit")}
    </Button>
  );
}
