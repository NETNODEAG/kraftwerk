import { expect, test } from "@playwright/test";
import { projects } from "./nav.js";

/**
 * The admin overviews under the settings: every agent (#/settings/agents),
 * routine (#/settings/routines) and project (#/settings/projects) of the
 * workspace on one page each, reached through the settings navigation.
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

  test("the agents overview lists every agent with what it runs on, filters, and leads to the agent", async ({ page }) => {
    await page.goto("/#/settings");
    const nav = page.locator(".settings-nav");
    await nav.locator("a", { hasText: "Agents" }).click();
    await expect(page).toHaveURL(/#\/settings\/agents$/);
    await expect(nav.locator("a", { hasText: "Agents" })).toHaveAttribute("aria-current", "page");
    await expect(nav.locator("a", { hasText: "Base settings" })).not.toHaveAttribute("aria-current", "page");

    const row = page.locator(".agents-admin tr[data-agent='overview-otter']");
    await expect(row).toContainText("Overview Otter");
    await expect(row).toContainText("keeps the lists");
    await expect(row).toContainText("claude");
    await expect(row).toContainText("Overview check");

    await page.getByLabel("Filter agents").fill("no such agent");
    await expect(page.locator(".agents-admin")).toHaveCount(0);
    await page.getByLabel("Filter agents").fill("otter");
    await expect(page.locator(".agents-admin tbody tr")).toHaveCount(1);

    await row.locator("a", { hasText: "keeps the lists" }).click();
    await expect(page).toHaveURL(/#\/agents\/overview-otter$/);
  });

  test("the routines overview lists every routine with who runs it and when, and opens it in a window over the list", async ({ page }) => {
    await page.goto("/#/settings");
    const nav = page.locator(".settings-nav");
    await nav.locator("a", { hasText: "Routines" }).click();
    await expect(page).toHaveURL(/#\/settings\/routines$/);
    await expect(nav.locator("a", { hasText: "Routines" })).toHaveAttribute("aria-current", "page");

    const row = page.locator(".routines-admin tr[data-routine='_:overview-check']");
    await expect(row).toContainText("Overview check");
    await expect(row).toContainText("Overview Otter");
    await expect(row).toContainText("0 3 1 1 *");
    await expect(row).toContainText("never ran");

    await row.getByRole("link", { name: /Overview check/ }).click();
    await expect(page).toHaveURL(/#\/settings\/routines\?open=_%3Aoverview-check/);
    const dialog = page.getByRole("dialog", { name: "Routine" });
    await expect(dialog.getByRole("textbox", { name: "Name" })).toHaveValue("Overview check");
    // The schedule reads in words where it can; this one (1 January, 03:00) stays a cron line.
    await expect(dialog.getByRole("combobox", { name: "Repeats" })).toHaveValue("custom");
    await expect(dialog.getByRole("textbox", { name: "Schedule (cron)" })).toHaveValue("0 3 1 1 *");
    await dialog.getByRole("button", { name: "Close (esc)" }).click();
    await expect(page).toHaveURL(/#\/settings\/routines$/);
    await expect(row).toBeVisible();
  });

  test("workflows and knowledge have an overview table too: a row per thing, leading to its page", async ({ page, request }) => {
    expect((await request.post("/api/knowledge", { data: { name: "overview-notes" } })).ok()).toBeTruthy();
    try {
      await page.goto("/#/settings");
      const nav = page.locator(".settings-nav");
      await nav.locator("a", { hasText: "knowledge" }).click();
      await expect(page).toHaveURL(/#\/settings\/knowledge$/);
      await expect(nav.locator("a", { hasText: "knowledge" })).toHaveAttribute("aria-current", "page");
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
      await nav.locator("a", { hasText: "Workflows" }).click();
      await expect(page).toHaveURL(/#\/settings\/workflows$/);
      await expect(nav.locator("a", { hasText: "Workflows" })).toHaveAttribute("aria-current", "page");
      await expect(page.getByRole("heading", { level: 1, name: "Workflows" })).toBeVisible();
    } finally {
      await request.delete("/api/knowledge/overview-notes");
    }
  });

  test("the projects overview sets a project's status; an archived one leaves the rail and comes back", async ({ page, request }) => {
    const before = (await (await request.get("/api/settings")).json()) as { config: { projects?: { enabled?: boolean } } };
    expect((await request.put("/api/settings", { data: { projects: { enabled: true } } })).ok()).toBeTruthy();
    expect((await request.post("/api/projects", { data: { title: "Overview Owl", goal: "be listed" } })).ok()).toBeTruthy();
    try {
      await page.goto("/#/settings");
      await page.locator(".settings-nav").locator("a", { hasText: "Projects" }).click();
      await expect(page).toHaveURL(/#\/settings\/projects$/);
      const row = page.locator(".projects-admin tr[data-project='overview-owl']");
      await expect(row).toContainText("Overview Owl");
      await expect(row).toContainText("be listed");
      await expect(row.getByRole("combobox", { name: "Status of Overview Owl" })).toHaveValue("active");

      // Archived: off the places (back on Home, under its name), still listed here.
      await row.getByRole("button", { name: "Archive" }).click();
      await expect(row.getByRole("combobox", { name: "Status of Overview Owl" })).toHaveValue("archived");
      expect(((await (await request.get("/api/projects/overview-owl")).json()) as { status: string }).status).toBe("archived");
      await page.goto("/#/");
      await expect((await projects(page)).locator("[data-project='overview-owl']")).toHaveCount(0);

      // Active again through the status select: back among the projects.
      await page.goto("/#/settings/projects");
      await page.locator(".projects-admin tr[data-project='overview-owl']").getByRole("combobox", { name: "Status of Overview Owl" }).selectOption("active");
      await expect(page.locator(".projects-admin tr[data-project='overview-owl']").getByRole("button", { name: "Archive" })).toBeVisible();
      await page.goto("/#/");
      await expect((await projects(page)).locator("[data-project='overview-owl']")).toBeVisible();
    } finally {
      await request.delete("/api/projects/overview-owl");
      if (!before.config.projects?.enabled) await request.put("/api/settings", { data: { projects: { enabled: false } } });
    }
  });
});
