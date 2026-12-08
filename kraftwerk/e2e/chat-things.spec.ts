import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (): string => (JSON.parse(readFileSync(path.join(here, ".fixture.json"), "utf8")) as { root: string }).root;

/**
 * The things a chat works on, in the workpane: what the agent makes while
 * the chat is on screen shows beside it and is linked to it; the chips at
 * the head of the chat close the side, bring a thing back and switch
 * between them; a reference in the conversation opens its thing beside the
 * chat. The agent is the scripted fake (test/helpers/fake-acp-agent.mjs):
 * "make workflow <slug>" writes the workflow and says so.
 */
test.describe("the things a chat works on", () => {
  const ONE = "chip-flow";
  const TWO = "chip-other";
  let id = "";
  test.beforeAll(async ({ request }) => {
    id = ((await (await request.post("/api/chats", { data: { agent: "claude", scope: { kind: "kraftwerk" } } })).json()) as { id: string }).id;
  });
  test.afterAll(async ({ request }) => {
    if (id) await request.delete(`/api/chats/${id}`);
    for (const slug of [ONE, TWO]) rmSync(path.join(fixture(), "workflows", slug), { recursive: true, force: true });
  });

  test("what the agent makes shows beside the chat and stays linked: chips close, reopen and switch; a reference opens beside the chat", async ({ page }) => {
    await page.goto(`/#/agents/chats/${id}`);
    const shell = page.locator("main.shell");
    const chat = page.getByRole("region", { name: "Conversation" });
    const preview = page.getByRole("complementary", { name: "Preview" });
    const things = chat.getByRole("navigation", { name: "Linked to this chat" });
    const chip = (slug: string) => things.locator(`[data-thing='workflows:${slug}']`);
    const say = async (text: string) => {
      const box = chat.getByRole("textbox").last();
      await box.fill(text);
      await box.press("Enter");
    };
    await expect(shell).toHaveAttribute("data-pane", "chat");
    await expect(things).toHaveCount(0);

    // The agent makes a workflow: it opens beside the chat by itself, and it is the chat's.
    await say(`make workflow ${ONE}`);
    await expect(page).toHaveURL(new RegExp(`#/agents/chats/${id}\\?open=workflows%3A${ONE}$`));
    await expect(shell).toHaveAttribute("data-pane", "both");
    await expect(preview.getByRole("heading", { level: 2, name: ONE })).toBeVisible();
    await expect(chip(ONE).getByRole("link")).toHaveAttribute("aria-current", "true");
    await expect(preview.locator(".thing-link")).toHaveAttribute("aria-pressed", "true");

    // Closed, the chat is alone and stays so on the next visit; the chip is the way back.
    await preview.getByRole("link", { name: "close the preview" }).click();
    await expect(shell).toHaveAttribute("data-pane", "chat");
    await page.goto("/#/");
    await page.goto(`/#/agents/chats/${id}`);
    await expect(chat).toContainText(`make workflow ${ONE}`);
    await expect(chip(ONE)).toBeVisible();
    await expect(shell).toHaveAttribute("data-pane", "chat");
    await chip(ONE).getByRole("link").click();
    await expect(shell).toHaveAttribute("data-pane", "both");
    await expect(preview.getByRole("heading", { level: 2, name: ONE })).toBeVisible();

    // A second thing: the workpane switches to what the agent touched last, and the chips switch back.
    await say(`make workflow ${TWO}`);
    await expect(page).toHaveURL(new RegExp(`open=workflows%3A${TWO}$`));
    await expect(preview.getByRole("heading", { level: 2, name: TWO })).toBeVisible();
    await expect(things.locator("[data-thing]")).toHaveCount(2);
    // The one worked on last comes first.
    await expect(things.locator("[data-thing]").first()).toHaveAttribute("data-thing", `workflows:${TWO}`);
    await chip(ONE).getByRole("link").click();
    await expect(preview.getByRole("heading", { level: 2, name: ONE })).toBeVisible();
    await expect(chip(ONE).getByRole("link")).toHaveAttribute("aria-current", "true");
    await expect(chip(TWO).getByRole("link")).not.toHaveAttribute("aria-current", "true");

    // A reference in the conversation opens its thing beside the chat; the chat stays.
    await chat.locator("a.md-ref", { hasText: `workflow:${TWO}` }).click();
    await expect(page).toHaveURL(new RegExp(`#/agents/chats/${id}\\?open=workflows%3A${TWO}$`));
    await expect(preview.getByRole("heading", { level: 2, name: TWO })).toBeVisible();

    // A chat opened by a link that names only the chat brings what it worked on last.
    await page.goto("/#/");
    await page.goto(`/#/agents/chats/${id}`);
    await expect(page).toHaveURL(new RegExp(`#/agents/chats/${id}\\?open=workflows%3A${TWO}$`));
  });
});
