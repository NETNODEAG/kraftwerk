import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (): string => (JSON.parse(readFileSync(path.join(here, ".fixture.json"), "utf8")) as { root: string }).root;

/**
 * Routines, workflows and skills are triggers (web/src/artifacts.tsx `TRIGGER_KINDS`, rail.tsx `Triggers`): they start
 * something and hold no work, and stand in the rail; the list keeps to the work they start.
 */
test.describe("triggers in the rail", () => {
  const FLOW = "trigger-flow";
  const runs = [`2025-04-04-1000-00-${FLOW}`, `2025-04-04-1100-00-${FLOW}`];
  test.beforeAll(async ({ request }) => {
    const root = fixture();
    mkdirSync(path.join(root, "workflows", FLOW), { recursive: true });
    writeFileSync(path.join(root, "workflows", FLOW, "workflow.yml"), `name: ${FLOW}\ndescription: for the rail\nsteps:\n  - name: go\n    run: echo go\n`);
    // Two runs of it, both through: the later one is the newer.
    runs.forEach((id, n) => {
      const ts = new Date(Date.now() - (2 - n) * 60_000).toISOString();
      mkdirSync(path.join(root, "output", "runs", id), { recursive: true });
      const events = [
        { event: "run_start", ts, workflow: FLOW, request: "probe", steps: [{ name: "go", kind: "script" }] },
        { event: "phase_start", ts, phase: "go", kind: "script" },
        { event: "phase_end", ts, phase: "go", status: "ok", stats: { durationMs: 10, attempts: 1 } },
        { event: "run_summary", ts, total: { durationMs: 10 } },
      ];
      writeFileSync(path.join(root, "output", "runs", id, "trace.jsonl"), events.map((e) => JSON.stringify(e)).join("\n") + "\n");
    });
    expect((await request.put("/api/agents/trigger-owner", { data: { name: "Trigger Owner", harness: "claude" } })).ok()).toBeTruthy();
    expect((await request.post("/api/agents/trigger-owner/routines", { data: { name: "Nightly probe", schedule: "0 3 * * *", prompt: "Probe.", enabled: true } })).ok()).toBeTruthy();
  });
  test.afterAll(async ({ request }) => {
    const root = fixture();
    rmSync(path.join(root, "workflows", FLOW), { recursive: true, force: true });
    for (const id of runs) rmSync(path.join(root, "output", "runs", id), { recursive: true, force: true });
    await request.delete("/api/agents/trigger-owner");
  });

  test("routines, workflows and skills are rows of the rail that show their kind in the list column; the list by itself shows the newest run of a workflow, not the workflow", async ({ page }) => {
    await page.goto("/#/");
    const rail = page.locator(".rail");
    const group = rail.getByRole("group", { name: "Triggers" });
    await expect(group.locator("[data-triggers]")).toHaveCount(3);
    await expect(group.locator("[data-triggers]").evaluateAll((els) => els.map((e) => e.getAttribute("data-triggers")))).resolves.toEqual(["routines", "workflows", "skills"]);

    // A row counts what the place has, in the glyph the list uses for the kind; it holds no rows of its own.
    const flows = group.locator("[data-triggers='workflows']");
    const link = flows.getByRole("link", { name: /Workflows/ });
    await expect(link.locator(".kw-signal")).toHaveAttribute("data-glyph", "workflows");
    await expect(link.locator(".section-count")).toHaveText(/^[1-9]\d*$/);
    await expect(rail.locator(`[data-key='workflows:${FLOW}']`)).toHaveCount(0);

    // The list keeps to the work: no button and no row for a trigger; of the workflow's two runs, the newer has the row.
    const strip = page.getByRole("region", { name: "kinds" });
    for (const kind of ["routines", "workflows", "skills"]) await expect(strip.getByRole("button", { name: `show only ${kind}` })).toHaveCount(0);
    await expect(strip.getByRole("button", { name: "show only workflow runs" })).toBeVisible();
    await expect(page.locator(".artifact-row[data-artifact='workflows'], .artifact-row[data-artifact='routines'], .artifact-row[data-artifact='skills']")).toHaveCount(0);
    await expect(page.locator(`.artifact-row[data-key='runs:${runs[1]}']`)).toBeVisible();
    await expect(page.locator(`.artifact-row[data-key='runs:${runs[0]}']`)).toHaveCount(0);

    // Workflows in the rail: the list column shows the workflows, and only them.
    await link.click();
    await expect(page).toHaveURL(/kind=workflows/);
    await expect(link).toHaveAttribute("aria-current", "page");
    const row = page.locator(`.artifact-row[data-key='workflows:${FLOW}']`);
    await expect(row).toBeVisible();
    await expect(page.locator(".artifact-row:not([data-artifact='workflows'])")).toHaveCount(0);
    // One opens beside the list: the workflow's launcher.
    await row.click();
    await expect(page).toHaveURL(new RegExp(`open=workflows(:|%3A)${FLOW}`));
    await expect(page.getByRole("complementary", { name: "Preview" }).getByRole("button", { name: "Run", exact: true })).toBeVisible();

    // Routines: each says when it fires next.
    await group.getByRole("link", { name: /Routines/ }).click();
    await expect(page).toHaveURL(/kind=routines/);
    await expect(page.locator(".artifact-row[data-artifact='routines']", { hasText: "Nightly probe" })).toContainText(/in \d+[mhd]|now/);
    // Pressed again, or "show everything" in the list: the list is back to everything.
    await group.getByRole("link", { name: /Routines/ }).click();
    await expect(page).not.toHaveURL(/kind=/);
    await group.getByRole("link", { name: /Skills/ }).click();
    await expect(page).toHaveURL(/kind=skills/);
    await page.getByRole("button", { name: "show everything" }).click();
    await expect(page).not.toHaveURL(/kind=/);
    await expect(page.locator(`.artifact-row[data-key='runs:${runs[1]}']`)).toBeVisible();
  });
});
