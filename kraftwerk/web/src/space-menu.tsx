import { type ReactNode, useEffect, useState } from "react";
import { LangSwitch, t, tr } from "./i18n";
import { relaunchTo } from "./topbar";
import { api, useApi, workspaceInPath, type ApiResult } from "./api";
import { CloudMark } from "./cloud-mark";
import { CloudLine } from "./cloud-mode";
import { Faces, type Someone } from "./team";
import { Button, cn, Dot, Eyebrow, IconButton } from "./ui";
import { Icon, startWorkspace, workspaceHref } from "./shared";
import { kept } from "./storage";

type CloudWorkspace = ApiResult<"workspaces.cloud">["workspaces"][number];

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
  /** Its id in kraftwerk cloud. */
  id?: string;
  /** Connected to kraftwerk cloud, or only on this machine; absent from a server that does not tell (before 0.132). */
  cloud?: boolean;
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
/** One row of the switcher: the name and path, then what is on the right. */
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
  start: starter = startWorkspace,
  newTab,
  role = "menuitem",
  extra,
  selected,
}: {
  entry: SwitcherEntry;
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
    >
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
  newTab,
  role = "menuitem",
  sub,
  extra,
  selected,
}: {
  entry: SwitcherEntry;
  newTab?: boolean;
  role?: string;
  sub?: ReactNode;
  extra?: ReactNode;
  selected?: boolean;
}) {
  const link = (
    <a
      className={cn(ROW, "hover:bg-surface-2 active:bg-surface-2", extra !== undefined && "min-w-0 flex-1", selected && "bg-surface-2")}
      role={role}
      aria-selected={role === "option" ? !!selected : undefined}
      href={workspaceHref(entry)}
      {...(newTab ? { target: "_blank", rel: "noopener" } : {})}
    >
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

/** Where all workspaces are: this kraftwerk's own page — every workspace, and what needs you across them — where a daemon serves this one (reached the way this page was: on its path, on <name>.localhost, or as the server names it); a workspace served alone has its list of workspaces instead. */
function allWorkspaces(hub?: string | null): string {
  if (workspaceInPath) return "/";
  const { protocol, hostname, port } = window.location;
  return hostname.endsWith(".localhost") ? `${protocol}//kraftwerk.localhost${port ? `:${port}` : ""}/` : (hub ?? "#/workspaces");
}

/** A line of the menu: a name, what is on the right. */
const LINE = "flex min-h-9 w-full items-center gap-2.5 rounded-control px-2.5 py-1.5 text-left text-sm text-fg no-underline transition-colors";
const LINK = cn(LINE, "cursor-pointer border-0 bg-transparent font-[inherit] hover:bg-surface-2");

/** One part of the menu, under its name. */
function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mt-1.5 flex flex-col border-t border-line pt-1.5" role="group" aria-label={title}>
      <Eyebrow className="block px-2.5 pt-1 pb-0.5">{title}</Eyebrow>
      {children}
    </div>
  );
}

/** Who is on a workspace, where that is more than oneself. */
function People({ people }: { people?: Someone[] }) {
  if (!people || people.length < 2) return null;
  return (
    <span className="flex-none" title={people.map((p) => p.handle).join(", ")}>
      <Faces small people={people} />
      <span className="sr-only">{t("{n} people", { n: people.length })}</span>
    </span>
  );
}

/** A workspace that runs in kraftwerk cloud. One asleep is woken on its page there. */
function HostedWorkspace({ ws }: { ws: CloudWorkspace }) {
  return (
    <a className={LINK} role="menuitem" href={ws.url} {...(ws.running ? {} : { target: "_blank", rel: "noopener" })}>
      <span className="min-w-0 flex-1 truncate">{ws.name}</span>
      <People people={ws.people} />
      {!ws.running && <span className="flex-none text-xs text-fg-2">{t("Asleep")}</span>}
    </a>
  );
}

/**
 * Another workspace to go to. One that is stopped is started first (by this
 * instance, or the daemon) and opened once it answers. Its path is in the
 * tooltip, and under the name only where two carry the same one.
 */
function OtherWorkspace({ entry, twin, people }: { entry: SwitcherEntry; twin: boolean; people?: Someone[] }) {
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const stopped = entry.live === false && !!entry.root;
  const missing = stopped && entry.exists === false;
  const where = [entry.rootLabel, entry.here ? "" : shortHost(entry.url)].filter(Boolean).join(" · ");
  const sub = error || (missing ? t("Folder missing") : twin ? where : "");
  const body = (
    <>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={cn("truncate", missing && "text-fg-2 line-through")}>{entry.name}</span>
        {sub && <span className={cn("truncate text-xs", error ? "text-bad" : "text-fg-2")}>{sub}</span>}
      </span>
      <People people={people} />
      {entry.cloud && (
        <span className="flex-none" title={t("Connected to the cloud")}>
          <CloudMark state="on" size={16} />
          <span className="sr-only">{t("Connected to the cloud")}</span>
        </span>
      )}
    </>
  );
  if (!stopped)
    return (
      <a className={LINK} role="menuitem" href={workspaceHref(entry)} title={where}>
        {body}
      </a>
    );
  const start = async () => {
    setStarting(true);
    setError("");
    try {
      await openWhenReady(startWorkspace(entry.root!));
    } catch (err) {
      setError((err as Error).message);
    }
    setStarting(false);
  };
  return (
    <button type="button" className={cn(LINK, "disabled:cursor-default")} role="menuitem" data-start-root={entry.root} title={error || where} disabled={missing || starting} onClick={() => void start()}>
      {body}
      {!missing && <span className="flex-none text-xs text-fg-2">{starting ? t("Starting") : t("Start")}</span>}
    </button>
  );
}

