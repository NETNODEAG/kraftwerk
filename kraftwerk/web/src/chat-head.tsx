import { placeHome, usePlace } from "./place";
import { SessionCrumb } from "./sessions";
import { InContext } from "./in-context";
import { PaneHead } from "./ui";
import { t } from "./i18n";

/**
 * The head of the chat's pane: the open chat's name with its menu, and at the row's end what the chat has in
 * context (in-context.tsx). A composer that starts a chat says so the same way. The title is part of the pane
 * it names — a small row at its top, like a thing's beside it (`PaneHead`) — and the top bar keeps the place.
 */
export function ChatHead() {
  const state = usePlace();
  const { place, chatId } = state;
  const fallback = place.kind === "project" ? t("New session") : t("New chat");
  if (!chatId && !state.composing) return null;
  return chatId ? (
    <PaneHead title={<SessionCrumb key={chatId} id={chatId} fallbackTitle={fallback} backHref={placeHome(place)} />} className="chat-head">
      {/* Kept whole: the chat's name gives way, not the button. */}
      <span className="flex flex-none">
        <InContext />
      </span>
    </PaneHead>
  ) : (
    <PaneHead icon="add_comment" title={fallback} className="chat-head" />
  );
}
