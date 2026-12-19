import { logoK } from "../../src/core/logo";
import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * The signal: kraftwerk's dot matrix as a small window into a thing — a
 * chat, a run, a routine, a deck. A grid of dots (16×16; 8×8 for the study)
 * in a dark tile shows the thing's glyph (a speech bubble for a chat, a
 * clock for a routine, ...) dimmed while nothing happens and lit, with a
 * small animation, for what does: thinking, working, writing, a progress,
 * waiting for you, done, failed, just changed. The K is the logo's glyph —
 * which is always named "Kraftwerk AI" — and no thing's.
 *
 * It began as an experiment (Lukas, 2026-12-08); `#/signal` is its lab,
 * with every glyph and state at every size.
 *
 * Drawn on a canvas — 256 dots a tile, a tile a row, is too much DOM — by
 * one shared ticker: a signal that is off screen, settled, or in a hidden
 * tab draws nothing. A state is a program: a function of the dot and the
 * time since the state began that answers how bright the dot is (0–1).
 * With "reduce motion" every state is one still frame.
 */

export type SignalState = "off" | "idle" | "queued" | "thinking" | "working" | "writing" | "progress" | "waiting" | "done" | "failed" | "changed";
export type SignalGrid = 8 | 16;
/** The colour of a lit dot. `ink` is the text colour of where the signal stands (its CSS `color`): a glyph without a tile, at rest in a list. */
export type SignalTone = "amber" | "ok" | "bad" | "ink";
/** What the dots draw at rest: the logo's K, or the glyph of a kind of thing (named as the list names its kinds). */
export type SignalGlyph =
  | "k"
  | "chats"
  | "workflows"
  | "skills"
  | "routines"
  | "boards"
  | "runs"
  | "tasks"
  | "presentations"
  | "whiteboards"
  | "vibeables"
  | "knowledge"
  | "repos"
  | "contacts"
  | "places"
  | "events"
  /** Not a kind of thing: the workspace itself, where the rail leads Home. */
  | "home";

/** The study's colours: the tile, a dot that is off, and the lit dot per tone. */
const TILE = "#221c2b";
const OFF: [number, number, number] = [58, 49, 66];
const LIT: Record<Exclude<SignalTone, "ink">, [number, number, number]> = {
  amber: [255, 171, 46],
  ok: [102, 214, 144],
  bad: [255, 99, 99],
};

/* ---------- glyphs ---------- */

type Glyph = (x: number, y: number) => boolean;
const rows = (pattern: string[]): Glyph => (x, y) => pattern[y]?.[x] === "#";
const box = (x0: number, y0: number, x1: number, y1: number): Glyph => (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
/** A disc round a point given in dot edges (8 is the middle of 16 dots). */
const disc = (cx: number, cy: number, r: number): Glyph => (x, y) => Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= r;
const any = (...parts: Glyph[]): Glyph => (x, y) => parts.some((p) => p(x, y));
const but = (a: Glyph, b: Glyph): Glyph => (x, y) => a(x, y) && !b(x, y);

/** Whether a dot is on a stroke through the given points (unit space), `w` wide; `at` answers how far along the stroke it is (0–1). */
function stroke(n: number, pts: [number, number][], w: number): { on: Glyph; at: (x: number, y: number) => number } {
  const lens = pts.slice(1).map((p, k) => Math.hypot(p[0] - pts[k][0], p[1] - pts[k][1]));
  const total = lens.reduce((a, b) => a + b, 0);
  const near = (x: number, y: number): { d: number; s: number } => {
    const px = (x + 0.5) / n;
    const py = (y + 0.5) / n;
    let best = { d: Infinity, s: 0 };
    let run = 0;
    for (let k = 0; k < lens.length; k++) {
      const [ax, ay] = pts[k];
      const [bx, by] = pts[k + 1];
      const u = Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / (lens[k] * lens[k])));
      const d = Math.hypot(px - (ax + u * (bx - ax)), py - (ay + u * (by - ay)));
      if (d < best.d) best = { d, s: (run + u * lens[k]) / total };
      run += lens[k];
    }
    return best;
  };
  return { on: (x, y) => near(x, y).d <= w / 2, at: (x, y) => near(x, y).s };
}
/** A stroke in the 16 grid, its points and width in dots. */
const line = (pts: [number, number][], w: number): Glyph => stroke(16, pts.map(([x, y]) => [x / 16, y / 16] as [number, number]), w / 16).on;

