import { BOX_TYPES, COLOR_NAMES, DEFAULT_COLOR, DEFAULT_SIZE, boxOf, isBox, isConnector, type Box, type WbElement, type WhiteboardDoc } from "./doc.js";

/**
 * What an agent needs to build a whiteboard in one go: the format with a
 * whole board to copy, the sizes and gaps that make a layout, and what a
 * layout got wrong, said in words.
 *
 * The first agents that were asked for a board (2026-12-19) took eight to
 * fifteen tool calls: the general chat was told nothing about whiteboards,
 * so they listed folders, read other boards and the source to learn the
 * format, then rendered a picture to find out what overlapped. A chat's
 * context now carries `whiteboardBrief` (short, with one complete example),
 * `kraftwerk whiteboards guide` prints `whiteboardGuide` (everything), and
 * `check` says `layoutHints` — no picture needed to know two notes collide.
 */

/** A whole board, small: a frame, notes, shapes, labelled arrows and a heading. It reads without a warning or a layout hint (the tests hold it to that). */
export const EXAMPLE_BOARD: WhiteboardDoc = {
  title: "Order flow",
  elements: [
    { id: "shop", type: "frame", x: 0, y: 0, w: 480, h: 220, text: "Shop" },
    { id: "cart", type: "note", x: 40, y: 60, w: 180, h: 120, text: "Customer fills the cart", color: "yellow" },
    { id: "pay", type: "note", x: 260, y: 60, w: 180, h: 120, text: "Pays at checkout", color: "yellow" },
    { id: "paid", type: "diamond", x: 560, y: 60, w: 180, h: 120, text: "Paid?" },
    { id: "ship", type: "rect", x: 820, y: 75, w: 180, h: 90, text: "Ship the order", color: "green" },
    { id: "cart-pay", type: "arrow", from: "cart", to: "pay" },
    { id: "pay-paid", type: "arrow", from: "pay", to: "paid" },
    { id: "paid-ship", type: "arrow", from: "paid", to: "ship", text: "yes" },
    { id: "heading", type: "text", x: 0, y: -70, text: "Order flow", size: 32 },
  ],
};

/** The example as it is written in a file: one element a line, sizes left out where they are the type's own. */
export function exampleJson(): string {
  const lines = EXAMPLE_BOARD.elements.map((e) => {
    const o: Record<string, unknown> = { ...e };
    if (isBox(e) && e.type !== "frame" && e.w === DEFAULT_SIZE[e.type].w && e.h === DEFAULT_SIZE[e.type].h) {
      delete o.w;
      delete o.h;
    }
    return `  ${JSON.stringify(o)}`;
  });
  return `{"title": ${JSON.stringify(EXAMPLE_BOARD.title)}, "elements": [\n${lines.join(",\n")}\n]}`;
}

const sizes = (): string => BOX_TYPES.map((t) => `${t} ${DEFAULT_SIZE[t].w} × ${DEFAULT_SIZE[t].h}`).join(", ");

/** The gap between neighbours, and the room an arrow needs to show between the two things it joins. */
const GAP = 40;
const ARROW_GAP = 80;

/** The layout rules in one line, for the chat's context. */
export const layoutRule = (): string =>
  `Lay out on a grid: sizes when w/h are left out are ${sizes()}; put neighbours ${GAP} px apart (a note column every ${DEFAULT_SIZE.note.w + GAP} px, a row every ${DEFAULT_SIZE.note.h + GAP} px), ` +
  `leave ${ARROW_GAP} px between two things an arrow joins, and give a frame ${GAP} px of room around what it holds (60 at the top, its name sits there). ` +
  `Write frames first, then notes and shapes, then connectors: later elements are on top. Keep a note to a few words; long text shrinks.`;

/**
 * What a chat is told about building whiteboards (index.ts whiteboardsContext puts the boards' list and the
 * references around it). `scope`: " --project <slug>" or "".
 */
