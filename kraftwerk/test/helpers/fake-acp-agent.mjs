// A scripted stand-in for an ACP adapter (KRAFTWERK_ACP_ADAPTER): no model,
// no tools, nothing runs. Each prompt asks the client for one permission
// ("Run npm install"), or with "ask a question" in the prompt one form
// question, then replies with what the human chose and ends the turn. Lets
// a test produce real waiting requests without spawning a coding agent.
// "make workflow <slug>", "read workflow <slug>", "refine workflow <slug>" and
// "make bundle <name> quietly" write (or only name) files in the session's
// folder, the way an agent's tools would: what a turn links to its chat
// (core/chat/things.ts). "start run <id>" leaves a run's trace as `kraftwerk
// run` does, in the background: a second later, when the turn is over. "think, run and ask" reasons, starts a tool and then
// asks for the permission: a turn that stays open mid-work, for what a list
// says an agent is doing (core/chat/state.ts activityOf). `call this chat
// "<title>"` names the session, as an agent does on its own. "work in steps"
// reads a file, starts a command it describes ("Run the tests") and stays at
// it until a file `.steps-done` appears in the session's folder: a turn that
// works, for what the thread says about the steps (web/src/chat/thread.tsx).
// "write file <path>" writes one, into the chat's own folder for "chat/<name>".
// "ask to push" asks about a shell command with its description; "ask me to
// choose" is a question whose answers each say what they mean (web/src/chat/asks.tsx).
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Readable, Writable } from "node:stream";
import { agent, methods, ndJsonStream, PROTOCOL_VERSION } from "@agentclientprotocol/sdk/unstable";

