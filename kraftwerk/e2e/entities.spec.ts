import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { goHome, navButton } from "./nav.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (): string => (JSON.parse(readFileSync(path.join(here, ".fixture.json"), "utf8")) as { root: string }).root;

/**
 * Contacts, places and events in the browser: the flags hide the nav
 * entries, settings turn them on, a place and a contact are created from
 * the forms and land on their pages, a reference to the place resolves
 * (and a reference in the notes becomes a link), the ⌘K palette finds the
 * contact, and removal moves the file to the trash.
 */
test.describe("contacts, places and events", () => {
  const off = { contacts: { enabled: false }, places: { enabled: false }, events: { enabled: false } };
  test.beforeAll(async ({ request }) => {
    await request.put("/api/settings", { data: off });
  });
  test.afterAll(async ({ request }) => {
    await request.delete("/api/contacts/anna-meier");
    await request.delete("/api/places/netnode-office");
    await request.put("/api/settings", { data: off });
  });

  test("the nav has no entries until settings turn the features on", async ({ page }) => {
    await page.goto("/#/settings");
    for (const kind of ["Contacts", "Places", "Events"]) await expect(page.locator(`nav a[href='#/${kind}']`)).toHaveCount(0);
    await page.getByRole("checkbox", { name: /Keep people and organisations as contacts/ }).check();
    await page.getByRole("checkbox", { name: /Keep addresses and points of interest as places/ }).check();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Saved")).toBeVisible();
    const yml = readFileSync(path.join(fixture(), "kraftwerk.yml"), "utf8");
    expect(yml).toMatch(/^contacts: \{\}$/m);
    expect(yml).toMatch(/^places: \{\}$/m);
    expect(yml).not.toMatch(/^events:/m);
    await expect(page.locator("nav a[href='#/contacts']")).toBeVisible();
    await expect(page.locator("nav a[href='#/places']")).toBeVisible();
    await expect(page.locator("nav a[href='#/events']")).toHaveCount(0);
  });

  test("the sidebar has a button for each kind that is on, under the others; it opens all of them and Home leads out again", async ({ page, request }) => {
    await page.goto("/#/");
    await expect(page.locator(".side-nav a")).toHaveText([/Home/, /Agents/, /Workflows/, /Routines/, /Skills/, /Artifacts/, /Files/, /Contacts/, /Places/]);
    expect((await request.put("/api/settings", { data: { events: { enabled: true } } })).ok()).toBeTruthy();
    try {
      await page.reload();
      const views = { contacts: "Contacts", places: "Map of the places", events: "Calendar of the events" } as const;
      for (const kind of ["contacts", "places", "events"] as const) {
        await navButton(page, kind).click();
        await expect(page).toHaveURL(new RegExp(`#/\\?kind=${kind}$`));
        await expect(page.getByRole("complementary", { name: "Preview" }).getByRole("region", { name: views[kind] })).toBeVisible();
        await expect(page.locator(".side-nav a[aria-current='page']")).toHaveAttribute("data-nav", kind);
      }
      // The filter does not stick to the other buttons: Home is Home.
      await goHome(page);
      await expect(page).toHaveURL(/#\/$/);
      await expect(page.getByRole("complementary", { name: "Preview" })).toHaveCount(0);
      // The form for a new one is still in its kind.
      await page.goto("/#/contacts/new");
      await expect(navButton(page, "contacts")).toHaveAttribute("aria-current", "page");
      // On a phone the button leads on to them, not to the list behind it.
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto("/#/");
      await page.locator("nav.places").getByRole("button", { name: "List" }).click();
      await navButton(page, "contacts").click();
      await expect(page.getByRole("complementary", { name: "Preview" }).getByRole("region", { name: "Contacts" })).toBeVisible();
    } finally {
      await request.put("/api/settings", { data: { events: { enabled: false } } });
    }
  });

  test("a place is created from the form and lands on its page with a maps link", async ({ page }) => {
    await page.goto("/#/places");
    await expect(page.getByText("No places yet")).toBeVisible();
    await page.getByRole("link", { name: "New place" }).click();
    await expect(page).toHaveURL(/#\/places\/new$/);
    await page.getByRole("textbox", { name: "Place title" }).fill("NETNODE Office");
    await page.getByRole("textbox", { name: "Address" }).fill("Zentralstrasse 1, 6003 Luzern");
    await page.getByRole("textbox", { name: "Latitude" }).fill("47.05");
    await page.getByRole("textbox", { name: "Longitude" }).fill("8.3");
    await page.getByRole("button", { name: "Create place" }).click();
    await expect(page).toHaveURL(/#\/places\/netnode-office$/);
    await expect(page.getByRole("textbox", { name: "Place title" })).toHaveValue("NETNODE Office");
    await expect(page.getByRole("link", { name: "Open in Google Maps" })).toHaveAttribute("href", "https://www.google.com/maps?q=47.05,8.3");
    const file = path.join(fixture(), "kraftwerk-data", "places", "netnode-office.md");
    expect(readFileSync(file, "utf8")).toMatch(/^address: Zentralstrasse 1, 6003 Luzern$/m);
    expect(readFileSync(file, "utf8")).not.toMatch(/mapsUrl/);
    // The place's page is it with the chat about it; the list of places names it.
    await expect(page.locator(".thing-bar")).toContainText("Place");
    await expect(page.locator(".col-page .runs-side")).toHaveCount(0);
    await page.goto("/#/places");
    await expect(page.locator(".runs-side").getByRole("link", { name: /NETNODE Office/ })).toBeVisible();
  });

  test("a contact references the place; the fields save in place and the notes link references", async ({ page }) => {
    await page.goto("/#/contacts/new");
    await page.getByRole("textbox", { name: "Contact title" }).fill("Anna Meier");
    await page.getByRole("textbox", { name: "Organisation" }).fill("ACME");
    await page.getByRole("textbox", { name: "Place" }).fill("netnode-office");
    await page.getByRole("button", { name: "Create contact" }).click();
    await expect(page).toHaveURL(/#\/contacts\/anna-meier$/);
    // The reference resolved: a tag that links to the place.
    await expect(page.locator(".contact-page").getByRole("link", { name: "netnode-office" })).toHaveAttribute("href", "#/places/netnode-office");

    await page.getByRole("textbox", { name: "Role" }).fill("CTO");
    await page.getByRole("button", { name: "Edit" }).click();
    await page.getByRole("textbox", { name: "Notes" }).fill("Met at place:netnode-office; see https://example.com/contact:fake");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    const file = path.join(fixture(), "kraftwerk-data", "contacts", "anna-meier.md");
    expect(readFileSync(file, "utf8")).toMatch(/^role: CTO$/m);
    expect(readFileSync(file, "utf8")).toMatch(/\n---\n\nMet at place:netnode-office/);
    // Saving shows the notes rendered: the reference is a link, the URL's lookalike is not.
    const notes = page.locator(".md-body");
    await expect(notes.getByRole("link", { name: "place:netnode-office" })).toHaveAttribute("href", "#/places/netnode-office");
    await expect(notes.locator("a.md-ref")).toHaveCount(1);

    // A reference to nothing is marked, not refused.
    await page.getByRole("textbox", { name: "Place" }).fill("nowhere");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    await expect(page.locator(".contact-page").getByText("nowhere · not found")).toBeVisible();
    await page.getByRole("textbox", { name: "Place" }).fill("netnode-office");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  });

  test("the ⌘K palette finds the contact", async ({ page }) => {
    await page.goto("/#/agents/chats");
    await page.getByRole("button", { name: "Search" }).click();
    await page.getByRole("textbox", { name: "Search" }).fill("anna");
    const hit = page.getByRole("option", { name: /Anna Meier/ });
    await expect(hit).toContainText("contact");
    // It opens on its own page, as its row of the list would.
    await hit.click();
    await expect(page).toHaveURL(/#\/contacts\/anna-meier$/);
    await expect(page.locator(".thing-bar")).toContainText("Anna Meier");
  });

  test("remove moves the file to the trash and the list no longer shows it", async ({ page }) => {
    await page.goto("/#/contacts/anna-meier");
    await page.getByRole("button", { name: "Remove" }).click();
    await page.getByRole("button", { name: "Move to trash" }).click();
    await expect(page).toHaveURL(/#\/contacts$/);
    await expect(page.getByText("No contacts yet")).toBeVisible();
    expect(existsSync(path.join(fixture(), "kraftwerk-data", "contacts", "anna-meier.md"))).toBe(false);
    expect(existsSync(path.join(fixture(), "kraftwerk-data", "trash", "contacts", "anna-meier", "anna-meier.md"))).toBe(true);
  });
});
