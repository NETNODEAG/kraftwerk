import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

  test("while a run is under way the rail's row says so, and the list it shows leads with the run", async ({ page }) => {
    // Lukas, 2026-12-13: the lit glyph led to a list of workflows in which the run was nowhere.
    const live = `2025-04-04-1200-00-${FLOW}`;
    const dir = path.join(fixture(), "output", "runs", live);
    // Stamped now, so it counts as under way and not as stale.
    const ts = new Date().toISOString();
    mkdirSync(dir, { recursive: true });
    const events = [{ event: "run_start", ts, workflow: FLOW, request: "live probe", steps: [{ name: "go", kind: "script" }] }, { event: "phase_start", ts, phase: "go", kind: "script" }];
    writeFileSync(path.join(dir, "trace.jsonl"), events.map((e) => JSON.stringify(e)).join("\n") + "\n");
    try {
      await page.goto("/#/");
      const flows = page.locator(".rail").getByRole("group", { name: "Triggers" }).locator("[data-triggers='workflows']");
      const link = flows.getByRole("link", { name: /Workflows/ });
      // In words, in place of how many workflows there are; the tooltip names the one.
      await expect(link.locator(".trigger-live")).toHaveText("1 running");
      await expect(link.locator(".section-count")).toHaveCount(0);
      await expect(link).toHaveAttribute("title", new RegExp(`^${FLOW}: 1 running — show it and the workflows in the list$`));

      // The list the row shows: the run first, under "Now", then the workflows — the one that runs says so.
      await link.click();
      await expect(page).toHaveURL(/kind=workflows/);
      const rows = page.locator(".artifact-row");
      await expect(rows.first()).toHaveAttribute("data-key", `runs:${live}`);
      await expect(rows.first()).toHaveAttribute("data-live", "working");
      await expect(page.locator(".list-day").first()).toHaveText("Now");
      const flow = page.locator(`.artifact-row[data-key='workflows:${FLOW}']`);
      await expect(flow).toHaveText(/running\s*$/);
      // Only that run: the ones that went through stay behind the runs filter.
      await expect(page.locator(".artifact-row[data-artifact='runs']")).toHaveCount(1);
      await expect(page.locator(".artifact-row:not([data-artifact='workflows']):not([data-artifact='runs'])")).toHaveCount(0);

      // One click to the run, the list still the workflows'.
      await rows.first().click();
      await expect(page).toHaveURL(new RegExp(`open=runs(:|%3A)${live}`));
      await expect(page).toHaveURL(/kind=workflows/);
      await expect(page.getByRole("complementary", { name: "Preview" }).getByRole("heading", { level: 2, name: FLOW })).toBeVisible();

      // It ends: the row says how many workflows there are again; the run, still open, keeps its row and is no longer under "Now".
      const end = new Date().toISOString();
      appendFileSync(path.join(dir, "trace.jsonl"), [{ event: "phase_end", ts: end, phase: "go", status: "ok", stats: { durationMs: 10, attempts: 1 } }, { event: "run_summary", ts: end, total: { durationMs: 10 } }].map((e) => JSON.stringify(e)).join("\n") + "\n");
      await expect(link.locator(".trigger-live")).toHaveCount(0);
      await expect(link.locator(".section-count")).toHaveText(/^[1-9]\d*$/);
      await expect(flow).not.toHaveText(/running\s*$/);
      const run = page.locator(`.artifact-row[data-key='runs:${live}']`);
      await expect(run).toBeVisible();
      await expect(run).not.toHaveAttribute("data-live");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a skill is run by a chat's turn: while the turn its command started works or waits, the Skills row says so and the list leads with the chat — not in the turns after it", async ({ page, request }) => {
    // Lukas, 2026-12-13: "it's possible to run a skill too, there is a starts a new chat". The turn is the skill's
    // (`TurnOrigin` on the server), in any chat its command is typed in; the chat is not for good.
    const dir = path.join(fixture(), "skills", "trigger-skill");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "SKILL.md"), "---\nname: trigger-skill\ndescription: for the rail\n---\n# Probe\n");
    const id = ((await (await request.post("/api/chats", { data: { agent: "claude", scope: { kind: "kraftwerk" } } })).json()) as { id: string }).id;
    try {
      await request.patch(`/api/chats/${id}`, { data: { title: "skill chat" } });
      await page.goto(`/#/agents/chats/${id}`);
      const skills = page.locator(".rail").getByRole("group", { name: "Triggers" }).locator("[data-triggers='skills']");
      const link = skills.getByRole("link", { name: /Skills/ });
      await expect(link).toBeVisible();
      // Nothing of this skill is going on. (By its name, not by the row at rest: the fixture is every spec's.)
      await expect(link).not.toHaveAttribute("title", /trigger-skill/);

      // The fake agent asks before it runs something: the chat waits for you, and so does the skill it runs.
      const box = page.getByRole("region", { name: "Conversation" }).getByRole("textbox").last();
      await box.fill("/trigger-skill think, run and ask");
      await box.press("Enter");
      const perm = page.locator(".perm-card.pending", { hasText: "Run npm install" });
      await expect(perm).toBeVisible();
      await expect(link.locator(".trigger-live")).toHaveText("needs you");
      await expect(link).toHaveAttribute("title", /^\/trigger-skill: needs you — /);

      // The list the row shows: the chat first, then the skills — the one that is run says what it waits for.
      await link.click();
      await expect(page).toHaveURL(/kind=skills/);
      const rows = page.locator(".artifact-row");
      const chat = page.locator(`.artifact-row[data-key='chats:${id}']`);
      await expect(rows.first()).toHaveAttribute("data-key", `chats:${id}`);
      await expect(rows.first()).toHaveAttribute("data-live", "waiting");
      const skill = page.locator(".artifact-row[data-key='skills:trigger-skill']");
      await expect(skill).toHaveText(/needs approval\s*$/);
      await expect(skill.locator(".kw-signal")).toHaveAttribute("data-state", "waiting");

      // Answered, the turn ends: the chat is no row of the skills' list, the skill is at rest.
      await perm.getByRole("button", { name: "Allow", exact: true }).click();
      await expect(chat).toHaveCount(0);
      await expect(skill).not.toHaveText(/needs approval\s*$/);
      await expect(link).not.toHaveAttribute("title", /trigger-skill/);

      // The conversation goes on with a message that is no command: the chat waits again, the skill does not run.
      await box.fill("think, run and ask again");
      await box.press("Enter");
      await expect(page.locator(".perm-card.pending", { hasText: "Run npm install" })).toBeVisible();
      await expect(skill.locator(".kw-signal")).not.toHaveAttribute("data-state", "waiting");
      await expect(skill).not.toHaveText(/needs approval\s*$/);
      await expect(chat).toHaveCount(0);
      await expect(link).not.toHaveAttribute("title", /trigger-skill/);
    } finally {
      await request.delete(`/api/chats/${id}`);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a routine runs while the turn it started does: its row and the Routines row say so, and a message somebody adds to that chat later is not the routine running", async ({ page, request }) => {
    const KEY = "routines:trigger-owner:nightly-probe";
    const { chatId } = (await (await request.post("/api/agents/trigger-owner/routines/nightly-probe/run")).json()) as { chatId: string };
    expect(chatId).toBeTruthy();
    const waits = async (): Promise<boolean> => !!((await (await request.get("/api/chats")).json()) as { chats: { id: string; awaitingApproval: boolean }[] }).chats.find((c) => c.id === chatId)?.awaitingApproval;
    const allow = async (): Promise<void> => {
      const { events } = (await (await request.get(`/api/chats/${chatId}`)).json()) as { events: { type: string; requestId?: string }[] };
      const asked = events.filter((e) => e.type === "permission_request").pop();
      expect((await request.post(`/api/chats/${chatId}/permission`, { data: { requestId: asked?.requestId, optionId: "allow" } })).ok()).toBeTruthy();
    };
    try {
      await expect.poll(waits).toBe(true);
      await page.goto("/#/");
      const link = page.locator(".rail").getByRole("group", { name: "Triggers" }).locator("[data-triggers='routines']").getByRole("link", { name: /Routines/ });
      await expect(link.locator(".trigger-live")).toHaveText("needs you");
      await expect(link).toHaveAttribute("title", /Nightly probe.*: needs you — /);

      // The list the row shows: the run's chat first, then the routines — the one that runs says what it waits for.
      await link.click();
      await expect(page).toHaveURL(/kind=routines/);
      const chat = page.locator(`.artifact-row[data-key='chats:${chatId}']`);
      await expect(chat).toHaveAttribute("data-live", "waiting");
      const row = page.locator(`.artifact-row[data-key='${KEY}']`);
      await expect(row).toHaveText(/needs approval\s*$/);
      await expect(row.locator(".kw-signal")).toHaveAttribute("data-state", "waiting");

      // The run ends: the routine says when it fires next, its chat is no row of the routines' list.
      await allow();
      await expect(row).not.toHaveText(/needs approval\s*$/);
      await expect(chat).toHaveCount(0);
      await expect(link).not.toHaveAttribute("title", /Nightly probe/);

      // Somebody goes on in that chat: it waits for an answer again — a conversation, which the routine is not running.
      expect((await request.post(`/api/chats/${chatId}/message`, { data: { text: "think, run and ask again" } })).ok()).toBeTruthy();
      await expect.poll(waits).toBe(true);
      // The list has heard of it: unfiltered, the chat is under way. The routine's row is as it was.
      await expect(row.locator(".kw-signal")).not.toHaveAttribute("data-state", "waiting");
      await expect(row).not.toHaveText(/needs approval\s*$/);
      await expect(chat).toHaveCount(0);
      await expect(link).not.toHaveAttribute("title", /Nightly probe/);
      await link.click();
      await expect(page).not.toHaveURL(/kind=/);
      await expect(chat).toHaveAttribute("data-live", "waiting");
      await expect(link).not.toHaveAttribute("title", /Nightly probe/);
      await link.click();
      await expect(row).toBeVisible();
      await expect(row).not.toHaveText(/needs approval\s*$/);
      await expect(chat).toHaveCount(0);
    } finally {
      await request.delete(`/api/chats/${chatId}`);
    }
  });
});
