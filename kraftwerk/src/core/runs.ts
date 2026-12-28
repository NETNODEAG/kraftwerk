import { promises as fs } from "node:fs";
import path from "node:path";
import { getOutputDir } from "./context.js";
import { readParsed } from "./file-cache.js";
import { reallyInside } from "./inside.js";
import { moveToTrash } from "./trash.js";
import { awaitingDecision, readDecision, type DecisionView } from "./decisions.js";

/**
 * Filesystem + trace.jsonl reading for the inspector. The output directory
 * holds one folder per run (runs/<stamp>-<workflow>, legacy run-* at the root);
 * trace.jsonl written by the framework plus the run's working files.
 */

/** A run with no trace update for this long and no summary counts as aborted. */
const STALE_MS = 15 * 60 * 1000;

export type RunStatus = "running" | "ok" | "failed" | "aborted";

export interface GateView {
  gate: string;
  passed: boolean;
  failure: string | null;
}

export interface PhaseView {
  phase: string;
  kind: "agent" | "script";
  agent?: string;
  model?: string;
  harness?: string;
  protocol?: string;
  /** skipped: an `if:` precondition was not met — settled, never ran. */
  status: "running" | "ok" | "failed" | "blocked" | "pending" | "skipped";
  attempts: number;
  startedAt?: string;
  endedAt?: string;
  durationMs?: number;
  costUsd?: number;
  tokensIn?: number;
  tokensOut?: number;
  gates: GateView[];
  summary?: string;
  lastActivity?: string;
  stdout?: string;
  stderr?: string;
}

export interface FileView {
  name: string;
  size: number;
  mtime: string;
}

export interface RunListItem {
  id: string;
  workflow?: string;
  request?: string;
  status: RunStatus;
  startedAt?: string;
  updatedAt: string;
  phasesDone: number;
  phasesTotal?: number;
  /** Running phase, or the phase a failed/blocked run stopped on; unset when done. */
  currentPhase?: string;
  durationMs?: number;
  costUsd?: number;
  /** A step wrote decision-request.json and nobody has answered yet. */
  awaitingDecision?: boolean;
}

export interface RunDetail extends RunListItem {
  description?: string;
  steps?: string[];
  phases: PhaseView[];
  files: FileView[];
  /** The human decision a step asked for, with the answer once given. */
  decision?: DecisionView;
}

type TraceEvent = Record<string, any> & { ts: string; event: string };

/**
 * A run's trace, from the file cache while unchanged (the run list reads
 * every trace on each live update; finished runs never change again). The
 * events are shared with the cache: read them, never change them.
 */
async function readTrace(runDir: string): Promise<readonly TraceEvent[]> {
  return readParsed(path.join(runDir, "trace.jsonl"), parseTrace).catch(() => []);
}

function parseTrace(raw: string): TraceEvent[] {
  const events: TraceEvent[] = [];
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    try {
      events.push(JSON.parse(line));
    } catch {
      /* partially written last line of a live run */
    }
  }
  return events;
}

