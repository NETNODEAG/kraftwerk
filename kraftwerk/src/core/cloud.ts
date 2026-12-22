import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { CLOUD_DEFAULT_URL, cloudOrigin, cloudWebUrl, sameCloud } from "../config.js";
import { replaceFile } from "./replace-file.js";

/**
 * The kraftwerk cloud, machine side: the settings and the wire contract the
 * daemon's machine client (server/cloud.ts) and the CLI (`kraftwerk cloud`,
 * `login`, `logout`) share.
 *
 * The daemon registers this MACHINE once; the workspaces it serves ride
 * along as children of that record. The machine's id is its relay id (the
 * hash of the X25519 key in ~/.kraftwerk/relay.json) and the proof is the
 * relay secret — the key cannot sign. Nothing here opens the relay link.
 *
 * ~/.kraftwerk/cloud.json — the machine's switch and the cloud's origin:
 *
 *   { "enabled": false, "url": "https://cloud.example.com" }
 *
 * `enabled` absent = on. The origin: KRAFTWERK_CLOUD_URL (env) wins, then
 * cloud.json `url`, then a kraftwerk.yml `cloud.url` of an open workspace
 * (deprecated, one release), then the default. KRAFTWERK_CLOUD_URL=off
 * turns the cloud off for the process (what tests and CI set). kraftwerk.yml
 * `cloud.enabled: false` is a per-workspace veto: that workspace is left out
 * of the machine's reports.
 *
 * The contract (all POST, JSON):
 *
 *   /api/machines/register   {id, key, secret, name, handle, hostname?, platform?, version, interval?, workspaces}
 *                            → {ok, interval, claimCode|null, account|null}   (403: wrong secret)
 *   /api/machines/heartbeat  {id, secret, version?, workspaces?, routines?} → {ok, interval, account, claimCode}
 *   /api/machines/goodbye    {id, secret}
 *   /api/machines/unlink     {id, secret} → {ok, claimCode}
 *
 * workspaces: [{id?: "ws_…", name, slug, root?}] — `root` only once the
 * machine is claimed (account set): an unclaimed machine tells the cloud no
 * paths.
 *
 * routines: [{workspaceId, routineId: "<agent>/<id>", name, lastRunAt|null, ok}]
 * — the routines that ran here, private ones left out, at most 500; only
 * while claimed, and only when it changed since the cloud last took it.
 *
 * Signing in to a workspace's own UI (kraftwerk.yml `users: cloud`, server/users.ts):
 *
 *   browser → <cloud>/signin?workspace=ws_…&machine=<id>&redirect=http://<slug>.localhost:<port>/auth/callback&state=…
 *   /api/signin/exchange  {id, secret, code, redirect} → {user: {id, email, handle}, workspaceId, role}
 *                         (404 unknown code, 410 used or expired, 403 no longer a member)
 *   /api/signin/verify    {id, secret, workspace, user} → {user, role}   (404: not a member any more)
 *
 * Membership (remote members, no clone — they reach a workspace through the
 * relay with a workspace-scoped member token, see server/members.ts):
 *
 *   /api/members/verify          {id, secret, token, workspaceId} → {email, handle, role: "owner"|"member"}
 *                                (404: unknown or revoked token; 403: this machine does not host the workspace)
 *   /api/workspaces/:id/invites  {id, secret, role?} → {code, url, role, expiresAt}
 *                                (a claimed machine reporting the workspace; `kraftwerk invite`)
 */

export interface CloudFile {
  enabled?: boolean;
  url?: string;
}

/** Where the effective origin came from. */
export type CloudUrlSource = "env" | "cloud.json" | "default";

export interface MachineCloud {
  enabled: boolean;
  url: string;
  source: CloudUrlSource;
  /** Why it is off, when it is. */
  reason?: string;
}

export interface MachineWorkspace {
  id?: string;
  name: string;
  slug: string;
  root?: string;
  /** Where the daemon serves it on this machine (claimed only) — the cloud's "open workspace" link for its owner. */
  url?: string;
  /** Who hosts its git remote: kraftwerk sync, an own provider ("custom"), or none yet. */
  git?: "kraftwerk" | "custom" | "none";
}

export interface Credentials {
  id: string;
  key: string;
  secret: string;
}

export interface RegisterResponse {
  ok: boolean;
  interval: number;
  claimCode: string | null;
  account: string | null;
  /** The claiming account's uuid and handle (clouds before 0.97 send neither). */
  accountId?: string | null;
  accountHandle?: string | null;
  /** Reported ws_ ids deleted in the cloud (clouds before 0.102 send none). */
  deletedWorkspaces?: string[];
}

export interface HeartbeatResponse {
  ok: boolean;
  interval: number;
  account: string | null;
  accountId?: string | null;
  accountHandle?: string | null;
  claimCode: string | null;
  deletedWorkspaces?: string[];
  /** Events waiting at /api/machines/events (clouds before 0.102 send none). */
  events?: number;
}

/** A person the cloud vouches for: the account's uuid (the same on every machine), email and handle. */
export interface CloudUser {
  id: string;
  email: string;
  handle: string;
}

