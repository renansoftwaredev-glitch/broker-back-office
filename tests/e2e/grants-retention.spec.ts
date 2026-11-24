import { expect, type Page, test } from "@playwright/test";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa, openMenu } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp, superuser } from "./users";

// The Retention page (grant intelligence Task 12, spec §4.3.2, §10; R4, rulings T12-b, T12-c, T12-e, T12-g). This spec's own owner and one
// staff member S1 (each with a TOTP factor of their own) join the suite's single agency; S1 is assigned to this spec's funding client. Two
// synthetic companies each have a grant workspace with one stored grant-evidence document (rows only: their files are never read): X's has
// no rule yet; Z's has the spec's own rule "Ended contract", 1 month from a contract end of Dec 1, 2019, so it is due for disposal. The
// owner adds a federal rule (36 months from the final financial report), applies it to X and sees the document unknown until that date is
// entered; enters it and sees the date with its reasons; then removes the rule, which asks first and says what it removed (fix round 1).
// Z's document offers Confirm disposal, whose dialog opens on Cancel, says it is for good and needs a note. Task 23b (Task 20 review M-7): a
// rule for the applications that reached Awarded is added, reads with its stage and stays a stage rule when saved again; an application's
// own assignment of it is listed as that application's (by its grant) and its date is saved on it, never on the workspace. Staff get the
// house 404. Focus never drops to the page; every state passes axe; screenshots go to the plan's own folder
// (git-ignored, never staged). The rules are agency-wide, so their names are this spec's own and they are removed afterwards.
const ownerEmail = "e2e-grant-retention-owner@example.com";
const s1Email = "e2e-grant-retention-s1@example.com";
const CLIENT = "E2E Grant Retention";
const COMPANY = "Harbor Seeds Co (synthetic)";
const OLD = "Old Mill Co (synthetic)";
const RULE = "Federal award records (synthetic e2e)";
const PAST_RULE = "Ended contract (synthetic e2e)";
const STAGE_RULE = "Awarded grant files (synthetic e2e)";
const GRANT = "Harbor Rural Grant (synthetic e2e retention)";
const SHOTS = ".superpowers/sdd/2026-11-13-grant-intelligence/screens";
let owner: Credentials;
let s1: Credentials;
let clientId = 0;
let dz = 0;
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
  if (size) await page.setViewportSize(size);
}

const notBody = async (page: Page) => expect(await page.evaluate(() => document.activeElement !== document.body && document.activeElement !== null)).toBe(true);

// Grant documents are kept (grants Task 4, GR003): the spec's own are disposed of first, as the approved disposal does, so the client goes.
async function removeAll() {
  superuser(`do $$ begin perform set_config('app.grant_disposing', 'on', true);
             update public.vault_documents d set status = 'disposed', disposed_at = now() from public.clients c
             where c.id = d.client_id and c.name = '${CLIENT}' and d.status <> 'disposed'; end $$`);
  superuser(`delete from public.grant_retention_policies where name in ('${RULE}', '${PAST_RULE}', '${STAGE_RULE}')`); // their assignments with them
  superuser(`delete from public.grant_applications where opportunity_id in (select id from public.grant_opportunities where source_id = 'e2e-retention-stage')`); // T20-d
  await deleteClientsNamed(CLIENT);
  superuser(`delete from public.grant_opportunities where source_id = 'e2e-retention-stage'`);
}

