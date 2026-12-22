import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { createClient } from "../../src/client";
import { api, failure, useApi, type ApiResponse } from "./api";
import { LinkedWorkspace, openWhenReady, StoppedWorkspace, type SwitcherEntry } from "./space-menu";
import { attentionIcon, attentionLabel } from "./attention";
import { agoLong, ago, dayOf, digest, isNew, loadMemory, NO_NUMBERS, saveMemory, type Item, type Memory, type Need, type Only } from "./machine-activity";
import { SearchPalette, type PaletteSource } from "./search";
import { Icon, workspaceHref, WorkspaceTile } from "./shared";
import { Signal } from "./signal";
import { Button, cn, EmptyState, Field, FormStack, Hint, IconButton, ListRow, Modal, Notice, Panel, Section, Select, Stat, Tabs, Tag, TextField } from "./ui";
import { t } from "./i18n";

/**
 * The daemon's own address in this machine's browser, or a paired device's:
 * the way in to everything on this machine. The search (the ⌘K palette over
 * the machine's own source: every workspace, and each one's agents and
 * projects from the workspace registry), the counters, the workspaces — the
 * busiest first, the ones not running behind a fold — and on the right what
 * needs someone and the recent work of them all (hub.activity, read in
 * machine-activity.ts). Everything opens in a tab of its own: this page
 * stays, the place to come back to.
 *
 * This machine's browser (`local`) also sees the folders and the workspaces
 * that are not running (hub.known) — opening one starts it — and makes new
 * ones. A paired device sees what is open, without folders.
 */

const LABEL: Record<Only, string> = { working: t("working now"), waiting: t("waiting for you"), failed: t("failed") };
/** The sentences a counter's word stands in, each whole. */
const SHOW_ONLY: Record<Only, string> = {
  working: t("show only what is working now"),
  waiting: t("show only what is waiting for you"),
  failed: t("show only what is failed"),
};
const showOnlyIn = (k: Only, name: string): string =>
  k === "working"
    ? t("Show only what is working now in {name}", { name })
    : k === "waiting"
      ? t("Show only what is waiting for you in {name}", { name })
      : t("Show only what is failed in {name}", { name });
const NONE_HAS: Record<Only, string> = {
  working: t("No workspace has anything working now."),
  waiting: t("No workspace has anything waiting for you."),
  failed: t("No workspace has anything failed."),
};
const ABOVE: Record<Only, string> = {
  working: t("What is working now is above."),
  waiting: t("What is waiting for you is above."),
  failed: t("What is failed is above."),
};
const KNAME: Record<Item["kind"], string> = { chat: t("Chat"), run: t("Workflow run"), project: t("Project") };
const FEED = 100;
type Kind = "all" | Item["kind"];

interface Entry extends SwitcherEntry {
  live: boolean;
  agents: ApiAgents;
  projects: ApiProjects;
}
type ApiAgents = NonNullable<ReturnType<typeof useHubList>>["workspaces"][number]["agents"];
type ApiProjects = NonNullable<ReturnType<typeof useHubList>>["workspaces"][number]["projects"];

function useHubList(refresh: number) {
  return useApi("hub.list", {}, { interval: 10_000, refresh });
}

/** Start a workspace this daemon knows (its folder) and resolve with the address to open it at. */
async function hubStart(root: string): Promise<string> {
  const r = await api.request("hub.open", { body: { root } });
  if (!r.ok) throw new Error(failure(r) || t("Could not start it"));
  return workspaceHref({ url: r.data.url, slug: r.data.slug, here: true });
}

/** Each workspace's own API, by the path form: this page's origin, whatever name the workspace is opened under. */
const clientOf = (slug: string) => createClient({ workspace: slug });

/** "Ralv · Daily report": whose it is, in which workspace. */
const whereOf = (wsName: string, owner?: string) => wsName + (owner ? ` · ${owner}` : "");

