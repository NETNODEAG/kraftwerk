import { promises as fs } from "node:fs";
import path from "node:path";
import { getOutputDir } from "../context.js";
import { readParsed } from "../file-cache.js";
import type { ChatMeta, ChatScope, StoredChatEvent } from "./types.js";
import { replaceFile } from "../replace-file.js";
import { noteGiven } from "../given-files.js";

/**
 * Chats live on disk under <output>/chats/<chat-id>/ as meta.json plus an
 * append-only events.jsonl — inspectable with plain tools and durable
 * across server restarts, like run folders.
 */

export const chatsDir = (): string => path.join(getOutputDir(), "chats");

export function safeChatDir(id: string): string {
  if (!/^chat-[0-9a-z-]+$/.test(id)) throw new Error("invalid chat id");
  return path.join(chatsDir(), id);
}

export function newChatId(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp =
    `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}` +
    `-${p(d.getHours())}${p(d.getMinutes())}-${p(d.getSeconds())}`;
  return `chat-${stamp}-${Math.random().toString(36).slice(2, 6)}`;
}

/** The write of a chat's meta.json that is under way, per file: the next one waits for it. */
const metaWrites = new Map<string, Promise<void>>();

/**
 * Write a chat's meta.json. The file is replaced whole (written beside it, then renamed) and a chat's writes go one
 * after the other, in the order they were asked for: a reader — every chat list re-reads every meta.json — never
 * finds a half-written file (which made the chat vanish from the list for that moment), and an earlier state never
 * lands after a later one. The meta is taken as it is when this is called.
 */
export function writeMeta(meta: ChatMeta): Promise<void> {
  const dir = safeChatDir(meta.id);
  const file = path.join(dir, "meta.json");
  const body = JSON.stringify(meta, null, 2);
  const write = (): Promise<void> => replaceFile(file, body);
  const next = (metaWrites.get(file) ?? Promise.resolve()).then(write, write);
  metaWrites.set(file, next);
  const done = (): void => void (metaWrites.get(file) === next && metaWrites.delete(file));
  next.then(done, done);
  return next;
}

/** The chat scopes this version knows (`ChatScope`). */
const SCOPE_KINDS = new Set<string>(["general", "kraftwerk", "run", "knowledge", "agent", "project"] satisfies ChatScope["kind"][]);

/**
 * A chat's meta.json, or null when there is none — or when its scope is one this version does not know: a chat
 * of a removed feature (a channel's, `{kind: "channel"}`, removed 2026-12-13) stays on disk untouched, but is not
 * listed and cannot be opened, like a chat that is not there.
 */
export async function readMeta(id: string): Promise<ChatMeta | null> {
  try {
    const meta = await readMetaAt(safeChatDir(id));
    return SCOPE_KINDS.has(meta.scope?.kind) ? meta : null;
  } catch {
    return null;
  }
}

/** meta.json of a chat folder wherever it is (also one in the trash); throws when unreadable. */
export async function readMetaAt(dir: string): Promise<ChatMeta> {
  // From the file cache while unchanged: the chat lists re-read every meta.json on each live update. Callers may change their copy.
  return readParsed(path.join(dir, "meta.json"), (text) => JSON.parse(text) as ChatMeta, (m) => structuredClone(m));
}

/** Where a chat keeps its files: the ones dropped into it, the ones shown in it, and what the agent makes in it. */
export function attachmentsDir(id: string): string {
  return path.join(safeChatDir(id), "attachments");
}

const SAFE_NAME = /^[A-Za-z0-9._-]{1,120}$/;

/** A stored attachment's path; rejects names that could leave the folder. */
export function attachmentPath(id: string, name: string): string {
  if (!SAFE_NAME.test(name) || name.startsWith(".")) throw new Error("invalid attachment name");
  return path.join(attachmentsDir(id), name);
}

/** Store one uploaded file under the chat; returns the (deduplicated, sanitized) name it got. */
export async function saveAttachment(id: string, originalName: string, data: Buffer): Promise<string> {
  const dir = attachmentsDir(id);
  await fs.mkdir(dir, { recursive: true });
  const base = (originalName || "file").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[.-]+/, "").slice(0, 80) || "file";
  const ext = path.extname(base);
  const stem = base.slice(0, base.length - ext.length) || "file";
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..+/, "").replace("T", "-");
  let name = `${stamp}-${stem}${ext}`;
  for (let n = 2; ; n++) {
    try {
      // From the daemon this is a person's upload; what an agent shows comes through the CLI, a process of its own.
      noteGiven(path.join(dir, name));
      await fs.writeFile(path.join(dir, name), data, { flag: "wx" });
      return name;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      name = `${stamp}-${stem}-${n}${ext}`;
    }
  }
}

/**
 * Copy one chat's transcript and attachments into another (a fork): the
 * events as they are, the files so the copy never points at a chat that
 * may be deleted. The target's meta.json must already exist.
 */
export async function copyChatFiles(fromId: string, toId: string): Promise<void> {
  const events = await readEvents(fromId);
  if (events.length) await fs.writeFile(path.join(safeChatDir(toId), "events.jsonl"), events.map((e) => JSON.stringify(e)).join("\n") + "\n");
  await fs.cp(attachmentsDir(fromId), attachmentsDir(toId), { recursive: true }).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== "ENOENT") throw err;
  });
}

export async function appendEvent(id: string, ev: StoredChatEvent): Promise<void> {
  await fs.appendFile(path.join(safeChatDir(id), "events.jsonl"), JSON.stringify(ev) + "\n");
}

export async function readEvents(id: string): Promise<StoredChatEvent[]> {
  let raw: string;
  try {
    raw = await fs.readFile(path.join(safeChatDir(id), "events.jsonl"), "utf8");
  } catch {
    return [];
  }
  const events: StoredChatEvent[] = [];
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    try {
      events.push(JSON.parse(line));
    } catch {
      /* partially written last line */
    }
  }
  return events;
}

/**
 * The last events of a chat, from the end of its file: at most `bytes` of
 * it, so a transcript of many megabytes costs no more than a short one
 * (the machine page's result lines read every recent chat).
 */
export async function readLastEvents(id: string, bytes = 256 * 1024): Promise<StoredChatEvent[]> {
  let raw: string;
  let cut = false;
  try {
    const fh = await fs.open(path.join(safeChatDir(id), "events.jsonl"), "r");
    try {
      const { size } = await fh.stat();
      const start = Math.max(0, size - bytes);
      cut = start > 0;
      const buf = Buffer.alloc(size - start);
      await fh.read(buf, 0, buf.length, start);
      raw = buf.toString("utf8");
    } finally {
      await fh.close();
    }
  } catch {
    return [];
  }
  const lines = raw.split("\n");
  // The first line of a cut is the rest of an event.
  if (cut) lines.shift();
  const events: StoredChatEvent[] = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      events.push(JSON.parse(line));
    } catch {
      /* partially written last line */
    }
  }
  return events;
}

export async function listChatMetas(): Promise<ChatMeta[]> {
  let entries: string[];
  try {
    entries = (await fs.readdir(chatsDir())).filter((e) => e.startsWith("chat-"));
  } catch {
    return [];
  }
  const metas = await Promise.all(entries.map(readMeta));
  return (metas.filter(Boolean) as ChatMeta[]).sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt)
  );
}
