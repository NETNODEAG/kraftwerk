import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { inContext } from "./nav.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (): string => (JSON.parse(readFileSync(path.join(here, ".fixture.json"), "utf8")) as { root: string }).root;

/**
 * The things a chat works on: the chat is alone in the workpane, and its
 * things are behind one button at the end of its head. What the agent makes
 * is linked to it and marked there — the chat stays as it is; a row of the
 * button's list leads to its thing's page and brings the chat along, and so
 * does a reference in the conversation. Closing the thing leaves the chat.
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

  test("what the agent makes is linked and marked on the button; a row leads to its page and brings the chat along, closing it leaves the chat", async ({ page }) => {
    await page.goto(`/#/agents/chats/${id}`);
    const shell = page.locator("main.shell");
    const chat = page.getByRole("region", { name: "Conversation" });
    const panel = page.getByRole("region", { name: "Agent chat" });
    const title = page.locator(".thing-bar").getByRole("heading", { level: 2 });
    const close = page.getByRole("link", { name: "Close context panel" });
    const button = page.locator(".chat-head .in-context");
    /** A thing's row in the button's list, which is opened for it. */
    const row = async (slug: string, head?: string) => (await inContext(page, head)).locator(`[data-thing='workflows:${slug}']`);
    const PANEL = ".chat-panel-head";
    const say = async (where: typeof chat, text: string) => {
      const box = where.getByRole("textbox").last();
      await box.fill(text);
      await box.press("Enter");
    };
    const alone = async () => {
      await expect(page).toHaveURL(new RegExp(`#/agents/chats/${id}$`));
      await expect(shell).toHaveAttribute("data-pane", "chat");
    };
    const beside = async (slug: string) => {
      await expect(page).toHaveURL(new RegExp(`#/workflows/${slug}\\?chat=${id}$`));
      await expect(shell).toHaveAttribute("data-pane", "page");
      await expect(title).toHaveText(slug);
      await expect(panel).toHaveAttribute("data-chat", id);
      await expect(panel).toContainText(`make workflow ${ONE}`);
    };
    await alone();
    await expect(chat).toBeVisible();
    await expect(button).toHaveCount(0);

    // The agent makes a workflow: the chat stays as it is, and the button counts the workflow, marked until it is looked at.
    await say(chat, `make workflow ${ONE}`);
    await expect(button).toHaveAttribute("data-count", "1");
    await expect(button.locator(".in-context-mark")).toBeVisible();
    await alone();
    await expect((await row(ONE)).locator(".thing-mark")).toBeVisible();

    // Its row leads to the workflow's page, with this chat beside it; the mark is gone, and it is the current one of the chat's things.
    await (await row(ONE)).getByRole("menuitem").click();
    await beside(ONE);
    await expect(page.locator(`${PANEL} .in-context-mark`)).toHaveCount(0);
    await expect((await row(ONE, PANEL)).getByRole("menuitem")).toHaveAttribute("aria-current", "true");
    await page.keyboard.press("Escape");
    // The sidebar stays where it is.
    await expect(page.getByRole("region", { name: "Contents" })).toBeVisible();

    // Opened from the chat there is nothing to go back to but the chat: the thing is closed, and stays one of the chat's things.
    await expect(page.locator(".thing-back")).toHaveCount(0);
    await close.click();
    await alone();
    await expect(button).toHaveAttribute("data-count", "1");
    // The current row of the list closes it too, and so does Escape.
    await (await row(ONE)).getByRole("menuitem").click();
    await beside(ONE);
    await (await row(ONE, PANEL)).getByRole("menuitem").click();
    await alone();
    await expect(button).toHaveAttribute("data-count", "1");
    await (await row(ONE)).getByRole("menuitem").click();
    await beside(ONE);
    await page.locator("body").press("Escape");
    await alone();
    await expect(button.locator(".in-context-mark")).toHaveCount(0);

    // A second thing: a second row, the one worked on last is last, and only the new one is marked.
    await say(chat, `make workflow ${TWO}`);
    await expect(button).toHaveAttribute("data-count", "2");
    await expect(button.locator(".in-context-mark")).toBeVisible();
    const menu = await inContext(page);
    await expect(menu.locator("[data-thing]")).toHaveCount(2);
    await expect(menu.locator("[data-thing]").last()).toHaveAttribute("data-thing", `workflows:${TWO}`);
    await expect((await row(TWO)).locator(".thing-mark")).toBeVisible();
    await expect((await row(ONE)).locator(".thing-mark")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await alone();

    // A reference in the conversation leads to its thing like its row does, also from the chat beside a thing.
    await chat.locator("a.md-ref", { hasText: `workflow:${TWO}` }).click();
    await beside(TWO);
    await (await row(ONE, PANEL)).getByRole("menuitem").click();
    await beside(ONE);

    // The agent changes another thing: nothing moves, the button beside the thing has the mark.
    await say(panel, `make workflow ${TWO}`);
    await expect(page.locator(`${PANEL} .in-context-mark`)).toBeVisible();
    await beside(ONE);
    // The thing's tabs keep the chat, and closing still leads to it.
    await page.getByRole("region", { name: `Workflow ${ONE}` }).getByRole("tab", { name: "Details" }).click();
    await expect(page).toHaveURL(new RegExp(`#/workflows/${ONE}/details`));
    await expect(panel).toHaveAttribute("data-chat", id);
    await close.click();
    await alone();

    // An older link with the thing beside the chat leads to the thing's page, with the chat.
    await page.goto(`/#/agents/chats/${id}?open=${encodeURIComponent(`workflows:${TWO}`)}`);
    await beside(TWO);
  });
});
