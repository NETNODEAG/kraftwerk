import { useEffect, useState, type ReactNode } from "react";
import { api, useApi, type ApiResult } from "./api";
import { CloudPanel } from "./settings";
import { CloudMark } from "./cloud-mark";
import { Icon } from "./shared";
import {
  Button,
  cn,
  Hint,
  Page,
  PageHeader,
  Panel,
  Tag,
} from "./ui";
import { t, tr } from "./i18n";

/**
 * Local or cloud — a workspace's mode as one switch (server/workspace-cloud.ts).
 *
 * Local is where everyone starts: no account, everything in files on this
 * machine. Cloud is always one click away — the line under the workspace's
 * name in the K's menu says where it is and opens the switch; #/settings/cloud
 * explains the difference and walks through what cloud mode needs.
 */

type WorkspaceCloud = ApiResult<"workspace.cloud.get">;

export const CLOUD_PAGE = "#/settings/cloud";

/**
 * The workspace's mode, one copy for the whole page: the K's menu, the settings
 * panel and the cloud page read the same state and share one poll (15 s,
 * every 2 s while a switch waits for the machine or the claim). null for a
 * caller the route refuses (a paired device, a member) or before the first
 * answer.
 */
interface CloudState {
  cloud: WorkspaceCloud | null;
  busy: boolean;
  /** Switching to cloud, waiting for the machine to connect or the claim. */
  waiting: boolean;
  error: string;
}

let state: CloudState = { cloud: null, busy: false, waiting: false, error: "" };
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;
let waitUntil = 0;
/** The mode last asked for: an answer to an older switch does not undo a newer one. */
let intent: "local" | "cloud" | null = null;

const set = (patch: Partial<CloudState>) => {
  state = { ...state, ...patch };
  for (const l of listeners) l();
};

async function load(): Promise<void> {
  const r = await api.request("workspace.cloud.get", {});
  if (r.ok) set({ cloud: r.data as WorkspaceCloud });
}

/** The next poll: a switch that waits asks again (and finishes), otherwise the mode is read. */
function schedule(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  if (!listeners.size) return;
  timer = setTimeout(async () => {
    if (state.waiting && Date.now() < waitUntil) await step("cloud");
    else {
      if (state.waiting) set({ waiting: false });
      await load();
    }
    schedule();
  }, state.waiting ? 2_000 : 15_000);
}

/** One switch request; to cloud it waits while the machine connects or the claim is pending. */
async function step(mode: "local" | "cloud"): Promise<void> {
  const r = await api.request("workspace.cloud.set", { body: { mode } });
  if (!r.ok) return set({ error: r.error ?? `HTTP ${r.status}`, waiting: false });
  const c = r.data as WorkspaceCloud;
  // Local chosen meanwhile wins: a late answer to cloud neither restarts the wait nor reloads.
  if (mode !== intent) return;
  const wait = mode === "cloud" && c.mode !== "cloud" && (c.next === "connect" || c.next === "claim");
  set({ cloud: c, waiting: wait, error: "" });
  // Cloud mode on: this browser signs in next — the server sends it there.
  if (mode === "cloud" && c.mode === "cloud") setTimeout(() => location.reload(), 900);
}

async function switchTo(mode: "local" | "cloud"): Promise<void> {
  // Local stops a pending switch to cloud at once.
  intent = mode;
  set({ busy: true, error: "", waiting: false });
  if (mode === "cloud") waitUntil = Date.now() + 600_000;
  await step(mode);
  set({ busy: false });
  schedule();
}

/** This workspace's mode and the switch, shared by every component that shows it. */
export function useWorkspaceCloud() {
  const [, tick] = useState(0);
  useEffect(() => {
    const l = () => tick((n) => n + 1);
    listeners.add(l);
    if (listeners.size === 1) void load().then(schedule);
    return () => {
      listeners.delete(l);
      if (!listeners.size && timer) {
        clearTimeout(timer);
        timer = null;
      }
    };
  }, []);
  return { ...state, to: switchTo };
}

