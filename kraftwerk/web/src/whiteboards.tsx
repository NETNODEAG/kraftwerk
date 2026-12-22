import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { api, failure, useApi, withBase } from "./api";
import { fmtAgo, Icon, Link, navigate } from "./shared";
import { FocusFrame, useFocusChat } from "./focus-page";
import { Button, cn, EmptyState, Field, FieldRow, FormStack, Hint, IconButton, ListRow, Loading, MenuItem, MenuSep, Notice, Page, Panel, Popover, SideHead, SideList, SideNote, TextArea, TextField, Title } from "./ui";
import type { WhiteboardDetail } from "./types";
import { t, tr } from "./i18n";
import {
  boundsOf,
  boxOf,
  COLOR_NAMES,
  COLORS,
  DEFAULT_COLOR,
  DEFAULT_FONT,
  DEFAULT_SIZE,
  endsOf,
  fitText,
  isBox,
  isConnector,
  LINE_HEIGHT,
  newId,
  textLayout,
  textRoom,
  type Box,
  type BoxType,
  type ColorName,
  type ConnectorType,
  type End,
  type Point,
  type WbElement,
  type WhiteboardDoc,
} from "../../src/core/whiteboards/doc";
import { elementSvg, FONT, PAPER, penPath, whiteboardSvg } from "../../src/core/whiteboards/svg";
import { mergeWhiteboards } from "../../src/core/whiteboards/merge";

/**
 * Whiteboards in the browser. The list is the side column; a board opens on
 * the whole page as the canvas: sticky notes, shapes, frames, text, arrows
 * and the pen, moved and sized where they stand, with the board's chat
 * beside it. The picture is the one svg.ts draws — the editor lays its
 * handles over it — and whiteboard.json stays the truth: every change is
 * saved a moment later, and what an agent (or another window) writes
 * meanwhile shows up within seconds, merged element by element.
 *
 * Routes: #/whiteboards, #/whiteboards/new, #/whiteboards/<name>, and the
 * same under #/projects/<slug>/.
 */

export interface WhiteboardAt {
  project?: string;
  name: string;
}

const enc = encodeURIComponent;
const queryOf = (project?: string): Record<string, string> | undefined => (project ? { project } : undefined);
export const whiteboardHref = (at: WhiteboardAt): string => (at.project ? `/projects/${enc(at.project)}/whiteboards/${enc(at.name)}` : `/whiteboards/${enc(at.name)}`);
const exportHref = (at: WhiteboardAt, format: "svg" | "png"): string => withBase(`/api/whiteboards/${enc(at.name)}/export?format=${format}${at.project ? `&project=${enc(at.project)}` : ""}`);
/** A board's list key: what its chat is paired with (`about.ts`). */
const whiteboardKey = (at: WhiteboardAt): string => `whiteboards:${at.project ?? ""}:${at.name}`;

/* ---------- the list ---------- */

export function WhiteboardsScreen({ seg, project }: { seg: string[]; project?: string }) {
  const name = seg[0] && seg[0] !== "new" ? decodeURIComponent(seg[0]) : undefined;
  const creating = seg[0] === "new";
  const data = useApi("whiteboards.list", project ? { query: { project } } : {}, { interval: 10_000 });
  const boards = data?.whiteboards ?? [];
  const base = project ? `/projects/${enc(project)}/whiteboards` : "/whiteboards";
  const at = (n: string): WhiteboardAt => ({ ...(project ? { project } : {}), name: n });
  // `whiteboard:<name>` links to #/whiteboards/<name>; a project's board of that name opens where it lives.
  const lookElsewhere = !project && !!name && !!data?.enabled && !boards.some((d) => d.name === name);
  const all = useApi("whiteboards.list", lookElsewhere ? { query: { all: "1" } } : null, { interval: 60_000 });
  const elsewhere = lookElsewhere ? all?.whiteboards.find((d) => d.name === name && d.project) : undefined;
  useEffect(() => {
    if (elsewhere?.project) navigate(whiteboardHref({ project: elsewhere.project, name: elsewhere.name }), { replace: true });
  }, [elsewhere?.project, elsewhere?.name]);
  if (elsewhere) return <EmptyState icon="draw">{t("Opening the whiteboard…")}</EmptyState>;

  // An open board is in focus mode: the canvas with its chat beside it, the list of boards one step back.
  if (name && data?.enabled && !data.error) return <WhiteboardEditor key={`${project ?? ""}/${name}`} {...at(name)} />;

  let main: ReactNode;
  if (data && !data.enabled)
    main = (
      <EmptyState icon="draw">
        {data.error && !/are off/.test(data.error) ? (
          <span className="text-bad">{data.error}</span>
        ) : (
          tr("Whiteboards are off. Turn them on in <1>settings</1> or add a <2>whiteboards:</2> block to kraftwerk.yml.", null, <a href="#/settings" />, <code />)
        )}
      </EmptyState>
    );
  else if (!data) main = <Loading />;
  else if (data.error)
    main = (
      <EmptyState icon="draw">
        <span className="text-bad">{data.error}</span>
      </EmptyState>
    );
  else if (creating) main = <NewWhiteboard root={data.root} project={project} />;
  else
    main = (
      <EmptyState
        icon="draw"
        action={
          <Button variant="primary" icon="add" href={`${base}/new`}>
            {t("New whiteboard")}
          </Button>
        }
      >
        {project ? t("The project's whiteboards: a free canvas of notes, shapes and arrows, each a folder with a whiteboard.json.") : t("Workspace whiteboards: canvases that belong to no project. A project's whiteboards live with the project.")}
      </EmptyState>
    );

  return (
    <div className="runs-screen">
      <aside className="runs-side">
        <SideHead
          title={project ? `${project} · ${t("whiteboards")}` : t("Whiteboards")}
          count={data?.enabled ? boards.length : undefined}
          action={
            data?.enabled && (
              <Button size="sm" variant="quiet" icon="add" href={`${base}/new`}>
                {t("New")}
              </Button>
            )
          }
        />
        <SideList label={t("Whiteboards")}>
          {boards.map((d) => (
            <ListRow
              key={d.name}
              href={whiteboardHref(at(d.name))}
              active={d.name === name}
              size="sm"
              leading={<Icon name="draw" className="ms-sm" />}
              title={d.title}
              sub={d.error ? t("Unreadable whiteboard.json") : d.holds}
              subTone={d.error ? "bad" : "plain"}
              meta={d.updatedAt && <span title={d.updatedAt}>{fmtAgo(d.updatedAt)}</span>}
            />
          ))}
          {data && !data.enabled && <SideNote>{data.error}</SideNote>}
          {data?.enabled && boards.length === 0 && <SideNote>{project ? t("No whiteboards yet") : t("No workspace whiteboards yet")}</SideNote>}
        </SideList>
      </aside>
      <div className="runs-main">{main}</div>
    </div>
  );
}

