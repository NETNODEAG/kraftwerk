import { readFile } from "node:fs/promises";
import path from "node:path";
import chalk from "chalk";
import Table from "cli-table3";
import { Command } from "commander";
import type { LoadedWorkflow } from "../yaml.js";
import { applyDotenv } from "../dotenv.js";
import { resolveWorkspace } from "../config.js";
import { LAN_REMOVED, lanOption } from "./lan-removed.js";

/**
 * kraftwerk — the kraftwerk CLI.
 *
 *   kraftwerk init                    scaffold kraftwerk.yml + kraftwerk-data/ (workflow, agent, knowledge)
 *   kraftwerk list                    discover + list workflows (--json, --from)
 *   kraftwerk run [workflow] [text]   run one (prompts interactively if omitted)
 *   kraftwerk runs [show <id>]        inspect past runs from their traces
 *   kraftwerk knowledge ...           Knowledge: OKF bundles (list/get/put/verify/...)
 *   kraftwerk routines ...            scheduled prompts, an agent's or the workspace's (list/add/remove/enable/run/adopt)
 *   kraftwerk whoami                  this machine's identity (handle@machine), the runner routines name
 *   kraftwerk ui                      start the inspector web UI (localhost:1981)
 *   kraftwerk workspaces ...          known workspaces on this machine (list/start/stop/forget)
 *   kraftwerk projects ...            goal-scoped project folders (list/create/show/link/log/remove)
 *   kraftwerk boards|tasks ...        task boards per project or workspace: list/show/create; tasks list/show/create/move/assign/log/pick/remove
 *   kraftwerk presentations ...       slide decks per project or workspace: list/show/create/check/render/remove/templates
 *   kraftwerk whiteboards ...         whiteboards per project or workspace: list/show/create/check/render/remove
 *   kraftwerk contacts|places|events  who, where and when: one Markdown file each (list/show/create/set/remove)
 *   kraftwerk ref <kind:slug>         resolve a reference (contact:anna-meier) or every one in a file
 *   kraftwerk vibeables ...           small apps built live in a chat (list/create/remove)
 *   kraftwerk repos ...               repositories the agents work on (list/add/update/remove)
 *   kraftwerk journal <agent> [entry] an agent's memory across sessions: print it, add a line
 *   kraftwerk trash ...               what was deleted: list, restore, purge, empty
 *   kraftwerk temp [clean]            the sessions' scratch folders (TMPDIR of every agent): list, clean
 *   kraftwerk devices ...             paired devices: list, pair one, revoke one
 *   kraftwerk daemon                  the machine's kraftwerk: every open workspace at <slug>.localhost
 *   kraftwerk cloud [on|off|status]   this machine in the kraftwerk cloud (the daemon registers it)
 *   kraftwerk login / logout          claim this machine into your cloud account (in the browser) / release it
 *   kraftwerk invite [--role owner]   invite a remote member into this workspace (join code + link, via the daemon)
 *   kraftwerk join <link> [folder]    bring a workspace from kraftwerk cloud onto this machine (claim, clone, open)
 *   kraftwerk doctor [--fix]          preflight: harness CLIs, docker, workflows, env, routine runners
 *   kraftwerk validate [paths...]     validate without executing
 *
 * Workflows are auto-discovered under src/workflows/ (or workflows/), from
 * any subdirectory (walk-up to kraftwerk.yml / workflows root / .git). No
 * entry file, no registration, no local install needed — a repo with
 * workflow folders plus `npx kraftwerk` is a complete consumer.
 *
 * Machine use (CI, cron, webhooks): `run --json` prints one JSON result on
 * stdout and moves all narration to stderr; KRAFTWERK_YES=1 = --yes.
 * Exit codes: 0 ok, 2 usage/config error, 3 run failed, 1 unexpected.
 *
 * `--from github:org/repo[@ref]` on list/run executes workflows straight
 * from a git remote (shallow clone cache in ~/.cache/kraftwerk).
 *
 * Starting is most of what a quick command costs, and agents call this CLI
 * all day: a command loads its own module only (SECTIONS below), and what
 * only some commands need (prompts, the spinner, the workflow engine) is
 * imported where it is used.
 */

