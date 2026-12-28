import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { startStubCloud, type StubCloud } from "../helpers/cloud.js";
import { makeProject, type Fixture } from "../helpers/project.js";
import type { Hub, OpenWorkspace } from "../../src/server/server.js";
import { quiet } from "../helpers/until.js";

/**
 * One kraftwerk serving several workspaces (the daemon's hub), in-process:
 * each open workspace is reached by its slug only, keeps its data, `.env`,
 * background jobs, live updates and registry entry to itself (the cloud
 * knows the machine, with every open workspace as a child), and closing one leaves the others running. Opening, closing,
 * starting and stopping go through the hub (and the daemon file), never by
 * killing the process.
 */
const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const s = http.createServer();
    s.listen(0, "127.0.0.1", () => {
      const port = (s.address() as AddressInfo).port;
      s.close(() => resolve(port));
    });
  });

/** What the daemon sends at its own pages: the web UI's shell, nothing of its own (web/src/machine.tsx draws them). */
const SHELL = `<!doctype html><html><head><script src="/theme.js"></script></head><body><div id="root"></div><script type="module" src="/assets/index.js"></script></body></html>`;

describe("hub: one kraftwerk, several workspaces", () => {
  let a: Fixture;
  let b: Fixture;
  let g: Fixture;
  let clash: Fixture;
  let hub: Hub;
  let alpha: OpenWorkspace;
  let beta: OpenWorkspace;
  let aliasPort = 0;
  let cloud: StubCloud;
  const prevEnv = { HOME: process.env.HOME, KRAFTWERK_CLOUD_URL: process.env.KRAFTWERK_CLOUD_URL, SHELL_WINS: process.env.SHELL_WINS };

  const base = () => `http://127.0.0.1:${hub.port}`;
  const get = async (p: string) => {
    const r = await fetch(base() + p);
    return { status: r.status, body: (await r.json().catch(() => null)) as Record<string, unknown> };
  };
  const post = (p: string, body: unknown) => fetch(base() + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const viaHost = (host: string, p: string) =>
    new Promise<{ status: number; body: string }>((resolve, reject) => {
      http
        .get({ host: "127.0.0.1", port: hub.port, path: p, headers: { host: `${host}:${hub.port}` } }, (res) => {
          let body = "";
          res.on("data", (c) => (body += c));
          res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
        })
        .on("error", reject);
    });
  const waitFor = async (ok: () => boolean | Promise<boolean>, ms = 5000) => {
    const until = Date.now() + ms;
    while (!(await ok())) {
      if (Date.now() > until) throw new Error("timed out");
      await new Promise((r) => setTimeout(r, 25));
    }
  };

  before(async () => {
    cloud = await startStubCloud({ interval: 60 });
    process.env.KRAFTWERK_CLOUD_URL = cloud.url;

    aliasPort = await freePort();
    a = await makeProject("name: Alpha\nslug: alpha\nvibeables: {}\ngit:\n  interval: 0\n");
    b = await makeProject("name: Beta\nslug: beta\ngit:\n  interval: 0\n");
    g = await makeProject(`name: Gamma\nslug: gamma\nport: ${aliasPort}\ngit:\n  interval: 0\n`);
    clash = await makeProject("name: Not Alpha\nslug: alpha\ngit:\n  interval: 0\n");
    await a.write(".env", "TEAM=alpha\nSHELL_WINS=from-file\n");
    await b.write(".env", "TEAM=beta\n");
    process.env.SHELL_WINS = "from-shell";
    process.env.HOME = a.home;
    // The web UI's shell (the built index.html stands in): every page of the daemon is it.
    await a.write("index.html", SHELL);
    await a.write("assets/index.js", "export {};\n");

    const { startHub } = await import("../../src/server/server.js");
    hub = await startHub({ port: 0, staticDir: a.root, daemon: true });
    alpha = await hub.open(a.root);
    beta = await hub.open(b.root);
  });
  after(async () => {
    await hub?.stop();
    await cloud.close();
    for (const [k, v] of Object.entries(prevEnv)) if (v === undefined) delete process.env[k];
    else process.env[k] = v;
    for (const f of [a, b, g, clash]) await f?.cleanup();
  });

  it("lists what it serves; its own address names no workspace", async () => {
    const list = await get("/api/hub");
    assert.equal(list.status, 200);
    const ws = (list.body as { daemon: boolean; workspaces: Array<{ slug: string; url: string; root: string }> }).workspaces;
    assert.deepEqual(ws.map((w) => [w.slug, w.url, w.root]), [
      ["alpha", `http://alpha.localhost:${hub.port}`, a.root],
      ["beta", `http://beta.localhost:${hub.port}`, b.root],
    ]);
    // Its own address is the web UI's shell — the machine's page is a screen of it — and the screen's data is the API's.
    const page = await fetch(base() + "/");
    assert.equal(page.status, 200);
    assert.equal(await page.text(), SHELL);
    // What the page shows of each and searches: where it opens, its folder on this machine, its icon, agents and projects.
    const listed = (list.body as { workspaces: Array<{ name: string; url: string; rootLabel?: string; agents: unknown[]; projects: unknown[] }> }).workspaces;
    assert.deepEqual(listed.map((w) => [w.name, w.url]), [["Alpha", `http://alpha.localhost:${hub.port}`], ["Beta", `http://beta.localhost:${hub.port}`]]);
    assert.ok(listed[0].rootLabel, "this machine's browser is told the folder");
    assert.ok(Array.isArray(listed[0].agents) && Array.isArray(listed[0].projects), "and what the search finds in it");
    const meta = await get("/api/meta");
    assert.equal(meta.status, 404, "an API call at the daemon's address must name a workspace");
    assert.deepEqual((meta.body as { workspaces: string[] }).workspaces, ["alpha", "beta"]);
    assert.equal((await get("/api/protocol")).status, 200, "the machine's routes need none");
  });

  it("routes by slug — path and host form — and refuses a slug it does not serve", async () => {
    assert.equal((await get("/w/alpha/api/meta?probe=1")).body.workspaceSlug, "alpha");
    assert.equal(JSON.parse((await viaHost("beta.localhost", "/api/meta?probe=1")).body).workspaceSlug, "beta");
    assert.equal((await get("/w/nope/api/meta")).status, 404);
    assert.equal((await viaHost("nope.localhost", "/api/meta")).status, 404);
  });

  it("keeps each workspace's data to itself", async () => {
    assert.equal((await post("/w/alpha/api/knowledge", { name: "only-alpha" })).status, 200);
    const inAlpha = JSON.stringify((await get("/w/alpha/api/knowledge")).body);
    const inBeta = JSON.stringify((await get("/w/beta/api/knowledge")).body);
    assert.match(inAlpha, /only-alpha/);
    assert.doesNotMatch(inBeta, /only-alpha/);
    assert.ok(existsSync(path.join(a.root, "knowledge", "only-alpha")));
    assert.ok(!existsSync(path.join(b.root, "knowledge", "only-alpha")));
  });

  it("gives each workspace its own .env; a value set in the shell still wins", async () => {
    const { workspaceEnv } = await import("../../src/core/env.js");
    assert.equal(alpha.ws.run(() => workspaceEnv().TEAM), "alpha");
    assert.equal(beta.ws.run(() => workspaceEnv().TEAM), "beta");
    assert.equal(alpha.ws.run(() => workspaceEnv().SHELL_WINS), "from-shell");
    assert.equal(process.env.TEAM, undefined, "the daemon's own environment stays clean");
  });

  it("runs each workspace's background jobs; the machine registers once with both as its workspaces", async () => {
    const { routineSchedulerRunning } = await import("../../src/core/routines.js");
    assert.equal(alpha.ws.run(routineSchedulerRunning), true);
    assert.equal(beta.ws.run(routineSchedulerRunning), true);
    assert.equal(cloud.hits.length, 0, "opening a workspace registers nothing; the daemon's machine client does");
    const { startMachineCloud } = await import("../../src/server/cloud.js");
    await startMachineCloud({ version: "test", workspaces: () => hub.list(), owner: hub });
    const regs = cloud.calls("register");
    assert.equal(regs.length, 1);
    assert.deepEqual((regs[0].body.workspaces as Array<{ slug: string; root?: string }>).map((w) => [w.slug, w.root]), [
      ["alpha", undefined],
      ["beta", undefined],
    ]);
    const cloudOf = async (slug: string) => ((await get(`/w/${slug}/api/meta?probe=1`)).body.cloud as { state: string }).state;
    assert.equal(await cloudOf("alpha"), "connected");
    assert.equal(await cloudOf("beta"), "connected");
  });

  it("one socket reaches every workspace by `ws`; a live update stays in its workspace", async () => {
    const ws = new WebSocket(`${base().replace(/^http/, "ws")}/api/ws`);
    const msgs: Array<Record<string, unknown>> = [];
    ws.onmessage = (m) => msgs.push(JSON.parse(String(m.data)));
    await new Promise((r) => (ws.onopen = r));
    const reply = async (id: number) => {
      await waitFor(() => msgs.some((m) => m.id === id));
      return msgs.find((m) => m.id === id)!;
    };
    ws.send(JSON.stringify({ id: 1, call: "hub.list" }));
    assert.equal((await reply(1)).status, 200, "the machine's routes need no workspace");
    ws.send(JSON.stringify({ id: 2, call: "meta.get" }));
    assert.equal((await reply(2)).status, 404, "a workspace route without `ws` at the daemon's address");
    ws.send(JSON.stringify({ id: 3, ws: "beta", call: "meta.get", input: { query: { probe: true } } }));
    assert.equal(((await reply(3)).data as { workspaceSlug: string }).workspaceSlug, "beta");
    ws.send(JSON.stringify({ id: 4, ws: "nope", call: "meta.get" }));
    assert.equal((await reply(4)).status, 404);

    ws.send(JSON.stringify({ ws: "alpha", watch: "k", name: "knowledge.list", interval: 60_000 }));
    await waitFor(() => msgs.some((m) => m.watch === "k"));
    const before = msgs.filter((m) => m.watch === "k").length;
    assert.equal((await post("/w/beta/api/knowledge", { name: "beta-only" })).status, 200);
    await quiet(400, "nothing is pushed across workspaces");
    assert.equal(msgs.filter((m) => m.watch === "k").length, before, "a change in beta pushed nothing to alpha's watcher");
    assert.equal((await post("/w/alpha/api/knowledge", { name: "alpha-two" })).status, 200);
    await waitFor(() => msgs.some((m) => m.watch === "k" && JSON.stringify(m.data).includes("alpha-two")));
    ws.close();

    // A socket opened for one workspace still reaches another by naming it.
    const own = new WebSocket(`${base().replace(/^http/, "ws")}/w/alpha/api/ws`);
    const got: Array<Record<string, unknown>> = [];
    own.onmessage = (m) => got.push(JSON.parse(String(m.data)));
    await new Promise((r) => (own.onopen = r));
    own.send(JSON.stringify({ id: 1, call: "meta.get", input: { query: { probe: true } } }));
    own.send(JSON.stringify({ id: 2, ws: "beta", call: "meta.get", input: { query: { probe: true } } }));
    await waitFor(() => got.some((m) => m.id === 1) && got.some((m) => m.id === 2));
    own.close();
    assert.equal((got.find((m) => m.id === 1)!.data as { workspaceSlug: string }).workspaceSlug, "alpha", "no `ws`: the socket's own");
    assert.equal((got.find((m) => m.id === 2)!.data as { workspaceSlug: string }).workspaceSlug, "beta", "`ws` names another");
  });

  it("registers each workspace for discovery; a workspace sees the others, not itself", async () => {
    const files = await readdir(path.join(a.home, ".kraftwerk", "instances"));
    const recs = await Promise.all(files.map(async (f) => JSON.parse(await readFile(path.join(a.home, ".kraftwerk", "instances", f), "utf8")) as Record<string, unknown>));
    assert.deepEqual(recs.filter((r) => r.hub).map((r) => r.slug).sort(), ["alpha", "beta"]);
    const { discoverInstances } = await import("../../src/core/instances.js");
    const fromBeta = await beta.ws.run(() => discoverInstances({ fresh: true }));
    assert.deepEqual(fromBeta.map((i) => [i.root, i.url, i.hub]), [[a.root, `http://alpha.localhost:${hub.port}`, true]]);
  });

  it("a record that does not answer is pruned only when its process is gone: a busy server is not a dead one", async () => {
    const { writeFile } = await import("node:fs/promises");
    const { discoverInstances } = await import("../../src/core/instances.js");
    const dir = path.join(a.home, ".kraftwerk", "instances");
    const dead = await freePort();
    // Nothing answers on that port. One record names a process that lives (this one), the other a pid nobody has.
    await writeFile(path.join(dir, "busy.json"), JSON.stringify({ pid: process.pid, port: dead, startedAt: "", root: "/tmp/busy" }));
    await writeFile(path.join(dir, "gone.json"), JSON.stringify({ pid: 2 ** 22 + 12345, port: dead, startedAt: "", root: "/tmp/gone" }));
    const seen = await beta.ws.run(() => discoverInstances({ fresh: true }));
    assert.deepEqual(seen.map((i) => i.root), [a.root], "neither is listed as running");
    const left = await readdir(dir);
    assert.ok(left.includes("busy.json"), "its process lives: the record stays for when it answers again");
    assert.ok(!left.includes("gone.json"), "its process is gone: pruned");
    const { unlink } = await import("node:fs/promises");
    await unlink(path.join(dir, "busy.json"));
  });

  it("also listens on a workspace's own port, when it has one and it is free", async () => {
    const gamma = await hub.open(g.root);
    assert.equal(gamma.aliasPort, aliasPort);
    const r = await fetch(`http://127.0.0.1:${aliasPort}/api/meta?probe=1`);
    assert.equal(((await r.json()) as { workspaceSlug: string }).workspaceSlug, "gamma", "no slug needed on its own port");
    assert.equal(await hub.close(g.root), true);
    await assert.rejects(fetch(`http://127.0.0.1:${aliasPort}/api/meta`), "the alias closes with the workspace");
  });

  it("the switcher: what this daemon serves, or would open, is `here`; starting and stopping act in place", async () => {
    // Gamma ran (the alias test) and is closed: a known workspace, stopped.
    type Entry = { root?: string; slug?: string; url: string; live: boolean; here?: boolean; current?: boolean };
    const sw = (await get("/w/alpha/api/meta")).body.switcher as Entry[];
    const at = (list: Entry[], root: string) => list.find((e) => e.root === root);
    assert.ok(!at(sw, a.root), "not itself");
    assert.deepEqual(at(sw, b.root) && [at(sw, b.root)!.slug, at(sw, b.root)!.here, at(sw, b.root)!.live, at(sw, b.root)!.url], ["beta", true, true, `http://beta.localhost:${hub.port}`]);
    assert.deepEqual(
      at(sw, g.root) && [at(sw, g.root)!.slug, at(sw, g.root)!.here, at(sw, g.root)!.live, at(sw, g.root)!.url],
      ["gamma", true, false, `http://gamma.localhost:${hub.port}`],
      "a stopped one would open here, at its slug — not on its old port",
    );
    const all = (await get("/w/alpha/api/workspaces")).body as unknown as Entry[];
    assert.deepEqual([at(all, a.root)?.current, at(all, a.root)?.here, at(all, a.root)?.slug], [true, true, "alpha"]);
    const search = (await get("/w/alpha/api/search/agents")).body.workspaces as Entry[];
    assert.deepEqual([at(search, b.root)?.slug, at(search, b.root)?.here], ["beta", true], "⌘K links the same way");

    const started = await post("/w/alpha/api/workspaces/start", { root: g.root });
    assert.equal(started.status, 200);
    assert.deepEqual(await started.json(), { ok: true, url: `http://gamma.localhost:${hub.port}`, slug: "gamma", here: true, live: true, pid: process.pid });
    assert.ok(hub.list().some((o) => o.slug === "gamma"), "opened in this daemon, no process spawned");
    const stopped = await post("/w/alpha/api/workspaces/stop", { root: g.root });
    assert.deepEqual([stopped.status, await stopped.json()], [200, { ok: true }]);
    assert.ok(!hub.list().some((o) => o.slug === "gamma"));
    const self = await post("/w/alpha/api/workspaces/stop", { root: a.root });
    assert.equal(self.status, 409, "a workspace does not close itself from its own page");
    assert.match(((await self.json()) as { error: string }).error, /this workspace/);
  });

  it("its own page: this machine sees every workspace with its folder and the ones not running; a paired device what is open, without folders; an unpaired one only the way to pair", async () => {
    const ask = (p: string, headers: http.OutgoingHttpHeaders) =>
      new Promise<{ status: number; body: string }>((resolve, reject) => {
        http
          .get({ host: "127.0.0.1", port: hub.port, path: p, headers: { host: `localhost:${hub.port}`, ...headers } }, (res) => {
            let body = "";
            res.on("data", (c) => (body += c));
            res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
          })
          .on("error", reject);
      });
    const json = async (p: string, headers: http.OutgoingHttpHeaders = {}) => {
      const r = await ask(p, headers);
      return { status: r.status, body: JSON.parse(r.body) as Record<string, unknown> };
    };
    type Listed = { workspaces: Array<{ slug: string; url: string; root?: string; rootLabel?: string }> };
    // This machine: the address by host (the page links <slug>.localhost), the folders, and the known ones that are not open.
    const mine = (await json("/api/hub")).body as unknown as Listed;
    assert.equal(mine.workspaces.find((w) => w.slug === "beta")?.url, `http://beta.localhost:${hub.port}`);
    assert.equal(mine.workspaces.find((w) => w.slug === "beta")?.root, b.root);
    const known = await json("/api/hub/known");
    assert.equal(known.status, 200);
    // A paired device on the network: what is open, no folders (the page links it by path: web/src/shared.tsx workspaceHref), nothing else.
    const { createPairCode, redeemPairCode } = await import("../../src/core/devices.js");
    const { token } = await redeemPairCode((await createPairCode()).code, "phone");
    const device = { "x-forwarded-host": "mac.example", authorization: `Bearer ${token}` };
    const remote = await ask("/api/hub", device);
    assert.equal(remote.status, 200);
    assert.deepEqual((JSON.parse(remote.body) as Listed).workspaces.map((w) => w.slug), ["alpha", "beta"]);
    assert.ok(!remote.body.includes(path.basename(path.dirname(b.root))) && !remote.body.includes('"root"'), "a device on the network is not told the folders");
    assert.equal((await json("/api/hub/known", device)).status, 403, "nor the workspaces that are not open, nor where they live");
    assert.equal((await ask("/", device)).body, SHELL, "its page is the web UI's, which asks the API");
    // Not paired yet: the page (the same shell: it shows the pairing screen at the first 401), and nothing about the workspaces.
    const stranger = { "x-forwarded-host": "mac.example" };
    const page = await ask("/", stranger);
    assert.equal(page.status, 200);
    assert.equal(page.body, SHELL);
    assert.doesNotMatch(page.body, /Beta|beta|Alpha|alpha/);
    for (const p of ["/api/hub", "/api/hub/known", "/api/hub/activity"]) {
      const r = await json(p, stranger);
      assert.deepEqual([r.status, r.body.pair], [401, true], p);
    }
  });

  it("says what is happening across its workspaces: the recent chats, each with its workspace and where it opens", async () => {
    const { createChat } = await import("../../src/core/chat/sessions.js");
    const made = await alpha.ws.run(() => createChat({ agent: "claude", scope: { kind: "kraftwerk" }, title: "Plan the offsite" }));
    const r = await get("/api/hub/activity");
    assert.equal(r.status, 200);
    const activity = r.body as { waiting: unknown[]; chats: Array<{ ws: string; title: string; path: string; state: string; owner: string }> };
    const chat = activity.chats.find((c) => c.title === "Plan the offsite");
    assert.deepEqual(chat && [chat.ws, chat.path, chat.state], ["alpha", `/agents/chats/${made.id}`, "idle"]);
    assert.ok(Array.isArray(activity.waiting));
    assert.ok((r.body as { workspaces: Record<string, { lastActive?: string }> }).workspaces.alpha.lastActive, "and when each workspace was last active");
    assert.deepEqual(Object.keys((r.body as { workspaces: object }).workspaces).sort(), hub.list().map((o) => o.slug).sort());
    // The page watches the same over the socket of its own address, where no workspace is: worked out again at its interval.
    const ws = new WebSocket(`ws://127.0.0.1:${hub.port}/api/ws`);
    const pushed = await new Promise<{ chats: Array<{ title: string }> }>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("no push")), 5000);
      ws.onmessage = (m) => {
        const msg = JSON.parse(String(m.data)) as { watch?: string; data?: { chats: Array<{ title: string }> } };
        if (msg.watch === "a" && msg.data) {
          clearTimeout(timer);
          resolve(msg.data);
        }
      };
      ws.onopen = () => ws.send(JSON.stringify({ watch: "a", name: "hub.activity", interval: 1000 }));
    });
    ws.close();
    assert.ok(pushed.chats.some((c) => c.title === "Plan the offsite"), "a machine route is watched without a workspace");
  });

  it("its own page lets go of a machine watch, and a failed call is not pushed as a result", async () => {
    const { createChat } = await import("../../src/core/chat/sessions.js");
    const { apiRouter } = await import("../../src/server/api/index.js");
    const ws = new WebSocket(`ws://127.0.0.1:${hub.port}/api/ws`);
    const msgs: Array<{ watch?: string; data?: unknown; error?: string }> = [];
    ws.onmessage = (m) => msgs.push(JSON.parse(String(m.data)));
    await new Promise<void>((resolve) => (ws.onopen = () => resolve()));
    const settle = () => new Promise((resolve) => setTimeout(resolve, 2500));
    try {
      ws.send(JSON.stringify({ watch: "a", name: "hub.activity", interval: 1000 }));
      await waitFor(() => msgs.some((m) => m.watch === "a" && m.data));
      // The page stops what it watched (a tab switch re-subscribes): no workspace to name, nothing refused, nothing pushed after.
      ws.send(JSON.stringify({ unwatch: "a" }));
      await alpha.ws.run(() => createChat({ agent: "claude", scope: { kind: "kraftwerk" }, title: "After the unwatch" }));
      await settle();
      assert.deepEqual(msgs.filter((m) => m.error), [], "an unwatch needs no workspace");
      assert.ok(!msgs.some((m) => m.watch === "a" && JSON.stringify(m.data).includes("After the unwatch")), "a stopped watch is pushed no more");
      // A call that fails keeps the page's last result: its error body is not data.
      const invoke = apiRouter.invoke.bind(apiRouter);
      apiRouter.invoke = (async (name: string, ...rest: unknown[]) =>
        name === "hub.activity" ? { status: 500, data: { error: "a chat file could not be read" } } : (invoke as (...a: unknown[]) => unknown)(name, ...rest)) as typeof apiRouter.invoke;
      try {
        ws.send(JSON.stringify({ watch: "b", name: "hub.activity", interval: 1000 }));
        await settle();
      } finally {
        apiRouter.invoke = invoke;
      }
      assert.deepEqual(msgs.filter((m) => m.watch === "b"), [], "a failed machine call pushes nothing");
    } finally {
      ws.close();
    }
  });

  it("a machine watch slower than its interval does not run twice at once", async () => {
    const { apiRouter } = await import("../../src/server/api/index.js");
    const invoke = apiRouter.invoke.bind(apiRouter);
    let running = 0;
    let most = 0;
    let calls = 0;
    // Each answer takes longer than the interval, as hub.activity can on a machine with many long chats.
    apiRouter.invoke = (async (name: string, ...rest: unknown[]) => {
      if (name !== "hub.activity") return (invoke as (...a: unknown[]) => unknown)(name, ...rest);
      calls++;
      most = Math.max(most, ++running);
      await quiet(1600, "a slow answer, longer than the interval");
      running--;
      return { status: 200, data: { calls } };
    }) as typeof apiRouter.invoke;
    const ws = new WebSocket(`ws://127.0.0.1:${hub.port}/api/ws`);
    await new Promise<void>((resolve) => (ws.onopen = () => resolve()));
    try {
      ws.send(JSON.stringify({ watch: "slow", name: "hub.activity", interval: 1000 }));
      await quiet(4500, "several intervals pass");
    } finally {
      ws.close();
      apiRouter.invoke = invoke;
    }
    assert.ok(calls >= 2, `it keeps working it out (${calls} calls)`);
    assert.equal(most, 1, "one run at a time");
  });

  it("a finished chat says what came of it: the first line of the agent's closing message", async () => {
    const { createChat } = await import("../../src/core/chat/sessions.js");
    const { appendEvent } = await import("../../src/core/chat/store.js");
    const { resultLine } = await import("../../src/server/hub-activity.js");
    const made = await alpha.ws.run(async () => {
      const chat = await createChat({ agent: "claude", scope: { kind: "kraftwerk" }, title: "Check the servers" });
      const ts = new Date().toISOString();
      const events = [
        { type: "user_message", text: "check them" },
        { type: "text", text: "Let me look." },
        { type: "tool_call", callId: "1", title: "ssh" },
        { type: "text", text: "\n## **3 servers** need " },
        { type: "text", text: "updates\n\n- web1\n- web2" },
      ] as const;
      for (const [i, e] of events.entries()) await appendEvent(chat.id, { ...e, seq: i + 1, ts });
      return chat;
    });
    const chats = ((await get("/api/hub/activity")).body as { chats: Array<{ id: string; result?: string }> }).chats;
    assert.equal(chats.find((c) => c.id === made.id)?.result, "3 servers need updates", "what was said before the last tool call is not the result");
    assert.equal(resultLine([{ type: "user_message", text: "and now?", seq: 1, ts: "" }]), undefined, "nothing while the last word is the person's");
    assert.equal(resultLine([{ type: "text", text: "x".repeat(400), seq: 1, ts: "" }])!.length, 160);
  });

  it("what failed can be dealt with from the page: it names the notification, and the workspace's own API at this address puts it away", async () => {
    const { pushNotification } = await import("../../src/core/notifications.js");
    const n = await alpha.ws.run(() => pushNotification({ kind: "run_failed", title: "nightly run failed", body: "step 2: exit 1", href: "/runs/x", diagnose: { kind: "run", runId: "x" } }));
    const waiting = async () => ((await get("/api/hub/activity")).body as { waiting: Array<Record<string, unknown>> }).waiting.filter((w) => w.ws === "alpha" && w.kind === "failed");
    const [item] = await waiting();
    assert.deepEqual([item.id, item.notificationId, item.diagnose, item.path], [n.id, n.id, true, "/runs/x"]);
    // As the page does it: the path form, from the page's own origin.
    const r = await fetch(`${base()}/w/alpha/api/notifications/read`, { method: "POST", headers: { "content-type": "application/json", origin: base() }, body: JSON.stringify({ ids: [n.id] }) });
    assert.equal(r.status, 200);
    assert.deepEqual(await waiting(), []);
  });

  it("the doctor: the daemon says what it runs and how each workspace is; a record missing from the registry is found and written again", async () => {
    const { unlink } = await import("node:fs/promises");
    type Doctor = {
      daemon: { pid: number; port: number; daemon: boolean; version: string; codeRoot: string; source: boolean; node: string; filePid?: number };
      workspaces: Array<{ slug: string; state: string; served?: string; url?: string; registered?: boolean; answerMs?: number; chats?: number; root: string }>;
      checks: Array<{ level: string; label: string; fix?: string }>;
      log: string[];
    };
    const look = async () => (await get("/api/hub/doctor")).body as unknown as Doctor;
    const d = await look();
    assert.deepEqual([d.daemon.pid, d.daemon.port, d.daemon.daemon, d.daemon.source, d.daemon.node], [process.pid, hub.port, true, true, process.versions.node]);
    assert.ok(existsSync(path.join(d.daemon.codeRoot, "package.json")), "where its code is");
    const alphaWs = d.workspaces.find((w) => w.slug === "alpha")!;
    assert.deepEqual([alphaWs.state, alphaWs.served, alphaWs.url, alphaWs.registered, alphaWs.root], ["running", "daemon", `http://alpha.localhost:${hub.port}`, true, a.root]);
    assert.ok(typeof alphaWs.answerMs === "number" && (alphaWs.chats ?? 0) >= 1, "how fast it answers, and its chats");
    assert.ok(d.workspaces.some((w) => w.root === g.root && w.state === "stopped"), "a known workspace that is not open is listed as stopped");
    assert.ok(!d.checks.some((c) => c.fix === "registry"));
    // A record disappears (a probe that timed out pruned it, before 0.109): everything outside the daemon takes the workspace for stopped.
    const dir = path.join(a.home, ".kraftwerk", "instances");
    const mine = (await readdir(dir)).find((f) => JSON.parse(readFileSync(path.join(dir, f), "utf8")).slug === "alpha")!;
    await unlink(path.join(dir, mine));
    const broken = await look();
    assert.equal(broken.workspaces.find((w) => w.slug === "alpha")!.registered, false);
    const check = broken.checks.find((c) => c.fix === "registry")!;
    assert.deepEqual([check.level, broken.checks[0].level], ["fail", "fail"], "a problem, and problems lead the list");
    const fixed = await post("/api/hub/doctor/repair", {});
    assert.deepEqual(await fixed.json(), { written: 1 });
    assert.ok((await readdir(dir)).includes(mine));
    assert.equal((await look()).workspaces.find((w) => w.slug === "alpha")!.registered, true);
    // The page: the web UI's (web/src/doctor.tsx), on this machine only.
    const page = await fetch(base() + "/doctor");
    assert.deepEqual([page.status, await page.text()], [200, SHELL]);
    const remote = await fetch(base() + "/doctor", { headers: { "x-forwarded-host": "mac.example" }, redirect: "manual" });
    assert.equal(remote.status, 302, "not for a device on the network");
    assert.equal((await fetch(base() + "/api/hub/doctor", { headers: { "x-forwarded-host": "mac.example" } })).status, 401, "nor its data");
  });

  it("the address of a workspace that is not running is the web UI, which says so and starts it — on this machine; data and other devices get no names", async () => {
    // Gamma is known and closed.
    const ask = (host: string, p: string, headers: Record<string, string> = {}) =>
      new Promise<{ status: number; body: string }>((resolve, reject) => {
        http
          .get({ host: "127.0.0.1", port: hub.port, path: p, headers: { host: `${host}:${hub.port}`, accept: "text/html", ...headers } }, (res) => {
            let body = "";
            res.on("data", (c) => (body += c));
            res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
          })
          .on("error", reject);
      });
    // The page is the web UI's shell, a 404 (nothing is served there), its own files loading from that address too.
    const page = await ask("gamma.localhost", "/#/chats");
    assert.deepEqual([page.status, page.body], [404, SHELL]);
    assert.equal((await ask("gamma.localhost", "/assets/index.js")).status, 200, "the page's own files load at the address");
    assert.deepEqual([(await ask("localhost", "/w/gamma/")).status, (await ask("localhost", "/w/gamma/")).body], [404, SHELL], "the path form too");
    // What it says comes from this machine's route: the name and the folder of the workspace with that slug.
    const known = JSON.parse((await ask("gamma.localhost", "/api/hub/known", { accept: "application/json" })).body) as { workspaces: Array<{ slug?: string; name: string; root: string; live: boolean }> };
    assert.deepEqual(known.workspaces.filter((w) => w.slug === "gamma").map((w) => [w.name, w.root, w.live]), [["Gamma", g.root, false]]);
    // Data stays data; a slug nobody knows, and a device on the network, are told nothing.
    assert.deepEqual(JSON.parse((await ask("gamma.localhost", "/api/meta", { accept: "application/json" })).body), { error: 'no workspace "gamma" here' });
    assert.deepEqual([(await ask("nobody.localhost", "/")).status, (await ask("nobody.localhost", "/")).body], [404, SHELL]);
    const far = await ask("localhost", "/w/gamma/", { "x-forwarded-host": "mac.example" });
    assert.equal(far.body, SHELL);
    assert.doesNotMatch(far.body, /Gamma|start it/);
    assert.equal((await ask("localhost", "/w/gamma/api/hub/known", { "x-forwarded-host": "mac.example", accept: "application/json" })).status, 401, "nor its route");
    // The button: the machine's own route answers under the workspace's name, and the address works from then on.
    const started = await new Promise<number>((resolve, reject) => {
      const req = http.request({ host: "127.0.0.1", port: hub.port, path: "/api/hub/open", method: "POST", headers: { host: `gamma.localhost:${hub.port}`, "content-type": "application/json", origin: `http://gamma.localhost:${hub.port}` } }, (res) => {
        res.resume();
        res.on("end", () => resolve(res.statusCode ?? 0));
      });
      req.on("error", reject);
      req.end(JSON.stringify({ root: g.root }));
    });
    assert.equal(started, 200);
    assert.equal((await ask("gamma.localhost", "/api/meta?probe=1", { accept: "application/json" })).status, 200);
    assert.equal(await hub.close(g.root), true);
  });

  it("the doctor says of each workspace whether the cloud lists it and where its git remote is", async () => {
    const { execFileSync } = await import("node:child_process");
    const git = (root: string, ...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "ignore" });
    // Alpha: a repository of its own with a remote at another provider. Beta: left out of the cloud by its kraftwerk.yml.
    git(a.root, "init", "-q");
    git(a.root, "remote", "add", "origin", "https://someone:secret@git.example.com/team/alpha.git");
    const yml = path.join(b.root, "kraftwerk.yml");
    const before = readFileSync(yml, "utf8");
    writeFileSync(yml, `${before}\ncloud:\n  enabled: false\n`);
    try {
      const ws = ((await get("/api/hub/doctor")).body as { workspaces: { slug: string; cloud?: string; git?: { hosting: string; remote?: string; sync: boolean } }[] }).workspaces;
      const alpha = ws.find((w) => w.slug === "alpha")!, beta = ws.find((w) => w.slug === "beta")!;
      // Listed while the daemon is connected to the (stub) cloud; else it would be.
      assert.ok(alpha.cloud === "connected" || alpha.cloud === "ready", String(alpha.cloud));
      assert.deepEqual(alpha.git, { hosting: "custom", remote: "git.example.com/team/alpha.git", sync: true });
      assert.equal(beta.cloud, "off");
    } finally {
      writeFileSync(yml, before);
      git(a.root, "remote", "remove", "origin");
    }
  });

  it("the log is followed: the last lines first, then only what was written since, whole lines", async () => {
    const file = path.join(a.home, ".kraftwerk", "logs", "daemon.log");
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, "one\ntwo\n");
    const first = (await get("/api/hub/log")).body as { text: string; next: number };
    assert.deepEqual([first.text, first.next], ["one\ntwo\n", 8]);
    assert.deepEqual((await get(`/api/hub/log?from=${first.next}`)).body, { text: "", next: 8 });
    // A line still being written waits for its end.
    appendFileSync(file, "three\nfo");
    const more = (await get(`/api/hub/log?from=${first.next}`)).body as { text: string; next: number };
    assert.deepEqual([more.text, more.next], ["three\n", 14]);
    appendFileSync(file, "ur\n");
    assert.deepEqual((await get(`/api/hub/log?from=${more.next}`)).body, { text: "four\n", next: 19 });
    // Cut or replaced: shorter than where the page was — from the start again.
    writeFileSync(file, "new\n");
    assert.deepEqual((await get("/api/hub/log?from=19")).body, { text: "new\n", next: 4 });
  });

  it("a new workspace: the folder is created and scaffolded, and runs here; one that already is a workspace is started as it is; an address in use is refused", async () => {
    const parent = path.join(a.home, "made");
    const folder = path.join(parent, "team-marketing");
    const r = await post("/api/hub/create", { name: "Team Marketing", folder });
    const made = (await r.json()) as { slug: string; name: string; url: string; root: string; created: boolean };
    assert.deepEqual([r.status, made.slug, made.name, made.url, made.created], [200, "team-marketing", "Team Marketing", `http://team-marketing.localhost:${hub.port}`, true]);
    assert.ok(existsSync(path.join(folder, "kraftwerk.yml")) && existsSync(path.join(folder, "kraftwerk-data", "agents", "max", "agent.yml")), "what `kraftwerk init` writes");
    assert.equal(((await get("/w/team-marketing/api/meta?probe=1")).body as { workspaceName: string }).workspaceName, "Team Marketing");
    // Again, and after a stop: the folder is a workspace now — started, nothing written.
    assert.equal(await hub.close(made.root), true);
    const again = (await (await post("/api/hub/create", { folder })).json()) as { created: boolean; slug: string };
    assert.deepEqual([again.created, again.slug], [false, "team-marketing"]);
    // Another folder of the same name would want the same address.
    const clashing = await post("/api/hub/create", { name: "Other", folder: path.join(parent, "elsewhere", "team-marketing") });
    assert.equal(clashing.status, 409);
    assert.match(((await clashing.json()) as { error: string }).error, /already has the address team-marketing/);
    assert.ok(!existsSync(path.join(parent, "elsewhere")), "and nothing was created for it");
    assert.equal((await post("/api/hub/create", { folder: "relative/path" })).status, 400);
    assert.equal(await hub.close(made.root), true);
    // The page offers it on this machine, in a folder next to the workspace started last.
    assert.equal(((await get("/api/hub/known")).body as { folder: string }).folder, "~/made");
  });

  it("kraftwerk.localhost is its own page, like the bare address — until a workspace with that slug is open", async () => {
    const at = (host: string, p: string) =>
      new Promise<{ status: number; body: string }>((resolve, reject) => {
        http
          .get({ host: "127.0.0.1", port: hub.port, path: p, headers: { host: `${host}:${hub.port}` } }, (res) => {
            let body = "";
            res.on("data", (c) => (body += c));
            res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
          })
          .on("error", reject);
      });
    // The web UI's shell; no workspace answers there (meta is a 404), so it shows the machine's page (web/src/machine.tsx).
    const own = await at("kraftwerk.localhost", "/");
    assert.deepEqual([own.status, own.body], [200, SHELL]);
    assert.equal((await at("kraftwerk.localhost", "/api/meta")).status, 404);
    const listed = JSON.parse((await at("kraftwerk.localhost", "/api/hub")).body) as { workspaces: Array<{ slug: string; url: string }> };
    assert.equal(listed.workspaces.find((w) => w.slug === "alpha")?.url, `http://alpha.localhost:${hub.port}`, "this machine's browser: the workspaces by host, as at localhost");
    assert.equal(listed.workspaces.length, hub.list().length, "its API answers there too");
    assert.equal((await at("kraftwerk.localhost", "/w/kraftwerk/api/meta")).status, 404, "the path form names a workspace, and none has that slug");
    // A workspace of that slug takes the name while it is open; the list stays at localhost.
    const k = await makeProject("name: Named Kraftwerk\nslug: kraftwerk\ngit:\n  interval: 0\n");
    try {
      await hub.open(k.root);
      const meta = await at("kraftwerk.localhost", "/api/meta?probe=1");
      assert.equal(meta.status, 200, "the page there is the workspace's UI");
      assert.match((await at("localhost", "/api/hub")).body, /Named Kraftwerk/);
      await hub.close(k.root);
      assert.equal((await at("kraftwerk.localhost", "/api/meta?probe=1")).status, 404, "closed again: the name is the daemon's");
    } finally {
      await k.cleanup();
    }
  });

  it("answers on ::1 too, where this platform resolves localhost and <slug>.localhost first", async (t) => {
    const v6 = Object.values(os.networkInterfaces()).flat().some((i) => i?.internal && i.address === "::1");
    if (!v6) return t.skip("no IPv6 loopback here");
    const r = await fetch(`http://[::1]:${hub.port}/w/beta/api/meta?probe=1`);
    assert.equal(((await r.json()) as { workspaceSlug: string }).workspaceSlug, "beta");
  });

  it("a browser leaving an app's event stream does not take the daemon down", async () => {
    // The connection's close arrives outside any request: no workspace is current there (0.106.0 crashed).
    const crashed: unknown[] = [];
    const onCrash = (e: unknown) => crashed.push(e);
    process.on("uncaughtException", onCrash);
    try {
      mkdirSync(path.join(a.root, "kraftwerk-data", "vibeables", "hello"), { recursive: true });
      writeFileSync(path.join(a.root, "kraftwerk-data", "vibeables", "hello", "index.html"), "<h1>hi</h1>\n");
      const ac = new AbortController();
      const res = await fetch(`http://127.0.0.1:${hub.port}/w/alpha/api/vibeables/hello/events`, { signal: ac.signal });
      assert.equal(res.status, 200);
      await res.body!.getReader().read();
      ac.abort();
      await quiet(300, "no late crash after the abort");
      assert.deepEqual(crashed.map(String), []);
      assert.equal((await fetch(`http://127.0.0.1:${hub.port}/w/alpha/api/meta`)).status, 200);
    } finally {
      process.off("uncaughtException", onCrash);
    }
  });

  it("refuses a second workspace with a slug it already serves", async () => {
    await assert.rejects(hub.open(clash.root), /slug "alpha" is already served/);
    assert.equal(hub.list().length, 2);
  });

  it("stopping a workspace closes it in the daemon — the others and the process keep running — and starting reopens it", async () => {
    const { writeDaemonFile } = await import("../../src/core/daemon.js");
    await writeDaemonFile(hub.port, hub.list().map((o) => o.root));
    const { routineSchedulerTimer } = await import("../../src/core/routines.js");
    const { startWorkspace, stopWorkspace, listWorkspaceRecords } = await import("../../src/core/instances.js");
    // The timer itself: once the workspace closes its state is gone, so only the old handle can tell whether it was stopped.
    const timer = alpha.ws.run(routineSchedulerTimer) as (NodeJS.Timeout & { _destroyed?: boolean }) | null;
    assert.ok(timer && !timer._destroyed);

    const stopped = await beta.ws.run(() => stopWorkspace({ root: a.root }));
    assert.deepEqual(stopped, { ok: true });
    assert.equal((await get("/w/alpha/api/meta")).status, 404);
    assert.equal((await get("/w/beta/api/meta?probe=1")).status, 200);
    assert.equal(timer._destroyed, true, "alpha's routine timer was cleared: its routines no longer fire");
    const rec = (await listWorkspaceRecords()).find((r) => r.root === a.root);
    assert.ok(rec?.lastStopped && rec.lastStopped >= rec.lastStarted, "stamped as stopped");
    const files = await readdir(path.join(a.home, ".kraftwerk", "instances"));
    assert.ok(!(await Promise.all(files.map((f) => readFile(path.join(a.home, ".kraftwerk", "instances", f), "utf8")))).some((t) => t.includes('"slug":"alpha"')), "alpha's instance file is gone");

    const started = await beta.ws.run(() => startWorkspace(a.root));
    assert.equal(started.ok, true, JSON.stringify(started));
    assert.equal(started.url, `http://alpha.localhost:${hub.port}`);
    alpha = hub.list().find((o) => o.slug === "alpha")!;
    assert.equal((await get("/w/alpha/api/meta?probe=1")).body.workspaceSlug, "alpha");
    assert.match(JSON.stringify((await get("/w/alpha/api/knowledge")).body), /only-alpha/, "its data is where it was");
  });

  it("opening and closing are this machine's; closing what is not open is a 404", async () => {
    const { startHub } = await import("../../src/server/server.js");
    const locked = await startHub({ port: 0, staticDir: a.root, daemon: false, trustLoopback: false });
    try {
      const r = await fetch(`http://127.0.0.1:${locked.port}/api/hub/open`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ root: b.root }) });
      assert.equal(r.status, 401);
    } finally {
      await locked.stop();
    }
    assert.equal((await post("/api/hub/close", { root: "/no/such/root" })).status, 404);
    assert.equal((await post("/api/hub/open", {})).status, 400);
  });

  it("closing a workspace disconnects its sockets; its state cannot come back; nothing reaches it any more", async () => {
    const gamma = await hub.open(g.root);
    const gammaWs = gamma.ws;
    const own = new WebSocket(`${base().replace(/^http/, "ws")}/w/gamma/api/ws`);
    const closed = new Promise<number>((r) => (own.onclose = (e) => r(e.code)));
    await new Promise((r) => (own.onopen = r));
    const root = new WebSocket(`${base().replace(/^http/, "ws")}/api/ws`);
    const msgs: Array<Record<string, unknown>> = [];
    root.onmessage = (m) => msgs.push(JSON.parse(String(m.data)));
    await new Promise((r) => (root.onopen = r));

    assert.equal(await hub.close(g.root), true);
    const code = await Promise.race([closed, new Promise<string>((r) => setTimeout(() => r("still open"), 3000))]);
    assert.equal(code, 4404, "the socket opened for it closes with it");
    root.send(JSON.stringify({ id: 9, ws: "gamma", call: "meta.get" }));
    await waitFor(() => msgs.some((m) => m.id === 9));
    root.close();
    assert.equal(msgs.find((m) => m.id === 9)?.status, 404);

    // A late callback of the closed workspace (a fetch in flight, a heartbeat) cannot recreate its state.
    const { routineSchedulerTimer } = await import("../../src/core/routines.js");
    const { workspaceOpen } = await import("../../src/core/workspace.js");
    assert.equal(gammaWs.run(workspaceOpen), false);
    assert.throws(() => gammaWs.run(routineSchedulerTimer), /workspace closed/);
  });

  it("two opens of one folder at the same time make one workspace; a missing folder is refused", async () => {
    const [x, y] = await Promise.all([hub.open(g.root), hub.open(g.root)]);
    assert.equal(x, y);
    assert.deepEqual(hub.list().map((o) => o.slug).filter((s) => s === "gamma"), ["gamma"]);
    assert.equal(await hub.close(g.root), true);
    await assert.rejects(hub.open(path.join(g.root, "no-such-folder")), /no such folder/);
  });

  it("finds the daemon only where a daemon answers — not a standalone server on its old port", async () => {
    const { startHub } = await import("../../src/server/server.js");
    const { findDaemon, writeDaemonFile } = await import("../../src/core/daemon.js");
    const standalone = await startHub({ port: 0, staticDir: a.root });
    try {
      await writeDaemonFile(standalone.port, []);
      assert.equal(await findDaemon(), null);
      await writeDaemonFile(hub.port, hub.list().map((o) => o.root));
      assert.equal((await findDaemon())?.port, hub.port);
    } finally {
      await standalone.stop();
    }
  });

  it("a workspace stays open, its jobs running, when noting it for the next start fails", async () => {
    const { startHub } = await import("../../src/server/server.js");
    const { routineSchedulerRunning } = await import("../../src/core/routines.js");
    const failing = await startHub({ port: 0, staticDir: a.root, daemon: true, onChange: () => { throw new Error("disk full"); } });
    const errors: string[] = [];
    const prev = console.error;
    console.error = (m: string) => errors.push(String(m));
    try {
      const o = await failing.open(g.root);
      assert.equal(o.ws.run(routineSchedulerRunning), true);
      assert.deepEqual(failing.list().map((x) => x.slug), ["gamma"]);
      assert.match(errors.join("\n"), /could not note the open workspaces: disk full/);
    } finally {
      console.error = prev;
      await failing.stop();
    }
  });

  it("stopping the hub closes every workspace and its registry entries", async () => {
    const { listWorkspaceRecords } = await import("../../src/core/instances.js");
    // A tab still connected must not hold the stop open.
    const tab = new WebSocket(`${base().replace(/^http/, "ws")}/w/beta/api/ws`);
    await new Promise((r) => (tab.onopen = r));
    const stopped = await Promise.race([hub.stop().then(() => "stopped"), new Promise<string>((r) => setTimeout(() => r("still waiting"), 5000))]);
    assert.equal(stopped, "stopped");
    await assert.rejects(fetch(base() + "/api/hub"));
    const files = await readdir(path.join(a.home, ".kraftwerk", "instances")).catch(() => [] as string[]);
    const left = files.filter((f) => f.startsWith(`${process.pid}-`));
    const what = await Promise.all(left.map((f) => readFile(path.join(a.home, ".kraftwerk", "instances", f), "utf8").catch(() => "(gone)")));
    assert.deepEqual(left, [], `left behind: ${what.join(" | ")} (alpha ${a.root}, beta ${b.root}, gamma ${g.root})`);
    for (const root of [a.root, b.root]) {
      const rec = (await listWorkspaceRecords()).find((r) => r.root === root);
      assert.ok(rec?.lastStopped && rec.lastStopped >= rec.lastStarted, `${root} stamped as stopped`);
    }
    hub = undefined as unknown as Hub;
  });
});
