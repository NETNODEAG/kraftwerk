import { useState } from "react";
import { useApi, type ApiResult } from "./api";
import { fmtWhen, Link } from "./shared";
import { runTone } from "./runs";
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
      title="Workflows"
      sub={data ? `${all.length} workflow${all.length === 1 ? "" : "s"}${broken ? ` · ${broken} unreadable` : ""}` : undefined}
      filterLabel="filter workflows"
      q={q}
      onQ={setQ}
      action={<Button variant="primary" icon="add" href="/agents/chats" title="ask Ralv to make a workflow">new workflow</Button>}
      loading={!data}
      total={all.length}
      shown={shown.length}
      empty={<>No workflows yet. Ask Ralv to make the first one with "new workflow".</>}
      noMatch={<>No workflow matches "{q}".</>}
      name="workflows-admin"
      columns={["workflow", "steps", "request", "runs", "last run"]}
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
      <TitleCell href={`/workflows/${encodeURIComponent(w.slug)}`} title={w.name || w.slug} tags={w.error && <Tag tone="bad" title={w.error}>error</Tag>} sub={w.description || w.slug} />
      <td className="whitespace-nowrap">
        {w.steps} step{w.steps === 1 ? "" : "s"}
        <div className="text-xs text-fg-2">{w.agents} agent{w.agents === 1 ? "" : "s"}</div>
      </td>
      <td className="whitespace-nowrap text-fg-2" title={w.usesRequest ? "a step reads the request: it asks for one before it runs" : "no step reads a request: it runs straight away"}>
        {w.usesRequest ? "yes" : "no"}
      </td>
      <td className="whitespace-nowrap text-fg-2 tabular-nums">{runs ? runs.length || "—" : ""}</td>
      <td className="whitespace-nowrap text-xs text-fg-2">
        {!runs ? (
          ""
        ) : !last ? (
          "never ran"
        ) : (
          <Link href={`/runs/${encodeURIComponent(last.id)}`} className="inline-flex items-center gap-1.5">
            <Dot tone={waiting ? "ask" : runTone(last.status)} />
            {waiting ? "decision needed" : last.status === "aborted" ? "stopped" : last.status} · {fmtWhen(last.updatedAt)}
          </Link>
        )}
      </td>
    </Tr>
  );
}
