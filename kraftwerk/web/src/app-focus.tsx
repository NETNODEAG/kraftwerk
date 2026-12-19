import { useState } from "react";
import { api, useApi } from "./api";
import { FocusPage } from "./focus-page";
import { fmtAgo, navigate } from "./shared";
import { Button, Dot, EmptyState, Loading, Notice, Select, Tag, Title, type DotTone } from "./ui";
import { VibeHosted, VibePane, startAppChat, useAppAgent } from "./vibeables";
import type { ChatAgentId } from "./types";
import { t, tr } from "./i18n";

/**
 * An app in focus mode (#/vibeables/<slug>): everything the app needs in
 * one place, the window its own. The app at full width with what runs it
 * (`VibePane`: the dev server, its log, reload, a tab of its own) and its
 * name, state, folder and "remove" above, in focus mode's one layout
 * (`FocusPage`): the chat that builds it beside it — the one the app is
 * attached to that was used last; with none yet, a composer starts one
 * right here, attached to the app (`startAppChat`). There is no other page
 * for an app: the list of them is the admin's (#/settings/apps) and a
 * place's own list.
 */
export function AppFocus({ slug }: { slug: string }) {
  const view = useApi("vibeables.list", {}, { interval: 15_000 });
  const [agent, setAgent] = useAppAgent();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmRemove, setConfirmRemove] = useState(false);

  if (view && !view.enabled) return <Shell><EmptyState>{tr("Apps are off. Turn them on in <1>settings</1>.", null, <a href="#/settings" />)}</EmptyState></Shell>;
  if (!view) return <Shell><Loading /></Shell>;
  const a = view.vibeables.find((x) => x.slug === slug);
  if (!a) return <Shell><EmptyState>{t("no app named {slug}", { slug })}</EmptyState></Shell>;

  const st: { label: string; tone: DotTone } = a.configError
    ? { label: t("config error"), tone: "bad" }
    : a.hasIndex
      ? { label: a.dev ? t("dev") : t("static"), tone: "ok" }
      : { label: t("no index.html yet"), tone: "idle" };

  const remove = async () => {
    setBusy(true);
    setConfirmRemove(false);
    const r = await api.request("vibeables.delete", { slug }).catch((err: Error) => ({ ok: false as const, error: err.message }));
    setBusy(false);
    if (!r.ok) return setError(r.error || t("could not remove the app"));
    navigate("/settings/apps", { replace: true });
  };

  return (
    <FocusPage
      thing={`vibeables:${slug}`}
      label={t("App {slug}", { slug })}
      // The chat is the app's by its own record (`meta.vibeable`): a pair would take it out of the context column's apps view.
      linked
      start={(text, files) => startAppChat(slug, agent, text, files)}
      hint={t("works in the app's folder; the app follows")}
      empty={t("Say what to build or change: “add a filter by month”, “make it work on a phone”. The agent edits the app's files and the app beside it reloads.")}
      placeholder={t("Say what to build or change (optional)")}
      inputLabel={t("what to change in the app")}
      // The app is up beside it already: the chat brings no pane of its own.
      wrap={(thread) => <VibeHosted.Provider value={true}>{thread}</VibeHosted.Provider>}
      controls={
        <Select className="h-8 w-auto rounded-full border-0 bg-transparent text-sm font-medium hover:bg-surface-2" value={agent} onChange={(e) => setAgent(e.target.value as ChatAgentId)} aria-label={t("agent")}>
          <option value="claude">claude</option>
          <option value="codex">codex</option>
          <option value="pi">pi</option>
          <option value="antigravity">antigravity</option>
        </Select>
      }
    >
      {/* chat-main: the full-height flex box under the bars. */}
      <div className="chat-main app-focus gap-3">
        <div className="flex flex-none flex-wrap items-center gap-x-4 gap-y-2">
          <Dot tone={st.tone} />
          <Title>{a.slug}</Title>
          <Tag tone={st.tone === "bad" ? "bad" : st.tone === "ok" ? "ok" : "neutral"}>{st.label}</Tag>
          {a.updatedAt && <span className="text-xs text-fg-2" title={a.updatedAt}>{t("changed {when}", { when: fmtAgo(a.updatedAt) })}</span>}
          <span className="max-w-[40ch] truncate font-mono text-xs text-fg-2" title={a.path}>{a.path}</span>
          <span className="flex-1" />
          {!confirmRemove ? (
            <Button variant="danger" size="sm" icon="delete" disabled={busy} onClick={() => setConfirmRemove(true)} title={t("Move the folder to the trash")}>
              {t("remove")}
            </Button>
          ) : (
            <>
              <Button variant="danger" size="sm" icon="delete" onClick={() => void remove()}>
                {t("confirm remove")}
              </Button>
              <Button variant="quiet" size="sm" onClick={() => setConfirmRemove(false)}>{t("cancel")}</Button>
            </>
          )}
        </div>
        {(a.configError || error) && <Notice tone="bad">{a.configError || error}</Notice>}
        <div className="flex min-h-0 flex-1 flex-col">
          <VibePane key={slug} slug={slug} />
        </div>
      </div>
    </FocusPage>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="runs-screen" style={{ gridTemplateColumns: "minmax(0, 1fr)" }}>
      <div className="runs-main">{children}</div>
    </div>
  );
}
