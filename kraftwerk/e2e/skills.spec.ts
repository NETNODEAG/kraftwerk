import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (): string => (JSON.parse(readFileSync(path.join(here, ".fixture.json"), "utf8")) as { root: string }).root;

/** Where #/skills leads: to the list of skills under the gear; a skill opens on its own page (full width). */
test.describe("skills landing", () => {
  const NAME = "landing-probe";
  test.afterAll(() => rmSync(path.join(fixture(), "skills", NAME), { recursive: true, force: true }));

  test("a bare #/skills is the list of skills; a skill opens on its own page", async ({ page }) => {
    await page.goto("/#/skills");
    await expect(page).toHaveURL(/#\/settings\/skills$/);

    const dir = path.join(fixture(), "skills", NAME);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "SKILL.md"), "---\nname: landing-probe\ndescription: probes the landing\n---\n# Landing probe\n");
    await page.reload();
    await page.getByRole("link", { name: `/${NAME}` }).click();
    // The skill's page is it at full width: no list of skills beside it.
    await expect(page).toHaveURL(new RegExp(`#/skills/${NAME}$`));
    await expect(page.getByRole("navigation", { name: "Full width" })).toContainText("Skill");
    await expect(page.locator(".shell-global .runs-side")).toHaveCount(0);
  });

  test("a skill opened on Home is used from there: its command plus the user's text starts a new chat, the skill stays its tab", async ({ page }) => {
    await page.goto(`/#/?kind=skills&open=${encodeURIComponent(`skills:${NAME}`)}`);
    const run = page.getByRole("region", { name: "use this skill" });
    await expect(run.locator("code")).toHaveText(`/${NAME}`);
    // Ralv by default; an agent can be picked instead.
    await expect(run.getByRole("button", { name: "chat with" })).toContainText("Ralv");
    await run.getByLabel("what to do with the skill").fill("tidy this up");
    await run.getByRole("button", { name: "send to a new chat" }).click();
    // The chat opens in front; the skill stays open as the tab beside it, and the list stays filtered.
    await expect(page).toHaveURL(/#\/agents\/chats\/chat-[\w-]+\?kind=skills&open=skills%3A[^&]+&front=chat$/);
    await expect(page.locator("main.shell")).toHaveAttribute("data-pane", "chat");
    await expect(page.getByRole("region", { name: "Conversation" })).toContainText(`/${NAME} tidy this up`);
    await page.locator(`.place-views [data-thing='skills:${NAME}']`).getByRole("link").click();
    await expect(page.getByRole("complementary", { name: "Preview" }).getByRole("region", { name: "use this skill" })).toBeVisible();
    await expect(page.locator(`.artifact-row[data-key='skills:${NAME}']`)).toHaveAttribute("aria-current", "true");
    // The chat runs the skill: while it is at it (the fake agent asks before it goes on), it leads the skills' list (`startedBy` in artifacts.tsx).
    await expect(page.locator(".artifact-row").first()).toHaveAttribute("data-artifact", "chats");
    await expect(page.locator(".artifact-row").first()).toHaveAttribute("data-live", /^(working|waiting)$/);
  });

  test("on the skill's own page the chat opens in the panel beside it; / offers skills and @ picks the agent in a chat window", async ({ page, request }) => {
    expect((await request.put("/api/agents/card-probe", { data: { name: "Card Probe", emoji: "🃏", harness: "claude" } })).status()).toBe(200);
    try {
      await page.goto(`/#/skills/${NAME}`);
      // The chat started from the skill in the workpane is linked to it: full width shows the same conversation. "new chat" starts over.
      const panel = page.getByRole("region", { name: "agent chat" });
      await expect(panel.locator(".chat-thread")).toContainText(`/${NAME} tidy this up`);
      await panel.getByRole("button", { name: "new chat" }).click();
      const run = page.getByRole("region", { name: "use this skill" });
      // "@" offers the agents; picking one sets who the chat is with and leaves the text clean.
      const field = run.getByLabel("what to do with the skill");
      await field.fill("look at this @card");
      await run.locator(".card-menu").getByRole("option", { name: /Card Probe/ }).click();
      await expect(run.getByRole("button", { name: "chat with" })).toContainText("Card Probe");
      await expect(field).toHaveValue("look at this ");
      await run.getByRole("button", { name: "chat with" }).click();
      await page.getByRole("menuitemradio", { name: /Ralv \(default\)/ }).click();
      await run.getByRole("button", { name: "send to a new chat" }).click();
      // The page stays; the chat is at full width's chat panel beside the skill, which "chat" in the bar hides.
      const aside = page.getByRole("region", { name: "agent chat" });
      await expect(aside.locator(".chat-thread")).toContainText(`/${NAME} look at this`);
      await expect(page).toHaveURL(new RegExp(`#/skills/${NAME}$`));
      await aside.getByRole("button", { name: "hide the chat" }).click();
      await expect(aside).toHaveCount(0);

      // Home's composer is the same window: "/" at the start offers the skills.
      await page.goto("/#/agents/chats");
      const composer = page.getByRole("region", { name: "start a session" });
      await composer.getByRole("textbox", { name: "new session" }).fill("/landing");
      await composer.locator(".card-menu").getByRole("option", { name: new RegExp(`/${NAME}`) }).click();
      await expect(composer.getByRole("textbox", { name: "new session" })).toHaveValue(`/${NAME} `);
    } finally {
      await request.delete("/api/agents/card-probe");
    }
  });
});
