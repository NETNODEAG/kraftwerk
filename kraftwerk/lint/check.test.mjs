/** lint/check.mjs against a repo that has each of the accidents once. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { it } from "node:test";
import { problems } from "./check.mjs";

const IGNORE = "node_modules\ndist/\n.env\n.env.*\n!.env.example\n";
function repo(files, links = {}) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "kw-check-")));
  const env = { PATH: process.env.PATH, HOME: root };
  execFileSync("git", ["init", "-q", root], { env });
  for (const [f, text] of Object.entries({ ".gitignore": IGNORE, ...files })) {
    mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    writeFileSync(path.join(root, f), text);
  }
  for (const [f, to] of Object.entries(links)) symlinkSync(to, path.join(root, f));
  execFileSync("git", ["-C", root, "add", "-Af"], { env });
  try {
    return problems(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
const about = (found, text) => assert.ok(found.some((p) => p.includes(text)), `nothing about "${text}" in:\n${found.join("\n")}`);

it("a tidy repo has nothing to say", () => {
  assert.deepEqual(repo({ "kraftwerk/src/a.ts": "// oxlint-disable-next-line kw/dot-git -- the exact folder is meant\n", ".env.example": "KEY=\n" }), []);
});
it("local data, build output, secrets, links and large files", () => {
  const found = repo({ "kraftwerk/dist/a.js": "1", ".next/x": "1", ".env": "KEY=1", "film.mov": "x".repeat(2_000_001) }, { node_modules: "/somewhere/else" });
  for (const t of ["kraftwerk/dist/a.js: is made", ".next/x: is made", ".env: holds secrets", "node_modules: ", "film.mov: is 2 MB"]) about(found, t);
});
it("an ignore pattern that lets a link through, or hides the example", () => {
  about(repo({ ".gitignore": "node_modules/\ndist/\n.env\n" }), "does not ignore node_modules");
  about(repo({ ".gitignore": `${IGNORE}.env*\n`, ".env.example": "KEY=\n" }), "ignores .env.example");
});
it("what trying it out left behind, and what is tracked although it is ignored", () => {
  const found = repo({ "agent-playground/kraftwerk-data/boards/mine/board.md": "x", "agent-playground/kraftwerk-data/agents/max/agent.yml": "x", "a/.env.local": "x" });
  about(found, "boards/mine/board.md: is a workspace's own data");
  assert.ok(!found.some((p) => p.includes("agents/max")));
  about(found, "a/.env.local: is tracked although");
});
it("a lock file of another version", () => {
  about(repo({ "kraftwerk/package.json": '{"version":"2.0.0"}', "kraftwerk/package-lock.json": '{"version":"1.0.0","packages":{"":{"version":"1.0.0"}}}' }), "is of version 1.0.0");
});
it("a silenced rule without a reason, or for a whole file", () => {
  const found = repo({ "a.ts": "// oxlint-disable-next-line kw/dot-git\n/* oxlint-disable kw/dot-git -- all of it is fine */\n" });
  about(found, "a.ts:1");
  about(found, "a.ts:2");
});
it("machine-wide state that is gone, or has no reason", () => {
  const found = repo({ "kraftwerk/src/a.ts": "const here = new Map();\n", "kraftwerk/lint/machine-state.json": '{"src/a.ts#gone":"one for the whole machine","src/a.ts#here":""}' });
  about(found, "src/a.ts#gone is not there");
  about(found, "src/a.ts#here needs a reason");
});
