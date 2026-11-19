import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { seedSql, writerFixtures } from "../../../scripts/seed-grant-writer";
import { type AnthropicMock, startAnthropicMock } from "../../integration/mocks/anthropic";
import { ANTHROPIC_MOCK_PORT } from "../app-url";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa, PAGE_LOAD_MS } from "../helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp, superuser } from "../users";

// The Budget page (grant writer Phase 4 Task 15, spec §12, §18). This spec's owner and staff member S join the suite's single agency; S is
// assigned to the grant workspace the writer seed makes in this spec's funding client from the hand-written fixture (test data)
// cost-share-indirect (award range $100,000 to $500,000, a 25 percent cost share, $135,000 of confirmed matching funds). Phase 3's seeds
// write no AI rule, so beforeAll writes one approved program-level allowed rule for the fixture grant as the database owner, as the
// integration tests do. S starts the writing and confirms the plan; the Project Narrative gets three sentences as the database owner. On
// the Budget page S starts a budget of one period and asks for a proposed structure (the spend question of spec §7.3 first); the grant
// worker runs the build_budget job against the Claude stand-in, which answers with tests/fixtures/grants/writer/model/budget-cost-share.json
// (never the real API). The lines arrive marked for the client except the matching funds, copied as cost share; S fills in the amounts,
// is refused GR108 for a request over the ceiling, fixes it, links the one line the narrative does not explain, and confirms. The section
// editor's source picker then offers the budget's lines (ruling T14-a). Every state passes axe; screenshots go to the plan's own folder.
const ownerEmail = "e2e-writer-budget-owner@example.com";
const staffEmail = "e2e-writer-budget-staff@example.com";
const CLIENT = "E2E Grant Writer Budget";
const NOTICE = "Budget test AI notice";
const SHOTS = ".superpowers/sdd/2026-11-16-grant-writer-phase-4/screens";
const ANSWER = (JSON.parse(readFileSync("tests/fixtures/grants/writer/model/budget-cost-share.json", "utf8")) as { answer: unknown }).answer;
const ASK = "This will use part of this month's AI allowance. Continue?";
const QUOTE = "Applicants may use software tools to prepare any part of this application.";
const GR108 = "The budget total is outside the award range the funder states.";
const ENGINEER = "Project engineer who installs and runs the two filter skids";
const SKIDS = "Two solar-powered filter skids";
const VISITS = "Site visits to the two demonstration systems";
const SHARE = "Cost share toward the filter skids, from the company's matching funds";
let staff: Credentials;
let claude: AnthropicMock;
let clientId = 0;
let app = 0;
let opportunity = 0;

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

// superuser, with the database's own words when it refuses (the CLI writes them to stdout)
function sql(statement: string) {
  try {
    superuser(statement);
  } catch (error) {
    throw new Error(`${(error as { stdout?: string }).stdout ?? ""}`.trim() || String(error));
  }
}

