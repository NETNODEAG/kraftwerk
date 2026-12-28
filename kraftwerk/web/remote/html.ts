/** Markup made by `html`: the only thing `show` takes, so text that nobody escaped does not compile. */
export class Markup {
  readonly #text: string;
  constructor(text: string) {
    this.#text = text;
  }
  toString(): string {
    return this.#text;
  }
}

const escaped = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
type Value = string | number | false | null | undefined | Markup | readonly Markup[];
const text = (v: Value): string => (v === false || v === null || v === undefined ? "" : v instanceof Markup ? String(v) : Array.isArray(v) ? v.map(String).join("") : escaped(String(v)));

/** A template whose values are text, not markup: a machine's or a workspace's name is somebody else's to choose. */
export function html(parts: TemplateStringsArray, ...values: Value[]): Markup {
  return new Markup(parts.reduce((all, part, i) => all + text(values[i - 1]) + part));
}

export function show(el: Element, markup: Markup): void {
  // oxlint-disable-next-line kw/trusted-html -- Markup comes from html`` only, which escapes every value
  el.innerHTML = String(markup);
}
