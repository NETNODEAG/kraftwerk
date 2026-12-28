import { mkdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { ErrorObject } from "ajv";
import { parse } from "yaml";
import type { AgentDefinition } from "./agent.js";
import type { AgentProtocol, McpServerConfig } from "./harness.js";
import { disposeAcpSessions } from "./harnesses/registry.js";
import { envelopeContract } from "./envelope.js";
import { checkScript, containsText, fileNonEmpty, slotsFilled, type Gate } from "./gates.js";
import { Run } from "./run.js";
import { summaryTable } from "./stats.js";
import { newRunId, type RunResult, type WorkflowDefinition } from "./workflow.js";

/**
 * YAML-configured workflows (v1: a linear sequence of gated agent steps).
 * Vocabulary borrows from GitHub Actions: `steps`, `runs-on` (the harness),
 * `${{ request }}` / `${{ agent }}` interpolation.
 *
 * Canonical form is a FOLDER:
 *
 *   src/workflows/tagline/
 *     workflow.yml        # agents inline + steps; validated against
 *     prompts/            # schema/workflow.schema.json
 *       analysieren.md    # referenced from a step: `prompt: prompts/analysieren.md`
 *
 * In folder mode, single-line `prompt:`, `persona:`, and `workspace:` values
 * are treated as file references inside the folder; multiline values stay
 * inline. A single `.yml` file (everything inline) is still supported.
 *
 * Steps come in two kinds: agent steps (`agent` + `prompt`) and deterministic
 * script steps (`run`: a bash script, single-line value = file reference).
 *
 * MCP servers live alongside the workflow: a top-level `mcp:` map (stdio
 * command/args/env or remote url), agents opt in via `mcp: [names]` —
 * governance like tools. Relative server files (e.g. mcp/multiply-server.ts)
 * are resolved inside the folder.
 *
 * CLIs work the same way: a top-level `clis:` map (command prefix -> one-line
 * usage hint), agents opt in via `clis: [names]`. The hint is injected into
 * the agent's persona once — step prompts never repeat it.
 *
 * Validation: structural pass against the JSON Schema (ajv) first, then
 * semantic checks (agent references, duplicate step names, variables,
 * referenced files). The engine appends the envelope contract to every step
 * prompt itself. Not in v1 (roadmap): approval loops,
 * AGENTS.md-style context files, skills.
 */

const GATE_HINT =
  "Gates: file_non_empty: <file> | slots_filled: <file> | contains: {file, text, label?} | check: <script> or {run, label?}";
const VARIABLES = ["request", "agent"];

let compiledSchema: ((data: unknown) => boolean) & { errors?: ErrorObject[] | null };

async function schemaValidator() {
  if (!compiledSchema) {
    // Loaded with the first workflow that is validated: most commands never read one.
    const { Ajv } = await import("ajv");
    const schema = JSON.parse(
      await readFile(new URL("../schema/workflow.schema.json", import.meta.url), "utf8")
    );
    // oxlint-disable-next-line kw/shared-load -- two at once compile the same schema of the package twice, nothing is lost
    compiledSchema = new Ajv({ allErrors: true }).compile(schema) as typeof compiledSchema;
  }
  return compiledSchema;
}

const STEP_HINT =
  "Step: agent step {name, agent, prompt, gates?} OR script step {name, run, gates?}";
const MCP_HINT =
  "MCP servers: {command, args?, env?} (stdio) OR {url} (remote streamable HTTP)";
const CLI_HINT =
  "CLIs: <command prefix>: <one-line usage hint> — name e.g. git, ddev, npm run (no special characters)";

function formatAjvErrors(errors: ErrorObject[], file: string): string {
  // oneOf mismatches (gates, steps, mcp) explode into per-branch errors; keep it readable.
  const relevant = errors.filter(
    (e) => e.keyword !== "oneOf" || !/\/gates\/|\/if\/|\/steps\/\d+$|^\/mcp\//.test(e.instancePath)
  );
  const lines = relevant.slice(0, 4).map((e) => {
    const where = e.instancePath || "/";
    if (e.keyword === "additionalProperties") {
      return `${where}: unknown key "${(e.params as any).additionalProperty}"`;
    }
    if (e.keyword === "enum") {
      return `${where}: allowed values are ${(e.params as any).allowedValues?.join(", ")}`;
    }
    return `${where}: ${e.message}`;
  });
  const gateHint = errors.some(
    (e) => e.instancePath.includes("/gates/") || e.instancePath.includes("/if/")
  )
    ? `\n${GATE_HINT}`
    : "";
  const stepHint = errors.some((e) => e.keyword === "oneOf" && /\/steps\/\d+$/.test(e.instancePath))
    ? `\n${STEP_HINT}`
    : "";
  const mcpHint = errors.some((e) => e.instancePath.startsWith("/mcp/")) ? `\n${MCP_HINT}` : "";
  const cliHint = errors.some((e) => e.instancePath.startsWith("/clis")) ? `\n${CLI_HINT}` : "";
  return `${file}: schema validation failed\n${lines.map((l) => `  - ${l}`).join("\n")}${gateHint}${stepHint}${mcpHint}${cliHint}`;
}

type YamlStep =
  | { kind: "agent"; name: string; agent: AgentDefinition; prompt: string; gates: Gate[]; preconditions: Gate[] }
  | { kind: "script"; name: string; script: string; gates: Gate[]; preconditions: Gate[] };

/** A YAML-loaded workflow additionally exposes its roster/steps (for the CLI). */
export interface LoadedWorkflow extends WorkflowDefinition {
  readonly meta: {
    agents: AgentDefinition[];
    steps: string[];
    /** Environment variables the workflow declares under `requires:`. */
    requires: string[];
    /** False when no step reads `${{ request }}` — such a workflow runs without a request. */
    usesRequest: boolean;
  };
  run(opts: Parameters<WorkflowDefinition["run"]>[0]): Promise<RunResult>;
}

/**
 * Does a prompt or script read the request? Prompts through `${{ request }}`;
 * scripts through that or the REQUEST env var — matched as the bare word,
 * because a script may read it from bash (`$REQUEST`), Python
 * (`os.environ.get("REQUEST")`) or anything else. A mention in a comment
 * counts too: better one dialog too many than a run without its input.
 * A workflow whose steps never read it runs without one (`kraftwerk run
 * <name>`, the ▶ in the UI) — the request is an argument, not a ritual.
 */
export const referencesRequest = (text: string, kind: "agent" | "script"): boolean =>
  /\$\{\{\s*request\s*\}\}/.test(text) || (kind === "script" && /\bREQUEST\b/.test(text));

/** Names from `requires:` that are missing/empty in the current environment. */
export const missingEnv = (requires: string[]): string[] =>
  requires.filter((name) => !process.env[name]);

/**
 * `over`: texts that are not on disk yet, by absolute path: they are read
 * instead of the files (a save is checked before it is written).
 *
 * Load a workflow from a folder (`<dir>/workflow.yml` + referenced files)
 * or from a single `.yml`/`.yaml` file (everything inline).
 */
export async function loadWorkflow(givenPath: string, opts: { over?: ReadonlyMap<string, string> } = {}): Promise<LoadedWorkflow> {
  const read = async (file: string): Promise<string> => opts.over?.get(file) ?? readFile(file, "utf8");
  const stats = await stat(givenPath).catch(() => null);
  if (!stats) throw new Error(`${givenPath}: not found`);

  let yamlPath = givenPath;
  let baseDir: string | undefined;
  if (stats.isDirectory()) {
    baseDir = givenPath;
    const candidates = ["workflow.yml", "workflow.yaml"];
    const found = [];
    for (const c of candidates) {
      if (await stat(path.join(givenPath, c)).catch(() => null)) found.push(c);
    }
    if (found.length === 0) {
      throw new Error(`${path.basename(givenPath)}/: contains no workflow.yml`);
    }
    yamlPath = path.join(givenPath, found[0]);
  }
  const file = baseDir
    ? `${path.basename(baseDir)}/${path.basename(yamlPath)}`
    : path.basename(yamlPath);
  const fail = (message: string): never => {
    throw new Error(`${file}: ${message}`);
  };

  let raw: any;
  try {
    raw = parse(await read(yamlPath));
  } catch (err) {
    return fail(`unreadable YAML: ${(err as Error).message}`);
  }

  // 1) Structural validation against the JSON Schema.
  const validate = await schemaValidator();
  if (!validate(raw)) {
    throw new Error(formatAjvErrors(validate.errors ?? [], file));
  }

  // Single-line values in folder mode reference files inside the folder.
  const resolveText = async (value: string, field: string): Promise<string> => {
    const line = value.trim();
    if (!baseDir || line.includes("\n")) return value.trim();
    const candidate = path.resolve(baseDir, line);
    if (!candidate.startsWith(path.resolve(baseDir) + path.sep)) {
      return fail(`${field}: "${line}" is outside the workflow folder`);
    }
    const content = await read(candidate).catch(() => null);
    if (content !== null) return content.trim();
    if (line.includes("/") || /\.(md|txt|sh)$/.test(line)) {
      return fail(`${field}: referenced file "${line}" not found`);
    }
    return value.trim();
  };

  // 2) Semantic checks + resolution.
  const workspace = raw.workspace ? await resolveText(raw.workspace, "workspace") : "";

  // MCP servers stored alongside the workflow. Stdio args that resolve to a
  // file relative to the folder become absolute (the server process is later
  // spawned from the run directory); absolute paths and URLs pass through —
  // that's the external-MCP case.
  const mcpBase = baseDir ?? path.dirname(yamlPath);
  const mcpDefs = new Map<string, McpServerConfig>();
  for (const [name, cfg] of Object.entries<any>(raw.mcp ?? {})) {
    if ("url" in cfg) {
      mcpDefs.set(name, { url: cfg.url });
      continue;
    }
    const resolvedArgs: string[] = [];
    for (const arg of (cfg.args ?? []) as string[]) {
      if (path.isAbsolute(arg)) {
        resolvedArgs.push(arg);
        continue;
      }
      const candidate = path.resolve(mcpBase, arg);
      if (await stat(candidate).catch(() => null)) {
        resolvedArgs.push(candidate);
      } else if (/\.(ts|mts|cts|js|mjs|cjs|py|sh)$/.test(arg)) {
        fail(`mcp.${name}: server file "${arg}" not found`);
      } else {
        resolvedArgs.push(arg); // flags like -y, package names like tsx
      }
    }
    mcpDefs.set(name, {
      command: cfg.command,
      ...(resolvedArgs.length > 0 ? { args: resolvedArgs } : {}),
      ...(cfg.env ? { env: cfg.env } : {}),
    });
  }

  // CLIs available to agents: command prefix -> one-line usage hint (may be
  // empty). Purely declarative; agents opt in below.
  const cliDefs = new Map<string, string>(
    Object.entries<any>(raw.clis ?? {}).map(([name, hint]) => [name, String(hint ?? "")])
  );

  // `protocol: acp` drives a harness over the Agent Client Protocol instead
  // of its CLI — workflow-wide, or per agent. pi has no adapter.
  const protocolDefault: AgentProtocol = raw.protocol ?? "cli";
  const agents = new Map<string, AgentDefinition>();
  for (const [id, a] of Object.entries<any>(raw.agents ?? {})) {
    const protocol: AgentProtocol = a.protocol ?? protocolDefault;
    if (protocol === "acp" && a["runs-on"] === "pi") {
      fail(`agents.${id}: runs-on "pi" has no agent-protocol adapter — use claude or codex, or protocol: cli`);
    }
    const mcp: Record<string, McpServerConfig> = {};
    for (const serverName of (a.mcp ?? []) as string[]) {
      const def = mcpDefs.get(serverName);
      if (!def) {
        fail(
          `agents.${id}.mcp: server "${serverName}" is not defined under mcp` +
            ` (available: ${[...mcpDefs.keys()].join(", ") || "—"})`
        );
      }
      mcp[serverName] = def!;
    }
    if (Object.keys(mcp).length > 0 && a["runs-on"] === "pi") {
      fail(`agents.${id}: runs-on "pi" does not support MCP — use claude or codex`);
    }
    const clis: Record<string, string> = {};
    for (const cliName of (a.clis ?? []) as string[]) {
      if (!cliDefs.has(cliName)) {
        fail(
          `agents.${id}.clis: CLI "${cliName}" is not defined under clis` +
            ` (available: ${[...cliDefs.keys()].join(", ") || "—"})`
        );
      }
      clis[cliName] = cliDefs.get(cliName)!;
    }
    agents.set(id, {
      id,
      name: a.name ?? id,
      model: a.model,
      effort: a.effort,
      tools: a.tools,
      persona: await resolveText(a.persona, `agents.${id}.persona`),
      harness: a["runs-on"],
      ...(protocol === "acp" ? { protocol } : {}),
      ...(Object.keys(clis).length > 0 ? { clis } : {}),
      ...(Object.keys(mcp).length > 0 ? { mcp } : {}),
    });
  }

  const seen = new Set<string>();
  const steps: YamlStep[] = [];
  for (const [i, s] of (raw.steps as any[]).entries()) {
    const at = (message: string): never => fail(`steps[${i}]: ${message}`);
    if (seen.has(s.name)) at(`step name "${s.name}" is a duplicate`);
    seen.add(s.name);
    const gates: Gate[] = [];
    for (const [j, g] of ((s.gates ?? []) as any[]).entries()) {
      gates.push(
        await buildGate(g, resolveText, `steps[${i}].gates[${j}]`, (message) =>
          fail(`steps[${i}].gates[${j}]: ${message}`)
        )
      );
    }
    const preconditions: Gate[] = [];
    for (const [j, g] of ((s.if ?? []) as any[]).entries()) {
      preconditions.push(
        await buildGate(g, resolveText, `steps[${i}].if[${j}]`, (message) =>
          fail(`steps[${i}].if[${j}]: ${message}`)
        )
      );
    }

    if (s.run !== undefined) {
      const script = await resolveText(s.run, `steps[${i}].run`);
      for (const match of script.matchAll(/\$\{\{\s*(\w+)\s*\}\}/g)) {
        if (match[1] !== "request") {
          at(`unknown variable \${{ ${match[1]} }} — run steps only support \${{ request }} (plus env: REQUEST, RUN_DIR, PHASE, WORKFLOW_DIR)`);
        }
      }
      steps.push({ kind: "script", name: s.name, script, gates, preconditions });
      continue;
    }

    const agent = agents.get(s.agent);
    if (!agent) {
      at(`agent "${s.agent}" is not defined under agents (available: ${[...agents.keys()].join(", ")})`);
    }
    const prompt = await resolveText(s.prompt, `steps[${i}].prompt`);
    for (const match of prompt.matchAll(/\$\{\{\s*(\w+)\s*\}\}/g)) {
      if (!VARIABLES.includes(match[1])) {
        at(`unknown variable \${{ ${match[1]} }} — available: ${VARIABLES.join(", ")}`);
      }
    }
    steps.push({ kind: "agent", name: s.name, agent: agent!, prompt, gates, preconditions });
  }

  const requires: string[] = raw.requires ?? [];

  return {
    name: raw.name,
    description: raw.description,
    meta: {
      agents: [...agents.values()],
      steps: steps.map((s) => s.name),
      requires,
      usesRequest: steps.some((s) => referencesRequest(s.kind === "script" ? s.script : s.prompt, s.kind)),
    },

    async run({ request, verbose }) {
      const missing = missingEnv(requires);
      if (missing.length > 0) {
        throw new Error(
          `Workflow "${raw.name}" needs environment variables that are missing: ${missing.join(", ")}` +
            ` (declared under requires: in ${file})`
        );
      }
      // KRAFTWERK_RUN_DIR lets an outer runner (sandbox, web trigger) pick
      // the run directory upfront so it can mount/watch it by name.
      const runDir = process.env.KRAFTWERK_RUN_DIR
        ? path.resolve(process.env.KRAFTWERK_RUN_DIR)
        : path.resolve("output", "runs", newRunId(raw.name));
      await mkdir(runDir, { recursive: true });

      const run = new Run({
        runDir,
        verbose,
        workspaceContext: [
          `Working directory (read and create all files here): ${runDir}`,
          `Temporary files (scratch, downloads, intermediate output, one-off scripts) go to ${runDir}/temp — TMPDIR and KRAFTWERK_TEMP point there; nothing in it counts as a result of the run.`,
          workspace,
        ]
          .filter(Boolean)
          .join("\n\n"),
      });

      await run.trace("run_start", {
        workflow: raw.name,
        description: raw.description,
        request,
        // The chat whose agent started the run (core/chat/backend.ts): the server links the run to it (core/chat/runs.ts).
        ...(process.env.KRAFTWERK_CHAT ? { chat: process.env.KRAFTWERK_CHAT } : {}),
        steps: steps.map((s) =>
          s.kind === "script"
            ? { name: s.name, kind: "script" }
            : { name: s.name, kind: "agent", agent: s.agent.id, model: s.agent.model }
        ),
      });

      try {
      for (const step of steps) {
        // `if:` preconditions — deterministic checks on run-dir files. Any
        // unmet precondition SKIPS the step (the run continues); this is how
        // a workflow avoids spawning an agent when there is nothing to do.
        if (step.preconditions.length > 0) {
          const unmet: string[] = [];
          for (const pre of step.preconditions) {
            const failure = await pre.check(runDir);
            if (failure) unmet.push(`${pre.name}: ${failure}`);
          }
          if (unmet.length > 0) {
            console.log(`\n▸ Phase "${step.name}" — skipped (if: not met)`);
            for (const reason of unmet) console.log(`  ↷ ${reason}`);
            await run.trace("phase_skipped", { phase: step.name, unmet });
            continue;
          }
        }
        if (step.kind === "script") {
          await run.scriptPhase({
            name: step.name,
            script: step.script.replace(/\$\{\{\s*request\s*\}\}/g, request),
            gates: step.gates,
            env: {
              REQUEST: request,
              ...(baseDir ? { WORKFLOW_DIR: path.resolve(baseDir) } : {}),
            },
          });
          continue;
        }
        const prompt = step.prompt
          .replace(/\$\{\{\s*request\s*\}\}/g, request)
          .replace(/\$\{\{\s*agent\s*\}\}/g, step.agent.id);
        await run.agentPhase({
          name: step.name,
          agent: step.agent,
          prompt: `${prompt}\n\n${envelopeContract(step.name)}`,
          gates: step.gates,
        });
      }

      await run.printSummary();
      } finally {
        await disposeAcpSessions(runDir);
      }
      console.log(`\nArtifacts: ${runDir}`);
      return { runDir, phases: run.stats, total: summaryTable(run.stats).total };
    },
  };
}

/** One YAML gate entry (single-key mapping, schema-checked) -> a Gate. */
async function buildGate(
  g: any,
  resolveText: (value: string, field: string) => Promise<string>,
  field: string,
  at: (message: string) => never
): Promise<Gate> {
  const [gateName, value] = Object.entries(g)[0] as [string, any];
  switch (gateName) {
    case "file_non_empty":
      return fileNonEmpty(value);
    case "slots_filled":
      return slotsFilled(value);
    case "contains":
      return containsText(value.file, value.text, value.label ?? value.text);
    case "check": {
      // String form: `check: scripts/x.sh`; object form: `check: {run, label?}`.
      const ref = typeof value === "string" ? value : value.run;
      const label = typeof value === "string" ? ref : (value.label ?? value.run);
      return checkScript(await resolveText(ref, field), label);
    }
    default:
      return at(`unknown gate "${gateName}" — ${GATE_HINT}`);
  }
}
