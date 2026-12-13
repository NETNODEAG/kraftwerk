import { createHash } from "node:crypto";

/**
 * What the pages this server sends may load and run, said to the browser
 * (Content-Security-Policy) — the layer under the sanitizers. The inspector
 * shows what agents wrote in a dozen places, in a page whose scripts act as
 * the person: approve a request, read a secret, start a run. Each of those
 * places sanitizes; this is what holds when one of them misses.
 *
 * - Scripts come from the page's own files, and the few inline ones are
 *   named by their hash. Markup that reaches the page by any way — a
 *   handler attribute, a `<script>`, a `javascript:` link — does not run.
 * - No other site frames a page of ours. A machine trusts its own browser
 *   without a sign-in, so a page that frames http://localhost:<port> and
 *   lays its own picture over it has the person's clicks ("approve").
 * - A form posts to us or not at all; no `<base>`, no plugins.
 *
 * Styles stay open (`'unsafe-inline'`): slides carry their own, React sets
 * them, and a style runs nothing. Pictures and frames from the web stay
 * open too — slides, the map, the browser panel and embeds are made of
 * them.
 */

/** A script's name in a policy: the hash of its text, exactly as it stands between the tags. */
export const scriptHash = (script: string): string => `'sha256-${createHash("sha256").update(script).digest("base64")}'`;

/** The inline scripts of a page as the browser will hash them (data blocks — `type="application/json"` — run nothing and need no name). */
export function inlineScripts(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/\bsrc\s*=/.test(m[1]) || /type\s*=\s*["']?application\/json/i.test(m[1])) continue;
    out.push(m[2]);
  }
  return out;
}

/** Headers every page of ours carries, whatever its policy: not framed by another site (for browsers that predate `frame-ancestors`), read as what it says it is. */
const ALWAYS = { "x-frame-options": "SAMEORIGIN", "x-content-type-options": "nosniff" } as const;

/** `host` as it may stand in a header: a name or number with a port, nothing else. */
const cleanHost = (host: string | undefined): string => (host && /^[\w.\-:[\]]{1,255}$/.test(host) ? host : "");

/**
 * The inspector's own page (the built web UI's index.html). `html` is the
 * file as it is sent — its inline scripts (the theme, set before the first
 * paint) are the only ones named. `host` is the request's, for the socket:
 * `'self'` covers ws:// in current browsers, an older Safari wants it said.
 */
export function shellHeaders(html: string, host?: string): Record<string, string> {
  const own = cleanHost(host);
  const policy = [
    "default-src 'self'",
    `script-src 'self' ${inlineScripts(html).map(scriptHash).join(" ")}`.trimEnd(),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https: http:",
    "font-src 'self' data:",
    "media-src 'self' data: blob:",
    `connect-src 'self' data: blob:${own ? ` ws://${own} wss://${own}` : ""}`,
    "frame-src 'self' data: blob: https: http:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'self'",
  ].join("; ");
  return { ...ALWAYS, "content-security-policy": policy };
}

/**
 * A page this server writes itself (the hub, the doctor, pairing, "not
 * running", a sign-in problem). `scripts` are its inline scripts, each a
 * constant of the code: text from a workspace or a request is never part
 * of one — it goes into a data block or an attribute — so nothing that is
 * written into the page can run. Such a page loads nothing but itself.
 */
export function pageHeaders(scripts: string[] = []): Record<string, string> {
  const policy = [
    "default-src 'none'",
    `script-src ${scripts.length ? scripts.map(scriptHash).join(" ") : "'none'"}`,
    "style-src 'unsafe-inline'",
    "img-src 'self' data:",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'self'",
  ].join("; ");
  return { ...ALWAYS, "content-security-policy": policy };
}

/** Headers for the inspector's other files (scripts, styles, fonts). */
export const assetHeaders = (): Record<string, string> => ({ "x-content-type-options": "nosniff" });

/* ---------- the embed frame ---------- */

/** Where the embed frame answers, under the inspector's own address (and a workspace's prefix). */
export const EMBED_PATH = "/~embed.html";

/**
 * The frame an HTML embed is shown in (a slide's `embed` slot written as
 * HTML: a chart with its script). It used to be the iframe's `srcdoc`, and
 * a srcdoc takes over the policy of the page around it — under the
 * inspector's, the embed's own script would not run. So the embed gets a
 * document of its own: this page, sandboxed by its header (no origin of
 * ours, whoever opens it and however), which waits for its HTML from the
 * page that framed it and writes it into itself. What an embed may do is
 * what it could before: run in a sandbox, without a way to our page.
 */
const EMBED_SCRIPT =
  `addEventListener("message",function take(e){if(e.source!==parent||!e.data||typeof e.data.html!=="string")return;removeEventListener("message",take);` +
  `document.open();document.write(e.data.html);document.close()});parent.postMessage({kraftwerkEmbed:"ready"},"*");`;
export const EMBED_PAGE = `<!doctype html><meta charset="utf-8"><title>embed</title><script>${EMBED_SCRIPT}</script>`;
export const embedHeaders = (): Record<string, string> => ({
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-cache",
  "x-content-type-options": "nosniff",
  "content-security-policy": "sandbox allow-scripts allow-popups allow-forms; frame-ancestors 'self'",
});
