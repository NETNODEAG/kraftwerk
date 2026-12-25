import { FocusPage } from "./focus-page";
import { FilePreview, filesHref, useHandoff, useListings } from "./files";
import { Button, EmptyState, Loading } from "./ui";
import { t } from "./i18n";

/**
 * One file on its own page (#/file/<scope>/<path>), like any other thing: what it looks like, with the chat it was
 * made in beside it. A card under an agent's reply leads here (chat/thread.tsx), and so does the chat's list of
 * what it works on (in-context.tsx). It follows the file on disk: the agent changes it and it changes here.
 */
export function FilePage({ scope, path }: { scope: string; path: string }) {
  const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
  const name = path.slice(dir ? dir.length + 1 : 0);
  const { by, error } = useListings(scope, [dir], true, 4_000);
  const listing = by[dir];
  const entry = listing?.entries.find((e) => e.path === path);
  const { of } = useHandoff(scope, !!listing?.clipboard);
  const root = scope === "chats" ? "" : listing?.root;
  return (
    <FocusPage
      thing={`files:${encodeURIComponent(scope)}:${encodeURIComponent(path)}`}
      label={t("File {name}", { name })}
      className="flex flex-col"
      project={/^project:(.+)$/.exec(scope)?.[1]}
      about={t("This chat is about the file {path}.", { path: root ? `${root}/${path}` : name })}
    >
      {!listing && !error ? (
        <Loading />
      ) : entry && !error ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-card border border-line bg-surface">
          <FilePreview scope={scope} path={path} entry={entry} handoff={of(entry)} />
        </div>
      ) : (
        <EmptyState icon="draft" className="m-auto" action={<Button size="sm" href={filesHref(scope, dir)}>{t("Show the folder")}</Button>}>
          {t("This file is not here any more: it was moved, renamed or deleted.")}
        </EmptyState>
      )}
    </FocusPage>
  );
}
