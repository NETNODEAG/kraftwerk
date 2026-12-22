import { useEffect, useMemo, useState } from "react";
import { useApi } from "./api";
import { navigate } from "./shared";
import { cn } from "./ui";
import { t } from "./i18n";
import { stageHeight } from "../../src/core/presentations/html";
import { STAGE_W } from "../../src/core/presentations/layout";
import { SlideCanvas, useDeckCss, useView } from "./deck-stage";

import { isHidden } from "./deck-editor";
import { DeckAt, queryOf, deckHref, assetOf } from "./deck-shared";

/* ---------- present mode ---------- */

export function PresentMode({ project, name, presenter, start }: DeckAt & { presenter: boolean; start: number }) {
  const at: DeckAt = { project, name };
  const query = queryOf(project);
  const detail = useApi("presentations.get", { name, query }, { interval: 10_000 });
  const all = detail?.deck.slides ?? [];
  // Hidden slides are not shown; `start` counts the deck's slides as the editor numbers them.
  const shown = all.map((s, i) => ({ s, i })).filter((x) => !isHidden(x.s));
  const firstShown = Math.max(1, shown.findIndex((x) => x.i >= start - 1) + 1);
  const [n, setN] = useState(firstShown);
  const [notes, setNotes] = useState(false);
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });
  const [t0] = useState(Date.now());
  const [now, setNow] = useState(Date.now());
  const count = shown.length;
  const numberAt = (k: number) => (detail?.deck.numbers === false ? undefined : { n: k, of: count });
  const back = deckHref(at);
  const go = (to: number) => setN(Math.min(Math.max(1, to), Math.max(1, count)));
  const theme = detail?.theme;
  useDeckCss(theme ? [theme] : [], detail?.deck.css);
  const asset = useMemo(() => assetOf(at, detail?.updatedAt ?? ""), [name, project, detail?.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const slide = shown[n - 1]?.s;
  const next = shown[n]?.s;
  const view = useView(slide, theme, asset);
  const nextView = useView(next, theme, asset);
  useEffect(() => setN(firstShown), [firstShown]);

  useEffect(() => {
    const onResize = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight" || e.key === " " || e.key === "PageDown" || e.key === "Enter") {
        e.preventDefault();
        setN((v) => Math.min(v + 1, Math.max(1, count)));
      } else if (e.key === "ArrowLeft" || e.key === "PageUp" || e.key === "Backspace") {
        e.preventDefault();
        setN((v) => Math.max(1, v - 1));
      } else if (e.key === "Home") setN(1);
      else if (e.key === "End") setN(Math.max(1, count));
      else if (e.key === "Escape") navigate(back);
      else if (e.key === "n" || e.key === "N") setNotes((v) => !v);
      else if (e.key === "f" || e.key === "F") void document.documentElement.requestFullscreen?.().catch(() => {});
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
      clearInterval(tick);
    };
  }, [count, back]);

  const h = theme ? stageHeight(theme.size) : 900;
  const elapsed = Math.floor((now - t0) / 1000);
  const clock = `${String(Math.floor(elapsed / 60)).padStart(2, "0")}:${String(elapsed % 60).padStart(2, "0")}`;

  if (presenter) {
    const mainW = Math.min(size.w * 0.62, ((size.h - 120) * STAGE_W) / h);
    return (
      <div className="fixed inset-0 z-stage flex select-none flex-col gap-4 bg-[#111] p-6 text-white" role="region" aria-label={t("Presenter view")}>
        <div className="flex items-center gap-4 text-sm text-white/70">
          <button type="button" className="hover:text-white" onClick={() => navigate(back)}>
            {t("← back to the editor (Esc)")}
          </button>
          <span className="flex-1" />
          <span>{detail?.title}</span>
          <span className="tabular-nums" aria-label={t("Slide counter")}>
            {n} / {count}
          </span>
          <span className="text-2xl font-semibold tabular-nums text-white" aria-label={t("Elapsed time")}>
            {clock}
          </span>
        </div>
        <div className="flex min-h-0 flex-1 gap-6">
          <div className="flex flex-col gap-2">
            <span className="text-xs uppercase tracking-wider text-white/50">{t("now")}</span>
            {view && theme && (
              <div role="img" aria-label={t("Slide {n} of {count}", { n, count })}>
                <SlideCanvas view={view} theme={theme} width={mainW} number={numberAt(n)} />
              </div>
            )}
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-3">
            <span className="text-xs uppercase tracking-wider text-white/50">{t("Next@@the one after this")}</span>
            {nextView && theme ? <SlideCanvas view={nextView} theme={theme} width={Math.min(360, size.w * 0.3)} thumb number={numberAt(n + 1)} /> : <span className="text-sm text-white/40">{t("The end")}</span>}
            <span className="mt-2 text-xs uppercase tracking-wider text-white/50">{t("Notes")}</span>
            <div className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap text-xl leading-8 text-white/90" aria-label={t("Speaker notes")}>
              {slide?.notes || <span className="text-white/40">{t("No notes on this slide")}</span>}
            </div>
          </div>
        </div>
      </div>
    );
  }

  const availH = size.h - 36 - (notes ? Math.min(size.h * 0.3, 180) : 0);
  const width = Math.min(size.w, (availH * STAGE_W) / h);
  return (
    <div className="fixed inset-0 z-stage flex select-none flex-col bg-black text-white" role="region" aria-label={t("Presentation")}>
      <div className="relative flex min-h-0 flex-1 items-center justify-center">
        {view && theme ? (
          <div key={n} className={view.transition === "slide" ? "animate-[deckslide_420ms_cubic-bezier(.2,.7,.2,1)] motion-reduce:animate-none" : view.transition === "zoom" ? "animate-[deckzoom_380ms_cubic-bezier(.2,.7,.2,1)] motion-reduce:animate-none" : view.transition === "none" ? "" : "animate-[deckfade_300ms_ease-out] motion-reduce:animate-none"} data-transition={view.transition} role="img" aria-label={t("Slide {n} of {count}", { n, count })}>
            <SlideCanvas view={view} theme={theme} width={width} number={numberAt(n)} />
          </div>
        ) : (
          <span className="text-white/60">{detail ? t("This deck has no slides") : t("Loading…")}</span>
        )}
        <button type="button" className="absolute inset-y-0 left-0 w-1/4 cursor-w-resize opacity-0" aria-label={t("Previous slide")} onClick={() => go(n - 1)} />
        <button type="button" className="absolute inset-y-0 right-0 w-1/4 cursor-e-resize opacity-0" aria-label={t("Next slide")} onClick={() => go(n + 1)} />
      </div>
      {notes && (
        <div className="max-h-[30vh] overflow-auto border-t border-white/20 bg-black/90 px-6 py-3 text-base leading-6 text-white/90" aria-label={t("Speaker notes")}>
          {slide?.notes || <span className="text-white/50">{t("No notes on this slide")}</span>}
        </div>
      )}
      <div className="flex h-9 items-center gap-3 px-4 text-xs text-white/60">
        <button type="button" className="hover:text-white" onClick={() => navigate(back)}>
          {t("← back to the editor (Esc)")}
        </button>
        <span className="flex-1" />
        <span>{detail?.title}</span>
        <span>
          {n} / {count}
        </span>
        <span className="tabular-nums">{clock}</span>
        <button type="button" className={cn("hover:text-white", notes && "text-white")} onClick={() => setNotes((v) => !v)} aria-pressed={notes}>
          {t("Notes (N)")}
        </button>
        <span>{t("Fullscreen (F)")}</span>
      </div>
    </div>
  );
}
