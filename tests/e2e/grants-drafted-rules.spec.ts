import { expect, type Locator, type Page, test } from "@playwright/test";
import { addDays, localDate } from "@/lib/time";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp, superuser } from "./users";

// Drafted rules from research approval to the requirement review (grant intelligence Phase 3 Task 26b; spec §8.3 step 4, §15.2; task-25-review.md
// §4). This spec's owner and S (staff, assigned to Birch's workspace) join the suite's single agency. beforeAll writes, as the seed scripts
// write test data (app.grants_seed on for their own transaction): a fixture Grants.gov record read in full, with one eligibility sentence; its
// NOFO with its text stored; and the worker's research of it (grant_profile_save), two eligibility statements quoting the NOFO. S checks
// Birch against the grant and saves the research review: its owners and admins are told it waits (§15.2), and the owner approves it, which
// drafts two pending rules. They wait on the requirement review, each with its quote, document, page and link (a reset one with its note),
// and on the Review page, whose total equals the menu's count. S completes the requirement review; its approval is refused in GR012's words
// until each drafted rule is decided; one approved and one rejected, it is approved with no second save (fix round 1, T26b-a: a drafted rule
// resolved no sentence, so its rejection reopens nothing), and the grant worker checks Birch again. Fix round 1 (I-1): before the research
// review is saved, Review lists the research through this agency's open application, and its total equals the menu's count. axe passes on
// the requirement review and Review pages. Cleanup deletes the application and drafted rules, the research, the NOFO, the client, then the grant.
const ownerEmail = "e2e-grant-drafted-owner@example.com";
const staffEmail = "e2e-grant-drafted-staff@example.com";
const CLIENT = "E2E Grant Drafted Rules";
const BIRCH = "Birch Tool Works (synthetic)";
const SOURCE_ID = "e2e-drafted-rules";
const GRANT = "TEST DATA: Drafted Rules Grant (synthetic e2e)";
const OFFICIAL = "https://example.org/test-data/grants/e2e-drafted-rules";
const NOFO_URL = "https://www.grants.gov/e2e-drafted-rules/nofo.pdf";
const NOFO = "TEST DATA: Drafted rules NOFO (synthetic e2e)";
const SENTENCE = "Funds may be used for equipment.";
const WHO = "Only small businesses may apply for this program award.";
const WHERE = "Applicants must be located in Ohio or Pennsylvania.";
const NOFO_TEXT = `Section C. Eligibility. ${WHO} ${WHERE}`;
const WHO_RULE = "Applicants: Small businesses (23)";
const WHERE_RULE = "Located in OH, PA";
const RESET = "The funder research changed. Check this rule again.";
const WAITING = `Funder research for ${GRANT} is waiting for your approval`;
const GR012 = "Approve or reject each staff or drafted rule on this grant before approving the review.";
const GR013 = "This grant changed after the review was saved. Save the review again before approving it.";
const today = localDate(new Date(), "America/Chicago");
let owner: Credentials;
let staff: Credentials;
let clientId = 0;
let workspaceId = 0;
let grantId = 0;
let base = "";

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}
// one region at desktop and phone width, into the plan's own folder (git-ignored, never staged)
const SHOTS = ".superpowers/sdd/2026-11-15-grant-intelligence-phase-3/screens";
async function shot(region: Locator, name: string) {
  const page = region.page();
  const size = page.viewportSize();
  // FR-3 (L9): Next.js's dev indicator (its <nextjs-portal> element) is hidden for the capture, as the other grant specs' shots do
  const style = "nextjs-portal { display: none !important; }";
  await region.screenshot({ path: `${SHOTS}/${name}.png`, animations: "disabled", style });
  await page.setViewportSize({ width: 390, height: 844 });
  await region.screenshot({ path: `${SHOTS}/${name}-phone.png`, animations: "disabled", style });
  if (size) await page.setViewportSize(size);
}
const sql = (v: unknown) => `'${JSON.stringify(v).replaceAll("'", "''")}'::jsonb`;
// a review notice is filed under each person's first funding client of the agency, which may be another spec's: counted in every client of
// this spec's agency (as grants-review.spec.ts)
const told = (email: string, text: string) =>
  localQuery<{ n: number }>(`select count(*)::int as n from notifications n join auth.users u on u.id = n.user_id
    where u.email = '${email}' and n.text = '${text.replaceAll("'", "''")}'
      and n.client_id in (select id from clients where agency_id = (select agency_id from clients where id = ${clientId}))`)[0]!.n;
