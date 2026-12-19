import { useCallback, useEffect, useRef, useState } from "react";
import { api, failure, type ApiResult } from "./api";
import { useHashPath } from "./shared";
import { Button, Checkbox, cn, Dot, EmptyState, Fact, Facts, Hint, Loading, Page, PageHeader, Panel, PanelRow, PanelRows, Pre, Stat, Table, Tabs, Tag, TextField, Tr } from "./ui";
import { locale, t, tn } from "./i18n";

/**
 * The daemon looking at itself, at /doctor of its own address — this
 * machine's browser only (hub.doctor, hub.log and hub.repair are `access:
 * local`; the server sends anyone else to /): what it runs, from where and
 * how it is, every workspace it knows, what is wrong, and its log. One
 * section at a time, named in the address (#/workspaces; the old page's
 * #workspaces still works) so a reload stays on it: Overview (four cards and
 * what needs a look), Workspaces (the table, with its filters and the start
 * and stop buttons), Daemon (its details, a card per group) and Log
 * (followed as it is written). Only what is wrong is said in words: a passed
 * check and a workspace's registry record are quiet while they are fine.
 */

type Report = ApiResult<"hub.doctor">;
type Ws = Report["workspaces"][number];
type Section = "overview" | "workspaces" | "daemon" | "log";
const SECTIONS: Section[] = ["overview", "workspaces", "daemon", "log"];

const LOG_MAX = 3000;
const SIGN = { ok: "check", info: "info", warn: "warning", fail: "error" } as const;
/** A check's level, said to a screen reader. */
const LEVEL: Record<string, string> = { ok: t("ok"), info: t("info"), warn: t("warn"), fail: t("fail") };
// The words for a workspace's state, the same as on the way in: it runs (and who serves it), or it does not.
// The copied report (`report`) stays in English, for an issue: the *_EN words are its own.
const STATE_EN = { running: "running", stopped: "not running", missing: "folder gone" } as const;
const SERVED_EN = { daemon: "in this daemon", standalone: "on a server of its own" } as const;
const CLOUD_EN = { connected: "connected", ready: "not now", off: "off" } as const;
const GIT_EN = { kraftwerk: "kraftwerk sync", custom: "own git", none: "none" } as const;
const STATE: Record<keyof typeof STATE_EN, string> = { running: t("running"), stopped: t("not running"), missing: t("folder gone") };
const SERVED: Record<keyof typeof SERVED_EN, string> = { daemon: t("in this daemon"), standalone: t("on a server of its own") };
const CLOUD: Record<keyof typeof CLOUD_EN, string> = { connected: t("connected"), ready: t("not now"), off: t("off") };
const GIT: Record<keyof typeof GIT_EN, string> = { kraftwerk: "kraftwerk sync", custom: t("own git"), none: t("none") };

