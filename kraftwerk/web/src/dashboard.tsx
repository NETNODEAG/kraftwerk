import { useMemo, useState } from "react";
import type {
  BundleInfo,
  ChatMeta,
  RunListItem,
  Agent,
  WorkflowSummary,
} from "./types";
import { useApi } from "./api";
import { Icon, Link, fmtAgo, useHashPath } from "./shared";
import { attentionIcon, attentionLabel, nextItem, openAttention, ownerText, useAttention } from "./attention";
import { Button, cn, Dot, Eyebrow, ListRow, Panel, Tag } from "./ui";
import { ACTIVITY_KEY, usePlace } from "./place";
import { ViewHead } from "./rail";
import { locale, t, tn } from "./i18n";

/**
 * What is open right now (`DashboardScreen`, on Home: what needs you, what is in progress) and what happened
 * (`ActivityView`, a page of its own): one merged, filterable feed across runs, chats and knowledge, working items
 * first, grouped by day. All composed client-side from the existing endpoints, no dedicated API.
 */

type BusyChat = ChatMeta & { busy: boolean; awaitingApproval?: boolean };

const runLamp = (s: RunListItem["status"]) =>
  s === "ok" ? "ok" : s === "running" ? "running" : s === "aborted" ? "aborted" : "failed";

/** Status as a word, not just a colored dot. */
const runStatusLabel = (s: RunListItem["status"]) =>
  s === "ok" ? t("done") : s === "running" ? t("working") : s === "aborted" ? t("stopped") : t("failed");

export function chatHref(c: ChatMeta): string {
  if (c.scope.kind === "project") return `/projects/${c.scope.slug}/chat/${c.id}`;
  return c.scope.kind === "agent" ? `/agents/${c.scope.slug}/chat/${c.id}` : `/agents/chats/${c.id}`;
}

/** Whose a chat is, the way a person says it: "🐻 Max", "📁 Relaunch netnode.ch", "🎩 Ralv". */
export function chatOwner(c: ChatMeta, agents: Agent[], projectTitle: (slug: string) => string): string {
  switch (c.scope.kind) {
    case "agent": {
      const slug = c.scope.slug;
      const a = agents.find((m) => m.slug === slug);
      const who = a ? `${a.emoji || "🤖"} ${a.name}` : slug;
      return c.project ? `📁 ${projectTitle(c.project)} · ${who}` : who;
    }
    case "project": return `📁 ${projectTitle(c.scope.slug)}`;
    case "run": return `⚙️ ${t("run {id}", { id: c.scope.runId })}`;
    case "knowledge": return c.scope.bundle ? `📚 ${c.scope.bundle}` : `📚 ${t("knowledge")}`;
    default: return "🎩 Ralv";
  }
}

/** Middle-truncate long titles (raw URLs, pasted first messages). */
function trimTitle(s: string): string {
  return s.length > 64 ? `${s.slice(0, 46)}…${s.slice(-14)}` : s;
}

/** What is open on Home; what happened is a page of its own (`ActivityView`), a link away. */
export function DashboardScreen() {
  const runs = useApi("runs.list", {})?.runs ?? [];
  const chats = useApi("chats.list", {})?.chats ?? [];
  const agents = useApi("agents.list", {})?.agents ?? [];
  const workflows = useApi("workflows.list", {})?.workflows ?? [];
  const projects = useApi("projects.list", {}, { interval: 30_000 })?.projects;
  const now = usePlace();
  return (
    <div className="w-full px-7 pt-6 pb-2 phone:px-3 phone:pt-3">
      <Today runs={runs} chats={chats} agents={agents} workflows={workflows} projectTitle={(slug) => projects?.find((p) => p.slug === slug)?.title ?? slug} />
      <div className="flex justify-end">
        <Button variant="quiet" size="sm" href={now.href({ view: ACTIVITY_KEY, path: "/" })}>
          {t("All activity")} <Icon name="arrow_forward" className="ms-sm" />
        </Button>
      </div>
    </div>
  );
}

