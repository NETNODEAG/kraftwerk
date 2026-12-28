import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { quiet } from "../test/helpers/until.js";

const here = path.dirname(fileURLToPath(import.meta.url));

// Chromium's fake microphone plays the clip; the context may use it without a prompt.
test.use({
  permissions: ["microphone"],
  launchOptions: {
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${path.join(here, "../test/fixtures/dictation-de.wav")}`],
  },
});

/**
 * Dictation in the composer, with Chromium's fake microphone playing a spoken German clip
 * (test/fixtures/dictation-de.wav, on a loop) and the real engine in the server (e2e/serve.ts).
 * The text lands where the caret was and is not sent.
 */
test.describe("dictation", () => {
  let chatId = "";
  type Chat = { events: { type: string }[] };
  test.beforeAll(async ({ request }) => {
    chatId = ((await (await request.post("/api/chats", { data: { agent: "claude", scope: { kind: "general" } } })).json()) as { id: string }).id;
  });
  test.afterAll(async ({ request }) => {
    if (chatId) await request.delete(`/api/chats/${chatId}`);
  });

  test("speak, see the words, insert them at the caret — not sent; ✕ throws them away", async ({ page, request }) => {
    test.setTimeout(120_000);
    await page.goto(`/#/agents/chats/${chatId}`);
    const field = page.getByPlaceholder(/^Message /);
    await field.fill("Hallo Team. Danke!");
    await field.evaluate((el: HTMLTextAreaElement) => (el.selectionStart = el.selectionEnd = "Hallo Team.".length));

    await page.getByRole("button", { name: "Dictate" }).click();
    const strip = page.getByRole("status", { name: "Dictated text" });
    await expect(strip).toContainText(/Listening|Notiz|Projekt|Max|schreib/i, { timeout: 30_000 });
    // live words while it listens, and the clock running
    await expect(strip).toContainText(/notiz|projekt|schreib|website|webseite/i, { timeout: 30_000 });
    await expect(page.getByRole("group", { name: "Dictation" })).toContainText(/0:0[2-9]|0:[1-5]\d/);

    await page.getByRole("button", { name: "Stop dictating and insert the text" }).click();
    await expect(field).toHaveValue(/^Hallo Team\. .*(notiz|projekt).* Danke!$/is, { timeout: 60_000 });
    await expect(page.getByRole("button", { name: "Dictate" })).toBeEnabled();
    const chat = (await (await request.get(`/api/chats/${chatId}`)).json()) as Chat;
    expect(chat.events.some((e) => e.type === "user_message")).toBe(false);

    // again, and throw it away: the field stays as it was
    const before = await field.inputValue();
    await page.getByRole("button", { name: "Dictate" }).click();
    await expect(page.getByRole("button", { name: "Stop dictating and insert the text" })).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Discard dictation" }).click();
    await expect(page.getByRole("button", { name: "Dictate" })).toBeEnabled();
    await quiet(1500, "a discarded dictation inserts nothing afterwards");
    await expect(field).toHaveValue(before);

    // ✕ while the microphone is still opening: it does not start after all.
    await page.getByRole("button", { name: "Dictate" }).click();
    await page.getByRole("button", { name: "Discard dictation" }).click();
    await expect(page.getByRole("button", { name: "Dictate" })).toBeVisible();
    await quiet(2500, "the microphone does not start after all");
    await expect(page.getByRole("group", { name: "Dictation" })).toHaveCount(0);
    await expect(field).toHaveValue(before);
  });
});
