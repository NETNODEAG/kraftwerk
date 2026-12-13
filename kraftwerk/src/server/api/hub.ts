import { existsSync, promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import * as z from "zod";
import { scaffoldWorkspace } from "../../cli/init.js";
import { configAt, resolveWorkspace, slugFromFolder, workspaceSlug } from "../../config.js";
import type { AgentSummary } from "../../core/agents.js";
import { discoverWorkspaces, listWorkspaceRecords, tildify } from "../../core/instances.js";
import type { ProjectHit } from "../../core/projects.js";
import { hubActivity } from "../hub-activity.js";
import { hubDoctor, logSince, repairRegistry } from "../hub-doctor.js";
import { currentHub } from "../hub-context.js";
import { fail, route } from "./router.js";

const Root = z.object({ root: z.string().min(1, "root is required") });
const Create = z.object({ folder: z.string().trim().min(1, "a folder is required"), name: z.string().trim().max(80).optional() });

/** ~ and ~/… for the home folder, as a person types a path. */
const expandHome = (p: string): string => (p === "~" ? os.homedir() : p.startsWith("~/") ? path.join(os.homedir(), p.slice(2)) : p);

/** Agents and projects of a workspace as its registry record last saw them (the machine's search, as ⌘K's). */
interface Found {
  agents: AgentSummary[];
  projects: ProjectHit[];
}

/** What a hub serves (server.ts Hub): the machine's open workspaces, and opening or closing one. Need no workspace. */
export const hubRoutes = [
  // The folder is this machine's business; a paired device sees names and addresses. Icon, colour, agents and projects
  // are what the machine's page shows of each, and searches (web/src/machine-home.tsx).
  route({ name: "hub.list", method: "GET", path: "/api/hub", summary: "the workspaces this kraftwerk serves: slug, name, address, icon, agents and projects" }, async (c) => {
    const hub = currentHub();
    const records = new Map((await listWorkspaceRecords().catch(() => [])).map((r) => [r.root, r]));
    return {
      daemon: hub.daemon,
      port: hub.port,
      workspaces: await Promise.all(
        hub.list().map(async (o) => {
          const config = await configAt(o.root).catch(() => undefined);
          const found: Found = { agents: records.get(o.root)?.agents ?? [], projects: records.get(o.root)?.projects ?? [] };
          return {
            slug: o.slug,
            name: o.name,
            url: o.url,
            ...(o.aliasPort ? { aliasPort: o.aliasPort } : {}),
            ...(c.trust.kind === "local" ? { root: o.root, rootLabel: tildify(o.root) } : {}),
            ...(config?.icon ? { icon: config.icon } : {}),
            ...(config?.color ? { color: config.color } : {}),
            ...found,
          };
        }),
      ),
    };
  }),
  // The rest of the machine: what it knows besides what it serves, with the folders. The machine's page lists them (and
  // starts one), a workspace's address that is not running names its own, and a new workspace goes next to the last one started.
  route({ name: "hub.known", method: "GET", path: "/api/hub/known", summary: "every other workspace this machine knows (not running, or on a server of its own), and the folder a new one would go in", access: "local" }, async () => {
    const hub = currentHub();
    const served = new Set(hub.list().map((o) => o.root));
    const [found, records] = await Promise.all([discoverWorkspaces().catch(() => []), listWorkspaceRecords().catch(() => [])]);
    const byRoot = new Map(records.map((r) => [r.root, r]));
    const workspaces = found
      .flatMap((w) => (w.root && w.exists !== false && !served.has(w.root) ? [{ ...w, root: w.root }] : []))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((w) => ({
        name: w.name,
        ...(w.slug ? { slug: w.slug } : {}),
        ...(w.icon ? { icon: w.icon } : {}),
        ...(w.color ? { color: w.color } : {}),
        // false: the name is the folder's (no `name:` in its kraftwerk.yml).
        ...(w.named === false ? { named: false } : {}),
        root: w.root,
        rootLabel: w.rootLabel ?? tildify(w.root),
        // Running on a port of its own (`kraftwerk ui --standalone`): reached there. Not running: `hub.open` starts it here.
        live: w.live,
        ...(w.live ? { url: w.url.replace(/\/+$/, "") } : {}),
        agents: byRoot.get(w.root)?.agents ?? [],
        projects: byRoot.get(w.root)?.projects ?? [],
      }));
    // Where a new workspace would go: next to the one started last, else ~/kraftwerk.
    const latest = records.filter((r) => existsSync(r.root)).sort((a, b) => (b.lastStarted ?? "").localeCompare(a.lastStarted ?? ""))[0];
    return { workspaces, folder: tildify(latest ? path.dirname(latest.root) : path.join(os.homedir(), "kraftwerk")) };
  }),
  route({ name: "hub.activity", method: "GET", path: "/api/hub/activity", summary: "what is happening across the open workspaces: what waits for someone, and the most recent chats (those at work first)" }, async (c) =>
    hubActivity(currentHub().list(), c.trust),
  ),
  route({ name: "hub.doctor", method: "GET", path: "/api/hub/doctor", summary: "the daemon looking at itself: process, version and where it runs from, every workspace it knows, what is wrong and what to do", access: "local" }, async () =>
    hubDoctor(currentHub()),
  ),
  route({ name: "hub.log", method: "GET", path: "/api/hub/log", summary: "the daemon log from byte ?from on (whole lines) and where to ask next; without it the last lines — for following it", access: "local" }, async (c) =>
    logSince(c.query.has("from") ? Number(c.query.get("from")) : undefined),
  ),
  route({ name: "hub.repair", method: "POST", path: "/api/hub/doctor/repair", summary: "write the registry record of every open workspace again; says how many were missing", access: "local" }, async () =>
    repairRegistry(currentHub()),
  ),
  route({ name: "hub.open", method: "POST", path: "/api/hub/open", summary: "serve a workspace {root} next to the others", access: "local", body: Root, errors: 400 }, async (c) => {
    const { root } = await c.body();
    const o = await currentHub().open(root);
    return { slug: o.slug, name: o.name, url: o.url, ...(o.aliasPort ? { aliasPort: o.aliasPort } : {}) };
  }),
  // The folder becomes a workspace (kraftwerk init) unless it is one, and runs here from then on.
  route({ name: "hub.create", method: "POST", path: "/api/hub/create", summary: "make {folder} a workspace named {name?} — created and scaffolded unless it already is one — and start it here", access: "local", body: Create, errors: 400 }, async (c) => {
    const { folder, name } = await c.body();
    const root = path.resolve(expandHome(folder));
    if (!path.isAbsolute(expandHome(folder))) fail(400, "give the folder as a full path (/Users/… or ~/…)");
    const hub = currentHub();
    const stat = await fs.stat(root).catch(() => null);
    if (stat && !stat.isDirectory()) fail(400, `${tildify(root)} is a file, not a folder`);
    const isWorkspace = !!(await fs.stat(path.join(root, "kraftwerk.yml")).catch(() => null));
    // Its address on this machine: two running workspaces cannot share one.
    const slug = isWorkspace ? await resolveWorkspace(root).then(workspaceSlug, () => slugFromFolder(path.basename(root))) : slugFromFolder(path.basename(root));
    if (!slug) fail(400, "the folder's name needs a letter or a digit: it becomes the workspace's address");
    const taken = hub.list().find((o) => o.slug === slug && o.root !== root);
    if (taken) fail(409, `a running workspace already has the address ${slug} (${taken.name}, ${tildify(taken.root)}) — pick another folder name`);
    if (!isWorkspace) {
      await fs.mkdir(root, { recursive: true });
      await scaffoldWorkspace(root, { name });
    }
    const o = await hub.open(root);
    return { slug: o.slug, name: o.name, url: o.url, root: o.root, created: !isWorkspace };
  }),
  route({ name: "hub.close", method: "POST", path: "/api/hub/close", summary: "stop serving a workspace {root}; the others keep running", access: "local", body: Root }, async (c) => {
    const { root } = await c.body();
    return (await currentHub().close(root)) ? { ok: true } : fail(404, "not open here");
  }),
];
