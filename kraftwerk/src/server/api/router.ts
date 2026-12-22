import { createHash } from "node:crypto";
import type http from "node:http";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import * as z from "zod";
import { forwardedHost } from "../bind.js";
import { touch } from "../live.js";
import { runAs } from "../../core/person.js";
import { personOf } from "../person.js";
import { actsAsMember, type Trust } from "../trust.js";

/**
 * The API's routing: every endpoint is one named route — an RPC-style name
 * (`projects.get`), an HTTP method + path pattern, and a handler that
 * returns its result instead of writing the response. The name and the
 * result type are the contract other clients build on (see api/index.ts);
 * HTTP is one transport for it. Handlers that must own the response — SSE
 * streams, file downloads, raw uploads — are marked `raw` and write to
 * `c.res` themselves.
 *
 * A route with a `body` schema (zod) gets its JSON body validated before
 * the handler runs — a mismatch is a 400 naming the field — and `c.body()`
 * returns the parsed value with the schema's type. Clients see the
 * schema's input type for `body` (api/index.ts `ApiBody`).
 */

export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface Ctx<B = Record<string, unknown>> {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  url: URL;
  /** Path parameters, already URI-decoded (`:slug` → params.slug). */
  params: Record<string, string>;
  query: URLSearchParams;
  /** The JSON body (parsed by the route's schema when it has one); an empty body is `{}`, malformed JSON a 400. Read once. */
  body<T = B>(): Promise<T>;
  /** Who is asking (see trust.ts). */
  trust: Trust;
}

/** A result with a status other than 200 (201 created, 409 with a body, …), and headers for HTTP (a cookie); the socket ignores them. */
export class Reply<B> {
  constructor(readonly status: number, readonly body: B, readonly headers: Record<string, string> = {}) {}
}
export const reply = <B>(status: number, body: B, headers?: Record<string, string>): Reply<B> => new Reply(status, body, headers);

/** A refusal with a status; the body is `{error}` unless given. */
export class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly body: unknown = { error: message }) {
    super(message);
  }
}
export function fail(status: number, message: string): never {
  throw new ApiError(status, message);
}

export interface RouteDef<N extends string, P extends string = string, S extends z.ZodType | undefined = z.ZodType | undefined> {
  name: N;
  method: Method;
  /** `/api/projects/:slug/log` — literal segments win over parameters. */
  path: P;
  summary: string;
  /** Status for an Error the handler throws (not an ApiError); default 500. */
  errors?: number | ((message: string) => number);
  /** The handler writes the response itself (streams, files). HTTP only. */
  raw?: boolean;
  /** The request body is the bytes of a file (`c.req`), not JSON. HTTP only. */
  upload?: boolean;
  /** The JSON body's schema: validated before the handler, typed for clients. */
  body?: S;
  /**
   * Who may call it. Default: anyone trusted — this machine, a paired
   * device, and a workspace's member where the route's family is open to
   * members (MEMBER_FAMILIES). `public`: also unpaired callers (pairing,
   * the protocol). `local`: this machine only (managing devices).
   */
  access?: "public" | "local";
  /** Not a GET, but nothing anyone watches changes by it (a key typed in a terminal): the watches are left alone. */
  quiet?: boolean;
}

/** What `c.body()` returns: the schema's output, else a loose object. */
export type BodyOf<S> = S extends z.ZodType ? z.output<S> : Record<string, unknown>;

export interface Route<N extends string = string, R = unknown, P extends string = string, S extends z.ZodType | undefined = z.ZodType | undefined> extends RouteDef<N, P, S> {
  handle(c: Ctx<BodyOf<S>>): Promise<R>;
}

export function route<const N extends string, R, const P extends string, S extends z.ZodType | undefined = undefined>(
  def: RouteDef<N, P, S>,
  handle: (c: Ctx<BodyOf<S>>) => Promise<R>,
): Route<N, R, P, S> {
  return { ...def, handle };
}

/** A route's body schema input: what a client sends. */
export type BodyInputOf<R> = R extends Route<string, unknown, string, infer S> ? (S extends z.ZodType ? z.input<S> : unknown) : never;

