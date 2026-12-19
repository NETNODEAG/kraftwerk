/**
 * A whiteboard as a document: whiteboard.json, read and written by people
 * (the editor) and by agents (the file itself). A title and a list of
 * elements on an endless canvas, in pixels, x to the right and y down; the
 * list's order is the stacking order, the last on top.
 *
 *   {"title": "Launch plan", "elements": [
 *     {"id": "now",  "type": "frame", "x": 0,   "y": 0,  "w": 420, "h": 300, "text": "Now"},
 *     {"id": "a",    "type": "note",  "x": 24,  "y": 48, "text": "Pricing page", "color": "yellow"},
 *     {"id": "b",    "type": "rect",  "x": 520, "y": 60, "w": 180, "h": 80, "text": "Review", "color": "blue"},
 *     {"id": "a-b",  "type": "arrow", "from": "a", "to": "b", "text": "then"},
 *     {"id": "h",    "type": "text",  "x": 0,   "y": -60, "text": "Q1", "size": 32},
 *     {"id": "p",    "type": "pen",   "points": [[10, 10], [40, 30]]}
 *   ]}
 *
 * This module is pure (no file system, no DOM): the server, the CLI and the
 * web editor all read a board through it, and svg.ts draws from it.
 */

export const BOX_TYPES = ["note", "rect", "ellipse", "diamond", "frame"] as const;
export const CONNECTOR_TYPES = ["arrow", "line"] as const;
export const ELEMENT_TYPES = [...BOX_TYPES, "text", ...CONNECTOR_TYPES, "pen"] as const;
export type BoxType = (typeof BOX_TYPES)[number];
export type ConnectorType = (typeof CONNECTOR_TYPES)[number];
export type ElementType = (typeof ELEMENT_TYPES)[number];

export type Point = [number, number];
/** Where a connector starts or ends: an element (by its id) or a point of the canvas. */
export type End = string | Point;

/** The colours a board knows by name: a sticky note's paper, a shape's fill and line, the ink of text, lines and the pen. */
export const COLORS = {
  yellow: { fill: "#fde68a", line: "#ca8a04", ink: "#a16207" },
  orange: { fill: "#fed7aa", line: "#ea580c", ink: "#c2410c" },
  red: { fill: "#fecaca", line: "#dc2626", ink: "#b91c1c" },
  pink: { fill: "#fbcfe8", line: "#db2777", ink: "#be185d" },
  purple: { fill: "#ddd6fe", line: "#7c3aed", ink: "#6d28d9" },
  blue: { fill: "#bfdbfe", line: "#2563eb", ink: "#1d4ed8" },
  green: { fill: "#bbf7d0", line: "#16a34a", ink: "#15803d" },
  gray: { fill: "#e5e7eb", line: "#6b7280", ink: "#4b5563" },
  white: { fill: "#ffffff", line: "#9ca3af", ink: "#6b7280" },
  black: { fill: "#374151", line: "#111827", ink: "#111827" },
} as const;
export type ColorName = keyof typeof COLORS;
export const COLOR_NAMES = Object.keys(COLORS) as ColorName[];

export interface BoxElement {
  id: string;
  type: BoxType;
  x: number;
  y: number;
  w: number;
  h: number;
  /** What it says: a note's and a shape's words in its middle, a frame's name above it. */
  text?: string;
  color?: ColorName;
  /** The font size in pixels; a note or a shape shrinks it by itself when the words do not fit. */
  size?: number;
}

export interface TextElement {
  id: string;
  type: "text";
  x: number;
  y: number;
  text: string;
  size?: number;
  color?: ColorName;
  /** The width the text wraps at; without one a line is as long as it is written. */
  w?: number;
}

export interface ConnectorElement {
  id: string;
  type: ConnectorType;
  from: End;
  to: End;
  /** A label at its middle. */
  text?: string;
  color?: ColorName;
  dashed?: boolean;
}

export interface PenElement {
  id: string;
  type: "pen";
  points: Point[];
  color?: ColorName;
  /** The stroke's width in pixels. Default: 3. */
  width?: number;
}

export type WbElement = BoxElement | TextElement | ConnectorElement | PenElement;

export interface WhiteboardDoc {
  title: string;
  elements: WbElement[];
}

/** Something in the file that is not as it should be, but does not keep the board from being read. */
export interface WhiteboardWarning {
  /** The element it is about, by its id. */
  id?: string;
  message: string;
}

