import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api, failure, useApi } from "./api";
import { Icon, navigate, PHONE, useMedia } from "./shared";
import { link } from "./about";
import { sendFirst } from "./chat-card";
import { FocusFrame, findChatAbout, useFocusChat } from "./focus-page";
import { ThingTitle } from "./thing-title";
import { BarGap, BarGroup, Button, cn, EditorBar, FieldRow, FormStack, Hint, IconButton, KeysHelp, Loading, MenuItem, MenuSep, MoreMenu, Notice, Panel, Popover, SaveState, SidePanel, TextArea, ToolButton, UndoRedo, ZoomControl } from "./ui";
import { ChatNote } from "./chat-note";
import { putDraft } from "./drafts";
import type { PresentationDetail, SlideDef } from "./types";
import type { DeckComment } from "../../src/core/presentations/index";
import { stageHeight, type SlotView } from "../../src/core/presentations/html";
import { setSlot } from "../../src/core/presentations/slots";
import { mergeDrafts, type DeckDraft } from "../../src/core/presentations/merge";
import { PPI, STAGE_W, type SlotPatch } from "../../src/core/presentations/layout";
import { defaultOf, Menu, patchesOf, round, Stage, Thumb, useDeckCss, useView, withPatches } from "./deck-stage";
import { keptInTab } from "./storage";
import { t, tn, tr, locale } from "./i18n";

import { usePresence, Warnings, DesignPanel, HistoryPanel, CommentsPanel } from "./deck-panels";
import { FormatPanel, SourcePanel } from "./deck-format";
import { DeckAt, queryOf, deckKey, assetOf, enc, deckHref, exportHref } from "./deck-shared";

/* ---------- the editor ---------- */

type Draft = DeckDraft;

export const briefKey = (at: DeckAt) => `kw-deck-brief:${at.project ?? ""}/${at.name}`;

/** What the agent gets for a new deck with a brief: outline first, then the slides. */
const buildBrief = (brief: string) =>
  `Build this presentation from my brief below. First answer with the outline (one line per slide), then write the slides into deck.md: replace the starter slides, use the theme's layouts and pieces (cards, kpis, flow, timeline, compare, charts, tables) where they fit the content, one idea per slide, and speaker notes for each. Keep the deck's title and theme.\n\nBrief:\n${brief}`;

