import { createContext, useContext, useEffect, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { api, useApi } from "./api";
import { link, thingsOf } from "./about";
import { columnsChat } from "./place";
import { ChatThread } from "./chat";
import { ChatCard, OpenHere, chatIdOf, startChat } from "./chat-card";
import { RALV, useOwner, useStartSettings, WhoPicker } from "./start-settings";
import { chatHref } from "./dashboard";
import { ChatWatch, InContext } from "./in-context";
import { Icon, Link, PHONE, PROJECT_ASSISTANT, bringChat, broughtChat, useHashPath, useMedia } from "./shared";
import { SplitHandle, readChatW, keepChatW } from "./split-handle";
import type { ChatMeta } from "./types";
import { Button, EmptyState, IconButton, Loading, cn } from "./ui";
import { kept } from "./storage";
import { t } from "./i18n";
import { useDraft } from "./drafts";

/**
 * A thing's page ("focus" in the code): the thing, and the chat about it
 * narrow beside it, in the workpane with the sidebar where it always is.
 * Every thing's own address (`focusOf` in shared.tsx) is this frame around
 * the thing's own view — an app, a deck, a workflow, a run, a knowledge
 * bundle, a skill, a routine, a repository, a contact — under `FocusBar`,
 * which names it, leads back and carries the frame's "chat" switch
 * (`FOCUS_TOOLS`).
 *
 * The chat is the one the thing was opened from (`broughtChat`), else the
 * one that works on the thing (`about.ts`: its app, task, run or bundle, or
 * a thing linked to it): the chat open in the columns if it is one of them,
 * else the one used last. With none yet, the panel is a composer that starts
 * one and links it to the thing; a page with a chat window of its own (a
 * task's "work on this", a bundle's "ask") shows that window there instead
 * (`FocusComposer`). A chat started anywhere on the page (`useOpen`) opens
 * in the panel too. Whether the panel shows is remembered per kind of thing;
 * a chat that was brought along shows in any case.
 */

/** The slot in the thing's head where the page puts its switches. */
export const FOCUS_TOOLS = "kw-focus-tools";

const FOLD_KEY = "kw-focus-chat";
const folds = (): Record<string, boolean> => {
  return kept.json(FOLD_KEY, {}) as Record<string, boolean>;
};

/** The chat beside a thing in focus mode: which one, and whether its panel shows. */
export interface FocusChat {
  /** The chat shown; none while one is being written or there is none yet. */
  id?: string;
  /** Still finding out whether the thing has a chat. */
  loading: boolean;
  open: boolean;
  setOpen: (open: boolean) => void;
  /** Show this chat (one started a moment ago), or `null` for the composer of a new one. */
  pick: (id: string | null) => void;
}

/** The chat that works on `thing` (its list key), of the ones given: the one open in the columns, else the one used last. */
function chatAbout(thing: string, chats: ChatMeta[]): string | undefined {
  const about = [...chats].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).filter((c) => thingsOf(c).includes(thing));
  const inColumns = columnsChat();
  return (about.find((c) => c.id === inColumns) ?? about[0])?.id;
}

/** The same, asked for now: for a page that sends to the thing's chat before the chats were read. */
export async function findChatAbout(thing: string): Promise<string | undefined> {
  const chats = await api.call("chats.list").catch(() => null);
  return chats ? chatAbout(thing, chats.chats) : undefined;
}

