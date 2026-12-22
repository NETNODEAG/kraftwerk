import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { artifacts, closeMenu, goHome, kinds, navButton, routines, showOnly } from "./nav.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (): string => (JSON.parse(readFileSync(path.join(here, ".fixture.json"), "utf8")) as { root: string }).root;

/**
 * The list of a place (the second column): everything in the workspace —
 * here a project's deck and a contact — newest first, with a tile per
 * enabled kind that filters and makes a new one, and a filter by title; a
 * row shows the thing beside the chat. No agent is involved.
 */
test.describe("artifacts", () => {
  const PROJECT = "artifacts-probe";
  const on = { projects: { enabled: true }, presentations: { enabled: true }, contacts: { enabled: true } };
  const off = { projects: { enabled: false }, presentations: { enabled: false }, contacts: { enabled: false } };
  test.beforeAll(async ({ request }) => {
    expect((await request.put("/api/settings", { data: on })).ok()).toBeTruthy();
    expect((await request.post("/api/projects", { data: { title: "Artifacts probe", slug: PROJECT } })).status()).toBe(201);
    expect((await request.post("/api/presentations", { data: { title: "Quarterly review", slug: "quarterly-review", project: PROJECT } })).ok()).toBeTruthy();
    // A second later, so the contact is the newest.
    await new Promise((r) => setTimeout(r, 1_100));
    expect((await request.post("/api/contacts", { data: { title: "Erika Muster" } })).ok()).toBeTruthy();
  });
  test.afterAll(async ({ request }) => {
    await request.delete(`/api/presentations/quarterly-review?project=${PROJECT}`);
    await request.delete("/api/contacts/erika-muster");
    await request.delete(`/api/projects/${PROJECT}`);
    await request.put("/api/settings", { data: off });
  });

  test("lists what was made, filters by kind, searches, opens a row", async ({ page }) => {
    await page.goto("/#/agents/chats");
    await goHome(page);
    await expect(page).toHaveURL(/#\/$/);
    await expect(navButton(page, "home")).toHaveAttribute("aria-current", "page");
    // Home is the workspace: its name heads the sidebar, its overview takes the workpane; Ralv's composer is one click off.
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/fixture/);
    await expect(page.getByRole("region", { name: "Conversation" })).toHaveCount(0);
    await expect(page.locator(".space-title").getByRole("link", { name: "Start a new chat" })).toHaveAttribute("href", "#/agents/chats");

    // The filter's menu: a row per enabled kind, with a + to make a new one; apps are missing while vibeables are off.
    const tiles = await kinds(page);
    await expect(tiles.getByRole("link", { name: "New slides" })).toHaveAttribute("href", "#/presentations/new");
    // Most kinds are made in a window over Home: the + is a button; closing it leaves Home as it was.
    await tiles.getByRole("button", { name: "New contact" }).click();
    const making = page.getByRole("dialog", { name: "New contact" });
    await expect(making.getByRole("textbox", { name: "Contact title" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(making).toHaveCount(0);
    await expect(page).toHaveURL(/#\/$/);
    await expect((await kinds(page)).getByRole("button", { name: "Show only apps" })).toHaveCount(0);
    await closeMenu(page);

    const rows = page.locator(".artifact-row");
    await expect(rows.filter({ hasText: "Quarterly review" })).toContainText("Artifacts probe");
    await expect(rows.first()).toContainText("Erika Muster");

    // The filter: a kind picked shows only it and names the button; picked again (or "show everything") everything.
    await showOnly(page, "contacts");
    await expect(page.locator(".kind-filter")).toContainText("Contacts");
    await expect(rows.filter({ hasText: "Quarterly review" })).toHaveCount(0);
    await expect(rows.filter({ hasText: "Erika Muster" })).toBeVisible();
    await expect((await kinds(page)).getByRole("button", { name: "Show only contacts" })).toHaveAttribute("aria-pressed", "true");
    await showOnly(page, "contacts");
    await expect(page.locator(".kind-filter")).toContainText("Everything");
    await expect(rows.filter({ hasText: "Quarterly review" })).toHaveCount(1);

    await page.getByRole("button", { name: "Filter the list" }).click();
    await page.getByRole("searchbox", { name: "Filter the list" }).fill("quarterly");
    await expect(rows).toHaveCount(1);

    // Nothing picked: the workspace's own context is beside the chat.
    const preview = page.getByRole("complementary", { name: "Preview" });
    await expect(preview).toHaveCount(0);
    await expect(page.getByRole("complementary", { name: "Context" }).getByRole("region", { name: "Overview" })).toBeVisible();
    // A row selects: the deck shows in the workpane, its slides drawn; "full width" gives it the room, on its own page.
    await rows.first().click();
    await expect(page).toHaveURL(/#\/\?open=presentations/);
    await expect(rows.first()).toHaveAttribute("aria-current", "true");
    await expect(preview.getByRole("heading", { level: 2, name: "Quarterly review" })).toBeVisible();
    await expect(preview.locator("[data-slide]")).toHaveCount(2);
    await preview.getByRole("link", { name: "Full width", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/presentations/quarterly-review$`));
    await expect(page.getByRole("navigation", { name: "Full width" })).toBeVisible();
  });

  test("Artifacts is for using what was made: a deck's row says Present and leads to present mode", async ({ page }) => {
    await page.goto("/#/");
    const made = await artifacts(page);
    const deck = made.locator(`[data-artifact='presentations:${PROJECT}:quarterly-review']`).locator("xpath=..");
    const present = deck.locator(".deck-present");
    // Always there, not only on hover.
    await expect(present).toBeVisible();
    await expect(present).toHaveAttribute("href", `#/projects/${PROJECT}/presentations/quarterly-review/present`);
    await present.click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}/presentations/quarterly-review/present$`));
  });

  test("a contact shows on the right, to edit in place; close brings the workspace's context back", async ({ page }) => {
    await page.goto("/#/");
    await page.locator(".artifact-row", { hasText: "Erika Muster" }).click();
    const preview = page.getByRole("complementary", { name: "Preview" });
    await expect(preview.getByRole("heading", { level: 2, name: "Erika Muster" })).toBeVisible();
    await expect(preview.locator("input").first()).toBeVisible();
    await preview.getByRole("link", { name: "Close the preview" }).click();
    await expect(page).toHaveURL(/#\/$/);
    await expect(preview).toHaveCount(0);
    await expect(page.getByRole("complementary", { name: "Context" })).toBeVisible();
  });

  test("contacts are a tab of the workpane beside Files: everyone with their organisation, found by typing, the one picked beside the list with its ways out", async ({ page, request }) => {
    expect((await request.post("/api/contacts", { data: { title: "Tabs Probe", org: "Probe AG", role: "CTO", email: "tabs@probe.example", phone: "+41 44 555 01 01", url: "https://probe.example" } })).ok()).toBeTruthy();
    const chat = (await (await request.post("/api/chats", { data: { scope: { kind: "general" } } })).json()) as { id: string };
    try {
      await page.goto("/#/");
      const tab = page.locator(".place-views [data-tab='contacts']");
      await expect(page.locator(".place-views [data-tab]")).toHaveCount(3);
      await tab.click();
      await expect(page).toHaveURL(/#\/\?kind=contacts$/);
      await expect(tab).toHaveAttribute("aria-current", "true");
      await expect(page.locator(".place-views [data-tab='overview']")).not.toHaveAttribute("aria-current", "true");
      // The list beside it shows the contacts too.
      await expect(page.locator(".kind-filter")).toContainText("Contacts");
      const all = page.getByRole("complementary", { name: "Preview" }).getByRole("region", { name: "Contacts" });
      await expect(all.getByRole("link", { name: "New contact" })).toHaveAttribute("href", "#/contacts/new");

      // A row says who somebody is with, and has the ways out: the website in a new tab, the phone, the mail.
      const row = all.locator("li, div").filter({ has: page.locator("[data-contact='tabs-probe']") }).last();
      await expect(all.locator("[data-contact='tabs-probe']")).toContainText("Probe AG · CTO");
      await expect(row.locator("[data-out='web']")).toHaveAttribute("href", "https://probe.example");
      await expect(row.locator("[data-out='web']")).toHaveAttribute("target", "_blank");
      await expect(row.locator("[data-out='phone']")).toHaveAttribute("href", "tel:+41445550101");
      await expect(row.locator("[data-out='mail']")).toHaveAttribute("href", "mailto:tabs@probe.example");
      // Found by typing: the name, the organisation, the role.
      await all.getByRole("searchbox", { name: "Find a contact" }).fill("probe ag");
      await expect(all.locator("[data-contact]")).toHaveCount(1);
      await all.getByRole("searchbox", { name: "Find a contact" }).fill("");
      await expect(all.locator("[data-contact='erika-muster']")).toBeVisible();

      // Picked, the contact is beside the list: its fields to edit, the ways out beside them. The tab stays in front.
      await all.locator("[data-contact='tabs-probe']").click();
      await expect(page).toHaveURL(/kind=contacts&open=contacts%3Atabs-probe$/);
      const pane = page.locator(".contact-pane");
      await expect(pane.getByRole("textbox", { name: "Contact title" })).toHaveValue("Tabs Probe");
      await expect(all.locator("[data-contact='erika-muster']")).toBeVisible();
      await expect(tab).toHaveAttribute("aria-current", "true");
      await expect(page.locator(".place-views [data-thing]")).toHaveCount(0);
      await expect(pane.locator("[data-out='web']")).toHaveAttribute("href", "https://probe.example");
      await expect(pane.locator("[data-out='phone']")).toHaveAttribute("href", "tel:+41445550101");
      await pane.getByRole("textbox", { name: "Organisation" }).fill("Probe Group");
      await pane.getByRole("button", { name: "Save" }).click();
      await expect(pane.getByText("Saved", { exact: true })).toBeVisible();
      await expect(all.locator("[data-contact='tabs-probe']")).toContainText("Probe Group · CTO");
      // Closed, the list has the width again.
      await pane.getByRole("link", { name: "Close the preview" }).click();
      await expect(page).toHaveURL(/#\/\?kind=contacts$/);
      await expect(pane).toHaveCount(0);

      // Files leaves the contacts: the list is everything again.
      await page.locator(".place-views [data-tab='files']").click();
      await expect(page).toHaveURL(/#\/\?view=files$/);
      await expect(page.locator(".kind-filter")).toContainText("Everything");
      // From a chat the tab goes to the place's contacts.
      await page.goto(`/#/agents/chats/${chat.id}`);
      await tab.click();
      await expect(page).toHaveURL(/#\/\?kind=contacts$/);
      await expect(all).toBeVisible();
    } finally {
      await request.delete(`/api/chats/${chat.id}`);
      await request.delete("/api/contacts/tabs-probe");
    }
  });

  test("places: a map of all of them; a place zooms in with its details", async ({ page, request }) => {
    expect((await request.put("/api/settings", { data: { places: { enabled: true } } })).ok()).toBeTruthy();
    expect((await request.post("/api/places", { data: { title: "Map probe office", lat: 47.05, lng: 8.3 } })).ok()).toBeTruthy();
    expect((await request.post("/api/places", { data: { title: "Map probe depot", lat: 46.95, lng: 7.45 } })).ok()).toBeTruthy();
    try {
      await page.goto("/#/");
      await showOnly(page, "places");
      await expect(page).toHaveURL(/#\/\?kind=places$/);
      const preview = page.getByRole("complementary", { name: "Preview" });
      const map = preview.getByRole("region", { name: "Map of the places" });
      await expect(map).toBeVisible();
      await expect(map.locator("path.leaflet-interactive")).toHaveCount(2);
      // The places are a tab of the workpane too, beside Files: the same view, and away from it the list is everything again.
      const tab = page.locator(".place-views [data-tab='places']");
      await expect(tab).toHaveAttribute("aria-current", "true");
      await expect(page.locator(".place-views [data-tab='events']")).toHaveCount(0);
      await page.locator(".place-views [data-tab='overview']").click();
      await expect(page).toHaveURL(/#\/$/);
      await expect(map).toHaveCount(0);
      await tab.click();
      await expect(page).toHaveURL(/#\/\?kind=places$/);
      await expect(map).toBeVisible();
      await page.locator(".artifact-row", { hasText: "Map probe office" }).click();
      await expect(page).toHaveURL(/kind=places&open=places%3Amap-probe-office/);
      await expect(preview.getByRole("heading", { level: 2, name: "Map probe office" })).toBeVisible();
      // The place picked is part of the Places tab: the tab stays in front, no tab of its own.
      await expect(tab).toHaveAttribute("aria-current", "true");
      await expect(page.locator(".place-views [data-thing]")).toHaveCount(0);
      await expect(map.locator(".leaflet-tooltip")).toHaveText("Map probe office");
      // A dot on the map selects its place.
      await map.locator("path[data-place='map-probe-depot']").dispatchEvent("click");
      await expect(page).toHaveURL(/open=places%3Amap-probe-depot/);
    } finally {
      await request.delete("/api/places/map-probe-office");
      await request.delete("/api/places/map-probe-depot");
      await request.put("/api/settings", { data: { places: { enabled: false } } });
    }
  });

  test("events: a month calendar; an event shows its month and details", async ({ page, request }) => {
    expect((await request.put("/api/settings", { data: { events: { enabled: true } } })).ok()).toBeTruthy();
    expect((await request.post("/api/events", { data: { title: "Cal probe launch", start: "2026-03-10T14:00", end: "2026-03-11" } })).ok()).toBeTruthy();
    try {
      await page.goto("/#/");
      await showOnly(page, "events");
      const preview = page.getByRole("complementary", { name: "Preview" });
      const cal = preview.getByRole("region", { name: "Calendar of the events" });
      await expect(cal).toBeVisible();
      await page.locator(".artifact-row", { hasText: "Cal probe launch" }).click();
      // Its month, on both days it spans, with the time on the first.
      await expect(cal.getByRole("heading")).toContainText("2026");
      await expect(cal.locator("[data-day='2026-03-10'] [data-event='2026-03-10-cal-probe-launch']")).toContainText("14:00");
      await expect(cal.locator("[data-day='2026-03-11'] [data-event='2026-03-10-cal-probe-launch']")).toHaveAttribute("aria-pressed", "true");
      await expect(preview.getByRole("heading", { level: 2, name: "Cal probe launch" })).toBeVisible();
      await cal.getByRole("button", { name: "Next month" }).click();
      await expect(cal.locator("[data-event='2026-03-10-cal-probe-launch']")).toHaveCount(0);
    } finally {
      await request.delete("/api/events/2026-03-10-cal-probe-launch");
      await request.put("/api/settings", { data: { events: { enabled: false } } });
    }
  });

  test("a project lists only what is in it; picked things show beside its chat", async ({ page }) => {
    await page.goto(`/#/projects/${PROJECT}`);
    await expect(page.getByRole("heading", { level: 1, name: "Artifacts probe" })).toBeVisible();
    // The list is the workspace's until it is narrowed to the project, by the line above it.
    await page.locator(".list-context").click();
    const tiles = await kinds(page);
    await expect(tiles.getByRole("button", { name: "Show only presentations" })).toBeVisible();
    // Skills belong to the workspace, and every session in a project can use them: the filter has them as on Home, the project's own stream has none (a trigger is a filter away).
    await expect(tiles.getByRole("button", { name: "Show only skills" })).toBeVisible();
    await closeMenu(page);
    await expect(page.locator(".artifact-row[data-artifact='skills']")).toHaveCount(0);
    const rows = page.locator(".artifact-row");
    await expect(rows.filter({ hasText: "Quarterly review" })).toBeVisible();
    // The contact is the workspace's, and the project does not link to it.
    await expect(rows.filter({ hasText: "Erika Muster" })).toHaveCount(0);
    // Nothing picked: the project's context stays on the right.
    await expect(page.locator(".ctx").getByRole("region", { name: "Overview" })).toBeVisible();

    await rows.filter({ hasText: "Quarterly review" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}\\?open=presentations`));
    const preview = page.getByRole("complementary", { name: "Preview" });
    await expect(preview.getByRole("heading", { level: 2, name: "Quarterly review" })).toBeVisible();
    await preview.getByRole("link", { name: "Close the preview" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${PROJECT}$`));
  });

  test("workflows are artifacts too: a tile, rows, and the workflow's own view on the right", async ({ page }) => {
    const dir = path.join(fixture(), "workflows", "artifact-probe");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "workflow.yml"), "name: artifact-probe\ndescription: writes a stamp\nsteps:\n  - name: stamp\n    run: date > stamp.txt\n");
    const wf = { slug: "artifact-probe", name: "artifact-probe" };
    try {
    await page.goto("/#/");
    // Workflows are triggers: the filter shows them in the list.
    await showOnly(page, "workflows");
    await expect(page).toHaveURL(/kind=workflows/);
    const rows = page.locator(".artifact-row");
    await expect(rows.first()).toHaveAttribute("data-artifact", "workflows");
    await rows.filter({ hasText: wf!.name || wf!.slug }).first().click();
    const preview = page.getByRole("complementary", { name: "Preview" });
    await expect(preview.getByRole("heading", { level: 2, name: wf!.name || wf!.slug })).toBeVisible();
    await expect(preview.getByRole("link", { name: "Full width", exact: true })).toHaveAttribute("href", `#/workflows/${wf!.slug}`);
    // The workflow's own view, in the column.
    await expect(preview).toContainText("writes a stamp");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("runs are in the stream: the one under way is pinned under Now, a row shows the run on the right", async ({ page }) => {
    const root = fixture();
    const ids = ["2025-01-02-1000-00-stream-probe", "2025-01-02-1100-00-stream-probe"];
    const seed = (id: string, request: string, events: object[], ts: string) => {
      const dir = path.join(root, "output", "runs", id);
      mkdirSync(dir, { recursive: true });
      const all = [{ event: "run_start", ts, workflow: "stream-probe", request, steps: [{ name: "go", kind: "script" }] }, { event: "phase_start", ts, phase: "go", kind: "script" }, ...events];
      writeFileSync(path.join(dir, "trace.jsonl"), all.map((e) => JSON.stringify(e)).join("\n") + "\n");
    };
    const old = "2025-01-02T10:00:00Z";
    seed(ids[0], "finished batch", [{ event: "phase_end", ts: old, phase: "go", status: "ok", stats: { durationMs: 10, attempts: 1 } }, { event: "run_summary", ts: old, total: { durationMs: 10 } }], old);
    // Stamped now, so it counts as under way and not as stale.
    seed(ids[1], "live batch", [], new Date().toISOString());
    try {
      await page.goto("/#/");
      // The filter's menu comes in groups: what you work with, what came out, what the agents know. Everything first, then chats, the triggers (routines, skills, workflows) and their runs.
      const tiles = await kinds(page);
      await expect(tiles.locator("button[aria-pressed]").first()).toContainText("Everything");
      const order = await tiles.locator("[data-kind]").evaluateAll((els) => els.map((e) => e.getAttribute("data-kind")));
      expect(order.slice(0, 5)).toEqual(["chats", "routines", "skills", "workflows", "runs"]);
      await expect(tiles.getByRole("group", { name: "Create" }).getByRole("button", { name: "Show only workflow runs" })).toBeVisible();
      await expect(tiles.getByRole("group", { name: "Results" }).getByRole("button", { name: "Show only presentations" })).toBeVisible();
      await expect(tiles.getByRole("group", { name: "Context" }).getByRole("button", { name: "Show only knowledge" })).toBeVisible();
      await closeMenu(page);

      // Unfiltered, the run under way leads the stream.
      const rows = page.locator(".artifact-row");
      const live = rows.filter({ hasText: "live batch" });
      await expect(live).toHaveAttribute("data-live", "working");
      // Its tile is the run's signal: how far it is where its steps are known, working otherwise.
      await expect(live.locator(".kw-signal")).toHaveAttribute("data-glyph", "runs");
      await expect(live.locator(".kw-signal")).toHaveAttribute("data-state", /^(progress|working)$/);
      await expect(page.locator(".artifact-row[data-live]").first()).toBeVisible();
      // The stream is divided by time: what is going on now first, then the day things last changed.
      await expect(page.locator(".list-day").first()).toHaveText("Now");
      await expect(page.locator(".list-day").nth(1)).toHaveText(/^(Recent|Today|Yesterday|This week|Older)$/);
      // Of what a workflow started, the newest run has the row: the earlier one is behind the runs filter.
      await expect(rows.filter({ hasText: "finished batch" })).toHaveCount(0);

      await showOnly(page, "workflow runs");
      await expect(page).toHaveURL(/kind=runs/);
      await expect(rows.first()).toContainText("live batch");
      await expect(rows.filter({ hasText: "finished batch" })).not.toHaveAttribute("data-live");
      // One that went through says only when, and its glyph is at rest.
      await expect(rows.filter({ hasText: "finished batch" })).toHaveText(/Workflow run.*(just now|\d+[mhd]|\d\d-\d\d)\s*$/);
      await expect(rows.filter({ hasText: "finished batch" }).locator(".kw-signal")).toHaveAttribute("data-state", "idle");
      await rows.filter({ hasText: "finished batch" }).click();
      const preview = page.getByRole("complementary", { name: "Preview" });
      await expect(preview.getByRole("heading", { level: 2, name: "stream-probe" })).toBeVisible();
      await expect(preview.getByRole("link", { name: "Full width", exact: true })).toHaveAttribute("href", `#/runs/${ids[0]}`);
      await expect(preview).toContainText("finished batch");
    } finally {
      for (const id of ids) rmSync(path.join(root, "output", "runs", id), { recursive: true, force: true });
    }
  });

  test("knowledge bundles are artifacts too: the bundle's own view on the right", async ({ page }) => {
    const dir = path.join(fixture(), "knowledge", "artifact-notes");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "pricing.md"), "---\ntype: concept\ntitle: Pricing\n---\n\nWe bill monthly.\n");
    try {
      await page.goto("/#/");
      await showOnly(page, "knowledge");
      await expect(page).toHaveURL(/kind=knowledge/);
      const row = page.locator(".artifact-row", { hasText: "artifact-notes" });
      await expect(row).toContainText("concept");
      await row.click();
      const preview = page.getByRole("complementary", { name: "Preview" });
      await expect(preview.getByRole("heading", { level: 2, name: "artifact-notes" })).toBeVisible();
      await expect(preview.getByRole("link", { name: "Full width", exact: true })).toHaveAttribute("href", "#/knowledge/artifact-notes");
      await expect(preview).toContainText("Pricing");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("skills are artifacts too: the workspace's skill, its page on the right", async ({ page }) => {
    const dir = path.join(fixture(), "skills", "artifact-skill");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "SKILL.md"), "---\nname: artifact-skill\ndescription: writes the weekly digest\n---\n# Digest\n\nCollect the week's runs.\n");
    try {
      await page.goto("/#/");
      await showOnly(page, "skills");
      await expect(page).toHaveURL(/kind=skills/);
      const row = page.locator(".artifact-row", { hasText: "/artifact-skill" });
      await expect(row).toContainText("writes the weekly digest");
      await row.click();
      const preview = page.getByRole("complementary", { name: "Preview" });
      await expect(preview.getByRole("heading", { level: 2, name: "/artifact-skill" })).toBeVisible();
      await expect(preview.getByRole("link", { name: "Full width", exact: true })).toHaveAttribute("href", "#/skills/artifact-skill");
      await expect(preview).toContainText("Collect the week's runs.");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("repositories are artifacts while the feature is on: branch and state on the row, changes on the right", async ({ page, request }) => {
    await page.goto("/#/");
    await expect((await kinds(page)).getByRole("button", { name: "Show only repos" })).toHaveCount(0);

    const ROOT = "kraftwerk-data/artifact-repos";
    // Turning repos on ignores their root in .gitignore: the fixture is shared (git-sync counts its changes), so it goes back as it was.
    const ignore = path.join(fixture(), ".gitignore");
    const ignoreBefore = existsSync(ignore) ? readFileSync(ignore, "utf8") : null;
    const dir = path.join(fixture(), ROOT, "probe-repo");
    mkdirSync(dir, { recursive: true });
    const g = (...args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
    g("init", "-q", "-b", "main");
    g("config", "user.email", "probe@example.com");
    g("config", "user.name", "probe");
    g("config", "commit.gpgsign", "false");
    writeFileSync(path.join(dir, "README.md"), "# probe\n");
    g("add", ".");
    g("commit", "-qm", "first");
    writeFileSync(path.join(dir, "README.md"), "# probe\nchanged\n");
    expect((await request.put("/api/settings", { data: { repos: { enabled: true, root: ROOT } } })).ok()).toBeTruthy();
    try {
      await page.reload();
      await showOnly(page, "repos");
      await expect(page).toHaveURL(/kind=repos/);
      const row = page.locator(".artifact-row", { hasText: "probe-repo" });
      await expect(row).toContainText("main · 1 changed");
      await row.click();
      const preview = page.getByRole("complementary", { name: "Preview" });
      await expect(preview.getByRole("heading", { level: 2, name: "probe-repo" })).toBeVisible();
      await expect(preview.getByRole("link", { name: "Full width", exact: true })).toHaveAttribute("href", "#/repos/probe-repo");
      // The repo's editor, without its way back: the changed file against the last commit, and the commits.
      await expect(preview.locator(".repo-file[data-file='README.md']")).toBeVisible();
      await expect(preview.locator(".repo-code[data-mode=diff]")).toContainText("changed");
      await preview.getByRole("tab", { name: "Commits" }).click();
      await expect(preview.locator(".repo-commit")).toContainText("first");
      await expect(preview.getByRole("link", { name: "Repositories" })).toHaveCount(0);
    } finally {
      await request.put("/api/settings", { data: { repos: { enabled: false } } });
      rmSync(path.join(fixture(), ROOT), { recursive: true, force: true });
      if (ignoreBefore === null) rmSync(ignore, { force: true });
      else writeFileSync(ignore, ignoreBefore);
    }
  });

  test("Routines is a button of the sidebar like Workflows: every routine in the main content, one opens beside the list, its button stays lit", async ({ page, request }) => {
    expect((await request.post("/api/routines", { data: { name: "Sidebar digest", schedule: "0 9 * * 1", prompt: "Summarize the week." } })).ok()).toBeTruthy();
    try {
      await page.goto("/#/");
      const view = await routines(page);
      await expect(page).toHaveURL(/#\/\?view=routines$/);
      await expect(navButton(page, "routines")).toHaveAttribute("aria-current", "page");
      await expect(navButton(page, "home")).not.toHaveAttribute("aria-current", "page");
      const row = view.locator("[data-routine='routines:_:sidebar-digest']");
      await expect(row).toContainText("Sidebar digest");
      await expect(row).toContainText("🎩 Ralv");

      // A click opens it beside the list, still under Routines.
      await row.click();
      await expect(page).toHaveURL(/open=routines%3A_%3Asidebar-digest/);
      await expect(navButton(page, "routines")).toHaveAttribute("aria-current", "page");
      const preview = page.getByRole("complementary", { name: "Preview" });
      await expect(preview.getByRole("heading", { level: 2, name: "Sidebar digest" })).toBeVisible();
      const ctx = page.getByRole("region", { name: "Contents" }).locator(".list-context");
      await expect(ctx).toContainText("Sidebar digest");

      // Its + opens the form for a new one.
      await routines(page);
      await page.locator(".places-view[data-view='routines']").getByRole("link", { name: "New routine" }).click();
      await expect(preview.getByRole("heading", { level: 2, name: "New routine" })).toBeVisible();
    } finally {
      await request.delete("/api/routines/sidebar-digest");
    }
  });

  test("routines: an agent's own is listed and shown; a new one is defined on its own, with a project and an agent", async ({ page, request }) => {
    const yml = () => readFileSync(path.join(fixture(), "agents", "routines.yml"), "utf8");
    expect((await request.post("/api/agents", { data: { name: "Routine Owner", emoji: "🦉", harness: "claude", system: "x" } })).ok()).toBeTruthy();
    expect((await request.post("/api/agents/routine-owner/routines", { data: { name: "Night watch", schedule: "0 3 * * *", prompt: "Look over the logs." } })).ok()).toBeTruthy();
    page.on("dialog", (d) => void d.accept());
    try {
      await page.goto("/#/");
      await showOnly(page, "routines");
      await expect(page).toHaveURL(/kind=routines/);
      const preview = page.getByRole("complementary", { name: "Preview" });

      // The agent's own routine: who it asks, how long until it fires — and edited right here, without the agent's profile.
      const own = page.locator(".artifact-row", { hasText: "Night watch" });
      await expect(own).toContainText("🦉 Routine Owner");
      await expect(own).toHaveText(/(in \d+[mhd]|now)\s*$/);
      await own.click();
      await expect(preview.getByRole("heading", { level: 2, name: "Night watch" })).toBeVisible();
      await expect(preview.getByRole("textbox", { name: /Prompt/ })).toHaveValue("Look over the logs.");
      await expect(preview.getByRole("combobox", { name: "Who" })).toHaveCount(0);
      await expect(preview.getByRole("link", { name: "🦉 Routine Owner" })).toHaveAttribute("href", "#/agents/routine-owner/info");
      await preview.getByRole("textbox", { name: /Prompt/ }).fill("Look over the logs and the alerts.");
      await preview.getByRole("button", { name: "Save", exact: true }).click();
      await expect(preview.getByText("Saved")).toBeVisible();
      expect(readFileSync(path.join(fixture(), "agents", "routine-owner", "routines.yml"), "utf8")).toContain("Look over the logs and the alerts.");

      // Or say what should change: a chat with the routine's agent opens, its first message names the routine and how to update it in place.
      await preview.getByRole("button", { name: "Change in a chat" }).click();
      await preview.getByRole("textbox", { name: "What should change" }).fill("run it at 4:00 instead");
      await preview.getByRole("button", { name: "Open the chat" }).click();
      await expect(page).toHaveURL(/chat/);
      const chats = (await (await request.get("/api/chats")).json()) as { chats: Array<{ id: string; scope: { kind: string; slug?: string } }> };
      const made = chats.chats.find((c) => c.scope.kind === "agent" && c.scope.slug === "routine-owner");
      expect(made).toBeTruthy();
      const first = ((await (await request.get(`/api/chats/${made!.id}`)).json()) as { events: Array<{ type?: string; text?: string }> }).events.find((e) => e.type === "user_message");
      expect(first?.text).toContain('Change the routine "Night watch"');
      expect(first?.text).toContain("run it at 4:00 instead");
      expect(first?.text).toContain("npx kraftwerk routines add routine-owner --id night-watch");
      // The fake agent now waits on an approval: gone with the chat (every chat of the routine's agent), so no later spec counts it.
      await page.goto("/#/?kind=routines");
      // Its request first (deleted before it, the chat's late request would still reach the bell), then the chat.
      await expect.poll(async () => JSON.stringify(await (await request.get("/api/attention")).json())).toContain(made!.id);
      const owned = ((await (await request.get("/api/chats")).json()) as typeof chats).chats.filter((c) => c.scope.kind === "agent" && c.scope.slug === "routine-owner");
      for (const c of owned) await request.delete(`/api/chats/${c.id}`);
      await expect.poll(async () => JSON.stringify(await (await request.get("/api/attention")).json())).not.toContain("routine-owner/chat");

      // + makes one of the workspace's own: in the artifacts-probe project, for the agent.
      await (await kinds(page)).getByRole("link", { name: "New routine" }).click();
      await expect(preview.getByRole("heading", { level: 2, name: "New routine" })).toBeVisible();
      await preview.getByRole("textbox", { name: "Name" }).fill("Weekly digest");
      await preview.getByRole("textbox", { name: /Prompt/ }).fill("Summarize the week.");
      const where = preview.getByRole("combobox", { name: "Runs in" });
      const who = preview.getByRole("button", { name: "Who" });
      await expect(who).toContainText("Ralv");
      await where.selectOption("artifacts-probe");
      await expect(who).toContainText("Assistant");
      await who.click();
      await page.getByRole("menuitemradio", { name: /Routine Owner/ }).click();
      await preview.getByRole("button", { name: "Add the routine" }).click();
      await expect(page).toHaveURL(/open=routines%3A_%3Aweekly-digest/);
      await expect(preview.getByRole("heading", { level: 2, name: "Weekly digest" })).toBeVisible();
      const row = page.locator(".artifact-row", { hasText: "Weekly digest" });
      await expect(row).toContainText("🦉 Routine Owner");
      await expect(row).toContainText("📁 Artifacts probe");
      expect(yml()).toMatch(/project: artifacts-probe\n\s+agent: routine-owner/);

      // Back to the project's assistant: saved in place.
      await who.click();
      await page.getByRole("menuitemradio", { name: /Assistant \(default\)/ }).click();
      await preview.getByRole("button", { name: "Save", exact: true }).click();
      await expect(row).toContainText("🧭 Assistant");
      expect(yml()).not.toContain("agent: routine-owner");
      expect(yml()).toContain("project: artifacts-probe");

      await preview.getByRole("button", { name: "Delete" }).click();
      await expect(row).toHaveCount(0);
      // Nothing is picked any more: the workspace's context is back.
      await expect(preview).toHaveCount(0);
    } finally {
      await request.delete("/api/routines/weekly-digest");
      await request.delete("/api/agents/routine-owner");
      rmSync(path.join(fixture(), "agents", "routines.yml"), { force: true });
    }
  });

  test("chats are in the list too: the first tile, a row per chat, the conversation in the chat column", async ({ page, request }) => {
    const id = ((await (await request.post("/api/chats", { data: { agent: "claude", scope: { kind: "kraftwerk" } } })).json()) as { id: string }).id;
    try {
      expect((await request.patch(`/api/chats/${id}`, { data: { title: "Plan the offsite" } })).ok()).toBeTruthy();
      await page.goto("/#/");
      const tiles = await kinds(page);
      // First of the kinds, before Workflows.
      await expect(tiles.locator("[data-kind]").first()).toHaveAttribute("data-kind", "chats");
      // + is a chat window over the columns: the message, who gets it, send.
      await tiles.getByRole("button", { name: "New chat" }).click();
      const making = page.getByRole("dialog", { name: "New chat" });
      await expect(making.getByRole("textbox", { name: "Message" })).toBeFocused();
      await expect(making.getByRole("button", { name: "Chat with" })).toContainText("Ralv");
      await making.getByRole("button", { name: "Close (esc)" }).click();
      await showOnly(page, "chats");
      await expect(page).toHaveURL(/kind=chats/);
      await expect(page.locator(".artifact-row:not([data-artifact='chats'])")).toHaveCount(0);
      // Home filtered to its chats is still Home: the sidebar has one button for the workspace.
      await expect(navButton(page, "home")).toHaveAttribute("aria-current", "page");
      await expect(navButton(page, "home")).toHaveAttribute("href", "#/?kind=chats");

      // A chat row opens the conversation in the chat column; the list and its filter stay.
      const row = page.locator(".artifact-row", { hasText: "Plan the offsite" });
      await expect(row).toContainText("Ralv");
      await row.click();
      await expect(page).toHaveURL(new RegExp(`#/agents/chats/${id}\\?kind=chats$`));
      await expect(row).toHaveAttribute("aria-current", "true");
      await expect(page.locator(".space-title .session-crumb")).toContainText("Plan the offsite");
      await expect(page.getByRole("region", { name: "Conversation" }).locator("textarea")).toBeVisible();
      await expect(page.getByRole("complementary", { name: "Preview" })).toHaveCount(0);
      // An old link to a chat as a pick lands on the conversation.
      await page.goto(`/#/?open=${encodeURIComponent(`chats:${id}`)}`);
      await expect(page).toHaveURL(new RegExp(`#/agents/chats/${id}$`));
    } finally {
      await request.delete(`/api/chats/${id}`);
    }
  });
});
