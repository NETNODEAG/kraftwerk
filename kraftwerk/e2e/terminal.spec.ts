import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/**
 * The terminal at the bottom of the page (web/src/terminal-dock.tsx): opened with ⌘J, a real shell typed into with
 * real keys, still there after a reload and on another page, its keys its own, gone with its shell.
 * The screen is a canvas: what the shell printed is read from the server's events on the page's socket.
 */
const KEYS = process.platform === "darwin" ? "Meta+j" : "Control+j";
const dock = (page: Page) => page.locator(".terminal-dock");

/** Everything the page's sockets brought of terminals. */
function printed(page: Page): () => string {
  let all = "";
  page.on("websocket", (ws) =>
    ws.on("framereceived", (f) => {
      const m = JSON.parse(String(f.payload)) as { event?: string; data?: { data?: unknown; seq?: number } };
      if (m.event && typeof m.data?.data === "string") all += m.data.data;
    }),
  );
  return () => all;
}

const flag = (request: APIRequestContext, enabled: boolean) => request.put("/api/settings", { data: { terminal: { enabled } } });
test.beforeEach(async ({ request }) => void (await flag(request, true)));
test.afterEach(async ({ request }) => {
  const { terminals } = (await (await request.get("/api/terminals")).json()) as { terminals: Array<{ id: string }> };
  for (const t of terminals) await request.delete(`/api/terminals/${t.id}`);
  await flag(request, false);
});

test("a shell under every page: opens, takes keys, outlives a reload and a move, folds, ends", async ({ page }) => {
  const out = printed(page);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/#/");
  await expect(page.locator(".terminal-toggle")).toBeVisible();
  await page.keyboard.press(KEYS);
  await expect(dock(page).getByRole("tab")).toHaveCount(1);
  await expect(dock(page).locator("canvas")).toBeVisible();
  await page.keyboard.type("echo sum-$((40+2))");
  await page.keyboard.press("Enter");
  await expect.poll(out).toContain("sum-42");

  // The page ends where the terminal starts.
  const top = (await dock(page).boundingBox())!.y;
  const cols = (await page.locator("main.cols").boundingBox())!;
  expect(cols.y + cols.height).toBeLessThanOrEqual(top + 1);

  await page.keyboard.type("KEPT=still-here; echo set-$((1+1))");
  await page.keyboard.press("Enter");
  await expect.poll(out).toContain("set-2");
  await page.reload();
  await expect(dock(page).locator("canvas")).toBeVisible();
  await expect(dock(page).getByRole("tab")).toHaveCount(1);
  await page.goto("/#/settings");
  await dock(page).locator(".terminal-screen").click();
  await page.keyboard.type("echo it-is-$KEPT");
  await page.keyboard.press("Enter");
  await expect.poll(out).toContain("it-is-still-here");
  // Its keys are its own: Escape does not leave the page, a letter does not open the palette.
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/#\/settings/);
  await expect(page.locator(".palette-backdrop")).toHaveCount(0);

  await page.keyboard.press(KEYS);
  await expect(dock(page)).toHaveCount(0);
  await page.keyboard.press(KEYS);
  await expect(dock(page).getByRole("tab")).toHaveCount(1);
  await dock(page).getByRole("button", { name: "New terminal" }).click();
  await expect(dock(page).getByRole("tab")).toHaveCount(2);
  await dock(page).getByRole("button", { name: "Close terminal 2" }).click();
  await expect(dock(page).getByRole("tab")).toHaveCount(1);
  await expect(dock(page).locator("canvas")).toBeVisible();
  await dock(page).locator(".terminal-screen").click();
  await page.keyboard.press("Control+c");
  await page.keyboard.type("exit");
  await page.keyboard.press("Enter");
  await expect(dock(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a Swiss keyboard: umlauts, what ⌥ writes, dead keys, text without a key, a paste of several lines", async ({ page }) => {
  const out = printed(page);
  await page.goto("/#/");
  await expect(page.locator(".terminal-toggle")).toBeVisible();
  await page.keyboard.press(KEYS);
  await expect(dock(page).locator("canvas")).toBeVisible();
  await page.keyboard.type("stty -echo; echo go-$((1+1)); cat");
  await page.keyboard.press("Enter");
  await expect.poll(out).toContain("go-2");
  // As the browser reports these keys on a Swiss Mac: Playwright's own keyboard is a US one.
  const press = (key: string, code: string, altKey = false) =>
    page.evaluate((k) => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { ...k, bubbles: true, cancelable: true })), { key, code, altKey });
  for (const [k, c] of [["ü", "BracketLeft"], ["ö", "Semicolon"], ["ä", "Quote"], ["é", "Semicolon"]]) await press(k, c);
  await page.keyboard.press("Enter");
  await expect.poll(out).toContain("üöäé");
  if (process.platform === "darwin") {
    for (const [k, c] of [["@", "KeyG"], ["#", "Digit3"], ["[", "Digit5"], ["]", "Digit6"], ["|", "Digit7"], ["{", "Digit8"], ["}", "Digit9"], ["\\", "Digit7"]]) await press(k, c, true);
    await page.keyboard.press("Enter");
    await expect.poll(out).toContain("@#[]|{}\\");
  }
  if (process.platform === "darwin") {
    // Ctrl+V: the next key as it is — Escape, shown by cat's tty as such.
    await page.keyboard.press("Control+v");
    await page.keyboard.press("Escape");
    await page.keyboard.type("-lit");
    await page.keyboard.press("Enter");
    await expect.poll(out).toContain("\x1b-lit");
  }
  // ^ then e: a composition that ends as ê, once.
  const cdp = await page.context().newCDPSession(page);
  await press("Dead", "Equal");
  await cdp.send("Input.imeSetComposition", { text: "^", selectionStart: 1, selectionEnd: 1 });
  await cdp.send("Input.insertText", { text: "ê" });
  await page.keyboard.type("-one");
  await page.keyboard.press("Enter");
  await expect.poll(out).toMatch(/(^|\n)ê-one/);
  await page.keyboard.insertText("Grüezi ✓ 🏗️");
  await page.keyboard.press("Enter");
  await expect.poll(out).toContain("Grüezi ✓ 🏗️");
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData("text/plain", "first line\nsecond line\n");
    document.activeElement!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect.poll(out).toMatch(/first line\r?\nsecond line/);
});

