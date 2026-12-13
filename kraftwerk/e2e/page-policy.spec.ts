import http from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test, type Page } from "@playwright/test";

/**
 * The inspector's page under its policy (server/page-policy.ts): scripts
 * are the page's own files, no other site frames it. These tests are the
 * two sides of that — markup that reaches the page does not run, whatever
 * way it came; and what the app itself does (its screens, a slide's HTML
 * embed with a script, the print sheet) still works and breaks no rule.
 */

type Violation = { directive: string; blocked: string; sample: string };
/** Every rule the page breaks is kept on the window, from before its first script. */
const watch = (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as { __violations?: unknown[] };
    w.__violations = [];
    document.addEventListener("securitypolicyviolation", (e) => w.__violations!.push({ directive: e.effectiveDirective, blocked: e.blockedURI, sample: e.sample }));
  });
const violations = (page: Page) => page.evaluate(() => (window as unknown as { __violations: Violation[] }).__violations);

test.describe("the inspector's page under its policy", () => {
  test("the page says what it may run, and its own screens break none of it", async ({ page, request }) => {
    const shell = await request.get("/");
    const policy = shell.headers()["content-security-policy"] ?? "";
    expect(policy).toMatch(/script-src 'self' 'sha256-[A-Za-z0-9+/=]+'(;|$)/);
    expect(policy).toContain("frame-ancestors 'self'");
    expect(policy).toContain("object-src 'none'");

    await watch(page);
    for (const at of ["/#/", "/#/agents/chats", "/#/files", "/#/workflows", "/#/settings", "/#/knowledge", "/#/routines", "/#/?view=files"]) {
      await page.goto(at);
      await expect(page.locator("#root > *").first()).toBeVisible();
      await page.waitForLoadState("networkidle");
      expect(await violations(page), at).toEqual([]);
    }
    // The theme is set by the page's one inline script, before the first paint: it ran.
    await page.evaluate(() => localStorage.setItem("kw-theme", "light"));
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.evaluate(() => localStorage.removeItem("kw-theme"));
  });

  test("markup that reaches the page does not run: a handler, a script, a javascript: link", async ({ page }) => {
    await watch(page);
    await page.goto("/#/");
    await expect(page.locator("#root > *").first()).toBeVisible();
    await page.evaluate(() => {
      // As if a sanitizer had missed it: straight into the page.
      const box = document.createElement("div");
      box.id = "planted";
      box.innerHTML = `<img src="/api/no-such.png" onerror="window.__probe = 'handler'"><a id="planted-link" href="javascript:window.__probe = 'link'">link</a><button id="planted-button" onclick="window.__probe = 'click'">button</button>`;
      document.body.append(box);
      const script = document.createElement("script");
      script.textContent = "window.__probe = 'script'";
      document.body.append(script);
      const far = document.createElement("script");
      far.src = "https://evil.example/x.js";
      document.body.append(far);
    });
    await page.locator("#planted-button").click({ force: true });
    await page.locator("#planted-link").click({ force: true });
    await expect.poll(async () => (await violations(page)).length).toBeGreaterThanOrEqual(4);
    expect(await page.evaluate(() => (window as unknown as { __probe?: string }).__probe)).toBeUndefined();
    const broken = (await violations(page)).map((v) => v.directive);
    expect(broken).toContain("script-src-attr");
    expect(broken).toContain("script-src-elem");
    await expect(page).toHaveURL(/#\/$/);
  });

  test("another site cannot put the inspector in a frame", async ({ page, baseURL }) => {
    // Another site on this machine (some other program's page): a current Chrome keeps a site from the web out of
    // a local address by itself, other browsers and local pages it does not.
    const other = http.createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(`<!doctype html><title>other</title><iframe id="it" src="${baseURL}/" width="800" height="600"></iframe>`);
    });
    await new Promise<void>((r) => other.listen(0, "127.0.0.1", r));
    try {
      await page.goto(`http://localhost:${(other.address() as AddressInfo).port}/`, { waitUntil: "domcontentloaded" });
      await expect(page).toHaveTitle("other");
      await page.waitForTimeout(1000);
      // What a refused frame is differs by browser: an error page, an empty frame, a frame with no document to ask.
      // What it never is: the inspector's page, at the inspector's address, with its root in it.
      const framed = async (): Promise<boolean> => {
        const child = page.frames().find((f) => f !== page.mainFrame());
        if (!child || !child.url().startsWith(baseURL!)) return false;
        return Promise.race([child.locator("#root").count().then((n) => n > 0), new Promise<boolean>((r) => setTimeout(() => r(false), 2000))]);
      };
      expect(await framed()).toBe(false);
    } finally {
      other.closeAllConnections();
      await new Promise((r) => other.close(r));
    }
    // And the inspector still frames itself where it means to (an app's preview, a file): its own address is allowed.
    await page.goto("/#/");
    await page.evaluate(() => {
      const f = document.createElement("iframe");
      f.id = "own";
      f.src = "/";
      document.body.append(f);
    });
    await expect(page.frameLocator("#own").locator("#root")).toHaveCount(1);
  });

  test("a slide's HTML embed runs its script in a frame of its own, without a way to the page", async ({ page, request }) => {
    const NAME = "policy-embed";
    expect((await request.put("/api/settings", { data: { presentations: { enabled: true } } })).ok()).toBeTruthy();
    await request.delete(`/api/presentations/${NAME}`);
    expect((await request.post("/api/presentations", { data: { title: "Policy embed", slug: NAME } })).ok()).toBeTruthy();
    const embed = `<!doctype html><body><p id="out">not yet</p><script>document.getElementById("out").textContent = "drawn by the embed's script"; try { parent.document.title = "reached"; } catch (e) { document.body.dataset.walled = "yes"; }</script></body>`;
    const saved = await request.put(`/api/presentations/${NAME}`, {
      data: { title: "Policy embed", slides: [{ layout: "content", content: `# Live\n\n::live::\n${embed}`, extra: { slots: { live: { kind: "embed", x: 1, y: 2, w: 6, h: 3 } } } }] },
    });
    expect(saved.ok(), await saved.text()).toBeTruthy();
    try {
      await watch(page);
      await page.goto(`/#/presentations/${NAME}/present`);
      const frame = page.frameLocator("iframe[src$='/~embed.html']").first();
      await expect(frame.locator("#out")).toHaveText("drawn by the embed's script");
      await expect(frame.locator("body")).toHaveAttribute("data-walled", "yes");
      await expect(page).not.toHaveTitle("reached");
      expect(await violations(page)).toEqual([]);
    } finally {
      await request.delete(`/api/presentations/${NAME}`);
      await request.put("/api/settings", { data: { presentations: { enabled: false } } });
    }
  });

  test("the print sheet has no script of its own and still prints, by itself and by its button", async ({ page, request, context }) => {
    const NAME = "policy-print";
    await context.addInitScript(() => {
      const w = window as unknown as { __printed: number };
      w.__printed = 0;
      window.print = () => void w.__printed++;
    });
    expect((await request.post("/api/knowledge", { data: { name: NAME } })).ok()).toBeTruthy();
    try {
      const put = await request.post(`/api/knowledge/${NAME}/concept?id=page`, { data: { id: "page", content: "---\ntype: Note\ntitle: Page\n---\n\n# Page\n\nText to print.\n" } });
      expect(put.ok()).toBeTruthy();
      await page.goto(`/#/knowledge/${NAME}/page`);
      await expect(page.locator(".concept-doc .editor-content").first()).toBeVisible();
      const opened = page.waitForEvent("popup");
      await page.getByRole("button", { name: "export PDF" }).last().click();
      const sheet = await opened;
      await expect(sheet.locator("article, .sheet").first()).toContainText("Text to print.");
      await expect(sheet.locator("script")).toHaveCount(0);
      const printed = () => sheet.evaluate(() => (window as unknown as { __printed: number }).__printed);
      await expect.poll(printed).toBe(1);
      await sheet.getByRole("button", { name: "print / save as PDF" }).click();
      await expect.poll(printed).toBe(2);
      await sheet.close();
    } finally {
      await request.delete(`/api/knowledge/${NAME}`);
    }
  });
});
