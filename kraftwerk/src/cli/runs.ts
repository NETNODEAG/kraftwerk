import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import chalk from "chalk";
import Table from "cli-table3";
import { resolveWorkspace } from "../config.js";
import { stableNodePath } from "../core/node-path.js";
import { fmtDuration, fmtTokens } from "../stats.js";
import { runDirFor } from "../workflow.js";
import { replaceFileSync } from "../core/replace-file.js";

/**
 * `kraftwerk runs` / `kraftwerk runs show <id>` — inspect past runs from
 * their trace.jsonl event logs under the project's output directory
 * (default output/, kraftwerk.yml `output:` overrides). No run registry:
 * the trace IS the record.
 *
 * `kraftwerk run --detach` starts a run that outlives the command
 * (startDetached): the same `kraftwerk run`, in a process group of its own,
 * its output in the run folder's trigger.log. Two small files beside the
 * trace say what the trace cannot: launcher.json the process (so a run that
 * is still going reads "running", and one whose process is gone does not),
 * trigger.json its exit code once it ended — the file the web UI reads for
 * the runs it starts itself (core/runner.ts). `kraftwerk runs wait <id>`
 * waits for the end, for as long as the caller can afford to.
 */

/** Set for the background process of a detached run: the run folder it reports its exit to. */
const DETACHED_ENV = "KRAFTWERK_DETACHED_RUN_DIR";

export interface Detached {
  runId: string;
  runDir: string;
  log: string;
  pid: number;
}

/** Start `kraftwerk run --yes --run-id <id> <args>` in the background; returns once it is on its way. */
export function startDetached(o: { runId: string; runDir: string; args: string[] }): Detached {
  mkdirSync(o.runDir, { recursive: true });
  const log = path.join(o.runDir, "trigger.log");
  const fd = openSync(log, "a");
  // No terminal is left to ask: gates are confirmed, as for a run started in the web UI.
  const child = spawn(stableNodePath(), [...process.execArgv, process.argv[1], "run", "--yes", "--run-id", o.runId, ...o.args], {
    cwd: process.cwd(),
    detached: true,
    stdio: ["ignore", fd, fd],
    env: { ...process.env, [DETACHED_ENV]: o.runDir, FORCE_COLOR: "0" },
  });
  closeSync(fd);
  // A node that cannot be started leaves pid 0 and no trace: the runs list calls that failed.
  child.on("error", (err) => console.error(`the run could not be started: ${err.message}`));
  child.unref();
  const pid = child.pid ?? 0;
  replaceFileSync(path.join(o.runDir, "launcher.json"), JSON.stringify({ pid, startedAt: new Date().toISOString() }, null, 2) + "\n");
  return { runId: o.runId, runDir: o.runDir, log, pid };
}

/**
 * In the background process of a detached run: its exit code goes to
 * trigger.json, whatever ends it. The variable is taken out of the
 * environment at once — an agent of the run that starts a run itself must
 * not report into this one's folder.
 */
export function reportDetachedExit(): void {
  const runDir = process.env[DETACHED_ENV];
  if (!runDir) return;
  delete process.env[DETACHED_ENV];
  for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(sig, () => process.exit(sig === "SIGINT" ? 130 : 143));
  process.on("exit", (code) => {
    try {
      replaceFileSync(path.join(runDir, "trigger.json"), JSON.stringify({ exitCode: code, finishedAt: new Date().toISOString() }, null, 2) + "\n");
    } catch {
      /* the run folder is gone */
    }
  });
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
};
const readJsonSync = (file: string): Record<string, unknown> | null => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

interface RunInfo {
  id: string;
  dir: string;
  workflow?: string;
  request?: string;
  startedAt?: string;
  /** "running": a detached run whose process is alive. "incomplete": a trace without an end and no process to ask. */
  status: "ok" | "failed" | "running" | "incomplete";
  durationMs?: number;
  costUsd?: number;
  events: any[];
}

