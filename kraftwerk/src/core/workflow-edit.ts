import { promises as fs } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { isMap, isScalar, isSeq, parseDocument, Scalar, YAMLMap, YAMLSeq, type Document } from "yaml";
import { loadWorkflow } from "../yaml.js";
import { changed } from "./changes.js";
import { namesDotGit, needRecord, reallyInside, writeInside } from "./inside.js";
import { getWorkflow, locateWorkflow, type AgentInfo, type CheckInfo, type StepInfo, type WorkflowDetail } from "./workflows.js";

/**
 * Saving a workflow from its designer. The caller sends the whole workflow
 * as it should be; what differs from the disk is written, and only that:
 * the yml is edited as a document, so its comments, its order and every key
 * the designer does not know stay. A text that lives in a file of the folder
 * (`prompt: prompts/x.md`) is written there. Nothing is written unless the
 * result is a workflow the runner takes (`loadWorkflow` over the new texts).
 */

export interface StepInput {
  /** The step's place in the workflow that was read; absent for a new one. */
  from?: number;
  name: string;
  description?: string;
  kind: "agent" | "script";
  agent?: string;
  /** The instructions (agent) or the script. */
  text: string;
  checks: CheckInfo[];
  when: CheckInfo[];
}

export interface AgentInput {
  id: string;
  name?: string;
  model: string;
  harness?: string;
  effort?: string;
  tools: string[];
  persona: string;
}

export interface WorkflowInput {
  /** `WorkflowDetail.version` of what the caller read. */
  version: string;
  description: string;
  workspace?: string;
  agents: AgentInput[];
  steps: StepInput[];
}

/** The workflow is another one than the caller read: nothing was written. */
export class StaleWorkflowError extends Error {}

const slugOf = (name: string): string =>
  name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "step";

/** A text as the yml holds it: several lines as a block, one line as a plain value. */
function textNode(text: string): Scalar {
  const node = new Scalar(text.includes("\n") ? `${text.trim()}\n` : text.trim());
  if (text.trim().includes("\n")) node.type = Scalar.BLOCK_LITERAL;
  return node;
}

