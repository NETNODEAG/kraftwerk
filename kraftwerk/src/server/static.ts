import { promises as fs } from "node:fs";
import type http from "node:http";
import path from "node:path";
import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";
import { MIME } from "./api/mime.js";
import { encodingFor, json } from "./api/router.js";
import { assetHeaders, EMBED_PAGE, EMBED_PATH, embedHeaders, shellHeaders } from "./page-policy.js";

/**
 * The inspector's own files (the built web UI). Text is sent compressed where the browser takes it: the
 * page's script is 1.4 MB as it stands and about a quarter of that packed — nothing on this machine,
 * a wait on a phone or through the relay. A file is packed once and kept while it is unchanged on disk
 * (the built names carry a hash, index.html is checked each time), so a request costs one stat.
 */

const PACKABLE = new Set([".html", ".js", ".mjs", ".css", ".svg", ".json", ".txt", ".map"]);
/** Below this a packed file saves nothing worth the header. */
const MIN_BYTES = 1024;
/** Packed files kept in memory; the whole built UI is a few megabytes packed. The oldest go first. */
const MAX_KEPT = 500;

const pack = {
  br: (data: Buffer): Promise<Buffer> =>
    promisify(brotliCompress)(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 5, [constants.BROTLI_PARAM_SIZE_HINT]: data.length } }),
  gzip: (data: Buffer): Promise<Buffer> => promisify(gzip)(data),
};
type Encoding = keyof typeof pack;

/** By file and encoding: the packed bytes of the file as it was (`key`: size and time of change). */
const kept = new Map<string, { key: string; body: Promise<Buffer> }>();

async function packed(abs: string, key: string, encoding: Encoding): Promise<Buffer> {
  const id = `${encoding} ${abs}`;
  const hit = kept.get(id);
  if (hit?.key === key) return hit.body;
  const body = fs.readFile(abs).then(pack[encoding]);
  kept.delete(id);
  kept.set(id, { key, body });
  if (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value!);
  // A file that could not be read or packed is not kept: the next request tries again.
  body.catch(() => kept.get(id)?.body === body && kept.delete(id));
  return body;
}

/** The shell's policy headers by the file they were read from (`key`: size and time of change): the page's inline scripts are named in them. */
const shellKept = new Map<string, { key: string; html: Promise<string> }>();
async function shellPolicy(abs: string, key: string, host: string | undefined): Promise<Record<string, string>> {
  let hit = shellKept.get(abs);
  if (hit?.key !== key) shellKept.set(abs, (hit = { key, html: fs.readFile(abs, "utf8") }));
  return shellHeaders(await hit.html, host);
}

export async function serveStatic(req: http.IncomingMessage, res: http.ServerResponse, staticDir: string, pathname: string): Promise<void> {
  // The frame an HTML embed is shown in (page-policy.ts): a page of the server's own, not a file of the build.
  if (pathname === EMBED_PATH) {
    res.writeHead(200, { ...embedHeaders(), "content-length": Buffer.byteLength(EMBED_PAGE) });
    return void res.end(req.method === "HEAD" ? undefined : EMBED_PAGE);
  }
  // SPA: unknown paths fall back to index.html (routing is client-side).
  const rel = pathname === "/" ? "index.html" : pathname.slice(1);
  let abs = path.resolve(staticDir, rel);
  if (!abs.startsWith(path.resolve(staticDir) + path.sep) && abs !== path.resolve(staticDir)) {
    return json(res, { error: "not found" }, 404);
  }
  let st = await fs.stat(abs).catch(() => null);
  if (!st?.isFile()) {
    abs = path.join(staticDir, "index.html");
    st = await fs.stat(abs).catch(() => null);
  }
  if (!st?.isFile()) return json(res, { error: "inspector assets missing" }, 500);
  const ext = path.extname(abs).toLowerCase();
  const headers: Record<string, string | number> = {
    "content-type": MIME[ext] ?? "application/octet-stream",
    // Vite emits content-hashed asset names; index.html must stay fresh.
    "cache-control": abs.endsWith("index.html") ? "no-store" : "public, max-age=31536000, immutable",
  };
  // What the page may load and who may frame it (page-policy.ts); every other file is read as what it says it is.
  // The address the browser used: behind a proxy (a tunnel, a sandbox's public origin) that is the forwarded one.
  const forwarded = [req.headers["x-forwarded-host"]].flat()[0]?.split(",")[0]?.trim();
  Object.assign(headers, ext === ".html" ? await shellPolicy(abs, `${st.size}:${st.mtimeMs}`, forwarded || req.headers.host) : assetHeaders());
  const packable = PACKABLE.has(ext) && st.size >= MIN_BYTES;
  // The answer depends on what the browser said it takes, for anything between that keeps a copy.
  if (packable) headers.vary = "accept-encoding";
  const encoding = packable ? encodingFor(req) : undefined;
  const body = encoding ? await packed(abs, `${st.size}:${st.mtimeMs}`, encoding) : await fs.readFile(abs);
  if (encoding) headers["content-encoding"] = encoding;
  headers["content-length"] = body.length;
  res.writeHead(200, headers);
  res.end(req.method === "HEAD" ? undefined : body);
}
