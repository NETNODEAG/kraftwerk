import { useEffect, useState, useSyncExternalStore } from "react";
import { api, useApi } from "./api";
import { Icon, fmtAgo, navigate, useHashPath } from "./shared";
import type { AttentionItem, AttentionOwner } from "./types";
import { Button, ListRow, ProjectName, Popover, Section } from "./ui";
import { t } from "./i18n";

/**
 * What needs you (GET /api/attention), polled once for the whole page and
 * shared: the counts beside the places, the tab title and "next" all read
 * the same list. "next" in the top bar is the one queue: its count opens
 * the list of everything waiting, in every place, grouped by whose it is;
 * "next" itself is the way through it: each press opens the next item
 * where it lives, with its context around it, and the chat scrolls to the
 * waiting card and lights it up. The bell beside it keeps the updates.
 */

let items: AttentionItem[] | null = null;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;

async function tick(): Promise<void> {
  try {
    const r = await api.request("attention.list");
    if (r.ok) {
      items = r.data.items;
      for (const l of listeners) l();
    }
  } catch {}
  timer = setTimeout(() => void tick(), 3000);
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  if (listeners.size === 1) void tick();
  return () => {
    listeners.delete(l);
    if (listeners.size === 0 && timer) clearTimeout(timer);
  };
}

/** Fetch now instead of at the next tick (after answering, after "next" marked a failure read). */
export function refreshAttention(): void {
  if (timer) clearTimeout(timer);
  void tick();
}

export function useAttention(): AttentionItem[] | null {
  return useSyncExternalStore(subscribe, () => items);
}

/** Items that lead to one place in the rail. */
export const attentionFor = {
  agent: (xs: AttentionItem[], slug: string) => xs.filter((i) => i.owner.agent?.slug === slug),
  /** A project's own chats, and everything its agents wait on. */
  project: (xs: AttentionItem[], slug: string, agents: string[] = []) =>
    xs.filter((i) => i.owner.project?.slug === slug || (!!i.owner.agent && agents.includes(i.owner.agent.slug))),
  general: (xs: AttentionItem[]) => xs.filter((i) => i.owner.general),
};

/** An item's icon and its short label ("needs approval", "no runner"), the same wherever the list is shown. */
export const attentionIcon = (kind: AttentionItem["kind"]): string =>
  kind === "approval" ? "front_hand" : kind === "question" ? "help" : kind === "runner" ? "event_busy" : kind === "review" ? "rate_review" : "error";
export const attentionLabel = (kind: AttentionItem["kind"]): string =>
  kind === "approval" ? t("needs approval") : kind === "question" ? t("asks you") : kind === "runner" ? t("no runner") : kind === "review" ? t("for review") : t("failed");

/** "Relaunch · 🦊 Lisa", "🦊 Lisa", "Ralv", "website-check run". */
export function ownerText(o: AttentionOwner): string {
  const agent = o.agent ? `${o.agent.emoji ? `${o.agent.emoji} ` : ""}${o.agent.name}` : "";
  const place = o.project ? o.project.title : o.general ? "Ralv" : o.workflow ? t("{workflow} run", { workflow: o.workflow }) : "";
  return [place, agent].filter(Boolean).join(" · ") || t("Workspace");
}

const focusOf = (hash: string): string | null => new URLSearchParams(hash.split("?")[1] ?? "").get("focus");
const pathOf = (href: string): string => href.split("?")[0];

/** Where "next" goes from here: the item after the one on screen, else the oldest. */
export function nextItem(list: AttentionItem[], hash: string): AttentionItem | undefined {
  if (list.length === 0) return undefined;
  const at = list.findIndex((i) => i.href === hash || (focusOf(hash) === null && pathOf(i.href) === hash));
  return list[(at + 1) % list.length];
}

/** Open an item: its place, with the request in view; a failure counts as seen once opened. */
export function openAttention(item: AttentionItem): void {
  if (item.notificationId) {
    void api
      .request("notifications.read", { body: { ids: [item.notificationId] } })
      .then(() => refreshAttention())
      .catch(() => {});
  }
  // Already there: light the card up again instead of navigating nowhere.
  if ((window.location.hash.slice(1) || "/") === item.href) window.dispatchEvent(new Event(REFOCUS_EVENT));
  else navigate(item.href);
}

const REFOCUS_EVENT = "kw-refocus";

/** "Needs you" items grouped by whose they are, the group waiting longest first. */
export function groupByOwner(xs: AttentionItem[]): Array<[string, AttentionItem[]]> {
  const groups = new Map<string, AttentionItem[]>();
  for (const i of xs) {
    const k = ownerText(i.owner);
    groups.set(k, [...(groups.get(k) ?? []), i]);
  }
  return [...groups.entries()];
}

