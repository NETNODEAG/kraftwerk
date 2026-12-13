import { useEffect, useMemo, useState } from "react";
import {
  MDXEditor,
  headingsPlugin,
  listsPlugin,
  quotePlugin,
  thematicBreakPlugin,
  linkPlugin,
  linkDialogPlugin,
  tablePlugin,
  codeBlockPlugin,
  codeMirrorPlugin,
  markdownShortcutPlugin,
  diffSourcePlugin,
  toolbarPlugin,
  DiffSourceToggleWrapper,
  UndoRedo,
  BlockTypeSelect,
  BoldItalicUnderlineToggles,
  CodeToggle,
  ListsToggle,
  CreateLink,
  InsertTable,
  InsertThematicBreak,
  InsertCodeBlock,
  GenericHTMLNode,
  $createGenericHTMLNode,
  addImportVisitor$,
  realmPlugin,
} from "@mdxeditor/editor";
import "@mdxeditor/editor/style.css";
import "./editor.css";

/**
 * The rich-text editor for a knowledge page, loaded lazily by knowledge.tsx
 * into the page's own content box ("edit document"). Only the markdown body
 * is edited; the caller keeps the frontmatter and saves both.
 */

/** Follows the app theme (dark unless <html data-theme="light">), live. */
export function useIsDark(): boolean {
  const read = () => document.documentElement.dataset.theme !== "light";
  const [dark, setDark] = useState(read);
  useEffect(() => {
    const obs = new MutationObserver(() => setDark(read()));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => obs.disconnect();
  }, []);
  return dark;
}

/**
 * Join hard-wrapped lines inside paragraphs and list items. Agents write
 * markdown wrapped at ~80 columns; the rich-text editor would show every
 * one of those newlines as a line break. Code fences, tables, headings,
 * quotes and blank-line structure are left alone.
 */
export function unwrapParagraphs(md: string): string {
  const out: string[] = [];
  let inFence = false;
  const structural = /^(\s*([-*+]|\d+[.)])\s|#{1,6}\s|\||>|\s*```|---\s*$|\s*[-*_]{3,}\s*$|\s*\\?\[\^[^\]]+\]:)/;
  for (const line of md.split("\n")) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      out.push(line);
      continue;
    }
    const prev = out[out.length - 1];
    const joinable =
      !inFence &&
      prev !== undefined &&
      prev.trim() !== "" &&
      line.trim() !== "" &&
      !/^(#{1,6}\s|\||>|\s*```)/.test(prev) &&
      !/ {2}$|\\$/.test(prev) &&
      !structural.test(line) &&
      !/^\s*<|^\s*!\[/.test(line);
    if (joinable) out[out.length - 1] = `${prev.replace(/\s+$/, "")} ${line.trim()}`;
    else out.push(line);
  }
  return out.join("\n");
}

/**
 * The editor's markdown serializer escapes brackets it doesn't know as
 * syntax — footnotes ([^id]) and [[wikilinks]] would come back as
 * "\[^id]" / "\[\[page]]" and stop working. Undo just those escapes.
 */
export function unescapeExtensions(md: string): string {
  return md
    .replace(/\\\[\\\[([^\]]*?)\\\]\\\]/g, "[[$1]]")
    .replace(/\\\[\\\[([^\]]*?)\]\]/g, "[[$1]]")
    .replace(/\\\[\^/g, "[^");
}

/** Split a concept file into its frontmatter block (incl. fences) and body. */
export function splitFrontmatter(raw: string): { head: string; body: string } {
  const m = raw.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
  return m ? { head: m[0], body: raw.slice(m[0].length) } : { head: "", body: raw };
}

/**
 * HTML inside a page's markdown is formatting, never a live element. A page is written by agents, synced
 * clones and members, and it is shown in the inspector's own page, where a script can do everything the
 * person can (approve an agent's request, for one). The editor builds whatever tag and attributes the
 * markdown names — `<iframe srcdoc>` and `<script src>` ran, `onclick` and `style` were set as written — so
 * what it may build is listed here: a tag outside the list becomes a plain box around its text, an attribute
 * outside the list is not set. Only the element on screen changes: the node keeps its tag and attributes, so
 * the markdown that is saved is the markdown that was opened.
 *
 * It replaces the method on the library's class rather than registering a node of our own, because the
 * editor builds further editors inside itself (a table cell is one) and each of those must be covered too.
 */
