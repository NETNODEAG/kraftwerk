import { useContext, type ComponentProps } from "react";
import { createPortal } from "react-dom";
import { Icon, Link } from "./shared";
import { placeNewChat, usePlace } from "./place";
import { PLACE_HEAD, PlaceName } from "./rail";
import { Team } from "./team";
import { BarRow } from "./topbar";
import { cn, IconButton } from "./ui";
import { t } from "./i18n";

/** A small round target in the place's head. */
const HEAD_BUTTON = "inline-grid size-7 flex-none place-items-center rounded-full no-underline transition-colors hover:bg-surface-2 hover:text-accent active:scale-96 [&_.ms]:text-[18px]";

/** A button of the head that is there when it is wanted: the place's name is pointed at, the button is focused, or there is no pointer to point with. */
const QUIET = "opacity-0 transition-opacity group-hover/title:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100";

/** What folds the sidebar away and opens it as a drawer: at the start of the title row, and of a page's bar (focus-bar.tsx). */
export function NavButtons({ fold, drawer, foldClassName }: { fold?: { open: boolean; toggle: () => void }; drawer?: { open: boolean; toggle: () => void }; foldClassName?: string }) {
  return (
    <>
      {drawer && (
        // nav-drawer: the tests open the drawer by it. Not on a phone, whose bar at the bottom picks the column.
        <IconButton size="sm" icon="menu" label={t("Open the list")} title={t("What this place holds")} aria-expanded={drawer.open} className="nav-drawer flex-none phone:hidden" onClick={drawer.toggle} />
      )}
      {fold && (
        <IconButton
          size="sm"
          icon={fold.open ? "left_panel_close" : "left_panel_open"}
          label={fold.open ? t("Hide the sidebar") : t("Show the sidebar")}
          title={fold.open ? t("Hide the sidebar: what is open takes the window") : t("Show the sidebar: what this place holds")}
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
 * The title row, the same on every screen: it says where you are. It stands
 * in the top bar (`BarRow` in topbar.tsx), whichever screen writes it: the columns (`PlaceTitle`), a page (the
 * settings, the trash). A
 * phone's bar has no room for it: there it is a row of its own under the bar, over the columns the first of their
 * grid, on a page a bar that stays while the page scrolls (`bar`). `inline`: where it is written on any screen, for
 * the head of the sidebar, and the columns that wait under a page.
 */
export function TitleRow({ bar, inline, as: Tag = "div", className, ...rest }: { bar?: boolean; inline?: boolean; as?: "div" | "nav" } & ComponentProps<"div">) {
  const into = useContext(BarRow);
  const up = !!into && !inline;
  const row = (
    <Tag
      className={cn(
        "flex min-h-[var(--title-h)] min-w-0 items-center",
        bar && !up && "sticky top-[var(--topbar-h)] z-bar h-[var(--bar-h)] bg-bg px-5 pt-[var(--title-pt)] pb-[var(--title-pb)] shadow-[inset_0_-1px_0_var(--line)] phone:px-3",
        className
      )}
      {...rest}
    />
  );
  return up ? createPortal(row, into) : row;
}

/** The space's name at the head of a page: over the settings' list, in the bar of a page that has no list. It leads Home. */
export function SpaceHead({ name }: { name: string }) {
  return (
    // space-head: the tests measure where the space's name stands on a page by it.
    <span className={cn("space-head max-w-[230px] flex-none", PLACE_HEAD)}>
      <PlaceName title={name} page />
    </span>
  );
}

/**
 * The head of the sidebar, over its buttons: the workspace's name, wherever you are in it (`PlaceName` in
 * rail.tsx), who is in it (`Team`), and a new chat where you are. It is in the top bar while the sidebar is not a column. The project or
 * the agent you are in is named in the workpane, where what is open carries its title (`PaneHead`, ui/layout.tsx;
 * `PlaceCrumb`). The button at its start folds the sidebar away (`fold`), which leaves what is open the whole
 * window; a sidebar that is not a column — folded, or the window has no room for it — is in the drawer the menu
 * button opens (`drawer`).
 */
export function PlaceTitle({
  workspace,
  fold,
  drawer,
  inline,
  side,
}: {
  workspace: { name: string };
  /** Not in the top bar: the columns are under a page, or only their sidebar shows. */
  inline?: boolean;
  /** At the head of the sidebar, which is a column: its Home button is right under it. */
  side?: boolean;
  /** Absent where the window has no room for a list column anyway. */
  fold?: { open: boolean; toggle: () => void };
  /** Present while a list is out of the columns. */
  drawer?: { open: boolean; toggle: () => void };
}) {
  const { place } = usePlace();
  return (
    <TitleRow inline={inline || side} className={cn("space-title gap-2", side && "flex-none pr-2.5 pb-1.5 pl-4")}>
      {/* A sidebar that is out is brought back from the row's start. One that is in is hidden from the head's end (below): the name starts where the buttons' icons do. */}
      <NavButtons fold={fold?.open ? undefined : fold} drawer={drawer} />
      <div className="place-head group/title relative flex min-w-0 items-center gap-1">
        <span className="relative flex min-w-0 flex-1 items-center">
          <h1 className={cn("m-0 flex-1", PLACE_HEAD)}>
            <PlaceName title={workspace.name || t("Home")} />
          </h1>
          {/* What hides the sidebar is rare: it lies over the name's end, there when the row is pointed at or focused, so the name has the room. */}
          {fold?.open && (
            <span className={cn("absolute right-0 flex items-center rounded-full bg-bg pointer-coarse:static", QUIET, "focus-within:opacity-100")}>
              <NavButtons fold={fold} />
            </span>
          )}
        </span>
        <Team />
        <Link href={placeNewChat(place)} className={cn(HEAD_BUTTON, "place-new-chat text-fg-2")} title={t("Start a new chat here")} aria-label={t("Start a new chat")}>
          <Icon name="add_comment" className="ms-sm" />
        </Link>
      </div>
    </TitleRow>
  );
}
