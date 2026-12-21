import { setCloudKeys, type CloudKey } from "../core/cloud-keys.js";
import { CloudError, cloudPost } from "../core/cloud.js";
import { log } from "../core/log.js";
import { cloudStatus, inServedWorkspace, machineLink, servedWorkspaceIds } from "./cloud.js";
import { sandboxOrigin } from "./sandbox.js";

/**
 * Fetches a sandbox's API keys from kraftwerk cloud (POST /api/machines/secrets
 * {id, secret, workspace} → {secrets: [{name, value}], unreadable}) into this
 * process's memory (core/cloud-keys.ts). Only a sandbox asks: the cloud gives a
 * workspace's keys to no other machine. When: the machine connected, every
 * heartbeat, and a poke (cloud-events.ts) — a key changed.
 *
 * The cloud says no (403: not this workspace's sandbox, or its organisation is
 * suspended; 404: it keeps no keys): there are none. No answer: what is held
 * stays, and what waits for the first answer goes on waiting.
 */

let running: Promise<void> | null = null;
let again = false;
let retry: ReturnType<typeof setTimeout> | null = null;
const RETRY_MS = 3_000;

export function fetchCloudKeys(): Promise<void> {
  if (!sandboxOrigin()) return Promise.resolve();
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        again = false;
        await round();
      } while (again);
    } finally {
      running = null;
    }
  })();
  return running;
}

async function round(): Promise<void> {
  const link = machineLink();
  if (!link || cloudStatus().state !== "connected") return;
  for (const workspace of await servedWorkspaceIds()) {
    try {
      const r = await cloudPost<{ secrets?: CloudKey[]; unreadable?: string[] }>(link.url, "/api/machines/secrets", { id: link.creds.id, secret: link.creds.secret, workspace }, { version: link.version });
      if (r.unreadable?.length) log("warn", "cloud", `keys the cloud can no longer read — enter them again there: ${r.unreadable.join(", ")}`);
      await inServedWorkspace(workspace, async () => setCloudKeys(true, r.secrets ?? []));
    } catch (err) {
      if (err instanceof CloudError && (err.status === 403 || err.status === 404)) {
        await inServedWorkspace(workspace, async () => setCloudKeys(false));
        continue;
      }
      log("warn", "cloud", `could not fetch the workspace's keys: ${(err as Error).message}`);
      if (retry) clearTimeout(retry);
      retry = setTimeout(() => void fetchCloudKeys().catch(() => {}), RETRY_MS);
      retry.unref?.();
    }
  }
}
