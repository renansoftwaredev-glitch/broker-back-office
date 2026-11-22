import { type Browser, expect, type Page, test } from "@playwright/test";
import { CFR_200_318, CFR_200_319, DISCLOSURE_TEXT, servicesRiskClaim } from "@/lib/grants/discovery/services";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp, superuser } from "./users";

// Grants that may cover our services (grant intelligence Phase 3 Task 47; spec §12.6, §13.3, §16.3; task-47-carries.md). This spec's owner and
// staff S1 and S2 join the suite's single agency (several members, so a self-review is no second review); S1 and S2 are on the customer's
// workspace. beforeAll writes, as the superuser with the seed's setting (GR008): three test programs whose titles share the word Larkspur,
// with program details (the first pays for websites, by reimbursement; the second for training, paid in advance; the third for equipment
// only), the first one's research ready (so Start strategy research reads nothing), and the customer's NEEDS VERIFICATION application on it.
// The agency's two lists start empty and are emptied again afterwards (their default). The owner sees the filter's empty-list words, then
// ticks services and a state on Sources; S1 filters the Finder (the same order as without the filter, the reimbursement words), is refused
// Start strategy research with GR037's words, records the disclosure reading DISCLOSURE_TEXT on the form, and is refused reviewing it with
// GR038's words; S2 reviews it, and Start strategy research moves the stage. axe passes on each page.
const ownerEmail = "e2e-grant-services-owner@example.com";
const s1Email = "e2e-grant-services-s1@example.com";
const s2Email = "e2e-grant-services-s2@example.com";
const CLIENT = "E2E Grant Services";
const COMPANY = "Spruce Web Co (synthetic)";
const P1 = "TEST DATA: Larkspur Website Grant (synthetic e2e services)";
const P2 = "TEST DATA: Larkspur Training Grant (synthetic e2e services)";
const P3 = "TEST DATA: Larkspur Equipment Grant (synthetic e2e services)";
const EMPTY = "Tell us what you sell first (Sources, Services we sell).";
const REIMBURSED = "The client pays first and is paid back later, and only if the paperwork is accepted.";
const GR037 = "Tell the client that this grant may pay for our services, and record it, before this step.";
const GR038 = "A second person must review this before it goes to the client.";
let owner: Credentials;
let s1: Credentials;
let s2: Credentials;
let clientId = 0;
let agencyId = 0;
let appId = 0;
let startStage = ""; // where grant_check_save left the application

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}
async function signIn(browser: Browser, who: Credentials): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await loginWithMfa(page, who);
  return page;
}
function write(statement: string) {
  try {
    superuser(statement);
  } catch (cause) {
    throw new Error(String((cause as { stdout?: unknown }).stdout ?? cause));
  }
}
const lit = (s: string) => `'${s.replaceAll("'", "''")}'`;
const sql = (v: unknown) => `${lit(JSON.stringify(v))}::jsonb`;
const one = <T>(q: string) => localQuery<T>(q)[0]!;
const stage = () => one<{ stage: string }>(`select stage from grant_applications where id = ${appId}`).stage;
// the Finder's rows in order, by title
const titles = async (page: Page) =>
  (await page.getByRole("main").getByRole("table", { name: "Grants" }).getByRole("link").allInnerTexts()).map((t) => t.trim()).filter((t) => t.includes("Larkspur"));

async function removeAll() {
  const mine = "select id from public.grant_opportunities where source_id like 'e2e-services-%'";
  superuser(`delete from public.grant_applications where opportunity_id in (${mine})`);
  superuser(`delete from public.grant_jobs where client_id in (select id from public.clients where name = '${CLIENT}')`);
  await deleteClientsNamed(CLIENT);
  superuser(`delete from public.grant_funder_profiles where opportunity_id in (${mine})`);
  superuser(`delete from public.grant_opportunities where id in (${mine})`);
}
// the agency's two lists back to their default (none), so no other spec meets a grant that may cover our services
const emptyLists = () => agencyId && superuser(`update grant_settings set service_expense_types = '{}', coverage_states = '{}' where agency_id = ${agencyId}`);

