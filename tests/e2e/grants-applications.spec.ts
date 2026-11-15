import { expect, type Page, test } from "@playwright/test";
import { dateWords } from "@/lib/grants/time";
import { addDays, localDate } from "@/lib/time";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp, superuser } from "./users";

// The application page, a customer's Applications and Find grants (grant intelligence Task 23a, spec §7.1, §9.4, §9.5, §10; R1, R2, R3, F4;
// rulings T20-d, T23-a). This spec's owner, S (staff, assigned to Juniper's workspace) and S2 (staff, assigned to none) join the suite's
// single agency. Juniper's confirmed facts: an LLC in Texas. Two grants: a synthetic Grants.gov record seeded as the seed scripts write it
// (app.grants_seed on for their own transaction), test data that never shows as Open (F4); and a staff-entered grant of the agency, approved
// and so verified, whose only open question is that its rules are not reviewed yet. S runs Find grants: the staff grant is under "No known
// disqualifier; rules not reviewed yet", the test record under "Source out of date"; Save starts each one's application (stored only then).
// Applications lists both; the staff grant's page shows its three results, its findings with the next step, its history, and Withdraw asks
// for a note. When the test record's close date passes, its application shows "Closed on <date>: the deadline has passed", keeps its
// decision and still offers Withdraw. S2 gets the house 404. Every page passes axe; screenshots go to the plan's own folder (git-ignored,
// never staged). Cleanup deletes the applications on these records first (ruling T20-d), then the client, then the records.
const ownerEmail = "e2e-grant-apps-owner@example.com";
const staffEmail = "e2e-grant-apps-staff@example.com";
const s2Email = "e2e-grant-apps-s2@example.com";
const CLIENT = "E2E Grant Applications";
const JUNIPER = "Juniper Tools Co (synthetic)";
const FIXTURE = "Juniper Equipment Grant (synthetic e2e applications)";
const STAFF = "Juniper Workforce Grant (synthetic e2e applications)";
const TEST_DATA = "Test data: not a real funding opportunity";
const NOTE = "The customer chose a state program instead (synthetic).";
const SHOTS = ".superpowers/sdd/2026-11-13-grant-intelligence/screens";
const today = localDate(new Date(), "America/New_York");
const closes = addDays(today, 45);
let owner: Credentials;
let staff: Credentials;
let s2: Credentials;
let clientId = 0;
let workspaceId = 0;
let wsBase = "";
let staffAppId = 0;
let fixtureAppId = 0;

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

const fixture = (o: Record<string, unknown>) =>
  JSON.stringify({ source_key: "grants_gov", source_id: "e2e-apps-fixture", data_origin: "fixture", retrieved_from: "tests/e2e/grants-applications.spec.ts", ...o }).replaceAll("'", "''");
const seed = (o: Record<string, unknown>) => superuser(`do $$ begin perform set_config('app.grants_seed', 'on', true); perform public.grant_opportunity_upsert('${fixture(o)}'::jsonb); end $$`);
const application = (title: string) =>
  localQuery<{ id: number; stage: string; d: string | null; task: number | null }>(`select a.id, a.stage, a.eligibility_decision as d, a.missing_task_id as task from grant_applications a
    join grant_opportunities o on o.id = a.opportunity_id where a.workspace_id = ${workspaceId} and o.title = '${title}'`)[0];
const row = (page: Page, title: string) => page.getByRole("main").getByRole("row").filter({ has: page.getByRole("link", { name: title, exact: true }) });

async function removeAll() {
  const mine = `select id from public.grant_opportunities where source_id like 'e2e-apps-%'`;
  superuser(`delete from public.grant_applications where opportunity_id in (${mine})`);
  await deleteClientsNamed(CLIENT);
  superuser(`delete from public.grant_opportunities where id in (${mine})`);
}

