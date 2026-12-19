import { useCallback, useRef, useEffect, useState } from "react";
import { api, failure, type CallInput } from "./api";
import { fmtAgo, Icon } from "./shared";
import { Button, cn, Notice, Page, PageHeader, Panel, TextField, Loading } from "./ui";
import type { GitCommit, GitStatus } from "./types";
import { useWorkspaceCloud } from "./cloud-mode";
import { t, tn, tr } from "./i18n";

/**
 * Workspace git sync (#/git, expert mode). Shows what changed under the
 * workspace roots, lets a human pick files and commit them, and pushes on
 * request. The server's timer fetches and fast-forwards, pushes with
 * `autosync: push`, and with `autosync: sync` (kraftwerk sync's default)
 * also commits by itself and merges the remote in, keeping this machine's
 * side of a conflict beside the remote's.
 */

/** "45s" / "5 min" / "1 h 30 min", so a short interval never reads as "0 min". */
function fmtInterval(seconds: number): string {
  if (seconds < 60) return t("{n}s", { n: seconds });
  const m = Math.round(seconds / 60);
  if (m < 60) return t("{n} min", { n: m });
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? t("{h} h {m} min", { h, m: rest }) : t("{h} h", { h });
}

/** Class for one diff line. Order matters: "+++" is meta before it is an addition. */
const LINE_CLASSES: [RegExp, string][] = [
  [/^(\+\+\+|---|diff |index )/, "text-fg-2 opacity-80"],
  [/^@@/, "text-accent"],
  [/^\+/, "text-ok"],
  [/^-/, "text-bad"],
];
const lineClass = (line: string): string => LINE_CLASSES.find(([re]) => re.test(line))?.[1] ?? "";

/** The workspace repo's diff of one changed file. */
function Diff({ file }: { file: string }) {
  return <DiffView source={{ route: "git.diff", input: { query: { path: file } } }} />;
}

/** The routes that answer a GitDiff. */
export type DiffSource =
  | { route: "git.diff"; input: CallInput<"git.diff"> }
  | { route: "repos.diff"; input: CallInput<"repos.diff"> }
  | { route: "repos.commit"; input: CallInput<"repos.commit"> }
  | { route: "git.commitDiff"; input: CallInput<"git.commitDiff"> };

const loadDiff = (s: DiffSource) =>
  s.route === "git.diff"
    ? api.request(s.route, s.input)
    : s.route === "repos.diff"
      ? api.request(s.route, s.input)
      : s.route === "git.commitDiff"
        ? api.request(s.route, s.input)
        : api.request(s.route, s.input);

/**
 * Unified diff from any route that answers a GitDiff, coloured per line. Small enough not to warrant a library.
 * A changed `refresh` reloads it (the file changed under the same path).
 */
export function DiffView({ source, refresh }: { source: DiffSource; refresh?: unknown }) {
  const [text, setText] = useState<string | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState("");

  const key = JSON.stringify(source);
  useEffect(() => {
    let alive = true;
    setText(null);
    setError("");
    // A diff can also come back with `error` set; error answers (400/404) carry only that.
    loadDiff(source)
      .then((r) => {
        if (!alive) return;
        if (!r.data || typeof r.data !== "object") throw new Error("not json");
        if (!r.ok) {
          setText("");
          setTruncated(false);
          setError(r.error ?? "");
          return;
        }
        setText(r.data.diff ?? "");
        setTruncated(!!r.data.truncated);
        setError(r.data.error ?? "");
      })
      .catch(() => alive && setError(t("could not load the diff")));
    return () => {
      alive = false;
    };
  }, [key, refresh]);

  if (error) return <div className={cn(DIFF, "text-bad")}>{error}</div>;
  if (text === null) return <div className={DIFF}>{t("loading…")}</div>;
  if (!text.trim()) return <div className={DIFF}>{t("no textual diff (binary or empty)")}</div>;

  return (
    <pre className={DIFF}>
      {text.split("\n").map((line, i) => (
        <span key={i} className={lineClass(line)}>
          {line || " "}
          {"\n"}
        </span>
      ))}
      {truncated && <span className="text-fg-2 opacity-80">{t("… diff truncated, see the rest in a terminal")}{"\n"}</span>}
    </pre>
  );
}

/** `git-diff`: what the tests look for inside a file or commit row. */
const DIFF =
  "git-diff mt-1.5 mb-0.5 max-h-[420px] basis-full overflow-auto rounded-xl bg-surface-2 px-3 py-2.5 font-mono text-xs leading-[1.5] whitespace-pre";

const STATUS_TONE: Record<string, string> = {
  modified: "text-accent",
  added: "text-ok",
  untracked: "text-ok",
  deleted: "text-bad",
  conflicted: "text-bad",
};

