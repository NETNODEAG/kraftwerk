import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { makeProject, startServer, type Fixture, type RunningServer } from "../helpers/project.js";
import type { WorkflowDetail } from "../../src/core/workflows.js";
import type { WorkflowInput } from "../../src/core/workflow-edit.js";
import { loadWorkflow } from "../../src/yaml.js";

/**
 * The workflow designer's save: only what changed is written, comments and
 * unknown keys stay, a text goes back to the file it came from, and nothing
 * is written that the runner would refuse.
 */
const YML = `# yaml-language-server: $schema=x
name: news
description: "Writes the news" # shown in the list
requires: [TOKEN]
agents:
  writer:
    name: Writer
    runs-on: codex
    model: haiku
    tools: [Read, Write]
    persona: |
      You write.
      Short.
steps:
  # first the facts
  - name: fetch
    run: scripts/fetch.sh
    gates:
      - file_non_empty: facts.md # must be there
      - check: scripts/ok.sh
  - name: write
    agent: writer
    if:
      - contains: { file: facts.md, text: new, label: something new }
    prompt: prompts/write.md
`;

const inputOf = (wf: WorkflowDetail): WorkflowInput => ({
  version: wf.version!,
  description: wf.description ?? "",
  workspace: wf.workspace,
  agents: wf.agents.map((a) => ({ id: a.id, name: a.name, model: a.model ?? "", harness: a.harness, effort: a.effort, tools: a.tools, persona: a.persona ?? "" })),
  steps: wf.steps.map((s, from) => ({ from, name: s.name, description: s.description, kind: s.kind, agent: s.agent, text: (s.kind === "script" ? s.script : s.prompt) ?? "", checks: s.checks, when: s.when })),
});

