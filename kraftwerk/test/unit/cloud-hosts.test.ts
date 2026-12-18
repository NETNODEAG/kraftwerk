import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { CLOUD_DEFAULT_URL, CLOUD_DEFAULT_WEB_URL, cloudOrigin, cloudWebUrl, isDefaultCloudUrl, sameCloud } from "../../src/config.js";
import { claimUrlFor, onWebHost } from "../../src/core/cloud.js";
import { joinCloudUrl } from "../../src/server/join.js";

/**
 * The cloud's two hosts: machines talk to the API host, browsers go to the web host. The web host and
 * the former address (srv.kraftwerk-cloud.netnode.cloud) are the same cloud.
 */
const FORMER = "https://srv.kraftwerk-cloud.netnode.cloud";

describe("cloud hosts", () => {
  it("machines use the API host, whichever address of the default cloud they stored", () => {
    assert.equal(CLOUD_DEFAULT_URL, "https://api.kraftwerkai.cloud");
    for (const u of [FORMER, `${FORMER}/`, CLOUD_DEFAULT_WEB_URL, "https://KRAFTWERKAI.cloud/", CLOUD_DEFAULT_URL]) assert.equal(cloudOrigin(u), CLOUD_DEFAULT_URL, u);
    assert.equal(cloudOrigin("http://localhost:1991/"), "http://localhost:1991");
  });

  it("browsers go to the web host; another cloud's api.<domain> is <domain>", () => {
    for (const u of [CLOUD_DEFAULT_URL, `${CLOUD_DEFAULT_URL}/`, FORMER, CLOUD_DEFAULT_WEB_URL]) assert.equal(cloudWebUrl(u), CLOUD_DEFAULT_WEB_URL, u);
    assert.equal(cloudWebUrl("https://api.example.com"), "https://example.com");
    assert.equal(cloudWebUrl("http://localhost:1991"), "http://localhost:1991");
    assert.equal(cloudWebUrl("https://api.localhost"), "https://api.localhost");
  });

  it("knows the default cloud by any of its addresses, and one cloud by both its hosts", () => {
    for (const u of [CLOUD_DEFAULT_URL, CLOUD_DEFAULT_WEB_URL, FORMER]) assert.ok(isDefaultCloudUrl(u), u);
    assert.ok(!isDefaultCloudUrl("https://example.com"));
    assert.ok(!isDefaultCloudUrl(undefined));
    assert.ok(sameCloud(FORMER, CLOUD_DEFAULT_URL));
    assert.ok(sameCloud("https://api.example.com", "https://example.com"));
    assert.ok(!sameCloud(CLOUD_DEFAULT_URL, "https://example.com"));
  });

  it("claim and invite links are for people: on the web host", () => {
    assert.equal(claimUrlFor(CLOUD_DEFAULT_URL, "AB CD"), "https://kraftwerkai.cloud/claim/AB%20CD");
    assert.equal(claimUrlFor(CLOUD_DEFAULT_URL, null), null);
    assert.equal(onWebHost("https://api.kraftwerkai.cloud/join/XKQ7-2MPD-HH3A", CLOUD_DEFAULT_URL), "https://kraftwerkai.cloud/join/XKQ7-2MPD-HH3A");
    assert.equal(onWebHost(`${FORMER}/join/X?y=1`, CLOUD_DEFAULT_URL), "https://kraftwerkai.cloud/join/X?y=1");
    assert.equal(onWebHost("https://elsewhere.example/join/X", CLOUD_DEFAULT_URL), "https://elsewhere.example/join/X");
  });

  it("a join link's web host is the machine's address for that cloud", () => {
    assert.equal(joinCloudUrl(CLOUD_DEFAULT_WEB_URL, null), CLOUD_DEFAULT_URL);
    assert.equal(joinCloudUrl(CLOUD_DEFAULT_WEB_URL, CLOUD_DEFAULT_URL), CLOUD_DEFAULT_URL);
    assert.equal(joinCloudUrl("https://example.com", "https://api.example.com"), "https://api.example.com");
    assert.equal(joinCloudUrl("https://example.com", CLOUD_DEFAULT_URL), "https://example.com");
  });
});
