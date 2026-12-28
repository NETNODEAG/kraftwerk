import { asHtml, NO_HTML, safeHtml } from "./safe-html";
import { marked } from "marked";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { api, failure, useApi } from "./api";

import { linkRefs } from "./refs";
import { fmtAgo, Icon, Link, navigate } from "./shared";
import { FocusPage, useFocused } from "./focus-page";
import { ThingTitle } from "./thing-title";
import { PlaceCrumb } from "./place-crumb";
import { Button, buttonClass, cn, Dot, EmptyState, Field, FieldRow, FormStack, Hint, ListRow, Notice, Page, PageHeader, PaneHead, Panel, SearchField, SideHead, SideList, SideNote, SideSearch, Tag, TextArea, TextField, Loading } from "./ui";
import type { EntityBase, EntityDetail, EntitiesView, LinkState, SystemOfRecord } from "./types";
import { RecordsPanel } from "./project-records";
import { t, tr } from "./i18n";

/**
 * Contacts, places and events (#/contacts, #/places, #/events): the
 * workspace's records of who, where and when, one Markdown file each
 * (src/core/entities.ts). One screen for the three kinds, configured by
 * the kind's fields: the list beside the open entry, its fields edited in
 * place, references to other entries with their state, the notes as
 * Markdown, the systems of record. Shown only when kraftwerk.yml turns the
 * kind on.
 */

export type EntityKind = "contacts" | "places" | "events";

interface FieldSpec {
  name: string;
  label: string;
  type: "text" | "email" | "url" | "number" | "date" | "ref" | "refs";
  /** For ref/refs: the pages the slugs link to. */
  refKind?: EntityKind | "projects";
  required?: boolean;
  hint: string;
}

interface KindSpec {
  singular: string;
  icon: string;
  /** The kind's texts, each a whole sentence (German and French build them their own way). */
  text: {
    /** The kind's name, as a list's title. */
    plural: string;
    newOne: string;
    create: string;
    find: string;
    findLabel: string;
    none: string;
    /** "contact anna-meier": the region's name. */
    one: (slug: string) => string;
    titleLabel: string;
    empty: string;
    intro: ReactNode;
    newSub: string;
  };
  /** The same fields as the server's definition, in its order (src/core/entities.ts). */
  fields: FieldSpec[];
  /** The one line under the title in the list. */
  describe(e: Entity): string;
}

/** An entry of any kind: the shared fields plus the kind's own by name. */
type Entity = EntityDetail<EntityBase> & Record<string, unknown>;
type Summary = EntitiesView<EntityBase>["items"][number] & Record<string, unknown>;

const str = (v: unknown): string => (v === undefined || v === null ? "" : String(v));

