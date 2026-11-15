import { expect, type Page, test } from "@playwright/test";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp, superuser } from "./users";

// The Sources page (grant intelligence Task 24, spec §5.3, §10, §11, §14; F2, F4; rulings T13-j, T15-f, T24-a, T24-b). The app server runs
// with a fake SIMPLER_GRANTS_API_KEY and no SAM_API_KEY (playwright.config.ts, T24-a): SAM.gov shows "Unavailable: key not set" with its
// setup step, Grants.gov shows the Simpler key as set, and no response the page loads ever holds the fake key's value. A live and a fixture
// record on Grants.gov make the test-data warning show (F4). One failed public job (client_id null, as a sync's or fetch_detail's) is
// listed without its payload, and this spec's customer's AI run this month shows its cost. The unscanned-file rule is saved as it is
// ("Ask first", the suite's agency is shared, so it is never changed here). Staff get the house 404. Every state passes axe; screenshots
// go to the plan's own folder (git-ignored, never staged).
const ownerEmail = "e2e-grant-sources-owner@example.com";
const s1Email = "e2e-grant-sources-s1@example.com";
const CLIENT = "E2E Grant Sources";
const COMPANY = "Sources Bakery Co (synthetic)";
const FAKE_KEY = "e2e-simpler-key-xyz";
const PAYLOAD_ID = 987654321; // the failed job's payload: never on the page
const SHOTS = ".superpowers/sdd/2026-11-13-grant-intelligence/screens";
let owner: Credentials;
let s1: Credentials;
let clientId = 0;
let jobId = 0;
let base = "";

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
  superuser(`delete from public.grant_jobs where kind = 'fetch_detail' and payload ->> 'opportunity_id' = '${PAYLOAD_ID}'`);
}

test.describe.serial("grant sources", () => {
  test.beforeAll(async () => {
    await removeAll(); // left by an interrupted run
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
    s1 = await signedUp(s1Email, { role: "staff", clientIds: [clientId] });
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
    // a public job (client_id null) that failed for good; its payload names a record and is never shown
    const [job] = localQuery<{ id: number }>(`insert into grant_jobs (kind, payload, status, attempts, last_error_code, finished_at)
      values ('fetch_detail', '{"opportunity_id": ${PAYLOAD_ID}}', 'failed', 6, 'http_418', now()) returning id`);
    jobId = job!.id;
    base = `/clients/${clientId}/grants/sources`;
  });
  test.afterAll(async () => {
    await removeAll();
    for (const email of [s1Email, ownerEmail]) await deleteUserByEmail(email);
  });

  test("each source's health, the setup steps, failed jobs and this month's AI cost, and never a key's value", async ({ page }) => {
    test.setTimeout(90_000); // one journey with screenshots at two widths
    const bodies: Promise<string>[] = [];
    page.on("response", (response) => {
      if (["document", "fetch", "xhr", "script"].includes(response.request().resourceType())) bodies.push(response.text().catch(() => ""));
    });
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}`);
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
    await expect(gov).toContainText("No official default: times not stated are shown as unknown");
    await expect(sam.getByRole("note")).toHaveCount(0);

    // the setup steps (spec §14, T24-b), where the link leads
    await step.click();
    await expect(page).toHaveURL(/#setup-sam$/);
    const setup = page.getByRole("region", { name: "Setup steps" });
    await expect(setup.locator("#setup-sam")).toContainText("SAM_MAX_PAGES in the code must be raised.");
    await expect(setup).toContainText("/api/grants/worker");
    await expect(setup).toContainText("No key is ever pasted into chat, committed or printed.");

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
    await scan.getByRole("button", { name: "Save rule" }).click();
    await expect(scan.getByRole("status")).toHaveText("Saved: Ask first.");
    await axe(page);
    await shots(page, "sources");

    // T24-a: no key value in the page's text, its HTML (with the inline payload) or any response it loaded
    expect(await page.innerText("body")).not.toContain(FAKE_KEY);
    expect(await page.content()).not.toContain(FAKE_KEY);
    for (const body of await Promise.all(bodies)) expect(body).not.toContain(FAKE_KEY);
    expect(await page.content()).not.toContain(String(PAYLOAD_ID));
    expect(jobId).toBeGreaterThan(0);
  });

  test("staff have no Sources link, and its address is the house 404", async ({ page }) => {
    await loginWithMfa(page, s1);
    await open(page, `/clients/${clientId}`);
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Sources", exact: true })).toHaveCount(0);
    const response = await page.goto(base);
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1, name: "We could not find that page" })).toBeVisible();
    await expect(page.getByText("SAM.gov Assistance Listings")).toHaveCount(0);
  });
});
