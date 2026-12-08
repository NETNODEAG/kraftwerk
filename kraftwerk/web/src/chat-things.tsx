import { useEffect, useRef } from "react";
import { useApi } from "./api";
import { TOUCHED_EVENT, closeBeside, isGiven, link, openOf, reopen, thingsOf, unlink, type Touched } from "./about";
import { kindOfKey, useArtifacts } from "./artifacts";
import { isContextView, parsePlace, usePlace } from "./place";
import { Icon, Link, isColumnsPath, navigate } from "./shared";
import { cn, Eyebrow } from "./ui";

/**
 * The things the open chat works on, as chips at the head of the chat
 * column (`about.ts`: what the agent made or changed, what the chat was
 * started from, what was pinned beside it, and its own app, task, run or
 * bundle). A chip opens its thing beside the chat; the one that is open is
 * pressed, and pressing it again closes the side — the thing stays linked.
 * The × on a chip takes the link off. A thing that is beside the chat
 * without being linked (opened from the list for a look) shows as a dashed
 * chip with a pin that links it.
 *
 * When the agent makes or changes a thing while this chat is on screen, the
 * workpane shows it (Lukas, 2026-12-08: always switch to what the agent
 * touched last) — unless the place's info or files are up.
 */
export function ChatThings({ chatId }: { chatId: string }) {
  const at = usePlace();
  const chat = useApi("chats.list", {})?.chats.find((c) => c.id === chatId);
  const { all } = useArtifacts(at.place);

  // Read when the event arrives: the listener is bound once per chat.
  const app = useRef(chat?.vibeable);
  app.current = chat?.vibeable;
  useEffect(() => {
    const onTouched = (e: Event) => {
      const { chatId: id, things } = (e as CustomEvent<Touched>).detail;
      const key = things.at(-1);
      const hash = window.location.hash.slice(1) || "/";
      // Under a page or a modal the columns keep their place; on the place's info or files the user is elsewhere.
      if (id !== chatId || !key || !isColumnsPath(hash)) return;
      const now = parsePlace(hash);
      if (now.chatId !== chatId || now.view) return;
      const open = openOf({ vibeable: app.current }, key);
      reopen(chatId);
      if (now.open !== open) navigate(now.href({ kind: now.kind, open }));
    };
    window.addEventListener(TOUCHED_EVENT, onTouched);
    return () => window.removeEventListener(TOUCHED_EVENT, onTouched);
  }, [chatId]);

  if (!chat) return null;
  // The one worked on last comes first.
  const linked = thingsOf(chat).reverse();
  const looking = at.open && !isContextView(at.open) && !at.open.startsWith("chats:") && !linked.includes(at.open) ? at.open : undefined;
  if (!linked.length && !looking) return null;
  const titleOf = (key: string): string => all.find((i) => i.key === key)?.title ?? key.split(":").filter(Boolean).at(-1) ?? key;

  return (
    // chat-things: the tests find the chat's things by it.
    <nav className="chat-things flex flex-none items-center gap-1.5 overflow-x-auto border-b border-line px-3 py-1.5" aria-label="Linked to this chat">
      <Eyebrow className="flex-none pr-0.5">linked</Eyebrow>
      {looking && (
        <Chip k={looking} title={titleOf(looking)} current looking href={at.href({ kind: at.kind })}>
          <ChipButton icon="push_pin" label={`link ${titleOf(looking)} to the chat`} title="link to this chat: one of the things it works on, kept with it" onClick={() => void link(chatId, looking)} />
        </Chip>
      )}
      {linked.map((key) => {
        const open = openOf(chat, key);
        const current = at.open === open && !at.view;
        const title = titleOf(key);
        return (
          <Chip
            key={key}
            k={key}
            title={title}
            current={current}
            href={at.href({ kind: at.kind, ...(current ? {} : { open }) })}
            onOpen={() => (current ? closeBeside(chatId) : reopen(chatId))}
          >
            {!isGiven(chat, key) && <ChipButton icon="close" label={`unlink ${title}`} title="take it off this chat (the thing itself stays)" onClick={() => void unlink(chatId, key)} />}
          </Chip>
        );
      })}
    </nav>
  );
}

/** One thing: its kind's icon, its name; a link that shows it beside the chat (or closes the side while it is the one shown). */
function Chip({ k, title, current, looking, href, onOpen, children }: { k: string; title: string; current: boolean; looking?: boolean; href: string; onOpen?: () => void; children?: React.ReactNode }) {
  const kind = kindOfKey(k);
  return (
    <span
      data-thing={k}
      className={cn(
        "group/chip inline-flex h-7 flex-none items-center rounded-full border text-sm transition-colors",
        looking ? "border-dashed border-line-strong" : current ? "border-transparent bg-accent-soft text-on-accent-soft" : "border-line bg-surface hover:bg-surface-2",
      )}
    >
      <Link
        href={href}
        onClick={onOpen}
        aria-current={current ? "true" : undefined}
        title={`${kind?.one ?? "Thing"} · ${title}${looking ? " · beside the chat, not linked" : current ? " · click to close the side" : " · show beside the chat"}`}
        className="inline-flex h-full min-w-0 items-center gap-1.5 rounded-full pr-2 pl-2 text-inherit no-underline"
      >
        <Icon name={kind?.icon ?? "draft"} className="text-[16px]" />
        <span className="max-w-[22ch] truncate">{title}</span>
      </Link>
      {children}
    </span>
  );
}

function ChipButton({ icon, label, title, onClick }: { icon: string; label: string; title: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={title}
      onClick={onClick}
      className="-ml-1.5 mr-0.5 grid size-5 flex-none cursor-pointer place-items-center rounded-full border-0 bg-transparent p-0 text-fg-2 opacity-60 hover:bg-surface-2 hover:text-fg hover:opacity-100 focus-visible:opacity-100"
    >
      <Icon name={icon} className="text-[14px]" />
    </button>
  );
}
