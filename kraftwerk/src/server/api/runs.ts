import { promises as fs } from "node:fs";
import * as z from "zod";
import { getOutputDir } from "../../core/context.js";
import { decide } from "../../core/decisions.js";
import { adoptRoutine, adoptUnassigned, allRoutines, deleteRoutine, listRoutines, runRoutineNow, saveRoutine, WORKSPACE_ROUTINES, type SaveRoutineInput } from "../../core/routines.js";
import { dockerStatus, stopRun, triggerRun } from "../../core/runner.js";
import { deleteRun, getRun, listRuns, readRunFile, safeRunDir } from "../../core/runs.js";
import { saveWorkflow, StaleWorkflowError } from "../../core/workflow-edit.js";
import { deleteWorkflow, getWorkflow, listWorkflows, readWorkflowFile } from "../../core/workflows.js";
import { storedMime } from "./mime.js";
import { ApiError, fail, route } from "./router.js";
import { withoutRuns } from "../private.js";

/** CSP for raw run files: same shape as the vibeable preview — scripts allowed, origin opaque. */
const RUN_FILE_CSP = "sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads";

/** Text preview payloads are capped; the tail matters most for logs. */
const MAX_TEXT = 400_000;

/** A run file's text, tail-capped: what the run page shows for logs and reports. */
async function fileText(name: string, absPath: string, size: number) {
  let content = await fs.readFile(absPath, "utf8");
  const truncated = content.length > MAX_TEXT;
  if (truncated) content = content.slice(-MAX_TEXT);
  return { name, size, truncated, content };
}

/** A run id that does not name a run folder is refused as a 400. */
const validRun = <T>(p: Promise<T>, message = "invalid run id"): Promise<T> =>
  p.catch((err) => {
    throw err instanceof ApiError ? err : new ApiError(400, message);
  });

/** A run's start options; sandboxed unless asked otherwise. */
const RunInput = z.object({ request: z.string().default(""), sandbox: z.boolean().default(true), ssh: z.boolean().default(false) });

/** A person's answer; decide() checks it against the offered options and the note rule. */
const DecisionInput = z.object({ decision: z.string().optional(), note: z.string().optional() });

/**
 * A workspace routine: the fields of an agent's (see agents.ts), plus where it runs and who gets the prompt.
 * project / agent absent keep what is stored; null or "" clears (globally / the project's assistant, or Ralv).
 */
const WorkspaceRoutine = z.object({
  id: z.string().optional(),
  name: z.string().optional(),
  schedule: z.string().optional(),
  prompt: z.string().optional(),
  enabled: z.boolean().optional(),
  runsOn: z.string().nullable().optional(),
  private: z.boolean().optional(),
  project: z.string().nullable().optional(),
  agent: z.string().nullable().optional(),
});

const Check = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("file"), file: z.string() }),
  z.object({ kind: z.literal("slots"), file: z.string() }),
  z.object({ kind: z.literal("contains"), file: z.string(), text: z.string(), label: z.string().optional() }),
  z.object({ kind: z.literal("script"), text: z.string(), sourceRef: z.string().optional(), label: z.string().optional() }),
  z.object({ kind: z.literal("other"), raw: z.unknown() }),
]);

/** A whole workflow as its designer sends it (core/workflow-edit.ts writes what differs). */
const WorkflowBody = z.object({
  version: z.string(),
  description: z.string(),
  workspace: z.string().optional(),
  agents: z.array(
    z.object({
      id: z.string().regex(/^[A-Za-z0-9_-]+$/),
      name: z.string().optional(),
      model: z.string(),
      harness: z.string().optional(),
      effort: z.string().optional(),
      tools: z.array(z.string()),
      persona: z.string(),
    }),
  ),
  steps: z.array(
    z.object({
      from: z.number().int().nonnegative().optional(),
      name: z.string(),
      description: z.string().optional(),
      kind: z.enum(["agent", "script"]),
      agent: z.string().optional(),
      text: z.string(),
      checks: z.array(Check),
      when: z.array(Check),
    }),
  ),
});

