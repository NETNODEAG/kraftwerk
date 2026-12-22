import { expect, test } from "@playwright/test";
import { agents, closeMenu, goHome, kinds, navButton, placeStart, showOnly, artifacts } from "./nav.js";

/**
 * The shell: one sidebar — the place you are in at its head (which opens
 * the places), and under it what the place holds (the list) — and the
 * workpane: the chat and the thing. The
 * workpane shows what was opened: a chat alone, a thing alone, and a thing
 * beside the chat — one the chat works on (linked to it: its chips), or one
 * opened for a look while the chat is open. Neither replaces the list.
 * Overview and files are the place's own views, reached from its head.
 */
test.describe("the shell", () => {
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

  test("the workpane shows what is opened: a chat, a thing, and both as tabs or side by side — a look until it is linked", async ({ page, request }) => {
    await page.goto(`/#/projects/${PROJECT}`);
    const list = page.getByRole("region", { name: "Contents" });
    const chat = page.getByRole("region", { name: "Conversation" });
    const rows = list.locator(".artifact-row");
    const preview = page.getByRole("complementary", { name: "Preview" });
    const context = page.getByRole("complementary", { name: "Context" });
    const crumb = page.locator(".space-title .session-crumb");
    const deck = rows.filter({ hasText: "Shell deck" });
    const shell = page.locator("main.shell");
    // The workpane's tabs, in the title row: the place's views, the chat, and a tab per thing.
    const things = page.locator(".space-title .place-views");
    const chip = things.locator("[data-thing^='presentations:']");
    const chatTab = things.locator("[data-tab='chat']");
    const pin = preview.locator(".thing-link");

    // Nothing open: the place's head and its info, which takes the workpane.
    await expect(page.getByRole("heading", { level: 1, name: "Shell probe" })).toBeVisible();
    await expect(context.getByRole("region", { name: "Overview" })).toBeVisible();
    await expect(shell).toHaveAttribute("data-pane", "thing");
    await expect(chat).toHaveCount(0);
    // The list is the workspace's; narrowed to the project by the line above it, it holds the project's three.
    await list.locator(".list-context").click();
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
    await expect(things.locator("[data-thing]")).toHaveCount(0);
    await expect(chatTab).toHaveAttribute("aria-current", "true");
    await expect(rows).toHaveCount(3);
    await expect(rows.filter({ hasText: "First talk" })).toHaveAttribute("aria-current", "true");

    // A row clicked while the chat is open opens its thing as a tab, in front: a look. The chat waits behind its own tab.
    await deck.click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${first}\\?open=presentations[^&]*$`));
    await expect(shell).toHaveAttribute("data-pane", "thing");
    await expect(preview.getByRole("heading", { level: 2, name: "Shell deck" })).toBeVisible();
    await expect(chat).toBeHidden();
    await expect(chip.getByRole("link")).toHaveAttribute("aria-current", "true");
    await expect(chatTab).not.toHaveAttribute("aria-current", "true");
    // The chat's tab brings the chat to the front; the thing keeps its tab.
    await chatTab.click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${first}\\?open=presentations[^&]*&front=chat$`));
    await expect(shell).toHaveAttribute("data-pane", "chat");
    await expect(chat).toBeVisible();
    await expect(preview).toBeHidden();
    await expect(chip).toContainText("Shell deck");
    await expect(chatTab).toHaveAttribute("aria-current", "true");

    // Side by side, from the strip's last button and kept in this browser: the chat and the thing next to each other.
    await page.locator(".space-title .split-toggle").click();
    await expect(page.locator(".space-title .split-toggle")).toHaveAttribute("aria-pressed", "true");
    await expect(shell).toHaveAttribute("data-pane", "both");
    await expect(chat).toBeVisible();
    await expect(preview.getByRole("heading", { level: 2, name: "Shell deck" })).toBeVisible();
    await expect(crumb).toContainText("First talk");
    await expect(deck).toHaveAttribute("aria-current", "true");
    await expect(chip).toContainText("Shell deck");
    await expect(chip).toHaveAttribute("data-looking", "");
    await expect(pin).toHaveAttribute("aria-pressed", "false");
    // Not linked: the chat comes back alone.
    await rows.filter({ hasText: "Second talk" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${second}$`));
    await rows.filter({ hasText: "First talk" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${first}$`));
    await expect(things.locator("[data-thing]")).toHaveCount(0);

    // The pin in the thing's head links it: one of the chat's things, kept by the server.
    await deck.click();
    await pin.click();
    await expect(pin).toHaveAttribute("aria-pressed", "true");
    await expect(chip).not.toHaveAttribute("data-looking", "");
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
    await placeStart(page);
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}$`));
    await deck.click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${first}\\?open=presentations`));
    await expect(crumb).toContainText("First talk");

    // Closed beside the chat, the deck stays linked: the chat opens alone, and its tab brings the deck back.
    await preview.getByRole("link", { name: "Close the preview" }).click();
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
    // Side by side the chat's tab closes the side again; the thing's tab opens it.
    await chatTab.click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${first}$`));
    await expect(shell).toHaveAttribute("data-pane", "chat");
    await chip.getByRole("link").click();
    await expect(shell).toHaveAttribute("data-pane", "both");
    await rows.filter({ hasText: "Second talk" }).click();
    await rows.filter({ hasText: "First talk" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${first}\\?open=presentations`));

    // The tab's × closes it: the deck is off the chat, and the chat is alone.
    await things.getByRole("button", { name: "Close Shell deck: take it off this chat" }).click();
    await expect(chip).toHaveCount(0);
    await expect(shell).toHaveAttribute("data-pane", "chat");
    await expect.poll(linked).toEqual([]);
    await placeStart(page);
    await deck.click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}\\?open=presentations[^/]*$`));
    await expect(chat).toHaveCount(0);

    // A chat started from the thing works on it: the composer comes beside it, and the new chat is linked to it.
    await preview.getByRole("link", { name: "Chat", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/new\\?open=presentations`));
    await expect(preview.getByRole("heading", { level: 2, name: "Shell deck" })).toBeVisible();
    await chat.getByRole("button", { name: "Start session" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/chat-[\\w-]+\\?open=presentations`));
    const made = /chat\/(chat-[\w-]+)/.exec(page.url())![1];
    try {
      await expect(preview.getByRole("heading", { level: 2, name: "Shell deck" })).toBeVisible();
      await expect(chip).not.toHaveAttribute("data-looking", "");
      await placeStart(page);
      await deck.click();
      await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${made}\\?open=presentations`));
    } finally {
      await request.delete(`/api/chats/${made}`);
    }
  });

  test("the title row's tabs switch the workpane: the place's info, its files, the chat — and what is open keeps its tab", async ({ page }) => {
    await page.goto(`/#/projects/${PROJECT}/chat/${first}`);
    const chat = page.getByRole("region", { name: "Conversation" });
    const context = page.getByRole("complementary", { name: "Context" });
    const shell = page.locator("main.shell");
    const views = page.locator(".space-title").getByRole("navigation", { name: "What the workpane shows" });
    const info = views.getByRole("link", { name: "Project info" });
    const files = views.getByRole("link", { name: "Files", exact: true });
    const work = views.locator("[data-tab='chat']");
    const crumb = page.locator(".space-title .session-crumb");
    // A chat is open: its tab, the chat alone.
    await expect(shell).toHaveAttribute("data-pane", "chat");
    await expect(work).toHaveAttribute("aria-current", "true");
    await expect(context).toBeHidden();

    // The project's info takes the right side: no chat beside it, no tabs. The chat stays open behind it.
    await info.click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${first}\\?view=overview$`));
    await expect(info).toHaveAttribute("aria-current", "true");
    await expect(work).not.toHaveAttribute("aria-current", "true");
    await expect(shell).toHaveAttribute("data-pane", "thing");
    await expect(context.getByRole("region", { name: "Overview" })).toBeVisible();
    await expect(context.getByRole("tab")).toHaveCount(0);
    await expect(chat).toHaveCount(0);

    // The files: the same.
    await files.click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${first}\\?view=files$`));
    await expect(files).toHaveAttribute("aria-current", "true");
    await expect(context.getByRole("region", { name: "Files" })).toBeVisible();
    await expect(chat).toHaveCount(0);

    // The chat's tab: the chat as it was left.
    await work.click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${first}$`));
    await expect(shell).toHaveAttribute("data-pane", "chat");
    await expect(crumb).toContainText("First talk");

    // A thing opened with the chat keeps its tab the same way, and a row of the list leaves the files for the workpane.
    await page.locator(".artifact-row", { hasText: "Shell deck" }).click();
    await files.click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${first}\\?open=presentations[^/]*&view=files$`));
    await expect(page.getByRole("complementary", { name: "Preview" })).toHaveCount(0);
    await views.locator("[data-thing^='presentations:']").getByRole("link").click();
    await expect(page.getByRole("complementary", { name: "Preview" }).getByRole("heading", { level: 2, name: "Shell deck" })).toBeVisible();
    await files.click();
    await page.locator(".artifact-row", { hasText: "Second talk" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${second}$`));
    await expect(crumb).toContainText("Second talk");

    // The project with nothing open is on its info and has no tab for a chat; "new chat" in its head is a composer, alone, with its tab.
    await placeStart(page);
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}$`));
    await expect(info).toHaveAttribute("aria-current", "true");
    await expect(chat).toHaveCount(0);
    await expect(work).toHaveCount(0);
    await page.locator(".space-title .place-new-chat").click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/new$`));
    await expect(work).toHaveAttribute("aria-current", "true");
    await expect(shell).toHaveAttribute("data-pane", "chat");
    await expect(chat.getByRole("textbox", { name: "New session" })).toBeVisible();
    await expect(context).toBeHidden();
  });

  test("the workspace is a place too: Home is its overview with Ralv's composer at its head, and the first of the sidebar's five buttons", async ({ page }) => {
    await page.goto("/#/");
    const list = page.getByRole("region", { name: "Contents" });
    const chat = page.getByRole("region", { name: "Conversation" });
    const context = page.getByRole("complementary", { name: "Context" });
    /** Home is the sidebar's current button, and leads to the address given. */
    const current = async (href: string) => {
      await expect(page.locator(".side-nav a[aria-current='page']")).toHaveAttribute("href", href);
      await expect(navButton(page, "home")).toHaveAttribute("aria-current", "page");
    };

    // Home: the space's name heads the sidebar, with everything in the workspace under it, and its overview — what happened, under a composer to start from.
    await expect(page.locator(".place-name")).toContainText("fixture");
    await current("#/");
    // The ways around this space are six buttons, in this order; the name above them is not a menu.
    await expect(page.locator(".side-nav a")).toHaveText([/Home/, /Projects/, /Agents/, /Workflows/, /Routines/, /Artifacts/]);
    await expect(page.locator(".place-name")).not.toHaveAttribute("aria-haspopup", "menu");
    // The workspaces — this one, the others to switch to — are under the K, with the theme.
    await expect(page.locator(".space-title .space-menu, .side-nav .space-menu")).toHaveCount(0);
    await page.locator(".topbar .pulse-more").click();
    const spaces = page.locator(".pulse-panel").getByRole("group", { name: "Workspaces" });
    await expect(spaces.locator("[aria-current='true']")).toContainText("fixture");
    await expect(spaces).toContainText("Theme");
    await page.keyboard.press("Escape");
    await expect(page.locator(".pulse-panel")).toHaveCount(0);
    await expect(context.getByRole("textbox", { name: "New session" })).toHaveAttribute("placeholder", "New chat with Ralv");
    // What happened has a page of its own, a link away; the back button leads Home again.
    await expect(context.locator(".activity-feed")).toHaveCount(0);
    await context.getByRole("link", { name: "All activity" }).click();
    await expect(page).toHaveURL(/#\/\?view=activity$/);
    await expect(page.locator(".activity-feed")).toBeVisible();
    await page.goBack();
    await expect(context.getByRole("link", { name: "All activity" })).toBeVisible();
    // A card only for what is open (other tests leave things waiting in this fixture): none says that nothing waits, none repeats today's part of the activity.
    await expect(context).not.toContainText(/done today|nothing waiting|nothing is waiting/i);
    await expect(chat).toHaveCount(0);
    await expect(list.locator(".artifact-row", { hasText: "Shell deck" })).toBeVisible();
    // Today was a second row for the same overview: the sidebar has no button for it, and its address leads Home.
    await expect(page.locator(".side-nav").getByRole("link", { name: "Today", exact: true })).toHaveCount(0);
    await page.goto("/#/today");
    await expect(page).toHaveURL(/#\/$/);
    await current("#/");
    // What happened has a page of its own, a link away; the back button leads Home again.
    await expect(context.locator(".activity-feed")).toHaveCount(0);
    await context.getByRole("link", { name: "All activity" }).click();
    await expect(page).toHaveURL(/#\/\?view=activity$/);
    await expect(page.locator(".activity-feed")).toBeVisible();
    await page.goBack();
    await expect(context.getByRole("link", { name: "All activity" })).toBeVisible();

    // The workspace's chats: the same list, filtered, and Ralv's composer alone. Still Home in the sidebar, which has no button of their own for them.
    await expect(page.locator(".side-nav").getByRole("link", { name: "Chats", exact: true })).toHaveCount(0);
    await page.goto("/#/agents/chats?kind=chats");
    await current("#/?kind=chats");
    await expect(page.locator(".kind-filter")).toContainText("Chats");
    await expect((await kinds(page)).getByRole("button", { name: "Show only chats" })).toHaveAttribute("aria-pressed", "true");
    await closeMenu(page);
    await expect(list.locator(".artifact-row", { hasText: "Shell deck" })).toHaveCount(0);
    await expect(chat.getByRole("textbox", { name: "New session" })).toHaveAttribute("placeholder", "New chat with Ralv");
    await expect(context).toBeHidden();

    // Home again: the overview — and the list as it was filtered: the buttons keep the kind from place to place.
    await goHome(page);
    await expect(page).toHaveURL(/#\/\?kind=chats$/);
    await expect(context.getByRole("region", { name: "Overview" })).toBeVisible();
    await expect(chat).toHaveCount(0);
    await expect(list.locator(".artifact-row", { hasText: "Shell deck" })).toHaveCount(0);
    // The kind picked again: the list whole.
    await showOnly(page, "chats");
    await expect(page).toHaveURL(/#\/$/);
    await expect(list.locator(".artifact-row", { hasText: "Shell deck" })).toBeVisible();

    // A project's chat picked from the workspace's list opens in its project, and the list stays the workspace's:
    // the workspace's rows still there, the project's marked.
    await list.locator(".artifact-row", { hasText: "First talk" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${first}$`));
    await expect(navButton(page, "projects")).toHaveAttribute("aria-current", "page");
    await expect(list.locator(".artifact-row", { hasText: "Shell deck" })).toBeVisible();
    await expect(list.locator(".list-context")).toBeVisible();
    await expect(list.locator(`[data-context] .artifact-row[data-key='chats:${first}']`)).toBeVisible();

    // The agents open in the main content, a row each, with the sidebar as it was; Home leads back.
    const crew = await agents(page);
    await expect(page).toHaveURL(/#\/\?view=agents$/);
    await expect(navButton(page, "agents")).toHaveAttribute("aria-current", "page");
    await expect(crew.getByRole("heading", { name: "Agents" })).toBeVisible();
    await expect(list).toBeVisible();
    // Neither view is one of a place's own: the workpane's tabs are not offered there.
    await expect(page.locator(".place-views")).toBeHidden();

    // What was made opens in the main content too, one list with the kinds as filters, the projects' included: each row says its kind and its project.
    const made = await artifacts(page);
    await expect(page).toHaveURL(/#\/\?view=artifacts$/);
    await expect(navButton(page, "artifacts")).toHaveAttribute("aria-current", "page");
    await expect(navButton(page, "home")).not.toHaveAttribute("aria-current", "page");
    await expect(made.getByRole("heading", { name: "Artifacts" })).toBeVisible();
    await expect(page.locator(".place-views")).toBeHidden();
    const filters = made.getByRole("tablist", { name: "Filter the artifacts" });
    await expect(filters.getByRole("tab", { name: /^All/ })).toHaveAttribute("aria-selected", "true");
    await expect(filters.getByRole("tab", { name: /Knowledge/ })).toBeVisible();
    // Chats and what starts work are not artifacts.
    await expect(filters.getByRole("tab", { name: /Chats|Workflows|Routines|Skills/ })).toHaveCount(0);
    await expect(made.locator("section")).toHaveCount(0);
    const deckRow = made.locator(`[data-artifact='presentations:${PROJECT}:shell-deck']`);
    await expect(deckRow).toContainText("Shell deck");
    await expect(deckRow).toContainText("Slides");
    await expect(deckRow).toContainText("Shell probe");
    // A kind picked shows only it, and "new" makes one of it.
    await filters.getByRole("tab", { name: /Knowledge/ }).click();
    await expect(deckRow).toHaveCount(0);
    await filters.getByRole("tab", { name: /Presentations/ }).click();
    await expect(filters.getByRole("tab", { name: /Presentations/ })).toHaveAttribute("aria-selected", "true");
    await expect(deckRow).toBeVisible();
    await expect(made.locator("[data-artifact]:not([data-kind='presentations'])")).toHaveCount(0);
    await expect(made.getByRole("link", { name: "New slides" })).toHaveAttribute("href", "#/presentations/new");
    // A row opens the thing in the workpane, as a row of the list does.
    await deckRow.click();
    await expect(page).toHaveURL(/#\/\?open=presentations%3A[^&]*shell-deck$/);
    await expect(page.getByRole("complementary", { name: "Preview" }).getByRole("heading", { level: 2, name: "Shell deck" })).toBeVisible();
    await goHome(page);
    await expect(page).toHaveURL(/#\/$/);
    await expect(page.locator(".place-views")).toBeVisible();
  });

  test("a place with nothing open starts on its info, and a chat starts right there", async ({ page, request }) => {
    await page.goto(`/#/projects/${PROJECT}`);
    const context = page.getByRole("complementary", { name: "Context" });
    const chat = page.getByRole("region", { name: "Conversation" });
    // The composer heads the info: no click to get to it.
    const box = context.getByRole("textbox", { name: "New session" });
    await expect(box).toHaveAttribute("placeholder", "New session in Shell probe");
    await expect(box).toBeFocused();
    await expect(context.getByRole("region", { name: "Overview" })).toBeVisible();
    await expect(chat).toHaveCount(0);
    await context.getByRole("button", { name: "Start session" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/chat-[\\w-]+$`));
    const made = /chat\/(chat-[\w-]+)/.exec(page.url())![1];
    try {
      // The chat alone; the info, asked for beside it, has no second composer.
      await expect(page.locator("main.shell")).toHaveAttribute("data-pane", "chat");
      await page.locator(".space-title .place-views").getByRole("link", { name: "Project info", exact: true }).click();
      await expect(context.getByRole("region", { name: "Overview" })).toBeVisible();
      await expect(page.getByRole("textbox", { name: "New session" })).toHaveCount(0);
    } finally {
      await request.delete(`/api/chats/${made}`);
    }
  });

  test("full width: a deck with the window, the sidebar a click away over it, and one step back to the workpane", async ({ page }) => {
    // From the deck beside its chat: "full width" gives it the window, at its own address.
    await page.goto(`/#/projects/${PROJECT}/chat/${first}?open=${encodeURIComponent(`presentations:${PROJECT}:shell-deck`)}`);
    const preview = page.getByRole("complementary", { name: "Preview" });
    await preview.getByRole("link", { name: "Full width", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/presentations/shell-deck$`));
    const bar = page.getByRole("navigation", { name: "Full width" });
    await expect(bar).toContainText("Shell probe");
    await expect(bar).toContainText("Slides");
    const side = page.getByRole("region", { name: "Contents" });
    await expect(side).toBeHidden();
    // Its bar is the one at the top, after the logo.
    await expect(page.locator(".topbar .thing-bar")).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Presentation title" })).toHaveValue("Shell deck");
    // Widened beside its chat, the chat is beside it still — on the side it has in the workpane, before the deck.
    const panel = page.getByRole("region", { name: "Agent chat" });
    await expect(panel).toHaveAttribute("data-chat", first);
    await expect(panel.locator(".chat-thread")).toBeVisible();
    expect((await panel.boundingBox())!.x).toBeLessThan((await page.getByRole("region", { name: "Slides" }).first().boundingBox())!.x);

    // The page is in the same shell: its bar opens the sidebar over it, with the deck's row the current one.
    await bar.getByRole("button", { name: "Open the list" }).click();
    await expect(side).toBeVisible();
    await expect(page.locator(".place-name")).toBeVisible();
    await expect(side.locator(`.artifact-row[data-key='presentations:${PROJECT}:shell-deck']`)).toHaveAttribute("aria-current", "true");
    // Escape closes the drawer first and the deck keeps its width; the scrim closes it too.
    await page.locator("body").press("Escape");
    await expect(side).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/presentations/shell-deck$`));
    await bar.getByRole("button", { name: "Open the list" }).click();
    await page.getByRole("button", { name: "Close the list" }).click({ position: { x: 900, y: 300 } });
    await expect(side).toBeHidden();
    // However wide the window: full width is the window.
    await page.setViewportSize({ width: 1800, height: 900 });
    await expect(side).toBeHidden();
    await expect(page.locator(".topbar .thing-bar")).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 900 });

    // Narrowed again by the same button: the columns as they were — the chat, and the deck beside it.
    await bar.getByRole("link", { name: "Full width" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${first}\\?open=presentations`));
    await expect(preview.getByRole("heading", { level: 2, name: "Shell deck" })).toBeVisible();
    await expect(page.locator(".space-title .session-crumb")).toContainText("First talk");
    await expect(bar).toHaveCount(0);

    // Reached by its address from another place, narrowing leads to its project with the deck open; Escape is the same step.
    await page.goto("/#/");
    await expect(page.locator(".place-name")).toContainText("fixture");
    await page.goto(`/#/projects/${PROJECT}/presentations/shell-deck`);
    await expect(bar).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Presentation title" })).toHaveValue("Shell deck");
    // An open menu takes the key first: Escape closes it and the deck keeps its width; with nothing open it narrows.
    const slideMenu = page.getByRole("button", { name: "Slide", exact: true });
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

    // The close in the bar leaves the columns as they were, without the deck.
    await page.goto(`/#/projects/${PROJECT}/presentations/shell-deck`);
    await bar.getByRole("link", { name: "Close" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}$`));
    await expect(bar).toHaveCount(0);
    // A pick from the sidebar over the page goes there: a chat to the conversation, with no step back first.
    await page.goto(`/#/projects/${PROJECT}/presentations/shell-deck`);
    await bar.getByRole("button", { name: "Open the list" }).click();
    await side.locator(".artifact-row", { hasText: "Second talk" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${second}$`));
    await expect(bar).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Conversation" })).toBeVisible();
    await expect(side).toBeVisible();
  });

  test("the sidebar folds away for the chat and the thing; a narrow window keeps it in a drawer", async ({ page }) => {
    await page.goto(`/#/projects/${PROJECT}/chat/${first}`);
    const list = page.getByRole("region", { name: "Contents" });
    const switcher = page.locator(".place-name");
    await expect(list).toBeVisible();
    // One sidebar: the chat starts right after it, within the first quarter of the window.
    expect((await page.getByRole("region", { name: "Conversation" }).boundingBox())!.x).toBeLessThan(1440 / 4);

    // Folded: the workpane takes the window, and the browser remembers.
    await page.getByRole("button", { name: "Hide the sidebar" }).click();
    await expect(list).toBeHidden();
    await expect(page.getByRole("region", { name: "Conversation" })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("button", { name: "Show the sidebar" })).toHaveAttribute("aria-expanded", "false");
    await expect(list).toBeHidden();
    // The ways around went with the sidebar; the space's tile at the head still leads Home.
    await expect(page.locator(".side-nav")).toBeHidden();
    await expect(page.locator(".place-home")).toBeVisible();
    // What is folded away is one click off, in a drawer over the workpane; picking closes it.
    const drawer = page.getByRole("button", { name: "Open the list" });
    await drawer.click();
    await expect(list).toBeVisible();
    await list.locator(".artifact-row", { hasText: "Second talk" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${second}$`));
    await expect(list).toBeHidden();
    await page.getByRole("button", { name: "Show the sidebar" }).click();
    await expect(list).toBeVisible();
    await expect(drawer).toHaveCount(0);

    // Narrower: the sidebar is still a column and still folds; its Home button leads Home.
    await page.setViewportSize({ width: 1200, height: 800 });
    await expect(list).toBeVisible();
    await expect(page.getByRole("button", { name: "Hide the sidebar" })).toBeVisible();
    await goHome(page);
    await expect(page).toHaveURL(/#\/$/);
    await expect(switcher).toContainText("fixture");

    // Narrower still: the sidebar is in the drawer, and there is nothing left to fold.
    await page.setViewportSize({ width: 1000, height: 800 });
    await expect(list).toBeHidden();
    await expect(page.getByRole("button", { name: /(hide|show) the sidebar/ })).toHaveCount(0);
    await drawer.click();
    await expect(list).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(list).toBeHidden();

    // A phone: one column at a time, picked from the bar.
    await page.setViewportSize({ width: 390, height: 800 });
    const bar = page.getByRole("navigation", { name: "Sections" });
    await expect(page.getByRole("region", { name: "Conversation" })).toBeVisible();
    // The bar is the way to the list there: no drawer button beside the title. The ways around are in the list's column, as everywhere.
    await expect(drawer).toBeHidden();
    await expect(bar.getByRole("button", { name: "Places" })).toHaveCount(0);
    await expect(switcher).toBeVisible();
    await bar.getByRole("button", { name: "List" }).click();
    await expect(list).toBeVisible();
    await expect(page.getByRole("region", { name: "Conversation" })).toBeHidden();
  });
});
