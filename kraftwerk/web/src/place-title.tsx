import { useApi } from "./api";
import { Icon, Link } from "./shared";
import { FILES_KEY, OVERVIEW_KEY, besideOf, placeCompose, placeViewOf, placeHome, placeNewChat, usePlace } from "./place";
import { closeBeside, openOf, reopen, thingsOf } from "./about";
import { SessionCrumb } from "./sessions";
import { cn, IconButton } from "./ui";

/** A small round target in the place's head. */
const HEAD_BUTTON = "inline-grid size-7 flex-none place-items-center rounded-full no-underline transition-colors hover:bg-surface-2 hover:text-accent active:scale-96 [&_.ms]:text-[18px]";

/** What folds the lists away and opens them as a drawer: at the start of the title row, and of a board's head (a board has no title row). */
export function NavButtons({ fold, drawer }: { fold?: { open: boolean; toggle: () => void }; drawer?: { open: boolean; toggle: () => void } }) {
  return (
    <>
      {drawer && (
        // nav-drawer: the tests open the drawer by it. Not on a phone, whose bar at the bottom picks the column.
        <IconButton size="sm" icon="menu" label="open the places" title="places and what they hold" aria-expanded={drawer.open} className="nav-drawer flex-none max-[800px]:hidden" onClick={drawer.toggle} />
      )}
      {fold && (
        <IconButton
          size="sm"
          icon={fold.open ? "left_panel_close" : "left_panel_open"}
          label={fold.open ? "hide the lists" : "show the lists"}
          title={fold.open ? "hide the lists: the chat and what is beside it take the window" : "show the lists beside the chat"}
          aria-expanded={fold.open}
          // nav-toggle: the tests fold the lists by it.
          className="nav-toggle flex-none"
          onClick={fold.toggle}
        />
      )}
    </>
  );
}

/**
 * The row above the columns: the place you are in — its name (back to its
 * start: the composer, the overview, nothing picked), its files, its pencil
 * and a new chat — over the list, then the open chat's name with its menu
 * over the chat. The overview and the files are the place's own views, not
 * rows of its list: they are reached from here whatever the columns show.
 * The button at its start folds the two lists away (`fold`), which leaves
 * the chat and the thing beside it the whole window; a list that is not a
 * column — folded, or the window has no room for it — is in the drawer the
 * menu button opens (`drawer`).
 */
