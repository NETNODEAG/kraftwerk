import type { ButtonHTMLAttributes, MouseEventHandler, ReactNode } from "react";
import { Icon, Link } from "../shared";
import { cn } from "./cn";

/**
 * Buttons. Three kinds, so a screen reads at a glance:
 * - primary: the one thing this screen is for (filled, the workspace accent)
 * - secondary: a real action next to it (hairline)
 * - quiet: everything else (text only, a tint on hover)
 * plus `danger` for what deletes or stops. All share the control radius;
 * pills are for status labels only. `href` makes it a hash link; with
 * `external` it is a plain link that opens in a new tab (a raw file, the cloud).
 */
export type ButtonVariant = "primary" | "secondary" | "quiet" | "danger";

const base =
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-control font-medium transition-colors " +
  "disabled:cursor-default disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-live cursor-pointer no-underline";
const variants: Record<ButtonVariant, string> = {
  primary: "bg-accent text-on-accent hover:bg-accent-hover",
  secondary: "border border-line bg-transparent text-fg hover:bg-surface-2",
  quiet: "bg-transparent text-fg-2 hover:bg-surface-2 hover:text-fg",
  danger: "bg-transparent text-bad hover:bg-bad-soft",
};
const sizes = { sm: "h-7 px-2.5 text-sm", md: "h-9 px-3.5 text-base" };

export function buttonClass(variant: ButtonVariant = "secondary", size: "sm" | "md" = "md", extra?: string): string {
  return cn(base, variants[variant], sizes[size], extra);
}

type Common = {
  variant?: ButtonVariant;
  size?: "sm" | "md";
  /** A Material Symbols name shown before the label. */
  icon?: string;
  /** Spinner instead of the icon, and disabled. */
  busy?: boolean;
  children?: ReactNode;
  className?: string;
};

export function Button({
  variant = "secondary",
  size = "md",
  icon,
  busy,
  children,
  className,
  href,
  external,
  ...rest
}: Common & { href?: string; external?: boolean } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className">) {
  const inner = (
    <>
      {(icon || busy) && <Icon name={busy ? "progress_activity" : icon!} className="ms-sm" />}
      {children}
    </>
  );
  const cls = buttonClass(variant, size, className);
  if (href && external)
    return (
      <a href={href} target="_blank" rel="noreferrer" className={cls} title={rest.title} aria-label={rest["aria-label"]} onClick={rest.onClick as MouseEventHandler<HTMLAnchorElement> | undefined}>
        {inner}
      </a>
    );
  if (href)
    return (
      <Link href={href} className={cls} title={rest.title} aria-label={rest["aria-label"]} onClick={rest.onClick as MouseEventHandler<HTMLAnchorElement> | undefined}>
        {inner}
      </Link>
    );
  return (
    <button type="button" className={cls} {...rest} disabled={busy || rest.disabled}>
      {inner}
    </button>
  );
}

/**
 * An icon-only button. `label` is required: it is the tooltip and what a
 * screen reader says. `pressed` is a switch, or the tool in hand, that is on.
 */
export function IconButton({
  icon,
  label,
  variant = "quiet",
  size = "md",
  pressed,
  className,
  href,
  ...rest
}: { icon: string; label: string; pressed?: boolean; variant?: "quiet" | "danger"; size?: "sm" | "md"; className?: string; href?: string } & Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "className"
>) {
  const cls = cn(
    "inline-grid shrink-0 place-items-center rounded-control transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-default no-underline",
    variant === "danger" ? "text-bad hover:bg-bad-soft" : pressed ? "bg-accent-soft text-on-accent-soft" : "text-fg-2 hover:bg-surface-2 hover:text-fg",
    size === "sm" ? "size-7" : "size-8",
    className
  );
  if (href) return <Link href={href} className={cls} title={label} aria-label={label}><Icon name={icon} className="ms-sm" /></Link>;
  return (
    <button type="button" className={cls} title={label} aria-label={label} aria-pressed={pressed} {...rest}>
      <Icon name={icon} className="ms-sm" />
    </button>
  );
}

/** How a toolbar's button looks (`ToolButton`), for a link that stands among them. */
export function toolButtonClass(size: "sm" | "md" = "sm", opts: { pressed?: boolean; framed?: boolean } = {}, extra?: string): string {
  const { pressed, framed } = opts;
  return cn(
    "inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-control text-sm no-underline transition-colors disabled:cursor-default disabled:opacity-45",
    size === "sm" ? "h-7 min-w-7 px-1" : "h-8 min-w-8 px-2",
    framed && "border",
    pressed ? cn("bg-accent-soft text-on-accent-soft", framed && "border-accent") : cn("text-fg-2 hover:bg-surface-2 hover:text-fg", framed && "border-line"),
    extra
  );
}

/**
 * A button of a toolbar: quiet and compact — an icon, a glyph or a short label, whatever it is given to hold.
 * `pressed` is a switch that is on, and says so (aria-pressed); `framed` gives it a hairline where such buttons
 * stand in a panel rather than in a bar. `md` is the height of a bar of its own (an editor's).
 */
export function ToolButton({
  size = "sm",
  pressed,
  framed,
  className,
  children,
  ...rest
}: { size?: "sm" | "md"; pressed?: boolean; framed?: boolean; className?: string; children: ReactNode } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className">) {
  return (
    <button type="button" aria-pressed={pressed} className={toolButtonClass(size, { pressed, framed }, className)} {...rest}>
      {children}
    </button>
  );
}
