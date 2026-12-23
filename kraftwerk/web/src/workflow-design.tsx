import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import type { WorkflowDetail } from "./types";
import { api, failure } from "./api";
import { Icon } from "./shared";
import { agentColour, StepIndex } from "./workflow-board";
import { StepPanel, checkWords } from "./workflow-step";
import { AboutPanel } from "./workflow-about";
import { FilesModal } from "./workflow-files";
import {
  addAgent,
  addStep,
  agentFlaw,
  draftOf,
  duplicateStep,
  firstWords,
  flawsOf,
  inputOf,
  moveStep,
  readsRequest,
  removeStep,
  sameDraft,
  type Draft,
  type DraftStep,
} from "./workflow-draft";
import { t, tn } from "./i18n";
import { Button, cn, IconButton, MenuItem, MenuSep, Notice, Popover, UndoRedo } from "./ui";

/**
 * The designer of a workflow: its steps from top to bottom as cards that say
 * what each one does, who does it and what must be there afterwards; beside
 * them the one that is picked, to be read and changed, or the workflow
 * itself. Edits are a draft until they are saved, all at once: a routine may
 * start the workflow at any moment and must not meet half a change.
 */

/* ---------- the draft ---------- */

interface Editing {
  base: WorkflowDetail;
  draft: Draft;
  past: Draft[];
  future: Draft[];
  /** What was changed last and when: typing in one field is one step back. */
  last?: { what: string; at: number };
  /** Saved just now over this version: until the server's next answer, `base` is the newer one. */
  over?: string;
}

/** Edits not saved yet, by workflow: they stay while something else is looked at. */
const edits = new Map<string, Editing>();

const clean = (wf: WorkflowDetail): Editing => ({ base: wf, draft: draftOf(wf), past: [], future: [] });

export interface Designer {
  draft: Draft;
  base: WorkflowDetail;
  dirty: boolean;
  /** The workflow on disk is another one than the edits started from. */
  outdated: boolean;
  saving: boolean;
  error: string;
  /** `what` names the field: what is typed into one in a row is undone together. */
  edit: (next: (d: Draft) => Draft, what?: string) => void;
  undo?: () => void;
  redo?: () => void;
  discard: () => void;
  /** Answers whether everything is on disk. */
  save: () => Promise<boolean>;
}

/** The workflow's draft: what is on disk as long as nothing is changed, and it follows the disk (an agent beside it edits, too). */
export function useDesigner(wf: WorkflowDetail | null): Designer | null {
  const [, redraw] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const slug = wf?.slug ?? "";
  const kept = edits.get(slug);
  const dirtyNow = !!kept && !sameDraft(kept.draft, draftOf(kept.base));
  useEffect(() => {
    if (!dirtyNow) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [dirtyNow]);
  if (!wf || wf.error) return null;

  // Untouched: the disk's. What was saved a moment ago is newer than the answer on screen.
  const useKept = kept && (dirtyNow || kept.future.length > 0 || (kept.over !== undefined && kept.over === wf.version));
  const now = useKept ? kept : clean(wf);
  const put = (next: Editing | null) => {
    if (next) edits.set(slug, next);
    else edits.delete(slug);
    setError("");
    redraw((n) => n + 1);
  };
  const current = () => edits.get(slug) ?? now;
  const back = now.past.at(-1);
  const ahead = now.future.at(-1);
  return {
    draft: now.draft,
    base: now.base,
    dirty: dirtyNow,
    outdated: dirtyNow && now.base.version !== wf.version && now.over !== wf.version,
    saving,
    error,
    edit: (change, what = "") => {
      const e = useKept ? current() : now;
      const draft = change(e.draft);
      if (draft === e.draft) return;
      const typing = !!what && e.last?.what === what && Date.now() - e.last.at < 1500;
      put({ ...e, draft, past: typing ? e.past : [...e.past, e.draft].slice(-100), future: [], last: { what, at: Date.now() } });
    },
    undo: back && (() => put({ ...now, draft: back, past: now.past.slice(0, -1), future: [...now.future, now.draft], last: undefined })),
    redo: ahead && (() => put({ ...now, draft: ahead, future: now.future.slice(0, -1), past: [...now.past, now.draft], last: undefined })),
    discard: () => put(null),
    save: async () => {
      if (!dirtyNow) return true;
      setSaving(true);
      setError("");
      try {
        const r = await api.request("workflows.save", { slug, body: inputOf(now.draft, now.base.version ?? "") });
        if (!r.ok) {
          setError(r.status === 409 ? t("The workflow was changed in the meantime. Load the new version, then make your change again.") : failure(r));
          return false;
        }
        put({ ...clean(r.data), over: wf.version });
        return true;
      } catch (err) {
        setError((err as Error).message);
        return false;
      } finally {
        setSaving(false);
      }
    },
  };
}

/* ---------- the page ---------- */

/** How wide the designer is: beside the chat it can be half the window. */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1200);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const seen = new ResizeObserver(() => setWidth(el.clientWidth));
    seen.observe(el);
    setWidth(el.clientWidth);
    return () => seen.disconnect();
  }, []);
  return [ref, width] as const;
}

