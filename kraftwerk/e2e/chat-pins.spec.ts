import { expect, test } from "@playwright/test";

/**
 * Pinning a chat, from its row and from its menu: it moves above the stream and back. And a chat in which
 * something happened while nobody looked says so on its row until it is opened. No message is sent.
 */
test.describe("chat pins and news", () => {
  let chatId = "";
  test.beforeAll(async ({ request }) => {
    chatId = ((await (await request.post("/api/chats", { data: { agent: "claude", scope: { kind: "general" } } })).json()) as { id: string }).id;
    await request.patch(`/api/chats/${chatId}`, { data: { title: "Pin me" } });
  });
  test.afterAll(async ({ request }) => {
    if (chatId) await request.delete(`/api/chats/${chatId}`);
  });

  test("a pinned chat stands above the stream, wherever it was pinned", async ({ page }) => {
    await page.goto("/#/");
    const pinned = page.locator(".list-pinned");
    const row = page.locator(`.artifact-row[data-key="chats:${chatId}"]`);
    await expect(row).toHaveCount(1);
    await expect(pinned).toHaveCount(0);

    await row.hover();
    await page.getByRole("button", { name: "Pin Pin me", exact: true }).click();
    await expect(pinned.locator(`[data-key="chats:${chatId}"]`)).toBeVisible();
    await expect(row).toHaveCount(1);

    // From the open chat's menu the pin comes off again.
    await row.click();
    await page.locator(".chat-head .session-crumb").click();
    await page.getByRole("menuitem", { name: "Unpin" }).click();
    await expect(pinned).toHaveCount(0);
    await expect(row).toHaveCount(1);
  });

  test("something new in a chat shows on its row until the chat is opened", async ({ page, request }) => {
    // Opened once, it is followed. Going on with another harness is a change in it that starts no agent.
    expect((await request.post(`/api/chats/${chatId}/seen`, { data: {} })).status()).toBe(200);
    expect((await request.post(`/api/chats/${chatId}/agent`, { data: { agent: "codex" } })).status()).toBe(200);
    await page.goto("/#/");
    const row = page.locator(`.artifact-row[data-key="chats:${chatId}"]`);
    await expect(row.locator(".row-new")).toBeVisible();
    await row.click();
    await expect(row.locator(".row-new")).toHaveCount(0);
    await expect.poll(async () => ((await (await request.get("/api/chats")).json()) as { chats: { id: string; unread: boolean }[] }).chats.find((c) => c.id === chatId)?.unread).toBe(false);
  });
});
