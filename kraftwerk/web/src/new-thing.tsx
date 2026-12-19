import { useState } from "react";
import { api, failure, useApi } from "./api";
import { ChatCard, OpenHere, startChat, useOpen, useProjectChoices } from "./chat-card";
import { ProjectPicker, QUIET_SELECT, RALV, useOwner, useStartSettings, WhoPicker } from "./start-settings";
import { NewEntityForm, type EntityKind } from "./entities";
import { useWorkspaceCloud } from "./cloud-mode";
import { RunForm } from "./run-launcher";
import { Icon, PROJECT_ASSISTANT } from "./shared";
import { Button, Checkbox, Field, FieldRow, FormStack, Modal, Select, TextField } from "./ui";
import { t, tr } from "./i18n";

const enc = encodeURIComponent;

/**
 * Making a new thing happens in a window over where you are: Home's "+" on
 * a kind opens it, and the palette's commands draw the same forms. A chat,
 * a workflow, a skill, a run and a task are asked for in the chat window;
 * a board, a knowledge bundle, a contact, a place and an event need a name.
 */
export type NewKind = "chats" | "workflows" | "skills" | "runs" | "tasks" | "boards" | "knowledge" | EntityKind;
export const NEW_KINDS = new Set<string>(["chats", "workflows", "skills", "runs", "tasks", "boards", "knowledge", "contacts", "places", "events"]);

const TITLES: Record<NewKind, string> = {
  chats: t("New chat"),
  workflows: t("New workflow"),
  skills: t("New skill"),
  runs: t("Run a workflow"),
  tasks: t("New task"),
  boards: t("New board"),
  knowledge: t("New knowledge bundle"),
  contacts: t("New contact"),
  places: t("New place"),
  events: t("New event"),
};

/**
 * The window for a new thing of a kind. `onMade` gets where the new thing
 * shows (Home opens it in its preview); a chat or a run started here opens
 * through the screen's own `OpenHere`, or at its route.
 */
export function NewThingModal({ kind, project, onClose, onMade }: { kind: NewKind; project?: string; onClose: () => void; onMade: (key: string, href: string) => void }) {
  const outer = useOpen();
  return (
    <Modal label={TITLES[kind].toLowerCase()} title={TITLES[kind]} onClose={onClose}>
      <OpenHere.Provider
        value={(href) => {
          onClose();
          outer(href);
          return true;
        }}
      >
        {kind === "chats" && <QuickChat project={project} />}
        {kind === "workflows" && <MakeCard what="workflow" />}
        {kind === "skills" && <MakeCard what="skill" />}
        {kind === "runs" && <QuickRun />}
        {kind === "tasks" && <QuickTask project={project} onMade={(made) => (onClose(), onMade(`tasks:${made.project ?? ""}:${made.board}:${made.slug}`, made.href))} />}
        {kind === "boards" && <NewBoardForm project={project} onCancel={onClose} onMade={(board) => (onClose(), onMade(`boards:${project ?? ""}:${board}`, `${project ? `/projects/${enc(project)}` : ""}/boards/${enc(board)}`))} />}
        {kind === "knowledge" && <NewBundleForm onCancel={onClose} onMade={(name) => (onClose(), onMade(`knowledge:${name}`, `/knowledge/${enc(name)}`))} />}
        {(kind === "contacts" || kind === "places" || kind === "events") && <NewEntityForm kind={kind} onCancel={onClose} onCreated={(slug) => (onClose(), onMade(`${kind}:${slug}`, `/${kind}/${enc(slug)}`))} />}
      </OpenHere.Provider>
    </Modal>
  );
}

/** A new chat: the message, who gets it and in which project, send. Opened in a project, that one is picked. */
export function QuickChat({ project: here }: { project?: string }) {
  const agents = useApi("agents.list", {});
  const projects = useProjectChoices();
  const open = useOpen();
  const [who, setWho] = useState("");
  const [project, setProject] = useState(here ?? "");
  const on = useStartSettings(useOwner(who || undefined, project || undefined));
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const roster = (agents?.agents ?? []).filter((a) => !a.archived);
  return (
    <ChatCard
      label={t("new chat")}
      value={text}
      onChange={setText}
      autoFocus
      inputLabel={t("message")}
      placeholder={t("Ask anything — / for skills, @ for an agent")}
      sendLabel={t("start chat")}
      busy={busy}
      error={error}
      skills
      who={who}
      onWho={setWho}
      attach
      controls={
        <>
          <WhoPicker value={who} onChange={setWho} agents={roster} byDefault={project ? { ...PROJECT_ASSISTANT, sub: t("the project's assistant") } : RALV} />
          <ProjectPicker value={project} onChange={setProject} projects={projects} />
        </>
      }
      expert={on.line}
      hint={project && project === here ? t("a chat in this project") : undefined}
      onSend={async (files) => {
        setBusy(true);
        setError("");
        const r = await startChat({ who: who || undefined, project: project || undefined, harness: on.harness, config: on.config, text, files });
        setBusy(false);
        if ("error" in r) return setError(r.error), false;
        open(r.href);
      }}
    />
  );
}

