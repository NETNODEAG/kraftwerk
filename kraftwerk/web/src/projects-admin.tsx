import { useState } from "react";
import { api, failure, useApi } from "./api";
import { fmtAgo } from "./shared";
import type { ProjectsView } from "./types";
import { Button, Checkbox, Notice, Select, Tag, Tr, TitleCell, AdminList } from "./ui";
import { STATUS_LABEL } from "./project-shared";
import { t, tn } from "./i18n";

type Project = ProjectsView["projects"][number];
type Status = Project["status"];

const STATUSES: Status[] = ["active", "paused", "done", "archived"];
const MARK: Record<Status, string> = { active: "📁", paused: "⏸️", done: "✅", archived: "🗄️" };

/**
 * Every project of the workspace on one page (#/settings/projects): its
 * goal, status, team and last change — the admin's view. The status is set
 * here; an archived project leaves the projects' view (it stays on disk, in search
 * and here, and comes back by setting it active again).
 */
export function ProjectsAdmin() {
  const [refresh, setRefresh] = useState(0);
  const data = useApi("projects.list", {}, { interval: 30_000, refresh });
  const agents = useApi("agents.list", {}, { interval: 60_000 });
  const [q, setQ] = useState("");
  const [showArchived, setShowArchived] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const all = data?.projects ?? [];
  const needle = q.trim().toLowerCase();
  const archived = all.filter((p) => p.status === "archived").length;
  const shown = all
    .filter((p) => showArchived || p.status !== "archived")
    .filter((p) => !needle || [p.title, p.slug, p.goal].some((v) => v?.toLowerCase().includes(needle)))
    // Live work first, the archive last; by title within.
    .sort((a, b) => STATUSES.indexOf(a.status) - STATUSES.indexOf(b.status) || a.title.localeCompare(b.title));
  const agentName = (slug: string) => {
    const a = agents?.agents.find((x) => x.slug === slug);
    return a ? `${a.emoji || "🤖"} ${a.name}` : slug;
  };

  const setStatus = async (p: Project, status: Status) => {
    setBusy(p.slug);
    setError("");
    try {
      const r = await api.request("projects.save", { slug: p.slug, body: { status } });
      if (!r.ok) throw new Error(failure(r));
      setRefresh((n) => n + 1);
    } catch (err) {
      setError(`${p.title}: ${(err as Error).message}`);
    } finally {
      setBusy("");
    }
  };

  return (
    <AdminList
      icon="folder_special"
      title={t("Projects")}
      sub={data ? `${tn(all.length, "{n} project", "{n} projects")}${archived ? ` · ${t("{n} archived", { n: archived })}` : ""}` : undefined}
      filterLabel={t("filter projects")}
      q={q}
      onQ={setQ}
      tools={archived > 0 && <Checkbox checked={showArchived} onChange={setShowArchived}>{t("show archived")}</Checkbox>}
      action={<Button variant="primary" icon="add" href="/projects/new">{t("new project")}</Button>}
      notice={error && <Notice tone="bad">{error}</Notice>}
      loading={!data}
      total={all.length}
      shown={shown.length}
      empty={<>{t("No projects yet. Create the first one with \"new project\".")}</>}
      noMatch={needle ? t("No project matches \"{q}\".", { q }) : t("Every project is archived.")}
      name="projects-admin"
      columns={[t("project"), t("status"), t("agents"), t("changed"), ""]}
    >
      {shown.map((p) => (
        <Tr key={p.slug} dim={p.status === "archived"} data-project={p.slug}>
          <TitleCell wide href={`/projects/${encodeURIComponent(p.slug)}`} title={<><span aria-hidden>{MARK[p.status]}</span> {p.title}</>} tags={p.configError && <Tag tone="bad" title={p.configError}>{t("error")}</Tag>} sub={p.goal || t("no goal written yet")} />
          <td className="whitespace-nowrap">
            <Select aria-label={t("status of {title}", { title: p.title })} value={p.status} disabled={busy === p.slug} onChange={(e) => void setStatus(p, e.target.value as Status)} className="h-8 w-[120px] text-sm">
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABEL[s] ?? s}
                </option>
              ))}
            </Select>
          </td>
          <td className="text-xs text-fg-2">
            {(p.agents ?? []).length === 0 ? "—" : (p.agents ?? []).map((slug) => <div key={slug}>{agentName(slug)}</div>)}
          </td>
          <td className="whitespace-nowrap text-xs text-fg-2" title={p.updatedAt}>{p.updatedAt ? fmtAgo(p.updatedAt) : "—"}</td>
          <td className="whitespace-nowrap text-right">
            <Button size="sm" variant="quiet" icon={p.status === "archived" ? "unarchive" : "archive"} busy={busy === p.slug} disabled={!!busy} onClick={() => void setStatus(p, p.status === "archived" ? "active" : "archived")} title={p.status === "archived" ? t("back to active: it shows in the rail again") : t("archive: it leaves the rail, its folder stays")}>
              {p.status === "archived" ? t("unarchive") : t("archive")}
            </Button>
          </td>
        </Tr>
      ))}
    </AdminList>
  );
}
