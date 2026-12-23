import { useId, useRef, useState, type ReactNode } from "react";
import type { CheckInfo } from "./types";
import { Icon } from "./shared";
import type { Designer } from "./workflow-design";
import { StepIndex } from "./workflow-board";
import { addAgent, changeAgent, changeStep, flawsOf, type DraftAgent, type DraftStep, type Flaw } from "./workflow-draft";
import { calledBy, FileButton, filesOf } from "./workflow-files";
import { t } from "./i18n";
import { Button, cn, Field, IconButton, Select, TextArea, TextField, ToolButton } from "./ui";

/**
 * The picked step of a workflow, to be read and changed (workflow-design.tsx):
 * its name, what it does, who does it and how, and what must be there when
 * it is done. On top a line that hands the change to the agent instead.
 */

/** A check as a sentence. */
export function checkWords(c: CheckInfo): string {
  if (c.kind === "file") return t("{file} is there and not empty", { file: c.file || "…" });
  if (c.kind === "slots") return t("{file} has no open placeholders", { file: c.file || "…" });
  if (c.kind === "contains") return t("{file} contains “{text}”", { file: c.file || "…", text: c.text || "…" });
  if (c.kind === "script") return t("{script} passes", { script: c.label ?? c.sourceRef ?? t("a check script") });
  return typeof c.raw === "string" ? c.raw : JSON.stringify(c.raw);
}

const FLAWS: Record<Flaw, () => string> = {
  name: () => t("Give the step a name."),
  twice: () => t("Another step has this name."),
  agent: () => t("Pick who does it."),
  text: () => t("Say what is to be done."),
  check: () => t("A check is not filled in."),
};

const MONO = "font-mono text-sm leading-normal";
/** A field as tall as its text, within reason. */
const GROW = "[field-sizing:content] resize-y";

/** The frame of what stands beside the steps. */
export function DesignPanel({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section aria-label={label} className="flex flex-col gap-5 rounded-card border border-line bg-surface p-5">
      {children}
    </section>
  );
}

/** "Say what to change": the agent does it, in the chat beside the workflow. */
export function AskLine({ label, placeholder, onAsk }: { label: string; placeholder: string; onAsk: (text: string) => Promise<boolean> }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const send = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    if (await onAsk(text.trim())) setText("");
    setBusy(false);
  };
  return (
    <form
      className="flex items-center gap-2 rounded-full border border-line bg-surface-2/60 py-1 pr-1 pl-3.5 focus-within:border-accent"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <Icon name="auto_awesome" className="ms-sm flex-none text-fg-2" />
      <input
        className="h-8 min-w-0 flex-1 border-0 bg-transparent text-base text-fg outline-none placeholder:text-fg-2"
        aria-label={label}
        placeholder={placeholder}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <IconButton type="submit" icon={busy ? "progress_activity" : "arrow_upward"} label={t("Send to the agent")} disabled={!text.trim() || busy} />
    </form>
  );
}

