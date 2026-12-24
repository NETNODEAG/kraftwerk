/** Where the agent waits for you: the approval card for a permission request and the question card for an elicitation. */
import { useMemo, useState } from "react";
import { api } from "../api";
import { Icon } from "../shared";
import { Button, cn, Hint, Tag, TextField } from "../ui";
import { shellLines, type ShellKind } from "./shell";
import { useSpeaker } from "./helpers";
import type { Block } from "./blocks";
import { t } from "../i18n";

/** The agent asked something: a small form built from the elicitation's fields. */
export function QuestionCard({ b, chatId }: { b: Extract<Block, { kind: "question" }>; chatId: string }) {
  const [values, setValues] = useState<Record<string, string | number | boolean | string[]>>({});
  const [sending, setSending] = useState(false);
  const speaker = useSpeaker();
  const [gone, setGone] = useState<string | null>(null);
  const pending = b.resolved === undefined && !gone;

  async function answer(action: "accept" | "decline") {
    setSending(true);
    try {
      const r = await api.request("chats.elicitation", {
        id: chatId,
        body: { requestId: b.requestId, action, ...(action === "accept" ? { content: values } : {}) },
      });
      if (!r.ok) setGone(r.error ?? t("Request failed ({status})", { status: r.status }));
    } catch {
      /* offline: the form stays */
    }
    setSending(false);
  }
  const set = (key: string, v: string | number | boolean | string[]) => setValues((prev) => ({ ...prev, [key]: v }));
  const missing = b.fields.some((f) => f.required && (values[f.key] === undefined || values[f.key] === ""));

  // The Claude adapter's line for "see the fields": it says nothing the questions do not.
  const intro = b.message === "Please answer the following questions." && b.fields.some((f) => f.description) ? undefined : b.message;
  const asked = b.fields.filter((f) => !f.custom);
  const given = (key: string) => {
    const v = b.resolved?.content?.[key];
    return Array.isArray(v) ? v.join(", ") : v === undefined ? "" : String(v);
  };

  return (
    <Ask className="question-card" pending={pending} requestId={b.requestId} who={t("{name} asks", { name: speaker() })}>
      {intro && <Headline>{intro}</Headline>}
      {pending ? (
        <div className={cn("flex flex-col gap-4", intro && "mt-3")}>
          {b.fields.map((f) => (
            <QuestionField key={f.key} f={f} value={values[f.key]} set={(v) => set(f.key, v)} said={intro} numbered={asked.length > 1} />
          ))}
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" disabled={sending || missing} onClick={() => answer("accept")}>
              {t("Answer")}
            </Button>
            <Button disabled={sending} onClick={() => answer("decline")}>
              {t("Skip")}
            </Button>
          </div>
        </div>
      ) : b.resolved?.action === "accept" ? (
        <dl className={cn("m-0 flex flex-col gap-2 text-sm", intro && "mt-2")}>
          {asked.map((f) => {
            const custom = b.fields[b.fields.indexOf(f) + 1];
            const said = [given(f.key), custom?.custom ? given(custom.key) : ""].filter(Boolean).join(" · ");
            const question = f.description ?? f.title;
            return (
              <div key={f.key}>
                {question && question !== intro && <dt className="text-fg-2">{question}</dt>}
                <dd className="m-0 font-semibold text-fg [overflow-wrap:anywhere]">{said || t("answered")}</dd>
              </div>
            );
          })}
        </dl>
      ) : (
        <Resolved>{gone ? `→ ${gone}` : b.resolved?.action === "decline" ? t("→ skipped") : t("→ dismissed")}</Resolved>
      )}
    </Ask>
  );
}

type AskedField = Extract<Block, { kind: "question" }>["fields"][number];
type AskedValue = string | number | boolean | string[];

