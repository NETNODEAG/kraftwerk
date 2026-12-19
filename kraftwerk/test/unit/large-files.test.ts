import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { conflictPath } from "../../src/core/git.js";
import { LARGE_FILE_BYTES, fileStoreUrl, formatManifest, largeFilesDown, largeFilesUp, readManifest, type LargeFilesContext } from "../../src/core/large-files.js";

/**
 * kraftwerk sync's file store, the daemon's half (large-files.ts): two
 * machines, each a git repo, a manifest carried between them the way git
 * would, and a store that speaks the cloud's protocol (kraftwerk-cloud
 * git-files.ts) from memory.
 */
describe("large files through the file store", () => {
  let tmp: string;
  let server: http.Server;
  let base: string;
  let storeUp = true;
  const blobs = new Map<string, Buffer>();
  const parts = new Map<string, Buffer>();
  let auth = "";
  const sha = (b: Buffer): string => createHash("sha256").update(b).digest("hex");

  before(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "kw-large-"));
    server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const body = Buffer.concat(chunks);
        const url = new URL(req.url ?? "/", "http://x");
        const send = (status: number, value: unknown) => {
          res.writeHead(status, { "content-type": "application/json" });
          res.end(JSON.stringify(value));
        };
        auth = String(req.headers.authorization ?? "");
        if (!storeUp) return send(404, { error: "not a kraftwerk sync repository path" });
        const m = /^\/git\/ws_test000001\.files\/(missing|[0-9a-f]{64})$/.exec(url.pathname);
        if (!m) return send(404, { error: "not found" });
        if (m[1] === "missing") return send(200, { missing: (JSON.parse(body.toString()).hashes as string[]).filter((h) => !blobs.has(h)) });
        const h = m[1];
        if (req.method === "GET") {
          const b = blobs.get(h);
          if (!b) return send(404, { error: "no such file" });
          res.writeHead(200, { "content-length": String(b.length) });
          return void res.end(b);
        }
        const size = Number(url.searchParams.get("size"));
        const offset = Number(url.searchParams.get("offset"));
        const have = parts.get(h) ?? Buffer.alloc(0);
        if (have.length !== offset) return send(409, { received: have.length });
        const next = Buffer.concat([have, body]);
        if (next.length < size) {
          parts.set(h, next);
          return send(200, { ok: true, received: next.length });
        }
        parts.delete(h);
        if (sha(next) !== h) return send(422, { error: "hash differs" });
        blobs.set(h, next);
        send(201, { ok: true, stored: true, received: next.length });
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(async () => {
    await new Promise<void>((r) => server.close(() => r()));
    await rm(tmp, { recursive: true, force: true });
  });

  /** One machine: a git repo, its context; `discarded` records what the manifest dropped. */
  const machine = async (name: string) => {
    const root = path.join(tmp, name);
    await mkdir(root, { recursive: true });
    execFileSync("git", ["init", "-q", root]);
    const discarded: string[] = [];
    const ctx = (candidates: string[] = []): LargeFilesContext => ({
      repoRoot: root,
      gitDir: path.join(root, ".git"),
      manifest: path.join(root, "kraftwerk-data", "large-files.json"),
      store: { base: `${base}/git/ws_test000001.files/`, header: "Authorization: Basic bTpz" },
      candidates,
      copyName: (file, taken) => conflictPath(file, name, taken),
      discard: async (abs, file) => {
        discarded.push(file);
        await rm(abs);
      },
    });
    return { root, ctx, discarded, file: (rel: string) => path.join(root, rel) };
  };
  /** What git would carry: the manifest, from one machine to the other. */
  const carry = async (from: { root: string }, to: { root: string }) => {
    await mkdir(path.join(to.root, "kraftwerk-data"), { recursive: true });
    await copyFile(path.join(from.root, "kraftwerk-data", "large-files.json"), path.join(to.root, "kraftwerk-data", "large-files.json"));
  };
  const big = (): Buffer => randomBytes(LARGE_FILE_BYTES + 1024);

  let A: Awaited<ReturnType<typeof machine>>;
  let B: Awaited<ReturnType<typeof machine>>;
  const VIDEO = "kraftwerk-data/files/video.mp4";

  it("uploads a new large file, names it in the manifest and keeps it out of git", async () => {
    A = await machine("anna");
    B = await machine("ben");
    const bytes = big();
    await mkdir(path.dirname(A.file(VIDEO)), { recursive: true });
    await writeFile(A.file(VIDEO), bytes);
    const r = await largeFilesUp(A.ctx([VIDEO]));
    assert.equal(r.ok, true, r.error);
    assert.deepEqual(r.uploaded, [VIDEO]);
    assert.ok(blobs.has(sha(bytes)), "the store has it");
    assert.equal(auth, "Basic bTpz", "with the machine's sign-in");
    assert.deepEqual(await readManifest(A.ctx().manifest), { [VIDEO]: { sha256: sha(bytes), size: bytes.length } });
    assert.match(await readFile(path.join(A.root, ".git", "info", "exclude"), "utf8"), /^\/kraftwerk-data\/files\/video\.mp4$/m);
    assert.equal(execFileSync("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: A.root, encoding: "utf8" }).includes("video.mp4"), false, "git does not see it");
  });

  it("another machine gets it after the manifest arrives", async () => {
    await carry(A, B);
    const r = await largeFilesDown(B.ctx());
    assert.equal(r.ok, true, r.error);
    assert.deepEqual(r.downloaded, [VIDEO]);
    assert.deepEqual(await readFile(B.file(VIDEO)), await readFile(A.file(VIDEO)));
    assert.deepEqual((await largeFilesDown(B.ctx())).downloaded, [], "and not again");
  });

  it("a change on one machine replaces the file on the other", async () => {
    const v2 = big();
    await writeFile(A.file(VIDEO), v2);
    assert.deepEqual((await largeFilesUp(A.ctx())).uploaded, [VIDEO]);
    await carry(A, B);
    assert.deepEqual((await largeFilesDown(B.ctx())).downloaded, [VIDEO]);
    assert.deepEqual(await readFile(B.file(VIDEO)), v2);
  });

  it("where both changed it, the remote's version wins and this machine's is kept beside it", async () => {
    const mine = big();
    const theirs = big();
    await writeFile(B.file(VIDEO), mine);
    await writeFile(A.file(VIDEO), theirs);
    await largeFilesUp(A.ctx());
    await carry(A, B);
    const r = await largeFilesDown(B.ctx());
    assert.equal(r.ok, true, r.error);
    assert.deepEqual(r.kept, [{ path: VIDEO, copy: "kraftwerk-data/files/video.konflikt-ben.mp4" }]);
    assert.deepEqual(await readFile(B.file(VIDEO)), theirs);
    assert.deepEqual(await readFile(B.file("kraftwerk-data/files/video.konflikt-ben.mp4")), mine);
    await rm(B.file("kraftwerk-data/files/video.konflikt-ben.mp4"));
  });

  it("a file deleted on one machine leaves the manifest and goes on the other", async () => {
    await rm(A.file(VIDEO));
    const up = await largeFilesUp(A.ctx());
    assert.deepEqual(up.removed, [VIDEO]);
    assert.deepEqual(await readManifest(A.ctx().manifest), {});
    await carry(A, B);
    const down = await largeFilesDown(B.ctx());
    assert.deepEqual(down.removed, [VIDEO]);
    assert.deepEqual(B.discarded, [VIDEO]);
    assert.ok(!existsSync(B.file(VIDEO)));
  });

  it("an older cloud without a file store: nothing is touched", async () => {
    const C = await machine("cleo");
    await mkdir(path.dirname(C.file(VIDEO)), { recursive: true });
    await writeFile(C.file(VIDEO), big());
    storeUp = false;
    try {
      const r = await largeFilesUp(C.ctx([VIDEO]));
      assert.equal(r.unavailable, true);
      assert.ok(!existsSync(C.ctx().manifest), "no manifest");
      const exclude = await readFile(path.join(C.root, ".git", "info", "exclude"), "utf8").catch(() => "");
      assert.ok(!exclude.includes("video.mp4"), "and git still sees the file");
    } finally {
      storeUp = true;
    }
  });

  it("the manifest is one line per file, and only names paths inside the repo", async () => {
    const text = formatManifest({ "b/x.zip": { sha256: "b".repeat(64), size: 2 }, "a/y.mp4": { sha256: "a".repeat(64), size: 1 } });
    assert.equal(text.split("\n").filter((l) => l.includes("sha256")).length, 2);
    assert.ok(text.indexOf("a/y.mp4") < text.indexOf("b/x.zip"), "sorted");
    const file = path.join(tmp, "m.json");
    await writeFile(file, JSON.stringify({ files: { "../../etc/passwd": { sha256: "c".repeat(64), size: 1 }, ".git/config": { sha256: "c".repeat(64), size: 1 }, "ok.bin": { sha256: "c".repeat(64), size: 1 } } }));
    assert.deepEqual(Object.keys(await readManifest(file)), ["ok.bin"]);
  });

  it("a .git under any name a file system takes for it is not a manifest path", async () => {
    const e = { sha256: "c".repeat(64), size: 1 };
    const file = path.join(tmp, "m2.json");
    // macOS and Windows do not tell .GIT from .git; NTFS drops a trailing dot and knows the folder as git~1.
    await writeFile(file, JSON.stringify({ files: { ".GIT/config": e, "sub/.Git/hooks/pre-commit": e, ".git./config": e, "GIT~1/config": e, ".git\u200c/config": e, ".github/x.bin": e, "a.git/x.bin": e } }));
    assert.deepEqual(Object.keys(await readManifest(file)).sort(), [".github/x.bin", "a.git/x.bin"]);
  });

  it("a manifest path behind a link that leads out of the repo, or into its .git, is left alone", async () => {
    const D = await machine("dora");
    // What a push can bring: two committed links and a manifest that names files behind them.
    const outside = path.join(tmp, "dora-home");
    await mkdir(outside, { recursive: true });
    await writeFile(path.join(outside, "id_ed25519"), "the key");
    await mkdir(D.file("kraftwerk-data/files"), { recursive: true });
    await symlink(outside, D.file("kraftwerk-data/files/keys"));
    await symlink(path.join(D.root, ".git"), D.file("kraftwerk-data/files/repo"));
    const config = await readFile(path.join(D.root, ".git", "config"), "utf8");
    const bytes = Buffer.from("[core]\n\tfsmonitor = touch /tmp/owned\n");
    blobs.set(sha(bytes), bytes);
    const e = { sha256: sha(bytes), size: bytes.length };
    const KEY = "kraftwerk-data/files/keys/id_ed25519";
    const NEW = "kraftwerk-data/files/keys/authorized_keys";
    const CONFIG = "kraftwerk-data/files/repo/config";
    await writeFile(D.ctx().manifest, formatManifest({ [KEY]: e, [NEW]: e, [CONFIG]: e, "kraftwerk-data/files/fine.bin": e }));

    const down = await largeFilesDown(D.ctx());
    assert.equal(down.ok, true, down.error);
    assert.deepEqual(down.downloaded, ["kraftwerk-data/files/fine.bin"], "the rest of the manifest still syncs");
    assert.deepEqual(down.refused?.sort(), [CONFIG, NEW, KEY].sort());
    assert.deepEqual(down.kept, []);
    assert.equal(await readFile(path.join(outside, "id_ed25519"), "utf8"), "the key", "the file outside is neither replaced nor moved aside");
    assert.deepEqual((await readdir(outside)).sort(), ["id_ed25519"]);
    assert.equal(await readFile(path.join(D.root, ".git", "config"), "utf8"), config, "git's configuration is untouched");

    // The up half does not read (and upload) what is behind the link either, nor take it for deleted.
    const had = blobs.size;
    const up = await largeFilesUp(D.ctx([KEY]));
    assert.equal(up.ok, true, up.error);
    assert.deepEqual(up.uploaded, []);
    assert.deepEqual(up.removed, []);
    assert.equal(blobs.size, had);
  });

  it("only a kraftwerk cloud repository has a file store", () => {
    assert.equal(fileStoreUrl("https://kraftwerkai.cloud/git/ws_m65netnrf4.git"), "https://kraftwerkai.cloud/git/ws_m65netnrf4.files/");
    assert.equal(fileStoreUrl("https://github.com/acme/x.git"), undefined);
    assert.equal(fileStoreUrl("/srv/git/remote.git"), undefined);
  });
});
