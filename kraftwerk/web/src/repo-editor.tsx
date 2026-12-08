import { useEffect, useRef, type RefObject } from "react";
import * as monaco from "monaco-editor";
import EditorWorker from "monaco-editor/editor/editor.worker.js?worker";
import CssWorker from "monaco-editor/language/css/css.worker.js?worker";
import HtmlWorker from "monaco-editor/language/html/html.worker.js?worker";
import JsonWorker from "monaco-editor/language/json/json.worker.js?worker";
import TsWorker from "monaco-editor/language/typescript/ts.worker.js?worker";

/**
 * The code editor of a repository (repos.tsx): Monaco, VS Code's editor,
 * with its diff view. It is a chunk of its own, loaded when a file of a
 * clone is first opened — Monaco is several megabytes, and nothing else in
 * the app needs it.
 *
 * A file's text lives in a Monaco model, kept by `id` for as long as the
 * file's tab is open (`forget` when it closes): what was typed and its undo
 * history survive a switch to another tab or to the diff. The file on disk
 * is `content`; when that changes under an untouched model (an agent wrote
 * the file) the model follows, and a model with edits of its own is left
 * alone — the page says that the two differ.
 */

(self as { MonacoEnvironment?: monaco.Environment }).MonacoEnvironment = {
  getWorker(_id, label) {
    if (label === "json") return new JsonWorker();
    if (label === "css" || label === "scss" || label === "less") return new CssWorker();
    if (label === "html" || label === "handlebars" || label === "razor") return new HtmlWorker();
    if (label === "typescript" || label === "javascript") return new TsWorker();
    return new EditorWorker();
  },
};

// One file at a time is all the language service sees: it cannot know the repository's types and modules,
// so it marks syntax only. Types are the agent's and the repository's own tooling.
for (const defaults of [monaco.typescript.typescriptDefaults, monaco.typescript.javascriptDefaults]) {
  defaults.setDiagnosticsOptions({ noSemanticValidation: true, noSyntaxValidation: false });
}

/** An open file: its model, and the version of it that is what the disk has. */
interface Doc {
  model: monaco.editor.ITextModel;
  /** The disk's text the model was last made equal to. */
  disk: string;
  saved: number;
}
const docs = new Map<string, Doc>();
const heads = new Map<string, monaco.editor.ITextModel>();

const uriOf = (id: string, side: "work" | "head"): monaco.Uri => monaco.Uri.from({ scheme: side === "head" ? "kw-head" : "kw-repo", path: `/${id}` });

function docOf(id: string, content: string): Doc {
  let doc = docs.get(id);
  if (!doc) {
    // The language comes from the file's name (the uri's path).
    const model = monaco.editor.createModel(content, undefined, uriOf(id, "work"));
    doc = { model, disk: content, saved: model.getAlternativeVersionId() };
    docs.set(id, doc);
  } else if (doc.disk !== content) {
    const untouched = doc.model.getAlternativeVersionId() === doc.saved;
    doc.disk = content;
    if (untouched) {
      doc.model.setValue(content);
      doc.saved = doc.model.getAlternativeVersionId();
    } else if (doc.model.getValue() === content) doc.saved = doc.model.getAlternativeVersionId();
  }
  return doc;
}

function headOf(id: string, text: string): monaco.editor.ITextModel {
  let model = heads.get(id);
  if (!model) {
    model = monaco.editor.createModel(text, undefined, uriOf(id, "head"));
    heads.set(id, model);
  } else if (model.getValue() !== text) model.setValue(text);
  return model;
}

/** A tab closed: its text and undo history go. */
export function forget(id: string): void {
  docs.get(id)?.model.dispose();
  docs.delete(id);
  heads.get(id)?.dispose();
  heads.delete(id);
}

/** Whether an open file holds edits that are not on disk. */
export const isDirty = (id: string): boolean => {
  const doc = docs.get(id);
  return !!doc && doc.model.getAlternativeVersionId() !== doc.saved;
};