/** Validate a body against the route's schema: the parsed value, or a 400 naming what is wrong. */
function validate(route: Route, raw: unknown): unknown {
  if (!route.body) return raw;
  const r = route.body.safeParse(raw);
  if (!r.success) throw new ApiError(400, z.prettifyError(r.error));
  return r.data;
}

/** The 200 body of a route's result. */
export type ResultOf<R> = R extends Route<string, infer T, string, z.ZodType | undefined> ? (T extends Reply<infer B> ? B : T) : never;
/** A route's path pattern, as a literal type. */
export type PathOf<R> = R extends Route<string, unknown, infer P, z.ZodType | undefined> ? P : never;

/** Maps an error message to a status by the usual wording: "no <thing>" is 404, "… are off" 409, else 400. */
export const statusByMessage =
  (missing: RegExp) =>
  (message: string): number =>
    missing.test(message) ? 404 : /are off/.test(message) ? 409 : 400;

interface Compiled {
  route: Route;
  parts: string[];
  /** Literal segments score higher, so `/boards/default` beats `/boards/:board`. */
  rank: number;
}

export interface Router {
  routes: readonly Route[];
  handle(req: http.IncomingMessage, res: http.ServerResponse, url: URL, trust: Trust): Promise<void>;
  /**
   * Run a route by name without HTTP (the socket): path parameters by name,
   * `query` and `body` beside them. Raw and upload routes are refused.
   */
  invoke(name: string, input: Record<string, unknown>, trust: Trust): Promise<{ status: number; data: unknown }>;
  /** Why `trust` may not call route `name` ({status, error}), or undefined when it may. */
  allowed(name: string, trust: Trust): { status: number; error: string } | undefined;
}

/**
 * What a member (trust.ts `actsAsMember`: a member session over the relay,
 * see members.ts; a member signed in to a sandbox from outside) may
 * call: the workspace's content, family by family (a route's family is its
 * name up to the first dot). Every other family is the machine's own
 * business — its workspaces, devices, cloud record, settings, harnesses,
 * updates, restarts, identity, trash — and so is a family that is new:
 * closed to members until it is named here (test/api/member-access.test.ts
 * pins what is refused). server.ts already keeps the session inside its
 * workspace; this keeps it out of the machine.
 */
const MEMBER_FAMILIES = new Set([
  "agents",
  "attention",
  "boards",
  "chats",
  "contacts",
  "dictation",
  "events",
  "files",
  "git",
  "knowledge",
  "me",
  "meta",
  "notifications",
  "places",
  "presentations",
  "projects",
  "refs",
  "repos",
  "routines",
  "runs",
  "search",
  "skills",
  "tasks",
  "temp",
  "vibeables",
  "whiteboards",
  "workflows",
]);
/** …and asking who it is. */
const MEMBER_ALLOWED = new Set(["devices.self"]);
const openToMembers = (route: Route): boolean => route.access !== "local" && (MEMBER_ALLOWED.has(route.name) || MEMBER_FAMILIES.has(route.name.split(".")[0]));

/** Why a caller may not use a route, or undefined when it may. */
function refusal(route: Route, trust: Trust): ApiError | undefined {
  if (route.access === "public") return undefined;
  if (trust.kind === "none") return new ApiError(401, "pair this device first", { error: "pair this device first", pair: true });
  if (actsAsMember(trust) && !openToMembers(route)) {
    return new ApiError(403, `${route.name} is not open to a workspace member — only to the machine kraftwerk runs on`);
  }
  if (route.access === "local" && trust.kind !== "local") return new ApiError(403, "only on the machine kraftwerk runs on");
  return undefined;
}

