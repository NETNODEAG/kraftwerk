import { Link } from "./shared";
import { usePlace } from "./place";
import { useArtifacts, type Item, type Kind } from "./artifacts";
import { Button, Panel } from "./ui";
import { LiveSignal } from "./signal";
import { t } from "./i18n";

/** What starts work, in the order it is reached for, each with what its line says it does. */
const STARTS: { kind: Kind; does: string; all: string }[] = [
  { kind: "workflows", does: t("Run a workflow"), all: t("every workflow, in the list beside this") },
  { kind: "routines", does: t("Run a routine now"), all: t("every routine, in the list beside this") },
  { kind: "skills", does: t("Use a skill"), all: t("every skill, in the list beside this") },
  { kind: "boards", does: t("Open a board"), all: t("every board, in the list beside this") },
];
/** So many of a kind have a button of their own; the rest are a click away, in the list. */
const SHOWN = 6;

/**
 * Home's way into work that is already defined: under the composer (which starts a chat), one line per kind of
 * thing that starts something — the workflows, the routines, the skills — and the boards, each with a button
 * for the ones used last. A button opens the thing in the workpane, where it is started: a workflow's request
 * and "Run", a routine's "run now", a skill's "use this skill"; a board opens as its columns. Nothing runs by the
 * click on Home itself: a workflow may want a request first. The filter above the list holds the same kinds, and
 * all of each; a line's label shows them there.
 */
export function StartPanel() {
  const state = usePlace();
  const { items, loading } = useArtifacts(state.place);
  if (loading) return null;
  const rows = STARTS.map((s) => ({ ...s, things: items.filter((i) => i.kind === s.kind) })).filter((r) => r.things.length > 0);
  if (rows.length === 0) return null;
  const to = (i: Item): string => (i.kind === "boards" && i.href ? i.href : state.href({ open: i.key }));
  return (
    // start-section: the tests find it by it.
    <Panel className="start-section" title={t("start")}>
      <div className="flex flex-col gap-2.5 px-[18px] py-3.5">
        {rows.map((r) => (
          <div key={r.kind} data-start={r.kind} className="flex items-start gap-3 phone:flex-col phone:gap-1.5">
            <Link
              href={state.href({ kind: r.kind })}
              title={r.all}
              className="flex w-[168px] flex-none items-center gap-2 py-1 text-sm text-fg-2 no-underline hover:text-fg phone:w-auto"
            >
              <LiveSignal calm glyph={r.kind} rest="idle" size={20} className="flex-none text-fg-2" />
              <span className="truncate">{r.does}</span>
            </Link>
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
              {r.things.slice(0, SHOWN).map((i) => (
                <Button
                  key={i.key}
                  size="sm"
                  href={to(i)}
                  title={r.kind === "boards" ? t("{title}: its columns", { title: i.title }) : i.when ? t("{title} · {when} — open it to start it", { title: i.title, when: i.when }) : t("{title} — open it to start it", { title: i.title })}
                  className={i.broken ? "text-bad" : undefined}
                >
                  <span className="max-w-[220px] truncate">{i.title}</span>
                </Button>
              ))}
              {r.things.length > SHOWN && (
                <Link href={state.href({ kind: r.kind })} className="px-1.5 py-1 text-xs text-fg-2 no-underline hover:text-accent hover:underline" title={r.all}>
                  {t("all {n}", { n: r.things.length })}
                </Link>
              )}
            </div>
          </div>
        ))}
      </div>
    </Panel>
  );
}
