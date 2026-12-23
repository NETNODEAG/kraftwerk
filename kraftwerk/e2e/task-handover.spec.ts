import { expect, test } from "@playwright/test";

/**
 * Handing a task over from its panel beside the board (`TaskPage` in web/src/board-task.tsx): what was said last, and
 * under it the one window that answers it; in review "Approve" is the other answer.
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

  test("nobody has it: the agent picked in the window gets the task and starts on it", async ({ page, request }) => {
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
    // Its chats are a tab of the task, and one of them opens in the panel.
    await page.goto(at("1-wire-the-lamps"));
    await page.getByRole("tablist", { name: "Task or its chat" }).getByRole("tab", { name: "Task" }).click();
    await page.getByRole("tab", { name: "Chats 1" }).click();
    await page.getByRole("region", { name: "Chats" }).getByRole("link", { name: /Nils/ }).click();
    await expect(page.locator(".task-page")).toHaveCount(0);
    await expect(page.locator(".board-task")).toContainText("Start with the hall");
  });

  test("in review: approve, or write what should change — whichever one does is the button that stands out", async ({ page, request }) => {
    expect((await request.post(`/api/boards/tasks/tasks/3-check-the-sign/log${q}`, { data: { entry: "Two questions, I would say yes to both" } })).ok()).toBe(true);
    await page.goto(at("3-check-the-sign"));
    const standing = page.getByRole("region", { name: "Where it stands" });
    await expect(standing.getByRole("group", { name: "Said last" })).toContainText("Two questions");
    const approve = standing.getByRole("button", { name: "Approve" });
    const send = standing.getByRole("button", { name: "Send", exact: true });
    const paint = (l: typeof send) => l.evaluate((el) => getComputedStyle(el).backgroundColor);
    const [strong, quiet] = [await paint(approve), await paint(send)];
    expect(strong).not.toBe(quiet);
    await standing.getByLabel("What to do on the task").fill("Yes to the first only");
    await expect.poll(() => paint(send)).toBe(strong);
    await expect.poll(() => paint(approve)).not.toBe(strong);
    await standing.getByLabel("What to do on the task").fill("");
    await approve.click();
    // Finished: the window is out of the way, and one press away.
    await expect(standing.getByRole("radio", { name: "Done" })).toHaveAttribute("aria-checked", "true");
    await expect(standing.getByLabel("What to do on the task")).toHaveCount(0);
    await standing.getByRole("button", { name: "Get an agent's help" }).click();
    await expect(standing.getByLabel("What to do on the task")).toBeFocused();
  });

  test("the history is a tab beside the description, in reach while a long text scrolls, and starts at its top", async ({ page, request }) => {
    const notes = Array.from({ length: 60 }, (_, i) => `Line ${i + 1} of the text.`).join("\n\n");
    expect((await request.put(`/api/boards/tasks/tasks/2-paint-the-wall${q}`, { data: { notes } })).ok()).toBe(true);
    await page.goto(at("2-paint-the-wall"));
    await page.getByText("Line 60 of the text.").scrollIntoViewIfNeeded();
    const tab = page.getByRole("tab", { name: /History/ });
    await expect(tab).toBeInViewport();
    await tab.click();
    await expect(page.getByText("Line 60 of the text.")).toBeHidden();
    const head = (await page.getByRole("tablist", { name: "Parts of the task" }).boundingBox())!;
    const comment = (await page.getByRole("textbox", { name: "Log entry" }).boundingBox())!;
    expect(comment.y).toBeGreaterThanOrEqual(head.y + head.height);
  });

  test("the files are the third tab, with how many there are, and stay inside their frame", async ({ page, request }) => {
    const up = await request.post(`/api/files/upload?scope=${encodeURIComponent(`task:${project}/tasks/2-paint-the-wall`)}&path=colours.txt`, { data: "white" });
    expect(up.ok(), await up.text()).toBe(true);
    await page.goto(at("2-paint-the-wall"));
    const tab = page.getByRole("tab", { name: /Files/ });
    await expect(tab).toHaveText(/1$/);
    await expect(page.getByRole("option", { name: "colours.txt" })).toHaveCount(0);
    await tab.click();
    await expect(page.getByRole("option", { name: "colours.txt" })).toBeVisible();
    const files = page.locator(".task-page").getByRole("region", { name: "Files" });
    expect(await files.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  });
});
