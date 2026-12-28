import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { marked } from "marked";
import { safeHtml, asHtml } from "./safe-html";
import type { ChatAgentId, ProjectDetail, ProjectStatus } from "./types";
import { api, failure } from "./api";
import { EFFORTS, Icon, navigate, useFeatures } from "./shared";
import { Button, EmptyState, IconButton, Notice, PanelRows, Select, TextArea, TextField, Loading } from "./ui";

import { RecordsPanel, LinkRow, BoardLinkRow } from "./project-records";
import { putProject, STATUSES, STATUS_LABEL, HARNESSES } from "./project-shared";
import { t } from "./i18n";

/* ---------- project page ---------- */

export type LinkKind = "knowledge" | "vibeables" | "repos" | "workflows" | "agents" | "contacts" | "places" | "events";
const LINKS: Array<{ kind: LinkKind; label: string; icon: string; href?: (slug: string) => string }> = [
  { kind: "knowledge", label: t("Knowledge"), icon: "menu_book", href: (s) => `/knowledge/${encodeURIComponent(s)}` },
  { kind: "vibeables", label: t("Apps"), icon: "web", href: (s) => `/vibeables/${encodeURIComponent(s)}` },
  { kind: "repos", label: t("Repositories"), icon: "source" },
  { kind: "workflows", label: t("Workflows"), icon: "account_tree", href: (s) => `/workflows/${encodeURIComponent(s)}` },
  { kind: "agents", label: t("Agents"), icon: "groups", href: (s) => `/agents/${encodeURIComponent(s)}` },
  { kind: "contacts", label: t("Contacts"), icon: "person", href: (s) => `/contacts/${encodeURIComponent(s)}` },
  { kind: "places", label: t("Places"), icon: "location_on", href: (s) => `/places/${encodeURIComponent(s)}` },
  { kind: "events", label: t("Events"), icon: "event", href: (s) => `/events/${encodeURIComponent(s)}` },
];

/** What the workspace offers for each link kind: slug + hint, for the add picker. */
export type Option = { slug: string; hint?: string };

/** The project page's text fields: typed in place, saved when the field is left (brief and state also after a pause). */
type TextKey = "title" | "goal" | "model" | "brief" | "state";
const TEXT_KEYS: TextKey[] = ["title", "goal", "model", "brief", "state"];
/** Whether what is typed is something else than what the project has; an emptied title is not (a project keeps its title). */
const differs = (key: TextKey, text: string, p: ProjectDetail): boolean => {
  if (key === "brief" || key === "state") return text !== p[key];
  if (key === "title") return !!text.trim() && text.trim() !== p.title;
  return text.trim() !== (p[key] ?? "");
};

