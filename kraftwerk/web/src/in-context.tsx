import { useEffect, useRef, useSyncExternalStore } from "react";
import { useApi } from "./api";
import { TOUCHED_EVENT, VIBE_VIEW, closeBeside, isGiven, openOf, reopen, thingsOf, unlink, type Touched } from "./about";
import { kindOfKey, useArtifacts } from "./artifacts";
import { isContextView, isEntityKind, parsePlace, placeViewOf, usePlace } from "./place";
import { Icon, Link, PHONE, isColumnsPath, navigate } from "./shared";
import { cn, Dot, Eyebrow, IconButton, Popover } from "./ui";
import { t, tn } from "./i18n";

/**
 * What a chat has in context, and what is open beside it. The chat is the workpane; a thing — one of the chat's
 * (`about.ts`) or one opened for a look — shows in a panel beside it, and only once it is opened: from the list,
 * from a link in the conversation, or from the one button at the end of the title row, which names how many things
 * the chat works on and lists them (`InContext`). The panel is closed from its own head, or by picking the thing
 * that is open once more.
 *
 * They were tabs in the title row, one in front at a time, with a switch to put the chat and a thing side by side
 * (Lukas, 2026-12-16 and 2026-12-22): the chat and the place's views were tabs of the same strip as the things.
 * The place's info is its name in the bar, its files a button of the sidebar (rail.tsx).
 *
 * When the agent makes or changes a thing while the panel is closed, nothing moves: the button gets a dot, and the
 * thing's row one, until it is looked at. While the panel is open it follows what the agent touched last.
 */

/** Whether what a chat brings on its own (its last thing when it opens, its app when one is attached) shows at once: on a phone, where the columns are the bar's. Elsewhere the chat opens alone and its things are a press away. */
export const bringsAlong = (): boolean => window.matchMedia(PHONE).matches;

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
 * What the agent makes or changes in the chat that is on screen (`touched` in the chat's events). With the panel
 * closed the thing is marked and the chat stays as it is; with the panel open it shows the thing (Lukas,
 * 2026-12-08: always switch to what the agent touched last), and so does a phone, whose bar picks the column.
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
      // The panel is closed, or the place's files are up: a mark, and nothing moves.
      if (now.view || (!now.open && !bringsAlong())) return setUnseen(chatId, key, true);
      reopen(chatId);
      if (now.open !== open) navigate(now.href({ kind: now.kind, open }));
    };
    window.addEventListener(TOUCHED_EVENT, onTouched);
    return () => window.removeEventListener(TOUCHED_EVENT, onTouched);
  }, [chatId]);
  return null;
}

/* ---------- the button and its list ---------- */

/**
 * The things the open chat works on, behind one button at the end of the title row: how many there are, a dot when
 * the agent changed one that was not looked at since, and under it the list — each opens beside the chat, the one
 * that is open closes again. Nothing where the chat has no thing and none is open beside it.
 */