const stream = ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin));
const m = methods.agent;
let n = 0;
// One setting, the model, so a test can switch it (session/set_config_option); "which model" in a prompt says the current one.
let model = "fast";
// And, like claude and codex, the permission mode with a preset that never asks: kraftwerk must not switch it. "which mode" says the current one.
let mode = "default";
// Where the session works (session/new): the files a prompt asks for are written under it.
let cwd = process.cwd();
const configOptions = () => [
  { id: "model", name: "Model", category: "model", type: "select", currentValue: model, options: [{ value: "fast", name: "Fast" }, { value: "smart", name: "Smart" }] },
  { id: "mode", name: "Mode", category: "mode", type: "select", currentValue: mode, options: [{ value: "default", name: "Default" }, { value: "bypassPermissions", name: "Bypass Permissions" }] },
];
agent({ name: "fake-acp-agent" })
  .onRequest(m.initialize, () => ({ protocolVersion: PROTOCOL_VERSION, agentCapabilities: {}, authMethods: [] }))
  .onRequest(m.session.new, ({ params }) => {
    cwd = params.cwd ?? process.cwd();
    return { sessionId: `fake-${++n}`, configOptions: configOptions() };
  })
  .onRequest(m.session.setConfigOption, ({ params }) => {
    if (params.configId === "mode" && ["default", "bypassPermissions"].includes(params.value)) {
      mode = params.value;
      return { configOptions: configOptions() };
    }
    if (params.configId !== "model" || !["fast", "smart"].includes(params.value)) throw new Error(`no such setting: ${params.configId}=${params.value}`);
    model = params.value;
    return { configOptions: configOptions() };
  })
  .onRequest(m.authenticate, () => ({}))
  .onNotification(m.session.cancel, () => {})
  .onRequest(m.session.prompt, async ({ params, client }) => {
    const text = params.prompt.map((b) => (b.type === "text" ? b.text : "")).join(" ");
    let said;
    if (/(handed to you|created for you|moved to \S+ for you) by /.test(text)) {
      // A board woke this agent for a task (core/board-wake.ts): acknowledge, ask nothing.
      said = `on it: ${/Task (\S+) \(/.exec(text)?.[1] ?? "?"}`;
    } else if (/what did we talk about/i.test(text)) {
      // The earlier turns a fresh session in an ongoing chat is handed (core/chat/context.ts conversationContext): their first message.
      said = `earlier: ${/<conversation>\n(?:\(.*\)\n\n)?Person: ([^\n]*)/.exec(text)?.[1] ?? "none"}`;
    } else if (/remember the word /i.test(text)) {
      said = "noted";
    } else if (/who am i/i.test(text)) {
      // The identity the process was handed (chat/backend.ts identityEnv) and whether a task block briefed it (core/boards.ts).
      said = `agent: ${process.env.KRAFTWERK_AGENT ?? ""}|${process.env.KRAFTWERK_ACTOR ?? ""}|${/## Your task: /.test(text) ? "task" : "no-task"}`;
    } else if (/where is temp/i.test(text)) {
      // What the process was handed for scratch, and whether the prompt briefed it (core/temp.ts).
      said = `temp: ${process.env.KRAFTWERK_TEMP ?? ""}|${process.env.TMPDIR ?? ""}|${/## Temporary files/.test(text) ? "briefed" : "unbriefed"}`;
    } else if (/call this chat "([^"]+)"/.test(text)) {
      // The agent names its own session, the way claude does a few seconds into a first turn (core/chat/state.ts agentTitled).
      const title = /call this chat "([^"]+)"/.exec(text)[1];
      await client.notify(methods.client.session.update, { sessionId: params.sessionId, update: { sessionUpdate: "session_info_update", title } });
      said = `named: ${title}`;
    } else if (/which model/i.test(text)) {
      said = `model: ${model}`;
    } else if (/which mode\b/i.test(text)) {
      said = `mode: ${mode}`;
    } else if (/(make|read|refine) workflow ([a-z0-9-]+)/.test(text)) {
      // A tool call as an agent reports it: "make" writes the file and names it, "read" only names it, "refine" changes it and names the workflow in a command.
      const [, verb, slug] = /(make|read|refine) workflow ([a-z0-9-]+)/.exec(text);
      const file = path.join(cwd, "workflows", slug, "workflow.yml");
      if (verb !== "read") {
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, `name: ${slug}\ndescription: ${verb} at ${Date.now()}\nsteps:\n  - name: go\n    run: echo go\n`);
      }
      const call = verb === "refine" ? { title: `kraftwerk validate ${slug}`, kind: "execute" } : { title: verb === "make" ? "Write workflow.yml" : "Read workflow.yml", kind: verb === "make" ? "edit" : "read", locations: [{ path: file }] };
      await client.notify(methods.client.session.update, { sessionId: params.sessionId, update: { sessionUpdate: "tool_call", toolCallId: `w${Date.now()}`, status: "completed", ...call } });
      // Named as a reference, the way an agent points at what it made.
      said = `${verb}: workflow:${slug}`;
    } else if (/start run ([a-z0-9-]+)/.test(text)) {
      const id = /start run ([a-z0-9-]+)/.exec(text)[1];
      const dir = path.join(cwd, "output", "runs", id);
      setTimeout(() => {
        mkdirSync(dir, { recursive: true });
        // The folder is there before the trace, as with a real run.
        setTimeout(() => writeFileSync(path.join(dir, "trace.jsonl"), JSON.stringify({ ts: new Date().toISOString(), event: "run_start", workflow: "alpha", request: "", chat: process.env.KRAFTWERK_CHAT, steps: [] }) + "\n"), 400);
      }, 1000);
      said = `started: ${id}`;
    } else if (/make bundle ([a-z0-9-]+) quietly/.test(text)) {
      // Files written with no tool call naming them (a script, a harness that reports no paths).
      const name = /make bundle ([a-z0-9-]+) quietly/.exec(text)[1];
      mkdirSync(path.join(cwd, "knowledge", name), { recursive: true });
      writeFileSync(path.join(cwd, "knowledge", name, "index.md"), `# ${name}\n`);
      said = `made: ${name}`;
    } else if (/write file (\S+)( quietly)?/.test(text)) {
      // A file as an agent makes one: "chat/<name>" goes into the chat's own folder, anything else is a path of the workspace. "quietly": no tool call names it.
      const [, rel, quiet] = /write file (\S+)( quietly)?/.exec(text);
      const file = rel.startsWith("chat/") ? path.join(process.env.FAKE_CHATS_DIR ?? path.join(cwd, "output", "chats"), process.env.KRAFTWERK_CHAT ?? "", "attachments", rel.slice(5)) : path.join(cwd, rel);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, `# ${path.basename(file)}\n\nwritten at ${Date.now()}\n`);
      if (!quiet) await client.notify(methods.client.session.update, { sessionId: params.sessionId, update: { sessionUpdate: "tool_call", toolCallId: `f${Date.now()}`, title: "Write", kind: "edit", status: "completed", locations: [{ path: file }] } });
      said = `wrote: ${path.basename(file)}`;
    } else if (/work in steps/i.test(text)) {
      const update = (u) => client.notify(methods.client.session.update, { sessionId: params.sessionId, update: u });
      const done = path.join(cwd, ".steps-done");
      await update({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "read first, then test" } });
      await update({ sessionUpdate: "tool_call", toolCallId: "s-read", title: "Read knowledge/notes.md", kind: "read", status: "completed", locations: [{ path: path.join(cwd, "knowledge", "notes.md") }] });
      // As the Claude adapter sends a shell call: the title is the command, what it is for is in the input's description.
      await update({ sessionUpdate: "tool_call", toolCallId: "s-run", title: "cd /somewhere && npm test 2>&1 | tail -5", kind: "execute", status: "in_progress", rawInput: { command: "npm test", description: "Run the tests" } });
      for (let i = 0; i < 300 && !existsSync(done); i++) await new Promise((r) => setTimeout(r, 100));
      rmSync(done, { force: true });
      await update({ sessionUpdate: "tool_call_update", toolCallId: "s-run", status: "completed" });
      said = "steps done";
    } else if (/ask me to choose/i.test(text)) {
      // As the Claude adapter sends AskUserQuestion: a line that says nothing, the question in the field, its "Other".
      const r = await client.request(methods.client.elicitation.create, {
        sessionId: params.sessionId,
        mode: "form",
        message: "Please answer the following questions.",
        requestedSchema: {
          type: "object",
          properties: {
            question_0: {
              type: "string",
              title: "Access",
              description: "How should I get access to Moco?",
              oneOf: [
                { const: "Set the key (Recommended)", title: "Set the key (Recommended)", description: "You set it in your shell, I use the API." },
                { const: "Use your Chrome", title: "Use your Chrome", description: "I click through the dialogs. Slower." },
              ],
            },
            question_0_custom: { type: "string", title: "Other", description: "Type your own answer", _meta: { claudeCode: { isCustomAnswer: true } } },
          },
        },
      });
      said = `answer: ${JSON.stringify(r?.content ?? null)}`;
    } else if (/ask a question/i.test(text)) {
      const r = await client.request(methods.client.elicitation.create, {
        sessionId: params.sessionId,
        mode: "form",
        message: "Which environment should I deploy to?",
        requestedSchema: { type: "object", properties: { env: { type: "string", title: "environment" } }, required: ["env"] },
      });
      said = `answer: ${JSON.stringify(r ?? null)}`;
    } else {
      if (/think, run and ask/i.test(text)) {
        const update = (u) => client.notify(methods.client.session.update, { sessionId: params.sessionId, update: u });
        await update({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "what to install" } });
        await update({ sessionUpdate: "tool_call", toolCallId: `r${Date.now()}`, title: "npm view", kind: "execute", status: "in_progress" });
      }
      // As the Claude adapter asks about a shell call: the title is the command, what it is for is in the input's description.
      const shell = /ask to push/i.test(text);
      const command = "cd /srv/playbooks; git push -q origin HEAD:master 2>&1 | tail -3; ./check.sh web1 1";
      const r = await client.request(methods.client.session.requestPermission, {
        sessionId: params.sessionId,
        toolCall: {
          toolCallId: `t${Date.now()}`,
          title: shell ? command : "Run npm install",
          kind: "execute",
          status: "pending",
          ...(shell ? { rawInput: { command, description: "Push the commit and check web1" } } : {}),
        },
        options: [
          { optionId: "allow", name: "Allow", kind: "allow_once" },
          ...(shell ? [{ optionId: "always", name: "Yes, and don't ask again for git push", kind: "allow_always" }] : []),
          { optionId: "reject", name: "Reject", kind: "reject_once" },
        ],
      });
      said = r.outcome.outcome === "selected" ? `you chose ${r.outcome.optionId}` : "cancelled";
    }
    await client.notify(methods.client.session.update, { sessionId: params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: said } } });
    return { stopReason: "end_turn" };
  })
  .connect(stream);
