import { useEffect, useRef, useSyncExternalStore } from "react";
import { useApi } from "./api";
import { TOUCHED_EVENT, VIBE_VIEW, closeBeside, isGiven, openOf, reopen, thingsOf, unlink, type Touched } from "./about";
import { kindOfKey, useArtifacts } from "./artifacts";
import { ENTITY_KINDS, FILES_KEY, OVERVIEW_KEY, isContextView, isEntityKind, paneOf, parsePlace, placeHome, placeViewOf, usePlace } from "./place";
import { Icon, Link, PHONE, isColumnsPath, navigate, useFeatures } from "./shared";
import { cn, Dot, IconButton } from "./ui";
import { kept } from "./storage";
import { t } from "./i18n";

/**
 * The workpane's tabs: one strip at the end of the title row for everything the workpane can show — the place's
 * info and its files, the chat, and one tab per thing the chat works on (`about.ts`) or that is open for a look.
 * One of them is in front and has the workpane's whole width (Lukas, 2026-12-16: tabs instead of a left and a
 * right half). The location says which: `view=` a view of the place, `open=` the thing, and `front=chat` the chat
 * while a thing stays open behind it (`paneOf` in place.tsx).
 *
 * Side by side is still there, as a choice kept in this browser (`useSplit`): the strip's last button puts the
 * chat and the open thing next to each other, as the workpane was before. Then both their tabs are lit, the
 * chat's tab closes the side and a thing's tab opens it there.
 *
 * When the agent makes or changes a thing while its chat is in front, nothing moves: the thing's tab gets a dot
 * until it is looked at. Side by side, the side shows the thing at once, as it did.
 */

/* ---------- side by side: a choice per browser ---------- */

const SPLIT = "kw-workpane-split";
const SPLIT_CHANGED = "kw-workpane-split-changed";

function readSplit(): boolean {
  return kept.get(SPLIT) === "1";
}

function setSplit(on: boolean): void {
  if (on) kept.set(SPLIT, "1");
  else kept.set(SPLIT, null);
  window.dispatchEvent(new Event(SPLIT_CHANGED));
}

const onSplit = (fn: () => void): (() => void) => {
  window.addEventListener(SPLIT_CHANGED, fn);
  window.addEventListener("storage", fn);
  return () => {
    window.removeEventListener(SPLIT_CHANGED, fn);
    window.removeEventListener("storage", fn);
  };
};

/** Whether the chat and the thing that is open show side by side instead of as tabs. */
export function useSplit(): boolean {
  return useSyncExternalStore(onSplit, readSplit);
}

/** Whether what a chat brings on its own (its last thing when it opens, its app when one is attached) shows at once: side by side, and on a phone, where the columns are the bar's. With tabs the chat stays in front. */
export const bringsAlong = (): boolean => readSplit() || window.matchMedia(PHONE).matches;

/* ---------- touched and not looked at yet: per chat, until the page is left ---------- */

const NONE: ReadonlySet<string> = new Set();
const unseen = new Map<string, ReadonlySet<string>>();
const watchers = new Set<() => void>();

function setUnseen(chatId: string, key: string, on: boolean): void {
  const had = unseen.get(chatId) ?? NONE;
  if (had.has(key) === on) return;
  const next = new Set(had);
  if (on) next.add(key);
  else next.delete(key);
  unseen.set(chatId, next);
  for (const fn of watchers) fn();
}

function useUnseen(chatId?: string): ReadonlySet<string> {
  return useSyncExternalStore(
    (fn) => {
      watchers.add(fn);
      return () => void watchers.delete(fn);
    },
    () => (chatId ? (unseen.get(chatId) ?? NONE) : NONE),
  );
}

/**
 * What the agent makes or changes in the chat that is on screen (`touched` in the chat's events). With tabs the
 * thing's tab is marked and the chat stays where it is; side by side the thing shows beside the chat (Lukas,
 * 2026-12-08: always switch to what the agent touched last) — unless the place's info or files are up.
 */
