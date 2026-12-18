/**
 * The microphone's samples, off the audio thread: channel one, in blocks of about 40 ms, with the block's
 * peak for the level meter. Loaded by dictation.ts as a module of its own (`?worker&url`), so it imports nothing.
 */

declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, ctor: new () => AudioWorkletProcessor): void;

const BLOCK = Math.round(sampleRate / 25);

class PcmTap extends AudioWorkletProcessor {
  private buf = new Float32Array(BLOCK);
  private at = 0;
  private peak = 0;

  process(inputs: Float32Array[][]): boolean {
    const ch = inputs[0]?.[0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      const s = ch[i];
      this.buf[this.at++] = s;
      const a = s < 0 ? -s : s;
      if (a > this.peak) this.peak = a;
      if (this.at === BLOCK) {
        this.port.postMessage({ pcm: this.buf, peak: this.peak }, [this.buf.buffer]);
        this.buf = new Float32Array(BLOCK);
        this.at = 0;
        this.peak = 0;
      }
    }
    return true;
  }
}

registerProcessor("kw-pcm-tap", PcmTap);

export {};
