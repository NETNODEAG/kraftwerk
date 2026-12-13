import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { makeProject, startServer, type Fixture, type RunningServer } from "../helpers/project.js";

/**
 * A JSON body is read up to a megabyte and no further: a larger one is answered with 413 and dropped, whether
 * it announces its length or just keeps coming, and the connection is closed. A body below the limit arrives
 * whole, also where a character sits on the border of two chunks.
 */
describe("request body limit", () => {
  let fx: Fixture;
  let srv: RunningServer;
  const origin = () => new URL(srv.url).origin;

  before(async () => {
    fx = await makeProject();
    srv = await startServer(fx);
  });
  after(async () => {
    await srv.close();
    await fx.cleanup();
  });

  it("refuses a body that announces more than the limit", async () => {
    const r = await fetch(`${srv.url}/api/knowledge`, {
      method: "POST",
      headers: { origin: origin(), "content-type": "application/json" },
      body: JSON.stringify({ name: "big", pad: "x".repeat(1_200_000) }),
    });
    assert.equal(r.status, 413);
    assert.match(((await r.json()) as { error: string }).error, /too large/);
  });

  it("refuses a body that grows past the limit without announcing it, and closes the connection", async () => {
    const u = new URL(srv.url);
    const result = await new Promise<{ status?: number; closed: boolean; sent: number }>((resolve) => {
      let status: number | undefined;
      let sent = 0;
      // No content-length: the body is sent in chunks for as long as the server takes them.
      const req = http.request({ host: u.hostname, port: u.port, method: "POST", path: "/api/knowledge", headers: { origin: origin(), "content-type": "application/json" } });
      const chunk = Buffer.alloc(64 * 1024, "x");
      const feed = setInterval(() => {
        if (sent > 40_000_000 || req.destroyed) return clearInterval(feed);
        sent += chunk.length;
        req.write(chunk);
      }, 2);
      const done = (closed: boolean) => {
        clearInterval(feed);
        req.destroy();
        resolve({ status, closed, sent });
      };
      const giveUp = setTimeout(() => done(false), 15_000);
      req.on("response", (res) => {
        status = res.statusCode;
        res.resume();
      });
      req.on("error", () => {});
      req.on("close", () => {
        clearTimeout(giveUp);
        done(true);
      });
    });
    assert.equal(result.status, 413);
    assert.ok(result.closed, "the server ended the connection instead of reading on");
    assert.ok(result.sent < 40_000_000, `it stopped taking the body (${result.sent} bytes sent)`);
  });

  it("keeps a large body below the limit whole, two-byte characters included", async () => {
    assert.ok((await fetch(`${srv.url}/api/knowledge`, { method: "POST", headers: { origin: origin(), "content-type": "application/json" }, body: JSON.stringify({ name: "letters" }) })).ok);
    // An odd number of bytes before a long run of two-byte characters: some of them fall on a chunk border.
    const text = `a${"é".repeat(300_000)}`;
    const r = await fetch(`${srv.url}/api/knowledge/letters/concept?id=long`, {
      method: "POST",
      headers: { origin: origin(), "content-type": "application/json" },
      body: JSON.stringify({ id: "long", content: `---\ntype: Note\ntitle: Long\n---\n\n${text}\n` }),
    });
    assert.ok(r.ok, await r.clone().text());
    const file = await readFile(path.join(fx.root, "knowledge", "letters", "long.md"), "utf8");
    assert.ok(file.includes(text), "every character arrived as it was sent");
    assert.ok(!file.includes("�"), "no character was broken in two");
  });
});
