import { useEffect } from "react";
import type { Agent } from "../types";
import { SessionHome, createSession } from "../session-home";
import { api, useApi } from "../api";
import { navigate } from "../shared";
import { Button, EmptyState } from "../ui";
import { Greeting } from "../greeting";
import { t } from "../i18n";

/**
 * Landings: the overviews of an agent and of Ralv (`SessionHome`), and
 * where a bare #/agents goes.
 */

/**
 * A bare #/agents/<slug> (and /chat/new): the agent's composer, like a
 * project's and Ralv's — it starts a session with the agent (or, from the
 * picker, with another agent, which opens in that agent's place). The agent's
 * sessions are in the list beside it; an open one is named in the title row.
 */
export function AgentHome({ slug }: { slug: string }) {
  const agents = useApi("agents.list", {}, { interval: 30_000 });
  const a = agents?.agents.find((x) => x.slug === slug);
  const name = a?.name ?? slug;
  const href = (agent: string, id: string) => `/agents/${encodeURIComponent(agent)}/chat/${id}`;
  return (
    <SessionHome
      key={slug}
      draft={`agents:${slug}`}
      placeholder={t("New session with {name}", { name })}
      byDefault={{ emoji: a?.emoji || "🤖", name, sub: a?.description, hint: t("{harness} · its role, knowledge and skills", { harness: a?.harness ?? "claude" }) }}
      owner={a ? { name: a.name, harness: a.harness, model: a.model, effort: a.effort } : undefined}
      agentHint={t("Opens in that agent's sessions")}
      exclude={slug}
      pickProject="filed"
      // Filed under a project, the session opens there, with the project's context.
      create={(agent, project, on) =>
        createSession({ agent: "claude", scope: { kind: "agent", slug: agent ?? slug }, ...(project ? { project: project.slug } : {}), ...(on.config ? { config: on.config } : {}) }, (id) =>
          project ? `/projects/${encodeURIComponent(project.slug)}/chat/${id}` : href(agent ?? slug, id),
        )
      }
    />
  );
}

/**
 * The workspace's composer (at the head of Home's overview, and alone at #/agents/chats and /agents/chats/new):
 * it starts a chat with Ralv or with a specific agent (that one opens in the
 * agent's place). Every chat of the workspace is in the list beside it; an
 * open one is named in the title row.
 */
export function RalvHome() {
  return (
    <SessionHome
      draft="workspace"
      head={<Greeting />}
      placeholder={t("New chat with Ralv")}
      byDefault={{ emoji: "🎩", name: "Ralv", sub: t("Chief of staff: knows the workspace, advises, launches things"), hint: t("Knows the workspace") }}
      agentHint={t("Opens in the agent's sessions")}
      pickProject="assistant"
      // In a project: its assistant, or the agent picked with the session filed there; either opens in the project.
      // `on`: the harness picked for Ralv in the expert line, and the model and thinking picked for whoever it is.
      create={(agent, project, on) => {
        const config = on.config ? { config: on.config } : {};
        const inProject = (id: string) => `/projects/${encodeURIComponent(project!.slug)}/chat/${id}`;
        if (agent)
          return createSession(
            { agent: "claude", scope: { kind: "agent", slug: agent }, ...(project ? { project: project.slug } : {}), ...config },
            project ? inProject : (id) => `/agents/${encodeURIComponent(agent)}/chat/${id}`,
          );
        if (project) return createSession({ agent: project.harness, scope: { kind: "project", slug: project.slug }, ...config }, inProject);
        return createSession({ agent: on.harness, scope: { kind: "kraftwerk" }, ...config }, (id) => `/agents/chats/${id}`);
      }}
    />
  );
}

/* ---------- home ---------- */

/**
 * #/agents with agents in the workspace: land on the most recent agent
 * session; an agent that has
 * never been talked to lands on its profile.
 */
export function AgentsLanding({ agents }: { agents: Agent[] }) {
  useEffect(() => {
    let alive = true;
    const fallback = () => navigate(`/agents/${encodeURIComponent(agents[0].slug)}`, { replace: true });
    api
      .call("chats.list")
      .then((d) => {
        if (!alive) return;
        // /api/chats is sorted by updatedAt desc — the first agent session wins.
        const slugs = new Set(agents.map((a) => a.slug));
        const latest = d.chats.find((c) => c.scope.kind === "agent" && slugs.has(c.scope.slug));
        if (latest && latest.scope.kind === "agent") {
          navigate(`/agents/${encodeURIComponent(latest.scope.slug)}/chat/${latest.id}`, { replace: true });
        } else fallback();
      })
      .catch(() => alive && fallback());
    return () => {
      alive = false;
    };
  }, [agents.map((a) => a.slug).join(",")]);
  return <EmptyState>{t("Loading…")}</EmptyState>;
}

/** No agents yet: nothing to explain, one thing to do. */
export function AgentsHome() {
  return (
    <div className="empty-action flex justify-center py-16 text-center text-sm text-fg-2">
      <Button variant="primary" icon="add" onClick={() => navigate("/agents/new")}>
        {t("Create your first agent")}
      </Button>
    </div>
  );
}
