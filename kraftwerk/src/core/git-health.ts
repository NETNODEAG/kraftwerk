/**
 * What a failed git call means, in words a person can act on. git's stderr
 * is written for a terminal ("could not read Username … terminal prompts
 * disabled", "RPC failed; HTTP 413 curl 56"): the git screen showed its first
 * line, and a workspace sat ten days unsynced behind it (2026-12-18). Each
 * kind here carries what happened, what to do, and — where kraftwerk can do
 * it — the action the screen offers.
 */

export type SyncProblemKind = "auth" | "too-large" | "quota" | "locked" | "diverged" | "network" | "not-found" | "unknown";

/** What the screen can do about a problem, beside saying it. */
export type SyncProblemAction = "resolve" | "cloud-settings";

export interface SyncProblem {
  kind: SyncProblemKind;
  /** One line: what is wrong. */
  title: string;
  /** What to do about it. */
  hint: string;
  action?: SyncProblemAction;
}

/** Largest file kraftwerk sync commits by itself; the cloud takes at most 100 MB per push. */
export const MAX_SYNC_FILE_BYTES = 50 * 1024 * 1024;

/** A stale `.git/index.lock` older than this, with no git of ours running, is a crashed git's leftover. */
export const STALE_LOCK_MS = 10 * 60_000;

const mb = (bytes: number): string => `${Math.round(bytes / 1048576)} MB`;
export const formatSize = (bytes: number): string => (bytes >= 1048576 ? mb(bytes) : `${Math.max(1, Math.round(bytes / 1024))} KB`);

const RULES: { kind: SyncProblemKind; test: RegExp; problem: (cloud: boolean) => Omit<SyncProblem, "kind"> }[] = [
  {
    kind: "locked",
    test: /index\.lock'?:? File exists|Unable to create .*\.lock/i,
    problem: () => ({
      title: "Another git process holds the repository's lock.",
      hint: `When no git is running, the lock is left over from a crash; kraftwerk removes it by itself after ${STALE_LOCK_MS / 60_000} minutes.`,
    }),
  },
  {
    kind: "quota",
    test: /over its \d+ MB|repository is full|quota/i,
    problem: () => ({
      title: "The workspace's repository in the cloud is full.",
      hint: "Nothing more fits until it is cleaned up. Ask the cloud's operator; large files belong in .gitignore.",
    }),
  },
  {
    kind: "too-large",
    test: /pack exceeds maximum allowed size|a push is at most|exceeds GitHub's file size limit|this exceeds .* file size limit|large files detected|HTTP 413/i,
    problem: (cloud) => ({
      title: "The push is too large for the remote.",
      hint: cloud
        ? "kraftwerk cloud takes at most 100 MB per push, or the repository is over its quota. Find the big file in the commits that are not pushed, add it to .gitignore and take it out of them."
        : "The remote refuses pushes or files this size. Find the big file in the commits that are not pushed and take it out of them.",
    }),
  },
  {
    kind: "auth",
    test: /could not read (Username|Password)|Authentication failed|HTTP (401|403)|Permission denied \(publickey|access denied|invalid credentials|terminal prompts disabled/i,
    problem: (cloud) =>
      cloud
        ? {
            title: "kraftwerk cloud did not accept this machine's sign-in.",
            hint: "Check that this machine is connected and claimed in settings → cloud. A remote on a former cloud address is moved to the current one by itself.",
            action: "cloud-settings",
          }
        : {
            title: "The git server did not accept the credentials.",
            hint: "kraftwerk never asks for a password. Set up a credential helper or an SSH key for this remote in a terminal.",
          },
  },
  {
    kind: "not-found",
    test: /repository .* not found|HTTP 404|does not appear to be a git repository/i,
    problem: () => ({
      title: "The remote repository does not exist (or this machine may not see it).",
      hint: "Check the remote's address under repository.",
    }),
  },
  {
    kind: "diverged",
    test: /diverged|non-fast-forward|fetch first|cannot be fast-forwarded|share nothing/i,
    problem: () => ({
      title: "This machine's commits and the remote's have gone different ways.",
      hint: "An agent can bring both together and push.",
      action: "resolve",
    }),
  },
  {
    kind: "network",
    test: /Could not resolve host|Failed to connect|Connection (timed out|refused|reset)|Operation timed out|Network is unreachable|SSL|unable to access|RPC failed|remote end hung up|timed out/i,
    problem: () => ({
      title: "The remote could not be reached.",
      hint: "Offline, or the server is down. kraftwerk tries again at every interval.",
    }),
  },
];

/** The problem behind git's error output. `cloud`: the remote is the workspace's kraftwerk cloud repository. */
export function diagnoseGitError(stderr: string, cloud = false): SyncProblem {
  const text = stderr || "";
  for (const r of RULES) if (r.test.test(text)) return { kind: r.kind, ...r.problem(cloud) };
  const first = text.split("\n").map((l) => l.replace(/^(fatal|error|remote):\s*/i, "").trim()).find(Boolean);
  return { kind: "unknown", title: first ? `git failed: ${first}` : "git failed.", hint: "The full output is below." };
}
