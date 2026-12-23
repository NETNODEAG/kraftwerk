import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { goHome, navButton } from "./nav.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (): string => (JSON.parse(readFileSync(path.join(here, ".fixture.json"), "utf8")) as { root: string }).root;

/** What is written and not sent stays while another page is up (web/src/drafts.ts): per chat, per place, per thing. */
test.describe("a message not sent yet", () => {
  const SKILL = "draft-probe";
  const ids: string[] = [];
  test.beforeAll(async ({ request }) => {
    mkdirSync(path.join(fixture(), "skills", SKILL), { recursive: true });
    writeFileSync(path.join(fixture(), "skills", SKILL, "SKILL.md"), `---\nname: ${SKILL}\ndescription: probes drafts\n---\n# Probe\n`);
    for (let i = 0; i < 2; i++) ids.push(((await (await request.post("/api/chats", { data: { agent: "claude", scope: { kind: "kraftwerk" } } })).json()) as { id: string }).id);
  });
  test.afterAll(async ({ request }) => {
    // The agent asks before it goes on: stopped first, or the turn it ends writes the deleted chat once more.
    await expect.poll(async () => JSON.stringify(await (await request.get("/api/attention")).json())).toContain(ids[0]);
    await request.post(`/api/chats/${ids[0]}/cancel`);
    await expect.poll(async () => ((await (await request.get("/api/chats")).json()) as { chats: { id: string; busy?: boolean }[] }).chats.find((c) => c.id === ids[0])?.busy ?? false).toBe(false);
    for (const id of ids) await request.delete(`/api/chats/${id}`);
    rmSync(path.join(fixture(), "skills", SKILL), { recursive: true, force: true });
  });

  test("stays in its chat, on Home and at a skill, each its own, also after a reload and beside a thing; sent, it is gone", async ({ page }) => {
    const box = page.getByRole("region", { name: "Conversation" }).locator(".composer textarea");
    await page.goto(`/#/agents/chats/${ids[0]}`);
    await box.fill("half a thought");
    // Another chat has its own.
    await page.goto(`/#/agents/chats/${ids[1]}`);
    await expect(box).toHaveValue("");
    await box.fill("something else");

    await goHome(page);
    const start = page.getByRole("textbox", { name: "New session" });
    await start.fill("for later");
    await navButton(page, "skills").click();
    await page.locator(`[data-skill='${SKILL}']`).click();
    const ask = page.getByRole("region", { name: "Use this skill" }).getByRole("textbox");
    await expect(ask).toHaveValue("");
    await ask.fill("on the notes");
    await goHome(page);
    await expect(start).toHaveValue("for later");
    await page.goto(`/#/skills/${SKILL}`);
    await expect(ask).toHaveValue("on the notes");

    await page.goto(`/#/agents/chats/${ids[0]}`);
    await expect(box).toHaveValue("half a thought");
    await page.reload();
    await expect(box).toHaveValue("half a thought");

    // The same chat beside a thing has the same message, and what is added there is in the chat again.
    await page.goto(`/#/skills/${SKILL}?chat=${ids[0]}`);
    const beside = page.getByRole("region", { name: "Agent chat" }).locator(".composer textarea");
    await expect(beside).toHaveValue("half a thought");
    await beside.fill("a whole thought");
    await page.locator(".thing-close").click();
    await expect(box).toHaveValue("a whole thought");

    await box.press("Enter");
    await expect(page.getByRole("region", { name: "Conversation" }).locator(".chat-thread")).toContainText("a whole thought");
    await expect(box).toHaveValue("");
    await page.goto(`/#/agents/chats/${ids[1]}`);
    await expect(box).toHaveValue("something else");
    await page.goto(`/#/agents/chats/${ids[0]}`);
    await expect(box).toHaveValue("");
  });
});
