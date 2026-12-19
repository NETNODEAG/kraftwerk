import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, failure, useApi } from "./api";
import { ChatCard, startChat, useOpen } from "./chat-card";
import { useOwner, useStartSettings, WhoPicker } from "./start-settings";
import { DiffView, NOTE, PANEL_EMPTY, STATUS_LABEL } from "./git";
import { t, tn, tr } from "./i18n";
import { fmtAgo, fmtSize, Icon, Link } from "./shared";
import { FocusComposer, FocusPage, useFocused } from "./focus-page";
import { Button, cn, EmptyState, Field, IconButton, Modal, Notice, Page, PageHeader, Panel, Tabs, Tag, TextArea, TextField, Title, Loading, FileTabs } from "./ui";
import type { CodeHandle } from "./repo-editor";
import type { RepoCommit, RepoDetail, RepoFileText, RepoInfo, ReposView, RepoTree } from "./types";

// Monaco is a chunk of its own, loaded when a file of a clone is first opened.
const editorModule = () => import("./repo-editor");
const CodePane = lazy(editorModule);

/**
 * Repositories (#/repos): the git clones under the project's repos root,
 * read live from git. Add one by url, fetch/fast-forward, remove. The
 * folder is the registry — a clone an agent made by hand shows up here
 * too. Shown only when kraftwerk.yml turns the feature on. #/repos/<slug>
 * is one clone's page: what is happening inside — changed files with
 * their diffs, and the recent commits with the unpushed ones marked.
 */

