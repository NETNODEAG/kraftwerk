import { expect, test, type Page } from "@playwright/test";

/**
 * A phone, 390px wide: no page scrolls sideways. Everything the top bar can hold at once is up while it is measured —
 * something waits for you (the "next" button, a real approval from the scripted fake agent) and the page is older than
 * its server (the reload note) — for the bar is on every page, and what does not fit in it widens them all. What a
 * phone's bar leaves out is under the K, and a board is one pick away in the list.
 */
test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 800 } });
  const PROJECT = "phone-probe";
  let chat = "";
  test.beforeAll(async ({ request }) => {
    expect((await request.put("/api/settings", { data: { projects: { enabled: true }, boards: { enabled: true }, presentations: { enabled: true } } })).ok()).toBeTruthy();
    expect((await request.post("/api/projects", { data: { title: "Phone probe", slug: PROJECT } })).status()).toBe(201);
    expect((await request.post("/api/boards/default", { data: { project: PROJECT } })).ok()).toBeTruthy();
    expect((await request.post(`/api/boards/tasks/tasks?project=${PROJECT}`, { data: { title: "Print the badges", status: "todo" } })).status()).toBe(201);
    expect((await request.post("/api/presentations", { data: { title: "Phone deck", slug: "phone-deck", project: PROJECT } })).ok()).toBeTruthy();
    chat = ((await (await request.post("/api/chats", { data: { agent: "claude", scope: { kind: "project", slug: PROJECT } } })).json()) as { id: string }).id;
    expect((await request.post(`/api/chats/${chat}/message`, { data: { text: "install the deps" } })).ok()).toBeTruthy();
    await expect.poll(async () => ((await (await request.get("/api/attention")).json()) as { items: unknown[] }).items.length).toBeGreaterThan(0);
  });
  test.afterAll(async ({ request }) => {
    if (chat) await request.delete(`/api/chats/${chat}`);
    await request.delete(`/api/presentations/phone-deck?project=${PROJECT}`);
    await request.delete(`/api/projects/${PROJECT}`);
    await request.put("/api/settings", { data: { projects: { enabled: false }, boards: { enabled: false }, presentations: { enabled: false } } });
  });

  /** The page as it is once the server was replaced under it: every connection after the first hears a newer version. */
  async function outdated(page: Page): Promise<void> {
    let n = 0;
    let drop = async () => {};
    // The first hello says which version the page was loaded with: dropped before it, the newer one would count as that.
    let greeted = () => {};
    const hello = new Promise<void>((done) => (greeted = done));
    await page.routeWebSocket("**/api/ws", (ws) => {
      const later = ++n > 1;
      drop = () => ws.close();
      ws.connectToServer().onMessage((message) => {
        const text = String(message);
        if (!later || !text.startsWith('{"hello"')) {
          ws.send(text);
          if (text.startsWith('{"hello"')) greeted();
          return;
        }
        ws.send(JSON.stringify({ hello: { ...(JSON.parse(text) as { hello: object }).hello, version: "999.0.0" } }));
      });
    });
    await page.goto("/#/");
    await expect(page.locator(".topbar .next-btn")).toBeVisible();
    await hello;
    await drop();
    await expect(page.locator(".topbar [data-page-outdated]")).toBeVisible();
  }

  test("no page is wider than the screen", async ({ page }) => {
    await outdated(page);
    const pages = [
      ["/", ".place-name"],
      ["/?view=projects", "[data-view=projects]"],
      ["/?view=agents", "[data-view=agents]"],
      ["/?view=workflows", "[data-view=workflows]"],
      ["/?view=routines", "[data-view=routines]"],
      ["/?view=artifacts", "[data-view=artifacts]"],
      [`/projects/${PROJECT}`, ".place-name"],
      [`/projects/${PROJECT}?view=files`, ".ctx-files"],
      [`/projects/${PROJECT}/chat/${chat}`, ".chat-thread"],
      [`/projects/${PROJECT}/boards/tasks`, ".board-main"],
      [`/projects/${PROJECT}/boards/tasks/1-print-the-badges`, ".board-task"],
      [`/projects/${PROJECT}/presentations/phone-deck`, ".thing-bar"],
      ["/settings", ".settings-nav"],
      ["/settings/boards", ".settings-nav"],
      ["/knowledge", ".settings-nav"],
      ["/files", ".files-screen"],
      ["/git", ".space-bar"],
      ["/trash", ".space-bar"],
    ];
    for (const [hash, shown] of pages) {
      // The hash alone: the page stays the outdated one, with its note in the bar.
      await page.evaluate((h) => (window.location.hash = h), hash);
      await expect(page.locator(shown).filter({ visible: true }).first(), hash).toBeVisible();
      await page.waitForLoadState("networkidle");
      await expect(page.locator(".topbar [data-page-outdated]")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth), hash).toBe(390);
    }
  });

  test("a project's start names it over the composer, with what edits it", async ({ page }) => {
    await page.goto(`/#/projects/${PROJECT}`);
    await page.locator("nav.places").getByRole("button", { name: "Chat" }).click();
    await expect(page.locator(".chat-head").getByRole("heading", { level: 2 })).toBeVisible();
    await expect(page.locator(".chat-head .ctx-edit")).toBeVisible();
    await expect(page.locator(".place-name")).toHaveText("fixture");
  });

  test("what the bar leaves out is under the K: expert mode, git, the trash, the settings", async ({ page }) => {
    await page.goto("/#/");
    const bar = page.locator(".topbar");
    await expect(bar.getByRole("button", { name: "Search" })).toBeVisible();
    await expect(bar.getByRole("link", { name: "Settings" })).toHaveCount(0);
    await bar.locator(".pulse-more").click();
    const tools = page.locator(".phone-tools");
    await expect(tools.getByRole("link", { name: "Git" })).toHaveAttribute("href", "#/git");
    await expect(tools.getByRole("link", { name: "Trash" })).toHaveAttribute("href", "#/trash");
    const expert = tools.getByRole("button", { name: "Expert mode" });
    const was = await expert.getAttribute("aria-pressed");
    await expert.click();
    await expect(expert).toHaveAttribute("aria-pressed", was === "true" ? "false" : "true");
    await expert.click();
    await tools.getByRole("link", { name: "Settings" }).click();
    await expect(page).toHaveURL(/#\/settings$/);
    await expect(tools).toHaveCount(0);
  });

  test("what opens from the bar is on the screen, side to side", async ({ page }) => {
    await outdated(page);
    const bar = page.locator(".topbar");
    for (const opener of [".pulse-more", ".mode-chip", ".next-queue", "[data-bell] button"]) {
      await bar.locator(opener).first().click();
      const box = (await bar.getByRole("menu").first().boundingBox())!;
      expect(box.x, opener).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, opener).toBeLessThanOrEqual(390);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), opener).toBe(390);
      await page.mouse.click(3, 700);
      await expect(bar.locator("[role=menu]")).toHaveCount(0);
    }
  });

  test("a board is reached from the list, and the bar at the bottom goes between its columns and a task", async ({ page }) => {
    await page.goto(`/#/projects/${PROJECT}`);
    const sections = page.getByRole("navigation", { name: "Sections" });
    await sections.getByRole("button", { name: "List" }).click();
    await page.locator(`.artifact-row[data-key="boards:${PROJECT}:tasks"]`).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/boards/tasks$`));
    const card = page.getByRole("region", { name: "Todo" }).getByRole("link", { name: "Print the badges" });
    await card.scrollIntoViewIfNeeded();
    await card.click();
    const task = page.getByRole("complementary", { name: "Task" });
    await expect(task).toBeVisible();
    await expect(card).toBeHidden();
    await sections.getByRole("button", { name: "Board" }).click();
    await expect(card).toBeVisible();
    await expect(task).toBeHidden();
  });
});