export const DEFAULT_SIZE: Record<BoxType, { w: number; h: number }> = {
  note: { w: 180, h: 120 },
  rect: { w: 180, h: 90 },
  ellipse: { w: 180, h: 100 },
  diamond: { w: 180, h: 120 },
  frame: { w: 480, h: 320 },
};
export const DEFAULT_COLOR: Record<ElementType, ColorName> = { note: "yellow", rect: "blue", ellipse: "green", diamond: "purple", frame: "gray", text: "black", arrow: "black", line: "black", pen: "black" };
export const DEFAULT_FONT: Record<BoxType | "text" | "label", number> = { note: 16, rect: 15, ellipse: 15, diamond: 15, frame: 14, text: 20, label: 13 };
export const MIN_FONT = 9;
export const MAX_ELEMENTS = 5000;
const MAX_TEXT = 4000;
const MAX_POINTS = 5000;
const LIMIT = 1_000_000;

export const isBox = (e: WbElement): e is BoxElement => (BOX_TYPES as readonly string[]).includes(e.type);
export const isConnector = (e: WbElement): e is ConnectorElement => e.type === "arrow" || e.type === "line";
export const colorOf = (e: WbElement): (typeof COLORS)[ColorName] => COLORS[e.color ?? DEFAULT_COLOR[e.type]];

export const newId = (): string => Math.random().toString(36).slice(2, 8).padEnd(6, "0");

/* ---------- reading ---------- */

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const KEYS: Record<ElementType, readonly string[]> = {
  note: ["id", "type", "x", "y", "w", "h", "text", "color", "size"],
  rect: ["id", "type", "x", "y", "w", "h", "text", "color", "size"],
  ellipse: ["id", "type", "x", "y", "w", "h", "text", "color", "size"],
  diamond: ["id", "type", "x", "y", "w", "h", "text", "color", "size"],
  frame: ["id", "type", "x", "y", "w", "h", "text", "color", "size"],
  text: ["id", "type", "x", "y", "w", "text", "color", "size"],
  arrow: ["id", "type", "from", "to", "text", "color", "dashed"],
  line: ["id", "type", "from", "to", "text", "color", "dashed"],
  pen: ["id", "type", "points", "color", "width"],
};

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= LIMIT;
const round = (n: number): number => Math.round(n * 10) / 10;
const isPoint = (v: unknown): v is Point => Array.isArray(v) && v.length === 2 && num(v[0]) && num(v[1]);

/**
 * whiteboard.json parsed and checked. What cannot be read (not JSON, an
 * element without a known type, a note without a position) is an error that
 * names the element; what can be put right is put right and reported as a
 * warning: a missing id is given, a missing size is the type's default, an
 * unknown colour is the type's own, an unknown key is left out.
 */
export function parseWhiteboard(raw: string): { doc: WhiteboardDoc; warnings: WhiteboardWarning[] } {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (err) {
    throw new Error(`not valid JSON: ${(err as Error).message}`);
  }
  return readWhiteboard(data);
}

/** The same check for a board that is already an object (the editor's save). */
export function readWhiteboard(data: unknown): { doc: WhiteboardDoc; warnings: WhiteboardWarning[] } {
  if (typeof data !== "object" || data === null || Array.isArray(data)) throw new Error("a whiteboard is an object with `title` and `elements`");
  const d = data as Record<string, unknown>;
  if (d.title !== undefined && typeof d.title !== "string") throw new Error("`title` must be a string");
  const list = d.elements ?? [];
  if (!Array.isArray(list)) throw new Error("`elements` must be a list");
  if (list.length > MAX_ELEMENTS) throw new Error(`too many elements (${list.length}; a board holds ${MAX_ELEMENTS} at most)`);
  const warnings: WhiteboardWarning[] = [];
  for (const k of Object.keys(d)) if (k !== "title" && k !== "elements") warnings.push({ message: `unknown key "${k}" (a whiteboard has title and elements)` });
  const seen = new Set<string>();
  const elements: WbElement[] = [];
  list.forEach((item, i) => {
    const el = readElement(item, i, seen, warnings);
    seen.add(el.id);
    elements.push(el);
  });
  // A connector's end names an element: one that is not there (or is a connector itself) cannot be drawn.
  const byId = new Map(elements.map((e) => [e.id, e]));
  for (const e of elements) {
    if (!isConnector(e)) continue;
    for (const side of ["from", "to"] as const) {
      const end = e[side];
      if (typeof end !== "string") continue;
      const target = byId.get(end);
      if (!target) warnings.push({ id: e.id, message: `${side} "${end}" names no element: the ${e.type} is not drawn` });
      else if (isConnector(target)) warnings.push({ id: e.id, message: `${side} "${end}" is a ${target.type}: a connector ends at a note, a shape, a text or a point` });
    }
  }
  return { doc: { title: (d.title as string | undefined)?.trim() ?? "", elements }, warnings };
}