export const KINDS: Record<EntityKind, KindSpec> = {
  contacts: {
    singular: "contact",
    icon: "person",
    text: {
      plural: t("Contacts"),
      newOne: t("New contact"),
      create: t("Create contact"),
      find: t("Find a contact…"),
      findLabel: t("Find a contact"),
      none: t("No contacts yet"),
      one: (slug) => t("Contact {slug}", { slug }),
      titleLabel: t("Contact title"),
      empty: t("Say what to do with this contact: “add what we agreed on the phone”, “draft a mail to them”."),
      intro: tr("Contacts: people and organisations the workspace works with. One Markdown file each under the contacts root; reference one anywhere as <1/>.", null, <code>contact:&lt;slug&gt;</code>),
      newSub: t("A Markdown file under the contacts root; the file name derives from the title"),
    },
    fields: [
      { name: "role", label: t("Role"), type: "text", hint: t("What they do (CTO, project lead)") },
      { name: "org", label: t("Organisation"), type: "text", hint: t("Company or organisation") },
      { name: "email", label: t("Email"), type: "email", hint: t("Email address") },
      { name: "phone", label: t("Phone"), type: "text", hint: t("Phone number") },
      { name: "place", label: t("Place"), type: "ref", refKind: "places", hint: t("Slug of the place they are usually at") },
      { name: "url", label: t("Website"), type: "url", hint: "https://…" },
    ],
    describe: (e) => [str(e.role), str(e.org)].filter(Boolean).join(", "),
  },
  places: {
    singular: "place",
    icon: "location_on",
    text: {
      plural: t("Places"),
      newOne: t("New place"),
      create: t("Create place"),
      find: t("Find a place…"),
      findLabel: t("Find a place"),
      none: t("No places yet"),
      one: (slug) => t("Place {slug}", { slug }),
      titleLabel: t("Place title"),
      empty: t("Say what to do with this place: “add what we agreed on the phone”, “draft a mail to them”."),
      intro: tr("Places: addresses and points of interest. One Markdown file each under the places root; reference one anywhere as <1/>.", null, <code>place:&lt;slug&gt;</code>),
      newSub: t("A Markdown file under the places root; the file name derives from the title"),
    },
    fields: [
      { name: "address", label: t("Address"), type: "text", hint: t("Street, number, postcode, town") },
      { name: "lat", label: t("Latitude"), type: "number", hint: "47.05" },
      { name: "lng", label: t("Longitude"), type: "number", hint: "8.30" },
      { name: "url", label: t("Website"), type: "url", hint: "https://…" },
    ],
    describe: (e) => str(e.address),
  },
  events: {
    singular: "event",
    icon: "event",
    text: {
      plural: t("Events"),
      newOne: t("New event"),
      create: t("Create event"),
      find: t("Find a event…"),
      findLabel: t("Find a event"),
      none: t("No events yet"),
      one: (slug) => t("Event {slug}", { slug }),
      titleLabel: t("Event title"),
      empty: t("Say what to do with this event: “add what we agreed on the phone”, “draft a mail to them”."),
      intro: tr("Events: dated, one-off entries — a meeting, a launch, a deadline. One Markdown file each under the events root; reference one anywhere as <1/>.", null, <code>event:&lt;slug&gt;</code>),
      newSub: t("A Markdown file under the events root; the file name derives from the title"),
    },
    fields: [
      { name: "start", label: t("Start@@date of an event"), type: "date", required: true, hint: t("2026-11-03 or 2026-11-03T14:00") },
      { name: "end", label: t("End"), type: "date", hint: t("Not before start") },
      { name: "place", label: t("Place"), type: "ref", refKind: "places", hint: t("Slug of the place") },
      { name: "contacts", label: t("Contacts"), type: "refs", refKind: "contacts", hint: t("Contact slugs, comma-separated") },
      { name: "project", label: t("Project"), type: "ref", refKind: "projects", hint: t("Slug of the project") },
      { name: "url", label: t("Link"), type: "url", hint: "https://…" },
    ],
    describe: (e) => `${str(e.start).replace("T", " ")}${e.end ? `–${str(e.end).replace("T", " ")}` : ""}`,
  },
};

/* ---------- the routes, typed once ---------- */

// The three route families share one shape; the client is typed per kind, so one kind's names stand for all.
type Verb = "list" | "get" | "create" | "save" | "delete";
const name = <V extends Verb>(kind: EntityKind, verb: V) => `${kind}.${verb}` as `contacts.${V}`;
const getEntity = (kind: EntityKind, slug: string) => api.request(name(kind, "get"), { slug });
const saveEntity = (kind: EntityKind, slug: string, body: Record<string, unknown>) => api.request(name(kind, "save"), { slug, body });
const createEntity = (kind: EntityKind, body: Record<string, unknown> & { title: string }) => api.request(name(kind, "create"), { body });
const deleteEntity = (kind: EntityKind, slug: string) => api.request(name(kind, "delete"), { slug });

const today = (): string => new Date().toISOString().slice(0, 10);

/** The list's order: events upcoming first (soonest on top), then the past (latest first); the rest as the server sorts them. */
function ordered(kind: EntityKind, items: Summary[]): Summary[] {
  if (kind !== "events") return items;
  const now = today();
  const upcoming = items.filter((e) => str(e.end || e.start).slice(0, 10) >= now);
  const past = items.filter((e) => str(e.end || e.start).slice(0, 10) < now).reverse();
  return [...upcoming, ...past];
}

/** A website as written, as an address to go to: http(s) only, "example.com" taken as https. Anything else is no link. */
const webHref = (v: string): string | undefined => {
  const s = v.trim();
  if (/^https?:\/\/\S+$/i.test(s)) return s;
  return /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(s) ? `https://${s}` : undefined;
};
const telHref = (v: string): string | undefined => {
  const n = v.replace(/[^\d+]/g, "");
  return n.replace(/\D/g, "").length >= 3 ? `tel:${n}` : undefined;
};
const mailHref = (v: string): string | undefined => (/^\S+@\S+\.\S+$/.test(v.trim()) ? `mailto:${v.trim()}` : undefined);

/**
 * The way out from a value of an entry: a website in a new tab (the arrow), a phone number to whatever calls, an
 * address to the mail program. Nothing where the value is not one.
 */
