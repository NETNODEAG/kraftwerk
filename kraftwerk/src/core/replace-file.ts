import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, promises as fs, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * Replace a file whole: written beside it, then renamed over it, so whoever reads it meanwhile finds the old
 * file or the new one and never half of either (AGENTS.md: "A file that is re-read is replaced whole"). The
 * temp file has a name of its own per write — with only the process id in it, two writes of the same file
 * under way at once wrote into one temp file and renamed each other's. `mode` is set on the file itself
 * (0o600 for anything that holds a secret); the folder is created when it is not there.
 *
 * This keeps one write whole. The order of several writes of the same file is the caller's: put them in a
 * queue when an earlier state must never land after a later one.
 */
export async function replaceFile(file: string, data: string, opts: { mode?: number } = {}): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = tempName(file);
  try {
    await fs.writeFile(tmp, data, opts.mode === undefined ? {} : { mode: opts.mode });
    // Again by name: the mode given at creation passes through the process's umask.
    if (opts.mode !== undefined) await fs.chmod(tmp, opts.mode);
    await fs.rename(tmp, file);
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
}

/** The same, for the few places that cannot wait. */
export function replaceFileSync(file: string, data: string, opts: { mode?: number } = {}): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = tempName(file);
  try {
    writeFileSync(tmp, data, opts.mode === undefined ? {} : { mode: opts.mode });
    if (opts.mode !== undefined) chmodSync(tmp, opts.mode);
    renameSync(tmp, file);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

const tempName = (file: string): string => `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
