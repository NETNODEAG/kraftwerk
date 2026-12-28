# The checks and the bugs behind them

Every past bug and regression of `kraftwerk`, `kraftwerk-cloud` and `kraftwerk-ios` that broke something (75, up to December 2026), and the check that stops it today. **68 are caught; 7 are not.**

How it is known, per bug:

- **R** the code from before the fix was brought back and the check failed on it, and passed after the fix (for a lint rule: fewer findings with the fix, in the file it changed)
- **M** the defect was put back into today's code and the check failed
- **C** by construction: the check does what broke (installs the package, runs every day), not replayed

A rule that is wrong at one place takes `// oxlint-disable-next-line kw/<rule> -- <why it holds here>`; the reason is required, and a comment that no longer silences anything fails.

## Lint and types: `npm run check`

| Check | Bugs |
| --- | --- |
| `kw/whole-file-writes` a file is replaced, not rewritten in place | 8c39708 R, dc17c78 R, 0c121c1 R, 7ed97e9 R |
| `kw/shared-load` two readers of a file that is not loaded yet share one load | 08726db R |
| `kw/record-reads` a record of the workspace is read through `readRecord()`, which follows no link out of it | the way of 2cc02ec, below |
| `kw/dot-git` | f78588a R, ebab76d R |
| `kw/no-sync-child` | a2832a8 R |
| `kw/stable-node-path` | 7bbcfa9 R |
| `kw/child-env` | 8220ab1 C, 15e42c4 R |
| `kw/child-error` | cc3216b R; cloud 4f9580f R |
| `kw/handled-void`, `kw/workspace-in-event` | 9ab9953 R, a95b82f R, 5c1d99c R |
| `kw/typed-path` | b5df4df R |
| `kw/socket-deadline` | 9453beb R |
| `kw/half-close` | cloud 651e874 R |
| `kw/page-headers` | 7c8d839 R |
| `kw/workspace-dirs` | 0423f9c R |
| `kw/trusted-html`, `kw/typed-api` and the `SafeHtml` type | 4fe15e5 R, 8c09dfb R, fcd0b6f M |
| cloud: `forwarded-headers`, `first-hop` | cloud 74287c8 R |
| `kw/no-fixed-sleep` a test waits for the thing, not for a while | b65228f R |
| `react/rules-of-hooks` | 10571c5 R |
| `tsc` over everything: the web UI, the tests, the published build | 0c82be3 R, b84de8e R; cloud 6adb0ad R |
| `lint/check.mjs` tracked files, the lock file, what git ignores | d95e7f4 R, b030d31 R, 8d2f597 C |
| cloud `lint/compose.mjs` the container has an init and limits | cloud a6f4c80 R |

## Tests that find new code by themselves

They ask the router, the schema or the database what there is. A new route, key or credential is in them without a change.

| Check | What it asks | Bugs |
| --- | --- | --- |
| `test/api/hostile-workspace.test.ts` | every GET route, in a workspace full of links and paths to a key outside; and none serves a file of it as a script | 2cc02ec R, 7645fd2 M |
| `test/api/callers.test.ts` | every route, as everybody who is not this machine | 612bf7c M, 1008a43 M, 8dfd8dc M, f4c809a M |
| `test/api/private-runs.test.ts` | every GET route, for a private run's words | aa78a11 M |
| `test/api/workspace-address-keys.test.ts` | every address in `kraftwerk.yml`: none may hear from this machine | 3a5d55a R |
| `e2e/hostile-content.spec.ts` | twelve pages of hostile text: nothing runs, nothing is sent, nothing is saved | 248ff03 M, 64c82e0 M, d228d5e M |
| `e2e/layout.spec.ts` | every main page, five screens, each section of a phone: every control can be reached | 88a841e R, 30ac32a M, d50a5c9 M, e7d5fcf M, 1d7336e M, 7585418 M, 025f891 R¹; cloud 8178565 R |
| cloud `test/access-ends.test.ts` | every kind of credential, after every way access ends | cloud 9660a21 M, dae9e14 M |
| `schema/chat-events.sample.json` | every event the apps decode; a new one does not compile without a sample | ios 5c1fa24 R, fb6c3fa R |

¹ On the old app, with a workflow opened in its phone column by hand; today's sweep opens the panels that column has now.

## The product as people get it

| Check | Bugs |
| --- | --- |
| `scripts/package-smoke.mjs` packs, installs and starts it on the oldest and the newest Node it promises | 0aab208 C |
| the test job, on Linux, without the web UI's own packages | a6ccbf3 C |
| cloud `scripts/daemon-smoke.mjs` the cloud with a released kraftwerk: join, relay, pair; a sandbox with its pod's environment | cloud 5871329 M, da492c6 C |
| cloud: the container is built and started in CI | cloud 665cfc9 C |

## Tests that pass by luck: `nightly.yml`

| Check | Bugs |
| --- | --- |
| `TEST_JITTER` random delays of file and git calls | 5c26594 R |
| `E2E_SLOW` answers that come late and in another order | f9648ea R, c4f6c69 R |
| `--test-force-exit` a leaked socket or child does not hang the run | 103fdf2 R, 2a59d65 R (a small copy of each) |
| every day | 8432b1f C |

## Not caught

| Bug | Why |
| --- | --- |
| 3a81ed3 a push that met another push | not reproduced here, before or after its fix |
| d8ac2f6 a test read a file before it was written | not reproduced here |
| cloud aac60f2 a test measured time on a busy machine | the busy nightly job may meet it; not shown |
| a55cd21 a chat could switch off the permission mode | its own test keeps it fixed; nothing general would have found it |
| cloud 3bde45e a second machine took the sandbox's place | same |
| cloud 7775b8f leftovers of broken pushes filled the quota | same; it took ten days of real use |
| cloud 3ce1a07 rules of the organisation model | decisions about who may do what, not a defect a check can know |

## When a bug is fixed

Ask what would have found it before anyone knew of it: a type, then a lint rule, then one of the sweeps above, then a test of its own. Put the code as it was into `plugin.test.mjs` (`invalid`), and a line into this file.
