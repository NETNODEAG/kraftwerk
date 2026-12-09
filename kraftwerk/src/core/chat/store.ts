import { promises as fs } from "node:fs";
import path from "node:path";
import { getOutputDir } from "../context.js";
import { readParsed } from "../file-cache.js";
import type { ChatMeta, StoredChatEvent } from "./types.js";

/**
 * Chats live on disk under <output>/chats/<chat-id>/ as meta.json plus an
 * append-only events.jsonl — inspectable with plain tools and durable
 * across server restarts, like run folders.
 */

const chatsDir = (): string => path.join(getOutputDir(), "chats");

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
let metaWriteSeq = 0;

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
  const write = async (): Promise<void> => {
    await fs.mkdir(dir, { recursive: true });
    const tmp = `${file}.${process.pid}.${++metaWriteSeq}.tmp`;
    try {
      await fs.writeFile(tmp, body);
      await fs.rename(tmp, file);
    } catch (e) {
      await fs.rm(tmp, { force: true }).catch(() => {});
      throw e;
    }
  };
  const next = (metaWrites.get(file) ?? Promise.resolve()).then(write, write);
  metaWrites.set(file, next);
  const done = (): void => void (metaWrites.get(file) === next && metaWrites.delete(file));
  next.then(done, done);
  return next;
}

export async function readMeta(id: string): Promise<ChatMeta | null> {
  try {
    return await readMetaAt(safeChatDir(id));
  } catch {
    return null;
  }
}

/** meta.json of a chat folder wherever it is (also one in the trash); throws when unreadable. */
export async function readMetaAt(dir: string): Promise<ChatMeta> {
  // From the file cache while unchanged: the chat lists re-read every meta.json on each live update. Callers may change their copy.
  return readParsed(path.join(dir, "meta.json"), (text) => upgradeMeta(JSON.parse(text)), (m) => structuredClone(m));
}

/**
 * Chats written before 0.36 scoped agent sessions as
 * { kind: "team", member } — read them as { kind: "agent", slug } so the
 * folders on disk never need rewriting.
 */
function upgradeMeta(meta: ChatMeta): ChatMeta {
  const legacy = meta.scope as unknown as { kind: string; member?: string; routine?: string };
  if (legacy?.kind === "team" && typeof legacy.member === "string") {
    meta.scope = { kind: "agent", slug: legacy.member, ...(legacy.routine ? { routine: legacy.routine } : {}) };
  }
  return meta;
}

/** Where a chat keeps the files dropped into it. */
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
 * (the hub page's result lines read every recent chat).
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
