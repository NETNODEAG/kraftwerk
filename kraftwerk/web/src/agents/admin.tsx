import { useState } from "react";
import type { Agent } from "../types";
import { useApi } from "../api";
import { fmtAgo, Icon, Link } from "../shared";
import { Button, Dot, EmptyState, IconButton, Page, PageHeader, Panel, Tag, TextField } from "../ui";
import { t, tn } from "../i18n";

/**
 * Every agent of the workspace on one page (#/settings/agents): who they
 * are, what they run on, what they are linked to and what they are doing —
 * the admin's view, next to the rail's list that is for talking to them.
 * Archived agents are listed too, set back.
 */
export function AgentsAdmin() {
  const data = useApi("agents.list", {}, { interval: 30_000 });
  const status = useApi("agents.status", {}, { interval: 15_000 });
  const [q, setQ] = useState("");

  const all = data?.agents ?? [];
  const needle = q.trim().toLowerCase();
  const shown = all
    .filter((a) => !needle || [a.name, a.slug, a.description, a.group, a.harness, a.model].some((v) => v?.toLowerCase().includes(needle)))
    .sort((a, b) => Number(!!a.archived) - Number(!!b.archived) || (a.group ?? "").localeCompare(b.group ?? "") || a.name.localeCompare(b.name));
  const active = all.filter((a) => !a.archived).length;

  return (
    <Page className="max-w-[1160px] px-6 py-6">
      <PageHeader
        icon={<Icon name="smart_toy" className="text-[28px] text-fg-2" />}
        title={t("Agents")}
        sub={data ? (all.length > active ? t("{active} active · {archived} archived", { active, archived: all.length - active }) : t("{active} active", { active })) : undefined}
        actions={
          <>
            {all.length > 0 && <TextField aria-label={t("Filter agents")} placeholder={t("Filter")} value={q} onChange={(e) => setQ(e.target.value)} className="w-[200px]" />}
            <Button variant="primary" icon="add" href="/agents/new">{t("New agent")}</Button>
          </>
        }
      />
      <Panel>
        {!data ? (
          <EmptyState>{t("Loading…")}</EmptyState>
        ) : all.length === 0 ? (
          <EmptyState icon="smart_toy">{t("No agents yet. Create the first one with \"new agent\".")}</EmptyState>
        ) : shown.length === 0 ? (
          <EmptyState>{t("No agent matches \"{q}\".", { q })}</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="agents-admin w-full border-collapse text-sm">
              <thead>
                <tr className="text-left text-2xs tracking-[0.5px] text-fg-2 uppercase [&>th]:px-[18px] [&>th]:py-2.5 [&>th]:font-medium">
                  <th>{t("Agent")}</th>
                  <th>{t("Group")}</th>
                  <th>{t("Runs on")}</th>
                  <th>{t("Linked@@several agents")}</th>
                  <th>{t("Now")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {shown.map((a) => (
                  <Row key={a.slug} a={a} st={status?.[a.slug]} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </Page>
  );
}

interface Status {
  waiting: unknown[];
  working: unknown[];
  nextRoutine?: { id: string; name: string; at: string };
  lastActiveAt?: string;
}

function Row({ a, st }: { a: Agent; st?: Status }) {
  const href = `/agents/${encodeURIComponent(a.slug)}`;
  const folders = a.files?.length ?? 0;
  const linked = [
    [a.workflows.length, "workflow", tn(a.workflows.length, "{n} workflow", "{n} workflows")],
    [a.knowledge.length, "knowledge", t("{n} knowledge", { n: a.knowledge.length })],
    [a.vibeables.length, "app", tn(a.vibeables.length, "{n} app", "{n} apps")],
    [folders, "folder", tn(folders, "{n} folder", "{n} folders")],
  ].filter(([n]) => n) as [number, string, string][];
  return (
    <tr className={`border-t border-line align-top [&>td]:px-[18px] [&>td]:py-3 ${a.archived ? "opacity-60" : ""}`} data-agent={a.slug}>
      <td className="max-w-[340px]">
        <Link href={href} className="flex items-start gap-2.5 text-fg no-underline hover:text-accent">
          <span className="text-[18px] leading-5">{a.emoji || "🤖"}</span>
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="flex items-center gap-2 font-medium">
              {a.name} {a.archived && <Tag>{t("archived")}</Tag>}
            </span>
            {a.description && <span className="line-clamp-2 text-xs text-fg-2">{a.description}</span>}
          </span>
        </Link>
      </td>
      <td className="whitespace-nowrap text-fg-2">{a.group ?? "—"}</td>
      <td className="whitespace-nowrap">
        {a.harness}
        {(a.model || a.effort) && <div className="text-xs text-fg-2">{[a.model, a.effort].filter(Boolean).join(" · ")}</div>}
      </td>
      <td className="text-xs text-fg-2">
        {linked.length === 0 && a.skills === undefined ? "—" : linked.map(([, what, label]) => <div key={what}>{label}</div>)}
        {a.skills !== undefined && <div title={t("Its skill allowlist; agents without one may use every skill")}>{a.skills.length === 0 ? t("No skills") : tn(a.skills.length, "{n} skill allowed", "{n} skills allowed")}</div>}
      </td>
      <td className="whitespace-nowrap text-xs text-fg-2">
        {st?.waiting.length ? (
          <span className="inline-flex items-center gap-1.5 text-fg"><Dot tone="ask" /> {t("waiting for you")}</span>
        ) : st?.working.length ? (
          <span className="inline-flex items-center gap-1.5 text-fg"><Dot tone="working" /> {t("working")}</span>
        ) : st?.lastActiveAt ? (
          <>{t("active {ago}", { ago: fmtAgo(st.lastActiveAt) })}</>
        ) : (
          t("never used")
        )}
        {st?.nextRoutine && <div title={st.nextRoutine.at}>⏰ {st.nextRoutine.name}</div>}
      </td>
      <td className="whitespace-nowrap text-right">
        <IconButton icon="edit" label={t("Edit {name}", { name: a.name })} size="sm" href={`${href}/edit`} />
      </td>
    </tr>
  );
}
