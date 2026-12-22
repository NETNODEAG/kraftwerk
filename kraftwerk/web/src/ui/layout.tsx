import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon } from "../shared";
import { cn } from "./cn";

/** The small heading above a group ("Needs you", "Team", "Files"), and the divider of a list (Now, Yesterday). As it is written: no label is in capitals (Lukas, 2026-12-22). */
export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("text-xs font-semibold text-fg-2", className)}>{children}</span>;
}

/**
 * A titled group of rows or content, with an optional count and action on the right.
 * `sm` (default) labels it with an eyebrow; `lg` is a real heading, for a page
 * that reads top to bottom in sections (the context column's overview).
 */
export function Section({
  title,
  count,
  action,
  size = "sm",
  children,
  className,
}: {
  title: ReactNode;
  count?: number;
  action?: ReactNode;
  size?: "sm" | "lg";
  children: ReactNode;
  className?: string;
}) {
  if (size === "lg") {
    return (
      <section className={cn("mt-4 border-t border-line pt-4 first:mt-0 first:border-t-0 first:pt-0", className)}>
        <div className="flex items-center gap-2 px-2.5 pb-1.5">
          <h3 className="m-0 text-title leading-tight font-[750] tracking-[-0.01em] text-fg first-letter:uppercase">{title}</h3>
          {count !== undefined && <span className="rounded-full bg-surface-2 px-2 py-px text-xs font-semibold tabular-nums text-fg-2">{count}</span>}
          <span className="flex-1" />
          {action}
        </div>
        {children}
      </section>
    );
  }
  return (
    <section className={cn("mt-3 first:mt-0", className)}>
      <div className="flex items-center gap-2 px-2.5 pb-1 pt-1">
        <Eyebrow>{title}</Eyebrow>
        {count !== undefined && <span className="text-2xs font-semibold tabular-nums text-fg-2">{count}</span>}
        <span className="flex-1" />
        {action}
      </div>
      {children}
    </section>
  );
}

