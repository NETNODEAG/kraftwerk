import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { ChatActivity, ChatMeta } from "./types";
import { LiveSignal, type SignalState } from "./signal";
import { api, useApi } from "./api";
import { Icon, navigate } from "./shared";
import { cn, Popover, MenuItem } from "./ui";
import { t } from "./i18n";

/**
 * Pieces of a conversation context's sessions (a project, an agent, Ralv):
 * the open session's name at the head of its pane (`SessionCrumb`, with the chat's
 * own actions after it through `StripEnd`), renaming, the session menu. The
 * overview with the composer and the recents is `SessionHome`.
 */

export type Session = ChatMeta & { busy: boolean; awaitingApproval?: boolean; activity?: ChatActivity };

/** What a chat's signal shows while something is going on in it: it waits for you, or what its agent is doing. Undefined at rest. */
export const chatSignal = (c: { busy: boolean; awaitingApproval?: boolean; activity?: ChatActivity }): SignalState | undefined =>
  c.awaitingApproval ? "waiting" : c.busy ? (c.activity ?? "thinking") : undefined;
/** What a chat's agent is doing, in words. */
const ACTIVITY: Record<string, string> = { thinking: t("thinking"), working: t("working"), writing: t("writing") };
/** The same in words, for a tooltip and a screen reader. */
export const chatSignalTitle = (c: { busy: boolean; awaitingApproval?: boolean; activity?: ChatActivity }): string | undefined =>
  c.awaitingApproval ? t("waiting for you") : c.busy ? (c.activity ? (ACTIVITY[c.activity] ?? c.activity) : ACTIVITY.thinking) : undefined;

/** The crumb's right end: the open chat puts its own actions there (`StripEnd`). */
const STRIP_END_ID = "kw-strip-end";

/** Render into the crumb's right end, from inside the chat; nothing while there is no crumb. */
export function StripEnd({ children }: { children: ReactNode }) {
  const [el, setEl] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const target = document.getElementById(STRIP_END_ID);
    if (target !== el) setEl(target);
  });
  return el ? createPortal(children, el) : null;
}

/** Rename a chat in place: Enter or leaving the field saves, Escape keeps the name. */
export function ChatNameInput({ name, className, onDone }: { name: string; className?: string; onDone: (title?: string) => void }) {
  const [value, setValue] = useState(name);
  const clean = value.replace(/\s+/g, " ").trim().slice(0, 80);
  return (
    <input
      autoFocus
      value={value}
      aria-label={t("Chat name")}
      maxLength={80}
      className={cn("min-w-0 rounded-control border border-accent bg-surface px-2 py-1 font-[inherit] text-fg outline-none", className)}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") onDone(clean && clean !== name ? clean : undefined);
        if (e.key === "Escape") onDone();
      }}
      onBlur={() => onDone(clean && clean !== name ? clean : undefined)}
    />
  );
}

/** The title a session shows: its own, or the fallback. */
export const sessionTitle = (c: Session, fallback: string): string => c.title || fallback;

/**
 * The open session's name, at the head of the chat's pane (`ChatHead`, chat-head.tsx): its signal — what its agent
 * is doing, a check when it is through —, its name as a menu that renames or deletes it, and after it the chat's
 * own actions (file under a project: `StripEnd`). It was a crumb after the place's name in the top bar
 * ("Project / Session ▾") until the title became part of the pane it names (Lukas, 2026-12-22).
 */
export function SessionCrumb({ id, fallbackTitle, backHref, before }: { id: string; fallbackTitle: string; backHref: string; /** Before the name: the project or the agent the chat is in. */ before?: ReactNode }) {
  const data = useApi("chats.list", {}, { refresh: id });
  const c = data?.chats.find((x) => x.id === id);
  const [renaming, setRenaming] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const title = c ? sessionTitle(c, fallbackTitle) : "";
  return (
    <>
      {/* On a phone the name has a line of its own, and what is set for the chat goes under it. */}
      <span className="contents phone:flex phone:min-w-0 phone:basis-full phone:items-center phone:gap-2">
        {before}
        {renaming && c ? (
          <ChatNameInput
            name={title}
            className="w-[280px] text-sm font-semibold"
            onDone={(name) => {
              setRenaming(false);
              if (name) void api.request("chats.rename", { id, body: { title: name } }).catch(() => null);
            }}
          />
        ) : (
          <Popover
            trigger={({ open, toggle }) => (
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={open}
                aria-label={t("Session menu")}
                // session-crumb: the tests read the open chat's name by it.
                className="session-crumb -ml-1 inline-flex min-w-0 cursor-pointer items-center gap-1.5 rounded-control px-1 py-0.5 text-sm font-semibold text-fg transition-colors hover:bg-surface-2"
                title={title}
                onClick={() => {
                  setConfirming(false);
                  toggle();
                }}
              >
                {/* The chat's window: what its agent is doing, a check when it is through, the bubble dimmed at rest. */}
                {c && <LiveSignal glyph="chats" state={chatSignal(c)} rest="idle" size={22} title={chatSignalTitle(c)} label={chatSignalTitle(c)} />}
                <span className="truncate">{title || "…"}</span>
                <Icon name="expand_more" className="ms-sm flex-none text-fg-2" />
              </button>
            )}
          >
            {(close) => (
              <>
                <MenuItem
                  icon="edit"
                  title={t("Rename")}
                  onClick={() => {
                    close();
                    setRenaming(true);
                  }}
                />
                <MenuItem
                  icon="push_pin"
                  title={c?.pinnedAt ? t("Unpin") : t("Pin")}
                  onClick={() => {
                    close();
                    void api.request("chats.pin", { id, body: { pinned: !c?.pinnedAt } }).catch(() => null);
                  }}
                />
                <MenuItem
                  icon="delete"
                  title={confirming ? t("Confirm delete") : t("Delete")}
                  danger
                  onClick={async () => {
                    if (!confirming) return setConfirming(true);
                    close();
                    await api.request("chats.delete", { id }).catch(() => null);
                    navigate(backHref);
                  }}
                />
              </>
            )}
          </Popover>
        )}
      </span>
      <span id={STRIP_END_ID} className="flex flex-none items-center gap-0.5 phone:[&_select]:max-w-36" />
    </>
  );
}
