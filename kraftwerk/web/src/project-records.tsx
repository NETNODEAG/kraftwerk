import { useCallback, useEffect, useState } from "react";
import type { BoardSummary, LinkState, SystemOfRecord } from "./types";
import { api, failure } from "./api";
import { Icon, Link } from "./shared";
import { Button, Field, FieldRow, FormStack, Hint, IconButton, Panel, PanelRow, PanelRows, Select, Tag, TextField } from "./ui";
import type { LinkKind, Option } from "./project-page";

import { kindLabel, RECORD_KINDS } from "./project-shared";
import { t } from "./i18n";

/** Fetch the workspace's candidates for one link kind, lazily when the picker opens. */
async function loadOptions(kind: LinkKind): Promise<Option[]> {
  switch (kind) {
    case "knowledge": {
      const d = await api.call("knowledge.list");
      return d.bundles.map((b) => ({ slug: b.name, hint: t("{n} concepts", { n: b.concepts }) }));
    }
    case "vibeables": {
      const d = await api.call("vibeables.list");
      return d.vibeables.map((v) => ({ slug: v.slug, hint: v.dev ? t("dev") : t("static") }));
    }
    case "repos": {
      const d = await api.call("repos.list");
      return d.repos.map((r) => ({ slug: r.slug, hint: r.branch }));
    }
    case "workflows": {
      const d = await api.call("workflows.list");
      return d.workflows.map((w) => ({ slug: w.slug, hint: w.description ?? w.name }));
    }
    case "agents": {
      const d = await api.call("agents.list");
      return d.agents.filter((a) => !a.archived).map((a) => ({ slug: a.slug, hint: `${a.emoji} ${a.name}` }));
    }
    case "contacts": {
      const d = await api.call("contacts.list");
      return d.items.map((c) => ({ slug: c.slug, hint: [c.role, c.org].filter(Boolean).join(", ") || undefined }));
    }
    case "places": {
      const d = await api.call("places.list");
      return d.items.map((p) => ({ slug: p.slug, hint: p.address }));
    }
    case "events": {
      const d = await api.call("events.list");
      return d.items.map((e) => ({ slug: e.slug, hint: e.start }));
    }
  }
}

export function LinkRow({
  kind,
  label,
  icon,
  href,
  links,
  saving,
  onChange,
  load,
}: {
  kind: LinkKind | "boards";
  label: string;
  icon: string;
  href?: (slug: string) => string;
  links: LinkState[];
  saving: boolean;
  onChange: (target: string, remove: boolean) => void;
  /** Where the picker's candidates come from when the kind is not one of project.yml's lists. */
  load?: () => Promise<Option[]>;
}) {
  const [adding, setAdding] = useState(false);
  const [options, setOptions] = useState<Option[] | null>(null);
  const [pick, setPick] = useState("");

  useEffect(() => {
    if (!adding || options) return;
    let alive = true;
    (load ? load() : loadOptions(kind as LinkKind))
      .then((o) => alive && setOptions(o))
      .catch(() => alive && setOptions([]));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adding, options, kind]);

  const linked = new Set(links.map((l) => l.slug));
  const free = (options ?? []).filter((o) => !linked.has(o.slug));

  return (
    <PanelRow
      icon={icon}
      title={label}
      data-link-kind={kind}
      action={
        !adding && (
          <Button size="sm" icon="add" onClick={() => setAdding(true)}>
            {t("Link@@verb")}
          </Button>
        )
      }
    >
        {links.length === 0 && !adding && <span className="text-xs text-fg-2">{t("None linked")}</span>}
        {links.length > 0 && (
          <span className="flex flex-wrap gap-1.5">
            {links.map((l) => (
              <Tag key={l.slug} tone={l.found ? "neutral" : "bad"} title={l.found ? l.label : t("Configured but not found in this workspace")}>
                {href && l.found ? (
                  <Link href={href(l.slug)} className="text-inherit no-underline hover:underline">
                    {l.slug}
                  </Link>
                ) : (
                  l.slug
                )}
                {!l.found && ` · ${t("not found")}`}
                <button
                  type="button"
                  className="-mr-1 ml-1 inline-grid size-4 cursor-pointer place-items-center rounded-full border-0 bg-transparent p-0 text-inherit opacity-70 hover:bg-surface hover:opacity-100 disabled:cursor-default [&_.ms]:text-[13px]"
                  aria-label={t("Unlink {slug}", { slug: l.slug })}
                  disabled={saving}
                  onClick={() => onChange(l.slug, true)}
                >
                  <Icon name="close" />
                </button>
              </Tag>
            ))}
          </span>
        )}
        {adding && (
          <span className="mt-1.5 flex flex-wrap items-center gap-2">
            {options === null ? (
              <span className="text-xs text-fg-2">{t("Loading…")}</span>
            ) : (
              <>
                <Select className="w-auto max-w-full min-w-48 flex-1" aria-label={t("Link {label}", { label })} value={pick} onChange={(e) => setPick(e.target.value)}>
                  <option value="">{free.length ? t("Pick {label}…", { label }) : t("Nothing to link")}</option>
                  {free.map((o) => (
                    <option key={o.slug} value={o.slug}>
                      {o.slug}{o.hint ? ` — ${o.hint}` : ""}
                    </option>
                  ))}
                </Select>
                <Button
                  disabled={saving || !pick}
                  onClick={() => {
                    onChange(pick, false);
                    setPick("");
                    setOptions(null);
                    setAdding(false);
                  }}
                >
                  {t("Link@@verb")}
                </Button>
                <Button variant="quiet" onClick={() => setAdding(false)}>
                  {t("Cancel")}
                </Button>
              </>
            )}
          </span>
        )}
    </PanelRow>
  );
}

