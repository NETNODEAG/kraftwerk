import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { replaceFile, replaceFileSync } from "../../src/core/replace-file.js";

/**
 * A file that is re-read (a list, a registry, a state file) is replaced whole: a reader finds the old file or the
 * new one, and writes under way at the same time do not get into each other's temp file.
 */
describe("replacing a file whole", () => {
  let dir: string;
  before(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "kw-replace-"));
  });
  after(() => rm(dir, { recursive: true, force: true }));

  it("writes the file, creating its folder, and leaves no temp file behind", async () => {
    const file = path.join(dir, "new/folder/state.json");
    await replaceFile(file, '{"a":1}\n');
    assert.equal(await readFile(file, "utf8"), '{"a":1}\n');
    assert.deepEqual(await readdir(path.dirname(file)), ["state.json"]);
  });

  it("many writes at once each land whole, and a reader never finds half a file", async () => {
    const file = path.join(dir, "busy.json");
    await writeFile(file, JSON.stringify({ n: -1, pad: "x".repeat(200_000) }));
    let reading = true;
    let reads = 0;
    const reader = (async () => {
      while (reading) {
        // Throws on an empty or half file.
        JSON.parse(await readFile(file, "utf8"));
        reads++;
      }
    })();
    await Promise.all(Array.from({ length: 40 }, (_, n) => replaceFile(file, JSON.stringify({ n, pad: String(n % 10).repeat(200_000) }))));
    reading = false;
    await reader;
    assert.ok(reads > 0);
    const last = JSON.parse(await readFile(file, "utf8")) as { n: number; pad: string };
    assert.equal(last.pad, String(last.n % 10).repeat(200_000), "the file is one write's, not a mix of two");
    assert.deepEqual(await readdir(dir).then((l) => l.filter((f) => f.endsWith(".tmp"))), []);
  });

  it("sets the mode it is given, whatever the file had", async () => {
    const file = path.join(dir, "secret.json");
    await writeFile(file, "{}", { mode: 0o644 });
    await replaceFile(file, '{"token":"x"}', { mode: 0o600 });
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    const sync = path.join(dir, "sync/secret.json");
    replaceFileSync(sync, "{}", { mode: 0o600 });
    assert.equal((await stat(sync)).mode & 0o777, 0o600);
  });

  it("a write that fails leaves the file as it was", async () => {
    const file = path.join(dir, "kept.json");
    await replaceFile(file, "before");
    // The target is a folder for this write: the rename cannot happen.
    const blocked = path.join(dir, "blocked");
    await replaceFile(path.join(blocked, "inner.txt"), "x");
    await assert.rejects(replaceFile(blocked, "y"));
    assert.equal(await readFile(file, "utf8"), "before");
    assert.deepEqual((await readdir(dir)).filter((f) => f.endsWith(".tmp")), []);
  });
});
