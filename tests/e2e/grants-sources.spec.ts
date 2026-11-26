import { expect, type Page, test } from "@playwright/test";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa, openMenu } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp, superuser } from "./users";

// The Sources page (grant intelligence Task 24, spec §5.3, §10, §11, §14; F2, F4; rulings T13-j, T15-f, T24-a, T24-b). The app server runs
// with a fake SIMPLER_GRANTS_API_KEY and no SAM_API_KEY (playwright.config.ts, T24-a): SAM.gov shows "Unavailable: key not set" with its
// setup step, Grants.gov shows the Simpler key as set, and no response the page loads ever holds the fake key's value. A live and a fixture
// record on Grants.gov make the test-data warning show (F4). One failed public job (client_id null, as a sync's or fetch_detail's) is
// listed without its payload, and this spec's customer's AI run this month shows its cost. The unscanned-file rule is saved as it is
// ("Ask first", the suite's agency is shared, so it is never changed here). Staff get the house 404. Every state passes axe; screenshots
// go to the plan's own folder (git-ignored, never staged).
// Fix round 1 (ruling T24-d; review 1, Minors 3, 4): the setup steps, their links, the Vercel and Vault words and the advice to remove test
// data are the platform operator's, an owner of the platform's own agency (public.is_platform_owner()). The suite's agency is first not the
// platform's (private.platform_settings.own_agency_id null): its admin A1 sees each source's state, whether its key is set, the terms row and
// the platform-team line, and no setup. Then the suite's agency is made the platform's own and its owner sees the setup too. The setting is
// put back afterwards. A public job naming a record that does not exist is never listed (Minor 3); the one naming the live record is.
// Phase 3 Task 3 (spec §5.4, §20 items 4, 5 and 7): the new sources. While the suite's agency is not the platform's, its owner sees each new
// source's state and no "Terms allow this use"; once it is, the owner approves USAspending.gov's terms and the row shows the date. The
// Federal Audit Clearinghouse shows "Unavailable: key not set" and the licensed database "Unavailable: no license", each with its setup
// step. USAspending.gov's approval columns are cleared first and put back as they were afterwards.
// Phase 3 Task 50 (spec §5.7, §12.5, §16.2; task-50-carries.md carries 6, 7, 10): a registry source for Wyoming with automation allowed and one
// public watched page, read an hour ago (grant_source_check_save, as the job writes it). Sources lists the page with its last check and, the
// monitor identity being unset for the app server, "Automatic checks are off for this page. Check it by hand every 7 days."; the coverage report
// (the suite's agency covering Wyoming for the test, put back afterwards) counts the source in its Watched column.
// Task 48a (gate-3d-review.md I-1): the platform owner adds a list of programs on that source with Watch a page, sees it listed, stops it and
// sees "no longer watched" with Watch again; the agency's admin gets no form and no button. Fix round 1 (m-2): a retired program's stopped
// page (e2e-sources-retired, removed with the spec's grants) says why and offers no Watch again.
const ownerEmail = "e2e-grant-sources-owner@example.com";
const a1Email = "e2e-grant-sources-a1@example.com";
const s1Email = "e2e-grant-sources-s1@example.com";
const CLIENT = "E2E Grant Sources";
const COMPANY = "Sources Bakery Co (synthetic)";
const FAKE_KEY = "e2e-simpler-key-xyz";
const PAYLOAD_ID = 987654321; // a failed job's payload naming no record: the job is never listed, and the id never on the page
const PLATFORM_TEAM = "Sources and their keys are set up by the platform team. If a source stays unavailable, contact support.";
const SHOTS = ".superpowers/sdd/2026-11-13-grant-intelligence/screens";
const TERMS_URL = "https://www.usaspending.gov/about"; // a test value: the approval is put back afterwards
const APPROVAL = "approved_by, approved_at, terms_reviewed_at, terms_url, license_note";
let usaBefore: Record<string, unknown> = {};
let owner: Credentials;
let s1: Credentials;
let a1: Credentials;
let clientId = 0;
let platformBefore: number | null = null;
let base = "";
const WATCH_SOURCE = "end_to_end_watch";
const WATCH_URL = "https://www.e2e-watch.example.gov/grants/small-business";
const WATCH_NAME = "E2E watched city (synthetic)";
const MONITOR_OFF = "Automatic checks are off for this page. Check it by hand every 7 days.";
const LIST_URL = "https://www.e2e-watch.example.gov/grants/list"; // Task 48a: a list of programs the platform owner adds, then stops
const RETIRED_URL = "https://www.e2e-watch.example.gov/grants/retired"; // Task 48a fix round 1 (m-2): a retired program's stopped page
let statesBefore: string[] | null = null;
let countedBefore: { key: string; last_run_skipped: number | null }[] = []; // fix round 5 (m-B, m-E): the two counted sources' counts, put back afterwards

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}

