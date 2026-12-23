import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { addAgent, addStep, changeStep, draftOf, duplicateStep, firstWords, flawsOf, inputOf, moveStep, readsRequest } from "../../web/src/workflow-draft.js";
import type { WorkflowDetail } from "../../src/core/workflows.js";

/** The edits of the workflow designer, as functions on a draft. */
const wf: WorkflowDetail = {
  slug: "jury",
  dir: "/w/jury",
  version: "v1",
  description: "judges",
  agents: [{ id: "a", model: "haiku", tools: ["Read"], persona: "You judge." }],
  steps: [
    { name: "one", kind: "agent", agent: "a", prompt: "Judge.", sourceRef: "prompts/j.md", gates: [], checks: [{ kind: "file", file: "x.md" }], when: [] },
    { name: "two", kind: "agent", agent: "a", prompt: "Judge.", sourceRef: "prompts/j.md", gates: [], checks: [{ kind: "script", text: "true", sourceRef: "scripts/ok.sh" }], when: [] },
    { name: "three", kind: "script", script: "echo", gates: [], checks: [], when: [] },
  ],
  files: [],
  usesRequest: false,
};
const names = (d: ReturnType<typeof draftOf>) => d.steps.map((s) => s.name).join(" ");

describe("a workflow's draft", () => {
  it("moves a step before another one, or to the end", () => {
    const d = draftOf(wf);
    assert.equal(names(moveStep(d, "s0", 3)), "two three one");
    assert.equal(names(moveStep(d, "s2", 0)), "three one two");
    assert.equal(names(moveStep(d, "s0", 2)), "two one three");
    assert.equal(moveStep(d, "s1", 2), d, "where it already is: nothing changed");
  });

  it("changes a text in every step that shares its file", () => {
    const d = changeStep(draftOf(wf), "s0", { text: "Judge ${{ request }}." });
    assert.deepEqual(d.steps.map((s) => s.text), ["Judge ${{ request }}.", "Judge ${{ request }}.", "echo"]);
    assert.equal(readsRequest(d), true);
    assert.equal(changeStep(d, "s0", { name: "uno" }).steps[1].name, "two");
  });

  it("a copy is a new step with a free name and no file of its own yet", () => {
    const { draft, key } = duplicateStep(draftOf(wf), "s1");
    const copy = draft.steps[2];
    assert.equal(copy.key, key);
    assert.equal(copy.name, "two 2");
    assert.equal(copy.from, undefined);
    assert.equal(copy.ref, undefined);
    assert.deepEqual(copy.checks, [{ kind: "script", text: "true", sourceRef: undefined }]);
  });

  it("says what a step still needs", () => {
    const { draft, key } = addStep(draftOf(wf), 0, { name: "one", kind: "agent" });
    const s = draft.steps[0];
    assert.equal(s.key, key);
    assert.equal(s.name, "one 2");
    assert.deepEqual(flawsOf(draft, s), ["agent", "text"]);
    assert.deepEqual(flawsOf(draft, { ...s, name: "three", agent: "a", text: "x", checks: [{ kind: "file", file: " " }] }), ["twice", "check"]);
  });

  it("a new agent is like the first one, under an id of its own; the save carries no fields of the screen", () => {
    const { draft, id } = addAgent(addAgent(draftOf(wf), "New agent", "p").draft, "New agent", "p");
    assert.equal(id, "new-agent-2");
    assert.equal(draft.agents.at(-1)?.model, "haiku");
    assert.deepEqual(Object.keys(inputOf(draft, "v1").steps[0]).sort(), ["agent", "checks", "description", "from", "kind", "name", "text", "when"]);
  });

  it("an undescribed step shows how its instructions begin", () => {
    assert.equal(firstWords("# Write\nabout ${{ request }}\nin short\n\nThen stop."), "Write about … in short");
    assert.equal(firstWords(""), "");
  });
});
