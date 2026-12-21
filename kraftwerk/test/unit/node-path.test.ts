import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { connectAcp } from "../../src/acp.js";
import { stableNodePath } from "../../src/core/node-path.js";
import { selfCommand } from "../../src/core/self-command.js";
import { npmCommand } from "../../src/core/update.js";
import { makeHomebrew, type Homebrew } from "../helpers/homebrew.js";

/** The path new processes are started with: a Homebrew node's own path is deleted by the next `brew upgrade`. */
describe("stableNodePath", () => {
  const made: Homebrew[] = [];
  const brewed = async (formula?: string) => {
    const b = await makeHomebrew(formula);
    made.push(b);
    return b;
  };
  /** Run `fn` as if this process were a Mac's node at `execPath`. */
  const as = async <T>(execPath: string, fn: () => T | Promise<T>): Promise<T> => {
    const real = { execPath: process.execPath, platform: Object.getOwnPropertyDescriptor(process, "platform")! };
    process.execPath = execPath;
    Object.defineProperty(process, "platform", { value: "darwin", configurable: true });
    try {
      return await fn();
    } finally {
      process.execPath = real.execPath;
      Object.defineProperty(process, "platform", real.platform);
    }
  };
  afterEach(async () => {
    for (const b of made.splice(0)) await b.cleanup();
  });

  for (const formula of ["node", "node@22"])
    it(`${formula}: the opt link, which still runs after an upgrade deleted the version's folder`, async () => {
      const brew = await brewed(formula);
      await brew.install("26.13.1_2");
      const running = brew.cellar("26.13.1_2");
      assert.equal(stableNodePath(running, "darwin"), brew.opt);
      await brew.upgrade("26.13.1_2", "26.15.1_2");
      assert.ok(!existsSync(running));
      assert.equal(stableNodePath(running, "darwin"), brew.opt);
      assert.equal(spawnSync(stableNodePath(running, "darwin"), ["-p", "1"], { encoding: "utf8" }).stdout, "1\n");
    });

  it("without the link, or with one that leads nowhere, the path stays", async () => {
    const brew = await brewed();
    await brew.install("1.0.0");
    const running = brew.cellar("1.0.0");
    await rm(path.join(brew.prefix, "Cellar"), { recursive: true });
    assert.equal(stableNodePath(running, "darwin"), running, "dangling");
    await rm(path.join(brew.prefix, "opt"), { recursive: true });
    assert.equal(stableNodePath(running, "darwin"), running, "missing");
  });

  it("another formula's link is not taken: node@22 does not become node", async () => {
    const brew = await brewed("node");
    await brew.install("26.0.0");
    const other = path.join(brew.prefix, "Cellar", "node@22", "22.1.0", "bin", "node");
    assert.equal(stableNodePath(other, "darwin"), other);
  });

  it("leaves every other install alone, and Linux altogether", async () => {
    for (const p of ["/Users/a/.nvm/versions/node/v22.1.0/bin/node", "/usr/local/bin/node", "/opt/homebrew/opt/node/bin/node", "/opt/homebrew/Cellar/nodenv/1.0/bin/node"])
      assert.equal(stableNodePath(p, "darwin"), p);
    const brew = await brewed();
    await brew.install("1.0.0");
    assert.equal(stableNodePath(brew.cellar("1.0.0"), "linux"), brew.cellar("1.0.0"));
  });

  it("this same kraftwerk, and the npm of an update, are started from the link", async () => {
    const brew = await brewed();
    await brew.install("1.0.0");
    await brew.upgrade("1.0.0", "2.0.0");
    await as(brew.cellar("1.0.0"), () => {
      assert.equal(selfCommand(["daemon"]).cmd, brew.opt);
      assert.equal(npmCommand(), "npm", "no npm next to it: the PATH's");
    });
  });

  it("an agent starts in a process whose own node was deleted", async () => {
    const brew = await brewed();
    await brew.install("1.0.0");
    await brew.upgrade("1.0.0", "2.0.0");
    const before = process.env.KRAFTWERK_ACP_ADAPTER;
    process.env.KRAFTWERK_ACP_ADAPTER = path.join(path.dirname(fileURLToPath(import.meta.url)), "../helpers/fake-acp-agent.mjs");
    try {
      const { child } = await as(brew.cellar("1.0.0"), () =>
        connectAcp("claude", {
          cwd: brew.prefix,
          env: process.env,
          clientName: "test",
          client: { sessionUpdate() {}, requestPermission: async () => ({ outcome: { outcome: "cancelled" } }) },
          onError: (err) => assert.fail(err),
          onClose() {},
        }),
      );
      assert.equal(child.spawnfile, brew.opt);
      child.kill();
    } finally {
      if (before === undefined) delete process.env.KRAFTWERK_ACP_ADAPTER;
      else process.env.KRAFTWERK_ACP_ADAPTER = before;
    }
  });
});