const draftOf = (d: PresentationDetail): Draft => ({ title: d.title, template: d.template, css: d.deck.css ?? "", numbers: d.deck.numbers !== false, slides: d.deck.slides.map((s) => ({ ...s, extra: { ...s.extra } })) });
const firstLine = (s: SlideDef): string => s.content.split("\n").find((l) => l.trim() && !/^::.*::$/.test(l.trim()))?.replace(/^#+\s*/, "").replace(/[*_`]/g, "") ?? "";
export const isHidden = (s: SlideDef) => s.extra?.hidden === true;
const SAMPLE_CHART = "```chart\nkind: column\ntitle: Chart title\ncategories: [A, B, C]\nseries:\n  - name: Series 1\n    values: [3, 5, 4]\n```";
const SAMPLE_TABLE = "| Item | Value |\n|---|---|\n| First | 1 |\n| Second | 2 |";
const SAMPLE_HTML = '<div class="callout"><strong>HTML:</strong> anything the browser can show — the theme\'s classes apply.</div>';
const SAMPLE_EMBED = "<!doctype html>\n<html><body style=\"margin:0;display:grid;place-items:center;height:100vh;font:40px system-ui\">\n<div id=n>0</div>\n<script>let i=0;setInterval(()=>n.textContent=++i,1000)</script>\n</body></html>";
/** Shapes are HTML boxes: they scale with their box and take the format panel's fill, border, corners and rotation. */
const SHAPES: { name: string; label: string; icon: string; html: string; w: number; h: number; patch?: SlotPatch }[] = [
  { name: "Rectangle", label: t("Rectangle"), icon: "rectangle", html: "<div></div>", w: 3, h: 1.8, patch: { fill: "accent" } },
  { name: "Rounded", label: t("Rounded"), icon: "rounded_corner", html: "<div></div>", w: 3, h: 1.8, patch: { fill: "accent", radius: 12 } },
  { name: "Circle", label: t("Circle"), icon: "circle", html: "<div></div>", w: 2, h: 2, patch: { fill: "accent", radius: 999 } },
  { name: "Line", label: t("Line"), icon: "horizontal_rule", html: '<svg viewBox="0 0 100 10" preserveAspectRatio="none" style="width:100%;height:100%;overflow:visible"><line x1="0" y1="5" x2="100" y2="5" stroke="currentColor" stroke-width="3" vector-effect="non-scaling-stroke"/></svg>', w: 4, h: 0.3, patch: { color: "text" } },
  { name: "Arrow", label: t("Arrow"), icon: "arrow_right_alt", html: '<svg viewBox="0 0 100 20" preserveAspectRatio="none" style="width:100%;height:100%;overflow:visible"><line x1="0" y1="10" x2="92" y2="10" stroke="currentColor" stroke-width="3" vector-effect="non-scaling-stroke"/><polygon points="88,2 100,10 88,18" fill="currentColor"/></svg>', w: 4, h: 0.5, patch: { color: "accent" } },
  { name: "Star", label: t("Star"), icon: "star", html: '<svg viewBox="0 0 100 100" style="width:100%;height:100%"><polygon points="50,4 61,38 97,38 68,59 79,94 50,73 21,94 32,59 3,38 39,38" fill="currentColor"/></svg>', w: 1.6, h: 1.6, patch: { color: "accent" } },
];

/** What the "?" says. */
const KEYS: [string, string][] = [
  ["← → ↑ ↓", t("Another slide — or move what is selected (⇧: further)")],
  [t("Double click"), t("Edit a box")],
  [t("⇧ click"), t("Select several, or drag a frame")],
  ["⌘C ⌘V ⌘D", t("Copy, paste, duplicate")],
  ["⌘Z ⇧⌘Z", t("Undo, redo")],
  [t("Right click"), t("Everything else, on a box or a slide")],
];

/** How wide the page has to be for the chat, the slides, the slide and a panel side by side; below it the chat makes room for the panel. */
const ROOM_FOR_ALL = 1400;

/** The widths the editor lays itself out by: its own, and its page's (the chat counted in). */
function useWidths(ref: React.RefObject<HTMLElement | null>, on: boolean): { own: number; page: number } {
  const [w, setW] = useState({ own: 0, page: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const page = el.closest<HTMLElement>(".focus-page") ?? el;
    const read = () => setW((cur) => (cur.own === el.clientWidth && cur.page === page.clientWidth ? cur : { own: el.clientWidth, page: page.clientWidth }));
    const ro = new ResizeObserver(read);
    ro.observe(el);
    ro.observe(page);
    read();
    return () => ro.disconnect();
  }, [on]); // eslint-disable-line react-hooks/exhaustive-deps
  return w;
}

/** What ⌘C took: boxes with their settings and text, pasted onto any slide. */
let clipboard: { kind: SlotView["kind"]; patch: SlotPatch; md: string; base: string }[] = [];

export function DeckEditor({ project, name }: DeckAt) {
  const at: DeckAt = { project, name };
  const query = queryOf(project);
  const detail = useApi("presentations.get", { name, query }, { interval: 4000 });
  // The tasks that link this deck (presentation:<name> in their refs): listed in the share menu.
  const links = useApi("presentations.links", { name, query }, { interval: 30_000 });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(0);
  const [sel, setSel] = useState<string[]>([]);
  const [editSlot, setEditSlot] = useState<string | null>(null);
  /** The slot whose source (HTML, chart data, embed, markdown with HTML) is open beside the slide. */
  const [sourceSlot, setSourceSlot] = useState<string | null>(null);
  const [panel, setPanel] = useState<"none" | "format" | "design" | "comments" | "history" | "markdown" | "source">("none");
  // Focus mode is the full editor with its chat: the one chat of the deck, beside the editor (focus-page.tsx).
  const chat = useFocusChat(deckKey(at));
  /** The box a new comment will be about. */
  const [commentSlot, setCommentSlot] = useState<string | undefined>(undefined);
  const [notice, setNotice] = useState("");
  const [notesOpen, setNotesOpen] = useState(false);
  const [source, setSource] = useState<string | null>(null);
  const [dragThumb, setDragThumb] = useState<number | null>(null);
  const [thumbMenu, setThumbMenu] = useState<{ i: number; x: number; y: number } | null>(null);
  const [grid, setGrid] = useState(false);
  const [zoom, setZoom] = useState<number | null>(null);
  const [assetRev, setAssetRev] = useState(0);
  const [stageW, setStageW] = useState(0);
  const [ask, setAsk] = useState("");
  const [pasteTick, setPasteTick] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Saves go one after the other: each starts from what the one before it wrote. */
  const queue = useRef<Promise<void>>(Promise.resolve());
  const root = useRef<HTMLDivElement>(null);
  const width = useWidths(root, !!detail && !!draft);
  const phone = useMedia(PHONE);
  const seen = useRef<string | undefined>(undefined);
  const picker = useRef<HTMLInputElement>(null);
  const pickFor = useRef<string | null>(null);
  const askInput = useRef<HTMLInputElement>(null);
  const past = useRef<{ draft: Draft; mark?: string; at: number }[]>([]);
  const future = useRef<Draft[]>([]);
  const draftRef = useRef<Draft | null>(null);
  draftRef.current = draft;
  /** The deck as last read from or written to the server: what a merge compares against. */
  const baseRef = useRef<Draft | null>(null);

  /** What was read before the last save: older than what is here, so it must not come back over it. */
  const outdated = useRef<PresentationDetail | null | undefined>(null);
  const detailRef = useRef(detail);
  detailRef.current = detail;

  // The server's deck becomes the draft while nothing is being edited here; an edit elsewhere (an agent, the CLI) shows up on the next poll.
  useEffect(() => {
    if (!detail || detail === outdated.current) return;
    if (!dirty && !editSlot && detail.updatedAt !== seen.current) {
      seen.current = detail.updatedAt;
      baseRef.current = draftOf(detail);
      setDraft(draftOf(detail));
      if (source === null || panel !== "source") setSource(detail.source);
    }
  }, [detail, dirty, panel, source, editSlot]);

  const save = useCallback(
    async (next: Draft, leaving?: boolean): Promise<void> => {
      setSaving(true);
      setError("");
      const r = await api.request("presentations.save", { name, query, body: { title: next.title, template: next.template, numbers: next.numbers !== false, slides: next.slides, ...(seen.current ? { base: seen.current } : {}) }, ...(leaving ? { keepalive: true } : {}) });
      setSaving(false);
      if (!r.ok && r.status === 409) {
        // Changed elsewhere since it was read here: take theirs, put this editor's changes on top, save again.
        const fresh = await api.call("presentations.get", { name, query }).catch(() => null);
        if (!fresh || !baseRef.current) return setError(t("The deck changed elsewhere; reload to see it"));
        const { draft: merged, lost } = mergeDrafts(baseRef.current, next, draftOf(fresh));
        seen.current = fresh.updatedAt;
        baseRef.current = draftOf(fresh);
        draftRef.current = merged;
        setDraft(merged);
        setNotice(lost.length ? t("Changed elsewhere meanwhile: your edit to slide {slides} gave way to theirs (⌘Z brings it back).", { slides: lost.join(", ") }) : t("Changed elsewhere meanwhile: merged with your edits."));
        return save(merged);
      }
      if (!r.ok) return setError(failure(r));
      baseRef.current = next;
      // The deck's CSS rides in the headmatter: written with the source when it changed.
      if ((r.data.deck.css ?? "") !== next.css) {
        const head = next.css.trim();
        const src = r.data.source.replace(/^---\n([\s\S]*?)\n---\n/, (_m, h: string) => `---\n${h.replace(/^css: [\s\S]*?(?=^\S|$(?![\s\S]))/m, "").replace(/\n+$/, "")}${head ? `\ncss: |\n${head.split("\n").map((l) => `  ${l}`).join("\n")}` : ""}\n---\n`);
        const r2 = await api.request("presentations.save", { name, query, body: { source: src } });
        if (!r2.ok) return setError(failure(r2));
        seen.current = r2.data.updatedAt;
        setSource(r2.data.source);
      } else {
        seen.current = r.data.updatedAt;
        setSource(r.data.source);
      }
      outdated.current = detailRef.current;
      // Not while something newer waits for its turn.
      if (!timer.current) setDirty(false);
    },
    [name, project],
  );
  /** Write what waits to be written, now. */
  const flush = () => {
    if (!timer.current) return;
    clearTimeout(timer.current);
    timer.current = null;
    queue.current = queue.current.then(() => (draftRef.current ? save(draftRef.current) : undefined)).catch(() => setError(t("Not saved: the server does not answer")));
  };
  const later = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, 600);
  };
  /** Change the draft; `mark` coalesces a run of the same edit (typing, dragging) into one undo step. */
  const update = (fn: (d: Draft) => Draft, mark?: string) => {
    const cur = draftRef.current;
    if (!cur) return;
    const next = fn(cur);
    const last = past.current[past.current.length - 1];
    if (!(mark && last?.mark === mark && Date.now() - last.at < 1500)) past.current.push({ draft: cur, mark, at: Date.now() });
    else last.at = Date.now();
    if (past.current.length > 200) past.current.shift();
    future.current = [];
    draftRef.current = next;
    setDraft(next);
    setDirty(true);
    later();
  };
  const jump = (to: Draft) => {
    draftRef.current = to;
    setDraft(to);
    setDirty(true);
    later();
  };
  const undo = () => {
    const prev = past.current.pop();
    if (!prev || !draftRef.current) return;
    future.current.push(draftRef.current);
    jump(prev.draft);
  };
  const redo = () => {
    const next = future.current.pop();
    if (!next || !draftRef.current) return;
    past.current.push({ draft: draftRef.current, at: Date.now() });
    jump(next);
  };
  // Leaving is no way to lose the last words: what is being typed on the slide is taken, and written before the page goes.
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => {
    const closing = () => {
      const el = document.activeElement;
      if (el instanceof HTMLElement && el.isContentEditable && root.current?.contains(el)) el.blur();
      if (!timer.current || !draftRef.current) return;
      clearTimeout(timer.current);
      timer.current = null;
      void save(draftRef.current, true).catch(() => {});
    };
    window.addEventListener("pagehide", closing);
    return () => {
      window.removeEventListener("pagehide", closing);
      flushRef.current();
    };
  }, [save]);

  const themes = detail?.themes ?? [];
  const theme = (draft && themes.find((th) => th.slug === draft.template)) ?? detail?.theme;
  useDeckCss(theme ? [theme, ...themes.filter((th) => th.slug !== theme.slug)] : [], draft?.css);
  const version = `${detail?.updatedAt ?? ""}-${assetRev}`;
  const asset = useMemo(() => assetOf(at, version), [name, project, version]); // eslint-disable-line react-hooks/exhaustive-deps

  const slides = draft?.slides ?? [];
  const idx = Math.min(selected, Math.max(0, slides.length - 1));
  const slide = slides[idx];
  const view = useView(slide, theme, asset);
  const shownCount = slides.filter((s) => !isHidden(s)).length;
  // The deck's `numbers: false` leaves the slides without numbers (a slide's own `number: false` is the view's).
  const numberOf = (i: number) => (draft?.numbers === false ? undefined : { n: slides.slice(0, i + 1).filter((s) => !isHidden(s)).length, of: shownCount });

  const setSlide = (patch: Partial<SlideDef>, mark?: string) => update((d) => ({ ...d, slides: d.slides.map((s, i) => (i === idx ? { ...s, ...patch } : s)) }), mark);
  const setSlotText = (slotName: string, md: string, mark?: string) => {
    if (!slide || !view || !theme) return;
    setSlide({ content: setSlot(slide.content, slotName, md, defaultOf(theme, view.layout)) }, mark);
  };

  const pick = (i: number) => {
    setSelected(i);
    setSel([]);
    setEditSlot(null);
    setSourceSlot(null);
  };

  // ⌘Z / ⇧⌘Z and the arrows anywhere but in a text field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z" && !typing) {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && e.key.toLowerCase() === "y" && !typing) {
        e.preventDefault();
        redo();
      } else if (!typing && !mod && !e.altKey && !e.shiftKey && !el?.closest?.("[role=menu], [role=dialog]") && !document.querySelector("[role=menu], [role=dialog]") && panel !== "source") {
        // The arrows change the slide; with a box selected they move the box (deck-stage.tsx).
        const arrow = e.key.startsWith("Arrow");
        if (arrow && view?.slots.some((s) => sel.includes(s.name))) return;
        const last = slides.length - 1;
        const to = e.key === "ArrowDown" || e.key === "ArrowRight" || e.key === "PageDown" ? idx + 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" || e.key === "PageUp" ? idx - 1 : e.key === "Home" ? 0 : e.key === "End" ? last : null;
        if (to === null || last < 0) return;
        e.preventDefault();
        const next = Math.max(0, Math.min(to, last));
        if (next !== idx) pick(next);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // The current slide stays in view in the list, and the focus goes along: ⌫ on a thumbnail must mean the slide that is shown.
  const thumbs = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const list = thumbs.current;
    const item = list?.children[idx];
    if (!list || !item) return;
    item.scrollIntoView({ block: "nearest" });
    if (list.contains(document.activeElement)) item.querySelector<HTMLElement>("[data-thumb]")?.focus({ preventScroll: true });
  }, [idx]);

  const others = usePresence(at, idx + 1, sel.length === 1 ? sel[0] : undefined, !!draft);

  // A deck created with a brief: hand it to the agent beside the deck, once.
  const sendRef = useRef<((text: string) => void) | null>(null);
  const loaded = !!detail && !!draft;
  useEffect(() => {
    if (!loaded) return;
    let brief: string | null = null;
    try {
      brief = keptInTab.get(briefKey(at));
      if (brief) keptInTab.set(briefKey(at), null);
    } catch {
      /* no storage */
    }
    if (brief) sendRef.current?.(buildBrief(brief));
  }, [loaded]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!detail || !draft || !theme)
    return (
      <div className="runs-screen" style={{ gridTemplateColumns: "minmax(0, 1fr)" }}>
        <div className="runs-main">
          <Loading />
        </div>
      </div>
    );
  const layouts = Object.entries(theme.layouts);
  const { own, page } = width;
  // A panel beside the slide and the chat beside both leave no slide: the chat makes room until the panel is closed.
  const crowded = !phone && chat.open && (panel !== "none" || !!sourceSlot) && panel !== "source" && page > 0 && page < ROOM_FOR_ALL;
  const chatShown = chat.open && !crowded && !phone;
  const closeSide = () => {
    setPanel("none");
    setSourceSlot(null);
  };
  const deckWarnings = detail.warnings.filter((w) => w.slide === 0);
  const slideWarnings = (n: number) => detail.warnings.filter((w) => w.slide === n);
  const back = project ? `/projects/${enc(project)}/presentations` : "/presentations";

  const addSlide = (layout: string) => {
    update((d) => ({ ...d, slides: [...d.slides.slice(0, idx + 1), { layout, extra: {}, content: "" }, ...d.slides.slice(idx + 1)] }));
    pick(idx + 1);
  };
  const duplicateSlide = (i: number) => {
    // A copy is a slide of its own: the comments stay with the original (its id is not copied).
    const copy = (s: SlideDef): SlideDef => {
      const extra = structuredClone(s.extra ?? {});
      delete extra.id;
      return { ...s, extra };
    };
    update((d) => ({ ...d, slides: [...d.slides.slice(0, i + 1), copy(d.slides[i]), ...d.slides.slice(i + 1)] }));
    pick(i + 1);
  };
  const removeSlide = (i: number) => {
    if (slides.length <= 1) return;
    update((d) => ({ ...d, slides: d.slides.filter((_, j) => j !== i) }));
    pick(Math.max(0, i <= idx ? idx - 1 : idx));
  };
  const toggleHidden = (i: number) =>
    update((d) => ({
      ...d,
      slides: d.slides.map((s, j) => {
        if (j !== i) return s;
        const extra = { ...s.extra };
        if (extra.hidden === true) delete extra.hidden;
        else extra.hidden = true;
        return { ...s, extra };
      }),
    }));
  const moveSlide = (from: number, to: number) => {
    if (from === to || to < 0 || to >= slides.length) return;
    update((d) => {
      const next = [...d.slides];
      const [s] = next.splice(from, 1);
      next.splice(to, 0, s);
      return { ...d, slides: next };
    });
    pick(to);
  };

  const freeName = (prefix: string, taken: Set<string>) => {
    let n = 1;
    while (taken.has(`${prefix}${n}`)) n++;
    taken.add(`${prefix}${n}`);
    return `${prefix}${n}`;
  };
  /** A new box on the slide: a slot of the slide's own, filled and selected. */
  const insert = (kind: SlotView["kind"], prefix: string, text: string, w: number, h: number, then: "edit" | "source" | "none", extra: SlotPatch = {}) => {
    if (!slide || !view) return;
    const slotName = freeName(prefix, new Set(view.slots.map((s) => s.name)));
    const canvasW = STAGE_W / PPI;
    const canvasH = stageHeight(theme.size) / PPI;
    const box = { x: round((canvasW - w) / 2), y: round((canvasH - h) / 2), w, h };
    setSlide({ ...withPatches(slide, { [slotName]: { kind, ...box, ...(kind === "markdown" || kind === "text" ? { size: 18 } : kind === "table" || kind === "chart" ? { size: 13 } : kind === "html" ? { size: 15 } : {}), ...extra } }), content: setSlot(slide.content, slotName, text, defaultOf(theme, view.layout)) });
    setSel([slotName]);
    setEditSlot(then === "edit" ? slotName : null);
    setSourceSlot(then === "source" ? slotName : null);
  };
  const upload = async (file: File): Promise<string | null> => {
    setError("");
    const r = await api.request("presentations.upload", { name, query, headers: { "x-file-name": encodeURIComponent(file.name), "content-type": file.type || "application/octet-stream" }, body: file }).catch(() => null);
    if (!r?.ok) {
      setError(r ? failure(r) : t("Could not upload {name}", { name: file.name }));
      return null;
    }
    setAssetRev((v) => v + 1);
    return r.data.path;
  };
  const insertPicture = async (file: File, into?: string | null) => {
    if (!slide || !view) return;
    const path = await upload(file);
    if (!path) return;
    const md = `![${file.name.replace(/\.[^.]+$/, "")}](${path})`;
    // The given slot, else the layout's own picture slot while it is empty, else a free picture box.
    const target = (into && view.slots.find((s) => s.name === into)) || view.slots.find((s) => s.kind === "image" && !s.md);
    if (target) {
      setSlotText(target.name, md);
      setSel([target.name]);
    } else insert("image", "image", md, 4, 3, "none");
  };

  /* Boxes: remove, duplicate, copy, paste. */
  const removeBoxes = (names: string[]) => {
    if (!slide || !view) return;
    const dflt = defaultOf(theme, view.layout);
    let content = slide.content;
    const changes: Record<string, SlotPatch | null> = {};
    for (const n of names) {
      const s = view.slots.find((x) => x.name === n);
      if (!s) continue;
      content = setSlot(content, n, "", dflt);
      if (s.own) changes[n] = null;
    }
    setSlide({ ...withPatches(slide, changes), content });
    setSel([]);
    if (sourceSlot && names.includes(sourceSlot)) setSourceSlot(null);
  };
  const copyBoxes = (names: string[]) => {
    if (!slide || !view) return;
    clipboard = view.slots
      .filter((s) => names.includes(s.name))
      .map((s) => {
        const own = patchesOf(slide)[s.name] ?? {};
        return { kind: s.kind, base: s.name.replace(/\d+$/, "") || "box", md: s.md ?? "", patch: { ...own, kind: s.kind, x: s.x, y: s.y, w: s.w, h: s.h, ...(s.size ? { size: s.size } : {}), ...(s.color ? { color: s.color } : {}), ...(s.bold ? { bold: true } : {}), ...(s.italic ? { italic: true } : {}), ...(s.align ? { align: s.align } : {}), ...(s.valign ? { valign: s.valign } : {}), ...(s.font ? { font: s.font } : {}), ...(s.class ? { class: s.class } : {}) } };
      });
    setPasteTick((v) => v + 1);
  };
  const pasteBoxes = (offset = 0.2) => {
    if (!slide || !view || !clipboard.length) return;
    const taken = new Set(view.slots.map((s) => s.name));
    const changes: Record<string, SlotPatch> = {};
    let content = slide.content;
    const names: string[] = [];
    for (const c of clipboard) {
      const n = freeName(c.base, taken);
      changes[n] = { ...c.patch, x: round((c.patch.x ?? 0) + offset), y: round((c.patch.y ?? 0) + offset) };
      content = setSlot(content, n, c.md, defaultOf(theme, view.layout));
      names.push(n);
    }
    setSlide({ ...withPatches(slide, changes), content });
    setSel(names);
  };
  const duplicateBoxes = (names: string[]) => {
    copyBoxes(names);
    pasteBoxes();
  };
  const askAbout = (slotName: string, quick?: string) => {
    if (quick) return void sendToAgent(`In the box "${slotName}" on slide ${idx + 1}: ${quick}`);
    // Into the chat beside the slide where there is one, else into the field under the slide.
    if (chatShown || crowded) {
      putDraft(chat.id ? `chat:${chat.id}` : deckKey(at), `In the box "${slotName}": `);
      if (crowded) closeSide();
      setTimeout(() => {
        const field = document.querySelector<HTMLTextAreaElement>(".focus-chat textarea");
        field?.focus();
        field?.setSelectionRange(field.value.length, field.value.length);
      }, 50);
      return;
    }
    setAsk(`In the box "${slotName}" on slide ${idx + 1}: `);
    requestAnimationFrame(() => askInput.current?.focus());
  };

  /* Comments: on this slide by box, and how many are open per slide. */
  const comments: DeckComment[] = detail.comments ?? [];
  const open = comments.filter((c) => !c.resolved);
  const openOn = (n: number) => open.filter((c) => c.n === n).length;
  const pins: Record<string, number> = {};
  for (const c of open) if (c.n === idx + 1) pins[c.slot ?? ""] = (pins[c.slot ?? ""] ?? 0) + 1;
  const openComments = (slot?: string) => {
    setSourceSlot(null);
    setCommentSlot(slot);
    setPanel("comments");
  };
  const copyRef = async () => {
    const token = `presentation:${name}`;
    try {
      await navigator.clipboard.writeText(token);
      setNotice(t("Copied {token}: paste it into a chat, a task or a note, and it links here.", { token }));
    } catch {
      setNotice(token);
    }
  };
  const share = async (what: "edit" | "present") => {
    const href = `${location.origin}${location.pathname}#${deckHref(at)}${what === "present" ? "/present" : ""}`;
    try {
      await navigator.clipboard.writeText(href);
      setNotice(t("Link copied: {href}", { href }));
    } catch {
      setNotice(href);
    }
  };

  /* The agent beside the deck: one chat per deck, kept across visits. Answers the chat's id; throws what went wrong. */
  const tell = async (text: string, files: File[] = []): Promise<string> => {
    const flag = project ? ` --project ${project}` : "";
    // Asked before the chats were read: look the deck's chat up now.
    let id = chat.id ?? (chat.loading ? await findChatAbout(deckKey(at)) : undefined);
    let first = false;
    if (!id) {
      const scope = project ? { kind: "project", slug: project } : { kind: "general" };
      const r = await api.request("chats.create", { body: { agent: "claude", scope } });
      if (!r.ok) throw new Error(failure(r));
      id = r.data.id;
      first = true;
      // The deck's chat from now on: opening either brings the other.
      await link(id, deckKey(at));
    }
    const message = first
      ? `You are working on the presentation "${draft.title}" (presentation:${name}, file ${detail.path}/deck.md) beside me; I see every change you save at once. I am on slide ${idx + 1}. ${text}\n\n` +
        `Edit deck.md directly (slots hold markdown or HTML; \`npx kraftwerk presentations show ${name}${flag}\` lists the layouts, slots and the theme's pieces), then run \`npx kraftwerk presentations check ${name}${flag}\` and look at the PNGs \`npx kraftwerk presentations render ${name} --png${flag}\` writes before you answer. Keep your answer short.`
      : `(slide ${idx + 1}) ${text}`;
    const failed = await sendFirst(id, message, files);
    if (failed) throw new Error(failed);
    chat.pick(id);
    return id;
  };
  const sendToAgent = async (given?: string) => {
    const text = (given ?? ask).trim();
    if (!text) return;
    setError("");
    try {
      await tell(text);
    } catch (err) {
      return setError((err as Error).message);
    }
    if (given === undefined) setAsk("");
    chat.setOpen(true);
    setSourceSlot(null);
    if (page < ROOM_FOR_ALL) setPanel("none");
  };

  sendRef.current = (text) => void sendToAgent(text);

  const openPanel = (p: typeof panel) => {
    setSourceSlot(null);
    setPanel((cur) => (cur === p ? "none" : p));
  };

  const sourceView = view?.slots.find((s) => s.name === sourceSlot) ?? null;
  const side = !!sourceView || panel !== "none";

  const scale = zoom ?? (stageW ? stageW / STAGE_W : 1);
  const zoomBy = (f: number) => setZoom(Math.min(3, Math.max(0.2, scale * f)));
  const download = (format: "pptx" | "pdf" | "html") => {
    const a = document.createElement("a");
    a.href = exportHref(at, format);
    a.download = "";
    a.click();
  };
  // The bar's words go before its buttons do.
  const words = own >= 800;
  const strip = own < 560 || (side && own < 864);

  return (
    <ChatNote.Provider value={{ label: t("Slide {n}", { n: idx + 1 }), text: `(slide ${idx + 1})` }}>
    <FocusFrame
      thing={deckKey(at)}
      label={t("Slides {title}", { title: draft.title })}
      className="px-[18px] pt-3.5 pb-6"
      chat={chat}
      project={project}
      start={(text, files) => {
        if (!text.trim()) throw new Error(t("Say what to change on the deck first."));
        return tell(text.trim(), files);
      }}
      hint={t("Edits deck.md; the slide follows")}
      empty={t("Ask here or below the slide: “make slide 3 a comparison”, “add a chart of these numbers”, “tighten every title”. The agent edits the deck and you watch it change.")}
      placeholder={t("Say what to change on the deck")}
      instead={crowded ? closeSide : undefined}
    >
    <div ref={root} className="flex flex-col gap-3">
      <ThingTitle value={draft.title} label={t("Presentation title")} onChange={(title) => update((d) => ({ ...d, title }), "title")} />
      {/* The bar: what goes on a slide, how it looks, showing it; what is rare is under "…". */}
      <EditorBar label={t("Presentation toolbar")}>
        <BarGroup label={t("Insert")}>
          <Popover
            label={t("New slide")}
            className="w-[330px]"
            trigger={({ open, toggle }) => (
              <ToolButton size="md" aria-label={t("Slide")} title={t("New slide")} aria-haspopup="menu" aria-expanded={open} onClick={toggle}>
                <Icon name="add_to_photos" className="ms-sm" />
                {words && t("Slide")}
              </ToolButton>
            )}
          >
            {(close) => <LayoutGrid layouts={layouts} theme={theme} asset={asset} onPick={(l) => (close(), addSlide(l))} />}
          </Popover>
          <ToolButton size="md" aria-label={t("Text")} title={t("A text box on this slide")} onClick={() => insert("markdown", "text", "Text", 4, 0.9, "edit")}>
            <Icon name="title" className="ms-sm" />
            {words && t("Text")}
          </ToolButton>
          <Popover
            label={t("Insert")}
            className="w-[300px]"
            trigger={({ open, toggle }) => (
              <ToolButton size="md" aria-label={t("Insert")} title={t("Pictures, charts, tables, shapes and more")} aria-haspopup="menu" aria-expanded={open} onClick={toggle}>
                <Icon name="add" className="ms-sm" />
                {words && t("Insert")}
              </ToolButton>
            )}
          >
            {(close) => (
              <>
                <MenuItem
                  icon="image"
                  title={t("Picture")}
                  sub={t("Or drop one onto the slide")}
                  onClick={() => {
                    close();
                    pickFor.current = null;
                    picker.current?.click();
                  }}
                />
                <MenuItem icon="bar_chart" title={t("Chart")} onClick={() => (close(), insert("chart", "chart", SAMPLE_CHART, 6, 3.2, "source"))} />
                <MenuItem icon="table" title={t("Table")} onClick={() => (close(), insert("table", "table", SAMPLE_TABLE, 6, 1.6, "none"))} />
                <div className="flex gap-0.5 px-1 py-1" role="group" aria-label={t("Shapes")}>
                  {SHAPES.map((sh) => (
                    <IconButton key={sh.name} role="menuitem" icon={sh.icon} label={sh.label} onClick={() => (close(), insert("html", sh.name.toLowerCase(), sh.html, sh.w, sh.h, "none", sh.patch))} />
                  ))}
                </div>
                <MenuSep />
                {theme.snippets.length > 0 && <div className="px-2 pb-1 pt-1 text-2xs text-fg-2">{t("From the theme")}</div>}
                {theme.snippets.map((sn) => (
                  <MenuItem key={sn.name} icon="dashboard_customize" title={sn.name} sub={sn.description} onClick={() => (close(), insert(sn.kind === "markdown" ? "markdown" : "html", sn.name.toLowerCase().replace(/[^a-z0-9]+/g, "") || "piece", sn.content, Math.min(sn.w, STAGE_W / PPI), sn.h, "none"))} />
                ))}
                {theme.snippets.length > 0 && <MenuSep />}
                <MenuItem icon="code" title="HTML" sub={t("Any markup; the theme's classes apply")} onClick={() => (close(), insert("html", "html", SAMPLE_HTML, 6, 1.2, "source"))} />
                <MenuItem icon="public" title={t("Embed")} sub={t("A web page by URL, or a page of your own with scripts")} onClick={() => (close(), insert("embed", "embed", SAMPLE_EMBED, 4, 2.4, "source"))} />
              </>
            )}
          </Popover>
          <input
            ref={picker}
            type="file"
            accept="image/png,image/jpeg,image/gif"
            aria-label={t("Picture file")}
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void insertPicture(f, pickFor.current);
            }}
          />
        </BarGroup>
        {/* Where the row is full, ⌘Z does; a phone has no keys. */}
        {(own >= 520 || phone) && <UndoRedo onUndo={past.current.length ? undo : undefined} onRedo={future.current.length ? redo : undefined} />}
        <BarGap />
        <SaveState saving={saving || dirty} />
        {others.length > 0 && (
          <div className="flex items-center -space-x-1.5" role="group" aria-label={t("Also here")}>
            {others.map((o) => (
              <button key={o.client} type="button" title={o.slot ? t("{who} · slide {n} · {slot}", { who: o.who, n: o.slide, slot: o.slot }) : t("{who} · slide {n}", { who: o.who, n: o.slide })} aria-label={t("{who} on slide {n}", { who: o.who, n: o.slide })} className="grid h-7 w-7 place-items-center rounded-full border-2 border-bg text-2xs font-semibold uppercase text-white" style={{ background: o.color }} onClick={() => pick(o.slide - 1)}>
                {o.who.replace(/[^a-z0-9]/gi, "").slice(0, 2) || "?"}
              </button>
            ))}
          </div>
        )}
        <BarGroup label={t("Look")}>
          <Popover
            align="end"
            label={t("Layout")}
            className="w-[330px]"
            trigger={({ open, toggle }) => (
              <ToolButton size="md" aria-label={t("Layout")} title={t("The slide's layout: {name}", { name: view?.layout ?? "" })} aria-haspopup="menu" aria-expanded={open} disabled={!slide || panel === "source"} onClick={toggle}>
                <Icon name="space_dashboard" className="ms-sm" />
                {words && t("Layout")}
              </ToolButton>
            )}
          >
            {(close) => <LayoutGrid layouts={layouts} theme={theme} asset={asset} slide={slide} current={view?.layout} onPick={(layout) => (close(), setSlide({ layout }))} />}
          </Popover>
          <ToolButton size="md" aria-label={t("Format")} title={t("Format: the slide, or what is selected")} pressed={panel === "format"} onClick={() => openPanel("format")}>
            <Icon name="tune" className="ms-sm" />
            {words && t("Format")}
          </ToolButton>
          <ToolButton size="md" aria-label={t("Design")} title={t("Design: the deck's theme")} pressed={panel === "design"} onClick={() => openPanel("design")}>
            <Icon name="palette" className="ms-sm" />
            {words && t("Design")}
          </ToolButton>
          <ToolButton size="md" pressed={panel === "comments"} aria-label={t("Comments")} title={t("Comments")} onClick={() => (panel === "comments" ? setPanel("none") : openComments(sel.length === 1 ? sel[0] : undefined))}>
            <Icon name="comment" className="ms-sm" />
            {open.length > 0 && <span className="rounded-full bg-signal px-1.5 text-2xs font-semibold text-on-signal">{open.length}</span>}
          </ToolButton>
        </BarGroup>
        <div className="flex items-center gap-0.5">
          <Button variant="primary" size="sm" icon="play_arrow" href={`${deckHref(at)}/present`} aria-label={t("Present")} title={t("Present from the start")}>
            {own >= 560 && t("Present")}
          </Button>
          <Popover align="end" label={t("Present")} trigger={({ open, toggle }) => <IconButton size="sm" icon="expand_more" label={t("Present options")} aria-haspopup="menu" aria-expanded={open} onClick={toggle} />}>
            {() => (
              <>
                <MenuItem icon="play_arrow" title={t("From the start")} onClick={() => navigate(`${deckHref(at)}/present`)} />
                <MenuItem icon="slideshow" title={t("From slide {n}", { n: idx + 1 })} onClick={() => navigate(`${deckHref(at)}/present/${idx + 1}`)} />
                <MenuItem icon="co_present" title={t("With notes (presenter view)")} sub={t("Current and next slide, notes, a clock")} onClick={() => navigate(`${deckHref(at)}/presenter/${idx + 1}`)} />
              </>
            )}
          </Popover>
        </div>
        <MoreMenu remove={{ label: t("Remove presentation"), onRemove: () => void remove() }}>
          {(close) => (
            <>
              <MenuItem icon="download" title={t("Download as PowerPoint")} onClick={() => (close(), download("pptx"))} />
              <MenuItem icon="picture_as_pdf" title={t("Download as PDF")} onClick={() => (close(), download("pdf"))} />
              <MenuItem icon="html" title={t("Download as one HTML file")} sub={t("Opens anywhere, no kraftwerk needed")} onClick={() => (close(), download("html"))} />
              <MenuSep />
              <MenuItem icon="link" title={t("Copy link to the editor")} sub={t("For anyone with this workspace (paired devices, members)")} onClick={() => (close(), void share("edit"))} />
              <MenuItem icon="slideshow" title={t("Copy link to present mode")} onClick={() => (close(), void share("present"))} />
              <MenuItem icon="alternate_email" title={t("Copy reference")} sub={t("{ref} — paste into a chat, a task or a note", { ref: `presentation:${name}` })} onClick={() => (close(), void copyRef())} />
              {!!links?.tasks.length && (
                <>
                  <MenuSep />
                  <div className="px-2 pb-1 pt-0.5 text-2xs font-semibold text-fg-2">{t("Linked from tasks")}</div>
                  {links.tasks.map((tk) => (
                    <MenuItem key={tk.ref} icon="task_alt" title={`${tk.number} ${tk.title}`} sub={`${tk.project ? `${tk.project} · ` : ""}${tk.board} · ${tk.status}${tk.assignee ? ` · ${tk.assignee}` : ""}`} onClick={() => (close(), navigate(tk.href))} />
                  ))}
                </>
              )}
              <MenuSep />
              <MenuItem icon="history" title={t("Version history")} onClick={() => (close(), openPanel("history"))} />
              <MenuItem icon="notes" title={t("This slide's markdown")} onClick={() => (close(), openPanel("markdown"))} />
              <MenuItem icon="code" title={t("The whole deck.md")} onClick={() => (close(), openPanel("source"))} />
            </>
          )}
        </MoreMenu>
      </EditorBar>
      {error && <Notice tone="bad">{error}</Notice>}
      {notice && (
        <div className="flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-1.5 text-sm" role="status">
          <Icon name="info" className="ms-sm text-fg-2" />
          <span className="min-w-0 flex-1 truncate">{notice}</span>
          <IconButton icon="close" label={t("Dismiss")} size="sm" onClick={() => setNotice("")} />
        </div>
      )}
      {deckWarnings.length > 0 && <Warnings items={deckWarnings} />}

      {panel === "source" ? (
        <Panel title="deck.md">
          <FormStack>
            <TextArea
              value={source ?? ""}
              aria-label={t("Deck source")}
              spellCheck={false}
              className="min-h-[60vh] font-mono text-sm leading-5"
              onChange={(e) => {
                setSource(e.target.value);
                setDirty(true);
              }}
            />
            <FieldRow>
              <Button variant="primary" icon="save" busy={saving} disabled={!dirty || saving} onClick={() => void saveSource()}>
                {t("Save deck.md")}
              </Button>
              <Button variant="quiet" onClick={() => setPanel("none")}>
                {t("Back to the slides")}
              </Button>
              <Hint>
                {tr(
                  "<1/> — slides are separated by <2/> lines; a YAML block right after one sets <3/> and <4/>; <5/> marks a slot, <6/> the speaker notes.",
                  null,
                  <code>{detail.path}/deck.md</code>,
                  <code>---</code>,
                  <code>layout:</code>,
                  <code>slots:</code>,
                  <code>::slot::</code>,
                  <code>::notes::</code>,
                )}
              </Hint>
            </FieldRow>
          </FormStack>
        </Panel>
      ) : (
        <div
          className={cn(
            "grid items-start gap-4",
            strip ? (side && own >= 560 ? "grid-cols-[minmax(0,1fr)_300px]" : "grid-cols-[minmax(0,1fr)]") : side ? "grid-cols-[172px_minmax(0,1fr)_minmax(300px,360px)]" : "grid-cols-[172px_minmax(0,1fr)]",
          )}
        >
          {/* The slides, numbered; drag to reorder, right click for more. */}
          <div className={cn("flex flex-col gap-2 rounded-xl border border-line bg-surface p-2", strip ? "col-span-full min-w-0" : "sticky top-3 max-h-[calc(100vh-190px)] overflow-auto")}>
            <div className="flex items-center px-1 text-xs text-fg-2">
              <span>
                {tn(slides.length, "{n} slide", "{n} slides")}
              </span>
              <span className="flex-1" />
              <IconButton icon="grid_view" label={t("All slides at once")} pressed={grid} size="sm" onClick={() => setGrid((v) => !v)} />
              <IconButton icon="add" label={t("Add slide")} size="sm" onClick={() => addSlide(view?.layout && view.layout !== "title" ? view.layout : (theme.default ?? "content"))} />
            </div>
            <div ref={thumbs} className={cn("flex gap-2", strip ? "overflow-x-auto" : "flex-col")} role="list" aria-label={t("Slides")}>
              {slides.map((s, i) => (
                <div
                  key={i}
                  role="listitem"
                  aria-current={i === idx}
                  draggable
                  className={cn("group relative flex flex-none items-start gap-1.5", dragThumb === i && "opacity-40")}
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = "move";
                    setDragThumb(i);
                  }}
                  onDragOver={(e) => {
                    if (dragThumb !== null) e.preventDefault();
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragThumb !== null) moveSlide(dragThumb, i);
                    setDragThumb(null);
                  }}
                  onDragEnd={() => setDragThumb(null)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    pick(i);
                    setThumbMenu({ i, x: e.clientX, y: e.clientY });
                  }}
                >
                  <span className={cn("w-4 pt-1 text-right text-2xs", i === idx ? "font-semibold text-fg" : "text-fg-2")}>{i + 1}</span>
                  <button
                    type="button"
                    data-thumb
                    aria-label={isHidden(s) ? t("Slide {n} (hidden)", { n: i + 1 }) : t("Slide {n}", { n: i + 1 })}
                    className={cn("min-w-0 flex-1 overflow-hidden rounded-md border-2", i === idx ? "border-accent" : "border-transparent hover:border-line-strong", isHidden(s) && "opacity-45")}
                    title={firstLine(s)}
                    onClick={() => pick(i)}
                    onKeyDown={(e) => {
                      if (e.key === "Backspace" || e.key === "Delete") {
                        e.preventDefault();
                        removeSlide(i);
                      } else if (e.key === "ArrowDown" && e.altKey) moveSlide(i, i + 1);
                      else if (e.key === "ArrowUp" && e.altKey) moveSlide(i, i - 1);
                    }}
                  >
                    <Thumb slide={s} theme={theme} asset={asset} width={136} number={numberOf(i)} />
                  </button>
                  {others.some((o) => o.slide === i + 1) && (
                    <span className="pointer-events-none absolute left-6 top-1 flex gap-0.5" aria-label={t("{names} here", { names: others.filter((o) => o.slide === i + 1).map((o) => o.who).join(", ") })}>
                      {others.filter((o) => o.slide === i + 1).map((o) => <span key={o.client} className="h-2.5 w-2.5 rounded-full border border-white" style={{ background: o.color }} />)}
                    </span>
                  )}
                  {openOn(i + 1) > 0 && <span className="pointer-events-none absolute right-1 bottom-1 rounded-full bg-[#f59e0b] px-1.5 text-3xs font-semibold text-black" aria-label={t("{n} open comments", { n: openOn(i + 1) })}>{openOn(i + 1)}</span>}
                  {isHidden(s) && <Icon name="visibility_off" className="ms-sm pointer-events-none absolute left-[calc(50%+4px)] top-[calc(50%-10px)] text-fg-2" />}
                  {slideWarnings(i + 1).length > 0 && <Icon name={slideWarnings(i + 1).some((w) => w.level === "error") ? "error" : "warning"} className={cn("ms-sm absolute left-6 top-1", slideWarnings(i + 1).some((w) => w.level === "error") ? "text-bad" : "text-ask")} />}
                  <span className="absolute right-1 top-1 hidden gap-0.5 rounded-md bg-surface/90 group-hover:flex">
                    <IconButton icon="content_copy" label={t("Duplicate slide {n}", { n: i + 1 })} size="sm" onClick={() => duplicateSlide(i)} />
                    <IconButton icon="delete" label={t("Remove slide {n}", { n: i + 1 })} size="sm" disabled={slides.length <= 1} onClick={() => removeSlide(i)} />
                  </span>
                </div>
              ))}
            </div>
          </div>
          {thumbMenu && (
            <Menu label={t("Slide actions")} onClose={() => setThumbMenu(null)} className="fixed w-[220px]" style={{ left: thumbMenu.x, top: thumbMenu.y }}>
              <MenuItem icon="library_add" title={t("Duplicate")} onClick={() => (duplicateSlide(thumbMenu.i), setThumbMenu(null))} />
              <MenuItem icon={isHidden(slides[thumbMenu.i]) ? "visibility" : "visibility_off"} title={isHidden(slides[thumbMenu.i]) ? t("Show") : t("Hide")} sub={t("Hidden slides stay out of present mode and the exports")} onClick={() => (toggleHidden(thumbMenu.i), setThumbMenu(null))} />
              <MenuItem icon="arrow_upward" title={t("Move up")} keys="⌥↑" disabled={thumbMenu.i === 0} onClick={() => (moveSlide(thumbMenu.i, thumbMenu.i - 1), setThumbMenu(null))} />
              <MenuItem icon="arrow_downward" title={t("Move down")} keys="⌥↓" disabled={thumbMenu.i >= slides.length - 1} onClick={() => (moveSlide(thumbMenu.i, thumbMenu.i + 1), setThumbMenu(null))} />
              <MenuSep />
              <MenuItem icon="delete" title={t("Delete")} keys="⌫" danger disabled={slides.length <= 1} onClick={() => (removeSlide(thumbMenu.i), setThumbMenu(null))} />
            </Menu>
          )}

          {/* The slide itself — or all of them. */}
          {grid ? (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-4" role="list" aria-label={t("All slides")}>
              {slides.map((s, i) => (
                <button
                  key={i}
                  type="button"
                  role="listitem"
                  className={cn("flex flex-col gap-1 rounded-md p-1 text-left hover:bg-surface-2", i === idx && "ring-2 ring-accent", isHidden(s) && "opacity-45")}
                  onClick={() => {
                    pick(i);
                    setGrid(false);
                  }}
                >
                  <Thumb slide={s} theme={theme} asset={asset} width={280} number={numberOf(i)} />
                  <span className="text-xs text-fg-2">
                    {i + 1} · {firstLine(s) || s.layout}
                    {isHidden(s) ? ` · ${t("hidden")}` : ""}
                  </span>
                </button>
              ))}
            </div>
          ) : (
            slide &&
            view && (
              <div className="flex min-w-0 flex-col items-center gap-2">
                <Stage
                  view={view}
                  theme={theme}
                  slide={slide}
                  number={numberOf(idx)}
                  zoom={zoom}
                  selected={sel}
                  editing={editSlot}
                  onSelect={(names) => {
                    setSel(names);
                    if (sourceSlot && !names.includes(sourceSlot)) setSourceSlot(null);
                  }}
                  onEditing={setEditSlot}
                  onSource={(n) => {
                    const s = view.slots.find((x) => x.name === n);
                    if (s?.kind === "image") {
                      pickFor.current = n;
                      picker.current?.click();
                    } else {
                      setSourceSlot(n);
                    }
                  }}
                  onPatches={(changes, mark) => setSlide(withPatches(slide, changes), mark)}
                  onText={(n, md) => setSlotText(n, md)}
                  onRemove={removeBoxes}
                  onDuplicate={duplicateBoxes}
                  onCopy={copyBoxes}
                  onPaste={() => pasteBoxes()}
                  canPaste={pasteTick >= 0 && clipboard.length > 0}
                  onAsk={askAbout}
                  onFormat={() => {
                    setSourceSlot(null);
                    setPanel("format");
                  }}
                  onDropFile={(f) => void insertPicture(f)}
                  onWidth={setStageW}
                  pins={pins}
                  others={others.filter((o) => o.slide === idx + 1 && o.slot).map((o) => ({ slot: o.slot!, who: o.who, color: o.color }))}
                  onComments={openComments}
                />
                {slideWarnings(idx + 1).length > 0 && (
                  <div className="w-full" style={{ maxWidth: stageW || undefined }}>
                    <Warnings items={slideWarnings(idx + 1)} />
                  </div>
                )}
                <div className="flex w-full items-center gap-0.5" style={{ maxWidth: stageW || undefined }}>
                  <button type="button" className="flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-xs text-fg-2 hover:text-fg" aria-expanded={notesOpen} onClick={() => setNotesOpen((v) => !v)}>
                    <Icon name={notesOpen ? "expand_less" : "expand_more"} className="ms-sm" />
                    {t("Speaker notes")}
                    {slide.notes?.trim() && <span className="size-1.5 rounded-full bg-signal" />}
                  </button>
                  <BarGap />
                  <ZoomControl k={scale} onZoom={zoomBy} onFit={() => setZoom(null)} fitLabel={t("Zoom: fit the slide")} />
                  <KeysHelp keys={KEYS} />
                </div>
                <div className="flex w-full flex-col gap-2" style={{ maxWidth: stageW || undefined }}>
                  {notesOpen && <TextArea value={slide.notes ?? ""} aria-label={t("Speaker notes")} rows={3} placeholder={t("What you say on this slide")} onChange={(e) => setSlide({ notes: e.target.value }, "notes")} />}
                  {/* With the chat beside the slide that is where to ask. */}
                  {!chatShown && (
                  <form
                    className="mt-1 flex items-center gap-2 rounded-2xl border border-line bg-surface px-3 py-1.5"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void sendToAgent();
                    }}
                  >
                    <Icon name="auto_awesome" className="ms-sm text-fg-2" />
                    <input ref={askInput} value={ask} aria-label={t("Ask an agent")} placeholder={t("Ask an agent to change slide {n} or the deck…", { n: idx + 1 })} className="h-8 min-w-0 flex-1 border-0 bg-transparent text-sm text-fg outline-none placeholder:text-fg-2" onChange={(e) => setAsk(e.target.value)} />
                    <IconButton icon="arrow_upward" label={t("Send to an agent")} size="sm" disabled={!ask.trim()} onClick={() => void sendToAgent()} />
                  </form>
                  )}
                </div>
              </div>
            )
          )}

          {/* Beside the slide: a box's source, the format, the design, the chat, the slide's markdown. */}
          {sourceView && slide ? (
            <SourcePanel key={`${idx}:${sourceView.name}`} s={sourceView} onChange={(md) => setSlotText(sourceView.name, md, `src:${sourceView.name}`)} onClose={() => setSourceSlot(null)} />
          ) : panel === "format" && slide && view ? (
            <FormatPanel theme={theme} slide={slide} view={view} selected={sel} assets={detail.assets} onPatches={(changes, mark) => setSlide(withPatches(slide, changes), mark)} onSlide={(patch) => setSlide(patch)} numbers={draft.numbers !== false} onNumbers={(on) => update((d) => ({ ...d, numbers: on }))} onUpload={upload} onClose={() => setPanel("none")} />
          ) : panel === "design" ? (
            <DesignPanel themes={themes} current={draft.template} css={draft.css} slide={slide} asset={asset} onTemplate={(tp) => update((d) => ({ ...d, template: tp }))} onCss={(css) => update((d) => ({ ...d, css }), "css")} onClose={() => setPanel("none")} />
          ) : panel === "history" ? (
            <HistoryPanel
              at={at}
              theme={theme}
              asset={asset}
              onRestore={(v) => {
                update((d) => ({ ...d, title: v.deck.title || d.title, template: v.deck.template || d.template, css: v.deck.css ?? "", numbers: v.deck.numbers !== false, slides: v.deck.slides.map((x) => ({ ...x, extra: { ...x.extra } })) }));
                setSelected(0);
                setNotice(t("Restored the version from {at}. ⌘Z takes it back; the version before it is in the history too.", { at: new Date(v.at).toLocaleString(locale) }));
              }}
              onClose={() => setPanel("none")}
            />
          ) : panel === "comments" ? (
            <CommentsPanel at={at} comments={comments} slide={idx + 1} slot={commentSlot} onSlot={setCommentSlot} onGo={(n, slot) => (pick(n - 1), slot && setSel([slot]))} onClose={() => setPanel("none")} />
          ) : panel === "markdown" && slide ? (
            <SidePanel label={t("This slide's markdown")} icon="notes" title={t("This slide's markdown")} closeLabel={t("Close the markdown")} onClose={() => setPanel("none")}>
              <div className="flex flex-wrap gap-1 text-xs text-fg-2">
                {t("Slots:")}
                {view?.slots.map((s) => (
                  <code key={s.name} className="rounded bg-surface-2 px-1" title={s.required ? t("{kind}, required", { kind: s.kind }) : s.kind}>
                    {s.name === "title" ? "# title" : `::${s.name}::`}
                  </code>
                ))}
              </div>
              <TextArea value={slide.content} aria-label={t("Slide content")} spellCheck={false} className="min-h-[380px] font-mono text-sm leading-5" onChange={(e) => setSlide({ content: e.target.value }, "md")} />
              {detail.assets.length > 0 && <span className="text-xs text-fg-2">{t("Pictures: {list}", { list: detail.assets.join(", ") })}</span>}
            </SidePanel>
          ) : null}
        </div>
      )}
    </div>
    </FocusFrame>
    </ChatNote.Provider>
  );

  async function saveSource() {
    if (source === null) return;
    setSaving(true);
    setError("");
    const r = await api.request("presentations.save", { name, query, body: { source } });
    setSaving(false);
    if (!r.ok) return setError(failure(r));
    seen.current = r.data.updatedAt;
    past.current.push({ draft: draftRef.current!, at: Date.now() });
    setDraft(draftOf(r.data));
    setSource(r.data.source);
    setDirty(false);
  }
  async function remove() {
    const r = await api.request("presentations.delete", { name, query });
    if (!r.ok) return setError(failure(r));
    navigate(back, { replace: true });
  }
}

/** The theme's layouts to choose from, as they look: empty for a new slide, with the slide's own content for one that is there. */
function LayoutGrid({ layouts, theme, asset, slide, current, onPick }: { layouts: [string, { description?: string }][]; theme: PresentationDetail["theme"]; asset: (s: string) => string; slide?: SlideDef; current?: string; onPick: (layout: string) => void }) {
  return (
    <div className="grid grid-cols-2 gap-1">
      {layouts.map(([name, l]) => (
        <button key={name} type="button" role="menuitem" aria-current={name === current || undefined} className={cn("flex cursor-pointer flex-col items-start gap-1 rounded-md border-2 bg-transparent p-1 text-left hover:bg-surface-2", name === current ? "border-accent" : "border-transparent")} title={l.description} onClick={() => onPick(name)}>
          <Thumb slide={slide ? { ...slide, layout: name } : { layout: name, extra: {}, content: "" }} theme={theme} asset={asset} width={142} />
          <span className="text-xs text-fg">{name}</span>
        </button>
      ))}
    </div>
  );
}
