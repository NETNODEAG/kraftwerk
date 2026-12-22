import { expect, type Locator, type Page } from "@playwright/test";

/**
 * The ways around are the buttons at the top of the sidebar — Home, Projects, Agents, Workflows, Routines, Skills, Artifacts,
 * the files of the place you are in, and the contacts, places and events while they are on (`SideNav` in web/src/rail.tsx). Home is the workspace itself; Projects, Agents, Workflows and Routines open in the
 * main content, a row per project, agent, workflow or routine, and a click on one enters it; Artifacts lists what was made, one list with the kinds as filters.
 */
export const navButton = (page: Page, which: "home" | "projects" | "agents" | "workflows" | "routines" | "skills" | "artifacts" | "files" | "contacts" | "places" | "events"): Locator => page.locator(`.side-nav [data-nav='${which}']`);

/** Home, by its button in the sidebar. */
export async function goHome(page: Page): Promise<void> {
  await navButton(page, "home").click();
}

/** Every project, in the main content: opens the view by the sidebar's button if it is not up, and answers it. */
export async function projects(page: Page): Promise<Locator> {
  const view = page.locator(".places-view[data-view='projects']");
  if (!(await view.isVisible())) await navButton(page, "projects").click();
  await expect(view).toBeVisible();
  return view;
}

/** Every agent, in the main content: opens the view by the sidebar's button if it is not up, and answers it. */
export async function agents(page: Page): Promise<Locator> {
  const view = page.locator(".places-view[data-view='agents']");
  if (!(await view.isVisible())) await navButton(page, "agents").click();
  await expect(view).toBeVisible();
  return view;
}

/** Every workflow, in the main content: opens the view by the sidebar's button if it is not up, and answers it. */
export async function workflows(page: Page): Promise<Locator> {
  const view = page.locator(".places-view[data-view='workflows']");
  if (!(await view.isVisible())) await navButton(page, "workflows").click();
  await expect(view).toBeVisible();
  return view;
}

/** Every routine, in the main content: opens the view by the sidebar's button if it is not up, and answers it. */
export async function routines(page: Page): Promise<Locator> {
  const view = page.locator(".places-view[data-view='routines']");
  if (!(await view.isVisible())) await navButton(page, "routines").click();
  await expect(view).toBeVisible();
  return view;
}

/** What was made, in the main content: opens the view by the sidebar's button if it is not up, and answers it. */
export async function artifacts(page: Page): Promise<Locator> {
  const view = page.locator(".places-view[data-view='artifacts']");
  if (!(await view.isVisible())) await navButton(page, "artifacts").click();
  await expect(view).toBeVisible();
  return view;
}

/** Closes the kinds menu if it is open. */
export async function closeMenu(page: Page): Promise<void> {
  if (await page.locator(".kinds-menu").first().isVisible()) await page.keyboard.press("Escape");
  await expect(page.locator(".kinds-menu")).toHaveCount(0);
}

/**
 * The kinds the list can be filtered to are a menu under the list's one filter button (`ArtifactsList` in
 * web/src/artifacts.tsx). Opens it if it is not, and answers the menu: a row per kind ("show only <kinds>").
 */
export async function kinds(page: Page): Promise<Locator> {
  const menu = page.getByRole("region", { name: "Kinds" });
  if (!(await menu.isVisible())) await page.locator(".kind-filter").click();
  await expect(menu).toBeVisible();
  return menu;
}

/** Filters the list to a kind by its label in the menu ("workflow runs"), or back to everything. */
export async function showOnly(page: Page, label: string): Promise<void> {
  const menu = await kinds(page);
  if (label === "everything") await menu.getByRole("button", { name: "Everything", exact: true }).click();
  else await menu.getByRole("button", { name: `Show only ${label}`, exact: true }).click();
  await expect(menu).toBeHidden();
}

/** Back to the start of the place you are in — its overview, nothing open: a project's or an agent's by its name before the open pane's title, the workspace's by its name at the head of the sidebar. */
export async function placeStart(page: Page): Promise<void> {
  const inPlace = /#\/(projects|agents)\/(?!chats\b|new\b)[^/?]+/.test(page.url());
  await page.locator(inPlace ? ".place-crumb" : ".place-name").filter({ visible: true }).first().click();
}

/**
 * What the open chat has in context, under the one button at the end of the chat's head (`InContext` in
 * web/src/in-context.tsx). Opens the list if it is not, and answers it: a row per thing (`[data-thing]`), whose
 * link opens the thing's page with the chat beside it — and puts the list away. `head`: the chat's head it is in —
 * the chat's own, or the panel's beside a thing (`.chat-panel-head`).
 */
export async function inContext(page: Page, head = ".chat-head"): Promise<Locator> {
  const menu = page.locator(head).getByRole("menu").filter({ hasText: "In this chat's context" });
  if (!(await menu.isVisible())) await page.locator(`${head} .in-context`).click();
  await expect(menu).toBeVisible();
  return menu;
}

/** The tools under the top bar's last button (`BarMenu` in web/src/workspace-tabs.tsx): the settings, git, the trash, the expert switch. Opens the menu if it is not. */
export async function barMenu(page: Page): Promise<Locator> {
  const menu = page.locator(".topbar .bar-menu");
  if (!(await menu.isVisible())) await page.locator(".topbar .bar-more").click();
  await expect(menu).toBeVisible();
  return menu;
}

/** Flips expert mode, and puts the menu away. */
export async function flipExpert(page: Page): Promise<void> {
  await (await barMenu(page)).locator(".expert-toggle button").click();
  await page.keyboard.press("Escape");
}
