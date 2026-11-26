import { readFileSync } from "node:fs";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { type AnthropicMock, startAnthropicMock } from "../integration/mocks/anthropic";
import { ANTHROPIC_MOCK_PORT } from "./app-url";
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
// Task 26 (spec §8.2, §8.3, §15.1, §15.2, §16.2, §16.3; task-26-carries.md): the research is built through the grant worker against the
// Claude stand-in (carry 1), whose answers are the hand-written fixture tests/fixtures/grants/ai/e2e-research-answers.json for the seed's NOFO
// (8 sections). The earlier tests keep their fetches clientless or delete their jobs at once; the profile tests first remove the AI rules and
// the spec's own notices from the research grant, so its research reads the NOFO alone. At the monthly AI limit the first batch stops (the page
// says so, with the next step for owners and admins only); with the limit back, the first batch of 6 is read and sections G and H give no
// answer; Try again reads them. Staff remove a statement with why, add a missed one from the document's own words, tick the licence and save;
// the Review page lists it; the owner approves, the grant page says so and one eligibility rule is drafted as pending (Task 26b decides it).
// Newer award records offer Refresh analysis. The few-awards grant's AI notice, read through the worker from an extract job queued for it,
// offers its AI sentence filled in, then shows a document past its freshness window and a quote its stored text no longer holds. The Sources
// page's AI cost by workflow is for owners and admins (carry 10). Cleanup deletes the drafted rules, the research and its cache rows before
// the documents and the client.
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
const LICENCE_WORDS = "This document's license does not let us quote these words. Quote fewer words, or choose another document.";
const NOTICE_TEXT = "Use of AI tools. Applications that are substantially written by generative AI tools will not be accepted for the foundation's review.";
const POLICY_TEXT = "Generative AI tools may not be used to write any part of an application to the foundation.";
const SEEDED_DAY = "2026-11-02T12:00:00Z"; // the seed's award and listing dates
const HEADING_LINE = "These are public records of money awarded. They are not applications, and they do not show why an applicant was chosen or how many applied.";
const PATTERN_LINE = "Computed from the 12 award records retrieved. Award records show who was funded, not why.";
const NOT_RECORDED = "We have not recorded this funder's rule on AI-written text. Find it in the funder's documents and record it.";
const SHOTS = ".superpowers/sdd/2026-11-15-grant-intelligence-phase-3/screens";
const ATTACHMENT = "https://www.grants.gov/test-data/grants/fixture-research-1/solicitation.pdf"; // the seed's NOFO (global-setup.ts serves it)
const NOFO = "TEST DATA: Program solicitation";
const BUDGET = "TEST DATA: Budget form (synthetic e2e)"; // never fetched: its last try was a 404
const FEW_NOTICE = "TEST DATA: Few AI notice (synthetic e2e)";
const FEW_TEXT = "Applicants may use generative AI tools to prepare an application if they disclose that use in the project narrative.";
const NEW_AWARD = "e2e-research-new-1";
const ANSWERS = JSON.parse(readFileSync("tests/fixtures/grants/ai/e2e-research-answers.json", "utf8")) as {
  extract: Record<string, unknown[]>;
  infer: { claim_type: string; part: string; text: string; builds_on: string; confidence: string }[];
  unclear: string[]; // the claims the support check answers unclear (fix round 1, I-5)
};
const PARTIAL_BUDGET = "No budget rules found in the sections read so far (6 of 8)."; // Task 28c (M-10): the line names its part, so no label heads it
// Task 28b (the 27a carry): Section E's only criterion was dropped by the checks, so its part is not confirmed, never "publishes no"
const NOT_CONFIRMED_CRITERIA = "Could not confirm scoring criteria from the documents read. Check the official documents.";
const REMOVED_3 = "3 statements were removed because they could not be traced to a source.";
const SECTION_FAILED = "Could not read this section. Try again, or add the items by hand.";
let claude: AnthropicMock;
const failing = new Set<string>(); // the section headings the stand-in answers with no usable answer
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
// `grant`: another grant's own document (its source id); `hash`: its section's hash (the extract answers are cached by it)
const document = (title: string, path: string, text: string, scope: "program" | "funder", o: { maxWords?: number; storeOnly?: boolean; grant?: string; hash?: string } = {}) => `
  insert into public.grant_knowledge_items (owner_agency_id, scope, opportunity_id, funder_id, doc_type, title, source_url, licence_status, licence_basis,
                                            licence_reference, licence_scope, licence_expires_on, max_quote_words, evidence_label, data_origin, retrieved_from)
  values (${o.storeOnly ? `(select agency_id from public.clients where name = '${CLIENT}')` : "null"}, '${scope}',
          ${scope === "program" ? `(select id from public.grant_opportunities where source_id = '${o.grant ?? "fixture-research-1"}')` : "null"},
          ${scope === "funder" ? "(select id from public.grant_funders where funder_key = 'test:synthetic-science')" : "null"},
          '${scope === "program" ? "notice" : "policy_guide"}', '${title}', '${PREFIX}/${path}',
          ${o.storeOnly ? "'licensed', 'A test agreement', 'Kept in a test', '{store}', '2099-01-01'" : "'public_domain_us_gov', '17 U.S.C. 105; federal notice from www.grants.gov', null, null, null"},
          ${o.maxWords ?? "null"}, 'verified', 'fixture', 'https://www.grants.gov');
  perform public.grant_knowledge_version_save(${sql({
    url_fetched: `${PREFIX}/${path}`, http_status: 200, mime: "application/pdf", bytes: 100, raw_sha256: "a".repeat(64), text_hash: "b".repeat(64), text_status: "read", pages: 1,
    page_starts: [0], retrieved_from: "https://www.grants.gov", data_origin: "fixture", retrieved_at: "2026-11-03T15:00:00Z",
    sections: [{ section_no: 0, heading: "Use of AI", section_kind: "other", page_from: 1, page_to: 1, char_start: 0, char_end: text.length, section_hash: o.hash ?? "c".repeat(64), text }],
  })} || jsonb_build_object('item_id', (select id from public.grant_knowledge_items where source_url = '${PREFIX}/${path}')));`;

