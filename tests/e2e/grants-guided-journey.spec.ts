import { readFileSync } from "node:fs";
import { type Browser, expect, type Locator, type Page, test } from "@playwright/test";
import { type AnthropicMock, startAnthropicMock } from "../integration/mocks/anthropic";
import { ANTHROPIC_MOCK_PORT } from "./app-url";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp, superuser } from "./users";

// The Phase 3 guided journey (grant intelligence Phase 3 Task 41; spec §13, §15.1 to §15.3, §17.1 E2E row, §21 Review Focus 4; task-41-brief.md,
// task-41-carries.md). A non-expert operator walks the whole Phase 3 flow on the seed's research grant (scripts/seed-grants-fixtures.ts, run by
// global-setup.ts: test data under Assistance Listing 47.084, its NOFO served by the official-docs mock, no profile and no brief), and the
// journey builds the research and the brief itself. Staff S1 is assigned to the synthetic customer "Synthetic Bakery LLC (test)"; A1 is an
// admin; S2 is staff of another workspace of the same client account. beforeAll writes only what the fixtures lack: the two workspaces and the
// bakery's confirmed facts (an owner of the suite's agency creates the client). Test data is never decided (GR047), so the application stays
// NEEDS VERIFICATION throughout: S1 checks the customer from the grant page and opens the application (Provisional), chooses Research this
// funder; the worker reads the NOFO against the Claude stand-in (the hand-written answers of tests/fixtures/grants/ai/e2e-research-answers.json,
// as grants-research.spec.ts answers them); S1 saves the research review and A1 approves it, which drafts rules; S1 completes the requirement
// review and A1 decides each drafted rule and approves it; S1 starts strategy work and builds the brief (the stand-in writes no claim, so the
// brief holds code's claims only, carry 7); S1 records the client's sign-offs and finds no missing item for the client (Gate 3C I-1: the brief's
// only ones are the agency's own work, each named, marked and linked to where it is fixed), A1 waives the professional review
// point by point; S1 submits and A1 approves as Investigate (Proceed is not offered on test data). The application then shows the three
// assessments as test data, and the guide's last step waits on the test_data block. S2 gets the house 404 at S1's Strategy and application
// addresses. Every page shows "Test data: not a real funding opportunity" where it shows the grant, and passes axe. Cleanup removes the
// research and its paid answers, the agency's drafted rules and requirement review of the grant, and puts the seed's NOFO back unread.
const ownerEmail = "e2e-grant-guided-owner@example.com"; // creates the client only
const s1Email = "e2e-grant-guided-s1@example.com";
const a1Email = "e2e-grant-guided-a1@example.com";
const s2Email = "e2e-grant-guided-s2@example.com";
const CLIENT = "E2E Grant Guided Journey";
const COMPANY = "Synthetic Bakery LLC (test)";
const OTHER_COMPANY = "Synthetic Workshop LLC (test)"; // S2's
const GRANT = "TEST DATA: Synthetic Science Research Grant (synthetic)";
const ATTACHMENT = "https://www.grants.gov/test-data/grants/fixture-research-1/solicitation.pdf"; // the seed's NOFO
const TEST_DATA = "Test data: not a real funding opportunity";
const LABELS = /^(Verified fact|Award record|Official requirement|Historical pattern|Analysis, not a published rule|Missing evidence)$/;
const SECTIONS = [
  "Why the client is eligible", "How closely the project fits the funder's mission", "What the evaluation criteria actually require",
  "What comparable award records show", "Which verified client strengths to emphasize", "Which weaknesses need to be addressed",
  "What documentation and evidence are missing", "Which measurable objectives are realistic", "How the project should be positioned truthfully",
  "Whether the project budget appears feasible", "Which application risks to resolve", "Proceed, investigate further, or decline",
];
const COUNTIES = "Counties, cities and tribes may apply."; // the drafted applicant rule: it would shut an LLC out, so A1 rejects it
// Gate 3C I-1: the brief's statements for the agency's own work, none of them a missing item the client is asked for
const JUDGED = "To decide this rule: Staff judge this requirement by hand against the customer's facts";
const TEST_RECORD = "To decide this rule: This is test data, not a real funding opportunity";
const AI_RULE = "Not recorded. No approved rule yet, so we treat it as the strictest"; // RULE_WORDS.not_stated, the risk code writes
const TEST_DATA_BLOCK = "This grant's records are test data."; // PACKET_BLOCK_WORDS.test_data (src/lib/grants/guide/words.ts)
const ANSWERS = JSON.parse(readFileSync("tests/fixtures/grants/ai/e2e-research-answers.json", "utf8")) as {
  extract: Record<string, unknown[]>;
  infer: { claim_type: string; part: string; text: string; builds_on: string; confidence: string }[];
  unclear: string[];
};
let claude: AnthropicMock;
let s1: Credentials;
let a1: Credentials;
let s2: Credentials;
let clientId = 0;
let grantId = 0;
let otherWorkspace = 0;
let appId = 0;
let base = "";

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}
async function signIn(browser: Browser, who: Credentials): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await loginWithMfa(page, who);
  return page;
}
const app = () => `${base}/applications/${appId}`;
const strategy = () => `${app()}/strategy`;
const research = () => `${base}/${grantId}/research`;
const requirements = () => `${base}/${grantId}/requirements`;
const one = <T>(q: string) => localQuery<T>(q)[0]!;
const lit = (s: string) => `'${s.replaceAll("'", "''")}'`;
const guide = (page: Page) => page.getByRole("region", { name: "What to do next" });
const current = (page: Page) => guide(page).locator('[aria-current="step"]');
const assessments = (page: Page) => page.getByRole("region", { name: "Assessments" });
// F4: every page that shows the grant says it is test data
const testData = (page: Page) => expect(page.getByRole("main")).toContainText(TEST_DATA);
const latest = () => one<{ decision: string; trigger: string; stage: string }>(`select k.decision, k.trigger, a.stage from grant_applications a
  join grant_eligibility_checks k on k.id = a.latest_check_id where a.id = ${appId}`);
