/**
 * What every chat-start field (chat-card.tsx) offers besides the text, the same everywhere:
 *
 * - `WhoPicker`: who the chat is with, the default (Ralv, a project's assistant, the agent whose page it
 *   is) or one of the agents.
 * - `ProjectPicker`: which project it is filed under, only as wide as its text.
 * - `useStartSettings`: the expert line under the card's row (expert mode only): which harness, model and
 *   thinking depth the chat starts with. With an agent or a project it shows that one's own settings
 *   (agent.yml, project.yml) and the harness as fixed; a pick applies to this chat only (chats.create
 *   `config`). With nobody in particular (Ralv) the harness is a choice too, remembered in this browser.
 */
import { useEffect, useState, type ReactNode } from "react";
import { api, failure, useApi } from "./api";
import { Icon, useExpertMode } from "./shared";
import { cn, Popover, Select } from "./ui";
import type { Agent, ChatAgentId, ConfigOption } from "./types";
import { kept } from "./storage";
import { t } from "./i18n";

/** A quiet select in the card's row, as wide as what it shows. */
export const QUIET_SELECT = "h-8 w-auto max-w-[240px] [field-sizing:content] rounded-full border-0 bg-transparent px-2.5 pr-1 text-sm font-medium hover:bg-surface-2";
/** The same, smaller, for the expert line. */
const LINE_SELECT = "h-7 w-auto max-w-[260px] [field-sizing:content] rounded-full border-0 bg-transparent px-2 pr-0.5 text-xs text-fg-2 hover:bg-surface-2 hover:text-fg";

/* ---------- who ---------- */

export interface Someone {
  emoji: string;
  name: string;
  /** One line under the name in the menu. */
  sub?: string;
}

export const RALV: Someone = { emoji: "🎩", name: "Ralv", sub: t("chief of staff: knows the workspace, advises, launches things") };

/** Who the chat is with: the default or one of the agents, as a menu with each one's role. */
export function WhoPicker({
  value,
  onChange,
  agents,
  byDefault = RALV,
  firstGroup,
  label = t("chat with"),
}: {
  value: string;
  onChange: (slug: string) => void;
  agents: Pick<Agent, "slug" | "name" | "emoji" | "description">[];
  byDefault?: Someone;
  /** Agents to list first under their own heading (a project's team). */
  firstGroup?: { label: string; slugs: Set<string> };
  label?: string;
}) {
  const picked = value ? agents.find((a) => a.slug === value) : undefined;
  const first = firstGroup ? agents.filter((a) => firstGroup.slugs.has(a.slug)) : [];
  const others = firstGroup ? agents.filter((a) => !firstGroup.slugs.has(a.slug)) : agents;
  const item = (key: string, s: Someone, on: boolean, pick: () => void, close: () => void) => (
    <WhoItem
      key={key}
      {...s}
      on={on}
      onClick={() => {
        pick();
        close();
      }}
    />
  );
  return (
    <Popover
      className="max-h-[50vh] overflow-y-auto"
      trigger={({ open, toggle }) => (
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={label}
          title={picked?.description ?? byDefault.sub}
          className="inline-flex h-8 max-w-[240px] flex-none cursor-pointer items-center gap-1 rounded-full border-0 bg-transparent px-2.5 text-sm font-medium text-fg transition-colors hover:bg-surface-2"
          onClick={toggle}
        >
          <span className="truncate">{picked ? `${picked.emoji || "🤖"} ${picked.name}` : `${byDefault.emoji} ${byDefault.name}`}</span>
          <Icon name="expand_more" className="ms-sm flex-none text-fg-2" />
        </button>
      )}
    >
      {(close) => (
        <>
          {item("", { ...byDefault, name: t("{name} (default)", { name: byDefault.name }) }, !value, () => onChange(""), close)}
          {first.length > 0 && firstGroup && <MenuHead>{firstGroup.label}</MenuHead>}
          {first.map((a) => item(a.slug, { emoji: a.emoji || "🤖", name: a.name, sub: a.description }, value === a.slug, () => onChange(a.slug), close))}
          {others.length > 0 && (agents.length > 0 || first.length > 0) && <MenuHead>{first.length > 0 ? t("other agents") : t("agents")}</MenuHead>}
          {others.map((a) => item(a.slug, { emoji: a.emoji || "🤖", name: a.name, sub: a.description }, value === a.slug, () => onChange(a.slug), close))}
        </>
      )}
    </Popover>
  );
}

