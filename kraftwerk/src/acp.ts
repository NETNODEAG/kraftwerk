import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { Readable, Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import {
  client as clientApp,
  methods,
  ndJsonStream,
  PROTOCOL_VERSION,
  type CancelNotification,
  type ClientContext,
  type CloseSessionRequest,
  type DeleteSessionRequest,
  type ForkSessionRequest,
  type InitializeRequest,
  type ListSessionsRequest,
  type NewSessionRequest,
  type PromptRequest,
  type ResumeSessionRequest,
  type SetSessionConfigOptionRequest,
  type SetSessionModeRequest,
  type CreateElicitationRequest,
  type CreateElicitationResponse,
  type McpServer,
  type RequestPermissionRequest,
  type RequestPermissionResponse,
  type SessionConfigOption,
  type SessionModeState,
  type SessionNotification,
} from "@agentclientprotocol/sdk/unstable";
import type { McpServerConfig } from "./harness.js";
import { workspaceEnv } from "./core/env.js";
import { stableNodePath } from "./core/node-path.js";

/**
 * Agent Client Protocol plumbing shared by the inspector's chats and the
 * workflow ACP harness: the adapter packages (bundled with kraftwerk, so no
 * CLI on the PATH is needed), model/effort tuning, and spawning one adapter
 * as a subprocess speaking ACP over its stdio.
 *
 * Auth rides on the local CLI logins (Claude Code / Codex / Antigravity)
 * via the inherited environment — same story as the CLI harnesses.
 *
 * Antigravity is the exception to "bundled": Google ships no npm adapter,
 * its own CLI speaks ACP natively (`agy acp`), so that one is spawned from
 * the PATH and needs `agy` installed and logged in.
 */

export type AcpAgent = "claude" | "codex" | "antigravity";

const ADAPTERS: Record<"claude" | "codex", string> = {
  claude: "@agentclientprotocol/claude-agent-acp",
  codex: "@agentclientprotocol/codex-acp",
};

/** Agents whose own CLI is the ACP server: command + args, spawned from the PATH. */
const NATIVE: Partial<Record<AcpAgent, [string, string[]]>> = {
  antigravity: ["agy", ["acp"]],
};

/**
 * The adapter's executable: its package's `bin` (the packages' `exports`
 * may hide dist/, and claude-agent-acp's main is a library, not the CLI).
 */
function adapterEntry(agent: "claude" | "codex"): string {
  const pkgPath = fileURLToPath(import.meta.resolve(`${ADAPTERS[agent]}/package.json`));
  const bin = (JSON.parse(readFileSync(pkgPath, "utf8")) as { bin?: string | Record<string, string> }).bin;
  const rel = typeof bin === "string" ? bin : Object.values(bin ?? {})[0];
  if (!rel) throw new Error(`${ADAPTERS[agent]} names no executable`);
  return path.join(path.dirname(pkgPath), rel);
}

/** Effort tier -> Claude thinking budget (the adapter reads MAX_THINKING_TOKENS). */
const CLAUDE_THINKING_BUDGET: Record<string, number> = {
  low: 2048,
  medium: 8192,
  high: 16384,
  xhigh: 32000,
  max: 63999,
};

/**
 * Model/effort overrides ride on adapter-specific channels: the claude
 * adapter takes the model via session `_meta.claudeCode.options` and the
 * thinking budget via env; codex-acp merges a CODEX_CONFIG env JSON into
 * the session config it hands to `codex app-server`.
 */
export function adapterEnv(agent: AcpAgent, tuning: { model?: string; effort?: string }): NodeJS.ProcessEnv {
  // The workspace's environment when a server runs this (one per workspace, see core/env.ts); a CLI run has none and gets process.env.
  const env: NodeJS.ProcessEnv = workspaceEnv();
  if (agent === "claude" && tuning.effort && CLAUDE_THINKING_BUDGET[tuning.effort]) {
    env.MAX_THINKING_TOKENS = String(CLAUDE_THINKING_BUDGET[tuning.effort]);
  }
  if (agent === "codex" && (tuning.model || tuning.effort)) {
    env.CODEX_CONFIG = JSON.stringify({
      ...(tuning.model ? { model: tuning.model } : {}),
      ...(tuning.effort ? { model_reasoning_effort: tuning.effort } : {}),
    });
  }
  return env;
}

/** Effort tier -> Antigravity's thought_level choices (low | medium | high). */
const ANTIGRAVITY_THOUGHT: Record<string, string> = { low: "low", medium: "medium", high: "high", xhigh: "high", max: "high" };

/**
 * Model/effort for an adapter that takes them as session config options
 * (Antigravity: `model`, `thought_level`) instead of env or `_meta`: the
 * values to set once the session is open. Only choices the session offers
 * are set; anything else keeps the agent's default.
 */
export function tuningConfig(
  agent: AcpAgent,
  tuning: { model?: string; effort?: string },
  options: SessionConfigOption[] | null | undefined
): Array<{ configId: string; value: string }> {
  if (agent !== "antigravity" || !options?.length) return [];
  const offers = (id: string, value: string | undefined) => {
    const o = options.find((x) => x.id === id);
    return !!value && !!o && o.type === "select" && flatChoices(o).includes(value);
  };
  const out: Array<{ configId: string; value: string }> = [];
  if (offers("model", tuning.model)) out.push({ configId: "model", value: tuning.model! });
  const level = tuning.effort ? ANTIGRAVITY_THOUGHT[tuning.effort] : undefined;
  if (offers("thought_level", level)) out.push({ configId: "thought_level", value: level! });
  return out;
}

/** The values of a select option, its groups flattened. */
function flatChoices(o: SessionConfigOption): string[] {
  if (o.type !== "select") return [];
  return (o.options as Array<{ value?: string; options?: Array<{ value: string }> }>).flatMap((c) => (c.options ? c.options.map((x) => x.value) : c.value ? [c.value] : []));
}

/** Kraftwerk's MCP config (stdio or url) -> the protocol's session mcpServers entries. */
export function acpMcpServers(servers: Record<string, McpServerConfig> = {}): McpServer[] {
  return Object.entries(servers).map(([name, cfg]) =>
    "url" in cfg
      ? { type: "http" as const, name, url: cfg.url, headers: [] }
      : {
          name,
          command: cfg.command,
          args: cfg.args ?? [],
          env: Object.entries(cfg.env ?? {}).map(([n, value]) => ({ name: n, value })),
        }
  );
}

/* ---------- protocol extensions ---------- */

/**
 * Session updates beyond the published ACP schema, from the "AIR"
 * extension claude-agent-acp negotiates (agent-client-protocol#1992 for
 * subagents; async tasks alongside). A client that advertises the
 * capabilities gets Claude's subagents as independent child sessions
 * (`subagent_spawned`, then ordinary updates carrying the child's session
 * id) and its background work (backgrounded shells, monitors, workflows)
 * as async tasks — instead of the flattened generic Agent/Task tool call.
 *
 * The SDK validates every session/update against its schema and does not
 * know these kinds yet, so they never reach the Client through the SDK:
 * connectAcp diverts them off the wire before the SDK sees them.
 */
export type SubagentState = "completed" | "failed" | "cancelled" | "disconnected";
export type AsyncTaskState = "running" | "paused" | "completed" | "failed" | "stopped";

export type AcpExtensionUpdate =
  | { sessionUpdate: "subagent_spawned"; subagentSessionId: string; name: string; task: string }
  | { sessionUpdate: "subagent_state_update"; subagentSessionId: string; state: SubagentState }
  | {
      sessionUpdate: "async_task_spawned";
      asyncTaskId: string;
      name: string;
      taskType: string;
      description: string;
      showInTranscript?: boolean;
      canStop?: boolean;
      outputFilePath?: string;
      toolCallId?: string;
    }
  | {
      sessionUpdate: "async_task_progress";
      asyncTaskId: string;
      description?: string;
      summary?: string;
      lastToolName?: string;
      outputFilePath?: string;
      toolCallId?: string;
    }
  | {
      sessionUpdate: "async_task_state_update";
      asyncTaskId: string;
      state: AsyncTaskState;
      summary?: string;
      outputFilePath?: string;
      toolCallId?: string;
    };

export interface AcpExtensionNotification {
  sessionId: string;
  update: AcpExtensionUpdate;
}

const EXTENSION_KINDS = new Set<string>([
  "subagent_spawned",
  "subagent_state_update",
  "async_task_spawned",
  "async_task_progress",
  "async_task_state_update",
]);
// Cheap pre-check so only candidate lines are parsed.
const EXTENSION_LINE = /"sessionUpdate"\s*:\s*"(subagent_|async_task_)/;

/**
 * What kraftwerk advertises: the AIR extension's capability list in the
 * client's `_meta` — native subagent and async task streams, session
 * failures (rate limits, expired logins, provider outages) as structured
 * `session_info_update` metadata with a recommended action instead of
 * prose, and the per-turn file change report (see fileChangeReportMeta).
 * Both adapters implement the extension; an adapter without it ignores
 * the list and keeps its plain stream.
 */
export function extensionClientMeta(): Record<string, unknown> {
  return {
    jetbrains: {
      air: { version: 1, capabilities: ["nativeSubagentSessions", "asyncTasks", "sessionFailure", "agentFileChangeReport"] },
    },
  };
}

/**
 * Prompt `_meta` asking for a file change report at the end of the turn:
 * the adapter gives the agent a `report_changed_files` tool and the
 * result arrives as `session_info_update` metadata. One id per prompt.
 */
export function fileChangeReportMeta(requestId: string): Record<string, unknown> {
  return { jetbrains: { air: { version: 1, agentFileChangeReportRequest: { version: 1, requestId } } } };
}

/** Extension request methods the claude adapter offers (advertised in its initialize `_meta`). */
export const EXT_METHODS = {
  /** Inject a message into the running turn. */
  steer: "_session/steering",
  /** Stop one background task without cancelling the turn. */
  stopAsyncTask: "_session/async_task/stop",
} as const;

/** Extension notifications an adapter pushes to the client. */
export const EXT_NOTIFICATIONS = {
  /** Who the agent is signed in as (claude-agent-acp authStatus extension). */
  authStatus: "_auth/status_update",
} as const;

/** The AIR payload for `capability` inside a `_meta`, if the peer sent one. */
export function airMeta<T = Record<string, unknown>>(meta: unknown, capability: string): T | undefined {
  const air = (meta as { jetbrains?: { air?: Record<string, unknown> } } | null | undefined)?.jetbrains?.air;
  const payload = air?.[capability];
  return payload && typeof payload === "object" ? (payload as T) : undefined;
}

/** The extension notification on one wire line, if that is what the line is. */
export function parseExtensionLine(line: string): AcpExtensionNotification | null {
  if (!EXTENSION_LINE.test(line)) return null;
  try {
    const msg = JSON.parse(line) as { method?: string; params?: { sessionId?: string; update?: { sessionUpdate?: string } } };
    if (msg.method !== "session/update") return null;
    const update = msg.params?.update;
    if (!update || !EXTENSION_KINDS.has(update.sessionUpdate ?? "") || typeof msg.params?.sessionId !== "string") return null;
    return { sessionId: msg.params.sessionId, update: update as AcpExtensionUpdate };
  } catch {
    return null;
  }
}

/**
 * Filter the adapter's newline-delimited JSON-RPC output: extension
 * session updates go to `onExtension`, everything else passes through
 * byte-for-byte for the SDK. Lines may arrive split across chunks.
 */
export function divertExtensionUpdates(
  source: ReadableStream<Uint8Array>,
  onExtension: (n: AcpExtensionNotification) => void
): ReadableStream<Uint8Array> {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffered = "";
  const handle = (line: string, ctrl: TransformStreamDefaultController<Uint8Array>, tail: string) => {
    const ext = parseExtensionLine(line);
    if (ext) onExtension(ext);
    else ctrl.enqueue(encoder.encode(line + tail));
  };
  return source.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, ctrl) {
        buffered += decoder.decode(chunk, { stream: true });
        let nl: number;
        while ((nl = buffered.indexOf("\n")) >= 0) {
          const line = buffered.slice(0, nl);
          buffered = buffered.slice(nl + 1);
          handle(line, ctrl, "\n");
        }
      },
      flush(ctrl) {
        buffered += decoder.decode();
        if (buffered) handle(buffered, ctrl, "");
        buffered = "";
      },
    })
  );
}

