import { type Browser, expect, type Locator, type Page, test } from "@playwright/test";
import { addDays, localDate } from "@/lib/time";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp, superuser } from "./users";

// The Strategy page, and the guide and the assessments on the application page (grant intelligence Phase 3 Task 37; spec §9.1, §10, §11,
// §13, §15.3, §16; task-37-carries.md). This spec's owner and staff S1 join the suite's single agency; S1 is assigned to both workspaces of
// the spec's funding client. beforeAll writes, as the superuser with the seed's setting (test data comes only from seed scripts, GR008): a test
// grant with its NOFO (one section), research approved by the agency, the agency's complete review of its rules, five award records under its
// program, and a grant-level AI rule whose source changed (carry 3); and a second test grant. Cedar (W1) has an application on the first grant
// at strategy_in_progress, NEEDS VERIFICATION (saved through grant_check_save, the service role's writer), with an assessment and a ready brief
// of all twelve sections; and an INELIGIBLE application on the second grant (grant_check_save, no recheck queued). Birch (W2) has an
// application at strategy_approval with a ready brief of two comparables, whose assessment a newer check outdated. Test data is never
// decided Eligible, so no Proceed is ever offered here. Every page passes axe; screenshots go to the plan's own folder (git-ignored).
const ownerEmail = "e2e-grant-strategy-owner@example.com";
const s1Email = "e2e-grant-strategy-s1@example.com";
const CLIENT = "E2E Grant Strategy";
const GRANT = "TEST DATA: Rural Strategy Grant (synthetic e2e)";
const OTHER = "TEST DATA: Coastal Strategy Grant (synthetic e2e)";
const NOFO = "TEST DATA: Rural Strategy NOFO (synthetic e2e)";
const NOFO_URL = "https://www.grants.gov/e2e-strategy/nofo.pdf";
const SHOTS = ".superpowers/sdd/2026-11-15-grant-intelligence-phase-3/screens";
const today = localDate(new Date(), "America/Chicago");
const due = addDays(today, 20);
const DUE_WORDS = new Date(`${due}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" });
const CRITERION = "Applications are scored on the project narrative and the budget.";
const MISSION = "The program supports small businesses in rural areas.";
const CEILING = "Awards of up to $50,000 are made to each small business selected.";
const DEADLINE = `Applications are due by ${DUE_WORDS} at 5 p.m. Eastern Time.`;
const AI_TEXT = "Applicants may use generative AI tools to prepare an application if they disclose that use in the project narrative.";
const REVENUE_QUOTE = "Total revenue for 2025 was $900,000.";
const MISSION_CLAIM = "The customer's revenue of $900,000 comes from a rural supply business.";
const STRENGTH_CLAIM = "The narrative can lead with the rural supply chain the customer runs.";
const LETTER = "Ask for a letter of support from a rural partner.";
const EMPLOYEES = "Confirm the number of employees on the latest payroll.";
const OBJECTIVE = "Aim to serve forty rural shops in the first year.";
const TIME_LEFT = `The earliest deadline in the funder's statement is ${DUE_WORDS}.`;
const AWARD_LINE = "These are public records of money awarded. They are not applications, and they do not show why an applicant was chosen or how many applied.";
const PACKAGE_TIP = "How much of what this application needs is in hand. Time left is shown separately as Preparation time.";
const NOT_PREDICTION = "This is not a prediction of the funder's decision.";
const SUBMISSION = "The client reviews, signs and submits. We never submit or certify for them.";
const GR044 = "Remove the promise or the odds. We never promise an award or state a chance of winning.";
const NOT_IN_SOURCES = "This number is not in the sources you cited. Write each number as a cited source writes it."; // GR031, fix round 1 (T37-a)
// FR-3 fix round 1 (M-6): the points professionalPoints gives this seed: a budget rule (the ceiling), a federal award, and an AI rule not in
// force (its source changed); no cost share, as the assessment's cost share part says (the grant's cost_sharing is false)
const POINTS = [
  "An indirect-cost or other budget rule applies to this grant.", "This is a federal award, so the federal grant rules (2 CFR 200) apply.",
  "The funder's rule on AI-written text limits it, or has not been recorded.",
];
const SECTIONS = [
  "Why the client is eligible", "How closely the project fits the funder's mission", "What the evaluation criteria actually require",
  "What comparable award records show", "Which verified client strengths to emphasize", "Which weaknesses need to be addressed",
  "What documentation and evidence are missing", "Which measurable objectives are realistic", "How the project should be positioned truthfully",
  "Whether the project budget appears feasible", "Which application risks to resolve", "Proceed, investigate further, or decline",
];
let owner: Credentials;
let s1: Credentials;
let clientId = 0;
let grantId = 0;
let cedarApp = 0; // W1, on the grant, NEEDS VERIFICATION, at strategy_in_progress
let ineligibleApp = 0; // W1, on the other grant, INELIGIBLE
let birchApp = 0; // W2, on the grant, at strategy_approval
let unresearchedApp = 0; // W2, on the other grant (no research yet), NEEDS VERIFICATION, before strategy work

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}
const app = (id: number) => `/clients/${clientId}/grants/applications/${id}`;
const strategy = (id: number) => `${app(id)}/strategy`;
async function shots(page: Page, name: string) {
  const style = "nextjs-portal { display: none !important; }";
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style });
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${SHOTS}/${name}-phone.png`, fullPage: true, animations: "disabled", style });
  if (size) await page.setViewportSize(size);
}
async function signIn(browser: Browser, who: Credentials): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await loginWithMfa(page, who);
  return page;
}
// the superuser's statement, with the database's own words when it fails (the CLI prints them on stdout)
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
const guide = (page: Page) => page.getByRole("region", { name: "What to do next" });
const brief = (page: Page) => page.getByRole("region", { name: "The strategy brief" });
const claim = (page: Page, text: string) => brief(page).getByRole("listitem").filter({ hasText: text }).first();
async function sources(page: Page, text: string): Promise<Locator> {
  const row = claim(page, text);
  await row.locator("summary", { hasText: "Sources" }).click();
  return row;
}

// a check as runCheck saves it, through the service role's writer: a first check, run by staff S1 (ruling FR-ag: a person's manual check names
// its person; a manual one with no person is the worker's re-check)
const check = (decision: string, findings: unknown[], at = "now()") => `public.grant_check_save(%APP%, jsonb_build_object('decision', '${decision}', 'reasons', '[]'::jsonb,
  'opportunity_status', 'open', 'readiness', 'on_track', 'days_left', 100, 'opportunity_hash', (select content_hash from public.grant_opportunities where id = %GRANT%),
  'facts_used', '[]'::jsonb, 'engine_version', 'grants-eligibility-1', 'trigger', 'manual', 'checked_by', (select id from auth.users where email = '${s1Email}'),
  'checked_at', ${at}, 'findings', ${sql(findings)}))`;
const COMPONENTS = {
  match: [
    { key: "purpose", assessed: false, points: null, possible: null, reason: "Draft: not yet checked by a person", inputs: {} },
    { key: "recipient_pattern", assessed: false, points: null, possible: null, reason: "Not assessed: fewer than 10 award records have a known recipient type.", inputs: { m: 5, k: 5 } },
    { key: "award_size_stated", assessed: true, points: 10, possible: 10, reason: "The request of $40,000 is inside the stated ceiling of $50,000.", inputs: {} },
    { key: "award_size_pattern", assessed: false, points: null, possible: null, reason: "Not assessed: fewer than 10 award records retrieved.", inputs: {} },
    { key: "place", assessed: false, points: null, possible: null, reason: "Not assessed: the grant states no place.", inputs: {} },
    { key: "cost_share", assessed: true, points: 15, possible: 15, reason: "The grant requires no cost share.", inputs: {} },
  ],
  match_decision: "needs_verification", package_scope: "full",
  // FR-3 fix round 1 (M-6): as packageCount gives them: in hand + missing = total, the brief's two open missing items among the missing
  package_missing: [
    { label: "Client confirmation of the objectives", href: "/" }, { label: "Client confirmation of the budget", href: "/" }, { label: LETTER, href: "/" },
    { label: EMPLOYEES, href: "/" },
  ],
  by_hand: [],
  confidence_reasons: [{ text: "This grant's records are test data.", fix: "Use a live grant for client work." }],
};
const assessment = (checkId: string, o: Record<string, unknown>) => `public.grant_assessment_save(%APP%, jsonb_build_object('eligibility_check_id', ${checkId},
  'brief_id', null, 'package_in_hand', 18, 'package_total', 22, 'research_confidence', 'test_data', 'components', ${sql(COMPONENTS)},
  'inputs_hash', repeat('c', 64), 'engine_version', 'grants-assess-1', 'computed_at', now()) || ${sql(o)})`;
const on = (s: string, appId: string, grant = "v_grant") => s.replaceAll("%APP%", appId).replaceAll("%GRANT%", grant);

async function removeAll() {
  const mine = "select id from public.grant_opportunities where source_id like 'e2e-strategy-%'";
  superuser(`delete from public.grant_ai_use_rules where opportunity_id in (${mine})`);
  superuser(`delete from public.grant_applications where opportunity_id in (${mine})`);
  superuser(`delete from public.grant_jobs where client_id in (select id from public.clients where name = '${CLIENT}')`);
  // grant documents are kept (GR003): the spec's own is disposed of first, as the approved disposal does, so the client goes
  superuser(`do $$ begin perform set_config('app.grant_disposing', 'on', true);
             update public.vault_documents d set status = 'disposed', disposed_at = now() from public.clients c
             where c.id = d.client_id and c.name = '${CLIENT}' and d.status <> 'disposed'; end $$`);
  await deleteClientsNamed(CLIENT);
  superuser(`delete from public.grant_funder_profiles where opportunity_id in (${mine})`);
  superuser(`delete from public.grant_knowledge_items where source_url like 'https://www.grants.gov/e2e-strategy/%'`);
  superuser("delete from public.grant_awards where source_id like 'e2e-strategy-%'");
  superuser(`delete from public.grant_opportunities where id in (${mine})`);
}

test.describe.serial("grant strategy", () => {
  test.beforeAll(async () => {
    await removeAll(); // left by an interrupted run
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
    s1 = await signedUp(s1Email, { role: "staff", clientIds: [clientId] });
    const grant = (sourceId: string, title: string) => sql({
      source_key: "grants_gov", source_id: sourceId, record_type: "opportunity", data_origin: "fixture", retrieved_from: "tests/e2e", title,
      funder_name: "TEST DATA: Rural Strategy Office", opportunity_number: sourceId.toUpperCase(), official_url: `https://example.org/test-data/grants/${sourceId}`,
      source_status: "posted", close_date: "2029-06-29", instruments: ["grant"], assistance_listings: ["10.351"], detail: true, cost_sharing: false,
    });
    const text = [CRITERION, MISSION, CEILING, DEADLINE, AI_TEXT].join(" ");
    write(`do $$ begin perform set_config('app.grants_seed', 'on', true);
      perform public.grant_opportunity_upsert(${grant("e2e-strategy-1", GRANT)});
      perform public.grant_opportunity_upsert(${grant("e2e-strategy-2", OTHER)});
      insert into public.grant_knowledge_items (scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label, data_origin, retrieved_from)
      values ('program', (select id from public.grant_opportunities where source_id = 'e2e-strategy-1'), 'nofo', ${lit(NOFO)}, ${lit(NOFO_URL)}, 'public_domain_us_gov',
              '17 U.S.C. 105; federal notice from www.grants.gov', 'verified', 'fixture', 'https://www.grants.gov');
      perform public.grant_knowledge_version_save(${sql({
        url_fetched: NOFO_URL, http_status: 200, mime: "application/pdf", bytes: 100, raw_sha256: "a".repeat(64), text_hash: "e".repeat(64), text_status: "read", pages: 1,
        page_starts: [0], retrieved_from: "https://www.grants.gov", data_origin: "fixture", retrieved_at: "2026-11-03T15:00:00Z",
        sections: [{ section_no: 0, heading: "Program description", section_kind: "other", page_from: 1, page_to: 1, char_start: 0, char_end: text.length, section_hash: "f".repeat(64), text }],
      })} || jsonb_build_object('item_id', (select id from public.grant_knowledge_items where source_url = ${lit(NOFO_URL)})));
      insert into public.grant_awards (source_id, official_url, content_hash, retrieved_from, data_origin, recipient_name, recipient_classes, amount_obligated_cents,
                                       fiscal_year, assistance_listings, recipient_state, award_date)
      select 'e2e-strategy-aw-' || g, 'https://example.org/test-data/awards/e2e-strategy-' || g, 'x', 'tests/e2e', 'fixture', 'TEST DATA: Cedar Recipient ' || g,
             '{small_business}', 3500000 + 500000 * g, 2025, '{10.351}', 'TX', date '2025-03-01' + g
      from generate_series(1, 5) g;
    end $$`);
    grantId = one<{ id: number }>("select id from grant_opportunities where source_id = 'e2e-strategy-1'").id;
    const otherId = one<{ id: number }>("select id from grant_opportunities where source_id = 'e2e-strategy-2'").id;
    const agency = one<{ agency_id: number }>(`select agency_id from clients where id = ${clientId}`).agency_id;

    // the two workspaces, S1 on both; Cedar's facts (its revenue read from a document), Birch's
    write(`do $$
      declare v_owner uuid := (select id from auth.users where email = '${ownerEmail}'); v_s1 uuid := (select id from auth.users where email = '${s1Email}');
        v_company bigint; v_contact bigint; v_ws bigint; v_doc bigint;
      begin
        insert into companies (client_id, name) values (${clientId}, 'Cedar Supply Co (synthetic)') returning id into v_company;
        insert into contacts (client_id, company_id, first_name, last_name) values (${clientId}, v_company, 'Cora', 'Synthetic') returning id into v_contact;
        insert into grant_workspaces (client_id, company_id, primary_contact_id, created_by) values (${clientId}, v_company, v_contact, v_owner) returning id into v_ws;
        insert into grant_workspace_staff (client_id, workspace_id, user_id) values (${clientId}, v_ws, v_s1);
        insert into vault_documents (client_id, contact_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
        values (${clientId}, v_contact, v_company, 'business_document', 'financial-statement-1.pdf', 'application/pdf', 10, 'stored', 'staff', ${clientId} || '/' || gen_random_uuid())
        returning id into v_doc;
        insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind, text_status) values (${clientId}, v_company, v_ws, v_doc, 'financial_statement', 'read');
        insert into grant_facts (client_id, workspace_id, field_key, claim, value, source, document_id, location, quote, state, confirmed_by, confirmed_at, confirm_note)
        select ${clientId}, v_ws, f.k, f.claim, f.v::jsonb, f.src, case when f.src = 'document' then v_doc end, case when f.src = 'document' then 'Page 2' end,
               case when f.src = 'document' then ${lit(REVENUE_QUOTE)} end, 'confirmed', v_owner, now(), 'Checked against the filing (synthetic)'
        from (values ('entity_type', 'Type of organization: LLC', '"llc"', 'staff_entry'), ('state', 'Based in Texas', '"TX"', 'staff_entry'),
                     ('desired_amount', 'Wants $40,000', '4000000', 'staff_entry'),
                     ('annual_revenue', 'Revenue of $900,000 in 2025', '{"cents": 90000000, "fiscal_year": 2025}', 'document')) f (k, claim, v, src);
        insert into companies (client_id, name) values (${clientId}, 'Birch Works Co (synthetic)') returning id into v_company;
        insert into contacts (client_id, company_id, first_name, last_name) values (${clientId}, v_company, 'Bea', 'Synthetic') returning id into v_contact;
        insert into grant_workspaces (client_id, company_id, primary_contact_id, created_by) values (${clientId}, v_company, v_contact, v_owner) returning id into v_ws;
        insert into grant_workspace_staff (client_id, workspace_id, user_id) values (${clientId}, v_ws, v_s1);
        insert into grant_facts (client_id, workspace_id, field_key, claim, value, source, state, confirmed_by, confirmed_at, confirm_note)
        values (${clientId}, v_ws, 'entity_type', 'Type of organization: LLC', '"llc"', 'staff_entry', 'confirmed', v_owner, now(), 'Checked against the filing (synthetic)');
      end $$`);
    const ws = (company: string) => `(select w.id from grant_workspaces w join companies k on k.id = w.company_id where k.name = '${company}')`;

    // the research (approved by the agency), the rules' review, the award links and the AI rule; then the applications, their checks,
    // assessments and briefs
    write(`do $$
      declare
        v_owner uuid := (select id from auth.users where email = '${ownerEmail}');
        v_grant bigint := ${grantId}; v_other bigint := ${otherId};
        v_text text := ${lit(text)};
        v_section bigint := (select s.id from grant_knowledge_sections s join grant_knowledge_items i on i.id = s.item_id where i.source_url = ${lit(NOFO_URL)});
        v_version bigint := (select current_version_id from grant_knowledge_items where source_url = ${lit(NOFO_URL)});
        v_item bigint := (select id from grant_knowledge_items where source_url = ${lit(NOFO_URL)});
        v_profile bigint; v_req bigint; v_app bigint; v_check bigint; v_brief bigint; v_c bigint;
        v_cedar bigint := ${ws("Cedar Supply Co (synthetic)")}; v_birch bigint := ${ws("Birch Works Co (synthetic)")};
        fact_of record;
      begin
        perform set_config('app.grants_seed', 'on', true);
        insert into grant_funder_profiles (opportunity_id, version, status, inputs_hash, source_version_ids, data_origin, sections_read, sections_total)
        values (v_grant, 1, 'ready', repeat('d', 64), array[v_version], 'fixture', 1, 1) returning id into v_profile;
        insert into grant_profile_items (profile_id, position, origin, part, claim_type, text, section_id, quote, char_start, char_end, page, value)
        select v_profile, x.pos, 'extract', x.part, 'official_requirement', x.t, v_section, x.t, strpos(v_text, x.t) - 1, strpos(v_text, x.t) - 1 + char_length(x.t), 1, x.v
        from (values (0, 'criterion', ${lit(CRITERION)}, '{"points": null, "weight_pct": null, "parent_item_id": null, "scored": true}'::jsonb),
                     (1, 'mission', ${lit(MISSION)}, null), (2, 'budget_rule', ${lit(CEILING)}, '{"kind": "award_ceiling", "amount_cents": 5000000, "pct": null}'),
                     (3, 'submission_rule', ${lit(DEADLINE)}, null), (4, 'ai_use_rule', ${lit(AI_TEXT)}, null)) x (pos, part, t, v);
        insert into grant_profile_reviews (owner_agency_id, profile_id, inputs_hash, licence_checked, reviewed_by, reviewed_at, approved_by, approved_at)
        values (${agency}, v_profile, repeat('d', 64), true, v_owner, now(), v_owner, now());
        insert into grant_requirement_reviews (owner_agency_id, opportunity_id, content_hash, sources_read, eligibility_text_resolved, outcome, reviewed_by, reviewed_at,
                                               approved_by, approved_at)
        select ${agency}, o.id, o.content_hash, jsonb_build_array(jsonb_build_object('url', o.official_url, 'retrieved_on', current_date)), true, 'complete', v_owner, now(),
               v_owner, now()
        from grant_opportunities o where o.id = v_grant;
        insert into grant_requirements (opportunity_id, kind, requirement_text, citation_url, origin, review_state, derived_from_hash)
        select v_grant, 'applicant_type', 'Small businesses may apply', o.official_url, 'source_field', 'approved', o.content_hash from grant_opportunities o where o.id = v_grant
        returning id into v_req;
        insert into grant_award_links (award_id, opportunity_id, match_level) select id, v_grant, 'program' from grant_awards where source_id like 'e2e-strategy-aw-%';
        insert into grant_ai_use_rules (opportunity_id, owner_agency_id, rule, section_id, quote, source_url, item_id, recorded_by, approved_by, approved_at)
        values (v_grant, ${agency}, 'allowed', v_section, ${lit(AI_TEXT)}, ${lit(NOFO_URL)}, v_item, v_owner, v_owner, now());
        update grant_ai_use_rules set source_changed_at = now() where opportunity_id = v_grant;

        -- Cedar on the grant: NEEDS VERIFICATION, its assessment, and a ready brief of all twelve sections
        insert into grant_applications (client_id, workspace_id, opportunity_id, stage) values (${clientId}, v_cedar, v_grant, 'strategy_in_progress') returning id into v_app;
        perform ${on(check("needs_verification", []), "v_app")};
        select latest_check_id into v_check from grant_applications where id = v_app;
        insert into grant_eligibility_findings (workspace_id, check_id, requirement_id, kind, outcome, severity, requirement_text, citation_url, fact_id, explanation)
        values (v_cedar, v_check, v_req, 'applicant_type', 'met', 'hard', 'Small businesses may apply', 'https://example.org/test-data/grants/e2e-strategy-1',
                (select id from grant_facts where workspace_id = v_cedar and field_key = 'entity_type'), 'Small businesses may apply; this customer''s type is LLC');
        perform ${on(assessment("v_check", { match_points: 25, match_possible: 25 }), "v_app")};
        insert into grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, built_at, profile_id, eligibility_check_id,
                                           dropped, section_notes, recommendation_proposed, recommendation_cap, professional_points, awards_used, test_data, requested_by)
        select ${clientId}, v_cedar, v_app, v_grant, 1, 'ready', repeat('b', 64), now() - interval '1 minute', v_profile, v_check, 3,
               '{"weaknesses": "no_supported_claims", "positioning": "all_claims_dropped"}', 'investigate', 'investigate', '["budget_rule", "federal_award", "ai_rule_not_allowed"]',
               (select jsonb_agg(jsonb_build_object('award_id', id, 'rule', 'same program, same recipient type, amount near the request, same state') order by id)
                from grant_awards where source_id in ('e2e-strategy-aw-1', 'e2e-strategy-aw-2', 'e2e-strategy-aw-3')), true, v_owner
        returning id into v_brief;
        insert into grant_brief_claims (client_id, workspace_id, brief_id, section, position, claim_type, text, origin, needs, needed_fact_key, needed_doc_kind, computed)
        values (${clientId}, v_cedar, v_brief, 'eligibility', 0, 'verified_fact', 'Rule met: Small businesses may apply; this customer''s type is LLC', 'code', 'none', null, null, null),
               (${clientId}, v_cedar, v_brief, 'mission_fit', 0, 'verified_fact', ${lit(MISSION_CLAIM)}, 'model', 'none', null, null, null),
               (${clientId}, v_cedar, v_brief, 'criteria', 0, 'official_requirement', ${lit(CRITERION)}, 'code', 'none', null, null, null),
               (${clientId}, v_cedar, v_brief, 'comparable_awards', 0, 'historical_pattern',
                'In the 5 award records retrieved (Assistance Listing 10.351), 5 had a recipient recorded as a small business.', 'code', 'none', null, null,
                '{"pattern_kind": "recipient_class_share", "m": 5, "n": 5, "numbers": {}, "capped": false, "query": {"filters": {}}}'),
               (${clientId}, v_cedar, v_brief, 'strengths', 0, 'reasonable_analysis', ${lit(STRENGTH_CLAIM)}, 'model', 'none', null, null, null),
               (${clientId}, v_cedar, v_brief, 'missing_evidence', 0, 'missing_evidence', ${lit(LETTER)}, 'code', 'none', null, 'support_letter', null),
               (${clientId}, v_cedar, v_brief, 'missing_evidence', 1, 'missing_evidence', ${lit(EMPLOYEES)}, 'code', 'none', 'employees', null, null),
               (${clientId}, v_cedar, v_brief, 'objectives', 0, 'reasonable_analysis', ${lit(OBJECTIVE)}, 'model', 'ask_client', null, null, null),
               (${clientId}, v_cedar, v_brief, 'budget', 0, 'verified_fact', 'The customer''s request is $40,000.', 'code', 'grant_professional', null, null, null),
               (${clientId}, v_cedar, v_brief, 'risks', 0, 'official_requirement', ${lit(TIME_LEFT)}, 'code', 'none', null, null, null),
               (${clientId}, v_cedar, v_brief, 'recommendation', 0, 'reasonable_analysis', 'Investigate further: get the letter of support before the deadline.', 'model', 'none',
                null, null, null);
        insert into grant_brief_claims (client_id, workspace_id, brief_id, section, position, claim_type, text, origin)
        select ${clientId}, v_cedar, v_brief, 'comparable_awards', g, 'verified_fact',
               'TEST DATA: Cedar Recipient ' || g || ', TX, $' || (35000 + 5000 * g) || ', fiscal year 2025. Listed as comparable: same program, same recipient type.', 'code'
        from generate_series(1, 3) g;
        -- each claim's sources
        for fact_of in select c.id, c.section, c.text from grant_brief_claims c where c.brief_id = v_brief loop
          insert into grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, kind, fact_id, finding_id, requirement_id, profile_item_id, award_id, ref_claim_id)
          select ${clientId}, v_cedar, v_brief, fact_of.id, r.kind, r.fact, r.finding, r.req, r.item, r.award, r.claim
          from (values
            ('eligibility', 'finding', null::bigint, (select id from grant_eligibility_findings where check_id = v_check), null::bigint, null::bigint, null::bigint, null::bigint),
            ('mission_fit', 'fact', (select id from grant_facts where workspace_id = v_cedar and field_key = 'annual_revenue'), null, null, null, null, null),
            ('criteria', 'profile_item', null, null, null, (select id from grant_profile_items where profile_id = v_profile and position = 0), null, null),
            ('strengths', 'claim', null, null, null, null, null, (select id from grant_brief_claims where brief_id = v_brief and section = 'mission_fit')),
            ('missing_evidence', 'profile_item', null, null, null, (select id from grant_profile_items where profile_id = v_profile and position = 0), null, null),
            ('objectives', 'profile_item', null, null, null, (select id from grant_profile_items where profile_id = v_profile and position = 1), null, null),
            ('budget', 'fact', (select id from grant_facts where workspace_id = v_cedar and field_key = 'desired_amount'), null, null, null, null, null),
            ('risks', 'profile_item', null, null, null, (select id from grant_profile_items where profile_id = v_profile and position = 3), null, null),
            ('recommendation', 'claim', null, null, null, null, null, (select id from grant_brief_claims where brief_id = v_brief and text = ${lit(LETTER)}))
          ) r (section, kind, fact, finding, req, item, award, claim)
          where r.section = fact_of.section and fact_of.section <> 'comparable_awards';
        end loop;
        insert into grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, kind, award_id)
        select ${clientId}, v_cedar, v_brief, c.id, 'award', a.id from grant_brief_claims c join grant_awards a on a.source_id like 'e2e-strategy-aw-%'
        where c.brief_id = v_brief and c.claim_type = 'historical_pattern';
        insert into grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, kind, award_id)
        select ${clientId}, v_cedar, v_brief, c.id, 'award', a.id from grant_brief_claims c
        join grant_awards a on a.source_id = 'e2e-strategy-aw-' || c.position
        where c.brief_id = v_brief and c.section = 'comparable_awards' and c.claim_type = 'verified_fact';

        -- Cedar on the other grant: INELIGIBLE, with no recheck queued
        insert into grant_applications (client_id, workspace_id, opportunity_id, stage) values (${clientId}, v_cedar, v_other, 'eligibility_review') returning id into v_app;
        perform ${on(check("ineligible", []), "v_app", "v_other")};
        perform ${on(assessment("(select latest_check_id from grant_applications where id = v_app)", { match_points: null, match_possible: null, match_hidden_reason: "ineligible" }), "v_app")};

        -- Birch on the grant: at strategy_approval with a ready brief of two comparables; a newer check outdates its assessment
        insert into grant_applications (client_id, workspace_id, opportunity_id, stage) values (${clientId}, v_birch, v_grant, 'strategy_approval') returning id into v_app;
        perform ${on(check("needs_verification", [], "now() - interval '1 hour'"), "v_app")};
        perform ${on(assessment("(select latest_check_id from grant_applications where id = v_app)", { match_points: 25, match_possible: 25, computed_at: new Date(Date.now() - 3_000_000).toISOString() }), "v_app")};
        perform ${on(check("needs_verification", []), "v_app")};
        insert into grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, built_at, profile_id, recommendation_proposed,
                                           recommendation_cap, awards_used, test_data, requested_by, submitted_by, submitted_at)
        select ${clientId}, v_birch, v_app, v_grant, 1, 'ready', repeat('a', 64), now() - interval '1 minute', v_profile, 'investigate', 'investigate',
               (select jsonb_agg(jsonb_build_object('award_id', id, 'rule', 'same program') order by id) from grant_awards where source_id in ('e2e-strategy-aw-4', 'e2e-strategy-aw-5')),
               true, v_owner, v_owner, now()
        returning id into v_brief;
        insert into grant_brief_claims (client_id, workspace_id, brief_id, section, position, claim_type, text, origin)
        select ${clientId}, v_birch, v_brief, 'comparable_awards', g, 'verified_fact', 'TEST DATA: Cedar Recipient ' || g || '. Listed as comparable: same program.', 'code'
        from generate_series(4, 5) g;
        insert into grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, kind, award_id)
        select ${clientId}, v_birch, v_brief, c.id, 'award', a.id from grant_brief_claims c join grant_awards a on a.source_id = 'e2e-strategy-aw-' || c.position
        where c.brief_id = v_brief;

        -- Birch on the other grant, which has no research yet: NEEDS VERIFICATION, so strategy work can start (fix round 1, I-4)
        insert into grant_applications (client_id, workspace_id, opportunity_id, stage) values (${clientId}, v_birch, v_other, 'eligibility_review') returning id into v_app;
        perform ${on(check("needs_verification", []), "v_app", "v_other")};
      end $$`);
    // no job of this client runs in this spec (nothing here is built by the worker)
    superuser(`delete from public.grant_jobs where client_id = ${clientId}`);
    const apps = localQuery<{ id: number; title: string; company: string }>(`select a.id, o.title, k.name as company from grant_applications a join grant_opportunities o on o.id = a.opportunity_id
      join grant_workspaces w on w.id = a.workspace_id join companies k on k.id = w.company_id where a.client_id = ${clientId}`);
    cedarApp = apps.find((a) => a.title === GRANT && a.company.startsWith("Cedar"))!.id;
    ineligibleApp = apps.find((a) => a.title === OTHER && a.company.startsWith("Cedar"))!.id;
    birchApp = apps.find((a) => a.title === GRANT && a.company.startsWith("Birch"))!.id;
    unresearchedApp = apps.find((a) => a.title === OTHER && a.company.startsWith("Birch"))!.id;
  });
  test.afterAll(async () => {
    await removeAll();
    for (const email of [s1Email, ownerEmail]) await deleteUserByEmail(email);
  });

  test("the application page leads with the guide, one step current, and shows the three assessments in their own row", async ({ page }) => {
    test.setTimeout(120_000); // screenshots at two widths
    await loginWithMfa(page, s1);
    await open(page, app(cedarApp));
    // the guide is the first region on the page, above the three results
    await expect(page.getByRole("main").getByRole("region").first()).toHaveAccessibleName("What to do next");
    await expect(guide(page).locator('[aria-current="step"]')).toHaveCount(1);
    await expect(guide(page).locator('[aria-current="step"]')).toContainText("Ask the client");
    const row = page.getByRole("region", { name: "Assessments" });
    await expect(row).toContainText(/Match: 25 of 25 points assessed\./);
    await expect(row).toContainText("Provisional: eligibility is not confirmed");
    await expect(row).toContainText("18 of 22 in hand");
    await expect(row).toContainText("4 items not in hand yet, listed in How this is calculated."); // FR-3 fix round 1 (M-6): 18 + 4 = 22
    await expect(row.getByRole("button", { name: "Application Readiness" })).toHaveAccessibleDescription(PACKAGE_TIP);
    await expect(row).toContainText("Research Confidence");
    await expect(row).toContainText("This grant's records are test data.");
    await expect(row.locator("summary", { hasText: "How this is calculated" })).toHaveCount(3);
    await row.locator("summary").first().click(); // Grant Match's
    await expect(row).toContainText("Support is judged in the strategy brief and checked by a person at approval.");
    expect(await page.getByRole("main").innerText()).not.toContain("%");
    // FR-3: a check saved with no reason names what is left from its own findings (L11); the days left name their deadline (L13)
    const three = page.getByRole("region", { name: "Status, decision and preparation time" });
    await expect(three).toContainText("This check recorded no reason, and every finding below is met. Next: choose Check eligibility again.");
    await expect(three).toContainText(/\d[\d,]* days left to the close date on the grant's record; this application usually needs 21 days/);
    // the assessments sit under the three results
    const results = await page.getByRole("region", { name: "Status, decision and preparation time" }).boundingBox();
    expect((await row.boundingBox())!.y).toBeGreaterThan(results!.y);
    await expect(page.getByRole("link", { name: "Strategy", exact: true })).toHaveAttribute("href", strategy(cedarApp));
    await axe(page);
    await shots(page, "t37-application");
  });

  test("an INELIGIBLE application shows no match, and the guide offers only Withdraw", async ({ page }) => {
    await loginWithMfa(page, s1);
    await open(page, app(ineligibleApp));
    await expect(page.getByRole("region", { name: "Assessments" })).toContainText("No match shown: this customer does not meet a hard rule of this grant");
    await expect(guide(page).getByRole("listitem")).toHaveCount(1);
    await expect(guide(page)).toContainText("This customer no longer meets a hard rule");
    await expect(guide(page).getByRole("link", { name: "Withdraw" })).toBeVisible();
    await axe(page);
    await open(page, strategy(ineligibleApp));
    await expect(guide(page).getByRole("listitem")).toHaveCount(1);
    await expect(guide(page)).toContainText("This customer no longer meets a hard rule");
    await expect(page.getByRole("button", { name: "Start strategy research" })).toHaveCount(0);
    await axe(page);
  });

  test("an assessment older than the latest check reads Being recalculated", async ({ page }) => {
    await loginWithMfa(page, s1);
    await open(page, app(birchApp));
    await expect(page.getByRole("region", { name: "Assessments" })).toContainText("Being recalculated");
    await expect(page.getByRole("region", { name: "Assessments" })).not.toContainText("Match:");
  });

  test("the Strategy page shows the twelve sections with their labels, sources in place, the award records and the fixed lines", async ({ page }) => {
    test.setTimeout(120_000);
    await loginWithMfa(page, s1);
    await open(page, app(cedarApp));
    await page.getByRole("link", { name: "Strategy", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${strategy(cedarApp)}$`));
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Strategy");
    await expect(page.getByRole("note").filter({ hasText: "Test data" }).first()).toBeVisible(); // F4
    await expect(brief(page).getByRole("heading", { level: 3 })).toHaveText(SECTIONS);
    for (const label of ["Verified fact", "Official requirement", "Historical pattern", "Analysis, not a published rule", "Missing evidence"]) {
      await expect(brief(page).getByRole("button", { name: label, exact: true }).first()).toBeVisible();
    }
    // sources open in place: the fact with its document quote; the official quote with page and link; the award record; what an analysis builds on
    const mission = await sources(page, MISSION_CLAIM);
    await expect(mission).toContainText(`“${REVENUE_QUOTE}”`);
    await expect(mission).toContainText("financial-statement-1.pdf");
    const criteria = await sources(page, `${CRITERION}`);
    await expect(criteria).toContainText(`“${CRITERION}”`);
    await expect(criteria).toContainText("Page 1");
    await expect(criteria.getByRole("link", { name: NOFO })).toHaveAttribute("href", NOFO_URL);
    const award = await sources(page, "TEST DATA: Cedar Recipient 1, TX");
    await expect(award.getByRole("link", { name: "Award record" })).toHaveAttribute("href", "https://example.org/test-data/awards/e2e-strategy-1");
    const strength = await sources(page, STRENGTH_CLAIM);
    await expect(strength).toContainText(MISSION_CLAIM);
    // carry 1: a pattern's sources are a count, with the award list one link away
    const pattern = await sources(page, "In the 5 award records retrieved");
    await expect(pattern.getByRole("link", { name: "5 award records" })).toHaveAttribute("href", `/clients/${clientId}/grants/${grantId}/research#award-records`);
    await expect(brief(page)).toContainText("No supported content for this section.");
    await expect(brief(page)).toContainText("3 statements were removed because they could not be traced to a source.");
    // the comparables, under Award records with the fixed line
    const comparables = brief(page).getByRole("region", { name: "Award records" });
    await expect(comparables).toContainText(AWARD_LINE);
    await expect(comparables).toContainText("3 of the 5 award records retrieved for this program, chosen by these rules, including amounts near the customer's request");
    // carry 2: the days left are worked out now
    await expect(claim(page, TIME_LEFT)).toContainText("20 days left");
    await expect(page.getByRole("main")).toContainText(NOT_PREDICTION);
    await expect(page.getByRole("main")).toContainText(SUBMISSION);
    // carry 3: the AI rule whose source changed is never shown as in force
    await expect(page.getByRole("main")).toContainText("Needs checking: its source document changed");
    await expect(page.getByRole("main")).toContainText("Recorded as Allowed"); // M-3: never a bare label chip
    // carry 4: the terms of art carry their tooltips
    await expect(page.getByRole("button", { name: "Assistance Listing" }).first()).toHaveAccessibleDescription(/federal catalogue number/);
    await expect(page.getByRole("button", { name: "Submit for approval" })).toBeVisible(); // the one primary action
    await axe(page);
    await shots(page, "t37-strategy");
  });

  test("staff add a statement: a promise gets GR044's words, a number its source does not write gets GR031's", async ({ page }) => {
    await loginWithMfa(page, s1);
    await open(page, strategy(cedarApp));
    await page.locator("summary", { hasText: "Add a statement" }).click();
    const form = page.getByRole("form", { name: "Add a statement" });
    const add = async (label: string, text: string) => {
      await form.getByLabel("Section").selectOption({ label: "Which verified client strengths to emphasize" });
      await form.getByLabel("Label").selectOption({ label });
      await form.getByLabel("Statement (required)").fill(text);
      await form.getByRole("checkbox", { name: CEILING }).check();
      await form.getByRole("button", { name: "Add the statement" }).click();
    };
    await add("Analysis, not a published rule", "With this ceiling the award is guaranteed.");
    await expect(form).toContainText(GR044);
    await add("Official requirement", "Awards go up to $500,000 for each small business.");
    await expect(form).toContainText(NOT_IN_SOURCES);
    await add("Analysis, not a published rule", "The narrative should open with the ceiling the funder states.");
    await expect(claim(page, "The narrative should open with the ceiling the funder states.")).toContainText("Added by your agency");
  });

  test("staff record the client's two confirmations (a short note is refused) and accept one missing item; the guide's count drops", async ({ page }) => {
    await loginWithMfa(page, s1);
    await open(page, strategy(cedarApp));
    await expect(guide(page)).toContainText("2 missing items in the strategy brief still open"); // FR-3 (L12)
    const confirm = async (name: string, note: string, summary = page.locator("summary", { hasText: name })) => {
      const form = page.getByRole("form", { name });
      if (!(await form.isVisible())) await summary.click();
      await form.getByLabel("Who confirmed it").fill("Cora Synthetic");
      await form.getByLabel("Their role").fill("Owner of the business");
      await form.getByLabel("How it was confirmed (required)").fill(note);
      await form.getByRole("button", { name: "Record it" }).click();
      return form;
    };
    const short = await confirm("Client confirmation of the objectives", "ok");
    await expect(short).toContainText("Say how it was confirmed, in 10 to 1,000 characters.");
    await confirm("Client confirmation of the objectives", "Read the objectives to the owner on a call.");
    await expect(page.getByRole("region", { name: "Client confirmations and review" })).toContainText("Objectives confirmed by Cora Synthetic");
    await confirm("Client confirmation of the budget", "The owner approved the budget by email.");
    await expect(page.getByRole("region", { name: "Client confirmations and review" })).toContainText("Budget confirmed by Cora Synthetic");
    await confirm(`Accept: ${LETTER}`, "The partner letter is not needed for a first round.",
      page.getByRole("list", { name: "Missing items" }).getByRole("listitem").filter({ hasText: LETTER }).locator("summary"));
    await expect(guide(page)).toContainText("1 missing item in the strategy brief still open");
    // the questions to copy into an email: FR-3 (L47) only what is still open, never the confirmed objectives or the accepted letter
    const questions = guide(page).getByRole("list", { name: "Questions for the client" }).getByRole("listitem");
    await expect(questions).toHaveText([EMPLOYEES]);
    // FR-3 (L48): the brief keeps its words, and says under it what the client accepted since it was built
    await expect(brief(page).getByRole("note").filter({ hasText: "Built before the client accepted going without this:" })).toHaveText(
      `Built before the client accepted going without this: ${LETTER} The brief's words may still ask for it.`);
  });

  test("the professional step lists every point; an admin waives it point by point, and the page says it was not reviewed", async ({ browser, page }) => {
    await loginWithMfa(page, s1);
    await open(page, strategy(cedarApp));
    const review = page.getByRole("region", { name: "Client confirmations and review" });
    await expect(review.getByRole("list", { name: "Points for a grant professional" }).getByRole("listitem")).toHaveCount(POINTS.length);
    await review.locator("summary", { hasText: "Grant professional's review" }).click();
    const staffForm = page.getByRole("form", { name: "Grant professional's review" });
    for (const point of POINTS) await expect(staffForm.getByRole("checkbox", { name: point })).toBeVisible(); // every point, ticked one by one
    await expect(staffForm.getByRole("radio", { name: /Waive/ })).toHaveCount(0); // owners and admins only
    const admin = await signIn(browser, owner);
    await open(admin, strategy(cedarApp));
    await admin.locator("summary", { hasText: "Grant professional's review" }).click();
    const form = admin.getByRole("form", { name: "Grant professional's review" });
    await form.getByRole("radio", { name: /Waive/ }).check();
    for (const point of POINTS) await form.getByRole("checkbox", { name: point }).check();
    await form.getByLabel("Who confirmed it").fill("Owner of the agency");
    await form.getByLabel("Their role").fill("Agency owner");
    await form.getByLabel("How it was confirmed (required)").fill("No grant professional is on hand for this round.");
    await form.getByRole("button", { name: "Record it" }).click();
    await expect(admin.getByRole("main")).toContainText("Not reviewed by a grant professional");
    await axe(admin);
  });

  test("submitted, an admin may approve test data as Investigate but never Proceed, and the page lists what is still open", async ({ browser, page }) => {
    test.setTimeout(120_000);
    await loginWithMfa(page, s1);
    await open(page, strategy(cedarApp));
    await page.getByRole("button", { name: "Submit for approval" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Submitted for approval" })).toBeVisible();
    expect(one<{ stage: string }>(`select stage from grant_applications where id = ${cedarApp}`).stage).toBe("strategy_approval");
    const admin = await signIn(browser, owner);
    await open(admin, strategy(cedarApp));
    const form = admin.getByRole("form", { name: "Approve the brief" });
    await expect(form.getByRole("radio", { name: "Proceed" })).toHaveCount(0);
    await expect(form.getByRole("radio", { name: "Investigate further" })).toBeVisible();
    await expect(form).toContainText("Ready for writing"); // what Proceed would give, and why it is not offered
    await axe(admin);
    await shots(admin, "t37-approve");
    await form.getByRole("radio", { name: "Investigate further" }).check();
    await form.getByLabel("Note").fill("Get the payroll count first.");
    await form.getByRole("button", { name: "Approve" }).click();
    const status = admin.getByRole("region", { name: "Status and approval" });
    await expect(status).toContainText("Investigate further");
    await expect(status).toContainText(EMPLOYEES); // the open item
    await expect(admin.getByRole("form", { name: "Approve the brief" })).toHaveCount(0);
    // T37-c: once nothing is open, Investigate further leads on: the brief is built again from here, after a yes
    const accept = admin.getByRole("list", { name: "Missing items" }).getByRole("listitem").filter({ hasText: EMPLOYEES });
    await accept.locator("summary").click();
    const acceptForm = admin.getByRole("form", { name: `Accept: ${EMPLOYEES}` });
    await acceptForm.getByLabel("Who confirmed it").fill("Cora Synthetic");
    await acceptForm.getByLabel("Their role").fill("Owner of the business");
    await acceptForm.getByLabel("How it was confirmed (required)").fill("The owner will send the payroll count with the application.");
    await acceptForm.getByRole("button", { name: "Record it" }).click();
    await expect(status).toContainText("Nothing listed is still open.");
    await expect(status).not.toContainText(EMPLOYEES);
    await admin.getByRole("button", { name: "Build the brief again" }).click();
    const again = admin.getByRole("dialog", { name: "Build the strategy brief?" });
    await again.getByRole("button", { name: "Build the brief" }).click();
    // final review I-1 (b): the approval and the sign-off queued a re-check, which no worker runs in this spec: refused in GR058's words, nothing
    // moved, until it has run (as the worker would)
    await expect(again.getByRole("alert")).toHaveText("Being recalculated. Try again in a minute.");
    expect(one<{ stage: string }>(`select stage from grant_applications where id = ${cedarApp}`).stage).toBe("strategy_approval");
    superuser(`update public.grant_jobs set status = 'done' where client_id = ${clientId} and kind = 'recheck' and status in ('queued', 'running')`);
    await again.getByRole("button", { name: "Build the brief" }).click();
    await expect(admin.getByRole("status").filter({ hasText: "The brief is being built" })).toBeVisible();
    expect(one<{ stage: string }>(`select stage from grant_applications where id = ${cedarApp}`).stage).toBe("strategy_in_progress");
    expect(one<{ n: number }>(`select count(*)::int as n from grant_strategy_briefs where application_id = ${cedarApp} and status = 'building'`).n).toBe(1);
    superuser(`delete from public.grant_jobs where client_id = ${clientId}`);
  });

  test("an admin approving a second brief as Decline sees Declined with Withdraw offered; under two comparables the line counts rows", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, strategy(birchApp));
    await expect(brief(page).getByRole("region", { name: "Award records" }))
      .toContainText("2 comparable award records are listed. This counts the rows shown here; it is not a pattern.");
    const form = page.getByRole("form", { name: "Approve the brief" });
    await expect(form).toContainText("Ready for writing");
    await form.getByRole("radio", { name: "Decline" }).check();
    await form.getByLabel("Note").fill("The customer's project does not fit this program.");
    await form.getByRole("button", { name: "Approve" }).click();
    const status = page.getByRole("region", { name: "Status and approval" });
    await expect(status).toContainText("Declined");
    await expect(status.getByRole("link", { name: "Withdraw" })).toHaveAttribute("href", `${app(birchApp)}#application-actions`);
    // final review I-4: the guide's last step never says the application is ready for writing after a Decline
    await expect(page.getByRole("region", { name: "What to do next" }).locator("ol[aria-label='Steps'] > li").last()).toContainText("Not ready for writing");
  });

  test("a stale brief says why, offers no Approve, and Build the strategy brief asks for a yes before it starts", async ({ page }) => {
    superuser(`select public.grant_briefs_mark_stale(array(select id from public.grant_strategy_briefs where application_id = ${birchApp}), 'The customer''s facts changed.')`);
    await loginWithMfa(page, owner);
    await open(page, strategy(birchApp));
    await expect(page.getByRole("main")).toContainText("This brief is out of date: the customer's facts changed. Build it again.");
    await expect(page.getByRole("button", { name: "Approve" })).toHaveCount(0);
    await page.getByRole("button", { name: "Build the strategy brief" }).click();
    const dialog = page.getByRole("dialog", { name: "Build the strategy brief?" });
    await expect(dialog).toContainText("AI allowance");
    // final review I-1 (b): the approval queued a re-check, which no worker runs in this spec: the request is refused in GR058's words and
    // nothing moves; once the re-check has run (as the worker would), it starts
    await dialog.getByRole("button", { name: "Build the brief" }).click();
    await expect(dialog.getByRole("alert")).toHaveText("Being recalculated. Try again in a minute.");
    expect(one<{ stage: string }>(`select stage from grant_applications where id = ${birchApp}`).stage).toBe("strategy_approval");
    superuser(`update public.grant_jobs set status = 'done' where client_id = ${clientId} and kind = 'recheck' and status in ('queued', 'running')`);
    await dialog.getByRole("button", { name: "Build the brief" }).click();
    await expect(page.getByRole("status").filter({ hasText: "The brief is being built" })).toBeVisible();
    expect(one<{ n: number }>(`select count(*)::int as n from grant_strategy_briefs where application_id = ${birchApp} and status = 'building'`).n).toBe(1);
    expect(one<{ stage: string }>(`select stage from grant_applications where id = ${birchApp}`).stage).toBe("strategy_in_progress");
    superuser(`delete from public.grant_jobs where client_id = ${clientId}`);
    await axe(page);
  });

  test("I-4: Start strategy research shows owners and admins the most the first research may cost; staff are not shown a figure", async ({ browser, page }) => {
    await loginWithMfa(page, owner);
    await open(page, strategy(unresearchedApp));
    await page.getByRole("button", { name: "Start strategy research" }).click();
    const dialog = page.getByRole("dialog", { name: "Start strategy research?" });
    await expect(dialog).toContainText(/Up to \$[\d,.]+ to read the documents|Nothing new to read in the documents as we last stored them/);
    await expect(dialog).not.toContainText("This will use part of this month's AI allowance");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    const staff = await signIn(browser, s1);
    await open(staff, strategy(unresearchedApp));
    await staff.getByRole("button", { name: "Start strategy research" }).click();
    const asked = staff.getByRole("dialog", { name: "Start strategy research?" });
    await expect(asked).toContainText("This will use part of this month's AI allowance. Continue?");
    await expect(asked).not.toContainText("$");
    await asked.getByRole("button", { name: "Cancel" }).click();
    expect(one<{ stage: string }>(`select stage from grant_applications where id = ${unresearchedApp}`).stage).toBe("client_information_needed"); // nothing started
  });

  test("the Funder research page shows the rule whose source changed as needing checking, not in force", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/grants/${grantId}/research`);
    const panel = page.getByRole("region", { name: "Rule on AI-written text" });
    await expect(panel).toContainText("Needs checking: its source document changed");
    await expect(panel).toContainText("Recorded as Allowed"); // M-3
    await expect(panel).not.toContainText("In force for this grant");
    // M-2: the grant page says the same, never "not recorded"
    await open(page, `/clients/${clientId}/grants/${grantId}`);
    await expect(page.getByRole("main")).toContainText("Needs checking: its source document changed");
  });

  test("re-review M-6: research still building is never started again; Start strategy research only moves the application, says so and offers the recovery", async ({ page }) => {
    const opportunity = one<{ id: number }>(`select opportunity_id as id from grant_applications where id = ${unresearchedApp}`).id;
    superuser(`delete from public.grant_jobs where client_id = ${clientId}`);
    superuser(`do $$ begin
        perform set_config('app.grants_seed', 'on', true);
        insert into public.grant_funder_profiles (opportunity_id, version, status, inputs_hash, source_version_ids, data_origin, sections_read, sections_total)
        values (${opportunity}, 1, 'building', repeat('e', 64), '{}', 'fixture', 0, 1);
      end $$`);
    await loginWithMfa(page, owner);
    await open(page, strategy(unresearchedApp));
    await page.getByRole("button", { name: "Start strategy research" }).click();
    const dialog = page.getByRole("dialog", { name: "Start strategy research?" });
    await expect(dialog).toContainText("The funder research already exists, so nothing more is read now.");
    await dialog.getByRole("button", { name: "Start" }).click();
    // the move refreshes the page and Start strategy research leaves it; its words stay in the page-level status line (Task 42c carry)
    await expect.poll(() => one<{ stage: string }>(`select stage from grant_applications where id = ${unresearchedApp}`).stage).toBe("strategy_in_progress");
    await expect(page.getByRole("main")).toContainText("Stage: Strategy in progress");
    await expect(page.getByRole("status").filter({ hasText: "Strategy work started." })).toHaveText("Strategy work started.");
    await expect(page.getByRole("status").filter({ hasText: "Strategy work started." })).toBeFocused(); // focus is never lost to the page
    await expect(page.getByRole("main")).not.toContainText("Research started");
    expect(one<{ n: number }>(`select count(*)::int as n from grant_jobs where client_id = ${clientId}`).n).toBe(0); // nothing queued
    // carries T37-m6-a and T37-m6-b: the version stuck building is recovered from here, as from the Funder research page
    await expect(page.getByRole("button", { name: "Research this funder" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Start strategy research" })).toHaveCount(0);
    await axe(page);
    // Task 42d (task-42c-review.md Minor 1): the words are the action's only: leaving the page and coming back (in-app, so the grants layout and
    // its words stay mounted) shows none of them, and focus is not moved to the empty line
    await page.getByRole("link", { name: /^Back to / }).first().click();
    await expect(page).not.toHaveURL(/\/strategy$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/strategy$/);
    await expect(page.getByRole("button", { name: "Research this funder" })).toBeVisible();
    await expect(page.locator("#action-status")).toHaveText("");
    await expect(page.locator("#action-status")).not.toBeFocused();
  });
});
