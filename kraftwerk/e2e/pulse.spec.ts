import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { barMenu } from "./nav.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (): string => (JSON.parse(readFileSync(path.join(here, ".fixture.json"), "utf8")) as { root: string }).root;

/**
 * The top bar (web/src/pulse.tsx, app.tsx): the K of "Kraftwerk AI" on the
 * left is the workspace's pulse — still while nothing goes on, moving for
 * work under way, its end, and something new that waits for you — and,
 * pressed, opens the one menu of where you are and where else you can go
 * (space-menu.tsx): this workspace and its cloud
 * connection, the other workspaces, kraftwerk cloud.
 */
test.describe("the top bar: the K as the workspace's pulse", () => {
  // A page asks again at any time; one whose answer is still on its way when a test ends is not that test's failure.
  test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));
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

  test("still at rest, it moves while a run is under way and ends on a check or a cross", async ({ page }) => {
    await page.setViewportSize({ width: 1728, height: 900 });
    await page.goto("/#/");
    const k = page.locator(".topbar .pulse");
    const dots = k.locator(".kw-signal");
    await expect(dots).toHaveAttribute("data-glyph", "k");
    await expect(dots).toHaveAttribute("data-state", "idle");
    await expect(k).toHaveAttribute("aria-label", "Kraftwerk AI menu: all quiet");

    // The space says which one it is at the head of the sidebar. The settings name it over their own list, a page with
    // no list (the trash) in the bar, level with the K: both the way back Home.
    await expect(page.locator(".col-list .place-name")).toContainText("fixture");
    for (const [hash, head] of [["/#/settings", ".settings-side"], ["/#/trash", ".topbar .space-bar"]]) {
      await page.goto(hash);
      await expect(page.locator(`${head} .space-home`)).toHaveAttribute("href", "#/");
      await expect(page.locator(`${head} .space-home`)).toHaveText("fixture");
      await expect(page.locator(".space-home")).toHaveCount(1);
    }
    const mid = async (l: typeof k) => { const b = (await l.boundingBox())!; return b.y + b.height / 2; };
    expect(Math.abs((await mid(page.locator(".space-home"))) - (await mid(k)))).toBeLessThan(4);
    // The settings' navigation is a list beside the page where there is room, in groups; a row under the bar where there
    // is less, and on a phone in the title row, with the labels it has room for: none is cut off.
    await page.goto("/#/settings");
    const nav = page.locator(".settings-nav");
    const fits = () => nav.evaluate((el) => el.scrollWidth <= el.clientWidth);
    await expect(nav.getByRole("group", { name: "Content", exact: true }).locator("a", { hasText: "Knowledge" })).toBeVisible();
    expect(await fits()).toBe(true);
    expect((await nav.boundingBox())!.height).toBeGreaterThan((await nav.boundingBox())!.width);
    await page.setViewportSize({ width: 1000, height: 900 });
    await expect.poll(async () => (await nav.boundingBox())!.height).toBeLessThan(60);
    await page.setViewportSize({ width: 480, height: 900 });
    await expect.poll(fits).toBe(true);
    await expect(nav.locator("a[aria-current=page] span:not(.ms)")).toBeVisible();
    await expect(nav.locator("a[title=Workspaces] span:not(.ms)")).toBeHidden();
    await page.setViewportSize({ width: 1728, height: 900 });
    await page.goto("/#/");

    // The expert switch is in the bar's last menu, by its name; pressed, the menu stays and the switch moves.
    const menu = await barMenu(page);
    const expert = menu.getByRole("button", { name: "Expert mode" });
    const was = await expert.getAttribute("aria-pressed");
    await expert.click();
    await expect(expert).toHaveAttribute("aria-pressed", was === "true" ? "false" : "true");
    await expert.click();
    await expect(expert).toHaveAttribute("aria-pressed", was!);
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);

    // All workspaces are a line of it: this kraftwerk's own page under a
    // daemon, the list of workspaces where one is served alone, as here.
    await k.click();
    const panel = page.locator(".pulse-panel");
    await expect(panel.getByRole("menuitem", { name: "All workspaces" })).toHaveAttribute("href", "#/workspaces");
    await expect(panel.locator(".expert-toggle")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);

    // A run under way: the K moves and counts it.
    start(ids[0]);
    await expect(k).toHaveAttribute("data-at-work", "1");
    await expect(k).toHaveAttribute("aria-label", "Kraftwerk AI menu: 1 at work");
    await expect(dots).toHaveAttribute("data-state", /^(progress|working)$/);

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

  test("who is in the workspace stands beside its name, with the way to invite more; nobody while it is only on this machine", async ({ page }) => {
    await page.goto("/#/");
    await expect(page.locator(".col-list .place-name")).toBeVisible();
    await expect(page.locator(".team-faces")).toHaveCount(0);
    await page.routeWebSocket(/.*/, (ws) => ws.close());
    const people = ["ada", "ben", "cleo", "dan"].map((handle) => ({ handle, email: `${handle}@example.com`, role: handle === "ada" ? "owner" : "member", ...(handle === "ada" ? { you: true } : {}), ...(handle === "ben" ? { photo: "https://cloud.test/api/photos/ben" } : handle === "cleo" ? { photo: "https://cloud.test/api/photos/gone" } : {}) }));
    // A photo where there is one; the initial where there is none, or it does not load.
    const dot = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
    await page.route("https://cloud.test/api/photos/*", (r) => (r.request().url().endsWith("/ben") ? r.fulfill({ contentType: "image/png", body: dot }) : r.fulfill({ status: 404 })));
    await page.route("**/api/workspace/people", (r) => r.fulfill({ json: { people, manageUrl: "https://cloud.test/w/x" } }));
    await page.reload();
    const faces = page.locator(".col-list .team-faces");
    // Two faces and how many more; one's own is not among the first.
    await expect(faces).toHaveText("C+2");
    await expect(faces.locator("img")).toHaveAttribute("src", "https://cloud.test/api/photos/ben");
    await faces.click();
    const menu = page.getByRole("menu").filter({ hasText: "Team · 4" });
    await expect(menu).toContainText("ada");
    await expect(menu).toContainText("You");
    await expect(menu.getByRole("menuitem", { name: "Invite people" })).toHaveAttribute("href", "https://cloud.test/w/x");
  });

  test("the K's menu: where this workspace is, the others to go to, and kraftwerk cloud", async ({ page }) => {
    // The cloud as the server would tell of it; the page asks over HTTP where it gets no socket.
    const cloud = { mode: "cloud", next: null, steps: { machine: true, claim: true, workspace: true, signin: true }, url: "https://api.cloud.test", webUrl: "https://cloud.test", workspaceUrl: "https://cloud.test/w/x", state: "connected", account: "a", claimCode: null, claimUrl: null };
    const other = (name: string, live: boolean, root: string, connected: boolean) => ({ name, live, root, cloud: connected, id: `ws_${name}`, rootLabel: root, url: "http://other.localhost:1", exists: true, named: true, here: live });
    let now: Record<string, unknown> = cloud;
    await page.routeWebSocket(/.*/, (ws) => ws.close());
    await page.route("**/api/workspace/cloud", (r) => r.fulfill({ json: now }));
    await page.route(/\/api\/meta/, async (r) => {
      const meta = await (await r.fetch()).json();
      await r.fulfill({ json: { ...meta, cloud: { ...meta.cloud, webUrl: "https://cloud.test" }, switcher: [other("Basecamp", true, "/a/basecamp", true), other("fixture", true, "/b/fixture", false), other("Archive", false, "/c/archive", false)] } });
    });
    await page.route("**/api/workspaces/cloud", (r) => r.fulfill({ json: { workspaces: [
      { id: "ws_h1", name: "Launch", hosted: true, running: true, url: "https://h1.run.test", people: ["ada", "ben", "cleo", "dan"].map((handle) => ({ handle })) },
      { id: "ws_h2", name: "Quiet", hosted: true, running: false, url: "https://cloud.test/w/ws_h2", people: [{ handle: "ada" }] },
      { id: "ws_Basecamp", name: "Basecamp", hosted: false, running: false, url: "https://cloud.test/w/ws_Basecamp", people: [{ handle: "ada" }, { handle: "ben" }] },
    ] } }));
    await page.goto("/#/");
    const k = page.locator(".topbar .pulse");
    await expect(page.locator(".cloud-alert")).toHaveCount(0);
    await k.click();
    const menu = page.locator(".space-menu");

    // Where it is, in one line; opened, what that means and what can be done.
    const line = menu.getByRole("group", { name: "This workspace" }).locator(".cloud-line");
    await expect(line).toHaveText(/^Connected to the cloud/);
    await expect(line.getByRole("button", { name: "Disconnect" })).toHaveCount(0);
    await line.getByRole("button").click();
    await expect(line.getByRole("link", { name: "Open in the cloud" })).toHaveAttribute("href", "https://cloud.test/w/x");
    await expect(line.getByRole("button", { name: "Disconnect" })).toBeVisible();

    // Kraftwerk cloud: the personal chat and the organisation.
    const places = menu.getByRole("group", { name: "Kraftwerk Cloud" });
    await expect(places.getByRole("menuitem", { name: "Personal chat" })).toHaveAttribute("href", "https://cloud.test/chat");
    await expect(places.getByRole("menuitem", { name: "Organisation" })).toHaveAttribute("href", "https://cloud.test/");

    // The hosted ones over the local ones: who is on each, and one asleep says so.
    const hosted = menu.getByRole("group", { name: "Hosted workspaces" });
    await expect(hosted.getByRole("menuitem")).toHaveCount(2);
    await expect(hosted.getByRole("menuitem", { name: "Launch" })).toHaveAttribute("href", "https://h1.run.test");
    await expect(hosted.getByRole("menuitem", { name: "Launch" })).toContainText("4 people");
    await expect(hosted.getByRole("menuitem", { name: "Quiet" })).toHaveText("QuietAsleep");

    // The local ones: the connected are marked; a path only where the name is not enough, the stopped ones folded away.
    const spaces = menu.getByRole("group", { name: "Local workspaces" });
    expect((await hosted.boundingBox())!.y).toBeLessThan((await spaces.boundingBox())!.y);
    await expect(spaces.getByRole("menuitem", { name: "Basecamp" })).toContainText("2 people");
    await expect(spaces.getByRole("menuitem", { name: "Basecamp" })).toContainText("Connected to the cloud");
    await expect(spaces.getByRole("menuitem", { name: "fixture" })).not.toContainText("Connected");
    await expect(spaces.getByRole("menuitem", { name: "fixture" })).toContainText("/b/fixture");
    await expect(spaces.getByRole("menuitem", { name: "Archive" })).toHaveCount(0);
    await spaces.getByRole("button", { name: "Not running · 1" }).click();
    await expect(spaces.getByRole("menuitem", { name: "Archive" })).toContainText("Start");

    // A cloud that does not answer is said on the K; a workspace on this machine alone is offered the connection.
    now = { ...cloud, state: "error", problem: "kraftwerk cloud does not answer: timeout" };
    await page.reload();
    await expect(page.locator(".topbar .cloud-alert")).toHaveText(/Cloud not answering/);
    now = { ...cloud, mode: "local", steps: { ...cloud.steps, signin: false } };
    await page.reload();
    await k.click();
    await expect(page.locator(".cloud-alert")).toHaveCount(0);
    await expect(line).toHaveText(/^Only on this machineConnect/);
    await line.getByRole("button").click();
    await expect(line.getByRole("button", { name: "Connect to the cloud" })).toBeVisible();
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
