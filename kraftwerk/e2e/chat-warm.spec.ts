import { expect, test } from "@playwright/test";

/**
 * Writing a message starts the chat's agent (chats.warm), so the message
 * does not wait for it: the session is there before anything is sent. The
 * agent is the scripted fake (e2e/serve.ts).
 */
test.describe("chat warm-up", () => {
  let chatId = "";
  type Chat = { meta: { sessions?: { main?: string } }; events: { type: string }[] };
  test.beforeAll(async ({ request }) => {
    chatId = ((await (await request.post("/api/chats", { data: { agent: "claude", scope: { kind: "general" } } })).json()) as { id: string }).id;
  });
  test.afterAll(async ({ request }) => {
    if (chatId) await request.delete(`/api/chats/${chatId}`);
  });

  test("typing starts the agent; opening the chat alone does not", async ({ page, request }) => {
    const chat = async () => (await (await request.get(`/api/chats/${chatId}`)).json()) as Chat;
    await page.goto(`/#/agents/chats/${chatId}`);
    const field = page.getByPlaceholder(/^Message /);
    await expect(field).toBeVisible();
    expect((await chat()).meta.sessions?.main).toBeUndefined();

    await field.pressSequentially("Hel");
    await expect.poll(async () => (await chat()).meta.sessions?.main).toBeTruthy();
    expect((await chat()).events.some((e) => e.type === "user_message")).toBe(false);
  });
});
