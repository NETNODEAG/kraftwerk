import { useEffect, useRef, useState, type ReactNode } from "react";
import { useApi } from "./api";
import { useAttention } from "./attention";
import { Icon } from "./shared";
import { Signal, type SignalState } from "./signal";
import { cn, Popover } from "./ui";
import { t } from "./i18n";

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
 * Pressed, the K opens the one menu of where you are and where else you can
 * go (space-menu.tsx): this workspace with its
 * cloud connection, the other workspaces, and kraftwerk cloud. It was a link
 * to all workspaces with a small button beside it (until 2026-12-22); that
 * page is a line of the menu now.
 */
export function Pulse({ menu, alert }: { /** On the K: a mark for something in the menu that needs a look. */ alert?: ReactNode; /** The menu's content (app.tsx). */ menu: (close: () => void) => ReactNode }) {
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
  const mark = <Signal glyph="k" state={state ?? "idle"} size={32} progress={loneRun?.phasesTotal ? loneRun.phasesDone / loneRun.phasesTotal : undefined} />;
  return (
    <span className="relative inline-flex flex-none">
      <Popover
        inBar
        className="max-h-[calc(100dvh-80px)] w-[340px] max-w-[94vw] overflow-y-auto"
        trigger={({ open, toggle }) => (
          // pulse: the tests find the K by it.
          <button
            type="button"
            className={cn("pulse flex cursor-pointer items-center gap-0.5 rounded-lg border-0 bg-transparent p-0 pr-0.5 text-fg-2 outline-offset-2 transition-colors hover:bg-surface-2 hover:text-fg", open && "bg-surface-2 text-fg")}
            aria-label={t("Kraftwerk AI menu: {state}", { state: says })}
            title={t("Where you are, and where else you can go")}
            aria-haspopup="menu"
            aria-expanded={open}
            data-at-work={n}
            onClick={toggle}
          >
            {mark}
            <Icon name="expand_more" className="ms-sm" />
          </button>
        )}
      >
        {(close) => <div className="pulse-panel flex flex-col">{menu(close)}</div>}
      </Popover>
      {alert}
    </span>
  );
}