function Out({ as, value, name }: { as: "web" | "phone" | "mail"; value: string; /** Whose it is, for the label. */ name?: string }) {
  const href = as === "web" ? webHref(value) : as === "phone" ? telHref(value) : mailHref(value);
  if (!href) return null;
  const label = as === "web" ? t("Open {value} in a new tab", { value: value.trim() }) : as === "phone" ? t("Call {value}", { value: value.trim() }) : t("Write to {value}", { value: value.trim() });
  return (
    // data-out: the tests find a way out by it.
    <a href={href} data-out={as} target={as === "web" ? "_blank" : undefined} rel="noreferrer" title={label} aria-label={name ? `${label} (${name})` : label} className={buttonClass("quiet", "sm", "flex-none px-1.5")}>
      <Icon name={as === "web" ? "arrow_outward" : as === "phone" ? "call" : "mail"} className="ms-sm" />
    </a>
  );
}
/** Which way out a field's value has, if any. */
const outOf = (f: FieldSpec): "web" | "phone" | "mail" | undefined => (f.type === "url" ? "web" : f.type === "email" ? "mail" : f.name === "phone" ? "phone" : undefined);

/**
 * Everyone, in the workpane while the list is filtered to the contacts: a name with the organisation and the role
 * under it, found by typing, and beside each the ways out — the website, the phone, the mail. A row picks the
 * contact: its details open in the pane beside the list (artifacts.tsx), to read and to edit.
 */
export function ContactsDirectory({ selected, hrefOf, only, className }: { selected?: string; hrefOf: (slug: string) => string; /** The contacts of the place (a project's linked ones); absent: everyone. */ only?: Set<string>; className?: string }) {
  const data = useApi(name("contacts", "list"), {}, { interval: 30_000 }) as EntitiesView<EntityBase> | null;
  const [q, setQ] = useState("");
  const items = ((data?.items ?? []) as Summary[]).filter((e) => !only || only.has(e.slug)).sort((a, b) => (a.title || a.slug).localeCompare(b.title || b.slug));
  const needle = q.trim().toLowerCase();
  const shown = needle ? items.filter((e) => `${e.title} ${e.slug} ${str(e.org)} ${str(e.role)} ${str(e.email)} ${str(e.phone)} ${e.tags.join(" ")}`.toLowerCase().includes(needle)) : items;
  return (
    <section className={cn("flex min-h-0 min-w-0 flex-col", className)} aria-label={t("Contacts")}>
      {/* The pane's head, as every view has it: the name, how many, and here the search beside them. */}
      <PaneHead
        icon="person"
        before={<PlaceCrumb />}
        title={t("Contacts")}
        after={
          <>
            <span className="text-xs tabular-nums text-fg-2">{needle ? t("{shown} of {total}", { shown: shown.length, total: items.length }) : items.length}</span>
            <SearchField className="ml-2 min-w-[150px] max-w-[320px] flex-1" value={q} placeholder={t("Name, organisation, role…")} aria-label={t("Find a contact")} onChange={(e) => setQ(e.target.value)} />
          </>
        }
      >
        <Button variant="quiet" size="sm" icon="add" href="/contacts/new">
          {t("New contact")}
        </Button>
      </PaneHead>
      <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-3 pb-6">
        {!data ? (
          <Loading />
        ) : shown.length === 0 ? (
          <EmptyState icon="person" className="py-8">{items.length === 0 ? t("No contacts yet.") : t("Nobody matches “{q}”.", { q: q.trim() })}</EmptyState>
        ) : (
          shown.map((e) => (
            <ListRow
              key={e.slug}
              href={hrefOf(e.slug)}
              active={e.slug === selected}
              innerProps={{ "data-contact": e.slug }}
              leading={e.configError ? <Dot tone="bad" title={e.configError} /> : <Icon name="person" className="ms-sm" />}
              title={e.title || e.slug}
              // The organisation first: who somebody is with says more in a list than what they do there.
              sub={e.configError ? t("Unreadable frontmatter") : [str(e.org), str(e.role)].filter(Boolean).join(" · ") || undefined}
              actionsAlways
              actions={
                <>
                  <Out as="mail" value={str(e.email)} name={e.title} />
                  <Out as="phone" value={str(e.phone)} name={e.title} />
                  <Out as="web" value={str(e.url)} name={e.title} />
                </>
              }
            />
          ))
        )}
      </div>
    </section>
  );
}

