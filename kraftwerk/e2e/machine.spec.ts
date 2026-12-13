import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

/**
 * The daemon's own screens, which are the web UI's (web/src/machine.tsx):
 * at its address the machine's page — every workspace, its search, a new
 * workspace — the doctor at /doctor, and at the address of a workspace that
 * is not running the screen that starts it. A browser that is not paired
 * gets the pairing screen and nothing else. The e2e daemon serves the
 * fixture (project.localhost); a second one, nothing open, sees this
 * machine as a device on the network does (serve.ts).
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (): string => (JSON.parse(readFileSync(path.join(here, ".fixture.json"), "utf8")) as { root: string }).root;
const port = Number(process.env.E2E_PORT || 19981);
const daemon = `http://localhost:${port + 2}`;
const remoteDaemon = `http://localhost:${port + 3}`;
const NAME = "E2E Made";
const SLUG = "e2e-made";
/** Where the new workspace goes: the form suggests next to the one started last (the fixture). */
const made = (): string => path.join(path.dirname(fixture()), SLUG);

test.describe.configure({ mode: "serial" });

test.describe("the machine's page", () => {
  test.afterAll(async ({ request }) => {
    // Leave the machine as it was: the workspace closed, out of the registry (the palette of the other specs lists what is known), its folder gone.
    await request.post(`${daemon}/api/hub/close`, { data: { root: made() } }).catch(() => {});
    await request.post("/api/workspaces/forget", { data: { root: made() } }).catch(() => {});
    rmSync(made(), { recursive: true, force: true });
  });

  test("lists the workspaces and opens one in a tab of its own", async ({ page, context }) => {
    await page.goto(`${daemon}/`);
    const row = page.getByRole("listbox", { name: "workspaces" }).getByRole("option", { name: /^fixture/ });
    await expect(row).toHaveAttribute("href", `http://project.localhost:${port + 2}/`);
    const opened = context.waitForEvent("page");
    await row.click();
    const tab = await opened;
    await expect(tab).toHaveURL(`http://project.localhost:${port + 2}/`);
    await expect(tab.locator(".topbar-place")).toContainText("fixture");
    await tab.close();
    // The page stays, under the logo — the K of Kraftwerk AI, leading here — with this machine's tools: the doctor, a new workspace.
    await expect(page.getByRole("link", { name: /^Kraftwerk AI/ })).toHaveAttribute("href", "/");
    await expect(page.getByRole("link", { name: "Doctor" })).toHaveAttribute("href", "/doctor");
    await expect(page.getByRole("button", { name: "New workspace" })).toBeVisible();
  });

  test("creates a workspace, which starts and opens", async ({ page }) => {
    await page.goto(`${daemon}/`);
    await page.getByRole("button", { name: "New workspace" }).click();
    const dialog = page.getByRole("dialog", { name: "new workspace" });
    await dialog.getByRole("textbox", { name: "Name" }).fill(NAME);
    // The folder follows the name until it is edited: next to the workspace started last.
    await expect(dialog.getByRole("textbox", { name: "Folder" })).toHaveValue(new RegExp(`/${SLUG}$`));
    await dialog.getByRole("textbox", { name: "Folder" }).fill(made());
    await dialog.getByRole("button", { name: "create and start" }).click();
    await expect(page).toHaveURL(`http://${SLUG}.localhost:${port + 2}/`);
    await expect(page.locator(".topbar-place")).toContainText(NAME);
  });

  test("its search finds an agent in any workspace and opens it there", async ({ page, context }) => {
    await page.goto(`${daemon}/`);
    // Its row in the list (the activity filter has an option of that name too, once the activity is in).
    await expect(page.getByRole("listbox", { name: "workspaces" }).getByRole("option", { name: new RegExp(`^${NAME}`) })).toBeVisible();
    // Typing anywhere starts the search.
    await page.locator("body").click({ position: { x: 5, y: 300 } });
    await page.keyboard.type("max");
    const dialog = page.getByRole("dialog", { name: "jump to anything" });
    await expect(dialog.getByRole("textbox", { name: "search" })).toHaveValue("max");
    const hit = dialog.getByRole("option", { name: /Max/ });
    await expect(hit).toBeVisible();
    await expect(dialog.locator(".palette-group", { hasText: NAME })).toBeVisible();
    const opened = context.waitForEvent("page");
    await hit.click();
    const tab = await opened;
    await expect(tab).toHaveURL(`http://${SLUG}.localhost:${port + 2}/#/agents/max`);
    await tab.close();
  });

  test("the doctor shows its checks and the log, and stops a workspace", async ({ page }) => {
    const log = path.join(path.dirname(fixture()), "home", ".kraftwerk", "logs", "daemon.log");
    mkdirSync(path.dirname(log), { recursive: true });
    writeFileSync(log, "2026-12-13T10:00:00Z INFO the e2e daemon\n2026-12-13T10:00:01Z ERROR something to read\n");
    await page.goto(`${daemon}/`);
    await page.getByRole("link", { name: "Doctor" }).click();
    await expect(page).toHaveURL(`${daemon}/doctor`);
    await expect(page.locator("[data-ui=doctor-verdict]")).toBeVisible();
    const passed = page.getByRole("button", { name: /^show the \d+ that passed$/ });
    if (await passed.isVisible()) await passed.click();
    await expect(page.locator("[data-ui=doctor-check]").first()).toBeVisible();

    await page.getByRole("tab", { name: "Log" }).click();
    await expect(page).toHaveURL(`${daemon}/doctor#/log`);
    await expect(page.getByRole("log")).toContainText("something to read");
    await page.getByRole("searchbox", { name: "filter the log lines" }).fill("e2e daemon");
    await expect(page.getByRole("log")).not.toContainText("something to read");

    // Close: the workspaces, where one this daemon serves is stopped.
    await page.getByRole("tab", { name: /^Workspaces/ }).click();
    const row = page.locator("[data-ui=doctor-workspace]").filter({ hasText: NAME });
    await row.getByRole("button", { name: "stop" }).click();
    await expect(row).toContainText("not running");
    await expect(row.getByRole("button", { name: "start" })).toBeVisible();
  });

  test("the address of a workspace that is not running says so, and starts it", async ({ page }) => {
    const r = await page.goto(`http://${SLUG}.localhost:${port + 2}/#/agents/max`);
    expect(r?.status()).toBe(404);
    await expect(page.getByRole("heading", { name: NAME })).toBeVisible();
    await expect(page.getByText("This workspace is not running")).toBeVisible();
    await expect(page.getByRole("link", { name: "all workspaces" })).toHaveAttribute("href", `http://localhost:${port + 2}/`);
    await page.getByRole("button", { name: "start it" }).click();
    // Loaded again: the workspace's own UI, where it was asked for.
    await expect(page.locator(".topbar-place")).toContainText(NAME);
    await expect(page).toHaveURL(`http://${SLUG}.localhost:${port + 2}/#/agents/max`);
  });

  test("an unpaired browser at the daemon's address gets the pairing screen and nothing else", async ({ page }) => {
    await page.goto(`${remoteDaemon}/`);
    await expect(page.getByRole("heading", { name: "Pair this device" })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "pairing code" })).toBeVisible();
    await expect(page.getByRole("listbox")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Doctor" })).toHaveCount(0);
    await expect(page.locator(".topbar")).toHaveCount(0);
  });
});
