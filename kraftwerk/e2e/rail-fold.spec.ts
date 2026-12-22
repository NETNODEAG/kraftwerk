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

  test("the head of the sidebar names the workspace wherever you are, over the buttons; Home is one click from a project", async ({ page }) => {
    await page.goto("/#/projects/fold-alpha");
    const name = page.locator(".col-list .space-title .place-name");
    await expect(name).toHaveText("fixture");
    await expect(name).toHaveAttribute("href", "#/");
    // The project is named in the workpane: its overview carries its name, what else is open has it before its own.
    const head = page.locator(".pane-head").filter({ visible: true });
    await expect(head.getByRole("heading", { level: 2 })).toHaveText("fold-alpha");
    await expect(head.locator(".place-crumb")).toHaveCount(0);
    await page.goto("/#/projects/fold-alpha?view=files");
    await expect(head.getByRole("heading", { level: 2 })).toHaveText("Files");
    await expect(name).toHaveText("fixture");
    await head.locator(".place-crumb").click();
    await expect(page).toHaveURL(/#\/projects\/fold-alpha$/);
    // In the sidebar, above its first button; no tile, and nothing of it in the top bar.
    expect((await name.boundingBox())!.y).toBeLessThan((await navButton(page, "home").boundingBox())!.y);
    await expect(page.locator(".topbar .space-title")).toHaveCount(0);
    await expect(navButton(page, "home")).not.toHaveAttribute("aria-current", "page");
    const y = (await navButton(page, "home").boundingBox())!.y;
    await navButton(page, "home").click();
    await expect(page).toHaveURL(/#\/$/);
    await expect(navButton(page, "home")).toHaveAttribute("aria-current", "page");
    // The buttons stay where they are, and so does the name over them.
    expect((await navButton(page, "home").boundingBox())!.y).toBe(y);
    // It is not a menu.
    await expect(name).toHaveText("fixture");
    await expect(name).not.toHaveAttribute("aria-haspopup", "menu");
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
    // The project's name heads the workpane, without the folder; at the row's end is what edits it.
    const title = page.locator(".ctx .pane-head");
    await expect(title.getByRole("heading", { level: 2 })).toHaveText("fold-alpha");
    const edit = title.locator(".ctx-edit");
    const [row1, button] = [(await title.boundingBox())!, (await edit.boundingBox())!];
    expect(row1.x + row1.width - (button.x + button.width)).toBeLessThan(24);
    await edit.click();
    await expect(page.getByRole("dialog", { name: "Edit" })).toBeVisible();
    await page.goto("/#/projects/fold-alpha/chat/new");
    await page.getByRole("button", { name: "Session with" }).click();
    await expect(page.getByRole("menuitemradio", { name: /Fold Helper/ })).toBeVisible();
  });
});
