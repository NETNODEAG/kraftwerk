import { describe, it } from "node:test";
import assert from "node:assert/strict";

/** The machine page's activity rows (web/src/machine-activity.ts): each row is one chat, with a key of its own. */
type Item = { key: string; path: string; n: number };
// Loaded by a path tsc does not follow: the module's types come from the web UI's API client (React), not this package's.
const where = "../../web/src/machine-activity.js";
const { digest } = (await import(where)) as { digest: (A: Activity, known: Set<string>, mem: object, away: boolean) => { items: Item[] } };
type Activity = { waiting: unknown[]; chats: unknown[]; runs: unknown[]; projects: unknown[]; workspaces: Record<string, object> };
const chat = (id: string, state: string, updatedAt: string) => ({ ws: "alpha", id, title: "Daily digest", owner: "Finn", path: `/agents/chats/${id}`, state, updatedAt });
const activity = (chats: ReturnType<typeof chat>[]) => ({ waiting: [], chats, runs: [], projects: [], workspaces: { alpha: {} } });
const mem = { base: "2026-01-01T00:00:00Z", seen: {}, hidden: {} };

describe("machine page activity", () => {
  it("two chats at work under one owner and title are two rows with keys of their own", () => {
    const { items } = digest(activity([chat("c1", "working", "2026-12-13T10:02:00Z"), chat("c2", "working", "2026-12-13T10:01:00Z")]), new Set(["alpha"]), mem, false);
    assert.equal(items.length, 2);
    assert.notEqual(items[0].key, items[1].key);
  });

  it("idle runs of the same thing are still one row: the latest, the others counted", () => {
    const { items } = digest(activity([chat("c3", "idle", "2026-12-13T09:00:00Z"), chat("c4", "idle", "2026-12-12T09:00:00Z")]), new Set(["alpha"]), mem, false);
    assert.deepEqual(items.map((x) => [x.path, x.n]), [["/agents/chats/c3", 2]]);
  });
});
