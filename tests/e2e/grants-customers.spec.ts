import { expect, type Page, test } from "@playwright/test";
import { addDays, localDate } from "@/lib/time";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa, openMenu } from "./helpers";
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
    await openMenu(page); // UI-1: the menu's other groups are folded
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

// Task 38 (spec §13.1, §16.1; rulings T38-a to T38-e): the guide's next step per customer. This describe's own owner and funding client; three
// synthetic test grants closing in 30, 60 and 90 days (written as the seed scripts write them). Elm has three open applications: on grant A,
// NEEDS VERIFICATION with an assessment; on grant B, INELIGIBLE (both saved by the service role's grant_check_save, no recheck queued); on
// grant C, never checked. Fir has one on grant C; Gum has none and no facts; Hazel has none and every fact eligibility checks need,
// confirmed. Every step of these reads "Review the grant's official rules" (no review is approved) except grant B's Withdraw, so Elm's card
// is grant A's, the nearest close date (T38-b). Fix round 1 (ruling T38-i): with no open application, both cards name the Overview's step,
// onboarding while the profile is incomplete (Gum), else that no grant is being pursued now, with Find (Hazel).
const nextOwnerEmail = "e2e-grant-next-owner@example.com";
const NEXT_CLIENT = "E2E Grant Next Steps";
const ELM = "Elm Co (synthetic)";
const FIR = "Fir Co (synthetic)";
const GUM = "Gum Co (synthetic)";
const HAZEL = "Hazel Co (synthetic)";
const nextGrant = (k: string) => `Next steps grant ${k} (synthetic e2e)`;
const RULES_TITLE = "Review the grant's official rules";
const RULES_WHY = "The funder's own documents decide who can apply. Choose Research this funder to have the rules drafted from those documents, then check each against its quote.";

