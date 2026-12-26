import { promises as fs } from "node:fs";
import path from "node:path";
import { workspaceRoot } from "../context.js";
import { newestMtime } from "../mtime.js";
import { slugify } from "../slug.js";
import { isThingKey, thingsOnDisk } from "../things.js";
import { perWorkspace } from "../workspace.js";
import { emit, loadState, type ChatState } from "./state.js";
import { followFiles } from "./made-files.js";
import { writeMeta } from "./store.js";
import type { ChatMeta, StoredChatEvent } from "./types.js";

/**
 * The things a chat works on (`ChatMeta.things`, keys as in core/things.ts):
 * a person links and unlinks them, and a turn links what the agent made or
 * changed while it ran — so the deck, app or workflow a chat produced is
 * with the chat without anybody saying so. The runs it starts are linked by
 * chat/runs.ts.
 */

/** A chat keeps this many; the ones linked longest ago go first. */
const MAX_THINGS = 40;

/**
 * Put keys at the end of the chat's things, each once: the one worked on last is last. Files are kept apart
 * (up to MAX_THINGS of their own), so the files of a few busy turns never push out its decks, apps and tasks.
 */
function keep(meta: ChatMeta, keys: string[]): void {
  const all = [...(meta.things ?? []).filter((k) => !keys.includes(k)), ...keys];
  const isFile = (k: string) => k.startsWith("files:");
  const kept = new Set([...all.filter(isFile).slice(-MAX_THINGS), ...all.filter((k) => !isFile(k)).slice(-MAX_THINGS)]);
  meta.things = all.filter((k) => kept.has(k));
}

/** Link a thing to a chat by its key; one already linked moves to the end. */
export async function linkThing(id: string, key: string): Promise<{ meta?: ChatMeta; error?: string; status?: number }> {
  if (!isThingKey(key)) return { error: "not a thing's key: <kind>:<name>", status: 400 };
  const state = await loadState(id);
  if (!state) return { error: "not found", status: 404 };
  keep(state.meta, [key]);
  await writeMeta(state.meta);
  return { meta: state.meta };
}

/** Take a thing off a chat; one that was not linked changes nothing. */
export async function unlinkThing(id: string, key: string): Promise<{ meta?: ChatMeta; error?: string; status?: number }> {
  const state = await loadState(id);
  if (!state) return { error: "not found", status: 404 };
  const rest = (state.meta.things ?? []).filter((k) => k !== key);
  if (rest.length) state.meta.things = rest;
  else delete state.meta.things;
  await writeMeta(state.meta);
  return { meta: state.meta };
}

/** The agent made, changed or started these: they are the chat's things, and who has it open is told. */
export function touch(state: ChatState, keys: string[]): void {
  keep(state.meta, keys);
  emit(state, { type: "touched", things: keys });
  void writeMeta(state.meta).catch(() => {});
}

/** A turn under way: whether another one ran in the workspace at the same time. */
interface Turn {
  shared: boolean;
}
const turns = perWorkspace(() => new Set<Turn>());

/** Tool activity is followed by a look at the disk no sooner than this. */
const LOOK_AFTER_MS = 2_000;

/** When a thing last changed: the newest file in its folder, or the file itself (a workflow that is one yml). */
async function changedAt(p: string): Promise<number> {
  const st = await fs.stat(p).catch(() => null);
  if (!st) return 0;
  return st.isDirectory() ? Math.max(st.mtimeMs, await newestMtime(p)) : st.mtimeMs;
}

/**
 * Follow a chat's turn from the event `fromSeq` on and link what the agent
 * makes or changes: after tool activity and once more when the turn ends
 * (`settle`, before the turn's last event), the things on disk are compared
 * with what was there at the start. A thing is the turn's when it changed
 * since the turn began and the turn names it — a file inside it in a tool
 * call or the file change report, its path or its name in a command — and
 * a new thing also when this was the only turn running in the workspace,
 * since some harnesses name no paths. Each thing is reported once per turn,
 * as a `touched` event; reading a thing links nothing. The files it makes
 * are found beside them (made-files.ts) and are things like the others.
 */
export function watchTurn(state: ChatState, fromSeq: number): { settle(): Promise<void> } {
  const startedAt = Date.now();
  const root = workspaceRoot();
  // Read once: the workspace may be closed by the time the turn ends, and asking for its turns then throws.
  const running = turns();
  const turn: Turn = { shared: running.size > 0 };
  for (const other of running) other.shared = true;
  running.add(turn);
  const before = thingsOnDisk().then(
    (list) => new Set(list.map((t) => t.key)),
    () => null,
  );
  const found = new Set<string>();
  const madeFiles = followFiles(state.meta.id);

  const look = async (last: boolean): Promise<void> => {
    const known = await before;
    if (!known) return;
    // What the turn named so far: files (tool calls, the change report) and what its tool calls said.
    const files: string[] = [];
    let said = "";
    for (const e of state.events) {
      if (e.seq <= fromSeq) continue;
      if (e.type === "tool_call" || e.type === "tool_update") {
        if (e.title) said += `\n${e.title}`;
        for (const p of e.paths ?? []) files.push(path.resolve(state.meta.cwd, p));
      } else if (e.type === "files_changed") for (const p of e.paths) files.push(path.resolve(state.meta.cwd, p));
    }
    const words = `-${slugify(said, Number.MAX_SAFE_INTEGER)}-`;
    const hits: string[] = [];
    for (const t of await thingsOnDisk().catch(() => [])) {
      if (found.has(t.key)) continue;
      const name = slugify(path.basename(t.path).replace(/\.ya?ml$/, ""));
      const named =
        files.some((f) => f === t.path || f.startsWith(t.path + path.sep)) ||
        said.includes(t.path) ||
        (t.path !== root && said.includes(path.relative(root, t.path))) ||
        (name.length > 2 && words.includes(`-${name}-`));
      const made = !known.has(t.key);
      if (!named && !(made && last && !turn.shared)) continue;
      // To the second: some filesystems keep no finer time.
      if (!made && (await changedAt(t.path)) < Math.floor(startedAt / 1000) * 1000) continue;
      hits.push(t.key);
    }
    for (const k of hits) found.add(k);
    // The files first: the last of a chat's things is the one worked on, and a deck or an app says more than a file.
    const all = [...(await madeFiles({ files, said }, last && !turn.shared)), ...hits];
    if (all.length) touch(state, all);
  };

  // One look at a time, a moment after the tool activity that asked for it.
  let timer: NodeJS.Timeout | undefined;
  let looking: Promise<void> = Promise.resolve();
  const onEvent = (e: StoredChatEvent): void => {
    if (timer) return;
    const done = (e.type === "tool_call" || e.type === "tool_update") && (e.status === "completed" || e.status === "failed");
    if (!done && e.type !== "files_changed") return;
    timer = setTimeout(() => {
      timer = undefined;
      looking = looking.then(() => look(false)).catch(() => {});
    }, LOOK_AFTER_MS);
    timer.unref?.();
  };
  state.subscribers.add(onEvent);

  let settled = false;
  return {
    async settle() {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      state.subscribers.delete(onEvent);
      try {
        await looking;
        await look(true);
      } catch {
        /* the turn ends all the same */
      } finally {
        running.delete(turn);
      }
    },
  };
}
