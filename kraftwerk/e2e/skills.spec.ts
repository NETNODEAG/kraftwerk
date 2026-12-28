import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { navButton } from "./nav.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (): string => (JSON.parse(readFileSync(path.join(here, ".fixture.json"), "utf8")) as { root: string }).root;

/** Where #/skills leads: to the list of skills in the workpane; a skill has its own page. */
test.describe("skills landing", () => {
  const NAME = "landing-probe";
  test.afterAll(() => rmSync(path.join(fixture(), "skills", NAME), { recursive: true, force: true }));

  test("a bare #/skills is the list of skills; a skill opens on its own page", async ({ page }) => {
    await page.goto("/#/skills");
    await expect(page).toHaveURL(/#\/\?view=skills$/);

    const dir = path.join(fixture(), "skills", NAME);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "SKILL.md"), "---\nname: landing-probe\ndescription: probes the landing\n---\n# Landing probe\n");
    await page.reload();
    await expect(page.locator(`.places-view [data-skill='${NAME}']`)).toBeVisible();
    await page.goto(`/#/skills/${NAME}`);
    // The skill's page is the skill and the chat about it: no list of skills beside it.
    await expect(page).toHaveURL(new RegExp(`#/skills/${NAME}$`));
    await expect(page.locator(".thing-bar")).toContainText("Skill");
    await expect(page.locator(".col-page .runs-side")).toHaveCount(0);
  });

  test("Skills is a button of the sidebar: every skill of the workspace in the main content, one opens on its page, its button stays lit", async ({ page }) => {
    await page.goto("/#/");
    await navButton(page, "skills").click();
    await expect(page).toHaveURL(/#\/\?view=skills$/);
    await expect(navButton(page, "skills")).toHaveAttribute("aria-current", "page");
    await expect(navButton(page, "home")).not.toHaveAttribute("aria-current", "page");
    await expect(page.locator(".ctx .pane-head").getByRole("heading", { name: "Skills" })).toBeVisible();
    await expect(page.locator(".ctx .pane-head").getByRole("link", { name: "New skill" })).toBeVisible();
    const row = page.locator(`.places-view[data-view='skills'] [data-skill='${NAME}']`);
    await expect(row).toContainText("probes the landing");
    await row.click();
    await expect(page).toHaveURL(new RegExp(`#/skills/${NAME}$`));
    await expect(page.locator(".thing-bar").getByRole("heading", { level: 2, name: `/${NAME}` })).toBeVisible();
    await expect(navButton(page, "skills")).toHaveAttribute("aria-current", "page");
  });

  test("a skill opened from the list is used from there: its command plus the user's text starts a new chat beside it", async ({ page, request }) => {
    await page.goto("/#/?kind=skills");
    await page.locator(`.artifact-row[data-key='skills:${NAME}']`).click();
    await expect(page).toHaveURL(new RegExp(`#/skills/${NAME}$`));
    const run = page.getByRole("region", { name: "Use this skill" });
    await expect(run.locator("code")).toHaveText(`/${NAME}`);
    // Ralv by default; an agent can be picked instead.
    await expect(run.getByRole("button", { name: "Chat with" })).toContainText("Ralv");
    await run.getByLabel("What to do with the skill").fill("tidy this up");
    await run.getByRole("button", { name: "Send to a new chat" }).click();
    // The chat opens beside the skill, which stays, and the list stays filtered.
    await expect(page.getByRole("region", { name: "Agent chat" })).toContainText(`/${NAME} tidy this up`);
    await expect(page).toHaveURL(new RegExp(`#/skills/${NAME}$`));
    await expect(page.locator(".kind-filter")).toContainText("Skills");
    await expect(page.locator(`.artifact-row[data-key='skills:${NAME}']`)).toHaveAttribute("aria-current", "true");
    // The chat runs the skill: while it is at it (the fake agent asks before it goes on), it leads the skills' list (`startedBy` in artifacts.tsx).
    await expect(page.locator(".artifact-row").first()).toHaveAttribute("data-artifact", "chats");
    await expect(page.locator(".artifact-row").first()).toHaveAttribute("data-live", /^(working|waiting)$/);
    // The next test finds the chat by its link to the skill, which the page sends without waiting for it.
    await expect.poll(async () => ((await (await request.get("/api/chats")).json()) as { chats: { things?: string[] }[] }).chats.some((c) => c.things?.includes(`skills:${NAME}`))).toBe(true);
  });

  test("on the skill's own page the chat opens in the panel beside it; / offers skills and @ picks the agent in a chat window", async ({ page, request }) => {
    expect((await request.put("/api/agents/card-probe", { data: { name: "Card Probe", emoji: "🃏", harness: "claude" } })).status()).toBe(200);
    try {
      await page.goto(`/#/skills/${NAME}`);
      // The chat started from the skill is linked to it: its page shows the conversation again. "new chat" starts over.
      const panel = page.getByRole("region", { name: "Agent chat" });
      await expect(panel.locator(".chat-thread")).toContainText(`/${NAME} tidy this up`);
      await panel.getByRole("button", { name: "New chat" }).click();
      const run = page.getByRole("region", { name: "Use this skill" });
      // "@" offers the agents; picking one sets who the chat is with and leaves the text clean.
      const field = run.getByLabel("What to do with the skill");
      await field.fill("look at this @card");
      await run.locator(".card-menu").getByRole("option", { name: /Card Probe/ }).click();
      await expect(run.getByRole("button", { name: "Chat with" })).toContainText("Card Probe");
      await expect(field).toHaveValue("look at this ");
      await run.getByRole("button", { name: "Chat with" }).click();
      await page.getByRole("menuitemradio", { name: /Ralv \(default\)/ }).click();
      await run.getByRole("button", { name: "Send to a new chat" }).click();
      // The page stays; the chat is in the panel beside the skill, which can be hidden.
      const aside = page.getByRole("region", { name: "Agent chat" });
      await expect(aside.locator(".chat-thread")).toContainText(`/${NAME} look at this`);
      await expect(page).toHaveURL(new RegExp(`#/skills/${NAME}$`));
      await aside.getByRole("button", { name: "Hide the chat" }).click();
      await expect(aside).toHaveCount(0);

      // Home's composer is the same window: "/" at the start offers the skills.
      await page.goto("/#/agents/chats");
      const composer = page.getByRole("region", { name: "Start a session" });
      await composer.getByRole("textbox", { name: "New session" }).fill("/landing");
      await composer.locator(".card-menu").getByRole("option", { name: new RegExp(`/${NAME}`) }).click();
      await expect(composer.getByRole("textbox", { name: "New session" })).toHaveValue(`/${NAME} `);
    } finally {
      await request.delete("/api/agents/card-probe");
    }
  });
});
