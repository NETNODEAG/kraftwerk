import type { ComponentProps, ReactNode } from "react";
import { useApi } from "./api";
import { Icon, Link } from "./shared";
import { isPageView, placeViewOf, placeHome, placeNewChat, usePlace } from "./place";
import { WorkpaneTabs } from "./workpane-tabs";
import { SessionCrumb } from "./sessions";
import { PLACE_HEAD, PlaceName } from "./rail";
import { cn, IconButton } from "./ui";
import { shortName } from "./board-shared";
import { t } from "./i18n";

/** A small round target in the place's head. */
const HEAD_BUTTON = "inline-grid size-7 flex-none place-items-center rounded-full no-underline transition-colors hover:bg-surface-2 hover:text-accent active:scale-96 [&_.ms]:text-[18px]";

/** A button of the head that is there when it is wanted: the row is pointed at, the button is focused, or there is no pointer to point with. */
const QUIET = "opacity-0 transition-opacity group-hover/title:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100";

/** What folds the sidebar away and opens it as a drawer: at the start of the title row, and of a page's bar (focus-bar.tsx). */
export function NavButtons({ fold, drawer, foldClassName }: { fold?: { open: boolean; toggle: () => void }; drawer?: { open: boolean; toggle: () => void }; foldClassName?: string }) {
  return (
    <>
      {drawer && (
        // nav-drawer: the tests open the drawer by it. Not on a phone, whose bar at the bottom picks the column.
        <IconButton size="sm" icon="menu" label={t("open the list")} title={t("what this place holds")} aria-expanded={drawer.open} className="nav-drawer flex-none phone:hidden" onClick={drawer.toggle} />
      )}
      {fold && (
        <IconButton
          size="sm"
          icon={fold.open ? "left_panel_close" : "left_panel_open"}
          label={fold.open ? t("hide the sidebar") : t("show the sidebar")}
          title={fold.open ? t("hide the sidebar: what is open takes the window") : t("show the sidebar: what this place holds")}
          aria-expanded={fold.open}
          // nav-toggle: the tests fold the sidebar by it.
          className={cn("nav-toggle flex-none", foldClassName)}
          onClick={fold.toggle}
        />
      )}
    </>
  );
}

/**
 * The row under the top bar, the same on every screen: it starts with the space's tile and the name of where you
 * are. Over the columns it is the first row of their grid (`PlaceTitle`); a page that has no sidebar beside it has
 * it as a bar of its own (`bar`: the settings with their navigation, the trash, a thing at full width in
 * focus-bar.tsx), which stays under the top bar while the page scrolls. Its height and the room above and below it
 * are the same tokens either way (tokens.css: --title-pt, --title-h, --title-pb), so the tile and the name stand in
 * the same place whichever it is: the name does not move when a page opens.
 */
export function TitleRow({ bar, as: Tag = "div", className, ...rest }: { bar?: boolean; as?: "div" | "nav" } & ComponentProps<"div">) {
  return (
    <Tag
      className={cn(
        "flex min-h-[var(--title-h)] min-w-0 items-center",
        bar && "sticky top-[var(--topbar-h)] z-bar h-[var(--bar-h)] bg-bg px-5 pt-[var(--title-pt)] pb-[var(--title-pb)] shadow-[inset_0_-1px_0_var(--line)] phone:px-3",
        className
      )}
      {...rest}
    />
  );
}

/**
 * The space's tile and name at the head of a page's bar: what the sidebar's head shows on Home (`PlaceName`), the
 * space's own. Both lead Home.
 */
export function SpaceHead({ name, tile }: { name: string; tile: ReactNode }) {
  return (
    // space-head: the tests measure where the space's name stands on a page by it.
    <span className={cn("space-head max-w-[230px] flex-none", PLACE_HEAD)}>
      <PlaceName title={name} href="/" lead={tile} page />
    </span>
  );
}

/**
 * The row above the columns: the space's tile and the place you are in —
 * the space's name on Home, a project's or an agent's in theirs (`PlaceName`
 * in rail.tsx; the ways to another place are the sidebar's buttons, another
 * space is under the K, pulse.tsx) —, its pencil
 * and a new chat — over the sidebar, then the open chat's name with its menu
 * over the chat. The overview and the files are the place's own views, not
 * rows of its list: they are reached from the row's end whatever the columns
 * show. The button at its start folds the sidebar away (`fold`), which leaves
 * what is open the whole window; a sidebar that is not a column — folded, or
 * the window has no room for it — is in the drawer the menu button opens
 * (`drawer`). `bare` is the row over something that is not the place's
 * workpane (a board): the place and its buttons, no chat and no views.
 */
