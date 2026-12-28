import { after, afterEach, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { makeProject, startServer, type Fixture, type RunningServer } from "../helpers/project.js";
import { createPairCode, redeemPairCode } from "../../src/core/devices.js";
import { mayUseTerminals, terminalsHere } from "../../src/server/terminal-access.js";
import { quiet } from "../helpers/until.js";

/**
 * Terminals (/api/terminals, `terminal.<id>` on the socket): a real shell in the workspace's folder, followed and
 * typed into; and who gets none: another site's page, a rebound name, a proxied request, a paired device, a network
 * that counts as local.
 */
type Event = { seq?: number; data?: string; replay?: true; lead?: true; ended?: number };

describe("terminals", () => {
  let fx: Fixture;
  let srv: RunningServer;
  let token = "";
  const shell = process.env.SHELL;
  before(async () => {
    process.env.SHELL = "/bin/sh";
    fx = await makeProject("name: fixture\ngit:\n  interval: 0\nterminal:\n");
    srv = await startServer(fx);
    token = (await redeemPairCode((await createPairCode()).code, "a phone")).token;
  });
  // Also after a failure: an open socket would keep the server, and so the whole run, from ending.
  const sockets = new Set<WebSocket>();
  afterEach(async () => {
    for (const ws of sockets) ws.close();
    sockets.clear();
    for (const id of await ids()) await call("DELETE", `/api/terminals/${id}`);
  });
  after(async () => {
    process.env.SHELL = shell;
    await srv.close();
    await fx.cleanup();
  });

  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const r = await fetch(srv.url + path, { method, headers: { "content-type": "application/json", ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: r.status, data: (await r.json()) as Record<string, unknown> };
  };
  const openOne = async (): Promise<string> => {
    const r = await call("POST", "/api/terminals", { cols: 80, rows: 24 });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return r.data.id as string;
  };
  const type = (id: string, data: string) => call("POST", `/api/terminals/${id}/input`, { data });
  const ids = async () => ((await call("GET", "/api/terminals")).data.terminals as Array<{ id: string }>).map((t) => t.id);

  /** Follow a terminal on the socket; `until` waits for its output to match. */
  async function follow(id: string, headers?: Record<string, string>, view = "one") {
    const ws = new WebSocket(`${srv.url.replace("http", "ws")}/api/ws`, headers ? ({ headers } as unknown as string[]) : undefined);
    sockets.add(ws);
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve();
      ws.onerror = () => reject(new Error("socket refused"));
    });
    const events: Event[] = [];
    let error = "";
    ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data)) as { event?: string; data?: Event; sub?: string; error?: string };
      if (msg.event) events.push(msg.data!);
      if (msg.sub && msg.error) error = msg.error;
    };
    ws.send(JSON.stringify({ sub: "t", topic: `terminal.${id}@${view}` }));
    const text = () => events.map((e) => e.data ?? "").join("");
    const wait = async (ok: () => boolean, what: string) => {
      const deadline = Date.now() + 8000;
      while (!ok()) {
        if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}; got ${JSON.stringify(text())}`);
        await new Promise((r) => setTimeout(r, 20));
      }
    };
    return { events, text, error: () => error, wait, until: (re: RegExp) => wait(() => re.test(text()), String(re)), close: () => ws.close() };
  }

  it("is a real shell in the workspace's folder: typed into, resized, found again with its output, gone on exit", async () => {
    const id = await openOne();
    assert.deepEqual(await ids(), [id]);
    const f = await follow(id);
    await type(id, 'echo "at=$(pwd -P) tty=$(test -t 0 && echo yes)"\r');
    await f.until(new RegExp(`at=${realpathSync(fx.root)} tty=yes`));
    assert.equal((await call("POST", `/api/terminals/${id}/size`, { cols: 101, rows: 31 })).status, 200);
    await type(id, 'echo "size=$(stty size)"\r');
    await f.until(/size=31 101/);
    f.close();
    // Nobody looks; it runs on. Who comes back gets what was printed, marked as old.
    const again = await follow(id);
    await again.until(/size=31 101/);
    assert.equal(again.events[0].replay, true);
    await type(id, "exit\r");
    await again.wait(() => again.events.some((e) => e.ended === 0), "the end");
    assert.deepEqual(await ids(), []);
    assert.equal((await type(id, "x")).status, 404);
    again.close();
  });

  it("a page that watches the list hears at once of a shell that ended by itself", async () => {
    const id = await openOne();
    const ws = new WebSocket(`${srv.url.replace("http", "ws")}/api/ws`);
    sockets.add(ws);
    await new Promise<void>((resolve) => (ws.onopen = () => resolve()));
    const lists: number[] = [];
    ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data)) as { watch?: string; data?: { terminals: unknown[] } };
      if (msg.watch) lists.push(msg.data!.terminals.length);
    };
    const until = async (n: number) => {
      const deadline = Date.now() + 3000;
      while (lists.at(-1) !== n) {
        if (Date.now() > deadline) throw new Error(`the list never had ${n}: ${lists}`);
        await new Promise((r) => setTimeout(r, 20));
      }
    };
    ws.send(JSON.stringify({ watch: "l", name: "terminal.list", interval: 60_000 }));
    await until(1);
    await type(id, "exit\r");
    await until(0);
    ws.close();
  });

  it("all of a long output arrives, in order", async () => {
    const id = await openOne();
    const f = await follow(id);
    // An empty line first: typed before the shell was ready, the prompt comes after the echo, in front of the output.
    await type(id, "echo; i=0; while [ $i -lt 20000 ]; do echo n$i; i=$((i+1)); done; echo fin''ished\r");
    await f.until(/finished/);
    const seen = [...f.text().matchAll(/^n(\d+)\r?$/gm)].map((m) => Number(m[1]));
    assert.deepEqual(seen, Array.from({ length: 20000 }, (_, i) => i));
    f.close();
    await call("DELETE", `/api/terminals/${id}`);
  });

  it("closing ends the shell and what runs in it", async () => {
    const id = await openOne();
    const f = await follow(id);
    await type(id, 'echo "pid=$$"; sleep 1000\r');
    await f.until(/pid=\d+/);
    const pid = Number(/pid=(\d+)/.exec(f.text())![1]);
    assert.equal((await call("DELETE", `/api/terminals/${id}`)).status, 200);
    assert.deepEqual(await ids(), []);
    await f.wait(() => {
      try {
        process.kill(pid, 0);
        return false;
      } catch {
        return true;
      }
    }, "the shell's end");
    f.close();
  });

  it("refuses another site's page: no terminal, no keys, no output", async () => {
    const id = await openOne();
    const evil = { origin: "http://evil.example" };
    assert.equal((await call("POST", "/api/terminals", { cols: 80, rows: 24 }, evil)).status, 403);
    assert.equal((await call("POST", `/api/terminals/${id}/input`, { data: "x" }, evil)).status, 403);
    // An app's preview and an agent's HTML page: sandboxed, their Origin is "null".
    assert.equal((await call("POST", "/api/terminals", { cols: 80, rows: 24 }, { origin: "null" })).status, 403);
    // Another program's page on this machine.
    assert.equal((await call("POST", "/api/terminals", { cols: 80, rows: 24 }, { origin: "http://localhost:3000" })).status, 403);
    assert.equal((await call("GET", "/api/terminals", undefined, { "sec-fetch-site": "cross-site" })).status, 403);
    await assert.rejects(follow(id, evil), /refused/);
    await assert.rejects(follow(id, { origin: "null" }), /refused/);
    assert.deepEqual(await ids(), [id]);
    await call("DELETE", `/api/terminals/${id}`);
  });

  it("refuses a rebound name, a proxied request and a paired device", async () => {
    const id = await openOne();
    const u = new URL(srv.url);
    const rebound = await new Promise<number>((resolve, reject) => {
      const req = http.request({ host: u.hostname, port: u.port, path: "/api/terminals", method: "POST", headers: { host: `evil.example:${u.port}`, origin: `http://evil.example:${u.port}` } }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.on("error", reject);
      req.end("{}");
    });
    assert.equal(rebound, 421);
    const proxied = { "x-forwarded-for": "10.0.0.9" };
    assert.equal((await call("POST", "/api/terminals", { cols: 80, rows: 24 }, proxied)).status, 401);
    const phone = { ...proxied, authorization: `Bearer ${token}` };
    assert.equal((await call("GET", "/api/meta", undefined, phone)).status, 200, "the phone is paired");
    assert.equal((await call("GET", "/api/meta", undefined, phone)).data.terminal, false, "and is told there is no terminal for it");
    assert.equal((await call("POST", "/api/terminals", { cols: 80, rows: 24 }, phone)).status, 403);
    assert.equal((await call("GET", "/api/terminals", undefined, phone)).status, 403);
    assert.equal((await call("POST", `/api/terminals/${id}/input`, { data: "x" }, phone)).status, 403);
    const f = await follow(id, phone);
    await f.wait(() => !!f.error(), "a refusal on the socket");
    assert.deepEqual(f.events, []);
    f.close();
    await call("DELETE", `/api/terminals/${id}`);
  });

  it("there are none where the network counts as this machine", async () => {
    assert.equal(terminalsHere({ KRAFTWERK_UI_TRUST_NETWORK: "1" }), false);
    assert.equal(mayUseTerminals({ kind: "local" }), true);
    assert.equal(mayUseTerminals({ kind: "local", outside: true }), false);
    process.env.KRAFTWERK_UI_TRUST_NETWORK = "1";
    try {
      assert.equal((await call("POST", "/api/terminals", { cols: 80, rows: 24 })).status, 403);
      assert.equal((await call("GET", "/api/meta")).data.terminal, false);
    } finally {
      delete process.env.KRAFTWERK_UI_TRUST_NETWORK;
    }
    process.env.KRAFTWERK_PUBLIC_ORIGIN = "https://x.example";
    try {
      assert.equal(terminalsHere(), false);
    } finally {
      delete process.env.KRAFTWERK_PUBLIC_ORIGIN;
    }
  });

  it("output is new to one follower and old to the others; a question asked while nobody was there is new to who comes soon", async () => {
    const id = await openOne();
    // Nobody follows yet: a page still loading.
    await type(id, "printf 'early\\033[6n'\r");
    await quiet(300, "the shell prints while nobody follows");
    const a = await follow(id);
    await a.until(/early\x1b\[6n/);
    assert.ok(a.events.every((e) => !e.replay), "answered by the first who comes");
    const b = await follow(id, undefined, "two");
    await b.until(/early/);
    assert.ok(b.events.every((e) => e.data === undefined || e.replay), "and not again");
    await type(id, "echo la''ter\r");
    await Promise.all([a.until(/later/), b.until(/later/)]);
    assert.ok(a.events.every((e) => !e.replay));
    assert.ok(b.events.every((e) => e.data === undefined || e.replay));

    // The size is the leading view's; the other takes the lead with the focus, and gets it when the first leaves.
    const size = (view: string, cols: number, focus?: boolean) => call("POST", `/api/terminals/${id}/size`, { cols, rows: 30, view, ...(focus ? { focus } : {}) });
    const cols = async (n: number, label: string) => {
      await type(id, `echo "${label}=$(stty size | cut -d' ' -f2)"\r`);
      await a.until(new RegExp(`${label}=${n}\\b`));
    };
    await size("one", 90);
    await size("two", 70);
    await cols(90, "first");
    await size("two", 70, true);
    await cols(70, "second");
    b.close();
    await a.wait(() => a.events.some((e) => e.lead === true), "the lead");
    await size("one", 95);
    await cols(95, "third");
    a.close();
    await call("DELETE", `/api/terminals/${id}`);
  });

  it("an input sent twice under its number is typed once", async () => {
    const id = await openOne();
    const f = await follow(id);
    const put = (n: number, data: string) => call("POST", `/api/terminals/${id}/input`, { data, view: "one", n });
    await put(1, "echo tw");
    await put(1, "echo tw");
    await put(2, "ice-$((1+1))\r");
    await f.until(/twice-2/);
    f.close();
    await call("DELETE", `/api/terminals/${id}`);
  });

  it("says what it is and its colours to a program that asks, nobody looking", async () => {
    const id = await openOne();
    // Raw, so that the answers are read and not echoed; written out as text.
    await type(id, `s=$(stty -g); stty raw -echo min 0 time 10; printf '\\033[c'; a=$(dd bs=64 count=1 2>/dev/null); printf '\\033]11;?\\007'; b=$(dd bs=64 count=1 2>/dev/null); stty $s; printf '%s' "$a$b" | od -An -c | tr -d ' \\n'; echo; echo do''ne\r`);
    const f = await follow(id);
    await f.until(/done/);
    assert.match(f.text(), /033\[\?62;22c033\]11;rgb:0f0f\/1111\/1313033\\/);
    f.close();
    await call("DELETE", `/api/terminals/${id}`);
  });

  it("a shell that does not start stays, with its exit code, until it is closed", async () => {
    process.env.SHELL = "/no/such/shell";
    let id = "";
    try {
      id = await openOne();
    } finally {
      process.env.SHELL = "/bin/sh";
    }
    const f = await follow(id);
    await f.wait(() => f.events.some((e) => e.ended !== undefined), "the end");
    f.close();
    const [t] = (await call("GET", "/api/terminals")).data.terminals as Array<{ ended?: number }>;
    assert.ok(t.ended, "a code that is not 0");
    // Who comes later is told as well.
    const late = await follow(id);
    await late.wait(() => late.events.some((e) => e.ended === t.ended), "the end, again");
    late.close();
    assert.equal((await call("DELETE", `/api/terminals/${id}`)).status, 200);
    assert.deepEqual(await ids(), []);
  });

  it("what is typed is not an agent's work, whoever started the server", async () => {
    const before = { ...process.env };
    Object.assign(process.env, { KRAFTWERK_AGENT: "kai", KRAFTWERK_ACTOR: "kai/claude", KRAFTWERK_CHAT: "chat-1" });
    const id = await openOne();
    for (const k of ["KRAFTWERK_AGENT", "KRAFTWERK_ACTOR", "KRAFTWERK_CHAT"]) before[k] === undefined ? delete process.env[k] : (process.env[k] = before[k]);
    const f = await follow(id);
    await type(id, 'echo "as=[$KRAFTWERK_AGENT$KRAFTWERK_ACTOR$KRAFTWERK_CHAT]"\r');
    await f.until(/as=\[\]/);
    f.close();
    await call("DELETE", `/api/terminals/${id}`);
  });

  it("switched off in kraftwerk.yml by hand or by a pull, the open ones end; a file that does not parse ends none", async () => {
    const id = await openOne();
    const on = await readFile(path.join(fx.root, "kraftwerk.yml"), "utf8");
    await fx.write("kraftwerk.yml", `${on}\nbroken: [`);
    await quiet(3500, "a file that does not parse ends no terminal");
    await fx.write("kraftwerk.yml", on);
    assert.deepEqual(await ids(), [id]);
    await fx.write("kraftwerk.yml", "name: fixture\ngit:\n  interval: 0\n");
    const deadline = Date.now() + 6000;
    while ((await ids()).length && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(await ids(), []);
    await fx.write("kraftwerk.yml", on);
  });

  it("is switched on and off in the settings: off, none opens and the open ones end", async () => {
    const save = (enabled: boolean) => call("PUT", "/api/settings", { terminal: { enabled } });
    const id = await openOne();
    const off = await save(false);
    assert.equal(off.status, 200, JSON.stringify(off.data));
    assert.equal((off.data.config as Record<string, unknown>).terminal, undefined, "off is no block");
    assert.equal((await type(id, "x")).status, 404);
    assert.deepEqual(await ids(), []);
    assert.equal((await call("GET", "/api/meta")).data.terminal, false);
    const refused = await call("POST", "/api/terminals", { cols: 80, rows: 24 });
    assert.equal(refused.status, 409);
    assert.match(String(refused.data.error), /are off/);
    const on = await save(true);
    assert.deepEqual((on.data.config as Record<string, unknown>).terminal, { enabled: true });
    assert.equal((await call("GET", "/api/meta")).data.terminal, true);
    await call("DELETE", `/api/terminals/${await openOne()}`);
    assert.equal((await call("PUT", "/api/settings", { terminal: { enabled: "yes" } })).status, 400);
  });

  it("keeps at most ten, and refuses a size that is none", async () => {
    assert.equal((await call("POST", "/api/terminals", { cols: 0, rows: 24 })).status, 400);
    const made: string[] = [];
    for (let i = 0; i < 10; i++) made.push(await openOne());
    assert.equal((await call("POST", "/api/terminals", { cols: 80, rows: 24 })).status, 409);
    for (const id of made) await call("DELETE", `/api/terminals/${id}`);
    assert.deepEqual(await ids(), []);
  });
});
