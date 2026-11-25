import { type Browser, expect, type Page, test } from "@playwright/test";
import { isoToWallClock, localDate } from "@/lib/time";
import { hydrated, loginWithMfa, PAGE_LOAD_MS, PDF } from "../helpers";
import { bothWidths, EDITED, HELD, liveJourney, one, open, region, SECTION, sql } from "./live-journey";

// The full journey (Phase 5 bridges B4, B5 and B6): one live grant application from the customer to the funder's decision, every step pressed in the
// app by the person who takes it, on the rows and steps of live-journey.ts (the customer, the grant and its approved research are written as the
// database owner; the AI answers are the stand-in's). S, staff on the customer's workspace: checks the customer on the grant (Eligible), starts strategy
// work, builds the brief, records the client's confirmations and submits it; O, owner, approves it as Proceed. S takes the lead, plans the dates and the
// checklist, and starts writing. While it is being written the decision needs verification again and a fact changes (B6): eligibility first, then the
// brief, then the research. S drafts, budgets and asks for the review; O runs our own review and releases the package: it is version 1 by itself,
// approved inside the agency (B4). A fact that changes now is only a note (B6-d). S records the client's written approval of that exact version, the
// submission the client made, and the funder's award. The analytics page shows the days of finding and strategy, writing and our own review, and the
// review rounds before the release (B5). Every page passes axe at 1280 and at 390 px and never scrolls sideways; screenshots of each main screen go
// to the ledger's screens folder (git-ignored, never staged).
const live = liveJourney({
  src: "e2e-full-journey", grant: "Rural Press Grant E2E", client: "E2E Grant Full Journey", company: "Juniper Press Co (synthetic)",
  ownerEmail: "e2e-full-journey-owner@example.com", staffEmail: "e2e-full-journey-staff@example.com", check: bothWidths,
});
const NY = "America/New_York"; // the zone the forms start on: the grant states none, so its deadline day is New York's
const now = () => isoToWallClock(new Date().toISOString(), NY);
const status = (page: Page) => region(page, "Status and approval");
const stage = () => one<{ stage: string }>(`select stage from grant_applications where id = ${live.j.appId}`).stage;
// the notices under keys that start so, to one person (the suite's agency has other owners too)
const told = (key: string, email: string) => one<{ n: number }>(`select count(*)::int as n from notifications n join auth.users u on u.id = n.user_id
  where n.client_id = ${live.j.clientId} and n.engine_key like '${key}%' and u.email = '${email}'`).n;

// S uploads a file on the customer's Documents tab; its vault id
async function upload(page: Page): Promise<number> {
  await open(page, `/clients/${live.j.clientId}/grants/customers/${live.j.workspaceId}/documents`);
  const box = region(page, "Upload a document");
  await box.getByLabel("Kind of document").selectOption({ label: "Other" });
  await box.getByLabel("File", { exact: true }).setInputFiles({ name: "file.pdf", mimeType: "application/pdf", buffer: PDF });
  await box.getByRole("button", { name: "Upload" }).click();
  await expect(box.getByRole("status")).toHaveText("Saved to the vault. It is listed above.");
  return one<{ id: number }>(`select vault_document_id as id from grant_documents where workspace_id = ${live.j.workspaceId} order by id desc limit 1`).id;
}
// a cited fact changes again (a new confirmed row, as grant_fact_edit writes it), after the one live-journey.ts edits
const changeAgain = () => sql(`insert into public.grant_facts (client_id, workspace_id, field_key, claim, value, source, state, confirmed_by, confirmed_at, confirm_note, checked_on,
       valid_until, supersedes_id, created_by)
  select f.client_id, f.workspace_id, f.field_key, f.claim || ' again', f.value, 'staff_entry', 'confirmed', f.confirmed_by, now(), 'The filing again', current_date, f.valid_until,
         f.id, f.created_by
  from public.grant_facts f where f.workspace_id = ${live.j.workspaceId} and f.field_key = 'entity_type'
    and not exists (select 1 from public.grant_facts n where n.supersedes_id = f.id)`);