/** The K of the signal study, dot for dot: the logo's. */
const K8 = rows(["........", ".#..##..", ".#.#....", ".##.....", ".##.....", ".#.#....", ".#..##..", "........"]);
// The logo's K: one definition (src/core/logo.ts).
const K16: Glyph = logoK;

/** A play triangle: how far right it reaches by the distance from its top or bottom row. */
const PLAY = [5, 7, 8, 10, 11, 13];

/** Every glyph in the 16 grid. A kind's glyph says what the thing is the way its icon does; strokes are two dots wide where there is room, so it still reads at one pixel a dot. */
const GLYPHS: Record<SignalGlyph, Glyph> = {
  k: K16,
  // A speech bubble, hollow: what goes on in the chat shows inside it.
  chats: rows([
    "................",
    "..############..",
    ".##############.",
    ".##..........##.",
    ".##..........##.",
    ".##..........##.",
    ".##..........##.",
    ".##..........##.",
    ".##..........##.",
    ".##############.",
    "..############..",
    "...###..........",
    "...##...........",
    "...#............",
    "................",
    "................",
  ]),
  // One step that leads to two.
  workflows: rows([
    "................",
    ".........#####..",
    ".........#####..",
    "......########..",
    "......#..#####..",
    "......#.........",
    ".####.#.........",
    ".######.........",
    ".######.........",
    ".####.#.........",
    "......#.........",
    "......#..#####..",
    "......########..",
    ".........#####..",
    ".........#####..",
    "................",
  ]),
  // A bolt: something an agent can do.
  skills: rows([
    "................",
    ".........###....",
    "........###.....",
    ".......###......",
    "......###.......",
    ".....###........",
    "....#########...",
    "....#########...",
    ".........###....",
    "........###.....",
    ".......###......",
    "......###.......",
    ".....###........",
    "....###.........",
    "................",
    "................",
  ]),
  // A clock.
  routines: any(but(disc(8, 8, 7), disc(8, 8, 5.2)), box(7, 4, 8, 8), box(9, 7, 11, 8)),
  // Three columns of cards under a bar.
  boards: rows([
    "................",
    ".##############.",
    ".##############.",
    "................",
    ".####.####.####.",
    ".####.####.####.",
    ".####.####.####.",
    ".####.####.####.",
    ".####.####.####.",
    ".####.####......",
    ".####.####......",
    ".####...........",
    ".####...........",
    ".####...........",
    "................",
    "................",
  ]),
  // Play.
  runs: (x, y) => y >= 2 && y <= 13 && x >= 4 && x <= PLAY[Math.min(y - 2, 13 - y)],
  // A ticked box.
  tasks: any(
    but(but(box(1, 1, 14, 14), box(3, 3, 12, 12)), any(box(1, 1, 1, 1), box(14, 1, 14, 1), box(1, 14, 1, 14), box(14, 14, 14, 14))),
    line([[4.6, 8], [7, 10.4], [11.4, 5.6]], 2),
  ),
  // A screen on its stand, a slide on it.
  presentations: rows([
    "................",
    ".##############.",
    ".##############.",
    ".##..........##.",
    ".##...##.....##.",
    ".##...####...##.",
    ".##...####...##.",
    ".##...##.....##.",
    ".##..........##.",
    ".##############.",
    ".##############.",
    ".......##.......",
    ".......##.......",
    "....########....",
    "................",
    "................",
  ]),
  // A board on the wall with its tray: a note on it, and a stroke.
  whiteboards: rows([
    "................",
    ".##############.",
    ".##############.",
    ".##..........##.",
    ".##.####.....##.",
    ".##.####...#.##.",
    ".##.####..#..##.",
    ".##......#...##.",
    ".##.....#....##.",
    ".##...##.....##.",
    ".##..........##.",
    ".##############.",
    ".##############.",
    "................",
    "...##########...",
    "................",
  ]),
  // A window: its bar, and what it lays out.
  vibeables: rows([
    "................",
    ".##############.",
    ".##############.",
    ".##############.",
    ".#............#.",
    ".#.#####.####.#.",
    ".#.#####.####.#.",
    ".#.#####.####.#.",
    ".#.#####......#.",
    ".#.#####.####.#.",
    ".#.#####.####.#.",
    ".#.#####.####.#.",
    ".#............#.",
    ".##############.",
    "................",
    "................",
  ]),
  // An open book.
  knowledge: rows([
    "................",
    "................",
    ".######..######.",
    ".#.....##.....#.",
    ".#.###.##.###.#.",
    ".#.....##.....#.",
    ".#.###.##.###.#.",
    ".#.....##.....#.",
    ".#.###.##.###.#.",
    ".#.....##.....#.",
    ".#.....##.....#.",
    ".######..######.",
    "......####......",
    "................",
    "................",
    "................",
  ]),
  // Code: </>.
  repos: any(line([[5.4, 3.6], [1.6, 8], [5.4, 12.4]], 1.9), line([[10.6, 3.6], [14.4, 8], [10.6, 12.4]], 1.9), line([[9.3, 3.2], [6.7, 12.8]], 1.5)),
  // Head and shoulders.
  contacts: any(disc(8, 4.5, 3), box(4, 9, 11, 9), box(3, 10, 12, 10), box(2, 11, 13, 13)),
  // A pin.
  places: any(but(disc(8, 6, 5), disc(8, 6, 1.9)), (x, y) => y >= 10 && y <= 13 && Math.abs(x + 0.5 - 8) <= (15 - (y + 0.5)) * 0.62),
  // A calendar leaf.
  events: any(box(1, 2, 14, 4), box(1, 5, 1, 13), box(14, 5, 14, 13), box(1, 13, 14, 13), box(4, 0, 5, 1), box(10, 0, 11, 1), box(4, 7, 5, 8), box(7, 7, 8, 8), box(10, 7, 11, 8), box(4, 10, 5, 11), box(7, 10, 8, 11)),
  // A house: roof, walls, door.
  home: rows([
    "................",
    ".......##.......",
    "......####......",
    ".....##..##.....",
    "....##....##....",
    "...##......##...",
    "..##........##..",
    ".##..........##.",
    "..##........##..",
    "..##........##..",
    "..##..####..##..",
    "..##..####..##..",
    "..##..####..##..",
    "..##..####..##..",
    "..############..",
    "................",
  ]),
};

