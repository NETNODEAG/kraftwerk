import { existsSync } from "node:fs";
import { readFile, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { makeProject, startServer, type Fixture, type RunningServer } from "../helpers/project.js";
import { taskContext } from "../../src/core/boards.js";
import { thingsOnDisk } from "../../src/core/things.js";
import { Workspace } from "../../src/core/workspace.js";
import { exampleJson, whiteboardsContext, type WhiteboardDetail, type WhiteboardsView } from "../../src/core/whiteboards/index.js";
import { scopeContext } from "../../src/core/chat/context.js";
import type { ChatMeta } from "../../src/core/chat/types.js";
import type { AgentSearch } from "../../src/core/search.js";

/**
 * Whiteboards over the API: the flag, a board per project and workspace as
 * a folder with a whiteboard.json, the editor's save (elements and whole
 * source) with its refusal of a stale one, the picture, and what else knows
 * a board: references, the palette, an agent's context, the trash.
 */
describe("whiteboards api", () => {
  let fx: Fixture;
  let srv: RunningServer;
  let origin: string;
  const headers = () => ({ "content-type": "application/json", origin });
  const send = (method: string, p: string, body?: unknown) => fetch(srv.url + p, { method, headers: headers(), body: body === undefined ? undefined : JSON.stringify(body) });
  const post = (p: string, body?: unknown) => send("POST", p, body);
  const put = (p: string, body: unknown) => send("PUT", p, body);
  const del = (p: string) => send("DELETE", p);
  const get = async <T>(p: string): Promise<T> => (await fetch(srv.url + p)).json() as Promise<T>;
  const boardDir = (name: string, project?: string) => path.join(fx.root, project ? `kraftwerk-data/projects/${project}/whiteboards/${name}` : `kraftwerk-data/whiteboards/${name}`);
  const inWorkspace = <T>(fn: () => Promise<T>): Promise<T> => new Workspace({ outputDir: path.join(fx.root, "kraftwerk-data"), root: fx.root }).run(fn);

  before(async () => {
    fx = await makeProject("name: fixture\ngit:\n  interval: 0\nprojects:\nboards:\n");
    srv = await startServer(fx);
    origin = new URL(srv.url).origin;
    assert.equal((await post("/api/projects", { title: "Netnode", slug: "netnode" })).status, 201);
  });
  after(async () => {
    await srv.close();
    await fx.cleanup();
  });

  it("is off without a whiteboards block: listing says so, creating is refused, meta carries the flag", async () => {
    const v = await get<WhiteboardsView>("/api/whiteboards");
    assert.equal(v.enabled, false);
    assert.match(v.error ?? "", /whiteboards are off/);
    assert.equal((await post("/api/whiteboards", { title: "Plan" })).status, 409);
    assert.equal((await fetch(`${srv.url}/api/whiteboards/plan/svg`)).status, 409);
    assert.equal((await get<{ whiteboards: boolean }>("/api/meta")).whiteboards, false);
    assert.equal(await inWorkspace(() => whiteboardsContext(undefined)), "", "an agent hears nothing of a feature that is off");
  });

  it("settings turn it on and create the root; a board is a folder with an empty whiteboard.json", async () => {
    assert.equal((await put("/api/settings", { whiteboards: { enabled: true } })).status, 200);
    assert.match(await readFile(path.join(fx.root, "kraftwerk.yml"), "utf8"), /^whiteboards: \{\}$/m);
    assert.ok(existsSync(path.join(fx.root, "kraftwerk-data/whiteboards")));
    assert.equal((await get<{ whiteboards: boolean }>("/api/meta")).whiteboards, true);

    const r = await post("/api/whiteboards", { title: "Launch plan", project: "netnode" });
    assert.equal(r.status, 201);
    const d = (await r.json()) as WhiteboardDetail;
    assert.equal(d.name, "launch-plan");
    assert.equal(d.project, "netnode");
    assert.equal(d.elements, 0);
    assert.equal(d.holds, "empty");
    assert.deepEqual(d.warnings, []);
    assert.equal(await readFile(path.join(boardDir("launch-plan", "netnode"), "whiteboard.json"), "utf8"), '{\n  "title": "Launch plan",\n  "elements": []\n}\n');

    // From a source: checked, and written in the board's own layout.
    const ws = await post("/api/whiteboards", { title: "Retro", source: JSON.stringify({ elements: [{ id: "a", type: "note", x: 0, y: 0, text: "went well" }] }) });
    assert.equal(ws.status, 201);
    assert.equal(((await ws.json()) as WhiteboardDetail).title, "Retro");
    assert.match(await readFile(path.join(boardDir("retro"), "whiteboard.json"), "utf8"), /^ {4}\{"id":"a","type":"note","x":0,"y":0,"w":180,"h":120,"text":"went well"\}$/m);

    assert.equal((await post("/api/whiteboards", { title: "Retro" })).status, 409, "the name is taken");
    assert.equal((await post("/api/whiteboards", { title: "Bad", source: "{" })).status, 400);
    assert.equal((await post("/api/whiteboards", { title: "Lost", project: "nope" })).status, 404);
    assert.ok(!existsSync(boardDir("bad")));
  });

  it("lists per project, per workspace and all at once; get knows a missing board", async () => {
    assert.deepEqual((await get<WhiteboardsView>("/api/whiteboards?project=netnode")).whiteboards.map((p) => p.name), ["launch-plan"]);
    assert.deepEqual((await get<WhiteboardsView>("/api/whiteboards")).whiteboards.map((p) => [p.name, p.holds]), [["retro", "1 note"]]);
    assert.deepEqual(
      (await get<WhiteboardsView>("/api/whiteboards?all=1")).whiteboards.map((p) => [p.project, p.name]),
      [
        [undefined, "retro"],
        ["netnode", "launch-plan"],
      ],
    );
    assert.equal((await fetch(`${srv.url}/api/whiteboards/nope?project=netnode`)).status, 404);
    assert.equal((await fetch(`${srv.url}/api/whiteboards/launch-plan`)).status, 404, "a project's board is not the workspace's");
  });

  it("save replaces the elements from the editor; what cannot be a board is refused and nothing is written", async () => {
    const at = "/api/whiteboards/launch-plan?project=netnode";
    let r = await put(at, {
      title: "Launch plan 2027",
      elements: [
        { id: "now", type: "frame", x: 0, y: 0, w: 420, h: 300, text: "Now" },
        { id: "a", type: "note", x: 24.04, y: 48, text: "Pricing page" },
        { id: "b", type: "rect", x: 520, y: 60, text: "Review", color: "blue" },
        { id: "a-b", type: "arrow", from: "a", to: "b" },
      ],
    });
    const text = await r.text();
    assert.equal(r.status, 200, text);
    const d = JSON.parse(text) as WhiteboardDetail;
    assert.equal(d.title, "Launch plan 2027");
    assert.equal(d.holds, "1 note, 1 shape, 1 frame, 1 connector");
    assert.deepEqual(d.doc.elements[1], { id: "a", type: "note", x: 24, y: 48, w: 180, h: 120, text: "Pricing page" });
    const file = path.join(boardDir("launch-plan", "netnode"), "whiteboard.json");
    const written = await readFile(file, "utf8");
    assert.equal(written, d.source);
    assert.match(written, /^ {2}"title": "Launch plan 2027",$/m);

    r = await put(at, { elements: [{ id: "x", type: "cloud", x: 0, y: 0 }] });
    assert.equal(r.status, 400);
    assert.match(((await r.json()) as { error: string }).error, /unknown type "cloud"/);
    r = await put(at, { elements: [{ id: "x", type: "note", x: 0, y: 0 }, { id: "x", type: "note", x: 9, y: 9 }] });
    assert.match(((await r.json()) as { error: string }).error, /id "x" is used twice/);
    assert.equal(await readFile(file, "utf8"), written, "a refused save leaves the file as it was");
    assert.equal((await put("/api/whiteboards/nope", { title: "x" })).status, 404);
  });

  it("a save over a board that changed since it was read is refused with the file's time; the whole source saves too", async () => {
    const at = "/api/whiteboards/retro";
    const file = path.join(boardDir("retro"), "whiteboard.json");
    const before = await get<WhiteboardDetail>(at);
    // An agent writes the file meanwhile (a second later, by the clock of the file).
    await writeFile(file, JSON.stringify({ title: "Retro", elements: [{ id: "a", type: "note", x: 0, y: 0, text: "went well" }, { id: "agent", type: "note", x: 220, y: 0, text: "from the agent" }] }));
    // Whole seconds: a file's time in ms is a float, and some ms values read back one lower.
    const later = new Date((Math.floor(Date.parse(before.updatedAt!) / 1000) + 2) * 1000);
    await utimes(file, later, later);

    let r = await put(at, { base: before.updatedAt, elements: [{ id: "a", type: "note", x: 0, y: 0, text: "mine" }] });
    assert.equal(r.status, 409);
    const refused = (await r.json()) as { error: string; updatedAt: string };
    assert.match(refused.error, /changed since you loaded it/);
    assert.equal(refused.updatedAt, later.toISOString());
    assert.match(await readFile(file, "utf8"), /from the agent/, "their change is still there");

    // Read again, save on top of it: accepted.
    const fresh = await get<WhiteboardDetail>(at);
    assert.equal(fresh.elements, 2);
    r = await put(at, { base: fresh.updatedAt, elements: [...fresh.doc.elements, { id: "c", type: "text", x: 0, y: 200, text: "Next: ship it" }] });
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as WhiteboardDetail).holds, "2 notes, 1 text");

    // The source as a whole: kept as written when it reads, refused when it does not.
    const mine = '{"title": "Retro", "elements": [\n  {"id": "only", "type": "ellipse", "x": 0, "y": 0, "text": "one thing"}\n]}';
    r = await put(at, { source: mine });
    assert.equal(r.status, 200);
    assert.equal(await readFile(file, "utf8"), `${mine}\n`);
    assert.equal((await put(at, { source: '{"title": 3}' })).status, 400);
  });

  it("a file that cannot be read shows as broken with its source; the list and the picture say so", async () => {
    await fx.write("kraftwerk-data/whiteboards/broken/whiteboard.json", '{"title": "Broken", "elements": [{"type": "note"}]}');
    const d = await get<WhiteboardDetail>("/api/whiteboards/broken");
    assert.match(d.error ?? "", /element 1 \("[a-z0-9]{6}", note\): x must be a number/);
    assert.equal(d.source, '{"title": "Broken", "elements": [{"type": "note"}]}');
    assert.deepEqual(d.doc.elements, []);
    assert.ok((await get<WhiteboardsView>("/api/whiteboards")).whiteboards.find((w) => w.name === "broken")?.error);
    assert.equal((await fetch(`${srv.url}/api/whiteboards/broken/svg`)).status, 400);
    // The editor's save puts a readable board in its place.
    assert.equal((await put("/api/whiteboards/broken", { elements: [] })).status, 200);
    assert.equal((await get<WhiteboardDetail>("/api/whiteboards/broken")).error, undefined);
  });

  it("the picture is an SVG that runs nothing; the export is a download, never a picture's address", async () => {
    let r = await fetch(`${srv.url}/api/whiteboards/launch-plan/svg?project=netnode`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("content-type"), "image/svg+xml");
    assert.equal(r.headers.get("content-security-policy"), "sandbox");
    assert.equal(r.headers.get("x-content-type-options"), "nosniff");
    const svg = await r.text();
    // Everything on the board and 40 px around it: the frame's name stands above the frame.
    assert.match(svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="-40 -63 780 403" width="780" height="403" /);
    assert.ok(svg.includes(">Pricing page</tspan>") && svg.includes(">Review</tspan>") && svg.includes(">Now</tspan>"));
    assert.match(await (await fetch(`${srv.url}/api/whiteboards/launch-plan/svg?project=netnode&width=200`)).text(), / width="200" /);
    assert.equal((await fetch(`${srv.url}/api/whiteboards/nope/svg`)).status, 404);

    r = await fetch(`${srv.url}/api/whiteboards/launch-plan/export?format=svg&project=netnode`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("content-disposition"), "attachment; filename*=UTF-8''launch-plan.svg");
    assert.equal(await r.text(), svg);
    r = await fetch(`${srv.url}/api/whiteboards/launch-plan/export?format=png&project=netnode`, { headers: { "sec-fetch-dest": "image" } });
    assert.equal(r.status, 403, "an <img> does not start a browser");
  });

  it("a reference, the palette, a task's context and the things on disk know a board", async () => {
    let r = await post("/api/refs/resolve", { tokens: ["whiteboard:launch-plan", "whiteboard:retro", "whiteboard:nope"] });
    const refs = ((await r.json()) as { refs: { token: string; found: boolean; label?: string; href: string }[] }).refs;
    assert.deepEqual(refs.map((x) => [x.token, x.found]), [["whiteboard:launch-plan", true], ["whiteboard:retro", true], ["whiteboard:nope", false]]);
    assert.deepEqual(refs.slice(0, 2).map((x) => x.href), ["/projects/netnode/whiteboards/launch-plan", "/whiteboards/retro"]);
    assert.equal(refs[0].label, "Launch plan 2027 · project netnode");

    const hits = (await get<AgentSearch>("/api/search/agents")).workspaces[0].whiteboards;
    assert.deepEqual(hits.find((h) => h.name === "launch-plan"), { name: "launch-plan", title: "Launch plan 2027", project: "netnode", holds: "1 note, 1 shape, 1 frame, 1 connector", href: "/projects/netnode/whiteboards/launch-plan" });

    assert.ok((await post("/api/boards/default", { project: "netnode" })).ok);
    r = await post("/api/boards/tasks/tasks?project=netnode", { title: "Sort the board", refs: ["whiteboard:launch-plan"] });
    const task = (await r.json()) as { ref: string };
    assert.equal(r.status, 201, JSON.stringify(task));
    const context = await inWorkspace(() => taskContext(task.ref));
    assert.match(context, /### Linked\n- whiteboard:launch-plan — "Launch plan 2027" in project netnode, 1 note, 1 shape, 1 frame, 1 connector, folder .*launch-plan \(`npx kraftwerk whiteboards show launch-plan --project netnode`\)/);

    const block = await inWorkspace(() => whiteboardsContext("netnode"));
    assert.match(block, /^## Whiteboards\n/);
    assert.match(block, /- launch-plan: "Launch plan 2027" \(1 note, 1 shape, 1 frame, 1 connector\)/);
    assert.match(block, /npx kraftwerk whiteboards render <name> --png --project netnode/);
    assert.match(await inWorkspace(() => whiteboardsContext(undefined)), /^## Whiteboards \(workspace\)\n[\s\S]*- retro: "Retro"/);
    // The block carries a whole board to copy, and the one-go way to make one: nobody learns the format from other boards or the source.
    assert.ok(block.includes(exampleJson()));
    assert.ok(block.includes('npx kraftwerk whiteboards create "<title>" --from $KRAFTWERK_TEMP/board.json --project netnode'));
    // The workspace's own chat (Ralv) is told too: it is the chat beside a workspace board, and where a board is asked for.
    const ralv = await inWorkspace(() => scopeContext({ id: "chat-2026-01-01-0000-00-wbrd", agent: "claude", title: "t", cwd: fx.root, scope: { kind: "kraftwerk" }, createdAt: "", updatedAt: "" } as ChatMeta));
    assert.match(ralv, /## Whiteboards \(workspace\)\n[\s\S]*- retro: "Retro"/);
    assert.ok(ralv.includes("npx kraftwerk whiteboards guide"));

    const things = (await inWorkspace(() => thingsOnDisk())).filter((t) => t.key.startsWith("whiteboards:")).map((t) => t.key).sort();
    assert.deepEqual(things, ["whiteboards::broken", "whiteboards::retro", "whiteboards:netnode:launch-plan"]);
  });

  it("DELETE moves the board's folder to the trash; settings turn the feature off", async () => {
    assert.equal((await del("/api/whiteboards/launch-plan?project=netnode")).status, 200);
    assert.ok(!existsSync(boardDir("launch-plan", "netnode")));
    assert.ok(existsSync(path.join(fx.root, "kraftwerk-data/trash/whiteboards/netnode/launch-plan/whiteboard.json")));
    assert.equal((await fetch(`${srv.url}/api/whiteboards/launch-plan?project=netnode`)).status, 404);
    assert.equal((await del("/api/whiteboards/launch-plan?project=netnode")).status, 404);
    assert.equal((await put("/api/settings", { whiteboards: { enabled: false } })).status, 200);
    assert.doesNotMatch(await readFile(path.join(fx.root, "kraftwerk.yml"), "utf8"), /^whiteboards:/m);
    assert.equal((await get<WhiteboardsView>("/api/whiteboards")).enabled, false);
  });
});
