import { useEffect, useState } from "react";
import { api, failure, useApi, type ApiResult } from "./api";
import { refreshAttention } from "./attention";
import { ChatCard, startChat, useOpen } from "./chat-card";
import { Icon, Link, fmtWhen, navigate, PROJECT_ASSISTANT, useFeatures } from "./shared";
import { QUIET_SELECT, RALV, WhoPicker } from "./start-settings";
import { ThingTitle } from "./thing-title";
import { Button, EmptyState, Notice, Select, Tag, TextArea, TextField, Loading } from "./ui";
import { t } from "./i18n";

/**
 * A routine, edited where it shows: on its own page (routine-page.tsx). A workspace routine (agents/routines.yml, owner
 * "_") is defined on its own: what to ask and when, the project it runs in
 * (none: the whole workspace) and who gets the prompt (none: the project's
 * assistant, or Ralv). An agent's own routine (agents/<slug>/routines.yml)
 * is edited the same way, except that it always asks its agent and has no
 * project — the agent's profile lists it too.
 */
export type ListedRoutine = ApiResult<"routines.list">["routines"][number];

/** The owner of the workspace's routines, as the API spells it. */
export const WORKSPACE_ROUTINES = "_";
/** The id of the form for a new one (#/routines/_/new). */
export const NEW_ROUTINE = "new";

/** Who gets the prompt, in a few words: the agent, else the project's assistant, else Ralv. */
export const routineWho = (r: Pick<ListedRoutine, "agent" | "project">): string =>
  r.agent ? `${r.agent.emoji ? `${r.agent.emoji} ` : ""}${r.agent.name}` : r.project ? `🧭 ${t("Assistant")}` : "🎩 Ralv";

/** When it fires next, or why it does not. */
export const routineWhen = (r: ListedRoutine): string =>
  !r.enabled
    ? t("paused")
    : r.nextRunAt
      ? t("next {when}", { when: fmtWhen(r.nextRunAt) })
      : r.runner === "unassigned"
        ? t("no runner")
        : r.runner === "elsewhere"
          ? t("runs on {machine}", { machine: r.runsOn ?? "" })
          : r.schedule;

/** Where a run's chat opens: in its project, else with its agent, else with Ralv. */
export const runHref = (r: Pick<ListedRoutine, "agent" | "project">, chatId: string): string =>
  r.project ? `/projects/${encodeURIComponent(r.project)}/chat/${chatId}` : r.agent ? `/agents/${encodeURIComponent(r.agent.slug)}/chat/${chatId}` : `/agents/chats/${chatId}`;

interface Form {
  id?: string;
  name: string;
  schedule: string;
  prompt: string;
  enabled: boolean;
  project: string;
  agent: string;
  /** Untouched: undefined — the server keeps the runner (a new routine: this machine). */
  runsOn?: string;
  private: boolean;
}
const BLANK: Form = { name: "", schedule: "0 9 * * 1-5", prompt: "", enabled: true, project: "", agent: "", private: false };
const formOf = (r: ListedRoutine): Form => ({
  id: r.id,
  name: r.name,
  schedule: r.schedule,
  prompt: r.prompt,
  enabled: r.enabled,
  project: r.project ?? "",
  agent: r.agent?.slug ?? "",
  runsOn: r.runsOn ?? "",
  private: r.private ?? false,
});