async function shots(page: Page, name: string) {
  const style = "nextjs-portal { display: none !important; }";
  await page.evaluate(() => window.scrollTo(0, 0)); // a table's sticky header follows the scroll position into a full-page shot
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style });
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${SHOTS}/${name}-phone.png`, fullPage: true, animations: "disabled", style });
  if (size) await page.setViewportSize(size);
}

const record = (o: Record<string, unknown>) =>
  JSON.stringify({ source_key: "grants_gov", retrieved_from: "tests/e2e/grants-sources.spec.ts", source_status: "posted", instruments: ["grant"], close_date: "2030-01-15", ...o }).replaceAll("'", "''");

// Grant documents are kept (grants Task 4, GR003): the spec's own are disposed of first, as the approved disposal does, so the client goes.
async function removeAll() {
  superuser(`do $$ begin perform set_config('app.grant_disposing', 'on', true);
             update public.vault_documents d set status = 'disposed', disposed_at = now() from public.clients c
             where c.id = d.client_id and c.name = '${CLIENT}' and d.status <> 'disposed'; end $$`);
  await deleteClientsNamed(CLIENT);
  superuser(`delete from public.grant_opportunities where source_id like 'e2e-sources-%'`);
  superuser(`delete from public.grant_jobs where kind = 'fetch_detail' and last_error_code in ('http_418', 'http_419')`);
  superuser(`delete from public.grant_watched_pages where source_key = '${WATCH_SOURCE}'`); // its checks go with it
  superuser(`delete from public.grant_sources where key = '${WATCH_SOURCE}'`);
}

test.describe.serial("grant sources", () => {
  test.beforeAll(async () => {
    await removeAll(); // left by an interrupted run
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
    s1 = await signedUp(s1Email, { role: "staff", clientIds: [clientId] });
    a1 = await signedUp(a1Email, { role: "admin" });
    platformBefore = localQuery<{ own_agency_id: number | null }>("select own_agency_id from private.platform_settings")[0]?.own_agency_id ?? null;
    superuser("update private.platform_settings set own_agency_id = null"); // no platform agency yet: the suite's is another agency
    // a customer with one stored document and one AI run on it this month ($12.34)
    localQuery(`
      with k as (insert into companies (client_id, name) values (${clientId}, '${COMPANY}') returning client_id, id),
      c as (insert into contacts (client_id, company_id, first_name, last_name) select client_id, id, 'Sol', 'Synthetic' from k returning client_id, company_id, id),
      w as (insert into grant_workspaces (client_id, company_id, primary_contact_id, created_by)
            select client_id, company_id, id, (select id from auth.users where email = '${ownerEmail}') from c returning client_id, company_id, id, primary_contact_id),
      d as (insert into vault_documents (client_id, contact_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
            select client_id, primary_contact_id, company_id, 'grant_evidence', 'grant-evidence-1.pdf', 'application/pdf', 10, 'stored', 'staff', client_id || '/' || gen_random_uuid()
            from w returning client_id, company_id, id),
      g as (insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind)
            select d.client_id, d.company_id, w.id, d.id, 'business_plan' from d join w on w.client_id = d.client_id returning workspace_id, vault_document_id)
      insert into grant_ai_runs (client_id, workspace_id, document_id, model, input_tokens, output_tokens, cost_microcents, outcome)
      select ${clientId}, workspace_id, vault_document_id, 'claude-opus-5-5', 1000, 100, 1234000000, 'ok' from g returning id`);
    // a live record (as a sync from the real source writes it) beside a fixture one (as the seed scripts write it): F4's warning
    superuser(`do $$ begin perform public.grant_opportunity_upsert('${record({ source_id: "e2e-sources-live", data_origin: "live", title: "Sources Live Grant (synthetic e2e)", official_url: "https://grants.gov/search-results-detail/e2e-sources-live" })}'::jsonb); end $$`);
    superuser(`do $$ begin perform set_config('app.grants_seed', 'on', true);
      perform public.grant_opportunity_upsert('${record({ source_id: "e2e-sources-fixture", data_origin: "fixture", title: "Sources Fixture Grant (synthetic e2e)", official_url: "https://grants.gov/search-results-detail/e2e-sources-fixture" })}'::jsonb); end $$`);
    // public jobs (client_id null) that failed for good: one reading the live record again, listed; one naming no record, never listed
    localQuery(`insert into grant_jobs (kind, payload, status, attempts, last_error_code, finished_at)
      select 'fetch_detail', jsonb_build_object('opportunity_id', o.id), 'failed', 6, 'http_418', now() from grant_opportunities o where o.source_id = 'e2e-sources-live'
      union all select 'fetch_detail', '{"opportunity_id": ${PAYLOAD_ID}}', 'failed', 6, 'http_419', now() returning id`);
    base = `/clients/${clientId}/grants/sources`;
    usaBefore = localQuery<Record<string, unknown>>(`select ${APPROVAL} from grant_sources where key = 'usaspending'`)[0] ?? {};
    // Task 50: a watched page of an approved Wyoming source, read an hour ago with nothing changed
    superuser(`insert into public.grant_sources (key, name, coverage, jurisdiction, retrieval, home_url, automation, status, approved_at, approved_by)
               values ('${WATCH_SOURCE}', '${WATCH_NAME}', 'local', 'WY', 'watched_page', 'https://www.e2e-watch.example.gov/grants', 'allowed', 'available', now(), gen_random_uuid())`);
    superuser(`do $$ declare v bigint; begin
      insert into public.grant_watched_pages (source_key, url) values ('${WATCH_SOURCE}', '${WATCH_URL}') returning id into v;
      perform public.grant_source_check_save(jsonb_build_object('watched_page_id', v, 'http_status', 200, 'final_url', '${WATCH_URL}', 'content_hash', repeat('d', 64),
        'dates_hash', repeat('a', 64), 'amounts_hash', repeat('b', 64), 'status_words', '[]'::jsonb, 'flags', '[]'::jsonb, 'robots_status', 'allowed'));
      update public.grant_source_checks set fetched_at = now() - interval '1 hour' where watched_page_id = v; end $$`);
    superuser("update grant_sources set approved_by = null, approved_at = null, terms_reviewed_at = null, terms_url = null, license_note = null where key = 'usaspending'");
    // fix round 5 (review-fix4.md m-B, m-E): the portal's last sync counted 2 listings with no id; SAM.gov's has not counted any
    countedBefore = localQuery<{ key: string; last_run_skipped: number | null }>("select key, last_run_skipped from grant_sources where key in ('sam_listings', 'ca_grants_portal')");
    superuser("update grant_sources set last_run_skipped = case key when 'ca_grants_portal' then 2 end where key in ('sam_listings', 'ca_grants_portal')");
  });
  test.afterAll(async () => {
    superuser(`update private.platform_settings set own_agency_id = ${platformBefore ?? "null"}`);
    if (statesBefore) superuser(`update grant_settings set coverage_states = '{${statesBefore.join(",")}}' where agency_id = (select agency_id from clients where id = ${clientId})`);
    superuser(`update grant_sources s set (${APPROVAL}) = (select ${APPROVAL} from jsonb_populate_record(null::grant_sources, '${JSON.stringify(usaBefore).replaceAll("'", "''")}'::jsonb))
               where s.key = 'usaspending'`);
    for (const c of countedBefore) superuser(`update grant_sources set last_run_skipped = ${c.last_run_skipped ?? "null"} where key = '${c.key}'`);
    await removeAll();
    for (const email of [a1Email, s1Email, ownerEmail]) await deleteUserByEmail(email);
  });

  test("T24-d: an admin of an agency that is not the platform's sees each source's state and key, never the operator's setup", async ({ page }) => {
    test.setTimeout(90_000); // screenshots at two widths
    await loginWithMfa(page, a1);
    await open(page, base);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sources");
    await expect(page.getByText(PLATFORM_TEAM)).toBeVisible();
    const sam = page.getByRole("region", { name: "SAM.gov Assistance Listings" });
    await expect(sam).toContainText("Unavailable: key not set");
    await expect(sam.getByRole("definition").filter({ hasText: /^Not set$/ })).toHaveCount(1);
    const gov = page.getByRole("region", { name: "Grants.gov" });
    await expect(gov).toContainText("Set: the sync uses the Simpler.Grants.gov API");
    await expect(gov.getByRole("note")).toHaveText("Live records and test data are both stored for this source. Test data always shows as Test data and is never verified.");
    // fix round 5 (review-fix4.md m-B, m-E): the listings with no id at the last sync, for the two sources whose syncs count them only
    const NO_ID = "Listings with no id at the last sync";
    await expect(sam.getByRole("term").filter({ hasText: NO_ID })).toHaveCount(1);
    await expect(sam.getByRole("definition").filter({ hasText: /^Not counted at the last sync$/ })).toHaveCount(1);
    await expect(page.getByRole("region", { name: "California Grants Portal" }).getByRole("definition")
      .filter({ hasText: /^2 listings with no id it could read, so a grant missing from it may still be listed$/ })).toHaveCount(1);
    await expect(gov.getByRole("term").filter({ hasText: NO_ID })).toHaveCount(0);
    // Minor 4: the terms, read only
    const terms = gov.getByRole("definition").filter({ hasText: "approval not recorded" });
    await expect(terms.getByRole("link", { name: /^https:\/\/www\.grants\.gov\/api/ })).toHaveAttribute("href", "https://www.grants.gov/api");
    await expect(page.getByRole("region", { name: "Setup steps" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: /setup step/i })).toHaveCount(0);
    const text = await page.innerText("main");
    for (const word of ["Vercel", "grants_worker_url", "WORKER_SECRET", "SAM_MAX_PAGES", "remove it", "Anthropic"]) expect(text).not.toContain(word);
    const failed = page.getByRole("region", { name: /^Failed jobs/ });
    await expect(failed.getByRole("listitem").filter({ hasText: "http_418" })).toContainText("Grants.gov record read again");
    await expect(failed.getByRole("listitem").filter({ hasText: "http_419" })).toHaveCount(0); // Minor 3: its record does not exist
    await axe(page);
    await shots(page, "sources-agency");
  });

  test("Task 3: an owner who is not the platform owner sees the new sources' state, never Terms allow this use", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, base);
    await expect(page.getByRole("region", { name: "USAspending.gov" })).toContainText("approval not recorded");
    await expect(page.getByRole("button", { name: "Terms allow this use" })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Federal Audit Clearinghouse" })).toContainText("Unavailable: key not set");
    await expect(page.getByRole("region", { name: "Licensed grant database" })).toContainText("Unavailable: no license");
    await expect(page.getByRole("link", { name: /setup step/i })).toHaveCount(0);
    await axe(page);
  });

  test("the platform owner: each source's health, the setup steps, failed jobs and this month's AI cost, and never a key's value", async ({ page }) => {
    test.setTimeout(90_000); // one journey with screenshots at two widths
    superuser(`update private.platform_settings set own_agency_id = (select agency_id from clients where id = ${clientId})`);
    const bodies: Promise<string>[] = [];
    page.on("response", (response) => {
      if (["document", "fetch", "xhr", "script"].includes(response.request().resourceType())) bodies.push(response.text().catch(() => ""));
    });
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}`);
    await openMenu(page); // UI-1: the menu's other groups are folded
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Sources", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${base}$`));
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sources");

    // SAM.gov: no key, so unavailable, with its setup step (spec §5.3)
    const sam = page.getByRole("region", { name: "SAM.gov Assistance Listings" });
    await expect(sam).toContainText("Unavailable: key not set");
    await expect(sam.getByRole("definition").filter({ hasText: /^Not set$/ })).toHaveCount(1);
    const step = sam.getByRole("link", { name: "Setup step 2: SAM.gov key" });
    await expect(step).toHaveAttribute("href", "#setup-sam");
    await expect(sam).toContainText("No official default: times not stated are shown as unknown"); // T15-f: no default anywhere

    // Grants.gov: the Simpler key is set (yes, never its value), and live records beside test data carry the warning (F4)
    const gov = page.getByRole("region", { name: "Grants.gov" });
    await expect(gov).toContainText("Set: the sync uses the Simpler.Grants.gov API");
    await expect(gov.getByRole("definition").filter({ hasText: /^1 live · \d+ test data/ })).toHaveCount(1);
    await expect(gov.getByRole("note")).toContainText("Live records and test data are both stored for this source.");
    await expect(gov.getByRole("note")).toContainText("remove it before customers rely on this source");
    await expect(page.getByText(PLATFORM_TEAM)).toHaveCount(0);
    await expect(gov).toContainText("No official default: times not stated are shown as unknown");
    await expect(sam.getByRole("note")).toHaveCount(0);

    // the setup steps (spec §14, T24-b), where the link leads
    await step.click();
    await expect(page).toHaveURL(/#setup-sam$/);
    const setup = page.getByRole("region", { name: "Setup steps" });
    await expect(setup.locator("#setup-sam")).toContainText("SAM_MAX_PAGES in the code must be raised.");
    await expect(setup).toContainText("/api/grants/worker");
    await expect(setup).toContainText("No key is ever pasted into chat, committed or printed.");
    await expect(setup).toContainText("AI calls use the existing AI provider key."); // T24-c
    expect(await page.innerText("main")).not.toContain("Anthropic");

    // a failed public job, without its payload
    const failed = page.getByRole("region", { name: /^Failed jobs/ });
    await expect(failed.getByRole("listitem").filter({ hasText: "http_418" })).toContainText("Grants.gov record read again");
    await expect(failed.getByRole("listitem").filter({ hasText: "http_418" })).toContainText("1 failure");
    await expect(failed.getByRole("listitem").filter({ hasText: "http_418" })).toContainText("after 6 tries");

    // this month's AI cost per customer
    const cost = page.getByRole("region", { name: /^AI cost this month/ });
    await expect(cost.getByRole("row").filter({ hasText: COMPANY })).toContainText("$12.34");

    // malware scanning: none connected; the rule for unscanned files says what each choice does, and saves (as it is: Ask first)
    const scan = page.getByRole("region", { name: "Malware scanning" });
    await expect(scan).toContainText("No malware scanner connected");
    const rule = scan.getByRole("group", { name: "Files not scanned for malware" });
    await expect(rule.getByRole("radio", { name: /^Ask first/ })).toBeChecked();
    await expect(rule.getByRole("radio", { name: /^Read without asking/ })).toBeVisible();
    await expect(rule.getByRole("radio", { name: /^Never read/ })).toBeVisible();
    // the save refreshes a page that looks the same, so the action's own response, read to its end, is the settled page (Task 42c, carry T41)
    const saved = page.waitForResponse((r) => r.request().method() === "POST" && r.request().headers()["next-action"] !== undefined);
    await scan.getByRole("button", { name: "Save rule" }).click();
    await (await saved).finished();
    await expect(scan.getByRole("status")).toHaveText("Saved: Ask first.");
    await axe(page);
    await shots(page, "sources");

    // T24-a: no key value in the page's text, its HTML (with the inline payload) or any response it loaded
    expect(await page.innerText("body")).not.toContain(FAKE_KEY);
    expect(await page.content()).not.toContain(FAKE_KEY);
    for (const body of await Promise.all(bodies)) expect(body).not.toContain(FAKE_KEY);
    expect(await page.content()).not.toContain(String(PAYLOAD_ID));
  });

  test("Task 3: the platform owner approves a new source's terms; the Clearinghouse and the licensed database point to their setup", async ({ page }) => {
    test.setTimeout(90_000); // screenshots at two widths
    superuser(`update private.platform_settings set own_agency_id = (select agency_id from clients where id = ${clientId})`);
    await loginWithMfa(page, owner);
    await open(page, base);
    const fac = page.getByRole("region", { name: "Federal Audit Clearinghouse" });
    await expect(fac).toContainText("Unavailable: key not set");
    await expect(fac.getByRole("link", { name: /^Setup step \d+: Federal Audit Clearinghouse key/ })).toHaveAttribute("href", "#setup-fac");
    await expect(page.locator("#setup-fac")).toContainText("the variable will be FAC_API_KEY");
    const licensed = page.getByRole("region", { name: "Licensed grant database" });
    await expect(licensed).toContainText("Unavailable: no license");
    await expect(licensed.getByRole("link", { name: /^Setup step \d+: / })).toHaveAttribute("href", "#setup-licensed");

    // Phase 2's sources stay usable with no approval (GR029's exception), so only the new ones get the button (spec §20 item 7)
    await expect(page.getByRole("region", { name: "Grants.gov" }).getByRole("button", { name: /Terms allow this use/ })).toHaveCount(0);
    const usa = page.getByRole("region", { name: "USAspending.gov" });
    await expect(usa).toContainText("approval not recorded");
    await usa.getByRole("textbox", { name: "Terms page" }).fill(TERMS_URL);
    await axe(page);
    await usa.getByRole("button", { name: "Terms allow this use" }).click();
    await expect(usa.getByRole("definition").filter({ hasText: TERMS_URL })).toContainText(/approved [A-Z][a-z]{2} \d{1,2}, \d{4}/);
    await expect(usa.getByRole("button", { name: "Terms allow this use" })).toHaveCount(0);
    await axe(page);
    await shots(page, "sources-approve");
  });

  test("Task 50: each watched page with its last check; with the monitor identity unset, automatic checks are off", async ({ page }) => {
    test.setTimeout(90_000); // screenshots at two widths
    await loginWithMfa(page, a1);
    await open(page, base);
    const watched = page.getByRole("region", { name: "Watched pages" });
    const item = watched.getByRole("listitem").filter({ hasText: WATCH_URL });
    await expect(item.getByRole("link", { name: new RegExp(`^${WATCH_URL.replaceAll(".", "\\.")}`) })).toHaveAttribute("href", WATCH_URL);
    await expect(item).toContainText(WATCH_NAME);
    await expect(item.getByRole("definition").filter({ hasText: "Read: nothing changed" })).toContainText(/[A-Z][a-z]{2} \d{1,2}, \d{4}/);
    await expect(item.getByText(MONITOR_OFF, { exact: true })).toBeVisible();
    // Task 48a (I-1): an agency admin reads the pages and changes none: no form, no Stop watching
    await expect(watched.getByText("Watch a page", { exact: true })).toHaveCount(0);
    await expect(watched.getByRole("form", { name: "Watch a page" })).toHaveCount(0);
    await expect(watched.getByRole("button", { name: /^(Stop watching|Watch again)/ })).toHaveCount(0);
    await axe(page);
    await shots(page, "sources-watched");
  });

  test("Task 48a: the platform owner adds a list of programs to watch, sees it listed, stops it and can watch it again", async ({ page }) => {
    test.setTimeout(90_000); // screenshots at two widths
    superuser(`update private.platform_settings set own_agency_id = (select agency_id from clients where id = ${clientId})`);
    await loginWithMfa(page, owner);
    await open(page, base);
    const watched = page.getByRole("region", { name: "Watched pages" });
    await watched.getByText("Watch a page", { exact: true }).click();
    const form = watched.getByRole("form", { name: "Watch a page" });
    await form.getByLabel("Source").selectOption({ label: WATCH_NAME });
    await form.getByLabel("Address").fill(LIST_URL);
    await form.getByRole("radio", { name: /^A list of programs/ }).check();
    await expect(form.getByLabel("Program", { exact: true })).toHaveCount(0); // a list of programs names no program
    await axe(page);
    await form.getByRole("button", { name: "Watch this page" }).click();
    await expect(form.getByRole("status")).toHaveText(`Added ${LIST_URL} to the watched pages.`);
    const item = watched.getByRole("listitem").filter({ hasText: LIST_URL });
    await expect(item).toContainText(`${WATCH_NAME} · a list of programs`);
    await expect(item.getByRole("definition").filter({ hasText: "Not checked yet" })).toHaveCount(1);
    await expect(item).not.toContainText("no longer watched");

    await item.getByRole("button", { name: `Stop watching: ${LIST_URL}` }).click();
    await expect(item).toContainText(`${WATCH_NAME} · a list of programs · no longer watched`);
    await expect(item.getByRole("button", { name: `Watch again: ${LIST_URL}` })).toBeVisible();
    await expect(item.getByText(MONITOR_OFF, { exact: true })).toHaveCount(0); // nobody is asked to check a page no longer watched
    expect(localQuery<{ active: boolean }>(`select active from grant_watched_pages where url = '${LIST_URL}'`)).toEqual([{ active: false }]);
    await axe(page);
    await shots(page, "sources-watch-stopped");

    // fix round 1 (m-2): a retired program's page, stopped when it was retired, says why and offers no Watch again
    superuser(`do $$ declare v bigint; begin
      insert into public.grant_opportunities (source_key, source_id, owner_agency_id, data_origin, retrieved_from, title, official_url, source_status, content_hash, review_state)
      select 'staff', 'e2e-sources-retired', agency_id, 'live', 'https://www.e2e-watch.example.gov', 'Sources Retired Program (synthetic e2e)', '${RETIRED_URL}', 'closed', 'e2e-sources', 'pending'
      from clients where id = ${clientId} returning id into v;
      insert into public.grant_program_details (opportunity_id, retired_at, retired_reason) values (v, now(), 'The program ended (synthetic).');
      insert into public.grant_watched_pages (source_key, url, opportunity_id, owner_agency_id, active)
      select '${WATCH_SOURCE}', '${RETIRED_URL}', v, agency_id, false from clients where id = ${clientId}; end $$`);
    await open(page, base);
    const retired = page.getByRole("region", { name: "Watched pages" }).getByRole("listitem").filter({ hasText: RETIRED_URL });
    await expect(retired).toContainText(`${WATCH_NAME} · a program's page · no longer watched`);
    await expect(retired).toContainText("This program is retired, so its page is no longer watched.");
    await expect(retired.getByRole("button", { name: /^(Stop watching|Watch again)/ })).toHaveCount(0);
    await axe(page);
  });

  test("Task 50: a source whose page was read within 14 days counts in the coverage report's Watched column", async ({ page }) => {
    const agency = `(select agency_id from clients where id = ${clientId})`;
    statesBefore = localQuery<{ s: string[] | null }>(`select coverage_states as s from grant_settings where agency_id = ${agency}`)[0]?.s ?? [];
    superuser(`insert into grant_settings (agency_id, coverage_states) values (${agency}, '{WY}') on conflict (agency_id) do update set coverage_states = '{WY}'`);
    await loginWithMfa(page, a1);
    await open(page, `/clients/${clientId}/grants/coverage`);
    const wyoming = page.getByRole("main").getByRole("table", { name: "Wyoming" });
    const city = wyoming.getByRole("row").filter({ has: page.getByRole("rowheader").filter({ hasText: "City or county program" }) }).filter({ hasNotText: "Test data" });
    await expect(city).toContainText("1 known");
    await expect(city).toContainText("1 watched");
    await expect(city).toContainText("0 manual");
    await axe(page);
  });

  test("staff have no Sources link, and its address is the house 404", async ({ page }) => {
    await loginWithMfa(page, s1);
    await open(page, `/clients/${clientId}`);
    await openMenu(page); // UI-1: the menu's other groups are folded
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Sources", exact: true })).toHaveCount(0);
    const response = await page.goto(base);
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1, name: "We could not find that page" })).toBeVisible();
    await expect(page.getByText("SAM.gov Assistance Listings")).toHaveCount(0);
  });
});
