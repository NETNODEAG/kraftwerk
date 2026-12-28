import { useEffect, useMemo, useState } from "react";
import { marked } from "marked";
import { asHtml, NO_HTML, safeHtml } from "./safe-html";
import type { SkillDetail, SkillInfo } from "./types";
import { api, useApi } from "./api";
import { navigate } from "./shared";
import { ChatCard, startChat, useOpen } from "./chat-card";
import { useOwner, useStartSettings, WhoPicker } from "./start-settings";
import { FocusComposer, FocusPage, useFocused } from "./focus-page";
import { EmptyState, Fact, Facts, Panel, Pre, Tabs, Tag, Loading } from "./ui";
import { t, tr } from "./i18n";
import { useDraft } from "./drafts";

/**
 * Skills: browsable instruction packages. Workspace skills (the kraftwerk
 * skills root, git-tracked and shared with the team) come first; skills
 * from .claude/skills and the personal ~/.claude/skills are listed below
 * as machine-/repo-local extras, clearly separated.
 */

const SOURCE_LABEL: Record<SkillInfo["source"], string> = {
  workspace: t("workspace"),
  project: ".claude",
  user: t("global"),
  agent: t("agent"),
};

function sourceTag(source: SkillInfo["source"]) {
  return <Tag tone={source === "workspace" ? "ok" : source === "agent" ? "accent" : "neutral"}>{SOURCE_LABEL[source]}</Tag>;
}

export function SkillsScreen({ name }: { name?: string }) {
  // A skill's page is its focus mode; the list of skills is a view of the workpane, where a bare #/skills leads.
  useEffect(() => {
    if (!name) navigate("/?view=skills", { replace: true, leave: true });
  }, [name]);
  if (!name) return <Loading />;
  return (
    <FocusPage
      key={name}
      thing={`skills:${name}`}
      label={t("Skill {name}", { name })}
      // The skill's own "use this skill" window is the composer: the chat starts with its command.
      own
      hint={t("Starts with the skill's command")}
      empty={t("Use this skill: add what it should work on and who does it. The chat opens here, beside the skill.")}
    >
      <SkillView key={name} name={name} />
    </FocusPage>
  );
}

/* ---------- detail ---------- */

export function SkillView({ name }: { name: string }) {
  const [skill, setSkill] = useState<SkillDetail | null>(null);
  const [gone, setGone] = useState(false);
  const [view, setView] = useState<"rendered" | "source">("rendered");
  // Strip the frontmatter for the rendered view; the source tab shows the full file.
  const body = useMemo(
    () => (skill ? skill.content.replace(/^---\r?\n[\s\S]*?\r?\n---(\r?\n|$)/, "") : ""),
    [skill?.content]
  );
  const html = useMemo(
    () => (skill ? safeHtml(marked.parse(body, { async: false })) : NO_HTML),
    [body]
  );

  useEffect(() => {
    api.call("skills.get", { name }).then(setSkill, () => setGone(true));
  }, [name]);

  if (gone) return <EmptyState icon="extension">{t("Skill not found")}</EmptyState>;
  if (!skill) return <Loading />;

  return (
    <div className="agent-view @container flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {sourceTag(skill.source)}
      </div>
      {skill.description && <p className="-mt-2 mb-0 mx-0.5 text-sm leading-[1.6] text-fg-2">{skill.description}</p>}

      <FocusComposer>
        <SkillRun name={skill.name} />
      </FocusComposer>

      <div className="grid grid-cols-[minmax(0,1fr)_320px] items-start gap-4 @max-[760px]:grid-cols-1">
        <Panel
          className="min-w-0"
          title="SKILL.md"
          actions={
            <Tabs
              bare
              label={t("SKILL.md view")}
              value={view}
              onChange={setView}
              items={[
                { id: "rendered", label: t("Rendered") },
                { id: "source", label: t("Source@@where it comes from") },
              ]}
            />
          }
        >
          {view === "rendered" ? (
            <div
              className="md-body h-auto overflow-visible [&_a]:text-accent [&_a]:underline [&_a]:underline-offset-2"
              dangerouslySetInnerHTML={asHtml(html)}
            />
          ) : (
            <Pre className="max-h-[560px]">{skill.content.trim() || t("(empty)")}</Pre>
          )}
        </Panel>

        <aside className="flex min-w-0 flex-col gap-4">
          <Panel title={t("About")}>
            <Facts>
              <Fact label={t("Source@@where it comes from")}>
                {skill.source === "workspace"
                  ? t("Workspace — git-tracked, shared with the team")
                  : skill.source === "project"
                    ? t("Repo .claude/skills — tracked, but outside the workspace root")
                    : t("Global ~/.claude/skills — only on this machine")}
              </Fact>
              <Fact label={t("Path")} mono>
                <span title={skill.path}>{skill.path}</span>
              </Fact>
              <Fact label={t("Invoke")}>
                <span>
                  {tr("<1>/{name}</1> in any session", { name: skill.name }, <code />)}
                </span>
              </Fact>
              {skill.files.length > 0 && (
                <Fact label={t("Bundled files")} mono>
                  {skill.files.map((f) => (
                    <span key={f} className="block w-full">
                      {f}
                    </span>
                  ))}
                </Fact>
              )}
            </Facts>
          </Panel>
        </aside>
      </div>
    </div>
  );
}

/**
 * Use the skill from where it is read: a small chat window that starts
 * with the skill's command, takes what the user adds to it, and sends both
 * as the first message of a new chat — with Ralv, or with an agent picked
 * here. Agents whose skill allowlist leaves this skill out are not offered.
 */
export function SkillRun({ name }: { name: string }) {
  // In focus mode the window is the chat panel's composer: narrow, and the chat opens right there.
  const focused = useFocused();
  const agents = useApi("agents.list", {}, { interval: 30_000 });
  const open = useOpen();
  const [who, setWho] = useState("");
  const on = useStartSettings(useOwner(who || undefined));
  const [text, setText] = useDraft(`skills:${name}`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const roster = (agents?.agents ?? []).filter((a) => !a.archived && (a.skills === undefined || a.skills.includes(name)));

  const send = async (files: File[]) => {
    setBusy(true);
    setError("");
    const r = await startChat({ who: who || undefined, harness: on.harness, config: on.config, text: `/${name}${text.trim() ? ` ${text.trim()}` : ""}`, files });
    setBusy(false);
    if ("error" in r) return setError(r.error), false;
    setText("");
    open(r.href);
  };

  return (
    <ChatCard
      label={t("Use this skill")}
      className="skill-run"
      chip={`/${name}`}
      chipTitle={t("The skill's command: the message starts with it")}
      value={text}
      onChange={setText}
      inputLabel={t("What to do with the skill")}
      placeholder={t("Add what it should work on (optional)")}
      onSend={send}
      sendLabel={t("Send to a new chat")}
      busy={busy}
      error={error}
      who={who}
      onWho={(slug) => roster.some((a) => a.slug === slug) && setWho(slug)}
      attach
      controls={<WhoPicker value={who} onChange={setWho} agents={roster} />}
      expert={on.line}
      hint={focused ? undefined : t("Starts a new chat")}
    />
  );
}
