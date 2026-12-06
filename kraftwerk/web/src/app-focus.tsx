import { useState } from "react";
import { api, useApi } from "./api";
import { ChatThread } from "./chat";
import { ChatCard } from "./chat-card";
import { Icon, fmtAgo, navigate } from "./shared";
import { Button, Dot, EmptyState, IconButton, Loading, Notice, Select, Tag, Title, cn, type DotTone } from "./ui";
import { VibeHosted, VibePane, startAppChat, useAppAgent } from "./vibeables";
import type { ChatAgentId } from "./types";

/**
 * An app in focus mode (#/vibeables/<slug>): everything the app needs in
 * one place, the window its own. The app at full width with what runs it
 * (`VibePane`: the dev server, its log, reload, a tab of its own), the chat
 * that builds it beside it, and its name, state, folder and "remove" above.
 * The chat is the one the app is attached to that was used last; with none
 * yet, a composer starts one right here. `FocusBar` above leads back to the
 * workpane. There is no other page for an app: the list of them is the
 * admin's (#/settings/apps) and a place's own list.
 */
export function AppFocus({ slug }: { slug: string }) {
  const view = useApi("vibeables.list", {}, { interval: 15_000 });
  const chats = useApi("chats.list", {}, { interval: 15_000 });
  const [agent, setAgent] = useAppAgent();
  // undefined: the app's latest chat; null: a new one is being written; an id: the one started here.
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  const [chatOpen, setChatOpen] = useState(true);
  const [ask, setAsk] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [confirmRemove, setConfirmRemove] = useState(false);

  if (view && !view.enabled) return <Shell><EmptyState>Apps are off. Turn them on in <a href="#/settings">settings</a>.</EmptyState></Shell>;
  if (!view) return <Shell><Loading /></Shell>;
  const a = view.vibeables.find((x) => x.slug === slug);
  if (!a) return <Shell><EmptyState>no vibeable named {slug}</EmptyState></Shell>;

  const st: { label: string; tone: DotTone } = a.configError
    ? { label: "config error", tone: "bad" }
    : a.hasIndex
      ? { label: a.dev ? "dev" : "static", tone: "ok" }
      : { label: "no index.html yet", tone: "idle" };
  const latest = [...(chats?.chats ?? [])].filter((c) => c.vibeable === slug).sort((x, y) => y.updatedAt.localeCompare(x.updatedAt))[0]?.id;
  const chatId = picked === undefined ? latest : (picked ?? undefined);

  const start = async (files: File[] = []) => {
    setBusy("chat");
    setError("");
    try {
      setPicked(await startAppChat(slug, agent, ask, files));
      setAsk("");
    } catch (err) {
      setError((err as Error).message);
      return false;
    } finally {
      setBusy("");
    }
  };
  const remove = async () => {
    setBusy("remove");
    setConfirmRemove(false);
    const r = await api.request("vibeables.delete", { slug }).catch((err: Error) => ({ ok: false as const, error: err.message }));
    setBusy("");
    if (!r.ok) return setError(r.error || "could not remove the app");
    navigate("/settings/apps", { replace: true });
  };

  return (
    <Shell>
      {/* chat-main: the full-height flex box under the bars. */}
      <div className="chat-main app-focus gap-3">
        <div className="flex flex-none flex-wrap items-center gap-x-4 gap-y-2">
          <Dot tone={st.tone} />
          <Title>{a.slug}</Title>
          <Tag tone={st.tone === "bad" ? "bad" : st.tone === "ok" ? "ok" : "neutral"}>{st.label}</Tag>
          {a.updatedAt && <span className="text-xs text-fg-2" title={a.updatedAt}>changed {fmtAgo(a.updatedAt)}</span>}
          <span className="max-w-[40ch] truncate font-mono text-xs text-fg-2" title={a.path}>{a.path}</span>
          <span className="flex-1" />
          <Button variant="quiet" size="sm" icon="forum" aria-pressed={chatOpen} className={cn(chatOpen && "bg-surface-2 text-fg")} onClick={() => setChatOpen((o) => !o)} title={chatOpen ? "hide the chat: the app takes the width" : "show the chat beside the app"}>
            chat
          </Button>
          {!confirmRemove ? (
            <Button variant="danger" size="sm" icon="delete" disabled={!!busy} onClick={() => setConfirmRemove(true)} title="Move the folder to the trash">
              remove
            </Button>
          ) : (
            <>
              <Button variant="danger" size="sm" icon="delete" onClick={() => void remove()}>
                confirm remove
              </Button>
              <Button variant="quiet" size="sm" onClick={() => setConfirmRemove(false)}>cancel</Button>
            </>
          )}
        </div>
        {(a.configError || error) && <Notice tone="bad">{a.configError || error}</Notice>}
        <div className="flex min-h-0 flex-1 gap-3 max-[900px]:flex-col">
          <div className="flex min-h-0 min-w-0 flex-[1_1_0] flex-col" role="region" aria-label={`App ${slug}`}>
            <VibePane key={slug} slug={slug} />
          </div>
          {chatOpen && (
            <aside className="flex min-h-0 w-[min(480px,40%)] flex-none flex-col overflow-hidden rounded-xl border border-line bg-surface max-[900px]:w-full max-[900px]:flex-[1_1_0]" role="region" aria-label="agent chat">
              <div className="flex flex-none items-center gap-2 border-b border-line px-3 py-2 text-sm">
                <Icon name="forum" className="ms-sm text-fg-2" />
                <span className="font-semibold">Agent</span>
                <span className="min-w-0 truncate text-xs text-fg-2">works in the app's folder; the app follows</span>
                <span className="flex-1" />
                {chatId && <IconButton icon="add_comment" label="new chat" size="sm" onClick={() => setPicked(null)} />}
                <IconButton icon="close" label="hide the chat" size="sm" onClick={() => setChatOpen(false)} />
              </div>
              {chatId ? (
                <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-4 pb-3">
                  {/* The app is up beside it already: the chat brings no pane of its own. */}
                  <VibeHosted.Provider value={true}>
                    <ChatThread key={chatId} id={chatId} />
                  </VibeHosted.Provider>
                </div>
              ) : (
                <div className="flex min-h-0 flex-1 flex-col justify-end gap-3 p-3">
                  <EmptyState icon="auto_awesome" className="my-auto">
                    Say what to build or change: “add a filter by month”, “make it work on a phone”. The agent edits the app's files and the app beside it reloads.
                  </EmptyState>
                  <ChatCard
                    label="work on this app"
                    className="flex-none"
                    value={ask}
                    onChange={setAsk}
                    minRows={2}
                    inputLabel="what to change in the app"
                    placeholder="Say what to build or change (optional)"
                    onSend={(files) => start(files)}
                    sendLabel="start chat"
                    busy={busy === "chat"}
                    disabled={!!busy}
                    skills
                    attach
                    controls={
                      <Select className="h-8 w-auto rounded-full border-0 bg-transparent text-sm font-medium hover:bg-surface-2" value={agent} onChange={(e) => setAgent(e.target.value as ChatAgentId)} aria-label="agent">
                        <option value="claude">claude</option>
                        <option value="codex">codex</option>
                        <option value="pi">pi</option>
                        <option value="antigravity">antigravity</option>
                      </Select>
                    }
                  />
                </div>
              )}
            </aside>
          )}
        </div>
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="runs-screen" style={{ gridTemplateColumns: "minmax(0, 1fr)" }}>
      <div className="runs-main">{children}</div>
    </div>
  );
}
