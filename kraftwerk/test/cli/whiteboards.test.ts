import { existsSync } from "node:fs";
import { readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { cli, json } from "../helpers/cli.js";
import { makeProject, type Fixture } from "../helpers/project.js";
import type { WhiteboardDetail, WhiteboardsView } from "../../src/core/whiteboards/index.js";

/**
 * `kraftwerk whiteboards` through the real bin: the flag, a board from a
 * JSON file, show with every element, add, check's exit code, render into
 * exports/, and removal to the trash.
 */
describe("kraftwerk whiteboards", () => {
  let fx: Fixture;
  const run = (args: string[]) => cli(fx.root, fx.home, args);
  const boardDir = () => path.join(fx.root, "kraftwerk-data/projects/netnode/whiteboards/plan");
  const file = () => path.join(boardDir(), "whiteboard.json");

  before(async () => {
    fx = await makeProject("name: fixture\ngit:\n  interval: 0\nprojects:\n");
    const r = await run(["projects", "create", "Netnode", "--slug", "netnode"]);
    assert.equal(r.code, 0, r.all);
  });
  after(() => fx.cleanup());

  it("is off without a whiteboards block", async () => {
    const r = await run(["whiteboards"]);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /whiteboards are off/);
    await fx.write("kraftwerk.yml", "name: fixture\ngit:\n  interval: 0\nprojects:\nwhiteboards:\n");
    const empty = await run(["whiteboards", "--all"]);
    assert.equal(empty.code, 0, empty.all);
    assert.match(empty.stdout, /No whiteboards anywhere yet/);
  });

  it("create --from writes the folder; the list and show print what is on the board", async () => {
    const src = path.join(fx.root, "plan.json");
    await writeFile(src, JSON.stringify({ elements: [{ id: "a", type: "note", x: 24, y: 48, text: "Pricing\npage", color: "yellow" }, { id: "b", type: "rect", x: 520, y: 60, text: "Review" }, { id: "a-b", type: "arrow", from: "a", to: "b" }, { type: "text", x: 0, y: -60, text: "Q1", colour: "red" }] }));
    let r = await run(["whiteboards", "create", "Plan", "--project", "netnode", "--from", src, "--json"]);
    assert.equal(r.code, 0, r.all);
    const d = json<WhiteboardDetail>(r);
    assert.equal(d.name, "plan");
    assert.equal(d.title, "Plan");
    assert.equal(d.elements, 4);
    assert.ok(existsSync(file()));
    // What create put right is written, so the file reads clean from then on.
    assert.deepEqual(d.warnings, []);

    r = await run(["whiteboards", "--project", "netnode", "--json"]);
    assert.deepEqual(json<WhiteboardsView>(r).whiteboards.map((p) => [p.name, p.title, p.holds]), [["plan", "Plan", "1 note, 1 shape, 1 text, 1 connector"]]);
    r = await run(["whiteboard", "list", "--all"]);
    assert.match(r.stdout, /Plan[\s\S]*project netnode[\s\S]*1 note, 1 shape, 1 text, 1 connector/);

    r = await run(["whiteboards", "show", "plan", "--project", "netnode"]);
    assert.equal(r.code, 0, r.all);
    assert.match(r.stdout, /^Plan \(netnode\/plan, 1 note, 1 shape, 1 text, 1 connector\)$/m);
    assert.match(r.stdout, /file: .*whiteboards\/plan\/whiteboard\.json/);
    assert.match(r.stdout, /a {10}note {5}24,48 180×120 +Pricing page {2}yellow/);
    assert.match(r.stdout, /a-b {8}arrow {4}a → b/);
    assert.match(r.stdout, /warnings \(none\)/);
    assert.equal((await run(["whiteboards", "show", "nope"])).code, 1);
    assert.equal((await run(["whiteboards", "create", "Plan", "--project", "netnode"])).code, 1, "the name is taken");
  });

  it("add puts a note on a free spot, a shape where asked, and a connector between two ids", async () => {
    let r = await run(["whiteboards", "add", "plan", "note", "Ship it", "--project", "netnode", "--id", "ship", "--color", "green", "--json"]);
    assert.equal(r.code, 0, r.all);
    // Right of everything on the board (the rectangle ends at 700), at its top.
    assert.deepEqual(json(r), { id: "ship", type: "note", x: 740, y: -60, w: 180, h: 120, text: "Ship it", color: "green" });
    r = await run(["whiteboards", "add", "plan", "diamond", "Ready?", "--project", "netnode", "--at", "100,400", "--size", "200x140", "--id", "gate"]);
    assert.equal(r.code, 0, r.all);
    assert.match(r.stdout, /added diamond gate at 100,400 \(2 notes, 2 shapes, 1 text, 1 connector\)/);
    r = await run(["whiteboards", "add", "plan", "arrow", "yes", "--project", "netnode", "--from", "gate", "--to", "ship", "--dashed", "--id", "go"]);
    assert.equal(r.code, 0, r.all);
    assert.match(await readFile(file(), "utf8"), /^ {4}\{"id":"go","type":"arrow","from":"gate","to":"ship","text":"yes","dashed":true\}$/m);

    r = await run(["whiteboards", "add", "plan", "arrow", "--project", "netnode"]);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /a arrow needs --from and --to/);
    r = await run(["whiteboards", "add", "plan", "cloud", "--project", "netnode"]);
    assert.match(r.stderr, /unknown type "cloud"/);
    r = await run(["whiteboards", "add", "plan", "note", "again", "--project", "netnode", "--id", "ship"]);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /id "ship" is used twice/);
  });

  it("check passes a readable board, names its warnings, and exits 1 on a file that cannot be read", async () => {
    let r = await run(["whiteboards", "check", "plan", "--project", "netnode"]);
    assert.equal(r.code, 0, r.all);
    assert.match(r.stdout, /ok 2 notes, 2 shapes, 1 text, 2 connectors, no warnings/);
    assert.match(r.stdout, /layout: nothing overlaps, nothing sticks out of a frame/);
    const good = await readFile(file(), "utf8");
    await writeFile(file(), good.replace('"to":"ship"', '"to":"gone"'));
    r = await run(["whiteboards", "check", "plan", "--project", "netnode"]);
    assert.equal(r.code, 0, "a warning is not an error");
    assert.match(r.stdout, /warn {3}go {2}to "gone" names no element: the arrow is not drawn/);
    await writeFile(file(), '{"title": "Plan", "elements": [{"id": "a", "type": "note"}]}');
    r = await run(["whiteboards", "check", "plan", "--project", "netnode"]);
    assert.equal(r.code, 1);
    assert.match(r.stdout, /error {2}whiteboard\.json: element 1 \("a", note\): x must be a number/);
    assert.equal((await run(["whiteboards", "add", "plan", "note", "x", "--project", "netnode"])).code, 1, "nothing is added to a file that cannot be read");
    await writeFile(file(), good);
  });

  it("guide prints the format with a whole board to copy; a board made from it has nothing to fix, one with a pile says what overlaps", async () => {
    const guide = await run(["whiteboards", "guide"]);
    assert.equal(guide.code, 0, guide.all);
    assert.match(guide.stdout, /^# Whiteboards: the format and how to lay one out/);
    assert.match(guide.stdout, /## Recipes/);
    assert.match((await run(["whiteboards", "--help"])).stdout, /New to the format\? `kraftwerk whiteboards guide`/);

    const example = await run(["whiteboards", "guide", "--example"]);
    const src = path.join(fx.root, "example.json");
    await writeFile(src, example.stdout);
    let r = await run(["whiteboards", "create", "Order flow", "--from", src]);
    assert.equal(r.code, 0, r.all);
    assert.doesNotMatch(r.stdout, /warn|layout /, "the example needs no fixing");
    r = await run(["whiteboards", "check", "order-flow"]);
    assert.match(r.stdout, /ok 2 notes, 2 shapes, 1 text, 1 frame, 3 connectors, no warnings\nlayout: nothing overlaps/);

    await writeFile(src, JSON.stringify({ elements: [{ id: "a", type: "note", x: 0, y: 0, text: "One" }, { id: "b", type: "note", x: 60, y: 40, text: "Two" }] }));
    r = await run(["whiteboards", "create", "Pile", "--from", src]);
    assert.equal(r.code, 0, r.all);
    assert.match(r.stdout, /layout a \("One"\) and b \("Two"\) overlap: move one/, "said at once, on creation");
    r = await run(["whiteboards", "check", "pile", "--json"]);
    assert.deepEqual(json<{ hints: string[] }>(r).hints, ['a ("One") and b ("Two") overlap: move one (they are 180 × 120 at 0,0 and 180 × 120 at 60,40)']);
    assert.match((await run(["whiteboards", "show", "pile"])).stdout, /layout a \("One"\) and b \("Two"\) overlap/);
  });

  it("render writes the SVG into exports/ (or --out); it needs a format", async () => {
    let r = await run(["whiteboards", "render", "plan", "--project", "netnode"]);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /--svg and\/or --png/);
    r = await run(["whiteboards", "render", "plan", "--project", "netnode", "--svg", "--json"]);
    assert.equal(r.code, 0, r.all);
    const out = json<{ files: string[]; skipped: string[] }>(r);
    assert.deepEqual(out.files.map((f) => path.relative(path.dirname(path.dirname(f)), f)), ["exports/plan.svg"]);
    assert.equal(await realpath(path.dirname(path.dirname(out.files[0]))), await realpath(boardDir()));
    const svg = await readFile(path.join(boardDir(), "exports/plan.svg"), "utf8");
    assert.match(svg, /^<svg xmlns=/);
    assert.ok(svg.includes(">Ship it</tspan>") && svg.includes(">Ready?</tspan>"));
    r = await run(["whiteboards", "show", "plan", "--project", "netnode"]);
    assert.match(r.stdout, /exports\/plan\.svg/);
    const dir = path.join(fx.root, "elsewhere");
    r = await run(["whiteboards", "render", "plan", "--project", "netnode", "--svg", "--out", dir]);
    assert.equal(r.code, 0, r.all);
    assert.ok(existsSync(path.join(dir, "plan.svg")));
  });

  it("remove moves the board to the trash", async () => {
    const r = await run(["whiteboards", "remove", "plan", "--project", "netnode"]);
    assert.equal(r.code, 0, r.all);
    assert.ok(!existsSync(boardDir()));
    assert.ok(existsSync(path.join(fx.root, "kraftwerk-data/trash/whiteboards/netnode/plan/whiteboard.json")));
    assert.equal((await run(["whiteboards", "show", "plan", "--project", "netnode"])).code, 1);
  });
});
