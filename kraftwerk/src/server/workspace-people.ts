import { resolveWorkspace, usersMode } from "../config.js";
import { machineWorkspaces, readAccountFile, type AccountWorkspace } from "../core/cloud.js";
import { workspaceRoot } from "../core/context.js";
import { cloudStatus, machineLink } from "./cloud.js";
import { personOf } from "./person.js";
import { remoteCall, type RemotePerson } from "./remote-boards.js";
import type { Trust } from "./trust.js";

/**
 * The people of this workspace, as kraftwerk cloud knows them: everyone with
 * a role on it, listed there or through its organisation. In local mode there
 * is nobody but the one at this machine, and the list is empty. The cloud is
 * asked at most every half minute, however many pages show the faces; while
 * it does not answer, the last list stands. A remote member is refused
 * (router.ts MEMBER_FAMILIES): they have the cloud's own page for this.
 */
export interface WorkspacePerson {
  handle: string;
  email: string;
  role: "owner" | "member";
  /** The address of their photo in the cloud, if they set one. */
  photo?: string;
  /** The one asking. */
  you?: true;
}

export interface WorkspacePeople {
  people: WorkspacePerson[];
  /** The workspace's page in the cloud, where people are invited and removed. */
  manageUrl: string | null;
}

const FRESH_MS = 30_000;

/** A photo as the browser loads it: only a path of the cloud's own photos is made into an address. */
function photoAt(path: string | undefined): { photo?: string } {
  const { webUrl } = cloudStatus();
  return webUrl && path && /^\/api\/photos\/[\w-]+$/.test(path) ? { photo: `${webUrl}${path}` } : {};
}

const known = new Map<string, { at: number; people: WorkspacePerson[] }>();

export async function workspacePeople(trust: Trust): Promise<WorkspacePeople> {
  const ws = await resolveWorkspace(workspaceRoot());
  const id = ws.config.id;
  if (!id || usersMode(ws.config) !== "cloud") return { people: [], manageUrl: null };
  const { webUrl } = cloudStatus();
  const manageUrl = webUrl ? `${webUrl}/w/${encodeURIComponent(id)}` : null;
  // Per person: the list says which of them is asking.
  const key = `${id} ${(await personOf(trust)).id ?? ""}`;
  const last = known.get(key);
  if (last && Date.now() - last.at < FRESH_MS) return { people: last.people, manageUrl };
  try {
    const r = await remoteCall<{ people: RemotePerson[]; actor: string }>(trust, { method: "GET", path: "people" });
    const people = r.people.map((p): WorkspacePerson => ({ handle: p.handle, email: p.email, role: p.role, ...photoAt(p.photo), ...(`human:${p.handle}` === r.actor ? { you: true } : {}) }));
    known.set(key, { at: Date.now(), people });
    return { people, manageUrl };
  } catch {
    return { people: last?.people ?? [], manageUrl };
  }
}

/* ---------- the workspaces of this machine's account ---------- */

export interface CloudWorkspace {
  id: string;
  name: string;
  hosted: boolean;
  /** Where it opens: its UI while it runs, else its page in the cloud, where it is woken. */
  url: string;
  /** Its UI answers there now. */
  running: boolean;
  people: { handle: string; photo?: string }[];
}

let listed: { at: number; account: string; workspaces: AccountWorkspace[] } | null = null;

/**
 * Every workspace this machine's account is on in kraftwerk cloud, with its
 * people: what the K's menu adds to the workspaces found on the machine — the
 * hosted ones, and who is on each. For that account alone: another person who
 * signed in here is not shown what the machine's owner is on. A cloud that does
 * not know the question yet (404) or does not answer leaves the last list.
 */
export async function cloudWorkspaces(trust: Trust): Promise<CloudWorkspace[]> {
  const link = machineLink();
  const account = await readAccountFile();
  if (!link || !account || (await personOf(trust)).id !== account.id) return [];
  if (listed?.account !== account.id) listed = null;
  if (!listed || Date.now() - listed.at >= FRESH_MS) {
    const r = await machineWorkspaces(link.url, link.creds, link.version).catch(() => null);
    listed = { at: Date.now(), account: account.id, workspaces: r?.workspaces ?? listed?.workspaces ?? [] };
  }
  const { webUrl } = cloudStatus();
  return listed.workspaces.map((w) => ({ id: w.id, name: w.name, hosted: w.hosted, running: !!w.origin, url: w.origin ?? `${webUrl}/w/${encodeURIComponent(w.id)}`, people: w.people.map((p) => ({ handle: p.handle, ...photoAt(p.photo) })) }));
}