function MenuHead({ children }: { children: ReactNode }) {
  return <div className="mt-1.5 border-t border-line px-2 pt-2 pb-1 text-2xs font-semibold tracking-[0.06em] text-fg-2 uppercase">{children}</div>;
}

function WhoItem({ emoji, name, sub, on, onClick }: Someone & { on: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={on}
      className="flex w-full cursor-pointer items-start gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-surface-2"
      onClick={onClick}
    >
      <span className="w-5 flex-none text-center text-base leading-5">{emoji}</span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-sm font-medium text-fg">{name}</span>
        {sub && <span className="line-clamp-2 text-xs text-fg-2">{sub}</span>}
      </span>
      {on && <Icon name="check" className="ms-sm flex-none text-accent" />}
    </button>
  );
}

/* ---------- where ---------- */

/** Which project the chat is filed under; nothing to pick, nothing shown. */
export function ProjectPicker({
  value,
  onChange,
  projects,
  label = t("in project"),
}: {
  value: string;
  onChange: (slug: string) => void;
  projects: { slug: string; title: string }[];
  label?: string;
}) {
  if (!projects.length) return null;
  return (
    <Select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={QUIET_SELECT}>
      <option value="">📁 {t("no project")}</option>
      {projects.map((p) => (
        <option key={p.slug} value={p.slug}>
          📁 {p.title}
        </option>
      ))}
    </Select>
  );
}

/* ---------- runs on (the expert line) ---------- */

/** Whose settings a chat starts with: an agent's or a project's (absent: nobody's, so the harness is a choice). */
export interface Owner {
  name: string;
  harness: ChatAgentId;
  model?: string;
  effort?: string;
}

const HARNESSES: ChatAgentId[] = ["claude", "codex", "antigravity", "pi"];
const FREE_KEY = "kw-ralv-start";

interface Free {
  harness: ChatAgentId;
  picks: Record<string, string>;
}

function readFree(): Free {
  try {
    const v = kept.json(FREE_KEY, null) as { agent?: ChatAgentId; picks?: Record<string, string> } | null;
    if (v?.agent && HARNESSES.includes(v.agent)) return { harness: v.agent, picks: v.picks ?? {} };
  } catch {
    /* no storage: the defaults */
  }
  return { harness: "claude", picks: {} };
}

function saveFree(f: Free): void {
  // `agent` is the key's old name for the harness: a choice made before stays.
  kept.setJson(FREE_KEY, { agent: f.harness, picks: f.picks });
}

/** What the harness offers (agents.options): asked only while the expert line shows, it starts the harness. */
function useOffered(harness: ChatAgentId, on: boolean) {
  const [offered, setOffered] = useState<{ harness: ChatAgentId; options: ConfigOption[]; error?: string } | null>(null);
  useEffect(() => {
    if (!on) return;
    let alive = true;
    void api.request("agents.options", { query: { agent: harness } }).then((r) => {
      if (alive) setOffered(r.ok ? { harness, options: r.data.options } : { harness, options: [], error: failure(r) });
    });
    return () => {
      alive = false;
    };
  }, [harness, on]);
  const mine = offered?.harness === harness ? offered : null;
  return { options: mine?.options ?? [], loading: on && !mine, error: mine?.error };
}

const kindOf = (o: ConfigOption): "model" | "thinking" => (o.category === "model" ? "model" : "thinking");

/**
 * The harness, model and thinking a new chat starts with, and the expert line that shows them. `owner` is
 * the agent or project the chat is with; without one the harness is picked here (and remembered). Outside
 * expert mode there is no line and no config: the chat starts as its agent, project or Ralv is set up.
 */
