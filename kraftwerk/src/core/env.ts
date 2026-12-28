import { readFileSync } from "node:fs";
import path from "node:path";
import { DOTENV_FILE, DOTENV_MARKER, parseDotenv } from "../dotenv.js";
import { applyCloudKeys } from "./cloud-keys.js";
import { applyCredentials } from "./harness-credentials.js";
import { currentWorkspace } from "./workspace.js";

/**
 * The environment a workspace's processes run with: this process's, plus
 * the workspace's own `.env` (dotenv.ts for the precedence — a value set in
 * the shell wins, unless an earlier kraftwerk process injected it from a
 * `.env`). Everything a workspace spawns — agents, workflow runs, app dev
 * servers, git — takes its environment from here, never from process.env
 * directly: one process may serve several workspaces, and one team's
 * `.env` must not reach another's agents.
 *
 * On top of that come the credentials the workspace's harnesses were given
 * in the settings (harness-credentials.ts): kept on this machine, outside
 * the workspace folder.
 *
 * With one workspace per process the CLI has already applied that
 * workspace's `.env` to process.env, so the result is the same as before.
 */

/** Read `<root>/.env` (parsed, not applied); {} without one. Read when a workspace is served — a changed file applies on restart, as before. */
export function readWorkspaceDotenv(root: string): Record<string, string> {
  try {
    return parseDotenv(readFileSync(path.join(root, DOTENV_FILE), "utf8"));
  } catch {
    return {};
  }
}

/**
 * This process's environment without what only concerns this process: that a supervisor watches it, and
 * which. An agent's shell that runs `kraftwerk daemon` (a test suite does) would otherwise take the
 * daemon's supervisor for its own, and its `daemon stop` would stop the real daemon (2026-12-18).
 * For what the machine itself runs (its own update); what a workspace starts gets workspaceEnv().
 */
export function machineEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.KRAFTWERK_UI_SUPERVISED;
  delete env.KRAFTWERK_SUPERVISOR_PID;
  return env;
}

/** What says which session a process belongs to (core/chat/backend.ts, core/temp.ts). */
const SESSION = ["KRAFTWERK_AGENT", "KRAFTWERK_ACTOR", "KRAFTWERK_CHAT", "KRAFTWERK_TEMP"];
/**
 * A daemon belongs to no session, also when an agent's shell started it: it serves everyone's chats, and what it
 * starts would otherwise act as that agent, in that chat.
 */
export function leaveSession(env: NodeJS.ProcessEnv = process.env): void {
  for (const name of SESSION) delete env[name];
}

/** The current workspace's environment (outside any workspace: the machine's). */
export function workspaceEnv(): NodeJS.ProcessEnv {
  let dotenv: Record<string, string>;
  let root: string;
  try {
    const ws = currentWorkspace();
    dotenv = ws.env;
    root = ws.root;
  } catch {
    return machineEnv();
  }
  const env: NodeJS.ProcessEnv = machineEnv();
  const injected = new Set((process.env[DOTENV_MARKER] ?? "").split(",").filter(Boolean));
  // What another workspace's .env put into this process is not this workspace's.
  for (const key of injected) if (!(key in dotenv)) delete env[key];
  for (const [key, value] of Object.entries(dotenv)) if (!process.env[key] || injected.has(key)) env[key] = value;
  // What a harness was given in the settings (harness-credentials.ts) is the most deliberate choice: it wins.
  applyCredentials(root, env);
  // In a sandbox the keys the team keeps in kraftwerk cloud, over all of these (cloud-keys.ts).
  applyCloudKeys(env);
  return env;
}
