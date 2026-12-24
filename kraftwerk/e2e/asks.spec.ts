import { expect, test, type Page } from "@playwright/test";

/** The cards an agent stops with (web/src/chat/asks.tsx): a command to allow, a question to answer. The agent is the scripted fake. */
test.describe("an agent asks", () => {
  const chats: string[] = [];
  async function ask(page: Page, text: string) {
    const id = ((await (await page.request.post("/api/chats", { data: { agent: "claude", scope: { kind: "general" } } })).json()) as { id: string }).id;
    chats.push(id);
    expect((await page.request.post(`/api/chats/${id}/message`, { data: { text } })).ok()).toBeTruthy();
    await page.goto(`/#/agents/chats/${id}`);
    return page.locator(".perm-card");
  }
  test.afterAll(async ({ request }) => {
    for (const id of chats) await request.delete(`/api/chats/${id}`);
  });

  test("a command: what it is for, then what runs, one step per line; the lasting yes says what it covers", async ({ page }) => {
    const card = await ask(page, "ask to push");
    await expect(card.locator(".perm-who")).toContainText("wants to run a command");
    await expect(card).toContainText("Push the commit and check web1");
    await expect(card.locator(".perm-command code > span")).toHaveText(["cd /srv/playbooks; ", "git push -q origin HEAD:master 2>&1 | tail -3; ", "./check.sh web1 1"]);
    await expect(card).toContainText("Always allow: «Yes, and don't ask again for git push»");
    await card.getByRole("button", { name: "Allow", exact: true }).click();
    await expect(card).toContainText("→ Allow");
    await expect(card.locator(".perm-command")).toContainText("./check.sh web1 1");
  });

  test("a question: the question is the headline, each answer says what it means", async ({ page }) => {
    const card = await ask(page, "ask me to choose");
    await expect(card).toContainText("How should I get access to Moco?");
    await expect(card).not.toContainText("Please answer the following questions.");
    const key = card.getByRole("radio", { name: /Set the key/ });
    await expect(key).toContainText("You set it in your shell, I use the API.");
    await expect(key).toContainText("Recommended");
    await card.getByRole("radio", { name: /Use your Chrome/ }).click();
    await expect(card.getByRole("radio", { name: /Use your Chrome/ })).toBeChecked();
    await card.getByRole("button", { name: "Answer" }).click();
    await expect(card.locator("dd")).toHaveText("Use your Chrome");
    await expect(page.locator(".chat-thread, main").first()).toContainText('answer: {"question_0":"Use your Chrome"}');
  });
});
