import { t } from "../i18n";
import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { IconButton } from "./button";
import { cn } from "./cn";

/**
 * A window over the page. Escape, the cross and a click beside it close it.
 * `label` is its name for a screen reader, `title` the heading it shows.
 * By default it is for one small job (a new chat, a new task, a routine).
 * `page` is for a whole screen in a window (an agent's profile, a project's
 * page): wide, it scrolls inside, fills a phone, and the screen brings its
 * own heading and padding. `className` goes on the dialog (a hook for tests).
 */
export function Modal({
  label,
  title,
  onClose,
  width,
  page,
  className,
  children,
}: {
  label: string;
  title?: string;
  onClose: () => void;
  width?: number;
  page?: boolean;
  className?: string;
  children: ReactNode;
}) {
  useEffect(() => {
    // Also from inside a field — unless the palette is up, which takes its own escape.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector(".palette-backdrop")) return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return createPortal(
    <div className={cn("fixed inset-0 z-modal flex animate-fade items-start justify-center bg-black/38 px-4 pb-4", page ? "pt-[6vh] phone:p-0" : "pt-[12vh]")} onMouseDown={onClose}>
      <div
        role="dialog"
        aria-label={label}
        style={{ width: `min(${width ?? (page ? 960 : 600)}px, 100%)` }}
        className={cn(
          "relative animate-modal rounded-card border border-line bg-surface shadow-modal",
          page ? "max-h-[88dvh] overflow-y-auto phone:max-h-dvh phone:rounded-none" : "flex flex-col gap-4 p-5",
          className,
        )}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <IconButton icon="close" label={t("close (esc)")} className="absolute top-3 right-3 z-1 rounded-full" onClick={onClose} />
        {title && <h2 className="m-0 pr-8 text-base font-semibold text-fg">{title}</h2>}
        {children}
      </div>
    </div>,
    document.body,
  );
}