/** The git statuses (core/git.ts label()), as people read them. */
export const STATUS_LABEL: Record<string, string> = {
  untracked: t("untracked"),
  conflicted: t("conflicted"),
  deleted: t("deleted"),
  renamed: t("renamed"),
  copied: t("copied"),
  added: t("added"),
  modified: t("modified"),
  typechange: t("typechange"),
  changed: t("changed"),
};

/** A changed file's git status as a small outlined label ("modified", "untracked"). */
export function FileStatus({ status, muted }: { status: string; muted?: boolean }) {
  return (
    <span
      className={cn(
        "flex-none rounded-full border border-line px-2 py-0.5 text-2xs font-semibold tracking-[0.4px] uppercase",
        muted ? "text-fg-2" : (STATUS_TONE[status] ?? "text-fg-2")
      )}
    >
      {STATUS_LABEL[status] ?? status}
    </span>
  );
}

/** A short line that explains, beside a control or under a panel. */
export const NOTE = "text-xs text-fg-2";
/** What an empty panel says. */
export const PANEL_EMPTY = "m-0 p-[18px] text-sm text-fg-2";

/** The error a write answered with: its `{error}`, else the HTTP status when it was refused. */
export function GitScreen() {
  const [st, setSt] = useState<GitStatus | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  // The first read on opening the screen bypasses the server's short status
  // cache: what the nav badge cached a moment ago may predate the last change.
  const first = useRef(true);
  const reload = useCallback(async () => {
    try {
      const r = await api.request("git.status", { query: { fresh: first.current } });
      first.current = false;
      if (r.ok) setSt(r.data);
    } catch {}
  }, []);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      await reload();
      if (alive) timer = setTimeout(tick, 6000);
    };
    void tick();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [reload]);

  // Drop selections for files that are no longer dirty (someone else committed).
  useEffect(() => {
    if (!st?.files) return;
    const live = new Set(st.files.filter((f) => f.syncable).map((f) => f.path));
    setSelected((prev) => {
      const next = new Set([...prev].filter((p) => live.has(p)));
      return next.size === prev.size ? prev : next;
    });
  }, [st]);

  /** Diverged or in conflict: a chat that fixes it (git.resolve), opened at once. */
  const resolve = async () => {
    setBusy("resolve");
    setError("");
    try {
      const r = await api.request("git.resolve", { body: {} });
      if (r.ok) location.hash = `#${r.data.href}`;
      else setError(failure(r) ?? t("could not start the chat"));
    } finally {
      setBusy("");
    }
  };

  const act = async (verb: "fetch" | "pull" | "push", body?: unknown) => {
    setBusy(verb);
    setError("");
    setNote("");
    try {
      const r = await api.request(`git.${verb}`, { body: body ?? {} });
      if (r.ok && r.data.ok) setNote(verb === "push" ? t("pushed") : verb === "pull" ? t("pulled") : t("fetched"));
      else setError(failure(r) || FAILED[verb]);
    } catch (err) {
      setError((err as Error).message || FAILED[verb]);
    } finally {
      setBusy("");
    }
    void reload();
  };

  /** A held-back file into .gitignore (git.ignore): it stops being listed and is never synced. */
  const ignore = async (file: string) => {
    setBusy(`ignore:${file}`);
    setError("");
    setNote("");
    try {
      const r = await api.request("git.ignore", { body: { path: file } });
      if (r.ok && r.data.ok) setNote(t("added {entry} to .gitignore", { entry: String(r.data.entry) }));
      else setError(failure(r) || t("could not add it to .gitignore"));
    } finally {
      setBusy("");
    }
    void reload();
  };

  const commit = async () => {
    setBusy("commit");
    setError("");
    setNote("");
    try {
      const r = await api.request("git.commit", { body: { paths: [...selected], message } });
      if (r.ok && r.data.ok) {
        setNote(tn(selected.size, "committed {n} file", "committed {n} files"));
        setSelected(new Set());
        setMessage("");
      } else {
        setError(failure(r) || t("commit failed"));
      }
    } catch (err) {
      setError((err as Error).message || t("commit failed"));
    } finally {
      setBusy("");
    }
    void reload();
  };

  if (!st) return <Loading />;

  if (!st.enabled) {
    return (
      <Page>
        <PageHeader icon="cloud_sync" title={t("Git sync")} />
        <Panel>
          <p className={PANEL_EMPTY}>
            {tr("Git sync is off. Turn it on in <1>settings → git sync</1> — in cloud mode with kraftwerk sync in one click — or add a <2>git:</2> block to kraftwerk.yml.", null, <a href="#/settings" />, <code />)}
          </p>
        </Panel>
      </Page>
    );
  }

  const syncable = (st.files ?? []).filter((f) => f.syncable);
  // An unfinished merge: files both sides changed.
  const unmerged = (st.files ?? []).some((f) => f.status === "conflicted");
  const held = (st.files ?? []).filter((f) => f.tooLarge);
  const toStore = (st.files ?? []).filter((f) => f.toStore);
  const blocked = (st.files ?? []).filter((f) => !f.syncable && !f.tooLarge && !f.toStore);
  const toggle = (p: string, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(p);
      else next.delete(p);
      return next;
    });

  return (
    <Page>
      <PageHeader
        icon="cloud_sync"
        title={t("Git sync")}
        actions={
          <>
            {note && <span className="inline-flex items-center gap-1 text-sm text-ok"><Icon name="check" className="ms-sm" /> {note}</span>}
            {error && <Notice tone="bad">{error}</Notice>}
          </>
        }
      />

      {!st.error && <SyncHealth st={st} busy={busy} onPush={() => void act("push")} onResolve={() => void resolve()} />}

      {!st.error && <Repository st={st} />}

      <Panel
        title={t("branch")}
        actions={
          <>
            {st.lastFetch && (
              <span className={NOTE} title={st.lastFetch}>{t("fetched {ago}", { ago: fmtAgo(st.lastFetch) })}</span>
            )}
            {/* What failed and why is the card on top (SyncHealth). */}
          </>
        }
      >
        {st.error ? (
          <div className="flex items-center gap-2 p-[18px] text-sm text-bad"><Icon name="error" className="ms-sm" /> {st.error}</div>
        ) : (
          <div className="flex flex-wrap items-center gap-4 px-[18px] py-3.5">
            <div className="flex items-center gap-2 text-base">
              <Icon name="account_tree" className="ms-sm" />
              <strong className="font-mono">{st.branch}</strong>
              <span className={NOTE}>{st.upstream ? t("tracking {upstream}", { upstream: st.upstream }) : t("no upstream yet, push sets one")}</span>
            </div>
            <div className="flex items-center gap-2.5 text-sm font-semibold">
              {st.diverged && <span className="text-bad">{t("diverged")}</span>}
              {!!st.behind && <span className="text-accent">{t("{n} behind", { n: st.behind })}</span>}
              {!!st.ahead && <span className="text-ok">{t("{n} ahead", { n: st.ahead })}</span>}
              {!st.ahead && !st.behind && <span className={cn(NOTE, "font-normal")}>{t("up to date")}</span>}
            </div>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              {(st.diverged || unmerged) && (
                <Button
                  size="sm"
                  variant="primary"
                  icon="smart_toy"
                  busy={busy === "resolve"}
                  disabled={!!busy}
                  title={st.diverged ? t("Start a chat that brings your commits and the remote's together, then pushes") : t("Start a chat that finishes the merge")}
                  onClick={() => void resolve()}
                >
                  {t("fix with an agent")}
                </Button>
              )}
              <Button size="sm" icon="refresh" busy={busy === "fetch"} disabled={!!busy} onClick={() => void act("fetch")}>
                {t("fetch")}
              </Button>
              <Button
                size="sm"
                icon="download"
                busy={busy === "pull"}
                disabled={!!busy || !st.behind || st.diverged}
                title={st.diverged ? t("Diverged: your commits and the remote's have to be brought together first.") : t("Fast-forward to the remote")}
                onClick={() => void act("pull")}
              >
                {t("pull")}
              </Button>
              <Button
                size="sm"
                variant="primary"
                icon="upload"
                busy={busy === "push"}
                disabled={!!busy || (!st.ahead && !!st.upstream)}
                title={st.upstream ? t("Push to the upstream") : t("Push and set the upstream")}
                onClick={() => void act("push")}
              >
                {t("push")}
              </Button>
            </div>
          </div>
        )}
      </Panel>

      {!!st.conflicts?.length && (
        <Panel
          title={t("conflicts kept beside")}
          actions={
            <>
              <span className={NOTE}>{t("two people changed these at once — the version that reached the cloud first stays, the other is next to it")}</span>
              <Button size="sm" icon="smart_toy" busy={busy === "resolve"} disabled={!!busy} title={t("Start a chat that compares the two versions, merges them and deletes the copies")} onClick={() => void resolve()}>
                {t("fix with an agent")}
              </Button>
            </>
          }
        >
          {st.conflicts.map((c) => (
            <div key={c.copy + c.at} className={cn("git-conflict px-[18px]", ROW)}>
              <Icon name="call_split" className="ms-sm text-accent" />
              <span className={PATH}>{c.path}</span>
              <span className={NOTE}>{t("{name}'s version:", { name: c.by })}</span>
              <span className={cn(PATH, "text-accent")}>{c.copy}</span>
              <span className={cn(NOTE, "ml-auto")} title={c.at}>{fmtAgo(c.at)}</span>
            </div>
          ))}
          <p className={cn(NOTE, "m-0 border-t border-line px-[18px] py-2.5")}>{t("Compare the two, keep what is right in the original, and delete the copy — the deletion syncs like any change.")}</p>
        </Panel>
      )}

      <Panel
        title={t("changes")}
        actions={<span className={NOTE}>{syncable.length === 0 ? t("workspace clean") : t("{n} of {total} selected", { n: selected.size, total: syncable.length })}</span>}
      >
        {syncable.length === 0 && blocked.length === 0 && held.length === 0 && toStore.length === 0 && <p className={PANEL_EMPTY}>{t("Nothing changed under the workspace paths.")}</p>}

        {syncable.map((f) => (
          <div key={f.path} className={cn("git-row px-[18px]", ROW)}>
            <input
              type="checkbox"
              className="accent-accent"
              aria-label={t("select {path}", { path: f.path })}
              checked={selected.has(f.path)}
              onChange={(e) => toggle(f.path, e.target.checked)}
            />
            <button
              type="button"
              className="group/file flex min-w-0 flex-1 cursor-pointer items-center gap-2 border-0 bg-transparent px-0 py-0.5 text-left font-[inherit] text-fg"
              onClick={() =>
                setOpen((prev) => {
                  const next = new Set(prev);
                  if (next.has(f.path)) next.delete(f.path);
                  else next.add(f.path);
                  return next;
                })
              }
            >
              <Icon name={open.has(f.path) ? "expand_more" : "chevron_right"} className="ms-sm" />
              <FileStatus status={f.status} />
              <span className={cn(PATH, "group-hover/file:underline")}>{f.path}</span>
            </button>
            {open.has(f.path) && <Diff file={f.path} />}
          </div>
        ))}

        {syncable.length > 0 && (
          <div className="flex flex-wrap items-center gap-2.5 border-t border-line bg-surface-2 px-[18px] py-3">
            <TextField
              className="min-w-[220px] flex-1 text-sm"
              placeholder={t("Commit message")}
              aria-label={t("commit message")}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !busy && message.trim() && selected.size > 0) void commit();
              }}
            />
            <Button size="sm" disabled={selected.size === syncable.length} onClick={() => setSelected(new Set(syncable.map((f) => f.path)))}>
              {t("select all")}
            </Button>
            <Button size="sm" variant="primary" icon="check" busy={busy === "commit"} disabled={!!busy || selected.size === 0 || !message.trim()} onClick={() => void commit()}>
              {selected.size ? t("commit {n}", { n: selected.size }) : t("commit")}
            </Button>
          </div>
        )}

        {toStore.length > 0 && (
          <div className="git-to-store border-t border-line px-[18px] py-2.5">
            <div className={cn(NOTE, "mb-1")}>{t("Large files go to the workspace's file store in kraftwerk cloud, not into git: with the next sync round, and to every other machine after it.")}</div>
            {toStore.map((f) => (
              <div key={f.path} className={cn("git-row to-store", ROW)}>
                <Icon name="cloud_upload" className="ms-sm text-accent" />
                <span className={PATH}>{f.path}</span>
                <span className={cn(NOTE, "font-semibold")}>{f.size ? fmtBytes(f.size) : ""}</span>
              </div>
            ))}
          </div>
        )}

        {held.length > 0 && (
          <div className="git-held border-t border-line bg-accent-soft px-[18px] py-2.5">
            <div className={cn(NOTE, "mb-1")}>
              {tr("Too large for kraftwerk sync: never committed by itself, so it cannot block the sync. Add it to <1>.gitignore</1> to keep it on this machine only.", null, <code />)}
            </div>
            {held.map((f) => (
              <div key={f.path} className={cn("git-row held", ROW)}>
                <FileStatus status={f.status} />
                <span className={PATH}>{f.path}</span>
                <span className={cn(NOTE, "font-semibold")}>{f.size ? fmtBytes(f.size) : ""}</span>
                {f.code === "??" && (
                  <Button size="sm" icon="visibility_off" className="ml-auto" busy={busy === `ignore:${f.path}`} disabled={!!busy} onClick={() => void ignore(f.path)}>
                    {t("add to .gitignore")}
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}

        {blocked.length > 0 && (
          <details className="border-t border-line px-[18px] py-2.5">
            <summary className="cursor-pointer text-sm text-fg-2">
              {st.blockedHidden
                ? t("{n}+ changes outside the workspace paths", { n: blocked.length })
                : tn(blocked.length, "{n} change outside the workspace paths", "{n} changes outside the workspace paths")}
            </summary>
            {blocked.map((f) => (
              <div key={f.path} className={cn("git-row blocked opacity-60", ROW)}>
                <FileStatus status={f.status} muted />
                <span className={PATH}>{f.path}</span>
                <span className={NOTE}>{f.reason}</span>
              </div>
            ))}
            {!!st.blockedHidden && (
              <div className={cn("git-row blocked opacity-60", ROW)}>
                <span className={NOTE}>{t("and {n} more, not listed", { n: st.blockedHidden })}</span>
              </div>
            )}
          </details>
        )}
      </Panel>

      {!st.error && <History refresh={`${st.branch}/${st.ahead}/${st.behind}/${st.lastPull}/${st.lastPush}/${st.lastAutoCommit}/${st.files?.length}`} />}

      {!st.error && <Ignored st={st} />}

      <p className={cn(NOTE, "m-0")}>
        {tr(
          "Synced paths: <1/>. Run artifacts and files like <2>.env</2> are never staged.",
          null,
          <>
            {(st.scope ?? []).map((s, i) => (
              <span key={s}>{i > 0 && ", "}<code>{s}</code></span>
            ))}
          </>,
          <code />,
        )}{" "}
        {st.interval && st.autosync === "sync"
          ? `${t("kraftwerk sync every {interval}: commits what changed under these paths, takes the remote's changes in and pushes. Where both sides changed a file, the remote's version wins and yours is kept beside it.", { interval: fmtInterval(st.interval) })}${
              st.lastAutoCommit ? ` ${t("Last automatic commit {ago}.", { ago: fmtAgo(st.lastAutoCommit) })}` : ""
            } `
          : st.interval
          ? `${
              st.autosync === "push"
                ? t("Fetches every {interval}, fast-forwards when the working tree is clean and pushes what is committed.", { interval: fmtInterval(st.interval) })
                : st.autosync === "pull"
                  ? t("Fetches every {interval} and fast-forwards when the working tree is clean.", { interval: fmtInterval(st.interval) })
                  : t("Fetches every {interval}.", { interval: fmtInterval(st.interval) })
            } `
          : `${t("Background fetching is off.")} `}
        {st.interval && st.autosync === "sync" ? t("A commit by hand goes up at once.") : st.interval && st.autosync === "push" ? t("Committing is always manual.") : t("Commit and push are always manual.")}
      </p>
    </Page>
  );
}

/** 1.2 GB / 340 MB / 12 KB. */
const fmtBytes = (n: number): string => (n >= 1073741824 ? `${(n / 1073741824).toFixed(1)} GB` : n >= 1048576 ? `${Math.round(n / 1048576)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** How long unpushed work may wait before the card calls it late: two rounds, at least five minutes. */
const lateAfter = (st: GitStatus): number => Math.max(5 * 60_000, 2 * (st.interval ?? 60) * 1000);

/**
 * The first thing on the git screen: is this workspace in step with the
 * remote, and if not, why and since when. git's own error output stays
 * folded under it; the line on top is what core/git-health.ts read from it.
 */
function SyncHealth({ st, busy, onPush, onResolve }: { st: GitStatus; busy: string; onPush: () => void; onResolve: () => void }) {
  const held = (st.files ?? []).filter((f) => f.tooLarge);
  const ahead = st.ahead ?? 0;
  const late = !!ahead && !!st.unpushedSince && Date.now() - Date.parse(st.unpushedSince) > lateAfter(st);
  const p = st.problem;
  const tone = p ? "bad" : late || held.length ? "warn" : "ok";
  const waiting = !ahead
    ? ""
    : st.unpushedSince
      ? tn(ahead, "{n} commit not pushed, the oldest from {ago}", "{n} commits not pushed, the oldest from {ago}", { ago: fmtAgo(st.unpushedSince) })
      : tn(ahead, "{n} commit not pushed", "{n} commits not pushed");
  return (
    <section
      className={cn(
        "sync-health rounded-2xl border px-[18px] py-3.5",
        tone === "bad" ? "border-bad bg-bad-soft" : tone === "warn" ? "border-accent bg-accent-soft" : "border-line bg-surface"
      )}
      data-tone={tone}
      data-problem={p?.kind}
    >
      <div className="flex flex-wrap items-start gap-3">
        <Icon name={tone === "bad" ? "sync_problem" : tone === "warn" ? "schedule" : "cloud_done"} className={cn("mt-0.5", tone === "bad" ? "text-bad" : tone === "warn" ? "text-accent" : "text-ok")} />
        <div className="flex min-w-[240px] flex-1 flex-col gap-1">
          <strong className="text-md">
            {p ? p.title : late ? t("Waiting to push") : held.length ? t("In sync, with files held back") : st.behind ? t("Changes from the remote waiting") : t("In sync")}
          </strong>
          {p && <span className="text-sm">{p.hint}</span>}
          <span className={NOTE}>
            {[
              p && st.failingSince ? `${t("failing since {ago}", { ago: fmtAgo(st.failingSince) })}${st.failures && st.failures > 1 ? ` · ${t("{n} attempts", { n: st.failures })}` : ""}` : "",
              waiting,
              !ahead && st.lastPush ? t("last push {ago}", { ago: fmtAgo(st.lastPush) }) : "",
              st.lastFetch ? t("fetched {ago}", { ago: fmtAgo(st.lastFetch) }) : "",
              held.length ? tn(held.length, "{n} file too large for kraftwerk sync, see changes", "{n} files too large for kraftwerk sync, see changes") : "",
              st.largeFiles ? tn(st.largeFiles.count, "{n} large file ({size}) in the file store", "{n} large files ({size}) in the file store", { size: fmtBytes(st.largeFiles.bytes) }) : "",
              st.largeFilesPending ? t("{n} on the way there", { n: st.largeFilesPending }) : "",
            ]
              .filter(Boolean)
              .join(" · ") || t("Nothing waiting.")}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {p?.action === "resolve" && (
            <Button size="sm" variant="primary" icon="smart_toy" busy={busy === "resolve"} disabled={!!busy} onClick={onResolve}>
              {t("fix with an agent")}
            </Button>
          )}
          {p?.action === "cloud-settings" && (
            <a className="text-sm font-semibold" href="#/settings/cloud">
              {t("settings → cloud")}
            </a>
          )}
          {(p || late) && !!ahead && !st.diverged && (
            <Button size="sm" icon="upload" busy={busy === "push"} disabled={!!busy} onClick={onPush}>
              {t("try again")}
            </Button>
          )}
        </div>
      </div>
      {p && st.lastError && (
        <details className="mt-2">
          <summary className={cn(NOTE, "cursor-pointer")}>{t("what git said")}</summary>
          <pre className="git-error m-0 mt-1.5 max-h-48 overflow-auto rounded-lg bg-surface-2 px-2.5 py-2 font-mono text-xs whitespace-pre-wrap">{st.lastError.trim()}</pre>
        </details>
      )}
      {!!st.repairs?.length && (
        <ul className="sync-repairs m-0 mt-2 flex list-none flex-col gap-0.5 p-0">
          {st.repairs.map((r) => (
            <li key={r.at + r.what} className={cn(NOTE, "flex items-center gap-1.5")}>
              <Icon name="build" className="ms-sm text-ok" /> {t("fixed by itself {ago}: {what}", { ago: fmtAgo(r.at), what: r.what })}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** What each hosting says about who manages the remote. */
const HOSTING: Record<NonNullable<GitStatus["hosting"]>, { icon: string; label: string; text: string }> = {
  kraftwerk: {
    icon: "cloud_done",
    label: t("managed by kraftwerk"),
    text: t("kraftwerk sync: this workspace's own repository in kraftwerk cloud. Everyone on the workspace pulls and pushes here, with their cloud account — access follows the workspace's members, no git provider to set up."),
  },
  custom: {
    icon: "construction",
    label: t("own git provider · expert mode"),
    text: t("This workspace syncs through a git server of your own (GitHub, GitLab, Bitbucket, a server in-house). Hosting, access and credentials are yours to manage there; kraftwerk only fetches, pulls and pushes."),
  },
  none: {
    icon: "cloud_off",
    label: t("no remote yet"),
    text: t("History stays on this machine. In cloud mode, kraftwerk sync gives the workspace a repository in kraftwerk cloud and keeps it in step with everyone's; or add a remote of your own with `git remote add`."),
  },
};

/** Where the workspace's history goes, and who manages that place. */
function Repository({ st }: { st: GitStatus }) {
  const { cloud } = useWorkspaceCloud();
  const [copied, setCopied] = useState(false);
  const hosting = st.hosting ?? (st.remoteUrl ? "custom" : "none");
  const h = HOSTING[hosting];
  let host = "";
  try {
    host = st.remoteUrl ? new URL(st.remoteUrl).host : "";
  } catch {
    host = st.remoteUrl?.match(/@([^:]+):/)?.[1] ?? "";
  }
  return (
    <Panel
      title={t("repository")}
      actions={
        <span className={cn("git-hosting inline-flex items-center gap-1 text-xs font-semibold", hosting === "kraftwerk" ? "text-ok" : hosting === "custom" ? "text-accent" : "text-fg-2")}>
          <Icon name={h.icon} className="ms-sm" /> {h.label}
        </span>
      }
    >
      <div className="flex flex-col gap-2.5 px-[18px] py-3.5">
        {st.remoteUrl ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className={NOTE}>{st.remote ?? "origin"}</span>
            <code className="git-remote-url min-w-0 flex-1 truncate rounded-lg bg-surface-2 px-2.5 py-1.5 font-mono text-sm" title={st.remoteUrl}>
              {st.remoteUrl}
            </code>
            <Button
              size="sm"
              icon={copied ? "check" : "content_copy"}
              onClick={() => {
                void navigator.clipboard?.writeText(st.remoteUrl!).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                });
              }}
            >
              {copied ? t("copied") : t("copy")}
            </Button>
          </div>
        ) : null}
        <div className={cn(NOTE, "flex flex-wrap items-center gap-x-1.5")}>
          <span>{h.text}</span>
          {st.repoRoot && (
            <span>
              {tr("Local folder <1/>.", null, <code>{st.repoRoot}</code>)}
            </span>
          )}
          {hosting === "kraftwerk" && cloud?.workspaceUrl && (
            <a href={cloud.workspaceUrl} target="_blank" rel="noreferrer">
              {t("the workspace in kraftwerk cloud ↗")}
            </a>
          )}
          {hosting === "custom" && host && <span>{tr("Provider: <1/>.", null, <strong>{host}</strong>)}</span>}
          {hosting === "none" && <a href="#/settings">{t("set up kraftwerk sync in settings → git sync")}</a>}
          {hosting === "custom" && <a href="#/settings/cloud">{t("what kraftwerk sync is")}</a>}
        </div>
      </div>
    </Panel>
  );
}

/**
 * What was committed: the newest commits that touched the workspace paths,
 * whoever made them (here by hand, kraftwerk sync, another machine), the
 * ones not pushed yet marked. A commit opens as its patch.
 */
function History({ refresh }: { refresh: string }) {
  const [commits, setCommits] = useState<GitCommit[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    api
      .request("git.log", {})
      .then((r) => alive && r.ok && setCommits(r.data.commits))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [refresh]);
  if (!commits) return null;
  const unpushed = commits.filter((c) => c.local).length;
  return (
    <Panel title={t("history · newest first")} actions={<span className={NOTE}>{unpushed ? t("{n} not pushed", { n: unpushed }) : commits.length ? t("all pushed") : ""}</span>}>
      {commits.length === 0 && <p className={cn(NOTE, "m-0 px-[18px] py-3.5")}>{t("No commits under the workspace paths yet.")}</p>}
      {commits.map((c) => (
        <div key={c.hash} className="git-commit border-line px-[18px] py-2 [&+&]:border-t" data-commit={c.short}>
          <button
            type="button"
            className="group/item flex w-full cursor-pointer items-center gap-2 border-0 bg-transparent px-0 py-0.5 text-left font-[inherit] text-fg"
            onClick={() => setOpen(open === c.hash ? null : c.hash)}
            title={c.hash}
          >
            <Icon name={open === c.hash ? "expand_more" : "chevron_right"} className="ms-sm" />
            <code className="text-xs">{c.short}</code>
            <span className="min-w-0 truncate text-sm group-hover/item:underline">{c.subject}</span>
            {c.local && <span className="flex-none rounded-md border border-accent px-1.5 text-2xs font-semibold tracking-wide text-accent uppercase">{t("not pushed")}</span>}
            <span className={cn(NOTE, "ml-auto flex-none")}>
              {c.author} · {fmtAgo(c.committedAt)}
            </span>
          </button>
          {open === c.hash && <DiffView source={{ route: "git.commitDiff", input: { hash: c.hash } }} />}
        </div>
      ))}
    </Panel>
  );
}

/** What .gitignore keeps out of git — and so out of sync: each file with its rules, the root's open. */
function Ignored({ st }: { st: GitStatus }) {
  const files = st.ignores ?? [];
  const count = files.reduce((n, f) => n + f.rules.length + (f.more ?? 0), 0);
  return (
    <Panel title={t("ignored")} actions={<span className={NOTE}>{files.length ? (count === 1 ? tn(files.length, "{count} rule in {n} file", "{count} rule in {n} files", { count }) : tn(files.length, "{count} rules in {n} file", "{count} rules in {n} files", { count })) : t("no .gitignore")}</span>}>
      <div className="git-ignored flex flex-col gap-2 px-[18px] py-3.5">
        <div className={NOTE}>{tr("Files matching these rules never reach git: they are not listed above, not committed and not synced. Edit a <1>.gitignore</1> to change that.", null, <code />)}</div>
        {files.map((f, i) => (
          <details key={f.path} open={i === 0} className="git-ignore-file rounded-lg border border-line">
            <summary className="flex cursor-pointer items-center gap-2 px-2.5 py-1.5 text-sm">
              <code className="min-w-0 flex-1 truncate font-mono">{f.path}</code>
              <span className={NOTE}>{f.rules.length + (f.more ?? 0)}</span>
            </summary>
            <pre className="m-0 overflow-x-auto border-t border-line bg-surface-2 px-2.5 py-2 font-mono text-sm leading-relaxed">
              {f.rules.length ? f.rules.join("\n") : t("(no rules)")}
              {f.more ? `\n${t("… {n} more", { n: f.more })}` : ""}
            </pre>
          </details>
        ))}
      </div>
    </Panel>
  );
}

/**
 * Settings → git sync: where the workspace's history goes, and — while there
 * is no remote — kraftwerk sync in one click. The one place git sync is set
 * up; the git screen links here.
 */
export function GitRemoteSummary({ onSetup }: { onSetup: () => void }) {
  const [st, setSt] = useState<GitStatus | null>(null);
  const load = useCallback(async () => {
    try {
      const r = await api.request("git.status", { query: { fresh: true } });
      if (r.ok) setSt(r.data);
    } catch {}
  }, []);
  useEffect(() => void load(), [load]);
  if (!st) return null;
  const hosting = !st.enabled ? "none" : (st.hosting ?? (st.remoteUrl ? "custom" : "none"));
  const h = HOSTING[hosting];
  return (
    <>
      {st.remoteUrl && (
        <div className="git-remote-summary flex flex-wrap items-center gap-2 border-t border-line px-[18px] py-3">
          <span className={cn("inline-flex items-center gap-1 text-xs font-semibold", hosting === "kraftwerk" ? "text-ok" : "text-accent")}>
            <Icon name={h.icon} className="ms-sm" /> {h.label}
          </span>
          <code className="min-w-0 flex-1 truncate rounded-lg bg-surface-2 px-2.5 py-1 font-mono text-xs" title={st.remoteUrl}>
            {st.remoteUrl}
          </code>
        </div>
      )}
      {hosting === "none" && (
        <SyncSetup
          onDone={() => {
            void load();
            onSetup();
          }}
        />
      )}
    </>
  );
}

/**
 * kraftwerk sync in one click (POST /api/git/sync-setup): a repository if
 * there is none, git sync on, the workspace's cloud repo as the remote, a
 * first commit and push. The daemon brings the machine's key along — nothing
 * to paste. Before cloud mode it says so and links the switch.
 */
export function SyncSetup({ onDone }: { onDone: () => void }) {
  const { cloud } = useWorkspaceCloud();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<string[]>([]);
  const ready = cloud?.mode === "cloud" && cloud.steps.claim;
  const run = async () => {
    setBusy(true);
    setError("");
    try {
      const r = await api.request("git.setupSync", { body: {} });
      if (r.ok && r.data.ok) {
        setDone(r.data.done);
        onDone();
      } else {
        if (r.data && typeof r.data === "object" && "done" in r.data && Array.isArray(r.data.done)) setDone(r.data.done);
        setError(failure(r) || t("setting up kraftwerk sync failed"));
        onDone();
      }
    } catch (err) {
      setError((err as Error).message || t("setting up kraftwerk sync failed"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="sync-setup flex flex-col gap-2 border-t border-line bg-surface-2 px-[18px] py-3.5">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-[240px] flex-1">
          <strong className="text-sm">{t("Sync with kraftwerk cloud")}</strong>
          <div className={NOTE}>
            {ready
              ? t("One click: the workspace gets its repository in kraftwerk cloud and kraftwerk sync turns on — every minute what changed here goes up and the others' changes come in. This machine signs in with its own key — no token, no git provider.")
              : t("kraftwerk sync comes with cloud mode: switch the workspace to cloud (below), then set it up here in one click. Or turn git sync on and use a remote of your own (expert mode).")}
          </div>
        </div>
        {ready ? (
          <Button size="sm" variant="primary" icon="cloud_upload" busy={busy} disabled={busy} onClick={() => void run()}>
            {t("set up kraftwerk sync")}
          </Button>
        ) : (
          <a className="text-sm font-semibold" href="#/settings/cloud">
            {t("what cloud mode is →")}
          </a>
        )}
      </div>
      {done.length > 0 && (
        <ul className={cn(NOTE, "m-0 list-none p-0")}>
          {done.map((d) => (
            <li key={d} className="inline-flex items-center gap-1 pr-3 text-ok">
              <Icon name="check" className="ms-sm" /> {d}
            </li>
          ))}
        </ul>
      )}
      {error && <Notice tone="bad">{error}</Notice>}
    </div>
  );
}

/** A fetch, pull or push that failed without saying why. */
const FAILED: Record<"fetch" | "pull" | "push", string> = { fetch: t("fetch failed"), pull: t("pull failed"), push: t("push failed") };

/** One file line in a panel; hairlines between them. */
const ROW = "flex flex-wrap items-center gap-2.5 py-2 [&+&]:border-t [&+&]:border-line";
const PATH = "truncate font-mono text-sm";
