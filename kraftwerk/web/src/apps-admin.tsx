import { useState } from "react";
import { useApi, type ApiResult } from "./api";
import { fmtAgo } from "./shared";
import { Button, Tag, Tr, TitleCell, AgentLinks, AdminList } from "./ui";

type App = ApiResult<"vibeables.list">["vibeables"][number];
type Agent = ApiResult<"agents.list">["agents"][number];

/**
 * Every app (vibeable) of the workspace on one page (#/settings/apps):
 * what its preview shows, which agents work on it and when it last
 * changed — the admin's view. A row opens the app.
 */
export function AppsAdmin() {
  const data = useApi("vibeables.list", {}, { interval: 30_000 });
  const agents = useApi("agents.list", {}, { interval: 30_000 });
  const [q, setQ] = useState("");

  const all = data?.vibeables ?? [];
  const needle = q.trim().toLowerCase();
  const shown = all.filter((v) => !needle || [v.slug, v.dev].some((x) => x?.toLowerCase().includes(needle))).sort((a, b) => a.slug.localeCompare(b.slug));
  const broken = all.filter((v) => v.configError).length;
  const usedBy = (v: App): Agent[] => (agents?.agents ?? []).filter((a) => !a.archived && a.vibeables.includes(v.slug));

  return (
    <AdminList
      icon="web"
      title="Apps"
      sub={data ? `${all.length} app${all.length === 1 ? "" : "s"}${broken ? ` · ${broken} unreadable` : ""}` : undefined}
      filterLabel="filter apps"
      q={q}
      onQ={setQ}
      action={<Button variant="primary" icon="add" href="/vibeables/new">new app</Button>}
      loading={!data}
      total={all.length}
      shown={shown.length}
      empty={data?.error ?? 'No apps yet. Create the first one with "new app".'}
      noMatch={<>No app matches "{q}".</>}
      name="apps-admin"
      columns={["app", "preview", "used by", "changed"]}
    >
      {shown.map((v) => (
        <Row key={v.slug} v={v} usedBy={agents ? usedBy(v) : undefined} />
      ))}
    </AdminList>
  );
}

function Row({ v, usedBy }: { v: App; usedBy?: Agent[] }) {
  return (
    <Tr data-app={v.slug}>
      <TitleCell href={`/vibeables/${encodeURIComponent(v.slug)}`} title={v.slug} tags={v.configError && <Tag tone="bad" title={v.configError}>error</Tag>} sub={v.path} subTitle={v.path} />
      <td className="whitespace-nowrap">
        {v.dev ? (
          <>
            dev server
            <div className="text-xs text-fg-2"><code>{v.dev}</code></div>
          </>
        ) : v.hasIndex ? (
          "static page"
        ) : (
          <span className="text-fg-2" title="no index.html in the served folder and no dev command">nothing to show yet</span>
        )}
      </td>
      <td className="text-xs text-fg-2">
        <AgentLinks agents={usedBy} />
      </td>
      <td className="whitespace-nowrap text-xs text-fg-2" title={v.updatedAt}>{fmtAgo(v.updatedAt)}</td>
    </Tr>
  );
}
