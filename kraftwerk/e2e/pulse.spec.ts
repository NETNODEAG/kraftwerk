import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (): string => (JSON.parse(readFileSync(path.join(here, ".fixture.json"), "utf8")) as { root: string }).root;

/**
 * The top bar (web/src/pulse.tsx, app.tsx): the K of "Kraftwerk AI" on the
 * left is the workspace's pulse — still while nothing goes on, moving for
 * work under way, its end, and something new that waits for you — and,
 * pressed, says what is at work and holds the expert switch. The
 * workspace's name stands in the middle of the bar.
 */
test.describe("the top bar: the K as the workspace's pulse", () => {
  const ids = ["2025-03-03-1000-00-pulse-probe", "2025-03-03-1100-00-pulse-probe"];
  const trace = (id: string) => path.join(fixture(), "output", "runs", id, "trace.jsonl");
  /** A run under way: started just now, its one step open. */
  const start = (id: string) => {
    const ts = new Date().toISOString();
    mkdirSync(path.dirname(trace(id)), { recursive: true });
    const events = [{ event: "run_start", ts, workflow: "pulse-probe", request: "probe", steps: [{ name: "go", kind: "script" }] }, { event: "phase_start", ts, phase: "go", kind: "script" }];
    writeFileSync(trace(id), events.map((e) => JSON.stringify(e)).join("\n") + "\n");
  };
  const end = (id: string, status: "ok" | "failed") => {
    const ts = new Date().toISOString();
    const events = [{ event: "phase_end", ts, phase: "go", status, stats: { durationMs: 10, attempts: 1 } }, { event: "run_summary", ts, total: { durationMs: 10 } }];
    appendFileSync(trace(id), events.map((e) => JSON.stringify(e)).join("\n") + "\n");
  };
  let chat = "";
  test.afterAll(async ({ request }) => {
    for (const id of ids) rmSync(path.dirname(trace(id)), { recursive: true, force: true });
    if (chat) await request.delete(`/api/chats/${chat}`);
  });

  test("still at rest, it moves while a run is under way and ends on a check or a cross; pressed, it lists what is at work", async ({ page }) => {
    await page.setViewportSize({ width: 1728, height: 900 });
    await page.goto("/#/");
    const k = page.locator(".topbar .pulse");
    const dots = k.locator(".kw-signal");
    await expect(dots).toHaveAttribute("data-glyph", "k");
    await expect(dots).toHaveAttribute("data-state", "idle");
    await expect(k).toHaveAttribute("aria-label", "Kraftwerk AI: all quiet");
    // The logo leads to all workspaces: this kraftwerk's own page under a daemon (test/cli/daemon.test.ts), the list of workspaces where one is served alone, as here.
    await expect(k).toHaveAttribute("href", "#/workspaces");
    const more = page.locator(".topbar .pulse-more");

    // The space says which one it is at the head of the sidebar, under the K, not in the bar beside it: the bar's
    // middle is empty. A page with no sidebar beside it (the settings, the trash, a thing at full width) names the
    // space in the row under the bar, as the way back Home: in the very place the sidebar's head has it, so the name
    // does not move when the page opens. The quiet default chips are icons until the bar is very wide.
    await expect(page.locator(".place-name")).toContainText("fixture");
    await expect(page.locator(".topbar-place")).toHaveText("");
    expect((await page.locator(".place-name").boundingBox())!.y).toBeGreaterThan((await k.boundingBox())!.y + (await k.boundingBox())!.height);
    const at = async (sel: string) => {
      const b = (await page.locator(sel).boundingBox())!;
      return [b.x, b.y, b.height].map(Math.round);
    };
    const [tile, name] = [await at(".place-home"), await at(".place-name")];
    for (const hash of ["/#/settings", "/#/trash"]) {
      await page.goto(hash);
      await expect(page.locator(".space-bar .space-home")).toHaveAttribute("href", "#/");
      await expect(page.locator(".space-bar .space-home")).toHaveText("fixture");
      await expect(page.locator(".topbar-place")).toHaveText("");
      expect(await at(".space-bar .space-head a >> nth=0")).toEqual(tile);
      expect(await at(".space-bar .space-home")).toEqual(name);
    }
    // The settings' navigation follows the name in that row, and shows the labels it has room for: none is cut off.
    await page.goto("/#/settings");
    const nav = page.locator(".settings-nav");
    const fits = () => nav.evaluate((el) => el.scrollWidth <= el.clientWidth);
    expect(await fits()).toBe(true);
    await expect(nav.locator("a", { hasText: "base settings" }).locator("span:not(.ms)")).toBeVisible();
    await page.setViewportSize({ width: 700, height: 900 });
    await expect.poll(fits).toBe(true);
    await expect(nav.locator("a[aria-current=page] span:not(.ms)")).toBeVisible();
    await expect(nav.locator("a[title=workspaces] span:not(.ms)")).toBeHidden();
    await page.setViewportSize({ width: 1728, height: 900 });
    const runsOn = page.locator(".runs-chip span", { hasText: "runs on this machine" });
    await expect(runsOn).toBeHidden();
    await page.setViewportSize({ width: 2000, height: 900 });
    await expect(runsOn).toBeVisible();
    await page.setViewportSize({ width: 1728, height: 900 });
    await page.goto("/#/");

    // The expert switch sits in the bar beside the search, just the track; hovering it says what it does.
    const expert = page.locator(".topbar .expert-toggle");
    const was = await expert.getAttribute("aria-pressed");
    await expert.hover();
    await expect(page.getByRole("tooltip")).toContainText("Expert mode");
    await expert.click();
    await expect(expert).toHaveAttribute("aria-pressed", was === "true" ? "false" : "true");
    await expert.click();
    await expect(expert).toHaveAttribute("aria-pressed", was!);

    // Nothing at work: the panel says so; the expert switch is no longer in it.
    await more.click();
    const panel = page.locator(".pulse-panel");
    await expect(panel).toContainText("All quiet");
    await expect(panel.locator(".expert-toggle")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);

    // A run under way: the K moves and counts it; the panel names it and leads to it.
    start(ids[0]);
    await expect(k).toHaveAttribute("data-at-work", "1");
    await expect(k).toHaveAttribute("aria-label", "Kraftwerk AI: 1 at work");
    await expect(dots).toHaveAttribute("data-state", /^(progress|working)$/);
    await more.click();
    await expect(panel).toContainText("At work · 1");
    const row = panel.getByRole("link", { name: /pulse-probe/ });
    await expect(row.locator(".kw-signal")).toHaveAttribute("data-glyph", "runs");
    // The run opens where every thing opens: in the workpane, as its row of the list would.
    await row.click();
    await expect(page).toHaveURL(new RegExp(`#/\\?open=runs%3A${ids[0]}$`));
    await expect(page.getByRole("complementary", { name: "Preview" })).toHaveAttribute("data-open", `runs:${ids[0]}`);
    await expect(panel).toHaveCount(0);

    // It ends: a check for a moment, then the K at rest.
    end(ids[0], "ok");
    await expect(dots).toHaveAttribute("data-state", "done");
    await expect(dots).toHaveAttribute("data-state", "idle");
    await expect(k).toHaveAttribute("data-at-work", "0");

    // One that fails ends on a cross.
    start(ids[1]);
    await expect(k).toHaveAttribute("data-at-work", "1");
    end(ids[1], "failed");
    await expect(dots).toHaveAttribute("data-state", "failed");
    await expect(dots).toHaveAttribute("data-state", "idle");
  });

  test("something new that waits for you: the K says so for a moment, then is still again — what waits is the next button's", async ({ page, request }) => {
    chat = ((await (await request.post("/api/chats", { data: { agent: "claude", scope: { kind: "kraftwerk" } } })).json()) as { id: string }).id;
    await page.goto(`/#/agents/chats/${chat}`);
    const dots = page.locator(".topbar .pulse .kw-signal");
    await expect(dots).toHaveAttribute("data-state", "idle");
    const box = page.getByRole("region", { name: "Conversation" }).getByRole("textbox").last();
    // The scripted agent (test/helpers/fake-acp-agent.mjs) stops on a permission request.
    await box.fill("think, run and ask");
    await box.press("Enter");
    await expect(dots).toHaveAttribute("data-state", "waiting");
    const perm = page.locator(".perm-card.pending", { hasText: "Run npm install" });
    await expect(perm).toBeVisible();
    // The browser tab says it too (web/src/tab.tsx): the chat's name first, a "!" before it, and the K's signal as the tab's icon.
    await expect(page).toHaveTitle(/^(\(\d+\) )?! think, run and ask · /);
    await expect(page.locator("html")).toHaveAttribute("data-tab-signal", "waiting");
    await expect(page.locator("link[rel='icon']")).toHaveAttribute("href", /^data:image\/png;base64,/);
    const frame = await page.locator("link[rel='icon']").getAttribute("href");
    // It moves: a later frame is another picture.
    await expect.poll(async () => page.locator("link[rel='icon']").getAttribute("href")).not.toBe(frame);
    // It still waits, and the K is at rest: a chat that waits for you is not at work — and has not ended, so no check either.
    await expect(dots).toHaveAttribute("data-state", /^(waiting|idle)$/);
    await expect(dots).toHaveAttribute("data-state", "idle");
    await expect(page.locator(".topbar .pulse")).toHaveAttribute("data-at-work", "0");
    await perm.getByRole("button", { name: "Allow", exact: true }).click();
    await expect(perm).toHaveCount(0);
    // Answered and through: the mark goes, the icon rests.
    await expect(page.locator("html")).toHaveAttribute("data-tab-signal", "rest", { timeout: 10_000 });
    await expect(page).toHaveTitle(/^(\(\d+\) )?think, run and ask · /);
  });
});
