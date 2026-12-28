import { randomBytes } from "node:crypto";
import os from "node:os";
import path from "node:path";
import type { IPty } from "@lydell/node-pty";
import { resolveWorkspace, terminalOn } from "../config.js";
import { changed } from "./changes.js";
import { workspaceRoot } from "./context.js";
import { workspaceEnv } from "./env.js";
import { log, logged } from "./log.js";
import { TERMINAL_BACKGROUND, TERMINAL_FOREGROUND } from "./terminal-colors.js";
import { currentWorkspace, perWorkspace, type Workspace } from "./workspace.js";

/**
 * Terminals: the person's own shell on this machine, in the workspace's folder, shown in the web UI
 * (web/src/terminal-dock.tsx). A terminal belongs to the server, not to the page: a reload, another page or a
 * second window finds it as it was, with what it printed last. It ends when its shell does, when it is closed,
 * or with the workspace (`disposeWorkspaceTerminals`, from hub.close).
 *
 * Several windows may show one terminal. Each has an emulator of its own, and each would answer what a program asks
 * the terminal (where is the cursor): so output goes to one of them as new and to the others as `replay`, which they
 * draw and do not answer. The one that was focused last leads: it comes first, and its size is the terminal's.
 *
 * Who may have one is not decided here: server/terminal-access.ts and the routes (api/terminal.ts).
 *
 * The pseudo-terminal is node-pty, as @lydell/node-pty: the same code with a prebuilt binary per platform
 * (0.2 MB instead of 64, no compiler at install). An optional dependency: where there is no binary, everything
 * else works and opening a terminal says why it cannot.
 */

/** Output kept for a page that comes (back) to a terminal, in characters. */
const KEEP = 400_000;
/** Output is sent in pieces, at most one per FLUSH_MS; a program that prints faster than MAX_PIECE per piece waits (8 MB/s). */
const FLUSH_MS = 16;
const MAX_PIECE = 128_000;
/** A follower with this much still on its way gets nothing more until that is gone; then what is kept. The program does not wait for it. */
const MAX_BACKLOG = 2_000_000;
const BACKLOG_RETRY_MS = 200;
/** A question nobody was there to answer is answered by who comes within this (a page still loading, a short disconnect); later, the program gave up. */
const ANSWER_WITHIN_MS = 10_000;
const MAX_TERMINALS = 10;
/** A shell that ignores the hang-up is killed after this. */
const KILL_AFTER_MS = 2_000;
/** While there are terminals: how often it is looked whether they were switched off in kraftwerk.yml by hand, or by a pull. */
const SWITCH_CHECK_MS = 3_000;

export interface TerminalSize {
  cols: number;
  rows: number;
}

export interface TerminalInfo {
  id: string;
  /** The shell's name: zsh, bash. */
  title: string;
  startedAt: string;
  /** Its shell ended before anything was typed, with this exit code: kept, so that what it said can be read. */
  ended?: number;
}

/** What a follower gets: output (`replay`: not to be answered), that it leads now (its size counts: send it), the end. */
export interface TerminalEvent {
  /** Of output only: a client skips what is not above the last it had (src/client/live.ts), and only output is caught up on. */
  seq?: number;
  data?: string;
  replay?: true;
  lead?: true;
  /** The shell's exit code. */
  ended?: number;
}

interface Piece {
  seq: number;
  data: string;
  at: number;
  /** Someone got it as new: whoever gets it again does not answer it. */
  answered?: true;
}

interface Follower {
  view: string;
  push: (e: TerminalEvent) => void;
  /** Bytes on their way to it. */
  backlog: () => number;
  /** The last piece it was sent. */
  sent: number;
  retry?: NodeJS.Timeout;
}

interface Terminal extends TerminalInfo {
  pty: IPty;
  ws: Workspace;
  seq: number;
  kept: Piece[];
  keptSize: number;
  /** The last piece no longer kept. */
  dropped: number;
  pending: string;
  timer?: NodeJS.Timeout;
  /** The end of the output so far: a question may be cut in two. */
  tail: string;
  typed: boolean;
  /** Per view, the number of the last input taken: one sent again after a failed request is taken once. */
  inputs: Map<string, number>;
  /** The leading one first. */
  followers: Follower[];
}

const terminals = perWorkspace(() => new Map<string, Terminal>());

const infoOf = ({ id, title, startedAt, ended }: Terminal): TerminalInfo => ({ id, title, startedAt, ...(ended === undefined ? {} : { ended }) });

export const listTerminals = (): TerminalInfo[] => [...terminals().values()].map(infoOf);

/** Whether kraftwerk.yml says there are none. A file that cannot be read says nothing: it may be the one being edited in a terminal. */
async function switchedOff(): Promise<boolean> {
  return resolveWorkspace(workspaceRoot()).then(
    (w) => !terminalOn(w.config),
    () => false,
  );
}

function get(id: string): Terminal {
  const t = terminals().get(id);
  if (!t) throw new Error("no such terminal");
  return t;
}

