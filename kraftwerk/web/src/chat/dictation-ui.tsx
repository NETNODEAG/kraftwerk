/** The dictation's button and its strip above the field (see dictation.ts). */
import { useRef } from "react";
import { Icon } from "../shared";
import { cn } from "../ui";
import { inDesktopApp, useDictation, type DictationView } from "./dictation";

const clock = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** Level bars: five bars that rise with the input. */
function Level({ level }: { level: number }) {
  return (
    <span className="inline-flex h-4 flex-none items-center gap-[2px]" aria-hidden="true">
      {[0.35, 0.7, 1, 0.7, 0.35].map((w, i) => (
        <span key={i} className="w-[3px] rounded-full bg-accent transition-[height] duration-100" style={{ height: `${Math.max(3, Math.round(16 * Math.min(1, level * w * 1.6)))}px` }} />
      ))}
    </span>
  );
}

/** What the dictation hears, above the field: level, live words, time, ✕. */
export function DictationStrip({ view, onCancel }: { view: DictationView; onCancel: () => void }) {
  if (view.phase === "idle") return null;
  const listening = view.phase === "listening";
  return (
    <div className="dictation-strip flex basis-full items-center gap-2 px-1 pb-1.5 text-sm" role="status" aria-live="polite">
      {listening ? <Level level={view.level} /> : <Icon name="progress_activity" className="ms-sm animate-spin text-fg-2" />}
      <span className={cn("min-w-0 flex-1 truncate [direction:rtl] text-left", view.words ? "text-fg" : "text-fg-2 italic")} title={view.words}>
        {/* rtl keeps the newest words in view; the bdi keeps the sentence itself left to right */}
        <bdi>
          {view.phase === "starting"
            ? "Opening the microphone…"
            : view.phase === "finishing"
              ? "Writing it down…"
              : view.warning || view.words || "Listening… speak now"}
        </bdi>
      </span>
      {listening && <span className="flex-none font-mono text-2xs text-fg-2 tabular-nums">{clock(view.elapsed)}</span>}
      {view.phase !== "finishing" && (
        <button
          type="button"
          className="inline-flex flex-none cursor-pointer rounded-full border-0 bg-transparent p-0.5 text-fg-2 hover:bg-surface-2 hover:text-fg"
          title="throw the dictation away"
          aria-label="discard dictation"
          onClick={onCancel}
        >
          <Icon name="close" className="ms-sm" />
        </button>
      )}
    </div>
  );
}

/** The microphone button: start, and while it listens, insert. */
export function MicButton({ view, onStart, onStop }: { view: DictationView; onStart: () => void; onStop: () => void }) {
  const on = view.phase === "listening";
  const busy = view.phase === "starting" || view.phase === "finishing";
  return (
    <button
      type="button"
      className={cn(
        "inline-grid size-8 flex-none cursor-pointer place-items-center rounded-full border-0 p-0 transition-colors disabled:cursor-default disabled:opacity-45",
        on ? "bg-bad text-white hover:brightness-110" : "bg-transparent text-fg-2 hover:bg-surface-2 hover:text-fg",
      )}
      disabled={busy}
      onMouseDown={(e) => e.preventDefault() /* keep the caret where it is: the text goes there */}
      onClick={on ? onStop : onStart}
      aria-label={on ? "stop dictating and insert the text" : "dictate"}
      aria-pressed={on}
      title={on ? "stop and insert the text (it is not sent)" : "dictate: speak, the text is written into the message (transcribed in this workspace, the audio goes nowhere else)"}
    >
      <Icon name={on ? "check" : "mic"} className="text-[19px]" />
    </button>
  );
}

/**
 * Dictation for a text field: the button, the strip, and the text inserted where the caret was when it
 * started (with a space between it and the words around it). Nothing in the desktop app, which dictates itself.
 */
export function useFieldDictation({
  field,
  value,
  setValue,
  onProblem,
}: {
  field: React.RefObject<HTMLTextAreaElement | HTMLInputElement | null>;
  value: string;
  setValue: (v: string) => void;
  onProblem: (message: string) => void;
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
  const begin = () => {
    onProblem(""); // the last dictation's message goes with the next one
    const el = field.current;
    caret.current = el ? [el.selectionStart ?? latest.current.length, el.selectionEnd ?? latest.current.length] : [latest.current.length, latest.current.length];
    void start();
  };
  return {
    available,
    active: view.phase !== "idle",
    strip: available ? <DictationStrip view={view} onCancel={() => void stop(true)} /> : null,
    button: available ? <MicButton view={view} onStart={begin} onStop={() => void stop(false)} /> : null,
  };
}