function analyse(events: readonly TraceEvent[], fallbackTs?: string) {
  const runStart = events.find((e) => e.event === "run_start");
  const summary = events.find((e) => e.event === "run_summary");

  // Steps declared at run_start: string[] (older traces) or {name, kind, agent, model}[].
  const rawSteps: any[] | undefined = runStart?.steps;
  const declared = new Map<string, { kind: "agent" | "script"; agent?: string; model?: string }>();
  for (const s of rawSteps ?? []) {
    if (typeof s === "string") declared.set(s, { kind: "script" });
    else declared.set(s.name, { kind: s.kind, agent: s.agent, model: s.model });
  }

  const phases: PhaseView[] = [];
  const byName = new Map<string, PhaseView>();
  for (const e of events) {
    if (e.event === "phase_skipped") {
      // `if:` not met — the runner went on to the next step. In trace order,
      // so the phase list keeps the pipeline order.
      const p: PhaseView = {
        phase: e.phase,
        kind: declared.get(e.phase)?.kind ?? "script",
        agent: declared.get(e.phase)?.agent,
        model: declared.get(e.phase)?.model,
        status: "skipped",
        attempts: 0,
        startedAt: e.ts,
        endedAt: e.ts,
        summary: Array.isArray(e.unmet) && e.unmet.length ? `if: ${e.unmet.join("; ")}` : "if: not met",
        gates: [],
      };
      phases.push(p);
      byName.set(e.phase, p);
      continue;
    }
    if (e.event === "phase_start") {
      const p: PhaseView = {
        phase: e.phase,
        kind: e.kind === "script" ? "script" : "agent",
        agent: e.agent,
        model: e.model,
        harness: e.harness,
        protocol: e.protocol === "acp" ? "acp" : undefined,
        status: "running",
        attempts: 0,
        startedAt: e.ts,
        gates: [],
      };
      phases.push(p);
      byName.set(e.phase, p);
      continue;
    }
    const p = byName.get(e.phase);
    if (!p) continue;
    switch (e.event) {
      case "tool_use":
        p.lastActivity = `${e.tool} ${e.target ? shortenPath(e.target) : ""}`.trim();
        break;
      case "agent_result":
        p.attempts = (e.attempt ?? 0) + 1;
        break;
      case "script_result":
        p.attempts += 1;
        p.stdout = e.stdout || undefined;
        p.stderr = e.stderr || undefined;
        break;
      case "envelope":
        p.summary = e.envelope?.summary;
        break;
      case "gate_result":
        p.gates.push({ gate: e.gate, passed: e.passed, failure: e.failure ?? null });
        break;
      case "phase_end":
        p.status = e.status === "ok" ? "ok" : e.status === "blocked" ? "blocked" : "failed";
        p.endedAt = e.ts;
        if (e.stats) {
          p.durationMs = e.stats.durationMs;
          p.costUsd = e.stats.costUsd;
          p.tokensIn =
            (e.stats.inputTokens ?? 0) +
            (e.stats.cacheReadTokens ?? 0) +
            (e.stats.cacheCreationTokens ?? 0);
          p.tokensOut = e.stats.outputTokens ?? 0;
          p.attempts = e.stats.attempts ?? p.attempts;
        }
        break;
    }
  }

  // Only keep the last attempt's gate results per gate name.
  for (const p of phases) {
    const last = new Map<string, GateView>();
    for (const g of p.gates) last.set(g.gate, g);
    p.gates = [...last.values()];
  }

  // Steps declared at run_start that have neither started nor been skipped are pending.
  const steps: string[] | undefined = rawSteps?.map((s) => (typeof s === "string" ? s : s.name));
  if (rawSteps) {
    for (const s of rawSteps) {
      const name = typeof s === "string" ? s : s.name;
      if (!byName.has(name)) {
        phases.push({
          phase: name,
          kind: typeof s === "string" ? "script" : s.kind,
          agent: typeof s === "string" ? undefined : s.agent,
          model: typeof s === "string" ? undefined : s.model,
          status: "pending",
          attempts: 0,
          gates: [],
        });
      }
    }
  }

  const failed = phases.some((p) => p.status === "failed" || p.status === "blocked");
  const lastTs = events.length ? events[events.length - 1].ts : undefined;
  // A run folder without a trace (the launcher died before the framework
  // wrote anything — missing env var, npx failure) has no event to age; the
  // newest file in the folder stands in, so it cannot stay "running" forever.
  const activityTs = lastTs ?? fallbackTs;
  let status: RunStatus;
  if (summary) status = failed ? "failed" : "ok";
  else if (failed) status = "failed";
  else if (activityTs && Date.now() - Date.parse(activityTs) > STALE_MS)
    status = events.length ? "aborted" : "failed";
  else status = "running";

  return { runStart, summary, phases, steps, status, lastTs };
}

/**
 * Sandboxed runs write runner.json (exit code recorded when the container
 * ends) and UI-triggered runs write trigger.json (exit code of the launcher,
 * see runner.ts). If the trace looks "running" but the process already
 * exited — e.g. it crashed before any phase_end, or never wrote a trace —
 * trust the exit code instead of waiting for the 15-minute stale timeout.
 */
async function applyRunnerVerdict(
  runDir: string,
  a: ReturnType<typeof analyse>
): Promise<ReturnType<typeof analyse>> {
  if (a.status !== "running") return a;
  for (const name of ["runner.json", "trigger.json"]) {
    try {
      const meta = JSON.parse(await fs.readFile(path.join(runDir, name), "utf8"));
      if (meta.exitCode == null) continue;
      a.status = meta.exitCode === 0 ? "ok" : "failed";
      if (meta.exitCode !== 0) {
        for (const p of a.phases) if (p.status === "running") p.status = "failed";
      }
      return a;
    } catch {
      /* file absent (local CLI run) or unreadable — try the next one */
    }
  }
  return a;
}

/** Newest mtime among the run folder's files — the age of a run that never wrote a trace. */
async function newestFileTs(runDir: string): Promise<string | undefined> {
  const names = await fs.readdir(runDir).catch(() => []);
  let newest = 0;
  for (const name of names) {
    const st = await fs.stat(path.join(runDir, name)).catch(() => null);
    if (st && st.mtimeMs > newest) newest = st.mtimeMs;
  }
  return newest ? new Date(newest).toISOString() : undefined;
}

/**
 * The workflow slug baked into the run id ("2026-08-25-1432-07-<slug>", see
 * newRunId) — the only name a run has when the trace was never written.
 */
function workflowFromId(id: string): string | undefined {
  const m = /^\d{4}-\d{2}-\d{2}-\d{4}-\d{2}-(.+)$/.exec(id);
  return m?.[1];
}

function shortenPath(p: string): string {
  const parts = p.split("/");
  return parts.length > 2 ? parts.slice(-2).join("/") : p;
}