/** Working directory for list/run: local cwd or the --from remote clone. */
async function resolveBaseDir(from?: string): Promise<string> {
  if (!from) return process.cwd();
  const { isRemoteSpec, resolveRemote } = await import("../remote.js");
  if (!isRemoteSpec(from)) {
    console.error(chalk.red(`--from "${from}" not recognized — expected github:org/repo[@ref] or a git URL.`));
    process.exit(2);
  }
  return (await resolveRemote(from)).dir;
}

const pkg = JSON.parse(
  await readFile(new URL("../../package.json", import.meta.url), "utf8")
);

const program = new Command()
  .name("kraftwerk")
  .description("kraftwerk — agentic workspace for teams: agents, skills, knowledge, workflows, and the inspector UI")
  .version(pkg.version)
  // The project's .env, before any command runs (and so before `kraftwerk
  // ui` spawns its server, and again in that server on every restart). A
  // broken kraftwerk.yml is the command's own error to report, not the hook's.
  .hook("preAction", async () => {
    const project = await resolveWorkspace(process.cwd()).catch(() => null);
    if (project) await applyDotenv(project.root);
  });

/** Workflows and their runs: list, run, init, doctor, runs. */
function addWorkflowCommands(program: Command): void {
  const agentLabel = (workflow: LoadedWorkflow): string =>
    workflow.meta.agents
      .map((a) => {
        const where = [a.harness && a.harness !== "claude" ? a.harness : "", a.protocol === "acp" ? "acp" : ""]
          .filter(Boolean)
          .join("/");
        const harness = where ? `${where}:` : "";
        const effort = a.effort ? `, ${a.effort}` : "";
        return `${a.id} ${chalk.dim(`(${harness}${a.model}${effort})`)}`;
      })
      .join("\n");

  program
    .command("list")
    .description("Discover and list the workflows in the current project")
    .option("--json", "Machine-readable output (JSON on stdout)")
    .option("--from <source>", "Workflows from a git remote: github:org/repo[@ref] or git URL")
    .action(async (opts: { json?: boolean; from?: string }) => {
      const baseDir = await resolveBaseDir(opts.from);
      const spinner = opts.json ? undefined : (await import("ora")).default("Discovering workflows ...").start();
      const { discoverWorkflows } = await import("../discover.js");
      const found = await discoverWorkflows(baseDir);
      spinner?.stop();

      if (opts.json) {
        console.log(
          JSON.stringify(
            found.map((e) => ({
              path: e.path,
              name: e.workflow?.name,
              description: e.workflow?.description,
              steps: e.workflow?.meta.steps,
              requires: e.workflow?.meta.requires,
              agents: e.workflow?.meta.agents.map((a) => ({
                id: a.id,
                model: a.model,
                harness: a.harness ?? "claude",
                protocol: a.protocol ?? "cli",
              })),
              error: e.error,
            })),
            null,
            2
          )
        );
        return;
      }
      if (found.length === 0) {
        console.log(chalk.yellow("No workflows found (expected: src/workflows/ or workflows/ — `kraftwerk init` scaffolds a project)."));
        return;
      }
      const table = new Table({
        head: ["workflow", "description", "steps", "agents"].map((h) => chalk.bold(h)),
        wordWrap: true,
        colWidths: [16, 40, 7, 36],
      });
      for (const entry of found) {
        if (entry.workflow) {
          const requires = entry.workflow.meta.requires;
          table.push([
            chalk.cyan(entry.workflow.name),
            entry.workflow.description +
              (requires.length ? chalk.dim(`\nrequires: ${requires.join(", ")}`) : ""),
            String(entry.workflow.meta.steps.length),
            agentLabel(entry.workflow),
          ]);
        } else {
          table.push([
            chalk.red(path.basename(entry.path)),
            chalk.red(entry.error ?? "unknown error"),
            "—",
            "—",
          ]);
        }
      }
      console.log(table.toString());
    });

  program
    .command("run")
    .description("Run a workflow (prompts interactively for anything missing)")
    .argument("[workflow]", "Workflow name from `kraftwerk list`")
    .argument("[request...]", "The request: topic, URL, project idea, ...")
    .option("--yes", "Auto-confirm approval gates (also: KRAFTWERK_YES=1)")
    .option("--verbose", "Stream the agent narration")
    .option("--json", "Non-interactive: JSON result on stdout, narration on stderr")
    .option("--quiet", "Suppress narration (result/errors only)")
    .option("--from <source>", "Workflows from a git remote: github:org/repo[@ref] or git URL")
    .option("--sandbox", "Run inside the Docker sandbox container (image: kraftwerk-runner)")
    .option("--ssh", "Forward the SSH agent + known_hosts into the sandbox (only with --sandbox)")
    .option("--run-id <id>", "Pin the run folder name (output/runs/<id>), e.g. for external triggers")
    .option("--detach", "Start the run in the background and return at once with its id (gates are auto-confirmed); follow it with `kraftwerk runs wait <id>`")
    .action(async (
      name: string | undefined,
      requestParts: string[],
      opts: {
        yes?: boolean;
        verbose?: boolean;
        json?: boolean;
        quiet?: boolean;
        from?: string;
        sandbox?: boolean;
        ssh?: boolean;
        runId?: string;
        detach?: boolean;
      }
    ) => {
      const machine = !!opts.json;
      const { reportDetachedExit, startDetached } = await import("./runs.js");
      // The background process of a detached run reports how it ended (runs.ts).
      reportDetachedExit();
      const fail = (code: number, message: string): never => {
        if (machine) console.log(JSON.stringify({ ok: false, error: message }));
        console.error(chalk.red(message));
        process.exit(code);
      };

      const baseDir = await resolveBaseDir(opts.from);
      const spinner = machine ? undefined : (await import("ora")).default("Loading workflows ...").start();
      const { discoverWorkflows } = await import("../discover.js");
      const found = await discoverWorkflows(baseDir);
      spinner?.stop();

      const valid = found.filter((e) => e.workflow);
      if (valid.length === 0) fail(2, "No valid workflows found.");

      let entry = name ? valid.find((e) => e.workflow!.name === name) : undefined;
      if (name && !entry) {
        fail(
          2,
          `Workflow "${name}" not found. Available: ${valid.map((e) => e.workflow!.name).join(", ")}`
        );
      }
      if (!entry && machine) fail(2, "No workflow given (--json is non-interactive).");
      entry ??= await (await import("@inquirer/prompts")).select({
        message: "Which workflow?",
        choices: valid.map((e) => ({
          name: `${e.workflow!.name} — ${e.workflow!.description}`,
          value: e,
        })),
      });
      const workflow = entry.workflow!;

      // A workflow whose steps never read ${{ request }} runs without one.
      let request = (requestParts ?? []).join(" ").trim();
      if (!request && workflow.meta.usesRequest) {
        if (machine) fail(2, "No request given (--json is non-interactive).");
        request = (await (await import("@inquirer/prompts")).input({ message: "Request (topic, URL, ...):" })).trim();
        if (!request) fail(2, "No request given.");
      }

      const missing = (await import("../yaml.js")).missingEnv(workflow.meta.requires);
      if (missing.length > 0) {
        fail(2, `Workflow "${workflow.name}" needs environment variables that are missing: ${missing.join(", ")}`);
      }

      if (opts.detach) {
        // The run goes on in a process of its own (runs.ts startDetached): this
        // one has checked that it can start, and says where to look.
        const { resolveWorkspace } = await import("../config.js");
        const { newRunId, runDirFor } = await import("../workflow.js");
        const outBase = opts.from ? path.resolve("output") : (await resolveWorkspace(baseDir)).outputDir;
        const runId = opts.runId ?? newRunId(workflow.name);
        const started = startDetached({
          runId,
          runDir: runDirFor(outBase, runId),
          args: [
            ...(opts.verbose ? ["--verbose"] : []),
            ...(opts.from ? ["--from", opts.from] : []),
            ...(opts.sandbox ? ["--sandbox"] : []),
            ...(opts.ssh ? ["--ssh"] : []),
            "--",
            workflow.name,
            ...(request ? [request] : []),
          ],
        });
        if (machine) console.log(JSON.stringify({ ok: true, detached: true, workflow: workflow.name, request, ...started }, null, 2));
        else {
          console.log(`${chalk.green("started")} ${chalk.cyan(runId)} in the background`);
          console.log(chalk.dim(`  log   ${started.log}`));
          console.log(chalk.dim(`  wait  kraftwerk runs wait ${runId}`));
          console.log(chalk.dim(`  look  kraftwerk runs show ${runId}`));
        }
        return;
      }

      if (opts.sandbox) {
        const { runSandboxed } = await import("../runner/docker.js");
        const { resolveWorkspace } = await import("../config.js");
        const handle = await runSandboxed({
          projectRoot: baseDir,
          outputDir: opts.from ? undefined : (await resolveWorkspace(baseDir)).outputDir,
          workflowPath: entry.path,
          workflowName: workflow.name,
          request,
          runId: opts.runId,
          ssh: !!opts.ssh,
          mode: "attach",
        });
        console.log(chalk.dim(`sandbox ${handle.containerName} → ${handle.runDir}`));
        process.exit(await handle.finished);
      }

      if (opts.runId || !process.env.KRAFTWERK_RUN_DIR) {
        // Root the run dir explicitly: at the project's output dir (honors
        // kraftwerk.yml `output:` and works from subdirs); for remote runs at
        // the caller's cwd — never inside the clone cache.
        const { newRunId, runDirFor } = await import("../workflow.js");
        const { resolveWorkspace } = await import("../config.js");
        const outBase = opts.from ? path.resolve("output") : (await resolveWorkspace(baseDir)).outputDir;
        process.env.KRAFTWERK_RUN_DIR = runDirFor(outBase, opts.runId ?? newRunId(workflow.name));
      }

      // Machine/quiet mode: workflow narration must not pollute stdout — the
      // engine logs via console.log, so reroute it for the duration of the run.
      const realLog = console.log;
      if (machine) console.log = (...args: unknown[]) => console.error(...args);
      else if (opts.quiet) console.log = () => {};

      const autoApprove = !!opts.yes || process.env.KRAFTWERK_YES === "1";
      try {
        const result = await workflow.run({ request, autoApprove, verbose: !!opts.verbose });
        console.log = realLog;
        if (machine) {
          console.log(JSON.stringify({ ok: true, workflow: workflow.name, request, ...result }, null, 2));
        } else if (opts.quiet && result) {
          console.log(`ok ${workflow.name} → ${result.runDir}`);
        }
      } catch (err) {
        console.log = realLog;
        const message = (err as Error).message;
        if (machine) console.log(JSON.stringify({ ok: false, workflow: workflow.name, request, error: message }));
        console.error(chalk.red(message));
        process.exit(3);
      }
    });

  program
    .command("init")
    .description("Scaffold the project: kraftwerk.yml, kraftwerk-data/ (example workflow, agent max, demo knowledge), .gitignore")
    .action(async () => {
      await (await import("./init.js")).runInit(process.cwd());
    });

  program
    .command("doctor")
    .description("Preflight: harness CLIs, docker, workflows, declared environment variables, routine runners, workspace id")
    .option("--fix", "Apply the fixes doctor offers: run unassigned routines here, move routines off a retired identity (both committed), add a workspace id")
    .action(async (opts: { fix?: boolean }) => {
      await (await import("./doctor.js")).runDoctor(process.cwd(), { fix: !!opts.fix });
    });

  const runs = program
    .command("runs")
    .description("Inspect past runs (from output/*/trace.jsonl)");

  runs
    .command("list", { isDefault: true })
    .description("List runs (newest first)")
    .option("--json", "Machine-readable output")
    .action(async (opts: { json?: boolean }) => {
      await (await import("./runs.js")).listRuns(process.cwd(), opts);
    });

  runs
    .command("wait")
    .description("Wait for a run to end: exit 0 ok, 3 failed, 4 still running when the time is up (ask again)")
    .argument("<runId>", "Folder name under output/runs/, see `kraftwerk runs`")
    .option("--timeout <seconds>", "How long to wait at most (default 540 — under a 10-minute command limit)")
    .option("--json", "Machine-readable output")
    .action(async (runId: string, opts: { timeout?: string; json?: boolean }) => {
      await (await import("./runs.js")).waitRun(process.cwd(), runId, opts);
    });

  runs
    .command("show")
    .description("Show one run in detail: phases, gates, cost")
    .argument("<runId>", "Folder name under output/runs/, see `kraftwerk runs`")
    .option("--json", "Machine-readable output (all trace events)")
    .action(async (runId: string, opts: { json?: boolean }) => {
      await (await import("./runs.js")).showRun(process.cwd(), runId, opts);
    });
}

