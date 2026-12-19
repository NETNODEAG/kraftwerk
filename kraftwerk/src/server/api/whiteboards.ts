import * as z from "zod";
import {
  createWhiteboard,
  deleteWhiteboard,
  getWhiteboard,
  listAllWhiteboards,
  listWhiteboards,
  openWhiteboards,
  saveWhiteboard,
  StaleWhiteboardError,
  whiteboardDir,
  whiteboardPicture,
  whiteboardPng,
  whiteboardPngProblem,
  type WhiteboardRef,
} from "../../core/whiteboards/index.js";
import { ApiError, fail, reply, route, type Ctx } from "./router.js";
import { inert } from "./mime.js";

/**
 * Whiteboards over the API. A board is addressed by its name and, for a
 * project's, `?project=<slug>`. `get` carries the parsed elements, the
 * source and the warnings; `save` takes the elements (the editor sends them
 * all, with the `updatedAt` it read them at) or the whole source; `svg` is
 * the board's picture, and `export` the file to download.
 */
const notFound = /^no (whiteboard|project)/;
/** 404 for what is not there, 409 for a name that is taken, 400 for a board that cannot be read or written as asked. */
const whiteboardErrors = (m: string): number => (notFound.test(m) ? 404 : /already exists|are off/.test(m) ? 409 : 400);

const SaveFields = z.object({
  /** The updatedAt the caller's copy was read at: a board changed since then is not overwritten (409 with the current updatedAt). */
  base: z.string().optional(),
  source: z.string().optional(),
  title: z.string().optional(),
  /** Every element of the board, as whiteboard.json holds them (checked by core/whiteboards/doc.ts). */
  elements: z.array(z.unknown()).optional(),
});

const CreateFields = z.object({
  project: z.string().optional(),
  title: z.string(),
  slug: z.string().optional(),
  source: z.string().optional(),
});

const refOf = (c: Ctx<any>): WhiteboardRef => {
  const project = c.query.get("project");
  return { ...(project ? { project } : {}), name: c.params.name };
};

const requireOn = async (): Promise<void> => {
  if ((await openWhiteboards()).off) fail(409, "whiteboards are off");
};

export const whiteboardRoutes = [
  route({ name: "whiteboards.list", method: "GET", path: "/api/whiteboards", summary: "the whiteboards: a project's with ?project=, every one with ?all=1, else the workspace's" }, async (c) => {
    if (c.query.get("all") === "1") {
      const opened = await openWhiteboards();
      return { enabled: !opened.off && !!opened.root, ...(opened.root ? { root: opened.root } : {}), whiteboards: await listAllWhiteboards(), ...(opened.error ? { error: opened.error } : {}) };
    }
    return listWhiteboards(c.query.get("project") ?? undefined);
  }),

  route({ name: "whiteboards.create", method: "POST", path: "/api/whiteboards", summary: "create a whiteboard (empty, or from `source`)", errors: whiteboardErrors, body: CreateFields }, async (c) => {
    await requireOn();
    const body = await c.body();
    return reply(201, await createWhiteboard({ ...(body.project ? { project: body.project } : {}), title: body.title, ...(body.slug ? { slug: body.slug } : {}), ...(body.source ? { source: body.source } : {}) }));
  }),

  route({ name: "whiteboards.get", method: "GET", path: "/api/whiteboards/:name", summary: "one whiteboard: its elements, source and warnings (?project=)", errors: whiteboardErrors }, async (c) => {
    await requireOn();
    const d = await getWhiteboard(refOf(c));
    if (!d) fail(404, `no whiteboard "${c.params.name}"`);
    return d!;
  }),

  route({ name: "whiteboards.save", method: "PUT", path: "/api/whiteboards/:name", summary: "save a whiteboard: the whole source, or title/elements (?project=)", errors: whiteboardErrors, body: SaveFields }, async (c) => {
    await requireOn();
    try {
      return await saveWhiteboard(refOf(c), await c.body());
    } catch (err) {
      if (err instanceof StaleWhiteboardError) throw new ApiError(409, err.message, { error: err.message, updatedAt: err.current });
      throw err;
    }
  }),

  route({ name: "whiteboards.delete", method: "DELETE", path: "/api/whiteboards/:name", summary: "move a whiteboard to the trash (?project=)", errors: whiteboardErrors }, async (c) => {
    await requireOn();
    await deleteWhiteboard(refOf(c));
    return { ok: true as const };
  }),

  // The picture as a picture: what the glance shows and what `![…](/api/whiteboards/<name>/svg)` shows in a chat.
  route({ name: "whiteboards.svg", method: "GET", path: "/api/whiteboards/:name/svg", summary: "the whiteboard drawn as SVG (?project=&width=<max px>)", errors: whiteboardErrors, raw: true }, async (c) => {
    await requireOn();
    const width = Number(c.query.get("width"));
    const svg = Buffer.from(await whiteboardPicture(refOf(c), width > 0 ? { maxWidth: Math.min(8192, Math.max(64, width)) } : {}));
    c.res.writeHead(200, { "content-type": "image/svg+xml", "content-length": svg.length, "cache-control": "private, max-age=0, must-revalidate", "x-content-type-options": "nosniff", ...inert("image/svg+xml") });
    c.res.end(svg);
  }),

  route({ name: "whiteboards.export", method: "GET", path: "/api/whiteboards/:name/export", summary: "the whiteboard as a file to download: ?format=svg|png (?project=&width=)", errors: whiteboardErrors, raw: true }, async (c) => {
    await requireOn();
    // An export is a download someone asked for — and the PNG starts a browser. Text that names it as a picture gets none.
    const dest = c.req.headers["sec-fetch-dest"];
    if (typeof dest === "string" && dest !== "empty" && dest !== "document") fail(403, `an export is downloaded, not loaded as ${dest}`);
    const ref = refOf(c);
    await whiteboardDir(ref);
    const png = c.query.get("format") === "png";
    let bytes: Uint8Array;
    if (png) {
      const width = Number(c.query.get("width"));
      const drawn = await whiteboardPng(ref, width > 0 ? { width } : {});
      if (!drawn) fail(503, `no PNG: ${whiteboardPngProblem()}`);
      bytes = drawn!;
    } else bytes = Buffer.from(await whiteboardPicture(ref));
    const mime = png ? "image/png" : "image/svg+xml";
    c.res.writeHead(200, {
      "content-type": mime,
      "content-length": bytes.length,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(`${ref.name}.${png ? "png" : "svg"}`)}`,
      ...inert(mime),
    });
    c.res.end(Buffer.from(bytes));
  }),
];
