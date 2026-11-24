import { expect, type Page, test } from "@playwright/test";
import { deadlineWords, zonedInstant } from "@/lib/grants/status";
import { addDays, localDate } from "@/lib/time";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa, openMenu } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp, superuser } from "./users";

// Manual grants, the review queue and the requirement review (grant intelligence Task 22, spec §9.7, §9.8, §10; R1, R2, F2, F4; Review Focus
// 4; rulings T13-l, T19-b, T20-d, T22-a). This spec's owner and S (staff, assigned to Cedar's workspace) join the suite's single agency. A
// synthetic Grants.gov record is seeded as the seed scripts write it (app.grants_seed on for their own transaction). S enters that record's
// page by hand, with www., another case, a trailing slash and a query, and gets "This grant is already in the Finder" with its link instead
// of a second record. S then enters a new grant, whose time without a zone is refused (F2); it shows "Unverified: awaiting review" and the
// owner is told. The owner approves it on Review. S checks Cedar against it (needs verification: no review yet), then prepares the
// requirement review with the linked page marked "could not get", one sentence as a location rule, one as an employee limit and one as no
// requirement; the owner's approval is refused in GR007's words, and the owner approves each rule. Once S marks the page read, the owner
// approves the review, the worker runs the queued re-check, and Cedar's application is Eligible on its confirmed facts. Fix wave A: who may
// apply is on the linked page, not in the eligibility text, so S adds it from that page under "Requirements in the other sources" (F-A2) and
// the owner approves it too (ELIGIBLE needs it, F-A1); a stated deadline on another day than the close date warns (Minor 8). axe passes on the
// three pages; screenshots go to the plan's own folder (git-ignored, never staged). Task 23b fix round 1 (review 1, M-1): a staff judgement
// waiting for confirmation is listed on Review, counted in the menu and linked to its finding on the application. Cleanup deletes the
// applications on these records first (ruling T20-d), then the client, then the records.
const ownerEmail = "e2e-grant-review-owner@example.com";
const staffEmail = "e2e-grant-review-staff@example.com";
const CLIENT = "E2E Grant Review";
const CEDAR = "Cedar Arts Studio (synthetic)";
const DUP = "Rural Arts Equipment Grant (synthetic e2e review)";
const TITLE = "Harbor Arts Community Grant (synthetic e2e review)";
const OFFICIAL = "https://example.org/grants/e2e-harbor-arts";
const LINKED = "https://example.org/grants/e2e-harbor-arts/eligibility";
const SENTENCES = ["Applicants must be located in Texas.", "Applicants must have 50 or fewer employees.", "Funds may be used for equipment."];
const WHO = "Arts businesses of any size may apply (synthetic).";
const WHO_RULE = "Applicants: For-profits other than small businesses (22); Small businesses (23)";
const GR007 = "This review cannot be approved while official documents are missing.";
const KNOWLEDGE = "Harbor Arts grant guidance (synthetic e2e review)";
const KNOWLEDGE_URL = "https://example.org/grants/e2e-harbor-arts/guidance";
const SHOTS = ".superpowers/sdd/2026-11-13-grant-intelligence/screens";
const today = localDate(new Date(), "America/Chicago");
const closes = addDays(today, 60);
let owner: Credentials;
let staff: Credentials;
let clientId = 0;
let workspaceId = 0;
let base = "";
let dupId = 0;
let grantId = 0;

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

// A review notice belongs to the agency, not to a client: it is filed under each person's first funding client of the agency (lowest id), which
// is another spec's client when one runs beside this (final review Minor 10). So it is counted in every client of this spec's agency; its
// words name this spec's own grant.
const told = (email: string, text: string) =>
  localQuery<{ n: number }>(`select count(*)::int as n from notifications n join auth.users u on u.id = n.user_id
    where u.email = '${email}' and n.text = '${text.replaceAll("'", "''")}'
      and n.client_id in (select id from clients where agency_id = (select agency_id from clients where id = ${clientId}))`)[0]!.n;
