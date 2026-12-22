import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, failure, useApi } from "./api";
import { fmtAgo, Icon, Link, navigate } from "./shared";
import { Button, cn, EmptyState, Field, FieldRow, FormStack, Hint, ListRow, Page, Panel, Select, SideHead, SideList, SideNote, TextArea, TextField, Title, Loading } from "./ui";
import { Thumb, useDeckCss } from "./deck-stage";
import { keptInTab } from "./storage";
import { PresentMode } from "./deck-present";
import { DeckEditor, briefKey, isHidden } from "./deck-editor";
import { enc, DeckAt, deckHref, queryOf, assetOf } from "./deck-shared";
import { t, tn, tr } from "./i18n";

/**
 * Presentations in the browser. The list is the side column; a deck opens
 * on the whole page as the editor: the bar (slide, text, picture, chart,
 * table, shapes, HTML, embed, the theme's pieces; zoom, grid, undo; format,
 * design, chat; present, downloads), the slides as a numbered strip, and
 * the slide itself — live HTML in the template's theme, the same that
 * present mode, the PDF and the PNGs show — edited where it stands
 * (deck-stage.tsx). An agent works beside it in a docked chat and the
 * slide follows its edits. deck.md stays the truth.
 *
 * Routes: #/presentations, #/presentations/new, #/presentations/<name>,
 * #/presentations/<name>/present[/<n>], …/presenter[/<n>] (with notes),
 * and the same under #/projects/<slug>/.
 */

/* ---------- the list ---------- */

export function PresentationsScreen({ seg, project }: { seg: string[]; project?: string }) {
  const name = seg[0] && seg[0] !== "new" ? decodeURIComponent(seg[0]) : undefined;
  const creating = seg[0] === "new";
  const presenting = seg[1] === "present" || seg[1] === "presenter";
  const data = useApi("presentations.list", project ? { query: { project } } : {}, { interval: 10_000 });
  const decks = data?.presentations ?? [];
  const base = project ? `/projects/${enc(project)}/presentations` : "/presentations";
  const at = (n: string): DeckAt => ({ ...(project ? { project } : {}), name: n });
  // `presentation:<name>` links to #/presentations/<name>; a project's deck of that name opens where it lives.
  const lookElsewhere = !project && !!name && !!data?.enabled && !decks.some((d) => d.name === name);
  const all = useApi("presentations.list", lookElsewhere ? { query: { all: "1" } } : null, { interval: 60_000 });
  const elsewhere = lookElsewhere ? all?.presentations.find((d) => d.name === name && d.project) : undefined;
  const rest = seg.slice(1).map((x) => `/${x}`).join("");
  useEffect(() => {
    if (elsewhere?.project) navigate(`/projects/${enc(elsewhere.project)}/presentations/${enc(elsewhere.name)}${rest}`, { replace: true });
  }, [elsewhere?.project, elsewhere?.name, rest]);
  if (elsewhere) return <EmptyState icon="slideshow">{t("Opening the deck…")}</EmptyState>;

  if (name && presenting) return <PresentMode key={`${project ?? ""}/${name}`} {...at(name)} presenter={seg[1] === "presenter"} start={Number(seg[2]) || 1} />;
  // An open deck is in focus mode: the editor with its chat beside it, the list of decks one step back.
  if (name && data?.enabled && !data.error) return <DeckEditor key={`${project ?? ""}/${name}`} {...at(name)} />;

  let main: ReactNode;
  if (data && !data.enabled)
    main = (
      <EmptyState icon="slideshow">
        {data.error && !/are off/.test(data.error) ? (
          <span className="text-bad">{data.error}</span>
        ) : (
          tr("Presentations are off. Turn them on in <1>settings</1> or add a <2>presentations:</2> block to kraftwerk.yml.", null, <a href="#/settings" />, <code />)
        )}
      </EmptyState>
    );
  else if (!data) main = <Loading />;
  else if (data.error)
    main = (
      <EmptyState icon="slideshow">
        <span className="text-bad">{data.error}</span>
      </EmptyState>
    );
  else if (creating) main = <NewDeck root={data.root} project={project} />;
  else
    main = (
      <EmptyState
        icon="slideshow"
        action={
          <Button variant="primary" icon="add" href={`${base}/new`}>
            {t("New presentation")}
          </Button>
        }
      >
        {project ? t("The project's slide decks: each a folder with a deck.md and its pictures.") : t("Workspace presentations: decks that belong to no project. A project's decks live with the project.")}
      </EmptyState>
    );

  return (
    <div className="runs-screen">
      <aside className="runs-side">
        <SideHead
          title={project ? `${project} · ${t("presentations")}` : t("Presentations")}
          count={data?.enabled ? decks.length : undefined}
          action={
            data?.enabled && (
              <Button size="sm" variant="quiet" icon="add" href={`${base}/new`}>
                {t("New")}
              </Button>
            )
          }
        />
        <SideList label={t("Presentations")}>
          {decks.map((d) => (
            <ListRow
              key={d.name}
              href={deckHref(at(d.name))}
              active={d.name === name}
              size="sm"
              leading={<Icon name="slideshow" className="ms-sm" />}
              title={d.title}
              sub={d.error ? t("Unreadable deck.md") : `${tn(d.slides, "{n} slide", "{n} slides")} · ${d.template}`}
              subTone={d.error ? "bad" : "plain"}
              meta={d.updatedAt && <span title={d.updatedAt}>{fmtAgo(d.updatedAt)}</span>}
            />
          ))}
          {data && !data.enabled && <SideNote>{data.error}</SideNote>}
          {data?.enabled && decks.length === 0 && <SideNote>{project ? t("No presentations yet") : t("No workspace presentations yet")}</SideNote>}
        </SideList>
      </aside>
      <div className="runs-main">{main}</div>
    </div>
  );
}

