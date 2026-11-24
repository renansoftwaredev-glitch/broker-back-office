import { expect, type Locator, type Page, test } from "@playwright/test";
import { dateWords } from "@/lib/grants/time";
import { addDays, localDate } from "@/lib/time";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa, openMenu } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp, superuser } from "./users";

// The coverage report (grant intelligence Phase 3 Task 46, spec §12.5, §16.3; task-46-carries.md). This spec's owner and staff S (assigned to
// its client) join the suite's single agency, whose coverage states are set to Vermont for the run (none after: the default). Fixtures (superuser,
// as the writers leave them): a workforce training program staff checked on its official page two days ago and an owner approved (its state
// comes from its lead), a test-data record of the same kind in Vermont, one new lead, and a customer whose confirmed state is Vermont. No
// official source is registered for Vermont. S opens Coverage from the menu: one row per kind of program for Vermont, then May cover our
// services, the verified program counted with the day it was last seen, the test data in its own labelled row, the fixed sentence under the
// table, the applicant-type filter, and with no state named the customers' confirmed states (T46-b). The customer's Find page shows Vermont's
// level for each kind and the program's last-seen day. axe passes on both pages, desktop and phone.
const ownerEmail = "e2e-grant-coverage-owner@example.com";
const staffEmail = "e2e-grant-coverage-staff@example.com";
const CLIENT = "E2E Grant Coverage";
const COMPANY = "Maple Tool Works (synthetic)";
const PROGRAM = "Vermont Workforce Training Grant (synthetic e2e coverage)";
const TEST_PROGRAM = "Vermont Training Test Grant (synthetic e2e coverage)";
const LEAD = "Burlington Storefront Grant (synthetic e2e coverage)";
const OFFICIAL = "https://www.example.gov/e2e-coverage/workforce";
const KNOWN = "Known counts the sources we have listed. It says nothing about programs we have not found.";
const NO_SOURCE = "Not covered. No official source is registered for this state and kind of program.";
const KINDS = ["State program", "City or county program", "Economic development", "Workforce training", "Research and innovation", "Company program",
  "Industry group", "Foundation", "Other"];
const SHOTS = ".superpowers/sdd/2026-11-15-grant-intelligence-phase-3/screens"; // the ledger's design record: never staged
const TZ = "America/Chicago"; // createPackClient's zone
const today = localDate(new Date(), TZ);
const seenDay = addDays(today, -2);
const SEEN_AT = `${seenDay}T18:00:00Z`; // noon in Chicago
let owner: Credentials;
let staff: Credentials;
let clientId = 0;
let agencyId = 0;
let workspaceId = 0;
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
  await axe(page); // the stacked rows pass too
  if (size) await page.setViewportSize(size);
}

const kindRow = (table: Locator, kind: string, testData = false) =>
  testData
    ? table.getByRole("row").filter({ has: table.page().getByRole("rowheader").filter({ hasText: kind }).filter({ hasText: "Test data" }) })
    : table.getByRole("row").filter({ has: table.page().getByRole("rowheader").filter({ hasText: kind }) }).filter({ hasNotText: "Test data" });

async function removeAll() {
  superuser(`delete from public.grant_program_candidates where title like '%(synthetic e2e coverage)'`);
  superuser(`delete from public.grant_opportunities where title like '%(synthetic e2e coverage)'`);
  await deleteClientsNamed(CLIENT);
}

