import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { apiRouter, routes } from "../../src/server/api/index.js";
import { trustOf, trustOptionsFor, type Trust } from "../../src/server/trust.js";
import { makeProject, startServer, type Fixture, type RunningServer } from "../helpers/project.js";

/**
 * Every route there is, asked as everybody who should not be let in. The routes come from the router: one written
 * tomorrow is asked too, and one that is to be open to strangers has to be named here. (1008a43, 8dfd8dc, 612bf7c,
 * f4c809a: each time one kind of caller had been taken for this machine, or not been thought of.)
 */
const FOR_EVERYONE = ["devices.pair", "protocol.get"];

const nobody: Trust = { kind: "none" };
const member: Trust = { kind: "member", member: { email: "mia@example.com", handle: "mia", role: "member" }, workspaceId: "ws_alpha00001", slug: "alpha" };

describe("every route, for every caller who is not this machine", () => {
  it("nobody in particular: only what is for everyone", () => {
    assert.deepEqual(routes.map((r) => r.name as string).filter((n) => !apiRouter.allowed(n, nobody)).sort(), FOR_EVERYONE);
  });

  it("signed in to a sandbox from outside: a member may what a remote member may, no more; nobody in particular nothing", () => {
    const names = routes.map((r) => r.name as string);
    const mayAs = (t: Trust) => names.filter((n) => !apiRouter.allowed(n, t));
    const from = (role?: string) => ({ kind: "local", outside: true, ...(role ? { user: { ...member.member, id: "u-1", role } } : {}) }) as unknown as Trust;
    for (const role of ["member", "billing", "a role nobody thought of", undefined]) assert.deepEqual(mayAs(from(role)), mayAs(member), `as ${role}`);
  });

  it("this machine is a loopback peer under a loopback name, or a trusted network under a name of ours; nothing else is", async () => {
    const peers = { loopback: ["127.0.0.1", "::1", "::ffff:127.0.0.1"], network: ["172.17.0.1", "192.168.1.20", "203.0.113.9"] };
    const hosts = { loopback: ["localhost:1980", "alpha.localhost", "127.0.0.1:1980", "[::1]:1980"], ip: ["192.168.1.5:1980"], foreign: ["evil.example", "localhost.evil.example", "127.0.0.1.evil.example:1980", "evil.localhost.example"] };
    const forwarded: Array<Record<string, string>> = [{}, { "x-forwarded-for": "127.0.0.1" }, { "x-forwarded-host": "localhost" }, { "x-forwarded-proto": "http" }, { forwarded: "for=127.0.0.1;host=localhost" }];
    for (const [setup, opts] of Object.entries({
      machine: trustOptionsFor({ inContainer: false, env: {} }),
      container: trustOptionsFor({ inContainer: true, env: {} }),
      network: trustOptionsFor({ inContainer: false, env: { KRAFTWERK_UI_TRUST_NETWORK: "1" } }),
      pairing: trustOptionsFor({ inContainer: true, env: { KRAFTWERK_UI_TRUST_NETWORK: "1", KRAFTWERK_UI_REQUIRE_PAIRING: "1" } }),
    }))
      for (const [where, addresses] of Object.entries(peers))
        for (const peer of addresses)
          for (const [name, list] of Object.entries(hosts))
            for (const host of list)
              for (const f of forwarded) {
                const req = { headers: { host, ...f }, socket: { remoteAddress: peer } } as unknown as http.IncomingMessage;
                const { kind } = await trustOf(req, new URL("http://x/"), opts);
                const direct = Object.keys(f).length === 0;
                const ours = setup !== "pairing" && (where === "loopback" ? name === "loopback" && direct : setup !== "machine" && name !== "foreign");
                assert.equal(kind, ours ? "local" : "none", `${setup}: ${peer} asks ${host} ${JSON.stringify(f)}`);
              }
  });

  describe("over HTTP", () => {
    let fx: Fixture;
    let srv: RunningServer;
    before(async () => {
      fx = await makeProject("name: fixture\ngit:\n  interval: 0\n");
      srv = await startServer(fx);
    });
    after(async () => {
      await srv?.close();
      await fx?.cleanup();
    });
    const ask = (method: string, p: string, headers: Record<string, string>) =>
      new Promise<number>((resolve, reject) => {
        const u = new URL(srv.url);
        const req = http.request({ host: u.hostname, port: u.port, path: p, method, headers: { ...headers, ...(method === "GET" ? {} : { "content-type": "application/json", "content-length": "2" }) } }, (res) => {
          resolve(res.statusCode ?? 0);
          res.destroy();
        });
        req.on("error", reject).end(method === "GET" ? undefined : "{}");
      });

    for (const [who, headers] of Object.entries<Record<string, string>>({
      "a page that points its own name here": { host: "evil.example", origin: "http://evil.example", "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors", "sec-fetch-dest": "empty" },
      "a page on another site": { origin: "https://evil.example", "sec-fetch-site": "cross-site", "sec-fetch-mode": "cors", "sec-fetch-dest": "empty" },
      "a page on another site, in a browser that says less": { origin: "https://evil.example" },
      "a program behind a proxy": { "x-forwarded-for": "203.0.113.9" },
    }))
      it(`${who} is refused everywhere`, async () => {
        const let_in: string[] = [];
        for (const r of routes) {
          // Were the door open, an update or a restart would go through it: those are asked above only.
          if (FOR_EVERYONE.includes(r.name) || (r.method !== "GET" && /^(update|server)\./.test(r.name))) continue;
          const p = r.path.replace(/:\w+/g, "x");
          const status = await ask(r.method, p, headers);
          if (![401, 403, 421].includes(status)) let_in.push(`${r.method} ${p}: ${status}`);
        }
        assert.deepEqual(let_in, []);
      });
  });
});