function readElement(item: unknown, i: number, seen: Set<string>, warnings: WhiteboardWarning[]): WbElement {
  const at = `element ${i + 1}`;
  if (typeof item !== "object" || item === null || Array.isArray(item)) throw new Error(`${at} must be an object`);
  const r = item as Record<string, unknown>;
  const type = r.type as ElementType;
  if (typeof type !== "string" || !(ELEMENT_TYPES as readonly string[]).includes(type)) throw new Error(`${at}: unknown type ${JSON.stringify(r.type)} (one of ${ELEMENT_TYPES.join(", ")})`);
  let id: string;
  if (r.id === undefined || r.id === "") {
    do id = newId();
    while (seen.has(id));
    warnings.push({ id, message: `${at} (${type}) had no id: "${id}" was given` });
  } else {
    if (typeof r.id !== "string" || !ID_RE.test(r.id)) throw new Error(`${at}: id ${JSON.stringify(r.id)} must be letters, digits, "-", "_" or "." (64 at most)`);
    id = r.id;
    if (seen.has(id)) throw new Error(`${at}: id "${id}" is used twice`);
  }
  const where = `${at} ("${id}", ${type})`;
  for (const k of Object.keys(r)) if (!KEYS[type].includes(k)) warnings.push({ id, message: `unknown key "${k}" on a ${type} (it has ${KEYS[type].filter((x) => x !== "id" && x !== "type").join(", ")})` });

  const text = (): string | undefined => {
    if (r.text === undefined || r.text === null) return undefined;
    if (typeof r.text !== "string") throw new Error(`${where}: text must be a string`);
    if (r.text.length > MAX_TEXT) throw new Error(`${where}: text is too long (${MAX_TEXT} characters at most)`);
    return r.text;
  };
  const color = (): ColorName | undefined => {
    if (r.color === undefined || r.color === null) return undefined;
    if (typeof r.color === "string" && r.color in COLORS) return r.color as ColorName;
    warnings.push({ id, message: `unknown color ${JSON.stringify(r.color)} (one of ${COLOR_NAMES.join(", ")})` });
    return undefined;
  };
  const size = (key: "size" | "width", min: number, max: number): number | undefined => {
    const v = r[key];
    if (v === undefined || v === null) return undefined;
    if (!num(v) || v <= 0) throw new Error(`${where}: ${key} must be a positive number`);
    return Math.min(max, Math.max(min, round(v)));
  };
  const pos = (key: "x" | "y"): number => {
    if (!num(r[key])) throw new Error(`${where}: ${key} must be a number`);
    return round(r[key] as number);
  };
  const extent = (key: "w" | "h", fallback: number): number => {
    const v = r[key];
    if (v === undefined || v === null) return fallback;
    if (!num(v) || v <= 0) throw new Error(`${where}: ${key} must be a positive number`);
    return Math.max(8, round(v));
  };
  const c = color();
  const t = text();
  const tint = c ? { color: c } : {};

  if (type === "text") {
    const fs = size("size", 6, 400);
    const w = r.w === undefined || r.w === null ? undefined : extent("w", 0);
    return { id, type, x: pos("x"), y: pos("y"), text: t ?? "", ...(w ? { w } : {}), ...(fs ? { size: fs } : {}), ...tint };
  }
  if (type === "arrow" || type === "line") {
    const end = (key: "from" | "to"): End => {
      const v = r[key];
      if (typeof v === "string" && v) return v;
      if (isPoint(v)) return [round(v[0]), round(v[1])];
      throw new Error(`${where}: ${key} must be an element's id or a point [x, y]`);
    };
    if (r.dashed !== undefined && r.dashed !== null && typeof r.dashed !== "boolean") throw new Error(`${where}: dashed must be true or false`);
    return { id, type, from: end("from"), to: end("to"), ...(t ? { text: t } : {}), ...tint, ...(r.dashed ? { dashed: true } : {}) };
  }
  if (type === "pen") {
    if (!Array.isArray(r.points) || r.points.length === 0) throw new Error(`${where}: points must be a list of [x, y]`);
    if (r.points.length > MAX_POINTS) throw new Error(`${where}: too many points (${MAX_POINTS} at most)`);
    const points = r.points.map((p, n): Point => {
      if (!isPoint(p)) throw new Error(`${where}: point ${n + 1} must be [x, y]`);
      return [round(p[0]), round(p[1])];
    });
    const width = size("width", 1, 40);
    return { id, type, points, ...tint, ...(width ? { width } : {}) };
  }
  const fs = size("size", 6, 400);
  return { id, type, x: pos("x"), y: pos("y"), w: extent("w", DEFAULT_SIZE[type].w), h: extent("h", DEFAULT_SIZE[type].h), ...(t ? { text: t } : {}), ...tint, ...(fs ? { size: fs } : {}) };
}

