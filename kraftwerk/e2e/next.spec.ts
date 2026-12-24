import { expect, test } from "@playwright/test";
import { agents, projects } from "./nav.js";

/**
 * Working through what needs you: real waiting requests from the scripted
 * fake agent (e2e/serve.ts sets KRAFTWERK_ACP_ADAPTER): an approval in an
 * agent's chat and a question in a project's chat. The rail counts them
 * where they lead, the queue lists them by owner, and "next" opens each one
 * with its card in view; answering takes it off the list.
 */
test.describe("next: what needs you", () => {
  let agentChat = "";
  let projectChat = "";

  test.beforeAll(async ({ request }) => {
    expect((await request.put("/api/settings", { data: { projects: { enabled: true } } })).ok()).toBeTruthy();
    expect((await request.put("/api/agents/nx-lisa", { data: { name: "Nx Lisa", emoji: "🦊", harness: "claude" } })).ok()).toBeTruthy();
    expect((await request.post("/api/projects", { data: { title: "Nx Relaunch", slug: "nx-relaunch" } })).status()).toBe(201);
    expect((await request.post("/api/projects/nx-relaunch/links", { data: { kind: "agents", target: "nx-lisa" } })).ok()).toBeTruthy();
    agentChat = ((await (await request.post("/api/chats", { data: { agent: "claude", scope: { kind: "agent", slug: "nx-lisa" } } })).json()) as { id: string }).id;
    expect((await request.post(`/api/chats/${agentChat}/message`, { data: { text: "install the deps" } })).ok()).toBeTruthy();
    await expect.poll(async () => ((await (await request.get("/api/attention")).json()) as { items: unknown[] }).items.length).toBe(1);
    projectChat = ((await (await request.post("/api/chats", { data: { agent: "claude", scope: { kind: "project", slug: "nx-relaunch" } } })).json()) as { id: string }).id;
    expect((await request.post(`/api/chats/${projectChat}/message`, { data: { text: "please ask a question" } })).ok()).toBeTruthy();
    await expect.poll(async () => ((await (await request.get("/api/attention")).json()) as { items: unknown[] }).items.length).toBe(2);
  });
  test.afterAll(async ({ request }) => {
    for (const id of [agentChat, projectChat]) if (id) await request.delete(`/api/chats/${id}`);
    await request.delete("/api/projects/nx-relaunch");
    await request.delete("/api/agents/nx-lisa");
    await request.put("/api/settings", { data: { projects: { enabled: false } } });
  });

  test("Home lists what needs you, owner first, and starts the way through", async ({ page }) => {
    await page.goto("/#/");
    // Home is the workspace's overview, under Ralv's composer.
    const today = page.getByRole("complementary", { name: "Context" });
    const rows = today.locator(".today-section").first().locator(".today-row.waiting");
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText("🦊 Nx Lisa");
    await expect(rows.nth(1)).toContainText("Nx Relaunch");
    await expect(rows.nth(0)).toContainText("needs approval");
    // Only what is open has a card: what got done is in the activity below.
    await expect(today).not.toContainText(/(?<!get )done today/i);
    await today.locator(".today-section").first().getByRole("button", { name: /^Start/ }).click();
    await expect(page).toHaveURL(new RegExp(`#/agents/nx-lisa/chat/${agentChat}\\?focus=`));
  });

  test("counts beside the places, the queue by owner, next lands on each card", async ({ page }) => {
    await page.goto("/#/agents/chats");
    const next = page.locator(".next-btn");
    await expect(next.locator(".next-n")).toHaveText("2");
    await expect(page).toHaveTitle(/^\(2\) /);

    // The places: the agent has one, its project two (its own question and its agent's approval).
    const agentRow = (await agents(page)).locator("[aria-label='Agents'] a", { hasText: "Nx Lisa" });
    await expect(agentRow.locator("[data-ui=badge]")).toHaveText("1");
    await expect((await projects(page)).locator("a[data-project='nx-relaunch'] [data-ui=badge]")).toHaveText("2");

    // The queue: the count opens everything that waits, in every place, grouped by whose it is, owner first.
    const queue = next.getByRole("button", { name: "2 waiting for you: show them" });
    await queue.click();
    await expect(page.locator(".notif-owner")).toHaveText(["🦊 Nx Lisa", /Nx Relaunch$/]);
    const needRows = page.locator(".notif-row.need");
    await expect(needRows).toHaveCount(2);
    await expect(needRows.nth(0)).toContainText("Run npm install");
    await expect(needRows.nth(0)).toContainText("needs approval · in install the deps");
    await expect(needRows.nth(1)).toContainText("Which environment should I deploy to?");
    // A pick opens it where it lives, from any place; the queue closes.
    await needRows.nth(1).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/nx-relaunch/chat/${projectChat}\\?focus=`));
    await expect(needRows).toHaveCount(0);
    // It is the one list of what waits: the bell beside it keeps the updates.
    await page.getByRole("button", { name: "Notifications" }).click();
    await expect(page.locator(".notif-pop")).toContainText("Updates");
    await expect(page.locator(".notif-pop .notif-row.need")).toHaveCount(0);
    await expect(page.locator(".notif-pop")).not.toContainText("needs you");
    await page.mouse.click(5, 300);
    await page.goto("/#/agents/chats");

    // next: the oldest first — the approval, in the agent's chat, its card in view and lit.
    const go = next.getByRole("button", { name: "Next", exact: true });
    await go.click();
    await expect(page).toHaveURL(new RegExp(`#/agents/nx-lisa/chat/${agentChat}\\?focus=`));
    const perm = page.locator(".perm-card.pending", { hasText: "Run npm install" });
    await expect(perm).toBeInViewport();
    await expect(perm).toHaveClass(/focus-flash/);
    // In plain words: who asks, what, and the answers; the turn waits for you instead of "working".
    await expect(perm.locator(".perm-who")).toHaveText("🦊 Nx Lisa asks for your OK");
    await expect(perm.getByRole("button", { name: "Don't allow" })).toBeVisible();
    await expect(page.locator(".chat-working.waiting")).toHaveText("🦊 Nx Lisa is waiting for you");
    await expect(page.locator(".composer textarea")).toHaveAttribute("placeholder", "Add to what Nx Lisa is doing…");

    // ⌥N: on to the question, in the project's chat.
    await page.keyboard.press("Alt+KeyN");
    await expect(page).toHaveURL(new RegExp(`#/projects/nx-relaunch/chat/${projectChat}\\?focus=`));
    await expect(page.locator(".question-card.pending")).toBeInViewport();
    await expect(page.locator(".question-card .perm-who")).toHaveText("🧭 Assistant asks");

    // Back to the approval, answer it: one left.
    await go.click();
    await perm.getByRole("button", { name: "Allow", exact: true }).click();
    await expect(next.locator(".next-n")).toHaveText("1");
    await agents(page);
    await expect(agentRow).toBeVisible();
    await expect(agentRow.locator("[data-ui=badge]")).toHaveCount(0);
  });
});