/** How long ago; `en`: in English, for the report. */
const ago = (iso?: string, en = false) => {
  if (!iso) return "–";
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (en) return s < 60 ? "just now" : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ago` : `${Math.floor(s / 86400)}d ago`;
  return s < 60
    ? t("just now")
    : s < 3600
      ? t("{n}m ago", { n: Math.floor(s / 60) })
      : s < 86400
        ? t("{n}h ago", { n: Math.floor(s / 3600) })
        : t("{n}d ago", { n: Math.floor(s / 86400) });
};
/** How long since; `en`: in English, for the report. */
const since = (iso: string, en = false) => {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (en) return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : m ? `${m}m` : "just now";
  return d ? t("{d}d {h}h", { d, h }) : h ? t("{h}h {m}m", { h, m }) : m ? t("{m}m", { m }) : t("just now");
};
const answer = (w: Ws) => (w.answerError ? w.answerError : w.answerMs != null ? `${w.answerMs} ms` : "–");
const chats = (w: Ws) => (w.chats == null ? "–" : `${w.chats}${w.working ? ` · ${w.working} working` : ""}${w.waiting ? ` · ${w.waiting} waiting` : ""}`);
const cloudWhy = (w: Ws) =>
  w.cloud === "connected"
    ? t("this daemon is connected to kraftwerk cloud and lists this workspace there")
    : w.cloud === "off"
      ? t("its kraftwerk.yml leaves it out (cloud.enabled: false)")
      : w.served === "daemon"
        ? t("it would be listed, but this daemon is not connected to kraftwerk cloud")
        : t("it is listed in kraftwerk cloud while it runs in a connected daemon");
const gitWhy = (w: Ws) => {
  const off = !w.git!.sync;
  if (w.git!.hosting === "kraftwerk") return off ? t("its repository is in kraftwerk cloud — but git sync is off in its kraftwerk.yml") : t("its repository is in kraftwerk cloud");
  if (w.git!.hosting === "custom")
    return off ? t("its remote is {remote} — but git sync is off in its kraftwerk.yml", { remote: w.git!.remote ?? "" }) : t("its remote is {remote}", { remote: w.git!.remote ?? "" });
  return t("no git remote");
};

/** What the daemon says of itself, in groups of label and value: the Daemon section and (`en`, in English) the copied report. */
function facts(R: Report, en = false): [string, [string, string][]][] {
  const d = R.daemon;
  const w = (english: string, shown: string) => (en ? english : shown);
  return [
    [
      w("Process", t("Process")),
      [
        ["pid", String(d.pid)],
        [w("port", t("port")), String(d.port)],
        [w("kind", t("kind")), d.daemon ? w("daemon", t("daemon")) : w("standalone", t("standalone"))],
        [w("up", t("up")), since(d.startedAt, en)],
        [w("memory", t("memory")), `${d.rssMb} MB`],
        [
          w("held up", t("held up")),
          en ? `at most ${d.loopMaxMs} ms since the last look (mean ${d.loopMeanMs} ms)` : t("at most {max} ms since the last look (mean {mean} ms)", { max: d.loopMaxMs, mean: d.loopMeanMs }),
        ],
      ],
    ],
    [
      w("Code", t("Code")),
      [
        [
          w("version", t("version")),
          d.version + (d.diskVersion && d.diskVersion !== d.version ? ` ${en ? `(its folder holds ${d.diskVersion})` : t("(its folder holds {version})", { version: d.diskVersion })}` : ""),
        ],
        [w("runs from", t("runs from")), d.codeRoot],
        [w("as", t("as")), d.source ? w("source, through tsx", t("source, through tsx")) : w("a build", t("a build"))],
        [w("kraftwerk command", t("kraftwerk command")), d.cli ? (d.cli.root || d.cli.bin) + (d.cli.version ? ` · ${d.cli.version}` : "") : w("none on its PATH", t("none on its PATH"))],
      ],
    ],
    [w("Runtime", t("Runtime")), [["node", `${d.node} · ${d.arch}${d.rosetta ? " (Rosetta)" : ""}`], [w("node path", t("node path")), d.nodePath], [w("system", t("system")), d.platform]]],
    [
      w("Start and stop", t("Start and stop")),
      [
        [w("started again by", t("started again by")), d.supervisor ? (en ? `supervisor pid ${d.supervisor}` : t("supervisor pid {pid}", { pid: d.supervisor })) : w("nothing while it runs", t("nothing while it runs"))],
        [w("login item", t("login item")), d.loginItem ? w("installed", t("installed")) : w("not installed", t("not installed"))],
        [w("daemon file", t("daemon file")), d.filePid ? (en ? `names pid ${d.filePid}` : t("names pid {pid}", { pid: d.filePid })) : w("missing", t("missing"))],
        [w("log", t("log")), d.logPath],
      ],
    ],
    [
      w("Cloud", t("Cloud")),
      [
        [w("state", t("state")), d.cloud.state],
        [w("address", t("address")), d.cloud.url || "–"],
        [w("account", t("account")), d.cloud.account || "–"],
        [w("machine", t("machine")), d.cloud.machine || "–"],
        ...(d.cloud.error ? [[w("error", t("error")), d.cloud.error] as [string, string]] : []),
      ],
    ],
  ];
}

/** The whole report as plain text, for a message or an issue. */
function report(R: Report, log: string[]): string {
  const out = [`kraftwerk doctor · ${R.at}`, "", "Checks"];
  for (const c of R.checks) out.push(`  [${c.level}] ${c.label}${c.detail ? ` — ${c.detail}` : ""}`);
  for (const [group, rows] of facts(R, true)) {
    out.push("", group);
    for (const [k, v] of rows) out.push(`  ${k}: ${v}`);
  }
  out.push("", "Workspaces");
  for (const w of R.workspaces)
    out.push(
      `  ${w.name} (${w.slug}) · ${STATE_EN[w.state]}${w.served ? ` (${SERVED_EN[w.served]})` : ""}` +
        (w.served === "daemon"
          ? ` · ${w.url}${w.aliasPort ? ` · also :${w.aliasPort}` : ""} · answers ${answer(w)} · registry ${w.registered ? "yes" : "NO"} · chats ${chats(w)} · active ${ago(w.lastActive, true)}`
          : `${w.url ? ` · ${w.url}` : ""} · last started ${ago(w.lastStarted, true)}`) +
        (w.cloud ? ` · cloud ${CLOUD_EN[w.cloud]}${w.cloudSignIn ? " (cloud sign-in)" : ""}` : "") +
        (w.git ? ` · git ${GIT_EN[w.git.hosting]}${w.git.remote ? ` (${w.git.remote})` : ""}${w.git.hosting !== "none" && !w.git.sync ? ", sync off" : ""}` : "") +
        ` · ${w.rootLabel}${w.configError ? ` · kraftwerk.yml: ${w.configError}` : ""}`,
    );
  out.push("", "Log", ...(log.length ? log : R.log).map((l) => `  ${l}`));
  return out.join("\n");
}

export function DoctorScreen() {
  const hash = useHashPath().replace(/^\//, "");
  const tab: Section = SECTIONS.includes(hash as Section) ? (hash as Section) : "overview";
  const [R, setR] = useState<Report | null>(null);
  const [trouble, setTrouble] = useState("");
  const [note, setNote] = useState("");
  const busy = useRef(false);

  const refresh = useCallback(async () => {
    if (document.hidden || busy.current) return;
    busy.current = true;
    try {
      const r = await api.request("hub.doctor");
      if (r.ok) {
        setR(r.data);
        setTrouble("");
      } else setTrouble(t("the daemon answered {status}", { status: r.status }));
    } catch {
      setTrouble(t("the daemon does not answer"));
    } finally {
      busy.current = false;
    }
  }, []);
  useEffect(() => {
    void refresh();
    const id = setInterval(() => void refresh(), 5000);
    const again = () => void refresh();
    document.addEventListener("visibilitychange", again);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", again);
    };
  }, [refresh]);
  // A note says what happened, then goes.
  useEffect(() => {
    if (!note) return;
    const id = setTimeout(() => setNote(""), 4000);
    return () => clearTimeout(id);
  }, [note]);

  const log = useLog(tab === "log");

  if (!R) return trouble ? <EmptyState icon="error">{trouble}</EmptyState> : <Loading />;
  const bad = R.checks.filter((c) => c.level === "fail").length;
  const warn = R.checks.filter((c) => c.level === "warn").length;
  const running = R.workspaces.filter((w) => w.state === "running").length;
  const verdict = trouble ? t("no answer") : bad ? tn(bad, "{n} problem", "{n} problems") : warn ? tn(warn, "{n} warning", "{n} warnings") : t("all well");
  const tone = trouble || bad ? "bad" : warn ? "ask" : "ok";
  const looks = R.checks.filter((c) => c.level !== "ok").length && bad + warn ? bad + warn : undefined;

  return (
    <Page>
      <PageHeader
        icon="health_and_safety"
        title={{ overview: t("Health"), workspaces: t("Workspaces"), daemon: t("Daemon"), log: t("Log") }[tab]}
        sub={
          <span className="inline-flex flex-wrap items-center gap-2">
            {/* doctor-verdict: the tests read the verdict by it. */}
            <span data-ui="doctor-verdict">
              <Tag tone={tone}>{verdict}</Tag>
            </span>
            <span>{trouble || t("checked {time}", { time: new Date(R.at).toLocaleTimeString(locale) })}</span>
            <span>· kraftwerk {R.daemon.version}</span>
          </span>
        }
        actions={
          <>
            <span role="status" className="text-xs text-fg-2">
              {note}
            </span>
            <Button size="sm" icon="refresh" onClick={() => void refresh()}>
              {t("Check again")}
            </Button>
            <Button
              size="sm"
              icon="content_copy"
              onClick={() =>
                void navigator.clipboard.writeText(report(R, log.lines)).then(
                  () => setNote(t("report copied")),
                  () => setNote(t("could not copy")),
                )
              }
            >
              {t("Copy report")}
            </Button>
          </>
        }
      />
      <Tabs
        label={t("doctor")}
        value={tab}
        items={[
          { id: "overview", label: t("Health"), href: "/overview", count: looks },
          { id: "workspaces", label: t("Workspaces"), href: "/workspaces", count: running },
          { id: "daemon", label: t("Daemon"), href: "/daemon" },
          { id: "log", label: t("Log"), href: "/log" },
        ]}
      />
      {tab === "overview" && <Overview R={R} bad={bad} warn={warn} running={running} onNote={setNote} onRefresh={refresh} />}
      {tab === "workspaces" && <Workspaces R={R} onNote={setNote} onRefresh={refresh} />}
      {tab === "daemon" && (
        <div className="grid grid-cols-2 items-start gap-4 max-[900px]:grid-cols-1">
          {facts(R).map(([group, pairs]) => (
            <Panel key={group} title={group}>
              <Facts>
                {pairs.map(([k, v]) => (
                  <Fact key={k} label={k}>
                    {v}
                  </Fact>
                ))}
              </Facts>
            </Panel>
          ))}
        </div>
      )}
      {tab === "log" && <Log {...log} />}
    </Page>
  );
}

/** A card of the overview; one that stands for a section leads there. */
function Card({ label, value, sub, tone, to }: { label: string; value: string; sub: string; tone?: "ok" | "warn" | "fail"; to?: Section }) {
  const body = (
    <Stat label={label}>
      <span className={cn("block truncate text-xl", tone === "ok" && "text-ok", tone === "warn" && "text-ask", tone === "fail" && "text-bad")}>{value}</span>
      <span className="block truncate font-sans text-xs font-normal text-fg-2">{sub}</span>
    </Stat>
  );
  const cls = "block rounded-card border border-line bg-surface px-[18px] py-4 text-left no-underline text-inherit";
  return to ? (
    <a href={`#/${to}`} className={cn(cls, "transition-colors hover:border-fg-2")}>
      {body}
    </a>
  ) : (
    <div className={cls}>{body}</div>
  );
}

