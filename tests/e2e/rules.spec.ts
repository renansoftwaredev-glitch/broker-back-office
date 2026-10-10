import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { type Credentials, expand, hydrated, localQuery, loginWithMfa } from "./helpers";
import { createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp } from "./users";

// State rules, registrations and the incident register (Funding Task 17). This spec's own owner, admin and staff member (each with a TOTP
// factor of their own) join the suite's single agency; the owner has a funding client. State rules and incidents belong to the agency, so
// the spec removes those of the ordinary (non-demo) agency before and after it runs. Registrations only record; nothing is refused for one
// that is missing (FR36).
const ownerEmail = "e2e-rules-owner@example.com";
const adminEmail = "e2e-rules-admin@example.com";
const staffEmail = "e2e-rules-staff@example.com";
const CLIENT = "E2E Rules";
let owner: Credentials;
let admin: Credentials;
let staff: Credentials;
let clientId = 0;

async function axe(page: Page) {
  const { violations } = await new AxeBuilder({ page }).exclude("nextjs-portal").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
}

async function member(email: string, role: "owner" | "admin" | "staff"): Promise<Credentials> {
  const made = await createMember(email, { role });
  return { email, password: made.password, totpSecret: await enrollTotp(email, made.password) };
}

const clearAgencyRecords = () =>
  localQuery(
    "with r as (delete from public.state_rules s using public.agencies a where a.id = s.agency_id and not a.is_demo returning s.id), " +
      "i as (delete from public.security_incidents s using public.agencies a where a.id = s.agency_id and not a.is_demo returning s.id) " +
      "select (select count(*) from r) + (select count(*) from i) as removed",
  );

const agencyNav = (page: Page) => page.getByRole("navigation", { name: "Main" }).getByRole("list", { name: "Agency" });

