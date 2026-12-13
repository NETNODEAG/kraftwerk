import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { resolveWorkspace, slugFromFolder, workspaceSlug } from "../../src/config.js";

/**
 * kraftwerk.yml takes the keys it knows. `public:` and `tunnel:` (the Cloudflare Tunnel, removed in 0.65) were
 * ignored for a while so old files kept loading; that is over, they are unknown keys like any other.
 */
describe("kraftwerk.yml unknown keys", () => {
  let dir = "";
  before(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "kraftwerk-test-"));
  });
  after(() => rm(dir, { recursive: true, force: true }));

  it("a file with public: or tunnel: is refused, naming the key", async () => {
    await writeFile(path.join(dir, "kraftwerk.yml"), "name: old\npublic: https://kw.example.com\n");
    await assert.rejects(resolveWorkspace(dir), /unknown key "public"/);
    await writeFile(path.join(dir, "kraftwerk.yml"), "name: old\ntunnel:\n");
    await assert.rejects(resolveWorkspace(dir), /unknown key "tunnel"/);
    await writeFile(path.join(dir, "kraftwerk.yml"), "name: new\n");
    assert.deepEqual((await resolveWorkspace(dir)).config, { name: "new" });
  });

  it("so is any other unknown key", async () => {
    await writeFile(path.join(dir, "kraftwerk.yml"), "name: x\nfunnel: yes\n");
    await assert.rejects(resolveWorkspace(dir), /unknown key "funnel"/);
  });
});

/** The slug: the workspace's address on this machine — the folder name unless kraftwerk.yml says otherwise. */
describe("workspace slug", () => {
  let dir = "";
  before(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "kraftwerk-test-"));
  });
  after(() => rm(dir, { recursive: true, force: true }));

  it("makes a folder name into a DNS label", () => {
    assert.equal(slugFromFolder("Team Blau (2024)"), "team-blau-2024");
    assert.equal(slugFromFolder("Ünïcödé"), "unicode");
    assert.equal(slugFromFolder("---"), "workspace");
    assert.equal(slugFromFolder("a".repeat(80)).length, 63);
  });

  it("takes kraftwerk.yml slug over the folder name, and the name never", async () => {
    await writeFile(path.join(dir, "kraftwerk.yml"), "name: Team Blau\n");
    assert.equal(workspaceSlug(await resolveWorkspace(dir)), slugFromFolder(path.basename(dir)));
    await writeFile(path.join(dir, "kraftwerk.yml"), "name: Team Blau\nslug: blau\n");
    assert.equal(workspaceSlug(await resolveWorkspace(dir)), "blau");
  });

  it("refuses a slug that is not a DNS label", async () => {
    for (const bad of ["Blau", "-blau", "blau-", "blau_team", '"a b"']) {
      await writeFile(path.join(dir, "kraftwerk.yml"), `slug: ${bad}\n`);
      await assert.rejects(resolveWorkspace(dir), /slug must be lowercase/, bad);
    }
  });
});
