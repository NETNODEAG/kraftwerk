import { existsSync, readFileSync, utimesSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { closeMenu, inContext, kinds, showOnly } from "./nav.js";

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

  test("there are no boards and no tasks until settings turn the feature on; then the filter has both", async ({ page }) => {
    await page.goto(`/#/projects/${project}`);
    let strip = await kinds(page);
    await expect(strip.getByRole("button", { name: "Show only chats" })).toBeVisible();
    await expect(strip.getByRole("button", { name: "Show only tasks" })).toHaveCount(0);
    await expect(strip.getByRole("button", { name: "Show only boards" })).toHaveCount(0);

    await page.goto("/#/settings");
    await page.getByRole("checkbox", { name: /Keep the work as boards of tasks/ }).check();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Saved")).toBeVisible();
    expect(readFileSync(path.join(fixture(), "kraftwerk.yml"), "utf8")).toMatch(/^boards: \{\}$/m);

    await page.goto(`/#/projects/${project}`);
    // The boards and their tasks are kinds of the list's filter, with a way to the first board.
    strip = await kinds(page);
    await expect(strip.getByRole("button", { name: "Show only boards" })).toBeVisible();
    await expect(strip.getByRole("button", { name: "New board" })).toBeVisible();
    await expect(strip.getByRole("button", { name: "Show only tasks" })).toBeVisible();
    await closeMenu(page);
    await expect(page.locator(".artifact-row[data-artifact='boards']")).toHaveCount(0);
  });

  test("the project's default board is created on first use; a task added from a column is a folder", async ({ page }) => {
    // The list filtered to tasks has none yet, and says where the first board comes from.
    await page.goto(`/#/projects/${project}`);
    await showOnly(page, "tasks");
    await page.getByRole("region", { name: "Contents" }).getByRole("link", { name: "Open the tasks board" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${project}/boards/tasks$`));
    expect(existsSync(path.join(boardDir(), "board.md"))).toBe(true);
    // The board has the workpane: the sidebar stays beside it under the place's name, the chat does not.
    await expect(page.locator("main.shell.cols")).toHaveAttribute("data-pane", "board");
    await expect(page.locator(".place-name")).toBeVisible();
    await expect(page.getByRole("region", { name: "Contents" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Conversation" })).toBeHidden();
    await expect(page.locator(".thing-bar")).toHaveCount(0);
    for (const col of ["Draft", "Todo", "In progress", "Review", "Done"]) await expect(page.getByRole("region", { name: col })).toBeVisible();

    const todo = page.getByRole("region", { name: "Todo" });
    await todo.getByRole("button", { name: /Task/ }).click();
    await page.getByRole("textbox", { name: "New task in todo" }).fill("Write a press release");
    await page.keyboard.press("Enter");
    await expect(todo.getByText("Write a press release")).toBeVisible();
    const dir = path.join(boardDir(), "tasks", "1-write-a-press-release");
    await expect.poll(() => existsSync(path.join(dir, "task.md"))).toBe(true);
    expect(readFileSync(path.join(dir, "task.md"), "utf8")).toMatch(/^status: todo$/m);
    expect(readFileSync(path.join(dir, "log.md"), "utf8")).toMatch(/Created in Todo \(human:[a-z0-9._-]+\)/);
  });

  test("the list's row opens the board; a card opens the task beside the columns, J and K go through its column", async ({ page, request }) => {
    for (const title of ["Book the hall", "Print the badges"]) expect((await request.post(`/api/boards/tasks/tasks?project=${project}`, { data: { title, status: "todo" } })).status()).toBe(201);
    try {
      await page.goto("/#/");
      // A board is a row of the stream, one click from its columns; while it is up, its row is the current one.
      const row = page.locator(`.artifact-row[data-key="boards:${project}:tasks"]`);
      await expect(row).toContainText("Tasks");
      await row.click();
      await expect(page).toHaveURL(new RegExp(`#/projects/${project}/boards/tasks$`));
      await expect(row).toHaveAttribute("aria-current", "true");
      await expect(page).toHaveTitle(/^(\(\d+\) )?Tasks · Relaunch site — /);

      const todo = page.getByRole("region", { name: "Todo" });
      await todo.getByRole("link", { name: "Write a press release" }).click();
      await expect(page).toHaveURL(new RegExp(`#/projects/${project}/boards/tasks/1-write-a-press-release$`));
      // The task is beside the columns, which stay.
      const task = page.getByRole("complementary", { name: "Task" });
      await expect(task.getByRole("textbox", { name: "Task title" })).toHaveValue("Write a press release");
      await expect(todo).toBeVisible();
      await expect(todo.locator("[data-task='1-write-a-press-release']")).toHaveAttribute("aria-current", "true");
      await expect(task.locator(".task-where")).toHaveText("1 of 3 · Todo");
      await expect(page).toHaveTitle(/^(\(\d+\) )?#1 Write a press release · Tasks — /);

      await page.keyboard.press("j");
      await expect(task.getByRole("textbox", { name: "Task title" })).toHaveValue("Book the hall");
      await expect(task.locator(".task-where")).toHaveText("2 of 3 · Todo");
      await task.getByRole("button", { name: "Next task in the column" }).click();
      await expect(task.getByRole("textbox", { name: "Task title" })).toHaveValue("Print the badges");
      await expect(task.getByRole("button", { name: "Next task in the column" })).toBeDisabled();
      await page.keyboard.press("k");
      await expect(task.getByRole("textbox", { name: "Task title" })).toHaveValue("Book the hall");
      // A j typed into a field is typing, not going on.
      await task.getByRole("textbox", { name: "Log entry" }).pressSequentially("jk");
      await expect(task.locator(".task-where")).toHaveText("2 of 3 · Todo");
      await task.getByRole("textbox", { name: "Log entry" }).fill("");
      await task.getByRole("link", { name: "Close the task" }).click();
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
    await expect(page.getByRole("textbox", { name: "Task title" })).toHaveValue("Write a press release");
    await page.getByRole("textbox", { name: "Log entry" }).fill("draft is on its way");
    await page.keyboard.press("Enter");
    // In the task's activity (and, as its last line, on its card).
    await expect(page.getByRole("region", { name: "Activity" }).getByText("draft is on its way")).toBeVisible();
    const log = () => readFileSync(path.join(boardDir(), "tasks", "1-write-a-press-release", "log.md"), "utf8");
    await expect.poll(log).toMatch(/draft is on its way \(human:[a-z0-9._-]+\)/);

    // Where it stands, read from the task's own text: its way through the board, whose move it is, what was done.
    const stands = page.getByRole("region", { name: "Where it stands" });
    await expect(stands.getByRole("radio", { name: "Todo" })).toHaveAttribute("aria-checked", "true");
    await expect(stands).toContainText("Nobody has it yet");
    await expect(stands).toContainText("2 entries");
    // The description is read first; its checklist is the task's steps, ticked where they are read.
    const taskMd = () => readFileSync(path.join(boardDir(), "tasks", "1-write-a-press-release", "task.md"), "utf8");
    expect((await request.put(`/api/boards/tasks/tasks/1?project=${project}`, { data: { notes: "## Steps\n\n- [ ] Draft the **text**\n- [ ] Send it out\n" } })).ok()).toBe(true);
    await expect(stands).toContainText("0 of 2 steps done");
    await expect(stands.getByText("Next open step")).toBeVisible();
    await expect(stands).toContainText("Draft the text");
    await stands.getByRole("checkbox", { name: "Tick off the next step" }).click();
    await expect.poll(taskMd).toMatch(/^- \[x\] Draft the \*\*text\*\*$/m);
    await expect(stands).toContainText("1 of 2 steps done");
    await expect(stands).toContainText("Send it out");
    const description = page.getByRole("region", { name: "Description" });
    await expect(description.getByRole("heading", { name: "Steps" })).toBeVisible();
    await expect(description.getByRole("checkbox").first()).toBeChecked();
    await description.getByRole("checkbox").nth(1).click();
    await expect.poll(taskMd).toMatch(/^- \[x\] Send it out$/m);
    await expect(stands).toContainText("2 of 2 steps done");
    await expect(stands.getByText("Next open step")).toHaveCount(0);
    // Asked for, the description is the editor.
    await expect(description.locator(".task-doc")).toHaveCount(0);
    await description.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(description.locator(".task-doc")).toBeVisible();
    await description.getByRole("button", { name: "Done", exact: true }).click();
    await expect(description.locator(".task-doc")).toHaveCount(0);
    expect(taskMd()).toMatch(/^- \[x\] Send it out$/m);

    // A step of the way is pressed to move the task there.
    await stands.getByRole("radio", { name: "Review" }).click();
    await expect.poll(taskMd).toMatch(/^status: review$/m);
    await expect.poll(log).toMatch(/Moved Todo → Review \(human:[a-z0-9._-]+\)/);
    await expect(stands.getByRole("radio", { name: "Review" })).toHaveAttribute("aria-checked", "true");
    await expect(stands).toContainText("It waits for your review");
    await expect(stands.getByRole("button", { name: "Approve · mark done" })).toBeVisible();
    // The history tells a move from what somebody wrote down; "milestones" leaves only the moves.
    const history = page.getByRole("region", { name: "Activity" });
    await expect(history).toContainText("Todo → Review");
    await history.getByRole("button", { name: "Milestones" }).click();
    await expect(history.getByText("draft is on its way")).toHaveCount(0);
    await expect(history).toContainText("Created in Todo");
    // The board is a row of the project's stream; every board is the list filtered to boards, and a row there goes to the board.
    await page.goto(`/#/projects/${project}`);
    await expect(page.locator(".artifact-row[data-artifact='boards']")).toHaveCount(1);
    await page.goto("/#/");
    await showOnly(page, "boards");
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
    await showOnly(page, "tasks");
    // The tasks are listed board by board, under the board's name, which leads to its columns.
    await expect(page.locator(".list-board")).toHaveText(/Tasks/);
    await expect(page.locator(".list-board")).toHaveAttribute("href", `#/projects/${project}/boards/tasks`);
    const row = page.locator(".artifact-row").filter({ hasText: "Write a press release" });
    await expect(row).toContainText("#1 · Tasks · Review");
    await row.click();
    const preview = page.getByRole("complementary", { name: "Preview" });
    await expect(preview.getByRole("textbox", { name: "Task title" })).toHaveValue("Write a press release");
    // More room for a task is its board, with the task open on it.
    await expect(preview.getByRole("link", { name: "Board", exact: true })).toHaveAttribute("href", `#/projects/${project}/boards/tasks/1-write-a-press-release`);

    // The board's glance (beside a chat): its columns, a card opening the task in the same column.
    await page.goto(`/#/?open=boards:${project}:tasks`);
    // "new task" on the board's preview opens a modal; the task lands in the column picked, without leaving Home.
    await preview.getByRole("button", { name: "New task" }).click();
    const dialog = page.getByRole("dialog", { name: "New task" });
    await expect(dialog.getByRole("combobox", { name: "New task column" })).toHaveValue("todo");
    await expect(dialog.getByRole("button", { name: "Add task" })).toBeDisabled();
    await dialog.getByRole("textbox", { name: "New task title" }).fill("Book the venue");
    await dialog.getByRole("textbox", { name: "New task notes" }).fill("Somewhere with a stage.");
    await dialog.getByRole("button", { name: "Add task" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(preview.locator(".board-glance").getByRole("group", { name: "Todo" })).toContainText("Book the venue");
    await expect.poll(() => existsSync(path.join(boardDir(), "tasks", "2-book-the-venue", "task.md"))).toBe(true);
    expect(readFileSync(path.join(boardDir(), "tasks", "2-book-the-venue", "task.md"), "utf8")).toMatch(/Somewhere with a stage/);
    // Escape closes it without making anything.
    await preview.getByRole("button", { name: "New task" }).click();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    await preview.locator(".board-glance").getByRole("link", { name: /Write a press release/ }).click();
    await expect(page).toHaveURL(/open=tasks/);
    await expect(preview.getByRole("textbox", { name: "Task title" })).toHaveValue("Write a press release");
  });

  test("Home leads with the board and, under it, the tasks worked on in the last hours; its fold puts them away; a board whose tasks all rest is not listed", async ({ page }) => {
    const key = `boards:${project}:tasks`;
    const taskFile = (slug: string) => path.join(boardDir(), "tasks", slug, "task.md");
    const age = (slug: string, hours: number) => utimesSync(taskFile(slug), new Date(Date.now() - hours * 3_600_000), new Date(Date.now() - hours * 3_600_000));
    try {
      await page.goto("/#/");
      const list = page.getByRole("region", { name: "Contents" });
      const board = list.locator(`.list-boards [data-board='${key}']`);
      // The board is the list's first row, above the chats and the rest; it leads to its columns.
      await expect(list.locator(".artifact-row").first()).toHaveAttribute("data-key", key);
      await expect(board.locator(".artifact-row[data-artifact='boards']")).toHaveAttribute("href", `#/projects/${project}/boards/tasks`);
      // Its tasks follow it, indented; they and the board are not rows of the stream too.
      const under = board.locator("[data-under] .artifact-row[data-artifact='tasks']");
      await expect(under).toHaveCount(2);
      await expect(under.filter({ hasText: "Write a press release" })).toBeVisible();
      // A task's row has its number before its title.
      await expect(under.filter({ hasText: "Write a press release" }).locator(".task-no")).toHaveText("#1");
      await expect(under.filter({ hasText: "Book the venue" }).locator(".task-no")).toHaveText("#2");
      await expect(list.getByRole("region", { name: "Everything" }).locator(".artifact-row[data-artifact='tasks'], .artifact-row[data-artifact='boards']")).toHaveCount(0);

      // The fold puts the tasks away: the board says how many, and stays folded in this browser.
      const fold = board.locator(".board-fold");
      await expect(fold).toHaveAttribute("aria-expanded", "true");
      await fold.click();
      await expect(fold).toHaveAttribute("aria-expanded", "false");
      await expect(under).toHaveCount(0);
      await expect(board.locator(".section-count")).toHaveText("2");
      await page.reload();
      await expect(board.locator(".board-fold")).toHaveAttribute("aria-expanded", "false");
      await expect(under).toHaveCount(0);
      await board.locator(".board-fold").click();
      await expect(under).toHaveCount(2);

      // A task nobody touched for more than six hours is not under the board.
      age("2-book-the-venue", 7);
      await page.reload();
      await expect(under).toHaveCount(1);
      await expect(under).toContainText("Write a press release");
      // All of them rest: the board is not listed either. Filtered to tasks, they are all there.
      age("1-write-a-press-release", 7);
      await page.reload();
      await expect(list.getByRole("region", { name: "Everything" })).toBeVisible();
      await expect(list.locator(".list-boards")).toHaveCount(0);
      await expect(list.locator(".artifact-row[data-artifact='tasks'], .artifact-row[data-artifact='boards']")).toHaveCount(0);
      await showOnly(page, "tasks");
      await expect(list.locator(".artifact-row[data-artifact='tasks']")).toHaveCount(2);
      // The task that is open stays listed under its board, however long it rested.
      await list.locator(".artifact-row", { hasText: "Book the venue" }).click();
      await showOnly(page, "everything");
      await expect(under).toHaveCount(1);
      await expect(under).toHaveAttribute("aria-current", "true");
      await expect(under).toContainText("Book the venue");
    } finally {
      age("1-write-a-press-release", 0);
      age("2-book-the-venue", 0);
    }
  });

  test("of a board's tasks the list has the five most at hand and none that is done; hovered, a row says more", async ({ page, request }) => {
    expect((await request.post("/api/boards", { data: { title: "Crowd desk", slug: "crowd-desk" } })).status()).toBe(201);
    try {
      for (const n of [1, 2, 3, 4, 5, 6, 7]) expect((await request.post("/api/boards/crowd-desk/tasks", { data: { title: `Crowd task ${n}`, status: n === 7 ? "done" : "todo" } })).status()).toBe(201);
      await page.goto("/#/");
      const board = page.getByRole("region", { name: "Contents" }).locator(".list-boards [data-board='boards::crowd-desk']");
      const under = board.locator("[data-under] .artifact-row[data-artifact='tasks']");
      // Six are at hand: five are listed, and a line leads to the board for the rest. The finished one is not among them.
      await expect(under).toHaveCount(5);
      await expect(board.locator(".board-more")).toHaveText("1 more");
      await expect(board.locator(".board-more")).toHaveAttribute("href", "#/boards/crowd-desk");
      await expect(board.locator(".artifact-row", { hasText: "Crowd task 7" })).toHaveCount(0);
      // Hovered, a task says who has it and when it changed; the board its tasks by column and how many are listed.
      await expect(under.first()).toHaveAttribute("title", /^Crowd task \d — Task · #\d · Crowd desk · Todo\nunassigned[\s\S]*\nchanged /);
      await expect(board.locator(".artifact-row[data-artifact='boards']")).toHaveAttribute("title", /\nTodo 6 · Done 1\n6 worked on in the last 6 hours, the 5 most at hand listed$/);
      // Folded, the board counts every one at hand.
      await board.locator(".board-fold").click();
      await expect(board.locator(".section-count")).toHaveText("6");
    } finally {
      await request.delete("/api/boards/crowd-desk");
    }
  });

  test("the palette finds the task and opens it", async ({ page }) => {
    await page.goto("/#/");
    // The app starts after its language loaded: the keys work once the top bar is there.
    await expect(page.getByRole("button", { name: "Search" })).toBeVisible();
    await page.keyboard.press("ControlOrMeta+k");
    const dialog = page.getByRole("dialog", { name: /Jump to/ });
    await page.getByRole("textbox", { name: "Search" }).fill("press release");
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
      await page.getByRole("combobox", { name: "Link a workspace board" }).selectOption("ops-desk");
      await expect(page).toHaveURL(/#\/boards\/ops-desk$/);
      await expect(page.getByRole("region", { name: "Board Ops desk" })).toBeVisible();
      expect(readFileSync(path.join(fixture(), "kraftwerk-data", "boards", "ops-desk", "board.md"), "utf8")).toMatch(new RegExp(`^projects:\\n  - ${project}$`, "m"));
      expect(await linked()).toContain("ops-desk");

      // Nothing is left to link.
      await page.goto(`/#/projects/${project}/boards/new`);
      await expect(page.getByRole("textbox", { name: "Board title" })).toBeVisible();
      await expect(page.getByRole("combobox", { name: "Link a workspace board" })).toHaveCount(0);

      // A board's settings are a page with its own way back to the board.
      await page.goto("/#/boards/ops-desk/settings");
      await expect(page.locator(".thing-bar")).toHaveCount(0);
      await page.getByRole("checkbox", { name: "Relaunch site" }).uncheck();
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByText("Saved", { exact: true })).toBeVisible();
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
        await expect(row).toContainText("None linked");
        await row.getByRole("button", { name: "Link" }).click();
        await row.getByRole("combobox", { name: "Link boards" }).selectOption("ops-desk");
        await row.getByRole("button", { name: "Link", exact: true }).click();
        await expect(row.getByRole("link", { name: "ops-desk" })).toBeVisible();
      }
      expect(boardMd()).toMatch(new RegExp(`^projects:\\n  - ${project}\\n  - second-site$`, "m"));
      // Both projects list it with their own boards.
      for (const p of [project, "second-site"]) {
        expect(((await (await request.get(`/api/boards?project=${p}`)).json()) as { boards: { board: string }[] }).boards.map((b) => b.board)).toContain("ops-desk");
      }

      // Unlinked from one project, it stays linked to the other.
      const row = page.locator('[data-link-kind="boards"]');
      await row.getByRole("button", { name: "Unlink ops-desk" }).click();
      await expect(row).toContainText("None linked");
      expect(boardMd()).toMatch(new RegExp(`^projects:\\n  - ${project}$`, "m"));
      expect(boardMd()).not.toContain("second-site");
    } finally {
      await request.delete("/api/projects/second-site");
      await request.delete("/api/boards/ops-desk");
    }
  });

  test("a session working on a task has the task as a tab beside its own; one without a task opens alone", async ({ page, request }) => {
    const ref = `${project}/tasks/1-write-a-press-release`;
    const made = (await (await request.post("/api/chats", { data: { scope: { kind: "project", slug: project }, task: ref } })).json()) as { id: string };
    const plain = (await (await request.post("/api/chats", { data: { scope: { kind: "project", slug: project } } })).json()) as { id: string };
    try {
      // A link that names only the chat: the chat, and what it is about is behind the button in the title row — it opens beside the chat.
      await page.goto(`/#/projects/${project}/chat/${made.id}`);
      await expect(page.locator("main.shell")).toHaveAttribute("data-pane", "chat");
      await (await inContext(page)).locator(`[data-thing='tasks:${project}:tasks:1-write-a-press-release']`).getByRole("menuitem").click();
      await expect(page.locator("main.shell")).toHaveAttribute("data-pane", "both");
      await expect(page).toHaveURL(new RegExp(`#/projects/${project}/chat/${made.id}\\?open=tasks%3A${project}%3Atasks%3A1-write-a-press-release$`));
      const preview = page.getByRole("complementary", { name: "Preview" });
      await expect(preview.getByRole("textbox", { name: "Task title" })).toHaveValue("Write a press release");
      // With its chat the task has no "work on this" window: the chat is that.
      await expect(preview.getByRole("textbox", { name: "What to do on the task" })).toHaveCount(0);
      await expect(preview.getByRole("link", { name: "Board", exact: true })).toHaveAttribute("href", `#/projects/${project}/boards/tasks/1-write-a-press-release`);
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

  test("the project's home shows its boards to act on: a step on, a new task, the chat that works on one, approve; a linked workspace board too", async ({ page, request }) => {
    const md = (task: string) => readFileSync(path.join(boardDir(), "tasks", task, "task.md"), "utf8");
    const ref = `${project}/tasks/2-book-the-venue`;
    expect((await request.post("/api/boards", { data: { title: "Ops desk", slug: "ops-desk" } })).status()).toBe(201);
    expect((await request.put("/api/boards/ops-desk", { data: { projects: [project] } })).ok()).toBe(true);
    let chat: { id: string } | undefined;
    try {
      await page.goto(`/#/projects/${project}`);
      // Under the composer: the project's own board, and the workspace board linked to it.
      const board = page.locator(".project-board[data-board='tasks']");
      await expect(board).toBeVisible();
      await expect(page.locator(".project-board[data-board='ops-desk']")).toContainText("Ops desk");
      await expect(board.getByRole("link", { name: "Open board" })).toHaveAttribute("href", `#/projects/${project}/boards/tasks`);
      await expect(page.getByRole("textbox", { name: "New session" })).toBeVisible();

      // What waits for review says so and is approved here; what nobody works on can be started or stepped on.
      const review = board.locator("[data-column='review']");
      const press = review.locator("[data-task='1-write-a-press-release']");
      await expect(press.getByRole("button", { name: "Approve" })).toBeVisible();
      await expect(press.getByRole("button", { name: "Start" })).toHaveCount(0);
      const venue = board.locator("[data-task='2-book-the-venue']");
      await expect(board.locator("[data-column='todo'] [data-task='2-book-the-venue']")).toBeVisible();
      await expect(venue.getByRole("button", { name: "Start" })).toBeVisible();
      // The card's title opens the task on its board.
      await expect(venue.getByRole("link", { name: "Book the venue" })).toHaveAttribute("href", `#/projects/${project}/boards/tasks/2-book-the-venue`);

      // One step on, without leaving the home.
      await venue.getByRole("button", { name: /^Move to / }).click();
      await expect(board.locator("[data-column='todo'] [data-task='2-book-the-venue']")).toHaveCount(0);
      await expect.poll(() => md("2-book-the-venue")).not.toMatch(/^status: todo$/m);
      await expect(page).toHaveURL(new RegExp(`#/projects/${project}$`));

      // A task is added in the first column: a title and Enter.
      const first = board.locator("[data-column]").first();
      await first.getByRole("button", { name: "Task" }).click();
      await first.getByRole("textbox", { name: /New task in/ }).fill("Call the printer");
      await page.keyboard.press("Enter");
      await expect(first.locator("[data-task='3-call-the-printer']")).toBeVisible();
      await expect.poll(() => existsSync(path.join(boardDir(), "tasks", "3-call-the-printer", "task.md"))).toBe(true);

      // A task a chat works on leads to that chat instead of starting another.
      chat = (await (await request.post("/api/chats", { data: { scope: { kind: "project", slug: project }, task: ref } })).json()) as { id: string };
      await page.reload();
      await expect(venue.getByRole("button", { name: "Open chat" })).toBeVisible();
      await expect(venue.getByRole("button", { name: "Start" })).toHaveCount(0);
      await venue.getByRole("button", { name: "Open chat" }).click();
      await expect(page).toHaveURL(new RegExp(`#/projects/${project}/chat/${chat.id}`));

      // Approved, it is finished: a line in the last column, nothing left to do on it.
      await page.goto(`/#/projects/${project}`);
      await press.getByRole("button", { name: "Approve" }).click();
      await expect(board.locator("[data-column='done'] [data-task='1-write-a-press-release']")).toBeVisible();
      await expect(board.locator("[data-column='done']").getByRole("button")).toHaveCount(0);
      await expect.poll(() => md("1-write-a-press-release")).toMatch(/^status: done$/m);
      await expect(board.locator("header")).not.toContainText("waiting");
    } finally {
      if (chat) await request.delete(`/api/chats/${chat.id}`);
      await request.delete(`/api/boards/tasks/tasks/3?project=${project}`);
      await request.delete("/api/boards/ops-desk");
    }
    // Unlinked (the board is gone), only the project's own is left on its home.
    await page.goto(`/#/projects/${project}`);
    await expect(page.locator(".project-board")).toHaveCount(1);
  });

  test("remove moves the task folder to the trash", async ({ page }) => {
    await page.goto(`/#/projects/${project}/boards/tasks/1-write-a-press-release`);
    await page.getByRole("button", { name: "Remove" }).click();
    await page.getByRole("button", { name: "Move to trash" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${project}/boards/tasks$`));
    await expect.poll(() => existsSync(path.join(boardDir(), "tasks", "1-write-a-press-release"))).toBe(false);
    expect(existsSync(path.join(fixture(), "kraftwerk-data", "trash", "tasks", project, "tasks", "1-write-a-press-release", "log.md"))).toBe(true);
  });
});
