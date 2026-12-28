import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdir, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeProject, startServer, type Fixture, type RunningServer } from "../helpers/project.js";
import type { ChatMeta, StoredChatEvent } from "../../src/core/chat/types.js";
import type { FilesListing, FilesScopeInfo } from "../../src/core/files.js";
import { fileKey, isThingKey } from "../../src/core/things.js";
import { quiet } from "../helpers/until.js";

/**
 * A chat's files: the ones in its own folder are listed under the scope
 * "chats", a folder per chat, and never written through the files routes;
 * and a turn reports the files it made or changed, in the chat's folder and
 * in the workspace's files. The agent is the scripted fake
 * (test/helpers/fake-acp-agent.mjs), "write file <path>".
 */
const here = path.dirname(fileURLToPath(import.meta.url));

describe("a chat's files", () => {
  let fx: Fixture;
  let srv: RunningServer;
  let origin: string;
  const send = (p: string, method: string, body?: unknown) =>
    fetch(srv.url + p, { method, headers: { "content-type": "application/json", origin }, body: body === undefined ? undefined : JSON.stringify(body) });
  const q = (scope: string, p = "") => `scope=${encodeURIComponent(scope)}&path=${encodeURIComponent(p)}`;
  const list = async (p = "") => (await (await fetch(`${srv.url}/api/files/list?${q("chats", p)}`)).json()) as FilesListing;
  const newChat = async (): Promise<string> => ((await (await send("/api/chats", "POST", { agent: "claude", scope: { kind: "general" } })).json()) as ChatMeta).id;
  const events = async (id: string) => ((await (await fetch(`${srv.url}/api/chats/${id}`)).json()) as { events: StoredChatEvent[] }).events;
  const attach = async (id: string, name: string) =>
    ((await (await fetch(`${srv.url}/api/chats/${id}/attachments`, { method: "POST", headers: { origin, "x-file-name": name, "content-type": "text/plain" }, body: "attached" })).json()) as { name: string }).name;
  /** Say something, wait for the turn to end, answer the files it reported. */
  async function made(id: string, text: string): Promise<string[]> {
    const from = (await events(id)).length;
    assert.equal((await send(`/api/chats/${id}/message`, "POST", { text })).status, 200);
    for (let i = 0; i < 150; i++) {
      const now = (await events(id)).slice(from);
      if (now.some((e) => e.type === "turn_end" || e.type === "error")) return now.flatMap((e) => (e.type === "touched" ? e.things : [])).filter((k) => k.startsWith("files:"));
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`the turn "${text}" did not end`);
  }

  before(async () => {
    process.env.KRAFTWERK_ACP_ADAPTER = path.join(here, "../helpers/fake-acp-agent.mjs");
    fx = await makeProject();
    srv = await startServer(fx);
    origin = new URL(srv.url).origin;
  });
  after(async () => {
    delete process.env.KRAFTWERK_ACP_ADAPTER;
    const { disposeAllBackends } = await import("../../src/core/chat/sessions.js");
    disposeAllBackends();
    await srv.close();
    await fx.cleanup();
  });

  it("lists a folder per chat that has files, by its title, and serves them", async () => {
    const scopes = async () => ((await (await fetch(`${srv.url}/api/files`)).json()) as { scopes: FilesScopeInfo[] }).scopes;
    await newChat();
    assert.equal((await scopes()).find((s) => s.scope === "chats"), undefined, "no chat has files yet");
    const id = await newChat();
    const name = await attach(id, "plan.txt");
    await send(`/api/chats/${id}`, "PUT", { title: "The plan" });
    assert.equal((await scopes()).find((s) => s.scope === "chats")?.count, 1);
    const top = await list();
    assert.equal(top.readOnly, true);
    assert.deepEqual(top.entries.map((e) => [e.name, e.type, e.count]), [[id, "dir", 1]]);
    assert.ok(top.entries[0].title);
    assert.deepEqual((await list(id)).entries.map((e) => e.path), [`${id}/${name}`]);
    const raw = await fetch(`${srv.url}/api/files/raw?${q("chats", `${id}/${name}`)}`);
    assert.equal(await raw.text(), "attached");
  });

  it("serves nothing else of a chat, and refuses every write", async () => {
    const id = await newChat();
    const name = await attach(id, "keep.txt");
    const dir = path.join(fx.root, (await list()).root, id, "attachments");
    await writeFile(path.join(fx.root, "outside.txt"), "not the chat's");
    await symlink(path.join(fx.root, "outside.txt"), path.join(dir, "way-out.txt"));
    await mkdir(path.join(dir, ".hidden"));
    assert.deepEqual((await list(id)).entries.map((e) => e.name), [name]);
    for (const p of [`${id}/../meta.json`, `${id}/way-out.txt`, `../chats/${id}/meta.json`, `${id}/nope.txt`, `/${id}/${name}`, "chat-2020-01-01-0000-00-none/x"])
      assert.notEqual((await fetch(`${srv.url}/api/files/raw?${q("chats", p)}`)).status, 200, p);
    const file = `${id}/${name}`;
    const writes = [
      await fetch(`${srv.url}/api/files/upload?${q("chats", id)}`, { method: "POST", headers: { origin, "x-file-name": "new.txt", "content-type": "application/octet-stream" }, body: "new" }),
      await send("/api/files/folder", "POST", { scope: "chats", path: `${id}/made` }),
      await send("/api/files/move", "POST", { scope: "chats", from: file, to: `${id}/other.txt` }),
      await send(`/api/files?${q("chats", file)}`, "DELETE"),
    ];
    for (const r of writes) {
      assert.equal(r.status, 400);
      assert.match(((await r.json()) as { error: string }).error, /read-only/);
    }
    assert.deepEqual((await list(id)).entries.map((e) => e.name), [name]);
    const recent = (await (await fetch(`${srv.url}/api/files/recent?scope=chats`)).json()) as { count: number };
    assert.equal(recent.count, 0, "the transcripts beside the files are not listed");
  });

  it("a turn reports the file it made in the chat, and links it", async () => {
    const id = await newChat();
    const key = fileKey("chats", `${id}/offer draft.md`.replace(" ", "-"));
    assert.ok(isThingKey(key));
    assert.deepEqual(await made(id, "write file chat/offer-draft.md quietly"), [key], "no tool call has to name it");
    const meta = ((await (await fetch(`${srv.url}/api/chats`)).json()) as { chats: ChatMeta[] }).chats.find((c) => c.id === id);
    assert.deepEqual(meta?.things, [key]);
  });

  it("reports a file of the workspace's files, new and changed; one of a repository or build output is none", async () => {
    const id = await newChat();
    const key = fileKey("workspace", "offers/one.md");
    assert.deepEqual(await made(id, "write file kraftwerk-data/files/offers/one.md"), [key]);
    assert.deepEqual(await made(id, "write file kraftwerk-data/files/offers/one.md"), [key]);
    assert.deepEqual(await made(id, "write file kraftwerk-data/repos/app/src/index.ts"), []);
    assert.deepEqual(await made(id, "write file kraftwerk-data/files/site/node_modules/x/readme.md"), []);
    assert.deepEqual(await made(id, "which model"), []);
  });

  it("what a person uploads while the agent works is not the agent's", async () => {
    const id = await newChat();
    const running = made(id, "work in steps");
    await quiet(1500, "the upload falls in the middle of the agent's turn");
    await attach(id, "mine.txt");
    await fetch(`${srv.url}/api/files/upload?${q("workspace")}`, { method: "POST", headers: { origin, "x-file-name": "also-mine.txt", "content-type": "application/octet-stream" }, body: "mine" });
    await fx.write(".steps-done", "");
    assert.deepEqual(await running, []);
  });
});
