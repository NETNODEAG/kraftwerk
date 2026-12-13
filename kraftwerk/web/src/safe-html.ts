import createDOMPurify from "dompurify";

/**
 * Markdown from the workspace as the inspector may show it: a chat's
 * answer, a file, a task's description, a contact's notes, a log. An agent
 * wrote it — and what the agent read may have told it what to write — so in
 * the page it is formatting and nothing else. Scripts and handlers go by the
 * sanitizer's defaults; this takes what those leave and a page does not owe
 * to text:
 *
 * - no `style`, `class` or `id`: with them a message lays itself over the
 *   app (`position:fixed; inset:0`, or the app's own `fixed inset-0`) and
 *   draws a dialog of its choosing there — "approve", "sign in again".
 *   A code block keeps its `language-…` class, the one marked writes.
 * - no form, no field, no button: a message does not ask for a password
 *   and send it somewhere. A task list's tick box stays, switched off, the
 *   way marked writes it (boards.tsx switches its own on again).
 *
 * An instance of its own, so the hooks touch nothing else that sanitizes
 * (deck-text.ts: a slide keeps its styles, inside its scaled stage).
 */
const purify = createDOMPurify(window);

const LANGUAGE = /^language-[\w+#.-]+$/;

purify.addHook("uponSanitizeElement", (node, data) => {
  if (data.tagName !== "input") return;
  const el = node as Element;
  if ((el.getAttribute("type") ?? "").toLowerCase() !== "checkbox") el.remove();
});

purify.addHook("uponSanitizeAttribute", (_node, data) => {
  if (data.attrName !== "class") return;
  const kept = data.attrValue.split(/\s+/).filter((c) => LANGUAGE.test(c));
  if (kept.length) data.attrValue = kept.join(" ");
  else data.keepAttr = false;
});

purify.addHook("afterSanitizeAttributes", (node) => {
  if (node.nodeName !== "INPUT") return;
  for (const a of Array.from(node.attributes)) if (a.name !== "type" && a.name !== "checked") node.removeAttribute(a.name);
  node.setAttribute("disabled", "");
});

const OPTIONS = {
  FORBID_TAGS: ["style", "form", "button", "select", "option", "optgroup", "datalist", "textarea", "fieldset", "label", "dialog", "meter", "progress", "output"],
  FORBID_ATTR: ["style", "id", "name", "form", "formaction", "action", "srcset", "ping", "contenteditable", "tabindex", "popover", "popovertarget", "slot", "part"],
  ALLOW_DATA_ATTR: false,
};

/** `html` (from marked) with nothing in it but formatting. */
export const safeHtml = (html: string): string => purify.sanitize(html, OPTIONS);
