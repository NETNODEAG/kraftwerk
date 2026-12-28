import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, openSync, closeSync } from "node:fs";
import path from "node:path";
import { workspaceRoot } from "./context.js";
import { perWorkspace, workspaceOpen } from "./workspace.js";
import { RUN_ID_RE, getRun, safeRunDir } from "./runs.js";
import { pushNotification } from "./notifications.js";
import { newRunId } from "../workflow.js";
import { cloudKeysReady } from "./cloud-keys.js";
import { workspaceEnv } from "./env.js";
import { replaceFileSync } from "./replace-file.js";

/**
 * Workflow trigger for the web UI. The inspector stays decoupled from the
 * framework runtime: it shells out to `npx kraftwerk run` in the consumer
 * project, detached, with a pre-chosen --run-id so the browser can jump to
 * /runs/<id> immediately and watch the (already polling) live timeline.
 *
 * Sandbox mode adds --sandbox: one Docker container per run, workflow
 * mounted read-only, run dir bind-mounted back into output/ (see
 * kraftwerk/src/runner/docker.ts).
 */

/** Whether `docker <args>` exits 0 within `timeout` ms. Never blocks: a server asks this while it serves every workspace and streams every chat. */
const dockerOk = (args: string[], timeout = 8000): Promise<boolean> =>
  new Promise((resolve) => {
    const child = spawn("docker", args, { stdio: "ignore", timeout, env: workspaceEnv() });
    child.on("error", () => resolve(false));
    child.on("close", (code) => resolve(code === 0));
  });

export async function dockerStatus(): Promise<{ available: boolean; image: boolean }> {
  if (!(await dockerOk(["version", "--format", "ok"]))) return { available: false, image: false };
  return { available: true, image: await dockerOk(["image", "inspect", "kraftwerk-runner"]) };
}

/** Launchers this inspector started and that have not exited yet, by run id. */
const launchers = perWorkspace(() => new Map<string, ChildProcess>());

/**
 * What `npx` is handed to start a run. After "--" everything is the workflow and its request, whatever it
 * starts with: a request of "--from=github:…" used to be read as the option and ran that repository's
 * workflow instead of the workspace's.
 */
export function runArgs(runId: string, opts: { workflowName: string; request: string; sandbox: boolean; ssh: boolean }): string[] {
  const args = ["kraftwerk", "run", "--yes", "--run-id", runId];
  if (opts.sandbox) args.push("--sandbox");
  if (opts.ssh) args.push("--ssh");
  args.push("--", opts.workflowName, opts.request);
  return args;
}

export async function triggerRun(opts: {
  workflowName: string;
  request: string;
  sandbox: boolean;
  ssh: boolean;
}): Promise<{ runId: string }> {
  if (opts.sandbox) {
    const docker = await dockerStatus();
    if (!docker.available) throw new Error("Docker daemon not reachable — start Docker first.");
    if (!docker.image) throw new Error('Image "kraftwerk-runner" missing — run `kraftwerk runner build`.');
  }

  await cloudKeysReady();
  const runId = newRunId(opts.workflowName);
  // Matches the CLI's --run-id resolution: <output dir>/runs/<id>.
  const runDir = safeRunDir(runId);
  mkdirSync(runDir, { recursive: true });
  const log = openSync(path.join(runDir, "trigger.log"), "a");

  const child = spawn("npx", runArgs(runId, opts), {
    cwd: workspaceRoot(),
    detached: true,
    stdio: ["ignore", log, log],
    // Started by a person in the UI: no chat's run, also when the inspector itself was started from a chat's shell.
    env: { ...workspaceEnv(), KRAFTWERK_CHAT: undefined, FORCE_COLOR: "0" },
  });
  child.unref();
  closeSync(log);
  launchers().set(runId, child);
  // Detached, but as long as the inspector lives it still hears the exit:
  // that is when the run's outcome goes to the bell (read from the trace,
  // the exit code alone does not say whether a gate blocked). The exit
  // code also lands in trigger.json, so a launcher that died before the
  // framework wrote a trace (missing env var, npx failure) shows as failed
  // instead of running until the stale timeout.
  const ended = (code: number | null, signal: NodeJS.Signals | null): void => {
    try {
      replaceFileSync(
        path.join(runDir, "trigger.json"),
        JSON.stringify({ exitCode: code ?? 1, signal, finishedAt: new Date().toISOString() }, null, 2) + "\n"
      );
    } catch {
      /* run dir removed meanwhile */
    }
    // A run outlives its workspace closing (it is detached): the file above is all it leaves then.
    if (!workspaceOpen()) return;
    launchers().delete(runId);
    void getRun(runId)
      .then((run) => {
        const ok = run?.status === "ok";
        const lastSummary = run?.phases.filter((p) => p.summary).at(-1)?.summary;
        return pushNotification({
          kind: ok ? "run_done" : "run_failed",
          title: `${opts.workflowName} run ${ok ? "finished" : (run?.status ?? "failed")}`,
          body: lastSummary ?? opts.request,
          href: `/runs/${runId}`,
          ...(ok ? {} : { diagnose: { kind: "run" as const, runId } }),
        });
      })
      .catch(() => {});
  };
  child.on("exit", ended);
  // Never started (no npx on the PATH): no exit will come, and the run says it failed.
  child.on("error", (err) => {
    console.error(`[runner] ${runId}: ${err.message}`);
    if (child.pid === undefined) ended(127, null);
  });
  return { runId };
}

export async function stopRun(runId: string): Promise<boolean> {
  if (!RUN_ID_RE.test(runId)) return false;
  // A local run this inspector launched: the launcher is detached into its
  // own process group, so the negative pid ends npx and the framework under it.
  const child = launchers().get(runId);
  if (child?.pid && child.exitCode == null) {
    try {
      process.kill(-child.pid, "SIGTERM");
      return true;
    } catch {
      /* group already gone — fall through to docker */
    }
  }
  // Sandboxed runs run in container kw-<runId>; docker stop ends them.
  return dockerOk(["stop", `kw-${runId}`], 30_000);
}
