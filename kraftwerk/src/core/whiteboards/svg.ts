import { boundsOf, colorOf, DEFAULT_FONT, endsOf, fitText, isBox, isConnector, LINE_HEIGHT, textLayout, textRoom, textWidth, type BoxElement, type ConnectorElement, type PenElement, type Point, type TextElement, type WbElement, type WhiteboardDoc } from "./doc.js";

/**
 * A whiteboard drawn as SVG — the one drawing there is: the editor shows
 * these very elements (and lays its handles over them), the glance and a
 * chat show the whole picture, the CLI writes it for an agent to look at.
 * Plain shapes and text only: no scripts, no outside files, no fonts of its
 * own, and every word of the board is escaped on the way in.
 */

export const PAPER = "#f7f6f2";
export const FONT = `system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`;
const INK = "#1f2937";

const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const n = (v: number): string => String(Math.round(v * 10) / 10);

/** Lines of text around (cx, cy), or from the left edge x when `anchor` is start. */
function textSvg(lines: string[], size: number, x: number, cy: number, fill: string, anchor: "start" | "middle", weight?: number): string {
  const lh = size * LINE_HEIGHT;
  const top = cy - (lines.length * lh) / 2;
  const spans = lines.map((l, i) => `<tspan x="${n(x)}" y="${n(top + i * lh + lh / 2)}">${esc(l) || " "}</tspan>`).join("");
  return `<text font-family="${esc(FONT)}" font-size="${n(size)}"${weight ? ` font-weight="${weight}"` : ""} fill="${fill}" text-anchor="${anchor}" dominant-baseline="central" xml:space="preserve">${spans}</text>`;
}

function boxSvg(e: BoxElement): string {
  const c = colorOf(e);
  const { x, y, w, h } = e;
  const cx = x + w / 2;
  const cy = y + h / 2;
  if (e.type === "frame") {
    const size = e.size ?? DEFAULT_FONT.frame;
    const name = e.text ? textSvg([e.text.split("\n")[0]], size, x + 2, y - (size * LINE_HEIGHT) / 2 - 4, c.ink, "start", 600) : "";
    return `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="10" fill="${c.fill}" fill-opacity="0.18" stroke="${c.line}" stroke-opacity="0.55" stroke-width="1.5" stroke-dasharray="6 5"/>${name}`;
  }
  let shape: string;
  // A sticky note is paper: no outline, a soft shadow under it. A shape is a fill and a line.
  if (e.type === "note") shape = `<rect x="${n(x + 1.5)}" y="${n(y + 3)}" width="${n(w)}" height="${n(h)}" rx="3" fill="#000" fill-opacity="0.13"/><rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="3" fill="${c.fill}"/>`;
  else if (e.type === "ellipse") shape = `<ellipse cx="${n(cx)}" cy="${n(cy)}" rx="${n(w / 2)}" ry="${n(h / 2)}" fill="${c.fill}" stroke="${c.line}" stroke-width="2"/>`;
  else if (e.type === "diamond") shape = `<polygon points="${n(cx)},${n(y)} ${n(x + w)},${n(cy)} ${n(cx)},${n(y + h)} ${n(x)},${n(cy)}" fill="${c.fill}" stroke="${c.line}" stroke-width="2" stroke-linejoin="round"/>`;
  else shape = `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="8" fill="${c.fill}" stroke="${c.line}" stroke-width="2"/>`;
  if (!e.text?.trim()) return shape;
  const room = textRoom(e);
  const fit = fitText(e.text, room.w, room.h, e.size ?? DEFAULT_FONT[e.type]);
  // The dark paper takes light words.
  return shape + textSvg(fit.lines, fit.size, cx, cy, e.color === "black" ? "#ffffff" : INK, "middle");
}

function textElSvg(e: TextElement): string {
  const { lines, size, box } = textLayout(e);
  return textSvg(lines, size, box.x, box.y + box.h / 2, colorOf(e).ink, "start");
}

