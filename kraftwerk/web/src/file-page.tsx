import { useEffect } from "react";
import { useApi } from "./api";
import { FocusPage } from "./focus-page";
import { FilePreview, iconOfName, useHandoff, useListings } from "./files";
import { Icon, chatFilesKey, fileKeyOf, fileOfKey, navigate, thingHref } from "./shared";
import { EmptyState, Loading, cn } from "./ui";
import { t } from "./i18n";

/**
 * A chat's files (#/chat-files/<chat id>?chat=<id>&file=<file key>): one thing in the chat's context however many
 * there are (Lukas, 2026-12-25: one "Files", not a thing per file), as a browser — the list of them on the left, the
 * one picked on the right, with the chat beside it. They are the files in the chat's own folder (attached, shown,
 * made there) and the ones its turns made or changed elsewhere (the file keys among its things), the newest first.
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
  const { by } = useListings("chats", [chatId], true, 4_000);
  const own = by[chatId]?.entries.filter((e) => e.type === "file") ?? [];
  const made = [...(chat?.things ?? [])].reverse().filter((k) => k.startsWith("files:"));
  // Newest first: what the turns reported, then the rest of the chat's folder by when it changed.
  const keys = [...new Set([...made, ...[...own].sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt)).map((e) => fileKeyOf("chats", e.path))])];
  const picked = file && keys.includes(file) ? file : file ?? keys[0];
  return (
    <FocusPage thing={thing} label={t("Files of the chat")} project={chat?.project} linked className="flex flex-col">
      {!chat ? (
        <Loading />
      ) : keys.length === 0 ? (
        <EmptyState icon="folder_open" className="m-auto">{t("This chat has no files yet.")}</EmptyState>
      ) : (
        // chat-files: the tests find the browser by it.
        <div className="chat-files flex min-h-0 flex-1 overflow-hidden rounded-card border border-line bg-surface">
          <div className="flex w-64 flex-none flex-col gap-px overflow-y-auto border-r border-line py-1.5" role="listbox" aria-label={t("Files")}>
            {keys.map((key) => {
              const f = fileOfKey(key);
              if (!f) return null;
              const on = key === picked;
              return (
                <button
                  key={key}
                  type="button"
                  role="option"
                  aria-selected={on}
                  aria-label={f.name}
                  data-file={key}
                  onClick={() => navigate(href(key), { replace: true })}
                  className={cn(
                    "mx-1.5 flex min-w-0 cursor-default items-center gap-2 rounded-md border-0 px-2 py-1.5 text-left font-[inherit]",
                    on ? "bg-accent text-on-accent" : "bg-transparent text-fg hover:bg-surface-2/60",
                  )}
                >
                  <Icon name={iconOfName(f.name)} className={cn("text-[18px]", on ? "text-on-accent" : "text-fg-2")} />
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-sm">{f.name}</span>
                    <span className={cn("truncate text-2xs", on ? "text-on-accent/80" : "text-fg-2")}>{whereOf(f.scope, f.path)}</span>
                  </span>
                </button>
              );
            })}
          </div>
          {picked && fileOfKey(picked) ? <OneFile key={picked} {...fileOfKey(picked)!} /> : null}
        </div>
      )}
    </FocusPage>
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
