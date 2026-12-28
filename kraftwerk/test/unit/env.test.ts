import { afterEach, it } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { leaveSession, machineEnv, workspaceEnv } from "../../src/core/env.js";

/**
 * What a program kraftwerk starts may see of kraftwerk's own variables. Twice (8220ab1, 15e42c4) one that concerned
 * only the daemon reached an agent's shell, and the agent stopped the real daemon with it.
 */
const INTERNAL = ["KRAFTWERK_SUPERVISOR_PID", "KRAFTWERK_UI_SUPERVISED"];

const before = { ...process.env };
afterEach(() => {
  for (const k of Object.keys(process.env)) if (!(k in before)) delete process.env[k];
});

async function known(): Promise<string[]> {
  const src = fileURLToPath(new URL("../../src/", import.meta.url));
  const names = new Set<string>();
  for (const f of await readdir(src, { recursive: true })) if (f.endsWith(".ts")) for (const m of (await readFile(src + f, "utf8")).matchAll(/process\.env\.(KRAFTWERK_[A-Z_]+)|"(KRAFTWERK_[A-Z_]+)"/g)) names.add(m[1] ?? m[2]);
  return [...names];
}

it("what only concerns the daemon stays with it", async () => {
  const names = await known();
  for (const n of INTERNAL) assert.ok(names.includes(n), `${n} is not in the source any more: take it off this list`);
  for (const n of names) process.env[n] = "1";
  for (const env of [machineEnv(), workspaceEnv()]) for (const n of INTERNAL) assert.equal(env[n], undefined, n);
});

it("a variable that names a process or says how this one is run is on the internal list", async () => {
  const suspicious = (await known()).filter((n) => /_(PID|SUPERVISED|SUPERVISOR|FD|SOCKET)(_|$)/.test(n));
  assert.deepEqual(suspicious.sort(), [...INTERNAL].sort(), "machineEnv() (core/env.ts) has to drop it");
});

it("a daemon started from an agent's shell belongs to no session", () => {
  const env: NodeJS.ProcessEnv = { KRAFTWERK_AGENT: "kai", KRAFTWERK_ACTOR: "kai/claude", KRAFTWERK_CHAT: "chat-1", KRAFTWERK_TEMP: "/tmp/x", PATH: "/bin" };
  leaveSession(env);
  assert.deepEqual(env, { PATH: "/bin" });
});
