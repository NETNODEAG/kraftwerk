import { cloudKeysReady } from "../cloud-keys.js";
import { randomUUID } from "node:crypto";
import { workspaceRoot } from "../context.js";
import { getAgent } from "../agents.js";
import { getProject } from "../projects.js";
import { startPiBackend } from "./pi.js";
import { UNATTENDED_PERMISSION_TIMEOUT_MS, declineOption, unattendedTimeoutLabel } from "./permissions.js";
import { chatHref, dismissKey, pushNotification } from "../notifications.js";
import type { BackendTuning, ChatBackend } from "./backend.js";
import type { ChatEvent, ChatMeta, ElicitationAnswer, ElicitationField, PermissionAbout } from "./types.js";
import { writeMeta } from "./store.js";
import { availableSkills } from "./context.js";
import { effectiveCwd } from "./sessions.js";
import { sessionTemp } from "../temp.js";
import { MAIN, type ChatState, agentTitled, emit, isUnattended, ownerLabel } from "./state.js";
import { logged } from "../log.js";

/**
 * Starting a chat's agent process: its harness, tuning (model, effort),
 * working folder and context, and wiring its events into the chat.
 */

/* ---------- backend lifecycle ---------- */

/** Agent sessions carry the agent's model/effort; resolved live so edits apply to new backends. */
async function backendTuning(meta: ChatMeta): Promise<BackendTuning> {
  const { scope } = meta;
  const agent = meta.agent;
  const tuning: BackendTuning = {};
  if (scope.kind === "agent") {
    tuning.agent = scope.slug;
    const def = await getAgent(scope.slug).catch(() => null);
    if (def?.model) tuning.model = def.model;
    if (def?.effort) tuning.effort = def.effort;
    // Claude discovers skills natively; an agentined allowlist narrows that.
    if (agent === "claude" && def?.skills) tuning.skills = def.skills;
  }
  // Project chats carry the project's model/effort the same way.
  if (scope.kind === "project") {
    const def = await getProject(scope.slug).catch(() => null);
    if (def?.model) tuning.model = def.model;
    if (def?.effort) tuning.effort = def.effort;
  }
  // Run chats live in the run folder — grant claude the project root so
  // project-level skills and files stay reachable.
  // A vibeable session works inside the app folder for the same reason.
  if ((scope.kind === "run" || meta.vibeable) && agent === "claude") tuning.addDirs = [workspaceRoot()];
  // Routine runs: never a harness mode that skips asking (see unattendedMode in permissions.ts).
  if (isUnattended(scope)) tuning.unattended = true;
  // A chat that had a session before (restart, idle reaper) continues it.
  const previous = meta.sessions?.[MAIN];
  if (previous && agent !== "pi") tuning.resume = previous;
  // pi loads skills only when told: hand it every visible skill folder.
  if (agent === "pi") {
    const skills = await availableSkills(scope);
    if (skills.length > 0) tuning.skillDirs = skills.map((s) => s.dir);
  }
  // The agent gets the chat's scratch folder as its temp dir (core/temp.ts), so nothing temporary lands in files/ or /tmp.
  tuning.temp = (await sessionTemp(meta.id)).abs;
  tuning.chat = meta.id;
  return tuning;
}

/**
 * The chat's agent process, started when there is none. One start at a
 * time: a message that arrives while the agent warms up (sessions.ts
 * warmChat) waits for that start instead of spawning a second agent.
 */
export function ensureBackend(state: ChatState): Promise<ChatBackend> {
  const { seat } = state;
  // A start is over once the settings picked meanwhile are applied too, so it is asked first.
  if (seat.starting) return seat.starting;
  if (seat.backend) return Promise.resolve(seat.backend);
  const starting = startBackend(state).finally(() => {
    if (seat.starting === starting) seat.starting = undefined;
  });
  return (seat.starting = starting);
}

