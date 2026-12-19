import { describe, it } from "node:test";
import assert from "node:assert/strict";
// Loaded by a path tsc does not follow: the module imports the web UI's i18n (vite's import.meta.glob), which this package does not compile.
const where = "../../web/src/task-state.js";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { parseLog, readLog, span, stagesOf, standingOf, stepsOf, toggleStep } = (await import(where)) as Record<string, (...a: any[]) => any>;

/**
 * Where a task stands is read from its own text (web/src/task-state.ts): the
 * log's lines as what happened, the description's checklist as its steps,
 * the board's columns as the way it went, and whose move it is.
 */
const LOG = `# Chat — log

## 2026-12-06
* 12:05 Moved In progress → Review: Steps 2 to 4 built: see chat.md (developer/claude)
* 11:41 No key in .env, so step 1 cannot run yet. (developer/claude)
* 11:16 Picked up (Todo → In progress) (developer/claude)
* 11:16 Assigned developer: Start with step 1 (kraftwerk-chat/claude)
* 11:15 Moved Draft → Todo (human:lukas)

## 2026-12-05
* 9:06 Created in Draft, assigned to simone: Found on simap (kraftwerk-chat/claude)
`;

const COLUMNS = [
  { slug: "draft", label: "Draft" },
  { slug: "todo", label: "Todo" },
  { slug: "progress", label: "In progress" },
  { slug: "review", label: "Review", review: true },
  { slug: "done", label: "Done", done: true },
];

describe("a task's log as what happened", () => {
  it("keeps every line, newest first, with who wrote it", () => {
    const lines = parseLog(LOG);
    assert.equal(lines.length, 6);
    assert.deepEqual(lines[1], { day: "2026-12-06", time: "11:41", text: "No key in .env, so step 1 cannot run yet.", actor: "developer/claude" });
  });

  it("tells the server's own lines (made, moved, handed over) from what somebody wrote down", () => {
    const events = readLog(LOG);
    assert.deepEqual(events.map((e: { kind: string }) => e.kind), ["moved", "note", "moved", "assigned", "moved", "created"]);
    assert.deepEqual([events[0].from, events[0].to, events[0].note], ["In progress", "Review", "Steps 2 to 4 built: see chat.md"]);
    assert.deepEqual([events[2].from, events[2].to, events[2].note], ["Todo", "In progress", ""]);
    assert.deepEqual([events[3].who, events[3].note], ["developer", "Start with step 1"]);
    assert.deepEqual([events[4].from, events[4].to, events[4].note], ["Draft", "Todo", ""]);
    assert.deepEqual([events[5].to, events[5].who, events[5].note], ["Draft", "simone", "Found on simap"]);
    assert.equal(events[1].note, "No key in .env, so step 1 cannot run yet.");
    // A one-digit hour is still a time.
    assert.equal(new Date(events[5].at).getHours(), 9);
    assert.equal(readLog("## 2026-12-06\n* 10:00 Unassigned (was developer): on hold (human)")[0].kind, "assigned");
    assert.equal(readLog("## 2026-12-06\n* 10:00 Unassigned (was developer): on hold (human)")[0].who, undefined);
  });
});

describe("the way through the board", () => {
  it("names the column it is in, those behind it, and when it came into each", () => {
    const stages = stagesOf(COLUMNS, "review", readLog(LOG));
    assert.deepEqual(stages.map((s: { state: string }) => s.state), ["passed", "passed", "passed", "current", "ahead"]);
    assert.deepEqual(stages.map((s: { since?: string }) => (s.since ? new Date(s.since).getDate() : null)), [5, 6, 6, 6, null]);
    assert.equal(new Date(stages[3].since!).getMinutes(), 5);
  });

  it("has no current step for a status that is no column of the board", () => {
    assert.deepEqual(stagesOf(COLUMNS, "parked", []).map((s: { state: string }) => s.state), ["ahead", "ahead", "ahead", "ahead", "ahead"]);
  });

  it("says how long in words", () => {
    const h = 3600e3;
    assert.deepEqual([span(10 * 60e3), span(h), span(5 * h), span(30 * h), span(13 * 24 * h), span(20 * 24 * h), span(90 * 24 * h)], ["less than an hour", "1 hour", "5 hours", "1 day", "13 days", "2 weeks", "3 months"]);
  });
});

