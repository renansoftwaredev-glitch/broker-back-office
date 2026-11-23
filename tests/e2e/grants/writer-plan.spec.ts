import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { parseWriterInput } from "@/lib/grants/writer/contract/packet-v1";
import { seedSql, type WriterFixture, writerFixtures } from "../../../scripts/seed-grant-writer";
import { type AnthropicMock, startAnthropicMock } from "../../integration/mocks/anthropic";
import { ANTHROPIC_MOCK_PORT } from "../app-url";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa, PAGE_LOAD_MS } from "../helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp, superuser } from "../users";

// The Writing page and the Plan page (grant writer Phase 4 Task 7, spec §3, §7.3, §9, §18). This spec's owner and one staff member S join
// the suite's single agency; S is assigned to the two grant workspaces the writer seed makes in this spec's funding client from two copies
// of the hand-written fixtures (test data): nsf-rubric-full with its Commercialization Plan instruction no longer naming Commercial Impact,
// so that criterion is not yet placed in any section, and no-parts with no published criteria, so the funder's documents name no part at
// all (GR118). S opens Writing (test data, "Start writing"), starts, and lands on the Plan page: three sections with their sources and
// limits, a source opened in place with its quote. "Write plan notes" asks the spend question of spec §7.3 first; the grant worker runs
// the three write_outline jobs against the Claude stand-in, which answers with tests/fixtures/grants/writer/model/outline-nsf.json (never
// the real API). S says how the sections answer Commercial Impact, confirms the plan and is back on Writing with the plan confirmed and the
// next step "Write each section". The no-parts copy shows GR118's words and no Confirm plan. Every state passes axe; screenshots go to the
// plan's own folder (git-ignored, never staged). Fix round 1: the nsf copy also states a 1,000-word limit for a "Commercial plan", which
// names no section, so it waits under Check by hand and the Commercialization Plan says no limit is applied; S applies it there (it leaves
// Check by hand), renames Project Summary, and moves the Commercialization Plan up, the focus staying on the button.
const ownerEmail = "e2e-writer-plan-owner@example.com";
const staffEmail = "e2e-writer-plan-staff@example.com";
const CLIENT = "E2E Grant Writer Plan";
const SHOTS = ".superpowers/sdd/2026-11-16-grant-writer-phase-4/screens";
const ANSWER = (JSON.parse(readFileSync("tests/fixtures/grants/writer/model/outline-nsf.json", "utf8")) as { answer: unknown }).answer;
const ASK = "This will use part of this month's AI allowance. Continue?";
const GR118 = "The funder's documents we read list no application questions or criteria. Add them on the Funder research page before planning.";
const NOT_APPLIED = "No limit applied. Check the funder's instructions, or apply one of the limits listed under Check by hand.";
const ACROSS ="The market and the path to sales in the Commercialization Plan answer it (synthetic).";
let staff: Credentials;
let claude: AnthropicMock;
let clientId = 0;
let nsfApp = 0;
let emptyApp = 0;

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

// The two copies this spec seeds (see the header), each checked to still be a valid writer-packet/1 input.
function copies(): WriterFixture[] {
  const all = writerFixtures();
  const nsf = structuredClone(all.find((f) => f.name === "nsf-rubric-full")!);
  nsf.input.packet.requirements.instructions.find((i) => i.id === -1406)!.text = "The Commercialization Plan describes the market and the path to sales.";
  // fix round 1 (I2): a word limit that names no section exactly, so the skeleton leaves it under Check by hand
  const [first] = nsf.input.packet.requirements.submission;
  nsf.input.packet.requirements.submission.push({
    ...first!, id: -1490, text: "The commercial plan may not exceed 1,000 words.",
    value: { ...first!.value!, number: 1000, unit: "words", name: "Commercial plan" },
    citation: { ...first!.citation!, quote: "The commercial plan must not exceed 1,000 words" },
  });
  const empty = structuredClone(all.find((f) => f.name === "no-parts")!);
  empty.input.packet.rubric = {
    published: false,
    note: { id: -5418, part: "criterion", claim_type: "missing_evidence", text: "The funder publishes no scoring criteria in the documents read.", value: null, citation: null, awardIds: [], buildsOn: [] },
  };
  for (const f of [nsf, empty]) expect(parseWriterInput(f.input).ok, f.name).toBe(true);
  return [nsf, empty];
}

