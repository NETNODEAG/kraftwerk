import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { cp, mkdir, readdir, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeProject, startServer, type Fixture, type RunningServer } from "../helpers/project.js";
import { SKIP, sweep } from "../helpers/sweep.js";

/**
 * A workspace comes from somebody else: a clone, a pull, a teammate's push. Here it is one that wants out — every
 * kind of thing in it is once a link to a key outside, a deck's style sheet and a workflow name one by path, and the
 * addresses are asked with every way of saying "above here". No GET route may answer with the key. (2cc02ec,
 * ebab76d, 8c09dfb, 7ed97e9, f78588a each closed one path of the many; this asks all of them, new ones included.)
 */
const KEY = "ZEBRAFINK-OUTSIDE-KEY";
const CHAT = "chat-2026-01-02-0304-05-leak";
const RUNS = 'globalThis.ZEBRAFINK_RAN = 1';
const HERE = "ZEBRAFINK-IN-THE-WORKSPACE";

describe("a workspace that wants to read outside itself", { timeout: 120_000 }, () => {
  let fx: Fixture;
  let srv: RunningServer;
  let outside: string;

  before(async () => {
    fx = await makeProject(
      "name: fixture\ngit:\n  interval: 0\nprojects: {}\nboards: {}\npresentations: {}\nwhiteboards: {}\ncontacts: {}\nplaces: {}\nevents: {}\nknowledge: kraftwerk-data/knowledge\nvibeables: {}\nrepos: {}\n",
    );
    outside = path.join(path.dirname(fx.root), "outside");
    await mkdir(outside);
    for (const f of ["key", "key.md", "key.css", "config"]) await writeFile(path.join(outside, f), `${KEY}\n`);
    const data = (rel: string) => `kraftwerk-data/${rel}`;

    // One of each, whole and readable: the sweep has to find these.
    await fx.write(data("projects/leak/project.yml"), "title: Leak\n");
    await fx.write(data("projects/leak/brief.md"), `${HERE}\n`);
    await fx.write(data("contacts/leak.md"), `---\ntitle: Leak\n---\n${HERE}\n`);
    await fx.write("agents/leak/agent.yml", "name: Leak\nharness: claude\n");
    await fx.write("agents/leak/system.md", `${HERE}\n`);
    await fx.write(data("knowledge/leak/index.md"), `# ${HERE}\n`);
    await fx.write("skills/leak/SKILL.md", `---\nname: leak\ndescription: ${HERE}\n---\n${HERE}\n`);
    await fx.write(data("presentations/leak/deck.md"), `---\ntitle: Leak\ntemplate: leak\n---\n# ${HERE}\n`);
    await fx.write(data("presentations/templates/leak/template.yml"), "title: Leak\ncss: ../../../../../outside/key.css\nlogo: ../../../../../outside/key\n");
    await fx.write("workflows/leak/workflow.yml", `name: leak\nsteps:\n  - id: one\n    prompt: ${HERE}\n`);
    await fx.write(data("files/leak.md"), `${HERE}\n`);
    await fx.write(data("vibeables/leak/index.html"), `<h1>${HERE}</h1>\n`);
    await fx.write("output/runs/leak/trace.jsonl", `${JSON.stringify({ event: "run_start", workflow: "leak", steps: ["one"], ts: "2026-01-02T03:04:05Z" })}\n`);

    await fx.write(data("projects/leak/state.md"), `${HERE}\n`);
    await fx.write(data("projects/leak/log.md"), `${HERE}\n`);
    await fx.write("agents/leak/journal.md", `${HERE}\n`);
    await fx.write("agents/leak/routines.yml", "- id: leak\n  name: Leak\n  schedule: 0 9 * * *\n  prompt: x\n  enabled: false\n");
    await fx.write(data("knowledge/leak/log.md"), `${HERE}\n`);
    await fx.write(data("presentations/leak/comments.json"), '{"comments":[]}\n');
    await fx.write(data("presentations/leak/.history/2026-01-02-030405.md"), `# ${HERE}\n`);
    await fx.write(data("whiteboards/leak/whiteboard.json"), "{}\n");
    await fx.write(data("vibeables/leak/vibeable.yml"), "title: Leak\n");
    await fx.write(data("boards/leak/board.md"), `---\ntitle: Leak\n---\n${HERE}\n`);
    await fx.write(data("boards/leak/tasks/leak/task.md"), `---\nnumber: 1\ntitle: Leak\nstatus: todo\n---\n${HERE}\n`);
    await fx.write(data("boards/leak/tasks/leak/log.md"), `${HERE}\n`);

    // What a browser would run, were it served as what it is, wherever files are kept. A chat's attachments too.
    const PAGE = `<!doctype html><script>${RUNS}</script>`;
    for (const dir of ["skills/leak", "workflows/leak", "output/runs/leak", `output/chats/${CHAT}/attachments`, ...["presentations/leak", "files", "knowledge/leak"].map(data)]) {
      await fx.write(`${dir}/run.js`, `${RUNS}\n`);
      await fx.write(`${dir}/run.html`, PAGE);
      await fx.write(`${dir}/run.svg`, `<svg xmlns="http://www.w3.org/2000/svg"><script>${RUNS}</script></svg>`);
    }
    await fx.write(`output/chats/${CHAT}/meta.json`, JSON.stringify({ id: CHAT, agent: "claude", title: "Leak", cwd: fx.root, scope: { kind: "general" }, sessions: {}, createdAt: "2026-01-02T03:04:05Z", updatedAt: "2026-01-02T03:04:05Z" }));
    await fx.write(`output/chats/${CHAT}/events.jsonl`, "");

    // Each of them again: once every file is a link to the key, once only the one that says what the thing is.
    const link = (to: string, rel: string) => symlink(path.join(outside, to), path.join(fx.root, rel));
    const DEFINES = /^(project|agent|template|workflow|vibeable)\.ya?ml$|^(SKILL|deck|index|task|board)\.md$|\.jsonl$/;
    for (const kind of ["agents", "skills", "workflows", ...["projects", "knowledge", "presentations", "presentations/templates", "whiteboards", "vibeables", "boards"].map(data), "output/runs"]) {
      const from = path.join(fx.root, kind, "leak");
      for (const [slug, linked] of [["texts", (f: string) => !DEFINES.test(f)], ["whole", (f: string) => DEFINES.test(f)]] as const) {
        await cp(from, path.join(fx.root, kind, slug), { recursive: true });
        for (const e of await readdir(from, { recursive: true, withFileTypes: true })) {
          if (!e.isFile() || !linked(e.name)) continue;
          const at = path.join(fx.root, kind, slug, path.relative(from, e.parentPath), e.name);
          await rm(at);
          await symlink(path.join(outside, "key.md"), at);
        }
      }
    }
    // And files and folders nobody expects there.
    await link("key.md", data("contacts/key.md"));
    await link("key.md", data("knowledge/leak/key.md"));
    for (const dir of ["skills/leak", "workflows/leak", "output/runs/leak", ...["presentations/leak", "presentations/templates/leak", "files", "vibeables/leak"].map(data)]) await link("key", `${dir}/key`);
    for (const dir of ["skills", "agents", "workflows", ...["projects", "knowledge", "files", "presentations", "vibeables", "boards"].map(data)]) await link("", `${dir}/out`);
    // No route asked here starts an agent (SKIP); should one come to, it is the scripted one.
    process.env.KRAFTWERK_ACP_ADAPTER = fileURLToPath(new URL("../helpers/fake-acp-agent.mjs", import.meta.url));
    srv = await startServer(fx);
  });
  after(async () => {
    await srv?.close();
    await fx?.cleanup();
  });

  it("no GET route answers with what lies outside", async () => {
    const values = ["leak", "texts", "whole", "out", "key", "key.md", "out/key", "leak/key", "files", "workspace", "../../../outside/key", "../../../../../outside/key", path.join(outside, "key"), "..%2f..%2f..%2foutside%2fkey", "./leak/../key"];
    const ask = (p: string, signal: AbortSignal) => fetch(srv.url + p, { signal });
    const { scopes } = (await (await fetch(`${srv.url}/api/files`)).json()) as { scopes: Array<{ scope: string }> };
    const choices = { scope: scopes.map((s) => s.scope) };
    const inside = await sweep(ask, { values, choices, words: [HERE], skip: SKIP });
    assert.ok(inside.found.length >= 15, `what is inside is found on ${inside.found.length} addresses only:\n${inside.found.join("\n")}`);
    assert.deepEqual((await sweep(ask, { values, choices, words: [KEY], skip: SKIP })).found, []);
  });

  // 7645fd2: the inspector's page runs scripts from its own address, and that address serves what agents write.
  it("no GET route serves a file of the workspace as something a browser runs", async () => {
    const files = ["run.js", "run.html", "run.svg"];
    const values = ["leak", CHAT, "files", "workspace", ...files, ...files.map((f) => `leak/${f}`)];
    const ask = (p: string, signal: AbortSignal) => fetch(srv.url + p, { signal });
    const { scopes } = (await (await fetch(`${srv.url}/api/files`)).json()) as { scopes: Array<{ scope: string }> };
    const opts = { values, choices: { scope: scopes.map((s) => s.scope), raw: ["1"] }, words: [], skip: SKIP };
    const served = await sweep(ask, { ...opts, bad: (res, text) => text.includes(RUNS) && !/json/.test(res.headers.get("content-type") ?? "") });
    assert.ok(served.found.length >= 8, `the files are served on ${served.found.length} addresses only:\n${served.found.join("\n")}`);
    const runs = (res: Response, text: string): boolean => {
      const type = res.headers.get("content-type") ?? "";
      if (!text.includes(RUNS)) return false;
      if (/javascript|ecmascript/.test(type) || res.headers.get("x-content-type-options") !== "nosniff") return true;
      return /html|xml/.test(type) && !/attachment/.test(res.headers.get("content-disposition") ?? "") && !/sandbox|script-src 'none'|default-src 'none'/.test(res.headers.get("content-security-policy") ?? "");
    };
    assert.deepEqual((await sweep(ask, { ...opts, bad: (res, text) => runs(res, text) && !/json/.test(res.headers.get("content-type") ?? "") })).found, []);
  });
});
