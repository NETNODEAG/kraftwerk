# Kraftwerk

<img src="assets/home-light.png" alt="The kraftwerk workspace home: the list of everything that happened with a run that needs a decision on top, and beside it a new chat, the tasks that wait for your review, what is running and what was done today" width="100%"/>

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
Without Node on the machine, the same runs with Docker, agents included:

```bash
mkdir kraftwerk && cd kraftwerk
curl -fsSL https://raw.githubusercontent.com/NETNODEAG/kraftwerk/main/docker/docker-compose.yml -o docker-compose.yml
curl -fsSL https://raw.githubusercontent.com/NETNODEAG/kraftwerk/main/docker/.env.example -o .env

docker compose up -d                   # then open http://localhost:1981
```

Several workspaces run in one kraftwerk with `kraftwerk daemon`, each at
`http://<slug>.localhost:1980`, and the workspace menu in the header
switches between them. Your phone joins from anywhere through the end-to-end
encrypted relay (`kraftwerk remote on`) and a pairing link. [Start and use kraftwerk](kraftwerk/README.md#start-and-use-kraftwerk)
explains all three; [Install](#install) has the details.

## Why teams need it

AI work today lives in individual silos. Personal prompts, Claude Code
sessions, one-off scripts. What one person figures out stays with that person,
and the next colleague starts from zero. Kraftwerk gives a team one place
where that work becomes shared practice.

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

## What's in the workspace

**Projects.** A goal with everything the agents need to reach it in one
folder: a brief, the systems of record where the truth is managed outside
kraftwerk (a Google Drive folder, a my.netnode.ch workspace, a board), and
links to the workspace's knowledge, vibeables, repositories, workflows,
agents, contacts, places and events. Working in a project is chat: every
session opened in it starts
with the brief, the current state, the records and the links as context,
and the agent keeps `state.md` and the dated `log.md` current for the next
session. Systems of record are context, not credentials: the harness still
decides what the agent may call.

```yaml
# kraftwerk-data/projects/relaunch/project.yml
title: Relaunch netnode.ch
status: active          # active | paused | done | archived
goal: Ship the new site on NodeHive by 2026-11-30
harness: claude          # claude | codex | pi — every chat in the project runs on it
model: sonnet            # optional, like an agent's; effort: low … max
records:
  - kind: my-netnode    # my-netnode | google-drive | github | notion | slack | url | ...
    workspace: 22
    url: https://my.netnode.ch/workspace/22
    note: tickets, roadmap and meetings
knowledge: [netnode-helpdesk]
repos: [netnode-frontend]
workflows: [website-check, accessibility-audit]
agents: [max]
contacts: [anna-meier]           # who, where and when, see below
places: [netnode-office]
events: [2026-11-03-kickoff]
```

**Presentations.** Slide decks as folders: a `deck.md` with the slides in
markdown or HTML (Slidev-style: `---` between slides, `layout:` per slide,
`::slot::` markers for a layout's slots, `::notes::` for the speaker notes)
and an `assets/` folder for the pictures. Slides are live HTML in a theme —
a template is `template.yml` (layouts, colors, fonts, ready-made pieces)
plus `theme.css` with its fonts — so a slide can show anything a browser
can: cards, key figures, SVG, charts, embedded pages. The editor works on
the slide itself (select, move with guides, resize, type in place, undo),
present mode and the PDF and PNG exports show the same HTML, and the
PowerPoint export is a native, editable model of the same slots. Projects
have decks under `projects/<slug>/presentations/`, the workspace under
`kraftwerk-data/presentations/`. Switched on by `presentations:` in
`kraftwerk.yml`.

**Whiteboards.** A free canvas of sticky notes, shapes, frames, text,
arrows and pen strokes that people and agents think on together. A board
is a folder with a `whiteboard.json` — a title and a list of elements, one
a line — which the canvas in the browser saves as you go and an agent
edits directly; what either writes shows up for the other within seconds,
merged element by element. `kraftwerk whiteboards` lists, shows, adds to
and renders a board (SVG, and PNG for an agent to look at), and
`whiteboard:<name>` links to one. Projects have boards under
`projects/<slug>/whiteboards/`, the workspace under
`kraftwerk-data/whiteboards/`. Switched on by `whiteboards:` in
`kraftwerk.yml`.

**Boards and tasks.** The work of a project as columns of cards, stored as
plain folders. A board has columns (Draft, Todo, In progress, Review, Done
by default, configured in its `board.md`); a task is a numbered folder with
`task.md` (title, column, assignee, due date, tags, references, and the
task itself in Markdown), `log.md` (newest first: every move, hand-over,
comment and file, stamped with minute and author) and whatever files the
task needs. Projects have boards under `projects/<slug>/boards/`, the
workspace has its own under `kraftwerk-data/boards/`. Agents work the board
through the CLI: `kraftwerk tasks pick` takes the next Todo task, `tasks
log` says what was done, `tasks assign <n> max -m "…"` hands it on with a
note, `tasks move <n> review` gives it back to the humans — and assigning a
task to an agent wakes that agent with the task, its files and its log as
context, on this machine only (events live in the output folder, never in
git). Review tasks count as waiting for you; only a human moves a task to
Done. Switched on by `boards:` in `kraftwerk.yml`.

<img src="assets/board-task-light.png" alt="A board with a task open beside it: the columns with their cards, and the task saying where it stands — the stages it went through, that it waits for your review with the note it was handed over with, the next open step, and how many steps are done" width="100%"/>

```markdown
<!-- kraftwerk-data/projects/relaunch/boards/tasks/tasks/50-write-a-press-release/task.md -->
---
title: Write a press release
status: progress
order: 20
assignee: lisa
due: 2026-11-20
created: 2026-11-05
tags: [pr]
refs: [contact:anna-meier, knowledge:brand-voice]
---
## What
A release for the launch, 300 words, quotes from Anna.

## Done when
- [ ] draft in press-release.md
- [ ] Anna's quote confirmed
```

**Contacts, places and events.** The workspace's own records of who, where
and when, so humans and agents can point at them reliably: one Markdown
file each, the typed fields in YAML frontmatter and free notes in the body.
A contact has a role, an organisation, an email, a phone and the place it
is usually at; a place has an address and coordinates, and gets a Google
Maps link from them; an event has a start and an end, a place, contacts
and a project. Each file can name its systems of record — the CRM and the
newsletter tool for a contact, the calendar entry for an event, Google
Maps for a place. Anything in the workspace is referenced as
`kind:slug` — `contact:anna-meier`, `place:netnode-office`,
`event:2026-11-03-kickoff`, also `project:`, `agent:`, `workflow:`,
`repo:`, `vibeable:`, `knowledge:` — in notes, in a project's files and in
chat; kraftwerk resolves the token, links it in the UI and marks a target
that does not exist. Three features, each switched on by its own block in
`kraftwerk.yml`.

```markdown
<!-- kraftwerk-data/contacts/anna-meier.md -->
---
title: Anna Meier
role: CTO
org: ACME
email: anna@acme.ch
place: netnode-office            # a place's slug
records:
  - kind: crm
    url: https://crm.example/anna
---
Prefers email. Met at event:2026-11-03-kickoff.
```

<img src="assets/project-chat-light.png" alt="A project chat: the session reads the brief and the brand knowledge and writes the draft, with the project's chats, runs and tasks in the list beside it" width="100%"/>

**Agents.** Persistent AI coworkers, each with its own identity and memory,
running on Claude Code, Codex, Pi, and others. An agent has a name, an emoji,
a role, a harness and model to run on, and the workflows and knowledge that
belong to its job. Sessions are conversations with that same agent. Routines
are cron-scheduled prompts, like standing orders. Each one opens a session
when it comes due, runs unattended, and lands in the sidebar for review.

```yaml
# agents/max/agent.yml
name: Max
emoji: 🛠️
description: Runs and explains this project's workflows
harness: claude        # claude | codex | pi
model: sonnet
workflows: [tagline, website-check]
knowledge: [customer-support]   # bundles it consults & maintains
vibeables: [support-dashboard]  # apps it builds & maintains (optional)
```

<img src="assets/agent-chat-light.png" alt="A chat with the support agent in the customer-support project: she reads the shipping-delays playbook and the ticket's carrier case, suggests two changes to the reply, and updates the playbook, which then waits for a person to verify it" width="100%"/>

**Knowledge.** Shared organisational and project context, kept as
[OKF](https://github.com/GoogleCloudPlatform/knowledge-catalog/blob/main/okf/SPEC.md)
bundles. Every page is plain markdown, and its frontmatter records who wrote
it, from what, who confirmed it, and how long it stays current. Agents read
and write these pages in chats and mid-workflow. People browse them like a
wiki, edit in a document editor with autosave, verify with one click, and
export a bundle or a single page as PDF.

<img src="assets/knowledge-light.png" alt="A knowledge page in the editor: who generated it and when, who verified it, when it goes stale, a one-click human verification, and the chat that wrote the page beside it" width="100%"/>

**Skills.** Instruction packages a team writes once and every agent can use.
Type `/` in any chat to invoke one. The same skill works on claude, codex and
pi.

**Files and temp.** The material of the work lives in plain folders:
`kraftwerk-data/files/` for what the workspace shares, `files/` inside a
project for its briefings, drafts and deliverables, both versioned with the
workspace. Scratch work goes elsewhere: every session gets a folder of its
own under `kraftwerk-data/temp/`, handed to the agent process as `TMPDIR`
and `KRAFTWERK_TEMP` and named in its context, so intermediate files,
downloads and one-off scripts land there by themselves instead of in the
files folders or the system temp dir. The temp root is git-ignored; a
chat's folder goes with the chat, idle folders are swept after a week
(`kraftwerk temp`, `kraftwerk temp clean`). A workflow run uses `temp/`
inside its run folder the same way.

**Workflows.** Repeatable multi-step processes. A sequence of agent and script
steps described in YAML, with prompts as markdown files beside it. Run one
from the UI, the CLI, a routine, or CI.

**Verification.** Gates that check the work. A gate reads the files on disk,
asking whether brand.md is non-empty or whether report.html contains
`</html>`, and never trusts what the agent claims. Fail a gate and the agent
fixes it in the same conversation.

**Inspector.** The web UI for all of the above: agents and their sessions,
knowledge, skills, workflows, and live runs with phase timeline, trace and
artifacts. Each workflow page shows its runs as a board — one column per
step plus done, a card per run at the phase it is at, so a run that failed
or is taking long sits where it stopped. A step that needs a person writes
`decision-request.json` into the run folder and waits: the card shows
"decision needed", the run page renders the request as a form, and the answer
lands next to it as a file the step reads on — the note typed there is what
a revise step gets as feedback. A live run can be stopped from its page, a finished one removed,
and a launch that died before writing a trace shows as failed rather than
running forever. The frontend ships prebuilt and the server uses only Node's
standard library, so there is nothing to install at startup.

```bash
npx @netnodeag/kraftwerk ui        # http://localhost:1981
```

<img src="assets/run-light.png" alt="A finished run at full width: the run's files, and the PDF it produced open in the viewer" width="100%"/>

## How it works under the hood

Code owns the control flow. Agents work inside bounded steps. "Agent
proposes, code disposes."

A workflow is a list of steps of two kinds. An agent step spawns one
short-lived CLI process (`claude -p`, `codex exec`, or `pi`), hands it one
task, and reads back a typed JSON envelope with phase, status, artifacts and
summary. Then the step's gates run against the files. Pass every gate and the
run moves on. Fail one and its message goes back to the same agent session for
another try, up to a retry limit. A script step is deterministic code, a bash
script or a TS function, for fetching, rendering, templating, anything that
needs no judgment. Same envelope, same gates, no model.

There is no SDK to bind to, so you can mix models from different vendors in
one workflow and change the model behind a step by editing one line. Steps on
the same harness share one resumed session. Steps on different harnesses share
state only through the run's files. Every run writes a `trace.jsonl` event log
and ends with a table of time, tokens, and cost per step.

## Install

There are three ways to run kraftwerk. They run the same version and the
same commands:

| | You need | Good for |
| --- | --- | --- |
| [npm](#with-npm) | Node 22.22+, an agent harness | daily work: the `kraftwerk` command in every project |
| [npx](#with-npx-nothing-installed) | Node 22.22+, an agent harness | a first look, without installing anything |
| [Docker](#with-docker-no-node-needed) | Docker | a machine without Node; the agent harnesses come with the image |

### With npm

Kraftwerk is on npm as
[`@netnodeag/kraftwerk`](https://www.npmjs.com/package/@netnodeag/kraftwerk).
You need Node 22.22 or newer (24.15 or newer on 24), plus at least one agent harness on your PATH
(Claude Code, Codex, or Pi). `kraftwerk doctor` checks all of it.

Install it globally to get the `kraftwerk` command in every project:

```bash
npm install -g @netnodeag/kraftwerk
kraftwerk --version
```

### With npx, nothing installed

Every command also works prefixed with `npx @netnodeag/kraftwerk`, at the
cost of a download per call. It needs Node and an agent harness, like the
global install:

```bash
npx @netnodeag/kraftwerk --version
```

### With Docker, no Node needed

If the machine has Docker but no Node and npm, kraftwerk runs from a compose
file. The image holds kraftwerk and the Claude Code, Codex and Pi CLIs, so
nothing else has to be installed:

```bash
mkdir kraftwerk && cd kraftwerk
curl -fsSL https://raw.githubusercontent.com/NETNODEAG/kraftwerk/main/docker/docker-compose.yml -o docker-compose.yml
curl -fsSL https://raw.githubusercontent.com/NETNODEAG/kraftwerk/main/docker/.env.example -o .env

docker compose up -d                  # then open http://localhost:1981
```

The first start builds the image, which takes a few minutes. The
workspace is the folder `workspace/` next to the compose file. A folder
without a `kraftwerk.yml` is set up with `kraftwerk init`. To serve a
project you already have, set `KRAFTWERK_WORKSPACE` in `.env` to its path.

Agents need a login. Put `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` in `.env`,
or sign in once inside the container. The login is kept in a volume:

```bash
docker compose exec kraftwerk claude                # then /login
docker compose exec kraftwerk codex login
```

The `kraftwerk` command runs inside the container too. Every command in
this README works with the prefix `docker compose exec kraftwerk`:

```bash
docker compose exec kraftwerk kraftwerk doctor
docker compose exec kraftwerk kraftwerk run hello "What is kraftwerk?"
```

To upgrade, rebuild. `KRAFTWERK_VERSION` in `.env` pins a version, the
default is the latest:

```bash
docker compose build --pull --no-cache && docker compose up -d
```

The port is published to `127.0.0.1` only. Keep it that way: in a container
the UI has no login of its own. Two things differ from an install with npm.
The agents see the workspace folder and nothing else on your machine, and
`run --sandbox` and the daemon with several workspaces are not available.

## Get started

Any project becomes a workspace with one command. Run `init` in the repo you
want to work in:

```bash
cd your-project
kraftwerk init                        # scaffold kraftwerk.yml + kraftwerk-data/ (workflow, agent, knowledge)
kraftwerk doctor                      # preflight: harness CLIs, docker, workflows, env vars
kraftwerk run hello "What is kraftwerk?"
kraftwerk ui                          # open the workspace at http://localhost:1981
```

The same, without a global install:

```bash
cd your-project
npx @netnodeag/kraftwerk init
npx @netnodeag/kraftwerk run hello "What is kraftwerk?"
npx @netnodeag/kraftwerk ui
```

To upgrade later, use "check for updates" in the inspector's info popover
(it installs and relaunches by itself where it may), or install again and
restart any running UI. An inspector serves the version it started with, and
offers a relaunch once a newer one is on disk:

```bash
npm install -g @netnodeag/kraftwerk@latest
kraftwerk workspaces                  # every workspace on this machine, running or not
```

### Write a workflow

A workflow is a folder under `workflows/`. It holds a `workflow.yml` with
agents and gated steps, plus long prompts as markdown files next to it. The
CLI discovers the folder automatically:

```yaml
# workflows/tagline/workflow.yml
# yaml-language-server: $schema=https://raw.githubusercontent.com/NETNODEAG/kraftwerk/main/kraftwerk/schema/workflow.schema.json
name: tagline
description: "Write a tagline from a website"
workspace: |
  Files: brand.md (analysis), tagline.md (result).
agents:
  analyst:
    model: haiku                       # runs-on: claude (default) | codex | pi
    tools: [Read, Write, WebFetch]
    persona: |
      You analyze brands based on their website.
  writer:
    model: sonnet
    tools: [Read, Write]
    persona: prompts/writer-persona.md # single-line value = file in the folder
steps:
  - name: analyze
    agent: analyst
    prompt: prompts/analyze.md         # prompts may use ${{ request }}
    gates:
      - file_non_empty: brand.md
  - name: write
    agent: writer
    prompt: prompts/write.md
    gates:
      - file_non_empty: tagline.md
```

```bash
npx @netnodeag/kraftwerk validate                # strict schema + semantic checks
npx @netnodeag/kraftwerk run tagline "https://example.com"
npx @netnodeag/kraftwerk runs                    # inspect past runs
npx @netnodeag/kraftwerk workspaces              # every workspace this machine ran; workspaces start|stop <name>
```

Prefer not to write it by hand? `npx @netnodeag/kraftwerk create "<what it
should do>"` prints a build brief for a coding agent, which then authors,
validates, and smoke-tests the workflow folder for you. Triggering from CI is
one line (`KRAFTWERK_YES=1 npx @netnodeag/kraftwerk run <name> "..." --json`),
and a shared workflow library in its own repo runs anywhere via
`--from github:org/repo`.

<img src="assets/workflows-dark.png" alt="The workflows screen in the dark theme: every workflow with its steps, its run count and its last outcome" width="100%"/>

### Explore the playground

[`agent-playground/`](agent-playground/) is a complete workspace with real
workflows. `tagline` is a single agent writing one line. `showdown` puts
Claude and Codex on the same brief, has them score each other, and computes
the verdict in a script. `repo-audit` clones a repo, runs security scanners,
makes an agent verify every finding, and renders a report with fix prompts.
`dns-check` has no agent at all: three scripts ask ten public resolvers on
four continents for a domain's records with `dig` and report the consensus.
The same shape, scripts first and an agent only where judgment is needed:
`cert-and-headers-check`, `mail-posture-check`, `lighthouse-trend` and
`broken-link-and-redirect-sweep` are pure scripts with a report and a verdict;
`accessibility-audit` lets an agent turn axe-core findings into a fix list, and
`competitor-watch` lets one explain a diff, but only when a page changed.

```bash
cd agent-playground
npm install
npx kraftwerk list
npx kraftwerk run tagline "https://nodehive.com"
```

## Run anywhere

Locally, a run happens on your machine. The agent CLIs use your existing
logins, commands touch your real files, output lands in `output/`. Use this
for work you trust on code you own.

With `--sandbox`, each run gets its own throwaway Docker container. The
workflow folder mounts read-only, the run directory mounts back to your host
`output/` so trace and artifacts show up live, and secrets come from
`runner.env`. Nothing else on your machine is reachable. That is how you let
an agent pick apart an untrusted repo without handing it your laptop.

```bash
npx kraftwerk runner build                                        # build the image once
npx kraftwerk run --sandbox --ssh repo-audit "git clone git@..."  # isolated container
npx kraftwerk runner ps                                           # list running sandboxes
```

On a server, the compose file from [With Docker](#with-docker-no-node-needed)
works as it is. It publishes the port to the server's `127.0.0.1` only, so
you reach it through an SSH tunnel (`ssh -L 1981:127.0.0.1:1981 you@server`).
To put it on a hostname, a reverse proxy with a login in front is mandatory,
not optional hardening. In a container the UI has no login of its own, and
the chat runs coding agents with full access to the workspace. Name the
hostname in `KRAFTWERK_UI_ALLOWED_HOSTS` (`.env`): under a name it does not
know, the UI asks to pair a device.

Without a server, the relay makes kraftwerk on your own machine reachable
from your phone or another computer, anywhere: no open port, no
certificate, end to end encrypted. `kraftwerk remote on` connects it,
`kraftwerk remote pair` pairs a device. The steps are in
[From anywhere: the relay](kraftwerk/README.md#from-anywhere-the-relay).

Every `kraftwerk ui` also registers with the **kraftwerk cloud** on start
and heartbeats while it runs, so you can see from anywhere which of your
workspaces are up, on which machine, with which agents; sign in there and
claim a workspace with the code it shows under Settings → Cloud. This is
on by default. To keep a workspace out, set `cloud: { enabled: false }` in
its kraftwerk.yml; to turn it off for a whole machine, set
`KRAFTWERK_CLOUD_URL=off`. Details in
[This machine in the kraftwerk cloud](kraftwerk/README.md#this-machine-in-the-kraftwerk-cloud).

## Go deeper

The full YAML reference, gates, MCP servers, CLI grants, knowledge CLI and
harness details are in [`kraftwerk/README.md`](kraftwerk/README.md).
