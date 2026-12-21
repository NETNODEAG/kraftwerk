import { useEffect, useRef, useState, type ReactNode } from "react";
import { useApi, workspaceInPath } from "./api";
import { useAttention } from "./attention";
import { chatHref } from "./dashboard";
import { Link, setExpertMode, useExpertMode } from "./shared";
import { Signal, type SignalState } from "./signal";
import { Eyebrow, IconButton, ListRow, Popover, SwitchTrack } from "./ui";
import { t } from "./i18n";

/** What a chat's agent is doing, in words. */
const ACTIVITY: Record<string, string> = { thinking: t("thinking"), working: t("working"), writing: t("writing") };

/** How long the K says that something new waits for you, or that something ended. */
const ASKED_MS = 2600;

/** True for a moment after a count went up (the first count known is not a rise). */
function useRose(n: number | undefined): boolean {
  const before = useRef(n);
  const [on, setOn] = useState(false);
  useEffect(() => {
    const rose = before.current !== undefined && n !== undefined && n > before.current;
    before.current = n ?? before.current;
    if (!rose) return;
    setOn(true);
    const id = setTimeout(() => setOn(false), ASKED_MS);
    return () => clearTimeout(id);
  }, [n]);
  return on;
}

/**
 * The logo in the top bar, as the workspace's pulse: the K of "Kraftwerk AI"
 * on its tile. It is still while nothing goes on and moves only for
 * something that happens — work under way anywhere in the workspace (one
 * thing thinking shimmers, anything else circles the K; a lone run fills it
 * as far as it is), its end (a check, or a cross when a run failed), and the
 * moment something new starts waiting for you. What already waits is the
 * "next" button's to say: twenty open reviews would flash for ever and the K
 * would never be seen. The K itself always stays readable: writing, which
 * covers a tile with lines, is "at work" here.
 *
 * The K is the logo, and a logo leads home: to this kraftwerk's own page with
 * every workspace (Lukas, 2026-12-08). The small button beside it says what
 * the movement is about — what is at work, each a link —, lists the
 * workspaces (this one and the others to switch to: the K is every
 * workspace's, the sidebar's head is this one's) and holds the product's
 * own switches, the theme and expert mode.
 */