describe("the checklist in the description", () => {
  const notes = ["## Steps", "", "- [ ] 1. **Dashboard** in German", "- [x] 2. Privacy", "", "```md", "- [ ] not a step: an example", "```", "", "1. [ ] Read by Lukas", "  * [X] nested"].join("\n");

  it("finds the steps in order, not those inside a code block", () => {
    assert.deepEqual(stepsOf(notes), [
      { done: false, text: "1. **Dashboard** in German" },
      { done: true, text: "2. Privacy" },
      { done: false, text: "Read by Lukas" },
      { done: true, text: "nested" },
    ]);
    assert.deepEqual(stepsOf("No list here.\n- a plain item"), []);
  });

  it("ticks and unticks one step and leaves every other character alone", () => {
    assert.equal(toggleStep(notes, 0), notes.replace("- [ ] 1. **Dashboard**", "- [x] 1. **Dashboard**"));
    assert.equal(toggleStep(notes, 1), notes.replace("- [x] 2. Privacy", "- [ ] 2. Privacy"));
    assert.equal(toggleStep(notes, 2), notes.replace("1. [ ] Read", "1. [x] Read"));
    assert.equal(toggleStep(notes, 3), notes.replace("* [X] nested", "* [ ] nested"));
    assert.equal(toggleStep(notes, 4), notes);
    assert.match(toggleStep(notes, 2), /^- \[ \] not a step: an example$/m);
  });
});

describe("whose move it is", () => {
  const now = Date.parse("2026-12-10T12:00:00");
  const col = (slug: string) => COLUMNS.find((c) => c.slug === slug)!;
  const agent = { name: "Developer", agent: true };

  it("an agent at work comes first, then your review, then finished", () => {
    assert.deepEqual(standingOf({ column: col("review"), assignee: agent, working: "Developer", now }), { tone: "live", text: "Developer is working on it right now.", act: "watch" });
    assert.equal(standingOf({ column: col("review"), assignee: agent, now }).act, "review");
    assert.equal(standingOf({ column: col("review"), assignee: agent, now }).tone, "ask");
    assert.deepEqual(standingOf({ column: col("done"), assignee: agent, stale: true, now }), { tone: "ok", text: "Finished. Nothing left to do.", act: "none" });
  });

  it("a task nobody has, or that is yours, is to be started; another person's is theirs", () => {
    assert.equal(standingOf({ column: col("todo"), now }).act, "start");
    assert.match(standingOf({ column: col("todo"), now }).text, /^Nobody has it yet/);
    assert.deepEqual(standingOf({ column: col("todo"), assignee: { name: "You", me: true }, now }), { tone: "neutral", text: "It is yours.", act: "start" });
    assert.deepEqual(standingOf({ column: col("progress"), assignee: { name: "anna" }, now }), { tone: "neutral", text: "anna has it.", act: "none" });
  });

  it("an agent's task that went quiet says for how long, and a stale one asks", () => {
    const lastAt = now - 3 * 24 * 3600e3;
    assert.deepEqual(standingOf({ column: col("progress"), assignee: agent, lastAt, now }), { tone: "neutral", text: "Developer has it and is not working on it right now (last entry 3 days ago).", act: "continue" });
    assert.deepEqual(standingOf({ column: col("progress"), assignee: agent, stale: true, lastAt, now }), { tone: "ask", text: "Stalled: Developer has it, but nothing was logged for 3 days.", act: "continue" });
    assert.equal(standingOf({ column: col("progress"), assignee: agent, stale: true, now }).text, "Stalled: Developer has it and logged nothing lately.");
  });
});
