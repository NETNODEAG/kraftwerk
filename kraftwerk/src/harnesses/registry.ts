import type { AgentProtocol, Harness, HarnessId } from "../harness.js";
import { claudeHarness } from "./claude.js";
import { codexHarness } from "./codex.js";
import { piHarness } from "./pi.js";

/**
 * Maps an agent's `harness` (+ `protocol`) to the adapter that runs it.
 * Default is claude over the CLI — an agent without a harness runs on
 * `claude -p`; `protocol: acp` drives the same harness over the Agent
 * Client Protocol instead.
 */

/**
 * The ACP harness brings the protocol SDK with it, so it is loaded when a
 * phase first runs over it — not by every command that reads a workflow.
 */
let acp: Promise<typeof import("./acp.js")> | undefined;

function acpHarness(id: HarnessId): Harness {
  // Said here, when the harness is asked for, not when its first phase runs.
  if (id === "pi") throw new Error('runs-on "pi" has no agent-protocol adapter — use claude or codex, or protocol: cli');
  return { id, invoke: async (inv) => (await (acp ??= import("./acp.js"))).acpHarness(id).invoke(inv) };
}

/**
 * Stop the ACP adapter processes of one run (its run directory), or of
 * every run in this process: nothing to stop while no phase ran over ACP.
 */
export async function disposeAcpSessions(cwd?: string): Promise<void> {
  if (acp) (await acp).disposeAcpSessions(cwd);
}

const HARNESSES: Partial<Record<HarnessId, Harness>> = {
  claude: claudeHarness,
  codex: codexHarness,
  pi: piHarness,
};

export function harnessFor(id: HarnessId = "claude", protocol: AgentProtocol = "cli"): Harness {
  // Antigravity's CLI is its ACP server: there is no other way to drive it.
  if (protocol === "acp" || id === "antigravity") return acpHarness(id);
  const harness = HARNESSES[id];
  if (!harness) {
    throw new Error(
      `harness "${id}" is not registered (available: ${Object.keys(HARNESSES).join(", ")})`
    );
  }
  return harness;
}
