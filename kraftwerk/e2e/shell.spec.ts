import { expect, test } from "@playwright/test";
import { agents, closeMenu, goHome, inContext, kinds, navButton, placeStart, showOnly, artifacts } from "./nav.js";

/**
 * The shell: one sidebar — the place you are in at its head (which opens
 * the places), and under it what the place holds (the list) — and the
 * workpane, which shows what was opened: a chat alone, or a thing on its
 * page with its chat beside it — the one it was opened from, else the one
 * that works on it. Neither replaces the list. The place's info is its name in the
 * title row, its files the last button of the sidebar.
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

  test("a chat is alone, a thing has its own chat beside it: linked, it brings it; taken off, it does not", async ({ page, request }) => {
    await page.goto(`/#/projects/${PROJECT}`);
    const list = page.getByRole("region", { name: "Contents" });
    const chat = page.getByRole("region", { name: "Conversation" });
    const panel = page.getByRole("region", { name: "Agent chat" });
    const rows = list.locator(".artifact-row");
    const context = page.getByRole("complementary", { name: "Context" });
    const crumb = page.locator(".chat-head .session-crumb");
    const bar = page.locator(".thing-bar");
    const back = page.locator(".thing-back");
    const close = page.locator(".thing-close");
    const deck = list.locator(`.artifact-row[data-key='presentations:${PROJECT}:shell-deck']`);
    const shell = page.locator("main.shell");
    const PANEL = ".chat-panel-head";
    const KEY = `presentations:${PROJECT}:shell-deck`;
    const DECK = `#/projects/${PROJECT}/presentations/shell-deck`;
    // What the chat has in context: one button at the end of its head, and under it a row per thing.
    const button = page.locator(".chat-head .in-context");
    const linked = async (): Promise<string[]> => ((await (await request.get(`/api/chats/${first}`)).json()) as { meta: { things?: string[] } }).meta.things ?? [];

    // Nothing open: the place's head and its info, which takes the workpane.
    await expect(page.locator(".ctx .pane-head").getByRole("heading", { level: 2, name: "Shell probe" })).toBeVisible();
    await expect(context.getByRole("region", { name: "Overview" })).toBeVisible();
    await expect(shell).toHaveAttribute("data-pane", "place");
    await expect(chat).toHaveCount(0);
    // The list is the workspace's; narrowed to the project by the line above it, it holds the project's three.
    await list.locator(".list-context").click();
    await expect(rows).toHaveCount(3);

    // A chat is opened: the chat alone, nothing linked to it — no button. The list is still the list.
    await rows.filter({ hasText: "First talk" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${first}$`));
    await expect(shell).toHaveAttribute("data-pane", "chat");
    await expect(crumb).toContainText("First talk");
    await expect(context).toBeHidden();
    await expect(button).toHaveCount(0);
    await expect(rows).toHaveCount(3);

    // The deck's row leads to its page: no chat works on it yet, so the panel is a composer — not the chat that happened to be open.
    await deck.click();
    await expect(page).toHaveURL(new RegExp(`${DECK}$`));
    await expect(shell).toHaveAttribute("data-pane", "page");
    await expect(bar.getByRole("heading", { level: 2, name: "Shell deck" })).toBeVisible();
    await expect(deck).toHaveAttribute("aria-current", "true");
    await expect(rows).toHaveCount(3);
    await expect(panel).toBeVisible();
    await expect(panel).not.toHaveAttribute("data-chat");
    // No chat beside it: nothing to close it to.
    await expect(close).toHaveCount(0);
    await back.click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${first}$`));

    // Opened from the chat it brings the chat along: a look, until the pin in the list links it — kept by the server.
    await page.goto(`/${DECK}?chat=${first}`);
    await expect(panel).toHaveAttribute("data-chat", first);
    await expect(page.locator(`${PANEL} .in-context`)).toHaveAttribute("data-count", "0");
    const looking = (await inContext(page, PANEL)).locator(`[data-thing='${KEY}']`);
    await expect(looking).toHaveAttribute("data-looking", "");
    await looking.locator(".thing-link").click();
    await expect(page.locator(`${PANEL} .in-context`)).toHaveAttribute("data-count", "1");
    await expect.poll(linked).toEqual([KEY]);
    await page.keyboard.press("Escape");
    // Closed, that chat is alone and counts it.
    await close.click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${first}$`));
    await expect(button).toHaveAttribute("data-count", "1");

    // From now on it is the deck's chat, wherever the deck is opened — also while another one is open.
    await rows.filter({ hasText: "Second talk" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${second}$`));
    await expect(button).toHaveCount(0);
    await deck.click();
    await expect(page).toHaveURL(new RegExp(`${DECK}$`));
    await expect(panel).toHaveAttribute("data-chat", first);
    // Not brought along, it is not where back leads: that is where the deck was opened.
    await back.click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${second}$`));
    // Closing the deck leaves the chat that shows beside it.
    await deck.click();
    await expect(panel).toHaveAttribute("data-chat", first);
    await close.click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${first}$`));

    // The row's × takes the deck off the chat: nothing is in its context, and the deck is without a chat.
    await rows.filter({ hasText: "First talk" }).click();
    await expect(crumb).toContainText("First talk");
    await (await inContext(page)).getByRole("button", { name: "Take Shell deck off this chat" }).click();
    await expect(button).toHaveCount(0);
    await expect.poll(linked).toEqual([]);
    await deck.click();
    await expect(panel).toBeVisible();
    await expect(panel).not.toHaveAttribute("data-chat");

    // A chat started there works on it: the page stays, and the new chat is linked to it.
    await panel.getByRole("textbox").fill("tighten the titles");
    await panel.getByRole("textbox").press("Enter");
    await expect(panel).toHaveAttribute("data-chat", /^chat-/);
    await expect(page).toHaveURL(new RegExp(`${DECK}$`));
    const made = (await panel.getAttribute("data-chat"))!;
    try {
      await expect(page.locator(`${PANEL} .in-context`)).toHaveAttribute("data-count", "1");
      await page.goto(`/#/projects/${PROJECT}`);
      await deck.click();
      await expect(panel).toHaveAttribute("data-chat", made);
    } finally {
      // Its agent asks before it goes on: stopped first, or the turn it ends writes the deleted chat once more.
      await expect.poll(async () => JSON.stringify(await (await request.get("/api/attention")).json())).toContain(made);
      await request.post(`/api/chats/${made}/cancel`);
      await expect.poll(async () => ((await (await request.get("/api/chats")).json()) as { chats: { id: string; busy?: boolean }[] }).chats.find((c) => c.id === made)?.busy ?? false).toBe(false);
      await request.delete(`/api/chats/${made}`);
    }
  });

  test("the title row has no tabs: the place's files are the sidebar's last button, its info is its name, and a chat has the workpane to itself", async ({ page }) => {
    await page.goto(`/#/projects/${PROJECT}/chat/${first}`);
    const chat = page.getByRole("region", { name: "Conversation" });
    const context = page.getByRole("complementary", { name: "Context" });
    const shell = page.locator("main.shell");
    const files = navButton(page, "files");
    const crumb = page.locator(".chat-head .session-crumb");
    // A chat is open: the chat alone, and nothing in the title row to switch it away.
    await expect(shell).toHaveAttribute("data-pane", "chat");
    await expect(crumb).toContainText("First talk");
    await expect(context).toBeHidden();
    await expect(page.locator(".space-title").getByRole("navigation")).toHaveCount(0);

    // The files: the last of the sidebar's buttons. They take the workpane; no chat beside them.
    await expect(page.locator(".side-nav [data-nav]").last()).toHaveAttribute("data-nav", "files");
    await files.click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}\\?view=files$`));
    await expect(files).toHaveAttribute("aria-current", "page");
    await expect(navButton(page, "projects")).not.toHaveAttribute("aria-current", "page");
    await expect(shell).toHaveAttribute("data-pane", "place");
    await expect(context.getByRole("region", { name: "Files" })).toBeVisible();
    await expect(context.getByRole("tab")).toHaveCount(0);
    await expect(chat).toHaveCount(0);

    // A row of the list leaves the files for the chat.
    await page.locator(".artifact-row", { hasText: "Second talk" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${second}$`));
    await expect(crumb).toContainText("Second talk");
    await expect(files).not.toHaveAttribute("aria-current", "page");
    await expect(navButton(page, "projects")).toHaveAttribute("aria-current", "page");

    // The place's name is its info: nothing open, no chat and nothing in context. "New chat" in its head is a composer, alone.
    await placeStart(page);
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}$`));
    await expect(shell).toHaveAttribute("data-pane", "place");
    await expect(context.getByRole("region", { name: "Overview" })).toBeVisible();
    await expect(chat).toHaveCount(0);
    await expect(page.locator(".chat-head .in-context")).toHaveCount(0);
    await page.locator(".space-title .place-new-chat").click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/new$`));
    await expect(shell).toHaveAttribute("data-pane", "chat");
    await expect(chat.getByRole("textbox", { name: "New session" })).toBeVisible();
    await expect(context).toBeHidden();

    // Home has its files the same way: the workspace's.
    await goHome(page);
    await files.click();
    await expect(page).toHaveURL(/#\/\?view=files$/);
    await expect(context.getByRole("region", { name: "Files" })).toBeVisible();
    await expect(navButton(page, "home")).not.toHaveAttribute("aria-current", "page");
  });

  test("the workspace is a place too: Home is its overview with Ralv's composer at its head, and the first of the sidebar's buttons", async ({ page }) => {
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
    // The ways around this space are seven buttons, in this order, and the place's files after them; the name above them is not a menu.
    await expect(page.locator(".side-nav a")).toHaveText([/Home/, /Projects/, /Agents/, /Workflows/, /Routines/, /Skills/, /Artifacts/, /Files/]);
    await expect(page.locator(".place-name")).not.toHaveAttribute("aria-haspopup", "menu");
    // The workspaces — this one, the others to switch to — are under the K, with the theme.
    await expect(page.locator(".space-title .space-menu, .side-nav .space-menu")).toHaveCount(0);
    await page.locator(".topbar .pulse").click();
    const menu = page.locator(".pulse-panel");
    await expect(menu.getByRole("group", { name: "This workspace" }).locator("[aria-current='true']")).toContainText("fixture");
    await expect(menu.getByRole("menuitem", { name: "All workspaces" })).toBeVisible();
    await expect(menu.getByRole("button", { name: "Day / night" })).toBeVisible();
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
    await expect(context).not.toContainText(/(?<!get )done today|nothing waiting|nothing is waiting/i);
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
    await expect(page.locator(".ctx .pane-head").getByRole("heading", { name: "Agents" })).toBeVisible();
    await expect(list).toBeVisible();

    // What was made opens in the main content too, one list with the kinds as filters, the projects' included: each row says its kind and its project.
    const made = await artifacts(page);
    await expect(page).toHaveURL(/#\/\?view=artifacts$/);
    await expect(navButton(page, "artifacts")).toHaveAttribute("aria-current", "page");
    await expect(navButton(page, "home")).not.toHaveAttribute("aria-current", "page");
    await expect(page.locator(".ctx .pane-head").getByRole("heading", { name: "Artifacts" })).toBeVisible();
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
    // What adds one is at the end of the pane's head.
    await expect(page.locator(".ctx .pane-head").getByRole("link", { name: "New slides" })).toHaveAttribute("href", "#/presentations/new");
    // A row leads to the thing's page, as a row of the list does.
    await deckRow.click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/presentations/shell-deck$`));
    await expect(page.locator(".thing-bar").getByRole("heading", { level: 2, name: "Shell deck" })).toBeVisible();
    await goHome(page);
    await expect(page).toHaveURL(/#\/$/);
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
      // The chat alone; the info, asked for by its address while the chat is open, has no second composer.
      await expect(page.locator("main.shell")).toHaveAttribute("data-pane", "chat");
      await page.goto(`/#/projects/${PROJECT}/chat/${made}?view=overview`);
      await expect(context.getByRole("region", { name: "Overview" })).toBeVisible();
      await expect(page.getByRole("textbox", { name: "New session" })).toHaveCount(0);
    } finally {
      await request.delete(`/api/chats/${made}`);
    }
  });

  test("a deck's page: in the workpane with the sidebar beside it, the chat before it, and one step back", async ({ page }) => {
    // An older link to the deck beside a chat leads to its page, with that chat.
    await page.goto(`/#/projects/${PROJECT}/chat/${first}?open=${encodeURIComponent(`presentations:${PROJECT}:shell-deck`)}`);
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/presentations/shell-deck\\?chat=${first}$`));
    const bar = page.locator(".thing-bar");
    await expect(bar).toContainText("Shell probe");
    await expect(page.getByRole("textbox", { name: "Presentation title" })).toHaveValue("Shell deck");
    const side = page.getByRole("region", { name: "Contents" });
    const panel = page.getByRole("region", { name: "Agent chat" });
    await expect(side).toBeVisible();
    await expect(page.locator(".place-name")).toBeVisible();
    await expect(side.locator(`.artifact-row[data-key='presentations:${PROJECT}:shell-deck']`)).toHaveAttribute("aria-current", "true");
    // Left to right: the sidebar, the chat, the deck.
    await expect(panel).toHaveAttribute("data-chat", first);
    await expect(panel.locator(".chat-thread")).toBeVisible();
    const x = async (el: typeof panel) => (await el.boundingBox())!.x;
    expect(await x(side)).toBeLessThan(await x(panel));
    expect(await x(panel)).toBeLessThan(await x(page.locator(".focus-main")));
    // Each has a head of its own, side by side: the deck's, with what closes it, is over the deck alone.
    const [chatBox, barBox] = [(await panel.boundingBox())!, (await bar.boundingBox())!];
    expect(barBox.x).toBeGreaterThanOrEqual(chatBox.x + chatBox.width - 1);
    expect(Math.abs(barBox.y - chatBox.y)).toBeLessThan(2);

    // Closed: the chat it came with, alone.
    await bar.locator(".thing-close").click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${first}$`));
    await expect(page.locator(".chat-head .session-crumb")).toContainText("First talk");
    await expect(bar).toHaveCount(0);

    // Escape is the same step, but an open menu takes the key first.
    await page.goto(`/#/projects/${PROJECT}`);
    await expect(page.locator(".ctx .pane-head").getByRole("heading", { level: 2, name: "Shell probe" })).toBeVisible();
    await page.goto(`/#/projects/${PROJECT}/presentations/shell-deck`);
    await expect(page.getByRole("textbox", { name: "Presentation title" })).toHaveValue("Shell deck");
    const slideMenu = page.getByRole("button", { name: "Slide", exact: true });
    await slideMenu.click();
    await expect(slideMenu).toHaveAttribute("aria-expanded", "true");
    await page.locator("body").press("Escape");
    await expect(slideMenu).toHaveAttribute("aria-expanded", "false");
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/presentations/shell-deck$`));
    await page.locator("body").press("Escape");
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}$`));
    await expect(bar).toHaveCount(0);

    // A pick from the sidebar goes there, with no step back first.
    await page.goto(`/#/projects/${PROJECT}/presentations/shell-deck`);
    await expect(bar).toBeVisible();
    await side.locator(".artifact-row", { hasText: "Second talk" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${second}$`));
    await expect(bar).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Conversation" })).toBeVisible();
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
    // The ways around went with the sidebar; the workspace's name in the bar leads Home.
    await expect(page.locator(".side-nav")).toBeHidden();
    await expect(page.locator(".topbar .place-name")).toHaveAttribute("href", "#/");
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
