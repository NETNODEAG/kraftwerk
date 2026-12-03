import { createChat, postMessage } from "./chat/sessions.js";
import { gitStatus, type GitStatus } from "./git.js";
import { chatHref } from "./notifications.js";

/**
 * "Fix with an agent" on the git screen: when the branch has diverged from
 * its upstream, a merge is unfinished, or sync kept two versions of a file
 * beside each other, open a kraftwerk chat (it works in the workspace
 * folder) and hand it a first message that says what is wrong and how to
 * bring both sides together without losing anyone's work. As with
 * "diagnose" (core/diagnose.ts) the prompt is built at click time and shows
 * in the chat as the person's own first message.
 */

/** The files of an unfinished merge (both sides changed them: UU, AA, …). */
const unmerged = (st: GitStatus) => (st.files ?? []).filter((f) => f.status === "conflicted");

/** Whether there is something for the agent to fix. */
export const needsResolve = (st: GitStatus): boolean => !!st.repoRoot && (!!st.diverged || unmerged(st).length > 0 || (st.conflicts?.length ?? 0) > 0);

/** The first message, or null when nothing is wrong. */
export function resolvePrompt(st: GitStatus): string | null {
  if (!needsResolve(st)) return null;
  const upstream = st.upstream ?? `${st.remote ?? "origin"}/${st.branch ?? "main"}`;
  const wrong: string[] = [];
  if (st.diverged)
    wrong.push(
      `The branch has diverged from ${upstream}: ${st.ahead ?? 0} commit(s) here that the remote does not have, and ${st.behind ?? 0} on the remote that are not here. A fast-forward pull refuses this, so sync is stuck.`,
    );
  const merging = unmerged(st);
  if (merging.length) wrong.push(`A merge is unfinished. These files have changes from both sides:\n${merging.map((f) => `- ${f.path}`).join("\n")}`);
  if (st.conflicts?.length)
    wrong.push(
      `Sync kept two versions of these files, because two people changed them at once. The remote's version is at the path, the other person's is the copy beside it:\n${st.conflicts.map((c) => `- ${c.path} — ${c.by}'s version: ${c.copy}`).join("\n")}`,
    );
  return [
    `The git sync of this workspace needs fixing. Repository: ${st.repoRoot}, branch ${st.branch ?? "(unknown)"}, tracking ${upstream}.`,
    wrong.join("\n\n"),
    [
      "Please fix it:",
      `1. Look first: git status, git fetch, git log --oneline --graph HEAD ${upstream}, and the diffs of both sides.`,
      "2. Bring both sides together so that nobody's work is lost: rebase onto or merge the upstream. Where both changed the same lines, combine them by what they mean. Never drop one side wholesale, never force-push, never reset commits away.",
      "3. For a kept copy: compare it with the original, bring what belongs into the original, then delete the copy.",
      "4. Other uncommitted changes in the workspace are not part of this: leave them as they are (stash and restore them if they are in the way).",
      "5. Commit what you resolved, push, and check that git status says the branch is up to date.",
      "If you cannot tell which version of something is right, stop and ask me, showing both.",
    ].join("\n"),
    "End with a few lines on what differed and what you chose.",
  ].join("\n\n");
}

/** Create the chat and send the first message. */
export async function startGitResolve(): Promise<{ chatId: string; href: string } | { error: string; status: number }> {
  const st = await gitStatus(true);
  const prompt = resolvePrompt(st);
  if (!prompt) return { error: st.error ?? "nothing to fix: the branch has not diverged and no conflict is open", status: 409 };
  const meta = await createChat({ agent: "claude", scope: { kind: "kraftwerk" }, title: st.diverged ? "🔀 Fix the diverged git sync" : "🔀 Resolve the git conflicts" });
  const { error } = await postMessage(meta.id, prompt);
  if (error) return { error, status: 409 };
  return { chatId: meta.id, href: chatHref(meta) };
}
