/** Waiting in a test. A fixed sleep is either too short on a slow machine (a flake) or too long on every other. */

/** Asks until the answer is truthy, and gives it back. Throws after `timeout`, so a hang is a failure with a name. */
export async function until<T>(ask: () => T | Promise<T>, what = "the condition", timeout = 15_000): Promise<NonNullable<T>> {
  const end = Date.now() + timeout;
  for (;;) {
    const got = await ask();
    if (got) return got as NonNullable<T>;
    if (Date.now() > end) throw new Error(`waited ${timeout} ms for ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

/**
 * Lets time pass where nothing can be asked: to show that something does NOT happen, or that a clock has moved on.
 * `why` says which; a wait for something that does happen is `until`.
 */
export async function quiet(ms: number, why: string): Promise<void> {
  if (!why.trim()) throw new Error("quiet() needs a reason");
  // oxlint-disable-next-line kw/no-fixed-sleep -- this is the one place
  await new Promise((r) => setTimeout(r, ms));
}
