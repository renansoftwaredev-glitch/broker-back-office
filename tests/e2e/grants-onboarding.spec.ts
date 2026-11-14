import { expect, type Page, test } from "@playwright/test";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp } from "./users";

// Onboarding and the evidence library (grant intelligence Task 10, spec §9.2, §9.3, §10). This spec's own owner and one staff member S1
// (each with a TOTP factor of their own) join the suite's single agency; S1 is assigned to this spec's funding client and to the grant
// workspace of the synthetic company "Onboard Co (synthetic)", made here as the superuser (Task 9's spec covers Add customer). S1, staff,
// enters the facts (spec §8: the workspace's staff enter, confirm, correct and reject them). Step 1's answers are kept after leaving;
// Confirmed without a note is refused at its field; with a note the fact shows Confirmed in Evidence with the note. In Evidence, confirm,
// correct and reject each keep the keyboard focus on the fact (never the page body) and keep every version. Both pages pass axe; their
// screenshots go to the plan's own folder (git-ignored, never staged).
const ownerEmail = "e2e-grant-onboarding-owner@example.com";
const s1Email = "e2e-grant-onboarding-s1@example.com";
const CLIENT = "E2E Grant Onboarding";
const COMPANY = "Onboard Co (synthetic)";
const SHOTS = ".superpowers/sdd/2026-11-13-grant-intelligence/screens";
let s1: Credentials;
let base = "";

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}

