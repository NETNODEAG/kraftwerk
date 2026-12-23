import { useState } from "react";
import type { RunListItem } from "./types";
import { api, useApi } from "./api";
import { Link, navigate, fmtDuration, fmtCost, fmtWhen, Elapsed } from "./shared";
import { RunForm } from "./run-launcher";
import { WorkflowBoard } from "./workflow-board";
import { useDesigner, WorkflowDesign } from "./workflow-design";
import { DecisionTag, RunStatus, runStateWord, runTone } from "./runs";
import { t, tr } from "./i18n";
import { Button, cn, Dot, EmptyState, Hint, Notice, Panel, Tabs, Tag, Loading } from "./ui";

export type WorkflowTab = "overview" | "details" | "runs";

/**
 * One workflow, three tabs on their own routes: overview (trigger + board —
 * what to act on), steps (how it works, to be read and changed:
 * workflow-design.tsx), runs (every run of this workflow, newest first). The
 * steps end with the delete (into the trash), as does a broken workflow's
 * page. `tell` says something to the agent in the chat beside it.
 */
export function WorkflowView({ slug, tab, tell }: { slug: string; tab: WorkflowTab; tell: (text: string) => Promise<void> }) {
  const wf = useApi("workflows.get", { slug });
  const designer = useDesigner(wf);
  // A launch from this page stays here; the poll tightens until the new
  // run is on the board (and stays tight while any run of this workflow is live).
  const [launchedAt, setLaunchedAt] = useState(0);
  const [liveCount, setLiveCount] = useState(0);
  const runsData = useApi("runs.list", {}, { fast: liveCount > 0 || Date.now() - launchedAt < 20_000 });

  if (!wf) return <Loading />;
  if (wf.error) {
    return (
      <EmptyState>
        <Tag tone="bad">{t("broken workflow")}</Tag>
        <pre className="mt-3 text-left">{wf.error}</pre>
        <div className="mt-4 flex justify-center">
          <DeleteWorkflow slug={wf.slug} />
        </div>
      </EmptyState>
    );
  }

  const agentIdx = new Map(wf.agents.map((a, i) => [a.id, i % 4]));
  const runs = (runsData?.runs ?? []).filter((r) => r.workflow === wf.name || r.workflow === wf.slug);
  const base = `/workflows/${encodeURIComponent(wf.slug)}`;
  const live = runs.filter((r) => r.status === "running").length;
  if (live !== liveCount) setLiveCount(live);

  return (
    <>
      <header className="mb-5 flex flex-wrap items-start gap-x-6 gap-y-2.5">
        {/* The steps have the description as a field of its own. */}
        {tab !== "details" && wf.description && <p className="m-0 max-w-[90ch] min-w-[240px] flex-1 text-base text-fg-2">{wf.description}</p>}
        <span className="ml-auto" />
        <Tabs
          bare
          label={t("Workflow sections")}
          value={tab}
          items={[
            { id: "overview", href: base, label: t("Overview") },
            { id: "details", href: `${base}/details`, label: t("Steps") },
            { id: "runs", href: `${base}/runs`, label: tr("Runs <1>({n})</1>", { n: runs.length }, <span className="tabular-nums" />) },
          ]}
        />
      </header>

      {tab === "overview" && (
        <>
          <div className="run-panel mb-[18px]">
            <RunForm
              slug={wf.slug}
              usesRequest={wf.usesRequest}
              initialRequest={runs[0]?.request}
              onLaunched={() => setLaunchedAt(Date.now())}
              // Entering a workflow is to run it (Lukas, 2026-12-17): the request is ready to be typed.
              autoFocus
            />
            {designer?.dirty && (
              <Hint className="mt-2 block px-2">
                {tr("A run uses the saved workflow: your <1>unsaved changes</1> are not in it.", {}, <Link href={`${base}/details`} className="text-fg underline" />)}
              </Hint>
            )}
          </div>

          <Panel
            title={
              live > 0
                ? tr("Board <1>({n} runs, {live} live)</1>", { n: runs.length, live }, <span className="tabular-nums" />)
                : tr("Board <1>({n} runs)</1>", { n: runs.length }, <span className="tabular-nums" />)
            }
            actions={
              runs[0] && (
                <Button size="sm" variant="quiet" href={`${base}/runs`} >
                  {t("All runs ↗")}
                </Button>
              )
            }
          >
            <WorkflowBoard wf={wf} runs={runs} agentIdx={agentIdx} runsHref={`${base}/runs`} />
          </Panel>
        </>
      )}

      {tab === "details" && designer && <WorkflowDesign d={designer} tell={tell} footer={<DeleteWorkflow slug={wf.slug} />} />}

      {tab === "runs" && <RunList runs={runs} />}
    </>
  );
}