export function EntitiesScreen({ kind, slug }: { kind: EntityKind; slug?: string }) {
  const spec = KINDS[kind];
  const data = useApi(name(kind, "list"), {}) as EntitiesView<EntityBase> | null;
  const [q, setQ] = useState("");
  const items = ordered(kind, (data?.items ?? []) as Summary[]);
  const shown = q.trim() ? items.filter((e) => `${e.title} ${e.slug} ${spec.describe(e as Entity)} ${e.tags.join(" ")}`.toLowerCase().includes(q.trim().toLowerCase())) : items;
  const creating = slug === "new";
  const past = kind === "events" ? new Set(items.filter((e) => str(e.end || e.start).slice(0, 10) < today()).map((e) => e.slug)) : new Set<string>();

  // One entry's page is its focus mode: its fields and notes, with the chat about it beside it.
  if (slug && !creating)
    return (
      <FocusPage
        key={`${kind}/${slug}`}
        thing={`${kind}:${slug}`}
        label={spec.text.one(slug)}
        about={`This chat is about the ${spec.singular} ${spec.singular}:${slug}.`}
        empty={spec.text.empty}
      >
        <EntityPage key={`${kind}/${slug}`} kind={kind} slug={slug} />
      </FocusPage>
    );

  return (
    <div className="runs-screen">
      <aside className="runs-side">
        <SideHead title={spec.text.plural} count={data?.items.length} action={<Button size="sm" variant="quiet" icon="add" href={`/${kind}/new`}>{t("New")}</Button>} />
        {items.length > 6 && <SideSearch value={q} placeholder={spec.text.find} aria-label={spec.text.findLabel} onChange={(e) => setQ(e.target.value)} />}
        <SideList label={spec.text.plural}>
          {shown.map((e) => (
            <ListRow
              key={e.slug}
              href={`/${kind}/${encodeURIComponent(e.slug)}`}
              active={e.slug === slug}
              size="sm"
              dim={past.has(e.slug)}
              leading={e.configError ? <Dot tone="bad" title={e.configError} /> : <Icon name={spec.icon} className="ms-sm" />}
              title={e.title}
              sub={e.configError ? t("Unreadable frontmatter") : spec.describe(e as Entity) || undefined}
            />
          ))}
          {data && !data.enabled && <SideNote>{data.error}</SideNote>}
          {data?.enabled && items.length === 0 && <SideNote>{spec.text.none}</SideNote>}
        </SideList>
      </aside>
      <div className="runs-main">
        {creating ? (
          <NewEntity kind={kind} />
        ) : (
          <EmptyState icon={spec.icon} action={data?.enabled ? <Button variant="primary" icon="add" href={`/${kind}/new`}>{spec.text.newOne}</Button> : undefined}>
            {data && !data.enabled ? data.error : spec.text.intro}
          </EmptyState>
        )}
      </div>
    </div>
  );
}

/* ---------- one entry ---------- */

