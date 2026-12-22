import { expect, test } from "@playwright/test";
import { projects } from "./nav.js";

/**
 * One list per kind: the projects, agents, workflows, routines and skills have theirs in the workpane, with what the
 * settings' second lists could do; the settings keep the overviews of what has none there (knowledge, boards, apps).
 */
test.describe("settings overviews", () => {
  test.describe.configure({ mode: "serial" });

  test.beforeAll(async ({ request }) => {
    expect((await request.post("/api/agents", { data: { name: "Overview Otter", emoji: "🦦", harness: "claude", system: "x", description: "keeps the lists" } })).status()).toBe(200);
    // Scheduled far away (1 January, 03:00): the scheduler never fires it during the run.
    expect((await request.post("/api/routines", { data: { name: "Overview check", schedule: "0 3 1 1 *", prompt: "who am i", agent: "overview-otter" } })).status()).toBe(200);
  });
  test.afterAll(async ({ request }) => {
    await request.delete("/api/routines/overview-check");
    await request.delete("/api/agents/overview-otter");
  });

  test("what has its list in the sidebar has no second one here: an old address leads to the list", async ({ page }) => {
    await page.goto("/#/settings");
    const nav = page.locator(".settings-nav");
    await expect(nav.locator("a", { hasText: "Knowledge" })).toBeVisible();
    for (const name of ["Agents", "Projects", "Routines", "Workflows", "Skills"]) await expect(nav.locator("a", { hasText: name })).toHaveCount(0);
    for (const kind of ["agents", "routines", "workflows", "skills", "projects"]) {
      await page.goto(`/#/settings/${kind}`);
      await expect(page).toHaveURL(new RegExp(`#/\\?view=${kind}$`));
      await expect(page.locator(`.places-view[data-view='${kind}']`)).toBeVisible();
    }
  });

  test("the agents' list says what each runs on, searches, and leads to the agent and its settings", async ({ page }) => {
    await page.goto("/#/?view=agents");
    const list = page.locator(".places-view[data-view='agents']");
    const row = list.locator("a[href='#/agents/overview-otter']");
    await expect(row).toContainText("Overview Otter");
    await expect(row).toContainText("claude");
    const search = page.getByRole("searchbox", { name: "Search the agents" });
    await search.fill("no such agent");
    await expect(list).toContainText("Nothing matches “no such agent”.");
    await search.fill("keeps the lists");
    await expect(list.locator("a[href^='#/agents/']").filter({ hasText: "Overview Otter" })).toHaveCount(1);
    await expect(list.getByRole("link", { name: "Edit Overview Otter" })).toHaveAttribute("href", "#/agents/overview-otter/edit");
    await row.click();
    await expect(page).toHaveURL(/#\/agents\/overview-otter$/);
  });

  test("the routines' list says who gets the prompt and its schedule, and searches", async ({ page }) => {
    await page.goto("/#/?view=routines");
    const row = page.locator("[data-routine='routines:_:overview-check']");
    await expect(row).toContainText("Overview Otter");
    await expect(row).toContainText("0 3 1 1 *");
    await page.getByRole("searchbox", { name: "Search the routines" }).fill("who am i");
    await expect(row).toBeVisible();
    await page.getByRole("searchbox", { name: "Search the routines" }).fill("no such routine");
    await expect(row).toHaveCount(0);
  });

  test("knowledge and boards have an overview table: a row per thing, leading to its page", async ({ page, request }) => {
    expect((await request.post("/api/knowledge", { data: { name: "overview-notes" } })).ok()).toBeTruthy();
    try {
      await page.goto("/#/settings");
      const nav = page.locator(".settings-nav");
      await nav.locator("a", { hasText: "Knowledge" }).click();
      await expect(page).toHaveURL(/#\/settings\/knowledge$/);
      await expect(nav.locator("a", { hasText: "Knowledge" })).toHaveAttribute("aria-current", "page");
      const bundle = page.locator(".knowledge-admin tr[data-bundle='overview-notes']");
      await expect(bundle).toBeVisible();
      await page.getByRole("searchbox", { name: "Filter knowledge" }).fill("no such bundle");
      await expect(bundle).toHaveCount(0);
      await page.getByRole("searchbox", { name: "Filter knowledge" }).fill("overview");
      await bundle.getByRole("link", { name: /overview-notes/ }).click();
      await expect(page).toHaveURL(/#\/knowledge\/overview-notes$/);
      // The bundle's own page is it at full width: its bar above it, not the settings navigation.
      await expect(page.getByRole("navigation", { name: "Full width" })).toContainText("overview-notes");
      await expect(nav).toHaveCount(0);

      await page.goto("/#/settings/knowledge");
      await expect(page.getByRole("heading", { level: 1, name: "Knowledge" })).toBeVisible();
    } finally {
      await request.delete("/api/knowledge/overview-notes");
    }
  });

  test("a project is paused and archived from its row; the archive is a filter, and it comes back from there", async ({ page, request }) => {
    const before = (await (await request.get("/api/settings")).json()) as { config: { projects?: { enabled?: boolean } } };
    expect((await request.put("/api/settings", { data: { projects: { enabled: true } } })).ok()).toBeTruthy();
    expect((await request.post("/api/projects", { data: { title: "Overview Owl", goal: "be listed" } })).ok()).toBeTruthy();
    const status = async () => ((await (await request.get("/api/projects/overview-owl")).json()) as { status: string }).status;
    try {
      await page.goto("/#/");
      const list = await projects(page);
      const row = list.locator("[data-project='overview-owl']");
      await expect(row).toContainText("be listed");
      const set = async (what: string) => {
        await row.hover();
        await list.getByRole("button", { name: "What to do with Overview Owl" }).click();
        await page.getByRole("menu", { name: "Overview Owl" }).getByRole("menuitem", { name: what }).click();
      };
      await set("Pause");
      await expect(row).toContainText("paused");
      await set("Archive");
      await expect(row).toHaveCount(0);
      expect(await status()).toBe("archived");
      await list.getByRole("tab", { name: /^Archived/ }).click();
      await expect(row).toBeVisible();
      await set("Set active");
      // The archive is empty again, so its filter goes and the list is the current one.
      await expect(list.getByRole("tab")).toHaveCount(0);
      await expect(row).toBeVisible();
      expect(await status()).toBe("active");
    } finally {
      await request.delete("/api/projects/overview-owl");
      if (!before.config.projects?.enabled) await request.put("/api/settings", { data: { projects: { enabled: false } } });
    }
  });
});
