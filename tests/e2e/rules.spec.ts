import { expect, test } from "@playwright/test";
import { axe, type Credentials, expand, hydrated, localQuery, loginWithMfa } from "./helpers";
import { createClientAsAdmin, createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp } from "./users";

// State rules, registrations and the incident register (Funding Task 17). This spec's own owner, admin and staff member (each with a TOTP
// factor of their own) join the suite's single agency; the owner has a funding client. State rules and incidents belong to the agency, so
// the spec removes those of the ordinary (non-demo) agency before and after it runs. Registrations only record; nothing is refused for one
// that is missing (FR36).
const ownerEmail = "e2e-rules-owner@example.com";
const CLIENT = "E2E Rules";
const PLAIN = "E2E Rules Plain";
let owner: Credentials;
let clientId = 0;
let plainId = 0;

const clearAgencyRecords = () =>
  localQuery(
    "with r as (delete from public.state_rules s using public.agencies a where a.id = s.agency_id and not a.is_demo returning s.id), " +
      "i as (delete from public.security_incidents s using public.agencies a where a.id = s.agency_id and not a.is_demo returning s.id) " +
      "select (select count(*) from r) + (select count(*) from i) as removed",
  );

test.describe.serial("registrations (broker P0 Task 7: no State rules or Incidents pages)", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    await deleteClientsNamed(PLAIN);
    clearAgencyRecords();
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
    plainId = await createClientAsAdmin(PLAIN);
  });
  test.afterAll(async () => {
    clearAgencyRecords();
    await deleteClientsNamed(CLIENT);
    await deleteClientsNamed(PLAIN);
    await deleteUserByEmail(ownerEmail);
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

});
