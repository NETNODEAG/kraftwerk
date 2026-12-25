/**
 * The files a person put or moved into a folder through kraftwerk (an upload, an attachment, a rename), by their
 * path on disk: while an agent's turn runs these are new files too, and not what it made (chat/made-files.ts).
 */
const given = new Map<string, number>();
const KEEP = 500;

export function noteGiven(abs: string): void {
  given.delete(abs);
  given.set(abs, Date.now());
  if (given.size > KEEP) given.delete(given.keys().next().value!);
}

/** Whether a person put this file there and nothing has changed it since (a write takes a moment). */
export const wasGiven = (abs: string, changedAt: number): boolean => {
  const at = given.get(abs);
  return at !== undefined && changedAt <= at + 2_000;
};
