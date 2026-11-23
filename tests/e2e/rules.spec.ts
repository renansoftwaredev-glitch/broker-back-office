import { expect, type Page, test } from "@playwright/test";
import { axe, type Credentials, expand, hydrated, localQuery, loginWithMfa } from "./helpers";
import { createClientAsAdmin, createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp } from "./users";

// State rules, registrations and the incident register (Funding Task 17). This spec's own owner, admin and staff member (each with a TOTP
// factor of their own) join the suite's single agency; the owner has a funding client. State rules and incidents belong to the agency, so
// the spec removes those of the ordinary (non-demo) agency before and after it runs. Registrations only record; nothing is refused for one
// that is missing (FR36).
const ownerEmail = "e2e-rules-owner@example.com";
const adminEmail = "e2e-rules-admin@example.com";
const staffEmail = "e2e-rules-staff@example.com";
const CLIENT = "E2E Rules";
const PLAIN = "E2E Rules Plain";
let owner: Credentials;
let admin: Credentials;
let staff: Credentials;
let clientId = 0;
let plainId = 0;

const clearAgencyRecords = () =>
  localQuery(
    "with r as (delete from public.state_rules s using public.agencies a where a.id = s.agency_id and not a.is_demo returning s.id), " +
      "i as (delete from public.security_incidents s using public.agencies a where a.id = s.agency_id and not a.is_demo returning s.id) " +
      "select (select count(*) from r) + (select count(*) from i) as removed",
  );

// the agency's menu (Task 96: HQ in its first group, State rules and Incidents under Records and compliance)
const agencyNav = (page: Page) => page.getByRole("navigation", { name: "Main" });

