import { listAgents } from "../core/agents.js";
import { listAttention } from "../core/attention.js";
import { listChats } from "../core/chat/sessions.js";
import { readLastEvents } from "../core/chat/store.js";
import { listProjects } from "../core/projects.js";
import { listRuns } from "../core/runs.js";
import { perWorkspace } from "../core/workspace.js";
import type { OpenWorkspace } from "./server.js";
import { chatInHref, notOf } from "./private.js";
import type { Trust } from "./trust.js";

/**
 * What is happening on this machine, across every open workspace: the hub
 * page's second column (server.ts hubPage), read again every few seconds
 * (hub.activity). Two lists, each naming its workspace by slug:
 *
 * - `waiting`: what waits for someone — approvals, questions, failures,
 *   routines without a runner, tasks in review (core/attention.ts);
 * - `chats`: every chat at work or waiting, and the most recent others,
 *   each finished one with the line its agent ended on (`result`);
 * - `workspaces`: when each one was last active.
 *
 * Only open workspaces are read (each in its own context, `ws.run`); a
 * stopped one has nothing going on. A caller that is not this machine does
 * not see private routines' chats, as in chats.list, nor what waits in them.
 *
 * The page acts on what waits without leaving: an approval carries its
 * choices (answered with chats.permission of its workspace), a failure the
 * notification behind it (notifications.read puts it away,
 * notifications.diagnose has a chat look into it).
 */
export interface HubWaiting {
  ws: string;
  /** The attention item's id: the request (approval, question), the notification (failed), or a name for the state (review:<task>, runner:<which>). */
  id: string;
  kind: string;
  title: string;
  /** Whose it is: the agent, project or channel. */
  owner?: string;
  /** The workspace route it opens at. */
  path: string;
  since: string;
  /** Approvals: the chat it waits in and the choices the agent offered. */
  chatId?: string;
  options?: Array<{ optionId: string; name: string; kind?: string }>;
  /** Failures: the notification to mark read; `diagnose` when a chat can look into it. */
  notificationId?: string;
  diagnose?: boolean;
}

export interface HubChat {
  ws: string;
  id: string;
  title: string;
  /** Whose it is, the way the web UI says it: "🐻 Max", "📁 Relaunch", "#launch". */
  owner: string;
  path: string;
  updatedAt: string;
  state: "waiting" | "working" | "idle";
  /** An idle chat: the first line of what its agent said last. */
  result?: string;
}

/** A workflow run, for the list of recent work. */
export interface HubRun {
  ws: string;
  id: string;
  /** The workflow's name, else what was asked. */
  title: string;
  /** What it was asked to do, when the title is the workflow. */
  detail?: string;
  path: string;
  at: string;
  status: string;
}

/** A project, for the list of recent work: when something in its folder last changed. */
export interface HubProject {
  ws: string;
  slug: string;
  title: string;
  path: string;
  at: string;
}

export interface HubActivity {
  /** The newest workflow runs and the projects that changed last: with the chats, the page's list of recent work. Runs for this machine's own browser only. */
  runs: HubRun[];
  projects: HubProject[];
  waiting: HubWaiting[];
  /** Every chat that works or waits, and the most recent of the rest. */
  chats: HubChat[];
  /** Per open workspace (by slug): when a chat of it last moved. */
  workspaces: Record<string, { lastActive?: string }>;
}

/** Idle chats sent along; the page folds repeats (a routine's runs) into one row, so more than it shows. */
export const HUB_RECENT_CHATS = 60;
const HUB_RECENT_RUNS = 40;
const HUB_RECENT_PROJECTS = 40;
const RESULT_MAX = 160;

type Chat = Awaited<ReturnType<typeof listChats>>[number];

/** As web/src/dashboard.tsx chatHref. */
function chatPath(c: Chat): string {
  const scope = c.scope as { kind: string; slug?: string };
  if (scope.kind === "channel") return `/channels/${scope.slug}`;
  if (scope.kind === "project") return `/projects/${scope.slug}/chat/${c.id}`;
  return scope.kind === "agent" ? `/agents/${scope.slug}/chat/${c.id}` : `/agents/chats/${c.id}`;
}