const drafted = () => localQuery<{ kind: string; review_state: string; requirement_text: string }>(`select kind, review_state, requirement_text from grant_requirements
  where opportunity_id = ${grantId} and origin = 'document_extract' order by id`);

// ---------------------------------------------------------------- the Claude stand-in and the grant worker

type Body = { messages?: { content?: unknown }[] };
const contentOf = (body: Record<string, unknown>) => String((body as Body).messages?.[0]?.content ?? "");
const message = (body: Record<string, unknown>, text: string) => ({
  status: 200,
  body: { id: "msg_t41", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text }], stop_reason: "end_turn", stop_sequence: null,
          usage: { input_tokens: 2_000, output_tokens: 300 } },
});
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// The brief's four calls write no claim (the journey's claims are code's, carry 7), the last proposing Investigate further as
// brief-answer-4.json does; the research steps get grants-research.spec.ts's answers: the analysis on the statement or pattern its words name,
// the support check (unclear for the fixture's one page limit, yes for the rest), and each section's extract answer by its heading.
function answer(body: Record<string, unknown>) {
  const content = contentOf(body);
  const sections = content.match(/^Sections to write: (.*)$/m)?.[1];
  if (sections) return message(body, JSON.stringify({ claims: [], recommendation: sections.endsWith("recommendation") ? "investigate" : null, recommendation_refs: [] }));
  if (content.includes("Award patterns:")) {
    const items = ANSWERS.infer.flatMap(({ builds_on, ...item }) => {
      const id = content.match(new RegExp(`\\[(?:item|pattern) (\\d+)\\][^\\n]*${escaped(builds_on)}`))?.[1];
      return id ? [{ ...item, builds_on: [Number(id)] }] : [];
    });
    return message(body, JSON.stringify({ items }));
  }
  if (content.includes("Claims to check:")) {
    const answers = [...content.matchAll(/^\[(\d+)\] claim: ([^\n]*)/gm)].map((m) => ({ index: Number(m[1]), answer: ANSWERS.unclear.includes(m[2]!) ? "unclear" : "yes" }));
    return message(body, JSON.stringify({ answers }));
  }
  const heading = Object.keys(ANSWERS.extract).find((h) => content.includes(`Section: ${h}`));
  return message(body, JSON.stringify({ items: heading ? ANSWERS.extract[heading] : [] }));
}

