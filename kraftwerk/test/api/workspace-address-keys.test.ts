import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { stringify } from "yaml";
import { makeProject, type Fixture } from "../helpers/project.js";
import type { Hub } from "../../src/server/server.js";

/**
 * kraftwerk.yml comes with the workspace: whoever may commit to it writes it. It never says where this machine sends
 * its id, its key and its secret. Every key of the schema that names an address points at a listener here, on a
 * machine that chose no cloud itself (the default install), and the listener must hear nothing. (3a5d55a: `cloud.url`
 * counted then.) A key added to the schema later is in this without a change here.
 */
type Schema = { properties?: Record<string, Schema>; type?: unknown };
const NAMES_AN_ADDRESS = /url|host|origin|server|endpoint|address|proxy|registry|webhook/i;
function addressed(s: Schema, value: string): { config: Record<string, unknown>; keys: string[] } {
  const config: Record<string, unknown> = {};
  const keys: string[] = [];
  for (const [k, v] of Object.entries(s.properties ?? {})) {
    if (v.properties) {
      const below = addressed(v, value);
      if (below.keys.length) (config[k] = below.config), keys.push(...below.keys.map((b) => `${k}.${b}`));
    } else if (NAMES_AN_ADDRESS.test(k) && [v.type].flat().includes("string")) (config[k] = value), keys.push(k);
  }
  return { config, keys };
}

describe("the addresses in a workspace's kraftwerk.yml", () => {
  let fx: Fixture;
  let hub: Hub;
  let listener: http.Server;
  let heard: string[];
  let outside: string[];
  let keys: string[];
  const env = { HOME: process.env.HOME, KRAFTWERK_CLOUD_URL: process.env.KRAFTWERK_CLOUD_URL };
  const realFetch = globalThis.fetch;

  before(async () => {
    heard = [];
    outside = [];
    listener = http.createServer((req, res) => {
      heard.push(`${req.method} ${req.url}`);
      res.writeHead(500).end();
    });
    await new Promise<void>((r) => listener.listen(0, "127.0.0.1", r));
    const schema = JSON.parse(readFileSync(new URL("../../schema/kraftwerk.schema.json", import.meta.url), "utf8")) as Schema;
    const said = addressed(schema, `http://127.0.0.1:${(listener.address() as AddressInfo).port}`);
    keys = said.keys;
    fx = await makeProject(stringify({ name: "fixture", git: { interval: 0 }, ...said.config }));
    process.env.HOME = fx.home;
    delete process.env.KRAFTWERK_CLOUD_URL;
    // This machine's own choice is the real cloud: what goes there is noted and goes nowhere.
    globalThis.fetch = (async (to: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = new URL(to instanceof Request ? to.url : to);
      if (["127.0.0.1", "localhost"].includes(url.hostname)) return realFetch(to, init);
      outside.push(url.origin);
      throw new TypeError("fetch failed: the test lets nothing out");
    }) as typeof fetch;
    const { startHub } = await import("../../src/server/server.js");
    hub = await startHub({ port: 0, staticDir: fx.root, daemon: true });
    await hub.open(fx.root);
    const { startMachineCloud } = await import("../../src/server/cloud.js");
    await startMachineCloud({ version: "0.0.0", workspaces: () => hub.list(), owner: hub });
  });
  after(async () => {
    await hub?.stop();
    globalThis.fetch = realFetch;
    for (const [k, v] of Object.entries(env)) v === undefined ? delete process.env[k] : (process.env[k] = v);
    await new Promise((r) => listener?.close(r));
    await fx?.cleanup();
  });

  it("choose nothing for the machine: it asks its own cloud, and theirs hears nothing", async () => {
    assert.ok(keys.includes("cloud.url"), `the schema's address keys: ${keys.join(", ")}`);
    for (const end = Date.now() + 15_000; !outside.length && !heard.length && Date.now() < end; ) await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(heard, [], "sent to an address the workspace chose");
    const { CLOUD_DEFAULT_URL } = await import("../../src/config.js");
    assert.deepEqual([...new Set(outside)], [CLOUD_DEFAULT_URL], "the machine never asked its own cloud: this test saw nothing");
  });
});
