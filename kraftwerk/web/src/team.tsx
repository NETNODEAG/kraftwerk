import { useState } from "react";
import { useApi } from "./api";
import { cn, Eyebrow, MenuSep, Popover } from "./ui";
import { Icon } from "./shared";
import { t } from "./i18n";

/** Faces shown before the rest is a number. */
const SHOWN = 3;

export interface Someone {
  handle: string;
  /** The address of their photo in kraftwerk cloud. */
  photo?: string;
}

/** A person, round: their photo, or without one (or while the cloud is away) their initial. */
export function Face({ handle, photo, small, large, className }: Someone & { small?: boolean; large?: boolean; className?: string }) {
  const [broken, setBroken] = useState<string>();
  if (photo && photo !== broken)
    return <img src={photo} alt="" referrerPolicy="no-referrer" onError={() => setBroken(photo)} className={cn("flex-none rounded-full bg-surface-3 object-cover", small ? "size-5" : large ? "size-7" : "size-6", className)} />;
  return (
    <span aria-hidden="true" className={cn("grid flex-none place-items-center rounded-full bg-surface-3 font-semibold text-fg", small ? "size-5 text-3xs" : large ? "size-7 text-2xs" : "size-6 text-2xs", className)}>
      {handle.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** Several people as overlapping faces, and how many more there are. */
export function Faces({ people, small }: { people: Someone[]; small?: boolean }) {
  const more = people.length > SHOWN ? people.length - (SHOWN - 1) : 0;
  return (
    <span className="flex flex-none items-center">
      {(more ? people.slice(0, SHOWN - 1) : people).map((p, i) => (
        <Face key={p.handle} handle={p.handle} photo={p.photo} small={small} className={cn("ring-2 ring-bg", i > 0 && (small ? "-ml-1" : "-ml-1.5"))} />
      ))}
      {more > 0 && <span className={cn("grid place-items-center rounded-full bg-surface-3 px-1 font-semibold text-fg-2 ring-2 ring-bg", small ? "-ml-1 h-5 min-w-5 text-3xs" : "-ml-1.5 h-6 min-w-6 text-2xs")}>+{more}</span>}
    </span>
  );
}

/**
 * Who is in this workspace, beside its name (place-title.tsx): the faces of
 * the people kraftwerk cloud knows on it, and pressed, who they are and the
 * way to invite more. Nothing while the workspace is only on this machine:
 * there is no team then.
 */
export function Team() {
  const data = useApi("workspace.people", {}, { interval: 60_000 });
  // The others first: one's own face says the least, and is the first to go into the number.
  const people = [...(data?.people ?? [])].sort((a, b) => Number(!!a.you) - Number(!!b.you));
  if (!people.length) return null;
  return (
    <Popover
      align="end"
      className="w-[260px] max-w-[94vw]"
      trigger={({ open, toggle }) => (
        <button
          type="button"
          // team-faces: the tests find the faces by it.
          className="team-faces flex flex-none cursor-pointer items-center rounded-full border-0 bg-transparent p-0.5 font-[inherit] hover:bg-surface-2"
          aria-label={t("Team: {names}", { names: people.map((p) => p.handle).join(", ") })}
          title={t("Who is in this workspace")}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={toggle}
        >
          <Faces people={people} />
        </button>
      )}
    >
      {(close) => (
        <div className="flex max-h-[60vh] flex-col overflow-y-auto">
          <Eyebrow className="px-2.5 pt-1.5 pb-1">{t("Team · {n}", { n: people.length })}</Eyebrow>
          {people.map((p) => (
            <span key={p.handle} className="flex items-center gap-2.5 px-2.5 py-1.5 text-sm" title={p.email}>
              <Face handle={p.handle} photo={p.photo} />
              <span className="min-w-0 flex-1 truncate">{p.handle}</span>
              <span className="flex-none text-xs text-fg-2">{p.you ? t("You") : p.role === "owner" ? t("Owner") : ""}</span>
            </span>
          ))}
          {data?.manageUrl && (
            <>
              <MenuSep />
              <a role="menuitem" href={data.manageUrl} target="_blank" rel="noopener" onClick={close} className="flex items-center gap-2.5 rounded-control px-2.5 py-1.5 text-sm text-fg no-underline hover:bg-surface-2">
                <Icon name="person_add" className="ms-sm w-6 text-center text-fg-2" />
                <span className="flex-1">{t("Invite people")}</span>
                <Icon name="open_in_new" className="ms-sm text-fg-2" />
              </a>
            </>
          )}
        </div>
      )}
    </Popover>
  );
}