/** The person's login shell. A daemon started at login may have no SHELL: then the account's. */
function shellOf(env: NodeJS.ProcessEnv): string {
  if (process.platform === "win32") return "powershell.exe";
  return env.SHELL || os.userInfo().shell || "/bin/sh";
}

function envFor(): Record<string, string> {
  const env: NodeJS.ProcessEnv = { ...workspaceEnv(), TERM: "xterm-256color", COLORTERM: "truecolor", TERM_PROGRAM: "kraftwerk" };
  // A person types here: what they run is not an agent's work, whoever started this server.
  for (const key of ["KRAFTWERK_ACTOR", "KRAFTWERK_CHAT", "KRAFTWERK_AGENT"]) delete env[key];
  // Started at login, a process has no locale on macOS, and a shell without one breaks every umlaut.
  if (process.platform === "darwin" && !env.LANG && !env.LC_ALL) env.LANG = "en_US.UTF-8";
  return Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => e[1] !== undefined));
}

const rgb = (hex: string): string => `rgb:${[1, 3, 5].map((i) => hex.slice(i, i + 2).repeat(2)).join("/")}`;

/**
 * Questions the page's emulator leaves open (ghostty-web 0.4): what the terminal is (`ESC [ c`: a VT220 with colour)
 * and its colours (OSC 10, 11). fish waits for the first at every start. Answered here, so once and without a page.
 */
function answer(t: Terminal, data: string): void {
  const text = t.tail + data;
  let end = 0;
  let reply = "";
  for (const m of text.matchAll(/\x1b\[0?c|\x1b\](1[01]);\?(?:\x07|\x1b\\)/g)) {
    end = m.index + m[0].length;
    reply += m[1] ? `\x1b]${m[1]};${rgb(m[1] === "11" ? TERMINAL_BACKGROUND : TERMINAL_FOREGROUND)}\x1b\\` : "\x1b[?62;22c";
  }
  t.tail = text.slice(Math.max(end, text.length - 8));
  if (reply) t.pty.write(reply);
}

/** Send a follower the pieces it has not had; one that is far behind waits, and starts afresh when some are gone by then. */
function feed(t: Terminal, f: Follower): void {
  clearTimeout(f.retry);
  f.retry = undefined;
  if (!t.followers.includes(f)) return;
  if (f.backlog() > MAX_BACKLOG) {
    f.retry = setTimeout(() => feed(t, f), BACKLOG_RETRY_MS);
    f.retry.unref();
    return;
  }
  const missed = t.kept.filter((p) => p.seq > f.sent);
  let fresh = f.sent > 0 && t.dropped > f.sent ? "\x1bc" : "";
  const now = Date.now();
  // Runs of the same kind go as one piece.
  let run: TerminalEvent | undefined;
  const events: TerminalEvent[] = [];
  for (const p of missed) {
    const replay = p.answered || now - p.at > ANSWER_WITHIN_MS;
    p.answered = true;
    if (run && !!run.replay === !!replay) {
      run.data += p.data;
      run.seq = p.seq;
    } else {
      run = { seq: p.seq, data: fresh + p.data, ...(replay ? { replay: true as const } : {}) };
      fresh = "";
      events.push(run);
    }
    f.sent = p.seq;
  }
  for (const e of events) f.push(e);
  if (t.ended !== undefined) f.push({ ended: t.ended });
}

function flush(t: Terminal): void {
  clearTimeout(t.timer);
  t.timer = undefined;
  if (!t.pending) return;
  const piece: Piece = { seq: ++t.seq, data: t.pending, at: Date.now() };
  t.pending = "";
  t.kept.push(piece);
  t.keptSize += piece.data.length;
  while (t.keptSize > KEEP && t.kept.length > 1) {
    const gone = t.kept.shift()!;
    t.keptSize -= gone.data.length;
    t.dropped = gone.seq;
  }
  for (const f of [...t.followers]) feed(t, f);
  t.pty.resume();
}

const OFF = "terminals are off: switch them on in the settings (kraftwerk.yml `terminal:`)";

