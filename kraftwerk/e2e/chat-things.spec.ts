import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (): string => (JSON.parse(readFileSync(path.join(here, ".fixture.json"), "utf8")) as { root: string }).root;

/**
 * The things a chat works on, in the workpane: each is a tab beside the
 * chat's own, in the title row. What the agent makes while the chat is on
 * screen is linked to it and its tab is marked — the chat stays in front;
 * the tabs bring a thing to the front and the chat back; a reference in the
 * conversation opens its thing. Side by side (the strip's last button) the
 * thing shows beside the chat at once, and the chat's tab closes the side.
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

  test("what the agent makes becomes a marked tab and stays linked: the tabs switch between the chat and its things; side by side it shows at once", async ({ page }) => {
    await page.goto(`/#/agents/chats/${id}`);
    const shell = page.locator("main.shell");
    const chat = page.getByRole("region", { name: "Conversation" });
    const preview = page.getByRole("complementary", { name: "Preview" });
    const things = page.locator(".space-title .place-views");
    const chatTab = things.locator("[data-tab='chat']");
    const tab = (slug: string) => things.locator(`[data-thing='workflows:${slug}']`);
    const say = async (text: string) => {
      const box = chat.getByRole("textbox").last();
      await box.fill(text);
      await box.press("Enter");
    };
    await expect(shell).toHaveAttribute("data-pane", "chat");
    await expect(things.locator("[data-thing]")).toHaveCount(0);
    await expect(chatTab).toHaveAttribute("aria-current", "true");

    // The agent makes a workflow: the chat stays in front, and the workflow is its tab, marked until it is looked at.
    await say(`make workflow ${ONE}`);
    await expect(tab(ONE)).toBeVisible();
    await expect(tab(ONE).locator(".tab-mark")).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`#/agents/chats/${id}$`));
    await expect(shell).toHaveAttribute("data-pane", "chat");

    // Its tab brings it to the front, with the workpane's whole width: the mark is gone, the chat waits behind its tab.
    await tab(ONE).getByRole("link").click();
    await expect(page).toHaveURL(new RegExp(`#/agents/chats/${id}\\?open=workflows%3A${ONE}$`));
    await expect(shell).toHaveAttribute("data-pane", "thing");
    await expect(preview.getByRole("heading", { level: 2, name: ONE })).toBeVisible();
    await expect(chat).toBeHidden();
    await expect(tab(ONE).getByRole("link")).toHaveAttribute("aria-current", "true");
    await expect(tab(ONE).locator(".tab-mark")).toHaveCount(0);
    await expect(preview.locator(".thing-link")).toHaveAttribute("aria-pressed", "true");

    // The chat's tab: the chat in front, as it was left; the workflow keeps its tab, also when the thing is closed.
    await chatTab.click();
    await expect(shell).toHaveAttribute("data-pane", "chat");
    await expect(chat).toContainText(`make workflow ${ONE}`);
    await tab(ONE).getByRole("link").click();
    await preview.getByRole("link", { name: "close the preview" }).click();
    await expect(shell).toHaveAttribute("data-pane", "chat");
    await expect(tab(ONE)).toBeVisible();

    // A chat opened by a link that names only the chat is the chat: its things are tabs, nothing opens by itself.
    await page.goto("/#/");
    await page.goto(`/#/agents/chats/${id}`);
    await expect(chat).toContainText(`make workflow ${ONE}`);
    await expect(tab(ONE)).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`#/agents/chats/${id}$`));
    await expect(shell).toHaveAttribute("data-pane", "chat");

    // A second thing: a second tab, the one worked on last is last, and only the new one is marked.
    await say(`make workflow ${TWO}`);
    await expect(things.locator("[data-thing]")).toHaveCount(2);
    await expect(things.locator("[data-thing]").last()).toHaveAttribute("data-thing", `workflows:${TWO}`);
    await expect(tab(TWO).locator(".tab-mark")).toBeVisible();
    await expect(tab(ONE).locator(".tab-mark")).toHaveCount(0);
    await expect(shell).toHaveAttribute("data-pane", "chat");

    // A reference in the conversation opens its thing: in front, like its tab.
    await chat.locator("a.md-ref", { hasText: `workflow:${TWO}` }).click();
    await expect(page).toHaveURL(new RegExp(`#/agents/chats/${id}\\?open=workflows%3A${TWO}$`));
    await expect(preview.getByRole("heading", { level: 2, name: TWO })).toBeVisible();
    await expect(tab(TWO).locator(".tab-mark")).toHaveCount(0);
    await tab(ONE).getByRole("link").click();
    await expect(preview.getByRole("heading", { level: 2, name: ONE })).toBeVisible();
    await expect(tab(ONE).getByRole("link")).toHaveAttribute("aria-current", "true");
    await expect(tab(TWO).getByRole("link")).not.toHaveAttribute("aria-current", "true");

    // Side by side, kept in this browser: the chat and the thing that is open next to each other, both tabs lit.
    await page.locator(".space-title .split-toggle").click();
    await expect(shell).toHaveAttribute("data-pane", "both");
    await expect(chat).toBeVisible();
    await expect(preview.getByRole("heading", { level: 2, name: ONE })).toBeVisible();
    await expect(chatTab).toHaveAttribute("aria-current", "true");
    await expect(tab(ONE).getByRole("link")).toHaveAttribute("aria-current", "true");
    // There the workpane switches to what the agent touched last, by itself.
    await say(`make workflow ${TWO}`);
    await expect(page).toHaveURL(new RegExp(`open=workflows%3A${TWO}$`));
    await expect(preview.getByRole("heading", { level: 2, name: TWO })).toBeVisible();
    // The chat's tab closes the side, and the chat stays alone on the next visit; a thing's tab opens the side again.
    await chatTab.click();
    await expect(shell).toHaveAttribute("data-pane", "chat");
    await page.goto("/#/");
    await page.goto(`/#/agents/chats/${id}`);
    await expect(chat).toContainText(`make workflow ${ONE}`);
    await expect(page).toHaveURL(new RegExp(`#/agents/chats/${id}$`));
    await tab(TWO).getByRole("link").click();
    await expect(shell).toHaveAttribute("data-pane", "both");
    // Opened by a link that names only the chat, it brings what it worked on last beside it.
    await page.goto("/#/");
    await page.goto(`/#/agents/chats/${id}`);
    await expect(page).toHaveURL(new RegExp(`#/agents/chats/${id}\\?open=workflows%3A${TWO}$`));
    await expect(shell).toHaveAttribute("data-pane", "both");

    // Back to tabs: one in front again.
    await page.locator(".space-title .split-toggle").click();
    await expect(page.locator(".space-title .split-toggle")).toHaveAttribute("aria-pressed", "false");
    await expect(shell).toHaveAttribute("data-pane", "thing");
  });
});
