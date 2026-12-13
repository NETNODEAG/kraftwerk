import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { IN_CONTAINER } from "../../src/server/bind.js";
import { cli } from "../helpers/cli.js";
import { makeProject, type Fixture } from "../helpers/project.js";

/**
 * `kraftwerk doctor` on the bind address. KRAFTWERK_UI_HOST is for a
 * container or a reverse proxy in front; on a person's machine a network
 * address puts plain http on the Wi-Fi (what `--lan` did until 2026-12-13),
 * so doctor warns. Loopback, or not set, is what a machine should have.
 * In a container the variable is what it is for, so this runs outside one.
 */
describe("kraftwerk doctor: KRAFTWERK_UI_HOST", { skip: IN_CONTAINER && "inside a container a network bind is expected" }, () => {
  let fx: Fixture;
  const doctor = (env: Record<string, string>) =>
    cli(fx.root, fx.home, ["doctor"], { env: { PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin`, KRAFTWERK_UI_HOST: "", KUBERNETES_SERVICE_HOST: "", ...env } });

  before(async () => {
    fx = await makeProject();
  });
  after(() => fx.cleanup());

  it("warns when it puts this machine on the network", async () => {
    const r = await doctor({ KRAFTWERK_UI_HOST: "0.0.0.0" });
    assert.match(r.stdout, /⚠ KRAFTWERK_UI_HOST=0\.0\.0\.0 in this shell — a kraftwerk started from here puts plain http on the network.*meant for a container or a reverse proxy/);
    assert.match(r.stdout, /`kraftwerk remote on`/);
  });

  it("says nothing about it in a Kubernetes sandbox, where the variable is what reaches the UI", async () => {
    const r = await doctor({ KRAFTWERK_UI_HOST: "0.0.0.0", KUBERNETES_SERVICE_HOST: "10.0.0.1" });
    assert.doesNotMatch(r.stdout, /KRAFTWERK_UI_HOST/);
  });

  it("says nothing about it on loopback or when it is not set", async () => {
    for (const host of ["", "127.0.0.1", "localhost"]) {
      const r = await doctor({ KRAFTWERK_UI_HOST: host });
      assert.doesNotMatch(r.stdout, /KRAFTWERK_UI_HOST/, `KRAFTWERK_UI_HOST="${host}"`);
      assert.match(r.stdout, /paired device/, "the devices section ran");
    }
  });
});