test.describe.serial("next steps", () => {
  let nextOwner: Credentials;
  let nextClient = 0;
  const grants: Record<string, number> = {};
  const ws: Record<string, number> = {};
  const contacts: Record<string, number> = {};

  test.beforeAll(async () => {
    superuser(`delete from public.grant_applications where opportunity_id in (select id from public.grant_opportunities where source_id like 'e2e-next-%')`);
    await deleteClientsNamed(NEXT_CLIENT);
    nextOwner = await signedUp(nextOwnerEmail, { role: "owner" });
    nextClient = await createPackClient(nextOwner, NEXT_CLIENT, "funding");
    const today = localDate(new Date(), "America/Chicago");
    for (const [k, days] of [["a", 30], ["b", 60], ["c", 90]] as const) {
      const record = JSON.stringify({ source_key: "grants_gov", source_id: `e2e-next-${k}`, data_origin: "fixture", retrieved_from: "tests/e2e/grants-customers.spec.ts",
        record_type: "opportunity", title: nextGrant(k), official_url: `https://grants.gov/search-results-detail/e2e-next-${k}`, instruments: ["grant"],
        source_status: "posted", close_date: addDays(today, days), close_time_basis: "unknown", applicant_codes: ["23"], attachments: [] });
      superuser(`do $$ begin perform set_config('app.grants_seed', 'on', true); perform public.grant_opportunity_upsert('${record}'::jsonb); end $$`);
      grants[k] = localQuery<{ id: number }>(`select id from grant_opportunities where source_id = 'e2e-next-${k}'`)[0]!.id;
    }
    for (const [name, first] of [[ELM, "Eli"], [FIR, "Fay"], [GUM, "Gus"], [HAZEL, "Hal"]] as const) {
      const [made] = localQuery<{ ws: number; contact: number }>(`
        with k as (insert into companies (client_id, name) values (${nextClient}, '${name}') returning client_id, id),
        c as (insert into contacts (client_id, company_id, first_name, last_name) select client_id, id, '${first}', 'Synthetic' from k returning client_id, company_id, id),
        w as (insert into grant_workspaces (client_id, company_id, primary_contact_id, created_by)
              select client_id, company_id, id, (select id from auth.users where email = '${nextOwnerEmail}') from c returning id, primary_contact_id)
        select id as ws, primary_contact_id as contact from w`);
      ws[name] = made!.ws;
      contacts[name] = made!.contact;
    }
    // a check as runCheck saves it, through the service role's writer, and an assessment under it
    const check = (decision: string) => `public.grant_check_save(v_app, jsonb_build_object('decision', '${decision}', 'reasons', '[]'::jsonb, 'opportunity_status', 'open',
      'readiness', 'on_track', 'days_left', 30, 'opportunity_hash', (select content_hash from public.grant_opportunities where id = v_grant), 'facts_used', '[]'::jsonb,
      'engine_version', 'grants-eligibility-1', 'trigger', 'manual', 'checked_by', null, 'checked_at', now(), 'findings', '[]'::jsonb))`;
    const assessment = (extra: string) => `public.grant_assessment_save(v_app, jsonb_build_object('eligibility_check_id', (select latest_check_id from public.grant_applications where id = v_app),
      'brief_id', null, 'package_in_hand', 3, 'package_total', 9, 'research_confidence', 'test_data', 'inputs_hash', repeat('c', 64), 'engine_version', 'grants-assess-1',
      'computed_at', now(), 'components', '{"match": [], "match_decision": "needs_verification", "package_scope": "full", "package_missing": [], "by_hand": [], "confidence_reasons": []}'::jsonb)
      || '${extra}'::jsonb)`;
    superuser(`do $$
      declare v_app bigint; v_grant bigint;
      begin
        v_grant := ${grants.a};
        insert into grant_applications (client_id, workspace_id, opportunity_id, stage) values (${nextClient}, ${ws[ELM]}, v_grant, 'eligibility_review') returning id into v_app;
        perform ${check("needs_verification")};
        perform ${assessment('{"match_points": 25, "match_possible": 25}')};
        v_grant := ${grants.b};
        insert into grant_applications (client_id, workspace_id, opportunity_id, stage) values (${nextClient}, ${ws[ELM]}, v_grant, 'eligibility_review') returning id into v_app;
        perform ${check("ineligible")};
        perform ${assessment('{"match_points": null, "match_possible": null, "match_hidden_reason": "ineligible"}')};
        insert into grant_applications (client_id, workspace_id, opportunity_id, stage) values (${nextClient}, ${ws[ELM]}, ${grants.c}, 'eligibility_review');
        insert into grant_applications (client_id, workspace_id, opportunity_id, stage) values (${nextClient}, ${ws[FIR]}, ${grants.c}, 'eligibility_review');
        insert into grant_facts (client_id, workspace_id, field_key, claim, value, source, state, confirmed_by, confirmed_at, confirm_note)
        select ${nextClient}, ${ws[HAZEL]}, f.k, f.claim, f.v::jsonb, 'staff_entry', 'confirmed', u.id, now(), 'Checked against the state filing (synthetic)'
        from auth.users u, (values ('entity_type', 'An LLC', '"llc"'), ('state', 'Based in Texas', '"TX"'),
                                  ('employees', '12 employees', '{"count": 12, "basis": "Average of the last 24 months"}'),
                                  ('annual_revenue', 'Revenue of $900,000 in 2025', '{"cents": 90000000, "fiscal_year": 2025}'),
                                  ('founded_on', 'Founded in 2015', '"2015-03-01"'), ('desired_amount', 'Wants $40,000', '4000000')) f (k, claim, v)
        where u.email = '${nextOwnerEmail}';
      end $$`);
  });
  test.afterAll(async () => {
    superuser(`delete from public.grant_applications where opportunity_id in (select id from public.grant_opportunities where source_id like 'e2e-next-%')`);
    await deleteClientsNamed(NEXT_CLIENT);
    superuser(`delete from public.grant_opportunities where source_id like 'e2e-next-%'`);
    await deleteUserByEmail(nextOwnerEmail);
  });

  test("the Overview's Next step is the step of the application nearest its close date, naming its grant", async ({ page }) => {
    await loginWithMfa(page, nextOwner);
    await open(page, `/clients/${nextClient}/grants/customers/${ws[ELM]}`);
    const next = page.getByRole("region", { name: "Next step" });
    await expect(next).toContainText(nextGrant("a"));
    await expect(next).toContainText(RULES_TITLE);
    await expect(next).toContainText(RULES_WHY);
    await expect(next.getByText("You", { exact: true })).toBeVisible(); // who acts, in the guide's words
    await expect(next.getByRole("link", { name: "Review the rules" })).toHaveAttribute("href", `/clients/${nextClient}/grants/${grants.a}/requirements`);
    await axe(page);
    await shots(page, "next-step-overview");
  });

  test("the contact page's Grants card shows the Next step, or with no open application the Overview's own step (T38-i)", async ({ page }) => {
    await loginWithMfa(page, nextOwner);
    await open(page, `/clients/${nextClient}/contacts/${contacts[ELM]}`);
    const card = page.getByRole("region", { name: "Grants" });
    const next = card.getByRole("region", { name: "Next step" });
    await expect(next).toContainText(nextGrant("a"));
    await expect(next).toContainText(RULES_TITLE);
    await expect(next).toContainText(RULES_WHY);
    await expect(next.getByRole("link", { name: "Review the rules" })).toHaveAttribute("href", `/clients/${nextClient}/grants/${grants.a}/requirements`);
    await axe(page);
    // ruling T38-i: no open application and an incomplete profile: the Overview's onboarding step, on both screens
    await open(page, `/clients/${nextClient}/contacts/${contacts[GUM]}`);
    await expect(card.getByRole("region", { name: "Next step" })).toContainText("Step 1 of 5: Organization");
    await expect(card.getByRole("link", { name: "Start onboarding" })).toHaveAttribute("href", `/clients/${nextClient}/grants/customers/${ws[GUM]}/onboarding/organization`);
    await expect(card).not.toContainText("No grant is being pursued");
    await axe(page);
    await open(page, `/clients/${nextClient}/grants/customers/${ws[GUM]}`);
    await expect(page.getByRole("region", { name: "Next step" }).getByRole("link", { name: "Start onboarding" })).toBeVisible();
    // and with the profile complete: no grant is being pursued now, with Find, on both screens
    await open(page, `/clients/${nextClient}/contacts/${contacts[HAZEL]}`);
    // Task 42c (carry T38): the company's name, as on the Overview, never "this company"
    await expect(card.getByRole("region", { name: "Next step" })).toContainText(`No grant is being pursued for ${HAZEL} now.`);
    await expect(card.getByRole("link", { name: `Find grants for ${HAZEL}` })).toHaveAttribute("href", `/clients/${nextClient}/grants/customers/${ws[HAZEL]}/find`);
    await axe(page);
    await open(page, `/clients/${nextClient}/grants/customers/${ws[HAZEL]}`);
    const overview = page.getByRole("region", { name: "Next step" });
    await expect(overview).toContainText(`No grant is being pursued for ${HAZEL} now.`);
    await expect(overview.getByRole("link", { name: `Find grants for ${HAZEL}` })).toHaveAttribute("href", `/clients/${nextClient}/grants/customers/${ws[HAZEL]}/find`);
  });

  test("Grant customers says how many customers have a step waiting on you and lists them", async ({ page }) => {
    await loginWithMfa(page, nextOwner);
    await open(page, `/clients/${nextClient}/grants/customers`);
    const waiting = page.getByRole("region", { name: "2 customers have a step waiting on you" });
    const item = (company: string) => waiting.getByRole("listitem").filter({ hasText: company });
    await expect(waiting.getByRole("listitem")).toHaveCount(2);
    await expect(item(ELM)).toContainText(`${nextGrant("a")}: ${RULES_TITLE}`);
    await expect(item(ELM).getByRole("link", { name: `Review the rules: ${ELM}` })).toHaveAttribute("href", `/clients/${nextClient}/grants/${grants.a}/requirements`);
    await expect(item(FIR)).toContainText(`${nextGrant("c")}: ${RULES_TITLE}`);
    await expect(item(GUM)).toHaveCount(0);
    await expect(item(HAZEL)).toHaveCount(0);
    await axe(page);
    await shots(page, "next-step-customers");
  });

  test("the Applications list shows the three assessments; sorted by match, the INELIGIBLE row is last and shows no number", async ({ page }) => {
    await loginWithMfa(page, nextOwner);
    await open(page, `/clients/${nextClient}/grants/customers/${ws[ELM]}/applications`);
    const table = page.getByRole("table", { name: "Applications" });
    const row = (k: string) => table.getByRole("row").filter({ has: page.getByRole("rowheader", { name: nextGrant(k) }) });
    await expect(table.getByRole("rowheader")).toContainText([nextGrant("c"), nextGrant("b"), nextGrant("a")]); // newest first
    await expect(row("a")).toContainText("Match: 25 of 25 points assessed.");
    await expect(row("a")).toContainText("3 of 9 in hand");
    await expect(row("a")).toContainText("Research Confidence: Test data");
    await expect(row("c")).toContainText("Not assessed yet");
    await axe(page);
    await page.getByRole("link", { name: "Sort by match" }).click();
    await expect(page).toHaveURL(/sort=match/);
    await hydrated(page);
    await expect(table.getByRole("rowheader")).toContainText([nextGrant("a"), nextGrant("c"), nextGrant("b")]);
    const ineligible = row("b").getByText(/^No match shown/); // the Grant Match line
    await expect(ineligible).toHaveText("No match shown: this customer does not meet a hard rule of this grant");
    expect(await ineligible.innerText()).not.toMatch(/\d/);
    await axe(page);
    await shots(page, "next-step-applications");
  });
});
