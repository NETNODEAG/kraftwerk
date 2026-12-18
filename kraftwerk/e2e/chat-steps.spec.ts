import { writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

/**
 * What the thread's plain view (expert mode off) says an agent does: the working line names the step
 * under way in plain words, and each stretch of work is one folded line that opens into its steps.
 * Expert mode shows the raw lines and the thinking instead. The agent is the scripted fake
 * (test/helpers/fake-acp-agent.mjs "work in steps"): it reads a file, then runs a command it
 * describes, until the test lets it finish.
 */
test.describe("chat steps in the plain view", () => {
  let id = "";
  test.beforeAll(async ({ request }) => {
    id = ((await (await request.post("/api/chats", { data: { agent: "claude", scope: { kind: "kraftwerk" } } })).json()) as { id: string }).id;
    await request.patch(`/api/chats/${id}`, { data: { title: "steps chat" } });
  });
  test.afterAll(async ({ request }) => {
    if (id) await request.delete(`/api/chats/${id}`);
  });

  test("the working line names the step under way; a stretch of work is one line that opens into its steps; expert mode shows the raw lines", async ({ page, request }) => {
    await page.addInitScript(() => {
      if (!sessionStorage.getItem("steps-seeded")) {
        localStorage.setItem("kw-expert", "off");
        sessionStorage.setItem("steps-seeded", "1");
      }
    });
    await page.goto(`/#/agents/chats/${id}?kind=chats`);
    const chat = page.getByRole("region", { name: "Conversation" });
    const box = chat.getByRole("textbox").last();
    await box.fill("work in steps");
    await box.press("Enter");

    // At work: what it is doing now, in the agent's own words — not the command, not its thinking.
    const working = page.locator(".chat-working");
    await expect(working.locator(".chat-step")).toHaveText("· Run the tests");
    await expect(working).toContainText("is working");
    const steps = page.locator(".chat-steps");
    await expect(steps).toHaveCount(1);
    await expect(steps.locator(".chat-steps-summary")).toHaveText("2 steps so far · ran 1 command, read 1 file");
    await expect(chat).not.toContainText("npm test 2>&1");
    await expect(chat).not.toContainText("read first, then test");

    // The agent finishes: the line says what was done, and opens into the steps.
    const cwd = ((await (await request.get(`/api/chats/${id}`)).json()) as { meta: { cwd: string } }).meta.cwd;
    writeFileSync(path.join(cwd, ".steps-done"), "");
    await expect(chat).toContainText("steps done");
    await expect(working).toHaveCount(0);
    await expect(steps.locator(".chat-steps-summary")).toHaveText("2 steps · ran 1 command, read 1 file");
    await expect(steps.locator(".chat-steps-list")).toBeHidden();
    await steps.locator("summary").click();
    await expect(steps.locator(".chat-steps-list li")).toHaveText(["Read notes.md", "Run the tests"]);

    // Expert mode: every raw line and the thinking, no folded line.
    await page.locator(".topbar .expert-toggle").click();
    await expect(steps).toHaveCount(0);
    await expect(chat).toContainText("npm test 2>&1 | tail -5");
    await expect(chat.getByText("thinking", { exact: true })).toBeVisible();
    await page.locator(".topbar .expert-toggle").click();
    await expect(steps).toHaveCount(1);
  });
});