/** A glyph as the programs read it: which dots are its own, and the box they fill. */
interface Mark {
  on: Uint8Array;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}
const marks = new Map<string, Mark>();
function markOf(glyph: SignalGlyph, n: SignalGrid): Mark {
  const key = `${glyph}:${n}`;
  let m = marks.get(key);
  if (m) return m;
  const g = GLYPHS[glyph];
  // In the 8 grid the K is drawn by hand; any other glyph is the 16 one, a dot lit where two of its four are.
  const at: Glyph = n === 16 ? g : glyph === "k" ? K8 : (x, y) => Number(g(2 * x, 2 * y)) + Number(g(2 * x + 1, 2 * y)) + Number(g(2 * x, 2 * y + 1)) + Number(g(2 * x + 1, 2 * y + 1)) >= 2;
  m = { on: new Uint8Array(n * n), minX: n, maxX: -1, minY: n, maxY: -1 };
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (!at(x, y)) continue;
      m.on[y * n + x] = 1;
      m.minX = Math.min(m.minX, x);
      m.maxX = Math.max(m.maxX, x);
      m.minY = Math.min(m.minY, y);
      m.maxY = Math.max(m.maxY, y);
    }
  }
  marks.set(key, m);
  return m;
}

/** The signs every glyph gives way to: a check (with how far along its stroke a dot is, -1 off it), a cross, an exclamation mark. */
interface Signs {
  check: Float32Array;
  cross: Uint8Array;
  bang: Uint8Array;
}
const signs = new Map<SignalGrid, Signs>();
function signsOf(n: SignalGrid): Signs {
  let s = signs.get(n);
  if (s) return s;
  const w = n === 16 ? 0.17 : 0.2;
  const check = stroke(n, [[0.2, 0.54], [0.4, 0.74], [0.8, 0.27]], w);
  const a = stroke(n, [[0.25, 0.25], [0.75, 0.75]], w);
  const b = stroke(n, [[0.75, 0.25], [0.25, 0.75]], w);
  s = { check: new Float32Array(n * n), cross: new Uint8Array(n * n), bang: new Uint8Array(n * n) };
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      s.check[i] = check.on(x, y) ? check.at(x, y) : -1;
      s.cross[i] = a.on(x, y) || b.on(x, y) ? 1 : 0;
      // Two dots wide: a grid with an even count has no middle column.
      s.bang[i] = (x === n / 2 - 1 || x === n / 2) && (n === 16 ? (y >= 3 && y <= 9) || y === 11 || y === 12 : (y >= 1 && y <= 4) || y === 6) ? 1 : 0;
    }
  }
  signs.set(n, s);
  return s;
}

