import { useState } from "react";
import { useApi, type ApiResult } from "./api";
import { fmtAgo } from "./shared";
import { Button, Tr, TitleCell, AgentLinks, AdminList } from "./ui";
import { t, tn } from "./i18n";

type Bundle = ApiResult<"knowledge.list">["bundles"][number];
type Agent = ApiResult<"agents.list">["agents"][number];

/**
 * Every knowledge bundle of the workspace on one page
 * (#/settings/knowledge): how many pages it holds, when it last changed
 * and which agents work from it — the admin's view. A row opens the bundle.
 */
export function KnowledgeAdmin() {
  const data = useApi("knowledge.list", {}, { interval: 30_000 });
  const agents = useApi("agents.list", {}, { interval: 30_000 });
  const [q, setQ] = useState("");

  const all = data?.bundles ?? [];
  const needle = q.trim().toLowerCase();
  const shown = all.filter((b) => !needle || b.name.toLowerCase().includes(needle)).sort((a, b) => a.name.localeCompare(b.name));
  const pages = all.reduce((n, b) => n + b.concepts, 0);
  const usedBy = (b: Bundle): Agent[] => (agents?.agents ?? []).filter((a) => !a.archived && a.knowledge.includes(b.name));

  return (
    <AdminList
      icon="menu_book"
      title={t("Knowledge")}
      sub={data ? `${tn(all.length, "{n} bundle", "{n} bundles")} · ${tn(pages, "{n} page", "{n} pages")}` : undefined}
      filterLabel={t("Filter knowledge")}
      q={q}
      onQ={setQ}
      action={<Button variant="primary" size="sm" icon="add" href="/knowledge/new">{t("New bundle")}</Button>}
      loading={!data}
      total={all.length}
      shown={shown.length}
      empty={<>{t("No knowledge yet. Create the first bundle with \"new bundle\".")}</>}
      noMatch={<>{t("No bundle matches \"{q}\".", { q })}</>}
      name="knowledge-admin"
      columns={[t("Bundle"), t("Pages"), t("Changed"), t("Used by")]}
    >
      {shown.map((b) => (
        <Row key={b.name} b={b} usedBy={agents ? usedBy(b) : undefined} />
      ))}
    </AdminList>
  );
}

function Row({ b, usedBy }: { b: Bundle; usedBy?: Agent[] }) {
  return (
    <Tr data-bundle={b.name}>
      <TitleCell href={`/knowledge/${encodeURIComponent(b.name)}`} title={b.name} sub={b.okfVersion && `OKF ${b.okfVersion}`} />
      <td className="whitespace-nowrap text-fg-2 tabular-nums">{b.concepts}</td>
      <td className="whitespace-nowrap text-xs text-fg-2" title={b.updatedAt}>{fmtAgo(b.updatedAt)}</td>
      <td className="text-xs text-fg-2">
        <AgentLinks agents={usedBy} />
      </td>
    </Tr>
  );
}
