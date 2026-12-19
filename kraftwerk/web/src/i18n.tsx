import { cloneElement, type ReactElement, type ReactNode } from "react";
import { kept } from "./storage";

/**
 * The workspace UI in English, German and French. English is the main language: it is what the
 * code says, the key of every translation, and what shows when a translation is missing.
 *
 *   t("Save")                                     a text
 *   t("Moved to {column}", { column })            with values
 *   tn(n, "{n} task", "{n} tasks")                one or many (each form is a key of its own)
 *   tr("Open <1>{name}</1> in Files", { name }, <Link to="/files" />)
 *                                                 a sentence with elements in it: <1>…</1> wraps the
 *                                                 first element given around the words, <1/> puts it as it is
 *   t("start@@date of an event")                  one English word that means two things: "@@" and a hint
 *                                                 after it make a key of its own; English shows "start"
 *
 * The key is always a string literal in double quotes (test/unit/web-i18n.test.ts reads the source and
 * requires a German and a French text for each, with the same {values} and <tags>).
 * Translations: web/src/i18n/de/<part>.ts and web/src/i18n/fr/<part>.ts, one part per source file
 * (web/src/chat/composer.tsx → chat-composer.ts). Every part in those folders is loaded.
 *
 * The language is what the person picked here (the workspace menu, next to the theme; kept in this
 * browser), else the first language of the browser that we have, else English. It is fixed before
 * the app's first module runs (main.tsx), so a text may be translated wherever it is written — also
 * in a constant; switching loads the page again. The same choice as kraftwerk cloud's web app.
 *
 * Not translated: what people and agents wrote (tasks, files, chats), names, and what the daemon's API
 * says when it refuses something.
 */

export type Lang = "en" | "de" | "fr";
export const LANGS: { id: Lang; name: string }[] = [
  { id: "en", name: "English" },
  { id: "de", name: "Deutsch" },
  { id: "fr", name: "Français" },
];
const KEY = "kw-lang";
const isLang = (v: unknown): v is Lang => v === "en" || v === "de" || v === "fr";

function detect(): Lang {
  const picked = kept.get(KEY);
  if (isLang(picked)) return picked;
  for (const l of navigator.languages?.length ? navigator.languages : [navigator.language]) {
    const two = (l ?? "").slice(0, 2).toLowerCase();
    if (isLang(two)) return two;
  }
  return "en";
}

export const lang: Lang = detect();
/** For dates and numbers. */
export const locale = lang === "de" ? "de-CH" : lang === "fr" ? "fr-CH" : "en-GB";

let dict: Record<string, string> = {};

const PARTS = {
  de: () => import.meta.glob<{ default: Record<string, string> }>("./i18n/de/*.ts"),
  fr: () => import.meta.glob<{ default: Record<string, string> }>("./i18n/fr/*.ts"),
};

/** Loads the language's texts; main.tsx waits for it before the app starts. */
export async function loadLang(): Promise<void> {
  document.documentElement.lang = lang;
  if (lang === "en") return;
  try {
    const parts = await Promise.all(Object.values(PARTS[lang]()).map((load) => load()));
    dict = Object.assign({}, ...parts.map((p) => p.default));
  } catch {
    /* the texts did not load: English */
  }
}

/** The person picks a language: kept in this browser, and the page loads again in it. */
export function setLang(next: Lang): void {
  if (next === lang) return;
  kept.set(KEY, next);
  location.reload();
}

type Vars = Record<string, string | number>;
const fill = (s: string, vars?: Vars | null): string => (vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s);

/** The English text of a key: a hint after "@@" (one word, two meanings) is not shown. */
const english = (s: string): string => {
  const at = s.indexOf("@@");
  return at < 0 ? s : s.slice(0, at);
};

export function t(s: string, vars?: Vars): string {
  return fill(dict[s] ?? english(s), vars);
}

/** One or many: `{n}` is the number. French counts 0 as one. */
export function tn(n: number, one: string, many: string, vars?: Vars): string {
  const single = lang === "fr" ? n < 2 : n === 1;
  return t(single ? one : many, { n, ...vars });
}

/** A sentence with elements in it (see the top of this file). Values are filled in after the tags are read. */
export function tr(s: string, vars: Vars | null, ...els: ReactElement[]): ReactNode {
  const text = dict[s] ?? english(s);
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(/<(\d+)>([\s\S]*?)<\/\1>|<(\d+)\/>/g)) {
    const at = m.index ?? 0;
    if (at > last) out.push(fill(text.slice(last, at), vars));
    const el = els[Number(m[1] ?? m[3]) - 1];
    const inner = m[2] === undefined ? undefined : fill(m[2], vars);
    out.push(el ? (inner === undefined ? cloneElement(el, { key: at }) : cloneElement(el, { key: at }, inner)) : inner ?? "");
    last = at + m[0].length;
  }
  if (last < text.length) out.push(fill(text.slice(last), vars));
  return out;
}

/** The switcher: English, Deutsch, Français. */
export function LangSwitch() {
  return (
    <select
      className="h-7 rounded-md border border-line bg-bg px-1.5 text-xs text-fg"
      aria-label={t("Language")}
      title={t("Language")}
      value={lang}
      onChange={(e) => setLang(e.target.value as Lang)}
    >
      {LANGS.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
    </select>
  );
}