export function StepPanel({
  d,
  step,
  index,
  colour,
  locked,
  ask,
  onFile,
  onClose,
}: {
  d: Designer;
  step: DraftStep;
  index: number;
  colour: string;
  locked: boolean;
  ask: (text: string) => Promise<boolean>;
  /** Show a file of the workflow. */
  onFile: (name: string) => void;
  onClose: () => void;
}) {
  const { draft } = d;
  const set = (change: Partial<DraftStep>, what: string) => d.edit((now) => changeStep(now, step.key, change), `${step.key}.${what}`);
  const text = useRef<HTMLTextAreaElement>(null);
  const flaws = flawsOf(draft, step);
  const flaw = (...which: Flaw[]) => {
    const f = which.find((w) => flaws.includes(w));
    // A new step is empty: that is said by its card, not in red under every field.
    return f && <span className="text-xs text-ask">{FLAWS[f]()}</span>;
  };
  const calls = step.kind === "script" ? calledBy(step.text, step.ref, filesOf(d.base)) : [];
  const shared = step.ref ? draft.steps.filter((s) => s.ref === step.ref && s.key !== step.key).map((s) => s.name) : [];

  /** Put the run's request where the cursor is. */
  const insertRequest = () => {
    const el = text.current;
    const word = "${{ request }}";
    const from = el?.selectionStart ?? step.text.length;
    set({ text: step.text.slice(0, from) + word + step.text.slice(el?.selectionEnd ?? from) }, "insert");
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(from + word.length, from + word.length);
    });
  };

  return (
    <DesignPanel label={t("Step {n}", { n: index + 1 })}>
      <div className="flex items-center gap-3">
        <StepIndex colour={colour}>{index + 1}</StepIndex>
        <TextField
          aria-label={t("Name of the step")}
          placeholder={t("Name of the step")}
          className="-ml-2 border-transparent bg-transparent px-2 text-title font-semibold hover:border-line"
          value={step.name}
          readOnly={locked}
          onChange={(e) => set({ name: e.target.value }, "name")}
        />
        <IconButton icon="close" label={t("Close the step")} onClick={onClose} />
      </div>
      {flaw("name", "twice")}

      {!locked && step.from !== undefined && (
        <AskLine label={t("Ask for a change to this step")} placeholder={t("Say what should change in this step …")} onAsk={(said) => ask(`(step ${index + 1}, "${step.name}", in ${d.base.dir}/workflow.yml) ${said}`)} />
      )}

      <Field label={t("What it does")}>
        <TextArea
          rows={1}
          className={GROW}
          placeholder={t("In one sentence, for everyone who reads this workflow")}
          value={step.description}
          readOnly={locked}
          onChange={(e) => set({ description: e.target.value }, "description")}
        />
      </Field>

      {step.kind === "agent" && <Who d={d} step={step} locked={locked} flaw={flaw("agent")} />}

      <div className="flex flex-col gap-1.5">
        <div className="flex min-h-7 items-center gap-2">
          <span className="text-sm font-semibold text-fg">{step.kind === "agent" ? t("Instructions") : t("Script")}</span>
          {step.ref && (
            <button type="button" title={t("Open the file")} onClick={() => onFile(step.ref!)} className="min-w-0 cursor-pointer truncate border-0 bg-transparent p-0 font-mono text-xs text-fg-2 underline decoration-line-strong underline-offset-2 hover:text-fg">
              {step.ref}
            </button>
          )}
          <span className="flex-1" />
          {!locked && step.kind === "agent" && (
            <Button size="sm" variant="quiet" icon="input" onClick={insertRequest} title={t("Puts in what is typed at the start of a run")}>
              {t("Insert the request")}
            </Button>
          )}
        </div>
        <TextArea
          ref={text}
          aria-label={step.kind === "agent" ? t("Instructions") : t("Script")}
          className={cn(GROW, "max-h-[60vh] min-h-[140px]", step.kind === "script" && MONO)}
          placeholder={step.kind === "agent" ? t("What should the agent do? Which files does it read, which does it write?") : undefined}
          spellCheck={step.kind === "agent"}
          value={step.text}
          readOnly={locked}
          onChange={(e) => set({ text: e.target.value }, "text")}
        />
        {flaw("text")}
        {shared.length > 0 && <span className="text-xs text-fg-2">{t("Also used by {steps}: a change here changes it there.", { steps: shared.join(", ") })}</span>}
        {step.kind === "script" && <span className="text-xs text-fg-2">{t("Runs in the folder of the run. $REQUEST is what was typed in at the start.")}</span>}
      </div>

      {calls.length > 0 && (
        <div className="flex flex-col gap-1" role="group" aria-label={t("Files the script uses")}>
          <span className="text-sm font-semibold text-fg">{t("Files the script uses")}</span>
          <div className="-mx-2">
            {calls.map((f) => (
              <FileButton key={f} name={f} onOpen={onFile} />
            ))}
          </div>
        </div>
      )}

      <Checks
        title={t("Done when")}
        hint={step.kind === "agent" ? t("Checked after the step. If something is missing, the agent is told and corrects it.") : t("Checked after the step. If something is missing, the run stops.")}
        add={t("Add a check")}
        list={step.checks}
        locked={locked}
        onChange={(checks, what) => set({ checks }, `checks.${what}`)}
      />
      <Checks
        title={t("Only run if")}
        hint={t("Otherwise the step is skipped and the run goes on.")}
        add={t("Add a condition")}
        list={step.when}
        locked={locked}
        onChange={(when, what) => set({ when }, `when.${what}`)}
      />
      {flaw("check")}
    </DesignPanel>
  );
}

/* ---------- who ---------- */

const NEW = "\u0000new";

