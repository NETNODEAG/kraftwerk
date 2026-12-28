import { promises as fs } from "node:fs";
import path from "node:path";
import * as z from "zod";
import { getAgent } from "../../core/agents.js";
import {
  answerElicitation,
  cancelChat,
  createChat,
  deleteChat,
  forkChat,
  getChat,
  listAgentSessionsFor,
  warmChat,
  startOptionsFor,
  listChats,
  postMessage,
  renameChat,
  resetSession,
  switchChatAgent,
  resolvePermission,
  setChatConfig,
  setChatProject,
  setChatVibeable,
  steerChat,
  stopChatTask,
  subscribeChat,
} from "../../core/chat/sessions.js";
import { attachmentPath, readMeta, saveAttachment } from "../../core/chat/store.js";
import { linkThing, unlinkThing } from "../../core/chat/things.js";
import { markChatSeen, pinChat, withMarks } from "../../core/chat/marks.js";
import type { ChatAgentId, ChatPerson, ChatScope } from "../../core/chat/types.js";
import { remoteCaller, type Trust } from "../trust.js";
import { hiddenChat } from "../private.js";
import { personOf } from "../person.js";
import { findTask } from "../../core/boards.js";
import { getProject } from "../../core/projects.js";
import { inert, storedMime } from "./mime.js";
import { projectErrors } from "./projects.js";
import { ApiError, fail, readRawBody, reply, route, type Ctx } from "./router.js";

const AGENTS: readonly string[] = ["claude", "codex", "pi", "antigravity"];

/** A chat id that names no chat folder (or a malformed one) is a 400. */
const validChat = <T>(p: Promise<T>, message = "invalid chat id"): Promise<T> =>
  p.catch((err) => {
    throw err instanceof ApiError ? err : new ApiError(400, message);
  });

/** Sessions report refusals as `{error, status?}`; the success value is the chat's meta. */
const metaOf = <M>(result: { error?: string; status?: number; meta?: M }): M => (result.error ? fail(result.status ?? 400, result.error) : (result.meta as M));

/** A message or steer: text plus references to files already uploaded (chats.attach). */
const Said = z.object({
  text: z.string().default(""),
  attachments: z.array(z.object({ name: z.string(), mimeType: z.string(), size: z.number().default(0) })).default([]),
});

/** Where a new chat runs; unknown kinds fall back to a general chat. */
const NewChat = z.object({
  agent: z.string().optional(),
  scope: z.object({ kind: z.string(), runId: z.string().optional(), bundle: z.string().optional(), slug: z.string().optional(), task: z.string().optional() }).optional(),
  resume: z.string().optional(),
  /** An agent's chat started in a project: listed with the project (meta.project). */
  project: z.string().optional(),
  /** The board task the chat works on (<project>/<board>/<task> or <board>/<task>): listed on the task's page (meta.task). */
  task: z.string().optional(),
  /** Settings to start with, by config id (see agents.options): applied before the first prompt. */
  config: z.record(z.string(), z.union([z.string(), z.boolean()])).optional(),
});

/** An action on a running chat: `{ok}` when it went through, 409 with the reason when the chat refused. */
const act = <const N extends string, const P extends string, S extends z.ZodType>(
  name: N,
  path: P,
  summary: string,
  body: S,
  run: (c: Ctx<z.output<S>>, body: z.output<S>) => Promise<{ error?: string }>,
) =>
  route({ name, method: "POST", path, summary, errors: 400, body }, async (c) => {
    const result = await run(c as Ctx<z.output<S>>, await c.body<z.output<S>>());
    return result.error ? reply(409, result as { error: string }) : { ok: true as const };
  });

const textOf = (body: z.output<typeof Said>): string => {
  const text = body.text.trim();
  if (!text && body.attachments.length === 0) fail(400, "text is required");
  return text || "(see attached)";
};