test("off until it is switched on in the settings; switched off, the open one goes", async ({ page, request }) => {
  await flag(request, false);
  await page.goto("/#/settings");
  const box = page.getByRole("checkbox", { name: /Open your own shell/ });
  await expect(box).not.toBeChecked();
  await expect(page.locator(".terminal-toggle")).toHaveCount(0);
  await page.keyboard.press(KEYS);
  await expect(dock(page)).toHaveCount(0);
  await page.locator("label[for=set-terminal]").click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.locator(".terminal-toggle").click();
  await expect(dock(page).locator("canvas")).toBeVisible();
  await page.locator("label[for=set-terminal]").click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(dock(page)).toHaveCount(0);
  await expect(page.locator(".terminal-toggle")).toHaveCount(0);
  const { terminals } = (await (await request.get("/api/terminals")).json()) as { terminals: unknown[] };
  expect(terminals).toEqual([]);
});

test("answers a program once, with two windows open and after a reload; keys typed without a connection arrive when it is back", async ({ page, context }) => {
  const sent: Array<{ data: string; reply?: boolean }> = [];
  const spy = (p: Page) =>
    p.on("request", (r) => {
      if (/\/api\/terminals\/[^/]+\/input$/.test(r.url())) sent.push(r.postDataJSON() as { data: string; reply?: boolean });
    });
  const out = printed(page);
  spy(page);
  await page.goto("/#/");
  await page.locator(".terminal-toggle").click();
  await expect(dock(page).locator("canvas")).toBeVisible();
  const second = await context.newPage();
  spy(second);
  await second.goto("/#/");
  await second.locator(".terminal-toggle").click();
  await expect(second.locator(".terminal-dock canvas")).toBeVisible();
  await page.bringToFront();
  await dock(page).locator(".terminal-screen").click();
  const answers = () => sent.filter((s) => s.reply).map((s) => s.data).join("");
  // 100 questions are more than the emulator answers at a time.
  await page.keyboard.type("stty -echo; for i in $(seq 100); do printf '\\033[6n'; done; sleep 1; echo as''ked");
  await page.keyboard.press("Enter");
  await expect.poll(out).toContain("asked");
  expect(answers().match(/\x1b\[\d+;\d+R/g)).toHaveLength(100);
  await second.close();
  sent.length = 0;
  await page.reload();
  await expect(dock(page).locator("canvas")).toBeVisible();
  await page.keyboard.press("Control+c");
  await page.keyboard.type("echo aft''er");
  await page.keyboard.press("Enter");
  await expect.poll(out).toContain("after");
  expect(answers()).toBe("");

  await page.route("**/api/terminals/*/input", (r) => r.abort());
  await page.keyboard.type("echo not-lo");
  await expect(dock(page).getByText("No connection to kraftwerk")).toBeVisible();
  await page.keyboard.type("st-$((1+1))");
  await page.keyboard.press("Enter");
  await page.unroute("**/api/terminals/*/input");
  await expect.poll(out).toContain("not-lost-2");
  await expect(dock(page).getByText("No connection to kraftwerk")).toHaveCount(0);
});

test("a settings page from before the switch does not end the open shells when it saves something else", async ({ page, request }) => {
  await flag(request, false);
  await page.goto("/#/settings");
  const name = page.getByRole("textbox", { name: "Name", exact: true });
  await expect(name).toBeVisible();
  await flag(request, true);
  const { id } = (await (await request.post("/api/terminals", { data: { cols: 80, rows: 24 } })).json()) as { id: string };
  const was = await name.inputValue();
  await name.fill("Another name");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Saved")).toBeVisible();
  const { terminals } = (await (await request.get("/api/terminals")).json()) as { terminals: Array<{ id: string }> };
  expect(terminals.map((t) => t.id)).toEqual([id]);
  await request.put("/api/settings", { data: { name: was } });
});