export function MachineHome({ local, creating, onCreating }: { local: boolean; creating: boolean; onCreating: (on: boolean) => void }) {
  // Read again when the page is shown again (another tab, the back/forward cache), besides every few seconds.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const again = () => !document.hidden && setTick((n) => n + 1);
    document.addEventListener("visibilitychange", again);
    window.addEventListener("pageshow", again);
    return () => {
      document.removeEventListener("visibilitychange", again);
      window.removeEventListener("pageshow", again);
    };
  }, []);
  const list = useHubList(tick);
  const known = useApi("hub.known", local ? {} : null, { interval: 10_000, refresh: tick });
  const A = useApi("hub.activity", {}, { interval: 10_000, refresh: tick });

  // shown: the left list; col/sel/fsel: where the arrow keys are; only: the counter that narrows the lists; scope: the
  // workspace the right column is narrowed to; unfolded/older/away: what is behind a fold.
  const [only, setOnly] = useState<Only | null>(null);
  const [scope, setScope] = useState<string | null>(null);
  const [unfolded, setUnfolded] = useState(false);
  const [older, setOlder] = useState(false);
  const [away, setAway] = useState(false);
  const [kind, setKind] = useState<Kind>("all");
  const [needle, setNeedle] = useState("");
  const [mem, setMem] = useState<Memory>(loadMemory);
  const [status, setStatus] = useState<{ text: string; bad?: boolean }>({ text: "" });
  const [col, setCol] = useState<"list" | "side">("list");
  const [sel, setSel] = useState(0);
  const [fsel, setFsel] = useState(0);
  const [keys, setKeys] = useState(false);
  const say = (text: string, bad?: boolean) => setStatus({ text, bad });
  const remember = (m: Memory) => {
    saveMemory(m);
    setMem(m);
  };

  const entries = useMemo<Entry[]>(() => {
    const served = [...(list?.workspaces ?? [])]
      .sort((a, b) => a.name.localeCompare(b.name))
      // The address with its slash: the workspace's UI at its root (as the switcher's links, and the old page's).
      .map((w): Entry => ({ name: w.name, slug: w.slug, icon: w.icon, color: w.color, url: `${w.url}/`, root: w.root, rootLabel: w.rootLabel, live: true, here: true, agents: w.agents, projects: w.projects }));
    const others = (known?.workspaces ?? []).map(
      (w): Entry => ({ name: w.name, slug: w.slug, icon: w.icon, color: w.color, named: w.named, url: w.url ? `${w.url}/` : "", root: w.root, rootLabel: w.rootLabel, live: w.live, here: !w.live, agents: w.agents, projects: w.projects }),
    );
    return [...served, ...others];
  }, [list, known]);
  const where = useMemo(() => new Map(entries.filter((e) => e.here && e.live && e.slug).map((e) => [e.slug!, e])), [entries]);

  const { needs, items, per, put, pruned } = useMemo(
    () => (A ? digest(A, new Set(where.keys()), mem, away) : { needs: [], items: [], per: {}, put: 0, pruned: null }),
    [A, where, mem, away],
  );
  useEffect(() => {
    if (pruned) remember(pruned);
  }, [pruned]);
  const numbers = (e: Entry) => (e.slug && e.here && per[e.slug]) || NO_NUMBERS;

  // The palette's source: these workspaces, their agents and projects; a stopped one is started by the daemon.
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const source = useMemo<PaletteSource>(
    () => ({
      key: "machine",
      load: async () => ({
        workspaces: entriesRef.current.map((e) => ({
          name: e.name,
          icon: e.icon,
          // A stopped one has no address yet; its folder names it (the palette tells hits apart by it).
          url: e.live ? workspaceHref(e) : (e.root ?? e.name),
          slug: e.slug,
          root: e.live ? undefined : e.root,
          rootLabel: e.rootLabel,
          current: false,
          live: e.live,
          agents: e.agents,
          projects: e.projects,
          entities: [],
          tasks: [],
          decks: [], whiteboards: [],
        })),
      }),
      start: hubStart,
      workspaces: true,
      newTab: true,
    }),
    [],
  );

  // Nothing typed: the workspaces, the busiest first, the stopped ones behind their fold.
  const board = useMemo(() => {
    // Open before stopped, at work before idle, what needs someone before the rest, then by when something last moved.
    const key = (e: Entry, i: number) => {
      const n = numbers(e);
      return [e.live ? 0 : 1, -n.working, n.waiting + n.failed ? 0 : 1, n.at ? -Date.parse(n.at) : 0, i];
    };
    const rows = entries.map((e, i) => ({ e, k: key(e, i) }));
    rows.sort((a, b) => {
      for (let i = 0; i < 5; i++) if (a.k[i] !== b.k[i]) return a.k[i] - b.k[i];
      return 0;
    });
    const sorted = rows.map((r) => r.e);
    if (only) return sorted.filter((e) => numbers(e)[only] + (only === "waiting" ? numbers(e).old : 0) > 0);
    return unfolded ? sorted : sorted.filter((e) => e.live);
  }, [entries, per, only, unfolded]); // eslint-disable-line react-hooks/exhaustive-deps
  const stopped = entries.filter((e) => !e.live).length;
  const running = entries.filter((e) => e.live).length;

  const mine = <T extends { ws: string; cls: string }>(rows: T[]) => rows.filter((x) => (!scope || x.ws === scope) && (!only || x.cls === only));
  // What needs someone: every one of them, whatever its age — what holds an agent up first, last week's and older behind a fold.
  const allNeeds = only === "working" ? [] : mine(needs);
  const oldNeeds = allNeeds.filter((x) => x.old && !x.hid);
  const needRows = allNeeds.filter((x) => older || only === "waiting" || !x.old || x.hid);
  const needCount = allNeeds.filter((x) => !x.hid).length;
  const needShown = needRows.length > 0 || (oldNeeds.length > 0 && only !== "waiting") || (put > 0 && only !== "working");
  const feedAll = mine(items).filter(
    (x) => (kind === "all" || x.kind === kind) && (!needle.trim() || [x.title, where.get(x.ws)?.name ?? "", x.owner ?? "", x.detail ?? ""].join(" ").toLowerCase().includes(needle.trim().toLowerCase())),
  );
  const feedRows = feedAll.slice(0, FEED);
  // With a counter that is not about chats, the list steps aside when there is something above it.
  const feedShown = !((only === "waiting" || only === "failed") && needShown);
  const right: { href?: string; open?: () => void }[] = [
    ...needRows.map((x) => ({ href: hrefOf(x) })),
    ...(feedShown ? feedRows.map((x) => ({ href: hrefOf(x), open: () => seen(x) })) : []),
  ];

  function hrefOf(x: { ws: string; path: string }): string | undefined {
    const ws = where.get(x.ws);
    return ws ? `${workspaceHref(ws).replace(/\/+$/, "")}/#${x.path}` : undefined;
  }
  function seen(x: Item) {
    if (isNew(x, mem)) remember({ ...mem, seen: { ...mem.seen, [x.key]: x.at } });
  }
  const narrow = (slug: string | null, k?: Only | null) => {
    setScope(slug);
    if (k !== undefined) setOnly(k);
    setFsel(0);
  };
  const putAway = (x: Need, on: boolean) => {
    const hidden = { ...mem.hidden };
    for (const m of x.members) {
      if (on) hidden[m.k] = m.since;
      else delete hidden[m.k];
    }
    remember({ ...mem, hidden });
  };
  /** POST to a workspace's own API; a refusal is said in the status line. */
  const send = async <T,>(x: Need, doing: string, call: () => Promise<ApiResponse<T>>): Promise<T | null> => {
    say(`${doing}…`);
    try {
      const r = await call();
      if (!r.ok) throw new Error(failure(r) || t("That did not work"));
      say("");
      return r.data;
    } catch (err) {
      say(`${x.title}: ${(err as Error).message}`, true);
      return null;
    } finally {
      setTick((n) => n + 1);
    }
  };
  const openEntry = (e: Entry) => {
    if (e.live) return void window.open(workspaceHref(e), "_blank", "noopener");
    if (!e.root) return;
    say(t("Starting {name}…", { name: e.name }));
    openWhenReady(hubStart(e.root), true).then(
      () => say(""),
      (err: Error) => say(`${e.name}: ${err.message}`, true),
    );
  };

  // The keys: alt+1…4 the counters; with nothing focused, the arrows move in a column, Tab changes it, → narrows the
  // right one to the workspace and ← comes back, Enter opens, Esc steps back out.
  const counterClicks = useRef<(() => void)[]>([]);
  const state = useRef({ board, right, col, sel, fsel, keys, scope, only });
  state.current = { board, right, col, sel, fsel, keys, scope, only };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = document.activeElement as HTMLElement | null;
      const typing = !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
      if (typing || document.querySelector(".palette-backdrop, [role=dialog]")) return;
      if (e.altKey && !e.metaKey && !e.ctrlKey && /^Digit[1-4]$/.test(e.code)) {
        e.preventDefault();
        counterClicks.current[Number(e.code.slice(5)) - 1]?.();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || (el && el !== document.body)) return;
      const s = state.current;
      const n = s.col === "side" ? s.right.length : s.board.length;
      const step = (d: number) => {
        setKeys(true);
        if (s.col === "side") setFsel(n ? (s.fsel + d + n) % n : 0);
        else setSel(n ? (s.sel + d + n) % n : 0);
      };
      if (e.key === "ArrowDown") (e.preventDefault(), step(s.keys ? 1 : 0));
      else if (e.key === "ArrowUp") (e.preventDefault(), step(s.keys ? -1 : 0));
      else if (e.key === "Enter" && s.keys) {
        e.preventDefault();
        if (s.col === "side") {
          const r = s.right[s.fsel];
          r?.open?.();
          if (r?.href) window.open(r.href, "_blank", "noopener");
        } else if (s.board[s.sel]) openEntry(s.board[s.sel]);
      } else if (e.key === "Tab" && s.keys && !e.shiftKey && s.right.length) {
        e.preventDefault();
        setCol(s.col === "side" ? "list" : "side");
      } else if (e.key === "ArrowRight" && s.col === "list" && s.keys) {
        const w = s.board[s.sel];
        if (w?.slug && per[w.slug]) {
          e.preventDefault();
          narrow(w.slug);
          setCol("side");
        }
      } else if (e.key === "ArrowLeft" && s.col === "side") {
        e.preventDefault();
        setCol("list");
        narrow(null);
      } else if (e.key === "Escape") {
        e.preventDefault();
        if (s.scope) setScope(null);
        else setOnly(null);
        setCol("list");
        setSel(0);
        setKeys(false);
        say("");
      }
    };
    window.addEventListener("keydown", onKey);
    const mouse = () => setKeys(false);
    window.addEventListener("mousedown", mouse);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", mouse);
    };
  }, [per]); // eslint-disable-line react-hooks/exhaustive-deps

  const iconCount = new Map<string, number>();
  for (const e of entries) if (e.icon) iconCount.set(e.icon, (iconCount.get(e.icon) ?? 0) + 1);
  const ambiguous = (i?: string) => !!i && (iconCount.get(i) ?? 0) > 1;
  const sum = (k: keyof typeof NO_NUMBERS) => Object.values(per).reduce((n, x) => n + (x[k] as number), 0);
  const counters: [Only | null, string][] = [
    ["working", LABEL.working],
    ["waiting", LABEL.waiting],
    ["failed", LABEL.failed],
    [null, running === 1 ? t("workspace running") : t("workspaces running")],
  ];
  const feedOptions = entries.filter((e) => e.live && e.slug && per[e.slug]);
  const loaded = !!list;

  return (
    <div className="mx-auto flex w-full max-w-[1280px] animate-rise flex-col gap-4">
      {/* The page scrolls as one; the search and the workspaces stay in view. */}
      <div className="sticky top-[var(--topbar-h)] z-head -mx-1 bg-bg px-1 pt-1 pb-2">
        <SearchPalette source={source} field={t("Jump to a workspace, agent or project…")} />
      </div>
      <div className="grid grid-cols-4 gap-3 phone:grid-cols-2" aria-label={t("What is going on, in numbers")}>
        {counters.map(([key, label], i) => {
          const n = key ? sum(key) : running;
          const old = key === "waiting" ? sum("old") : 0;
          const click = () => {
            setOnly(!key || only === key ? null : key);
            if (!key) setScope(null);
            setSel(0);
            setFsel(0);
          };
          counterClicks.current[i] = () => {
            if (key && !n && !old && only !== key) return;
            click();
          };
          return (
            <button
              key={label}
              type="button"
              // machine-counter: the tests find the counters by it.
              data-ui="machine-counter"
              aria-pressed={key ? only === key : undefined}
              disabled={!!key && !n && !old && only !== key}
              title={`${key ? SHOW_ONLY[key] : t("Show everything")} (alt+${i + 1})`}
              onClick={click}
              className={cn(
                "cursor-pointer rounded-card border bg-surface px-4 py-3 text-left font-[inherit] transition-colors hover:border-fg-2 disabled:cursor-default disabled:opacity-60 disabled:hover:border-line",
                key && only === key ? "border-accent" : "border-line",
              )}
            >
              <Stat label={label + (old ? ` · ${t("+{n} older", { n: old })}` : "")}>
                <span className={cn(key === "working" && n && "text-accent", key === "waiting" && n && "text-ask", key === "failed" && n && "text-bad")}>{n}</span>
              </Stat>
            </button>
          );
        })}
      </div>
      {status.text && (
        <div role="status">
          <Notice tone={status.bad ? "bad" : "neutral"}>{status.text}</Notice>
        </div>
      )}
      <div className="grid grid-cols-[minmax(0,5fr)_minmax(0,7fr)] items-start gap-4 max-[1000px]:grid-cols-1">
        <Panel title={only ? `${t("Workspaces")} · ${LABEL[only]}` : t("Workspaces")} className="min-[1001px]:sticky min-[1001px]:top-[calc(var(--topbar-h)+76px)]">
          <div role="listbox" aria-label={t("Workspaces")} className="py-1">
            {board.map((e, idx) => {
              const n = numbers(e);
              const selected = keys && col === "list" && sel === idx;
              if (!e.live)
                return <StoppedWorkspace key={e.root ?? e.name} entry={e} ambiguous={ambiguous(e.icon)} start={hubStart} newTab role="option" selected={selected} extra={<Tag>{t("not running")}</Tag>} />;
              const slug = e.slug;
              const badge = (tone: "accent" | "ask" | "neutral" | "bad", text: string, k: Only) => (
                <button
                  type="button"
                  className="cursor-pointer rounded-full border-0 bg-transparent p-0"
                  title={showOnlyIn(k, e.name)}
                  aria-label={showOnlyIn(k, e.name)}
                  onClick={() => narrow(slug ?? null, k)}
                >
                  <Tag tone={tone}>{text}</Tag>
                </button>
              );
              // Under a minute is "just now" (as `ago` says "now").
              const sub = n.working ? LABEL.working : n.at ? (Date.now() - Date.parse(n.at) < 60e3 ? t("just now") : t("{ago} ago", { ago: ago(n.at) })) : t("No chats yet");
              return (
                <LinkedWorkspace
                  key={e.root ?? e.url}
                  entry={e}
                  ambiguous={ambiguous(e.icon)}
                  newTab
                  role="option"
                  selected={selected}
                  sub={sub}
                  extra={
                    <span className="flex flex-none items-center gap-1">
                      {n.working > 0 && badge("accent", t("{n} working", { n: n.working }), "working")}
                      {n.waiting > 0 ? badge("ask", t("{n} waiting", { n: n.waiting }), "waiting") : n.old > 0 && badge("neutral", t("{n} older", { n: n.old }), "waiting")}
                      {n.failed > 0 && badge("bad", t("{n} failed", { n: n.failed }), "failed")}
                      {slug && per[slug] && (
                        <IconButton
                          size="sm"
                          icon={scope === slug ? "close" : "arrow_forward"}
                          label={scope === slug ? t("Show every workspace again") : t("Show only {name} on the right", { name: e.name })}
                          onClick={() => narrow(scope === slug ? null : slug)}
                        />
                      )}
                    </span>
                  }
                />
              );
            })}
          </div>
          {loaded && !board.length && (
            <EmptyState className="py-6">
              {only ? NONE_HAS[only] : entries.length ? t("No workspace is running.") : t("No workspace yet. Run kraftwerk ui in a workspace folder.")}
            </EmptyState>
          )}
          {!only && stopped > 0 && (
            <div className="border-t border-line px-2.5 py-1.5">
              <Button variant="quiet" size="sm" icon={unfolded ? "expand_less" : "expand_more"} onClick={() => setUnfolded(!unfolded)}>
                {unfolded ? t("Hide the {n} not running", { n: stopped }) : t("{n} not running", { n: stopped })}
              </Button>
            </div>
          )}
        </Panel>

        <div className="flex min-w-0 flex-col gap-4">
          {needShown && (
            <Panel title={t("Needs you")} count={needCount}>
              <div className="flex flex-col gap-0.5 p-1.5" aria-label={t("What needs you")}>
                {needRows.map((x, i) => {
                  const ws = where.get(x.ws);
                  const options = !x.hid && x.cls !== "failed" && x.options && x.chatId && x.n === 1 ? x.options.slice(0, 4) : [];
                  return (
                    <ListRow
                      key={x.members[0].k}
                      external
                      href={hrefOf(x)}
                      active={keys && col === "side" && fsel === i}
                      dim={x.hid}
                      leading={<Icon name={x.kind === "chat" ? "forum" : attentionIcon(x.kind as Parameters<typeof attentionIcon>[0])} className={x.cls === "failed" ? "text-bad" : "text-ask"} />}
                      title={x.title}
                      titleExtra={
                        <Tag tone={x.cls === "failed" ? "bad" : "ask"}>
                          {(x.kind === "chat" ? t("waits") : attentionLabel(x.kind as Parameters<typeof attentionLabel>[0])) + (x.n > 1 ? ` ${x.n}×` : "")}
                        </Tag>
                      }
                      sub={whereOf(ws?.name ?? x.ws, x.owner)}
                      meta={ago(x.at)}
                      actionsAlways={options.length > 0 || x.hid}
                      actions={
                        x.hid ? (
                          <Button size="sm" variant="quiet" onClick={() => putAway(x, false)}>
                            {t("Bring back")}
                          </Button>
                        ) : x.cls === "failed" ? (
                          <>
                            {x.diagnose && x.n === 1 && (
                              <Button
                                size="sm"
                                variant="quiet"
                                title={t("Have a chat look into it")}
                                onClick={() => {
                                  const go = send(x, t("Starting a chat that looks into it"), () => clientOf(x.ws).request("notifications.diagnose", { id: x.notes[0] })).then((d) => {
                                    if (!d?.href || !ws) throw new Error("no chat");
                                    return `${workspaceHref(ws).replace(/\/+$/, "")}/#${d.href}`;
                                  });
                                  void openWhenReady(go, true).catch(() => {});
                                }}
                              >
                                {t("Diagnose")}
                              </Button>
                            )}
                            <IconButton
                              size="sm"
                              icon="close"
                              label={t("Seen: put it away")}
                              onClick={() => void send(x, t("Putting it away"), () => clientOf(x.ws).request("notifications.read", { body: { ids: x.notes } }))}
                            />
                          </>
                        ) : (
                          <>
                            {options.map((o) => (
                              <Button
                                key={o.optionId}
                                size="sm"
                                variant={/^allow/.test(o.kind ?? "") ? "primary" : "secondary"}
                                onClick={() =>
                                  void send(x, t("Answering"), () => clientOf(x.ws).request("chats.permission", { id: x.chatId!, body: { requestId: x.id!, optionId: o.optionId } }))
                                }
                              >
                                {o.name}
                              </Button>
                            ))}
                            <IconButton size="sm" icon="close" label={t("Put it away until it changes")} onClick={() => putAway(x, true)} />
                          </>
                        )
                      }
                    />
                  );
                })}
                {oldNeeds.length > 0 && only !== "waiting" && (
                  <Button variant="quiet" size="sm" icon={older ? "expand_less" : "expand_more"} className="self-start" onClick={() => setOlder(!older)}>
                    {older ? t("Hide the {n} older than a week", { n: oldNeeds.length }) : t("{n} older than a week", { n: oldNeeds.length })}
                  </Button>
                )}
                {put > 0 && only !== "working" && (
                  <Button variant="quiet" size="sm" icon={away ? "expand_less" : "expand_more"} className="self-start" onClick={() => setAway(!away)}>
                    {away ? t("Hide the {n} put away", { n: put }) : t("{n} put away", { n: put })}
                  </Button>
                )}
              </div>
            </Panel>
          )}

          {feedShown && (
            <Panel
              title={only ? `${t("Everything")} · ${LABEL[only]}` : t("Everything")}
              actions={
                <>
                  {feedAll.length > feedRows.length && <Hint>{t("The latest {n}", { n: feedRows.length })}</Hint>}
                  {items.some((x) => isNew(x, mem)) && (
                    <Button size="sm" variant="quiet" onClick={() => remember({ ...mem, base: new Date().toISOString(), seen: {} })}>
                      {t("Mark all seen")}
                    </Button>
                  )}
                </>
              }
            >
              <div className="flex flex-wrap items-center gap-3 border-b border-line px-[18px] py-2">
                <Hint className="basis-full">{t("Recent work in all your workspaces")}</Hint>
                <Tabs
                  bare
                  label={t("What to show")}
                  value={kind}
                  onChange={setKind}
                  items={[
                    { id: "all", label: t("All") },
                    { id: "chat", label: t("Chats") },
                    { id: "run", label: t("Runs") },
                    { id: "project", label: t("Projects") },
                  ]}
                />
                <span className="flex-1" />
                <Select aria-label={t("Workspace")} className="w-auto" value={scope ?? ""} onChange={(e) => narrow(e.target.value || null)}>
                  <option value="">{t("All workspaces")}</option>
                  {feedOptions.map((w) => (
                    <option key={w.slug} value={w.slug}>
                      {w.name}
                    </option>
                  ))}
                </Select>
                <TextField className="w-44" type="text" placeholder={t("Filter")} aria-label={t("Filter the list")} value={needle} onChange={(e) => setNeedle(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setNeedle("")} />
              </div>
              <div className="p-1.5" aria-label={t("Recent work")}>
                {groupByDay(feedRows).map(([day, rows]) => (
                  <Section key={day} title={day}>
                    {rows.map((x) => {
                      const ws = where.get(x.ws);
                      const idx = needRows.length + feedRows.indexOf(x);
                      const fresh = isNew(x, mem);
                      const more = x.detail || x.result;
                      return (
                        <ListRow
                          key={x.key}
                          external
                          href={hrefOf(x)}
                          onClick={() => seen(x)}
                          active={keys && col === "side" && fsel === idx}
                          leading={
                            x.kind === "project" ? (
                              <Icon name="folder" />
                            ) : (
                              <Signal glyph={x.kind === "run" ? "runs" : "chats"} state={x.cls === "working" ? "working" : "idle"} size={24} tone={x.failed ? "bad" : undefined} />
                            )
                          }
                          title={
                            <>
                              {fresh && <span className="sr-only">{t("new:")} </span>}
                              {x.title}
                            </>
                          }
                          titleExtra={
                            x.cls === "working" ? (
                              <Tag tone="accent">{t("Working")}</Tag>
                            ) : x.failed ? (
                              <Tag tone="bad">{t("Failed")}</Tag>
                            ) : fresh ? (
                              <Tag tone="accent">{t("New")}</Tag>
                            ) : x.n > 1 ? (
                              <Tag title={t("The latest of {n} chats with this name", { n: x.n })}>{x.n}×</Tag>
                            ) : undefined
                          }
                          sub={[KNAME[x.kind], x.owner].filter(Boolean).join(" · ") + (more ? ` · ${more}` : "")}
                          meta={x.kind === "run" ? t("Ran {ago}", { ago: agoLong(x.at) }) : t("Edited {ago}", { ago: agoLong(x.at) })}
                          actionsAlways
                          actions={
                            ws &&
                            (scope === x.ws ? (
                              <span className="inline-flex items-center gap-1.5 px-1 text-xs text-fg-2">
                                <WorkspaceTile size="sm" className="size-5 text-[11px]" icon={ws.icon} name={ws.name} color={ws.color} seed={ws.root ?? ws.url} />
                                {ws.name}
                              </span>
                            ) : (
                              <button
                                type="button"
                                className="inline-flex cursor-pointer items-center gap-1.5 rounded-control border-0 bg-transparent px-1 py-0.5 font-[inherit] text-xs text-fg-2 hover:bg-surface-2 hover:text-fg"
                                title={t("Show only {name}", { name: ws.name })}
                                onClick={() => narrow(x.ws)}
                              >
                                <WorkspaceTile size="sm" className="size-5 text-[11px]" icon={ws.icon} name={ws.name} color={ws.color} seed={ws.root ?? ws.url} />
                                {ws.name}
                              </button>
                            ))
                          }
                        />
                      );
                    })}
                  </Section>
                ))}
                {A && !feedRows.length && (
                  <EmptyState className="py-6">
                    {needle.trim() || kind !== "all"
                      ? t("Nothing matches.")
                      : only === "working"
                        ? t("Nothing working now.")
                        : only
                          ? ABOVE[only]
                          : scope
                            ? t("Nothing here yet.")
                            : t("Nothing yet. Chats, runs and projects of your workspaces show here.")}
                  </EmptyState>
                )}
              </div>
            </Panel>
          )}
        </div>
      </div>
      {creating && local && <NewWorkspace parent={known?.folder ?? "~/kraftwerk"} onClose={() => onCreating(false)} />}
    </div>
  );
}

