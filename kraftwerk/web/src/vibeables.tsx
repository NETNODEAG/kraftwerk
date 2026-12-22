import { createContext, useCallback, useEffect, useRef, useState } from "react";
import { api, failure, live, useApi, withBase } from "./api";
import { sendFirst } from "./chat-card";
import { Icon, navigate } from "./shared";
import { Button, cn, Dot, EmptyState, Hint, IconButton, Notice, TextField, type DotTone, Loading } from "./ui";
import type { ChatAgentId, ChatMeta, VibeableStatus } from "./types";
import { kept } from "./storage";
import { t, tr } from "./i18n";

/**
 * Vibeable: an app folder rendered live next to a chat. The picker opens one
 * (or creates a new one with the starter) on the chat; the pane embeds it
 * — the folder served by the inspector, or the app's own dev server once it
 * runs — and reloads on the file-change events the server streams while
 * the agent edits.
 */

/**
 * A chat with an app attached shows it in the context column: the chat owns
 * the pane (it knows the chat, whether a turn runs, and takes the detach)
 * and renders it through a portal into the column's slot; this event tells
 * the column to open the vibeables category on that app.
 */
export const VIBE_ATTACH_EVENT = "kw-vibeable";
export const VIBE_SLOT_ID = "kw-vibe-slot";
export interface VibeAttachment {
  chatId: string;
  slug: string;
}
export function announceVibeable(detail: VibeAttachment | null): void {
  window.dispatchEvent(new CustomEvent(VIBE_ATTACH_EVENT, { detail }));
}

async function setVibeable(chatId: string, slug: string | null): Promise<ChatMeta> {
  const r = await api.request("chats.setVibeable", { id: chatId, body: { slug } });
  if (!r.ok) throw new Error(failure(r));
  return r.data;
}

/* ---------- pane ---------- */

