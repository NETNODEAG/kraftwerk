import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { shellLines } from "../../web/src/chat/shell.js";

/** An approval shows a command one step per line (web/src/chat/shell.ts): nothing of it may be left out or changed. */
const text = (s: string) => shellLines(s).map((l) => l.map((p) => p.text).join(""));
const kinds = (s: string) => shellLines(s).flat().map((p) => `${p.kind}:${p.text.trim()}`);

describe("a shell command, cut up for reading", () => {
  it("puts each step on its own line; a pipe stays with its step", () => {
    assert.deepEqual(text("cd /a; git push -q origin HEAD:master 2>&1 | tail -3; git status -sb || true && ./check.sh x 1"), [
      "cd /a; ",
      "git push -q origin HEAD:master 2>&1 | tail -3; ",
      "git status -sb || ",
      "true && ",
      "./check.sh x 1",
    ]);
  });

  it("does not break inside quotes, brackets or a redirect", () => {
    for (const one of ['echo "a; b && c"', "echo 'a; b'", "(cd x; ls)", 'x="$(git log "a;b"; ls)"', "ls &> out", "echo a\\;b", "echo $(a; b)"]) assert.deepEqual(text(one), [one]);
  });

  it("keeps the command's own lines: a script, a continued line, a heredoc", () => {
    assert.deepEqual(text("set -e\ngit commit -F - <<'EOF'\nOne; two && three\nEOF\ngit push"), ["set -e\n", "git commit -F - <<'EOF'\n", "One; two && three\n", "EOF\n", "git push"]);
    assert.deepEqual(text("docker run \\\n  --rm x"), ["docker run \\\n", "  --rm x"]);
    assert.deepEqual(text("a &&\nb"), ["a &&\n", "b"]);
  });

  it("tells the command from its flags, strings, operators and comments", () => {
    assert.deepEqual(kinds("FOO=1 git commit -m \"x y\" | tail # why"), ["arg:FOO=1", "command:git", "arg:commit", "flag:-m", "string:\"x y\"", "op:|", "command:tail", "comment:# why"]);
    assert.deepEqual(kinds("for f in a; do rm $f; done").filter((k) => k.startsWith("command")), ["command:for", "command:do rm", "command:done"]);
  });

  it("never loses or changes a character, whatever the text", () => {
    const odd = ["", ";", "a;;b", "'open", '"open $(', "a \\", "\\", "))((", "<<EOF\nnever closed; x", "cat <<A <<B\n1\nA\n2\nB\nls", "a\n\n\nb\n", "2>", "|;&", "$", "ä & ü 🚀 'é'", "echo $((1<<2))\nls", "\t\n", "> >(tee x)"];
    const bits = ["a", " ", ";", "&", "|", "'", '"', "$(", ")", "(", "\\", "\n", "#", "<<EOF", "EOF", ">", "2", "-x", "ü"];
    let seed = 7;
    const next = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let i = 0; i < 4000; i++) odd.push(Array.from({ length: next(14) }, () => bits[next(bits.length)]).join(""));
    for (const s of odd) assert.equal(text(s).join(""), s, JSON.stringify(s));
  });
});
