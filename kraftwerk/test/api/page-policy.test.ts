import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { makeProject, type Fixture } from "../helpers/project.js";
import type { Hub } from "../../src/server/server.js";

/**
 * What the server's pages may load and run, and who may frame them
 * (server/page-policy.ts): every page is the web UI's shell — a workspace,
 * the daemon's own address (the machine's page), its doctor, an address
 * that is not running, the pairing screen — and runs the UI's own files
 * only: no inline script, not one named by its hash. The frame an HTML
 * embed is shown in is the one page of its own. No other site frames any.
 */
describe("the pages' policy", () => {
  let a: Fixture;
  let b: Fixture;
  let hub: Hub;
  const prevHome = process.env.HOME;
  const SHELL = `<!doctype html><html><head><title>shell</title><script src="/theme.js"></script></head><body><div id="root"></div><script type="module" src="/assets/index.js"></script></body></html>`;

  type Page = { status: number; headers: http.IncomingHttpHeaders; body: string };
  const page = (path: string, headers: http.OutgoingHttpHeaders = {}) =>
    new Promise<Page>((resolve, reject) => {
      http
        .get({ host: "127.0.0.1", port: hub.port, path, headers: { host: `localhost:${hub.port}`, ...headers } }, (res) => {
          let body = "";
          res.on("data", (c) => (body += c));
          res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
        })
        .on("error", reject);
    });
  const directive = (p: Page, name: string): string => new RegExp(`(?:^|; )${name} ([^;]*)`).exec(String(p.headers["content-security-policy"] ?? ""))?.[1] ?? "";
  /** The page's inline scripts (a script with `src` is a file). */
  const inline = (html: string): string[] => [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].filter((m) => !/\bsrc=/.test(m[1])).map((m) => m[2]);

  /** What holds for every page of ours: the UI's own files and nothing else run, no other site frames it. */
  const sound = (p: Page, what: string) => {
    assert.match(String(p.headers["content-type"]), /^text\/html/, what);
    assert.equal(directive(p, "script-src"), "'self' 'wasm-unsafe-eval'", `${what}: scripts are the page's own files, nothing inline; the terminal's WebAssembly may compile`);
    assert.doesNotMatch(String(p.headers["content-security-policy"]), /sha256-|'unsafe-eval'/, what);
    assert.equal(directive(p, "frame-ancestors"), "'self'", what);
    assert.equal(p.headers["x-frame-options"], "SAMEORIGIN", what);
    assert.equal(p.headers["x-content-type-options"], "nosniff", what);
    assert.equal(directive(p, "base-uri"), "'none'", what);
    assert.equal(directive(p, "form-action"), "'self'", what);
  };

  before(async () => {
    a = await makeProject("name: Alpha\nslug: alpha\ngit:\n  interval: 0\n");
    b = await makeProject(`name: "</script><script>window.x=1</script>"\nslug: beta\ngit:\n  interval: 0\n`);
    process.env.HOME = a.home;
    await a.write("index.html", SHELL);
    await a.write("theme.js", "/* the theme */\n");
    await a.write("assets/index.js", "export {};\n");
    const { startHub } = await import("../../src/server/server.js");
    hub = await startHub({ port: 0, staticDir: a.root, daemon: true });
    await hub.open(a.root);
    await hub.open(b.root);
  });
  after(async () => {
    await hub?.stop();
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    await a?.cleanup();
    await b?.cleanup();
  });

  it("the web UI's own page has no inline script: the theme is a file of its own", async () => {
    const html = readFileSync(fileURLToPath(new URL("../../web/index.html", import.meta.url)), "utf8");
    assert.deepEqual(inline(html), [], "an inline script would need the policy to name it");
    assert.match(html, /<script src="\/theme\.js"><\/script>/);
    assert.ok(existsSync(fileURLToPath(new URL("../../web/public/theme.js", import.meta.url))), "and the file is part of the build");
    // Nothing is left to name scripts by their hash: the exception is gone.
    const policy = await import("../../src/server/page-policy.js");
    assert.equal("scriptHash" in policy, false);
    assert.equal("inlineScripts" in policy, false);
  });

  it("the inspector's page runs its own files, loads through the socket of its own address, and is framed by no other site", async () => {
    const shell = await page("/w/alpha/");
    assert.equal(shell.status, 200);
    assert.equal(shell.body, SHELL);
    sound(shell, "shell");
    assert.equal(directive(shell, "default-src"), "'self'");
    assert.equal(directive(shell, "object-src"), "'none'");
    assert.equal(directive(shell, "connect-src"), `'self' data: blob: ws://localhost:${hub.port} wss://localhost:${hub.port}`);
    // Any path of the UI is the same page (routing is the client's), with the same policy.
    sound(await page("/w/alpha/some/deep/link"), "a deep link");
    // Behind a proxy the address is the forwarded one; one that is not a name with a port says nothing in the policy.
    assert.equal(directive(await page("/w/alpha/", { "x-forwarded-host": "mac.example" }), "connect-src"), "'self' data: blob: ws://mac.example wss://mac.example");
    const odd = await page("/w/alpha/", { "x-forwarded-host": "mac.example; script-src *" });
    if (odd.status === 200) {
      assert.equal(directive(odd, "connect-src"), "'self' data: blob:");
      assert.doesNotMatch(String(odd.headers["content-security-policy"]), /script-src \*|mac\.example/);
    }
    // A new build changes nothing in the policy: it names no script of the page.
    await a.write("index.html", SHELL.replace("<title>shell</title>", "<title>shell v2</title>"));
    sound(await page("/w/alpha/"), "shell after a build");
    await a.write("index.html", SHELL);
  });

  it("the inspector's other files are read as what they say they are; only the built, hashed ones are kept for good", async () => {
    const js = await page("/w/alpha/assets/index.js");
    assert.equal(js.status, 200);
    assert.equal(js.headers["x-content-type-options"], "nosniff");
    assert.match(String(js.headers["cache-control"]), /immutable/);
    // theme.js keeps its name from build to build: asked for again, never kept for a year.
    const theme = await page("/theme.js");
    assert.equal(theme.status, 200);
    assert.match(String(theme.headers["content-type"]), /javascript/);
    assert.equal(theme.headers["cache-control"], "no-cache");
  });

  it("the machine's page, the doctor and the pairing screen are the same page under the same policy; a workspace's name is in none of them", async () => {
    for (const [what, at, headers] of [
      ["the machine's page", "/", {}],
      ["the doctor", "/doctor", {}],
      ["pairing", "/", { "x-forwarded-host": "mac.example" }],
    ] as const) {
      const p = await page(at, headers);
      assert.equal(p.status, 200, what);
      assert.equal(p.body, SHELL, what);
      sound(p, what);
      assert.ok(!p.body.includes("window.x=1"), `${what}: what it shows is the API's, not the page's`);
    }
  });

  it("an address that is not running is the same page, a 404, naming neither the workspace nor its folder", async () => {
    await hub.close(b.root);
    for (const host of ["beta", "nope"]) {
      const off = await page("/", { host: `${host}.localhost:${hub.port}`, accept: "text/html" });
      assert.equal(off.status, 404, host);
      assert.equal(off.body, SHELL, host);
      sound(off, `${host}: not running`);
      assert.ok(!off.body.includes(b.root), "the folder is not part of the page");
    }
  });

  it("the page is told which of its screens it is, with the page itself: a workspace's, the machine's, or one that is not running", async () => {
    // web/src/machine.tsx reads it from its navigation entry and shows the screen without asking first.
    const kind = (p: Page) => /kw-page;desc="([^"]+)"/.exec(String(p.headers["server-timing"] ?? ""))?.[1];
    assert.equal(kind(await page("/w/alpha/")), "workspace");
    assert.equal(kind(await page("/", { host: `alpha.localhost:${hub.port}` })), "workspace");
    assert.equal(kind(await page("/")), "machine");
    assert.equal(kind(await page("/doctor")), "machine");
    assert.equal(kind(await page("/", { "x-forwarded-host": "mac.example" })), "machine", "an unpaired browser: the machine's page, which shows it the pairing screen");
    assert.equal(kind(await page("/", { host: `gone.localhost:${hub.port}` })), "not-running");
    assert.equal(kind(await page("/w/gone/")), "not-running");
    assert.equal((await page("/assets/index.js")).headers["server-timing"], undefined, "only the page");
  });

  it("no page of ours names a script by its hash", async () => {
    const pages: Page[] = [await page("/"), await page("/doctor"), await page("/", { host: `gone.localhost:${hub.port}` }), await page("/w/alpha/"), await page("/", { "x-forwarded-host": "mac.example" })];
    for (const p of pages) assert.doesNotMatch(String(p.headers["content-security-policy"]), /'sha256-/);
  });

  it("an HTML embed's frame is a page of its own: sandboxed by its header, with no policy of the inspector's", async () => {
    for (const at of ["/w/alpha/~embed.html", "/~embed.html"]) {
      const frame = await page(at);
      assert.equal(frame.status, 200, at);
      assert.match(String(frame.headers["content-type"]), /^text\/html/);
      const policy = String(frame.headers["content-security-policy"]);
      assert.match(policy, /^sandbox allow-scripts allow-popups allow-forms;/, "no origin of ours, however it is opened");
      assert.doesNotMatch(policy, /allow-same-origin|allow-top-navigation/);
      assert.match(policy, /frame-ancestors 'self'/);
      assert.doesNotMatch(policy, /script-src/, "what is written into it runs, as in the srcdoc it replaces");
      assert.match(frame.body, /e\.source!==parent/, "it takes its HTML from the page that framed it only");
    }
  });
});
