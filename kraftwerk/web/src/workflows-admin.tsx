import { useState } from "react";
import { useApi, type ApiResult } from "./api";
import { fmtWhen, Link } from "./shared";
import { runStateWord, runTone } from "./runs";
import { t, tn } from "./i18n";
import { Button, Dot, Tag, Tr, TitleCell, AdminList } from "./ui";

type Workflow = ApiResult<"workflows.list">["workflows"][number];
type Run = ApiResult<"runs.list">["runs"][number];

/**
 * Every workflow of the workspace on one page (#/settings/workflows): how
 * big it is, whether it takes a request, how often it ran and how the last
 * run went — the admin's view. A row opens the workflow's own page.
 */
export function WorkflowsAdmin() {
  const data = useApi("workflows.list", {}, { interval: 30_000 });
  const runs = useApi("runs.list", {}, { interval: 30_000 });
  const [q, setQ] = useState("");

  const all = data?.workflows ?? [];
  const needle = q.trim().toLowerCase();
  const shown = all
    .filter((w) => !needle || [w.name, w.slug, w.description].some((v) => v?.toLowerCase().includes(needle)))
    .sort((a, b) => (a.name || a.slug).localeCompare(b.name || b.slug));
  const broken = all.filter((w) => w.error).length;
  // A run names its workflow by slug, older ones by name; newest first.
  const runsOf = (w: Workflow): Run[] =>
    (runs?.runs ?? []).filter((r) => r.workflow === w.slug || (!!w.name && r.workflow === w.name)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  return (
    <AdminList
      icon="account_tree"
      title={t("Workflows")}
      sub={data ? `${tn(all.length, "{n} workflow", "{n} workflows")}${broken ? ` · ${t("{n} unreadable", { n: broken })}` : ""}` : undefined}
      filterLabel={t("Filter workflows")}
      q={q}
      onQ={setQ}
      action={<Button variant="primary" size="sm" icon="add" href="/agents/chats" title={t("Ask Ralv to make a workflow")}>{t("New workflow")}</Button>}
      loading={!data}
      total={all.length}
      shown={shown.length}
      empty={t("No workflows yet. Ask Ralv to make the first one with \"new workflow\".")}
      noMatch={t("No workflow matches \"{q}\".", { q })}
      name="workflows-admin"
      columns={[t("Workflow"), t("Steps"), t("Request"), t("Runs"), t("Last run")]}
    >
      {shown.map((w) => (
        <Row key={w.slug} w={w} runs={runs ? runsOf(w) : undefined} />
      ))}
    </AdminList>
  );
}

function Row({ w, runs }: { w: Workflow; runs?: Run[] }) {
  const last = runs?.[0];
  const waiting = !!last?.awaitingDecision && last.status === "running";
  return (
    <Tr data-workflow={w.slug}>
      <TitleCell href={`/workflows/${encodeURIComponent(w.slug)}`} title={w.name || w.slug} tags={w.error && <Tag tone="bad" title={w.error}>{t("error")}</Tag>} sub={w.description || w.slug} />
      <td className="whitespace-nowrap">
        {tn(w.steps, "{n} step", "{n} steps")}
        <div className="text-xs text-fg-2">{tn(w.agents, "{n} agent", "{n} agents")}</div>
      </td>
      <td className="whitespace-nowrap text-fg-2" title={w.usesRequest ? t("A step reads the request: it asks for one before it runs") : t("No step reads a request: it runs straight away")}>
        {w.usesRequest ? t("yes") : t("no")}
      </td>
      <td className="whitespace-nowrap text-fg-2 tabular-nums">{runs ? runs.length || "—" : ""}</td>
      <td className="whitespace-nowrap text-xs text-fg-2">
        {!runs ? (
          ""
        ) : !last ? (
          t("never ran")
        ) : (
          <Link href={`/runs/${encodeURIComponent(last.id)}`} className="inline-flex items-center gap-1.5">
            <Dot tone={waiting ? "ask" : runTone(last.status)} />
            {waiting ? t("decision needed") : last.status === "aborted" ? t("stopped") : runStateWord(last.status)} · {fmtWhen(last.updatedAt)}
          </Link>
        )}
      </td>
    </Tr>
  );
}
