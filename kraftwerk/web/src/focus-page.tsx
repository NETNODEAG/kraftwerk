import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { api, useApi } from "./api";
import { link, thingsOf } from "./about";
import { columnsChat } from "./place";
import { ChatThread } from "./chat";
import { ChatCard, OpenHere, chatIdOf, startChat } from "./chat-card";
import { ProjectPicker, RALV, useOwner, useStartSettings, WhoPicker } from "./start-settings";
import { Icon, PROJECT_ASSISTANT } from "./shared";
import type { ChatMeta } from "./types";
import { Button, EmptyState, IconButton, Loading, cn } from "./ui";

/**
 * A thing at full width ("focus" in the code): the thing with the room and
 * the chat about it narrow beside it, on the side the chat has in the
 * workpane. Every thing's own address (`focusOf` in shared.tsx) is this
 * frame around the thing's own view — an app, a deck, a workflow, a run, a
 * knowledge bundle, a skill, a repository, a contact — under `FocusBar`,
 * which leads back to the workpane and carries the frame's "chat" switch
 * (`FOCUS_TOOLS`).
 *
 * The chat is the one that works on the thing (`about.ts`: its app, task,
 * run or bundle, or a thing linked to it): the chat open in the columns if
 * it is one of them, else the one used last — so the workpane and the full
 * width show the same conversation, and "full width" in the bar lands on it
 * with the thing beside it (`useFocusShown`). With none yet, the panel is a
 * composer that starts one and links it to the thing; a page with a chat
 * window of its own (a task's "work on this", a bundle's "ask") shows that
 * window there instead (`FocusComposer`). A chat started anywhere on the
 * page (`useOpen`) opens in the panel too. Whether the panel shows is
 * remembered per kind of thing.
 */

/** The slot in the focus bar where the page puts its switches. */
export const FOCUS_TOOLS = "kw-focus-tools";

