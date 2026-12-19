import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type http from "node:http";
import os from "node:os";
import { trustOf, trustOptionsFor } from "../../src/server/trust.js";

/**
 * Who counts as this machine. A loopback peer alone is not enough: a page
 * in this machine's browser can point its own domain at 127.0.0.1 (DNS
 * rebinding — reachable whenever the server is bound to the network, where
 * any Host is served), and a reverse proxy on this machine connects from
 * loopback too. Only a loopback peer that addresses a loopback name and was
 * not forwarded is local; everyone else pairs.
 */
describe("trust", () => {
  const req = (peer: string, headers: Record<string, string>): http.IncomingMessage =>
    ({ socket: { remoteAddress: peer }, headers }) as unknown as http.IncomingMessage;
  const url = new URL("http://localhost/api/meta");
  const opts = { trustLoopback: true, trustNetwork: false };
  const kind = async (peer: string, headers: Record<string, string>, o = opts) => (await trustOf(req(peer, headers), url, o)).kind;

  it("this machine: a loopback peer addressing a loopback name", async () => {
    assert.equal(await kind("127.0.0.1", { host: "localhost:1981" }), "local");
    assert.equal(await kind("::1", { host: "[::1]:1981" }), "local");
    assert.equal(await kind("::ffff:127.0.0.1", { host: "127.0.0.1:1981" }), "local");
    assert.equal(await kind("127.0.0.1", { host: "kw.localhost:1981" }), "local");
  });

  it("not this machine: a rebound domain, a proxy's request, a network peer", async () => {
    assert.equal(await kind("127.0.0.1", { host: "evil.example:1981" }), "none", "DNS rebinding");
    assert.equal(await kind("127.0.0.1", { host: "localhost:1981", "x-forwarded-for": "203.0.113.9" }), "none", "a local reverse proxy");
    assert.equal(await kind("127.0.0.1", { host: "kw.example.com", "x-forwarded-host": "kw.example.com" }), "none");
    assert.equal(await kind("192.168.1.20", { host: "192.168.1.20:1981" }), "none", "a phone on the LAN");
  });

  it("requiring pairing trusts nobody; a container's network does", async () => {
    assert.equal(await kind("127.0.0.1", { host: "localhost:1981" }, { trustLoopback: false, trustNetwork: false }), "none");
    assert.equal(await kind("172.17.0.1", { host: `${os.hostname()}:1981` }, { trustLoopback: true, trustNetwork: true }), "local", "a compose service reached by its name");
  });

  /**
   * Where the network counts as this machine (a container behind its port mapping), the mapping keeps other
   * machines out — not a page in the host's own browser: it points its name at the published port and its
   * requests arrive from the container's gateway like everyone's. The Host is what tells them apart.
   */
  describe("a trusted network", () => {
    const net = { trustLoopback: true, trustNetwork: true };
    const gateway = "172.18.0.1";

    it("this machine: addressed by a loopback name, an IP address or its hostname", async () => {
      assert.equal(await kind(gateway, { host: "localhost:1981" }, net), "local", "the published port, as the compose file says to open it");
      assert.equal(await kind(gateway, { host: "notes.localhost:1981" }, net), "local");
      assert.equal(await kind(gateway, { host: "127.0.0.1:1981" }, net), "local");
      assert.equal(await kind(gateway, { host: "172.18.0.2:1981" }, net), "local");
      assert.equal(await kind(gateway, { host: "[fd00::2]:1981" }, net), "local");
      assert.equal(await kind(gateway, {}, net), "local", "no Host: not a browser");
    });

    it("not this machine: a page that pointed its own name at the published port", async () => {
      assert.equal(await kind(gateway, { host: "evil.example:1981", origin: "http://evil.example:1981" }, net), "none", "DNS rebinding");
      assert.equal(await kind(gateway, { host: "evil.example:1981", "x-forwarded-host": "localhost:1981", "x-forwarded-for": "127.0.0.1" }, net), "none", "the page may send any forwarding header: after the rebind its requests are same-origin");
      assert.equal(await kind(gateway, { host: "localhost.evil.example:1981" }, net), "none");
      assert.equal(await kind(gateway, { host: "127.0.0.1.evil.example" }, net), "none");
    });

    it("a reverse proxy's name counts once it is listed, a sandbox's public origin by itself", async () => {
      const proxied = { host: "kw.example.com", "x-forwarded-host": "kw.example.com", "x-forwarded-for": "203.0.113.9" };
      assert.equal(await kind(gateway, proxied, net), "none");
      const before = { ...process.env };
      try {
        process.env.KRAFTWERK_UI_ALLOWED_HOSTS = "kw.example.com, .team.example";
        assert.equal(await kind(gateway, proxied, net), "local");
        assert.equal(await kind(gateway, { host: "notes.team.example" }, net), "local");
        assert.equal(await kind(gateway, { host: "evil-team.example" }, net), "none");
        assert.equal(await kind(gateway, { host: "kw.example.com.evil.example" }, net), "none");
        delete process.env.KRAFTWERK_UI_ALLOWED_HOSTS;
        process.env.KRAFTWERK_PUBLIC_ORIGIN = "https://ab12.run.example";
        assert.equal(await kind(gateway, { host: "ab12.run.example" }, net), "local");
        assert.equal(await kind(gateway, { host: "cd34.run.example" }, net), "none");
      } finally {
        for (const k of ["KRAFTWERK_UI_ALLOWED_HOSTS", "KRAFTWERK_PUBLIC_ORIGIN"]) {
          if (before[k] === undefined) delete process.env[k];
          else process.env[k] = before[k];
        }
      }
    });

    it("KRAFTWERK_UI_REQUIRE_PAIRING=1 switches the network's trust off too, in a container as anywhere", () => {
      assert.deepEqual(trustOptionsFor({ inContainer: true, env: {} }), { trustLoopback: true, trustNetwork: true });
      assert.deepEqual(trustOptionsFor({ inContainer: false, env: {} }), { trustLoopback: true, trustNetwork: false });
      assert.deepEqual(trustOptionsFor({ inContainer: false, env: { KRAFTWERK_UI_TRUST_NETWORK: "1" } }), { trustLoopback: true, trustNetwork: true });
      assert.deepEqual(trustOptionsFor({ inContainer: true, env: { KRAFTWERK_UI_REQUIRE_PAIRING: "1" } }), { trustLoopback: false, trustNetwork: false });
      assert.deepEqual(trustOptionsFor({ inContainer: false, env: { KRAFTWERK_UI_TRUST_NETWORK: "1", KRAFTWERK_UI_REQUIRE_PAIRING: "1" } }), { trustLoopback: false, trustNetwork: false });
      assert.deepEqual(trustOptionsFor({ inContainer: true, env: {}, trustLoopback: false }), { trustLoopback: false, trustNetwork: true });
    });
  });
});
