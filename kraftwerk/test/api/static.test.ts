import http from "node:http";
import { utimes } from "node:fs/promises";
import path from "node:path";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { makeProject, startServer, type Fixture, type RunningServer } from "../helpers/project.js";

/**
 * The inspector's own files: text goes out compressed where the browser takes it (the page's script is over a
 * megabyte as it stands), pictures and small files as they are; a file that changed on disk is served as it is
 * now; an unknown path is the page (its routing is the browser's), and nothing outside the folder is served.
 */
describe("the inspector's static files", () => {
  let fx: Fixture;
  let srv: RunningServer;
  const script = `export const words = ${JSON.stringify(Array.from({ length: 4000 }, (_, i) => `word-${i % 50}`))};\n`;

  /** A GET that says exactly which encodings it takes, and gets the bytes as they were sent. */
  const get = (p: string, accept?: string, method = "GET"): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> =>
    new Promise((resolve, reject) => {
      const u = new URL(srv.url + p);
      const req = http.request({ host: u.hostname, port: u.port, path: u.pathname, method, headers: accept === undefined ? {} : { "accept-encoding": accept } }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
      });
      req.on("error", reject);
      req.end();
    });

  before(async () => {
    fx = await makeProject();
    // The test server serves the fixture's own folder as the built UI.
    await fx.write("index.html", `<!doctype html><title>inspector</title>${"<!-- padding -->".repeat(100)}`);
    await fx.write("assets/app-abc123.js", script);
    await fx.write("assets/tiny-abc123.js", "export {};\n");
    await fx.write("assets/logo-abc123.png", "\x89PNG" + "x".repeat(4000));
    srv = await startServer(fx);
  });
  after(async () => {
    await srv.close();
    await fx.cleanup();
  });

  it("packs a script with brotli or gzip, whichever the browser takes, and says so", async () => {
    const br = await get("/assets/app-abc123.js", "gzip, deflate, br");
    assert.equal(br.status, 200);
    assert.equal(br.headers["content-encoding"], "br");
    assert.equal(br.headers.vary, "accept-encoding");
    assert.equal(Number(br.headers["content-length"]), br.body.length);
    assert.ok(br.body.length < script.length / 4, `${br.body.length} of ${script.length} bytes`);
    assert.equal(brotliDecompressSync(br.body).toString(), script);
    assert.match(String(br.headers["content-type"]), /javascript/);
    assert.match(String(br.headers["cache-control"]), /immutable/);

    const gz = await get("/assets/app-abc123.js", "gzip");
    assert.equal(gz.headers["content-encoding"], "gzip");
    assert.equal(gunzipSync(gz.body).toString(), script);

    // Asked a second time it is the same answer (now from what was kept).
    assert.deepEqual((await get("/assets/app-abc123.js", "br")).body, br.body);
  });

  it("sends a file as it is to a client that takes no encoding, or refuses these", async () => {
    for (const accept of [undefined, "identity", "br;q=0, gzip;q=0"]) {
      const plain = await get("/assets/app-abc123.js", accept);
      assert.equal(plain.headers["content-encoding"], undefined, String(accept));
      assert.equal(plain.body.toString(), script);
      assert.equal(plain.headers.vary, "accept-encoding", "a cache between must still tell the two apart");
    }
  });

  it("leaves pictures and small files alone", async () => {
    const png = await get("/assets/logo-abc123.png", "br, gzip");
    assert.equal(png.headers["content-encoding"], undefined);
    assert.equal(png.headers["content-type"], "image/png");
    assert.equal(png.body.length, Buffer.byteLength("\x89PNG" + "x".repeat(4000)));
    const tiny = await get("/assets/tiny-abc123.js", "br, gzip");
    assert.equal(tiny.headers["content-encoding"], undefined);
    assert.equal(tiny.body.toString(), "export {};\n");
  });

  it("serves the page for any unknown path, never cached, and a HEAD without a body", async () => {
    const page = await get("/some/screen", "br");
    assert.equal(page.status, 200);
    assert.match(String(page.headers["content-type"]), /text\/html/);
    assert.equal(page.headers["cache-control"], "no-store");
    assert.match(brotliDecompressSync(page.body).toString(), /<title>inspector<\/title>/);
    const head = await get("/assets/app-abc123.js", "br", "HEAD");
    assert.equal(head.status, 200);
    assert.equal(head.body.length, 0);
    assert.ok(Number(head.headers["content-length"]) > 0);
  });

  it("serves a file as it is now when it changed on disk", async () => {
    await get("/index.html", "br");
    const next = `<!doctype html><title>rebuilt</title>${"<!-- padding -->".repeat(100)}`;
    await fx.write("index.html", next);
    // The same length, written within the same instant, would look unchanged: a build is never that.
    await utimes(path.join(fx.root, "index.html"), new Date(), new Date(Date.now() + 2000));
    assert.equal(brotliDecompressSync((await get("/index.html", "br")).body).toString(), next);
  });

  it("serves nothing outside its folder", async () => {
    const out = await get("/..%2f..%2fetc%2fhosts", "br");
    assert.ok(out.status === 404 || /<title>/.test(brotliDecompressSync(out.body).toString()), "not the file");
    assert.doesNotMatch(out.body.toString(), /localhost/);
  });
});