/** The inspector, the sandbox runner, and authoring: ui, runner, create, validate. */
function addToolCommands(program: Command): void {
  program
    .command("ui")
    .description("Start the inspector web UI for this project's runs and workflows")
    .option("--port <port>", "Port for the web UI (default: kraftwerk.yml `port`, else 1981)")
    .option("--output <dir>", "Output directory to inspect (default: the project's output dir)")
    .addOption(lanOption())
    .option("--standalone", "Run a server of its own even when the kraftwerk daemon runs")
    .action(async (opts: { port?: string; output?: string; lan?: boolean; standalone?: boolean }) => {
      if (opts.lan) console.error(chalk.yellow(`⚠ ${LAN_REMOVED}`));
      await (await import("./ui.js")).runUi(process.cwd(), { port: opts.port, output: opts.output, standalone: opts.standalone });
    });

  const runner = program
    .command("runner")
    .description("Manage the Docker sandbox runner (build the image, see/stop running runs)");

  runner
    .command("build")
    .description("Build/update the kraftwerk-runner image")
    .action(async () => {
      const { buildImage, dockerAvailable } = await import("../runner/docker.js");
      if (!dockerAvailable()) {
        console.error(chalk.red("Docker daemon not reachable — is Docker running?"));
        process.exit(1);
      }
      await buildImage();
      console.log(chalk.green("✔ Image kraftwerk-runner built"));
    });

  runner
    .command("ps")
    .description("List running sandbox runs")
    .action(async () => {
      const { listSandboxes } = await import("../runner/docker.js");
      const rows = listSandboxes();
      if (rows.length === 0) {
        console.log(chalk.dim("No running sandbox runs."));
        return;
      }
      for (const r of rows) {
        console.log(`${chalk.cyan(r.runId)}  ${r.workflow}  ${chalk.dim(r.status)}`);
      }
    });

  runner
    .command("stop")
    .description("Stop a running sandbox run")
    .argument("<runId>", "Run-Id (run-...)")
    .action(async (runId: string) => {
      const { stopSandbox } = await import("../runner/docker.js");
      if (stopSandbox(runId.replace(/^kw-/, ""))) {
        console.log(chalk.green(`✔ ${runId} stopped`));
      } else {
        console.error(chalk.red(`No running container for ${runId}.`));
        process.exit(1);
      }
    });

  // LLM-facing, veloop-style: prints a self-contained brief for the agent
  // that then authors the workflow folder with this CLI.
  program
    .command("create")
    .description("Print a brief for an LLM agent that builds a workflow from the description")
    .argument("<spec...>", "What the workflow should do (free text)")
    .action(async (specParts: string[]) => {
      const spec = specParts.join(" ").trim();
      if (!spec) {
        console.error(chalk.red('Description missing. Example: kraftwerk create "A workflow that writes and reviews release notes"'));
        process.exit(1);
      }
      const { findWorkflowsRoot } = await import("../discover.js");
      const { renderCreateBrief } = await import("./create-brief.js");
      const root = await findWorkflowsRoot(process.cwd());
      console.log(
        renderCreateBrief({
          spec,
          workflowsRoot: root ? path.relative(process.cwd(), root) : undefined,
        })
      );
    });

  program
    .command("validate")
    .description("Validate workflows without executing them (schema + semantics + files)")
    .argument("[paths...]", "workflow.yml files or workflow folders; without paths: all discovered")
    .action(async (paths: string[]) => {
      let targets = paths;
      if (targets.length === 0) {
        const spinner = (await import("ora")).default("Discovering workflows ...").start();
        targets = (await (await import("../discover.js")).discoverWorkflows(process.cwd())).map((e) => e.path);
        spinner.stop();
        if (targets.length === 0) {
          console.log(chalk.yellow("No workflows found."));
          return;
        }
      }
      const { loadWorkflow } = await import("../yaml.js");
      let failures = 0;
      for (const target of targets) {
        try {
          const workflow = await loadWorkflow(target);
          console.log(
            `${chalk.green("✔")} ${target} — ${chalk.cyan(workflow.name)} ` +
              chalk.dim(`(${workflow.meta.steps.length} steps, ${workflow.meta.agents.length} agents)`)
          );
        } catch (err) {
          failures += 1;
          console.error(`${chalk.red("✖")} ${target}\n${chalk.red((err as Error).message)}`);
        }
      }
      process.exit(failures > 0 ? 1 : 0);
    });
}