/** The file as it is written: one element a line, so a change reads as one line in a diff and an agent can edit one. */
export function serializeWhiteboard(doc: WhiteboardDoc): string {
  const lines = doc.elements.map((e) => `    ${JSON.stringify(e)}`);
  return `{\n  "title": ${JSON.stringify(doc.title)},\n  "elements": [${lines.length ? `\n${lines.join(",\n")}\n  ` : ""}]\n}\n`;
}

/** What a new board starts with: nothing but its name. */
export const starterWhiteboard = (title: string): WhiteboardDoc => ({ title, elements: [] });

/* ---------- text ---------- */

export const LINE_HEIGHT = 1.3;

/** How wide a character is, in ems, in a common sans-serif: an estimate, the same wherever the board is drawn. */
function charEm(ch: string): number {
  if (ch === " ") return 0.28;
  if (/[ijl.,:;'|!]/.test(ch)) return 0.27;
  if (/[ftrI()[\]{}"*\-/\\]/.test(ch)) return 0.36;
  if (/[mwMW@%]/.test(ch)) return 0.86;
  if (/[A-Z]/.test(ch)) return 0.67;
  if (/[0-9]/.test(ch)) return 0.57;
  // Wide scripts and emoji take a whole em.
  if (ch.codePointAt(0)! > 0x2e7f) return 1;
  return 0.54;
}

export const textWidth = (text: string, size: number): number => {
  let em = 0;
  for (const ch of text) em += charEm(ch);
  return em * size;
};

/** The text broken into lines no wider than `max` (written line breaks are kept; a word longer than a line is cut). */
export function wrapText(text: string, max: number, size: number): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    if (!Number.isFinite(max) || max <= 0) {
      out.push(para);
      continue;
    }
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (textWidth(next, size) <= max) {
        line = next;
        continue;
      }
      if (line) out.push(line);
      // A word wider than the line by itself: cut where it stops fitting.
      let rest = word;
      while (textWidth(rest, size) > max && [...rest].length > 1) {
        const chars = [...rest];
        let n = 1;
        while (n < chars.length && textWidth(chars.slice(0, n + 1).join(""), size) <= max) n++;
        out.push(chars.slice(0, n).join(""));
        rest = chars.slice(n).join("");
      }
      line = rest;
    }
    out.push(line);
  }
  return out;
}

export interface FittedText {
  size: number;
  lines: string[];
}

/** A box's words at the largest size, from its own down to MIN_FONT, at which they fit into w × h. */
export function fitText(text: string, w: number, h: number, size: number): FittedText {
  let s = size;
  for (;;) {
    const lines = wrapText(text, w, s);
    if (lines.length * s * LINE_HEIGHT <= h || s <= MIN_FONT) return { size: s, lines };
    s = Math.max(MIN_FONT, s - 1);
  }
}

/** The room a box leaves its words: what is inside its outline. */
export function textRoom(e: BoxElement): { w: number; h: number } {
  if (e.type === "ellipse") return { w: e.w * 0.7, h: e.h * 0.7 };
  if (e.type === "diamond") return { w: e.w * 0.5, h: e.h * 0.5 };
  return { w: Math.max(8, e.w - 20), h: Math.max(8, e.h - 16) };
}

/* ---------- geometry ---------- */

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const fontOf = (e: BoxElement | TextElement): number => e.size ?? DEFAULT_FONT[e.type];

/** A text element's lines and the box they take. */
export function textLayout(e: TextElement): { lines: string[]; size: number; box: Box } {
  const size = fontOf(e);
  const lines = wrapText(e.text || " ", e.w ?? Infinity, size);
  const w = e.w ?? Math.max(8, ...lines.map((l) => textWidth(l, size)));
  return { lines, size, box: { x: e.x, y: e.y, w, h: Math.max(1, lines.length) * size * LINE_HEIGHT } };
}

/** The box an element takes on the canvas; a connector's needs the elements it joins (`byId`), and is null while one is missing. */
export function boxOf(e: WbElement, byId?: ReadonlyMap<string, WbElement>): Box | null {
  if (isBox(e)) return { x: e.x, y: e.y, w: e.w, h: e.h };
  if (e.type === "text") return textLayout(e).box;
  if (e.type === "pen") return span(e.points, (e.width ?? 3) / 2);
  const ends = endsOf(e, byId ?? new Map());
  return ends ? span(ends, 2) : null;
}

function span(points: readonly Point[], pad: number): Box {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of points) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  return { x: x0 - pad, y: y0 - pad, w: x1 - x0 + 2 * pad, h: y1 - y0 + 2 * pad };
}

