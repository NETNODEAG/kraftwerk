import { type CSSProperties, type ReactNode, useEffect, useState } from "react";
import { LangSwitch, t, tr } from "./i18n";
import { relaunchTo } from "./topbar";
import type { RunListItem } from "./types";
import { api } from "./api";
import { Button, cn, Dot, Eyebrow } from "./ui";
import { Icon, startWorkspace, workspaceColor, WorkspaceTile, workspaceHref } from "./shared";
import { kept } from "./storage";

/** One workspace-switcher entry (kraftwerk.yml `switcher:` or auto-discovered). */
export interface SwitcherEntry {
  name: string;
  url: string;
  icon?: string;
  /** kraftwerk.yml `color`; derived from the root/url when absent. */
  color?: string;
  /** false = the name is just the folder name (no `name:` in kraftwerk.yml). */
  named?: boolean;
  /** true = verified running (probe); false = known project, not running; absent = manual entry. */
  live?: boolean;
  /** Absolute project root (known workspaces only) — the key for start/forget. */
  root?: string;
  /** Root with ~ for home, for display. */
  rootLabel?: string;
  /** false when the root folder is gone (start impossible). */
  exists?: boolean;
  /** Its slug, and whether the hub serving this page serves it too (see workspaceHref). */
  slug?: string;
  here?: boolean;
}

