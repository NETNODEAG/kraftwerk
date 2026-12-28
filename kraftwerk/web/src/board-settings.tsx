import { useEffect, useState } from "react";
import { api, failure, useApi } from "./api";
import { Icon, Link, navigate, useFeatures } from "./shared";
import { Button, Checkbox, EmptyState, Field, FieldRow, FormStack, Hint, IconButton, Notice, Page, Panel, Select, TextArea, TextField, PageHeader, Loading } from "./ui";
import type { BoardSummary } from "./types";
import { t, tr } from "./i18n";

import { BoardAt, queryOf, boardHref, enc } from "./board-shared";

/* ---------- board settings ---------- */

type ColumnRow = { slug: string; label: string; limit: string; review: boolean; done: boolean };

export function BoardSettings({ project, board }: BoardAt) {
  const at: BoardAt = { project, board };
  const query = queryOf(project);
  const agents = useApi("agents.list", {}, { interval: 30_000 });
  const features = useFeatures();
  const projectList = useApi("projects.list", !project && features.projects ? {} : null, { interval: 60_000 });
  const [loaded, setLoaded] = useState<BoardSummary | null>(null);
  const [linked, setLinked] = useState<string[]>([]);
  const [gone, setGone] = useState("");
  const [title, setTitle] = useState("");
  const [columns, setColumns] = useState<ColumnRow[]>([]);
  const [agent, setAgent] = useState("");
  const [staleAfter, setStaleAfter] = useState("");
  const [notes, setNotes] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    api.request("boards.get", { board, query }).then((r) => {
      if (!alive) return;
      if (!r.ok) return setGone(failure(r));
      const d = r.data;
      setLoaded(d);
      setTitle(d.title);
      setColumns(d.columns.map((c) => ({ slug: c.slug, label: c.label, limit: c.limit === undefined ? "" : String(c.limit), review: !!c.review, done: !!c.done })));
      setAgent(d.agent ?? "");
      setStaleAfter(d.staleAfter ?? "");
      setLinked(d.projects ?? []);
      setNotes(d.notes);
    }).catch((err: Error) => alive && setGone(err.message));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board, project]);

  const touch = () => {
    setDirty(true);
    setSaved(false);
    setError("");
  };
  const setCol = (i: number, patch: Partial<ColumnRow>) => {
    setColumns((cs) => cs.map((c, j) => (j === i ? { ...c, ...patch } : c)));
    touch();
  };
  const moveCol = (i: number, d: -1 | 1) => {
    setColumns((cs) => {
      const j = i + d;
      if (j < 0 || j >= cs.length) return cs;
      const next = [...cs];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
    touch();
  };
  const save = async () => {
    setSaving(true);
    setError("");
    const body = {
      title: title.trim(),
      columns: columns.map((c) => ({
        slug: c.slug.trim(),
        label: c.label.trim() || c.slug.trim(),
        ...(c.limit.trim() ? { limit: Number(c.limit) } : {}),
        ...(c.review ? { review: true } : {}),
        ...(c.done ? { done: true } : {}),
      })),
      agent: agent || null,
      staleAfter: staleAfter.trim() || null,
      ...(project ? {} : { projects: linked }),
      notes,
    };
    const r = await api.request("boards.save", { board, query, body });
    setSaving(false);
    if (!r.ok) return setError(failure(r));
    setLoaded(r.data);
    setDirty(false);
    setSaved(true);
  };

  if (gone) return <EmptyState icon="view_kanban">{gone}</EmptyState>;
  if (!loaded) return <Loading />;
  const team = (agents?.agents ?? []).filter((a) => !a.archived);
  const linkable = (projectList?.projects ?? []).filter((p) => p.status !== "archived" || linked.includes(p.slug));

  return (
    <div className="chat-main flex min-h-0 flex-col gap-3 overflow-y-auto">
      <Page className="animate-none">
        <PageHeader
          before={
          <Link href={boardHref(at)} className="inline-flex items-center gap-1 text-sm text-fg-2 no-underline hover:text-fg">
            <Icon name="arrow_back" className="ms-sm" /> {loaded.title}
          </Link>
          }
          title={t("Board settings")}
          actions={
            <>
          {error && <span className="text-sm text-bad">{error}</span>}
          {saved && !dirty && <span className="text-sm text-fg-2">{t("Saved")}</span>}
          <Button variant="primary" size="sm" icon="save" busy={saving} disabled={!dirty || saving || !title.trim() || columns.length === 0} onClick={() => void save()}>
            {t("Save")}
          </Button>
            </>
          }
        />
        {loaded.configError && <Notice tone="bad">{t("board.md: {error} — the values below are defaults; saving overwrites the file.", { error: loaded.configError })}</Notice>}

        <Panel title={t("Board")}>
          <FormStack className="max-w-[760px]">
            <Field label={t("Title")}>
              <TextField value={title} aria-label={t("Board title")} onChange={(e) => { setTitle(e.target.value); touch(); }} />
            </Field>
            {!loaded.cloud && <FieldRow>
              <Field label={t("Default agent")} hint={t("A task entering the pick column without an assignee goes to this agent, which is woken")} className="flex-1">
                <Select value={agent} aria-label={t("Default agent")} onChange={(e) => { setAgent(e.target.value); touch(); }}>
                  <option value="">{t("None")}</option>
                  {agent && !team.some((a) => a.slug === agent) && <option value={agent}>{agent}</option>}
                  {team.map((a) => (
                    <option key={a.slug} value={a.slug}>{a.emoji ? `${a.emoji} ` : ""}{a.name}</option>
                  ))}
                </Select>
              </Field>
              <Field label={t("Stale after@@task")} hint={t("A task in a work column with nothing logged for this long is marked stale (default 1d)")}>
                <TextField value={staleAfter} placeholder="1d" aria-label={t("Stale after@@task")} className="w-[120px]" onChange={(e) => { setStaleAfter(e.target.value); touch(); }} />
              </Field>
            </FieldRow>}
          </FormStack>
        </Panel>

        {!project && !loaded.cloud && features.projects && (
          <Panel title={t("Linked projects")}>
            <FormStack>
              {linkable.length === 0 ? (
                <Hint>{t("No projects yet.")}</Hint>
              ) : (
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  {linkable.map((p) => (
                    <Checkbox
                      key={p.slug}
                      checked={linked.includes(p.slug)}
                      onChange={(on) => {
                        setLinked((ls) => (on ? [...ls, p.slug] : ls.filter((s) => s !== p.slug)));
                        touch();
                      }}
                    >
                      {p.title}
                    </Checkbox>
                  ))}
                </div>
              )}
              <Hint>
                {t("The board stays a workspace board. Each linked project lists it with its own boards, shows it in its context column, and its chats are briefed with it.")}
              </Hint>
            </FormStack>
          </Panel>
        )}

        <Panel title={t("Columns")} actions={<Button size="sm" variant="quiet" icon="add" onClick={() => { setColumns((cs) => [...cs, { slug: "", label: "", limit: "", review: false, done: false }]); touch(); }}>{t("Column")}</Button>}>
          <div className="flex flex-col divide-y divide-line">
            {columns.map((c, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2 px-[18px] py-2" data-column-row={i}>
                <TextField value={c.slug} placeholder={t("Slug")} aria-label={t("Column {n} slug", { n: i + 1 })} className="h-8 w-[130px] font-mono text-xs" onChange={(e) => setCol(i, { slug: e.target.value })} />
                <TextField value={c.label} placeholder={t("Label")} aria-label={t("Column {n} label", { n: i + 1 })} className="h-8 w-[160px] text-sm" onChange={(e) => setCol(i, { label: e.target.value })} />
                <TextField value={c.limit} placeholder={t("Limit")} inputMode="numeric" aria-label={t("Column {n} limit", { n: i + 1 })} className="h-8 w-[70px] text-sm" onChange={(e) => setCol(i, { limit: e.target.value.replace(/\D/g, "") })} />
                <Checkbox checked={c.review} onChange={(on) => setCol(i, { review: on })} className="text-xs">{t("Review")}</Checkbox>
                <Checkbox checked={c.done} onChange={(on) => setCol(i, { done: on })} className="text-xs">{t("Done")}</Checkbox>
                <span className="flex-1" />
                <IconButton size="sm" icon="arrow_upward" label={t("Move column {name} up", { name: c.label || c.slug || i + 1 })} disabled={i === 0} onClick={() => moveCol(i, -1)} />
                <IconButton size="sm" icon="arrow_downward" label={t("Move column {name} down", { name: c.label || c.slug || i + 1 })} disabled={i === columns.length - 1} onClick={() => moveCol(i, 1)} />
                <IconButton size="sm" icon="close" label={t("Remove column {name}", { name: c.label || c.slug || i + 1 })} onClick={() => { setColumns((cs) => cs.filter((_, j) => j !== i)); touch(); }} />
              </div>
            ))}
          </div>
          <Hint className="px-[18px] py-3">
            {tr("In order, left to right. The first column is where drafts sit; agents pick from <1>todo</1> (else the second column); a <2>review</2> column waits for a human and counts as attention; a <3>done</3> column is finished work. Tasks in a removed column keep their status and show under \"No column\".", null, <code />, <b />, <b />)}
          </Hint>
        </Panel>

        {!loaded.cloud && <Panel title={t("Rules")}>
          <FormStack>
            <TextArea value={notes} aria-label={t("Rules")} rows={8} className="font-mono text-sm" placeholder={t("What the board is for and the rules agents follow — Markdown, the body of board.md")} onChange={(e) => { setNotes(e.target.value); touch(); }} />
            <Hint>
              {project
                ? tr("Everything here is <1>board.md</1> in <2/>: frontmatter (title, columns, agent, stale_after) and these rules as its body. The file can be edited by hand just as well.", null, <code />, <code title={loaded.path}>{loaded.path}</code>)
                : tr("Everything here is <1>board.md</1> in <2/>: frontmatter (title, columns, agent, stale_after, projects) and these rules as its body. The file can be edited by hand just as well.", null, <code />, <code title={loaded.path}>{loaded.path}</code>)}
            </Hint>
          </FormStack>
        </Panel>}
      </Page>
    </div>
  );
}

/* ---------- workspace boards ---------- */

/** #/boards, #/boards/new, #/boards/<board>, #/boards/<board>/settings, #/boards/<board>/<task>. */
/**
 * What lives under a board's address besides the board itself (`BoardPlace`, in the shell): the form for a new
 * one (…/new), a board's settings (…/<board>/settings), and a project's bare boards address, which opens its
 * tasks board (made on first use). All the boards are the rail's group, and the list filtered to them.
 */
export function BoardsScreen({ seg, project }: { seg: string[]; project?: string }) {
  const board = seg[0] && seg[0] !== "new" ? decodeURIComponent(seg[0]) : undefined;
  const creating = seg[0] === "new";
  const data = useApi("boards.list", project ? { query: { project } } : {}, { interval: 10_000 });
  const boards = data?.boards ?? [];
  /** A listed board where it lives: a project's own, or a workspace board linked to this project. */
  const where = (b: BoardSummary): BoardAt => ({ ...(b.project ? { project: b.project } : {}), board: b.board });
  const own = boards.filter((b) => b.project === project);
  const linkedHere = project ? boards.filter((b) => !b.project) : [];

  let main: React.ReactNode;
  // A cloud board: served like a local one, whether local boards are on or not.
  if (board?.startsWith("@") && !project) main = <BoardSettings key={`${board}/settings`} board={board} />;
  else if (creating) main = <NewBoard root={data?.root} project={project} cloudState={data && "cloud" in data ? data.cloud : undefined} />;
  else if (data && !data.enabled)
    main = (
      <EmptyState icon="view_kanban">
        {data.error && !/are off/.test(data.error) ? <span className="text-bad">{data.error}</span> : tr("Boards are off. Turn them on in <1>settings</1> or add a <2>boards:</2> block to kraftwerk.yml.", null, <a href="#/settings" />, <code />)}
      </EmptyState>
    );
  else if (!data) main = <Loading />;
  else if (data.error) main = <EmptyState icon="view_kanban"><span className="text-bad">{data.error}</span></EmptyState>;
  else if (board) main = <BoardSettings key={`${project ?? ""}/${board}/settings`} {...(project ? { project } : {})} board={board} />;
  else if (project) main = own.length === 0 && linkedHere.length === 0 ? <ProjectBoardsLanding slug={project} /> : <Redirect to={boardHref(where(own[0] ?? linkedHere[0]))} />;
  else main = <NewBoard root={data.root} />;

  // focus-page: one column at the window's width (shell.css).
  return (
    <div className="runs-screen focus-page" data-chat="closed">
      <div className="runs-main focus-main">{main}</div>
    </div>
  );
}

/**
 * Link a workspace board to this project, under the form for a new board of
 * the project's own: the workspace boards not linked yet, one pick adds the
 * project to the board's `projects:` and opens the board. Unlinking is in
 * the board's settings.
 */
function LinkBoard({ project }: { project: string }) {
  const workspace = useApi("boards.list", {}, { interval: 30_000 });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const free = (workspace?.boards ?? []).filter((b) => !b.projects?.includes(project));
  if (!workspace?.enabled || free.length === 0) return null;
  const linkTo = async (slug: string) => {
    const b = free.find((x) => x.board === slug);
    if (!b) return;
    setBusy(true);
    setError("");
    const r = await api.request("boards.save", { board: b.board, query: {}, body: { projects: [...(b.projects ?? []), project] } });
    setBusy(false);
    if (!r.ok) return setError(failure(r));
    navigate(boardHref({ board: b.board }));
  };
  return (
    <Panel title={t("Or use a workspace board")}>
      <FormStack className="max-w-[680px]">
        <Field label={t("Workspace board")} hint={t("A board that belongs to no project can be linked to several: it shows with this project's boards")}>
          <Select value="" disabled={busy} aria-label={t("Link a workspace board")} onChange={(e) => void linkTo(e.target.value)}>
            <option value="">{t("Link a workspace board…")}</option>
            {free.map((b) => (
              <option key={b.board} value={b.board}>{b.title}</option>
            ))}
          </Select>
        </Field>
        {error && <span className="text-sm text-bad">{error}</span>}
      </FormStack>
    </Panel>
  );
}

/** Go somewhere else as soon as this renders (a bare boards route that has a board to show). */
function Redirect({ to }: { to: string }) {
  useEffect(() => navigate(to, { replace: true }), [to]);
  return <EmptyState>{t("Opening the board…")}</EmptyState>;
}

function NewBoard({ root, project, cloudState }: { root?: string; project?: string; cloudState?: { local?: boolean; offline?: boolean; error?: string } }) {
  const [title, setTitle] = useState("");
  // Only a workspace board can live in the cloud; offered while the cloud answers.
  const cloudOk = !project && !!cloudState && !cloudState.error && !cloudState.local;
  const [where, setWhere] = useState<"local" | "cloud">("local");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const create = async () => {
    const name = title.trim();
    if (!name || busy) return;
    setBusy(true);
    setError("");
    const r = await api.request("boards.create", { body: { title: name, ...(project ? { project } : {}), ...(where === "cloud" ? { cloud: true } : {}) } });
    setBusy(false);
    if (!r.ok) return setError(failure(r));
    navigate(boardHref({ ...(project ? { project } : {}), board: r.data.board }), { replace: true });
  };
  return (
    <Page>
      <PageHeader icon="view_kanban" title={t("New board")} />
      <Panel>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <FormStack className="max-w-[680px]">
            <Field label={t("Title")}>
              <TextField value={title} aria-label={t("Board title")} autoFocus placeholder={t("e.g. Marketing")} onChange={(e) => setTitle(e.target.value)} />
            </Field>
            {!project && (
              <Field label={t("Where")}>
                <Select value={where} aria-label={t("Where the board lives")} onChange={(e) => setWhere(e.target.value as "local" | "cloud")}>
                  <option value="local">{t("This workspace's files — single player")}</option>
                  <option value="cloud" disabled={!cloudOk}>
                    {cloudOk
                      ? t("kraftwerk cloud — shared with everyone on the workspace")
                      : cloudState?.local
                        ? t("kraftwerk cloud — shared with everyone on the workspace (needs cloud mode)")
                        : cloudState?.offline
                          ? t("kraftwerk cloud — shared with everyone on the workspace (offline)")
                          : t("kraftwerk cloud — shared with everyone on the workspace (not available)")}
                  </option>
                </Select>
                {cloudState?.local && (
                  <Hint className="mt-1.5">
                    <Icon name="cloud" className="ms-sm align-[-3px] text-accent" />{" "}
                    {tr("Want to share a board with others? Cloud boards need the workspace in cloud mode — <1>switch to cloud</1>.", null, <a href="#/settings/cloud" className="text-link" />)}
                  </Hint>
                )}
              </Field>
            )}
            <FieldRow>
              <Button variant="primary" type="submit" icon="add" busy={busy} disabled={!title.trim() || busy}>
                {t("Create board")}
              </Button>
              <Button variant="quiet" href={project ? `/projects/${enc(project)}/boards` : "/boards"}>{t("Cancel")}</Button>
              {error && <span className="text-sm text-bad">{error}</span>}
            </FieldRow>
            <Hint>
              {where === "cloud"
                ? t("Kept in kraftwerk cloud, not in this workspace's files: everyone on the workspace sees and edits it, here or in the cloud's web app. Tasks go to people on the workspace or to agents.")
                : project
                  ? tr("One folder under the project's <1>boards/</1> with board.md and a tasks/ folder; the columns start as Draft, Todo, In progress, Review, Done and are changed in the board's settings.", null, <code />)
                  : tr("One folder under <1/> with board.md and a tasks/ folder; the columns start as Draft, Todo, In progress, Review, Done and are changed in the board's settings.", null, <code title={root}>{root ?? t("the boards root")}</code>)}
            </Hint>
          </FormStack>
        </form>
      </Panel>
      {project && <LinkBoard project={project} />}
    </Page>
  );
}

/** A project's bare #/projects/<slug>/boards: the default board, created on first use, then its page. */
export function ProjectBoardsLanding({ slug }: { slug: string }) {
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    api.request("boards.ensure", { body: { project: slug } }).then((r) => {
      if (!alive) return;
      if (r.ok) navigate(`/projects/${enc(slug)}/boards/${enc(r.data.board)}`, { replace: true });
      else setError(failure(r));
    }).catch((err: Error) => alive && setError(err.message));
    return () => {
      alive = false;
    };
  }, [slug]);
  if (error)
    return (
      <EmptyState icon="view_kanban">
        <span className="text-bad">{error}</span>
      </EmptyState>
    );
  return <EmptyState>{t("Opening the board…")}</EmptyState>;
}