const decision = () =>
  localQuery<{ d: string | null }>(`select eligibility_decision as d from grant_applications where opportunity_id = ${grantId} and workspace_id = ${workspaceId}`)[0]?.d ?? null;

async function removeAll() {
  const mine = `select id from public.grant_opportunities where source_id = 'e2e-review-dup' or (source_key = 'staff' and title like '%(synthetic e2e review)')`;
  superuser(`delete from public.grant_applications where opportunity_id in (${mine})`);
  await deleteClientsNamed(CLIENT);
  superuser(`delete from public.grant_opportunities where id in (${mine})`);
  superuser(`delete from public.grant_knowledge_items where source_url = '${KNOWLEDGE_URL}'`);
}

test.describe.serial("grant review", () => {
  test.beforeAll(async () => {
    await removeAll(); // left by an interrupted run
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
    staff = await signedUp(staffEmail, { role: "staff", clientIds: [clientId] });
    const [made] = localQuery<{ id: number }>(`
      with k as (insert into companies (client_id, name) values (${clientId}, '${CEDAR}') returning client_id, id),
      c as (insert into contacts (client_id, company_id, first_name, last_name) select client_id, id, 'Cy', 'Synthetic' from k returning client_id, company_id, id)
      insert into grant_workspaces (client_id, company_id, primary_contact_id, created_by)
      select client_id, company_id, id, (select id from auth.users where email = '${ownerEmail}') from c returning id`);
    workspaceId = made!.id;
    superuser(`insert into grant_workspace_staff (client_id, workspace_id, user_id) select ${clientId}, ${workspaceId}, id from auth.users where email = '${staffEmail}'`);
    // the customer's confirmed facts, which meet every rule the review writes: an LLC in Texas, 12 employees
    superuser(`insert into grant_facts (client_id, workspace_id, field_key, claim, value, source, state, confirmed_by, confirmed_at, confirm_note)
      select ${clientId}, ${workspaceId}, f.k, f.claim, f.v::jsonb, 'staff_entry', 'confirmed', u.id, now(), 'Checked against the state filing (synthetic)'
      from auth.users u, (values ('entity_type', 'An LLC', '"llc"'), ('state', 'Based in Texas', '"TX"'),
                              ('employees', '12 employees', '{"count": 12, "basis": "Average of the last 24 months"}')) f (k, claim, v)
      where u.email = '${ownerEmail}'`);
    const record = JSON.stringify({
      source_key: "grants_gov", source_id: "e2e-review-dup", data_origin: "fixture", retrieved_from: "tests/e2e/grants-review.spec.ts", source_status: "posted",
      title: DUP, funder_name: "Department of Synthetic Arts", opportunity_number: "SYN-E2E-REVIEW-1", official_url: "https://grants.gov/search-results-detail/e2e-review-dup",
      instruments: ["grant"], close_date: addDays(today, 90),
    }).replaceAll("'", "''");
    superuser(`do $$ begin perform set_config('app.grants_seed', 'on', true); perform public.grant_opportunity_upsert('${record}'::jsonb); end $$`);
    dupId = localQuery<{ id: number }>(`select id from grant_opportunities where source_id = 'e2e-review-dup'`)[0]!.id;
    base = `/clients/${clientId}/grants`;
  });
  test.afterAll(async () => {
    await removeAll();
    for (const email of [staffEmail, ownerEmail]) await deleteUserByEmail(email);
  });

  test("staff add a grant by hand: one the Finder has is shown, not added; a new one is Unverified: awaiting review, and the owner is told", async ({ page }) => {
    await loginWithMfa(page, staff);
    await open(page, base);
    await page.getByRole("main").getByRole("link", { name: "Add a grant manually" }).click();
    await expect(page).toHaveURL(new RegExp(`${base}/new$`));
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Add a grant manually");
    await axe(page);

    const form = page.getByRole("main");
    await form.getByLabel("Official page (https)").fill("https://www.Grants.gov/search-results-detail/e2e-review-dup/?utm_source=e2e");
    await form.getByLabel("Program name").fill(TITLE);
    await form.getByLabel("Funder", { exact: true }).fill("Harbor Community Foundation (synthetic)");
    await form.getByLabel("Status").selectOption({ label: "Open" });
    await form.getByLabel("Close date").fill(closes);
    await form.getByLabel("The funder's deadline words").fill("Applications are due by 5:00 PM Central Time on the close date.");
    await form.getByRole("button", { name: "Add grant" }).click();
    // Review Focus 4: the record the Finder has, with its link, and nothing added
    const found = form.getByRole("alert").filter({ hasText: "This grant is already in the Finder" });
    await expect(found).toBeVisible();
    await expect(found.getByRole("link", { name: DUP })).toHaveAttribute("href", `${base}/${dupId}`);
    expect(localQuery<{ n: number }>(`select count(*)::int as n from grant_opportunities where title = '${TITLE}'`)[0]!.n).toBe(0);
    await expect(found.getByRole("button", { name: "Add anyway" })).toHaveCount(0); // the same page is never added twice
    await axe(page);

    // fix wave B (Minor 2): the same opportunity number on another page of the same website may be another grant: Add anyway is offered
    await form.getByLabel("Official page (https)").fill("https://grants.gov/search-results-detail/e2e-review-other");
    await form.getByLabel("Opportunity number (optional)").fill("SYN-E2E-REVIEW-1");
    await form.getByRole("button", { name: "Add grant" }).click();
    const shared = form.getByRole("alert").filter({ hasText: "A grant with this opportunity number is already in the Finder" });
    await expect(shared.getByRole("link", { name: DUP })).toHaveAttribute("href", `${base}/${dupId}`);
    await expect(shared.getByRole("button", { name: "Add anyway" })).toBeVisible();
    await axe(page);
    await form.getByLabel("Opportunity number (optional)").fill("");

    await form.getByLabel("Official page (https)").fill(OFFICIAL);
    await form.getByLabel("Eligibility page or funding announcement (optional)").fill(LINKED);
    await form.getByLabel("The funder's eligibility text (optional)").fill(SENTENCES.join(" "));
    // F2: a time is kept only with the zone the funder states it in
    await form.getByRole("radio", { name: "Time stated", exact: true }).check();
    await form.getByLabel("Closing time").fill("17:00");
    await form.getByRole("button", { name: "Add grant" }).click();
    await expect(form.getByLabel("Time zone")).toHaveAccessibleDescription(/Choose the time zone the funder states this time in/);
    await form.getByLabel("Time zone").selectOption("America/Chicago");
    await shots(page, "manual-grant");
    await form.getByRole("button", { name: "Add grant" }).click();

    // Task 44 (carry 2): the form ends on the new grant's verification screen (grants-programs.spec.ts records a check there); its page next
    await expect(page).toHaveURL(new RegExp(`${base}/programs/grant/\\d+$`));
    grantId = Number(new URL(page.url()).pathname.split("/").at(-1));
    await open(page, `${base}/${grantId}`);
    const main = page.getByRole("main");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(TITLE);
    const status = main.getByRole("region", { name: "Status and deadline" });
    await expect(status.locator("[data-slot=grant-status]")).toHaveText("Unverified");
    await expect(status).toContainText("Awaiting review");
    await expect(status).toContainText(deadlineWords({ close_date: closes, close_at: zonedInstant(closes, "17:00", "America/Chicago").toISOString(), close_tz: "America/Chicago", close_time_basis: "stated" }, "Staff"));
    await expect(main).toContainText("Entered by staff on");
    await axe(page);
    expect(told(ownerEmail, `A grant is waiting for review: ${TITLE}.`)).toBe(1);
    expect(told(staffEmail, `A grant is waiting for review: ${TITLE}.`)).toBe(0);
  });

  test("the owner sees the count on Review and approves the grant there", async ({ page }) => {
    // Task 43b (ruling T43b-c): an Open grant is approved only after staff check it against its official page; S's check is written as a
    // fixture (grants-programs.spec.ts records one on the verification screen, Task 44). Fix round 1 (M-3): as grant_program_verify writes it, with the program's details, so
    // the grant waits under Programs waiting for review and is approved there
    superuser(`insert into public.grant_program_details (opportunity_id) values (${grantId})`);
    superuser(`insert into public.grant_program_verifications (owner_agency_id, opportunity_id, status_set, evidence, for_profit_quote, verified_by)
      select o.owner_agency_id, o.id, 'open', jsonb_build_array(jsonb_build_object('url', o.official_url, 'quote', 'Applications are open until the close date (synthetic).',
        'seen_at', now())), '${WHO}', u.id
      from public.grant_opportunities o, auth.users u where o.id = ${grantId} and u.email = '${staffEmail}'`);
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}`);
    await openMenu(page); // UI-1: the menu's other groups are folded
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /^Review \(\d+ waiting\)$/ }).click();
    await expect(page).toHaveURL(new RegExp(`${base}/review$`));
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Review");
    const grants = page.getByRole("region", { name: /^Programs waiting for review/ });
    const item = grants.getByRole("listitem").filter({ has: page.getByRole("link", { name: TITLE }) });
    await expect(item).toContainText(OFFICIAL);
    await axe(page);
    await item.getByLabel("Note").fill("Checked the official page: open, Texas only, due at 5 PM Central.");
    await item.getByRole("button", { name: "Approve" }).click();
    await expect(grants.getByRole("status")).toContainText(`Approved ${TITLE}`);
    await expect(grants.getByRole("link", { name: TITLE })).toHaveCount(0);
    await axe(page);
  });

  test("staff check the customer and prepare the review with a source they could not get; the owner's approval is refused with GR007's words", async ({ page, browser }) => {
    await loginWithMfa(page, staff);
    await open(page, `${base}/${grantId}`);
    const main = page.getByRole("main");
    await expect(main.locator("[data-slot=grant-status]")).toHaveText("Open");
    await main.getByRole("button", { name: "Check eligibility" }).click();
    await expect(main.getByRole("status").filter({ hasText: `Checked ${CEDAR}` })).toContainText("Needs verification");
    expect(decision()).toBe("needs_verification");

    await main.getByRole("link", { name: "Review the official requirements" }).click();
    await expect(page).toHaveURL(new RegExp(`${base}/${grantId}/requirements$`));
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Requirement review");
    await axe(page);

    const sources = main.getByRole("region", { name: "Sources to read" });
    await sources.getByRole("group", { name: "The grant's official page" }).getByRole("radio", { name: "Read in full" }).check();
    const linked = sources.getByRole("group", { name: "The linked eligibility page" });
    await linked.getByRole("radio", { name: "Could not get" }).check();
    await linked.getByLabel("Why it could not be got").fill("The page returned an error on Nov 15 (synthetic).");

    const sentence = (i: number) => main.getByRole("group", { name: new RegExp(`^Sentence ${i + 1}:`) });
    await expect(sentence(0)).toContainText(SENTENCES[0]!);
    await sentence(0).getByRole("radio", { name: "It sets a rule" }).check();
    await sentence(0).getByLabel("What it requires").selectOption({ label: "Location" });
    await sentence(0).getByLabel("State codes").fill("TX");
    await sentence(0).getByLabel("Section or page").fill("Eligibility, paragraph 1");
    await sentence(1).getByRole("radio", { name: "It sets a rule" }).check();
    await sentence(1).getByLabel("What it requires").selectOption({ label: "Most employees" });
    await sentence(1).getByLabel("Most employees").fill("50");
    await sentence(1).getByLabel("Section or page").fill("Eligibility, paragraph 1");
    await sentence(2).getByRole("radio", { name: "No requirement" }).check();
    // Minor 8: a stated deadline on another day than the record's close date warns before it is saved (then cleared: none is stated)
    const deadline = main.getByRole("region", { name: "Funder's stated deadline" });
    await deadline.getByLabel("Date", { exact: true }).fill(addDays(closes, 365));
    await expect(deadline.getByRole("status")).toContainText("This date is not the record's close date");
    await deadline.getByLabel("Date", { exact: true }).fill("");
    await expect(deadline.getByRole("status")).toHaveCount(0);
    await axe(page);
    await main.getByRole("button", { name: "Save the review" }).click();
    await expect(main.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
    await expect(main.getByRole("region", { name: "This version's review" })).toContainText("Incomplete: 1 source could not be got");
    await expect(sentence(0)).toContainText("Located in TX");
    await expect(sentence(0)).toContainText("waiting for review");
    await expect(sentence(1)).toContainText("At most 50 employees");
    await shots(page, "requirement-review");
    expect(told(ownerEmail, `A requirement review is waiting for approval: ${TITLE}.`)).toBe(1);

    // the owner, on Review: the approval is refused while a source is missing (GR007), and each rule is decided on its own (T13-l)
    const context = await browser.newContext();
    const ownerPage = await context.newPage();
    await loginWithMfa(ownerPage, owner);
    await open(ownerPage, `${base}/review`);
    const reviews = ownerPage.getByRole("region", { name: /^Requirement reviews waiting for approval/ });
    const waiting = reviews.getByRole("listitem").filter({ hasText: TITLE });
    await expect(waiting).toContainText("1 of 2 sources read");
    await waiting.getByRole("button", { name: "Approve the review" }).click();
    await expect(waiting.getByRole("alert")).toHaveText(GR007);
    const rules = ownerPage.getByRole("region", { name: /^Rules waiting for a decision/ });
    for (const words of ["Located in TX", "At most 50 employees"]) {
      const rule = rules.getByRole("listitem").filter({ hasText: words }).filter({ hasText: TITLE }); // the queue is the agency's: other specs' rules too
      await expect(rule).toContainText(TITLE);
      await rule.getByRole("button", { name: "Approve" }).click();
      await expect(rules.getByRole("status")).toContainText("Approved the rule");
    }
    await expect(rules.getByRole("listitem").filter({ hasText: TITLE })).toHaveCount(0);
    await axe(ownerPage);
    await shots(ownerPage, "review-queue");
    await context.close();
  });

  test("once every source is read and every sentence resolved, the owner approves and the open application re-checks to Eligible", async ({ page, browser, request }) => {
    await loginWithMfa(page, staff);
    await open(page, `${base}/${grantId}/requirements`);
    const main = page.getByRole("main");
    await expect(main.getByRole("group", { name: /^Sentence 3:/ }).getByRole("radio", { name: "No requirement" })).toBeChecked();
    await main.getByRole("group", { name: "The linked eligibility page" }).getByRole("radio", { name: "Read in full" }).check();
    // F-A2 (C-2): the linked page says who may apply, which the eligibility text does not: added as a rule quoted from that page
    const other = main.getByRole("region", { name: "Requirements in the other sources" });
    await other.getByRole("button", { name: "Add a requirement from a source" }).click();
    const added = other.getByRole("group", { name: "New requirement 1" });
    await added.getByLabel("The requirement, quoted as the source states it").fill(WHO);
    await added.getByLabel("What it requires").selectOption({ label: "Who may apply" });
    for (const type of ["For-profits other than small businesses (22)", "Small businesses (23)"]) await added.getByRole("checkbox", { name: type }).check();
    await added.getByLabel("Where it says so").selectOption({ label: "The linked eligibility page" });
    await added.getByLabel("Section or page").fill("Who may apply");
    await axe(page);
    await main.getByRole("button", { name: "Save the review" }).click();
    await expect(main.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
    await expect(other.getByRole("list", { name: "Requirements added from the other sources" }).getByRole("listitem").filter({ hasText: WHO }))
      .toContainText(`${WHO_RULE} · waiting for review`);
    await expect(main.getByRole("region", { name: "This version's review" })).toContainText("Complete");
    await expect(main.getByRole("region", { name: "This version's review" })).not.toContainText("Incomplete");
    await axe(page);

    const context = await browser.newContext();
    const ownerPage = await context.newPage();
    await loginWithMfa(ownerPage, owner);
    await open(ownerPage, `${base}/review`);
    const reviews = ownerPage.getByRole("region", { name: /^Requirement reviews waiting for approval/ });
    const waiting = reviews.getByRole("listitem").filter({ hasText: TITLE });
    await expect(waiting).toContainText("2 of 2 sources read");
    // the rule from the linked page is decided like any other first (GR012)
    const rules = ownerPage.getByRole("region", { name: /^Rules waiting for a decision/ });
    const who = rules.getByRole("listitem").filter({ hasText: WHO_RULE }).filter({ hasText: TITLE });
    await expect(who).toContainText(WHO);
    await who.getByRole("button", { name: "Approve" }).click();
    await expect(rules.getByRole("status")).toContainText("Approved the rule");
    await waiting.getByRole("button", { name: "Approve the review" }).click();
    await expect(reviews.getByRole("status")).toContainText(`Approved the review of ${TITLE}`);
    await expect(waiting).toHaveCount(0); // the refreshed page (Task 42c, carry T41): axe reads the settled page
    await axe(ownerPage);

    // the re-check the approval queued, run by the grant worker
    await expect.poll(async () => {
      const worked = await request.post("/api/grants/worker", { headers: { Authorization: `Bearer ${process.env.WORKER_SECRET}` } });
      expect(worked.status()).toBe(200);
      return decision();
    }, { timeout: 60_000, intervals: [500, 1_000, 2_000] }).toBe("eligible");
    await open(ownerPage, `${base}/${grantId}`);
    const checked = ownerPage.getByRole("main").getByRole("region", { name: "Customers checked" });
    await expect(checked.getByRole("listitem").filter({ hasText: CEDAR })).toContainText("Eligible");
    await expect(ownerPage.getByRole("main").getByRole("region", { name: "Eligibility" })).toContainText("Requirements reviewed for this version");
    await axe(ownerPage);
    await context.close();
  });

  test("M-1: a staff judgement waiting for confirmation is on Review, counts in the menu, and links to its finding", async ({ page }) => {
    // Cedar's application on the grant has a staff `other` rule and a judgement of it waiting (written as grant_judgement_add writes one)
    const [app] = localQuery<{ id: number }>(`select id from grant_applications where opportunity_id = ${grantId} and workspace_id = ${workspaceId}`);
    const [rule] = localQuery<{ id: number }>(`insert into grant_requirements (opportunity_id, owner_agency_id, kind, rule, requirement_text, citation_url,
        citation_section, severity, origin, review_state, approved_hash, reviewed_at)
      select o.id, o.owner_agency_id, 'other', '{}', 'The studio must serve a rural county (synthetic).', o.official_url, 'Eligibility', 'hard', 'staff',
        'approved', o.content_hash, now()
      from grant_opportunities o where o.id = ${grantId} returning id`);
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}`);
    await openMenu(page); // UI-1: the menu's other groups are folded
    const menu = page.getByRole("navigation", { name: "Main" }).locator(`a[href="${base}/review"]`); // not the client's Reviews
    const before = Number(/\((\d+) waiting\)/.exec(await menu.ariaSnapshot())?.[1] ?? 0); // the link's accessible name
    superuser(`insert into grant_facts (client_id, workspace_id, claim, value, source, requirement_id, created_by)
      select ${clientId}, ${workspaceId}, 'Cedar is in Bastrop County, rural on the USDA map (synthetic).', '{"outcome": "met"}', 'staff_entry', ${rule!.id}, id
      from auth.users where email = '${staffEmail}'`);
    await open(page, `/clients/${clientId}`);
    await openMenu(page); // UI-1: the menu's other groups are folded
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: `Review (${before + 1} waiting)` })).toBeVisible();
    await open(page, `${base}/review`);
    const judgements = page.getByRole("region", { name: "Judgements waiting for confirmation (1)" });
    await expect(judgements).toContainText("The studio must serve a rural county (synthetic).");
    await expect(judgements).toContainText(`${TITLE} · recorded by ${staffEmail}`);
    const link = judgements.getByRole("link", { name: "Open the judgement: The studio must serve a rural county (synthetic)." });
    await expect(link).toHaveAttribute("href", `${base}/applications/${app!.id}#judge-${rule!.id}`);
    await axe(page);
    await shots(page, "review-judgements");
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/grants/applications/${app!.id}#judge-${rule!.id}$`));
  });

  // Task 38 (spec §14, §16.1; ruling T38-f; carries 26b, 28c): Cedar's brief submitted for approval (its application at strategy_approval, the
  // brief ready, written as grant_brief_submit leaves them) and a document the agency added that nobody has checked the licence of are listed on
  // Review, each linking to where it is decided, and the menu's count still equals the page's total.
  test("Task 38: a brief waiting for approval and a knowledge item waiting for license review are on Review, and the menu counts them", async ({ page }) => {
    const [app] = localQuery<{ id: number }>(`select id from grant_applications where opportunity_id = ${grantId} and workspace_id = ${workspaceId}`);
    superuser(`do $$ begin
      perform set_config('app.grants_seed', 'on', true);
      update grant_applications set stage = 'strategy_approval' where id = ${app!.id};
      insert into grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, built_at, submitted_at)
      values (${clientId}, ${workspaceId}, ${app!.id}, ${grantId}, 1, 'ready', repeat('b', 64), now() - interval '1 minute', now());
      insert into grant_knowledge_items (owner_agency_id, scope, doc_type, title, source_url, licence_status, evidence_label, data_origin, retrieved_from)
      select agency_id, 'global', 'guidance_page', '${KNOWLEDGE}', '${KNOWLEDGE_URL}', 'link_only', 'verified', 'live', 'https://example.org'
      from clients where id = ${clientId};
    end $$`);
    const [item] = localQuery<{ id: number }>(`select id from grant_knowledge_items where source_url = '${KNOWLEDGE_URL}'`);
    await loginWithMfa(page, owner);
    await open(page, `${base}/review`);
    const briefs = page.getByRole("region", { name: /^Briefs waiting for approval \(\d+\)$/ });
    const brief = briefs.getByRole("listitem").filter({ hasText: TITLE });
    await expect(brief.getByRole("link", { name: TITLE })).toHaveAttribute("href", `${base}/applications/${app!.id}/strategy`);
    await expect(brief).toContainText(CEDAR);
    const knowledge = page.getByRole("region", { name: /^Knowledge items waiting for license review \(\d+\)$/ });
    await expect(knowledge.getByRole("link", { name: KNOWLEDGE })).toHaveAttribute("href", `${base}/knowledge#knowledge-item-${item!.id}`);
    // Task 26b: the menu's count is the page's total, the two new lists included
    const menu = page.getByRole("navigation", { name: "Main" }).locator(`a[href="${base}/review"]`);
    await expect(menu).toHaveAccessibleName(/^Review \(\d+ waiting\)$/);
    const counted = Number(/\((\d+) waiting\)/.exec((await menu.textContent()) ?? "")?.[1]);
    const total = Number(/^(\d+) items? waiting$/.exec(((await page.getByRole("main").getByText(/^\d+ items? waiting$/).textContent()) ?? "").trim())?.[1]);
    expect(counted).toBe(total);
    await axe(page);
    await shots(page, "review-briefs-knowledge");
  });
});
