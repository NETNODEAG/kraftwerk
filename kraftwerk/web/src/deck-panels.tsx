import { useEffect, useMemo, useState } from "react";
import { api, failure, live, useApi } from "./api";
import { fmtAgo, Icon } from "./shared";
import { Button, cn, Hint, IconButton } from "./ui";
import type { RenderWarning, SlideDef } from "./types";
import type { DeckComment } from "../../src/core/presentations/index";
import { type StageTemplate } from "../../src/core/presentations/html";
import { Thumb } from "./deck-stage";
import { t, tn, tr, locale } from "./i18n";

import { DeckAt, queryOf } from "./deck-shared";

/** The deck's look: the templates as previews of this slide, and CSS of the deck's own over the theme. */
export function DesignPanel({ themes, current, css, slide, asset, onTemplate, onCss }: { themes: StageTemplate[]; current: string; css: string; slide?: SlideDef; asset: (s: string) => string; onTemplate: (t: string) => void; onCss: (css: string) => void }) {
  const [text, setText] = useState(css);
  return (
    <div className="sticky top-3 flex max-h-[calc(100vh-130px)] flex-col gap-3 overflow-auto rounded-xl border border-line bg-surface p-3" role="region" aria-label={t("design")}>
      <div className="text-sm font-semibold">{t("Theme")}</div>
      <div className="grid grid-cols-2 gap-2">
        {themes.map((th) => (
          <button key={th.slug} type="button" aria-pressed={th.slug === current} aria-label={t("theme {name}", { name: th.name })} className={cn("flex flex-col gap-1 rounded-md border-2 p-1 text-left", th.slug === current ? "border-accent" : "border-transparent hover:border-line-strong")} onClick={() => onTemplate(th.slug)}>
            {slide && <Thumb slide={slide} theme={th} asset={asset} width={150} />}
            <span className="text-xs text-fg">{th.name}</span>
          </button>
        ))}
      </div>
      <Hint>
        {tr(
          "A theme is a folder: <1/> (layouts, colors, fonts, pieces) and <2/> with its fonts and pictures beside it. <3/> starts one from the default; agents can write them too.",
          null,
          <code>templates/&lt;name&gt;/template.yml</code>,
          <code>theme.css</code>,
          <code>kraftwerk presentations templates init &lt;name&gt;</code>,
        )}
      </Hint>
      <div className="text-sm font-semibold">{t("This deck's CSS")}</div>
      <textarea
        value={text}
        aria-label={t("deck css")}
        spellCheck={false}
        placeholder={".layout-title { background: linear-gradient(135deg, #0284c7, #312e81); }\n.slot-title { letter-spacing: -0.03em; }"}
        className="min-h-[180px] resize-y rounded-md border border-line bg-bg p-2 font-mono text-xs leading-5 text-fg outline-none focus:border-accent"
        onChange={(e) => {
          setText(e.target.value);
          onCss(e.target.value);
        }}
      />
      <Hint>
        {tr(
          "Over the theme, for this deck only: <1/> a layout, <2/> a box, <3/> and the other colors as variables, <4/> the slide number.",
          null,
          <code>.layout-&lt;name&gt;</code>,
          <code>.slot-&lt;name&gt;</code>,
          <code>--c-accent</code>,
          <code>attr(data-nn)</code>,
        )}
      </Hint>
    </div>
  );
}

const PRESENCE_COLORS = ["#e11d48", "#7c3aed", "#059669", "#d97706", "#0891b2", "#db2777", "#4f46e5", "#65a30d"];
const colorOf = (client: string) => PRESENCE_COLORS[[...client].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % PRESENCE_COLORS.length];

/**
 * The other editors of this deck (other people, other tabs, apps), live:
 * this tab reports its slide and selected box when they change and every
 * few seconds, and follows `deck.<project>/<name>` on the live connection.
 */
export function usePresence(at: DeckAt, slide: number, slot: string | undefined, ready: boolean): { client: string; who: string; slide: number; slot?: string; color: string }[] {
  const client = useMemo(() => `t${Math.random().toString(36).slice(2, 10)}`, []);
  const [all, setAll] = useState<{ client: string; who: string; slide: number; slot?: string }[]>([]);
  const query = queryOf(at.project);
  const key = at.project ? `${at.project}/${at.name}` : at.name;
  // Following with this tab's id: the server lets it leave the deck when the tab's connection ends.
  useEffect(() => live.subscribe(`deck.${key}@${client}`, {}, (data) => setAll((data as { viewers?: typeof all }).viewers ?? [])), [key, client]);
  useEffect(() => {
    if (!ready) return;
    const beat = () => void api.request("presentations.presence", { name: at.name, query, body: { client, slide, ...(slot ? { slot } : {}) } }).catch(() => {});
    beat();
    const timer = setInterval(beat, 8_000);
    return () => clearInterval(timer);
  }, [key, client, slide, slot, ready]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const leave = () => void api.request("presentations.presence", { name: at.name, query, body: { client, slide: 1, leave: true } }).catch(() => {});
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [key, client]); // eslint-disable-line react-hooks/exhaustive-deps
  return all.filter((v) => v.client !== client).map((v) => ({ ...v, color: colorOf(v.client) }));
}

