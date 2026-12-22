import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { cli } from "../helpers/cli.js";
import { makeEmptyDir } from "../helpers/project.js";

/**
 * `run` and the request argument: a workflow whose steps read
 * `${{ request }}` insists on one, a script-only workflow that never does
 * runs without it. The script step is plain bash — no agent, no docker.
 */
describe("kraftwerk run without a request", () => {
  let dir: Awaited<ReturnType<typeof makeEmptyDir>>;
  const write = async (rel: string, content: string) => {
    const abs = path.join(dir.root, rel);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, content);
  };

  before(async () => {
    dir = await makeEmptyDir();
    await write("kraftwerk.yml", "name: fixture\nworkflows: workflows\noutput: output\n");
    await write(
      "workflows/tick/workflow.yml",
      "name: tick\ndescription: writes a stamp\nsteps:\n  - name: stamp\n    run: |\n      set -e\n      echo stamped > stamp.txt\n      test \"$TMPDIR\" = \"$RUN_DIR/temp\" && test \"$KRAFTWERK_TEMP\" = \"$TMPDIR\" && test -d \"$TMPDIR\" && echo \"$TMPDIR\" > temp.txt\n    gates:\n      - file_non_empty: stamp.txt\n"
    );
    await write(
      "workflows/ask/workflow.yml",
      "name: ask\ndescription: answers\nagents:\n  a:\n    model: haiku\n    tools: [Read]\n    persona: |\n      You answer.\nsteps:\n  - name: answer\n    agent: a\n    prompt: 'Answer: ${{ request }}'\n"
    );
    await write(
      "workflows/slow/workflow.yml",
      "name: slow\ndescription: takes a moment\nsteps:\n  - name: work\n    run: |\n      sleep 2\n      echo done > done.txt\n    gates:\n      - file_non_empty: done.txt\n"
    );
    await write(
      "workflows/broken/workflow.yml",
      "name: broken\ndescription: fails\nsteps:\n  - name: work\n    run: exit 7\n"
    );
  });
  after(() => dir.cleanup());

  it("still demands a request when a step reads it", async () => {
    const r = await cli(dir.root, dir.home, ["run", "ask", "--json"]);
    assert.equal(r.code, 2, r.all);
    assert.match(r.all, /No request given/);
  });

  it("records the chat that started it, and none when there is none", async () => {
    const start = async (chat: string, runId: string) => {
      const r = await cli(dir.root, dir.home, ["run", "tick", "--yes", "--json", "--run-id", runId], { env: { KRAFTWERK_CHAT: chat } });
      assert.equal(r.code, 0, r.all);
      const { runDir } = JSON.parse(r.stdout) as { runDir: string };
      return JSON.parse((await readFile(path.join(runDir, "trace.jsonl"), "utf8")).split("\n")[0]) as { event: string; chat?: string };
    };
    const by = await start("chat-2026-01-01-0000-00-abcd", "by-chat");
    assert.equal(by.event, "run_start");
    assert.equal(by.chat, "chat-2026-01-01-0000-00-abcd");
    assert.ok(!("chat" in (await start("", "by-hand"))));
  });

  it("runs a script-only workflow with no request at all", async () => {
    const r = await cli(dir.root, dir.home, ["run", "tick", "--yes", "--json"]);
    assert.equal(r.code, 0, r.all);
    const out = JSON.parse(r.stdout) as { ok: boolean; request: string; runDir: string };
    assert.equal(out.ok, true);
    assert.equal(out.request, "");
    assert.ok(existsSync(path.join(out.runDir, "stamp.txt")), "the script ran in the run dir");
    assert.equal((await readFile(path.join(out.runDir, "temp.txt"), "utf8")).trim(), path.join(out.runDir, "temp"), "TMPDIR is the run's own temp folder");
    const runs = await readdir(path.join(dir.root, "output", "runs"));
    assert.ok(runs.some((id) => id.endsWith("-tick")), "run folder named after the workflow");
  });
  /** The inspector starts a run with the request after "--" (core/runner.ts): there it is a request and nothing else. */
  it("takes what follows -- as the request, even when it reads like an option", async () => {
    const r = await cli(dir.root, dir.home, ["run", "--yes", "--json", "--", "tick", "--from=/no/such/repository"]);
    assert.equal(r.code, 0, r.all);
    const out = JSON.parse(r.stdout) as { ok: boolean; request: string; runDir: string };
    assert.equal(out.request, "--from=/no/such/repository");
    assert.ok(existsSync(path.join(out.runDir, "stamp.txt")), "the workspace's own workflow ran");
    // Without the separator the same words are the option: the workflow would come from elsewhere.
    const bare = await cli(dir.root, dir.home, ["run", "--yes", "--json", "tick", "--from=/no/such/repository"]);
    assert.notEqual(bare.code, 0, bare.all);
  });

  it("--detach returns at once with the run's id; `runs wait` says when it ended", async () => {
    const r = await cli(dir.root, dir.home, ["run", "slow", "--detach", "--json"]);
    assert.equal(r.code, 0, r.all);
    const started = JSON.parse(r.stdout) as { ok: boolean; detached: boolean; runId: string; runDir: string; log: string; pid: number };
    assert.deepEqual([started.ok, started.detached], [true, true]);
    assert.match(started.runId, /-slow$/);
    assert.ok(!existsSync(path.join(started.runDir, "done.txt")), "still working");

    // Out of time while it works: exit 4, and the status says running.
    const early = await cli(dir.root, dir.home, ["runs", "wait", started.runId, "--timeout", "0", "--json"]);
    assert.equal(early.code, 4, early.all);
    assert.equal(JSON.parse(early.stdout).status, "running");
    const listed = JSON.parse((await cli(dir.root, dir.home, ["runs", "--json"])).stdout) as { id: string; status: string }[];
    assert.equal(listed.find((x) => x.id === started.runId)?.status, "running");

    const done = await cli(dir.root, dir.home, ["runs", "wait", started.runId, "--timeout", "60"]);
    assert.equal(done.code, 0, done.all);
    assert.equal((await readFile(path.join(started.runDir, "done.txt"), "utf8")).trim(), "done");
    assert.equal(JSON.parse(await readFile(path.join(started.runDir, "trigger.json"), "utf8")).exitCode, 0);
    assert.match(await readFile(started.log, "utf8"), /slow|work/, "its output is in the run folder");
  });

  it("a detached run that fails is told by `runs wait` with exit 3", async () => {
    const r = await cli(dir.root, dir.home, ["run", "broken", "--detach", "--json"]);
    assert.equal(r.code, 0, r.all);
    const { runId, runDir } = JSON.parse(r.stdout) as { runId: string; runDir: string };
    const w = await cli(dir.root, dir.home, ["runs", "wait", runId, "--timeout", "60", "--json"]);
    assert.equal(w.code, 3, w.all);
    assert.equal(JSON.parse(w.stdout).status, "failed");
    assert.notEqual(JSON.parse(await readFile(path.join(runDir, "trigger.json"), "utf8")).exitCode, 0);
  });

  it("--detach starts nothing it cannot start: an unknown workflow is refused up front", async () => {
    const r = await cli(dir.root, dir.home, ["run", "nope", "--detach", "--json"]);
    assert.equal(r.code, 2, r.all);
    assert.match(r.all, /not found/);
  });
});
