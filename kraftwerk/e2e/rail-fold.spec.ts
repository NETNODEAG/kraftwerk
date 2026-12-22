import { expect, test } from "@playwright/test";
import { navButton, projects } from "./nav.js";

/**
 * Projects in the rail: one row each, no sublinks (the assistant, agents,
 * boards, decks and apps live in the project's overview, session picker and
 * context column), and the whole group collapses to the project you are in.
 */
test.describe("rail folding", () => {
  const PROJECTS = ["fold-alpha", "fold-beta", "fold-gamma"];
  test.beforeAll(async ({ request }) => {
    expect((await request.put("/api/settings", { data: { projects: { enabled: true } } })).ok()).toBeTruthy();
    expect((await request.put("/api/agents/fold-helper", { data: { name: "Fold Helper", harness: "claude" } })).ok()).toBeTruthy();
    for (const slug of PROJECTS) {
      expect((await request.post("/api/projects", { data: { title: slug, slug } })).status()).toBe(201);
      expect((await request.post(`/api/projects/${slug}/links`, { data: { kind: "agents", target: "fold-helper" } })).ok()).toBeTruthy();
    }
  });
  test.afterAll(async ({ request }) => {
    for (const slug of PROJECTS) await request.delete(`/api/projects/${slug}`);
    await request.delete("/api/agents/fold-helper");
    await request.put("/api/settings", { data: { projects: { enabled: false } } });
  });

  test("Home is one click from a project: the space's tile at the head of the sidebar leads there", async ({ page }) => {
    await page.goto("/#/projects/fold-alpha");
    const home = page.locator(".space-title").getByRole("link", { name: "Home", exact: true });
    await expect(home).not.toHaveAttribute("aria-current", "page");
    await home.click();
    // No menu in between: the address is Home's, the head names the space, and the tile says it is where you are.
    await expect(page).toHaveURL(/#\/$/);
    await expect(page.locator(".place-name")).toContainText("fixture");
    await expect(page.locator(".place-name .place-space")).toHaveCount(0);
    await expect(home).toHaveAttribute("aria-current", "page");
    // The sidebar's Home button does the same from a project, and is the current one on Home.
    await expect(navButton(page, "home")).toHaveAttribute("aria-current", "page");
    await page.goto("/#/projects/fold-alpha");
    await expect(navButton(page, "home")).not.toHaveAttribute("aria-current", "page");
    await navButton(page, "home").click();
    await expect(page).toHaveURL(/#\/$/);
    // The name at the head is not a menu: it leads to the start of the place it names.
    await expect(page.locator(".place-name")).toHaveAttribute("href", "#/");
    await expect(page.locator(".place-name")).not.toHaveAttribute("aria-haspopup", "menu");
  });

  test("the projects open in the main content, a row each; a project's agents are in the session picker", async ({ page }) => {
    await page.goto("/#/projects/fold-alpha");
    // In a project, Projects is the sidebar's current button; it opens every project in the main content, the sidebar stays as it is.
    await expect(navButton(page, "projects")).toHaveAttribute("aria-current", "page");
    const view = await projects(page);
    await expect(page).toHaveURL(/#\/\?view=projects$/);
    await expect(navButton(page, "projects")).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("region", { name: "Contents" })).toBeVisible();
    await expect(page.locator(".ctx .pane-head").getByRole("heading", { name: "Projects" })).toBeVisible();
    await expect(view.locator("a[data-project]")).toHaveCount(3);
    // The view has the room of the main content: it is wider than the sidebar.
    expect((await view.boundingBox())!.width).toBeGreaterThan((await page.locator(".side-nav").boundingBox())!.width * 1.5);
    const row = view.locator("a[data-project='fold-alpha']");
    // Its name and nothing in front of it (every active project carried the same folder); no rows nested under it.
    await expect(row).toContainText("fold-alpha");
    await expect(row).not.toContainText("📁");
    await expect(row.locator(".project-state")).toHaveCount(0);
    await expect(view.locator("[data-nested]")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^(expand|collapse) fold-/ })).toHaveCount(0);
    // A bare #/projects is the same view.
    await page.goto("/#/projects");
    await expect(page).toHaveURL(/#\/\?view=projects$/);
    // A row enters the project.
    await row.click();
    await expect(page).toHaveURL(/#\/projects\/fold-alpha$/);
    // The title above the list is the name too, without the folder; its pencil shows when the name is pointed at.
    const title = page.locator(".space-title");
    await expect(title.locator(".place-name")).toContainText("fold-alpha");
    // Over it, small: the space the project is in.
    await expect(title.locator(".place-name .place-space")).toHaveText("fixture");
    // The name leads to the project's own start.
    await expect(title.locator(".place-name")).toHaveAttribute("href", "#/projects/fold-alpha");
    await expect(title.locator(".place-name")).not.toContainText("📁");
    const pencil = title.locator(".ctx-edit");
    await page.mouse.move(0, 0);
    await expect.poll(async () => Number(await pencil.evaluate((e) => getComputedStyle(e).opacity))).toBe(0);
    await title.locator(".place-head").hover();
    await expect.poll(async () => Number(await pencil.evaluate((e) => getComputedStyle(e).opacity))).toBe(1);
    await page.goto("/#/projects/fold-alpha/chat/new");
    await page.getByRole("button", { name: "Session with" }).click();
    await expect(page.getByRole("menuitemradio", { name: /Fold Helper/ })).toBeVisible();
  });
});