/** The result line per chat, kept until the chat moves again. */
const results = perWorkspace(() => new Map<string, { at: string; line?: string }>());

/**
 * What a chat ended on, in one line: the first line of the agent's closing
 * message — its text after the last tool call of the last turn — without
 * the markdown. Nothing while the last word is the person's.
 */
export function resultLine(events: Awaited<ReturnType<typeof readLastEvents>>): string | undefined {
  let text = "";
  for (const e of events) {
    if ("subagent" in e && e.subagent) continue;
    if (e.type === "user_message" || e.type === "tool_call" || e.type === "tool_update") text = "";
    else if (e.type === "text") text += e.text;
  }
  const line = text
    .split("\n")
    .map((l) => l.replace(/^\s*(?:#{1,6}\s+|[-*+]\s+|>\s+|\d+\.\s+)/, "").replace(/\*\*|__|`/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").trim())
    .find((l) => /[\p{L}\p{N}]/u.test(l));
  if (!line) return undefined;
  return line.length > RESULT_MAX ? `${line.slice(0, RESULT_MAX - 1).trimEnd()}…` : line;
}

/** Inside a workspace's context: the result lines of these chats of it. */
async function fillResults(chats: HubChat[]): Promise<void> {
  const cache = results();
  await Promise.all(
    chats.map(async (c) => {
      let hit = cache.get(c.id);
      if (hit?.at !== c.updatedAt) {
        hit = { at: c.updatedAt, line: resultLine(await readLastEvents(c.id).catch(() => [])) };
        cache.set(c.id, hit);
      }
      if (hit.line) c.result = hit.line;
    }),
  );
  // Chats that left the list are forgotten with it.
  if (cache.size > 4 * HUB_RECENT_CHATS) for (const id of [...cache.keys()].slice(0, cache.size - 2 * HUB_RECENT_CHATS)) cache.delete(id);
}

async function workspaceActivity(o: OpenWorkspace, all: boolean): Promise<HubActivity> {
  const [chats, attention, agents, projects, runs] = await Promise.all([
    listChats().catch(() => []),
    listAttention().catch(() => ({ items: [] })),
    listAgents().catch(() => []),
    listProjects().catch(() => ({ projects: [] })),
    // A private routine's run says what it was asked: this machine's own browser only, as with its chats.
    all ? listRuns().catch(() => []) : [],
  ]);
  const agent = new Map(agents.map((a) => [a.slug, `${a.emoji || "🤖"} ${a.name}`]));
  const project = new Map(projects.projects.map((p) => [p.slug, `📁 ${p.title}`]));
  // As web/src/dashboard.tsx chatOwner.
  const ownerOf = (c: Chat): string => {
    const scope = c.scope as { kind: string; slug?: string; runId?: string; bundle?: string };
    const slug = scope.slug ?? "";
    const inProject = c.project ? `${project.get(c.project) ?? `📁 ${c.project}`} · ` : "";
    if (scope.kind === "agent") return inProject + (agent.get(slug) ?? slug);
    if (scope.kind === "project") return project.get(slug) ?? `📁 ${slug}`;
    if (scope.kind === "channel") return `${inProject}#${slug}`;
    if (scope.kind === "run") return `⚙️ run ${scope.runId ?? ""}`.trim();
    if (scope.kind === "knowledge") return scope.bundle ? `📚 ${scope.bundle}` : "📚 knowledge";
    return "🎩 Ralv";
  };
  const lastActive = chats.reduce<string | undefined>((at, c) => (!at || c.updatedAt > at ? c.updatedAt : at), undefined);
  return {
    runs: runs
      .map((r): HubRun => {
        const request = r.request?.trim().split("\n")[0]?.slice(0, RESULT_MAX);
        return { ws: o.slug, id: r.id, title: r.workflow || request || "Run", ...(r.workflow && request ? { detail: request } : {}), path: `/runs/${encodeURIComponent(r.id)}`, at: r.startedAt ?? r.updatedAt, status: r.status };
      })
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, HUB_RECENT_RUNS),
    projects: projects.projects.flatMap((p): HubProject[] => (p.updatedAt ? [{ ws: o.slug, slug: p.slug, title: p.title || p.slug, path: `/projects/${encodeURIComponent(p.slug)}`, at: p.updatedAt }] : [])),
    workspaces: { [o.slug]: lastActive ? { lastActive } : {} },
    waiting: (all ? attention.items : notOf(new Set(chats.filter((c) => c.private).map((c) => c.id)), attention.items, (i) => i.chatId ?? chatInHref(i.href))).map((i) => {
      const owner = i.owner.agent ? `${i.owner.agent.emoji || "🤖"} ${i.owner.agent.name}` : i.owner.project ? `📁 ${i.owner.project.title}` : i.owner.channel ? `#${i.owner.channel}` : i.owner.workflow ? `⚙️ ${i.owner.workflow}` : undefined;
      return {
        ws: o.slug,
        id: i.id,
        kind: i.kind,
        title: i.title,
        ...(owner ? { owner } : {}),
        path: i.href,
        since: i.since,
        ...(i.kind === "approval" && i.chatId && i.options ? { chatId: i.chatId, options: i.options } : {}),
        ...(i.notificationId ? { notificationId: i.notificationId, ...(i.diagnosable ? { diagnose: true } : {}) } : {}),
      };
    }),
    chats: chats
      .filter((c) => all || !c.private)
      .map((c) => ({
        ws: o.slug,
        id: c.id,
        title: c.title || "untitled chat",
        owner: ownerOf(c),
        path: chatPath(c),
        updatedAt: c.updatedAt,
        state: c.awaitingApproval ? ("waiting" as const) : c.busy ? ("working" as const) : ("idle" as const),
      })),
  };
}

const RANK = { waiting: 0, working: 1, idle: 2 };
/** The kinds an agent is stopped on until someone answers. */
const BLOCKS = new Set(["approval", "question"]);

export async function hubActivity(open: OpenWorkspace[], trust: Trust): Promise<HubActivity> {
  const all = trust.kind === "local";
  const each = await Promise.all(open.map((o) => o.ws.run(() => workspaceActivity(o, all)).catch((): HubActivity => ({ runs: [], projects: [], waiting: [], chats: [], workspaces: { [o.slug]: {} } }))));
  // What waits and what works leads, whatever its age; then the newest.
  const sorted = each.flatMap((e) => e.chats).sort((a, b) => RANK[a.state] - RANK[b.state] || b.updatedAt.localeCompare(a.updatedAt));
  const chats = [...sorted.filter((c) => c.state !== "idle"), ...sorted.filter((c) => c.state === "idle").slice(0, HUB_RECENT_CHATS)];
  // Only what is sent gets its result read, each in its own workspace.
  await Promise.all(open.map((o) => o.ws.run(() => fillResults(chats.filter((c) => c.ws === o.slug && c.state === "idle"))).catch(() => {})));
  const newest = <T extends { at: string }>(rows: T[], n: number): T[] => rows.sort((a, b) => b.at.localeCompare(a.at)).slice(0, n);
  return {
    runs: newest(each.flatMap((e) => e.runs), HUB_RECENT_RUNS),
    projects: newest(each.flatMap((e) => e.projects), HUB_RECENT_PROJECTS),
    // What holds an agent up (an approval, a question) leads; then the newest.
    waiting: each.flatMap((e) => e.waiting).sort((a, b) => Number(BLOCKS.has(b.kind)) - Number(BLOCKS.has(a.kind)) || b.since.localeCompare(a.since)),
    chats,
    workspaces: Object.assign({}, ...each.map((e) => e.workspaces)),
  };
}
