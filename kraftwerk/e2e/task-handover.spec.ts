import { expect, test } from "@playwright/test";

/**
 * Handing a task over from its panel beside the board (`TaskPage` in web/src/board-task.tsx): with nobody on it the
 * start window is what "next" shows; on a task somebody has, a button in "next" opens it in place.
 */
test.describe("handing a task over", () => {
  const project = "lamp-shop";
  const q = `?project=${project}`;
  const at = (task: string) => `/#/projects/${project}/boards/tasks/${task}`;
  type Chat = { id: string; task?: string; agent?: string };

  test.beforeAll(async ({ request }) => {
    expect((await request.put("/api/settings", { data: { projects: { enabled: true }, boards: { enabled: true } } })).ok()).toBe(true);
    expect((await request.post("/api/projects", { data: { title: "Lamp shop", slug: project } })).status()).toBe(201);
    expect((await request.post("/api/boards/default", { data: { project } })).ok()).toBe(true);
    expect((await request.post("/api/agents", { data: { name: "Nils", emoji: "🤖", harness: "claude", system: "x" } })).ok()).toBe(true);
    for (const t of [
      { title: "Wire the lamps", status: "todo", notes: "- [ ] Lay the cable\n- [ ] Test the switch\n" },
      { title: "Paint the wall", status: "todo" },
      { title: "Check the sign", status: "review" },
    ]) expect((await request.post(`/api/boards/tasks/tasks${q}`, { data: t })).status()).toBe(201);
  });
  test.afterAll(async ({ request }) => {
    const { chats } = (await (await request.get("/api/chats")).json()) as { chats: Chat[] };
    for (const c of chats.filter((c) => c.task?.startsWith(`${project}/`))) await request.delete(`/api/chats/${c.id}`);
    await request.delete(`/api/projects/${project}`);
    await request.delete("/api/agents/nils");
    await request.put("/api/settings", { data: { projects: { enabled: false }, boards: { enabled: false } } });
  });

  test("nobody has it: the window is in \"next\", and the agent picked there gets the task and starts on it", async ({ page, request }) => {
    await page.goto(at("1-wire-the-lamps"));
    const standing = page.getByRole("region", { name: "Where it stands" });
    const window = standing.getByRole("region", { name: "Work on this task" });
    await expect(window).toBeVisible();
    // One window on the page, and no button that only leads to it.
    await expect(page.getByLabel("What to do on the task")).toHaveCount(1);
    await window.getByRole("button", { name: "Work with" }).click();
    await page.getByRole("menuitemradio", { name: /Nils/ }).click();
    await window.getByLabel("What to do on the task").fill("Start with the hall");
    await window.getByRole("button", { name: "Hand over" }).click();
    // The chat it started is up in the panel, the task's window gone with the task's view.
    await expect(window).toHaveCount(0);
    await expect(page.locator(".board-task")).toContainText("Start with the hall");
    const task = await (await request.get(`/api/boards/tasks/tasks/1-wire-the-lamps${q}`)).json();
    expect(task.assignee).toBe("nils");
  });

  test("taken by oneself, the window folds into a button that opens and closes it", async ({ page }) => {
    await page.goto(at("2-paint-the-wall"));
    const standing = page.getByRole("region", { name: "Where it stands" });
    await standing.getByRole("button", { name: "Take it myself" }).click();
    const help = standing.getByRole("button", { name: "Get an agent's help" });
    const field = standing.getByLabel("What to do on the task");
    await expect(help).toBeVisible();
    await expect(field).toHaveCount(0);
    await help.click();
    await expect(field).toBeFocused();
    await help.click();
    await expect(field).toHaveCount(0);
  });

  test("in review, asking for changes opens the window in place", async ({ page }) => {
    await page.goto(at("3-check-the-sign"));
    const standing = page.getByRole("region", { name: "Where it stands" });
    await expect(standing.getByLabel("What to do on the task")).toHaveCount(0);
    await standing.getByRole("button", { name: "Ask for changes" }).click();
    await expect(standing.getByLabel("What to do on the task")).toBeFocused();
    await expect(standing.getByRole("button", { name: "Send", exact: true })).toBeVisible();
  });
});