const center = (b: Box): Point => [b.x + b.w / 2, b.y + b.h / 2];

/** Where the line from a box's middle towards `to` leaves its outline, `gap` pixels further out. */
function edge(e: WbElement, b: Box, to: Point, gap: number): Point {
  const [cx, cy] = center(b);
  const dx = to[0] - cx;
  const dy = to[1] - cy;
  const len = Math.hypot(dx, dy);
  if (len < 0.001) return [cx, cy];
  const hw = b.w / 2;
  const hh = b.h / 2;
  let t: number;
  if (e.type === "ellipse") t = 1 / Math.hypot(dx / hw, dy / hh);
  else if (e.type === "diamond") t = 1 / (Math.abs(dx) / hw + Math.abs(dy) / hh);
  else t = Math.min(dx === 0 ? Infinity : hw / Math.abs(dx), dy === 0 ? Infinity : hh / Math.abs(dy));
  // Never past the other end: two things that touch are joined at their outlines.
  const reach = Math.min(1, t + gap / len);
  return [cx + dx * reach, cy + dy * reach];
}

/** A connector's two ends on the canvas: at a point as written, at an element on its outline facing the other end. Null while an element it names is missing. */
export function endsOf(c: ConnectorElement, byId: ReadonlyMap<string, WbElement>, gap = 6): [Point, Point] | null {
  const target = (end: End): { el: WbElement; box: Box } | Point | null => {
    if (typeof end !== "string") return end;
    const el = byId.get(end);
    if (!el || isConnector(el)) return null;
    const box = boxOf(el);
    return box ? { el, box } : null;
  };
  const a = target(c.from);
  const b = target(c.to);
  if (!a || !b) return null;
  const mid = (t: { el: WbElement; box: Box } | Point): Point => (Array.isArray(t) ? t : center(t.box));
  const p1 = Array.isArray(a) ? a : edge(a.el, a.box, mid(b), gap);
  const p2 = Array.isArray(b) ? b : edge(b.el, b.box, mid(a), gap);
  return [p1, p2];
}

/** The box around everything on the board; null for an empty one. */
export function boundsOf(doc: WhiteboardDoc): Box | null {
  const byId = new Map(doc.elements.map((e) => [e.id, e]));
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const e of doc.elements) {
    const b = boxOf(e, byId);
    if (!b) continue;
    // A frame's name stands above it.
    const top = e.type === "frame" && e.text ? b.y - fontOf(e) * LINE_HEIGHT - 4 : b.y;
    x0 = Math.min(x0, b.x);
    y0 = Math.min(y0, top);
    x1 = Math.max(x1, b.x + b.w);
    y1 = Math.max(y1, b.y + b.h);
  }
  return Number.isFinite(x0) ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

/** A free spot for something new: right of everything that is there, at its top (0, 0 on an empty board). */
export function freeSpot(doc: WhiteboardDoc): Point {
  const b = boundsOf(doc);
  return b ? [Math.round(b.x + b.w + 40), Math.round(b.y)] : [0, 0];
}

/** What a board holds, in words: "3 notes, 2 shapes, 1 arrow". */
export function describeElements(doc: WhiteboardDoc): string {
  const n = (types: readonly string[]) => doc.elements.filter((e) => types.includes(e.type)).length;
  const parts: [number, string][] = [
    [n(["note"]), "note"],
    [n(["rect", "ellipse", "diamond"]), "shape"],
    [n(["text"]), "text"],
    [n(["frame"]), "frame"],
    [n(["arrow", "line"]), "connector"],
    [n(["pen"]), "drawing"],
  ];
  return parts.filter(([c]) => c > 0).map(([c, w]) => `${c} ${w}${c === 1 ? "" : "s"}`).join(", ") || "empty";
}
