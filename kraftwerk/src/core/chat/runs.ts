import { promises as fs, watch, type FSWatcher } from "node:fs";
import path from "node:path";
import { getOutputDir } from "../context.js";
import { perWorkspace, workspaceOpen } from "../workspace.js";
import { chatStates } from "./state.js";
import { touch } from "./things.js";
import { logged } from "../log.js";

/**
 * The runs a chat starts are its things. A run says itself which chat
 * started it (`chat` in its trace's run_start, from KRAFTWERK_CHAT in
 * yaml.ts), so nothing is guessed from commands. Not part of following a
 * turn (things.ts): a run is linked the moment it starts, and an agent that
 * leaves one in the background, or starts one between turns, has it linked too.
 *
 * Only chats this server has loaded are linked: the agent that started the
 * run is this server's child, and another server on the same workspace must
 * not write the chat's meta beside it.
 */

const FALLBACK_MS = 5_000;
/** A run folder exists a moment before its trace: looked at again this soon, for this long. */
const AGAIN_MS = 300;
const WAIT_FOR_TRACE_MS = 60_000;

const follower = perWorkspace(() => ({
  timer: null as ReturnType<typeof setInterval> | null,
  soon: null as ReturnType<typeof setTimeout> | null,
  watcher: null as FSWatcher | null,
  /** Runs that were there at the start, or were dealt with. */
  seen: null as Set<string> | null,
  /** Runs without a trace yet, and since when. */
  waiting: new Map<string, number>(),
  looking: false,
  again: false,
}));

const runsDir = (): string => path.join(getOutputDir(), "runs");
const runIds = async (): Promise<string[]> => (await fs.readdir(runsDir()).catch(() => [])).filter((n) => !n.startsWith("."));

/** The chat named in a run's run_start: null when it names none, undefined while the trace has no whole first line. */
async function chatOfRun(id: string): Promise<string | null | undefined> {
  const raw = await fs.readFile(path.join(runsDir(), id, "trace.jsonl"), "utf8").catch(() => "");
  const end = raw.indexOf("\n");
  if (end < 0) return undefined;
  try {
    const first = JSON.parse(raw.slice(0, end)) as { event?: string; chat?: unknown };
    return first.event === "run_start" && typeof first.chat === "string" ? first.chat : null;
  } catch {
    return null;
  }
}

async function look(): Promise<void> {
  const f = follower();
  if (!f.seen) return;
  if (f.looking) {
    f.again = true;
    return;
  }
  f.looking = true;
  try {
    for (const id of await runIds()) {
      if (f.seen.has(id)) continue;
      const chat = await chatOfRun(id);
      if (chat === undefined) {
        const since = f.waiting.get(id) ?? Date.now();
        f.waiting.set(id, since);
        if (Date.now() - since < WAIT_FOR_TRACE_MS) continue;
      }
      f.waiting.delete(id);
      f.seen.add(id);
      const state = chat ? chatStates().get(chat) : undefined;
      if (state) touch(state, [`runs:${id}`]);
    }
  } finally {
    f.looking = false;
  }
  if ((f.again || f.waiting.size) && f.timer && !f.soon) {
    f.again = false;
    f.soon = setTimeout(() => {
      f.soon = null;
      kick();
    }, AGAIN_MS);
    f.soon.unref?.();
  }
}

const kick = (): void => {
  if (workspaceOpen()) void look().catch(() => {});
};

/** Link the current workspace's new runs to the chats that start them, from now on. */
export function startRunLinks(): void {
  const f = follower();
  if (f.timer) return;
  f.timer = setInterval(kick, FALLBACK_MS);
  f.timer.unref?.();
  void (async () => {
    const dir = runsDir();
    await fs.mkdir(dir, { recursive: true }).catch(() => {});
    const there = await runIds();
    if (!f.timer) return;
    f.seen = new Set(there);
    try {
      f.watcher = watch(dir, { persistent: false }, kick);
      f.watcher.on("error", () => {});
    } catch {
      /* no watcher: the interval still looks */
    }
    kick();
  })().catch(logged("runs"));
}

export function stopRunLinks(): void {
  const f = follower();
  if (f.timer) clearInterval(f.timer);
  if (f.soon) clearTimeout(f.soon);
  f.timer = f.soon = null;
  f.watcher?.close();
  f.watcher = null;
  f.seen = null;
  f.waiting.clear();
}