function Overview({ R, bad, warn, running, onNote, onRefresh }: { R: Report; bad: number; warn: number; running: number; onNote: (text: string) => void; onRefresh: () => Promise<void> }) {
  const [passed, setPassed] = useState(false);
  const [fixing, setFixing] = useState(false);
  const d = R.daemon;
  const working = R.workspaces.reduce((n, w) => n + (w.working || 0), 0);
  const open = R.checks.filter((c) => c.level !== "ok");
  const ok = R.checks.filter((c) => c.level === "ok");
  const shown = passed ? [...open, ...ok] : open;
  return (
    <>
      <div className="grid grid-cols-4 gap-3.5 max-[900px]:grid-cols-2">
        <Card
          label={t("Health")}
          value={bad ? tn(bad, "{n} problem", "{n} problems") : warn ? tn(warn, "{n} warning", "{n} warnings") : t("All well")}
          sub={bad && warn ? tn(warn, "and {n} warning", "and {n} warnings") : t("{n} checks passed", { n: ok.length })}
          tone={bad ? "fail" : warn ? "warn" : "ok"}
        />
        <Card label={t("Version")} value={d.version} sub={`${d.source ? t("from source") : t("installed")}${d.diskVersion && d.diskVersion !== d.version ? ` · ${t("{version} on disk", { version: d.diskVersion })}` : ""} · node ${d.node}`} to="daemon" />
        <Card label={t("Workspaces")} value={t("{n} running", { n: running })} sub={`${t("of {n} known", { n: R.workspaces.length })}${working ? ` · ${tn(working, "{n} chat working", "{n} chats working")}` : ""}`} to="workspaces" />
        <Card label={t("Daemon")} value={t("up {time}", { time: since(d.startedAt) })} sub={`${d.rssMb} MB · ${t("held up ≤ {ms} ms", { ms: d.loopMaxMs })}`} tone={d.loopMaxMs > 400 ? "warn" : undefined} to="daemon" />
      </div>
      <Panel
        title={t("Needs a look")}
        actions={
          ok.length > 0 && (
            <Button size="sm" variant="quiet" onClick={() => setPassed(!passed)}>
              {passed ? t("hide the {n} that passed", { n: ok.length }) : t("show the {n} that passed", { n: ok.length })}
            </Button>
          )
        }
      >
        {!open.length && !passed && <EmptyState className="py-6">{t("Nothing needs a look.")}</EmptyState>}
        {shown.length > 0 && (
          <PanelRows>
            {shown.map((c, i) => (
              <PanelRow
                key={`${c.label}-${i}`}
                icon={SIGN[c.level]}
                data-ui="doctor-check"
                data-level={c.level}
                className={cn(c.level === "fail" && "bg-bad-soft/40", c.level === "warn" && "bg-ask-soft/40")}
                title={
                  <>
                    <span className="sr-only">{LEVEL[c.level] ?? c.level}: </span>
                    {c.label}
                  </>
                }
                action={
                  c.fix === "registry" && (
                    <Button
                      size="sm"
                      variant="primary"
                      busy={fixing}
                      onClick={async () => {
                        setFixing(true);
                        const r = await api.request("hub.repair").catch(() => null);
                        onNote(r?.ok ? t("written again") : t("that did not work"));
                        setFixing(false);
                        void onRefresh();
                      }}
                    >
                      {t("write them again")}
                    </Button>
                  )
                }
              >
                {c.detail && <span className="text-xs leading-snug text-fg-2 [overflow-wrap:anywhere]">{c.detail}</span>}
              </PanelRow>
            ))}
          </PanelRows>
        )}
      </Panel>
    </>
  );
}

