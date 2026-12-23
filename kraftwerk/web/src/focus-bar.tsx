import { useEffect } from "react";
import { useApi } from "./api";
import { Icon, Link, PHONE, broughtChat, focusOf, navigate, useMedia } from "./shared";
import { parsePlace, placeHome } from "./place";
import { kindOfKey, useArtifacts } from "./artifacts";
import { chatAlone } from "./dashboard";
import { FOCUS_TOOLS, useChatBeside } from "./focus-page";
import { THING_TITLE } from "./thing-title";
import { Button, IconButton, PaneHead } from "./ui";
import { t } from "./i18n";

/**
 * Where "back" leads from a thing or a board: to the chat it was opened from (`broughtChat`) — in the columns as
 * they are, if they have it —, else to the columns as they were left. `label` says which.
 */
export function useBack(hash: string, /** Where the columns are: they keep their place under a thing. */ columns: string): { href: string; label: string; chat?: string } {
  const from = broughtChat(hash);
  const cols = parsePlace(columns);
  const meta = useApi("chats.list", from ? {} : null)?.chats.find((c) => c.id === from);
  if (from) return { href: chatAlone(from, columns, meta), label: t("Back to the chat"), chat: from };
  return { href: cols.location, label: cols.chatId ? t("Back to the chat") : t("Back") };
}

/**
 * The head of a thing's page, the same small row every pane has: the way back, what it is and whose, its name, and
 * at the row's end what the page switches (the chat beside the thing: `FOCUS_TOOLS`, filled by `FocusFrame`).
 * With a chat beside it, the thing is that chat's context, a panel to close (Lukas, 2026-12-23): the last button
 * closes it and leaves the chat alone. Opened from the chat there is no other way back, so no "Back" then; opened
 * from a list, "Back" leads there. A phone shows one of the two at a time: always "Back", nothing to close.
 * Escape does what the way back does, while nothing else wants the key.
 */
export function FocusBar({ hash, columns }: { hash: string; columns: string }) {
  const thing = focusOf(hash) ?? { kind: "", what: "", name: "" };
  const { project } = thing;
  const { all, projectTitle } = useArtifacts({ kind: "workspace" });
  const back = useBack(hash, columns);
  const phone = useMedia(PHONE);
  const beside = useChatBeside();
  // The chat that stays when the thing is closed: the one that shows, else the one it was opened from.
  const stays = phone ? undefined : (beside ?? back.chat);
  const meta = useApi("chats.list", stays ? {} : null)?.chats.find((c) => c.id === stays);
  const closed = stays ? chatAlone(stays, columns, meta) : undefined;
  const leave = back.chat && closed ? closed : back.href;
  const spec = kindOfKey(thing.key ?? `${thing.kind}:`);
  const title = all.find((i) => i.key === thing.key)?.title ?? (thing.name === "new" ? spec?.made : thing.name);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      // Escape belongs to whatever is open or being typed in first: a dialog, a menu, a field, a slide being edited.
      const el = e.target as HTMLElement | null;
      if (el?.closest?.("input, textarea, select, [contenteditable]:not([contenteditable=false])")) return;
      // Only what shows counts: the columns wait hidden under the page with their own expanded groups.
      const open = document.querySelectorAll<HTMLElement>("[role=dialog], [role=menu], [aria-haspopup][aria-expanded=true]");
      if ([...open].some((x) => x.getClientRects().length > 0)) return;
      navigate(leave);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [leave]);

  return (
    // thing-bar: the tests find a thing's page by it.
    <PaneHead
      className="thing-bar"
      lead={
        <>
          {!(back.chat && closed) && (
            <Button variant="quiet" size="sm" icon="arrow_back" href={back.href} className="thing-back -ml-1.5 flex-none" title={`${back.label} (Esc)`}>
              {t("Back")}
            </Button>
          )}
          {spec && (
            <span className="grid size-6 flex-none place-items-center rounded-md" style={{ background: `color-mix(in srgb, ${spec.hue} 16%, var(--color-surface))`, color: spec.hue }} title={thing.what}>
              <Icon name={spec.icon} className="ms-sm" />
            </span>
          )}
        </>
      }
      before={
        project ? (
          <span className="flex min-w-10 shrink-[99] items-center gap-1.5 text-sm text-fg-2">
            <Link href={placeHome({ kind: "project", slug: project })} className="min-w-0 truncate text-inherit no-underline hover:text-accent">
              {projectTitle(project)}
            </Link>
            <span aria-hidden="true" className="flex-none opacity-60">
              /
            </span>
          </span>
        ) : undefined
      }
      title={
        <>
          {/* A thing that is renamed on its page has the field for it here (thing-title.tsx): the name is then for those who cannot see it. */}
          <span id={THING_TITLE} className="peer flex min-w-0 empty:hidden" />
          <h2 className="m-0 min-w-0 truncate text-sm font-semibold text-fg peer-[:not(:empty)]:sr-only" title={title || thing.what}>
            {title || thing.what}
          </h2>
        </>
      }
      after={<span className="flex-none text-xs text-fg-2 phone:hidden">{title ? thing.what : ""}</span>}
    >
      {/* What the page switches: its chat panel (focus-page.tsx renders into it). */}
      <span id={FOCUS_TOOLS} className="flex flex-none items-center gap-1" />
      {/* thing-close: the tests close the thing beside a chat by it. */}
      {closed && <IconButton size="sm" icon="close" label={back.chat ? `${t("Close context panel")} (Esc)` : t("Close context panel")} href={closed} className="thing-close" />}
    </PaneHead>
  );
}