/** The scope a new chat runs in; agent and project chats take their harness from the definition, not the caller. */
async function scopeOf(body: z.output<typeof NewChat>): Promise<{ agent: string; scope: ChatScope }> {
  const s = body.scope;
  if (s?.kind === "agent" && s.slug) {
    const def = await getAgent(s.slug).catch(() => null);
    if (!def) fail(404, "agent not found");
    // `task`: the session is opened for a board task (<project>/<board>/<task>): its context carries the task, and it runs unattended like a routine's.
    return { agent: def.harness, scope: { kind: "agent", slug: def.slug, ...(s.task ? { task: s.task } : {}) } };
  }
  if (s?.kind === "project" && s.slug) {
    // A project chat needs its folder; a missing one is a 404 here, not a chat that apologizes.
    const found = await getProject(s.slug).catch((err: Error) => {
      throw new ApiError(projectErrors(err.message), err.message);
    });
    if (!found) fail(404, "project not found");
    return { agent: found.harness, scope: { kind: "project", slug: found.slug } };
  }
  const agent = body.agent ?? "";
  if (s?.kind === "run" && s.runId) return { agent, scope: { kind: "run", runId: s.runId } };
  if (s?.kind === "kraftwerk") return { agent, scope: { kind: "kraftwerk" } };
  if (s?.kind === "knowledge") return { agent, scope: { kind: "knowledge", ...(s.bundle ? { bundle: s.bundle } : {}) } };
  return { agent, scope: { kind: "general" } };
}

/** The slug of an existing project, else a 404 (or the error reading it). */
async function projectSlug(slug: string): Promise<string> {
  const found = await getProject(slug).catch((err: Error) => {
    throw new ApiError(projectErrors(err.message), err.message);
  });
  if (!found) fail(404, "project not found");
  return found.slug;
}

/** Who a chat or message is signed with: the person asking (server/person.ts). */
const chatPersonOf = async (trust: Trust): Promise<ChatPerson> => {
  const p = await personOf(trust);
  return { handle: p.handle, ...(p.id ? { id: p.id } : {}), ...(p.email ? { email: p.email } : {}) };
};

/**
 * A private routine's run (meta.private) is not there for a remote caller
 * (trust.ts remoteCaller): a 404, as if it did not exist. This machine and
 * the LAN see it. What else says something of a chat asks ../private.ts too.
 */
async function hiddenFrom(trust: Trust, id: string): Promise<void> {
  if (await hiddenChat(trust, id)) fail(404, "not found");
}

/** Every route on one chat (`:id`) checks hiddenFrom first. */
function guarded<R extends { path: string; handle: (c: Ctx<never>) => Promise<unknown> }>(r: R): R {
  if (!r.path.includes("/:id")) return r;
  const handle = r.handle as (c: Ctx) => Promise<unknown>;
  return {
    ...r,
    handle: async (c: Ctx) => {
      await hiddenFrom(c.trust, c.params.id);
      return handle(c);
    },
  } as R;
}

/** `?types=a,b`: the event types a reader shows, when it names them. */
function typesAsked(query: URLSearchParams): Set<string> | null {
  const types = (query.get("types") ?? "").split(",").map((t) => t.trim()).filter(Boolean);
  return types.length ? new Set(types) : null;
}

/**
 * Which of a chat's events a reader asked for: `?types=a,b` (only those) and `?after=N` (only later
 * ones), or null for all of them. A phone reads a chat through the relay: most of a long transcript's
 * bytes are events it never shows (each turn's command list), and what it already holds it need not
 * fetch again.
 */
function eventsAsked(query: URLSearchParams): ((ev: { seq: number; type: string }) => boolean) | null {
  const wanted = typesAsked(query);
  const after = Number(query.get("after") ?? "0") || 0;
  if (!wanted && after <= 0) return null;
  return (ev) => ev.seq > after && (!wanted || wanted.has(ev.type));
}

