import { useEffect, useState } from "react";
import { AsIs, LocalNav, isFocusPath, navigate } from "./shared";
import { chatOfPath, chatShows, placeCompose, placeOf, samePlace } from "./place";
import { closeBeside, isGiven, link, thingsOf, unlink } from "./about";
import { PlacesMap, type MapPlace } from "./places-map";
import { EventsCalendar, type CalEvent } from "./events-calendar";
import { DeckGlance } from "./presentations";
import { WhiteboardGlance } from "./whiteboards";
import { ContactsDirectory, EntityPage } from "./entities";
import { VibePane } from "./vibeables";
import { WorkflowView, type WorkflowTab } from "./workflow-view";
import { RunDetailView } from "./runs";
import { BundleView } from "./knowledge";
import { RepoPage } from "./repos";
import { SkillView } from "./skills";
import { OpenHere, chatIdOf } from "./chat-card";
import { widenFrom } from "./focus-page";
import { NEW_ROUTINE, RoutinePreview, WORKSPACE_ROUTINES } from "./routines";
import { Button, cn, EmptyState, PaneHead } from "./ui";
import { PlaceCrumb } from "./place-crumb";
import { BoardGlance } from "./board-glance";
import { TaskPage } from "./board-task";
import { boardHref } from "./board-shared";
import { useArtifactsQuery, enc, useArtifacts, Item, justMade, KINDS, specOf, Kind, HrefOf } from "./artifacts";
import { runOf } from "./artifacts-list";
import { t } from "./i18n";

/** "full width"'s tooltip, by the kind: alone, and with the chat beside it. */
const WIDE: Partial<Record<Kind, [string, string]>> = {
  workflows: [t("Full width: the workflow takes the window, with all its tools"), t("Full width: the workflow takes the window, with all its tools, and the chat stays beside it")],
  runs: [t("Full width: the workflow run takes the window, with all its tools"), t("Full width: the workflow run takes the window, with all its tools, and the chat stays beside it")],
  knowledge: [t("Full width: the knowledge bundle takes the window, with all its tools"), t("Full width: the knowledge bundle takes the window, with all its tools, and the chat stays beside it")],
  skills: [t("Full width: the skill takes the window, with all its tools"), t("Full width: the skill takes the window, with all its tools, and the chat stays beside it")],
  repos: [t("Full width: the repository takes the window, with all its tools"), t("Full width: the repository takes the window, with all its tools, and the chat stays beside it")],
  contacts: [t("Full width: the contact takes the window, with all its tools"), t("Full width: the contact takes the window, with all its tools, and the chat stays beside it")],
  places: [t("Full width: the place takes the window, with all its tools"), t("Full width: the place takes the window, with all its tools, and the chat stays beside it")],
  events: [t("Full width: the event takes the window, with all its tools"), t("Full width: the event takes the window, with all its tools, and the chat stays beside it")],
  vibeables: [t("Full width: the app takes the window, with all its tools"), t("Full width: the app takes the window, with all its tools, and the chat stays beside it")],
  presentations: [t("Full width: the slides takes the window, with all its tools"), t("Full width: the slides takes the window, with all its tools, and the chat stays beside it")],
  whiteboards: [t("Full width: the whiteboard takes the window, with all its tools"), t("Full width: the whiteboard takes the window, with all its tools, and the chat stays beside it")],
};

/**
 * Where something started from a thing shown here goes: a chat started from a thing works on it — it opens in
 * the chat column (in its own place when it belongs to one) with the thing beside it, linked to it from then on;
 * a run takes the thing's place.
 */
function useOpenHere(): (href: string) => boolean {
  const { kind, open, place, href: artifactsHref } = useArtifactsQuery();
  return (href) => {
    const run = runOf(href);
    if (run) return navigate(artifactsHref({ kind, open: run })), true;
    if (!chatIdOf(href)) return false;
    const [to] = href.split("?");
    const id = chatOfPath(to);
    if (id && open) void link(id, open);
    // The chat opens with the thing beside it.
    navigate(samePlace(placeOf(to), place) ? artifactsHref({ kind, open, path: to }) : open ? `${to}?open=${enc(open)}` : to);
    return true;
  };
}

/**
 * The workpane's thing: what was opened from the list, alone or beside the chat it belongs with — the thing itself — a deck's
 * slides, an app running, a board's columns, a contact, place or event to
 * edit — under its name, with "full width" (the thing at its own address, with the room and all its
 * tools; a board or a task has its board instead), and a close back to
 * the list. Places (filtered to, or one selected) are on an OpenStreetMap
 * map, all of them; a selected one is zoomed to with its details under the
 * map, and a dot on the map selects its place. Events the same way on a
 * dense month calendar: the overview while filtered to them, the selected
 * one's month and details under it. A chat is never shown here: `open=chats:<id>`
 * (an older link) leads to the conversation in the chat column.
 */
