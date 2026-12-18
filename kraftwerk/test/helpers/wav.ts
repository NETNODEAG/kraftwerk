import { readFile } from "node:fs/promises";

/** The PCM samples of a WAV file (16-bit mono), wherever its data chunk is. */
export async function wavPcm(file: string): Promise<Buffer> {
  const wav = await readFile(file);
  let at = 12;
  while (at + 8 <= wav.length) {
    const id = wav.toString("ascii", at, at + 4);
    const size = wav.readUInt32LE(at + 4);
    if (id === "data") return wav.subarray(at + 8, at + 8 + size);
    at += 8 + size + (size % 2);
  }
  throw new Error(`no data chunk in ${file}`);
}
