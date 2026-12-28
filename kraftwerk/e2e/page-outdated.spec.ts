import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import { quiet } from "../test/helpers/until.js";

/**
 * A tab that is older than its server. The server says hello on every
 * socket connection: its protocol and its version. A page that hears
 * another version than the one it first met (kraftwerk was updated and
 * restarted under it), or a protocol it was not built for, offers to
 * reload; a restart of the same version says nothing. The hello is
 * rewritten on its way to the page here — the real server stays as it is.
 */
interface Wire {
  /** Socket connections the page opened so far. */
  count: number;
  /** Hellos passed on to the page so far: a connection counts for the page once it heard its hello. */
  hellos: number;
  /** Drop the page's current connection, as a restart would. */
  drop(): Promise<void>;
}

/** Pass the socket through; `hello(n)` may replace the server's hello on the page's n-th connection. */
async function wire(page: Page, hello: (n: number, real: { protocol: number; version: string }) => { protocol: number; version: string }): Promise<Wire> {
  let current: WebSocketRoute | undefined;
  const w: Wire = {
    count: 0,
    hellos: 0,
    drop: async () => {
      await current?.close();
    },
  };
  await page.routeWebSocket("**/api/ws", (ws) => {
    const n = ++w.count;
    current = ws;
    const server = ws.connectToServer();
    server.onMessage((message) => {
      const text = String(message);
      if (!text.startsWith('{"hello"')) return ws.send(text);
      ws.send(JSON.stringify({ hello: hello(n, (JSON.parse(text) as { hello: { protocol: number; version: string } }).hello) }));
      w.hellos++;
    });
  });
  return w;
}

const note = (page: Page) => page.locator("[data-page-outdated]");

test.describe("a page older than its server", () => {
  test("another version after a reconnect: the page offers to reload, and is current after it", async ({ page }) => {
    // The first connection is the real server; every later one says it is a newer version.
    const w = await wire(page, (n, real) => (n === 1 ? real : { ...real, version: "999.0.0" }));
    await page.goto("/#/agents/chats");
    await expect(page.getByRole("textbox", { name: "New session" })).toBeVisible();
    await expect.poll(() => w.count).toBe(1);
    // The page has met its server before the restart: a drop before the first hello leaves it nothing to compare with.
    await expect.poll(() => w.hellos).toBe(1);
    await expect(note(page)).toHaveCount(0);

    await w.drop();
    await expect(note(page)).toBeVisible();
    await expect(note(page)).toHaveText(/Updated — reload/);
    await expect(note(page)).toHaveAttribute("title", /v999\.0\.0/);

    // The reload loads the page anew: what it hears first is what it was loaded with.
    await note(page).click();
    await expect(page.getByRole("textbox", { name: "New session" })).toBeVisible();
    await expect.poll(() => w.count).toBeGreaterThanOrEqual(3);
    await expect(note(page)).toHaveCount(0);
  });

  test("a restart of the same version says nothing", async ({ page }) => {
    const w = await wire(page, (_n, real) => real);
    await page.goto("/#/agents/chats");
    await expect(page.getByRole("textbox", { name: "New session" })).toBeVisible();
    await expect.poll(() => w.count).toBe(1);
    await expect.poll(() => w.hellos).toBe(1);
    await w.drop();
    await expect.poll(() => w.count).toBe(2);
    await quiet(300, "no note appears after a plain reconnect");
    await expect(note(page)).toHaveCount(0);
  });

  test("a server that speaks another protocol than the page was built for: reload, from the first hello", async ({ page }) => {
    await wire(page, (_n, real) => ({ ...real, protocol: real.protocol + 1 }));
    await page.goto("/#/agents/chats");
    await expect(note(page)).toBeVisible();
  });
});
