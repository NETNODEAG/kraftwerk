import { navigate, thingHref } from "./shared";
import { PlacesMap, type MapPlace } from "./places-map";
import { EventsCalendar, type CalEvent } from "./events-calendar";
import { ContactsDirectory, EntityPage } from "./entities";
import { Button, cn, PaneHead } from "./ui";
import { PlaceCrumb } from "./place-crumb";
import { useArtifactsQuery, useArtifacts, specOf } from "./artifacts";
import { t } from "./i18n";

/**
 * The contacts, the places or the events in the workpane, while the list is filtered to them: everyone in a list,
 * every place on an OpenStreetMap map, the events on a dense month calendar — and the entry picked (`?open=<key>`)
 * with its details beside or under them, to read and to edit. "Open" leads to the entry's own page, with the chat
 * about it beside it, as every other thing has it (focus-page.tsx).
 */
export function ArtifactPreview() {
  const { kind, open: picked, place, href: artifactsHref } = useArtifactsQuery();
  const { all: items } = useArtifacts(place);
  const item = picked ? items.find((i) => i.key === picked) : undefined;
  const open = item?.key;
  const k = specOf(kind as Parameters<typeof specOf>[0]);
  const a = item ? item.key.slice(item.key.indexOf(":") + 1) : "";
  const mapped = kind === "places";
  const places = items.filter((i) => i.kind === "places");
  const pins: MapPlace[] = places.flatMap((p) => (p.lat !== undefined && p.lng !== undefined ? [{ slug: p.key.slice("places:".length), title: p.title, lat: p.lat, lng: p.lng }] : []));
  const unmapped = places.length - pins.length;
  const dated = kind === "events";
  const cal: CalEvent[] = items.flatMap((i) => (i.kind === "events" && i.start ? [{ slug: i.key.slice("events:".length), title: i.title, start: String(i.start), end: i.end ? String(i.end) : undefined }] : []));
  // Beside the contacts' list, the head there says whose place this is.
  const crumb = (mapped || dated) && <PlaceCrumb />;
  const head = item && (
    <PaneHead before={crumb} icon={k.icon} hue={k.hue} kind={k.one} title={
      // The entry under it has the name in the field it is renamed in.
      <>
        <h2 className="sr-only">{item.title}</h2>
        <span className="truncate text-sm font-semibold text-fg">{k.one}</span>
      </>
    }>
      <Button variant="quiet" size="sm" icon="forum" href={thingHref(item.key)} title={t("Its own page, with the chat about it beside it")}>
        {t("Open")}
      </Button>
      <Button variant="quiet" size="sm" icon="close" href={artifactsHref({ kind })} aria-label={t("Close the preview")} />
    </PaneHead>
  );
  // None picked: the view names itself.
  const viewHead = <PaneHead before={crumb} icon={k.icon} hue={k.hue} title={k.label} />;
  return (
    <aside className="ctx artifact-preview" aria-label={t("Preview")} data-open={open}>
      {dated ? (
          <>
            {head || viewHead}
            <div className={cn("flex min-h-0 flex-col p-3", item ? "h-[52%] flex-none" : "flex-1")}>
              <EventsCalendar events={cal} selected={item ? a : undefined} onPick={(slug) => navigate(artifactsHref({ kind, open: `events:${slug}` }))} />
            </div>
            {item ? (
              <div key={item.key} className="ctx-body ctx-embed border-t border-line">
                <EntityPage kind="events" slug={a} />
              </div>
            ) : (
              <p className="m-0 flex-none px-3 pb-3 text-sm text-fg-2">{t("Pick an event on the left or in the calendar to see its details.")}</p>
            )}
          </>
        ) : mapped ? (
          <>
            {head || viewHead}
            <div className={cn("flex min-h-0 flex-col gap-1.5 p-3", item ? "h-[48%] flex-none" : "flex-1")}>
              <PlacesMap places={pins} selected={item ? a : undefined} onPick={(slug) => navigate(artifactsHref({ kind, open: `places:${slug}` }))} />
              {(unmapped > 0 || (item && item.lat === undefined)) && (
                <p className="m-0 text-xs text-fg-2">
                  {item && item.lat === undefined ? t("This place has no coordinates yet: add latitude and longitude below to put it on the map.") : t("{unmapped} of {n} places have no coordinates and are not on the map.", { unmapped, n: places.length })}
                </p>
              )}
            </div>
            {item ? (
              <div key={item.key} className="ctx-body ctx-embed border-t border-line">
                <EntityPage kind="places" slug={a} />
              </div>
            ) : (
              <p className="m-0 flex-none px-3 pb-3 text-sm text-fg-2">{t("Pick a place on the left or a dot on the map to zoom in and see its details.")}</p>
            )}
          </>
        ) : (
          // The Contacts tab: everyone on the left, and the one picked beside them — its details, to read and to edit.
          <div className="flex min-h-0 flex-1">
            <ContactsDirectory
              className={cn("flex-1", open && "max-[1000px]:hidden")}
              selected={open ? a : undefined}
              // In a project or with an agent: the place's contacts, as the list beside it has them.
              only={place.kind === "workspace" ? undefined : new Set(items.filter((i) => i.kind === "contacts").map((i) => i.key.slice("contacts:".length)))}
              hrefOf={(slug) => artifactsHref({ kind, open: `contacts:${slug}` })}
            />
            {open && (
              // contact-pane: the tests read the picked contact by it.
              <div className="contact-pane flex w-[46%] min-w-[380px] flex-none flex-col border-l border-line max-[1000px]:w-full max-[1000px]:min-w-0 max-[1000px]:border-0">
                {head}
                <div key={open} className="ctx-body ctx-embed">
                  <EntityPage kind="contacts" slug={a} />
                </div>
              </div>
            )}
          </div>
        )}
    </aside>
  );
}
