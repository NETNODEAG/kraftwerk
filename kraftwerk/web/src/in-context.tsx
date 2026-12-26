import { useEffect, useSyncExternalStore } from "react";
import { api, useApi } from "./api";
import { TOUCHED_EVENT, isGiven, link, ownApp, thingsOf, unlink, type Touched } from "./about";
import { chatAlone } from "./dashboard";
import { kindOfKey, useArtifacts } from "./artifacts";
import { Icon, Link, chatFilesKey, thingHref, thingOn } from "./shared";
import { COLUMNS_KEY } from "./place";
import { keptInTab } from "./storage";
import { cn, Dot, Eyebrow, IconButton, Popover } from "./ui";
import { t, tn } from "./i18n";

/**
 * What a chat has in context: the things it works on (`about.ts`), behind the one button at the end of the chat's
 * head — alone in the workpane (chat-head.tsx), or beside a thing (`AgentChat` in focus-page.tsx). It says how many
 * there are and lists them (`InContext`); each leads to its own page, with this chat beside it.
 *
 * They were tabs in the title row, then one of them in a panel beside the chat (Lukas, 2026-12-16 and 2026-12-22):
 * which chat a thing was beside was not always the right one.
 *
 * When the agent makes or changes a thing, nothing moves: the button gets a dot, and the thing's row one, until it
 * is looked at.
 */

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

/** A chat's files are one thing of it: its key stands for every file key, where the last of them was. */
function grouped(keys: string[], chatId: string): string[] {
  const out = new Map<string, true>();
  for (const k of keys) {
    const g = k.startsWith("files:") ? chatFilesKey(chatId) : k;
    out.delete(g);
    out.set(g, true);
  }
  return [...out.keys()];
}

/** What the agent makes or changes in the chat that is on screen (`touched` in the chat's events) is marked, unless it is what is looked at. */
export function ChatWatch({ chatId }: { chatId: string }) {
  useEffect(() => {
    const onTouched = (e: Event) => {
      const { chatId: id, things } = (e as CustomEvent<Touched>).detail;
      const key = grouped(things, chatId).at(-1);
      if (id === chatId && key && thingOn(window.location.hash.slice(1)) !== key) setUnseen(chatId, key, true);
    };
    window.addEventListener(TOUCHED_EVENT, onTouched);
    return () => window.removeEventListener(TOUCHED_EVENT, onTouched);
  }, [chatId]);
  return null;
}

/* ---------- the button and its list ---------- */

/**
 * The things a chat works on, behind one button: how many there are, a dot when the agent changed one that was not
 * looked at since, and under it the list. `shown` is the thing the chat is beside: its row is the current one, and
 * where it is not one of the chat's things yet, its row links it. A press on the current row closes the thing: the
 * chat alone, which keeps it in context. Nothing where there is nothing to list.
 */
