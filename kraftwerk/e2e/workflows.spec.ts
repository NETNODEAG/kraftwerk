import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { barMenu, flipExpert, navButton, showOnly, workflows } from "./nav.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (): string => (JSON.parse(readFileSync(path.join(here, ".fixture.json"), "utf8")) as { root: string }).root;

/**
 * The workflows screen: one searchable list with a ▶ per row, run counts
 * that link to the runs screen (filtered), a request dialog for workflows
 * that read `${{ request }}`, and no "workflow runs" entry in the main nav.
 * Nothing is actually started — the dialog stays on its disabled button.
 */
test.describe("workflows screen", () => {
  test.beforeAll(() => {
    const root = fixture();
    const wf = (slug: string, yml: string) => {
      mkdirSync(path.join(root, "workflows", slug), { recursive: true });
      writeFileSync(path.join(root, "workflows", slug, "workflow.yml"), yml);
    };
    wf("ask", "name: ask\ndescription: answers a question\nagents:\n  a:\n    name: Answerer\n    model: haiku\n    tools: [Read]\n    persona: |\n      You answer.\nsteps:\n  - name: answer\n    agent: a\n    prompt: 'Answer: ${{ request }}'\n");
    wf("tick", "name: tick\ndescription: writes a stamp, needs nothing\nsteps:\n  - name: stamp\n    run: |\n      set -e\n      date > stamp.txt\n");
    wf("triage", "name: triage\ndescription: checks, drafts, publishes\nagents:\n  w:\n    name: Writer\n    model: haiku\n    tools: [Read]\n    persona: |\n      You write.\nsteps:\n  - name: check\n    run: echo ok\n  - name: draft\n    agent: w\n    prompt: 'Draft: ${{ request }}'\n  - name: publish\n    run: echo done\n");
    // Three triage runs: finished, failed on "draft", still running on "publish".
    // Their ids are older than the ask run so #/runs keeps landing on that one;
    // the live run's trace is stamped now so it does not count as stale.
    const steps = [{ name: "check", kind: "script" }, { name: "draft", kind: "agent", agent: "w" }, { name: "publish", kind: "script" }];
    const triage = (id: string, request: string, events: object[], startTs = "2025-12-30T10:00:00Z") => {
      const dir = path.join(root, "output", "runs", id);
      mkdirSync(dir, { recursive: true });
      const all = [{ event: "run_start", ts: startTs, workflow: "triage", request, steps }, ...events];
      writeFileSync(path.join(dir, "trace.jsonl"), all.map((e) => JSON.stringify(e)).join("\n") + "\n");
    };
    const ps = (phase: string, ts: string) => ({ event: "phase_start", ts, phase, kind: steps.find((s) => s.name === phase)!.kind });
    const pe = (phase: string, ts: string, status: string) => ({ event: "phase_end", ts, phase, status, stats: { durationMs: 1000, attempts: 1 } });
    triage("2025-12-30-1000-00-triage", "monday batch", [
      ps("check", "2025-12-30T10:00:01Z"), pe("check", "2025-12-30T10:00:02Z", "ok"),
      ps("draft", "2025-12-30T10:00:03Z"), pe("draft", "2025-12-30T10:00:04Z", "ok"),
      ps("publish", "2025-12-30T10:00:05Z"), pe("publish", "2025-12-30T10:00:06Z", "ok"),
      { event: "run_summary", ts: "2025-12-30T10:00:06Z", total: { durationMs: 3000, costUsd: 0.03 } },
    ]);
    triage("2025-12-30-1100-00-triage", "tuesday batch", [
      ps("check", "2025-12-30T11:00:01Z"), pe("check", "2025-12-30T11:00:02Z", "ok"),
      ps("draft", "2025-12-30T11:00:03Z"), pe("draft", "2025-12-30T11:00:09Z", "failed"),
    ]);
    // Seven finished runs of a one-step workflow: a column shows five and links to the rest.
    wf("bulk", "name: bulk\ndescription: one step, many runs\nsteps:\n  - name: go\n    run: echo go\n");
    for (let i = 0; i < 7; i++) {
      const dir = path.join(root, "output", "runs", `2025-12-29-10${String(i).padStart(2, "0")}-00-bulk`);
      mkdirSync(dir, { recursive: true });
      const ts = `2025-12-29T10:${String(i).padStart(2, "0")}:00Z`;
      writeFileSync(
        path.join(dir, "trace.jsonl"),
        [
          { event: "run_start", ts, workflow: "bulk", request: `batch ${i}`, steps: [{ name: "go", kind: "script" }] },
          { event: "phase_start", ts, phase: "go", kind: "script" },
          { event: "phase_end", ts, phase: "go", status: "ok", stats: { durationMs: 10, attempts: 1 } },
          { event: "run_summary", ts, total: { durationMs: 10 } },
        ].map((e) => JSON.stringify(e)).join("\n") + "\n"
      );
    }
    const now = new Date().toISOString();
    triage("2025-12-30-1200-00-triage", "wednesday batch", [
      ps("check", now), pe("check", now, "ok"),
      ps("draft", now), pe("draft", now, "ok"),
      ps("publish", now),
    ], now);
    writeFileSync(
      path.join(root, "output", "runs", "2025-12-30-1200-00-triage", "decision-request.json"),
      JSON.stringify({ title: "Publish this batch?", prompt: "Check the draft, then ship it or hold it.", options: [{ value: "ship", label: "Ship it" }, { value: "hold", label: "Hold" }] })
    );
    const run = path.join(root, "output", "runs", "2026-01-01-1000-00-ask");
    mkdirSync(run, { recursive: true });
    writeFileSync(
      path.join(run, "trace.jsonl"),
      [
        { event: "run_start", ts: "2026-01-01T10:00:00Z", workflow: "ask", request: "why is the sky blue" },
        { event: "phase_end", ts: "2026-01-01T10:00:05Z", phase: "answer", status: "ok", stats: { durationMs: 5000, costUsd: 0.01, attempts: 1 } },
        { event: "run_summary", ts: "2026-01-01T10:00:05Z", total: { durationMs: 5000, costUsd: 0.01 } },
      ].map((e) => JSON.stringify(e)).join("\n") + "\n"
    );
    // A launch that died before the framework wrote a trace, 20 minutes ago.
    const dead = path.join(root, "output", "runs", "2026-01-01-0900-00-boom");
    mkdirSync(dead, { recursive: true });
    const log = path.join(dead, "trigger.log");
    writeFileSync(log, 'Workflow "boom" needs environment variables that are missing: TOKEN\n');
    const old = new Date(Date.now() - 20 * 60_000);
    utimesSync(log, old, old);
    utimesSync(dead, old, old);
  });

  test("a launch that never wrote a trace shows as failed and can be removed", async ({ page }) => {
    await page.goto("/#/runs/2026-01-01-0900-00-boom");
    const head = page.locator(".col-page .runs-main header");
    await expect(head.locator("[data-ui=status]")).toHaveText("failed");
    await expect(head.getByRole("button", { name: /Stop/ })).toBeHidden();
    page.once("dialog", (d) => void d.accept());
    await head.getByRole("button", { name: /Remove/ }).click();
    await expect(page).toHaveURL(/#\/workflows\/boom/);
    await expect.poll(() => existsSync(path.join(fixture(), "output", "runs", "2026-01-01-0900-00-boom"))).toBe(false);
    // Every run is the workspace's list filtered to runs, where a bare #/runs leads.
    await page.goto("/#/runs");
    await expect(page).toHaveURL(/#\/\?kind=runs$/);
    const list = page.getByRole("region", { name: "Contents" });
    await expect(list).toContainText("why is the sky blue");
    await expect(list).not.toContainText("boom");
  });

  test("Workflows is a button of the sidebar like Projects and Agents: every workflow in the main content, one opens on its page, its runs marked", async ({ page }) => {
    await page.goto("/#/");
    const view = await workflows(page);
    await expect(page).toHaveURL(/#\/\?view=workflows$/);
    await expect(navButton(page, "workflows")).toHaveAttribute("aria-current", "page");
    await expect(navButton(page, "home")).not.toHaveAttribute("aria-current", "page");
    const triage = view.locator("[data-workflow='triage']");
    await expect(triage).toContainText("checks, drafts, publishes");
    await expect(triage).toContainText("3 runs");

    // A click opens its page, the list beside it, still under Workflows; its runs are marked, and the line above the list narrows to them.
    await triage.click();
    await expect(page).toHaveURL(/#\/workflows\/triage$/);
    await expect(navButton(page, "workflows")).toHaveAttribute("aria-current", "page");
    // Entering it is to run it: the request has the cursor.
    await expect(page.getByRole("textbox", { name: "Request" })).toBeFocused();
    const list = page.getByRole("region", { name: "Contents" });
    const ctx = list.locator(".list-context");
    await expect(ctx).toContainText("triage");
    await expect(list.locator("[data-context] .artifact-row[data-artifact='runs']").first()).toBeVisible();
    await ctx.click();
    await expect(ctx).toHaveAttribute("aria-pressed", "true");
    // Narrowed: the workflow and every run of it, none folded away, nothing else.
    await expect(list.locator(".artifact-row[data-artifact='runs']")).toHaveCount(3);
    await expect(list.locator(".artifact-row:not([data-key^='runs:']):not([data-key='workflows:triage'])")).toHaveCount(0);
    await ctx.click();
    await expect(ctx).toHaveAttribute("aria-pressed", "false");
  });

  test("a run has a timeline and a flow view; a click on a flow node shows that phase", async ({ page }) => {
    // The failed triage run: check passed, draft failed, publish never started.
    await page.goto("/#/runs/2025-12-30-1100-00-triage");
    const main = page.locator(".col-page .runs-main");
    await main.getByRole("tab", { name: "Run", exact: true }).click();
    const views = main.getByRole("tablist", { name: "Run view" });
    await expect(views.getByRole("tab", { name: "Timeline" })).toHaveAttribute("aria-selected", "true");
    await views.getByRole("tab", { name: "Flow" }).click();
    const flow = main.locator("[data-ui=run-flow]");
    const node = (phase: string) => flow.locator(`[data-ui=flow-node][data-phase=${phase}]`);
    await expect(flow.locator("[data-ui=flow-node]")).toHaveCount(3);
    await expect(node("check")).toHaveAttribute("data-status", "ok");
    await expect(node("publish")).toHaveAttribute("data-status", "pending");
    // Nobody picked a phase yet: the one that failed is shown.
    const detail = flow.locator("[data-ui=flow-detail]");
    await expect(node("draft")).toHaveAttribute("aria-current", "true");
    await expect(detail).toContainText("phase 2 / 3");
    await expect(detail.locator("[data-ui=status]")).toHaveText("failed");
    await node("check").click();
    await expect(node("check")).toHaveAttribute("aria-current", "true");
    await expect(detail).toContainText("phase 1 / 3");
    await expect(detail).toContainText("script");
    await node("publish").click();
    await expect(detail).toContainText("Not started yet.");
    // The choice of view sticks, and the timeline is one click back.
    await page.reload();
    await main.getByRole("tab", { name: "Run", exact: true }).click();
    await expect(main.locator("[data-ui=run-flow]")).toBeVisible();
    await main.getByRole("tablist", { name: "Run view" }).getByRole("tab", { name: "Timeline" }).click();
    await expect(main.locator("[data-ui=run-flow]")).toBeHidden();
    await expect(main).toContainText("Phase timeline", { ignoreCase: true });
  });

  test("the top bar has no navigation in either mode; git, trash and settings are in its last menu, the overviews under settings", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("kw-expert", "off"));
    // The ways around are part of the conversation view, at the top of the sidebar; the pages sit under the top bar on their own.
    await page.goto("/#/agents/chats");
    await expect(navButton(page, "agents")).toBeVisible();
    const topbar = page.locator(".topbar");
    await expect(topbar.locator("a", { hasText: "Workflows" })).toHaveCount(0);
    await expect((await barMenu(page)).getByRole("link", { name: "Trash" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".settings-nav")).toHaveCount(0);

    // Expert mode only changes what a chat shows: still no navigation in the top bar.
    await flipExpert(page);
    await expect(topbar.locator("a", { hasText: "Workflows" })).toHaveCount(0);
    await expect((await barMenu(page)).getByRole("link", { name: "Trash" })).toBeVisible();
    await page.keyboard.press("Escape");
    await flipExpert(page);

    // Settings carries the second navigation: the base settings, then every overview.
    await (await barMenu(page)).getByRole("link", { name: "Settings" }).click();
    const nav = page.locator(".settings-nav");
    await expect(nav.locator("a", { hasText: "Base settings" })).toHaveAttribute("aria-current", "page");
    await expect(nav.locator("a", { hasText: "knowledge" })).toBeVisible();
    // It stays on the overview it leads to.
    await nav.locator("a", { hasText: "Knowledge" }).click();
    await expect(page).toHaveURL(/#\/settings\/knowledge$/);
    await expect(nav.locator("a", { hasText: "Knowledge" })).toHaveAttribute("aria-current", "page");
    await expect(nav.locator("a", { hasText: "Base settings" })).not.toHaveAttribute("aria-current", "page");

    await (await barMenu(page)).getByRole("link", { name: "Trash" }).click();
    await expect(page).toHaveURL(/#\/trash$/);
    await expect(page.locator(".settings-nav")).toHaveCount(0);
  });

  test("a bare #/workflows is the list in the workpane; a workflow opens on its own page, and its runs are its runs tab", async ({ page }) => {
    await page.goto("/#/workflows");
    await expect(page).toHaveURL(/#\/\?view=workflows$/);
    await expect(page.locator(".places-view [data-workflow=ask]")).toBeVisible();

    // The workflow's page is it with the chat about it: its own view with the request box, no list of workflows beside it.
    await page.goto("/#/workflows/ask");
    await expect(page).toHaveURL(/#\/workflows\/ask$/);
    await expect(page.locator(".thing-bar")).toContainText("Workflow");
    await expect(page.locator(".col-page .runs-side")).toHaveCount(0);
    const main = page.locator(".col-page .runs-main");
    await expect(page.locator(".thing-bar").getByRole("heading", { level: 2 })).toHaveText("ask");
    await expect(page.locator(".run-panel").getByLabel("request")).toHaveValue("why is the sky blue");

    // The runs of a workflow are its "runs" tab; a run opens on its own page.
    await main.getByRole("tab", { name: /^Runs/ }).click();
    await expect(page).toHaveURL(/#\/workflows\/ask\/runs$/);
    await main.locator("a[href='#/runs/2026-01-01-1000-00-ask']").first().click();
    await expect(page).toHaveURL(/#\/runs\/2026-01-01-1000-00-ask$/);
    await expect(page.locator(".thing-bar")).toContainText("Workflow run");
  });

  test("the workflow page shows a board: one column per step plus done, each run at the phase it is at", async ({ page }) => {
    await page.goto("/#/workflows/triage");
    const cols = page.locator(".board-col");
    await expect(cols).toHaveCount(4);
    await expect(cols.locator(".board-col-name")).toHaveText(["check", "draft", "publish", "Done"]);
    await expect(cols.nth(3)).toHaveClass(/is-done/);
    const col = (name: string) => page.locator(`.board-col[data-step="${name}"]`);
    // Nothing is stuck on the first step; the failed run sits where it broke.
    await expect(col("check").locator(".board-card")).toHaveCount(0);
    await expect(col("check").locator(".board-col-empty")).toBeVisible();
    const failed = col("draft").locator(".board-card");
    await expect(failed).toHaveCount(1);
    await expect(failed).toContainText("tuesday batch");
    await expect(failed.locator("[data-ui=status]")).toHaveText("failed");
    // The live run is on its last step, the finished one is done.
    const live = col("publish").locator(".board-card");
    await expect(live).toContainText("wednesday batch");
    await expect(live.locator("[data-ui=dot]")).toHaveAttribute("data-tone", "working");
    await expect(col("done").locator(".board-card")).toContainText("monday batch");
    await expect(col("done").locator(".board-col-count")).toHaveText("1");
    // A card opens its run.
    await failed.click();
    await expect(page).toHaveURL(/#\/runs\/2025-12-30-1100-00-triage/);

    // A workflow without runs still shows its steps as empty lanes.
    await page.goto("/#/workflows/tick");
    await expect(page.locator(".board-col")).toHaveCount(2);
    await expect(page.locator(".board-col-empty")).toHaveCount(2);

    // A column shows the newest five and links the rest to the runs tab.
    await page.goto("/#/workflows/bulk");
    const doneCol = page.locator('.board-col[data-step="done"]');
    await expect(doneCol.locator(".board-col-count")).toHaveText("7");
    await expect(doneCol.locator(".board-card")).toHaveCount(5);
    await expect(doneCol.locator(".board-card").first()).toContainText("batch 6");
    await doneCol.locator(".board-more").click();
    await expect(page).toHaveURL(/#\/workflows\/bulk\/runs$/);
    await expect(page.locator(".run-card")).toHaveCount(7);
  });

  test("the workflow page has overview, steps and runs tabs on their own routes", async ({ page }) => {
    await page.goto("/#/workflows/triage");
    const tabs = page.locator(".col-page").getByRole("tablist", { name: "Workflow sections" }).getByRole("tab");
    await expect(tabs).toHaveText(["Overview", "Steps", "Runs (3)"]);
    await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
    // Overview: what to act on — the trigger and the board, nothing about how it is built.
    await expect(page.locator(".run-panel")).toBeVisible();
    await expect(page.locator(".board")).toBeVisible();
    await expect(page.locator(".pipeline")).toHaveCount(0);

    await tabs.nth(1).click();
    await expect(page).toHaveURL(/#\/workflows\/triage\/details$/);
    await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".pipeline .step-node")).toHaveCount(3);
    await expect(page.locator(".step-node").nth(1)).toContainText("Writer");
    await expect(page.locator(".board")).toHaveCount(0);

    await tabs.nth(2).click();
    await expect(page).toHaveURL(/#\/workflows\/triage\/runs$/);
    const cards = page.locator(".run-card");
    await expect(cards).toHaveCount(3);
    // Newest first; the live run shows its current step where the others show their request.
    await expect(cards.nth(0)).toContainText("publish");
    await expect(cards.nth(0).locator("[data-ui=status]")).toHaveText("running");
    await expect(cards.nth(1)).toContainText("tuesday batch");
    await expect(cards.nth(1).locator("[data-ui=status]")).toHaveText("failed");
    await expect(cards.nth(2)).toContainText("monday batch");
    await cards.nth(2).click();
    await expect(page).toHaveURL(/#\/runs\/2025-12-30-1000-00-triage/);

    // A direct link lands on the tab.
    await page.goto("/#/workflows/tick/runs");
    await expect(page.locator(".col-page .runs-main")).toContainText("No runs of this workflow yet");
  });

  test("the designer: a step reads in words, is changed, added, moved and saved to its files in one go", async ({ page }) => {
    const dir = path.join(fixture(), "workflows", "letter");
    mkdirSync(path.join(dir, "prompts"), { recursive: true });
    const yml = path.join(dir, "workflow.yml");
    writeFileSync(yml, "name: letter\ndescription: writes a letter\nagents:\n  w:\n    name: Writer\n    model: haiku\n    tools: [Read]\n    persona: You write.\nsteps:\n  # keep me\n  - name: collect\n    run: |\n      set -e\n      echo facts > facts.md\n    gates:\n      - file_non_empty: facts.md\n  - name: draft\n    agent: w\n    prompt: prompts/draft.md\n");
    writeFileSync(path.join(dir, "prompts", "draft.md"), "Draft a letter about ${{ request }}\n");
    await page.setViewportSize({ width: 1900, height: 1000 });
    await page.goto("/#/workflows/letter/details");
    const cards = page.locator(".step-node");
    await expect(cards).toHaveCount(2);
    await expect(cards.nth(0)).toContainText("facts.md is there and not empty");
    await expect(cards.nth(1)).toContainText("Draft a letter about");
    await expect(page.getByRole("list", { name: "Steps" })).toContainText("You type in what this run is about");
    // Nothing picked: the workflow itself.
    await expect(page.getByRole("region", { name: "About this workflow" }).getByLabel("What it is for")).toHaveValue("writes a letter");

    // A step is picked and changed; nothing is on disk before the save.
    await cards.nth(1).getByRole("button", { name: /draft/ }).click();
    const step = page.getByRole("region", { name: "Step 2" });
    await step.getByLabel("What it does").fill("Writes the letter");
    await step.getByRole("textbox", { name: "Instructions" }).fill("Write a friendly letter.");
    await expect(cards.nth(1)).toContainText("Writes the letter");
    const changes = page.getByRole("region", { name: "Your changes" });
    await expect(changes).toContainText("Unsaved changes");
    expect(readFileSync(yml, "utf8")).not.toContain("Writes the letter");

    // They stay while another tab is looked at, which says that a run has not got them.
    await page.getByRole("tab", { name: "Overview" }).click();
    await expect(page.locator(".run-panel")).toContainText("unsaved changes");
    await page.getByRole("tab", { name: "Steps" }).click();

    // A new step in between needs its text before anything can be saved; undo takes it back, redo brings it.
    await page.getByRole("button", { name: "Add a step here" }).nth(1).click();
    await page.getByRole("menuitem", { name: /Agent step/ }).click();
    await expect(cards).toHaveCount(3);
    await expect(changes).toContainText("Something is still missing");
    await changes.getByRole("button", { name: /Undo/ }).click();
    await expect(cards).toHaveCount(2);
    await changes.getByRole("button", { name: /Redo/ }).click();
    await cards.nth(1).getByRole("button", { name: /New agent step/ }).click();
    const added = page.getByRole("region", { name: "Step 2" });
    await added.getByLabel("Name of the step").fill("outline");
    await added.getByRole("textbox", { name: "Instructions" }).fill("Read facts.md, write outline.md.");
    await added.getByRole("button", { name: "Add a check" }).click();
    await added.getByLabel("File", { exact: true }).fill("outline.md");

    // Moved from its menu, then saved with the keyboard.
    await cards.nth(1).getByRole("button", { name: "Step actions" }).click();
    await page.getByRole("menuitem", { name: "Move up" }).click();
    await expect(cards.nth(0)).toContainText("outline");
    await page.keyboard.press("ControlOrMeta+s");
    await expect(changes).toBeHidden();
    const saved = readFileSync(yml, "utf8");
    expect(saved.indexOf("name: outline")).toBeLessThan(saved.indexOf("name: collect"));
    expect(saved).toContain("# keep me");
    expect(saved).toContain("description: Writes the letter");
    expect(saved).toContain("file_non_empty: outline.md");
    expect(readFileSync(path.join(dir, "prompts", "draft.md"), "utf8")).toBe("Write a friendly letter.\n");
    expect(readFileSync(path.join(dir, "prompts", "outline.md"), "utf8")).toBe("Read facts.md, write outline.md.\n");

    // Dragged: the last card before the first.
    await cards.nth(2).dragTo(cards.nth(0), { targetPosition: { x: 80, y: 6 } });
    await expect(cards.nth(0)).toContainText("Writes the letter");
    await changes.getByRole("button", { name: "Discard" }).click();
    await expect(cards.nth(0)).toContainText("outline");

    // Changed on disk meanwhile (an agent beside it): untouched it follows, with edits it says so and keeps them.
    writeFileSync(yml, saved.replace("name: collect", "name: gather"));
    await expect(cards.nth(1)).toContainText("gather", { timeout: 15_000 });
    await cards.nth(1).getByRole("button", { name: /gather/ }).click();
    await page.getByRole("region", { name: "Step 2" }).getByLabel("What it does").fill("Mine");
    writeFileSync(yml, saved.replace("name: collect", "name: fetch"));
    await expect(changes).toContainText("changed in the meantime", { timeout: 15_000 });
    await expect(cards.nth(1)).toContainText("Mine");
    await changes.getByRole("button", { name: "Load the new version" }).click();
    await expect(cards.nth(1)).toContainText("fetch");
  });

  test("the files of a workflow can be read: from its list, from the step that runs one, and the ones a script calls", async ({ page }) => {
    const dir = path.join(fixture(), "workflows", "pyflow");
    mkdirSync(path.join(dir, "scripts"), { recursive: true });
    writeFileSync(path.join(dir, "workflow.yml"), "name: pyflow\ndescription: calls python\nsteps:\n  - name: go\n    run: scripts/go.sh\n");
    writeFileSync(path.join(dir, "scripts", "go.sh"), "set -e\npython3 \"$WORKFLOW_DIR/scripts/worker.py\"\n");
    writeFileSync(path.join(dir, "scripts", "worker.py"), "print('from the worker')\n");
    await page.setViewportSize({ width: 1900, height: 1000 });
    await page.goto("/#/workflows/pyflow/details");
    await page.getByRole("region", { name: "About this workflow" }).getByRole("button", { name: /^Files/ }).click();
    await page.getByRole("button", { name: "workflow.yml" }).click();
    const files = page.getByRole("dialog", { name: "Files of pyflow" });
    await expect(files.locator(".repo-code")).toContainText("calls python");
    await files.getByRole("button", { name: "scripts/go.sh" }).click();
    await expect(files.locator(".repo-code")).toContainText("WORKFLOW_DIR");
    await page.keyboard.press("Escape");
    await expect(files).toBeHidden();
    // From the step: its script names worker.py.
    await page.locator(".step-node").first().getByRole("button", { name: /go/ }).click();
    await page.getByRole("group", { name: "Files the script uses" }).getByRole("button", { name: "scripts/worker.py" }).click();
    await expect(files.locator(".repo-code")).toContainText("from the worker");
  });

  test("a change to a step can be asked for: it goes to the chat beside the workflow", async ({ page }) => {
    await page.setViewportSize({ width: 1900, height: 1000 });
    await page.goto("/#/workflows/triage/details");
    await page.locator(".step-node").nth(1).getByRole("button", { name: /draft/ }).click();
    await page.getByLabel("Ask for a change to this step").fill("make it shorter");
    await page.getByRole("button", { name: "Send to the agent" }).click();
    const chat = page.getByRole("region", { name: "Agent chat" });
    await expect(chat).toContainText("make it shorter");
    await expect(chat).toContainText('step 2, "draft"');
  });

  test("running from the overview stays on the overview and the new run appears on the board", async ({ page }) => {
    // The launch is answered by a stub; the run folder is written by hand so
    // the board has something to show without spawning the framework.
    await page.route("**/api/workflows/triage/run", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      const id = "2025-12-30-1300-00-triage";
      const dir = path.join(fixture(), "output", "runs", id);
      mkdirSync(dir, { recursive: true });
      const now = new Date().toISOString();
      writeFileSync(
        path.join(dir, "trace.jsonl"),
        [
          { event: "run_start", ts: now, workflow: "triage", request: "thursday batch", steps: [{ name: "check", kind: "script" }, { name: "draft", kind: "agent", agent: "w" }, { name: "publish", kind: "script" }] },
          { event: "phase_start", ts: now, phase: "check", kind: "script" },
        ].map((e) => JSON.stringify(e)).join("\n") + "\n"
      );
      await route.fulfill({ json: { runId: id } });
    });
    await page.goto("/#/workflows/triage");
    const field = page.getByLabel("request");
    await field.fill("thursday batch");
    await page.locator(".run-panel").getByRole("button", { name: /Run/ }).click();
    await expect(page).toHaveURL(/#\/workflows\/triage$/);
    const col = page.locator('.board-col[data-step="check"]');
    await expect(col.locator(".board-card")).toContainText("thursday batch");
    await expect(col.locator(".board-card [data-ui=dot]")).toHaveAttribute("data-tone", "working");
    await expect(page.locator(".run-panel").getByRole("button", { name: /Run/ })).toBeEnabled();
    await expect(page.locator(".col-page").getByRole("tablist", { name: "Workflow sections" }).getByRole("tab").nth(2)).toHaveText("Runs (4)");
  });

  test("a run that asks for a decision gets a form on its page and a chip on the board; the answer lands as a file", async ({ page }) => {
    await page.goto("/#/workflows/triage");
    const card = page.locator('.board-col[data-step="publish"] .board-card');
    await expect(card.locator("[data-ui=decision]")).toHaveText("decision needed");
    await card.click();
    const panel = page.locator(".decision-panel");
    await expect(panel).toContainText("Publish this batch?");
    await expect(panel).toContainText("ship it or hold it");
    const submit = panel.getByRole("button", { name: "Submit decision" });
    await expect(submit).toBeDisabled();
    await panel.getByRole("radio", { name: "Ship it" }).click();
    await panel.getByLabel("Note").fill("looks right");
    await submit.click();
    // The answer is a file in the run folder, written once.
    const file = path.join(fixture(), "output", "runs", "2025-12-30-1200-00-triage", "decision.json");
    await expect.poll(() => existsSync(file)).toBe(true);
    const written = JSON.parse(readFileSync(file, "utf8")) as { decision: string; note: string; by: string };
    expect(written.decision).toBe("ship");
    expect(written.note).toBe("looks right");
    expect(written.by).toBe("human");
    await expect(panel).toHaveClass(/is-decided/);
    await expect(panel).toContainText("Ship it");
    await expect(panel).toContainText("looks right");
    await expect(panel.getByRole("radio")).toHaveCount(0);
    // The board no longer flags it.
    await page.goto("/#/workflows/triage");
    await expect(card).toContainText("wednesday batch");
    await expect(card.locator("[data-ui=decision]")).toHaveCount(0);
  });

  test("a workflow is deleted from its steps page, into the trash", async ({ page }) => {
    const dir = path.join(fixture(), "workflows", "scrap");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "workflow.yml"), "name: scrap\ndescription: here to be deleted\nsteps:\n  - name: s\n    run: echo\n");
    await page.goto("/#/workflows/scrap/details");
    await page.getByRole("button", { name: /About this workflow/ }).click();
    await page.getByRole("button", { name: "Delete workflow" }).click();
    await page.getByRole("button", { name: "Confirm delete" }).click();
    // Back on the list of workflows, where it is no longer.
    await expect(page).toHaveURL(/#\/\?view=workflows$/);
    await expect(page.locator(".places-view [data-workflow=ask]")).toBeVisible();
    await expect(page.locator(".places-view [data-workflow=scrap]")).toHaveCount(0);
    expect(existsSync(dir)).toBe(false);
    await page.goto("/#/trash");
    await expect(page.getByText("scrap").first()).toBeVisible();
  });

  test("a workflow in the list: its row leads to the launcher, a routine that runs it is a row of its own", async ({ page, request }) => {
    expect((await request.put("/api/agents/ticker", { data: { name: "Ticker", harness: "claude" } })).ok()).toBeTruthy();
    expect((await request.post("/api/agents/ticker/routines", { data: { name: "Morning tick", schedule: "0 9 * * *", prompt: "Run the tick workflow.", enabled: true } })).ok()).toBeTruthy();
    await page.goto("/#/agents/chats");
    await showOnly(page, "routines");
    await expect(page.locator(".artifact-row[data-artifact='routines']", { hasText: "Morning tick" })).toBeVisible();
    await showOnly(page, "workflows");
    await page.locator(".artifact-row[data-key='workflows:tick']").click();
    const preview = page.locator(".col-page");
    await expect(preview.getByText("This workflow takes no request.")).toBeVisible();
    await expect(preview.getByRole("button", { name: "Run", exact: true })).toBeVisible();
    await request.delete("/api/agents/ticker");
  });
});