/** The chat beside `thing` (its list key) — the one it was opened from, else the one that works on it — and the panel's fold, remembered per kind. */
export function useFocusChat(thing: string): FocusChat {
  const kind = thing.slice(0, thing.indexOf(":"));
  const from = broughtChat(useHashPath());
  const chats = useApi("chats.list", {}, { interval: 15_000 });
  // What was picked and folded here holds for this thing, opened this way: the next one starts over.
  const at = `${thing} ${from ?? ""}`;
  // null: a new one is being written; an id: the one started or picked here.
  const [picked, setPicked] = useState<{ at: string; id: string | null }>();
  const [fold, setFold] = useState<{ at: string; open: boolean }>();
  const mine = picked?.at === at ? picked.id : undefined;
  return {
    id: mine === undefined ? (from ?? chatAbout(thing, chats?.chats ?? [])) : (mine ?? undefined),
    loading: mine === undefined && !from && !chats,
    open: fold?.at === at ? fold.open : !!from || folds()[kind] !== false,
    setOpen: (open) => {
      setFold({ at, open });
      kept.setJson(FOLD_KEY, { ...folds(), [kind]: open });
    },
    pick: (id) => {
      setPicked({ at, id });
      if (id) setFold({ at, open: true });
    },
  };
}

/** The shell's column for the chat beside a thing (app.tsx). */
export const ChatColumn = createContext<HTMLElement | null>(null);

/* The chat that shows beside the thing, for the thing's head (`FocusBar`), which is a sibling above the page: closing the thing leaves that chat. */
let beside: string | undefined;
const besideWatchers = new Set<() => void>();
function setBeside(id: string | undefined): void {
  if (beside === id) return;
  beside = id;
  for (const fn of besideWatchers) fn();
}

/** The chat that shows beside the thing on its page; none while its panel is hidden or on its composer. */
export const useChatBeside = (): string | undefined =>
  useSyncExternalStore(
    (fn) => {
      besideWatchers.add(fn);
      return () => void besideWatchers.delete(fn);
    },
    () => beside,
  );

/** Where the page's own chat window goes while the panel is on its composer, and whether the panel shows; absent outside a thing's page. */
const Composer = createContext<{ slot: HTMLElement | null; open: boolean } | null>(null);

/** Whether this renders inside a thing's page. */
export const useFocused = (): boolean => useContext(Composer) !== null;

/**
 * A page's own "start a chat" window (a task's "work on this", a bundle's
 * "ask this bundle"): on a thing's page it is the chat panel's composer, shown
 * there while the panel has no chat up; with the panel hidden, and anywhere
 * else, it stays where the page put it.
 */
export function FocusComposer({ children }: { children: ReactNode }) {
  const focus = useContext(Composer);
  if (!focus || !focus.open) return <>{children}</>;
  return focus.slot ? createPortal(children, focus.slot) : null;
}

export interface FocusFrameProps {
  /** The thing's list key (`workflows:<slug>`, `tasks:<project>:<board>:<task>`). */
  thing: string;
  /** Names the thing's region ("Workflow ask"). */
  label: string;
  /** The thing's own view. */
  children: ReactNode;
  className?: string;
  /** The project the thing belongs to: a chat started here is filed there, with its assistant. */
  project?: string;
  /** Told to the agent ahead of the first message: what this chat is about and where it is. */
  about?: string;
  /** Start the chat another way (an app's, a run's, a deck's); answers the chat's id. Without it: a chat with the agent picked, else the project's assistant, else Ralv. */
  start?: (text: string, files: File[]) => Promise<string>;
  /** The composer's own controls, with `start` (an app's harness). */
  controls?: ReactNode;
  /** The page brings the composer itself (`FocusComposer`). */
  own?: boolean;
  /** The chat records the thing itself (an app's chat has it attached): nothing more is linked. */
  linked?: boolean;
  /** One line beside "Agent" in the panel's head. */
  hint?: string;
  /** What the panel says while there is no chat. */
  empty?: ReactNode;
  placeholder?: string;
  /** Names the composer's field. */
  inputLabel?: string;
  /** The thing needs the chat's width for now (a panel beside a slide): the chat is put away, and asking for it calls this. */
  instead?: () => void;
  /** Wraps the thread (an app's chat brings no pane of its own here). */
  wrap?: (thread: ReactNode) => ReactNode;
}

/** A focus page around a thing: `FocusFrame` with the thing's chat looked up. */
export function FocusPage(props: Omit<FocusFrameProps, "chat">) {
  const chat = useFocusChat(props.thing);
  return <FocusFrame {...props} chat={chat} />;
}