export function ChatWatch({ chatId }: { chatId: string }) {
  const chat = useApi("chats.list", {})?.chats.find((c) => c.id === chatId);
  // Read when the event arrives: the listener is bound once per chat.
  const app = useRef(chat?.vibeable);
  app.current = chat?.vibeable;
  useEffect(() => {
    const onTouched = (e: Event) => {
      const { chatId: id, things } = (e as CustomEvent<Touched>).detail;
      const key = things.at(-1);
      const hash = window.location.hash.slice(1) || "/";
      // Under a page or a modal the columns keep their place.
      if (id !== chatId || !key || !isColumnsPath(hash)) return;
      const now = parsePlace(hash);
      if (now.chatId !== chatId) return;
      const open = openOf({ vibeable: app.current }, key);
      if (!bringsAlong()) {
        if (now.view || now.open !== open || now.front === "chat") setUnseen(chatId, key, true);
        return;
      }
      // On the place's info or files the user is elsewhere.
      if (now.view) return;
      reopen(chatId);
      if (now.open !== open) navigate(now.href({ kind: now.kind, open }));
    };
    window.addEventListener(TOUCHED_EVENT, onTouched);
    return () => window.removeEventListener(TOUCHED_EVENT, onTouched);
  }, [chatId]);
  return null;
}

/* ---------- the strip ---------- */

const TAB = "group/tab flex h-7 flex-none items-center rounded-md text-xs transition-colors";
const TAB_ON = "bg-surface font-medium text-fg shadow-sm";
const TAB_OFF = "text-fg-2 hover:text-fg";
const TAB_LINK = "flex h-full min-w-0 items-center gap-1.5 rounded-md px-2 text-inherit no-underline";