export function PlaceTitle({
  workspace,
  fold,
  drawer,
}: {
  workspace: { name: string; icon: string };
  /** Absent where the window has no room for a list column anyway. */
  fold?: { open: boolean; toggle: () => void };
  /** Present while a list is out of the columns. */
  drawer?: { open: boolean; toggle: () => void };
}) {
  const state = usePlace();
  const { place, chatId, kind, open, href, talking } = state;
  // Beside an open chat: nothing until something is opened with it; a button before the views closes what is, and brings back what the chat works on.
  const view = placeViewOf(state);
  const alone = besideOf(state) === "none" || !!view;
  // The three views of the right side, at the row's end: the place's info, its files, and the workpane — the chat
  // and the thing that are open, which the other two leave as they are. With nothing open the info starts with the
  // place's composer, and the workpane is that composer alone.
  const kept = talking || state.composing || !!open || !!state.app || kind === "places" || kind === "events";
  const nothingOpen = !kept && !state.view;
  const views = [
    {
      id: OVERVIEW_KEY,
      label: place.kind === "workspace" ? "Overview" : `${place.kind[0].toUpperCase()}${place.kind.slice(1)} info`,
      icon: "info",
      href: nothingOpen ? href({ kind }) : href({ kind, open, view: OVERVIEW_KEY }),
    },
    { id: FILES_KEY, label: "Files", icon: "folder_open", href: href({ kind, open, view: FILES_KEY }) },
    { id: "work", label: "Workpane", icon: "forum", href: !view ? state.location : kept ? href({ kind, open }) : href({ kind, path: placeCompose(place) }) },
  ];
  const viewNow = view ?? "work";
  const chat = useApi("chats.list", chatId ? {} : null)?.chats.find((c) => c.id === chatId);
  const last = chat ? thingsOf(chat).at(-1) : undefined;
  const agents = useApi("agents.list", place.kind === "agent" ? {} : null, { interval: 30_000 });
  const projects = useApi("projects.list", place.kind === "project" ? {} : null, { interval: 30_000 });
  const agent = place.kind === "agent" ? agents?.agents.find((a) => a.slug === place.slug) : undefined;
  const project = place.kind === "project" ? projects?.projects.find((p) => p.slug === place.slug) : undefined;
  const title =
    place.kind === "workspace"
      ? `${workspace.icon ? `${workspace.icon} ` : ""}${workspace.name || "workspace"}`
      : place.kind === "project"
        ? (project?.title ?? place.slug)
        : place.kind === "agent"
          ? `${agent?.emoji ? `${agent.emoji} ` : ""}${agent?.name ?? place.slug}`
          : `#${place.slug}`;
  const home = placeHome(place);
  // The pencil: you are working in this project, with this agent or in this channel — its page is where it is edited.
  const [editHref, editTitle] =
    place.kind === "project"
      ? [`${home}/info`, "edit the project: brief, state, records, links"]
      : place.kind === "agent"
        ? [`${home}/info`, "edit the agent: profile and settings"]
        : place.kind === "channel"
          ? [`${home}/edit`, "edit the channel"]
          : ["/settings", "workspace settings"];
  return (
    <div className="space-title group/title flex min-w-0 items-center gap-2">
      <NavButtons fold={fold} drawer={drawer} />
      <div className="place-head flex min-w-0 items-center gap-1">
        {/* Keyed by the name: a new place fades its title in. */}
        <h1 key={title} className="m-0 flex min-w-0 flex-1 animate-fade text-lg leading-[1.15] font-[750] tracking-[-0.015em]">
          <Link href={home} className="project-home-link min-w-0 flex-1 truncate rounded-control text-fg no-underline hover:text-accent" title={`${title} · overview, new chat`}>
            {title}
          </Link>
        </h1>
        {/* ctx-edit: the tests open the editor by it. */}
        {/* The name has the row: a project's folder said nothing (as in the rail), and the pencil shows when the row is pointed at or focused. */}
        <Link href={editHref} className={cn(HEAD_BUTTON, "ctx-edit text-fg-2 opacity-0 transition-opacity group-hover/title:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100")} title={editTitle} aria-label={editTitle}>
          <Icon name="edit" className="ms-sm" />
        </Link>
        {place.kind !== "channel" && (
          <Link href={placeNewChat(place)} className={cn(HEAD_BUTTON, "place-new-chat text-fg-2")} title="start a new chat here" aria-label="start a new chat">
            <Icon name="add_comment" className="ms-sm" />
          </Link>
        )}
      </div>
      {chatId && place.kind !== "channel" && <SessionCrumb key={chatId} id={chatId} fallbackTitle={place.kind === "project" ? "new session" : "new chat"} backHref={home} />}
      <div className="order-last ml-auto flex flex-none items-center gap-1 pl-2">
        {talking && !alone && (
          // side-toggle: the tests close what is beside the chat by it.
          <Link
            href={href({ kind })}
            className={cn(HEAD_BUTTON, "side-toggle text-fg-2 max-[800px]:hidden")}
            title="close what is beside the chat: the chat alone"
            aria-label="close what is beside the chat"
            onClick={() => chatId && closeBeside(chatId)}
          >
            <Icon name="right_panel_close" className="ms-sm" />
          </Link>
        )}
        {chatId && chat && last && alone && !view && (
          // side-open: the tests bring back what the chat works on by it.
          <Link
            href={href({ kind, open: openOf(chat, last) })}
            className={cn(HEAD_BUTTON, "side-open text-fg-2 max-[800px]:hidden")}
            title="show what this chat works on beside it"
            aria-label="show what the chat works on beside it"
            onClick={() => reopen(chatId)}
          >
            <Icon name="right_panel_open" className="ms-sm" />
          </Link>
        )}
        {/* place-views: the tests switch the right side by it. */}
        <nav className="place-views flex items-center gap-0.5 rounded-control bg-surface-2 p-0.5" aria-label="views of this place">
          {views.map((v) => (
            <Link
              key={v.id}
              href={v.href}
              aria-current={viewNow === v.id ? "true" : undefined}
              title={v.label}
              className={cn(
                "flex items-center gap-1.5 rounded-md px-2 py-1 text-xs no-underline",
                viewNow === v.id ? "bg-surface font-medium text-fg shadow-sm" : "text-fg-2 hover:text-fg",
              )}
            >
              <Icon name={v.icon} fill={viewNow === v.id} className="ms-sm" />
              <span className="max-[1180px]:sr-only">{v.label}</span>
            </Link>
          ))}
        </nav>
      </div>
    </div>
  );
}