/**
 * The chat about a thing, as a panel: the thread of the chat that works on it, or — with none yet — what the
 * panel says and a composer that starts one and links it to the thing. Beside a thing on its page
 * (`FocusFrame`), and beside a board's columns (boards.tsx), which is a place.
 */
export function AgentChat({
  thing,
  chat,
  project,
  about,
  start,
  controls,
  own,
  linked,
  hint,
  empty,
  placeholder,
  inputLabel,
  wrap,
  onSlot,
  onClose,
}: Omit<FocusFrameProps, "label" | "children" | "className"> & {
  chat: FocusChat;
  /** Where a page's own composer lands (`own`). */
  onSlot?: (el: HTMLElement | null) => void;
  /** Puts the panel away; none where it cannot be (a phone, whose bar picks the column). */
  onClose?: () => void;
}) {
  const agents = useApi("agents.list", start || own ? null : {}, { interval: 30_000 });
  const [who, setWho] = useState("");
  const on = useStartSettings(useOwner(who || undefined, project));
  const [ask, setAsk] = useDraft(thing);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const begin = async (files: File[]) => {
    setBusy(true);
    setError("");
    try {
      let id: string;
      if (start) id = await start(ask, files);
      else {
        const said = ask.trim();
        const r = await startChat({ who: who || undefined, project, harness: on.harness, config: on.config, text: said && about ? `${about}\n\n${said}` : said, files });
        if ("error" in r) throw new Error(r.error);
        id = r.id;
      }
      // From now on the chat works on it, and is the thing's chat wherever it is opened.
      if (!linked) void link(id, thing);
      chat.pick(id);
      setAsk("");
    } catch (err) {
      setError((err as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const roster = (agents?.agents ?? []).filter((a) => !a.archived);
  const thread = chat.id ? <ChatThread key={chat.id} id={chat.id} /> : null;
  // Which conversation this is, by its name: the thing's own, or the one it was opened from. The name leads to it alone.
  const meta = useApi("chats.list", chat.id ? {} : null)?.chats.find((c) => c.id === chat.id);
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden" onClickCapture={(e) => bringChat(e, chat.id)}>
      {chat.id && <ChatWatch key={chat.id} chatId={chat.id} />}
      {/* chat-panel-head: the tests read which chat is beside the thing by it. */}
      <div className="chat-panel-head flex min-h-11 flex-none items-center gap-2 border-b border-line px-3 py-1.5 text-sm">
        <Icon name="forum" className="ms-sm flex-none text-fg-2" />
        {meta ? (
          <Link href={chatHref(meta)} className="min-w-0 truncate font-semibold text-fg no-underline hover:text-accent" title={t("{title}: open the chat alone", { title: meta.title || t("New chat") })}>
            {meta.title || t("New chat")}
          </Link>
        ) : (
          <span className="flex-none font-semibold">{t("Agent")}</span>
        )}
        {hint && !meta && <span className="min-w-0 truncate text-xs text-fg-2">{hint}</span>}
        <span className="flex-1" />
        {chat.id && (
          <span className="flex flex-none">
            <InContext chatId={chat.id} shown={thing} />
          </span>
        )}
        {chat.id && <IconButton icon="add_comment" label={t("New chat")} size="sm" onClick={() => chat.pick(null)} />}
        {onClose && <IconButton icon="close" label={t("Hide the chat")} size="sm" onClick={onClose} />}
      </div>
      {chat.loading ? (
        <Loading />
      ) : thread ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-4 pb-3">{wrap ? wrap(thread) : thread}</div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col justify-end gap-3 overflow-y-auto p-3">
          <EmptyState icon="auto_awesome" className="my-auto">
            {empty ?? t("Say what to do with it: the agent works on it and you watch it change beside the chat.")}
          </EmptyState>
          {own ? (
            // focus-composer: where the page's own chat window lands (FocusComposer).
            <div ref={onSlot} className="focus-composer flex flex-none flex-col" />
          ) : (
            <ChatCard
              label={t("Chat about this")}
              className="flex-none"
              value={ask}
              onChange={setAsk}
              minRows={2}
              inputLabel={inputLabel ?? t("What to do with it")}
              placeholder={placeholder ?? t("Say what to do or change (optional)")}
              onSend={begin}
              sendLabel={t("Start chat")}
              busy={busy}
              disabled={busy}
              error={error}
              skills
              attach
              who={start ? undefined : who}
              onWho={start ? undefined : (slug) => roster.some((a) => a.slug === slug) && setWho(slug)}
              controls={start ? controls : <WhoPicker value={who} onChange={setWho} agents={roster} byDefault={project ? { ...PROJECT_ASSISTANT, sub: t("The project's assistant") } : RALV} />}
              expert={start ? undefined : on.line}
            />
          )}
        </div>
      )}
    </div>
  );
}

/** The frame itself, for a page that needs the chat in hand (a deck sends to it from under the slide). */
export function FocusFrame({ thing, label, children, className, chat, project, about, start, controls, own, linked, hint, empty, placeholder, inputLabel, instead, wrap }: FocusFrameProps & { chat: FocusChat }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const column = useContext(ChatColumn);
  // On a phone the bar at the bottom picks the thing or its chat (shell.css): both are there.
  const phone = useMedia(PHONE);
  const shown = chat.open && !instead;
  const talking = shown || phone;
  const besideId = shown ? chat.id : undefined;
  useEffect(() => {
    setBeside(besideId);
    return () => setBeside(undefined);
  }, [besideId]);
  const [chatW, setChatW] = useState(readChatW);
  // The thing's head is a sibling above the page: its slot is there once both are up.
  const [tools, setTools] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const el = document.getElementById(FOCUS_TOOLS);
    if (el !== tools) setTools(el);
  });

  // A chat started on the page (a skill's "use this skill", a task's "work on this") opens in the panel, not at its route.
  const take = (href: string): boolean => {
    const id = chatIdOf(href);
    if (!id) return false;
    if (!linked) void link(id, thing);
    chat.pick(id);
    return true;
  };
  // Beside the thing and its head, not under it: the shell has the column (app.tsx).
  const aside = talking && (
    <aside className="focus-chat" role="region" aria-label={t("Agent chat")} data-chat={chat.id} style={chatW ? ({ "--chat-w": `${chatW}px` } as CSSProperties) : undefined}>
      <AgentChat
        thing={thing}
        chat={chat}
        project={project}
        about={about}
        start={start}
        controls={controls}
        own={own}
        linked={linked}
        hint={hint}
        empty={empty}
        placeholder={placeholder}
        inputLabel={inputLabel}
        wrap={wrap}
        onSlot={setSlot}
        onClose={phone ? undefined : () => chat.setOpen(false)}
      />
      <SplitHandle
        onResize={(px) => {
          setChatW(px);
          keepChatW(px);
        }}
      />
    </aside>
  );
  return (
    <Composer.Provider value={{ slot, open: talking }}>
      <OpenHere.Provider value={take}>
        {/* focus-page: the thing, scrolling on its own (shell.css). */}
        <div className="focus-page" data-thing={thing} data-chat={talking ? "open" : "closed"}>
          <div className={cn("runs-main focus-main", className)} role="region" aria-label={label}>
            {children}
          </div>
          {column ? createPortal(aside, column) : null}
        </div>
        {tools &&
          !phone &&
          createPortal(
            <Button
              variant={shown ? "secondary" : "quiet"}
              size="sm"
              icon="forum"
              aria-pressed={shown}
              onClick={() => {
                instead?.();
                chat.setOpen(!shown);
              }}
              title={shown ? t("Hide the chat: the thing takes the width") : t("Show the chat beside it")}
            >
              {t("Chat")}
            </Button>,
            tools,
          )}
      </OpenHere.Provider>
    </Composer.Provider>
  );
}
