import { statSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { expectColor } from "./helpers/color";
import { type Credentials, hydrated, loginWithMfa, script } from "./helpers";
import { createMember, deleteClientsNamed, deleteUserByEmail, enrollTotp, seedDesignData } from "./users";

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
  await context.addCookies([{ name: "theme", value: "dark", url: "http://localhost:3000" }]);
  await page.reload();
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await expectColor(page.locator("body"), "background-color", "oklch(0.165 0.026 263)");
});

test("a tampered theme cookie falls back to light", async ({ page, context }) => {
  await context.addCookies([{ name: "theme", value: '"><script>x</script>', url: "http://localhost:3000" }]);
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

// ---- the design pass on seeded data: one client with a spread of deals, tasks and a consent (see seedDesignData), one empty client

const memberEmail = "e2e-design@example.com"; // this spec's own member, with its own TOTP factor
const stamp = Date.now();
const clientAName = `E2E Design ${stamp} Smith Heating and Air Conditioning of Greater Chicagoland`; // 72+ characters: later tasks check the long name
const clientBName = `E2E Design Empty ${stamp}`;
let member: Credentials;
let clientA = 0;
let clientB = 0;
let seeded = { contactId: 0, dealId: 0 };

// The new-client form, filled and sent. Returns the client's id, read from the /clients/<id>/contacts address it lands on.
async function createClient(page: Page, name: string) {
  await page.goto("/clients/new");
  await hydrated(page);
  await page.getByLabel("Name (required)", { exact: true }).fill(name);
  await page.getByLabel("Time zone (required)").selectOption("America/Chicago");
  await page.getByLabel("Location name (required)").fill("Main office");
  await page.getByLabel("Industry pack (required)").selectOption({ label: "HVAC" });
  await page.getByRole("button", { name: "Create client" }).click();
  await expect(page).toHaveURL(/\/clients\/\d+\/contacts$/);
  return Number(/\/clients\/(\d+)\/contacts$/.exec(new URL(page.url()).pathname)![1]);
}

test.describe.serial("design pass", () => {
  test.beforeAll(async () => {
    script("seed-packs"); // the pack picker reads the packs table; seeding is idempotent
    const { password } = await createMember(memberEmail);
    member = { email: memberEmail, password, totpSecret: await enrollTotp(memberEmail, password) };
  });
  test.afterAll(async () => {
    await deleteClientsNamed(clientAName);
    await deleteClientsNamed(clientBName);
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

    await page.goto(`/clients/${clientA}/contacts`);
    for (const name of ["Dana Design", "Eli Design", "Fay Design", "Gus Design", "Old Design"]) {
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
    await expect(page.getByRole("table", { name: "Consent in force" }).locator('[data-slot="status-badge"]')).toHaveText("Granted");
    await expect(page.getByRole("table", { name: "Opportunities" }).locator('[data-slot="status-badge"]')).toHaveText("Open");
    await page.goto("/tasks");
    await expect(page.getByRole("listitem").filter({ hasText: "Design overdue" }).locator('[data-slot="status-badge"]')).toHaveText("Overdue");
    await expect(page.getByRole("listitem").filter({ hasText: "Design tomorrow" }).locator('[data-slot="status-badge"]')).toHaveCount(0);
    await page.goto(`/clients/${clientA}/opportunities/${seeded.dealId}`);
    await expect(page.getByText("Status", { exact: true }).locator("xpath=following-sibling::dd[1]")).toHaveText("Open");
  });

  test("badge colours follow the theme", async ({ page, context }) => {
    const colours = {
      light: { won: ["oklch(0.47 0.105 158)", "oklch(0.958 0.03 158)"], lost: ["oklch(0.515 0.175 27)", "oklch(0.962 0.022 27)"], open: ["oklch(0.255 0.045 262)", "oklch(0.955 0.007 260)"] },
      dark: { won: ["oklch(0.78 0.12 158)", "oklch(0.27 0.045 158)"], lost: ["oklch(0.71 0.15 25)", "oklch(0.27 0.05 25)"], open: ["oklch(0.955 0.006 260)", "oklch(0.265 0.032 263)"] },
    } as const;
    for (const theme of ["light", "dark"] as const) {
      await context.addCookies([{ name: "theme", value: theme, url: "http://localhost:3000" }]);
      await page.goto(`/clients/${clientA}/pipelines?view=list`);
      for (const [status, deal] of [["won", "Design won now"], ["lost", "Design lost"], ["open", "Design open A"]] as const) {
        const badge = page.getByRole("row").filter({ hasText: deal }).locator('[data-slot="status-badge"]');
        await expectColor(badge, "color", colours[theme][status][0]);
        await expectColor(badge, "background-color", colours[theme][status][1]);
      }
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
    await expect(page.getByText("Add a deal from a contact's page.")).toHaveCount(1);

    await page.goto(`/tasks?client=${clientB}`);
    await expect(page.getByText("No open tasks for this client", { exact: true })).toBeVisible();
    await expect(page.getByText("Tasks assigned to you show here, soonest due first.")).toBeVisible();

    await page.goto(`/clients/${clientA}/contacts?tag=no_such_tag`);
    await expect(page.getByText("No contacts match these filters", { exact: true })).toBeVisible();
    await expect(page.getByText("Change the tag or segment, or clear the filters.")).toBeVisible();
  });

  test("the destructive button keeps the brass focus ring", async ({ page }) => {
    await page.goto(`/clients/${clientA}/contacts/${seeded.contactId}`);
    await hydrated(page);
    const trigger = page.getByRole("button", { name: "Delete contact" });
    await trigger.focus();
    await page.keyboard.press("Shift+Tab"); // a key press makes the next focus a keyboard focus (:focus-visible)
    await page.keyboard.press("Tab");
    await expect(trigger).toBeFocused();
    await expectColor(trigger, "outline-color", "oklch(0.53 0.1 72)");
  });

  test("dashboard: key numbers, stage panel and due today", async ({ page }) => {
    await page.goto(`/clients/${clientA}`);
    await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
    // client · weekday, month day · time in the client's city (Chicago), and the week since Monday
    await expect(page.getByRole("main")).toContainText(new RegExp(`${clientAName} · \\w+day, \\w+ \\d{1,2} · \\d{1,2}:\\d{2}\\s[AP]M in Chicago`));
    const kpis = page.getByRole("region", { name: "Key numbers" });
    for (const text of ["$3,500.00", "2 open deals", "$4,000.00", "1 deal · average $4,000.00", "1 today · 1 overdue", "Google Ads 2 · Referral 1 · No source 1"])
      await expect(kpis).toContainText(text);
    await expect(kpis).toContainText(/Since Mon, \w{3} \d{1,2} · Google Ads 2/);
    await expect(kpis).not.toContainText("NaN");
    // the overdue count carries an icon (4 arrows + 1 alert) and, being above zero, the alert styling
    await expect(kpis.locator("svg")).toHaveCount(5);
    await expect(kpis.getByRole("link", { name: "Open pipeline value $3,500.00" })).toBeVisible(); // each link is named by its label and value
    await expect(kpis.getByRole("link", { name: "Your tasks due today 2" })).toBeVisible();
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
      expect(href).toMatch(/^\/(clients|tasks|packs)(\/[a-z0-9-]+)*(\?[a-z0-9=&-]+)?$/);
      expect(href).not.toMatch(/@|\d{7,}|dana|design/i);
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
});