describe("saving a workflow from its designer", () => {
  let fx: Fixture;
  let srv: RunningServer;
  const at = (rel: string) => path.join(fx.root, "workflows/news", rel);
  const get = async (slug = "news") => (await (await fetch(`${srv.url}/api/workflows/${slug}`)).json()) as WorkflowDetail;
  const put = async (body: WorkflowInput, slug = "news") => {
    const r = await fetch(`${srv.url}/api/workflows/${slug}`, { method: "PUT", headers: { origin: new URL(srv.url).origin, "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, body: (await r.json()) as WorkflowDetail & { error?: string } };
  };
  const reset = async () => {
    await fx.write("workflows/news/workflow.yml", YML);
    await fx.write("workflows/news/scripts/fetch.sh", "#!/bin/bash\necho hi > facts.md\n");
    await fx.write("workflows/news/scripts/ok.sh", "test -s facts.md\n");
    await fx.write("workflows/news/prompts/write.md", "Write about ${{ request }}\n");
  };

  before(async () => {
    fx = await makeProject("name: fixture\n");
    await reset();
    srv = await startServer(fx);
  });
  after(async () => {
    await srv.close();
    await fx.cleanup();
  });

  it("reads the parts of a step, and saving them unchanged leaves the yml as it is", async () => {
    const wf = await get();
    assert.equal(wf.problem, undefined);
    assert.equal(wf.agents[0].harness, "codex");
    assert.deepEqual(wf.steps[0].checks, [{ kind: "file", file: "facts.md" }, { kind: "script", text: "test -s facts.md", sourceRef: "scripts/ok.sh" }]);
    assert.deepEqual(wf.steps[1].when, [{ kind: "contains", file: "facts.md", text: "new", label: "something new" }]);
    const r = await put(inputOf(wf));
    assert.equal(r.status, 200, r.body.error);
    // Flow lists and maps may change their inner blanks; everything else is the same, line by line.
    const tight = (s: string) => s.replace(/([[{]) /g, "$1").replace(/ ([\]}])/g, "$1");
    assert.equal(tight(readFileSync(at("workflow.yml"), "utf8")), tight(YML));
  });

  it("writes a changed text to its file, a description under the name, and keeps comments and other keys", async () => {
    const input = inputOf(await get());
    input.steps[0].text = "#!/bin/bash\necho more > facts.md";
    input.steps[0].description = "Gets the facts";
    input.agents[0].model = "sonnet";
    const r = await put(input);
    assert.equal(r.status, 200, r.body.error);
    assert.equal(readFileSync(at("scripts/fetch.sh"), "utf8"), "#!/bin/bash\necho more > facts.md\n");
    const yml = readFileSync(at("workflow.yml"), "utf8");
    assert.match(yml, /# first the facts\n {2}- name: fetch\n {4}description: Gets the facts\n {4}run: scripts\/fetch\.sh/);
    assert.match(yml, /# shown in the list/);
    assert.match(yml, /# must be there/);
    assert.match(yml, /requires: \[ ?TOKEN ?\]/);
    assert.match(yml, /runs-on: codex\n {4}model: sonnet/);
    assert.equal(r.body.steps[0].description, "Gets the facts");
    assert.notEqual(r.body.version, input.version);
  });

  it("adds, reorders and removes steps; a new step's text gets a file of its own, one line with a slash too", async () => {
    await reset();
    const input = inputOf(await get());
    const [fetchStep, write] = input.steps;
    input.agents.push({ id: "checker", model: "opus", tools: ["Read"], persona: "You check facts/figures." });
    input.steps = [
      write,
      fetchStep,
      { name: "Prüfen & go", kind: "agent", agent: "checker", text: "Read a/b", checks: [{ kind: "contains", file: "x.md", text: "ok" }], when: [] },
      { name: "end", kind: "script", text: "echo a/b", checks: [{ kind: "script", text: "test -f a/b" }], when: [{ kind: "file", file: "x.md" }] },
    ];
    let r = await put(input);
    assert.equal(r.status, 200, r.body.error);
    assert.deepEqual(r.body.steps.map((s) => s.name), ["write", "fetch", "Prüfen & go", "end"]);
    assert.equal(r.body.steps[2].sourceRef, "prompts/prufen-go.md");
    assert.equal(r.body.steps[2].prompt, "Read a/b");
    assert.equal(r.body.steps[3].script, "echo a/b");
    assert.deepEqual(r.body.steps[3].checks, [{ kind: "script", text: "test -f a/b", sourceRef: "scripts/check-end.sh" }]);
    assert.deepEqual((await loadWorkflow(at(""))).meta.steps, ["write", "fetch", "Prüfen & go", "end"]);

    const less = inputOf(r.body);
    less.steps = less.steps.filter((s) => s.kind === "script");
    less.agents = [];
    r = await put(less);
    assert.equal(r.status, 200, r.body.error);
    assert.equal(r.body.agents.length, 0);
    assert.doesNotMatch(readFileSync(at("workflow.yml"), "utf8"), /agents:/);

    // A script-only workflow gets its first agent.
    const again = inputOf(r.body);
    again.agents.push({ id: "assistant", model: "sonnet", tools: ["Read"], persona: "You help." });
    again.steps.push({ name: "sum up", kind: "agent", agent: "assistant", text: "Sum up.", checks: [], when: [] });
    r = await put(again);
    assert.equal(r.status, 200, r.body.error);
    assert.equal(r.body.steps.at(-1)?.agent, "assistant");
  });

  it("refuses what the runner would refuse and a copy that is no longer current, and writes nothing", async () => {
    await reset();
    const wf = await get();
    for (const [break_, says] of [
      [(i: WorkflowInput) => (i.steps[1].name = "fetch"), /duplicate/],
      [(i: WorkflowInput) => (i.steps[1].agent = "nobody"), /not defined/],
      [(i: WorkflowInput) => (i.steps[1].text = "Say ${{ nonsense }}"), /unknown variable/],
      [(i: WorkflowInput) => (i.steps = []), /steps/],
    ] as const) {
      const input = inputOf(wf);
      break_(input);
      const r = await put(input);
      assert.equal(r.status, 400);
      assert.match(r.body.error ?? "", says);
    }
    assert.equal(readFileSync(at("workflow.yml"), "utf8"), YML);
    assert.equal(readFileSync(at("prompts/write.md"), "utf8"), "Write about ${{ request }}\n");

    writeFileSync(at("prompts/write.md"), "Somebody else was here\n");
    const stale = await put(inputOf(wf));
    assert.equal(stale.status, 409);
    assert.equal(readFileSync(at("prompts/write.md"), "utf8"), "Somebody else was here\n");
    assert.equal((await put(inputOf(wf), "nope")).status, 404);
  });

  it("never writes or reads through a link that leads out of the folder, nor a file only the caller names", async () => {
    await reset();
    const out = path.join(fx.root, "outside.md");
    writeFileSync(out, "secret\n");
    symlinkSync(out, at("prompts/link.md"));
    writeFileSync(at("workflow.yml"), YML.replace("prompts/write.md", "prompts/link.md"));
    const input = inputOf(await get());
    input.steps[1].text = "overwritten";
    const r = await put(input);
    assert.equal(r.status, 400);
    assert.equal(readFileSync(out, "utf8"), "secret\n");
    const file = (name: string) => fetch(`${srv.url}/api/workflows/news/file?name=${encodeURIComponent(name)}`);
    assert.equal((await file("prompts/link.md")).status, 404);
    assert.equal((await file("../../outside.md")).status, 404);
    assert.match(((await (await file("scripts/fetch.sh")).json()) as { content: string }).content, /echo hi/);

    await reset();
    const named = inputOf(await get());
    named.steps[0].checks = [{ kind: "script", text: "true\ntrue", sourceRef: "scripts/planted.sh" }];
    assert.equal((await put(named)).status, 200);
    assert.equal(existsSync(at("scripts/planted.sh")), false);
  });

  it("saves a lone yml, everything inline, and leaves what python left behind out of the files", async () => {
    await fx.write("workflows/lone.yml", "name: lone\ndescription: one file\nsteps:\n- name: a\n  run: echo a/b\n");
    const input = inputOf(await get("lone"));
    input.steps.push({ name: "b", kind: "script", text: "echo 1\necho 2", checks: [], when: [] });
    const r = await put(input, "lone");
    assert.equal(r.status, 200, r.body.error);
    assert.equal(readFileSync(path.join(fx.root, "workflows/lone.yml"), "utf8"), "name: lone\ndescription: one file\nsteps:\n- name: a\n  run: echo a/b\n- name: b\n  run: |\n    echo 1\n    echo 2\n");
    mkdirSync(at("scripts/__pycache__"), { recursive: true });
    writeFileSync(at("scripts/__pycache__/x.pyc"), "x");
    assert.ok(!(await get()).files.some((f) => f.includes("__pycache__")));
  });
});
