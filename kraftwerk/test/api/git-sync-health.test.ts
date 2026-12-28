import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { chmod, open, rm, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { makeProject, startServer, type Fixture, type RunningServer } from "../helpers/project.js";
import type { GitStatus } from "../../src/core/git.js";
import { quiet } from "../helpers/until.js";

/**
 * What the git screen says about kraftwerk sync's health: a failing push
 * with since-when and how often, a file too large to sync held back (and
 * ignored on a click), a crashed git's lock removed by itself. A bare repo
 * is the remote; its pre-receive hook refuses pushes while the test wants
 * them to fail. The timer runs every second.
 */
describe("git sync health", () => {
  let fx: Fixture;
  let srv: RunningServer;
  let remote: string;
  const sh = (cwd: string, ...args: string[]): string =>
    execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const status = async (): Promise<GitStatus> => (await fetch(srv.url + "/api/git?fresh=1")).json();
  const post = async (verb: string, body: unknown = {}): Promise<{ status: number; body: { ok?: boolean; error?: string; entry?: string } }> => {
    const r = await fetch(`${srv.url}/api/git/${verb}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: new URL(srv.url).origin },
      body: JSON.stringify(body),
    });
    return { status: r.status, body: await r.json() };
  };
  const until = async (what: string, done: () => boolean | Promise<boolean>, ms = 20_000): Promise<void> => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await done()) return;
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.fail(`timed out waiting for ${what}`);
  };
  const hook = (): string => path.join(remote, "hooks", "pre-receive");
  const remoteLog = (): string => {
    try {
      return sh(remote, "log", "--format=%s", "main");
    } catch {
      return "";
    }
  };

  before(async () => {
    fx = await makeProject("name: fixture\ngit:\n  interval: 1\n  autosync: sync\n");
    remote = path.join(path.dirname(fx.root), "remote.git");
    sh(path.dirname(fx.root), "init", "-q", "--bare", "-b", "main", "remote.git");
    fx.git("remote", "add", "origin", remote);
    srv = await startServer(fx);
    await until("the first round to reach the remote", () => remoteLog() !== "");
  });
  after(async () => {
    await srv.close();
    await fx.cleanup();
  });

  it("says since when and how often a push fails, and clears it when it works again", async () => {
    await writeFile(hook(), "#!/bin/sh\necho 'quota says no' >&2\nexit 1\n");
    await chmod(hook(), 0o755);
    await fx.write("knowledge/notes.md", "# notes\nrefused\n");
    await until("two failed rounds", async () => ((await status()).failures ?? 0) >= 2);
    const st = await status();
    assert.ok(st.problem, "a problem is named");
    assert.ok(st.failingSince, "since when");
    assert.ok(st.lastError?.includes("quota says no"), "git's own words stay available");
    assert.equal(st.ahead, 1);
    assert.ok(st.unpushedSince, "how long the work has waited");

    await rm(hook());
    await until("the push to go through", async () => {
      const s = await status();
      return s.ahead === 0 && !s.problem;
    });
    const ok = await status();
    assert.equal(ok.failingSince, undefined);
    assert.equal(ok.unpushedSince, undefined);
    assert.ok(remoteLog().includes("kraftwerk sync: knowledge/notes.md"));
  });

  it("holds back a file too large for kraftwerk sync and ignores it on a click", async () => {
    const big = path.join(fx.root, "knowledge", "video.mp4");
    const fh = await open(big, "w");
    await fh.truncate(51 * 1024 * 1024); // sparse: no 51 MB written
    await fh.close();
    await fx.write("knowledge/small.md", "# small\n");
    await until("the small file to be synced", () => remoteLog().includes("knowledge/small.md"));
    const st = await status();
    const held = st.files?.find((f) => f.path === "knowledge/video.mp4");
    assert.ok(held, "the big file is listed");
    assert.equal(held.tooLarge, true);
    assert.equal(held.syncable, false);
    assert.match(held.reason ?? "", /too large for kraftwerk sync \(51 MB/);
    assert.ok(!remoteLog().includes("video.mp4"), "never committed by itself");
    assert.equal((await post("commit", { paths: ["knowledge/video.mp4"], message: "by hand" })).status, 409, "nor by hand");

    const ignored = await post("ignore", { path: "knowledge/video.mp4" });
    assert.equal(ignored.status, 200, JSON.stringify(ignored.body));
    assert.equal(ignored.body.entry, "/knowledge/video.mp4");
    assert.match(readFileSync(path.join(fx.root, ".gitignore"), "utf8"), /^\/knowledge\/video\.mp4$/m);
    assert.equal((await status()).files?.some((f) => f.path === "knowledge/video.mp4"), false);
  });

  it("refuses to write a rule for anything but a listed untracked file", async () => {
    assert.equal((await post("ignore", { path: "knowledge/notes.md" })).status, 400, "tracked");
    assert.equal((await post("ignore", { path: "nowhere/at/all.md" })).status, 400, "not listed");
    assert.equal((await post("ignore", { path: "a\n*" })).status, 400, "a second rule smuggled in");
  });

  it("removes a crashed git's lock by itself and says so", async () => {
    const lock = path.join(fx.root, ".git", "index.lock");
    await writeFile(lock, "");
    const old = new Date(Date.now() - 60 * 60_000);
    await utimes(lock, old, old);
    await fx.write("knowledge/after-lock.md", "# after\n");
    await until("the lock to go and the file to sync", () => !existsSync(lock) && remoteLog().includes("knowledge/after-lock.md"));
    const st = await status();
    assert.ok(st.repairs?.some((r) => /index\.lock/.test(r.what)), "the repair is named");
  });

  it("leaves a fresh lock alone", async () => {
    const lock = path.join(fx.root, ".git", "index.lock");
    await writeFile(lock, "");
    await quiet(2_500, "a fresh lock is not removed");
    assert.ok(existsSync(lock), "a lock a running git may hold stays");
    await rm(lock);
  });
});
