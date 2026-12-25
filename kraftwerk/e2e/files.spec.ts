import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (): string => (JSON.parse(readFileSync(path.join(here, ".fixture.json"), "utf8")) as { root: string }).root;

/**
 * Files in the browser, as columns like the Finder's: upload into the
 * workspace, select a file and see it, a new folder, a rename, delete to
 * the trash; the keyboard (arrows through the columns, space for Quick
 * Look, letters, return, ⌘⌫); the workspace's "Files" view with every
 * project's files as a folder of its first column, under "Project files";
 * and the same explorer from a project, open at that project's files.
 */
test.describe("files", () => {
  test.beforeAll(async ({ request }) => {
    expect((await request.put("/api/settings", { data: { projects: { enabled: true } } })).ok()).toBeTruthy();
    expect((await request.post("/api/projects", { data: { title: "Files probe", slug: "files-probe" } })).status()).toBe(201);
  });
  test.afterAll(async ({ request }) => {
    await request.delete("/api/projects/files-probe");
    await request.put("/api/settings", { data: { projects: { enabled: false } } });
    rmSync(path.join(fixture(), "kraftwerk-data/files"), { recursive: true, force: true });
    rmSync(path.join(fixture(), "kraftwerk-data/trash"), { recursive: true, force: true });
  });

  test("upload, preview, folder, rename, delete to the trash", async ({ page }) => {
    await page.goto("/#/files");
    const files = page.locator(".files-screen");
    await expect(files.locator("[aria-current=page]")).toContainText("Workspace");
    await expect(files.getByText("Drop files here")).toBeVisible();

    await files.getByLabel("Upload files").setInputFiles({ name: "notes.md", mimeType: "text/markdown", buffer: Buffer.from("# Kickoff\n\n- budget agreed\n") });
    const row = files.getByRole("option", { name: "notes.md" });
    await expect(row).toBeVisible();
    expect(existsSync(path.join(fixture(), "kraftwerk-data/files/notes.md"))).toBe(true);

    // A file picked shows in the last column, with what it is under it.
    await row.click();
    await expect(page).toHaveURL(/#\/files\/workspace\?file=notes\.md$/);
    await expect(row).toHaveAttribute("aria-selected", "true");
    const preview = files.getByRole("region", { name: "Preview of notes.md" });
    await expect(preview.locator(".files-md h1")).toHaveText("Kickoff");
    await expect(preview).toContainText("Markdown document");

    // A new folder is the selection, and a column of its own.
    await files.getByRole("button", { name: "New folder" }).click();
    await files.getByLabel("Folder name").fill("minutes");
    await page.keyboard.press("Enter");
    await expect(files.getByRole("option", { name: "minutes" })).toHaveAttribute("aria-selected", "true");
    await expect(page).toHaveURL(/#\/files\/workspace\/minutes$/);
    await expect(files.getByRole("listbox", { name: "minutes" })).toContainText("Empty folder");

    // The toolbar acts on what is selected.
    await row.click();
    await files.getByRole("button", { name: "Rename notes.md" }).click();
    await files.getByLabel("New name").fill("kickoff.md");
    await page.keyboard.press("Enter");
    const renamed = files.getByRole("option", { name: "kickoff.md" });
    await expect(renamed).toHaveAttribute("aria-selected", "true");
    await expect(page).toHaveURL(/\?file=kickoff\.md$/);

    await files.getByRole("button", { name: "Delete kickoff.md" }).click();
    await files.getByRole("button", { name: "Move to trash" }).click();
    await expect(renamed).toHaveCount(0);
    await page.goto("/#/trash");
    await expect(page.locator(".trash-row", { hasText: "kickoff.md" })).toContainText("kraftwerk-data/files/kickoff.md");
  });

  test("the keyboard walks the columns like the Finder: arrows, space for Quick Look, letters, return, ⌘⌫", async ({ page, request }) => {
    const put = async (dir: string, name: string, text: string) =>
      expect(
        (await request.post(`/api/files/upload?scope=workspace&path=${encodeURIComponent(dir)}`, { headers: { "x-file-name": name, "content-type": name.endsWith(".md") ? "text/markdown" : "text/plain" }, data: Buffer.from(text) })).status(),
      ).toBe(201);
    await put("plans", "alpha.md", "# Alpha plan\n");
    await put("plans", "beta.txt", "Beta notes.");
    await put("plans/deep", "inner.txt", "Deep inside.");
    await put("", "readme.txt", "Read me first.");

    await page.goto("/#/files");
    const files = page.locator(".files-screen");
    const columns = files.getByRole("listbox");
    const option = (name: string) => files.getByRole("option", { name, exact: true });
    await expect(option("plans")).toBeVisible();
    await expect(columns).toHaveCount(1);
    await files.locator(".files-columns").focus();

    // End is the last entry, a file; up from it is the last folder: selected, it opens the next column.
    await page.keyboard.press("End");
    await expect(option("readme.txt")).toHaveAttribute("data-hot", "true");
    await page.keyboard.press("ArrowUp");
    await expect(page).toHaveURL(/#\/files\/workspace\/plans$/);
    await expect(option("plans")).toHaveAttribute("data-hot", "true");
    await expect(columns).toHaveCount(2);
    await expect(option("alpha.md")).toBeVisible();

    // Right: into the folder, on its first entry — a folder again, so a third column.
    await page.keyboard.press("ArrowRight");
    await expect(page).toHaveURL(/#\/files\/workspace\/plans\/deep$/);
    await expect(columns).toHaveCount(3);
    await expect(option("deep")).toHaveAttribute("data-hot", "true");
    // The folder that leads there is marked, not hot.
    await expect(option("plans")).toHaveAttribute("aria-selected", "true");
    await expect(option("plans")).not.toHaveAttribute("data-hot", "true");
    await expect(option("inner.txt")).toBeVisible();

    // Down to a file: the deeper column goes, the file shows.
    await page.keyboard.press("ArrowDown");
    await expect(page).toHaveURL(/#\/files\/workspace\/plans\?file=plans%2Falpha\.md$/);
    await expect(columns).toHaveCount(2);
    await expect(files.getByRole("region", { name: "Preview of alpha.md" }).locator(".files-md h1")).toHaveText("Alpha plan");

    // Space: Quick Look; the arrows keep walking under it; space closes it.
    const look = page.getByRole("dialog", { name: "Quick Look" });
    await page.keyboard.press("Space");
    await expect(look.locator(".files-md h1")).toHaveText("Alpha plan");
    await page.keyboard.press("ArrowDown");
    await expect(look.locator(".files-text")).toHaveText("Beta notes.");
    await expect(option("beta.txt")).toHaveAttribute("data-hot", "true");
    await page.keyboard.press("Space");
    await expect(look).toHaveCount(0);

    // Left: back to the column before, on the folder you were in.
    await page.keyboard.press("ArrowLeft");
    await expect(page).toHaveURL(/#\/files\/workspace\/plans$/);
    await expect(option("plans")).toHaveAttribute("data-hot", "true");
    await expect(files.getByRole("region", { name: /Preview of/ })).toHaveCount(0);

    // Letters jump to a name, and an arrow in between starts a new one: "p", into the folder, "b" is beta — not "pb".
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("p");
    await expect(option("plans")).toHaveAttribute("data-hot", "true");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("b");
    await expect(option("beta.txt")).toHaveAttribute("data-hot", "true");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    await expect(option("plans")).toHaveAttribute("data-hot", "true");

    // A letter jumps to the name; return renames it; ⌘⌫ moves it to the trash.
    await page.keyboard.press("r");
    await expect(option("readme.txt")).toHaveAttribute("data-hot", "true");
    await page.keyboard.press("Enter");
    await expect(files.getByLabel("New name")).toBeFocused();
    await files.getByLabel("New name").fill("intro.txt");
    await page.keyboard.press("Enter");
    await expect(option("intro.txt")).toHaveAttribute("data-hot", "true");
    await expect.poll(() => existsSync(path.join(fixture(), "kraftwerk-data/files/intro.txt"))).toBe(true);
    await page.keyboard.press("Meta+Backspace");
    await expect(option("intro.txt")).toHaveCount(0);
    await expect.poll(() => existsSync(path.join(fixture(), "kraftwerk-data/files/intro.txt"))).toBe(false);
    // The selection moves to the neighbour.
    await expect(option("plans")).toHaveAttribute("data-hot", "true");
  });

  /** The routes and the browser's share and clipboard are stood in for: no test touches the person's own. */
  test("a file is handed on: shared, copied as a file on the Mac itself, as a picture or text elsewhere", async ({ page, request }) => {
    const put = async (name: string, data: Buffer) =>
      expect((await request.post("/api/files/upload?scope=workspace&path=handoff", { headers: { "x-file-name": name, "content-type": "application/octet-stream" }, data })).status()).toBe(201);
    await put("offer.pdf", Buffer.from("%PDF-1.4\n"));
    await put("brief.docx", Buffer.from("PK"));
    await put("minutes.txt", Buffer.from("Budget agreed."));
    await put("dot.gif", Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64"));

    let onMac = true;
    let refuse = false;
    const copied: unknown[] = [];
    await page.route("**/api/files/list?*", async (route) => {
      const r = await route.fetch();
      await route.fulfill({ response: r, json: { ...(await r.json()), clipboard: onMac } });
    });
    await page.route("**/api/files/copy", async (route) => {
      copied.push(route.request().postDataJSON());
      await route.fulfill(refuse ? { status: 400, json: { error: "no clipboard here" } } : { json: { ok: true } });
    });
    await page.addInitScript(() => {
      const w = window as unknown as { shared: string[]; clip: string[] };
      w.shared = [];
      w.clip = [];
      Object.assign(Navigator.prototype, {
        canShare: () => true,
        share: async ({ files }: { files: File[] }) => void w.shared.push(`${files[0].name} ${files[0].type} ${files[0].size}`),
      });
      navigator.clipboard.write = async (items) => {
        for (const type of items[0].types) {
          const b = await items[0].getType(type);
          w.clip.push(type === "text/plain" ? await b.text() : `${type} ${b.size > 0}`);
        }
      };
    });
    const got = (key: "shared" | "clip") => page.evaluate((k) => (window as unknown as Record<string, string[]>)[k], key);

    await page.goto("/#/files/workspace/handoff?file=handoff%2Foffer.pdf");
    const files = page.locator(".files-screen");
    const preview = files.locator(".files-preview");
    const option = (name: string) => files.getByRole("option", { name, exact: true });
    await preview.getByRole("button", { name: "Copy" }).click();
    await expect(preview.getByRole("status")).toHaveText("File copied. Paste it with ⌘V.");
    expect(copied).toEqual([{ scope: "workspace", path: "handoff/offer.pdf" }]);
    await preview.getByRole("button", { name: "Share" }).click();
    await expect.poll(() => got("shared")).toEqual(["offer.pdf application/pdf 9"]);
    await expect(preview.getByRole("link", { name: "Download" })).toBeVisible();

    // ⌘C on the selection, also under Quick Look; a failure is said there.
    refuse = true;
    await files.locator(".files-columns").focus();
    await page.keyboard.press("Space");
    const look = page.locator(".files-look");
    await expect(look.getByRole("button", { name: "Share" })).toBeVisible();
    await page.keyboard.press("ControlOrMeta+c");
    await expect(look.getByRole("status")).toHaveText("Could not copy: no clipboard here");
    expect(copied).toHaveLength(2);
    await page.keyboard.press("Escape");

    // Chrome's share menu refuses a Word file: no button. The Mac's clipboard takes any file.
    await option("brief.docx").click();
    await expect(preview.getByRole("button", { name: "Copy" })).toBeVisible();
    await expect(preview.getByRole("button", { name: "Share" })).toHaveCount(0);

    // Away from the Mac the browser copies: a picture, a text; nothing else.
    onMac = false;
    await page.reload();
    await expect(preview).toContainText("brief.docx");
    await expect(preview.getByRole("link", { name: "Download" })).toBeVisible();
    await expect(preview.getByRole("button", { name: "Copy" })).toHaveCount(0);
    await option("dot.gif").click();
    await preview.getByRole("button", { name: "Copy" }).click();
    await expect(preview.getByRole("status")).toHaveText("Copied as a picture.");
    await option("minutes.txt").click();
    await files.locator(".files-columns").focus();
    await page.keyboard.press("ControlOrMeta+c");
    await expect(preview.getByRole("status")).toHaveText("Text copied.");
    expect(await got("clip")).toEqual(["image/png true", "Budget agreed."]);
    expect(copied).toHaveLength(2);
  });

  test("a project's files from the sidebar's last button, in place of the chat", async ({ page, request }) => {
    const up = await request.post("/api/files/upload?scope=project:files-probe&path=briefing", {
      headers: { "x-file-name": "brief.txt", "content-type": "text/plain" },
      data: Buffer.from("Launch in November."),
    });
    expect(up.status()).toBe(201);
    const chat = (await (await request.post("/api/chats", { data: { agent: "claude", scope: { kind: "project", slug: "files-probe" } } })).json()) as { id: string };
    await page.goto(`/#/projects/files-probe/chat/${chat.id}`);
    await page.locator(".side-nav [data-nav='files']").click();
    await expect(page).toHaveURL(/#\/projects\/files-probe\?view=files$/);
    await expect(page.getByRole("region", { name: "Conversation" })).toHaveCount(0);
    const ctx = page.locator(".ctx .files-browser");
    // The workspace's explorer, open at the project: its row is the selection, its files the next column.
    const project = ctx.locator("[data-root='project:files-probe']");
    await expect(ctx.locator(".files-divider[data-divider=projects]")).toHaveText("Project files");
    await expect(project).toHaveAttribute("data-hot", "true");
    await expect(ctx.getByRole("listbox")).toHaveCount(2);
    await ctx.getByRole("option", { name: "briefing" }).click();
    await expect(ctx.getByRole("listbox")).toHaveCount(3);
    await ctx.getByRole("option", { name: "brief.txt" }).click();
    await expect(ctx.locator(".files-text")).toHaveText("Launch in November.");
    // Double click: Quick Look, over the page.
    await ctx.getByRole("option", { name: "brief.txt" }).dblclick();
    const look = page.getByRole("dialog", { name: "Quick Look" });
    await expect(look.locator(".files-text")).toHaveText("Launch in November.");
    await page.keyboard.press("Escape");
    await expect(look).toHaveCount(0);
    // The path above the columns leads back up.
    const crumbs = ctx.getByRole("navigation", { name: "Folder" });
    await crumbs.getByRole("button", { name: "Files probe" }).click();
    await expect(ctx.getByRole("listbox")).toHaveCount(2);
    // And on to the workspace's own files, still in the project; its row leads back in.
    await crumbs.getByRole("button", { name: "Workspace" }).click();
    await expect(ctx.getByRole("listbox")).toHaveCount(1);
    await expect(page).toHaveURL(/#\/projects\/files-probe\?view=files$/);
    await project.click();
    await expect(ctx.getByRole("option", { name: "briefing" })).toBeVisible();
    await request.delete(`/api/chats/${chat.id}`);
  });

  test("the workspace's files list the projects' files as folders of the first column, under \"Project files\"", async ({ page, request }) => {
    const put = async (scope: string, dir: string, name: string, text: string) =>
      expect((await request.post(`/api/files/upload?scope=${encodeURIComponent(scope)}&path=${encodeURIComponent(dir)}`, { headers: { "x-file-name": name, "content-type": "text/plain" }, data: Buffer.from(text) })).status()).toBe(201);
    await put("workspace", "", "house-rules.txt", "Quiet after ten.");
    await put("project:files-probe", "offers", "offer.txt", "CHF 12'000.");
    const names = async (scope: string, dir = "") =>
      ((await (await request.get(`/api/files/list?scope=${encodeURIComponent(scope)}&path=${encodeURIComponent(dir)}`)).json()) as { entries: { name: string }[] }).entries.map((e) => e.name);

    await page.goto("/#/?view=files");
    const ctx = page.locator(".ctx .files-browser");
    const columns = ctx.getByRole("listbox");
    const option = (name: string) => ctx.getByRole("option", { name, exact: true });
    const crumbs = ctx.getByRole("navigation", { name: "Folder" });
    // One column: the workspace's own files, then the divider, then a folder per project, by the project's name.
    await expect(columns).toHaveCount(1);
    await expect(option("house-rules.txt")).toBeVisible();
    await expect(ctx.locator(".files-divider[data-divider=projects]")).toHaveText("Project files");
    const project = ctx.locator("[data-root='project:files-probe']");
    await expect(project).toHaveAccessibleName("Files probe");
    // The projects come after the workspace's own files.
    expect(await ctx.locator(".files-col").first().locator(".files-row, .files-divider").evaluateAll((els) => {
      const at = (sel: string) => els.findIndex((el) => el.matches(sel));
      return at("[data-path='house-rules.txt']") < at(".files-divider[data-divider=projects]") && at(".files-divider[data-divider=projects]") < at("[data-root='project:files-probe']");
    })).toBe(true);

    // Picked, the project's files are the next column; the path says where that is.
    await project.click();
    await expect(columns).toHaveCount(2);
    await expect(project).toHaveAttribute("data-hot", "true");
    await expect(option("offers")).toBeVisible();
    await expect(crumbs).toContainText("Workspace");
    await expect(crumbs).toContainText("Files probe");

    // The arrows cross from the workspace's column into the project's and back.
    await ctx.locator(".files-columns").focus();
    await page.keyboard.press("ArrowRight");
    await expect(ctx.locator("[data-hot]")).toHaveCount(1);
    await page.keyboard.press("o");
    await expect(option("offers")).toHaveAttribute("data-hot", "true");
    await expect(project).toHaveAttribute("aria-selected", "true");
    await expect(project).not.toHaveAttribute("data-hot", "true");
    // The folder's own column is read first: the arrow has nowhere to go before.
    await expect(option("offer.txt")).toBeVisible();
    await page.keyboard.press("ArrowRight");
    await expect(option("offer.txt")).toHaveAttribute("data-hot", "true");
    await expect(ctx.getByRole("region", { name: "Preview of offer.txt" }).locator(".files-text")).toHaveText("CHF 12'000.");
    await expect(columns).toHaveCount(3);
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    await expect(project).toHaveAttribute("data-hot", "true");
    await expect(columns).toHaveCount(2);

    // What is uploaded while a project is open lands in the project's files, not the workspace's.
    await ctx.getByLabel("Upload files").setInputFiles({ name: "minutes.txt", mimeType: "text/plain", buffer: Buffer.from("Agreed.") });
    await expect(option("minutes.txt")).toBeVisible();
    expect(await names("project:files-probe")).toContain("minutes.txt");
    expect(await names("workspace")).not.toContain("minutes.txt");

    // Up from the first project is the workspace's own last file; the path leads back to the workspace too.
    await project.click();
    await crumbs.getByRole("button", { name: "Workspace" }).click();
    await expect(columns).toHaveCount(1);
    await expect(ctx.locator("[data-hot]")).toHaveCount(0);
    await option("house-rules.txt").click();
    await expect(ctx.getByRole("region", { name: "Preview of house-rules.txt" }).locator(".files-text")).toHaveText("Quiet after ten.");

    // From the project it is the same explorer, open at the project.
    await page.goto("/#/projects/files-probe?view=files");
    await expect(option("offers")).toBeVisible();
    await expect(project).toHaveAttribute("data-hot", "true");
    await expect(option("house-rules.txt")).toBeVisible();
  });

  test("a column's edge changes its width: dragged, fitted to the longest name by a double-click, kept for the browser", async ({ page }) => {
    const LONG = "minutes-of-the-quarterly-steering-committee-meeting-final-v3.md";
    await page.goto("/#/files");
    const files = page.locator(".files-screen");
    await files.getByLabel("Upload files").setInputFiles({ name: LONG, mimeType: "text/markdown", buffer: Buffer.from("# Minutes\n") });
    const col = files.locator(".files-col").first();
    const edge = files.locator(".files-edge").first();
    const name = files.getByRole("option", { name: LONG }).locator(".files-name");
    const width = async (): Promise<number> => Math.round((await col.boundingBox())!.width);
    const cut = (): Promise<boolean> => name.evaluate((el) => el.scrollWidth > el.clientWidth);
    await expect(name).toBeVisible();
    expect(await width()).toBe(240);
    expect(await cut()).toBe(true);

    // Dragged: the column follows the pointer, and stops at its narrowest.
    const at = (await edge.boundingBox())!;
    await page.mouse.move(at.x, at.y + 40);
    await page.mouse.down();
    await page.mouse.move(at.x + 100, at.y + 40, { steps: 4 });
    await page.mouse.up();
    expect(await width()).toBe(340);
    await expect(edge).toHaveAttribute("aria-valuenow", "340");
    const now = (await edge.boundingBox())!;
    await page.mouse.move(now.x, now.y + 40);
    await page.mouse.down();
    await page.mouse.move(now.x - 600, now.y + 40, { steps: 4 });
    await page.mouse.up();
    expect(await width()).toBe(120);

    // A double-click fits the column to its longest name: the whole name reads.
    await edge.dblclick();
    expect(await cut()).toBe(false);
    const fitted = await width();
    expect(fitted).toBeGreaterThan(340);

    // The keyboard moves the edge too, and the arrows do not walk the files meanwhile.
    await edge.focus();
    await page.keyboard.press("ArrowRight");
    expect(await width()).toBe(fitted + 16);
    await expect(files.locator("[data-hot]")).toHaveCount(0);

    // The width belongs to the column's place and is kept for this browser.
    await page.reload();
    await expect(name).toBeVisible();
    expect(await width()).toBe(fitted + 16);
    expect(await cut()).toBe(false);
  });
});
