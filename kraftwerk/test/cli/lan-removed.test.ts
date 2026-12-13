import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import net, { type AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cli } from "../helpers/cli.js";
import { makeProject, type Fixture } from "../helpers/project.js";

/**
 * `--lan` put kraftwerk on the network as plain http, a device's token in
 * the clear; it was removed on 2026-12-13 — devices come in through the
 * relay. A login item installed with it still runs `kraftwerk daemon --lan`,
 * so the option is taken, hidden from --help, and does nothing but say so:
 * the daemon starts, on this machine only. Real processes, private HOME,
 * a stub web UI (KRAFTWERK_WEB_DIR).
 */
const BIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../bin/kraftwerk.js");

const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const s = http.createServer();
    s.listen(0, "127.0.0.1", () => {
      const port = (s.address() as AddressInfo).port;
      s.close(() => resolve(port));
    });
  });

/** Whether something accepts a connection at host:port. */
const accepts = (host: string, port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = net.connect({ host, port, timeout: 2000 });
    socket.once("connect", () => (socket.destroy(), resolve(true)));
    socket.once("error", () => resolve(false));
    socket.once("timeout", () => (socket.destroy(), resolve(false)));
  });

describe("--lan is gone", () => {
  let fx: Fixture;
  let web = "";
  let port = 0;
  let daemon: ChildProcess | undefined;
  let output = "";
  const env = () => ({ KRAFTWERK_WEB_DIR: web, KRAFTWERK_DAEMON_PORT: String(port) });

  before(async () => {
    port = await freePort();
    fx = await makeProject("name: Alpha\nslug: alpha\ngit:\n  interval: 0\n");
    web = await mkdtemp(path.join(os.tmpdir(), "kraftwerk-test-web-"));
    await writeFile(path.join(web, "index.html"), "<!doctype html><title>stub</title>");
  });
  after(async () => {
    if (daemon && daemon.exitCode === null && daemon.signalCode === null) {
      const exited = new Promise<void>((r) => daemon!.once("exit", () => r()));
      daemon.kill("SIGTERM");
      await exited;
    }
    await rm(web, { recursive: true, force: true });
    await fx.cleanup();
  });

  it("--help of `daemon`, `daemon install` and `ui` does not offer it", async () => {
    for (const args of [["daemon", "--help"], ["daemon", "install", "--help"], ["ui", "--help"]]) {
      const r = await cli(fx.root, fx.home, args, { env: env() });
      assert.equal(r.code, 0, r.all);
      assert.match(r.stdout, /--port/, args.join(" "));
      assert.doesNotMatch(r.stdout, /--lan|network/, args.join(" "));
    }
  });

  it("`kraftwerk daemon --lan` still starts, says the option is gone, and listens on this machine only", async () => {
    const childEnv: NodeJS.ProcessEnv = { ...process.env, ...env(), HOME: fx.home, NO_COLOR: "1", KRAFTWERK_CLOUD_URL: "off" };
    delete childEnv.KRAFTWERK_UI_HOST;
    daemon = spawn(process.execPath, [BIN, "daemon", "--lan"], { cwd: fx.root, env: childEnv, stdio: ["ignore", "pipe", "pipe"] });
    daemon.stdout!.on("data", (d: Buffer) => (output += d.toString()));
    daemon.stderr!.on("data", (d: Buffer) => (output += d.toString()));
    const until = Date.now() + 20_000;
    // Its log says it listens (the hub can answer before the pipe hands over the lines before it).
    while (!/listening on/.test(output) || !(await fetch(`http://127.0.0.1:${port}/api/hub`, { signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false))) {
      if (daemon.exitCode !== null) assert.fail(`the daemon exited ${daemon.exitCode}:\n${output}`);
      if (Date.now() > until) assert.fail(`the daemon did not answer:\n${output}`);
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.match(output, /WARN +daemon +--lan was removed: kraftwerk listens on this machine only/);
    assert.match(output, /reach this machine from anywhere.*`kraftwerk remote on`/);
    assert.doesNotMatch(output, /on your network/i);
    // Not on the network: an address of this machine that is not loopback refuses the port (when the machine has one).
    const lan = Object.values(os.networkInterfaces())
      .flat()
      .filter((a): a is os.NetworkInterfaceInfo => !!a && a.family === "IPv4" && !a.internal)
      .map((a) => a.address);
    for (const address of lan) assert.equal(await accepts(address, port), false, `the daemon answers on ${address}:${port}`);
    assert.equal(await accepts("127.0.0.1", port), true);
  });

  it("`kraftwerk ui --lan` hands the workspace to the daemon like `kraftwerk ui`, and says the option is gone", async () => {
    const r = await cli(fx.root, fx.home, ["ui", "--lan"], { env: env() });
    assert.equal(r.code, 0, r.all);
    assert.match(r.stderr, /--lan was removed: kraftwerk listens on this machine only/);
    assert.match(r.stdout, new RegExp(`Kraftwerk UI: http://alpha\\.localhost:${port} \\(served by the kraftwerk daemon`));
    assert.doesNotMatch(r.all, /On your network/);
  });
});