/* ---------- programs ---------- */

/** A stable 0–1 from whole numbers: the same dot twinkles the same way everywhere. */
const hash = (a: number, b: number, c = 0): number => {
  const v = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453;
  return v - Math.floor(v);
};

/** Where a dot is on the outer ring, as a step count clockwise from the top left; -1 inside. */
const ringStep = (n: number, x: number, y: number): number => {
  if (y === 0) return x;
  if (x === n - 1) return n - 1 + y;
  if (y === n - 1) return 3 * (n - 1) - x;
  if (x === 0) return 4 * (n - 1) - y;
  return -1;
};

/** What a program draws for: the grid, the glyph and its dots, how bright the glyph is at rest, and the progress (0–1). */
interface Scene {
  n: SignalGrid;
  glyph: SignalGlyph;
  mark: Mark;
  rest: number;
  progress: number;
}
interface Frame {
  /** How bright a dot is, 0–1. */
  dot: (x: number, y: number) => number;
  /** A tone this frame asks for (a failure is red where status colours are on). */
  tone?: SignalTone;
}
interface Program {
  /** Seconds after which the state stands still; Infinity for one that loops, 0 for a still one. */
  until: number;
  /** The moment that stands for the state where nothing may move. */
  still: number;
  frame: (t: number, s: Scene) => Frame;
}

/** A thing's glyph at rest is dimmed — lit is for what is going on; the logo's K is always lit. */
const restOf = (glyph: SignalGlyph): number => (glyph === "k" ? 1 : 0.6);

/** Lines of dots being typed, the newest at the bottom, older ones scrolling up: `rows` lines `step` apart from `first`, `room` dots from `left`. */
function typed(t: number, x: number, y: number, at: { first: number; step: number; rows: number; left: number; room: number }): number {
  const per = 0.62;
  const now = Math.floor(t / per);
  const r = (y - at.first) / at.step;
  if (r < 0 || r >= at.rows || !Number.isInteger(r) || x < at.left || x >= at.left + at.room) return 0;
  const lineNo = now - (at.rows - 1) + r;
  if (lineNo < 0) return 0;
  const len = Math.max(2, Math.round(at.room * (0.45 + 0.55 * hash(lineNo, 7))));
  const done = lineNo === now ? Math.min(len, Math.floor(((t - now * per) / (per * 0.8)) * len)) : len;
  const col = x - at.left;
  if (col < done) return lineNo === now ? 1 : 0.62;
  // The cursor, at the end of the line being typed.
  return lineNo === now && col === done && Math.floor(t * 4) % 2 === 0 ? 0.8 : 0;
}

/** Inside the speech bubble: where its three dots, its lines and its exclamation mark go. */
const BUBBLE = {
  16: {
    dots: (x: number, y: number): number => ((y === 5 || y === 6) && x >= 4 && x <= 11 && x % 3 !== 0 ? Math.floor((x - 4) / 3) : -1),
    lines: { first: 4, step: 3, rows: 2, left: 4, room: 8 },
    bang: (x: number, y: number): boolean => (x === 7 || x === 8) && ((y >= 3 && y <= 6) || y === 8),
  },
  8: {
    dots: (x: number, y: number): number => (y === 2 && (x === 2 || x === 4 || x === 6) ? (x - 2) / 2 : -1),
    lines: { first: 1, step: 2, rows: 2, left: 2, room: 4 },
    bang: (x: number, y: number): boolean => (x === 3 || x === 4) && (y === 1 || y === 2 || y === 4),
  },
};