const FOLD_KEY = "kw-focus-chat";
const folds = (): Record<string, boolean> => {
  try {
    return JSON.parse(localStorage.getItem(FOLD_KEY) ?? "{}") as Record<string, boolean>;
  } catch {
    return {};
  }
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

/** What the focus page that is up shows: the thing, and the chat in its panel while the panel is open. */
let shown: { thing: string; chat?: string } | null = null;
const watchers = new Set<() => void>();
function show(next: typeof shown): void {
  if (shown?.thing === next?.thing && shown?.chat === next?.chat) return;
  shown = next;
  for (const fn of watchers) fn();
}

/** The focus page's thing and the chat beside it, for the bar above the page (`FocusBar`). */
export function useFocusShown(): { thing: string; chat?: string } | null {
  return useSyncExternalStore(
    (fn) => (watchers.add(fn), () => void watchers.delete(fn)),
    () => shown,
  );
}

/**
 * The thing that was widened from the workpane, and the chat that was beside it there: at full width it has that
 * chat beside it — or none, if it was alone, until its chat is asked for. Widening a thing changes its width and
 * nothing else.
 */
let widened: { thing: string; chat?: string } | undefined;
export function widenFrom(thing: string | undefined, chat?: string): void {
  widened = thing ? { thing, chat } : undefined;
}

/** The chat that works on `thing` (its list key) and the panel's fold, remembered per kind. */
export function useFocusChat(thing: string): FocusChat {
  const kind = thing.slice(0, thing.indexOf(":"));
  const chats = useApi("chats.list", {}, { interval: 15_000 });
  // undefined: the thing's own chat; null: a new one is being written; an id: the one started or picked here.
  const [picked, setPicked] = useState<string | null | undefined>(() => (widened?.thing === thing ? widened.chat : undefined));
  const [open, setOpenState] = useState(() => (widened?.thing === thing ? !!widened.chat : folds()[kind] !== false));
  // Read once: the next way in (a link, a bookmark) has the thing's own chat, and the panel as it is remembered.
  useEffect(() => {
    if (widened?.thing === thing) widened = undefined;
  }, [thing]);
  const latest = chatAbout(thing, chats?.chats ?? []);
  return {
    id: picked === undefined ? latest : (picked ?? undefined),
    loading: picked === undefined && !chats,
    open,
    setOpen: (o) => {
      setOpenState(o);
      try {
        localStorage.setItem(FOLD_KEY, JSON.stringify({ ...folds(), [kind]: o }));
      } catch {
        /* not remembered */
      }
    },
    pick: (id) => {
      setPicked(id);
      if (id) setOpenState(true);
    },
  };
}

/** Where the page's own chat window goes while the panel is on its composer, and whether the panel shows; absent outside a thing at full width. */
const Composer = createContext<{ slot: HTMLElement | null; open: boolean } | null>(null);

/** Whether this renders inside a focus page. */
export const useFocused = (): boolean => useContext(Composer) !== null;

/**
 * A page's own "start a chat" window (a task's "work on this", a bundle's
 * "ask this bundle"): at full width it is the chat panel's composer, shown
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
 * panel says and a composer that starts one and links it to the thing. Beside a thing in focus mode
 * (`FocusFrame`), and beside a board's columns (boards.tsx), which is a place and has no focus mode.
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
  bare,
}: Omit<FocusFrameProps, "label" | "children" | "className"> & {
  chat: FocusChat;
  /** Where a page's own composer lands (`own`). */
  onSlot?: (el: HTMLElement | null) => void;
  onClose: () => void;
  /** Inside a frame that is already a panel: no border of its own. */
  bare?: boolean;
}) {
  const agents = useApi("agents.list", start || own ? null : {}, { interval: 30_000 });
  const [who, setWho] = useState("");
  const on = useStartSettings(useOwner(who || undefined, project));
  const [ask, setAsk] = useState("");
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
      // From now on the chat works on it: the workpane brings one with the other.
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
  return (
    <div className={cn("flex min-h-0 flex-1 flex-col overflow-hidden", !bare && "rounded-xl border border-line bg-surface")}>
      <div className="flex flex-none items-center gap-2 border-b border-line px-3 py-2 text-sm">
        <Icon name="forum" className="ms-sm text-fg-2" />
        <span className="font-semibold">Agent</span>
        {hint && <span className="min-w-0 truncate text-xs text-fg-2">{hint}</span>}
        <span className="flex-1" />
        {chat.id && <IconButton icon="add_comment" label="new chat" size="sm" onClick={() => chat.pick(null)} />}
        <IconButton icon="close" label="hide the chat" size="sm" onClick={onClose} />
      </div>
      {chat.loading ? (
        <Loading />
      ) : thread ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-4 pb-3">{wrap ? wrap(thread) : thread}</div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col justify-end gap-3 overflow-y-auto p-3">
          <EmptyState icon="auto_awesome" className="my-auto">
            {empty ?? "Say what to do with it: the agent works on it and you watch it change beside the chat."}
          </EmptyState>
          {own ? (
            // focus-composer: where the page's own chat window lands (FocusComposer).
            <div ref={onSlot} className="focus-composer flex flex-none flex-col" />
          ) : (
            <ChatCard
              label="chat about this"
              className="flex-none"
              value={ask}
              onChange={setAsk}
              minRows={2}
              inputLabel={inputLabel ?? "what to do with it"}
              placeholder={placeholder ?? "Say what to do or change (optional)"}
              onSend={begin}
              sendLabel="start chat"
              busy={busy}
              disabled={busy}
              error={error}
              skills
              attach
              who={start ? undefined : who}
              onWho={start ? undefined : (slug) => roster.some((a) => a.slug === slug) && setWho(slug)}
              controls={start ? controls : <WhoPicker value={who} onChange={setWho} agents={roster} byDefault={project ? { ...PROJECT_ASSISTANT, sub: "the project's assistant" } : RALV} />}
              expert={start ? undefined : on.line}
            />
          )}
        </div>
      )}
    </div>
  );
}

/** The frame itself, for a page that needs the chat in hand (a deck sends to it from under the slide). */
export function FocusFrame({ thing, label, children, className, chat, project, about, start, controls, own, linked, hint, empty, placeholder, inputLabel, wrap }: FocusFrameProps & { chat: FocusChat }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  // The focus bar is a sibling above the page: its slot is there once both are up.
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
  // The bar above leads back to this chat with the thing beside it.
  useEffect(() => {
    show({ thing, chat: chat.open ? chat.id : undefined });
    return () => show(null);
  }, [thing, chat.id, chat.open]);

  return (
    <Composer.Provider value={{ slot, open: chat.open }}>
      <OpenHere.Provider value={take}>
        {/* runs-screen: the page under the bars at full width; focus-page: its two columns (shell.css). */}
        <div className="runs-screen focus-page" data-thing={thing} data-chat={chat.open ? "open" : "closed"}>
          <div className={cn("runs-main focus-main", className)} role="region" aria-label={label}>
            {children}
          </div>
          {chat.open && (
            <aside className="focus-chat" role="region" aria-label="agent chat" data-chat={chat.id}>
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
                onClose={() => chat.setOpen(false)}
              />
            </aside>
          )}
        </div>
        {tools &&
          createPortal(
            <Button
              variant={chat.open ? "secondary" : "quiet"}
              size="sm"
              icon="forum"
              aria-pressed={chat.open}
              onClick={() => chat.setOpen(!chat.open)}
              title={chat.open ? "hide the chat: the thing takes the width" : "show the chat beside it"}
            >
              chat
            </Button>,
            tools,
          )}
      </OpenHere.Provider>
    </Composer.Provider>
  );
}
