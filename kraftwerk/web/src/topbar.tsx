import { createContext, type ReactNode, useEffect, useRef, useState } from "react";
import type { Notification, NotificationKind, NotificationsView } from "./types";
import { api, useApi, usePageOutdated, type ApiResponse, type ApiResult } from "./api";
import { DiagnoseButton, useAttention } from "./attention";
import { Button, cn, Eyebrow, ListRow, Popover, Section, UNDER_BAR } from "./ui";
import { Icon, fmtAgo, navigate, setAttentionCount } from "./shared";
import { kept } from "./storage";
import { Face } from "./team";
import { t, tn } from "./i18n";

/** The roles kraftwerk cloud gives a member, in words. */
const ROLE: Record<string, string> = { owner: t("owner"), member: t("member") };

/** Where the title row of the screen goes (`TitleRow` in place-title.tsx): into the top bar, between the logo and the tools. Null on a phone and before the bar is there: the row stands where it is written. */
export const BarRow = createContext<HTMLElement | null>(null);

/**
 * The bar at the top of every screen, the only one: the logo on the left, the tools on the right. Between them a
 * workspace has the title row of what is on screen (`row`: the element it renders into, `BarRow`) — where you are,
 * the open chat, what the workpane shows; a phone has no room for it there and keeps it under the bar. The
 * machine's own screens name themselves in the middle (`place`, machine.tsx).
 */
export function Topbar({ logo, place, row, tools }: { logo: ReactNode; place?: ReactNode; row?: (el: HTMLElement | null) => void; tools: ReactNode }) {
  return (
    // topbar: the global nav and the search button still style through it (workspace-tabs.tsx, search.tsx).
    <header
      className={cn("topbar sticky top-0 z-topbar flex h-[var(--topbar-h)] items-center gap-3.5 bg-bg px-5 shadow-[inset_0_-1px_0_var(--line)] max-[1520px]:gap-2.5 phone:gap-1.5 phone:px-3", !row && "not-phone:grid not-phone:grid-cols-[minmax(max-content,1fr)_auto_minmax(max-content,1fr)]")}
    >
      {/* The logo as the workspace's pulse (pulse.tsx) on the left, the place in the middle of the bar:
          the two sides are columns of equal width wherever the tools on the right fit theirs, so the place is centred
          there, and stands as near the middle as the tools allow where they do not. A phone keeps one row from the left. */}
      <span className="flex flex-none items-center">{logo}</span>
      {row ? <div ref={row} className="min-w-0 flex-1 phone:hidden" /> : <span className="flex min-w-0 flex-none items-center gap-2.5 phone:flex-[0_1_auto] phone:gap-1">{place}</span>}
      <span className="hidden flex-[1_1_8px] phone:block" />
      <span className={cn("flex flex-none items-center justify-end phone:contents", row ? "ml-1 gap-1.5" : "gap-3.5 max-[1520px]:gap-2.5")}>{tools}</span>
    </header>
  );
}

/**
 * "vX ready — relaunch": shown when a newer install landed on disk while
 * this server keeps running the old code (npm upgrade, dev release). Click
 * restarts the supervised server (POST /api/restart), waits for the new
 * version to answer, then reloads the page.
 */
/** Restart the supervised server and reload once it answers with `target`. */
export async function relaunchTo(target: string): Promise<void> {
  await api.request("server.restart").catch(() => {});
  // Wait until the respawned server answers with the on-disk version.
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 500));
    try {
      const d = await api.call("meta.get");
      if (d.version === target) break;
    } catch {}
  }
  location.reload();
}

const NOTE_PILL =
  "relative mr-2.5 inline-flex flex-none cursor-pointer items-center gap-1 rounded-full border border-accent bg-accent/10 px-3 py-1 font-[inherit] text-xs text-accent hover:bg-accent/18 disabled:cursor-default disabled:opacity-70 phone:mr-0 phone:px-2";