/** "localhost:2027" → ":2027"; anything else keeps its host. */
function shortHost(url: string): string {
  try {
    const u = new URL(url);
    return u.hostname === "localhost" || u.hostname === "127.0.0.1" ? `:${u.port || (u.protocol === "https:" ? 443 : 80)}` : u.host;
  } catch {
    return url.replace(/^https?:\/\//, "");
  }
}

/** A switcher row's second line. */
const SUB = "truncate text-sm text-fg-2 group-aria-[current=true]/ws:text-on-accent-soft group-aria-[current=true]/ws:opacity-80";
/** One row of the switcher: the tile, name and path, then what is on the right. */
const ROW = "group/ws relative flex min-h-[60px] items-center gap-3.5 px-4 py-2.5 text-fg no-underline transition-colors";

/** Path line under a workspace name, left-truncated so the tail stays readable. */
function RootLine({ label }: { label?: string }) {
  if (!label) return null;
  return (
    // Truncated from the left, so the distinguishing tail of the path stays visible.
    <span className={cn(SUB, "[direction:rtl] text-left")} title={label}>
      <span dir="ltr" className="[unicode-bidi:isolate]">{label}</span>
    </span>
  );
}

/** Name line; a folder-derived name is set lighter so it is obvious `name:` is unset. */
function NameLine({ name, named }: { name: string; named?: boolean }) {
  const unnamed = named === false;
  return (
    <span
      className={cn("truncate text-md tracking-[0.2px]", unnamed && "italic text-fg-2", "group-data-[missing]/ws:line-through group-data-[stopped]/ws:text-fg-2")}
      title={unnamed ? t("{name} — folder name; set name: in kraftwerk.yml", { name }) : name}
    >
      {name}
    </span>
  );
}

/** Open what `url` resolves to: here, or in a tab of its own opened at once (while the click still allows it) and sent there after. */
export async function openWhenReady(url: Promise<string>, newTab?: boolean): Promise<void> {
  const tab = newTab ? window.open("", "_blank") : null;
  try {
    const to = await url;
    if (!tab) return window.location.assign(to);
    tab.opener = null;
    tab.location.replace(to);
  } catch (err) {
    tab?.close();
    throw err;
  }
}

/**
 * A known project that is not running: no link, a Start button instead.
 * Start asks this instance to spawn `kraftwerk ui` in the project's root
 * (detached) and follows the link once the new inspector answers. The
 * machine's page (machine-home.tsx) lists them too: there `start` is the
 * daemon's (hub.open) and the workspace opens in a tab of its own.
 */
export function StoppedWorkspace({
  entry,
  ambiguous,
  start: starter = startWorkspace,
  newTab,
  role = "menuitem",
  extra,
  selected,
}: {
  entry: SwitcherEntry;
  ambiguous: boolean;
  start?: (root: string) => Promise<string>;
  newTab?: boolean;
  role?: string;
  /** More on the right: what the machine's page says of it. */
  extra?: ReactNode;
  /** The row the arrow keys are on (the machine's page). */
  selected?: boolean;
}) {
  const [state, setState] = useState<"idle" | "starting" | "error">("idle");
  const [error, setError] = useState("");
  const missing = entry.exists === false;

  const start = async () => {
    setState("starting");
    setError("");
    try {
      await openWhenReady(starter(entry.root!), newTab);
      setState("idle");
    } catch (err) {
      setState("error");
      setError((err as Error).message);
    }
  };

  return (
    <span
      className={cn(ROW, "cursor-default", selected && "bg-surface-2")}
      role={role}
      aria-selected={role === "option" ? !!selected : undefined}
      data-start-root={entry.root}
      data-stopped=""
      data-missing={missing ? "" : undefined}
      style={{ "--ws-c": workspaceColor(entry.color, entry.root ?? entry.url) } as CSSProperties}
    >
      <WorkspaceTile className="opacity-60 grayscale-50" icon={entry.icon} name={entry.name} color={entry.color} seed={entry.root ?? entry.url} ambiguous={ambiguous} />
      <span className="flex min-w-0 flex-1 flex-col">
        <NameLine name={entry.name} named={entry.named} />
        {state === "error" ? (
          <span className={cn(SUB, "text-bad")} title={error}>{error}</span>
        ) : missing ? (
          <span className={SUB}>{t("Folder missing")}</span>
        ) : (
          <RootLine label={entry.rootLabel} />
        )}
      </span>
      <span className="ml-auto inline-flex flex-none items-center gap-3">
        {extra}
        <Port entry={entry} />
        <Button
          variant="quiet"
          size="sm"
          icon="play_arrow"
          busy={state === "starting"}
          className="text-accent hover:text-accent"
          disabled={missing}
          title={missing ? t("The project folder no longer exists") : t("Start the UI for this project")}
          onClick={(e) => {
            e.stopPropagation();
            void start();
          }}
        >
          {state === "starting" ? t("Starting") : t("Start")}
        </Button>
      </span>
    </span>
  );
}

/**
 * Where a workspace answers (":2027"), with a green light when it is running.
 * One this daemon serves shows no address: it is reached by its name, and
 * <slug>.localhost means nothing on a phone. Phones show the light only —
 * the name needs the room.
 */
function Port({ entry }: { entry: SwitcherEntry }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-2xs font-medium tracking-[0.5px] text-fg-2">
      {entry.live && <Dot tone="ok" title={t("Running")} />}
      {!entry.here && <span className="phone:hidden">{shortHost(entry.url)}</span>}
    </span>
  );
}

/**
 * A running or linked workspace: a link to its inspector. The machine's page (machine-home.tsx) lists its workspaces
 * with it too: opening in a tab of its own, with a line of its own under the name (what goes on in it), and `extra`
 * beside the link — what is at work there, each a button.
 */