/** Workflows, their runs, and the routines that start them. */
export const runRoutes = [
  route({ name: "workflows.list", method: "GET", path: "/api/workflows", summary: "every workflow, with validation errors" }, async () => listWorkflows()),
  route({ name: "workflows.get", method: "GET", path: "/api/workflows/:slug", summary: "one workflow: agents, steps, gates" }, async (c) =>
    (await getWorkflow(c.params.slug)) ?? fail(404, "not found"),
  ),
  route(
    { name: "workflows.save", method: "PUT", path: "/api/workflows/:slug", summary: "save it from the designer: the whole workflow {version, description, workspace?, agents, steps}; 409 when it changed since `version`, 400 when the runner would refuse it", errors: 400, body: WorkflowBody },
    async (c) => {
      try {
        return (await saveWorkflow(c.params.slug, await c.body())) ?? fail(404, "not found");
      } catch (err) {
        if (err instanceof StaleWorkflowError) fail(409, err.message);
        throw err;
      }
    },
  ),
  route({ name: "workflows.file", method: "GET", path: "/api/workflows/:slug/file", summary: "the text of one file of its folder ?name=, capped" }, async (c) => {
    const text = (await readWorkflowFile(c.params.slug, c.query.get("name") ?? "")) ?? fail(404, "not found");
    return { content: text.slice(0, MAX_TEXT), truncated: text.length > MAX_TEXT };
  }),
  route({ name: "workflows.delete", method: "DELETE", path: "/api/workflows/:slug", summary: "move it to the trash; refused while a run is running" }, async (c) => {
    const outcome = await deleteWorkflow(c.params.slug);
    if (outcome === "missing") fail(404, "not found");
    if (outcome === "running") fail(409, "a run of this workflow is still running — stop it first");
    return { ok: true };
  }),
  route({ name: "workflows.runner", method: "GET", path: "/api/workflows/:slug/run", summary: "whether runs can start here (docker state)" }, async () => dockerStatus()),
  route({ name: "workflows.run", method: "POST", path: "/api/workflows/:slug/run", summary: "start a run {request?, sandbox?, ssh?}", body: RunInput }, async (c) => {
    const wf = await getWorkflow(c.params.slug);
    if (!wf || wf.error || !wf.name) fail(404, "workflow not found or broken");
    const body = await c.body();
    const request = body.request.trim();
    if (!request && wf.usesRequest) fail(400, "this workflow needs a request");
    try {
      return { runId: (await triggerRun({ workflowName: wf.name, request, sandbox: body.sandbox, ssh: body.ssh })).runId };
    } catch (err) {
      throw new ApiError(503, (err as Error).message);
    }
  }),

  route({ name: "routines.list", method: "GET", path: "/api/routines", summary: "every routine — the agents' and the workspace's (owner \"_\") — with run state and the workflows each one names; a remote caller's rows do not name a private routine's run" }, async (c) => ({
    routines: withoutRuns(c.trust, await allRoutines((await listWorkflows()).workflows)),
  })),
  route(
    {
      name: "routines.save",
      method: "POST",
      path: "/api/routines",
      summary: "create or update a workspace routine (agents/routines.yml): one defined on its own, with the project it runs in (none: globally) and the agent it messages (none: the project's assistant, or Ralv)",
      errors: 400,
      body: WorkspaceRoutine,
    },
    async (c) => saveRoutine(WORKSPACE_ROUTINES, (await c.body()) as SaveRoutineInput),
  ),
  route({ name: "routines.delete", method: "DELETE", path: "/api/routines/:id", summary: "delete a workspace routine", errors: 400 }, async (c) => {
    await deleteRoutine(WORKSPACE_ROUTINES, c.params.id);
    return { ok: true as const };
  }),
  route({ name: "routines.run", method: "POST", path: "/api/routines/:id/run", summary: "run a workspace routine now", errors: 400 }, async (c) => {
    if (!(await listRoutines(WORKSPACE_ROUTINES)).some((r) => r.id === c.params.id)) fail(404, "routine not found");
    return runRoutineNow(WORKSPACE_ROUTINES, c.params.id);
  }),
  route(
    {
      name: "routines.adoptOne",
      method: "POST",
      path: "/api/routines/:id/adopt",
      summary: "run this workspace routine here: runs_on = this machine's identity, routines.yml committed",
      errors: 400,
    },
    async (c) => {
      if (!(await listRoutines(WORKSPACE_ROUTINES)).some((r) => r.id === c.params.id)) fail(404, "routine not found");
      return adoptRoutine(WORKSPACE_ROUTINES, c.params.id);
    },
  ),
  route(
    {
      name: "routines.adopt",
      method: "POST",
      path: "/api/routines/adopt",
      summary: "run these here: every enabled routine without runs_on (and, with {retired: true}, those naming a retired identity) gets this machine; routines.yml committed",
      errors: 400,
      body: z.object({ retired: z.boolean().default(false) }),
    },
    async (c) => adoptUnassigned({ retired: (await c.body()).retired }),
  ),

  route({ name: "runs.list", method: "GET", path: "/api/runs", summary: "every run in the output dir" }, async () => ({ outputDir: getOutputDir(), runs: await listRuns() })),
  route({ name: "runs.get", method: "GET", path: "/api/runs/:id", summary: "one run: phases, gates, files" }, async (c) =>
    (await validRun(getRun(c.params.id))) ?? fail(404, "not found"),
  ),
  route({ name: "runs.fileText", method: "GET", path: "/api/runs/:id/text", summary: "one run file's text ?name=, tail-capped" }, async (c) => {
    const name = c.query.get("name") ?? "";
    const file = await validRun(readRunFile(c.params.id, name), "invalid request");
    if (!file) fail(404, "not found");
    return fileText(name, file.absPath, file.size);
  }),
  // ?raw=1 serves the file itself (sandboxed); without it, the same JSON as runs.fileText (older clients).
  route({ name: "runs.file", method: "GET", path: "/api/runs/:id/file", summary: "one run file ?name=[&raw=1]", raw: true }, async ({ res, params, query }) => {
    const name = query.get("name") ?? "";
    const file = await validRun(readRunFile(params.id, name), "invalid request");
    if (!file) fail(404, "not found");
    if (query.get("raw") === "1") {
      const ext = name.slice(name.lastIndexOf(".")).toLowerCase();
      // Agent-written files must not run as the inspector's origin: the
      // sandbox keeps scripts working (interactive reports) but makes the
      // origin opaque, so no fetch() into /api and no cookies. PDFs are
      // exempt — Chrome's viewer refuses sandboxed documents, and PDF
      // scripting has no DOM or origin access.
      res.writeHead(200, {
        "content-type": storedMime(ext) ?? "text/plain; charset=utf-8",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        ...(ext === ".pdf" ? {} : { "content-security-policy": RUN_FILE_CSP }),
      });
      return void res.end(await fs.readFile(file.absPath));
    }
    res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    res.end(JSON.stringify(await fileText(name, file.absPath, file.size)));
  }),
  // A person answers the step that wrote decision-request.json; the answer is written once.
  route({ name: "runs.decide", method: "POST", path: "/api/runs/:id/decision", summary: "answer a decision request {decision, note?}", body: DecisionInput }, async (c) => {
    const runDir = await validRun(Promise.resolve().then(() => safeRunDir(c.params.id)), "invalid request");
    const r = await decide(runDir, await c.body());
    return r.ok ? r.answer : fail(r.status, r.error);
  }),
  route({ name: "runs.stop", method: "POST", path: "/api/runs/:id/stop", summary: "stop a running run" }, async (c) =>
    (await stopRun(c.params.id)) ? { stopped: true } : fail(404, "nothing to stop: no launcher of this inspector and no sandbox container for this run"),
  ),
  route({ name: "runs.delete", method: "DELETE", path: "/api/runs/:id", summary: "delete a run; refused while it is live" }, async (c) => {
    const outcome = await validRun(deleteRun(c.params.id));
    if (outcome === "missing") fail(404, "not found");
    if (outcome === "running") fail(409, "run is still running — stop it first");
    return { deleted: true };
  }),
];
