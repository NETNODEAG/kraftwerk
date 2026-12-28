import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { routes } from "../../src/server/api/index.js";

/**
 * Asks every GET route there is, each parameter and each query name with each of `values`, and returns the addresses
 * whose answer holds one of `words`. The routes come from the router and the query names from the handlers' source:
 * a route written tomorrow is asked without anyone thinking of it here.
 */
export async function sweep(ask: (p: string, signal: AbortSignal) => Promise<Response>, opts: { values: string[]; words: string[]; skip?: RegExp; /** Also found: an answer this says no good of. */ bad?: (res: Response, text: string) => boolean; /** Query names that choose where to look (a scope): each of their values with each other name. */ choices?: Record<string, string[]> }): Promise<{ found: string[]; asked: number }> {
  // Thousands of requests, none of which depends on the order of the others: setup.mjs's delays would only add up.
  delete process.env.TEST_JITTER;
  const names = await queryNames();
  const paths = new Set<string>();
  for (const r of routes) {
    if (r.method !== "GET" || opts.skip?.test(r.name)) continue;
    const params = [...r.path.matchAll(/:(\w+)/g)].map((m) => m[1]);
    const fill = (pick: (name: string) => string) => r.path.replace(/:(\w+)/g, (_, n: string) => encodeURIComponent(pick(n)));
    for (const v of params.length ? opts.values : [""]) {
      // The value everywhere, then in one place while the others name what is there.
      const at = new Set([fill(() => v)]);
      for (const one of params) for (const other of opts.values.slice(0, 2)) at.add(fill((n) => (n === one ? v : other)));
      const own = names.get(r.name.split(".")[0]) ?? new Set<string>();
      for (const p of at) {
        paths.add(p);
        // Of a thing that is there, everything is asked for by name.
        const asked = params.length && v !== opts.values[0] ? [v] : opts.values;
        for (const q of own) for (const w of asked) paths.add(`${p}?${q}=${encodeURIComponent(w)}`);
        for (const [choice, of] of Object.entries(opts.choices ?? {}))
          if (own.has(choice)) for (const c of of) for (const q of own) if (q !== choice) for (const w of asked) paths.add(`${p}?${choice}=${encodeURIComponent(c)}&${q}=${encodeURIComponent(w)}`);
      }
    }
  }
  const queue = [...paths];
  const found: string[] = [];
  const one = async () => {
    for (let p = queue.pop(); p; p = queue.pop()) {
      const stop = new AbortController();
      const timer = setTimeout(() => stop.abort(), /\/events(\?|$)/.test(p) ? 300 : 10_000);
      try {
        const res = await ask(p, stop.signal);
        const text = /event-stream/.test(res.headers.get("content-type") ?? "") ? await firstWords(res) : Buffer.from(await res.arrayBuffer()).toString("latin1");
        // An answer may repeat what was asked for: that tells nobody anything.
        if (opts.words.some((w) => text.includes(w) && !decodeURIComponent(p).includes(w)) || opts.bad?.(res, text)) found.push(p);
      } catch (err) {
        // A stream that has nothing to say does not even begin.
        if (stop.signal.aborted && /\/events(\?|$)/.test(p)) continue;
        throw stop.signal.aborted ? new Error(`${p} did not answer within 10 s`) : err;
      } finally {
        clearTimeout(timer);
        stop.abort();
      }
    }
  };
  await Promise.all(Array.from({ length: 12 }, one));
  return { found: found.sort(), asked: paths.size };
}

/** Not asked by a test: what starts an agent or a browser, or goes out to the internet. */
export const SKIP = /^(update\.|harnesses\.|agents\.(options|sessions)$)|\.export$|^presentations\.slide$|^git\.commitDiff$/;

/** An event stream never ends: what it says in its first moment. */
async function firstWords(res: Response): Promise<string> {
  const reader = res.body!.getReader();
  let text = "";
  const end = Date.now() + 250;
  while (Date.now() < end) {
    const got = await Promise.race([reader.read(), new Promise<null>((r) => setTimeout(() => r(null), Math.max(1, end - Date.now())))]);
    if (!got || got.done) break;
    text += Buffer.from(got.value).toString("latin1");
  }
  await reader.cancel().catch(() => {});
  return text;
}

/** Route family → the query names its handlers read. */
async function queryNames(): Promise<Map<string, Set<string>>> {
  const dir = fileURLToPath(new URL("../../src/server/api/", import.meta.url));
  const out = new Map<string, Set<string>>();
  for (const f of (await readdir(dir)).filter((n) => n.endsWith(".ts"))) {
    const text = await readFile(path.join(dir, f), "utf8");
    const asked = [...text.matchAll(/(?:query|searchParams)\.(?:get|getAll|has)\("(\w+)"\)/g)].map((m) => m[1]);
    for (const m of text.matchAll(/name: "(\w+)\.\w[\w.]*"/g)) for (const q of asked) (out.get(m[1]) ?? out.set(m[1], new Set()).get(m[1])!).add(q);
  }
  return out;
}