export function useStartSettings(owner?: Owner): { harness: ChatAgentId; config?: Record<string, string>; line: ReactNode } {
  const expert = useExpertMode();
  const [free, setFree] = useState<Free>(readFree);
  // An owner's picks are for one chat: a new owner starts from its own settings again.
  const ownerKey = owner ? `${owner.name}\n${owner.harness}` : "";
  const [ownPicks, setOwnPicks] = useState<{ key: string; picks: Record<string, string> }>({ key: ownerKey, picks: {} });
  const picks = owner ? (ownPicks.key === ownerKey ? ownPicks.picks : {}) : free.picks;
  const harness = owner?.harness ?? free.harness;
  const { options, loading, error } = useOffered(harness, expert);

  const pick = (id: string, value: string) => {
    const next = { ...picks };
    if (value) next[id] = value;
    else delete next[id];
    if (owner) setOwnPicks({ key: ownerKey, picks: next });
    else {
      const f = { ...free, picks: next };
      setFree(f);
      saveFree(f);
    }
  };
  const valid = Object.entries(picks).filter(([id, v]) => options.some((o) => o.id === id && o.type === "select" && o.choices.some((c) => c.value === v)));
  const config = expert && valid.length ? Object.fromEntries(valid) : undefined;

  const own = (o: ConfigOption): string | undefined => (kindOf(o) === "model" ? owner?.model : owner?.effort);
  const line = expert ? (
    <div className="start-settings flex min-w-0 flex-wrap items-center gap-x-0.5" role="group" aria-label={t("runs on")}>
      <span aria-hidden className="mx-1 h-4 w-px bg-line phone:hidden" />
      {owner ? (
        <span className="px-2 text-xs text-fg-2" title={t("{name} runs on {harness}", { name: owner.name, harness: owner.harness })}>
          {owner.harness}
        </span>
      ) : (
        <Select
          aria-label={t("harness")}
          value={free.harness}
          onChange={(e) => {
            const f = { harness: e.target.value as ChatAgentId, picks: {} };
            setFree(f);
            saveFree(f);
          }}
          className={LINE_SELECT}
        >
          {HARNESSES.map((h) => (
            <option key={h} value={h}>
              {h}
            </option>
          ))}
        </Select>
      )}
      {loading && <span className="px-2 text-xs text-fg-2">{t("asking {harness} for its models…", { harness })}</span>}
      {error && (
        <span className="max-w-[260px] truncate px-2 text-xs text-fg-2" title={error}>
          {t("{harness} did not answer: its default model", { harness })}
        </span>
      )}
      {options.map((o) => {
        if (o.type !== "select") return null;
        const kind = kindOf(o);
        const mine = own(o);
        const named = (name: string) => (kind === "model" ? t("model: {name}", { name }) : t("thinking: {name}", { name }));
        const base = o.value && o.value !== "default" ? (o.choices.find((c) => c.value === o.value)?.name ?? o.value) : "";
        const fallback = mine
          ? named(`${mine} (${owner!.name})`)
          : base
            ? kind === "model"
              ? t("model: default ({name})", { name: base })
              : t("thinking: default ({name})", { name: base })
            : kind === "model"
              ? t("model: default")
              : t("thinking: default");
        return (
          <Select key={o.id} aria-label={kind === "model" ? t("model") : t("thinking@@setting")} value={picks[o.id] ?? ""} onChange={(e) => pick(o.id, e.target.value)} className={cn(LINE_SELECT, picks[o.id] && "text-fg")}>
            <option value="">
              {fallback}
            </option>
            {o.choices
              .filter((c) => c.value !== "default")
              .map((c) => (
                <option key={c.value} value={c.value}>
                  {named(c.name)}
                </option>
              ))}
          </Select>
        );
      })}
    </div>
  ) : null;
  return { harness, config, line };
}

/** The owner a chat with `who` (an agent's slug) or in `project` starts as: the agent's settings, else the project's. */
export function useOwner(who: string | undefined, project?: string): Owner | undefined {
  const agents = useApi("agents.list", who ? {} : null, { interval: 60_000 });
  const projects = useApi("projects.list", !who && project ? {} : null, { interval: 60_000 });
  if (who) {
    const a = agents?.agents.find((x) => x.slug === who);
    return a ? { name: a.name, harness: a.harness, model: a.model, effort: a.effort } : undefined;
  }
  if (project) {
    const p = projects?.projects.find((x) => x.slug === project);
    return p ? { name: p.title, harness: p.harness, model: p.model, effort: p.effort } : undefined;
  }
  return undefined;
}