/** Everything that happened, filterable, newest first, and how much there is of each (`view=activity` on Home). */
export function ActivityView() {
  const runsData = useApi("runs.list", {});
  const chatsData = useApi("chats.list", {});
  const knowData = useApi("knowledge.list", {});
  const agentsData = useApi("agents.list", {});
  const wfData = useApi("workflows.list", {});
  const skillsData = useApi("skills.list", {});
  const [filter, setFilter] = useState<FeedFilter>("all");
  const projectsData = useApi("projects.list", {}, { interval: 30_000 });
  const projectTitle = (slug: string) => projectsData?.projects.find((p) => p.slug === slug)?.title ?? slug;

  const runs = runsData?.runs ?? [];
  const chats = chatsData?.chats ?? [];
  const bundles: BundleInfo[] = knowData?.bundles ?? [];
  const workspaceSkills = (skillsData?.skills ?? []).filter((s) => s.source === "workspace");
  const mini: Array<[count: number | undefined, label: string, href: string]> = [
    [wfData?.workflows.length, t("workflows"), "/settings/workflows"],
    [runsData ? runs.length : undefined, t("runs"), "/?kind=runs"],
    [knowData ? bundles.length : undefined, t("bundles"), "/settings/knowledge"],
    [skillsData ? workspaceSkills.length : undefined, t("skills"), "/settings/skills"],
    [chatsData ? chats.length : undefined, t("chats"), "/agents/chats"],
  ];

  // Recent failures deserve a visible flag, not a scroll position.
  const failed = runs.filter(
    (r) => r.status === "failed" && Date.now() - Date.parse(r.updatedAt) < 24 * 3600e3,
  );

  return (
    <div data-view="activity" className="places-view mx-auto w-full max-w-[900px] px-7 pt-5 pb-10 phone:px-3">
      <ViewHead title={t("Activity")}>
      <span className="flex flex-wrap gap-x-[18px] gap-y-1 text-xs text-fg-2 phone:gap-x-3.5">
        {mini.map(([count, label, href]) => (
          <Link key={label} href={href} className="group/mini text-inherit no-underline hover:text-accent hover:underline">
            <b className="font-semibold tabular-nums text-fg group-hover/mini:text-accent">{count ?? "…"}</b> {label}
          </Link>
        ))}
      </span>
      </ViewHead>

      {failed.length > 0 && filter !== "failed" && (
        <button
          type="button"
          className="mb-3.5 flex w-full cursor-pointer items-center gap-2 rounded-xl border border-bad/40 bg-bad-soft px-3.5 py-[9px] text-left text-sm text-on-bad-soft hover:brightness-104"
          onClick={() => setFilter("failed")}
        >
          ⚠ {tn(failed.length, "{n} run failed in the last 24 h — review", "{n} runs failed in the last 24 h — review")}
        </button>
      )}

      <ActivityFeed
        projectTitle={projectTitle}
        runs={runs}
        chats={chats}
        bundles={bundles}
        agents={agentsData?.agents ?? []}
        workflows={wfData?.workflows ?? []}
        filter={filter}
        setFilter={setFilter}
      />
    </div>
  );
}

/* ---------- activity feed ---------- */

type FeedFilter = "all" | "run" | "session" | "knowledge" | "failed";

interface FeedItem {
  at: string;
  kind: "run" | "session" | "knowledge";
  /** Avatar face: the agent's emoji, or a kind glyph for agent-less rows. */
  emoji: string;
  title: string;
  sub: string;
  href: string;
  lamp: string;
  /** Labeled state chip ("done", "failed", "working"); omitted where there is nothing to report. */
  status?: string;
}