/**
 * Why a GET is refused for where the browser sends it from, or undefined when it is not. A POST from another
 * site is refused in server.ts (`sameOrigin`); a GET used to pass whoever caused it, on the thought that a GET
 * changes nothing. It need not change anything to be worth causing — a route that starts a browser or asks an
 * agent costs the machine each time — and "changes nothing" is a promise every future route would have to keep.
 * So the browser's own word on the request (Fetch Metadata, which a page cannot set or drop) decides:
 *
 * - From another site — a page on the web, another program's page on this machine, an app preview or a run's
 *   HTML file in their sandbox: not answered. The API is for the inspector's page and for programs (the CLI, a
 *   paired app), which send no such header.
 * - Loaded as a picture or a frame: only what is a file or a stream (`raw` routes — a run's picture in a chat
 *   is one). A route that answers JSON is asked by a program, or opened as a page by a person; text that names
 *   one as a picture (`![](/api/…)`, same origin, no click) gets nothing and starts nothing.
 * - Loaded as a script or a worker: nothing, a file neither. The page's policy lets it run what its own address
 *   serves (page-policy.ts `script-src 'self'`), and the API serves from that address what agents wrote — a
 *   run's file, a chat's attachment. The app's own scripts are not the API's (static.ts).
 *
 * A browser sends Fetch Metadata only where the address is one it trusts (https, localhost). At a plain-http
 * name on the network — a container behind its port, KRAFTWERK_UI_TRUST_NETWORK — it says nothing, like a
 * program. There what it does send decides: an Origin or a Referer that names another site. A page can ask its
 * browser to leave the Referer out, so this is the common case closed and not the whole of it; https closes it.
 */
export function strayGet(route: { raw?: boolean }, req: http.IncomingMessage): string | undefined {
  const site = req.headers["sec-fetch-site"];
  if (site === "cross-site" || site === "same-site") return "a request from another site is refused";
  if (site === undefined && fromElsewhere(req)) return "a request from another site is refused";
  const dest = req.headers["sec-fetch-dest"];
  if (loadedAsCode(req)) return `not loaded as ${String(dest)}: nothing the API serves is the page's code`;
  if (!route.raw && typeof dest === "string" && dest !== "empty" && dest !== "document") return `not loaded as ${dest}: this route answers a program`;
  return undefined;
}

/** Fetch destinations whose answer the page would run. */
const RUNS_AS_CODE = new Set(["script", "worker", "sharedworker", "serviceworker", "audioworklet", "paintworklet"]);
/** Whether the browser asks for this to run it: as a script or one of the workers. */
export const loadedAsCode = (req: http.IncomingMessage): boolean => RUNS_AS_CODE.has(String(req.headers["sec-fetch-dest"] ?? ""));

/** Without Fetch Metadata: whether the Origin or the Referer the browser sent names another host than the one it addressed. */
function fromElsewhere(req: http.IncomingMessage): boolean {
  const from = req.headers.origin ?? req.headers.referer;
  if (typeof from !== "string" || !from) return false;
  // As `sameOrigin` in server.ts: behind a proxy the browser addressed X-Forwarded-Host.
  const host = forwardedHost(req) || req.headers.host;
  if (!host) return false;
  try {
    const o = new URL(from);
    return o.host !== new URL(`${o.protocol}//${host}`).host;
  } catch {
    // "null" (a sandboxed frame), or nothing a browser writes.
    return true;
  }
}

/** What a thrown error becomes: an ApiError's status and body, else the route's mapping. */
function failure(route: Route, err: unknown): { status: number; data: unknown } {
  if (err instanceof ApiError) return { status: err.status, data: err.body };
  const message = (err as Error).message;
  return { status: typeof route.errors === "function" ? route.errors(message) : (route.errors ?? 500), data: { error: message } };
}

/** What the caller takes packed, the better one first; undefined for neither. */
export function encodingFor(req: http.IncomingMessage): "br" | "gzip" | undefined {
  const accepts = String(req.headers["accept-encoding"] ?? "")
    .split(",")
    .map((s) => s.trim().split(";"))
    .filter(([, q]) => !/^q=0(\.0*)?$/.test((q ?? "").trim()))
    .map(([name]) => name.trim().toLowerCase());
  return accepts.includes("br") ? "br" : accepts.includes("gzip") ? "gzip" : undefined;
}