/* ---------- process + session ---------- */

/**
 * What kraftwerk answers when the agent calls: plain callbacks, wired to
 * the SDK's client app by connectAcp. `extNotification` gets every
 * notification the SDK has no handler for (the `_`-prefixed extensions),
 * with its full wire name.
 */
export interface AcpClient {
  sessionUpdate(params: SessionNotification): void | Promise<void>;
  requestPermission(params: RequestPermissionRequest): Promise<RequestPermissionResponse>;
  createElicitation?(params: CreateElicitationRequest): Promise<CreateElicitationResponse>;
  extNotification?(method: string, params: Record<string, unknown>): void | Promise<void>;
}

/** The calls kraftwerk makes to the agent, by name, over one connection. */
function agentCalls(ctx: ClientContext) {
  const a = methods.agent;
  return {
    initialize: (p: InitializeRequest) => ctx.request(a.initialize, p),
    newSession: (p: NewSessionRequest) => ctx.request(a.session.new, p),
    resumeSession: (p: ResumeSessionRequest) => ctx.request(a.session.resume, p),
    listSessions: (p: ListSessionsRequest) => ctx.request(a.session.list, p),
    deleteSession: (p: DeleteSessionRequest) => ctx.request(a.session.delete, p),
    forkSession: (p: ForkSessionRequest) => ctx.request(a.session.fork, p),
    prompt: (p: PromptRequest) => ctx.request(a.session.prompt, p),
    setSessionMode: (p: SetSessionModeRequest) => ctx.request(a.session.setMode, p),
    setSessionConfigOption: (p: SetSessionConfigOptionRequest) => ctx.request(a.session.setConfigOption, p),
    closeSession: (p: CloseSessionRequest) => ctx.request(a.session.close, p),
    cancel: (p: CancelNotification) => ctx.notify(a.session.cancel, p),
    /** An extension request (`_`-prefixed wire name). */
    extMethod: (method: string, params: Record<string, unknown>) => ctx.request<Record<string, unknown>>(method, params),
  };
}
export type AcpConnection = ReturnType<typeof agentCalls>;

