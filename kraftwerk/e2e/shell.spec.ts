import { expect, test } from "@playwright/test";

/**
 * The shell's four columns: the places (the rail), what the place you are
 * in holds (the list), and the workpane — the chat and the thing. The
 * workpane shows what was opened: a chat alone, a thing alone, and a thing
 * beside the chat — one the chat works on (linked to it: its chips), or one
 * opened for a look while the chat is open. Neither replaces the list.
 * Overview and files are the place's own views, reached from its head.
 */
test.describe("four columns", () => {
  const PROJECT = "shell-probe";
  let first = "";
  let second = "";
  test.beforeAll(async ({ request }) => {
    expect((await request.put("/api/settings", { data: { projects: { enabled: true }, presentations: { enabled: true } } })).ok()).toBeTruthy();
    expect((await request.post("/api/projects", { data: { title: "Shell probe", slug: PROJECT } })).status()).toBe(201);
    expect((await request.post("/api/presentations", { data: { title: "Shell deck", slug: "shell-deck", project: PROJECT } })).ok()).toBeTruthy();
    const chat = async (title: string): Promise<string> => {
      const id = ((await (await request.post("/api/chats", { data: { agent: "claude", scope: { kind: "project", slug: PROJECT } } })).json()) as { id: string }).id;
      expect((await request.patch(`/api/chats/${id}`, { data: { title } })).ok()).toBeTruthy();
      return id;
    };
    first = await chat("First talk");
    second = await chat("Second talk");
  });
  test.afterAll(async ({ request }) => {
    for (const id of [first, second]) if (id) await request.delete(`/api/chats/${id}`);
    await request.delete(`/api/presentations/shell-deck?project=${PROJECT}`);
    await request.delete(`/api/projects/${PROJECT}`);
    await request.put("/api/settings", { data: { projects: { enabled: false }, presentations: { enabled: false } } });
  });

  test("the workpane shows what is opened: a chat, a thing, and a thing beside the chat — a look until it is linked", async ({ page, request }) => {
    await page.goto(`/#/projects/${PROJECT}`);
    const list = page.getByRole("region", { name: "Contents" });
    const chat = page.getByRole("region", { name: "Conversation" });
    const rows = list.locator(".artifact-row");
    const preview = page.getByRole("complementary", { name: "Preview" });
    const context = page.getByRole("complementary", { name: "Context" });
    const crumb = page.locator(".space-title .session-crumb");
    const deck = rows.filter({ hasText: "Shell deck" });
    const shell = page.locator("main.shell");
    const things = chat.getByRole("navigation", { name: "Linked to this chat" });
    const chip = things.locator("[data-thing^='presentations:']");
    const pin = preview.locator(".thing-link");

    // Nothing open: the place's head and its info, which takes the workpane.
    await expect(page.getByRole("heading", { level: 1, name: "Shell probe" })).toBeVisible();
    await expect(context.getByRole("region", { name: "overview" })).toBeVisible();
    await expect(shell).toHaveAttribute("data-pane", "thing");
    await expect(chat).toHaveCount(0);
    await expect(rows).toHaveCount(3);

    // A thing is opened: the thing alone.
    await deck.click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}\\?open=presentations[^/]*$`));
    await expect(shell).toHaveAttribute("data-pane", "thing");
    await expect(preview.getByRole("heading", { level: 2, name: "Shell deck" })).toBeVisible();
    await expect(chat).toHaveCount(0);
    await expect(context).toBeHidden();

    // A chat is opened: the chat alone, nothing linked to it. The list is still the list.
    await rows.filter({ hasText: "First talk" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${first}$`));
    await expect(shell).toHaveAttribute("data-pane", "chat");
    await expect(crumb).toContainText("First talk");
    await expect(preview).toHaveCount(0);
    await expect(context).toBeHidden();
    await expect(things).toHaveCount(0);
    await expect(rows).toHaveCount(3);
    await expect(rows.filter({ hasText: "First talk" })).toHaveAttribute("aria-current", "true");

    // A row clicked while the chat is open shows its thing beside the chat: a look, the chat stays.
    await deck.click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${first}\\?open=presentations`));
    await expect(shell).toHaveAttribute("data-pane", "both");
    await expect(preview.getByRole("heading", { level: 2, name: "Shell deck" })).toBeVisible();
    await expect(crumb).toContainText("First talk");
    await expect(deck).toHaveAttribute("aria-current", "true");
    await expect(chip).toContainText("Shell deck");
    await expect(chip).toHaveClass(/border-dashed/);
    await expect(pin).toHaveAttribute("aria-pressed", "false");
    // Not linked: the chat comes back alone.
    await rows.filter({ hasText: "Second talk" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${second}$`));
    await rows.filter({ hasText: "First talk" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${first}$`));
    await expect(things).toHaveCount(0);

    // The pin in the thing's head links it: one of the chat's things, kept by the server.
    await deck.click();
    await pin.click();
    await expect(pin).toHaveAttribute("aria-pressed", "true");
    await expect(chip).not.toHaveClass(/border-dashed/);
    await expect(chip.getByRole("link")).toHaveAttribute("aria-current", "true");
    const linked = async (): Promise<string[]> => ((await (await request.get(`/api/chats/${first}`)).json()) as { meta: { things?: string[] } }).meta.things ?? [];
    expect(await linked()).toEqual([`presentations:${PROJECT}:shell-deck`]);

    // Another chat has nothing to do with the deck: it opens alone.
    await rows.filter({ hasText: "Second talk" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${second}$`));
    await expect(preview).toHaveCount(0);
    // The first brings its deck, and with no chat open the deck its chat.
    await rows.filter({ hasText: "First talk" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${first}\\?open=presentations`));
    await expect(preview.getByRole("heading", { level: 2, name: "Shell deck" })).toBeVisible();
    await page.locator(".space-title .project-home-link").click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}$`));
    await deck.click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${first}\\?open=presentations`));
    await expect(crumb).toContainText("First talk");

    // Closed beside the chat, the deck stays linked: the chat opens alone, and its chip or the title row brings the deck back.
    await preview.getByRole("link", { name: "close the preview" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${first}$`));
    await expect(shell).toHaveAttribute("data-pane", "chat");
    await expect(chip).toContainText("Shell deck");
    await expect(chip.getByRole("link")).not.toHaveAttribute("aria-current", "true");
    await rows.filter({ hasText: "Second talk" }).click();
    await rows.filter({ hasText: "First talk" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${first}$`));
    await chip.getByRole("link").click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${first}\\?open=presentations`));
    await expect(shell).toHaveAttribute("data-pane", "both");
    // The chip of the thing that shows closes the side again; the title row's button opens it.
    await chip.getByRole("link").click();
    await expect(shell).toHaveAttribute("data-pane", "chat");
    await page.locator(".space-title .side-open").click();
    await expect(shell).toHaveAttribute("data-pane", "both");
    await rows.filter({ hasText: "Second talk" }).click();
    await rows.filter({ hasText: "First talk" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${first}\\?open=presentations`));

    // The chip's × takes the link off: the deck is still beside the chat, as a look.
    await things.getByRole("button", { name: "unlink Shell deck" }).click();
    await expect(chip).toHaveClass(/border-dashed/);
    await expect(pin).toHaveAttribute("aria-pressed", "false");
    expect(await linked()).toEqual([]);
    await page.locator(".space-title .project-home-link").click();
    await deck.click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}\\?open=presentations[^/]*$`));
    await expect(chat).toHaveCount(0);

    // A chat started from the thing works on it: the composer comes beside it, and the new chat is linked to it.
    await preview.getByRole("link", { name: "chat", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/new\\?open=presentations`));
    await expect(preview.getByRole("heading", { level: 2, name: "Shell deck" })).toBeVisible();
    await chat.getByRole("button", { name: "start session" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/chat-[\\w-]+\\?open=presentations`));
    const made = /chat\/(chat-[\w-]+)/.exec(page.url())![1];
    try {
      await expect(preview.getByRole("heading", { level: 2, name: "Shell deck" })).toBeVisible();
      await expect(chip).not.toHaveClass(/border-dashed/);
      await page.locator(".space-title .project-home-link").click();
      await deck.click();
      await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${made}\\?open=presentations`));
    } finally {
      await request.delete(`/api/chats/${made}`);
    }
  });

  test("the title row switches the right side: the place's info, its files, the workpane — which keeps what is open", async ({ page }) => {
    await page.goto(`/#/projects/${PROJECT}/chat/${first}`);
    const chat = page.getByRole("region", { name: "Conversation" });
    const context = page.getByRole("complementary", { name: "Context" });
    const shell = page.locator("main.shell");
    const views = page.locator(".space-title").getByRole("navigation", { name: "views of this place" });
    const info = views.getByRole("link", { name: "Project info" });
    const files = views.getByRole("link", { name: "Files", exact: true });
    const work = views.getByRole("link", { name: "Workpane" });
    const crumb = page.locator(".space-title .session-crumb");
    // A chat is open: the workpane, the chat alone.
    await expect(shell).toHaveAttribute("data-pane", "chat");
    await expect(work).toHaveAttribute("aria-current", "true");
    await expect(context).toBeHidden();

    // The project's info takes the right side: no chat beside it, no tabs. The chat stays open behind it.
    await info.click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${first}\\?view=overview$`));
    await expect(info).toHaveAttribute("aria-current", "true");
    await expect(work).not.toHaveAttribute("aria-current", "true");
    await expect(shell).toHaveAttribute("data-pane", "thing");
    await expect(context.getByRole("region", { name: "overview" })).toBeVisible();
    await expect(context.getByRole("tab")).toHaveCount(0);
    await expect(chat).toHaveCount(0);

    // The files: the same.
    await files.click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${first}\\?view=files$`));
    await expect(files).toHaveAttribute("aria-current", "true");
    await expect(context.getByRole("region", { name: "files" })).toBeVisible();
    await expect(chat).toHaveCount(0);

    // The workpane is as it was left.
    await work.click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${first}$`));
    await expect(shell).toHaveAttribute("data-pane", "chat");
    await expect(crumb).toContainText("First talk");

    // A thing opened beside the chat is kept the same way, and a row of the list leaves the files for the workpane.
    await page.locator(".artifact-row", { hasText: "Shell deck" }).click();
    await files.click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${first}\\?open=presentations[^/]*&view=files$`));
    await expect(page.getByRole("complementary", { name: "Preview" })).toHaveCount(0);
    await work.click();
    await expect(page.getByRole("complementary", { name: "Preview" }).getByRole("heading", { level: 2, name: "Shell deck" })).toBeVisible();
    await files.click();
    await page.locator(".artifact-row", { hasText: "Second talk" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${second}$`));
    await expect(crumb).toContainText("Second talk");

    // The project with nothing open is on its info; its workpane is then a composer, alone.
    await page.locator(".space-title .project-home-link").click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}$`));
    await expect(info).toHaveAttribute("aria-current", "true");
    await expect(chat).toHaveCount(0);
    await work.click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/new$`));
    await expect(shell).toHaveAttribute("data-pane", "chat");
    await expect(chat.getByRole("textbox", { name: "new session" })).toBeVisible();
    await expect(context).toBeHidden();
  });

  test("the workspace is a place too: Home is its overview with Ralv's composer at its head, and its one row in the rail", async ({ page }) => {
    await page.goto("/#/");
    const rail = page.locator(".rail");
    const list = page.getByRole("region", { name: "Contents" });
    const chat = page.getByRole("region", { name: "Conversation" });
    const context = page.getByRole("complementary", { name: "Context" });
    const current = rail.locator("a[aria-current='page']");

    // Home: everything in the workspace, and its overview — what needs you, under a composer to start from.
    await expect(current).toHaveAttribute("href", "#/");
    await expect(context.getByRole("textbox", { name: "new session" })).toHaveAttribute("placeholder", "New chat with Ralv");
    await expect(context.locator(".today-section").first()).toBeVisible();
    await expect(chat).toHaveCount(0);
    await expect(list.locator(".artifact-row", { hasText: "Shell deck" })).toBeVisible();
    // Today was a second row for the same overview: it is gone from the rail, and its address leads Home.
    await expect(rail.getByRole("link", { name: "Today", exact: true })).toHaveCount(0);
    await page.goto("/#/today");
    await expect(page).toHaveURL(/#\/$/);
    await expect(current).toHaveAttribute("href", "#/");
    await expect(context.locator(".today-section").first()).toBeVisible();

    // The workspace's chats: the same list, filtered, and Ralv's composer alone. Still Home in the rail, which has no row of its own for them.
    await expect(rail.getByRole("link", { name: "Chats", exact: true })).toHaveCount(0);
    await page.goto("/#/agents/chats?kind=chats");
    await expect(current).toHaveAttribute("href", "#/?kind=chats");
    await expect(list.getByRole("button", { name: "show only chats" })).toHaveAttribute("aria-pressed", "true");
    await expect(list.locator(".artifact-row", { hasText: "Shell deck" })).toHaveCount(0);
    await expect(chat.getByRole("textbox", { name: "new session" })).toHaveAttribute("placeholder", "New chat with Ralv");
    await expect(context).toBeHidden();

    // Home again: the overview — and the list as it was filtered: the rail keeps the kind from place to place.
    await rail.getByRole("link", { name: "Home", exact: true }).click();
    await expect(page).toHaveURL(/#\/\?kind=chats$/);
    await expect(context.getByRole("region", { name: "overview" })).toBeVisible();
    await expect(chat).toHaveCount(0);
    await expect(list.locator(".artifact-row", { hasText: "Shell deck" })).toHaveCount(0);
    // The kind pressed again: the list whole.
    await list.getByRole("button", { name: "show only chats" }).click();
    await expect(page).toHaveURL(/#\/$/);
    await expect(list.locator(".artifact-row", { hasText: "Shell deck" })).toBeVisible();

    // A project's chat picked from the workspace's list opens in its project.
    await list.locator(".artifact-row", { hasText: "First talk" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${first}$`));
    await expect(current).toHaveAttribute("href", `#/projects/${PROJECT}`);
  });

  test("a place with nothing open starts on its info, and a chat starts right there", async ({ page, request }) => {
    await page.goto(`/#/projects/${PROJECT}`);
    const context = page.getByRole("complementary", { name: "Context" });
    const chat = page.getByRole("region", { name: "Conversation" });
    // The composer heads the info: no click to get to it.
    const box = context.getByRole("textbox", { name: "new session" });
    await expect(box).toHaveAttribute("placeholder", "New session in Shell probe");
    await expect(box).toBeFocused();
    await expect(context.getByRole("region", { name: "overview" })).toBeVisible();
    await expect(chat).toHaveCount(0);
    await context.getByRole("button", { name: "start session" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/chat-[\\w-]+$`));
    const made = /chat\/(chat-[\w-]+)/.exec(page.url())![1];
    try {
      // The chat alone; the info, asked for beside it, has no second composer.
      await expect(page.locator("main.shell")).toHaveAttribute("data-pane", "chat");
      await page.locator(".space-title .place-views").getByRole("link", { name: "Project info", exact: true }).click();
      await expect(context.getByRole("region", { name: "overview" })).toBeVisible();
      await expect(page.getByRole("textbox", { name: "new session" })).toHaveCount(0);
    } finally {
      await request.delete(`/api/chats/${made}`);
    }
  });

  test("focus mode: a deck with the window to itself, named, and one step back to the workpane", async ({ page }) => {
    // From the deck beside its chat: "focus" gives it the window.
    await page.goto(`/#/projects/${PROJECT}/chat/${first}?open=${encodeURIComponent(`presentations:${PROJECT}:shell-deck`)}`);
    const preview = page.getByRole("complementary", { name: "Preview" });
    await preview.getByRole("link", { name: "focus", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/presentations/shell-deck$`));
    const bar = page.getByRole("navigation", { name: "Focus mode" });
    await expect(bar).toContainText("Focus mode");
    await expect(bar).toContainText("Shell probe");
    await expect(bar).toContainText("Slides");
    await expect(page.locator(".rail")).toBeHidden();
    await expect(page.getByRole("textbox", { name: "presentation title" })).toHaveValue("Shell deck");

    // Exit: the columns as they were — the chat, and the deck beside it.
    await bar.getByRole("link", { name: "Exit focus" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${first}\\?open=presentations`));
    await expect(preview.getByRole("heading", { level: 2, name: "Shell deck" })).toBeVisible();
    await expect(page.locator(".space-title .session-crumb")).toContainText("First talk");
    await expect(bar).toHaveCount(0);

    // Reached by its address from another place, exit leads to its project with the deck open; Escape is the same step.
    await page.goto("/#/");
    await expect(page.locator(".rail a[aria-current='page']")).toHaveAttribute("href", "#/");
    await page.goto(`/#/projects/${PROJECT}/presentations/shell-deck`);
    await expect(bar).toBeVisible();
    await expect(page.getByRole("textbox", { name: "presentation title" })).toHaveValue("Shell deck");
    // An open menu takes the key first: Escape closes it and focus mode stays; with nothing open it leaves.
    const slideMenu = page.getByRole("button", { name: "slide", exact: true });
    await slideMenu.click();
    await expect(slideMenu).toHaveAttribute("aria-expanded", "true");
    await page.locator("body").press("Escape");
    await expect(slideMenu).toHaveAttribute("aria-expanded", "false");
    await expect(bar).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/presentations/shell-deck$`));
    await page.locator("body").press("Escape");
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}\\?open=presentations[^/]*$`));
    await expect(preview.getByRole("heading", { level: 2, name: "Shell deck" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Conversation" })).toHaveCount(0);
  });

  test("the lists fold away for the chat and the thing; a narrow window keeps them in a drawer", async ({ page }) => {
    await page.goto(`/#/projects/${PROJECT}/chat/${first}`);
    const rail = page.locator(".rail");
    const list = page.getByRole("region", { name: "Contents" });
    await expect(rail).toBeVisible();
    await expect(list).toBeVisible();

    // Folded: the two right columns take the window, and the browser remembers.
    await page.getByRole("button", { name: "hide the lists" }).click();
    await expect(rail).toBeHidden();
    await expect(list).toBeHidden();
    await expect(page.getByRole("region", { name: "Conversation" })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("button", { name: "show the lists" })).toHaveAttribute("aria-expanded", "false");
    await expect(list).toBeHidden();
    // What is folded away is one click off, in a drawer over the columns; picking closes it.
    const drawer = page.getByRole("button", { name: "open the places" });
    await drawer.click();
    await expect(rail).toBeVisible();
    await expect(list).toBeVisible();
    await list.locator(".artifact-row", { hasText: "Second talk" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${second}$`));
    await expect(list).toBeHidden();
    await page.getByRole("button", { name: "show the lists" }).click();
    await expect(rail).toBeVisible();
    await expect(list).toBeVisible();
    await expect(drawer).toHaveCount(0);

    // Narrow: no room for the places, they are in the drawer; the list is still a column and still folds.
    await page.setViewportSize({ width: 1200, height: 800 });
    await expect(rail).toBeHidden();
    await expect(list).toBeVisible();
    await drawer.click();
    await expect(rail).toBeVisible();
    await rail.getByRole("link", { name: "Home", exact: true }).click();
    await expect(page).toHaveURL(/#\/$/);
    await expect(rail).toBeHidden();
    await expect(page.getByRole("button", { name: "hide the lists" })).toBeVisible();

    // Narrower: the list is in the drawer too, and there is nothing left to fold.
    await page.setViewportSize({ width: 1000, height: 800 });
    await expect(list).toBeHidden();
    await expect(page.getByRole("button", { name: /(hide|show) the lists/ })).toHaveCount(0);
    await drawer.click();
    await expect(rail).toBeVisible();
    await expect(list).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(list).toBeHidden();

    // A phone: one column at a time, picked from the bar.
    await page.setViewportSize({ width: 390, height: 800 });
    const bar = page.getByRole("navigation", { name: "Sections" });
    await expect(page.getByRole("region", { name: "Conversation" })).toBeVisible();
    // The bar is the way to the lists there: no drawer button beside the title.
    await expect(drawer).toBeHidden();
    await bar.getByRole("button", { name: "list" }).click();
    await expect(list).toBeVisible();
    await expect(page.getByRole("region", { name: "Conversation" })).toBeHidden();
  });
});