/** One question: what is asked, then its answers one under the other, each with what it means. */
function QuestionField({ f, value, set, said, numbered }: { f: AskedField; value: AskedValue | undefined; set: (v: AskedValue) => void; said?: string; numbered: boolean }) {
  const question = f.description ?? f.title;
  const many = f.kind === "multiselect";
  const list = Array.isArray(value) ? value : [];
  return (
    <div className={cn("flex flex-col gap-2", f.custom && "-mt-2")}>
      {!f.custom && f.kind !== "boolean" && question && question !== said && (
        <div>
          {numbered && f.title && f.title !== question && <div className="text-xs text-fg-2">{f.title}</div>}
          <Headline>{question}</Headline>
        </div>
      )}
      {(f.kind === "select" || many) && (
        <div className="flex flex-col gap-1.5" role={many ? "group" : "radiogroup"} aria-label={question ?? f.key}>
          {f.options?.map((o) => {
            const on = many ? list.includes(o.value) : value === o.value;
            const label = o.label.replace(/ \((Recommended|Empfohlen|Recommandé)\)$/, "");
            return (
              <button
                key={o.value}
                type="button"
                role={many ? "checkbox" : "radio"}
                aria-checked={on}
                className={cn(
                  "flex cursor-pointer items-start gap-2.5 rounded-control border px-3 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-fg",
                  on ? "border-fg bg-surface-2" : "border-line bg-transparent hover:bg-surface-2"
                )}
                onClick={() => set(!many ? o.value : on ? list.filter((v) => v !== o.value) : [...list, o.value])}
              >
                <Icon name={many ? (on ? "check_box" : "check_box_outline_blank") : on ? "radio_button_checked" : "radio_button_unchecked"} className={cn("ms-sm mt-0.5 shrink-0", on ? "text-fg" : "text-fg-2")} />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="flex flex-wrap items-center gap-2 text-base font-medium text-fg">
                    {label}
                    {label !== o.label && <Tag>{t("Recommended")}</Tag>}
                  </span>
                  {o.description && <span className="text-sm leading-5 text-fg-2">{o.description}</span>}
                </span>
              </button>
            );
          })}
        </div>
      )}
      {f.kind === "text" && (
        <TextField placeholder={f.custom ? t("Or type your own answer") : (f.title ?? f.key)} aria-label={f.custom ? t("Or type your own answer") : (question ?? f.key)} value={typeof value === "string" ? value : ""} onChange={(e) => set(e.target.value)} />
      )}
      {f.kind === "number" && <TextField type="number" aria-label={question ?? f.key} value={typeof value === "number" ? value : ""} onChange={(e) => set(e.target.value === "" ? "" : Number(e.target.value))} />}
      {f.kind === "boolean" && (
        <label className="flex items-center gap-2 text-base text-fg">
          <input type="checkbox" className="accent-accent" checked={value === true} onChange={(e) => set(e.target.checked)} /> {question ?? f.key}
        </label>
      )}
    </div>
  );
}

/**
 * The agent stopped for you: an approval or a question. A strip says who wants what (amber while it
 * waits), the rest is on the plain ground, so it reads. `perm-card`, `pending` and `data-request`
 * are what "next" finds and lights up (attention.tsx).
 */
function Ask({ className, pending, requestId, who, children }: { className?: string; pending: boolean; requestId: string; who: string; children: React.ReactNode }) {
  return (
    <div className={cn("perm-card w-full max-w-[76ch] shrink-0 self-start overflow-hidden rounded-2xl border border-line bg-surface text-fg", pending && "pending", className)} data-request={requestId}>
      <div className={cn("perm-who px-4 py-2 text-sm font-semibold", pending ? "bg-ask-soft text-on-ask-soft" : "bg-surface-2 text-fg-2")}>{who}</div>
      <div className="px-4 py-3">{children}</div>
    </div>
  );
}

function Headline({ children }: { children: React.ReactNode }) {
  return <div className="text-base font-semibold whitespace-pre-line [overflow-wrap:anywhere] text-fg">{children}</div>;
}

function Resolved({ children }: { children: React.ReactNode }) {
  return <div className="mt-2 text-sm text-fg-2">{children}</div>;
}

const PIECE: Record<ShellKind, string> = {
  command: "font-semibold text-live",
  arg: "text-fg",
  flag: "text-fg-2",
  string: "text-ok",
  op: "text-ask",
  comment: "text-fg-2 italic",
};