const drafted = () =>
  localQuery<{ kind: string; review_state: string }>(`select kind, review_state from grant_requirements where opportunity_id = ${grantId} and origin = 'document_extract' order by id`);
const checks = () =>
  localQuery<{ trigger: string; decision: string }>(`select c.trigger, c.decision from grant_eligibility_checks c join grant_applications a on a.id = c.application_id
    where a.opportunity_id = ${grantId} and a.workspace_id = ${workspaceId} order by c.id`);
// The menu's count and the Review page's total, read on one load: "equal", or both numbers. The menu's count arrives after the page (this
// spec's items make it at least 1, so the link always names it); textContent, not innerText: the meta line's style changes its case.
async function reviewCounts(page: Page) {
  await open(page, `${base}/review`);
  const link = page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /^Review \(\d+ waiting\)$/ });
  const menu = /\((\d+) waiting\)/.exec((await link.textContent()) ?? "")?.[1] ?? "0";
  const meta = await page.getByRole("main").getByText(/^(\d+ items? waiting|Nothing waiting)$/).textContent();
  const total = /^(\d+) items? waiting$/.exec(meta?.trim() ?? "")?.[1] ?? "0";
  return menu === total ? "equal" : `the menu says ${menu}, the page ${total}`;
}
// the grant worker, run until none of this client's jobs waits
async function work(page: Page) {
  await expect.poll(async () => {
    const worked = await page.request.post("/api/grants/worker", { headers: { Authorization: `Bearer ${process.env.WORKER_SECRET}` } });
    expect(worked.status()).toBe(200);
    return localQuery<{ n: number }>(`select count(*)::int as n from grant_jobs where client_id = ${clientId} and status in ('queued', 'running')`)[0]!.n;
  }, { timeout: 60_000, intervals: [500, 1_000, 2_000] }).toBe(0);
}

const GRANT_IDS = `(select id from public.grant_opportunities where source_id = '${SOURCE_ID}')`;
async function removeAll() {
  superuser(`delete from public.grant_applications where opportunity_id in ${GRANT_IDS}`); // T20-d: before the client goes
  superuser(`delete from public.grant_requirements where opportunity_id in ${GRANT_IDS}`);
  superuser(`delete from public.grant_funder_profiles where opportunity_id in ${GRANT_IDS}`);
  superuser(`delete from public.grant_knowledge_items where source_url = '${NOFO_URL}'`);
  superuser(`delete from public.grant_jobs where client_id in (select id from public.clients where name = '${CLIENT}')`);
  await deleteClientsNamed(CLIENT);
  superuser(`delete from public.grant_opportunities where source_id = '${SOURCE_ID}'`);
}