function groupByDay(rows: Item[]): [string, Item[]][] {
  const out: [string, Item[]][] = [];
  for (const x of rows) {
    const d = dayOf(x);
    if (out.at(-1)?.[0] !== d) out.push([d, []]);
    out.at(-1)![1].push(x);
  }
  return out;
}

const slugOf = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** New workspace: a name and a folder (suggested from the name until it is edited); the daemon makes it one and starts it. */
function NewWorkspace({ parent, onClose }: { parent: string; onClose: () => void }) {
  const [name, setName] = useState("");
  const [folder, setFolder] = useState("");
  const [typed, setTyped] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    const r = await api.request("hub.create", { body: { name, folder } }).catch(() => null);
    // Into the new workspace, in this tab: the way back is the browser's.
    if (r?.ok) return location.assign(`${r.data.url.replace(/\/+$/, "")}/`);
    setBusy(false);
    setError((r && failure(r)) || t("Could not create it"));
  };
  return (
    <Modal label={t("New workspace")} title={t("New workspace")} onClose={onClose} width={480}>
      <form onSubmit={(e) => void submit(e)}>
        <FormStack>
          <Field label={t("Name")}>
            <TextField
              autoFocus
              required
              autoComplete="off"
              placeholder={t("e.g. Team Marketing")}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (!typed) setFolder(e.target.value.trim() ? `${parent}/${slugOf(e.target.value)}` : "");
              }}
            />
          </Field>
          <Field label={t("Folder")}>
            <TextField
              required
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              placeholder={`${parent}/team-marketing`}
              value={folder}
              onChange={(e) => {
                setFolder(e.target.value);
                setTyped(e.target.value !== "");
              }}
            />
          </Field>
          <Hint>{t("A new folder gets a kraftwerk.yml and example content; a folder that already is a workspace is started as it is. Its address is the folder's name.")}</Hint>
          {error && (
            <div role="alert">
              <Notice tone="bad">{error}</Notice>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="quiet" onClick={onClose}>
              {t("Cancel")}
            </Button>
            <Button variant="primary" type="submit" busy={busy}>
              {t("Create and start")}
            </Button>
          </div>
        </FormStack>
      </form>
    </Modal>
  );
}
