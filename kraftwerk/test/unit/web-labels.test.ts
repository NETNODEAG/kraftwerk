import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

const WEB = path.join(import.meta.dirname, "../../web");
/** A person's initials on their round mark: letters, not a label. */
const INITIALS = [/size-7 .*rounded-full/, /h-7 w-7 .*rounded-full/];

describe("the workspace UI's labels", () => {
  it("are as they are written, never in capitals", () => {
    const found = ["src", "remote"]
      .flatMap((dir) => readdirSync(path.join(WEB, dir), { recursive: true, encoding: "utf8" }).map((f) => path.join(dir, f)))
      .filter((f) => /\.(ts|tsx|css)$/.test(f))
      .flatMap((f) =>
      readFileSync(path.join(WEB, f), "utf8")
        .split("\n")
        .flatMap((line, n) => (/(?<![:\w-])uppercase(?![\w-])/.test(line) && !INITIALS.some((x) => x.test(line)) ? [`${f}:${n + 1} ${line.trim()}`] : [])),
    );
    assert.deepEqual(found, []);
  });
});
