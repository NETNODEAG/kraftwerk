import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { api, failure, useApi } from "./api";
import { t } from "./i18n";
import { PHONE, useMedia } from "./shared";
import { kept, keptInTab } from "./storage";
import { cn, IconButton, Loading, Notice } from "./ui";

/**
 * The terminal at the bottom of every page: the person's own shell on this machine, in the workspace's folder
 * (server: core/terminals.ts). ⌘J (Ctrl+J elsewhere) or the button in the top bar opens and folds it. The shells are the
 * server's, so folding, reloading or going elsewhere leaves them running. While it is open it takes its height
 * off the page (`--dock-h`, tokens.css). The emulator is a chunk of its own, loaded with the first terminal.
 */

const TerminalView = lazy(() => import("./terminal-view"));

const OPEN_KEY = "kw-terminal-open";
const HEIGHT_KEY = "kw-terminal-h";
const MIN_H = 120;

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
const SHORTCUT = isMac ? "⌘J" : "Ctrl+J";

let open = keptInTab.get(OPEN_KEY) === "1";
const listeners = new Set<() => void>();
function setOpen(next: boolean): void {
  open = next;
  keptInTab.set(OPEN_KEY, next ? "1" : null);
  for (const fn of listeners) fn();
}
const useOpen = (): boolean =>
  useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => open,
  );

/** The button in the top bar. */
export function TerminalButton() {
  const up = useOpen();
  return <IconButton icon="terminal" label={t("Terminal ({keys})", { keys: SHORTCUT })} pressed={up} className="terminal-toggle" onClick={() => setOpen(!up)} />;
}

/** A quiet button on the dark ground, in the light theme too. */
const ON_DARK = "!text-[#b4bbc3] hover:!bg-white/12 hover:!text-white";

const clampH = (px: number): number => Math.round(Math.max(MIN_H, Math.min(px, window.innerHeight - 160)));

export function TerminalDock() {
  const up = useOpen();
  const phone = useMedia(PHONE);
  // Before anything on the page sees the key, a terminal included: from inside one it folds it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "j" || e.altKey || e.shiftKey || (isMac ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) setOpen(!open);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  return up && !phone ? <Dock /> : null;
}

function Dock() {
  const list = useApi("terminal.list", {}, { interval: 10_000 })?.terminals;
  const [current, setCurrent] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [height, setHeight] = useState(() => clampH(Number(kept.get(HEIGHT_KEY)) || 320));
  const panel = useRef<HTMLElement>(null);
  const opening = useRef(false);
  /** Whether a terminal was seen in this dock: the last one gone folds it; none at the start opens one. */
  const had = useRef(false);

  const add = async () => {
    if (opening.current) return;
    opening.current = true;
    setError("");
    // The view gives it its real size as soon as it is measured.
    const r = await api.request("terminal.open", { body: { cols: 100, rows: 20 } }).finally(() => (opening.current = false));
    if (r.ok) setCurrent((r.data as { id: string }).id);
    else setError(failure(r));
  };
  useEffect(() => {
    if (!list) return;
    if (list.length) had.current = true;
    else if (had.current) setOpen(false);
    else void add();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list]);

  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--dock-h", `${height}px`);
    return () => void root.style.removeProperty("--dock-h");
  }, [height]);
  useEffect(() => {
    const fit = () => setHeight((h) => clampH(h));
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  // What is typed here is the shell's: Escape does not leave the page's thing, a letter does not open the palette.
  useEffect(() => {
    const el = panel.current;
    const keep = (e: KeyboardEvent) => e.stopPropagation();
    el?.addEventListener("keydown", keep);
    return () => el?.removeEventListener("keydown", keep);
  }, []);

  // One just opened may not be in the list yet.
  const shown = current && (!list || list.some((x) => x.id === current) || !had.current) ? current : (list?.[list.length - 1]?.id ?? current);
  return (
    // terminal-dock: the tests find it by this name. Dark in both themes, as terminals are: programs choose their colours for it.
    <section ref={panel} className="terminal-dock fixed inset-x-0 bottom-0 z-aside flex flex-col border-t border-line bg-[#0f1113] text-[#eceef0]" style={{ height }} aria-label={t("Terminal")}>
      <div
        className="absolute inset-x-0 -top-1 z-1 h-2 cursor-row-resize touch-none"
        role="separator"
        aria-orientation="horizontal"
        aria-label={t("Resize the terminal")}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && setHeight(clampH(window.innerHeight - e.clientY))}
        onLostPointerCapture={() => kept.set(HEIGHT_KEY, String(height))}
      />
      <div className="flex h-9 flex-none items-center gap-1 px-2">
        <div className="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none]" role="tablist" aria-label={t("Terminals")}>
          {(list ?? []).map((x, i) => (
            <span key={x.id} className={cn("group inline-flex h-7 flex-none items-center rounded-control text-sm", x.id === shown ? "bg-white/12" : "text-[#b4bbc3] hover:bg-white/6")}>
              <button type="button" role="tab" aria-selected={x.id === shown} className="h-7 cursor-pointer pr-1 pl-2.5" onClick={() => setCurrent(x.id)}>
                {x.title} {i + 1}
              </button>
              <button
                type="button"
                className="mr-1 grid size-5 cursor-pointer place-items-center rounded-sm opacity-60 hover:bg-white/12 hover:opacity-100"
                aria-label={t("Close terminal {n}", { n: i + 1 })}
                title={t("Close: ends the shell and what runs in it")}
                onClick={() => void api.request("terminal.close", { id: x.id }).then((r) => setError(failure(r)))}
              >
                ×
              </button>
            </span>
          ))}
        </div>
        <IconButton icon="add" size="sm" label={t("New terminal")} className={ON_DARK} onClick={() => void add()} />
        <span className="flex-1" />
        <IconButton icon="keyboard_arrow_down" size="sm" label={t("Hide the terminal ({keys}); it keeps running", { keys: SHORTCUT })} className={ON_DARK} onClick={() => setOpen(false)} />
      </div>
      {error && <div className="px-3 pb-2"><Notice tone="bad">{error}</Notice></div>}
      <div className="min-h-0 flex-1 px-3 pb-2">
        {shown && (
          <Suspense fallback={<Loading />}>
            <TerminalView key={shown} id={shown} />
          </Suspense>
        )}
      </div>
    </section>
  );
}
