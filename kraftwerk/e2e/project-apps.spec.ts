import { expect, test } from "@playwright/test";

/**
 * Apps in a project: a vibeable pinned to the project (its links, edited
 * from the pencil) shows under the project's new-session composer, opens
 * from there on its page, and leaves when unpinned. The rail has no rows under a project. No message is sent,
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

    // The card opens the app on its page: named, its chat beside it, the sidebar where it was; back leads to where it was opened.
    await card.click();
    await expect(page).toHaveURL(/#\/vibeables\/kanban$/);
    const bar = page.locator(".thing-bar");
    await expect(bar).toContainText("kanban");
    await expect(bar).toContainText("App");
    await expect(page.locator("main.shell")).toHaveAttribute("data-pane", "page");
    await expect(page.getByRole("region", { name: "App kanban" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Agent chat" })).toBeVisible();
    await expect(page.locator(".settings-nav")).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Contents" })).toBeVisible();
    await bar.locator(".thing-back").click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/new$`));
    // The same from its row of the list, and Escape is the same step back.
    await page.locator(".artifact-row[data-artifact='vibeables']", { hasText: "kanban" }).click();
    await expect(page).toHaveURL(/#\/vibeables\/kanban$/);
    await expect(bar).toBeVisible();
    await page.locator("body").press("Escape");
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/new$`));
    // The project with nothing open: the card is under the composer that heads its info. An older link to the app in the project leads to its page.
    await page.goto(`/#/projects/${PROJECT}`);
    await page.getByRole("complementary", { name: "Context" }).locator("a.pinned-app[data-app='kanban']").click();
    await expect(page).toHaveURL(/#\/vibeables\/kanban$/);
    await page.goto(`/#/projects/${PROJECT}?app=kanban`);
    await expect(page).toHaveURL(/#\/vibeables\/kanban$/);

    // Unpinned, the card under the composer is gone.
    await setPinned(false);
    await page.goto(`/#/projects/${PROJECT}/chat/new`);
    await expect(page.getByRole("textbox", { name: "New session" })).toBeVisible();
    await expect(card).toHaveCount(0);
  });
});