const isDark = (): boolean => document.documentElement.dataset.theme !== "light";

export interface CodeHandle {
  /** The text as it is in the editor. */
  text(): string;
  focus(): void;
}

const COMMON: monaco.editor.IEditorOptions = {
  automaticLayout: true,
  fontSize: 13,
  fontFamily: "'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
  scrollBeyondLastLine: false,
  smoothScrolling: true,
  renderWhitespace: "selection",
  padding: { top: 8 },
};

/**
 * One file in the editor: `diff` shows it against the last commit (`head`,
 * read-only on the left; the working text stays editable on the right, or
 * inline where the pane is narrow), otherwise the file alone. ⌘S saves.
 */
export default function CodePane({
  id,
  content,
  head,
  diff,
  readOnly,
  handle,
  onDirty,
  onSave,
}: {
  /** Names the file among the open ones: `<repo>/<path>`. */
  id: string;
  /** The file on disk. */
  content: string;
  /** The file at the last commit; absent for a new file. */
  head?: string;
  diff: boolean;
  readOnly?: boolean;
  handle: RefObject<CodeHandle | null>;
  onDirty: (dirty: boolean) => void;
  onSave: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const live = useRef({ onDirty, onSave });
  live.current = { onDirty, onSave };

  // The models follow the disk and the last commit, whichever editor shows them.
  const doc = docOf(id, content);
  const before = diff ? headOf(id, head ?? "") : null;
  useEffect(() => {
    live.current.onDirty(isDirty(id));
  }, [id, content]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    monaco.editor.setTheme(isDark() ? "vs-dark" : "vs");
    const theme = new MutationObserver(() => monaco.editor.setTheme(isDark() ? "vs-dark" : "vs"));
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

    let editor: monaco.editor.IStandaloneCodeEditor;
    let whole: monaco.editor.IStandaloneDiffEditor | undefined;
    if (before) {
      whole = monaco.editor.createDiffEditor(el, {
        ...COMMON,
        readOnly,
        originalEditable: false,
        renderSideBySide: true,
        // Side by side from 720px on; narrower (beside a chat) the two are one column.
        useInlineViewWhenSpaceIsLimited: true,
        renderSideBySideInlineBreakpoint: 720,
        renderOverviewRuler: false,
        ignoreTrimWhitespace: false,
      });
      whole.setModel({ original: before, modified: doc.model });
      editor = whole.getModifiedEditor();
    } else {
      editor = monaco.editor.create(el, { ...COMMON, model: doc.model, readOnly, minimap: { enabled: true } });
    }
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => live.current.onSave());
    // Asked a moment later: a text set from outside (the disk's, a revert) is marked as saved right after the change it makes.
    const changes = doc.model.onDidChangeContent(() => queueMicrotask(() => live.current.onDirty(isDirty(id))));
    handle.current = { text: () => doc.model.getValue(), focus: () => editor.focus() };
    return () => {
      handle.current = null;
      changes.dispose();
      theme.disconnect();
      // The models outlive the editor: they are the open tab's.
      (whole ?? editor).dispose();
    };
  }, [id, diff, readOnly, doc.model, before, handle]);

  // repo-code: the tests find the editor by it; data-mode says which of the two it is.
  return <div ref={box} className="repo-code min-h-0 flex-1" data-mode={diff ? "diff" : "edit"} data-file={id} />;
}

/** The disk's text replaces what was typed: the edits are dropped. */
export function revert(id: string, text: string): void {
  const doc = docs.get(id);
  if (!doc) return;
  doc.disk = text;
  if (doc.model.getValue() !== text) doc.model.setValue(text);
  doc.saved = doc.model.getAlternativeVersionId();
}

/** What the disk has is what the editor has: called after a save went through. */
export function markSaved(id: string, text: string): void {
  const doc = docs.get(id);
  if (!doc) return;
  doc.disk = text;
  if (doc.model.getValue() === text) doc.saved = doc.model.getAlternativeVersionId();
}
