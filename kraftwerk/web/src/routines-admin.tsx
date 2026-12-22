import { useState } from "react";
import { useApi } from "./api";
import { fmtWhen, Link, navigate, useHashPath } from "./shared";
import { NEW_ROUTINE, RoutinePreview, WORKSPACE_ROUTINES, routineWhen, routineWho, runHref, type ListedRoutine } from "./routines";
import { Button, Modal, Tag, Tr, TitleCell, AdminList } from "./ui";
import { t, tn } from "./i18n";

const HERE = "/settings/routines";
/** Where a routine opens: in a window over this list, so the overview stays. */
const openHref = (owner: string, id: string) => `${HERE}?open=${encodeURIComponent(`${owner}:${id}`)}`;

/**
 * Every routine of the workspace on one page (#/settings/routines): the
 * workspace's own and each agent's, with who gets the prompt, where it
 * runs, when it fires next and how the last run went — the admin's view.
 * A routine opens (and is edited) in a window over the list.
 */
export function RoutinesAdmin() {
  const data = useApi("routines.list", {}, { interval: 30_000 });
  const projects = useApi("projects.list", {}, { interval: 60_000 });
  const [q, setQ] = useState("");
  // #/settings/routines?open=<owner>:<id>: the routine in its window (linkable, and Back closes it).
  const [owner, id] = (new URLSearchParams(useHashPath().split("?")[1] ?? "").get("open") ?? "").split(":");

  const all = data?.routines ?? [];
  const title = (slug: string) => projects?.projects.find((p) => p.slug === slug)?.title ?? slug;
  const needle = q.trim().toLowerCase();
  const shown = all
    .filter((r) => !needle || [r.name, r.prompt, r.schedule, r.agent?.name, r.project, r.runsOn].some((v) => v?.toLowerCase().includes(needle)))
    // What fires soonest first; paused and runner-less ones after, by name.
    .sort((a, b) => (a.nextRunAt ?? "9").localeCompare(b.nextRunAt ?? "9") || a.name.localeCompare(b.name));
  const firing = all.filter((r) => r.enabled && r.nextRunAt).length;

  return (
    <>
      <AdminList
        icon="schedule"
        title={t("Routines")}
        sub={data ? `${tn(all.length, "{n} routine", "{n} routines")} · ${t("{n} scheduled on this machine", { n: firing })}` : undefined}
        filterLabel={t("Filter routines")}
        q={q}
        onQ={setQ}
        action={<Button variant="primary" size="sm" icon="add" href={openHref(WORKSPACE_ROUTINES, NEW_ROUTINE)}>{t("New routine")}</Button>}
        loading={!data}
        total={all.length}
        shown={shown.length}
        empty={t("No routines yet. Create the first one with \"new routine\".")}
        noMatch={t("No routine matches \"{q}\".", { q })}
        name="routines-admin"
        columns={[t("Routine"), t("Who"), t("Project"), t("Schedule"), t("Runs on"), t("Last run")]}
      >
        {shown.map((r) => (
          <Row key={`${r.owner}:${r.id}`} r={r} projectTitle={r.project ? title(r.project) : undefined} />
        ))}
      </AdminList>
      {owner && id && (
        <Modal label={t("Routine")} title={id === NEW_ROUTINE && owner === WORKSPACE_ROUTINES ? t("New routine") : (all.find((r) => r.owner === owner && r.id === id)?.name ?? t("Routine"))} onClose={() => navigate(HERE)}>
          <div className="-m-3">
            <RoutinePreview
              owner={owner}
              id={id}
              onOpen={(key) => {
                const [, o, i] = (key ?? "").split(":");
                navigate(o && i ? openHref(o, i) : HERE, { replace: true });
              }}
            />
          </div>
        </Modal>
      )}
    </>
  );
}

function Row({ r, projectTitle }: { r: ListedRoutine; projectTitle?: string }) {
  return (
    <Tr dim={!r.enabled} data-routine={`${r.owner}:${r.id}`}>
      <TitleCell href={openHref(r.owner, r.id)} title={r.name} tags={<>{!r.enabled && <Tag>{t("paused")}</Tag>} {r.private && <Tag>{t("private")}</Tag>}</>} sub={r.prompt} />
      <td className="whitespace-nowrap">
        {routineWho(r)}
        {r.owner !== WORKSPACE_ROUTINES && <div className="text-xs text-fg-2">{t("The agent's own")}</div>}
      </td>
      <td className="whitespace-nowrap text-fg-2">
        {r.project ? <Link href={`/projects/${encodeURIComponent(r.project)}`}>{projectTitle}</Link> : "—"}
      </td>
      <td className="whitespace-nowrap">
        <code className="text-xs">{r.schedule}</code>
        <div className="text-xs text-fg-2">{routineWhen(r)}</div>
      </td>
      <td className="whitespace-nowrap text-xs">
        {r.runner === "here" ? (
          <Tag title={t("runs_on: {machine} — this machine fires it", { machine: r.runsOn ?? "" })}>{t("here")}</Tag>
        ) : r.runner === "unassigned" ? (
          <Tag tone={r.enabled ? "ask" : "neutral"} title={t("No runs_on — it fires on no machine until one adopts it")}>{t("no runner")}</Tag>
        ) : (
          <Tag tone={r.retired ? "ask" : "neutral"} title={r.retired ? t("A retired identity of this machine — it fires nowhere until reassigned") : t("Another machine fires it, not this one")}>{r.runsOn}</Tag>
        )}
      </td>
      <td className="whitespace-nowrap text-xs text-fg-2">
        {r.lastChatId ? <Link href={runHref(r, r.lastChatId)}>{fmtWhen(r.lastRunAt)}</Link> : t("never ran")}
        {r.awaitingApproval && r.lastChatId && <div><Tag href={runHref(r, r.lastChatId)} tone="bad">{t("needs approval")}</Tag></div>}
        {r.lastError && <div title={r.lastError}><Tag tone="bad">{t("error")}</Tag></div>}
      </td>
    </Tr>
  );
}
