import { expect, type Page, test } from "@playwright/test";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { addMemberToAgency, deleteUserByEmail, enrollTotp, superuser } from "./users";

// Grant Phase 5 bridge B1 (spec 2026-11-24, B1-a to B1-g): the documents checklist lists the funder's required documents from the grant's
// approved research and adds them in one press. On the operations fixture `npm run seed:grants-ops` writes into the demo's funding client, this
// spec writes one more test-data grant with its own research (one NOFO page; an attachment rule, a registration rule and a page limit, which
// is not a document) approved by the demo agency, as grants-strategy.spec.ts writes research, and an application on it in the fixture's
// workspace. Its admin sees the block "From the funder's research" with two documents, adds both, and finds them on the checklist as required
// items with the funder's link; the block is gone after. Cleanup removes only what this spec wrote.
const adminEmail = "e2e-grant-research-checklist-admin@example.com";
const COMPANY = "Juniper Bakery Ops (synthetic test data)";
const SOURCE_ID = "fixture-research-checklist";
const GRANT = "TEST DATA: Research Checklist Grant (synthetic)";
const NOFO_URL = "https://www.grants.gov/test-data/grants/fixture-research-checklist/nofo.pdf";
const BUDGET = "Attach a project budget for the full award period.";
const SAM = "Applicants must be registered in SAM.gov before they apply.";
const PAGES = "The project narrative may not exceed 10 pages.";
let admin: Credentials;
let clientId = 0;
let appId = 0;

const lit = (s: string) => `'${s.replaceAll("'", "''")}'`;
const checklist = (page: Page) => page.getByRole("region", { name: "Documents checklist", exact: true });
const research = (page: Page) => checklist(page).getByRole("region", { name: "From the funder's research" });

function removeAll() {
  const mine = `select id from public.grant_opportunities where source_key = 'grants_gov' and source_id = '${SOURCE_ID}'`;
  superuser(`delete from public.grant_applications where opportunity_id in (${mine})`); // its checklist items go with it
  superuser(`delete from public.grant_funder_profiles where opportunity_id in (${mine})`);
  superuser(`delete from public.grant_knowledge_items where source_url = ${lit(NOFO_URL)}`);
  superuser(`delete from public.grant_opportunities where id in (${mine})`);
}

