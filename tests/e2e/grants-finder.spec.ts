import { expect, type Locator, type Page, test } from "@playwright/test";
import { TERM_TOOLTIPS } from "@/lib/grants/guide/words";
import { deadlineWords } from "@/lib/grants/status";
import { dateWords } from "@/lib/grants/time";
import { addDays, localDate } from "@/lib/time";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa, openMenu } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp, superuser } from "./users";

// The Grant Finder and a grant's page (grant intelligence Task 21, spec §6, §9.4, §10; F2, F4, R1, R3; rulings T13-j, T15 Minor 7, T20-d). Four
// synthetic records are seeded as the seed scripts write them (app.grants_seed on for their own transaction), never live: a posted grant
// with an unknown closing time, raw HTML and entities from the source, applicant code 23 and an award range (so its source-field rules), whose
// close date then moves (one change row); a loan; a closed grant; and one simulated record with a stated time. Every one shows "Test data:
// not a real funding opportunity", in the list and as a banner on its page, and neither page ever says Open or verified of it (F4). This
// spec's owner, S1 (assigned to Alder's workspace only) and S2 (assigned to none) join the suite's single agency. "Check eligibility for"
// lists the workspaces each reaches (R1); S1 checks Alder, which starts its application through startApplication. A closed record shows
// "Closed on <date>" instead of the button. Every page passes axe; screenshots go to the plan's own folder (git-ignored, never staged).
// Cleanup deletes the applications on these records first (ruling T20-d), then the client, then the records.
const ownerEmail = "e2e-grant-finder-owner@example.com";
const s1Email = "e2e-grant-finder-s1@example.com";
const s2Email = "e2e-grant-finder-s2@example.com";
const CLIENT = "E2E Grant Finder";
const ALDER = "Alder Bakery Co (synthetic)";
const BIRCH = "Birch Foods Co (synthetic)";
const GRANT = "Rural Bakery Equipment Grant (synthetic e2e)";
const LOAN = "Small Business Microloan Program (synthetic e2e)";
const CLOSED = "Harbor Restoration Grant (synthetic e2e)";
const SIMULATED = "Coastal Workforce Grant (synthetic e2e)";
const CA_LOI = "California Small Farm Water Grant (synthetic e2e)";
const CA_PLAIN = "California Library Literacy Grant (synthetic e2e)";
const TEST_DATA = "Test data: not a real funding opportunity";
const FINDER_PURPOSE = "Find grants for your customers by keyword, funder, Assistance Listing or cost share, then open one to check a customer against its rules.";
const GRANT_PURPOSE =
  "Check a customer against this grant using what its record states (who may apply, the award, cost share and its Assistance Listing); Funder research reads its NOFO.";
const SHOTS = ".superpowers/sdd/2026-11-13-grant-intelligence/screens";
const today = localDate(new Date(), "America/New_York");
const firstClose = addDays(today, 60);
const movedClose = addDays(today, 90);
let owner: Credentials;
let s1: Credentials;
let s2: Credentials;
let clientId = 0;
let base = "";
const ids: Record<string, number> = {};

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

// F4: nothing on a test record's page or row calls it Open or verified
async function neverLive(area: Locator) {
  expect(await area.innerText()).not.toMatch(/\bopen\b|\bverified\b/i);
}

const record = (o: Record<string, unknown>) => JSON.stringify({ source_key: "grants_gov", data_origin: "fixture", retrieved_from: "tests/e2e/grants-finder.spec.ts", source_status: "posted", ...o }).replaceAll("'", "''");
const upsert = (o: Record<string, unknown>) => `perform public.grant_opportunity_upsert('${record(o)}'::jsonb);`;

async function removeAll() {
  superuser(`delete from public.grant_applications where opportunity_id in (select id from public.grant_opportunities where source_id like 'e2e-finder-%')`);
  await deleteClientsNamed(CLIENT);
  superuser(`delete from public.grant_opportunities where source_id like 'e2e-finder-%'`);
}

