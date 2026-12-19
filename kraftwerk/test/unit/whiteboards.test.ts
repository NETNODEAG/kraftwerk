import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { boundsOf, boxOf, describeElements, endsOf, fitText, freeSpot, parseWhiteboard, serializeWhiteboard, textWidth, wrapText, type ConnectorElement, type WbElement, type WhiteboardDoc } from "../../src/core/whiteboards/doc.js";
import { elementSvg, viewOf, whiteboardSvg } from "../../src/core/whiteboards/svg.js";
import { mergeWhiteboards } from "../../src/core/whiteboards/merge.js";

/**
 * The whiteboard engine without a server: whiteboard.json in and out, what
 * is put right and what is refused, where words and connectors end up, the
 * SVG, and the merge of two people's changes.
 */
const BOARD = JSON.stringify({
  title: "Launch plan",
  elements: [
    { id: "now", type: "frame", x: 0, y: 0, w: 420, h: 300, text: "Now" },
    { id: "a", type: "note", x: 24, y: 48, text: "Pricing page", color: "yellow" },
    { id: "b", type: "rect", x: 520, y: 60, w: 180, h: 80, text: "Review", color: "blue" },
    { id: "a-b", type: "arrow", from: "a", to: "b", text: "then" },
    { id: "h", type: "text", x: 0, y: -60, text: "Q1", size: 32 },
    { id: "p", type: "pen", points: [[10, 10], [40, 30]] },
  ],
});

const byId = (doc: WhiteboardDoc) => new Map(doc.elements.map((e) => [e.id, e]));

