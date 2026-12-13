import { describe, it } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { deckMayLoad, withDeckPage } from "../../src/core/presentations/browser.js";

/**
 * The browser that draws a deck for its exports (PDF, PNG, the pictures in a
 * PowerPoint file). A slide carries HTML of its own, and the drawing is a
 * file someone downloads: the browser loads from the web and nothing else —
 * no file of this machine, nothing at this machine's address or on its
 * network (to the daemon, a request from here is "this machine").
 */
describe("the browser that draws a deck", () => {
  it("loads from the web only", () => {
    for (const url of ["https://images.example.com/a.png", "http://example.com/x", "data:image/png;base64,AAAA", "about:blank", "blob:null/1234", "https://www.youtube.com/embed/x"]) {
      assert.equal(deckMayLoad(url), true, url);
    }
    for (const url of [
      "file:///etc/passwd",
      "file:///Users/someone/.ssh/id_ed25519",
      "http://localhost:1980/api/devices",
      "http://127.0.0.1:1980/api/cloud",
      "http://[::1]:1980/api/meta",
      "http://team.localhost:1980/api/chats",
      "http://0.0.0.0:1980/",
      "http://192.168.1.1/admin",
      "http://10.0.0.5/",
      "http://172.20.0.2/",
      "http://169.254.169.254/latest/meta-data/",
      "http://nas.local/",
      "http://host.docker.internal:1980/",
      "ftp://example.com/x",
      "chrome://version",
      "not a url",
    ]) {
      assert.equal(deckMayLoad(url), false, url);
    }
  });

  it("a slide that frames a file of the machine, or asks the machine itself, gets neither", async (t) => {
    let hits = 0;
    const own = http.createServer((_req, res) => {
      hits++;
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("the daemon's own answer");
    });
    await new Promise<void>((r) => own.listen(0, "127.0.0.1", r));
    const port = (own.address() as AddressInfo).port;
    const dir = await mkdtemp(path.join(os.tmpdir(), "kraftwerk-deck-outside-"));
    await writeFile(path.join(dir, "key.txt"), "not yours");
    const secret = pathToFileURL(path.join(dir, "key.txt")).href;
    const html = `<!doctype html><html><body><section class="deck-slide">
      <iframe id="file" src="${secret}"></iframe>
      <iframe id="own" src="http://127.0.0.1:${port}/api/devices"></iframe>
      <img src="http://localhost:${port}/pixel.png">
      <script>fetch("http://127.0.0.1:${port}/api/meta").catch(() => {});</script>
    </section></body></html>`;
    try {
      const seen = await withDeckPage(html, { width: 800, height: 450 }, async (page) =>
        page.evaluate(async () => {
          await new Promise((r) => setTimeout(r, 300));
          return { protocol: location.protocol, frames: Array.from(document.querySelectorAll("iframe")).map((f) => (f as HTMLIFrameElement).contentDocument?.body?.innerText ?? null) };
        }),
      );
      // No browser on this machine (CI): the exports fall back to a drawing without one, and there is nothing to check here.
      if (seen === null) return t.skip("no browser to render with");
      assert.notEqual(seen.protocol, "file:", "the page has no file's address, so it may frame no file");
      assert.equal(hits, 0, "nothing was asked of this machine");
      for (const text of seen.frames) assert.doesNotMatch(text ?? "", /not yours|daemon's own answer/);
    } finally {
      await new Promise((r) => own.close(r));
      await rm(dir, { recursive: true, force: true });
    }
  });
});