export function ArtifactPreview() {
  const { kind, open, place, state, href: artifactsHref } = useArtifactsQuery();
  // Looked up in the whole workspace, not the place's own list: a thing stays beside a chat that opens in another place.
  const { all: items, loading } = useArtifacts(place);
  // "+ routine": nothing to find yet — the form for a new one.
  const NEW_KEY = `routines:${WORKSPACE_ROUTINES}:${NEW_ROUTINE}`;
  // A chat or a run started a moment ago (from a skill, a task, a workflow in this column) is not in the list yet: it shows all the same.
  const fresh = (): Item | undefined => {
    if (!open) return undefined;
    if (open.startsWith("runs:")) return { key: open, kind: "runs", title: t("Workflow run") };
    const made = justMade.has(open) ? KINDS.find((x) => open.startsWith(`${x.id}:`)) : undefined;
    return made ? { key: open, kind: made.id, title: made.made } : undefined;
  };
  const item: Item | undefined = open === NEW_KEY ? { key: NEW_KEY, kind: "routines", title: t("New routine") } : open ? (items.find((i) => i.key === open) ?? fresh()) : undefined;
  const openHere = useOpenHere();
  // The chat this shows beside, and whether the thing is one of its things or only looked at.
  const here = state.chatId ? items.find((i) => i.key === `chats:${state.chatId}`)?.chat : undefined;
  const linked = !!here && !!open && thingsOf(here).includes(open);
  // A chat belongs in the chat column: an `open=chats:<id>` link goes to the conversation.
  const chatKey = open?.startsWith("chats:") ? open : undefined;
  const chatTo = chatKey ? (items.find((i) => i.key === chatKey)?.href ?? (loading ? undefined : `/agents/chats/${chatKey.slice("chats:".length)}`)) : undefined;
  useEffect(() => {
    if (chatTo) navigate(chatTo, { replace: true });
  }, [chatTo]);
  const k = item ? specOf(item.kind) : undefined;
  const [, a = "", b = "", c = ""] = (open ?? "").split(":");
  const mapped = kind === "places" || item?.kind === "places";
  const places = items.filter((i) => i.kind === "places");
  const pins: MapPlace[] = places.flatMap((p) => (p.lat !== undefined && p.lng !== undefined ? [{ slug: p.key.slice("places:".length), title: p.title, lat: p.lat, lng: p.lng }] : []));
  const unmapped = places.length - pins.length;
  const close = artifactsHref({ kind });
  // The list filtered to the contacts (no chat up): the list of everyone stays, the one picked is beside it.
  const contactsUp = kind === "contacts" && !chatShows(state) && !state.app && (!open || open.startsWith("contacts:"));
  const dated = kind === "events" || item?.kind === "events";
  const cal: CalEvent[] = items.flatMap((i) => (i.kind === "events" && i.start ? [{ slug: i.key.slice("events:".length), title: i.title, start: String(i.start), end: i.end ? String(i.end) : undefined }] : []));
  // Where the thing has the window and everything it takes to work on it.
  const focusHref = item?.href && isFocusPath(item.href) ? item.href : undefined;
  // A board is a place and a task is on it: their way to more room is the board (with the task open on it).
  const boardTo = item?.href && (item.kind === "boards" || item.kind === "tasks") ? item.href : undefined;
  // Beside a chat, or beside the contacts' list, the head there says whose place this is.
  const crumb = !chatShows(state) && !contactsUp && <PlaceCrumb />;
  const head = item && k && (
    <PaneHead before={crumb} icon={k.icon} hue={k.hue} kind={k.one} title={item.title}>
      {item.href &&
        (boardTo ? (
          <Button variant="quiet" size="sm" icon="view_kanban" href={boardTo} title={item.kind === "tasks" ? t("The board, with this task open on it") : t("The board: its columns")}>
            {t("Board")}
          </Button>
        ) : focusHref ? (
          // The thing at full width, at its own address: the room, its full tools, the chat narrow beside it. The same button there leads back.
          // Beside this chat here, beside it there; alone here, alone there (`widenFrom`): the width changes and nothing else.
          <AsIs>
            <Button
              variant="quiet"
              size="sm"
              icon="open_in_full"
              href={focusHref}
              // Beside a composer, the panel there is the composer too, as it is remembered.
              onClick={() => (chatShows(state) && !state.chatId ? widenFrom(undefined) : widenFrom(item.key, state.chatId))}
              title={WIDE[item.kind]?.[chatShows(state) ? 1 : 0]}
            >
              {t("Full width")}
            </Button>
          </AsIs>
        ) : (
          // A routine has no page of its own (it is edited right here): an agent's own leads to its agent.
          <Button variant="quiet" size="sm" icon="smart_toy" href={item.href} title={t("This routine is the agent's own: open the agent's profile")}>
            {t("Agent")}
          </Button>
        ))}
      {!chatShows(state) && (
        <Button variant="quiet" size="sm" icon="add_comment" href={artifactsHref({ kind, open, path: placeCompose(place) })} title={t("Start a chat about this: it stays open with the chat")}>
          {t("Chat")}
        </Button>
      )}
      {here && open && item.kind !== "chats" && (
        // thing-link: the tests link the thing to the chat, and take it off, by it.
        <Button
          variant="quiet"
          size="sm"
          icon={linked ? "keep" : "push_pin"}
          aria-pressed={linked}
          disabled={linked && isGiven(here, open)}
          className={cn("thing-link", linked && "text-accent")}
          onClick={() => void (linked ? unlink(here.id, open) : link(here.id, open))}
          title={
            !linked
              ? t("Link to this chat: one of the things it works on, kept with it")
              : isGiven(here, open)
                ? t("This chat is about it")
                : t("Linked to this chat: it comes back with it. Click to take it off")
          }
        >
          {linked ? t("Linked@@this thing, to the open chat") : t("Link@@verb")}
        </Button>
      )}
      {/* Closed, the thing stays the chat's: the button in the title row brings it back (in-context.tsx). */}
      <span className="contents" onClickCapture={() => state.chatId && closeBeside(state.chatId)}>
        <Button variant="quiet" size="sm" icon="close" href={close} aria-label={t("Close the preview")} />
      </span>
    </PaneHead>
  );
  // The list filtered to a kind that shows as one view (the places' map, the events' calendar) with none picked: the view names itself.
  const viewKind = !item && (mapped || dated) ? specOf(mapped ? "places" : "events") : undefined;
  const viewHead = viewKind && <PaneHead before={crumb} icon={viewKind.icon} hue={viewKind.hue} title={viewKind.label} />;
  return (
    <>
      <aside className="ctx artifact-preview" aria-label={t("Preview")} data-open={item?.key}>
        {dated ? (
          <>
            {head || viewHead}
            <div className={cn("flex min-h-0 flex-col p-3", item ? "h-[52%] flex-none" : "flex-1")}>
              <EventsCalendar events={cal} selected={item ? a : undefined} onPick={(slug) => navigate(artifactsHref({ kind, open: `events:${slug}` }))} />
            </div>
            {item ? (
              <div key={item.key} className="ctx-body ctx-embed border-t border-line">
                <EntityPage kind="events" slug={a} />
              </div>
            ) : (
              <p className="m-0 flex-none px-3 pb-3 text-sm text-fg-2">{t("Pick an event on the left or in the calendar to see its details.")}</p>
            )}
          </>
        ) : mapped ? (
          <>
            {head || viewHead}
            <div className={cn("flex min-h-0 flex-col gap-1.5 p-3", item ? "h-[48%] flex-none" : "flex-1")}>
              <PlacesMap places={pins} selected={item ? a : undefined} onPick={(slug) => navigate(artifactsHref({ kind, open: `places:${slug}` }))} />
              {(unmapped > 0 || (item && item.lat === undefined)) && (
                <p className="m-0 text-xs text-fg-2">
                  {item && item.lat === undefined ? t("This place has no coordinates yet: add latitude and longitude below to put it on the map.") : t("{unmapped} of {n} places have no coordinates and are not on the map.", { unmapped, n: places.length })}
                </p>
              )}
            </div>
            {item ? (
              <div key={item.key} className="ctx-body ctx-embed border-t border-line">
                <EntityPage kind="places" slug={a} />
              </div>
            ) : (
              <p className="m-0 flex-none px-3 pb-3 text-sm text-fg-2">{t("Pick a place on the left or a dot on the map to zoom in and see its details.")}</p>
            )}
          </>
        ) : contactsUp ? (
          // The Contacts tab: everyone on the left, and the one picked beside them — its details, to read and to edit.
          <div className="flex min-h-0 flex-1">
            <ContactsDirectory
              className={cn("flex-1", open && "max-[1000px]:hidden")}
              selected={open ? a : undefined}
              // In a project or with an agent: the place's contacts, as the list beside it has them.
              only={place.kind === "workspace" ? undefined : new Set(items.filter((i) => i.kind === "contacts").map((i) => i.key.slice("contacts:".length)))}
              hrefOf={(slug) => artifactsHref({ kind, open: `contacts:${slug}` })}
            />
            {open && (
              // contact-pane: the tests read the picked contact by it.
              <div className="contact-pane flex w-[46%] min-w-[380px] flex-none flex-col border-l border-line max-[1000px]:w-full max-[1000px]:min-w-0 max-[1000px]:border-0">
                {head}
                <div key={open} className="ctx-body ctx-embed">
                  <EntityPage kind="contacts" slug={a} />
                </div>
              </div>
            )}
          </div>
        ) : !item || !k ? (
          <EmptyState icon="preview" className="my-auto">
            {open && !loading ? t("That one is gone.") : t("Pick something on the left to see it here.")}
          </EmptyState>
        ) : (
          <>
            {head}
            {item.kind === "chats" ? null : item.kind === "vibeables" ? (
              <div className="ctx-body ctx-embed ctx-embed-vibe">
                <VibePane key={item.key} slug={a} />
              </div>
            ) : (
              <div key={item.key} className="ctx-body ctx-embed">
                <OpenHere.Provider value={openHere}>
                {item.kind === "workflows" && <WorkflowPreview slug={a} />}
                {item.kind === "runs" && <div className="p-3"><RunDetailView id={a} /></div>}
                {item.kind === "routines" && <RoutinePreview owner={a} id={b} onOpen={(key) => navigate(artifactsHref({ kind, open: key }), { replace: true })} />}
                {item.kind === "knowledge" && <BundlePreview name={a} />}
                {item.kind === "skills" && <SkillView name={a} />}
                {/* Beside a chat the clone needs no chat window of its own. */}
                {item.kind === "repos" && <RepoPage slug={a} embedded ask={!chatShows(state)} />}
                {item.kind === "presentations" && <DeckGlance project={a || undefined} name={b} />}
                {item.kind === "whiteboards" && <WhiteboardGlance project={a || undefined} name={b} />}
                {item.kind === "boards" && <BoardPreview project={a || undefined} board={b} kind={kind} href={artifactsHref} />}
                {/* Beside a chat the task is what that chat works on: no "work on this" of its own. */}
                {item.kind === "tasks" && <div className="p-3"><TaskPage project={a || undefined} board={b} task={c} embedded={state.talking} /></div>}
                {item.kind === "contacts" && <EntityPage kind={item.kind} slug={a} />}
                </OpenHere.Provider>
              </div>
            )}
          </>
        )}
      </aside>
    </>
  );
}