test.describe.serial("checklist items from the funder's research", () => {
  test.beforeAll(async () => {
    removeAll(); // left by an interrupted run
    const [found] = localQuery<{ agency: number; client: number; ws: number; owner: string }>(`
      select c.agency_id as agency, c.id as client, w.id as ws,
        (select m.user_id from agency_members m where m.agency_id = c.agency_id and m.role = 'owner' order by m.created_at limit 1) as owner
      from clients c join agencies g on g.id = c.agency_id join companies k on k.client_id = c.id join grant_workspaces w on w.company_id = k.id
      where g.is_demo and c.name = 'Trifecta Funding (Demo)' and k.name = '${COMPANY}'`);
    clientId = found!.client;
    const record = {
      source_key: "grants_gov", source_id: SOURCE_ID, record_type: "opportunity", data_origin: "fixture", retrieved_from: "tests/e2e/grants-ops-research-checklist.spec.ts",
      title: GRANT, funder_name: "Department of Synthetic Commerce (test data)", official_url: `https://example.org/test-data/grants/${SOURCE_ID}`,
      description: "Written by the research checklist spec. Not a real funding opportunity.", instruments: ["grant"], source_status: "posted",
      applicant_codes: ["22", "23"], close_date: "2029-06-29", close_time_basis: "unknown", attachments: [], detail: true,
    };
    const text = [BUDGET, SAM, PAGES].join(" ");
    // the grant, its NOFO (one section), the research (test data) with three submission rules, and the demo agency's approval of it
    superuser(`do $seed$
      declare v_grant bigint; v_item bigint; v_version bigint; v_section bigint; v_profile bigint;
      begin
        perform set_config('app.grants_seed', 'on', true);
        perform public.grant_opportunity_upsert(${lit(JSON.stringify(record))}::jsonb);
        v_grant := (select id from public.grant_opportunities where source_key = 'grants_gov' and source_id = '${SOURCE_ID}');
        insert into public.grant_knowledge_items (scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label, data_origin, retrieved_from)
        values ('program', v_grant, 'nofo', 'TEST DATA: Research Checklist NOFO', ${lit(NOFO_URL)}, 'public_domain_us_gov', '17 U.S.C. 105; synthetic test data',
                'verified', 'fixture', 'https://www.grants.gov') returning id into v_item;
        insert into public.grant_knowledge_versions (item_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
        values (v_item, repeat('a', 64), 'read', true, '{0}', 'https://www.grants.gov', 'fixture') returning id into v_version;
        insert into public.grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text)
        values (v_version, v_item, 0, 'Submission', 0, char_length(${lit(text)}), repeat('b', 64), ${lit(text)}) returning id into v_section;
        insert into public.grant_funder_profiles (opportunity_id, version, status, inputs_hash, source_version_ids, data_origin, sections_read, sections_total)
        values (v_grant, 1, 'ready', repeat('d', 64), array[v_version], 'fixture', 1, 1) returning id into v_profile;
        insert into public.grant_profile_items (profile_id, position, origin, part, claim_type, text, section_id, quote, char_start, char_end, page, value)
        select v_profile, x.pos, 'extract', 'submission_rule', 'official_requirement', x.t, v_section, x.t, strpos(${lit(text)}, x.t) - 1,
               strpos(${lit(text)}, x.t) - 1 + char_length(x.t), 1, x.v::jsonb
        from (values (0, ${lit(BUDGET)}, '{"kind": "attachment", "name": "Project budget (synthetic)", "doc_kind": "project_budget"}'),
                     (1, ${lit(SAM)}, '{"kind": "registration", "name": "SAM.gov registration (synthetic)"}'),
                     (2, ${lit(PAGES)}, '{"kind": "page_limit", "number": 10, "unit": "pages"}')) x (pos, t, v);
        insert into public.grant_profile_reviews (owner_agency_id, profile_id, inputs_hash, licence_checked, reviewed_by, reviewed_at, approved_by, approved_at)
        values (${found!.agency}, v_profile, repeat('d', 64), true, '${found!.owner}', now(), '${found!.owner}', now());
      end $seed$;`);
    appId = localQuery<{ id: number }>(`insert into grant_applications (client_id, workspace_id, opportunity_id, stage, created_by)
      select ${clientId}, ${found!.ws}, id, 'eligibility_review', '${found!.owner}' from grant_opportunities
      where source_key = 'grants_gov' and source_id = '${SOURCE_ID}' returning id`)[0]!.id;
    const made = await addMemberToAgency(adminEmail, found!.agency, "admin");
    admin = { ...made, totpSecret: await enrollTotp(made.email, made.password) };
  });
  test.afterAll(async () => {
    removeAll();
    await deleteUserByEmail(adminEmail);
  });

  test("the funder's required documents are listed from the approved research, and one press adds them with their citation", async ({ page }) => {
    test.setTimeout(180_000);
    await loginWithMfa(page, admin);
    await page.goto(`/clients/${clientId}/grants/applications/${appId}`);
    await hydrated(page);

    const block = research(page);
    await expect(block).toBeVisible();
    const docs = block.getByRole("list", { name: "Documents the funder asks for" }).getByRole("listitem");
    await expect(docs).toHaveCount(2); // the page limit is a rule about the writing, not a document
    await expect(docs.nth(0)).toContainText("Project budget (synthetic)");
    await expect(docs.nth(0)).toContainText(`“${BUDGET}”`);
    await expect(docs.nth(0).getByRole("link", { name: /The funder's page/ })).toHaveAttribute("href", NOFO_URL);
    await expect(docs.nth(1)).toContainText("SAM.gov registration (synthetic)");
    await expect(block).not.toContainText(PAGES);
    await axe(page);

    await block.getByRole("button", { name: "Add 2 to the checklist" }).click();
    await expect(checklist(page).getByRole("status")).toHaveText("Added 2 items to the checklist.");
    await expect(research(page)).toHaveCount(0);

    const items = checklist(page).getByRole("list", { name: "Checklist items" });
    const budget = items.getByRole("listitem", { name: "Project budget (synthetic)", exact: true });
    await expect(budget).toContainText("Budget · Required · From the funder's research");
    await expect(budget).toContainText("Test data");
    await expect(budget).toContainText(`“${BUDGET}”`);
    await expect(budget.getByRole("link", { name: /Where the funder asks for it/ })).toHaveAttribute("href", NOFO_URL);
    await expect(items.getByRole("listitem", { name: "SAM.gov registration (synthetic)", exact: true })).toContainText("Registration · Required · From the funder's research");
    await axe(page);

    expect(localQuery<{ n: number }>(`select count(*)::int as n from grant_package_items
      where application_id = ${appId} and source = 'funder_research' and required and test_data and profile_item_id is not null`)[0]!.n).toBe(2);
    expect(localQuery<{ after: { added: number } }>(`select after from audit_log where action = 'grant_package_item.import'
      and object_id = '${appId}' order by id desc limit 1`)[0]!.after).toEqual({ added: 2 });
  });
});