function NewWhiteboard({ root, project }: { root?: string; project?: string }) {
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const create = async () => {
    const name = title.trim();
    if (!name || busy) return;
    setBusy(true);
    setError("");
    const r = await api.request("whiteboards.create", { body: { title: name, ...(project ? { project } : {}) } });
    setBusy(false);
    if (!r.ok) return setError(failure(r));
    navigate(whiteboardHref({ ...(project ? { project } : {}), name: r.data.name }), { replace: true });
  };
  return (
    <Page>
      <div className="flex items-center gap-3">
        <Icon name="draw" className="text-[26px] text-fg-2" />
        <Title>{t("New whiteboard")}</Title>
      </div>
      <Panel>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <FormStack className="max-w-[680px]">
            <Field label={t("Title")}>
              <TextField value={title} aria-label={t("Whiteboard title")} autoFocus placeholder={t("e.g. Launch plan")} onChange={(e) => setTitle(e.target.value)} />
            </Field>
            <FieldRow>
              <Button variant="primary" type="submit" icon="add" busy={busy} disabled={!title.trim() || busy}>
                {t("Create whiteboard")}
              </Button>
              <Button variant="quiet" href={project ? `/projects/${enc(project)}/whiteboards` : "/whiteboards"}>
                {t("Cancel")}
              </Button>
              {error && <span className="text-sm text-bad">{error}</span>}
            </FieldRow>
            <Hint>
              {project
                ? tr("One folder under the project's <1>whiteboards/</1> with a whiteboard.json; it starts empty, and an agent can put the first notes on it from the chat beside it.", null, <code />)
                : tr("One folder under <1/> with a whiteboard.json; it starts empty, and an agent can put the first notes on it from the chat beside it.", null, <code title={root}>{root ?? t("the whiteboards root")}</code>)}
            </Hint>
          </FormStack>
        </form>
      </Panel>
    </Page>
  );
}

/* ---------- the canvas ---------- */

type Tool = "select" | "hand" | BoxType | "text" | ConnectorType | "pen";

const TOOLS: { id: Tool; icon: string; label: string; key: string }[] = [
  { id: "select", icon: "arrow_selector_tool", label: t("Select and move"), key: "v" },
  { id: "hand", icon: "pan_tool", label: t("Move the canvas"), key: "h" },
  { id: "note", icon: "sticky_note_2", label: t("Sticky note"), key: "n" },
  { id: "text", icon: "title", label: t("Text"), key: "t" },
  { id: "rect", icon: "rectangle", label: t("Rectangle"), key: "r" },
  { id: "ellipse", icon: "circle", label: t("Ellipse"), key: "o" },
  { id: "diamond", icon: "diamond", label: t("Diamond"), key: "d" },
  { id: "frame", icon: "crop_free", label: t("Frame: a named area"), key: "f" },
  { id: "arrow", icon: "arrow_right_alt", label: t("Arrow"), key: "a" },
  { id: "line", icon: "horizontal_rule", label: t("Line"), key: "l" },
  { id: "pen", icon: "draw", label: t("Pen"), key: "p" },
];

interface View {
  /** Screen = world × k + (tx, ty). */
  k: number;
  tx: number;
  ty: number;
}

type Corner = "nw" | "ne" | "sw" | "se" | "e";

type Drag =
  | { kind: "pan"; sx: number; sy: number; view: View }
  | { kind: "move"; start: Point; orig: Map<string, WbElement>; moved: boolean }
  | { kind: "resize"; id: string; corner: Corner; orig: WbElement; moved: boolean }
  | { kind: "end"; id: string; side: "from" | "to"; moved: boolean }
  | { kind: "marquee"; start: Point; cur: Point; add: string[] }
  | { kind: "create"; type: BoxType | "text"; start: Point; cur: Point }
  | { kind: "connect"; type: ConnectorType; from: End; cur: Point }
  | { kind: "pen"; points: Point[] };

const r0 = (n: number): number => Math.round(n);
const r1 = (n: number): number => Math.round(n * 10) / 10;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const inside = (b: Box, [x, y]: Point): boolean => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
const overlaps = (a: Box, b: Box): boolean => a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y;
const contains = (outer: Box, b: Box): boolean => b.x >= outer.x && b.y >= outer.y && b.x + b.w <= outer.x + outer.w && b.y + b.h <= outer.y + outer.h;
const rectOf = (a: Point, b: Point): Box => ({ x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(a[0] - b[0]), h: Math.abs(a[1] - b[1]) });

/** An element moved by (dx, dy): a box and a text by their corner, a stroke by its points, a connector by the ends that are points. */
function shifted(e: WbElement, dx: number, dy: number): WbElement {
  if (isConnector(e)) {
    const end = (v: End): End => (typeof v === "string" ? v : [r0(v[0] + dx), r0(v[1] + dy)]);
    return { ...e, from: end(e.from), to: end(e.to) };
  }
  if (e.type === "pen") return { ...e, points: e.points.map(([x, y]): Point => [r1(x + dx), r1(y + dy)]) };
  return { ...e, x: r0(e.x + dx), y: r0(e.y + dy) };
}

/** Copies with ids of their own, moved by (dx, dy); a connector between two of them joins the copies. */
function copiesOf(els: WbElement[], dx: number, dy: number): WbElement[] {
  const ids = new Map(els.map((e) => [e.id, newId()]));
  return els.map((e) => {
    const moved = shifted(e, dx, dy);
    if (isConnector(moved)) {
      const end = (v: End): End => (typeof v === "string" ? (ids.get(v) ?? v) : v);
      return { ...moved, id: ids.get(e.id)!, from: end(moved.from), to: end(moved.to) };
    }
    return { ...moved, id: ids.get(e.id)! };
  });
}

/** What was copied last, in this page: pasted onto any board. */
let clipboard: WbElement[] = [];

const SWATCH: Record<ColorName, string> = Object.fromEntries(COLOR_NAMES.map((c) => [c, c === "black" ? COLORS.black.line : c === "white" ? "#ffffff" : COLORS[c].fill])) as Record<ColorName, string>;

