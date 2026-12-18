import { Worker } from "node:worker_threads";
import { ensureModel } from "./model.js";

/**
 * The speech engine, in a worker thread of its own: a pass over a long recording takes seconds and must not
 * stall the server. One engine per process, shared by the workspaces it serves (it holds a model, no
 * workspace data); it is not thread-safe and keeps one live stream, so calls queue up in the worker. It
 * starts on the first dictation and goes away after a few idle minutes.
 *
 * The worker is source text (`eval`), so the same code runs from `src` under tsx and from `dist`.
 */

const WORKER = String.raw`
const { parentPort, workerData } = require("node:worker_threads");
const fs = require("node:fs");
const createCactus = require(workerData.js);
const CAP = 1 << 20;
let M, out;
const cstr = (s) => {
  if (!s) return 0;
  const b = Buffer.from(s + "\0", "utf8");
  const p = M._malloc(b.length);
  M.HEAPU8.set(b, p);
  return p;
};
const text = (p) => {
  const heap = M.HEAPU8;
  let end = p;
  while (heap[end] !== 0) end++;
  return Buffer.from(heap.subarray(p, end)).toString("utf8");
};
const check = (code) => {
  if (code < 0) throw new Error(text(M._cactus_last_error()) || "the speech engine failed");
};
const withPcm = (pcm, fn) => {
  const p = M._malloc(pcm.length * 4 || 4);
  new Float32Array(M.HEAPU8.buffer, p, pcm.length).set(pcm);
  try { return fn(p); } finally { M._free(p); }
};
const withOpts = (msg, fn) => {
  const lang = cstr(msg.language), kw = cstr(msg.keywords);
  try { return fn(lang, kw); } finally { if (lang) M._free(lang); if (kw) M._free(kw); }
};
const ops = {
  async load() {
    M = await createCactus({ wasmBinary: fs.readFileSync(workerData.wasm), print: () => {}, printErr: () => {} });
    const w = fs.readFileSync(workerData.weights);
    const p = M._malloc(w.length);
    M.HEAPU8.set(w, p);
    try { check(M._cactus_load(p, BigInt(w.length))); } finally { M._free(p); }
    out = M._malloc(CAP);
  },
  transcribe(msg) {
    return withPcm(msg.pcm, (p) => withOpts(msg, (lang, kw) => {
      check(M._cactus_transcribe(p, msg.pcm.length, lang, kw, 0, out, CAP));
      return JSON.parse(text(out));
    }));
  },
  stream(msg) {
    if (msg.fresh) M._cactus_stream_transcribe_stop(out, CAP);
    return withPcm(msg.pcm, (p) => withOpts(msg, (lang, kw) => {
      check(M._cactus_stream_transcribe_process(p, msg.pcm.length, lang, kw, out, CAP));
      return JSON.parse(text(out));
    }));
  },
  end() {
    M._cactus_stream_transcribe_stop(out, CAP);
  },
};
const ready = ops.load();
parentPort.on("message", async (msg) => {
  try {
    await ready;
    parentPort.postMessage({ id: msg.id, ok: true, value: await ops[msg.op](msg) });
  } catch (err) {
    parentPort.postMessage({ id: msg.id, ok: false, error: String((err && err.message) || err) });
  }
});
`;

export interface Heard {
  text: string;
  language?: string;
}
export interface Streamed extends Heard {
  /** The words not confirmed yet. */
  pending?: string;
}

export interface Options {
  /** "de", "en", … or undefined to detect it. */
  language?: string;
  /** Names to favour, newline-separated. */
  keywords?: string;
}

export const LANGUAGES = ["en", "de", "fr", "es", "it", "nl", "pl"] as const;

/** A live stream nobody fed for this long may go to another dictation. */
const STREAM_STALE_MS = 5_000;
/** Stops after this long without a call. */
const IDLE_MS = 5 * 60_000;

