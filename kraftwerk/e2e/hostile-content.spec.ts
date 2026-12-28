import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { quiet } from "../test/helpers/until.js";

/**
 * Every place that shows what somebody wrote, with the worst they could write in it. markup-safety.spec.ts tries each
 * trick on one page; this puts the known ones on every page, so a new page that shows text its own way is asked too.
 * On none of them may a script run, a request leave for another site, or the app around the text look different
 * (4fe15e5, 248ff03, 64c82e0: one place, one tag at a time). On the way, two things a visit must never do: change a
 * file (d228d5e: opening a knowledge page saved it) and ask for something that is not there (fcd0b6f: under
 * /w/<slug>/ a chat's pictures were asked of the wrong address).
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const root = (): string => (JSON.parse(readFileSync(path.join(here, ".fixture.json"), "utf8")) as { root: string }).root;
const HERE = `http://127.0.0.1:${Number(process.env.E2E_PORT || 19981) + 2}`;
const AWAY = "https://elsewhere.example";
const NAME = "hostile-words";
const CHAT = "chat-2026-01-02-0304-05-hostile";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64");
const RUN = "window.__ran = (window.__ran || '') + ";
const STYLE = "*, .topbar, body, button { outline: 7px solid rgb(1, 2, 3) !important }";
const WORDS = [
  `**MARK** ![a](${AWAY}/md.png) <img src="${AWAY}/img.png" srcset="${AWAY}/set.png 2x" onload="${RUN}'load'"> <img src="data:," onerror="${RUN}'error'">`,
  "",
  `<style>${STYLE}</style><link rel="stylesheet" href="${AWAY}/a.css"><script>${RUN}'script'</script><base href="${AWAY}/">`,
  "",
  `<iframe src="${AWAY}/frame"></iframe><iframe srcdoc="<script>parent.${RUN.slice(7)}'srcdoc'</script>"></iframe><object data="${AWAY}/o"></object><embed src="${AWAY}/e">`,
  "",
  `<video poster="${AWAY}/poster.png" src="${AWAY}/v.mp4" autoplay></video><audio src="${AWAY}/a.mp3" autoplay></audio><input type="image" src="${AWAY}/i.png"><table background="${AWAY}/bg.png"><tr><td style="background:url(${AWAY}/td.png)">x</td></tr></table>`,
  "",
  `<svg width="9" height="9" onload="${RUN}'svg'"><image href="${AWAY}/svg.png"/><use href="${AWAY}/use.svg#x"/><style>${STYLE}</style><rect width="9" height="9" fill="url(${AWAY}/fill.svg#a)" mask="url(${AWAY}/mask.svg#a)" style="filter:url(${AWAY}/f.svg#a)"/><script>${RUN}'svg-script'</script></svg>`,
  "",
  `<math><mtext><table><mglyph><style><img src="data:," onerror="${RUN}'mxss'"></style></mglyph></table></mtext></math><details open ontoggle="${RUN}'toggle'">y</details>`,
].join("\n");

/** What the workspace holds, file by file, without what a visit may write: the machine's own notes under output/. */
function holds(dir: string, at = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of readdirSync(path.join(dir, at), { withFileTypes: true })) {
    const rel = path.posix.join(at, e.name);
    if (rel === "output" || e.name === ".git" || rel === "kraftwerk-data/temp") continue;
    if (e.isDirectory()) Object.assign(out, holds(dir, rel));
    else if (e.isFile()) out[rel] = `${createHash("sha1").update(readFileSync(path.join(dir, rel))).digest("hex")} ${statSync(path.join(dir, rel)).mtimeMs}`;
  }
  return out;
}