/** The yml in the style it had: no refolded lines, its lists indented (or not) as before. */
const print = (doc: Document, before: string): string =>
  doc.toString({ lineWidth: 0, indentSeq: !/^[\w-]+:[^\n]*\n(?:\s*#[^\n]*\n)*- /m.test(before), flowCollectionPadding: /[[{] \S/.test(before) });

export async function saveWorkflow(slug: string, input: WorkflowInput): Promise<WorkflowDetail | null> {
  const at = await locateWorkflow(slug);
  const was = at && (await getWorkflow(slug));
  if (!at || !was) return null;
  if (was.error) throw new Error(was.error);
  if (was.version !== input.version) throw new StaleWorkflowError("this workflow was changed in the meantime");

  const before = await needRecord(path.dirname(at.yamlPath), path.basename(at.yamlPath));
  const doc = parseDocument(before);
  const root = doc.contents;
  if (!isMap(root)) throw new Error("workflow.yml is not a mapping");
  /** The folder's files that change: path in the folder → text. */
  const files = new Map<string, string>();

  const setKey = (map: YAMLMap, key: string, value: string | string[] | undefined, after?: string): void => {
    if (value === undefined || value === "") return void map.delete(key);
    const old = map.get(key, true);
    // The value alone changes: its quotes and the comment beside it stay.
    if (typeof value === "string" && isScalar(old) && !value.includes("\n") && old.type !== Scalar.BLOCK_LITERAL && old.type !== Scalar.BLOCK_FOLDED) return void (old.value = value);
    const node = typeof value === "string" ? textNode(value) : doc.createNode(value, { flow: true });
    const place = after && !map.has(key) ? map.items.findIndex((p) => String(isScalar(p.key) ? p.key.value : p.key) === after) : -1;
    if (place < 0) map.set(key, node);
    else map.items.splice(place + 1, 0, doc.createPair(key, node) as never);
  };

  const putFile = (ref: string, text: string): void => {
    if (ref.split(/[\\/]/).some(namesDotGit)) throw new Error(`not written: ${ref}`);
    const body = `${text.trim()}\n`;
    if (files.has(ref) && files.get(ref) !== body) throw new Error(`two steps use ${ref} and change it differently`);
    files.set(ref, body);
  };
  const newFile = async (folder: string, name: string, ext: string, text: string): Promise<string> => {
    for (let n = 1; ; n++) {
      const ref = `${folder}/${slugOf(name)}${n > 1 ? `-${n}` : ""}.${ext}`;
      if (files.has(ref) || (await fs.lstat(path.join(at.baseDir!, ref)).catch(() => null))) continue;
      putFile(ref, text);
      return ref;
    }
  };
  /** Where a changed text goes: the file it came from, a file of its own, or the yml. Answers the yml's new value, if it changes. */
  const place = async (text: string, old: { text?: string; ref?: string } | undefined, file: [folder: string, name: string, ext: string]): Promise<string | undefined> => {
    const now = text.trim();
    if (old && now === (old.text ?? "").trim()) return undefined;
    if (!now) return "";
    if (old?.ref) {
      putFile(old.ref, text);
      return undefined;
    }
    // One line in a folder's yml may name a file: a text that could be taken for one gets a file of its own.
    const likeFile = !now.includes("\n") && (now.includes("/") || /\.(md|txt|sh)$/.test(now) || !!(await fs.stat(path.resolve(at.baseDir ?? ".", now)).catch(() => null)));
    return at.baseDir && (!old || likeFile) ? newFile(...file, text) : now;
  };

  if (input.description.trim() !== (was.description ?? "").trim()) setKey(root, "description", input.description.trim().replace(/\s*\n\s*/g, " "), "name");
  const background = await place(input.workspace ?? "", { text: was.workspace, ref: was.workspaceRef }, ["prompts", "background", "md"]);
  if (background !== undefined) setKey(root, "workspace", background, "description");

  /* ---- agents ---- */
  const oldAgents = new Map<string, AgentInfo>(was.agents.map((a) => [a.id, a]));
  if (new Set(input.agents.map((a) => a.id)).size !== input.agents.length) throw new Error("two agents have the same id");
  if (input.agents.length && !isMap(root.get("agents", true))) {
    const pair = doc.createPair("agents", new YAMLMap());
    const steps = root.items.findIndex((p) => isScalar(p.key) && p.key.value === "steps");
    root.delete("agents");
    root.items.splice(steps < 0 ? root.items.length : steps, 0, pair as never);
  }
  const agents = root.get("agents", true);
  if (isMap(agents)) {
    for (const id of oldAgents.keys()) if (!input.agents.some((a) => a.id === id)) agents.delete(id);
    for (const a of input.agents) {
      const old = oldAgents.get(a.id);
      if (!old) (agents as YAMLMap).set(a.id, new YAMLMap());
      const map = agents.get(a.id, true);
      if (!isMap(map)) throw new Error(`agents.${a.id} is not a mapping`);
      if ((a.name ?? "").trim() !== (old?.name ?? "")) setKey(map, "name", a.name?.trim());
      if ((a.harness ?? "") !== (old?.harness ?? "")) setKey(map, "runs-on", a.harness);
      if (a.model.trim() !== (old?.model ?? "")) setKey(map, "model", a.model.trim());
      if ((a.effort ?? "") !== (old?.effort ?? "")) setKey(map, "effort", a.effort);
      if (!old || !isDeepStrictEqual(a.tools, old.tools)) map.set("tools", doc.createNode(a.tools, { flow: true }));
      const persona = await place(a.persona, { text: old?.persona, ref: old?.personaRef }, ["prompts", `${a.id}-persona`, "md"]);
      if (persona !== undefined) setKey(map, "persona", persona);
    }
    if (!agents.items.length) root.delete("agents");
  }

  /* ---- steps ---- */
  const checks = async (map: YAMLMap, key: "gates" | "if", now: CheckInfo[], old: CheckInfo[], step: string): Promise<void> => {
    if (isDeepStrictEqual(now, old)) return;
    if (!now.length) return void map.delete(key);
    const seq = map.get(key, true);
    const nodes = isSeq(seq) ? [...seq.items] : [];
    const items: unknown[] = [];
    for (const c of now) {
      const same = old.findIndex((o) => isDeepStrictEqual(o, c));
      if (same >= 0) {
        items.push(nodes[same]);
        continue;
      }
      if (c.kind === "file") items.push(doc.createNode({ file_non_empty: c.file.trim() }));
      else if (c.kind === "slots") items.push(doc.createNode({ slots_filled: c.file.trim() }));
      else if (c.kind === "contains") items.push(doc.createNode({ contains: { file: c.file.trim(), text: c.text, ...(c.label ? { label: c.label } : {}) } }));
      else if (c.kind === "script") {
        // A file is written only where the workflow already names it, never by the caller's word.
        const had = c.sourceRef ? old.findIndex((o) => o.kind === "script" && o.sourceRef === c.sourceRef && o.label === c.label) : -1;
        const value = await place(c.text, had >= 0 ? { ref: c.sourceRef } : at.baseDir && !c.text.trim().includes("\n") ? undefined : { text: "" }, ["scripts", `check-${step}`, "sh"]);
        if (had >= 0) items.push(nodes[had]);
        else {
          const run = textNode(value ?? "");
          const node = new YAMLMap();
          if (c.label) {
            const inner = new YAMLMap();
            inner.set("run", run);
            inner.set("label", c.label);
            node.set("check", inner);
          } else node.set("check", run);
          items.push(node);
        }
      } else throw new Error("a check of a kind the designer does not know can be kept or removed, not changed");
    }
    if (isSeq(seq)) return void (seq.items = items as never);
    const list = new YAMLSeq();
    list.items = items as never;
    map.set(key, list);
  };

  const seq = root.get("steps", true);
  const nodes = isSeq(seq) ? [...seq.items] : [];
  const items: unknown[] = [];
  const taken = new Set<number>();
  for (const s of input.steps) {
    let old: StepInfo | undefined;
    if (s.from !== undefined) {
      old = was.steps[s.from];
      if (!old || taken.has(s.from) || !isMap(nodes[s.from])) throw new Error(`steps: no step ${s.from}`);
      if (old.kind !== s.kind) throw new Error(`step "${old.name}" cannot become a step of another kind`);
      taken.add(s.from);
    }
    const map = old ? (nodes[s.from!] as YAMLMap) : new YAMLMap();
    const name = s.name.trim();
    if (name !== old?.name) setKey(map, "name", name);
    const said = (s.description ?? "").trim().replace(/\s*\n\s*/g, " ");
    if (said !== (old?.description ?? "")) setKey(map, "description", said, "name");
    if (s.kind === "agent" && s.agent !== old?.agent) setKey(map, "agent", s.agent);
    await checks(map, "if", s.when, old?.when ?? [], name);
    const script = s.kind === "script";
    const text = await place(s.text, old && { text: script ? old.script : old.prompt, ref: old.sourceRef }, script ? ["scripts", name, "sh"] : ["prompts", name, "md"]);
    if (text !== undefined) setKey(map, script ? "run" : "prompt", text);
    await checks(map, "gates", s.checks, old?.checks ?? [], name);
    items.push(map);
  }
  if (isSeq(seq)) seq.items = items as never;
  else throw new Error("steps is not a list");

  const yml = print(doc, before);
  // Seen by the runner before it is on disk: what it would refuse is not written.
  const next = new Map<string, string>([[at.yamlPath, yml]]);
  for (const [ref, text] of files) next.set(path.resolve(at.baseDir!, ref), text);
  await loadWorkflow(at.baseDir ?? at.yamlPath, { over: next });

  for (const [ref, text] of files) {
    const abs = path.resolve(at.baseDir!, ref);
    if (!abs.startsWith(path.resolve(at.baseDir!) + path.sep)) throw new Error(`not written: ${ref}`);
    await makeFolderInside(at.baseDir!, path.dirname(abs));
    await writeInside(at.baseDir!, abs, text);
  }
  await writeInside(path.dirname(at.yamlPath), at.yamlPath, yml);
  changed();
  return getWorkflow(slug);
}

async function makeFolderInside(root: string, dir: string): Promise<void> {
  if (!(await reallyInside(root, dir))) throw new Error(`not written: ${path.basename(dir)} leads out of the workflow's folder`);
  await fs.mkdir(dir, { recursive: true });
}