function NewDeck({ root, project }: { root?: string; project?: string }) {
  const templates = useApi("presentations.templates", {}, { interval: 60_000 });
  const [title, setTitle] = useState("");
  const [template, setTemplate] = useState("default");
  const [brief, setBrief] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  /** Text files (notes, a doc exported as markdown, a CSV) go into the brief as they are. */
  const addFiles = async (files: FileList | null) => {
    for (const f of [...(files ?? [])]) {
      if (f.size > 400_000 || !/^text\/|json|csv|xml|markdown/.test(f.type || "text/plain") && !/\.(md|txt|csv|json|html?|ya?ml)$/i.test(f.name)) {
        setError(t("{name}: only text files (md, txt, csv, json, html, yaml) up to 400 KB go into the brief", { name: f.name }));
        continue;
      }
      const text = await f.text();
      setBrief((b) => `${b.trim() ? `${b.trim()}\n\n` : ""}--- ${f.name} ---\n${text.trim()}\n`);
      if (!title.trim()) setTitle(f.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " "));
    }
  };
  const create = async () => {
    const name = title.trim();
    if (!name || busy) return;
    setBusy(true);
    setError("");
    const r = await api.request("presentations.create", { body: { title: name, template, ...(project ? { project } : {}) } });
    setBusy(false);
    if (!r.ok) return setError(failure(r));
    const at: DeckAt = { ...(project ? { project } : {}), name: r.data.name };
    // The editor hands the brief to an agent once it has the deck open (and forgets it, so a reload does not send it twice).
    if (brief.trim())
      keptInTab.set(briefKey(at), brief.trim());
    navigate(deckHref(at), { replace: true });
  };
  return (
    <Page>
      <div className="flex items-center gap-3">
        <Icon name="slideshow" className="text-[26px] text-fg-2" />
        <Title>{t("New presentation")}</Title>
      </div>
      <Panel>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <FormStack className="max-w-[680px]">
            <Field label={t("Title")}>
              <TextField value={title} aria-label={t("Presentation title")} autoFocus placeholder={t("e.g. Quarterly review")} onChange={(e) => setTitle(e.target.value)} />
            </Field>
            <Field label={t("Template")}>
              <Select value={template} aria-label={t("Template")} onChange={(e) => setTemplate(e.target.value)}>
                {(templates?.templates ?? [{ slug: "default", name: "Default", layouts: [] }]).map((tp) => (
                  <option key={tp.slug} value={tp.slug} disabled={"error" in tp && !!tp.error}>
                    {tp.name} ({tp.slug}
                    {"layouts" in tp && tp.layouts.length ? `, ${t("{n} layouts", { n: tp.layouts.length })}` : ""})
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t("What it is about (optional)")}>
              <div className="flex flex-col gap-1.5">
                <TextArea value={brief} aria-label={t("Brief")} rows={6} placeholder={t("Who it is for, what it should get across, the points, numbers and sources — or drop notes here.\nAn agent writes the outline and the slides in the theme while you watch.")} onChange={(e) => setBrief(e.target.value)} onDragOver={(e) => e.preventDefault()} onDrop={(e) => (e.preventDefault(), void addFiles(e.dataTransfer.files))} />
                <label className="flex w-fit cursor-pointer items-center gap-1 text-xs text-fg-2 hover:text-fg">
                  <Icon name="attach_file" className="ms-sm" />
                  {t("Add notes from text files")}
                  <input type="file" multiple accept={".md,.txt,.csv,.json,.html,.htm,.yml,.yaml,text/\u002a"} aria-label={t("Notes files")} className="hidden" onChange={(e) => void addFiles(e.target.files)} />
                </label>
              </div>
            </Field>
            <FieldRow>
              <Button variant="primary" type="submit" icon={brief.trim() ? "auto_awesome" : "add"} busy={busy} disabled={!title.trim() || busy}>
                {brief.trim() ? t("Create with an agent") : t("Create presentation")}
              </Button>
              <Button variant="quiet" href={project ? `/projects/${enc(project)}/presentations` : "/presentations"}>
                {t("Cancel")}
              </Button>
              {error && <span className="text-sm text-bad">{error}</span>}
            </FieldRow>
            <Hint>
              {project
                ? tr("One folder under the project's <1>presentations/</1> with deck.md and an assets/ folder for pictures; it starts with a title slide and one content slide.", null, <code />)
                : tr("One folder under <1/> with deck.md and an assets/ folder for pictures; it starts with a title slide and one content slide.", null, <code title={root}>{root ?? t("the presentations root")}</code>)}
            </Hint>
          </FormStack>
        </form>
      </Panel>
    </Page>
  );
}

/* ---------- glance ---------- */

/**
 * A deck at a glance, for a side column (the artifacts page's preview): its
 * slides one under the other at the column's width, hidden ones faint, each
 * opening the editor on that slide.
 */
export function DeckGlance({ project, name }: DeckAt) {
  const at: DeckAt = { project, name };
  const detail = useApi("presentations.get", { name, query: queryOf(project) }, { interval: 10_000 });
  const theme = detail?.theme;
  useDeckCss(theme ? [theme] : [], detail?.deck.css);
  const asset = useMemo(() => assetOf(at, detail?.updatedAt ?? ""), [name, project, detail?.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.floor(el.clientWidth)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const slides = detail?.deck.slides ?? [];
  const numbers = detail?.deck.numbers !== false;
  return (
    <div ref={box} className="deck-glance flex flex-col gap-3" aria-label={t("Slides")}>
      {!detail && <Loading />}
      {detail && slides.length === 0 && <EmptyState icon="slideshow">{t("No slides yet.")}</EmptyState>}
      {theme &&
        w > 0 &&
        slides.map((s, i) => (
          <Link
            key={i}
            href={deckHref(at)}
            className={cn("block overflow-hidden rounded-lg border border-line no-underline shadow-sm transition-shadow hover:shadow-md", isHidden(s) && "opacity-40")}
            title={t("Slide {n}", { n: i + 1 })}
            data-slide={i + 1}
          >
            <Thumb slide={s} theme={theme} asset={asset} width={w - 2} number={numbers ? { n: i + 1, of: slides.length } : undefined} />
          </Link>
        ))}
    </div>
  );
}
