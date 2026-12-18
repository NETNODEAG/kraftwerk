import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeProject, startServer, type Fixture, type RunningServer } from "../helpers/project.js";
import { engine } from "../../src/core/dictation/engine.js";
import { keywordList } from "../../src/core/dictation/sessions.js";
import { wavPcm } from "../helpers/wav.js";

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * Dictation with the real engine: Whistle, downloaded once (checked by its checksum) into kraftwerk/.cache,
 * transcribing a spoken German clip sent the way the composer sends it — a second at a time.
 */
describe("dictation", () => {
  let fx: Fixture;
  let server: RunningServer;
  let pcm: Buffer;

  const post = (p: string, body?: unknown, raw?: Buffer) =>
    fetch(server.url + p, {
      method: "POST",
      headers: raw ? { "content-type": "application/octet-stream" } : { "content-type": "application/json" },
      body: raw ? new Uint8Array(raw) : JSON.stringify(body ?? {}),
    });

  before(async () => {
    process.env.KRAFTWERK_WHISTLE_DIR = path.resolve(here, "../../.cache/whistle");
    fx = await makeProject();
    server = await startServer(fx);
    pcm = await wavPcm(path.join(here, "../fixtures/dictation-de.wav"));
  });
  after(async () => {
    await engine.stop();
    await server.close();
    await fx.cleanup();
  });

  it("writes down a spoken clip, sent a second at a time, with live words on the way", { timeout: 180_000 }, async () => {
    const start = await post("/api/dictation", { language: "de" });
    assert.equal(start.status, 200, await start.clone().text());
    const { id, language } = (await start.json()) as { id: string; language: string };
    assert.equal(language, "de");

    let live = { text: "", pending: "", seconds: 0 };
    for (let at = 0; at < pcm.length; at += 32_000) {
      const r = await post(`/api/dictation/${id}/audio`, undefined, pcm.subarray(at, at + 32_000));
      assert.equal(r.status, 200);
      live = (await r.json()) as typeof live;
      await new Promise((ok) => setTimeout(ok, 150));
    }
    assert.ok(live.seconds >= 5.9 && live.seconds <= 6.1, `seconds ${live.seconds}`);
    // The live pass runs behind the pushes (more so on a busy machine): a push of nothing collects what it heard meanwhile.
    const until = Date.now() + 20_000;
    let heard = "";
    while (Date.now() < until) {
      live = (await (await post(`/api/dictation/${id}/audio`, undefined, Buffer.alloc(2))).json()) as typeof live;
      heard = `${live.text} ${live.pending}`.toLowerCase();
      if (/notiz|projekt|bitte|max/.test(heard)) break;
      await new Promise((ok) => setTimeout(ok, 500));
    }
    assert.match(heard, /notiz|projekt|bitte|max/, `live: ${JSON.stringify(live)}`);

    const stop = await post(`/api/dictation/${id}/stop`);
    assert.equal(stop.status, 200);
    const done = (await stop.json()) as { text: string; language: string };
    const said = done.text.toLowerCase();
    for (const word of ["max", "notiz", "projekt", "web", "abgeschickt"]) assert.ok(said.includes(word), `heard ${JSON.stringify(done.text)}`);
    assert.equal(done.language, "de");

    // it is over: no more audio, no second stop
    assert.equal((await post(`/api/dictation/${id}/audio`, undefined, pcm.subarray(0, 100))).status, 404);
    assert.equal((await post(`/api/dictation/${id}/stop`)).status, 404);
  });

  it("✕ throws a dictation away: no text", { timeout: 60_000 }, async () => {
    const { id } = (await (await post("/api/dictation", {})).json()) as { id: string };
    await post(`/api/dictation/${id}/audio`, undefined, pcm);
    const r = await post(`/api/dictation/${id}/stop`, { cancel: true });
    assert.deepEqual(await r.json(), { text: "", seconds: 6 });
  });

  it("refuses odd audio and an unknown dictation", async () => {
    const { id } = (await (await post("/api/dictation", {})).json()) as { id: string };
    assert.equal((await post(`/api/dictation/${id}/audio`, undefined, Buffer.alloc(3))).status, 400);
    assert.equal((await post("/api/dictation/nope/audio", undefined, Buffer.alloc(2))).status, 404);
    await post(`/api/dictation/${id}/stop`, { cancel: true });
  });

  it("favours the workspace's names: trimmed, unique, without emoji", () => {
    assert.equal(keywordList(["🏗️ Kai", "Pia", "pia", "", undefined, "a\nb"]), "Kai\nPia\na b");
    assert.equal(keywordList([]), undefined);
  });
});
