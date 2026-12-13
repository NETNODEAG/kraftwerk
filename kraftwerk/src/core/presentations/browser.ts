
/**
 * A headless browser for the exports that need the HTML drawn: slide PNGs
 * (what an agent looks at), the PDF, and the HTML pieces of a PowerPoint
 * file. playwright-core drives it — its own downloaded Chromium when the
 * machine has one (`npx playwright install chromium`), else the installed
 * Google Chrome. Without either, callers fall back to the PowerPoint
 * model's raster (core/presentations/export.ts) and say so.
 */

import net from "node:net";
import { ownAddress, startWebProxy, type WebProxyOptions } from "./web-proxy.js";

type Route = { request(): { url(): string }; abort(): Promise<void>; continue(): Promise<void> };
type Page = {
  setViewportSize(s: { width: number; height: number }): Promise<void>;
  setContent(html: string, o?: { waitUntil?: "load" | "networkidle" }): Promise<unknown>;
  route(url: string, handler: (route: Route) => unknown): Promise<void>;
  emulateMedia(o: { media: "print" | "screen" }): Promise<void>;
  locator(sel: string): { nth(i: number): { screenshot(o?: { type?: "png"; omitBackground?: boolean }): Promise<Buffer> }; count(): Promise<number> };
  pdf(o: Record<string, unknown>): Promise<Buffer>;
  evaluate<T>(fn: () => T | Promise<T>): Promise<T>;
};
type Browser = { newPage(): Promise<Page>; close(): Promise<void> };

let reason = "";

/** Why the last launch failed (for the fallback's warning). */
export const browserProblem = (): string => reason;

/** `proxy`: the only way out the browser gets (web-proxy.ts), loopback included — a browser keeps that off a proxy unless told. */
async function launch(proxy: string): Promise<Browser | null> {
  let pw: { chromium: { launch(o?: Record<string, unknown>): Promise<Browser> } };
  try {
    pw = (await import("playwright-core")) as unknown as typeof pw;
  } catch {
    reason = "playwright-core is not installed";
    return null;
  }
  const errors: string[] = [];
  for (const opts of [{}, { channel: "chrome" }, { channel: "msedge" }]) {
    try {
      return await pw.chromium.launch({ headless: true, proxy: { server: proxy, bypass: "<-loopback>" }, ...opts });
    } catch (err) {
      errors.push((err as Error).message.split("\n")[0]);
    }
  }
  reason = `no browser to render with (run \`npx playwright install chromium\` or install Google Chrome): ${errors[0] ?? ""}`;
  return null;
}

/** Hosts that are this machine or its own network, by name or number: localhost, loopback, private and link-local ranges, mDNS names. */
const OWN_NETWORK =
  /^(localhost|.+\.localhost|.+\.local|.+\.internal|0\.0\.0\.0|127(\.\d+){3}|10(\.\d+){3}|192\.168(\.\d+){2}|172\.(1[6-9]|2\d|3[01])(\.\d+){2}|169\.254(\.\d+){2}|\[::1?\]|\[f[cd][0-9a-f]{2}:.*\]|\[fe80:.*\])$/i;

/**
 * Whether the browser that draws a deck may load `url`. A deck is written by agents and by whoever may edit
 * the workspace, and its slides carry HTML of their own; the drawing ends up in a file a member or a device
 * downloads. So the browser loads pictures and embeds from the web and nothing else: no file of this machine
 * (`<iframe src="file:///…/.ssh/id_ed25519">` was drawn into the PDF), and nothing at this machine's own
 * address or on its network — a request from here to http://localhost:<port>/api/… is "this machine" to the
 * daemon, and its answer would be drawn the same way.
 *
 * This reads the address as it is written, and is the first of two looks: what a name resolves to, and where
 * a redirect leads, only the connection knows — every one of the browser's goes through web-proxy.ts.
 */
export function deckMayLoad(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol === "data:" || u.protocol === "blob:" || u.protocol === "about:") return true;
  if (u.protocol !== "http:" && u.protocol !== "https:") return false;
  // "localhost." is localhost; an address is judged as one, however it is written ([::ffff:7f00:1] is 127.0.0.1).
  const host = u.hostname.replace(/\.$/, "");
  const literal = host.replace(/^\[|\]$/g, "");
  if (net.isIP(literal)) return !ownAddress(literal);
  return !OWN_NETWORK.test(host);
}

/**
 * Open a standalone deck HTML (from html.ts) in print layout — every slide
 * stacked at its stage size, no scaling — and hand the page over. Null
 * when no browser can be started.
 *
 * The page is set as content, not opened from a file: a page with a file's
 * address may frame other files; one without (about:blank) may not, and
 * the deck needs none — html.ts inlined its pictures and fonts. Whatever
 * else it asks for goes through `deckMayLoad`, and reaches the network
 * through a proxy that connects to the web only (web-proxy.ts; `web` is for
 * its tests).
 */
export async function withDeckPage<T>(html: string, size: { width: number; height: number }, fn: (page: Page) => Promise<T>, web: WebProxyOptions = {}): Promise<T | null> {
  const done = await turn();
  try {
    return await drawn(html, size, fn, web);
  } finally {
    done();
  }
}

/**
 * A browser is the costliest thing an export starts (a process tree and a few hundred megabytes), and an export
 * is a GET: whatever asks for many at once — a script, a page full of addresses — gets them one after the other,
 * never a browser each. Two at a time, so one long deck does not hold up a second person's export.
 */
const MAX_BROWSERS = 2;
let drawing = 0;
const waiting: (() => void)[] = [];
/** How many exports are drawing and how many wait (for the test, and a look from outside). */
export const deckBrowsers = (): { drawing: number; waiting: number } => ({ drawing, waiting: waiting.length });
async function turn(): Promise<() => void> {
  if (drawing >= MAX_BROWSERS) await new Promise<void>((go) => waiting.push(go));
  else drawing++;
  // A turn handed over keeps the count: the one leaving gives its place to the next.
  return () => {
    const next = waiting.shift();
    if (next) next();
    else drawing--;
  };
}

async function drawn<T>(html: string, size: { width: number; height: number }, fn: (page: Page) => Promise<T>, web: WebProxyOptions): Promise<T | null> {
  const proxy = await startWebProxy(web);
  const browser = await launch(proxy.url);
  if (!browser) {
    await proxy.close();
    return null;
  }
  try {
    const page = await browser.newPage();
    await page.route("**/*", (route) => (deckMayLoad(route.request().url()) ? route.continue() : route.abort()));
    await page.setViewportSize(size);
    await page.emulateMedia({ media: "print" });
    await page.setContent(html, { waitUntil: "load" });
    await page.evaluate(() => (document as Document & { fonts: { ready: Promise<unknown> } }).fonts.ready.then(() => true));
    return await fn(page);
  } finally {
    await browser.close().catch(() => {});
    await proxy.close();
  }
}