export function VibePane({
  chatId,
  slug,
  agentBusy,
  onClosed,
}: {
  /** The chat the app is attached to; absent on the vibeables screen, where the pane is a plain preview. */
  chatId?: string;
  slug: string;
  /** A turn is running: closing would move the agent mid-work, so the server refuses it. */
  agentBusy?: boolean;
  onClosed?: (meta: ChatMeta) => void;
}) {
  const [status, setStatus] = useState<VibeableStatus | null>(null);
  const [tick, setTick] = useState(0);
  const [flash, setFlash] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [showLog, setShowLog] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);

  const load = useCallback(async () => {
    try {
      const r = await api.request("vibeables.get", { slug });
      if (!r.ok) throw new Error(failure(r));
      setStatus(r.data);
      setError("");
    } catch (err) {
      setError((err as Error).message);
    }
  }, [slug]);

  useEffect(() => {
    void load();
    let flashTimer: ReturnType<typeof setTimeout> | undefined;
    const stop = live.subscribe(`vibeable.${slug}`, {}, (data) => {
      const ev = data as
        | { type: "change"; files: string[] }
        | { type: "dev"; dev: VibeableStatus["dev"] }
        | { type: "error"; message: string };
      if (ev.type === "change") {
        setTick((v) => v + 1);
        setFlash(ev.files.slice(0, 3).join(", ") + (ev.files.length > 3 ? ` +${ev.files.length - 3}` : ""));
        clearTimeout(flashTimer);
        flashTimer = setTimeout(() => setFlash(""), 2_500);
      } else if (ev.type === "dev" && ev.dev) {
        const dev = ev.dev;
        setStatus((s) => (s ? { ...s, dev, mode: dev.running ? "dev" : "static" } : s));
      } else if (ev.type === "error") {
        setError(ev.message);
      }
    });
    return () => {
      stop();
      clearTimeout(flashTimer);
    };
  }, [slug, load]);

  // The log grows while the dev server runs; dev events only mark state changes.
  const devRunning = !!status?.dev?.running;
  useEffect(() => {
    if (!devRunning || !showLog) return;
    const timer = setInterval(() => void load(), 2_000);
    return () => clearInterval(timer);
  }, [devRunning, showLog, load]);

  // Both modes go through the inspector's own origin: static files served
  // directly, a running dev server proxied under the same prefix. That is
  // what a container or reverse proxy exposes; a random host port is not.
  const src = status ? `${withBase(status.url)}?v=${tick}` : "";

  const reload = () => setTick((v) => v + 1);

  const dev = async (verb: "start" | "stop") => {
    setBusy(verb);
    setError("");
    try {
      const r = await api.request(verb === "start" ? "vibeables.devStart" : "vibeables.devStop", { slug });
      if (!r.ok) throw new Error(failure(r));
      setStatus(r.data);
      if (verb === "start") setShowLog(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  };

  const close = async () => {
    if (!chatId || !onClosed) return;
    setBusy("close");
    setError("");
    try {
      onClosed(await setVibeable(chatId, null));
    } catch (err) {
      setError((err as Error).message);
      setBusy("");
    }
  };

  const d = status?.dev;
  const modeChip: { tone: DotTone; text: string } = d?.running
    ? d.ready
      ? { tone: "ok", text: `dev :${d.port}` }
      : { tone: "working", text: t("starting…") }
    : d && d.exitCode !== undefined
      ? { tone: "bad", text: d.exitCode == null ? t("dev exited") : t("dev exited ({code})", { code: d.exitCode }) }
      : { tone: "ok", text: t("static") };

  return (
    <aside className={PANE} data-vibe={slug}>
      <div className={BAR}>
        <Icon name="web" className="text-fg-2" />
        <span className="truncate text-base font-medium" title={status?.path}>{slug}</span>
        <Mode tone={modeChip.tone} title={d?.command ? `dev: ${d.command}` : status?.dir}>{modeChip.text}</Mode>
        {flash && (
          <span className="inline-flex animate-vibe-flash items-center gap-1 text-2xs whitespace-nowrap text-accent" title={flash}>
            <Icon name="bolt" className="ms-sm" /> {t("Reloaded")}
          </span>
        )}
        <span className="flex-1" />
        {status?.config.dev &&
          (d?.running ? (
            <IconButton icon={busy === "stop" ? "progress_activity" : "stop"} label={t("Stop dev server")} title={t("Stop the dev server ({command})", { command: status.config.dev })} onClick={() => void dev("stop")} disabled={!!busy} />
          ) : (
            <IconButton
              icon={busy === "start" ? "progress_activity" : "play_arrow"}
              label={t("Start dev server")}
              title={t("Start the dev server: {command}", { command: status.config.dev })}
              className="text-accent"
              onClick={() => void dev("start")}
              disabled={!!busy}
            />
          ))}
        {d && (
          <IconButton
            icon="terminal"
            label={t("Dev server output")}
            title={t("Dev server output")}
            className={showLog ? "bg-accent-soft text-on-accent-soft" : undefined}
            aria-pressed={showLog}
            onClick={() => setShowLog((v) => !v)}
          />
        )}
        <IconButton icon="refresh" label={t("Reload preview")} title={t("Reload the preview")} onClick={reload} />
        <IconButton icon="open_in_new" label={t("Open in new tab")} title={t("Open in a new tab")} onClick={() => window.open(status ? withBase(status.url) : "", "_blank", "noopener")} disabled={!status} />
        {chatId && onClosed && (
          <IconButton
            icon={busy === "close" ? "progress_activity" : "close"}
            label={t("Close preview")}
            title={agentBusy ? t("The agent is working — close the preview when the turn is done") : t("Close the preview (the agent returns to the project root)")}
            onClick={() => void close()}
            disabled={!!busy || agentBusy}
          />
        )}
      </div>
      {(error || status?.configError) && (
        <div className={ERR}>
          <span className="flex-1">{error || status?.configError}</span>
          {error && <IconButton icon="close" label={t("Dismiss")} size="sm" className="rounded-full text-inherit hover:bg-transparent hover:text-inherit" onClick={() => setError("")} />}
        </div>
      )}
      {status?.config.dev && !d?.running && !error && (
        <Hint className="flex-none border-b border-line px-3.5 py-1.5">
          {tr("This app has a dev command (<1/>). Showing the static folder until you start it.", null, <code>{status.config.dev}</code>)}
        </Hint>
      )}
      {src && (
        <iframe
          ref={frame}
          className="vibeable-frame block min-h-0 w-full flex-1 border-0 bg-white"
          src={src}
          title={t("Vibeable {slug}", { slug })}
          sandbox="allow-scripts allow-forms allow-popups allow-modals allow-downloads"
          allow="clipboard-write"
        />
      )}
      {!src && !error && <EmptyState className="m-auto">{t("Loading…")}</EmptyState>}
      {showLog && d && (
        <pre
          className="m-0 max-h-[180px] flex-none overflow-auto border-t border-line bg-surface-2 px-3.5 py-2 font-mono text-xs leading-[1.5] break-words whitespace-pre-wrap text-fg-2"
          aria-label={t("Dev server log")}
        >
          {d.log.length ? d.log.join("\n") : t("(no output yet)")}
        </pre>
      )}
    </aside>
  );
}

/**
 * `vibeable-pane` and `data-vibe` are what the context column (`.ctx-embed-vibe`)
 * and the tests find; the pane fills whatever column holds it.
 */
const PANE_BASE = "vibeable-pane flex flex-col overflow-hidden rounded-2xl bg-surface-2";
const PANE = `${PANE_BASE} min-h-0 min-w-0 flex-1`;
const BAR = "flex min-h-11 flex-none items-center gap-2 border-b border-line py-1.5 pr-2 pl-3.5";
const ERR = "flex flex-none items-center gap-2.5 bg-bad-soft py-1.5 pr-2 pl-3.5 text-sm text-on-bad-soft";

/** How the app is served right now: "static", "dev :5173", "starting…". `vibeable-mode` is a test hook. */
function Mode({ tone, title, children }: { tone: DotTone; title?: string; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        "vibeable-mode inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-2xs font-medium tracking-[0.02em] whitespace-nowrap",
        tone === "bad" ? "bg-bad-soft text-on-bad-soft" : "bg-surface text-fg-2"
      )}
      title={title}
    >
      <Dot tone={tone} />
      {children}
    </span>
  );
}