const PROGRAMS: Record<SignalState, Program> = {
  off: { until: 0, still: 0, frame: () => ({ dot: () => 0 }) },

  // Nothing is going on: the glyph, at rest.
  idle: { until: 0, still: 0, frame: (_t, { n, mark, rest }) => ({ dot: (x, y) => (mark.on[y * n + x] ? rest : 0) }) },

  // Waiting its turn: the glyph dimmed, one dot walking the edge like a second hand.
  queued: {
    until: Infinity,
    still: 0,
    frame: (t, { n, mark }) => {
      const at = Math.floor(t * 5) % (4 * (n - 1));
      return { dot: (x, y) => (mark.on[y * n + x] ? 0.38 : ringStep(n, x, y) === at ? 0.9 : 0) };
    },
  },

  // The model is thinking. A chat: the three dots of someone about to answer. Anything else: light runs through the glyph, and a dot twinkles here and there.
  thinking: {
    until: Infinity,
    still: 0.3,
    frame: (t, { n, glyph, mark }) => {
      if (glyph === "chats") {
        const dots = BUBBLE[n].dots;
        return {
          dot: (x, y) => {
            if (mark.on[y * n + x]) return 1;
            const k = dots(x, y);
            return k < 0 ? 0 : 0.22 + 0.78 * Math.max(0, Math.sin(2 * Math.PI * (t * 1.15 - k * 0.17))) ** 2;
          },
        };
      }
      const beat = Math.floor(t * 7);
      return {
        dot: (x, y) => {
          if (mark.on[y * n + x]) return 0.42 + 0.58 * (0.5 + 0.5 * Math.sin(2 * Math.PI * (t * 0.85 - ((x + y) / n) * 0.9)));
          return hash(x, y, beat) > (n === 16 ? 0.985 : 0.965) ? 0.55 : 0;
        },
      };
    },
  },

  // Something runs (a tool, a run, a routine): the glyph stands lit, a tail of light runs round the edge.
  working: {
    until: Infinity,
    still: 0.2,
    frame: (t, { n, mark }) => {
      const ring = 4 * (n - 1);
      const head = (t * ring) / 1.5;
      const tail = n * 0.9;
      return {
        dot: (x, y) => {
          if (mark.on[y * n + x]) return 1;
          const s = ringStep(n, x, y);
          if (s < 0) return 0;
          const behind = (((head - s) % ring) + ring) % ring;
          return behind < tail ? 1 - behind / tail : 0;
        },
      };
    },
  },

  // An answer is being written: lines of dots are typed and scroll up — inside the bubble for a chat, on the whole tile otherwise.
  writing: {
    until: Infinity,
    still: 2.6,
    frame: (t, { n, glyph, mark }) => {
      if (glyph === "chats") {
        const lines = BUBBLE[n].lines;
        return { dot: (x, y) => (mark.on[y * n + x] ? 1 : typed(t, x, y, lines)) };
      }
      const lines = n === 16 ? { first: 2, step: 2, rows: 6, left: 2, room: 12 } : { first: 1, step: 1, rows: 6, left: 1, room: 6 };
      return { dot: (x, y) => typed(t, x, y, lines) };
    },
  },

  // A share of the work is done: the glyph fills up — a run from left to right, anything else from the bottom — and the part being worked on glows, also at nothing done yet.
  progress: {
    until: Infinity,
    still: 0,
    frame: (t, { n, glyph, mark, progress }) => {
      const along = glyph === "runs";
      const length = along ? mark.maxX - mark.minX + 1 : mark.maxY - mark.minY + 1;
      const level = Math.max(0, Math.min(1, progress)) * length;
      return {
        dot: (x, y) => {
          if (!mark.on[y * n + x]) return 0;
          const at = along ? x - mark.minX : mark.maxY - y;
          if (at + 1 <= level) return 1;
          if (at < level + 1) return 0.5 + 0.5 * (0.5 + 0.5 * Math.sin(t * 5 - (along ? y : x) * 0.9));
          return 0.3;
        },
      };
    },
  },

  // It needs you (an approval, a question): an exclamation mark that stays lit — it must read at any moment — in a frame that flashes: the bubble for a chat, the tile's edge otherwise.
  waiting: {
    until: Infinity,
    still: 0,
    frame: (t, { n, glyph, mark }) => {
      const on = t % 1.1 < 0.6;
      if (glyph === "chats") {
        const bang = BUBBLE[n].bang;
        return { dot: (x, y) => (bang(x, y) ? 1 : mark.on[y * n + x] ? (on ? 1 : 0.3) : 0) };
      }
      const { bang } = signsOf(n);
      return { dot: (x, y) => (bang[y * n + x] ? 1 : ringStep(n, x, y) >= 0 ? (on ? 0.85 : 0.12) : 0) };
    },
  },

  // Finished: a check mark is drawn, stands for a moment, and gives way to the glyph at rest.
  done: {
    until: 2.4,
    still: 1,
    frame: (t, { n, mark, rest }) => {
      const { check } = signsOf(n);
      const drawn = Math.min(1, t / 0.45);
      const back = Math.max(0, Math.min(1, (t - 1.9) / 0.5));
      return {
        tone: back < 1 ? "ok" : undefined,
        dot: (x, y) => {
          const i = y * n + x;
          return Math.max(check[i] >= 0 && check[i] <= drawn ? 1 - back : 0, mark.on[i] ? back * rest : 0);
        },
      };
    },
  },

  // Failed: a cross that flickers on like a tube and then stands.
  failed: {
    until: 0.9,
    still: 1,
    frame: (t, { n }) => {
      const { cross } = signsOf(n);
      const on = t > 0.6 || Math.floor(t * 12) % 2 === 0;
      return { tone: "bad", dot: (x, y) => (cross[y * n + x] ? (on ? 1 : 0.3) : 0) };
    },
  },

  // It was just made or changed: a light sweeps across the tile and leaves the glyph lit, which then settles to rest.
  changed: {
    until: 1.7,
    still: 1.7,
    frame: (t, { n, mark, rest }) => {
      const head = (t / 0.9) * (2 * n + 6) - 3;
      const calm = Math.max(0, Math.min(1, (t - 1.2) / 0.5));
      return {
        dot: (x, y) => {
          const behind = head - (x + y);
          const edge = Math.exp(-((behind / 2.2) ** 2));
          if (!mark.on[y * n + x]) return edge * 0.4;
          // Lit once the light has passed, until it calms down.
          const lit = behind > 0 ? 1 - calm * (1 - rest) : rest;
          return Math.max(lit, rest + (1 - rest) * edge);
        },
      };
    },
  },
};