/** What the process of a run says where its trace has no end: still going, ended with a code, or nothing known. */
function processVerdict(dir: string): "running" | "ok" | "failed" | undefined {
  const exit = readJsonSync(path.join(dir, "trigger.json"));
  if (exit && typeof exit.exitCode === "number") return exit.exitCode === 0 ? "ok" : "failed";
  const launcher = readJsonSync(path.join(dir, "launcher.json"));
  if (!launcher || typeof launcher.pid !== "number" || launcher.pid <= 0) return undefined;
  // Its process is gone and left no exit code: killed outright.
  return alive(launcher.pid) ? "running" : "failed";
}

async function readRun(dir: string): Promise<RunInfo | undefined> {
  const tracePath = path.join(dir, "trace.jsonl");
  const raw = await readFile(tracePath, "utf8").catch(() => null);
  if (raw === null) {
    // A detached run that has not written its first event yet — or died before it could.
    const verdict = processVerdict(dir);
    return verdict ? { id: path.basename(dir), dir, status: verdict, events: [] } : undefined;
  }
  const events = raw
    .split("\n")
    .filter((l) => l.trim())
    .flatMap((l) => {
      try {
        return [JSON.parse(l)];
      } catch {
        return [];
      }
    });
  const start = events.find((e) => e.event === "run_start");
  const summary = events.find((e) => e.event === "run_summary");
  const failed = events.some(
    (e) => e.event === "phase_end" && (e.status === "failed" || e.status === "blocked")
  );
  return {
    id: path.basename(dir),
    dir,
    workflow: start?.workflow,
    request: start?.request,
    startedAt: start?.ts,
    status: summary ? "ok" : failed ? "failed" : (processVerdict(dir) ?? "incomplete"),
    durationMs: summary?.total?.durationMs,
    costUsd: summary?.total?.costUsd,
    events,
  };
}

async function collectRuns(cwd: string): Promise<{ outputDir: string; runs: RunInfo[] }> {
  const { outputDir } = await resolveWorkspace(cwd);
  // New runs live under <output>/runs/; legacy run-* folders sit at the root.
  const dirs = [
    ...(await readdir(path.join(outputDir, "runs"), { withFileTypes: true }).catch(() => []))
      .filter((e) => e.isDirectory())
      .map((e) => path.join(outputDir, "runs", e.name)),
    ...(await readdir(outputDir, { withFileTypes: true }).catch(() => []))
      .filter((e) => e.isDirectory() && e.name.startsWith("run-"))
      .map((e) => path.join(outputDir, e.name)),
  ];
  const runs: RunInfo[] = [];
  for (const dir of dirs) {
    const info = await readRun(dir);
    if (info) runs.push(info);
  }
  runs.sort((a, b) => (b.startedAt ?? b.id).localeCompare(a.startedAt ?? a.id));
  return { outputDir, runs };
}

const STATUS_LABEL: Record<RunInfo["status"], string> = {
  ok: chalk.green("ok"),
  failed: chalk.red("failed"),
  running: chalk.cyan("running"),
  incomplete: chalk.yellow("incomplete"),
};

/** `kraftwerk runs wait <id>`: until the run ends or the time is up. Exit 0 ok, 3 failed, 4 still running. */
export async function waitRun(cwd: string, id: string, opts: { timeout?: string; json?: boolean } = {}): Promise<void> {
  const { outputDir } = await resolveWorkspace(cwd);
  const dir = runDirFor(outputDir, id);
  if (!(await stat(dir).catch(() => null))) {
    console.error(chalk.red(`Run "${id}" not found under ${outputDir}.`));
    process.exit(2);
  }
  const seconds = opts.timeout === undefined ? 540 : Number(opts.timeout);
  if (!Number.isFinite(seconds) || seconds < 0) {
    console.error(chalk.red("--timeout is a number of seconds"));
    process.exit(2);
  }
  const until = Date.now() + seconds * 1000;
  let info = await readRun(dir);
  while (info?.status === "running" && Date.now() < until) {
    await new Promise((r) => setTimeout(r, Math.min(1000, Math.max(50, until - Date.now()))));
    info = await readRun(dir);
  }
  const status = info?.status ?? "incomplete";
  if (opts.json) {
    const { events: _events, ...rest } = info ?? { id, dir, status, events: [] };
    console.log(JSON.stringify({ ...rest, log: path.join(dir, "trigger.log") }, null, 2));
  } else if (status === "running") {
    console.log(`${id} is still ${STATUS_LABEL.running} — ask again: kraftwerk runs wait ${id}`);
  } else {
    console.log(`${id} ${STATUS_LABEL[status]}${status === "ok" ? "" : chalk.dim(`  — kraftwerk runs show ${id}, log: ${path.join(dir, "trigger.log")}`)}`);
  }
  process.exit(status === "ok" ? 0 : status === "running" ? 4 : 3);
}

