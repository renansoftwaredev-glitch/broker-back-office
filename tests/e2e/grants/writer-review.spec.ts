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

// The Review page (grant writer Phase 4 Task 18, spec §13, §18). This spec's owner and staff member S join the suite's single agency; S is
// assigned to the two grant workspaces the writer seed makes in this spec's funding client from the hand-written fixtures (test data)
// nsf-rubric-full (three weighted criteria) and state-no-rubric (no published criteria). Phase 3's seeds write no AI rule, so beforeAll
// writes one approved program-level allowed rule for the nsf grant as the database owner, as the integration tests do. S starts each
// application's writing and confirms its plan; the sections get text as the database owner (the drafting is not this spec's). On the
// Review page S asks for a review (the spend question of spec §7.3 first); the grant worker runs the review_proposal jobs against the
// Claude stand-in, which answers each call with tests/fixtures/grants/writer/model/review-nsf.json's answer for the criterion it names, or
// review-nih.json's one answer (never the real API). nsf: the practice score's sentence word for word, the criterion results, "Use this
// wording" on the major finding (full_drafting), the major finding rejected with a note, the critical one's Reject refused for staff
// (GR113), and the minor one fixed in the editor (Fix opens the section at the sentence) and marked fixed. state-no-rubric: no score, the
// no-rubric sentence, no "Use this wording", and after three rounds with no gain the no-gain advice, also in the spend question. A second
// staff member S2, assigned to the state workspace only, gets the house 404 at the nsf Review page. Every state passes axe; screenshots go
// to the plan's own folder (git-ignored).
const ownerEmail = "e2e-writer-review-owner@example.com";
const staffEmail = "e2e-writer-review-staff@example.com";
const otherEmail = "e2e-writer-review-other@example.com";
const CLIENT = "E2E Grant Writer Review";
const NOTICE = "Review test AI notice";
const SHOTS = ".superpowers/sdd/2026-11-16-grant-writer-phase-4/screens";
type Answers = { answers: Record<string, unknown> };
const NSF = JSON.parse(readFileSync("tests/fixtures/grants/writer/model/review-nsf.json", "utf8")) as Answers;
const NIH = JSON.parse(readFileSync("tests/fixtures/grants/writer/model/review-nih.json", "utf8")) as Answers;
const ASK = "This will use part of this month's AI allowance. Continue?";
const QUOTE = "Applicants may use software tools to prepare any part of this application.";
const SCORE = "Internal practice score: 55 of 80 points assessed. 20 points not judged. This is our reviewer's reading of the draft against the funder's published criteria. It is not the funder's score and does not predict the funder's decision.";
const NO_RUBRIC = "This funder publishes no scoring criteria in the documents we read. The review checks each section against the funder's instructions, and gives no score.";
const NO_GAIN = "Two review rounds brought no gain. A person should decide what to change next.";
const GR113 = "Only an owner or admin can do this.";
let staff: Credentials;
let other: Credentials;
let claude: AnthropicMock;
let clientId = 0;
let nsfApp = 0;
let stateApp = 0;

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