/** Shown in place of the pane when the feature was switched off while a chat still had an app open. */
export function VibeOffNote({ chatId, slug, onClosed }: { chatId: string; slug: string; onClosed: (meta: ChatMeta) => void }) {
  const [error, setError] = useState("");
  return (
    <aside className={cn(PANE_BASE, "max-w-[420px] min-w-[320px] flex-none self-start")} data-vibe={slug}>
      <div className={BAR}>
        <Icon name="web" className="text-fg-2" />
        <span className="truncate text-base font-medium">{slug}</span>
        <Mode tone="bad">{t("vibeables are off")}</Mode>
        <span className="flex-1" />
        <IconButton
          icon="close"
          label={t("Close preview")}
          title={t("Detach the app from this chat")}
          onClick={() => setVibeable(chatId, null).then(onClosed).catch((e: Error) => setError(e.message))}
        />
      </div>
      <Hint className="flex-none border-b border-line px-3.5 py-1.5">
        {tr("This chat has <1>{slug}</1> open, but vibeables were switched off in <2>settings</2>. Turn them back on to see the preview, or detach the app.", { slug }, <b />, <a href="#/settings" />)}
      </Hint>
      {error && <div className={ERR}><span className="flex-1">{error}</span></div>}
    </aside>
  );
}

/* ---------- screen ---------- */

const AGENT_KEY = "kw-vibeable-agent";

/**
 * Whether the screen a chat is shown on has the chat's app up itself (the
 * app's focus page, `app-focus.tsx`): the chat then neither announces its
 * app to the context column nor renders a second pane of it.
 */
