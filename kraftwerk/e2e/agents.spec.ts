import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { goHome, navButton } from "./nav.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (): string => (JSON.parse(readFileSync(path.join(here, ".fixture.json"), "utf8")) as { root: string }).root;

/**
 * Where #/agents lands: on nothing but the create button while the workspace
 * has no agents, on the agent (its profile, since nobody has talked to it)
 * once one exists. No session is started, so no coding agent runs.
 */
test.describe("agents landing", () => {
  const SLUG = "landing-probe";
  test.afterAll(() => rmSync(path.join(fixture(), "agents", SLUG), { recursive: true, force: true }));

  test("empty workspace shows only the create button, an agent becomes the landing", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("kw-expert", "on"));
    await page.goto("/#/agents");
    await expect(page.getByRole("button", { name: /Create your first agent/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "Start chat" })).toHaveCount(0);

    const dir = path.join(fixture(), "agents", SLUG);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "agent.yml"), "name: Landing Probe\nemoji: 🧭\nharness: claude\n");
    await page.reload();
    await expect(page).toHaveURL(new RegExp(`#/agents/${SLUG}`));
    await expect(navButton(page, "agents")).toHaveAttribute("aria-current", "page");
  });
});

/**
 * A link from before channels went (an old notification's #/channels/<slug>) lands on the workspace's home, never on
 * an agent that happens to have the channel's name.
 */
test.describe("old channel links", () => {
  const SLUG = "crew";
  test.afterAll(() => rmSync(path.join(fixture(), "agents", SLUG), { recursive: true, force: true }));

  test("#/channels/<slug> lands on home, not the agent <slug>", async ({ page }) => {
    const dir = path.join(fixture(), "agents", SLUG);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "agent.yml"), "name: Crew\nemoji: 🧭\nharness: claude\n");
    await page.addInitScript(() => localStorage.setItem("kw-expert", "on"));
    await page.goto(`/#/channels/${SLUG}`);
    // Home: the space's own place, nothing open (its header carries the workspace's name, so the name is not the check).
    await expect(page.locator(".side-nav [data-nav='home']")).toHaveAttribute("aria-current", "page");
    await expect(page.locator(".place-name")).not.toHaveText(/Crew/);
    await expect(page.getByRole("heading", { name: "Crew" })).toHaveCount(0);
    await expect(navButton(page, "agents")).not.toHaveAttribute("aria-current", "page");
  });
});

/**
 * The "Ralv" entry (general chats): with no chats it shows the new-chat pane; once
 * chats exist it opens the most recent one, and /chats/new is the way to a
 * fresh pane. Chats are created over the API and never get a message, so
 * no coding agent runs.
 */
