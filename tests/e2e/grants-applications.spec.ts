import { expect, type Page, test } from "@playwright/test";
import { dateWords } from "@/lib/grants/time";
import { addDays, localDate } from "@/lib/time";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa, openMenu } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp, superuser } from "./users";

// The application page, a customer's Applications and Find grants (grant intelligence Task 23a, spec §7.1, §9.4, §9.5, §10; R1, R2, R3, F4;
// rulings T20-d, T23-a). This spec's owner, S (staff, assigned to Juniper's workspace) and S2 (staff, assigned to none) join the suite's
// single agency. Juniper's confirmed facts: an LLC in Texas. Two grants: a synthetic Grants.gov record seeded as the seed scripts write it
// (app.grants_seed on for their own transaction), test data that never shows as Open (F4); and a staff-entered grant of the agency, approved
// and so verified, whose only open question is that its rules are not reviewed yet; and a staff grant for California only, whose approved rule
// Juniper fails. S runs Find grants: the staff grant is under "No known disqualifier; rules not reviewed yet", the test record under "Source
// out of date", and the California one only under Show ineligible, with the rule it fails (T23-b); Save starts each one's application
// (stored only then).
// Applications lists both; the staff grant's page shows its three results, its findings with the next step, its history, and Withdraw asks
// for a note. When the test record's close date passes, its application shows "Closed on <date>: the deadline has passed", keeps its
// decision, counts no preparation time, offers Withdraw and no Check eligibility (ruling T23-c). Task 23b (ruling T23-e): a fourth staff grant
// has one approved hard `other` rule (rural area) and the agency's approved complete review; S saves it, records a judgement on the
// application (waiting for an owner or admin, no Confirm for staff), the owner confirms it, and checked again it is Eligible, the finding
// citing the judgement and who confirmed it. S2 gets the house 404. Every page passes axe; screenshots go to the plan's own folder (git-ignored,
// never staged). Cleanup deletes the applications on these records first (ruling T20-d), then the client, then the records.
const ownerEmail = "e2e-grant-apps-owner@example.com";
const staffEmail = "e2e-grant-apps-staff@example.com";
const s2Email = "e2e-grant-apps-s2@example.com";
const CLIENT = "E2E Grant Applications";
const JUNIPER = "Juniper Tools Co (synthetic)";
const FIXTURE = "Juniper Equipment Grant (synthetic e2e applications)";
const STAFF = "Juniper Workforce Grant (synthetic e2e applications)";
const CALIFORNIA = "Juniper California Grant (synthetic e2e applications)";
const IN_CALIFORNIA = "Applicants must be located in California.";
const RURAL = "Juniper Rural Grant (synthetic e2e applications)";
const RURAL_RULE = "The project must be in a rural area.";
const JUDGED = "The shop is in Lake County, which the USDA map lists as rural (synthetic).";
const CHECKED = "Checked the USDA eligibility map for the shop's address (synthetic).";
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
      from auth.users u, (values ('entity_type', 'Type of organization: LLC', '"llc"'), ('state', 'Based in Texas', '"TX"')) f (k, claim, v)
      where u.email = '${ownerEmail}'`);
    seed({ source_status: "posted", title: FIXTURE, funder_name: "Department of Synthetic Tools", official_url: "https://grants.gov/search-results-detail/e2e-apps-fixture",
      instruments: ["grant"], applicant_codes: ["22", "23"], close_date: closes });
    // a staff-entered grant of the agency, approved on its official page: verified until its re-check (as grant_opportunity_review leaves it)
    for (const [sourceId, title] of [["e2e-apps-staff", STAFF], ["e2e-apps-ca", CALIFORNIA], ["e2e-apps-rural", RURAL]]) {
      const staffGrant = JSON.stringify({ title, funder_name: "Synthetic Workforce Foundation", official_url: `https://example.org/grants/${sourceId}`,
        instruments: ["grant"], source_status: "open", close_date: closes }).replaceAll("'", "''");
      superuser(`do $$ declare v public.grant_opportunities; begin
        v := private.grant_opportunity_new('${staffGrant}'::jsonb);
        v.source_key := 'staff'; v.source_id := '${sourceId}'; v.owner_agency_id := (select agency_id from public.clients where id = ${clientId});
        v.data_origin := 'live'; v.retrieved_from := 'https://example.org'; v.review_state := 'approved'; v.reviewed_at := now();
        v.review_note := 'Checked the official page (synthetic).'; v.recheck_due := now() + interval '30 days'; v.last_verified_at := now();
        v.content_hash := private.grant_opportunity_hash(v);
        perform private.grant_opportunity_insert(v);
      end $$`);
    }
    // Task 43b (ruling T43b-c): an approved Open staff grant has staff's check of its official page behind it
    superuser(`insert into public.grant_program_verifications (owner_agency_id, opportunity_id, status_set, evidence, for_profit_quote, verified_by)
      select o.owner_agency_id, o.id, 'open', jsonb_build_array(jsonb_build_object('url', o.official_url, 'quote', 'Applications are open until the close date (synthetic).',
        'seen_at', now())), 'For-profit businesses may apply (synthetic).', u.id
      from public.grant_opportunities o, auth.users u where o.source_id in ('e2e-apps-staff', 'e2e-apps-ca', 'e2e-apps-rural') and u.email = '${ownerEmail}'`);
    // the California grant's rule, approved for its current version: Juniper (Texas, confirmed) fails it, so the grant is Ineligible
    superuser(`insert into grant_requirements (opportunity_id, owner_agency_id, kind, rule, requirement_text, citation_url, citation_section, severity, origin,
        review_state, approved_hash, reviewed_at)
      select o.id, o.owner_agency_id, 'location', '{"states": ["CA"], "basis": "state"}', '${IN_CALIFORNIA}', o.official_url, 'Eligibility', 'hard', 'staff',
        'approved', o.content_hash, now()
      from grant_opportunities o where o.source_id = 'e2e-apps-ca'`);
    // who may apply, an approved staff rule on the staff and rural grants: ELIGIBLE needs one (fix wave A, F-A1), and Juniper, an LLC, meets it
    superuser(`insert into grant_requirements (opportunity_id, owner_agency_id, kind, rule, requirement_text, citation_url, citation_section, severity, origin,
        review_state, approved_hash, reviewed_at)
      select o.id, o.owner_agency_id, 'applicant_type', '{"codes": ["22", "23"]}', 'For-profit businesses may apply (synthetic).', o.official_url, 'Eligibility',
        'hard', 'staff', 'approved', o.content_hash, now()
      from grant_opportunities o where o.source_id in ('e2e-apps-staff', 'e2e-apps-rural')`);
    // T23-e: the rural grant's one rule fits no standard kind, and the agency reviewed the grant in full
    superuser(`insert into grant_requirements (opportunity_id, owner_agency_id, kind, rule, requirement_text, citation_url, citation_section, severity, origin,
        review_state, approved_hash, reviewed_at)
      select o.id, o.owner_agency_id, 'other', '{}', '${RURAL_RULE}', o.official_url, 'Eligibility', 'hard', 'staff', 'approved', o.content_hash, now()
      from grant_opportunities o where o.source_id = 'e2e-apps-rural'`);
    superuser(`insert into grant_requirement_reviews (owner_agency_id, opportunity_id, content_hash, sources_read, eligibility_text_resolved, outcome, reviewed_by,
        reviewed_at, approved_by, approved_at)
      select o.owner_agency_id, o.id, o.content_hash, jsonb_build_array(jsonb_build_object('url', o.official_url, 'retrieved_on', current_date)), true, 'complete', u.id,
        now(), u.id, now()
      from grant_opportunities o, auth.users u where o.source_id = 'e2e-apps-rural' and u.email = '${ownerEmail}'`);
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

    const unreviewed = main.getByRole("region", { name: /^To verify: no known disqualifier; rules not reviewed yet \(\d+\)$/ }); // FR-3 (L17)
    const staffRow = unreviewed.getByRole("row").filter({ has: page.getByRole("link", { name: STAFF, exact: true }) });
    await expect(staffRow.locator("[data-slot=grant-status]")).toHaveText("Open");
    const stale = main.getByRole("region", { name: /^To verify: the grant's record needs a check \(\d+\)$/ });
    const fixtureRow = stale.getByRole("row").filter({ has: page.getByRole("link", { name: FIXTURE, exact: true }) });
    // F4: test data is test data in the groups too, never Open or verified
    await expect(fixtureRow.locator("[data-slot=grant-status]")).toHaveText(TEST_DATA);
    expect(await fixtureRow.locator("[data-slot=grant-status]").innerText()).not.toMatch(/\bopen\b|\bverified\b/i);
    await expect(row(page, FIXTURE)).toHaveCount(1); // listed once
    expect(application(STAFF)).toBeUndefined(); // the check stores nothing
    // T23-b: an Ineligible grant is counted, listed only when asked, with the rule it fails
    await expect(main.getByRole("status").filter({ hasText: /to verify/ })).not.toContainText(/More than \d+ grants matched/); // every grant here was read
    await expect(row(page, CALIFORNIA)).toHaveCount(0);
    const ineligible = main.getByRole("list", { name: "Ineligible grants" });
    await expect(ineligible).toBeHidden();
    await main.getByText(/^Show ineligible \(\d+\)$/).click();
    await expect(ineligible.getByRole("listitem").filter({ has: page.getByRole("link", { name: CALIFORNIA, exact: true }) })).toContainText(`Not met: ${IN_CALIFORNIA}`);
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
    await expect(list.getByRole("row").filter({ hasText: STAFF })).toContainText(/Checked [A-Z][a-z]{2} \d{1,2}, \d{4}/); // F-A4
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
    await expect(results.getByRole("definition").nth(1)).toContainText(/Checked [A-Z][a-z]{2} \d{1,2}, \d{4}/); // F-A4: when it was checked
    await expect(results.getByRole("list", { name: "Why it needs verification" })).toHaveText("No known disqualifier; rules not reviewed yet");
    await expect(results.getByRole("definition").nth(2)).toContainText("On track");
    await expect(results.getByRole("definition").nth(2)).toContainText(/\d+ days left to the close date on the grant's record; this application usually needs 21 days/); // FR-3 (L13)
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
    // fix wave B (carry): a staff member's menu in a funding client draws Customers with its items, never an empty heading
    await openMenu(page); // UI-1: the menu's other groups are folded
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("list", { name: "Customers" }).getByRole("link", { name: "Contacts" })).toHaveCount(1);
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
    await expect(results.getByRole("definition").nth(2)).toContainText("Not counted");
    await expect(results.getByRole("definition").nth(2)).not.toContainText("days left");
    // T23-c: a closed grant is never checked again; Withdraw stays
    await expect(results.getByRole("button", { name: /^Check eligibility/ })).toHaveCount(0);
    await expect(results).toContainText("A closed grant is not checked again");
    await expect(results.getByRole("button", { name: "Withdraw", exact: true })).toBeVisible();
    expect(application(FIXTURE)!.d).toBe("needs_verification");
    await axe(page);
    await shots(page, "application-closed");
    // fix wave B (carry, Task 23a): Withdraw on the closed grant ends the application and completes its missing-information task
    const task = application(FIXTURE)!.task;
    expect(task).not.toBeNull();
    await results.getByRole("button", { name: "Withdraw", exact: true }).click();
    await results.getByLabel("Why is the customer withdrawing? (required)").fill(NOTE);
    await results.getByRole("button", { name: "Withdraw the application" }).click();
    await expect(results.getByText("Withdrawn on")).toContainText(NOTE);
    expect(application(FIXTURE)!.stage).toBe("withdrawn");
    expect(localQuery<{ done: boolean }>(`select done_at is not null as done from tasks where id = ${task}`)[0]!.done).toBe(true);
    await axe(page);
  });

  test("T23-e: S judges the rural rule from the application: it waits for an owner or admin, and staff cannot confirm it", async ({ page }) => {
    await loginWithMfa(page, staff);
    await open(page, `${wsBase}/find?check=1`);
    const unresolved = page.getByRole("main").getByRole("region", { name: /^To verify: eligibility text not yet turned into rules \(\d+\)$/ }); // FR-3 (L17)
    const ruralRow = unresolved.getByRole("row").filter({ has: page.getByRole("link", { name: RURAL, exact: true }) });
    await ruralRow.getByRole("button", { name: `Save ${RURAL}` }).click();
    await ruralRow.getByRole("link", { name: `Open the application: ${RURAL}` }).click();
    await expect(page).toHaveURL(new RegExp(`/grants/applications/${application(RURAL)!.id}$`));
    await hydrated(page);
    const findings = page.getByRole("table", { name: "Findings" });
    const finding = findings.getByRole("row").filter({ hasText: RURAL_RULE });
    await expect(finding).toContainText("Not known yet");
    await expect(finding.getByRole("link", { name: "Judge this requirement and record the judgement as a confirmed fact" })).toHaveAttribute("href", /#judge-\d+$/);

    const judged = page.getByRole("region", { name: "Judged by hand" }).getByRole("listitem", { name: RURAL_RULE });
    await expect(judged).toContainText("Not judged yet, so this rule needs verification.");
    await axe(page);
    // the outcome and the note are asked for before anything is recorded
    await judged.getByRole("button", { name: "Record judgement" }).click();
    const outcome = judged.getByLabel("Does the customer meet it? (required)");
    await expect(outcome).toBeFocused();
    await expect(outcome).toHaveAccessibleDescription("Choose whether the requirement is met");
    await outcome.selectOption({ label: "Yes, it is met" });
    await judged.getByLabel("What it rests on (required)").fill(JUDGED);
    await judged.getByRole("button", { name: "Record judgement" }).click();
    const notice = judged.getByRole("status");
    await expect(notice).toHaveText("Recorded. An owner or admin confirms it, and then the check runs again.");
    await expect(notice).toBeFocused();
    const list = judged.getByRole("list", { name: `Judgements: ${RURAL_RULE}` });
    await expect(list.getByRole("listitem")).toHaveCount(1);
    await expect(list).toContainText("Waiting for an owner or admin");
    await expect(list).toContainText(JUDGED);
    await expect(judged.getByRole("button", { name: "Confirm judgement" })).toHaveCount(0); // owners and admins only
    await axe(page);

    // fix round 1 (M-1): it counts with the facts to review, on the overview (linked to its finding) and on the customers list
    await open(page, wsBase);
    const contents = page.getByRole("region", { name: "In this workspace" });
    await expect(contents).toContainText(`A judgement on ${RURAL} waits for an owner or admin.`);
    await expect(contents.getByRole("link", { name: "Open the judgement" })).toHaveAttribute("href", new RegExp(`/grants/applications/${application(RURAL)!.id}#judge-\\d+$`));
    await axe(page);
    await open(page, `/clients/${clientId}/grants/customers`);
    await expect(page.getByRole("table", { name: "Grant customers" }).getByRole("row").filter({ has: page.getByRole("rowheader", { name: JUNIPER }) }))
      .toContainText("1 judgement to review");
  });

  test("T23-e: the owner confirms the judgement; checked again, the application is Eligible and the finding cites who confirmed it", async ({ page }) => {
    const ruralId = application(RURAL)!.id;
    await loginWithMfa(page, owner);
    // fix round 1 (M-1): the owner finds it on Review, which links to its finding
    await open(page, `/clients/${clientId}/grants/review`);
    const waiting = page.getByRole("region", { name: "Judgements waiting for confirmation (1)" });
    await waiting.getByRole("link", { name: `Open the judgement: ${RURAL_RULE}` }).click();
    await expect(page).toHaveURL(new RegExp(`/grants/applications/${ruralId}#judge-\\d+$`));
    await hydrated(page);
    const judged = page.getByRole("region", { name: "Judged by hand" }).getByRole("listitem", { name: RURAL_RULE });
    await expect(judged).toBeInViewport();
    await judged.getByLabel("Your note (required)").fill(CHECKED);
    await judged.getByRole("button", { name: "Confirm judgement" }).click();
    await expect(judged.getByRole("status")).toHaveText("Confirmed. The check runs again shortly.");
    await expect(judged.getByRole("status")).toBeFocused();
    await expect(judged.getByRole("list", { name: `Judgements: ${RURAL_RULE}` })).toContainText(`Confirmed by ${ownerEmail}`);
    const results = page.getByRole("region", { name: "Status, decision and preparation time" });
    await results.getByRole("button", { name: "Check eligibility again" }).click();
    await expect(results.getByRole("status")).toHaveText("Checked again: Eligible.");
    await expect(results.getByRole("definition").nth(1)).toContainText("Eligible");
    const finding = page.getByRole("table", { name: "Findings" }).getByRole("row").filter({ hasText: RURAL_RULE });
    await expect(finding).toContainText("Met");
    await expect(finding).toContainText("Staff judgement (confirmed)");
    await expect(finding).toContainText(`A staff judgement says this is met: ${JUDGED} Confirmed by`); // the note's own full stop, once
    await expect(finding).toContainText(`Confirmed by ${ownerEmail}: ${CHECKED}`);
    expect(application(RURAL)!.d).toBe("eligible");
    await axe(page);
    await shots(page, "application-judgement");
    await open(page, `/clients/${clientId}/grants/review`);
    await expect(page.getByRole("region", { name: "Judgements waiting for confirmation (0)" })).toContainText("No judgement waits for confirmation.");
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