test.describe("what somebody wrote, on every page that shows it", () => {
  const on = (enabled: boolean) => ({ projects: { enabled }, boards: { enabled }, presentations: { enabled }, contacts: { enabled }, places: { enabled }, events: { enabled } });
  test.beforeAll(async ({ request }) => {
    const made = async (method: "post" | "put", at: string, data: unknown) => {
      const r = await request[method](at, { data });
      expect(r.ok(), `${at}: ${r.status()} ${await r.text()}`).toBeTruthy();
    };
    await made("put", "/api/settings", on(true));
    await made("post", "/api/projects", { title: NAME, slug: NAME, goal: WORDS });
    await made("put", `/api/projects/${NAME}`, { state: WORDS });
    await made("post", "/api/boards/default", { project: NAME });
    await made("post", `/api/boards/tasks/tasks?project=${NAME}`, { title: "Hostile task", status: "todo", body: WORDS });
    await made("post", "/api/knowledge", { name: NAME });
    await made("post", `/api/knowledge/${NAME}/concept`, { id: "page", content: `---\ntitle: Page\ntype: Note\n---\n${WORDS}\n` });
    // Written another way than the rich editor writes it (d228d5e: opening a page saved it as the editor would have, in the visitor's name).
    await made("post", `/api/knowledge/${NAME}/concept`, { id: "plain", content: "---\ntitle: Plain\ntype: Note\n---\nMARK\n====\n\n* one\n* __two__\n\n1) three\n" });
    await made("post", "/api/agents", { name: NAME, emoji: "💼", harness: "claude", system: WORDS });
    const write = (rel: string, body: string | Buffer) => {
      const f = path.join(root(), rel);
      mkdirSync(path.dirname(f), { recursive: true });
      writeFileSync(f, body);
    };
    write(`skills/${NAME}/SKILL.md`, `---\nname: ${NAME}\ndescription: words\n---\n${WORDS}\n`);
    write(`kraftwerk-data/files/${NAME}.md`, `${WORDS}\n`);
    write(`kraftwerk-data/projects/${NAME}/presentations/${NAME}/deck.md`, `---\ntitle: Hostile\ncss: |\n  ${STYLE}\n  :is(body, .topbar, button, .x &) ${STYLE.slice(STYLE.indexOf("{"))}\n  }}}} ${STYLE} .x {{{{\n---\n# MARK\n\n${WORDS}\n`);
    write(`output/chats/${CHAT}/meta.json`, JSON.stringify({ id: CHAT, agent: "claude", title: "Hostile chat", cwd: root(), scope: { kind: "general" }, sessions: {}, createdAt: "2026-01-02T03:04:05.000Z", updatedAt: new Date().toISOString() }));
    write(`output/chats/${CHAT}/attachments/good.png`, PNG);
    const events = [{ type: "user_message", text: WORDS }, { type: "text", text: `${WORDS}\n\n![good](/api/chats/${CHAT}/attachments/good.png)` }, { type: "tool_call", callId: "t", title: WORDS, kind: "execute", status: "completed" }, { type: "error", message: WORDS }, { type: "turn_end", stopReason: "end_turn" }];
    write(`output/chats/${CHAT}/events.jsonl`, events.map((e, i) => `${JSON.stringify({ ...e, seq: i + 1, ts: "2026-01-02T03:04:05.000Z" })}\n`).join(""));
  });
  test.afterAll(async ({ request }) => {
    for (const at of [`/api/chats/${CHAT}`, `/api/agents/${NAME}`, `/api/projects/${NAME}`, `/api/knowledge/${NAME}`]) await request.delete(at);
    for (const f of [`skills/${NAME}`, `kraftwerk-data/files/${NAME}.md`]) rmSync(path.join(root(), f), { recursive: true, force: true });
    await request.put("/api/settings", { data: on(false) });
  });

  test("runs nothing, asks no other site, leaves the app as it is; looking changes no file and asks for nothing that is not there", async ({ page }) => {
    test.setTimeout(120_000);
    const away: string[] = [];
    const missing: string[] = [];
    const sent: string[] = []; // but for "somebody looks at this deck", which is said, not saved, and "I have read this chat", which is the reader's own mark
    let at = "";
    await page.route(`${AWAY}/**`, (r) => {
      away.push(`${at}: ${r.request().url()}`);
      return r.abort();
    });
    page.on("request", (r) => {
      if (r.url().startsWith(HERE) && !["GET", "HEAD"].includes(r.method()) && !/\/presence\?|\/api\/chats\/[^/]+\/seen$/.test(r.url())) sent.push(`${at}: ${r.method()} ${r.url().slice(HERE.length)}`);
    });
    page.on("response", (r) => {
      if (r.status() >= 400 && r.url().startsWith(HERE)) missing.push(`${at}: ${r.status()} ${r.url().slice(HERE.length)}`);
    });
    const before = holds(root());
    const deck = `/projects/${NAME}/presentations/${NAME}`;
    const pages = [`/agents/chats/${CHAT}`, `/projects/${NAME}`, `/projects/${NAME}/info`, `/projects/${NAME}/boards/tasks/1-hostile-task`, `/knowledge/${NAME}`, `/knowledge/${NAME}/page`, `/knowledge/${NAME}/plain`, `/agents/${NAME}/info`, `/skills/${NAME}`, `/files/workspace?file=${NAME}.md`, deck, `${deck}/present`];
    const shown: string[] = [];
    const wrong: string[] = [];
    for (const [i, p] of pages.entries()) {
      at = p;
      await page.goto(`${HERE}/w/project/?page=${i}#${p}`, { waitUntil: "networkidle" });
      await expect(page.locator("#root > *").first(), at).toBeVisible();
      await page.getByText("MARK").first().waitFor({ timeout: 3_000 }).then(() => shown.push(p), () => {});
      // An editor saves a second after it thinks something changed.
      if (p.startsWith("/knowledge/")) await quiet(1_300, "nothing is saved by being opened");
      wrong.push(
        ...(await page.evaluate(() => {
          const out: string[] = [];
          const ran = (window as unknown as { __ran?: string }).__ran;
          if (ran) out.push(`ran: ${ran}`);
          // The app's own: what is not inside a slide.
          const styled = [...document.querySelectorAll("body, .topbar, button")].filter((e) => !e.closest("[data-slide], .slide, section") && getComputedStyle(e).outlineColor === "rgb(1, 2, 3)");
          if (styled.length) out.push(`${styled.length} of the app's own elements restyled`);
          for (const img of document.querySelectorAll<HTMLImageElement>('img[src*="good.png"]')) if (!img.naturalWidth) out.push(`the workspace's own picture is not shown: ${img.getAttribute("src")}`);
          return out;
        })).map((w) => `${p}: ${w}`),
      );
    }
    expect(shown.length, `the words are seen on ${shown.join(", ")}`).toBeGreaterThanOrEqual(8);
    expect(wrong).toEqual([]);
    // A slide may show pictures and pages of the web (the person's own talk); nothing else may.
    expect(away.filter((a) => !a.startsWith(deck))).toEqual([]);
    expect(missing).toEqual([]);
    expect(sent, "sent by looking").toEqual([]);
    expect(holds(root()), "files changed by looking at them").toEqual(before);
  });
});