export function RelaunchNote() {
  // A finished self-update changes diskVersion; the server pushes it at once.
  const meta = useApi("meta.get", {}, { interval: 30_000 });
  const [restarting, setRestarting] = useState(false);
  const outdated = usePageOutdated();

  const target =
    meta?.restartable && meta.diskVersion && meta.diskVersion !== meta.version
      ? meta.diskVersion
      : null;

  async function relaunch(): Promise<void> {
    if (!target) return;
    setRestarting(true);
    await relaunchTo(target);
  }

  // The server was replaced under this page (updated from another tab, the CLI): the page is the old UI. Reloading gets the new one.
  if (outdated !== null && !restarting) {
    return (
      <button
        type="button"
        data-page-outdated
        className={NOTE_PILL}
        title={outdated ? t("kraftwerk was updated to v{version} while this page was open. Click to reload it.", { version: outdated }) : t("kraftwerk was updated while this page was open. Click to reload it.")}
        onClick={() => location.reload()}
      >
        <Icon name="refresh" className="ms-sm" /> <span className="phone:sr-only">{t("Updated — reload")}</span>
      </button>
    );
  }
  if (!target && !restarting) return null;
  return (
    <button
      type="button"
      className={NOTE_PILL}
      disabled={restarting}
      title={t("v{target} is installed on disk, the server still runs v{version}. Click to relaunch with the new version.", { target: target ?? "", version: meta?.version ?? "" })}
      onClick={() => void relaunch()}
    >
      {restarting ? t("Relaunching…") : <><Icon name="restart_alt" className="ms-sm" /> <span className="phone:sr-only">{t("v{target} ready — relaunch", { target: target ?? "" })}</span></>}
    </button>
  );
}

/**
 * Who is signed in, where the workspace signs people in with their cloud
 * account (kraftwerk.yml `users: cloud`): their handle as an initial, the
 * account and a way to sign out. Nothing where the workspace is local.
 */
export function PersonMenu() {
  const me = useApi("me.get", {}, { interval: 60_000 });
  const photo = useApi("workspace.people", {}, { interval: 60_000 })?.people.find((p) => p.you)?.photo;
  const [busy, setBusy] = useState(false);
  if (!me || me.mode !== "cloud" || !me.signedIn) return null;
  const signOut = async () => {
    setBusy(true);
    // oxlint-disable-next-line kw/typed-api -- sign-out is the server's own page, outside /api
    const r = await fetch(`${api.baseUrl}/auth/signout`, { method: "POST" }).catch(() => null);
    const to = r?.ok ? ((await r.json()) as { signin?: string }).signin : undefined;
    location.assign(to ?? `${api.baseUrl}/`);
  };
  return (
    <Popover
      inBar
      align="end"
      trigger={({ toggle }) => (
        <button
          type="button"
          aria-label={t("Signed in as {handle}", { handle: me.handle })}
          title={`${me.handle} · ${me.email ?? ""}`}
          onClick={toggle}
          className="grid size-7 cursor-pointer place-items-center rounded-full border-0 bg-accent/15 text-xs font-semibold text-accent uppercase hover:bg-accent/25"
        >
          {photo ? <Face handle={me.handle} photo={photo} large /> : me.handle.slice(0, 1)}
        </button>
      )}
    >
      {() => (
        <div className="flex min-w-[220px] flex-col gap-1 p-3 text-sm">
          <span className="font-medium">@{me.handle}</span>
          {me.email && <span className="text-xs text-fg-2">{me.email}</span>}
          <span className="text-xs text-fg-2">{t("{role} · signed in with kraftwerk cloud", { role: (me.role && ROLE[me.role]) || (me.role ?? "") })}</span>
          <Button size="sm" variant="quiet" icon="logout" busy={busy} onClick={() => void signOut()} className="mt-2 self-start">
            {t("Sign out")}
          </Button>
        </div>
      )}
    </Popover>
  );
}

