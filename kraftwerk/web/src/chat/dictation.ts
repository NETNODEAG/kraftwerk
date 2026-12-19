/**
 * Dictation for the composer: the browser records the microphone and sends it, as 16 kHz mono 16-bit PCM,
 * to the workspace's own server about once a second (`dictation.*`, transcribed there by Whistle; the audio
 * goes nowhere else). While you speak the words heard so far come back; on stop one pass over the whole
 * recording gives the text, which the composer inserts where the caret was — it is not sent.
 *
 * Like the desktop app's dictation: click to start, click to insert, ✕ to throw away, 10 minutes at most.
 * In the desktop app the button is not there: its own dictation (⌘⇧D) types into the composer already.
 */
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { t } from "../i18n";
import workletUrl from "./pcm-worklet.ts?worker&url";

const RATE = 16_000;
/** A dictation stops by itself after this long (the server keeps no more either). */
export const MAX_MS = 10 * 60_000;
/** Audio goes to the server this often. */
const PUSH_MS = 1000;
/** No sound at all for this long: the microphone is muted or gives silence. */
const SILENT_MS = 2000;

export type Phase = "idle" | "starting" | "listening" | "finishing";

export interface DictationView {
  phase: Phase;
  /** Input loudness, 0..1. */
  level: number;
  /** The words heard so far. */
  words: string;
  /** Milliseconds recorded. */
  elapsed: number;
  /** Something the user should know while it goes on. */
  warning: string;
}

const IDLE: DictationView = { phase: "idle", level: 0, words: "", elapsed: 0, warning: "" };

/** The desktop app's tabs: it dictates itself (⌘⇧D), a second microphone would only compete. */
export function inDesktopApp(): boolean {
  if ((globalThis as { kraftwerkDesktop?: unknown }).kraftwerkDesktop) return true;
  // Its tabs are WKWebViews, whose user agent has no browser in it (Safari, Chrome and Firefox name themselves).
  const ua = navigator.userAgent;
  return /Macintosh/.test(ua) && /AppleWebKit/.test(ua) && !/Safari|Chrome|Firefox|Edg/.test(ua);
}

/** Why this page cannot use the microphone at all, or "" when it can try. */
export function microphoneBlocked(): string {
  if (!window.isSecureContext) return t("The microphone needs a secure address: open this page over https:// or on localhost (it is on {address}).", { address: `${location.protocol}//${location.host}` });
  if (!navigator.mediaDevices?.getUserMedia) return t("This browser gives no access to a microphone.");
  return "";
}

/** What went wrong opening the microphone, in words. */
export function microphoneError(err: unknown): string {
  const name = (err as { name?: string })?.name ?? "";
  if (name === "NotAllowedError" || name === "SecurityError") return t("Microphone access was denied. Allow it for this site (the icon in the address bar or the browser's site settings), then try again.");
  if (name === "NotFoundError" || name === "OverconstrainedError") return t("No microphone found. Connect one, then try again.");
  if (name === "NotReadableError" || name === "AbortError") return t("The microphone cannot be opened: another app may be using it.");
  return t("The microphone cannot be used: {error}", { error: (err as Error)?.message || name || t("unknown error") });
}

/** Microphone rate to 16 kHz: each output sample the mean of the input it covers (a box filter, enough for speech). */
export class Downsampler {
  private readonly step: number;
  private pos = 0;
  private acc = 0;
  private n = 0;
  constructor(rate: number) {
    this.step = rate / RATE;
  }
  push(input: Float32Array): Float32Array {
    if (this.step === 1) return input;
    const out = new Float32Array(Math.ceil((input.length + this.pos) / this.step) + 1);
    let o = 0;
    for (let i = 0; i < input.length; i++) {
      this.acc += input[i];
      this.n++;
      this.pos += 1;
      if (this.pos >= this.step) {
        out[o++] = this.acc / this.n;
        this.pos -= this.step;
        this.acc = 0;
        this.n = 0;
      }
    }
    return out.subarray(0, o);
  }
}

