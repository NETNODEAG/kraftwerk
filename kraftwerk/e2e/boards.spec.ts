import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (): string => (JSON.parse(readFileSync(path.join(here, ".fixture.json"), "utf8")) as { root: string }).root;

/**
 * Boards in the browser: the flag hides the tab, settings turn it on,
 * a project's first board is created on first use from its boards tab, a task
 * is added from a column and lands on disk as a folder, its page logs a
 * comment and a status change, the review count shows on the tab, the
 * palette finds the task, and removal moves the folder to the trash. No
 * agent is woken: nothing is assigned.
 */
test.describe("boards", () => {
  const project = "relaunch-site";
  const boardDir = () => path.join(fixture(), "kraftwerk-data", "projects", project, "boards", "tasks");

  test.beforeAll(async ({ request }) => {
    await request.put("/api/settings", { data: { projects: { enabled: true }, boards: { enabled: false } } });
    await request.post("/api/projects", { data: { title: "Relaunch site", slug: project } });
  });
  test.afterAll(async ({ request }) => {
    await request.delete(`/api/projects/${project}`);
    await request.put("/api/settings", { data: { projects: { enabled: false }, boards: { enabled: false } } });
  });

  test("the project's list has no boards until settings turn the feature on", async ({ page }) => {
    await page.goto(`/#/projects/${project}`);
    const boardsTile = page.getByRole("region", { name: "kinds" }).getByRole("button", { name: "show only boards" });
    await expect(page.getByRole("region", { name: "kinds" }).getByRole("button", { name: "show only chats" })).toBeVisible();
    await expect(boardsTile).toHaveCount(0);
    await expect(page.locator(".rail a[href='#/boards']")).toHaveCount(0);

    await page.goto("/#/settings");
    await page.getByRole("checkbox", { name: /keep the work as boards of tasks/ }).check();
    await page.getByRole("button", { name: "save changes" }).click();
    await expect(page.getByText("saved")).toBeVisible();
    expect(readFileSync(path.join(fixture(), "kraftwerk.yml"), "utf8")).toMatch(/^boards: \{\}$/m);

    await page.goto(`/#/projects/${project}`);
    // A project's boards are a kind of its list; the rail has neither a boards group nor rows under a project.
    await expect(page.locator(".rail a[href='#/boards']")).toHaveCount(0);
    await expect(boardsTile).toBeVisible();
    await expect(page.locator(".rail [data-nested]")).toHaveCount(0);
  });

  test("the project's default board is created on first use; a task added from a column is a folder", async ({ page }) => {
    // The list filtered to boards has none yet, and says where the first one comes from.
    await page.goto(`/#/projects/${project}`);
    await page.getByRole("region", { name: "kinds" }).getByRole("button", { name: "show only boards" }).click();
    await page.getByRole("region", { name: "Contents" }).getByRole("link", { name: "Open the tasks board" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${project}/boards/tasks$`));
    expect(existsSync(path.join(boardDir(), "board.md"))).toBe(true);
    for (const col of ["Draft", "Todo", "In progress", "Review", "Done"]) await expect(page.getByRole("region", { name: col })).toBeVisible();

    const todo = page.getByRole("region", { name: "Todo" });
    await todo.getByRole("button", { name: /task/ }).click();
    await page.getByRole("textbox", { name: "new task in todo" }).fill("Write a press release");
    await page.keyboard.press("Enter");
    await expect(todo.getByText("Write a press release")).toBeVisible();
    const dir = path.join(boardDir(), "tasks", "1-write-a-press-release");
    await expect.poll(() => existsSync(path.join(dir, "task.md"))).toBe(true);
    expect(readFileSync(path.join(dir, "task.md"), "utf8")).toMatch(/^status: todo$/m);
    expect(readFileSync(path.join(dir, "log.md"), "utf8")).toMatch(/Created in Todo \(human:[a-z0-9._-]+\)/);
  });

  test("the task page logs a comment and a status change; the project's list shows the board with the task in its column", async ({ page }) => {
    await page.goto(`/#/projects/${project}/boards/tasks/1-write-a-press-release`);
    await expect(page.getByRole("textbox", { name: "task title" })).toHaveValue("Write a press release");
    await page.getByRole("textbox", { name: "log entry" }).fill("draft is on its way");
    await page.keyboard.press("Enter");
    await expect(page.getByText("draft is on its way")).toBeVisible();
    const log = () => readFileSync(path.join(boardDir(), "tasks", "1-write-a-press-release", "log.md"), "utf8");
    await expect.poll(log).toMatch(/draft is on its way \(human:[a-z0-9._-]+\)/);

    await page.getByRole("combobox", { name: "status" }).selectOption("review");
    await expect.poll(() => readFileSync(path.join(boardDir(), "tasks", "1-write-a-press-release", "task.md"), "utf8")).toMatch(/^status: review$/m);
    await expect.poll(log).toMatch(/Moved Todo → Review \(human:[a-z0-9._-]+\)/);
    // The board is a page of its own; back in the project it is a row of the list, shown as columns side by side, the task a card in its column.
    await page.goto(`/#/projects/${project}`);
    await page.locator(".artifact-row[data-artifact='boards']").click();
    const columns = page.getByRole("complementary", { name: "Preview" }).locator(".board-glance");
    for (const col of ["Draft", "Todo", "In progress", "Review", "Done"]) await expect(columns.getByRole("group", { name: col })).toBeVisible();
    await expect(columns.getByRole("group", { name: "Review" })).toContainText("Write a press release");
    await expect(columns.getByRole("group", { name: "Todo" })).not.toContainText("Write a press release");
  });

  test("Home lists the task and shows it on the right; a card of the board's preview opens its task there too", async ({ page }) => {
    await page.goto("/#/");
    const tiles = page.getByRole("region", { name: "kinds" });
    await tiles.getByRole("button", { name: "show only tasks" }).click();
    const row = page.locator(".artifact-row").filter({ hasText: "Write a press release" });
    await expect(row).toContainText("#1 · Tasks · Review");
    await row.click();
    const preview = page.getByRole("complementary", { name: "Preview" });
    await expect(preview.getByRole("textbox", { name: "task title" })).toHaveValue("Write a press release");
    await expect(preview.getByRole("link", { name: "focus", exact: true })).toHaveAttribute("href", `#/projects/${project}/boards/tasks/1-write-a-press-release`);

    // From the board: its columns in the preview, a card opening the task in the same column.
    await tiles.getByRole("button", { name: "show only boards" }).click();
    await page.locator(".artifact-row[data-artifact='boards']").first().click();
    // "new task" on the board's preview opens a modal; the task lands in the column picked, without leaving Home.
    await preview.getByRole("button", { name: "new task" }).click();
    const dialog = page.getByRole("dialog", { name: "new task" });
    await expect(dialog.getByRole("combobox", { name: "new task column" })).toHaveValue("todo");
    await expect(dialog.getByRole("button", { name: "add task" })).toBeDisabled();
    await dialog.getByRole("textbox", { name: "new task title" }).fill("Book the venue");
    await dialog.getByRole("textbox", { name: "new task notes" }).fill("Somewhere with a stage.");
    await dialog.getByRole("button", { name: "add task" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(preview.locator(".board-glance").getByRole("group", { name: "Todo" })).toContainText("Book the venue");
    await expect.poll(() => existsSync(path.join(boardDir(), "tasks", "2-book-the-venue", "task.md"))).toBe(true);
    expect(readFileSync(path.join(boardDir(), "tasks", "2-book-the-venue", "task.md"), "utf8")).toMatch(/Somewhere with a stage/);
    // Escape closes it without making anything.
    await preview.getByRole("button", { name: "new task" }).click();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    await preview.locator(".board-glance").getByRole("link", { name: /Write a press release/ }).click();
    await expect(page).toHaveURL(/open=tasks/);
    await expect(preview.getByRole("textbox", { name: "task title" })).toHaveValue("Write a press release");
  });

  test("the palette finds the task and opens it", async ({ page }) => {
    await page.goto("/#/");
    await page.keyboard.press("ControlOrMeta+k");
    const dialog = page.getByRole("dialog", { name: /jump to/ });
    await page.getByRole("textbox", { name: "search" }).fill("press release");
    await expect(dialog.getByRole("option")).toHaveCount(1);
    await expect(dialog.getByRole("option")).toContainText("task");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`#/projects/${project}/boards/tasks/1-write-a-press-release`));
  });

  test("a workspace board is linked from the project's boards list and unlinked in its settings", async ({ page, request }) => {
    expect((await request.post("/api/boards", { data: { title: "Ops desk", slug: "ops-desk" } })).status()).toBe(201);
    try {
      // A board's page is the board alone (focus mode): the project's list of boards, with the link, is beside "new board".
      await page.goto(`/#/projects/${project}/boards/new`);
      await page.getByRole("combobox", { name: "link a workspace board" }).selectOption("ops-desk");
      await expect(page).toHaveURL(/#\/boards\/ops-desk$/);
      expect(readFileSync(path.join(fixture(), "kraftwerk-data", "boards", "ops-desk", "board.md"), "utf8")).toMatch(new RegExp(`^projects:\\n  - ${project}$`, "m"));

      await page.goto(`/#/projects/${project}/boards/new`);
      const row = page.locator(".runs-side").getByRole("link", { name: /Ops desk/ });
      await expect(row).toContainText("workspace board");
      await expect(page.getByRole("combobox", { name: "link a workspace board" })).toHaveCount(0);

      await page.goto("/#/boards/ops-desk/settings");
      await page.getByRole("checkbox", { name: "Relaunch site" }).uncheck();
      await page.getByRole("button", { name: "save", exact: true }).click();
      await expect(page.getByText("saved", { exact: true })).toBeVisible();
      await page.goto(`/#/projects/${project}/boards/new`);
      await expect(page.locator(".runs-side")).toBeVisible();
      await expect(page.locator(".runs-side").getByRole("link", { name: /Ops desk/ })).toHaveCount(0);
    } finally {
      await request.delete("/api/boards/ops-desk");
    }
  });

  test("a project's page links workspace boards among its other links; one board is linked from several projects", async ({ page, request }) => {
    const boardMd = () => readFileSync(path.join(fixture(), "kraftwerk-data", "boards", "ops-desk", "board.md"), "utf8");
    expect((await request.post("/api/boards", { data: { title: "Ops desk", slug: "ops-desk" } })).status()).toBe(201);
    expect((await request.post("/api/projects", { data: { title: "Second site", slug: "second-site" } })).ok()).toBeTruthy();
    try {
      for (const p of [project, "second-site"]) {
        await page.goto(`/#/projects/${p}/info`);
        const row = page.locator('[data-link-kind="boards"]');
        await expect(row).toContainText("none linked");
        await row.getByRole("button", { name: "link" }).click();
        await row.getByRole("combobox", { name: "link boards" }).selectOption("ops-desk");
        await row.getByRole("button", { name: "link", exact: true }).click();
        await expect(row.getByRole("link", { name: "ops-desk" })).toBeVisible();
      }
      expect(boardMd()).toMatch(new RegExp(`^projects:\\n  - ${project}\\n  - second-site$`, "m"));
      // Both projects list it with their own boards.
      for (const p of [project, "second-site"]) {
        expect(((await (await request.get(`/api/boards?project=${p}`)).json()) as { boards: { board: string }[] }).boards.map((b) => b.board)).toContain("ops-desk");
      }

      // Unlinked from one project, it stays linked to the other.
      const row = page.locator('[data-link-kind="boards"]');
      await row.getByRole("button", { name: "unlink ops-desk" }).click();
      await expect(row).toContainText("none linked");
      expect(boardMd()).toMatch(new RegExp(`^projects:\\n  - ${project}$`, "m"));
      expect(boardMd()).not.toContain("second-site");
    } finally {
      await request.delete("/api/projects/second-site");
      await request.delete("/api/boards/ops-desk");
    }
  });

  test("a session working on a task opens with the task beside it; one without a task opens alone", async ({ page, request }) => {
    const ref = `${project}/tasks/1-write-a-press-release`;
    const made = (await (await request.post("/api/chats", { data: { scope: { kind: "project", slug: project }, task: ref } })).json()) as { id: string };
    const plain = (await (await request.post("/api/chats", { data: { scope: { kind: "project", slug: project } } })).json()) as { id: string };
    try {
      // A link that names only the chat: what the chat is about comes with it.
      await page.goto(`/#/projects/${project}/chat/${made.id}`);
      await expect(page).toHaveURL(new RegExp(`#/projects/${project}/chat/${made.id}\\?open=tasks%3A${project}%3Atasks%3A1-write-a-press-release$`));
      const preview = page.getByRole("complementary", { name: "Preview" });
      await expect(preview.getByRole("textbox", { name: "task title" })).toHaveValue("Write a press release");
      // Beside its chat the task has no "work on this" window: the chat is that.
      await expect(preview.getByRole("textbox", { name: "what to do on the task" })).toHaveCount(0);
      await expect(preview.getByRole("link", { name: "focus", exact: true })).toHaveAttribute("href", `#/projects/${project}/boards/tasks/1-write-a-press-release`);
      // The task's row leads to the same pair.
      const row = page.locator(".artifact-row[data-artifact='tasks']", { hasText: "Write a press release" });
      await expect(row).toHaveAttribute("aria-current", "true");
      await expect(row).toHaveAttribute("href", new RegExp(`#/projects/${project}/chat/${made.id}\\?open=tasks`));

      await page.goto(`/#/projects/${project}/chat/${plain.id}`);
      await expect(page.locator("main.shell")).toHaveAttribute("data-pane", "chat");
      await expect(preview).toHaveCount(0);
      await expect(page).toHaveURL(new RegExp(`#/projects/${project}/chat/${plain.id}$`));
    } finally {
      await request.delete(`/api/chats/${made.id}`);
      await request.delete(`/api/chats/${plain.id}`);
    }
  });

  test("remove moves the task folder to the trash", async ({ page }) => {
    await page.goto(`/#/projects/${project}/boards/tasks/1-write-a-press-release`);
    await page.getByRole("button", { name: "remove" }).click();
    await page.getByRole("button", { name: "move to trash" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${project}/boards/tasks$`));
    await expect.poll(() => existsSync(path.join(boardDir(), "tasks", "1-write-a-press-release"))).toBe(false);
    expect(existsSync(path.join(fixture(), "kraftwerk-data", "trash", "tasks", project, "tasks", "1-write-a-press-release", "log.md"))).toBe(true);
  });
});
