import { useState, type ReactNode } from "react";
import { Icon } from "./shared";
import type { Designer } from "./workflow-design";
import { agentColour } from "./workflow-board";
import { changeAgent, removeAgent } from "./workflow-draft";
import { FileButton, filesOf } from "./workflow-files";
import { AgentFields, AskLine, DesignPanel } from "./workflow-step";
import { t, tn } from "./i18n";
import { Button, cn, Field, TextArea } from "./ui";

/**
 * The workflow itself, beside its steps while none of them is picked
 * (workflow-design.tsx): what it is for, what every agent is told, who
 * works in it, and its files.
 */
export function AboutPanel({ d, locked, ask, onFile, footer }: { d: Designer; onFile: (name: string) => void; locked: boolean; ask: (text: string) => Promise<boolean>; footer?: ReactNode }) {
  const { draft, base } = d;
  const files = filesOf(base);
  return (
    <DesignPanel label={t("About this workflow")}>
      {!locked && <AskLine label={t("Ask for a change to the workflow")} placeholder={t("Say what should change, or ask how it works …")} onAsk={(said) => ask(`(the workflow ${base.dir}/workflow.yml) ${said}`)} />}
      <Field label={t("What it is for")}>
        <TextArea rows={2} className="[field-sizing:content] resize-y" value={draft.description} readOnly={locked} onChange={(e) => d.edit((now) => ({ ...now, description: e.target.value }), "description")} />
      </Field>

      <div className="border-t border-line">
        <Fold icon="notes" title={t("Background@@knowledge")} sub={draft.workspace.trim() ? t("What every agent is told before its step") : t("None yet: what every agent should know before its step")}>
          <TextArea
            aria-label={t("Background@@knowledge")}
            className="max-h-[50vh] min-h-[120px] resize-y font-mono text-sm leading-normal [field-sizing:content]"
            value={draft.workspace}
            readOnly={locked}
            onChange={(e) => d.edit((now) => ({ ...now, workspace: e.target.value }), "workspace")}
          />
        </Fold>

        {draft.agents.map((a, i) => {
          const does = draft.steps.filter((s) => s.agent === a.id).map((s) => s.name);
          return (
            <Fold
              key={a.id}
              className="agent-card"
              lead={<span className="size-2.5 flex-none rounded-full" style={{ background: agentColour(i % 4) }} />}
              title={a.name || a.id}
              sub={[a.model, does.length ? t("does {steps}", { steps: does.join(", ") }) : t("does no step")].filter(Boolean).join(" · ")}
            >
              <div className="flex flex-col gap-4">
                <AgentFields a={a} locked={locked} onChange={(change, what) => d.edit((now) => changeAgent(now, a.id, change), `${a.id}.${what}`)} />
                {!locked && does.length === 0 && (
                  <span>
                    <Button size="sm" variant="danger" icon="delete" onClick={() => d.edit((now) => removeAgent(now, a.id))}>
                      {t("Remove agent")}
                    </Button>
                  </span>
                )}
              </div>
            </Fold>
          );
        })}

        <Fold icon="folder" title={t("Files")} sub={tn(files.length, "{n} file", "{n} files")}>
          <div className="mb-2 font-mono text-xs [overflow-wrap:anywhere] text-fg-2">{base.dir}</div>
          <div className="flex flex-col">
            {files.map((f) => (
              <FileButton key={f} name={f} onOpen={onFile} />
            ))}
          </div>
        </Fold>
      </div>
      {footer}
    </DesignPanel>
  );
}

/** A line that opens to what is behind it. */
function Fold({ icon, lead, title, sub, className, children }: { icon?: string; lead?: ReactNode; title: string; sub: string; className?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={cn("border-b border-line", className)}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full cursor-pointer items-center gap-3 border-0 bg-transparent py-3 text-left">
        <span className="grid w-5 flex-none place-items-center text-fg-2">{lead ?? <Icon name={icon!} className="ms-sm" />}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-base font-medium text-fg">{title}</span>
          <span className="block truncate text-sm text-fg-2" title={sub}>
            {sub}
          </span>
        </span>
        <Icon name={open ? "expand_less" : "expand_more"} className="ms-sm flex-none text-fg-2" />
      </button>
      {open && <div className="pb-4 pl-8">{children}</div>}
    </div>
  );
}
