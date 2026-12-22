import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { showOnly } from "./nav.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (): string => (JSON.parse(readFileSync(path.join(here, ".fixture.json"), "utf8")) as { root: string }).root;

const chatIds = async (request: APIRequestContext): Promise<string[]> => ((await (await request.get("/api/chats")).json()) as { chats: { id: string }[] }).chats.map((c) => c.id);

/**
 * Full width is one layout for every kind of thing: the thing's own page is
 * the thing with the window to itself, the chat about it beside it, and the
 * bar above that leads back to the workpane. A kind's bare address is a
 * list, never a thing. (An app's and a deck's own tests are in
 * vibeables.spec.ts and presentations.spec.ts.)
 */
test.describe("full width", () => {
  const SKILL = "focus-probe";
  const BUNDLE = "focus-probe";
  const WF = "focus-flow";
  const RUN = "2025-11-01-1000-00-focus-flow";
  let before: string[] = [];

  test.beforeAll(async ({ request }) => {
    const dir = path.join(fixture(), "skills", SKILL);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "SKILL.md"), "---\nname: focus-probe\ndescription: probes focus mode\n---\n# Focus probe\n");
    expect((await request.post("/api/knowledge", { data: { name: BUNDLE } })).ok()).toBeTruthy();
    mkdirSync(path.join(fixture(), "workflows", WF), { recursive: true });
    writeFileSync(path.join(fixture(), "workflows", WF, "workflow.yml"), `name: ${WF}\ndescription: here to be focused on\nsteps:\n  - name: go\n    run: echo go\n`);
    const run = path.join(fixture(), "output", "runs", RUN);
    mkdirSync(run, { recursive: true });
    writeFileSync(
      path.join(run, "trace.jsonl"),
      [
        { event: "run_start", ts: "2025-11-01T10:00:00Z", workflow: WF, request: "a focused run", steps: [{ name: "go", kind: "script" }] },
        { event: "phase_start", ts: "2025-11-01T10:00:00Z", phase: "go", kind: "script" },
        { event: "phase_end", ts: "2025-11-01T10:00:01Z", phase: "go", status: "ok", stats: { durationMs: 1000, attempts: 1 } },
        { event: "run_summary", ts: "2025-11-01T10:00:01Z", total: { durationMs: 1000 } },
      ].map((e) => JSON.stringify(e)).join("\n") + "\n",
    );
    before = await chatIds(request);
  });
  test.afterAll(async ({ request }) => {
    // A chat left behind would be what #/agents/chats opens in the specs after this one.
    for (const id of await chatIds(request)) if (!before.includes(id)) await request.delete(`/api/chats/${id}`);
    rmSync(path.join(fixture(), "skills", SKILL), { recursive: true, force: true });
    rmSync(path.join(fixture(), "knowledge", BUNDLE), { recursive: true, force: true });
    rmSync(path.join(fixture(), "workflows", WF), { recursive: true, force: true });
    rmSync(path.join(fixture(), "output", "runs", RUN), { recursive: true, force: true });
  });

  test("a workflow's page is it at full width: its view alone, a chat about it started beside it, the bar and Escape lead back", async ({ page }) => {
    await page.goto(`/#/?kind=workflows&open=${encodeURIComponent(`workflows:${WF}`)}`);
    const preview = page.getByRole("complementary", { name: "Preview" });
    // "full width" is the one way to more room: there is no "open".
    await expect(preview.getByRole("link", { name: "Open", exact: true })).toHaveCount(0);
    await preview.getByRole("link", { name: "Full width", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`#/workflows/${WF}$`));

    const bar = page.getByRole("navigation", { name: "Full width" });
    await expect(bar).toContainText(WF);
    await expect(bar).toContainText("Workflow");
    // One thing: no list of its siblings beside it, no settings navigation above it.
    await expect(page.locator(".shell-global .runs-side")).toHaveCount(0);
    await expect(page.locator(".settings-nav")).toHaveCount(0);
    const thing = page.getByRole("region", { name: `Workflow ${WF}` });
    await expect(thing.locator("h1")).toHaveText(WF);
    await expect(thing.locator(".run-panel")).toBeVisible();

    // Widened while it was alone, it is alone: the width changed and nothing else. "chat" in the bar brings the chat panel:
    // a composer until there is a chat; the chat starts in place and is told what it is about.
    const chat = page.getByRole("region", { name: "Agent chat" });
    const toggle = bar.getByRole("button", { name: "Chat", exact: true });
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect(chat).toHaveCount(0);
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await chat.getByRole("textbox", { name: "What to do with it" }).fill("add a review step");
    await chat.getByRole("button", { name: "Start chat" }).click();
    await expect(chat.locator(".chat-thread")).toContainText(`This chat is about the workflow "${WF}"`);
    await expect(chat.locator(".chat-thread")).toContainText("add a review step");
    await expect(page).toHaveURL(new RegExp(`#/workflows/${WF}$`));
    // The workflow's tabs stay on the page, the chat stays beside them.
    await thing.getByRole("tab", { name: "Details" }).click();
    await expect(page).toHaveURL(new RegExp(`#/workflows/${WF}/details$`));
    await expect(chat.locator(".chat-thread")).toContainText("add a review step");

    // They belong together from now on: a reload brings the chat back.
    await page.reload();
    await expect(chat.locator(".chat-thread")).toContainText("add a review step");

    // The same conversation in both layouts: "full width" in the bar lands on that chat with the workflow beside it, linked to it, and "full width" leads back to it.
    await bar.getByRole("link", { name: "Full width" }).click();
    await expect(page).toHaveURL(new RegExp(`#/agents/chats/chat-[\\w-]+\\?open=workflows%3A${WF}$`));
    // The workflow is in front, as it was; the chat is the tab beside its own.
    const talk = page.getByRole("region", { name: "Conversation" });
    const tabs = page.locator(".space-title .place-views");
    await expect(tabs.locator(`[data-thing='workflows:${WF}']`).getByRole("link")).toHaveAttribute("aria-current", "true");
    await expect(preview.getByRole("heading", { level: 2, name: WF })).toBeVisible();
    await tabs.locator("[data-tab='chat']").click();
    await expect(talk).toContainText("add a review step");
    await tabs.locator(`[data-thing='workflows:${WF}']`).getByRole("link").click();
    await expect(preview.getByRole("heading", { level: 2, name: WF })).toBeVisible();
    await preview.getByRole("link", { name: "Full width", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`#/workflows/${WF}$`));
    await expect(chat.locator(".chat-thread")).toContainText("add a review step");
    // "new chat" starts over.
    await chat.getByRole("button", { name: "New chat" }).click();
    await expect(chat.getByRole("textbox", { name: "What to do with it" })).toBeVisible();

    // Hidden, the thing takes the width; that is remembered for workflows, not for every kind.
    await toggle.click();
    await expect(chat).toHaveCount(0);
    await page.reload();
    await expect(thing.locator("h1")).toHaveText(WF);
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect(chat).toHaveCount(0);
    await page.goto(`/#/skills/${SKILL}`);
    await expect(page.getByRole("region", { name: "Agent chat" })).toBeVisible();

    // Exit, or Escape: back to the columns with the thing in the workpane.
    await page.goto(`/#/workflows/${WF}`);
    await expect(thing.locator("h1")).toHaveText(WF);
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(new RegExp(`open=workflows%3A${WF}$`));
    await expect(preview.getByRole("heading", { level: 2, name: WF })).toBeVisible();
    // The workflow's row (the filter shows the workflows in the list) opens it with the chat about it: the workflow in front, the chat its tab.
    await showOnly(page, "workflows");
    await page.locator(`.artifact-row[data-key='workflows:${WF}']`).click();
    await expect(page).toHaveURL(new RegExp(`#/agents/chats/chat-[\\w-]+\\?.*open=workflows%3A${WF}`));
    await expect(preview.getByRole("heading", { level: 2, name: WF })).toBeVisible();
    await page.locator(".space-title .place-views [data-tab='chat']").click();
    await expect(page.getByRole("region", { name: "Conversation" })).toContainText("add a review step");
  });

  test("a page's own chat window is the panel's composer at full width: a bundle's \"ask\", a skill's \"use this skill\"", async ({ page }) => {
    // In the workpane the bundle's "ask this bundle" is part of the bundle's view.
    await page.goto(`/#/?kind=knowledge&open=${encodeURIComponent(`knowledge:${BUNDLE}`)}`);
    const preview = page.getByRole("complementary", { name: "Preview" });
    await expect(preview.getByRole("region", { name: "Ask this bundle" })).toBeVisible();
    await preview.getByRole("link", { name: "Full width", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`#/knowledge/${BUNDLE}$`));

    // Widened alone, it is where it was: in the bundle's view. With the chat panel up it is the panel's composer, and nowhere else on the page.
    const bundle = page.getByRole("region", { name: `Knowledge bundle ${BUNDLE}` });
    const chat = page.getByRole("region", { name: "Agent chat" });
    await expect(bundle.getByRole("heading", { name: BUNDLE })).toBeVisible();
    await expect(page.locator(".shell-global .runs-side")).toHaveCount(0);
    await expect(chat).toHaveCount(0);
    await expect(bundle.getByRole("region", { name: "Ask this bundle" })).toBeVisible();
    await page.getByRole("navigation", { name: "Full width" }).getByRole("button", { name: "Chat", exact: true }).click();
    const ask = chat.getByRole("region", { name: "Ask this bundle" });
    await expect(ask).toBeVisible();
    await expect(bundle.getByRole("region", { name: "Ask this bundle" })).toHaveCount(0);
    await ask.getByLabel("What to ask or change in the bundle").fill("what is in here");
    await ask.getByRole("button", { name: "Curate in chat" }).click();
    // The bundle's chat opens in the panel; the page stays.
    await expect(chat.locator(".chat-thread")).toContainText("what is in here");
    await expect(page).toHaveURL(new RegExp(`#/knowledge/${BUNDLE}$`));
    await page.reload();
    await expect(chat.locator(".chat-thread")).toContainText("what is in here");

    // A skill: its "use this skill" window is the composer, and the chat it starts is the skill's from then on.
    await page.goto(`/#/skills/${SKILL}`);
    await expect(page.getByRole("navigation", { name: "Full width" })).toContainText("Skill");
    const run = chat.getByRole("region", { name: "Use this skill" });
    await expect(run.locator("code")).toHaveText(`/${SKILL}`);
    await run.getByLabel("What to do with the skill").fill("probe it");
    await run.getByRole("button", { name: "Send to a new chat" }).click();
    await expect(chat.locator(".chat-thread")).toContainText(`/${SKILL} probe it`);
    await expect(page).toHaveURL(new RegExp(`#/skills/${SKILL}$`));
    await page.reload();
    await expect(chat.locator(".chat-thread")).toContainText(`/${SKILL} probe it`);
  });

  test("one way to open a thing: its address opens it in the workpane from the columns; from a thing at full width the next one has the full width too", async ({ page }) => {
    // A link that is not the app's own (typed, pasted, a bookmark) is the address itself: the thing at full width.
    await page.goto("/#/?kind=skills");
    await page.evaluate((to) => {
      const a = document.createElement("a");
      a.href = to;
      a.textContent = "a typed link";
      document.body.append(a);
    }, `#/knowledge/${BUNDLE}`);
    await page.getByRole("link", { name: "a typed link" }).click();
    const bar = page.getByRole("navigation", { name: "Full width" });
    await expect(bar).toContainText("Knowledge bundle");
    // The sidebar is over the page from its bar, as the columns left it; a thing picked there has the full width too.
    await bar.getByRole("button", { name: "Open the list" }).click();
    const side = page.getByRole("region", { name: "Contents" });
    await side.locator(`.artifact-row[data-key='skills:${SKILL}']`).click();
    await expect(page).toHaveURL(new RegExp(`#/skills/${SKILL}$`));
    await expect(bar).toContainText("Skill");
    await expect(side).toBeHidden();
    // Closed, the columns are as they were; a row there opens its thing in the workpane, and so does the search.
    await bar.getByRole("link", { name: "Close" }).click();
    await expect(bar).toHaveCount(0);
    await side.locator(`.artifact-row[data-key='skills:${SKILL}']`).click();
    const preview = page.getByRole("complementary", { name: "Preview" });
    await expect(preview).toHaveAttribute("data-open", `skills:${SKILL}`);
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByRole("textbox", { name: "Search" }).fill(WF);
    await page.getByRole("dialog", { name: /Jump to/ }).getByRole("option", { name: new RegExp(WF) }).first().click();
    await expect(preview).toHaveAttribute("data-open", `workflows:${WF}`);
    await expect(bar).toHaveCount(0);
  });

  test("a run has a page of its own too, a board is a place with the rail beside it; a kind's bare address is a list, never a thing", async ({ page, request }) => {
    await page.goto(`/#/runs/${RUN}`);
    const bar = page.getByRole("navigation", { name: "Full width" });
    await expect(bar).toContainText("Workflow run");
    const run = page.getByRole("region", { name: `Workflow run ${RUN}` });
    await expect(run.locator("header [data-ui=status]")).toHaveText("ok");
    await expect(page.locator(".shell-global .runs-side")).toHaveCount(0);
    // The chat about the run is the panel: the page has no "discuss" of its own.
    await expect(run.getByRole("button", { name: /Discuss/ })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Agent chat" }).getByRole("textbox", { name: "What to do with it" })).toBeVisible();
    // Exit leads to the columns with the run in the workpane.
    await bar.getByRole("link", { name: "Full width" }).click();
    await expect(page).toHaveURL(new RegExp(`open=runs%3A${RUN}$`));

    // Boards are a feature that is off until settings turn it on.
    await request.put("/api/settings", { data: { boards: { enabled: true } } });
    try {
      expect((await request.post("/api/boards", { data: { title: "Focus desk", slug: "focus-desk" } })).status()).toBe(201);
      // A board has no page of its own: it has the workpane, and the sidebar stays beside its columns.
      await page.goto("/#/boards/focus-desk");
      await expect(bar).toHaveCount(0);
      await expect(page.getByRole("region", { name: "Board Focus desk" }).getByRole("heading", { name: "Focus desk" })).toBeVisible();
      await expect(page.getByRole("region", { name: "Contents" })).toBeVisible();
      await expect(page.locator(".place-name")).toBeVisible();
      // The chat about the board is asked for: a board is looked at first.
      await expect(page.getByRole("region", { name: "Agent chat" })).toHaveCount(0);
      await page.getByRole("region", { name: "Board Focus desk" }).getByRole("button", { name: "Chat", exact: true }).click();
      await expect(page.getByRole("region", { name: "Agent chat" }).getByRole("textbox", { name: "What to do with it" })).toBeVisible();
      for (const col of ["Todo", "Review"]) await expect(page.getByRole("region", { name: col, exact: true })).toBeVisible();
    } finally {
      await request.delete("/api/boards/focus-desk");
      await request.put("/api/settings", { data: { boards: { enabled: false } } });
    }

    // The lists: the admin's for workflows, knowledge and skills, the workspace's list for runs.
    for (const kind of ["workflows", "knowledge", "skills"]) {
      await page.goto(`/#/${kind}`);
      await expect(page).toHaveURL(new RegExp(`#/settings/${kind}$`));
    }
    await page.goto("/#/runs");
    await expect(page).toHaveURL(/#\/\?kind=runs$/);
    await expect(page.locator(`.artifact-row[data-key='runs:${RUN}']`)).toBeVisible();
  });
});
