import { mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

/**
 * A pretend Homebrew prefix in a temp folder: `Cellar/<formula>/<version>/bin/node`
 * and the `opt/<formula>` link, the node in it being a link to the real one.
 * `upgrade` does what `brew upgrade` does: a new version folder, the opt
 * link moved over, the old folder deleted.
 */
export interface Homebrew {
  prefix: string;
  /** Where a version's node is: what `process.execPath` says when it runs. */
  cellar(version: string): string;
  /** The link that survives. */
  opt: string;
  install(version: string): Promise<void>;
  upgrade(from: string, to: string): Promise<void>;
  /** Environment for a kraftwerk process that takes itself for that version's node on a Mac. */
  runningOn(version: string): Record<string, string>;
  cleanup(): Promise<void>;
}

export async function makeHomebrew(formula = "node"): Promise<Homebrew> {
  const prefix = await realpath(await mkdtemp(path.join(os.tmpdir(), "kw-brew-")));
  const folder = (v: string) => path.join(prefix, "Cellar", formula, v);
  const link = path.join(prefix, "opt", formula);
  const brew: Homebrew = {
    prefix,
    cellar: (v) => path.join(folder(v), "bin", "node"),
    opt: path.join(link, "bin", "node"),
    async install(v) {
      await mkdir(path.join(folder(v), "bin"), { recursive: true });
      await symlink(process.execPath, brew.cellar(v));
      await mkdir(path.dirname(link), { recursive: true });
      await rm(link, { force: true });
      await symlink(path.join("..", "Cellar", formula, v), link);
    },
    async upgrade(from, to) {
      await brew.install(to);
      await rm(folder(from), { recursive: true });
    },
    runningOn: (v) => ({
      NODE_OPTIONS: `--import=${new URL("./pretend-node.mjs", import.meta.url).href}`,
      KW_TEST_EXEC_PATH: brew.cellar(v),
      // tsx compiles with esbuild, which picks its binary by platform: the real one, not the pretended Mac's.
      ESBUILD_BINARY_PATH: createRequire(import.meta.url).resolve(`@esbuild/${process.platform}-${process.arch}/bin/esbuild`),
    }),
    cleanup: () => rm(prefix, { recursive: true, force: true }),
  };
  return brew;
}
