import { useCallback, useEffect, useState } from "react";
import { api, failure } from "./api";
import { fmtAgo, Icon } from "./shared";
import { Button, EmptyState, ListRow, Notice, Page, PageHeader, Panel, Loading } from "./ui";
import { t, tn, tr } from "./i18n";

/**
 * Trash (#/trash): what was deleted anywhere in the inspector or the CLI
 * waits here until it is deleted for good. The list mirrors the trash
 * folder — one panel per kind (agents/, knowledge/, projects/, …) — and
 * every entry can be put back where it came from.
 */

interface TrashEntry {
  id: string;
  kind: string;
  name: string;
  from: string;
  trashedAt: string;
}

const KINDS: Record<string, { label: string; icon: string }> = {
  agents: { label: t("agents"), icon: "smart_toy" },
  "agent-skills": { label: t("agent skills"), icon: "extension" },
  projects: { label: t("projects"), icon: "folder" },
  boards: { label: t("boards"), icon: "view_kanban" },
  tasks: { label: t("tasks"), icon: "task" },
  presentations: { label: t("presentations"), icon: "slideshow" },
  whiteboards: { label: t("whiteboards"), icon: "draw" },
  workflows: { label: t("workflows"), icon: "account_tree" },
  knowledge: { label: t("knowledge bundles"), icon: "menu_book" },
  vibeables: { label: t("apps"), icon: "web" },
  repos: { label: t("repositories"), icon: "source" },
  chats: { label: t("chats"), icon: "chat" },
  runs: { label: t("runs"), icon: "play_circle" },
};

export function TrashScreen() {
  const [data, setData] = useState<{ root: string; entries: TrashEntry[] } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null); // entry id, or "*" while emptying
  const [confirm, setConfirm] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const r = await api.request("trash.list").catch(() => null);
    if (r?.ok) setData(r.data);
    else setError(r?.status === 404 ? t("this server has no trash yet — restart it after updating") : t("could not load the trash"));
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);

  const act = async (verb: "restore" | "purge" | "empty", id: string) => {
    setBusy(id);
    setError("");
    setConfirm(null);
    try {
      // Emptying reads only the answer's {error}; restore and purge also fail on a bare HTTP error.
      const error =
        verb === "empty"
          ? (await api.request("trash.empty")).error
          : failure(await api.request(`trash.${verb}`, { body: { id } }));
      if (error) throw new Error(error);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
      void reload();
    }
  };

  const entries = data?.entries ?? [];
  const kinds = [...new Set(entries.map((e) => e.kind))].sort(
    (a, b) => Object.keys(KINDS).indexOf(a) - Object.keys(KINDS).indexOf(b)
  );

  return (
    <Page className="px-6 py-6">
      <PageHeader
        icon={<Icon name="delete" className="text-[28px] text-fg-2" />}
        title={t("Trash")}
        sub={data ? tn(entries.length, "{n} item", "{n} items") : undefined}
        actions={
          entries.length > 0 &&
          (confirm !== "*" ? (
            <Button variant="danger" icon="delete_forever" disabled={!!busy} onClick={() => setConfirm("*")}>
              {t("empty trash")}
            </Button>
          ) : (
            <>
              <Button variant="danger" icon="delete_forever" onClick={() => void act("empty", "*")}>
                {t("delete all {n} for good", { n: entries.length })}
              </Button>
              <Button variant="quiet" onClick={() => setConfirm(null)}>{t("cancel")}</Button>
            </>
          ))
        }
      />
      {error && <Notice tone="bad">{error}</Notice>}

      {!data && !error && <Panel><Loading /></Panel>}
      {data && entries.length === 0 && (
        <Panel><EmptyState icon="delete">{t("The trash is empty. What you delete lands here first.")}</EmptyState></Panel>
      )}

      {kinds.map((kind) => (
        <Panel key={kind} title={KINDS[kind]?.label ?? kind} actions={<code className="text-xs text-fg-2">trash/{kind}/</code>}>
          <div className="p-1.5">
            {entries.filter((e) => e.kind === kind).map((e) => (
              <ListRow
                key={e.id}
                className="trash-row"
                leading={<Icon name={KINDS[kind]?.icon ?? "draft"} className="ms-sm" />}
                title={e.name}
                sub={<><span className="font-mono">{e.from}</span> · <span title={e.trashedAt}>{t("deleted {ago}", { ago: fmtAgo(e.trashedAt) })}</span></>}
                meta={
                  <span className="flex items-center gap-1">
                    <Button size="sm" variant="secondary" icon="restore_from_trash" busy={busy === e.id} disabled={!!busy} onClick={() => void act("restore", e.id)} title={t("Put it back at {path}", { path: e.from })}>
                      {t("restore")}
                    </Button>
                    {confirm !== e.id ? (
                      <Button size="sm" variant="danger" icon="delete_forever" disabled={!!busy} onClick={() => setConfirm(e.id)}>
                        {t("delete")}
                      </Button>
                    ) : (
                      <>
                        <Button size="sm" variant="danger" icon="delete_forever" onClick={() => void act("purge", e.id)}>
                          {t("delete for good")}
                        </Button>
                        <Button size="sm" variant="quiet" onClick={() => setConfirm(null)}>{t("cancel")}</Button>
                      </>
                    )}
                  </span>
                }
              />
            ))}
          </div>
        </Panel>
      ))}

      {data && (
        <p className="m-0 text-sm text-fg-2">
          {tr("The trash lives in <1/>, kept out of the workspace git. From the terminal: <2/>, <3/>, <4/>.", null, <code>{data.root}</code>, <code>kraftwerk trash</code>, <code>kraftwerk trash restore &lt;id&gt;</code>, <code>kraftwerk trash empty</code>)}
        </p>
      )}
    </Page>
  );
}