/** A field's input: text, number, date and references share one box; the server checks the value. */
function FieldInput({ field, value, onChange, disabled }: { field: FieldSpec; value: string; onChange: (v: string) => void; disabled?: boolean }) {
  return (
    <TextField
      value={value}
      placeholder={field.hint}
      aria-label={`${field.label}`}
      inputMode={field.type === "number" ? "decimal" : undefined}
      type={field.type === "email" ? "email" : "text"}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

/** The state of a reference field's targets, under its box: each slug as a link, a missing one marked. */
function RefStates({ links, refKind }: { links: LinkState[] | undefined; refKind: FieldSpec["refKind"] }) {
  if (!links?.length) return null;
  return (
    <span className="flex flex-wrap gap-1.5">
      {links.map((l) => (
        <Tag key={l.slug} tone={l.found ? "neutral" : "bad"} title={l.found ? l.label : t("Not found in this workspace")}>
          {l.found ? (
            <Link href={`/${refKind}/${encodeURIComponent(l.slug)}`} className="text-inherit no-underline hover:underline">
              {l.slug}
            </Link>
          ) : (
            l.slug
          )}
          {!l.found && ` · ${t("not found")}`}
        </Tag>
      ))}
    </span>
  );
}

export function EntityPage({ kind, slug }: { kind: EntityKind; slug: string }) {
  const spec = KINDS[kind];
  const [entity, setEntity] = useState<Entity | null>(null);
  const [loadError, setLoadError] = useState("");
  // On its own page the name is in the head; beside the contacts, on the map, it heads the entry.
  const focused = useFocused();
  const [title, setTitle] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [tags, setTags] = useState("");
  const [notes, setNotes] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [preview, setPreview] = useState(true);

  const apply = (e: Entity) => {
    setEntity(e);
    setTitle(e.title);
    setFields(Object.fromEntries(spec.fields.map((f) => [f.name, Array.isArray(e[f.name]) ? (e[f.name] as string[]).join(", ") : str(e[f.name])])));
    setTags(e.tags.join(", "));
    setNotes(e.notes);
    setDirty(false);
  };

  useEffect(() => {
    let alive = true;
    getEntity(kind, slug).then((r) => {
      if (!alive) return;
      if (r.ok) apply(r.data as Entity);
      else setLoadError(failure(r));
    }).catch((err: Error) => alive && setLoadError(err.message));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, slug]);

  const touch = () => {
    setDirty(true);
    setSaved(false);
    setError("");
  };

  const save = async (body: Record<string, unknown>, opts: { keepEdits?: boolean } = {}) => {
    setSaving(true);
    setError("");
    try {
      const r = await saveEntity(kind, slug, body);
      if (!r.ok) throw new Error(failure(r));
      if (opts.keepEdits) setEntity(r.data as Entity);
      else {
        apply(r.data as Entity);
        // Saved notes show rendered, with their references linked.
        setPreview(true);
      }
      setSaved(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const saveAll = () =>
    save({
      title,
      tags,
      notes,
      ...Object.fromEntries(spec.fields.map((f) => [f.name, fields[f.name] ?? ""])),
    });

  const remove = async () => {
    const r = await deleteEntity(kind, slug);
    if (!r.ok) return setError(failure(r));
    navigate(`/${kind}`, { replace: true });
  };

  const html = useMemo(() => (notes.trim() ? linkRefs(safeHtml(marked.parse(notes, { async: false }) as string)) : NO_HTML), [notes]);

  if (loadError && !entity) {
    return (
      <Page>
        <PageHeader icon={spec.icon} title={slug} />
        <Notice tone="bad">{loadError}</Notice>
      </Page>
    );
  }
  if (!entity) return <Loading />;
  const mapsUrl = kind === "places" ? str(entity.mapsUrl) : "";

  return (
    <Page className={`${spec.singular}-page`}>
      {focused && <ThingTitle value={title} label={spec.text.titleLabel} onChange={(v) => { setTitle(v); touch(); }} />}
      <PageHeader
        icon={focused ? undefined : spec.icon}
        title={focused ? null : <TextField value={title} aria-label={spec.text.titleLabel} className="h-auto border-0 bg-transparent px-0 text-sm font-semibold shadow-none" onChange={(e) => { setTitle(e.target.value); touch(); }} />}
        sub={
          <span className="flex flex-wrap items-center gap-2">
            <code className="font-mono text-xs">{spec.singular}:{entity.slug}</code>
            {entity.updatedAt && <span>{t("changed {ago}", { ago: fmtAgo(entity.updatedAt) })}</span>}
            {mapsUrl && (
              <a href={mapsUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-link">
                <Icon name="map" className="ms-sm" /> {t("Open in Google Maps")}
              </a>
            )}
          </span>
        }
        actions={
          <>
            {error && <span className="text-sm text-bad">{error}</span>}
            {saved && !dirty && <span className="text-sm text-fg-2">{t("Saved")}</span>}
            <Button size="sm" variant="primary" icon="save" busy={saving} disabled={!dirty || saving || !title.trim()} onClick={() => void saveAll()}>
              {t("Save")}
            </Button>
            {confirmRemove ? (
              <>
                <Button size="sm" variant="danger" onClick={() => void remove()}>{t("Move to trash")}</Button>
                <Button size="sm" variant="quiet" onClick={() => setConfirmRemove(false)}>{t("Cancel")}</Button>
              </>
            ) : (
              <Button size="sm" variant="quiet" icon="delete" title={t("Move to the trash")} onClick={() => setConfirmRemove(true)}>
                {t("Remove")}
              </Button>
            )}
          </>
        }
      />
      {entity.configError && <Notice tone="bad">{t("Frontmatter: {error} — the fields below show defaults and cannot be saved; fix the file by hand first.", { error: entity.configError })}</Notice>}

      <Panel title={t("Fields")} className="flex-none">
        <FormStack className="max-w-[760px]">
          {spec.fields.map((f) => (
            <Field key={f.name} label={`${f.label}${f.required ? " *" : ""}`} hint={f.type === "ref" || f.type === "refs" ? <RefStates links={entity.links[f.name]} refKind={f.refKind} /> : undefined}>
              {/* A website, a phone number and a mail address have their way out beside the box. */}
              <span className="flex items-center gap-1">
                <span className="min-w-0 flex-1"><FieldInput field={f} value={fields[f.name] ?? ""} onChange={(v) => { setFields((x) => ({ ...x, [f.name]: v })); touch(); }} /></span>
                {outOf(f) && <Out as={outOf(f)!} value={fields[f.name] ?? ""} />}
              </span>
            </Field>
          ))}
          <FieldRow>
            <Field label={t("Tags")} className="flex-1">
              <TextField value={tags} placeholder={t("Comma-separated")} aria-label={t("Tags")} onChange={(e) => { setTags(e.target.value); touch(); }} />
            </Field>
          </FieldRow>
          {entity.extra && Object.keys(entity.extra).length > 0 && (
            <div className="text-xs text-fg-2">
              {t("Also in the file, kept as written: {fields}", { fields: Object.entries(entity.extra).map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`).join(" · ") })}
            </div>
          )}
        </FormStack>
      </Panel>

      <Panel
        title={t("Notes")}
        className="flex-none"
        actions={
          <Button size="sm" variant="quiet" icon={preview ? "edit" : "visibility"} onClick={() => setPreview((p) => !p)}>
            {preview ? t("Edit") : t("Preview")}
          </Button>
        }
      >
        {preview ? (
          html ? (
            <div className="md-body px-[18px] py-3" dangerouslySetInnerHTML={asHtml(html)} />
          ) : (
            <div className="px-[18px] py-3 text-xs text-fg-2">{t("No notes yet — Markdown; reference other entries as contact:<slug>, place:<slug>, event:<slug>")}</div>
          )
        ) : (
          <FormStack>
            <TextArea value={notes} aria-label={t("Notes")} rows={10} className="font-mono text-sm" placeholder={t("Markdown notes")} onChange={(e) => { setNotes(e.target.value); touch(); }} />
          </FormStack>
        )}
      </Panel>

      <RecordsPanel records={entity.records as SystemOfRecord[]} saving={saving} onSave={(records) => save({ records }, { keepEdits: true })} />
    </Page>
  );
}

/* ---------- a new entry ---------- */

function NewEntity({ kind }: { kind: EntityKind }) {
  const spec = KINDS[kind];
  return (
    <Page>
      <PageHeader icon={spec.icon} title={spec.text.newOne} />
      <Hint>{spec.text.newSub}</Hint>
      <Panel>
        <NewEntityForm kind={kind} />
      </Panel>
    </Page>
  );
}

/** The form of a new contact, place or event: on its page, or in the "new" window of Home (which says what happens after). */
export function NewEntityForm({ kind, onCreated, onCancel }: { kind: EntityKind; onCreated?: (slug: string) => void; onCancel?: () => void }) {
  const spec = KINDS[kind];
  const [title, setTitle] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const create = async () => {
    setBusy(true);
    setError("");
    try {
      const r = await createEntity(kind, { title, ...fields });
      if (!r.ok) throw new Error(failure(r));
      if (onCreated) onCreated((r.data as Entity).slug);
      else navigate(`/${kind}/${encodeURIComponent((r.data as Entity).slug)}`, { replace: true });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (title.trim()) void create();
          }}
        >
          <FormStack className="max-w-[680px]">
            <Field label={t("Title")}>
              <TextField value={title} aria-label={spec.text.titleLabel} autoFocus placeholder={kind === "contacts" ? t("e.g. Anna Meier") : kind === "places" ? t("e.g. NETNODE Office") : t("e.g. Kickoff")} onChange={(e) => setTitle(e.target.value)} />
            </Field>
            {spec.fields.map((f) => (
              <Field key={f.name} label={`${f.label}${f.required ? " *" : ""}`}>
                <FieldInput field={f} value={fields[f.name] ?? ""} onChange={(v) => setFields((x) => ({ ...x, [f.name]: v }))} />
              </Field>
            ))}
            <FieldRow>
              <Button variant="primary" type="submit" icon="add" busy={busy} disabled={!title.trim() || busy}>
                {spec.text.create}
              </Button>
              {onCancel ? <Button variant="quiet" onClick={onCancel}>{t("Cancel")}</Button> : <Button variant="quiet" href={`/${kind}`}>{t("Cancel")}</Button>}
              {error && <span className="text-sm text-bad">{error}</span>}
            </FieldRow>
          </FormStack>
        </form>
  );
}
