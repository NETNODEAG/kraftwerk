import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * The workspace UI's texts (web/src/i18n.tsx): every text the code translates — t("…"), tr("…"),
 * tn(n, "…", "…") — has a German and a French text, with the same {values} and <tags>; and no
 * translation is left over for a text the code no longer has.
 */

const SRC = join(import.meta.dirname, "../../web/src");
const STR = String.raw`"((?:[^"\\]|\\.)*)"`;

const sources = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return n === "i18n" ? [] : sources(p);
    return /\.tsx?$/.test(n) && !/\.test\./.test(n) ? [p] : [];
  });

function keysInSource(): Map<string, string> {
  const keys = new Map<string, string>();
  for (const f of sources(SRC)) {
    const src = readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, ""); // examples in comments are no texts
    const add = (lit: string) => keys.set(JSON.parse(`"${lit}"`) as string, relative(SRC, f));
    for (const m of src.matchAll(new RegExp(String.raw`(?<![\w.])tr?\(\s*${STR}`, "g"))) add(m[1]);
    for (const m of src.matchAll(new RegExp(String.raw`(?<![\w.])tn\([^,"]+,\s*${STR}\s*,\s*${STR}`, "g"))) {
      add(m[1]);
      add(m[2]);
    }
  }
  return keys;
}

/** Every part of a language, merged (the app loads them all: i18n.tsx) — and keys two parts translate differently. */
async function dict(lang: string): Promise<{ all: Record<string, string>; clashes: string[] }> {
  const dir = join(SRC, "i18n", lang);
  const all: Record<string, string> = {};
  const from: Record<string, string> = {};
  const clashes: string[] = [];
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".ts")).sort()) {
    for (const [k, v] of Object.entries((await import(pathToFileURL(join(dir, f)).href)).default as Record<string, string>)) {
      if (k in all && all[k] !== v) clashes.push(`${k}: "${all[k]}" (${from[k]}) / "${v}" (${f})`);
      all[k] = v;
      from[k] = f;
    }
  }
  return { all, clashes };
}

const marks = (s: string): string[] => [...s.matchAll(/\{\w+\}|<\/?\d+\/?>/g)].map((m) => m[0]).sort();

describe("the workspace UI's texts", async () => {
  const keys = keysInSource();
  const de = await dict("de");
  const fr = await dict("fr");
  const langs = [["German", de.all, de.clashes], ["French", fr.all, fr.clashes]] as const;

  it("finds the texts the code translates", () => {
    assert.ok(keys.has("Language"));
  });

  for (const [name, d, clashes] of langs) {
    it(`a text has one ${name} text, in every part that has it — a word with two meanings gets a hint ("start@@date")`, () => {
      assert.deepEqual(clashes, []);
    });

    it(`every text has a ${name} one, with the same values and tags`, () => {
      const missing = [...keys].filter(([k]) => !d[k]).map(([k, f]) => `${f}: ${k}`);
      assert.deepEqual(missing, [], `${missing.length} texts without a ${name} text`);
      const off = [...keys.keys()].filter((k) => marks(k).join(" ") !== marks(d[k]).join(" "));
      assert.deepEqual(off, [], "values or tags differ");
    });

    it(`no ${name} text is left over`, () => {
      assert.deepEqual(Object.keys(d).filter((k) => !keys.has(k)), []);
    });
  }
});
