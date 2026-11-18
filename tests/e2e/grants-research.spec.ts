import { expect, type Page, test } from "@playwright/test";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp, superuser } from "./users";

// The Funder research page, first part (grant intelligence Phase 3 Task 16; spec §9.1, §9.2, §9.4, §15.10, §16.2, §16.3; F4). It runs on the
// grant fixture seed's research grant (scripts/seed-grants-fixtures.ts, run by global-setup.ts): test data under Assistance Listing 47.084 with
// 12 linked award records (3 under its own number, 9 under its program), its PDF attachment's knowledge item and no profile, brief or AI rule.
// This spec's owner and staff S1 join the suite's single agency; S1 is assigned to the spec's funding client. beforeAll writes, as the
// superuser with the seed's setting (test data comes only from seed scripts, GR008): a second fixture grant with two linked award records
// (too few for a pattern), and two official documents with stored text: the research grant's own AI notice and its funder's AI policy. The
// seeded journey grant (no Assistance Listing) shows the no-links words. USAspending is shown failing, then put back. S1 asks for research
// (the dialog asks for a yes; the fetch and the award sync are queued for this client) and records the grant's AI rule from its notice (a
// changed word gets GR031's words; curly marks and line breaks pasted from the document still match); the owner is told, approves it, and the
// rule is in force here and on the grant page. As the platform owner, the owner records and approves the funder's own rule on Sources.
// axe passes in every state; screenshots go to the plan's own folder (git-ignored, never staged). Cleanup deletes AI rules before the
// documents they cite (carry 4).
const ownerEmail = "e2e-grant-research-owner@example.com";
const s1Email = "e2e-grant-research-s1@example.com";
const CLIENT = "E2E Grant Research";
const GRANT = "TEST DATA: Synthetic Science Research Grant (synthetic)";
const FUNDER = "TEST DATA: Synthetic Science Foundation";
const FEW = "TEST DATA: Few Awards Grant (synthetic e2e)";
const PREFIX = "https://www.grants.gov/e2e-research";
const NOTICE = "TEST DATA: AI use notice (synthetic e2e)";
const POLICY = "TEST DATA: Funder AI policy (synthetic e2e)";
const SHORT = "TEST DATA: Short-quote notice (synthetic e2e)";
const STORE_ONLY = "TEST DATA: Store-only agreement (synthetic e2e)";
const SHORT_TEXT = "Applicants must disclose generative assistance tools in the project narrative.";
const LICENCE_WORDS = "This document's licence does not let us quote these words. Quote fewer words, or choose another document.";
const NOTICE_TEXT = "Use of AI tools. Applications that are substantially written by generative AI tools will not be accepted for the foundation's review.";
const POLICY_TEXT = "Generative AI tools may not be used to write any part of an application to the foundation.";
const SEEDED_DAY = "2026-11-02T12:00:00Z"; // the seed's award and listing dates
const HEADING_LINE = "These are public records of money awarded. They are not applications, and they do not show why an applicant was chosen or how many applied.";
const PATTERN_LINE = "Computed from the 12 award records retrieved. Award records show who was funded, not why.";
const NOT_RECORDED = "We have not recorded this funder's rule on AI-written text. Find it in the funder's documents and record it.";
const SHOTS = ".superpowers/sdd/2026-11-15-grant-intelligence-phase-3/screens";
const SOURCE_STATE = "status, status_reason, last_error_code, last_attempt_at, last_success_at";
let usaBefore: Record<string, unknown> = {};
let platformBefore: number | null = null;
let owner: Credentials;
let s1: Credentials;
let clientId = 0;
let grantId = 0;
let fewId = 0;
let noneId = 0;

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}
const research = (id: number) => `/clients/${clientId}/grants/${id}/research`;