export function WorkpaneTabs() {
  const state = usePlace();
  const { place, chatId, kind, open, href, talking, composing } = state;
  const split = useSplit();
  const view = placeViewOf(state);
  const shows = paneOf(state, split);
  const chat = useApi("chats.list", chatId ? {} : null)?.chats.find((c) => c.id === chatId);
  // With nothing open the info starts with the place's composer: its tab leads to the place as it starts.
  const features = useFeatures();
  const hasChat = talking || composing;
  // The contacts, the places and the events have a tab beside Files: the list filtered to the kind, and its view in the workpane.
  const among = !hasChat && !state.app && isEntityKind(kind) && (!open || open.startsWith(`${kind}:`)) ? kind : undefined;
  const kept = talking || composing || !!open || !!state.app || isEntityKind(kind);
  // Away from one of them the list is everything again, and what was picked there is left.
  const keep = among ? {} : { kind, open, front: state.front === "chat" };
  const views = [
    {
      id: OVERVIEW_KEY,
      label: place.kind === "workspace" ? t("Overview") : place.kind === "project" ? t("Project info") : t("Agent info"),
      icon: "info",
      on: view === OVERVIEW_KEY,
      href: among ? href({}) : !kept && !state.view ? href({ kind }) : href({ ...keep, view: OVERVIEW_KEY }),
    },
    { id: FILES_KEY, label: t("Files"), icon: "folder_open", on: view === FILES_KEY, href: href({ ...keep, view: FILES_KEY }) },
    ...ENTITY_KINDS.filter((k) => features[k]).map((k) => ({
      id: k,
      label: kindOfKey(`${k}:`)?.label ?? k,
      icon: kindOfKey(`${k}:`)?.icon ?? "draft",
      on: !view && among === k,
      // From a chat too: the place's own, with the list filtered to the kind.
      href: href({ kind: k, path: placeHome(place) }),
    })),
  ];
  // What follows the views in the row: the chat, and the things that are open.
  const more = hasChat || !!state.app || (!!open && !among);
  const chatOn = !view && shows !== "thing";
  // Side by side the chat's tab closes the side; as a tab it comes to the front and what is open keeps its tab.
  const chatHref = !view && split ? href({ kind }) : href({ kind, open, front: !!open });
  const live = chat?.awaitingApproval ? "waiting" : chat?.busy ? "working" : undefined;
  // Many tabs scroll in the row: the one in front is in sight.
  const strip = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = strip.current;
    const on = el?.querySelector<HTMLElement>("[data-thing][data-on], :scope > a[aria-current]");
    if (!el || !on) return;
    const [a, b] = [on.offsetLeft - el.offsetLeft, on.offsetLeft - el.offsetLeft + on.offsetWidth];
    if (a < el.scrollLeft) el.scrollLeft = a;
    else if (b > el.scrollLeft + el.clientWidth) el.scrollLeft = b - el.clientWidth;
  });
  return (
    <>
      {/* place-views: the tests switch what the workpane shows by it. */}
      <nav ref={strip} className="place-views flex min-w-0 items-center gap-0.5 overflow-x-auto rounded-control bg-surface-2 p-0.5 [scrollbar-width:none]" aria-label={t("What the workpane shows")}>
        {views.map((v) => (
          <Link key={v.id} href={v.href} data-tab={v.id} aria-current={v.on ? "true" : undefined} title={v.label} className={cn(TAB, TAB_LINK, v.on ? TAB_ON : TAB_OFF)}>
            <Icon name={v.icon} fill={v.on} className="ms-sm" />
            <span className="max-[1360px]:sr-only">{v.label}</span>
          </Link>
        ))}
        {more && <span aria-hidden className="mx-1 h-4 w-px flex-none bg-line" />}
        {hasChat && (
          <Link
            href={chatHref}
            data-tab="chat"
            aria-current={chatOn ? "true" : undefined}
            title={talking ? (split && chatOn && shows === "both" ? t("The chat alone: close what is beside it") : t("The chat")) : t("The new chat")}
            className={cn(TAB, TAB_LINK, chatOn ? TAB_ON : TAB_OFF)}
            onClick={() => chatId && split && !view && closeBeside(chatId)}
          >
            <Icon name="forum" fill={chatOn} className="ms-sm" />
            <span className="max-[1360px]:sr-only">{talking ? t("Chat") : t("New chat")}</span>
            {/* tab-live: what goes on in the chat while another tab is in front. */}
            {live && !chatOn && <span className="tab-live flex" data-live={live}><Dot tone={live === "waiting" ? "bad" : "working"} title={live === "waiting" ? t("Waits for you") : t("Working")} /></span>}
          </Link>
        )}
        {(chatId || kept) && <ThingTabs split={split} />}
      </nav>
      {/* Only where there is something to put beside the chat. */}
      {hasChat && (!!open || !!state.app || (!!chat && thingsOf(chat).length > 0)) && (
        // split-toggle: the tests put the chat and the thing side by side by it.
        <IconButton
          size="sm"
          icon="vertical_split"
          className={cn("split-toggle phone:hidden", split && "bg-surface-2 text-accent")}
          aria-pressed={split}
          label={split ? t("Side by side: the chat and what is open next to each other. Click for tabs") : t("Tabs: one at a time. Click to put the chat and what is open side by side")}
          onClick={() => setSplit(!split)}
        />
      )}
    </>
  );
}

