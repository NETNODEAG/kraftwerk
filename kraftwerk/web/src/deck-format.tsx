import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Icon } from "./shared";
import { cn, Segmented, ToolButton } from "./ui";
import type { SlideDef } from "./types";
import { stageHeight, type SlideView, type SlotView, type StageTemplate } from "../../src/core/presentations/html";
import { PPI, STAGE_W, type SlotPatch } from "../../src/core/presentations/layout";
import { CHART_KINDS, chartSource, parseChart, type ChartData } from "../../src/core/presentations/chart";
import { round, FONT_CHOICES } from "./deck-stage";
import { t, tn } from "./i18n";

/* ---------- the format panel ---------- */

const num = (v: string): number | undefined => (v.trim() === "" || Number.isNaN(Number(v)) ? undefined : Number(v));

function NumberField({ label, value, step = 0.05, min, max, onChange }: { label: string; value: number | undefined; step?: number; min?: number; max?: number; onChange: (v: number | undefined) => void }) {
  const [text, setText] = useState(value === undefined ? "" : String(value));
  useEffect(() => setText(value === undefined ? "" : String(value)), [value]);
  return (
    <label className="flex min-w-0 flex-1 items-center gap-1 rounded-md border border-line bg-bg px-1.5">
      <span className="text-2xs text-fg-2">{label}</span>
      <input
        aria-label={label}
        type="number"
        value={text}
        step={step}
        min={min}
        max={max}
        className="h-7 w-full min-w-0 border-0 bg-transparent text-xs tabular-nums text-fg outline-none"
        onChange={(e) => {
          setText(e.target.value);
          const n = num(e.target.value);
          if (n !== undefined || e.target.value === "") onChange(n);
        }}
      />
    </label>
  );
}

/** A row of swatches' names for a screen reader: the row, "none", a theme color, a color of your own. */
const SWATCHES = {
  background: { label: t("background"), none: t("background none"), color: (color: string) => t("background {color}", { color }), custom: t("background custom") },
  text: { label: t("text color"), none: t("text color none"), color: (color: string) => t("text color {color}", { color }), custom: t("text color custom") },
  fill: { label: t("fill"), none: t("fill none"), color: (color: string) => t("fill {color}", { color }), custom: t("fill custom") },
  border: { label: t("border color"), none: t("border color none"), color: (color: string) => t("border color {color}", { color }), custom: t("border color custom") },
};

function Swatches({ of, theme, value, allowNone, onChange }: { of: keyof typeof SWATCHES; theme: StageTemplate; value?: string; allowNone?: boolean; onChange: (v: string | undefined) => void }) {
  const custom = value && /^#/.test(value) ? value : undefined;
  const label = SWATCHES[of];
  return (
    <div className="flex flex-wrap items-center gap-1" role="group" aria-label={label.label}>
      {allowNone && (
        <button type="button" aria-label={label.none} title={t("none")} aria-pressed={!value} className={cn("grid size-5 place-items-center rounded-full border text-fg-2", !value ? "border-accent ring-2 ring-accent/40" : "border-line-strong")} onClick={() => onChange(undefined)}>
          <Icon name="block" className="text-[13px]" />
        </button>
      )}
      {Object.entries(theme.colors).map(([n, hex]) => (
        <button key={n} type="button" aria-label={label.color(n)} title={n} aria-pressed={value === n} className={cn("size-5 rounded-full border", value === n ? "border-accent ring-2 ring-accent/40" : "border-line-strong")} style={{ background: hex }} onClick={() => onChange(n)} />
      ))}
      <label className={cn("relative grid size-5 cursor-pointer place-items-center overflow-hidden rounded-full border", custom ? "border-accent ring-2 ring-accent/40" : "border-line-strong")} title={t("custom color")} style={{ background: custom ?? "conic-gradient(red, yellow, lime, aqua, blue, magenta, red)" }}>
        <input type="color" aria-label={label.custom} className="absolute inset-0 cursor-pointer opacity-0" value={custom ?? "#888888"} onChange={(e) => onChange(e.target.value.toUpperCase())} />
      </label>
    </div>
  );
}

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="flex flex-col gap-1.5 border-t border-line pt-2.5 first:border-t-0 first:pt-0">
    <div className="text-2xs font-semibold uppercase tracking-wider text-fg-2">{title}</div>
    {children}
  </div>
);

