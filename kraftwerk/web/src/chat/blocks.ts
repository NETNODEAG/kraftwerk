/** The thread's blocks: the event log replayed into messages, activity, plans, failures and requests. */
import type {
  Attachment,
  ChatPerson,
  Compaction,
  ElicitationField,
  PlanEntry,
  SessionFailure,
  StoredChatEvent,
} from "../types";
import { fileOfKey } from "../shared";

/** Rendered thread block. */
export type Block =
  /** `by`: who sent it (a remote member carries an email). */
  | { kind: "user"; text: string; steered?: boolean; attachments?: Attachment[]; key: string; by?: ChatPerson }
  | { kind: "agent"; text: string; key: string }
  | { kind: "thought"; text: string; key: string }
  /** `note`: what the call is for in the agent's words; `paths`: the files it names. The plain view tells the step by them. */
  | { kind: "tool"; callId: string; title: string; toolKind?: string; status?: string; compaction?: Compaction; note?: string; paths?: string[]; key: string }
  /** A subagent's own stream, nested under the card that announced it. */
  | { kind: "subagent"; sessionId: string; name: string; task: string; state?: string; children: Block[]; key: string }
  /** Background work: lives on after the tool call that started it. */
  | { kind: "task"; taskId: string; name: string; taskType: string; description: string; summary?: string; state?: string; canStop?: boolean; key: string }
  | {
      kind: "permission";
      requestId: string;
      title: string;
      options: Array<{ optionId: string; name: string; kind?: string }>;
      /** What will run, in full, and what it is for in the agent's words. */
      command?: string;
      note?: string;
      paths?: string[];
      resolved: string | null | undefined; // undefined = pending
      key: string;
    }
  | { kind: "error"; text: string; key: string }
  /** The chat went on with another harness from here. */
  | { kind: "switch"; agent: string; from: string; key: string }
  /** A session failure the harness reported; `resolved` once a later turn ended, `retryText` is the message to send again. */
  | { kind: "failure"; failure: SessionFailure; resolved: boolean; retryText?: string; key: string }
  /** The agent's plan, updated in place; `removed` once the agent dropped it. */
  | { kind: "plan"; entries: PlanEntry[]; removed: boolean; key: string }
  | { kind: "files"; paths: string[]; complete: boolean; note?: string; key: string }
  /** The files a turn made or changed, by their list key, under what the agent said: cards that open them. */
  | { kind: "made"; files: string[]; key: string }
  | {
      kind: "question";
      requestId: string;
      message: string;
      fields: ElicitationField[];
      /** undefined = waiting for an answer */
      resolved?: { action: string; content?: Record<string, unknown> };
      key: string;
    };

