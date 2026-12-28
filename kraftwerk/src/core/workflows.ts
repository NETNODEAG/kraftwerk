import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { resolveWorkspace } from "../config.js";
import { loadWorkflow, referencesRequest } from "../yaml.js";
import { workspaceRoot } from "./context.js";
import { needRecord, readRecord, readTextInside, resolveInside } from "./inside.js";
import { listRuns } from "./runs.js";
import { moveToTrash } from "./trash.js";

/**
 * Workflow discovery + parsing for the inspector. Uses the same root
 * resolution as the CLI (kraftwerk.yml `workflows:` key, else src/workflows/
 * or workflows/) but parses the YAML raw, so even a workflow the framework
 * would reject still renders — with its error.
 */

async function workflowsRoot(): Promise<string | undefined> {
  const project = await resolveWorkspace(workspaceRoot()).catch(() => null);
  return project?.workflowsRoot;
}

export interface AgentInfo {
  id: string;
  name?: string;
  model?: string;
  harness?: string;
  protocol?: string;
  effort?: string;
  tools: string[];
  persona?: string;
  /** The file the persona is in, if the yml names one. */
  personaRef?: string;
}

/** A condition on the run's files, as a gate (after the step) or an `if:` (before it). `other`: a form this version does not know, as it is in the yml. */
export type CheckInfo =
  | { kind: "file"; file: string }
  | { kind: "slots"; file: string }
  | { kind: "contains"; file: string; text: string; label?: string }
  | { kind: "script"; text: string; sourceRef?: string; label?: string }
  | { kind: "other"; raw: unknown };

export interface StepInfo {
  name: string;
  /** What the step does, in a sentence for people. */
  description?: string;
  kind: "agent" | "script";
  agent?: string;
  /** Resolved prompt text (agent steps). */
  prompt?: string;
  /** The file reference as written in the yml, if the value was a file ref. */
  sourceRef?: string;
  /** Resolved script text (script steps). */
  script?: string;
  gates: string[];
  /** The gates in parts, for the designer. */
  checks: CheckInfo[];
  /** `if:` — the step is skipped unless all of them hold. */
  when: CheckInfo[];
}

export interface WorkflowSummary {
  slug: string;
  name?: string;
  description?: string;
  agents: number;
  steps: number;
  /** False when no step reads `${{ request }}` — the ▶ button runs it straight away. */
  usesRequest: boolean;
  error?: string;
  /** When its workflow.yml last changed (ISO), for "newest first" lists. */
  updatedAt?: string;
}

export interface WorkflowDetail {
  slug: string;
  dir: string;
  name?: string;
  description?: string;
  workspace?: string;
  agents: AgentInfo[];
  steps: StepInfo[];
  files: string[];
  usesRequest: boolean;
  /** The file the workspace text is in, if the yml names one. */
  workspaceRef?: string;
  /** Names the texts this was read from: a save says which one it started from (core/workflow-edit.ts). */
  version?: string;
  /** Why the runner would refuse it, although it can be read. */
  problem?: string;
  error?: string;
}

function gateLabel(g: any): string {
  if (g == null) return "?";
  if (typeof g.file_non_empty === "string") return `file_non_empty(${g.file_non_empty})`;
  if (typeof g.slots_filled === "string") return `slots_filled(${g.slots_filled})`;
  if (g.contains) return `contains(${g.contains.file}, ${g.contains.label ?? g.contains.text})`;
  return JSON.stringify(g);
}

/** Folder mode: a single-line value references a file inside the folder. */
async function resolveText(
  value: unknown,
  baseDir: string | null
): Promise<{ text?: string; sourceRef?: string }> {
  if (typeof value !== "string") return {};
  const line = value.trim();
  if (!baseDir || line.includes("\n")) return { text: line };
  const candidate = path.resolve(baseDir, line);
  if (!candidate.startsWith(path.resolve(baseDir) + path.sep)) return { text: line };
  const content = await readTextInside(baseDir, candidate);
  if (content !== null) return { text: content.trim(), sourceRef: line };
  // There, but a link that leads out of the workflow's folder: named as the file it is, not read and not taken for a prompt.
  if (await fs.lstat(candidate).catch(() => null)) return { text: "", sourceRef: line };
  return { text: line };
}