/* ---------- drawing ---------- */

const LEVELS = 24;
const shades = new Map<string, string[]>();
function shadesOf(lit: [number, number, number], off: [number, number, number]): string[] {
  const key = `${lit}|${off}`;
  let list = shades.get(key);
  if (!list) {
    list = Array.from({ length: LEVELS + 1 }, (_, k) => {
      const b = k / LEVELS;
      return `rgb(${off.map((o, i) => Math.round(o + (lit[i] - o) * b)).join(",")})`;
    });
    shades.set(key, list);
  }
  return list;
}

interface Live {
  canvas: HTMLCanvasElement;
  state: SignalState;
  glyph: SignalGlyph;
  grid: SignalGrid;
  progress: number;
  tone?: SignalTone;
  /** Whether a state may bring a colour of its own (a failure red, a finish green). */
  colours: boolean;
  bare: boolean;
  speed: number;
  since: number;
  seen: boolean;
  /** The last frame is what the state settles on: nothing more to draw. */
  settled: boolean;
}

function draw(s: Live, now: number, still: boolean): void {
  const ctx = s.canvas.getContext("2d");
  if (!ctx) return;
  const program = PROGRAMS[s.state];
  const t = still ? program.still : ((now - s.since) / 1000) * s.speed;
  const n = s.grid;
  // Without a tile nothing is dimmed: there, being at rest is having no tile.
  const frame = program.frame(t, { n, glyph: s.glyph, mark: markOf(s.glyph, n), rest: s.bare ? 1 : restOf(s.glyph), progress: s.progress });
  const size = s.canvas.width;
  ctx.clearRect(0, 0, size, size);
  if (!s.bare) {
    ctx.fillStyle = TILE;
    ctx.beginPath();
    ctx.roundRect(0, 0, size, size, size * 0.16);
    ctx.fill();
  }
  // Whole device pixels: a dot of 2.9 px is a smear, and a list is full of them.
  const cell = Math.max(1, s.bare ? Math.floor(size / n) : Math.round((size * 0.83) / n));
  const pad = Math.floor((size - cell * n) / 2);
  const tone = (s.colours ? frame.tone : undefined) ?? s.tone ?? "amber";
  // Ink is the text colour around it, a dot's brightness its opacity; any other tone is mixed from the unlit dot.
  const ink = tone === "ink" ? getComputedStyle(s.canvas).color : undefined;
  const shade = ink ? undefined : shadesOf(LIT[tone as Exclude<SignalTone, "ink">], OFF);
  if (ink) ctx.fillStyle = ink;
  // Small dots are squares with a pixel between them: a circle of three pixels is a blur.
  const round = cell >= 5;
  // Under three pixels a dot fills its cell: a one-pixel dot beside a one-pixel gap is half as bright.
  const side = cell >= 3 ? cell - 1 : cell;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const b = Math.max(0, Math.min(1, frame.dot(x, y)));
      if (s.bare && b === 0) continue;
      if (shade) ctx.fillStyle = shade[Math.round(b * LEVELS)];
      else ctx.globalAlpha = b;
      if (round) {
        ctx.beginPath();
        ctx.arc(pad + (x + 0.5) * cell, pad + (y + 0.5) * cell, cell * 0.4, 0, 2 * Math.PI);
        ctx.fill();
      } else ctx.fillRect(pad + x * cell, pad + y * cell, side, side);
    }
  }
  ctx.globalAlpha = 1;
  s.settled = still || t >= program.until;
}

