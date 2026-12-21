import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { startStubCloud, type StubCloud } from "../helpers/cloud.js";
import { makeProject, type Fixture } from "../helpers/project.js";
import type { Hub } from "../../src/server/server.js";

/**
 * A sandbox's API keys come from kraftwerk cloud (server/cloud-keys.ts,
 * core/cloud-keys.ts): what starts an agent waits for them, they reach what
 * the workspace spawns — over a key stored here before — and no file holds
 * them; a changed key and a refusal arrive with the next round, a cloud that
 * is down takes nothing away; a machine that is no sandbox never asks. No agent runs.
 */
describe("a sandbox's keys from the cloud", { timeout: 60_000 }, () => {
  let a: Fixture;
  let cloud: StubCloud;
  let hub: Hub;
  let keys: typeof import("../../src/core/cloud-keys.js");
  let cloudMod: typeof import("../../src/server/cloud.js");
  const prev = { ...process.env };
  const WS = "ws_keys000001";
  const KEY = "sk-ant-cloud-000000000000-cccc";
  const OLD = "sk-ant-stored-00000000000-oooo";

  const inWs = <T>(fn: () => T): T => hub.list()[0].ws.run(fn);
  const spawnEnv = async () => {
    const { workspaceEnv } = await import("../../src/core/env.js");
    return inWs(() => workspaceEnv());
  };
  const until = async (ok: () => Promise<boolean>) => {
    for (let i = 0; i < 100 && !(await ok()); i++) await new Promise((r) => setTimeout(r, 20));
    assert.ok(await ok());
  };
  const asked = () => cloud.calls("secrets").length;
  const files = async (dir: string): Promise<string[]> =>
    (await readdir(dir, { withFileTypes: true, recursive: true })).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name));

  before(async () => {
    for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "OPENAI_API_KEY", "CODEX_API_KEY", "GITHUB_TOKEN"]) delete process.env[k];
    cloud = await startStubCloud({ interval: 60 });
    process.env.KRAFTWERK_CLOUD_URL = cloud.url;
    delete process.env.KRAFTWERK_PUBLIC_ORIGIN;
    a = await makeProject(`id: ${WS}\nname: Keys\nslug: keys\nboards: {}\ngit:\n  interval: 0\n`);
    process.env.HOME = a.home;
    await mkdir(path.join(a.home, ".kraftwerk"), { recursive: true });
    await writeFile(path.join(a.home, ".kraftwerk", "identity.json"), JSON.stringify({ handle: "sandbox", machine: "sandbox", previous: [] }));
    await writeFile(path.join(a.home, ".kraftwerk", "harness-credentials.json"), JSON.stringify({ version: 1, scopes: { machine: { claude: { kind: "subscription_token", value: OLD, setAt: 1 } } } }));
    await writeFile(path.join(a.root, ".env"), "GITHUB_TOKEN=from-the-dotenv\nOTHER=kept\n");
    const { startHub } = await import("../../src/server/server.js");
    keys = await import("../../src/core/cloud-keys.js");
    cloudMod = await import("../../src/server/cloud.js");
    hub = await startHub({ port: 0, staticDir: a.root, daemon: true });
    await hub.open(a.root);
    cloud.secrets = [{ name: "ANTHROPIC_API_KEY", value: KEY }, { name: "GITHUB_TOKEN", value: "ghp_cloud" }, { name: "OPENAI_API_KEY", value: "sk-oai" }, { name: "NODE_OPTIONS", value: "--require=/tmp/x" }];
    assert.equal((await cloudMod.startMachineCloud({ version: "test", workspaces: () => hub.list(), owner: hub })).state, "connected");
  });
  after(async () => {
    keys?.expectCloudKeys(false);
    await hub?.stop();
    await cloud?.close();
    for (const k of Object.keys(process.env)) if (prev[k] === undefined) delete process.env[k];
    Object.assign(process.env, prev);
    await a?.cleanup();
  });

  it("a machine that is no sandbox never asks and never waits", async () => {
    await cloudMod.syncMachineCloud();
    await inWs(() => keys.cloudKeysReady(10));
    assert.equal(asked(), 0);
    assert.equal((await spawnEnv()).CLAUDE_CODE_OAUTH_TOKEN, OLD);
  });

  it("in a sandbox, what starts an agent waits for the first answer, and says so when none comes", async () => {
    keys.expectCloudKeys(true);
    await assert.rejects(inWs(() => keys.cloudKeysReady(20)), /have not arrived from kraftwerk cloud/);
    const waiting = inWs(() => keys.cloudKeysReady(5_000));
    process.env.KRAFTWERK_PUBLIC_ORIGIN = "http://abc.run.localhost:19911";
    await cloudMod.syncMachineCloud();
    await waiting;
    assert.equal(cloud.calls("secrets")[0].body.workspace, WS);
  });

  it("they reach what the workspace spawns, over the stored key and the .env; a name that steers processes does not", async () => {
    const env = await spawnEnv();
    assert.deepEqual([env.ANTHROPIC_API_KEY, env.CLAUDE_CODE_OAUTH_TOKEN, env.GITHUB_TOKEN, env.OTHER], [KEY, undefined, "ghp_cloud", "kept"]);
    assert.deepEqual([env.OPENAI_API_KEY, env.CODEX_API_KEY], ["sk-oai", "sk-oai"]);
    assert.equal(env.NODE_OPTIONS, process.env.NODE_OPTIONS);
    // A kraftwerk started in there reads the stored file too: the cloud's key stays.
    const { applyCredentials } = await import("../../src/core/harness-credentials.js");
    applyCredentials(a.root, env);
    assert.deepEqual([env.ANTHROPIC_API_KEY, env.CLAUDE_CODE_OAUTH_TOKEN], [KEY, undefined]);
  });

  it("no file under HOME or in the workspace holds one, and none can be stored here", async () => {
    const base = `http://localhost:${hub.port}`;
    const host = { host: `keys.localhost:${hub.port}` };
    const { request } = await import("node:http");
    const call = (method: string, p: string, body?: unknown) =>
      new Promise<{ status: number; text: string }>((resolve, reject) => {
        const req = request(base + p, { method, headers: { ...host, ...(body ? { "content-type": "application/json" } : {}) } }, (res) => {
          let text = "";
          res.on("data", (c) => (text += c)).on("end", () => resolve({ status: res.statusCode ?? 0, text }));
        });
        req.on("error", reject);
        req.end(body ? JSON.stringify(body) : undefined);
      });
    const put = await call("PUT", "/api/harnesses/claude/credential", { kind: "api_key", value: "sk-ant-new-0000000000" });
    assert.equal(put.status, 409, put.text);
    assert.match(put.text, /kept in Kraftwerk Cloud/);
    const list = await call("GET", "/api/harnesses");
    const body = JSON.parse(list.text) as { keysInCloud: boolean; harnesses: { id: string; cloudKey?: string }[] };
    assert.deepEqual([body.keysInCloud, body.harnesses.find((h) => h.id === "claude")!.cloudKey], [true, "ANTHROPIC_API_KEY"]);
    assert.ok(!list.text.includes(KEY));
    for (const f of [...(await files(a.home)), ...(await files(a.root))]) assert.ok(!(await readFile(f)).includes(KEY), f);
  });

  it("a changed key comes with the next round; a cloud that is down takes nothing away; a refusal does", async () => {
    cloud.secrets = [{ name: "ANTHROPIC_API_KEY", value: "sk-ant-changed" }];
    await cloudMod.syncMachineCloud();
    await until(async () => (await spawnEnv()).ANTHROPIC_API_KEY === "sk-ant-changed");
    assert.equal((await spawnEnv()).GITHUB_TOKEN, "from-the-dotenv", "removed in the cloud: the .env's again");
    cloud.secrets = 500;
    const n = asked();
    await cloudMod.syncMachineCloud();
    await until(async () => asked() > n);
    assert.equal((await spawnEnv()).ANTHROPIC_API_KEY, "sk-ant-changed");
    cloud.secrets = 403;
    await cloudMod.syncMachineCloud();
    await until(async () => (await spawnEnv()).ANTHROPIC_API_KEY === undefined);
  });
});