/** A workflow in the preview: its own view (request box, board, details, runs), its tab links kept in the column. */
function WorkflowPreview({ slug }: { slug: string }) {
  const [tab, setTab] = useState<WorkflowTab>("overview");
  const base = `/workflows/${enc(slug)}`;
  const take = (href: string) => {
    if (href !== base && !href.startsWith(`${base}/`)) return false;
    const sub = href.slice(base.length + 1);
    setTab(sub === "details" || sub === "runs" ? sub : "overview");
    return true;
  };
  return (
    <LocalNav.Provider value={take}>
      <WorkflowView key={slug} slug={slug} tab={tab} />
    </LocalNav.Provider>
  );
}

/** A board in the preview: its columns at a glance; a task's link opens the task right here, in the column. */
function BoardPreview({ project, board, kind, href: artifactsHref }: { project?: string; board: string; kind: Kind | "all"; href: HrefOf }) {
  const base = `${boardHref({ project, board })}/`;
  const take = (href: string) => {
    const task = href.startsWith(base) ? href.slice(base.length) : "";
    if (!task || task.includes("/") || task === "settings") return false;
    navigate(artifactsHref({ kind: kind === "boards" ? "all" : kind, open: `tasks:${project ?? ""}:${board}:${decodeURIComponent(task)}` }));
    return true;
  };
  return (
    <LocalNav.Provider value={take}>
      <BoardGlance project={project} board={board} />
    </LocalNav.Provider>
  );
}

/** A knowledge bundle in the preview: its own view, a concept link opening the concept in the column. */
function BundlePreview({ name }: { name: string }) {
  const [concept, setConcept] = useState<string | undefined>(undefined);
  const base = `/knowledge/${enc(name)}`;
  const take = (href: string) => {
    if (href !== base && !href.startsWith(`${base}/`)) return false;
    const rest = href.slice(base.length + 1);
    setConcept(rest ? rest.split("/").map(decodeURIComponent).join("/") : undefined);
    return true;
  };
  return (
    <LocalNav.Provider value={take}>
      <BundleView key={name} name={name} conceptId={concept} />
    </LocalNav.Provider>
  );
}