// ---------------------------------------------------------------- Task 26: the Claude stand-in and the grant worker

type Body = { messages?: { content?: unknown }[] };
const contentOf = (body: Record<string, unknown>) => String((body as Body).messages?.[0]?.content ?? "");
const message = (body: Record<string, unknown>, text: string) => ({
  status: 200,
  body: { id: "msg_t26", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text }], stop_reason: "end_turn", stop_sequence: null,
          usage: { input_tokens: 2_000, output_tokens: 300 } },
});
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// The fixture's answer to each step, by what the request holds: the analysis (each item on the statement or pattern its words name, by the
// id the request gives it; an item on nothing the request holds is left out), the support check (yes for each claim), or a section's extract
// answer by its heading (a heading in `failing` gets words that are no answer at all)
function answer(body: Record<string, unknown>) {
  const content = contentOf(body);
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
  if (heading && failing.has(heading)) return message(body, "This section could not be read.");
  return message(body, JSON.stringify({ items: heading ? ANSWERS.extract[heading] : [] }));
}

// The grant worker, run until none of this client's jobs waits (a job that queued itself for later is made due at once)
async function work(page: Page) {
  await expect.poll(async () => {
    const worked = await page.request.post("/api/grants/worker", { headers: { Authorization: `Bearer ${process.env.WORKER_SECRET}` } });
    expect(worked.status()).toBe(200);
    superuser(`update public.grant_jobs set run_after = now() where client_id = ${clientId} and status = 'queued' and run_after > now()`);
    return localQuery<{ n: number }>(`select count(*)::int as n from grant_jobs where client_id = ${clientId} and status in ('queued', 'running')`)[0]!.n;
  }, { timeout: 150_000, intervals: [500, 1_000, 2_000] }).toBe(0);
}
// this client account's AI spend this month, in microcents (its limit is $20.00)
const usage = (microcents: number) =>
  superuser(`insert into public.ai_usage (client_id, month, cost_microcents, calls) values (${clientId}, private.usage_month(${clientId}), ${microcents}, 1)
             on conflict (client_id, month) do update set cost_microcents = ${microcents}`);
