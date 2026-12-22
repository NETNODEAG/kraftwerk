import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "../shared";
import { cn } from "./cn";

/** What opens from the top bar on a phone: across the screen under the bar, for beside a button in the middle of the bar it does not fit. */
export const UNDER_BAR = "phone:fixed phone:inset-x-3 phone:top-[calc(var(--topbar-h)+4px)] phone:w-auto phone:max-w-none";

/**
 * A popover anchored to its trigger: opens on click, closes on a click
 * outside, on Escape, or when `close()` is called from inside — and, with
 * `closeOnMove`, when the address changes: a menu of places to go to.
 * `inBar`: its trigger is in the top bar (`UNDER_BAR`); `up`: it opens above
 * its trigger, for one at the bottom of the page. `label` names the menu.
 */
export function Popover({
  trigger,
  children,
  align = "start",
  className,
  closeOnMove,
  inBar,
  up,
  label,
}: {
  trigger: (p: { open: boolean; toggle: () => void }) => ReactNode;
  children: (close: () => void) => ReactNode;
  align?: "start" | "end";
  className?: string;
  closeOnMove?: boolean;
  inBar?: boolean;
  up?: boolean;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onMove = () => closeOnMove && setOpen(false);
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("hashchange", onMove);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("hashchange", onMove);
    };
  }, [open, closeOnMove]);
  return (
    // min-w-0: a trigger with a long name (a chat's, in the title row) gives way in a row that is full.
    <span ref={ref} className="relative inline-flex min-w-0">
      {trigger({ open, toggle: () => setOpen((v) => !v) })}
      {open && (
        <div
          role="menu"
          aria-label={label}
          // A link picked in a menu of places closes it at once, with the click: the address follows a moment later.
          onClick={closeOnMove ? (e) => (e.target as HTMLElement).closest?.("a[href]") && setOpen(false) : undefined}
          className={cn(
            "absolute z-popover max-h-[70vh] min-w-[260px] overflow-x-hidden overflow-y-auto rounded-card border border-line bg-surface p-1.5 shadow-pop",
            up ? "bottom-[calc(100%+6px)]" : "top-[calc(100%+6px)]",
            align === "end" ? "right-0" : "left-0",
            className,
            inBar && UNDER_BAR
          )}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </span>
  );
}

/** A line of a menu: an icon, what it does, maybe a line under it and its keys on the right. */
export function MenuItem({
  icon,
  title,
  sub,
  keys,
  danger,
  disabled,
  onClick,
}: {
  icon?: string;
  title: string;
  sub?: string;
  keys?: string;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      className={cn("flex w-full cursor-pointer items-start gap-2.5 rounded-md border-0 bg-transparent px-2 py-1.5 text-left hover:bg-surface-2 disabled:cursor-default disabled:opacity-40", danger ? "text-bad" : "text-fg")}
      onClick={onClick}
    >
      {icon && <Icon name={icon} className={cn("ms-sm mt-0.5", !danger && "text-fg-2")} />}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-sm">{title}</span>
        {sub && <span className="text-xs text-fg-2">{sub}</span>}
      </span>
      {keys && <span className="pt-0.5 text-xs text-fg-2">{keys}</span>}
    </button>
  );
}

/** A hairline between groups of a menu. */
export const MenuSep = () => <div className="my-1 border-t border-line" />;