/** From here on the picked step stands beside the steps; narrower it opens under its card. */
const TWO_COLUMNS = 780;

export function WorkflowDesign({ d, tell, footer }: { d: Designer; tell: (text: string) => Promise<void>; footer?: ReactNode }) {
  const { draft } = d;
  const [ref, width] = useWidth();
  const wide = width >= TWO_COLUMNS;
  const [picked, setPicked] = useState<string | null>(null);
  /** Beside the chat the workflow itself is closed until asked for: the steps come first. */
  const [about, setAbout] = useState(false);
  const [dragged, setDragged] = useState<string | null>(null);
  const [over, setOver] = useState<number | null>(null);
  /** The file that is looked at. */
  const [file, setFile] = useState<string | null>(null);
  const [asked, setAsked] = useState("");
  /** A server from before the designer sends no version: the workflow can be read, not saved. */
  const locked = !d.base.version;

  const at = draft.steps.findIndex((s) => s.key === picked);
  const step = draft.steps[at];
  const agentIdx = new Map(draft.agents.map((a, i) => [a.id, i % 4]));
  const colourOf = (s: DraftStep) => agentColour(s.kind === "agent" ? (agentIdx.get(s.agent ?? "") ?? 0) : null);
  const incomplete = draft.steps.filter((s) => flawsOf(draft, s).length > 0);
  const ready = incomplete.length === 0 && draft.steps.length > 0 && !draft.agents.some(agentFlaw);
  const plain = draft.steps.filter((s) => !s.description.trim()).length;

  const save = async () => {
    if (!d.dirty || d.saving) return true;
    if (!ready) {
      if (incomplete[0]) setPicked(incomplete[0].key);
      return false;
    }
    const ok = await d.save();
    // On disk the steps are numbered anew: the picked one stays picked.
    if (ok && at >= 0) setPicked(`s${at}`);
    return ok;
  };

  // ⌘S saves; ⌘Z outside a field takes back the last change (in a field it is the field's own).
  const keys = useRef({ save, undo: d.undo, redo: d.redo });
  keys.current = { save, undo: d.undo, redo: d.redo };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const key = e.key.toLowerCase();
      if (key === "s") {
        e.preventDefault();
        void keys.current.save();
      } else if (key === "z" && !(e.target as HTMLElement).closest?.("input, textarea, select, [contenteditable]")) {
        e.preventDefault();
        (e.shiftKey ? keys.current.redo : keys.current.undo)?.();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  /** The agent works on what is on disk: what is typed here goes there first. */
  const ask = async (text: string): Promise<boolean> => {
    setAsked("");
    if (!(await save())) {
      setAsked(t("Finish or discard your changes first: the agent works on the saved workflow."));
      return false;
    }
    try {
      await tell(text);
      return true;
    } catch (err) {
      setAsked((err as Error).message);
      return false;
    }
  };

  const insert = (index: number, kind: DraftStep["kind"]) => {
    let key = "";
    d.edit((now) => {
      let next = now;
      let agent: string | undefined;
      if (kind === "agent") {
        // The agent of the step before, else the first one, else a first one.
        agent = [...now.steps.slice(0, index)].reverse().find((s) => s.agent)?.agent ?? now.agents[0]?.id;
        if (!agent) ({ draft: next, id: agent } = addAgent(now, t("Assistant"), t("You work carefully and stick to the instructions of each step. You write short, clear texts.")));
      }
      const r = addStep(next, index, { name: kind === "agent" ? t("New agent step") : t("New script step"), kind, agent, ...(kind === "script" ? { text: "#!/usr/bin/env bash\nset -euo pipefail\n" } : {}) });
      key = r.key;
      return r.draft;
    });
    setPicked(key);
  };

  const drop = (e: DragEvent, to: number) => {
    e.preventDefault();
    if (dragged) d.edit((now) => moveStep(now, dragged, to));
    setDragged(null);
    setOver(null);
  };
  const dropAt = (index: number) =>
    dragged
      ? {
          onDragOver: (e: DragEvent) => {
            e.preventDefault();
            setOver(index);
          },
          onDrop: (e: DragEvent) => drop(e, index),
        }
      : {};

  const panel = step ? (
    <StepPanel key={step.key} d={d} step={step} index={at} colour={colourOf(step)} locked={locked} ask={ask} onFile={setFile} onClose={() => setPicked(null)} />
  ) : (
    <AboutPanel d={d} locked={locked} ask={ask} onFile={setFile} footer={footer} />
  );

  return (
    <div ref={ref} className="workflow-design">
      {file && <FilesModal wf={d.base} name={file} onPick={setFile} onClose={() => setFile(null)} />}
      {d.base.problem && !d.dirty && (
        <Notice tone="bad">
          <b>{t("This workflow cannot run yet.")}</b> <span className="whitespace-pre-wrap">{d.base.problem}</span>
        </Notice>
      )}
      <div className={cn("grid items-start gap-6", wide && "grid-cols-[minmax(320px,5fr)_minmax(0,7fr)]")}>
        <div className="min-w-0" onDragEnd={() => (setDragged(null), setOver(null))}>
          <ol className="pipeline m-0 flex list-none flex-col p-0" aria-label={t("Steps")}>
            <li>
              <button
                type="button"
                aria-pressed={wide ? !step : about}
                onClick={() => (setPicked(null), setAbout(step ? true : !about))}
                className={cn(
                  "flex w-full cursor-pointer items-center gap-3 rounded-card border bg-surface px-4 py-3 text-left transition-colors",
                  !step && (wide || about) ? "border-accent ring-1 ring-accent" : "border-line hover:border-line-strong",
                )}
              >
                <span className="grid size-[26px] flex-none place-items-center rounded-full bg-surface-2 text-fg">
                  <Icon name="play_arrow" className="ms-sm" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-base font-medium text-fg">{t("Start@@beginning")}</span>
                  <span className="block text-sm text-fg-2">{readsRequest(draft) ? t("You type in what this run is about") : t("Runs without any input")}</span>
                </span>
                <span className="flex-none text-xs text-fg-2">{t("About this workflow")}</span>
              </button>
              {!wide && !step && about && <div className="mt-3">{panel}</div>}
            </li>
            {draft.steps.map((s, i) => (
              <li key={s.key}>
                <Between index={i} onAdd={insert} locked={locked} active={over === i} drop={dropAt(i)} />
                <StepCard
                  s={s}
                  n={i + 1}
                  colour={colourOf(s)}
                  who={whoOf(draft, s)}
                  picked={s.key === picked}
                  flawed={flawsOf(draft, s).length > 0}
                  dragged={s.key === dragged}
                  locked={locked}
                  onPick={() => (setAbout(false), setPicked(wide || s.key !== picked ? s.key : null))}
                  onDrag={() => setDragged(s.key)}
                  drop={dropAt}
                  menu={(close) => (
                    <>
                      <MenuItem icon="arrow_upward" title={t("Move up")} disabled={i === 0} onClick={() => (close(), d.edit((now) => moveStep(now, s.key, i - 1)))} />
                      <MenuItem icon="arrow_downward" title={t("Move down")} disabled={i === draft.steps.length - 1} onClick={() => (close(), d.edit((now) => moveStep(now, s.key, i + 2)))} />
                      <MenuItem
                        icon="content_copy"
                        title={t("Duplicate")}
                        onClick={() => {
                          close();
                          let key = "";
                          d.edit((now) => {
                            const r = duplicateStep(now, s.key);
                            key = r.key;
                            return r.draft;
                          });
                          setPicked(key);
                        }}
                      />
                      <MenuSep />
                      <MenuItem icon="delete" danger title={t("Remove step")} onClick={() => (close(), d.edit((now) => removeStep(now, s.key)))} />
                    </>
                  )}
                />
                {!wide && s.key === picked && <div className="mt-3">{panel}</div>}
              </li>
            ))}
            <li>
              <Between index={draft.steps.length} onAdd={insert} locked={locked} active={over === draft.steps.length} drop={dropAt(draft.steps.length)} last />
              <div className="flex items-center gap-3 rounded-card border border-dashed border-line px-4 py-3">
                <span className="grid size-[26px] flex-none place-items-center rounded-full bg-ok-soft text-ok">
                  <Icon name="check" className="ms-sm" />
                </span>
                <span className="min-w-0">
                  <span className="block text-base font-medium text-fg">{t("Done")}</span>
                  <span className="block text-sm text-fg-2">{t("The files the steps wrote stay with the run")}</span>
                </span>
              </div>
            </li>
          </ol>
          {plain > 0 && !locked && !d.dirty && (
            <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 px-1 text-sm text-fg-2">
              <span>{tn(plain, "{n} step does not say what it does.", "{n} steps do not say what they do.")}</span>
              <Button size="sm" icon="auto_awesome" onClick={() => void ask(DESCRIBE(d.base.dir))}>
                {t("Let an agent describe them")}
              </Button>
            </div>
          )}
        </div>
        {/* As tall as the window leaves it, the bar with the changes under it: it scrolls on its own beside the steps. */}
        {wide && <div className="sticky top-2 max-h-[calc(100vh-var(--topbar-h)-var(--dock-h)-150px)] min-w-0 overflow-y-auto rounded-card">{panel}</div>}
      </div>
      {(d.dirty || d.undo || d.redo || d.error || asked) && (
        // At the bottom, over what scrolls: the first letter typed moves nothing on the page.
        <div className="sticky bottom-3 z-20 mt-5 flex flex-col gap-1 rounded-card border border-line bg-surface py-2 pr-2 pl-4 shadow-pop" role="region" aria-label={t("Your changes")}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-fg">{d.dirty ? t("Unsaved changes") : t("Saved")}</span>
            {d.dirty && !ready && <span className="text-sm text-ask">{draft.steps.length === 0 ? t("A workflow needs at least one step") : t("Something is still missing")}</span>}
            <span className="flex-1" />
            <UndoRedo onUndo={d.undo} onRedo={d.redo} />
            {d.dirty && (
              <>
                <Button size="sm" variant="quiet" onClick={d.discard}>
                  {d.outdated ? t("Load the new version") : t("Discard")}
                </Button>
                <Button size="sm" variant="primary" busy={d.saving} disabled={d.outdated} onClick={() => void save()}>
                  {t("Save")}
                </Button>
              </>
            )}
          </div>
          {d.outdated && !d.error && <Notice>{t("The workflow was changed in the meantime. Load the new version, then make your change again.")}</Notice>}
          {(d.error || asked) && (
            <Notice tone="bad">
              <span className="whitespace-pre-wrap">{d.error || asked}</span>
            </Notice>
          )}
        </div>
      )}
    </div>
  );
}

/** What the agent is told; agents are spoken to in English everywhere. */
const DESCRIBE = (dir: string): string =>
  `Give every step of this workflow that has no \`description:\` one, in ${dir}/workflow.yml, right under its \`name:\`. One plain sentence each, for somebody who does not read code: what the step does and what comes out of it, in the language of the workflow's own description. Read the prompts and scripts first, and the files those scripts call. Change nothing else, then run \`npx kraftwerk validate ${dir}\`.`;

function whoOf(d: Draft, s: DraftStep): string {
  if (s.kind === "script") return t("Script");
  const a = d.agents.find((x) => x.id === s.agent);
  return a ? [a.name || a.id, a.model].filter(Boolean).join(" · ") : t("No agent yet");
}

/** The line between two steps: a plus that puts a new one there, and the place a dragged one is dropped at. */
function Between({ index, onAdd, locked, active, drop, last }: { index: number; onAdd: (index: number, kind: DraftStep["kind"]) => void; locked: boolean; active: boolean; drop: object; last?: boolean }) {
  return (
    <div className="relative flex h-10 items-center pl-[17px]" {...drop}>
      <span className={cn("absolute inset-y-0 left-[28px] w-px", active ? "bg-accent" : "bg-line-strong/60")} />
      {active && <span className="absolute inset-x-0 top-1/2 h-0.5 -translate-y-1/2 rounded-full bg-accent" />}
      {!locked && (
        <Popover
          label={t("Add a step")}
          className="w-[320px]"
          trigger={({ open, toggle }) => (
            <button
              type="button"
              aria-label={t("Add a step here")}
              title={t("Add a step here")}
              aria-haspopup="menu"
              aria-expanded={open}
              onClick={toggle}
              className={cn(
                "group relative z-1 flex h-6 cursor-pointer items-center gap-1.5 rounded-full border bg-surface px-[3px] text-sm transition-colors hover:border-accent hover:text-fg",
                open ? "border-accent text-fg" : "border-line text-fg-2",
              )}
            >
              <Icon name="add" className="ms-sm" />
              {last && <span className="pr-2">{t("Add a step")}</span>}
            </button>
          )}
        >
          {(close) => (
            <>
              <MenuItem icon="smart_toy" title={t("Agent step")} sub={t("An AI agent follows your instructions: research, write, judge")} onClick={() => (close(), onAdd(index, "agent"))} />
              <MenuItem icon="terminal" title={t("Script step")} sub={t("Runs commands, exactly the same every time: fetch, convert, send")} onClick={() => (close(), onAdd(index, "script"))} />
            </>
          )}
        </Popover>
      )}
    </div>
  );
}

/** One step, readable without opening it. `step-node` is what the tests find. */
function StepCard({
  s,
  n,
  colour,
  who,
  picked,
  flawed,
  dragged,
  locked,
  onPick,
  onDrag,
  drop,
  menu,
}: {
  s: DraftStep;
  n: number;
  colour: string;
  who: string;
  picked: boolean;
  flawed: boolean;
  dragged: boolean;
  locked: boolean;
  onPick: () => void;
  onDrag: () => void;
  drop: (index: number) => { onDragOver?: (e: DragEvent) => void; onDrop?: (e: DragEvent) => void };
  menu: (close: () => void) => ReactNode;
}) {
  // The upper half of a card is the place before it, the lower half the one after.
  const half = (e: DragEvent): number => {
    const box = e.currentTarget.getBoundingClientRect();
    return e.clientY < box.top + box.height / 2 ? n - 1 : n;
  };
  const said = s.description.trim() || (s.kind === "agent" ? firstWords(s.text) : s.ref ? t("Runs {file}", { file: s.ref }) : "");
  return (
    <div
      className={cn(
        "step-node relative rounded-card border bg-surface transition-[border-color,opacity]",
        picked ? "border-accent ring-1 ring-accent" : flawed ? "border-ask hover:border-ask" : "border-line hover:border-line-strong",
        dragged && "opacity-40",
      )}
      data-step={s.name}
      draggable={!locked}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", s.name);
        onDrag();
      }}
      onDragOver={(e) => drop(half(e)).onDragOver?.(e)}
      onDrop={(e) => drop(half(e)).onDrop?.(e)}
    >
      <button type="button" aria-pressed={picked} onClick={onPick} className="flex w-full cursor-pointer gap-3 rounded-card border-0 bg-transparent px-4 py-3 text-left">
        <StepIndex colour={colour}>{n}</StepIndex>
        <span className="min-w-0 flex-1">
          <span className="block truncate pr-8 text-base font-medium text-fg">{s.name || t("No name yet")}</span>
          {said && <span className="mt-0.5 line-clamp-3 block text-sm leading-normal [overflow-wrap:anywhere] text-fg-2">{said}</span>}
          <span className="mt-2 flex items-center gap-1.5 text-xs text-fg-2">
            <Icon name={s.kind === "agent" ? "smart_toy" : "terminal"} className="ms-sm flex-none" />
            <span className="min-w-0 truncate">{who}</span>
          </span>
          {s.when.map((c, i) => (
            <Line key={`w${i}`} icon="alt_route" text={t("Only if {check}", { check: checkWords(c) })} />
          ))}
          {s.checks.map((c, i) => (
            <Line key={`c${i}`} icon="verified" text={checkWords(c)} />
          ))}
          {flawed && <Line icon="error" text={t("Something is still missing")} ask />}
        </span>
      </button>
      {!locked && (
        <span className="absolute top-2 right-2">
          <Popover align="end" label={t("Step actions")} trigger={({ open, toggle }) => <IconButton size="sm" icon="more_horiz" label={t("Step actions")} aria-haspopup="menu" aria-expanded={open} onClick={toggle} />}>
            {menu}
          </Popover>
        </span>
      )}
    </div>
  );
}

const Line = ({ icon, text, ask }: { icon: string; text: string; ask?: boolean }) => (
  <span className={cn("mt-1 flex items-start gap-1.5 text-xs", ask ? "text-ask" : "text-fg-2")}>
    <Icon name={icon} className="ms-sm flex-none" />
    <span className="min-w-0 [overflow-wrap:anywhere]">{text}</span>
  </span>
);