async function shots(page: Page, name: string) {
  const style = "nextjs-portal { display: none !important; }";
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style });
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${SHOTS}/${name}-phone.png`, fullPage: true, animations: "disabled", style });
  if (size) await page.setViewportSize(size);
}

const sql = (v: unknown) => `'${JSON.stringify(v).replaceAll("'", "''")}'::jsonb`;
const idOf = (where: string) => localQuery<{ id: number }>(`select id from grant_opportunities where ${where}`)[0]!.id;
// a document of the research grant (or of its funder) with its text stored, as a fetch saves it (the service role's writer). `maxWords`: its
// licence's quote limit; `storeOnly`: the agency's own agreement lets us store its text but not quote it (fix round 1, M1)
const document = (title: string, path: string, text: string, scope: "program" | "funder", o: { maxWords?: number; storeOnly?: boolean } = {}) => `
  insert into public.grant_knowledge_items (owner_agency_id, scope, opportunity_id, funder_id, doc_type, title, source_url, licence_status, licence_basis,
                                            licence_reference, licence_scope, licence_expires_on, max_quote_words, evidence_label, data_origin, retrieved_from)
  values (${o.storeOnly ? `(select agency_id from public.clients where name = '${CLIENT}')` : "null"}, '${scope}',
          ${scope === "program" ? "(select id from public.grant_opportunities where source_id = 'fixture-research-1')" : "null"},
          ${scope === "funder" ? "(select id from public.grant_funders where funder_key = 'test:synthetic-science')" : "null"},
          '${scope === "program" ? "notice" : "policy_guide"}', '${title}', '${PREFIX}/${path}',
          ${o.storeOnly ? "'licensed', 'A test agreement', 'Kept in a test', '{store}', '2099-01-01'" : "'public_domain_us_gov', '17 U.S.C. 105; federal notice from www.grants.gov', null, null, null"},
          ${o.maxWords ?? "null"}, 'verified', 'fixture', 'https://www.grants.gov');
  perform public.grant_knowledge_version_save(${sql({
    url_fetched: `${PREFIX}/${path}`, http_status: 200, mime: "application/pdf", bytes: 100, raw_sha256: "a".repeat(64), text_hash: "b".repeat(64), text_status: "read", pages: 1,
    page_starts: [0], retrieved_from: "https://www.grants.gov", data_origin: "fixture", retrieved_at: "2026-11-03T15:00:00Z",
    sections: [{ section_no: 0, heading: "Use of AI", section_kind: "other", page_from: 1, page_to: 1, char_start: 0, char_end: text.length, section_hash: "c".repeat(64), text }],
  })} || jsonb_build_object('item_id', (select id from public.grant_knowledge_items where source_url = '${PREFIX}/${path}')));`;

async function removeAll() {
  // AI rules first: a rule cites its document (carry 4)
  superuser(`delete from public.grant_ai_use_rules where item_id in (select id from public.grant_knowledge_items where source_url like '${PREFIX}/%')`);
  superuser(`delete from public.grant_knowledge_items where source_url like '${PREFIX}/%'`);
  superuser(`delete from public.grant_jobs where client_id in (select id from public.clients where name = '${CLIENT}')`);
  superuser("delete from public.grant_opportunities where source_id = 'e2e-research-few'");
  superuser("delete from public.grant_awards where source_id like 'e2e-research-few-%'");
  await deleteClientsNamed(CLIENT);
}

