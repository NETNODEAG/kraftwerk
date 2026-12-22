import { useState } from "react";
import { useApi, type ApiResult } from "./api";
import { fmtAgo } from "./shared";
import { Button, Tag, Tr, TitleCell, AgentLinks, AdminList } from "./ui";
import { t } from "./i18n";

type Skill = ApiResult<"skills.list">["skills"][number];
type Agent = ApiResult<"agents.list">["agents"][number];

/** Where a skill was found, in words. */
const SOURCES: Record<Skill["source"], { label: string; title: string }> = {
  workspace: { label: t("workspace"), title: t("The workspace's skills root") },
  project: { label: t("project"), title: t(".claude/skills of the workspace") },
  user: { label: t("personal"), title: t("~/.claude/skills on this machine") },
  agent: { label: t("agent"), title: t("An agent's own skills folder") },
};
const ORDER: Skill["source"][] = ["workspace", "project", "agent", "user"];

/**
 * Every skill the workspace finds on one page (#/settings/skills): what it
 * is for, where it comes from and which agents are limited to it — the
 * admin's view. A row opens the skill.
 */
export function SkillsAdmin() {
  const data = useApi("skills.list", {}, { interval: 30_000 });
  const agents = useApi("agents.list", {}, { interval: 30_000 });
  const [q, setQ] = useState("");

  const all = data?.skills ?? [];
  const needle = q.trim().toLowerCase();
  const shown = all
    .filter((s) => !needle || [s.name, s.description, SOURCES[s.source].label, s.agent].some((v) => v?.toLowerCase().includes(needle)))
    // The workspace's own first, the personal ones last, by name.
    .sort((a, b) => ORDER.indexOf(a.source) - ORDER.indexOf(b.source) || a.name.localeCompare(b.name));
  const own = all.filter((s) => s.source !== "user").length;
  const agentName = (slug?: string) => agents?.agents.find((a) => a.slug === slug)?.name ?? slug;
  // Agents with a skill allowlist that names it; agents without one may use every skill.
  const limitedTo = (s: Skill): Agent[] => (agents?.agents ?? []).filter((a) => !a.archived && a.skills?.includes(s.name));

  return (
    <AdminList
      icon="extension"
      title={t("Skills")}
      sub={data ? (all.length > own ? t("{own} in the workspace · {personal} personal", { own, personal: all.length - own }) : t("{own} in the workspace", { own })) : undefined}
      filterLabel={t("Filter skills")}
      q={q}
      onQ={setQ}
      action={<Button variant="primary" size="sm" icon="add" href="/agents/chats" title={t("Ask Ralv to make a skill")}>{t("New skill")}</Button>}
      loading={!data}
      total={all.length}
      shown={shown.length}
      empty={<>{t("No skills yet. Ask Ralv to make the first one with \"new skill\".")}</>}
      noMatch={<>{t("No skill matches \"{q}\".", { q })}</>}
      name="skills-admin"
      columns={[t("Skill"), t("Source@@where it comes from"), t("Limited to"), t("Changed")]}
    >
      {shown.map((s) => (
        <Row key={`${s.source}:${s.agent ?? ""}:${s.name}`} s={s} owner={agentName(s.agent)} limitedTo={agents ? limitedTo(s) : undefined} />
      ))}
    </AdminList>
  );
}

function Row({ s, owner, limitedTo }: { s: Skill; owner?: string; limitedTo?: Agent[] }) {
  const src = SOURCES[s.source];
  return (
    <Tr data-skill={s.name}>
      <TitleCell wide href={`/skills/${encodeURIComponent(s.name)}`} title={`/${s.name}`} sub={s.description} />
      <td className="whitespace-nowrap text-xs">
        <Tag title={`${src.title} — ${s.dir}`}>{src.label}</Tag>
        {s.source === "agent" && owner && <div className="mt-0.5 text-fg-2">{owner}</div>}
      </td>
      <td className="text-xs text-fg-2" title={t("Agents whose skill allowlist names it; agents without an allowlist may use every skill")}>
        <AgentLinks agents={limitedTo} />
      </td>
      <td className="whitespace-nowrap text-xs text-fg-2" title={s.updatedAt}>{fmtAgo(s.updatedAt)}</td>
    </Tr>
  );
}
