import { expect, type Page, test } from "@playwright/test";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp, superuser } from "./users";

// Grant customers (grant intelligence Task 9, spec §9.1, §10). This spec's own owner and two staff members (each with a TOTP factor of their
// own) join the suite's single agency; both staff are assigned to this spec's own funding client. The owner adds the synthetic company "Test
// Co (synthetic)" with its contact and assigns S1, and lands on the workspace overview at onboarding step 1. S1 sees the workspace; S2, not
// assigned to it, sees none in the list and gets the house 404 at its address. The contact pages' Grants card links to the workspace, or
// starts one with its company chosen (?company=). Task 23b (spec §10; R1): the list's Open applications column and the overview's count
// (open: not submitted, awarded, declined or withdrawn), and S1 sees only its own workspace's count. Every page passes axe. Screenshots go
// to the plan's own folder (git-ignored, never staged) for the design record. Cleanup deletes the applications before the records (T20-d).
const ownerEmail = "e2e-grant-customers-owner@example.com";
const s1Email = "e2e-grant-customers-s1@example.com";
const s2Email = "e2e-grant-customers-s2@example.com";
const CLIENT = "E2E Grant Customers";
const COMPANY = "Test Co (synthetic)";
const SHOTS = ".superpowers/sdd/2026-11-13-grant-intelligence/screens"; // the ledger's design record: never staged
let owner: Credentials;
let s1: Credentials;
let s2: Credentials;
let clientId = 0;
let workspacePath = "";

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}

