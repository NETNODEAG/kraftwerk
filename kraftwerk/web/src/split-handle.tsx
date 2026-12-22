import { useState } from "react";
import { t } from "./i18n";
import { kept } from "./storage";

const CHAT_W_KEY = "kw-chat-w";

/** How wide the chat beside a thing was left in this browser; none: as wide as the page gives it. */
export const readChatW = (): number | null => {
  const n = Number(kept.get(CHAT_W_KEY));
  return Number.isFinite(n) && n > 0 ? n : null;
};
export const keepChatW = (px: number | null): void => void kept.set(CHAT_W_KEY, px === null ? null : String(px));

/** The line between a thing's chat and the thing: dragging it sets the chat's width, a double click gives it back to the page. */
export function SplitHandle({ onResize }: { onResize: (px: number | null) => void }) {
  const [drag, setDrag] = useState(false);
  return (
    <div
      className={`split-handle${drag ? " dragging" : ""}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={t("Resize chat and context")}
      title={t("Drag to resize · double-click for the usual split")}
      onPointerDown={(e) => {
        const panel = e.currentTarget.parentElement;
        if (!panel || e.button !== 0) return;
        e.preventDefault();
        const left = panel.getBoundingClientRect().left;
        const move = (ev: PointerEvent) => onResize(Math.round(ev.clientX - left));
        const up = () => {
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", up);
          window.removeEventListener("pointercancel", up);
          document.body.classList.remove("kw-resizing");
          setDrag(false);
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
        window.addEventListener("pointercancel", up);
        document.body.classList.add("kw-resizing");
        setDrag(true);
      }}
      onDoubleClick={() => onResize(null)}
    />
  );
}