const NOTIF_ICON: Record<NotificationKind, string> = {
  approval: "gavel",
  routine_done: "schedule",
  routine_failed: "schedule",
  run_done: "account_tree",
  run_failed: "account_tree",
  task_woken: "view_kanban",
  task_wake_failed: "view_kanban",
  task_assigned: "assignment_ind",
};

const NOTIF_TOAST_DISMISSED = "kw.notif.toast.dismissed";

/**
 * The bell: attention items (a session waiting for approval, a routine or
 * run that ended). Unread count on the badge and in the tab title; a browser
 * notification for each new item while the tab is open but not looking at
 * that very page. The list itself comes from /api/notifications.
 */
export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const data = useApi("notifications.list", {}, { interval: 5000 });
  const [perm, setPerm] = useState<NotificationPermission | "unsupported">(() =>
    typeof Notification === "undefined" ? "unsupported" : Notification.permission
  );
  const [toastDismissed, setToastDismissed] = useState(() => {
    return kept.get(NOTIF_TOAST_DISMISSED) === "1";
  });
  const seen = useRef<Set<string> | null>(null);
  // Actions (read, clear) answer with the fresh view: show it at once and
  // let the next poll take over again.
  const [fresh, setFresh] = useState<NotificationsView | null>(null);
  const [diagnosing, setDiagnosing] = useState<string | null>(null);
  useEffect(() => setFresh(null), [data]);
  const view = fresh ?? data;
  const items = view?.items ?? [];
  // Needs you: what blocks an agent (live requests) and failures nobody opened yet. The tab's title counts it; the list is "next"'s.
  const needs = useAttention() ?? [];
  const needIds = new Set(needs.map((i) => i.notificationId).filter(Boolean));
  // Updates: what the bell keeps — finished runs and routines, failures already seen. Approvals and what else waits are in the queue.
  const updates = items.filter((n) => n.kind !== "approval" && !needIds.has(n.id));
  const unreadUpdates = updates.filter((n) => !n.readAt).length;

  useEffect(() => setAttentionCount(needs.length), [needs.length]);

  // Browser notifications: the first poll seeds "seen" silently (no toast
  // storm for history); afterwards every new unread item that is not the
  // page currently on screen gets one. Clicking it opens the item.
  useEffect(() => {
    if (!data) return;
    if (!seen.current) {
      seen.current = new Set(items.map((n) => n.id));
      return;
    }
    for (const n of items) {
      if (seen.current.has(n.id)) continue;
      seen.current.add(n.id);
      if (n.readAt || perm !== "granted") continue;
      if (!document.hidden && location.hash === `#${n.href}`) continue;
      try {
        const toast = new Notification(n.title, { body: n.body, tag: n.id });
        toast.onclick = () => {
          window.focus();
          openItem(n);
          toast.close();
        };
      } catch {}
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest("[data-bell]")) setOpen(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);

  async function act(req: Promise<ApiResponse<ApiResult<"notifications.read"> | ApiResult<"notifications.clear">>>): Promise<void> {
    try {
      const r = await req;
      if (!r.ok) return;
      const d = r.data;
      setFresh("items" in d ? d : { items: [], unread: 0 });
    } catch {}
  }
  const markRead = (ids: string[]) => act(api.request("notifications.read", { body: { ids } }));
  const clearAll = () => act(api.request("notifications.clear"));

  function openItem(n: Notification): void {
    setOpen(false);
    if (!n.readAt) void markRead([n.id]);
    navigate(n.href);
  }

  /** Failure items: open a chat that investigates and fixes the cause. */
  async function diagnose(n: Notification): Promise<void> {
    setDiagnosing(n.id);
    try {
      const r = await api.request("notifications.diagnose", { id: n.id });
      if (r.ok) {
        setOpen(false);
        navigate(r.data.href);
      } else if (r.error) alert(r.error);
    } catch {}
    setDiagnosing(null);
  }

  async function enableToasts(): Promise<void> {
    if (typeof Notification === "undefined") return;
    setPerm(await Notification.requestPermission());
  }

  function dismissToastHint(): void {
    setToastDismissed(true);
    kept.set(NOTIF_TOAST_DISMISSED, "1");
  }

  const showToastHint = perm === "default" && !toastDismissed;
  return (
    <span className="relative inline-flex" data-bell="">
      <button
        type="button"
        className={cn(
          "relative grid size-8 cursor-pointer place-items-center rounded-full border-0 bg-transparent transition-colors hover:bg-surface-2 hover:text-fg",
          unreadUpdates ? "text-fg" : "text-fg-2"
        )}
        title={unreadUpdates ? tn(unreadUpdates, "{n} update", "{n} updates") : t("Notifications")}
        aria-label={t("Notifications")}
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name="notifications" />
        {/* What waits is counted on "next"; the bell only marks unread updates. */}
        {unreadUpdates > 0 && <span className="absolute top-1.5 right-1.5 size-[7px] rounded-full bg-signal" />}
      </button>
      {open && (
        <div className={cn("notif-pop absolute right-0 top-[calc(100%+8px)] z-popover flex max-h-[min(80dvh,640px)] w-[min(460px,92vw)] flex-col overflow-hidden rounded-card border border-line bg-surface shadow-pop", UNDER_BAR)} role="menu">
          <div className="flex items-center gap-1 border-b border-line px-4 py-2">
            <Eyebrow className="text-fg">{t("Notifications")}</Eyebrow>
            <span className="flex-1" />
            {unreadUpdates > 0 && (
              <Button variant="quiet" size="sm" onClick={() => void markRead(updates.filter((n) => !n.readAt).map((n) => n.id))}>
                {t("Mark updates read")}
              </Button>
            )}
            {items.length > 0 && (
              <Button variant="quiet" size="sm" onClick={() => void clearAll()}>
                {t("Clear")}
              </Button>
            )}
          </div>
          <div className="min-h-0 overflow-y-auto overscroll-contain pb-1.5">
            {showToastHint && (
              <div className="m-2 flex flex-col gap-2 rounded-control bg-surface-2 p-3 text-sm">
                <span>{t("Get a system notification when something needs you, even with this tab in the background.")}</span>
                <span className="flex gap-2">
                  <Button variant="primary" size="sm" onClick={() => void enableToasts()}>{t("Enable")}</Button>
                  <Button variant="quiet" size="sm" onClick={dismissToastHint}>{t("Not now")}</Button>
                </span>
              </div>
            )}
            {perm === "denied" && (
              <p className="m-0 px-4 pt-2 text-xs text-fg-2">{t("Browser notifications are blocked for this site — allow them in the address bar to get system alerts.")}</p>
            )}
            {/* What waits for you is the queue beside the bell ("next", attention.tsx): here are the updates. */}
            <Section title={t("Updates")} className="px-1.5 pt-1.5">
              {updates.length === 0 ? (
                <p className="m-0 px-2.5 py-2 text-sm text-fg-2">{t("No updates")}</p>
              ) : (
                updates.slice(0, 50).map((n) => (
                  <ListRow
                    key={n.id}
                    className={cn("notif-row", !n.readAt && "bg-accent/5")}
                    onClick={() => openItem(n)}
                    leading={<Icon name={NOTIF_ICON[n.kind]} className={cn("ms-sm", n.kind.endsWith("failed") ? "text-bad" : n.kind.endsWith("done") ? "text-ok" : "")} />}
                    title={n.title}
                    sub={n.body}
                    meta={fmtAgo(n.at)}
                    actionsAlways
                    actions={n.diagnose ? <DiagnoseButton busy={diagnosing === n.id} onClick={() => void diagnose(n)} /> : undefined}
                  />
                ))
              )}
            </Section>
          </div>
        </div>
      )}
    </span>
  );
}