async function checkInfo(g: any, baseDir: string | null): Promise<CheckInfo> {
  if (typeof g?.file_non_empty === "string") return { kind: "file", file: g.file_non_empty };
  if (typeof g?.slots_filled === "string") return { kind: "slots", file: g.slots_filled };
  if (typeof g?.contains?.file === "string" && typeof g.contains.text === "string")
    return { kind: "contains", file: g.contains.file, text: g.contains.text, ...(g.contains.label ? { label: String(g.contains.label) } : {}) };
  const run = typeof g?.check === "string" ? g.check : g?.check?.run;
  if (typeof run === "string") {
    const { text, sourceRef } = await resolveText(run, baseDir);
    return { kind: "script", text: text ?? "", ...(sourceRef ? { sourceRef } : {}), ...(g.check.label ? { label: String(g.check.label) } : {}) };
  }
  return { kind: "other", raw: g ?? null };
}
const checksOf = (list: unknown, baseDir: string | null): Promise<CheckInfo[]> => Promise.all((Array.isArray(list) ? list : []).map((g) => checkInfo(g, baseDir)));

/** What running a workflow leaves behind, not what it is made of. */
const LEFTOVERS = new Set(["__pycache__", "node_modules"]);

async function listDirFiles(dir: string, prefix = ""): Promise<string[]> {
  const out: string[] = [];
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    if (e.name.startsWith(".") || LEFTOVERS.has(e.name)) continue;
    if (e.isDirectory()) {
      out.push(...(await listDirFiles(path.join(dir, e.name), `${prefix}${e.name}/`)));
    } else {
      out.push(`${prefix}${e.name}`);
    }
  }
  return out.sort();
}

interface Located {
  slug: string;
  yamlPath: string;
  baseDir: string | null;
}

async function locate(): Promise<Located[]> {
  const root = await workflowsRoot();
  if (!root) return [];
  const found: Located[] = [];
  for (const entry of await fs.readdir(root, { withFileTypes: true })) {
    const entryPath = path.join(root, entry.name);
    if (entry.isDirectory()) {
      for (const f of ["workflow.yml", "workflow.yaml"]) {
        const st = await fs.stat(path.join(entryPath, f)).catch(() => null);
        if (st?.isFile()) {
          found.push({ slug: entry.name, yamlPath: path.join(entryPath, f), baseDir: entryPath });
          break;
        }
      }
    } else if (/\.ya?ml$/.test(entry.name)) {
      found.push({ slug: entry.name.replace(/\.ya?ml$/, ""), yamlPath: entryPath, baseDir: null });
    }
  }
  return found.sort((a, b) => a.slug.localeCompare(b.slug));
}

/** One workflow by its slug: its yml, and its folder unless it is a lone yml. */
export const locateWorkflow = async (slug: string): Promise<Located | undefined> => (await locate()).find((l) => l.slug === slug);

/** The text of a file of the workflow's folder; null for what is not in it. */
export async function readWorkflowFile(slug: string, name: string): Promise<string | null> {
  const l = await locateWorkflow(slug);
  if (!l) return null;
  if (!l.baseDir) return name === path.basename(l.yamlPath) ? readTextInside(path.dirname(l.yamlPath), l.yamlPath) : null;
  const abs = await resolveInside(l.baseDir, name, { hidden: false });
  return abs ? readTextInside(l.baseDir, abs) : null;
}

/** Where each workflow is on disk: its folder, or its lone yml. */
export async function workflowPaths(): Promise<Array<{ slug: string; path: string }>> {
  return (await locate()).map((l) => ({ slug: l.slug, path: l.baseDir ?? l.yamlPath }));
}

/**
 * Move a workflow to the trash: its folder, or its lone yml. Refused while
 * one of its runs is still going; its finished runs stay where they are.
 */
export async function deleteWorkflow(slug: string): Promise<"deleted" | "running" | "missing"> {
  const l = (await locate()).find((x) => x.slug === slug);
  if (!l) return "missing";
  const name = (await parseRaw(l).catch(() => null))?.name;
  const runs = await listRuns();
  if (runs.some((r) => r.status === "running" && (r.workflow === slug || (name && r.workflow === name)))) return "running";
  await moveToTrash("workflows", slug, l.baseDir ?? l.yamlPath);
  return "deleted";
}

async function parseRaw(l: Located): Promise<any> {
  const text = await needRecord(path.dirname(l.yamlPath), path.basename(l.yamlPath));
  return parseYaml(text);
}