function WhiteboardEditor({ project, name }: WhiteboardAt) {
  const at: WhiteboardAt = { project, name };
  const query = queryOf(project);
  const detail = useApi("whiteboards.get", { name, query }, { interval: 3000 });
  const chat = useFocusChat(whiteboardKey(at));

  const [doc, setDocState] = useState<WhiteboardDoc | null>(null);
  const docRef = useRef<WhiteboardDoc | null>(null);
  /** The board as last read from or written to the server: what a merge compares against. */
  const baseRef = useRef<WhiteboardDoc | null>(null);
  const seen = useRef<string | undefined>(undefined);
  const detailRef = useRef(detail);
  detailRef.current = detail;
  /** The read of the board this editor held when its last save landed: older than what it wrote, never to be taken for news. */
  const outdated = useRef<unknown>(null);
  /** Counts the changes made here: a save that answers an older count leaves the board unsaved. */
  const rev = useRef(0);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [error, setError] = useState("");
  const past = useRef<WhiteboardDoc[]>([]);
  const future = useRef<WhiteboardDoc[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [tool, setTool] = useState<Tool>("select");
  const [sel, setSel] = useState<string[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [view, setView] = useState<View>({ k: 1, tx: 0, ty: 0 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [drag, setDragState] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const setDrag = (d: Drag | null) => {
    dragRef.current = d;
    setDragState(d);
  };
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [notice, setNotice] = useState("");
  const [source, setSource] = useState<string | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const space = useRef(false);
  /** The first look shows all of the board: nothing is drawn (or taken hold of) before the view is there. */
  const [ready, setReady] = useState(false);

  const setDoc = (next: WhiteboardDoc) => {
    docRef.current = next;
    setDocState(next);
  };

  /* ----- the server's board and this one ----- */

  // The server's board becomes this one while nothing is unsaved here; a change made elsewhere (an agent, the CLI) shows up on the next poll.
  // "Changed" is "another time than the one this editor has", never "a later one": a file's time may lie ahead of the clock.
  useEffect(() => {
    if (!detail || detail.error) return;
    if (detail === outdated.current || detail.updatedAt === seen.current) return;
    if (dirty || savingRef.current || dragRef.current || editing) return; // the save merges
    if (seen.current) forgetSteps();
    seen.current = detail.updatedAt;
    baseRef.current = detail.doc;
    setDoc(detail.doc);
    setSel((s) => s.filter((id) => detail.doc.elements.some((e) => e.id === id)));
  }, [detail, dirty, editing]);

  const flush = useCallback(async () => {
    if (savingRef.current || !docRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError("");
    let sentRev = rev.current;
    const mine = docRef.current;
    let r = await api.request("whiteboards.save", { name, query, body: { title: mine.title, elements: mine.elements, ...(seen.current ? { base: seen.current } : {}) } });
    if (!r.ok && r.status === 409) {
      // Changed elsewhere since it was read here: take theirs, put this editor's changes on top, save again.
      const fresh = await api.call("whiteboards.get", { name, query }).catch(() => null);
      if (fresh && !fresh.error && baseRef.current && docRef.current) {
        const merged = mergeWhiteboards(baseRef.current, docRef.current, fresh.doc);
        baseRef.current = fresh.doc;
        seen.current = fresh.updatedAt;
        past.current = [];
        future.current = [];
        setDoc(merged);
        sentRev = ++rev.current;
        r = await api.request("whiteboards.save", { name, query, body: { title: merged.title, elements: merged.elements, ...(fresh.updatedAt ? { base: fresh.updatedAt } : {}) } });
      }
    }
    savingRef.current = false;
    setSaving(false);
    if (!r.ok) {
      setError(r.status === 409 ? t("The whiteboard changed elsewhere while saving; it is saved with your next change") : failure(r));
      return;
    }
    seen.current = r.data.updatedAt;
    baseRef.current = r.data.doc;
    outdated.current = detailRef.current;
    if (rev.current === sentRev) setDirty(false);
    else schedule();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, project]);

  const schedule = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), 500);
  }, [flush]);

  // Leaving the page with something unsaved: save it now.
  useEffect(
    () => () => {
      if (timer.current) {
        clearTimeout(timer.current);
        void flush();
      }
    },
    [flush],
  );

  /** A change made here. `record: false` adds to the step under way (a drag, typing) instead of starting a new one to undo. */
  const apply = (next: WhiteboardDoc, opts: { record?: boolean } = {}) => {
    const cur = docRef.current;
    if (!cur) return;
    if (opts.record !== false) {
      past.current.push(cur);
      if (past.current.length > 100) past.current.shift();
      future.current = [];
    }
    setDoc(next);
    rev.current++;
    setDirty(true);
    schedule();
  };
  const change = (fn: (els: WbElement[]) => WbElement[], opts?: { record?: boolean }) => {
    const cur = docRef.current;
    if (cur) apply({ ...cur, elements: fn(cur.elements) }, opts);
  };
  const patch = (id: string, fields: Partial<WbElement>, opts?: { record?: boolean }) => change((els) => els.map((e) => (e.id === id ? ({ ...e, ...fields } as WbElement) : e)), opts);
  /** A step back or forward lands on the board as it was — without a text that had no words yet. */
  const travel = (from: WhiteboardDoc[], to: WhiteboardDoc[]) => {
    const step = from.pop();
    const cur = docRef.current;
    if (!step || !cur) return;
    to.push(cur);
    const next = { ...step, elements: step.elements.filter((e) => !(e.type === "text" && !e.text.trim())) };
    setDoc(next);
    rev.current++;
    setDirty(true);
    schedule();
    setSel((s) => s.filter((id) => next.elements.some((e) => e.id === id)));
  };
  const undo = () => travel(past.current, future.current);
  const redo = () => travel(future.current, past.current);
  /** The steps to undo are this editor's own: once somebody else's change is on the board, going back would take theirs away too. */
  const forgetSteps = () => {
    past.current = [];
    future.current = [];
  };

  /* ----- the view ----- */

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [doc === null]);

  const fit = useCallback(() => {
    const d = docRef.current;
    const el = wrap.current;
    if (!d || !el) return;
    const w = el.clientWidth;
    const h = el.clientHeight;
    const b = boundsOf(d);
    if (!b) return setView({ k: 1, tx: r0(w / 2 - 240), ty: r0(h / 2 - 135) });
    const k = clamp(Math.min((w - 96) / Math.max(1, b.w), (h - 96) / Math.max(1, b.h)), 0.1, 1);
    setView({ k, tx: r0(w / 2 - (b.x + b.w / 2) * k), ty: r0(h / 2 - (b.y + b.h / 2) * k) });
  }, []);

  // The first look at a board shows all of it.
  useEffect(() => {
    if (ready || !doc || !size.w || !size.h) return;
    fit();
    setReady(true);
  }, [ready, doc, size.w, size.h, fit]);

  const zoomAt = (cx: number, cy: number, factor: number) =>
    setView((v) => {
      const k = clamp(v.k * factor, 0.1, 4);
      return { k, tx: cx - ((cx - v.tx) * k) / v.k, ty: cy - ((cy - v.ty) * k) / v.k };
    });

  // The wheel moves the canvas; with ⌘ or ctrl (a pinch on a trackpad) it zooms where the pointer is.
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if ((e.target as Element).closest("textarea, input")) return;
      e.preventDefault();
      // The picture's own corner (inside the canvas's border): where the view's (0, 0) is.
      const r = (svg.current ?? el).getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.01));
      else setView((v) => ({ ...v, tx: v.tx - e.deltaX, ty: v.ty - e.deltaY }));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [doc === null]);

  const worldOf = (e: { clientX: number; clientY: number }): Point => {
    const r = (svg.current ?? wrap.current!).getBoundingClientRect();
    const v = viewRef.current;
    return [(e.clientX - r.left - v.tx) / v.k, (e.clientY - r.top - v.ty) / v.k];
  };

  /* ----- what is where ----- */

  const els = doc?.elements ?? [];
  const byId = useMemo(() => new Map(els.map((e) => [e.id, e])), [els]);
  const selected = els.filter((e) => sel.includes(e.id));

  /** The topmost note, shape or text at a point: what a connector's end lands on. */
  const targetAt = (p: Point, not?: string): WbElement | undefined => {
    const list = docRef.current?.elements ?? [];
    for (let i = list.length - 1; i >= 0; i--) {
      const e = list[i];
      if (e.id === not || isConnector(e) || e.type === "pen" || e.type === "frame") continue;
      const b = boxOf(e);
      if (b && inside(b, p)) return e;
    }
    return undefined;
  };

  /** The topmost element at a point, as the pointer finds it: a box by its area, a frame by its edge and name, a line by its stroke. */
  const hitAt = (p: Point): WbElement | undefined => {
    const list = docRef.current?.elements ?? [];
    const near = 8 / viewRef.current.k;
    const toSegment = (a: Point, b: Point): number => {
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const len = dx * dx + dy * dy;
      const u = len ? clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len, 0, 1) : 0;
      return Math.hypot(p[0] - (a[0] + u * dx), p[1] - (a[1] + u * dy));
    };
    for (let i = list.length - 1; i >= 0; i--) {
      const e = list[i];
      if (isConnector(e)) {
        const ends = endsOf(e, byId);
        if (ends && toSegment(ends[0], ends[1]) <= near) return e;
      } else if (e.type === "pen") {
        if (e.points.some((pt, n) => toSegment(pt, e.points[Math.min(n + 1, e.points.length - 1)]) <= near)) return e;
      } else if (e.type === "frame") {
        const fs = e.size ?? DEFAULT_FONT.frame;
        const outer = { x: e.x - near, y: e.y - near, w: e.w + 2 * near, h: e.h + 2 * near };
        const inner = { x: e.x + near, y: e.y + near, w: e.w - 2 * near, h: e.h - 2 * near };
        if ((inside(outer, p) && !inside(inner, p)) || inside({ x: e.x, y: e.y - fs * LINE_HEIGHT - 6, w: Math.min(e.w, 260), h: fs * LINE_HEIGHT + 6 }, p)) return e;
      } else {
        const b = boxOf(e);
        if (b && inside(b, p)) return e;
      }
    }
    return undefined;
  };

  /* ----- pointer ----- */

  const startEdit = (id: string) => {
    setSel([id]);
    setEditing(id);
    setTool("select");
  };

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!docRef.current || (e.button !== 0 && e.button !== 1)) return;
    wrap.current?.focus({ preventScroll: true });
    const target = e.target as Element;
    const p = worldOf(e);
    const capture = () => svg.current?.setPointerCapture(e.pointerId);
    if (e.button === 1 || tool === "hand" || space.current) {
      capture();
      return setDrag({ kind: "pan", sx: e.clientX, sy: e.clientY, view: viewRef.current });
    }
    if (tool === "select") {
      const handle = target.closest("[data-handle]")?.getAttribute("data-handle");
      const only = sel.length === 1 ? byId.get(sel[0]) : undefined;
      if (handle && only) {
        capture();
        if (handle === "from" || handle === "to") return setDrag({ kind: "end", id: only.id, side: handle, moved: false });
        return setDrag({ kind: "resize", id: only.id, corner: handle as Corner, orig: only, moved: false });
      }
      const hit = target.closest("[data-hit]")?.getAttribute("data-hit");
      if (hit) {
        let next = sel;
        if (e.shiftKey) {
          next = sel.includes(hit) ? sel.filter((x) => x !== hit) : [...sel, hit];
          setSel(next);
          if (!next.includes(hit)) return;
        } else if (!sel.includes(hit)) {
          next = [hit];
          setSel(next);
        }
        // A frame takes along what stands in it.
        const moving = new Map<string, WbElement>();
        const list = docRef.current.elements;
        for (const el of list) if (next.includes(el.id)) moving.set(el.id, el);
        for (const f of [...moving.values()]) {
          if (f.type !== "frame") continue;
          const fb = boxOf(f)!;
          for (const el of list) {
            if (moving.has(el.id) || isConnector(el)) continue;
            const b = boxOf(el);
            if (b && inside(fb, [b.x + b.w / 2, b.y + b.h / 2])) moving.set(el.id, el);
          }
        }
        capture();
        return setDrag({ kind: "move", start: p, orig: moving, moved: false });
      }
      capture();
      if (!e.shiftKey) setSel([]);
      return setDrag({ kind: "marquee", start: p, cur: p, add: e.shiftKey ? sel : [] });
    }
    capture();
    if (tool === "arrow" || tool === "line") {
      const from = targetAt(p);
      return setDrag({ kind: "connect", type: tool, from: from ? from.id : [r0(p[0]), r0(p[1])], cur: p });
    }
    if (tool === "pen") return setDrag({ kind: "pen", points: [[r1(p[0]), r1(p[1])]] });
    setDrag({ kind: "create", type: tool, start: p, cur: p });
  };

  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const p = worldOf(e);
    if (d.kind === "pan") return setView({ ...d.view, tx: d.view.tx + e.clientX - d.sx, ty: d.view.ty + e.clientY - d.sy });
    if (d.kind === "move") {
      const dx = p[0] - d.start[0];
      const dy = p[1] - d.start[1];
      if (!d.moved && Math.hypot(dx, dy) * viewRef.current.k < 3) return;
      const first = !d.moved;
      d.moved = true;
      return change((list) => list.map((el) => (d.orig.has(el.id) ? shifted(d.orig.get(el.id)!, dx, dy) : el)), { record: first });
    }
    if (d.kind === "resize") {
      const o = d.orig;
      const first = !d.moved;
      d.moved = true;
      if (o.type === "text") return patch(o.id, { w: Math.max(40, r0(p[0] - o.x)) }, { record: first });
      if (!isBox(o)) return;
      const right = o.x + o.w;
      const bottom = o.y + o.h;
      const west = d.corner === "nw" || d.corner === "sw";
      const north = d.corner === "nw" || d.corner === "ne";
      const x = west ? Math.min(p[0], right - 24) : o.x;
      const y = north ? Math.min(p[1], bottom - 24) : o.y;
      const w = west ? right - x : Math.max(24, p[0] - o.x);
      const h = north ? bottom - y : Math.max(24, p[1] - o.y);
      return patch(o.id, { x: r0(x), y: r0(y), w: r0(w), h: r0(h) }, { record: first });
    }
    if (d.kind === "end") {
      const first = !d.moved;
      d.moved = true;
      return patch(d.id, { [d.side]: [r0(p[0]), r0(p[1])] } as Partial<WbElement>, { record: first });
    }
    if (d.kind === "marquee" || d.kind === "create" || d.kind === "connect") return setDrag({ ...d, cur: p });
    if (d.kind === "pen") {
      const last = d.points[d.points.length - 1];
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) * viewRef.current.k < 2.5) return;
      return setDrag({ kind: "pen", points: [...d.points, [r1(p[0]), r1(p[1])]] });
    }
  };

  const onPointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    const d = dragRef.current;
    if (!d) return;
    setDrag(null);
    svg.current?.releasePointerCapture(e.pointerId);
    const p = worldOf(e);
    const k = viewRef.current.k;
    if (d.kind === "end" && d.moved) {
      // An end let go over a note or a shape holds on to it.
      const over = targetAt(p, d.id);
      const other = byId.get(d.id);
      const otherEnd = other && isConnector(other) ? other[d.side === "from" ? "to" : "from"] : undefined;
      if (over && over.id !== otherEnd) patch(d.id, { [d.side]: over.id } as Partial<WbElement>, { record: false });
      return;
    }
    if (d.kind === "marquee") {
      const box = rectOf(d.start, p);
      if (box.w * k < 3 && box.h * k < 3) return;
      const list = docRef.current?.elements ?? [];
      const ids = list.filter((el) => {
        const b = boxOf(el, byId);
        return !!b && (el.type === "frame" ? contains(box, b) : overlaps(box, b));
      }).map((el) => el.id);
      return setSel([...new Set([...d.add, ...ids])]);
    }
    if (d.kind === "create") {
      const dragged = Math.hypot(p[0] - d.start[0], p[1] - d.start[1]) * k > 6;
      const id = newId();
      if (d.type === "text") {
        change((list) => [...list, { id, type: "text", x: r0(d.start[0]), y: r0(d.start[1] - (DEFAULT_FONT.text * LINE_HEIGHT) / 2), text: "", ...(dragged && Math.abs(p[0] - d.start[0]) > 60 ? { w: r0(Math.abs(p[0] - d.start[0])) } : {}) }]);
        return startEdit(id);
      }
      const dflt = DEFAULT_SIZE[d.type];
      const box = dragged ? rectOf(d.start, p) : { x: d.start[0] - dflt.w / 2, y: d.start[1] - dflt.h / 2, w: dflt.w, h: dflt.h };
      const el: WbElement = { id, type: d.type, x: r0(box.x), y: r0(box.y), w: Math.max(24, r0(box.w)), h: Math.max(24, r0(box.h)) };
      // A frame lies under what it holds; everything else lands on top.
      change((list) => (d.type === "frame" ? [el, ...list] : [...list, el]));
      return startEdit(id);
    }
    if (d.kind === "connect") {
      const over = targetAt(p);
      const from = d.from;
      const start: Point | null = typeof from === "string" ? null : from;
      if (over && over.id === from) return;
      if (!over && start && Math.hypot(p[0] - start[0], p[1] - start[1]) * k < 6) return;
      const id = newId();
      change((list) => [...list, { id, type: d.type, from, to: over ? over.id : [r0(p[0]), r0(p[1])] }]);
      setSel([id]);
      return setTool("select");
    }
    if (d.kind === "pen") {
      const id = newId();
      change((list) => [...list, { id, type: "pen", points: d.points }]);
    }
  };

  const onDoubleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (tool !== "select" || !docRef.current) return;
    // By where it is, not by what the event names: a click after a captured pointer is the canvas's.
    const p = worldOf(e);
    const el = hitAt(p);
    if (el) {
      if (el.type !== "pen") startEdit(el.id);
      return;
    }
    // On the bare canvas: a sticky note right there.
    const id = newId();
    change((list) => [...list, { id, type: "note", x: r0(p[0] - DEFAULT_SIZE.note.w / 2), y: r0(p[1] - DEFAULT_SIZE.note.h / 2), ...DEFAULT_SIZE.note }]);
    startEdit(id);
  };

  /* ----- what the selection can do ----- */

  const remove = (ids: string[]) => {
    if (!ids.length) return;
    // A connector goes with the thing it holds on to.
    change((list) => list.filter((el) => !ids.includes(el.id) && !(isConnector(el) && ((typeof el.from === "string" && ids.includes(el.from)) || (typeof el.to === "string" && ids.includes(el.to))))));
    setSel([]);
  };
  const paste = (from: WbElement[]) => {
    if (!from.length) return;
    const copies = copiesOf(from, 24, 24);
    change((list) => [...list, ...copies]);
    setSel(copies.map((c) => c.id));
  };
  const restack = (front: boolean) =>
    change((list) => {
      const picked = list.filter((el) => sel.includes(el.id));
      const rest = list.filter((el) => !sel.includes(el.id));
      return front ? [...rest, ...picked] : [...picked, ...rest];
    });
  const setColor = (color: ColorName) => change((list) => list.map((el) => (sel.includes(el.id) ? ({ ...el, color } as WbElement) : el)));
  const resizeFont = (by: number) =>
    change((list) =>
      list.map((el) => {
        if (!sel.includes(el.id) || isConnector(el) || el.type === "pen") return el;
        return { ...el, size: clamp((el.size ?? DEFAULT_FONT[el.type]) + by, 8, 96) };
      }),
    );

  const finishEdit = () => {
    const id = editing;
    setEditing(null);
    const el = id ? docRef.current?.elements.find((x) => x.id === id) : undefined;
    // A text nobody wrote is not kept; a note or a connector without words has no `text`, as the file writes it.
    if (el?.type === "text" && !el.text.trim()) change((list) => list.filter((x) => x.id !== id), { record: false });
    else if (el && "text" in el && el.type !== "text" && !el.text?.trim()) {
      const { text: _none, ...bare } = el;
      change((list) => list.map((x) => (x.id === id ? (bare as WbElement) : x)), { record: false });
    }
    wrap.current?.focus({ preventScroll: true });
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const target = e.target as Element;
    if (target.closest("textarea, input")) return;
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key.toLowerCase();
    // A button of the selection's bar is pressed with the space bar and Enter, as any button.
    if (target.closest("button") && (key === " " || key === "enter")) return;
    const done = () => e.preventDefault();
    if (key === " ") {
      space.current = true;
      return done();
    }
    if (mod && key === "z") return done(), e.shiftKey ? redo() : undo();
    if (mod && key === "y") return done(), redo();
    if (mod && key === "a") return done(), setSel(els.map((x) => x.id));
    if (mod && key === "c") {
      if (selected.length) clipboard = selected;
      return;
    }
    if (mod && key === "v") return done(), paste(clipboard);
    if (mod && key === "d") return done(), paste(selected);
    if (mod) return;
    if (key === "delete" || key === "backspace") return done(), remove(sel);
    if (key === "escape") return setSel([]), setTool("select");
    if (key === "enter" && sel.length === 1 && byId.get(sel[0])?.type !== "pen") return done(), startEdit(sel[0]);
    if (key.startsWith("arrow") && sel.length) {
      const step = e.shiftKey ? 10 : 1;
      const dx = key === "arrowleft" ? -step : key === "arrowright" ? step : 0;
      const dy = key === "arrowup" ? -step : key === "arrowdown" ? step : 0;
      done();
      return change((list) => list.map((el) => (sel.includes(el.id) ? shifted(el, dx, dy) : el)));
    }
    const picked = TOOLS.find((x) => x.key === key);
    if (picked) setTool(picked.id);
  };

  /* ----- the board cannot be read, or is not there yet ----- */

  if (!detail) return <Loading />;
  if (detail.error) return <BrokenBoard at={at} detail={detail} source={source ?? detail.source} onSource={setSource} />;
  if (!doc) return <Loading />;

  const removeBoard = async () => {
    const r = await api.request("whiteboards.delete", { name, query });
    if (!r.ok) return setError(failure(r));
    navigate(project ? `/projects/${enc(project)}/whiteboards` : "/whiteboards", { replace: true });
  };
  const download = (format: "svg" | "png") => {
    const a = document.createElement("a");
    a.href = exportHref(at, format);
    a.download = `${name}.${format}`;
    a.click();
  };
  const copyRef = async () => {
    await navigator.clipboard?.writeText(`whiteboard:${name}`).catch(() => {});
    setNotice(t("Copied {ref} — paste it into a message or a task to link this board", { ref: `whiteboard:${name}` }));
    setTimeout(() => setNotice(""), 4000);
  };

  const group = "relative flex items-center gap-0.5 rounded-full border border-line bg-surface px-1.5 py-1";
  const flag = project ? ` --project ${project}` : "";
  const cursor = drag?.kind === "pan" ? "cursor-grabbing" : tool === "hand" ? "cursor-grab" : tool === "select" ? "cursor-default" : "cursor-crosshair";
  const only = selected.length === 1 ? selected[0] : undefined;
  const handle = 9 / view.k;
  const hair = 1.5 / view.k;
  const editingEl = editing ? byId.get(editing) : undefined;
  // What is being made right now: drawn as it will be.
  const ghost: WbElement | null =
    drag?.kind === "create" && drag.type !== "text" && Math.hypot(drag.cur[0] - drag.start[0], drag.cur[1] - drag.start[1]) * view.k > 6
      ? { id: "ghost", type: drag.type, ...rectOf(drag.start, drag.cur) }
      : drag?.kind === "connect"
        ? { id: "ghost", type: drag.type, from: drag.from, to: targetAt(drag.cur)?.id ?? drag.cur }
        : drag?.kind === "pen"
          ? { id: "ghost", type: "pen", points: drag.points }
          : null;
  const marquee = drag?.kind === "marquee" ? rectOf(drag.start, drag.cur) : null;

  return (
    <FocusFrame
      thing={whiteboardKey(at)}
      label={t("Whiteboard {title}", { title: doc.title })}
      className="px-[18px] pt-3.5"
      chat={chat}
      project={project}
      about={
        `This chat is about the whiteboard "${doc.title}" (whiteboard:${name}, file ${detail.path}/whiteboard.json), which I have open beside you; I see every change you save within seconds. ` +
        `Read the file again right before you write it (I may have moved things meanwhile) and keep the ids of what is there. \`npx kraftwerk whiteboards guide\` has the format and the layout rules; ` +
        `\`npx kraftwerk whiteboards check ${name}${flag}\` says what overlaps, and look at the picture \`npx kraftwerk whiteboards render ${name} --png${flag}\` writes before you answer.`
      }
      hint={t("Edits whiteboard.json; the canvas follows")}
      empty={t("Ask here: “cluster these notes by theme”, “turn the notes into a flow with arrows”, “add a frame per quarter and sort everything into them”. The agent edits the board and you watch it change.")}
      placeholder={t("Say what to put on the board or how to arrange it")}
    >
      {/* wb-page: takes the window's height (shell.css); the canvas fills what the bar leaves. */}
      <div className="wb-page flex min-h-0 flex-1 flex-col gap-3">
        <header className="flex flex-wrap items-center gap-2" aria-label={t("Whiteboard toolbar")}>
          <div className={group}>
            <input value={doc.title} aria-label={t("Whiteboard title")} className="h-8 w-[200px] border-0 bg-transparent px-1 text-sm font-semibold text-fg outline-none" onChange={(e) => apply({ ...doc, title: e.target.value }, { record: false })} />
          </div>
          <div className={group} role="toolbar" aria-label={t("Tools")}>
            {TOOLS.map((tl) => (
              <IconButton key={tl.id} icon={tl.icon} label={`${tl.label} (${tl.key.toUpperCase()})`} data-tool={tl.id} aria-pressed={tool === tl.id} className={cn(tool === tl.id && "bg-accent-soft text-accent hover:bg-accent-soft hover:text-accent")} onClick={() => setTool(tl.id)} />
            ))}
          </div>
          <div className={group}>
            <IconButton icon="undo" label={t("Undo (⌘Z)")} disabled={past.current.length === 0} onClick={undo} />
            <IconButton icon="redo" label={t("Redo (⇧⌘Z)")} disabled={future.current.length === 0} onClick={redo} />
          </div>
          <div className={group}>
            <IconButton icon="remove" label={t("Zoom out")} onClick={() => zoomAt(size.w / 2, size.h / 2, 1 / 1.25)} />
            <button type="button" className="h-8 min-w-[48px] rounded-control px-1 text-sm text-fg-2 tabular-nums hover:bg-surface-2 hover:text-fg" title={t("Show the whole board")} aria-label={t("Zoom: show the whole board")} onClick={fit}>
              {Math.round(view.k * 100)}%
            </button>
            <IconButton icon="add" label={t("Zoom in")} onClick={() => zoomAt(size.w / 2, size.h / 2, 1.25)} />
          </div>
          <span className="text-xs text-fg-2" role="status" aria-label={t("Save state")} data-state={saving || dirty ? "saving" : "saved"}>
            {saving || dirty ? t("Saving…") : t("Saved")}
          </span>
          <div className="ml-auto flex items-center gap-1">
            <Popover
              align="end"
              trigger={({ open, toggle }) => (
                <Button variant="quiet" size="sm" icon="ios_share" aria-haspopup="menu" aria-expanded={open} onClick={toggle}>
                  {t("Share")}
                </Button>
              )}
            >
              {(close) => (
                <div role="menu" aria-label={t("Share the whiteboard")} className="min-w-[250px] p-1">
                  <MenuItem icon="link" title={t("Copy its reference")} sub={`whiteboard:${name}`} onClick={() => (close(), void copyRef())} />
                  <MenuSep />
                  <MenuItem icon="download" title={t("Download as SVG")} sub={t("The vector picture")} onClick={() => (close(), download("svg"))} />
                  <MenuItem icon="image" title={t("Download as PNG")} sub={t("Drawn by a browser on this machine")} onClick={() => (close(), download("png"))} />
                </div>
              )}
            </Popover>
            {confirmRemove ? (
              <>
                <Button variant="danger" size="sm" onClick={() => void removeBoard()}>
                  {t("Move to trash")}
                </Button>
                <Button variant="quiet" size="sm" onClick={() => setConfirmRemove(false)}>
                  {t("Keep")}
                </Button>
              </>
            ) : (
              <IconButton icon="delete" label={t("Move the whiteboard to the trash")} variant="danger" onClick={() => setConfirmRemove(true)} />
            )}
          </div>
        </header>
        {error && <Notice tone="bad">{error}</Notice>}
        {notice && <Notice>{notice}</Notice>}
        {detail.warnings.length > 0 && !dirty && (
          <Notice>
            {detail.warnings.length === 1 ? detail.warnings[0].message : `${detail.warnings.length} things in whiteboard.json were put right: ${detail.warnings[0].message} …`}
          </Notice>
        )}

        <div
          ref={wrap}
          tabIndex={0}
          role="application"
          aria-label={t("Whiteboard canvas")}
          data-tool={tool}
          data-elements={els.length}
          data-ready={ready}
          className={cn("wb-canvas relative min-h-[320px] flex-1 touch-none overflow-hidden rounded-lg border border-line outline-none select-none focus-visible:border-line-strong", cursor)}
          style={{ background: PAPER }}
          onKeyDown={onKeyDown}
          onKeyUp={(e) => {
            if (e.key === " ") space.current = false;
          }}
        >
          <svg ref={svg} className="absolute inset-0 block size-full" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onDoubleClick={onDoubleClick}>
            <defs>
              <pattern id="wb-grid" width={24 * view.k} height={24 * view.k} patternUnits="userSpaceOnUse" x={view.tx} y={view.ty}>
                <circle cx={1} cy={1} r={1} fill="#000" fillOpacity={view.k < 0.4 ? 0 : 0.12} />
              </pattern>
            </defs>
            <rect width="100%" height="100%" fill="url(#wb-grid)" />
            <g transform={`translate(${view.tx} ${view.ty}) scale(${view.k})`} opacity={ready ? 1 : 0}>
              {els.map((el) => (
                <Drawn key={el.id} el={el} byId={byId} blank={editing === el.id} movable={tool === "select"} />
              ))}
              {ghost && <g opacity={0.6} pointerEvents="none" dangerouslySetInnerHTML={{ __html: elementSvg(ghost, byId) }} />}
              {/* The selection: an outline around each, and the handles of the one. */}
              {!editing &&
                selected.map((el) => {
                  const b = boxOf(el, byId);
                  if (!b) return null;
                  if (isConnector(el)) return null;
                  return <rect key={el.id} x={b.x - 3 / view.k} y={b.y - 3 / view.k} width={b.w + 6 / view.k} height={b.h + 6 / view.k} fill="none" stroke="#2563eb" strokeWidth={hair} pointerEvents="none" data-selected={el.id} />;
                })}
              {!editing && selected.filter(isConnector).map((el) => {
                const ends = endsOf(el, byId, 0);
                if (!ends) return null;
                return (
                  <g key={el.id} data-selected={el.id}>
                    <line x1={ends[0][0]} y1={ends[0][1]} x2={ends[1][0]} y2={ends[1][1]} stroke="#2563eb" strokeWidth={hair} strokeDasharray={`${4 / view.k} ${4 / view.k}`} pointerEvents="none" />
                    {only?.id === el.id &&
                      (["from", "to"] as const).map((side, i) => <circle key={side} data-handle={side} cx={ends[i][0]} cy={ends[i][1]} r={handle * 0.65} fill="#fff" stroke="#2563eb" strokeWidth={hair} className="cursor-move" />)}
                  </g>
                );
              })}
              {!editing && only && isBox(only) && (["nw", "ne", "sw", "se"] as const).map((c) => (
                <rect
                  key={c}
                  data-handle={c}
                  x={(c === "nw" || c === "sw" ? only.x : only.x + only.w) - handle / 2}
                  y={(c === "nw" || c === "ne" ? only.y : only.y + only.h) - handle / 2}
                  width={handle}
                  height={handle}
                  rx={2 / view.k}
                  fill="#fff"
                  stroke="#2563eb"
                  strokeWidth={hair}
                  className={c === "nw" || c === "se" ? "cursor-nwse-resize" : "cursor-nesw-resize"}
                />
              ))}
              {!editing && only?.type === "text" && (() => {
                const b = textLayout(only).box;
                return <rect data-handle="e" x={b.x + b.w + 3 / view.k - handle / 2} y={b.y + b.h / 2 - handle / 2} width={handle} height={handle} rx={2 / view.k} fill="#fff" stroke="#2563eb" strokeWidth={hair} className="cursor-ew-resize" />;
              })()}
              {marquee && <rect x={marquee.x} y={marquee.y} width={marquee.w} height={marquee.h} fill="#2563eb" fillOpacity={0.08} stroke="#2563eb" strokeWidth={hair} pointerEvents="none" />}
            </g>
          </svg>

          {editingEl && <TextEdit key={editingEl.id} el={editingEl} byId={byId} view={view} onText={(text) => patch(editingEl.id, { text } as Partial<WbElement>, { record: false })} onStart={() => (past.current.push(docRef.current!), (future.current = []))} onDone={finishEdit} />}

          {/* What the selection can be: its colour, its place in the stack, a copy, gone. */}
          {selected.length > 0 && !editing && !drag && (
            <div className="absolute top-2 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full border border-line bg-surface px-2 py-1 shadow-md" role="toolbar" aria-label={t("Selection")}>
              {COLOR_NAMES.map((c) => (
                <button
                  key={c}
                  type="button"
                  title={c}
                  aria-label={t("Color {name}", { name: c })}
                  aria-pressed={selected.every((el) => (el.color ?? DEFAULT_COLOR[el.type]) === c)}
                  className="size-5 cursor-pointer rounded-full border border-line-strong aria-pressed:ring-2 aria-pressed:ring-accent"
                  style={{ background: SWATCH[c] }}
                  onClick={() => setColor(c)}
                />
              ))}
              <span className="mx-1 h-5 w-px bg-line" />
              {selected.some((el) => !isConnector(el) && el.type !== "pen") && (
                <>
                  <IconButton size="sm" icon="text_decrease" label={t("Smaller text")} onClick={() => resizeFont(-2)} />
                  <IconButton size="sm" icon="text_increase" label={t("Larger text")} onClick={() => resizeFont(2)} />
                </>
              )}
              {only && isConnector(only) && (
                <>
                  <IconButton size="sm" icon={only.type === "arrow" ? "horizontal_rule" : "arrow_right_alt"} label={only.type === "arrow" ? t("Make it a line") : t("Make it an arrow")} onClick={() => patch(only.id, { type: only.type === "arrow" ? "line" : "arrow" } as Partial<WbElement>)} />
                  <IconButton size="sm" icon="line_style" label={only.dashed ? t("Solid") : t("Dashed")} aria-pressed={!!only.dashed} onClick={() => patch(only.id, { dashed: only.dashed ? undefined : true } as Partial<WbElement>)} />
                  <IconButton size="sm" icon="swap_horiz" label={t("Turn it around")} onClick={() => patch(only.id, { from: only.to, to: only.from } as Partial<WbElement>)} />
                </>
              )}
              <IconButton size="sm" icon="flip_to_front" label={t("Bring to the front")} onClick={() => restack(true)} />
              <IconButton size="sm" icon="flip_to_back" label={t("Send to the back")} onClick={() => restack(false)} />
              <IconButton size="sm" icon="content_copy" label={t("Duplicate (⌘D)")} onClick={() => paste(selected)} />
              <IconButton size="sm" icon="delete" label={t("Delete (⌫)")} variant="danger" onClick={() => remove(sel)} />
            </div>
          )}

          {els.length === 0 && !drag && !editing && (
            <div className="pointer-events-none absolute inset-0 grid place-items-center">
              <div className="max-w-[420px] text-center text-sm text-[#6b7280]">
                {t("An empty board. Double-click for a sticky note, pick a tool above, or ask the agent in the chat to put the first things on it.")}
              </div>
            </div>
          )}
        </div>
      </div>
    </FocusFrame>
  );
}

