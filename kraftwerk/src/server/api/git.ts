import * as z from "zod";
import { resolveWorkspace } from "../../config.js";
import { workspaceRoot } from "../../core/context.js";
import { gitCommit, gitCommitDiff, gitDiff, gitFetch, gitIgnore, gitLog, gitPull, gitPush, gitStatus, type GitStatus } from "../../core/git.js";
import { startGitResolve } from "../../core/git-resolve.js";
import { hostingFor } from "../cloud.js";
import { setupSync } from "../sync-setup.js";
import { addRepo, commitRepo, discardRepoFile, listRepos, openRepos, removeRepo, repoCommitDiff, repoDetail, repoDiff, repoFile, repoTree, saveRepoFile, updateRepo } from "../../core/repos.js";
import { actsAsMember } from "../trust.js";
import { ApiError, fail, reply, route, statusByMessage } from "./router.js";

const repoErrors = statusByMessage(/^no repository/);
const conflictUnlessOk = <T extends { ok: boolean }>(result: T) => reply(result.ok ? 200 : 409, result);

/** Files to stage and the message; the domain refuses an empty selection or message. */
const Commit = z.object({ paths: z.array(z.string()).default([]), message: z.string().default("") });
/** A clone to add; url, name, branch and depth are checked by addRepo. */
const AddRepo = z.object({ url: z.string().default(""), name: z.string().optional(), branch: z.string().optional(), depth: z.number().optional() });

/** Who hosts the workspace's remote (server/cloud.ts). */
async function hostingOf(remoteUrl: string | undefined): Promise<NonNullable<GitStatus["hosting"]>> {
  return hostingFor((await resolveWorkspace(workspaceRoot()).catch(() => null))?.config.id, remoteUrl);
}

