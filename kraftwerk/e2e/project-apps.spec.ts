import { expect, test } from "@playwright/test";
import { placeStart } from "./nav.js";

/**
 * Apps in a project: a vibeable pinned to the project (its links, edited
 * from the pencil) shows under the project's new-session composer, opens
 * from there by itself in the workpane (and from there at full width), and
 * leaves when unpinned. The rail has no rows under a project. No message is sent,
 * so no agent spawns.
 */
test.describe("project apps", () => {
  const PROJECT = "apps-probe";
  test.beforeAll(async ({ request }) => {
    expect((await request.put("/api/settings", { data: { projects: { enabled: true }, vibeables: { enabled: true } } })).ok()).toBeTruthy();
    for (const name of ["kanban", "notes-app"]) expect((await request.post("/api/vibeables", { data: { name } })).status()).toBe(201);
    expect((await request.post("/api/projects", { data: { title: "Apps probe", slug: PROJECT } })).status()).toBe(201);
  });
  test.afterAll(async ({ request }) => {
    await request.delete(`/api/projects/${PROJECT}`);
    for (const name of ["kanban", "notes-app"]) await request.delete(`/api/vibeables/${name}`);
    await request.put("/api/settings", { data: { projects: { enabled: false }, vibeables: { enabled: false } } });
  });

  test("pin an app, open it from the overview, unpin it", async ({ page, request }) => {
    // The composer for a new session, with the project's pinned apps under it.
    await page.goto(`/#/projects/${PROJECT}/chat/new`);
    const card = page.locator(`.projects-screen a.pinned-app[data-app='kanban']`);
    await expect(page.getByRole("textbox", { name: "New session" })).toBeVisible();
    await expect(card).toHaveCount(0);

    // Pinned among the project's links, in the window over the columns.
    const links = page.locator(".edit-modal [data-link-kind=vibeables]");
    const setPinned = async (on: boolean) => {
      // The editor is a window over what is open: the composer stays under it.
      await page.evaluate((slug) => (window.location.hash = `/projects/${slug}/info`), PROJECT);
      if (on) {
        await links.getByRole("button", { name: "Link" }).click();
        await links.getByRole("combobox", { name: "Link apps" }).selectOption("kanban");
        await links.getByRole("button", { name: "Link", exact: true }).click();
        await expect(links.getByRole("link", { name: "kanban" })).toBeVisible();
      } else {
        await links.getByRole("button", { name: "Unlink kanban" }).click();
        await expect(links).toContainText("None linked");
      }
      await page.getByRole("button", { name: "Close" }).click();
      await expect(page.locator(".edit-modal")).toHaveCount(0);
    };
    await setPinned(true);
    await expect(card).toBeVisible();
    await expect(card).toContainText("kanban");
    await expect(page.locator(".side-nav [data-nested]")).toHaveCount(0);
    expect(((await (await request.get(`/api/projects/${PROJECT}`)).json()) as { vibeables: string[] }).vibeables).toEqual(["kanban"]);
    // It is a row of the project's list too.
    await expect(page.locator(".artifact-row[data-artifact='vibeables']", { hasText: "kanban" })).toBeVisible();

    // The card opens the app by itself: it takes the workpane, under the project's title.
    await card.click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}\\?app=kanban$`));
    const ctx = page.getByRole("complementary", { name: "Context" });
    await expect(page.locator(".ctx-embed-vibe:not([hidden])")).toBeVisible();
    await expect(page.locator("main.shell")).toHaveAttribute("data-pane", "thing");
    await expect(page.locator(".col-chat")).toHaveCount(0);
    await expect(ctx.locator(".pane-head .place-crumb")).toContainText("Apps probe");
    // "full width" is the one way to more room: the app with the window and its chat, the sidebar a click away from its bar; the same button in the bar leads back to where it was opened.
    await expect(ctx.getByRole("button", { name: /full size|beside the chat/ })).toHaveCount(0);
    await ctx.getByRole("link", { name: "Full width", exact: true }).click();
    await expect(page).toHaveURL(/#\/vibeables\/kanban$/);
    const bar = page.getByRole("navigation", { name: "Full width" });
    await expect(bar).toContainText("kanban");
    await expect(bar).toContainText("App");
    await expect(page.getByRole("region", { name: "App kanban" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Agent chat" })).toBeVisible();
    await expect(page.locator(".settings-nav")).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Contents" })).toBeHidden();
    await expect(bar.getByRole("button", { name: "Open the list" })).toBeVisible();
    await bar.getByRole("link", { name: "Full width" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}\\?app=kanban$`));
    await expect(page.locator(".ctx-embed-vibe:not([hidden])")).toBeVisible();
    // The same from its row of the list, and Escape is the same step back.
    await page.locator(".artifact-row[data-artifact='vibeables']", { hasText: "kanban" }).click();
    const preview = page.getByRole("complementary", { name: "Preview" });
    await preview.getByRole("link", { name: "Full width", exact: true }).click();
    await expect(page).toHaveURL(/#\/vibeables\/kanban$/);
    await expect(bar).toBeVisible();
    await page.locator("body").press("Escape");
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}\\?open=vibeables%3Akanban$`));
    await expect(preview.getByRole("heading", { level: 2, name: "kanban" })).toBeVisible();
    // The project with nothing open: the card is under the composer that heads its info.
    await placeStart(page);
    await ctx.locator("a.pinned-app[data-app='kanban']").click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}\\?app=kanban$`));

    // Closed, the project is on its info; unpinned, the card under the composer is gone.
    await ctx.getByRole("button", { name: "Close the app" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}$`));
    await expect(ctx.getByRole("region", { name: "Overview" })).toBeVisible();
    await setPinned(false);
    await page.goto(`/#/projects/${PROJECT}/chat/new`);
    await expect(page.getByRole("textbox", { name: "New session" })).toBeVisible();
    await expect(card).toHaveCount(0);
  });
});
