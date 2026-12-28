import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { marked } from "marked";
import { safeHtml, asHtml } from "./safe-html";
import { api, failure, useApi } from "./api";
import { Icon, fmtAgo, fmtSize, navigate } from "./shared";
import { Button, cn, EmptyState, IconButton, Kbd, ListRow, Modal, Notice, SideHead, SideList, TextField, Loading } from "./ui";
import type { ChatMeta, FileEntry, FilesListing, FilesScopeInfo } from "./types";
import { canShare, copyAs, copyFile, shareFile } from "./file-handoff";
import { kept } from "./storage";
import { t, tn, tr } from "./i18n";

/** A chat's own address: a project's or an agent's chat lives there (as dashboard.tsx chatHref). */
const chatAt = (c: ChatMeta): string =>
  c.scope.kind === "project" ? `/projects/${encodeURIComponent(c.scope.slug)}/chat/${c.id}` : c.scope.kind === "agent" ? `/agents/${encodeURIComponent(c.scope.slug)}/chat/${c.id}` : `/agents/chats/${c.id}`;

/**
 * Files (#/files): the material of the work, any format, as plain folders.
 * The workspace's own files plus one root per project (its files/ folder).
 * The browser works like the Finder's column view: every folder on the way
 * down is a column, a folder picked in one opens the next, a file picked
 * shows in the last. The keyboard does what it does there — arrows walk the
 * columns, space is Quick Look, return renames, ⌘⌫ moves to the trash,
 * ⌘C copies the file, letters jump to a name. Drop files anywhere on it to upload into the
 * folder that is open. The same browser is the "Files" view of a place.
 *
 * The chats' own files are one more folder of the workspace's first column, a folder per chat, read-only.
 *
 * Routes: #/files/<scope>/<folder path>[?file=<path>] — scope is
 * "workspace" or "project:<slug>". The folder is the deepest one open, the
 * file the one selected in it; with no file the folder itself is what is
 * selected, in its parent's column.
 */

/** A file's own address. */
export const fileUrl = (scope: string, p: string): string => raw(scope, p);
const raw = (scope: string, p: string, download = false) => api.url("files.raw", { query: { scope, path: p, download } });

export const filesHref = (scope: string, dir = "", file?: string) =>
  `/files/${encodeURIComponent(scope)}${dir ? `/${dir.split("/").map(encodeURIComponent).join("/")}` : ""}${file ? `?file=${encodeURIComponent(file)}` : ""}`;

const LINK_ICON = "inline-grid size-7 shrink-0 place-items-center rounded-control text-fg-2 no-underline hover:bg-surface-2 hover:text-fg";
const CELL = "whitespace-nowrap border-b border-line px-2.5 py-1.5 text-left";

/** One step of the folder path; the last one is where you are. */
function Crumb({ here, onClick, children }: { here: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn("cursor-pointer rounded-md border-0 bg-transparent px-1 py-0.5 font-[inherit] hover:bg-surface-2 hover:text-fg", here ? "font-semibold text-fg" : "text-fg-2")}
    >
      {children}
    </button>
  );
}

/** What became of a share or a copy: said where the file is shown, for the file it was about. */
type Said = { path: string; text: string; bad?: boolean };
/** A file's share and copy, as the preview and Quick Look offer them; one that is not possible here is missing. */
export type Handoff = { share?: () => void; copy?: () => void; said?: Said };

/** Hand the file on: the system's share menu, the clipboard, a download. */
function HandoffActions({ scope, path: p, handoff }: { scope: string; path: string; handoff: Handoff }) {
  return (
    <>
      {handoff.share && <IconButton icon="ios_share" size="sm" label={t("Share")} title={t("Share…")} onClick={handoff.share} />}
      {handoff.copy && <IconButton icon="content_copy" size="sm" label={t("Copy")} title={t("Copy (⌘C)")} onClick={handoff.copy} />}
      <a className={LINK_ICON} href={raw(scope, p, true)} title={t("Download")} aria-label={t("Download")}><Icon name="download" className="ms-sm" /></a>
    </>
  );
}

const ICON_OF: [RegExp, string][] = [
  [/\.(png|jpe?g|gif|webp|svg|avif|heic)$/i, "image"],
  [/\.pdf$/i, "picture_as_pdf"],
  [/\.(mp4|webm|mov)$/i, "movie"],
  [/\.(mp3|m4a|wav)$/i, "music_note"],
  [/\.(csv|tsv|xlsx?)$/i, "table"],
  [/\.zip$/i, "folder_zip"],
  [/\.pptx?$/i, "slideshow"],
  [/\.(md|txt|json|ya?ml|xml|html?|log|docx?)$/i, "description"],
];
/** The icon of a file of which only the name is known. */
export const iconOfName = (name: string): string => ICON_OF.find(([re]) => re.test(name))?.[1] ?? "draft";

function iconOf(e: FileEntry): string {
  if (e.type === "dir") return "folder";
  const m = e.mime ?? "";
  if (m.startsWith("image/")) return "image";
  if (m === "application/pdf") return "picture_as_pdf";
  if (m.startsWith("video/")) return "movie";
  if (m.startsWith("audio/")) return "music_note";
  if (/csv|tab-separated|spreadsheet/.test(m)) return "table";
  if (/zip/.test(m)) return "folder_zip";
  if (/presentation/.test(m)) return "slideshow";
  if (m.startsWith("text/") || /json|yaml|xml|wordprocessing/.test(m)) return "description";
  return "draft";
}