/**
 * One frame of a signal on a canvas of the caller's, `seconds` into its state: for where no element can stand —
 * the browser tab's icon (tab.tsx). `still` draws the frame a state rests on, for who asked for less motion.
 */
export function paintSignal(canvas: HTMLCanvasElement, o: { state: SignalState; glyph?: SignalGlyph; grid?: SignalGrid; progress?: number }, seconds: number, still = false): void {
  draw({ canvas, state: o.state, glyph: o.glyph ?? "k", grid: o.grid ?? 16, progress: o.progress ?? 0, colours: true, bare: false, speed: 1, since: 0, seen: true, settled: false }, seconds * 1000, still);
}
/** Whether the person asked for less motion. */
export const reducedMotion = (): boolean => reduced();

/** Every signal on the page, drawn by one loop: at most 30 frames a second, and only what moves and is in sight. */
const live = new Set<Live>();
const byCanvas = new WeakMap<Element, Live>();
let raf = 0;
let last = 0;
const reduced = (): boolean => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
function tick(now: number): void {
  raf = 0;
  if (now - last >= 33) {
    last = now;
    for (const s of live) if (s.seen && !s.settled) draw(s, now, false);
  }
  if (!document.hidden && [...live].some((s) => s.seen && !s.settled)) raf = requestAnimationFrame(tick);
}
const wake = (): void => {
  if (!raf && !document.hidden) raf = requestAnimationFrame(tick);
};
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", wake);
  // The theme changed: what stands still was drawn in the other theme's ink.
  new MutationObserver(() => {
    const now = performance.now();
    for (const s of live) draw(s, now, reduced());
    wake();
  }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
}

const watcher =
  typeof IntersectionObserver === "function"
    ? new IntersectionObserver((entries) => {
        for (const e of entries) {
          const s = byCanvas.get(e.target);
          if (s) s.seen = e.isIntersecting;
        }
        wake();
      })
    : null;

interface SignalProps {
  state: SignalState;
  /** What it is a window into: the glyph of a kind of thing. The K is the logo's. */
  glyph?: SignalGlyph;
  size?: number;
  grid?: SignalGrid;
  /** For the state `progress`: the share that is done, 0–1. */
  progress?: number;
  tone?: SignalTone;
  colours?: boolean;
  /** No tile: lit dots only, on whatever is behind. */
  bare?: boolean;
  speed?: number;
  /** Said to a screen reader; without it the signal is decoration beside a text that says the same. */
  label?: string;
  title?: string;
  className?: string;
}