test.describe.serial("drafted rules", () => {
  test.beforeAll(async () => {
    await removeAll(); // left by an interrupted run
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
    staff = await signedUp(staffEmail, { role: "staff", clientIds: [clientId] });
    const [made] = localQuery<{ id: number }>(`
      with k as (insert into companies (client_id, name) values (${clientId}, '${BIRCH}') returning client_id, id),
      c as (insert into contacts (client_id, company_id, first_name, last_name) select client_id, id, 'Bo', 'Synthetic' from k returning client_id, company_id, id)
      insert into grant_workspaces (client_id, company_id, primary_contact_id, created_by)
      select client_id, company_id, id, (select id from auth.users where email = '${ownerEmail}') from c returning id`);
    workspaceId = made!.id;
    superuser(`insert into grant_workspace_staff (client_id, workspace_id, user_id) select ${clientId}, ${workspaceId}, id from auth.users where email = '${staffEmail}'`);
    // the grant, read in full, and its NOFO with its text stored (as a fetch saves it)
    superuser(`do $$ begin perform set_config('app.grants_seed', 'on', true);
      perform public.grant_opportunity_upsert(${sql({
        source_key: "grants_gov", source_id: SOURCE_ID, data_origin: "fixture", retrieved_from: "tests/e2e/grants-drafted-rules.spec.ts", source_status: "posted",
        title: GRANT, funder_name: "TEST DATA: Drafted Rules Office", opportunity_number: "E2E-DRAFTED-1", official_url: OFFICIAL, instruments: ["grant"],
        close_date: addDays(today, 90), eligibility_text: SENTENCE, detail: true,
      })});
      insert into public.grant_knowledge_items (scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label, data_origin, retrieved_from)
      values ('program', (select id from public.grant_opportunities where source_id = '${SOURCE_ID}'), 'nofo', '${NOFO}', '${NOFO_URL}', 'public_domain_us_gov',
              '17 U.S.C. 105; federal notice from www.grants.gov', 'verified', 'fixture', 'https://www.grants.gov');
      perform public.grant_knowledge_version_save(${sql({
        url_fetched: NOFO_URL, http_status: 200, mime: "application/pdf", bytes: 100, raw_sha256: "e".repeat(64), text_hash: "f".repeat(64), text_status: "read", pages: 1,
        page_starts: [0], retrieved_from: "https://www.grants.gov", data_origin: "fixture", retrieved_at: "2026-11-03T15:00:00Z",
        sections: [{ section_no: 0, heading: "Section C. Eligibility", section_kind: "eligibility", page_from: 1, page_to: 1, char_start: 0, char_end: NOFO_TEXT.length,
                     section_hash: "9".repeat(64), text: NOFO_TEXT }],
      })} || jsonb_build_object('item_id', (select id from public.grant_knowledge_items where source_url = '${NOFO_URL}')));
    end $$`);
    grantId = localQuery<{ id: number }>(`select id from grant_opportunities where source_id = '${SOURCE_ID}'`)[0]!.id;
    const [nofo] = localQuery<{ version_id: number; section_id: number }>(`select i.current_version_id as version_id, s.id as section_id
      from grant_knowledge_items i join grant_knowledge_sections s on s.version_id = i.current_version_id where i.source_url = '${NOFO_URL}'`);
    // the worker's research: the NOFO's two eligibility statements, each quoting it
    const statement = (position: number, text: string, quote: string, value: unknown) => ({
      position, origin: "extract", part: "eligibility", claim_type: "official_requirement", text, value, section_id: nofo!.section_id, quote,
      char_start: NOFO_TEXT.indexOf(quote), char_end: NOFO_TEXT.indexOf(quote) + quote.length, page: 1, occurrences: 1, support: "code",
    });
    superuser(`do $$ begin perform set_config('app.grants_seed', 'on', true);
      perform public.grant_profile_save(${sql({
        opportunity_id: grantId, data_origin: "fixture", source_version_ids: [nofo!.version_id], sections_read: 1, sections_total: 1,
        items: [
          statement(0, "Only small businesses may apply.", WHO, { kind: "applicant_type", rule: { codes: ["23"] } }),
          statement(1, "Applicants must be in Ohio or Pennsylvania.", WHERE, { kind: "location", rule: { states: ["OH", "PA"], basis: "state" } }),
        ],
      })});
    end $$`);
    base = `/clients/${clientId}/grants`;
  });
  test.afterAll(async () => {
    await removeAll();
    for (const email of [staffEmail, ownerEmail]) await deleteUserByEmail(email);
  });

  test("staff check the customer and save the research review; the owners are told it waits (§15.2); the owner approves it and two rules are drafted", async ({ page, browser }) => {
    await loginWithMfa(page, staff);
    await open(page, `${base}/${grantId}`);
    const main = page.getByRole("main");
    await main.getByRole("button", { name: "Check eligibility" }).click();
    await expect(main.getByRole("status").filter({ hasText: `Checked ${BIRCH}` })).toContainText("Needs verification"); // test data is never decided

    // fix round 1 (I-1): the research waits on Review through this agency's open application (no review saved yet), counted as the menu counts
    const context = await browser.newContext();
    const ownerPage = await context.newPage();
    await loginWithMfa(ownerPage, owner);
    await expect.poll(() => reviewCounts(ownerPage), { timeout: 30_000 }).toBe("equal");
    await expect(ownerPage.getByRole("region", { name: /^Research waiting for approval/ }).getByRole("link", { name: GRANT }))
      .toHaveAttribute("href", `${base}/${grantId}/research`);

    await open(page, `${base}/${grantId}/research`);
    const review = page.getByRole("region", { name: "Review and approval" });
    await review.getByRole("checkbox", { name: /^Each source listed is the funder's own official document/ }).check();
    await review.getByRole("button", { name: "Save review" }).click();
    await expect(review.getByRole("status")).toHaveText("Review saved.");
    expect(told(ownerEmail, WAITING)).toBe(1);
    expect(told(staffEmail, WAITING)).toBe(0); // never the person saving, and staff do not approve

    await open(ownerPage, `${base}/${grantId}/research`);
    await ownerPage.getByRole("button", { name: "Approve research" }).click();
    await expect(ownerPage.getByRole("region", { name: "Research status" })).toContainText("Research reviewed on");
    expect(drafted()).toEqual([{ kind: "applicant_type", review_state: "pending" }, { kind: "location", review_state: "pending" }]);
    await context.close();
  });

  test("the drafted rules wait on the requirement review with their quote, document, page and link; the Review page lists them, and its total is the menu's count", async ({ page, browser }) => {
    // a rule whose statement a newer approved version no longer keeps, as grant_profile_review_approve notes it (Task 25, T25-b N-2)
    superuser(`update public.grant_requirements set review_note = '${RESET}' where opportunity_id = ${grantId} and origin = 'document_extract' and kind = 'location'`);
    await loginWithMfa(page, staff);
    await open(page, `${base}/${grantId}/requirements`);
    const main = page.getByRole("main");
    const list = main.getByRole("region", { name: "Rules drafted from the funder research" });
    for (const [rule, quote] of [[WHO_RULE, WHO], [WHERE_RULE, WHERE]] as const) {
      const item = list.getByRole("listitem").filter({ hasText: rule });
      await expect(item.getByRole("button", { name: "Drafted from funder research" })).toBeVisible(); // its tooltip says what it is
      await expect(item).toContainText(`“${quote}”`);
      await expect(item).toContainText("waiting for review");
      await expect(item.getByRole("link", { name: `${NOFO}, page 1` })).toHaveAttribute("href", NOFO_URL);
    }
    await expect(list.getByRole("listitem").filter({ hasText: WHERE_RULE })).toContainText(RESET);
    await expect(list.getByRole("listitem").filter({ hasText: WHO_RULE })).not.toContainText(RESET);
    await expect(main.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0); // staff do not decide rules
    // the drafted rules are not the eligibility text's, nor requirements staff added from the other sources
    await expect(main.getByRole("region", { name: "Requirements in the other sources" })).not.toContainText(WHO);
    await axe(page);
    await shot(list, "drafted-rules");

    // S completes the review: the official page read, the one sentence sets no requirement
    await main.getByRole("region", { name: "Sources to read" }).getByRole("group", { name: "The grant's official page" }).getByRole("radio", { name: "Read in full" }).check();
    await main.getByRole("group", { name: /^Sentence 1:/ }).getByRole("radio", { name: "No requirement" }).check();
    await main.getByRole("button", { name: "Save the review" }).click();
    await expect(main.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
    await expect(main.getByRole("region", { name: "This version's review" })).toContainText("Complete: every source read and every sentence resolved.");

    // the owner, on Review: both rules wait with the same controls as a staff rule, and the page counts what the menu counts
    const context = await browser.newContext();
    const ownerPage = await context.newPage();
    await loginWithMfa(ownerPage, owner);
    await open(ownerPage, `${base}/review`);
    const rules = ownerPage.getByRole("region", { name: /^Rules waiting for a decision/ });
    for (const [rule, quote] of [[WHO_RULE, WHO], [WHERE_RULE, WHERE]] as const) {
      const item = rules.getByRole("listitem").filter({ hasText: rule }).filter({ hasText: GRANT }); // the queue is the agency's: other specs' rules too
      await expect(item.getByRole("button", { name: "Drafted from funder research" })).toBeVisible();
      await expect(item).toContainText(`“${quote}”`);
      await expect(item.getByRole("link", { name: `${NOFO}, page 1` })).toHaveAttribute("href", NOFO_URL);
      await expect(item.getByRole("button", { name: "Approve", exact: true })).toBeVisible();
      await expect(item.locator("summary", { hasText: "Reject" })).toBeVisible(); // Task 28c fix round 1: its note is offered only there
    }
    await expect(rules.getByRole("listitem").filter({ hasText: WHERE_RULE }).filter({ hasText: GRANT })).toContainText(RESET);
    // item 2: the page's total is the menu's count (read together; other specs running beside this one can move both, so it is read again)
    await expect.poll(() => reviewCounts(ownerPage), { timeout: 30_000 }).toBe("equal");
    await expect(ownerPage.getByRole("main").getByText(/^\d+ items waiting$/)).toHaveText(/^([3-9]|\d\d+) items waiting$/); // this spec's two rules and its review at least
    // Task 28c fix round 1 (ruling T28c-a): Review is lists of equal decisions, so none of its buttons is styled as the page's primary action
    await expect(ownerPage.getByRole("main").locator("[data-slot=button].bg-primary")).toHaveCount(0);
    await axe(ownerPage);
    await shot(rules.getByRole("listitem").filter({ hasText: WHERE_RULE }).filter({ hasText: GRANT }), "review-drafted-rule");
    await context.close();
  });

  test("approval is refused in GR012's words until each drafted rule is decided; with one rejected, it is approved with no second save and the customer checked again", async ({ page }) => {
    test.setTimeout(180_000);
    await loginWithMfa(page, owner);
    await open(page, `${base}/${grantId}/requirements`);
    const decisions = page.getByRole("main").getByRole("region", { name: "Your decisions" });
    // Task 28c fix round 1 (ruling T28c-a): one primary action, the next step: with rules waiting beside the saved review, the first rule's Approve
    const primary = page.getByRole("main").locator("[data-slot=button].bg-primary");
    await expect(primary).toHaveCount(1);
    await expect(primary).toHaveText("Approve");
    await decisions.getByRole("button", { name: "Approve the review" }).click();
    await expect(decisions.getByRole("alert")).toHaveText(GR012);

    const rule = (words: string) => decisions.getByRole("listitem").filter({ hasText: words });
    await rule(WHO_RULE).getByRole("button", { name: "Approve", exact: true }).click();
    await expect(decisions.getByRole("status").first()).toContainText(`Approved the rule: ${WHO_RULE}.`);
    // no person wrote a drafted rule, so its rejection note is kept with the rule and nobody is said to read it; the note is offered only with
    // the rejection (Task 28c fix round 1: Approve offers none, so none is dropped)
    await expect(rule(WHERE_RULE).getByRole("textbox")).toHaveCount(0);
    await rule(WHERE_RULE).locator("summary", { hasText: "Reject" }).click();
    const reject = rule(WHERE_RULE).getByRole("form", { name: `Reject: ${WHERE_RULE}` });
    await expect(reject.getByLabel("Why it is rejected (required)")).toHaveAccessibleDescription(/Kept with the rule/);
    await reject.getByLabel("Why it is rejected (required)").fill("The NOFO names Ohio only (synthetic).");
    await reject.getByRole("button", { name: "Reject the rule" }).click();
    await expect(decisions.getByRole("status").first()).toHaveText(`Rejected the rule: ${WHERE_RULE}.`);
    expect(drafted()).toEqual([{ kind: "applicant_type", review_state: "approved" }, { kind: "location", review_state: "rejected" }]);
    await expect(page.getByRole("main").getByRole("region", { name: "Rules drafted from the funder research" }).getByRole("listitem").filter({ hasText: WHERE_RULE }))
      .toContainText("The NOFO names Ohio only (synthetic).");
    await axe(page);

    // fix round 1 (T26b-a): a drafted rule resolved no sentence, so its rejection leaves the review complete; it is approved with no second
    // save, without GR012 or GR013, and the grant worker checks Birch again
    const summary = page.getByRole("main").getByRole("region", { name: "This version's review" });
    await expect(summary).toContainText("Complete: every source read and every sentence resolved.");
    // every rule decided: the one primary action is now the review's approval
    await expect(primary).toHaveCount(1);
    await expect(primary).toHaveText("Approve the review");
    await work(page);
    const before = checks().length;
    await decisions.getByRole("button", { name: "Approve the review" }).click();
    await expect(summary).toContainText("Approved");
    await expect(page.getByText(GR013)).toHaveCount(0);
    await work(page);
    expect(checks().slice(before)).toEqual([{ trigger: "review_approved", decision: "needs_verification" }]); // test data is never decided
    await axe(page);
  });
});