export function FilesScreen({ scope, dir, file }: { scope: string; dir: string; file?: string }) {
  const [scopes, setScopes] = useState<FilesScopeInfo[] | null>(null);
  const [rev, setRev] = useState(0);
  useEffect(() => {
    api.call("files.scopes").then(
      (d) => setScopes(d.scopes),
      () => setScopes([])
    );
  }, [rev]);
  const projects = (scopes ?? []).filter((s) => s.scope.startsWith("project:"));
  return (
    <div className="runs-screen files-screen">
      <aside className="runs-side">
        <SideHead title={t("Files")} />
        <SideList>
          {(scopes ?? []).filter((s) => s.scope === "workspace").map((s) => (
            <ScopeRow key={s.scope} s={s} active={scope === s.scope} icon="home_storage" />
          ))}
          {(scopes ?? []).some((s) => s.scope === CHATS) && <SideHead title={t("Chat files")} divided />}
          {(scopes ?? []).filter((s) => s.scope === CHATS).map((s) => (
            <ScopeRow key={s.scope} s={{ ...s, label: t("Chats") }} active={scope === s.scope} icon="forum" />
          ))}
          {projects.length > 0 && <SideHead title={t("Projects")} divided />}
          {projects.map((s) => (
            <ScopeRow key={s.scope} s={s} active={scope === s.scope} icon="folder" />
          ))}
        </SideList>
      </aside>
      <div className="runs-main min-w-0">
        <FileBrowser
          key={scope}
          scope={scope}
          dir={dir}
          file={file}
          onOpen={(d, f, replace) => navigate(filesHref(scope, d, f), replace ? { replace: true } : undefined)}
          onChanged={() => setRev((n) => n + 1)}
        />
      </div>
    </div>
  );
}

function ScopeRow({ s, active, icon }: { s: FilesScopeInfo; active: boolean; icon: string }) {
  return (
    <ListRow
      href={filesHref(s.scope)}
      active={active}
      size="sm"
      leading={<Icon name={icon} className="ms-sm" />}
      title={s.label}
      sub={<span className="font-mono">{s.root}/</span>}
      meta={s.count}
    />
  );
}

const parentOf = (p: string): string => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const nameOf = (p: string): string => p.split("/").pop() ?? p;
/** The folders the columns show: the root and every folder on the way down to `dir`. */
const chain = (dir: string): string[] => {
  const seg = dir ? dir.split("/") : [];
  return ["", ...seg.map((_, i) => seg.slice(0, i + 1).join("/"))];
};
const EMPTY: Record<string, FilesListing | undefined> = {};
const WORKSPACE = "workspace";
/** The chats' own files, a folder per chat (CHATS_SCOPE in src/core/files.ts). */
const CHATS = "chats";
/** What a row says: a chat's folder its title, anything else its name. */
const labelOf = (e: FileEntry): string => e.title ?? e.name;
/** A row of a column: an entry of the root the column is of — or, in the workspace's first column, a project's files as a folder (`root`). */
type Item = FileEntry & { scope: string; root?: FilesScopeInfo };
/** A kind of file, alone and with its extension ("PNG image"). */
const KINDS: Record<string, [string, string]> = {
  image: [t("image"), t("{ext} image")],
  video: [t("video"), t("{ext} video")],
  audio: [t("audio"), t("{ext} audio")],
  table: [t("table"), t("{ext} table")],
  presentation: [t("presentation"), t("{ext} presentation")],
  document: [t("document"), t("{ext} document")],
};
const kindOf = (e: FileEntry): string => {
  if (e.type === "dir") return t("Folder");
  const ext = e.name.includes(".") ? e.name.split(".").pop()!.toUpperCase() : "";
  const m = e.mime ?? "";
  if (/markdown/.test(m) && !m.startsWith("image/") && !m.startsWith("video/") && !m.startsWith("audio/")) return t("Markdown document");
  const what = m.startsWith("image/") ? "image" : m.startsWith("video/") ? "video" : m.startsWith("audio/") ? "audio" : /csv|tab-separated|spreadsheet/.test(m) ? "table" : /presentation/.test(m) ? "presentation" : "document";
  return ext ? KINDS[what][1].replace("{ext}", ext) : KINDS[what][0];
};

/** The listings of several folders of one root, reloaded every ten seconds (`every`); a folder that could not be read has none. */
export function useListings(scope: string, paths: string[], enabled = true, every = 10_000): { by: Record<string, FilesListing | undefined>; error: string; reload: () => Promise<void> } {
  // Kept with the root they are of: another root's folders have the same paths.
  const [state, setState] = useState<{ scope: string; by: Record<string, FilesListing | undefined> }>({ scope, by: {} });
  const by = state.scope === scope ? state.by : EMPTY;
  const [error, setError] = useState("");
  const key = paths.join("\n");
  // The root shown now: an answer for the one before that comes late must not take this one's place.
  const shown = useRef(scope);
  useEffect(() => void (shown.current = scope), [scope]);
  const reload = useCallback(async () => {
    if (!enabled) return;
    const want = key.split("\n");
    const got = await Promise.all(want.map((p) => api.request("files.list", { query: { scope, path: p } }).catch(() => null)));
    if (shown.current !== scope) return;
    const next: Record<string, FilesListing | undefined> = {};
    let failed = "";
    got.forEach((r, i) => {
      if (r?.ok && r.data && typeof r.data === "object") next[want[i]] = r.data;
      else failed = r?.error ?? t("Could not load the folder");
    });
    setError(failed);
    setState((was) => ({ scope, by: { ...(was.scope === scope ? was.by : {}), ...next } }));
  }, [scope, key, enabled]);
  useEffect(() => {
    void reload();
    const timer = setInterval(() => void reload(), every);
    return () => clearInterval(timer);
  }, [reload, every]);
  return { by, error, reload };
}

/**
 * Sharing and copying the files of `scope`, and what became of it. `clipboardHere`: the browser is on the Mac kraftwerk
 * runs on, where a copy is the file itself.
 */