/** One element: its picture (svg.ts), and over it the shape the pointer finds it by. */
function Drawn({ el, byId, blank, movable }: { el: WbElement; byId: ReadonlyMap<string, WbElement>; blank: boolean; movable: boolean }) {
  // While its words are being typed, the picture leaves them out: the field stands in their place.
  const shown = blank && "text" in el ? ({ ...el, text: "" } as WbElement) : el;
  const html = useMemo(() => elementSvg(shown, byId), isConnector(el) ? [shown, byId] : [shown]); // eslint-disable-line react-hooks/exhaustive-deps
  const cls = movable ? "cursor-move" : undefined;
  let hit: ReactNode = null;
  if (isConnector(el)) {
    const ends = endsOf(el, byId);
    if (ends) hit = <line data-hit={el.id} x1={ends[0][0]} y1={ends[0][1]} x2={ends[1][0]} y2={ends[1][1]} stroke="transparent" strokeWidth={16} strokeLinecap="round" className={cls} />;
  } else if (el.type === "pen") hit = <path data-hit={el.id} d={penPath(el.points)} fill="none" stroke="transparent" strokeWidth={Math.max(16, (el.width ?? 3) + 12)} strokeLinecap="round" strokeLinejoin="round" className={cls} />;
  else if (el.type === "frame") {
    // A frame is taken by its edge and its name: what stands in it stays reachable, and so does the canvas under it.
    const fs = el.size ?? DEFAULT_FONT.frame;
    hit = (
      <g data-hit={el.id} className={cls}>
        <rect x={el.x} y={el.y} width={el.w} height={el.h} rx={10} fill="none" stroke="transparent" strokeWidth={14} pointerEvents="stroke" />
        <rect x={el.x} y={el.y - fs * LINE_HEIGHT - 6} width={Math.min(el.w, 260)} height={fs * LINE_HEIGHT + 6} fill="transparent" />
      </g>
    );
  } else {
    const b = boxOf(el)!;
    hit = <rect data-hit={el.id} x={b.x} y={b.y} width={b.w} height={b.h} fill="transparent" className={cls} />;
  }
  return (
    <g data-el={el.id} data-type={el.type}>
      <g pointerEvents="none" dangerouslySetInnerHTML={{ __html: html }} />
      {hit}
    </g>
  );
}