// The seed's own statement (scripts/seed-grant-writer.ts) over the copies, run as the local superuser from a file, as the seed runs it.
function seed() {
  const dir = mkdtempSync(join(tmpdir(), "e2e-writer-plan-"));
  try {
    const file = join(dir, "seed.sql");
    writeFileSync(file, seedSql(clientId, copies()));
    execFileSync(process.execPath, ["node_modules/supabase/dist/supabase.js", "db", "query", "--local", "--agent", "no", "-f", file], { encoding: "utf8", stdio: "pipe" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const appOf = (name: string) =>
  localQuery<{ id: number }>(`select a.id from grant_applications a join grant_opportunities o on o.id = a.opportunity_id
    where a.client_id = ${clientId} and o.source_id = 'fixture-writer-${name}'`)[0]!.id;
const writing = (app: number) => `/clients/${clientId}/grants/applications/${app}/writing`;

async function removeAll() {
  superuser(`delete from public.grant_applications where client_id in (select id from public.clients where name = '${CLIENT}')`);
  await deleteClientsNamed(CLIENT);
}

test.describe.serial("grant writer plan", () => {
  test.beforeAll(async () => {
    await removeAll(); // left by an interrupted run
    claude = await startAnthropicMock({ port: ANTHROPIC_MOCK_PORT });
    claude.reply = (body) => ({
      status: 200,
      body: {
        id: "msg_plan", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: JSON.stringify(ANSWER) }], stop_reason: "end_turn",
        stop_sequence: null, usage: { input_tokens: 5_000, output_tokens: 1_500 },
      },
    });
    const owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
    staff = await signedUp(staffEmail, { role: "staff", clientIds: [clientId] });
    seed();
    nsfApp = appOf("nsf-rubric-full");
    emptyApp = appOf("no-parts");
    superuser(`insert into public.grant_workspace_staff (client_id, workspace_id, user_id)
      select a.client_id, a.workspace_id, u.id from public.grant_applications a, auth.users u where a.client_id = ${clientId} and u.email = '${staffEmail}'`);
  });
  test.afterAll(async () => {
    await removeAll();
    for (const email of [staffEmail, ownerEmail]) await deleteUserByEmail(email);
    await claude?.close();
  });

  test("S starts writing, checks the plan, asks for its notes, places the last criterion and confirms it", async ({ page, request }) => {
    test.setTimeout(240_000); // one journey: two pages, the worker, four axe scans, screenshots at two widths
    await loginWithMfa(page, staff);
    await open(page, writing(nsfApp));
    await expect(page.getByRole("heading", { level: 1, name: "Writing" })).toBeVisible();
    await expect(page.getByRole("note")).toContainText("Test data");
    await expect(page.getByRole("main")).toContainText("The research was taken on");
    await axe(page);
    await shots(page, "writing-start");

    await page.getByRole("button", { name: "Start writing" }).click();
    await expect(page).toHaveURL(new RegExp(`${writing(nsfApp)}/plan$`), { timeout: PAGE_LOAD_MS });
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 1, name: "Application plan" })).toBeVisible();
    await expect(page.getByRole("note")).toContainText("Test data");
    const description = page.getByRole("region", { name: "Project Description" });
    await expect(description).toContainText("2,500 words");
    await expect(page.getByRole("region", { name: "Project Summary" })).toContainText("4,600 characters");
    const commercial = page.getByRole("region", { name: "Commercialization Plan" });
    await expect(commercial).toContainText(NOT_APPLIED);
    await expect(page.getByRole("region", { name: "Check by hand (1)" })).toContainText("The commercial plan may not exceed 1,000 words.");
    // a source opens in place, with the funder's own quote, page and retrieval date
    const source = description.locator("details", { has: page.locator("summary", { hasText: "The Project Description addresses" }) });
    await source.locator("summary").click();
    await expect(source).toContainText("must address the Intellectual Merit and the Broader Impacts");
    await expect(source).toContainText("Page 6");
    await expect(source).toContainText("Retrieved");
    await expect(description.getByRole("list", { name: "Criteria of Project Description" })).toContainText("Criterion: Intellectual Merit"); // what it answers
    const unplaced = page.getByRole("region", { name: "Not yet placed (1)" });
    await expect(unplaced).toContainText("Commercial Impact");
    await axe(page);

    // the model action asks first (spec §7.3), then the worker writes the notes from the recorded answer
    await page.getByRole("button", { name: "Write plan notes" }).click();
    const ask = page.getByRole("dialog", { name: "Write plan notes for 3 sections?" });
    await expect(ask).toContainText(ASK);
    await axe(page);
    await ask.getByRole("button", { name: "Yes, write the notes" }).click();
    await expect(ask).toHaveCount(0);
    await expect(page.getByRole("status").filter({ hasText: "Asked for notes on 3 sections" })).toBeVisible();
    await expect(description).toContainText("Writing these notes");
    for (let i = 0; i < 5; i++) {
      const worked = await request.post("/api/grants/worker", { headers: { Authorization: `Bearer ${process.env.WORKER_SECRET}` } });
      expect(worked.status()).toBe(200);
      const open = localQuery<{ n: number }>(`select count(*)::int as n from grant_proposal_sections s join grant_proposals p on p.id = s.proposal_id
        where p.application_id = ${nsfApp} and (s.notes_requested_at is not null or s.plan_notes is null)`)[0]!.n;
      if (open === 0) break;
    }
    expect(claude.requests.map((r) => r.model)).toEqual(["claude-opus-5-5", "claude-opus-5-5", "claude-opus-5-5"]);
    await page.reload();
    await hydrated(page);
    await expect(description).toContainText("Show the reviewers how the field test of the soil sensor answers Intellectual Merit and Broader Impacts.");
    await expect(description).toContainText("Who leads the field test, and what is their experience?");
    await expect(description).toContainText("Staff experience");
    await expect(description).not.toContainText("Can you say this grant will win?"); // dropped by the check
    await axe(page);

    // fix round 1 (I2, spec §5.2): the limit waiting under Check by hand is applied to its section and leaves Check by hand; a section is
    // renamed; a section moves up, and the focus stays on the button that moved it
    await commercial.locator("summary", { hasText: "Edit the section" }).click();
    await commercial.getByLabel("Limit").selectOption({ label: "1,000 words (Commercial plan)" });
    await commercial.getByRole("button", { name: "Save the section" }).click();
    await expect(commercial.locator("p", { hasText: ": 1,000 words" })).toBeVisible(); // the limit line, not the select's option
    await expect(commercial.getByRole("list", { name: "Where the limit of Commercialization Plan is stated" })).toContainText("Submission rule");
    await expect(page.getByRole("region", { name: /^Check by hand/ })).toHaveCount(0);
    const summary = page.getByRole("region", { name: "Project Summary" });
    await summary.locator("summary", { hasText: "Edit the section" }).click();
    await summary.getByLabel("Title").fill("Project Summary (one page)");
    await summary.getByRole("button", { name: "Save the section" }).click();
    await expect(page.getByRole("heading", { level: 2, name: "Project Summary (one page)" })).toBeVisible();
    const up = commercial.getByRole("button", { name: "Move up: Commercialization Plan" });
    await up.click();
    const titles = ["Project Summary (one page)", "Project Description", "Commercialization Plan"];
    await expect.poll(async () => (await page.getByRole("heading", { level: 2 }).allTextContents()).filter((t) => titles.includes(t)))
      .toEqual(["Project Summary (one page)", "Commercialization Plan", "Project Description"]);
    await expect(up).toBeFocused();
    await axe(page);

    // the last criterion is answered across sections, with a note; then the plan is confirmed
    await unplaced.getByLabel("Or say how the sections answer it").fill(ACROSS);
    await unplaced.getByRole("button", { name: "Save" }).click();
    await expect(unplaced.getByRole("status")).toHaveText("Saved.");
    await expect(unplaced).toContainText(`Answered across sections: ${ACROSS}`);
    await shots(page, "writing-plan");
    await page.getByRole("button", { name: "Confirm plan" }).click();
    await expect(page).toHaveURL(new RegExp(`${writing(nsfApp)}$`), { timeout: PAGE_LOAD_MS });
    await hydrated(page);
    const plan = page.getByRole("region", { name: "Application plan" });
    await expect(plan).toContainText("Confirmed on");
    await expect(plan).toContainText(staffEmail);
    await expect(page.getByRole("main")).toContainText("Next step: Write each section.");
    await expect(page.getByRole("button", { name: "Start writing" })).toHaveCount(0);
    await axe(page);
    await shots(page, "writing-confirmed");
  });

  test("a funder whose documents name no part and no criterion: GR118's words, and nothing to confirm", async ({ page }) => {
    await loginWithMfa(page, staff);
    await open(page, writing(emptyApp));
    await page.getByRole("button", { name: "Start writing" }).click();
    await expect(page).toHaveURL(new RegExp(`${writing(emptyApp)}/plan$`), { timeout: PAGE_LOAD_MS });
    await hydrated(page);
    await expect(page.getByRole("main")).toContainText(GR118);
    await expect(page.getByRole("button", { name: "Confirm plan" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Write plan notes" })).toHaveCount(0);
    await axe(page);
    await shots(page, "writing-plan-empty");
  });
});