// The grant worker, run until none of this client's jobs waits (a job that queued itself for later is made due at once)
async function work(page: Page) {
  await expect.poll(async () => {
    const worked = await page.request.post("/api/grants/worker", { headers: { Authorization: `Bearer ${process.env.WORKER_SECRET}` } });
    expect(worked.status()).toBe(200);
    superuser(`update public.grant_jobs set run_after = now() where client_id = ${clientId} and status = 'queued' and run_after > now()`);
    return one<{ n: number }>(`select count(*)::int as n from grant_jobs where client_id = ${clientId} and status in ('queued', 'running')`).n;
  }, { timeout: 150_000, intervals: [500, 1_000, 2_000] }).toBe(0);
}

// A sign-off form on the Strategy page (opened from its summary when closed): who confirmed it, their role and how
async function signoff(page: Page, name: string, note: string, summary: Locator = page.locator("summary", { hasText: name })) {
  const form = page.getByRole("form", { name });
  if (!(await form.isVisible())) await summary.click();
  await form.getByLabel("Who confirmed it").fill("Bree Synthetic");
  await form.getByLabel("Their role").fill("Owner of the bakery");
  await form.getByLabel("How it was confirmed (required)").fill(note);
  await form.getByRole("button", { name: "Record it" }).click();
  await expect(form).toBeHidden();
}

// The research of the seed's grant and what it read and drafted, then the client (its applications, briefs, runs and jobs go with it); the
// seed's NOFO is put back unread, so the next run starts from the fixtures as seeded (no profile, no brief)
const GRANT_ID = "(select id from public.grant_opportunities where source_id = 'fixture-research-1')";
async function removeAll() {
  superuser(`delete from public.grant_research_cache where research_run_id in (select r.id from public.grant_research_runs r join public.clients c on c.id = r.client_id
             where c.name = '${CLIENT}')`); // paid answers keyed by section text: a later run would read them for nothing
  superuser(`delete from public.grant_jobs where client_id in (select id from public.clients where name = '${CLIENT}')`);
  await deleteClientsNamed(CLIENT);
  superuser(`delete from public.grant_requirement_reviews where opportunity_id in ${GRANT_ID} and owner_agency_id in (select id from public.agencies where not is_demo)`);
  superuser(`delete from public.grant_requirements where origin in ('document_extract', 'staff') and opportunity_id in ${GRANT_ID}`);
  superuser(`delete from public.grant_funder_profiles where opportunity_id in ${GRANT_ID}`);
  superuser(`update public.grant_knowledge_items set current_version_id = null, last_checked_at = null, last_check_code = null where source_url = '${ATTACHMENT}'`);
  superuser(`delete from public.grant_knowledge_versions where item_id = (select id from public.grant_knowledge_items where source_url = '${ATTACHMENT}')`);
  superuser(`delete from public.grant_knowledge_items where opportunity_id in ${GRANT_ID} and source_url <> '${ATTACHMENT}'`);
}

