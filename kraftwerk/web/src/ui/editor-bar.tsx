import { useState, type CSSProperties, type ReactNode } from "react";
import { Icon } from "../shared";
import { t } from "../i18n";
import { cn } from "./cn";
import { Button, IconButton } from "./button";
import { Kbd } from "./feedback";
import { MenuItem, MenuSep, Popover } from "./menu";

/**
 * What an editor of a thing (slides, a whiteboard) is built from, so all of them are used the same way:
 *
 * - one row on top (`EditorBar`): what you put in on the left (`BarGroup`, `UndoRedo`), after `BarGap` how it
 *   looks and the one thing you do with it; whatever is rare is in `MoreMenu` at the end, removing it last;
 * - over what is selected a small bar (`SelectionBar`) with what is changed most, the rest in a panel beside it
 *   (`SidePanel`);
 * - at the bottom right the zoom (`ZoomControl`) and the keys (`KeysHelp`).
 */
export function EditorBar({ label, children }: { label: string; children: ReactNode }) {
  return (
    <header className="flex flex-wrap items-center gap-2" aria-label={label}>
      {children}
    </header>
  );
}

/** Buttons that belong together, in one frame. With a `label` it is a toolbar of its own. */
export function BarGroup({ label, className, children }: { label?: string; className?: string; children: ReactNode }) {
  return (
    <div className={cn("relative flex items-center gap-0.5 rounded-full border border-line bg-surface px-1.5 py-1", className)} role={label ? "toolbar" : undefined} aria-label={label}>
      {children}
    </div>
  );
}

/** What follows stands at the row's right end. */
export const BarGap = () => <span className="flex-1" />;

/** The hairline between parts of a bar. */
export const BarSep = () => <span className="mx-0.5 h-4 w-px flex-none bg-line" />;

/** Undo and redo; without a function there is nothing to take back. */
export function UndoRedo({ onUndo, onRedo }: { onUndo?: () => void; onRedo?: () => void }) {
  return (
    <BarGroup>
      <IconButton icon="undo" label={t("Undo (⌘Z)")} disabled={!onUndo} onClick={onUndo} />
      <IconButton icon="redo" label={t("Redo (⇧⌘Z)")} disabled={!onRedo} onClick={onRedo} />
    </BarGroup>
  );
}

/** Said only while something is not on disk yet; a screen reader and the tests can always ask. */
export function SaveState({ saving }: { saving: boolean }) {
  return (
    <span className={cn("text-xs text-fg-2", !saving && "sr-only")} role="status" aria-label={t("Save state")} data-state={saving ? "saving" : "saved"}>
      {saving ? t("Saving…") : t("Saved")}
    </span>
  );
}

/** − 100% +: the number shows all of it again. `k` is the scale, 1 = 100%. */
export function ZoomControl({ k, onZoom, onFit, fitLabel }: { k: number; onZoom: (factor: number) => void; onFit: () => void; fitLabel: string }) {
  return (
    <>
      <IconButton size="sm" icon="remove" label={t("Zoom out")} onClick={() => onZoom(1 / 1.25)} />
      <button type="button" className="h-7 min-w-[44px] cursor-pointer rounded-control border-0 bg-transparent px-1 text-xs text-fg-2 tabular-nums hover:bg-surface-2 hover:text-fg" title={fitLabel} aria-label={fitLabel} onClick={onFit}>
        {Math.round(k * 100)}%
      </button>
      <IconButton size="sm" icon="add" label={t("Zoom in")} onClick={() => onZoom(1.25)} />
    </>
  );
}

/** The keys and gestures of an editor, behind a "?". */
export function KeysHelp({ keys }: { keys: [keys: string, what: string][] }) {
  return (
    <Popover
      align="end"
      up
      className="w-[340px] max-w-[80vw]"
      label={t("Keys and gestures")}
      trigger={({ open, toggle }) => <IconButton size="sm" icon="help" label={t("Keys and gestures")} aria-haspopup="menu" aria-expanded={open} onClick={toggle} />}
    >
      {() => (
        <dl className="m-0 grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2 p-2 text-sm">
          {keys.map(([k, what]) => (
            <div key={k} className="contents">
              <dt className="justify-self-start whitespace-nowrap">
                <Kbd>{k}</Kbd>
              </dt>
              <dd className="m-0 text-fg-2">{what}</dd>
            </div>
          ))}
        </dl>
      )}
    </Popover>
  );
}

/** Everything about the thing that is not needed all the time: share, download, versions — and, last, removing it, which asks once. */
export function MoreMenu({ children, remove }: { children: (close: () => void) => ReactNode; remove?: { label: string; onRemove: () => void } }) {
  return (
    <Popover
      align="end"
      label={t("More actions")}
      className="w-[290px]"
      trigger={({ open, toggle }) => <IconButton icon="more_horiz" label={t("More actions")} aria-haspopup="menu" aria-expanded={open} onClick={toggle} />}
    >
      {(close) => (
        <>
          {children(close)}
          {remove && (
            <>
              <MenuSep />
              <RemoveItem {...remove} />
            </>
          )}
        </>
      )}
    </Popover>
  );
}

function RemoveItem({ label, onRemove }: { label: string; onRemove: () => void }) {
  const [asked, setAsked] = useState(false);
  if (!asked) return <MenuItem icon="delete" title={label} danger onClick={() => setAsked(true)} />;
  return (
    <div className="flex items-center gap-1 px-1 py-0.5">
      <Button size="sm" variant="danger" icon="delete" onClick={onRemove}>
        {t("Move to trash")}
      </Button>
      <Button size="sm" variant="quiet" onClick={() => setAsked(false)}>
        {t("Keep")}
      </Button>
    </div>
  );
}

/** The bar at what is selected. A press on it is not a press on what lies under it; with `keepFocus` the text being typed keeps the cursor. */
export function SelectionBar({ label, className, style, keepFocus, children }: { label: string; className?: string; style?: CSSProperties; keepFocus?: boolean; children: ReactNode }) {
  return (
    <div
      role="toolbar"
      aria-label={label}
      className={cn("absolute z-30 flex items-center gap-0.5 whitespace-nowrap rounded-full border border-line bg-surface px-2 py-1 text-xs text-fg shadow-pop", className)}
      style={style}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => keepFocus && e.preventDefault()}
    >
      {children}
    </div>
  );
}

/** A panel beside what is edited: what it is, what belongs in its head, and the way to put it away. */
export function SidePanel({ label, icon, title, head, closeLabel, onClose, children }: { label: string; icon: string; title: ReactNode; head?: ReactNode; closeLabel: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="sticky top-3 flex max-h-[calc(100vh-170px)] min-w-0 flex-col gap-3 overflow-auto rounded-xl border border-line bg-surface p-3 text-sm" role="region" aria-label={label}>
      <div className="flex min-w-0 items-center gap-2">
        <Icon name={icon} className="ms-sm flex-none text-fg-2" />
        <span className="min-w-0 truncate font-semibold">{title}</span>
        <span className="flex-1" />
        {head}
        <IconButton icon="close" label={closeLabel} size="sm" onClick={onClose} />
      </div>
      {children}
    </div>
  );
}
