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

// The fixture journey end to end (grant writer Phase 4 Task 25, spec §19.1's E2E row). This spec's owner O and staff members S and S2 join
// the suite's single agency; the writer seed makes two grant workspaces in this spec's funding client from the hand-written fixtures (test
// data) nsf-rubric-full and nih-review-only. Phase 3's seeds write no AI rule, so beforeAll writes one approved program-level rule for each
// fixture grant as the database owner (allowed for nsf, no_substantial_ai for nih), as the other writer specs do. S is assigned to both
// workspaces, S2 to the nih one only. The Claude stand-in answers the write_section call with
// tests/fixtures/grants/writer/model/write-nsf-draft.json and each review_proposal call with review-nsf.json's answer for its criterion
// (never the real API).
// nsf, S: start writing, confirm the plan, draft Project Description (two untraceable sentences dropped), edit a sentence by hand to add
// a number no source holds; the flag holds the guide at step 14, so the text cannot go to internal review; fix it, write the other
// sections by hand, build and confirm a budget by hand, ask for a review, note the finding a person must judge. O: reject the critical
// finding, send the text to internal review, waive the grant professional review, see GR102 where the release and the client package would
// be, make and download a PDF internal draft, and find both marks on every page. S2 gets the house 404 at every nsf Writing page and at the
// draft's download. nih (review only): no draft action anywhere, every section written by hand, no model call. Task 25 (carried from the
// Task 24 review): at step 20, after a release (written as the database owner, since test data is never released), the Release page shows
// no warning-toned stop note for the normal wait. Every page passes axe.
const ownerEmail = "e2e-writer-journey-owner@example.com";
const staffEmail = "e2e-writer-journey-staff@example.com";
const otherEmail = "e2e-writer-journey-other@example.com";
const CLIENT = "E2E Grant Writer Journey";
const NOTICE = "Journey test AI notice";
const WRITE = (JSON.parse(readFileSync("tests/fixtures/grants/writer/model/write-nsf-draft.json", "utf8")) as { answer: unknown }).answer;
const REVIEW = (JSON.parse(readFileSync("tests/fixtures/grants/writer/model/review-nsf.json", "utf8")) as { answers: Record<string, unknown> }).answers;
const QUOTE = "Applicants may use software tools to prepare any part of this application.";
const ASK = "This will use part of this month's AI allowance. Continue?";
const SCORE = "Internal practice score: 55 of 80 points assessed. 20 points not judged. This is our reviewer's reading of the draft against the funder's published criteria. It is not the funder's score and does not predict the funder's decision.";
const GR102 = "Test data cannot be released to the client or exported as a client package.";
const REVIEW_ONLY = "Write this section by hand. This funder's rule does not allow AI-written text.";
const MODEL_BUTTONS = /^(Draft this section|Regenerate|Improve clarity|Strengthen evidence|Align with criteria|Ask for a proposed structure)$/;
const DRAFT_MARK = "Draft, not for submission";
const TEST_MARK = "TEST DATA. NOT FOR SUBMISSION.";
const IRRIGATE = "The project will build a low-power soil sensor array that tells small farms when to irrigate.";
const ENGINEER = "Project engineer who runs the field test (synthetic)";
let owner: Credentials;
let staff: Credentials;
let other: Credentials;
let claude: AnthropicMock;
let clientId = 0;
let nsfApp = 0;
let nihApp = 0;

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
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
function seed() {
  const dir = mkdtempSync(join(tmpdir(), "e2e-writer-journey-"));
  try {
    const file = join(dir, "seed.sql");
    writeFileSync(file, seedSql(clientId, writerFixtures().filter((f) => ["nsf-rubric-full", "nih-review-only"].includes(f.name))));
    execFileSync(process.execPath, ["node_modules/supabase/dist/supabase.js", "db", "query", "--local", "--agent", "no", "-f", file], { encoding: "utf8", stdio: "pipe" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const appOf = (name: string) =>
  localQuery<{ id: number; opportunity_id: number }>(`select a.id, a.opportunity_id from grant_applications a join grant_opportunities o on o.id = a.opportunity_id
    where a.client_id = ${clientId} and o.source_id = 'fixture-writer-${name}'`)[0]!;
const writing = (app: number) => `/clients/${clientId}/grants/applications/${app}/writing`;
const sectionId = (app: number, title: string) => localQuery<{ id: number }>(`select s.id from grant_proposal_sections s join grant_proposals p on p.id = s.proposal_id
  where p.application_id = ${app} and s.title = '${title}'`)[0]!.id;

// An approved program-level rule of the client's agency for a fixture grant, citing a notice of that grant with stored text (as
// tests/integration/grants/write-section.test.ts writes it).
function writeRule(opportunityId: number, rule: string, tag: string) {
  sql(`do $$
declare v_agency bigint; v_item bigint; v_version bigint; v_section bigint;
begin
  select agency_id into v_agency from public.clients where id = ${clientId};
  insert into public.grant_knowledge_items (owner_agency_id, scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label,
                                            data_origin, retrieved_from)
  values (v_agency, 'program', ${opportunityId}, 'notice', '${NOTICE} ${tag}', 'https://www.example.org/journey-e2e/${tag}',
          'public_domain_us_gov', '17 U.S.C. 105', 'verified', 'live', 'tests') returning id into v_item;
  insert into public.grant_knowledge_versions (item_id, owner_agency_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  values (v_item, v_agency, repeat('e', 64), 'read', true, '{0}', 'tests', 'live') returning id into v_version;
  insert into public.grant_knowledge_sections (version_id, item_id, owner_agency_id, section_no, heading, char_start, char_end, section_hash, text)
  values (v_version, v_item, v_agency, 1, 'Use of AI', 0, 80, repeat('f', 64), '${QUOTE}') returning id into v_section;
  update public.grant_knowledge_items set current_version_id = v_version where id = v_item;
  insert into public.grant_ai_use_rules (opportunity_id, owner_agency_id, rule, item_id, section_id, quote, source_url, approved_at)
  values (${opportunityId}, v_agency, '${rule}', v_item, v_section, '${QUOTE}', 'https://www.example.org/journey-e2e/${tag}', now());
end $$`);
}

async function removeAll() {
  sql(`do $$ begin
  delete from public.grant_ai_use_rules where source_url like 'https://www.example.org/journey-e2e/%';
  update public.grant_knowledge_items set current_version_id = null where title like '${NOTICE} %';
  delete from public.grant_knowledge_items where title like '${NOTICE} %';
end $$`);
  await deleteClientsNamed(CLIENT); // the client's removal takes its applications, their writing and their files with it
}

// Starts the writing from the guide on the Writing page and confirms the plan, after saying how the sections answer any criterion not yet
// placed.
async function startAndConfirm(page: Page, app: number) {
  await open(page, writing(app));
  const now = page.getByRole("region", { name: "Writing guide" }).locator("li[aria-current='step']");
  await expect(now).toContainText("Step 12. Start writing");
  await axe(page);
  await now.getByRole("button", { name: "Start writing" }).click();
  await expect(page).toHaveURL(new RegExp(`${writing(app)}/plan$`), { timeout: PAGE_LOAD_MS });
  await hydrated(page);
  await expect(page.getByRole("note").filter({ hasText: "Test data" })).toBeVisible();
  const unplaced = page.getByRole("region", { name: /^Not yet placed/ });
  if ((await unplaced.count()) > 0) {
    for (const field of await unplaced.getByLabel("Or say how the sections answer it").all()) await field.fill("Every section answers it together (synthetic).");
    await unplaced.getByRole("button", { name: "Save" }).click();
    await expect(unplaced.getByRole("status")).toHaveText("Saved.");
  }
  await axe(page);
  await page.getByRole("button", { name: "Confirm plan" }).click();
  await expect(page).toHaveURL(new RegExp(`${writing(app)}$`), { timeout: PAGE_LOAD_MS });
  await hydrated(page);
}

// The grant worker runs until nothing of the application is being written or reviewed.
async function work(page: Page, app: number) {
  for (let i = 0; i < 6; i++) {
    const worked = await page.request.post("/api/grants/worker", { headers: { Authorization: `Bearer ${process.env.WORKER_SECRET}` } });
    expect(worked.status()).toBe(200);
    const busy = localQuery<{ n: number }>(`select ((select count(*) from grant_proposal_sections s join grant_proposals p on p.id = s.proposal_id
        where p.application_id = ${app} and s.write_requested_at is not null)
      + (select count(*) from grant_reviews r join grant_proposals p on p.id = r.proposal_id where p.application_id = ${app} and r.status = 'running'))::int as n`)[0]!.n;
    if (busy === 0) return;
  }
  throw new Error("the grant jobs did not end");
}

const sentence = (page: Page, n: number): Locator => page.getByRole("group", { name: `Sentence ${n}`, exact: true });
const versions = (page: Page) => page.getByRole("region", { name: "History" }).getByRole("list", { name: "Versions" }).getByRole("listitem");

// Opens a section from the Writing page's list of sections.
async function openSection(page: Page, app: number, title: string) {
  await open(page, writing(app));
  await page.getByRole("region", { name: "Sections" }).getByRole("link", { name: title, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible({ timeout: PAGE_LOAD_MS });
  await hydrated(page);
}

// Writes an empty section by hand: one framing sentence, saved.
async function writeByHand(page: Page, app: number, title: string, text: string) {
  await openSection(page, app, title);
  await expect(page.getByRole("main")).toContainText("Not written yet.");
  await page.getByRole("button", { name: "Add a sentence" }).click();
  await sentence(page, 1).getByLabel("Kind").selectOption("framing");
  await sentence(page, 1).getByRole("textbox").fill(text);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(versions(page)).toHaveCount(1, { timeout: PAGE_LOAD_MS });
  await expect(page.getByRole("region", { name: "History" })).toContainText("Saved by hand");
}

// a finding of the shown review round, by words of its problem
const finding = (page: Page, text: string): Locator => page.getByRole("region", { name: "Findings" }).getByRole("listitem").filter({ hasText: text });

// The text of each page of a PDF, through pdfjs-dist (the app's own reader, loaded here in the test's Node only).
async function pageTexts(bytes: Uint8Array): Promise<string[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({ data: bytes, useSystemFonts: false, verbosity: 0 }); // verbosity 0: no font-data warnings in the run's output
  const doc = await task.promise;
  const texts: string[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const content = await (await doc.getPage(n)).getTextContent();
    texts.push(content.items.map((item) => ("str" in item ? item.str : "")).join(" ").replace(/\s+/g, " "));
  }
  await task.destroy();
  return texts;
}

test.describe.serial("grant writer fixture journey", () => {
  test.beforeAll(async () => {
    await removeAll(); // left by an interrupted run
    claude = await startAnthropicMock({ port: ANTHROPIC_MOCK_PORT });
    // a review call names its criterion (the input's criterion key) and gets that criterion's answer; the write call gets the draft
    claude.reply = (body) => {
      const content = (body.messages as { content: string }[])[0]!.content;
      const key = Object.keys(REVIEW).find((k) => content.includes(`"criterion":{"key":"${k}"`));
      return {
        status: 200,
        body: {
          id: "msg_journey", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: JSON.stringify(key ? REVIEW[key] : WRITE) }],
          stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 5_000, output_tokens: 1_500 },
        },
      };
    };
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
    staff = await signedUp(staffEmail, { role: "staff", clientIds: [clientId] });
    other = await signedUp(otherEmail, { role: "staff", clientIds: [clientId] });
    seed();
    const nsf = appOf("nsf-rubric-full");
    const nih = appOf("nih-review-only");
    nsfApp = nsf.id;
    nihApp = nih.id;
    superuser(`insert into public.grant_workspace_staff (client_id, workspace_id, user_id)
      select a.client_id, a.workspace_id, u.id from public.grant_applications a, auth.users u
      where a.client_id = ${clientId} and (u.email = '${staffEmail}' or (u.email = '${otherEmail}' and a.id = ${nihApp}))`);
    writeRule(nsf.opportunity_id, "allowed", "nsf");
    writeRule(nih.opportunity_id, "no_substantial_ai", "nih");
  });
  test.afterAll(async () => {
    await removeAll();
    for (const email of [otherEmail, staffEmail, ownerEmail]) await deleteUserByEmail(email);
    await claude?.close();
  });

  test("S plans, drafts, sees a flag hold the text back from internal review, fixes it, builds the budget and gets a review", async ({ page }) => {
    test.setTimeout(480_000); // one journey: the plan, two worker runs, many saves, axe on every page
    await loginWithMfa(page, staff);
    await startAndConfirm(page, nsfApp);
    const guide = page.getByRole("region", { name: "Writing guide" });
    const now = guide.locator("li[aria-current='step']");
    await expect(now).toContainText("Step 14. Write each section");
    await expect(now).toContainText("Draft each section from the verified facts, then read it."); // full drafting: the allowed rule

    // draft (the spend question first); the worker writes it from the recorded answer, two untraceable sentences dropped
    await openSection(page, nsfApp, "Project Description");
    await expect(page.getByRole("note").filter({ hasText: "Test data" })).toBeVisible();
    await axe(page);
    await page.getByRole("button", { name: "Draft this section" }).click();
    const ask = page.getByRole("dialog", { name: "Draft Project Description?" });
    await expect(ask).toContainText(ASK);
    await ask.getByRole("button", { name: "Yes, write it" }).click();
    await expect(ask).toHaveCount(0);
    await work(page, nsfApp);
    await page.reload();
    await hydrated(page);
    await expect(page.getByRole("main")).toContainText("2 sentences were removed because they could not be traced to a source.");
    await expect(sentence(page, 3).getByRole("textbox")).toHaveValue(IRRIGATE);

    // edit by hand: a number no source holds is saved and flagged beside its sentence
    await sentence(page, 3).getByRole("textbox").fill(IRRIGATE.replace("small farms", "300 small farms"));
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(sentence(page, 3).getByRole("list", { name: "Problems with sentence 3" })).toContainText("300", { timeout: PAGE_LOAD_MS });
    await axe(page);

    // the flag holds the guide at step 14: the text cannot go to internal review until it is fixed
    await open(page, writing(nsfApp));
    await expect(now).toContainText("Step 14. Write each section");
    await expect(now.getByRole("link", { name: "Open Project Description" })).toBeVisible();
    await expect(page.getByRole("main")).toContainText("Next step: Fix the flagged sentences in Project Description.");
    await expect(page.getByRole("button", { name: "Send to internal review" })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Sections" }).getByRole("listitem").filter({ hasText: "Project Description" })).toContainText("Flagged");
    await axe(page);

    // fix it: the number out again, and the sentence asking for missing information removed
    await now.getByRole("link", { name: "Open Project Description" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Project Description" })).toBeVisible({ timeout: PAGE_LOAD_MS });
    await hydrated(page);
    await sentence(page, 3).getByRole("textbox").fill(IRRIGATE);
    await page.locator("fieldset[data-gap='true']").getByRole("button", { name: /^Remove sentence / }).click();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(versions(page)).toHaveCount(3, { timeout: PAGE_LOAD_MS });
    await expect(page.getByRole("list", { name: /^Problems with sentence / })).toHaveCount(0);
    await expect(page.locator("fieldset[data-gap='true']")).toHaveCount(0);

    // the other sections by hand
    await writeByHand(page, nsfApp, "Project Summary", "This summary sets out the project in brief.");
    await writeByHand(page, nsfApp, "Commercialization Plan", "The plan describes the market for the sensors and the path to sales."); // no number: one with no source is flagged
    await open(page, writing(nsfApp));
    for (const item of await page.getByRole("region", { name: "Sections" }).getByRole("listitem").all()) await expect(item).toContainText("Done");
    await expect(now).toContainText("Step 15. Build the budget");

    // the budget by hand: one line, its note at confirmation, confirmed
    await now.getByRole("link", { name: "Build the budget" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Budget" })).toBeVisible({ timeout: PAGE_LOAD_MS });
    await hydrated(page);
    await page.getByLabel("Budget periods").selectOption("1");
    await page.getByRole("button", { name: "Start the budget" }).click();
    await expect(page.getByRole("main")).toContainText("No budget lines yet.", { timeout: PAGE_LOAD_MS });
    await axe(page);
    await page.locator("summary", { hasText: "Add a line" }).click();
    const add = page.getByRole("form", { name: "Add a line" });
    await add.getByLabel("What it pays for").fill(ENGINEER);
    await add.getByLabel("Quantity").fill("6");
    await add.getByLabel("Counted in").fill("months");
    await add.getByLabel("Unit cost, in dollars").fill("10000");
    await add.getByLabel("Where the amount comes from").selectOption("staff_entry");
    await add.getByRole("button", { name: "Add the line" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Added." })).toBeVisible({ timeout: PAGE_LOAD_MS });
    await expect(page.getByRole("region", { name: "Totals" })).toContainText("$60,000.00");
    await page.getByRole("button", { name: "Confirm budget" }).first().click();
    const confirm = page.getByRole("dialog", { name: "Confirm the budget?" });
    await confirm.getByLabel(`Note for “${ENGINEER}”`).fill("The budget justification explains the engineer's months (synthetic).");
    await confirm.getByRole("button", { name: "Confirm budget" }).click();
    await expect(page.getByRole("main")).toContainText("Next step: The budget is confirmed.", { timeout: PAGE_LOAD_MS });
    await axe(page);

    // the review (the spend question first); the worker reviews each criterion from the recorded answers
    await open(page, writing(nsfApp));
    await expect(now).toContainText("Step 16. Review the draft");
    await now.getByRole("link", { name: "Open the review" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Review" })).toBeVisible({ timeout: PAGE_LOAD_MS });
    await hydrated(page);
    await page.getByRole("button", { name: "Ask for a review" }).click();
    const review = page.getByRole("dialog", { name: "Ask for a review?" });
    await expect(review).toContainText(ASK);
    await review.getByRole("button", { name: /^Yes, review/ }).click();
    await expect(review).toHaveCount(0);
    await work(page, nsfApp);
    await page.reload();
    await hydrated(page);
    await expect(page.getByRole("region", { name: "Where it stands" }).getByText(SCORE, { exact: true })).toBeVisible();

    // resolve: S notes the finding a person must judge; the critical one is for an owner or admin to reject
    const judge = finding(page, "Who will buy the sensors first is not stated.");
    await judge.locator("summary", { hasText: "Note" }).click();
    await judge.getByLabel("Why").fill("The client names its first buyers in the next draft (synthetic).");
    await judge.getByRole("button", { name: "Save the note" }).click();
    await expect(judge).toContainText("Noted", { timeout: PAGE_LOAD_MS });
    await expect(page.getByRole("main")).toContainText("Next step: Resolve the critical findings");
    await axe(page);
  });

  test("O rejects the critical finding, sends the text to internal review, waives the review, sees GR102 and downloads a marked draft", async ({ page }) => {
    test.setTimeout(400_000);
    await loginWithMfa(page, owner);
    await open(page, `${writing(nsfApp)}/review`);
    const critical = finding(page, "The funder asks for");
    await critical.locator("summary", { hasText: "Reject" }).click();
    await critical.getByLabel("Why").fill("The partner's letter is sent with the client's package (synthetic).");
    await critical.getByRole("button", { name: "Reject the finding" }).click();
    await expect(critical).toContainText("Rejected", { timeout: PAGE_LOAD_MS });

    // the review passed on the current text: the guide sends it to internal review
    await open(page, writing(nsfApp));
    const guide = page.getByRole("region", { name: "Writing guide" });
    const now = guide.locator("li[aria-current='step']");
    await expect(now).toContainText("Step 16. Review the draft");
    await now.getByRole("button", { name: "Send to internal review" }).click();
    const send = page.getByRole("dialog", { name: "Send to internal review?" });
    await axe(page);
    await send.getByRole("button", { name: "Yes, send it" }).click();
    await expect(page.getByText("Stage: Internal review")).toBeVisible({ timeout: PAGE_LOAD_MS });
    await expect(now).toContainText("Step 17. Grant professional review");

    // the waiver of every professional point, on the Release page
    await now.getByRole("link", { name: "Record the review or waive it" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Release and files" })).toBeVisible({ timeout: PAGE_LOAD_MS });
    await hydrated(page);
    const points = page.getByRole("region", { name: "Grant professional review" });
    await points.locator("summary", { hasText: "Waive the review" }).click();
    const waiver = points.getByRole("form", { name: "Waive the review" });
    for (const box of await waiver.getByRole("checkbox").all()) await box.check();
    await waiver.getByLabel("Your name").fill("Olive Owner");
    await waiver.getByLabel("Your role").fill("Owner");
    await waiver.getByLabel("Why the review is waived").fill("Test data: waived to walk the journey (synthetic).");
    await waiver.getByRole("button", { name: "Waive the review" }).click();
    await expect(points).toContainText("Waived by Olive Owner, Owner", { timeout: PAGE_LOAD_MS });
    await expect(points).not.toContainText("Not covered yet");
    // nsf states no format rule and no page limit, and its plan left nothing under Check by hand, so step 18 has nothing to tick (the
    // ticking itself is writer-approve.spec.ts's)
    await expect(page.getByRole("region", { name: "Checks by hand" })).toContainText("Nothing needs checking by hand for this application.");

    // GR102 where the release would be: no release, so no client package
    const release = page.getByRole("region", { name: "Release to the client" });
    await expect(release).toContainText(GR102);
    await expect(page.getByRole("button", { name: "Release to the client" })).toHaveCount(0);
    await axe(page);

    // a PDF internal draft: made, downloaded, and both marks on every page
    const files = page.getByRole("region", { name: "Files" });
    await files.getByRole("radio", { name: /PDF/ }).check();
    await files.getByRole("button", { name: "Make a draft file" }).click();
    await expect(files.getByRole("form", { name: "Make a draft file" }).getByRole("status")).toContainText("The draft file is made.", { timeout: PAGE_LOAD_MS });
    const row = files.getByRole("listitem").filter({ hasText: "Draft, PDF" });
    await expect(row).toHaveCount(1);
    await expect(files.getByRole("listitem").filter({ hasText: "Client package" })).toHaveCount(0);
    const download = page.waitForEvent("download");
    await row.getByRole("button", { name: /^Download/ }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe("TEST-DATA-Advanced-Sensing-Small-Business-Research-Phase-I-draft.pdf");
    await expect(row.getByRole("status")).toHaveText("Downloaded.");
    const texts = await pageTexts(new Uint8Array(readFileSync(await file.path())));
    expect(texts.length).toBeGreaterThan(0);
    for (const [i, text] of texts.entries()) {
      expect(text, `page ${i + 1}`).toContain(DRAFT_MARK);
      expect(text, `page ${i + 1}`).toContain(TEST_MARK);
    }
    expect(texts.join(" ")).toContain(IRRIGATE);
    await axe(page);

    // back on the Writing page: the guide stands at the release with GR102's words, and the client's approval cannot be done
    await open(page, writing(nsfApp));
    await expect(now).toContainText("Step 19. Release to the client");
    await expect(now).toContainText(GR102);
    await expect(now.getByRole("link")).toHaveCount(0);
    await expect(guide.locator("li").filter({ hasText: "Step 20. Client approval and submission" })).toContainText(GR102);
    await axe(page);

    // Task 25 (carried): at step 20 the Release page shows the normal wait in its release section, with no warning-toned stop note. The
    // state after a release written as the database owner, with the triggers that refuse it for test data set aside for this one write
    // (test data is never released; no live research can be released before the research handoff is switched on)
    // shortcut: forced release state, replace with a real live release in Task 27's journey (after Task 26)
    sql(`do $$ begin
  set local session_replication_role = replica; -- as tests/integration/grants/writer-download.test.ts does
  insert into public.grant_writer_signoffs (client_id, workspace_id, proposal_id, kind, person_name, person_role, versions_hash, note)
  select p.client_id, p.workspace_id, p.id, 'client_release_approved', 'Olive Owner', 'Owner', private.grant_versions_hash(private.grant_proposal_versions(p.id)),
         'Forced in a test to show step 20 (synthetic).'
  from public.grant_proposals p where p.application_id = ${nsfApp};
  update public.grant_applications set stage = 'client_review' where id = ${nsfApp};
end $$`);
    await open(page, `${writing(nsfApp)}/approve`);
    await expect(release).toContainText("Released to the client on");
    await expect(release).toContainText("Next is the client's approval of this package.");
    await expect(page.getByRole("note").filter({ hasText: /^Step 20/ })).toHaveCount(0);
    await expect(page.getByText("Next is the client's approval of this package.")).toHaveCount(1);
    await expect(files.getByRole("button", { name: "Make a draft file" })).toBeVisible(); // the page's primary action again
    await axe(page);
  });

  test("S2, staff of the client assigned to the other workspace, gets the house 404 at every nsf Writing page and at the draft", async ({ page }) => {
    const exportId = localQuery<{ id: number }>(`select e.id from grant_exports e join grant_proposals p on p.id = e.proposal_id where p.application_id = ${nsfApp}`)[0]!.id;
    await loginWithMfa(page, other);
    for (const path of ["", "/plan", `/sections/${sectionId(nsfApp, "Project Description")}`, "/budget", "/review", "/approve"]) {
      const response = await page.goto(`${writing(nsfApp)}${path}`);
      expect(response?.status(), path || "/writing").toBe(404);
    }
    await axe(page);
    expect((await page.request.get(`/api/grants/exports/${exportId}`)).status()).toBe(404);
  });

  test("a review-only funder: no draft action on any section, and every section written by hand", async ({ page }) => {
    test.setTimeout(300_000);
    const calls = claude.requests.length;
    await loginWithMfa(page, staff);
    await startAndConfirm(page, nihApp);
    const now = page.getByRole("region", { name: "Writing guide" }).locator("li[aria-current='step']");
    await expect(now).toContainText("Step 14. Write each section");
    await expect(now).toContainText("This funder's rule does not allow AI-written text. Write each section yourself; the plan shows what to cover.");
    const titles = localQuery<{ title: string }>(`select s.title from grant_proposal_sections s join grant_proposals p on p.id = s.proposal_id
      where p.application_id = ${nihApp} order by s.position`).map((s) => s.title);
    expect(titles.length).toBeGreaterThan(0);
    for (const [i, title] of titles.entries()) {
      await writeByHand(page, nihApp, title, "This section describes the proposed work and why it matters."); // no number, no name to trace
      await expect(page.getByRole("main")).toContainText(REVIEW_ONLY);
      await expect(page.getByRole("button", { name: MODEL_BUTTONS })).toHaveCount(0);
      if (i === 0) await axe(page);
    }
    await open(page, writing(nihApp));
    for (const item of await page.getByRole("region", { name: "Sections" }).getByRole("listitem").all()) await expect(item).toContainText("Done");
    await expect(now).toContainText("Step 15. Build the budget");
    await axe(page);
    expect(claude.requests.length).toBe(calls); // no model call on the hand-written path
  });
});