/** The field an element's words are typed in, standing where the picture draws them, at the same size. */
function TextEdit({ el, byId, view, onText, onStart, onDone }: { el: WbElement; byId: ReadonlyMap<string, WbElement>; view: View; onText: (text: string) => void; onStart: () => void; onDone: () => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    onStart();
    const area = ref.current;
    if (!area) return;
    area.focus({ preventScroll: true });
    area.select();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const text = "text" in el ? (el.text ?? "") : "";
  const k = view.k;
  const sx = (x: number) => x * k + view.tx;
  const sy = (y: number) => y * k + view.ty;
  let style: CSSProperties;
  let oneLine = false;
  if (isConnector(el)) {
    const ends = endsOf(el, byId);
    const mx = ends ? (ends[0][0] + ends[1][0]) / 2 : 0;
    const my = ends ? (ends[0][1] + ends[1][1]) / 2 : 0;
    const fs = DEFAULT_FONT.label * k;
    oneLine = true;
    style = { left: sx(mx) - 90, top: sy(my) - fs * 0.9, width: 180, height: fs * 1.8, fontSize: fs, lineHeight: `${fs * 1.8}px`, textAlign: "center", color: COLORS[el.color ?? DEFAULT_COLOR[el.type]].ink, background: PAPER };
  } else if (el.type === "frame") {
    const fs = (el.size ?? DEFAULT_FONT.frame) * k;
    oneLine = true;
    style = { left: sx(el.x), top: sy(el.y) - fs * LINE_HEIGHT - 4 * k, width: Math.max(160, el.w * k), height: fs * LINE_HEIGHT, fontSize: fs, lineHeight: LINE_HEIGHT, fontWeight: 600, textAlign: "left", color: COLORS[el.color ?? DEFAULT_COLOR.frame].ink };
  } else if (el.type === "text") {
    const { size, box } = textLayout(el);
    const fs = size * k;
    style = { left: sx(box.x), top: sy(box.y), width: el.w ? el.w * k + 4 : Math.max(160, box.w * k + fs * 2), height: box.h * k + fs * LINE_HEIGHT, fontSize: fs, lineHeight: LINE_HEIGHT, textAlign: "left", color: COLORS[el.color ?? DEFAULT_COLOR.text].ink, whiteSpace: el.w ? "pre-wrap" : "pre" };
  } else if (isBox(el)) {
    // As the picture fits them: the size the words have in their box, their block in its middle.
    const room = textRoom(el);
    const fit = fitText(text || " ", room.w, room.h, el.size ?? DEFAULT_FONT[el.type]);
    const fs = fit.size * k;
    const block = fit.lines.length * fit.size * LINE_HEIGHT;
    const top = el.y + el.h / 2 - Math.max(block, fit.size * LINE_HEIGHT) / 2;
    style = { left: sx(el.x + el.w / 2 - room.w / 2), top: sy(Math.max(el.y, top)), width: room.w * k, height: Math.max(block, fit.size * LINE_HEIGHT) * k + fs, fontSize: fs, lineHeight: LINE_HEIGHT, textAlign: "center", color: el.color === "black" ? "#ffffff" : "#1f2937" };
  } else return null;
  return (
    <textarea
      ref={ref}
      value={text}
      aria-label={t("Text of the element")}
      spellCheck={false}
      rows={1}
      wrap={oneLine ? "off" : "soft"}
      className="absolute m-0 resize-none overflow-hidden border-0 bg-transparent p-0 outline-none"
      style={{ fontFamily: FONT, ...style }}
      onChange={(e) => onText(oneLine ? e.target.value.replace(/\n/g, " ") : e.target.value)}
      onBlur={onDone}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape" || (e.key === "Enter" && (oneLine || e.metaKey || e.ctrlKey))) {
          e.preventDefault();
          e.currentTarget.blur();
        }
      }}
    />
  );
}