/** Chats: ACP sessions with a coding agent, their event stream, and what a person does in them. */
export const chatRoutes = [
  route({ name: "chats.list", method: "GET", path: "/api/chats", summary: "every chat with its live state, and what the person asking marked on it (unread, pinnedAt); a remote caller's list leaves private routines' runs out" }, async (c) => {
    const chats = await listChats();
    return { chats: await withMarks(remoteCaller(c.trust) ? chats.filter((x) => !x.private) : chats, await chatPersonOf(c.trust)) };
  }),
  route({ name: "chats.create", method: "POST", path: "/api/chats", summary: "start a chat {agent, scope, resume?, project?, task?, config?}", errors: 404, body: NewChat }, async (c) => {
    // `resume` continues one of the agent's own sessions (see agents.sessions).
    const body = await c.body();
    const { agent, scope } = await scopeOf(body);
    if (!AGENTS.includes(agent)) fail(400, "agent must be claude, codex, pi, or antigravity");
    if (body.project && scope.kind !== "agent") fail(400, "only an agent's chat takes a project");
    const project = body.project ? await projectSlug(body.project) : undefined;
    const task = body.task ? ((await findTask(body.task).catch(() => null)) ?? fail(404, `no task "${body.task}"`)).ref : undefined;
    try {
      return await createChat({
        agent: agent as ChatAgentId,
        scope,
        author: await chatPersonOf(c.trust),
        ...(project ? { project } : {}),
        ...(task ? { task } : {}),
        ...(body.resume ? { resume: body.resume } : {}),
        ...(body.config ? { config: body.config } : {}),
      });
    } catch (err) {
      throw new ApiError(400, (err as Error).message);
    }
  }),
  route({ name: "agents.sessions", method: "GET", path: "/api/agent-sessions", summary: "the agent's own sessions in the workspace ?agent=claude|codex|pi|antigravity", errors: 502 }, async (c) => {
    const agent = c.query.get("agent") ?? "claude";
    if (!AGENTS.includes(agent)) fail(400, "agent must be claude, codex, pi, or antigravity");
    return { sessions: await listAgentSessionsFor(agent as ChatAgentId) };
  }),
  route({ name: "agents.options", method: "GET", path: "/api/agent-options", summary: "the model and thinking depth a new chat on ?agent= can start with, as the agent announces them", errors: 502 }, async (c) => {
    const agent = c.query.get("agent") ?? "claude";
    if (!AGENTS.includes(agent)) fail(400, "agent must be claude, codex, pi, or antigravity");
    try {
      return { options: await startOptionsFor(agent as ChatAgentId) };
    } catch (err) {
      throw new ApiError(502, `${agent} did not answer: ${(err as Error).message}`);
    }
  }),
  route({ name: "chats.get", method: "GET", path: "/api/chats/:id", summary: "the chat's meta and events; ?types=a,b and ?after=N leave the other events out" }, async (c) => {
    const chat = (await validChat(getChat(c.params.id))) ?? fail(404, "not found");
    const asked = eventsAsked(c.query);
    return asked ? { ...chat, events: chat.events.filter(asked) } : chat;
  }),
  route({ name: "chats.delete", method: "DELETE", path: "/api/chats/:id", summary: "delete the chat" }, async (c) => {
    const result = await validChat(deleteChat(c.params.id));
    return reply(result.error ? 404 : 200, result);
  }),
  route({ name: "chats.rename", method: "PATCH", path: "/api/chats/:id", summary: "rename the chat {title}", body: z.object({ title: z.string() }) }, async (c) => {
    const { title } = await c.body();
    const result = await validChat(renameChat(c.params.id, title), "invalid chat id or body");
    return reply(result.error ? (result.error === "not found" ? 404 : 400) : 200, result);
  }),
  route(
    {
      name: "chats.setProject",
      method: "POST",
      path: "/api/chats/:id/project",
      summary: "file an agent's chat under a project {project}, or under none {project: null}",
      errors: 400,
      body: z.object({ project: z.string().nullable() }),
    },
    async (c) => {
      const { project } = await c.body();
      const slug = project ? await projectSlug(project) : null;
      return metaOf(await validChat(setChatProject(c.params.id, slug)));
    },
  ),
  // Replays from ?after=N, then streams new events as they happen; ?types=a,b streams only those.
  route({ name: "chats.events", method: "GET", path: "/api/chats/:id/events", summary: "SSE: the chat's events from ?after=N, only ?types=a,b when given", raw: true }, async ({ req, res, params, query }) => {
    const afterSeq = Number(query.get("after") ?? "0") || 0;
    const wanted = typesAsked(query);
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
    const unsubscribe = await subscribeChat(params.id, afterSeq, (ev: { seq: number; type: string }) => {
      if (!wanted || wanted.has(ev.type)) res.write(`id: ${ev.seq}\ndata: ${JSON.stringify(ev)}\n\n`);
    }).catch(() => null);
    if (!unsubscribe) return void res.end();
    const heartbeat = setInterval(() => res.write(":hb\n\n"), 25_000);
    req.on("close", () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  }),
  route(
    {
      name: "chats.setVibeable",
      method: "POST",
      path: "/api/chats/:id/vibeable",
      summary: "open an app {slug} in the chat's preview pane (cwd follows), or close it {slug: null}",
      errors: 400,
      body: z.object({ slug: z.string().nullable().optional() }),
    },
    async (c) => {
      const { slug } = await c.body();
      return metaOf(await setChatVibeable(c.params.id, slug || null));
    },
  ),
  route(
    {
      name: "chats.link",
      method: "POST",
      path: "/api/chats/:id/things",
      summary: "link a thing to the chat by its key {thing}: one of the things it works on (meta.things), the latest last",
      errors: 400,
      body: z.object({ thing: z.string() }),
    },
    async (c) => metaOf(await validChat(linkThing(c.params.id, (await c.body()).thing))),
  ),
  route({ name: "chats.unlink", method: "DELETE", path: "/api/chats/:id/things/:thing", summary: "take a thing off the chat", errors: 400 }, async (c) =>
    metaOf(await validChat(unlinkThing(c.params.id, c.params.thing))),
  ),
  // What a person marks on a chat is their own: always the one asking, never one the body names (core/chat/marks.ts).
  route({ name: "chats.seen", method: "POST", path: "/api/chats/:id/seen", summary: "the person asking has read the chat {at?: up to when, default now}", errors: 400, body: z.object({ at: z.iso.datetime({ offset: true }).optional() }) }, async (c) => {
    if (!(await validChat(readMeta(c.params.id)))) fail(404, "not found");
    await markChatSeen(c.params.id, await chatPersonOf(c.trust), (await c.body()).at);
    return { ok: true as const };
  }),
  route({ name: "chats.pin", method: "POST", path: "/api/chats/:id/pin", summary: "pin the chat for the person asking, or take the pin off {pinned}", errors: 400, body: z.object({ pinned: z.boolean() }) }, async (c) => {
    if (!(await validChat(readMeta(c.params.id)))) fail(404, "not found");
    await pinChat(c.params.id, await chatPersonOf(c.trust), (await c.body()).pinned);
    return { ok: true as const };
  }),
  route({ name: "chats.fork", method: "POST", path: "/api/chats/:id/fork", summary: "a new chat continuing a copy of this one's session", errors: 400 }, async (c) => metaOf(await forkChat(c.params.id, await chatPersonOf(c.trust)))),
  route({ name: "chats.resetSession", method: "POST", path: "/api/chats/:id/reset-session", summary: "forget the agent's session; the next message starts fresh", errors: 400 }, async (c) =>
    metaOf(await resetSession(c.params.id)),
  ),
  route(
    { name: "chats.setAgent", method: "POST", path: "/api/chats/:id/agent", summary: "go on with another harness {agent}; it reads the conversation so far", errors: 400, body: z.object({ agent: z.string().default("") }) },
    async (c) => {
      const { agent } = await c.body<{ agent: string }>();
      if (!AGENTS.includes(agent)) fail(400, "agent must be claude, codex, pi, or antigravity");
      return metaOf(await switchChatAgent(c.params.id, agent as ChatAgentId));
    },
  ),
  // The body is the file itself; x-file-name names it, content-type types it.
  route({ name: "chats.attach", method: "POST", path: "/api/chats/:id/attachments", summary: "upload an attachment for the next message", errors: 400, upload: true }, async (c) => {
    if (!(await getChat(c.params.id))) fail(404, "not found");
    const data = await readRawBody(c.req, 25_000_000);
    if (data.length === 0) fail(400, "empty file");
    const mimeType = (c.req.headers["content-type"] ?? "application/octet-stream").split(";")[0].trim();
    const name = await saveAttachment(c.params.id, decodeURIComponent(String(c.req.headers["x-file-name"] ?? "file")), data);
    return { name, mimeType, size: data.length };
  }),
  route({ name: "chats.attachment", method: "GET", path: "/api/chats/:id/attachments/:name", summary: "a stored attachment", raw: true }, async ({ res, params }) => {
    let data: Buffer;
    let file: string;
    try {
      file = attachmentPath(params.id, params.name);
      data = await fs.readFile(file);
    } catch {
      return fail(404, "not found");
    }
    const mime = storedMime(path.extname(file).toLowerCase()) ?? "application/octet-stream";
    res.writeHead(200, {
      "content-type": mime,
      "content-length": data.length,
      "cache-control": "private, max-age=86400",
      "x-content-type-options": "nosniff",
      // Whoever may write to the chat may attach a page or an SVG, and the thread links it to open in a tab.
      ...inert(mime),
    });
    res.end(data);
  }),

  act("chats.message", "/api/chats/:id/message", "send a message {text, attachments?}", Said, async (c, body) =>
    postMessage(c.params.id, textOf(body), { attachments: body.attachments, by: await chatPersonOf(c.trust) }),
  ),
  act("chats.steer", "/api/chats/:id/steer", "add to the running turn {text, attachments?}", Said, async (c, body) =>
    steerChat(c.params.id, textOf(body), body.attachments, await chatPersonOf(c.trust)),
  ),
  act(
    "chats.permission",
    "/api/chats/:id/permission",
    "answer a permission request {requestId, optionId | null}",
    z.object({ requestId: z.string().default(""), optionId: z.string().nullable().default(null) }),
    (c, body) => resolvePermission(c.params.id, body.requestId, body.optionId),
  ),
  act("chats.cancel", "/api/chats/:id/cancel", "stop the running turn", z.object({}), (c) => cancelChat(c.params.id)),
  act("chats.warm", "/api/chats/:id/warm", "start the chat's agent ahead of a message (someone is writing one)", z.object({}), (c) => warmChat(c.params.id)),
  act(
    "chats.elicitation",
    "/api/chats/:id/elicitation",
    "answer the agent's question {requestId, action, content?}",
    z.object({
      requestId: z.string().default(""),
      action: z.enum(["accept", "decline", "cancel"]),
      content: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.string())])).default({}),
    }),
    (c, { requestId, action, content }) => answerElicitation(c.params.id, requestId, action === "accept" ? { action, content } : { action }),
  ),
  act("chats.stopTask", "/api/chats/:id/task-stop", "stop one background task {taskId}", z.object({ taskId: z.string().default("") }), (c, body) => stopChatTask(c.params.id, body.taskId)),
  act(
    "chats.config",
    "/api/chats/:id/config",
    "set a session option {configId, value}",
    z.object({ configId: z.string().default(""), value: z.union([z.string(), z.boolean()]).default("") }),
    (c, body) => setChatConfig(c.params.id, body.configId, body.value),
  ),
].map(guarded);