/** Below this a packed answer saves nothing worth the header. */
const PACK_MIN = 1024;
/**
 * An answer is packed as it is made, so the fastest level: measured on a list of 370 chats (182 KB), brotli 1
 * takes 0.3 ms for 30 KB, gzip 1 0.8 ms for 34 KB — a higher level buys a tenth less for several times the time.
 */
const packJson = {
  br: (text: string): Buffer => brotliCompressSync(text, { params: { [constants.BROTLI_PARAM_QUALITY]: 1, [constants.BROTLI_PARAM_SIZE_HINT]: Buffer.byteLength(text) } }),
  gzip: (text: string): Buffer => gzipSync(text, { level: 1 }),
};

/**
 * A JSON answer, packed where the caller takes it (a list of chats is a sixth of its size packed). `tagged`:
 * the answer carries a tag of its content (`etag`), and a caller that asks again with that tag
 * (`if-none-match`) while nothing changed is told 304 and sent no body — what a client without a socket
 * (through the relay) polls for costs it a list only when the list changed. The tag is weak: the same
 * content, whichever way it is packed.
 */
export function json(res: http.ServerResponse, body: unknown, status = 200, headers: Record<string, string> = {}, tagged = false): void {
  // A late error on an SSE response must not try to write headers again.
  if (res.headersSent) return void res.end();
  const text = JSON.stringify(body) ?? "";
  const head: Record<string, string | number> = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers };
  const req = res.req as http.IncomingMessage | undefined;
  if (tagged && req) {
    const etag = `W/"${createHash("sha1").update(text).digest("base64url")}"`;
    const known = String(req.headers["if-none-match"] ?? "")
      .split(",")
      .map((t) => t.trim());
    if (known.includes(etag)) {
      res.writeHead(304, { etag, "cache-control": "no-store" });
      return void res.end();
    }
    head.etag = etag;
  }
  const encoding = req && text.length >= PACK_MIN ? encodingFor(req) : undefined;
  if (text.length >= PACK_MIN) head.vary = "accept-encoding";
  if (!encoding) {
    res.writeHead(status, head);
    return void res.end(text);
  }
  const packed = packJson[encoding](text);
  res.writeHead(status, { ...head, "content-encoding": encoding, "content-length": packed.length });
  res.end(packed);
}

/** The largest JSON body a route reads, in bytes — over HTTP and over the socket (socket.ts). */
export const MAX_BODY = 1_000_000;

/**
 * A request's JSON body as text, at most MAX_BODY bytes. A larger one is answered with 413 and not kept: its
 * announced length is refused before a byte is read, and one that grows past the limit is dropped where it
 * stands — the connection closes a moment later, once the answer had time to leave. (It used to go on being
 * collected after the refusal, so a public route such as pairing could be made to hold any amount of memory.)
 */
export function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const refuse = (): void => {
      chunks.length = 0;
      req.off("data", onData);
      req.resume();
      setTimeout(() => req.destroy(), 1000).unref();
      reject(new ApiError(413, "body too large"));
    };
    const onData = (c: Buffer): void => {
      size += c.length;
      if (size > MAX_BODY) refuse();
      else chunks.push(c);
    };
    if (Number(req.headers["content-length"]) > MAX_BODY) return refuse();
    req.on("data", onData);
    // Decoded once, whole: a character split across two chunks stays one character.
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/** A raw upload body (attachments), capped at `max` bytes. */
export function readRawBody(req: http.IncomingMessage, max: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > max) {
        reject(new Error(`file too large (max ${Math.round(max / 1_000_000)} MB)`));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function decode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    throw new ApiError(400, "malformed path");
  }
}