/**
 * Everything a box can be (position, rotation, type, colors, fill, corners,
 * border, shadow, opacity, layer, how a picture fits) — or, with nothing
 * selected, the slide: its background (a color or a picture), whether it
 * is shown. Changes land as the slide's own settings.
 */
export function FormatPanel({
  theme,
  slide,
  view,
  selected,
  assets,
  onPatches,
  onSlide,
  numbers,
  onNumbers,
  onUpload,
  onClose,
}: {
  theme: StageTemplate;
  slide: SlideDef;
  view: SlideView;
  selected: string[];
  assets: string[];
  onPatches: (changes: Record<string, SlotPatch | null>, mark?: string) => void;
  onSlide: (patch: Partial<SlideDef>) => void;
  /** The deck's slide numbers: on unless its headmatter says `numbers: false`. */
  numbers: boolean;
  onNumbers: (on: boolean) => void;
  onUpload: (f: File) => Promise<string | null>;
  onClose: () => void;
}) {
  const sel = view.slots.filter((s) => selected.includes(s.name));
  const one = sel.length === 1 ? sel[0] : null;
  const set = (patch: SlotPatch, mark?: string) => onPatches(Object.fromEntries(sel.map((s) => [s.name, patch])), mark);
  const canvasW = STAGE_W / PPI;
  const canvasH = stageHeight(theme.size) / PPI;
  const pick = useRef<HTMLInputElement>(null);
  const bgIsPicture = !!slide.background && /\.(png|jpe?g|gif|webp|svg|avif)$/i.test(slide.background);
  return (
    <div className="sticky top-3 flex max-h-[calc(100vh-130px)] flex-col gap-3 overflow-auto rounded-xl border border-line bg-surface p-3 text-sm" role="region" aria-label={t("format")}>
      <div className="flex items-center gap-2">
        <Icon name="tune" className="ms-sm text-fg-2" />
        <span className="font-semibold">{one ? one.name : sel.length > 1 ? tn(sel.length, "{n} box", "{n} boxes") : t("Slide")}</span>
        <span className="flex-1" />
        <ToolButton aria-label={t("close format")} onClick={onClose}>
          <Icon name="close" className="ms-sm" />
        </ToolButton>
      </div>
      {sel.length === 0 ? (
        <>
          <Section title={t("Background")}>
            <Swatches of="background" theme={theme} value={bgIsPicture ? undefined : slide.background} allowNone onChange={(v) => onSlide({ background: v })} />
            <div className="flex flex-wrap items-center gap-1.5">
              <select aria-label={t("background picture")} className="h-7 min-w-0 flex-1 rounded-md border border-line bg-bg px-1 text-xs text-fg" value={bgIsPicture ? slide.background : ""} onChange={(e) => onSlide({ background: e.target.value || undefined })}>
                <option value="">{t("no picture")}</option>
                {assets.map((a) => (
                  <option key={a} value={a}>
                    {a.replace(/^assets\//, "")}
                  </option>
                ))}
              </select>
              <ToolButton framed title={t("upload a picture as background")} onClick={() => pick.current?.click()}>
                <Icon name="upload" className="ms-sm" />
              </ToolButton>
              <input
                ref={pick}
                type="file"
                accept="image/png,image/jpeg,image/gif"
                className="hidden"
                aria-label={t("background picture file")}
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (!f) return;
                  const path = await onUpload(f);
                  if (path) onSlide({ background: path });
                }}
              />
            </div>
          </Section>
          <Section title={t("Slide")}>
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                aria-label={t("hide slide")}
                checked={slide.extra?.hidden === true}
                onChange={(e) => {
                  const extra = { ...slide.extra };
                  if (e.target.checked) extra.hidden = true;
                  else delete extra.hidden;
                  onSlide({ extra });
                }}
              />
              {t("hidden — kept in the deck, left out of present mode and the exports")}
            </label>
            {/* Slide numbers like an Insert › slide numbers dialog: the deck's switch, then this slide's. The theme draws them (title and section slides usually go without). */}
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" aria-label={t("slide numbers")} checked={numbers} onChange={(e) => onNumbers(e.target.checked)} />
              {t("slide numbers — on every slide of the deck")}
            </label>
            <label className={cn("flex items-center gap-2 text-xs", !numbers && "opacity-50")}>
              <input
                type="checkbox"
                aria-label={t("number on this slide")}
                disabled={!numbers}
                checked={numbers && slide.extra?.number !== false}
                onChange={(e) => {
                  const extra = { ...slide.extra };
                  if (e.target.checked) delete extra.number;
                  else extra.number = false;
                  onSlide({ extra });
                }}
              />
              {t("number on this slide")}
            </label>
            <label className="flex items-center gap-2 text-xs">
              <span className="w-[70px] text-fg-2">{t("transition")}</span>
              <select aria-label={t("transition")} className="h-7 min-w-0 flex-1 rounded-md border border-line bg-bg px-1 text-xs text-fg" value={slide.transition ?? ""} onChange={(e) => onSlide({ transition: e.target.value || undefined })}>
                <option value="">{t("fade (default)")}</option>
                <option value="slide">{t("slide in")}</option>
                <option value="zoom">{t("zoom in")}</option>
                <option value="none">{t("none (cut)")}</option>
              </select>
            </label>
          </Section>
          <span className="text-xs text-fg-2">{t("Select a box on the slide (⇧ or a frame for several) to format it.")}</span>
        </>
      ) : (
        <>
          {one && (
            <Section title={t("Position")}>
              <div className="flex gap-1">
                <NumberField label="x" value={one.x} onChange={(v) => v !== undefined && set({ x: v }, "pos")} />
                <NumberField label="y" value={one.y} onChange={(v) => v !== undefined && set({ y: v }, "pos")} />
              </div>
              <div className="flex gap-1">
                <NumberField label="w" value={one.w} min={0.1} onChange={(v) => v && set({ w: v }, "pos")} />
                <NumberField label="h" value={one.h} min={0.1} onChange={(v) => v && set({ h: v }, "pos")} />
                <NumberField label="°" value={one.rotate ?? 0} step={1} onChange={(v) => set({ rotate: v || undefined }, "rot")} />
              </div>
              <div className="flex gap-1" role="group" aria-label={t("align to slide")}>
                {(
                  [
                    ["left", "align_horizontal_left", { x: 0 }, t("to slide left"), t("to the slide's left")],
                    ["center", "align_horizontal_center", { x: round(canvasW / 2 - one.w / 2) }, t("to slide center"), t("to the slide's center")],
                    ["right", "align_horizontal_right", { x: round(canvasW - one.w) }, t("to slide right"), t("to the slide's right")],
                    ["top", "align_vertical_top", { y: 0 }, t("to slide top"), t("to the slide's top")],
                    ["middle", "align_vertical_center", { y: round(canvasH / 2 - one.h / 2) }, t("to slide middle"), t("to the slide's middle")],
                    ["bottom", "align_vertical_bottom", { y: round(canvasH - one.h) }, t("to slide bottom"), t("to the slide's bottom")],
                  ] as const
                ).map(([n, icon, patch, label, title]) => (
                  <ToolButton key={n} framed aria-label={label} title={title} onClick={() => set(patch)}>
                    <Icon name={icon} className="ms-sm" />
                  </ToolButton>
                ))}
              </div>
            </Section>
          )}
          {sel.some((s) => s.kind !== "image" && s.kind !== "embed") && (
            <Section title={t("Type")}>
              <select aria-label={t("font family")} className="h-7 rounded-md border border-line bg-bg px-1 text-xs text-fg" value={one?.font ?? "body"} onChange={(e) => set({ font: e.target.value === "body" ? undefined : e.target.value })}>
                <option value="body">{t("{font} (body)", { font: theme.fonts.body })}</option>
                <option value="heading">{t("{font} (heading)", { font: theme.fonts.heading })}</option>
                {FONT_CHOICES.filter((f) => f !== theme.fonts.body && f !== theme.fonts.heading).map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
              <div className="flex flex-wrap items-center gap-1">
                <NumberField label="pt" value={one?.size ?? 18} step={1} min={4} onChange={(v) => v && set({ size: v }, "size")} />
                <ToolButton framed pressed={!!(one?.bold)} aria-label={t("bold")} onClick={() => set({ bold: !one?.bold || undefined })}>
                  <Icon name="format_bold" className="ms-sm" />
                </ToolButton>
                <ToolButton framed pressed={!!(one?.italic)} aria-label={t("italic")} onClick={() => set({ italic: !one?.italic || undefined })}>
                  <Icon name="format_italic" className="ms-sm" />
                </ToolButton>
                <ToolButton framed pressed={!!(one?.underline)} aria-label={t("underline")} onClick={() => set({ underline: !one?.underline || undefined })}>
                  <Icon name="format_underlined" className="ms-sm" />
                </ToolButton>
                <ToolButton framed pressed={!!(one?.strike)} aria-label={t("strikethrough")} onClick={() => set({ strike: !one?.strike || undefined })}>
                  <Icon name="strikethrough_s" className="ms-sm" />
                </ToolButton>
              </div>
              <div className="flex gap-1">
                {(["left", "center", "right"] as const).map((a) => (
                  <ToolButton key={a} framed pressed={(one?.align ?? "left") === a} aria-label={`text ${a}`} onClick={() => set({ align: a })}>
                    <Icon name={`format_align_${a}`} className="ms-sm" />
                  </ToolButton>
                ))}
                <span className="w-2" />
                {(["top", "middle", "bottom"] as const).map((a) => (
                  <ToolButton key={a} framed pressed={(one?.valign ?? "top") === a} aria-label={`text ${a}`} onClick={() => set({ valign: a })}>
                    <Icon name={a === "top" ? "vertical_align_top" : a === "middle" ? "vertical_align_center" : "vertical_align_bottom"} className="ms-sm" />
                  </ToolButton>
                ))}
              </div>
              <span className="text-xs text-fg-2">{t("Text color")}</span>
              <Swatches of="text" theme={theme} value={one?.color} onChange={(v) => set({ color: v })} />
            </Section>
          )}
          <Section title={t("Box")}>
            <span className="text-xs text-fg-2">{t("Fill")}</span>
            <Swatches of="fill" theme={theme} value={one?.fill} allowNone onChange={(v) => set({ fill: v })} />
            <div className="flex gap-1">
              <NumberField label={t("corners")} value={one?.radius} step={1} min={0} onChange={(v) => set({ radius: v || undefined }, "radius")} />
              <NumberField label={t("border")} value={one?.border} step={0.5} min={0} onChange={(v) => set({ border: v || undefined }, "border")} />
            </div>
            {!!one?.border && (
              <>
                <span className="text-xs text-fg-2">{t("Border color")}</span>
                <Swatches of="border" theme={theme} value={one?.borderColor} onChange={(v) => set({ borderColor: v })} />
              </>
            )}
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" aria-label={t("shadow")} checked={!!one?.shadow} onChange={(e) => set({ shadow: e.target.checked || undefined })} />
              {t("shadow")}
            </label>
            <label className="flex items-center gap-2 text-xs">
              <span className="text-fg-2">{t("opacity")}</span>
              <input type="range" aria-label={t("opacity")} min={0.1} max={1} step={0.05} value={one?.opacity ?? 1} className="flex-1" onChange={(e) => set({ opacity: Number(e.target.value) >= 1 ? undefined : Number(e.target.value) }, "opacity")} />
              <span className="w-9 text-right tabular-nums">{Math.round((one?.opacity ?? 1) * 100)}%</span>
            </label>
            {sel.some((s) => s.kind === "image") && (
              <label className="flex items-center gap-2 text-xs">
                <span className="text-fg-2">{t("picture")}</span>
                <select aria-label={t("picture fit")} className="h-7 rounded-md border border-line bg-bg px-1 text-xs text-fg" value={one?.fit ?? "contain"} onChange={(e) => set({ fit: e.target.value === "cover" ? "cover" : undefined })}>
                  <option value="contain">{t("fits inside the box")}</option>
                  <option value="cover">{t("fills the box (cropped)")}</option>
                </select>
              </label>
            )}
          </Section>
        </>
      )}
    </div>
  );
}

/** The source of a slot that is not typed on the slide (HTML, chart data, an embed, markdown with HTML), beside it; the slide follows as you type. */
/**
 * A chart's data as a grid, like ChatGPT's chart editor: kind and title,
 * a row per category, a column per series; every change writes the chart
 * block back (`chartSource`), so the slide follows as you type.
 */
function ChartGrid({ data, fenced, onChange }: { data: ChartData; fenced: boolean; onChange: (md: string) => void }) {
  const [c, setC] = useState<ChartData>(data);
  const put = (next: ChartData) => {
    setC(next);
    onChange(chartSource(next, fenced));
  };
  const cell = "h-7 w-full min-w-0 rounded border border-transparent bg-transparent px-1.5 text-xs text-fg outline-none hover:border-line focus:border-accent";
  const setValue = (j: number, i: number, raw: string) => {
    const v = Number(raw.replace(",", "."));
    if (raw.trim() === "" || Number.isNaN(v)) return;
    put({ ...c, series: c.series.map((x, k) => (k === j ? { ...x, values: x.values.map((y, n) => (n === i ? v : y)) } : x)) });
  };
  return (
    <div className="flex flex-col gap-2" role="group" aria-label={t("chart data")}>
      <div className="flex gap-2">
        <select value={c.kind} aria-label={t("chart kind")} className="h-8 rounded-md border border-line bg-bg px-1.5 text-xs text-fg" onChange={(e) => put({ ...c, kind: e.target.value as ChartData["kind"] })}>
          {CHART_KINDS.map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <input value={c.title ?? ""} aria-label={t("chart title")} placeholder={t("title")} className="h-8 min-w-0 flex-1 rounded-md border border-line bg-bg px-2 text-xs text-fg outline-none focus:border-accent" onChange={(e) => put({ ...c, title: e.target.value || undefined })} />
      </div>
      <div className="max-h-[360px] overflow-auto rounded-md border border-line">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="bg-surface-2">
              <th className="w-[34%] p-0.5" />
              {c.series.map((x, j) => (
                <th key={j} className="p-0.5">
                  <div className="flex items-center">
                    <input value={x.name} aria-label={t("series {n} name", { n: j + 1 })} className={cn(cell, "font-semibold")} onChange={(e) => put({ ...c, series: c.series.map((y, k) => (k === j ? { ...y, name: e.target.value } : y)) })} />
                    {c.series.length > 1 && (
                      <button type="button" className="text-fg-2 hover:text-bad" aria-label={t("remove series {n}", { n: j + 1 })} onClick={() => put({ ...c, series: c.series.filter((_, k) => k !== j) })}>
                        <Icon name="close" className="ms-sm" />
                      </button>
                    )}
                  </div>
                </th>
              ))}
              <th className="w-7 p-0.5">
                <button type="button" className="text-fg-2 hover:text-fg" aria-label={t("add series")} onClick={() => put({ ...c, series: [...c.series, { name: `Series ${c.series.length + 1}`, values: c.categories.map(() => 0) }] })}>
                  <Icon name="add" className="ms-sm" />
                </button>
              </th>
            </tr>
          </thead>
          <tbody>
            {c.categories.map((cat, i) => (
              <tr key={i} className="border-t border-line">
                <td className="p-0.5">
                  <input value={cat} aria-label={t("category {n}", { n: i + 1 })} className={cell} onChange={(e) => put({ ...c, categories: c.categories.map((y, n) => (n === i ? e.target.value : y)) })} />
                </td>
                {c.series.map((x, j) => (
                  <td key={j} className="p-0.5">
                    <input defaultValue={String(x.values[i])} inputMode="decimal" aria-label={`${x.name || t("series {n}", { n: j + 1 })} · ${cat || t("row {n}", { n: i + 1 })}`} className={cn(cell, "text-right tabular-nums")} onChange={(e) => setValue(j, i, e.target.value)} />
                  </td>
                ))}
                <td className="p-0.5 text-center">
                  {c.categories.length > 1 && (
                    <button type="button" className="text-fg-2 hover:text-bad" aria-label={t("remove row {n}", { n: i + 1 })} onClick={() => put({ ...c, categories: c.categories.filter((_, n) => n !== i), series: c.series.map((x) => ({ ...x, values: x.values.filter((_, n) => n !== i) })) })}>
                      <Icon name="close" className="ms-sm" />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button type="button" className="flex w-fit items-center gap-1 text-xs text-fg-2 hover:text-fg" aria-label={t("add row")} onClick={() => put({ ...c, categories: [...c.categories, `Item ${c.categories.length + 1}`], series: c.series.map((x) => ({ ...x, values: [...x.values, 0] })) })}>
        <Icon name="add" className="ms-sm" />
        {t("row")}
      </button>
    </div>
  );
}

export function SourcePanel({ s, onChange, onClose }: { s: SlotView; onChange: (md: string) => void; onClose: () => void }) {
  const [text, setText] = useState(s.md ?? "");
  const parse = (): ChartData | null => {
    if (s.kind !== "chart") return null;
    try {
      return parseChart(s.md ?? "");
    } catch {
      return null;
    }
  };
  const [mode, setMode] = useState<"data" | "source">(() => (parse() ? "data" : "source"));
  // Read again on each switch to "data": the source may have changed meanwhile (a source that does not parse stays in source).
  const chart = useMemo(parse, [s.kind, mode]); // eslint-disable-line react-hooks/exhaustive-deps
  const what = s.kind === "chart" ? t("chart data (YAML)") : s.kind === "embed" ? t("embed: a URL, or a whole page (scripts run, sandboxed)") : s.kind === "html" ? "HTML" : t("markdown (with HTML)");
  return (
    <div className="sticky top-3 flex flex-col gap-2 rounded-xl border border-line bg-surface p-3" role="region" aria-label={t("{name} source", { name: s.name })}>
      <div className="flex items-center gap-2">
        <Icon name={s.kind === "chart" ? "bar_chart" : s.kind === "embed" ? "public" : "code"} className="ms-sm text-fg-2" />
        <span className="text-sm font-semibold">{s.name}</span>
        <span className="text-xs text-fg-2">{what}</span>
        <span className="flex-1" />
        {s.kind === "chart" && (
          <Segmented label={t("chart editor")} value={mode} items={[{ id: "data", label: t("data") }, { id: "source", label: t("source") }]} onChange={(m) => (m === "source" && setText(s.md ?? ""), setMode(m))} />
        )}
        <ToolButton aria-label={t("close source")} onClick={onClose}>
          <Icon name="close" className="ms-sm" />
        </ToolButton>
      </div>
      {chart && mode === "data" ? (
        <ChartGrid data={chart} fenced={/^\s*```/.test(s.md ?? "")} onChange={(md) => (setText(md), onChange(md))} />
      ) : (
      <textarea
        value={text}
        aria-label={t("{name} source text", { name: s.name })}
        spellCheck={false}
        autoFocus
        className="min-h-[340px] resize-y rounded-md border border-line bg-bg p-2 font-mono text-sm leading-5 text-fg outline-none focus:border-accent"
        onChange={(e) => {
          setText(e.target.value);
          onChange(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
          if (e.key === "Tab") {
            e.preventDefault();
            const el = e.currentTarget;
            const at = el.selectionStart;
            const next = `${text.slice(0, at)}  ${text.slice(el.selectionEnd)}`;
            setText(next);
            onChange(next);
            requestAnimationFrame(() => el.setSelectionRange(at + 2, at + 2));
          }
        }}
      />
      )}
      {s.error && <span className="text-xs text-bad">{s.error}</span>}
      <span className="text-xs text-fg-2">{s.kind === "chart" ? t("kind: column, bar, line, area, pie or doughnut · categories · series with name and values") : s.kind === "html" ? t("Use the theme's classes (cards, kpis, flow, timeline, callout, compare, cols) or inline styles; SVG works.") : s.kind === "embed" ? t("A page of your own runs in a sandbox: no access to kraftwerk.") : t("Markdown and HTML mixed.")}</span>
    </div>
  );
}
