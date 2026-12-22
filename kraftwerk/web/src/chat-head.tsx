import { placeHome, usePlace } from "./place";
import { SessionCrumb } from "./sessions";
import { InContext } from "./in-context";
import { EditPlace, PlaceCrumb, PlaceMark, usePlaceName } from "./place-crumb";
import { PaneHead } from "./ui";
import { t } from "./i18n";

/**
 * The head of the chat's pane: the open chat's name with its menu, and at the row's end what the chat has in
 * context (in-context.tsx). A composer that starts a chat says so the same way. The title is part of the pane
 * it names — a small row at its top, like every pane's (`PaneHead`) — with the project or the agent it is in before it (`PlaceCrumb`).
 */
export function ChatHead() {
  const state = usePlace();
  const { place, chatId } = state;
  const fallback = place.kind === "project" ? t("New session") : t("New chat");
  const named = usePlaceName(place);
  if (!chatId && !state.composing)
    // A phone has a place's start in the chat's column: a project or an agent is named there as well.
    return named ? (
      <PaneHead lead={<PlaceMark />} title={named.name} className="chat-head">
        <EditPlace />
      </PaneHead>
    ) : null;
  return chatId ? (
    <PaneHead title={<SessionCrumb before={<PlaceCrumb />} key={chatId} id={chatId} fallbackTitle={fallback} backHref={placeHome(place)} />} className="chat-head phone:flex-wrap phone:gap-y-1">
      {/* Kept whole: the chat's name gives way, not the button. */}
      <span className="flex flex-none">
        <InContext chatId={chatId} />
      </span>
    </PaneHead>
  ) : (
    <PaneHead icon="add_comment" before={<PlaceCrumb />} title={fallback} className="chat-head" />
  );
}
