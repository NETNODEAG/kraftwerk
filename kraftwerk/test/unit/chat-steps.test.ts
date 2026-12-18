import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { currentStep, stepText, summarizeSteps, turnStartedAt } from "../../src/core/chat/activity.js";
import { toolNote, translateUpdate } from "../../src/core/chat/acp.js";
import type { ChatEvent } from "../../src/core/chat/types.js";

/**
 * What the thread's plain view says an agent does (core/chat/activity.ts): a step in plain words,
 * a stretch of work in one line, the step under way. The agent's own description of a call wins.
 */
describe("chat steps in plain words", () => {
  it("keeps the agent's description of a call as its note: first line, clipped", () => {
    assert.equal(toolNote({ command: "npm test", description: "Run the tests" }), "Run the tests");
    assert.equal(toolNote({ description: "  First line\nsecond" }), "First line");
    assert.equal(toolNote({ description: "x".repeat(300) })?.length, 160);
    for (const none of [undefined, null, "text", {}, { description: "" }, { description: 3 }]) assert.equal(toolNote(none), undefined);
    const ev = translateUpdate("root", {
      sessionId: "root",
      update: { sessionUpdate: "tool_call", toolCallId: "c1", title: "npm test", kind: "execute", status: "in_progress", rawInput: { command: "npm test", description: "Run the tests" } },
    } as never);
    assert.deepEqual(ev, { type: "tool_call", callId: "c1", title: "npm test", kind: "execute", status: "in_progress", note: "Run the tests" });
    const up = translateUpdate("root", { sessionId: "root", update: { sessionUpdate: "tool_call_update", toolCallId: "c1", rawInput: { description: "Run the unit tests" } } } as never);
    assert.equal((up as { note?: string }).note, "Run the unit tests");
  });

  it("tells a step by the agent's note, else by what kind of call it is", () => {
    assert.equal(stepText({ title: "cd /x && npm test", kind: "execute", note: "Run the tests" }), "Run the tests");
    assert.equal(stepText({ title: "Read File", kind: "read", paths: ["/ws/knowledge/notes.md"] }), "read notes.md");
    assert.equal(stepText({ title: "Read knowledge/notes.md", kind: "read" }, true), "reading notes.md");
    assert.equal(stepText({ title: "Preparing file…", kind: "edit" }, true), "editing a file");
    assert.equal(stepText({ title: "Write src/a.ts", kind: "edit" }), "edited a.ts");
    assert.equal(stepText({ title: "Terminal", kind: "execute" }, true), "running a command");
    assert.equal(stepText({ title: "cd /Users/x/repo && git status -sb\nsecond line", kind: "execute" }), "ran git status -sb");
    assert.equal(stepText({ title: "Fetch https://example.com/docs/page", kind: "fetch" }), "opened example.com");
    assert.equal(stepText({ title: "grep TODO", kind: "search" }, true), "searching: grep TODO");
    assert.equal(stepText({ title: "ToolSearch", kind: "other" }), "ToolSearch");
    assert.equal(stepText({ title: "Compact conversation", kind: "think", compaction: {} }, true), "tidying up the conversation so far");
  });

  it("says a stretch of work in one line, kinds in a fixed order", () => {
    assert.equal(summarizeSteps(["read", "command", "command", "edit", "command", "command", "read"]), "ran 4 commands, read 2 files, changed 1 file");
    assert.equal(summarizeSteps(["fetch", "search", "helper", "other", "background"]), "1 search, opened 1 page, 1 helper, 1 background task, 1 other step");
    assert.equal(summarizeSteps([]), "");
  });

  it("names the step under way in the turn that runs, and when that turn began", () => {
    const events: (ChatEvent & { ts: string })[] = [
      { type: "user_message", text: "before", ts: "2026-01-01T00:00:00.000Z" },
      { type: "tool_call", callId: "old", title: "sleep 100", kind: "execute", status: "in_progress", ts: "2026-01-01T00:00:01.000Z" },
      { type: "turn_end", stopReason: "end_turn", ts: "2026-01-01T00:00:02.000Z" } as never,
      { type: "user_message", text: "now", ts: "2026-01-01T00:05:00.000Z" },
      { type: "tool_call", callId: "a", title: "Read a.md", kind: "read", status: "completed", ts: "2026-01-01T00:05:01.000Z" },
    ];
    assert.equal(turnStartedAt(events), "2026-01-01T00:05:00.000Z");
    assert.equal(currentStep(events), undefined, "nothing runs: a call of an earlier turn is not this turn's");
    events.push({ type: "tool_call", callId: "b", title: "Terminal", kind: "execute", status: "pending", ts: "2026-01-01T00:05:02.000Z" });
    assert.equal(currentStep(events), "running a command");
    events.push({ type: "tool_update", callId: "b", title: "npm test", note: "Run the tests", ts: "2026-01-01T00:05:03.000Z" });
    assert.equal(currentStep(events), "Run the tests");
    events.push({ type: "tool_call", callId: "sub", title: "Read b.md", kind: "read", status: "in_progress", subagent: "child", ts: "2026-01-01T00:05:03.500Z" });
    assert.equal(currentStep(events), "Run the tests", "a helper's own calls are its business");
    events.push({ type: "tool_update", callId: "b", status: "completed", ts: "2026-01-01T00:05:04.000Z" });
    assert.equal(currentStep(events), undefined);
    events.push({ type: "subagent", sessionId: "child", name: "Explore", task: "look around", ts: "2026-01-01T00:05:05.000Z" });
    assert.equal(currentStep(events), "a helper is at it: Explore");
  });
});
