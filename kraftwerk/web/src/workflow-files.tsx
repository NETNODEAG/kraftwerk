import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { WorkflowDetail } from "./types";
import { api, failure } from "./api";
import type { CodeHandle } from "./repo-editor";
import { Icon } from "./shared";
import { t } from "./i18n";
import { cn, EmptyState, Loading, Modal } from "./ui";

/**
 * The files of a workflow, to be read: the list on the left, the one picked
 * beside it. Opened from the workflow's own panel (workflow-about.tsx) and
 * from a step, at the file it runs or one its script calls.
 */
const editorModule = () => import("./repo-editor");
const CodePane = lazy(editorModule);

/** What the workflow is made of. A server before 0.137 lists what python left behind, too. */
export const filesOf = (wf: WorkflowDetail): string[] => wf.files.filter((f) => !/(^|\/)__pycache__\//.test(f));

/** The other files of the folder a script names: by their path, or by their name. */
export function calledBy(script: string, own: string | undefined, files: string[]): string[] {
  const named = (word: string) => new RegExp(`(^|[^\\w.-])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-]|\\.\\w)`).test(script);
  return files.filter((f) => f !== own && (named(f) || (f.includes(".") && named(f.slice(f.lastIndexOf("/") + 1)))));
}

const iconOf = (f: string): string => (/\.(md|txt)$/i.test(f) ? "description" : /\.(ya?ml|json|toml)$/i.test(f) ? "data_object" : /\.(png|jpe?g|gif|svg|webp)$/i.test(f) ? "image" : "code");

/** A file as something to open. */
export function FileButton({ name, onOpen, current }: { name: string; onOpen: (name: string) => void; current?: boolean }) {
  return (
    <button
      type="button"
      aria-current={current || undefined}
      title={name}
      onClick={() => onOpen(name)}
      className={cn("flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-md border-0 px-2 py-1.5 text-left font-mono text-sm text-fg hover:bg-surface-2", current ? "bg-surface-2" : "bg-transparent")}
    >
      <Icon name={iconOf(name)} className="ms-sm flex-none text-fg-2" />
      <span className="min-w-0 truncate">{name}</span>
    </button>
  );
}

/** What the workflow's own answer says of a file: the texts its steps name. */
function known(wf: WorkflowDetail, name: string): string | undefined {
  if (wf.workspaceRef === name) return wf.workspace;
  const s = wf.steps.find((x) => x.sourceRef === name);
  return s && (s.kind === "script" ? s.script : s.prompt);
}

type Shown = { name: string; text?: string; error?: string; cut?: boolean };

export function FilesModal({ wf, name, onPick, onClose }: { wf: WorkflowDetail; name: string; onPick: (name: string) => void; onClose: () => void }) {
  const [shown, setShown] = useState<Shown | null>(null);
  const handle = useRef<CodeHandle | null>(null);
  const { slug, version } = wf;
  const wfNow = useRef(wf);
  wfNow.current = wf;
  useEffect(() => {
    let alive = true;
    const show = (s: Omit<Shown, "name">) => alive && setShown({ name, ...s });
    void api.request("workflows.file", { slug, query: { name } }).then(
      (r) => {
        if (r.ok) return show(r.data.content.includes("\u0000") ? { error: t("This file is not text and cannot be shown here.") } : { text: r.data.content, cut: r.data.truncated });
        // The server is from before this view: it has sent the texts the steps name, and no others.
        const text = version ? undefined : known(wfNow.current, name);
        show(text !== undefined ? { text } : { error: version ? failure(r) : t("This file can be read once Kraftwerk is updated on the server.") });
      },
      (err: Error) => show({ error: err.message }),
    );
    return () => {
      alive = false;
    };
  }, [slug, name, version]);
  const id = `.workflow/${slug}/${name}`;
  useEffect(() => () => void editorModule().then((m) => m.forget(id)), [id]);
  const now = shown?.name === name ? shown : null;
  return (
    <Modal label={t("Files of {workflow}", { workflow: slug })} title={name} onClose={onClose} width={1180}>
      <div className="flex h-[70vh] min-h-0 gap-4 phone:flex-col">
        <nav aria-label={t("Files")} className="w-60 flex-none overflow-y-auto phone:max-h-36 phone:w-full">
          {filesOf(wf).map((f) => (
            <FileButton key={f} name={f} onOpen={onPick} current={f === name} />
          ))}
        </nav>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-card border border-line">
          {!now ? (
            <Loading />
          ) : now.error ? (
            <EmptyState>{now.error}</EmptyState>
          ) : (
            <Suspense fallback={<Loading />}>
              <CodePane key={id} id={id} content={now.text ?? ""} diff={false} readOnly handle={handle} onDirty={() => {}} onSave={() => {}} />
            </Suspense>
          )}
          {now?.cut && <div className="border-t border-line px-3 py-1.5 text-xs text-fg-2">{t("Only the beginning is shown: the file is very long.")}</div>}
        </div>
      </div>
    </Modal>
  );
}