// The seed's own statement (scripts/seed-grant-writer.ts) over the fixture, run as the local superuser from a file, as the seed runs it.
function seed() {
  const dir = mkdtempSync(join(tmpdir(), "e2e-writer-budget-"));
  try {
    const file = join(dir, "seed.sql");
    writeFileSync(file, seedSql(clientId, writerFixtures().filter((f) => f.name === "cost-share-indirect")));
    execFileSync(process.execPath, ["node_modules/supabase/dist/supabase.js", "db", "query", "--local", "--agent", "no", "-f", file], { encoding: "utf8", stdio: "pipe" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function removeAll() {
  sql(`do $$ begin
  delete from public.grant_ai_use_rules where source_url like 'https://www.example.org/budget-test/%';
  update public.grant_knowledge_items set current_version_id = null where title like '${NOTICE}%';
  delete from public.grant_knowledge_items where title like '${NOTICE}%';
end $$`);
  await deleteClientsNamed(CLIENT); // the client's removal takes its applications and their writing with it
}

const writing = () => `/clients/${clientId}/grants/applications/${app}/writing`;

// The worker runs until the budget's proposal request has ended.
async function work(page: Page) {
  for (let i = 0; i < 5; i++) {
    const worked = await page.request.post("/api/grants/worker", { headers: { Authorization: `Bearer ${process.env.WORKER_SECRET}` } });
    expect(worked.status()).toBe(200);
    const open = localQuery<{ n: number }>(`select count(*)::int as n from grant_budgets b join grant_proposals p on p.id = b.proposal_id
      where p.application_id = ${app} and b.proposal_requested_at is not null`)[0]!.n;
    if (open === 0) return;
  }
  throw new Error("the budget job did not end");
}

// An approved program-level allowed rule of the client's agency for the fixture grant, citing a notice of that grant with stored text (as the
// integration tests write it). Written in the test, after the page is seen with no rule recorded (fix round 1, M5).
function writeRule() {
  sql(`do $$
declare v_agency bigint; v_item bigint; v_version bigint; v_section bigint;
begin
  select agency_id into v_agency from public.clients where id = ${clientId};
  insert into public.grant_knowledge_items (owner_agency_id, scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label,
                                            data_origin, retrieved_from)
  values (v_agency, 'program', ${opportunity}, 'notice', '${NOTICE}', 'https://www.example.org/budget-test/ai',
          'public_domain_us_gov', '17 U.S.C. 105', 'verified', 'live', 'tests') returning id into v_item;
  insert into public.grant_knowledge_versions (item_id, owner_agency_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  values (v_item, v_agency, repeat('e', 64), 'read', true, '{0}', 'tests', 'live') returning id into v_version;
  insert into public.grant_knowledge_sections (version_id, item_id, owner_agency_id, section_no, heading, char_start, char_end, section_hash, text)
  values (v_version, v_item, v_agency, 1, 'Use of AI', 0, 80, repeat('f', 64), '${QUOTE}') returning id into v_section;
  update public.grant_knowledge_items set current_version_id = v_version where id = v_item;
  insert into public.grant_ai_use_rules (opportunity_id, owner_agency_id, rule, item_id, section_id, quote, source_url, approved_at)
  values (${opportunity}, v_agency, 'allowed', v_item, v_section, '${QUOTE}', 'https://www.example.org/budget-test/ai', now());
end $$`);
}

const line = (page: Page, description: string): Locator => page.getByRole("listitem").filter({ has: page.getByText(description, { exact: true }) });

// Fills a line's amount by hand: its quantity and unit cost, the amount a staff entry; `unit` changes what the quantity counts (fix round 1, I2).
async function fill(page: Page, description: string, quantity: string, unitCost: string, unit?: string) {
  const row = line(page, description);
  await row.locator("summary", { hasText: "Edit" }).click();
  if (unit !== undefined) await row.getByLabel("Counted in").fill(unit);
  await row.getByLabel("Quantity").fill(quantity);
  await row.getByLabel("Unit cost, in dollars").fill(unitCost);
  await row.getByLabel("Where the amount comes from").selectOption("staff_entry");
  await row.getByRole("button", { name: "Save the line" }).click();
  await expect(row.getByRole("status")).toHaveText("Saved.", { timeout: PAGE_LOAD_MS });
}

test.describe.serial("grant writer budget", () => {
  test.beforeAll(async () => {
    await removeAll(); // left by an interrupted run
    claude = await startAnthropicMock({ port: ANTHROPIC_MOCK_PORT });
    claude.reply = (body) => ({
      status: 200,
      body: {
        id: "msg_budget", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: JSON.stringify(ANSWER) }], stop_reason: "end_turn",
        stop_sequence: null, usage: { input_tokens: 5_000, output_tokens: 1_500 },
      },
    });
    const owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
    staff = await signedUp(staffEmail, { role: "staff", clientIds: [clientId] });
    seed();
    const found = localQuery<{ id: number; opportunity_id: number }>(`select a.id, a.opportunity_id from grant_applications a join grant_opportunities o on o.id = a.opportunity_id
      where a.client_id = ${clientId} and o.source_id = 'fixture-writer-cost-share-indirect'`)[0]!;
    app = found.id;
    superuser(`insert into public.grant_workspace_staff (client_id, workspace_id, user_id)
      select a.client_id, a.workspace_id, u.id from public.grant_applications a, auth.users u where a.id = ${app} and u.email = '${staffEmail}'`);
    opportunity = found.opportunity_id;
  });
  test.afterAll(async () => {
    await removeAll();
    for (const email of [staffEmail, ownerEmail]) await deleteUserByEmail(email);
    await claude?.close();
  });

  test("S asks for a proposed structure, fills in the amounts, is refused over the ceiling, fixes it, links a line and confirms", async ({ page }) => {
    test.setTimeout(300_000); // one journey: the plan, the worker, many saves, axe scans, screenshots at two widths
    await loginWithMfa(page, staff);

    // the writing and its plan, then three sentences of the narrative (as the database owner) for the lines to point at
    await open(page, writing());
    await page.getByRole("button", { name: "Start writing" }).click();
    await expect(page).toHaveURL(new RegExp(`${writing()}/plan$`), { timeout: PAGE_LOAD_MS });
    await hydrated(page);
    const unplaced = page.getByRole("region", { name: /^Not yet placed/ });
    if ((await unplaced.count()) > 0) {
      for (const field of await unplaced.getByLabel("Or say how the sections answer it").all()) await field.fill("Every section answers it together (synthetic).");
      await unplaced.getByRole("button", { name: "Save" }).click();
      await expect(unplaced.getByRole("status")).toHaveText("Saved.");
    }
    await page.getByRole("button", { name: "Confirm plan" }).click();
    await expect(page).toHaveURL(new RegExp(`${writing()}$`), { timeout: PAGE_LOAD_MS });
    const narrative = localQuery<{ id: number }>(`select s.id from grant_proposal_sections s join grant_proposals p on p.id = s.proposal_id
      where p.application_id = ${app} order by s.position limit 1`)[0]!.id;
    sql(`do $$ declare v bigint; begin
  insert into public.grant_section_versions (client_id, workspace_id, section_id, version_no, input_id, action, author_kind, body, body_hash, word_count, char_count, ai_derived)
  select s.client_id, s.workspace_id, s.id, 1, p.input_id, 'manual_edit', 'staff',
    '{"paragraphs": [{"sentences": [{"id": 1, "text": "The engineer installs and runs the skids.", "kind": "framing", "cites": []},
                                    {"id": 2, "text": "One skid goes to each water system.", "kind": "framing", "cites": []},
                                    {"id": 3, "text": "The company pays its share in cash.", "kind": "framing", "cites": []}]}]}',
    repeat('c', 64), 22, 114, false
  from public.grant_proposal_sections s join public.grant_proposals p on p.id = s.proposal_id where s.id = ${narrative} returning id into v;
  update public.grant_proposal_sections set current_version_id = v where id = ${narrative};
end $$`);

    // the Writing page leads to the budget, which starts with its periods
    await open(page, writing());
    await page.getByRole("region", { name: "Budget, review and sign-offs" }).getByRole("link", { name: "Open the budget" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Budget" })).toBeVisible({ timeout: PAGE_LOAD_MS });
    await hydrated(page);
    await expect(page.getByRole("note").filter({ hasText: "Test data" })).toBeVisible();
    await axe(page);
    await page.getByLabel("Budget periods").selectOption("1");
    await page.getByRole("button", { name: "Start the budget" }).click();
    await expect(page.getByRole("main")).toContainText("No budget lines yet.", { timeout: PAGE_LOAD_MS });
    // fix round 1 (M5): no AI rule is recorded yet (not_stated), so no proposed structure is offered, and the page says why
    await expect(page.getByRole("main")).toContainText("This funder's rule on AI-written text has not been recorded.");
    await expect(page.getByRole("main")).not.toContainText("ask for a proposed structure");
    await expect(page.getByRole("button", { name: "Ask for a proposed structure" })).toHaveCount(0);
    await axe(page);
    writeRule();
    await page.reload();
    await hydrated(page);
    await expect(page.getByRole("main")).toContainText("Add a line, or ask for a proposed structure.");
    await axe(page);
    await shots(page, "writing-budget-empty");

    // the model action asks first (spec §7.3); the worker proposes the lines from the recorded answer
    await page.getByRole("button", { name: "Ask for a proposed structure" }).click();
    const ask = page.getByRole("dialog", { name: "Ask for a proposed budget structure?" });
    await expect(ask).toContainText(ASK);
    await expect(ask).toContainText("It writes no amounts");
    await axe(page);
    await ask.getByRole("button", { name: "Yes, propose it" }).click();
    await expect(ask).toHaveCount(0);
    await expect(page.getByRole("main")).toContainText("A budget structure is being proposed.");
    await work(page);
    await page.reload();
    await hydrated(page);
    for (const d of [ENGINEER, SKIDS, VISITS]) await expect(line(page, d)).toContainText("For the client to provide");
    await expect(line(page, SHARE)).toContainText("$135,000.00");
    await expect(line(page, SHARE)).toContainText("Cost share");
    await expect(line(page, VISITS)).toContainText("Not explained in the narrative");
    // the Flow: the next step names the lines still needing an amount
    await expect(page.getByRole("main")).toContainText(`Next step: Fill in the amounts marked for the client: ${ENGINEER}, ${SKIDS} and ${VISITS}.`);
    await axe(page);
    await shots(page, "writing-budget-proposed");

    // the amounts by hand; the request over the ceiling is refused at confirmation (GR108)
    await fill(page, ENGINEER, "12", "8000");
    await fill(page, SKIDS, "2", "250000");
    await fill(page, VISITS, "4", "1500", "round trips");
    await expect(line(page, VISITS)).toContainText("4 round trips at $1,500.00"); // fix round 1 (I2): staff set what the quantity counts
    await expect(line(page, SKIDS)).toContainText("$500,000.00");
    const totals = page.getByRole("region", { name: "Totals" });
    await expect(totals).toContainText("$602,000.00");
    await page.getByRole("button", { name: "Confirm budget" }).first().click();
    const confirm = page.getByRole("dialog", { name: "Confirm the budget?" });
    await expect(confirm).toContainText(VISITS); // the line the narrative does not explain asks for a note
    await confirm.getByRole("button", { name: "Confirm budget" }).click();
    await expect(confirm.getByRole("alert")).toHaveText(GR108, { timeout: PAGE_LOAD_MS });
    await axe(page);
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("region", { name: "Checks" })).toContainText("outside the award range");

    await fill(page, SKIDS, "2", "150000");
    await expect(totals).toContainText("$402,000.00", { timeout: PAGE_LOAD_MS });

    // the one line the narrative does not explain, linked to a sentence of it
    const visits = line(page, VISITS);
    await visits.locator("summary", { hasText: "Link to the narrative" }).click();
    const links = visits.getByRole("form", { name: `Link ${VISITS} to the narrative` });
    await links.getByLabel("Sentence 1: The engineer installs and runs the skids.").check();
    await axe(page);
    await links.getByRole("button", { name: "Save the links" }).click();
    await expect(visits.getByRole("status")).toHaveText("Links saved.", { timeout: PAGE_LOAD_MS });
    await expect(visits).not.toContainText("Not explained in the narrative", { timeout: PAGE_LOAD_MS });
    await expect(page.getByRole("main")).toContainText("Next step: Confirm the budget.");

    await page.getByRole("button", { name: "Confirm budget" }).first().click();
    await expect(confirm).not.toContainText(VISITS);
    await confirm.getByRole("button", { name: "Confirm budget" }).click();
    await expect(page.getByRole("main")).toContainText("Confirmed", { timeout: PAGE_LOAD_MS });
    await expect(page.getByRole("main")).toContainText("Next step: The budget is confirmed.");
    await axe(page);
    await shots(page, "writing-budget-confirmed");

    // ruling T14-a: the section editor's source picker offers the budget's lines
    await open(page, `${writing()}/sections/${narrative}`);
    await page.getByRole("group", { name: "Sentence 2", exact: true }).getByRole("button", { name: "Add a source" }).click();
    const picker = page.getByRole("dialog", { name: "Add a source to sentence 2" });
    await picker.getByLabel("Find a source").fill("skids");
    await expect(picker).toContainText(`Budget line: Equipment, period 1: ${SKIDS}`);
    await axe(page);

    // fix round 1 (M1): new research taken while a proposal of this budget is still open offers no new budget until the request ends
    // (the states set as the database owner: the new research seeded and taken, and the request open)
    seed();
    sql(`do $$ begin
  update public.grant_proposals p set input_id = i.id from public.grant_writer_inputs i
  where p.application_id = ${app} and i.application_id = ${app} and i.superseded_at is null;
  update public.grant_budgets b set proposal_requested_at = now(), proposal_requested_by = (select id from auth.users where email = '${staffEmail}')
  from public.grant_proposals p where p.id = b.proposal_id and p.application_id = ${app} and b.current;
end $$`);
    await open(page, `${writing()}/budget`);
    await expect(page.getByRole("main")).toContainText("This budget was built on earlier research.");
    await expect(page.getByRole("main")).toContainText("A budget structure is being proposed.");
    await expect(page.getByRole("button", { name: "Start a new budget" })).toHaveCount(0);
    await axe(page);
  });
});