/** A board whose file cannot be read: what is wrong, and the file to put right. */
function BrokenBoard({ at, detail, source, onSource }: { at: WhiteboardAt; detail: WhiteboardDetail; source: string; onSource: (s: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async () => {
    setBusy(true);
    setError("");
    const r = await api.request("whiteboards.save", { name: at.name, query: queryOf(at.project), body: { source } });
    setBusy(false);
    if (!r.ok) setError(failure(r));
  };
  return (
    <Page>
      <div className="flex items-center gap-3">
        <Icon name="draw" className="text-[26px] text-fg-2" />
        <Title>{detail.title}</Title>
      </div>
      <Panel>
        <FormStack>
          <Notice tone="bad">{t("whiteboard.json cannot be read: {error}", { error: detail.error ?? "" })}</Notice>
          <TextArea value={source} aria-label="whiteboard.json" spellCheck={false} className="min-h-[360px] font-mono text-[13px] leading-5" onChange={(e) => onSource(e.target.value)} />
          <FieldRow>
            <Button variant="primary" icon="save" busy={busy} onClick={() => void save()}>
              {t("Save the file")}
            </Button>
            {error && <span className="text-sm text-bad">{error}</span>}
          </FieldRow>
          <Hint>
            {tr("<1/> — an object with <2/> and <3/>.", null, <code>{detail.path}/whiteboard.json</code>, <code>title</code>, <code>elements</code>)}
          </Hint>
        </FormStack>
      </Panel>
    </Page>
  );
}

/**
 * A board at a glance, for a side column (the workpane's preview): its
 * whole picture at the column's width, leading to the canvas.
 */
export function WhiteboardGlance({ project, name }: WhiteboardAt) {
  const detail = useApi("whiteboards.get", { name, query: queryOf(project) }, { interval: 5000 });
  const html = useMemo(() => (detail && !detail.error ? whiteboardSvg(detail.doc) : ""), [detail]);
  if (!detail) return <Loading />;
  if (detail.error) return <EmptyState icon="draw"><span className="text-bad">{t("whiteboard.json cannot be read: {error}", { error: detail.error })}</span></EmptyState>;
  return (
    <div className="flex flex-col gap-2 p-3" aria-label={t("Whiteboard")}>
      {/* wb-glance: the picture takes the column's width (shell.css). */}
      <Link href={whiteboardHref({ project, name })} className="wb-glance block overflow-hidden rounded-lg border border-line no-underline shadow-sm transition-shadow hover:shadow-md" title={t("Open the whiteboard")}>
        <span className="block" data-elements={detail.elements} dangerouslySetInnerHTML={{ __html: html }} />
      </Link>
      <span className="text-xs text-fg-2">{detail.elements === 0 ? t("An empty board: open it to put the first note on it.") : detail.holds}</span>
    </div>
  );
}