/** A card: white panel, hairline, the card radius; an optional head with title and actions. */
export function Panel({
  title,
  count,
  actions,
  children,
  className,
}: {
  title?: ReactNode;
  count?: number;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("overflow-hidden rounded-card border border-line bg-surface", className)}>
      {(title || actions) && (
        // Wraps: on a phone the actions (filter chips) go under the title instead of off the edge.
        <div className="flex min-h-12 flex-wrap items-center gap-2 border-b border-line px-[18px] py-2">
          {title && <Eyebrow className="whitespace-nowrap text-fg">{title}</Eyebrow>}
          {count !== undefined && count > 0 && <span className="text-xs font-bold tabular-nums text-bad">{count}</span>}
          <span className="flex-1" />
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

/** A heading: `md` for a pane or a chat, `lg` for the thing a page is about (an agent, a project, a run). */
export function Title({ children, size = "md", className }: { children: ReactNode; size?: "md" | "lg"; className?: string }) {
  return <h1 className={cn("m-0 font-semibold tracking-[-0.01em] text-fg", size === "lg" ? "text-2xl" : "text-xl", className)}>{children}</h1>;
}

/**
 * The head of a pane of the workpane: one small row that stays at the pane's top while what is under it scrolls —
 * what the pane shows (a mark and its name), and at its end what can be done with it. The chat, a thing beside it
 * and the place's own views (its overview, its files, the lists of projects, agents, …) all carry this one, so a
 * title is in the same place and the same size whatever is open.
 *
 * `icon` is a glyph's name: on a tile in `hue` where the pane is a thing of a kind, plain otherwise; `lead` is a
 * mark of the pane's own instead (a chat's signal). `title` as text is the pane's heading; as a node it is put
 * as it is (the chat's name is a menu). `before` is whose it is (`PlaceCrumb`), `after` follows the title (a count); the children are the row's end.
 */
export function PaneHead({
  icon,
  hue,
  lead,
  before,
  title,
  after,
  level = 2,
  kind,
  children,
  className,
}: {
  icon?: string;
  hue?: string;
  lead?: ReactNode;
  before?: ReactNode;
  title: ReactNode;
  after?: ReactNode;
  level?: 1 | 2;
  /** What the mark stands for ("Whiteboard"), as its tooltip. */
  kind?: string;
  children?: ReactNode;
  className?: string;
}) {
  const H = level === 1 ? "h1" : "h2";
  return (
    // pane-head: the shell keeps it the pane's full width (shell.css); the tests find a pane's title by it.
    <header className={cn("pane-head flex min-h-11 flex-none items-center gap-2 border-b border-line px-3 py-1.5", className)}>
      {lead ??
        (icon &&
          (hue ? (
            <span className="grid size-6 flex-none place-items-center rounded-md" style={{ background: `color-mix(in srgb, ${hue} 16%, var(--color-surface))`, color: hue }} title={kind}>
              <Icon name={icon} className="ms-sm" />
            </span>
          ) : (
            <span className="grid size-6 flex-none place-items-center text-fg-2" title={kind}>
              <Icon name={icon} className="ms-sm" />
            </span>
          )))}
      {before}
      {typeof title === "string" ? (
        <H className="m-0 min-w-0 truncate text-sm font-semibold text-fg" title={title}>
          {title}
        </H>
      ) : (
        title
      )}
      {after}
      <span className="min-w-2 flex-1" />
      {children}
    </header>
  );
}

/**
 * The end of the pane's head, for what is shown under it: the pane (the context column) names the view in its
 * head and leaves the row's end to the view — how many it lists, what adds one (`PaneEnd`).
 */
export const PaneEndSlot = createContext<{ after: HTMLElement | null; end: HTMLElement | null }>({ after: null, end: null });

/** A view's own part of its pane's head: what follows the title (a count) and the row's end (its actions). Nothing where the view is not in a pane. */
export function PaneEnd({ after, children }: { after?: ReactNode; children?: ReactNode }) {
  const slot = useContext(PaneEndSlot);
  return (
    <>
      {slot.after && after ? createPortal(after, slot.after) : null}
      {slot.end && children ? createPortal(children, slot.end) : null}
    </>
  );
}

/** Where the shell puts the head of the page it shows: over the page, as wide as the window leaves it. */
export const PageHeadSlot = createContext<HTMLElement | null>(null);

/**
 * A page's head: the same small row the panes of the workpane have (`PaneHead`) — its mark, its name, a grey word
 * or two after it, its actions at the end. The shell keeps it at the top while the page scrolls; where there is no
 * such place for it (an entry beside its list, the machine's own pages) it stands where it is written. What needs
 * a sentence is said on the page, not in its head.
 */
export function PageHeader({ title, sub, actions, icon, before }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; icon?: string; before?: ReactNode }) {
  const slot = useContext(PageHeadSlot);
  const head = (
    <PaneHead level={1} icon={icon} before={before} title={title} after={sub && <span className="flex min-w-0 items-center gap-2 text-xs text-fg-2">{sub}</span>} className={cn("page-head flex-wrap gap-y-1", slot ? "px-5!" : "px-0!")}>
      {actions}
    </PaneHead>
  );
  return slot ? createPortal(head, slot) : head;
}

/**
 * A page's column: `narrow` for a form or a fresh pane in the conversation
 * column (new chat, new agent, the editors), `wide` for a page of the
 * workspace (git, trash, workspaces). Its parts stack with one gap.
 */
export function Page({ children, width = "wide", className }: { children: ReactNode; width?: "narrow" | "wide"; className?: string }) {
  return (
    <div
      className={cn(
        "mx-auto flex w-full animate-rise flex-col gap-4",
        // new-chat: shell.css gives a pane in the conversation column room for the context's sign.
        width === "narrow" ? "new-chat max-w-[640px]" : "max-w-[960px]",
        className
      )}
    >
      {children}
    </div>
  );
}

/** The big round mark of an agent or a project: its emoji in the accent's wash. */
export function Avatar({ children }: { children: ReactNode }) {
  return <span className="grid size-14 flex-none place-items-center rounded-full bg-accent-soft text-[28px] leading-none">{children}</span>;
}

/** An icon in a tonal circle, leading a panel row. */
export function RowIcon({ name }: { name: string }) {
  return (
    <span className="grid size-8 flex-none place-items-center rounded-full bg-accent-soft text-on-accent-soft">
      <Icon name={name} className="text-[17px]" />
    </span>
  );
}

/**
 * A row of a panel that lists parts of something (an agent's workflows,
 * a project's links): an icon, a title, what it holds under it, an action.
 * Rows in one panel sit a hairline apart (`PanelRows`).
 */
export function PanelRow({
  icon,
  title,
  children,
  action,
  className,
  ...data
}: { icon: string; title: ReactNode; children?: ReactNode; action?: ReactNode; className?: string } & { [k: `data-${string}`]: string | undefined }) {
  return (
    <div className={cn("flex items-center gap-3.5 px-[18px] py-3", className)} {...data}>
      <RowIcon name={icon} />
      <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
        <span className="flex items-center gap-2 text-base font-medium text-fg">{title}</span>
        {children}
      </span>
      {action}
    </div>
  );
}

export function PanelRows({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("flex flex-col divide-y divide-line py-1", className)}>{children}</div>;
}

/** A panel's list of facts, hairlines between them; `compact` puts label and value on one line (the context column). */
const CompactFacts = createContext(false);

export function Facts({ compact = false, children }: { compact?: boolean; children: ReactNode }) {
  return (
    <CompactFacts.Provider value={compact}>
      <div className="py-1 [&>*+*]:border-t [&>*+*]:border-line">{children}</div>
    </CompactFacts.Provider>
  );
}

export function Fact({ label, dim, mono, children }: { label: ReactNode; dim?: boolean; mono?: boolean; children: ReactNode }) {
  const compact = useContext(CompactFacts);
  return (
    <div className={cn("flex", compact ? "items-baseline gap-3 px-3.5 py-1.5" : "flex-col gap-[3px] px-[18px] py-2.5")}>
      <Eyebrow className={cn(compact && "w-[84px] flex-none")}>{label}</Eyebrow>
      <span
        className={cn(
          "flex min-w-0 flex-wrap items-center gap-2 break-words",
          compact ? "text-xs" : "text-sm",
          dim ? "text-fg-2" : "text-fg",
          mono && "font-mono break-all"
        )}
      >
        {children}
      </span>
    </div>
  );
}

/** A number with its label over it: a run's duration, its cost, a workflow's steps. Several sit in a wrapping row. */
export function Stat({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <Eyebrow className="mb-px block">{label}</Eyebrow>
      <div className="font-mono text-md font-medium tabular-nums text-fg">{children}</div>
    </div>
  );
}

/**
 * Raw text: a log, a source file, what a command printed. Flush in a panel
 * by default; `boxed` is a tinted block inside other content. It scrolls
 * inside its height, which the caller sets (`max-h-56`, `h-full`).
 */
export function Pre({ children, boxed, className }: { children: ReactNode; boxed?: boolean; className?: string }) {
  return (
    <pre
      className={cn(
        "m-0 overflow-auto font-mono leading-[1.55] break-words whitespace-pre-wrap text-fg-2",
        boxed ? "rounded-control bg-surface-2 px-3 py-2 text-xs" : "px-[18px] py-3.5 text-xs",
        className,
      )}
    >
      {children}
    </pre>
  );
}