export function PlaceTitle({
  workspace,
  fold,
  drawer,
  bare,
}: {
  /** The space: its name is the title of its own place (Home), its tile leads the title in every place. */
  workspace: { name: string; icon: string; tile?: ReactNode };
  bare?: boolean;
  /** Absent where the window has no room for a list column anyway. */
  fold?: { open: boolean; toggle: () => void };
  /** Present while a list is out of the columns. */
  drawer?: { open: boolean; toggle: () => void };
}) {
  const state = usePlace();
  const { place, chatId } = state;
  const view = placeViewOf(state);
  const agents = useApi("agents.list", place.kind === "agent" ? {} : null, { interval: 30_000 });
  const projects = useApi("projects.list", place.kind === "project" ? {} : null, { interval: 30_000 });
  const agent = place.kind === "agent" ? agents?.agents.find((a) => a.slug === place.slug) : undefined;
  const project = place.kind === "project" ? projects?.projects.find((p) => p.slug === place.slug) : undefined;
  const title =
    place.kind === "workspace"
      ? // The workspace's own place carries its name: the sidebar's head is where the space says which one it is ("Home" is its button in the sidebar).
        workspace.name || t("Home")
      : place.kind === "project"
        ? (project?.title ?? place.slug)
        : `${agent?.emoji ? `${agent.emoji} ` : ""}${agent ? shortName(agent.name) : place.slug}`;
  const home = placeHome(place);
  // The pencil: you are working in this project or with this agent — its page is where it is edited.
  const [editHref, editTitle] =
    place.kind === "project"
      ? [`${home}/info`, t("edit the project: brief, state, records, links")]
      : place.kind === "agent"
        ? [`${home}/info`, t("edit the agent: profile and settings")]
        : ["/settings", t("workspace settings")];
  return (
    <TitleRow className="space-title group/title gap-2">
      {/* A sidebar that is out is brought back from the row's start. One that is in is hidden from the head's end (below): the head starts with the space's tile, on the list's edge. */}
      <NavButtons fold={fold?.open ? undefined : fold} drawer={drawer} />
      <div className="place-head flex min-w-0 items-center gap-1">
        {/* Keyed by the name: a new place fades its title in. */}
        <h1 key={title} className={cn("m-0 flex-1 animate-fade [&>span]:min-w-0", PLACE_HEAD)}>
          <PlaceName title={title} href={home} over={place.kind === "workspace" ? undefined : workspace.name || undefined} lead={workspace.tile} home={place.kind === "workspace" && (state.location || "/") === "/"} />
        </h1>
        {/* ctx-edit: the tests open the editor by it. */}
        {/* The name has the row: a project's folder said nothing, and the pencil shows when the row is pointed at or focused. The space's own settings are the gear in the top bar: its name needs the room here. */}
{place.kind !== "workspace" && (
                  <Link href={editHref} className={cn(HEAD_BUTTON, "ctx-edit text-fg-2", QUIET)} title={editTitle} aria-label={editTitle}>
            <Icon name="edit" className="ms-sm" />
          </Link>
        )}
        {/* Hiding the sidebar is rare: its button shows when the row is pointed at or focused, like the pencil. */}
        {fold?.open && <NavButtons fold={fold} foldClassName={QUIET} />}
        <Link href={placeNewChat(place)} className={cn(HEAD_BUTTON, "place-new-chat text-fg-2")} title={t("start a new chat here")} aria-label={t("start a new chat")}>
          <Icon name="add_comment" className="ms-sm" />
        </Link>
      </div>
      {!bare && chatId && <SessionCrumb key={chatId} id={chatId} fallbackTitle={place.kind === "project" ? t("new session") : t("new chat")} backHref={home} />}
      {/* What the workpane shows, as tabs (workpane-tabs.tsx). The projects, the agents and the artifacts are not views of one place's work: the row ends with the name there. */}
      <div className={cn("order-last ml-auto flex max-w-[62%] flex-none items-center gap-1 pl-2", (bare || isPageView(view)) && "hidden")}>
        <WorkpaneTabs />
      </div>
    </TitleRow>
  );
}