test.describe.serial("grant funder research", () => {
  test.beforeAll(async () => {
    await removeAll(); // left by an interrupted run
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
    s1 = await signedUp(s1Email, { role: "staff", clientIds: [clientId] });
    usaBefore = localQuery<Record<string, unknown>>(`select ${SOURCE_STATE} from grant_sources where key = 'usaspending'`)[0] ?? {};
    platformBefore = localQuery<{ own_agency_id: number | null }>("select own_agency_id from private.platform_settings")[0]?.own_agency_id ?? null;
    superuser("update private.platform_settings set own_agency_id = null"); // not the platform owner until the last test
    const award = (n: number, detail: boolean) => detail
      ? { source_id: `e2e-research-few-${n}`, detail: true, opportunity_number: "E2E-FEW-1", recipient_classes: ["small_business"] }
      : { source_id: `e2e-research-few-${n}`, award_number: `E2E-FEW-AWD-${n}`, awarding_agency: "E2E research other agency", assistance_listings: ["47.084"],
          recipient_name: `TEST DATA: Few recipient ${n}`, recipient_state: "TX", title: `TEST DATA: Few project ${n}`, amount_obligated_cents: n * 1_000_000,
          fiscal_year: 2025, award_type: "04", official_url: `https://example.org/test-data/awards/e2e-research-few-${n}`, data_origin: "fixture", retrieved_from: "tests/e2e" };
    superuser(`do $$ begin perform set_config('app.grants_seed', 'on', true);
      perform public.grant_award_upsert(${sql(award(1, false))}); perform public.grant_award_upsert(${sql(award(1, true))});
      perform public.grant_award_upsert(${sql(award(2, false))}); perform public.grant_award_upsert(${sql(award(2, true))});
      perform public.grant_opportunity_upsert(${sql({
        source_key: "grants_gov", source_id: "e2e-research-few", record_type: "opportunity", data_origin: "fixture", retrieved_from: "tests/e2e", title: FEW,
        funder_name: "TEST DATA: Few Awards Office", opportunity_number: "E2E-FEW-1", official_url: "https://example.org/test-data/grants/e2e-research-few",
        source_status: "posted", close_date: "2029-06-29", instruments: ["grant"], detail: true,
      })});
      ${document(NOTICE, "ai-notice.pdf", NOTICE_TEXT, "program")}
      ${document(POLICY, "funder-policy.pdf", POLICY_TEXT, "funder")}
      ${document(SHORT, "short-notice.pdf", SHORT_TEXT, "program", { maxWords: 6 })}
      ${document(STORE_ONLY, "store-only.pdf", NOTICE_TEXT, "program", { storeOnly: true })}
    end $$`);
    grantId = idOf("source_id = 'fixture-research-1'");
    fewId = idOf("source_id = 'e2e-research-few'");
    noneId = idOf("source_id = 'fixture-grant-1'");
  });
  test.afterAll(async () => {
    superuser(`update grant_sources s set (${SOURCE_STATE}) = (select ${SOURCE_STATE} from jsonb_populate_record(null::grant_sources, ${sql(usaBefore)}))
               where s.key = 'usaspending'`);
    superuser(`update grant_award_listings set detail_done_at = '${SEEDED_DAY}' where listing = '47.084' and data_origin = 'fixture'`);
    superuser(`update private.platform_settings set own_agency_id = ${platformBefore ?? "null"}`);
    await removeAll();
    for (const email of [s1Email, ownerEmail]) await deleteUserByEmail(email);
  });

  test("an owner opens Funder research from the grant page: its award records, their patterns and limits, and no AI rule yet", async ({ page }) => {
    test.setTimeout(120_000); // screenshots at two widths
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/grants/${grantId}`);
    await page.getByRole("link", { name: "Funder research" }).click();
    await expect(page).toHaveURL(new RegExp(`${research(grantId)}$`));
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Funder research");
    await expect(page.locator("[data-slot=empty-state]")).toHaveText("No research yet. Start strategy research on an application, or choose Research this funder.", { useInnerText: true });
    await expect(page.getByRole("note").filter({ hasText: "Test data: not a real funding opportunity." })).toBeVisible(); // F4
    await expect(page.getByRole("button", { name: "Research this funder" })).toBeVisible(); // the one primary action

    const awards = page.getByRole("region", { name: "Award records" });
    await expect(awards).toContainText(HEADING_LINE);
    await expect(awards).toContainText("Award numbers as of Nov 2, 2026");
    const exact = awards.getByRole("region", { name: "Awards under this funding notice" });
    const program = awards.getByRole("region", { name: "Awards under the same program (Assistance Listing 47.084). They may come from other rounds or other notices." });
    await expect(exact.getByRole("listitem")).toHaveCount(3);
    await expect(program.getByRole("listitem")).toHaveCount(9);
    for (const row of await awards.getByRole("region", { name: /^Awards under/ }).getByRole("listitem").all()) {
      await expect(row).toContainText(/Source: test data/); // F4: a fixture record never names a real source
      await expect(row).toContainText("Retrieved Nov 2, 2026");
      await expect(row.getByRole("link", { name: /^Award record/ })).toHaveAttribute("href", /^https:\/\/example\.org\/test-data\/awards\/fixture-award-\d{2}$/);
    }
    const patterns = awards.getByRole("list", { name: "Patterns in these records" }).getByRole("listitem");
    expect(await patterns.count()).toBeGreaterThan(3);
    for (const p of await patterns.all()) await expect(p).toContainText(PATTERN_LINE);
    await expect(patterns.filter({ hasText: "a small business" })).toContainText(
      "In the 12 award records retrieved (Assistance Listing 47.084, fiscal years 2023 to 2026), 4 had a recipient recorded as a small business. 3 records had no recipient type.",
    );
    await expect(awards.getByRole("heading", { name: "What award records cannot tell us" })).toBeVisible();
    await expect(awards).toContainText("They hold no application text, no reviewer scores or comments, no count of applicants");
    await expect(awards).toContainText("Typical award size from SAM.gov: unavailable, key not set");
    await expect(awards.getByRole("link", { name: "Setup on the Sources page" })).toHaveAttribute("href", `/clients/${clientId}/grants/sources#source-sam_listings`);

    const rule = page.getByRole("region", { name: "Rule on AI-written text" });
    await expect(rule).toContainText(NOT_RECORDED);
    await expect(rule.locator("summary", { hasText: "Record this funder's AI rule" })).toBeVisible();

    const sources = page.getByRole("region", { name: "Sources read" });
    await expect(sources.getByRole("listitem", { name: "TEST DATA: Program solicitation" })).toContainText("Not fetched yet");
    await expect(sources.getByRole("listitem", { name: NOTICE })).toContainText("Retrieved Nov 3, 2026");

    const text = (await page.locator("main").innerText()).toLowerCase();
    for (const word of ["winning", "winners", "successful proposal"]) expect(text).not.toContain(word);
    expect(text).not.toContain("%");
    expect(text).not.toMatch(/\bpercent\b/);
    await axe(page);
    await shots(page, "research");
  });

  test("a grant with two linked award records is too few for a pattern; one with none says why", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, research(fewId));
    const awards = page.getByRole("region", { name: "Award records" });
    await expect(awards).toContainText("Too few award records to describe a pattern (2 found)");
    await expect(awards.getByRole("region", { name: "Awards under this funding notice" }).getByRole("listitem")).toHaveCount(2);
    await expect(awards.getByRole("list", { name: "Patterns in these records" })).toHaveCount(0);
    await axe(page);

    await open(page, research(noneId));
    await expect(page.getByRole("region", { name: "Award records" })).toContainText(
      "No award records are linked to this grant. This grant has no Assistance Listing, or its sources hold no awards under it.",
    );
    await expect(page.getByRole("region", { name: "Award records" }).getByRole("heading", { name: "What award records cannot tell us" })).toBeVisible();
    await axe(page);
  });

  test("while USAspending fails, the page says since when to owners and staff alike, and the stored award records stay", async ({ page }) => {
    superuser("update grant_sources set status = 'failing', status_reason = null, last_error_code = 'http_503', last_success_at = '2026-11-10T17:00:00Z' where key = 'usaspending'");
    try {
      await loginWithMfa(page, owner);
      await open(page, research(grantId));
      const awards = page.getByRole("region", { name: "Award records" });
      await expect(awards.getByRole("note").filter({ hasText: "could not be refreshed" })).toHaveText("Award records from USAspending could not be refreshed since Nov 10, 2026.");
      await expect(awards.getByRole("region", { name: /^Awards under/ }).getByRole("listitem")).toHaveCount(12);
      await axe(page);
      // fix round 1 (M2): staff read it too, through grant_source_state (its state and last success only)
      await loginWithMfa(page, s1);
      await open(page, research(grantId));
      await expect(page.getByRole("region", { name: "Award records" }).getByRole("note").filter({ hasText: "could not be refreshed" }))
        .toHaveText("Award records from USAspending could not be refreshed since Nov 10, 2026.");
    } finally {
      superuser(`update grant_sources s set (${SOURCE_STATE}) = (select ${SOURCE_STATE} from jsonb_populate_record(null::grant_sources, ${sql(usaBefore)}))
                 where s.key = 'usaspending'`);
    }
  });

  test("staff ask for research: the dialog asks for a yes, and starting queues the documents' fetch and the award sync for this client", async ({ page }) => {
    // the listing was read long ago, so its award sync is due (AWARD_REFRESH_DAYS)
    superuser("update grant_award_listings set detail_done_at = now() - interval '40 days' where listing = '47.084' and data_origin = 'fixture'");
    const jobs = () => localQuery<{ kind: string; payload: Record<string, unknown> }>(
      `select kind, payload from grant_jobs where client_id = ${clientId} order by kind`);
    await loginWithMfa(page, s1);
    await open(page, research(grantId));
    await page.getByRole("button", { name: "Research this funder" }).click();
    const dialog = page.getByRole("dialog", { name: "Research this funder?" });
    await expect(dialog).toContainText("This will use part of this month's AI allowance. Continue?");
    await expect(dialog).not.toContainText("$"); // staff see no figure (spec §6.7)
    await axe(page);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    expect(jobs()).toEqual([]);

    await page.getByRole("button", { name: "Research this funder" }).click();
    await dialog.getByRole("button", { name: "Start research" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Research started" })).toHaveText(
      "Research started. The grant's documents are being fetched and the award records of 1 Assistance Listing are being read; this page shows them as they arrive.",
    );
    expect(jobs()).toEqual([
      { kind: "fetch_official_document", payload: { opportunity_id: grantId, requested_by: expect.any(String) } }, // the person who asked (Task 23 fix round 1)
      { kind: "sync_awards", payload: { listing: "47.084", phase: "list", n: 0 } },
    ]);
    // fix round 1 (M7): gone at once, so no other spec's worker run takes them (USAspending's address here is a port where nothing listens)
    superuser(`delete from public.grant_jobs where client_id = ${clientId}`);
    await axe(page);
    superuser(`update grant_award_listings set detail_done_at = '${SEEDED_DAY}' where listing = '47.084' and data_origin = 'fixture'`);
  });

  test("staff record the grant's AI rule from its notice; the owner is told, approves it, and it is in force here and on the grant page", async ({ browser }) => {
    test.setTimeout(150_000); // two people, screenshots at two widths
    const staffContext = await browser.newContext(); // axe needs a page of its own context
    const staff = await staffContext.newPage();
    await loginWithMfa(staff, s1);
    await open(staff, research(grantId));
    const panel = staff.getByRole("region", { name: "Rule on AI-written text" });
    await panel.locator("summary", { hasText: "Record this funder's AI rule" }).click();
    const form = panel.getByRole("form", { name: "Record this funder's AI rule" });
    const documents = form.getByRole("combobox", { name: "The official document that says it" });
    await expect(documents.getByRole("option", { name: STORE_ONLY })).toHaveCount(0); // fix round 1 (M1): its licence forbids quoting, so it is not offered
    const quote = form.getByRole("textbox", { name: "The sentence that says it" });
    // a quote over the document's 6-word limit: our own words on the quote field, never "no recorded licence" (M1)
    await documents.selectOption({ label: SHORT });
    await form.getByRole("radio", { name: /^Allowed, with disclosure/ }).check();
    await quote.fill(SHORT_TEXT);
    await form.getByRole("button", { name: "Record the rule" }).click();
    await expect(form.getByText(LICENCE_WORDS)).toBeVisible();
    await documents.selectOption({ label: NOTICE });
    await form.getByRole("radio", { name: /^No substantial AI-written text/ }).check();
    await quote.fill("Applications that are substantially written by generative AI tools will not be accepted for the foundation's final review.");
    await axe(staff);
    await form.getByRole("button", { name: "Record the rule" }).click();
    await expect(form.getByText("These words were not found in the official document. Copy the sentence exactly as it is written.")).toBeVisible(); // a changed word: GR031
    // copied from the document: a curly apostrophe and a line break (normalized as the stored text was, carry 2)
    await quote.fill("Applications that are substantially written by generative AI tools\nwill not be accepted for the foundation’s review.");
    await form.getByRole("button", { name: "Record the rule" }).click();
    await expect(panel.getByRole("status").filter({ hasText: "Recorded" })).toHaveText("Recorded. It waits for an owner's or admin's approval.");
    const waiting = panel.getByRole("list", { name: "Waiting for approval" }).getByRole("listitem");
    await expect(waiting).toHaveCount(1);
    await expect(waiting).toContainText("No substantial AI-written text");
    await expect(waiting).toContainText("Applications that are substantially written by generative AI tools will not be accepted for the foundation's review.");
    await expect(waiting.getByRole("button", { name: /^Approve/ })).toHaveCount(0); // staff do not approve
    await expect(panel).toContainText(NOT_RECORDED); // not in force until approved
    await axe(staff);
    expect(localQuery<{ n: number }>(`select count(*)::int as n from notifications n join auth.users u on u.id = n.user_id
      where u.email = '${ownerEmail}' and n.text = 'An AI rule is waiting for approval: ${GRANT}.' and n.link like '/clients/%/grants/${grantId}/research'`)[0]!.n).toBe(1); // under the agency's first funding client the owner reaches (grant_agency_client)
    await staffContext.close();

    const ownerContext = await browser.newContext();
    const page = await ownerContext.newPage();
    await loginWithMfa(page, owner);
    await open(page, research(grantId));
    const ownerPanel = page.getByRole("region", { name: "Rule on AI-written text" });
    await ownerPanel.getByRole("button", { name: "Approve the rule: No substantial AI-written text" }).click();
    await expect(ownerPanel.getByRole("list", { name: "In force" }).getByRole("listitem")).toContainText("No substantial AI-written text");
    await expect(ownerPanel).not.toContainText(NOT_RECORDED);
    await expect(ownerPanel).toContainText("We help with strategy, outlines and review only; sections are not drafted.");
    await expect(ownerPanel.getByRole("list", { name: "Waiting for approval" })).toHaveCount(0);
    await axe(page);
    await shots(page, "research-rule");
    await open(page, `/clients/${clientId}/grants/${grantId}`);
    await expect(page.getByText("Rule on AI-written text: No substantial AI-written text")).toBeVisible(); // spec §15.10: it shows on the grant page
    await ownerContext.close();
  });

  test("the platform owner records and approves the funder's own AI rule on Sources, and it binds the grant", async ({ page }) => {
    superuser(`update private.platform_settings set own_agency_id = (select agency_id from clients where id = ${clientId})`);
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/grants/sources`);
    const section = page.getByRole("region", { name: "Funders' AI rules" });
    await expect(section).toContainText("No funder's rule on AI-written text is recorded yet.");
    await section.locator("summary", { hasText: "Record a funder's AI rule" }).click();
    const form = section.getByRole("form", { name: "Record a funder's AI rule" });
    const funder = form.getByRole("combobox", { name: "Funder" });
    await funder.selectOption({ label: FUNDER });
    await form.getByRole("combobox", { name: "The official document that says it" }).selectOption({ label: POLICY });
    await form.getByRole("radio", { name: /^Allowed The funder/ }).check();
    // fix round 1 (M6): another funder is another set of documents, so the chosen rule is cleared
    await funder.selectOption({ index: (await funder.getByRole("option").allTextContents()).findIndex((n) => n !== FUNDER) });
    await funder.selectOption({ label: FUNDER });
    await expect(form.getByRole("radio", { checked: true })).toHaveCount(0);
    await form.getByRole("radio", { name: /^AI-written text not accepted/ }).check();
    await form.getByRole("textbox", { name: "The sentence that says it" }).fill(POLICY_TEXT);
    await axe(page);
    await form.getByRole("button", { name: "Record the rule" }).click();
    await expect(section.getByRole("status").filter({ hasText: "Recorded" })).toHaveText("Recorded. It waits for the platform owner's approval.");
    await section.getByRole("button", { name: "Approve the rule: AI-written text not accepted" }).click();
    await expect(section.getByRole("list", { name: "In force" }).getByRole("listitem").filter({ hasText: FUNDER })).toContainText("AI-written text not accepted");
    await axe(page);
    await shots(page, "sources-ai-rules");

    await open(page, research(grantId));
    const panel = page.getByRole("region", { name: "Rule on AI-written text" });
    await expect(panel).toContainText("In force for this grant: AI-written text not accepted"); // the strictest, from the funder's own rule
    await expect(panel.getByRole("list", { name: "In force" }).getByRole("listitem")).toHaveCount(2);
    await axe(page);
  });
});
