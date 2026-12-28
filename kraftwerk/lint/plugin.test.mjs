/**
 * Every rule against the code that made it necessary: `invalid` is what the named commit replaced, `valid` what is
 * right. A rule nobody tests here fails the last test, so one cannot be added, or quietly stop working, unseen.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { RuleTester } from "oxlint/plugins-dev";
import plugin from "./plugin.mjs";

RuleTester.describe = describe;
RuleTester.it = it;
const tester = new RuleTester({ languageOptions: { sourceType: "module", parserOptions: { lang: "tsx" } } });
const FS = 'import * as fs from "node:fs/promises";\n';
const CP = 'import { spawn, spawnSync, execFile } from "node:child_process";\n';

const CASES = {
  "whole-file-writes": {
    invalid: [
      `${FS}await fs.writeFile(path.join(dir, "meta.json"), JSON.stringify(meta, null, 2));`, // 8c39708
      `${FS}await fs.writeFile(file, JSON.stringify({ ...rec, [key]: list }, null, 2));`, // 0c121c1
      'import { writeFileSync as put } from "node:fs";\nimport { writeFileSync } from "node:fs";\nwriteFileSync(file, text);',
    ],
    valid: [`${FS}await fs.writeFile(file, text, { flag: "wx" });`, "await replaceFile(file, text);", 'import { writeFile } from "./other.js";\nwriteFile(a, b);'],
  },
  "dot-git": {
    invalid: ['if (parts.some((s) => !s || s === "." || s === ".." || s === ".git")) return null;', 'p.split("/").includes(".git");', 'p.startsWith(".git/");'], // f78588a, ebab76d
    valid: ["parts.some(namesDotGit);", 'path.join(root, ".git");'],
  },
  "record-reads": {
    invalid: [`${FS}const css = await fs.readFile(cssFile, "utf8").catch(() => null);`, `${FS}return fs.readFile(await journalPath(slug), "utf8");`], // 2cc02ec
    valid: ['await readRecord(dir, "journal.md");', "await readTextInside(root, file);"],
  },
  "no-sync-child": {
    invalid: [`${CP}const daemon = spawnSync("docker", ["version", "--format", "ok"], { timeout: 5000 });`, 'import * as cp from "node:child_process";\ncp.execFileSync("git");'], // a2832a8
    valid: [`${CP}spawn("docker", ["version"]);`],
  },
  "stable-node-path": {
    invalid: ["spawn(process.execPath, [...process.execArgv, process.argv[1]]);", 'path.join(path.dirname(process.execPath), "npm");'], // 7bbcfa9
    valid: ["spawn(stableNodePath(), args);"],
  },
  "child-env": {
    invalid: [
      `${CP}spawn("git", args, { cwd });`,
      `${CP}spawn("git", args, { cwd, env: process.env });`, // 15e42c4
      `${CP}spawn("git", args, { cwd, env: { ...process.env, FORCE_COLOR: "0" } });`, // 15e42c4
      `${CP}execFile("git", ["status"]);`,
    ],
    valid: [`${CP}spawn("git", args, { cwd, env: workspaceEnv() });`, `${CP}spawn("git", args, { cwd, env: { ...workspaceEnv(), PATH: process.env.PATH } });`, `${CP}spawn("git", args, opts);`],
  },
  "typed-path": { invalid: ["const abs = path.resolve(root);", "read(path.resolve(opts.file));"], valid: ["const abs = absolutePath(root);", "path.resolve(root, name);", 'path.resolve(".");'] }, // b5df4df
  "half-close": {
    invalid: ["const close = () => { socket.end(frame(8)); finish(); };", 'const on = (req, socket) => { up.on("error", () => socket.destroy()); if (!ok) return void socket.end("HTTP/1.1 404 Not Found"); };', 'if (!ok) socket.end("HTTP/1.1 404 Not Found\\r\\n\\r\\n");'], // kraftwerk-cloud 651e874
    valid: ["const close = () => { socket.end(frame(8)); setTimeout(() => socket.destroy(), 2000).unref(); };", 'refuseUpgrade(socket, "404 Not Found");', "res.end(body);"],
  },
  "page-headers": {
    invalid: ['res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });'], // 7c8d839
    valid: ['res.writeHead(200, { "content-type": "text/html; charset=utf-8", ...pageHeaders() });', 'res.writeHead(200, { "content-type": "text/html", ...PREVIEW_HEADERS });', 'const MIME = { ".html": "text/html; charset=utf-8" };', 'res.writeHead(200, { "content-type": "text/plain" });'],
  },
  "workspace-dirs": {
    invalid: ['for (const c of ["src/workflows", "workflows"]) look(c);', 'path.join(getProjectRoot(), "agents");', 'path.resolve(project.root, "knowledge");'], // 0423f9c
    valid: ['path.resolve(root, project.config.skills ?? "skills");', 'path.join(await agentsRoot(), slug, "skills");', "`create src/workflows first`;"],
  },
  "socket-deadline": {
    invalid: ["async function connect() { const ws = new WebSocket(url); ws.onclose = again; }", "const ask = (port) => { const s = net.connect(port); s.on('error', fail); };", "function keep() { const ws = new WebSocket(url); ws.addEventListener('close', () => { setTimeout(keep, 1000); }); }"], // 9453beb
    valid: ["function connect() { const ws = new WebSocket(url); const t = setTimeout(() => ws.close(), 15_000); }", "function f() { return new Promise((r) => { const s = net.connect(1); s.setTimeout(500, r); }); }"],
  },
  "child-error": {
    invalid: [`${CP}function a() { const p = spawn("git", x); p.on("error", f); p.stdin.on("error", f); p.stdin.end(i); }\nfunction b(req) { const p = spawn("git", y); p.on("error", f); req.pipe(p.stdin); }`, `${CP}const child = spawn("git", args);\nchild.on("close", done);`, `${CP}const p = spawn("git", args);\np.on("error", fail);\np.stdin.end(input);`], // cc3216b, cloud 4f9580f
    valid: [`${CP}function a() { const p = spawn("git", x); return new Promise((r) => { p.on("error", r); p.on("close", r); }); }`, `${CP}const p = spawn("git", args);\np.on("error", fail);\np.stdin.on("error", () => {});\np.stdin.end(input);`],
  },
  "handled-void": {
    invalid: ["void refresh();", "void refresh().then(show);", "void a?.b();"], // 9ab9953, a95b82f
    valid: ["void refresh().catch(logged('chat'));", "void refresh().then(show, fail);", "void refresh().catch(report).finally(done);"],
  },
  "shared-load": {
    invalid: ["let cache;\nasync function load() { if (cache) return cache; const raw = await read(); cache = parse(raw); return cache; }", "let own;\nasync function get() { if (!own) own = await load(); return own; }"], // 08726db
    valid: ["let cache;\nfunction load() { return (cache ??= read()); }", "async function f() { let x; if (!x) x = await g(); return x; }"],
  },
  "workspace-in-event": {
    invalid: ['const state = perWorkspace(() => new Map());\nfunction open(ws) { ws.on("close", () => { state().delete(ws); }); }'], // 5c1d99c, a95b82f
    valid: [
      'const state = perWorkspace(() => new Map());\nfunction open(ws) { const own = state(); ws.on("close", () => { own.delete(ws); }); }',
      'const state = perWorkspace(() => new Map());\nfunction open(ws) { ws.on("close", () => { if (!workspaceOpen()) return; state().delete(ws); }); }',
    ],
  },
  "machine-state": {
    invalid: ["const seen = new Map();", "export let current = null;"], // 612bf7c
    valid: ["const seen = perWorkspace(() => new Map());", 'const NAMES: ReadonlySet<string> = new Set();', "function f() { const own = new Map(); }"],
    filename: "/x/src/core/new.ts",
  },
  "trusted-html": {
    invalid: ["el.innerHTML = text;", "<div dangerouslySetInnerHTML={{ __html: text }} />;", 'el.insertAdjacentHTML("beforeend", text);', "marker.bindTooltip(place.title);"], // 248ff03, 8c09dfb, 4fe15e5
    valid: ["<div dangerouslySetInnerHTML={asHtml(safeHtml(text))} />;", "el.textContent = text;", "marker.bindTooltip(label(place.title));"],
  },
  "typed-api": {
    invalid: ['fetch("/api/boards");', 'new EventSource("/api/x");', "new WebSocket(url);"], // c29e10f, fcd0b6f
    valid: ['api.call("boards.list");'],
  },
  "no-fixed-sleep": {
    invalid: ["await new Promise((r) => setTimeout(r, 300));", "await page.waitForTimeout(500);"], // 103fdf2, 3a81ed3
    valid: ["while (!seen()) await new Promise((r) => setTimeout(r, 25));", 'await quiet(300, "nothing is pushed");', "await until(() => seen());"],
  },
};

for (const [name, { invalid, valid, filename = "/x/src/core/file.tsx" }] of Object.entries(CASES))
  tester.run(name, plugin.rules[name], {
    valid: valid.map((code) => ({ code, filename })),
    invalid: invalid.map((code) => ({ code, filename, errors: 1 })),
  });

it("every rule has code it reports and code it lets through", () => {
  assert.deepEqual(Object.keys(CASES).sort(), Object.keys(plugin.rules).sort());
  for (const [name, c] of Object.entries(CASES)) assert.ok(c.invalid.length && c.valid.length, name);
});
