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

// The section editor (grant writer Phase 4 Task 13, spec §10, §11, §18). This spec's owner and staff member S join the suite's single
// agency; S is assigned to the two grant workspaces the writer seed makes in this spec's funding client from the hand-written fixtures
// (test data) nsf-rubric-full and nih-review-only, and a second staff member S2 of the same client to the nih workspace only. Phase 3's
// seeds write no AI rule, so beforeAll writes one approved program-level rule for each fixture grant as the database owner (allowed for
// nsf, no_substantial_ai for nih), each citing the stored text of a notice of that grant, as the integration tests do.
// nsf: S starts the writing, confirms the plan, opens Project Description from the Writing page's section list, and asks for a draft (the
// spend question of spec §7.3 first); the grant worker runs the write_section job against the Claude stand-in, which answers with
// tests/fixtures/grants/writer/model/write-nsf-draft.json (never the real API; two sentences planted that cannot be traced). S sees "2
// sentences were removed …", edits a sentence to add an untraced number and sees its flag, restores the draft from the history, compares
// the two versions, adds a source from the picker, and asks for missing information, whose gap sentence shows highlighted; the Writing page
// then names this section in its next step. The funder's rule then tightens: the model actions go, and S starts the section over by hand
// (ruling T10-c). nih (review only): no model action, the review-only sentence, the plan notes beside an empty editor, and a hand-written
// save. S2 gets the house 404 at the nsf section. Every state passes axe; screenshots go to the plan's own folder (git-ignored).
const ownerEmail = "e2e-writer-editor-owner@example.com";
const staffEmail = "e2e-writer-editor-staff@example.com";
const otherEmail = "e2e-writer-editor-other@example.com";
const CLIENT = "E2E Grant Writer Editor";
const NOTICE = "Editor test AI notice";
const SHOTS = ".superpowers/sdd/2026-11-16-grant-writer-phase-4/screens";
const ANSWER = (JSON.parse(readFileSync("tests/fixtures/grants/writer/model/write-nsf-draft.json", "utf8")) as { answer: unknown }).answer;
const ASK = "This will use part of this month's AI allowance. Continue?";
const REVIEW_ONLY = "Write this section by hand. This funder's rule does not allow AI-written text.";
const QUOTE = "Applicants may use software tools to prepare any part of this application.";
const MODEL_BUTTONS = /^(Draft this section|Regenerate|Improve clarity|Strengthen evidence|Align with criteria)$/;
const AIMS = "Show that the paper strip answers a real need at rural clinics (synthetic).";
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

async function shots(page: Page, name: string) {
  const style = "nextjs-portal { display: none !important; }";
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style });
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${SHOTS}/${name}-phone.png`, fullPage: true, animations: "disabled", style });
  if (size) await page.setViewportSize(size);
}

// The seed's own statement (scripts/seed-grant-writer.ts) over the two fixtures, run as the local superuser from a file, as the seed runs it.
// Run again for a fixture, it writes new research for that application (an input that supersedes the last).
function seed(names = ["nsf-rubric-full", "nih-review-only"]) {
  const dir = mkdtempSync(join(tmpdir(), "e2e-writer-editor-"));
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

// superuser, with the database's own words when it refuses (the CLI writes them to stdout)
function sql(statement: string) {
  try {
    superuser(statement);
  } catch (error) {
    throw new Error(`${(error as { stdout?: string }).stdout ?? ""}`.trim() || String(error));
  }
}

// An approved program-level rule of the client's agency for a fixture grant, citing a notice of that grant with stored text (as
// tests/integration/grants/write-section.test.ts writes it). `supersede`: the rule replaces the grant's current one.
function writeRule(opportunityId: number, rule: string, tag: string, supersede = false) {
  sql(`do $$