/** What each mode gives — the explanation beside the switch. */
const MODES: Record<
  "local" | "cloud",
  { icon: string; title: string; tagline: string; points: string[] }
> = {
  local: {
    icon: "laptop_mac",
    title: t("Local"),
    tagline: t("Just you, on this machine. No account."),
    points: [
      t("Everything lives in files in this folder — boards, projects, knowledge, chats"),
      t("Agents run here, on your subscriptions and keys"),
      t("Tasks go to agents or to you"),
      t("Your work stays on this machine — only minimal usage info goes out (off in kraftwerk.yml)"),
    ],
  },
  cloud: {
    icon: "cloud",
    title: t("Cloud"),
    tagline: t("Multiplayer, and reachable from anywhere."),
    points: [
      t("Sign in with your kraftwerk cloud account — every change is signed by its person"),
      t("Cloud boards: shared with everyone on the workspace, tasks for people and agents"),
      t("Invite teammates as members — no clone, no install"),
      t("Reach your workspaces from another computer or your phone"),
    ],
  },
};

const STEPS: {
  key: keyof WorkspaceCloud["steps"];
  label: string;
  done: string;
  todo: string;
}[] = [
  {
    key: "machine",
    label: t("Connect this machine"),
    done: t("Connected to kraftwerk cloud"),
    todo: t("The daemon registers this machine with kraftwerk cloud"),
  },
  {
    key: "claim",
    label: t("Claim it with your account"),
    done: t("Claimed"),
    todo: t("Sign in (or sign up) in the browser — once per machine"),
  },
  {
    key: "workspace",
    label: t("Register this workspace"),
    done: t("Known to the cloud by its id"),
    todo: t("kraftwerk.yml gets the workspace's id (commit it)"),
  },
  {
    key: "signin",
    label: t("Sign in here"),
    done: t("People sign in with their cloud account"),
    todo: t("This page asks you to sign in with the account"),
  },
];