export function ProjectPage({ slug, onChanged }: { slug: string; onChanged: () => Promise<void> }) {
  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [gone, setGone] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  // Typed in place; a field without a draft shows the server's value. Selects, lists and records save on each change.
  const [drafts, setDrafts] = useState<Partial<Record<TextKey, string>>>({});
  const [logEntry, setLogEntry] = useState("");
  // Links to contacts, places and events show only while those features are on.
  const features = useFeatures();
  // The project and the drafts as they stand now, for the saves that run later (after a pause, on leaving the page).
  const projectRef = useRef<ProjectDetail | null>(null);
  const draftsRef = useRef<Partial<Record<TextKey, string>>>({});
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  const pendingRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const removedRef = useRef(false);

  const show = (p: ProjectDetail) => {
    projectRef.current = p;
    setProject(p);
  };
  const draft = (next: Partial<Record<TextKey, string>>) => {
    draftsRef.current = next;
    setDrafts(next);
  };

  useEffect(() => {
    let alive = true;
    api
      .call("projects.get", { slug })
      .then((p) => alive && show(p))
      .catch(() => alive && setGone(true));
    return () => {
      alive = false;
    };
  }, [slug]);

  /** Saves go one after the other; a patch given as a function is worked out when its turn comes. */
  const save = (patch: Record<string, unknown> | (() => Record<string, unknown> | null), keepalive = false): Promise<void> => {
    pendingRef.current++;
    setSaving(true);
    const run = queueRef.current.then(async () => {
      const body = typeof patch === "function" ? patch() : patch;
      if (body && !removedRef.current) {
        setError("");
        try {
          show(await putProject(slug, body, keepalive));
          await onChanged();
        } catch (err) {
          setError((err as Error).message);
          // Not saved: a select goes back to what the server has (what was typed stays in its field).
          const stored = await api.call("projects.get", { slug }).catch(() => null);
          if (stored) show(stored);
        }
      }
      pendingRef.current--;
      if (pendingRef.current === 0) setSaving(false);
    });
    queueRef.current = run;
    return run;
  };
  /** A select of the side column: shown at once, saved right away. */
  const set = (patch: Partial<Pick<ProjectDetail, "status" | "harness" | "effort">>) => {
    if (projectRef.current) show({ ...projectRef.current, ...patch });
    void save(patch);
  };

  /** What is typed and not saved yet, as one patch. */
  const unsaved = (): Record<string, string> | null => {
    const p = projectRef.current;
    if (!p) return null;
    const patch: Record<string, string> = {};
    for (const key of TEXT_KEYS) {
      const text = draftsRef.current[key];
      if (text !== undefined && differs(key, text, p)) patch[key] = text;
    }
    return Object.keys(patch).length ? patch : null;
  };
  const flush = (keepalive = false): Promise<void> => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    return unsaved() ? save(unsaved, keepalive) : Promise.resolve();
  };
  /** Typing: brief and state save ~1 s after the last change (boards.tsx does the same for a task's description). */
  const type = (key: TextKey, text: string) => {
    draft({ ...draftsRef.current, [key]: text });
    if (key !== "brief" && key !== "state") return;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => void flush(), 1000);
  };
  /** Leaving a field saves it; once saved the field shows the server's value again. */
  const leave = async (key: TextKey) => {
    const text = draftsRef.current[key];
    if (text === undefined) return;
    await flush();
    const p = projectRef.current;
    if (draftsRef.current[key] !== text || !p || differs(key, text, p)) return;
    const { [key]: _saved, ...rest } = draftsRef.current;
    draft(rest);
  };
  // Leaving the page (escape in the modal, a reload) with something typed saves it too.
  useEffect(() => {
    const onUnload = () => void flush(true);
    window.addEventListener("beforeunload", onUnload);
    window.addEventListener("pagehide", onUnload);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      window.removeEventListener("pagehide", onUnload);
      void flush(true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const remove = async () => {
    setSaving(true);
    try {
      const r = await api.request("projects.delete", { slug });
      if (!r.ok) throw new Error(r.error || t("Failed"));
      // Gone: nothing typed is saved into it any more.
      removedRef.current = true;
      await onChanged();
      // Not a replace: Home is a column route too, and a replace under the edit modal would move only the columns.
      navigate("/");
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  };

  const addLog = async () => {
    const entry = logEntry.trim();
    if (!entry) return;
    setSaving(true);
    setError("");
    try {
      const r = await api.request("projects.log", { slug, body: { entry } });
      if (!r.ok) throw new Error(r.error || t("Failed"));
      const d = r.data;
      setLogEntry("");
      if (projectRef.current) show({ ...projectRef.current, log: d.log ?? projectRef.current.log });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      if (pendingRef.current === 0) setSaving(false);
    }
  };

  if (gone) return <EmptyState icon="folder_off">{t("Project not found")}</EmptyState>;
  if (!project) return <Loading />;

  const text = (key: TextKey): string => drafts[key] ?? project[key] ?? "";
  const dirty = TEXT_KEYS.some((key) => drafts[key] !== undefined && differs(key, drafts[key]!, project));
  const blurOnEnter = (e: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      e.currentTarget.blur();
    }
  };
  // A field of the side column: quiet until hovered, so the column reads as facts, not as a form.
  const QUIET = "h-8 border-transparent bg-transparent px-2 text-sm shadow-none hover:bg-surface-2 focus:bg-surface";

  return (
    // @container: the page folds to one column by its own width — it is also shown in the edit modal.
    <div className="chat-main project-page @container flex flex-col">
      <div className="mx-auto flex w-full max-w-[1120px] flex-none flex-col gap-5">
        <header className="flex flex-col gap-1.5">
          {/* In the modal the close button sits in this line's corner. */}
          <div className="flex min-h-7 items-center gap-2 text-sm text-fg-2 [.edit-modal_&]:pr-9">
            <Icon name="folder" className="ms-sm" />
            <span className="min-w-0 truncate font-mono text-xs" title={project.path}>
              {project.path}
            </span>
            {(saving || dirty) && <span className="flex-none text-xs">{saving ? t("Saving…") : t("Unsaved")}</span>}
            <span className="flex-1" />
            {confirmRemove ? (
              <>
                <Button size="sm" variant="danger" icon="delete" disabled={saving} onClick={() => void remove()} title={t("Move the project, its files and log to the trash; #/trash puts it back")}>
                  {t("Confirm delete")}
                </Button>
                <Button size="sm" variant="quiet" onClick={() => setConfirmRemove(false)}>
                  {t("Cancel")}
                </Button>
              </>
            ) : (
              <IconButton icon="delete" label={t("Delete project")} size="sm" disabled={saving} onClick={() => setConfirmRemove(true)} />
            )}
          </div>
          {/* The page's heading for a screen reader; the title to look at is the field under it. */}
          <h1 className="sr-only">{project.title}</h1>
          {/* A textarea, so a long title wraps instead of running out of the column. */}
          <textarea
            rows={1}
            value={text("title")}
            aria-label={t("Title")}
            className="block w-full resize-none border-0 bg-transparent p-0 font-[inherit] text-2xl leading-tight font-semibold text-fg shadow-none outline-none focus:shadow-none focus:outline-none focus-visible:outline-none [field-sizing:content]"
            onChange={(e) => type("title", e.target.value.replace(/\n/g, " "))}
            onBlur={() => void leave("title")}
            onKeyDown={blurOnEnter}
          />
          {/* -mx-2: the quiet field's text starts where the title does. */}
          <div className="-mx-2">
            <TextField
              value={text("goal")}
              aria-label={t("Goal")}
              placeholder={t("What the project is for")}
              className="h-8 border-transparent bg-transparent px-2 text-base text-fg-2 shadow-none hover:bg-surface-2 focus:bg-surface focus:text-fg"
              onChange={(e) => type("goal", e.target.value)}
              onBlur={() => void leave("goal")}
              onKeyDown={blurOnEnter}
            />
          </div>
        </header>
        {project.configError && <Notice tone="bad">project.yml: {project.configError}</Notice>}
        {error && <Notice tone="bad">{error}</Notice>}

        <div className="grid grid-cols-1 items-start gap-x-8 gap-y-6 @[880px]:grid-cols-[minmax(0,1fr)_280px]">
          <div className="flex min-w-0 flex-col gap-6">
            <section className="flex flex-col gap-2">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <h3 className="m-0 text-sm font-semibold text-fg">{t("Brief")}</h3>
                <span className="text-xs text-fg-2">{t("brief.md — what done looks like, constraints, stakeholders")}</span>
              </div>
              <TextArea rows={10} className="resize-y font-mono text-sm" value={text("brief")} aria-label={t("Brief")} onChange={(e) => type("brief", e.target.value)} onBlur={() => void leave("brief")} />
            </section>

            <section className="flex flex-col gap-2">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <h3 className="m-0 text-sm font-semibold text-fg">{t("State@@of the project")}</h3>
                <span className="text-xs text-fg-2">{t("state.md — current state, rewritten at the end of a session")}</span>
              </div>
              <TextArea rows={6} className="resize-y font-mono text-sm" value={text("state")} aria-label={t("State@@of the project")} onChange={(e) => type("state", e.target.value)} onBlur={() => void leave("state")} />
            </section>

            <RecordsPanel records={project.records} saving={saving} onSave={(records) => save({ records })} />

            <section className="flex flex-col gap-2">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <h3 className="m-0 text-sm font-semibold text-fg">{t("Links")}</h3>
                <span className="text-xs text-fg-2">{t("By name; a target that is missing in this workspace is marked")}</span>
              </div>
              <div className="overflow-hidden rounded-card border border-line bg-surface">
                <PanelRows>
                  {LINKS.filter((l) => !(l.kind === "contacts" || l.kind === "places" || l.kind === "events") || features[l.kind]).map((l) => (
                    <LinkRow
                      key={l.kind}
                      kind={l.kind}
                      label={l.label}
                      icon={l.icon}
                      href={l.href}
                      links={project.links[l.kind]}
                      saving={saving}
                      onChange={(target, remove) => void linkChange(slug, l.kind, target, remove, (p) => { show(p); void onChanged(); }, setError)}
                    />
                  ))}
                  {features.boards && <BoardLinkRow project={slug} saving={saving} onError={setError} />}
                </PanelRows>
              </div>
            </section>

            <section className="flex flex-col gap-2">
              <h3 className="m-0 text-sm font-semibold text-fg">{t("Log")}</h3>
              <div className="flex items-center gap-2">
                <TextField
                  value={logEntry}
                  aria-label={t("Log entry")}
                  placeholder={t("Add an entry — a decision, a milestone…")}
                  onChange={(e) => setLogEntry(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void addLog();
                    }
                  }}
                />
                <Button icon="add" disabled={saving || !logEntry.trim()} onClick={() => void addLog()}>
                  {t("Log@@verb")}
                </Button>
              </div>
              <div
                className="md-body h-auto overflow-visible pt-1 text-sm [&_h1]:hidden [&_h2]:mt-3 [&_h2]:mb-1 [&_h2]:text-xs [&_ul]:m-0 [&_ul]:pl-[18px]"
                dangerouslySetInnerHTML={asHtml(safeHtml(marked.parse(project.log || t("_no entries yet_"), { async: false }) as string))}
              />
            </section>
          </div>

          {/* The facts: beside the project on a wide page, right under the goal on a narrow one. */}
          <aside className="order-first flex min-w-0 flex-col gap-2 @[880px]:order-none" aria-label={t("Details")}>
            <dl className="m-0 grid grid-cols-[76px_minmax(0,1fr)] items-center gap-x-2 gap-y-1 text-sm @min-[520px]:@max-[879px]:grid-cols-[76px_minmax(0,1fr)_76px_minmax(0,1fr)]">
              <dt className="text-fg-2">{t("Status")}</dt>
              <dd className="m-0">
                <Select value={project.status} aria-label={t("Status")} className={QUIET} onChange={(e) => set({ status: e.target.value as ProjectStatus })}>
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>{STATUS_LABEL[s] ?? s}</option>
                  ))}
                </Select>
              </dd>
              <dt className="text-fg-2">{t("Harness")}</dt>
              <dd className="m-0">
                <Select value={project.harness} aria-label={t("Harness")} className={QUIET} onChange={(e) => set({ harness: e.target.value as ChatAgentId })}>
                  {HARNESSES.map((h) => (
                    <option key={h.id} value={h.id}>{h.label}</option>
                  ))}
                </Select>
              </dd>
              <dt className="text-fg-2">{t("Model")}</dt>
              <dd className="m-0">
                <TextField
                  value={text("model")}
                  aria-label={t("Model")}
                  placeholder={t("Harness default")}
                  title={t("e.g. sonnet, gpt-5.6-sol — empty for the harness default")}
                  className={QUIET}
                  onChange={(e) => type("model", e.target.value)}
                  onBlur={() => void leave("model")}
                  onKeyDown={blurOnEnter}
                />
              </dd>
              <dt className="text-fg-2">{t("Effort")}</dt>
              <dd className="m-0">
                <Select value={project.effort ?? ""} aria-label={t("Effort")} className={QUIET} onChange={(e) => set({ effort: e.target.value })}>
                  {EFFORTS.map((ef) => (
                    <option key={ef} value={ef}>{ef || t("Default")}</option>
                  ))}
                </Select>
              </dd>
            </dl>
            <span className="px-2 text-xs text-fg-2">{t("Harness, model and effort: what every chat in this project runs on")}</span>
          </aside>
        </div>
      </div>
    </div>
  );
}

async function linkChange(
  slug: string,
  kind: LinkKind,
  target: string,
  remove: boolean,
  onOk: (p: ProjectDetail) => void,
  onError: (msg: string) => void
): Promise<void> {
  try {
    const r = await api.request("projects.link", { slug, body: { kind, target, remove } });
    if (!r.ok) throw new Error(failure(r));
    onOk(r.data);
  } catch (err) {
    onError((err as Error).message);
  }
}
