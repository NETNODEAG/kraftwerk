/**
 * What the pages this server sends may load and run, said to the browser
 * (Content-Security-Policy) — the layer under the sanitizers. The inspector
 * shows what agents wrote in a dozen places, in a page whose scripts act as
 * the person: approve a request, read a secret, start a run. Each of those
 * places sanitizes; this is what holds when one of them misses.
 *
 * - Scripts come from the page's own built files and nowhere else: no
 *   inline script, not even one named by its hash (the theme is set by a
 *   file, `web/public/theme.js`). Markup that reaches the page by any way
 *   — a handler attribute, a `<script>`, a `javascript:` link — does not run.
 *   Every page of the daemon is the web UI's (its own page, the doctor, a
 *   workspace that is not running): none is written as HTML by the server.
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

import { terminalsHere } from "./terminal-access.js";

/** Headers every page of ours carries, whatever its policy: not framed by another site (for browsers that predate `frame-ancestors`), read as what it says it is. */
const ALWAYS = { "x-frame-options": "SAMEORIGIN", "x-content-type-options": "nosniff" } as const;

/** `host` as it may stand in a header: a name or number with a port, nothing else. */
const cleanHost = (host: string | undefined): string => (host && /^[\w.\-:[\]]{1,255}$/.test(host) ? host : "");

/**
 * The inspector's own page (the built web UI's index.html), wherever it is
 * served. `host` is the request's, for the socket: `'self'` covers ws:// in
 * current browsers, an older Safari wants it said.
 */
export function shellHeaders(host?: string): Record<string, string> {
  const own = cleanHost(host);
  const policy = [
    "default-src 'self'",
    // The terminal is WebAssembly (ghostty-web): compiling that is allowed where there are terminals. JavaScript's own eval stays off.
    `script-src 'self'${terminalsHere() ? " 'wasm-unsafe-eval'" : ""}`,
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
 * The one page the server still writes itself: a sign-in problem (users.ts),
 * text and a link, no script at all — what it says comes from a request, so
 * it is escaped, and nothing in it could run anyway.
 */
export function pageHeaders(): Record<string, string> {
  const policy = [
    "default-src 'none'",
    "script-src 'none'",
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