test.describe.serial("coverage report", () => {
  test.beforeAll(async () => {
    await removeAll(); // left by an interrupted run
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
    staff = await signedUp(staffEmail, { role: "staff", clientIds: [clientId] });
    base = `/clients/${clientId}/grants`;
    agencyId = localQuery<{ a: number }>(`select agency_id as a from clients where id = ${clientId}`)[0]!.a;
    superuser(`insert into grant_settings (agency_id, coverage_states) values (${agencyId}, '{VT}') on conflict (agency_id) do update set coverage_states = '{VT}'`);

    // the program: an approved staff grant (as grant_opportunity_review leaves it) with its details, staff's check and the lead it came from
    const program = JSON.stringify({ title: PROGRAM, funder_name: "Synthetic Vermont Labor Office", official_url: OFFICIAL, instruments: ["grant"], source_status: "open",
      close_date: addDays(today, 60), applicant_codes: ["23"] }).replaceAll("'", "''");
    superuser(`do $$ declare v public.grant_opportunities; begin
      v := private.grant_opportunity_new('${program}'::jsonb);
      v.source_key := 'staff'; v.source_id := 'e2e-coverage-program'; v.owner_agency_id := ${agencyId}; v.data_origin := 'live';
      v.retrieved_from := 'https://www.example.gov'; v.review_state := 'approved'; v.reviewed_at := now(); v.review_note := 'Checked the official page (synthetic).';
      v.recheck_due := '${SEEN_AT}'::timestamptz + interval '7 days'; v.last_verified_at := now(); -- approved today, seen two days ago
      v.content_hash := private.grant_opportunity_hash(v);
      perform private.grant_opportunity_insert(v);
    end $$`);
    superuser(`insert into public.grant_program_details (opportunity_id, coverage) select id, 'workforce_training' from grant_opportunities where source_id = 'e2e-coverage-program'`);
    superuser(`insert into public.grant_program_verifications (owner_agency_id, opportunity_id, status_set, evidence, for_profit_quote, verified_by, verified_at)
      select o.owner_agency_id, o.id, 'open', jsonb_build_array(jsonb_build_object('url', '${OFFICIAL}', 'quote', 'Applications are open until the close date (synthetic).',
        'seen_at', '${SEEN_AT}')), 'Small businesses may apply (synthetic).', u.id, '${SEEN_AT}'
      from grant_opportunities o, auth.users u where o.source_id = 'e2e-coverage-program' and u.email = '${staffEmail}'`);
    superuser(`insert into public.grant_program_candidates (owner_agency_id, title, jurisdiction, coverage, lead_url, lead_source, official_url, status, opportunity_id)
      select ${agencyId}, '${PROGRAM}', 'VT', 'workforce_training', 'https://news.example.org/e2e-coverage', 'news', '${OFFICIAL}', 'verified', id
      from grant_opportunities where source_id = 'e2e-coverage-program'`);
    // a lead still to check, and a test record of the same kind in Vermont (as the sync writes one from a mock)
    superuser(`insert into public.grant_program_candidates (owner_agency_id, title, jurisdiction, coverage, lead_url, lead_source)
      values (${agencyId}, '${LEAD}', 'VT', 'workforce_training', 'https://news.example.org/e2e-coverage-lead', 'news')`);
    const testRecord = JSON.stringify({ source_key: "grants_gov", source_id: "e2e-coverage-test", data_origin: "simulated", retrieved_from: "http://127.0.0.1:9", title: TEST_PROGRAM,
      funder_name: "Synthetic Training Office", official_url: "https://grants.gov/search-results-detail/e2e-coverage-test", instruments: ["grant"], source_status: "posted",
      close_date: addDays(today, 60), locations: ["VT"] }).replaceAll("'", "''");
    superuser(`do $$ declare v bigint; begin
      select id into v from public.grant_opportunity_upsert('${testRecord}'::jsonb);
      insert into public.grant_program_details (opportunity_id, coverage) values (v, 'workforce_training');
    end $$`);

    // the customer, based in Vermont (confirmed), whose workspace S reaches
    const [made] = localQuery<{ id: number }>(`
      with k as (insert into companies (client_id, name) values (${clientId}, '${COMPANY}') returning client_id, id),
      c as (insert into contacts (client_id, company_id, first_name, last_name) select client_id, id, 'Mae', 'Synthetic' from k returning client_id, company_id, id)
      insert into grant_workspaces (client_id, company_id, primary_contact_id, created_by)
      select client_id, company_id, id, (select id from auth.users where email = '${ownerEmail}') from c returning id`);
    workspaceId = made!.id;
    superuser(`insert into grant_workspace_staff (client_id, workspace_id, user_id) select ${clientId}, ${workspaceId}, id from auth.users where email = '${staffEmail}'`);
    superuser(`insert into grant_facts (client_id, workspace_id, field_key, claim, value, source, state, confirmed_by, confirmed_at, confirm_note)
      select ${clientId}, ${workspaceId}, f.k, f.claim, f.v::jsonb, 'staff_entry', 'confirmed', u.id, now(), 'Checked against the state filing (synthetic)'
      from auth.users u, (values ('entity_type', 'Type of organization: LLC', '"llc"'), ('state', 'Based in Vermont', '"VT"')) f (k, claim, v)
      where u.email = '${ownerEmail}'`);
  });
  test.afterAll(async () => {
    await removeAll();
    // fix round 1 (M-7): back to the default, '{}' (no seed and no other spec names states), so a killed run cannot leave Vermont behind for good
    superuser(`update grant_settings set coverage_states = '{}' where agency_id = ${agencyId}`);
    for (const email of [staffEmail, ownerEmail]) await deleteUserByEmail(email);
  });

  test("staff open Coverage: one row per kind for the agency's states, the verified program, test data apart, the fixed sentence and the filter", async ({ page }) => {
    await loginWithMfa(page, staff);
    await open(page, `/clients/${clientId}`);
    await openMenu(page); // UI-1: the menu's other groups are folded
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Coverage", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${base}/coverage$`));
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Coverage");
    const main = page.getByRole("main");
    const vermont = main.getByRole("table", { name: "Vermont" });
    await expect(main.getByRole("heading", { level: 2, name: "Vermont" })).toBeVisible();
    for (const kind of KINDS) await expect(kindRow(vermont, kind)).toHaveCount(1);
    await expect(kindRow(vermont, "May cover our services")).toHaveCount(1);
    await expect(vermont.getByRole("row")).toHaveCount(1 + KINDS.length + 1 + 1); // the header, each kind, May cover our services, the test-data row

    const workforce = kindRow(vermont, "Workforce training");
    await expect(workforce).toContainText("No official source registered; 1 program and 1 lead found by staff."); // FR-3 (L8): both truths
    await expect(kindRow(vermont, "State program")).toContainText(NO_SOURCE); // nothing found there either
    await expect(workforce).toContainText("0 known");
    await expect(workforce).toContainText("1 open");
    await expect(workforce).toContainText("1 lead");
    await expect(workforce).toContainText(dateWords(seenDay)); // the day staff last saw its official page, not the approval day
    const testRow = kindRow(vermont, "Workforce training", true);
    await expect(testRow).toContainText("1 open");
    await expect(testRow).not.toContainText("lead");
    await expect(main.getByText(KNOWN, { exact: true })).toBeVisible();
    await axe(page);
    await shots(page, "coverage");

    // who may apply: the program names small businesses only, so it leaves the nonprofit count; the sources stay as they are
    await main.getByLabel("Who may apply").selectOption("nonprofit");
    await expect(page).toHaveURL(/applicant=nonprofit/);
    await expect(kindRow(vermont, "Workforce training")).toContainText("0 open");
    await expect(kindRow(vermont, "Workforce training")).toContainText("1 lead");
    await main.getByLabel("Who may apply").selectOption("for_profit");
    await expect(page).toHaveURL(/applicant=for_profit/);
    await expect(kindRow(vermont, "Workforce training")).toContainText("1 open");
    await axe(page);

    // ruling T46-b (spec §22 Q4): with no state named, the report shows the grant customers' confirmed states (Maple Tool Works: Vermont) and says so
    superuser(`update grant_settings set coverage_states = '{}' where agency_id = ${agencyId}`);
    await open(page, `${base}/coverage`);
    await expect(main.getByText("No states are named to cover yet, so this shows the states of the grant customers you can open.")).toBeVisible();
    await expect(kindRow(main.getByRole("table", { name: "Vermont" }), "Workforce training")).toContainText("1 open");
    await axe(page);
    superuser(`update grant_settings set coverage_states = '{VT}' where agency_id = ${agencyId}`);
  });

  test("the customer's Find page shows Vermont's level for each kind of program and each program's last-seen day", async ({ page }) => {
    await loginWithMfa(page, staff);
    await open(page, `${base}/customers/${workspaceId}/find`);
    const main = page.getByRole("main");
    const coverage = main.getByRole("region", { name: "How well we cover Vermont" });
    const levels = coverage.getByRole("list", { name: "Coverage by kind of program" }).getByRole("listitem");
    await expect(levels).toHaveCount(KINDS.length);
    for (const kind of KINDS) await expect(levels.filter({ hasText: kind })).toContainText("Level 0: none");
    await expect(coverage.getByRole("link", { name: "Open the coverage report" })).toHaveAttribute("href", `${base}/coverage`);
    await axe(page);

    await main.getByRole("button", { name: "Check all open and upcoming grants" }).click();
    const row = main.getByRole("row").filter({ has: page.getByRole("link", { name: PROGRAM, exact: true }) });
    await expect(row).toContainText(`Last seen on the official page ${dateWords(seenDay)}`);
    const testRow = main.getByRole("row").filter({ has: page.getByRole("link", { name: TEST_PROGRAM, exact: true }) });
    await expect(testRow).not.toContainText("Last seen"); // test data never reads as checked (F4)
    await axe(page);
    await shots(page, "coverage-find");
  });
});
