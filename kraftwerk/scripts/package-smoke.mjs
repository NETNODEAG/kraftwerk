/**
 * The package as someone installs it: packed, installed into an empty folder with production dependencies only, and
 * used. What only works in the repo fails here: a file missing from `files` (b84de8e), a module that is a devDependency
 * (a6ccbf3), a build without the web UI, a Node older than what the dependencies ask for.
 *
 *   npm run build && npm run build:web && node scripts/package-smoke.mjs
 */
import { execFile, execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const PKG = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "kw-smoke-")));
const home = path.join(dir, "home");
const app = path.join(dir, "app");
const ws = path.join(dir, "workspace");
for (const d of [home, app, ws]) mkdirSync(d);
// Nothing of the session it runs in, and never the real cloud.
const cache = execFileSync("npm", ["config", "get", "cache"], { encoding: "utf8" }).trim();
const env = { PATH: process.env.PATH, HOME: home, npm_config_cache: cache, TMPDIR: dir, KRAFTWERK_CLOUD_URL: "off", NO_COLOR: "1" };
const say = (ok, what) => console.log(`${ok ? "✔" : "✖"} ${what}`);
let failed = false;
const step = async (what, fn) => {
  try {
    const note = await fn();
    say(true, note ? `${what}: ${note}` : what);
  } catch (err) {
    failed = true;
    say(false, `${what}: ${err.message}\n${err.stderr ?? ""}`.trim());
  }
};
const must = (cond, message) => {
  if (!cond) throw new Error(message);
};

let daemon;
try {
  const { version, name } = JSON.parse(readFileSync(path.join(PKG, "package.json"), "utf8"));
  // Built already (prepublishOnly would build it again): --ignore-scripts.
  const { stdout } = await run("npm", ["pack", "--ignore-scripts", "--json", "--pack-destination", dir], { cwd: PKG, maxBuffer: 64e6 });
  const packed = Object.values(JSON.parse(stdout))[0];
  const files = packed.files.map((f) => f.path);

  await step("the package holds what it needs and nothing else", () => {
    for (const f of ["bin/kraftwerk.js", "dist/index.js", "dist/index.d.ts", "web/dist/index.html", "web/dist-remote/sw.js", "schema/", "schema/chat-events.sample.json", "runner/"]) must(files.some((x) => x === f || (f.endsWith("/") && x.startsWith(f))), `${f} is missing`);
    const stray = files.filter((f) => /(^|\/)(test|e2e|lint|node_modules|\.env)(\/|$)|\.(test|spec)\.|\.tsbuildinfo$/.test(f));
    must(!stray.length, `does not belong in it: ${stray.slice(0, 5).join(", ")}`);
    return `${files.length} files, ${Math.round(packed.size / 1e5) / 10} MB`;
  });

  writeFileSync(path.join(app, "package.json"), '{"private":true}');
  await step(`installs on node ${process.version}`, async () => {
    // engine-strict: a dependency that asks for a newer node than this one fails the install.
    await run("npm", ["install", "--omit=dev", "--no-fund", "--no-audit", "--engine-strict", path.join(dir, packed.filename)], { cwd: app, env, maxBuffer: 64e6 });
  });
  const bin = path.join(app, "node_modules", name, "bin/kraftwerk.js");
  const kw = (args, cwd = ws) => run(process.execPath, [bin, ...args], { cwd, env, timeout: 60_000 });

  await step("says its version", async () => must((await kw(["--version"])).stdout.trim() === version, `not ${version}`));
  await step("makes a workspace", async () => {
    await run("git", ["init", "-q", ws], { env });
    await kw(["init", "--yes"]).catch(() => kw(["init"]));
    must(readFileSync(path.join(ws, "kraftwerk.yml"), "utf8").length > 0, "no kraftwerk.yml");
  });
  await step("can be imported, by every way in", async () => {
    const { exports: ways } = JSON.parse(readFileSync(path.join(app, "node_modules", name, "package.json"), "utf8"));
    for (const way of Object.keys(ways).filter((w) => !w.includes("*") && !w.endsWith(".json"))) await run(process.execPath, ["--input-type=module", "-e", `await import(${JSON.stringify(path.posix.join(name, way))})`], { cwd: app, env });
    return Object.keys(ways).join(", ");
  });

  await step("serves its web UI", async () => {
    const port = await new Promise((resolve, reject) => {
      const s = net.createServer().once("error", reject);
      s.listen(0, "127.0.0.1", () => {
        const { port } = s.address();
        s.close(() => resolve(port));
      });
    });
    let out = "";
    daemon = spawn(process.execPath, [bin, "daemon", "--port", String(port)], { cwd: ws, env, stdio: ["ignore", "pipe", "pipe"] });
    daemon.on("error", (err) => (out += err.message));
    for (const s of [daemon.stdout, daemon.stderr]) s.on("data", (d) => (out += d));
    const get = (p) => fetch(`http://127.0.0.1:${port}${p}`).catch(() => null);
    const end = Date.now() + 30_000;
    while (!(await get("/api/hub"))?.ok) {
      must(daemon.exitCode === null && Date.now() < end, `the daemon does not answer:\n${out.slice(-1500)}`);
      await new Promise((r) => setTimeout(r, 100));
    }
    const html = await (await get("/")).text();
    const scripts = [...html.matchAll(/(?:src|href)="\.?(\/[^"]+\.(?:js|css))"/g)].map((m) => m[1]);
    must(scripts.length > 0, "the page loads no script");
    for (const s of scripts) must((await get(s))?.ok, `${s} is not served`);
  });
} finally {
  if (daemon?.exitCode === null) {
    daemon.kill("SIGTERM");
    await Promise.race([new Promise((r) => daemon.once("exit", r)), new Promise((r) => setTimeout(r, 8_000))]);
    if (daemon.exitCode === null) daemon.kill("SIGKILL");
  }
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
process.exit(failed ? 1 : 0);
