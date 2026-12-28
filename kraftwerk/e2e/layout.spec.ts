import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { misfits, SCREENS } from "./layout.js";

/**
 * The main pages on every screen the app is used on: everything on them can be reached, and where one writes is in
 * view. The composer was below the screen twice in a day (d50a5c9, e7d5fcf), the top bar did not fit a laptop
 * (30ac32a), a phone's pages were cut off (025f891, 88a841e) — each seen by whoever opened the page next.
 */
test.describe("every page fits every screen", () => {
  // Every page in one go, on a phone each of its columns too: 20 s on a free machine, over 30 on a busy one.
  test.describe.configure({ timeout: 120_000 });
  const PROJECT = "a-project-with-quite-a-long-name";
  const on = (enabled: boolean) => ({ projects: { enabled }, boards: { enabled }, presentations: { enabled }, whiteboards: { enabled }, contacts: { enabled }, places: { enabled }, events: { enabled }, vibeables: { enabled } });
  const FLOW = "fits-the-screen";
  const shown: [kind: string, slug: string][] = [];
  let chat = "";
  test.beforeAll(async ({ request }) => {
    expect((await request.put("/api/settings", { data: on(true) })).ok()).toBeTruthy();
    expect((await request.post("/api/projects", { data: { title: "A project with quite a long name, for a narrow screen", slug: PROJECT } })).status()).toBe(201);
    expect((await request.post("/api/boards/default", { data: { project: PROJECT } })).ok()).toBeTruthy();
    expect((await request.post(`/api/boards/tasks/tasks?project=${PROJECT}`, { data: { title: "Print the badges", status: "todo" } })).status()).toBe(201);
    // What the preview column shows whole: a squeezed panel in it hides its own controls (025f891).
    for (const [kind, data] of Object.entries({ contacts: { title: "Fits Ada", email: "ada@example.com" }, places: { title: "Fits hall", lat: 47.05, lng: 8.3 }, events: { title: "Fits opening", start: "2026-03-02T10:00" } })) {
      const made = await request.post(`/api/${kind}`, { data });
      expect(made.ok(), kind).toBeTruthy();
      shown.push([kind, ((await made.json()) as { slug: string }).slug]);
    }
    // A workflow with something to run: its panels are the tallest there are beside a list.
    const flow = path.join((JSON.parse(readFileSync(path.join(import.meta.dirname, ".fixture.json"), "utf8")) as { root: string }).root, "workflows", FLOW);
    mkdirSync(flow, { recursive: true });
    writeFileSync(path.join(flow, "workflow.yml"), `name: ${FLOW}\ndescription: checks, drafts, publishes\nagents:\n  w:\n    name: Writer\n    model: haiku\n    tools: [Read]\n    persona: You write.\nsteps:\n  - name: check\n    run: echo ok\n  - name: draft\n    agent: w\n    prompt: "Draft: \${{ request }}"\n`);
    chat = ((await (await request.post("/api/chats", { data: { agent: "claude", scope: { kind: "project", slug: PROJECT } } })).json()) as { id: string }).id;
  });
  test.afterAll(async ({ request }) => {
    if (chat) await request.delete(`/api/chats/${chat}`);
    for (const [kind, slug] of shown.splice(0)) await request.delete(`/api/${kind}/${slug}`);
    await request.delete(`/api/workflows/${FLOW}`);
    await request.delete(`/api/projects/${PROJECT}`);
    await request.put("/api/settings", { data: on(false) });
  });

  for (const screen of SCREENS)
    test(`${screen.width}×${screen.height}`, async ({ page }) => {
      await page.setViewportSize(screen);
      // The map's tiles come from the web: not in a test.
      await page.route((url) => url.hostname !== "127.0.0.1", (r) => r.abort());
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      const pages = ["/", "/?view=projects", "/?view=agents", "/?view=workflows", "/?view=routines", "/artifacts", "/skills", "/files", "/knowledge", "/settings", ...shown.map(([kind, slug]) => `/?kind=${kind}&open=${kind}:${slug}`), `/workflows/${FLOW}`, `/projects/${PROJECT}`, `/projects/${PROJECT}/boards/tasks`, `/projects/${PROJECT}/chat/${chat}`];
      for (const [i, at] of pages.entries()) {
        // A new address before the hash: with the hash alone the page of before is still there to be measured.
        await page.goto(`/?page=${i}#${at}`, { waitUntil: "networkidle" });
        await expect(page.locator(".topbar").first(), at).toBeVisible();
        if (at.includes("/chat/")) await expect(page.locator("[data-layout=composer]").last()).toBeInViewport({ ratio: 1 });
        // …and the chat takes its whole column, the composer at its foot (1d7336e).
        if (at.includes("/chat/")) expect(screen.height - (await page.locator("[data-layout=composer]").last().boundingBox())!.y, at).toBeLessThan(220);
        // …and grows with a paragraph nobody pressed Enter in: what one is writing is in view (7585418). A small phone has no room for that: there it scrolls.
        if (at.includes("/chat/") && screen.height > 700) {
          const box = page.locator("[data-layout=composer]").last();
          await box.fill("a long thought without a break ".repeat(12));
          expect(await box.evaluate((e) => e.scrollHeight - e.clientHeight), "lines of the message are out of sight").toBeLessThan(4);
          await box.fill("");
        }
        await expect.poll(() => misfits(page), { message: at, timeout: 4_000 }).toEqual([]);
        // A phone shows one column of the page at a time, the bar at its foot says which: every one of them.
        const sections = page.getByRole("navigation", { name: "Sections" }).getByRole("button");
        for (let n = 0; n < (await sections.count()); n++) {
          if (!(await sections.nth(n).isVisible())) break;
          await sections.nth(n).click();
          await expect.poll(() => misfits(page), { message: `${at}, section ${n + 1} of the phone's bar`, timeout: 4_000 }).toEqual([]);
        }
        if (at.includes("open=")) await expect(page.locator(".ctx-embed").first(), at).toBeVisible();
      }
      expect(errors, "errors in the page").toEqual([]);
    });
});
