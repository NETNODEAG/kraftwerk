/**
 * Dictation in a message box (see dictation.ts). Idle, a microphone beside the paperclip. While it listens
 * the box itself is the recorder: the text shows the words heard so far, greyed, where they will go, and
 * the bottom row is ✕, the level, the time and Insert. Nothing in it is coloured: it is part of the box.
 */
import { useEffect, useRef, useState } from "react";
import { Button, cn, IconButton } from "../ui";
import { inDesktopApp, useDictation, type DictationView } from "./dictation";
import { t } from "../i18n";

const clock = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** How many bars the level line keeps: about the last nine seconds; a narrow box shows the newest. */
const BARS = 90;

/** The level of the last seconds as a line of bars that moves left. */
function LevelLine({ view }: { view: DictationView }) {
  const [bars, setBars] = useState<number[]>(() => Array(BARS).fill(0));
  useEffect(() => {
    if (view.phase === "listening") setBars((b) => [...b.slice(1), view.level]);
  }, [view.elapsed]);
  return (
    <span className="flex h-6 min-w-0 flex-1 items-center justify-end gap-[3px] overflow-hidden" aria-hidden="true">
      {bars.map((l, i) => (
        <span key={i} className="w-[3px] flex-none rounded-full bg-fg-2/70" style={{ height: `${Math.max(3, Math.round(22 * Math.min(1, l)))}px` }} />
      ))}
    </span>
  );
}

/** The box's bottom row while dictating: ✕, the level, the time, Insert. */
function Recorder({ view, onCancel, onInsert }: { view: DictationView; onCancel: () => void; onInsert: () => void }) {
  const listening = view.phase === "listening";
  return (
    <div className="dictation-recorder flex min-w-0 flex-1 items-center gap-2" role="group" aria-label={t("Dictation")}>
      <IconButton icon="close" label={t("Discard dictation")} className="size-8 rounded-full [&_.ms]:text-[19px]" disabled={view.phase === "finishing"} onClick={onCancel} />
      {listening ? (
        <LevelLine view={view} />
      ) : (
        <span className="min-w-0 flex-1 truncate text-sm text-fg-2" role="status">
          {view.phase === "starting" ? t("Opening the microphone…") : t("Writing it down…")}
        </span>
      )}
      {listening && <span className="flex-none font-mono text-xs text-fg-2 tabular-nums">{clock(view.elapsed)}</span>}
      <Button
        size="sm"
        icon="check"
        busy={view.phase === "finishing"}
        disabled={!listening}
        className="flex-none rounded-full"
        onMouseDown={(e) => e.preventDefault()}
        onClick={onInsert}
        aria-label={t("Stop dictating and insert the text")}
        title={t("Stop and insert the text where the cursor was (it is not sent)")}
      >
        {t("Insert")}
      </Button>
    </div>
  );
}

/**
 * The text while dictating, in the field's place: what is there, and the words heard so far (greyed) where
 * the caret was. `className` is the field's, so nothing moves.
 */
function Preview({ value, caret, view, className }: { value: string; caret: [number, number]; view: DictationView; className: string }) {
  const [a, b] = [Math.min(caret[0], value.length), Math.min(caret[1], value.length)];
  const heard = view.warning || view.words || (view.phase === "listening" ? t("Listening… speak now") : "");
  return (
    <div className={cn(className, "whitespace-pre-wrap break-words")} role="status" aria-live="polite" aria-label={t("Dictated text")}>
      {value.slice(0, a)}
      {heard && (
        <span className={cn("text-fg-2", !view.words && "italic")}>
          {value.slice(0, a) && !/\s$/.test(value.slice(0, a)) ? " " : ""}
          {heard}
          {value.slice(b) && !/^\s/.test(value.slice(b)) ? " " : ""}
        </span>
      )}
      {value.slice(b)}
    </div>
  );
}

/**
 * Dictation for a text field: the microphone button, the recorder row and the preview that stand in for the
 * field's bottom row and text while it runs, and the text inserted where the caret was when it started.
 * Nothing in the desktop app, which dictates itself (⌘⇧D).
 */
export function useFieldDictation({
  field,
  value,
  setValue,
  onProblem,
  buttonClassName = "size-8 rounded-full [&_.ms]:text-[19px]",
}: {
  field: React.RefObject<HTMLTextAreaElement | HTMLInputElement | null>;
  value: string;
  setValue: (v: string) => void;
  onProblem: (message: string) => void;
  /** The button's size, to match the paperclip beside it. */
  buttonClassName?: string;
}) {
  const caret = useRef<[number, number]>([0, 0]);
  const latest = useRef(value);
  latest.current = value;
  const { view, start, stop } = useDictation((text) => {
    const v = latest.current;
    const [a, b] = [Math.min(caret.current[0], v.length), Math.min(caret.current[1], v.length)];
    const before = v.slice(0, a);
    const after = v.slice(b);
    const lead = before && !/\s$/.test(before) ? " " : "";
    const tail = after && !/^\s/.test(after) ? " " : "";
    setValue(before + lead + text + tail + after);
    const at = (before + lead + text).length;
    requestAnimationFrame(() => {
      const el = field.current;
      if (!el) return;
      el.focus();
      el.selectionStart = el.selectionEnd = at;
    });
  }, onProblem);
  const available = !inDesktopApp();
  const active = available && view.phase !== "idle";
  const begin = () => {
    onProblem(""); // the last dictation's message goes with the next one
    const el = field.current;
    const end = latest.current.length;
    caret.current = el ? [el.selectionStart ?? end, el.selectionEnd ?? end] : [end, end];
    void start();
  };
  return {
    available,
    /** While true, show `preview` in the field's place and `recorder` in place of the bottom row. */
    active,
    button: available ? (
      <IconButton
        icon="mic"
        label={t("Dictate")}
        title={t("Dictate: speak, and the text is written into the message (transcribed in this workspace; the audio goes nowhere else)")}
        className={buttonClassName}
        onMouseDown={(e) => e.preventDefault() /* keep the caret where it is: the text goes there */}
        onClick={begin}
      />
    ) : null,
    recorder: active ? <Recorder view={view} onCancel={() => void stop(true)} onInsert={() => void stop(false)} /> : null,
    preview: (className: string) => (active ? <Preview value={value} caret={caret.current} view={view} className={className} /> : null),
  };
}