export function InContext({ chatId, shown }: { chatId: string; shown?: string }) {
  const chat = useApi("chats.list", {})?.chats.find((c) => c.id === chatId);
  const { all } = useArtifacts({ kind: "workspace" });
  const marks = useUnseen(chatId);
  const files = chat ? thingsOf(chat).filter((k) => k.startsWith("files:")) : [];
  const linked = chat ? grouped(thingsOf(chat), chatId) : [];
  const looking = chat && shown && !linked.includes(shown) ? shown : undefined;
  const titleOf = (key: string): string => all.find((i) => i.key === key)?.title ?? (key.startsWith("chatfiles:") ? t("Files") : undefined) ?? key.split(":").filter(Boolean).at(-1) ?? key;

  // Looked at: the thing that is open loses its dot.
  useEffect(() => {
    if (shown) setUnseen(chatId, shown, false);
  }, [chatId, shown]);

  if (linked.length === 0 && !looking) return null;
  const hrefOf = (key: string): string => (key === shown ? chatAlone(chatId, keptInTab.get(COLUMNS_KEY) ?? "/", chat) : thingHref(key, chatId));
  const changed = linked.filter((k) => marks.has(k) && k !== shown).length;
  const label = tn(linked.length, "{n} in context", "{n} in context", { n: linked.length });
  return (
    <Popover
      align="end"
      closeOnMove
      // As wide as a phone's chat column leaves it: the list opens inside the pane.
      className="w-[min(300px,calc(100vw-72px))]"
      trigger={({ open: up, toggle }) => (
        <button
          type="button"
          // in-context: the tests open the chat's things by it.
          className={cn(
            "in-context inline-flex h-7 flex-none cursor-pointer items-center gap-1.5 rounded-control border border-line bg-surface px-2 font-[inherit] text-xs font-medium text-fg-2 transition-colors hover:bg-surface-2 hover:text-fg",
            up && "text-fg",
          )}
          aria-haspopup="menu"
          aria-expanded={up}
          aria-label={label}
          data-count={linked.length}
          title={t("What this chat works on")}
          onClick={toggle}
        >
          <Icon name="layers" className="ms-sm" />
          {/* Beside a thing there is little room: the number alone. */}
          <span className="whitespace-nowrap">{shown ? linked.length : label}</span>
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
            const title = titleOf(key);
            const app = !!chat && key === ownApp(chat);
            return (
              <Row key={key} k={key} title={title} sub={key.startsWith("chatfiles:") ? tn(files.length, "{n} file", "{n} files") : (kindOfKey(key)?.one ?? t("Thing"))} on={key === shown} mark={marks.has(key) && key !== shown} href={hrefOf(key)}>
                {chat && (app || !isGiven(chat, key)) && (
                  <IconButton
                    size="sm"
                    icon="close"
                    label={t("Take {title} off this chat", { title })}
                    title={app && chat.busy ? t("The agent is working in the app — take it off when the turn is done") : t("Take it off this chat (the thing itself stays)")}
                    disabled={app && chat.busy}
                    className="mr-1 opacity-0 group-hover/thing:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
                    onClick={() => {
                      // Without its app the agent is back in the folder it started in.
                      void (app ? api.request("chats.setVibeable", { id: chatId, body: { slug: null } }).catch(() => null)  : key.startsWith("chatfiles:") ? files.reduce<Promise<unknown>>((one, f) => one.then(() => unlink(chatId, f)), Promise.resolve()) : unlink(chatId, key));
                      if (linked.length === 1 && !looking) close();
                    }}
                  />
                )}
              </Row>
            );
          })}
          {looking && (
            <Row k={looking} title={titleOf(looking)} sub={t("{kind} · open for a look, not linked to the chat", { kind: kindOfKey(looking)?.one ?? t("Thing") })} on looking href={hrefOf(looking)}>
              {/* thing-link: the tests link the thing to the chat by it. */}
              <IconButton size="sm" icon="push_pin" label={t("Link {title} to the chat", { title: titleOf(looking) })} title={t("Link to this chat: one of the things it works on, kept with it")} className="thing-link mr-1" onClick={() => void link(chatId, looking)} />
            </Row>
          )}
        </>
      )}
    </Popover>
  );
}

/** One thing in the list: its kind's icon, its name, its kind under it; a link to its page, or away from it while it is open (`on`). */
function Row({ k, title, sub, on, looking, mark, href, children }: { k: string; title: string; sub: string; on: boolean; looking?: boolean; mark?: boolean; href: string; children?: React.ReactNode }) {
  return (
    // data-thing: the tests find a thing's row by it.
    <div data-thing={k} data-looking={looking ? "" : undefined} className={cn("group/thing flex items-center rounded-md transition-colors hover:bg-surface-2", on && "bg-accent-soft text-on-accent-soft hover:bg-accent-soft")}>
      <Link href={href} role="menuitem" aria-current={on ? "true" : undefined} title={on ? t("Close context panel") : t("Open {title}, with this chat beside it", { title })} className="flex min-w-0 flex-1 items-center gap-2.5 px-2 py-1.5 text-inherit no-underline">
        <Icon name={kindOfKey(k)?.icon ?? "draft"} fill={on} className="ms-sm flex-none" />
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