/** A new workflow or skill is made by asking Ralv for it: say what it should do, the request is worded around it. */
export function MakeCard({ what }: { what: "workflow" | "skill" }) {
  const open = useOpen();
  const on = useStartSettings();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <ChatCard
      label={what === "workflow" ? t("new workflow") : t("new skill")}
      chip={
        <>
          <Icon name={what === "workflow" ? "account_tree" : "extension"} className="ms-sm" /> {what === "workflow" ? t("new workflow") : t("new skill")}
        </>
      }
      chipTitle={what === "workflow" ? t("Ralv builds the workflow from what you describe") : t("Ralv builds the skill from what you describe")}
      value={text}
      onChange={setText}
      autoFocus
      inputLabel={what === "workflow" ? t("what the workflow should do") : t("what the skill should do")}
      placeholder={what === "workflow" ? t("Describe what it should do, step by step if you know") : t("Describe what the skill is for and when to use it")}
      sendLabel={what === "workflow" ? t("ask Ralv to make the workflow") : t("ask Ralv to make the skill")}
      busy={busy}
      disabled={!text.trim()}
      error={error}
      attach
      hint={t("Ralv makes it in a chat")}
      expert={on.line}
      onSend={async (files) => {
        setBusy(true);
        setError("");
        const ask =
          what === "workflow"
            ? `Create a new workflow in this workspace. What it should do:\n\n${text.trim()}`
            : `Create a new skill in this workspace's skills folder. What it is for:\n\n${text.trim()}`;
        const r = await startChat({ harness: on.harness, config: on.config, text: ask, files });
        setBusy(false);
        if ("error" in r) return setError(r.error), false;
        open(r.href);
      }}
    />
  );
}

/** Run a workflow from anywhere: which one, then its launcher. */
function QuickRun() {
  const wfs = useApi("workflows.list", {});
  const list = (wfs?.workflows ?? []).filter((w) => !w.error);
  const [slug, setSlug] = useState("");
  const picked = list.find((w) => w.slug === slug) ?? list[0];
  if (wfs && list.length === 0) return <p className="m-0 text-sm text-fg-2">{t("There is no workflow to run yet.")}</p>;
  return (
    <div className="flex flex-col gap-3">
      <Field label={t("workflow")}>
        <Select aria-label={t("workflow")} value={picked?.slug ?? ""} onChange={(e) => setSlug(e.target.value)}>
          {list.map((w) => (
            <option key={w.slug} value={w.slug}>
              {w.name || w.slug}
            </option>
          ))}
        </Select>
      </Field>
      {picked && <RunForm key={picked.slug} slug={picked.slug} usesRequest={picked.usesRequest} />}
    </div>
  );
}