test.describe.serial("grants that may cover our services", () => {
  test.beforeAll(async () => {
    await removeAll(); // left by an interrupted run
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
    s1 = await signedUp(s1Email, { role: "staff", clientIds: [clientId] });
    s2 = await signedUp(s2Email, { role: "staff", clientIds: [clientId] });
    agencyId = one<{ agency_id: number }>(`select agency_id from clients where id = ${clientId}`).agency_id;
    emptyLists();
    const grant = (sourceId: string, title: string) => sql({
      source_key: "grants_gov", source_id: sourceId, record_type: "opportunity", data_origin: "fixture", retrieved_from: "tests/e2e", title,
      funder_name: "TEST DATA: Larkspur Office", opportunity_number: sourceId.toUpperCase(), official_url: `https://example.org/test-data/grants/${sourceId}`,
      source_status: "posted", close_date: "2029-06-29", instruments: ["grant"], detail: true,
    });
    write(`do $$
      declare v_owner uuid := (select id from auth.users where email = '${ownerEmail}'); v_company bigint; v_contact bigint; v_ws bigint; v_app bigint;
        v_p1 bigint;
      begin
        perform set_config('app.grants_seed', 'on', true);
        perform public.grant_opportunity_upsert(${grant("e2e-services-1", P1)});
        perform public.grant_opportunity_upsert(${grant("e2e-services-2", P2)});
        perform public.grant_opportunity_upsert(${grant("e2e-services-3", P3)});
        v_p1 := (select id from grant_opportunities where source_id = 'e2e-services-1');
        insert into grant_program_details (opportunity_id, eligible_expense_types, payment_basis)
        select o.id, v.t, v.b from grant_opportunities o
        join (values ('e2e-services-1', '{website,crm}'::text[], 'reimbursement'), ('e2e-services-2', '{training}'::text[], 'advance'),
                     ('e2e-services-3', '{equipment}'::text[], 'not_stated')) v (s, t, b) on v.s = o.source_id;
        insert into grant_funder_profiles (opportunity_id, version, status, inputs_hash, source_version_ids, data_origin, sections_read, sections_total)
        values (v_p1, 1, 'ready', repeat('d', 64), '{}', 'fixture', 0, 0);
        insert into companies (client_id, name) values (${clientId}, ${lit(COMPANY)}) returning id into v_company;
        insert into contacts (client_id, company_id, first_name, last_name) values (${clientId}, v_company, 'Sam', 'Synthetic') returning id into v_contact;
        insert into grant_workspaces (client_id, company_id, primary_contact_id, created_by) values (${clientId}, v_company, v_contact, v_owner) returning id into v_ws;
        insert into grant_workspace_staff (client_id, workspace_id, user_id) select ${clientId}, v_ws, id from auth.users where email in ('${s1Email}', '${s2Email}');
        insert into grant_applications (client_id, workspace_id, opportunity_id, stage) values (${clientId}, v_ws, v_p1, 'eligibility_review') returning id into v_app;
        perform public.grant_check_save(v_app, jsonb_build_object('decision', 'needs_verification', 'reasons', '[]'::jsonb, 'opportunity_status', 'open',
          'readiness', 'on_track', 'days_left', 100, 'opportunity_hash', (select content_hash from public.grant_opportunities where id = v_p1), 'facts_used', '[]'::jsonb,
          'engine_version', 'grants-eligibility-1', 'trigger', 'manual', 'checked_by', null, 'checked_at', now(), 'findings', '[]'::jsonb));
      end $$`);
    superuser(`delete from public.grant_jobs where client_id = ${clientId}`); // nothing here is built by the worker
    appId = one<{ id: number }>(`select a.id from grant_applications a where a.client_id = ${clientId}`).id;
    startStage = stage();
  });
  test.afterAll(async () => {
    await removeAll();
    emptyLists();
    for (const email of [s2Email, s1Email, ownerEmail]) await deleteUserByEmail(email);
  });

  test("with the list empty the filter says to name what we sell; the owner ticks services and a state on Sources", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/grants?services=1`);
    await expect(page.getByRole("main").getByText(EMPTY, { exact: true })).toBeVisible();
    await axe(page);

    await open(page, `/clients/${clientId}/grants/sources`);
    const services = page.getByRole("region", { name: "Services we sell" });
    await services.getByRole("checkbox", { name: "A website" }).check();
    await services.getByRole("checkbox", { name: "Training" }).check();
    await services.getByRole("button", { name: "Save services we sell" }).click();
    await expect(services.getByRole("status")).toHaveText("Saved: 2 ticked.");
    // Task 46's coverage page sends owners here, under States to cover (carry 5)
    const states = page.locator("#states-to-cover");
    await expect(states.getByRole("heading", { name: "States to cover" })).toBeVisible();
    await states.getByRole("checkbox", { name: "Vermont" }).check();
    await states.getByRole("button", { name: "Save states to cover" }).click();
    await expect(states.getByRole("status")).toHaveText("Saved: 1 ticked.");
    await axe(page);
    expect(one<{ s: string; c: string }>(`select service_expense_types::text as s, coverage_states::text as c from grant_settings where agency_id = ${agencyId}`))
      .toEqual({ s: "{training,website}", c: "{VT}" });
  });

  test("the Finder's May cover our services lists the programs that pay for what we sell, in the same order, each with how it pays", async ({ page }) => {
    await loginWithMfa(page, s1);
    await open(page, `/clients/${clientId}/grants?q=Larkspur`);
    const all = await titles(page);
    expect([...all].sort()).toEqual([P1, P2, P3].sort());
    await page.getByRole("checkbox", { name: /May cover our services/ }).check();
    await expect(page).toHaveURL(/services=1/);
    await expect(page.getByRole("main").getByRole("table", { name: "Grants" }).getByRole("link", { name: P3 })).toHaveCount(0);
    expect(await titles(page)).toEqual(all.filter((t) => t === P1 || t === P2)); // ranked as without the filter
    const row = page.getByRole("main").getByRole("row").filter({ has: page.getByRole("link", { name: P1 }) });
    await expect(row).toContainText("May cover our services");
    await expect(row).toContainText(REIMBURSED);
    await axe(page);
  });

  test("Start strategy research is refused with GR037; S1 records the disclosure, reading its words, and cannot review it alone (GR038)", async ({ page }) => {
    await loginWithMfa(page, s1);
    await open(page, `/clients/${clientId}/grants/applications/${appId}/strategy`);
    await page.getByRole("button", { name: "Start strategy research" }).click();
    const dialog = page.getByRole("dialog", { name: "Start strategy research?" });
    await dialog.getByRole("button", { name: "Start" }).click();
    await expect(dialog.getByRole("alert")).toHaveText(GR037);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    expect(stage()).toBe(startStage); // nothing moved

    await open(page, `/clients/${clientId}/grants/applications/${appId}`);
    const section = page.getByRole("region", { name: "Tell the client this grant may pay for our services" });
    const form = section.getByRole("form", { name: "Record the disclosure" });
    await expect(form.getByRole("blockquote")).toHaveText(DISCLOSURE_TEXT);
    await axe(page);
    await form.getByLabel("Who at the client was told").fill("Sam Synthetic");
    await form.getByLabel("How they were told").selectOption("phone");
    await form.getByRole("button", { name: "Record that the client was told" }).click();
    await expect(section).toContainText("Sam Synthetic was told by phone");
    await expect(section).toContainText("A second person must review this before strategy work starts.");
    const review = section.getByRole("form", { name: "Review the disclosure" });
    await review.getByRole("button", { name: "Mark reviewed" }).click();
    await expect(review.getByRole("alert")).toHaveText(GR038);
    expect(one<{ n: number }>(`select count(*)::int as n from grant_service_disclosures where second_reviewed_at is not null and workspace_id =
      (select workspace_id from grant_applications where id = ${appId})`).n).toBe(0);
    await axe(page);
  });

  test("S2 reviews the disclosure, and Start strategy research moves the stage", async ({ browser }) => {
    const page = await signIn(browser, s2);
    await open(page, `/clients/${clientId}/grants/applications/${appId}`);
    const section = page.getByRole("region", { name: "Tell the client this grant may pay for our services" });
    await section.getByRole("form", { name: "Review the disclosure" }).getByRole("button", { name: "Mark reviewed" }).click();
    await expect(section).toContainText(`Reviewed by ${s2Email}`);
    await axe(page);

    await open(page, `/clients/${clientId}/grants/applications/${appId}/strategy`);
    await page.getByRole("button", { name: "Start strategy research" }).click();
    await page.getByRole("dialog", { name: "Start strategy research?" }).getByRole("button", { name: "Start" }).click();
    await expect(page.getByText("Strategy work started.")).toBeVisible();
    expect(stage()).toBe("strategy_in_progress");
    await axe(page);
  });

  // fix round 1 (M-1): a brief's federal services risk (as code writes it; the worker builds none in this spec) links the two CFR sections it quotes
  test("the federal services risk links 2 CFR 200.318 and 200.319 among its sources", async ({ page }) => {
    const risk = servicesRiskClaim({ services: { federal: true, quotesRequired: 2, approvedProvider: "no" } }, ["section", 1])!;
    write(`do $$ declare v_brief bigint; begin
      insert into grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, built_at, profile_id,
                                         eligibility_check_id, recommendation_proposed, recommendation_cap, professional_points, test_data)
      select a.client_id, a.workspace_id, a.id, a.opportunity_id, 1, 'ready', repeat('e', 64), now(),
             (select id from grant_funder_profiles where opportunity_id = a.opportunity_id), a.latest_check_id, 'investigate', 'investigate', '["services_federal"]', true
      from grant_applications a where a.id = ${appId} returning id into v_brief;
      insert into grant_brief_claims (client_id, workspace_id, brief_id, section, position, claim_type, text, origin, needs, needed_other)
      select client_id, workspace_id, id, 'risks', 0, 'missing_evidence', ${lit(risk.text)}, 'code', 'grant_professional', ${lit(risk.needed_other!)}
      from grant_strategy_briefs where id = v_brief;
    end $$`);
    await loginWithMfa(page, s1);
    await open(page, `/clients/${clientId}/grants/applications/${appId}/strategy`);
    const row = page.getByRole("region", { name: "The strategy brief" }).getByRole("listitem").filter({ hasText: "Federal buying rules may apply" }).first();
    await row.locator("summary", { hasText: "Sources" }).click();
    await expect(row.getByRole("link", { name: /^2 CFR 200\.318\(c\)\(1\)/ })).toHaveAttribute("href", CFR_200_318.url);
    await expect(row.getByRole("link", { name: /^2 CFR 200\.319\(b\)/ })).toHaveAttribute("href", CFR_200_319.url);
    await axe(page);
  });
});