/** The workspace's own git, and the repositories cloned under its repos root. */
export const gitRoutes = [
  // The git screen polls this, so it is cached for a beat; ?fresh=1 bypasses the cache.
  route({ name: "git.status", method: "GET", path: "/api/git", summary: "branch, ahead/behind, changed files" }, async (c) => {
    const st = await gitStatus(c.query.has("fresh"));
    return st.repoRoot ? { ...st, hosting: await hostingOf(st.remoteUrl) } : st;
  }),
  route({ name: "git.diff", method: "GET", path: "/api/git/diff", summary: "unified diff for one file ?path=" }, async (c) => {
    const file = c.query.get("path");
    if (!file) fail(400, "path required");
    return gitDiff(file);
  }),
  route({ name: "git.log", method: "GET", path: "/api/git/log", summary: "the newest commits that touched the workspace paths, unpushed marked" }, async () => gitLog()),
  route({ name: "git.commitDiff", method: "GET", path: "/api/git/commits/:hash", summary: "one commit as a patch, the workspace paths only", errors: 400 }, async (c) => {
    const d = await gitCommitDiff(c.params.hash);
    return reply(d.error ? (/^no such commit/.test(d.error) ? 404 : 400) : 200, d);
  }),
  // Committing stays manual: the background timer never writes history, and pushes it only with `autosync: push`.
  route({ name: "git.commit", method: "POST", path: "/api/git/commit", summary: "stage and commit {paths, message}", errors: 400, body: Commit }, async (c) => {
    const { paths, message } = await c.body();
    const result = await gitCommit(paths, message);
    return reply(result.ok ? 200 : 409, result);
  }),
  // kraftwerk sync in one go (server/sync-setup.ts); 409 while cloud mode is not there or the remote is someone else's.
  route({ name: "git.setupSync", method: "POST", path: "/api/git/sync-setup", summary: "set up kraftwerk sync: repo, git block, cloud remote, first push", errors: 409 }, async () => {
    const r = await setupSync();
    const st = r.status.repoRoot ? { ...r.status, hosting: await hostingOf(r.status.remoteUrl) } : r.status;
    return reply(r.ok ? 200 : 409, { ...r, status: st });
  }),
  // A file kraftwerk sync holds back (too large) goes into the root .gitignore; only an untracked file the screen lists.
  route({ name: "git.ignore", method: "POST", path: "/api/git/ignore", summary: "add one listed untracked file {path} to the repo's .gitignore", errors: 400, body: z.object({ path: z.string().default("") }) }, async (c) => {
    const result = await gitIgnore((await c.body()).path);
    return reply(result.ok ? 200 : 400, result);
  }),
  route({ name: "git.fetch", method: "POST", path: "/api/git/fetch", summary: "git fetch" }, async () => conflictUnlessOk(await gitFetch())),
  route({ name: "git.pull", method: "POST", path: "/api/git/pull", summary: "git pull --ff-only" }, async () => conflictUnlessOk(await gitPull())),
  route({ name: "git.push", method: "POST", path: "/api/git/push", summary: "git push" }, async () => conflictUnlessOk(await gitPush())),

  // Diverged, an unfinished merge, or copies kept beside: a chat that brings both sides together (core/git-resolve.ts).
  route({ name: "git.resolve", method: "POST", path: "/api/git/resolve", summary: "open a chat that fixes a diverged branch or open conflicts; 409 when nothing is wrong", errors: 409 }, async () => {
    const result = await startGitResolve();
    if ("error" in result) throw new ApiError(result.status, result.error, result);
    return result;
  }),

  route({ name: "repos.list", method: "GET", path: "/api/repos", summary: "every clone under the repos root, read live from git" }, async () => listRepos()),
  route({ name: "repos.add", method: "POST", path: "/api/repos", summary: "clone {url, name?, branch?, depth?} into the root", errors: 400, body: AddRepo }, async (c) => {
    if ((await openRepos()).off) fail(409, "repositories are off");
    // A folder on this machine or its own address: only the machine itself names those (core/repos.ts cloneUrl).
    return reply(201, await addRepo({ ...(await c.body()), local: c.trust.kind === "local" && !actsAsMember(c.trust) }));
  }),
  route({ name: "repos.get", method: "GET", path: "/api/repos/:slug", summary: "changed files, line counts, recent commits (unpushed marked)", errors: repoErrors }, async (c) => {
    const detail = await repoDetail(c.params.slug);
    return detail ?? fail(404, `no repository "${c.params.slug}"`);
  }),
  route({ name: "repos.diff", method: "GET", path: "/api/repos/:slug/diff", summary: "unified diff of one changed file ?path= against HEAD", errors: repoErrors }, async (c) => {
    const d = await repoDiff(c.params.slug, c.query.get("path") ?? "");
    return reply(d.error ? (/^not shown/.test(d.error) ? 404 : 400) : 200, d);
  }),
  route({ name: "repos.commit", method: "GET", path: "/api/repos/:slug/commits/:hash", summary: "one commit as a patch", errors: repoErrors }, async (c) => {
    const d = await repoCommitDiff(c.params.slug, c.params.hash);
    return reply(d.error ? (/^no such commit/.test(d.error) ? 404 : 400) : 200, d);
  }),
  // The editor: the clone's files, read and written; a change taken back; the changes committed. Pushing stays with the agent and the terminal.
  route({ name: "repos.tree", method: "GET", path: "/api/repos/:slug/tree", summary: "the clone's files: tracked plus new, ignored ones left out", errors: repoErrors }, async (c) => repoTree(c.params.slug)),
  route({ name: "repos.file", method: "GET", path: "/api/repos/:slug/file", summary: "one file ?path=: its text in the working tree and at HEAD, never a secret", errors: repoErrors }, async (c) => {
    const f = await repoFile(c.params.slug, c.query.get("path") ?? "");
    return "error" in f ? fail(/^not shown/.test(f.error) ? 404 : 400, f.error) : f;
  }),
  route(
    { name: "repos.save", method: "PUT", path: "/api/repos/:slug/file", summary: "write one file {path, content, rev?}; 409 when it changed on disk since rev was read", errors: 400, body: z.object({ path: z.string(), content: z.string(), rev: z.string().optional() }) },
    async (c) => {
      const b = await c.body();
      const result = await saveRepoFile(c.params.slug, b.path, b.content, b.rev);
      return reply(result.ok ? 200 : result.conflict ? 409 : 400, result);
    },
  ),
  route({ name: "repos.discard", method: "POST", path: "/api/repos/:slug/discard", summary: "take back the change of one file {path}; a new file goes to the trash", errors: 400, body: z.object({ path: z.string() }) }, async (c) => {
    const result = await discardRepoFile(c.params.slug, (await c.body()).path);
    return reply(result.ok ? 200 : 400, result);
  }),
  route(
    { name: "repos.commitFiles", method: "POST", path: "/api/repos/:slug/commits", summary: "commit the given changed files {paths, message}; nothing is pushed", errors: 400, body: z.object({ paths: z.array(z.string()), message: z.string() }) },
    async (c) => {
      const b = await c.body();
      const result = await commitRepo(c.params.slug, b.paths, b.message);
      return reply(result.ok ? 200 : 400, result);
    },
  ),
  route({ name: "repos.update", method: "POST", path: "/api/repos/:slug/update", summary: "fetch, fast-forward when clean", errors: 400 }, async (c) => {
    const result = await updateRepo(c.params.slug);
    return reply(result.ok ? 200 : result.repo || result.off ? 409 : 404, result);
  }),
  // 409 while the clone holds unpushed or uncommitted work, unless ?force=1.
  route({ name: "repos.remove", method: "DELETE", path: "/api/repos/:slug", summary: "remove the clone", errors: 400 }, async (c) => {
    const result = await removeRepo(c.params.slug, ["1", "true"].includes(c.query.get("force") ?? ""));
    return reply(result.ok ? 200 : result.conflict || result.off ? 409 : 404, result);
  }),
];