function Workspaces({ R, onNote, onRefresh }: { R: Report; onNote: (text: string) => void; onRefresh: () => Promise<void> }) {
  const [show, setShow] = useState<"all" | "running" | "stopped">("all");
  const [find, setFind] = useState("");
  // Stopping one with chats at work asks once more: their turns end with it.
  const [armed, setArmed] = useState<string | null>(null);
  const [doing, setDoing] = useState<string | null>(null);
  useEffect(() => {
    if (!armed) return;
    const id = setTimeout(() => setArmed(null), 4000);
    return () => clearTimeout(id);
  }, [armed]);
  const ws = R.workspaces;
  const running = ws.filter((w) => w.state === "running").length;
  const needle = find.trim().toLowerCase();
  const rows = ws.filter((w) => (show === "all" || (show === "running") === (w.state === "running")) && (!needle || `${w.name} ${w.slug} ${w.rootLabel}`.toLowerCase().includes(needle)));
  const turn = async (w: Ws, verb: "start" | "stop") => {
    if (verb === "stop" && (w.working ?? 0) > 0 && armed !== w.root) return setArmed(w.root);
    setArmed(null);
    setDoing(w.root);
    const r = await api.request(verb === "start" ? "hub.open" : "hub.close", { body: { root: w.root } }).catch(() => null);
    onNote(r?.ok ? (verb === "start" ? t("{name} runs", { name: w.name }) : t("{name} is stopped", { name: w.name })) : `${w.name}: ${(r && failure(r)) || t("that did not work")}`);
    setDoing(null);
    void onRefresh();
  };
  return (
    <Panel
      title={t("Workspaces")}
      actions={
        <>
          <Tabs
            bare
            label={t("which workspaces")}
            value={show}
            onChange={setShow}
            items={[
              { id: "all", label: t("All"), count: ws.length },
              { id: "running", label: t("Running"), count: running },
              { id: "stopped", label: t("Not running"), count: ws.length - running },
            ]}
          />
          <TextField className="h-8 w-48" type="search" placeholder={t("Filter…")} aria-label={t("filter the workspaces")} value={find} onChange={(e) => setFind(e.target.value)} />
        </>
      }
    >
      <Table columns={[t("Workspace"), t("Status"), t("Cloud"), "Git", t("Chats"), t("Last active"), t("Answers in"), ""]}>
        {rows.map((w) => {
          const here = w.served === "daemon";
          const sure = armed === w.root;
          return (
            <Tr key={w.root} dim={w.state !== "running"} data-ui="doctor-workspace">
              <td className="min-w-[220px]">
                {w.url ? (
                  <a href={`${w.url}/`} target="_blank" rel="noopener" className="font-semibold text-fg no-underline hover:underline" title={w.url + (w.aliasPort ? ` · ${t("also on port {port}", { port: w.aliasPort })}` : "")}>
                    {w.name}
                  </a>
                ) : (
                  <span className="font-medium text-fg-2">{w.name}</span>
                )}
                <span className="block font-mono text-xs text-fg-2 [overflow-wrap:anywhere]" title={w.root}>
                  {w.rootLabel}
                </span>
              </td>
              <td className="whitespace-nowrap">
                <span className="inline-flex items-center gap-2">
                  <Dot tone={w.state === "running" ? "ok" : w.state === "missing" ? "bad" : "idle"} />
                  {STATE[w.state]}
                </span>
                {w.served === "standalone" && <Hint className="ml-4">{SERVED.standalone}</Hint>}
                {/* Only what is wrong is said: a record missing from the registry, a kraftwerk.yml that does not load. */}
                {here && !w.registered && (
                  <span className="mt-1 ml-4 block">
                    <Tag tone="bad">{t("not in the registry")}</Tag>
                  </span>
                )}
                {w.configError && (
                  <span className="mt-1 ml-4 block">
                    <Tag tone="bad" title={w.configError}>
                      {t("kraftwerk.yml does not load")}
                    </Tag>
                  </span>
                )}
              </td>
              <td>
                {w.cloud ? (
                  <>
                    {w.cloud === "connected" ? (
                      <Tag tone="ok" title={cloudWhy(w)}>
                        {CLOUD[w.cloud]}
                      </Tag>
                    ) : (
                      <span className="text-fg-2" title={cloudWhy(w)}>
                        {CLOUD[w.cloud]}
                      </span>
                    )}
                    {w.cloudSignIn && <Hint>{t("cloud sign-in")}</Hint>}
                  </>
                ) : (
                  <span className="text-fg-2">–</span>
                )}
              </td>
              <td>
                {!w.git || w.git.hosting === "none" ? (
                  <span className="text-fg-2">–</span>
                ) : (
                  <>
                    <Tag tone={w.git.hosting === "kraftwerk" ? "accent" : "neutral"} title={gitWhy(w)}>
                      {GIT[w.git.hosting]}
                    </Tag>
                    {w.git.remote && <Hint className="max-w-[230px] truncate font-mono">{w.git.remote}</Hint>}
                    {!w.git.sync && <Hint>{t("sync off")}</Hint>}
                  </>
                )}
              </td>
              <td className="whitespace-nowrap tabular-nums">
                {w.chats == null ? (
                  "–"
                ) : (
                  <span className="inline-flex items-center gap-1.5">
                    {w.chats}
                    {!!w.working && <Tag tone="accent">{t("{n} working", { n: w.working })}</Tag>}
                    {!!w.waiting && <Tag tone="ask">{t("{n} waiting", { n: w.waiting })}</Tag>}
                  </span>
                )}
              </td>
              <td className="whitespace-nowrap text-fg-2">{here ? ago(w.lastActive) : w.lastStarted ? t("ran {ago}", { ago: ago(w.lastStarted) }) : "–"}</td>
              <td className={cn("whitespace-nowrap tabular-nums", w.answerError || (w.answerMs ?? 0) > 400 ? "text-bad" : "text-fg-2")}>{here ? answer(w) : "–"}</td>
              <td className="w-px text-right whitespace-nowrap">
                {/* Start one that is not running, stop one this daemon serves (a server of its own is stopped where it was started). */}
                {w.state === "stopped" && (
                  <Button size="sm" variant="primary" busy={doing === w.root} title={t("serve {name} in this daemon: its address works, its routines fire", { name: w.name })} onClick={() => void turn(w, "start")}>
                    {doing === w.root ? t("starting…") : t("start")}
                  </Button>
                )}
                {w.state === "running" && here && (
                  <Button
                    size="sm"
                    variant={sure ? "danger" : "secondary"}
                    busy={doing === w.root}
                    title={t("stop serving {name}: its address, routines and git sync stop; the other workspaces keep running", { name: w.name })}
                    onClick={() => void turn(w, "stop")}
                  >
                    {doing === w.root ? t("stopping…") : sure ? t("stop {n} working?", { n: w.working ?? 0 }) : t("stop")}
                  </Button>
                )}
              </td>
            </Tr>
          );
        })}
      </Table>
      {!rows.length && <EmptyState className="py-6">{t("No workspace matches.")}</EmptyState>}
    </Panel>
  );
}