/** A new task: its title and the board it goes on. */
export function QuickTask({ project, onMade }: { project?: string; onMade?: (t: { project?: string; board: string; slug: string; href: string }) => void }) {
  const boards = useApi("boards.list", { query: { all: "1" } });
  const open = useOpen();
  const [title, setTitle] = useState("");
  const [at, setAt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const list = (boards?.boards ?? []).filter((b) => !project || b.project === project);
  const keyOf = (b: { project?: string; board: string }) => `${b.project ?? ""}/${b.board}`;
  const picked = list.find((b) => keyOf(b) === at) ?? list[0];
  return (
    <ChatCard
      label={t("new task")}
      chip={
        <>
          <Icon name="task_alt" className="ms-sm" /> {t("task")}
        </>
      }
      value={title}
      onChange={(v) => setTitle(v.replace(/\n/g, " "))}
      autoFocus
      minRows={1}
      inputLabel={t("task title")}
      placeholder={t("What needs doing?")}
      sendLabel={t("add task")}
      sendIcon="add"
      busy={busy}
      disabled={!title.trim() || !picked}
      error={error || (boards && list.length === 0 ? t("There is no board yet: make one first (New board).") : "")}
      controls={
        list.length > 0 && (
          <Select aria-label={t("board")} value={picked ? keyOf(picked) : ""} onChange={(e) => setAt(e.target.value)} className={QUIET_SELECT}>
            {list.map((b) => (
              <option key={keyOf(b)} value={keyOf(b)}>
                {b.project && !project ? `${b.project} · ` : ""}
                {b.title}
              </option>
            ))}
          </Select>
        )
      }
      hint={t("lands in the board's todo column")}
      onSend={async () => {
        if (!picked) return false;
        setBusy(true);
        setError("");
        const r = await api.request("tasks.create", { board: picked.board, query: picked.project ? { project: picked.project } : {}, body: { title: title.trim() } });
        setBusy(false);
        if (!r.ok) return setError(failure(r)), false;
        const href = `${picked.project ? `/projects/${enc(picked.project)}` : ""}/boards/${enc(picked.board)}/${enc(r.data.slug)}`;
        if (onMade) onMade({ project: picked.project, board: picked.board, slug: r.data.slug, href });
        else open(href);
      }}
    />
  );
}

function NewBoardForm({ project, onMade, onCancel }: { project?: string; onMade: (board: string) => void; onCancel: () => void }) {
  const [title, setTitle] = useState("");
  const [inCloud, setInCloud] = useState(false);
  // Cloud boards need the workspace in cloud mode (cloud-mode.tsx); in local mode the option says so.
  // Unknown (a paired device, which cannot ask, or an older server): offered as before; the server says no if it must.
  const local = useWorkspaceCloud().cloud?.mode === "local";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const create = async () => {
    const name = title.trim();
    if (!name || busy) return;
    setBusy(true);
    setError("");
    const r = await api.request("boards.create", { body: { title: name, ...(project ? { project } : {}), ...(inCloud ? { cloud: true } : {}) } });
    setBusy(false);
    if (!r.ok) return setError(failure(r));
    onMade(r.data.board);
  };
  return (
    <>
      <NameForm
        label={t("title")}
        inputLabel={t("board title")}
        placeholder={t("e.g. Marketing")}
        value={title}
        onChange={setTitle}
        submit={t("create board")}
        busy={busy}
        error={error}
        onSubmit={create}
        onCancel={onCancel}
        hint={inCloud ? t("Kept in kraftwerk cloud: everyone on the workspace sees and edits it; tasks go to people or agents.") : t("Starts with the columns Draft, Todo, In progress, Review and Done; change them in the board's settings.")}
      />
      {/* Only a workspace board can live in the cloud. */}
      {!project && !local && (
        <Checkbox checked={inCloud} onChange={setInCloud} className="mt-3 text-sm">
          {t("in kraftwerk cloud — shared with everyone on the workspace")}
        </Checkbox>
      )}
      {!project && local && (
        <p className="m-0 mt-3 text-xs text-fg-2">
          <Icon name="cloud" className="ms-sm align-[-3px] text-accent" />{" "}
          {tr("Shared with others? Cloud boards need cloud mode — <1>switch to cloud</1>.", null, <a href="#/settings/cloud" className="text-accent" />)}
        </p>
      )}
    </>
  );
}

function NewBundleForm({ onMade, onCancel }: { onMade: (name: string) => void; onCancel: () => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const create = async () => {
    const n = name.trim();
    if (!n || busy) return;
    setBusy(true);
    setError("");
    const r = await api.request("knowledge.create", { body: { name: n } });
    setBusy(false);
    if (!r.ok) return setError(failure(r));
    onMade(n);
  };
  return <NameForm label={t("name")} inputLabel={t("bundle name")} placeholder={t("e.g. customer-support")} value={name} onChange={setName} submit={t("create bundle")} busy={busy} error={error} onSubmit={create} onCancel={onCancel} hint={t("A folder of pages agents read and keep up to date.")} />;
}

function NameForm(p: { label: string; inputLabel: string; placeholder: string; value: string; onChange: (v: string) => void; submit: string; busy: boolean; error: string; hint: string; onSubmit: () => void; onCancel: () => void }) {
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        p.onSubmit();
      }}
    >
      <FormStack>
        <Field label={p.label} hint={p.hint}>
          <TextField autoFocus value={p.value} aria-label={p.inputLabel} placeholder={p.placeholder} disabled={p.busy} onChange={(e) => p.onChange(e.target.value)} />
        </Field>
        <FieldRow>
          <Button variant="primary" type="submit" icon="add" busy={p.busy} disabled={!p.value.trim() || p.busy}>
            {p.submit}
          </Button>
          <Button variant="quiet" onClick={p.onCancel}>
            {t("cancel")}
          </Button>
          {p.error && <span className="text-sm text-bad">{p.error}</span>}
        </FieldRow>
      </FormStack>
    </form>
  );
}