export async function listRuns(cwd: string, opts: { json?: boolean } = {}): Promise<void> {
  const { outputDir, runs } = await collectRuns(cwd);
  if (opts.json) {
    console.log(
      JSON.stringify(
        runs.map(({ events: _events, ...rest }) => rest),
        null,
        2
      )
    );
    return;
  }
  if (runs.length === 0) {
    console.log(chalk.dim(`No runs under ${outputDir}.`));
    return;
  }
  const table = new Table({
    head: ["run", "workflow", "status", "duration", "cost", "request"].map((h) => chalk.bold(h)),
    wordWrap: true,
    colWidths: [26, 14, 12, 8, 9, 30],
  });
  for (const r of runs) {
    table.push([
      r.id,
      r.workflow ?? "—",
      STATUS_LABEL[r.status],
      r.durationMs !== undefined ? fmtDuration(r.durationMs) : "—",
      r.costUsd !== undefined ? `$${r.costUsd.toFixed(2)}` : "—",
      r.request ?? "—",
    ]);
  }
  console.log(table.toString());
}

export async function showRun(cwd: string, id: string, opts: { json?: boolean } = {}): Promise<void> {
  const { outputDir } = await resolveWorkspace(cwd);
  const dir = runDirFor(outputDir, id);
  if (!(await stat(dir).catch(() => null))) {
    console.error(chalk.red(`Run "${id}" not found under ${outputDir}.`));
    process.exit(2);
  }
  const info = await readRun(dir);
  if (!info) {
    console.error(chalk.red(`${id}: no trace.jsonl — not a kraftwerk run?`));
    process.exit(2);
  }
  if (opts.json) {
    console.log(JSON.stringify(info, null, 2));
    return;
  }
  console.log(
    `${chalk.cyan(info.workflow ?? "?")} ${STATUS_LABEL[info.status]}  ${chalk.dim(info.startedAt ?? "")}`
  );
  if (info.request) console.log(chalk.dim(`request: ${info.request}`));
  console.log(chalk.dim(`dir: ${info.dir}\n`));
  for (const e of info.events) {
    if (e.event === "phase_end") {
      const icon = e.status === "ok" ? chalk.green("✔") : chalk.red("✖");
      const s = e.stats;
      const detail = s
        ? ` ${chalk.dim(
            `${fmtDuration(s.durationMs)} | ${fmtTokens(s.inputTokens + s.cacheReadTokens + s.cacheCreationTokens)} in / ${fmtTokens(s.outputTokens)} out | $${s.costUsd.toFixed(4)} | ${s.attempts} attempt(s)`
          )}`
        : "";
      console.log(`${icon} ${e.phase}${detail}`);
    }
    if (e.event === "gate_result" && e.passed === false) {
      console.log(`  ${chalk.red("gate")} ${e.gate}: ${e.failure}`);
    }
  }
  if (info.durationMs !== undefined) {
    console.log(
      chalk.dim(`\ntotal: ${fmtDuration(info.durationMs)} | $${(info.costUsd ?? 0).toFixed(4)}`)
    );
  }
}
