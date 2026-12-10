import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (): string => (JSON.parse(readFileSync(path.join(here, ".fixture.json"), "utf8")) as { root: string }).root;

/**
 * Boards in the browser: the flag hides them, settings turn them on, a
 * project's first board is created on first use from its list of tasks, a
 * task is added from a column and lands on disk as a folder. A board is a
 * place of the rail: its row opens the columns with the rail beside them, a
 * card opens the task beside the columns (never instead of them), J and K
 * go through the column. The task logs a comment and a status change, the
 * palette finds it, and removal moves the folder to the trash. No agent is
 * woken: nothing is assigned.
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

  test("there are no boards and no tasks until settings turn the feature on; then the rail has the boards", async ({ page }) => {
    await page.goto(`/#/projects/${project}`);
    const strip = page.getByRole("region", { name: "kinds" });
    const tasksTile = strip.getByRole("button", { name: "show only tasks" });
    const boards = page.locator(".rail").getByRole("group", { name: "Boards" });
    await expect(strip.getByRole("button", { name: "show only chats" })).toBeVisible();
    await expect(tasksTile).toHaveCount(0);
    await expect(boards).toHaveCount(0);

    await page.goto("/#/settings");
    await page.getByRole("checkbox", { name: /keep the work as boards of tasks/ }).check();
    await page.getByRole("button", { name: "save changes" }).click();
    await expect(page.getByText("saved")).toBeVisible();
    expect(readFileSync(path.join(fixture(), "kraftwerk.yml"), "utf8")).toMatch(/^boards: \{\}$/m);

    await page.goto(`/#/projects/${project}`);
    // The boards are a group of the rail, with a way to the first one; the list's strip has the tasks and no button for boards.
    await expect(boards).toBeVisible();
    await expect(boards.getByRole("link", { name: "new board" }).first()).toHaveAttribute("href", `#/projects/${project}/boards/new`);
    await expect(boards.locator("[data-board]")).toHaveCount(0);
    await expect(tasksTile).toBeVisible();
    await expect(strip.getByRole("button", { name: "show only boards" })).toHaveCount(0);
    await expect(page.locator(".rail [data-nested]")).toHaveCount(0);
  });

  test("the project's default board is created on first use; a task added from a column is a folder", async ({ page }) => {
    // The list filtered to tasks has none yet, and says where the first board comes from.
    await page.goto(`/#/projects/${project}`);
    await page.getByRole("region", { name: "kinds" }).getByRole("button", { name: "show only tasks" }).click();
    await page.getByRole("region", { name: "Contents" }).getByRole("link", { name: "Open the tasks board" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${project}/boards/tasks$`));
    expect(existsSync(path.join(boardDir(), "board.md"))).toBe(true);
    // The board is a place: the rail is beside it, the list and the chat are not.
    await expect(page.locator("main.shell.cols")).toHaveAttribute("data-pane", "board");
    await expect(page.locator(".rail")).toBeVisible();
    await expect(page.getByRole("region", { name: "Contents" })).toBeHidden();
    await expect(page.locator(".focus-bar")).toHaveCount(0);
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

  test("the rail's row opens the board; a card opens the task beside the columns, J and K go through its column", async ({ page, request }) => {
    for (const title of ["Book the hall", "Print the badges"]) expect((await request.post(`/api/boards/tasks/tasks?project=${project}`, { data: { title, status: "todo" } })).status()).toBe(201);
    try {
      await page.goto("/#/");
      const row = page.locator(".rail").getByRole("group", { name: "Boards" }).locator(`[data-board="${project}:tasks"]`);
      // Three open tasks, none waiting for a review: the count, not the red one.
      await expect(row).toContainText("Tasks");
      await expect(row).toContainText("3");
      await row.click();
      await expect(page).toHaveURL(new RegExp(`#/projects/${project}/boards/tasks$`));
      await expect(row).toHaveAttribute("aria-current", "page");
      // Where you are is the board: neither Home nor its project is the place.
      await expect(page.locator(".rail").getByRole("link", { name: "Home" })).not.toHaveAttribute("aria-current", "page");
      await expect(page.locator(`.rail [data-project="${project}"]`)).not.toHaveAttribute("aria-current", "page");
      await expect(page).toHaveTitle(/^(\(\d+\) )?Tasks · Relaunch site — /);

      const todo = page.getByRole("region", { name: "Todo" });
      await todo.getByRole("link", { name: "Write a press release" }).click();
      await expect(page).toHaveURL(new RegExp(`#/projects/${project}/boards/tasks/1-write-a-press-release$`));
      // The task is beside the columns, which stay.
      const task = page.getByRole("complementary", { name: "Task" });
      await expect(task.getByRole("textbox", { name: "task title" })).toHaveValue("Write a press release");
      await expect(todo).toBeVisible();
      await expect(todo.locator("[data-task='1-write-a-press-release']")).toHaveAttribute("aria-current", "true");
      await expect(task.locator(".task-where")).toHaveText("1 of 3 · Todo");
      await expect(page).toHaveTitle(/^(\(\d+\) )?#1 Write a press release · Tasks — /);

      await page.keyboard.press("j");
      await expect(task.getByRole("textbox", { name: "task title" })).toHaveValue("Book the hall");
      await expect(task.locator(".task-where")).toHaveText("2 of 3 · Todo");
      await task.getByRole("button", { name: "next task in the column" }).click();
      await expect(task.getByRole("textbox", { name: "task title" })).toHaveValue("Print the badges");
      await expect(task.getByRole("button", { name: "next task in the column" })).toBeDisabled();
      await page.keyboard.press("k");
      await expect(task.getByRole("textbox", { name: "task title" })).toHaveValue("Book the hall");
      // A j typed into a field is typing, not going on.
      await task.getByRole("textbox", { name: "log entry" }).pressSequentially("jk");
      await expect(task.locator(".task-where")).toHaveText("2 of 3 · Todo");
      await task.getByRole("textbox", { name: "log entry" }).fill("");
      await task.getByRole("link", { name: "close the task" }).click();
      await expect(page).toHaveURL(new RegExp(`#/projects/${project}/boards/tasks$`));
      await expect(task).toHaveCount(0);
      // Going up and down replaced one another: Back is the task the column was entered at, not the last one read.
      await page.goBack();
      await expect(page).toHaveURL(new RegExp(`#/projects/${project}/boards/tasks/2-book-the-hall$`));
      await page.goBack();
      await expect(page).toHaveURL(new RegExp(`#/projects/${project}/boards/tasks$`));
    } finally {
      for (const n of [2, 3]) await request.delete(`/api/boards/tasks/tasks/${n}?project=${project}`);
    }
  });

  test("the task says where it stands, logs a comment and a status change; the list of boards leads to the board, the task a card in its column", async ({ page, request }) => {
    await page.goto(`/#/projects/${project}/boards/tasks/1-write-a-press-release`);
    await expect(page.getByRole("textbox", { name: "task title" })).toHaveValue("Write a press release");
    await page.getByRole("textbox", { name: "log entry" }).fill("draft is on its way");
    await page.keyboard.press("Enter");
    // In the task's activity (and, as its last line, on its card).
    await expect(page.getByRole("region", { name: "activity" }).getByText("draft is on its way")).toBeVisible();
    const log = () => readFileSync(path.join(boardDir(), "tasks", "1-write-a-press-release", "log.md"), "utf8");
    await expect.poll(log).toMatch(/draft is on its way \(human:[a-z0-9._-]+\)/);

    // Where it stands, read from the task's own text: its way through the board, whose move it is, what was done.
    const stands = page.getByRole("region", { name: "where it stands" });
    await expect(stands.getByRole("radio", { name: "Todo" })).toHaveAttribute("aria-checked", "true");
    await expect(stands).toContainText("Nobody has it yet");
    await expect(stands).toContainText("2 entries");
    // The description is read first; its checklist is the task's steps, ticked where they are read.
    const taskMd = () => readFileSync(path.join(boardDir(), "tasks", "1-write-a-press-release", "task.md"), "utf8");
    expect((await request.put(`/api/boards/tasks/tasks/1?project=${project}`, { data: { notes: "## Steps\n\n- [ ] Draft the **text**\n- [ ] Send it out\n" } })).ok()).toBe(true);
    await expect(stands).toContainText("0 of 2 steps done");
    await expect(stands.getByText("Next open step")).toBeVisible();
    await expect(stands).toContainText("Draft the text");
    await stands.getByRole("checkbox", { name: "tick off the next step" }).click();
    await expect.poll(taskMd).toMatch(/^- \[x\] Draft the \*\*text\*\*$/m);
    await expect(stands).toContainText("1 of 2 steps done");
    await expect(stands).toContainText("Send it out");
    const description = page.getByRole("region", { name: "description" });
    await expect(description.getByRole("heading", { name: "Steps" })).toBeVisible();
    await expect(description.getByRole("checkbox").first()).toBeChecked();
    await description.getByRole("checkbox").nth(1).click();
    await expect.poll(taskMd).toMatch(/^- \[x\] Send it out$/m);
    await expect(stands).toContainText("2 of 2 steps done");
    await expect(stands.getByText("Next open step")).toHaveCount(0);
    // Asked for, the description is the editor.
    await expect(description.locator(".task-doc")).toHaveCount(0);
    await description.getByRole("button", { name: "edit", exact: true }).click();
    await expect(description.locator(".task-doc")).toBeVisible();
    await description.getByRole("button", { name: "done", exact: true }).click();
    await expect(description.locator(".task-doc")).toHaveCount(0);
    expect(taskMd()).toMatch(/^- \[x\] Send it out$/m);

    // A step of the way is pressed to move the task there.
    await stands.getByRole("radio", { name: "Review" }).click();
    await expect.poll(taskMd).toMatch(/^status: review$/m);
    await expect.poll(log).toMatch(/Moved Todo → Review \(human:[a-z0-9._-]+\)/);
    await expect(stands.getByRole("radio", { name: "Review" })).toHaveAttribute("aria-checked", "true");
    await expect(stands).toContainText("It waits for your review");
    await expect(stands.getByRole("button", { name: "approve · mark done" })).toBeVisible();
    // The history tells a move from what somebody wrote down; "milestones" leaves only the moves.
    const history = page.getByRole("region", { name: "activity" });
    await expect(history).toContainText("Todo → Review");
    await history.getByRole("button", { name: "milestones" }).click();
    await expect(history.getByText("draft is on its way")).toHaveCount(0);
    await expect(history).toContainText("Created in Todo");
    // The board is in the rail, now with what waits for a review; the stream of the list has no row for it.
    await page.goto(`/#/projects/${project}`);
    await expect(page.locator(".artifact-row").first()).toBeVisible();
    await expect(page.locator(".artifact-row[data-artifact='boards']")).toHaveCount(0);
    await expect(page.locator(`.rail [data-board="${project}:tasks"] [data-ui='badge']`)).toHaveText("1");
    // Every board is the list filtered to boards, where the rail's heading leads; a row there goes to the board.
    await page.locator(".rail").getByRole("group", { name: "Boards" }).getByRole("link", { name: "boards", exact: true }).click();
    await expect(page).toHaveURL(/#\/\?kind=boards$/);
    await page.locator(".artifact-row[data-artifact='boards']").click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${project}/boards/tasks$`));
    await expect(page.getByRole("region", { name: "Review" })).toContainText("Write a press release");
    // Beside a chat a board is its columns at a glance (what a chat's chip opens): the task a card in its column.
    await page.goto(`/#/projects/${project}?open=boards:${project}:tasks`);
    const columns = page.getByRole("complementary", { name: "Preview" }).locator(".board-glance");
    for (const col of ["Draft", "Todo", "In progress", "Review", "Done"]) await expect(columns.getByRole("group", { name: col })).toBeVisible();
    await expect(columns.getByRole("group", { name: "Review" })).toContainText("Write a press release");
    await expect(columns.getByRole("group", { name: "Todo" })).not.toContainText("Write a press release");
  });

  test("Home lists the task under its board and shows it on the right; a card of the board's glance opens its task there too", async ({ page }) => {
    await page.goto("/#/");
    const tiles = page.getByRole("region", { name: "kinds" });
    await tiles.getByRole("button", { name: "show only tasks" }).click();
    // The tasks are listed board by board, under the board's name, which leads to its columns.
    await expect(page.locator(".list-board")).toHaveText(/Tasks/);
    await expect(page.locator(".list-board")).toHaveAttribute("href", `#/projects/${project}/boards/tasks`);
    const row = page.locator(".artifact-row").filter({ hasText: "Write a press release" });
    await expect(row).toContainText("#1 · Tasks · Review");
    await row.click();
    const preview = page.getByRole("complementary", { name: "Preview" });
    await expect(preview.getByRole("textbox", { name: "task title" })).toHaveValue("Write a press release");
    // More room for a task is its board, with the task open on it.
    await expect(preview.getByRole("link", { name: "board", exact: true })).toHaveAttribute("href", `#/projects/${project}/boards/tasks/1-write-a-press-release`);

    // The board's glance (beside a chat): its columns, a card opening the task in the same column.
    await page.goto(`/#/?open=boards:${project}:tasks`);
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
    const linked = async (): Promise<string[]> => ((await (await request.get(`/api/boards?project=${project}`)).json()) as { boards: { board: string }[] }).boards.map((b) => b.board);
    try {
      // Under the form for a board of the project's own: a workspace board to link instead. Linked, it opens.
      await page.goto(`/#/projects/${project}/boards/new`);
      await page.getByRole("combobox", { name: "link a workspace board" }).selectOption("ops-desk");
      await expect(page).toHaveURL(/#\/boards\/ops-desk$/);
      await expect(page.getByRole("region", { name: "Board Ops desk" })).toBeVisible();
      expect(readFileSync(path.join(fixture(), "kraftwerk-data", "boards", "ops-desk", "board.md"), "utf8")).toMatch(new RegExp(`^projects:\\n  - ${project}$`, "m"));
      expect(await linked()).toContain("ops-desk");

      // Nothing is left to link.
      await page.goto(`/#/projects/${project}/boards/new`);
      await expect(page.getByRole("textbox", { name: "board title" })).toBeVisible();
      await expect(page.getByRole("combobox", { name: "link a workspace board" })).toHaveCount(0);

      // A board's settings are a page with its own way back to the board.
      await page.goto("/#/boards/ops-desk/settings");
      await expect(page.locator(".focus-bar")).toHaveCount(0);
      await page.getByRole("checkbox", { name: "Relaunch site" }).uncheck();
      await page.getByRole("button", { name: "save", exact: true }).click();
      await expect(page.getByText("saved", { exact: true })).toBeVisible();
      expect(await linked()).not.toContain("ops-desk");
      await page.getByRole("link", { name: "Ops desk" }).click();
      await expect(page).toHaveURL(/#\/boards\/ops-desk$/);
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
      await expect(preview.getByRole("link", { name: "board", exact: true })).toHaveAttribute("href", `#/projects/${project}/boards/tasks/1-write-a-press-release`);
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
