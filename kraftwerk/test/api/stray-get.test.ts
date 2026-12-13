import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { makeProject, startServer, type Fixture, type RunningServer } from "../helpers/project.js";

/**
 * A GET is refused by where the browser sends it from (api/router.ts
 * `strayGet`): from another site not at all, and as a picture, a script or
 * a frame only where the route is a file or a stream. A POST from another
 * site was always refused; a GET passed, whoever caused it.
 */
describe("a GET that a page did not mean to send", () => {
  let fx: Fixture;
  let srv: RunningServer;
  const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64");

  /** A GET with the headers a browser would send (Node's fetch writes Sec-Fetch-Mode itself, so plain http here). */
  const get = (path: string, headers: Record<string, string> = {}) =>
    new Promise<{ status: number; body: string }>((resolve, reject) => {
      const u = new URL(srv.url + path);
      http
        .get({ host: u.hostname, port: u.port, path: u.pathname + u.search, headers }, (res) => {
          let body = "";
          res.on("data", (c) => (body += c));
          res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
        })
        .on("error", reject);
    });
  /** How a browser asks: for the inspector's own fetch, a picture in its page, a page on another site. */
  const own = { "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors", "sec-fetch-dest": "empty" };
  const picture = (site: string) => ({ "sec-fetch-site": site, "sec-fetch-mode": "no-cors", "sec-fetch-dest": "image" });
  const RAW = "/api/files/raw?scope=workspace&path=pic.png";

  before(async () => {
    fx = await makeProject("name: fixture\ngit:\n  interval: 0\n");
    await fx.write("kraftwerk-data/files/pic.png", PNG.toString("latin1"));
    srv = await startServer(fx);
  });
  after(async () => {
    await srv.close();
    await fx.cleanup();
  });

  it("the inspector's own page, a program and a person opening an address are answered as before", async () => {
    assert.equal((await get("/api/meta", own)).status, 200);
    assert.equal((await get("/api/meta")).status, 200, "the CLI, a paired app, curl: no such headers");
    assert.equal((await get("/api/meta", { "sec-fetch-mode": "cors" })).status, 200, "Node's fetch");
    assert.equal((await get("/api/meta", { "sec-fetch-site": "none", "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" })).status, 200, "typed into the address bar");
    assert.equal((await get("/api/meta", { "sec-fetch-site": "same-origin", "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" })).status, 200, "a link in the page, clicked");
  });

  it("from another site nothing is answered: a page on the web, another program's page on this machine, a sandboxed frame", async () => {
    for (const site of ["cross-site", "same-site"]) {
      for (const headers of [picture(site), { "sec-fetch-site": site, "sec-fetch-mode": "no-cors", "sec-fetch-dest": "empty" }, { "sec-fetch-site": site, "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" }]) {
        const r = await get("/api/meta", headers);
        assert.equal(r.status, 403, `${site} ${headers["sec-fetch-dest"]}`);
        assert.match(r.body, /from another site/);
        assert.equal((await get(RAW, headers)).status, 403, `a file, ${site} ${headers["sec-fetch-dest"]}`);
      }
    }
  });

  it("as a picture, a script or a frame only a file or a stream is loaded; a route that answers JSON is not", async () => {
    assert.equal((await get(RAW, picture("same-origin"))).status, 200, "a picture of the workspace in the inspector's page");
    assert.equal((await get(RAW, own)).status, 200);
    for (const dest of ["image", "script", "style", "iframe", "video", "audio", "object", "embed", "font", "track"]) {
      const r = await get("/api/meta", { "sec-fetch-site": "same-origin", "sec-fetch-mode": "no-cors", "sec-fetch-dest": dest });
      assert.equal(r.status, 403, dest);
      assert.match(r.body, new RegExp(`not loaded as ${dest}`));
    }
  });

  it("nothing is loaded as a script or a worker, a file neither: the page's policy lets it run what its own address serves", async () => {
    for (const dest of ["script", "worker", "sharedworker", "serviceworker", "audioworklet", "paintworklet"]) {
      for (const path of [RAW, "/api/meta"]) {
        const r = await get(path, { "sec-fetch-site": "same-origin", "sec-fetch-mode": "no-cors", "sec-fetch-dest": dest });
        assert.equal(r.status, 403, `${path} as ${dest}`);
      }
    }
    assert.match((await get(RAW, { "sec-fetch-site": "same-origin", "sec-fetch-mode": "no-cors", "sec-fetch-dest": "script" })).body, /not loaded as script/);
  });

  it("a stored file is never sent as a script, whatever its name: a browser that says nothing of the request cannot run it either", async () => {
    const { mkdir, writeFile } = await import("node:fs/promises");
    const nodePath = await import("node:path");
    const runDir = nodePath.join(fx.root, "output", "runs", "20260101-000000-demo");
    await mkdir(runDir, { recursive: true });
    await writeFile(nodePath.join(runDir, "tool.js"), "window.ran = 1");
    const run = await fetch(srv.url + "/api/runs/20260101-000000-demo/file?name=tool.js&raw=1");
    assert.equal(run.status, 200);
    assert.match(run.headers.get("content-type") ?? "", /^text\/plain/);
    assert.equal(run.headers.get("x-content-type-options"), "nosniff", "and the browser may not guess");

    const origin = new URL(srv.url).origin;
    const chat = (await (await fetch(srv.url + "/api/chats", { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify({ agent: "claude", scope: { kind: "general" } }) })).json()) as { id: string };
    const up = await fetch(`${srv.url}/api/chats/${chat.id}/attachments`, { method: "POST", headers: { "content-type": "text/javascript", "x-file-name": "tool.js", origin }, body: "window.ran = 1" });
    assert.equal(up.status, 200, await up.clone().text());
    const { name } = (await up.json()) as { name: string };
    const att = await fetch(`${srv.url}/api/chats/${chat.id}/attachments/${name}`);
    assert.equal(att.status, 200);
    assert.match(att.headers.get("content-type") ?? "", /^text\/plain/);
    assert.equal(att.headers.get("x-content-type-options"), "nosniff");
    assert.equal(await att.text(), "window.ran = 1", "the file itself is what was stored");
  });

  it("a browser that sends no Fetch Metadata (plain http at a name on the network) is judged by what it does send", async () => {
    const host = new URL(srv.url).host;
    // The inspector's own page: its address as the referrer, or as the origin of a fetch.
    assert.equal((await get("/api/meta", { referer: `http://${host}/agents` })).status, 200);
    assert.equal((await get("/api/meta", { origin: `http://${host}` })).status, 200);
    // A page on another site that names a route as a picture: the browser says where it stands.
    const elsewhere: Record<string, string>[] = [{ referer: "http://evil.example/" }, { origin: "http://evil.example" }, { origin: "null" }, { referer: "http://evil.example/", "user-agent": "Mozilla/5.0" }];
    for (const headers of elsewhere) {
      const r = await get("/api/meta", headers);
      assert.equal(r.status, 403, JSON.stringify(headers));
      assert.match(r.body, /from another site/);
      assert.equal((await get(RAW, headers)).status, 403, `a file, ${JSON.stringify(headers)}`);
    }
    // With Fetch Metadata the browser's own word decides, as before.
    assert.equal((await get("/api/meta", { "sec-fetch-site": "same-origin", "sec-fetch-dest": "empty", referer: "http://evil.example/" })).status, 200);
  });

  it("holds for every GET route there is, before the route does anything", async () => {
    const { routes } = JSON.parse((await get("/api/protocol")).body) as { routes: Array<{ name: string; method: string; path: string; raw?: boolean }> };
    const gets = routes.filter((r) => r.method === "GET");
    assert.ok(gets.length > 80, `${gets.length} GET routes`);
    for (const r of gets) {
      const path = r.path.replace(/:[A-Za-z]+/g, "x");
      assert.equal((await get(path, picture("cross-site"))).status, 403, `${r.name} from another site`);
      if (!r.raw) assert.equal((await get(path, picture("same-origin"))).status, 403, `${r.name} as a picture`);
    }
  });
});