export async function listRuns(): Promise<RunListItem[]> {
  // New runs live under <output>/runs/; legacy run-* folders sit at the root.
  const current = (await fs.readdir(path.join(getOutputDir(), "runs")).catch(() => []))
    .filter((e) => RUN_ID_RE.test(e) && !e.startsWith("run-"));
  const legacy = (await fs.readdir(getOutputDir()).catch(() => []))
    .filter((e) => e.startsWith("run-") && RUN_ID_RE.test(e));
  const entries = [...current, ...legacy];
  const items = await Promise.all(
    entries.map(async (id): Promise<RunListItem | null> => {
      const runDir = safeRunDir(id);
      const st = await fs.stat(runDir).catch(() => null);
      if (!st?.isDirectory()) return null;
      const events = await readTrace(runDir);
      const { runStart, summary, phases, steps, status, lastTs } = await applyRunnerVerdict(
        runDir,
        analyse(events, events.length ? undefined : await newestFileTs(runDir))
      );
      const done = phases.filter((p) => p.status === "ok" || p.status === "skipped").length;
      // The phase the run is at: the one running, or the one it stopped on
      // (failed / blocked). Unset once every phase passed. The workflow board
      // groups its cards by this, so a failed run sits in the step column
      // where it broke instead of vanishing.
      const current = phases.find(
        (p) => p.status === "running" || p.status === "failed" || p.status === "blocked"
      )?.phase;
      return {
        id,
        workflow: runStart?.workflow ?? workflowFromId(id),
        request: runStart?.request,
        status,
        startedAt: events[0]?.ts,
        updatedAt: lastTs ?? st.mtime.toISOString(),
        phasesDone: done,
        phasesTotal: steps?.length ?? (summary ? phases.length : undefined),
        currentPhase: current,
        durationMs: summary?.total?.durationMs,
        costUsd: summary?.total?.costUsd,
        ...((await awaitingDecision(runDir)) ? { awaitingDecision: true } : {}),
      };
    })
  );
  // Newest first; strip the legacy "run-" prefix so both id styles compare by stamp.
  const stampOf = (r: RunListItem) => r.id.replace(/^run-/, "");
  return (items.filter(Boolean) as RunListItem[]).sort((a, b) =>
    stampOf(b).localeCompare(stampOf(a))
  );
}

/** "2026-08-25-1432-07-hello" (runs/ subdir) or legacy "run-…" (output root). */
export const RUN_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export function safeRunDir(id: string): string {
  if (!RUN_ID_RE.test(id)) throw new Error("invalid run id");
  return id.startsWith("run-")
    ? path.join(getOutputDir(), id)
    : path.join(getOutputDir(), "runs", id);
}

export async function getRun(id: string): Promise<RunDetail | null> {
  const runDir = safeRunDir(id);
  const st = await fs.stat(runDir).catch(() => null);
  if (!st?.isDirectory()) return null;

  const events = await readTrace(runDir);
  const { runStart, summary, phases, steps, status, lastTs } = await applyRunnerVerdict(
    runDir,
    analyse(events, events.length ? undefined : await newestFileTs(runDir))
  );

  const names = await fs.readdir(runDir);
  const files: FileView[] = [];
  for (const name of names) {
    const fst = await fs.stat(path.join(runDir, name)).catch(() => null);
    if (fst?.isFile()) files.push({ name, size: fst.size, mtime: fst.mtime.toISOString() });
  }
  files.sort((a, b) => a.name.localeCompare(b.name));
  const decision = await readDecision(runDir);

  return {
    id,
    workflow: runStart?.workflow ?? workflowFromId(id),
    description: runStart?.description,
    request: runStart?.request,
    status,
    startedAt: events[0]?.ts,
    updatedAt: lastTs ?? st.mtime.toISOString(),
    phasesDone: phases.filter((p) => p.status === "ok" || p.status === "skipped").length,
    phasesTotal: steps?.length ?? (summary ? phases.length : undefined),
    currentPhase: phases.find((p) => p.status === "running")?.phase,
    durationMs: summary?.total?.durationMs,
    costUsd: summary?.total?.costUsd,
    steps,
    phases,
    files,
    ...(decision ? { awaitingDecision: !decision.answer, decision } : {}),
  };
}

export async function readRunFile(
  id: string,
  name: string
): Promise<{ absPath: string; size: number } | null> {
  const runDir = safeRunDir(id);
  const absPath = path.resolve(runDir, name);
  if (absPath !== path.join(runDir, path.basename(name))) throw new Error("invalid file name");
  // The step that wrote it may have run in a sandbox: a link it left there must not lead to this machine's files.
  if (!(await reallyInside(getOutputDir(), absPath))) return null;
  const st = await fs.stat(absPath).catch(() => null);
  if (!st?.isFile()) return null;
  return { absPath, size: st.size };
}

/**
 * Move a run folder to the trash. A run that still looks live is refused: its process
 * would keep writing into a folder that no longer exists — stop it first.
 */
export async function deleteRun(id: string): Promise<"deleted" | "running" | "missing"> {
  const run = await getRun(id);
  if (!run) return "missing";
  if (run.status === "running") return "running";
  await moveToTrash("runs", id, safeRunDir(id));
  return "deleted";
}