export function InContext() {
  const state = usePlace();
  const { chatId, kind, open, href } = state;
  const view = placeViewOf(state);
  const chat = useApi("chats.list", chatId ? {} : null)?.chats.find((c) => c.id === chatId);
  const { all } = useArtifacts(state.place);
  const marks = useUnseen(chatId);
  const linked = chat ? thingsOf(chat) : [];
  const openAs = (key: string): string => (chat ? openOf(chat, key) : key);
  // What is open without being the chat's: a thing picked from the list for a look, the browser a link opened, a project's app.
  // A contact, a place or an event picked while the list is filtered to its kind is part of that view: no row of its own.
  const among = !state.talking && !state.composing && !state.app && isEntityKind(kind) && !!open && open.startsWith(`${kind}:`);
  const looking = open && !among && !linked.some((k) => openAs(k) === open) ? open : !open && state.app ? VIBE_VIEW : undefined;
  const shown = view ? undefined : (open ?? (state.app ? VIBE_VIEW : undefined));
  const titleOf = (key: string): string =>
    key === "browser" ? t("Browser") : key === VIBE_VIEW ? (state.app ?? t("App")) : (all.find((i) => i.key === key)?.title ?? key.split(":").filter(Boolean).at(-1) ?? key);
  const iconOf = (key: string): string => (key === "browser" ? "language" : key === VIBE_VIEW ? "web" : (kindOfKey(key)?.icon ?? "draft"));

  // Looked at: the thing that is open loses its dot.
  const seen = linked.find((k) => openAs(k) === shown);
  useEffect(() => {
    if (chatId && seen) setUnseen(chatId, seen, false);
  }, [chatId, seen]);

  if (!chatId || (linked.length === 0 && !looking)) return null;
  const changed = linked.filter((k) => marks.has(k) && openAs(k) !== shown).length;
  const label = linked.length ? tn(linked.length, "{n} in context", "{n} in context", { n: linked.length }) : t("Open beside the chat");
  return (
    <Popover
      align="end"
      inBar
      closeOnMove
      className="w-[min(340px,calc(100vw-24px))]"
      trigger={({ open: up, toggle }) => (
        <button
          type="button"
          // in-context: the tests open the chat's things by it.
          className={cn(
            "in-context inline-flex h-7 flex-none cursor-pointer items-center gap-1.5 rounded-control border border-line bg-surface px-2 font-[inherit] text-xs font-medium text-fg-2 transition-colors hover:bg-surface-2 hover:text-fg",
            (up || shown) && "text-fg",
          )}
          aria-haspopup="menu"
          aria-expanded={up}
          aria-label={label}
          data-count={linked.length}
          title={t("What this chat works on: open one beside the chat")}
          onClick={toggle}
        >
          <Icon name="layers" fill={!!shown} className="ms-sm" />
          {/* The words where the row has the room; the number alone where it has not. */}
          <span className="max-[1360px]:hidden">{label}</span>
          {linked.length > 0 && <span className="tabular-nums min-[1361px]:hidden" aria-hidden>{linked.length}</span>}
          {/* in-context-mark: the agent made or changed one of them, and it was not looked at since. */}
          {changed > 0 && <span className="in-context-mark flex"><Dot tone="live" title={t("Changed since you looked")} /></span>}
          <Icon name="expand_more" className="ms-sm -mx-0.5" />
        </button>
      )}
    >
      {(close) => (
        <>
          <Eyebrow className="block px-2 pt-1 pb-1.5">{t("In this chat's context")}</Eyebrow>
          {linked.map((key) => {
            const o = openAs(key);
            const on = shown === o;
            const title = titleOf(key);
            return (
              <Row key={key} k={key} icon={iconOf(key)} title={title} sub={kindOfKey(key)?.one ?? t("Thing")} on={on} mark={marks.has(key) && !on} href={on ? href({ kind }) : href({ kind, open: o })} onPick={() => chatId && (on ? closeBeside(chatId) : reopen(chatId))}>
                {chat && !isGiven(chat, key) && (
                  <IconButton
                    size="sm"
                    icon="close"
                    label={t("Take {title} off this chat", { title })}
                    title={t("Take it off this chat (the thing itself stays)")}
                    className="mr-1 opacity-0 group-hover/thing:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
                    onClick={() => {
                      void unlink(chatId, key);
                      if (on) navigate(href({ kind }));
                      if (linked.length === 1 && !looking) close();
                    }}
                  />
                )}
              </Row>
            );
          })}
          {looking && (
            <Row
              k={looking}
              icon={iconOf(looking)}
              title={titleOf(looking)}
              sub={chat && !isContextView(looking) ? t("{kind} · open for a look, not linked to the chat", { kind: kindOfKey(looking)?.one ?? t("Thing") }) : (kindOfKey(looking)?.one ?? t("Open beside the chat"))}
              on
              looking
              href={href({ kind })}
              onPick={() => chatId && closeBeside(chatId)}
            />
          )}
        </>
      )}
    </Popover>
  );
}

/** One thing in the list: its kind's icon, its name, its kind under it; a link that opens it beside the chat, or closes it where it is the one open. */
function Row({ k, icon, title, sub, on, looking, mark, href, onPick, children }: { k: string; icon: string; title: string; sub: string; on: boolean; looking?: boolean; mark?: boolean; href: string; onPick?: () => void; children?: React.ReactNode }) {
  return (
    // data-thing: the tests find a thing's row by it.
    <div data-thing={k} data-on={on ? "" : undefined} data-looking={looking ? "" : undefined} className={cn("group/thing flex items-center rounded-md transition-colors hover:bg-surface-2", on && "bg-accent-soft text-on-accent-soft hover:bg-accent-soft")}>
      <Link href={href} role="menuitem" onClick={onPick} aria-current={on ? "true" : undefined} title={on ? t("{title} is open beside the chat: close it", { title }) : t("Open {title} beside the chat", { title })} className="flex min-w-0 flex-1 items-center gap-2.5 px-2 py-1.5 text-inherit no-underline">
        <Icon name={icon} fill={on} className="ms-sm flex-none" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className={cn("truncate text-sm", looking && "italic")}>{title}</span>
          <span className={cn("truncate text-2xs", on ? "opacity-80" : "text-fg-2")}>{sub}</span>
        </span>
        {mark && <span className="thing-mark flex"><Dot tone="live" title={t("Changed since you looked")} /></span>}
        {on && <Icon name="check" className="ms-sm flex-none" />}
      </Link>
      {children}
    </div>
  );
}