export interface SigninExchange {
  user: CloudUser;
  workspaceId: string;
  role: "owner" | "member";
}

/** What the cloud vouches for about a member token in one workspace. */
export interface MemberVerdict {
  email: string;
  handle: string;
  role: "owner" | "member";
}

export interface InviteResponse {
  code: string;
  url: string;
  role: "owner" | "member";
  expiresAt: string;
}

/** One routine that ran here, in the heartbeat (claimed machines only). */
export interface RoutineReportEntry {
  workspaceId: string;
  routineId: string;
  name: string;
  lastRunAt: string | null;
  ok: boolean;
}

/** The most routines one heartbeat carries. */
export const MAX_REPORTED_ROUTINES = 500;

export interface UnlinkResponse {
  ok: boolean;
  claimCode: string | null;
}

// Resolved on every use, not at import: a test swaps HOME after some module already imported this one.
const kwHome = (): string => path.join(os.homedir(), ".kraftwerk");
export const cloudFilePath = (): string => path.join(kwHome(), "cloud.json");
/** The retired per-workspace identities (before machines): deleted at the daemon's start. */
export const retiredCloudDir = (): string => path.join(kwHome(), "cloud");

export async function readCloudFile(): Promise<CloudFile> {
  try {
    const raw = JSON.parse(await fs.readFile(cloudFilePath(), "utf8")) as Record<string, unknown>;
    return {
      ...(typeof raw.enabled === "boolean" ? { enabled: raw.enabled } : {}),
      // A former address of the default cloud, as an older kraftwerk or an old join link stored it, is that cloud today.
      ...(typeof raw.url === "string" && raw.url ? { url: cloudOrigin(raw.url) } : {}),
    };
  } catch {
    return {};
  }
}

/** Merge a change into cloud.json (a `url: undefined` leaves the URL as it is). */
export async function writeCloudFile(change: CloudFile): Promise<CloudFile> {
  const cur = await readCloudFile();
  const next: CloudFile = { ...cur, ...(change.enabled !== undefined ? { enabled: change.enabled } : {}), ...(change.url ? { url: change.url.replace(/\/+$/, "") } : {}) };
  await replaceFile(cloudFilePath(), JSON.stringify(next, null, 2) + "\n");
  return next;
}

/** Whether the environment turned the cloud off for this process. */
export const envCloudOff = (): boolean => process.env.KRAFTWERK_CLOUD_URL?.trim().toLowerCase() === "off";

/**
 * The machine's effective cloud: the environment's, else cloud.json's, else the default. Never a
 * workspace's — a `cloud.url` in kraftwerk.yml used to count when the machine named none, and that file
 * comes with the workspace: whoever could commit to a shared one sent every machine that served it to a
 * host of their choosing, the machine's id, key and secret first (the secret is the relay's and the
 * sync's too). The machine's cloud is set on the machine: `kraftwerk cloud on --url <origin>`.
 */
export async function machineCloud(): Promise<MachineCloud> {
  const file = await readCloudFile();
  const env = process.env.KRAFTWERK_CLOUD_URL?.trim();
  const [url, source]: [string, CloudUrlSource] = env && !envCloudOff() ? [env, "env"] : file.url ? [file.url, "cloud.json"] : [CLOUD_DEFAULT_URL, "default"];
  const base = { url: cloudOrigin(url), source };
  if (envCloudOff()) return { ...base, enabled: false, reason: "KRAFTWERK_CLOUD_URL=off" };
  if (file.enabled === false) return { ...base, enabled: false, reason: "turned off for this machine (`kraftwerk cloud on` turns it on)" };
  return { ...base, enabled: true };
}

/** The claim page, on the cloud's web host: a person opens it. */
export const claimUrlFor = (url: string, code: string | null | undefined): string | null => (code ? `${cloudWebUrl(url)}/claim/${encodeURIComponent(code)}` : null);

/** A link the cloud built from the host it was called on (the API host), on its web host instead: a person opens it. */
export function onWebHost(link: string, base: string): string {
  try {
    const u = new URL(link);
    return sameCloud(u.origin, base) ? `${cloudWebUrl(base)}${u.pathname}${u.search}${u.hash}` : link;
  } catch {
    return link;
  }
}

const REQUEST_TIMEOUT_MS = 8_000;
export const GOODBYE_TIMEOUT_MS = 800;

/** A refused or failed call; `status` is the HTTP status (0: no answer). */
export class CloudError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/** The cloud no longer knows this machine (its data was reset): registering again fixes it. */
export const unknownMachine = (err: unknown): boolean =>
  err instanceof CloudError && (err.status === 404 || /unknown machine|not registered/i.test(err.message));

export async function cloudPost<T>(base: string, route: string, body: unknown, opts: { version?: string; timeout?: number } = {}): Promise<T> {
  const url = `${base}${route}`;
  let r: Response;
  try {
    r = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": `kraftwerk/${opts.version ?? "dev"}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(opts.timeout ?? REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    throw new CloudError((err as Error).message, 0);
  }
  const text = await r.text();
  let data: { error?: string } & T;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new CloudError(`${r.status} from ${url}: not JSON`, r.status);
  }
  if (!r.ok) throw new CloudError(data.error ?? `${r.status} from ${url}`, r.status);
  return data;
}