/**
 * Earlier versions of the deck (`.history/` beside deck.md: before saves,
 * and whenever deck.md changed on disk): pick one to see its slides,
 * restore it — an ordinary edit, so ⌘Z undoes it and the version it
 * replaced lands in the history as well.
 */
export function HistoryPanel({ at, theme, asset, onRestore, onClose }: { at: DeckAt; theme: StageTemplate; asset: (s: string) => string; onRestore: (v: { at: string; deck: { title: string; template?: string; css?: string; numbers?: false; slides: SlideDef[] } }) => void; onClose: () => void }) {
  const query = queryOf(at.project);
  const list = useApi("presentations.history", { name: at.name, query }, { interval: 8000 });
  const [open, setOpen] = useState<string | null>(null);
  const version = useApi("presentations.version", open ? { name: at.name, id: open, query } : null, { interval: 600_000 });
  const shown = version && version.id === open ? version : null;
  return (
    <div className="sticky top-3 flex max-h-[calc(100vh-130px)] flex-col gap-2 overflow-auto rounded-xl border border-line bg-surface p-3 text-sm" role="region" aria-label={t("version history")}>
      <div className="flex items-center gap-2">
        <Icon name="history" className="ms-sm text-fg-2" />
        <span className="font-semibold">{t("Version history")}</span>
        <span className="flex-1" />
        <IconButton icon="close" label={t("close history")} size="sm" onClick={onClose} />
      </div>
      <span className="text-xs text-fg-2">{t("Kept before saves (once a minute while you edit) and whenever an agent or a tool changes deck.md. The newest 50 stay.")}</span>
      {list && list.versions.length === 0 && <span className="text-xs text-fg-2">{t("No earlier versions yet.")}</span>}
      <ul className="flex flex-col gap-1" aria-label={t("versions")}>
        {(list?.versions ?? []).map((v) => (
          <li key={v.id}>
            <button type="button" aria-current={open === v.id} className={cn("flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-surface-2", open === v.id && "bg-surface-2")} onClick={() => setOpen(open === v.id ? null : v.id)}>
              <span className="flex-1">
                <span className="block text-fg">{new Date(v.at).toLocaleString(locale)}</span>
                <span className="block text-xs text-fg-2">
                  {fmtAgo(v.at)} · {v.title} · {tn(v.slides, "{n} slide", "{n} slides")}
                </span>
              </span>
              <Icon name={open === v.id ? "expand_less" : "expand_more"} className="ms-sm text-fg-2" />
            </button>
            {open === v.id && shown && (
              <div className="mt-1 flex flex-col gap-2 rounded-md border border-line p-2">
                <div className="grid grid-cols-2 gap-1.5" aria-label={t("slides of this version")}>
                  {shown.deck.slides.map((s, i) => (
                    <div key={i} className="overflow-hidden rounded border border-line">
                      <Thumb slide={s} theme={theme} asset={asset} width={128} number={shown.deck.numbers === false ? undefined : { n: i + 1, of: shown.deck.slides.length }} />
                    </div>
                  ))}
                </div>
                <Button size="sm" variant="primary" icon="restore" onClick={() => onRestore(shown)}>
                  {t("restore this version")}
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Comments on the deck, like a review: the ones on the slide in view first,
 * each with who wrote it and when, its answers, resolve or reopen, a reply;
 * a new one on this slide or the selected box. Agents read and resolve them
 * with `kraftwerk presentations comments|resolve`.
 */
export function CommentsPanel({ at, comments, slide, slot, onSlot, onGo, onClose }: { at: DeckAt; comments: DeckComment[]; slide: number; slot?: string; onSlot: (s?: string) => void; onGo: (n: number, slot?: string) => void; onClose: () => void }) {
  const query = queryOf(at.project);
  const [text, setText] = useState("");
  const [showResolved, setShowResolved] = useState(false);
  const [reply, setReply] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const add = async () => {
    if (!text.trim()) return;
    const r = await api.request("presentations.comment", { name: at.name, query, body: { slide, text, ...(slot ? { slot } : {}) } });
    if (!r.ok) return setError(failure(r));
    setText("");
    setError("");
  };
  const act = async (id: string, body: { resolved?: boolean; reply?: string }) => {
    const r = await api.request("presentations.commentSave", { name: at.name, id, query, body });
    if (!r.ok) return setError(failure(r));
    setReply((m) => ({ ...m, [id]: "" }));
  };
  const remove = async (id: string) => {
    const r = await api.request("presentations.commentDelete", { name: at.name, id, query });
    if (!r.ok) setError(failure(r));
  };
  const shown = comments.filter((c) => showResolved || !c.resolved).sort((a, b) => (a.n === slide ? -1 : 0) - (b.n === slide ? -1 : 0) || (a.n ?? 999) - (b.n ?? 999) || a.at.localeCompare(b.at));
  return (
    <div className="sticky top-3 flex max-h-[calc(100vh-130px)] flex-col gap-2 overflow-auto rounded-xl border border-line bg-surface p-3 text-sm" role="region" aria-label={t("comments")}>
      <div className="flex items-center gap-2">
        <Icon name="comment" className="ms-sm text-fg-2" />
        <span className="font-semibold">{t("Comments")}</span>
        <span className="flex-1" />
        <label className="flex items-center gap-1 text-xs text-fg-2">
          <input type="checkbox" checked={showResolved} onChange={(e) => setShowResolved(e.target.checked)} aria-label={t("show resolved")} />
          {t("resolved")}
        </label>
        <IconButton icon="close" label={t("close comments")} size="sm" onClick={onClose} />
      </div>
      <form
        className="flex flex-col gap-1.5 rounded-lg border border-line bg-bg p-2"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <span className="text-xs text-fg-2">
          {slot
            ? tr("on slide {n} · box <1>{slot}</1> <2>(the whole slide)</2>", { n: slide, slot }, <b />, <button type="button" className="text-accent" onClick={() => onSlot(undefined)} />)
            : t("on slide {n} (select a box to comment on it)", { n: slide })}
        </span>
        <textarea value={text} aria-label={t("new comment")} rows={2} placeholder={t("What should change here?")} className="resize-y rounded-md border border-line bg-surface p-1.5 text-sm text-fg outline-none focus:border-accent" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.metaKey || e.ctrlKey) && (e.preventDefault(), void add())} />
        <div className="flex justify-end">
          <Button size="sm" variant="primary" type="submit" disabled={!text.trim()}>
            {t("comment")}
          </Button>
        </div>
      </form>
      {error && <span className="text-xs text-bad">{error}</span>}
      {shown.length === 0 && <span className="text-xs text-fg-2">{showResolved ? t("No comments. Agents see them too: `kraftwerk presentations comments`.") : t("No open comments. Agents see them too: `kraftwerk presentations comments`.")}</span>}
      <ul className="flex flex-col gap-2" aria-label={t("comment list")}>
        {shown.map((c) => (
          <li key={c.id} className={cn("flex flex-col gap-1 rounded-lg border p-2", c.n === slide ? "border-accent/50" : "border-line", c.resolved && "opacity-60")} aria-label={t("comment by {author}", { author: c.author })}>
            <div className="flex items-center gap-1.5 text-xs text-fg-2">
              <button type="button" className="font-semibold text-fg hover:text-accent" onClick={() => c.n && onGo(c.n, c.slot)}>
                {t("slide {n}", { n: c.n ?? "?" })}
                {c.slot ? ` · ${c.slot}` : ""}
              </button>
              <span>· {c.author}</span>
              <span>· {fmtAgo(c.at)}</span>
              <span className="flex-1" />
              <IconButton icon={c.resolved ? "replay" : "check_circle"} label={c.resolved ? t("reopen") : t("resolve")} size="sm" onClick={() => void act(c.id, { resolved: !c.resolved })} />
              <IconButton icon="delete" label={t("delete comment")} size="sm" onClick={() => void remove(c.id)} />
            </div>
            <p className="whitespace-pre-wrap">{c.text}</p>
            {c.replies.map((r, i) => (
              <p key={i} className="ml-3 border-l-2 border-line pl-2 text-xs">
                <b>{r.author}</b> · {fmtAgo(r.at)}
                <br />
                {r.text}
              </p>
            ))}
            {!c.resolved && (
              <form
                className="flex gap-1"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (reply[c.id]?.trim()) void act(c.id, { reply: reply[c.id] });
                }}
              >
                <input value={reply[c.id] ?? ""} aria-label={t("reply to {id}", { id: c.id })} placeholder={t("reply…")} className="h-7 min-w-0 flex-1 rounded-md border border-line bg-bg px-1.5 text-xs text-fg outline-none focus:border-accent" onChange={(e) => setReply((m) => ({ ...m, [c.id]: e.target.value }))} />
              </form>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Warnings({ items }: { items: RenderWarning[] }) {
  return (
    <ul className="flex flex-col gap-1 text-xs" aria-label={t("warnings")}>
      {items.map((w, i) => (
        <li key={i} className={cn("flex items-start gap-1.5", w.level === "error" ? "text-bad" : "text-fg-2")}>
          <Icon name={w.level === "error" ? "error" : "warning"} className="ms-sm mt-px" />
          <span>
            {w.slide ? t("slide {n}", { n: w.slide }) : t("deck")}
            {w.slot ? ` · ${w.slot}` : ""}: {w.message}
          </span>
        </li>
      ))}
    </ul>
  );
}
