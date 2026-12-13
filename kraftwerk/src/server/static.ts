import { promises as fs } from "node:fs";
import type http from "node:http";
import path from "node:path";
import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";
import { MIME } from "./api/mime.js";
import { json } from "./api/router.js";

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

/** What the browser takes, the better one first; undefined for neither. */
function encodingFor(req: http.IncomingMessage): Encoding | undefined {
  const accepts = String(req.headers["accept-encoding"] ?? "")
    .split(",")
    .map((s) => s.trim().split(";"))
    .filter(([, q]) => !/^q=0(\.0*)?$/.test((q ?? "").trim()))
    .map(([name]) => name.trim().toLowerCase());
  return accepts.includes("br") ? "br" : accepts.includes("gzip") ? "gzip" : undefined;
}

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

export async function serveStatic(req: http.IncomingMessage, res: http.ServerResponse, staticDir: string, pathname: string): Promise<void> {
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