function State({ r, error }: { r: ListedRoutine; error?: string }) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-fg-2">
      <code>{r.schedule}</code>
      <span>· {routineWhen(r)}</span>
      {r.runner === "here" ? (
        <Tag title={t("runs_on: {machine} — this machine fires it", { machine: r.runsOn ?? "" })}>{t("runs here")}</Tag>
      ) : r.runner === "unassigned" ? (
        <Tag tone={r.enabled ? "ask" : "neutral"} title={t("No runs_on — it fires on no machine until one adopts it")}>
          {t("no runner")}
        </Tag>
      ) : (
        <Tag tone={r.retired ? "ask" : "neutral"} title={r.retired ? t("A retired identity of this machine — it fires nowhere until reassigned") : t("Another machine fires it, not this one")}>
          {t("runs on {machine}", { machine: r.runsOn ?? "" })}
        </Tag>
      )}
      {r.lastChatId ? <Link href={runHref(r, r.lastChatId)}>{t("last run {when}", { when: fmtWhen(r.lastRunAt) })}</Link> : <span>{t("never ran")}</span>}
      {r.awaitingApproval && r.lastChatId && (
        <Tag href={runHref(r, r.lastChatId)} tone="bad" title={t("The last run asked for a permission nobody has answered yet")}>
          {t("needs approval")}
        </Tag>
      )}
      {(error || r.lastError) && (
        <span title={error || r.lastError}>
          <Tag tone="bad">{t("error")}</Tag>
        </span>
      )}
    </div>
  );
}

