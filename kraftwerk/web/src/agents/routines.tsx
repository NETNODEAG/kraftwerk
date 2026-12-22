import { useState } from "react";
import { api, failure, useApi, type ApiResult } from "../api";
import { refreshAttention, useAttention } from "../attention";
import { Link, navigate, fmtWhen } from "../shared";
import type { RoutineStatus } from "../types";
import { Button, Field, FieldRow, FormStack, Hint, Notice, Panel, PanelRow, PanelRows, Switch, Tag, TextArea, TextField } from "../ui";
import { SUB } from "./shared";
import { t, tn, tr } from "../i18n";

/**
 * Routines: prompts that message an agent on a cron schedule, managed on its
 * profile. Each names its runner (`runs_on: <handle>@<machine>`): it fires
 * only on that machine, and one without a runner fires nowhere until a
 * machine adopts it ("run here" / "run these here").
 */

interface RoutineForm {
  id?: string;
  name: string;
  schedule: string;
  prompt: string;
  enabled: boolean;
  /** Untouched: undefined — the server keeps the runner (a new routine: this machine). "": no runner. */
  runsOn?: string;
  private?: boolean;
}

/** An adopt's result in a line: what now runs here, and whether the commit that tells the other clones went through. */
type AdoptResult = ApiResult<"routines.adopt">;
function adoptOutcome(r: AdoptResult): { note: string; error: string } {
  const n = r.adopted.length;
  if (n === 0) return { note: t("nothing to adopt — already running here"), error: "" };
  const name = r.adopted[0].name;
  const on = r.runsOn;
  if (r.commit && !r.commit.ok) {
    const why = r.commit.error ?? t("Git failed");
    return {
      note: "",
      error:
        n === 1
          ? t("\"{name}\" runs on {on} — routines.yml written, but not committed: {why}", { name, on, why })
          : t("{n} routines run on {on} — routines.yml written, but not committed: {why}", { n, on, why }),
    };
  }
  const note = r.commit
    ? n === 1
      ? t("\"{name}\" runs on {on} now — committed", { name, on })
      : t("{n} routines run on {on} now — committed", { n, on })
    : n === 1
      ? t("\"{name}\" runs on {on} now", { name, on })
      : t("{n} routines run on {on} now", { n, on });
  return { note, error: "" };
}

/** Where a routine fires, seen from here: a quiet chip, a warning when it fires nowhere. */
function RunnerTag({ r }: { r: RoutineStatus }) {
  if (r.runner === "here") return <Tag title={t("runs_on: {runsOn} — this machine fires it", { runsOn: r.runsOn ?? "" })}>{t("runs here")}</Tag>;
  if (r.runner === "unassigned")
    return (
      <Tag tone={r.enabled ? "ask" : "neutral"} title={t("No runs_on — it fires on no machine until one adopts it")}>
        {t("no runner")}
      </Tag>
    );
  if (r.retired)
    return (
      <Tag tone="ask" title={t("{runsOn} is a retired identity of this machine — it fires nowhere until reassigned", { runsOn: r.runsOn ?? "" })}>
        {t("runs on {runsOn} · retired", { runsOn: r.runsOn ?? "" })}
      </Tag>
    );
  return <Tag title={t("Another machine fires it, not this one")}>{t("runs on {runsOn}", { runsOn: r.runsOn ?? "" })}</Tag>;
}

