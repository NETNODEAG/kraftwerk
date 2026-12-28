import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, promises as fs, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * Replace a file whole: written beside it, then renamed over it, so whoever reads it meanwhile finds the old
 * file or the new one and never half of either (AGENTS.md: "A file that is re-read is replaced whole"). The
 * temp file has a name of its own per write — with only the process id in it, two writes of the same file
 * under way at once wrote into one temp file and renamed each other's. `mode` is set on the file itself
 * (0o600 for anything that holds a secret); the folder is created when it is not there.
 *
 * Without `mode` a file that is there keeps the one it has (a script stays executable). A link is replaced by the
 * file, not written through: whoever can put one into a workspace must not choose what this machine overwrites.
 * `follow: true` writes the file a link names, for the few a person may have linked (kraftwerk.yml, .gitignore).
 *
 * This keeps one write whole. The order of several writes of the same file is the caller's: put them in a
 * queue when an earlier state must never land after a later one.
 */
export async function replaceFile(at: string, data: string | Uint8Array, opts: { mode?: number; follow?: boolean } = {}): Promise<void> {
  const file = opts.follow ? await fs.realpath(at).catch(() => at) : at;
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = tempName(file);
  try {
    const mode = opts.mode ?? (await fs.lstat(file).then((s) => (s.isFile() ? s.mode & 0o777 : undefined), () => undefined));
    await fs.writeFile(tmp, data, mode === undefined ? {} : { mode });
    // Again by name: the mode given at creation passes through the process's umask.
    if (mode !== undefined) await fs.chmod(tmp, mode);
    await fs.rename(tmp, file);
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
}

/** The same, for the few places that cannot wait. */
export function replaceFileSync(at: string, data: string | Uint8Array, opts: { mode?: number; follow?: boolean } = {}): void {
  const file = opts.follow ? real(at) : at;
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = tempName(file);
  try {
    const s = statSync(file, { throwIfNoEntry: false });
    const mode = opts.mode ?? (s?.isFile() ? s.mode & 0o777 : undefined);
    writeFileSync(tmp, data, mode === undefined ? {} : { mode });
    if (mode !== undefined) chmodSync(tmp, mode);
    renameSync(tmp, file);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

const real = (file: string): string => {
  try {
    return realpathSync(file);
  } catch {
    return file;
  }
};
const tempName = (file: string): string => `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
