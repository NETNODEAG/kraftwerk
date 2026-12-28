import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { replaceFile } from "../replace-file.js";

/**
 * Whistle, Cactus Compute's speech-to-text model (Apache-2.0, 16.9 MB, en/de/fr/es/it/nl/pl), and the
 * Cactus engine built to WebAssembly (`cactus.js` + `cactus.wasm`, runs in Node on every platform, also
 * in a cloud sandbox under Linux). The same model the desktop app dictates with.
 *
 * Not in the npm package (18 MB most installs never use): fetched on the first dictation, pinned by
 * revision and checksum, into ~/.kraftwerk/models/whistle-<engine>/. `KRAFTWERK_WHISTLE_DIR` names a
 * folder that already holds the files (an offline machine, a sandbox image) or where to keep them.
 * Only the model comes from the internet; audio never leaves the workspace's server.
 */

const ENGINE_VERSION = "4.2.2";
const ENGINE_REV = "7a7cdaecce37d83bea9060a1b8be81daba02c00c"; // Cactus-Compute/cactus, "Publish Cactus engine 4.2.2"
const WEIGHTS_REV = "ca5287601bef25af26dcf2e1b2bdc0843a7c19e5"; // Cactus-Compute/whistle (as in kraftwerk-desktop)

interface Asset {
  /** The file name on disk. `.cjs`: the engine's loader is CommonJS, whatever package.json is above the folder. */
  file: string;
  url: string;
  sha256: string;
}

const HF = "https://huggingface.co";
export const ASSETS: readonly Asset[] = [
  { file: "cactus.cjs", url: `${HF}/Cactus-Compute/cactus/resolve/${ENGINE_REV}/releases/${ENGINE_VERSION}/wasm/cactus.js`, sha256: "5c86183d227d5a4a82f7cc80079fff3d85543841c7086a357953218a4a7f0912" },
  { file: "cactus.wasm", url: `${HF}/Cactus-Compute/cactus/resolve/${ENGINE_REV}/releases/${ENGINE_VERSION}/wasm/cactus.wasm`, sha256: "97e7cd983709da956bd9a9baf53ca452d4c82c78a128ca04ec5676310e554b39" },
  { file: "whistle.cact", url: `${HF}/Cactus-Compute/whistle/resolve/${WEIGHTS_REV}/whistle.cact`, sha256: "b6e02f048568ac5d01a2042556c658061e699acbc0aa2a1439f52f3d461dffeb" },
  // Engine and weights are both Apache-2.0 (the same text): the license stays with the files it covers.
  { file: "LICENSE", url: `${HF}/Cactus-Compute/whistle/resolve/${WEIGHTS_REV}/LICENSE`, sha256: "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30" },
];

export interface ModelFiles {
  dir: string;
  js: string;
  wasm: string;
  weights: string;
}

export function modelDir(): string {
  return process.env.KRAFTWERK_WHISTLE_DIR || path.join(os.homedir(), ".kraftwerk", "models", `whistle-${ENGINE_VERSION}`);
}

const sha256 = (data: Buffer): string => createHash("sha256").update(data).digest("hex");

async function valid(file: string, want: string): Promise<boolean> {
  try {
    return sha256(await fs.readFile(file)) === want;
  } catch {
    return false;
  }
}

async function fetchAsset(dir: string, a: Asset): Promise<void> {
  const target = path.join(dir, a.file);
  if (await valid(target, a.sha256)) return;
  const res = await fetch(a.url, { signal: AbortSignal.timeout(120_000) }).catch((err: Error) => {
    throw new Error(`the speech model could not be downloaded (${err.message})`);
  });
  if (!res.ok) throw new Error(`the speech model could not be downloaded (HTTP ${res.status} for ${a.file})`);
  const data = Buffer.from(await res.arrayBuffer());
  if (sha256(data) !== a.sha256) throw new Error(`the downloaded ${a.file} has the wrong checksum`);
  const part = `${target}.${process.pid}.part`;
  await replaceFile(part, data);
  await fs.rename(part, target);
}

let pending: Promise<ModelFiles> | null = null;

/** The engine and the weights, downloaded and checked once per process. */
export function ensureModel(): Promise<ModelFiles> {
  pending ??= (async () => {
    const dir = modelDir();
    await fs.mkdir(dir, { recursive: true });
    await Promise.all(ASSETS.map((a) => fetchAsset(dir, a)));
    return { dir, js: path.join(dir, "cactus.cjs"), wasm: path.join(dir, "cactus.wasm"), weights: path.join(dir, "whistle.cact") };
  })().catch((err: unknown) => {
    pending = null; // the next dictation tries again
    throw err;
  });
  return pending;
}