export function RoutinesPanel({ slug }: { slug: string }) {
  const [refresh, setRefresh] = useState(0);
  const data = useApi("agents.routines", { slug }, { refresh });
  const identity = useApi("identity.get", {}, { interval: 60_000 });
  const routines = data?.routines ?? [];
  const [form, setForm] = useState<RoutineForm | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busyId, setBusyId] = useState("");
  const [adopting, setAdopting] = useState("");
  // The fix is workspace-wide ("run these here" adopts every agent's), so the banner counts from attention.
  const runnerItems = (useAttention() ?? []).filter((i) => i.kind === "runner");
  const orphaned = runnerItems.flatMap((i) => i.routines ?? []);
  const hasRetired = runnerItems.some((i) => i.id.startsWith("runner:retired:")) || routines.some((r) => r.retired);
  const orphanedHere = routines.filter((r) => (r.runner === "unassigned" && r.enabled) || r.retired).length;
  const otherAgents = orphaned.filter((x) => x.agent !== slug).length;

  async function post(routine: Omit<RoutineForm, "runsOn"> & { runsOn?: string | null }): Promise<boolean> {
    setError("");
    const res = await api.request("agents.saveRoutine", { slug, body: routine });
    if (!res.ok) {
      setError(failure(res));
      return false;
    }
    return true;
  }

  async function runNow(id: string) {
    setBusyId(id);
    setError("");
    const res = await api.request("agents.runRoutine", { slug, id });
    setBusyId("");
    if (!res.ok) setError(failure(res));
    else if (res.data.chatId) navigate(`/agents/${encodeURIComponent(slug)}/chat/${res.data.chatId}`);
  }

  function adopted(r: AdoptResult) {
    const o = adoptOutcome(r);
    setNote(o.note);
    setError(o.error);
    setRefresh((n) => n + 1);
    refreshAttention();
  }

  async function adoptOne(id: string) {
    setAdopting(id);
    setError("");
    setNote("");
    const res = await api.request("agents.adoptRoutine", { slug, id });
    setAdopting("");
    if (!res.ok) setError(failure(res));
    else adopted(res.data);
  }

  async function adoptAll() {
    setAdopting("*");
    setError("");
    setNote("");
    const res = await api.request("routines.adopt", { body: { retired: hasRetired } });
    setAdopting("");
    if (!res.ok) setError(failure(res));
    else adopted(res.data);
  }

  async function remove(id: string) {
    if (!window.confirm(t("Delete the scheduled prompt \"{id}\"?", { id }))) return;
    await api.request("agents.deleteRoutine", { slug, id }).catch(() => {});
  }

  return (
    <Panel
      title={t("Schedule — prompts that run on their own")}
      actions={
        !form && (
          <Button size="sm" icon="add" onClick={() => setForm({ name: "", schedule: "0 9 * * 1-5", prompt: "", enabled: true })}>
            {t("Schedule a prompt")}
          </Button>
        )
      }
    >
      {routines.length === 0 && !form && (
        <Hint className="px-[18px] py-3 text-xs">
          {t("None — a routine messages this agent on a schedule (cron, server local time) and each run opens a new session with the result.")}
        </Hint>
      )}
      {orphanedHere > 0 && (
        <PanelRow
          icon="event_busy"
          title={tn(orphanedHere, "{n} routine fires nowhere", "{n} routines fire nowhere")}
          action={
            <Button size="sm" icon="download_done" busy={adopting === "*"} onClick={() => void adoptAll()}>
              {adopting === "*" ? t("Adopting…") : t("Run these here")}
            </Button>
          }
        >
          <span className={SUB}>
            {otherAgents > 0
              ? hasRetired
                ? tr("No runner, or a retired identity — makes <1/> the runner of these and {n} on other agents and commits routines.yml", { n: otherAgents }, <code>{identity?.identity ?? t("this machine")}</code>)
                : tr("No runner — makes <1/> the runner of these and {n} on other agents and commits routines.yml", { n: otherAgents }, <code>{identity?.identity ?? t("this machine")}</code>)
              : hasRetired
                ? tr("No runner, or a retired identity — makes <1/> the runner and commits routines.yml", null, <code>{identity?.identity ?? t("this machine")}</code>)
                : tr("No runner — makes <1/> the runner and commits routines.yml", null, <code>{identity?.identity ?? t("this machine")}</code>)}
          </span>
        </PanelRow>
      )}
      {routines.length > 0 && (
        <PanelRows>
          {routines.map((r) => (
            <PanelRow
              key={r.id}
              icon="schedule"
              title={
                <>
                  {r.name}
                  <RunnerTag r={r} />
                  {r.lastError && (
                    <span title={r.lastError}>
                      <Tag tone="bad">{t("error")}</Tag>
                    </span>
                  )}
                  {r.awaitingApproval && r.lastChatId && (
                    <Tag
                      href={`/agents/${encodeURIComponent(slug)}/chat/${r.lastChatId}`}
                      tone="bad"
                      title={t("The last run asked for a permission nobody has answered yet")}
                    >
                      {t("needs approval")}
                    </Tag>
                  )}
                </>
              }
              action={
                <>
                  {r.runner !== "here" && (
                    <Button
                      size="sm"
                      variant="quiet"
                      busy={adopting === r.id}
                      title={identity ? t("Make {identity} its runner and commit routines.yml", { identity: identity.identity }) : t("Make this machine its runner and commit routines.yml")}
                      onClick={() => void adoptOne(r.id)}
                    >
                      {adopting === r.id ? t("Adopting…") : t("Run here")}
                    </Button>
                  )}
                  <Button size="sm" icon="play_arrow" busy={busyId === r.id} onClick={() => runNow(r.id)}>
                    {busyId === r.id ? t("Starting…") : t("Run@@verb")}
                  </Button>
                  <Button
                    size="sm"
                    variant="quiet"
                    onClick={() =>
                      setForm({
                        id: r.id,
                        name: r.name,
                        schedule: r.schedule,
                        prompt: r.prompt,
                        enabled: r.enabled,
                        runsOn: r.runsOn ?? "",
                        private: r.private ?? false,
                      })
                    }
                  >
                    {t("Edit")}
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => void remove(r.id)}>
                    {t("Delete")}
                  </Button>
                  <Switch checked={r.enabled} label={r.enabled ? t("Enabled — click to pause") : t("Paused — click to enable")} onChange={() =>
                      void post({
                        id: r.id,
                        name: r.name,
                        schedule: r.schedule,
                        prompt: r.prompt,
                        enabled: !r.enabled,
                      })
                    } />
                </>
              }
            >
              <span className={SUB}>
                <code>{r.schedule}</code>
                {!r.enabled
                  ? <> · {t("paused")}</>
                  : r.nextRunAt
                    ? <> · {t("next {when}", { when: fmtWhen(r.nextRunAt) })}</>
                    : ""}
                {" · "}
                {r.lastChatId ? (
                  <Link href={`/agents/${encodeURIComponent(slug)}/chat/${r.lastChatId}`}>
                    {t("last run {when}", { when: fmtWhen(r.lastRunAt) })}
                  </Link>
                ) : (
                  t("never ran")
                )}
              </span>
            </PanelRow>
          ))}
        </PanelRows>
      )}
      {form && (
        <FormStack className="max-w-[680px]">
          <FieldRow>
            <Field label={t("Name")} className="flex-1">
              <TextField value={form.name} placeholder={t("e.g. Morning report")} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </Field>
            <Field label={t("Schedule (cron)")} className="w-[200px] max-[900px]:w-auto">
              <TextField className="font-mono" value={form.schedule} placeholder="0 9 * * 1-5" onChange={(e) => setForm({ ...form, schedule: e.target.value })} />
            </Field>
            <label className="flex h-9 cursor-pointer items-center gap-2 text-sm text-fg">
              <input type="checkbox" className="accent-accent" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />
              {t("Enabled")}
            </label>
          </FieldRow>
          <Field label={t("Prompt — what to ask this agent on each run")}>
            <TextArea rows={5} value={form.prompt} placeholder={t("Check ... and summarize what changed.")} onChange={(e) => setForm({ ...form, prompt: e.target.value })} />
          </Field>
          <FieldRow>
            <Field label={t("Runs on — the one machine that fires it")} className="flex-1">
              <TextField
                className="font-mono"
                value={form.runsOn ?? identity?.identity ?? ""}
                placeholder={t("<handle>@<machine> — empty: no runner")}
                onChange={(e) => setForm({ ...form, runsOn: e.target.value })}
              />
            </Field>
            <label className="flex h-9 cursor-pointer items-center gap-2 text-sm text-fg" title={t("Stored in routines.yml; nothing reads it yet")}>
              <input type="checkbox" className="accent-accent" checked={form.private ?? false} onChange={(e) => setForm({ ...form, private: e.target.checked })} />
              {t("Private")}
            </label>
          </FieldRow>
          {identity && (
            <Hint>
              {tr("This machine is <1>{identity}</1>. Empty: no runner — it fires nowhere.", { identity: identity.identity }, <code />)}
            </Hint>
          )}
          <div className="flex items-center gap-2.5">
            <Button
              variant="primary"
              disabled={!form.name.trim() || !form.prompt.trim()}
              onClick={async () => {
                const { runsOn, ...rest } = form;
                // Untouched runner: left out, so the server keeps it (a new routine gets this machine).
                const body = runsOn === undefined ? rest : { ...rest, runsOn: runsOn.trim() || null };
                if (await post(body)) setForm(null);
              }}
            >
              {form.id ? t("Save") : t("Add to the schedule")}
            </Button>
            <Button variant="quiet" onClick={() => (setForm(null), setError(""))}>
              {t("Cancel")}
            </Button>
          </div>
        </FormStack>
      )}
      {(error || note) && (
        <div className="px-[18px] pb-3">
          {error ? <Notice tone="bad">{error}</Notice> : <Notice>{note}</Notice>}
        </div>
      )}
    </Panel>
  );
}
