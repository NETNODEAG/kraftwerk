import { describe, it } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { deckBrowsers, deckMayLoad, withDeckPage } from "../../src/core/presentations/browser.js";
import { quiet } from "../helpers/until.js";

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
      // This machine under another spelling: a name ending in a dot, an IPv4 address written as IPv6, a shared range.
      "http://localhost.:1980/",
      "http://[::ffff:7f00:1]:1980/",
      "http://[::ffff:127.0.0.1]:1980/",
      "http://[0:0:0:0:0:ffff:192.168.1.1]/",
      "http://[64:ff9b::7f00:1]/",
      "http://100.64.0.1/",
      "http://[fd00::1]/",
      "ftp://example.com/x",
      "chrome://version",
      "not a url",
    ]) {
      assert.equal(deckMayLoad(url), false, url);
    }
  });

  it("exports take turns: never more than two browsers, however many are asked for at once", async (t) => {
    let most = 0;
    let waited = 0;
    const one = () =>
      withDeckPage("<!doctype html><p>x</p>", { width: 320, height: 180 }, async () => {
        const now = deckBrowsers();
        most = Math.max(most, now.drawing);
        waited = Math.max(waited, now.waiting);
        await quiet(150, "a drawing that takes a while, so that they overlap");
        return true;
      });
    const all = await Promise.all(Array.from({ length: 6 }, one));
    if (all.every((x) => x === null)) return t.skip("no browser to render with");
    assert.deepEqual(all, [true, true, true, true, true, true], "each gets its drawing");
    assert.equal(most, 2);
    assert.ok(waited >= 1, "the others waited for a turn");
    assert.deepEqual(deckBrowsers(), { drawing: 0, waiting: 0 }, "and every turn was given back");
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
          // oxlint-disable-next-line kw/no-fixed-sleep -- runs inside the page; its requests get their time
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

  /**
   * What the written address does not say: a name that resolves to this machine, and a page on the web that
   * answers with a redirect to it. The browser's connections all go through a proxy that looks the name up
   * itself and connects to the web only (web-proxy.ts). Here a local server stands in for the web — at
   * 127.0.0.1, which the test declares public — and the same server at ::1 is "this machine".
   */
  it("where a name resolves to and where a redirect leads is judged at the connection, each hop of it", async (t) => {
    const hits: string[] = [];
    const server = http.createServer((req, res) => {
      hits.push(`${req.headers.host} ${req.url}`);
      const port = (server.address() as AddressInfo).port;
      if (req.url === "/hop") return void res.writeHead(302, { location: `http://[::1]:${port}/secret` }).end();
      if (req.url === "/hop-by-name") return void res.writeHead(302, { location: `http://rebound.test:${port}/secret` }).end();
      res.writeHead(200, { "content-type": "text/html" });
      res.end(req.url === "/page" ? "<p>a page on the web</p>" : "<p>the daemon's own answer</p>");
    });
    await new Promise<void>((r) => server.listen(0, "::", r));
    const port = (server.address() as AddressInfo).port;
    const names: Record<string, string> = { "web.test": "127.0.0.1", "rebound.test": "::1", "mixed.test": "127.0.0.1" };
    const web = {
      lookup: async (host: string) => (host === "mixed.test" ? ["127.0.0.1", "::1"] : names[host] ? [names[host]] : []).map((address) => ({ address, family: address.includes(":") ? 6 : 4 })),
      own: (ip: string) => ip !== "127.0.0.1",
    };
    const frames = ["page", "hop", "hop-by-name"].map((p) => `http://web.test:${port}/${p}`).concat([`http://rebound.test:${port}/named`, `http://mixed.test:${port}/one-of-two`, `http://nowhere.test:${port}/unknown`]);
    const html = `<!doctype html><html><body><section class="deck-slide">${frames.map((u) => `<iframe src="${u}"></iframe>`).join("")}</section></body></html>`;
    try {
      const seen = await withDeckPage(
        html,
        { width: 800, height: 450 },
        async (page) =>
          page.evaluate(async () => {
            // oxlint-disable-next-line kw/no-fixed-sleep -- runs inside the page; its requests get their time
            await new Promise((r) => setTimeout(r, 1200));
            return true;
          }),
        web,
      );
      if (seen === null) return t.skip("no browser to render with");
      assert.ok(hits.includes(`web.test:${port} /page`), `a page on the web is loaded: ${JSON.stringify(hits)}`);
      assert.ok(hits.includes(`web.test:${port} /hop`), "and one that redirects is asked");
      assert.deepEqual(hits.filter((h) => !h.startsWith(`web.test:${port} `)), [], "nothing reached this machine: not by redirect, not by a name that resolves to it, not by a name with one address there");
      assert.ok(!hits.some((h) => h.endsWith("/secret")));
    } finally {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    }
  });

  it("the proxy alone: the web is reached, this machine is not, whatever the request is", async () => {
    const { ownAddress, startWebProxy } = await import("../../src/core/presentations/web-proxy.js");
    for (const ip of ["127.0.0.1", "127.9.9.9", "10.1.2.3", "172.16.0.1", "192.168.0.10", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "::1", "::", "::ffff:7f00:1", "::ffff:10.0.0.1", "fe80::1", "fd12::1", "64:ff9b::a00:1", "not-an-ip"]) assert.equal(ownAddress(ip), true, ip);
    for (const ip of ["93.184.216.34", "8.8.8.8", "172.32.0.1", "2606:4700::1111", "::ffff:8.8.8.8"]) assert.equal(ownAddress(ip), false, ip);

    const hits: string[] = [];
    const server = http.createServer((req, res) => {
      hits.push(String(req.url));
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("answered");
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as AddressInfo).port;
    // As it runs for real: this machine is not the web.
    const strict = await startWebProxy();
    const through = (proxy: string, target: string) =>
      new Promise<number>((resolve, reject) => {
        const u = new URL(proxy);
        http
          .request({ host: u.hostname, port: u.port, method: "GET", path: target, headers: { host: target.startsWith("http") ? new URL(target).host : u.host } }, (res) => {
            res.resume();
            res.on("end", () => resolve(res.statusCode ?? 0));
          })
          .on("error", reject)
          .end();
      });
    const tunnel = (proxy: string, target: string) =>
      new Promise<string>((resolve, reject) => {
        const u = new URL(proxy);
        const req = http.request({ host: u.hostname, port: u.port, method: "CONNECT", path: target });
        req.on("connect", (res, socket) => {
          socket.destroy();
          resolve(String(res.statusCode));
        });
        req.on("error", reject);
        req.end();
      });
    try {
      for (const target of [`http://127.0.0.1:${port}/a`, `http://localhost:${port}/b`, `http://localhost.:${port}/c`, `http://[::ffff:7f00:1]:${port}/d`, `http://2130706433:${port}/e`]) assert.equal(await through(strict.url, target), 403, target);
      for (const target of [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`, `[::ffff:7f00:1]:${port}`, "169.254.169.254:80"]) assert.equal(await tunnel(strict.url, target), "403", `CONNECT ${target}`);
      assert.equal(await through(strict.url, "/api/meta"), 400, "it is a proxy, not a server: a plain request is none of its business");
      assert.deepEqual(hits, [], "nothing was asked of this machine");
      // And with the local server declared the web: the request arrives, as the browser sent it.
      const open = await startWebProxy({ own: () => false });
      try {
        assert.equal(await through(open.url, `http://127.0.0.1:${port}/page?x=1`), 200);
        assert.equal(await tunnel(open.url, `127.0.0.1:${port}`), "200");
        assert.deepEqual(hits, ["/page?x=1"]);
      } finally {
        await open.close();
      }
    } finally {
      await strict.close();
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    }
  });
});
