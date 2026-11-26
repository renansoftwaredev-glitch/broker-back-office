import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { seedSql, writerFixtures } from "../../../scripts/seed-grant-writer";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa, PAGE_LOAD_MS } from "../helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp, superuser } from "../users";

// The writing guide and the Release page (grant writer Phase 4 Task 24, spec §16, §17, §18). This spec's owner O joins the suite's single
// agency; the writer seed makes a grant workspace in this spec's funding client from the hand-written fixture (test data) nih-review-only,
// whose funder has no AI rule recorded here, so the sections are written by hand. O walks the guide on the Writing page: Start writing and
// the plan on the pages; the sections' text, a confirmed budget and a finished review round written as the database owner (the drafting,
// the budget builder and the reviewer are other specs'); Send to internal review on the page. On the Release page O waives every
// professional point and ticks the hand check, then reads GR102's words where the release would be: test data is never released. Back on
// the Writing page the guide stands at step 19 with the same words. Every state passes axe; screenshots go to the plan's own folder.
const ownerEmail = "e2e-writer-approve-owner@example.com";
const CLIENT = "E2E Grant Writer Approve";
const SHOTS = ".superpowers/sdd/2026-11-16-grant-writer-phase-4/screens";
const GR102 = "Test data cannot be released to the client or exported as a client package.";
const REVIEW_ONLY = "This funder's rule does not allow AI-written text. Write each section yourself; the plan shows what to cover.";
let owner: Credentials;
let clientId = 0;
let app = 0;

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

