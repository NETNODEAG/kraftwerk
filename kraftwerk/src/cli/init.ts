import { appendFile, mkdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import chalk from "chalk";
import { absolutePath, CONFIG_SCHEMA_URL, gitignoreHas, newWorkspaceId, SCHEMA_URL } from "../config.js";
import { DOTENV_FILE } from "../dotenv.js";
import { initBundle, writeConcept } from "../okf.js";
import { replaceFile } from "../core/replace-file.js";

/**
 * `kraftwerk init` — make any repository a kraftwerk consumer in one
 * command: kraftwerk.yml (root marker + config), a kraftwerk-data/ tree with
 * a runnable example workflow, a starter agent ("max"), a demo
 * knowledge bundle, and an output ignore entry. Everything is idempotent:
 * existing files are left untouched and reported. A new kraftwerk.yml gets
 * a fresh workspace id (`id: ws_…`); an existing one is not touched —
 * `kraftwerk doctor --fix` adds an id to a file that has none.
 */

const DATA_DIR = "kraftwerk-data";

const configTemplate = (name: string) => `# yaml-language-server: $schema=${CONFIG_SCHEMA_URL}
# kraftwerk project config — also marks the project root for the CLI.
# All fields optional. Docs: https://github.com/NETNODEAG/kraftwerk
id: ${newWorkspaceId()}   # this workspace's identity on every machine and clone — commit it, keep it (a copy of this workspace needs a new one)
name: ${JSON.stringify(name)}   # display name, shown in the inspector header + browser tab
# slug: my-team   # this workspace's address on this machine (my-team.localhost); default: the folder name
icon: "⚡"   # emoji shown as the inspector favicon
port: 1981   # port \`kraftwerk ui\` listens on
workflows: ${DATA_DIR}/workflows   # where workflows live
output: ${DATA_DIR}/output         # where run artifacts land (git-ignored)
knowledge: ${DATA_DIR}/knowledge   # OKF knowledge bundles
agents: ${DATA_DIR}/agents         # agent definitions
skills: ${DATA_DIR}/skills         # workspace skills (shared instruction packages)
# repos:                          # git repositories the agents work on (uncomment both lines to enable)
#   root: ${DATA_DIR}/repos       # clones land here (git-ignored); a bare \`repos:\` uses repos/ instead
# vibeables:                      # small apps built live in a chat with a preview pane (uncomment to enable; one folder per app under ${DATA_DIR}/vibeables, versioned with the workspace)
# projects:                       # goal-scoped folders — brief, systems of record, links to knowledge/vibeables/repos/workflows/agents — that chats work in (uncomment to enable; one folder per project under ${DATA_DIR}/projects)
# contacts:                       # people and organisations, one Markdown file each under ${DATA_DIR}/contacts — referenced as contact:<slug> (uncomment to enable)
# places:                         # addresses and points of interest, one Markdown file each under ${DATA_DIR}/places — referenced as place:<slug> (uncomment to enable)
# events:                         # dated one-off entries with place, contacts and project, one Markdown file each under ${DATA_DIR}/events — referenced as event:<slug> (uncomment to enable)
# boards:                         # tasks as folders in columns (Draft, Todo, In progress, Review, Done) per project and under ${DATA_DIR}/boards — agents are woken when a task is assigned to them (uncomment to enable)
# presentations:                  # slide decks as folders (deck.md + assets) per project and under ${DATA_DIR}/presentations — rendered from a template into PPTX, PDF and slide images (uncomment to enable)
# whiteboards:                    # free canvases of sticky notes, shapes and connectors (whiteboard.json) per project and under ${DATA_DIR}/whiteboards — people and agents think on them together (uncomment to enable)
# terminal:                       # a terminal in the web UI (⌘J): your own shell, only in the browser on this machine (uncomment to enable)
# cloud:                          # the daemon registers this MACHINE with the kraftwerk cloud and lists this workspace (\`kraftwerk login\` claims the machine)
#   enabled: false                # uncomment both lines to leave this workspace out (\`kraftwerk cloud off\` turns the cloud off for the whole machine)
# users:                          # who works here: local (default) = this machine's handle; cloud = people sign in with their kraftwerk cloud account
#   mode: cloud
`;

const WORKFLOW_TEMPLATE = `# yaml-language-server: $schema=${SCHEMA_URL}
name: hello
description: "Example workflow: one agent answers the request in a file"
workspace: |
  Files: answer.md (the result).
agents:
  assistant:
    model: haiku
    tools: [Read, Write, Edit]
    persona: prompts/assistant.md
steps:
  - name: answer
    agent: assistant
    prompt: prompts/answer.md
    gates:
      - file_non_empty: answer.md
`;

const PERSONA_TEMPLATE = `You are a precise assistant. You answer requests concisely and
concretely, and store the result as a file.
`;

const PROMPT_TEMPLATE = `Request: \${{ request }}

Answer the request and write the answer to answer.md
(Markdown, with a short heading).
`;

const AGENT_YML_TEMPLATE = `name: Max - Workflow Runner
emoji: 🛠️
description: Runs and explains this project's workflows
harness: claude
model: sonnet
effort: medium
workflows:
  - hello
knowledge:
  - demo-customer-support
`;

const AGENT_SYSTEM_TEMPLATE = `You are Max, this project's workflow runner. You run and explain the
project's kraftwerk workflows, and you consult the knowledge bundles you
have access to before answering questions they cover.
`;

const SKILL_TEMPLATE = `---
name: daily-summary
description: Summarize what happened in this workspace today (runs, knowledge updates)
---

# Daily summary

When invoked, produce a short summary of today's activity in this workspace:

1. List today's workflow runs and their status.
2. Mention knowledge concepts updated today, if any.
3. Keep it under 10 lines, plain markdown.
`;

const DEMO_BUNDLE = "demo-customer-support";

const DEMO_CONCEPT = `---
type: Playbook
title: Refund handling
description: How support handles refund requests.
tags: [ support, refunds ]
---

# Steps

1. Check the order in the shop backend.
2. Refunds under CHF 50 are approved directly.
`;

/**
 * Write a workspace's first files into `cwd` (created when missing): what
 * `kraftwerk init` does, without a word on the console — the daemon's "new
 * workspace" (hub.create) calls it too. Nothing that exists is overwritten.
 */
export async function scaffoldWorkspace(cwd: string, opts: { name?: string } = {}): Promise<{ created: string[]; skipped: string[] }> {
  const exists = async (p: string) => !!(await stat(p).catch(() => null));
  const created: string[] = [];
  const skipped: string[] = [];

  const put = async (rel: string, content: string) => {
    const abs = path.join(cwd, rel);
    if (await exists(abs)) {
      skipped.push(rel);
      return;
    }
    await mkdir(path.dirname(abs), { recursive: true });
    await replaceFile(abs, content);
    created.push(rel);
  };

  await put("kraftwerk.yml", configTemplate(opts.name?.trim() || path.basename(absolutePath(cwd))));
  await put(`${DATA_DIR}/workflows/hello/workflow.yml`, WORKFLOW_TEMPLATE);
  await put(`${DATA_DIR}/workflows/hello/prompts/assistant.md`, PERSONA_TEMPLATE);
  await put(`${DATA_DIR}/workflows/hello/prompts/answer.md`, PROMPT_TEMPLATE);

  // Agent "max".
  await put(`${DATA_DIR}/agents/max/agent.yml`, AGENT_YML_TEMPLATE);
  await put(`${DATA_DIR}/agents/max/system.md`, AGENT_SYSTEM_TEMPLATE);

  // Example workspace skill.
  await put(`${DATA_DIR}/skills/daily-summary/SKILL.md`, SKILL_TEMPLATE);

  // Demo knowledge bundle, through the canonical OKF write path so
  // index.md and log.md come out consistent.
  const knowledgeRoot = path.join(cwd, DATA_DIR, "knowledge");
  const bundleRel = `${DATA_DIR}/knowledge/${DEMO_BUNDLE}/`;
  if (await exists(path.join(knowledgeRoot, DEMO_BUNDLE))) {
    skipped.push(bundleRel);
  } else {
    await initBundle(knowledgeRoot, DEMO_BUNDLE);
    await writeConcept(knowledgeRoot, DEMO_BUNDLE, "playbooks/refunds", DEMO_CONCEPT, "kraftwerk-init");
    created.push(bundleRel);
  }

  // .gitignore: the output dir, the repos root (clones must never become
  // gitlinks of the workspace repo), the temp root (session scratch, which
  // also carries a .gitignore of its own) and .env (secrets). A missing file gets
  // all in one write; an existing one only the entries it lacks.
  const gitignorePath = path.join(cwd, ".gitignore");
  const gitignore = (await readFile(gitignorePath, "utf8").catch(() => null)) ?? null;
  const entries = [`${DATA_DIR}/output/`, `${DATA_DIR}/repos/`, `${DATA_DIR}/temp/`, DOTENV_FILE];
  if (gitignore === null) {
    await replaceFile(gitignorePath, entries.map((e) => `${e}\n`).join(""));
    created.push(".gitignore");
  } else {
    const missing = entries.filter((e) => !gitignoreHas(gitignore, e.replace(/\/$/, "")));
    if (missing.length === 0) {
      skipped.push(".gitignore");
    } else {
      await appendFile(gitignorePath, `${gitignore.endsWith("\n") ? "" : "\n"}${missing.map((e) => `${e}\n`).join("")}`);
      created.push(`.gitignore (${missing.join(", ")} added)`);
    }
  }

  return { created, skipped };
}

export async function runInit(cwd: string): Promise<void> {
  const { created, skipped } = await scaffoldWorkspace(cwd);
  for (const f of created) console.log(`${chalk.green("✔")} ${f}`);
  for (const f of skipped) console.log(`${chalk.dim("• skipped (exists):")} ${chalk.dim(f)}`);
  console.log(
    `\nNext steps:\n` +
      `  kraftwerk list\n` +
      `  kraftwerk run hello "What is kraftwerk?"\n` +
      chalk.dim(`  (editor validation comes from the $schema line in workflow.yml)`)
  );
}