export interface AcpProcess {
  child: ChildProcessWithoutNullStreams;
  conn: AcpConnection;
}

/**
 * Spawn the adapter for `agent` in `cwd`, wire the ACP connection to
 * `client`, and run the initialize handshake. Process failures reach the
 * caller through the callbacks (a failed spawn is otherwise an unhandled
 * 'error' event that takes the host process down).
 *
 * `onExtension` opts into the native subagent / async task streams (see
 * AcpExtensionUpdate); without it the adapter keeps its generic tool-call
 * representation of that work.
 */
export async function connectAcp(
  agent: AcpAgent,
  opts: {
    cwd: string;
    env: NodeJS.ProcessEnv;
    client: AcpClient;
    clientName: string;
    onExtension?: (n: AcpExtensionNotification) => void;
    /** The client answers form elicitations (`createElicitation` on the Client): agents may ask questions. */
    elicitation?: boolean;
    onError(err: Error): void;
    onClose(code: number | null, stderr: string): void;
  }
): Promise<AcpProcess> {
  // KRAFTWERK_ACP_ADAPTER: a script standing in for the adapter (the tests' scripted fake agent).
  const fake = process.env.KRAFTWERK_ACP_ADAPTER;
  const native = NATIVE[agent];
  const [command, args] = fake
    ? [stableNodePath(), [fake]]
    : native ?? [stableNodePath(), [adapterEntry(agent as "claude" | "codex")]];
  const child = spawn(command, args, {
    cwd: opts.cwd,
    stdio: ["pipe", "pipe", "pipe"],
    env: opts.env,
  });
  let stderr = "";
  child.stderr.on("data", (c: Buffer) => {
    stderr += c.toString("utf8");
    if (stderr.length > 20_000) stderr = stderr.slice(-20_000);
  });
  child.on("error", opts.onError);
  child.on("close", (code) => opts.onClose(code, stderr.trim()));

  let output = Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>;
  if (opts.onExtension) output = divertExtensionUpdates(output, opts.onExtension);
  const stream = ndJsonStream(Writable.toWeb(child.stdin) as WritableStream<Uint8Array>, output);
  const c = opts.client;
  let app = clientApp({ name: opts.clientName })
    .onNotification(methods.client.session.update, ({ params }) => c.sessionUpdate(params))
    .onRequest(methods.client.session.requestPermission, ({ params }) => c.requestPermission(params))
    .onNotification("*", ({ method, params }) => c.extNotification?.(method, (params ?? {}) as Record<string, unknown>));
  if (c.createElicitation) {
    const elicit = c.createElicitation.bind(c);
    app = app.onRequest(methods.client.elicitation.create, ({ params }) => elicit(params));
  }
  const conn = agentCalls(app.connect(stream).agent);
  await conn.initialize({
    protocolVersion: PROTOCOL_VERSION,
    clientCapabilities: {
      fs: { readTextFile: false, writeTextFile: false },
      ...(opts.elicitation ? { elicitation: { form: {} } } : {}),
      ...(opts.onExtension ? { _meta: extensionClientMeta() } : {}),
    },
    clientInfo: { name: opts.clientName, version: "1.0.0" },
  });
  return { child, conn };
}