test.describe.serial("state rules, registrations and incidents", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    await deleteClientsNamed(PLAIN);
    clearAgencyRecords();
    owner = await signedUp(ownerEmail, { role: "owner" });
    admin = await signedUp(adminEmail, { role: "admin" });
    staff = await signedUp(staffEmail, { role: "staff" });
    clientId = await createPackClient(owner, CLIENT, "funding");
    plainId = await createClientAsAdmin(PLAIN);
  });
  test.afterAll(async () => {
    clearAgencyRecords();
    await deleteClientsNamed(CLIENT);
    await deleteClientsNamed(PLAIN);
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
    await expect(page.locator("main").getByRole("status")).toHaveText("11 added; 0 already loaded, left as they are.");

    // Task 98-4d: one row per rule (state, law, brokers register, offers covered, last verified); the state's name opens the rest of it
    const rules = page.getByRole("table", { name: "State rules" });
    const ruleRow = (state: string) => rules.getByRole("row").filter({ has: page.getByRole("rowheader", { name: state }) });
    await expect(rules.getByRole("columnheader")).toHaveText(["State", "Law", "Brokers register", "Offers covered", "Last verified"]);
    await expect(ruleRow("California")).toContainText("$500,000 or less");
    await expect(ruleRow("California")).toContainText("Fin. Code 22800-22806 (SB 1235)");
    await expect(ruleRow("California")).toContainText("Oct 8, 2026");
    const california = page.getByRole("region", { name: "California" });
    await expect(california).toHaveCount(0); // closed until asked
    await hydrated(page);
    const open = rules.getByRole("button", { name: "California", exact: true });
    await open.click();
    await expect(open).toHaveAttribute("aria-expanded", "true");
    await expect(california).toContainText("Last verified Oct 8, 2026");
    await expect(california.getByRole("link", { name: "dfpi.ca.gov" })).toHaveAttribute(
      "href",
      "https://dfpi.ca.gov/regulated-industries/california-financing-law/about-california-financing-law/california-financing-law-commercial-financing-disclosures/",
    );
    await expect(ruleRow("Texas")).toContainText("Less than $1,000,000");
    await expect(ruleRow("Louisiana")).toContainText("No dollar cap");
    // facts with their source, never a warning (FR36)
    await expect(page.locator("main").getByRole("alert")).toHaveCount(0);
    await axe(page);

    // a rule edited since (as counsel might) survives a second load: only missing rules are added, matched by state
    localQuery("update public.state_rules set law = 'Fin. Code 22800-22806, as counsel reads it' where state = 'CA' returning id");
    await hydrated(page);
    await page.getByRole("button", { name: "Load the rules from the research" }).click();
    await expect(page.locator("main").getByRole("status")).toHaveText("0 added; 11 already loaded, left as they are.");
    await expect(rules.getByRole("rowheader")).toHaveCount(11);
    await expect(ruleRow("California")).toContainText("Fin. Code 22800-22806, as counsel reads it");
    // Texas's transaction-file rule is outside the research's summary table, so the row says so instead of a number
    await rules.getByRole("button", { name: "Texas", exact: true }).click();
    await expect(page.getByRole("region", { name: "Texas" }).locator("dt", { hasText: "Disclosures kept" }).locator("+ dd")).toHaveText("Not in the summary table");
  });

  test("an owner adds a Missouri broker registration with its bond", async ({ page }) => {
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/settings/locations`);
    await hydrated(page);
    await page.getByRole("navigation", { name: "Settings pages" }).getByRole("link", { name: "State registrations", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/settings/registrations$`));
    await expect(page.getByText("No registrations recorded yet.")).toBeVisible();
    await hydrated(page);

    const add = await expand(page, "Add a registration");
    await add.getByLabel("State").selectOption({ label: "Missouri" });
    await add.getByLabel("Kind").selectOption({ label: "Commercial financing broker" });
    await add.getByLabel("Registration number").fill("MO-12345");
    await add.getByLabel("Status").selectOption({ label: "Active" });
    // C591 fix round 1 (correctness M5): the renewal and the bond's end count from today, so the dates never pass
    const ahead = (days: number) => new Date(Date.now() + days * 86_400_000);
    const iso = (d: Date) => d.toISOString().slice(0, 10);
    const words = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
    const renews = ahead(70);
    const bond = ahead(220);
    await add.getByLabel("Renews on").fill(iso(renews));
    await add.getByLabel("Bond amount").fill("10000");
    await add.getByLabel("Bond expires on").fill(iso(bond));
    await add.getByRole("button", { name: "Add registration" }).click();
    await expect(add.getByRole("status")).toHaveText("Added the Missouri registration.");

    const missouri = page.getByRole("region", { name: "Missouri: Commercial financing broker" });
    await expect(missouri).toContainText("MO-12345");
    await expect(missouri).toContainText("Active");
    await expect(missouri).toContainText(words(renews));
    await expect(missouri).toContainText("$10,000.00");
    await expect(missouri).toContainText(words(bond));
    await axe(page);

    // a second registration of the same kind in the same state is refused in words
    await add.getByLabel("State").selectOption({ label: "Missouri" });
    await add.getByLabel("Kind").selectOption({ label: "Commercial financing broker" });
    await add.getByRole("button", { name: "Add registration" }).click();
    await expect(add.getByRole("alert")).toHaveText("That already exists.");
  });

  test("a client on another pack has no Registrations tab and is told it is only for funding clients at its address (FR7)", async ({ page }) => {
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${plainId}/settings/locations`);
    const tabs = page.getByRole("navigation", { name: "Settings pages" });
    await expect(tabs.getByRole("link", { name: "Access", exact: true })).toBeVisible(); // the page loaded, for an owner
    await expect(tabs.getByRole("link", { name: "State registrations", exact: true })).toHaveCount(0);
    // Task 98-4e: the address says why it is empty, instead of a bare 404
    const response = await page.goto(`/clients/${plainId}/settings/registrations`);
    expect(response?.status()).toBe(200);
    await expect(page.getByText("Only for funding clients", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Back to Settings" })).toHaveAttribute("href", `/clients/${plainId}/settings`);
  });

  test("an owner records an incident and sees each notice clock with its basis", async ({ page }) => {
    await loginWithMfa(page, owner);
    await page.goto("/hq");
    await hydrated(page);
    await agencyNav(page).getByRole("link", { name: "Incidents", exact: true }).click();
    await expect(page).toHaveURL(/\/agency\/incidents$/);
    await expect(page.getByRole("heading", { level: 1, name: "Incidents" })).toBeVisible();
    await hydrated(page);

    // Task 98-1 fix I-4: the header's one button opens the form and puts the focus in its first field
    const record = page.getByRole("button", { name: "Record an incident" });
    await expect(record).toHaveCount(1);
    await record.click();
    await expect(record).toHaveAttribute("aria-expanded", "true");
    const form = page.locator("#record-incident");
    await expect(form.getByLabel("Discovered on")).toBeFocused();
    await expect(form.getByLabel("Discovered on")).toHaveValue(""); // required, and never filled in for the user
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
    await expect(clocks.getByRole("columnheader", { name: "Due (30 days after discovery)" })).toBeVisible();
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
    await expect(page.getByRole("heading", { level: 1, name: "We could not find that page" })).toBeVisible();
  });

  test("an admin sees State rules but no Incidents item", async ({ page }) => {
    await loginWithMfa(page, admin);
    await page.goto("/hq");
    await expect(agencyNav(page).getByRole("link", { name: "State rules", exact: true })).toBeVisible();
    await expect(agencyNav(page).getByRole("link", { name: "Incidents", exact: true })).toHaveCount(0);
    const response = await page.goto("/agency/incidents");
    expect(response?.status()).toBe(404);
    await page.goto("/agency/state-rules");
    await expect(page.getByRole("table", { name: "State rules" }).getByRole("row").filter({ hasText: "California" })).toContainText("$500,000 or less"); // an admin reads the loaded rules
  });
});
