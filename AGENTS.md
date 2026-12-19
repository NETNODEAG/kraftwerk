# kraftwerk: agent notes

Only rules the code cannot tell you and that cause damage when broken. `CLAUDE.md` has the test layout and publishing.
Add a rule the owner confirms in the same turn, as one short line. No tours of the code, no session stories.

## Ship

When asked to ship (or "release"), do the full cycle without asking:

1. In `kraftwerk/`: `npm run typecheck && npm test && npm run build:web && npm run test:e2e && npm run build`. A failing test stops the ship; never skip or delete it.
2. Bump `kraftwerk/package.json` (minor for features, patch for fixes), commit `Release X.Y.Z: <summary>` with only the change's files, push to `main`.
3. `gh release create vX.Y.Z --target main --title "vX.Y.Z" --notes "..."` triggers the publish. Never `npm publish` locally.
4. Wait on `gh run view <id> --json status,conclusion` until `completed` + `success` (`gh run watch` returns early).
5. `npm i -g @netnodeag/kraftwerk@X.Y.Z`, then `kraftwerk --version`.

- The publish build uses `tsconfig.build.json`, not the typecheck config.
- A test importing `web/src` writes `.js`; a web module with extensionless or React imports is loaded with `await import(pathVariable)` (`test/unit/machine-activity.test.ts`).
- The owner's daemon on 1980 may run from this checkout and picks up `kraftwerk/dist` and `kraftwerk/web/dist` on restart. On a feature branch never run `build`, `build:web` or plain `test:e2e`: use `npx vite build --outDir <scratch>/dist` and `KRAFTWERK_E2E_DIST`. If a branch build landed, rebuild `web/dist` from the same branch and tell the owner.

## Tests

- A new API route, CLI command or flag, or `kraftwerk.yml` key ships with a test in the same commit. Assert what a user sees.
- Never spawn docker or a coding agent from a test. Never run `npm test` and Playwright at the same time.
- Chromium only: no WebKit or Firefox runs, not before a release either (Lukas, 2026-12-13).
- Asked to "check tests": list the public surfaces, grep for their tests, fill gaps by risk, name the ones left open.

## Naming

- **agents** are the chat personas, never "team" or "member" ("team" is the humans). **Ralv** is the general chat.
- **repositories** / `repos` are git clones; **projects** are the goal folders under `kraftwerk-data/projects`. Never mix them.
- A workspace's `name:` is a free title, `slug:` its address. Never derive an address from the title.
- As a logo it is always "Kraftwerk AI".

## Architecture

- `src/core` (domain) never imports `src/server`; it calls `changed()`. `server.ts` holds no route logic.
- Routes are named `<domain>.<verb>`, return their result, take zod bodies. After a route change run `npm run gen:client`; removing or renaming one bumps `PROTOCOL_VERSION`.
- Clients use `src/client`; no screen fetches `/api` by hand. Live data goes over the one socket `/api/ws`.
- Workspace state is never module-global (`perWorkspace`). Whatever a workspace starts in the background stops in `hub.close`. Spawned processes get `workspaceEnv()`, never `process.env`.
- Never treat a busy daemon as stopped. Start and stop its workspaces with `hub.open`/`hub.close`, never a signal.
- ACP only through `src/acp.ts`, imported from `@agentclientprotocol/sdk/unstable`. Monaco only in `web/src/repo-editor.tsx`.

## Security

- The harness is the security layer: never auto-approve a permission, never keep a kraftwerk tool allowlist.
- `local` trust needs a loopback peer, a loopback Host and no forwarding headers. Relay requests are marked forwarded and need a device token (`test/api/relay.test.ts`).
- Where the network counts as this machine (a container, `KRAFTWERK_UI_TRUST_NETWORK=1`), a peer is `local` only under a name the server goes by (`namedAsOurs`); `KRAFTWERK_UI_REQUIRE_PAIRING=1` switches that off too (`test/unit/trust.test.ts`).
- A chat's settings are the model and the thinking depth, never the permission mode (`settingRefused`, `test/api/chat-config.test.ts`).
- A path that comes with a pull (the large-files manifest, a template's `css:`) is checked like a caller's: inside its root on disk, and never in a `.git` under any name.
- `MEMBER_FAMILIES` is an allow-list; a new route family is closed to members until named (`test/api/member-access.test.ts`).
- Standalone `kraftwerk ui` and test fixtures never talk to the cloud.
- No LAN mode: kraftwerk listens on loopback, devices come through the relay (Lukas, 2026-12-13).
- `script-src 'self'`: no inline scripts. Agent markdown goes through `safeHtml`. Paths joined onto a root use the `*Inside` helpers. Anything showing a private chat asks `hiddenChats`.

## UI

- Reuse the components in `web/src/ui/`; a new one only where none fits (Lukas, 2026-12-13).
- The daemon's own pages are screens of the web UI, never server-made HTML.
- One UI: expert mode adds depth inside the same components.

## Sibling repos

- `../kraftwerk-cloud` holds the cloud and the relay. Wire-protocol changes go into both repos together.