test.describe.serial("grant retention", () => {
  test.beforeAll(async () => {
    await removeAll(); // left by an interrupted run
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
    s1 = await signedUp(s1Email, { role: "staff", clientIds: [clientId] });
    const [made] = localQuery<{ wz: number }>(`
      with x as (insert into companies (client_id, name) values (${clientId}, '${COMPANY}') returning client_id, id),
      z as (insert into companies (client_id, name) values (${clientId}, '${OLD}') returning client_id, id),
      cx as (insert into contacts (client_id, company_id, first_name, last_name) select client_id, id, 'Ines', 'Synthetic' from x returning client_id, company_id, id),
      cz as (insert into contacts (client_id, company_id, first_name, last_name) select client_id, id, 'Zed', 'Synthetic' from z returning client_id, company_id, id),
      w as (insert into grant_workspaces (client_id, company_id, primary_contact_id, created_by)
            select client_id, company_id, id, (select id from auth.users where email = '${ownerEmail}') from (select * from cx union all select * from cz) k
            returning client_id, company_id, id)
      select (select w.id from w join z on z.id = w.company_id) as wz`);
    const [doc] = localQuery<{ id: number }>(`
      with d as (insert into vault_documents (client_id, contact_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
                 select w.client_id, w.primary_contact_id, w.company_id, 'grant_evidence', case when w.id = ${made!.wz} then 'grant-evidence-2.pdf' else 'grant-evidence-1.pdf' end,
                        'application/pdf', 10, 'stored', 'staff', w.client_id || '/' || gen_random_uuid()
                 from grant_workspaces w where w.client_id = ${clientId}
                 returning client_id, company_id, id, file_name),
      g as (insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind)
            select d.client_id, d.company_id, w.id, d.id, 'financial_statement' from d join grant_workspaces w on w.client_id = d.client_id and w.company_id = d.company_id
            returning vault_document_id)
      select d.id from d where d.file_name = 'grant-evidence-2.pdf'`);
    localQuery(`
      with p as (insert into grant_retention_policies (owner_agency_id, name, basis, period_months, starts_on_event, active, approved_by, approved_at)
                 select c.agency_id, '${PAST_RULE}', 'contract', 1, 'contract_end', true, (select id from auth.users where email = '${ownerEmail}'), now()
                 from clients c where c.id = ${clientId} returning id)
      insert into grant_retention_assignments (client_id, workspace_id, policy_id, event_date) select ${clientId}, ${made!.wz}, id, '2019-12-01' from p returning id`);
    dz = doc!.id;
    base = `/clients/${clientId}/grants/retention`;
  });
  test.afterAll(async () => {
    await removeAll(); // its companies, contacts, workspaces, documents and the spec's rules with it
    for (const email of [s1Email, ownerEmail]) await deleteUserByEmail(email);
  });

  test("the owner adds a federal rule, applies it to a customer and enters its date: the keep-until with its reasons", async ({ page }) => {
    test.setTimeout(90_000); // one journey with screenshots at two widths
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}`);
    await openMenu(page); // UI-1: the menu's other groups are folded
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Retention", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${base}$`));
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Retention");
    const docs = page.getByRole("region", { name: /^Documents/ });
    const dx = docs.getByRole("listitem", { name: "grant-evidence-1.pdf" });
    await expect(dx).toContainText("No retention rule assigned"); // T12-e: no default period, and it is kept
    await expect(dx).toContainText(COMPANY);
    await expect(dx).toContainText("Not scanned for malware"); // foundation check D3: as the Documents tab and the vault say it
    await expect(dx.getByRole("button", { name: /^Confirm disposal/ })).toHaveCount(0);
    await axe(page);

    const add = page.getByRole("region", { name: "Add a rule" });
    await expect(add.getByLabel("Months to keep")).toHaveValue(""); // T12-e: never a default period
    await add.getByLabel("Name").fill(RULE);
    await add.getByLabel("Comes from").selectOption({ label: "Federal award rule" });
    await add.getByLabel("Months to keep").fill("36");
    await add.getByLabel("Counted from").selectOption({ label: "Final financial report date" });
    await add.getByLabel("On: it keeps documents now").check();
    await add.getByRole("button", { name: "Add rule" }).click();
    await expect(add.getByRole("status")).toHaveText(`Added ${RULE}. Apply it to a customer next.`);
    await notBody(page);
    const rule = page.getByRole("region", { name: /^Rules/ }).getByRole("listitem", { name: RULE });
    await expect(rule).toContainText("36 months (3 years) from the final financial report date");
    await expect(rule).toContainText("Federal award rule");
    await expect(rule.getByText("On", { exact: true })).toBeVisible(); // the chip itself (fix round 1, M8)

    const apply = page.getByRole("region", { name: "Apply a rule" });
    await apply.getByLabel("Customer").selectOption({ label: COMPANY });
    await apply.getByLabel("Rule", { exact: true }).selectOption({ label: RULE });
    await expect(apply.getByLabel("Documents")).toHaveValue(""); // every document of the customer
    await apply.getByRole("button", { name: "Apply rule" }).click();
    await expect(apply.getByRole("status")).toHaveText("Applied. Each document's keep-until is updated above.");
    await notBody(page);
    await expect(dx).toContainText("Unknown until the final financial report date is entered");
    await expect(dx).toContainText(`Rules that apply: ${RULE}`);
    await axe(page);

    // T12-b: the date is entered on the rule where it applies
    const assigned = page.getByRole("region", { name: "Where rules apply" }).getByRole("group", { name: COMPANY }).getByRole("listitem", { name: RULE });
    await expect(assigned).toContainText("Every document");
    await assigned.getByLabel("Final financial report date").fill("2026-01-15");
    await assigned.getByRole("button", { name: `Save date: ${RULE}` }).click();
    await expect(assigned.getByRole("status")).toHaveText("Saved. The keep-until dates are updated above.");
    await notBody(page);
    await expect(dx).toContainText("Keep until Jan 15, 2029");
    await expect(dx).toContainText(`Decided by ${RULE}: 36 months (3 years) from the final financial report date, Jan 15, 2026`);
    await expect(dx.getByRole("button", { name: /^Confirm disposal/ })).toHaveCount(0);
    const [audit] = localQuery<{ n: number }>(
      `select count(*)::int as n from audit_log where action = 'grant_retention.assign' and client_id = ${clientId} and after ->> 'event_date' = '2026-01-15'`,
    );
    expect(audit!.n).toBe(1);
    await axe(page);
    await shots(page, "retention");

    // fix round 1 (M1, ruling T12-l): Remove asks first, then says what it removed and the date it had; the notice takes the focus
    const where = page.getByRole("region", { name: "Where rules apply" }).getByRole("group", { name: COMPANY });
    await assigned.getByRole("button", { name: `Remove ${RULE} from ${COMPANY}` }).click();
    const remove = page.getByRole("dialog", { name: `Remove ${RULE} from ${COMPANY}?` });
    await expect(remove).toContainText("Documents it keeps may become due for disposal. Nothing is disposed of until an owner or admin confirms it.");
    await expect(remove.getByRole("button", { name: "Cancel" })).toBeFocused();
    await axe(page);
    await remove.getByRole("button", { name: "Remove rule" }).click();
    await expect(remove).toHaveCount(0);
    await expect(assigned).toHaveCount(0);
    const removed = where.getByRole("status");
    await expect(removed).toHaveText(`Removed ${RULE} from ${COMPANY}. Its final financial report date was Jan 15, 2026. Apply it again to restore it.`);
    await expect(removed).toBeFocused();
    await expect(where).toContainText("No retention rule assigned, so its documents are kept.");
    await expect(dx).toContainText("No retention rule assigned");
    await axe(page);
  });

  test("a document past its keep-until is due: Confirm disposal says it is for good, needs a note, then disposes of it", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, base);
    const docs = page.getByRole("region", { name: /^Documents/ });
    const row = docs.getByRole("listitem", { name: "grant-evidence-2.pdf" });
    await expect(row).toContainText("Due for disposal");
    await expect(row).toContainText("Keep until Jan 1, 2020");
    await expect(row).toContainText(`Decided by ${PAST_RULE}: 1 month from the contract end date, Dec 1, 2019`);
    await row.getByRole("button", { name: "Confirm disposal: grant-evidence-2.pdf" }).click();
    const ask = page.getByRole("dialog", { name: "Dispose of grant-evidence-2.pdf?" });
    await expect(ask).toContainText("Disposal deletes the file for good and cannot be undone.");
    await expect(ask.getByRole("button", { name: "Cancel" })).toBeFocused(); // fix round 1 (M4)
    await axe(page);

    // never without the note
    await ask.getByRole("button", { name: "Dispose of it for good" }).click();
    await expect(ask.getByLabel("Why it can be disposed of")).toBeFocused();
    await expect(ask).toContainText("Say why it can be disposed of");
    const [kept] = localQuery<{ status: string }>(`select status from vault_documents where id = ${dz}`);
    expect(kept!.status).toBe("stored");
    await ask.getByLabel("Why it can be disposed of").fill("The customer contract ended in 2019 and its one-month period is over (synthetic).");
    await ask.getByRole("button", { name: "Dispose of it for good" }).click();
    await expect(ask).toHaveCount(0);
    const notice = docs.getByRole("status");
    await expect(notice).toHaveText("grant-evidence-2.pdf was disposed of. The vault's daily run removes its file.");
    await expect(notice).toBeFocused();
    await expect(row).toHaveCount(0);
    const [gone] = localQuery<{ status: string; note: string }>(
      `select d.status, (select a.after ->> 'note' from audit_log a where a.action = 'grant_document.dispose' and a.object_id = '${dz}') as note
       from vault_documents d where d.id = ${dz}`,
    );
    expect(gone).toEqual({ status: "disposed", note: "The customer contract ended in 2019 and its one-month period is over (synthetic)." });
    await axe(page);
  });

  test("Task 23b (M-7): a rule for the applications that reached Awarded reads with its stage, stays one, and an application's own rule is that application's", async ({ page }) => {
    test.setTimeout(90_000); // one journey with screenshots at two widths
    // X's application on a synthetic test record, as the seed scripts write records (app.grants_seed on for their own transaction)
    const record = JSON.stringify({ source_key: "grants_gov", source_id: "e2e-retention-stage", data_origin: "fixture", retrieved_from: "tests/e2e/grants-retention.spec.ts",
      record_type: "opportunity", title: GRANT, official_url: "https://grants.gov/search-results-detail/e2e-retention-stage", instruments: ["grant"],
      source_status: "posted", close_date: "2027-06-01", close_time_basis: "unknown", applicant_codes: ["22", "23"], attachments: [] }).replaceAll("'", "''");
    superuser(`do $$ begin perform set_config('app.grants_seed', 'on', true); perform public.grant_opportunity_upsert('${record}'::jsonb); end $$`);
    const [app] = localQuery<{ id: number; ws: number }>(`insert into grant_applications (client_id, workspace_id, opportunity_id)
      select w.client_id, w.id, (select id from grant_opportunities where source_id = 'e2e-retention-stage')
      from grant_workspaces w join companies k on k.id = w.company_id where w.client_id = ${clientId} and k.name = '${COMPANY}' returning id, workspace_id as ws`);
    const policy = () => localQuery<{ applies_to: string; applies_stage: string | null }>(`select applies_to, applies_stage from grant_retention_policies where name = '${STAGE_RULE}'`)[0];

    await loginWithMfa(page, owner);
    await open(page, base);
    const add = page.getByRole("region", { name: "Add a rule" });
    await add.getByLabel("Name").fill(STAGE_RULE);
    await add.getByLabel("Comes from").selectOption({ label: "Funder's terms" });
    await add.getByLabel("Months to keep").fill("36");
    await add.getByLabel("Counted from").selectOption({ label: "Award closeout date" });
    await add.getByLabel("Applies to").selectOption({ label: "Reached Awarded" });
    await add.getByLabel("On: it keeps documents now").check();
    await add.getByRole("button", { name: "Add rule" }).click();
    await expect(add.getByRole("status")).toHaveText(`Added ${STAGE_RULE}. Apply it to a customer next.`);
    expect(policy()).toEqual({ applies_to: "stage", applies_stage: "awarded" }); // never sent as all documents (M-7)
    const rule = page.getByRole("region", { name: /^Rules/ }).getByRole("listitem", { name: STAGE_RULE });
    // its summary line names the stage, never "All grant documents" (the edit form below lists that option)
    await expect(rule.getByText("Funder's terms · 36 months (3 years) from the award closeout date · Applications that reached Awarded", { exact: true })).toBeVisible();

    // saved again through its own form, it stays a stage rule
    await rule.getByText(`Edit ${STAGE_RULE}`).click();
    await expect(rule.getByLabel("Applies to")).toHaveValue("stage:awarded");
    await rule.getByRole("button", { name: "Save rule" }).click();
    await expect(rule.getByRole("status")).toContainText("Saved.");
    expect(policy()).toEqual({ applies_to: "stage", applies_stage: "awarded" });

    // an application's own assignment of the rule (no form makes one yet: Task 20's database does) is that application's
    localQuery(`insert into grant_retention_assignments (client_id, workspace_id, application_id, policy_id)
      select ${clientId}, ${app!.ws}, ${app!.id}, id from grant_retention_policies where name = '${STAGE_RULE}' returning id`);
    await open(page, base);
    const assigned = page.getByRole("region", { name: "Where rules apply" }).getByRole("group", { name: COMPANY }).getByRole("listitem", { name: STAGE_RULE });
    await expect(assigned).toContainText(`Application: ${GRANT} · Every document`);
    await assigned.getByLabel("Award closeout date").fill("2026-03-31");
    await assigned.getByRole("button", { name: `Save date: ${STAGE_RULE}` }).click();
    await expect(assigned.getByRole("status")).toHaveText("Saved. The keep-until dates are updated above.");
    await notBody(page);
    const rows = localQuery<{ application_id: number | null; event_date: string | null }>(
      `select a.application_id, a.event_date::text from grant_retention_assignments a join grant_retention_policies p on p.id = a.policy_id where p.name = '${STAGE_RULE}'`);
    expect(rows).toEqual([{ application_id: app!.id, event_date: "2026-03-31" }]); // the application's, and no workspace assignment
    await axe(page);
    await shots(page, "retention-stage");
  });

  test("staff have no Retention link, and its address is the house 404", async ({ page }) => {
    await loginWithMfa(page, s1);
    await open(page, `/clients/${clientId}`);
    await openMenu(page); // UI-1: the menu's other groups are folded
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Retention", exact: true })).toHaveCount(0);
    const response = await page.goto(base);
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1, name: "We could not find that page" })).toBeVisible();
    await expect(page.getByText(RULE)).toHaveCount(0);
  });
});
