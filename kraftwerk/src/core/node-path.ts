import { existsSync } from "node:fs";

/** `<prefix>/Cellar/<formula>/<version>/bin/node`, the formula being `node` or a versioned one (`node@22`). */
const CELLAR_NODE = /^(.*)\/Cellar\/(node(?:@[^/]+)?)\/[^/]+\/bin\/node$/;

/**
 * The node to start new processes with, and to write into a login item:
 * the one we run on, under a path that lasts.
 *
 * `process.execPath` is resolved once, at start, through every symlink. For
 * a Homebrew node that is a folder named after the version
 * (`/opt/homebrew/Cellar/node/26.13.1_2/bin/node`), which the next
 * `brew upgrade` deletes under a running daemon: every later spawn fails
 * with ENOENT. Homebrew keeps `<prefix>/opt/<formula>` pointing at the
 * installed version, so that link is used when it is there. It is looked up
 * on every call, never cached. Everything else (nvm, the node.org
 * installer, Linux) is `execPath` unchanged.
 */
export function stableNodePath(execPath: string = process.execPath, platform: NodeJS.Platform = process.platform): string {
  if (platform !== "darwin") return execPath;
  const m = CELLAR_NODE.exec(execPath);
  if (!m) return execPath;
  const link = `${m[1]}/opt/${m[2]}/bin/node`;
  return existsSync(link) ? link : execPath;
}