/** "github.com/org/repo" for the row; the full url stays in the title. */
const shortUrl = (url: string): string =>
  url.replace(/^https?:\/\//, "").replace(/^git@([^:]+):/, "$1/").replace(/\.git$/, "");

type RepoState = "clean" | "changed" | "behind" | "unreadable";
const stateOf = (r: RepoInfo): { label: string; state: RepoState } => {
  if (r.error) return { label: t("unreadable"), state: "unreadable" };
  if (r.dirty) return { label: t("{n} changed", { n: r.dirty }), state: "changed" };
  if (r.ahead) return { label: t("{n} to push", { n: r.ahead }), state: "clean" };
  if (r.behind) return { label: t("{n} behind", { n: r.behind }), state: "behind" };
  return { label: t("clean"), state: "clean" };
};

/** The state word after the name: green when clean, amber with local changes, red when git cannot read it. */
function StateWord({ label, state }: { label: string; state: RepoState }) {
  return (
    <span
      className={cn(
        "inline-flex items-center text-2xs font-semibold tracking-[0.4px] uppercase",
        state === "clean" ? "text-ok" : state === "changed" ? "text-ask" : state === "unreadable" ? "text-bad" : "text-fg-2"
      )}
    >
      {label}
    </span>
  );
}

const BRANCH = "rounded-full border border-line px-[7px] py-px font-mono text-xs text-fg-2";

function BackHead({ title, embedded, children }: { title: string; embedded?: boolean; children?: React.ReactNode }) {
  // In focus mode the bar above is the way back.
  const focused = useFocused();
  return (
    <header className="flex flex-wrap items-center gap-3">
      {!embedded && !focused && (
        <Button size="sm" variant="quiet" icon="arrow_back" href="/repos" title={t("all repositories")}>
          {t("repositories")}
        </Button>
      )}
      {!embedded && <Icon name="folder_data" className="text-[26px] text-fg-2" />}
      {!embedded && <Title>{title}</Title>}
      {children}
    </header>
  );
}

/** Mirrors the server's remove guard: anything it would refuse without force. */
const needsForce = (r: RepoInfo): boolean => !!(r.error || r.dirty || r.ahead === undefined || r.ahead);

export function ReposScreen({ slug }: { slug?: string }) {
  // A repository's page is its focus mode: the clone as an editor — files, changes, commits — with the chat about it beside it.
  if (slug)
    return (
      <FocusPage
        key={slug}
        thing={`repos:${slug}`}
        label={t("Repository {name}", { name: slug })}
        // The clone's own "work in this repository" window is the composer: its chat is told which clone it is about, and where.
        own
        empty={t("Say what to do in this repository: “what changed since yesterday?”, “fix the failing test and commit”. The chat opens here, beside the code.")}
      >
        <RepoPage slug={slug} />
      </FocusPage>
    );
  return <ReposList />;
}

/** A changed file's status as the one letter an editor's tree shows. */
const LETTER: Record<string, [string, string]> = {
  modified: ["M", "text-accent"],
  renamed: ["R", "text-accent"],
  added: ["A", "text-ok"],
  untracked: ["U", "text-ok"],
  deleted: ["D", "text-bad"],
  conflicted: ["!", "text-bad"],
};
function StatusLetter({ status }: { status?: string }) {
  const [letter, tone] = (status && LETTER[status]) || ["", ""];
  return letter ? (
    <span className={cn("flex-none font-mono text-2xs font-semibold", tone)} title={status && (STATUS_LABEL[status] ?? status)}>
      {letter}
    </span>
  ) : null;
}

/** A folder of the tree: its folders first, then its files. */
interface Dir {
  name: string;
  path: string;
  dirs: Dir[];
  files: { name: string; path: string }[];
}
function treeOf(paths: string[]): Dir {
  const root: Dir = { name: "", path: "", dirs: [], files: [] };
  const known = new Map<string, Dir>([["", root]]);
  const dirOf = (p: string): Dir => {
    const have = known.get(p);
    if (have) return have;
    const cut = p.lastIndexOf("/");
    const dir: Dir = { name: p.slice(cut + 1), path: p, dirs: [], files: [] };
    dirOf(cut < 0 ? "" : p.slice(0, cut)).dirs.push(dir);
    known.set(p, dir);
    return dir;
  };
  for (const p of paths) {
    const cut = p.lastIndexOf("/");
    dirOf(cut < 0 ? "" : p.slice(0, cut)).files.push({ name: p.slice(cut + 1), path: p });
  }
  return root;
}
const baseOf = (p: string): string => p.slice(p.lastIndexOf("/") + 1);
/** Every folder on the way down to a path. */
const parentsOf = (p: string): string[] => p.split("/").slice(0, -1).map((_, k, parts) => parts.slice(0, k + 1).join("/"));

const TREE_ROW = "flex w-full cursor-pointer items-center gap-1.5 border-0 bg-transparent py-[3px] pr-2 text-left font-[inherit] text-sm text-fg hover:bg-surface-2";

/** The clone's files as folders that open and close; a changed file carries its status letter. */
function FileTree({ dir, depth, open, onToggle, active, status, onOpen }: { dir: Dir; depth: number; open: Set<string>; onToggle: (p: string) => void; active: string | null; status: Map<string, string>; onOpen: (p: string) => void }) {
  const pad = { paddingLeft: 8 + depth * 12 };
  return (
    <>
      {dir.dirs.map((d) => (
        <div key={d.path} role="none">
          <button type="button" role="treeitem" aria-expanded={open.has(d.path)} className={cn("repo-tree-dir", TREE_ROW)} style={pad} data-path={d.path} onClick={() => onToggle(d.path)}>
            <Icon name={open.has(d.path) ? "expand_more" : "chevron_right"} className="text-[15px] text-fg-2" />
            <span className="min-w-0 truncate">{d.name}</span>
          </button>
          {open.has(d.path) && <FileTree dir={d} depth={depth + 1} open={open} onToggle={onToggle} active={active} status={status} onOpen={onOpen} />}
        </div>
      ))}
      {dir.files.map((f) => (
        <button
          key={f.path}
          type="button"
          role="treeitem"
          aria-selected={active === f.path}
          // repo-tree-file: the tests open a file from the tree by it.
          className={cn("repo-tree-file", TREE_ROW, active === f.path && "bg-accent-soft text-on-accent-soft hover:bg-accent-soft")}
          style={{ paddingLeft: pad.paddingLeft + 20 }}
          data-path={f.path}
          title={f.path}
          onClick={() => onOpen(f.path)}
        >
          <span className={cn("min-w-0 flex-1 truncate", status.get(f.path) === "deleted" && "line-through opacity-70")}>{f.name}</span>
          <StatusLetter status={status.get(f.path)} />
        </button>
      ))}
    </>
  );
}

/**
 * Say what to do in this repository: the chat window of the clone, like a
 * bundle's "ask" and a skill's "use this skill". The chat is told which
 * clone it is about and where it is; it opens beside the repository (in
 * focus mode, in the panel) and is linked to it.
 */
function RepoAsk({ slug, where }: { slug: string; where?: string }) {
  const focused = useFocused();
  const agents = useApi("agents.list", {}, { interval: 30_000 });
  const open = useOpen();
  const [who, setWho] = useState("");
  const on = useStartSettings(useOwner(who || undefined));
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const roster = (agents?.agents ?? []).filter((a) => !a.archived);
  const send = async (files: File[]) => {
    const said = text.trim();
    if (!said) return false;
    setBusy(true);
    setError("");
    const about = `This chat is about the repository "${slug}" (repo:${slug})${where ? `, cloned at ${where}` : ""}.`;
    const r = await startChat({ who: who || undefined, harness: on.harness, config: on.config, text: `${about}\n\n${said}`, files });
    setBusy(false);
    if ("error" in r) return setError(r.error), false;
    setText("");
    open(r.href);
  };
  return (
    <ChatCard
      label={t("work in this repository")}
      className="repo-ask"
      chip={
        <>
          <Icon name="source" className="ms-sm" /> {slug}
        </>
      }
      chipTitle={t("the chat is told which repository it is about")}
      value={text}
      onChange={setText}
      inputLabel={t("what to do in the repository")}
      placeholder={t("Say what to do here: “what changed since yesterday?”, “fix the failing test and commit”")}
      minRows={focused ? 2 : 1}
      onSend={send}
      sendLabel={t("send to a new chat")}
      busy={busy}
      error={error}
      who={who}
      onWho={(s) => roster.some((a) => a.slug === s) && setWho(s)}
      attach
      controls={<WhoPicker value={who} onChange={setWho} agents={roster} />}
      expert={on.line}
      hint={focused ? undefined : t("starts a chat beside the repository")}
    />
  );
}

/** A file open in the editor. */
interface OpenFile {
  file?: RepoFileText;
  error?: string;
  /** The disk moved on under edits made here: a save would undo somebody's change. */
  stale?: boolean;
}

/**
 * One clone as an editor: its files as a tree, the changed ones and the
 * commits beside it, and the files that are open as tabs in Monaco — alone
 * or against the last commit ("diff"). A file is saved with ⌘S; a change is
 * taken back per file, and the changes that are checked are committed with
 * a message. Pushing, branches and merges stay with the agent and the
 * terminal. Polled, so an agent working in the clone is watched live: an
 * open file follows the disk until it is edited here, and then a save that
 * would undo the agent's change is refused and asked about.
 *
 * `embedded` (the workpane, which names the clone already) drops the title;
 * `ask` is the clone's own chat window (not beside a chat that is open).
 */
export function RepoPage({ slug, embedded, ask = true }: { slug: string; embedded?: boolean; ask?: boolean }) {
  const [detail, setDetail] = useState<RepoDetail | null>(null);
  // A 404 (removed), 409 (feature off) or any other answer is shown, not swallowed.
  const [loadError, setLoadError] = useState("");
  const [verb, setVerb] = useState("");
  const [actionError, setActionError] = useState("");
  const [version, setVersion] = useState(0);

  const [side, setSide] = useState<"files" | "changes" | "commits">("files");
  const [sideOpen, setSideOpen] = useState(true);
  const [tree, setTree] = useState<RepoTree | null>(null);
  const [folders, setFolders] = useState<Set<string>>(() => new Set());
  const [tabs, setTabs] = useState<string[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [diffs, setDiffs] = useState<Record<string, boolean>>({});
  const [opened, setOpened] = useState<Record<string, OpenFile>>({});
  const [dirty, setDirty] = useState<Record<string, boolean>>({});
  // A commit's patch, shown in place of the editor until it is closed.
  const [commit, setCommit] = useState<RepoCommit | null>(null);
  const [closing, setClosing] = useState<string | null>(null);
  const [discarding, setDiscarding] = useState<string | null>(null);
  const [newPath, setNewPath] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [skipped, setSkipped] = useState<Set<string>>(() => new Set());
  const handle = useRef<CodeHandle | null>(null);
  const dirtyNow = useRef(dirty);
  dirtyNow.current = dirty;
  const tabsNow = useRef(tabs);
  tabsNow.current = tabs;
  const idOf = (p: string): string => `${slug}/${p}`;

  const reload = useCallback(async () => {
    try {
      const r = await api.request("repos.get", { slug });
      if (!r.ok) throw new Error(failure(r));
      setDetail(r.data);
      setLoadError("");
    } catch (err) {
      setLoadError((err as Error).message || t("could not load the repository"));
    }
  }, [slug]);

  // Polled, so an agent working in the clone is watched live; `version` forces a fresh read after an action.
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      await reload();
      if (alive) timer = setTimeout(tick, 5000);
    };
    void tick();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [reload, version]);

  // The tree follows the working tree: a file made or removed, a commit.
  const treeKey = detail && !detail.error ? `${detail.updatedAt}|${detail.head}|${detail.files.length}` : "";
  useEffect(() => {
    if (!treeKey) return;
    let alive = true;
    void api.request("repos.tree", { slug }).then((r) => alive && r.ok && setTree(r.data));
    return () => {
      alive = false;
    };
  }, [slug, treeKey]);

  /** Read a file from the clone. Edits made here are kept: the file is then only marked as changed on disk. */
  const load = useCallback(
    async (p: string): Promise<RepoFileText | null> => {
      const r = await api.request("repos.file", { slug, query: { path: p } });
      setOpened((o) => {
        const was = o[p];
        if (!r.ok) return { ...o, [p]: was?.file && dirtyNow.current[p] ? { ...was, error: failure(r) } : { error: failure(r) } };
        if (was?.file && dirtyNow.current[p] && was.file.rev !== r.data.rev) return { ...o, [p]: { file: { ...was.file, head: r.data.head }, stale: true } };
        return { ...o, [p]: { file: r.data } };
      });
      return r.ok ? r.data : null;
    },
    [slug],
  );

  // The file in front follows the disk and the last commit.
  const status = new Map((detail?.files ?? []).map((f) => [f.path, f.status]));
  const fileKey = active ? `${active}|${detail?.updatedAt}|${detail?.head}|${status.get(active) ?? ""}` : "";
  useEffect(() => {
    if (active && fileKey) void load(active);
  }, [active, fileKey, load]);

  const open = (p: string, diff?: boolean): void => {
    setTabs((ts) => (ts.includes(p) ? ts : [...ts, p]));
    setActive(p);
    setCommit(null);
    if (diff !== undefined) setDiffs((d) => ({ ...d, [p]: diff }));
    setFolders((f) => new Set([...f, ...parentsOf(p)]));
  };

  // First sight: the change under way against the last commit, else the readme.
  const greeted = useRef(false);
  useEffect(() => {
    if (greeted.current || !detail || !tree) return;
    greeted.current = true;
    const changed = detail.files.find((f) => !f.secret);
    if (changed) (open(changed.path, true), setSide("changes"));
    else {
      const readme = tree.files.find((f) => /^readme(\.\w+)?$/i.test(f));
      if (readme) open(readme);
    }
  });

  // Leaving with edits that are not on disk is asked about; the models of the open files go with the page.
  const unsaved = tabs.filter((p) => dirty[p]);
  useEffect(() => {
    if (!unsaved.length) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [unsaved.length]);
  useEffect(
    () => () => {
      const ids = tabsNow.current.map((p) => `${slug}/${p}`);
      void editorModule().then((m) => ids.forEach(m.forget));
    },
    [slug],
  );

  const act = async (name: string, run: () => Promise<string | void>): Promise<boolean> => {
    setVerb(name);
    setActionError("");
    let failed: string | void;
    try {
      failed = await run();
    } catch (err) {
      failed = (err as Error).message || t("failed");
    }
    if (failed) setActionError(failed);
    setVerb("");
    setVersion((v) => v + 1);
    return !failed;
  };

  const update = () =>
    act("update", async () => {
      const r = await api.request("repos.update", { slug });
      if (!r.ok || !r.data.ok) return r.error || t("failed");
      return r.data.error;
    });

  /** The editor's text goes to disk. `rev` is what it was read as, unless the disk's own state is overwritten on purpose. */
  const save = (p: string, overwrite?: boolean) =>
    act("save", async () => {
      const text = handle.current?.text();
      const was = opened[p]?.file;
      if (text === undefined || !was) return;
      // Overwriting on purpose: the disk's own state is what is replaced.
      const now = overwrite ? await api.request("repos.file", { slug, query: { path: p } }) : null;
      const rev = now ? (now.ok ? now.data.rev : undefined) : was.rev;
      const r = await api.request("repos.save", { slug, body: { path: p, content: text, ...(rev ? { rev } : {}) } });
      if (r.status === 409) return void setOpened((o) => ({ ...o, [p]: { ...o[p], stale: true } }));
      if (!r.ok || !r.data.ok) return failure(r);
      (await editorModule()).markSaved(idOf(p), text);
      setOpened((o) => ({ ...o, [p]: { file: { ...was, content: text, rev: r.data.rev, size: text.length, missing: undefined } } }));
      setDirty((d) => ({ ...d, [p]: false }));
    });

  /** The disk's text replaces what was typed here. */
  const revert = async (p: string): Promise<void> => {
    dirtyNow.current = { ...dirtyNow.current, [p]: false };
    setDirty((d) => ({ ...d, [p]: false }));
    const fresh = await load(p);
    if (fresh?.content !== undefined) (await editorModule()).revert(idOf(p), fresh.content);
    else if (!fresh || fresh.missing) (await editorModule()).forget(idOf(p));
  };

  const shut = (p: string): void => {
    setTabs((ts) => {
      const at = ts.indexOf(p);
      const rest = ts.filter((x) => x !== p);
      setActive((a) => (a === p ? (rest[Math.min(at, rest.length - 1)] ?? null) : a));
      return rest;
    });
    setOpened(({ [p]: _gone, ...o }) => o);
    setDirty(({ [p]: _gone, ...d }) => d);
    setClosing(null);
    void editorModule().then((m) => m.forget(idOf(p)));
  };

  const discard = (p: string) =>
    act("discard", async () => {
      setDiscarding(null);
      const r = await api.request("repos.discard", { slug, body: { path: p } });
      if (!r.ok || !r.data.ok) return failure(r);
      if (!tabsNow.current.includes(p)) return;
      // A new file is in the trash now: its tab has nothing to show.
      if (status.get(p) === "untracked" || status.get(p) === "added") shut(p);
      else await revert(p);
    });

  const changes = detail?.files ?? [];
  const chosen = changes.filter((f) => !f.secret && !skipped.has(f.path)).map((f) => f.path);
  const chosenUnsaved = chosen.filter((p) => dirty[p]);
  const commitNow = () =>
    act("commit", async () => {
      const r = await api.request("repos.commitFiles", { slug, body: { paths: chosen, message } });
      if (!r.ok || !r.data.ok) return failure(r);
      setMessage("");
      setSkipped(new Set());
    });

  const create = (p: string) =>
    act("create", async () => {
      const path = p.trim().replace(/^\/+/, "");
      setNewPath(null);
      if (!path) return;
      const r = await api.request("repos.save", { slug, body: { path, content: "" } });
      if (!r.ok || !r.data.ok) return failure(r);
      setTree((tr0) => (tr0 && !tr0.files.includes(path) ? { ...tr0, files: [...tr0.files, path].sort() } : tr0));
      open(path, false);
    });

  const root = useMemo(() => treeOf(tree?.files ?? []), [tree]);

  if (loadError && !detail) {
    return (
      <div className="repo-page flex flex-col gap-3">
        <BackHead title={slug} embedded={embedded} />
        <Notice tone="bad">{loadError}</Notice>
      </div>
    );
  }
  if (!detail) return <Loading />;
  const st = stateOf(detail);
  const unpushed = detail.commits.filter((c) => c.local).length;
  const cur = active ? opened[active] : undefined;
  const file = cur?.file;
  const showDiff = !!active && (diffs[active] ?? false);
  const changed = !!active && status.has(active);
  const busy = !!verb;

  return (
    // repo-page: shell.css gives it the window's height in focus mode; @container: the lists fold away where it is narrow.
    <div className="repo-page @container flex min-h-0 flex-1 flex-col gap-2.5">
      <BackHead title={detail.slug} embedded={embedded}>
        {detail.branch && <span className={BRANCH}>{detail.branch}</span>}
        {detail.upstream && <span className={NOTE} title={t("upstream")}>→ {detail.upstream}</span>}
        <StateWord {...st} />
        <span className={cn(NOTE, "flex min-w-0 flex-1 flex-wrap gap-x-3 gap-y-0.5")}>
          {detail.url && <span className="truncate" title={detail.url}>{shortUrl(detail.url)}</span>}
          {detail.head && <span>{tr("at <1/>", null, <code>{detail.head}</code>)}{detail.committedAt ? ` · ${fmtAgo(detail.committedAt)}` : ""}</span>}
          {!!detail.ahead && <span>{t("{n} to push", { n: detail.ahead })}</span>}
          {!!detail.behind && <span>{t("{n} behind", { n: detail.behind })}</span>}
        </span>
        <Button size="sm" icon="sync" busy={verb === "update"} disabled={busy} onClick={() => void update()} title={t("git fetch, then fast-forward when clean")}>
          {verb === "update" ? t("updating…") : t("update")}
        </Button>
      </BackHead>
      {(detail.error || actionError || loadError) && <Notice tone="bad">{detail.error || actionError || loadError}</Notice>}
      {ask && (
        <FocusComposer>
          <RepoAsk slug={slug} where={detail.path} />
        </FocusComposer>
      )}

      <div className="repo-work flex min-h-[420px] flex-1 overflow-hidden rounded-card border border-line bg-surface">
        {sideOpen && (
          <div className="flex w-[230px] flex-none flex-col border-r border-line @max-[620px]:w-[200px]">
            <Tabs
              bare
              label={t("what the repository holds")}
              className="flex-none flex-nowrap gap-x-3 overflow-x-auto border-b border-line px-2"
              items={[
                { id: "files", label: t("files") },
                { id: "changes", label: t("changes"), count: changes.length || undefined },
                { id: "commits", label: t("commits") },
              ]}
              value={side}
              onChange={setSide}
            />
            {side === "files" && (
              <div className="repo-tree min-h-0 flex-1 overflow-y-auto py-1" role="tree" aria-label={t("Files")}>
                <div className="flex items-center gap-1 px-2 pb-1">
                  {newPath === null ? (
                    <Button size="sm" variant="quiet" icon="note_add" onClick={() => setNewPath("")} title={t("a new file, by its path in the repository")}>
                      {t("new file")}
                    </Button>
                  ) : (
                    <TextField
                      className="h-7"
                      autoFocus
                      value={newPath}
                      placeholder="src/new-file.ts"
                      aria-label={t("Path of the new file")}
                      onChange={(e) => setNewPath(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void create(newPath);
                        if (e.key === "Escape") setNewPath(null);
                      }}
                      onBlur={() => setNewPath(null)}
                    />
                  )}
                </div>
                {!tree ? (
                  <Loading />
                ) : (
                  <FileTree
                    dir={root}
                    depth={0}
                    open={folders}
                    onToggle={(p) => setFolders((f) => (f.has(p) ? new Set([...f].filter((x) => x !== p)) : new Set([...f, p])))}
                    active={commit ? null : active}
                    status={status}
                    onOpen={(p) => open(p)}
                  />
                )}
                {tree?.truncated && <p className={cn(NOTE, "m-0 px-3 py-2")}>{t("More files than a tree shows: the rest is reached in a terminal.")}</p>}
              </div>
            )}
            {side === "changes" && (
              <div className="flex min-h-0 flex-1 flex-col">
                <div className="min-h-0 flex-1 overflow-y-auto py-1">
                  {changes.length === 0 && <p className={cn(NOTE, "m-0 px-3 py-2")}>{t("Clean — nothing changed since the last commit.")}</p>}
                  {changes.map((f) => (
                    // repo-file: one changed file; the tests open its diff and take it back by it.
                    <div key={f.path} className={cn("repo-file group/file flex items-center gap-1.5 py-[3px] pr-1 pl-2 hover:bg-surface-2", !commit && active === f.path && "bg-accent-soft")} data-file={f.path}>
                      <input
                        type="checkbox"
                        className="size-[14px] flex-none accent-accent"
                        aria-label={t("commit {path}", { path: f.path })}
                        title={f.secret ? t("a secret or a key: not committed from here") : t("in the next commit")}
                        checked={!f.secret && !skipped.has(f.path)}
                        disabled={f.secret}
                        onChange={(e) => setSkipped((s) => (e.target.checked ? new Set([...s].filter((x) => x !== f.path)) : new Set([...s, f.path])))}
                      />
                      <button
                        type="button"
                        className="min-w-0 flex-1 cursor-pointer truncate border-0 bg-transparent p-0 text-left font-mono text-xs text-fg disabled:cursor-default disabled:opacity-60"
                        title={f.secret ? t("{path} · a secret or a key: not shown here", { path: f.path }) : t("{path} · {status}: show against the last commit", { path: f.path, status: STATUS_LABEL[f.status] ?? f.status })}
                        disabled={f.secret}
                        onClick={() => open(f.path, true)}
                      >
                        {baseOf(f.path)}
                        <span className="text-fg-2"> {f.path.slice(0, f.path.length - baseOf(f.path).length)}</span>
                      </button>
                      <StatusLetter status={f.status} />
                      <IconButton icon="undo" size="sm" label={t("discard the change of {path}", { path: f.path })} disabled={busy} className="opacity-0 group-hover/file:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100" onClick={() => setDiscarding(f.path)} />
                    </div>
                  ))}
                </div>
                <div className="flex flex-none flex-col gap-1.5 border-t border-line p-2">
                  <TextArea className="min-h-[58px] text-sm" value={message} placeholder={t("Commit message")} aria-label={t("Commit message")} onChange={(e) => setMessage(e.target.value)} />
                  {chosenUnsaved.length > 0 && <span className={NOTE}>{t("Save {files} first: a commit takes what is on disk.", { files: chosenUnsaved.map(baseOf).join(", ") })}</span>}
                  <Button size="sm" variant="primary" icon="commit" busy={verb === "commit"} disabled={busy || !message.trim() || !chosen.length || chosenUnsaved.length > 0} onClick={() => void commitNow()} title={t("commit the checked files; nothing is pushed")}>
                    {tn(chosen.length, "commit {n} file", "commit {n} files")}
                  </Button>
                  <span className={NOTE}>
                    {detail.insertions || detail.deletions ? (
                      <>
                        <span className="text-ok">+{detail.insertions}</span> <span className="text-bad">−{detail.deletions}</span> ·{" "}
                      </>
                    ) : null}
                    {t("pushing stays with the agent or a terminal")}
                  </span>
                </div>
              </div>
            )}
            {side === "commits" && (
              <div className="min-h-0 flex-1 overflow-y-auto py-1">
                <p className={cn(NOTE, "m-0 px-3 py-1")}>{unpushed ? t("{n} not pushed", { n: unpushed }) : detail.commits.length ? t("all pushed") : t("No commits yet.")}</p>
                {detail.commits.map((c) => (
                  <button
                    key={c.hash}
                    type="button"
                    // repo-commit: one commit; the tests open its patch by it.
                    className={cn("repo-commit flex w-full cursor-pointer flex-col gap-0.5 border-0 bg-transparent px-3 py-1.5 text-left font-[inherit] text-fg hover:bg-surface-2", commit?.hash === c.hash && "bg-accent-soft")}
                    data-commit={c.short}
                    title={c.hash}
                    onClick={() => setCommit(c)}
                  >
                    <span className="flex min-w-0 items-center gap-1.5 text-sm">
                      <span className="min-w-0 truncate">{c.subject}</span>
                      {c.local && <Tag tone="accent">{t("not pushed")}</Tag>}
                    </span>
                    <span className={NOTE}>
                      <code>{c.short}</code> · {c.author} · {fmtAgo(c.committedAt)}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex flex-none items-stretch border-b border-line">
            <IconButton icon={sideOpen ? "left_panel_close" : "left_panel_open"} size="sm" label={sideOpen ? t("hide the files") : t("show the files")} className="m-1" onClick={() => setSideOpen((o) => !o)} />
            <FileTabs
              label={t("Open files")}
              className="flex-1"
              value={commit ? null : active}
              onChange={(p) => (setActive(p), setCommit(null))}
              onClose={(p) => (dirty[p] ? setClosing(p) : shut(p))}
              // repo-tab: an open file; the tests switch and close by it.
              items={tabs.map((p) => ({
                id: p,
                label: baseOf(p),
                title: p,
                mark: dirty[p] && <span className="ml-1 text-accent" title={t("edited, not saved")}>●</span>,
                closeLabel: t("close {name}", { name: baseOf(p) }),
                attrs: { className: "repo-tab", "data-path": p, "data-dirty": dirty[p] || undefined },
              }))}
            />
          </div>

          {commit ? (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex flex-none items-center gap-2 border-b border-line px-3 py-1.5 text-sm">
                <Icon name="commit" className="ms-sm text-fg-2" />
                <code className="text-xs">{commit.short}</code>
                <span className="min-w-0 flex-1 truncate">{commit.subject}</span>
                <Button size="sm" variant="quiet" icon="close" onClick={() => setCommit(null)}>
                  {t("close")}
                </Button>
              </div>
              <div className="min-h-0 flex-1 overflow-auto">
                <DiffView source={{ route: "repos.commit", input: { slug, hash: commit.hash } }} />
              </div>
            </div>
          ) : !active ? (
            <EmptyState icon="code" className="my-auto">
              {t("Pick a file on the left to open it here.")}
            </EmptyState>
          ) : (
            <>
              <div className="flex flex-none flex-wrap items-center gap-2 border-b border-line px-3 py-1">
                <span className="min-w-0 flex-1 truncate font-mono text-xs text-fg-2" title={active}>{active}</span>
                <StatusLetter status={status.get(active)} />
                {/* repo-mode: the file alone, or against the last commit. */}
                <div className="repo-mode flex flex-none overflow-hidden rounded-control border border-line text-xs" role="group" aria-label={t("view")}>
                  {(["edit", "diff"] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      aria-pressed={showDiff === (m === "diff")}
                      className={cn("cursor-pointer border-0 px-2.5 py-1 font-[inherit]", showDiff === (m === "diff") ? "bg-accent-soft text-on-accent-soft" : "bg-transparent text-fg-2 hover:bg-surface-2")}
                      title={m === "diff" ? t("against the last commit (HEAD); the right side can be edited") : t("the file alone")}
                      onClick={() => setDiffs((d) => ({ ...d, [active]: m === "diff" }))}
                    >
                      {m === "diff" ? t("diff") : t("edit")}
                    </button>
                  ))}
                </div>
                {changed && (
                  <Button size="sm" variant="quiet" icon="undo" disabled={busy} onClick={() => setDiscarding(active)} title={t("take the change back: the file as the last commit has it")}>
                    {t("discard")}
                  </Button>
                )}
                <Button size="sm" variant={dirty[active] ? "primary" : "secondary"} icon="save" busy={verb === "save"} disabled={busy || !dirty[active] || file?.content === undefined} onClick={() => void save(active)} title={t("write the file to disk (⌘S)")}>
                  {t("save")}
                </Button>
              </div>
              {cur?.stale && (
                <div className="flex flex-none flex-wrap items-center gap-2 border-b border-line bg-surface-2 px-3 py-1.5 text-sm" role="alert">
                  <Icon name="warning" className="ms-sm text-bad" />
                  <span className="min-w-0 flex-1">{t("This file changed on disk while you edited it.")}</span>
                  <Button size="sm" onClick={() => void revert(active)} title={t("drop what was typed here and show the file as it is on disk")}>
                    {t("take the disk's")}
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => void save(active, true)} title={t("write what was typed here over the file on disk")}>
                    {t("overwrite")}
                  </Button>
                </div>
              )}
              {!cur ? (
                <Loading className="my-auto" />
              ) : !file ? (
                <EmptyState icon="visibility_off" className="my-auto">
                  {cur.error || t("could not read the file")}
                </EmptyState>
              ) : file.missing === "binary" || file.missing === "large" ? (
                <EmptyState icon="draft" className="my-auto">
                  {file.missing === "binary" ? t("A binary file: not shown as text.") : t("A large file ({size}): opened in a terminal or an editor on this machine.", { size: fmtSize(file.size) })}
                </EmptyState>
              ) : (
                <Suspense fallback={<Loading className="my-auto" />}>
                  <CodePane
                    key={idOf(active)}
                    id={idOf(active)}
                    content={file.content ?? ""}
                    head={file.head}
                    // A file that is gone has only its last commit to show.
                    diff={showDiff || file.missing === "deleted"}
                    readOnly={file.missing === "deleted"}
                    handle={handle}
                    onDirty={(on) => setDirty((d) => (!!d[active] === on ? d : { ...d, [active]: on }))}
                    onSave={() => void save(active)}
                  />
                </Suspense>
              )}
            </>
          )}
        </div>
      </div>

      {closing && (
        <Modal label={t("Close without saving")} title={t("Close {name} without saving?", { name: baseOf(closing) })} onClose={() => setClosing(null)}>
          <p className="m-0 text-sm text-fg-2">{t("What was typed here and is not saved is gone with the tab.")}</p>
          <div className="flex justify-end gap-2">
            <Button onClick={() => setClosing(null)}>{t("keep it open")}</Button>
            <Button variant="danger" onClick={() => shut(closing)}>
              {t("close without saving")}
            </Button>
          </div>
        </Modal>
      )}
      {discarding && (
        <Modal label={t("Discard the change")} title={t("Discard the change of {name}?", { name: baseOf(discarding) })} onClose={() => setDiscarding(null)}>
          <p className="m-0 text-sm text-fg-2">
            {status.get(discarding) === "untracked" || status.get(discarding) === "added"
              ? t("The file is new: it is moved to the trash, where it can be put back.")
              : t("The file goes back to what the last commit has. This cannot be undone.")}
          </p>
          <div className="flex justify-end gap-2">
            <Button onClick={() => setDiscarding(null)}>{t("keep the change")}</Button>
            <Button variant="danger" onClick={() => void discard(discarding)}>
              {t("discard the change")}
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function ReposList() {
  const [view, setView] = useState<ReposView | null>(null);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [branch, setBranch] = useState("");
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState("");

  const reload = useCallback(async () => {
    try {
      const r = await api.request("repos.list");
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      setView(r.data);
      setLoadError("");
    } catch (err) {
      setLoadError((err as Error).message || t("could not load repositories"));
    }
  }, []);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      await reload();
      if (alive) timer = setTimeout(tick, 15_000);
    };
    void tick();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [reload]);

  const call = async (slug: string, verb: "update" | "remove", force = false) => {
    setBusy((b) => ({ ...b, [slug]: verb }));
    setErrors((e) => ({ ...e, [slug]: "" }));
    setConfirmRemove(null);
    try {
      const r =
        verb === "update"
          ? await api.request("repos.update", { slug })
          : await api.request("repos.remove", { slug, query: { force } });
      if (!r.ok || !r.data.ok) throw new Error(r.error || t("failed"));
      const warning = r.data.error;
      if (warning) setErrors((e) => ({ ...e, [slug]: warning }));
    } catch (err) {
      setErrors((e) => ({ ...e, [slug]: (err as Error).message }));
    } finally {
      setBusy((b) => {
        const next = { ...b };
        delete next[slug];
        return next;
      });
      void reload();
    }
  };

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim() || adding) return;
    setAdding(true);
    setAddError("");
    try {
      const r = await api.request("repos.add", { body: { url: url.trim(), name: name.trim() || undefined, branch: branch.trim() || undefined } });
      if (!r.ok) throw new Error(r.error || t("clone failed"));
      setUrl("");
      setName("");
      setBranch("");
      await reload();
    } catch (err) {
      setAddError((err as Error).message);
    } finally {
      setAdding(false);
    }
  };

  // Newest change first; the API lists alphabetically.
  const repos = [...(view?.repos ?? [])].sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));

  return (
    <Page>
      <PageHeader
        icon="source"
        title={t("Repositories")}
        actions={
          <>
            {view?.enabled && <span className={NOTE}>{t("{n} cloned", { n: repos.length })}</span>}
            {loadError && <Notice tone="bad">{loadError}</Notice>}
          </>
        }
      />

      {view && !view.enabled && (
        <Panel>
          <div className={PANEL_EMPTY}>
            {view.error && !/are off/.test(view.error) ? (
              <Notice tone="bad">{view.error}</Notice>
            ) : (
              <>
                {tr("Repositories are off. Turn them on in <1>settings</1> or add a <2>repos:</2> block to kraftwerk.yml.", null, <a href="#/settings" />, <code />)}
              </>
            )}
          </div>
        </Panel>
      )}

      {view?.enabled && (
        <Panel title={t("add a repository")} actions={<span className={NOTE}>{tr("clones into <1/>", null, <code title={view.root}>{view.root}</code>)}</span>}>
          <form className="flex flex-col gap-2.5 p-[18px]" onSubmit={(e) => void add(e)}>
            <div className="flex flex-wrap items-end gap-2.5">
              <Field label={t("url")} className="min-w-[240px] flex-[2]">
                <TextField
                  value={url}
                  placeholder="https://github.com/org/repo.git, git@host:org/repo.git or github:org/repo"
                  onChange={(e) => setUrl(e.target.value)}
                  autoFocus
                />
              </Field>
              <Field label={t("name")} className="min-w-[140px] flex-1">
                <TextField value={name} placeholder={t("from the url")} onChange={(e) => setName(e.target.value)} />
              </Field>
              <Field label={t("branch")} className="w-[140px]">
                <TextField value={branch} placeholder={t("default")} onChange={(e) => setBranch(e.target.value)} />
              </Field>
              <Button type="submit" variant="primary" icon="download" busy={adding} disabled={!url.trim()}>
                {adding ? t("cloning…") : t("clone")}
              </Button>
            </div>
            {addError && <Notice tone="bad">{addError}</Notice>}
            <p className={cn(NOTE, "m-0")}>
              {tr("Uses your own git credentials and never prompts: a private remote must already work from a terminal. Agents see every clone here and can add more with <1>kraftwerk repos add</1>.", null, <code />)}
            </p>
          </form>
        </Panel>
      )}

      {view?.enabled && (
        <Panel title={t("cloned repositories · newest change first")}>
          {repos.length === 0 && <p className={PANEL_EMPTY}>{t("Nothing cloned yet.")}</p>}
          {repos.map((r) => {
            const verb = busy[r.slug];
            const st = stateOf(r);
            return (
              <div
                key={r.slug}
                className={cn(
                  "repo-row grid grid-cols-[40px_minmax(0,1fr)_auto] items-start gap-3.5 border-line px-[18px] py-3.5 [&+&]:border-t",
                  st.state === "changed" && "bg-ask-soft/40"
                )}
                data-repo={r.slug}
              >
                <span className={cn("grid size-10 place-items-center rounded-full bg-surface-2 text-fg-2", st.state === "unreadable" && "opacity-45 grayscale")}>
                  <Icon name="folder_data" className="text-[22px]" />
                </span>
                <div className="flex min-w-0 flex-col gap-[3px]">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <Link href={`/repos/${encodeURIComponent(r.slug)}`} className="text-md font-semibold text-fg no-underline hover:underline" title={t("changes and commits")}>
                      {r.slug}
                    </Link>
                    {r.branch && <span className={BRANCH}>{r.branch}</span>}
                    <StateWord {...st} />
                    {r.updatedAt && <span className={NOTE} title={r.updatedAt}>{t("changed {ago}", { ago: fmtAgo(r.updatedAt) })}</span>}
                  </div>
                  {r.url && <div className="font-mono text-xs [overflow-wrap:anywhere] text-fg-2" title={r.url}>{shortUrl(r.url)}</div>}
                  <div className="text-xs [overflow-wrap:anywhere] text-fg-2 opacity-70" title={r.path}>{r.path}</div>
                  <div className={cn(NOTE, "flex flex-wrap gap-x-3.5 gap-y-1 [&_code]:text-xs")}>
                    {r.head && (
                      <span title={r.committedAt}>
                        <code>{r.head}</code> {r.subject}
                        {r.committedAt ? ` · ${fmtAgo(r.committedAt)}` : ""}
                      </span>
                    )}
                    {!!r.behind && !!r.dirty && <span>{t("behind by {n}", { n: r.behind })}</span>}
                    {r.error && <span className="text-bad">{r.error}</span>}
                  </div>
                  {errors[r.slug] && <Notice tone="bad">{errors[r.slug]}</Notice>}
                </div>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <Button size="sm" icon="difference" href={`/repos/${encodeURIComponent(r.slug)}`} title={t("changed files with diffs, recent commits")}>
                    {t("changes")}
                  </Button>
                  <Button size="sm" icon="sync" busy={verb === "update"} disabled={!!verb} onClick={() => void call(r.slug, "update")} title={t("git fetch, then fast-forward when clean")}>
                    {verb === "update" ? t("updating…") : t("update")}
                  </Button>
                  {confirmRemove !== r.slug && (
                    <Button size="sm" icon="delete" disabled={!!verb} onClick={() => setConfirmRemove(r.slug)} title={t("Move the clone to the trash")}>
                      {t("remove")}
                    </Button>
                  )}
                  {confirmRemove === r.slug && (
                    <>
                      <Button size="sm" variant="danger" icon="delete" onClick={() => void call(r.slug, "remove", needsForce(r))}>
                        {r.dirty || r.ahead ? t("delete with local changes") : needsForce(r) ? t("delete anyway") : t("confirm remove")}
                      </Button>
                      <Button size="sm" variant="quiet" onClick={() => setConfirmRemove(null)}>{t("cancel")}</Button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </Panel>
      )}
    </Page>
  );
}