test.describe.serial("state rules, registrations and incidents", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    clearAgencyRecords();
    owner = await member(ownerEmail, "owner");
    admin = await member(adminEmail, "admin");
    staff = await member(staffEmail, "staff");
    clientId = await createPackClient(owner, CLIENT, "funding");
  });
  test.afterAll(async () => {
    clearAgencyRecords();
    await deleteClientsNamed(CLIENT);
    for (const email of [ownerEmail, adminEmail, staffEmail]) await deleteUserByEmail(email);
  });

  test("an owner loads the state rules from the research and sees CA with $500,000 and its source link", async ({ page }) => {
    await loginWithMfa(page, owner);
    await page.goto("/hq");
    await hydrated(page);
    await agencyNav(page).getByRole("link", { name: "State rules", exact: true }).click();
    await expect(page).toHaveURL(/\/agency\/state-rules$/);
    await expect(page.getByRole("heading", { level: 1, name: "State rules" })).toBeVisible();
    await expect(page.getByText("No state rules loaded yet.")).toBeVisible();
    await hydrated(page);
    await page.getByRole("button", { name: "Load the rules from the research" }).click();
    await expect(page.locator("main").getByRole("status")).toHaveText("Loaded 11 state rules from the research, 11 of them new.");

    const california = page.getByRole("region", { name: "California" });
    await expect(california).toContainText("$500,000 or less");
    await expect(california).toContainText("Fin. Code 22800-22806 (SB 1235)");
    await expect(california).toContainText("Last verified Oct 8, 2026");
    await expect(california.getByRole("link", { name: "dfpi.ca.gov" })).toHaveAttribute(
      "href",
      "https://dfpi.ca.gov/regulated-industries/california-financing-law/about-california-financing-law/california-financing-law-commercial-financing-disclosures/",
    );
    await expect(page.getByRole("region", { name: "Texas" })).toContainText("Less than $1,000,000");
    await expect(page.getByRole("region", { name: "Louisiana" })).toContainText("No dollar cap");
    // facts with their source, never a warning (FR36)
    await expect(page.locator("main").getByRole("alert")).toHaveCount(0);
    await axe(page);

    // loading again changes nothing new
    await hydrated(page);
    await page.getByRole("button", { name: "Load the rules from the research" }).click();
    await expect(page.locator("main").getByRole("status")).toHaveText("Loaded 11 state rules from the research, 0 of them new.");
    await expect(page.locator("main").getByRole("region")).toHaveCount(11);
  });

  test("an owner adds a Missouri broker registration with its bond", async ({ page }) => {
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/settings/locations`);
    await hydrated(page);
    await page.getByRole("navigation", { name: "Settings pages" }).getByRole("link", { name: "Registrations", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/settings/registrations$`));
    await expect(page.getByText("No registrations recorded yet.")).toBeVisible();
    await hydrated(page);

    const add = await expand(page, "Add a registration");
    await add.getByLabel("State").selectOption({ label: "Missouri" });
    await add.getByLabel("Kind").selectOption({ label: "Commercial financing broker" });
    await add.getByLabel("Registration number").fill("MO-12345");
    await add.getByLabel("Status").selectOption({ label: "Active" });
    await add.getByLabel("Renews on").fill("2027-01-31");
    await add.getByLabel("Bond amount").fill("10000");
    await add.getByLabel("Bond expires on").fill("2027-06-30");
    await add.getByRole("button", { name: "Add registration" }).click();
    await expect(add.getByRole("status")).toHaveText("Added the Missouri registration.");

    const missouri = page.getByRole("region", { name: "Missouri: Commercial financing broker" });
    await expect(missouri).toContainText("MO-12345");
    await expect(missouri).toContainText("Active");
    await expect(missouri).toContainText("Jan 31, 2027");
    await expect(missouri).toContainText("$10,000.00");
    await expect(missouri).toContainText("Jun 30, 2027");
    await axe(page);

    // a second registration of the same kind in the same state is refused in words
    await add.getByLabel("State").selectOption({ label: "Missouri" });
    await add.getByLabel("Kind").selectOption({ label: "Commercial financing broker" });
    await add.getByRole("button", { name: "Add registration" }).click();
    await expect(add.getByRole("alert")).toHaveText("That already exists.");
  });

  test("an owner records an incident and sees each notice clock with its basis", async ({ page }) => {
    await loginWithMfa(page, owner);
    await page.goto("/hq");
    await hydrated(page);
    await agencyNav(page).getByRole("link", { name: "Incidents", exact: true }).click();
    await expect(page).toHaveURL(/\/agency\/incidents$/);
    await expect(page.getByRole("heading", { level: 1, name: "Incidents" })).toBeVisible();
    await hydrated(page);

    const form = await expand(page, "Record an incident");
    await form.getByLabel("Discovered on").fill("2026-10-09");
    await form.getByLabel("What happened").fill("Laptop stolen; SSN 123-45-6789 was on it");
    await form.getByLabel("Consumers affected, by state").fill("TX 300, FL 2");
    await form.getByLabel("Registered with the Texas OCCC").check();
    await form.getByRole("button", { name: "Record incident" }).click();
    await expect(form.getByRole("alert")).toHaveText("Sensitive number: store it in the vault");

    await form.getByLabel("What happened").fill("A laptop holding bank statements was stolen from a car.");
    await form.getByRole("button", { name: "Record incident" }).click();
    await expect(form.getByRole("status")).toHaveText("Recorded the incident.");

    const incident = page.getByRole("region", { name: "Discovered Oct 9, 2026" });
    await expect(incident).toContainText("302 consumers: FL 2, TX 300");
    const clocks = incident.getByRole("table", { name: "Notices due" });
    await expect(clocks.getByRole("row")).toHaveCount(3); // the header, Florida and the Texas OCCC; 302 is under the FTC's 500
    await expect(clocks.getByRole("row", { name: /Florida/ })).toContainText("Nov 8, 2026");
    await expect(clocks.getByRole("row", { name: /Texas OCCC/ })).toContainText("Nov 8, 2026");
    await expect(clocks.getByRole("row", { name: /Texas OCCC/ })).toContainText("250");
    await axe(page);

    const edit = await expand(page, "Record notices sent");
    await edit.getByLabel("Florida notice sent on").fill("2026-10-20");
    await edit.getByRole("button", { name: "Save notices" }).click();
    await expect(edit.getByRole("status")).toHaveText("Saved the notices.");
    await expect(clocks.getByRole("row", { name: /Florida/ })).toContainText("Sent Oct 20, 2026");
    await expect(clocks.getByRole("row", { name: /Texas OCCC/ })).toContainText("Not sent");
  });

  test("staff see no Incidents item and get a 404 at its address", async ({ page }) => {
    await loginWithMfa(page, staff);
    await page.goto("/hq");
    await expect(agencyNav(page).getByRole("link", { name: "HQ", exact: true })).toBeVisible();
    await expect(agencyNav(page).getByRole("link", { name: "Incidents", exact: true })).toHaveCount(0);
    await expect(agencyNav(page).getByRole("link", { name: "State rules", exact: true })).toHaveCount(0);
    for (const path of ["/agency/incidents", "/agency/state-rules"]) {
      const response = await page.goto(path);
      expect(response?.status(), path).toBe(404);
    }
    await expect(page.getByText("This page could not be found.")).toBeVisible();
  });

  test("an admin sees State rules but no Incidents item", async ({ page }) => {
    await loginWithMfa(page, admin);
    await page.goto("/hq");
    await expect(agencyNav(page).getByRole("link", { name: "State rules", exact: true })).toBeVisible();
    await expect(agencyNav(page).getByRole("link", { name: "Incidents", exact: true })).toHaveCount(0);
    const response = await page.goto("/agency/incidents");
    expect(response?.status()).toBe(404);
    await page.goto("/agency/state-rules");
    await expect(page.getByRole("region", { name: "California" })).toContainText("$500,000 or less"); // an admin reads the loaded rules
  });
});