export const VibeHosted = createContext(false);

/** The harness a chat about an app starts on, remembered per browser. */
export function useAppAgent(): [ChatAgentId, (a: ChatAgentId) => void] {
  const [agent, setAgent] = useState<ChatAgentId>(() => {
    const v = kept.get(AGENT_KEY);
    return v === "codex" || v === "pi" || v === "antigravity" ? v : "claude";
  });
  return [
    agent,
    (a) => {
      setAgent(a);
      kept.set(AGENT_KEY, a);
    },
  ];
}

/** Start a chat on the given harness with the app attached (the agent works in the app's folder); answers its id. */
export async function startAppChat(slug: string, agent: ChatAgentId, text = "", files: File[] = []): Promise<string> {
  const r = await api.request("chats.create", { body: { agent, scope: { kind: "general" } } });
  if (!r.ok) throw new Error(failure(r));
  const chat = r.data;
  if (!chat.id) throw new Error(`HTTP ${r.status}`);
  await setVibeable(chat.id, slug);
  // What was typed beside the app is the chat's first message.
  const failed = await sendFirst(chat.id, text, files);
  if (failed) throw new Error(failed);
  return chat.id;
}

/**
 * #/vibeables/new: the form that makes an app (also the whole screen while
 * there are none). An app itself is its focus page (#/vibeables/<slug>,
 * `AppFocus` in app-focus.tsx) and the list of them is the admin's
 * (#/settings/apps), where a bare #/vibeables leads. Shown only when
 * kraftwerk.yml turns the feature on.
 */
export function VibeablesScreen({ slug }: { slug?: string }) {
  const view = useApi("vibeables.list", {}, { interval: 15_000 });
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const creating = slug === "new";
  const none = !!view?.enabled && view.vibeables.length === 0;

  useEffect(() => {
    if (!creating && view?.enabled && view.vibeables.length > 0) navigate("/settings/apps", { replace: true });
  }, [creating, view]);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = name.trim();
    if (!n || busy) return;
    setBusy(true);
    setError("");
    try {
      const r = await api.request("vibeables.create", { body: { name: n } });
      if (!r.ok) throw new Error(failure(r));
      setName("");
      navigate(`/vibeables/${encodeURIComponent(r.data.slug ?? n)}`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  let main: React.ReactNode;
  if (view && !view.enabled)
    main = (
      <EmptyState>
        {view.error && !/are off/.test(view.error) ? (
          <Notice tone="bad">{view.error}</Notice>
        ) : (
          tr("Apps are off. Turn them on in <1>settings</1> or add a <2>vibeables:</2> block to kraftwerk.yml.", null, <a href="#/settings" />, <code />)
        )}
      </EmptyState>
    );
  else if (!view || !(creating || none)) main = <Loading />;
  else
    main = (
      <form className="mx-auto flex w-full max-w-[560px] flex-col gap-2.5 px-4 py-10" onSubmit={(e) => void create(e)}>
        <div className="flex gap-2.5">
          <TextField className="flex-1 font-mono text-sm" value={name} placeholder={t("e.g. team-dashboard")} aria-label={t("New app name")} onChange={(e) => setName(e.target.value)} autoFocus />
          <Button type="submit" variant="primary" icon="add" busy={busy} disabled={!name.trim()}>
            {busy ? t("Creating…") : t("New app")}
          </Button>
        </div>
        {error && <Notice tone="bad">{error}</Notice>}
        <p className="m-0 text-xs text-fg-2">
          {tr("A small app built live with an agent. One folder each under <1/>; part of the workspace, commit it from the git screen.", null, <code title={view.root}>{view.root}</code>)}
        </p>
      </form>
    );

  return (
    <div className="runs-screen" style={{ gridTemplateColumns: "minmax(0, 1fr)" }}>
      <div className="runs-main">{main}</div>
    </div>
  );
}