// The seed's own statement (scripts/seed-grant-writer.ts) over the one fixture, run as the local superuser from a file, as the seed runs it.
function seed() {
  const dir = mkdtempSync(join(tmpdir(), "e2e-writer-approve-"));
  try {
    const file = join(dir, "seed.sql");
    writeFileSync(file, seedSql(clientId, writerFixtures().filter((f) => f.name === "nih-review-only")));
    execFileSync(process.execPath, ["node_modules/supabase/dist/supabase.js", "db", "query", "--local", "--agent", "no", "-f", file], { encoding: "utf8", stdio: "pipe" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const writing = () => `/clients/${clientId}/grants/applications/${app}/writing`;
const proposal = () => `(select p.id from public.grant_proposals p where p.application_id = ${app})`;
// fix wave round 1 (I1): the fixture's grant, shared by every client the seed writes it for, closed for one step; "posted" is the seed's own
const grantStatus = (status: "closed" | "posted") =>
  sql(`update public.grant_opportunities set source_status = '${status}' where source_id = 'fixture-writer-nih-review-only'`);

// A staff version of every section of the plan, written as the database owner on top of its current one, with its true body hash (as
// grant_section_version_save writes it): one framing sentence, with no number and no name to trace.
function writeEverySection(text = "This section describes the proposed work and why it matters.") {
  const body = JSON.stringify({ paragraphs: [{ sentences: [{ id: 1, kind: "framing", cites: [], text }] }] });
  sql(`do $$ declare s public.grant_proposal_sections; v bigint; b jsonb := '${body}'::jsonb; begin
  for s in select x.* from public.grant_proposal_sections x where x.proposal_id = ${proposal()} loop
    insert into public.grant_section_versions (client_id, workspace_id, section_id, version_no, parent_version_id, input_id, action, author_kind, body, body_hash,
                                               word_count, char_count, ai_derived)
    values (s.client_id, s.workspace_id, s.id, (select coalesce(max(x.version_no), 0) + 1 from public.grant_section_versions x where x.section_id = s.id),
            s.current_version_id, (select p.input_id from public.grant_proposals p where p.id = s.proposal_id), 'manual_edit', 'staff', b,
            encode(sha256(convert_to(private.grant_json_canonical(b), 'UTF8')), 'hex'), 10, 60, false)
    returning id into v;
    update public.grant_proposal_sections set current_version_id = v where id = s.id;
  end loop;
end $$`);
}

test.describe.serial("grant writer guide and release", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run; the client's removal takes its writing with it
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
    seed();
    app = localQuery<{ id: number }>(`select a.id from grant_applications a join grant_opportunities o on o.id = a.opportunity_id
      where a.client_id = ${clientId} and o.source_id = 'fixture-writer-nih-review-only'`)[0]!.id;
  });
  test.afterAll(async () => {
    grantStatus("posted"); // open again, also after a run that stopped while it was closed
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(ownerEmail);
  });

  test("the guide walks a fixture proposal to step 19, and the release shows GR102's words", async ({ page }) => {
    test.setTimeout(400_000); // one journey: the plan, the stage move, two sign-offs, axe scans, screenshots at two widths
    await loginWithMfa(page, owner);
    await open(page, writing());
    const guide = page.getByRole("region", { name: "Writing guide" });
    const now = guide.locator("li[aria-current='step']");
    await expect(now).toHaveCount(1);
    await expect(now).toContainText("Start writing");
    await expect(now).toContainText("Freezes the approved research this application will be written from.");
    await expect(guide.locator("li").filter({ hasText: "Release to the client" })).toContainText(GR102); // never released, said up front
    await axe(page);
    await shots(page, "writing-guide-start");

    // step 12 then 13: start writing, then confirm the plan on its page
    await now.getByRole("button", { name: "Start writing" }).click();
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
    await hydrated(page);

    // step 14, in the review-only words: no AI rule is recorded for this funder here
    await expect(now).toContainText("Write each section");
    await expect(now).toContainText(REVIEW_ONLY);
    await expect(now.getByRole("link", { name: /^Open / })).toHaveCount(1);
    await axe(page);
    await shots(page, "writing-guide-sections");

    // step 15 once every section has text, then 16 once the budget is confirmed (no line: nothing for the client to fill in)
    writeEverySection();
    await open(page, writing());
    await expect(now).toContainText("Build the budget");
    sql(`insert into public.grant_budgets (client_id, workspace_id, proposal_id, version_no, input_id, periods, status, confirmed_at)
      select p.client_id, p.workspace_id, p.id, 1, p.input_id, 1, 'confirmed', now() from public.grant_proposals p where p.id = ${proposal()}`);
    await open(page, writing());
    await expect(now).toContainText("Review the draft");
    await expect(now.getByRole("link", { name: "Open the review" })).toBeVisible();
    const plan = page.getByRole("region", { name: "Application plan" });
    await expect(plan).not.toContainText("Next step:"); // fix round 1 (I1): the guide alone says what is next from the budget on

    // a finished round on the current text with nothing open: the text goes to internal review from the guide
    sql(`insert into public.grant_reviews (client_id, workspace_id, proposal_id, round_no, input_id, version_ids, versions_hash, scope, status, done_at, open_critical_major)
      select p.client_id, p.workspace_id, p.id, 1, p.input_id, private.grant_proposal_versions(p.id), private.grant_versions_hash(private.grant_proposal_versions(p.id)),
             'strategy_outline_review_only', 'done', now(), 0
      from public.grant_proposals p where p.id = ${proposal()}`);
    await open(page, writing());
    await now.getByRole("button", { name: "Send to internal review" }).click();
    const ask = page.getByRole("dialog", { name: "Send to internal review?" });
    await axe(page);
    await ask.getByRole("button", { name: "Yes, send it" }).click();
    await expect(page.getByText("Stage: Internal review")).toBeVisible({ timeout: PAGE_LOAD_MS });
    await expect(now).toContainText("Grant professional review");
    await expect(now).toContainText("An owner or admin, recording a grant professional's review or a waiver"); // fix wave round 1 (M4)
    await expect(plan).not.toContainText("Next step:");
    await expect(guide.locator("summary", { hasText: "Send back to drafting" })).toBeVisible(); // the way back, closed until opened
    await axe(page);
    await shots(page, "writing-guide-internal-review");

    // fix wave FW-b: at internal review, each page that says the text changes only at drafting offers the way back there, with its note
    const firstSection = localQuery<{ id: number }>(`select min(s.id)::int as id from grant_proposal_sections s where s.proposal_id = ${proposal()}`)[0]!.id;
    for (const path of [`${writing()}/sections/${firstSection}`, `${writing()}/plan`, `${writing()}/budget`]) {
      await open(page, path);
      await expect(page.getByRole("main"), path).toContainText("only while the application is at drafting");
      await expect(page.locator("summary", { hasText: "Send back to drafting" }), path).toBeVisible();
      await axe(page);
    }

    // fix wave round 1 (I1): the grant closes, so the compliance pass raises a critical finding that no text change clears and the release
    // refuses: at internal review step 16 says it and the whole-branch review's M6 words, its way is the Review page, and no page sends the
    // text back for it. The round's record of it is written as the database owner, as a round asked for now holds it.
    const closed = "The grant is closed: its deadline has passed, or the funder closed it or archived it.";
    const deadline = "Check with the funder whether it still takes this application before going on.";
    const M6 = "Ask for a new review, or have an owner or admin reject the finding with a note.";
    const closedFinding = `(select f.id from public.grant_review_findings f join public.grant_reviews r on r.id = f.review_id
      where r.proposal_id = ${proposal()} and f.code_rule = 'deadline_passed')`;
    grantStatus("closed");
    sql(`insert into public.grant_review_findings (client_id, workspace_id, review_id, severity, kind, text, advice, origin, code_rule)
      select r.client_id, r.workspace_id, r.id, 'critical', 'compliance', '${closed}', '${deadline}', 'code', 'deadline_passed'
      from public.grant_reviews r where r.proposal_id = ${proposal()} and r.round_no = 1`);
    await open(page, writing());
    await expect(now).toContainText("Review the draft");
    await expect(now.getByRole("note")).toHaveText(`${closed} ${deadline} ${M6}`);
    await expect(now.getByRole("link", { name: "Open the review" })).toBeVisible();
    await axe(page);
    await shots(page, "writing-guide-code-critical");
    await open(page, `${writing()}/review`);
    await expect(page.getByRole("region", { name: "Where it stands" })).toContainText(`Next step: ${M6}`);
    await expect(page.locator("summary", { hasText: "Send back to drafting" })).toHaveCount(0);
    await axe(page);
    await shots(page, "writing-review-code-critical");
    // an owner rejects it with a note (written as the database owner): the guide moves on to step 17; then the grant opens again
    sql(`update public.grant_review_findings set status = 'rejected', status_note = 'The funder still takes this application (synthetic).',
      status_by = (select u.id from auth.users u where u.email = '${ownerEmail}'), status_at = now() where id = ${closedFinding}`);
    await open(page, writing());
    await expect(now).toContainText("Grant professional review");
    grantStatus("posted");

    // step 17 on the Release page: O waives every point, acknowledging each one
    await now.getByRole("link", { name: "Record the review or waive it" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Release and files" })).toBeVisible({ timeout: PAGE_LOAD_MS });
    await hydrated(page);
    const points = page.getByRole("region", { name: "Grant professional review" });
    // the current step's form is the list: each open point a checkbox, its button the page's primary action
    const review = points.getByRole("form", { name: "Record the review" });
    await expect(review.getByRole("checkbox")).not.toHaveCount(0);
    await expect(review.getByRole("button", { name: "Record the review" })).toBeVisible();
    await axe(page);
    await shots(page, "writing-release-points");

    // fix round 1 (M3): while research that changed stops step 17, its form is not the primary action: the guide's way past it is
    const input = `(select p.input_id from public.grant_proposals p where p.id = ${proposal()})`;
    sql(`update public.grant_writer_inputs set superseded_at = now() where id = ${input}`);
    await open(page, `${writing()}/approve`);
    // fix round 2 (M-j): at our own review the words say first what the link does
    await expect(page.getByRole("note").filter({ hasText: "The research changed. Send the writing back to drafting first, then take the new research there." })).toBeVisible();
    await expect(page.getByRole("link", { name: "Send back to drafting" })).toHaveAttribute("href", `${writing()}#send-back`);
    await expect(points.getByRole("form", { name: "Record the review" })).toBeHidden();
    await expect(points.getByRole("list", { name: "Points for a grant professional" })).toContainText("Not covered yet");
    await axe(page);
    sql(`update public.grant_writer_inputs set superseded_at = null where id = ${input}`);
    await open(page, `${writing()}/approve`);

    await points.locator("summary", { hasText: "Waive the review" }).click();
    const waiver = points.getByRole("form", { name: "Waive the review" });
    for (const box of await waiver.getByRole("checkbox").all()) await box.check();
    await waiver.getByLabel("Your name").fill("Olive Owner");
    await waiver.getByLabel("Your role").fill("Owner");
    await waiver.getByLabel("Why the review is waived").fill("Test data: waived to walk the guide (synthetic)."); // fix round 1 (M7)
    await waiver.getByRole("button", { name: "Waive the review" }).click();
    await expect(points.getByRole("list", { name: "Points for a grant professional" })).not.toContainText("Not covered yet", { timeout: PAGE_LOAD_MS });
    await expect(points).toContainText("Waived by Olive Owner, Owner");
    await expect(points).toContainText("Not reviewed by a grant professional");

    // step 18: the page limit, checked by hand
    const checks = page.getByRole("region", { name: "Checks by hand" });
    const items = checks.getByRole("list", { name: "Items to check by hand" });
    const tick = checks.getByRole("form", { name: "Record the checks" });
    await expect(tick).toContainText("Check the page count of");
    for (const box of await tick.getByRole("checkbox").all()) await box.check();
    await tick.getByLabel("Your name").fill("Olive Owner");
    await tick.getByLabel("Your role").fill("Owner");
    await tick.getByLabel("What you checked").fill("Counted the pages in the funder's form (synthetic)."); // fix round 1 (M7)
    await tick.getByRole("button", { name: "Record the checks" }).click();
    await expect(items).toContainText("Checked by Olive Owner, Owner", { timeout: PAGE_LOAD_MS });
    await expect(items).not.toContainText("Not checked yet");

    // step 19: test data is never released; the list for the client is there to copy
    const release = page.getByRole("region", { name: "Release to the client" });
    await expect(release).toContainText(GR102);
    await expect(release.getByRole("button", { name: "Release to the client" })).toHaveCount(0);
    await expect(release).toContainText("Checks on the client package");
    const before = page.getByRole("region", { name: "What to check before you approve" });
    await expect(before).toContainText("What the application says you will do");
    await expect(before.getByRole("button", { name: "Copy the list" })).toBeVisible();
    // fix round 1 (M5): the copied list of test data says so first
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(page.url()).origin });
    await before.getByRole("button", { name: "Copy the list" }).click();
    await expect(before.getByRole("status")).toContainText("Copied.");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^TEST DATA\. NOT FOR SUBMISSION\.\r?\nWhat to check before you approve\r?\n/); // Windows' clipboard gives CRLF
    await axe(page);
    await shots(page, "writing-release-test-data");

    // back on the Writing page: the guide stands at step 19 with the same words, and the sign-offs say the review was waived
    await open(page, writing());
    await expect(now).toContainText("Release to the client");
    await expect(now).toContainText(GR102);
    await expect(now).toContainText("Who: Owner or admin"); // fix round 1 (M1): spec §17's words
    await expect(now.getByRole("link")).toHaveCount(0); // no action that could never succeed
    await expect(plan).not.toContainText("Next step:");
    await expect(page.getByRole("region", { name: "Budget, review and sign-offs" })).toContainText("Not reviewed by a grant professional: Olive Owner waived the review");
    const [signoffs] = localQuery<{ n: number }>(`select count(*)::int as n from grant_writer_signoffs where proposal_id = ${proposal()}
      and kind in ('professional_waived', 'hand_checks_done')`);
    expect(signoffs!.n).toBe(2);
    await axe(page);
    await shots(page, "writing-guide-release");

    // a character the PDF cannot show: the Release page lists it with its code point under GR116's words (the text changed, so the
    // sign-offs stop counting and the guide goes back to step 16)
    writeEverySection("This section describes the proposed work → and why it matters.");
    await open(page, `${writing()}/approve`);
    await expect(release).toContainText("The PDF cannot show some characters in this text. Replace them, or export DOCX only.");
    await expect(release.getByRole("list", { name: "Characters the PDF cannot show" })).toContainText("→ (U+2192)");
    await expect(points).toContainText("Not covered yet");
    await axe(page);
    await shots(page, "writing-release-characters");

    // fix round 1 (M8): research that cannot be read says GR100's words, with the Strategy page they name one click away
    sql(`update public.grant_writer_inputs set packet = '{}'::jsonb where id = ${input}`);
    await open(page, `${writing()}/approve`);
    const gr100 = page.getByRole("note").filter({ hasText: "The research for this application is not ready for writing." });
    await expect(gr100).toBeVisible();
    await expect(gr100.getByRole("link", { name: "Open the Strategy page" }))
      .toHaveAttribute("href", `/clients/${clientId}/grants/applications/${app}/strategy`);
    await axe(page);
  });
});
