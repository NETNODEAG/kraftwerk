import { FitAddon, init, Terminal } from "ghostty-web";
import { useEffect, useRef, useState } from "react";
import type { TerminalEvent } from "../../src/core/terminals";
import { TERMINAL_BACKGROUND, TERMINAL_FOREGROUND } from "../../src/core/terminal-colors";
import { api, failure, live } from "./api";
import { t } from "./i18n";
import { Notice } from "./ui";

/**
 * One terminal, drawn by Ghostty's emulator (ghostty-web, WebAssembly). Output comes over the page's socket
 * (`terminal.<id>`), keys go back by `terminal.input`. ghostty-web keeps xterm.js's API: replacing it is this file.
 */

let ready: Promise<void> | undefined;

const THEME = {
  background: TERMINAL_BACKGROUND, foreground: TERMINAL_FOREGROUND, cursor: "#ffab2e", selectionBackground: "#3a4048",
  black: "#1f2226", red: "#f2867e", green: "#5fc48f", yellow: "#ffc266", blue: "#86a8f5", magenta: "#d29bf0", cyan: "#6fc9d6", white: "#d5d9dd",
  brightBlack: "#7a838d", brightRed: "#ffaaa3", brightGreen: "#8be0b2", brightYellow: "#ffd999", brightBlue: "#b0c6fa", brightMagenta: "#e4c1f7", brightCyan: "#a0e0ea", brightWhite: "#ffffff",
};

export default function TerminalView({ id }: { id: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let gone = false;
    let stop = () => {};
    void (ready ??= init()).then(
      () => {
        if (!gone && box.current) stop = attach(id, box.current, setError);
      },
      (err: Error) => {
        ready = undefined;
        setError(err.message);
      },
    );
    return () => {
      gone = true;
      stop();
    };
  }, [id]);
  return (
    <>
      {error && <Notice tone="bad">{error}</Notice>}
      {/* terminal-screen: the tests type into it. */}
      <div ref={box} className="terminal-screen h-full w-full overflow-hidden caret-transparent outline-none" />
    </>
  );
}

const isMac = /Mac/.test(navigator.platform);

/**
 * What ghostty-web 0.4 gets wrong of a keyboard, taken before it sees it (capture, on its own element):
 * - ⌥ on a Mac writes a character (a Swiss or German keyboard has @ # [ ] { } | \\ there); it sent Escape and the
 *   letter. As in macOS's Terminal, the character is typed; ⌥ with an arrow stays a word's jump.
 * - A dead key (^ ¨ ~) starts a composition, which it cut off.
 * - ⌘ is the browser's (reload, copy, paste); it swallowed most of them.
 * - Text that comes without a key (the emoji picker, dictation) was dropped.
 * - Ctrl+V on a Mac is a key (vim's block, a shell's "take the next one as it is"), not the paste it waited for.
 * - A paste goes through `term.paste`, which marks it as one for a shell that asks (bracketed paste): several
 *   lines are then not run line by line as they arrive.
 */
function keyboard(term: Terminal, el: HTMLElement, type: (data: string) => void): () => void {
  let composed = { text: "", at: 0 };
  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing) return;
    if (e.key === "Dead") return e.stopImmediatePropagation();
    if (isMac && e.metaKey) {
      if (e.code === "KeyC" && term.hasSelection()) {
        e.preventDefault();
        void navigator.clipboard?.writeText(term.getSelection());
      }
      return e.stopImmediatePropagation();
    }
    if (isMac && e.ctrlKey && !e.altKey && e.code === "KeyV") {
      e.preventDefault();
      e.stopImmediatePropagation();
      return type("\x16");
    }
    if (isMac && e.altKey && !e.ctrlKey && [...e.key].length === 1) {
      e.preventDefault();
      e.stopImmediatePropagation();
      type(e.key);
    }
  };
  // The emulator types what a composition ended with; the same text may come once more as input.
  const onComposed = (e: CompositionEvent) => void (composed = { text: e.data, at: performance.now() });
  const onInput = (e: InputEvent) => {
    if (e.inputType !== "insertText" || e.isComposing || !e.data) return;
    if (e.data === composed.text && performance.now() - composed.at < 50) return;
    type(e.data);
  };
  const onPaste = (e: ClipboardEvent) => {
    e.preventDefault();
    e.stopImmediatePropagation();
    const text = e.clipboardData?.getData("text/plain");
    // Without escapes: a copied text could carry the mark that ends a paste, and what follows it would run.
    if (text) term.paste(text.replace(/\x1b/g, "").replace(/\r?\n/g, "\r"));
  };
  el.addEventListener("keydown", onKey, true);
  el.addEventListener("compositionend", onComposed, true);
  el.addEventListener("beforeinput", onInput, true);
  el.addEventListener("paste", onPaste, true);
  return () => {
    el.removeEventListener("keydown", onKey, true);
    el.removeEventListener("compositionend", onComposed, true);
    el.removeEventListener("beforeinput", onInput, true);
    el.removeEventListener("paste", onPaste, true);
  };
}

