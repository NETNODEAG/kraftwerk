import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import http from "node:http";
import { makeProject, type Fixture } from "../helpers/project.js";
import type { Hub } from "../../src/server/server.js";

/**
 * What the server's pages may load and run, and who may frame them
 * (server/page-policy.ts): the inspector's shell, the hub, the doctor, the
 * pairing form, "not running", and the frame an HTML embed is shown in.
 * A page's scripts are its own files and the inline ones its policy names
 * by hash; no other site frames it.
 */
describe("the pages' policy", () => {
  let a: Fixture;
  let b: Fixture;
  let hub: Hub;
  const prevHome = process.env.HOME;
  const THEME = `(function () { document.documentElement.dataset.theme = "light"; })();`;
  const SHELL = `<!doctype html><html><head><title>shell</title><script>${THEME}</script></head><body><div id="root"></div><script type="module" src="/assets/index.js"></script></body></html>`;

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
  const hashOf = (script: string) => `'sha256-${createHash("sha256").update(script).digest("base64")}'`;
  /** The page's inline scripts that run (a JSON data block does not). */
  const running = (html: string): string[] =>
    [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].filter((m) => !/\bsrc=/.test(m[1]) && !/application\/json/.test(m[1])).map((m) => m[2]);

  /** What holds for every page of ours: its inline scripts are named, nothing else inline runs, no other site frames it. */
  const sound = (p: Page, what: string) => {
    assert.match(String(p.headers["content-type"]), /^text\/html/, what);
    const scripts = directive(p, "script-src");
    assert.ok(scripts, `${what}: says where scripts come from`);
    assert.doesNotMatch(scripts, /unsafe-inline|unsafe-eval|\*|https?:|data:|blob:/, what);
    for (const s of running(p.body)) assert.ok(scripts.includes(hashOf(s)), `${what}: an inline script the policy does not name: ${s.slice(0, 60)}…`);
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

  it("the inspector's page runs its own files and its one inline script, loads through the socket of its own address, and is framed by no other site", async () => {
    const shell = await page("/w/alpha/");
    assert.equal(shell.status, 200);
    assert.equal(shell.body, SHELL);
    sound(shell, "shell");
    assert.equal(directive(shell, "script-src"), `'self' ${hashOf(THEME)}`);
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
    // The page changed on disk (a new build): the policy names the new script, not the old one.
    await a.write("index.html", SHELL.replace(THEME, `${THEME}/* v2 */`));
    const next = await page("/w/alpha/");
    sound(next, "shell after a build");
    assert.ok(!directive(next, "script-src").includes(hashOf(THEME)));
    await a.write("index.html", SHELL);
  });

  it("the inspector's other files are read as what they say they are", async () => {
    const js = await page("/w/alpha/assets/index.js");
    assert.equal(js.status, 200);
    assert.equal(js.headers["x-content-type-options"], "nosniff");
  });

  it("the hub, the doctor and the pairing form name their scripts; a workspace's name is data, never script", async () => {
    const home = await page("/");
    assert.equal(home.status, 200);
    sound(home, "hub");
    assert.equal(running(home.body).length, 1, "one script, the hub's own");
    assert.ok(home.body.includes("\\u003c/script>\\u003cscript>window.x=1"), "the name stands in the data block, escaped");
    assert.equal(directive(home, "default-src"), "'none'");
    assert.equal(directive(home, "connect-src"), "'self'");

    const doctor = await page("/doctor");
    assert.equal(doctor.status, 200);
    sound(doctor, "doctor");
    assert.equal(running(doctor.body).length, 1);

    const pair = await page("/", { "x-forwarded-host": "mac.example" });
    assert.match(pair.body, /<form id="pair">/);
    sound(pair, "pairing");
    assert.equal(running(pair.body).length, 1);
    assert.notEqual(directive(pair, "script-src"), directive(home, "script-src"), "each page names its own script only");
  });

  it("the page of a workspace that is not running names the folder in an attribute; its script is the same for every workspace", async () => {
    await hub.close(b.root);
    const off = await page("/", { host: `beta.localhost:${hub.port}`, accept: "text/html" });
    assert.equal(off.status, 404);
    sound(off, "not running");
    const [script] = running(off.body);
    assert.ok(script, "this machine's browser gets the button");
    assert.ok(!script.includes(b.root), "the folder is not part of the script");
    assert.match(off.body, /<form id="start" data-root="[^"<>]+">/);
    // Nobody else is told the folder, and gets no script at all.
    const stranger = await page("/", { host: `nope.localhost:${hub.port}`, accept: "text/html" });
    assert.equal(stranger.status, 404);
    sound(stranger, "nothing here");
    assert.equal(directive(stranger, "script-src"), "'none'");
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