// The seed's own statement (scripts/seed-grant-writer.ts) over the two fixtures, run as the local superuser from a file, as the seed runs it.
// Run again for a fixture, it writes new research for that application (an input that supersedes the last).
function seed(names = ["nsf-rubric-full", "state-no-rubric"]) {
  const dir = mkdtempSync(join(tmpdir(), "e2e-writer-review-"));
  try {
    const file = join(dir, "seed.sql");
    writeFileSync(file, seedSql(clientId, writerFixtures().filter((f) => names.includes(f.name))));
    execFileSync(process.execPath, ["node_modules/supabase/dist/supabase.js", "db", "query", "--local", "--agent", "no", "-f", file], { encoding: "utf8", stdio: "pipe" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const appOf = (name: string) =>
  localQuery<{ id: number; opportunity_id: number }>(`select a.id, a.opportunity_id from grant_applications a join grant_opportunities o on o.id = a.opportunity_id
    where a.client_id = ${clientId} and o.source_id = 'fixture-writer-${name}'`)[0]!;
const writing = (app: number) => `/clients/${clientId}/grants/applications/${app}/writing`;

async function removeAll() {
  sql(`do $$ begin
  delete from public.grant_ai_use_rules where source_url like 'https://www.example.org/review-e2e/%';
  update public.grant_knowledge_items set current_version_id = null where title like '${NOTICE}%';
  delete from public.grant_knowledge_items where title like '${NOTICE}%';
end $$`);
  await deleteClientsNamed(CLIENT); // the client's removal takes its applications and their writing with it
}

// An approved program-level allowed rule of the client's agency for a fixture grant, citing a notice of that grant with stored text.
function writeRule(opportunityId: number) {
  sql(`do $$
declare v_agency bigint; v_item bigint; v_version bigint; v_section bigint;
begin
  select agency_id into v_agency from public.clients where id = ${clientId};
  insert into public.grant_knowledge_items (owner_agency_id, scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label,
                                            data_origin, retrieved_from)
  values (v_agency, 'program', ${opportunityId}, 'notice', '${NOTICE}', 'https://www.example.org/review-e2e/ai',
          'public_domain_us_gov', '17 U.S.C. 105', 'verified', 'live', 'tests') returning id into v_item;
  insert into public.grant_knowledge_versions (item_id, owner_agency_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  values (v_item, v_agency, repeat('e', 64), 'read', true, '{0}', 'tests', 'live') returning id into v_version;
  insert into public.grant_knowledge_sections (version_id, item_id, owner_agency_id, section_no, heading, char_start, char_end, section_hash, text)
  values (v_version, v_item, v_agency, 1, 'Use of AI', 0, 80, repeat('f', 64), '${QUOTE}') returning id into v_section;
  update public.grant_knowledge_items set current_version_id = v_version where id = v_item;
  insert into public.grant_ai_use_rules (opportunity_id, owner_agency_id, rule, item_id, section_id, quote, source_url, approved_at)
  values (${opportunityId}, v_agency, 'allowed', v_item, v_section, '${QUOTE}', 'https://www.example.org/review-e2e/ai', now());
end $$`);
}

// A staff version of a section, written as the database owner on top of its current one (the drafting is not this spec's).
type S = { id: number; text: string; kind: string; cites?: string[] };
function writeText(app: number, title: string, sentences: S[]) {
  const body = JSON.stringify({ paragraphs: [{ sentences: sentences.map((s) => ({ cites: [], ...s })) }] }).replaceAll("'", "''");
  sql(`do $$ declare s public.grant_proposal_sections; v bigint; begin
  select x.* into s from public.grant_proposal_sections x join public.grant_proposals p on p.id = x.proposal_id where p.application_id = ${app} and x.title = '${title}';
  insert into public.grant_section_versions (client_id, workspace_id, section_id, version_no, parent_version_id, input_id, action, author_kind, body, body_hash,
                                             word_count, char_count, ai_derived)
  values (s.client_id, s.workspace_id, s.id, (select coalesce(max(x.version_no), 0) + 1 from public.grant_section_versions x where x.section_id = s.id),
          s.current_version_id, (select p.input_id from public.grant_proposals p where p.id = s.proposal_id), 'manual_edit', 'staff', '${body}'::jsonb,
          repeat('c', 64), 10, 60, false)
  returning id into v;
  update public.grant_proposal_sections set current_version_id = v where id = s.id;
end $$`);
}

// Starts the writing of an application from its Writing page and confirms its plan, after saying how the sections answer any criterion
// not yet placed.
async function startAndConfirm(page: Page, app: number) {
  await open(page, writing(app));
  await page.getByRole("button", { name: "Start writing" }).click();
  await expect(page).toHaveURL(new RegExp(`${writing(app)}/plan$`), { timeout: PAGE_LOAD_MS });
  await hydrated(page);
  const unplaced = page.getByRole("region", { name: /^Not yet placed/ });
  if ((await unplaced.count()) > 0) {
    for (const field of await unplaced.getByLabel("Or say how the sections answer it").all()) await field.fill("Every section answers it together (synthetic).");
    await unplaced.getByRole("button", { name: "Save" }).click();
    await expect(unplaced.getByRole("status")).toHaveText("Saved.");
  }
  await page.getByRole("button", { name: "Confirm plan" }).click();
  await expect(page).toHaveURL(new RegExp(`${writing(app)}$`), { timeout: PAGE_LOAD_MS });
  await hydrated(page);
}

// The worker runs until the application's review round has ended.
async function work(page: Page, app: number) {
  for (let i = 0; i < 6; i++) {
    const worked = await page.request.post("/api/grants/worker", { headers: { Authorization: `Bearer ${process.env.WORKER_SECRET}` } });
    expect(worked.status()).toBe(200);
    const running = localQuery<{ n: number }>(`select count(*)::int as n from grant_reviews r join grant_proposals p on p.id = r.proposal_id
      where p.application_id = ${app} and r.status = 'running'`)[0]!.n;
    if (running === 0) return;
  }
  throw new Error("the review jobs did not end");
}

// Asks for a review round from the Review page (the spend question first), and runs it.
async function review(page: Page, app: number) {
  await page.getByRole("button", { name: "Ask for a review" }).click();
  const ask = page.getByRole("dialog", { name: "Ask for a review?" });
  await expect(ask).toContainText(ASK);
  await ask.getByRole("button", { name: /^Yes, review/ }).click();
  await expect(ask).toHaveCount(0);
  await expect(page.getByRole("main")).toContainText("A review is running.", { timeout: PAGE_LOAD_MS });
  await work(page, app);
  await page.reload();
  await hydrated(page);
}

// a finding of the shown round, by words of its problem
const finding = (page: Page, text: string): Locator => page.getByRole("region", { name: "Findings" }).getByRole("listitem").filter({ hasText: text });

test.describe.serial("grant writer review", () => {
  test.beforeAll(async () => {
    await removeAll(); // left by an interrupted run
    claude = await startAnthropicMock({ port: ANTHROPIC_MOCK_PORT });
    // the answer for the criterion a call names (the input's criterion key), or nih's one answer
    claude.reply = (body) => {
      const content = (body.messages as { content: string }[])[0]!.content;
      const key = Object.keys(NSF.answers).find((k) => content.includes(`"criterion":{"key":"${k}"`));
      return {
        status: 200,
        body: {
          id: "msg_review", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: JSON.stringify(key ? NSF.answers[key] : NIH.answers.any) }],
          stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 4_000, output_tokens: 900 },
        },
      };
    };
    const owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
    staff = await signedUp(staffEmail, { role: "staff", clientIds: [clientId] });
    other = await signedUp(otherEmail, { role: "staff", clientIds: [clientId] });
    seed();
    const nsf = appOf("nsf-rubric-full");
    nsfApp = nsf.id;
    stateApp = appOf("state-no-rubric").id;
    superuser(`insert into public.grant_workspace_staff (client_id, workspace_id, user_id)
      select a.client_id, a.workspace_id, u.id from public.grant_applications a, auth.users u
      where a.client_id = ${clientId} and (u.email = '${staffEmail}' or (u.email = '${otherEmail}' and a.id = ${stateApp}))`);
    writeRule(nsf.opportunity_id);
  });
  test.afterAll(async () => {
    await removeAll();
    for (const email of [otherEmail, staffEmail, ownerEmail]) await deleteUserByEmail(email);
    await claude?.close();
  });

  test("S asks for a review, reads the score, rejects a major finding, is refused on a critical one, and fixes a minor one", async ({ page }) => {
    test.setTimeout(300_000); // one journey: the plan, the worker, several saves, axe scans, screenshots at two widths
    await loginWithMfa(page, staff);
    await startAndConfirm(page, nsfApp);

    // the Writing page leads to the Review page, which starts empty; with no section written nobody is asked the money question for a
    // review the database would refuse (fix round 1, M5)
    await open(page, writing(nsfApp));
    await page.getByRole("region", { name: "Budget, review and sign-offs" }).getByRole("link", { name: "Open the review" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Review" })).toBeVisible({ timeout: PAGE_LOAD_MS });
    await hydrated(page);
    await expect(page.getByRole("note").filter({ hasText: "Test data" })).toBeVisible();
    await expect.soft(page.getByRole("button", { name: "Ask for a review" })).toHaveCount(0);
    await expect.soft(page.getByRole("main")).toContainText("Next step: Write a section before asking for a review. A section with no words is not reviewed.");
    writeText(nsfApp, "Project Summary", [{ id: 1, text: "This summary sets out the project in brief.", kind: "framing" }]);
    writeText(nsfApp, "Project Description", [
      { id: 1, text: "This section describes the proposed work and why it matters.", kind: "framing" },
      { id: 2, text: "Quillfeather Robotics LLC designs and builds field sensors for agriculture.", kind: "fact", cites: ["fact:-1106"] },
      { id: 3, text: "The project will build a low-power soil sensor array that tells small farms when to irrigate.", kind: "fact", cites: ["fact:-1104"] },
    ]);
    writeText(nsfApp, "Commercialization Plan", [{ id: 1, text: "The team will build and field-test twenty sensor units during the project.", kind: "plan" }]);
    await page.reload();
    await hydrated(page);
    await expect(page.getByRole("main")).toContainText("Not reviewed yet.");
    await expect(page.getByRole("main")).toContainText("Next step: Ask for a review of the current text.");
    await axe(page);
    await shots(page, "writing-review-empty");

    // the model action asks first (spec §7.3); the worker reviews each criterion from the recorded answers
    await page.getByRole("button", { name: "Ask for a review" }).click();
    await expect(page.getByRole("dialog", { name: "Ask for a review?" })).toContainText(ASK);
    await axe(page);
    await page.getByRole("dialog", { name: "Ask for a review?" }).getByRole("button", { name: "Cancel" }).click();
    await review(page, nsfApp);

    // the practice score in its fixed words, points only; the criteria with their results
    const standing = page.getByRole("region", { name: "Where it stands" });
    await expect(standing.getByText(SCORE, { exact: true })).toBeVisible();
    await expect(page.getByRole("main")).not.toContainText("%");
    const criteria = page.getByRole("region", { name: "Criteria" });
    await expect(criteria.getByRole("listitem").filter({ hasText: "Intellectual Merit" })).toContainText("Partly meets");
    await expect(criteria.getByRole("listitem").filter({ hasText: "Intellectual Merit" })).toContainText("25 of 50 points");
    await expect(criteria.getByRole("listitem").filter({ hasText: "Broader Impacts" })).toContainText("Meets");
    await expect(criteria.getByRole("listitem").filter({ hasText: "Commercial Impact" })).toContainText("Not judged");
    const major = finding(page, "The sentence says what the company does but not why it can carry out this work.");
    const critical = finding(page, "The funder asks for");
    const minor = finding(page, "The opening sentence is general.");
    await expect(major).toContainText("Quillfeather Robotics LLC designs and builds field sensors for farms."); // its wording, under full_drafting
    await expect(major.getByRole("button", { name: "Use this wording" })).toBeVisible();
    await expect(page.getByRole("main")).toContainText("Next step: Resolve the critical findings");
    await expect.soft(page.getByRole("main")).toContainText("one that partly meets half, rounded down to whole points"); // fix round 1, M3
    await expect.soft(page.getByRole("region", { name: "Rounds" })).toContainText(SCORE); // M1: the fixed sentence, never bare points
    // M8: each control names its finding by severity and kind, so two findings on one sentence are told apart
    await expect.soft(minor.getByRole("link", { name: "Fix sentence 1 of Project Description: minor finding, clarity", exact: true })).toHaveCount(1);
    await expect.soft(major.locator("summary", { hasText: "Reject" })).toHaveAccessibleName("Reject sentence 2 of Project Description: major finding, fit with the criterion");
    await axe(page);
    await shots(page, "writing-review-round");
    // M4: the Writing page's Review row counts what is open, the findings for a person to judge too
    await open(page, writing(nsfApp));
    await expect.soft(page.getByRole("region", { name: "Budget, review and sign-offs" }))
      .toContainText("Round 1 done. Open: 1 critical, 1 major, 1 for a person to judge.");
    await open(page, `${writing(nsfApp)}/review`);

    // a major finding rejected with a note
    await major.locator("summary", { hasText: "Reject" }).click();
    await major.getByLabel("Why").fill("The company's record is set out in the next section.");
    await axe(page);
    await major.getByRole("button", { name: "Reject the finding" }).click();
    await expect(major).toContainText("Rejected", { timeout: PAGE_LOAD_MS });
    await expect(major).toContainText("The company's record is set out in the next section.");
    await expect(major.getByRole("button", { name: "Use this wording" })).toHaveCount(0);

    // staff cannot reject a critical finding (GR113)
    await critical.locator("summary", { hasText: "Reject" }).click();
    await critical.getByLabel("Why").fill("The funder waived the letter for this round.");
    await critical.getByRole("button", { name: "Reject the finding" }).click();
    await expect(critical.getByRole("alert")).toHaveText(GR113, { timeout: PAGE_LOAD_MS });
    await axe(page);

    // Fix opens the section at the sentence; the sentence changed by hand, then the finding marked fixed by that version
    await minor.getByRole("link", { name: /^Fix/ }).click();
    await expect(page).toHaveURL(/\/writing\/sections\/\d+#sentence-1$/, { timeout: PAGE_LOAD_MS });
    await hydrated(page);
    const first = page.getByRole("group", { name: "Sentence 1", exact: true });
    await expect(first).toBeInViewport();
    await expect.soft(first).not.toHaveCSS("box-shadow", "none"); // M6: highlighted after the in-app link too, not only on a full load
    await first.getByRole("textbox").fill("Small farms need to know when to irrigate, and this project shows them.");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible({ timeout: PAGE_LOAD_MS });
    await open(page, `${writing(nsfApp)}/review`);
    await expect(page.getByRole("main")).toContainText("The text changed since round 1.");
    await minor.getByRole("button", { name: "Mark fixed" }).click();
    await expect(minor).toContainText("Fixed", { timeout: PAGE_LOAD_MS });
    await expect(minor.getByRole("button", { name: "Mark fixed" })).toHaveCount(0);
    await axe(page);
    await shots(page, "writing-review-resolved");

    // M2: after new research is taken, the shown round still reads its own research's rubric (the new research here publishes none;
    // the states set as the database owner: the new research seeded with state-no-rubric's rubric, and taken)
    seed(["nsf-rubric-full"]);
    const noRubric = JSON.stringify((JSON.parse(readFileSync("tests/fixtures/grants/writer/packets/state-no-rubric.json", "utf8")) as { packet: { rubric: unknown } }).packet.rubric);
    sql(`do $$ begin
  update public.grant_writer_inputs i set packet = jsonb_set(i.packet, '{packet,rubric}', '${noRubric.replaceAll("'", "''")}'::jsonb)
  where i.application_id = ${nsfApp} and i.superseded_at is null;
  update public.grant_proposals p set input_id = i.id from public.grant_writer_inputs i
  where p.application_id = ${nsfApp} and i.application_id = ${nsfApp} and i.superseded_at is null;
end $$`);
    await open(page, `${writing(nsfApp)}/review`);
    await expect.soft(page.getByRole("region", { name: "Where it stands" }).getByText(SCORE, { exact: true })).toBeVisible();
    await expect.soft(page.getByText(NO_RUBRIC, { exact: true })).toHaveCount(0);
    await expect.soft(page.getByRole("region", { name: "Criteria" })).toBeVisible();
  });

  test("with no published criteria: no score, the no-rubric sentence, and after rounds with no gain the advice", async ({ page }) => {
    test.setTimeout(300_000);
    await loginWithMfa(page, staff);
    await startAndConfirm(page, stateApp);
    writeText(stateApp, "Business Description", [{ id: 1, text: "The business runs a shop on Main Street.", kind: "framing" }]);
    writeText(stateApp, "Project Plan", [{ id: 1, text: "The work replaces the storefront windows.", kind: "plan" }]);
    await open(page, `${writing(stateApp)}/review`);
    await expect(page.getByText(NO_RUBRIC, { exact: true })).toBeVisible();
    await axe(page);

    await review(page, stateApp);
    await expect(page.getByText(NO_RUBRIC, { exact: true })).toBeVisible();
    await expect(page.getByRole("main")).not.toContainText("Internal practice score");
    await expect(page.getByRole("region", { name: "Sections judged" }).getByRole("listitem")).toHaveCount(2);
    await expect(page.getByRole("button", { name: "Use this wording" })).toHaveCount(0); // the funder's rule is not recorded
    await expect(page.getByRole("main")).not.toContainText(NO_GAIN);
    await axe(page);
    await shots(page, "writing-review-no-rubric");

    // two more rounds on the same text bring no gain: the page says so, and the spend question too
    await review(page, stateApp);
    await expect(page.getByRole("main")).not.toContainText(NO_GAIN);
    await review(page, stateApp);
    await expect(page.getByRole("main")).toContainText(NO_GAIN);
    await expect(page.getByRole("region", { name: "Rounds" }).getByRole("listitem")).toHaveCount(3);
    await page.getByRole("button", { name: "Ask for a review" }).click();
    const ask = page.getByRole("dialog", { name: "Ask for a review?" });
    await expect(ask).toContainText(NO_GAIN);
    await expect(ask.getByRole("button", { name: "Yes, review again" })).toBeVisible();
    await axe(page);
    await shots(page, "writing-review-no-gain");
  });

  test("S2, staff of the client assigned to another workspace, gets the house 404 at the Review page", async ({ page }) => {
    await loginWithMfa(page, other);
    const response = await page.goto(`${writing(nsfApp)}/review`);
    expect(response?.status()).toBe(404);
    await axe(page);
  });
});