describe("whiteboard document", () => {
  it("reads a board, gives a note its default size, and writes it back one element a line", () => {
    const { doc, warnings } = parseWhiteboard(BOARD);
    assert.deepEqual(warnings, []);
    assert.equal(doc.title, "Launch plan");
    assert.deepEqual(doc.elements.map((e) => e.type), ["frame", "note", "rect", "arrow", "text", "pen"]);
    assert.deepEqual(doc.elements[1], { id: "a", type: "note", x: 24, y: 48, w: 180, h: 120, text: "Pricing page", color: "yellow" });
    assert.equal(describeElements(doc), "1 note, 1 shape, 1 text, 1 frame, 1 connector, 1 drawing");

    const out = serializeWhiteboard(doc);
    assert.equal(out.split("\n").length, 12, "three lines of head, six elements, two of tail and the final newline");
    assert.match(out, /^ {4}\{"id":"a-b","type":"arrow","from":"a","to":"b","text":"then"\},?$/m);
    assert.deepEqual(parseWhiteboard(out).doc, doc, "what is written reads back the same");
    assert.equal(serializeWhiteboard({ title: "Empty", elements: [] }), '{\n  "title": "Empty",\n  "elements": []\n}\n');
  });

  it("puts right what it can and says so: a missing id, an unknown colour, an unknown key, a connector into nothing", () => {
    const { doc, warnings } = parseWhiteboard(
      JSON.stringify({
        title: "T",
        owner: "me",
        elements: [
          { type: "note", x: 0, y: 0, text: "no id" },
          { id: "c", type: "ellipse", x: 0, y: 200, color: "teal", colour: "red" },
          { id: "l", type: "line", from: "c", to: "ghost" },
        ],
      }),
    );
    assert.match(doc.elements[0].id, /^[a-z0-9]{6}$/);
    assert.equal(doc.elements[1].color, undefined);
    assert.deepEqual(
      warnings.map((w) => w.message.replace(doc.elements[0].id, "<id>")),
      [
        'unknown key "owner" (a whiteboard has title and elements)',
        'element 1 (note) had no id: "<id>" was given',
        'unknown key "colour" on a ellipse (it has x, y, w, h, text, color, size)',
        'unknown color "teal" (one of yellow, orange, red, pink, purple, blue, green, gray, white, black)',
        'to "ghost" names no element: the line is not drawn',
      ],
    );
    assert.equal(elementSvg(doc.elements[2], byId(doc)), "", "a connector into nothing draws nothing");
  });

  it("refuses what cannot be read, naming the element", () => {
    const bad = (elements: unknown, re: RegExp) => assert.throws(() => parseWhiteboard(JSON.stringify({ title: "T", elements })), re);
    assert.throws(() => parseWhiteboard("{not json"), /not valid JSON/);
    assert.throws(() => parseWhiteboard("[]"), /an object with `title` and `elements`/);
    bad({}, /`elements` must be a list/);
    bad([{ id: "x", type: "cloud", x: 0, y: 0 }], /element 1: unknown type "cloud" \(one of note, rect, ellipse, diamond, frame, text, arrow, line, pen\)/);
    bad([{ id: "x", type: "note", y: 0 }], /element 1 \("x", note\): x must be a number/);
    bad([{ id: "x", type: "note", x: 0, y: 0 }, { id: "x", type: "note", x: 0, y: 0 }], /element 2: id "x" is used twice/);
    bad([{ id: "bad id", type: "note", x: 0, y: 0 }], /id "bad id" must be letters/);
    bad([{ id: "x", type: "arrow", from: "a" }], /to must be an element's id or a point \[x, y\]/);
    bad([{ id: "x", type: "pen", points: [] }], /points must be a list of \[x, y\]/);
    bad([{ id: "x", type: "rect", x: 0, y: 0, w: -4 }], /w must be a positive number/);
    bad([{ id: "x", type: "note", x: 1e9, y: 0 }], /x must be a number/);
  });

  it("wraps words to a width and shrinks them until they fit their box", () => {
    assert.deepEqual(wrapText("one two three", 1000, 16), ["one two three"]);
    const lines = wrapText("one two three four five six", 80, 16);
    assert.ok(lines.length > 1);
    assert.ok(lines.every((l) => textWidth(l, 16) <= 80), lines.join("|"));
    assert.deepEqual(wrapText("a\n\nb", 100, 16), ["a", "", "b"], "written line breaks are kept");
    assert.ok(wrapText("Donaudampfschifffahrtsgesellschaft", 60, 16).length > 2, "a word wider than the line is cut");
    const fit = fitText("a long sentence that will not fit a small note at its own size at all", 120, 60, 16);
    assert.ok(fit.size < 16 && fit.size >= 9);
    assert.equal(fitText("short", 160, 100, 16).size, 16);
  });

  it("a connector ends on the outlines of what it joins, facing each other, and follows them", () => {
    const { doc } = parseWhiteboard(BOARD);
    const arrow = doc.elements[3] as ConnectorElement;
    const [[x1, y1], [x2, y2]] = endsOf(arrow, byId(doc), 0)!;
    // The note is 24..204 wide, the rectangle starts at 520: the line leaves the note's right edge and lands on the rectangle's left.
    assert.equal(x1, 204);
    assert.equal(x2, 520);
    assert.ok(y1 > 48 && y1 < 168 && y2 > 60 && y2 < 140);
    const moved = doc.elements.map((e): WbElement => (e.id === "b" ? { ...e, x: 24, y: 400 } as WbElement : e));
    const [[, my1], [, my2]] = endsOf(arrow, new Map(moved.map((e) => [e.id, e])), 0)!;
    assert.equal(my1, 168, "now it leaves the note's bottom");
    assert.equal(my2, 400);
    assert.deepEqual(endsOf({ id: "c", type: "line", from: [0, 0], to: [10, 20] }, new Map()), [[0, 0], [10, 20]]);
    assert.equal(endsOf({ id: "c", type: "line", from: "a-b", to: [0, 0] }, byId(doc)), null, "a connector does not end at a connector");
  });

  it("knows the room a board takes and a free spot beside it", () => {
    const { doc } = parseWhiteboard(BOARD);
    const b = boundsOf(doc)!;
    assert.equal(b.x, 0);
    assert.equal(b.y, -60);
    assert.equal(b.x + b.w, 700);
    assert.equal(b.y + b.h, 300);
    assert.deepEqual(freeSpot(doc), [740, -60]);
    assert.equal(boundsOf({ title: "", elements: [] }), null);
    assert.deepEqual(freeSpot({ title: "", elements: [] }), [0, 0]);
    assert.deepEqual(boxOf(doc.elements[5]), { x: 8.5, y: 8.5, w: 33, h: 23 });
  });
});

describe("whiteboard picture", () => {
  it("draws every element into one SVG with the board's frame, and nothing that runs", () => {
    const { doc } = parseWhiteboard(BOARD);
    const svg = whiteboardSvg(doc);
    const view = viewOf(doc);
    assert.deepEqual(view, { x: -40, y: -100, w: 780, h: 440 });
    assert.match(svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="-40 -100 780 440" width="780" height="440" role="img" aria-label="Launch plan">/);
    for (const text of ["Pricing page", "Review", "then", "Q1", "Now"]) assert.ok(svg.includes(`>${text}</tspan>`), text);
    assert.equal((svg.match(/<polygon /g) ?? []).length, 1, "one arrow head");
    assert.match(svg, /<path d="M10 10L40 30"/);
    assert.doesNotMatch(svg, /<script|onload|href=|style=/i);
    assert.match(whiteboardSvg(doc, { maxWidth: 390 }), /width="390" height="220"/);
    assert.match(whiteboardSvg({ title: "", elements: [] }), /viewBox="0 0 480 270"/);
  });

  it("escapes the words of the board", () => {
    const { doc } = parseWhiteboard(JSON.stringify({ title: 'A "<b>" & more', elements: [{ id: "n", type: "note", x: 0, y: 0, w: 600, text: '<script>alert(1)</script> & "x"' }] }));
    const svg = whiteboardSvg(doc);
    assert.doesNotMatch(svg, /<script/);
    assert.ok(svg.includes("&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;x&quot;"));
    assert.ok(svg.includes('aria-label="A &quot;&lt;b&gt;&quot; &amp; more"'));
  });
});

describe("whiteboard merge", () => {
  const note = (id: string, text: string, x = 0): WbElement => ({ id, type: "note", x, y: 0, w: 180, h: 120, text });
  const base: WhiteboardDoc = { title: "Board", elements: [note("a", "A"), note("b", "B"), note("c", "C")] };

  it("keeps what each side changed, added and removed", () => {
    const mine: WhiteboardDoc = { title: "Board", elements: [note("a", "A", 300), note("b", "B"), note("mine", "new here")] }; // moved a, removed c, added one
    const theirs: WhiteboardDoc = { title: "Renamed", elements: [note("a", "A"), note("b", "B!"), note("c", "C"), note("theirs", "new there")] }; // edited b, added one, renamed
    const merged = mergeWhiteboards(base, mine, theirs);
    assert.equal(merged.title, "Renamed");
    assert.deepEqual(merged.elements.map((e) => [e.id, "text" in e ? e.text : "", "x" in e ? e.x : 0]), [
      ["a", "A", 300],
      ["b", "B!", 0],
      ["theirs", "new there", 0],
      ["mine", "new here", 0],
    ]);
  });

  it("the editor wins where both changed one element; a removal does not undo the other side's change", () => {
    const both = mergeWhiteboards(base, { ...base, elements: [note("a", "mine"), note("b", "B"), note("c", "C")] }, { ...base, elements: [note("a", "theirs"), note("b", "B"), note("c", "C")] });
    assert.equal((both.elements[0] as { text: string }).text, "mine");
    const removedHere = mergeWhiteboards(base, { ...base, elements: [note("b", "B"), note("c", "C")] }, { ...base, elements: [note("a", "changed there"), note("b", "B"), note("c", "C")] });
    assert.deepEqual(removedHere.elements.map((e) => e.id), ["a", "b", "c"]);
    const removedThere = mergeWhiteboards(base, { ...base, elements: [note("a", "changed here"), note("b", "B"), note("c", "C")] }, { ...base, elements: [note("b", "B"), note("c", "C")] });
    assert.deepEqual(removedThere.elements.map((e) => e.id), ["b", "c", "a"]);
  });

  it("a new stacking order made here is kept when nothing came or went", () => {
    const merged = mergeWhiteboards(base, { ...base, elements: [note("c", "C"), note("a", "A"), note("b", "B")] }, { ...base, elements: [note("a", "A"), note("b", "edited"), note("c", "C")] });
    assert.deepEqual(merged.elements.map((e) => [e.id, (e as { text: string }).text]), [["c", "C"], ["a", "A"], ["b", "edited"]]);
  });
});
