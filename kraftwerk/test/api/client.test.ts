import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { makeProject, startServer, type Fixture, type RunningServer } from "../helpers/project.js";
import { ApiRequestError, createClient, createLive, PROTOCOL, type Client, type ServerHello } from "../../src/client/index.js";
import { clientRoutesSource } from "../../scripts/gen-client-routes.js";
import { quiet } from "../helpers/until.js";

async function waitFor(ok: () => boolean, ms = 5000): Promise<void> {
  const until = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > until) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 20));
  }
}

/**
 * The kraftwerk client (src/client) against the real server: routes by
 * name with path parameters, query and JSON or raw bodies; `call` throws
 * the server's error, `request` hands back status and body; `url` builds
 * links; `createLive` keeps watched results current over the socket, or
 * by polling without one. Its route table is generated and must match the
 * server's.
 */
describe("client", () => {
  let fx: Fixture;
  let srv: RunningServer;
  let api: Client;

  before(async () => {
    fx = await makeProject();
    srv = await startServer(fx);
    api = createClient({ baseUrl: srv.url });
  });
  after(async () => {
    await srv.close();
    await fx.cleanup();
  });

  it("src/client/routes.ts is generated from the current routes (npm run gen:client)", async () => {
    assert.equal(await readFile(new URL("../../src/client/routes.ts", import.meta.url), "utf8"), clientRoutesSource());
  });

  it("calls a route by name and returns its result", async () => {
    const meta = await api.call("meta.get", { query: { probe: true } });
    assert.equal(meta.workspaceRoot, fx.root);
    // Served on its own, not by a daemon: there is no page of all workspaces to name (test/cli/daemon.test.ts has the other case).
    assert.equal(meta.hub, undefined);
    const created = await api.call("knowledge.create", { body: { name: "client-made" } });
    assert.ok(created);
    assert.match(JSON.stringify(await api.call("knowledge.list")), /client-made/);
  });

  it("fills and encodes path parameters", async () => {
    await assert.rejects(api.call("knowledge.get", { bundle: "no such/bundle" }), (err: ApiRequestError) => err.status === 404 || err.status === 400);
    assert.equal(api.url("chats.attachment", { id: "c 1", name: "a&b.png" }), `${srv.url}/api/chats/c%201/attachments/a%26b.png`);
    assert.equal(api.url("files.raw", { query: { scope: "workspace", path: "a b.txt", download: true, skip: undefined } }), `${srv.url}/api/files/raw?scope=workspace&path=a+b.txt&download=1`);
    assert.throws(() => api.url("projects.get", { slug: "" }), /missing path parameter slug/);
  });

  it("call throws the server's error; request returns it", async () => {
    await assert.rejects(api.call("chats.get", { id: "nope" }), (err: ApiRequestError) => err instanceof ApiRequestError && err.status === 404 && err.message === "not found");
    const r = await api.request("chats.get", { id: "nope" });
    assert.deepEqual([r.ok, r.status, r.data], [false, 404, { error: "not found" }]);
  });

  it("live: a watch gets the current result, then the change, over the socket", async () => {
    const live = createLive({ client: api });
    try {
      const seen: string[] = [];
      const stop = live.watch("knowledge.list", undefined, { interval: 60_000 }, (d) => seen.push(JSON.stringify(d)));
      await waitFor(() => seen.length > 0 && live.connected);
      await api.call("knowledge.create", { body: { name: "live-made" } });
      await waitFor(() => seen.some((x) => x.includes("live-made")));
      stop();
    } finally {
      live.close();
    }
  });

  /** A page has many hooks that ask for the same list: the server is asked once, and every one of them is served. */
  it("live: watches of the same route and input are one watch on the server; each listener gets its own copy", async () => {
    const sent: Array<{ watch?: string; unwatch?: string; name?: string }> = [];
    class Counting extends WebSocket {
      override send(data: string): void {
        sent.push(JSON.parse(data));
        super.send(data);
      }
    }
    /** The watches the server holds for this connection, by what was sent to it. */
    const open = (name: string) => {
      const keys = new Map<string, string>();
      for (const m of sent) {
        if (m.watch) keys.set(m.watch, m.name ?? "");
        if (m.unwatch) keys.delete(m.unwatch);
      }
      return [...keys.values()].filter((n) => n === name).length;
    };
    const live = createLive({ client: api, WebSocket: Counting as never });
    type List = { bundles: Array<{ name: string }> };
    const names = (seen: List[], at = -1) => (seen.at(at)?.bundles ?? []).map((b) => b.name);
    try {
      // Connected first, so what is counted is what a page that is up sends.
      const stopFirst = live.watch("meta.get", {}, { interval: 60_000 }, () => {});
      await waitFor(() => live.connected);
      const a: List[] = [];
      const b: List[] = [];
      const stopA = live.watch("knowledge.list", undefined, { interval: 60_000 }, (d) => a.push(d as unknown as List));
      // The same input written another way, in the same go (a page being built).
      const stopB = live.watch("knowledge.list", {}, { interval: 60_000 }, (d) => b.push(d as unknown as List));
      await waitFor(() => a.length > 0 && b.length > 0);
      assert.equal(sent.filter((m) => m.watch && m.name === "knowledge.list").length, 1, "one question for both");
      await api.call("knowledge.create", { body: { name: "shared-made" } });
      await waitFor(() => names(a).includes("shared-made") && names(b).includes("shared-made"));
      assert.equal(open("knowledge.list"), 1, "one watch for both");
      // What one listener does to its result is not seen by the other.
      assert.notEqual(a.at(-1), b.at(-1));
      a.at(-1)!.bundles.length = 0;
      assert.ok(names(b).includes("shared-made"));

      // A listener that joins later: its first result is the server's answer to its joining, not the one kept
      // from before — here the folder was written behind the server's back a moment ago.
      const [heardA, heardB] = [a.length, b.length];
      await fx.write("knowledge/behind-the-back/index.md", "# written on disk\n");
      const c: List[] = [];
      const stopC = live.watch("knowledge.list", undefined, { interval: 60_000 }, (d) => c.push(d as unknown as List));
      await waitFor(() => c.length > 0);
      assert.ok(names(c, 0).includes("behind-the-back"), `the first result a joiner hears is current: ${names(c, 0)}`);
      await waitFor(() => names(a).includes("behind-the-back") && names(b).includes("behind-the-back"));
      assert.deepEqual([a.length, b.length], [heardA + 1, heardB + 1], "the others heard the change once");
      await waitFor(() => open("knowledge.list") === 1, 2000);

      // A joiner when nothing changed: it gets the result, the others are not told what they already have.
      const d: List[] = [];
      const stopD = live.watch("knowledge.list", undefined, { interval: 60_000 }, (x) => d.push(x as unknown as List));
      await waitFor(() => d.length > 0);
      await quiet(300, "the others are not told again");
      assert.deepEqual([a.length, b.length, c.length], [heardA + 1, heardB + 1, 1]);
      stopD();

      // One leaves: the others go on, and the server's watch stays.
      stopA();
      const seenByA = a.length;
      await api.call("knowledge.create", { body: { name: "after-one-left" } });
      await waitFor(() => names(b).includes("after-one-left") && names(c).includes("after-one-left"));
      assert.equal(a.length, seenByA, "who left hears nothing more");
      assert.equal(open("knowledge.list"), 1);
      // The last one leaves: now the server's watch ends.
      stopB();
      stopC();
      await waitFor(() => open("knowledge.list") === 0, 2000);
      // A different input is a different watch.
      const stopE = live.watch("meta.get", { query: { probe: true } }, { interval: 60_000 }, () => {});
      await waitFor(() => open("meta.get") === 2, 2000);
      stopE();
      stopFirst();
    } finally {
      live.close();
    }
  });

  it("live: a poll that finds nothing new is answered 304 and carries no result; a listener that joins is served all the same", async () => {
    const answers: Array<{ status: number; bytes: number; asked?: string }> = [];
    const counting = createClient({
      baseUrl: srv.url,
      fetch: async (...args) => {
        const res = await fetch(...args);
        const sent = new Headers((args[1] as RequestInit | undefined)?.headers).get("if-none-match") ?? undefined;
        if (String(args[0]).includes("/api/knowledge")) answers.push({ status: res.status, bytes: (await res.clone().arrayBuffer()).byteLength, asked: sent });
        return res;
      },
    });
    const none = createLive({ client: counting, WebSocket: class { constructor() { throw new Error("no socket here"); } } as never });
    try {
      const a: string[] = [];
      const stopA = none.watch("knowledge.list", undefined, { interval: 40 }, (d) => a.push(JSON.stringify(d)));
      await waitFor(() => answers.length >= 5);
      assert.equal(a.length, 1);
      assert.equal(answers[0].status, 200);
      assert.equal(answers[0].asked, undefined, "the first poll has nothing to name");
      // Two polls go out at the start (the watch's own, and the one after the socket failed): both before any answer.
      const firstTagged = answers.findIndex((r) => r.asked !== undefined);
      assert.ok(firstTagged === 1 || firstTagged === 2, `tagged from poll ${firstTagged}`);
      for (const r of answers.slice(firstTagged)) assert.deepEqual([r.status, r.bytes, typeof r.asked], [304, 0, "string"], "every later one names what it has and gets nothing back");
      const untagged = firstTagged;
      // Joining asks again; the 304 says the kept result is the current one, and the joiner gets it.
      const b: string[] = [];
      const stopB = none.watch("knowledge.list", undefined, { interval: 40 }, (d) => b.push(JSON.stringify(d)));
      await waitFor(() => b.length === 1);
      assert.equal(b[0], a[0]);
      assert.equal(a.length, 1, "no news for the one who had it");
      // A change is a result again, with a new tag that the next poll names.
      const before = answers.length;
      await api.call("knowledge.create", { body: { name: "poll-tagged" } });
      await waitFor(() => a.length === 2 && b.length === 2);
      assert.match(a[1], /poll-tagged/);
      await waitFor(() => answers.length >= before + 3);
      assert.equal(answers.at(-1)?.status, 304);
      assert.equal(answers.filter((r) => r.status === 200).length, untagged + 1, "results in all: the untagged first ones and the changed one");
      stopA();
      stopB();
    } finally {
      none.close();
    }
  });

  it("live: the server says hello on every connection — the protocol this client was generated for, and its version", async () => {
    const hellos: ServerHello[] = [];
    const sockets: WebSocket[] = [];
    class Kept extends WebSocket {
      constructor(url: string) {
        super(url);
        sockets.push(this);
      }
    }
    const live = createLive({ client: api, WebSocket: Kept as never, onHello: (h) => hellos.push(h) });
    try {
      const stop = live.watch("meta.get", {}, { interval: 60_000 }, () => {});
      await waitFor(() => hellos.length === 1);
      const { version } = await api.call("meta.get");
      assert.deepEqual(hellos[0], { protocol: PROTOCOL, version });
      assert.equal((await api.call("protocol.get")).version, PROTOCOL, "the generated client is this server's");
      // The connection is lost (a restart): the next one says hello again, which is how a page learns the server changed.
      sockets[0].close();
      await waitFor(() => hellos.length === 2, 5000);
      assert.deepEqual(hellos[1], hellos[0]);
      stop();
    } finally {
      live.close();
    }
  });

  it("live: without a socket a watch polls over HTTP", async () => {
    // A runtime whose socket cannot connect at all.
    let asked = 0;
    const counting = createClient({ baseUrl: srv.url, fetch: (...args) => (asked++, fetch(...args)) });
    const none = createLive({ client: counting, WebSocket: class { constructor() { throw new Error("no socket here"); } } as never });
    try {
      let n = 0;
      const stop = none.watch("meta.get", { query: { probe: true } }, { interval: 50 }, () => n++);
      await waitFor(() => asked >= 3 && n >= 1);
      assert.equal(n, 1, "asked again and again; a result that did not change is not handed over again");
      assert.equal(none.connected, false);
      stop();
      // Polling slowly, a change this client makes still shows at once.
      const seen: string[] = [];
      const stopList = none.watch("knowledge.list", undefined, { interval: 60_000 }, (d) => seen.push(JSON.stringify(d)));
      await waitFor(() => seen.length > 0);
      await counting.call("knowledge.create", { body: { name: "polled-made" } });
      await waitFor(() => seen.some((x) => x.includes("polled-made")), 2000);
      stopList();
    } finally {
      none.close();
    }
  });

  it("sends a Blob as the raw body (uploads)", async () => {
    const up = await api.call("files.upload", { query: { scope: "workspace", path: "" }, body: new Blob(["hello"]), headers: { "x-file-name": "hello.txt" } });
    assert.ok(up);
    const res = await fetch(api.url("files.raw", { query: { scope: "workspace", path: "hello.txt" } }));
    assert.equal(await res.text(), "hello");
  });
});
