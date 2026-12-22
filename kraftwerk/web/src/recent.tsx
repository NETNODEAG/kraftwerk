import { useEffect } from "react";
import { useApi } from "./api";
import { kindOfKey, useArtifacts, type Kind } from "./artifacts";
import { upOf } from "./artifacts-list";
import { shortName } from "./board-shared";
import { t } from "./i18n";
import { parsePlace, placeHome, usePlace } from "./place";
import { Icon, Link, useFeatures } from "./shared";
import { LiveSignal } from "./signal";
import { kept } from "./storage";
import { Section } from "./ui";

/** What this browser opened, the last first: list keys ("boards::tasks"), and "projects:<slug>" and "agents:<slug>" for the places. */
const OPENED = "kw-recent";
/** More than are shown: some of them are gone by the time they would be. */
const KEEP = 40;
/** So many cards: two rows where the window has room. */
const SHOWN = 6;
/** What is come back to. Not the chats, which lead the list beside this, nor a task or a run, which are their board's and their workflow's. */
const KINDS = new Set<Kind>(["workflows", "routines", "skills", "boards", "presentations", "whiteboards", "vibeables", "knowledge", "repos"]);

const opened = (): string[] => {
  const keys = kept.json(OPENED, []);
  return Array.isArray(keys) ? keys.filter((k): k is string => typeof k === "string") : [];
};

/** What a location has open: the thing, else the project or the agent it is in. */
function openedAt(hash: string): string | undefined {
  const at = parsePlace(hash);
  const thing = upOf(hash) ?? (at.open?.includes(":") ? at.open : undefined);
  if (thing) return thing.startsWith("chats:") ? undefined : thing;
  return at.place.kind === "workspace" ? undefined : `${at.place.kind}s:${at.place.slug}`;
}

/** Keeps what is opened, wherever it is opened from (app.tsx). */
export function useRemember(hash: string): void {
  const key = openedAt(hash);
  useEffect(() => {
    if (key) kept.setJson(OPENED, [key, ...opened().filter((k) => k !== key)].slice(0, KEEP));
  }, [key]);
}

/**
 * Home, under the composer: what you used last, to go on with it — a project, an agent, a board, slides, a
 * workflow, a skill, whatever it is. It was a line per kind with every workflow, skill and board there is, which are
 * the sidebar's to list (Lukas, 2026-12-22). What this browser opened comes first; until that fills the cards, what
 * was worked on last does.
 */
export function RecentlyUsed() {
  const state = usePlace();
  const features = useFeatures();
  const { all, loading } = useArtifacts({ kind: "workspace" });
  const agents = useApi("agents.list", {}, { interval: 30_000 });
  const projects = useApi("projects.list", features.projects ? {} : null, { interval: 30_000 });
  if (loading || !agents || (features.projects && !projects)) return null;

  const byKey = new Map(all.map((i) => [i.key, i]));
  // A task stands for its board, a run for its workflow.
  const standsFor = (key: string): string => {
    const i = byKey.get(key);
    return i?.kind === "tasks" && i.board ? `boards:${i.board.key}` : i?.kind === "runs" && i.parent ? i.parent : key;
  };
  // The newest first (`all`); a chat is work in its project, or with its agent.
  const worked = all.flatMap((i) => (i.kind === "chats" ? (i.project ? [`projects:${i.project}`] : i.owner?.startsWith("agent:") ? [`agents:${i.owner.slice("agent:".length)}`] : []) : i.updatedAt ? [i.key] : []));
  const cardOf = (key: string) => {
    const slug = key.slice(key.indexOf(":") + 1);
    if (key.startsWith("projects:")) {
      const p = projects?.projects.find((x) => x.slug === slug);
      return p && { key, title: p.title, what: t("Project"), href: placeHome({ kind: "project", slug }), mark: <Icon name="folder" /> };
    }
    if (key.startsWith("agents:")) {
      const a = agents.agents.find((x) => x.slug === slug && !x.archived);
      return a && { key, title: shortName(a.name), what: t("Agent"), href: placeHome({ kind: "agent", slug }), mark: a.emoji ? <span aria-hidden="true">{a.emoji}</span> : <Icon name="smart_toy" /> };
    }
    const i = byKey.get(key);
    if (!i || !KINDS.has(i.kind)) return undefined;
    const project = i.project && projects?.projects.find((x) => x.slug === i.project)?.title;
    return {
      key,
      title: i.title,
      what: [kindOfKey(key)?.one, project !== i.title && project].filter(Boolean).join(" · "),
      // A board is a place of its own; anything else opens in the workpane.
      href: i.kind === "boards" && i.href ? i.href : state.href({ open: key }),
      mark: <LiveSignal calm glyph={i.kind} state={i.signal} failed={i.broken} tone={i.broken ? "bad" : undefined} rest="idle" size={24} />,
    };
  };
  const cards = [...new Set([...opened(), ...worked].map(standsFor))].flatMap((k) => cardOf(k) ?? []).slice(0, SHOWN);
  if (cards.length === 0) return null;
  return (
    // recently-used: the tests find it by it.
    <div className="recently-used">
      <Section title={t("Recently used")}>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-2">
          {cards.map((c) => (
            <Link key={c.key} href={c.href} data-recent={c.key} className="flex min-w-0 items-center gap-2.5 rounded-control border border-line bg-surface px-3 py-2 text-fg no-underline transition-colors hover:bg-surface-2">
              <span className="grid size-6 flex-none place-items-center text-fg-2">{c.mark}</span>
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-sm font-semibold" title={c.title}>
                  {c.title}
                </span>
                <span className="truncate text-xs text-fg-2">{c.what}</span>
              </span>
            </Link>
          ))}
        </div>
      </Section>
    </div>
  );
}
