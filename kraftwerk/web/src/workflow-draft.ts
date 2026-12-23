import type { AgentInfo, CheckInfo, WorkflowDetail } from "../../src/core/workflows.js";

/**
 * A workflow while it is edited in its designer (workflow-design.tsx): what
 * is on disk, turned into plain fields, and every edit as a function from
 * one draft to the next. Nothing here draws or talks to the server.
 */

export interface DraftStep {
  /** Names the step while it is edited: its name can change. */
  key: string;
  /** Its place in the workflow on disk; absent for a new one. */
  from?: number;
  name: string;
  description: string;
  kind: "agent" | "script";
  agent?: string;
  text: string;
  /** The file the text is in. Steps may share one. */
  ref?: string;
  checks: CheckInfo[];
  when: CheckInfo[];
}

export interface DraftAgent {
  id: string;
  name: string;
  model: string;
  harness: string;
  effort: string;
  tools: string[];
  persona: string;
}

export interface Draft {
  description: string;
  workspace: string;
  agents: DraftAgent[];
  steps: DraftStep[];
}

const agentOf = (a: AgentInfo): DraftAgent => ({ id: a.id, name: a.name ?? "", model: a.model ?? "", harness: a.harness ?? "", effort: a.effort ?? "", tools: a.tools, persona: a.persona ?? "" });

export const draftOf = (wf: WorkflowDetail): Draft => ({
  description: wf.description ?? "",
  workspace: wf.workspace ?? "",
  agents: wf.agents.map(agentOf),
  steps: wf.steps.map((s, from) => ({
    key: `s${from}`,
    from,
    name: s.name ?? "",
    description: s.description ?? "",
    kind: s.kind,
    agent: s.agent,
    text: (s.kind === "script" ? s.script : s.prompt) ?? "",
    ref: s.sourceRef,
    // A server before 0.137 sends the gates as text only: the page then shows the workflow and does not change it.
    checks: s.checks ?? s.gates.map((raw) => ({ kind: "other", raw })),
    when: s.when ?? [],
  })),
});

/** What the save sends (workflows.save). */
export const inputOf = (d: Draft, version: string) => ({
  version,
  description: d.description,
  workspace: d.workspace,
  agents: d.agents.map((a) => ({ ...a, name: a.name || undefined, harness: a.harness || undefined, effort: a.effort || undefined })),
  steps: d.steps.map(({ key: _key, ref: _ref, ...s }) => s),
});

export const sameDraft = (a: Draft, b: Draft): boolean => JSON.stringify(a) === JSON.stringify(b);

