import { forwardRef, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { Icon } from "../shared";
import { cn } from "./cn";

const controlBase =
  "rounded-control border border-line bg-surface text-fg placeholder:text-fg-2 " +
  "focus:border-accent focus:outline-none disabled:opacity-60";

/** Which utilities a default competes with: a caller's `h-7` replaces the default `h-9`, `w-auto` the default `w-full`. */
const GROUPS: Array<[RegExp, RegExp]> = [
  [/^font-(sans|mono|reading|serif)$/, /^font-(sans|mono|reading|serif)$/],
  [/^text-(3xs|2xs|xs|sm|base|md|title|lg|xl)$/, /^text-(3xs|2xs|xs|sm|base|md|title|lg|xl|2xl|\[\d)/],
  [/^w-/, /^w-/],
  [/^h-/, /^h-/],
  [/^px-/, /^px-/],
  [/^pr-/, /^(pr|px)-/],
  [/^py-/, /^py-/],
  [/^leading-/, /^leading-/],
];

/**
 * The shared control look plus per-control defaults. A default gives way to
 * the caller's utility of the same kind (`font-mono text-sm` on a markdown
 * box, `h-7` on a compact field): two utilities of one kind on an element
 * are decided by stylesheet order, not by who asked.
 */
function control(defaults: string, className?: string): string {
  const mine = (className ?? "").split(/\s+/).filter(Boolean);
  const kept = defaults.split(" ").filter((d) => {
    const group = GROUPS.find(([own]) => own.test(d));
    return !group || !mine.some((m) => group[1].test(m));
  });
  return cn(controlBase, ...kept, className);
}

export const TextField = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function TextField({ className, ...rest }, ref) {
  return <input ref={ref} className={control("w-full h-9 px-3 font-sans text-base", className)} {...rest} />;
});

/** A search or a filter: a round field with a glass in it. `className` places it (its width); `md` is as tall as the buttons of a form. */
export function SearchField({ size = "sm", icon = "search", className, ...rest }: { size?: "sm" | "md"; icon?: string } & Omit<InputHTMLAttributes<HTMLInputElement>, "size">) {
  return (
    <label className={cn("relative block min-w-0", className)}>
      <Icon name={icon} className="ms-sm pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-fg-2" />
      <TextField type="search" className={cn("rounded-full pl-8 text-sm", size === "sm" ? "h-7" : "h-8")} {...rest} />
    </label>
  );
}

export const TextArea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function TextArea({ className, ...rest }, ref) {
  return <textarea ref={ref} className={control("w-full px-3 py-2 font-sans text-base leading-normal", className)} {...rest} />;
});

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { children: ReactNode }) {
  return (
    <select className={control("w-full h-9 cursor-pointer px-3 pr-8 font-sans text-base", className)} {...rest}>
      {children}
    </select>
  );
}

/** A label above a control, with an optional hint under it. */
export function Field({ label, hint, children, className }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cn("flex flex-col gap-1.5", className)}>
      <span className="text-sm font-semibold text-fg">{label}</span>
      {children}
      {hint && <span className="text-xs text-fg-2">{hint}</span>}
    </label>
  );
}

/** A form inside a panel: fields stacked, the panel's padding. */
export function FormStack({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("flex flex-col gap-3.5 p-[18px]", className)}>{children}</div>;
}

/** Fields side by side, stacked on a narrow screen. */
export function FieldRow({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("flex flex-wrap items-end gap-2.5 max-[900px]:flex-col max-[900px]:items-stretch", className)}>{children}</div>;
}

/**
 * A checkbox with what it turns on. `hint` follows the label in grey; the
 * whole line is the label, so `getByLabel` finds the box by either. `mono`
 * sets the label as an identifier (a slug, a skill name).
 */
export function Checkbox({
  checked,
  onChange,
  children,
  hint,
  mono,
  disabled,
  className,
}: {
  checked: boolean;
  onChange: (on: boolean) => void;
  children: ReactNode;
  hint?: ReactNode;
  mono?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <label className={cn("flex cursor-pointer items-center gap-2 text-sm text-fg", disabled && "cursor-default opacity-60", className)}>
      <input type="checkbox" className="size-[15px] flex-none accent-accent" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="min-w-0">
        {mono ? <b className="font-mono text-xs font-semibold">{children}</b> : children}
        {hint && <span className="text-xs text-fg-2"> — {hint}</span>}
      </span>
    </label>
  );
}

/** The look of an on/off switch, for a control that is a switch as a whole (a row with a label). */
export function SwitchTrack({ checked }: { checked: boolean }) {
  return (
    <span aria-hidden className={cn("relative inline-block h-6 w-11 flex-none rounded-full border-2 transition-colors", checked ? "border-accent bg-accent" : "border-line bg-surface-2")}>
      <span className={cn("absolute top-1/2 size-4 -translate-y-1/2 rounded-full transition-[left,background-color]", checked ? "left-[22px] bg-on-accent" : "left-1 bg-fg-2")} />
    </span>
  );
}

/**
 * An on/off switch: a checkbox that looks like the track, so a <label> can
 * name it (`id` + htmlFor) and a form or a test treats it as a checkbox.
 * Without a visible label, `label` is what a screen reader says.
 */
export function Switch({ checked, onChange, label, id, disabled }: { checked: boolean; onChange: (on: boolean) => void; label?: string; id?: string; disabled?: boolean }) {
  return (
    <input
      id={id}
      type="checkbox"
      checked={checked}
      disabled={disabled}
      aria-label={label}
      title={label}
      onChange={(e) => onChange(e.target.checked)}
      className={
        "relative m-0 h-6 w-11 flex-none cursor-pointer appearance-none rounded-full border-2 border-line bg-surface-2 transition-colors " +
        "before:absolute before:top-1/2 before:left-1 before:size-4 before:-translate-y-1/2 before:rounded-full before:bg-fg-2 before:transition-[left,background-color] " +
        "checked:border-accent checked:bg-accent checked:before:left-[22px] checked:before:bg-on-accent " +
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-default disabled:opacity-50"
      }
    />
  );
}

/** A switch as a row: headline, optional supporting text, and the toggle. */
export function SwitchRow({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      type="button"
      className="flex cursor-pointer items-center gap-4 rounded-control border-0 bg-transparent py-2 pr-3 pl-2 text-left transition-colors hover:bg-surface-2"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
    >
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-base text-fg">{label}</span>
        {hint && <span className="text-xs text-fg-2">{hint}</span>}
      </span>
      <SwitchTrack checked={checked} />
    </button>
  );
}
