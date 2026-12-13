import http from "node:http";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { makeProject, startServer, type Fixture, type RunningServer } from "../helpers/project.js";

/**
 * How a JSON answer travels. A GET's answer carries a tag of its content;
 * asked again with that tag while nothing changed, the server says 304 and
 * sends no body — a client that polls pays for a list only when it changed.
 * An answer of a kilobyte or more is packed where the caller takes it
 * (brotli, else gzip); a caller that names neither gets it plain.
 */
describe("JSON answers: tagged and packed", () => {
  let fx: Fixture;
  let srv: RunningServer;

  /** A request without fetch's own handling: the bytes and headers as sent. */
  const raw = (path: string, headers: Record<string, string> = {}): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> =>
    new Promise((resolve, reject) => {
      const u = new URL(srv.url + path);
      http
        .get({ host: u.hostname, port: u.port, path: u.pathname + u.search, headers }, (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
        })
        .on("error", reject);
    });
  const post = (path: string, body: unknown) => fetch(srv.url + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  before(async () => {
    fx = await makeProject();
    srv = await startServer(fx);
  });
  after(async () => {
    await srv.close();
    await fx.cleanup();
  });

  it("a GET asked again with its tag is 304 without a body, until the result changes", async () => {
    const first = await raw("/api/knowledge");
    assert.equal(first.status, 200);
    const etag = String(first.headers.etag);
    assert.match(etag, /^W\/"[\w-]+"$/);
    assert.equal(first.headers["cache-control"], "no-store");

    const again = await raw("/api/knowledge", { "if-none-match": etag });
    assert.equal(again.status, 304);
    assert.equal(again.body.length, 0, "nothing is sent");
    assert.equal(again.headers.etag, etag);
    // One tag of several, as a cache between would send them.
    assert.equal((await raw("/api/knowledge", { "if-none-match": `W/"other", ${etag}` })).status, 304);
    assert.equal((await raw("/api/knowledge", { "if-none-match": 'W/"other"' })).status, 200);

    assert.equal((await post("/api/knowledge", { name: "tagged" })).status, 200);
    const changed = await raw("/api/knowledge", { "if-none-match": etag });
    assert.equal(changed.status, 200, "another result is sent");
    assert.match(changed.body.toString(), /tagged/);
    assert.notEqual(changed.headers.etag, etag);
  });

  it("only a GET's result is tagged: not a change's answer, not a refusal", async () => {
    const made = await post("/api/knowledge", { name: "untagged" });
    assert.equal(made.headers.get("etag"), null);
    const missing = await raw("/api/chats/nope");
    assert.equal(missing.status, 404);
    assert.equal(missing.headers.etag, undefined);
  });

  it("an answer of a kilobyte or more is packed the way the caller takes it; the tag is the content's", async () => {
    const plain = await raw("/api/protocol");
    assert.equal(plain.status, 200);
    assert.equal(plain.headers["content-encoding"], undefined, "a caller that names no encoding gets it plain");
    assert.equal(plain.headers.vary, "accept-encoding");
    assert.ok(plain.body.length > 20_000);

    const br = await raw("/api/protocol", { "accept-encoding": "gzip, deflate, br" });
    assert.equal(br.headers["content-encoding"], "br");
    assert.equal(Number(br.headers["content-length"]), br.body.length);
    assert.equal(brotliDecompressSync(br.body).toString(), plain.body.toString());
    assert.ok(br.body.length < plain.body.length / 4, `${br.body.length} of ${plain.body.length}`);

    const gz = await raw("/api/protocol", { "accept-encoding": "gzip" });
    assert.equal(gz.headers["content-encoding"], "gzip");
    assert.equal(gunzipSync(gz.body).toString(), plain.body.toString());
    assert.equal((await raw("/api/protocol", { "accept-encoding": "br;q=0, identity" })).headers["content-encoding"], undefined);

    assert.equal(br.headers.etag, plain.headers.etag, "the same content, the same tag");
    assert.equal((await raw("/api/protocol", { "accept-encoding": "br", "if-none-match": String(plain.headers.etag) })).status, 304);
  });

  it("a small answer is sent as it is", async () => {
    const small = await raw("/api/chats/nope", { "accept-encoding": "br" });
    assert.equal(small.headers["content-encoding"], undefined);
    assert.equal(small.headers.vary, undefined);
    assert.deepEqual(JSON.parse(small.body.toString()), { error: "not found" });
  });

  it("fetch reads a packed answer like any other", async () => {
    const r = await fetch(srv.url + "/api/protocol");
    assert.equal(r.status, 200);
    assert.ok(((await r.json()) as { routes: unknown[] }).routes.length > 200);
  });
});