const SAFE_TAGS = new Set(
  ("a abbr b blockquote br caption center cite code col colgroup dd del details dfn div dl dt em figcaption figure " +
    "h1 h2 h3 h4 h5 h6 hr i ins kbd li mark ol p pre q s samp small span strong sub summary sup table tbody td tfoot th thead tr u ul var wbr").split(" "),
);
const SAFE_ATTRS = new Set(["align", "colspan", "dir", "height", "lang", "open", "reversed", "rowspan", "start", "title", "valign", "width"]);
/** A link out, to a place in the app or within the page: no script and no data URLs. */
const safeHref = (value: string): boolean => /^(https?:|mailto:|#|\/(?!\/))/i.test(value.trim());

GenericHTMLNode.prototype.createDOM = function (this: GenericHTMLNode): HTMLElement {
  const tag = String(this.getTag()).toLowerCase();
  const element = document.createElement(SAFE_TAGS.has(tag) ? tag : this.isInline() ? "span" : "div");
  for (const attribute of this.getAttributes()) {
    if (attribute.type !== "mdxJsxAttribute") continue;
    const name = attribute.name.toLowerCase();
    // A bare attribute (`<details open>`) has no value; a `{…}` expression is not a value to show.
    const value = attribute.value == null ? "" : typeof attribute.value === "string" ? attribute.value : null;
    if (value === null) continue;
    if (SAFE_ATTRS.has(name) || (tag === "a" && name === "href" && safeHref(value))) element.setAttribute(name, value);
  }
  return element;
};

/**
 * The editor turns `<span style="…">` into a style on the text itself, past the element above — and a style
 * can lay the text over the whole app. Such a span is taken as any other element instead: shown without the
 * style, saved with it.
 */
const inertStylePlugin = realmPlugin({
  init(realm) {
    realm.pub(addImportVisitor$, {
      testNode: (node) => (node.type === "mdxJsxTextElement" || node.type === "mdxJsxFlowElement") && node.name === "span",
      visitNode({ mdastNode, actions }) {
        const node = mdastNode as unknown as { name: string; type: "mdxJsxTextElement" | "mdxJsxFlowElement"; attributes: Parameters<typeof $createGenericHTMLNode>[2] };
        actions.addAndStepInto($createGenericHTMLNode(node.name as Parameters<typeof $createGenericHTMLNode>[0], node.type, node.attributes));
      },
      priority: 100,
    });
  },
});

/** The rich-text setup both editors share: headings, lists, links, tables, code, a source toggle. */
function makePlugins() {
  return [
    headingsPlugin(),
    listsPlugin(),
    quotePlugin(),
    thematicBreakPlugin(),
    linkPlugin(),
    linkDialogPlugin(),
    tablePlugin(),
    codeBlockPlugin({ defaultCodeBlockLanguage: "" }),
    codeMirrorPlugin({
      codeBlockLanguages: { "": "text", txt: "text", js: "JavaScript", ts: "TypeScript", json: "JSON", yaml: "YAML", bash: "Shell", md: "Markdown" },
    }),
    markdownShortcutPlugin(),
    inertStylePlugin(),
    diffSourcePlugin({ viewMode: "rich-text" }),
    toolbarPlugin({
      toolbarContents: () => (
        <DiffSourceToggleWrapper>
          <UndoRedo />
          <BlockTypeSelect />
          <BoldItalicUnderlineToggles />
          <CodeToggle />
          <ListsToggle />
          <CreateLink />
          <InsertTable />
          <InsertThematicBreak />
          <InsertCodeBlock />
        </DiffSourceToggleWrapper>
      ),
    }),
  ];
}

/**
 * The rich-text editor on its own, for a box that edits a page in place
 * (knowledge.tsx): hand it the markdown body, get every change back as
 * markdown with the extensions unescaped. `onError` fires when the body
 * cannot be parsed as rich text — the caller then falls back to the source.
 */
export function DocEditor({ markdown, onChange, onError, autoFocus = true }: {
  markdown: string;
  onChange: (md: string) => void;
  onError: () => void;
  autoFocus?: boolean;
}) {
  const dark = useIsDark();
  const plugins = useMemo(() => makePlugins(), []);
  return (
    <MDXEditor
      className={`editor-mdx ${dark ? "dark-theme" : ""}`}
      contentEditableClassName="editor-content md-body"
      markdown={markdown}
      plugins={plugins}
      autoFocus={autoFocus ? { defaultSelection: "rootStart", preventScroll: true } : undefined}
      onChange={(md, initialNormalize) => {
        if (initialNormalize) return;
        onChange(unescapeExtensions(md));
      }}
      onError={onError}
    />
  );
}