export async function openTerminal(size: TerminalSize): Promise<TerminalInfo> {
  const all = terminals();
  const ws = currentWorkspace();
  const allowed = async () => {
    if (!terminalOn((await resolveWorkspace(workspaceRoot())).config)) throw new Error(OFF);
    if (all.size >= MAX_TERMINALS) throw new Error(`at most ${MAX_TERMINALS} terminals at a time: close one first`);
    if (ws.closed) throw new Error("the workspace is closed");
  };
  await allowed();
  const pty = await import("@lydell/node-pty").catch((err: Error) => {
    log("warn", "terminal", `node-pty does not load: ${err.message}`);
    throw new Error(`terminals do not work on this system (${process.platform} ${process.arch}): kraftwerk was installed without its optional part @lydell/node-pty`);
  });
  // Again: loading took a moment, and what closed or was switched off meanwhile has nobody left to end this one.
  await allowed();
  const env = envFor();
  const shell = shellOf(env);
  const child = pty.spawn(shell, process.platform === "win32" ? [] : ["-l"], { name: "xterm-256color", ...size, cwd: workspaceRoot(), env });
  const t: Terminal = {
    // Unguessable: whoever names a terminal was given its id by this server.
    id: randomBytes(16).toString("hex"),
    title: path.basename(shell).replace(/\.exe$/, ""),
    startedAt: new Date().toISOString(),
    pty: child,
    ws,
    seq: 0,
    kept: [],
    keptSize: 0,
    dropped: 0,
    pending: "",
    tail: "",
    typed: false,
    inputs: new Map(),
    followers: [],
  };
  all.set(t.id, t);
  watchSwitch(ws);
  child.onData((data) => {
    answer(t, data);
    t.pending += data;
    if (t.pending.length >= MAX_PIECE) child.pause();
    t.timer ??= setTimeout(() => flush(t), FLUSH_MS);
  });
  child.onExit(({ exitCode }) => {
    flush(t);
    for (const f of t.followers) f.push({ ended: exitCode });
    // Nobody ended it: a shell that is not there, a profile that fails. It stays until it is closed, with what it said.
    if (!t.typed && all.has(t.id)) t.ended = exitCode;
    else all.delete(t.id);
    // The pty's callback comes from outside any workspace, and this one may be closed by now.
    if (!ws.closed) ws.run(changed);
  });
  // Who opened a shell and when, never what is typed in it: that may be a password.
  log("info", "terminal", `opened ${t.title} (pid ${child.pid}) in ${workspaceRoot()}`);
  return infoOf(t);
}

const switchChecks = perWorkspace(() => ({ timer: undefined as NodeJS.Timeout | undefined }));

/** Switched off by hand or by a pull, nothing shows the open ones any more: they end. (The settings do it at once: core/settings.ts.) */
function watchSwitch(ws: Workspace): void {
  const s = switchChecks();
  s.timer ??= setInterval(() => {
    if (ws.closed) return clearInterval(s.timer);
    void ws.run(async () => {
      if (terminals().size && (await switchedOff()) && !ws.closed) {
        disposeWorkspaceTerminals();
        changed();
      }
      if (!ws.closed && !terminals().size) {
        clearInterval(s.timer);
        s.timer = undefined;
      }
    }).catch(logged("terminal"));
  }, SWITCH_CHECK_MS);
  s.timer.unref();
}

/** `view` and `n`: whose input this is and its number, so that one sent twice is typed once. `reply`: the emulator's answer, not a person's key. */
export function writeTerminal(id: string, data: string, from: { view?: string; n?: number; reply?: boolean } = {}): void {
  const t = get(id);
  if (from.view !== undefined && from.n !== undefined) {
    if (from.n <= (t.inputs.get(from.view) ?? 0)) return;
    t.inputs.set(from.view, from.n);
  }
  if (!from.reply) t.typed = true;
  if (t.ended === undefined) t.pty.write(data);
}

/** The size of the view that leads; `focus` makes it the one. Without a view (a script) it is taken as it is. */
export function resizeTerminal(id: string, size: TerminalSize, from: { view?: string; focus?: boolean } = {}): void {
  const t = get(id);
  const i = t.followers.findIndex((f) => f.view === from.view);
  if (from.focus && i > 0) t.followers.unshift(...t.followers.splice(i, 1));
  if (from.view !== undefined && t.followers.length && t.followers[0].view !== from.view) return;
  if (t.ended === undefined) t.pty.resize(size.cols, size.rows);
}

function end(t: Terminal): void {
  clearTimeout(t.timer);
  if (t.ended !== undefined) return;
  let gone = false;
  t.pty.onExit(() => (gone = true));
  try {
    t.pty.resume();
    t.pty.kill();
  } catch {
    return; // it ended meanwhile
  }
  if (process.platform === "win32") return;
  setTimeout(() => {
    if (gone) return;
    try {
      t.pty.kill("SIGKILL");
    } catch {}
  }, KILL_AFTER_MS).unref();
}

/** Close it: the shell gets the hang-up a closed window gives it. Gone from the list at once. */
export function closeTerminal(id: string): void {
  const t = get(id);
  terminals().delete(id);
  end(t);
}

/** Follow a terminal: what it printed after `after`, then what it prints. Null when there is none. */
export function followTerminal(id: string, after: number, view: string, push: (e: TerminalEvent) => void, backlog: () => number = () => 0): (() => void) | null {
  const t = terminals().get(id);
  if (!t) return null;
  flush(t);
  const f: Follower = { view, push, backlog, sent: after };
  t.followers.push(f);
  // Queued: the caller has its own bookkeeping to finish before the first event (server/api/socket.ts).
  queueMicrotask(() => feed(t, f));
  return () => {
    clearTimeout(f.retry);
    const led = t.followers[0] === f;
    t.followers = t.followers.filter((x) => x !== f);
    if (led) t.followers[0]?.push({ lead: true });
  };
}

/** The workspace closes, or its terminals are switched off: the shells end. */
export function disposeWorkspaceTerminals(): void {
  for (const t of terminals().values()) end(t);
  terminals().clear();
}