export function whiteboardBrief(scope: string): string {
  return (
    `A whiteboard is a free canvas people and agents think on together: a folder with a whiteboard.json, in pixels (x right, y down, any origin). A whole board looks like this:\n` +
    "```json\n" +
    `${exampleJson()}\n` +
    "```\n" +
    `Elements: \`note\` (a sticky note), \`rect\`, \`ellipse\`, \`diamond\` (shapes) and \`frame\` (a named area around a group; \`text\` is its name) take \`x, y, w, h, text, color\`; ` +
    `\`text\` is free text (\`x, y, text, size\`, \`w\` wraps it); \`arrow\` and \`line\` join two elements by their ids (\`from\`, \`to\`; a point \`[x, y]\` works too; \`text\` labels it, \`"dashed": true\`) and follow them when they move. ` +
    `Colors: ${COLOR_NAMES.join(", ")}. Every element has a short id of its own (\`pay\`, \`pay-paid\`).\n` +
    `${layoutRule()}\n` +
    `How to work (${scope ? `\`${scope.trim()}\` on every command` : "no --project: these are the workspace's boards"}):\n` +
    `- A new board in one go: write the JSON to \`$KRAFTWERK_TEMP/board.json\`, then \`npx kraftwerk whiteboards create "<title>" --from $KRAFTWERK_TEMP/board.json${scope}\`. It prints the board's path, every warning and every layout hint (two things overlapping, a note sticking out of its frame).\n` +
    `- To change a board: read its whiteboard.json again right before you write it (the person who has it open may have moved things, and sees your change within seconds), keep the ids of what is there, and edit the file directly.\n` +
    `- \`npx kraftwerk whiteboards check <name>${scope}\` says the warnings and layout hints again: fix them before you look at a picture. \`whiteboards show <name>${scope}\` lists every element with its place.\n` +
    `- \`npx kraftwerk whiteboards render <name> --png${scope}\` writes exports/<name>.png: look at it once at the end to judge the whole.\n` +
    `- \`npx kraftwerk whiteboards guide\` prints the whole format with recipes for a flow, clusters, a matrix and a timeline. You do not need to read other boards or the source to learn it.`
  );
}

/** Everything about the format, for `kraftwerk whiteboards guide`: plain text an agent or a person reads once. */
export function whiteboardGuide(): string {
  const colorOfType = (["note", "rect", "ellipse", "diamond", "frame", "text", "arrow"] as const).map((t) => `${t} ${DEFAULT_COLOR[t]}`).join(", ");
  return [
    "# Whiteboards: the format and how to lay one out",
    "",
    "A whiteboard is a folder with a `whiteboard.json`: a title and a list of elements on an endless canvas. Positions are",
    "pixels, x to the right and y down, any origin (negative numbers are fine). The list's order is the stacking order:",
    "the last element is on top.",
    "",
    "## A whole board",
    "",
    exampleJson(),
    "",
    "## Elements",
    "",
    "| type | keys | what it is |",
    "| --- | --- | --- |",
    "| note | id, x, y, w, h, text, color, size | a sticky note; the words sit in its middle |",
    "| rect, ellipse, diamond | id, x, y, w, h, text, color, size | a shape with words in its middle |",
    "| frame | id, x, y, w, h, text, color | a named area around a group; `text` is its name, drawn at its top |",
    "| text | id, x, y, text, size, color, w | free text; `w` is the width it wraps at |",
    "| arrow, line | id, from, to, text, color, dashed | a connector; `from`/`to` are an element's id or a point `[x, y]`; `text` labels it |",
    '| pen | id, points, color, width | a freehand stroke: `"points": [[x, y], …]` |',
    "",
    `- Sizes when \`w\`/\`h\` are left out: ${sizes()}.`,
    `- Colors: ${COLOR_NAMES.join(", ")}. Without one: ${colorOfType}.`,
    "- An id is letters, digits, `-`, `_` or `.`, and used once. Name it after what it says (`pay`, `pay-paid`); a missing id is given a random one.",
    "- Words wrap inside a note or a shape and shrink to fit; a few words read best. For more, make the box larger or use `text`.",
    "- A connector follows the elements it joins. One whose end names no element is not drawn (`check` says so).",
    "",
    "## Layout",
    "",
    `- Neighbours ${GAP} px apart: a column of notes every ${DEFAULT_SIZE.note.w + GAP} px, a row every ${DEFAULT_SIZE.note.h + GAP} px.`,
    `- ${ARROW_GAP} px or more between two things an arrow joins, so the arrow shows.`,
    `- A frame ${GAP} px larger than what it holds on each side, 60 at the top (its name sits there).`,
    "- Frames first in the list, then notes and shapes, then connectors, then headings.",
    "- Align what belongs together: the same y for a row, the same x for a column, centres on one line along a flow.",
    "",
    "## Recipes",
    "",
    `- **Flow, left to right**: steps on one line, x growing by ${DEFAULT_SIZE.rect.w + ARROW_GAP} (a step and its arrow), centres at the same y; an arrow from each step to the next; a diamond for a decision, with labelled arrows ("yes", "no") out of it.`,
    `- **Flow, top to bottom**: the same with y growing by ${DEFAULT_SIZE.note.h + ARROW_GAP} and one x for all.`,
    `- **Clusters**: one frame per theme side by side (${GAP} px apart), inside each a grid of notes ${DEFAULT_SIZE.note.w + GAP} × ${DEFAULT_SIZE.note.h + GAP}, one colour per theme.`,
    "- **Matrix (2 × 2)**: four frames in a square, a `text` heading above each column and beside each row, notes inside.",
    `- **Timeline**: a long \`line\` from \`[0, 0]\` to \`[1200, 0]\`, a \`text\` per date above it every ${DEFAULT_SIZE.note.w + GAP} px, a note under each.`,
    "",
    "## Working on one",
    "",
    '1. New: write the JSON to a file, then `kraftwerk whiteboards create "<title>" --from <file>` (`--project <slug>` for a project\'s board).',
    "   It prints the path, the warnings and the layout hints.",
    "2. Change: read `whiteboard.json` again right before you write it, keep the ids of what is there, edit the file directly.",
    "   Someone who has the board open sees the change within seconds, and their own changes are kept by id.",
    "3. `kraftwerk whiteboards check <name>`: warnings (what the file got wrong) and layout hints (what overlaps, what sticks out of a frame).",
    "4. `kraftwerk whiteboards show <name>`: every element with its place and size.",
    "5. `kraftwerk whiteboards render <name> --png` writes `exports/<name>.png`: look at it once at the end.",
    "6. `kraftwerk whiteboards add <name> <type> [text]` puts one element on a board (`--at x,y`, `--from a --to b` for a connector).",
    "",
    "In a message, `whiteboard:<name>` links to a board, and `![<title>](/api/whiteboards/<name>/svg)` shows it inline.",
    "",
  ].join("\n");
}