export function RoutineForm({ owner, id, inHead, onOpen }: { owner: string; id: string; /** On its own page: the name is in the head there. */ inHead?: boolean; onOpen: (key: string | undefined) => void }) {
  const features = useFeatures();
  const data = useApi("routines.list", {}, { interval: 30_000 });
  const agents = useApi("agents.list", {}, { interval: 60_000 });
  const projects = useApi("projects.list", features.projects ? {} : null, { interval: 60_000 });
  const identity = useApi("identity.get", {}, { interval: 60_000 });
  const isNew = owner === WORKSPACE_ROUTINES && id === NEW_ROUTINE;
  const r = isNew ? undefined : data?.routines.find((x) => x.owner === owner && x.id === id);
  const [form, setForm] = useState<Form | null>(isNew ? BLANK : null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  // "custom (cron)" picked for a line the picker could also say in words: the line stays, the field shows.
  const [customCron, setCustomCron] = useState(false);
  // "change in a chat": what should change, asked of the agent behind the routine.
  const [ask, setAsk] = useState<string | null>(null);
  const open = useOpen();
  // The form follows the routine picked, not every poll: what is being typed stays.
  useEffect(() => {
    setForm(isNew ? BLANK : r ? formOf(r) : null);
    setError("");
    setNote("");
  }, [owner, id, !!r]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!isNew && !r) return <EmptyState className="my-auto">{data ? t("That routine is gone.") : t("Loading…")}</EmptyState>;

  async function act(what: string, fn: () => Promise<void>) {
    setBusy(what);
    setError("");
    setNote("");
    try {
      await fn();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }
  const runNow = () =>
    act("run", async () => {
      const res = owner === WORKSPACE_ROUTINES ? await api.request("routines.run", { id }) : await api.request("agents.runRoutine", { slug: owner, id });
      if (!res.ok) throw new Error(failure(res));
      if (r && res.data.chatId) navigate(runHref(r, res.data.chatId));
    });

  if (!form) return <Loading className="my-auto" />;

  const set = (patch: Partial<Form>) => setForm({ ...form, ...patch });
  // An agent's own routine always asks its agent and runs in no project; the workspace's names both.
  const agentOwn = owner !== WORKSPACE_ROUTINES;
  const team = (agents?.agents ?? []).filter((a) => !a.archived || a.slug === form.agent);
  const save = () =>
    act("save", async () => {
      const { runsOn, project, agent, ...rest } = form;
      // Untouched runner: left out, so the server keeps it (a new routine gets this machine).
      const runner = runsOn === undefined ? {} : { runsOn: runsOn.trim() || null };
      const res = agentOwn
        ? await api.request("agents.saveRoutine", { slug: owner, body: { ...rest, ...runner } })
        : await api.request("routines.save", { body: { ...rest, project: project || null, agent: agent || null, ...runner } });
      if (!res.ok) throw new Error(failure(res));
      setNote(t("Saved"));
      if (isNew) onOpen(`routines:${WORKSPACE_ROUTINES}:${res.data.id}`);
    });
  const adopt = () =>
    act("adopt", async () => {
      const res = agentOwn ? await api.request("agents.adoptRoutine", { slug: owner, id }) : await api.request("routines.adoptOne", { id });
      if (!res.ok) throw new Error(failure(res));
      const c = res.data.commit;
      if (c && !c.ok) throw new Error(c.error ? t("Runs on {machine} — routines.yml written, but not committed: {error}", { machine: res.data.runsOn, error: c.error }) : t("Runs on {machine} — routines.yml written, but not committed: git failed", { machine: res.data.runsOn }));
      setNote(c ? t("Runs on {machine} now — committed", { machine: res.data.runsOn }) : t("Runs on {machine} now", { machine: res.data.runsOn }));
      set({ runsOn: res.data.runsOn });
      refreshAttention();
    });
  const remove = () => {
    if (!window.confirm(t("Delete the routine \"{name}\"?", { name: form.name }))) return;
    void act("delete", async () => {
      const res = agentOwn ? await api.request("agents.deleteRoutine", { slug: owner, id }) : await api.request("routines.delete", { id });
      if (!res.ok) throw new Error(failure(res));
      onOpen(undefined);
    });
  };

  // The routine's own agent (or, for a workspace routine, the project's assistant or Ralv) changes it with the CLI.
  const changeInChat = () =>
    act("chat", async () => {
      if (!r || !ask?.trim()) return;
      const res = await startChat({ who: agentOwn ? owner : undefined, project: r.project ?? undefined, text: routineChangeMessage(r, ask.trim()) });
      if ("error" in res) throw new Error(res.error);
      setAsk(null);
      open(res.href);
    });

  const read = readCron(form.schedule);
  const sched: Sched = customCron ? { ...read, kind: "custom" } : read;
  const setSched = (patch: Partial<Sched>) => {
    if (patch.kind === "custom") return setCustomCron(true);
    if (patch.kind) setCustomCron(false);
    // Leaving a line the words cannot say starts from the weekday default's time.
    set({ schedule: cronOf({ ...read, ...patch, kind: patch.kind ?? (read.kind === "custom" ? "weekdays" : read.kind) }) });
  };
  const QUIET = QUIET_SELECT;
  return (
    // A routine is a message sent on a schedule: the chat window holds what is asked and of whom, the line inside it when.
    <div className="routine-form flex flex-col gap-3 p-3">
      {inHead ? (
        <ThingTitle value={form.name} label={t("Name")} onChange={(name) => set({ name })} />
      ) : (
        <input
          value={form.name}
          aria-label={t("Name")}
          placeholder={t("Name the routine, e.g. Morning report")}
          className="w-full border-0 bg-transparent p-0 font-[inherit] text-xl font-semibold text-fg shadow-none outline-none placeholder:font-normal placeholder:text-fg-2 focus:shadow-none focus:outline-none"
          onChange={(e) => set({ name: e.target.value })}
        />
      )}
      {r && <State r={r} />}
      <ChatCard
        label={t("What the routine asks")}
        chip={
          <>
            <Icon name="schedule" className="ms-sm" /> {scheduleWords(form.schedule)}
          </>
        }
        chipTitle={`cron: ${form.schedule}`}
        value={form.prompt}
        onChange={(prompt) => set({ prompt })}
        inputLabel={t("Prompt — what to ask on each run")}
        placeholder={t("What to ask on each run, e.g. Check … and summarize what changed.")}
        onSend={() => void save()}
        sendLabel={isNew ? t("Add the routine") : t("Save")}
        sendIcon="check"
        busy={busy === "save"}
        disabled={!form.name.trim() || !form.prompt.trim() || !!busy}
        skills
        who={form.agent}
        hint={form.agent ? t("In a new session each time") : form.project ? t("Asks the project's assistant") : t("Asks Ralv")}
        controls={
          agentOwn ? (
            <Link href={`/agents/${encodeURIComponent(owner)}/info`} className="inline-flex h-8 items-center px-2 text-sm font-medium text-fg no-underline hover:text-accent" title={t("An agent's own routine always asks its agent — it lives on the agent's profile")}>
              {r?.agent ? routineWho(r) : owner}
            </Link>
          ) : (
          <>
            <WhoPicker label={t("Who")} value={form.agent} onChange={(agent) => set({ agent })} agents={team} byDefault={form.project ? { ...PROJECT_ASSISTANT, sub: t("The project's assistant") } : RALV} />
            {features.projects && (
              <Select aria-label={t("Runs in")} value={form.project} onChange={(e) => set({ project: e.target.value })} className={QUIET} title={form.project ? t("Its runs are filed under the project") : t("Not tied to a project")}>
                <option value="">{t("The whole workspace")}</option>
                {(projects?.projects ?? []).map((p) => (
                  <option key={p.slug} value={p.slug}>
                    {p.title}
                  </option>
                ))}
                {form.project && !projects?.projects.some((p) => p.slug === form.project) && <option value={form.project}>{form.project}</option>}
              </Select>
            )}
          </>
          )
        }
      >
        {/* When: in words, with the cron line for what the words cannot say. */}
        <div className="routine-when flex flex-wrap items-center gap-x-1 gap-y-1 border-t border-line px-2.5 py-1.5 text-sm text-fg-2">
          <Select aria-label={t("Repeats")} value={sched.kind} onChange={(e) => setSched({ kind: e.target.value as Sched["kind"] })} className={QUIET}>
            <option value="weekdays">{t("Every weekday")}</option>
            <option value="daily">{t("Every day")}</option>
            <option value="weekly">{t("Every week")}</option>
            <option value="hourly">{t("Every hour")}</option>
            <option value="custom">{t("Custom (cron)")}</option>
          </Select>
          {sched.kind === "weekly" && (
            <Select aria-label={t("Weekday")} value={sched.day} onChange={(e) => setSched({ day: e.target.value })} className={QUIET}>
              {DAYS.map((d, i) => (
                <option key={d} value={String(i)}>
                  {ON_DAY[i]}
                </option>
              ))}
            </Select>
          )}
          {(sched.kind === "weekdays" || sched.kind === "daily" || sched.kind === "weekly") && (
            <label className="inline-flex items-center gap-1.5 px-1">
              {t("At")}
              <input type="time" aria-label={t("Time")} value={sched.time} className="h-8 rounded-control border border-line bg-surface px-2 font-[inherit] text-sm text-fg" onChange={(e) => e.target.value && setSched({ time: e.target.value })} />
            </label>
          )}
          {sched.kind === "hourly" && (
            <label className="inline-flex items-center gap-1.5 px-1">
              {t("At minute")}
              <input type="number" min={0} max={59} aria-label={t("Minute")} value={sched.minute} className="h-8 w-16 rounded-control border border-line bg-surface px-2 font-[inherit] text-sm text-fg" onChange={(e) => setSched({ minute: String(Math.min(59, Math.max(0, Number(e.target.value) || 0))) })} />
            </label>
          )}
          {sched.kind === "custom" && (
            <TextField className="h-8 w-[180px] font-mono text-sm" aria-label={t("Schedule (cron)")} value={form.schedule} placeholder="0 9 * * 1-5" title={t("Minute hour day month weekday, this machine's time")} onChange={(e) => set({ schedule: e.target.value })} />
          )}
          <span className="flex-1" />
          <label className="inline-flex cursor-pointer items-center gap-1.5 px-1 text-fg" title={t("A paused routine keeps its schedule and fires nowhere")}>
            <input type="checkbox" className="accent-accent" checked={form.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
            {t("Enabled")}
          </label>
          <label className="inline-flex cursor-pointer items-center gap-1.5 px-1 text-fg" title={t("Its runs stay off what remote members and paired devices see")}>
            <input type="checkbox" className="accent-accent" checked={form.private} onChange={(e) => set({ private: e.target.checked })} />
            {t("Private")}
          </label>
        </div>
      </ChatCard>
      {note && <p className="routine-note m-0 px-3 text-xs text-fg-2" role="status">{note}</p>}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-fg-2">
        <label className="inline-flex min-w-0 items-center gap-1.5" title={identity ? t("The one machine that fires it — this machine is {machine}; empty: no runner, it fires nowhere", { machine: identity.identity }) : t("The one machine that fires it; empty: no runner, it fires nowhere")}>
          {t("Runs on")}
          <TextField className="h-7 w-[200px] font-mono text-xs" aria-label={t("Runs on")} value={form.runsOn ?? identity?.identity ?? ""} placeholder="<handle>@<machine>" onChange={(e) => set({ runsOn: e.target.value })} />
        </label>
        <span className="flex-1" />
        {r && (
          <>
            {r.runner !== "here" && (
              <Button size="sm" variant="quiet" busy={busy === "adopt"} disabled={!!busy} onClick={() => void adopt()} title={identity ? t("Make {machine} its runner and commit routines.yml", { machine: identity.identity }) : t("Make this machine its runner and commit routines.yml")}>
                {t("Run here")}
              </Button>
            )}
            <Button size="sm" variant="quiet" icon="forum" disabled={!!busy} onClick={() => setAsk(ask === null ? "" : null)} title={agentOwn ? t("Describe the change; {name} makes it in a new chat", { name: routineWho(r) }) : t("Describe the change; an assistant makes it in a new chat")}>
              {t("Change in a chat")}
            </Button>
            <Button size="sm" icon="play_arrow" busy={busy === "run"} disabled={!!busy} onClick={() => void runNow()} title={t("Start a run with the saved prompt, now")}>
              {busy === "run" ? t("Starting…") : t("Run now")}
            </Button>
            <Button size="sm" variant="quiet" icon="delete" disabled={!!busy} onClick={remove}>
              {t("Delete")}
            </Button>
          </>
        )}
      </div>
      {r && ask !== null && (
        <div className="routine-chat flex flex-col gap-2 rounded-card border border-line bg-surface p-2.5">
          <TextArea
            autoFocus
            rows={2}
            aria-label={t("What should change")}
            placeholder={agentOwn ? t("What should change? {name} updates the routine in a new chat, e.g. \"run it at 7:00 and add Avia to the providers\"", { name: routineWho(r) }) : t("What should change? The assistant updates the routine in a new chat, e.g. \"run it at 7:00 and add Avia to the providers\"")}
            value={ask}
            onChange={(e) => setAsk(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void changeInChat();
              if (e.key === "Escape") setAsk(null);
            }}
            className="text-sm"
          />
          <div className="flex items-center justify-end gap-2">
            <Button size="sm" variant="quiet" onClick={() => setAsk(null)}>
              {t("Cancel")}
            </Button>
            <Button size="sm" variant="primary" icon="send" busy={busy === "chat"} disabled={!ask.trim() || !!busy} onClick={() => void changeInChat()}>
              {t("Open the chat")}
            </Button>
          </div>
        </div>
      )}
      {error && <Notice tone="bad">{error}</Notice>}
    </div>
  );
}

/**
 * The first message of a "change in a chat": the change asked for, the
 * routine as it is now, and how to change it — the CLI with the same id, so
 * the routine is updated in place, not added beside it.
 */
export function routineChangeMessage(r: ListedRoutine, change: string): string {
  const own = r.owner !== WORKSPACE_ROUTINES;
  return [
    `Change the routine "${r.name}" (id \`${r.id}\`, ${own ? `${r.agent?.name ?? r.owner}'s own routine` : "a workspace routine"}): ${change}`,
    "",
    `As it is now: schedule \`${r.schedule}\` (${scheduleWordsEn(r.schedule)}), ${r.enabled ? "enabled" : "paused"}${r.project ? `, runs in project ${r.project}` : ""}${!own ? `, asks ${routineWho(r)}` : ""}. Its prompt:`,
    "",
    r.prompt
      .split("\n")
      .map((l) => `> ${l}`)
      .join("\n"),
    "",
    `Update it in place with \`npx kraftwerk routines add ${r.owner} --id ${r.id} --name "…" --schedule "…" --prompt "…"\` — the same id updates it (name, schedule and the whole prompt as they should be; project, agent and runner stay unless you pass them${r.enabled ? "" : "; --disabled keeps it paused"}); \`npx kraftwerk routines list ${r.owner}\` shows the result. If the request is unclear, ask me first. Then say in one or two sentences what changed.`,
  ].join("\n");
}

/* ---------- the schedule in words ---------- */

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** "on Monday", for the weekday picker. */
const ON_DAY = [t("on Sunday"), t("on Monday"), t("on Tuesday"), t("on Wednesday"), t("on Thursday"), t("on Friday"), t("on Saturday")];
/** "Mondays 08:30". */
const weeklyWords = (day: number, time: string): string =>
  [t("Sundays {time}", { time }), t("Mondays {time}", { time }), t("Tuesdays {time}", { time }), t("Wednesdays {time}", { time }), t("Thursdays {time}", { time }), t("Fridays {time}", { time }), t("Saturdays {time}", { time })][day] ?? time;
interface Sched {
  kind: "weekdays" | "daily" | "weekly" | "hourly" | "custom";
  /** HH:MM, for the daily kinds. */
  time: string;
  /** 0 (Sunday) – 6, for "every week". */
  day: string;
  /** For "every hour". */
  minute: string;
}

/** A cron line as the picker's choices; what the picker cannot say is "custom" and stays the line it is. */
export function readCron(cron: string): Sched {
  const base: Sched = { kind: "custom", time: "09:00", day: "1", minute: "0" };
  const f = cron.trim().split(/\s+/);
  if (f.length !== 5) return base;
  const [mi, h, dom, mon, dow] = f;
  const num = (x: string, max: number) => /^\d{1,2}$/.test(x) && Number(x) <= max;
  if (dom !== "*" || mon !== "*" || !num(mi, 59)) return base;
  if (h === "*" && dow === "*") return { ...base, kind: "hourly", minute: String(Number(mi)) };
  if (!num(h, 23)) return base;
  const time = `${h.padStart(2, "0")}:${mi.padStart(2, "0")}`;
  if (dow === "1-5") return { ...base, kind: "weekdays", time };
  if (dow === "*") return { ...base, kind: "daily", time };
  if (/^[0-7]$/.test(dow)) return { ...base, kind: "weekly", time, day: String(Number(dow) % 7) };
  return base;
}

/** The cron line of the picker's choices ("custom" is typed, not built). */
export function cronOf(s: Sched): string {
  const [h, m] = s.time.split(":").map((x) => String(Number(x) || 0));
  if (s.kind === "hourly") return `${Number(s.minute) || 0} * * * *`;
  if (s.kind === "daily") return `${m} ${h} * * *`;
  if (s.kind === "weekly") return `${m} ${h} * * ${s.day}`;
  return `${m} ${h} * * 1-5`;
}

/** "weekdays 09:00", "Mondays 08:30", "hourly at :15" — or the cron line itself. */
export function scheduleWords(cron: string): string {
  const s = readCron(cron);
  if (s.kind === "weekdays") return t("weekdays {time}", { time: s.time });
  if (s.kind === "daily") return t("daily {time}", { time: s.time });
  if (s.kind === "weekly") return weeklyWords(Number(s.day), s.time);
  if (s.kind === "hourly") return t("hourly at :{minute}", { minute: s.minute.padStart(2, "0") });
  return cron.trim() || t("no schedule");
}

/** The same in English, for what is sent to an agent (a message stays English, whatever the page's language). */
function scheduleWordsEn(cron: string): string {
  const s = readCron(cron);
  if (s.kind === "weekdays") return `weekdays ${s.time}`;
  if (s.kind === "daily") return `daily ${s.time}`;
  if (s.kind === "weekly") return `${["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][Number(s.day)] ?? ""}s ${s.time}`;
  if (s.kind === "hourly") return `hourly at :${s.minute.padStart(2, "0")}`;
  return cron.trim() || "no schedule";
}