export function toBlocks(events: StoredChatEvent[]): Block[] {
  const root: Block[] = [];
  const toolIndex = new Map<string, Extract<Block, { kind: "tool" }>>();
  const subIndex = new Map<string, Extract<Block, { kind: "subagent" }>>();
  const taskIndex = new Map<string, Extract<Block, { kind: "task" }>>();
  const failIndex = new Map<string, Extract<Block, { kind: "failure" }>>();
  const questionIndex = new Map<string, Extract<Block, { kind: "question" }>>();
  const permIndex = new Map<string, number>();
  let lastUserText: string | undefined;
  let plan: Extract<Block, { kind: "plan" }> | undefined;
  // The turn's files are told once, at its end; while it runs they are the thread's last block.
  let made: Extract<Block, { kind: "made" }> | undefined;
  let turnFrom = 0;
  const tellMade = (): void => {
    if (!made) return;
    // One the agent put into its reply (`chats show`) is there already.
    const said = root.slice(turnFrom).map((b) => (b.kind === "agent" ? b.text : "")).join("\n");
    const files = made.files.filter((k) => !said.includes(`/attachments/${encodeURIComponent(fileOfKey(k)?.name ?? "")}`));
    if (files.length) root.push({ ...made, files });
    made = undefined;
  };
  for (const ev of events) {
    // A subagent's events nest under its card; an unknown child falls back to the thread.
    const owner = "subagent" in ev && ev.subagent ? subIndex.get(ev.subagent) : undefined;
    const blocks = owner ? owner.children : root;
    const last = blocks[blocks.length - 1];
    switch (ev.type) {
      case "user_message":
        lastUserText = ev.text;
        if (!ev.steered) {
          tellMade();
          turnFrom = root.length;
        }
        blocks.push({ kind: "user", text: ev.text, steered: ev.steered, attachments: ev.attachments, key: `e${ev.seq}`, by: ev.by });
        break;
      case "text":
        if (last?.kind === "agent") last.text += ev.text;
        else blocks.push({ kind: "agent", text: ev.text, key: `e${ev.seq}` });
        break;
      case "thought":
        if (last?.kind === "thought") last.text += ev.text;
        else blocks.push({ kind: "thought", text: ev.text, key: `e${ev.seq}` });
        break;
      case "tool_call": {
        const b: Extract<Block, { kind: "tool" }> = {
          kind: "tool",
          callId: ev.callId,
          title: ev.title,
          toolKind: ev.kind,
          status: ev.status,
          compaction: ev.compaction,
          ...(ev.note ? { note: ev.note } : {}),
          ...(ev.paths ? { paths: ev.paths } : {}),
          key: `e${ev.seq}`,
        };
        toolIndex.set(ev.callId, b);
        blocks.push(b);
        break;
      }
      case "tool_update": {
        const b = toolIndex.get(ev.callId);
        if (b) {
          if (ev.title) b.title = ev.title;
          if (ev.status) b.status = ev.status;
          if (ev.note) b.note = ev.note;
          if (ev.paths) b.paths = ev.paths;
          if (ev.compaction) b.compaction = { ...b.compaction, ...ev.compaction };
        }
        break;
      }
      case "subagent": {
        const b: Extract<Block, { kind: "subagent" }> = {
          kind: "subagent",
          sessionId: ev.sessionId,
          name: ev.name,
          task: ev.task,
          children: [],
          key: `e${ev.seq}`,
        };
        subIndex.set(ev.sessionId, b);
        root.push(b);
        break;
      }
      case "subagent_state": {
        const b = subIndex.get(ev.sessionId);
        if (b) b.state = ev.state;
        break;
      }
      case "task": {
        const b: Extract<Block, { kind: "task" }> = {
          kind: "task",
          taskId: ev.taskId,
          name: ev.name,
          taskType: ev.taskType,
          description: ev.description,
          canStop: ev.canStop,
          state: "running",
          key: `e${ev.seq}`,
        };
        taskIndex.set(ev.taskId, b);
        blocks.push(b);
        break;
      }
      case "task_update": {
        const b = taskIndex.get(ev.taskId);
        if (b) {
          if (ev.description) b.description = ev.description;
          if (ev.summary) b.summary = ev.summary;
          if (ev.state) b.state = ev.state;
        }
        break;
      }
      case "permission_request": {
        // A chat from before the request said what it runs: the call it asks about was announced under the same title.
        const call = ev.command ? undefined : [...toolIndex.values()].reverse().find((c) => c.title === ev.title && c.toolKind === "execute");
        permIndex.set(ev.requestId, blocks.length);
        blocks.push({
          kind: "permission",
          requestId: ev.requestId,
          title: ev.title,
          options: ev.options,
          command: ev.command ?? call?.title,
          note: ev.note ?? call?.note,
          paths: ev.paths,
          resolved: undefined,
          key: `e${ev.seq}`,
        });
        break;
      }
      case "permission_resolved": {
        const i = permIndex.get(ev.requestId);
        if (i != null) (blocks[i] as Extract<Block, { kind: "permission" }>).resolved = ev.optionId;
        break;
      }
      case "error":
        blocks.push({ kind: "error", text: ev.message, key: `e${ev.seq}` });
        break;
      case "agent_switched":
        // The old agent's plan card ends here; the new one starts its own.
        if (plan) plan.removed = true;
        plan = undefined;
        root.push({ kind: "switch", agent: ev.agent, from: ev.from, key: `e${ev.seq}` });
        break;
      case "failure": {
        const { type: _t, seq: _s, ts: _ts, ...failure } = ev;
        const existing = failIndex.get(failure.id);
        // The harness never says "resolved": a new revision replaces the
        // report in place, a later finished turn settles it.
        if (existing && failure.revision >= existing.failure.revision) {
          existing.failure = failure;
          existing.resolved = false;
          existing.retryText = lastUserText;
        } else if (!existing) {
          const b: Extract<Block, { kind: "failure" }> = { kind: "failure", failure, resolved: false, retryText: lastUserText, key: `e${ev.seq}` };
          failIndex.set(failure.id, b);
          root.push(b);
        }
        break;
      }
      case "turn_end":
        for (const b of failIndex.values()) b.resolved = true;
        tellMade();
        break;
      case "touched": {
        const files = ev.things.filter((k) => fileOfKey(k));
        if (!files.length) break;
        made ??= { kind: "made", files: [], key: `e${ev.seq}` };
        made.files = [...made.files.filter((k) => !files.includes(k)), ...files];
        break;
      }
      case "plan":
        // One plan card per agent, in place: it first appears where the
        // agent wrote it and keeps updating there.
        if (ev.entries === null) {
          if (plan) plan.removed = true;
        } else if (plan && !plan.removed) {
          plan.entries = ev.entries;
        } else {
          plan = { kind: "plan", entries: ev.entries, removed: false, key: `e${ev.seq}` };
          root.push(plan);
        }
        break;
      case "files_changed":
        if (ev.paths.length > 0 || ev.uncertainty) {
          root.push({
            kind: "files",
            paths: ev.paths,
            complete: ev.complete,
            ...(ev.uncertainty ? { note: ev.uncertainty } : {}),
            key: `e${ev.seq}`,
          });
        }
        break;
      case "elicitation_request": {
        const b: Extract<Block, { kind: "question" }> = { kind: "question", requestId: ev.requestId, message: ev.message, fields: ev.fields, key: `e${ev.seq}` };
        questionIndex.set(ev.requestId, b);
        root.push(b);
        break;
      }
      case "elicitation_resolved": {
        const b = questionIndex.get(ev.requestId);
        if (b) b.resolved = { action: ev.action, ...(ev.action === "accept" ? { content: ev.content } : {}) };
        break;
      }
      // usage, commands, config, auth render nothing here (see liveState).
    }
  }
  tellMade();
  return root;
}