/** What register says about the machine besides its credentials. */
export interface MachineHello {
  name: string;
  handle: string;
  hostname: string;
  platform: string;
  version: string;
}

export const machineRegister = (base: string, creds: Credentials, hello: MachineHello, workspaces: MachineWorkspace[]): Promise<RegisterResponse> =>
  cloudPost<RegisterResponse>(base, "/api/machines/register", { ...creds, ...hello, workspaces }, { version: hello.version });

export const machineHeartbeat = (
  base: string,
  creds: Credentials,
  extra: { version?: string; workspaces?: MachineWorkspace[]; routines?: RoutineReportEntry[] },
): Promise<HeartbeatResponse> =>
  cloudPost<HeartbeatResponse>(base, "/api/machines/heartbeat", { id: creds.id, secret: creds.secret, ...extra }, { version: extra.version });

export const machineGoodbye = (base: string, creds: Credentials, version?: string): Promise<unknown> =>
  cloudPost(base, "/api/machines/goodbye", { id: creds.id, secret: creds.secret }, { version, timeout: GOODBYE_TIMEOUT_MS });

export const machineUnlink = (base: string, creds: Credentials, version?: string): Promise<UnlinkResponse> =>
  cloudPost<UnlinkResponse>(base, "/api/machines/unlink", { id: creds.id, secret: creds.secret }, { version });

/** A workspace of the account this machine belongs to, as the cloud lists it. */
export interface AccountWorkspace {
  id: string;
  name: string;
  /** It runs in kraftwerk cloud, not on somebody's machine. */
  hosted: boolean;
  /** Where its UI answers while it runs there. */
  origin?: string;
  /** Everyone on it; `photo` is a path on the cloud. */
  people: { handle: string; photo?: string }[];
}

export const machineWorkspaces = (base: string, creds: Credentials, version?: string): Promise<{ workspaces: AccountWorkspace[] }> =>
  cloudPost(base, "/api/machines/workspaces", { id: creds.id, secret: creds.secret }, { version, timeout: 4_000 });

export const memberVerify = (base: string, creds: Credentials, token: string, workspaceId: string, version?: string): Promise<MemberVerdict> =>
  cloudPost<MemberVerdict>(base, "/api/members/verify", { id: creds.id, secret: creds.secret, token, workspaceId }, { version });

export const workspaceInvite = (base: string, creds: Credentials, workspaceId: string, role?: "owner" | "member", version?: string): Promise<InviteResponse> =>
  cloudPost<InviteResponse>(base, `/api/workspaces/${encodeURIComponent(workspaceId)}/invites`, { id: creds.id, secret: creds.secret, ...(role ? { role } : {}) }, { version }).then((inv) =>
    typeof inv.url === "string" ? { ...inv, url: onWebHost(inv.url, base) } : inv,
  );

export const signinExchange = (base: string, creds: Credentials, code: string, redirect: string, version?: string): Promise<SigninExchange> =>
  cloudPost<SigninExchange>(base, "/api/signin/exchange", { id: creds.id, secret: creds.secret, code, redirect }, { version });

export const signinVerify = (base: string, creds: Credentials, workspace: string, user: string, version?: string): Promise<{ user: CloudUser; role: "owner" | "member" }> =>
  cloudPost<{ user: CloudUser; role: "owner" | "member" }>(base, "/api/signin/verify", { id: creds.id, secret: creds.secret, workspace, user }, { version });

/** Where the browser goes to sign in to workspace `workspaceId` served by machine `machineId`. */
export function signinUrl(base: string, q: { workspace: string; machine: string; redirect: string; state: string }): string {
  return `${base}/signin?${new URLSearchParams(q)}`;
}

/**
 * ~/.kraftwerk/account.json — the account that claimed this machine
 * ({id, email, handle}), written by the daemon when the cloud names it and
 * removed when the claim ends. The machine's own shell (the CLI) acts as
 * this person in a `users: cloud` workspace.
 */
export const accountFilePath = (): string => path.join(kwHome(), "account.json");

export async function readAccountFile(): Promise<CloudUser | null> {
  try {
    const raw = JSON.parse(await fs.readFile(accountFilePath(), "utf8")) as Record<string, unknown>;
    return typeof raw.id === "string" && typeof raw.email === "string" && typeof raw.handle === "string" ? { id: raw.id, email: raw.email, handle: raw.handle } : null;
  } catch {
    return null;
  }
}

/** Write (or with null remove) account.json; unchanged content is not rewritten. */
export async function writeAccountFile(user: CloudUser | null): Promise<void> {
  const file = accountFilePath();
  if (!user) return void (await fs.rm(file, { force: true }).catch(() => {}));
  const next = JSON.stringify({ id: user.id, email: user.email, handle: user.handle }, null, 2) + "\n";
  if ((await fs.readFile(file, "utf8").catch(() => "")) === next) return;
  await replaceFile(file, next);
}
