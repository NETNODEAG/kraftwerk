/**
 * Playwright's web server: a fresh fixture project served by the real
 * inspector with the built frontend. The fixture root is written to
 * e2e/.fixture.json so specs can touch files in it.
 */
import http from "node:http";
import { spawnSync } from "node:child_process";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeProject } from "../test/helpers/project.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const pkg = path.resolve(here, "..");
// KRAFTWERK_E2E_DIST: a build somewhere else, so a branch can be tested without replacing the web/dist a running daemon serves.
const dist = process.env.KRAFTWERK_E2E_DIST ? path.resolve(process.env.KRAFTWERK_E2E_DIST) : path.join(pkg, "web", "dist");
if (!existsSync(path.join(dist, "index.html"))) {
  const r = spawnSync("npm", ["run", "build:web"], { cwd: pkg, stdio: "inherit" });
  if (r.status !== 0) process.exit(1);
}

/**
 * E2E_SLOW=<ms>: every answer waits up to that much longer, at random, so they come in another order each time
 * (nightly.yml). On a fast machine a page is always ready before the test touches it, until the day it is not
 * (c4f6c69: a key pressed before the app had its language; f9648ea: a list that filled earlier than the test thought).
 */
const slow = Number(process.env.E2E_SLOW ?? 0);
if (slow) {
  const emit = http.Server.prototype.emit;
  http.Server.prototype.emit = function (this: http.Server, event: string, ...args: unknown[]) {
    if (event !== "request") return emit.call(this, event, ...args);
    setTimeout(() => emit.call(this, event, ...args), Math.random() * slow);
    return true;
  } as typeof emit;
}

const fx = await makeProject();
// The fixture goes with the server (Playwright ends it with SIGTERM, see playwright.config.ts).
process.on("exit", () => rmSync(path.dirname(fx.root), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
await fx.write("knowledge/.env", "SECRET=1\n");
writeFileSync(path.join(here, ".fixture.json"), JSON.stringify({ root: fx.root }));

process.env.HOME = fx.home;
// The terminal's shell (terminal.spec.ts): the plain one, not whoever runs the tests has.
process.env.SHELL = "/bin/sh";
// The speech model for dictation.spec.ts: downloaded once into kraftwerk/.cache, not into the fixture's HOME each run.
process.env.KRAFTWERK_WHISTLE_DIR ??= path.resolve(here, "../.cache/whistle");
process.env.KRAFTWERK_CLOUD_URL = "off"; // never register the e2e fixture with the real cloud
// A message in an e2e chat reaches the scripted fake agent, never a real one (it asks for one approval per prompt).
process.env.KRAFTWERK_ACP_ADAPTER = path.join(here, "../test/helpers/fake-acp-agent.mjs");
const { startInspector } = await import("../src/server/server.js");
const port = Number(process.env.E2E_PORT || 19981);
await startInspector({ outputDir: path.join(fx.root, "output"), staticDir: dist, port, root: fx.root });
// The same workspace as a device on the network sees it: nothing without pairing (devices.spec.ts).
await startInspector({ outputDir: path.join(fx.root, "output"), staticDir: dist, port: port + 1, root: fx.root, trustLoopback: false });
// The same workspace served by a daemon, by its slug (project.localhost — the fixture's folder is project/): daemon.spec.ts.
const { startHub } = await import("../src/server/server.js");
const daemon = await startHub({ port: port + 2, staticDir: dist, daemon: true });
await daemon.open(fx.root);
// A daemon as a device on the network sees it, nothing open: its own address shows an unpaired browser the pairing screen only (machine.spec.ts).
await startHub({ port: port + 3, staticDir: dist, daemon: true, trustLoopback: false });
console.log(`e2e inspector on http://127.0.0.1:${port} (as a remote device sees it: ${port + 1}; by a daemon: ${port + 2}; a daemon as a device sees it: ${port + 3}) for ${fx.root}`);