const row = (page: Page, title: string) => page.getByRole("main").getByRole("row").filter({ has: page.getByRole("link", { name: title }) });

async function search(page: Page, words: string) {
  const box = page.getByRole("searchbox", { name: "Search grants" });
  await box.fill(words);
  await expect(page).toHaveURL(new RegExp(`q=${encodeURIComponent(words).replaceAll("%20", "\\+")}`));
}

test.describe.serial("grant finder", () => {
  test.beforeAll(async () => {
    await removeAll(); // left by an interrupted run
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
    s1 = await signedUp(s1Email, { role: "staff", clientIds: [clientId] });
    s2 = await signedUp(s2Email, { role: "staff", clientIds: [clientId] });
    const [made] = localQuery<{ alder: number }>(`
      with a as (insert into companies (client_id, name) values (${clientId}, '${ALDER}') returning client_id, id),
      b as (insert into companies (client_id, name) values (${clientId}, '${BIRCH}') returning client_id, id),
      ca as (insert into contacts (client_id, company_id, first_name, last_name) select client_id, id, 'Ada', 'Synthetic' from a returning client_id, company_id, id),
      cb as (insert into contacts (client_id, company_id, first_name, last_name) select client_id, id, 'Ben', 'Synthetic' from b returning client_id, company_id, id),
      w as (insert into grant_workspaces (client_id, company_id, primary_contact_id, created_by)
            select client_id, company_id, id, (select id from auth.users where email = '${ownerEmail}') from (select * from ca union all select * from cb) k
            returning company_id, id)
      select (select w.id from w join a on a.id = w.company_id) as alder`);
    superuser(`insert into grant_workspace_staff (client_id, workspace_id, user_id) select ${clientId}, ${made!.alder}, id from auth.users where email = '${s1Email}'`);
    const grant = {
      source_id: "e2e-finder-grant", title: GRANT, funder_name: "Department of Synthetic Agriculture &amp; Food", opportunity_number: "SYN-E2E-001",
      official_url: "https://grants.gov/search-results-detail/e2e-finder-grant", instruments: ["grant"], applicant_codes: ["23"], award_floor_cents: 1_000_000,
      award_ceiling_cents: 5_000_000, cost_sharing: false, assistance_listings: ["10.999"], open_date: addDays(today, -10),
      description: "<p>Funds ovens &amp; mixers for rural bakeries.</p><p>Second paragraph of the synopsis.</p><script>alert(1)</script>",
      eligibility_text: "Small businesses in rural areas.",
      attachments: [{ name: "NOFO.pdf", url: "https://grants.gov/e2e-finder-nofo.pdf" }, { name: "Old link", url: "http://example.com/old" }],
    };
    superuser(`do $$ begin perform set_config('app.grants_seed', 'on', true);
      ${upsert({ ...grant, close_date: firstClose })}
      ${upsert({ ...grant, close_date: movedClose })}
      ${upsert({ source_id: "e2e-finder-loan", title: LOAN, funder_name: "Synthetic Lending Office", official_url: "https://grants.gov/search-results-detail/e2e-finder-loan", instruments: ["loan"], close_date: movedClose })}
      ${upsert({ source_id: "e2e-finder-closed", title: CLOSED, funder_name: "Synthetic Coastal Agency", official_url: "https://grants.gov/search-results-detail/e2e-finder-closed", instruments: ["grant"], source_status: "closed", close_date: "2026-10-01" })}
      end $$`);
    // simulated: as the worker writes a record fetched from a mock (only fixture needs the seed's setting)
    superuser(`do $$ begin ${upsert({
      source_id: "e2e-finder-simulated", data_origin: "simulated", title: SIMULATED, funder_name: "Synthetic Labor Office", official_url: "https://grants.gov/search-results-detail/e2e-finder-simulated",
      instruments: ["cooperative_agreement"], close_date: "2030-01-15", close_at: "2030-01-15T17:00:00-05:00", close_tz: "America/New_York", close_time_basis: "stated",
    })} end $$`);
    for (const r of localQuery<{ id: number; source_id: string }>(`select id, source_id from grant_opportunities where source_id like 'e2e-finder-%'`)) ids[r.source_id] = r.id;
    base = `/clients/${clientId}/grants`;
  });
  test.afterAll(async () => {
    await removeAll();
    for (const email of [s2Email, s1Email, ownerEmail]) await deleteUserByEmail(email);
  });

  test("a search finds the grant, test data says so in the list, and other funding types show only on request", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}`);
    await openMenu(page); // UI-1: the menu's other groups are folded
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Grant Finder", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${base}$`));
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Grant Finder");
    // Phase 3 Task 3 fix round 1 (I1): a source the Finder does not list (the Federal Audit Clearinghouse, the licensed database: unavailable
    // by design, no records) never puts a line on it
    await expect(page.getByText(/Another source is (unavailable|failing)/)).toHaveCount(0);
    await expect(page.getByText(/No license/)).toHaveCount(0);
    await axe(page);

    await search(page, "rural bakery");
    const grant = row(page, GRANT);
    await expect(grant).toBeVisible();
    await expect(grant).toContainText(TEST_DATA);
    await expect(grant).toContainText("Department of Synthetic Agriculture & Food"); // entities read (T15 Minor 7)
    await expect(grant).toContainText(deadlineWords({ close_date: movedClose, close_at: null, close_time_basis: "unknown" }, null)); // test data (P1, F4)
    await expect(grant).toContainText("time not stated");
    await expect(grant).toContainText("$10,000 to $50,000");
    await expect(grant).toContainText("Test data, loaded"); // never a real source's (fix round 1, Minor 2)
    await expect(grant).not.toContainText("From Grants.gov");
    await neverLive(grant);
    await expect(row(page, LOAN)).toHaveCount(0);

    // a stated time reads as the funder stated it (F2)
    await search(page, "coastal workforce");
    const simulated = row(page, SIMULATED);
    await expect(simulated).toContainText(TEST_DATA); // simulated is test data too (F4)
    await expect(simulated).toContainText("Closes Jan 15, 2030, 5:00 PM ET (stated in the test data)"); // never "by the funder" on test data (P2)
    await neverLive(simulated);

    // the loan stays hidden until other funding types are asked for
    await search(page, "microloan");
    await expect(page.getByRole("main")).toContainText("No grant matches");
    await page.getByRole("checkbox", { name: "Show other funding types" }).check();
    await expect(page).toHaveURL(/other_types=on/);
    const loan = row(page, LOAN);
    await expect(loan).toContainText("Not a grant: loan");
    await expect(loan).toContainText(TEST_DATA);
    await neverLive(loan);
    await axe(page);

    // F4: test data never counts as Open
    await search(page, "synthetic e2e");
    for (const title of [GRANT, LOAN, CLOSED, SIMULATED]) await expect(row(page, title)).toHaveCount(1);
    // this spec's rows: another spec running beside it can have real-looking grants whose titles say "synthetic e2e" too
    for (const title of [GRANT, LOAN, CLOSED, SIMULATED]) await neverLive(row(page, title));
    await shots(page, "finder");
    await page.getByRole("group", { name: "Status" }).getByRole("checkbox", { name: "Open", exact: true }).check();
    await expect(page).toHaveURL(/status=open/);
    for (const title of [GRANT, LOAN, CLOSED, SIMULATED]) await expect(row(page, title)).toHaveCount(0);
    await page.getByRole("group", { name: "Status" }).getByRole("checkbox", { name: "Test data", exact: true }).check();
    for (const title of [GRANT, LOAN, CLOSED, SIMULATED]) await expect(row(page, title)).toHaveCount(1);
    await axe(page);
  });

  test("the grant's page: the test data banner, its source line, requirements with citations, change history and the owner's customers", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `${base}?q=${encodeURIComponent("rural bakery")}`);
    await row(page, GRANT).getByRole("link", { name: GRANT }).click();
    await expect(page).toHaveURL(new RegExp(`${base}/${ids["e2e-finder-grant"]}$`));
    await hydrated(page);
    const main = page.getByRole("main");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(GRANT);
    await expect(main.getByRole("note").filter({ hasText: TEST_DATA })).toBeVisible(); // the banner (F4)
    await expect(main).toContainText("Test data, loaded"); // the source line agrees with the banner (fix round 1, Minor 2)
    await expect(main).not.toContainText("From Grants.gov");
    await expect(main.getByRole("link", { name: "The address in the test record" })).toHaveAttribute("href", "https://grants.gov/search-results-detail/e2e-finder-grant");
    await expect(main).toContainText(deadlineWords({ close_date: movedClose, close_at: null, close_time_basis: "unknown" }, null));

    // the source's HTML as plain paragraphs: entities read, tags and the script gone (T15 Minor 7)
    const about = main.getByRole("region", { name: "About this grant" });
    await expect(about).toContainText("Funds ovens & mixers for rural bakeries.");
    await expect(about).toContainText("Second paragraph of the synopsis.");
    await expect(main).not.toContainText("alert(1)");
    await expect(main.getByRole("link", { name: "NOFO.pdf" })).toHaveAttribute("rel", "noopener noreferrer");
    await expect(main.getByRole("link", { name: "Old link" })).toHaveCount(0); // not https: its name only
    await expect(main).toContainText("Old link");

    const rules = main.getByRole("region", { name: "Requirements" });
    const applicants = rules.getByRole("listitem").filter({ hasText: "Eligible applicant codes: 23" });
    await expect(applicants.getByRole("link", { name: "Grants.gov field: Eligible Applicants" })).toHaveAttribute("href", "https://grants.gov/search-results-detail/e2e-finder-grant");
    await expect(rules.getByRole("listitem").filter({ hasText: "Award floor: $10,000.00; Award ceiling: $50,000.00" })).toContainText("Can be adjusted");
    await expect(applicants).toContainText("From the test record's own fields");

    const history = main.getByRole("region", { name: "Change history" });
    await expect(history).toContainText("The test data changed the close date on");
    await expect(history).toContainText(`Close date: ${dateWords(firstClose)} to ${dateWords(movedClose)}`);

    // R1: owners and admins reach every workspace of the client
    const check = main.getByLabel("Check eligibility for");
    await expect(check.getByRole("option")).toHaveText([ALDER, BIRCH]);
    await expect(main.getByRole("button", { name: "Check eligibility" })).toBeVisible();
    await neverLive(main);
    await axe(page);
    await shots(page, "grant-detail");
  });

  test("S1 checks eligibility for the one workspace they reach, and the customer shows as checked", async ({ page }) => {
    await loginWithMfa(page, s1);
    await open(page, `${base}/${ids["e2e-finder-grant"]}`);
    const main = page.getByRole("main");
    await expect(main.getByLabel("Check eligibility for").getByRole("option")).toHaveText([ALDER]);
    await main.getByRole("button", { name: "Check eligibility" }).click();
    await expect(main.getByRole("status").filter({ hasText: `Checked ${ALDER}` })).toContainText("Needs verification");
    const checked = main.getByRole("region", { name: "Customers checked" });
    await expect(checked.getByRole("listitem").filter({ hasText: ALDER })).toContainText("Needs verification");
    await expect(checked).not.toContainText(BIRCH);
    const [made] = localQuery<{ n: number }>(`select count(*)::int as n from grant_applications where opportunity_id = ${ids["e2e-finder-grant"]} and client_id = ${clientId}`);
    expect(made!.n).toBe(1);
    await neverLive(main);
    await axe(page);
  });

  test("a closed record says Closed on its date instead of the button; staff with no workspace get none to choose", async ({ page }) => {
    await loginWithMfa(page, s2);
    await open(page, `${base}/${ids["e2e-finder-closed"]}`);
    const main = page.getByRole("main");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(CLOSED);
    await expect(main.getByRole("note").filter({ hasText: TEST_DATA })).toBeVisible();
    await expect(main).toContainText("Closed on Oct 1, 2026");
    await expect(main.getByRole("button", { name: "Check eligibility" })).toHaveCount(0);
    await expect(main.getByLabel("Check eligibility for")).toHaveCount(0);
    await neverLive(main);
    await axe(page);

    await open(page, `${base}/${ids["e2e-finder-grant"]}`);
    await expect(main.getByLabel("Check eligibility for")).toHaveCount(0);
    await expect(main).toContainText("No grant workspace is assigned to you");
    await expect(main.getByRole("region", { name: "Customers checked" })).not.toContainText(ALDER); // S1's check, of a workspace S2 does not reach
  });

  // Fix wave B (F-B1, I-5): these records were never read in full (no detail fetch), as most are until the daily sync's budget reaches them
  test("a record not read in full says so; a filter on a field only the full record has leaves it out, says how many, and Show them adds it", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `${base}?q=${encodeURIComponent("coastal workforce")}`);
    await expect(row(page, SIMULATED)).toContainText("Details not read yet");
    await open(page, `${base}?q=${encodeURIComponent("coastal workforce")}&applicant=23`);
    await expect(row(page, SIMULATED)).toHaveCount(0);
    const note = page.getByRole("main").locator("p", { hasText: "left out by the applicant type, funding type, amount or cost sharing filter" });
    await expect(note).toHaveText("1 grant whose details are not read yet is left out by the applicant type, funding type, amount or cost sharing filter. Show them");
    await axe(page);
    await note.getByRole("link", { name: "Show them" }).click();
    await expect(page).toHaveURL(/unread=1/);
    await hydrated(page);
    await expect(row(page, SIMULATED)).toContainText("Details not read yet");
    await expect(page.getByRole("main")).toContainText("Grants whose details are not read yet are shown too.");
    await axe(page);
    await page.getByRole("main").getByRole("link", { name: "Leave them out" }).click();
    await expect(page).not.toHaveURL(/unread=1/);
    await expect(row(page, SIMULATED)).toHaveCount(0);
  });

  // Task 38 (spec §13.1, §16.1; carry 4): each screen opens with one sentence on what it is for, and the first use of "NOFO", "cost share" and
  // "Assistance Listing" on it carries its TERM_TOOLTIPS meaning; the Finder shows no assessment on a grant, only applications do
  test("Task 38: the Finder, the grant page, the application page and Find each say what they are for, and the terms of art carry their tooltips", async ({ page }) => {
    const purpose = (p: Page) => p.locator("[data-slot=page-header] p").first();
    const tip = async (term: keyof typeof TERM_TOOLTIPS, name = term) =>
      expect(page.getByRole("main").getByRole("button", { name, exact: true }).first()).toHaveAccessibleDescription(TERM_TOOLTIPS[term]);
    await loginWithMfa(page, owner);

    await open(page, `${base}?q=${encodeURIComponent("synthetic e2e")}`);
    await expect(purpose(page)).toHaveText(FINDER_PURPOSE, { useInnerText: true });
    await tip("Assistance Listing");
    await tip("cost share");
    await expect(row(page, CLOSED)).toBeVisible(); // a grant with no application
    await expect(page.getByRole("main")).not.toContainText("Grant Match");
    await expect(page.getByRole("main")).not.toContainText("points assessed");
    await axe(page);

    await open(page, `${base}/${ids["e2e-finder-grant"]}`);
    await expect(purpose(page)).toHaveText(GRANT_PURPOSE, { useInnerText: true });
    await tip("NOFO");
    await tip("cost share");
    await tip("Assistance Listing");
    await axe(page);

    // Alder's application, started by S1's check above
    const [app] = localQuery<{ id: number; workspace_id: number }>(`select id, workspace_id from grant_applications where opportunity_id = ${ids["e2e-finder-grant"]} and client_id = ${clientId}`);
    await open(page, `${base}/applications/${app!.id}`);
    await expect(purpose(page)).toHaveText(`Tracks whether ${ALDER} may apply for this grant and what to do next to get its application ready.`, { useInnerText: true });
    await page.locator("summary[aria-label='How this is calculated: Grant Match']").click();
    await tip("cost share");
    await axe(page);

    await open(page, `${base}/customers/${app!.workspace_id}/find`);
    await expect(page.getByRole("main").getByText(`Checks every open and upcoming grant against ${ALDER}'s facts at once, so you can save the ones worth pursuing.`, { exact: true })).toBeVisible();
    await axe(page);
  });

  // Phase 3 Task 45 (ruling T45-b): the California Grants Portal does not say which deadline its date is when a letter of intent is required.
  // A simulated record, as the sync writes one from a mock, with its program details as the sync sets them.
  test("a California grant whose date may be the letter-of-intent deadline says so beside the close date", async ({ page }) => {
    const ca = (sourceId: string, title: string, kind: "loi" | "not_stated") => `do $$ declare v bigint; begin
      select id into v from public.grant_opportunity_upsert('${JSON.stringify({
        source_key: "ca_grants_portal", source_id: sourceId, data_origin: "simulated", retrieved_from: "http://127.0.0.1:9", title,
        funder_name: "Synthetic California Agency", official_url: `https://www.example.ca.gov/${sourceId}`, instruments: ["grant"], source_status: "active",
        close_date: movedClose, close_date_text: `${movedClose} 16:00:00`, locations: ["CA"],
      }).replaceAll("'", "''")}'::jsonb);
      perform public.grant_program_details_set(v, '{"deadline_kind": "${kind}", "coverage": "state"}');
    end $$`;
    superuser(ca("e2e-finder-ca-loi", CA_LOI, "loi"));
    superuser(ca("e2e-finder-ca-plain", CA_PLAIN, "not_stated"));
    const made = Object.fromEntries(localQuery<{ id: number; source_id: string }>(`select id, source_id from grant_opportunities where source_key = 'ca_grants_portal' and source_id like 'e2e-finder-ca-%'`)
      .map((r) => [r.source_id, r.id]));
    await loginWithMfa(page, owner);
    await open(page, `${base}/${made["e2e-finder-ca-loi"]}`);
    const main = page.getByRole("main");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(CA_LOI);
    await expect(main.getByRole("note").filter({ hasText: TEST_DATA })).toBeVisible();
    const status = main.getByRole("region", { name: "Status and deadline" });
    await expect(status).toContainText(deadlineWords({ close_date: movedClose, close_at: null, close_time_basis: "unknown" }, null));
    await expect(status.getByText("This date may be the letter-of-intent deadline. Check the official page.", { exact: true })).toBeVisible();
    await neverLive(main);
    await axe(page);
    await shots(page, "grant-detail-ca-loi");

    // fix round 1 (M-5): a California grant whose details say not_stated shows no such line, nor does a grant with no details row
    await open(page, `${base}/${made["e2e-finder-ca-plain"]}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(CA_PLAIN);
    await expect(page.getByRole("main").getByRole("region", { name: "Status and deadline" })).toContainText("time not stated");
    await expect(page.getByRole("main")).not.toContainText("letter-of-intent");
    await open(page, `${base}/${ids["e2e-finder-grant"]}`);
    await expect(page.getByRole("main")).not.toContainText("letter-of-intent");
  });
});