/**
 * The commands, section by section in the order `--help` lists them: the
 * top-level names a section adds (aliases too) and how it adds them. A
 * command that is asked for by name gets its section only; every section
 * is added when all of them have to be known (`--help`, `help <command>`,
 * a name nobody has). The names are a hint, never the truth: a command
 * that is not there after its section was added gets every section.
 */
const SECTIONS: Array<{ names: string[]; add(program: Command): void | Promise<void> }> = [
  { names: ["list", "run", "init", "doctor", "runs"], add: addWorkflowCommands },
  { names: ["knowledge"], add: async (p) => (await import("./knowledge.js")).registerKnowledgeCommands(p) },
  { names: ["routines"], add: async (p) => (await import("./routines.js")).registerRoutineCommands(p) },
  { names: ["workspaces"], add: async (p) => (await import("./workspaces.js")).registerWorkspaceCommands(p) },
  { names: ["projects"], add: async (p) => (await import("./projects.js")).registerProjectCommands(p) },
  { names: ["boards", "tasks"], add: async (p) => (await import("./boards.js")).registerBoardCommands(p) },
  { names: ["presentations", "decks"], add: async (p) => (await import("./presentations.js")).registerPresentationCommands(p) },
  { names: ["whiteboards", "whiteboard"], add: async (p) => (await import("./whiteboards.js")).registerWhiteboardCommands(p) },
  { names: ["contacts"], add: async (p) => (await import("./entities.js")).registerContactCommands(p) },
  { names: ["places"], add: async (p) => (await import("./entities.js")).registerPlaceCommands(p) },
  { names: ["events"], add: async (p) => (await import("./entities.js")).registerEventCommands(p) },
  { names: ["ref"], add: async (p) => (await import("./entities.js")).registerRefCommand(p) },
  { names: ["repos"], add: async (p) => (await import("./repos.js")).registerRepoCommands(p) },
  { names: ["vibeables"], add: async (p) => (await import("./vibeables.js")).registerVibeableCommands(p) },
  { names: ["trash"], add: async (p) => (await import("./trash.js")).registerTrashCommands(p) },
  { names: ["chats"], add: async (p) => (await import("./chats.js")).registerChatCommands(p) },
  { names: ["temp"], add: async (p) => (await import("./temp.js")).registerTempCommands(p) },
  { names: ["devices"], add: async (p) => (await import("./devices.js")).registerDevicesCommands(p) },
  { names: ["daemon"], add: async (p) => (await import("./daemon.js")).registerDaemonCommand(p) },
  { names: ["remote"], add: async (p) => (await import("./remote.js")).registerRemoteCommand(p) },
  { names: ["journal"], add: async (p) => (await import("./journal.js")).registerJournalCommands(p) },
  { names: ["whoami"], add: async (p) => (await import("./whoami.js")).registerWhoamiCommand(p) },
  { names: ["cloud", "login", "logout"], add: async (p) => (await import("./cloud.js")).registerCloudCommands(p) },
  { names: ["invite"], add: async (p) => (await import("./invite.js")).registerInviteCommand(p) },
  { names: ["join"], add: async (p) => (await import("./join.js")).registerJoinCommand(p) },
  { names: ["ui", "runner", "create", "validate"], add: addToolCommands },
];

const has = (name: string): boolean => program.commands.some((c) => c.name() === name || c.aliases().includes(name));

// The command asked for is the first argument, unless that is an option (`--help`, `--version`).
const asked = process.argv[2] && !process.argv[2].startsWith("-") ? process.argv[2] : undefined;
const mine = SECTIONS.filter((s) => asked !== undefined && s.names.includes(asked));
for (const s of mine) await s.add(program);
if (asked === undefined || !has(asked)) for (const s of SECTIONS) if (!mine.includes(s)) await s.add(program);

await program.parseAsync(process.argv);