export function LinkedWorkspace({
  entry,
  ambiguous,
  newTab,
  role = "menuitem",
  sub,
  extra,
  selected,
}: {
  entry: SwitcherEntry;
  ambiguous: boolean;
  newTab?: boolean;
  role?: string;
  sub?: ReactNode;
  extra?: ReactNode;
  selected?: boolean;
}) {
  const seed = entry.root ?? entry.url;
  const link = (
    <a
      className={cn(ROW, "hover:bg-surface-2 active:bg-surface-2", extra !== undefined && "min-w-0 flex-1", selected && "bg-surface-2")}
      role={role}
      aria-selected={role === "option" ? !!selected : undefined}
      href={workspaceHref(entry)}
      {...(newTab ? { target: "_blank", rel: "noopener" } : {})}
      style={{ "--ws-c": workspaceColor(entry.color, seed) } as CSSProperties}
    >
      <WorkspaceTile icon={entry.icon} name={entry.name} color={entry.color} seed={seed} ambiguous={ambiguous} />
      <span className="flex min-w-0 flex-1 flex-col">
        <NameLine name={entry.name} named={entry.named} />
        {sub !== undefined ? <span className={SUB}>{sub}</span> : <RootLine label={entry.rootLabel ?? (entry.root ? undefined : entry.url.replace(/^https?:\/\//, ""))} />}
      </span>
      <span className="ml-auto inline-flex flex-none items-center gap-3">
        <Port entry={entry} />
      </span>
    </a>
  );
  if (extra === undefined) return link;
  return (
    <div className="flex items-center gap-1.5 pr-3">
      {link}
      {extra}
    </div>
  );
}

/**
 * The workspace name in the header. Becomes a dropdown when other
 * workspaces are known — running local instances are discovered
 * automatically (~/.kraftwerk/instances), workspaces that ran before are
 * remembered (~/.kraftwerk/workspaces) and can be started from here, and
 * `switcher:` entries in kraftwerk.yml add manual/remote ones. Plain label
 * otherwise. Rows are grouped running / stopped / linked, each carries
 * its workspace colour (rail + tile) and its root path, so which is
 * which is readable without memorising ports.
 */
export function SpaceMenu({
  name,
  icon,
  color,
  named,
  root,
  seed,
  entries,
  close,
}: {
  name: string;
  icon: string;
  color: string;
  named: boolean;
  /** Root with ~ for display. */
  root: string;
  /** Absolute root: the colour seed, the same one other instances hash. */
  seed: string;
  entries: SwitcherEntry[];
  /** Closes the menu it is in. */
  close: () => void;
}) {
  // An emoji shared by two listed workspaces (this one included) is no
  // identifier — those tiles get the monogram badge.
  const iconCount = new Map<string, number>();
  for (const i of [icon, ...entries.map((e) => e.icon)]) if (i) iconCount.set(i, (iconCount.get(i) ?? 0) + 1);
  const ambiguous = (i?: string) => !!i && (iconCount.get(i) ?? 0) > 1;

  const groups: { key: string; label: string; items: SwitcherEntry[] }[] = [
    { key: "running", label: t("running"), items: entries.filter((e) => e.live === true) },
    { key: "stopped", label: t("stopped"), items: entries.filter((e) => e.live === false) },
    { key: "linked", label: t("linked"), items: entries.filter((e) => e.live === undefined) },
  ].filter((g) => g.items.length > 0);
  const selfSeed = seed || name;

  return (
    // space-menu: the tests find the workspaces in the K's panel by it.
    <div className="space-menu -mx-1.5 mt-1 border-t border-line pt-1.5" role="group" aria-label={t("Workspaces")}>
      <Eyebrow className="block px-4 pt-1 pb-1.5">{t("Workspaces")}</Eyebrow>
      <span className={cn(ROW, "cursor-default bg-accent-soft text-on-accent-soft")} aria-current="true" style={{ "--ws-c": workspaceColor(color, selfSeed) } as CSSProperties}>
        <WorkspaceTile icon={icon} name={name} color={color} seed={selfSeed} ambiguous={ambiguous(icon)} />
        <span className="flex min-w-0 flex-1 flex-col">
          <NameLine name={name} named={named} />
          {root ? <RootLine label={root} /> : <span className={SUB}>{t("This workspace")}</span>}
        </span>
        <span className="ml-auto inline-flex flex-none items-center gap-3">
          <Icon name="check" className="text-[24px] text-on-accent-soft" />
        </span>
      </span>
      {groups.map((g) => (
        <div key={g.key} className="mt-2 border-t border-line pt-1" role="group" aria-label={g.label}>
          <Eyebrow className="block px-4 pt-2 pb-1">{g.label}</Eyebrow>
          {g.items.map((e) =>
            e.live === false && e.root ? (
              <StoppedWorkspace key={e.root} entry={e} ambiguous={ambiguous(e.icon)} />
            ) : (
              <LinkedWorkspace key={e.root ?? e.url} entry={e} ambiguous={ambiguous(e.icon)} />
            )
          )}
        </div>
      ))}
      {entries.length > 0 && (
        <a
          className="mt-2 flex min-h-12 items-center gap-4 border-t border-line px-4 text-md text-fg no-underline transition-colors hover:bg-surface-2"
          href="#/workspaces"
          role="menuitem"
          onClick={close}
        >
          <Icon name="hub" className="text-[22px] text-fg-2" /> {t("Manage workspaces")}
        </a>
      )}
      <WorkspaceMenu onClose={close} />
    </div>
  );
}

/** Project facts behind an ⓘ icon: dirs, workflow + run counts. */
/**
 * The workspace menu's own part (under the workspaces, in the K's panel): the theme
 * and which kraftwerk runs it. The trash sits beside the search. What sat in the top bar as the ⓘ
 * popover; the expert switch and settings sit beside the search.
 */
function WorkspaceMenu({ onClose }: { onClose: () => void }) {
  const [runs, setRuns] = useState<{ outputDir: string; runs: RunListItem[] } | null>(null);
  const [wfs, setWfs] = useState<{ root?: string; workflows: unknown[] } | null>(null);
  const [version, setVersion] = useState("");
  useEffect(() => {
    api
      .call("meta.get")
      .then((d) => setVersion(d.version))
      .catch(() => {});
    api.call("runs.list").then(setRuns).catch(() => {});
    api.call("workflows.list").then(setWfs).catch(() => {});
  }, []);
  return (
    <div className="ws-menu mt-1.5 flex flex-col gap-0.5 border-t border-line px-1.5 pb-1 pt-2">
      <MenuLine label={t("Theme")}><ThemeToggle /></MenuLine>
      <MenuLine label={t("Language")}><LangSwitch /></MenuLine>
      {(
        <div className="flex flex-col gap-1 px-2.5 py-1.5 text-xs">
          <div><Eyebrow>{t("Workflows")}</Eyebrow> {wfs ? t("{n} discovered", { n: wfs.workflows.length }) : "…"} <code className="block break-all text-2xs text-fg-2" title={wfs?.root}>{wfs?.root ?? ""}</code></div>
          <div><Eyebrow>{t("Runs")}</Eyebrow> {runs ? t("{n} total", { n: runs.runs.length }) : "…"} <code className="block break-all text-2xs text-fg-2" title={runs?.outputDir}>{runs?.outputDir ?? ""}</code></div>
        </div>
      )}
      <MenuLine label={<span className="font-mono">{version ? `kraftwerk ${version}` : "…"}</span>}>
        <UpdateCheck />
      </MenuLine>
    </div>
  );
}

/** One line of the workspace menu: what it is on the left, its control on the right. */
function MenuLine({ label, children }: { label: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 px-2.5 py-1.5">
      <span className="text-sm text-fg-2">{label}</span>
      {children}
    </div>
  );
}

function semverLt(a: string, b: string): boolean {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) < (pb[i] ?? 0);
  }
  return false;
}

/**
 * "check for updates" asks the server to query the npm registry; a newer
 * version gets an "update now" that runs `npm i -g` through the server
 * (POST /api/update) with its output shown here, then hands over to the
 * relaunch. Where the server refuses (container, global folder not
 * writable) the command is shown to run by hand, as before.
 */
function UpdateCheck() {
  const [state, setState] = useState<"idle" | "busy" | "done" | "err">("idle");
  const [info, setInfo] = useState<{ name: string; current: string; latest: string } | null>(null);
  const [job, setJob] = useState<UpdateJob | null>(null);
  const [refused, setRefused] = useState("");
  const [relaunching, setRelaunching] = useState(false);

  async function check(): Promise<void> {
    setState("busy");
    try {
      const d = await api.call("update.check");
      if (!d.latest) throw new Error();
      setInfo(d);
      setState("done");
    } catch {
      setState("err");
    }
  }

  // Follow a running install until it ends; then tell the relaunch pill.
  const running = job?.state === "running";
  useEffect(() => {
    if (!running) return;
    let alive = true;
    const timer = setInterval(async () => {
      try {
        const d = (await api.call("update.status")) as UpdateJob;
        if (!alive) return;
        setJob(d);
      } catch {}
    }, 1000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [running]);

  async function install(): Promise<void> {
    if (!info) return;
    setRefused("");
    const r = await api.request("update.start", { body: { version: info.latest } });
    if (!r.ok) setRefused(r.error ?? t("Update refused"));
    else setJob(r.data);
  }

  if (job && job.state !== "idle" && info) {
    const last = job.log[job.log.length - 1] ?? "";
    if (job.state === "running")
      return (
        <span className={cn(RESULT, "basis-full flex-wrap")}>
          <Icon name="progress_activity" className="ms-sm" /> {t("Installing v{version}…", { version: info.latest })}
          {last && <code className="max-w-full truncate text-2xs text-fg-2" title={job.log.join("\n")}>{last}</code>}
        </span>
      );
    if (job.state === "done")
      return (
        <span className={cn(RESULT, NEWER)}>
          {job.restartable
            ? tr(
                "v{version} installed — <1/>",
                { version: info.latest },
                <Button size="sm" icon="restart_alt" busy={relaunching} onClick={() => { setRelaunching(true); void relaunchTo(info.latest); }}>
                  {relaunching ? t("Relaunching…") : t("Relaunch")}
                </Button>
              )
            : tr("v{version} installed — restart <1>kraftwerk ui</1> to use it", { version: info.latest }, <code />)}
        </span>
      );
    return (
      <span className={cn(RESULT, "basis-full flex-wrap text-bad")} title={job.log.join("\n")}>
        <Icon name="error" className="ms-sm" /> {last ? tr("Install failed — {last} · <1/>", { last }, <code>npm i -g {info.name}@latest</code>) : tr("Install failed · <1/>", null, <code>npm i -g {info.name}@latest</code>)}
      </span>
    );
  }

  if (state === "done" && info) {
    const newer = semverLt(info.current, info.latest);
    return newer ? (
      <span className={cn(RESULT, NEWER)}>
        {tr(
          "v{version} available — <1/>",
          { version: info.latest },
          refused ? (
            <>
              <span className="font-normal text-fg-2" title={refused}>{refused}</span> · <code className="text-2xs">npm i -g {info.name}@latest</code>
            </>
          ) : (
            <Button size="sm" icon="download" onClick={() => void install()}>
              {t("Update now")}
            </Button>
          )
        )}
      </span>
    ) : (
      <span className={RESULT}>
        <Icon name="check" className="ms-sm text-ok" /> {t("Up to date")}
      </span>
    );
  }
  return (
    <Button size="sm" icon={state === "busy" || state === "err" ? undefined : "sync"} disabled={state === "busy"} onClick={() => void check()}>
      {state === "busy" ? t("Checking…") : state === "err" ? t("Npm unreachable — retry") : t("Check for updates")}
    </Button>
  );
}

/** How the update check reads: a small line; a newer version takes the whole row in the accent. */
const RESULT = "inline-flex items-center gap-[5px] text-xs text-fg-2";
const NEWER = "basis-full flex-wrap font-medium text-accent";

interface UpdateJob {
  state: "idle" | "running" | "done" | "failed";
  version?: string;
  log: string[];
  exitCode?: number | null;
  restartable?: boolean;
}

function ThemeToggle() {
  return (
    <Button
      size="sm"
      icon="contrast"
      onClick={() => {
        const el = document.documentElement;
        const next = el.dataset.theme === "light" ? "dark" : "light";
        el.dataset.theme = next;
        kept.set("kw-theme", next);
      }}
    >
      {t("Day / night")}
    </Button>
  );
}