/** Does any step read the request (prompt or script, inline or via a file in the folder)? */
async function stepsUseRequest(raw: any, baseDir: string | null): Promise<boolean> {
  for (const s of raw?.steps ?? []) {
    const script = s?.run !== undefined;
    const { text } = await resolveText(script ? s.run : s?.prompt, baseDir);
    if (text && referencesRequest(text, script ? "script" : "agent")) return true;
  }
  return false;
}

export async function listWorkflows(): Promise<{ root?: string; workflows: WorkflowSummary[] }> {
  const root = await workflowsRoot();
  const located = await locate();
  const workflows = await Promise.all(
    located.map(async (l): Promise<WorkflowSummary> => {
      const updatedAt = await fs.stat(l.yamlPath).then((st) => st.mtime.toISOString(), () => undefined);
      try {
        const raw = await parseRaw(l);
        return {
          slug: l.slug,
          name: raw?.name,
          description: raw?.description,
          agents: Object.keys(raw?.agents ?? {}).length,
          steps: (raw?.steps ?? []).length,
          usesRequest: await stepsUseRequest(raw, l.baseDir),
          updatedAt,
        };
      } catch (err) {
        return { slug: l.slug, agents: 0, steps: 0, usesRequest: true, error: (err as Error).message, updatedAt };
      }
    })
  );
  return { root, workflows };
}

export async function getWorkflow(slug: string): Promise<WorkflowDetail | null> {
  const located = await locate();
  const l =
    located.find((x) => x.slug === slug) ??
    // Fallback: match by workflow name (run traces carry the name, not the slug).
    (await (async () => {
      for (const x of located) {
        try {
          if ((await parseRaw(x))?.name === slug) return x;
        } catch {}
      }
      return undefined;
    })());
  if (!l) return null;

  let raw: any;
  try {
    raw = await parseRaw(l);
  } catch (err) {
    return {
      slug: l.slug,
      dir: path.dirname(l.yamlPath),
      agents: [],
      steps: [],
      files: [],
      usesRequest: true,
      error: (err as Error).message,
    };
  }

  const agents: AgentInfo[] = [];
  for (const [id, a] of Object.entries<any>(raw?.agents ?? {})) {
    const persona = await resolveText(a?.persona, l.baseDir);
    agents.push({
      id,
      name: a?.name,
      model: a?.model,
      harness: a?.["runs-on"],
      protocol: a?.protocol ?? raw?.protocol,
      effort: a?.effort,
      tools: a?.tools ?? [],
      persona: persona.text,
      personaRef: persona.sourceRef,
    });
  }

  const steps: StepInfo[] = [];
  for (const s of raw?.steps ?? []) {
    const gates = (s?.gates ?? []).map(gateLabel);
    const more = {
      ...(typeof s?.description === "string" ? { description: s.description.trim() } : {}),
      checks: await checksOf(s?.gates, l.baseDir),
      when: await checksOf(s?.if, l.baseDir),
    };
    if (s?.run !== undefined) {
      const script = await resolveText(s.run, l.baseDir);
      steps.push({
        name: s.name,
        kind: "script",
        script: script.text,
        sourceRef: script.sourceRef,
        gates,
        ...more,
      });
    } else {
      const prompt = await resolveText(s?.prompt, l.baseDir);
      steps.push({
        name: s?.name,
        kind: "agent",
        agent: s?.agent,
        prompt: prompt.text,
        sourceRef: prompt.sourceRef,
        gates,
        ...more,
      });
    }
  }

  const workspace = await resolveText(raw?.workspace, l.baseDir);
  const problem = await loadWorkflow(l.baseDir ?? l.yamlPath).then(() => undefined, (err: Error) => err.message);
  const yml = (await readRecord(path.dirname(l.yamlPath), path.basename(l.yamlPath))) ?? "";

  return {
    slug: l.slug,
    dir: path.dirname(l.yamlPath),
    name: raw?.name,
    description: raw?.description,
    workspace: workspace.text,
    workspaceRef: workspace.sourceRef,
    version: createHash("sha256").update(JSON.stringify([yml, workspace.text, agents, steps])).digest("hex").slice(0, 16),
    ...(problem ? { problem } : {}),
    agents,
    steps,
    files: l.baseDir ? await listDirFiles(l.baseDir) : [path.basename(l.yamlPath)],
    usesRequest: await stepsUseRequest(raw, l.baseDir),
  };
}
