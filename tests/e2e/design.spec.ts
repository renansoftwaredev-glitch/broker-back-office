import { mkdirSync, readFileSync, statSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { APP_URL } from "./app-url";
import { expectColor } from "./helpers/color";
import { createClientInUi, type Credentials, hydrated, localQuery, loginWithMfa, script, signIn } from "./helpers";
import {
  createClientAsAdmin, createMember, createMemberInEmptyAgency, deleteAgency, deleteClientsNamed, deleteUserByEmail, enrollTotp, seedDesignData,
  seedImportedContact, seedLongContact, signedUp,
} from "./users";

test("login page: Trifecta title and icons, Petrona loaded, theme from the cookie", async ({ page, context, request }) => {
  await page.goto("/login");
  await expect(page).toHaveTitle(/Trifecta/);
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveCount(1);
  // The tab icon is the Trifecta one that src/app/favicon.ico holds: the page links it and the link serves exactly those bytes.
  const icon = page.locator('link[rel="icon"]').first();
  await expect(icon).toHaveCount(1);
  const response = await request.get((await icon.getAttribute("href"))!);
  expect(response.ok()).toBe(true);
  expect(response.headers()["content-type"]).toMatch(/image\//);
  expect((await response.body()).length).toBe(statSync("src/app/favicon.ico").size);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--font-petrona"))).toMatch(/Petrona/);
  // --background of the light theme, then of the dark theme (compared as colours, not as the text the CSS pipeline leaves).
  await expectColor(page.locator("body"), "background-color", "oklch(0.982 0.004 260)");
  await context.addCookies([{ name: "theme", value: "dark", url: APP_URL }]);
  await page.reload();
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await expectColor(page.locator("body"), "background-color", "oklch(0.165 0.026 263)");
});

// Task QF-4 (QA-2 P9): the root layout reads no cookie; a small inline script with the page's nonce sets the dark class in <head>, before
// the body is parsed, so a dark-theme user never sees a light first paint
test("a dark-theme user gets the dark class before the body is drawn, from the nonce'd theme script, not from the server", async ({ page, context, request }) => {
  const served = await request.get("/login", { headers: { cookie: "theme=dark" } });
  const html = await served.text();
  expect(html).not.toMatch(/<html[^>]*class="[^"]*\bdark\b/); // the server sends the same page whatever the cookie
  const nonce = /'nonce-([^']+)'/.exec(served.headers()["content-security-policy"] ?? "")?.[1];
  expect(html).toContain(`<script nonce="${nonce}">`);
  await context.addCookies([{ name: "theme", value: "dark", url: APP_URL }]);
  await page.addInitScript(() => {
    new MutationObserver((_records, observer) => {
      if (!document.body) return;
      (window as unknown as { darkAtBody: boolean }).darkAtBody = document.documentElement.classList.contains("dark");
      observer.disconnect();
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto("/login");
  expect(await page.evaluate(() => (window as unknown as { darkAtBody?: boolean }).darkAtBody)).toBe(true);
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await expectColor(page.locator("body"), "background-color", "oklch(0.165 0.026 263)");
});

test("a tampered theme cookie falls back to light", async ({ page, context }) => {
  await context.addCookies([{ name: "theme", value: '"><script>x</script>', url: APP_URL }]);
  await page.goto("/login");
  await expect(page.locator("html")).not.toHaveClass(/dark|script/);
  expect(await page.content()).not.toContain("<script>x</script>");
});

test("titles are Petrona, buttons and labels are Geist", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("heading", { level: 1 })).toHaveCSS("font-family", /Petrona/);
  await expect(page.getByRole("button", { name: "Sign in" })).not.toHaveCSS("font-family", /Petrona/);
  await expect(page.locator("label", { hasText: "Email" })).not.toHaveCSS("font-family", /Petrona/);
});

test("focus is a full-strength brass outline, on the field edge for inputs", async ({ page }) => {
  await page.goto("/login");
  await hydrated(page);
  const email = page.getByLabel("Email");
  await email.focus();
  await page.keyboard.press("Shift+Tab"); // a key press makes the next focus a keyboard focus (:focus-visible)
  await page.keyboard.press("Tab");
  await expect(email).toBeFocused();
  await expect(email).toHaveCSS("outline-style", "solid");
  await expect(email).toHaveCSS("outline-width", "2px");
  await expect(email).toHaveCSS("outline-offset", "0px");
  await expectColor(email, "outline-color", "oklch(0.53 0.1 72)");
  // No box-shadow ring: the outline is the whole indicator.
  await expect(email).toHaveCSS("box-shadow", "none");

  const signIn = page.getByRole("button", { name: "Sign in" });
  await page.keyboard.press("Tab"); // Email -> Password
  await page.keyboard.press("Tab"); // Password -> Sign in
  await expect(signIn).toBeFocused();
  await expect(signIn).toHaveCSS("outline-style", "solid");
  await expect(signIn).toHaveCSS("outline-width", "2px");
  await expect(signIn).toHaveCSS("outline-offset", "2px");
  await expectColor(signIn, "outline-color", "oklch(0.53 0.1 72)");
});

test("a form error names the problem with an icon", async ({ page }) => {
  await page.goto("/login");
  await hydrated(page);
  // "Sign in" with empty fields never submits (both inputs are required); "Forgot password?" with an empty email answers at once.
  await page.getByRole("button", { name: "Forgot password?" }).click();
  const alert = page.getByRole("alert").first();
  await expect(alert).toContainText("Enter your email address");
  await expect(alert.locator("svg")).toHaveCount(1);
  await expect(alert.locator("svg")).toHaveAttribute("aria-hidden", "true");
  await expect(page.getByLabel("Email")).toHaveAttribute("aria-invalid", "true");
});

// The address of every link on a client page carries ids only: each path segment is a number or one of the app's route words, and each
// query key is one of the app's own. Returns what is wrong with `href`, or null. (A name, an email or a phone number cannot pass.)
const ROUTE_WORDS = new Set(["hq", "clients", "contacts", "pipelines", "workflows", "settings", "tasks", "opportunities", "packs", "import", "sync", "ghl", "fields", "locations", "tags", "agency", "offer", "team", "audit", "state-rules", "incidents", "documents", "invoices", "approvals", "reviews", "connections", "templates", "results", "conversations", "calendar", "win-back"]); // Home links to connections, templates (Task 96) and results (Task 91); the menu to conversations (R4a-1), the calendar (R5a-3) and Win-back (R6a-8)
const QUERY_KEYS = new Set(["view", "search", "segment", "tag", "page", "pipeline", "client", "status", "mine"]);
function hrefProblem(href: string): string | null {
  const [path = "", query, ...more] = href.split("?");
  if (more.length > 0 || !path.startsWith("/")) return "not a path with at most one query";
  for (const segment of path.split("/").slice(1).filter(Boolean)) {
    if (!/^\d+$/.test(segment) && !ROUTE_WORDS.has(segment)) return `segment "${segment}" is neither a number nor a route word`;
  }
  for (const pair of query === undefined ? [] : query.split("&")) {
    const [key = "", value = "", ...rest] = pair.split("=");
    if (rest.length > 0 || !QUERY_KEYS.has(key)) return `query key "${key}" is not allowed`;
    if (!/^[a-z0-9-]*$/.test(value)) return `query value of "${key}" is not an id or a plain word`;
  }
  return null;
}

// A phone number in any shape an address could carry it, raw or URL-encoded (a space may be "+" or %20): 2125550101, 212-555-0101,
// 212.555.0101, (212) 555-0101, 212+555+0101, +1 212 555 0101, %2B12125550101. Ten digits make one; a record id is plain digits too and
// passes 1,000,000 in time (RO11), so a run of seven is not a phone.
const PHONE = /(?:\(|%28)?\d{3}(?:\)|%29)?(?:[ .+-]|%20)?\d{3}(?:[ .+-]|%20)?\d{4}/i;

test("the phone check finds a phone number in any shape and lets record ids through", () => {
  for (const phone of ["/contacts/2125550101", "?search=212-555-0101", "212.555.0101", "(212) 555-0101", "%28212%29%20555-0101", "+1 212 555 0101", "%2B12125550101", "tel:+12125550101", "?search=212+555+0101", "%28212%29+555-0101"])
    expect(phone, phone).toMatch(PHONE);
  for (const id of ["/clients/6117/contacts/1182229", "/clients/12/contacts/345", "/tasks?client=99999999", "/clients/123/pipelines?pipeline=4567"])
    expect(id, id).not.toMatch(PHONE);
});

// An SSN (123-45-6789) or EIN (12-3456789) written with its dashes. Plain nine digits are left to the phone check and the record ids.
const SSN_EIN = /(?<!\d)\d{3}-\d{2}-\d{4}(?!\d)|(?<!\d)\d{2}-\d{7}(?!\d)/;

test("the SSN and EIN check finds dashed numbers and lets record ids through", () => {
  for (const tax of ["?search=123-45-6789", "/x/123-45-6789/y", "?ein=12-3456789", "%3F123-45-6789"]) expect(tax, tax).toMatch(SSN_EIN);
  for (const id of ["/clients/6117/contacts/1182229", "/tasks?client=99999999", "/clients/123-456/contacts/7", "?page=2-3"])
    expect(id, id).not.toMatch(SSN_EIN);
});

test("the link allow-list lets ids and route words through and refuses anything else", () => {
  for (const ok of ["/hq", "/clients", "/clients/12/contacts", "/clients/12/contacts/345", "/clients/12/settings/locations", "/tasks?client=12", "/clients/12/pipelines?view=list", "/clients/12/contacts?search=1&page=2&tag=vip&segment=3&pipeline=4"])
    expect(hrefProblem(ok), ok).toBeNull();
  for (const bad of ["/clients/12/contacts/dana", "/clients/dana-design", "/clients/12/contacts/dana@example.com", "/clients/12/other", "/clients/12/contacts?q=dana", "/clients/12/contacts?tag=Dana%20Design", "/clients/12/contacts?search=dana@x.com", "/tasks?client=12?x=1", "https://example.com/clients", "clients/12"])
    expect(hrefProblem(bad), bad).not.toBeNull();
});

// ---- the design pass on seeded data: one client with a spread of deals, tasks and a consent (see seedDesignData), one empty client

const memberEmail = "e2e-design@example.com"; // this spec's own member, with its own TOTP factor
const stamp = Date.now();
const clientAName = `E2E Design ${stamp} Smith Heating and Air Conditioning of Greater Chicagoland`; // 72+ characters: later tasks check the long name
const clientBName = `E2E Design Empty ${stamp}`;
const elsewhereName = `E2E Design Elsewhere ${stamp}`; // made behind the page's back, see "a client created elsewhere"
const bareName = `E2E Design No Pipelines ${stamp}`; // made without a pack, see "a client without pipelines"
let member: Credentials;
let clientA = 0;
let clientB = 0;
let seeded = { contactId: 0, dealId: 0 };

// The new-client form, filled and sent. Returns the client's id, read from the /clients/<id> address it lands on (its Home, QA-1 G4).
async function createClient(page: Page, name: string) {
  await page.goto("/clients/new");
  await hydrated(page);
  await createClientInUi(page, name, { zone: "America/Chicago" });
  // No reload: the layout's client list was refreshed by the create action, so the shell already names the new client and offers its pages.
  await expect(page.getByRole("button", { name: `Switch client. Current client: ${name}` })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Home", exact: true })).toBeVisible();
  return Number(/\/clients\/(\d+)$/.exec(new URL(page.url()).pathname)![1]);
}

test.describe.serial("design pass", () => {
  test.beforeAll(async () => {
    script("seed-packs"); // the pack picker reads the packs table; seeding is idempotent
    member = await signedUp(memberEmail);
  });
  test.afterAll(async () => {
    await deleteClientsNamed(clientAName);
    await deleteClientsNamed(clientBName);
    await deleteClientsNamed(elsewhereName);
    await deleteClientsNamed(bareName);
    await deleteUserByEmail(memberEmail);
  });
  test.beforeEach(async ({ page }) => {
    await loginWithMfa(page, member);
  });

  test("setup: two clients, one seeded", async ({ page }) => {
    expect(clientAName.length).toBeGreaterThanOrEqual(72);
    clientA = await createClient(page, clientAName);
    clientB = await createClient(page, clientBName);
    expect(clientA).toBeGreaterThan(0);
    expect(clientB).toBeGreaterThan(clientA);
    seeded = await seedDesignData(clientA, memberEmail);
    expect(seeded.contactId).toBeGreaterThan(0);
    expect(seeded.dealId).toBeGreaterThan(0);
    expect(await seedImportedContact(clientA)).toBeGreaterThan(0); // this week, but imported: the dashboard leaves it out of the new leads

    await page.goto(`/clients/${clientA}/contacts`);
    for (const name of ["Dana Design", "Eli Design", "Fay Design", "Gus Design", "Old Design", "Ivy Design"]) {
      await expect(page.getByRole("link", { name })).toBeVisible();
    }
    await page.goto(`/clients/${clientA}/contacts/${seeded.contactId}`);
    await expect(page.getByRole("heading", { name: "Dana Design" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Design open A" })).toBeVisible();
    await page.goto(`/clients/${clientB}/contacts`);
    await expect(page.getByRole("link", { name: "Dana Design" })).toHaveCount(0);
  });

  test("status badges show an icon and a word", async ({ page }) => {
    await page.goto(`/clients/${clientA}/pipelines`);
    const won = page.getByRole("region", { name: "Sold", exact: true }).getByRole("listitem").filter({ hasText: "Design won now" });
    await expect(won).toContainText("Status: Won");
    await expect(won.locator('[data-slot="status-badge"] svg')).toHaveCount(1);
    await expect(won.locator('[data-slot="status-badge"] svg')).toHaveAttribute("aria-hidden", "true");
    await page.goto(`/clients/${clientA}/contacts/${seeded.contactId}`);
    await expect(page.getByRole("list", { name: "Consent in force" }).locator('[data-slot="status-badge"]')).toHaveText("Granted");
    // Task 98-2b: an open deal carries no "Open" badge in the contact's Deals (only won and lost say so)
    await expect(page.getByRole("list", { name: "Deals" }).getByRole("listitem").filter({ hasText: "Design open A" }).locator('[data-slot="status-badge"]')).toHaveCount(0);
    await page.goto("/tasks");
    await expect(page.getByRole("listitem").filter({ hasText: "Design overdue" }).locator('[data-slot="status-badge"]')).toHaveText("Overdue");
    await expect(page.getByRole("listitem").filter({ hasText: "Design tomorrow" }).locator('[data-slot="status-badge"]')).toHaveCount(0);
    await page.goto(`/clients/${clientA}/opportunities/${seeded.dealId}`);
    await expect(page.locator('[data-slot="page-header"] [data-slot="status-badge"]')).toHaveText("Open"); // in the header (Task 98-2c)
  });

  test("badge colours follow the theme", async ({ page, context }) => {
    const colours = {
      light: { won: ["oklch(0.47 0.105 158)", "oklch(0.958 0.03 158)"], lost: ["oklch(0.515 0.175 27)", "oklch(0.962 0.022 27)"], open: ["oklch(0.255 0.045 262)", "oklch(0.955 0.007 260)"] },
      dark: { won: ["oklch(0.78 0.12 158)", "oklch(0.27 0.045 158)"], lost: ["oklch(0.71 0.15 25)", "oklch(0.27 0.05 25)"], open: ["oklch(0.955 0.006 260)", "oklch(0.265 0.032 263)"] },
    } as const;
    for (const theme of ["light", "dark"] as const) {
      await context.addCookies([{ name: "theme", value: theme, url: APP_URL }]);
      await page.goto(`/clients/${clientA}/pipelines?view=list`);
      for (const [status, deal] of [["won", "Design won now"], ["lost", "Design lost"], ["open", "Design open A"]] as const) {
        const badge = page.getByRole("row").filter({ hasText: deal }).locator('[data-slot="status-badge"]');
        await expectColor(badge, "color", colours[theme][status][0]);
        await expectColor(badge, "background-color", colours[theme][status][1]);
      }
    }
  });

  // Task 98-2d: the column headers carry the totals (the summary strip that repeated them is gone)
  test("pipeline board: column totals, counts and qualifiers", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/clients/${clientA}/pipelines`);
    await expect(page.getByRole("navigation", { name: "Jump to stage" })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "New Lead", exact: true })).toContainText("$1,000.00");
    await expect(page.getByRole("region", { name: "Sold", exact: true })).toContainText("$13,000.00");
    await expect(page.getByRole("region", { name: "Sold", exact: true })).toContainText("2 deals");
    await expect(page.getByRole("region", { name: "Sold", exact: true })).toContainText("won value");
    await expect(page.getByRole("region", { name: "New Lead", exact: true })).toContainText("open value");
    await expect(page.getByRole("region", { name: "Lost", exact: true })).toContainText("lost value");
  });

  test("the board's columns stay inside the board", async ({ page }) => {
    for (const width of [1440, 1280, 1024]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/clients/${clientA}/pipelines`);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    }
  });

  test("empty states: icon tile, title and one sentence", async ({ page }) => {
    await page.goto(`/clients/${clientB}/contacts`);
    await expect(page.getByText("No contacts yet", { exact: true })).toBeVisible();
    await expect(page.getByText("Add one or import a CSV file.")).toBeVisible();
    // the title is a paragraph, not a heading, and the icon is decoration
    await expect(page.getByRole("heading", { name: "No contacts yet" })).toHaveCount(0);
    const empty = page.locator('[data-slot="empty-state"]');
    await expect(empty).toHaveCount(1);
    await expect(empty.locator("svg")).toHaveAttribute("aria-hidden", "true");

    await page.goto(`/clients/${clientB}/pipelines?view=list`);
    await expect(page.getByText("No deals in this pipeline yet", { exact: true })).toBeVisible();
    await expect(page.getByText("Add one with New deal.")).toHaveCount(1); // Task 98-2d: New deal is on the page now
    await page.goto(`/clients/${clientB}/pipelines`); // the board with no deals says so too
    await expect(page.getByText("No deals in this pipeline yet", { exact: true })).toBeVisible();
    await expect(page.getByText("Add one with New deal.")).toHaveCount(1);
    await expect(page.getByRole("navigation", { name: "Jump to stage" })).toHaveCount(0);

    await page.goto(`/tasks?client=${clientB}`);
    await expect(page.getByText("No open tasks for this client", { exact: true })).toBeVisible();
    await expect(page.getByText("Tasks assigned to you show here, soonest due first.")).toBeVisible();

    await page.goto(`/clients/${clientA}/contacts?tag=no_such_tag`);
    await expect(page.getByText("No contacts match these filters", { exact: true })).toBeVisible();
    await expect(page.getByText("Change the tag, owner or segment, or clear the filters.")).toBeVisible();
  });

  // Task 98-2b: two columns from 1280 px: the person (Details, Contact rules) on the left, the work (Activity, Tasks, Deals) on the right
  test("contact detail at 1440 shows two columns", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/clients/${clientA}/contacts/${seeded.contactId}`);
    await expect(page.getByRole("region", { name: "Details", exact: true })).toBeVisible(); // the page streams in after its loading state
    const [about, timeline, deals] = await Promise.all(
      ["Details", "Activity", "Deals"].map((name) => page.getByRole("region", { name, exact: true }).boundingBox()),
    );
    expect(about!.x).toBeLessThan(timeline!.x);
    expect(Math.round(deals!.x)).toBe(Math.round(timeline!.x));
    expect(Math.round(about!.width)).toBe(352);
    expect(Math.round((await page.getByRole("region", { name: "Contact rules", exact: true }).boundingBox())!.x)).toBe(Math.round(about!.x));
    // nothing scrolls sideways inside a card
    for (const name of ["Consent in force", "Deals"]) {
      expect(await page.getByRole("list", { name }).evaluate((list) => list.scrollWidth <= list.clientWidth)).toBe(true);
    }
    // below 1280 px the columns stack in the same order (the person, then the work)
    await page.setViewportSize({ width: 1200, height: 900 });
    const [one, two, three] = await Promise.all(
      ["Contact rules", "Activity", "Tasks"].map((name) => page.getByRole("region", { name, exact: true }).boundingBox()),
    );
    expect(one!.y).toBeLessThan(two!.y);
    expect(two!.y).toBeLessThan(three!.y);
    expect(Math.round(one!.x)).toBe(Math.round(three!.x));
  });

  test("tables: 40 px header, 52 px rows", async ({ page }) => {
    await page.goto("/clients");
    await expect(page.locator("table.data-table thead th").first()).toBeVisible(); // the list streams in after its loading state
    expect(Math.round((await page.locator("table.data-table thead th").first().boundingBox())!.height)).toBe(40);
    // the empty client's row, whose name is short (a row with a long name can wrap to more lines)
    const row = page.locator("table.data-table tbody tr").filter({ hasText: "E2E Design Empty" }).first();
    expect(Math.round((await row.boundingBox())!.height)).toBe(52);
  });

  test("Settings' own menu marks the current page with a fill and weight", async ({ page }) => {
    await page.goto(`/clients/${clientA}/settings/locations`);
    const menu = page.getByRole("navigation", { name: "Settings pages" });
    const current = menu.getByRole("link", { name: "Locations", exact: true });
    await expect(current).toHaveAttribute("aria-current", "page");
    await expect(current).toHaveCSS("font-weight", "500");
    // the other items have no fill: it marks the current page only (words, not colour alone, say which: aria-current)
    await expectColor(menu.getByRole("link", { name: "Fields", exact: true }), "background-color", "rgba(0, 0, 0, 0)");
  });

  test("a settings page at 375 px: no sideways scroll, and a link back to the grouped Settings home", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`/clients/${clientA}/settings/locations`);
    await expect(page.getByRole("navigation", { name: "Settings pages" })).toBeHidden(); // the left menu is for 1024 px and up
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "the page does not scroll sideways").toBe(true);
    await page.getByRole("link", { name: "All settings" }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${clientA}/settings$`));
    await expect(page.getByRole("main").getByRole("heading", { level: 2, name: "Business" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "the home does not scroll sideways").toBe(true);
  });

  test("the contacts table header sticks to the top of the window", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 360 });
    await page.goto(`/clients/${clientA}/contacts`);
    const header = page.locator("table.data-table thead th").first();
    await expect(header).toBeVisible(); // the list streams in after the page's loading state (Task 99)
    expect(Math.round((await header.boundingBox())!.y), "below the page header to begin with").toBeGreaterThan(100);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
    expect(Math.round((await header.boundingBox())!.y)).toBe(0);
  });

  test("the destructive button keeps the brass focus ring", async ({ page }) => {
    await page.goto(`/clients/${clientA}/contacts/${seeded.contactId}`);
    await hydrated(page);
    // Task 98-2b: Delete contact is in the header's ⋮ menu; its confirm button is the destructive one
    await page.getByRole("button", { name: "More actions for Dana Design" }).click();
    await page.getByRole("menuitem", { name: "Delete contact" }).click();
    const dialog = page.getByRole("dialog");
    const trigger = dialog.getByRole("button", { name: "Delete contact" });
    await dialog.getByRole("button", { name: "Cancel" }).focus();
    await page.keyboard.press("Tab"); // a key press makes the focus a keyboard focus (:focus-visible)
    await expect(trigger).toBeFocused();
    await expectColor(trigger, "outline-color", "oklch(0.53 0.1 72)");
    await dialog.getByRole("button", { name: "Cancel" }).click();
  });

  test("dashboard: key numbers, stage panel and due today", async ({ page }) => {
    await page.goto(`/clients/${clientA}`);
    await expect(page.getByRole("heading", { level: 1, name: clientAName })).toBeVisible(); // Home (Task 96d): the client's name (QA-1 G25)
    // greeting · weekday, month day · time in the client's city (Chicago), and the week since Monday
    await expect(page.getByRole("main")).toContainText(new RegExp(`Good (morning|afternoon|evening) · \\w+day, \\w+ \\d{1,2} · \\d{1,2}:\\d{2}\\s[AP]M in Chicago`));
    const kpis = page.getByRole("region", { name: "Key numbers" });
    for (const text of ["$3,500.00", "2 open deals", "$4,000.00", "1 deal · average $4,000.00", "1 today · 1 overdue", "Google Ads 2 · Referral 1 · No source 1"])
      await expect(kpis).toContainText(text);
    await expect(kpis).toContainText(/Since Mon, \w{3} \d{1,2} · Google Ads 2/);
    await expect(kpis).not.toContainText("NaN");
    // the overdue count carries an icon (4 arrows + 1 alert) and, being above zero, the alert styling
    await expect(kpis.locator("svg")).toHaveCount(5);
    await expect(kpis.getByRole("link", { name: "Open pipeline value $3,500.00" })).toBeVisible(); // each link is named by its label and value
    await expect(kpis.getByRole("link", { name: "Your tasks due today 2" })).toBeVisible();
    // Four leads this week (Dana, Eli, Fay, Gus). Ivy, made this week by an import, is not one, and Old is from last week. The name is
    // anchored on both sides of the number, so 40 or 5 would not pass.
    await expect(kpis.getByRole("link", { name: /^New leads this week 4, Since / })).toBeVisible();
    await expect(kpis.getByRole("link", { name: /^New leads this week 4, .*Google Ads 2 · Referral 1 · No source 1\. Open contacts$/ })).toBeVisible();
    await expect(page.getByRole("region", { name: "Service and install" })).toContainText("Open value by stage · 2 deals · $3,500.00");
    const due = page.getByRole("region", { name: "Due today" });
    await expect(due).toContainText("Design overdue");
    await expect(due).toContainText("Design call today");
    await expect(due).not.toContainText("Design tomorrow");
    await expect(due).not.toContainText("Design done");
    await expect(due.locator('[data-slot="status-badge"]')).toHaveText(["Overdue"]);
    await expect(due.getByRole("link", { name: "Dana Design" }).first()).toHaveAttribute("href", `/clients/${clientA}/contacts/${seeded.contactId}`);

    // Every link goes to the right list and carries ids only: no contact data, name or number in an address.
    const hrefs = (locator: ReturnType<Page["locator"]>) => locator.evaluateAll((links) => links.map((link) => link.getAttribute("href")));
    expect(await hrefs(kpis.getByRole("link"))).toEqual([
      `/clients/${clientA}/pipelines`,
      `/clients/${clientA}/pipelines?view=list`,
      `/tasks?client=${clientA}`,
      `/clients/${clientA}/contacts`,
    ]);
    await expect(page.getByRole("link", { name: "View board" })).toHaveAttribute("href", `/clients/${clientA}/pipelines`);
    await expect(page.getByRole("link", { name: "All tasks" })).toHaveAttribute("href", `/tasks?client=${clientA}`);
    const all = (await hrefs(page.locator("a[href]"))) as string[];
    expect(all.length).toBeGreaterThan(8);
    for (const href of all.filter((href) => !href.startsWith("#"))) {
      expect(hrefProblem(href), href).toBeNull();
      expect(href).not.toMatch(/@|dana|design/i);
      expect(href).not.toMatch(PHONE);
      expect(href).not.toMatch(SSN_EIN);
    }
  });

  test("an empty client's dashboard shows zeros and empty states", async ({ page }) => {
    await page.goto(`/clients/${clientB}`);
    const kpis = page.getByRole("region", { name: "Key numbers" });
    await expect(kpis).toContainText("$0.00");
    await expect(kpis).toContainText("0 open deals");
    await expect(kpis).toContainText("0 deals");
    await expect(kpis).toContainText("0 today · 0 overdue");
    await expect(kpis).not.toContainText("average");
    await expect(kpis).not.toContainText("NaN");
    await expect(kpis.locator("svg")).toHaveCount(4); // the four arrows: no alert icon at zero overdue
    await expect(page.getByRole("region", { name: "Service and install" })).toContainText("Open value by stage · 0 deals · $0.00");
    await expect(page.getByText("No tasks due today", { exact: true })).toBeVisible();
    await expect(page.getByText("Tasks assigned to you that are due today or overdue show here.")).toBeVisible();
  });

  test("a client without pipelines: the dashboard says so instead of drawing a stage panel", async ({ page }) => {
    const id = await createClientAsAdmin(bareName); // no pack, so no pipelines
    await page.goto(`/clients/${id}`);
    await expect(page.getByRole("heading", { level: 1, name: bareName })).toBeVisible();
    await expect(page.getByText("No pipelines yet", { exact: true })).toBeVisible();
    await expect(page.getByText("Pipelines come from the client's industry pack.")).toBeVisible();
    await expect(page.getByRole("heading", { name: "No pipelines yet" })).toHaveCount(0); // a paragraph, like the other empty states
    await expect(page.getByRole("region", { name: "Service and install" })).toHaveCount(0);
    // the rest of the page still works: the numbers are zero and the task panel has its own empty state
    const kpis = page.getByRole("region", { name: "Key numbers" });
    await expect(kpis).toContainText("$0.00");
    await expect(kpis).toContainText("0 open deals");
    await expect(kpis.getByRole("link", { name: /^New leads this week 0, / })).toBeVisible();
    await expect(kpis).not.toContainText("NaN");
    await expect(page.getByText("No tasks due today", { exact: true })).toBeVisible();
    await deleteClientsNamed(bareName);
  });

  test("sidebar: one Main navigation, current page marked", async ({ page }) => {
    await page.goto(`/clients/${clientA}/contacts`);
    const nav = page.getByRole("navigation", { name: "Main" });
    // Task 96: inside a client the menu holds the client's jobs, grouped, with Settings and Agency HQ pinned; no agency item
    // Workflows' name carries its needs-attention count once there is one (Task 96 review M11), Conversations its unread count (R4a-1)
    for (const name of ["Home", "Results", "Contacts", "Deals", "Calendar", "Conversations", "Reviews", "Workflows", "Approvals", "Win-back", "Payments", "Documents", "Settings", "Agency HQ"])
      await expect(nav.getByRole("link", name === "Workflows" || name === "Conversations" ? { name: new RegExp(`^${name}`) } : { name, exact: true })).toBeVisible();
    for (const name of ["HQ", "Clients", "My tasks", "Industry packs", "Plans and prices", "Team", "Audit log", "State rules", "Site opt-outs", "Incidents"])
      await expect(nav.getByRole("link", { name, exact: true })).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "Contacts", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(nav.getByRole("link", { name: "Home", exact: true })).not.toHaveAttribute("aria-current", /.*/);
    for (const [group, count] of [["Customers", 5], ["Automate", 3], ["Get paid", 2], ["Settings and agency", 2]] as const) // R6a-8: Win-back (the campaigns module)
      await expect(nav.getByRole("list", { name: group }).getByRole("link")).toHaveCount(count);
    await page.goto("/hq"); // the member is an owner, so Plans and prices, Team, Audit log, State rules, Site opt-outs and Incidents are there
    await expect(nav.getByRole("list", { name: "Agency", exact: true }).getByRole("link")).toHaveCount(3);
    await expect(nav.getByRole("list", { name: "Run the agency" }).getByRole("link")).toHaveCount(3);
    await expect(nav.getByRole("list", { name: "Records and compliance" }).getByRole("link")).toHaveCount(4); // Audit Task 8: Site opt-outs
    await page.goto(`/clients/${clientA}/contacts`);
    await expect(page.getByRole("img", { name: "Trifecta home" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Trifecta home" })).toHaveAttribute("href", "/hq");
    // the link to a section is "true" below it; Home is "page" on Home itself
    await page.goto(`/clients/${clientA}/settings/locations`);
    await expect(nav.getByRole("link", { name: "Settings", exact: true })).toHaveAttribute("aria-current", "true");
    await page.goto(`/clients/${clientA}/opportunities/${seeded.dealId}`);
    await expect(nav.getByRole("link", { name: "Deals", exact: true })).toHaveAttribute("aria-current", "true"); // a deal's page is under Deals
    await page.goto(`/clients/${clientA}`);
    await expect(nav.getByRole("link", { name: "Home", exact: true })).toHaveAttribute("aria-current", "page");
    // inside the ink sidebar the focus outline is the sidebar's brass; Shift+Tab then Tab makes it a keyboard focus (:focus-visible)
    const contacts = nav.getByRole("link", { name: "Contacts", exact: true });
    await contacts.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(contacts).toBeFocused();
    await expectColor(contacts, "outline-color", "oklch(0.82 0.09 82)");
    // the monogram is Petrona, loaded at weight 600
    const monogram = page.locator('[data-slot="client-monogram"]:visible').first();
    await expect(monogram).toHaveText("ED");
    await expect(monogram).toHaveCSS("font-family", /Petrona/);
    expect(
      await page.evaluate(async () => {
        await document.fonts.ready;
        return document.fonts.check("600 16px Petrona"); // false while the weight-600 face is still unloaded
      }),
    ).toBe(true);
  });

  test("outside a client the sidebar shows the Agency group only", async ({ page }) => {
    await page.goto("/clients");
    const nav = page.getByRole("navigation", { name: "Main" });
    await expect(nav.getByRole("link", { name: "Clients", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(nav.getByRole("link", { name: "Home", exact: true })).toHaveCount(0);
    await expect(nav.getByRole("list", { name: "Customers" })).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "Settings", exact: true })).toHaveCount(0); // a client's Settings is pinned inside a client only
    await expect(page.getByRole("button", { name: "Choose a client" })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Find a contact, deal, workflow or page/ })).toBeVisible(); // Find anything is everywhere
  });

  test("the skip link is the first thing a keyboard reaches, and it moves focus to the content", async ({ page }) => {
    await page.goto(`/clients/${clientA}`);
    await hydrated(page);
    await page.keyboard.press("Tab");
    const skip = page.getByRole("link", { name: "Skip to content" });
    await expect(skip).toBeFocused();
    await expect(skip).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(page.locator("#main")).toBeFocused();
    await expect(page).toHaveURL(/#main$/);
  });

  test("client switcher works by keyboard", async ({ page }) => {
    await page.goto(`/clients/${clientA}`);
    await hydrated(page);
    const trigger = page.getByRole("button", { name: /^Switch client\. Current client: E2E Design \d+ Smith/ });
    await expect(trigger).toContainText("Chicago · HVAC"); // QA-1 G24: the industry, never the pack's version
    await expect(trigger).not.toContainText("pack v"); // was "HVAC pack v20": Task R5d-4 the job-estimate packs (the On the way text); Task R5c-3 every pack (the video link in the shared appointment reminders); Task C200 every pack (the shared appointment reminders); Audit D fix round 1 (EN405: the call figure is ours); Task R5a-1 the packs with services; Task 101 every pack (the template engine gaps); Task 35 bumped every pack, then the job-estimate packs again (fix round 1); Task 36 every pack (the estimate follow-up); Task 37 every pack (the subscription templates); Task 100 every pack (template quality), then its fix rounds 1 and 3; Task 92-8 every pack (the asked tag set as the message goes); Task R4a-2 every pack but funding and credit repair (saved replies)
    await trigger.focus();
    await page.keyboard.press("Enter");
    const empty = page.getByRole("menuitem", { name: `E2E Design Empty ${stamp}` });
    await expect(empty).toBeVisible();
    await expect(page.getByRole("menuitem").first()).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(empty).toBeVisible();
    // The arrow keys move the selection: End is the last client, ArrowUp the one before it, ArrowDown back. The focus moves a moment
    // after the key, so each step is an assertion that waits. (The agency may hold other clients too: positions come from the list.)
    const items = await page.getByRole("menuitem").allTextContents();
    expect(items.length).toBeGreaterThanOrEqual(2);
    const selected = page.locator('[role="menuitem"]:focus');
    // The reopened menu takes focus a moment after it shows; a key pressed before that goes to the trigger, which ignores End.
    await expect(selected).toHaveCount(1);
    await page.keyboard.press("End");
    await expect(selected).toHaveText(items.at(-1)!);
    await page.keyboard.press("ArrowUp");
    await expect(selected).toHaveText(items.at(-2)!);
    await page.keyboard.press("ArrowDown");
    await expect(selected).toHaveText(items.at(-1)!);
    // then to the empty client: Home, and one ArrowDown per client before it
    await page.keyboard.press("Home");
    await expect(selected).toHaveText(items[0]!);
    for (let i = 0; i < items.findIndex((text) => text.includes(`Empty ${stamp}`)); i++) await page.keyboard.press("ArrowDown");
    await expect(empty).toBeFocused();
    await expect(empty).toHaveAttribute("data-highlighted", "");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`/clients/${clientB}$`));
    await expect(page.getByRole("button", { name: `Switch client. Current client: E2E Design Empty ${stamp}` })).toBeVisible();
  });

  test("client switcher: aria-expanded follows the menu, and typing a name selects that client", async ({ page }) => {
    await page.goto(`/clients/${clientA}`);
    await hydrated(page);
    const trigger = page.getByRole("button", { name: /^Switch client\. Current client: E2E Design \d+ Smith/ });
    await expect(trigger).toHaveAttribute("aria-haspopup", "menu");
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await trigger.focus();
    await page.keyboard.press("Enter");
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    const empty = page.getByRole("menuitem", { name: `E2E Design Empty ${stamp}` });
    await expect(empty).toBeVisible();
    // type-ahead matches the start of a client's name (spaces included). This run's stamp is in what is typed, so a client an earlier run
    // left behind ("E2E Design Empty <older stamp>") cannot be the match.
    await page.keyboard.type(`E2E Design Empty ${stamp}`);
    await expect(empty).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await expect(trigger).toBeFocused();
  });

  test("a client created elsewhere: the pages are reachable at once and the switcher catches up once", async ({ page }) => {
    // The page below was rendered before the client existed, as another tab's or another person's new client would be.
    await page.goto(`/clients/${clientA}/contacts`);
    await hydrated(page);
    const id = await createClientAsAdmin(elsewhereName);
    // The navigation's own request goes through; the refresh that follows is held, so the stale list can be looked at.
    const asked: string[] = [];
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(
      (url) => url.pathname === `/clients/${id}`,
      async (route) => {
        if (route.request().headers()["rsc"] !== "1") return route.continue();
        asked.push(route.request().url());
        if (asked.length > 1) await held;
        await route.continue();
      },
    );
    await page.evaluate((to) => (window as unknown as { next: { router: { push(href: string): void } } }).next.router.push(to), `/clients/${id}`);
    await expect(page).toHaveURL(new RegExp(`/clients/${id}$`));
    // The client's menu links come from the address, not from the (stale) client list, which does not have this client yet.
    const nav = page.getByRole("navigation", { name: "Main" });
    await expect(nav.getByRole("link", { name: "Home", exact: true })).toHaveAttribute("aria-current", "page");
    for (const [name, path] of [["Contacts", "contacts"], ["Deals", "pipelines"], ["Settings", "settings"]])
      await expect(nav.getByRole("link", { name, exact: true })).toHaveAttribute("href", `/clients/${id}/${path}`);
    await expect.poll(() => asked.length).toBe(2); // the refresh was asked for, and is waiting
    await expect(page.getByRole("button", { name: "Choose a client" })).toBeVisible(); // the switcher cannot name the client yet
    // One refresh brings the list, and the switcher then names the client.
    release();
    const named = page.getByRole("button", { name: `Switch client. Current client: ${elsewhereName}` });
    await expect(named).toBeVisible();
    await page.waitForTimeout(1500);
    const settled = asked.length;
    await named.click();
    await page.keyboard.press("Escape");
    await page.waitForTimeout(500);
    expect(asked.length).toBe(settled); // no further refresh, no loop
    await deleteClientsNamed(elsewhereName);
  });

  test("long client name never widens the page", async ({ page }) => {
    test.setTimeout(60_000); // 27 page loads; on the dev server they took 22–31 s once the contact and deal pages gained their header menus (Task 98-2)
    for (const [width, height] of [[1440, 900], [1280, 720], [1024, 800], [375, 812]] as const) {
      await page.setViewportSize({ width, height });
      // The pipeline board scrolls inside itself, not the page; so do the tables that are wider than their card.
      for (const path of ["", "/contacts", "/pipelines", `/contacts/${seeded.contactId}`, `/opportunities/${seeded.dealId}`, "/settings/locations"]) {
        await page.goto(`/clients/${clientA}${path}`);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${width}px ${path}`).toBe(true);
      }
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    for (const path of ["/clients", "/tasks", "/packs"]) {
      await page.goto(path);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), path).toBe(true);
    }
  });

  test("icon rail and mobile navigation", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(`/clients/${clientA}`);
    await expect(page.locator("aside")).toHaveCSS("width", "256px");
    await expect(page.getByRole("banner")).toHaveCSS("height", "64px");
    await page.setViewportSize({ width: 1024, height: 800 });
    await page.reload();
    await expect(page.locator("aside")).toHaveCSS("width", "72px");
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Deals", exact: true })).toBeVisible();
    await expect(page.getByRole("img", { name: "Trifecta home" })).toHaveAttribute("src", /logo-mark-white/);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.reload();
    await hydrated(page);
    await expect(page.locator("aside")).toBeHidden();
    await expect(page.getByRole("dialog")).toHaveCount(0); // closed: not in the page's accessibility tree
    const open = page.getByRole("button", { name: "Open navigation" });
    await open.click();
    const sheet = page.getByRole("dialog", { name: "Navigation" });
    await expect(sheet.getByRole("navigation", { name: "Main" })).toBeVisible();
    await expect(sheet.getByRole("button", { name: "Close navigation" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(open).toBeFocused();
    // choosing a page closes the sheet
    await open.click();
    await sheet.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Contacts", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${clientA}/contacts$`));
    await expect(page.getByRole("dialog")).toBeHidden();
    // the client switcher opens inside the sheet (a modal dialog covers everything outside it), and choosing a client closes both
    await open.click();
    await sheet.getByRole("button", { name: /^Switch client/ }).click();
    await page.getByRole("menuitem", { name: `E2E Design Empty ${stamp}` }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${clientB}$`));
    await expect(page.getByRole("dialog")).toBeHidden();
    // at 320 px (WCAG reflow) the switcher's menu still fits inside the sheet: nothing of a client name or its check mark is cut off
    await page.setViewportSize({ width: 320, height: 720 });
    await open.click();
    await sheet.getByRole("button", { name: /^Switch client/ }).click();
    const [menuBox, sheetBox] = await Promise.all([page.getByRole("menu").boundingBox(), sheet.boundingBox()]);
    expect(menuBox!.x).toBeGreaterThanOrEqual(sheetBox!.x);
    expect(menuBox!.x + menuBox!.width).toBeLessThanOrEqual(sheetBox!.x + sheetBox!.width);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    // a sheet left open while the window grows past 768 px closes, so the page behind it is not left inert
    await open.click();
    await expect(sheet).toBeVisible();
    await page.setViewportSize({ width: 900, height: 800 });
    await expect(page.locator('dialog[aria-label="Navigation"]')).toHaveJSProperty("open", false);
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Contacts", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${clientB}/contacts$`));
  });

  test("theme switch persists; sign out from the user menu", async ({ page }) => {
    await page.goto(`/clients/${clientA}`);
    await hydrated(page);
    await page.getByRole("button", { name: /e2e-design@example\.com/ }).click();
    await page.getByRole("button", { name: "Dark" }).click();
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    await page.reload();
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    await hydrated(page);
    await page.getByRole("button", { name: /e2e-design@example\.com/ }).click();
    await expect(page.getByRole("button", { name: "Dark" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "Light" })).toHaveAttribute("aria-pressed", "false");
    await page.getByRole("button", { name: "Light" }).click();
    await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
    const cookie = (await page.context().cookies()).find((c) => c.name === "theme");
    // Task QF-4 (P9): readable by the theme script (it holds "light" or "dark" only, nothing secret)
    expect(cookie).toMatchObject({ value: "light", path: "/", sameSite: "Lax", httpOnly: false });
    expect(cookie!.expires - Date.now() / 1000).toBeGreaterThan(364 * 24 * 3600);
    await page.getByRole("button", { name: /e2e-design@example\.com/ }).click();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login$/);
  });

  test("a theme change that fails says so, logs only a code, says so again on a repeat, and leaves the menu open", async ({ page }) => {
    await page.goto(`/clients/${clientA}`);
    await hydrated(page);
    const logged: unknown[][] = [];
    page.on("console", async (message) => {
      if (message.type() === "error" && message.text().startsWith("could not change the theme")) logged.push(await Promise.all(message.args().map((arg) => arg.jsonValue())));
    });
    await page.route("**/*", (route) => (route.request().headers()["next-action"] ? route.abort() : route.continue())); // every server action fails
    await page.getByRole("button", { name: /e2e-design@example\.com/ }).click();
    await page.getByRole("button", { name: "Dark" }).click();
    const alert = page.getByRole("alert").filter({ hasText: "Could not change the theme" }); // (Next adds an empty alert of its own)
    await expect(alert).toHaveText("Could not change the theme. Try again.");
    await expect(alert.locator("svg")).toHaveAttribute("aria-hidden", "true");
    await expect(page.getByRole("button", { name: "Light" })).toBeVisible(); // still open
    await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
    // the message is the buttons' description, so it is read with them
    await expect(alert).toHaveAttribute("id", "theme-error");
    for (const name of ["Light", "Dark"]) await expect(page.getByRole("button", { name })).toHaveAttribute("aria-describedby", "theme-error");
    // the log holds a short code and nothing the failure said (a message can carry data)
    await expect.poll(() => logged.length).toBe(1);
    expect(logged[0]).toEqual(["could not change the theme", { code: expect.stringMatching(/^[A-Za-z]+$/) }]);
    expect(JSON.stringify(logged)).not.toMatch(/fetch|http|\//i);

    // The same failure again is a new alert, not the old one left in place, so a screen reader announces it a second time.
    await alert.evaluate((element) => element.setAttribute("data-first", ""));
    await page.getByRole("button", { name: "Dark" }).click();
    await expect(page.locator('[role="alert"]:not([data-first])').filter({ hasText: "Could not change the theme" })).toHaveText("Could not change the theme. Try again.");
    await expect.poll(() => logged.length).toBe(2);

    await page.unroute("**/*");
    await page.getByRole("button", { name: "Dark" }).click(); // and trying again works
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    await expect(alert).toHaveCount(0);
  });

  test("the theme buttons are disabled while a change is pending, so it is sent once", async ({ page }) => {
    await page.goto(`/clients/${clientA}`);
    await hydrated(page);
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const sent: string[] = [];
    await page.route("**/*", async (route) => {
      if (!route.request().headers()["next-action"]) return route.continue();
      sent.push(route.request().url());
      await held;
      await route.continue();
    });
    await page.getByRole("button", { name: /e2e-design@example\.com/ }).click();
    await page.getByRole("button", { name: "Dark" }).click();
    await expect(page.getByRole("button", { name: "Dark" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Light" })).toBeDisabled();
    await page.getByRole("button", { name: "Dark" }).click({ force: true }); // a click on a disabled button does nothing
    await page.waitForTimeout(300);
    expect(sent).toHaveLength(1);
    release();
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    await expect(page.getByRole("button", { name: "Dark" })).toHaveCount(0); // the menu closed on success
    await page.unroute("**/*");
  });

  // The top bar's "Search contacts" link became Find anything (Task 96c): tests/e2e/navigation.spec.ts covers it.

  // 98-2 review I-1: an address of up to 32 characters is never split inside a word (at most at its "@"), and "No owner" is one line, at
  // 1440 px and at 1280 px (the narrowest xl width). It measures where each line of the cell's text starts, whatever the markup. It runs
  // before the long unbroken address below is seeded, whose width would widen the Email column and hide a narrow one (re-review N-1).
  test("an address of up to 32 characters breaks only at its @, and No owner is one line, at 1440 and 1280 px", async ({ page }) => {
    await seedLongContact(clientA, "hannah.nakamura.long@example.com", "Google Business Profile");
    // many tags, as the demo's contacts have, so the Tags column wants the spare width
    localQuery(`update public.contacts set tags = '{replacement_candidate,review_requested,repeat_customer,maintenance_member,financing_applicant}' where client_id = ${clientA} and email = 'hannah.nakamura.long@example.com' returning 1 as done`);
    for (const width of [1440, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/clients/${clientA}/contacts`);
      const split = await page.getByRole("table", { name: "Contacts" }).evaluate((table) => {
        // the letters of a cell that start a new line
        const breaks = (cell: Element) => {
          const text = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
          const tops: number[] = [];
          for (let node = text.nextNode() as Text | null; node; node = text.nextNode() as Text | null)
            for (let i = 0; i < node.length; i++) {
              const letter = document.createRange();
              letter.setStart(node, i);
              letter.setEnd(node, i + 1);
              tops.push(letter.getBoundingClientRect().top);
            }
          return (cell.textContent ?? "").split("").filter((_, i) => i > 0 && tops[i]! > tops[i - 1]! + 1);
        };
        const column = (name: string) => [...table.querySelectorAll("thead th")].findIndex((th) => th.textContent === name);
        const [email, owner] = [column("Email"), column("Owner")];
        const bad: string[] = [];
        let measured = 0;
        for (const row of table.querySelectorAll("tbody tr")) {
          const address = row.children[email]!.textContent ?? "";
          if (address.length > 32) bad.push(`a longer address widens the column: ${address}`);
          else if (address) {
            measured++;
            if (breaks(row.children[email]!).some((letter) => letter !== "@")) bad.push(address);
          }
          if (row.children[owner]!.textContent === "No owner" && breaks(row.children[owner]!).length > 0) bad.push("No owner");
        }
        if (measured === 0) bad.push("no address measured");
        return bad;
      });
      expect(split, `at ${width} px`).toEqual([]);
    }
  });

  test("a long unbroken email and source never clip a column of the contacts table", async ({ page }) => {
    const email = `${"a".repeat(60)}@${"b".repeat(60)}.example.com`; // no place to wrap
    const source = "Source".repeat(14); // 84 characters
    await seedLongContact(clientA, email, source);
    await page.setViewportSize({ width: 1024, height: 900 }); // the narrowest width at which the card clips instead of scrolling
    await page.goto(`/clients/${clientA}/contacts`);
    await expect(page.getByRole("cell").filter({ hasText: email })).toBeVisible(); // its two parts, before and from the "@" (98-2 review I-1)
    await expect(page.getByRole("cell", { name: source })).toBeVisible();
    const fit = await page.getByRole("table", { name: "Contacts" }).evaluate((table) => {
      const card = table.closest(".card")!;
      const inner = card.getBoundingClientRect().left + card.clientLeft + card.clientWidth; // the card's right edge inside its border
      const last = table.querySelector("thead th:last-child")!.getBoundingClientRect();
      return { table: table.scrollWidth, card: card.clientWidth, lastRight: last.right, inner };
    });
    expect(fit.table).toBeLessThanOrEqual(fit.card);
    expect(fit.lastRight).toBeLessThanOrEqual(fit.inner);
  });
});

// Signed out: the auth pages carry the horizontal logo (dark in the light theme) and never a slogan.
test("auth pages show the logo without a slogan", async ({ page }) => {
  await page.goto("/login");
  const logo = page.getByRole("img", { name: "Trifecta" }); // the hidden one (the other theme's) is not in the accessibility tree
  await expect(logo).toHaveCount(1);
  await expect(logo).toHaveAttribute("src", /logo-horizontal-dark/);
  await expect(page.locator('img[src*="slogan"]')).toHaveCount(0);
  // the card around the page is 400 px wide, as wide as the column
  await page.setViewportSize({ width: 1280, height: 800 });
  expect(Math.round((await page.locator("main .card").first().boundingBox())!.width)).toBe(400);
});

test("auth pages show the white logo in the dark theme", async ({ page, context }) => {
  await context.addCookies([{ name: "theme", value: "dark", url: APP_URL }]);
  await page.goto("/login");
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  const logo = page.getByRole("img", { name: "Trifecta" });
  await expect(logo).toHaveCount(1);
  await expect(logo).toBeVisible();
  await expect(logo).toHaveAttribute("src", /logo-horizontal-white/);
  await expect(page.locator('img[src*="logo-horizontal-dark"]')).toBeHidden();
  await expect(page.locator('img[src*="slogan"]')).toHaveCount(0);
});

// A member of an agency without clients (a separate agency, removed at the end: the rest of the suite expects a single one).
test("an agency with no clients: the shell still renders and the switcher says so", async ({ page }) => {
  const email = "e2e-design-empty@example.com";
  const { password, agencyId } = await createMemberInEmptyAgency(email);
  try {
    await loginWithMfa(page, { email, password, totpSecret: await enrollTotp(email, password) });
    await hydrated(page);
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Clients", exact: true })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Home", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Choose a client" }).click();
    const none = page.getByRole("menuitem", { name: "No clients yet" });
    await expect(none).toBeVisible();
    await expect(none).toHaveAttribute("aria-disabled", "true");
    await expect(page.getByRole("menuitem")).toHaveCount(1);
  } finally {
    await deleteAgency(agencyId);
    await deleteUserByEmail(email);
  }
});

// ---- screenshots of every main screen in both themes, for visual review; the overflow sweep; the dark focus ring

const SHOTS_DIR = "docs/screenshots/design"; // untracked: never staged
// The dark theme's --ring, read from the stylesheet so the check follows the token.
const darkRing = /\.dark\s*\{[^}]*--ring:\s*([^;]+);/.exec(readFileSync("src/app/globals.css", "utf8"))?.[1]?.trim();

test.describe("screenshots", () => {
  const shotEmail = "e2e-shots@example.com"; // has a TOTP factor: the app screens and /mfa
  const plainEmail = "e2e-shots-plain@example.com"; // has none: after its password step, /set-password shows its form
  const shotClientName = `E2E Visual ${stamp} Smith Heating and Air Conditioning of Greater Chicagoland`; // 82 characters
  let shot: Credentials;
  let plain: { email: string; password: string };
  let shotClient = 0;
  let shotSeed = { contactId: 0, dealId: 0 };

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(120_000);
    expect(shotClientName).toHaveLength(82);
    expect(darkRing, "--ring in the .dark block of src/app/globals.css").toBeTruthy();
    script("seed-packs");
    shot = await signedUp(shotEmail);
    plain = await createMember(plainEmail);
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await loginWithMfa(page, shot);
      shotClient = await createClient(page, shotClientName);
      shotSeed = await seedDesignData(shotClient, shotEmail);
    } finally {
      await context.close();
    }
  });
  test.afterAll(async () => {
    await deleteClientsNamed(shotClientName);
    await deleteUserByEmail(shotEmail);
    await deleteUserByEmail(plainEmail);
  });

  for (const theme of ["light", "dark"] as const) {
    test(`screenshots, ${theme} theme`, async ({ page, context, browser }) => {
      test.setTimeout(240_000);
      mkdirSync(SHOTS_DIR, { recursive: true });
      const themeCookie = { name: "theme", value: "dark", url: APP_URL };
      if (theme === "dark") await context.addCookies([themeCookie]);
      else await context.clearCookies({ name: "theme" }); // light is the default: no cookie
      const noSideways = (p: Page) => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
      const fail = (screen: string, error: unknown): never => {
        throw new Error(`${theme} theme, ${screen}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
      };

      // One screen at 1440: its landmarks, the theme, no sideways scroll (app screens), then the picture. The window is made as tall as the
      // page, so the sticky sidebar (a full-window column) is not cut short in the picture.
      const capture = async (p: Page, n: number, name: string, h1: string | RegExp, app: boolean, go: () => Promise<void>, extra: readonly Locator[] = []) => {
        try {
          await go();
          await expect(p.getByRole("main")).toBeVisible();
          await expect(p.getByRole("heading", { level: 1 })).toHaveText(h1);
          if (app) {
            await expect(p.getByRole("navigation", { name: "Main" })).toBeVisible();
            await expect(p.getByRole("banner")).toBeVisible();
          }
          for (const landmark of extra) await expect(landmark).toBeVisible();
          if (theme === "dark") await expect(p.locator("html")).toHaveClass(/\bdark\b/);
          else await expect(p.locator("html")).not.toHaveClass(/\bdark\b/);
          if (app) expect(await noSideways(p), "the page scrolls sideways at 1440 px").toBe(true);
          await p.evaluate(() => document.fonts.ready.then(() => undefined));
          const height = await p.evaluate(() => document.documentElement.scrollHeight);
          await p.setViewportSize({ width: 1440, height: Math.min(Math.max(height, 1000), 4000) });
          await p.screenshot({ path: `${SHOTS_DIR}/${String(n).padStart(2, "0")}-${name}-${theme}.png`, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
          await p.setViewportSize({ width: 1440, height: 1000 });
        } catch (error) {
          fail(name, error);
        }
      };

      // The app screens, signed in with the password and the code.
      await page.setViewportSize({ width: 1440, height: 1000 });
      await loginWithMfa(page, shot);
      const base = `/clients/${shotClient}`;
      const apps = [
        ["dashboard", base, shotClientName, [page.getByRole("region", { name: "Key numbers" })]],
        ["clients", "/clients", "Clients", []],
        ["contacts", `${base}/contacts`, "Contacts", []],
        ["contact", `${base}/contacts/${shotSeed.contactId}`, "Dana Design", []],
        ["pipeline", `${base}/pipelines`, "Deals", []],
        ["deal", `${base}/opportunities/${shotSeed.dealId}`, "Design open A", []],
        ["tasks", "/tasks", "My tasks", []],
        ["settings", `${base}/settings/locations`, "Settings", []],
        ["packs", "/packs", "Industry packs", []], // Task 98-1a: the menu's word
      ] as const;
      for (const [i, [name, path, h1, extra]] of apps.entries()) {
        await capture(page, i + 1, name, h1, true, async () => void (await page.goto(path)), extra);
        if (theme === "dark" && name === "dashboard") {
          // On the dark theme a keyboard-focused control gets a solid 2 px outline in the dark --ring colour.
          try {
            await hydrated(page);
            const link = page.getByRole("link", { name: "View board" });
            await link.focus();
            await page.keyboard.press("Shift+Tab"); // a key press makes the next focus a keyboard focus (:focus-visible)
            await page.keyboard.press("Tab");
            await expect(link).toBeFocused();
            await expect(link).toHaveCSS("outline-style", "solid");
            await expect(link).toHaveCSS("outline-width", "2px");
            await expectColor(link, "outline-color", darkRing!);
          } catch (error) {
            fail("dashboard focus ring", error);
          }
        }
      }

      // Signed-out and password-only screens each get a fresh browser context, away from the signed-in one above.
      const fresh = async (run: (p: Page) => Promise<void>) => {
        const other = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
        try {
          if (theme === "dark") await other.addCookies([themeCookie]);
          await run(await other.newPage());
        } finally {
          await other.close();
        }
      };
      await fresh((p) =>
        capture(p, 10, "login", "Sign in", false, async () => {
          await p.goto("/login");
          await hydrated(p);
        }),
      );
      await fresh((p) =>
        capture(p, 11, "mfa", "Enter your code", false, async () => {
          await signIn(p, shot.email, shot.password);
          await expect(p).toHaveURL(/\/mfa$/);
        }),
      );
      await fresh((p) =>
        capture(p, 12, "set-password", "Choose a password", false, async () => {
          await signIn(p, plain.email, plain.password);
          await expect(p).toHaveURL(/\/mfa\/enroll$/); // no authenticator yet; /set-password needs a session but not the code
          await p.goto("/set-password");
          await expect(p.getByRole("button", { name: "Save password" })).toBeEnabled();
        }),
      );

      // Last, so a failure here still leaves every picture written: the long client name on the narrowest screens must not make the page scroll
      // sideways at 375 px. Soft, so one screen's overflow does not hide the others.
      await page.setViewportSize({ width: 375, height: 812 });
      for (const [name, path, h1] of [
        ["clients", "/clients", "Clients"],
        ["contacts", `${base}/contacts`, "Contacts"],
        ["contact", `${base}/contacts/${shotSeed.contactId}`, "Dana Design"],
        ["tasks", "/tasks", "My tasks"],
      ] as const) {
        try {
          await page.goto(path);
          await expect(page.getByRole("heading", { level: 1 })).toHaveText(h1);
          await expect(page.getByText(shotClientName).locator("visible=true").first(), "the 82-character client name is on the page").toBeVisible();
          expect.soft(await noSideways(page), `${theme} theme, ${name} at 375 px: the page scrolls sideways`).toBe(true);
        } catch (error) {
          fail(`${name} at 375 px`, error);
        }
      }
    });
  }
});
