/**
 * Loaded before every test file. A test sees the machine's environment, not the session's it was started from: an
 * agent's shell carries KRAFTWERK_* of the daemon it runs under (8220ab1: its supervisor was stopped from there), a
 * git hook carries GIT_DIR of the repo it runs for. KRAFTWERK_DIST is the runner's own word to the tests.
 */
for (const name of Object.keys(process.env)) if ((/^KRAFTWERK_/.test(name) && name !== "KRAFTWERK_DIST") || /^GIT_/.test(name) || name === "CLAUDECODE" || name === "FORCE_COLOR") delete process.env[name];

/**
 * TEST_JITTER=<ms>: every asynchronous file operation takes up to that much longer, at random (nightly.yml). A test
 * that takes "the request arrived" for "and the answer was written down" passes on a fast disk and fails a release
 * later (d8ac2f6, 3a81ed3, 5c26594): load alone did not bring those out in six runs, this does in one.
 */
if (process.env.TEST_JITTER) {
  const { promises: fs } = await import("node:fs");
  const { syncBuiltinESMExports } = await import("node:module");
  for (const name of ["writeFile", "appendFile", "rename", "mkdir", "readFile", "readdir", "stat", "rm"]) {
    const real = fs[name];
    fs[name] = async (...args) => {
      // oxlint-disable-next-line kw/no-fixed-sleep -- the delay is the point here
      await new Promise((r) => setTimeout(r, Math.random() * Number(process.env.TEST_JITTER ?? 0)));
      return real(...args);
    };
  }
  syncBuiltinESMExports();
  // …and git, which most of the rest waits for: a remote has the commit a moment before this side has noted it (3a81ed3).
  const { chmodSync, mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
  const { execFileSync } = await import("node:child_process");
  const { default: os } = await import("node:os");
  const { default: path } = await import("node:path");
  const git = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  const bin = mkdtempSync(path.join(os.tmpdir(), "kw-jitter-"));
  writeFileSync(path.join(bin, "git"), `#!/bin/sh\nsleep 0.$(( $(od -An -N1 -tu1 /dev/urandom) % 2 ))$(( $(od -An -N1 -tu1 /dev/urandom) % 10 ))\nexec "${git}" "$@"\n`);
  chmodSync(path.join(bin, "git"), 0o755);
  process.env.PATH = `${bin}:${process.env.PATH}`;
  process.on("exit", () => rmSync(bin, { recursive: true, force: true }));
}
