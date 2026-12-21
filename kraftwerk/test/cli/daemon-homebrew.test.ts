import { after, afterEach, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { cli } from "../helpers/cli.js";
import { makeHomebrew, type Homebrew } from "../helpers/homebrew.js";
import { makeProject, type Fixture } from "../helpers/project.js";

/**
 * A daemon and its login item over a Homebrew node upgrade, which deletes
 * the folder the running node came from. Real processes on a pretend
 * Homebrew prefix (test/helpers/homebrew.ts); launchctl is a stand-in.
 */
describe("kraftwerk daemon over a Homebrew node upgrade", () => {
  let fx: Fixture;
  let brew: Homebrew;
  let web = "";
  let lc = "";
  let port = 0;
  const kw = (args: string[], env: Record<string, string> = {}) =>
    cli(fx.root, fx.home, args, { env: { KRAFTWERK_WEB_DIR: web, KRAFTWERK_DAEMON_PORT: String(port), KRAFTWERK_RESTART_AFTER_MS: "0", KRAFTWERK_LAUNCHCTL: lc, ...env } });
  const daemonFile = async () => JSON.parse(await readFile(path.join(fx.home, ".kraftwerk", "daemon.json"), "utf8")) as { pid: number; supervisor?: number };
  const plist = () => path.join(fx.home, "Library", "LaunchAgents", "ch.netnode.kraftwerk.daemon.plist");
  const open = () =>
    fetch(`http://127.0.0.1:${port}/api/hub/open`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ root: fx.root }) }).then((r) => assert.equal(r.status, 200));

  before(async () => {
    port = await new Promise<number>((resolve) => {
      const s = http.createServer();
      s.listen(0, "127.0.0.1", () => {
        const p = (s.address() as AddressInfo).port;
        s.close(() => resolve(p));
      });
    });
    fx = await makeProject("name: Delta\nslug: delta\ngit:\n  interval: 0\n");
    web = await mkdtemp(path.join(os.tmpdir(), "kraftwerk-test-web-"));
    await writeFile(path.join(web, "index.html"), "<!doctype html><title>stub</title>");
    lc = path.join(web, "launchctl");
    await writeFile(lc, "#!/bin/sh\nexit 0\n");
    await chmod(lc, 0o755);
    brew = await makeHomebrew();
    await brew.install("1.0.0");
  });
  afterEach(async () => {
    await kw(["daemon", "stop"]);
    await rm(plist(), { force: true });
  });
  after(async () => {
    await brew.cleanup();
    await rm(web, { recursive: true, force: true });
    await fx.cleanup();
  });

  it("install writes the link that survives, not the version's folder", async () => {
    const r = await kw(["daemon", "install"], brew.runningOn("1.0.0"));
    assert.equal(r.code, 0, r.all);
    const text = await readFile(plist(), "utf8");
    assert.ok(text.includes(`<string>${brew.opt}</string>`), text);
    assert.ok(!text.includes("Cellar"), text);
  });

  it("restart, and the supervisor after a crash, start it again on the new node", async () => {
    const started = await kw(["daemon", "start"], brew.runningOn("1.0.0"));
    assert.equal(started.code, 0, started.all);
    await open();
    const first = await daemonFile();
    await brew.upgrade("1.0.0", "2.0.0");

    const r = await kw(["daemon", "restart"]);
    assert.equal(r.code, 0, r.all);
    const second = await daemonFile();
    assert.notEqual(second.pid, first.pid);
    assert.equal(second.supervisor, first.supervisor, "the supervisor from before the upgrade started it");

    process.kill(second.pid, "SIGKILL");
    const end = Date.now() + 30_000;
    while ((await daemonFile()).pid === second.pid) {
      if (Date.now() > end) assert.fail("the supervisor did not start it again");
      await new Promise((res) => setTimeout(res, 200));
    }
    assert.equal((await daemonFile()).supervisor, first.supervisor);
  });

  // What a daemon from before this fix does: its supervisor only knows the deleted path, and dies trying it.
  it("restart starts a new daemon when the old supervisor cannot, past a login item that names the deleted node", async () => {
    const lone = await makeHomebrew();
    try {
      await lone.install("1.0.0");
      await rm(path.join(lone.prefix, "opt"), { recursive: true }); // no link: its own path is all it knows
      const started = await kw(["daemon", "start"], lone.runningOn("1.0.0"));
      assert.equal(started.code, 0, started.all);
      await open();
      const first = await daemonFile();
      assert.equal((await kw(["daemon", "install"], lone.runningOn("1.0.0"))).code, 0);
      assert.ok((await readFile(plist(), "utf8")).includes(lone.cellar("1.0.0")));
      await rm(path.join(lone.prefix, "Cellar"), { recursive: true });

      const r = await kw(["daemon", "restart"]);
      assert.equal(r.code, 0, r.all);
      assert.match(r.stdout, /login item starts .* which is gone/);
      assert.match(r.stdout, /kraftwerk daemon running/);
      assert.notEqual((await daemonFile()).supervisor, first.supervisor);
    } finally {
      await lone.cleanup();
    }
  });
});
