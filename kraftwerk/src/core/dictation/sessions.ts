import { randomUUID } from "node:crypto";
import { perWorkspace } from "../workspace.js";
import { engine, LANGUAGES, type Heard, type Options } from "./engine.js";
import { logged } from "../log.js";

/**
 * Dictations: a browser records the microphone, sends it here as 16 kHz mono 16-bit PCM about once a second
 * (`push`) and gets the words heard so far back; `stop` runs one pass over the whole recording, which reads
 * better than the live words joined up, and returns the text. The audio stays in this process's memory
 * and is gone with the dictation — nothing is written, nothing is sent anywhere.
 */

export const RATE = 16_000;
/** A dictation takes this much audio, then stops (as on the desktop). */
export const MAX_SECONDS = 10 * 60;
/** A dictation nobody sends to for this long is dropped (a closed tab). */
const ABANDONED_MS = 60_000;
/** At most this many at once per workspace; a new one drops the oldest. */
const MAX_OPEN = 4;
/** A live pass once at least this much new audio is in. */
const LIVE_STEP = RATE;

export interface Live {
  /** The words confirmed so far. */
  text: string;
  /** The tail still being heard. */
  pending: string;
  /** Seconds of audio received. */
  seconds: number;
  /** The time limit was reached: what came after it was not kept. */
  full?: boolean;
}

interface Dictation {
  id: string;
  opts: Options;
  chunks: Float32Array[];
  samples: number;
  /** Audio not yet given to the live stream. */
  queued: Float32Array[];
  queuedSamples: number;
  live: Promise<void> | null;
  committed: string;
  pending: string;
  seen: number;
  timer: NodeJS.Timeout;
}

const open = perWorkspace(() => new Map<string, Dictation>());

function drop(map: Map<string, Dictation>, d: Dictation): void {
  clearTimeout(d.timer);
  map.delete(d.id);
  void engine.release(d.id).catch(logged("dictation"));
}

function keepAlive(map: Map<string, Dictation>, d: Dictation): void {
  d.seen = Date.now();
  clearTimeout(d.timer);
  d.timer = setTimeout(() => drop(map, d), ABANDONED_MS);
  d.timer.unref();
}

/** Names the engine should favour (agents, projects, the workspace), one per line; trimmed, unique, at most 60. */
export function keywordList(names: Array<string | undefined>): string | undefined {
  const seen = new Set<string>();
  const words: string[] = [];
  for (const n of names) {
    const w = (n ?? "").replace(/[\n\0]/g, " ").replace(/[\p{Extended_Pictographic}️‍]/gu, "").trim();
    if (!w || w.length > 60 || seen.has(w.toLowerCase())) continue;
    seen.add(w.toLowerCase());
    words.push(w);
    if (words.length >= 60) break;
  }
  return words.length ? words.join("\n") : undefined;
}

/** Start a dictation; loads (on first use downloads) the model, so a broken engine shows before anyone speaks. */
export async function startDictation(opts: { language?: string; keywords?: string }): Promise<{ id: string; language?: string }> {
  await engine.warm();
  const map = open();
  while (map.size >= MAX_OPEN) drop(map, map.values().next().value!);
  const language = opts.language && (LANGUAGES as readonly string[]).includes(opts.language) ? opts.language : undefined;
  const d: Dictation = {
    id: randomUUID(),
    opts: { ...(language ? { language } : {}), ...(opts.keywords ? { keywords: opts.keywords } : {}) },
    chunks: [],
    samples: 0,
    queued: [],
    queuedSamples: 0,
    live: null,
    committed: "",
    pending: "",
    seen: Date.now(),
    timer: setTimeout(() => {}, 0),
  };
  map.set(d.id, d);
  keepAlive(map, d);
  return { id: d.id, ...(language ? { language } : {}) };
}

function get(id: string): { map: Map<string, Dictation>; d: Dictation } {
  const map = open();
  const d = map.get(id);
  if (!d) throw new Error("no such dictation (it ended, or sat unused for a minute)");
  return { map, d };
}

const concat = (parts: Float32Array[], n: number): Float32Array => {
  const all = new Float32Array(n);
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  return all;
};

/** 16-bit little-endian PCM to floats in [-1, 1]. */
export function pcmFromInt16(data: Buffer): Float32Array {
  const n = data.length >> 1;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = data.readInt16LE(i * 2) / 32768;
  return out;
}

/** The next run of live passes, while there is a second or more of new audio. */
function runLive(d: Dictation): void {
  if (d.live || d.queuedSamples < LIVE_STEP) return;
  d.live = (async () => {
    while (d.queuedSamples >= LIVE_STEP) {
      const pcm = concat(d.queued, d.queuedSamples);
      d.queued = [];
      d.queuedSamples = 0;
      const heard = await engine.stream(d.id, pcm, d.opts).catch(() => null);
      if (!heard) continue;
      if (heard.text) d.committed = d.committed ? `${d.committed} ${heard.text}` : heard.text;
      d.pending = heard.pending ?? "";
    }
  })().finally(() => {
    d.live = null;
  });
}

/** More audio (16-bit PCM, 16 kHz mono); answers with the words heard so far. */
export function pushDictation(id: string, data: Buffer): Live {
  const { map, d } = get(id);
  keepAlive(map, d);
  if (data.length % 2) throw new Error("the audio must be 16-bit samples");
  let pcm = pcmFromInt16(data);
  const room = MAX_SECONDS * RATE - d.samples;
  const full = pcm.length >= room;
  if (full) pcm = pcm.subarray(0, Math.max(0, room));
  if (pcm.length) {
    d.chunks.push(pcm);
    d.samples += pcm.length;
    d.queued.push(pcm);
    d.queuedSamples += pcm.length;
    runLive(d);
  }
  return { text: d.committed, pending: d.pending, seconds: Math.round((d.samples / RATE) * 10) / 10, ...(full ? { full: true } : {}) };
}

/** End a dictation: the text of the whole recording, or nothing when `cancel`. */
export async function stopDictation(id: string, cancel = false): Promise<Heard & { seconds: number }> {
  const { map, d } = get(id);
  drop(map, d);
  await d.live?.catch(() => {});
  const seconds = Math.round((d.samples / RATE) * 10) / 10;
  if (cancel || d.samples === 0) return { text: "", seconds };
  return { ...(await engine.transcribe(concat(d.chunks, d.samples), d.opts)), seconds };
}