/** The daemon log, followed: what is new since the last ask is added once a second while its section is shown. */
function useLog(on: boolean) {
  const [lines, setLines] = useState<string[]>([]);
  const [live, setLive] = useState(false);
  const next = useRef<number | undefined>(undefined);
  const busy = useRef(false);
  useEffect(() => {
    if (!on) return;
    const pull = async () => {
      if (document.hidden || busy.current) return;
      busy.current = true;
      try {
        const r = await api.request("hub.log", { query: next.current == null ? {} : { from: next.current } });
        if (!r.ok) throw new Error(failure(r));
        next.current = r.data.next;
        const fresh = r.data.text.split("\n").filter(Boolean);
        setLive(true);
        // Not without end: the oldest lines go.
        if (fresh.length) setLines((old) => [...old, ...fresh].slice(-LOG_MAX));
      } catch {
        setLive(false);
      } finally {
        busy.current = false;
      }
    };
    void pull();
    const id = setInterval(() => void pull(), 1000);
    return () => clearInterval(id);
  }, [on]);
  return { lines, live, loaded: next.current != null };
}

function Log({ lines, live, loaded }: { lines: string[]; live: boolean; loaded: boolean }) {
  const [follow, setFollow] = useState(true);
  const [find, setFind] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const needle = find.trim().toLowerCase();
  const shown = needle ? lines.filter((l) => l.toLowerCase().includes(needle)) : lines;
  useEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [shown.length, follow]);
  return (
    <Panel
      title={
        <span className="inline-flex items-center gap-2">
          {t("Daemon log")} <Dot tone={live ? "live" : "idle"} title={live ? t("following the log") : t("the daemon does not answer")} />
        </span>
      }
      actions={
        <>
          <Checkbox checked={follow} onChange={setFollow}>
            {t("Follow")}
          </Checkbox>
          <TextField className="h-8 w-48" type="search" placeholder={t("Filter lines…")} aria-label={t("filter the log lines")} value={find} onChange={(e) => setFind(e.target.value)} />
        </>
      }
    >
      <div
        ref={box}
        role="log"
        aria-live="off"
        className="h-[max(320px,calc(100dvh-330px))] overflow-auto"
        // Scrolling up to read stops the following; back at the end it goes on.
        onScroll={(e) => {
          const el = e.currentTarget;
          setFollow(el.scrollTop + el.clientHeight >= el.scrollHeight - 6);
        }}
      >
        <Pre className="overflow-visible whitespace-pre">
          {shown.length
            ? shown.map((l, i) => (
                <span key={i} className={cn("block", /\bERROR\b/.test(l) ? "text-bad" : /\bWARN\b/.test(l) ? "text-ask" : undefined)}>
                  {l}
                </span>
              ))
            : loaded
              ? lines.length
                ? t("no line matches")
                : t("no log yet")
              : "…"}
        </Pre>
      </div>
    </Panel>
  );
}