export function Pulse({ menu, alert }: { /** On the small button: a mark for something in the panel that needs a look. */ alert?: ReactNode; /** In the panel, under what is at work: the workspaces — this one and the others to switch to — and the product's own lines (app.tsx). */ menu?: (close: () => void) => ReactNode }) {
  const chats = useApi("chats.list", {});
  const runs = useApi("runs.list", {}, { fast: true });
  const waiting = useAttention();
  const busy = (chats?.chats ?? []).filter((c) => c.busy && !c.awaitingApproval);
  const running = (runs?.runs ?? []).filter((r) => r.status === "running" && !r.awaitingDecision);
  const n = busy.length + running.length;
  const asked = useRose(waiting?.length);

  // An end the page has seen: something that was at work is through — a check for a moment, a cross when it was a run
  // that failed. Not something that stopped to wait for you (a chat asking for approval, a run at a decision): that
  // has not ended, and a check there would say it had.
  const atWork = [...busy.map((c) => `c:${c.id}`), ...running.map((r) => `r:${r.id}`)];
  const open = new Set([...(chats?.chats ?? []).filter((c) => c.busy).map((c) => `c:${c.id}`), ...(runs?.runs ?? []).filter((r) => r.status === "running").map((r) => `r:${r.id}`)]);
  const before = useRef<string[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [ended, setEnded] = useState<"done" | "failed">();
  useEffect(() => {
    const gone = before.current.filter((id) => !open.has(id));
    before.current = atWork;
    if (!gone.length) return;
    const failed = gone.some((id) => id.startsWith("r:") && runs?.runs.find((r) => `r:${r.id}` === id)?.status === "failed");
    setEnded(failed ? "failed" : "done");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setEnded(undefined), ASKED_MS);
    // What is at work, and what of it only waits, are read when the set changes.
  }, [atWork.join("|"), [...open].join("|")]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => clearTimeout(timer.current), []);

  const loneChat = n === 1 ? busy[0] : undefined;
  const loneRun = n === 1 ? running[0] : undefined;
  const state: SignalState | undefined = asked
    ? "waiting"
    : n === 0
      ? ended
      : loneChat?.activity === "thinking"
        ? "thinking"
        : loneRun?.phasesTotal
          ? "progress"
          : "working";
  const says = asked ? t("something new waits for you") : n === 0 ? t("all quiet") : t("{n} at work", { n });
  const logoTitle = asked
    ? t("Kraftwerk AI · something new waits for you — to all workspaces")
    : n === 0
      ? t("Kraftwerk AI · all quiet — to all workspaces")
      : t("Kraftwerk AI · {n} at work — to all workspaces", { n });

  // Where the logo leads: this kraftwerk's own page — every workspace, and what needs you across them — where a
  // daemon serves this one (reached the way this page was: on its path, on <name>.localhost, or as the server names
  // it); a workspace served alone has its list of workspaces instead.
  const meta = useApi("meta.get", {}, { interval: 30_000 });
  const { protocol, hostname, port } = window.location;
  const hub = workspaceInPath ? "/" : hostname.endsWith(".localhost") ? `${protocol}//kraftwerk.localhost${port ? `:${port}` : ""}/` : meta?.hub;
  const mark = <Signal glyph="k" state={state ?? "idle"} size={32} progress={loneRun?.phasesTotal ? loneRun.phasesDone / loneRun.phasesTotal : undefined} />;
  // pulse: the tests find the logo by it.
  const logo = { className: "pulse grid size-8 flex-none place-items-center rounded-lg no-underline outline-offset-2", title: logoTitle, "aria-label": `Kraftwerk AI: ${says}`, "data-at-work": n };

  return (
    <span className="flex flex-none items-center gap-0.5">
      {hub ? <a href={hub} {...logo}>{mark}</a> : <Link href="/workspaces" {...logo}>{mark}</Link>}
    <span className="relative inline-flex">
    <Popover
      inBar
      className="max-h-[calc(100dvh-80px)] w-[380px] max-w-[94vw] overflow-y-auto"
      trigger={({ open, toggle }) => (
        // pulse-more: the tests open the panel by it.
        <IconButton size="sm" icon="expand_more" label={t("what is at work, and the workspaces")} title={n ? t("{n} at work — show what", { n }) : t("what is at work, and the other workspaces")} aria-expanded={open} className="pulse-more text-fg-2" onClick={toggle} />
      )}
    >
      {(close) => (
        <div className="pulse-panel flex flex-col gap-1">
          <Eyebrow className="px-2.5 pt-1.5">{n === 0 ? "Kraftwerk AI" : t("At work · {n}", { n })}</Eyebrow>
          {n === 0 && <p className="m-0 px-2.5 pb-1.5 text-sm text-fg-2">{t("All quiet: nothing is at work in this workspace.")}</p>}
          {busy.map((c) => (
            <ListRow
              key={c.id}
              size="sm"
              href={chatHref(c)}
              onClick={close}
              leading={<Signal glyph="chats" state={c.activity ?? "thinking"} size={24} />}
              title={(c.title || t("New chat")).replace(/^(?:⏰|📋)\s*/u, "")}
              meta={c.activity ? (ACTIVITY[c.activity] ?? c.activity) : ACTIVITY.thinking}
            />
          ))}
          {running.map((r) => (
            <ListRow
              key={r.id}
              size="sm"
              href={`/runs/${encodeURIComponent(r.id)}`}
              onClick={close}
              leading={<Signal glyph="runs" state={r.phasesTotal ? "progress" : "working"} progress={r.phasesTotal ? r.phasesDone / r.phasesTotal : undefined} size={24} />}
              title={r.workflow ?? t("a run")}
              meta={r.currentPhase ?? t("running")}
            />
          ))}
          {menu?.(close)}
        </div>
      )}
    </Popover>
    {alert}
    </span>
    </span>
  );
}

/**
 * Expert mode switch, in the top bar beside the search (a phone has it under the K, `PhoneTools`): just the track, so it
 * does not push the workspace's name out of the middle; what it does is
 * explained on hover (and on keyboard focus). On = the full view, off = the
 * radically simplified UI (tool activity collapses to "working…", harness and
 * paths hidden).
 */
export function ExpertToggle() {
  const on = useExpertMode();
  return (
    <span className="group/expert relative inline-flex flex-none">
      <button
        type="button"
        // expert-toggle: the tests flip the mode by it.
        className="expert-toggle grid cursor-pointer place-items-center rounded-full border-0 bg-transparent p-0 outline-offset-2"
        aria-label={t("Expert mode")}
        aria-describedby="expert-toggle-tip"
        aria-pressed={on}
        onClick={() => setExpertMode(!on)}
      >
        <SwitchTrack checked={on} />
      </button>
      <span
        id="expert-toggle-tip"
        role="tooltip"
        className="pointer-events-none invisible absolute right-0 top-[calc(100%+10px)] z-popover w-[260px] rounded-card border border-line bg-surface px-3 py-2.5 opacity-0 shadow-pop transition-opacity delay-0 group-hover/expert:visible group-hover/expert:opacity-100 group-hover/expert:delay-300 group-has-[:focus-visible]/expert:visible group-has-[:focus-visible]/expert:opacity-100"
      >
        <span className="block text-sm font-semibold text-fg">{on ? t("Expert mode · on") : t("Expert mode · off")}</span>
        <span className="mt-1 block text-xs text-fg-2">
          {on ? t("You see everything: every tool call, file path and setting.") : t("The simplified view: what an agent is doing in plain words, each stretch of work folded into one line, without the machinery.")}
        </span>
        <span className="mt-1.5 block text-xs text-fg-2">{on ? t("Click to turn it off.") : t("Click to turn it on.")}</span>
      </span>
    </span>
  );
}