function connectorSvg(e: ConnectorElement, byId: ReadonlyMap<string, WbElement>): string {
  const ends = endsOf(e, byId);
  if (!ends) return "";
  const [[x1, y1], [x2, y2]] = ends;
  const ink = colorOf(e).ink;
  const len = Math.hypot(x2 - x1, y2 - y1);
  let head = "";
  let tx = x2;
  let ty = y2;
  if (e.type === "arrow" && len > 1) {
    const ux = (x2 - x1) / len;
    const uy = (y2 - y1) / len;
    const size = Math.min(13, len);
    // The line stops inside the head, so its square end does not show past the tip.
    tx = x2 - ux * size * 0.7;
    ty = y2 - uy * size * 0.7;
    const bx = x2 - ux * size;
    const by = y2 - uy * size;
    head = `<polygon points="${n(x2)},${n(y2)} ${n(bx - uy * size * 0.42)},${n(by + ux * size * 0.42)} ${n(bx + uy * size * 0.42)},${n(by - ux * size * 0.42)}" fill="${ink}"/>`;
  }
  let label = "";
  if (e.text?.trim()) {
    const size = DEFAULT_FONT.label;
    const line = e.text.split("\n")[0];
    const w = textWidth(line, size) + 12;
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    label = `<rect x="${n(mx - w / 2)}" y="${n(my - size * 0.8)}" width="${n(w)}" height="${n(size * 1.6)}" rx="4" fill="${PAPER}"/>${textSvg([line], size, mx, my, ink, "middle")}`;
  }
  return `<line x1="${n(x1)}" y1="${n(y1)}" x2="${n(tx)}" y2="${n(ty)}" stroke="${ink}" stroke-width="2" stroke-linecap="round"${e.dashed ? ` stroke-dasharray="7 6"` : ""}/>${head}${label}`;
}

/** A stroke through its points, rounded at each: straight to the middle of a stretch, a curve around the point. */
export function penPath(points: readonly Point[]): string {
  if (points.length === 1) return `M${n(points[0][0])} ${n(points[0][1])}l0.01 0`;
  let d = `M${n(points[0][0])} ${n(points[0][1])}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i];
    const [nx, ny] = points[i + 1];
    d += `Q${n(x)} ${n(y)} ${n((x + nx) / 2)} ${n((y + ny) / 2)}`;
  }
  const last = points[points.length - 1];
  return `${d}L${n(last[0])} ${n(last[1])}`;
}

const penSvg = (e: PenElement): string => `<path d="${penPath(e.points)}" fill="none" stroke="${colorOf(e).ink}" stroke-width="${n(e.width ?? 3)}" stroke-linecap="round" stroke-linejoin="round"/>`;

/** One element's SVG (no wrapper); "" for a connector whose end is missing. */
export function elementSvg(e: WbElement, byId: ReadonlyMap<string, WbElement>): string {
  if (isBox(e)) return boxSvg(e);
  if (e.type === "text") return textElSvg(e);
  if (isConnector(e)) return connectorSvg(e, byId);
  return penSvg(e);
}

export interface SvgOptions {
  /** Room around the content, in pixels. Default: 40. */
  padding?: number;
  /** Scale the picture down to at most this many pixels wide. */
  maxWidth?: number;
  /** false leaves the paper out (a transparent picture). */
  background?: boolean;
}

/** What the picture of an empty board is: a small sheet of paper. */
const EMPTY = { x: 0, y: 0, w: 480, h: 270 };

/** The frame a picture of the board shows: everything on it and some room around. */
export function viewOf(doc: WhiteboardDoc, padding = 40): { x: number; y: number; w: number; h: number } {
  const b = boundsOf(doc);
  if (!b) return EMPTY;
  return { x: Math.floor(b.x - padding), y: Math.floor(b.y - padding), w: Math.ceil(b.w + 2 * padding), h: Math.ceil(b.h + 2 * padding) };
}

/** The whole board as one SVG document. */
export function whiteboardSvg(doc: WhiteboardDoc, opts: SvgOptions = {}): string {
  const view = viewOf(doc, opts.padding);
  const byId = new Map(doc.elements.map((e) => [e.id, e]));
  const scale = opts.maxWidth && view.w > opts.maxWidth ? opts.maxWidth / view.w : 1;
  const body = doc.elements.map((e) => elementSvg(e, byId)).join("");
  const paper = opts.background === false ? "" : `<rect x="${view.x}" y="${view.y}" width="${view.w}" height="${view.h}" fill="${PAPER}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${view.x} ${view.y} ${view.w} ${view.h}" width="${Math.round(view.w * scale)}" height="${Math.round(view.h * scale)}" role="img" aria-label="${esc(doc.title || "whiteboard")}"><title>${esc(doc.title || "whiteboard")}</title>${paper}${body}</svg>`;
}