/** A tab per thing: the chat's own (the one worked on last is last), then what is open for a look. */
function ThingTabs({ split }: { split: boolean }) {
  const state = usePlace();
  const { chatId, kind, open, href } = state;
  const view = placeViewOf(state);
  const shows = paneOf(state, split);
  const chat = useApi("chats.list", chatId ? {} : null)?.chats.find((c) => c.id === chatId);
  const { all } = useArtifacts(state.place);
  const marks = useUnseen(chatId);
  const linked = chat ? thingsOf(chat) : [];
  const openAs = (key: string): string => (chat ? openOf(chat, key) : key);
  // What is open without being the chat's: a thing picked from the list for a look, the browser a link opened, a project's app.
  // A contact, a place or an event picked under its kind's tab is part of that tab (the map with the place's details): no tab of its own.
  const among = !state.talking && !state.composing && !state.app && isEntityKind(kind) && !!open && open.startsWith(`${kind}:`);
  const looking = open && !among && !linked.some((k) => openAs(k) === open) ? open : !open && state.app ? VIBE_VIEW : undefined;
  const front = (o: string): boolean => !view && shows !== "chat" && (open ?? (state.app ? VIBE_VIEW : undefined)) === o;
  const titleOf = (key: string): string =>
    key === "browser" ? t("Browser") : key === VIBE_VIEW ? (state.app ?? t("App")) : (all.find((i) => i.key === key)?.title ?? key.split(":").filter(Boolean).at(-1) ?? key);
  const iconOf = (key: string): string => (key === "browser" ? "language" : key === VIBE_VIEW ? "web" : (kindOfKey(key)?.icon ?? "draft"));

  // Looked at: the tab that is in front loses its dot.
  const seen = linked.find((k) => front(openAs(k)));
  useEffect(() => {
    if (chatId && seen) setUnseen(chatId, seen, false);
  }, [chatId, seen]);

  return (
    <>
      {linked.map((key) => {
        const o = openAs(key);
        const on = front(o);
        const title = titleOf(key);
        return (
          <Tab key={key} k={key} icon={iconOf(key)} title={title} on={on} kindName={kindOfKey(key)?.one} mark={marks.has(key) && !on} href={href({ kind, open: o })} onOpen={() => chatId && split && reopen(chatId)}>
            {chat && chatId && !isGiven(chat, key) && (
              <TabClose
                label={t("Close {title}: take it off this chat", { title })}
                title={t("Close: take it off this chat (the thing itself stays)")}
                onClick={() => {
                  void unlink(chatId, key);
                  if (open === o) navigate(href({ kind }));
                }}
              />
            )}
          </Tab>
        );
      })}
      {looking && (
        <Tab k={looking} icon={iconOf(looking)} title={titleOf(looking)} on={front(looking)} looking={!!chat && !isContextView(looking)} kindName={kindOfKey(looking)?.one} href={state.app && !open ? state.location : href({ kind, open: looking })}>
          <TabClose
            label={t("Close {title}", { title: titleOf(looking) })}
            title={t("Close")}
            onClick={() => {
              if (chatId && split) closeBeside(chatId);
              navigate(href({ kind }));
            }}
          />
        </Tab>
      )}
    </>
  );
}

/** One thing as a tab: its kind's icon and its name; a link that brings it to the front (side by side: beside the chat). */
function Tab({ k, icon, title, on, looking, mark, kindName, href, onOpen, children }: { k: string; icon: string; title: string; on: boolean; looking?: boolean; mark?: boolean; kindName?: string; href: string; onOpen?: () => void; children?: React.ReactNode }) {
  return (
    // data-thing: the tests find a thing's tab by it.
    <span data-thing={k} data-on={on ? "" : undefined} data-looking={looking ? "" : undefined} className={cn(TAB, on ? TAB_ON : TAB_OFF, looking && "italic")}>
      <Link href={href} onClick={onOpen} aria-current={on ? "true" : undefined} title={looking ? t("{kind} · {title} · open for a look, not linked to the chat", { kind: kindName ?? t("Thing"), title }) : t("{kind} · {title}", { kind: kindName ?? t("Thing"), title })} className={cn(TAB_LINK, children ? "pr-1" : "")}>
        <Icon name={icon} fill={on} className="ms-sm" />
        <span className="max-w-[18ch] truncate">{title}</span>
        {/* tab-mark: the agent made or changed it, and it was not looked at since. */}
        {mark && <span className="tab-mark flex"><Dot tone="live" title={t("Changed since you looked")} /></span>}
      </Link>
      {children}
    </span>
  );
}

function TabClose({ label, title, onClick }: { label: string; title: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={title}
      onClick={onClick}
      className="mr-1 grid size-4 flex-none cursor-pointer place-items-center rounded-full border-0 bg-transparent p-0 text-fg-2 opacity-0 hover:bg-surface-2 hover:text-fg focus-visible:opacity-100 group-hover/tab:opacity-100 group-data-[on]/tab:opacity-100 pointer-coarse:opacity-100"
    >
      <Icon name="close" className="text-[13px]" />
    </button>
  );
}
