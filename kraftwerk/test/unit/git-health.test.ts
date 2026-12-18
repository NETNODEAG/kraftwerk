import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { diagnoseGitError } from "../../src/core/git-health.js";
import { ignoreLineFor, movedCloudRemote } from "../../src/core/git.js";

describe("git sync health", () => {
  it("reads git's error output as a problem a person can act on", () => {
    const cases: [string, string][] = [
      ["fatal: could not read Username for 'https://srv.kraftwerk-cloud.netnode.cloud': terminal prompts disabled", "auth"],
      ["remote: HTTP Basic: Access denied\nfatal: Authentication failed for 'https://gitlab.com/x.git/'", "auth"],
      ["error: RPC failed; HTTP 413 curl 56 The requested URL returned error: 413\nsend-pack: unexpected disconnect", "too-large"],
      ["remote: fatal: pack exceeds maximum allowed size\nerror: remote unpack failed", "too-large"],
      ["remote: this workspace's repository is over its 500 MB — nothing more fits", "quota"],
      ["fatal: Unable to create '/x/.git/index.lock': File exists.", "locked"],
      ["The branch has diverged from its upstream. Merge or rebase it in a terminal.", "diverged"],
      ["fatal: unable to access 'https://kraftwerkai.cloud/git/ws_a.git/': Could not resolve host: kraftwerkai.cloud", "network"],
      ["remote: Repository not found.\nfatal: repository 'https://github.com/a/b.git/' not found", "not-found"],
    ];
    for (const [stderr, kind] of cases) assert.equal(diagnoseGitError(stderr).kind, kind, stderr);
  });

  it("points a cloud sign-in failure at the cloud settings, another provider's at its credentials", () => {
    const err = "fatal: could not read Username for 'https://kraftwerkai.cloud': terminal prompts disabled";
    assert.equal(diagnoseGitError(err, true).action, "cloud-settings");
    assert.match(diagnoseGitError(err, true).title, /kraftwerk cloud/);
    assert.equal(diagnoseGitError(err, false).action, undefined);
  });

  it("an unknown error keeps git's first line, without the fatal: prefix", () => {
    const p = diagnoseGitError("remote: \nfatal: something odd happened\nmore");
    assert.equal(p.kind, "unknown");
    assert.equal(p.title, "git failed: something odd happened");
  });

  it("moves a cloud repo on a former address or the web host to the API host, and nothing else", () => {
    assert.deepEqual(movedCloudRemote("https://srv.kraftwerk-cloud.netnode.cloud/git/ws_m65netnrf4.git"), {
      url: "https://api.kraftwerkai.cloud/git/ws_m65netnrf4.git",
      from: "srv.kraftwerk-cloud.netnode.cloud",
      to: "api.kraftwerkai.cloud",
    });
    assert.equal(movedCloudRemote("https://kraftwerkai.cloud/git/ws_a.git")?.url, "https://api.kraftwerkai.cloud/git/ws_a.git");
    assert.equal(movedCloudRemote("https://api.kraftwerkai.cloud/git/ws_a.git"), undefined);
    assert.equal(movedCloudRemote("https://u:p@srv.kraftwerk-cloud.netnode.cloud/git/ws_a.git"), undefined);
    assert.equal(movedCloudRemote("https://srv.kraftwerk-cloud.netnode.cloud/other/ws_a.git"), undefined);
    assert.equal(movedCloudRemote("https://github.com/git/ws_a.git"), undefined);
    assert.equal(movedCloudRemote("git@github.com:a/b.git"), undefined);
  });

  it("a path becomes an anchored .gitignore line that matches only itself", () => {
    assert.equal(ignoreLineFor("files/inbox/video.mp4"), "/files/inbox/video.mp4");
    assert.equal(ignoreLineFor("a/b[1]*?.zip"), "/a/b\\[1\\]\\*\\?.zip");
    assert.equal(ignoreLineFor("a/name "), "/a/name\\ ");
  });
});
