import type { HTMLAttributes, ReactNode } from "react";
import { Icon, Link } from "../shared";
import { IconButton } from "./button";
import { cn } from "./cn";

type Tab<T> = { id: T; label: ReactNode; count?: number; href?: string };

/**
 * Underlined tabs: the same everywhere a view has parts. A tab with `href`
 * is a route (a link), otherwise a button that calls `onChange`. `bare`
 * drops the hairline and side padding, for tabs set inside a header.
 */
export function Tabs<T extends string>({
  items,
  value,
  onChange,
  className,
  label,
  bare,
}: {
  items: Tab<T>[];
  value: T;
  onChange?: (id: T) => void;
  className?: string;
  label?: string;
  bare?: boolean;
}) {
  return (
    // A phone scrolls the tabs sideways instead of wrapping them onto a second row.
    <div
      role="tablist"
      aria-label={label}
      className={cn(
        "flex flex-wrap gap-x-4 phone:flex-nowrap phone:overflow-x-auto phone:overflow-y-hidden phone:[scrollbar-width:none] phone:[&>*]:flex-none",
        !bare && "border-b border-line px-4",
        className,
      )}
    >
      {items.map((t) => {
        const on = t.id === value;
        const cls = cn(
          "-mb-px inline-flex cursor-pointer items-center gap-1.5 border-0 border-b-2 bg-transparent px-0 pt-2 pb-[7px] text-sm font-semibold no-underline transition-colors",
          on ? "border-accent text-accent" : "border-transparent text-fg-2 hover:text-fg"
        );
        const body = (
          <>
            {t.label}
            {t.count !== undefined && <span className="text-2xs font-semibold tabular-nums opacity-70">{t.count}</span>}
          </>
        );
        return t.href ? (
          <Link key={t.id} href={t.href} role="tab" aria-selected={on} className={cls}>
            {body}
          </Link>
        ) : (
          <button key={t.id} type="button" role="tab" aria-selected={on} onClick={() => onChange?.(t.id)} className={cls}>
            {body}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Tabs of things that are open and can be closed: the files in an editor, the pages in a browser. Each is a tab
 * and a close beside it; the one in front is lit. `mark` follows a tab's name (a file that is not saved), `attrs`
 * are a tab's own (what the tests find it by), `end` stands after the last tab (a button for a new one). The row
 * scrolls sideways where the tabs do not fit.
 */
export function FileTabs<T extends string | number>({
  items,
  value,
  onChange,
  onClose,
  label,
  end,
  className,
}: {
  items: Array<{ id: T; label: ReactNode; title?: string; mark?: ReactNode; closeLabel: string; attrs?: HTMLAttributes<HTMLDivElement> & Record<`data-${string}`, string | boolean | undefined> }>;
  /** The tab in front; none where something else has the pane. */
  value: T | null;
  onChange: (id: T) => void;
  onClose: (id: T) => void;
  label: string;
  end?: ReactNode;
  className?: string;
}) {
  return (
    <div role="tablist" aria-label={label} className={cn("flex min-w-0 items-stretch overflow-x-auto [scrollbar-width:none]", className)}>
      {items.map((t) => {
        const on = t.id === value;
        return (
          <div key={t.id} {...t.attrs} className={cn("group/tab flex max-w-[220px] flex-none items-center border-r border-line text-sm", on ? "bg-surface text-fg" : "bg-surface-2/60 text-fg-2", t.attrs?.className)}>
            <button type="button" role="tab" aria-selected={on} className="min-w-0 cursor-pointer truncate border-0 bg-transparent py-1.5 pr-1 pl-3 font-[inherit] text-inherit" title={t.title} onClick={() => onChange(t.id)}>
              {t.label}
              {t.mark}
            </button>
            <IconButton icon="close" size="sm" label={t.closeLabel} className="mr-1 scale-90 text-inherit" onClick={() => onClose(t.id)} />
          </div>
        );
      })}
      {end}
    </div>
  );
}

/**
 * A switch between a few views of one thing, set in a bar: the one that shows is lit. Smaller than tabs, and not
 * a route: it changes what the panel under it shows.
 */
export function Segmented<T extends string>({ items, value, onChange, label, className }: { items: Array<{ id: T; label: ReactNode; icon?: string; title?: string }>; value: T; onChange: (id: T) => void; label: string; className?: string }) {
  return (
    <div role="tablist" aria-label={label} className={cn("flex flex-none rounded-control border border-line p-0.5 text-xs", className)}>
      {items.map((t) => (
        <button key={t.id} type="button" role="tab" aria-selected={t.id === value} title={t.title} className={cn("inline-flex cursor-pointer items-center gap-1.5 rounded-[6px] border-0 px-2 py-0.5 font-[inherit]", t.id === value ? "bg-surface-2 text-fg" : "bg-transparent text-fg-2 hover:text-fg")} onClick={() => onChange(t.id)}>
          {t.icon && <Icon name={t.icon} className="ms-sm" />}
          {t.label}
        </button>
      ))}
    </div>
  );
}