class Engine {
  private worker: Worker | null = null;
  private seq = 0;
  private calls = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private busy = 0;
  private idle: NodeJS.Timeout | null = null;
  /** The one dictation the live stream belongs to (see `stream`). */
  private streamOwner: string | null = null;
  private streamAt = 0;

  private async start(): Promise<Worker> {
    if (this.worker) return this.worker;
    const files = await ensureModel();
    if (this.worker) return this.worker;
    const w = new Worker(WORKER, { eval: true, workerData: { js: files.js, wasm: files.wasm, weights: files.weights } });
    w.unref();
    w.on("message", (m: { id: number; ok: boolean; value?: unknown; error?: string }) => {
      const call = this.calls.get(m.id);
      if (!call) return;
      this.calls.delete(m.id);
      if (m.ok) call.resolve(m.value);
      else call.reject(new Error(m.error));
    });
    const gone = (err: Error) => {
      if (this.worker !== w) return;
      this.worker = null;
      this.streamOwner = null;
      for (const c of this.calls.values()) c.reject(err);
      this.calls.clear();
    };
    w.on("error", gone);
    w.on("exit", () => gone(new Error("the speech engine stopped")));
    this.worker = w;
    return w;
  }

  private async call<T>(op: string, payload: Record<string, unknown> = {}, transfer: ArrayBuffer[] = []): Promise<T> {
    if (this.idle) clearTimeout(this.idle);
    this.busy++;
    try {
      const w = await this.start();
      const id = ++this.seq;
      return await new Promise<T>((resolve, reject) => {
        this.calls.set(id, { resolve: resolve as (v: unknown) => void, reject });
        w.postMessage({ id, op, ...payload }, transfer);
      });
    } finally {
      if (--this.busy === 0) {
        this.idle = setTimeout(() => void this.stop(), IDLE_MS);
        this.idle.unref();
      }
    }
  }

  /** Load the model now (the first dictation's start), so its errors show before anyone speaks. */
  async warm(): Promise<void> {
    await this.call("end");
  }

  /** One pass over a whole recording. */
  async transcribe(pcm: Float32Array, opts: Options): Promise<Heard> {
    const copy = pcm.slice();
    const v = await this.call<{ text?: string; language?: string }>("transcribe", { pcm: copy, ...opts }, [copy.buffer]);
    return { text: (v.text ?? "").trim(), ...(v.language ? { language: v.language } : {}) };
  }

  /**
   * The next second or so of a live dictation: the words it confirms and the tail still heard, or null when
   * another dictation has the live stream. The engine keeps one stream: the dictation that has it keeps it
   * until it ends or goes quiet for a few seconds. The others get no live words; their final text, a pass
   * over all of it, is not affected.
   */
  async stream(owner: string, pcm: Float32Array, opts: Options): Promise<Streamed | null> {
    const now = Date.now();
    if (this.streamOwner !== owner && this.streamOwner && now - this.streamAt < STREAM_STALE_MS) return null;
    // taking it over ends the old stream in the same message, so no other call's audio gets in between
    const fresh = this.streamOwner !== owner;
    this.streamOwner = owner;
    this.streamAt = now;
    const copy = pcm.slice();
    const v = await this.call<{ text?: string; pending?: string; language?: string }>("stream", { pcm: copy, fresh, ...opts }, [copy.buffer]);
    if (this.streamOwner !== owner) return null;
    return { text: (v.text ?? "").trim(), pending: (v.pending ?? "").trim(), ...(v.language ? { language: v.language } : {}) };
  }

  /** The dictation is over: the next one starts a fresh stream. */
  async release(owner: string): Promise<void> {
    if (this.streamOwner !== owner) return;
    this.streamOwner = null;
    await this.call("end").catch(() => {});
  }

  async stop(): Promise<void> {
    const w = this.worker;
    this.worker = null;
    this.streamOwner = null;
    await w?.terminate();
  }
}

export const engine = new Engine();
