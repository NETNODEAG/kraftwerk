import { cloneElement, type ReactElement, type ReactNode } from "react";
import { LANGS, fill, lang, setLang, t, textOf, type Lang, type Vars } from "./i18n-core";

/** The translation core is i18n-core.ts (the whole how-to is at its top); this adds what needs React. */
export * from "./i18n-core";

/** A sentence with elements in it (see the top of this file). Values are filled in after the tags are read. */
export function tr(s: string, vars: Vars | null, ...els: ReactElement[]): ReactNode {
  const text = textOf(s);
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
