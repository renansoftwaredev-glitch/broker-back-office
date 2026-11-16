import { expect, type Page, test } from "@playwright/test";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp, superuser } from "./users";

// The Knowledge page (grant intelligence Phase 3 Task 8, spec §7.2, §7.4, §15.6, §16.1, §16.3; F4; ruling T7-h). This spec's owner, admin A1
// and staff S1 join the suite's single agency. beforeAll writes four of the agency's documents as the superuser, each version through the
// service role's grant_knowledge_version_save (official_documents approved for the run, put back afterwards): a fixture cost-sharing guide,
// reviewed as public domain (app.grants_seed on, as the seed scripts write test data); an indirect-cost notice whose version was saved while
// it waited for its licence review (link only, so only its headings are kept); a guide whose last re-check got a 404; and a handbook read on a
// mirror. S1 finds the guide with its licence and retrieval date, gets the no-hit words, and has no Add a source or licence form. A1 adds a
// source and sees it waiting for licence review (the owner is told), records the notice's licence check, after which the notice is
// searchable and its fetch queued (dedupe fetch_doc:<id>), and sees the failed re-check and the mirror under "unofficial mirror". axe passes
// in every state; screenshots go to the plan's own folder (git-ignored, never staged).
const ownerEmail = "e2e-grant-knowledge-owner@example.com";
const a1Email = "e2e-grant-knowledge-a1@example.com";
const s1Email = "e2e-grant-knowledge-s1@example.com";
const CLIENT = "E2E Grant Knowledge";
const PREFIX = "https://www.nsf.gov/e2e-knowledge";
const GUIDE = "Cost Sharing Guide (synthetic e2e)";
const NOTICE = "Indirect Cost Notice (synthetic e2e)";
const FAILED = "Program Rules (synthetic e2e)";
const MIRRORED = "Mirrored Handbook (synthetic e2e)";
const ADDED = "Added Policy (synthetic e2e)";
const MIRROR_URL = "https://mirror.example.org/e2e-knowledge/handbook.pdf";
const NO_HIT = "Nothing found. Search uses exact words; try the funder's own term.";
const SHOTS = ".superpowers/sdd/2026-11-15-grant-intelligence-phase-3/screens";
const APPROVAL = "approved_by, approved_at, terms_reviewed_at, terms_url, license_note";
let docsBefore: Record<string, unknown> = {};
let owner: Credentials;
let a1: Credentials;
let s1: Credentials;
let clientId = 0;
let base = "";

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}

async function shots(page: Page, name: string) {
  const style = "nextjs-portal { display: none !important; }";
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style });
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${SHOTS}/${name}-phone.png`, fullPage: true, animations: "disabled", style });
  if (size) await page.setViewportSize(size);
}

async function search(page: Page, words: string) {
  const form = page.getByRole("search", { name: "Search the documents" });
  await form.getByRole("searchbox", { name: "Words to find" }).fill(words);
  await form.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`\\?q=${encodeURIComponent(words).replaceAll("%20", "\\+")}`));
}

const itemId = (title: string) => localQuery<{ id: number }>(`select id from grant_knowledge_items where title = '${title}'`)[0]!.id;
const sql = (v: unknown) => `'${JSON.stringify(v).replaceAll("'", "''")}'::jsonb`;
// a version of the document, through the service role's writer (it stores text only when the licence allows it)
const version = (title: string, origin: string, sections: [heading: string, kind: string, text: string][]) => `perform public.grant_knowledge_version_save(${sql({
  url_fetched: `${PREFIX}/doc`, http_status: 200, mime: "text/html", bytes: 100, raw_sha256: "a".repeat(64), text_hash: "b".repeat(64), text_status: "read", pages: 1,
  page_starts: [0], retrieved_from: "https://www.nsf.gov", data_origin: origin,
  sections: sections.map(([heading, section_kind, text], n) => ({ section_no: n, heading, section_kind, page_from: 1, page_to: 1, char_start: 0, char_end: text.length, section_hash: "c".repeat(64), text })),
})} || jsonb_build_object('item_id', (select id from public.grant_knowledge_items where title = '${title}')))`;

async function removeAll() {
  superuser(`delete from public.grant_jobs where kind = 'fetch_official_document'
             and (payload ->> 'item_id')::bigint in (select id from public.grant_knowledge_items where source_url like '${PREFIX}/%')`);
  superuser(`delete from public.grant_knowledge_items where source_url like '${PREFIX}/%'`);
  await deleteClientsNamed(CLIENT);
}

