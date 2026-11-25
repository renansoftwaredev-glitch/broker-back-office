import { mkdirSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { GUIDE_WORDS } from "@/lib/grants/guide/words";
import { SUBMISSION_LINE, TERMS } from "@/lib/grants/ops/words";
import { addDays, isoToWallClock, localDate } from "@/lib/time";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa, PDF, script } from "./helpers";
import { addMemberToAgency, deleteUserByEmail, enrollTotp, superuser } from "./users";

// Grant platform Phase 5 Task 11 (spec §9, §10, §12; contracts C-2, C-3, C-8): the outside-track journey on the application page, on the
// operations fixture `npm run seed:grants-ops` writes into the demo's funding client (run here first, so each run starts afresh and a demo
// reset by an earlier spec is no matter). This spec's admin joins the demo agency; O, staff of the same client account assigned to another
// workspace only, gets the house 404 for the application. The admin follows the guide's Phase 5 step (bridge B2) from the lead to the closeout: lead, dates
// (the grant states no time, so they fall at 9:00 AM New York), two checklist items, Ask the client (a link), the outside track, the final
// file uploaded and registered with its fingerprint, the agency's approval with a note (the checklist is not complete), the client's signed
// form, the submission with its confirmation number (on time: the grant's day-only deadline ends at the end of that day, ruling D-1), a funder
// update with a follow-up, the award with its notice and amount, a reporting date and the closeout. Every row says "Test data", and axe passes
// after each section changes. The platform-track application at client review shows its uploaded file as version 1 (bridge B4-f), test data, approved inside the
// agency. Screenshots go to the ledger's screens folder (git-ignored, never staged).
const adminEmail = "e2e-grant-ops-admin@example.com";
const otherEmail = "e2e-grant-ops-other@example.com";
const COMPANY = "Juniper Bakery Ops (synthetic test data)";
const OTHER = "Yarrow Ops Mill (synthetic e2e)";
const ITEMS = ["Business license (synthetic)", "Project budget (synthetic)"];
const SHOTS = ".superpowers/sdd/2026-11-16-grant-operations-phase-5/screens";
const NY = "America/New_York";
let admin: Credentials;
let other: Credentials;
let clientId = 0;
let workspaceId = 0;
let appId = 0;
let platformAppId = 0;

const at = (minutes: number) => isoToWallClock(new Date(Date.now() + minutes * 60_000).toISOString(), NY);
const today = () => localDate(new Date(), NY);
const stage = (id: number) => localQuery<{ stage: string }>(`select stage from grant_applications where id = ${id}`)[0]!.stage;
const region = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
// bridge B2: Phase 5's next step is in the guide ("What to do next"): its last step on the outside track and after the release, before the
// writing steps until then; the "What happens next" panel keeps its intro, the test-data line and the ended-state sentences
const guide = (page: Page) => region(page, "What to do next");
const steps = (page: Page) => guide(page).locator("ol[aria-label='Steps'] > li");
const opsStep = (page: Page) => steps(page).last();
const step = (page: Page, title: string) => steps(page).filter({ hasText: title });
const WRITING = ["Write the application", "Our own review", "Release to the client"]; // Phase 4's part of the guide, on the platform track

async function open(page: Page, path = `/clients/${clientId}/grants/applications/${appId}`) {
  await page.goto(path);
  await hydrated(page);
}