/** A failure's way out: a chat that finds the cause and proposes the fix. */
export function DiagnoseButton({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  return (
    <Button
      variant="secondary"
      size="sm"
      icon="troubleshoot"
      busy={busy}
      title={t("Open a chat that finds the cause and proposes the fix")}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      {busy ? t("Starting…") : t("Diagnose")}
    </Button>
  );
}

/** The queue: everything waiting for you, whose it is first. A pick opens it where it lives. */
function Queue({ list, close }: { list: AttentionItem[]; close: () => void }) {
  // A failure that waits is a notification too: that is where its diagnosis comes from.
  const notes = useApi("notifications.list", {})?.items ?? [];
  const [diagnosing, setDiagnosing] = useState<string | null>(null);
  async function diagnose(id: string): Promise<void> {
    setDiagnosing(id);
    try {
      const r = await api.request("notifications.diagnose", { id });
      if (r.ok) {
        close();
        navigate(r.data.href);
      } else if (r.error) alert(r.error);
    } catch {}
    setDiagnosing(null);
  }
  return (
    <Section title={t("Needs you")} count={list.length} className="min-h-0 overflow-y-auto overscroll-contain px-1.5 pt-1.5 pb-1.5">
      {groupByOwner(list).map(([owner, group]) => (
        <div key={owner}>
          <div className="notif-owner px-2.5 pb-0.5 pt-2 text-xs font-semibold text-fg">{group[0].owner.project ? <ProjectName>{owner}</ProjectName> : owner}</div>
          {group.map((i) => {
            const n = i.notificationId ? notes.find((x) => x.id === i.notificationId) : undefined;
            return (
              <ListRow
                key={i.id}
                className="notif-row need"
                onClick={() => {
                  close();
                  openAttention(i);
                }}
                leading={<Icon name={attentionIcon(i.kind)} className={`ms-sm ${i.kind === "failed" ? "text-bad" : "text-ask"}`} />}
                title={i.title}
                sub={i.chatTitle ? t("{what} · in {chat}", { what: attentionLabel(i.kind), chat: i.chatTitle }) : attentionLabel(i.kind)}
                meta={fmtAgo(i.since)}
                actionsAlways
                actions={n?.diagnose ? <DiagnoseButton busy={diagnosing === n.id} onClick={() => void diagnose(n.id)} /> : undefined}
              />
            );
          })}
        </div>
      ))}
    </Section>
  );
}

/**
 * The top bar's queue and the way through it: the count opens everything
 * that waits for you, wherever it lives; "next" opens the next of them
 * (⌥N from anywhere). Hidden when nothing waits.
 */
export function NextButton() {
  const list = useAttention() ?? [];
  const hash = useHashPath();
  const target = nextItem(list, hash);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.metaKey || e.ctrlKey || e.code !== "KeyN") return;
      const item = nextItem(items ?? [], window.location.hash.slice(1) || "/");
      if (!item) return;
      e.preventDefault();
      openAttention(item);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  if (!target) return null;
  return (
    // next-btn: the tests find the queue by it.
    <span className="next-btn inline-flex h-8 items-center gap-0.5 rounded-control border border-line px-1 text-sm text-fg">
      <Popover
        inBar
        align="end"
        className="queue-pop flex max-h-[min(80dvh,640px)] w-[min(460px,92vw)] flex-col p-0"
        trigger={({ open, toggle }) => (
          <button
            type="button"
            className="next-queue inline-flex h-6 cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent pr-1.5 pl-0.5 font-[inherit] text-fg hover:bg-surface-2 aria-expanded:bg-surface-2"
            aria-haspopup="menu"
            aria-expanded={open}
            aria-label={t("{n} waiting for you: show them", { n: list.length })}
            title={t("Everything that waits for you, in every place")}
            onClick={toggle}
          >
            <span className="next-n inline-grid h-5 min-w-5 place-items-center rounded-full bg-signal px-1.5 text-2xs font-bold tabular-nums text-on-signal">{list.length}</span>
            <span className="text-fg-2 max-[1600px]:hidden">{t("waiting")}</span>
            <Icon name="expand_more" className="ms-sm text-fg-2 max-[1600px]:hidden" />
          </button>
        )}
      >
        {(close) => <Queue list={list} close={close} />}
      </Popover>
      <button
        type="button"
        className="next-go inline-flex h-6 cursor-pointer items-center gap-0.5 rounded-md border-0 bg-transparent pl-2 pr-1.5 font-[inherit] font-medium text-fg hover:bg-surface-2"
        onClick={() => openAttention(target)}
        title={t("Next: {owner} — {title} (⌥N)", { owner: ownerText(target.owner), title: target.title })}
      >
        {t("Next@@the one after this")} <Icon name="arrow_forward" className="ms-sm" />
      </button>
    </span>
  );
}

/**
 * Land on the request: a route with ?focus=<request id> scrolls the chat to
 * that approval or question card and lights it up once the thread has
 * rendered it. Mounted once, in the app.
 */
export function useFocusRequest(): void {
  const hash = useHashPath();
  const focus = focusOf(hash);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    const bump = () => setAgain((n) => n + 1);
    window.addEventListener(REFOCUS_EVENT, bump);
    return () => window.removeEventListener(REFOCUS_EVENT, bump);
  }, []);
  useEffect(() => {
    if (!focus) return;
    let tries = 0;
    const iv = setInterval(() => {
      const el = document.querySelector<HTMLElement>(`[data-request="${CSS.escape(focus)}"]`);
      if (el) {
        clearInterval(iv);
        el.scrollIntoView({ block: "center", behavior: "smooth" });
        el.classList.remove("focus-flash");
        void el.offsetWidth; // restart the animation on a second visit
        el.classList.add("focus-flash");
      } else if (++tries > 40) clearInterval(iv);
    }, 150);
    return () => clearInterval(iv);
  }, [focus, hash, again]);
}
