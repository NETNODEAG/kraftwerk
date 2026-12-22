import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { closeMenu, goHome, kinds, navButton, projects, showOnly } from "./nav.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (): string => (JSON.parse(readFileSync(path.join(here, ".fixture.json"), "utf8")) as { root: string }).root;

/**
 * The signal (web/src/signal.tsx): the dot matrix that is a thing's window.
 * In the list every row's tile is its signal — the glyph of its kind at
 * rest, what is going on while it is live, a check for a moment when that
 * ends — and the open chat has it in its title and on its working line.
 * The agent is the scripted fake (test/helpers/fake-acp-agent.mjs): its
 * turn stays open on a permission request, so the chat waits for you until
 * it is answered.
 */
test.describe("the signal", () => {
  const FLOW = "signal-flow";
  let id = "";
  test.beforeAll(async ({ request }) => {
    // Something in the list that is not a chat.
    mkdirSync(path.join(fixture(), "workflows", FLOW), { recursive: true });
    writeFileSync(path.join(fixture(), "workflows", FLOW, "workflow.yml"), `name: ${FLOW}\ndescription: for the list\nsteps:\n  - name: go\n    run: echo go\n`);
    id = ((await (await request.post("/api/chats", { data: { agent: "claude", scope: { kind: "kraftwerk" } } })).json()) as { id: string }).id;
    await request.patch(`/api/chats/${id}`, { data: { title: "signal chat" } });
  });
  test.afterAll(async ({ request }) => {
    if (id) await request.delete(`/api/chats/${id}`);
    rmSync(path.join(fixture(), "workflows", FLOW), { recursive: true, force: true });
  });

  test("a row's tile is its signal: the glyph of its kind at rest; a chat waits while it needs you and shows a check when the turn ends", async ({ page }) => {
    await page.goto("/#/?kind=chats");
    const row = page.locator(`.artifact-row[data-key='chats:${id}']`);
    const tile = row.locator(".kw-signal");
    await expect(tile).toHaveAttribute("data-state", "idle");
    await expect(tile).toHaveAttribute("data-glyph", "chats");
    // Every kind has its own glyph.
    await page.goto("/#/?kind=workflows");
    const flow = page.locator(`.artifact-row[data-key='workflows:${FLOW}'] .kw-signal`);
    await expect(flow).toHaveAttribute("data-glyph", "workflows");
    await expect(flow).toHaveAttribute("data-state", "idle");

    // The agent works and asks: the open chat says so in its title and on its working line.
    await page.goto(`/#/agents/chats/${id}?kind=chats`);
    const chat = page.getByRole("region", { name: "Conversation" });
    const box = chat.getByRole("textbox").last();
    await box.fill("think, run and ask");
    await box.press("Enter");
    const perm = page.locator(".perm-card.pending", { hasText: "Run npm install" });
    await expect(perm).toBeVisible();
    await expect(tile).toHaveAttribute("data-state", "waiting");
    await expect(page.locator(".session-crumb .kw-signal")).toHaveAttribute("data-state", "waiting");
    await expect(page.locator(".session-crumb .kw-signal")).toHaveAttribute("aria-label", "waiting for you");
    await expect(page.locator(".chat-working.waiting .kw-signal")).toHaveAttribute("data-state", "waiting");

    // Answered, the turn ends: a check for a moment, then the K again.
    await perm.getByRole("button", { name: "Allow", exact: true }).click();
    await expect(tile).toHaveAttribute("data-state", "done");
    await expect(page.locator(".chat-working")).toHaveCount(0);
    await expect(tile).toHaveAttribute("data-state", "idle");
    await expect(page.locator(".session-crumb .kw-signal")).toHaveAttribute("data-state", "idle");
  });

  test("the list shows the work: of a workflow's runs the newest has the row, what is older is a press away, and the filter draws the rows' glyphs", async ({ page }) => {
    const root = fixture();
    const now = new Date().toISOString();
    const old = "2025-01-02T10:00:00Z";
    const seed = (id: string, workflow: string, ts: string) => {
      const dir = path.join(root, "output", "runs", id);
      mkdirSync(dir, { recursive: true });
      const events = [
        { event: "run_start", ts, workflow, request: "probe", steps: [{ name: "go", kind: "script" }] },
        { event: "phase_start", ts, phase: "go", kind: "script" },
        { event: "phase_end", ts, phase: "go", status: "ok", stats: { durationMs: 10, attempts: 1 } },
        { event: "run_summary", ts, total: { durationMs: 10 } },
      ];
      writeFileSync(path.join(dir, "trace.jsonl"), events.map((e) => JSON.stringify(e)).join("\n") + "\n");
    };
    const mine = `2025-02-02-1000-00-${FLOW}`;
    const earlier = `2025-02-01-1000-00-${FLOW}`;
    // One run each of thirteen other workflows: every one has its row, and they are old enough to be behind "show older".
    const strays = Array.from({ length: 13 }, (_, n) => `2025-01-02-10${String(n).padStart(2, "0")}-00-stray-probe-${n}`);
    seed(mine, FLOW, now);
    seed(earlier, FLOW, new Date(Date.now() - 60_000).toISOString());
    strays.forEach((id, n) => seed(id, `stray-probe-${n}`, old));
    try {
      await page.goto("/#/");
      const newest = page.locator(`.artifact-row[data-key='runs:${mine}']`);
      // The workflow is a trigger, in the rail; its newest run stands for what it started.
      await expect(newest).toBeVisible();
      await expect(page.locator(`.artifact-row[data-key='runs:${earlier}']`)).toHaveCount(0);
      await expect(page.locator(`.artifact-row[data-key='workflows:${FLOW}']`)).toHaveCount(0);
      // The list ends after yesterday; what is older is on the activity page, one press away, to the beginning and with a row for every run.
      const older = page.locator(".list-older");
      await expect(older).toHaveText("Show older");
      const shown = await page.locator(".artifact-row[data-key*='stray-probe']").count();
      expect(shown).toBeLessThan(13);
      await older.click();
      await expect(page).toHaveURL(/view=activity$/);
      const activity = page.locator(".activity-feed");
      await expect(page.locator(".ctx .pane-head").getByRole("heading", { name: "Activity" })).toBeVisible();
      await page.getByRole("searchbox", { name: "Search the activity" }).fill("stray-probe");
      await expect(activity.locator("[data-activity*='stray-probe']")).toHaveCount(13);
      await expect(activity.locator(".activity-day")).toHaveText(["January 2025"]);
      await page.getByRole("searchbox", { name: "Search the activity" }).fill(FLOW);
      await expect(activity.locator(`[data-activity='runs:${mine}']`)).toBeVisible();
      await expect(activity.locator(`[data-activity='runs:${earlier}']`)).toBeVisible();
      await activity.getByRole("tab", { name: "Chats" }).waitFor({ state: "detached" });
      await activity.getByRole("tab", { name: "Workflow runs" }).click();
      await expect(activity.locator("[data-activity]")).toHaveCount(2);
      // The sidebar's list stays as short as it was.
      await expect(page.locator(".artifact-row[data-key*='stray-probe']")).toHaveCount(shown);
      await page.goto("/#/");

      // The filter's menu names each kind beside the glyph its rows carry, and counts it; filtered to runs, every run has its row again.
      const strip = await kinds(page);
      const runs = strip.getByRole("button", { name: "Show only workflow runs" });
      await expect(runs.locator(".kw-signal")).toHaveAttribute("data-glyph", "runs");
      await expect(runs).toContainText("Workflow runs");
      await expect(runs.locator(".section-count")).toHaveText(/^\d+$/);
      await expect(runs).toHaveAttribute("title", /^\d+ workflow runs in this workspace — click to show only them$/);
      await runs.click();
      const run = page.locator(`.artifact-row[data-key='runs:${earlier}']`);
      await expect(run.locator(".kw-signal")).toHaveAttribute("data-glyph", "runs");
      // An earlier run, opened: back in the whole list, the newest run's row stands for it.
      await run.click();
      await expect(run).toHaveAttribute("aria-current", "true");
      await showOnly(page, "workflow runs");
      await expect(run).toHaveCount(0);
      await expect(newest).toHaveAttribute("aria-current", "true");
    } finally {
      for (const id of [mine, earlier, ...strays]) rmSync(path.join(root, "output", "runs", id), { recursive: true, force: true });
    }
  });

  test("a project's strip has every kind: one it has none of is grey and says how to add the first; what changed in the last hours is under Recent", async ({ page, request }) => {
    const slug = "strip-probe";
    expect((await request.put("/api/settings", { data: { projects: { enabled: true } } })).ok()).toBeTruthy();
    expect((await request.post("/api/projects", { data: { title: "Strip probe", slug } })).status()).toBe(201);
    const chat = ((await (await request.post("/api/chats", { data: { agent: "claude", scope: { kind: "project", slug } } })).json()) as { id: string }).id;
    try {
      await page.goto(`/#/projects/${slug}`);
      // Narrowed to the project: the list is the workspace's until then.
      await page.locator(".list-context").click();
      const strip = await kinds(page);
      // The kinds the workspace has switched on and a project can hold are all there, whether the project has any of them or not.
      await expect(strip.locator("button[aria-pressed]").nth(1)).toBeVisible();
      const none = strip.locator("button[data-empty]");
      const first = none.first();
      await expect(first).toHaveAttribute("title", /^No .+ in this project yet\. Press \+ \(.+\) to add the first\.$/);
      // Greyed, and it counts nothing.
      await expect.poll(async () => Number(await first.evaluate((e) => getComputedStyle(e).opacity))).toBeLessThan(1);
      await expect(first.locator(".section-count")).toHaveText("");
      // The one kind it has something of is not grey, and counts it.
      const chats = strip.getByRole("button", { name: "Show only chats" });
      await expect(chats).not.toHaveAttribute("data-empty", "");
      await expect(chats.locator(".section-count")).toHaveText("1");
      await expect(chats).toHaveAttribute("title", "1 chat in this project — click to show only it");
      await expect.poll(async () => Number(await chats.evaluate((e) => getComputedStyle(e).opacity))).toBe(1);
      await closeMenu(page);
      // Made a moment ago: under Recent, not under a day.
      await expect(page.locator(`.artifact-row[data-key='chats:${chat}']`)).toBeVisible();
      await expect(page.locator(".list-day").first()).toHaveText("Recent");

      // A kind picked here stays picked from place to place: the sidebar's buttons and the projects' rows carry it.
      await showOnly(page, "chats");
      await expect(page).toHaveURL(new RegExp(`#/projects/${slug}\\?kind=chats$`));
      // The browser tab names what it shows, the most specific first: the kind, the project, then the workspace.
      await expect(page).toHaveTitle(/^(\(\d+\) )?Chats · Strip probe — /);
      await expect(navButton(page, "home")).toHaveAttribute("href", "#/?kind=chats");
      await goHome(page);
      await expect(page).toHaveURL(/#\/\?kind=chats$/);
      await expect(page.locator(".kind-filter")).toContainText("Chats");
      const row = (await projects(page)).locator(`a[data-project='${slug}']`);
      await expect(row).toHaveAttribute("href", `#/projects/${slug}?kind=chats`);
      await row.click();
      await expect(page).toHaveURL(new RegExp(`#/projects/${slug}\\?kind=chats$`));
      await expect(page.locator(".kind-filter")).toContainText("Chats");
    } finally {
      await request.delete(`/api/chats/${chat}`);
      await request.delete(`/api/projects/${slug}`);
      await request.put("/api/settings", { data: { projects: { enabled: false } } });
    }
  });

  test("the lab shows every glyph and state; the K is the logo's, named Kraftwerk AI", async ({ page }) => {
    await page.goto("/#/signal");
    const lab = page.locator(".signal-lab");
    await expect(lab.locator(".signal-glyph")).toHaveCount(17);
    await expect(lab.locator(".signal-state")).toHaveCount(11);
    // The states are shown for the glyph that is picked.
    await expect(lab.locator(".signal-state[data-state=thinking] .kw-signal").first()).toHaveAttribute("data-glyph", "chats");
    await lab.locator(".signal-glyph[data-glyph=routines]").click();
    await expect(lab.locator(".signal-state[data-state=working] .kw-signal").first()).toHaveAttribute("data-glyph", "routines");
    await expect(lab.getByRole("img", { name: "Kraftwerk AI, 16 by 16" })).toHaveAttribute("data-glyph", "k");
    await expect(lab.getByText("Kraftwerk AI", { exact: true }).last()).toBeVisible();
    // Drawn, not blank: a glyph lights dots of its tile, and no two kinds draw the same.
    const drawn = await lab.locator(".signal-glyph").evaluateAll((buttons) =>
      buttons.map((b) => {
        const c = b.querySelector("canvas")!;
        const { data } = c.getContext("2d")!.getImageData(0, 0, c.width, c.height);
        let lit = 0;
        let sum = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i] > 130 && data[i + 2] < 120) {
            lit++;
            sum = (sum * 31 + i) % 1_000_000_007;
          }
        }
        return { lit, sum };
      }),
    );
    for (const d of drawn) expect(d.lit).toBeGreaterThan(100);
    expect(new Set(drawn.map((d) => d.sum)).size).toBe(17);
  });
});