/**
 * What the K opens (pulse.tsx): the one place that says where you are and
 * where else you can go. This workspace, with where it runs and its cloud
 * connection (cloud-mode.tsx); kraftwerk cloud, with the personal chat and the
 * organisation; the hosted workspaces, which run there; and the ones on this
 * machine, each marked when it is connected to the cloud, those not running
 * (~/.kraftwerk/workspaces) folded away. Faces say who is on one. The
 * product's own switches are the last line.
 */
export function SpaceMenu({
  name,
  root,
  entries,
  hub,
  cloudUrl,
  tools,
  close,
}: {
  name: string;
  /** Root with ~ for display. */
  root: string;
  entries: SwitcherEntry[];
  /** The page of all workspaces, as the server names it. */
  hub?: string | null;
  /** Kraftwerk cloud as browsers reach it; none where the machine has no cloud. */
  cloudUrl?: string;
  /** A phone's tools, whose bar has no room for them. */
  tools?: ReactNode;
  /** Closes the menu it is in. */
  close: () => void;
}) {
  const twin = (e: SwitcherEntry) => e.name === name || entries.some((o) => o !== e && o.name === e.name);
  const cloud = useApi("workspaces.cloud", {}, { interval: 60_000 })?.workspaces ?? [];
  const hosted = cloud.filter((w) => w.hosted);
  const people = new Map(cloud.map((w) => [w.id, w.people]));

  return (
    // space-menu: the tests find the menu by it.
    <div className="space-menu flex flex-col">
      <div role="group" aria-label={t("This workspace")}>
        <a className={cn(LINK, "font-semibold")} href="#/" aria-current="true" title={root || undefined} onClick={close}>
          <span className="min-w-0 flex-1 truncate">{name}</span>
          <Icon name="check" className="ms-sm flex-none text-fg-2" />
        </a>
        <CloudLine close={close} />
      </div>
      {cloudUrl && (
        <Part title="Kraftwerk Cloud">
          <CloudLink href={`${cloudUrl}/chat`} title={t("Personal chat")} />
          {/* The cloud leads "/" to the organisation one was in last, or to one's only one. */}
          <CloudLink href={`${cloudUrl}/`} title={t("Organisation")} />
        </Part>
      )}
      {hosted.length > 0 && (
        <Part title={t("Hosted workspaces")}>
          {hosted.map((w) => (
            <HostedWorkspace key={w.id} ws={w} />
          ))}
        </Part>
      )}
      {entries.length > 0 && (
        <Part title={t("Local workspaces")}>
          <Others entries={entries} twin={twin} people={people} />
        </Part>
      )}
      <div className="mt-1.5 border-t border-line pt-1.5">
        <a className={cn(LINK, "text-fg-2")} role="menuitem" href={allWorkspaces(hub)} onClick={close}>
          {t("All workspaces")}
        </a>
      </div>
      {tools && <div className="mt-1.5">{tools}</div>}
      <ProductLine />
    </div>
  );
}

/** The workspaces on this machine: the running ones, and folded away the ones that are not. */
function Others({ entries, twin, people }: { entries: SwitcherEntry[]; twin: (e: SwitcherEntry) => boolean; people: Map<string, Someone[]> }) {
  const [unfolded, setUnfolded] = useState(false);
  const stopped = entries.filter((e) => e.live === false);
  const row = (e: SwitcherEntry) => <OtherWorkspace key={e.root ?? e.url} entry={e} twin={twin(e)} people={e.id ? people.get(e.id) : undefined} />;
  return (
    <>
      {entries.filter((e) => e.live !== false).map(row)}
      {stopped.length > 0 && (
        <button type="button" className={cn(LINK, "text-fg-2")} aria-expanded={unfolded} onClick={() => setUnfolded(!unfolded)}>
          <span className="min-w-0 flex-1 truncate">{t("Not running · {n}", { n: stopped.length })}</span>
          <Icon name={unfolded ? "expand_less" : "expand_more"} className="ms-sm flex-none" />
        </button>
      )}
      {unfolded && stopped.map(row)}
    </>
  );
}

/** A place in kraftwerk cloud, in a tab of its own. */
function CloudLink({ href, title }: { href: string; title: string }) {
  return (
    <a className={LINK} role="menuitem" href={href} target="_blank" rel="noopener">
      <span className="min-w-0 flex-1 truncate">{title}</span>
      <Icon name="open_in_new" className="ms-sm flex-none text-fg-2" />
    </a>
  );
}

/** The menu's last line, of the product and not of a place: day or night, the language, which kraftwerk runs this and whether there is a newer one. */
function ProductLine() {
  const version = useApi("meta.get", {}, { interval: 30_000 })?.version;
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 border-t border-line px-1 pt-2 pb-0.5">
      <ThemeToggle />
      <LangSwitch />
      <span className="ml-auto text-xs text-fg-2">{version ? `v${version}` : ""}</span>
      <UpdateCheck />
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
  // At rest an icon beside the version; words once there is something to say.
  if (state === "idle") return <IconButton size="sm" icon="sync" label={t("Check for updates")} onClick={() => void check()} />;
  return (
    <Button size="sm" disabled={state === "busy"} onClick={() => void check()}>
      {state === "busy" ? t("Checking…") : t("Npm unreachable — retry")}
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
    <IconButton
      size="sm"
      icon="contrast"
      label={t("Day / night")}
      onClick={() => {
        const el = document.documentElement;
        const next = el.dataset.theme === "light" ? "dark" : "light";
        el.dataset.theme = next;
        kept.set("kw-theme", next);
      }}
    />
  );
}