/**
 * The workspace boards linked to the project, among its other links. The
 * link is kept on the board (its board.md `projects:`), not in project.yml:
 * the board stays where it is and the project lists it with its own. Only
 * workspace boards link — a board of the cloud or of another project does not.
 */
export function BoardLinkRow({ project, saving, onError }: { project: string; saving: boolean; onError: (message: string) => void }) {
  const [boards, setBoards] = useState<BoardSummary[] | null>(null);
  const [busy, setBusy] = useState(false);
  const workspaceBoards = useCallback(async () => (await api.call("boards.list", {})).boards.filter((b) => !b.cloud && !b.project), []);
  useEffect(() => {
    let alive = true;
    workspaceBoards()
      .then((b) => alive && setBoards(b))
      .catch(() => alive && setBoards([]));
    return () => {
      alive = false;
    };
  }, [project, workspaceBoards]);

  const change = async (board: string, remove: boolean) => {
    setBusy(true);
    try {
      // The board as it is now: its list of projects may have changed since this page loaded.
      const b = (await workspaceBoards()).find((x) => x.board === board);
      if (!b) throw new Error(t("No workspace board \"{board}\"", { board }));
      const projects = remove ? (b.projects ?? []).filter((p) => p !== project) : [...new Set([...(b.projects ?? []), project])];
      const r = await api.request("boards.save", { board, query: {}, body: { projects } });
      if (!r.ok) throw new Error(failure(r));
      setBoards(await workspaceBoards());
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <LinkRow
      kind="boards"
      label={t("Boards")}
      icon="view_kanban"
      href={(s) => `/boards/${encodeURIComponent(s)}`}
      links={(boards ?? []).filter((b) => b.projects?.includes(project)).map((b) => ({ slug: b.board, found: true, label: b.title }))}
      saving={saving || busy}
      onChange={(target, remove) => void change(target, remove)}
      load={async () => (await workspaceBoards()).map((b) => ({ slug: b.board, hint: b.title }))}
    />
  );
}

/* ---------- systems of record ---------- */

const EMPTY_RECORD: SystemOfRecord = { kind: "url" };

export function RecordsPanel({ records, saving, onSave }: { records: SystemOfRecord[]; saving: boolean; onSave: (records: SystemOfRecord[]) => Promise<void> }) {
  const [draft, setDraft] = useState<SystemOfRecord | null>(null);
  const [customKind, setCustomKind] = useState(false);

  const set = (patch: Partial<SystemOfRecord>) => setDraft((d) => ({ ...(d ?? EMPTY_RECORD), ...patch }));
  const clean = (r: SystemOfRecord): SystemOfRecord => {
    const out: SystemOfRecord = { kind: r.kind.trim().toLowerCase() || "url" };
    for (const k of ["title", "url", "workspace", "note"] as const) {
      const v = (r[k] ?? "").trim();
      if (v) out[k] = v;
    }
    return out;
  };

  return (
    <Panel
      title={t("Systems of record")}
      className="flex-none"
      actions={
        <>
          <span className="text-xs text-fg-2">{t("Where the truth is managed outside kraftwerk — context for the agent, not a credential")}</span>
          {!draft && (
            <Button size="sm" icon="add" onClick={() => setDraft({ ...EMPTY_RECORD })}>
              {t("Add")}
            </Button>
          )}
        </>
      }
    >
      <PanelRows>
        {records.map((r, i) => (
          <PanelRow
            key={i}
            data-record-kind={r.kind}
            icon="database"
            title={
              <>
                {kindLabel(r.kind)}
                {r.title && <span className="text-xs font-normal text-fg-2">{r.title}</span>}
                {r.workspace && <Tag>{t("workspace {workspace}", { workspace: r.workspace })}</Tag>}
              </>
            }
            action={<IconButton icon="close" size="sm" label={t("Remove record {name}", { name: r.title ?? r.kind })} disabled={saving} onClick={() => void onSave(records.filter((_, j) => j !== i))} />}
          >
              {(r.url || r.note) && (
                <span className="text-xs leading-normal text-fg-2">
                  {r.url && <a href={r.url} target="_blank" rel="noreferrer">{r.url}</a>}
                  {r.url && r.note && " — "}
                  {r.note}
                </span>
              )}
          </PanelRow>
        ))}
        {records.length === 0 && !draft && <Hint className="px-[18px] py-3">{t("None yet — e.g. a my.netnode.ch workspace, a Google Drive folder, a board")}</Hint>}
        {draft && (
          <FormStack className="max-w-[680px]">
            <FieldRow>
              <Field label={t("Kind")}>
                {customKind ? (
                  <TextField value={draft.kind} aria-label={t("Record kind")} placeholder={t("e.g. jira")} onChange={(e) => set({ kind: e.target.value })} />
                ) : (
                  <Select
                    value={draft.kind}
                    aria-label={t("Record kind")}
                    onChange={(e) => {
                      if (e.target.value === "__other") {
                        setCustomKind(true);
                        set({ kind: "" });
                      } else set({ kind: e.target.value });
                    }}
                  >
                    {Object.entries(RECORD_KINDS).map(([k, l]) => (
                      <option key={k} value={k}>{l}</option>
                    ))}
                    <option value="__other">{t("Other…")}</option>
                  </Select>
                )}
              </Field>
              <Field label={t("Title")} className="flex-1">
                <TextField value={draft.title ?? ""} aria-label={t("Record title")} placeholder={t("e.g. Contracts folder")} onChange={(e) => set({ title: e.target.value })} />
              </Field>
              <Field label={t("Workspace / id")}>
                <TextField value={draft.workspace ?? ""} aria-label={t("Record workspace")} placeholder={t("e.g. 22")} onChange={(e) => set({ workspace: e.target.value })} />
              </Field>
            </FieldRow>
            <Field label={t("Url")}>
              <TextField value={draft.url ?? ""} aria-label={t("Record url")} placeholder="https://…" onChange={(e) => set({ url: e.target.value })} />
            </Field>
            <FieldRow>
              <Field label={t("Note — what lives there and how it is usually reached")} className="flex-1">
                <TextField value={draft.note ?? ""} aria-label={t("Record note")} placeholder={t("e.g. tickets and roadmap; the my CLI")} onChange={(e) => set({ note: e.target.value })} />
              </Field>
              <Button
                disabled={saving || !draft.kind.trim()}
                onClick={async () => {
                  await onSave([...records, clean(draft)]);
                  setDraft(null);
                  setCustomKind(false);
                }}
              >
                {t("Add record")}
              </Button>
              <Button variant="quiet" onClick={() => { setDraft(null); setCustomKind(false); }}>
                {t("Cancel")}
              </Button>
            </FieldRow>
          </FormStack>
        )}
      </PanelRows>
    </Panel>
  );
}
