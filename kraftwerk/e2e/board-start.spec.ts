import { expect, test } from "@playwright/test";

/**
 * "start" on a card of the board on a project's home (`HomeBoard` in web/src/board-glance.tsx): a chat that works
 * on the task begins in the project and opens, its agent at work on the task; back on the home the card leads to
 * that chat instead of offering to start another. The agent is the scripted fake (e2e/serve.ts sets
 * KRAFTWERK_ACP_ADAPTER): it asks for one approval, so its turn stays open until the test answers.
 */
test.describe("start on a project's board", () => {
  const project = "harbour-fest";
  const ref = `${project}/tasks/1-book-the-stage`;
  type Chat = { id: string; task?: string; scope: { kind: string; slug?: string } };

  test.beforeAll(async ({ request }) => {
    expect((await request.put("/api/settings", { data: { projects: { enabled: true }, boards: { enabled: true } } })).ok()).toBe(true);
    expect((await request.post("/api/projects", { data: { title: "Harbour fest", slug: project } })).status()).toBe(201);
    expect((await request.post("/api/boards/default", { data: { project } })).ok()).toBe(true);
    for (const title of ["Book the stage", "Print the posters"]) {
      expect((await request.post(`/api/boards/tasks/tasks?project=${project}`, { data: { title, status: "todo" } })).status()).toBe(201);
    }
  });
  test.afterAll(async ({ request }) => {
    // Whatever was started, also by a test that failed halfway: no later spec finds a waiting agent.
    const { chats } = (await (await request.get("/api/chats")).json()) as { chats: Chat[] };
    for (const c of chats.filter((c) => c.task?.startsWith(`${project}/`))) await request.delete(`/api/chats/${c.id}`);
    await request.delete(`/api/projects/${project}`);
    await request.put("/api/settings", { data: { projects: { enabled: false }, boards: { enabled: false } } });
  });

  test("a chat with the project's assistant begins on the task and opens; the card then leads to it, at work and after", async ({ page, request }) => {
    const working = async () => ((await (await request.get("/api/chats")).json()) as { chats: Chat[] }).chats.filter((c) => c.task === ref);
    await page.goto(`/#/projects/${project}`);
    const board = page.locator(".project-board[data-board='tasks']");
    const card = board.locator("[data-column='todo'] [data-task='1-book-the-stage']");
    const other = board.locator("[data-task='2-print-the-posters']");
    await expect(card.getByRole("button", { name: "start" })).toBeVisible();
    expect(await working()).toHaveLength(0);

    await card.getByRole("button", { name: "start" }).click();

    // The chat is up, told which task it is, and the agent got the message: it asks for its approval.
    await expect(page).toHaveURL(new RegExp(`#/projects/${project}/chat/chat-[\\w-]+`));
    const id = /\/chat\/(chat-[\w-]+)/.exec(page.url())![1];
    await expect(page.getByRole("region", { name: "Conversation" })).toContainText("Work on task 1 Book the stage");
    const perm = page.locator(".perm-card.pending", { hasText: "Run npm install" });
    await expect(perm).toBeVisible();
    // One chat, on this task, the project's own.
    const started = await working();
    expect(started.map((c) => c.id)).toEqual([id]);
    expect(started[0].scope).toMatchObject({ kind: "project", slug: project });

    // On the board the card says an agent is at it and no longer offers to start; the other card still does.
    await page.goto(`/#/projects/${project}`);
    await expect(card.getByRole("button", { name: "watch" })).toBeVisible();
    await expect(card.getByRole("button", { name: "start" })).toHaveCount(0);
    await expect(other.getByRole("button", { name: "start" })).toBeVisible();
    await card.getByRole("button", { name: "watch" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${project}/chat/${id}`));

    // Answered, the agent finishes its turn: the card leads to the same chat, nobody at work in it.
    await perm.getByRole("button", { name: "Allow", exact: true }).click();
    await expect(page.getByRole("region", { name: "Conversation" })).toContainText("you chose allow");
    await page.goto(`/#/projects/${project}`);
    await expect(card.getByRole("button", { name: "open chat" })).toBeVisible();
    await expect(card.getByRole("button", { name: "start" })).toHaveCount(0);
    expect(await working()).toHaveLength(1);
  });
});
