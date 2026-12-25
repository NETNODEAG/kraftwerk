import { readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { inContext, navButton } from "./nav.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (): string => (JSON.parse(readFileSync(path.join(here, ".fixture.json"), "utf8")) as { root: string }).root;

/**
 * The files a chat makes: a card under the reply opens the chat's files at
 * it, with the chat beside them; they are one thing in the chat's context,
 * "Files", however many there are. Files lists them under "Chats", in a
 * folder by the chat's title, to look at only. The agent is
 * the scripted fake (test/helpers/fake-acp-agent.mjs): "write file <path>".
 */
test.describe("the files of a chat", () => {
  let id = "";
  test.beforeAll(async ({ request }) => {
    id = ((await (await request.post("/api/chats", { data: { agent: "claude", scope: { kind: "kraftwerk" } } })).json()) as { id: string }).id;
  });
  test.afterAll(async ({ request }) => {
    if (id) await request.delete(`/api/chats/${id}`);
    rmSync(path.join(fixture(), "kraftwerk-data/files"), { recursive: true, force: true });
    rmSync(path.join(fixture(), "kraftwerk-data/trash"), { recursive: true, force: true });
  });

  test("a card opens the file beside the chat; Files has it under Chats, read-only", async ({ page }) => {
    await page.goto(`/#/agents/chats/${id}`);
    const chat = page.getByRole("region", { name: "Conversation" });
    const box = chat.getByRole("textbox").last();
    await box.fill("write file chat/offer.md");
    await box.press("Enter");
    const card = chat.locator(".made-files").getByRole("link", { name: "offer.md" });
    await expect(card).toBeVisible();
    // The chat stays as it is until the card is pressed.
    await expect(page).toHaveURL(new RegExp(`#/agents/chats/${id}$`));

    await card.click();
    await expect(page).toHaveURL(new RegExp(`#/chat-files/${id}\\?chat=${id}&file=`));
    const file = page.getByRole("region", { name: "Files of the chat" });
    await expect(file.getByRole("treeitem", { name: "offer.md" })).toHaveAttribute("aria-selected", "true");
    await expect(file.locator(".files-md h1")).toHaveText("offer.md");
    await expect(page.getByRole("region", { name: "Agent chat" })).toHaveAttribute("data-chat", id);
    await expect(page.locator(".thing-bar").getByRole("heading", { level: 2 })).toHaveText("Files");

    // A second file: still one thing in the context, and both are in the browser.
    const side = page.getByRole("region", { name: "Agent chat" }).getByRole("textbox").last();
    await side.fill("write file chat/notes.md");
    await side.press("Enter");
    await expect(file.getByRole("treeitem")).toHaveCount(2);
    const things = await inContext(page, ".chat-panel-head");
    await expect(things.locator("[data-thing^='chatfiles:']")).toHaveCount(1);
    await expect(things.locator("[data-thing^='files:']")).toHaveCount(0);
    await expect(things.getByRole("menuitem", { name: /Files/ })).toHaveAttribute("aria-current", "true");
    await expect(things).toContainText("2 files");
    await page.keyboard.press("Escape");
    await file.getByRole("treeitem", { name: "notes.md" }).click();
    await expect(file.locator(".files-md h1")).toHaveText("notes.md");

    // A folder in the chat: closed, opened, the file in it picked.
    await side.fill("write file chat/drafts/v2.md");
    await side.press("Enter");
    const drafts = file.getByRole("treeitem", { name: "drafts" });
    await expect(drafts).toHaveAttribute("aria-expanded", "false");
    await drafts.click();
    await file.getByRole("treeitem", { name: "v2.md" }).click();
    await expect(file.locator(".files-md h1")).toHaveText("v2.md");
    await expect(drafts).toHaveAttribute("aria-expanded", "true");
    // The arrows: left closes the folder the file is in, up and down walk the rows, right opens a folder and goes into it.
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    await expect(drafts).toHaveAttribute("aria-expanded", "false");
    await expect(drafts).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await expect(file.getByRole("treeitem", { name: "v2.md" })).toHaveAttribute("aria-selected", "true");
    // Folders first: drafts, v2.md in it, then notes.md and offer.md. Down picks the next file, up walks back to the folder.
    await page.keyboard.press("ArrowDown");
    await expect(file.getByRole("treeitem", { name: "notes.md" })).toHaveAttribute("aria-selected", "true");
    await expect(file.locator(".files-md h1")).toHaveText("notes.md");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    await expect(drafts).toHaveAttribute("aria-selected", "true");
    await file.getByRole("treeitem", { name: "offer.md" }).click();

    // Written again, it is shown anew.
    const listed = (await (await page.request.get(`/api/files/list?scope=chats&path=${id}`)).json()) as { root: string };
    writeFileSync(path.join(fixture(), listed.root, id, "attachments/offer.md"), "# Second version\n");
    await expect(file.locator(".files-md h1")).toHaveText("Second version", { timeout: 15_000 });

    await page.getByRole("link", { name: "Close context panel" }).click();
    await expect(page).toHaveURL(new RegExp(`#/agents/chats/${id}$`));

    // Under Files.
    await navButton(page, "files").click();
    const files = page.locator(".files-browser");
    // The chats' files under a heading of their own, between the workspace's files and the projects'.
    await expect(files.locator(".files-divider[data-divider=chats]")).toHaveText("Chat files");
    await files.getByRole("option", { name: "Chats", exact: true }).click();
    const folder = files.locator(`[data-path="${id}"]`);
    await expect(folder).not.toContainText(id);
    await folder.click();
    await files.getByRole("option", { name: "offer.md", exact: true }).click();
    await expect(files.getByRole("region", { name: "Preview of offer.md" }).locator("h1")).toHaveText("Second version");
    for (const name of ["Rename offer.md", "Delete offer.md", "New folder", "Upload"]) await expect(files.getByRole("button", { name, exact: true })).toHaveCount(0);
    await files.getByRole("link", { name: "Open the chat" }).click();
    await expect(page).toHaveURL(new RegExp(`#/agents/chats/${id}$`));
  });
});
