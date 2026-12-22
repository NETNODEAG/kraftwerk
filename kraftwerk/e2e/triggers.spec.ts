import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { closeMenu, kinds, showOnly } from "./nav.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (): string => (JSON.parse(readFileSync(path.join(here, ".fixture.json"), "utf8")) as { root: string }).root;

/**
 * Routines, workflows and skills are triggers (web/src/artifacts.tsx `TRIGGER_KINDS`): they start something and
 * hold no work. They are kinds of the list's filter; unfiltered, the list keeps to the work they start.
 */
/** Looks at a trigger's row in the filter's menu: the menu is opened for it and closed again. */
const onTrigger = async (page: Page, kind: string, check: (row: Locator) => Promise<void>): Promise<void> => {
  await check((await kinds(page)).locator(`[data-triggers='${kind}']`).getByRole("button", { name: `Show only ${kind}`, exact: true }));
  await closeMenu(page);
};
test.describe("triggers in the list's filter", () => {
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

  test("Home has what was used last under the composer: what was opened leads, a run stands for its workflow, no chats", async ({ page }) => {
    await page.goto("/#/");
    // Opened, wherever from, a thing leads what was used last; the newest is first.
    await page.goto(`/#/workflows/${FLOW}`);
    const preview = page.locator(".col-page");
    await expect(page.locator(".thing-bar").getByRole("heading", { level: 2, name: FLOW })).toBeVisible();
    await page.goto(`/#/agents/trigger-owner`);
    await expect(page.locator(".ctx .pane-head .ctx-edit")).toBeVisible();
    await page.goto("/#/");
    const recent = page.locator(".recently-used");
    const cards = recent.locator("[data-recent]");
    await expect(cards.first()).toHaveAttribute("data-recent", "agents:trigger-owner");
    await expect(cards.nth(1)).toHaveAttribute("data-recent", `workflows:${FLOW}`);
    await expect(cards.nth(1)).toContainText("Workflow");
    expect(await cards.count()).toBeLessThanOrEqual(6);
    // Home opens with a greeting, over the composer.
    await expect(page.locator(".greeting")).toContainText(/^Good (morning|afternoon|evening)/);
    // When a row of the list last changed is there when it is pointed at.
    const when = page.locator(`.artifact-row[data-key='runs:${runs[1]}']`).locator(".row-when");
    await page.mouse.move(0, 0);
    await expect(when).toBeHidden();
    await page.locator(`.artifact-row[data-key='runs:${runs[1]}']`).hover();
    await expect(when).toBeVisible();
    // No chat among them: they are the list's.
    await expect(recent.locator("[data-recent^='chats:']")).toHaveCount(0);
    // What happened is a link away, under it.
    expect((await recent.boundingBox())!.y).toBeLessThan((await page.getByRole("link", { name: "All activity" }).boundingBox())!.y);

    // A workflow opens on its page with its form to run it (not run here: the click on Home starts nothing by itself).
    await cards.nth(1).click();
    await expect(page).toHaveURL(new RegExp(`#/workflows/${FLOW}$`));
    await expect(preview.locator(".run-form")).toBeVisible();
    // A run stands for its workflow, which leads now.
    await page.goto(`/#/runs/${runs[1]}`);
    await page.goto("/#/");
    await expect(cards.first()).toHaveAttribute("data-recent", `workflows:${FLOW}`);
    await expect(recent.locator(`[data-recent='workflows:${FLOW}']`)).toHaveCount(1);
  });

  test("routines, workflows and skills are kinds of the list's filter; the list by itself shows the newest run of a workflow, not the workflow", async ({ page }) => {
    await page.goto("/#/");
    const menu = await kinds(page);
    await expect(menu.locator("[data-triggers]")).toHaveCount(3);
    await expect(menu.locator("[data-triggers]").evaluateAll((els) => els.map((e) => e.getAttribute("data-triggers")))).resolves.toEqual(["routines", "skills", "workflows"]);
    await closeMenu(page);

    // A row counts what the place has, in the glyph the list uses for the kind; it holds no rows of its own.
    await onTrigger(page, "workflows", (link) => expect(link.locator(".kw-signal")).toHaveAttribute("data-glyph", "workflows"));
    await onTrigger(page, "workflows", (link) => expect(link.locator(".section-count")).toHaveText(/^[1-9]\d*$/));

    // Unfiltered, the list keeps to the work: no row for a trigger; of the workflow's two runs, the newer has the row.
    await expect(page.locator(".artifact-row[data-artifact='workflows'], .artifact-row[data-artifact='routines'], .artifact-row[data-artifact='skills']")).toHaveCount(0);
    await expect(page.locator(`.artifact-row[data-key='runs:${runs[1]}']`)).toBeVisible();
    await expect(page.locator(`.artifact-row[data-key='runs:${runs[0]}']`)).toHaveCount(0);

    // Filtered to workflows: the list shows the workflows, and only them, and the filter says so.
    await showOnly(page, "workflows");
    await expect(page).toHaveURL(/kind=workflows/);
    await expect(page.locator(".kind-filter")).toContainText("Workflows");
    const row = page.locator(`.artifact-row[data-key='workflows:${FLOW}']`);
    await expect(row).toBeVisible();
    await expect(page.locator(".artifact-row:not([data-artifact='workflows'])")).toHaveCount(0);
    // One opens on its page: the workflow's launcher.
    await row.click();
    await expect(page).toHaveURL(new RegExp(`#/workflows/${FLOW}$`));
    await expect(page.locator(".col-page").getByRole("button", { name: "Run", exact: true })).toBeVisible();

    // Routines: each says when it fires next.
    // The workflow stays open while the list beside it is filtered.
    const filter = page.locator(".kind-filter");
    await showOnly(page, "routines");
    await expect(filter).toContainText("Routines");
    await expect(page).toHaveURL(new RegExp(`#/workflows/${FLOW}$`));
    await expect(page.locator(".artifact-row[data-artifact='routines']", { hasText: "Nightly probe" })).toContainText(/in \d+[mhd]|now/);
    // Picked again, or "show everything" beside the filter: the list is back to everything.
    await showOnly(page, "routines");
    await expect(filter).toContainText("Everything");
    await page.goto("/#/");
    await showOnly(page, "skills");
    await expect(page).toHaveURL(/kind=skills/);
    await page.getByRole("button", { name: "show everything" }).click();
    await expect(page).not.toHaveURL(/kind=/);
    await expect(page.locator(`.artifact-row[data-key='runs:${runs[1]}']`)).toBeVisible();
  });

  test("while a run is under way the filter's row says so, and the list it shows leads with the run", async ({ page }) => {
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
      // In words, in place of how many workflows there are; the tooltip names the one.
      await onTrigger(page, "workflows", (link) => expect(link.locator(".trigger-live")).toHaveText("1 running"));
      await onTrigger(page, "workflows", (link) => expect(link.locator(".section-count")).toHaveCount(0));
      await onTrigger(page, "workflows", (link) => expect(link).toHaveAttribute("title", new RegExp(`^${FLOW}: 1 running — show it and the workflows in the list$`)));

      // The list the row shows: the run first, under "Now", then the workflows — the one that runs says so.
      await showOnly(page, "workflows");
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
      await expect(page).toHaveURL(new RegExp(`#/runs/${live}$`));
      await expect(page.locator(".kind-filter")).toContainText("Workflows");
      await expect(page.locator(".thing-bar").getByRole("heading", { level: 2, name: FLOW })).toBeVisible();

      // It ends: the row says how many workflows there are again; the run, still open, keeps its row and is no longer under "Now".
      const end = new Date().toISOString();
      appendFileSync(path.join(dir, "trace.jsonl"), [{ event: "phase_end", ts: end, phase: "go", status: "ok", stats: { durationMs: 10, attempts: 1 } }, { event: "run_summary", ts: end, total: { durationMs: 10 } }].map((e) => JSON.stringify(e)).join("\n") + "\n");
      await onTrigger(page, "workflows", (link) => expect(link.locator(".trigger-live")).toHaveCount(0));
      await onTrigger(page, "workflows", (link) => expect(link.locator(".section-count")).toHaveText(/^[1-9]\d*$/));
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
      await onTrigger(page, "skills", (link) => expect(link).toBeVisible());
      // Nothing of this skill is going on. (By its name, not by the row at rest: the fixture is every spec's.)
      await onTrigger(page, "skills", (link) => expect(link).not.toHaveAttribute("title", /trigger-skill/));

      // The fake agent asks before it runs something: the chat waits for you, and so does the skill it runs.
      const box = page.getByRole("region", { name: "Conversation" }).getByRole("textbox").last();
      await box.fill("/trigger-skill think, run and ask");
      await box.press("Enter");
      const perm = page.locator(".perm-card.pending", { hasText: "Run npm install" });
      await expect(perm).toBeVisible();
      await onTrigger(page, "skills", (link) => expect(link.locator(".trigger-live")).toHaveText("needs you"));
      await onTrigger(page, "skills", (link) => expect(link).toHaveAttribute("title", /^\/trigger-skill: needs you — /));

      // The list the row shows: the chat first, then the skills — the one that is run says what it waits for.
      await showOnly(page, "skills");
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
      await onTrigger(page, "skills", (link) => expect(link).not.toHaveAttribute("title", /trigger-skill/));

      // The conversation goes on with a message that is no command: the chat waits again, the skill does not run.
      await box.fill("think, run and ask again");
      await box.press("Enter");
      await expect(page.locator(".perm-card.pending", { hasText: "Run npm install" })).toBeVisible();
      await expect(skill.locator(".kw-signal")).not.toHaveAttribute("data-state", "waiting");
      await expect(skill).not.toHaveText(/needs approval\s*$/);
      await expect(chat).toHaveCount(0);
      await onTrigger(page, "skills", (link) => expect(link).not.toHaveAttribute("title", /trigger-skill/));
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
      await onTrigger(page, "routines", (link) => expect(link.locator(".trigger-live")).toHaveText("needs you"));
      await onTrigger(page, "routines", (link) => expect(link).toHaveAttribute("title", /Nightly probe.*: needs you — /));

      // The list the row shows: the run's chat first, then the routines — the one that runs says what it waits for.
      await showOnly(page, "routines");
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
      await onTrigger(page, "routines", (link) => expect(link).not.toHaveAttribute("title", /Nightly probe/));

      // Somebody goes on in that chat: it waits for an answer again — a conversation, which the routine is not running.
      expect((await request.post(`/api/chats/${chatId}/message`, { data: { text: "think, run and ask again" } })).ok()).toBeTruthy();
      await expect.poll(waits).toBe(true);
      // The list has heard of it: unfiltered, the chat is under way. The routine's row is as it was.
      await expect(row.locator(".kw-signal")).not.toHaveAttribute("data-state", "waiting");
      await expect(row).not.toHaveText(/needs approval\s*$/);
      await expect(chat).toHaveCount(0);
      await onTrigger(page, "routines", (link) => expect(link).not.toHaveAttribute("title", /Nightly probe/));
      await showOnly(page, "routines");
      await expect(page).not.toHaveURL(/kind=/);
      await expect(chat).toHaveAttribute("data-live", "waiting");
      await onTrigger(page, "routines", (link) => expect(link).not.toHaveAttribute("title", /Nightly probe/));
      await showOnly(page, "routines");
      await expect(row).toBeVisible();
      await expect(row).not.toHaveText(/needs approval\s*$/);
      await expect(chat).toHaveCount(0);
    } finally {
      await request.delete(`/api/chats/${chatId}`);
    }
  });
});