declare v_agency bigint; v_item bigint; v_version bigint; v_section bigint; v_rule bigint;
begin
  select agency_id into v_agency from public.clients where id = ${clientId};
  insert into public.grant_knowledge_items (owner_agency_id, scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label,
                                            data_origin, retrieved_from)
  values (v_agency, 'program', ${opportunityId}, 'notice', '${NOTICE} ${tag}', 'https://www.example.org/editor-test/${tag}',
          'public_domain_us_gov', '17 U.S.C. 105', 'verified', 'live', 'tests') returning id into v_item;
  insert into public.grant_knowledge_versions (item_id, owner_agency_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  values (v_item, v_agency, repeat('e', 64), 'read', true, '{0}', 'tests', 'live') returning id into v_version;
  insert into public.grant_knowledge_sections (version_id, item_id, owner_agency_id, section_no, heading, char_start, char_end, section_hash, text)
  values (v_version, v_item, v_agency, 1, 'Use of AI', 0, 80, repeat('f', 64), '${QUOTE}') returning id into v_section;
  update public.grant_knowledge_items set current_version_id = v_version where id = v_item;
  insert into public.grant_ai_use_rules (opportunity_id, owner_agency_id, rule, item_id, section_id, quote, source_url, approved_at)
  values (${opportunityId}, v_agency, '${rule}', v_item, v_section, '${QUOTE}', 'https://www.example.org/editor-test/${tag}', now()) returning id into v_rule;
  ${supersede ? `update public.grant_ai_use_rules set superseded_by = v_rule, superseded_at = now(), superseded_note = 'Tightened in a test'
    where opportunity_id = ${opportunityId} and id <> v_rule and superseded_at is null;` : ""}
end $$`);
}

async function removeAll() {
  sql(`do $$ begin
  delete from public.grant_ai_use_rules where source_url like 'https://www.example.org/editor-test/%';
  update public.grant_knowledge_items set current_version_id = null where title like '${NOTICE} %';
  delete from public.grant_knowledge_items where title like '${NOTICE} %';
end $$`);
  // the client's removal takes its applications and their writing with it (an application deleted on its own is refused once a section
  // has a version: its input goes before the versions that name it)
  await deleteClientsNamed(CLIENT);
}

// Starts the writing of an application from its Writing page and confirms its plan, after saying how the sections answer any criterion
// not yet placed (`notes`: hand notes for one section first).
async function startAndConfirm(page: Page, app: number, notes?: { section: string; purpose: string }) {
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
  if (notes) {
    const section = page.getByRole("region", { name: notes.section });
    await section.locator("summary", { hasText: "Write notes by hand" }).click();
    await section.getByLabel("What this section must show").fill(notes.purpose);
    await section.getByRole("button", { name: "Save notes" }).click();
    await expect(section).toContainText(notes.purpose);
  }
  await page.getByRole("button", { name: "Confirm plan" }).click();
  await expect(page).toHaveURL(new RegExp(`${writing(app)}$`), { timeout: PAGE_LOAD_MS });
  await hydrated(page);
}

// The worker runs until the section's write request has ended.
async function work(page: Page, title: string) {
  for (let i = 0; i < 5; i++) {
    const worked = await page.request.post("/api/grants/worker", { headers: { Authorization: `Bearer ${process.env.WORKER_SECRET}` } });
    expect(worked.status()).toBe(200);
    const open = localQuery<{ n: number }>(`select count(*)::int as n from grant_proposal_sections s join grant_proposals p on p.id = s.proposal_id
      where p.application_id = ${nsfApp} and s.title = '${title}' and s.write_requested_at is not null`)[0]!.n;
    if (open === 0) return;
  }
  throw new Error("the write job did not end");
}

const sentence = (page: Page, n: number): Locator => page.getByRole("group", { name: `Sentence ${n}`, exact: true });

test.describe.serial("grant writer section editor", () => {
  test.beforeAll(async () => {
    await removeAll(); // left by an interrupted run
    claude = await startAnthropicMock({ port: ANTHROPIC_MOCK_PORT });
    claude.reply = (body) => ({
      status: 200,
      body: {
        id: "msg_write", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: JSON.stringify(ANSWER) }], stop_reason: "end_turn",
        stop_sequence: null, usage: { input_tokens: 6_000, output_tokens: 2_000 },
      },
    });
    const owner = await signedUp(ownerEmail, { role: "owner" });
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

  test("S drafts a section, sees its flags, restores and compares versions, adds a source and asks for missing information", async ({ page }) => {
    test.setTimeout(300_000); // one journey: the plan, the worker, many saves, axe scans, screenshots at two widths
    await loginWithMfa(page, staff);
    await startAndConfirm(page, nsfApp);
    const list = page.getByRole("region", { name: "Sections" });
    await expect(list.getByRole("listitem").filter({ hasText: "Project Description" })).toContainText("Not started");
    await list.getByRole("link", { name: "Project Description" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Project Description" })).toBeVisible({ timeout: PAGE_LOAD_MS });
    await hydrated(page);
    await expect(page.getByRole("note").filter({ hasText: "Test data" })).toBeVisible();
    await expect(page.getByRole("main")).toContainText("Not written yet.");
    await axe(page);

    // the model action asks first (spec §7.3); the worker writes the draft from the recorded answer
    await page.getByRole("button", { name: "Draft this section" }).click();
    const ask = page.getByRole("dialog", { name: "Draft Project Description?" });
    await expect(ask).toContainText(ASK);
    await axe(page);
    await ask.getByRole("button", { name: "Yes, write it" }).click();
    await expect(ask).toHaveCount(0);
    await expect(page.getByRole("main")).toContainText("This section is being written.");
    await work(page, "Project Description");
    await page.reload();
    await hydrated(page);
    await expect(page.getByRole("main")).toContainText("2 sentences were removed because they could not be traced to a source.");
    await expect.soft(page.getByRole("main")).toContainText("about 2,500 planned"); // fix round 1 (M1): the word budget's total beside the count
    await expect(sentence(page, 2).getByRole("textbox")).toHaveValue("Quillfeather Robotics LLC designs and builds field sensors for agriculture.");
    await expect(sentence(page, 2).getByRole("list", { name: "Sources of sentence 2" })).toContainText("What the organization does");
    // a source opens in place, with the customer's own words and when they were confirmed
    const chip = sentence(page, 2).locator("details").first();
    await chip.locator("summary").click();
    await expect(chip).toContainText("Quillfeather designs and builds field sensors for agriculture.");
    await expect(chip).toContainText("Confirmed");
    await axe(page);
    await shots(page, "writing-section-draft");

    // a hand edit adds a number no source holds: saved, and flagged beside its sentence
    await sentence(page, 3).getByRole("textbox").fill("The project will build a low-power soil sensor array that tells 300 small farms when to irrigate.");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(sentence(page, 3).getByRole("list", { name: "Problems with sentence 3" })).toContainText("300", { timeout: PAGE_LOAD_MS });
    await expect(sentence(page, 3)).toContainText("Number not in its sources");
    await axe(page);
    await shots(page, "writing-section-flagged");

    // history: the draft comes back as a new version, and the two earlier versions compare sentence by sentence
    const history = page.getByRole("region", { name: "History" });
    await expect(history.getByRole("list", { name: "Versions" }).getByRole("listitem")).toHaveCount(2);
    await history.getByRole("button", { name: "Restore version 1" }).click();
    await expect(history.getByRole("list", { name: "Versions" }).getByRole("listitem")).toHaveCount(3, { timeout: PAGE_LOAD_MS });
    await expect(history).toContainText("Restored from version 1");
    await expect(sentence(page, 3).getByRole("textbox")).toHaveValue("The project will build a low-power soil sensor array that tells small farms when to irrigate.");
    await expect(sentence(page, 3).getByRole("list", { name: "Problems with sentence 3" })).toHaveCount(0);
    await history.getByLabel("Compare version").selectOption("1");
    await history.getByLabel("with version").selectOption("2");
    await history.getByRole("button", { name: "Compare" }).click();
    const compared = page.getByRole("list", { name: "Version 1 compared with version 2" });
    await expect(compared).toContainText("tells 300 small farms", { timeout: PAGE_LOAD_MS });
    await expect(compared.getByRole("listitem").filter({ hasText: "Changed" })).toHaveCount(1);
    await axe(page);
    await shots(page, "writing-section-history");

    // a source from the picker, over the research's refs with their labels and quotes
    await sentence(page, 4).getByRole("button", { name: "Add a source" }).click();
    const picker = page.getByRole("dialog", { name: "Add a source to sentence 4" });
    await picker.getByLabel("Find a source").fill("Twenty field-tested");
    await expect(picker).toContainText("Twenty field-tested sensor units by the end of the project.");
    await axe(page);
    await picker.getByRole("button", { name: /^Add Fact: Expected outcomes/ }).click();
    await picker.getByRole("button", { name: "Done" }).click();
    await expect(sentence(page, 4).getByRole("list", { name: "Sources of sentence 4" })).toContainText("Expected outcomes");
    // fix round 1 (M8): no restore over unsaved changes
    await expect.soft(history.getByRole("button", { name: "Restore version 1" })).toBeDisabled();
    await expect.soft(history).toContainText("Save your changes first.");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(history.getByRole("list", { name: "Versions" }).getByRole("listitem")).toHaveCount(4, { timeout: PAGE_LOAD_MS });
    await expect(sentence(page, 4).getByRole("list", { name: "Sources of sentence 4" })).toContainText("Expected outcomes");

    // missing information where the cursor is: a gap sentence after sentence 2, highlighted
    await sentence(page, 2).getByRole("textbox").focus();
    await page.getByRole("button", { name: "Ask for missing information" }).click();
    const need = page.getByRole("dialog", { name: "Ask for missing information" });
    await expect(need).toContainText("after sentence 2");
    await need.getByLabel("What is needed").selectOption({ label: "Support letter (a document)" });
    await need.getByLabel("Question for the customer").fill("Which partner will write a letter of support?");
    await axe(page);
    await need.getByRole("button", { name: "Add the request" }).click();
    await expect(sentence(page, 3).getByRole("textbox")).toHaveValue("Information needed: Which partner will write a letter of support?", { timeout: PAGE_LOAD_MS });
    await expect(sentence(page, 3)).toHaveAttribute("data-gap", "true");
    await expect(sentence(page, 3)).toContainText("Information needed");
    await axe(page);

    // the Writing page names this section in its next step
    await open(page, writing(nsfApp));
    await expect(page.getByRole("main")).toContainText("Next step: Fill in the information needed in Project Description.");
    await expect(list.getByRole("listitem").filter({ hasText: "Project Description" })).toContainText("Flagged");
    await axe(page);
    await shots(page, "writing-sections");

    // fix round 1 (M5): a guided edit refused for an unanswered criterion reads in plain words (the columns set as the database owner)
    const description = `select s.id from public.grant_proposal_sections s join public.grant_proposals p on p.id = s.proposal_id
      where p.application_id = ${nsfApp} and s.title = 'Project Description'`;
    sql(`update public.grant_proposal_sections set write_error = 'edit_refused', write_error_reason = 'criterion_unanswered' where id = (${description})`);
    await list.getByRole("link", { name: "Project Description" }).click();
    await expect(page.getByRole("main")).toContainText("This edit left a criterion unanswered, so it was not saved. Your text is unchanged.", { timeout: PAGE_LOAD_MS });
    await hydrated(page);
    await axe(page);
    sql(`update public.grant_proposal_sections set write_error = null, write_error_reason = null where id = (${description})`);

    // the funder's rule tightens (T10-c): the Writing page reads the rule as it is now (M2) and sends S to start the AI-drafted text over
    writeRule(appOf("nsf-rubric-full").opportunity_id, "no_substantial_ai", "nsf-strict", true);
    await open(page, writing(nsfApp));
    const research = page.getByRole("region", { name: "Research and AI rule" });
    await expect.soft(research).toContainText("The funder does not allow substantial AI-written text.");
    await expect.soft(research).toContainText("When the research was taken: The funder allows AI help.");
    await expect.soft(page.getByRole("main")).toContainText("Next step: Start Project Description over by hand.");

    // new research arrives; taking it cannot move the AI-drafted text (GR043), so it stays on the earlier research, and the way on is to
    // start it over by hand (fix round 1, I1), then write it by hand
    seed(["nsf-rubric-full"]);
    await open(page, writing(nsfApp));
    await list.getByRole("link", { name: "Project Description" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Project Description" })).toBeVisible({ timeout: PAGE_LOAD_MS });
    await hydrated(page);
    await expect(page.getByRole("main")).toContainText(REVIEW_ONLY);
    await expect(page.getByRole("main")).toContainText("The research changed. Take the new research to go on.");
    await expect(page.getByRole("button", { name: MODEL_BUTTONS })).toHaveCount(0);
    await expect(history.getByRole("button", { name: /^Restore version/ })).toHaveCount(0); // I2: nothing restored onto replaced research
    await page.getByRole("button", { name: "Take the new research" }).click();
    await expect(page.getByRole("main")).toContainText("stayed on the earlier research", { timeout: PAGE_LOAD_MS });
    await expect(page.getByRole("button", { name: "Take the new research" })).toHaveCount(0);
    await axe(page);
    await open(page, writing(nsfApp));
    await expect.soft(list.getByRole("listitem").filter({ hasText: "Project Description" })).toContainText("On the earlier research");
    await expect.soft(page.getByRole("main")).toContainText("Next step: Start Project Description over by hand.");
    await list.getByRole("link", { name: "Project Description" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Project Description" })).toBeVisible({ timeout: PAGE_LOAD_MS });
    await hydrated(page);
    await page.getByRole("button", { name: "Start this section over by hand" }).click();
    const over = page.getByRole("dialog", { name: "Start this section over by hand?" });
    await expect(over).toContainText("AI-drafted text cannot be kept for this funder.");
    await over.getByRole("button", { name: "Yes, start over" }).click();
    await expect(page.getByRole("main")).toContainText("Not written yet.", { timeout: PAGE_LOAD_MS });
    await expect(history.getByRole("list", { name: "Versions" }).getByRole("listitem")).toHaveCount(6);
    await expect(page.getByRole("button", { name: "Start this section over by hand" })).toHaveCount(0);
    await expect(page.getByRole("main")).not.toContainText("The research changed.");
    await page.getByRole("button", { name: "Add a sentence" }).click();
    await sentence(page, 1).getByLabel("Kind").selectOption("framing");
    await sentence(page, 1).getByRole("textbox").fill("This section describes the work and why it matters.");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(history.getByRole("list", { name: "Versions" }).getByRole("listitem")).toHaveCount(7, { timeout: PAGE_LOAD_MS });
    await axe(page);
    await open(page, writing(nsfApp));
    await expect(list.getByRole("listitem").filter({ hasText: "Project Description" })).toContainText("Done");
  });

  test("a review-only funder: no model action, the plan notes beside an empty editor, and a hand-written save", async ({ page }) => {
    test.setTimeout(180_000);
    await loginWithMfa(page, staff);
    await startAndConfirm(page, nihApp, { section: "Specific Aims", purpose: AIMS });
    await page.getByRole("region", { name: "Sections" }).getByRole("link", { name: "Specific Aims" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Specific Aims" })).toBeVisible({ timeout: PAGE_LOAD_MS });
    await hydrated(page);
    await expect(page.getByRole("main")).toContainText(REVIEW_ONLY);
    await expect(page.getByRole("button", { name: MODEL_BUTTONS })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Plan notes" })).toContainText(AIMS);
    await expect(page.getByRole("main")).toContainText("Not written yet.");
    await axe(page);
    await shots(page, "writing-section-review-only");

    await page.getByRole("button", { name: "Add a sentence" }).click();
    await sentence(page, 1).getByLabel("Kind").selectOption("framing");
    await sentence(page, 1).getByRole("textbox").fill("This section sets out the aims of the work.");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    const history = page.getByRole("region", { name: "History" });
    await expect(history.getByRole("list", { name: "Versions" }).getByRole("listitem")).toHaveCount(1, { timeout: PAGE_LOAD_MS });
    await expect(history).toContainText("Saved by hand");
    await expect(sentence(page, 1).getByRole("textbox")).toHaveValue("This section sets out the aims of the work.");
    await axe(page);
  });

  test("S2, staff of the client assigned to another workspace, gets the house 404 at the section", async ({ page }) => {
    const section = localQuery<{ id: number }>(`select s.id from grant_proposal_sections s join grant_proposals p on p.id = s.proposal_id
      where p.application_id = ${nsfApp} and s.title = 'Project Description'`)[0]!.id;
    await loginWithMfa(page, other);
    const response = await page.goto(`${writing(nsfApp)}/sections/${section}`);
    expect(response?.status()).toBe(404);
    await axe(page);
  });
});
