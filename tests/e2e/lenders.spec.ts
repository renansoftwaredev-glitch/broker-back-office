import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { type Credentials, expand, hydrated, loginWithMfa } from "./helpers";
import { createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp, seedFundingLenders } from "./users";

// The lender screens (Funding Task 21, spec §5.3). This spec's own owner and staff member (each with a TOTP factor of their own) join the
// suite's single agency, with a funding client holding two fictional lenders (seedFundingLenders) and a credit-repair client. Every class,
// status and channel shows in words; an unstated term reads "not stated"; commission rules show only with money access; staff pause a
// lender, and the change is audited. No step gives an authorization or sets a legal hold.
const ownerEmail = "e2e-lenders-owner@example.com";
const staffEmail = "e2e-lenders-staff@example.com";
const CLIENT = "E2E Lenders";
const CREDIT = "E2E Lenders Credit";
const PDF = Buffer.from("%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n");
let owner: Credentials;
let staff: Credentials;
let clientId = 0;
let creditId = 0;
let lenders: { active: number; paused: number };

async function axe(page: Page) {
  const { violations } = await new AxeBuilder({ page }).exclude("nextjs-portal").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
}

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}

test.describe.serial("lender screens", () => {
  test.beforeAll(async () => {
    for (const name of [CLIENT, CREDIT]) await deleteClientsNamed(name); // left by an interrupted run
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "funding");
    creditId = await createPackClient(owner, CREDIT, "credit-repair");
    const assigned = await createMember(staffEmail, { role: "staff", clientIds: [clientId, creditId] });
    staff = { email: staffEmail, password: assigned.password, totpSecret: await enrollTotp(staffEmail, assigned.password) };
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
    await expect(cells("Example Capital (Demo)")).toHaveText(["Merchant cash advance providers", "Active", "Lender portal", "24 hours", "Yes"]);
    await expect(cells("Sample Funding (Demo)")).toHaveText(["Term loan lenders", "Paused: left out of matching; open files continue", "not stated", "not stated", "No"]);
    await axe(page);

    await page.getByRole("button", { name: "Load the programs from the research" }).click();
    await expect(page.getByRole("status").filter({ hasText: "19 added; 0 already loaded, left as they are." })).toBeVisible();
    await expect(cells("Fora Financial")).toHaveText(["Merchant cash advance providers", "Not applied yet — see how to join", "not stated", "not stated", "No"]);
    await expect(cells("Lendflow").first()).toHaveText("Lending marketplaces (they pass your file to many lenders)");
    await page.getByRole("button", { name: "Load the programs from the research" }).click();
    await expect(page.getByRole("status").filter({ hasText: "0 added; 19 already loaded, left as they are." })).toBeVisible();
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
    await expect(page.getByText("Login kept in: Agency password manager, entry Example Capital")).toBeVisible();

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
    const status = page.getByRole("region", { name: "Status" });
    await expect(status.getByText("Leaves matching; open files continue.")).toBeVisible();
    await expect(status.getByText("Leaves matching and keeps every record.")).toBeVisible();
    await status.getByRole("button", { name: "Pause", exact: true }).click();
    await expect(status.getByRole("status").filter({ hasText: "Status changed." })).toBeVisible();
    await expect(status.getByRole("status")).toBeFocused(); // fix round 1, M1: the pressed button is gone; focus is on the result
    await expect(page.getByText("Paused: left out of matching; open files continue").first()).toBeVisible();
    await expect(status.getByRole("button", { name: "Pause", exact: true })).toHaveCount(0);
    await expect(status.getByRole("button", { name: "Mark as active" })).toBeVisible();
    await page.reload();
    await hydrated(page);
    await expect(page.getByRole("region", { name: "Agreements" }).getByRole("article", { name: "Agreement 1" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Criteria" }).getByRole("article", { name: "Merchant cash advance" })).toBeVisible();

    // fix round 1, M1: Offboard asks first; Cancel changes nothing
    await open(page, `/clients/${clientId}/funding/lenders/${lenders.paused}`);
    const offboard = page.getByRole("region", { name: "Status" });
    await offboard.getByRole("button", { name: "Offboard", exact: true }).click();
    await expect(offboard.getByText("Offboard Sample Funding (Demo)? It leaves matching and keeps every record.")).toBeVisible();
    await expect(offboard.getByRole("button", { name: "Yes, offboard" })).toBeFocused();
    await offboard.getByRole("button", { name: "Cancel" }).click();
    await expect(offboard.getByRole("button", { name: "Yes, offboard" })).toHaveCount(0);
    await expect(offboard.getByRole("button", { name: "Offboard", exact: true })).toBeFocused();
    await expect(page.getByText("Paused: left out of matching; open files continue").first()).toBeVisible();
    await offboard.getByRole("button", { name: "Offboard", exact: true }).click();
    await offboard.getByRole("button", { name: "Yes, offboard" }).click();
    await expect(offboard.getByRole("status").filter({ hasText: "Status changed." })).toBeFocused();
    await expect(page.getByText("Offboarded: records kept").first()).toBeVisible();

    await page.context().clearCookies();
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/funding/lenders`);
    const row = page.getByRole("table", { name: "Lenders" }).getByRole("row").filter({ has: page.getByRole("rowheader", { name: "Example Capital (Demo)" }) });
    await expect(row.getByRole("cell").nth(1)).toHaveText("Paused: left out of matching; open files continue");
    const sample = page.getByRole("table", { name: "Lenders" }).getByRole("row").filter({ has: page.getByRole("rowheader", { name: "Sample Funding (Demo)" }) });
    await expect(sample.getByRole("cell").nth(1)).toHaveText("Offboarded: records kept");
    await open(page, `/agency/audit?client=${clientId}`);
    await expect(page.getByRole("table", { name: "Audit log entries" }).getByText("Changed a lender's status").first()).toBeVisible();
  });
});