export function createRouter(routes: readonly Route[]): Router {
  const names = new Set<string>();
  const compiled: Compiled[] = routes.map((route) => {
    if (names.has(route.name)) throw new Error(`duplicate route name ${route.name}`);
    names.add(route.name);
    const parts = route.path.split("/").filter(Boolean);
    return { route, parts, rank: parts.reduce((n, p, i) => n + (p.startsWith(":") ? 0 : 2 ** (parts.length - i)), 0) };
  });
  compiled.sort((a, b) => b.rank - a.rank);
  const byName = new Map(routes.map((r) => [r.name, r]));

  const match = (method: string, seg: string[]): { route: Route; params: Record<string, string> } | undefined => {
    for (const c of compiled) {
      if (c.route.method !== method || c.parts.length !== seg.length) continue;
      const params: Record<string, string> = {};
      let ok = true;
      for (let i = 0; i < seg.length && ok; i++) {
        if (c.parts[i].startsWith(":")) params[c.parts[i].slice(1)] = seg[i];
        else ok = c.parts[i] === seg[i];
      }
      if (ok) return { route: c.route, params };
    }
    return undefined;
  };

  return {
    routes,
    async handle(req, res, url, trust) {
      const seg = url.pathname.split("/").filter(Boolean);
      const found = match(req.method ?? "GET", seg);
      // An unpaired caller learns nothing about which routes exist.
      if (!found) return trust.kind === "none" ? json(res, { error: "pair this device first", pair: true }, 401) : json(res, { error: "not found" }, 404);
      const { route } = found;
      const refused = refusal(route, trust);
      if (refused) return json(res, refused.body, refused.status);
      const stray = route.method === "GET" ? strayGet(route, req) : undefined;
      if (stray) return json(res, { error: stray }, 403);
      let bodyRead: Promise<unknown> | undefined;
      try {
        const params = Object.fromEntries(Object.entries(found.params).map(([k, v]) => [k, decode(v)]));
        const c: Ctx = {
          req,
          res,
          url,
          params,
          trust,
          query: url.searchParams,
          body: <T>() =>
            (bodyRead ??= readBody(req).then((raw) => {
              if (!raw.trim()) return validate(route, {});
              let parsed: unknown;
              try {
                parsed = JSON.parse(raw);
              } catch {
                throw new ApiError(400, "invalid JSON body");
              }
              return validate(route, parsed);
            })) as Promise<T>,
        };
        // Whoever asks is who a human change is signed with (core/person.ts).
        const result = await runAs(() => personOf(trust), () => route.handle(c));
        if (route.method !== "GET" && !route.quiet) touch();
        if (route.raw) return;
        if (result instanceof Reply) return json(res, result.body, result.status, result.headers);
        // What a GET answers can be asked for again: tagged, so an unchanged one is not sent twice.
        return json(res, result, 200, {}, route.method === "GET");
      } catch (err) {
        const f = failure(route, err);
        return json(res, f.data, f.status);
      }
    },
    allowed(name, trust) {
      const route = byName.get(name);
      if (!route) return { status: 404, error: `no route ${name}` };
      const refused = refusal(route, trust);
      return refused ? { status: refused.status, error: refused.message } : undefined;
    },
    async invoke(name, input, trust) {
      const route = byName.get(name);
      if (!route) return { status: 404, data: { error: `no route ${name}` } };
      const refused = refusal(route, trust);
      if (refused) return { status: refused.status, data: refused.body };
      if (route.raw || route.upload) return { status: 400, data: { error: `${name} is HTTP only` } };
      try {
        const params: Record<string, string> = {};
        for (const p of route.path.split("/")) if (p.startsWith(":")) params[p.slice(1)] = String(input[p.slice(1)] ?? "");
        const query = new URLSearchParams();
        for (const [k, v] of Object.entries((input.query as Record<string, unknown> | undefined) ?? {}))
          if (v !== undefined && v !== null && v !== false) query.set(k, v === true ? "1" : String(v));
        const c: Ctx = {
          // No HTTP request behind an invoke; only raw and upload routes read these.
          req: undefined as never,
          res: undefined as never,
          url: new URL(`http://invoke${route.path}`),
          params,
          query,
          trust,
          body: async <T>() => validate(route, input.body ?? {}) as T,
        };
        const result = await runAs(() => personOf(trust), () => route.handle(c));
        if (route.method !== "GET" && !route.quiet) touch();
        return result instanceof Reply ? { status: result.status, data: result.body } : { status: 200, data: result };
      } catch (err) {
        return failure(route, err);
      }
    },
  };
}