export function useHandoff(scope: string, clipboardHere: boolean): { of: (e?: FileEntry) => Handoff; copy: (e: FileEntry, s?: string) => Promise<void> } {
  const [said, setSaid] = useState<Said | null>(null);
  useEffect(() => {
    if (!said || said.bad) return;
    const timer = setTimeout(() => setSaid(null), 4000);
    return () => clearTimeout(timer);
  }, [said]);
  // A file read for the share menu when the click had run out by then: the next click has it at once.
  const ready = useRef<{ key: string; file: File } | null>(null);

  async function share(e: FileEntry) {
    const key = `${scope}:${e.path}:${e.modifiedAt}`;
    setSaid(null);
    try {
      if (ready.current?.key !== key) ready.current = { key, file: await shareFile(e, raw(scope, e.path)) };
      // The browser opens the menu only shortly after a click; a large file may have taken longer to read.
      if (navigator.userActivation && !navigator.userActivation.isActive) return setSaid({ path: e.path, text: t("Ready. Click Share again.") });
      const { file } = ready.current;
      ready.current = null;
      await navigator.share({ files: [file] });
    } catch (err) {
      // Closing the menu without choosing is not a failure.
      if ((err as Error).name === "AbortError") return;
      setSaid({ path: e.path, bad: true, text: t("Could not share: {error}", { error: (err as Error).message }) });
    }
  }

  async function copy(e: FileEntry, s: string = scope) {
    const as = copyAs(e, clipboardHere);
    if (!as) return;
    setSaid(null);
    try {
      await copyFile(e, s, raw(s, e.path), as);
      setSaid({ path: e.path, text: as === "file" ? t("File copied. Paste it with ⌘V.") : as === "picture" ? t("Copied as a picture.") : t("Text copied.") });
    } catch (err) {
      setSaid({ path: e.path, bad: true, text: t("Could not copy: {error}", { error: (err as Error).message }) });
    }
  }

  return {
    copy,
    of: (e) =>
      e
        ? {
            share: canShare(e) ? () => void share(e) : undefined,
            copy: copyAs(e, clipboardHere) ? () => void copy(e) : undefined,
            said: said?.path === e.path ? said : undefined,
          }
        : {},
  };
}

/**
 * One root as columns, like the Finder: the folders down to `dir`, each in
 * its column with the one picked in it marked, then the selected file's
 * preview. `onOpen(dir, file)` moves the selection — `replace` when it was
 * the keyboard walking, so the history is not one entry per arrow key.
 * `compact` is the browser inside a place's view: no frame of its own.
 * With `roots` it is the workspace's browser: its first column lists the
 * workspace's files and, under "Project files", every project's files as a
 * folder by the project's name. One picked becomes the root that is open
 * (`onOpen`'s `scope`), its folders the columns after the first.
 */
