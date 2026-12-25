import path from "node:path";
import { filesOnDisk, CHATS_SCOPE, type FileOnDisk } from "../files.js";
import { wasGiven } from "../given-files.js";
import { fileKey } from "../things.js";

/** What a turn named so far: the files of its tool calls and its change report, and what its calls said. */
export interface Named {
  files: string[];
  said: string;
}

/** A turn shows this many files; a script that writes hundreds is not a list to read. */
const MAX_PER_TURN = 12;

/**
 * The files a turn makes or changes, by comparing the files folders with
 * what was there when it began: the chat's own folder, the workspace's files
 * and the projects'. In the chat's own folder whatever is new is the turn's.
 * Elsewhere the turn has to name the file (a tool call, the change report,
 * its path or name in a command), or be the only turn that ran for a new
 * one, since some harnesses name no paths. A file a person uploaded or moved
 * meanwhile is not the turn's. Each file once per turn.
 */
export function followFiles(chatId: string): (named: Named, alone: boolean) => Promise<string[]> {
  const startedAt = Date.now();
  const before = filesOnDisk(chatId).then(
    (list) => new Map(list.map((f) => [f.abs, f.changedAt])),
    () => null,
  );
  const found = new Set<string>();
  return async (named, alone) => {
    const known = await before;
    if (!known) return [];
    const files = new Set(named.files);
    const isNamed = (f: FileOnDisk): boolean => files.has(f.abs) || named.said.includes(f.path) || named.said.includes(path.basename(f.abs));
    const hits = (await filesOnDisk(chatId).catch(() => []))
      .filter((f) => {
        const was = known.get(f.abs);
        // An agent that is warm may write before the look at the start is through: the file's time tells then.
        if ((was === f.changedAt && f.changedAt < startedAt) || wasGiven(f.abs, f.changedAt)) return false;
        return f.scope === CHATS_SCOPE || isNamed(f) || (was === undefined && alone);
      })
      .map((f) => ({ key: fileKey(f.scope, f.path), at: f.changedAt }))
      .filter((f) => !found.has(f.key))
      .sort((a, b) => b.at - a.at)
      .slice(0, Math.max(0, MAX_PER_TURN - found.size))
      .map((f) => f.key)
      .reverse();
    for (const k of hits) found.add(k);
    return hits;
  };
}