async function startBackend(state: ChatState): Promise<ChatBackend> {
  const { seat } = state;
  // The backend was dropped while this one started (another harness, a reset, the chat deleted): what it says is not the chat's any more.
  const drops = seat.drops;
  const stale = (): boolean => seat.drops !== drops;
  const hooks = {
    emit: (ev: ChatEvent) => void (stale() || emit(state, ev)),
    titled: (title: string) => void (stale() || agentTitled(state, title)),
    askPermission: (
      title: string,
      options: Array<{ optionId: string; name: string; kind?: string }>,
      about: PermissionAbout = {}
    ): Promise<string | null> => {
      // The harness already judged this call worth asking about, so the
      // question always goes to a human — routine sessions included. The
      // request stays pending in the thread (and the chat/routine show as
      // waiting) until someone answers. Unattended sessions get a deadline:
      // an unanswered request is declined, never approved, so the routine
      // can wrap up with a summary instead of hanging.
      return new Promise((resolve) => {
        const requestId = randomUUID();
        const notifyKey = `approval:${state.meta.id}:${requestId}`;
        let deadline: NodeJS.Timeout | undefined;
        state.pendingInfo.set(requestId, { kind: "approval", title, since: new Date().toISOString(), options });
        state.pendingPermissions.set(requestId, (optionId) => {
          if (deadline) clearTimeout(deadline);
          state.pendingPermissions.delete(requestId);
          state.pendingInfo.delete(requestId);
          emit(state, { type: "permission_resolved", requestId, optionId });
          void dismissKey(notifyKey).catch(logged("chat"));
          resolve(optionId);
        });
        emit(state, { type: "permission_request", requestId, title, options, ...about });
        // The bell: a question is waiting. Answered -> the item goes away again.
        // The owner lookup is async: answered meanwhile, there is nothing to notify about (and a late item is taken back).
        void ownerLabel(state.meta).then(async (who) => {
          if (!state.pendingInfo.has(requestId)) return;
          await pushNotification({
            kind: "approval",
            key: notifyKey,
            title: `${who} needs approval`,
            body: title,
            href: `${chatHref(state.meta)}?focus=${encodeURIComponent(requestId)}`,
          });
          if (!state.pendingInfo.has(requestId)) await dismissKey(notifyKey);
        }).catch(() => {});
        if (isUnattended(state.meta.scope)) {
          deadline = setTimeout(() => {
            const pending = state.pendingPermissions.get(requestId);
            if (!pending) return;
            emit(state, {
              type: "error",
              message: `nobody answered this permission request within ${unattendedTimeoutLabel()} — declined (unattended routine session)`,
            });
            pending(declineOption(options));
          }, UNATTENDED_PERMISSION_TIMEOUT_MS);
          deadline.unref?.();
        }
      });
    },
    askElicitation: (message: string, fields: ElicitationField[]): Promise<ElicitationAnswer> => {
      // The agent wants to know something before it goes on. Same contract
      // as permissions: the question waits in the thread for a human; an
      // unattended session gets a deadline after which the question is
      // declined (the agent is told the user skipped it), never answered.
      return new Promise((resolve) => {
        const requestId = randomUUID();
        const notifyKey = `question:${state.meta.id}:${requestId}`;
        let deadline: NodeJS.Timeout | undefined;
        state.pendingInfo.set(requestId, { kind: "question", title: message, since: new Date().toISOString() });
        state.pendingElicitations.set(requestId, (answer) => {
          if (deadline) clearTimeout(deadline);
          state.pendingElicitations.delete(requestId);
          state.pendingInfo.delete(requestId);
          emit(state, { type: "elicitation_resolved", requestId, ...answer });
          void dismissKey(notifyKey).catch(logged("chat"));
          resolve(answer);
        });
        emit(state, { type: "elicitation_request", requestId, message, fields });
        // The owner lookup is async: answered meanwhile, there is nothing to notify about (and a late item is taken back).
        void ownerLabel(state.meta).then(async (who) => {
          if (!state.pendingInfo.has(requestId)) return;
          await pushNotification({
            kind: "approval",
            key: notifyKey,
            title: `${who} has a question`,
            body: message,
            href: `${chatHref(state.meta)}?focus=${encodeURIComponent(requestId)}`,
          });
          if (!state.pendingInfo.has(requestId)) await dismissKey(notifyKey);
        }).catch(() => {});
        if (isUnattended(state.meta.scope)) {
          deadline = setTimeout(() => {
            const pending = state.pendingElicitations.get(requestId);
            if (!pending) return;
            emit(state, {
              type: "error",
              message: `nobody answered the agent's question within ${unattendedTimeoutLabel()} — skipped (unattended routine session)`,
            });
            pending({ action: "decline" });
          }, UNATTENDED_PERMISSION_TIMEOUT_MS);
          deadline.unref?.();
        }
      });
    },
  };
  const agent = state.meta.agent;
  const cwd = await effectiveCwd(state.meta);
  const tuning = await backendTuning(state.meta);
  // A sandbox that just woke has its API keys a moment later.
  await cloudKeysReady();
  const backend =
    agent === "pi"
      ? startPiBackend(cwd, hooks, tuning)
      : // The ACP side (and the protocol SDK with it) loads with the first agent that is started.
        await (await import("./acp.js")).startAcpBackend(agent, cwd, hooks, tuning);
  if (stale()) {
    backend.dispose();
    throw new Error("the agent was restarted while it started");
  }
  seat.backend = backend;
  seat.startedAt = Date.now();
  if (backend.sessionId) {
    state.meta.sessions = { ...state.meta.sessions, [MAIN]: backend.sessionId };
    void writeMeta(state.meta).catch(() => {});
  }
  // A resumed session still has the conversation (and the scope context)
  // in its window. A fresh process is a fresh context window: re-send the
  // scope context with the next prompt.
  seat.needsContext = !backend.resumed;
  await applyPendingConfig(state);
  return backend;
}

/**
 * Settings picked while the agent was down (meta.pendingConfig), applied to
 * the fresh backend before anything is prompted. One the agent refuses is
 * said in the thread and dropped; the chat goes on with the agent's default.
 */
async function applyPendingConfig(state: ChatState): Promise<void> {
  const { seat } = state;
  const pending = state.meta.pendingConfig;
  if (!pending) return;
  delete state.meta.pendingConfig;
  void writeMeta(state.meta).catch(() => {});
  if (!seat.backend?.setConfig) return;
  for (const [configId, value] of Object.entries(pending)) {
    try {
      await seat.backend.setConfig(configId, value);
    } catch (err) {
      emit(state, { type: "error", message: `could not apply ${configId} = ${String(value)}: ${(err as Error).message}` });
    }
  }
}
