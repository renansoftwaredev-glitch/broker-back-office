import { expect, type Page, test } from "@playwright/test";
import { ageMfa, axe, type Credentials, expand, hydrated, localQuery, loginWithMfa, menuAction, PDF } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, seedFundedDeal, seedFundingLenders, signedUp } from "./users";

// The lender screens (Funding Task 21, spec §5.3). This spec's own owner and staff member (each with a TOTP factor of their own) join the
// suite's single agency, with a funding client holding two fictional lenders (seedFundingLenders) and a credit-repair client. Every class,
// status and channel shows in words; an unstated term reads "not stated"; commission rules show only with money access; staff pause a
// lender, and the change is audited. Task 22 adds the program hub and the broker profile: the hub groups the 19 programs by their gates
// (a fictional $120,000 funded deal feeds the figures), a program's application is tracked as a deal, the owner's SSN is revealed as its
// last 4 digits only after a reason and a fresh code, and the broker kit downloads file by file. No step gives an authorization or sets a
// legal hold (FR22): nothing to lift in afterAll.
const ownerEmail = "e2e-lenders-owner@example.com";
const staffEmail = "e2e-lenders-staff@example.com";
const CLIENT = "E2E Lenders";
const CREDIT = "E2E Lenders Credit";
let owner: Credentials;
let staff: Credentials;
let clientId = 0;
let creditId = 0;
let lenders: { active: number; paused: number };

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}

