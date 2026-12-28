import { Fragment, useEffect, useRef, useState } from "react";
import { useApi } from "./api";
import { FocusPage } from "./focus-page";
import { FilePreview, iconOfName, useHandoff, useListings } from "./files";
import { Icon, chatFilesKey, fileKeyOf, fileOfKey, navigate, thingHref } from "./shared";
import { EmptyState, Loading, cn } from "./ui";
import { t, tn } from "./i18n";

/**
 * A chat's files (#/chat-files/<chat id>?chat=<id>&file=<file key>): one thing in the chat's context however many
 * there are (Lukas, 2026-12-25: one "Files", not a thing per file), as a browser — on the left the chat's own folder
 * as a tree (attached, shown, made there; its folders open and close) and under it what its turns changed elsewhere
 * (the file keys among its things outside that folder), on the right the one picked, with the chat beside it.
 * A card under a reply opens it at its file (chat/thread.tsx).
 */
export function ChatFilesPage({ chatId, file }: { chatId: string; file?: string }) {
  const thing = chatFilesKey(chatId);
  const href = (key?: string): string => `${thingHref(thing, chatId)}${key ? `&file=${encodeURIComponent(key)}` : ""}`;
  // Opened without the chat in its address: it is this one.
  useEffect(() => {
    if (!/[?&]chat=/.test(window.location.hash)) navigate(href(file), { replace: true });
  });
  const chat = useApi("chats.list", {}, { interval: 4_000 })?.chats.find((c) => c.id === chatId);
  // The chat's own folder is a tree: its folders open and close; the ones on the way to the file picked are open unless closed.
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const at = file ? fileOfKey(file) : undefined;
  const onTheWay = at?.scope === "chats" ? at.path.split("/").slice(1, -1).map((_, i, all) => [chatId, ...all.slice(0, i + 1)].join("/")) : [];
  const isOpen = (dir: string): boolean => !closed.has(dir) && (opened.has(dir) || onTheWay.includes(dir));
  const dirs = [chatId, ...new Set([...opened, ...onTheWay])].filter((d, i, all) => all.indexOf(d) === i && (d === chatId || isOpen(d)));
  const { by } = useListings("chats", dirs, true, 4_000);
  const made = [...(chat?.things ?? [])].reverse().filter((k) => k.startsWith("files:"));
  // What the turns made outside the chat's folder: in the workspace's files or a project's.
  const elsewhere = made.filter((k) => fileOfKey(k)?.scope !== "chats");
  const firstOwn = by[chatId]?.entries.find((e) => e.type === "file");
  const picked = file ?? made[0] ?? (firstOwn ? fileKeyOf("chats", firstOwn.path) : undefined);
  const empty = by[chatId] !== undefined && by[chatId]!.entries.length === 0 && elsewhere.length === 0;
  // Where the keyboard is: the file picked, or a folder moved onto.
  const [cursor, setCursor] = useState<string | undefined>();
  // Another file picked from outside (a card in the chat): the keyboard is there again. Not for one picked here: its address
  // comes a moment later, when a quick key has moved on already.
  const own = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (file !== own.current) setCursor(undefined);
  }, [file]);
  const here = cursor ?? picked;
  const box = useRef<HTMLDivElement>(null);
  const pick = (key: string) => {
    own.current = key;
    setCursor(key);
    navigate(href(key), { replace: true });
  };
  const toggle = (dir: string, open: boolean) => {
    const drop = (set: ReadonlySet<string>) => new Set([...set].filter((d) => d !== dir));
    setOpened((was) => (open ? new Set([...was, dir]) : drop(was)));
    setClosed((was) => (open ? drop(was) : new Set([...was, dir])));
  };

  // The rows as they show, top to bottom: the tree with its open folders, then what was changed elsewhere.
  type Item = { key: string; depth: number; name: string; icon: string; sub?: string; dir?: string; parent?: string };
  const rows: Item[] = [];
  const walk = (dir: string, depth: number, parent?: string): void => {
    for (const e of by[dir]?.entries ?? []) {
      const key = fileKeyOf("chats", e.path);
      if (e.type === "dir") {
        rows.push({ key, depth, name: e.name, icon: isOpen(e.path) ? "folder_open" : "folder", sub: tn(e.count ?? 0, "{n} item", "{n} items"), dir: e.path, parent });
        if (isOpen(e.path)) walk(e.path, depth + 1, key);
      } else rows.push({ key, depth, name: e.name, icon: iconOfName(e.name), parent });
    }
  };
  walk(chatId, 0);
  const firstElsewhere = rows.length;
  for (const key of elsewhere) {
    const f = fileOfKey(key)!;
    rows.push({ key, depth: 0, name: f.name, icon: iconOfName(f.name), sub: whereOf(f.scope, f.path) });
  }

  const moveTo = (r?: Item) => {
    if (!r) return;
    if (r.dir) setCursor(r.key);
    else pick(r.key);
  };
  // The keys, as in the Finder's list: up and down walk the rows, right opens a folder or goes into it, left closes it or goes up to its folder.
  const onKey = (ev: React.KeyboardEvent) => {
    const i = rows.findIndex((r) => r.key === here);
    const r = rows[i];
    let took = true;
    if (ev.key === "ArrowDown") moveTo(rows[Math.min(rows.length - 1, i + 1)]);
    else if (ev.key === "ArrowUp") moveTo(rows[i <= 0 ? 0 : i - 1]);
    else if (ev.key === "Home") moveTo(rows[0]);
    else if (ev.key === "End") moveTo(rows.at(-1));
    else if (ev.key === "ArrowRight" && r?.dir) {
      if (!isOpen(r.dir)) toggle(r.dir, true);
      else moveTo(rows[i + 1]?.parent === r.key ? rows[i + 1] : undefined);
    } else if (ev.key === "ArrowLeft" && r) {
      if (r.dir && isOpen(r.dir)) toggle(r.dir, false);
      else if (r.parent) setCursor(r.parent);
    } else if ((ev.key === "Enter" || ev.key === " ") && r?.dir) toggle(r.dir, !isOpen(r.dir));
    else took = false;
    if (took) ev.preventDefault();
  };
  // The row the keyboard is on stays in sight.
  useEffect(() => {
    if (here) box.current?.querySelector(`[data-file="${CSS.escape(here)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [here]);

  return (
    <FocusPage thing={thing} label={t("Files of the chat")} project={chat?.project} linked className="flex flex-col">
      {!chat || by[chatId] === undefined ? (
        <Loading />
      ) : empty ? (
        <EmptyState icon="folder_open" className="m-auto">{t("This chat has no files yet.")}</EmptyState>
      ) : (
        // chat-files: the tests find the browser by it.
        <div className="chat-files flex min-h-0 flex-1 overflow-hidden rounded-card border border-line bg-surface">
          <div
            ref={box}
            tabIndex={0}
            onKeyDown={onKey}
            className="flex w-64 flex-none flex-col gap-px overflow-y-auto border-r border-line py-1.5 outline-none focus-visible:bg-surface-2/30"
            role="tree"
            aria-label={t("Files")}
            aria-activedescendant={here ? rowId(here) : undefined}
          >
            {rows.map((r, k) => (
              <Fragment key={r.key}>
                {k === firstElsewhere && (
                  // files-divider: what the chat changed outside its own folder.
                  <div className="files-divider mx-3 mt-2 mb-1 flex-none border-t border-line pt-2 text-2xs font-semibold text-fg-2" role="presentation">
                    {t("Changed elsewhere")}
                  </div>
                )}
                <Row
                  id={rowId(r.key)}
                  depth={r.depth}
                  icon={r.icon}
                  name={r.name}
                  sub={r.sub}
                  folder={!!r.dir}
                  open={r.dir ? isOpen(r.dir) : undefined}
                  on={r.key === here}
                  dataFile={r.key}
                  onClick={() => {
                    box.current?.focus();
                    if (r.dir) {
                      setCursor(r.key);
                      toggle(r.dir, !isOpen(r.dir));
                    } else pick(r.key);
                  }}
                />
              </Fragment>
            ))}
          </div>
          {picked && fileOfKey(picked) ? <OneFile key={picked} {...fileOfKey(picked)!} /> : null}
        </div>
      )}
    </FocusPage>
  );
}

const rowId = (key: string): string => `chat-file-${key}`.replace(/[^\w-]/g, "_");

/** A file or a folder in the chat's tree. */
function Row({ id, depth, icon, name, sub, on, folder, open, onClick, dataFile }: { id: string; depth: number; icon: string; name: string; sub?: string; on: boolean; folder?: boolean; open?: boolean; onClick: () => void; dataFile?: string }) {
  return (
    <button
      id={id}
      type="button"
      tabIndex={-1}
      role="treeitem"
      aria-selected={on}
      aria-expanded={folder ? open : undefined}
      aria-label={name}
      data-file={dataFile}
      onClick={onClick}
      style={{ paddingLeft: 8 + depth * 16 }}
      className={cn(
        "mx-1.5 flex min-w-0 flex-none cursor-default items-center gap-2 rounded-md border-0 py-1.5 pr-2 text-left font-[inherit]",
        on ? "bg-accent text-on-accent" : "bg-transparent text-fg hover:bg-surface-2/60",
      )}
    >
      <Icon name={folder ? (open ? "expand_more" : "chevron_right") : icon} className={cn("ms-sm flex-none", on ? "text-on-accent" : "text-fg-2", !folder && "invisible")} />
      <Icon name={icon} fill={folder} className={cn("-ml-1 text-[18px]", on ? "text-on-accent" : folder ? "text-accent" : "text-fg-2")} />
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-sm">{name}</span>
        {sub && <span className={cn("truncate text-2xs", on ? "text-on-accent/80" : "text-fg-2")}>{sub}</span>}
      </span>
    </button>
  );
}

/** Where a file is, in words: in the chat, the workspace's files or a project's, and its folder. */
function whereOf(scope: string, path: string): string {
  const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
  if (scope === "chats") return t("In this chat");
  const at = scope === "workspace" ? t("Workspace files") : t("Project {name}", { name: scope.replace(/^project:/, "") });
  return dir ? `${at} · ${dir}` : at;
}

/** One file as the browser's last column shows it, following it on disk: the agent changes it and it changes here. */
function OneFile({ scope, path, name }: { scope: string; path: string; name: string }) {
  const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
  const { by, error } = useListings(scope, [dir], true, 4_000);
  const listing = by[dir];
  const entry = listing?.entries.find((e) => e.path === path);
  const { of } = useHandoff(scope, !!listing?.clipboard);
  if (!listing && !error) return <Loading />;
  if (!entry || error)
    return (
      <EmptyState icon="draft" className="m-auto">
        {t("{name} is not here any more: it was moved, renamed or deleted.", { name })}
      </EmptyState>
    );
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <FilePreview scope={scope} path={path} entry={entry} handoff={of(entry)} />
    </div>
  );
}
