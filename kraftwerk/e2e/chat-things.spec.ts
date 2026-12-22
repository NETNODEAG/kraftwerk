import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { inContext } from "./nav.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (): string => (JSON.parse(readFileSync(path.join(here, ".fixture.json"), "utf8")) as { root: string }).root;

/**
 * The things a chat works on: the chat is the workpane, and its things are
 * behind one button at the end of the title row. What the agent makes while
 * the chat is on screen is linked to it and marked there — the chat stays as
 * it is; a row of the button's list opens its thing beside the chat, and so
 * does a reference in the conversation. While a thing is open beside the chat
 * the panel follows what the agent touched last, and the chat comes back
 * with its panel until that is closed.
 * The agent is the scripted fake (test/helpers/fake-acp-agent.mjs):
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

  test("what the agent makes is linked and marked on the button: a row opens it beside the chat, and the open panel follows the agent and comes back with the chat", async ({ page }) => {
    await page.goto(`/#/agents/chats/${id}`);
    const shell = page.locator("main.shell");
    const chat = page.getByRole("region", { name: "Conversation" });
    const preview = page.getByRole("complementary", { name: "Preview" });
    const button = page.locator(".space-title .in-context");
    /** A thing's row in the button's list, which is opened for it. */
    const row = async (slug: string) => (await inContext(page)).locator(`[data-thing='workflows:${slug}']`);
    const say = async (text: string) => {
      const box = chat.getByRole("textbox").last();
      await box.fill(text);
      await box.press("Enter");
    };
    await expect(shell).toHaveAttribute("data-pane", "chat");
    await expect(chat).toBeVisible();
    await expect(button).toHaveCount(0);

    // The agent makes a workflow: the chat stays as it is, and the button counts the workflow, marked until it is looked at.
    await say(`make workflow ${ONE}`);
    await expect(button).toHaveAttribute("data-count", "1");
    await expect(button.locator(".in-context-mark")).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`#/agents/chats/${id}$`));
    await expect(shell).toHaveAttribute("data-pane", "chat");
    await expect((await row(ONE)).locator(".thing-mark")).toBeVisible();

    // Its row opens it beside the chat: both show, and the mark is gone.
    await (await row(ONE)).getByRole("menuitem").click();
    await expect(page).toHaveURL(new RegExp(`#/agents/chats/${id}\\?open=workflows%3A${ONE}$`));
    await expect(shell).toHaveAttribute("data-pane", "both");
    await expect(preview.getByRole("heading", { level: 2, name: ONE })).toBeVisible();
    await expect(chat).toContainText(`make workflow ${ONE}`);
    await expect(button.locator(".in-context-mark")).toHaveCount(0);
    await expect(preview.locator(".thing-link")).toHaveAttribute("aria-pressed", "true");
    await expect((await row(ONE)).getByRole("menuitem")).toHaveAttribute("aria-current", "true");
    await expect((await row(ONE)).locator(".thing-mark")).toHaveCount(0);
    await page.keyboard.press("Escape");

    // Closed, the chat is alone again; the workflow stays one of its things.
    await preview.getByRole("link", { name: "Close the preview" }).click();
    await expect(shell).toHaveAttribute("data-pane", "chat");
    await expect(button).toHaveAttribute("data-count", "1");

    // A chat opened by a link that names only the chat is the chat: its things are behind the button, nothing opens by itself.
    await page.goto("/#/");
    await page.goto(`/#/agents/chats/${id}`);
    await expect(chat).toContainText(`make workflow ${ONE}`);
    await expect(button).toHaveAttribute("data-count", "1");
    await expect(page).toHaveURL(new RegExp(`#/agents/chats/${id}$`));
    await expect(shell).toHaveAttribute("data-pane", "chat");

    // A second thing: a second row, the one worked on last is last, and only the new one is marked.
    await say(`make workflow ${TWO}`);
    await expect(button).toHaveAttribute("data-count", "2");
    await expect(button.locator(".in-context-mark")).toBeVisible();
    const menu = await inContext(page);
    await expect(menu.locator("[data-thing]")).toHaveCount(2);
    await expect(menu.locator("[data-thing]").last()).toHaveAttribute("data-thing", `workflows:${TWO}`);
    await expect((await row(TWO)).locator(".thing-mark")).toBeVisible();
    await expect((await row(ONE)).locator(".thing-mark")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(shell).toHaveAttribute("data-pane", "chat");

    // A reference in the conversation opens its thing beside the chat, like its row.
    await chat.locator("a.md-ref", { hasText: `workflow:${TWO}` }).click();
    await expect(page).toHaveURL(new RegExp(`#/agents/chats/${id}\\?open=workflows%3A${TWO}$`));
    await expect(shell).toHaveAttribute("data-pane", "both");
    await expect(preview.getByRole("heading", { level: 2, name: TWO })).toBeVisible();
    await expect(button.locator(".in-context-mark")).toHaveCount(0);
    // Another row swaps what is beside the chat.
    await (await row(ONE)).getByRole("menuitem").click();
    await expect(preview.getByRole("heading", { level: 2, name: ONE })).toBeVisible();
    await expect(shell).toHaveAttribute("data-pane", "both");
    await expect((await row(ONE)).getByRole("menuitem")).toHaveAttribute("aria-current", "true");
    await expect((await row(TWO)).getByRole("menuitem")).not.toHaveAttribute("aria-current", "true");
    await page.keyboard.press("Escape");

    // With the panel open it switches to what the agent touched last, by itself.
    await say(`make workflow ${TWO}`);
    await expect(page).toHaveURL(new RegExp(`open=workflows%3A${TWO}$`));
    await expect(preview.getByRole("heading", { level: 2, name: TWO })).toBeVisible();
    await expect(chat).toBeVisible();
    // Left open, the chat comes back with what it worked on last beside it, also by a link that names only the chat.
    await page.goto("/#/");
    await page.goto(`/#/agents/chats/${id}`);
    await expect(page).toHaveURL(new RegExp(`#/agents/chats/${id}\\?open=workflows%3A${TWO}$`));
    await expect(shell).toHaveAttribute("data-pane", "both");
    // The row of what is open closes the panel, and the chat stays alone on the next visit.
    await (await row(TWO)).getByRole("menuitem").click();
    await expect(page).toHaveURL(new RegExp(`#/agents/chats/${id}$`));
    await expect(shell).toHaveAttribute("data-pane", "chat");
    await page.goto("/#/");
    await page.goto(`/#/agents/chats/${id}`);
    await expect(chat).toContainText(`make workflow ${ONE}`);
    await expect(page).toHaveURL(new RegExp(`#/agents/chats/${id}$`));
    await expect(shell).toHaveAttribute("data-pane", "chat");
  });
});