/** Working items land in "now"; the rest bucket by calendar day. */
function dayBucket(f: FeedItem): string {
  if (f.lamp === "running") return "now";
  const d = new Date(f.at);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return "today";
  const y = new Date(today);
  y.setDate(y.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return "yesterday";
  return "earlier";
}

/** A day bucket, in words. */
const BUCKET: Record<string, string> = { now: t("now"), today: t("today"), yesterday: t("yesterday"), earlier: t("earlier") };

const FILTERS: Array<[FeedFilter, string]> = [
  ["all", t("all")],
  ["run", t("runs")],
  ["session", t("chats")],
  ["knowledge", t("knowledge")],
];

function ActivityFeed({
  projectTitle,
  runs,
  chats,
  bundles,
  agents,
  workflows,
  filter,
  setFilter,
}: {
  projectTitle: (slug: string) => string;
  runs: RunListItem[];
  chats: BusyChat[];
  bundles: BundleInfo[];
  agents: Agent[];
  workflows: WorkflowSummary[];
  filter: FeedFilter;
  setFilter: (f: FeedFilter) => void;
}) {
  const feed = useMemo(() => {
    const items: FeedItem[] = [];
    // Runs speak human: workflow display name, the request as the story,
    // and the outcome as a labeled chip instead of an "ok ·" prefix.
    const wfName = (slug?: string) =>
      slug ? (workflows.find((w) => w.slug === slug)?.name ?? slug) : undefined;
    for (const r of runs) {
      items.push({
        at: r.updatedAt,
        kind: "run",
        emoji: "⚙️",
        title: wfName(r.workflow) ?? r.id,
        sub: r.request ?? "",
        href: `/runs/${r.id}`,
        lamp: runLamp(r.status),
        status: runStatusLabel(r.status),
      });
    }
    for (const c of chats) {
      // Agent sessions show the agent (emoji + name), others the harness + scope.
      const agent =
        c.scope.kind === "agent"
          ? agents.find((m) => c.scope.kind === "agent" && m.slug === c.scope.slug)
          : undefined;
      // The agent leads the row — their face as avatar, their name as the
      // headline; what was discussed becomes the supporting line. Simple mode
      // drops the harness name — who worked, not what ran it.
      items.push({
        at: c.updatedAt,
        kind: "session",
        emoji: agent ? agent.emoji || "🤖" : "💬",
        title: agent ? agent.name : c.title || t("new chat"),
        sub: agent
          ? c.title || t("new chat")
          : chatOwner(c, agents, projectTitle),
        href: chatHref(c),
        lamp: c.awaitingApproval ? "blocked" : c.busy ? "running" : "ok",
        status: c.awaitingApproval ? t("needs approval") : c.busy ? t("working") : undefined,
      });
    }
    for (const b of bundles) {
      if (!b.updatedAt) continue;
      items.push({
        at: b.updatedAt,
        kind: "knowledge",
        emoji: "📚",
        title: b.name,
        sub: tn(b.concepts, "{n} concept", "{n} concepts"),
        href: `/knowledge/${encodeURIComponent(b.name)}`,
        lamp: "ok",
      });
    }
    const visible =
      filter === "all"
        ? items
        : filter === "failed"
          ? items.filter((i) => i.kind === "run" && i.lamp === "failed")
          : items.filter((i) => i.kind === filter);
    // Anything still working comes first; the rest by recency.
    return visible
      .sort((a, b) => {
        const run = Number(b.lamp === "running") - Number(a.lamp === "running");
        return run !== 0 ? run : b.at.localeCompare(a.at);
      })
      .slice(0, 15);
  }, [runs, chats, bundles, agents, filter]);

  // Thin day separators; emitted whenever the bucket changes down the list.
  let lastBucket = "";
  const chip = (on: boolean, bad?: boolean) =>
    cn(
      "inline-flex cursor-pointer items-center gap-0.5 rounded-lg border px-2.5 py-0.5 text-2xs transition-colors",
      on
        ? cn("border-transparent", bad ? "bg-bad-soft text-on-bad-soft" : "bg-accent-soft text-on-accent-soft")
        : "border-line bg-transparent text-fg-2 hover:text-fg"
    );

  return (
    <Panel
      className="activity-feed animate-rise"
      title={t("Latest")}
      actions={
        <span className="flex flex-wrap gap-1.5">
          {FILTERS.map(([k, label]) => (
            <button key={k} type="button" className={chip(filter === k)} aria-pressed={filter === k} onClick={() => setFilter(k)}>
              {label}
            </button>
          ))}
          {filter === "failed" && (
            <button type="button" className={chip(true, true)} onClick={() => setFilter("all")}>
              {t("failed")} <Icon name="close" className="ms-sm" />
            </button>
          )}
        </span>
      }
    >
      {feed.length === 0 ? (
        <div className="px-[18px] py-4 text-sm text-fg-2">
          {filter === "all"
            ? t("nothing yet — run a workflow or start a chat")
            : t("nothing here for this filter")}
        </div>
      ) : (
        <div className="flex flex-col p-1.5">
          {feed.map((f) => {
            const bucket = dayBucket(f);
            const sep = bucket !== lastBucket ? bucket : null;
            lastBucket = bucket;
            return (
              <div key={`${f.kind}:${f.href}:${f.at}`}>
                {sep && <Eyebrow className="block px-2.5 pt-3 pb-1">{BUCKET[sep] ?? sep}</Eyebrow>}
                <ListRow
                  href={f.href}
                  leading={
                    // The face, with a presence dot that shows only while actually working.
                    <span className="relative text-[18px] leading-none">
                      <span aria-hidden>{f.emoji}</span>
                      {f.lamp === "running" && (
                        <span className="absolute -right-1 -bottom-1 grid rounded-full bg-surface p-px">
                          <Dot tone="working" />
                        </span>
                      )}
                    </span>
                  }
                  title={trimTitle(f.title)}
                  // On a phone the face says what it is; the name needs the room.
                  titleExtra={<span className="phone:hidden"><Tag tone={KIND_TONE[f.kind]}>{KIND_LABEL[f.kind]}</Tag></span>}
                  sub={f.sub && trimTitle(f.sub)}
                  meta={
                    <span className="flex items-center gap-2">
                      {f.status && <Tag tone={STATUS_TONE[f.lamp] ?? "neutral"}>{f.status}</Tag>}
                      <span title={new Date(f.at).toLocaleString(locale)}>{fmtAgo(f.at)}</span>
                      <Icon name="chevron_right" className="ms-sm phone:hidden" />
                    </span>
                  }
                />
              </div>
            );
          })}
        </div>
      )}
    </Panel>
  );
}

const KIND_TONE: Record<FeedItem["kind"], "accent" | "ask" | "ok"> = { run: "accent", session: "ask", knowledge: "ok" };
const KIND_LABEL: Record<FeedItem["kind"], string> = { run: t("run"), session: t("chat"), knowledge: t("knowledge") };
const STATUS_TONE: Record<string, "ok" | "bad" | "accent" | "neutral"> = { ok: "ok", failed: "bad", blocked: "bad", running: "accent", aborted: "neutral" };

/* ---------- today ---------- */

/** "4 min", "1 h 20 min" — how long something has been going. */
function since(iso?: string): string {
  if (!iso) return "";
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (m < 1) return t("just started");
  if (m < 60) return t("{m} min", { m });
  return t("{h} h {m} min", { h: Math.floor(m / 60), m: m % 60 });
}

/** So many rows of what needs you before the rest folds away. */
const NEEDS_SHOWN = 5;

interface TodayRow {
  key: string;
  owner: string;
  title: string;
  meta: string;
  href: string;
  tone?: "waiting" | "working";
}

/**
 * What is open right now, and only while something is: what needs you (the
 * attention list, with "next") and what is in progress (agents mid-turn,
 * running workflows). Every row says whose it is first. With nothing
 * waiting and nothing running there is nothing here: an empty card told
 * nobody anything, and what got done is the activity below.
 */
function Today({
  runs,
  chats,
  agents,
  workflows,
  projectTitle,
}: {
  runs: RunListItem[];
  chats: BusyChat[];
  agents: Agent[];
  workflows: WorkflowSummary[];
  projectTitle: (slug: string) => string;
}) {
  const waiting = useAttention() ?? [];
  const hash = useHashPath();
  const status = useApi("agents.status", {}, { interval: 5000 });
  const wfName = (slug?: string) => (slug ? (workflows.find((w) => w.slug === slug)?.name ?? slug) : t("workflow"));
  // When a chat's turn started, from the agents' status (the chat list does not carry it).
  const startedAt = new Map<string, string>();
  for (const st of Object.values(status ?? {})) for (const w of st.working) if (w.since) startedAt.set(w.chatId, w.since);

  const progress: TodayRow[] = [
    ...chats
      .filter((c) => c.busy && !c.awaitingApproval)
      .map((c) => ({
        key: `c:${c.id}`,
        owner: chatOwner(c, agents, projectTitle),
        title: trimTitle(c.title || t("new chat")),
        meta: `${t("working")}${startedAt.get(c.id) ? ` · ${since(startedAt.get(c.id))}` : ""}`,
        href: chatHref(c),
        tone: "working" as const,
      })),
    ...runs
      .filter((r) => r.status === "running")
      .map((r) => ({
        key: `r:${r.id}`,
        owner: `⚙️ ${wfName(r.workflow)}`,
        title: trimTitle(r.request ?? ""),
        meta: t("running"),
        href: `/runs/${r.id}`,
        tone: "working" as const,
      })),
  ];

  const next = nextItem(waiting, hash);
  // The same thing from the same one is one row that says how often: a routine that fails every night is one problem.
  const [all, setAll] = useState(false);
  const same = new Map<string, { item: (typeof waiting)[number]; times: number }>();
  for (const i of waiting) {
    // An answer is owed to each request; only failures repeat.
    const key = i.kind === "failed" ? `${ownerText(i.owner)}\n${i.title}` : i.id;
    const g = same.get(key);
    if (g) g.times++;
    else same.set(key, { item: i, times: 1 });
  }
  const groups = [...same.values()];
  const shown = all ? groups : groups.slice(0, NEEDS_SHOWN);
  if (waiting.length === 0 && progress.length === 0) return null;

  return (
    <div className="today mb-3.5 flex flex-col gap-3.5">
      {waiting.length > 0 && (
        <Panel
          className="today-section"
          title={t("needs you")}
          count={waiting.length}
          actions={
            next && (
              <Button size="sm" onClick={() => openAttention(next)}>
                {t("start")} <Icon name="arrow_forward" className="ms-sm" />
              </Button>
            )
          }
        >
          <div className="p-1.5">
            {shown.map(({ item: i, times }) => (
              <ListRow
                key={i.id}
                className="today-row waiting"
                onClick={() => openAttention(i)}
                leading={<Icon name={attentionIcon(i.kind)} className={cn("ms-sm", i.kind === "failed" && "text-bad")} />}
                over={ownerText(i.owner)}
                title={i.title}
                titleExtra={times > 1 && <span className="flex-none text-xs tabular-nums text-fg-2" title={t("the same, {n} times", { n: times })}>×{times}</span>}
                meta={`${attentionLabel(i.kind)} · ${fmtAgo(i.since)}`}
              />
            ))}
            {groups.length > shown.length && (
              <Button variant="quiet" size="sm" className="mt-1 ml-1" onClick={() => setAll(true)}>
                {t("show {n} more", { n: groups.length - shown.length })}
              </Button>
            )}
          </div>
        </Panel>
      )}

      {progress.length > 0 && (
        <Panel className="today-section" title={t("in progress")}>
          <div className="p-1.5">{progress.map((r) => <Row key={r.key} r={r} />)}</div>
        </Panel>
      )}
    </div>
  );
}

function Row({ r }: { r: TodayRow }) {
  return (
    <ListRow
      className="today-row"
      href={r.href}
      over={r.owner}
      title={r.title}
      meta={
        <span className="inline-flex items-center gap-1.5">
          {r.tone === "working" && <Dot tone="working" />}
          {r.meta}
        </span>
      }
    />
  );
}
