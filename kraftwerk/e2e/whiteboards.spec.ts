import { existsSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { artifacts } from "./nav.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (): string => (JSON.parse(readFileSync(path.join(here, ".fixture.json"), "utf8")) as { root: string }).root;

interface El {
  id: string;
  type: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  text?: string;
  from?: string | [number, number];
  to?: string | [number, number];
  points?: [number, number][];
}

/**
 * Whiteboards in the browser: settings turn the feature on, a project's
 * board is created and is a folder, what is made on the canvas — a note, a
 * shape, an arrow between them — lands in whiteboard.json, moving, undoing
 * and deleting follow, what an agent writes into the file shows up and is
 * kept beside a change made here, the board is among the artifacts with its
 * picture, and removal moves the folder to the trash.
 */
test.describe("whiteboards", () => {
  const project = "board-room";
  const boardDir = () => path.join(fixture(), "kraftwerk-data", "projects", project, "whiteboards", "launch-plan");
  const file = () => path.join(boardDir(), "whiteboard.json");
  const onDisk = (): El[] => (JSON.parse(readFileSync(file(), "utf8")) as { elements: El[] }).elements;
  const canvas = (page: Page) => page.getByRole("application", { name: "whiteboard canvas" });
  const saved = (page: Page) => expect(page.getByRole("status", { name: "save state" })).toHaveAttribute("data-state", "saved");
  /**
   * The canvas is ready to be pointed at: the board is read and the view shows all of it, and the page has come to
   * rest (it rises into place) — from then on a point of the screen is a point of the board.
   */
  const ready = async (page: Page) => {
    await expect(canvas(page)).toHaveAttribute("data-ready", "true");
    await (await canvas(page).elementHandle())!.waitForElementState("stable");
  };
  const open = async (page: Page) => {
    await page.goto(`/#/projects/${project}/whiteboards/launch-plan`);
    await ready(page);
  };
  /** A point of the canvas, by its distance from the canvas's top left corner. */
  const at = async (page: Page, x: number, y: number): Promise<[number, number]> => {
    const box = (await canvas(page).boundingBox())!;
    return [box.x + x, box.y + y];
  };
  const drag = async (page: Page, from: [number, number], to: [number, number]) => {
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 4 });
    await page.mouse.move(...to, { steps: 4 });
    await page.mouse.up();
  };
  /** The middle of an element on the screen. */
  const middle = async (page: Page, id: string): Promise<[number, number]> => {
    const box = (await page.locator(`[data-hit='${id}']`).boundingBox())!;
    return [box.x + box.width / 2, box.y + box.height / 2];
  };

  test.beforeAll(async ({ request }) => {
    await request.put("/api/settings", { data: { projects: { enabled: true }, whiteboards: { enabled: false } } });
    await request.post("/api/projects", { data: { title: "Board room", slug: project } });
  });
  test.afterAll(async ({ request }) => {
    await request.delete(`/api/projects/${project}`);
    await request.put("/api/settings", { data: { projects: { enabled: false }, whiteboards: { enabled: false } } });
  });
  // The canvas has the page's width here: the chat panel at full width starts hidden, as after "chat" in the bar.
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      if (!localStorage.getItem("kw-focus-chat")) localStorage.setItem("kw-focus-chat", JSON.stringify({ whiteboards: false }));
    });
  });

  test("there are no whiteboards until settings turn the feature on", async ({ page }) => {
    await page.goto("/#/whiteboards");
    await expect(page.getByText("Whiteboards are off.")).toBeVisible();
    await page.goto("/#/settings");
    await expect(page.locator(".settings-nav a", { hasText: "files" })).toBeVisible();
    await expect(page.locator(".settings-nav a[href='#/whiteboards']")).toHaveCount(0);
    await page.getByRole("checkbox", { name: /think on a free canvas/ }).check();
    await page.getByRole("button", { name: "save changes" }).click();
    await expect(page.getByText("saved")).toBeVisible();
    expect(readFileSync(path.join(fixture(), "kraftwerk.yml"), "utf8")).toMatch(/^whiteboards: \{\}$/m);
    await page.goto("/#/settings");
    await page.locator(".settings-nav a[href='#/whiteboards']").click();
    await expect(page).toHaveURL(/#\/whiteboards$/);
    await expect(page.getByText("Workspace whiteboards: canvases that belong to no project.")).toBeVisible();
  });

  test("a board is created in the project and is a folder; a note, a shape and an arrow made on the canvas land in its file", async ({ page }) => {
    await page.goto(`/#/projects/${project}/whiteboards/new`);
    await page.getByRole("textbox", { name: "whiteboard title" }).fill("Launch plan");
    await page.getByRole("button", { name: "create whiteboard" }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${project}/whiteboards/launch-plan$`));
    await ready(page);
    expect(readFileSync(file(), "utf8")).toBe('{\n  "title": "Launch plan",\n  "elements": []\n}\n');
    await expect(page.getByText("An empty board.")).toBeVisible();

    // A double click on the bare canvas is a sticky note, its words typed right away.
    await page.mouse.dblclick(...(await at(page, 300, 220)));
    const field = page.getByRole("textbox", { name: "text of the element" });
    await expect(field).toBeFocused();
    await field.fill("Pricing page");
    await field.press("Escape");
    await expect(canvas(page).locator("[data-type='note']")).toHaveCount(1);
    await expect(canvas(page).locator("[data-type='note'] text")).toHaveText("Pricing page");

    // The rectangle tool: drawn by dragging, named the same way; the tool goes back to select.
    await page.getByRole("button", { name: /^rectangle/ }).click();
    await drag(page, await at(page, 620, 160), await at(page, 800, 250));
    await expect(field).toBeFocused();
    await field.fill("Review");
    await field.press("Escape");
    await expect(page.getByRole("button", { name: /^select and move/ })).toHaveAttribute("aria-pressed", "true");

    // An arrow from the note to the rectangle holds on to both.
    const [note, rect] = await Promise.all([canvas(page).locator("[data-type='note']").getAttribute("data-el"), canvas(page).locator("[data-type='rect']").getAttribute("data-el")]);
    await page.getByRole("button", { name: /^arrow/ }).click();
    await drag(page, await middle(page, note!), await middle(page, rect!));
    await expect(canvas(page).locator("[data-type='arrow']")).toHaveCount(1);
    await saved(page);

    const els = onDisk();
    expect(els.map((e) => [e.type, e.text])).toEqual([["note", "Pricing page"], ["rect", "Review"], ["arrow", undefined]]);
    expect(els[0]).toMatchObject({ id: note, w: 180, h: 120 });
    expect(els[1]).toMatchObject({ id: rect, w: 180, h: 90 });
    expect(els[2]).toMatchObject({ from: note, to: rect });
    // One element a line: a change reads as one line in a diff.
    expect(readFileSync(file(), "utf8").split("\n")).toHaveLength(9);
  });

  test("a note is moved by dragging and the arrow follows; undo takes the move back; deleting the note takes its arrow along", async ({ page }) => {
    await open(page);
    const before = onDisk();
    const note = before[0];
    const arrowLine = canvas(page).locator("[data-type='arrow'] line[x1]").first();
    const x1 = Number(await arrowLine.getAttribute("x1"));
    const from = await middle(page, note.id);
    await drag(page, from, [from[0], from[1] + 150]);
    await saved(page);
    const moved = onDisk()[0];
    expect(moved.x).toBe(note.x);
    expect(moved.y).toBeGreaterThan(note.y! + 100);
    expect(Number(await arrowLine.getAttribute("x1"))).not.toBe(x1);
    // It is selected: the bar over the canvas has its colours.
    await page.getByRole("toolbar", { name: "selection" }).getByRole("button", { name: "color green" }).click();
    await saved(page);
    expect(readFileSync(file(), "utf8")).toMatch(/"text":"Pricing page","color":"green"/);

    await canvas(page).press("ControlOrMeta+z");
    await canvas(page).press("ControlOrMeta+z");
    await saved(page);
    expect(onDisk()).toEqual(before);

    await page.mouse.click(...(await middle(page, note.id)));
    await canvas(page).press("Delete");
    await expect(canvas(page).locator("[data-type='note']")).toHaveCount(0);
    await expect(canvas(page).locator("[data-type='arrow']")).toHaveCount(0);
    await saved(page);
    expect(onDisk().map((e) => e.type)).toEqual(["rect"]);
    await canvas(page).press("ControlOrMeta+z");
    await saved(page);
    expect(onDisk().map((e) => e.type)).toEqual(["note", "rect", "arrow"]);
  });

  test("a note is sized by its corner, a frame takes along what stands in it, and the pen draws a stroke", async ({ page, request }) => {
    const made = await request.post("/api/whiteboards", {
      data: {
        title: "Sandbox",
        project,
        source: JSON.stringify({
          elements: [
            { id: "area", type: "frame", x: 0, y: 0, w: 400, h: 300, text: "Area" },
            { id: "in", type: "note", x: 40, y: 60, text: "inside" },
            { id: "out", type: "note", x: 520, y: 60, text: "outside" },
          ],
        }),
      },
    });
    expect(made.status()).toBe(201);
    const sandbox = path.join(fixture(), "kraftwerk-data", "projects", project, "whiteboards", "sandbox", "whiteboard.json");
    const el = (id: string): El => (JSON.parse(readFileSync(sandbox, "utf8")) as { elements: El[] }).elements.find((e) => e.id === id)!;
    await page.goto(`/#/projects/${project}/whiteboards/sandbox`);
    // A small board shows at its own size: a pixel of the screen is a pixel of the board.
    await ready(page);
    await expect(page.getByRole("button", { name: "zoom: show the whole board" })).toHaveText("100%");

    // Selected, a note has a handle at each corner: the one bottom right makes it wider and taller.
    await page.mouse.click(...(await middle(page, "out")));
    const handle = (await canvas(page).locator("[data-handle='se']").boundingBox())!;
    const corner: [number, number] = [handle.x + handle.width / 2, handle.y + handle.height / 2];
    await drag(page, corner, [corner[0] + 60, corner[1] + 40]);
    await saved(page);
    expect(el("out")).toMatchObject({ x: 520, y: 60, w: 240, h: 160 });

    // A frame is taken by its name (or its edge), and what stands in it comes along; what stands beside it stays.
    const name = (await canvas(page).locator("[data-hit='area'] rect").nth(1).boundingBox())!;
    const grip: [number, number] = [name.x + 20, name.y + name.height / 2];
    await drag(page, grip, [grip[0], grip[1] + 100]);
    await saved(page);
    expect(el("area")).toMatchObject({ x: 0, y: 100 });
    expect(el("in")).toMatchObject({ x: 40, y: 160 });
    expect(el("out")).toMatchObject({ x: 520, y: 60 });

    // The pen, by its key: a stroke through the points the pointer passed.
    await canvas(page).press("p");
    await expect(canvas(page)).toHaveAttribute("data-tool", "pen");
    await drag(page, await at(page, 60, 60), await at(page, 180, 120));
    await expect(canvas(page).locator("[data-type='pen']")).toHaveCount(1);
    await saved(page);
    const stroke = (JSON.parse(readFileSync(sandbox, "utf8")) as { elements: El[] }).elements.find((e) => e.type === "pen")!;
    expect(stroke.points!.length).toBeGreaterThan(2);
    expect((await request.delete(`/api/whiteboards/sandbox?project=${project}`)).ok()).toBe(true);
  });

  test("what an agent writes into the file shows on the canvas, and stays beside a change made here meanwhile", async ({ page }) => {
    await open(page);
    await expect(canvas(page).locator("[data-el]")).toHaveCount(3);
    const write = (els: El[]) => {
      writeFileSync(file(), JSON.stringify({ title: "Launch plan", elements: els }));
      // A file's time is all the editor has to tell a change by: a second later, whatever the clock's grain.
      const later = new Date(Date.now() + 2000);
      utimesSync(file(), later, later);
    };
    write([...onDisk(), { id: "agent", type: "note", x: 0, y: 600, w: 180, h: 120, text: "From the agent" }]);
    await expect(canvas(page).locator("[data-el='agent'] text")).toHaveText("From the agent");

    // The agent writes again, and before the canvas has seen it, a text is made here: the save puts both on the board.
    write([...onDisk(), { id: "agent-2", type: "ellipse", x: 240, y: 600, w: 180, h: 100, text: "Second thought" }]);
    await page.getByRole("button", { name: /^text/ }).click();
    await page.mouse.click(...(await at(page, 60, 40)));
    const field = page.getByRole("textbox", { name: "text of the element" });
    await field.fill("Q1");
    await field.press("Escape");
    await expect(canvas(page).locator("[data-el='agent-2']")).toHaveCount(1);
    await saved(page);
    expect(onDisk().map((e) => e.text ?? e.type).sort()).toEqual(["From the agent", "Pricing page", "Q1", "Review", "Second thought", "arrow"]);
  });

  test("the board is among the artifacts with its picture; its page downloads it as SVG", async ({ page }) => {
    await page.goto("/#/");
    const made = await artifacts(page);
    const row = made.locator(`[data-artifact='whiteboards:${project}:launch-plan']`);
    await expect(row).toContainText("Launch plan");
    await expect(row).toContainText("Whiteboard · 📁 Board room · 2 notes, 2 shapes, 1 text, 1 connector");
    await row.click();
    const preview = page.getByRole("complementary", { name: "Preview" });
    await expect(preview.locator(".wb-glance svg")).toBeVisible();
    await expect(preview.locator(".wb-glance svg text")).toHaveCount(5);
    await preview.getByRole("link", { name: "full width", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${project}/whiteboards/launch-plan$`));
    await ready(page);
    await expect(canvas(page).locator("[data-el]")).toHaveCount(6);

    await page.getByRole("button", { name: "share" }).click();
    const download = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: /download as SVG/ }).click();
    const got = await download;
    expect(got.suggestedFilename()).toBe("launch-plan.svg");
    const svg = readFileSync(await got.path(), "utf8");
    expect(svg).toMatch(/^<svg xmlns=/);
    expect(svg).toContain(">From the agent</tspan>");
  });

  test("removal asks once and moves the folder to the trash", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: "move the whiteboard to the trash" }).click();
    await page.getByRole("button", { name: "move to trash", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`#/projects/${project}/whiteboards$`));
    await expect(page.getByText("no whiteboards yet")).toBeVisible();
    expect(existsSync(boardDir())).toBe(false);
    expect(existsSync(path.join(fixture(), "kraftwerk-data", "trash", "whiteboards", project, "launch-plan", "whiteboard.json"))).toBe(true);
  });
});