/** What will run, one step per line. In full while it waits for an OK: nobody allows what they were not shown. Once answered a long one is folded. */
function Command({ command, fold }: { command: string; fold: boolean }) {
  const [open, setOpen] = useState(false);
  const lines = useMemo(() => shellLines(command.trimEnd()), [command]);
  const folded = fold && !open && lines.length > 5;
  return (
    <div className="perm-command mt-2.5 rounded-control border border-line bg-bg px-3 py-2.5">
      <code className="block font-mono text-sm leading-6 whitespace-pre-wrap [overflow-wrap:anywhere]">
        {(folded ? lines.slice(0, 3) : lines).map((line, i) => (
          // A step that wraps is indented, so the next one still starts at the edge.
          <span key={i} className="block min-h-6 pl-[2ch] -indent-[2ch]">
            {line.map((p, j) => (
              <span key={j} className={PIECE[p.kind]}>
                {p.text.replace(/\n$/, "")}
              </span>
            ))}
          </span>
        ))}
      </code>
      {folded && (
        <Button size="sm" variant="secondary" icon="unfold_more" className="mt-2" onClick={() => setOpen(true)}>
          {t("Show all {n} lines", { n: lines.length })}
        </Button>
      )}
    </div>
  );
}

export function PermissionCard({
  b,
  chatId,
}: {
  b: Extract<Block, { kind: "permission" }>;
  chatId: string;
}) {
  const [sending, setSending] = useState(false);
  const speaker = useSpeaker();
  // The server no longer holds this request (answered elsewhere, or the
  // agent is gone): say so instead of leaving buttons that do nothing.
  const [gone, setGone] = useState<string | null>(null);
  const pending = b.resolved === undefined && !gone;

  async function answer(optionId: string | null) {
    setSending(true);
    try {
      const r = await api.request("chats.permission", { id: chatId, body: { requestId: b.requestId, optionId } });
      if (!r.ok) setGone(r.error ?? t("Request failed ({status})", { status: r.status }));
    } catch {
      /* offline: the buttons stay, the next click retries */
    }
    setSending(false);
  }

  const { command } = b;
  // The title is mostly the command again; where it says something else (which host, which tool), it stays.
  const title = command?.includes(b.title) ? undefined : b.title;
  const always = b.options.filter((o) => o.kind === "allow_always" && o.name !== optionLabel(o, b.options));
  const chosen = b.options.find((o) => o.optionId === b.resolved);

  return (
    <Ask pending={pending} requestId={b.requestId} who={command ? t("{name} wants to run a command", { name: speaker() }) : t("{name} asks for your OK", { name: speaker() })}>
      {title && <Headline>{title}</Headline>}
      {b.note && (title ? <div className="mt-1 text-sm text-fg-2">{b.note}</div> : <Headline>{b.note}</Headline>)}
      {command && <Command command={command} fold={!pending} />}
      {!command && b.paths?.some((p) => !b.title.includes(p)) && <div className="mt-1.5 font-mono text-sm text-fg-2 [overflow-wrap:anywhere]">{b.paths.map((p) => <div key={p}>{p}</div>)}</div>}
      {pending ? (
        <>
          <div className="mt-3 flex flex-wrap gap-2">
            {b.options.map((o) => (
              <Button key={o.optionId} variant={o.kind === "allow_once" ? "primary" : "secondary"} disabled={sending} title={o.name} onClick={() => answer(o.optionId)}>
                {optionLabel(o, b.options)}
              </Button>
            ))}
          </div>
          {always.map((o) => (
            <Hint key={o.optionId} className="mt-2 [overflow-wrap:anywhere]">
              {optionLabel(o, b.options)}: «{o.name}»
            </Hint>
          ))}
        </>
      ) : (
        <Resolved>{b.resolved ? `→ ${chosen ? optionLabel(chosen, b.options) : b.resolved}` : gone ? `→ ${gone}` : t("→ dismissed")}</Resolved>
      )}
    </Ask>
  );
}

/** A permission option in plain words, by its kind; the adapter's own name where two would read the same. */
function optionLabel(o: { name: string; kind?: string }, all: Array<{ kind?: string }>): string {
  if (all.filter((x) => x.kind === o.kind).length > 1) return o.name;
  if (o.kind === "allow_once") return t("Allow");
  if (o.kind === "allow_always") return t("Always allow");
  if (o.kind === "reject_once") return t("Don't allow");
  if (o.kind === "reject_always") return t("Never allow");
  return o.name;
}