test.describe("general chats landing", () => {
  const ids: string[] = [];
  test.afterAll(async ({ request }) => {
    for (const id of ids) await request.delete(`/api/chats/${id}`);
  });

  test("the workspace's chats: Ralv's composer beside the list; an open chat is named in the title row, without tabs", async ({ page, request }) => {
    await page.goto("/#/agents/chats?kind=chats");
    // The workspace's chats are the workspace's list filtered: the sidebar has no button of their own for them, and Home is the current one here too.
    await expect(page.locator(".side-nav").getByRole("link", { name: "Chats", exact: true })).toHaveCount(0);
    await expect(navButton(page, "home")).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("textbox", { name: "New session" })).toHaveAttribute("placeholder", "New chat with Ralv");
    await expect(page.getByRole("button", { name: "Session with" })).toContainText("Ralv");

    const older = await request.post("/api/chats", { data: { agent: "claude", scope: { kind: "general" } } });
    ids.push(((await older.json()) as { id: string }).id);
    const newer = await request.post("/api/chats", { data: { agent: "claude", scope: { kind: "kraftwerk" } } });
    const latest = ((await newer.json()) as { id: string }).id;
    ids.push(latest);

    // The route stays on the composer; the list beside it has both, newest first, with Ralv.
    await page.reload();
    await expect(page).toHaveURL(/#\/agents\/chats\?kind=chats$/);
    const rows = page.getByRole("region", { name: "Contents" }).locator(".artifact-row");
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toHaveAttribute("data-key", `chats:${latest}`);
    await expect(rows.first()).toContainText("Ralv");
    // The places keep the kind the list is filtered to.
    await expect(navButton(page, "home")).toHaveAttribute("href", "#/?kind=chats");

    // A row opens the chat in the chat column; the list, filtered as it was, stays.
    await rows.first().click();
    await expect(page).toHaveURL(new RegExp(`#/agents/chats/${latest}\\?kind=chats$`));
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toHaveAttribute("aria-current", "true");
    await expect(page.locator(".session-tab")).toHaveCount(0);
    await expect(page.locator(".chat-head .session-crumb")).toContainText("New chat");
    // Home, by its button in the sidebar, leads back to it with nothing open; the list stays filtered.
    await goHome(page);
    await expect(page).toHaveURL(/#\/\?kind=chats$/);
  });

  test("a new Ralv chat runs on the harness and model picked in the expert line, from the choices the harness announces", async ({ page, request }) => {
    await page.addInitScript(() => localStorage.setItem("kw-expert", "on"));
    await page.goto("/#/agents/chats");
    const card = page.locator(".session-home");
    await card.getByRole("combobox", { name: "Harness" }).selectOption("codex");
    // The scripted agent stands in for every adapter; it announces Fast (current) and Smart.
    const model = card.getByRole("combobox", { name: "Model" });
    await expect(model.locator("option").first()).toHaveText("Model: default (Fast)");
    await model.selectOption("smart");
    await page.getByRole("textbox", { name: "New session" }).fill("which model are you on?");
    await page.getByRole("button", { name: "Start session" }).click();
    await expect(page).toHaveURL(/#\/agents\/chats\/chat-/);
    const id = /chats\/(chat-[^/?]+)/.exec(page.url())![1];
    ids.push(id);
    // Set before the first prompt: the first answer already comes from the picked model.
    await expect(page.getByText("Model: smart")).toBeVisible();
    const meta = ((await (await request.get(`/api/chats/${id}`)).json()) as { meta: { agent: string } }).meta;
    expect(meta.agent).toBe("codex");

    // Remembered for the next chat; pi's choices come from its own model list, its default is its own setting.
    await page.goto("/#/agents/chats");
    await expect(card.getByRole("combobox", { name: "Harness" })).toHaveValue("codex");
    await expect(card.getByRole("combobox", { name: "Model" })).toHaveValue("smart");
    await card.getByRole("combobox", { name: "Harness" }).selectOption("pi");
    await expect(card.getByRole("combobox", { name: "Model" }).locator("option").first()).toHaveText("Model: default");
    await expect(card.getByRole("combobox", { name: "Thinking" })).toContainText("xhigh");
    await card.getByRole("combobox", { name: "Harness" }).selectOption("claude");
    await expect(card.getByRole("combobox", { name: "Model" })).toHaveValue("");
  });

  test("the start field is one row; the expert line only in expert mode, with an agent's own harness fixed", async ({ page, request }) => {
    const slug = "line-scout";
    expect((await request.post("/api/agents", { data: { name: "Line Scout", emoji: "🔭", harness: "codex", system: "x" } })).ok()).toBeTruthy();
    try {
      // Off to begin with; the switch below stays switched across the reload.
      await page.addInitScript(() => localStorage.getItem("kw-expert") || localStorage.setItem("kw-expert", "off"));
      await page.goto("/#/agents/chats");
      const card = page.locator(".session-home");
      // Without expert mode: who and where, nothing about harnesses or models, and no hint text in the row.
      await expect(card.getByRole("button", { name: "Session with" })).toBeVisible();
      await expect(card.getByRole("group", { name: "Runs on" })).toHaveCount(0);
      await expect(card.getByRole("combobox", { name: "Harness" })).toHaveCount(0);
      await expect(card.getByText("Knows the workspace")).toHaveCount(0);
      await expect(card.getByRole("button", { name: "Start session" })).toHaveAttribute("title", /Knows the workspace/);

      // Expert mode adds the line; with an agent picked its harness is its own, not a choice.
      await page.evaluate(() => localStorage.setItem("kw-expert", "on"));
      await page.reload();
      await expect(card.getByRole("combobox", { name: "Harness" })).toBeVisible();
      await card.getByRole("button", { name: "Session with" }).click();
      await page.getByRole("menuitemradio", { name: /Line Scout/ }).click();
      const line = card.getByRole("group", { name: "Runs on" });
      await expect(line.getByRole("combobox", { name: "Harness" })).toHaveCount(0);
      await expect(line).toContainText("codex");
      await expect(line.getByRole("combobox", { name: "Model" })).toBeVisible();
    } finally {
      await request.delete(`/api/agents/${slug}`);
    }
  });

  test("a chat's model can be switched without expert mode; its context use stays expert's", async ({ page, request }) => {
    await page.addInitScript(() => localStorage.setItem("kw-expert", "off"));
    const id = ((await (await request.post("/api/chats", { data: { agent: "claude", scope: { kind: "kraftwerk" } } })).json()) as { id: string }).id;
    ids.push(id);
    await page.goto(`/#/agents/chats/${id}`);
    const chat = page.getByRole("region", { name: "Conversation" });
    const box = chat.getByRole("textbox").last();
    await box.fill("which model are you on?");
    await box.press("Enter");
    await expect(chat.getByText("Model: fast")).toBeVisible();
    // The agent announces its models once its session is up: the choice is in the composer's bottom line.
    const model = page.getByRole("combobox", { name: "Model" });
    await expect(model).toHaveValue("fast");
    await model.selectOption("smart");
    await expect(model).toHaveValue("smart");
    await box.fill("which model now?");
    await box.press("Enter");
    await expect(chat.getByText("Model: smart")).toBeVisible();
    await expect(page.getByText(/% ctx/)).toHaveCount(0);
  });

  test("a started chat goes on with another agent, which reads the conversation so far", async ({ page, request }) => {
    await page.addInitScript(() => localStorage.setItem("kw-expert", "off"));
    const id = ((await (await request.post("/api/chats", { data: { agent: "claude", scope: { kind: "kraftwerk" } } })).json()) as { id: string }).id;
    ids.push(id);
    await page.goto(`/#/agents/chats/${id}`);
    const chat = page.getByRole("region", { name: "Conversation" });
    const box = chat.getByRole("textbox").last();
    await box.fill("remember the word pelican");
    await box.press("Enter");
    await expect(chat.getByText("noted", { exact: true })).toBeVisible();
    // Every harness, in the composer's bottom line, without expert mode.
    const agent = page.getByRole("combobox", { name: "Agent" });
    await expect(agent).toHaveValue("claude");
    await expect(agent.locator("option")).toHaveText(["claude", "codex", "antigravity", "pi"]);
    await agent.selectOption("codex");
    await expect(chat.getByText("now on codex")).toBeVisible();
    await expect(agent).toHaveValue("codex");
    // The new agent's models are there before it answers.
    await expect(page.getByRole("combobox", { name: "Model" })).toBeVisible();
    await box.fill("what did we talk about?");
    await box.press("Enter");
    await expect(chat.getByText("earlier: remember the word pelican")).toBeVisible();
  });

  test("project chats are listed too and open in their project", async ({ page, request }) => {
    const PROJECT = "chats-probe";
    expect((await request.put("/api/settings", { data: { projects: { enabled: true } } })).ok()).toBeTruthy();
    expect((await request.post("/api/projects", { data: { title: "Chats probe", slug: PROJECT } })).status()).toBe(201);
    try {
      const r = await request.post("/api/chats", { data: { agent: "claude", scope: { kind: "project", slug: PROJECT } } });
      const id = ((await r.json()) as { id: string }).id;
      ids.push(id);

      await page.goto("/#/agents/chats");
      const row = page.locator(`.artifact-row[data-key='chats:${id}']`);
      await expect(row).toContainText("📁 Chats probe");
      await expect(row).toContainText("Assistant");
      await row.click();
      // The chat opens in its project (its route, Projects the current button), and the list stays the workspace's, the project's rows marked.
      await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/chat/${id}(\\?kind=chats)?$`));
      await expect(navButton(page, "projects")).toHaveAttribute("aria-current", "page");
      const ctx = page.locator(".list-context");
      await expect(ctx).toContainText("📁 Chats probe");
      await expect(page.locator(`[data-context] .artifact-row[data-key='chats:${id}']`)).toBeVisible();

      // In the project itself too; its line narrows the list to it and back.
      await page.goto(`/#/projects/${PROJECT}`);
      // Entering a project is to start work there: its composer has the cursor.
      await expect(page.getByRole("textbox", { name: "New session" })).toBeFocused();
      await expect(ctx).toHaveAttribute("aria-pressed", "false");
      await ctx.click();
      await expect(ctx).toHaveAttribute("aria-pressed", "true");
      await expect(page.locator(`.artifact-row[data-key='chats:${id}']`)).toBeVisible();
      await expect(page.locator("[data-context]")).toHaveCount(0);
      await ctx.click();
      await expect(ctx).toHaveAttribute("aria-pressed", "false");
    } finally {
      await request.delete(`/api/projects/${PROJECT}`);
      await request.put("/api/settings", { data: { projects: { enabled: false } } });
    }
  });
});

/**
 * Vibeables linked to an agent, like knowledge: the profile row saves the
 * link into agent.yml, and a session with the agent shows the linked app in
 * the context column. The agent and app come over the API; no session gets
 * a message, so no coding agent runs.
 */
test.describe("agent vibeables", () => {
  const SLUG = "vibe-owner";
  const APP = "owned-app";

  test.beforeAll(async ({ request }) => {
    await request.put("/api/settings", { data: { vibeables: { enabled: true } } });
    expect((await request.post("/api/vibeables", { data: { name: APP } })).status()).toBe(201);
    const a = await request.post("/api/agents", { data: { name: "Vibe Owner", emoji: "🧱", harness: "claude", system: "build the app" } });
    expect(a.ok()).toBe(true);
  });
  test.afterAll(async ({ request }) => {
    await request.delete(`/api/agents/${SLUG}`);
    await request.delete(`/api/vibeables/${APP}`);
    await request.put("/api/settings", { data: { vibeables: { enabled: false } } });
  });

  test("the profile links an app into agent.yml and the agent's context column lists it", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("kw-expert", "on"));
    await page.goto(`/#/agents/${SLUG}/info`);
    const row = page.locator(".agent-view [data-link-kind=vibeables]");
    await expect(row).toContainText("None linked");
    await row.getByRole("button", { name: "Edit" }).click();
    // A tick saves right away; "done" (busy until it is stored) closes the checklist.
    await row.getByRole("checkbox", { name: new RegExp(APP) }).check();
    await row.getByRole("button", { name: "Done" }).click();
    await expect(row.locator(`a[href='#/vibeables/${APP}']`)).toBeVisible();
    expect(readFileSync(path.join(fixture(), "agents", SLUG, "agent.yml"), "utf8")).toMatch(new RegExp(`^vibeables:\\n  - ${APP}$`, "m"));

    await page.goto(`/#/agents/${SLUG}/chat/new`);
    // The list is the workspace's; narrowed to the agent (the line above it), what the agent is linked to is in it.
    await page.locator(".list-context").click();
    const linked = page.locator(".artifact-row[data-artifact='vibeables']", { hasText: APP });
    await expect(linked).toBeVisible();

    // Unlink in the modal over the chat: the column follows as soon as the modal closes, not on its next tick.
    await page.evaluate((slug) => (window.location.hash = `/agents/${slug}/info`), SLUG);
    const modalRow = page.locator(".edit-modal [data-link-kind=vibeables]");
    await modalRow.getByRole("button", { name: "Edit" }).click();
    await modalRow.getByRole("checkbox", { name: new RegExp(APP) }).uncheck();
    await modalRow.getByRole("button", { name: "Done" }).click();
    await expect(modalRow).toContainText("None linked");
    await page.getByRole("button", { name: "Close" }).click();
    await expect(page.locator(".edit-modal")).toHaveCount(0);
    // The list follows.
    await expect(linked).toHaveCount(0);
  });
});