/**
 * Run `fn` against a short-lived adapter that opens no session: for
 * listing or deleting the agent's own sessions. The adapter is gone when
 * `fn` settles.
 */
export async function withAdapter<T>(
  agent: AcpAgent,
  cwd: string,
  fn: (conn: AcpConnection) => Promise<T>
): Promise<T> {
  const { child, conn } = await connectAcp(agent, {
    cwd,
    env: adapterEnv(agent, {}),
    clientName: "kraftwerk",
    client: {
      sessionUpdate() {},
      async requestPermission() {
        return { outcome: { outcome: "cancelled" } };
      },
    },
    onError() {},
    onClose() {},
  });
  try {
    return await fn(conn);
  } finally {
    child.kill("SIGTERM");
  }
}

/**
 * Set the model and thinking depth an adapter takes as session settings
 * (see tuningConfig), the model first: what the thinking depth offers
 * depends on it (agy drops thought_level for a model without levels). A
 * refused setting is reported through `warn` and the agent's default
 * stays. Returns the session's settings as they are afterwards.
 */
export async function applyTuningConfig(
  agent: AcpAgent,
  conn: Pick<AcpConnection, "setSessionConfigOption">,
  sessionId: string,
  tuning: { model?: string; effort?: string },
  options: SessionConfigOption[] | null | undefined,
  warn: (message: string) => void
): Promise<SessionConfigOption[] | null | undefined> {
  let current = options;
  for (const configId of ["model", "thought_level"]) {
    const c = tuningConfig(agent, tuning, current).find((x) => x.configId === configId);
    if (!c) continue;
    try {
      const res = await conn.setSessionConfigOption({ sessionId, ...c });
      if (res.configOptions) current = res.configOptions;
    } catch (err) {
      warn(`could not set ${c.configId} to ${c.value} (${(err as Error).message})`);
    }
  }
  return current;
}