test.describe.serial("grant full journey", () => {
  test.beforeAll(async () => {
    test.setTimeout(300_000);
    await live.seedRows();
  });
  test.afterAll(async () => {
    await live.teardown();
  });

  test("the customer and the grant: S checks the customer, starts strategy work and builds the brief; O approves it as Proceed", async ({ page, browser }) => {
    test.setTimeout(600_000);
    await loginWithMfa(page, live.j.staff);
    const grants = `/clients/${live.j.clientId}/grants`;
    const opportunityId = one<{ id: number }>("select id from grant_opportunities where source_id = 'e2e-full-journey'").id;
    await open(page, `${grants}/customers/${live.j.workspaceId}`);
    await expect(page.getByRole("main")).toContainText("Juniper Press Co (synthetic)");
    await bothWidths(page, "full-customer");
    await open(page, `${grants}/${opportunityId}`);
    await bothWidths(page, "full-grant");
    const main = page.getByRole("main");
    await main.getByRole("button", { name: "Check eligibility" }).click();
    await expect(main.getByRole("status").filter({ hasText: "Checked Juniper Press Co (synthetic)" })).toContainText("Eligible", { timeout: PAGE_LOAD_MS });
    await region(page, "Customers checked").getByRole("link", { name: "Juniper Press Co (synthetic)" }).click();
    await expect(page).toHaveURL(/\/grants\/applications\/\d+$/, { timeout: PAGE_LOAD_MS });
    live.j.appId = Number(page.url().split("/").at(-1));
    await hydrated(page);
    await live.applicationGuide(page, "Build the strategy brief", "Build the brief", "full-application-eligible");

    await open(page, live.strategy());
    await page.getByRole("button", { name: "Start strategy research" }).click();
    await page.getByRole("dialog", { name: "Start strategy research?" }).getByRole("button", { name: "Start" }).click();
    await expect(main).toContainText("Stage: Strategy in progress", { timeout: PAGE_LOAD_MS });
    await live.work();
    await open(page, live.strategy());
    await live.buildBrief(page, "Build the strategy brief");
    await bothWidths(page, "full-strategy-ready");
    await live.confirmAndSubmit(page);
    expect(stage()).toBe("strategy_approval");
    expect(told("grant_brief_submitted:", live.j.owner.email)).toBe(1); // O is told it waits
    await live.asOwner(browser, async (owner) => {
      await live.approveProceed(owner);
      await open(owner, live.strategy());
      await expect(status(owner)).toContainText("Ready for writing");
    });
  });

  test("the writing: the lead, the dates and the checklist, then Start writing; eligibility, the brief and the research change on the way (B6)", async ({ page, browser }) => {
    test.setTimeout(900_000);
    await loginWithMfa(page, live.j.staff);
    await live.prepare(page);
    await live.startWriting(page);

    // B6-c: the decision needs verification again (as a check that can no longer decide leaves it): eligibility comes first on the three pages
    sql(`update public.grant_applications set eligibility_decision = 'needs_verification' where id = ${live.j.appId}`);
    await live.applicationGuide(page, "Check eligibility again", "Check eligibility again", "full-b6-eligibility-application");
    await open(page, live.strategy());
    await expect(status(page)).toContainText("A fact changed while the application was being written, so the decision has to be made again.");
    await expect(status(page).getByRole("link", { name: "Check eligibility again" })).toHaveAttribute("href", `${live.application()}#application-actions`);
    await expect(page.getByRole("button", { name: /^Build the/ })).toHaveCount(0); // not before eligibility
    await bothWidths(page, "full-b6-eligibility-strategy");
    await open(page, live.writing());
    await expect(live.current(page).getByRole("note")).toContainText("Check eligibility again first, then build the strategy brief again and have it approved, then take the new research.");
    await bothWidths(page, "full-b6-eligibility-writing");
    await live.current(page).getByRole("link", { name: "Check eligibility again" }).click();
    await expect(page).toHaveURL(new RegExp(`${live.application()}$`), { timeout: PAGE_LOAD_MS });
    await hydrated(page);
    await page.getByRole("button", { name: "Check eligibility again" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Checked again: Eligible." })).toBeVisible({ timeout: PAGE_LOAD_MS });
    await live.applicationGuide(page, "Build the strategy brief", "Build the brief again");

    await live.wayBack(page, browser); // then the brief, then the research (a cited fact changes too)
    await live.draft(page);
    await live.budget(page);
    await live.review(page);
    expect(one<{ edited: boolean }>(`select packet::text like '%${EDITED}%' as edited from grant_writer_inputs where application_id = ${live.j.appId} and superseded_at is null`)).toEqual({ edited: true });
    expect(SECTION.length).toBeGreaterThan(0);
  });

  test("our own review and the release: the package is version 1 by itself, approved inside the agency; a fact that changes now is only a note", async ({ page }) => {
    test.setTimeout(600_000);
    await loginWithMfa(page, live.j.owner);
    await live.internalReview(page);
    const stored = await live.release(page);
    await bothWidths(page, "full-released");
    await live.downloadPackage(page, stored);
    await live.versionOfRelease(page, "full-application-released");
    expect(one(`select version_no, source, export_ref, status, test_data from grant_application_versions where application_id = ${live.j.appId}`))
      .toEqual({ version_no: 1, source: "platform_export", export_ref: stored.id, status: "internal_approved", test_data: false });
    expect(told("gops:version_approved:", live.j.staff.email)).toBe(1); // the lead is told: next, the client's written approval
    expect(told("gops:version_ready:", live.j.owner.email)).toBe(0); // nothing waits for an approval the release gave
    await open(page, live.writing());
    await expect(live.current(page)).toContainText("Client approval and submission");
    await bothWidths(page, "full-writing-released");

    // B6-d: a fact changes after the package was made; nothing is reopened
    changeAgain();
    await live.work();
    const NOTE = "A fact changed after the client package was made. If it matters, send the writing back to drafting.";
    await live.applicationGuide(page, "Get the client's written approval", "Go to Versions and client approval");
    await expect(page.getByRole("main").getByRole("note").filter({ hasText: NOTE })).toBeVisible();
    await open(page, live.strategy());
    await expect(status(page).getByRole("note")).toContainText(NOTE);
    await expect(page.getByRole("button", { name: /^Build the|^Submit for/ })).toHaveCount(0);
    await expect(region(page, "What to do next").locator("li[aria-current='step']")).toContainText("With the client");
    await bothWidths(page, "full-b6-note-strategy");
    await open(page, live.writing());
    await expect(region(page, "Research and AI rule").getByRole("note")).toContainText(NOTE);
    await expect(page.getByText(HELD)).toHaveCount(0);
    await bothWidths(page, "full-b6-note-writing");
    expect(stage()).toBe("client_review");
    // and the customers' list names where it is
    await open(page, `/clients/${live.j.clientId}/grants/customers/${live.j.workspaceId}`);
    await expect(page.getByRole("main")).toContainText("With the client");
    await bothWidths(page, "full-customer-with-client");
  });

  test("the client's approval, the submission and the award, recorded by S; the analytics show the days and the rounds", async ({ page, browser }: { page: Page; browser: Browser }) => {
    test.setTimeout(600_000);
    // the form takes whole minutes and the client decides after the version was made (ruling T7-a): the minute after it, as grants-ops-journey waits
    const made = one<{ s: number }>(`select extract(epoch from greatest(created_at, internal_approved_at))::float8 as s from grant_application_versions where application_id = ${live.j.appId}`).s;
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, Math.ceil(made / 60) * 60_000 - Date.now() + 1_000)));
    await loginWithMfa(page, live.j.staff);
    const form = await upload(page);
    const receipt = await upload(page);
    const notice = await upload(page);
    await open(page, live.application());
    const versions = region(page, "Versions and client approval");
    await expect(versions.locator("option", { hasText: "grant-package" })).toHaveCount(0); // the package is never evidence or a hand upload
    await versions.getByLabel("The client's decision", { exact: true }).selectOption({ label: "Approved this version" });
    await versions.getByLabel("Who decided").selectOption({ label: "Ines Synthetic" });
    await versions.getByLabel("Their name, as they gave it").fill("Ines Synthetic");
    await versions.getByLabel("They confirmed they can approve for the company").check();
    await versions.getByLabel("How they decided").selectOption({ label: "Signed form" });
    await versions.getByLabel("The signed form or saved email").selectOption(String(form));
    await versions.getByLabel("When they decided").fill(now());
    await versions.getByRole("button", { name: "Record the decision" }).click();
    await expect(versions.getByRole("status")).toHaveText("Recorded. The lead is told.", { timeout: PAGE_LOAD_MS });
    expect(stage()).toBe("ready_to_submit");
    await live.applicationGuide(page, "Record the submission once the client has submitted it", "Go to Submission", "full-application-approved");
    await expect(page.getByRole("main").getByRole("note").filter({ hasText: "withdraw the version first" })).toBeVisible();

    const submission = region(page, "Submission");
    await submission.getByLabel("When the funder accepted it, as the receipt shows").fill(now());
    await submission.getByLabel("The client's representative who submitted it").fill("Ines Synthetic");
    await submission.getByLabel("How it was submitted").selectOption({ label: "Grants.gov" });
    await submission.getByLabel("Confirmation number").fill("GRANT12345678");
    await submission.getByRole("button", { name: "Record the submission" }).click();
    await expect(submission.getByRole("status")).toContainText("Recorded.", { timeout: PAGE_LOAD_MS });
    expect(stage()).toBe("submitted");
    expect(receipt).toBeGreaterThan(0);
    await live.applicationGuide(page, "Record the funder's decision", "Go to Outcome and closeout", "full-application-submitted");
    await expect(page.getByRole("main").getByRole("note").filter({ hasText: "A fact changed" })).toHaveCount(0); // nothing is shown from submitted on (B6-d)
    await open(page, live.strategy());
    await expect(page.getByRole("main")).not.toContainText("out of date");
    await open(page, live.application());

    const outcome = region(page, "Outcome and closeout");
    await outcome.getByLabel("What the funder decided").selectOption({ label: "Awarded" });
    await outcome.getByLabel("Date on the notice").fill(localDate(new Date(), NY));
    await outcome.getByLabel("The funder's notice (the award or decline letter or email)").selectOption(String(notice));
    await outcome.getByLabel("Amount awarded, in dollars (for an award)").fill("40000");
    await outcome.getByRole("button", { name: "Record the decision" }).click();
    await expect(outcome.getByRole("status")).toHaveText("Recorded. The owners, admins and the lead are told.", { timeout: PAGE_LOAD_MS });
    expect(stage()).toBe("awarded");
    await live.applicationGuide(page, "Add the reporting dates", "Go to Outcome and closeout", "full-application-awarded");
    expect(one(`select (select count(*)::int from grant_client_approvals where application_id = ${live.j.appId} and test_data) as a,
      (select count(*)::int from grant_submissions where application_id = ${live.j.appId} and not test_data) as s,
      (select amount_awarded_cents::int from grant_outcomes where application_id = ${live.j.appId}) as cents`)).toEqual({ a: 0, s: 1, cents: 4_000_000 });

    // B5: the figures, from this application's recorded rows alone (one application, all on one day)
    await live.asOwner(browser, async (owner) => {
      await open(owner, `/clients/${live.j.clientId}/grants/analytics`);
      const throughput = region(owner, "Throughput");
      for (const pair of ["Finding and strategy \\(eligibility review to drafting\\)", "Writing \\(drafting to internal review\\)", "Our own review \\(internal review to client review\\)"]) {
        await expect(throughput).toContainText(new RegExp(`${pair}:\\s*0 days \\(1 application\\)`), { useInnerText: true });
      }
      await expect(throughput).toContainText(/Review rounds before release:\s*1 round \(1 application\)/, { useInnerText: true });
      await expect(region(owner, "Actual awards")).toContainText("$40,000.00");
      await bothWidths(owner, "full-analytics");
    });
  });
});
