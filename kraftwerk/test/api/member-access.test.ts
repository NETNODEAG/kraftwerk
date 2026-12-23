import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { apiRouter, routes } from "../../src/server/api/index.js";
import { createRouter, route, type Route } from "../../src/server/api/router.js";
import type { Trust } from "../../src/server/trust.js";

/**
 * What a remote member (one workspace, over the relay) may call. The router
 * names the route families that are open to a member; every other family is
 * the machine's own business and refused. The refused routes are pinned
 * here: a route in a new family is closed until its family is named in
 * router.ts (MEMBER_FAMILIES), and either way this list says so.
 */
const member: Trust = { kind: "member", member: { email: "mia@example.com", handle: "mia", role: "member" }, workspaceId: "ws_alpha00001", slug: "alpha" };

const REFUSED = [
  "cloud.invite",
  "cloud.join",
  "cloud.set",
  "cloud.status",
  "cloud.sync",
  "cloud.unlink",
  "devices.code",
  "devices.dropPush",
  "devices.list",
  "devices.relay",
  "devices.revoke",
  "devices.setPush",
  "devices.setRelay",
  "files.copy",
  "harnesses.list",
  "harnesses.removeCredential",
  "harnesses.setCredential",
  "hub.activity",
  "hub.close",
  "hub.create",
  "hub.doctor",
  "hub.known",
  "hub.list",
  "hub.log",
  "hub.open",
  "hub.repair",
  "identity.get",
  "server.restart",
  "settings.get",
  "settings.save",
  "terminal.close",
  "terminal.input",
  "terminal.list",
  "terminal.open",
  "terminal.resize",
  "trash.empty",
  "trash.list",
  "trash.purge",
  "trash.restore",
  "update.check",
  "update.start",
  "update.status",
  "workspace.cloud.get",
  "workspace.cloud.set",
  "workspace.people",
  "workspaces.cloud",
  "workspaces.forget",
  "workspaces.list",
  "workspaces.start",
  "workspaces.stop",
];

describe("member access: closed unless a route's family is open to members", () => {
  it("refuses a member exactly the machine's routes", () => {
    const refused = routes
      .map((r) => r.name as string)
      .filter((name) => apiRouter.allowed(name, member))
      .sort();
    assert.deepEqual(refused, REFUSED);
    for (const name of refused) assert.equal(apiRouter.allowed(name, member)?.status, 403, name);
  });

  it("a route of a family nobody opened is refused, whatever its access says", () => {
    const made = createRouter([
      route({ name: "vault.read", method: "GET", path: "/api/vault", summary: "a new family" }, async () => ({})),
      route({ name: "chats.somethingNew", method: "GET", path: "/api/chats/new-thing", summary: "a new route of an open family" }, async () => ({})),
      route({ name: "chats.onlyHere", method: "GET", path: "/api/chats/only-here", summary: "a local route of an open family", access: "local" }, async () => ({})),
      route({ name: "vault.hello", method: "GET", path: "/api/vault/hello", summary: "a public route", access: "public" }, async () => ({})),
    ] as readonly Route[]);
    assert.equal(made.allowed("vault.read", member)?.status, 403, "a new family is closed to members");
    assert.match(made.allowed("vault.read", member)?.error ?? "", /member/);
    assert.equal(made.allowed("chats.somethingNew", member), undefined, "an open family's new route is open");
    assert.equal(made.allowed("chats.onlyHere", member)?.status, 403, "local stays local");
    assert.equal(made.allowed("vault.hello", member), undefined, "public is everyone's");
    // The machine itself and a paired device are not members: nothing changes for them.
    assert.equal(made.allowed("vault.read", { kind: "local" }), undefined);
    assert.equal(made.allowed("vault.read", { kind: "none" })?.status, 401);
  });
});
