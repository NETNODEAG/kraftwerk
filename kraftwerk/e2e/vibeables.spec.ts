import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { inContext } from "./nav.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (): string => (JSON.parse(readFileSync(path.join(here, ".fixture.json"), "utf8")) as { root: string }).root;

/**
 * Vibeables in the browser: the flag hides the button, settings turn it on,
 * an app opens next to the chat, the preview follows a file edit, a new one
 * is created from the picker, the pane closes. The chat never gets a
 * message, so no agent is spawned.
 */
test.describe("vibeables", () => {
  let chatId = "";

  test.beforeAll(async ({ request }) => {
    await request.put("/api/settings", { data: { vibeables: { enabled: false } } });
    const chat = await request.post("/api/chats", { data: { agent: "claude", scope: { kind: "general" } } });
    chatId = ((await chat.json()) as { id: string }).id;
  });
  test.afterAll(async ({ request }) => {
    if (chatId) await request.delete(`/api/chats/${chatId}`);
    await request.delete("/api/vibeables/demo");
    await request.delete("/api/vibeables/fresh-one");
    await request.put("/api/settings", { data: { vibeables: { enabled: false } } });
  });

  test("the chat offers no vibeable until settings turn the feature on", async ({ page }) => {
    await page.goto(`/#/agents/chats/${chatId}`);
    // The chat is named next to Ralv: the sign it loaded.
    await expect(page.locator(".chat-head .session-crumb")).toContainText("New chat");

    await page.goto("/#/settings");
    await expect(page.locator(".settings-nav a[href='#/settings/apps']")).toHaveCount(0);
    await page.getByRole("checkbox", { name: /Build small apps live/ }).check();
    // Leaving the root empty takes the default, kraftwerk-data/vibeables.
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Saved")).toBeVisible();
    expect(readFileSync(path.join(fixture(), "kraftwerk.yml"), "utf8")).toMatch(/^vibeables: \{\}$/m);

    // The settings navigation links to the apps once the feature is on.
    await expect(page.locator(".settings-nav a[href='#/settings/apps']")).toBeVisible();
  });

  test("an app's page: the app, its chat beside it, what runs it, remove", async ({ page, request }) => {
    expect((await request.post("/api/vibeables", { data: { name: "older" } })).status()).toBe(201);
    expect((await request.post("/api/vibeables", { data: { name: "newer" } })).status()).toBe(201);
    const appChats = async (slug: string) =>
      ((await (await request.get("/api/chats")).json()) as { chats: { id: string; vibeable?: string }[] }).chats.filter((c) => c.vibeable === slug);

    // The list of apps is the admin's: a bare #/vibeables leads there.
    await page.goto("/#/vibeables");
    await expect(page).toHaveURL(/#\/settings\/apps$/);
    await expect(page.locator("[data-app]")).toHaveCount(2);

    // An app's page: named, with no list beside the app.
    await page.locator("[data-app=older]").getByRole("link", { name: "older" }).click();
    await expect(page).toHaveURL(/#\/vibeables\/older$/);
    const bar = page.locator(".thing-bar");
    await expect(bar).toContainText("older");
    await expect(bar).toContainText("App");
    await expect(page.locator(".settings-nav")).toHaveCount(0);
    const app = page.getByRole("region", { name: "App older" });
    await expect(app.locator(".vibeable-pane[data-vibe=older]")).toBeVisible();
    await expect(app.locator(".vibeable-mode")).toContainText("static");
    const frame = page.frameLocator(".col-page .vibeable-frame");
    await expect(frame.getByRole("heading", { name: "older" })).toBeVisible();
    // The app follows its files.
    writeFileSync(path.join(fixture(), "kraftwerk-data/vibeables/older/index.html"), "<!doctype html><h1>older, edited</h1>\n");
    await expect(frame.getByRole("heading", { name: "older, edited" })).toBeVisible({ timeout: 10_000 });

    // The chat beside it: a composer until there is one; started, it stays on the page, attached to the app.
    const chat = page.getByRole("region", { name: "Agent chat" });
    await expect(chat.getByRole("textbox", { name: "What to change in the app" })).toBeVisible();
    await chat.getByRole("button", { name: "Start chat" }).click();
    await expect(chat.locator(".chat-thread")).toBeVisible();
    await expect(page).toHaveURL(/#\/vibeables\/older$/);
    await expect.poll(async () => (await appChats("older")).length).toBe(1);
    // The app is up once: the chat brings no second pane of it.
    await expect(page.locator(".col-page .vibeable-pane")).toHaveCount(1);
    // Coming back, the app's chat is there again; "new chat" starts over.
    await page.reload();
    await expect(chat.locator(".chat-thread")).toBeVisible();
    await chat.getByRole("button", { name: "New chat" }).click();
    await expect(chat.getByRole("textbox", { name: "What to change in the app" })).toBeVisible();
    // Hidden, the app takes the width.
    await page.getByRole("button", { name: "Chat", exact: true }).click();
    await expect(chat).toHaveCount(0);
    for (const c of await appChats("older")) await request.delete(`/api/chats/${c.id}`);

    // Back leads to the columns; its row in the list leads to it again.
    await bar.locator(".thing-back").click();
    await expect(bar).toHaveCount(0);
    await page.goto("/#/vibeables/older");
    await expect(app.locator(".vibeable-pane[data-vibe=older]")).toBeVisible();

    // Removed, the admin's list is what is left.
    await page.getByRole("button", { name: "Remove" }).click();
    await page.getByRole("button", { name: "Confirm remove" }).click();
    await expect(page).toHaveURL(/#\/settings\/apps$/);
    await expect(page.locator("[data-app]")).toHaveCount(1);
    await request.delete("/api/vibeables/newer");

    // Nothing left: the screen is the create form.
    await page.goto("/#/vibeables");
    await expect(page.getByRole("textbox", { name: "New app name" })).toBeVisible();
  });

  test("an app attached to a chat is one of its things, opens on its page with that chat and reloads the preview on a file change", async ({ page, request }) => {
    expect((await request.post("/api/vibeables", { data: { name: "demo" } })).status()).toBe(201);
    // Attaching is what "open in chat" on the vibeables page does; the chat has no picker of its own.
    expect((await request.post(`/api/chats/${chatId}/vibeable`, { data: { slug: "demo" } })).ok()).toBe(true);
    await page.goto(`/#/agents/chats/${chatId}`);

    // The chat opens as the chat; its app is behind the button in the title row, and opens on its page, the chat beside it.
    const pane = page.locator(".col-page .vibeable-pane[data-vibe=demo]");
    await expect(page.locator("main.shell")).toHaveAttribute("data-pane", "chat");
    await (await inContext(page)).locator("[data-thing='vibeables:demo']").getByRole("menuitem").click();
    await expect(page).toHaveURL(new RegExp(`#/vibeables/demo\\?chat=${chatId}$`));
    await expect(page.getByRole("region", { name: "Agent chat" })).toHaveAttribute("data-chat", chatId);
    await expect(pane).toBeVisible();
    await expect(pane.locator(".vibeable-mode")).toContainText("static");
    const frame = page.frameLocator(".vibeable-frame");
    await expect(frame.getByRole("heading", { name: "demo" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Agent chat" }).locator(".chat-thread .rid")).toContainText(path.join("kraftwerk-data/vibeables/demo"));

    writeFileSync(path.join(fixture(), "kraftwerk-data/vibeables/demo/index.html"), "<!doctype html><h1>changed by the agent</h1>\n");
    await expect(frame.getByRole("heading", { name: "changed by the agent" })).toBeVisible({ timeout: 10_000 });

    await page.reload();
    await expect(page.locator(".col-page .vibeable-pane[data-vibe=demo]")).toBeVisible();

    // Closed, the chat it was opened from is alone; taken off the chat there, the agent is back in its own folder.
    await page.locator(".thing-close").click();
    await expect(page).toHaveURL(new RegExp(`#/agents/chats/${chatId}$`));
    await (await inContext(page)).getByRole("button", { name: "Take demo off this chat" }).click();
    await expect(page.locator(".chat-head .in-context")).toHaveCount(0);
    await expect(page.locator(".chat-thread .rid")).not.toContainText("vibeables/demo");
  });

  test("a new app opens on its page, ready to be built in the chat beside it", async ({ page, request }) => {
    await page.goto("/#/vibeables/new");
    await page.getByRole("textbox", { name: "New app name" }).fill("fresh-one");
    await page.getByRole("button", { name: "New app" }).click();
    await expect(page).toHaveURL(/#\/vibeables\/fresh-one$/);
    await expect(page.locator(".thing-bar")).toBeVisible();
    await expect(page.frameLocator(".col-page .vibeable-frame").getByRole("heading", { name: "fresh-one" })).toBeVisible();
    const view = (await (await page.request.get("/api/vibeables")).json()) as { vibeables: { slug: string }[] };
    expect(view.vibeables.map((v) => v.slug)).toContain("fresh-one");

    const chat = page.getByRole("region", { name: "Agent chat" });
    await chat.getByRole("button", { name: "Start chat" }).click();
    await expect(chat.locator(".chat-thread")).toBeVisible();
    const chats = ((await (await request.get("/api/chats")).json()) as { chats: { id: string; vibeable?: string }[] }).chats.filter((c) => c.vibeable === "fresh-one");
    expect(chats).toHaveLength(1);
    // The chat opened in its own place has the app among its things.
    await page.goto(`/#/agents/chats/${chats[0].id}`);
    await (await inContext(page)).locator("[data-thing='vibeables:fresh-one']").getByRole("menuitem").click();
    await expect(page.locator(".col-page .vibeable-pane[data-vibe=fresh-one]")).toBeVisible();
    await request.delete(`/api/chats/${chats[0].id}`);
  });
});