// The page at 1280 px and at a phone's 390 px.
async function shots(page: Page, name: string) {
  const style = "nextjs-portal { display: none !important; }";
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style });
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${SHOTS}/${name}-phone.png`, fullPage: true, animations: "disabled", style });
  if (size) await page.setViewportSize(size);
}

test.describe.serial("grant customers", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
    s1 = await signedUp(s1Email, { role: "staff", clientIds: [clientId] });
    s2 = await signedUp(s2Email, { role: "staff", clientIds: [clientId] });
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT); // its companies, contacts, grant workspaces and applications with it
    superuser(`delete from public.grant_opportunities where source_id like 'e2e-customers-%'`);
    for (const email of [s2Email, s1Email, ownerEmail]) await deleteUserByEmail(email);
  });

  test("the owner adds Test Co (synthetic) with S1 and lands on its overview at onboarding step 1", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}`);
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Grant customers", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/grants/customers$`));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Grant customers");
    await expect(page.getByText("No grant customers yet")).toBeVisible();
    await hydrated(page);
    await axe(page);

    await page.getByRole("link", { name: "Add customer" }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/grants/customers/new$`));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Add customer");
    await hydrated(page);
    await page.getByLabel("Company name (required)").fill(COMPANY);
    await page.getByLabel("First name (required)").fill("Ada");
    await page.getByLabel("Last name (required)").fill("Synthetic");
    await page.getByLabel("Email (optional)").fill("ada.synthetic@example.com");
    const staff = page.getByRole("group", { name: "Staff who work on it" });
    await expect(staff.getByRole("checkbox", { name: s2Email })).not.toBeChecked();
    await staff.getByRole("checkbox", { name: s1Email }).check();
    await axe(page);
    await shots(page, "add-customer");

    await page.getByRole("button", { name: "Add customer" }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/grants/customers/\\d+$`));
    workspacePath = new URL(page.url()).pathname;
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(COMPANY);
    // the six tabs, Overview current; the others lead to the pages later tasks build
    const tabs = page.getByRole("navigation", { name: "Workspace pages" });
    await expect(tabs.getByRole("link")).toHaveText(["Overview", "Onboarding", "Evidence", "Documents", "Find grants", "Applications"]);
    await expect(tabs.getByRole("link", { name: "Overview" })).toHaveAttribute("aria-current", "page");
    // the next step is onboarding step 1, and nothing is claimed about the profile yet
    const next = page.getByRole("region", { name: "Next step" });
    await expect(next).toContainText("Step 1 of 5: Organization");
    await expect(next.getByRole("link", { name: "Start onboarding" })).toHaveAttribute("href", `${workspacePath}/onboarding/organization`);
    await expect(page.getByRole("region", { name: "Needed for eligibility checks" })).toContainText("0 of 6 confirmed");
    await expect(page.getByText(`Primary contact: Ada Synthetic`)).toBeVisible();
    await expect(page.getByText(`Assigned: ${s1Email}`)).toBeVisible();
    await hydrated(page);
    await axe(page);
    await shots(page, "overview");

    await page.getByRole("link", { name: "Back to Grant customers" }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/grants/customers$`));
    const row = page.getByRole("table", { name: "Grant customers" }).getByRole("row").filter({ has: page.getByRole("rowheader", { name: COMPANY }) });
    await expect(row.getByRole("cell")).toHaveText([s1Email, "0 of 6 confirmed", "Nothing to review", "None open"]);
    await hydrated(page);
    await axe(page);
    await shots(page, "customers");
  });

  test("the contact pages' Grants card opens the workspace, or starts one with its company chosen", async ({ page }) => {
    const [ada] = localQuery<{ id: number }>(`select primary_contact_id as id from grant_workspaces where id = ${workspacePath.split("/").pop()}`);
    // a second synthetic company with a contact, and no workspace (removed with the client)
    const [other] = localQuery<{ id: number }>(`insert into companies (client_id, name) values (${clientId}, 'Other Co (synthetic)') returning id`);
    const [ben] = localQuery<{ id: number }>(
      `insert into contacts (client_id, company_id, first_name, last_name) values (${clientId}, ${other!.id}, 'Ben', 'Synthetic') returning id`,
    );
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/contacts/${ada!.id}`);
    await expect(page.getByRole("link", { name: "Open the grant workspace" })).toHaveAttribute("href", workspacePath);
    await open(page, `/clients/${clientId}/contacts/${ben!.id}`);
    await page.getByRole("link", { name: "Start a grant workspace" }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/grants/customers/new\\?company=${other!.id}$`));
    await hydrated(page);
    await expect(page.getByLabel("Company (required)")).toHaveValue(String(other!.id));
    await expect(page.getByLabel("Primary contact (optional)").locator("option:checked")).toHaveText("Ben Synthetic");
    // Test Co is not offered again: it has its workspace
    await expect(page.getByLabel("Company (required)").locator("option")).toHaveText(["Choose a company", "Other Co (synthetic)"]);
    await axe(page);
  });

  test("Task 23b: the list counts each workspace's open applications, and the overview counts them too", async ({ page }) => {
    const testCo = Number(workspacePath.split("/").pop());
    // Other Co's workspace, no staff; three applications on synthetic test records (written as the seed scripts write records)
    const [other] = localQuery<{ id: number }>(`insert into grant_workspaces (client_id, company_id, primary_contact_id, created_by)
      select k.client_id, k.id, c.id, (select id from auth.users where email = '${ownerEmail}') from companies k join contacts c on c.company_id = k.id
      where k.client_id = ${clientId} and k.name = 'Other Co (synthetic)' returning id`);
    for (const id of ["a", "b"]) {
      const record = JSON.stringify({ source_key: "grants_gov", source_id: `e2e-customers-${id}`, data_origin: "fixture", retrieved_from: "tests/e2e/grants-customers.spec.ts",
        record_type: "opportunity", title: `Customers grant ${id} (synthetic)`, official_url: `https://grants.gov/search-results-detail/e2e-customers-${id}`,
        instruments: ["grant"], source_status: "posted", close_date: "2027-06-01", close_time_basis: "unknown", applicant_codes: ["22", "23"], attachments: [] });
      superuser(`do $$ begin perform set_config('app.grants_seed', 'on', true); perform public.grant_opportunity_upsert('${record}'::jsonb); end $$`);
    }
    localQuery(`insert into grant_applications (client_id, workspace_id, opportunity_id, stage)
      select ${clientId}, v.ws, (select id from grant_opportunities where source_id = v.src), v.stage
      from (values (${testCo}, 'e2e-customers-a', 'eligibility_review'), (${testCo}, 'e2e-customers-b', 'withdrawn'), (${other!.id}, 'e2e-customers-a', 'drafting')) v (ws, src, stage)
      returning id`);

    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/grants/customers`);
    const table = page.getByRole("table", { name: "Grant customers" });
    await expect(table.getByRole("columnheader", { name: "Open applications" })).toBeVisible();
    const row = (company: string) => table.getByRole("row").filter({ has: page.getByRole("rowheader", { name: company }) });
    await expect(row(COMPANY).getByRole("link", { name: `1 open application: ${COMPANY}` })).toHaveAttribute("href", `${workspacePath}/applications`);
    await expect(row("Other Co (synthetic)")).toContainText("1 open application");
    await axe(page);
    await shots(page, "customers-open-applications");
    await open(page, workspacePath);
    await expect(page.getByRole("region", { name: "In this workspace" })).toContainText("1 open application, 2 in all. See the applications");
    await axe(page);
  });

  test("S1, assigned, sees the workspace and opens it; staff cannot add a customer", async ({ page }) => {
    await loginWithMfa(page, s1);
    await open(page, `/clients/${clientId}/grants/customers`);
    await expect(page.getByRole("link", { name: "Add customer" })).toHaveCount(0);
    // Task 23b (R1): only the counts of the workspaces assigned to S1
    const mine = page.getByRole("table", { name: "Grant customers" }).getByRole("row").filter({ has: page.getByRole("rowheader", { name: COMPANY }) });
    await expect(mine).toContainText("1 open application");
    await expect(page.getByText("Other Co (synthetic)")).toHaveCount(0);
    await page.getByRole("table", { name: "Grant customers" }).getByRole("link", { name: COMPANY, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${workspacePath}$`));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(COMPANY);
    await hydrated(page);
    await axe(page);
    const response = await page.goto(`/clients/${clientId}/grants/customers/new`);
    expect(response?.status()).toBe(404);
  });

  test("S2, not assigned, sees no workspace, and its address is the house 404", async ({ page }) => {
    await loginWithMfa(page, s2);
    await open(page, `/clients/${clientId}/grants/customers`);
    await expect(page.getByText("No grant workspace is assigned to you yet")).toBeVisible();
    await expect(page.getByText(COMPANY)).toHaveCount(0);
    await axe(page);
    const response = await page.goto(workspacePath);
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1, name: "We could not find that page" })).toBeVisible();
    await expect(page.getByText(COMPANY)).toHaveCount(0);
  });
});