/** The subset of the connection a session open needs (a test can stand in for it). */
export type SessionOpener = Pick<AcpConnection, "newSession" | "resumeSession">;

export interface OpenedSession {
  sessionId: string;
  modes?: SessionModeState | null;
  /** Session settings the agent lets the client change (model, thinking depth, ...). */
  configOptions?: SessionConfigOption[] | null;
  /** The session continues an earlier one (same id, the agent's own history). */
  resumed: boolean;
  /** A resume was asked for but refused; a fresh session was opened instead. */
  resumeError?: string;
}

/**
 * Open a session: continue `resume` when given (session/resume — the
 * agent's own transcript carries the history, no replay), else a new one.
 * A refused resume (unknown id, adapter without the method, transcript
 * gone) falls back to a new session and says so, instead of failing the
 * chat: the conversation on disk is still there for the human, the agent
 * just starts without it in context.
 */
export async function openSession(
  conn: SessionOpener,
  req: { cwd: string; mcpServers: McpServer[]; _meta?: Record<string, unknown> },
  resume?: string
): Promise<OpenedSession> {
  let resumeError: string | undefined;
  if (resume) {
    try {
      const res = await conn.resumeSession({ sessionId: resume, ...req });
      return { sessionId: resume, modes: res.modes, configOptions: res.configOptions, resumed: true };
    } catch (err) {
      resumeError = (err as Error).message;
    }
  }
  const res = await conn.newSession(req);
  return { sessionId: res.sessionId, modes: res.modes, configOptions: res.configOptions, resumed: false, ...(resumeError ? { resumeError } : {}) };
}