function Who({ d, step, locked, flaw }: { d: Designer; step: DraftStep; locked: boolean; flaw: ReactNode }) {
  const { draft } = d;
  const [open, setOpen] = useState(false);
  const agent = draft.agents.find((a) => a.id === step.agent);
  const others = draft.steps.filter((s) => s.agent === step.agent && s.key !== step.key).map((s) => s.name);
  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-semibold text-fg">{t("Who does it")}</span>
      <div className="flex items-center gap-2">
        <Select
          aria-label={t("Who does it")}
          value={step.agent ?? ""}
          disabled={locked}
          onChange={(e) => {
            const picked = e.target.value;
            if (picked !== NEW) return d.edit((now) => changeStep(now, step.key, { agent: picked }));
            d.edit((now) => {
              const r = addAgent(now, t("New agent"), t("You work carefully and stick to the instructions of each step. You write short, clear texts."));
              return changeStep(r.draft, step.key, { agent: r.id });
            });
            setOpen(true);
          }}
        >
          {!agent && <option value={step.agent ?? ""}>{t("No agent yet")}</option>}
          {draft.agents.map((a) => (
            <option key={a.id} value={a.id}>
              {[a.name || a.id, a.model].filter(Boolean).join(" · ")}
            </option>
          ))}
          <option value={NEW}>{t("New agent …")}</option>
        </Select>
        {agent && (
          <Button icon={open ? "expand_less" : "tune"} aria-expanded={open} onClick={() => setOpen(!open)}>
            {t("Agent settings")}
          </Button>
        )}
      </div>
      {flaw}
      {open && agent && (
        <div className="flex flex-col gap-4 rounded-card bg-surface-2/50 p-4">
          {others.length > 0 && <span className="text-xs text-fg-2">{t("This agent also does {steps}: a change counts there, too.", { steps: others.join(", ") })}</span>}
          <AgentFields a={agent} locked={locked} onChange={(change, what) => d.edit((now) => changeAgent(now, agent.id, change), `${agent.id}.${what}`)} />
        </div>
      )}
    </div>
  );
}

/** The tools people think of, by what they allow. Others an agent has stay and are listed by their name. */
const TOOLS: [tool: string, label: () => string][] = [
  ["Read", () => t("Read files")],
  ["Write", () => t("Create files")],
  ["Edit", () => t("Change files")],
  ["Grep", () => t("Search in files")],
  ["Glob", () => t("Find files")],
  ["WebSearch", () => t("Search the web")],
  ["WebFetch", () => t("Open web pages")],
  ["Bash", () => t("Run commands")],
];
const HARNESSES: [id: string, name: string][] = [["claude", "Claude"], ["codex", "Codex"], ["pi", "Pi"], ["antigravity", "Antigravity"]];
const EFFORTS: [id: string, label: () => string][] = [
  ["low", () => t("Low")],
  ["medium", () => t("Medium")],
  ["high", () => t("High")],
  ["xhigh", () => t("Very high")],
  ["max", () => t("Maximum")],
];