/** One signal: the glyph in the given state. */
export function Signal({ state, glyph = "k", size = 32, grid = 16, progress = 0, tone, colours = true, bare = false, speed = 1, label, title, className }: SignalProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const me = useRef<Live | null>(null);

  // On the page: known to the loop and to the observer.
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const s: Live = { canvas, state: "off", glyph: "k", grid: 16, progress: 0, colours: true, bare: false, speed: 1, since: performance.now(), seen: !watcher, settled: false };
    me.current = s;
    live.add(s);
    byCanvas.set(canvas, s);
    watcher?.observe(canvas);
    return () => {
      live.delete(s);
      watcher?.unobserve(canvas);
      me.current = null;
    };
  }, []);

  // What it shows changed: a new state begins now; anything else is drawn into the state that runs.
  useEffect(() => {
    const s = me.current;
    if (!s) return;
    const scale = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    const px = Math.round(size * scale);
    if (s.canvas.width !== px) s.canvas.width = s.canvas.height = px;
    if (s.state !== state) s.since = performance.now();
    Object.assign(s, { state, glyph, grid, progress, tone, colours, bare, speed });
    s.settled = false;
    draw(s, performance.now(), reduced());
    wake();
    // The class is among them for the ink: a glyph in the text's colour is drawn again when that colour changes.
  }, [state, glyph, size, grid, progress, tone, colours, bare, speed, className]);

  return (
    <canvas
      ref={ref}
      // kw-signal: the tests and the lab find a signal by it; data-state says what it shows, data-glyph of what.
      className={`kw-signal flex-none${className ? ` ${className}` : ""}`}
      style={{ width: size, height: size }}
      data-state={state}
      data-glyph={glyph}
      title={title}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    />
  );
}

/** How long the check (or the cross) of something that just ended is shown: the check's own length and a breath. */
const SETTLE_MS = 2600;
/** How long the sweep of something that just changed plays. */
const CHANGED_MS = 1800;

/**
 * What a thing shows right after what was going on in it ended: `done` (or
 * `failed`) for a moment — only for an end this page has seen; a thing that
 * was through when the page opened says nothing.
 */
export function useSettled(live: boolean, failed = false): "done" | "failed" | undefined {
  const was = useRef(live);
  const [ended, setEnded] = useState<"done" | "failed" | undefined>();
  useEffect(() => {
    const before = was.current;
    was.current = live;
    if (live) return setEnded(undefined);
    if (!before) return;
    setEnded(failed ? "failed" : "done");
    const id = setTimeout(() => setEnded(undefined), SETTLE_MS);
    return () => clearTimeout(id);
    // Whether it failed is read at the moment it ends.
  }, [live]); // eslint-disable-line react-hooks/exhaustive-deps
  return live ? undefined : ended;
}

/** True for a moment after `stamp` changed (a thing's time of change, as a list reports it), and from the start with `fresh`: something made a moment ago. */
export function useChanged(stamp: string | undefined, fresh = false): boolean {
  const before = useRef(stamp);
  const [on, setOn] = useState(fresh);
  useEffect(() => {
    // The first time a stamp is known is not a change: the list had not loaded it yet.
    const changed = before.current !== undefined && stamp !== undefined && before.current !== stamp;
    before.current = stamp ?? before.current;
    if (changed) setOn(true);
  }, [stamp]);
  useEffect(() => {
    if (!on) return;
    const id = setTimeout(() => setOn(false), CHANGED_MS);
    return () => clearTimeout(id);
  }, [on, stamp]);
  return on;
}

/**
 * The signal of a thing in a list: `state` while something is going on in
 * it, a check or a cross for a moment when that ended, a sweep of light
 * when the thing was just made or changed (`changed`: its time of change;
 * `fresh`: made a moment ago), and its glyph at rest otherwise — or, with
 * no `rest`, the children. `calm` is for a list: at rest the glyph stands
 * without its tile, in the ink of the text around it, so the dark tile is
 * what says "something is going on here" and a list of things at rest is
 * quiet.
 */
export function LiveSignal({
  state,
  failed,
  rest,
  changed,
  fresh,
  calm,
  children,
  ...signal
}: {
  /** What is going on; undefined while nothing is. */
  state?: SignalState;
  /** It ended badly: the cross instead of the check. */
  failed?: boolean;
  rest?: SignalState;
  changed?: string;
  fresh?: boolean;
  calm?: boolean;
  children?: ReactNode;
} & Omit<SignalProps, "state">) {
  const ended = useSettled(!!state, failed);
  const moved = useChanged(changed, fresh);
  const going = state ?? ended ?? (moved ? "changed" : undefined);
  if (going) return <Signal {...signal} state={going} />;
  if (!rest) return <>{children}</>;
  return calm ? <Signal {...signal} state={rest} bare tone={signal.tone ?? "ink"} /> : <Signal {...signal} state={rest} />;
}

export const SIGNAL_GLYPHS = Object.keys(GLYPHS) as SignalGlyph[];
