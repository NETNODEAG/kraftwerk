# Kraftwerk

**Agentic workspace.** Kraftwerk is an open-source agentic workspace where
humans and persistent AI coworkers work on real tasks together. Agents,
knowledge, skills and workflows belong to the team, not to the person who
happened to set them up, and every result is checked before anyone relies on
it.

```bash
npm install -g @netnodeag/kraftwerk    # once per machine

cd your-project                        # any folder: a repo, a team folder, an empty one
kraftwerk init                         # make it a workspace: kraftwerk.yml + kraftwerk-data/
kraftwerk doctor                       # check that the agents (Claude Code, Codex, Pi) are there
kraftwerk ui                           # start it, then open http://localhost:1981
```

Needs Node 22.22+ (or 24.15+) and at least one agent harness (Claude Code, Codex, or Pi).
[Start and use kraftwerk](#start-and-use-kraftwerk) explains the ways to
run it (one workspace, several at once, from your phone);
[Install](#install) has the details, and the way to run it with Docker on
a machine without Node.

**Why teams need it.** AI work today lives in individual silos. Personal
prompts, Claude Code sessions, one-off scripts. What one person figures out
stays with that person. Kraftwerk gives a team one place where that work
becomes shared practice.

- **Shared Agentic Workspace.** Prompts, sessions and scripts turn into
  workflows, skills and knowledge that everyone can see, use and improve.
- **Persistent AI Coworkers.** Agents have a name, a role, a memory and
  standing orders. They keep the knowledge they work with current, and every
  conversation continues where the last one ended.
- **Combine agentic workflows with deterministic workflows.** Every agent step
  has to pass a check that reads the actual files before the work moves on.
  Each run leaves a trace of what happened, how long it took and what it cost.
- **RSI (Recursive Self-Improvement).** By default, all system components are
  built around self-improving.

**What's in the workspace.**

- **Agents.** Persistent AI coworkers, each with its own identity, memory
  and standing orders, running on Claude Code, Codex, Pi, and others.
- **Knowledge.** Shared organisational and project context, browsed like a
  wiki, edited with autosave, verified by humans, exportable as PDF.
- **Skills.** Reusable capabilities and ways of working.
- **Workflows.** Repeatable multi-step processes.
- **Verification.** Gates that check the work against the files on disk.
- **Inspector.** The web UI that brings it all together.

This README is the reference for the framework and CLI. For the overview,
start at the [project README](https://github.com/NETNODEAG/kraftwerk#readme).

## Start and use kraftwerk

A **workspace** is a folder with a `kraftwerk.yml`: its agents, knowledge,
workflows, projects and chats live in it (under `kraftwerk-data/`), and git
can share it with your team. `kraftwerk init` makes any folder one.
kraftwerk is then used in the browser, the **inspector**, which a kraftwerk
process serves from your machine. There are three ways to run that process.

**One workspace: `kraftwerk ui`.** In the workspace folder, `kraftwerk ui`
starts a server for it and prints the address, `http://localhost:1981`
(`port:` in kraftwerk.yml, or `--port`, sets another). It runs in the
foreground; Ctrl-C stops it. That is all most people need.

**Several workspaces: `kraftwerk daemon`.** With more than one workspace,
run one kraftwerk for all of them instead of a server and a port each.
Start the daemon once and leave it running, or let your Mac start it at
login:

```bash
kraftwerk daemon                       # the machine's kraftwerk, on http://localhost:1980
kraftwerk daemon start                 # or in the background (`kraftwerk daemon -d`)
kraftwerk daemon install               # or: start it at login from now on (macOS; `uninstall` undoes it)

kraftwerk daemon status                # does it run? pid, uptime, version, workspaces, remote access
kraftwerk daemon logs -f               # what it says (a daemon in the background writes ~/.kraftwerk/logs/daemon.log)
kraftwerk daemon restart               # relaunch it with the current install; `daemon stop` stops it

cd ~/work/team-blau && kraftwerk ui    # opens this workspace in the daemon:
                                       #   http://team-blau.localhost:1980
cd ~/work/relaunch && kraftwerk ui     #   http://relaunch.localhost:1980
kraftwerk workspaces                   # every workspace on this machine, running or not
kraftwerk workspaces stop team-blau    # close one; the daemon and the others keep running
```

Each workspace is addressed by its **slug**: the folder name, or `slug:` in
kraftwerk.yml (the `name:` is only the title and can change freely).
Browsers resolve `<slug>.localhost` to your machine by themselves, so there
is nothing to set up, and each workspace keeps its own browser origin.
Where a host name per workspace is not possible, `http://localhost:1980/w/<slug>/`
reaches the same workspace. A workspace is a folder. It is **running** while the daemon serves it:
then it has its address, its routines fire and its git sync runs. One that
is **not running** has none of that until you start it — `kraftwerk ui` in
its folder, the way in, or the workspace menu. The daemon serves the
workspaces you started, not every one it knows, and starts them again
after a restart. The address of one that is not running shows a screen that
says so, with a button that starts it (on this machine; anyone else is told
only that nothing runs there).

`http://localhost:1980` is the way in, also at
`http://kraftwerk.localhost:1980` (a workspace whose slug is `kraftwerk`
takes that name over while it is open). It is a screen of the same web UI
as a workspace's: a search over a small dashboard.

- **Search**: start typing anywhere on the page, or ⌘K. It is the ⌘K
  palette of a workspace: a few letters find workspaces, agents and projects
  across all of them, grouped by workspace. Enter opens the hit in a new
  tab, so the page stays open to come back to, and starts its workspace
  first when that is stopped.
- **Counters**: chats at work, what waits for you, what failed, workspaces
  running. Click one (or alt+1…4) and the lists below show only that; the
  workspaces counter shows everything again. "Waiting" counts this week's;
  older ones are named beside it.
- **Workspaces**, each with what goes on in it: those at work first, then
  those that need you, then the most recent. Those not running are
  folded into one line. A badge, the arrow on a row or → narrows the lists
  to that workspace.
- **Needs you**: everything that waits or failed, whatever its age. An
  approval or a question leads, because an agent is stopped on it; the
  same thing failing repeatedly is one row with a count; what is older
  than a week sits behind a fold. You deal with it there: answer an
  approval with the agent's own choices, put a failure away or have a chat
  diagnose it. A task in review or a routine without a runner can be put
  away in this browser until it changes.
- **Everything**, the main column: recent work of every running workspace
  in one list by day — chats (each with the line its agent ended on),
  workflow runs and projects — with the workspace and when on the right.
  Above it a switch for the kind (All, Chats, Runs, Projects), a workspace
  select and a filter. Chats of one name (a routine's runs) are one row
  with a count; "New" marks a chat or run that moved since you last looked
  and that you have not opened from here. A click on a row's workspace
  narrows the list to it.

On this machine's own browser the top bar also has the doctor and
**New workspace**, and names the version that runs. A paired phone or
laptop sees the open workspaces, without their folders; a browser that is
not paired yet gets the pairing screen only.

**New workspace** (in the top bar, or `/#new`) asks for a name and a
folder. A new folder is created with what `kraftwerk init` writes; a folder
that already is a workspace is started as it is. Either way it runs in the
daemon from then on, at the address its folder name gives it.

**Doctor** (`/doctor`, on this machine only)
is the daemon looking at itself, in four tabs (`/doctor#/workspaces` opens one). **Health**: four cards
say how it is, which version runs, how many workspaces run and how long it
has been up; below them what needs a look, with what to do about it (the
checks that passed stay folded). **Workspaces**: every workspace it knows
— running (in the daemon, or on a server of its own) or not, whether
kraftwerk cloud lists it now, where its git remote is (kraftwerk sync, or a
provider of your own), its chats, when it was last active and how fast it
answers — with a filter, and a
button that starts or stops each one. **Daemon**: its details by group —
process, code and the `kraftwerk` a shell would start, runtime, who starts
it again, the cloud. **Log**: the daemon log, followed as it is written,
with a line filter; scrolling up pauses the following. "Copy report" gives
it all as text. `GET /api/hub/doctor` answers the same as JSON,
`GET /api/hub/log?from=<byte>` what the log gained since.

With nothing focused, the arrow keys move through a column, Tab moves them
to the other one, → narrows the right one to the workspace and ← comes back,
Enter opens and Esc steps back out. The page scrolls as one, with the
search and the workspaces staying in view.

It reads the open workspaces again every few seconds.
A workspace with a `port:` of its own is served there too, so old links
keep working. The daemon remembers what was open and opens it again when it
starts (after a reboot or an update). Each workspace still runs on its own
inside it, with its own `.env`, routines, git sync and chats. The
workspace menu in the header switches between them, and starts a stopped
one right in the daemon. The Kraftwerk desktop app starts the daemon for
you when it opens.
`kraftwerk ui` hands the workspace to the daemon whenever one is running;
`kraftwerk ui --standalone` starts a server of its own anyway.

**From your phone or another computer**, on the same Wi-Fi or anywhere
else, with no port opened. Kraftwerk listens on this machine only; a device
comes in through the relay:

1. `kraftwerk remote on` (or settings → devices → *reach this machine from
   anywhere*). The daemon connects to the kraftwerk relay.
2. `kraftwerk remote pair`, or settings → devices → pair a device, which shows
   a QR code. Open the link (scan the code) on the phone and tap *Pair*.

The phone runs the same web UI, end to end encrypted through the relay, and
the workspace menu switches between your workspaces. One pairing covers all
of them (see [Inspector on your phone](#inspector-on-your-phone-paired-devices)
and [From anywhere: the relay](#from-anywhere-the-relay)).

**What to do first in the inspector.** Talk to **Ralv**, the workspace's
general chat, in plain words: it knows what is in the workspace and helps
set up the rest. From there:

- **Agents** are persistent coworkers with a role, a memory and routines.
  Open one and chat with it; its sessions continue where they ended.
- **Projects** gather a goal, a brief and links; every chat in a project
  starts with that context.
- **Contacts, places and events** are the workspace's records of who, where
  and when — one Markdown file each, referenced anywhere as `contact:<slug>`,
  `place:<slug>`, `event:<slug>`.
- **Workflows** are repeatable processes with checked results; run one from
  its page or with `kraftwerk run <workflow> "<request>"`.
- **Knowledge** is the shared, human-verified context agents read.

Everything you see in the inspector is files in the workspace folder, so
the CLI (`kraftwerk --help`) and git work on the same things.

## Under the hood

Deterministic workflow-as-code over headless agent harnesses, in the spirit of
[super-simple-software-factory](https://github.com/disler/super-simple-software-factory).
Code owns the control flow, agents work inside bounded phases. "Agent
proposes, code disposes."

Nothing binds to an SDK. Every agent phase spawns one short-lived CLI process
on the agent's harness, then judges the result afterwards against a typed JSON
envelope and file gates. Failed checks are corrected in the same session,
never by a cold restart. Every run leaves a `trace.jsonl` event log and ends
with a time, token and cost summary table.

## Install

You need Node 22.22 or newer (24.15 or newer on 24) and at least one agent harness on your PATH: Claude
Code (`claude`), Codex (`codex`), or Pi (`pi`). See [Harnesses](#harnesses)
for how to get them. `kraftwerk doctor` checks for all of it and names
whatever is missing. It also lists what older versions left behind: a
workspace still served by an older kraftwerk (relaunch it), several
`kraftwerk` installs on your PATH at different versions, runs in the
old location. Those are notes, never failures, and doctor changes
nothing.

Install it globally to get the `kraftwerk` command in every project:

```bash
npm install -g @netnodeag/kraftwerk
kraftwerk --version
```

Without installing, every command works prefixed with `npx`, at the cost of a
download per call:

```bash
npx @netnodeag/kraftwerk --version
```

Without Node on the machine, kraftwerk runs with Docker from one compose
file. The image brings the agent harnesses with it. See
[Inspector in a container](#inspector-in-a-container):

```bash
mkdir kraftwerk && cd kraftwerk
curl -fsSL https://raw.githubusercontent.com/NETNODEAG/kraftwerk/main/docker/docker-compose.yml -o docker-compose.yml
curl -fsSL https://raw.githubusercontent.com/NETNODEAG/kraftwerk/main/docker/.env.example -o .env

docker compose up -d                  # then open http://localhost:1981
```

Upgrading is the same command with `@latest`, or "check for updates" in the
inspector's info popover: a newer version gets an "update now" that runs the
install through the server (`POST /api/update`, output in the popover,
`GET /api/update` for its state) with the npm that belongs to the Node the
inspector runs on. It is refused inside a container (rebuild the image) and
when the global folder is not writable by the inspector's user (a system
Node that needs sudo) — then the command is shown to run by hand. A running
inspector serves the version it started with and offers a relaunch once a
newer version is on disk, right after "update now" or after a manual install.
A tab that was open while kraftwerk was relaunched from elsewhere (another
tab, `kraftwerk daemon restart`) still runs the old UI: it shows "updated —
reload" in the top bar as soon as its connection is back.

```bash
npm install -g @netnodeag/kraftwerk@latest
kraftwerk workspaces               # every workspace on this machine, running or not
```

## Consume

Any repo with workflow folders under `workflows/` (or `src/workflows/`) is
already a complete consumer. No package.json, no local dependency, YAML
workflows only:

```bash
cd your-project
kraftwerk init                     # scaffold kraftwerk.yml + kraftwerk-data/ (workflow, agent, knowledge)
kraftwerk doctor                   # preflight: harness CLIs, docker, workflows, declared env vars, legacy leftovers
kraftwerk run hello "Was ist kraftwerk?"
kraftwerk ui                       # inspector on http://localhost:1981 (see Start and use kraftwerk)
```

The same without a global install:

```bash
npx @netnodeag/kraftwerk init
npx @netnodeag/kraftwerk run hello "Was ist kraftwerk?"
npx @netnodeag/kraftwerk ui
```

Your own workflows are just more folders under `workflows/`, each a
`workflow.yml` plus prompt files, discovered automatically (see
[YAML workflows](#yaml-workflows)). Or let a coding agent build one.
`npx @netnodeag/kraftwerk create "<what it should do>"` prints a
self-contained brief that Claude Code or Codex follows end to end.

For a local checkout or a programmatic consumer with TS workflows, custom
gates and approval loops, add the dependency. The `kraftwerk` alias keeps
imports short:

```jsonc
// package.json of your workflow project
"dependencies": { "kraftwerk": "file:../kraftwerk" }   // or: "npm:@netnodeag/kraftwerk"
```

```ts
import { defineAgent, Run, runCli, fileNonEmpty, envelopeContract } from "kraftwerk";
```

## The kraftwerk CLI

The CLI ships with the package. Use `kraftwerk …` after a global install, or
`npx @netnodeag/kraftwerk …` anywhere without one. `npm link` in a dev
checkout also gives you the bare command. Workflows are auto-discovered under
`src/workflows/` (or `workflows/`), meaning every folder with a `workflow.yml`
and every top-level `.yml` file. Every command works from any subdirectory,
because the CLI walks up to the project root, marked by `kraftwerk.yml`, a
workflows root, or `.git`.

```bash
kraftwerk init                          # make this repo a consumer: kraftwerk.yml, workflows/, example
kraftwerk list                          # table: workflows, steps, agents (with harness/model); --json
kraftwerk run tagline "https://..."     # run; --yes, --verbose
kraftwerk run                           # interactive: pick workflow, type the request
kraftwerk run --detach maintenance "…"  # long run: returns at once with the run id, gates auto-confirmed
kraftwerk runs wait <run-id>            # exit 0 ok, 3 failed, 4 still running after --timeout (default 540 s) — ask again
kraftwerk runs                          # past runs from output/*/trace.jsonl; runs show <id> for detail
kraftwerk knowledge                     # Knowledge: OKF bundles (list/get/put/verify/search/...)
kraftwerk ui                            # start this workspace: http://localhost:1981 (or open it in the daemon); --port, --standalone
kraftwerk daemon                        # one kraftwerk for every open workspace: http://<slug>.localhost:1980; --port
kraftwerk daemon install                # start the daemon at login (macOS LaunchAgent); --port; `daemon uninstall` removes it
kraftwerk daemon status                 # whether it runs (exit 3 when not; --json); daemon start|stop|restart; daemon logs [-n N] [-f]
kraftwerk workspaces                    # every workspace on this machine; workspaces start|stop|forget <ref>
kraftwerk devices                       # paired devices (a phone, another computer); devices pair|revoke
kraftwerk remote on|off|pair            # reach this machine from anywhere through the relay, end to end encrypted
kraftwerk projects                      # goal-scoped project folders; projects create|show|link|log|remove
kraftwerk boards|tasks                  # task boards per project or workspace; tasks create|show|move|assign|log|pick|remove
kraftwerk presentations                 # slide decks (HTML slides, themes, PPTX/PDF/HTML export) per project or workspace; show|create|check|render|remove|templates
kraftwerk whiteboards                   # free canvases of sticky notes, shapes and arrows per project or workspace; show|create|add|check|render|remove
kraftwerk contacts|places|events        # who, where and when, one Markdown file each; … show|create|set|remove, events --from/--to
kraftwerk ref <kind:slug>               # resolve a reference (contact:anna-meier, project:relaunch, …); --file <md> resolves every one in a file
kraftwerk trash                         # what was deleted; trash restore|purge <id>, trash empty
kraftwerk journal <agent> ["<entry>"]   # an agent's memory across sessions: print it, add a line (--kind)
kraftwerk doctor                        # preflight: harness CLIs, docker, workflows, declared env vars, legacy leftovers
kraftwerk validate                      # all discovered: schema + semantics + files, exit 1 on failure
kraftwerk validate src/workflows/pitch  # specific paths
kraftwerk create "was der Workflow tun soll"   # for LLM agents: prints a build brief
kraftwerk runner build                  # build the Docker sandbox image (once)
kraftwerk run --sandbox website-check "https://..."   # isolated container per run; --ssh forwards the agent
kraftwerk runner ps / stop <run-id>     # see / stop running sandbox containers
```

Nothing is deleted at once. Removing an agent, a project, a workflow, a knowledge
bundle, a vibeable, a repository, a chat or a run, in the inspector or the
CLI, moves its folder to `kraftwerk-data/trash/`. The trash mirrors the
workspace (`trash/agents/<slug>`, `trash/knowledge/<bundle>`,
`trash/projects/<slug>`, `trash/chats/<id>`, …) and ignores itself in git.
The **trash** screen (`#/trash`) or `kraftwerk trash restore <id>` puts an entry
back where it came from. Deleting it there, or `kraftwerk trash empty`, makes it
final. A chat's agent transcripts are only removed then, so a restored chat can resume.

The inspector binds `127.0.0.1`: its chat runs coding agents against the
repo, so it stays off the network. A phone or another computer comes in
through the relay (`kraftwerk remote on`), not over plain http on your
Wi-Fi. While bound to loopback it only answers requests
whose `Host` is a loopback name or `<slug>.localhost` (so a page on another
site cannot reach it by re-pointing its own DNS at 127.0.0.1). Inside a
container it binds all interfaces instead, because the port mapping is the
boundary there (the compose file in `docker/` publishes to localhost
only). `KRAFTWERK_UI_HOST` overrides the default either way. It is for a
container or a reverse proxy in front, where only paired devices get in, not
for putting a laptop on the Wi-Fi: that is plain http on the network, and
`kraftwerk doctor` warns when it is set to a network address outside a
container. A reverse proxy in front of it must set `X-Forwarded-Host` to the host
the browser addressed (Caddy and traefik do by default; nginx needs
`proxy_set_header X-Forwarded-Host $host;`), and its visitors pair like any
other device.

### The kraftwerk.yml project config

Optional, at the project root, and also the root marker for the walk-up. All
fields are optional. `workflows:` sets the workflows root, `output:` the
run-artifact directory (default `output/`), `knowledge:` the OKF bundle root
(default `knowledge/`), and `agents:` the agent-definition root (default
`agents/`). `repos:` turns on the [repositories](#repositories) folder,
`projects:` the [projects](#projects), and `contacts:`, `places:` and
`events:` each one of the [contacts, places and events](#contacts-places-and-events).
`cloud: { enabled: false }` leaves the workspace out of this machine's
record in the [kraftwerk cloud](#this-machine-in-the-kraftwerk-cloud).

`name:` is the title shown in the UI and can change freely. `slug:` is the
workspace's address on this machine. It defaults to the folder name
(`~/Sites/team-blau` becomes `team-blau`). It must be lowercase letters,
digits and dashes, and unique among the workspaces on the machine.
`kraftwerk ui` and `kraftwerk doctor` warn when two workspaces share one.

A `.env` next to kraftwerk.yml (`KEY=value` lines, `#` comments, quotes)
is loaded into every kraftwerk process at start: `kraftwerk ui` and the
server it supervises, so a restart from the UI re-reads the file; the chat
agents, routines and workflow runs the inspector spawns; `requires:` checks in `run` and `doctor`. A variable the
shell already sets wins over the file. A project started from another
workspace's inspector gets its own `.env`, not the other one's. The file is
never synced (it is on the workspace git's deny list and in the .gitignore
`kraftwerk init` writes); `kraftwerk doctor` lists the names it loaded.

The workspace name in the inspector header is the **workspace menu**. It
lists every workspace this machine knows. Running ones open with a click,
and a stopped one starts from its row (in the daemon, when one runs). Each
link uses the address you opened this page with: `<slug>.localhost` on this
machine, `/w/<slug>/` from a paired device on the network, the path form
when you are in it.
`switcher:` adds workspaces kraftwerk cannot discover, such as one on
another machine:

```yaml
switcher:
  - name: other space
    url: https://localhost:1985
    icon: "🛰"   # optional
```

**⌘K** (Ctrl K) anywhere in the inspector opens the palette: type a few
letters of an agent's or project's name, description, goal or
workspace and hit enter to jump to it. It lists the active agents and the
projects (all but archived ones) of every workspace on this
machine, grouped by workspace and running or not (a stopped one is started
on the way), read from the workspace registry under `~/.kraftwerk/workspaces`,
which every inspector keeps current with its roster and project
lists — and this workspace's contacts, places and events, by title, role,
organisation, address or date.

### Triggering from CI, cron, or webhooks

`run --json` is the machine mode. It runs non-interactively, prints one JSON
result object on stdout (`ok`, `runDir`, per-phase stats, totals), and sends
all narration to stderr. `KRAFTWERK_YES=1` equals `--yes`, and `--quiet`
silences narration. Exit codes: 0 ok, 2 usage or config error (unknown
workflow, missing env), 3 run failed (gate, blocked, harness), 1 unexpected.

```bash
KRAFTWERK_YES=1 npx @netnodeag/kraftwerk run tagline "https://..." --json > result.json
```

Workflows declare the env vars they need via top-level `requires:
[MATOMO_TOKEN, ...]`. The engine checks them before anything spawns, and both
`kraftwerk list` and `kraftwerk doctor` list them.

### Remote workflows with --from

`list` and `run` accept `--from github:org/repo[@ref]`, or any git URL. The
repo is shallow-cloned to `~/.cache/kraftwerk/remotes/`, refreshed per call
and cached for offline use, and its workflows run locally. Artifacts land in
YOUR `output/`, never in the cache. That way one workflow library serves many
projects without vendoring:

```bash
npx @netnodeag/kraftwerk run --from github:NETNODEAG/workflows tagline "https://..."
```

Sandbox mode (`--sandbox`) runs the workflow in a `kraftwerk-runner`
container, built from `runner/Dockerfile`. The workflow folder mounts
read-only. The run directory bind-mounts straight into the host `output/`, so
trace and artifacts appear live with no copy-back. Env vars come from
`<project>/runner.env`, plus `ANTHROPIC_API_KEY` and `OPENAI_API_KEY`
pass-through. `--run-id` pins the run folder name for external triggers, which
is what the inspector uses. `runner.json` in the run dir records container,
exit code, and timing.

### Runs in the inspector

The runs screen shows every folder under `output/runs/`, live ones with
their phase timeline, finished ones opening on their artifacts. The phases
have two views, picked with the `timeline` / `flow` tabs above them (the
choice sticks): the timeline lists every phase with its result and checks;
the flow draws the run as a diagram, one node per phase in the order the run
takes them, and a click on a node shows that phase beside it — duration,
tokens, cost, result, checks, output. Until you click, the diagram follows
the run: the phase that is running, else the one that failed. A run's
status comes from `trace.jsonl` first: a `run_summary` settles it, a failed
or blocked phase fails it, and a trace nobody has written to for fifteen
minutes counts as aborted. Two markers settle it earlier: `runner.json`
(sandbox container exit code) and `trigger.json`, which the inspector
writes when a launcher it started exits. A folder that never got a trace at
all — the launcher died first, typically over a missing env var, and only
`trigger.log` tells why — ages by its newest file and shows as failed
instead of running forever; its workflow name is read from the run id.

Every live run has a stop button (`POST /api/runs/:id/stop`): it ends the
detached launcher process group for a local run this inspector started, or
`docker stop`s the `kw-<run-id>` container for a sandboxed one, and answers
404 when neither exists (a run started from the CLI in another terminal).
Every finished run has a remove button (`DELETE /api/runs/:id`) that deletes
the folder; a run that still looks live is refused with 409 — stop it first.

`run` prompts for whatever is missing, both the workflow picker and the
request input. Invalid workflows show up red in `list` with their validation
error instead of breaking the listing. `create` is meant to be run BY an LLM
agent such as Claude Code or Codex. It prints a self-contained brief covering
the schema example, gates, harness rules and verify ladder, which the agent
follows to author the workflow folder and validate and smoke it with this CLI.

### Inspector on your phone (paired devices)

A phone or another computer reaches this machine through the relay, end to
end encrypted (see [From anywhere: the relay](#from-anywhere-the-relay)):
kraftwerk itself listens on this machine only. To let a device in, turn on
*reach this machine from anywhere* (`kraftwerk remote on`) and make a
one-time pairing link on the machine kraftwerk runs on, with
`kraftwerk remote pair` or settings → devices → pair a device (a QR code).
The code in it works once, for 10 minutes. On the device, a workspace is
at `/w/<slug>/`, because `<slug>.localhost` only works on this machine; the
daemon's own page lists them, and the workspace menu links the others the
same way. Anyone who gets there unpaired sees a pairing screen, nothing
else (`kraftwerk devices pair` makes a bare code for that screen, for a
device that comes in through a reverse proxy). The device stays paired until you unpair it in the same
place (`kraftwerk devices revoke <id>`), and its access ends at once.

One pairing covers every workspace on the machine. The tokens live in
`~/.kraftwerk/devices.json` as hashes only. A browser keeps its token as
an HttpOnly cookie. An app sends it as `Authorization: Bearer`, or as
`?token=` on the socket. A paired device can use everything except
managing devices, which stays on the machine itself. Requests from the
machine itself need no pairing.
Inside a container the port mapping is the boundary: whoever reaches the
published port by a name the server goes by needs no pairing. Those names
are `localhost` and `<slug>.localhost`, an IP address, the container's
hostname, and what `KRAFTWERK_UI_ALLOWED_HOSTS` lists (comma separated;
`.example.com` takes every name below it). Under any other name a caller
pairs like a device. The port mapping keeps other machines out, but not a
page in your own browser that points its domain at the published port; the
name is what tells it from you. A reverse proxy that passes the browser's
`Host` on to the container therefore needs its hostname in
`KRAFTWERK_UI_ALLOWED_HOSTS`.
`KRAFTWERK_UI_TRUST_NETWORK=1` trusts network callers the same way outside
a container, and `kraftwerk doctor` warns while it is set.
Behind a reverse proxy on the same machine, the proxy must send
`X-Forwarded-For` (or `X-Forwarded-Host`), so its visitors pair like any
other device. If it cannot, set `KRAFTWERK_UI_REQUIRE_PAIRING=1`, which
makes every request pair, this machine's own included, in a container too.

### From anywhere: the relay

`kraftwerk remote on` makes the daemon hold a connection to the kraftwerk
relay (kraftwerk cloud; `--url` for another one). A paired device reaches the
machine through it from any network: no port forwarding, no tunnel, and the
machine needs no public address. `kraftwerk remote pair` (or settings →
devices → pair a device, with a QR code) gives a link to the cloud's remote
page. It carries this machine's key and a one-time code in its `#` part,
which never reaches a server. The phone pairs, then runs the whole web UI
through the relay. `kraftwerk remote off` disconnects, `kraftwerk remote`
shows the state, and settings → devices has the same switch.

Everything between the phone and the machine is end to end encrypted:

- X25519 key agreement on the machine's long-lived key plus a fresh key on
  each side per connection, then AES-256-GCM with counters as nonces.
- The relay sees which machine, when and how much, never what. It cannot
  forge or replay a message.
- The phone checks the machine's key (the fingerprint `kraftwerk remote` shows
  is on the pairing page), so nobody else can answer in its place.
- Through the relay, a request counts as a network device's: it needs the
  device's pairing, and unpairing ends it at once.
- One trust remains: the remote page's code comes from the cloud that serves
  it. A native app will remove that.

**Push notifications.** The kraftwerk iOS app gets a notification when
something new needs you: an approval, a question from an agent, a failed run
or routine. Each paired phone gives the machine a key of its own, and the
machine seals every notification with it. The relay and Apple pass along only
"Something needs you" and the badge count. The app opens the sealed text on
the phone. Turning notifications off on the phone, or unpairing it, stops them.

The machine's key and its relay secret live in `~/.kraftwerk/relay.json`
(owner only). The daemon must run (`kraftwerk daemon install`), and the Mac
must be awake.

For a client of your own, `@netnodeag/kraftwerk/client` takes the token:
`createClient({ baseUrl, token })`.

### Inspector in a container

The repo root's [`docker/`](https://github.com/NETNODEAG/kraftwerk/tree/main/docker) holds one compose file that runs
kraftwerk without Node on the machine. It builds a small image, this package
from npm plus the claude, codex and pi CLIs, and serves `kraftwerk ui` for a
workspace folder bind-mounted at `/work`. The steps are in
[With Docker](https://github.com/NETNODEAG/kraftwerk#with-docker-no-node-needed).

The port is published to `127.0.0.1` only. On a server, reach it over an SSH
tunnel, or put a reverse proxy with a login in front. Treat that login as
load-bearing. In a container the UI trusts whoever reaches it (the port
mapping is the boundary, so device pairing does not apply), and its chat
runs coding agents against the mounted workspace. Agent logins made inside
the container persist in the `agent-home` volume. This is a different image
from the `kraftwerk-runner` sandbox (`runner/Dockerfile`) used by
`run --sandbox`.

### Local or cloud: one switch

A workspace runs in **local mode** until you say otherwise: no account,
everything in files on this machine, single player. That is all you need to
try kraftwerk. **Cloud mode** adds people and a way in from anywhere:

| | Local | Cloud |
|---|---|---|
| Who | you, on this machine | everyone on the workspace, signed in with their kraftwerk cloud account |
| Boards | local boards (files) | local boards and cloud boards, shared with everyone on the workspace |
| Others | — | invite members (no clone, no install); a clone signs in with its own account |
| From elsewhere | — | another computer or your phone reaches the workspace |
| Your files, chats, runs, agents | on this machine | on this machine |

Local mode is not silent: kraftwerk reports minimal usage info — the
machine (name, handle, hostname, platform, version) and the workspaces it serves (names and ids, no
paths, no content) — so the machine can be claimed later. That is on by
default; a workspace opts out in its kraftwerk.yml, the whole machine with
`kraftwerk cloud off`:

```yaml
cloud:
  enabled: false   # report nothing about this workspace while it is in local mode
```

In cloud mode the workspace is always reported (the cloud has to know it);
the opt-out stays in kraftwerk.yml and holds again once you switch back.

The mode is the line under the workspace's name in the K's menu, top left
(*Only on this machine*, *Connected to the cloud*, *Runs in the cloud*);
opened, it connects and disconnects, and Settings → *local or cloud* explains the difference. In the
terminal:

```bash
kraftwerk cloud connect --open   # this workspace to cloud mode
kraftwerk cloud disconnect       # back to local
```

Switching to cloud does in one go what used to be several steps: it turns
the machine's cloud on, gives the workspace its `id:`, and — once the
machine is claimed — writes `users: cloud`. Claiming is the one step you do yourself, in the browser,
once per machine: the switch shows the link and code and finishes on its
own when the claim lands; the page then asks you to sign in. Switching back
writes `users: local` and leaves the machine as it is. Only an owner
switches a workspace in cloud mode, and two switches never run at once. `GET /api/workspace/cloud` reports the mode and
its steps, `POST /api/workspace/cloud {mode}` switches.

### Start on the platform: `kraftwerk join`

The quickest way in starts on kraftwerk cloud: sign up, click **New
workspace**, and copy the one command it shows:

```bash
npm i -g @netnodeag/kraftwerk && kraftwerk join https://kraftwerkai.cloud/join/XKQ7-2MPD-HH3A
```

It installs kraftwerk for good (the daemon then runs from that install), starts
the daemon if it does not run, links this machine to your account
(no claim code), clones the workspace from kraftwerk sync into `./<its name>`
(or `kraftwerk join <link> <folder>`) and opens it in the browser — already
in cloud mode and signed in: the link proved the account, so the daemon hands
the browser a one-time sign-in (`/auth/handoff`, five minutes, single use)
instead of a second round through the cloud. A workspace whose repository is
still empty (begun locally, kraftwerk sync not set up there yet) is refused
with what to do, and nothing is made locally. An invite works the same way: the person accepts it in the
browser (signing up on the way), and the page shows the same command. A
workspace's page in the cloud gives you a fresh command for each further
machine (*Install on a machine*). Running it again on a folder that holds the
workspace just opens it. `POST /api/cloud/join {link, cwd, dir?}` on the
daemon does the work.

#### Run in the cloud: a sandbox on kraftwerk cloud

A workspace can also run on kraftwerk cloud itself: *Run in the cloud →
Launch* on its page there. The cloud starts a sandbox (a container with
kraftwerk's daemon), and that daemon does the same `kraftwerk join` as a
laptop would. Afterwards it is one more machine of the workspace: kraftwerk
sync, remote boards, and agents working cloud board tasks while no laptop
is on.

- **Reaching it.** People open its UI on an origin of its own
  (`https://<id>.run.…`), which the cloud forwards to the daemon.
- **Sandbox mode.** The cloud sets `KRAFTWERK_PUBLIC_ORIGIN` to that
  origin, and the daemon then runs in sandbox mode (`server/sandbox.ts`):
  - Everyone coming in from outside signs in with their cloud account,
    whatever `users:` says, browser or not. The sign-in returns to the
    public origin, starting at the cloud as the browser reaches it
    (`KRAFTWERK_PUBLIC_CLOUD_URL`, set when the sandbox reaches the cloud at
    another address).
  - A Host without a workspace in it reaches the sandbox's one workspace.
  - Only what runs inside the sandbox on loopback (its agents' CLI) is the
    machine's own shell.

### kraftwerk sync: the workspace's files in the cloud

In cloud mode a workspace's history can live in its own repository in
kraftwerk cloud (`<cloud>/git/<id>.git`) — no GitHub needed to share a
workspace. The daemon brings the machine's key along when git talks to that
address (a URL-scoped `http.extraHeader` in git's environment, never written
to a config), so there is no token to paste and no credential helper.

Workspaces made on the platform start with it. For one you started locally,
switch it to cloud, then on the **Git** page click *set up kraftwerk sync*
(`POST /api/git/sync-setup`): a repository if there is none, `git:` on with
`autosync: sync` every 60 seconds, the remote, a first commit, a push.

`autosync: sync` is the simple sync: every interval kraftwerk commits what
changed under the synced paths (as the account the machine is linked to),
takes the others' commits in and pushes — nobody commits, pulls or merges by
hand. When two people changed the same file at once, the version that
reached the cloud first stays, and the other lands beside it as
`name.konflikt-<handle>.ext`, committed too, so nothing is lost. The Git page
lists those copies on every machine until someone deletes them:

```yaml
git:
  autosync: sync   # off | pull | push | sync
  interval: 60
```

When the branch has diverged from its remote (commits on both sides, so a
fast-forward pull refuses), a merge is unfinished, or such copies are
listed, the Git page offers **fix with an agent** (`POST /api/git/resolve`):
it opens a chat in the workspace whose first message says what is wrong and
asks the agent to bring both sides together without losing anyone's work —
no force-push, no dropped commits — then commit, push, and ask you where it
cannot tell which version is right.

A remote of your own
(GitHub, GitLab, a server in-house) is expert mode: kraftwerk never replaces
it, and the Git page says which of the two a workspace uses
(*managed by kraftwerk* or *own git provider · expert mode*) and shows the
remote's address.

A workspace deleted on kraftwerk cloud (by its owner or an admin) stays on
your machine with all its files: the mode chip says *cloud · deleted*, and
switching it to local keeps you working. Switching it to cloud again gives it
a fresh id — the old one is never used again.

### This machine in the kraftwerk cloud

The kraftwerk cloud is the `~/.kraftwerk` registry made reachable over the
internet: the daemon (`kraftwerk daemon`) registers **this machine** once
when it starts and sends a heartbeat while it runs; the workspaces it serves
ride along as children of that record, so you can see from anywhere which
of your workspaces are up, and where. **This is on by default.** A
standalone `kraftwerk ui` never registers. Registration is best-effort: a
cloud that is down never affects the UI.

The machine's id is its relay id (the key in `~/.kraftwerk/relay.json`,
created at the daemon's first start with the relay still off), proven with
the relay secret. Until someone claims the machine it registers
anonymously: workspace names, slugs and ids only, no paths. Claiming
happens in the browser — no password passes through the CLI:

```bash
kraftwerk login --open    # prints (and opens) the claim link and code, waits for the claim
kraftwerk cloud           # registered? claimed? url, machine id, last heartbeat
kraftwerk logout          # release the machine; a fresh claim code follows
kraftwerk cloud off       # turn it off for this machine (the daemon says goodbye); `on [--url]` back on
```

The claim code is also shown under Settings → *local or cloud*. The switch and the
cloud's origin live in `~/.kraftwerk/cloud.json` (`{ "enabled": false,
"url": "…" }`); `KRAFTWERK_CLOUD_URL` in the environment wins (`off` turns
the feature off — what the test suites set). In kraftwerk.yml, `cloud:` is
a per-workspace veto only:

```yaml
cloud:
  enabled: false   # leave this workspace out of the machine's record
```

(`cloud.url` there is ignored, with a warning: a workspace does not choose
the machine's cloud — `kraftwerk cloud on --url <origin>` does. So is
`cloud.interval`: the cloud sets the cadence.) `/api/meta` and `/api/cloud` report the machine's state and claim
code; `kraftwerk doctor` prints what happens to the workspace.

### Who works here: users

Everything a person does — a task created, a log line, a knowledge page
verified, a chat message — is signed with who did it. `users:` in
kraftwerk.yml says who that is:

```yaml
users:
  mode: local   # default: whoever sits at this machine, as human:<handle> (~/.kraftwerk/identity.json)
  mode: cloud   # people sign in with their kraftwerk cloud account
```

With `mode: cloud` this machine's browser signs in before the UI opens: the
UI sends it to the cloud, the account confirms, and the cloud hands a
one-time code back that the daemon redeems with the machine's own secret.
Only accounts on the workspace (its owners and members, an org's people)
get in. From then on their actions are signed `human:<their handle>`, and
chats keep the account's uuid — the same person on every machine and clone.
The cloud is asked again every 15 minutes, so removing someone there signs
them out here; the person menu in the top bar signs out by hand. The
machine's own shell (the CLI, scripts on this machine) needs no sign-in: it
acts as the account that claimed the machine (`~/.kraftwerk/account.json`).
Paired devices and remote members keep their own credentials. `cloud` needs
the daemon connected to the cloud and the workspace's `id:`. `GET /api/me`
says who the caller is.

An API caller cannot name another person: a `human:…` actor in a request
body is replaced by whoever asks. Agents and processes still name
themselves (`lisa/claude`, `process:sync`).

### Single player and multiplayer: local and cloud boards

Local boards (files under `kraftwerk-data/boards`) are single player: a
task goes to an agent or to yourself (`human:<handle>`, the person
`GET /api/me` names), and a person is never woken.

Cloud boards are multiplayer. They live in kraftwerk cloud, belong to the
workspace's `id:`, and everyone on the workspace sees and edits them, from
their own machine or the cloud's web app (`/w/<ws id>`). A task goes to
anyone on the workspace or to an agent. They never sync with local boards.
New ones are made in cloud mode only: in local mode the boards page points
to the switch and creating one answers 409 with `local: true`. A workspace
in local mode with an `id:` keeps reaching the cloud boards it already has.

Here they are boards like any other, with a cloud mark: on Home, in the
boards page, on a task's page beside its chat. Pick "kraftwerk cloud" when
you make a board (`kraftwerk boards create <title> --cloud`). A cloud board's slug starts with `@`, so the same API
(`/api/boards/@launch/tasks/3`) and the same commands
(`kraftwerk tasks show 3 --board @launch`) work on it. A cloud task has no
folder and no files; a cloud board has no default agent, rules or project
links. Calls go to the cloud as the caller:

- A signed-in browser (`users: cloud`) acts as its person.
- Everything else on the machine acts as the account that claimed it.
- An agent names itself with `actor`.

The cloud lets a machine act only for that account and for people who
signed in to its UI. Offline is offline: while the cloud does not answer,
cloud boards are marked offline and nothing is cached. Agents are not
woken from a cloud board yet.

## Projects

Turn on `projects:` in `kraftwerk.yml` (or the checkbox in settings) and
the workspace gets one folder per project — a goal with everything the
agents need to reach it:

```yaml
projects:
  root: kraftwerk-data/projects   # default; part of the workspace, synced like agents and knowledge
```

```
kraftwerk-data/projects/<slug>/
  project.yml   # title, status, goal, records, links
  brief.md      # the goal in full: what done looks like, constraints, stakeholders
  state.md      # current state, rewritten at the end of a session
  log.md        # append-only, newest first: decisions and milestones, dated and attributed
```

The sidebar lists the projects in the workspace's order, grouped into named
sections: drag a project to another place or onto a section, drag a section by
its heading, or press Alt+↑/↓ on a project. The order lives in
`kraftwerk-data/projects/order.yml` and travels with the workspace; a new
project joins the top, and removing a section moves its projects up.

`project.yml` holds the one-line goal, a status (`active`, `paused`, `done`,
`archived`), the harness, model and effort its chats run on (the same three
fields an agent has; the harness decides, not the caller), the **systems of
record** and the **links**:

```yaml
title: Relaunch netnode.ch
status: active
goal: Ship the new site on NodeHive by 2026-11-30
harness: claude                 # claude | codex | pi | antigravity — every chat in the project runs on it
model: sonnet                   # optional, like an agent's
effort: high                    # optional: low | medium | high | xhigh | max
records:
  - kind: my-netnode            # my-netnode | google-drive | github | bitbucket | notion | slack | url | anything
    workspace: 22
    url: https://my.netnode.ch/workspace/22
    note: tickets, roadmap and meetings
  - kind: google-drive
    title: Contracts and briefs
    url: https://drive.google.com/drive/folders/…
knowledge: [netnode-helpdesk]          # OKF bundle names
vibeables: [launch-tracker]            # folders under the vibeables root
repos: [netnode-frontend]              # folders under the repos root
workflows: [website-check]             # workflow slugs
agents: [max]                          # agent slugs
```

A system of record says where the truth of the project is managed outside
kraftwerk and what usually lives there. It is context, not a credential and
not a grant: the agent reaches it through the tools its harness already has
(a CLI, an MCP server, the browser), and the harness decides what it may
call. Kraftwerk knows a few kinds only to label them and phrase the context
better; any other kind passes through as a link with a note.

Links are one-directional lists of slugs. A target that does not exist is
shown as "not found" on the project page and told to the agent, never an
error — the same rule an agent's knowledge list follows.

**Working in a project is chat.** Opening a project shows its overview:
a box to start a new session — with the project's assistant, or with any
agent picked under the box — and the recent sessions, each with a menu to
rename or delete it. An open session is named next to the project's title
("Project / Session"); the title leads back to the overview, and the
project's context stays beside both. A session scoped to a project starts with the brief, the
current state, the records, every link with how to reach it, and the rule
for keeping the project current: `state.md` is rewritten at the end of a
session that changed something, so the next session (by anyone) continues
without the transcript; `log.md` is appended through
`kraftwerk projects log <slug> "<line>" --actor <who>` so every line is
dated and attributed; `brief.md` belongs to the user. The working
directory stays the workspace root, so linked repositories and knowledge
are reachable by path; opening a vibeable moves it into the app folder as
in any chat.

**Artifacts.** The sidebar lists everything made in the place you are in —
on Home the workspace and its projects: chats, workflows, routines, knowledge bundles, skills, apps,
presentations, whiteboards, boards, repositories,
contacts, places and events — newest first, with the project each belongs to. The filter
above the list ("Everything") names every enabled kind with how many there are: one
filters the list to that kind (again, or "Everything", for all of it),
and the + on its row makes a new one; the search matches titles.
Selecting a row shows the thing in the right column — a chat's conversation to
continue, a workflow's own
view (run it from there), a routine to edit and run, a knowledge bundle with its concepts, a skill's
instructions, a repository's changes and commits, a deck's slides, the
app running, a board's columns, a contact to edit — with "open" to go
where it lives. Places show on an OpenStreetMap map (all of them; a
selected place is zoomed to, with its details under the map, and a dot on
the map selects its place), events on a month calendar (a selected event
brings its month, with its details under it).

**Chats** (Ralv) works like a project's overview: Home filtered to its chats (the chat glyph
above the list; `#/agents/chats`) shows a composer that
starts a chat with Ralv (or, from the picker, with a specific agent, which
opens in that agent's sessions) and the recent chats — Ralv's and every
chat in a project, tagged with the project. A project's chat opens in the
project, with its context beside it. An open chat is named next to the
workspace's title; there are no tabs.

**An agent** works the same way: picking it among the places shows a composer
that starts a session with that agent and its recent sessions, each with
the project it is filed under. An open session is named next to the
agent's name; there are no tabs.

**Start.** Home answers "how do I start work": the composer starts a chat,
and right under it "Start" has one line per kind of thing that starts
something — run a workflow, run a routine now, use a skill — and one for the
boards, each with a button for the ones used last ("all 14" and the line's
label show every one of the kind in the list). A button opens the thing in
the workpane, where it is started: a workflow with its request and "Run", a
routine with "run now", a skill with its command in a composer; a board
opens as its columns. Nothing runs by the click on Home itself.

**One sidebar.** There is one sidebar: at its head the workspace's logo and
the name of the place you are in — the workspace's own name on Home, a
project's or an agent's in theirs, with the workspace's name small above
it. The name says where you are and leads to that place's start; it is
not a menu. Under it are four buttons, each one click from anywhere:
**Home** (the workspace itself), **Projects**, **Agents** and
**Artifacts**; the first three have a red count where something waits for
you. Projects, Agents and Artifacts open in the main content, where there is
room: a row per project with what it is about, who works on it, what waits
there and when it last changed; a row per agent with its status line. A
click on a row enters the project or the agent, and the sidebar then lists
what that place holds. Artifacts is what was made, in the workspace and its
projects: presentations, whiteboards, apps, boards and knowledge in one list, newest
first, each row with its kind and its project. The kinds are filters above
the list ("All", then one per kind with how many there are); "new" makes
one of the kind picked, or offers the kinds. A row opens the thing in the
workpane. Chats, runs, tasks and what starts work
are not there: the list and Home's "Start" have them. The sidebar itself
stays lean: the four buttons, then the list. Another workspace is the
K's to lead to: the arrow beside the logo lists what is at work, then the
workspaces — this one and the others to switch to, "manage workspaces" —
and the theme and expert mode. The top bar keeps the K and the tools; only
a page with no sidebar beside it (the settings, a thing's page) names the
workspace there, as the way back Home. Home is
the workspace's one button: its chats are the same list filtered, so they have
no button of their own, and what waits in them is counted on Home. A project's
row has no mark in
front of its name (only a paused or done one says so, after the name; an
archived one is under Settings);
a section counts its projects only while it is folded. Projects are sorted
and grouped in their view by dragging. A button at the end of the sidebar's
head, shown when the head is pointed at,
folds the sidebar away and the browser remembers; in a narrow window it
waits in a drawer. Boards and presentations are in the list (and in a
project's context column). A project is one row, with nothing under it. Its agents
are in the overview's session picker, and every recent session names who it
is with (the assistant or an agent). Its apps (the linked
vibeables) are cards on the overview, between the composer and the recents:
pin an app from the apps tab of the project's context column, or unpin it
there; a card opens the app on its page, with its chat and what runs it
(`#/vibeables/<slug>`).

**The workpane shows one thing.** The place's info or its files, a chat
alone, or a thing on its page with its chat beside it — never two things
opened side by side. The sidebar stays where it is. The address says which:
`view=` is a view of the place, everything else has an address of its own.
Where contacts, places and events are turned on, the list filtered to one
of them shows all of them in the workpane too: the contacts on one page, the
places on a map, the events in a calendar; one picked (`open=`) shows beside
or under them, and "Open" there leads to its page. Contacts
lists everyone with their organisation and role, found by typing a name,
an organisation or a role; a row picked opens the contact in a pane beside
the list, to read and to edit. A website has an arrow that opens it in a
new tab, a phone number a button that calls it and a mail address one
that writes to it — on the row and beside the field.

**What a chat works on.** A chat keeps the things it works on with it,
behind the one button at the end of its head ("2 in context"). A thing is
linked when the agent makes or changes it in the chat (a workflow, a deck,
an app, a knowledge bundle, a skill), when it starts a workflow run there
(the run, as soon as it starts), when the chat is started from it, and
when you pin it in that list. A row of the list leads to the thing's page
and brings the chat along: it is beside the thing (`?chat=<id>` in the
address), and "Back" leads to it again. A reference in a message
(`workflow:deploy`) does the same. When the agent makes or changes a thing,
nothing moves: the button and the thing's row get a dot until you look at
it. The × on a row takes the thing off the chat; the thing itself stays.
The links are stored with the chat (`POST` and `DELETE
/api/chats/<id>/things`), so they are the same in every browser.

**The list shows the work, not every trace of it.** A board task stands
for the sessions its agents opened: such a trace has a row of its own only
while it is going on (it then leads the list, under Now), when the list is
filtered to its kind or searched. Unfiltered, the list ends after
yesterday; "show older" brings the rest. The filter shows every kind the
place can hold, also one it has none of: that one is grey, and its tooltip
says so and how to add the first ("No presentations in this project yet.
Press + (new presentation) to add the first."); the others say how many
there are.

**Triggers are kinds of the filter.** Routines, workflows and skills start
something and hold no work themselves, so they are not in the unfiltered
stream: they are three rows of the filter, each with
how many the place has — or, while something a trigger started runs or
waits for you, with that. A row shows them in the list — a routine
with when it fires next, a workflow with its runs and a red mark when the
newest failed — and, picked again (or with "Everything", or the × beside
the filter), gives the list back. The + on a row defines a new routine, or asks
Ralv for a workflow or a skill. What a trigger started is in the list as
work: the newest chat of a routine and the newest run of a workflow have a
row, the earlier ones are under the chats and runs filters. In a project
the rows show the project's routines and workflows; skills are the
workspace's, usable by every session in it. A kind you picked stays
picked when you go from Home to a project and back: the places' rows carry
it. The pencil beside the place's name shows
when you point at the row.

**A board takes the workpane.** A board is a row of the list like any
other thing (the filter's "Boards" shows every board, also the finished and
the empty ones; "Tasks" the tasks board by board). A row opens the board itself: its
columns where the chat and what is beside it are, the sidebar still beside them, and
the column where something waits for you in view. A card opens its task
in a panel beside the columns — never a page instead of the board — with
the task's chat as the panel's second view ("task | chat"); "work on this"
and a pick from the task's chats show there. With a task open, J and K
(and the arrow keys, while you are not reading in the panel) go down and
up its column, the panel's head says where you are ("3 of 16 · Review"),
and Esc closes it; going through a column leaves one step in the browser's
history, not sixteen. "chat" in the board's head opens a chat about the
board as a whole in the same panel. A task's address
(`#/projects/<p>/boards/<board>/<task>`) is the board with that task open,
so a link from the bell, "Needs you" or the search lands on the board. The
list keeps the tasks, as work: filtered to tasks it shows them board by
board under the board's name, which leads to its columns, and a task
opened there has "board" in its head. The browser tab names the task and
its board. The + on the group's heading makes a new board (in the project
you are in); a board's settings and the form for a new one are pages with
their own way back.

**A project's home shows its boards.** Under the composer of a project's
home are its boards — its own, and the workspace boards linked to it — as
the boards themselves, to act on without going there. Every card has the
one thing that moves it on: "approve" on what waits for your review (it
goes to the finished column), "start" on what nobody works on (a chat in
the project that works on the task, with the agent it is assigned to, else
the project's assistant), "open chat" or "watch" on what a chat already
works on; the arrow steps it to the next column, and a card is dragged to
any column. "+ task" under the first column adds one with a title and
Enter, "new task" in the head with all its fields. The card's title opens
the task on its board, "open board" the board with room. What is finished
is a short list of titles at the end.

**A task says where it stands.** Under its title a task shows its way
through the board — the columns as steps, the one it is in marked (amber in
a review column, green when finished), each with the day it came there;
pressing a step moves the task. Below that, three lines. **Now**: the
column, for how long, the due date (red when overdue) and who has it.
**Next**: whose move it is, in one sentence, with the one thing to do about
it — an agent is working on it right now ("watch it work"); it waits for
your review, with what the agent wrote when it handed it over and "approve"
or "ask for changes"; nobody has it ("hand it to an agent"); its agent went
quiet or the task is stale ("open its chat", "say what to do next") — and
the next open step of the description's checklist, to tick off there.
**So far**: how many steps are done, how many entries, chats and files it
has, and the last entry. All of it is read from the task's own text
(`task.md`, `log.md`): nothing is stored for it. Then come the window to
work on it, the description — read first, its checklist ticked where it is
read, "edit" for the editor —, the history (a move, a hand-over and the
creation are milestones with their own mark; "milestones" hides everything
else), the chats, the files and, last, the facts looked up rather than read
(due, tags, links).

**A chat's name** is the start of its first message until its agent names
the session — claude generates a short title a few seconds into the first
turn — and that is the chat's name from then on, until you rename it; a
name you chose is never replaced.

**The top bar.** On the left is the K of Kraftwerk AI, as the workspace's
pulse: still while nothing goes on, moving while something is at work
anywhere in the workspace (one chat thinking shimmers, one run fills the K
as far as it is, anything else circles it), a check for a moment when that
ends (a cross when a run failed), and an exclamation mark for a moment when
something new starts waiting for you. What already waits is counted on the
"next" button, not on the K. Pressed, the K opens the one menu of where you
are and where else you can go: **this workspace**, with its cloud connection
(see *cloud mode*); **Kraftwerk Cloud**: your personal chat and your
organisation; the **hosted workspaces**, which run in the cloud (one asleep
is woken on its page there); and the **local** ones on this machine, marked
when they are connected to the cloud, those not running folded away. Small
faces say who is on a workspace: their photo, set on the account page in the
cloud, or an initial. *All workspaces* is this kraftwerk's own
page (`http://kraftwerk.localhost:<port>` under the daemon, which carries the
same logo, moving while something works in any workspace; `#/workspaces`
where a workspace is served alone).
In cloud mode the faces of the workspace's people stand beside its name, at
the head of the sidebar; pressed, they say who is in it and lead to the page
in the cloud where people are invited. The menu's last
line has day and night, the language and the version. A red mark on the K says
that the cloud does not answer, or that the workspace was deleted there.

**The browser tab** tells several open tabs apart: what is open comes
first ("Ralv Vorstellung · Ralv — Basecamp", "Tasks · Ausschreibungen —
Basecamp"), with a mark before it for what that is doing — "●" at work,
"!" waits for you, "✓" through while you were in another tab — and the
same in the tab's icon: at rest the workspace's icon (the K where it has
none), and the K's signal while the open chat (or, with none open,
anything in the workspace) is at work, waits, or has just finished. A
browser redraws a background tab's icon about once a second, so there it
ticks rather than runs.

**The signal.** The list is divided by time — Now (what is going on),
Recent (what changed in the last three hours), Today, Yesterday, This week,
Older — and a row of it is one line: what the
thing is, its name, and when it changed (a routine: how long until it
fires). What it is
is a small dot matrix, the thing's signal: the glyph of its kind (a speech
bubble for a chat, a clock for a routine, a play triangle for a run, ...).
At rest the glyph stands in grey without a tile, red when the thing is
broken; whose it is and where it is filed are in the row's tooltip. A dark
tile appears only while something is going on in the thing, and shows what:

| the tile shows | it means |
| --- | --- |
| three dots in the bubble | the chat's agent is thinking |
| a tail of light round the edge | something runs: a tool in a chat, a workflow one of whose runs is under way, a routine that is running |
| lines typed in the bubble | the agent writes its answer |
| the glyph filling up | a run: the steps that are done |
| an exclamation mark, flashing | it waits for you: an approval, a question, a decision |
| one dot walking the edge | a routine that fires within ten minutes |
| a check, for a moment | what was going on has ended |
| a cross | it ended in a failure |
| light sweeping across | the thing was just made or changed, by you or an agent |

The open chat has the same signal in its title and on its "working…" line,
and among the places an agent or a project has it beside its name while an agent
is at work there.
`GET /api/chats` says what an agent is doing in `activity` (`thinking`,
`working` or `writing`) while the chat is busy. The K is the logo's glyph
(Kraftwerk AI). Every glyph and state at every size is on `#/signal`.

**One way to open a thing.** Whatever leads to it — its row in the
sidebar, a card on Home, a run in the K's list, the search, a reference in a
chat, a bookmark — a thing opens at its own address: an app, a deck, a
workflow (`#/workflows/<slug>`), a run (`#/runs/<id>`), a routine
(`#/routines/<owner>/<id>`), a knowledge bundle, a skill, a repository, a
whiteboard and a contact, place or event. The page is the thing with all its
tools and the chat about it narrow beside it; the sidebar stays, with the
thing's row marked. "Back" in its head (or Esc) leads to the chat it was
opened from, else to where you were. A board takes the workpane the same
way, and a task opens on its board. The chat beside a thing is the one it
was opened from, else the one that works on it (used last), else a composer
that starts one; "Chat" in the head hides and shows it, remembered per kind,
and the chat's name leads to the chat alone. The lists are elsewhere: the
sidebar, and the lists under the gear (`#/settings/workflows`, `…/knowledge`,
`…/skills`, `…/apps`). Older links with a thing beside a chat
(`…/chat/<id>?open=<thing>`) lead to the thing's page with that chat.

```bash
kraftwerk projects                                   # list: title, status, goal, links
kraftwerk projects create "Relaunch netnode.ch" --goal "Ship by November"
kraftwerk projects show relaunch-netnode-ch          # definition, records, link states, state, log
kraftwerk projects set relaunch-netnode-ch --harness codex --model gpt-5.6-sol --effort high
kraftwerk projects link relaunch-netnode-ch workflows website-check
kraftwerk projects log relaunch-netnode-ch "Decided on NodeHive." --actor human:lukas
kraftwerk projects remove relaunch-netnode-ch
```

The registry of workspaces on this machine, which answered to
`kraftwerk projects` until 0.48, is `kraftwerk workspaces` now.

## Boards and tasks

Turn on `boards:` in `kraftwerk.yml` (or the checkbox in settings) and every
project can have task boards, and the workspace its own:

```yaml
boards:
  root: kraftwerk-data/boards   # default; the workspace's boards (a project's live in projects/<slug>/boards/)
  columns: [draft, todo, progress, review, done]   # default for boards that name none
```

```
projects/<slug>/boards/<board>/board.md            # title, columns, default agent, stale_after + the board's rules
projects/<slug>/boards/<board>/tasks/<n>-<slug>/   # one task: task.md, log.md, its files
kraftwerk-data/boards/<board>/…                    # workspace boards, same shape
```

A column is a slug or `{slug, label, limit, done, review}`: `review: true`
means tasks there wait for a human (they count as attention), `done: true`
means finished. The column is a field of `task.md`, so a move is a one-line
diff and the task's folder never moves. Task folders are numbered per board
(`50-write-a-press-release`); the number names the task in the CLI, the
folder name is its reference (`task:50-write-a-press-release`). The log is in
the journal format: `## 2026-11-05` days, `* 16:40 Moved Todo → In progress:
starting (lisa/claude)` lines, newest first; kraftwerk writes it on every
create, move, assign, pick and file change, and agents and humans add lines.

```
kraftwerk boards [--project <p>] [--all]            # the boards; boards show|create|set|remove
kraftwerk tasks [--project <p>] [--board <b>]       # the tasks of a board (default: the project's `tasks` board)
kraftwerk tasks create "<title>" --status todo --assign lisa --file $KRAFTWERK_TEMP/task.md -m "…"
kraftwerk tasks show 50 | move 50 review -m "…" | assign 50 max -m "…" | assign 50 human | log 50 "…" | pick --as lisa | remove 50
```

**Agents and the board.** A project chat and every agent see the boards
in their context: columns with counts, the open tasks, the rules written
in `board.md`, and the commands. Inside a session the CLI knows who it is
(`KRAFTWERK_AGENT`, `KRAFTWERK_ACTOR`), so `tasks pick` and `tasks log` need
no name. Waking is event-based: whenever a task has an agent as assignee
and sits in a work column — created there, moved there, assigned, handed
over — that agent gets a session with the task as its scope (the task
block: `task.md`, the files, the whole log, so a hand-over reads like a
message from the previous agent), or the message is posted into its open
session for that task. Draft, Review and Done never wake anyone; an agent
acting on its own task does not wake itself; a board's `agent:` is the
default assignee for tasks entering Todo unassigned. The events are lines in
`<output>/boards/events.jsonl`, local to the machine, so a clone of the
workspace never starts the same work twice. Only a human moves a task into a
done column; `tasks assign <n> human` clears the assignee and puts the task
into Review.

## Presentations

Turn on `presentations:` in `kraftwerk.yml` (or the checkbox in settings)
and every project can have slide decks, and the workspace its own:

```yaml
presentations:
  root: kraftwerk-data/presentations   # default; the workspace's decks and templates (a project's decks live in projects/<slug>/presentations/)
```

```
projects/<slug>/presentations/<name>/deck.md     # the slides: markdown (and HTML) on a template's layouts
projects/<slug>/presentations/<name>/assets/     # the pictures the slides show
projects/<slug>/presentations/<name>/exports/    # what `render` wrote: .pptx, .pdf, .html, slides/NN.png
kraftwerk-data/presentations/<name>/…            # workspace decks, same shape
kraftwerk-data/presentations/templates/<slug>/   # your own themes: template.yml, theme.css, fonts and pictures beside them
```

A deck is one markdown file. The headmatter names the title, the template
and, optionally, CSS of the deck's own; a `---` line starts the next slide,
and an optional YAML block right after it sets the slide's `layout:` (and
`background:`, `slots:`). The content before the first `::slot::` marker is
the slide's title (a leading heading) and body; `::left::`, `::image::`,
`::chart::`, … fill the layout's named slots, `::notes::` are the speaker
notes. A slot holds markdown, raw HTML, a picture (`![caption](assets/x.png)`),
a table, or a fenced `chart` block (YAML: `kind` column | bar | line | pie |
doughnut | area, `categories`, `series` with `name` and `values`).

```markdown
---
title: Why we move to NodeHive
template: netnode
layout: title
---
# Why we move to NodeHive
::subtitle::
Content pipeline review · November 2026
::notes::
Open with the migration timeline.

---
layout: content
slots:
  title: { size: 30 }
  figures: { kind: html, x: 0.44, y: 3.2, w: 9.12, h: 1.6 }
---
# One source, every channel
- Editors write **once**, in markdown
- Every channel reads the same API
::figures::
<div class="kpis"><div class="kpi"><strong>−60%</strong><span>time per text</span></div></div>
```

**Slides are HTML.** The editor, the thumbnails, present mode, the HTML
file, the PDF and the PNGs all show the same live HTML in the template's
theme; PDF and PNG are printed from it by a headless browser (Playwright's
Chromium when installed, else the installed Chrome; without either the
PowerPoint model's raster stands in, with a warning). The PowerPoint file
is a native model of the same slots — text, lists, pictures, native charts
and tables stay editable — its HTML pieces placed as pictures of
themselves. A slide may move or restyle a layout's slot, or add boxes of
its own, in its `slots:` (positions in inches on a 10 × 5.625 canvas);
kinds are `text`, `markdown`, `image`, `chart`, `table`, `html` and
`embed` (a URL, or a whole page with scripts, run sandboxed).

**The design** is the template: `template.yml` names the canvas, fonts,
colors, layouts (slots placed in inches, decorations behind them) and
snippets — the theme's ready-made pieces (cards, key figures, a flow, a
timeline …) for the editor's insert menu — and `theme.css` styles the
slides, scoped to them (`:root` means the slide; `@font-face` fonts sit
beside the file). `kraftwerk presentations templates init <slug>` copies
the built-in one to start from; the deck's own `css:` goes on top for one
deck. What a slot cannot show (an empty required slot, an unknown layout,
a missing picture, a broken chart block) is a warning with the slide and
the slot, in the editor, in `show` and in `check`.

```
kraftwerk presentations [--project <p>] [--all]            # the decks; presentations show|create|check|render|remove
kraftwerk presentations create "<title>" --project relaunch [--template netnode] [--from deck.md]
kraftwerk presentations show nodehive-pitch --project relaunch     # slides, the template's layouts and slots, its pieces, the warnings
kraftwerk presentations check nodehive-pitch --project relaunch    # exit 1 on errors
kraftwerk presentations render nodehive-pitch --project relaunch --png --pdf --pptx --html [--out <dir>]
kraftwerk presentations templates [init <slug>]
```

**The editor** (`#/projects/<slug>/presentations/<name>`) is the slide
itself, live, and works like ChatGPT's presentation editor. It is used the
same way as a whiteboard: one row on top with what you put in, how it looks
and presenting; what is rare (downloads, links, the version history, the
markdown, removing it) under "…"; a small bar at what is selected; zoom and
the keys ("?") at the bottom right.

- **Slides.** A numbered strip (drag to reorder; right click to duplicate,
  hide, move or delete), a grid of all slides, a new slide from a picture of
  each layout, and the layout of the slide that is there, shown with its own
  content. The arrow keys change the slide while no box is selected. Hidden slides stay in the deck and
  out of present mode and the exports.
- **On the slide.** Every slot is a box: click to select, ⇧-click or drag a
  frame for several, drag to move with guides to the slide's edges and
  middle and to the other boxes, resize from the corners (⇧ keeps the
  proportions), rotate from the handle below, nudge with the arrows,
  ⌘C/⌘V/⌘D, Delete, ⌘Z/⇧⌘Z. A double click types into a box where it
  stands in the slide's own fonts, or opens the source of HTML, charts and
  embeds beside the slide, which follows as you type.
- **Format.** The bar over a box sets size, bold and color; the Format
  panel has the rest: font, italic, alignment, position, rotation, alignment
  to the slide, underline and strikethrough, text and fill colors (the theme's or
  any), corners, border, shadow, opacity and how a picture fits; several
  boxes align to each other; right click orders the layers. With nothing
  selected it sets the slide's background, a color or a picture.
- **Insert.** Text, a picture (uploaded into `assets/`, or dropped onto
  the slide), a chart, a table, shapes (rectangle, rounded, circle, line,
  arrow, star), HTML, an embed, and the theme's pieces.
- **Design.** The design panel switches the theme with a preview of the
  slide in each and takes CSS for this deck; slides carry their number
  (`data-n`, `data-nn`, `data-of`) for the theme to show.
- **Agent.** The deck's chat is beside the editor, and each message says
  which slide you are on; with the chat hidden, "Ask an agent" under the
  slide opens it. Where there is no room for both, a panel (Format, Design,
  Comments …) takes the chat's place until it is closed. The agent edits `deck.md` and the
  slide changes in front of you (the server watches an open deck's folder,
  so an agent's save shows at once). "ask" on a box has one-click
  requests: shorten, rewrite clearer, bullet points, make it a chart,
  translate to English or German, speaker notes, or something else.
- **From a brief.** A new deck can start from what it is about, typed or
  from notes files (md, txt, csv, json, html, yaml): the agent beside it
  answers with the outline, then writes the slides in the theme while you
  watch.
- **Review.** Comments on a slide or on one box (right click → Comment…,
  or the comments button): a pin on the box, a count on the slide and in
  the bar, answers, resolve and reopen. They live in `comments.json` beside
  `deck.md`, pointing at the slide's `id:` (given when its first comment
  lands), so they follow the slide when it moves. Agents read and resolve
  them: `kraftwerk presentations comments|comment|resolve`.
- **Share.** Copy a link to the editor or to present mode (for anyone who
  reaches this workspace: paired devices, members), or download the deck
  as one HTML file that opens anywhere.
- **Several editors.** A person, an agent and another window can work on
  one deck: every save names the version it was made on, a save over a
  newer file is refused (409) and the editor merges slide by slide — both
  sides' changes stay; a slide changed on both sides keeps theirs and says
  so (⌘Z brings yours back).
- **Charts.** A chart opens as a data grid beside the slide: kind, title,
  a row per category, a column per series (add, rename, remove); the
  source tab shows the same block as YAML.
- **Version history.** Earlier versions of the deck are kept in
  `.history/` beside `deck.md`: before saves (once a minute while you edit)
  and whenever an agent or a tool changes the file; the newest 50 stay.
  The history panel shows each version's slides and restores one as an
  ordinary edit (⌘Z takes it back).
- **Transitions.** Each slide comes in with a fade (the default), a slide,
  a zoom or a cut (`transition:` in its head, or the Format panel with
  nothing selected); present mode and the HTML file play them, the
  PowerPoint file gets fade, push and zoom.
- **Linked from tasks and chats.** A task's links (its `refs:`) take a
  deck from a list; the chip opens it, and the agent working the task
  gets the deck's folder with the task. In a chat, `presentation:` offers
  the decks and the sent `presentation:<name>` links to the deck. The
  deck's share menu copies that reference and lists the tasks that link
  it.
- **Slide numbers.** On by default, drawn by the theme bottom right
  (not on title and section slides). The Format panel with nothing
  selected turns them off for the deck (`numbers: false` in the
  headmatter) or for one slide (`number: false` in its head). The
  PowerPoint file carries them as slide-number fields, so they keep
  counting when slides move there.
- **Who else is here.** Everyone with the deck open (other people, other
  tabs) shows as an avatar in the bar and a dot on the slide they are on;
  the box they have selected is outlined in their color with their name.
  Click an avatar to go to their slide. It lives in memory only and
  follows the live connection: a closed tab is gone at once.
- **Present.** `…/present[/<n>]` full screen (arrows, space, Escape, N for
  the notes, F for fullscreen, a clock); `…/presenter[/<n>]` is the
  presenter view with the current and the next slide, the notes and the
  clock. PowerPoint, PDF and HTML download from the bar.

**Agents and the deck.** A project chat and every agent see the project's
decks in their context with the format, the theme's pieces and the
commands; agents write `deck.md` directly, put pictures into `assets/`, and
look at the slide images `render --png` writes before handing the deck over.

## Terminal

Turn on `terminal:` in `kraftwerk.yml` (or the switch in settings) and ⌘J
(Ctrl+J outside macOS) opens your own shell at the bottom of every page, in
the workspace's folder. Folding it, reloading or going to another page
leaves it running; it ends with `exit`, its ×, the switch in the settings,
or when kraftwerk restarts.

```yaml
terminal:
  enabled: true
```

The setting is synced with the workspace. Update kraftwerk on every machine
that has it first: a version before 0.134 refuses a `kraftwerk.yml` with a
key it does not know.

It is only for the browser on the machine kraftwerk runs on: a paired
device or a member never gets one, and there is none in a container or a
cloud sandbox. The log says when one was opened, never what is typed.

## Whiteboards

Turn on `whiteboards:` in `kraftwerk.yml` (or the checkbox in settings)
and every project can have whiteboards, and the workspace its own: a free
canvas of sticky notes, shapes, frames, text, arrows and pen strokes that
people and agents think on together.

```yaml
whiteboards:
  root: kraftwerk-data/whiteboards   # default; the workspace's whiteboards (a project's live in projects/<slug>/whiteboards/)
```

```
projects/<slug>/whiteboards/<name>/whiteboard.json   # the board: a title and its elements
projects/<slug>/whiteboards/<name>/exports/          # what `render` wrote: <name>.svg, <name>.png
kraftwerk-data/whiteboards/<name>/…                  # workspace whiteboards, same shape
```

**The file** is the board — the editor, the CLI and an agent all read and
write it, one element a line so a change is one line in a diff:

```json
{
  "title": "Launch plan",
  "elements": [
    {"id":"now","type":"frame","x":0,"y":0,"w":460,"h":330,"text":"Now"},
    {"id":"a","type":"note","x":24,"y":48,"w":180,"h":120,"text":"Pricing page","color":"yellow"},
    {"id":"b","type":"rect","x":560,"y":60,"w":180,"h":90,"text":"Review","color":"blue"},
    {"id":"a-b","type":"arrow","from":"a","to":"b","text":"then"},
    {"id":"h","type":"text","x":0,"y":-80,"text":"Q1 launch","size":32},
    {"id":"p","type":"pen","points":[[600,380],[640,360],[680,390]],"color":"red"}
  ]
}
```

Positions are pixels on an endless canvas (x to the right, y down, any
origin); later elements lie on top.

| type | keys | what it is |
|---|---|---|
| `note` | `x y w h text color size` | a sticky note (180 × 120 without `w`/`h`); its words wrap and shrink to fit |
| `rect`, `ellipse`, `diamond` | `x y w h text color size` | a shape with its words in the middle |
| `frame` | `x y w h text color` | a named area that groups what stands in it; moving it in the editor takes that along |
| `text` | `x y text size color w` | free text; `w` wraps it |
| `arrow`, `line` | `from to text color dashed` | a connector; each end is an element's id (it follows the element, on its outline) or a point `[x, y]` |
| `pen` | `points color width` | a stroke through `[x, y]` points |

Colors are `yellow`, `orange`, `red`, `pink`, `purple`, `blue`, `green`,
`gray`, `white` and `black`. What can be put right when the file is read
is, and is reported as a warning (a missing id is given, an unknown color
or key is left out, a connector whose end names nothing is not drawn);
what cannot be read (no JSON, an unknown type, an element without its
position, an id used twice) is an error that names the element, and the
board's page then shows the file to put right.

```sh
kraftwerk whiteboards [--project <p>] [--all]             # the whiteboards
kraftwerk whiteboards create "<title>" --project relaunch [--from board.json]
kraftwerk whiteboards show launch-plan --project relaunch     # every element with its place and text, the warnings
kraftwerk whiteboards add launch-plan note "Ship it" --color green [--at 120,80] [--size 180x120] [--id ship]
kraftwerk whiteboards add launch-plan arrow --from a --to ship [--dashed]
kraftwerk whiteboards check launch-plan --project relaunch    # exit 1 when the file cannot be read
kraftwerk whiteboards render launch-plan --svg --png [--out <dir>] [--width <px>]
kraftwerk whiteboards remove launch-plan --project relaunch   # into the trash
```

`add` without `--at` puts the element on a free spot right of what is
there. `render --png` draws the board with a headless browser (the one
the slide exports use; `npx playwright install chromium` or an installed
Chrome); `--svg` needs none.

**The canvas** (`#/whiteboards/<name>`, `#/projects/<slug>/whiteboards/<name>`)
is the board with its chat beside it:

- **Tools** in the bar, each with a key: select (V), move the canvas (H),
  sticky note (N), text (T), rectangle (R), ellipse (O), diamond (D),
  frame (F), arrow (A), line (L), pen (P). A click places a note or a shape
  at its usual size, a drag draws it; its words are typed right away. A
  double click on the bare canvas is a sticky note, on an element edits
  its words.
- **Moving around.** The wheel (two fingers on a trackpad) moves the
  canvas, with ⌘ or ctrl (a pinch) it zooms where the pointer is; the
  space bar or the middle button drags it. The percentage at the bottom
  right shows the whole board, the "?" beside it the keys.
- **Selecting.** Click, shift-click, or drag a box over the canvas. What
  is selected moves by dragging or with the arrow keys (shift: ten
  pixels), is sized by its corners, and has a bar above the canvas: its
  color, larger and smaller text, delete (⌫), and under "…" a copy (⌘D),
  to the front or the back. A connector's bar turns it around, makes it dashed, or an
  arrow a line; its ends are dragged onto another element, or into the
  open. ⌘C and ⌘V copy and paste, ⌘A selects everything, ⌘Z and ⇧⌘Z undo
  and redo.
- **Connectors hold on.** An arrow drawn from one element to another keeps
  joining them wherever they are moved; deleting an element takes its
  connectors along.
- **Saved as you go.** Every change is written to `whiteboard.json` half a
  second later. What an agent, the CLI or another window writes meanwhile
  shows on the canvas within seconds; a save over a file that changed is
  merged element by element (what only one side touched is kept from that
  side, the editor's change wins where both changed the same element).
  Undo covers this editor's own steps: once somebody else's change is on
  the board, the steps before it are forgotten, so going back never takes
  their work away.
- **The agent beside it.** The chat panel is the board's chat: "cluster
  these notes by theme", "turn the notes into a flow with arrows". The
  agent gets the file's path and edits it; in every chat of a project (or
  of an agent, for the workspace's boards) the boards are listed with the
  file format and the CLI.
- **Share.** The "…" menu copies the board's reference and downloads it
  as SVG or PNG. `whiteboard:<name>` in a message, a note or a task's
  `refs:` links to the board (`kraftwerk ref whiteboard:<name>`), the ⌘K
  palette finds it, and `![Launch plan](/api/whiteboards/<name>/svg)` shows
  its picture inline in a chat (`?project=<slug>` for a project's board).

A board is among the Artifacts and in the sidebar's list (kind
"Whiteboards"); a row opens the canvas. Removing a board moves its folder to the trash.

## Contacts, places and events

Who, where and when, kept by the workspace itself so people and agents can
point at them reliably. Three features with one shape — turn each on in
`kraftwerk.yml` (or its checkbox in settings):

```yaml
contacts:                         # people and organisations
places:                           # addresses and points of interest
events:                           # dated one-off entries
  root: kraftwerk-data/events     # default kraftwerk-data/<kind>; part of the workspace, synced like agents and knowledge
```

One Markdown file per entry: the typed fields in YAML frontmatter, free
notes in the body. Readable and editable by hand, by agents and by the UI;
versioned with the workspace, deleted into the trash.

```
kraftwerk-data/contacts/anna-meier.md          # title, role, org, email, phone, place, url, tags, records + notes
kraftwerk-data/places/netnode-office.md        # title, address, lat, lng, url, tags, records + notes
kraftwerk-data/events/2026-11-03-kickoff.md    # title, start, end, place, contacts, project, url, tags, records + notes
```

```markdown
---
title: Kickoff
start: 2026-11-03T14:00           # ISO date or date-time; events are one-off (recurrence lives in the calendar entry)
end: 2026-11-03T16:00
place: netnode-office             # a place's slug
contacts: [anna-meier]            # contact slugs
project: relaunch                 # a project's slug
records:
  - kind: calendar
    url: https://calendar.google.com/event?eid=…
---
Agenda: scope, timeline, who does what.
```

**References.** Fields that point at other entries hold slugs, and anything
in the workspace is referenced in text as `kind:slug` — `contact:anna-meier`,
`place:netnode-office`, `event:2026-11-03-kickoff`, and likewise `project:`,
`agent:`, `workflow:`, `repo:`, `vibeable:`, `knowledge:`. The same resolver
serves a project's links, an event's place and contacts, a token in notes or
in a chat reply, the ⌘K palette and the context an agent starts with: a
target that does not exist is reported ("not found"), never an error, and
only these tokens match, so `https:` never does. Projects link to contacts,
places and events like to anything else (`kraftwerk projects link <slug>
contacts anna-meier`), and a project chat starts with them as one-liners.

**Systems of record.** As on a project: where the truth lives outside
kraftwerk — a contact's CRM record and newsletter subscription (`crm`,
`newsletter`), an event's calendar entry (`calendar`), a place on Google
Maps (`google-maps`). A place without a maps record gets a Google Maps link
derived from its coordinates or its address.

**Agents** get a "Contacts, places and events" block in every chat: what
exists, the next events, the token syntax and the CLI — they read and write
the files through it, never by hand:

```bash
kraftwerk contacts                                   # list (--json); places, events the same
kraftwerk contacts create "Anna Meier" --org ACME --email anna@acme.ch --place netnode-office
kraftwerk contacts show anna-meier                   # fields, records, references with their state, notes
kraftwerk contacts set anna-meier --role CTO --email ""   # "" clears a field; --notes-file replaces the notes
kraftwerk places create "NETNODE Office" --address "Zentralstrasse 1, 6003 Luzern" --lat 47.05 --lng 8.3
kraftwerk places show netnode-office                 # prints the Google Maps link
kraftwerk events create "Kickoff" --start 2026-11-03T14:00 --place netnode-office --contacts anna-meier --project relaunch
kraftwerk events --from 2026-11-01 --to 2026-11-30   # the month's events
kraftwerk ref contact:anna-meier                     # ✔ with its label, or ? not found (exit 1); --file notes.md checks a whole file
kraftwerk contacts remove anna-meier                 # to the trash
```

Over the API each kind is its own route family — `contacts.list|get|create|save|delete`,
`places.*`, `events.*` (`GET /api/events?from=&to=`) — and `refs.resolve`
resolves tokens or every reference found in a text. In the inspector each
kind has a list page (`#/contacts`, `#/places`, `#/events`) and an entry's
own page (`#/contacts/<slug>`) has the chat about it
beside it; a place's list shows its contacts, places and events.

## Files

Files are the material of the work, in any format: briefings, contracts,
designs, spreadsheets, deliverables. They are plain folders with two kinds
of owner, chosen by how long a file lives:

```
kraftwerk-data/files/                    # workspace files: shared, outlive any project
kraftwerk-data/projects/<slug>/files/    # a project's files: archived and trashed with the project
```

What belongs to a chat stays with the chat, in `<output>/chats/<id>/attachments/`:
what you attached, what the agent showed, and what it made in a chat without a
project. The browser lists these under **Chats**, a folder per chat by its
title, to look at, copy and download; nothing is changed there, since the
conversation points at them. They are part of the chat: not in git, and in the
trash with it when the chat is deleted.

A file an agent makes or changes in a chat — in the chat's own folder, the
workspace's files or a project's — shows as a card under its reply. A click
opens it on its own page (`#/file/<scope>/<path>`) with the chat beside it, and
it is one of the things the chat has in context. A turn shows at most twelve;
source code in a repository and the scratch folder are left out.

Agents own no files. They work in the project's files when they work on
a project, and may link workspace folders in `agent.yml` (`files: [contracts]`)
the way they link knowledge. Every session's context names the folders, the
file count and the latest changes, not every file, and tells the agent to put
what it produces in the project's `files/deliverables/`; without a project it
stays with the chat, in the chat's own folder. Because they are plain folders, agents read and write them like any
directory, and you can drop files in with Finder.

The file browser works like the Finder's column view: one column per folder,
the selected file's preview last (images, PDFs, video, audio, markdown, CSV
and text), arrows to walk, space for Quick Look, return to rename, ⌘⌫ for the
trash. Drag a column's right edge to make it wider or narrower, or
double-click the edge to fit the column to its longest file name; the widths
are remembered in the browser. Drop files anywhere on it to upload into the
open folder. A selected file can be shared through the system's share menu
(where the browser has one for that kind of file), copied, and downloaded. On
the Mac kraftwerk runs on, copy (or ⌘C) puts the file itself on the clipboard,
to paste into Slack, Mail or the Finder; elsewhere the browser copies pictures
and text. It is the
"Files" view of a place: the workspace's (`#/?view=files`) lists its own
files and, under "Project files", every project's files as a folder by the
project's name; a project's shows that project's files. The **files** page
(`#/files`) has the same browser with the workspace and every project on the
left. Files
are versioned in the workspace git; a file over 25 MB stays local, listed in
the files root's own `.gitignore` and marked "local only". Deleting goes to
the trash (`trash/files/…`, mirroring the folders).

Files are not knowledge. A knowledge bundle holds curated, verified concepts,
and a file becomes part of one as evidence, in the bundle's `references/`
folder, which concepts cite in `sources` (OKF §5.1, §6.3).

## Persistent agents

The inspector's "agents" screen turns chat agents into persistent teammates. An
agent is one folder under the project's `agents/` root:

```
agents/max/
  agent.yml     # name, emoji, description, harness, model, effort, workflows, knowledge, vibeables
  system.md     # the agent's system prompt (its role)
  journal.md    # the agent's own memory across sessions (written through `kraftwerk journal`)
```

```yaml
# agents/max/agent.yml
name: Max
emoji: 🛠️
description: Runs and explains this project's workflows
harness: claude        # claude | codex | pi | antigravity (which chat backend runs it)
model: sonnet          # optional; harness default when omitted
effort: medium         # optional: low | medium | high | xhigh | max
workflows: [tagline, website-check]
knowledge: [customer-support]   # OKF bundles the agent consults & maintains
vibeables: [support-dashboard]  # optional: apps under the vibeables root the agent builds & maintains
skills: [report-html]           # optional allowlist; omit = all skills, [] = none
```

Sessions with an agent are ordinary chats scoped `{ kind: "agent", slug }`,
listed per agent in a second sidebar. On the first message the agent gets
its role plus its connected workflows, knowledge bundles and vibeables
injected as context. That context includes how to run workflows
(`KRAFTWERK_YES=1 npx kraftwerk run <workflow> "<request>"`) and how to read
and write knowledge through `kraftwerk knowledge`, with writes stamped with
the agent's own actor, `<slug>/<harness>`. So the agent triggers its own
workflows when a request matches, and keeps its bundles current.

Every agent keeps a journal, `agents/<slug>/journal.md`: what it learned,
decided, promised and finished, one line per entry under a dated heading,
newest first. The recent days (about 4,000 characters) are part of every
new session's context, together with how to add to it:

```bash
kraftwerk journal max                                          # print it
kraftwerk journal max "send the summary on Friday" --kind promised   # learned | decided | promised | done | note
```

The agent's own lines are not signed; a line from anyone else is stamped
with its actor. In the inspector, the agent's context column has a
**journal** tab, where you can also add a note for the agent to remember
(`GET`/`POST /api/agents/:slug/journal`). That is what makes an agent the
same colleague next week, whichever chat you open.

**What needs you.** Everything that blocks an agent, an approval or a
question it asked, plus failures nobody has opened yet, is one list
(`GET /api/attention`), oldest first, each item with its owner: the agent
or the project. The top bar has the one queue for it: the red count
("2 waiting") opens these items from every place, grouped by owner, and a
pick opens one where it lives. The bell beside it keeps the updates —
finished runs and routines, failures already seen. The sidebar's
buttons carry a red count for what waits behind them (Home for Ralv,
Projects, Agents), and so does every row in the Projects and Agents views:
the agent, the project (its own chats and its agents'). Home lists the
waiting items in a card of their own, and what is in progress in a second
one, only while there are any. **next** in the top bar (⌥N) opens the next waiting
item where it lives: the chat, scrolled to the card, which lights up, with
the project's or agent's context beside it. Answer, press next again.
Notification titles name the owner first ("🦊 Lisa needs approval").

Under each agent's name the places show what it is doing now: waiting for
you (an approval or a question, with a red light), working (in which chat,
for how long, with a pulsing light), the next routine due within a day and
a half, or when it was last active (`GET /api/agent-status`).

A chat keeps the agent's own session. The ACP session id is stored with the
chat (`sessions` in `meta.json`), and the next process — after an inspector
restart, or once the idle reaper released the agent — resumes it over
`session/resume`, so the agent continues with its memory rather than with
the transcript as a summary. A session that cannot be resumed (its
transcript is gone) falls back to a fresh one and says so in the thread.
"Fork" branches a chat: a new chat with the same transcript whose agent
continues from a copy of the session (`session/fork`, claude), leaving the
original as it is. Chats over ACP negotiate claude's native subagent and
async task streams: a delegated subagent shows as its own card with its
stream folded underneath, background work (backgrounded shells, monitors)
as task cards that outlive the tool call, and a context compaction as a
"compact" card with the token counts. Session failures the harness reports
(a rate limit, an expired login, a provider outage) arrive structured, not
as prose: a card names the category and the action the harness recommends,
retry, sign in again, or start a fresh session
(`POST /api/chats/:id/reset-session` forgets the stored session id).

A started chat can go on with another harness: the agent pill in the
input's bottom line switches between claude, codex, antigravity and pi
between turns (`POST /api/chats/:id/agent {agent}`). The old agent's
process and session are dropped, the thread marks where the new one took
over, and its models can be picked before the next message. A fresh
session in a chat that had turns before — after a switch, a reset, or pi
after a restart — reads the conversation so far (the person's messages
and the agent's answers, the newest ~60k characters) along with its
context.

The rest of what the adapters announce is in the chat too. The agent's
plan is a checklist card that updates in place. Its questions (Claude's
AskUserQuestion, MCP elicitations) are form cards answered in the thread —
unattended sessions skip an unanswered question after the same deadline as
permissions. A message sent while the agent works is steered into the
running turn instead of waiting (`POST /api/chats/:id/steer`). The header
shows who the agent is signed in as, and in expert mode its context use
and cost plus the model and thinking settings it lets you change live
(`POST /api/chats/:id/config`). The agent's slash commands join the
skills in the `/` menu. Each turn ends with the files the agent says it
changed. Background tasks that can be stopped have a stop button
(`POST /api/chats/:id/task-stop`). Deleting a chat moves it to the trash; the
agent's own sessions go when it is deleted from there, and "continue a session" on the new-chat screen lists
the agent's sessions in the project (`GET /api/agent-sessions`) to pick
one up as a chat.

Files dropped, pasted or attached in the composer go with the message
(`POST /api/chats/:id/attachments`, then `attachments` on the message):
they are stored under the chat's folder, images reach the agent as image
blocks (a screenshot is seen, not described), text files as embedded
resources, everything else by path.

Model and effort ride on backend-specific channels. The claude adapter takes
the model via ACP session options and the thinking budget via
`MAX_THINKING_TOKENS`. Codex gets a `CODEX_CONFIG` env override (`model`,
`model_reasoning_effort`). Pi gets `--model` and `--thinking` flags. Agents
are created and edited in the UI, or by editing the files, since the
definition is read fresh for each new session.


**Told at once.** A task on a cloud board handed to you by someone else
lands in the bell of the workspace on your machines — and as a browser
notification and on a paired phone — within a fraction of a second: the
cloud pokes the machine over its event stream (`/api/machines/stream`, held
by every daemon connected to the cloud, remote access or not), the daemon
fetches what waits and acknowledges it; a poke missed while offline comes
with the next heartbeat. A task for an agent in a work column wakes that
agent on the machine that has it, as a local board does — one machine
claims it, so clones never both start. The agent works it with
`npx kraftwerk tasks … --board @<board>`.
### Repositories

Turn on `repos:` in `kraftwerk.yml` (or the checkbox in settings) and the
workspace gets one folder for the git repositories its agents work on:

```yaml
repos:
  root: kraftwerk-data/repos   # default: repos/ — git-ignored, never synced
```

The folder is the registry. Whatever has a `.git` directly under the root is
a repository, whether the "repositories" screen cloned it, `kraftwerk repos
add <url>` did, or an agent ran `git clone` there. Every entry is read live
from git: origin, branch, head, uncommitted changes, ahead/behind. Each
clone has a page (`#/repos/<name>`, the "changes" button), and that page is
a code editor (Monaco, the editor of VS Code): the clone's files as a tree,
the files you open as tabs, and each of them alone or against the last
commit ("diff", side by side where there is room). ⌘S saves. Beside the
tree are the changed files — tick the ones to commit, write a message,
commit; "discard" takes a file's change back (a new file goes to the trash)
— and the recent commits with the unpushed ones marked, each with its
patch. Pushing, branches and merges stay with the agent and the terminal.
The page polls, so an agent working in the clone is watched live: an open
file follows the disk until you edit it, and a save that would undo a
change made meanwhile is refused and asked about. "Work in this repository"
starts a chat that knows which clone it is about; it opens beside the code.
Secrets (`.env`, keys) are never shown, saved or committed from here, as on
the git screen; files over 2 MB and binaries are not opened.
The list clones by url, fetches and fast-forwards clean clones, and removes
them (refusing while they hold unpushed or uncommitted work). Cloning uses
your own git credentials and never prompts, so a private remote has to work
from a terminal first.

Every agent, and the inspector assistant, gets the list as context: where
the root is, what is cloned, and how to add more with the CLI. So "look at
the widgets repo" works as soon as it is cloned, and "clone
github:org/widgets and look at it" works before.

```bash
kraftwerk repos                                  # name, branch, head, state
kraftwerk repos add github:org/widgets           # or any https / ssh url
kraftwerk repos add <url> --name tools --branch dev
kraftwerk repos add <url> --depth 1              # shallow clone of a large repository
kraftwerk repos update widgets                   # fetch, fast-forward when clean
kraftwerk repos remove widgets [--force]
```

`GET /api/repos` returns the same list for automation. The root must be a
folder inside the project (never the project itself): it is excluded from the
workspace git sync, the first clone adds it to `.gitignore`, and `kraftwerk
doctor` warns when git does not ignore it.

### Skills in chat

Chats, both general ones and agent sessions, can use skills. These are
Claude-style instruction packages, one folder per skill with a `SKILL.md`
holding YAML frontmatter (`name`, `description`) and then the instructions.
Four roots are discovered, each shadowing same-named skills in the roots below
it:

```
<project>/agents/<slug>/skills/<name>/SKILL.md   # private to that one agent
<project>/<skills root>/<name>/SKILL.md          # workspace, git-tracked (kraftwerk.yml `skills`, default skills/)
<project>/.claude/skills/<name>/SKILL.md         # git-tracked, per project
~/.claude/skills/<name>/SKILL.md                 # personal, per user
```

Agent skills are visible only to that agent's sessions and always apply. A
agent's `skills:` allowlist narrows the shared roots only. Manage them in the
agent profile under "own skills", or by editing the files.

Every chat lists its visible skills as context under "## Your skills", so the
agent reaches for one when the request matches. Typing `/` in the composer
opens an autocomplete over them. Sending `/<name> <args>` expands the skill's
SKILL.md into the prompt, which is what makes this work identically on claude,
codex, and pi. On top of that, claude discovers `.claude/skills` natively (a
agent's `skills:` allowlist narrows that via ACP session options) and pi
loads each visible skill folder via `--skill`. Agents take an optional
`skills:` list in `agent.yml`. Omitted means all discovered skills, an empty
list means none, otherwise it is the allowlist. `GET /api/skills` returns
what's discovered.

### Routines, or scheduled prompts

An agent can have routines, cron-scheduled prompts that work like standing
orders for an employee. Definitions live next to the agent in
`agents/<slug>/routines.yml` and are git-tracked. Run state (last run, last
session, errors) lives in `<output>/routines-state.json`.

A routine can also be defined on its own, not on an agent: the workspace's
routines live in `agents/routines.yml`, each with the project it runs in and
who gets the prompt. Both are optional — no `project` runs it for the whole
workspace, no `agent` asks the project's assistant (or Ralv, when there is
no project either):

```yaml
# agents/routines.yml
- id: weekly-digest
  name: Weekly digest
  schedule: "0 9 * * 1"
  prompt: Summarize what happened this week and add it to the project's log.
  project: relaunch      # its runs are filed under the project and briefed with it
  agent: max             # who gets the prompt; leave out for the project's assistant
  enabled: true
```

An agent's own routines look the same, without `agent`:

```yaml
# agents/max/routines.yml
- id: morning-check
  name: Morning check
  schedule: "0 9 * * 1-5"   # 5-field cron (server local time) or @hourly/@daily/@weekly/@monthly
  prompt: |
    Run the website-check workflow for https://example.com and summarize
    anything that regressed since the last run.
  enabled: true
```

The inspector server runs the scheduler in-process, so there is no external
cron to set up. Every due routine opens a fresh session for the agent, posts
the prompt, and shows up in the sessions sidebar titled "⏰ <name>". Routine
sessions run unattended in the harness's own permission mode — your
configured claude default (`auto` or `acceptEdits`; plain `default` is lifted
to `acceptEdits`, `bypassPermissions` is never used) or codex's sandboxed
`agent` preset (never full access). Edits inside the project need no
approval, and the harness keeps deciding what still needs a human — shell
commands, network, files outside the project. Kraftwerk never answers those for you.
The question waits in the thread, the routine row and the agent card show
"needs approval", and you allow or deny when you look; "allow always" is
remembered by the harness so the same routine stops asking. A request nobody
answers within 30 minutes is declined and the routine ends with a summary of
what it could not do.

The top bar collects what happened while you were away. What waits for you —
a session waiting for approval, a question, a failure nobody opened — is in
the queue ("waiting", beside **next**), and counted in front of the tab title, so a
background tab reads "(2) …". The bell keeps the updates: a routine that finished (with the first lines
of its summary) or failed, a workflow run started from the inspector that
ended; a dot marks unread ones. Click an item to jump there. Failure items
carry a "diagnose" button: it opens a chat where the failure is best
understood — the run folder for a failed workflow run, a fresh session of the
same agent for a routine that died mid-run, the kraftwerk-aware chat for a
routine that could not start — and sends a first message that names the
failure, points at the evidence (trace, logs, the failed session's events)
and asks for root cause, fix and how to re-run. Allow browser
notifications once (the bell offers it) and each new item also shows as a
system notification while any inspector tab is open. Items live in
`output/notifications.json`; `GET /api/notifications` lists them,
`POST /api/notifications/read` marks them, `DELETE /api/notifications` clears.

Every routine is listed on **Artifacts** under Routines, with who it asks
and when it fires next. The + there makes a workspace routine — pick the
project (or the whole workspace) and the agent (or the project's assistant)
in the form — and selecting one edits it in place, with "run now" and
delete. An agent's own routines are managed on the agent page, where you can
create, edit and delete them, toggle enabled, hit "run now", and jump to the
last run's session. On the command line a workspace routine is agent `_`:
`kraftwerk routines add _ --name ... --schedule ... --prompt ... [--project
<slug>] [--agent <slug>]`. Schedules missed while the server is down are
skipped, not replayed.

## Knowledge

Alongside runs and chats, a project can keep curated knowledge as
[OKF v0.2](https://github.com/GoogleCloudPlatform/knowledge-catalog/blob/main/okf/SPEC.md)
bundles, the Open Knowledge Format. A bundle is a directory of markdown files
with YAML frontmatter under `knowledge/`, one concept per file. Human-readable,
agent-parseable, diffable in git. The frontmatter describes itself: it carries
provenance (`sources`, `generated`), trust (`verified`), and lifecycle
(`status`, `stale_after`).

```
knowledge/
  customer-support/        # one bundle per subdirectory
    index.md               # derived directory listing (regenerated on every write)
    log.md                 # chronological update history (appended on every write)
    playbooks/refunds.md   # a concept: YAML frontmatter + markdown body
```

The `kraftwerk knowledge` CLI is the enforced write path. `put` stamps
`generated: { by, at }` with the writing actor, appends the bundle log, and
regenerates the derived `index.md`, which is what keeps an agent-maintained
corpus trustable:

```bash
kraftwerk knowledge init customer-support               # new bundle
kraftwerk knowledge put customer-support/playbooks/refunds \
  --file refunds.md --actor helpdesk-agent/claude-sonnet-5
kraftwerk knowledge list customer-support               # concepts + trust tier
kraftwerk knowledge get customer-support/playbooks/refunds   # raw markdown; --json parsed
kraftwerk knowledge search "refund"                     # full-text across bundles
kraftwerk knowledge verify customer-support/playbooks/refunds --by human:user
kraftwerk knowledge validate                            # OKF conformance + warnings
kraftwerk knowledge fsck --fix                          # heal out-of-band edits (reindex)
kraftwerk knowledge remove customer-support             # move the bundle to the trash
```

Actors follow the OKF convention: `<producer>/<version>` for agents,
`human:<id>` for people, `process:<id>` for automation. Consumers derive a
trust tier per concept from that:

- No `verified` field means unverified.
- Verified by a non-human actor means machine-confirmed.
- Verified by a `human:` actor means human-reviewed.

The inspector's Knowledge screen shows bundles, concepts with
trust, status and staleness badges, sources, and the bundle log. The verify
button records a `human:user` verification. "Curate in chat" opens a
knowledge-scoped chat whose agent knows the OKF essentials and writes through
the CLI.

Workflows read and write knowledge through the same CLI via a
[CLI grant](#cli-grants). The trust model stays intact because every agent
write is stamped with its actor:

```yaml
clis:
  npx kraftwerk knowledge: "OKF knowledge base. Read: `list`, `get <bundle>/<path>`, `search <text>`. Write: `put <bundle>/<path> --file <tmp.md> --actor triager/gpt-5.6`. Frontmatter needs `type:`; never edit index.md/log.md by hand."
agents:
  triager:
    clis: [npx kraftwerk knowledge]
```

## The agent's four axes

```ts
export const desloper = defineAgent({
  id: "desloper",
  name: "Lektorat",
  harness: "codex",                 // WHERE it runs: claude (default) | codex | pi | antigravity
  model: "gpt-5.6-sol",             // WHAT thinks, in the harness's naming
  effort: "high",                   // optional: low | medium | high | xhigh | max
  tools: ["Read", "Write", "Edit"], // governance: capability boundary
  persona: `Du bist Lektor:in ...`, // WHO: the system prompt
  clis: {                           // optional: CLI grants, the hint is injected
    git: "Versionierung; nach jedem Schritt committen", // into the persona ONCE
  },
  mcp: {                            // optional: MCP servers (governance, like tools)
    calculator: { command: "node", args: ["/path/to/multiply-server.ts"] },
  },
});
```

The task arrives per phase, so one agent can serve several phases. Phases on
the same harness share one resumed session, where an agent sees the
conversation so far but always speaks with its own persona. Phases on
different harnesses share state through the run files only.

## Building blocks

| Building block | What it does |
| --------- | ------------ |
| `defineAgent` ([src/agent.ts](src/agent.ts)) | persona + model/effort + tools + harness |
| `Run.agentPhase({name, agent, prompt, gates})` ([src/run.ts](src/run.ts)) | spawn, parse envelope, run gates, correct in-session (bounded by `maxGateRetries`) |
| `Run.codePhase(name, fn)` | deterministic step, timed and traced |
| Gates ([src/gates.ts](src/gates.ts)) | post-execution file checks: `fileNonEmpty`, `slotsFilled`, `containsText`, or your own `Gate` |
| Envelope ([src/envelope.ts](src/envelope.ts)) | every phase prompt ends with `envelopeContract(phase)`; `parseEnvelope` enforces it |
| Stats ([src/stats.ts](src/stats.ts)) | per-phase attempts/time/tokens/cost, `run.printSummary()` renders the table |
| `runCli(workflows)` ([src/cli.ts](src/cli.ts)) | registry CLI: `npm start -- <name> [--yes] [--verbose] "<request>"` |
| `trace.jsonl` | every event: phase start/end, tool calls, envelopes, gate results, stats |

## Harnesses

One adapter per runtime ([src/harnesses/](src/harnesses)), all speaking the
same interface ([src/harness.ts](src/harness.ts)):

| | claude (default) | codex | pi |
| --- | --- | --- | --- |
| Process | `claude -p --output-format stream-json` | `codex exec --json` | `pi -p --mode json` |
| Resume | `--resume <id>` | `exec resume <thread-id>` | `--session-id <id>` (create-or-continue) |
| Auth | Claude Code login | ChatGPT login | Claude/ChatGPT OAuth **or** vendor API keys |
| Models | Claude ids | GPT ids | `provider/id`, e.g. `deepseek/deepseek-chat`, `openrouter/...` |
| Hermetic | `--setting-sources ""` | `--ignore-user-config` | `--no-context-files` |
| MCP | `--mcp-config` + `--strict-mcp-config`, allowlist `mcp__<name>` | `-c mcp_servers.*` + `--approve-for-me` (headless approvals) | not supported (own extension system) |
| CLIs | scoped allowlist `Bash(<name>:*)` | sandbox runs them anyway (hint only) | plain `bash` tool (no scoping) |
| Quirks | none | no system-prompt flag (persona prepended to prompt); governance = workspace-write sandbox, not per-tool | `effort` maps 1:1 to `--thinking`; tool names lowercased |

Which harnesses a machine can use, and what each signs in with, is on one
page: **settings → harnesses**. Claude and Codex can be given an API key
there, Claude also a subscription's token (`claude setup-token`) — for a
machine nobody logs in on, such as a sandbox in kraftwerk cloud. What is
entered stays on that machine in `~/.kraftwerk/harness-credentials.json`
(never in the workspace's files, so it is not synced), for one workspace or
for every workspace there, and is handed to chats and runs as the variable
the harness reads. The page shows a key by its last four characters only.

Prerequisites per harness, without a key from the settings:

- **claude** needs Claude Code installed and logged in.
- **codex** needs `brew install --cask codex` and `codex login`.
- **pi** needs `npm install -g @earendil-works/pi-coding-agent`. Anthropic
  models reuse the Claude subscription OAuth, other vendors need their key in
  the env (check with `pi auth check --provider deepseek`).
- **antigravity** needs Google's Antigravity CLI (`agy`) on the PATH and
  logged in (`agy acp --login`). It has no headless CLI mode kraftwerk
  drives: its CLI *is* an ACP server (`agy acp`), so `runs-on: antigravity`
  always runs over the agent protocol, whatever `protocol` says. `model`
  picks one of the models `agy models` lists; `effort` becomes its
  thinking level (low / medium / high; xhigh and max are high) where the
  model has one. MCP servers reach it the protocol's way (session
  `mcpServers`). Chats on it cannot be forked.

### Agent protocol

Phases can also run over the [Agent Client Protocol](https://agentclientprotocol.com)
— the same adapters the inspector's chats use (`claude-agent-acp`,
`codex-acp`), bundled with kraftwerk, so nothing needs to be on the PATH —
except for antigravity, whose own CLI is the adapter (`agy acp`).
Set `protocol: acp` at the top of a workflow (every agent) or on one agent;
`runs-on` still picks the harness (pi has no adapter). The adapter process
stays alive for the whole run, so phases on one harness share a session
like `--resume` does on the CLI. Persona and workspace context travel inside
each phase prompt. On claude the agent's `tools`, CLI grants and MCP servers
become the session's allowlist (settings sources off) and the session is
switched to `acceptEdits`; codex runs in its workspace-write mode,
antigravity in `accept-edits`. A permission request the harness
still raises is declined — nobody watches a workflow run, and kraftwerk
never answers for a human. A programmatic `Run` ends its adapters with
`disposeAcpSessions(runDir)` (the YAML runner does this itself).

```yaml
name: tagline
protocol: acp          # all agents over ACP; per agent: protocol: cli | acp
agents:
  writer:
    runs-on: claude    # or codex
    model: sonnet
```

## YAML workflows

Linear workflows can be pure config, GitHub-Actions-flavored with `steps`,
`runs-on`, and `${{ request }}` / `${{ agent }}`. The canonical form is a
folder. `workflow.yml` holds agents and steps, long prompts live as files next
to it. Load it with `loadWorkflow(path)` and register it like any other
workflow:

```
src/workflows/tagline/
  workflow.yml            # agents inline + steps
  prompts/
    analysieren.md        # referenced from a step, may use ${{ request }}
    texten.md
```

```yaml
# yaml-language-server: $schema=https://raw.githubusercontent.com/NETNODEAG/kraftwerk/main/kraftwerk/schema/workflow.schema.json
name: tagline
description: "Tagline Generator (YAML)"
workspace: |
  Dateien: brand.md, tagline.md
agents:
  analyst:
    runs-on: claude              # claude (default) | codex | pi | antigravity
    model: haiku                 # effort: low..max optional
    tools: [Read, Write, Edit, WebFetch]
    persona: |
      Du analysierst Marken ...
steps:
  - name: analysieren
    description: Liest die Website und beschreibt die Marke   # optional: what the step does, for people
    agent: analyst
    prompt: prompts/analysieren.md   # single-line value = file in the folder
    gates:
      - file_non_empty: brand.md
      - contains: { file: brand.md, text: "## Tonalitaet", label: Tonalitaet }
```

Running it needs no code at all, because `kraftwerk run tagline "..."`
discovers the folder. Programmatic registration works too:

```ts
const tagline = await loadWorkflow(path.join(import.meta.dirname, "workflows/tagline"));
runCli({ [tagline.name]: tagline });
```

Single-line `prompt:`, `persona:` and `workspace:` values are file references
inside the folder. Multiline values stay inline, and a plain single `.yml`
file with everything inline works too. `${{ agent }}` interpolates the step's
agent id, so three jury steps can share one `prompts/assess.md` that writes
`verdict-${{ agent }}.md`, as the pitch workflow does. The engine appends the
envelope contract to every step prompt itself.

Validation runs against
[`schema/workflow.schema.json`](schema/workflow.schema.json), which is strict:
unknown keys are errors, and editors autocomplete via the
`# yaml-language-server: $schema=…` line. Semantic checks cover agent
references, duplicate steps, variables, and referenced files.

```bash
kraftwerk validate                             # all discovered workflows
kraftwerk validate src/workflows/tagline       # specific paths
npm start -- validate <path>                   # runCli consumers (TS registry)
```

Gates come in four forms: `file_non_empty: <file>`, `slots_filled: <file>`,
`contains: {file, text, label?}`, and `check: <script>` (or
`check: {run, label?}`). The last one is a bash validation script executed in
the run directory. Exit 0 passes. Non-zero fails, and everything the script
printed becomes the failure message, verbatim in the correction prompt.
Single-line values reference a file inside the workflow folder, like `run:`.

Steps take an optional `if:`, holding deterministic preconditions in the same
forms as gates, evaluated against the run directory just before the step. Any
unmet precondition skips the step, traced as `phase_skipped` while the run
continues. This is how you avoid spawning an agent when a previous script
found nothing to do:

```yaml
  - name: triage tickets
    agent: triager
    if:
      - file_non_empty: todo.json    # written by the fetch step only when work exists
    prompt: prompts/triage.md
    gates:
      - check: scripts/validate-triage.sh
```

Living examples:
[`../agent-playground/kraftwerk-data/workflows/tagline/`](../agent-playground/kraftwerk-data/workflows/tagline/)
and [`../agent-playground/kraftwerk-data/workflows/pitch/`](../agent-playground/kraftwerk-data/workflows/pitch/);
`check` and `if` in [`../agent-playground/kraftwerk-data/workflows/helpdesk-check/`](../agent-playground/kraftwerk-data/workflows/helpdesk-check/).
v1 is deliberately linear. Approval loops and AGENTS.md-style context files
stay on the roadmap, and skills exist in chat rather than in workflow runs.
Anything non-linear is a TS workflow.

### MCP servers alongside the workflow

A workflow folder can carry its own MCP servers, and agents opt in by name,
the same governance model as `tools`. Relative files resolve inside the
folder. Absolute paths and `url:` entries hook up external or remote servers:

```yaml
mcp:
  calculator:
    command: node                    # node >= 24 runs TypeScript directly
    args: [mcp/multiply-server.ts]   # file inside the workflow folder
  linear:
    url: https://mcp.linear.app/mcp  # remote streamable HTTP
agents:
  rechner:
    model: sonnet
    tools: [Read, Write]
    mcp: [calculator]                # this agent may use these servers
```

The stdio server is any MCP server, for instance `@modelcontextprotocol/sdk`
with `server.tool(...)` and `StdioServerTransport`, its deps declared in the
consumer's `package.json`. On claude the servers are passed hermetically with
`--strict-mcp-config` and the allowlist gains `mcp__<name>`. On codex they
become `-c mcp_servers.*` overrides and the phase runs with `--approve-for-me`
so headless MCP calls get approved. Combining `runs-on: pi` with `mcp` is
rejected at validation time. Living example:
[`../agent-playground/kraftwerk-data/workflows/rechner/`](../agent-playground/kraftwerk-data/workflows/rechner/).

### CLI grants

For command-line tools that already exist, an MCP server is more than the job
needs. Declare them once and grant them per agent, so no step prompt has to
repeat which CLIs exist or how to call them:

```yaml
clis:                      # command prefix -> one-line usage hint
  my: "CLI fuer my.netnode.ch. Immer --json und -w <workspace-id> verwenden."
  git: ""                  # empty hint = name only
agents:
  reporter:
    tools: [Read, Write]
    clis: [my, git]        # this agent may call these via Bash
```

The hint is injected into the agent's persona ONCE. That is the whole point,
since it keeps step prompts clean.

Each harness handles the grant differently. Claude also scopes the Bash
allowlist to `Bash(<name>:*)`, so the granted prefixes run headless without
approval while everything else keeps claude's default judgment, auto-approving
read-only commands and denying mutating ones. Codex needs nothing, because the
workspace-write sandbox runs commands anyway. Pi has no per-command scoping, so
a grant enables the plain `bash` tool.

## Used by

- [`../agent-playground/`](../agent-playground/) is the in-repo consumer with
  the YAML example workflows: `tagline`, `pitch`, `rechner` with its own
  MCP server, and `website-check` with script steps.
- `nn-content-workflow-2` lives in the local `langgraph/` experiments folder
  outside this repo. It generates the netnode.ch content board and Matomo
  report, and shows the full ADW pattern including the engineer approval gate
  and revision loop.

To scaffold a new workflow, use the repo-root skill `/new-workflow`.

## Third-party models

Dictation in the chat (the microphone in the composer) transcribes on the workspace's own server with
[Whistle](https://huggingface.co/Cactus-Compute/whistle) and the
[Cactus engine](https://huggingface.co/Cactus-Compute/cactus) (WebAssembly build), both by Cactus Compute
under the Apache License 2.0. They are not part of this package: the first dictation downloads them from
Hugging Face, pinned by revision and checksum, into `~/.kraftwerk/models/` together with their `LICENSE`.
`KRAFTWERK_WHISTLE_DIR` names a folder that already holds them (offline machines, sandbox images); whoever
fills such a folder passes the `LICENSE` file along.

## Developer

Source is TypeScript under `src/`. The published package ships compiled
JavaScript and type declarations under `dist/`, built by
`tsc -p tsconfig.build.json`. The bin shim `bin/kraftwerk.js` runs the TS
source via `tsx` whenever `src/` is present, which covers a dev checkout and
`npm link`. Edits are always live, and a stale `dist/` can never shadow them.
Published installs contain no `src/`, so they take the compiled `dist/` path.
`KRAFTWERK_DIST=1 kraftwerk …` forces `dist/` from the checkout, which is
handy for verifying a fresh build.

```bash
npm run typecheck   # tsc --noEmit over src/
npm run validate    # validate the example workflows
npm run build       # clean + compile src/ -> dist/ (JS + .d.ts)
npm link            # global `kraftwerk` command from this checkout (no build needed)
```

### Publishing

`prepublishOnly` runs the build automatically, so publishing is just:

```bash
npm publish         # runs npm run build first via prepublishOnly
```

The `files` field whitelists the tarball: `bin/`, `dist/`, `runner/` (the
Dockerfile for sandboxed runs), `schema/` (the workflow JSON schema), and
`web/dist/` (the prebuilt web UI for `kraftwerk ui`, built by
`prepublishOnly` and served by the dependency-free server compiled into
`dist/server/`). No `src/`, no examples. Check with `npm pack --dry-run`
before a release. Runtime deps stay regular `dependencies`, while `tsx`,
`typescript`, and the inspector's Vite and React toolchain are dev-only, so
consumers install none of them.