/** The steps cloud mode needs, ticked off; the claim with its link and code while it waits. */
function Steps({
  cloud,
  waiting,
}: {
  cloud: WorkspaceCloud;
  waiting: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const current = STEPS.find((s) => !cloud.steps[s.key])?.key;
  return (
    <ol className="m-0 flex list-none flex-col gap-2.5 p-0">
      {STEPS.map((s, i) => {
        const ok = cloud.steps[s.key];
        const here = s.key === current;
        return (
          <li key={s.key} className="flex gap-3">
            <span
              className={cn(
                "grid size-6 flex-none place-items-center rounded-full text-xs font-bold",
                ok
                  ? "bg-ok text-on-accent"
                  : here
                    ? "bg-accent/15 text-accent ring-1 ring-accent"
                    : "bg-surface-2 text-fg-2",
              )}
            >
              {ok ? <Icon name="check" className="text-[15px]" /> : i + 1}
            </span>
            <span className="flex min-w-0 flex-col gap-1">
              <span
                className={cn(
                  "text-sm font-semibold",
                  !ok && !here && "text-fg-2",
                )}
              >
                {s.label}
              </span>
              <span className="text-xs text-fg-2">{ok ? s.done : s.todo}</span>
              {here && s.key === "machine" && cloud.next === "connect" && (
                <span className="mt-1 inline-flex items-center gap-1.5 text-xs text-fg-2">
                  <span className="size-2 animate-pulse rounded-full bg-accent" /> {t("Connecting …")}
                </span>
              )}
              {here &&
                s.key === "claim" &&
                cloud.next === "claim" &&
                cloud.claimUrl && (
                  <span className="mt-1 flex flex-wrap items-center gap-2">
                    <Button
                      external
                      variant="primary"
                      size="sm"
                      href={cloud.claimUrl}
                    >
                      <Icon name="open_in_new" className="ms-sm" /> {t("Sign in & claim")}
                    </Button>
                    {cloud.claimCode && (
                      <button
                        type="button"
                        title={t("Copy the claim code")}
                        onClick={() => {
                          void navigator.clipboard.writeText(cloud.claimCode!);
                          setCopied(true);
                          setTimeout(() => setCopied(false), 1500);
                        }}
                        className="cursor-pointer rounded-control border border-line bg-surface-2 px-2.5 py-1 font-mono text-sm tracking-[0.12em] text-fg"
                      >
                        {copied ? t("Copied") : cloud.claimCode}
                      </button>
                    )}
                    {waiting && (
                      <span className="inline-flex items-center gap-1.5 text-xs text-fg-2">
                        <span className="size-2 animate-pulse rounded-full bg-accent" />{" "}
                        {t("Waiting for the claim …")}
                      </span>
                    )}
                  </span>
                )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function Problem({ cloud, error }: { cloud: WorkspaceCloud; error: string }) {
  const text = error || cloud.problem;
  if (!text) return null;
  return (
    <p className="m-0 flex items-start gap-1.5 rounded-control bg-bad/8 px-3 py-2 text-xs text-bad">
      <Icon name="error" className="ms-sm" />
      <span>{text}</span>
    </p>
  );
}

/** The two modes side by side: what each gives, the current one marked. */
export function ModeCompare({ mode }: { mode?: "local" | "cloud" }) {
  return (
    <div className="grid gap-3 min-[720px]:grid-cols-2">
      {(["local", "cloud"] as const).map((m) => (
        <div
          key={m}
          className={cn(
            "flex flex-col gap-2 rounded-card border p-4",
            mode === m
              ? m === "cloud"
                ? "border-accent bg-accent/5"
                : "border-fg/30 bg-surface"
              : "border-line bg-surface",
          )}
        >
          <div className="flex items-center gap-2">
            <Icon
              name={MODES[m].icon}
              className={cn(
                "text-xl",
                m === "cloud" ? "text-accent" : "text-fg-2",
              )}
            />
            <span className="font-semibold">{MODES[m].title}</span>
            {mode === m && <Tag className="ml-auto">{t("This workspace")}</Tag>}
          </div>
          <span className="text-sm text-fg-2">{MODES[m].tagline}</span>
          <ul className="m-0 flex flex-col gap-1.5 pl-0">
            {MODES[m].points.map((p) => (
              <li key={p} className="flex list-none gap-2 text-sm">
                <Icon
                  name="check"
                  className={cn(
                    "ms-sm mt-px",
                    m === "cloud" ? "text-accent" : "text-fg-2",
                  )}
                />
                <span>{p}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/**
 * Where a workspace is — its line in the K's menu says which one, opened it says what that means:
 *
 *   local      runs on a machine, not connected to kraftwerk cloud
 *   connected  runs on a machine, connected to kraftwerk cloud (cloud mode)
 *   hosted     runs in kraftwerk cloud, in a sandbox started for it
 */
type Place = "local" | "connected" | "hosted";

/** What each means, as the two things one asks: where the files and the agents are, and who gets in. */
const PLACES: Record<Place, { icon: string; title: string; files: string; people: string }> = {
  local: {
    icon: "laptop_mac",
    title: t("Only on this machine"),
    files: t("Files and agents are on this machine."),
    people: t("Nobody else gets in. Connect to the cloud to work with others and from anywhere."),
  },
  connected: {
    icon: "cloud_sync",
    title: t("Connected to the cloud"),
    files: t("Files and agents stay on this machine. It has to be on for others to work here."),
    people: t("People sign in with their cloud account, and cloud boards are shared."),
  },
  hosted: {
    icon: "cloud_done",
    title: t("Runs in the cloud"),
    files: t("Files and agents are in the cloud. It keeps running with every machine off."),
    people: t("People sign in with their cloud account, and cloud boards are shared."),
  },
};

/** This workspace's place and what it means. Only the one it is: the others are on the page behind "What's the difference?". */
function PlaceFacts({ place, trouble, bare }: { place: Place; /** What is wrong with the connection, in place of the name. */ trouble?: string; /** Without the name: the line it opens from has it. */ bare?: boolean }) {
  const p = PLACES[place];
  return (
    <div className="flex flex-col gap-2.5">
      {!bare && (
        <span className={cn("flex items-center gap-2.5 font-semibold", trouble && "text-bad")}>
          {place === "local" ? <Icon name={p.icon} className="text-[20px]" /> : <CloudMark state={trouble ? "broken" : "on"} className="flex-none" />}
          {trouble ?? p.title}
        </span>
      )}
      {([[place === "hosted" ? "cloud" : "laptop_mac", p.files], ["group", p.people]] as const).map(([icon, text]) => (
        <span key={icon} className="flex items-start gap-2.5 text-sm text-fg-2">
          <Icon name={icon} className={cn("ms-sm mt-0.5 text-center", bare ? "w-6" : "w-5")} />
          <span>{text}</span>
        </span>
      ))}
    </div>
  );
}

/** What is wrong with the connection, in place of the place's name. */
const troubleOf = (cloud: WorkspaceCloud): string | undefined =>
  cloud.mode !== "cloud" ? undefined : cloud.deleted ? t("Deleted in the cloud") : cloud.state !== "connected" ? t("Cloud not answering") : undefined;

/** What can be done about where the workspace is — connect it, open it in the cloud, disconnect it: the same buttons in the K's menu, in the settings and on the cloud's page. */
function CloudActions({ sw, cloud, hosted, children }: { sw: ReturnType<typeof useWorkspaceCloud>; cloud: WorkspaceCloud; hosted: boolean; children?: ReactNode }) {
  const isCloud = cloud.mode === "cloud";
  return (
    <div className="flex flex-wrap items-center gap-2">
      {isCloud && cloud.workspaceUrl && !cloud.deleted && (
        <Button external variant="primary" size="sm" icon="open_in_new" href={cloud.workspaceUrl}>
          {t("Open in the cloud")}
        </Button>
      )}
      {children}
      {/* A workspace that runs in the cloud has nothing to disconnect. */}
      {!hosted &&
        (isCloud || sw.waiting ? (
          <Button variant="secondary" size="sm" busy={sw.busy} onClick={() => void sw.to("local")} title={isCloud ? t("The workspace stays on this machine; cloud boards are out of sight until you connect again") : undefined}>
            {isCloud ? t("Disconnect") : t("Cancel")}
          </Button>
        ) : (
          <Button variant="primary" size="sm" icon="cloud" busy={sw.busy} onClick={() => void sw.to("cloud")}>
            {t("Connect to the cloud")}
          </Button>
        ))}
    </div>
  );
}

/**
 * Where this workspace is, as the line under its name in the K's menu
 * (space-menu.tsx): only on this machine, connected to the cloud, or running
 * there. It opens in place: what that means, and what can be done about it.
 * While a connection waits for its claim it is open by itself. A member, who
 * has no mode to switch, sees only that it runs in the cloud; nothing on a
 * server without the route.
 */
export function CloudLine({ close }: { close: () => void }) {
  const me = useApi("me.get", {}, { interval: 60_000 });
  const sw = useWorkspaceCloud();
  const [open, setOpen] = useState(false);
  const { cloud } = sw;
  const hosted = me?.runsIn === "cloud";
  const line = "flex w-full items-center gap-2.5 rounded-control px-2.5 py-1.5 text-left text-sm";
  if (!cloud || me?.via === "member")
    return hosted ? (
      <span className={line} title={PLACES.hosted.files}>
        <span className="grid w-6 flex-none place-items-center"><CloudMark state="on" /></span> {PLACES.hosted.title}
      </span>
    ) : null;
  const place: Place = hosted ? "hosted" : cloud.mode === "cloud" ? "connected" : "local";
  const trouble = troubleOf(cloud);
  const shown = open || sw.waiting;
  return (
    // cloud-line: the tests find it by this name.
    <div className={cn("cloud-line rounded-control", shown && "bg-surface-2")} data-place={place}>
      <button type="button" className={cn(line, "cursor-pointer border-0 bg-transparent font-[inherit] text-fg hover:bg-surface-2")} aria-expanded={shown} onClick={() => setOpen(!shown)}>
        <span className="grid w-6 flex-none place-items-center"><CloudMark state={place === "local" ? "local" : trouble ? "broken" : "on"} /></span>
        <span className={cn("min-w-0 flex-1 truncate", trouble && "font-medium text-bad")}>{trouble ?? PLACES[place].title}</span>
        {place === "local" && !shown && <span className="flex-none text-fg-2">{t("Connect")}</span>}
        <Icon name={shown ? "expand_less" : "expand_more"} className="ms-sm flex-none text-fg-2" />
      </button>
      {shown && (
        <div className="flex flex-col gap-3.5 px-2.5 pt-1.5 pb-3">
          <PlaceFacts bare place={place} />
          {sw.waiting && <Steps cloud={cloud} waiting />}
          <Problem cloud={cloud} error={sw.error} />
          <CloudActions sw={sw} cloud={cloud} hosted={hosted} />
          <a className="self-start text-xs text-fg-2 underline-offset-2 hover:text-accent" href={CLOUD_PAGE} onClick={close}>
            {t("What's the difference?")}
          </a>
        </div>
      )}
    </div>
  );
}

/** On the K: the connection of this workspace needs a look — the cloud does not answer, or has it no more. Nothing while all is well. */
export function CloudAlert() {
  const { cloud } = useWorkspaceCloud();
  const trouble = cloud && troubleOf(cloud);
  if (!trouble) return null;
  return (
    // cloud-alert: the tests find it by this name.
    <span className="cloud-alert pointer-events-none absolute -bottom-1 left-6 rounded-full bg-bad px-1 text-3xs leading-[14px] font-semibold text-white">
      <span aria-hidden="true">!</span>
      <span className="sr-only">{trouble}</span>
    </span>
  );
}

/** The settings page's panel: where the workspace is and what can be done about it, as the K's menu says it, and the way to the full page. */
export function CloudModePanel() {
  const sw = useWorkspaceCloud();
  const hosted = useApi("me.get", {}, { interval: 60_000 })?.runsIn === "cloud";
  const { cloud } = sw;
  if (!cloud) return null;
  const isCloud = cloud.mode === "cloud";
  return (
    <Panel
      title={t("Local or cloud")}
      actions={
        <Button variant="quiet" size="sm" icon="info" href="/settings/cloud">
          {t("What's the difference?")}
        </Button>
      }
    >
      <div className="flex flex-col gap-3.5 px-[18px] py-3.5">
        <PlaceFacts place={hosted ? "hosted" : isCloud ? "connected" : "local"} trouble={troubleOf(cloud)} />
        {sw.waiting && <Steps cloud={cloud} waiting />}
        {isCloud && !sw.waiting && (
          <Hint>{tr("The workspace's files: kraftwerk sync keeps them in step through kraftwerk cloud, for everyone on it — set up and set under <1>git sync</1>.", null, <a href="#/settings" />)}</Hint>
        )}
        <Problem cloud={cloud} error={sw.error} />
        <CloudActions sw={sw} cloud={cloud} hosted={hosted} />
      </div>
    </Panel>
  );
}

/** #/settings/cloud — the explanation, the steps with what can be done, and this machine's record. */
export function CloudScreen() {
  const sw = useWorkspaceCloud();
  const hosted = useApi("me.get", {}, { interval: 60_000 })?.runsIn === "cloud";
  const { cloud } = sw;
  const mode = cloud?.mode;
  return (
    <Page>
      <PageHeader
        icon={mode === "cloud" ? "cloud" : "laptop_mac"}
        title={t("Local or cloud")}
      />
      <Hint className="text-sm">{t("kraftwerk runs fully on your machine. Cloud mode adds people — and a way in from anywhere.")}</Hint>
      <ModeCompare mode={mode} />
      {cloud && (
        <Panel title={mode === "cloud" ? (troubleOf(cloud) ?? t("Connected to the cloud")) : t("Connect to the cloud")}>
          <div className="flex flex-col gap-3.5 px-[18px] py-4">
            {mode !== "cloud" && !sw.waiting && (
              <Hint>
                {t("One click does it: kraftwerk connects this machine, registers the workspace and — the only step you do yourself — opens the cloud so you can sign in and claim the machine. Then this page asks you to sign in. Switching back to local is just as quick.")}
              </Hint>
            )}
            <Steps cloud={cloud} waiting={sw.waiting} />
            <Problem cloud={cloud} error={sw.error} />
            <CloudActions sw={sw} cloud={cloud} hosted={hosted}>
              {mode === "cloud" && !cloud.deleted && (
                <Button variant="secondary" size="sm" icon="view_kanban" href="/boards">
                  {t("Create a cloud board")}
                </Button>
              )}
            </CloudActions>
          </div>
        </Panel>
      )}
      <Faq />
      <CloudPanel />
    </Page>
  );
}

const QUESTIONS: [string, ReactNode][] = [
  [
    t("What goes to the cloud?"),
    tr(
      "In both modes your files, chats, knowledge, runs and agent sessions stay on this machine. Even in local mode, kraftwerk reports minimal usage info: the daemon registers the machine (its name, your handle, hostname, platform and kraftwerk version) and the workspaces it serves (their names and ids, no folder paths, no content). It is on by default; <1/> in a workspace's kraftwerk.yml leaves that workspace out, <2/> stops it for the whole machine. Once you claim the machine, the cloud also learns the folder paths and which routines ran. In cloud mode, cloud boards and their tasks live in the cloud.",
      null,
      <code>cloud: {"{ enabled: false }"}</code>,
      <code>kraftwerk cloud off</code>,
    ),
  ],
  [
    t("Do my agents run in the cloud?"),
    t("No. Agents always run here, on your own subscriptions and keys. In cloud mode they can pick up tasks from cloud boards, signed as themselves."),
  ],
  [
    t("Can I go back to local?"),
    t("Any time, with Disconnect: nobody needs to sign in any more and cloud boards disappear from view — they stay in the cloud until you connect again. Local boards are untouched either way."),
  ],
  [
    t("What about my teammates?"),
    tr(
      "In cloud mode, <1/> (or the cloud's workspace page) gives them a link: they join as members and open the workspace from their browser — no clone, no install. Someone with a clone of the repo signs in with their own account on their own machine.",
      null,
      <code>kraftwerk invite</code>,
    ),
  ],
  [
    t("And in the terminal?"),
    tr(
      "<1/> does the same as the button, <2/> goes back; <3/> makes a cloud board.",
      null,
      <code>kraftwerk cloud connect</code>,
      <code>kraftwerk cloud disconnect</code>,
      <code>kraftwerk boards create &lt;title&gt; --cloud</code>,
    ),
  ],
];

function Faq() {
  return (
    <Panel title={t("Questions")}>
      <div className="flex flex-col divide-y divide-line">
        {QUESTIONS.map(([q, a]) => (
          <details key={q} className="group px-[18px] py-3">
            <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-semibold">
              <Icon
                name="chevron_right"
                className="ms-sm transition-transform group-open:rotate-90"
              />
              {q}
            </summary>
            <p className="m-0 mt-2 pl-6 text-sm text-fg-2">{a}</p>
          </details>
        ))}
      </div>
    </Panel>
  );
}