/** Floats in [-1, 1] to 16-bit little-endian PCM. */
export function toInt16(parts: Float32Array[]): ArrayBuffer {
  const n = parts.reduce((a, p) => a + p.length, 0);
  const view = new DataView(new ArrayBuffer(n * 2));
  let at = 0;
  for (const p of parts)
    for (let i = 0; i < p.length; i++, at += 2) {
      const s = Math.max(-1, Math.min(1, p[i]));
      view.setInt16(at, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
  return view.buffer;
}

interface Running {
  id: Promise<string>;
  stream: MediaStream;
  ctx: AudioContext;
  node: AudioWorkletNode;
  down: Downsampler;
  /** 16 kHz audio not sent yet. */
  held: Float32Array[];
  sending: Promise<void>;
  started: number;
  heardSound: boolean;
  timers: number[];
  done: boolean;
}

/**
 * The dictation of one composer. `onText` gets the final text; `onProblem` a message for the user
 * (no microphone, access denied, nothing heard, the time limit).
 */
export function useDictation(onText: (text: string) => void, onProblem: (message: string) => void) {
  const [view, setView] = useState<DictationView>(IDLE);
  const run = useRef<Running | null>(null);
  /** A dictation still opening the microphone: ✕ (or leaving) marks it, and it stops where it is. */
  const opening = useRef<{ cancelled: boolean } | null>(null);
  const cb = useRef({ onText, onProblem });
  cb.current = { onText, onProblem };

  const close = (r: Running) => {
    r.done = true;
    r.timers.forEach((timer) => clearInterval(timer));
    r.node.port.onmessage = null;
    r.stream.getTracks().forEach((track) => track.stop());
    void r.ctx.close().catch(() => {});
  };

  /** Send what is held; one request at a time, in order. */
  const send = (r: Running) => {
    if (!r.held.length) return r.sending;
    const body = toInt16(r.held);
    r.held = [];
    r.sending = r.sending.then(async () => {
      const id = await r.id;
      const res = await api.request("dictation.push", { id, body, headers: { "content-type": "application/octet-stream" } }).catch(() => null);
      if (!res?.ok || run.current !== r || r.done) return;
      const words = [res.data.text, res.data.pending].filter(Boolean).join(" ");
      setView((v) => (v.phase === "listening" ? { ...v, words } : v));
      if (res.data.full) void stop(false, t("Dictation stops after 10 minutes."));
    });
    return r.sending;
  };

  async function start() {
    if (run.current || opening.current) return;
    const blocked = microphoneBlocked();
    if (blocked) return cb.current.onProblem(blocked);
    const me = { cancelled: false };
    opening.current = me;
    setView({ ...IDLE, phase: "starting" });
    // The language is detected, as on the desktop: the browser's language is often not the one spoken
    // (an English browser, German words), and a wrong one is worse than none.
    const id = api.call("dictation.start", { body: {} }).then((d) => d.id);
    id.catch(() => {}); // awaited below; marked handled while the permission prompt is up
    const dropOnServer = () => void id.then((i) => api.request("dictation.stop", { id: i, body: { cancel: true } })).catch(() => {});
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (err) {
      opening.current = null;
      if (me.cancelled) return dropOnServer();
      setView(IDLE);
      void id.then((i) => api.request("dictation.stop", { id: i, body: { cancel: true } })).catch(() => {});
      return cb.current.onProblem(microphoneError(err));
    }
    let ctx: AudioContext | undefined;
    try {
      ctx = new AudioContext();
      await ctx.audioWorklet.addModule(workletUrl);
      await id; // the server's engine is ready (or says why not) before we listen
    } catch (err) {
      opening.current = null;
      stream.getTracks().forEach((track) => track.stop());
      void ctx?.close().catch(() => {});
      if (me.cancelled) return dropOnServer();
      setView(IDLE);
      const msg = (err as Error)?.message ?? String(err);
      return cb.current.onProblem(err instanceof DOMException ? t("The browser cannot record audio here: {error}", { error: msg }) : t("Dictation is not available: {error}", { error: msg }));
    }
    opening.current = null;
    // Thrown away while the microphone opened: close it again, nothing was heard.
    if (me.cancelled) {
      stream.getTracks().forEach((track) => track.stop());
      void ctx.close().catch(() => {});
      return dropOnServer();
    }
    const node = new AudioWorkletNode(ctx, "kw-pcm-tap", { numberOfInputs: 1, numberOfOutputs: 0 });
    ctx.createMediaStreamSource(stream).connect(node);
    const r: Running = { id, stream, ctx, node, down: new Downsampler(ctx.sampleRate), held: [], sending: Promise.resolve(), started: Date.now(), heardSound: false, timers: [], done: false };
    run.current = r;
    let level = 0;
    node.port.onmessage = (e: MessageEvent<{ pcm: Float32Array; peak: number }>) => {
      r.held.push(r.down.push(e.data.pcm));
      level = Math.max(level, e.data.peak);
      if (e.data.peak > 0) r.heardSound = true;
    };
    // A lost microphone (unplugged, taken by the system) ends the dictation with what was heard.
    stream.getAudioTracks()[0]?.addEventListener("ended", () => void stop(false, t("The microphone went away.")));
    r.timers.push(
      window.setInterval(() => void send(r), PUSH_MS),
      window.setInterval(() => {
        const elapsed = Date.now() - r.started;
        const warning = !r.heardSound && elapsed > SILENT_MS ? t("No sound from the microphone: is it muted?") : "";
        setView((v) => (v.phase === "listening" ? { ...v, level: Math.min(1, level * 2), elapsed, warning } : v));
        level = 0;
        if (elapsed >= MAX_MS) void stop(false, t("Dictation stops after 10 minutes."));
      }, 100),
    );
    setView({ ...IDLE, phase: "listening" });
  }

  /** End it: insert the text, or with `cancel` throw it away. `note` says why it ended by itself. */
  async function stop(cancel: boolean, note?: string) {
    const r = run.current;
    if (!r && opening.current) {
      // Still opening: it stops as soon as the microphone is there (start() checks), with nothing to write down.
      opening.current.cancelled = true;
      opening.current = null;
      return setView(IDLE);
    }
    if (!r || r.done) return;
    close(r);
    setView((v) => ({ ...v, phase: cancel ? "idle" : "finishing", level: 0, warning: "" }));
    if (note) cb.current.onProblem(note);
    try {
      if (!cancel) await send(r);
      else await r.sending;
      const id = await r.id;
      const res = await api.call("dictation.stop", { id, body: { cancel } });
      if (!cancel) {
        if (res.text) cb.current.onText(res.text);
        else if (!note) cb.current.onProblem(t("Nothing heard."));
      }
    } catch (err) {
      if (!cancel) cb.current.onProblem(t("Dictation failed: {error}", { error: (err as Error).message }));
    } finally {
      if (run.current === r) run.current = null;
      setView(IDLE);
    }
  }

  // A composer that goes away (another chat) throws its dictation away.
  useEffect(
    () => () => {
      if (opening.current) opening.current.cancelled = true;
      const r = run.current;
      if (!r) return;
      run.current = null;
      close(r);
      void r.id.then((id) => api.request("dictation.stop", { id, body: { cancel: true } })).catch(() => {});
    },
    [],
  );

  return { view, start, stop };
}
