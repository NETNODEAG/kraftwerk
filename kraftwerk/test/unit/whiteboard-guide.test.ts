import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { COLOR_NAMES, ELEMENT_TYPES, parseWhiteboard, readWhiteboard, type WhiteboardDoc } from "../../src/core/whiteboards/doc.js";
import { EXAMPLE_BOARD, exampleJson, layoutHints, whiteboardBrief, whiteboardGuide } from "../../src/core/whiteboards/guide.js";

/**
 * What an agent is given to build a whiteboard in one go (core/whiteboards/guide.ts): a whole board to copy that
 * is itself a good board, the format in full, and what a layout got wrong said in words.
 */
describe("whiteboards: what an agent is told", () => {
  const board = (elements: unknown[]): WhiteboardDoc => readWhiteboard({ title: "t", elements }).doc;

  it("the example is a whole board that reads without a warning or a layout hint", () => {
    const { doc, warnings } = parseWhiteboard(exampleJson());
    assert.deepEqual(warnings, []);
    assert.deepEqual(layoutHints(doc), []);
    assert.deepEqual(doc, EXAMPLE_BOARD, "written with the default sizes left out, it reads back as the same board");
    assert.ok(exampleJson().split("\n").length === EXAMPLE_BOARD.elements.length + 2, "one element a line");
    const types = new Set(doc.elements.map((e) => e.type));
    for (const t of ["frame", "note", "diamond", "rect", "arrow", "text"]) assert.ok(types.has(t as never), `the example shows a ${t}`);
  });

  it("the guide names every element type and colour, the sizes, and the commands to work with", () => {
    const guide = whiteboardGuide();
    for (const t of ELEMENT_TYPES) assert.match(guide, new RegExp(`\\b${t}\\b`), t);
    for (const c of COLOR_NAMES) assert.match(guide, new RegExp(`\\b${c}\\b`), c);
    assert.match(guide, /note 180 × 120, rect 180 × 90, ellipse 180 × 100, diamond 180 × 120, frame 480 × 320/);
    for (const cmd of ["create \"<title>\" --from", "whiteboards check <name>", "whiteboards render <name> --png", "whiteboards show <name>"]) assert.ok(guide.includes(cmd), cmd);
    assert.ok(guide.includes(exampleJson()), "with the whole example in it");
    for (const recipe of ["Flow, left to right", "Clusters", "Matrix", "Timeline"]) assert.ok(guide.includes(recipe), recipe);
  });

  it("a chat's brief carries the example, the layout rule and the one-go way to make a board, with the project on every command", () => {
    const brief = whiteboardBrief(" --project netnode");
    assert.ok(brief.includes(exampleJson()));
    assert.match(brief, /a note column every 220 px, a row every 160 px/);
    assert.ok(brief.includes('npx kraftwerk whiteboards create "<title>" --from $KRAFTWERK_TEMP/board.json --project netnode'));
    assert.ok(brief.includes("npx kraftwerk whiteboards check <name> --project netnode"));
    assert.ok(brief.includes("npx kraftwerk whiteboards guide"));
    assert.match(brief, /You do not need to read other boards or the source/);
    assert.match(whiteboardBrief(""), /no --project: these are the workspace's boards/);
    assert.ok(whiteboardBrief("").length < 4200, "short enough to ride along in every chat");
  });

  it("says in words which things overlap; a sliver, a frame, a connector and a stroke say nothing", () => {
    const hints = layoutHints(
      board([
        { id: "f", type: "frame", x: 0, y: 0, w: 600, h: 300, text: "Area" },
        { id: "a", type: "note", x: 40, y: 60, text: "First" },
        { id: "b", type: "note", x: 120, y: 100, text: "Second note with a longer text here" },
        { id: "c", type: "rect", x: 400, y: 60 },
        { id: "d", type: "note", x: 575, y: 60 + 85, w: 100, h: 100 }, // touches c by a sliver, outside the frame mostly
        { id: "a-c", type: "arrow", from: "a", to: "c" },
        { id: "p", type: "pen", points: [[0, 0], [600, 300]] },
      ])
    );
    assert.equal(hints.length, 1, hints.join("\n"));
    assert.equal(hints[0], 'a ("First") and b ("Second note with a long…") overlap: move one (they are 180 × 120 at 40,60 and 180 × 120 at 120,100)');
  });

  it("says what sticks out of the frame it mostly sits in, and stops listing after a dozen", () => {
    assert.deepEqual(
      layoutHints(
        board([
          { id: "f", type: "frame", x: 0, y: 0, w: 300, h: 200, text: "Now" },
          { id: "in", type: "note", x: 20, y: 60, w: 100, h: 100 },
          { id: "out", type: "note", x: 180, y: 60, text: "Late" },
          { id: "far", type: "note", x: 500, y: 0 },
        ])
      ),
      ['out ("Late") sticks out of the frame f ("Now"): move it in or make the frame larger']
    );
    const pile = layoutHints(board(Array.from({ length: 8 }, (_, i) => ({ id: `n${i}`, type: "note", x: i * 5, y: 0 }))));
    assert.equal(pile.length, 13);
    assert.equal(pile[12], "and 16 more");
  });
});