test.describe.serial("grant knowledge", () => {
  test.beforeAll(async () => {
    await removeAll(); // left by an interrupted run
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
    a1 = await signedUp(a1Email, { role: "admin" });
    s1 = await signedUp(s1Email, { role: "staff", clientIds: [clientId] });
    base = `/clients/${clientId}/grants/knowledge`;
    docsBefore = localQuery<Record<string, unknown>>(`select ${APPROVAL} from grant_sources where key = 'official_documents'`)[0] ?? {};
    superuser(`update grant_sources set approved_at = now(), approved_by = (select id from auth.users where email = '${ownerEmail}') where key = 'official_documents'`);
    const agency = `(select agency_id from clients where id = ${clientId})`;
    const reviewer = `(select id from auth.users where email = '${ownerEmail}')`;
    const insert = (title: string, path: string, status: string, o: { reviewed?: boolean; origin?: string; mirror?: string } = {}) => `
      insert into public.grant_knowledge_items (owner_agency_id, scope, doc_type, title, source_url, mirror_url, licence_status, licence_basis, max_quote_words,
                                                evidence_label, reviewed_by, reviewed_at, data_origin, retrieved_from)
      values (${agency}, 'global', 'policy_guide', '${title}', '${PREFIX}/${path}', ${o.mirror ? `'${o.mirror}'` : "null"}, '${status}',
              ${status === "public_domain_us_gov" ? "'17 U.S.C. 105; federal notice from www.nsf.gov'" : "null"}, ${status === "link_only" ? 0 : "null"},
              '${o.mirror ? "verified_mirror" : "verified"}', ${o.reviewed === false ? "null" : reviewer}, ${o.reviewed === false ? "null" : "now()"},
              '${o.origin ?? "live"}', 'https://www.nsf.gov');`;
    superuser(`do $$ begin perform set_config('app.grants_seed', 'on', true);
      ${insert(GUIDE, "guide.pdf", "public_domain_us_gov", { origin: "fixture" })}
      ${version(GUIDE, "fixture", [["Cost sharing", "budget", "Cost sharing is not required for this program."]])};
      ${insert(NOTICE, "indirect.pdf", "link_only", { reviewed: false })}
      ${version(NOTICE, "live", [["Indirect cost rates", "budget", "Indirect cost rates follow the negotiated agreement."]])};
      ${insert(FAILED, "rules.pdf", "public_domain_us_gov")}
      ${version(FAILED, "live", [["Program rules", "other", "The program rules are set each year."]])};
      ${insert(MIRRORED, "handbook.pdf", "link_only", { mirror: MIRROR_URL })}
      update public.grant_knowledge_items set last_checked_at = '2026-11-14T17:00:00Z', last_check_code = 'http_404' where title = '${FAILED}';
    end $$`);
  });
  test.afterAll(async () => {
    superuser(`update grant_sources s set (${APPROVAL}) = (select ${APPROVAL} from jsonb_populate_record(null::grant_sources, ${sql(docsBefore)}))
               where s.key = 'official_documents'`);
    await removeAll();
    for (const email of [a1Email, s1Email, ownerEmail]) await deleteUserByEmail(email);
  });

  test("staff search the documents and see each hit's licence and retrieval date; no hit says how to search; staff add nothing", async ({ page }) => {
    test.setTimeout(90_000); // screenshots at two widths
    await loginWithMfa(page, s1);
    await open(page, `/clients/${clientId}`);
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Knowledge", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${base}$`));
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Knowledge");
    await expect(page.getByText("Add a source")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Record the licence check/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Check again/ })).toHaveCount(0);

    await search(page, "cost sharing");
    const results = page.getByRole("region", { name: "Results for “cost sharing”" });
    const hit = results.getByRole("listitem").filter({ hasText: GUIDE });
    await expect(hit).toContainText("Section: Cost sharing");
    await expect(hit.getByRole("button", { name: "Public domain" })).toBeVisible();
    await expect(hit).toContainText(/Retrieved [A-Z][a-z]{2} \d{1,2}, \d{4}/);
    await expect(hit.getByText("Test data: not a real document")).toBeVisible(); // F4: a fixture says so
    await expect(hit.locator("strong").first()).toHaveText("Cost");
    await expect(hit.getByRole("link", { name: /^Official page/ })).toHaveAttribute("href", `${PREFIX}/guide.pdf`);
    await expect(results.getByText(NOTICE)).toHaveCount(0); // waiting for its licence review: not searched
    await axe(page);
    await shots(page, "knowledge-search");

    await search(page, "zzqv nonexistent words");
    await expect(page.locator("[data-slot=empty-state]")).toHaveText(NO_HIT, { useInnerText: true });
    await axe(page);
  });

  test("an admin adds a source: it waits for its licence review, and the owner is told", async ({ page }) => {
    await loginWithMfa(page, a1);
    await open(page, base);
    const documents = page.getByRole("region", { name: "Documents" });
    await documents.locator("summary", { hasText: "Add a source" }).click();
    await documents.getByRole("textbox", { name: "Document name" }).fill(ADDED);
    await documents.getByRole("textbox", { name: "Official address" }).fill(`${PREFIX}/added.pdf`);
    await documents.getByRole("combobox", { name: "Kind of document" }).selectOption({ label: "Policy guide" });
    await axe(page);
    await documents.getByRole("button", { name: "Add the source" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Added." })).toHaveText("Added. It is in the list below, waiting for its licence review.");
    const row = page.getByRole("listitem", { name: ADDED });
    await expect(row.getByRole("button", { name: "Waiting for licence review" })).toBeVisible();
    await expect(row.getByText("Not fetched yet")).toBeVisible();
    expect(localQuery<{ n: number }>(`select count(*)::int as n from notifications n join auth.users u on u.id = n.user_id
      where u.email = '${ownerEmail}' and n.text = 'A knowledge item is waiting for licence review: ${ADDED}.' and n.link like '%/grants/knowledge'`)[0]!.n).toBe(1);
    await axe(page);
  });

  test("an admin records the licence check of a document that waits: it becomes searchable, and its fetch is queued", async ({ page }) => {
    test.setTimeout(90_000); // screenshots at two widths
    await loginWithMfa(page, a1);
    await open(page, base);
    await search(page, "indirect cost");
    await expect(page.locator("[data-slot=empty-state]")).toHaveText(NO_HIT, { useInnerText: true }); // not searched before its licence check

    const row = page.getByRole("listitem", { name: NOTICE });
    await expect(row.getByRole("button", { name: "Waiting for licence review" })).toBeVisible();
    await row.locator("summary", { hasText: "Record the licence check" }).click();
    // a federal body's page starts on Public domain, with its basis written out
    await expect(row.getByRole("radio", { name: /^Public domain/ })).toBeChecked();
    await expect(row.getByRole("textbox", { name: "Basis" })).toHaveValue("17 U.S.C. 105; federal notice from www.nsf.gov");
    await axe(page);
    await row.getByRole("button", { name: `Record the licence check: ${NOTICE}` }).click();
    await expect(row.getByRole("button", { name: "Public domain" })).toBeVisible();
    await expect(row.getByRole("button", { name: `Check again: ${NOTICE}` })).toBeVisible();
    await expect(row).toBeFocused();
    const id = itemId(NOTICE);
    expect(localQuery<{ n: number }>(`select count(*)::int as n from grant_jobs where kind = 'fetch_official_document' and dedupe_key = 'fetch_doc:${id}'
      and payload = '{"item_id": ${id}}'::jsonb and status in ('queued', 'running', 'done', 'failed')`)[0]!.n).toBe(1);

    await search(page, "indirect cost");
    const hit = page.getByRole("region", { name: "Results for “indirect cost”" }).getByRole("listitem").filter({ hasText: NOTICE });
    await expect(hit).toContainText("Section: Indirect cost rates");
    await expect(hit.getByRole("button", { name: "Public domain" })).toBeVisible();
    await axe(page);
    await shots(page, "knowledge");
  });

  test("a failed re-check shows its date; a mirrored document keeps its official page as the source", async ({ page }) => {
    await loginWithMfa(page, a1);
    await open(page, base);
    const failed = page.getByRole("listitem", { name: FAILED });
    await expect(failed).toContainText("Could not re-check on Nov 14, 2026 (the page was not found)");
    const mirrored = page.getByRole("listitem", { name: MIRRORED });
    await expect(mirrored.getByText(/^Source:/)).toBeVisible();
    await expect(mirrored.getByText(/^Source:/).getByRole("link")).toHaveAttribute("href", `${PREFIX}/handbook.pdf`);
    const mirror = mirrored.getByText(/unofficial mirror/);
    await expect(mirror.getByRole("link")).toHaveAttribute("href", MIRROR_URL);
    await expect(mirrored.locator(`a[href="${MIRROR_URL}"]`)).toHaveCount(1); // the mirror only under "unofficial mirror"
    await axe(page);
  });
});
