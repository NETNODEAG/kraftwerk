import { writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { cli } from "../helpers/cli.js";
import { makeProject, startServer, type Fixture, type RunningServer } from "../helpers/project.js";

/**
 * `kraftwerk chats show <file>`: an agent shows a screenshot in its chat. The file is copied into the chat's
 * attachments and the command prints the markdown line; the inspector serves the picture at that address. The
 * chat is the session's own (KRAFTWERK_CHAT, else the scratch folder's name) or --chat.
 */
describe("kraftwerk chats show", () => {
  let fx: Fixture;
  let srv: RunningServer;
  let chat: string;

  before(async () => {
    fx = await makeProject();
    srv = await startServer(fx);
    const made = await fetch(`${srv.url}/api/chats`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: new URL(srv.url).origin },
      body: JSON.stringify({ agent: "claude", scope: { kind: "general" } }),
    });
    chat = ((await made.json()) as { id: string }).id;
    await writeFile(path.join(fx.root, "shot.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2]));
    await writeFile(path.join(fx.root, "notes.pdf"), "%PDF-1.4");
  });
  after(async () => {
    await srv.close();
    await fx.cleanup();
  });

  it("copies a picture into the session's chat and prints the line that shows it; the inspector serves it", async () => {
    const r = await cli(fx.root, fx.home, ["chats", "show", "shot.png", "--alt", "the routines view"], { env: { KRAFTWERK_CHAT: chat } });
    assert.equal(r.code, 0, r.all);
    const m = r.stdout.trim().match(/^!\[the routines view\]\((\/api\/chats\/[^/]+\/attachments\/[^)]+-shot\.png)\)$/);
    assert.ok(m, r.stdout);
    const got = await fetch(srv.url + m[1]);
    assert.equal(got.status, 200);
    assert.equal(got.headers.get("content-type"), "image/png");
    assert.equal(Buffer.from(await got.arrayBuffer()).length, 6);
  });

  it("finds the chat by the scratch folder when KRAFTWERK_CHAT is not set; a file that is no picture is a link", async () => {
    const r = await cli(fx.root, fx.home, ["chats", "show", "notes.pdf"], { env: { KRAFTWERK_CHAT: "", KRAFTWERK_TEMP: path.join(fx.root, "kraftwerk-data/temp", chat) } });
    assert.equal(r.code, 0, r.all);
    assert.match(r.stdout.trim(), new RegExp(`^\\[notes\\.pdf\\]\\(/api/chats/${chat}/attachments/\\d{8}-\\d{6}-notes\\.pdf\\)$`));
  });

  it("refuses without a chat, with an unknown one and with a missing file", async () => {
    const none = await cli(fx.root, fx.home, ["chats", "show", "shot.png"], { env: { KRAFTWERK_CHAT: "", KRAFTWERK_TEMP: "" } });
    assert.equal(none.code, 2);
    assert.match(none.stderr, /Which chat\?/);
    const unknown = await cli(fx.root, fx.home, ["chats", "show", "shot.png", "--chat", "chat-2026-01-01-0000-00-none"]);
    assert.equal(unknown.code, 2);
    assert.match(unknown.stderr, /not found/);
    const missing = await cli(fx.root, fx.home, ["chats", "show", "nope.png"], { env: { KRAFTWERK_CHAT: chat } });
    assert.equal(missing.code, 2);
    assert.match(missing.stderr, /Cannot read nope\.png/);
  });
});