test.describe.serial("grant guided journey", () => {
  test.beforeAll(async () => {
    await removeAll(); // left by an interrupted run
    grantId = one<{ id: number }>(`select id from grant_opportunities where source_id = 'fixture-research-1' and data_origin = 'fixture'`).id;
    const owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
    s1 = await signedUp(s1Email, { role: "staff", clientIds: [clientId] });
    s2 = await signedUp(s2Email, { role: "staff", clientIds: [clientId] });
    a1 = await signedUp(a1Email, { role: "admin" });
    base = `/clients/${clientId}/grants`;
    // the two workspaces, S1 on the bakery's and S2 on the workshop's; the bakery's facts every rule of the grant reads, confirmed
    superuser(`do $$
      declare v_owner uuid := (select id from auth.users where email = '${ownerEmail}'); v_company bigint; v_contact bigint; v_ws bigint;
      begin
        insert into companies (client_id, name) values (${clientId}, ${lit(COMPANY)}) returning id into v_company;
        insert into contacts (client_id, company_id, first_name, last_name) values (${clientId}, v_company, 'Bree', 'Synthetic') returning id into v_contact;
        insert into grant_workspaces (client_id, company_id, primary_contact_id, created_by) values (${clientId}, v_company, v_contact, v_owner) returning id into v_ws;
        insert into grant_workspace_staff (client_id, workspace_id, user_id) select ${clientId}, v_ws, id from auth.users where email = '${s1Email}';
        insert into grant_facts (client_id, workspace_id, field_key, claim, value, source, state, confirmed_by, confirmed_at, confirm_note)
        select ${clientId}, v_ws, f.k, f.claim, f.v::jsonb, 'staff_entry', 'confirmed', v_owner, now(), 'Checked against the state filing (synthetic)'
        from (values ('entity_type', 'Type of organization: LLC', '"llc"'), ('state', 'Based in Texas', '"TX"'), ('desired_amount', 'Wants $100,000', '10000000')) f (k, claim, v);
        insert into companies (client_id, name) values (${clientId}, ${lit(OTHER_COMPANY)}) returning id into v_company;
        insert into contacts (client_id, company_id, first_name, last_name) values (${clientId}, v_company, 'Wes', 'Synthetic') returning id into v_contact;
        insert into grant_workspaces (client_id, company_id, primary_contact_id, created_by) values (${clientId}, v_company, v_contact, v_owner) returning id into v_ws;
        insert into grant_workspace_staff (client_id, workspace_id, user_id) select ${clientId}, v_ws, id from auth.users where email = '${s2Email}';
      end $$`);
    otherWorkspace = one<{ id: number }>(`select w.id from grant_workspaces w join companies k on k.id = w.company_id where k.name = ${lit(OTHER_COMPANY)}`).id;
    claude = await startAnthropicMock({ port: ANTHROPIC_MOCK_PORT });
    claude.reply = answer;
  });
  test.afterAll(async () => {
    await claude?.close();
    await removeAll();
    for (const email of [s2Email, s1Email, a1Email, ownerEmail]) await deleteUserByEmail(email);
  });

  test("1: S1 checks the customer and opens the NEEDS VERIFICATION application (Provisional), then chooses Research this funder and confirms", async ({ page }) => {
    await loginWithMfa(page, s1);
    await open(page, `${base}/${grantId}`);
    const main = page.getByRole("main");
    await testData(page);
    await axe(page);
    await main.getByRole("button", { name: "Check eligibility" }).click();
    await expect(main.getByRole("status").filter({ hasText: `Checked ${COMPANY}` })).toContainText("Needs verification"); // test data is never decided
    await main.getByRole("region", { name: "Customers checked" }).getByRole("link", { name: COMPANY }).click();
    await expect(page).toHaveURL(/\/grants\/applications\/\d+$/);
    appId = Number(page.url().split("/").at(-1));
    await hydrated(page);
    expect(latest().decision).toBe("needs_verification");

    // the application: the assessments are provisional, and the guide's current step asks for the official rules, by Research this funder
    await testData(page);
    await expect(assessments(page)).toContainText("Provisional: eligibility is not confirmed");
    await expect(current(page)).toHaveCount(1);
    await expect(current(page)).toContainText("Review the grant's official rules");
    await expect(current(page)).toContainText("Choose Research this funder");
    await axe(page);

    // to Funder research by the page's own links
    await page.getByRole("link", { name: "Open the grant" }).click();
    await expect(page).toHaveURL(new RegExp(`${base}/${grantId}$`));
    await hydrated(page);
    await page.getByRole("link", { name: "Funder research" }).click();
    await expect(page).toHaveURL(new RegExp(`${research()}$`));
    await hydrated(page);
    await testData(page);
    await page.getByRole("button", { name: "Research this funder" }).click();
    const dialog = page.getByRole("dialog", { name: "Research this funder?" });
    await expect(dialog).toContainText("This will use part of this month's AI allowance. Continue?");
    await axe(page);
    await dialog.getByRole("button", { name: "Start research" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Research started" })).toBeVisible();
    superuser(`delete from public.grant_jobs where client_id = ${clientId} and kind = 'sync_awards'`); // USAspending's address here is a port where nothing listens
    expect(localQuery<{ kind: string }>(`select kind from grant_jobs where client_id = ${clientId} and status = 'queued'`).map((j) => j.kind)).toEqual(["fetch_official_document"]);
    await axe(page);
  });

  test("2: the recorded answers come back as Draft research: not reviewed; S1 saves the review and A1 approves it", async ({ browser }) => {
    test.setTimeout(300_000); // a worker run through the NOFO's 8 sections
    const staff = await signIn(browser, s1);
    await work(staff);
    expect(claude.requests.length).toBeGreaterThan(0); // the stand-in answered; nothing reached a real model
    await open(staff, research());
    const status = staff.getByRole("region", { name: "Research status" });
    await expect(status).toContainText("Draft research: not reviewed");
    await expect(status).toContainText("Next: review the research.");
    await expect(staff.getByRole("note").filter({ hasText: "Test data: not real funder research." })).toBeVisible();
    await testData(staff);
    await axe(staff);
    const review = staff.getByRole("region", { name: "Review and approval" });
    await review.getByRole("checkbox", { name: /^Each source listed is the funder's own official document/ }).check();
    await review.getByRole("button", { name: "Save review" }).click();
    await expect(review.getByRole("status")).toHaveText("Review saved.");
    await expect(status).toContainText("Next: an owner or admin approves the research.");
    await expect(staff.getByRole("button", { name: "Approve research" })).toHaveCount(0); // staff do not approve
    await axe(staff);
    await staff.context().close();

    const admin = await signIn(browser, a1);
    await open(admin, research());
    await testData(admin);
    await admin.getByRole("button", { name: "Approve research" }).click();
    const approved = admin.getByRole("region", { name: "Research status" });
    await expect(approved).toContainText(`Research reviewed on`);
    await expect(approved).toContainText("Next: build the strategy brief on each application of this grant.");
    await axe(admin);
    await admin.context().close();
    // approval drafted the research's eligibility statements as the agency's pending rules
    expect(drafted().length).toBeGreaterThan(0);
    expect(drafted().every((r) => r.review_state === "pending")).toBe(true);
  });

  test("3: the guide's rules step is current again with the drafted rules pending; S1 completes the review, A1 decides each rule and approves it", async ({ browser }) => {
    test.setTimeout(240_000);
    const rules = drafted();
    const staff = await signIn(browser, s1);
    await open(staff, app());
    await expect(current(staff)).toContainText("Review the grant's official rules"); // the steps after the current one read Later (guideFor)
    await testData(staff);
    await axe(staff);
    await current(staff).getByRole("link", { name: "Review the rules" }).click();
    await expect(staff).toHaveURL(new RegExp(`${requirements()}$`));
    await hydrated(staff);
    await testData(staff);
    const main = staff.getByRole("main");
    const list = main.getByRole("list", { name: "Rules drafted from the funder research" }).getByRole("listitem");
    await expect(list).toHaveCount(rules.length);
    for (const r of rules) await expect(list.filter({ hasText: `“${r.requirement_text}”` })).toContainText("waiting for review");
    await axe(staff);
    // S1 reads every source in full and resolves the one eligibility sentence (the record's applicant codes are its rule already)
    const sources = main.getByRole("region", { name: "Sources to read" }).getByRole("group");
    for (const group of await sources.all()) await group.getByRole("radio", { name: "Read in full" }).check();
    await main.getByRole("group", { name: /^Sentence 1:/ }).getByRole("radio", { name: "No requirement" }).check();
    await main.getByRole("button", { name: "Save the review" }).click();
    await expect(main.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
    await expect(main.getByRole("region", { name: "This version's review" })).toContainText("Complete: every source read and every sentence resolved.");
    await axe(staff);
    await staff.context().close();

    // A1 decides each drafted rule: the applicant rule (counties, cities and tribes) is rejected, every other approved; then the review
    const admin = await signIn(browser, a1);
    await open(admin, requirements());
    await testData(admin);
    const decisions = admin.getByRole("main").getByRole("region", { name: "Your decisions" });
    const rule = (quote: string) => decisions.getByRole("listitem").filter({ hasText: `“${quote}”` });
    for (const r of rules.filter((x) => x.requirement_text !== COUNTIES)) {
      await rule(r.requirement_text).getByRole("button", { name: "Approve", exact: true }).click();
      await expect(decisions.getByRole("status").first()).toContainText("Approved the rule");
      await expect(rule(r.requirement_text)).toHaveCount(0);
    }
    const counties = rule(COUNTIES);
    await counties.locator("summary", { hasText: "Reject" }).click();
    const why = "The grant's own record lets small businesses apply; this NOFO's sentence is about another program (synthetic).";
    await counties.getByLabel("Why it is rejected (required)").fill(why);
    await counties.getByRole("button", { name: "Reject the rule" }).click();
    await expect(decisions.getByRole("status").first()).toContainText("Rejected the rule");
    // the page as refreshed after the decision (axe reads the settled page): the rejected rule keeps its note
    await expect(admin.getByRole("list", { name: "Rules drafted from the funder research" }).getByRole("listitem").filter({ hasText: `“${COUNTIES}”` }))
      .toContainText(`Rejected: ${why}`);
    await axe(admin);
    expect(drafted().map((r) => [r.requirement_text === COUNTIES, r.review_state])).toEqual(rules.map((r) => [r.requirement_text === COUNTIES, r.requirement_text === COUNTIES ? "rejected" : "approved"]));
    await decisions.getByRole("button", { name: "Approve the review" }).click();
    await expect(admin.getByRole("main").getByRole("region", { name: "This version's review" })).toContainText("Approved");
    await axe(admin);
    // the approval queued a re-check of the application; step 4 builds the brief at once, before the worker has run it (final review rec 5)
    expect(localQuery<{ kind: string }>(`select kind from grant_jobs where client_id = ${clientId} and status = 'queued'`).map((j) => j.kind)).toContain("recheck");
    await open(admin, app());
    await expect(guide(admin).getByRole("listitem").filter({ hasText: "Review the grant's official rules" })).toContainText("Done");
    await expect(current(admin)).toContainText("Build the strategy brief");
    await testData(admin);
    await axe(admin);
    await admin.context().close();
  });

  test("4: S1 chooses Start strategy research, then Build the strategy brief; the brief is ready with every claim labelled", async ({ page }) => {
    test.setTimeout(240_000);
    await loginWithMfa(page, s1);
    await open(page, app());
    await page.getByRole("link", { name: "Strategy", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${strategy()}$`));
    await hydrated(page);
    await testData(page);
    await axe(page);
    await page.getByRole("button", { name: "Start strategy research" }).click();
    const start = page.getByRole("dialog", { name: "Start strategy research?" });
    await expect(start).toContainText("The funder research already exists, so nothing more is read now.");
    await start.getByRole("button", { name: "Start" }).click();
    await expect.poll(() => latest().stage).toBe("strategy_in_progress");
    await expect(page.getByRole("main")).toContainText("Stage: Strategy in progress");
    await axe(page);

    // final review rec 5 (I-1): the brief built at once after the approval, with the worker running. While the approval's re-check waits the
    // request is refused in GR058's words (it would read the check the re-check replaces); once the worker has run it, the brief builds ready,
    // never "its facts or research changed"
    await page.getByRole("button", { name: "Build the strategy brief" }).click();
    const build = page.getByRole("dialog", { name: "Build the strategy brief?" });
    await expect(build).toContainText("This will use part of this month's AI allowance. Continue?");
    await axe(page);
    await build.getByRole("button", { name: "Build the brief" }).click();
    await expect(build.getByRole("alert")).toHaveText("Being recalculated. Try again in a minute.");
    expect(one<{ n: number }>(`select count(*)::int as n from grant_strategy_briefs where application_id = ${appId}`).n).toBe(0);
    await axe(page);
    await work(page);
    expect(latest()).toMatchObject({ decision: "needs_verification", trigger: "review_approved" }); // the re-check: still NEEDS VERIFICATION (test data)
    await build.getByRole("button", { name: "Build the brief" }).click();
    await expect(page.getByRole("status").filter({ hasText: "The brief is being built" })).toBeVisible();
    await work(page);
    expect(one<{ status: string; test_data: boolean; recommendation_cap: string; fail_code: string | null }>(`select status, test_data, recommendation_cap, fail_code
      from grant_strategy_briefs where application_id = ${appId} order by id desc limit 1`))
      .toEqual({ status: "ready", test_data: true, recommendation_cap: "investigate", fail_code: null });
    expect(one<{ n: number }>(`select count(*)::int as n from notifications where client_id = ${clientId} and text like '%could not be built%'`).n).toBe(0);

    await open(page, strategy());
    await expect(page.getByRole("region", { name: "Status and approval" })).toContainText("Ready. Check each statement and its sources");
    const brief = page.getByRole("region", { name: "The strategy brief" });
    await expect(brief.getByRole("heading", { level: 3 })).toHaveText(SECTIONS);
    // every statement carries exactly one of the five labels (a statement is a row with its Sources)
    const claims = brief.getByRole("listitem").filter({ has: page.locator("summary", { hasText: "Sources" }) });
    expect(await claims.count()).toBeGreaterThan(0);
    for (const claim of await claims.all()) await expect(claim.getByRole("button", { name: LABELS })).toHaveCount(1);
    await expect(current(page)).toContainText("Ask the client");
    await testData(page);
    await axe(page);
  });

  test("5: S1 records the objectives and budget sign-offs, and nothing the agency must do is asked of the client; A1 records the professional waiver point by point", async ({ browser }) => {
    test.setTimeout(240_000);
    const staff = await signIn(browser, s1);
    await open(staff, strategy());
    const confirmations = staff.getByRole("region", { name: "Client confirmations and review" });
    await signoff(staff, "Client confirmation of the objectives", "Read the objectives to the owner on a call (synthetic).");
    await expect(confirmations).toContainText("Objectives confirmed by Bree Synthetic");
    await signoff(staff, "Client confirmation of the budget", "The owner approved the budget by email (synthetic).");
    await expect(confirmations).toContainText("Budget confirmed by Bree Synthetic");
    // the Ask the client step is done only when each missing item is fixed or accepted with a note (spec §13.2 step 8). Gate 3C I-1: the brief's
    // missing items by name: the agency's own work is none of them. This brief holds no item for the client; the rule staff judge by hand, the
    // check's note that the grant is test data and the AI rule not recorded stay in the brief, marked for the agency, each with its fix link
    const brief = staff.getByRole("region", { name: "The strategy brief" });
    for (const [text, fix] of [[JUDGED, "Open the application"], [TEST_RECORD, "Open the application"], [AI_RULE, "Open Funder research"]] as const) {
      const row = brief.getByRole("listitem").filter({ hasText: text }).first();
      await expect(row).toContainText("For your agency");
      await expect(row.getByRole("link", { name: fix })).toBeVisible();
    }
    await expect(confirmations.getByRole("list", { name: "Missing items" })).toHaveCount(0);
    await expect(confirmations.getByText(/^Accept: /)).toHaveCount(0);
    await expect(guide(staff)).toContainText("No missing item in the strategy brief is still open."); // FR-3 (L12)
    await expect(guide(staff).getByRole("listitem").filter({ hasText: /\d\. Ask the client/ })).toContainText("Done");
    // staff may only record a grant professional's review, never waive it
    const points = await confirmations.getByRole("list", { name: "Points for a grant professional" }).getByRole("listitem").allInnerTexts();
    expect(points.length).toBeGreaterThan(0);
    await confirmations.locator("summary", { hasText: "Grant professional's review" }).click();
    await expect(staff.getByRole("form", { name: "Grant professional's review" }).getByRole("radio", { name: /Waive/ })).toHaveCount(0);
    await testData(staff);
    await axe(staff);
    await staff.context().close();

    const admin = await signIn(browser, a1);
    await open(admin, strategy());
    await admin.locator("summary", { hasText: "Grant professional's review" }).click();
    const form = admin.getByRole("form", { name: "Grant professional's review" });
    await form.getByRole("radio", { name: /Waive/ }).check();
    for (const point of points) await form.getByRole("checkbox", { name: point.trim() }).check();
    await form.getByLabel("Who confirmed it").fill("Agency admin (synthetic)");
    await form.getByLabel("Their role").fill("Admin of the agency");
    await form.getByLabel("How it was confirmed (required)").fill("No grant professional is on hand for this test round (synthetic).");
    await form.getByRole("button", { name: "Record it" }).click();
    await expect(admin.getByRole("main")).toContainText("Not reviewed by a grant professional");
    await expect(guide(admin).getByRole("listitem").filter({ hasText: "Get a grant professional's review" })).toContainText("Done");
    await testData(admin);
    await axe(admin);
    await admin.context().close();
  });

  test("6: S1 submits; A1 approves as Investigate further, and Proceed is not offered on test data", async ({ browser }) => {
    const staff = await signIn(browser, s1);
    await open(staff, strategy());
    await staff.getByRole("button", { name: "Submit for approval" }).click();
    await expect(staff.getByRole("status").filter({ hasText: "Submitted for approval" }).first()).toBeVisible();
    expect(latest().stage).toBe("strategy_approval");
    await axe(staff);
    await staff.context().close();

    const admin = await signIn(browser, a1);
    await open(admin, strategy());
    const form = admin.getByRole("form", { name: "Approve the brief" });
    await expect(form.getByRole("radio", { name: /^Proceed/ })).toHaveCount(0);
    await expect(form).toContainText("Proceed (Ready for writing) is not offered: this brief is built from test data.");
    await testData(admin);
    await axe(admin);
    await form.getByRole("radio", { name: /^Investigate further/ }).check();
    await form.getByLabel("Note").fill("Test data: worth a look only once a live record of this grant is on file.");
    await form.getByRole("button", { name: "Approve" }).click();
    const status = admin.getByRole("region", { name: "Status and approval" });
    await expect(status).toContainText("Investigate further");
    await expect(status).toContainText("Nothing listed is still open.");
    await expect(admin.getByRole("form", { name: "Approve the brief" })).toHaveCount(0);
    expect(one<{ status: string; recommendation: string }>(`select status, recommendation from grant_strategy_briefs where application_id = ${appId} order by id desc limit 1`))
      .toEqual({ status: "approved", recommendation: "investigate" });
    await axe(admin);
    await admin.context().close();
  });

  test("7: the application page shows the three assessments as Test data, with no band", async ({ page }) => {
    test.setTimeout(240_000);
    await loginWithMfa(page, s1);
    // the approval queued a re-check (grant_brief_approve), so the row is being recalculated until the worker runs it, as its cron would
    await open(page, app());
    const row = assessments(page);
    await expect(row).toContainText("Being recalculated");
    await work(page);
    expect(latest()).toMatchObject({ decision: "needs_verification", trigger: "review_approved", stage: "strategy_approval" });
    await open(page, app());
    await testData(page);
    await expect(row).toContainText(/Match: \d+ of \d+ points assessed\./);
    await expect(row).toContainText("Provisional: eligibility is not confirmed. Test data.");
    await expect(row).toContainText(/\d+ of \d+ in hand/);
    await expect(row.getByRole("button", { name: "Research Confidence" })).toBeVisible();
    await expect(row.getByRole("definition").nth(2)).toContainText("Test data");
    await expect(row).not.toContainText(/Strong fit|Moderate fit|Weak fit/); // test data: no band (spec §11.1)
    await expect(row).not.toContainText("Being recalculated");
    await expect(row.locator("summary", { hasText: "How this is calculated" })).toHaveCount(3);
    expect(await row.innerText()).not.toContain("%");
    await axe(page);
  });

  test("isolation (Review Focus 4): S2, staff of another workspace of the same client, gets the house 404 at S1's Strategy and application addresses", async ({ page }) => {
    await loginWithMfa(page, s2);
    // S2 reaches the workspace S2 is assigned to, so the 404s below are this customer's isolation, not a member who reaches nothing
    await open(page, `${base}/customers/${otherWorkspace}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(OTHER_COMPANY);
    await axe(page);
    for (const path of [strategy(), app()]) {
      const response = await page.goto(path);
      expect(response?.status(), path).toBe(404);
      await expect(page.getByRole("heading", { level: 1, name: "We could not find that page" })).toBeVisible();
      await expect(page.getByText(COMPANY)).toHaveCount(0);
      await expect(page.getByText(GRANT)).toHaveCount(0);
      await axe(page);
    }
  });

  test("8: the guide's last step is not done, and its block is test_data", async ({ page }) => {
    await loginWithMfa(page, s1);
    await open(page, app());
    const steps = guide(page).locator("ol[aria-label='Steps'] > li"); // the steps alone, not a list inside one
    // every step before it is done; Phase 3's last is the current one and waits on the test data block. Final review I-4: it says it is not
    // ready and why, never "Everything the writer needs is stored"
    // Phase 5 bridge B2 and the Phase 4 merge: Phase 5's preparation, Phase 4's writing and release and the client's part follow it, none current
    const at = (await steps.allInnerTexts()).findIndex((t) => t.includes("Not ready for writing"));
    for (let i = 0; i < at; i++) await expect(steps.nth(i)).toContainText("Done");
    for (const [i, title] of ["Choose a lead", "Write the application", "Our own review", "Release to the client", "Client approval and submission"].entries()) {
      await expect(steps.nth(at + 1 + i)).toContainText(title);
      await expect(steps.nth(at + 1 + i)).not.toHaveAttribute("aria-current", "step");
    }
    expect(await steps.count()).toBe(at + 6);
    const last = steps.nth(at);
    await expect(last).toContainText("Not ready for writing");
    await expect(last).not.toContainText("Done");
    await expect(last).toHaveAttribute("aria-current", "step");
    await expect(last).toContainText(TEST_DATA_BLOCK);
    await expect(last).not.toContainText("Everything the writer needs is stored.");
    await testData(page);
    await axe(page);
  });
});