async function shots(page: Page, name: string) {
  const style = "nextjs-portal { display: none !important; }";
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style });
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${SHOTS}/${name}-phone.png`, fullPage: true, animations: "disabled", style });
  if (size) await page.setViewportSize(size);
}

// The focused element is a fact's row (never the body), in the given part of the page, about `title`.
async function focusedFact(page: Page, part: string | RegExp, title: string) {
  const focused = page.locator(":focus");
  await expect(focused).toHaveAttribute("id", /^fact-\d+$/);
  await expect(focused.getByRole("heading", { name: title, exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: part }).locator(":focus")).toHaveCount(1);
}

const row = (page: Page, part: string | RegExp, title: string) =>
  page.getByRole("region", { name: part }).getByRole("listitem").filter({ has: page.getByRole("heading", { name: title, exact: true }) });

test.describe.serial("grant onboarding and evidence", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    const owner = await signedUp(ownerEmail, { role: "owner" });
    const clientId = await createPackClient(owner, CLIENT, "funding");
    s1 = await signedUp(s1Email, { role: "staff", clientIds: [clientId] });
    const [workspace] = localQuery<{ id: number }>(`
      with co as (insert into companies (client_id, name) values (${clientId}, '${COMPANY}') returning client_id, id),
      person as (insert into contacts (client_id, company_id, first_name, last_name) select client_id, id, 'Ona', 'Synthetic' from co returning client_id, company_id, id),
      w as (insert into grant_workspaces (client_id, company_id, primary_contact_id, created_by)
            select client_id, company_id, id, (select id from auth.users where email = '${ownerEmail}') from person returning client_id, id)
      insert into grant_workspace_staff (client_id, workspace_id, user_id, assigned_by)
      select client_id, id, (select id from auth.users where email = '${s1Email}'), (select id from auth.users where email = '${ownerEmail}') from w
      returning workspace_id as id`);
    base = `/clients/${clientId}/grants/customers/${workspace!.id}`;
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT); // its company, contact, workspace and facts with it
    for (const email of [s1Email, ownerEmail]) await deleteUserByEmail(email);
  });

  test("S1 fills step 1, leaves, and comes back to the answers kept", async ({ page }) => {
    await loginWithMfa(page, s1);
    await open(page, `${base}/onboarding/organization`);
    await expect(page.getByRole("heading", { level: 2, name: "Step 1 of 5: Organization" })).toBeVisible();
    const steps = page.getByRole("navigation", { name: "Onboarding steps" });
    await expect(steps.getByRole("link")).toHaveText([/Organization/, /Financial and operational/, /Funding goals/, /Eligibility and capacity/, /Documents/]);
    await expect(steps.getByRole("link", { name: /Organization/ })).toHaveAttribute("aria-current", "step");
    await expect(steps.getByRole("link", { name: /Documents/ })).toHaveAttribute("href", `${base}/documents`);
    await axe(page);
    await shots(page, "onboarding");

    await page.getByLabel("Legal name", { exact: true }).fill("Onboard Co (synthetic) LLC");
    await page.getByLabel("Type of organization", { exact: true }).selectOption("llc");
    await page.getByLabel("State", { exact: true }).selectOption("TX");
    await page.getByLabel("City", { exact: true }).fill("Austin");
    await page.getByLabel("Service area", { exact: true }).fill("TX, OK");
    await page.getByLabel("NAICS code", { exact: true }).fill("541511");
    await page.getByLabel("Founded on", { exact: true }).fill("2019-03-01");
    await page.getByRole("button", { name: "Save and continue" }).click();
    await expect(page).toHaveURL(new RegExp(`${base}/onboarding/financial$`));
    await expect(page.getByRole("heading", { level: 2, name: "Step 2 of 5: Financial and operational" })).toBeVisible();

    await page.getByRole("navigation", { name: "Workspace pages" }).getByRole("link", { name: "Overview" }).click();
    await expect(page.getByRole("region", { name: "Needed for eligibility checks" })).toContainText("0 of 6 confirmed, 3 entered but not confirmed");
    await page.getByRole("navigation", { name: "Workspace pages" }).getByRole("link", { name: "Onboarding" }).click();
    await expect(page).toHaveURL(new RegExp(`${base}/onboarding/organization$`));
    await hydrated(page);
    await expect(page.getByLabel("Legal name", { exact: true })).toHaveValue("Onboard Co (synthetic) LLC");
    await expect(page.getByLabel("Type of organization", { exact: true })).toHaveValue("llc");
    await expect(page.getByLabel("State", { exact: true })).toHaveValue("TX");
    await expect(page.getByLabel("Service area", { exact: true })).toHaveValue("TX, OK");
    await expect(page.getByLabel("Founded on", { exact: true })).toHaveValue("2019-03-01");
    await expect(page.getByLabel("Website", { exact: true })).toHaveValue("");
  });

  test("Confirmed without a note is refused at its field; with a note, Evidence shows it Confirmed with the note", async ({ page }) => {
    await loginWithMfa(page, s1);
    await open(page, `${base}/onboarding/organization`);
    await page.getByRole("checkbox", { name: "Confirmed: Legal name" }).check();
    await page.getByRole("button", { name: "Save and continue" }).click();
    const note = page.getByLabel("How you checked it: Legal name");
    await expect(note).toHaveAttribute("aria-invalid", "true");
    await expect(note).toBeFocused();
    await expect(page.getByText("Say how you checked it, such as against the 2025 tax return")).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`${base}/onboarding/organization$`));
    await axe(page);

    await note.fill("Checked against the articles of organization (synthetic)");
    // T10-g: a changed answer, not ticked, replaces the saved one and stays unconfirmed (no note asked)
    await page.getByLabel("Founded on", { exact: true }).fill("2019-03-02");
    await expect(page.getByLabel("How you checked it: Founded on")).toHaveCount(0);
    await page.getByRole("button", { name: "Save and continue" }).click();
    await expect(page).toHaveURL(new RegExp(`${base}/onboarding/financial$`));

    await page.getByRole("navigation", { name: "Workspace pages" }).getByRole("link", { name: "Evidence" }).click();
    await expect(page).toHaveURL(new RegExp(`${base}/evidence$`));
    await hydrated(page);
    const legal = row(page, /^Confirmed/, "Legal name");
    await expect(legal).toContainText("Onboard Co (synthetic) LLC");
    await expect(legal).toContainText("Confirmed");
    await expect(legal).toContainText("Checked against the articles of organization (synthetic)");
    await expect(legal).toContainText(s1Email);
    await expect(row(page, /^To confirm/, "State")).toContainText("Entered by staff");
    const founded = row(page, /^To confirm/, "Founded on");
    await expect(founded).toContainText("2019-03-02");
    await expect(founded).toContainText("Not confirmed");
    await expect(founded).toContainText(`Edited by ${s1Email}`);
    await axe(page);
    await shots(page, "evidence");
  });

  test("in Evidence, confirm, correct and reject keep the focus on the fact and keep every version", async ({ page }) => {
    await loginWithMfa(page, s1);
    await open(page, `${base}/evidence`);

    await row(page, /^To confirm/, "State").getByRole("button", { name: "Confirm: State" }).click();
    await page.getByLabel("How you checked it: State").fill("The state registry (synthetic)");
    await page.getByRole("button", { name: "Confirm fact: State" }).click();
    await focusedFact(page, /^Confirmed/, "State");
    await expect(row(page, /^Confirmed/, "State")).toContainText("The state registry (synthetic)");

    await row(page, /^To confirm/, "City").getByRole("button", { name: "Edit: City" }).click();
    await page.getByLabel("City", { exact: true }).fill("Dallas");
    await page.getByLabel("How you checked it: City").fill("The lease (synthetic)");
    await page.getByRole("button", { name: "Save edit: City" }).click();
    await focusedFact(page, /^Confirmed/, "City");
    await expect(row(page, /^Confirmed/, "City")).toContainText("Dallas");

    await row(page, /^To confirm/, "NAICS code").getByRole("button", { name: "Reject: NAICS code" }).click();
    await page.getByRole("button", { name: "Reject fact: NAICS code" }).click();
    await focusedFact(page, /^History/, "NAICS code");
    const history = page.getByRole("region", { name: /^History/ });
    await expect(row(page, /^History/, "NAICS code")).toContainText("Rejected");
    await expect(row(page, /^History/, "City")).toContainText("Austin");
    await expect(row(page, /^History/, "City")).toContainText("Replaced");
    await expect(row(page, /^History/, "Founded on")).toContainText("2019-03-01");
    await expect(history.getByRole("listitem")).toHaveCount(3);
    await axe(page);
    await shots(page, "evidence-history");
  });
});
