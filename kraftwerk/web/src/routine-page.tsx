import { useApi } from "./api";
import { FocusPage } from "./focus-page";
import { NEW_ROUTINE, RoutineForm, WORKSPACE_ROUTINES } from "./routines";
import { navigate, thingHref } from "./shared";
import { t } from "./i18n";

/**
 * A routine's page (#/routines/<owner>/<id>, the workspace's own under "_"): what it asks and when, to edit, with
 * the chat about it beside it. `new` is the form for one, alone until it is one.
 */
export function RoutineScreen({ owner, id }: { owner: string; id: string }) {
  const name = useApi("routines.list", {}, { interval: 30_000 })?.routines.find((r) => r.owner === owner && r.id === id)?.name ?? id;
  const isNew = owner === WORKSPACE_ROUTINES && id === NEW_ROUTINE;
  const form = <RoutineForm key={`${owner}/${id}`} owner={owner} id={id} inHead={!isNew} onOpen={(key) => navigate(key ? thingHref(key) : "/?view=routines", { replace: true, leave: true })} />;
  if (isNew)
    return (
      <div className="focus-page" data-chat="closed">
        <div className="runs-main focus-main" role="region" aria-label={t("New routine")}>
          <div className="mx-auto max-w-[760px]">{form}</div>
        </div>
      </div>
    );
  return (
    <FocusPage
      thing={`routines:${owner}:${id}`}
      label={t("Routine {name}", { name })}
      about={`This chat is about the routine "${name}" (\`npx kraftwerk routines list ${owner}\` shows it, id \`${id}\`).`}
      empty={t("Say what to change: “run it at 7:00”, “add the open invoices to the brief”. The agent edits the routine beside the chat.")}
    >
      <div className="mx-auto max-w-[760px]">{form}</div>
    </FocusPage>
  );
}