export function AgentFields({ a, locked, onChange }: { a: DraftAgent; locked: boolean; onChange: (change: Partial<DraftAgent>, what: string) => void }) {
  const models = useId();
  const extra = a.tools.filter((tool) => !TOOLS.some(([known]) => known === tool));
  const toggle = (tool: string) => onChange({ tools: a.tools.includes(tool) ? a.tools.filter((x) => x !== tool) : [...a.tools, tool] }, "tools");
  return (
    <>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-3">
        <Field label={t("Name")}>
          <TextField value={a.name} placeholder={a.id} readOnly={locked} onChange={(e) => onChange({ name: e.target.value }, "name")} />
        </Field>
        <Field label={t("Runs on")}>
          <Select value={a.harness || "claude"} disabled={locked} onChange={(e) => onChange({ harness: e.target.value === "claude" ? "" : e.target.value }, "harness")}>
            {HARNESSES.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t("Model")}>
          <TextField value={a.model} list={models} readOnly={locked} onChange={(e) => onChange({ model: e.target.value }, "model")} />
        </Field>
        {(a.harness || "claude") === "claude" && (
          <datalist id={models}>
            <option value="haiku" />
            <option value="sonnet" />
            <option value="opus" />
          </datalist>
        )}
        <Field label={t("Thinking@@depth")}>
          <Select value={a.effort} disabled={locked} onChange={(e) => onChange({ effort: e.target.value }, "effort")}>
            <option value="">{t("As the model does")}</option>
            {EFFORTS.map(([id, label]) => (
              <option key={id} value={id}>
                {label()}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {!a.model.trim() && <span className="text-xs text-ask">{t("Name the model.")}</span>}
      <Field label={t("Role")} hint={t("Who the agent is and what it always sticks to, in every step it does.")}>
        <TextArea className={cn(GROW, "max-h-[40vh] min-h-[80px]")} value={a.persona} readOnly={locked} onChange={(e) => onChange({ persona: e.target.value }, "persona")} />
      </Field>
      {!a.persona.trim() && <span className="text-xs text-ask">{t("Say who the agent is.")}</span>}
      <div className="flex flex-col gap-1.5" role="group" aria-label={t("It may")}>
        <span className="text-sm font-semibold text-fg">{t("It may")}</span>
        <div className="flex flex-wrap gap-1.5">
          {TOOLS.map(([tool, label]) => (
            <Allowed key={tool} on={a.tools.includes(tool)} title={tool} disabled={locked} onClick={() => toggle(tool)}>
              {label()}
            </Allowed>
          ))}
          {extra.map((tool) => (
            <Allowed key={tool} on title={tool} disabled={locked} onClick={() => toggle(tool)}>
              {tool}
            </Allowed>
          ))}
        </div>
      </div>
    </>
  );
}

const Allowed = ({ on, title, disabled, onClick, children }: { on: boolean; title: string; disabled: boolean; onClick: () => void; children: ReactNode }) => (
  <ToolButton framed pressed={on} title={title} disabled={disabled} onClick={onClick} className="px-2.5">
    {on && <Icon name="check" className="ms-sm" />}
    {children}
  </ToolButton>
);

/* ---------- checks ---------- */

const KINDS: [kind: CheckInfo["kind"], label: () => string][] = [
  ["file", () => t("File is there")],
  ["contains", () => t("File contains")],
  ["slots", () => t("No open placeholders in")],
  ["script", () => t("Script passes")],
];

function Checks({ title, hint, add, list, locked, onChange }: { title: string; hint: string; add: string; list: CheckInfo[]; locked: boolean; onChange: (list: CheckInfo[], what: string) => void }) {
  const put = (i: number, c: CheckInfo, what: string) => onChange(list.map((o, j) => (j === i ? c : o)), `${i}.${what}`);
  /** Another kind of check on the same file. */
  const turn = (c: CheckInfo, kind: string): CheckInfo => {
    const file = "file" in c ? c.file : "";
    if (kind === "contains") return { kind, file, text: "" };
    if (kind === "script") return { kind, text: "" };
    return { kind: kind as "file" | "slots", file };
  };
  if (locked && list.length === 0) return null;
  return (
    <div className="flex flex-col gap-2" role="group" aria-label={title}>
      <div>
        <span className="block text-sm font-semibold text-fg">{title}</span>
        {list.length > 0 && <span className="text-xs text-fg-2">{hint}</span>}
      </div>
      {list.map((c, i) => (
        <div key={i} className="flex flex-wrap items-start gap-2">
          {c.kind === "other" ? (
            <code className="min-w-0 flex-1 self-center text-xs [overflow-wrap:anywhere] text-fg-2">{checkWords(c)}</code>
          ) : (
            <>
              <Select aria-label={t("Kind of check")} className="w-auto flex-none" value={c.kind} disabled={locked} onChange={(e) => put(i, turn(c, e.target.value), "kind")}>
                {KINDS.map(([kind, label]) => (
                  <option key={kind} value={kind}>
                    {label()}
                  </option>
                ))}
              </Select>
              {c.kind === "script" ? (
                <div className="flex min-w-[200px] flex-1 flex-col gap-1">
                  <TextArea rows={1} aria-label={t("Check script")} className={cn(GROW, MONO, "max-h-[240px]")} placeholder="grep -q ok report.md" spellCheck={false} value={c.text} readOnly={locked} onChange={(e) => put(i, { ...c, text: e.target.value }, "text")} />
                  {c.sourceRef && <span className="font-mono text-xs text-fg-2">{c.sourceRef}</span>}
                </div>
              ) : (
                <TextField aria-label={t("File")} className={cn("w-auto min-w-[120px] flex-1", MONO)} placeholder="report.md" value={c.file} readOnly={locked} onChange={(e) => put(i, { ...c, file: e.target.value }, "file")} />
              )}
              {c.kind === "contains" && (
                <TextField
                  aria-label={t("Text it contains")}
                  className={cn("w-auto min-w-[120px] flex-1", MONO)}
                  placeholder={t("Text")}
                  value={c.text}
                  readOnly={locked}
                  // The short name of the old text would be wrong for the new one.
                  onChange={(e) => put(i, { kind: "contains", file: c.file, text: e.target.value }, "text")}
                />
              )}
            </>
          )}
          {!locked && <IconButton icon="close" label={t("Remove the check")} onClick={() => onChange(list.filter((_, j) => j !== i), `${i}.remove`)} />}
        </div>
      ))}
      {!locked && (
        <span>
          <Button size="sm" variant="quiet" icon="add" className="-ml-2" onClick={() => onChange([...list, { kind: "file", file: "" }], "add")}>
            {add}
          </Button>
        </span>
      )}
    </div>
  );
}
