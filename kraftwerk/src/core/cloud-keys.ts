import type { HarnessId } from "../harness.js";
import { CREDENTIAL_VARS } from "./harness-credentials.js";
import { perWorkspace } from "./workspace.js";

/**
 * The workspace's API keys as kraftwerk cloud keeps them (its secrets.ts), in
 * a sandbox: fetched by the daemon (server/cloud-keys.ts), held here in this
 * process's memory and nowhere else — no file, so none on the sandbox's volume
 * — and handed to what the workspace spawns as environment variables
 * (core/env.ts), over its `.env` and over a key stored on the machine.
 *
 * What starts an agent or a run waits for the first answer (cloudKeysReady):
 * a sandbox woken for a task would otherwise start it without its keys.
 */

export interface CloudKey {
  name: string;
  value: string;
}

/** Names of the cloud's keys in a spawned environment, for a kraftwerk started in there: they win over the stored file (harness-credentials.ts) there too. */
export const CLOUD_KEYS_MARKER = "KRAFTWERK_CLOUD_KEYS";

/** Names that steer how processes run instead of carrying a key: refused by the cloud, and never taken from it. */
const RESERVED = /^(KRAFTWERK_.*|PATH|HOME|SHELL|USER|LOGNAME|PWD|TMPDIR|ENV|BASH_ENV|IFS|CDPATH|PROMPT_COMMAND|(HTTPS?|ALL|NO)_PROXY|(LD|DYLD|BASH_FUNC)_.*|(GIT|NODE|NPM)_(?!(.*_)?TOKEN$).*|PYTHON[A-Z].*|PERL5.*|RUBY(OPT|LIB)|SSH_(ASKPASS|AUTH_SOCK)|SSL_CERT_.*)$/;
const NAME = /^[A-Z][A-Z0-9_]{1,63}$/;

const WAIT_MS = 30_000;

const slot = perWorkspace(() => ({ answered: false, on: false, keys: [] as CloudKey[], waiting: new Set<() => void>() }));

/** This process is a sandbox's daemon, whose keys come from the cloud: set before its workspaces open (cli/daemon.ts). */
let expected = false;
export function expectCloudKeys(on: boolean): void {
  expected = on;
}

/** The cloud's answer for the current workspace; `on` false: it keeps no keys for this machine. */
export function setCloudKeys(on: boolean, keys: CloudKey[] = []): void {
  const s = slot();
  s.answered = true;
  s.on = on;
  s.keys = keys.filter((k) => NAME.test(k.name) && !RESERVED.test(k.name));
  for (const go of s.waiting) go();
  s.waiting.clear();
}

/** Whether the workspace's keys are kept in the cloud: none is stored on this machine then. */
export const cloudKeysOn = (): boolean => slot().on;
export const cloudKeyNames = (): string[] => slot().keys.map((k) => k.name);

/** Before anything is spawned with the keys: at once outside a sandbox; in one, once the cloud has answered. Throws when it does not. */
export async function cloudKeysReady(waitMs = WAIT_MS): Promise<void> {
  if (!expected) return;
  const s = slot();
  if (s.answered) return;
  await new Promise<void>((resolve, reject) => {
    const go = (): void => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      s.waiting.delete(go);
      reject(new Error("this workspace's API keys have not arrived from kraftwerk cloud yet — try again in a moment"));
    }, waitMs);
    s.waiting.add(go);
  });
}

/** Put the workspace's keys into `env` (in place). A key a harness signs in with takes that harness's other variables out. */
export function applyCloudKeys(env: NodeJS.ProcessEnv): void {
  const { keys } = slot();
  if (!keys.length) return;
  const names = new Set(keys.map((k) => k.name));
  for (const harness of Object.keys(CREDENTIAL_VARS) as HarnessId[]) {
    const vars = CREDENTIAL_VARS[harness]!;
    if (vars.some((v) => names.has(v))) for (const v of vars) delete env[v];
  }
  for (const k of keys) env[k.name] = k.value;
  // Codex reads either name (harness-credentials.ts).
  if (names.has("OPENAI_API_KEY") && !names.has("CODEX_API_KEY")) env.CODEX_API_KEY = env.OPENAI_API_KEY;
  env[CLOUD_KEYS_MARKER] = [...names].join(",");
}