async function shots(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  const style = "nextjs-portal { display: none !important; }";
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style });
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${SHOTS}/${name}-phone.png`, fullPage: true, animations: "disabled", style });
  if (size) await page.setViewportSize(size);
}

// every row of the list says "Test data" (C-8)
async function allTest(list: Locator) {
  const n = await list.getByRole("listitem").count();
  expect(n).toBeGreaterThan(0);
  await expect(list.getByRole("listitem").filter({ hasNotText: "Test data" })).toHaveCount(0);
}

async function upload(page: Page): Promise<number> {
  const box = page.getByRole("region", { name: "Upload a document" });
  await box.getByLabel("Kind of document").selectOption({ label: "Other" });
  await box.getByLabel("File", { exact: true }).setInputFiles({ name: "file.pdf", mimeType: "application/pdf", buffer: PDF });
  await box.getByRole("button", { name: "Upload" }).click();
  await expect(box.getByRole("status")).toHaveText("Saved to the vault. It is listed above.");
  return localQuery<{ id: number }>(`select vault_document_id as id from grant_documents where workspace_id = ${workspaceId} order by id desc limit 1`)[0]!.id;
}

test.describe.serial("grant operations journey", () => {
  let finalDoc = 0;
  let evidenceDoc = 0;
  let noticeDoc = 0;

  test.beforeAll(async () => {
    script("seed-grants-ops");
    const [found] = localQuery<{ agency: number; client: number; ws: number; app: number; platform: number }>(`
      select c.agency_id as agency, c.id as client, w.id as ws,
        (select a.id from grant_applications a join grant_opportunities o on o.id = a.opportunity_id where a.workspace_id = w.id and o.source_id = 'fixture-grant-1') as app,
        (select a.id from grant_applications a join grant_opportunities o on o.id = a.opportunity_id where a.workspace_id = w.id and o.source_id = 'fixture-329436') as platform
      from clients c join agencies g on g.id = c.agency_id join companies k on k.client_id = c.id join grant_workspaces w on w.company_id = k.id
      where g.is_demo and c.name = 'Trifecta Funding (Demo)' and k.name = '${COMPANY}'`);
    ({ client: clientId, ws: workspaceId, app: appId, platform: platformAppId } = found!);
    const made = await addMemberToAgency(adminEmail, found!.agency, "admin");
    admin = { ...made, totpSecret: await enrollTotp(made.email, made.password) };
    // O: staff of the same client account, assigned to another company's workspace only
    superuser(`delete from public.companies where client_id = ${clientId} and name = '${OTHER}'`);
    const made2 = await addMemberToAgency(otherEmail, found!.agency, "staff", [clientId]);
    other = { ...made2, totpSecret: await enrollTotp(made2.email, made2.password) };
    superuser(`with k as (insert into companies (client_id, name) values (${clientId}, '${OTHER}') returning client_id, id),
      w as (insert into grant_workspaces (client_id, company_id) select client_id, id from k returning client_id, id)
      insert into grant_workspace_staff (client_id, workspace_id, user_id) select w.client_id, w.id, u.id from w, auth.users u where u.email = '${otherEmail}'`);
  });
  test.afterAll(async () => {
    superuser(`delete from public.companies where client_id = ${clientId} and name = '${OTHER}'`);
    for (const email of [otherEmail, adminEmail]) await deleteUserByEmail(email);
  });

  test("the guide's Phase 5 step leads from the lead and the dates through the checklist to the outside track", async ({ page }) => {
    test.setTimeout(240_000);
    await loginWithMfa(page, admin);
    await open(page);
    const next = opsStep(page);
    const panel = region(page, "What happens next");
    await expect(step(page, "Choose a lead")).toContainText("Later"); // Phase 3's steps come first
    await expect(panel).toContainText("Every record below belongs to a test grant");
    await expect(panel.getByRole("link", { name: "What to do next" })).toHaveAttribute("href", "#guide-heading"); // B2-d: the panel points at the guide
    await expect(panel).not.toContainText("Choose a lead");
    // no track yet: every Phase 3 step is listed, the strategy steps too (B2-b drops them only on the outside track)
    await expect(guide(page)).toContainText(GUIDE_WORDS.research.title);
    for (const title of WRITING) await expect(step(page, title)).toHaveCount(1);
    await expect(guide(page).locator("li[aria-current='step']")).toHaveCount(1);
    await axe(page);
    await shots(page, "ops-journey-start");

    const team = region(page, "Team and dates");
    await expect(team.getByRole("button", { name: "Lead", exact: true })).toHaveAccessibleDescription(TERMS.lead);
    await expect(team).toContainText("time not stated");
    await expect(team).toContainText("each planned date is due at 9:00 AM, New York (Eastern) time"); // Task 2: the 09:00 rule in words
    await expect(team).toContainText("No dates planned");
    await team.getByLabel("Lead", { exact: true }).selectOption({ label: adminEmail });
    await team.getByRole("button", { name: "Choose lead" }).click();
    await expect(team.getByRole("status")).toHaveText("Saved. The new lead is told.");
    await expect(team.getByRole("definition").first()).toHaveText(adminEmail);
    await expect(step(page, "Plan the dates")).toHaveCount(1);
    await axe(page);

    await team.getByRole("button", { name: "Plan the dates" }).click();
    await expect(team.getByRole("status")).toHaveText("Planned 4 dates.");
    const dates = team.getByRole("list", { name: "Milestones" });
    await expect(dates.getByRole("listitem")).toHaveCount(4);
    await expect(dates.getByRole("listitem").first()).toContainText(/Client documents due.*Due [A-Z][a-z]{2} \d{1,2}, \d{4}, 9:00 AM ET/);
    await allTest(dates);
    await expect(step(page, "Add what the funder asks for")).toHaveCount(1);
    await axe(page);

    const checklist = region(page, "Documents checklist");
    await expect(checklist).toContainText("Nothing on the checklist yet");
    for (const [i, title] of ITEMS.entries()) {
      if (i > 0) await checklist.getByText("Add what the funder asks for", { exact: true }).click(); // closed once it is not the next step
      await checklist.getByLabel("What the funder asks for, in its words").fill(title);
      await checklist.getByLabel("Kind", { exact: true }).selectOption({ label: i === 0 ? "Registration" : "Budget" });
      await checklist.getByLabel("The funder requires it").check();
      await checklist.getByRole("button", { name: "Add the item" }).click();
      await expect(checklist.getByRole("list", { name: "Checklist items" }).getByRole("listitem", { name: title })).toContainText("Missing");
    }
    await expect(checklist).toContainText("0 of 2 required items ready");
    await allTest(checklist.getByRole("list", { name: "Checklist items" }));
    await axe(page);

    const ask = checklist.getByRole("form", { name: "Ask the client" });
    for (const title of ITEMS) await ask.getByRole("checkbox", { name: title }).check();
    await ask.getByRole("button", { name: "Ask the client" }).click();
    await expect(checklist.getByRole("status")).toContainText(/Link made for June Ops \(synthetic\)\. Copy it now, it is shown only once: http.*\/d\//);
    await expect(checklist.getByRole("listitem", { name: ITEMS[0] })).toContainText("Asked for");
    await axe(page);

    // Phase 4 merge: with no track chosen the writing comes next, so no upload is asked for; the outside track is an owner's or admin's own choice
    await expect(step(page, "Upload the final file")).toHaveCount(0);
    for (const title of WRITING) await expect(step(page, title)).toHaveCount(1);
    const versions = region(page, "Versions and client approval");
    await expect(versions).toContainText(SUBMISSION_LINE);
    await versions.locator("summary", { hasText: "Prepare it outside the platform" }).click(); // closed: it is not the next step
    await versions.getByLabel("Why it is prepared outside the platform (required)").fill("The customer's accountant writes it outside the platform (synthetic).");
    await versions.getByRole("button", { name: "Start preparing it" }).click();
    await expect(versions.getByRole("status")).toHaveText("Started: the application is in drafting, prepared outside the platform. The lead is told.");
    expect(stage(appId)).toBe("drafting");
    await expect(next).toContainText("Upload the final file");
    for (const title of WRITING) await expect(step(page, title)).toHaveCount(0); // written elsewhere
    // B2-b, B2-g: on the outside track the guide lists no research or brief step, and Phase 5's step opens with its link
    await expect(guide(page)).not.toContainText(GUIDE_WORDS.research.title);
    await expect(guide(page)).not.toContainText(GUIDE_WORDS.brief.title);
    await expect(next.getByRole("link", { name: "Go to Versions and client approval" })).toHaveAttribute("href", "#ops-versions");
    await axe(page);
    await shots(page, "ops-journey-checklist");
  });

  test("the final file is uploaded, registered with its fingerprint and approved inside the agency with a note", async ({ page }) => {
    test.setTimeout(240_000);
    await loginWithMfa(page, admin);
    await open(page, `/clients/${clientId}/grants/customers/${workspaceId}/documents`);
    finalDoc = await upload(page);
    evidenceDoc = await upload(page);
    noticeDoc = await upload(page);

    await open(page);
    const versions = region(page, "Versions and client approval");
    await expect(versions).toContainText("No final file yet");
    await versions.getByLabel("Final application file").selectOption(String(finalDoc));
    await versions.getByRole("button", { name: "Register the final file" }).click();
    await expect(versions.getByRole("status")).toHaveText("Version 1 is registered and its file is checked. An owner or admin approves it next.");
    const [v] = localQuery<{ status: string; fingerprint: string }>(`select status, fingerprint from grant_application_versions where application_id = ${appId}`);
    expect(v).toMatchObject({ status: "registered", fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/) });
    const list = versions.getByRole("list", { name: "Versions" });
    await expect(list.getByRole("listitem", { name: "Version 1" })).toContainText(`Fingerprint: ${v!.fingerprint.slice(0, 12)}`, { useInnerText: true }); // the tooltip's hidden words are not shown text
    await expect(list.getByRole("button", { name: "Fingerprint" })).toHaveAccessibleDescription(TERMS.fingerprint);
    await allTest(list);
    const next = opsStep(page);
    await expect(next).toContainText("Approve the file inside the agency");
    await axe(page);

    // GR516: the checklist is not complete, so the approval needs a note saying why it can go ahead
    await versions.getByRole("button", { name: "Approve for the client" }).click();
    await expect(versions.getByRole("alert")).toHaveText("Some required documents are not ready. Add a note saying why it can go ahead anyway.");
    await versions.getByLabel("Why it can go ahead (required)").fill("The funder confirmed the budget can follow within a week (synthetic).");
    await versions.getByRole("button", { name: "Approve for the client" }).click();
    await expect(versions.getByRole("status")).toHaveText("Version 1 is approved inside the agency. The lead is told; next, the client's written approval.");
    expect(stage(appId)).toBe("client_review"); // ruling PF-2
    await expect(list.getByRole("listitem", { name: "Version 1" })).toContainText(`Approved inside the agency by ${adminEmail}`);
    await expect(next).toContainText("Get the client's written approval");
    await expect(next).toContainText("Ask the client"); // who acts, as the guide says it
    await axe(page);
  });

  test("the client's signed form approves the version; the submission is recorded with its confirmation number", async ({ page }) => {
    test.setTimeout(180_000);
    // fix round 1 (Minor 8): the times follow the real order. The form takes whole minutes and the client's decision must fall after the
    // version (ruling T7-a), so wait for the minute after the agency's approval; the decision, submission and update then take that minute
    // or a later one, in that order
    const [approved] = localQuery<{ s: number }>(`select extract(epoch from greatest(created_at, internal_approved_at))::float8 as s from grant_application_versions where application_id = ${appId}`);
    const nextMinute = Math.ceil((approved!.s * 1_000) / 60_000) * 60_000;
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, nextMinute - Date.now() + 1_000)));
    await loginWithMfa(page, admin);
    await open(page);
    const versions = region(page, "Versions and client approval");
    await expect(versions.getByRole("button", { name: "Client approval" })).toHaveAccessibleDescription(TERMS.written);
    await versions.getByLabel("The client's decision", { exact: true }).selectOption({ label: "Approved this version" });
    await versions.getByLabel("Who decided").selectOption({ label: "June Ops (synthetic)" });
    await versions.getByLabel("Their name, as they gave it").fill("June Ops");
    await versions.getByLabel("Their title (optional)").fill("Owner");
    await versions.getByLabel("They confirmed they can approve for the company").check();
    await versions.getByLabel("How they decided").selectOption({ label: "Signed form" });
    await versions.getByLabel("The signed form or saved email").selectOption(String(evidenceDoc));
    await versions.getByLabel("When they decided").fill(at(0));
    await versions.getByRole("button", { name: "Record the decision" }).click();
    await expect(versions.getByRole("status")).toHaveText("Recorded. The lead is told.");
    expect(stage(appId)).toBe("ready_to_submit");
    // the record reads in the order the process runs: registered, approved inside the agency, then the client's decision (T11 M8)
    const [order] = localQuery<{ ok: boolean }>(`select v.created_at <= v.internal_approved_at and v.internal_approved_at <= c.client_decided_at as ok
      from grant_application_versions v join grant_client_approvals c on c.version_id = v.id where v.application_id = ${appId} and c.decision = 'approved'`);
    expect(order!.ok).toBe(true);
    const decisions = versions.getByRole("list", { name: "Client decisions" });
    await expect(decisions).toContainText(/^Test data: Version 1: Approved by June Ops, Owner, on .* method signed form \(file /);
    await allTest(decisions);
    const next = opsStep(page);
    await expect(next).toContainText("Record the submission once the client has submitted it");
    await expect(next).toContainText(SUBMISSION_LINE);
    await axe(page);

    const submission = region(page, "Submission");
    await expect(submission).toContainText(SUBMISSION_LINE);
    await submission.getByLabel("When the funder accepted it, as the receipt shows").fill(at(0));
    await submission.getByLabel("The client's representative who submitted it").fill("June Ops");
    await submission.getByLabel("How it was submitted").selectOption({ label: "Grants.gov" });
    await submission.getByLabel("Confirmation number").fill("GRANT98765432");
    await submission.getByRole("button", { name: "Record the submission" }).click();
    await expect(submission.getByRole("status")).toHaveText("Recorded. The owners and admins are told. Next, record what the funder says.");
    expect(stage(appId)).toBe("submitted");
    const sent = submission.getByRole("list", { name: "Submissions" });
    await expect(sent).toContainText(/^Test data: Version 1 submitted .* ET by June Ops through Grants\.gov/);
    await expect(sent).toContainText("Confirmation number GRANT98765432");
    // ruling D-1: the grant states a day and no time, so its deadline is the end of that day in its zone; the submission is on time, and the
    // page says how the deadline was taken
    await expect(sent.getByRole("button", { name: "On time", exact: true })).toHaveAccessibleDescription(TERMS.onTime);
    await expect(sent).toContainText("The funder states no time for the deadline, so it was taken as the end of its day: 11:59:59 PM, New York (Eastern) time.");
    expect(localQuery<{ day_end: boolean; on_time: boolean }>(`select deadline_day_end as day_end, on_time from grant_submissions where application_id = ${appId}`))
      .toEqual([{ day_end: true, on_time: true }]);
    await allTest(sent);
    await expect(next).toContainText("Record the funder's decision");
    await axe(page);
  });

  test("a funder update with a follow-up, then the award with its notice and amount", async ({ page }) => {
    test.setTimeout(180_000);
    await loginWithMfa(page, admin);
    await open(page);
    const updates = region(page, "Funder updates");
    await updates.getByText("Record a funder update", { exact: true }).click();
    await updates.getByLabel("What the funder said").selectOption({ label: "More information asked for" });
    await updates.getByLabel("When", { exact: true }).fill(at(0));
    await updates.getByLabel("How", { exact: true }).selectOption({ label: "Email" });
    await updates.getByLabel("Summary in your words (optional)").fill("The funder asked for the latest bank statement (synthetic).");
    await updates.getByLabel("Follow up by (optional)").fill(`${addDays(today(), 7)}T10:00`);
    await updates.getByRole("button", { name: "Record the update" }).click();
    await expect(updates.getByRole("status")).toHaveText("Recorded. A follow-up date, when given, is now a task for the lead.");
    const list = updates.getByRole("list", { name: "Funder updates" });
    await expect(list).toContainText("More information asked for");
    await expect(list).toContainText(/Follow up by .* 10:00 AM ET/);
    await allTest(list);
    await expect(region(page, "Team and dates").getByRole("list", { name: "Milestones" })).toContainText("Funder follow-up");
    await axe(page);

    const outcome = region(page, "Outcome and closeout");
    await outcome.getByLabel("What the funder decided").selectOption({ label: "Awarded" });
    await outcome.getByLabel("Date on the notice").fill(today());
    await outcome.getByLabel("The funder's notice (the award or decline letter or email)").selectOption(String(noticeDoc));
    await outcome.getByLabel("Amount awarded, in dollars (for an award)").fill("150000");
    await outcome.getByLabel("Award number (optional)").fill("TEST-AWARD-1");
    await outcome.getByRole("button", { name: "Record the decision" }).click();
    await expect(outcome.getByRole("status")).toHaveText("Recorded. The owners, admins and the lead are told.");
    expect(stage(appId)).toBe("awarded");
    const decided = outcome.getByRole("list", { name: "Decisions" });
    await expect(decided).toContainText(/^Test data: Awarded on [A-Z][a-z]{2} \d{1,2}, \d{4}: \$150,000\.00/);
    await allTest(decided);
    await expect(opsStep(page)).toContainText("Add the reporting dates");
    await axe(page);
  });

  test("a reporting date and the closeout finish the application; nothing is next", async ({ page }) => {
    test.setTimeout(180_000);
    await loginWithMfa(page, admin);
    await open(page);
    const outcome = region(page, "Outcome and closeout");
    await outcome.getByLabel("Due date and time").fill(`${addDays(today(), 90)}T17:00`);
    await outcome.getByLabel("Who does it").selectOption({ label: adminEmail });
    await outcome.getByLabel("Note (optional)", { exact: true }).fill("Final financial report");
    await outcome.getByRole("button", { name: "Add the reporting date" }).click();
    await expect(outcome.getByRole("status")).toHaveText("Added. It is listed above and in the CRM task list.");
    const reports = outcome.getByRole("list", { name: "Reporting dates" });
    await expect(reports).toContainText(/Award report due: Final financial report.*5:00 PM ET/);
    await allTest(reports);
    await expect(opsStep(page)).toContainText("Record the closeout");
    await axe(page);

    // ruling T10-a: a closeout dates this application's keep rules only; the workspace's own need their date on Retention
    await expect(outcome).toContainText("Rules that cover the whole workspace are not dated by a closeout: set their date on the Retention page.");
    await expect(outcome.getByRole("link", { name: "Retention page" })).toHaveAttribute("href", `/clients/${clientId}/grants/retention`);
    await outcome.getByLabel("Final financial report date").fill(today());
    await outcome.getByLabel("Closeout date").fill(today());
    await outcome.getByRole("button", { name: "Record closeout" }).click();
    await expect(outcome.getByRole("status")).toHaveText("Recorded. The keep periods of this application's documents now count from these dates.");
    await expect(outcome).toContainText(/Test data: Closed out on [A-Z][a-z]{2} \d{1,2}, \d{4}/);
    await expect(region(page, "What happens next")).toContainText("Nothing is left to do: the award is closed out.");
    await expect(guide(page)).not.toContainText("Record the closeout"); // no Phase 5 step is left in the guide
    expect(localQuery<{ n: number }>(`select count(*)::int as n from grant_closeouts where application_id = ${appId} and test_data`)[0]!.n).toBe(1);
    await axe(page);
    await shots(page, "ops-journey-closed-out");
  });

  test("the platform-track application at client review shows its uploaded file as version 1, test data, approved inside the agency", async ({ page }) => {
    await loginWithMfa(page, admin);
    await open(page, `/clients/${clientId}/grants/applications/${platformAppId}`);
    const list = region(page, "Versions and client approval").getByRole("list", { name: "Versions" });
    await expect(list.getByRole("listitem", { name: "Version 1" })).toContainText("Uploaded file · platform-upload-1.pdf");
    await expect(list.getByRole("listitem", { name: "Version 1" })).toContainText("Fingerprint: daa404425b7a", { useInnerText: true });
    await allTest(list);
    await expect(region(page, "Versions and client approval").getByRole("button", { name: "Use the released package" })).toHaveCount(0); // test data is never released (GR102)
    await expect(list.getByRole("listitem", { name: "Version 1" })).toContainText("Approved inside the agency by ");
    // no lead yet, so that comes first; the client's approval is recorded here, and the agency's approval is not offered again
    await expect(opsStep(page)).toContainText("Choose a lead");
    const versions = region(page, "Versions and client approval");
    await expect(versions.locator("summary", { hasText: "Approve for the client" })).toHaveCount(0);
    await expect(versions.locator("summary", { hasText: "Record a written approval" })).toBeVisible(); // closed: not the next step yet
    await axe(page);
  });

  test("the platform track after the release: one guide, its earlier steps done, leads from the client's approval to the submission and the decision", async ({ page }) => {
    test.setTimeout(240_000);
    await loginWithMfa(page, admin);
    await open(page, `/clients/${clientId}/grants/customers/${workspaceId}/documents`);
    const approval = await upload(page);
    const notice = await upload(page);
    await open(page, `/clients/${clientId}/grants/applications/${platformAppId}`);
    // every step before Phase 5's is done, Phase 4's three among them, Phase 3's writing step gone; only the last one is open
    const before = async (title: string) => {
      await expect(opsStep(page)).toContainText(title);
      await expect(opsStep(page)).toHaveAttribute("aria-current", "step");
      const n = await steps(page).count();
      for (let i = 0; i < n - 1; i++) await expect(steps(page).nth(i)).toContainText("Done");
      for (const written of WRITING) await expect(step(page, written)).toHaveCount(1);
      await expect(guide(page)).not.toContainText("eady for writing");
      await expect(guide(page).getByRole("link")).toHaveCount(1);
    };
    await before("Choose a lead");
    const team = region(page, "Team and dates");
    await team.getByLabel("Lead", { exact: true }).selectOption({ label: adminEmail });
    await team.getByRole("button", { name: "Choose lead" }).click();
    await expect(team.getByRole("status")).toHaveText("Saved. The new lead is told.");
    await before("Get the client's written approval");
    await axe(page);
    await shots(page, "ops-journey-platform-approval");

    const versions = region(page, "Versions and client approval");
    await versions.getByLabel("The client's decision", { exact: true }).selectOption({ label: "Approved this version" });
    await versions.getByLabel("Who decided").selectOption({ label: "June Ops (synthetic)" });
    await versions.getByLabel("Their name, as they gave it").fill("June Ops");
    await versions.getByLabel("They confirmed they can approve for the company").check();
    await versions.getByLabel("How they decided").selectOption({ label: "Signed form" });
    await versions.getByLabel("The signed form or saved email").selectOption(String(approval));
    await versions.getByLabel("When they decided").fill(at(0));
    await versions.getByRole("button", { name: "Record the decision" }).click();
    await expect(versions.getByRole("status")).toHaveText("Recorded. The lead is told.");
    expect(stage(platformAppId)).toBe("ready_to_submit");
    await before("Record the submission once the client has submitted it");
    await axe(page);

    const submission = region(page, "Submission");
    await submission.getByLabel("When the funder accepted it, as the receipt shows").fill(at(0));
    await submission.getByLabel("The client's representative who submitted it").fill("June Ops");
    await submission.getByLabel("How it was submitted").selectOption({ label: "Grants.gov" });
    await submission.getByLabel("Confirmation number").fill("GRANT12345678");
    await submission.getByRole("button", { name: "Record the submission" }).click();
    await expect(submission.getByRole("status")).toContainText("Recorded.");
    expect(stage(platformAppId)).toBe("submitted");
    await before("Record the funder's decision");
    await axe(page);

    const outcome = region(page, "Outcome and closeout");
    await outcome.getByLabel("What the funder decided").selectOption({ label: "Declined" });
    await outcome.getByLabel("Date on the notice").fill(today());
    await outcome.getByLabel("The funder's notice (the award or decline letter or email)").selectOption(String(notice));
    await outcome.getByRole("button", { name: "Record the decision" }).click();
    await expect(outcome.getByRole("status")).toContainText("Recorded.");
    expect(stage(platformAppId)).toBe("declined");
    await expect(region(page, "What happens next")).toContainText("The funder declined this application.");
    await expect(guide(page).getByRole("link")).toHaveCount(0); // nothing is left to do
    await axe(page);
  });

  test("staff of another workspace of the same client account gets the house 404 for the application", async ({ page }) => {
    await loginWithMfa(page, other);
    const response = await page.goto(`/clients/${clientId}/grants/applications/${appId}`);
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1, name: "We could not find that page" })).toBeVisible();
    await expect(page.getByText(COMPANY)).toHaveCount(0);
  });
});
