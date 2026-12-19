import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cli } from "../helpers/cli.js";
import { makeProject, type Fixture } from "../helpers/project.js";

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * What a command starts with. Agents call this CLI all day, and a quick
 * command is mostly its start: it loads its own module, not every
 * command's, and none of what only a few commands need (the slide
 * renderer, the agent protocol, the prompts, the schema validators).
 * Every command is still there when all of them have to be known.
 */
describe("kraftwerk: what a command loads", () => {
  let fx: Fixture;

  /** Run a command and return the modules its process loaded (test/helpers/loaded-modules.mjs). */
  async function loadedBy(args: string[]): Promise<{ code: number | null; all: string; loaded: string[] }> {
    const file = path.join(fx.home, `loaded-${args[0]}.json`);
    const r = await cli(fx.root, fx.home, args, {
      env: { NODE_OPTIONS: `--import ${path.join(here, "../helpers/loaded-modules.mjs")}`, KRAFTWERK_TEST_LOADED: file },
    });
    return { code: r.code, all: r.all, loaded: JSON.parse(await readFile(file, "utf8")) as string[] };
  }
  const commandModules = (loaded: string[]): string[] => loaded.flatMap((u) => /\/(?:src|dist)\/cli\/([a-z-]+)\.[jt]s$/.exec(u)?.[1] ?? []).sort();
  const HEAVY = /node_modules\/(@office-kit|@agentclientprotocol|playwright-core|@inquirer|ajv|zod|ora|marked)\//;

  before(async () => {
    fx = await makeProject();
    await fx.write("kraftwerk.yml", "name: fixture\ngit:\n  interval: 0\nprojects:\nboards:\n");
  });
  after(() => fx.cleanup());

  it("a command loads its own module only", async () => {
    const r = await loadedBy(["whoami", "--json"]);
    assert.equal(r.code, 0, r.all);
    assert.deepEqual(commandModules(r.loaded), ["kraftwerk", "lan-removed", "whoami"]);
    assert.deepEqual(r.loaded.filter((u) => HEAVY.test(u)), []);
  });

  it("a command on the workspace's content loads none of what only other commands need", async () => {
    for (const args of [["boards", "list"], ["projects", "list"], ["knowledge", "list"], ["journal", "max"]]) {
      const r = await loadedBy(args);
      assert.equal(r.code, 0, `${args.join(" ")}: ${r.all}`);
      assert.deepEqual(r.loaded.filter((u) => HEAVY.test(u)), [], args.join(" "));
      assert.ok(!commandModules(r.loaded).includes("presentations"), `${args.join(" ")} loads the presentations command`);
    }
  });

  it("--help lists every command, in its order", async () => {
    const r = await cli(fx.root, fx.home, ["--help"]);
    assert.equal(r.code, 0, r.all);
    const names = [...r.stdout.slice(r.stdout.indexOf("Commands:")).matchAll(/^  ([a-z|]+)/gm)].map((m) => m[1]);
    assert.deepEqual(names, [
      "list", "run", "init", "doctor", "runs", "knowledge", "routines", "workspaces", "projects", "boards", "tasks", "presentations|decks", "whiteboards|whiteboard",
      "contacts", "places", "events", "ref", "repos", "vibeables", "trash", "chats", "temp", "devices", "daemon", "remote", "journal", "whoami",
      "cloud", "login", "logout", "invite", "join", "ui", "runner", "create", "validate", "help",
    ]);
  });

  it("an alias and a mistyped name find their command", async () => {
    const alias = await cli(fx.root, fx.home, ["decks", "--help"]);
    assert.equal(alias.code, 0, alias.all);
    assert.match(alias.stdout, /Usage: kraftwerk presentations\|decks/);
    const typo = await cli(fx.root, fx.home, ["taks"]);
    assert.equal(typo.code, 1);
    assert.match(typo.all, /unknown command 'taks'[\s\S]*Did you mean tasks\?/);
    const help = await cli(fx.root, fx.home, ["help", "journal"]);
    assert.equal(help.code, 0, help.all);
    assert.match(help.stdout, /Usage: kraftwerk journal/);
  });
});