test.describe.serial("lender screens", () => {
  test.beforeAll(async () => {
    for (const name of [CLIENT, CREDIT]) await deleteClientsNamed(name); // left by an interrupted run
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
    creditId = await createPackClient(owner, CREDIT, "credit-repair");
    staff = await signedUp(staffEmail, { role: "staff", clientIds: [clientId, creditId] });
    lenders = await seedFundingLenders(clientId);
  });
  test.afterAll(async () => {
    for (const name of [CLIENT, CREDIT]) await deleteClientsNamed(name); // the agreement file too
    await deleteUserByEmail(staffEmail);
    await deleteUserByEmail(ownerEmail);
  });

  test("the lenders list says each lender in words, and the programs from the research load once", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}`);
    const nav = page.getByRole("navigation", { name: "Main" });
    await nav.getByRole("link", { name: "Lenders", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/funding/lenders$`));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Lenders");
    await expect(nav.getByRole("link", { name: "Lenders", exact: true })).toHaveAttribute("aria-current", "page");
    await hydrated(page);

    const table = page.getByRole("table", { name: "Lenders" });
    const cells = (name: string) => table.getByRole("row").filter({ has: page.getByRole("rowheader", { name }) }).getByRole("cell");
    // Task 98-3b: tabs by status, each with its count; Working with (active and applying) opens first
    const views = page.getByRole("navigation", { name: "Lender views" });
    await expect(views.getByRole("link")).toHaveText(["Working with 1", "Not applied 0", "Paused 1"]);
    await expect(views.getByRole("link", { name: /^Working with/ })).toHaveAttribute("aria-current", "page");
    await expect(cells("Example Capital (Demo)")).toHaveText(["Merchant cash advance providers", "Active", "Lender portal", "24 hours", "Yes"]);
    await expect(table.getByRole("rowheader", { name: "Sample Funding (Demo)" })).toHaveCount(0);
    await axe(page);
    await views.getByRole("link", { name: /^Paused/ }).click();
    await expect(cells("Sample Funding (Demo)")).toHaveText(["Term loan lenders", "Paused: left out of matching; open files continue", "not stated", "not stated", "No"]);
    await hydrated(page);

    await page.getByRole("button", { name: "Load the programs from the research" }).click(); // a secondary action in the header
    await expect(page.getByRole("status").filter({ hasText: "19 added; 0 already loaded, left as they are." })).toBeVisible();
    await expect(views.getByRole("link")).toHaveText(["Working with 1", "Not applied 17", "Paused 1"]);
    await views.getByRole("link", { name: /^Not applied/ }).click();
    // Task 98-3 review m5: a lender not applied to shows its program, not three empty columns
    await expect(cells("Fora Financial")).toHaveText(["Merchant cash advance providers", "Not applied yet — see how to join", "Fora Financial broker partner"]);
    await expect(cells("Lendflow").first()).toHaveText("Lending marketplaces (they pass your file to many lenders)");
    await hydrated(page);
    await page.getByRole("button", { name: "Load the programs from the research" }).click();
    await expect(page.getByRole("status").filter({ hasText: "0 added; 19 already loaded, left as they are." })).toBeVisible();
    // the search applies as you type; the tabs count the matches
    await page.getByLabel("Search lenders by name").fill("fora");
    await expect(table.getByRole("rowheader")).toHaveText(["Fora Financial"]);
    await expect(views.getByRole("link")).toHaveText(["Working with 0", "Not applied 1", "Paused 0"]);
    await expect(page.getByLabel("Search lenders by name")).toBeFocused();
    await page.getByRole("button", { name: "Clear filters" }).click();
    await expect(table.getByRole("rowheader")).toHaveCount(17); // 19 programs from 17 lenders
    // Add a lender opens its form under the header, never always open
    await expect(page.getByLabel("Lender name")).toHaveCount(0);
    await page.getByRole("button", { name: "Add a lender" }).click();
    await expect(page.getByRole("region", { name: "Add a lender" }).getByLabel("Lender name")).toBeFocused();
    await axe(page);
    // words, never codes
    const text = await table.innerText();
    for (const code of ["mca", "revenue_based", "bank_sba", "card_issuer", "prospect", "offboarded", "online_application"]) expect(text).not.toContain(code);

    // a credit-repair client has no lenders: no link, and the address is a 404
    await open(page, `/clients/${creditId}`);
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Lenders", exact: true })).toHaveCount(0);
    expect((await page.goto(`/clients/${creditId}/funding/lenders`))?.status()).toBe(404);
  });

  test("an agreement with blank terms shows not stated, never a market figure", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/funding/lenders/${lenders.paused}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sample Funding (Demo)");
    const agreements = page.getByRole("region", { name: "Agreements" });
    await expect(agreements.getByText("No agreement recorded yet.")).toBeVisible();

    // the signed file goes to the vault as a lender agreement, the only type offered here
    await agreements.getByText("Upload a document", { exact: true }).click();
    await expect(agreements.getByLabel("Document type")).toHaveValue("lender_agreement");
    await expect(agreements.getByLabel("Document type").locator("option")).toHaveText(["Choose a type", "Lender agreement"]);
    await agreements.getByLabel("File", { exact: true }).setInputFiles({ name: "Signed with Sample.pdf", mimeType: "application/pdf", buffer: PDF });
    await agreements.getByRole("button", { name: "Upload" }).click();
    await expect(agreements.getByRole("status").filter({ hasText: "File saved to the vault." })).toBeVisible();

    const add = await expand(page, "Add an agreement");
    await add.getByLabel("Signed agreement file").selectOption({ label: "lender-agreement-1.pdf" });
    await expect(add.getByText("The agreement file is kept 5 years after this date. Moving the date earlier later does not shorten that.")).toBeVisible();
    await add.getByRole("button", { name: "Add agreement" }).click();
    await expect(add.getByRole("status").filter({ hasText: "Added the agreement." })).toBeVisible();

    const agreement = agreements.getByRole("article", { name: "Agreement 1" });
    await expect(agreement.getByText("Active. Signed file: lender-agreement-1.pdf")).toBeVisible();
    const values = agreement.locator("dl").first().locator("dd");
    await expect(values).toHaveCount(16);
    await expect(values).toHaveText(Array(16).fill("not stated"));
    expect(await agreement.locator("dl").first().innerText()).not.toMatch(/[$%]|\d/); // no figure of any kind
    await axe(page);

    // Task QF-2 (QA-1 F4): the file uploaded on Sample's page is Sample's: another lender's page neither lists nor offers it
    await open(page, `/clients/${clientId}/funding/lenders/${lenders.active}`);
    const other = page.getByRole("region", { name: "Agreements" });
    await expect(other.getByText("lender-agreement-1.pdf")).toHaveCount(0);
    await expect(other.getByText("Not tied to a lender", { exact: true })).toHaveCount(0);
    await expect(other.locator("option", { hasText: "lender-agreement-1.pdf" })).toHaveCount(0);
  });

  test("criteria need a source and a checked date, and show both", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/funding/lenders/${lenders.active}`);
    const criteria = page.getByRole("region", { name: "Criteria" });
    const mca = criteria.getByRole("article", { name: "Merchant cash advance" });
    await expect(mca.getByText("Minimum months in business: 6")).toBeVisible();
    await expect(mca.getByText("Minimum average monthly deposits: $15,000.00")).toBeVisible();
    await expect(mca.getByText("Source: Demo data, not a real lender, checked Oct 1, 2026").first()).toBeVisible();

    const add = await expand(page, "Add criteria for a product");
    await add.getByLabel("Product").selectOption("Term loan");
    const months = add.getByRole("group", { name: "Minimum months in business" });
    await months.getByLabel("Value").fill("12");
    await add.getByRole("group", { name: "Entity types it funds" }).getByRole("checkbox", { name: "LLC" }).check();
    await add.getByRole("button", { name: "Save criteria" }).click();
    await expect(months.getByText("Say where this rule comes from")).toBeVisible();
    await expect(months.getByLabel("Where this rule comes from")).toBeFocused();
    await expect(add.getByRole("group", { name: "Entity types it funds" }).getByText("Say where this rule comes from")).toBeVisible();
    // fix round 1, M9: each control names its criterion, so an error read on its own says which rule it is about
    await expect(months.getByLabel("Value")).toHaveAccessibleName("Value (Minimum months in business)");
    await expect(months.getByLabel("Where this rule comes from")).toHaveAccessibleName("Where this rule comes from (Minimum months in business)");
    await expect(months.getByLabel("Checked on")).toHaveAccessibleName("Checked on (Minimum months in business)");

    await months.getByLabel("Where this rule comes from").fill("Agreement section 3.1");
    await months.getByLabel("Checked on").fill("2026-10-02");
    const entities = add.getByRole("group", { name: "Entity types it funds" });
    await entities.getByLabel("Where this rule comes from").fill("https://lender.example.com/requirements");
    await entities.getByLabel("Checked on").fill("2026-10-02");
    await add.getByRole("button", { name: "Save criteria" }).click();
    const term = criteria.getByRole("article", { name: "Term loan" });
    await expect(term.getByText("Minimum months in business: 12")).toBeVisible();
    await expect(term.getByText("Source: Agreement section 3.1, checked Oct 2, 2026")).toBeVisible();
    await expect(term.getByText("Entity types it funds: LLC")).toBeVisible();
    await expect(term.getByRole("link", { name: "https://lender.example.com/requirements" })).toBeVisible();
  });

  test("staff without money access see no commission rules on the lender page", async ({ page }) => {
    // the owner sees the rule
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/funding/lenders/${lenders.active}`);
    const rules = page.getByRole("region", { name: "Commission rules" });
    await expect(rules.getByText("3% of the funded amount")).toBeVisible();
    const agreement = page.getByRole("region", { name: "Agreements" }).getByRole("article", { name: "Agreement 1" });
    await expect(agreement.getByText("30 days (section 4.2)")).toBeVisible();
    await expect(page.getByRole("region", { name: "Details" })).toContainText("Login kept inAgency password manager, entry Example Capital"); // a stated detail (Task 98-3c)

    await page.context().clearCookies();
    await loginWithMfa(page, staff);
    await open(page, `/clients/${clientId}/funding/lenders/${lenders.active}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Example Capital (Demo)");
    await expect(page.getByRole("region", { name: "Agreements" }).getByRole("article", { name: "Agreement 1" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Commission rules" })).toHaveCount(0);
    await expect(page.getByText("3% of the funded amount")).toHaveCount(0);
    await open(page, `/clients/${clientId}/funding/lenders`);
    await expect(page.getByRole("button", { name: "Load the programs from the research" })).toHaveCount(0); // owners and admins only
  });

  test("pausing a lender keeps every record, offboarding asks first, and the audit log names the change", async ({ page }) => {
    // Submissions arrive with Task 23; until then a paused lender's records are what an open file relies on.
    await loginWithMfa(page, staff);
    await open(page, `/clients/${clientId}/funding/lenders/${lenders.active}`);
    // Task 98-3c: the status is a chip in the header; Pause and Offboard are not visible until ⋮ is opened, and both ask first
    await expect(page.locator('[data-slot="page-header"] [data-slot="chip"]')).toHaveText("Active");
    for (const name of ["Pause", "Offboard"]) await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
    await menuAction(page, "More actions for Example Capital (Demo)", "Pause");
    const pause = page.getByRole("dialog", { name: "Pause Example Capital (Demo)? It leaves matching; open files continue." });
    await expect(pause.getByRole("button", { name: "Yes, pause" })).toBeFocused();
    await axe(page);
    await pause.getByRole("button", { name: "Yes, pause" }).click();
    const changed = page.getByRole("status").filter({ hasText: "Status changed." });
    await expect(changed).toBeFocused(); // fix round 1, M1: the pressed control is gone; focus is on the result
    await expect(page.locator('[data-slot="page-header"] [data-slot="chip"]')).toHaveText("Paused: left out of matching; open files continue");
    await expect(page.getByRole("button", { name: "Mark as active" })).toBeVisible(); // the next step: active again
    await page.reload();
    await hydrated(page);
    await expect(page.getByRole("region", { name: "Agreements" }).getByRole("article", { name: "Agreement 1" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Criteria" }).getByRole("article", { name: "Merchant cash advance" })).toBeVisible();

    // fix round 1, M1: Offboard asks first; Cancel changes nothing
    await open(page, `/clients/${clientId}/funding/lenders/${lenders.paused}`);
    const menu = "More actions for Sample Funding (Demo)";
    await menuAction(page, menu, "Offboard");
    const offboard = page.getByRole("dialog", { name: "Offboard Sample Funding (Demo)? It leaves matching and keeps every record." });
    await expect(offboard.getByRole("button", { name: "Yes, offboard" })).toBeFocused();
    await offboard.getByRole("button", { name: "Cancel" }).click();
    await expect(offboard).toBeHidden();
    await expect(page.getByRole("button", { name: menu })).toBeFocused();
    await expect(page.getByText("Paused: left out of matching; open files continue").first()).toBeVisible();
    await menuAction(page, menu, "Offboard");
    await offboard.getByRole("button", { name: "Yes, offboard" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Status changed." })).toBeFocused();
    await expect(page.getByText("Offboarded: records kept").first()).toBeVisible();

    await page.context().clearCookies();
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/funding/lenders?show=paused`);
    const row = page.getByRole("table", { name: "Lenders" }).getByRole("row").filter({ has: page.getByRole("rowheader", { name: "Example Capital (Demo)" }) });
    await expect(row.getByRole("cell").nth(1)).toHaveText("Paused: left out of matching; open files continue");
    // an offboarded lender is out of the tabs, under ⋮ Show offboarded (Task 98-3b, carry 3)
    await page.getByRole("button", { name: "More lender views" }).click();
    await page.getByRole("menuitem", { name: "Show offboarded (1)" }).click();
    await expect(page).toHaveURL(/show=offboarded/);
    const sample = page.getByRole("table", { name: "Lenders" }).getByRole("row").filter({ has: page.getByRole("rowheader", { name: "Sample Funding (Demo)" }) });
    await expect(sample.getByRole("cell").nth(1)).toHaveText("Offboarded: records kept");
    await open(page, `/agency/audit?client=${clientId}`);
    await expect(page.getByRole("table", { name: "Audit log entries" }).getByText("Changed a lender's status").first()).toBeVisible();
  });

  // ---------------------------------------------------------------- Task 22: the program hub and the broker profile

  test("the hub groups programs and shows Kapitus's gap in words", async ({ page }) => {
    await seedFundedDeal(owner, clientId, lenders.active, 12_000_000); // $120,000 funded today
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}`);
    const nav = page.getByRole("navigation", { name: "Main" });
    await nav.getByRole("link", { name: "Programs", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/funding/programs$`));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Programs");
    await expect(nav.getByRole("link", { name: "Programs", exact: true })).toHaveAttribute("aria-current", "page");
    await hydrated(page);
    // Task 98-3 review m2: one group at a time in tabs with counts (the Lenders pattern); the first group with a program opens
    const views = page.getByRole("navigation", { name: "Program views" });
    // UI-1 (EN858): "Requirements", the same word in the tabs and the cells
    await expect(views.getByRole("link")).toHaveText([/^Open now 0$/, /^Requirements not published \d+$/, /^Not yet \d+$/]);
    await expect(views.getByRole("link", { name: /^Requirements not published/ })).toHaveAttribute("aria-current", "page");
    // UI-1: the computed figures are one compact row, each a label and its value
    const figures = page.getByRole("region", { name: "Your figures" });
    await expect(figures.getByRole("term")).toHaveText(["Months in business", "Funded, last 30 days", "Funded, last 90 days", "Submissions, last 30 days", "Lender relationships"]);
    await expect(figures.getByRole("definition").nth(1)).toHaveText("$120,000");
    await expect(page.locator("main")).not.toContainText(/\bgates?\b/i);
    // each program is one row; its name opens its details in place
    const greenbox = page.locator("#program-greenbox_capital_iso");
    await expect(greenbox.getByText("Reply time: 1 business day")).toBeHidden();
    await greenbox.getByRole("button", { name: "Greenbox Capital ISO", exact: true }).click();
    await expect(greenbox.getByRole("button", { name: "Greenbox Capital ISO", exact: true })).toHaveAttribute("aria-expanded", "true");
    await expect(greenbox.getByText("Reply time: 1 business day")).toBeVisible();
    await views.getByRole("link", { name: /^Open now/ }).click();
    await expect(page.getByText("No program has every requirement met yet.")).toBeVisible();
    await views.getByRole("link", { name: /^Not yet/ }).click();
    const kapitus = page.locator("#program-kapitus_sales_partner");
    await expect(kapitus).toContainText(/\d+ of \d+ requirements met/);
    await hydrated(page);
    // Task 22 review M7 (restored in 98-3 fix round 2): the row's "see how to join" opens its details and goes to its How to apply line
    await kapitus.getByRole("link", { name: "see how to join" }).click();
    await expect(kapitus.getByRole("button", { name: "Kapitus Sales Partner", exact: true })).toHaveAttribute("aria-expanded", "true");
    await expect(kapitus.getByText(/^How to apply: /)).toBeFocused();
    await expect(kapitus.getByText(/^How to apply: /)).toBeInViewport();
    const gaps = kapitus.getByRole("list", { name: "What is missing" }).getByRole("listitem");
    await expect(gaps).toHaveText([
      "needs 12 months in business; the formation date is not on file",
      "needs $500,000 a month; you funded $120,000 in the last 30 days",
      "needs business insurance on file",
      "needs a secure website with a privacy policy",
    ]);
    await expect(kapitus.getByRole("link", { name: "https://kapitus.com/partner/sales-partners/" })).toBeVisible();
    await expect(kapitus.getByText("Last verified Oct 8, 2026")).toBeVisible();
    await expect(kapitus.getByText("Products this lender offers (from the research): Term loan, Merchant cash advance, Revenue-based financing")).toBeVisible();
    await expect(kapitus.getByText("Reply time: not stated")).toBeVisible();
    await axe(page);
    // the search (program, lender or product) applies as you type; the tabs count its matches
    await page.getByLabel("Search programs by name, lender or product").fill("kapitus");
    await expect(page.getByRole("heading", { level: 3 })).toHaveText(["Kapitus Sales Partner"]);
    await expect(views.getByRole("link")).toHaveText(["Open now 0", "Requirements not published 1", "Not yet 1"]);

    // the broker profile: entered once; the figures beside it are computed, never typed
    await nav.getByRole("link", { name: "Broker profile", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Broker profile");
    await hydrated(page);
    const computed = page.getByRole("region", { name: "Computed figures" });
    await expect(computed.getByRole("definition").nth(1)).toHaveText("$120,000"); // UI-1: the same compact row as Programs
    await expect(computed.getByRole("definition").nth(2)).toHaveText("$120,000");
    const form = page.getByRole("region", { name: "Details" });
    await form.getByLabel("Legal name").fill("E2E Funding LLC");
    await form.getByLabel("Formed on").fill("2020-01-15");
    await form.getByLabel("Website", { exact: true }).fill("https://example.com");
    await form.getByLabel("Privacy policy address").fill("https://example.com/privacy");
    await form.getByLabel("Insurance carrier").fill("Example Mutual");
    await form.getByLabel("Insurance expires on").fill(`${new Date().getUTCFullYear() + 1}-06-30`);
    await form.getByLabel("Sales staff").fill("3");
    await form.getByLabel("References").fill("Sample Capital, Pat Lee, pat@example.com\nDemo Funding, Robin Park, robin@example.com");
    await form.getByRole("button", { name: "Save profile" }).click();
    await expect(form.getByRole("status").filter({ hasText: "Saved the broker profile." })).toBeVisible();
    await expect(computed.getByRole("definition").first()).toHaveText(/^\d+$/); // months in business, now the formation date is on file
    await axe(page);

    await open(page, `/clients/${clientId}/funding/programs?program=kapitus_sales_partner`); // its tab, its details open
    await expect(gaps).toHaveText(["needs $500,000 a month; you funded $120,000 in the last 30 days"]);

    // carry 12: "see how to join" leads to the lender's program on the hub, in its tab, with its details open
    await open(page, `/clients/${clientId}/funding/lenders?show=not-applied`);
    const row = page.getByRole("table", { name: "Lenders" }).getByRole("row").filter({ has: page.getByRole("rowheader", { name: "Kapitus" }) });
    const join = row.getByRole("link", { name: "see how to join" });
    await expect(join).toHaveAttribute("href", `/clients/${clientId}/funding/programs?program=kapitus_referral_partner#program-kapitus_referral_partner`);
    await join.click();
    await expect(page.locator("#program-kapitus_referral_partner").getByRole("button", { name: "Kapitus Referral Partner", exact: true })).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator("#program-kapitus_referral_partner").getByText(/^How to apply: /)).toBeVisible();

    // a credit-repair client has neither
    await open(page, `/clients/${creditId}`);
    for (const name of ["Programs", "Broker profile"]) await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name, exact: true })).toHaveCount(0);
    expect((await page.goto(`/clients/${creditId}/funding/programs`))?.status()).toBe(404);
    expect((await page.goto(`/clients/${creditId}/funding/profile`))?.status()).toBe(404);
  });

  test("starting Greenbox's application tracks it as a deal, and Mark submitted adds the follow-up", async ({ page }) => {
    await loginWithMfa(page, staff);
    await open(page, `/clients/${clientId}/funding/programs`);
    const greenbox = page.locator("#program-greenbox_capital_iso"); // a row (Task 98-3 review m2); its application is on the row
    await greenbox.getByRole("button", { name: "Start the application" }).click();
    await expect(greenbox.getByRole("status").filter({ hasText: "Application started. It is tracked as a deal." })).toBeVisible();
    await expect(greenbox.getByText("Application: Applying")).toBeVisible();
    await expect(greenbox.getByText("Adds a follow-up task due when the lender's stated reply time ends (1 business day).")).toBeVisible();
    await greenbox.getByRole("button", { name: "Mark submitted" }).click();
    await expect(greenbox.getByRole("status").filter({ hasText: /^Marked submitted\. Follow-up due / })).toBeVisible();
    await expect(greenbox.getByText("Application: Submitted")).toBeVisible();
    await expect(greenbox.getByRole("button", { name: "Mark submitted" })).toHaveCount(0);

    await open(page, `/clients/${clientId}/funding/lenders`);
    const row = page.getByRole("table", { name: "Lenders" }).getByRole("row").filter({ has: page.getByRole("rowheader", { name: "Greenbox Capital" }) });
    await expect(row.getByRole("cell").nth(1)).toHaveText("Applying");

    await open(page, `/clients/${clientId}/funding/programs`);
    await greenbox.getByRole("link", { name: "Submitted" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Greenbox Capital ISO");
    await expect(page.getByText("Follow up: Greenbox Capital ISO application")).toBeVisible();
  });

  test("revealing the owner's SSN in Kapitus's pack needs step-up and a reason", async ({ page }) => {
    test.setTimeout(120_000); // stepUp waits up to 30 seconds for a new code
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/funding/profile`);
    const vault = page.getByRole("region", { name: "Vault" });
    await vault.getByText("Save a number", { exact: true }).click();
    await expect(vault.getByLabel("Kind of number").locator("option")).toHaveText(["Choose a kind", "SSN", "EIN", "Date of birth"]);
    await vault.getByLabel("Kind of number").selectOption({ label: "SSN" });
    await vault.getByLabel("Number", { exact: true }).fill("123-45-6789");
    await vault.getByRole("button", { name: "Save number" }).click();
    await expect(vault.getByRole("table", { name: "Numbers" }).getByRole("row").filter({ hasText: "SSN" })).toContainText("•••• 6789");

    await ageMfa(page, owner.email); // C490 (EN779): signed in "long ago", the code is needed once per sign-in, so the reveal asks for none
    await open(page, `/clients/${clientId}/funding/programs?program=kapitus_sales_partner`); // its details (the pack) open
    const pack = page.getByRole("region", { name: "Kapitus Sales Partner Application pack" }); // fix round 1, M8: each pack has its own name
    const answer = (label: string) => pack.getByRole("listitem").filter({ has: page.getByText(label, { exact: true }) });
    await expect(answer("Last 4 digits of the owner's SSN")).toContainText("•••• 6789");
    await expect(answer("Owner date of birth").getByRole("link", { name: "broker profile" })).toHaveAttribute("href", `/clients/${clientId}/funding/profile`);
    await expect(answer("Monthly volume with MCA/short-term and Tier 1 lenders")).toContainText("$120,000");
    await expect(answer("Monthly volume with MCA/short-term and Tier 1 lenders")).toContainText("Total funded in the last 30 days (all lenders)");
    await expect(answer("Two industry references").getByRole("button", { name: "Copy" })).toBeVisible();
    await axe(page);

    // fix round 1, M3: every answer to a POST to the app from here on (the server actions), so a full SSN sent to the browser fails the test
    // even if the page never shows it
    const bodies: string[] = [];
    await page.route("**/clients/**", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      const response = await route.fetch();
      bodies.push(await response.text());
      await route.fulfill({ response });
    });
    await answer("Last 4 digits of the owner's SSN").getByRole("button", { name: "Reveal Last 4 digits of the owner's SSN" }).click();
    const dialog = page.getByRole("dialog", { name: "Reveal Last 4 digits of the owner's SSN" });
    // fix round 1, M6: a pack open starts with "Submission to a lender"; a reason is still required
    await expect(dialog.getByLabel("Submission to a lender")).toBeChecked();
    await dialog.getByLabel("Other").check();
    await dialog.getByRole("button", { name: "Reveal", exact: true }).click();
    await expect(dialog.getByText("Say why you are opening it")).toBeVisible();
    await dialog.getByLabel("Submission to a lender").check();
    await dialog.getByRole("button", { name: "Reveal", exact: true }).click();
    await expect(dialog.getByText("6789", { exact: true })).toBeVisible();
    await expect(dialog.getByLabel("6-digit code")).toHaveCount(0); // no step-up
    await expect(dialog.getByRole("button", { name: "Copy" })).toBeVisible();
    expect(await page.content()).not.toMatch(/123-?45-?6789/);
    await page.unrouteAll({ behavior: "wait" });
    expect(bodies.some((body) => body.includes("6789"))).toBe(true); // the reveal's own answer is among them
    for (const body of bodies) expect(body).not.toMatch(/123-?45-?6789/); // only the last 4 digits reached the browser
    const [log] = localQuery<{ reason: string; item_kind: string; refusal: string | null }>(
      `select reason, item_kind, refusal from public.vault_access_log where client_id = ${clientId} order by id desc limit 1`,
    );
    expect(log).toEqual({ reason: "submission", item_kind: "value", refusal: null });
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toBeHidden();
  });

  test("the Ameris kit lists each document for its own download, with no zip", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/funding/profile`);
    const vault = page.getByRole("region", { name: "Vault" });
    for (const name of ["W-9 signed.pdf", "Voided check.pdf"]) {
      await vault.getByText("Upload a document", { exact: true }).click();
      await expect(vault.getByLabel("Document type")).toHaveValue("broker_kit");
      await vault.getByLabel("File", { exact: true }).setInputFiles({ name, mimeType: "application/pdf", buffer: PDF });
      await vault.getByRole("button", { name: "Upload" }).click();
      await expect(vault.getByRole("status").filter({ hasText: "File saved to the vault." })).toBeVisible();
      await page.reload();
      await hydrated(page);
    }
    await expect(vault.getByRole("list", { name: "Documents" }).locator('[data-slot="file-name"]')).toHaveText(["broker-kit-1.pdf", "broker-kit-2.pdf"]);

    await open(page, `/clients/${clientId}/funding/programs?program=ameris_equipment_broker`);
    const ameris = page.locator("#program-ameris_equipment_broker");
    await expect(ameris.getByText("Documents it asks for: Voided check, W-9, Driver's license copy")).toBeVisible();
    await expect(ameris.getByRole("button", { name: /^Download / })).toHaveText(["Download", "Download"]);
    await expect(ameris.getByRole("button", { name: "Download broker-kit-1.pdf" })).toBeVisible();
    expect(await ameris.innerText()).not.toMatch(/zip|download all/i);

    await ameris.getByRole("button", { name: "Download broker-kit-2.pdf" }).click();
    const dialog = page.getByRole("dialog", { name: "Open broker-kit-2.pdf" });
    await expect(dialog.getByLabel("Submission to a lender")).toBeChecked(); // fix round 1, M6
    const download = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "Open", exact: true }).click();
    expect((await download).suggestedFilename()).toBe("broker-kit-2.pdf");
    await expect(dialog.getByRole("status")).toHaveText("Downloaded broker-kit-2.pdf.");
    const [log] = localQuery<{ reason: string; item_kind: string; file_name: string }>(
      `select l.reason, l.item_kind, d.file_name from public.vault_access_log l join public.vault_documents d on d.id = l.item_id where l.client_id = ${clientId} and l.item_kind = 'document' order by l.id desc limit 1`,
    );
    expect(log).toEqual({ reason: "submission", item_kind: "document", file_name: "broker-kit-2.pdf" });
  });
});