/** Delete, confirmed in place: the workflow goes to the trash (#/trash puts it back). */
function DeleteWorkflow({ slug }: { slug: string }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const remove = async () => {
    setBusy(true);
    setError("");
    try {
      const r = await api.request("workflows.delete", { slug });
      if (!r.ok) throw new Error(r.error || t("Failed"));
      navigate("/?view=workflows", { replace: true, leave: true });
    } catch (err) {
      setError((err as Error).message);
      setConfirm(false);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {!confirm ? (
          <Button variant="danger" icon="delete" onClick={() => setConfirm(true)} title={t("Move the workflow's folder to the trash")}>
            {t("Delete workflow")}
          </Button>
        ) : (
          <>
            <Button variant="danger" icon="delete" busy={busy} onClick={() => void remove()}>
              {t("Confirm delete")}
            </Button>
            <Button variant="quiet" onClick={() => setConfirm(false)}>{t("Cancel")}</Button>
            <Hint>{t("Its runs stay; the trash can put it back")}</Hint>
          </>
        )}
      </div>
      {error && <Notice tone="bad">{error}</Notice>}
    </div>
  );
}

/** Every run of the workflow, newest first — the board's cards as a flat list. */
function RunList({ runs }: { runs: RunListItem[] }) {
  if (runs.length === 0) return <EmptyState>{t("No runs of this workflow yet")}</EmptyState>;
  return (
    <div className="@container flex flex-col gap-2">
      {runs.map((r) => {
        const total = r.phasesTotal ?? 0;
        const pct = total > 0 ? Math.round((r.phasesDone / total) * 100) : r.status === "ok" ? 100 : 0;
        return (
          <Link
            key={r.id}
            href={`/runs/${r.id}`}
            className="run-card grid grid-cols-[12px_200px_1fr_auto] items-center gap-x-4 gap-y-2 rounded-card border border-line bg-surface px-5 py-3.5 text-inherit no-underline transition-colors hover:bg-surface-2 @max-[640px]:grid-cols-[12px_1fr]"
          >
            <Dot tone={runTone(r.status)} title={runStateWord(r.status)} />
            <span className="font-mono text-sm text-fg-2">{r.id.replace(/^run-/, "")}</span>
            <span className="min-w-0 truncate text-fg" title={r.request}>
              {r.status === "running" && r.currentPhase ? r.currentPhase : (r.request ?? "")}
            </span>
            <span className="flex items-center gap-3.5 font-mono text-xs tabular-nums text-fg-2 @max-[640px]:col-span-2">
              {r.awaitingDecision && <DecisionTag />}
              <RunStatus status={r.status} />
              <span className="h-1 w-[90px] overflow-hidden rounded-full bg-surface-2" title={total ? t("{done} / {total} steps", { done: r.phasesDone, total }) : t("{done} steps", { done: r.phasesDone })}>
                <i className={cn("block h-full rounded-full", r.status === "ok" ? "bg-ok" : r.status === "failed" ? "bg-bad" : "bg-accent")} style={{ width: `${pct}%` }} />
              </span>
              <span>{r.status === "running" ? <Elapsed since={r.startedAt} /> : fmtDuration(r.durationMs)}</span>
              <span>{fmtCost(r.costUsd)}</span>
              <span>{fmtWhen(r.startedAt)}</span>
            </span>
          </Link>
        );
      })}
    </div>
  );
}