/* ---------- layout hints ---------- */

const area = (b: Box): number => Math.max(0, b.w) * Math.max(0, b.h);
const overlap = (a: Box, b: Box): number => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
const inside = (inner: Box, outer: Box): boolean => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
const label = (e: WbElement): string => {
  const text = "text" in e && e.text ? e.text.replace(/\s+/g, " ").trim() : "";
  return text ? `${e.id} ("${text.length > 24 ? `${text.slice(0, 23)}…` : text}")` : e.id;
};

/** How many hints a board gets at most: past that the layout wants rethinking, not a list. */
const MAX_HINTS = 12;

/**
 * What the layout got wrong, in words, so nobody has to render a picture to find out: two notes, shapes or texts
 * that cover each other (a sliver does not count), and one that sticks out of the frame it mostly sits in. Frames,
 * connectors and pen strokes are meant to lie over things and say nothing. Not warnings: a person may stack two
 * notes on purpose, so the editor does not show these — the CLI does, for whoever builds a board from a file.
 */
export function layoutHints(doc: WhiteboardDoc): string[] {
  const byId = new Map(doc.elements.map((e) => [e.id, e]));
  const boxes: { e: WbElement; box: Box }[] = [];
  for (const e of doc.elements) {
    if (isConnector(e) || e.type === "pen") continue;
    const box = boxOf(e, byId);
    if (box && area(box) > 0) boxes.push({ e, box });
  }
  const frames = boxes.filter((x) => x.e.type === "frame");
  const things = boxes.filter((x) => x.e.type !== "frame");
  const hints: string[] = [];
  for (let i = 0; i < things.length; i++) {
    for (let j = i + 1; j < things.length; j++) {
      const [a, b] = [things[i], things[j]];
      const shared = overlap(a.box, b.box);
      if (shared > 0.1 * Math.min(area(a.box), area(b.box))) hints.push(`${label(a.e)} and ${label(b.e)} overlap: move one (they are ${Math.round(a.box.w)} × ${Math.round(a.box.h)} at ${Math.round(a.box.x)},${Math.round(a.box.y)} and ${Math.round(b.box.w)} × ${Math.round(b.box.h)} at ${Math.round(b.box.x)},${Math.round(b.box.y)})`);
    }
  }
  for (const t of things) {
    for (const f of frames) {
      const shared = overlap(t.box, f.box);
      // Mostly in the frame, but not wholly: it belongs there and pokes out.
      if (shared > 0.5 * area(t.box) && !inside(t.box, f.box)) hints.push(`${label(t.e)} sticks out of the frame ${label(f.e)}: move it in or make the frame larger`);
    }
  }
  return hints.length > MAX_HINTS ? [...hints.slice(0, MAX_HINTS), `and ${hints.length - MAX_HINTS} more`] : hints;
}