/** A name no step has yet: "check", "check 2", … */
export function freeName(d: Draft, base: string): string {
  const taken = new Set(d.steps.map((s) => s.name));
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base} ${n}`;
  return name;
}

let made = 0;
const newKey = (): string => `n${++made}`;

/** Change one step. A text two steps share (one prompt file) changes in both. */
export function changeStep(d: Draft, key: string, change: Partial<DraftStep>): Draft {
  const ref = change.text === undefined ? undefined : d.steps.find((s) => s.key === key)?.ref;
  return { ...d, steps: d.steps.map((s) => (s.key === key ? { ...s, ...change } : ref && s.ref === ref ? { ...s, text: change.text! } : s)) };
}

export const DEFAULT_TOOLS = ["Read", "Write", "Edit"];

/** An agent for a workflow, under an id nobody has. */
export function addAgent(d: Draft, name: string, persona: string): { draft: Draft; id: string } {
  const base = name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "agent";
  let id = base;
  for (let n = 2; d.agents.some((a) => a.id === id); n++) id = `${base}-${n}`;
  // Like the others here: the same harness and model as the first one.
  const like = d.agents[0];
  const agent: DraftAgent = { id, name: id === base ? name : `${name} ${id.slice(base.length + 1)}`, model: like?.model || "sonnet", harness: like?.harness ?? "", effort: "", tools: DEFAULT_TOOLS, persona };
  return { draft: { ...d, agents: [...d.agents, agent] }, id };
}

export const changeAgent = (d: Draft, id: string, change: Partial<DraftAgent>): Draft => ({ ...d, agents: d.agents.map((a) => (a.id === id ? { ...a, ...change } : a)) });
export const removeAgent = (d: Draft, id: string): Draft => ({ ...d, agents: d.agents.filter((a) => a.id !== id) });

/** A new step at `at`; answers its key. */
export function addStep(d: Draft, at: number, step: Pick<DraftStep, "name" | "kind"> & Partial<DraftStep>): { draft: Draft; key: string } {
  const key = newKey();
  const made: DraftStep = { description: "", text: "", checks: [], when: [], ...step, name: freeName(d, step.name), key };
  return { draft: { ...d, steps: [...d.steps.slice(0, at), made, ...d.steps.slice(at)] }, key };
}

export function duplicateStep(d: Draft, key: string): { draft: Draft; key: string } {
  const i = d.steps.findIndex((s) => s.key === key);
  // A copy is a new step with a text of its own: its script checks name no file yet.
  const { from: _from, ref: _ref, key: _key, ...copy } = d.steps[i];
  const own = (list: CheckInfo[]): CheckInfo[] => list.filter((c) => c.kind !== "other").map((c) => (c.kind === "script" ? { ...c, sourceRef: undefined } : c));
  return addStep(d, i + 1, { ...copy, checks: own(copy.checks), when: own(copy.when) });
}

export const removeStep = (d: Draft, key: string): Draft => ({ ...d, steps: d.steps.filter((s) => s.key !== key) });

/** Put a step before the one now at `to` (the length: at the end). */
export function moveStep(d: Draft, key: string, to: number): Draft {
  const i = d.steps.findIndex((s) => s.key === key);
  if (i < 0 || to === i || to === i + 1) return d;
  const steps = [...d.steps];
  const [step] = steps.splice(i, 1);
  steps.splice(to > i ? to - 1 : to, 0, step);
  return { ...d, steps };
}

export type Flaw = "name" | "twice" | "agent" | "text" | "check";

/** What a step still needs before it can be saved. */
export function flawsOf(d: Draft, s: DraftStep): Flaw[] {
  const out: Flaw[] = [];
  if (!s.name.trim()) out.push("name");
  else if (d.steps.some((o) => o.key !== s.key && o.name.trim() === s.name.trim())) out.push("twice");
  if (s.kind === "agent" && !d.agents.some((a) => a.id === s.agent)) out.push("agent");
  if (!s.text.trim()) out.push("text");
  if ([...s.checks, ...s.when].some((c) => (c.kind === "script" ? !c.text.trim() : c.kind !== "other" && (!c.file.trim() || (c.kind === "contains" && !c.text))))) out.push("check");
  return out;
}

export const agentFlaw = (a: DraftAgent): boolean => !a.model.trim() || !a.persona.trim();

/** Does the draft read what is typed in at the start? As the server's `referencesRequest`. */
export const readsRequest = (d: Draft): boolean => d.steps.some((s) => /\$\{\{\s*request\s*\}\}/.test(s.text) || (s.kind === "script" && /\bREQUEST\b/.test(s.text)));

/** How an agent's instructions begin (their first paragraph, cut to a line or two), for a step nobody described. */
export function firstWords(text: string): string {
  const lines = text.split("\n").map((l) => l.replace(/^[#>*\-\s]+/, "").trim());
  const from = lines.findIndex((l) => l);
  const end = lines.findIndex((l, i) => i > from && !l);
  const said = lines
    .slice(Math.max(from, 0), end < 0 ? undefined : end)
    .join(" ")
    .replace(/\$\{\{\s*\w+\s*\}\}/g, "…");
  return said.length > 160 ? `${said.slice(0, 157).trimEnd()}…` : said;
}