// "Research this funder", then the yes in its dialog; the award syncs it may queue are dropped (USAspending's address here is a port where nothing listens)
async function startResearch(page: Page) {
  await page.getByRole("button", { name: "Research this funder" }).click();
  await page.getByRole("dialog", { name: "Research this funder?" }).getByRole("button", { name: "Start research" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Research started" })).toBeVisible();
  superuser(`delete from public.grant_jobs where client_id = ${clientId} and kind = 'sync_awards'`);
}
async function signIn(browser: Browser, who: Credentials): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await loginWithMfa(page, who);
  return page;
}

const GRANTS = "(select id from public.grant_opportunities where source_id in ('fixture-research-1', 'e2e-research-few'))";
async function removeAll() {
  // Task 26: the drafted rules, then the research (its statements cite the documents' sections), then the answers this client paid for (the
  // cache is keyed by section text, so a second run would read them for nothing), before the client and its runs go
  superuser(`delete from public.grant_requirements where origin = 'document_extract' and opportunity_id in ${GRANTS}`);
  superuser(`delete from public.grant_funder_profiles where opportunity_id in ${GRANTS}`);
  superuser(`delete from public.grant_research_cache where research_run_id in (select r.id from public.grant_research_runs r join public.clients c on c.id = r.client_id
             where c.name = '${CLIENT}')`);
  // AI rules first: a rule cites its document (carry 4)
  superuser(`delete from public.grant_ai_use_rules where item_id in (select id from public.grant_knowledge_items where source_url like '${PREFIX}/%')`);
  superuser(`delete from public.grant_knowledge_items where source_url like '${PREFIX}/%'`);
  // the seed's NOFO as the seed left it: not fetched; and the grant's official page the fetch registered
  superuser(`delete from public.grant_ai_use_rules where opportunity_id in ${GRANTS}`);
  superuser(`update public.grant_knowledge_items set current_version_id = null, last_checked_at = null, last_check_code = null where source_url = '${ATTACHMENT}'`);
  superuser(`delete from public.grant_knowledge_versions where item_id = (select id from public.grant_knowledge_items where source_url = '${ATTACHMENT}')`);
  superuser(`delete from public.grant_knowledge_items where opportunity_id in ${GRANTS} and source_url <> '${ATTACHMENT}'`);
  superuser(`delete from public.grant_awards where source_id = '${NEW_AWARD}'`);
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
      ${document(FEW_NOTICE, "few-ai-notice.pdf", FEW_TEXT, "program", { grant: "e2e-research-few", hash: "d".repeat(64) })}
      insert into public.grant_knowledge_items (scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label, data_origin, retrieved_from)
      values ('program', (select id from public.grant_opportunities where source_id = 'fixture-research-1'), 'form_instructions', '${BUDGET}', '${PREFIX}/budget-form.pdf',
              'public_domain_us_gov', '17 U.S.C. 105; federal notice from www.grants.gov', 'verified', 'fixture', 'https://www.grants.gov');
      perform public.grant_knowledge_item_checked((select id from public.grant_knowledge_items where source_url = '${PREFIX}/budget-form.pdf'), 'http_404');
    end $$`);
    grantId = idOf("source_id = 'fixture-research-1'");
    fewId = idOf("source_id = 'e2e-research-few'");
    noneId = idOf("source_id = 'fixture-grant-1'");
    claude = await startAnthropicMock({ port: ANTHROPIC_MOCK_PORT });
    claude.reply = answer;
  });
  test.afterAll(async () => {
    await claude?.close();
    superuser(`update grant_sources s set (${SOURCE_STATE}) = (select ${SOURCE_STATE} from jsonb_populate_record(null::grant_sources, ${sql(usaBefore)}))
               where s.key = 'usaspending'`);
    superuser(`update grant_award_listings set detail_done_at = '${SEEDED_DAY}' where listing = '47.084' and data_origin = 'fixture'`);
    superuser(`update public.grant_awards set retrieved_at = '${SEEDED_DAY}' where source_id like 'fixture-award-%' and data_origin = 'fixture'`);
    superuser(`update private.platform_settings set own_agency_id = ${platformBefore ?? "null"}`);
    await removeAll();
    for (const email of [s1Email, ownerEmail]) await deleteUserByEmail(email);
  });

  test("an owner opens Funder research from the grant page: its award records, their patterns and limits, and no AI rule yet", async ({ page }) => {
    test.setTimeout(120_000); // screenshots at two widths
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/grants/${grantId}`);
    await expect(page.getByText("Funder research: none yet. Start it on Funder research.")).toBeVisible(); // Task 28c (M-10): not "not reviewed yet"
    await page.getByRole("link", { name: "Funder research" }).click();
    await expect(page).toHaveURL(new RegExp(`${research(grantId)}$`));
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Funder research");
    // Task 26 carry 2: award records are research already, so "No research yet." is not shown; the status says the one next step
    await expect(page.locator("[data-slot=empty-state]")).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Research status" })).toContainText("Next: choose Research this funder to read this grant's official documents.");
    await expect(page.getByRole("region", { name: "What the funder published" })).toHaveCount(0);
    await expect(page.getByRole("note").filter({ hasText: "Test data: not a real funding opportunity." })).toBeVisible(); // F4
    await expect(page.getByRole("button", { name: "Research this funder" })).toBeVisible(); // the one primary action
    // carry 6: an owner's yes is asked with the most the next batch may cost, in dollars; Cancel queues nothing
    await page.getByRole("button", { name: "Research this funder" }).click();
    const dialog = page.getByRole("dialog", { name: "Research this funder?" });
    await expect(dialog).toContainText(/Up to \$\d[\d,]*\.\d\d to read the documents as we last stored them\. If the funder has changed a document, reading the new version costs more\. The monthly limit is checked before every step\. A step that gets no answer is retried at most twice\./);
    await axe(page);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    expect(localQuery<{ n: number }>(`select count(*)::int as n from grant_jobs where client_id = ${clientId}`)[0]!.n).toBe(0);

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
    // FR-3 (L32): the set of records is said once above the patterns, and what they show once under them
    await expect(awards.getByText("In the 12 award records retrieved (Assistance Listing 47.084, fiscal years 2023 to 2026):", { exact: true })).toHaveCount(1);
    await expect(awards.getByText(PATTERN_LINE, { exact: true })).toHaveCount(1);
    await expect(patterns.filter({ hasText: "a small business" })).toHaveText("4 had a recipient recorded as a small business. 3 records had no recipient type.");
    await expect(awards.getByRole("heading", { name: "What award records cannot tell us" })).toBeVisible();
    await expect(awards).toContainText("They hold no application text, no reviewer scores or comments, no count of applicants");
    await expect(awards).toContainText("Typical award size is not available yet: SAM.gov is not connected."); // FR-3 (L33)
    await expect(awards.getByRole("link", { name: "Setup on the Sources page" })).toHaveAttribute("href", `/clients/${clientId}/grants/sources#source-sam_listings-heading`); // fix round 5 (Known 1): the card's own anchor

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
    // carry 2: no research version and no award record: nothing is built yet
    await expect(page.locator("[data-slot=empty-state]")).toHaveText("No research yet. Start strategy research on an application, or choose Research this funder.", { useInnerText: true });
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

  // Task 42d fix round 1 (M-4): a rule the daily run marked because its source's licence ended keeps that story after the term is moved later,
  // as the owners were told ("An AI rule needs checking: its source document's license has ended."); it never reads as a changed document
  test("a rule marked because its license ended still says so after the term is moved later", async ({ page }) => {
    const item = `(select id from public.grant_knowledge_items where source_url = '${PREFIX}/ai-notice.pdf')`;
    // the term moved later first, then the rule as the daily run left it: marked, with its reason (the run had stopped storing the text)
    superuser(`update public.grant_knowledge_items set licence_expires_on = current_date + 365 where id = ${item}`);
    superuser(`insert into public.grant_ai_use_rules (opportunity_id, owner_agency_id, rule, section_id, quote, source_url, item_id, recorded_by, approved_by, approved_at,
                                                    source_changed_at, source_changed_reason)
      select ${grantId}, c.agency_id, 'allowed', s.id, 'Applications that are substantially written by generative AI tools will not be accepted', '${PREFIX}/ai-notice.pdf',
             s.item_id, u.id, u.id, now(), now(), 'licence_ended'
      from public.clients c, public.grant_knowledge_sections s, auth.users u where c.id = ${clientId} and s.item_id = ${item} and u.email = '${ownerEmail}' limit 1`);
    try {
      await loginWithMfa(page, owner);
      await open(page, research(grantId));
      const rule = page.getByRole("region", { name: "Rule on AI-written text" }).getByRole("list", { name: "In force" }).getByRole("listitem")
        .filter({ hasText: "Recorded as Allowed" });
      await expect(rule).toContainText("Recorded as Allowed. Needs checking: its source document's license has ended");
      await expect(rule).not.toContainText("its source document changed");
      await axe(page);
    } finally {
      superuser(`delete from public.grant_ai_use_rules where opportunity_id = ${grantId} and rule = 'allowed'`);
      superuser(`update public.grant_knowledge_items set licence_expires_on = null where id = ${item}`);
    }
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

  // ---------------------------------------------------------------- Task 26

  test("an owner replaces the grant's AI rule from its notice; the new rule is in force and the other owners and admins are told (carry 8)", async ({ page }) => {
    const since = localQuery<{ now: string }>("select now()::text as now")[0]!.now; // the suite's owner keeps notices of earlier runs
    await loginWithMfa(page, owner);
    await open(page, research(grantId));
    const panel = page.getByRole("region", { name: "Rule on AI-written text" });
    const inForce = panel.getByRole("list", { name: "In force" }).getByRole("listitem").filter({ hasText: "Recorded by your agency for this grant" });
    await inForce.locator("summary", { hasText: "Replace this rule" }).click();
    const form = inForce.getByRole("form", { name: "Replace the rule: No substantial AI-written text" });
    await form.getByRole("combobox", { name: "The official document that says it" }).selectOption({ label: NOTICE });
    await form.getByRole("radio", { name: /^AI-written text not accepted/ }).check();
    await form.getByRole("textbox", { name: "The sentence that says it" }).fill(NOTICE_TEXT);
    await form.getByRole("textbox", { name: "Why the rule changed (required)" }).fill("The notice was read again: it refuses AI-written applications outright.");
    await axe(page);
    await form.getByRole("button", { name: "Replace the rule" }).click();
    // the old rule is kept, marked replaced, and no longer in force: the grant's one rule in force is the new one, with its own quote
    const grantRule = panel.getByRole("list", { name: "In force" }).getByRole("listitem").filter({ hasText: "Recorded by your agency for this grant" });
    await expect(grantRule).toHaveCount(1);
    await expect(grantRule.locator("blockquote")).toHaveText(`“${NOTICE_TEXT}”`);
    await expect(grantRule.getByRole("button", { name: "AI-written text not accepted" }).first()).toBeVisible();
    expect(localQuery<{ n: number }>(`select count(*)::int as n from notifications n join auth.users u on u.id = n.user_id
      where u.email = 'e2e-owner@example.com' and n.text = 'An AI rule was replaced: ${GRANT}.' and n.link like '%/grants/${grantId}/research'
        and n.last_at >= '${since}'`)[0]!.n).toBe(1);
    expect(localQuery<{ n: number }>(`select count(*)::int as n from notifications n join auth.users u on u.id = n.user_id
      where u.email = '${ownerEmail}' and n.text = 'An AI rule was replaced: ${GRANT}.'`)[0]!.n).toBe(0); // never the person acting
    await axe(page);
  });

  test("research stopped at the monthly AI limit says so: owners and admins get the next step and its link, staff neither link nor figure (carry 7)", async ({ browser }) => {
    test.setTimeout(240_000);
    // origin/main's Ruling EN970: our own agency's clients have no monthly AI cap, so the two limit tests run as another agency's client (the
    // platform owner of the test above is put back at the end of the next one)
    superuser("update private.platform_settings set own_agency_id = null");
    // the profile tests read the seed's NOFO alone: the spec's AI rules and own notices leave the research grant first
    superuser(`delete from public.grant_ai_use_rules where opportunity_id = ${grantId}`);
    superuser(`delete from public.grant_knowledge_items where source_url in ('${PREFIX}/ai-notice.pdf', '${PREFIX}/short-notice.pdf', '${PREFIX}/store-only.pdf')`);
    usage(10_000 * 1_000_000); // past the account's $20.00 limit
    const staff = await signIn(browser, s1);
    await open(staff, research(grantId));
    await startResearch(staff);
    await work(staff);
    // the document was fetched; its first batch stopped at the limit before any call
    expect(localQuery<{ outcome: string }>(`select outcome from grant_research_runs where client_id = ${clientId} and opportunity_id = ${grantId} order by id`).map((r) => r.outcome)).toEqual(["cap_reached"]);
    await open(staff, research(grantId));
    const status = staff.getByRole("region", { name: "Research status" });
    await expect(status.getByRole("note")).toHaveText("Research paused at this client account's monthly AI limit. Ask an owner or admin to raise it.");
    await expect(status).toContainText("Next: ask an owner or admin to raise the limit."); // Task 28c (M-5): the one next step is the pause's
    await expect(status.getByRole("link", { name: "Raise limit" })).toHaveCount(0);
    await expect(status).not.toContainText("$");
    await expect(staff.getByRole("region", { name: "Sources read" }).getByRole("listitem", { name: NOFO })).toContainText(/Retrieved \w{3} \d{1,2}, \d{4}/);
    await axe(staff);
    await staff.context().close();

    const page = await signIn(browser, owner);
    await open(page, research(grantId));
    const ownerStatus = page.getByRole("region", { name: "Research status" });
    await expect(ownerStatus.getByRole("note")).toHaveText("Research paused at this client account's monthly AI limit. Raise the limit, then start the research again. Raise limit");
    await expect(ownerStatus.getByRole("link", { name: "Raise limit" })).toHaveAttribute("href", `/clients/${clientId}/settings/connections`);
    await expect(ownerStatus).toContainText("Next: raise the limit, then start the research again."); // Task 28c (M-5)
    await expect(page.getByRole("button", { name: "Research this funder" })).toHaveClass(/bg-primary/);
    await axe(page);
    await shots(page, "research-paused");

    // fix round 1 (I-2): on a grant with no award record and nothing read, the stop at the limit shows too; "No research yet." never hides it
    superuser(`select public.grant_research_run_add(${sql({ client_id: clientId, workflow: "source_extract", step: "extract", prompt_version: "e2e", opportunity_id: noneId,
      cost_microcents: 0, outcome: "cap_reached", error_code: "cap_reached" })})`); // the stop a first batch over the limit records (queueExtractBatch)
    await open(page, research(noneId));
    await expect(page.locator("[data-slot=empty-state]")).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Research status" }).getByRole("note")).toHaveText(
      "Research paused at this client account's monthly AI limit. Raise the limit, then start the research again. Raise limit");
    await axe(page);
    await page.context().close();
  });

  test("with the limit back, the first 6 of 8 sections are read; two give no answer; the three regions keep the funder's words apart from ours", async ({ browser }) => {
    test.setTimeout(300_000); // a worker run through 8 sections, screenshots at two widths
    usage(0);
    failing.add("Section G.").add("Section H.");
    const page = await signIn(browser, owner);
    await open(page, research(grantId));
    await startResearch(page);
    await work(page);
    failing.clear();
    await open(page, research(grantId));
    await expect(page.locator("[data-slot=empty-state]")).toHaveCount(0);

    const status = page.getByRole("region", { name: "Research status" });
    await expect(status).toContainText("Draft research: not reviewed");
    await expect(status).toContainText("6 of 8 sections read");
    await expect(status).toContainText(REMOVED_3); // Section C's invented quote, Section E's changed number, and the analysis that stated odds
    await expect(status.getByRole("note")).toHaveCount(0); // no longer paused
    await expect(status.getByText(SECTION_FAILED)).toHaveCount(2);
    await expect(status).toContainText(new RegExp(`Section G\.[^:]*: ${escaped(SECTION_FAILED)}`));
    await expect(status).toContainText(`Could not read ${BUDGET} (the page was not found). Open the official page and add what it says by hand.`);
    await expect(status).toContainText("Next: review the research.");
    await expect(page.getByRole("button", { name: "Save review" })).toHaveClass(/bg-primary/); // this state's one primary action
    await expect(page.getByRole("button", { name: "Research this funder" })).not.toHaveClass(/bg-primary/);

    // what the funder published: each statement with its quote, page, document, link and retrieval date
    const published = page.getByRole("region", { name: "What the funder published" });
    const said = published.getByRole("list", { name: "Who may apply" }).getByRole("listitem");
    await expect(said).toHaveCount(2);
    for (const item of [...(await said.all()), ...(await published.getByRole("list", { name: "What the program is for" }).getByRole("listitem").all())]) {
      await expect(item.locator("blockquote")).toContainText(/^“.+”$/);
      await expect(item).toContainText(/Page \d · /);
      await expect(item.getByRole("link", { name: NOFO })).toHaveAttribute("href", ATTACHMENT);
      await expect(item).toContainText(/Retrieved \w{3} \d{1,2}, \d{4}/);
    }
    await expect(said.first().locator("blockquote")).toHaveText("“Counties, cities and tribes may apply.”");
    await expect(published.getByRole("list", { name: "What these documents do not say" })).toContainText(PARTIAL_BUDGET); // carry 3
    await expect(published.getByRole("list", { name: "What our checks could not confirm" })).toHaveText(NOT_CONFIRMED_CRITERIA);
    await expect(published.getByRole("list", { name: "What these documents do not say" })).not.toContainText("Scoring criteria");
    // fix round 1 (I-5): the page limit the support check answered unclear on is listed under its part, with its quote, never left blank
    const unclear = published.getByRole("list", { name: "Submission rules" }).getByRole("listitem");
    await expect(unclear).toHaveCount(1);
    await expect(unclear).toContainText("The narrative is at most 10 pages.");
    await expect(unclear.getByRole("button", { name: "Our check could not match this to the quote" })).toBeVisible(); // FR-3 (L30)
    await expect(unclear.locator("blockquote")).toHaveText("“The narrative is at most 10 pages.”");
    await expect(unclear.getByRole("link", { name: NOFO })).toHaveAttribute("href", ATTACHMENT);
    await expect(published.getByRole("list", { name: "What these documents do not say" })).not.toContainText("Submission rules");
    // fix round 1 (I-6, F4): research built by the stand-in is test data, and says so
    await expect(page.getByRole("note").filter({ hasText: "Test data: not real funder research." })).toBeVisible();
    await expect(published).not.toContainText("40 points");
    // what the award records show: computed by code over every linked record
    const patterns = page.getByRole("region", { name: "What the award records show" });
    await expect(patterns).toContainText("Award numbers as of Nov 2, 2026");
    await expect(patterns.getByText(PATTERN_LINE, { exact: true })).toHaveCount(1); // FR-3 (L32): once, under the list
    await expect(patterns.getByRole("button", { name: "Refresh analysis" })).toHaveCount(0);
    // our analysis: what each builds on; the item that stated odds was dropped
    const analysis = page.getByRole("region", { name: "Our analysis, not the funder's words" });
    await expect(analysis.getByRole("listitem")).toHaveCount(2);
    await expect(analysis.getByRole("listitem").filter({ hasText: "Only counties, cities and tribes" })).toContainText("Builds on: “Counties, cities and tribes may apply.”");
    await expect(analysis.getByRole("listitem").filter({ hasText: "small businesses" })).toContainText("Builds on: “In the 12 award records retrieved");
    await expect(analysis).not.toContainText("A county has a good chance"); // the item that stated odds
    // T24-d (carry 4): the funder's own policy is not reviewed, so this research has not read it
    await expect(page.getByRole("region", { name: "Sources read" }).getByRole("listitem", { name: POLICY })).toContainText("Not read for this grant yet");
    // the requester is told it is ready to review
    expect(localQuery<{ n: number }>(`select count(*)::int as n from notifications n join auth.users u on u.id = n.user_id
      where u.email = '${ownerEmail}' and n.text = 'Funder research for ${GRANT} is ready to review'`)[0]!.n).toBeGreaterThan(0);
    const text = (await page.locator("main").innerText()).toLowerCase();
    for (const word of ["winning", "winners", "successful proposal", "chance", "odds", "anthropic", "claude"]) expect(text).not.toContain(word);
    expect(text).not.toContain("%");
    await axe(page);
    await shots(page, "research-draft");
    await page.context().close();
    superuser(`update private.platform_settings set own_agency_id = (select agency_id from clients where id = ${clientId})`); // as the AI rule test left it
  });

  test("staff choose Research this funder again: the two sections are read, nothing is called unpublished but what is, and the removed count stands (carry 5)", async ({ browser }) => {
    test.setTimeout(240_000);
    const staff = await signIn(browser, s1);
    await open(staff, research(grantId));
    await startResearch(staff);
    await work(staff);
    await open(staff, research(grantId));
    const status = staff.getByRole("region", { name: "Research status" });
    await expect(status).toContainText("Draft research: not reviewed");
    await expect(status).not.toContainText("sections read");
    await expect(status).not.toContainText(SECTION_FAILED);
    await expect(status).toContainText(REMOVED_3); // the analysis was carried forward: its removed item still counts
    const published = staff.getByRole("region", { name: "What the funder published" });
    await expect(published.getByRole("list", { name: "What our checks could not confirm" })).toHaveText(NOT_CONFIRMED_CRITERIA);
    await expect(published.getByRole("list", { name: "What these documents do not say" })).toContainText("This funder publishes no mission statement in the documents read (");
    await expect(published.getByRole("list", { name: "What these documents do not say" })).not.toContainText("Scoring criteria");
    await expect(staff.getByRole("region", { name: "Our analysis, not the funder's words" }).getByRole("listitem")).toHaveCount(2);
    await axe(staff);
    await staff.context().close();
  });

  test("staff remove a statement with why, add a missed one in the document's own words, tick the license and save; the owner approves (H1)", async ({ browser }) => {
    test.setTimeout(240_000);
    const staff = await signIn(browser, s1);
    await open(staff, research(grantId));
    const published = staff.getByRole("region", { name: "What the funder published" });
    const individuals = published.getByRole("listitem", { name: "Individuals may not apply." });
    await individuals.locator("summary", { hasText: "Remove" }).click();
    const remove = individuals.getByRole("form", { name: "Remove: Individuals may not apply." });
    await remove.getByRole("button", { name: "Remove the statement" }).click();
    await expect(remove.getByText("Say why this statement is wrong")).toBeVisible();
    await remove.getByRole("textbox", { name: "Why it is wrong (required)" }).fill("A limit on who applies, already covered by the rule on counties, cities and tribes.");
    await remove.getByRole("button", { name: "Remove the statement" }).click();
    await expect(published.getByRole("listitem", { name: "Individuals may not apply." })).toHaveCount(0);
    await expect(published.getByRole("heading", { name: "What the funder published" })).toBeFocused(); // Task 28c (M-8): never the page body
    const review = staff.getByRole("region", { name: "Review and approval" });
    await review.locator("summary", { hasText: "Removed by your agency (1)" }).click();
    await expect(review.getByRole("list", { name: "Removed by your agency" })).toContainText("Why: A limit on who applies");

    // the scoring sentence the checker dropped for its changed number, added from the document: a changed word gets GR031's words
    await published.locator("summary", { hasText: "Add a missed statement" }).click();
    const add = published.getByRole("form", { name: "Add a missed statement" });
    await expect(add).toContainText("Write only what the funder's document says, never a customer's details."); // Task 42a (Gate 3C I-6)
    await add.getByRole("combobox", { name: "The official document that says it" }).selectOption({ label: NOFO });
    await add.getByRole("combobox", { name: "What it is about" }).selectOption({ label: "Scoring criteria" });
    const sentence = add.getByRole("textbox", { name: "The sentence, copied from the document" });
    await sentence.fill("Applications are scored out of 40 points by a review panel.");
    await add.getByRole("button", { name: "Add the statement" }).click();
    await expect(add.getByText("These words were not found in the official document. Copy the sentence exactly as it is written.")).toBeVisible();
    await sentence.fill("Applications are scored out of 100 points by a review panel.");
    await axe(staff);
    await add.getByRole("button", { name: "Add the statement" }).click();
    await expect(add.getByRole("status")).toHaveText("Added. Save the review again before it is approved.");
    const criteria = published.getByRole("list", { name: "Scoring criteria" }).getByRole("listitem");
    await expect(criteria).toHaveCount(1);
    await expect(criteria).toContainText("Added by your agency");
    await expect(criteria.locator("blockquote")).toHaveText("“Applications are scored out of 100 points by a review panel.”");
    await expect(criteria).toContainText("Page 3 · ");
    await expect(published.getByRole("list", { name: "What these documents do not say" })).not.toContainText("Scoring criteria");
    await expect(published.getByRole("list", { name: "What our checks could not confirm" })).toHaveCount(0); // the part is now confirmed

    // the licence tick and Save review, this state's one primary action
    await review.getByRole("checkbox", { name: /^Each source listed is the funder's own official document/ }).check();
    await review.getByRole("button", { name: "Save review" }).click();
    await expect(review.getByRole("status")).toHaveText("Review saved.");
    const status = staff.getByRole("region", { name: "Research status" });
    await expect(status).toContainText(`Review saved on`);
    await expect(status).toContainText(`by ${s1Email}. It waits for an owner's or admin's approval.`);
    await expect(status).toContainText("Next: an owner or admin approves the research.");
    await expect(staff.getByRole("button", { name: "Approve research" })).toHaveCount(0); // staff do not approve
    await axe(staff);
    await staff.context().close();

    // the Review page lists it under research waiting for approval
    const page = await signIn(browser, owner);
    await open(page, `/clients/${clientId}/grants/review`);
    const waiting = page.getByRole("region", { name: /^Research waiting for approval/ });
    await expect(waiting.getByRole("link", { name: GRANT })).toHaveAttribute("href", research(grantId));
    await axe(page);
    await waiting.getByRole("link", { name: GRANT }).click();
    await expect(page).toHaveURL(new RegExp(`${research(grantId)}$`));
    await hydrated(page);
    const approve = page.getByRole("button", { name: "Approve research" });
    await expect(approve).toHaveClass(/bg-primary/);
    await approve.click();
    const ownerStatus = page.getByRole("region", { name: "Research status" });
    await expect(ownerStatus).toContainText(new RegExp(`Research reviewed on \\w{3} \\d{1,2}, \\d{4} by ${escaped(ownerEmail)}`));
    await expect(ownerStatus).toContainText("Next: build the strategy brief on each application of this grant.");
    await expect(page.getByRole("button", { name: "Save review" })).toHaveCount(0);
    await axe(page);
    await shots(page, "research-approved");
    // the grant page says so, and approval drafted the kept eligibility rule as pending for the requirement review (Task 26b decides it)
    await open(page, `/clients/${clientId}/grants/${grantId}`);
    await expect(page.getByText(new RegExp(`^Research reviewed on \\w{3} \\d{1,2}, \\d{4} by ${escaped(ownerEmail)}$`))).toBeVisible();
    expect(localQuery<{ kind: string; review_state: string; requirement_text: string }>(`select kind, review_state, requirement_text from grant_requirements
      where opportunity_id = ${grantId} and origin = 'document_extract' order by id`)).toEqual([
      { kind: "applicant_type", review_state: "pending", requirement_text: "Counties, cities and tribes may apply." },
    ]);
    await page.context().close();
  });

  test("award records retrieved after the research's numbers offer Refresh analysis, which asks a yes and queues a new version", async ({ page }) => {
    // fix round 1 (I-4): a sync that reads the same records again (a new retrieval date, as grant_award_upsert writes it) offers nothing
    superuser("update public.grant_awards set retrieved_at = now() where source_id like 'fixture-award-%' and data_origin = 'fixture'");
    try {
      await loginWithMfa(page, owner);
      await open(page, research(grantId));
      await expect(page.getByRole("region", { name: "What the award records show" })).toContainText("Award numbers as of");
      await expect(page.getByRole("button", { name: "Refresh analysis" })).toHaveCount(0);
    } finally {
      superuser(`update public.grant_awards set retrieved_at = '${SEEDED_DAY}' where source_id like 'fixture-award-%' and data_origin = 'fixture'`);
    }
    superuser(`do $$ begin perform set_config('app.grants_seed', 'on', true);
      perform public.grant_award_upsert(${sql({ source_id: NEW_AWARD, award_number: "E2E-NEW-AWD-1", awarding_agency: FUNDER, assistance_listings: ["47.084"],
        recipient_name: "TEST DATA: New recipient", recipient_state: "TX", title: "TEST DATA: New project", amount_obligated_cents: 9_000_000, fiscal_year: 2026, award_type: "04",
        official_url: `https://example.org/test-data/awards/${NEW_AWARD}`, data_origin: "fixture", retrieved_from: "tests/e2e" })});
      perform public.grant_award_upsert(${sql({ source_id: NEW_AWARD, detail: true, opportunity_number: "TEST-RESEARCH-1", recipient_classes: ["small_business"] })});
    end $$`);
    // linked as the 30-day award sync links a record it reads (grant_award_listing_done); the sync recomputes no profile (spec §8.3.5)
    superuser(`insert into public.grant_award_links (award_id, opportunity_id, match_level) select id, ${grantId}, 'exact' from public.grant_awards where source_id = '${NEW_AWARD}'`);
    await open(page, research(grantId));
    const patterns = page.getByRole("region", { name: "What the award records show" });
    await expect(patterns).toContainText("The award records linked to this grant changed since these numbers were computed.");
    await patterns.getByRole("button", { name: "Refresh analysis" }).click();
    const dialog = page.getByRole("dialog", { name: "Refresh the analysis?" });
    await expect(dialog).toContainText(/This may use up to \$\d[\d,]*\.\d\d of this month's AI allowance\. Continue\?/);
    await axe(page);
    await dialog.getByRole("button", { name: "Refresh" }).click();
    await expect(patterns.getByRole("status")).toHaveText("Refresh started. The new version shows here once it is built, and it needs a review and approval.");
    expect(localQuery<{ payload: Record<string, unknown> }>(`select payload from grant_jobs where client_id = ${clientId} and kind = 'infer_profile' and status = 'queued'`)
      .map((j) => j.payload)).toEqual([{ opportunity_id: grantId, final: false, requested_by: expect.any(String), refresh: true }]);
    superuser(`delete from public.grant_jobs where client_id = ${clientId}`); // the refresh itself is Task 24's (tests/integration/grants/profile-build.test.ts)
  });

  test("the few-awards grant's AI notice offers its sentence filled in; then a document past its freshness window, and a quote its text no longer holds", async ({ page }) => {
    test.setTimeout(240_000);
    // its notice's one section, queued as a fetch queues a new version's first batch
    superuser(`select private.grant_job_enqueue('extract_section', jsonb_build_object('version_id', s.version_id, 'section_id', s.id, 'opportunity_id', ${fewId}, 'batch', 0,
               'requested_by', null, 'step', 'extract'), ${clientId}, 'extract:' || s.version_id || ':' || s.id, now())
               from public.grant_knowledge_sections s join public.grant_knowledge_items i on i.current_version_id = s.version_id where i.source_url = '${PREFIX}/few-ai-notice.pdf'`);
    await loginWithMfa(page, owner);
    await work(page);
    await open(page, research(fewId));
    const panel = page.getByRole("region", { name: "Rule on AI-written text" });
    await expect(panel).toContainText(`The research found this in the funder's documents: “${FEW_TEXT}”`);
    await panel.locator("summary", { hasText: "Record this funder's AI rule" }).click();
    const form = panel.getByRole("form", { name: "Record this funder's AI rule" });
    await expect(form.getByRole("combobox", { name: "The official document that says it" })).toHaveValue(String(localQuery<{ id: number }>(
      `select id from grant_knowledge_items where source_url = '${PREFIX}/few-ai-notice.pdf'`)[0]!.id));
    await expect(form.getByRole("textbox", { name: "The sentence that says it" })).toHaveValue(FEW_TEXT);
    await expect(page.getByRole("region", { name: "What the award records show" })).toContainText("Too few award records to describe a pattern (2 found).");
    await axe(page);

    // past its 90 days (a notice), the statement asks for the official page to be checked again
    superuser(`update public.grant_knowledge_versions v set retrieved_at = now() - interval '100 days' from public.grant_knowledge_items i
               where i.current_version_id = v.id and i.source_url = '${PREFIX}/few-ai-notice.pdf'`);
    await open(page, research(fewId));
    const item = page.getByRole("region", { name: "What the funder published" }).getByRole("list", { name: "Rule on AI-written text" }).getByRole("listitem");
    await expect(item).toContainText("Check the official page again.");
    await expect(item.locator("blockquote")).toHaveText(`“${FEW_TEXT}”`);
    // its stored text no longer holds the quote: no citation, marked stale, and the sentence is no longer offered for the rule
    superuser(`update public.grant_knowledge_sections s set text = 'Use of AI. This notice was replaced; see the program page for the current rule.' from public.grant_knowledge_items i
               where i.current_version_id = s.version_id and i.source_url = '${PREFIX}/few-ai-notice.pdf'`);
    await open(page, research(fewId));
    await expect(item.locator("blockquote")).toHaveCount(0);
    await expect(item.getByRole("button", { name: "Stale" })).toBeVisible();
    await expect(item).toContainText("No citation: its document no longer holds this quote. Check the official page again.");
    await expect(panel).not.toContainText("The research found this");
    await axe(page);
  });

  test("the Sources page's AI cost by workflow is for owners and admins: the research's runs are there, and staff do not reach the page (carry 10)", async ({ browser }) => {
    const page = await signIn(browser, owner);
    await open(page, `/clients/${clientId}/grants/sources`);
    const costs = page.getByRole("region", { name: "AI cost by workflow" });
    await expect(costs.getByRole("table", { name: "AI cost this month by workflow" })).toBeVisible();
    for (const workflow of ["Reading official documents", "Drafting a funder profile"]) await expect(costs).toContainText(workflow);
    await expect(costs).toContainText(/Total (\$\d|Under \$0\.01)/);
    await axe(page);
    await page.context().close();
    const staff = await signIn(browser, s1);
    await staff.goto(`/clients/${clientId}/grants/sources`);
    await expect(staff.getByRole("region", { name: "AI cost by workflow" })).toHaveCount(0);
    await expect(staff.getByRole("heading", { level: 1 })).toHaveText("We could not find that page");
    await staff.context().close();
  });
});