export function FileBrowser({
  scope,
  dir,
  file,
  onOpen,
  onChanged,
  compact = false,
  roots,
}: {
  scope: string;
  dir: string;
  file?: string;
  onOpen: (dir: string, file?: string, replace?: boolean, scope?: string) => void;
  onChanged?: () => void;
  compact?: boolean;
  /** The projects' roots, offered as folders of the workspace's first column. */
  roots?: FilesScopeInfo[];
}) {
  const cols = chain(dir);
  const { by, error: loadError, reload } = useListings(scope, cols);
  // A project's files open from the workspace's: the workspace's own first column stays before the project's.
  const inProject = !!roots && scope !== WORKSPACE;
  const home = useListings(WORKSPACE, [""], inProject);
  const project = inProject ? roots.find((r) => r.scope === scope) : undefined;
  const [failed, setFailed] = useState("");
  const [busy, setBusy] = useState("");
  const [drag, setDrag] = useState(false);
  const [newFolder, setNewFolder] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ path: string; name: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  // Quick Look: the selection at full size, over the page; the arrows keep walking under it.
  const [look, setLook] = useState(false);
  // The columns' widths, by position as in the Finder: dragged at a column's edge, kept for this browser.
  const [widths, setWidths] = useState<number[]>(storedWidths);
  const setWidth = (n: number, w: number, keep: boolean): void =>
    setWidths((old) => {
      const next = Array.from({ length: Math.max(old.length, n + 1) }, (_, k) => (k === n ? clampWidth(w) : (old[k] ?? 0)));
      if (keep) {
        kept.setJson(WIDTHS_KEY, next);
      }
      return next;
    });
  const input = useRef<HTMLInputElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: "", at: 0 });
  const error = failed || loadError;

  const entriesOf = (p: string): FileEntry[] => by[p]?.entries ?? [];
  const sel = file ?? (dir || undefined);
  const selected = sel ? entriesOf(parentOf(sel)).find((e) => e.path === sel) : undefined;
  // The browser is on the Mac kraftwerk runs on: a copy is the file itself.
  const clipboardHere = !!by[""]?.clipboard;
  const { of: handoffOf, copy } = useHandoff(scope, clipboardHere);
  const handoff = handoffOf(selected);
  // The chats' files are looked at and handed on, never changed here.
  const readOnly = scope === CHATS || !!by[""]?.readOnly;
  // A chat's folder goes by the chat's title.
  const labelAt = (p: string): string => entriesOf(parentOf(p)).find((e) => e.path === p)?.title ?? nameOf(p);
  const chatHere = scope === CHATS && dir ? dir.split("/")[0] : undefined;
  // Its own address: a project's or an agent's chat lives there, not in the workspace's chats.
  const chatMeta = useApi("chats.list", chatHere ? {} : null)?.chats.find((c) => c.id === chatHere);
  const rootLabel = scope === CHATS ? t("Chats") : by[""]?.label ?? (scope === WORKSPACE ? t("Workspace") : (project?.label ?? scope.replace(/^project:/, "")));
  /** What a column lists: the folder's entries, and after the workspace's own the projects' files. */
  const itemsOf = (s: string, p: string): Item[] => {
    const own: Item[] = ((s === scope ? by[p] : home.by[p])?.entries ?? []).map((e) => ({ ...e, scope: s }));
    if (!roots || s !== WORKSPACE || p !== "") return own;
    return [...own, ...roots.map((r): Item => ({ name: r.scope === CHATS ? t("Chats") : r.label, path: "", type: "dir", modifiedAt: "", count: r.count, scope: r.scope, root: r }))];
  };
  // Where the selection is, the moment it moves: the owner may take a beat to hand it back (the Files page keeps
  // it in the address), and the next key must already start from there.
  const at = useRef({ scope, dir, file });
  useEffect(() => {
    at.current = { scope, dir, file };
  }, [scope, dir, file]);
  const open = (d: string, f?: string, replace?: boolean, s: string = at.current.scope) => {
    at.current = { scope: s, dir: d, file: f };
    onOpen(d, f, replace, s);
  };
  const select = (e: FileEntry & { scope?: string; root?: FilesScopeInfo }, replace = false) =>
    e.root ? open("", undefined, replace, e.scope) : e.type === "dir" ? open(e.path, undefined, replace, e.scope) : open(parentOf(e.path), e.path, replace, e.scope);

  const changed = async () => {
    await reload();
    onChanged?.();
  };

  async function uploadAll(files: FileList | File[]) {
    if (readOnly) return;
    const list = [...files];
    if (!list.length) return;
    setFailed("");
    for (const [i, f] of list.entries()) {
      setBusy(list.length > 1 ? t("Uploading {i} of {n}…", { i: i + 1, n: list.length }) : t("Uploading {name}…", { name: f.name }));
      const r = await api
        .request("files.upload", {
          query: { scope, path: dir },
          headers: { "x-file-name": encodeURIComponent(f.name), "content-type": f.type || "application/octet-stream" },
          body: f,
        })
        .catch(() => null);
      if (!r?.ok) setFailed(r?.error ?? t("Could not upload {name}", { name: f.name }));
    }
    setBusy("");
    await changed();
  }

  async function makeFolder(name: string) {
    const n = name.trim();
    setNewFolder(null);
    strip.current?.focus();
    if (!n) return;
    const made = dir ? `${dir}/${n}` : n;
    const error = failure(await api.request("files.mkdir", { body: { scope, path: made } }));
    setFailed(error ?? "");
    await changed();
    // Like the Finder: the new folder is the selection.
    if (!error) open(made, undefined, true);
  }

  async function rename(from: string, name: string) {
    setRenaming(null);
    strip.current?.focus();
    const n = name.trim();
    if (!n || n === nameOf(from)) return;
    const up = parentOf(from);
    const to = up ? `${up}/${n}` : n;
    const error = failure(await api.request("files.move", { body: { scope, from, to } }));
    setFailed(error ?? "");
    if (!error) {
      if (file === from) open(dir, to, true);
      else if (dir === from) open(to, undefined, true);
    }
    await changed();
  }

  async function remove(p: string) {
    setConfirmDelete(null);
    setLook(false);
    const r = await api.request("files.delete", { query: { scope, path: p } }).catch(() => null);
    setFailed(r?.ok ? "" : (r?.error ?? t("Could not delete")));
    if (r?.ok) {
      // The selection moves to its neighbour, as it does in the Finder; the last one gone leaves the folder.
      const list = entriesOf(parentOf(p));
      const i = list.findIndex((e) => e.path === p);
      const next = list[i + 1] ?? list[i - 1];
      if (next) select(next, true);
      else if (file === p) open(dir, undefined, true);
      else open(parentOf(p), undefined, true);
    }
    strip.current?.focus();
    await changed();
  }

  // The keyboard, as in the Finder's column view.
  const onKey = (ev: KeyboardEvent): void => {
    if (renaming || newFolder !== null) return;
    if (ev.target instanceof HTMLElement && ev.target.closest("input, textarea, select, [contenteditable]")) return;
    const { scope: s, dir, file } = at.current;
    const sel = file ?? (dir || undefined);
    // A project's files with nothing picked in them: the selection is the project's row, in the workspace's column.
    const proj = !!roots && s !== WORKSPACE;
    const onRoot = proj && !sel;
    const list = itemsOf(onRoot ? WORKSPACE : s, file ? dir : parentOf(dir));
    const i = onRoot ? list.findIndex((e) => e.root?.scope === s) : sel ? list.findIndex((e) => !e.root && e.scope === s && e.path === sel) : -1;
    const to = (n: number) => {
      const e = list[Math.max(0, Math.min(list.length - 1, n))];
      if (e) select(e, true);
    };
    const mod = ev.metaKey || ev.ctrlKey;
    // Letters add up to a name only while nothing else is pressed in between.
    if (ev.key.length !== 1 || ev.key === " " || mod || ev.altKey) typed.current = { text: "", at: 0 };
    let took = true;
    if (ev.key === "ArrowDown") to(mod ? list.length - 1 : i + 1);
    else if (ev.key === "ArrowUp") to(mod ? 0 : i === -1 ? list.length - 1 : i - 1);
    else if (ev.key === "Home") to(0);
    else if (ev.key === "End") to(list.length - 1);
    else if (ev.key === "ArrowRight") {
      // Into the folder that is selected: its first entry.
      const first = !file && (dir || onRoot) ? itemsOf(s, dir)[0] : undefined;
      if (first) select(first, true);
    } else if (ev.key === "ArrowLeft") {
      // Back to the column before: the folder you are in becomes the selection there — from a project's first column, the project.
      if (file && dir) open(dir, undefined, true);
      else if (!file && dir.includes("/")) open(parentOf(dir), undefined, true);
      else if (proj && sel) open("", undefined, true);
    } else if (ev.key === " ") {
      if (sel) setLook((l) => !l);
    } else if ((ev.key === "Enter" || ev.key === "F2") && !mod) {
      if (sel && !readOnly) {
        setLook(false);
        setRenaming({ path: sel, name: nameOf(sel) });
      }
    } else if ((ev.key === "Backspace" && mod) || ev.key === "Delete") {
      if (sel && !readOnly) void remove(sel);
    } else if (ev.key.toLowerCase() === "c" && mod && !ev.shiftKey && !ev.altKey) {
      // Text marked in the preview is what ⌘C copies then, as anywhere.
      // From `at`, as every key: right after another file was picked it is that one, not the one still on screen.
      const e = list[i];
      if (e && !e.root && copyAs(e, clipboardHere) && !String(window.getSelection() ?? "")) {
        if (!ev.repeat) void copy(e, s);
      } else took = false;
    } else if (ev.key.length === 1 && !mod && !ev.altKey) {
      // Letters jump to the first name that starts with them.
      const now = Date.now();
      typed.current = { text: now - typed.current.at < 800 ? typed.current.text + ev.key.toLowerCase() : ev.key.toLowerCase(), at: now };
      const hit = list.find((e) => labelOf(e).toLowerCase().startsWith(typed.current.text));
      if (hit) select(hit, true);
    } else took = false;
    if (took) ev.preventDefault();
  };
  const keyRef = useRef(onKey);
  keyRef.current = onKey;
  // Under Quick Look the focus may be anywhere: the keys still reach the columns.
  useEffect(() => {
    if (!look) return;
    const on = (ev: KeyboardEvent) => {
      if (ev.target instanceof Node && strip.current?.contains(ev.target)) return;
      keyRef.current(ev);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [look]);
  useEffect(() => {
    if (!sel) setLook(false);
  }, [sel]);

  // The selection is in sight: its row in its column, and the columns scrolled to their end.
  useEffect(() => {
    const el = strip.current;
    if (!el) return;
    el.scrollTo({ left: el.scrollWidth });
    (sel ? el.querySelector(`[data-path="${CSS.escape(sel)}"]`) : inProject ? el.querySelector(`[data-root="${CSS.escape(scope)}"]`) : null)?.scrollIntoView({ block: "nearest" });
  }, [sel, dir, by, scope, inProject]);

  const count = entriesOf(dir).length;
  const rowId = (p: string, s: string = scope) => `files-${s}-${p}`.replace(/[^\w-]/g, "_");
  // The columns: the workspace's own first while a project's files are open from it, then the open root's folders.
  const columns = [...(inProject ? [{ scope: WORKSPACE, path: "" }] : []), ...cols.map((path) => ({ scope, path }))];

  return (
    <div className={cn("files-browser flex h-full min-h-0 flex-1 flex-col", compact ? "gap-1.5 px-1.5" : "gap-2")}>
      <div className="flex min-h-8 items-center gap-1 px-0.5">
        <nav className="flex min-w-0 flex-wrap items-center text-sm" aria-label={t("Folder")}>
          {inProject && (
            <>
              <Crumb here={false} onClick={() => open("", undefined, false, WORKSPACE)}>{home.by[""]?.label ?? t("Workspace")}</Crumb>
              <Icon name="chevron_right" className="ms-sm text-fg-2" />
            </>
          )}
          <Crumb here={!dir} onClick={() => open("")}>{rootLabel}</Crumb>
          {cols.slice(1).map((p) => (
            <span key={p} className="inline-flex items-center text-fg-2">
              <Icon name="chevron_right" className="ms-sm" />
              <Crumb here={p === dir} onClick={() => open(p)}>{labelAt(p)}</Crumb>
            </span>
          ))}
        </nav>
        <span className="flex-1" />
        {sel && selected && (
          // What is selected, and what can be done with it.
          <span className="flex items-center gap-0.5 border-r border-line pr-1.5 mr-1">
            <IconButton icon="visibility" size="sm" label={t("Quick Look")} title={t("Quick Look (space)")} onClick={() => setLook(true)} />
            {selected.type === "file" && (
              <a className={LINK_ICON} href={raw(scope, sel, true)} title={t("Download")} aria-label={t("Download {name}", { name: selected.name })}>
                <Icon name="download" className="ms-sm" />
              </a>
            )}
            {!readOnly && <IconButton icon="edit" size="sm" label={t("Rename {name}", { name: selected.name })} title={t("Rename (return)")} onClick={() => setRenaming({ path: sel, name: selected.name })} />}
            {readOnly ? null : confirmDelete === sel ? (
              <Button variant="danger" size="sm" autoFocus onClick={() => void remove(sel)} onBlur={() => setConfirmDelete(null)}>
                {t("Move to trash")}
              </Button>
            ) : (
              <IconButton icon="delete" size="sm" label={t("Delete {name}", { name: selected.name })} title={t("Move to the trash (⌘⌫)")} onClick={() => setConfirmDelete(sel)} />
            )}
          </span>
        )}
        {chatHere && (
          <Button variant="quiet" size="sm" icon="forum" href={chatMeta ? chatAt(chatMeta) : `/agents/chats/${encodeURIComponent(chatHere)}`}>
            {t("Open the chat")}
          </Button>
        )}
        {!readOnly && <IconButton icon="create_new_folder" label={t("New folder")} title={t("New folder")} size="sm" onClick={() => setNewFolder("")} />}
        {!readOnly && <IconButton icon="upload" label={t("Upload")} title={t("Upload files")} size="sm" onClick={() => input.current?.click()} />}
        <input ref={input} type="file" multiple hidden aria-label={t("Upload files")} onChange={(e) => e.target.files && void uploadAll(e.target.files)} />
      </div>
      {busy && <Notice>{busy}</Notice>}
      {error && <Notice tone="bad">{error}</Notice>}

      <div
        ref={strip}
        // files-columns: the tests send the keys here.
        className={cn(
          "files-columns flex min-h-0 flex-1 overflow-x-auto overflow-y-hidden rounded-card border bg-surface outline-none transition-colors focus-visible:border-accent",
          drag ? "border-dashed border-accent bg-accent/5" : "border-line",
        )}
        tabIndex={0}
        role="group"
        aria-label={t("Files")}
        aria-activedescendant={sel ? rowId(sel) : inProject ? rowId("", scope) : undefined}
        onKeyDown={(e: ReactKeyboardEvent) => onKey(e.nativeEvent)}
        onDragOver={(e) => {
          if (readOnly || ![...e.dataTransfer.types].includes("Files")) return;
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrag(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          void uploadAll(e.dataTransfer.files);
        }}
      >
        {columns.map((c, at) => {
          const p = c.path;
          const own = c.scope === scope;
          const listing = own ? by[p] : home.by[p];
          const items = itemsOf(c.scope, p);
          // What is picked in this column: the next folder down, or in the last one the file.
          const n = own ? cols.indexOf(p) : -1;
          const picked = !own ? undefined : n < cols.length - 1 ? cols[n + 1] : file;
          const adding = own && newFolder !== null && p === dir;
          // The workspace's first column ends with the projects' files, under their own heading.
          const firstRoot = items.findIndex((e) => e.root && e.scope !== CHATS);
          const chatsRoot = items.findIndex((e) => e.root && e.scope === CHATS);
          // The headings in the workspace's first column, by the row they stand over.
          const dividers: Record<number, { id: string; text: string }> = {
            ...(chatsRoot >= 0 ? { [chatsRoot]: { id: "chats", text: t("Chat files") } } : {}),
            ...(firstRoot >= 0 ? { [firstRoot]: { id: "projects", text: t("Project files") } } : {}),
          };
          const label = p ? labelAt(p) : own ? rootLabel : (home.by[""]?.label ?? t("Workspace"));
          const width = widths[at] || COL_W;
          return (
            <Fragment key={`${c.scope}:${p}`}>
            <div
              role="listbox"
              aria-label={label}
              // files-col: one folder; the tests count them.
              className={cn("files-col flex flex-none flex-col gap-px overflow-y-auto py-1.5", !listing && "items-center justify-center")}
              style={{ width }}
            >
              {adding && (
                <div className="flex items-center gap-2 px-2 py-0.5">
                  <Icon name="create_new_folder" className="text-[18px] text-fg-2" />
                  <TextField
                    className="h-7"
                    autoFocus
                    value={newFolder}
                    placeholder={t("Folder name")}
                    aria-label={t("Folder name")}
                    onChange={(e) => setNewFolder(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void makeFolder(newFolder);
                      if (e.key === "Escape") (setNewFolder(null), strip.current?.focus());
                    }}
                    onBlur={() => newFolder !== null && void makeFolder(newFolder)}
                  />
                </div>
              )}
              {listing && listing.entries.length === 0 && !adding &&
                (own && readOnly ? (
                  <p className="m-0 px-3 py-2 text-xs text-fg-2">{t("No files here.")}</p>
                ) : p !== "" ? (
                  <p className="m-0 px-3 py-2 text-xs text-fg-2">{t("Empty folder. Drop files here.")}</p>
                ) : items.length > 0 ? (
                  <p className="m-0 px-3 py-2 text-xs text-fg-2">{t("No workspace files yet. Drop files here.")}</p>
                ) : (
                  <EmptyState icon="upload_file" className="my-auto" action={<span className="font-mono text-2xs opacity-80">{listing.root}/</span>}>
                    {tr("Drop files here, or <1>choose some</1>.", null, <button type="button" className="cursor-pointer border-0 bg-transparent p-0 font-[inherit] text-accent underline" onClick={() => input.current?.click()} />)}
                  </EmptyState>
                ))}
              {listing &&
                items.map((e, k) => {
                  const on = e.root ? inProject && e.scope === scope : own && e.path === picked;
                  // The selection itself is in the accent; the folders that lead to it are only marked.
                  const hot = on && (e.root ? !sel : e.path === sel);
                  if (!e.root && own && renaming?.path === e.path)
                    return (
                      <div key={e.path} className="flex items-center gap-2 px-2 py-0.5">
                        <Icon name={iconOf(e)} className="text-[18px] text-fg-2" />
                        <TextField
                          className="h-7"
                          autoFocus
                          value={renaming.name}
                          aria-label={t("New name")}
                          onFocus={(ev) => ev.target.setSelectionRange(0, e.type === "file" && e.name.lastIndexOf(".") > 0 ? e.name.lastIndexOf(".") : e.name.length)}
                          onChange={(ev) => setRenaming({ path: e.path, name: ev.target.value })}
                          onKeyDown={(ev) => {
                            if (ev.key === "Enter") void rename(e.path, renaming.name);
                            if (ev.key === "Escape") (setRenaming(null), strip.current?.focus());
                          }}
                          onBlur={() => renaming && void rename(e.path, renaming.name)}
                        />
                      </div>
                    );
                  const row = (
                    <div
                      key={`${e.scope}:${e.path}`}
                      id={rowId(e.path, e.scope)}
                      role="option"
                      aria-selected={on}
                      aria-label={labelOf(e)}
                      data-path={e.root ? undefined : e.path}
                      // data-root: a project's files in the workspace's column; the tests find a project by it.
                      data-root={e.root ? e.scope : undefined}
                      data-hot={hot || undefined}
                      title={e.scope === CHATS ? (e.root ? t("What was attached, shown and made in the chats") : labelOf(e)) : e.root ? t("{name} · project files ({path}/)", { name: e.name, path: e.root.root }) : e.name}
                      className={cn(
                        "files-row mx-1.5 flex flex-none cursor-default items-center gap-2 rounded-md px-2 py-1 text-sm select-none",
                        hot ? "bg-accent text-on-accent" : on ? "bg-surface-2 text-fg" : "text-fg hover:bg-surface-2/60",
                      )}
                      onClick={() => select(e)}
                      onDoubleClick={() => e.type === "file" && setLook(true)}
                    >
                      <Icon name={e.root?.scope === CHATS ? "forum" : iconOf(e)} fill={e.type === "dir"} className={cn("text-[18px]", hot ? "text-on-accent" : e.type === "dir" ? "text-accent" : "text-fg-2")} />
                      {/* files-name: a column fitted to its names measures these. */}
                      <span className="files-name min-w-0 flex-1 truncate">{labelOf(e)}</span>
                      {e.local && <span className={cn("flex-none text-2xs", hot ? "text-on-accent/80" : "text-fg-2")} title={t("Over 25 MB: kept out of git, stays on this machine")}>{t("local")}</span>}
                      {e.root && e.root.count > 0 && <span className={cn("flex-none text-2xs tabular-nums", hot ? "text-on-accent/80" : "text-fg-2")}>{e.root.count}</span>}
                      {e.type === "dir" && <Icon name="chevron_right" className={cn("ms-sm flex-none", hot ? "text-on-accent/80" : "text-fg-2")} />}
                    </div>
                  );
                  const divider = dividers[k];
                  return divider ? (
                    <div key={`${divider.id}-files`} className="contents">
                      {/* files-divider: where the workspace's own files end, and the chats' and the projects' begin. */}
                      <div data-divider={divider.id} className="files-divider mx-3 mt-2 mb-1 flex-none border-t border-line pt-2 text-2xs font-semibold text-fg-2" role="presentation">
                        {divider.text}
                      </div>
                      {row}
                    </div>
                  ) : (
                    row
                  );
                })}
              {!listing && !error && <Loading />}
            </div>
            <ColumnEdge label={label} width={width} onResize={(w, keep) => setWidth(at, w, keep)} />
            </Fragment>
          );
        })}
        {file && <FilePreview scope={scope} path={file} entry={selected} handoff={handoff} />}
      </div>

      <div className="@container flex min-h-5 items-center gap-3 px-1.5 text-2xs text-fg-2">
        <span className="whitespace-nowrap tabular-nums">
          {tn(count, "{n} item", "{n} items")}
          {selected && ` · ${t("{name} selected", { name: labelOf(selected) })}`}
        </span>
        <span className="flex-1" />
        {/* What the keyboard does here; shown where the browser is wide enough for it. */}
        <span className="hidden items-center gap-1.5 whitespace-nowrap @min-[640px]:flex" aria-hidden>
          <Kbd>↑</Kbd><Kbd>↓</Kbd><Kbd>←</Kbd><Kbd>→</Kbd> {t("Browse")}
          <Kbd className="ml-2">{t("space")}</Kbd> {t("Quick Look")}
          {handoff.copy && <><Kbd className="ml-2">⌘C</Kbd> {t("Copy")}</>}
          {!readOnly && <><Kbd className="ml-2">↵</Kbd> {t("Rename")}</>}
          {!readOnly && <><Kbd className="ml-2">⌘⌫</Kbd> {t("Trash")}</>}
        </span>
      </div>

      {look && sel && selected && (
        <Modal label={t("Quick Look")} page width={1080} className="files-look flex h-[84dvh] flex-col overflow-hidden" onClose={() => setLook(false)}>
          <div className="flex flex-none items-center gap-2 border-b border-line py-2.5 pr-14 pl-4">
            <Icon name={iconOf(selected)} className="text-[20px] text-fg-2" />
            <span className="min-w-0 truncate text-base font-semibold" title={sel}>{labelOf(selected)}</span>
            <span className="shrink-0 text-xs tabular-nums text-fg-2">
              {selected.type === "dir" ? tn(selected.count ?? 0, "{n} item", "{n} items") : fmtSize(selected.size ?? 0)}
            </span>
            <span className={cn("min-w-0 flex-1 truncate text-right text-xs", handoff.said?.bad ? "text-bad" : "text-fg-2")} role="status" title={handoff.said?.text}>{handoff.said?.text}</span>
            {selected.type === "file" && (
              <>
                <a className={LINK_ICON} href={raw(scope, sel)} target="_blank" rel="noopener" title={t("Open in a new tab")} aria-label={t("Open in a new tab")}><Icon name="open_in_new" className="ms-sm" /></a>
                <HandoffActions scope={scope} path={sel} handoff={handoff} />
              </>
            )}
          </div>
          <div className="flex min-h-0 flex-1 overflow-auto [&>*]:flex-1">
            {selected.type === "dir" ? (
              <EmptyState icon="folder" className="my-auto">
                {labelOf(selected)} · {tn(selected.count ?? 0, "{n} item", "{n} items")} · {t("changed {ago}", { ago: fmtAgo(selected.modifiedAt) })}
              </EmptyState>
            ) : (
              <FileBody scope={scope} path={sel} entry={selected} big />
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}

/** What a file looks like: images, PDFs, media and text inline; anything else as a download. */
function FileBody({ scope, path: p, entry, big = false }: { scope: string; path: string; entry?: FileEntry; big?: boolean }) {
  const mime = entry?.mime ?? "";
  const name = nameOf(p);
  // With when it changed: a file the agent writes again is shown anew.
  const src = `${raw(scope, p)}${entry ? `&v=${encodeURIComponent(entry.modifiedAt)}` : ""}`;
  const isText = /^text\/|json|yaml|xml/.test(mime) && !/html/.test(mime);
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    setText(null);
    if (!isText || (entry?.size ?? 0) > 2_000_000) return;
    let alive = true;
    // oxlint-disable-next-line kw/typed-api -- a file's bytes, not an answer of the API
    fetch(src, { cache: "no-store" })
      .then((r) => r.text())
      .then((body) => alive && setText(body))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [src, isText, entry?.size]);

  if (!entry) return <Loading />;
  if (mime.startsWith("image/")) return <img className="m-auto max-h-full max-w-full flex-none object-contain p-4" src={src} alt={name} />;
  if (mime === "application/pdf") return <iframe className={cn("w-full border-0 bg-white", big ? "min-h-full" : "min-h-[60vh]")} src={src} title={name} />;
  if (mime.startsWith("video/")) return <video className="m-auto max-h-full w-full p-4" src={src} controls />;
  if (mime.startsWith("audio/")) return <audio className="m-auto w-full p-4" src={src} controls />;
  if (isText && text !== null) {
    if (/markdown/.test(mime)) return <div className={cn("md-body files-md px-5 py-4", big && "mx-auto max-w-[820px]")} dangerouslySetInnerHTML={asHtml(safeHtml(marked.parse(text, { async: false }) as string))} />;
    if (/csv|tab-separated/.test(mime)) return <CsvTable text={text} tab={/tab-separated/.test(mime)} />;
    return <pre className="files-text m-0 whitespace-pre-wrap p-4 font-mono text-sm leading-relaxed [overflow-wrap:anywhere]">{text}</pre>;
  }
  if (isText && (entry.size ?? 0) <= 2_000_000) return <Loading />;
  return (
    <EmptyState icon={iconOf(entry)} className="my-auto" action={<Button variant="primary" size="sm" icon="download" onClick={() => (window.location.href = raw(scope, p, true))}>{t("Download")}</Button>}>
      {t("No preview for this kind of file.")}
    </EmptyState>
  );
}

/** A column's width until somebody changes it, and how narrow and wide it goes. */
const COL_W = 240;
const COL_MIN = 120;
const COL_MAX = 720;
const WIDTHS_KEY = "kw-files-cols";
const clampWidth = (w: number): number => Math.round(Math.min(COL_MAX, Math.max(COL_MIN, w)));

/** The widths this browser remembers, by column position; 0 for a column nobody changed. */
function storedWidths(): number[] {
  try {
    const saved: unknown = kept.json(WIDTHS_KEY, []);
    return Array.isArray(saved) ? saved.map((w) => (typeof w === "number" && w >= COL_MIN && w <= COL_MAX ? w : 0)) : [];
  } catch {
    return [];
  }
}

/** The width at which a column shows its longest name whole (up to the widest a column goes). */
function fitWidth(col: HTMLElement): number {
  const range = document.createRange();
  let need = 0;
  for (const name of col.querySelectorAll<HTMLElement>(".files-name")) {
    // The text as laid out, also where the row cuts it off.
    range.selectNodeContents(name);
    need = Math.max(need, col.offsetWidth - name.clientWidth + Math.ceil(range.getBoundingClientRect().width) + 1);
  }
  return need ? clampWidth(need) : COL_W;
}

/**
 * The right edge of a column, as in the Finder: drag it to change the
 * column's width, double-click it to fit the column to its longest name.
 * With the keyboard, the arrows move it.
 */
function ColumnEdge({ label, width, onResize }: { label: string; width: number; onResize: (width: number, keep: boolean) => void }) {
  const from = useRef<{ x: number; width: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const move = (e: ReactPointerEvent, keep: boolean): void => {
    if (from.current) onResize(from.current.width + e.clientX - from.current.x, keep);
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={t("Width of {name}", { name: label })}
      aria-valuenow={width}
      aria-valuemin={COL_MIN}
      aria-valuemax={COL_MAX}
      tabIndex={0}
      title={t("Drag to change the width · double-click to fit the names")}
      // files-edge: the tests drag a column's edge by it. The line is 1px; the grip around it is wider.
      className={cn(
        "files-edge relative z-10 w-px flex-none cursor-col-resize touch-none outline-none after:absolute after:inset-y-0 after:-right-1 after:-left-1 after:content-[''] hover:bg-accent hover:after:bg-accent/20 focus-visible:bg-accent focus-visible:after:bg-accent/20",
        dragging ? "bg-accent after:bg-accent/20" : "bg-line",
      )}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        from.current = { x: e.clientX, width: (e.currentTarget.previousElementSibling as HTMLElement).offsetWidth };
        setDragging(true);
      }}
      onPointerMove={(e) => move(e, false)}
      onPointerUp={(e) => {
        move(e, true);
        from.current = null;
        setDragging(false);
      }}
      onPointerCancel={() => {
        from.current = null;
        setDragging(false);
      }}
      onDoubleClick={(e) => onResize(fitWidth(e.currentTarget.previousElementSibling as HTMLElement), true)}
      // The columns' own keys (the arrows walk the files) stay out of it.
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        onResize(width + (e.key === "ArrowRight" ? 16 : -16), true);
      }}
    />
  );
}

/** The last column: the selected file, what it looks like and what it is. */
export function FilePreview({ scope, path: p, entry, handoff }: { scope: string; path: string; entry?: FileEntry; handoff: Handoff }) {
  const name = nameOf(p);
  return (
    <section className="files-preview flex min-h-0 min-w-80 flex-1 flex-col overflow-hidden" aria-label={t("Preview of {name}", { name })}>
      <div className="flex min-h-0 flex-1 overflow-auto [&>*]:flex-1">
        <FileBody scope={scope} path={p} entry={entry} />
      </div>
      {entry && (
        <div className="flex flex-none items-center gap-3 border-t border-line px-3 py-2">
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold text-fg" title={p}>{name}</div>
            {/* What the file is; for a moment, what became of a share or a copy. */}
            <div className={cn("truncate text-xs", handoff.said?.bad ? "text-bad" : "text-fg-2")} role="status" title={handoff.said?.text}>
              {handoff.said?.text ?? (
                <>
                  {kindOf(entry)} · {fmtSize(entry.size ?? 0)} · {t("changed {ago}", { ago: fmtAgo(entry.modifiedAt) })}
                  {entry.local && ` · ${t("local only")}`}
                </>
              )}
            </div>
          </div>
          <a className={LINK_ICON} href={raw(scope, p)} target="_blank" rel="noopener" title={t("Open in a new tab")} aria-label={t("Open in a new tab")}><Icon name="open_in_new" className="ms-sm" /></a>
          <HandoffActions scope={scope} path={p} handoff={handoff} />
        </div>
      )}
    </section>
  );
}

/** A CSV (or TSV) as a table: simple quoting, the first 500 rows. */
function CsvTable({ text, tab }: { text: string; tab: boolean }) {
  const sep = tab ? "\t" : text.split("\n")[0].includes(";") && !text.split("\n")[0].includes(",") ? ";" : ",";
  const rows: string[][] = [];
  for (const line of text.split(/\r?\n/).slice(0, 501)) {
    if (!line) continue;
    const cells: string[] = [];
    let cur = "";
    let q = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (q && ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') q = !q;
      else if (ch === sep && !q) {
        cells.push(cur);
        cur = "";
      } else cur += ch;
    }
    cells.push(cur);
    rows.push(cells);
  }
  const [head, ...rest] = rows;
  return (
    <div className="overflow-auto">
      <table className="border-collapse text-sm">
        {head && <thead><tr>{head.map((c, i) => <th key={i} className={cn(CELL, "sticky top-0 bg-surface font-semibold")}>{c}</th>)}</tr></thead>}
        <tbody>{rest.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={CELL}>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}