/** The most one request carries: well below what a body may be (router.ts MAX_BODY), whatever the JSON makes of it. */
const MAX_INPUT = 64_000;
const RETRY_MS = 500;

function attach(id: string, el: HTMLElement, onError: (message: string) => void): () => void {
  const view = crypto.randomUUID();
  const term = new Terminal({ fontSize: 13, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", cursorBlink: true, scrollback: 10_000, theme: THEME });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.open(el);
  let gone = false;

  // One request at a time, what is typed meanwhile in the next: keys arrive in the order they were pressed. A request
  // that fails is sent again under its number, so nothing is lost and nothing is typed twice.
  const queue: Array<{ data: string; reply: boolean }> = [];
  let n = 0;
  let sending = false;
  const send = async () => {
    if (sending) return;
    sending = true;
    while (queue.length) {
      const first = queue[0];
      let end = Math.min(first.data.length, MAX_INPUT);
      // Not between the halves of an emoji.
      if (end < first.data.length && /[\ud800-\udbff]/.test(first.data[end - 1])) end--;
      const body = { data: first.data.slice(0, end), view, n: ++n, ...(first.reply ? { reply: true } : {}) };
      if (end < first.data.length) first.data = first.data.slice(end);
      else queue.shift();
      for (;;) {
        const r = await api.request("terminal.input", { id, body }).catch(() => null);
        if (r) {
          // A terminal that ended while a key was on its way is no error to show: the dock lets go of it.
          onError(r.ok || r.status === 404 ? "" : failure(r));
          break;
        }
        if (gone) return;
        onError(t("No connection to kraftwerk. What you type is sent when it is back."));
        await new Promise((done) => setTimeout(done, RETRY_MS));
      }
    }
    sending = false;
  };
  const put = (data: string, reply: boolean) => {
    const last = queue.at(-1);
    if (last && last.reply === reply) last.data += data;
    else queue.push({ data, reply });
    void send();
  };

  // The emulator answers a program's questions within `write`, at most 256 bytes each time: written to until it is
  // done, or the rest would come with the next output. Answers to `replay` go nowhere: another view gives them, or gave them.
  let answers: string | null = null;
  const typing = term.onData((data) => {
    if (answers === null) put(data, false);
    else answers += data;
  });
  const write = (data: string, replay: boolean) => {
    if (!data) return; // it throws on nothing at all
    let all = "";
    answers = "";
    try {
      term.write(data);
      // NUL: a terminal ignores it.
      for (let had = 0; answers.length > had; ) {
        had = answers.length;
        term.write("\0");
      }
    } finally {
      all = answers;
      answers = null;
    }
    if (all && !replay) put(all, true);
  };
  const stopKeys = keyboard(term, el, (data) => data && put(data, false));

  const resize = (focus: boolean) => void api.request("terminal.resize", { id, body: { cols: term.cols, rows: term.rows, view, ...(focus ? { focus } : {}) } }).catch(() => {});
  const sized = term.onResize(() => resize(false));
  const onFocus = () => resize(true);
  el.addEventListener("focusin", onFocus);
  fit.fit();
  let frame = 0;
  const seen = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => fit.fit());
  });
  seen.observe(el);

  let leads = false;
  const unfollow = live.subscribe(`terminal.${id}@${view}`, {}, (event) => {
    const e = event as TerminalEvent;
    // Followed now: the server knows this view and takes its size.
    if (!leads || e.lead) {
      leads = true;
      resize(!e.lead && el.contains(document.activeElement));
    }
    if (e.data !== undefined) write(e.data, !!e.replay);
    if (e.ended !== undefined) write(`\r\n${t("The shell ended with code {code}.", { code: e.ended })}\r\n`, true);
  });
  term.focus();
  return () => {
    gone = true;
    unfollow();
    seen.disconnect();
    cancelAnimationFrame(frame);
    el.removeEventListener("focusin", onFocus);
    typing.dispose();
    stopKeys();
    sized.dispose();
    term.dispose();
  };
}