test.describe.serial("grant applications", () => {
  test.beforeAll(async () => {
    await removeAll(); // left by an interrupted run
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
    staff = await signedUp(staffEmail, { role: "staff", clientIds: [clientId] });
    s2 = await signedUp(s2Email, { role: "staff", clientIds: [clientId] });
    const [made] = localQuery<{ id: number }>(`
      with k as (insert into companies (client_id, name) values (${clientId}, '${JUNIPER}') returning client_id, id),
      c as (insert into contacts (client_id, company_id, first_name, last_name) select client_id, id, 'June', 'Synthetic' from k returning client_id, company_id, id)
      insert into grant_workspaces (client_id, company_id, primary_contact_id, created_by)
      select client_id, company_id, id, (select id from auth.users where email = '${ownerEmail}') from c returning id`);
    workspaceId = made!.id;
    wsBase = `/clients/${clientId}/grants/customers/${workspaceId}`;
    superuser(`insert into grant_workspace_staff (client_id, workspace_id, user_id) select ${clientId}, ${workspaceId}, id from auth.users where email = '${staffEmail}'`);
    superuser(`insert into grant_facts (client_id, workspace_id, field_key, claim, value, source, state, confirmed_by, confirmed_at, confirm_note)
      select ${clientId}, ${workspaceId}, f.k, f.claim, f.v::jsonb, 'staff_entry', 'confirmed', u.id, now(), 'Checked against the state filing (synthetic)'
      from auth.users u, (values ('entity_type', 'An LLC', '"llc"'), ('state', 'Based in Texas', '"TX"')) f (k, claim, v)
      where u.email = '${ownerEmail}'`);
    seed({ source_status: "posted", title: FIXTURE, funder_name: "Department of Synthetic Tools", official_url: "https://grants.gov/search-results-detail/e2e-apps-fixture",
      instruments: ["grant"], applicant_codes: ["22", "23"], close_date: closes });
    // a staff-entered grant of the agency, approved on its official page: verified until its re-check (as grant_opportunity_review leaves it)
    const staffGrant = JSON.stringify({ title: STAFF, funder_name: "Synthetic Workforce Foundation", official_url: "https://example.org/grants/e2e-apps-workforce",
      instruments: ["grant"], source_status: "open", close_date: closes }).replaceAll("'", "''");
    superuser(`do $$ declare v public.grant_opportunities; begin
      v := private.grant_opportunity_new('${staffGrant}'::jsonb);
      v.source_key := 'staff'; v.source_id := 'e2e-apps-staff'; v.owner_agency_id := (select agency_id from public.clients where id = ${clientId});
      v.data_origin := 'live'; v.retrieved_from := 'https://example.org'; v.review_state := 'approved'; v.reviewed_at := now();
      v.review_note := 'Checked the official page (synthetic).'; v.recheck_due := now() + interval '30 days'; v.last_verified_at := now();
      v.content_hash := private.grant_opportunity_hash(v);
      perform private.grant_opportunity_insert(v);
    end $$`);
  });
  test.afterAll(async () => {
    await removeAll();
    for (const email of [s2Email, staffEmail, ownerEmail]) await deleteUserByEmail(email);
  });

  test("Find grants groups the grants by decision and reason, shows test data as test data, and Save starts an application", async ({ page }) => {
    await loginWithMfa(page, staff);
    await open(page, wsBase);
    await page.getByRole("navigation", { name: "Workspace pages" }).getByRole("link", { name: "Find grants" }).click();
    await expect(page).toHaveURL(new RegExp(`${wsBase}/find$`));
    await hydrated(page);
    await axe(page);
    expect(application(STAFF)).toBeUndefined();
    await page.getByRole("button", { name: "Check all open and upcoming grants" }).click();
    await expect(page).toHaveURL(new RegExp(`${wsBase}/find\\?check=1$`));
    await hydrated(page);
    const main = page.getByRole("main");
    await expect(main.getByRole("status").filter({ hasText: /eligible, \d+ to verify, \d+ ineligible/ })).toBeVisible();

    const unreviewed = main.getByRole("region", { name: /^No known disqualifier; rules not reviewed yet \(\d+\)$/ });
    const staffRow = unreviewed.getByRole("row").filter({ has: page.getByRole("link", { name: STAFF, exact: true }) });
    await expect(staffRow.locator("[data-slot=grant-status]")).toHaveText("Open");
    const stale = main.getByRole("region", { name: /^Source out of date \(\d+\)$/ });
    const fixtureRow = stale.getByRole("row").filter({ has: page.getByRole("link", { name: FIXTURE, exact: true }) });
    // F4: test data is test data in the groups too, never Open or verified
    await expect(fixtureRow.locator("[data-slot=grant-status]")).toHaveText(TEST_DATA);
    expect(await fixtureRow.locator("[data-slot=grant-status]").innerText()).not.toMatch(/\bopen\b|\bverified\b/i);
    await expect(row(page, FIXTURE)).toHaveCount(1); // listed once
    expect(application(STAFF)).toBeUndefined(); // the check stores nothing
    await axe(page);
    await shots(page, "find-grants");

    await staffRow.getByRole("button", { name: `Save ${STAFF}` }).click();
    const opened = staffRow.getByRole("link", { name: `Open the application: ${STAFF}` });
    await expect(opened).toBeFocused();
    staffAppId = application(STAFF)!.id;
    await expect(opened).toHaveAttribute("href", `/clients/${clientId}/grants/applications/${staffAppId}`);
    expect(application(STAFF)).toMatchObject({ stage: "client_information_needed", d: "needs_verification" });
    await fixtureRow.getByRole("button", { name: `Save ${FIXTURE}` }).click();
    await expect(fixtureRow.getByRole("link", { name: `Open the application: ${FIXTURE}` })).toBeVisible();
    fixtureAppId = application(FIXTURE)!.id;
    await axe(page);
  });

  test("Applications lists the customer's applications; the application page shows the three results, the findings and the history", async ({ page }) => {
    await loginWithMfa(page, staff);
    await open(page, `${wsBase}/applications`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(JUNIPER);
    const list = page.getByRole("table", { name: "Applications" });
    await expect(list.getByRole("row").filter({ hasText: STAFF })).toContainText("Needs verification");
    await expect(list.getByRole("row").filter({ hasText: FIXTURE }).locator("[data-slot=grant-status]")).toHaveText(TEST_DATA);
    await axe(page);
    await shots(page, "applications");

    await list.getByRole("link", { name: STAFF }).click();
    await expect(page).toHaveURL(new RegExp(`/grants/applications/${staffAppId}$`));
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(STAFF);
    const results = page.getByRole("region", { name: "Status, decision and preparation time" });
    // R3: three separate results, each with its words
    await expect(results.locator("[data-slot=grant-status]")).toHaveText("Open");
    await expect(results.getByRole("definition").nth(1)).toContainText("Needs verification");
    await expect(results.getByRole("list", { name: "Why it needs verification" })).toHaveText("No known disqualifier; rules not reviewed yet");
    await expect(results.getByRole("definition").nth(2)).toContainText("On track");
    await expect(results.getByRole("definition").nth(2)).toContainText(/\d+ days left; this application usually needs 21/);
    await expect(results).toContainText("A task to get the missing information is open on June Synthetic.");
    const findings = page.getByRole("table", { name: "Findings" });
    const review = findings.getByRole("row").filter({ hasText: "The full eligibility rules of this grant have not been reviewed yet" });
    await expect(review.getByRole("link", { name: "Review the official requirements" })).toHaveAttribute("href", new RegExp(`/grants/\\d+/requirements$`));
    const history = page.getByRole("region", { name: "History" });
    await expect(history).toContainText("Discovered to Eligibility review: Application started");
    await expect(history).toContainText("Checked: Needs verification (run by a person)");
    await axe(page);
    await shots(page, "application");
  });

  test("Withdraw asks for a note, then ends the application and completes its missing-information task", async ({ page }) => {
    await loginWithMfa(page, staff);
    await open(page, `/clients/${clientId}/grants/applications/${staffAppId}`);
    const results = page.getByRole("region", { name: "Status, decision and preparation time" });
    await results.getByRole("button", { name: "Withdraw", exact: true }).click();
    const note = results.getByLabel("Why is the customer withdrawing? (required)");
    await expect(note).toBeFocused();
    await results.getByRole("button", { name: "Withdraw the application" }).click();
    await expect(note).toHaveAccessibleDescription(/Say why the customer is withdrawing/);
    await expect(note).toBeFocused();
    expect(application(STAFF)!.stage).toBe("client_information_needed");
    await axe(page);
    await note.fill(NOTE);
    await results.getByRole("button", { name: "Withdraw the application" }).click();
    const ended = results.getByText(`Withdrawn on`);
    await expect(ended).toContainText(NOTE);
    await expect(ended).toBeFocused();
    await expect(page.getByRole("button", { name: "Withdraw", exact: true })).toHaveCount(0);
    const app = application(STAFF)!;
    expect(app.stage).toBe("withdrawn");
    expect(localQuery<{ done: boolean }>(`select done_at is not null as done from tasks where id = ${app.task}`)[0]!.done).toBe(true);
    await expect(page.getByRole("region", { name: "History" })).toContainText(`Client information needed to Withdrawn: ${NOTE}`);
    await axe(page);
  });

  test("a grant whose close date passed shows Closed on its date, keeps its decision and still offers Withdraw", async ({ page }) => {
    const closedOn = addDays(today, -3);
    seed({ close_date: closedOn });
    await loginWithMfa(page, staff);
    await open(page, `/clients/${clientId}/grants/applications/${fixtureAppId}`);
    const results = page.getByRole("region", { name: "Status, decision and preparation time" });
    await expect(results).toContainText(`Closed on ${dateWords(closedOn)}: the deadline has passed`);
    await expect(results.locator("[data-slot=grant-status]")).toHaveText(TEST_DATA);
    await expect(results.getByRole("definition").nth(1)).toContainText("Needs verification");
    await expect(results.getByRole("definition").nth(2)).toContainText("Deadline passed");
    await expect(results.getByRole("button", { name: "Withdraw", exact: true })).toBeVisible();
    expect(application(FIXTURE)!.d).toBe("needs_verification");
    await axe(page);
    await shots(page, "application-closed");
  });

  test("S2, not assigned, gets the house 404 for the application, the list and Find grants", async ({ page }) => {
    await loginWithMfa(page, s2);
    for (const path of [`/clients/${clientId}/grants/applications/${fixtureAppId}`, `${wsBase}/applications`, `${wsBase}/find?check=1`]) {
      const response = await page.goto(path);
      expect(response?.status()).toBe(404);
      await expect(page.getByRole("heading", { level: 1, name: "We could not find that page" })).toBeVisible();
      await expect(page.getByText(FIXTURE)).toHaveCount(0);
    }
  });
});
