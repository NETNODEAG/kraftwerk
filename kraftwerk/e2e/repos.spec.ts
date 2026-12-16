import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (): string => (JSON.parse(readFileSync(path.join(here, ".fixture.json"), "utf8")) as { root: string }).root;
const yml = (): string => readFileSync(path.join(fixture(), "kraftwerk.yml"), "utf8");

/** A local upstream next to the fixture, so the clone never touches the network. */
function makeUpstream(): string {
  const dir = path.join(fixture(), "..", "upstream-widgets");
  mkdirSync(dir, { recursive: true });
  const g = (...args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  g("init", "-q", "-b", "main");
  g("config", "user.email", "up@example.com");
  g("config", "user.name", "up");
  g("config", "commit.gpgsign", "false");
  writeFileSync(path.join(dir, "README.md"), "# widgets\n");
  g("add", ".");
  g("commit", "-qm", "first");
  return dir;
}

test.describe("repositories", () => {
  // The fixture is shared by every spec and by a CI retry: start from and
  // return to "off", whatever an earlier attempt left behind.
  test.beforeAll(async ({ request }) => {
    await request.put("/api/settings", { data: { repos: { enabled: false } } });
  });
  test.afterAll(async ({ request }) => {
    await request.put("/api/settings", { data: { repos: { enabled: false } } });
  });

  test("is hidden until settings turn it on", async ({ page }) => {
    await page.goto("/#/settings");
    const nav = page.locator("nav a[href='#/repos']");
    await expect(nav).toHaveCount(0);
    await page.getByRole("checkbox", { name: /keep git repositories/ }).check();
    await page.getByRole("textbox", { name: "repos root" }).fill("kraftwerk-data/repos");
    await page.getByRole("button", { name: "save changes" }).click();
    await expect(page.getByText("saved")).toBeVisible();
    expect(yml()).toMatch(/^repos:\n  root: kraftwerk-data\/repos$/m);
    await expect(nav).toBeVisible();
  });

  test("clones by url, lists the clone, removes it", async ({ page }) => {
    const upstream = makeUpstream();
    await page.goto("/#/repos");
    await expect(page.getByRole("heading", { name: "Repositories" })).toBeVisible();
    await expect(page.getByText("Nothing cloned yet.")).toBeVisible();

    await page.getByRole("textbox", { name: "url" }).fill(upstream);
    await page.getByRole("textbox", { name: "name" }).fill("widgets");
    await page.getByRole("button", { name: "clone" }).click();

    const row = page.locator(".repo-row[data-repo=widgets]");
    await expect(row).toBeVisible();
    await expect(row).toContainText("main");
    await expect(row).toContainText("first");
    await expect(row).toContainText("clean");

    await row.getByRole("button", { name: "update" }).click();
    await expect(row.getByRole("button", { name: "update" })).toBeEnabled();

    // The clone's page: the change in the working tree against the last commit, and the commits.
    writeFileSync(path.join(fixture(), "kraftwerk-data/repos/widgets/README.md"), "# widgets\nnow with gears\n");
    await row.getByRole("link", { name: "changes" }).click();
    await expect(page).toHaveURL(/#\/repos\/widgets$/);
    await expect(page.getByRole("heading", { name: "widgets" })).toBeVisible();
    const lists = page.getByRole("tablist", { name: "what the repository holds" });
    const file = page.locator(".repo-file[data-file='README.md']");
    await expect(file).toBeVisible();
    await expect(page.locator(".repo-code[data-mode=diff]")).toContainText("now with gears");
    await lists.getByRole("tab", { name: "commits" }).click();
    const commit = page.locator(".repo-commit").first();
    await expect(commit).toContainText("first");
    await commit.click();
    await expect(page.locator(".repo-page .git-diff")).toContainText("# widgets");
    writeFileSync(path.join(fixture(), "kraftwerk-data/repos/widgets/README.md"), "# widgets\n");
    // The clone's page is it at full width: the bar above is the way back, the page has no "repositories" arrow of its own.
    await expect(page.getByRole("navigation", { name: "Full width" })).toContainText("Repository");
    await expect(page.locator(".repo-page a[href='#/repos']")).toHaveCount(0);
    await page.goto("/#/repos");
    await expect(page).toHaveURL(/#\/repos$/);

    await row.getByRole("button", { name: "remove" }).click();
    await row.getByRole("button", { name: "confirm remove" }).click();
    await expect(row).toHaveCount(0);
    await expect(page.getByText("Nothing cloned yet.")).toBeVisible();
  });

  test("a clone is an editor: the tree, a file edited and saved, its diff, a change on disk meanwhile, a commit, a new file discarded, a chat", async ({ page, request }) => {
    const dir = path.join(fixture(), "kraftwerk-data/repos/editor-probe");
    mkdirSync(path.join(dir, "src"), { recursive: true });
    const g = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
    g("init", "-q", "-b", "main");
    g("config", "user.email", "probe@example.com");
    g("config", "user.name", "probe");
    g("config", "commit.gpgsign", "false");
    writeFileSync(path.join(dir, "README.md"), "# editor probe\n");
    writeFileSync(path.join(dir, "src/app.ts"), "export const answer = 41;\n");
    g("add", ".");
    g("commit", "-qm", "first");
    const onDisk = (rel: string): string => readFileSync(path.join(dir, rel), "utf8");
    let chat: string | null = null;
    try {
      await page.goto("/#/repos/editor-probe");
      const repo = page.locator(".repo-page");
      const code = repo.locator(".repo-code");
      const lists = repo.getByRole("tablist", { name: "what the repository holds" });
      const tab = (p: string) => repo.locator(`.repo-tab[data-path='${p}']`);
      const save = repo.getByRole("button", { name: "save", exact: true });
      const type = async (text: string) => {
        await code.locator(".view-lines").first().click();
        await page.keyboard.press("ControlOrMeta+a");
        await page.keyboard.type(text);
      };

      // Nothing changed: the readme is up, alone.
      await expect(code).toHaveAttribute("data-mode", "edit");
      await expect(code).toContainText("# editor probe");

      // The tree: a folder opens, a file opens as a tab.
      await repo.locator(".repo-tree-dir[data-path='src']").click();
      await repo.locator(".repo-tree-file[data-path='src/app.ts']").click();
      await expect(tab("src/app.ts").getByRole("tab")).toHaveAttribute("aria-selected", "true");
      await expect(code).toContainText("export const answer = 41;");
      await expect(save).toBeDisabled();

      // Edited: the tab says so; saved (⌘S works too): the file is on disk.
      await type("export const answer = 42;");
      await expect(tab("src/app.ts")).toHaveAttribute("data-dirty", "true");
      await save.click();
      await expect(tab("src/app.ts")).not.toHaveAttribute("data-dirty", "true");
      expect(onDisk("src/app.ts").trim()).toBe("export const answer = 42;");
      await expect(lists.getByRole("tab", { name: "changes" })).toContainText("1");

      // Against the last commit: both sides.
      await repo.locator(".repo-mode").getByRole("button", { name: "diff" }).click();
      await expect(code).toHaveAttribute("data-mode", "diff");
      await expect(code).toContainText("export const answer = 41;");
      await expect(code).toContainText("export const answer = 42;");
      await repo.locator(".repo-mode").getByRole("button", { name: "edit" }).click();

      // Somebody else (an agent) writes the file while it is being edited here: the save is not let through silently.
      await type("export const answer = 0;");
      await page.keyboard.press("ControlOrMeta+s");
      await expect(tab("src/app.ts")).not.toHaveAttribute("data-dirty", "true");
      await type("export const answer = -1;");
      writeFileSync(path.join(dir, "src/app.ts"), "export const answer = 44; // by the agent\n");
      await save.click();
      const alert = repo.getByRole("alert");
      await expect(alert).toContainText("changed on disk");
      expect(onDisk("src/app.ts")).toContain("by the agent");
      await alert.getByRole("button", { name: "take the disk's" }).click();
      await expect(code).toContainText("by the agent");
      await expect(alert).toHaveCount(0);
      await expect(tab("src/app.ts")).not.toHaveAttribute("data-dirty", "true");

      // The change is committed from the list of changes.
      await lists.getByRole("tab", { name: "changes" }).click();
      await expect(repo.locator(".repo-file[data-file='src/app.ts']")).toBeVisible();
      const commitButton = repo.getByRole("button", { name: /^commit 1 file$/ });
      await expect(commitButton).toBeDisabled();
      await repo.getByRole("textbox", { name: "Commit message" }).fill("the agent's answer");
      await commitButton.click();
      await expect(repo.getByText("Clean — nothing changed")).toBeVisible();
      expect(g("log", "-1", "--format=%s")).toBe("the agent's answer");
      await lists.getByRole("tab", { name: "commits" }).click();
      await expect(repo.locator(".repo-commit").first()).toContainText("the agent's answer");

      // A new file, by its path; taking it back moves it to the trash and closes its tab.
      await lists.getByRole("tab", { name: "files" }).click();
      await repo.getByRole("button", { name: "new file" }).click();
      await repo.getByRole("textbox", { name: "Path of the new file" }).fill("docs/notes.md");
      await page.keyboard.press("Enter");
      await expect(tab("docs/notes.md")).toBeVisible();
      expect(onDisk("docs/notes.md")).toBe("");
      await lists.getByRole("tab", { name: "changes" }).click();
      const fresh = repo.locator(".repo-file[data-file='docs/notes.md']");
      await expect(fresh).toBeVisible();
      await fresh.getByRole("button", { name: "discard the change of docs/notes.md" }).click();
      await page.getByRole("dialog", { name: "Discard the change" }).getByRole("button", { name: "discard the change" }).click();
      await expect(fresh).toHaveCount(0);
      await expect(tab("docs/notes.md")).toHaveCount(0);
      expect(existsSync(path.join(dir, "docs/notes.md"))).toBe(false);

      // The clone's own chat window is the panel's composer: the chat is told which repository it is about.
      const panel = page.getByRole("region", { name: "agent chat" });
      const ask = panel.getByRole("region", { name: "work in this repository" });
      await ask.getByLabel("what to do in the repository").fill("what is in here?");
      await ask.getByRole("button", { name: "send to a new chat" }).click();
      await expect(panel.locator(".chat-thread")).toContainText('This chat is about the repository "editor-probe"');
      await expect(panel.locator(".chat-thread")).toContainText("what is in here?");
      await expect(page).toHaveURL(/#\/repos\/editor-probe$/);
      chat = await panel.getAttribute("data-chat");
    } finally {
      if (chat) await request.delete(`/api/chats/${chat}`);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("removes a clone git cannot read: the confirm button forces it", async ({ page }) => {
    // A .git file pointing nowhere: listed as unreadable, refused without force.
    mkdirSync(path.join(fixture(), "kraftwerk-data/repos/broken"), { recursive: true });
    writeFileSync(path.join(fixture(), "kraftwerk-data/repos/broken/.git"), "gitdir: /nonexistent-gitdir\n");
    await page.goto("/#/repos");
    const row = page.locator(".repo-row[data-repo=broken]");
    await expect(row).toBeVisible();
    await expect(row).toContainText("unreadable");
    await row.getByRole("button", { name: "remove" }).click();
    await row.getByRole("button", { name: "delete anyway" }).click();
    await expect(row).toHaveCount(0);
  });
});
