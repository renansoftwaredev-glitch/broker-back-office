import { mkdirSync } from "node:fs";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { AUTH_KIND_LABELS } from "../../src/lib/funding/authorizations";
import { LINK_COPY } from "../../src/lib/funding/link-copy";
import { type Credentials, deleteE2eAuthorizations, hydrated, localQuery, loginWithMfa, openPhase, PAGE_LOAD_MS, PDF } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, LINK_TEXTS, sealVaultFile, seedDocumentLink, signedUp } from "./users";

// Task QF-6 (QA-3 row 2, PUBLIC-F04; funding spec §13.5): a lender's name reaches the client only once the client agreed to share with that
// lender. Before, the offer cards on the client's link named each lender from the start, and still after staff recorded the client's
// revocation. Here a file at Decisions In with two published offers from two term lenders, on a link whose data-sharing box covers term
// loan lenders by kind (so the box itself names no lender): before the client agrees the cards read "Offer 1 from a lender" and "Offer 2
// from a lender" and the page holds neither name; once the client ticks the box and confirms, both cards are named without a reload; once
// staff record the revocation on the deal page (the FUN-061 path), they read "Offer {n} from a lender" again and the page holds neither
// name. Real input only: clicks and page.keyboard. Screenshots for the design record.
// Fix round 1: the numbered titles (review M2); the names without a reload on the file view and on the older link page, a deal outside the
// funding route (review M3); and Enter in the revocation's note and in "Why replace" records nothing (review concern c), each checked after
// a reload, before the button records it. Ruling EN804: the lender's disclosure waits for the same consent: a card with no lender name says
// when it opens and has no way to it, and the route refuses it to a request made anyway; once the client agrees, it is there.
const ownerEmail = "e2e-qf6-lenders-owner@example.com";
const CLIENT = "E2E QF6 Lenders";
const LANTERN = "Lantern Term Capital (Demo)";
const QUARRY = "Quarry Lending (Demo)";
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/qf-6"; // the ledger's design record: never staged
let owner: Credentials;
let clientId = 0;

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}-${test.info().project.name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
async function open(browser: Browser, token: string, width: number) {
  const page = await (await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 } })).newPage();
  await page.goto(`/d/${token}`);
  await hydrated(page);
  return page;
}
// the offer cards' titles (waiting for them), and the lender names the page holds (its HTML, the hidden words and the page's data included)
async function expectCards(page: Page, titles: string[], named: string[]) {
  const offers = page.getByRole("region", { name: LINK_COPY.offers });
  await expect(offers.getByRole("article").getByRole("heading", { level: 3 })).toHaveText(titles, { timeout: PAGE_LOAD_MS });
  const html = await page.content();
  expect([LANTERN, QUARRY].filter((n) => html.includes(n))).toEqual(named);
}
const UNNAMED = ["Offer 1 from a lender", "Offer 2 from a lender"];
// a button's name with its hidden words (an sr-only span after ": "): Chromium puts a space before the span's words, so " : " matches too
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const withHidden = (words: string, hidden: string) => new RegExp(`^${escaped(words)}\\s?: ${escaped(hidden)}$`);
const DISCLOSURE_WAITS = "The lender's disclosure opens once you agree to share with this lender.";
// the client's own request for an offer's disclosure, as the card's button makes it
const askDisclosure = (page: Page, token: string, offerId: number) => page.request.post(`/d/${token}/offers`, { data: { offerId, action: "disclosure" } });
// EN804: the first card says when its disclosure opens and has no button for it, and the route refuses it to a request made anyway
async function expectDisclosureWaits(page: Page, token: string, offerId: number) {
  const first = page.getByRole("region", { name: LINK_COPY.offers }).getByRole("article").first();
  await expect(first).toContainText(DISCLOSURE_WAITS);
  await expect(page.getByRole("button", { name: new RegExp(`^${LINK_COPY.openDisclosure}`) })).toHaveCount(0);
  const asked = await askDisclosure(page, token, offerId);
  expect([asked.status(), await asked.json()]).toEqual([404, { error: "Not found" }]);
}
// the client ticks the data-sharing box and confirms, on the page as it is (no reload)
async function agree(page: Page) {
  await page.getByRole("checkbox", { name: new RegExp(LINK_TEXTS.data_sharing.title) }).click();
  await page.getByRole("button", { name: LINK_COPY.confirm }).click();
  await expect(page.getByText(LINK_COPY.choicesSaved)).toBeVisible({ timeout: PAGE_LOAD_MS });
}

// the file: Decisions In, two published offers (submissions and offers come from the lender side, so by SQL), and the link's data-sharing
// box replaced by one covering term loan lenders (what a client is asked never changes, so the seeded box is swapped before anything); the
// bank statements already accepted; the first offer with the lender's disclosure attached. `older`: the deal is on the Renewals pipeline,
// outside the funding route, so the link shows the older page
async function offersFile(older = false) {
  const link = await seedDocumentLink(clientId);
  const deal = link.dealId;
  const [statements, sharing] = localQuery<{ id: number }>(
    `select r.id from public.document_requests r join public.document_links k on k.id = r.link_id where k.opportunity_id = ${deal} order by r.position`,
  ).map((r) => r.id);
  const scope = JSON.stringify({ lender_classes: ["Term loan lenders"], data_classes: ["Bank statements", "Application"] });
  localQuery(
    `with gone as (delete from public.document_requests where id = ${sharing} returning client_id, link_id, title, authorization_kind, text_id)
     insert into public.document_requests (client_id, link_id, kind, position, title, authorization_kind, text_id, scope) select client_id, link_id, 'authorization', 2, title, authorization_kind, text_id, '${scope}' from gone returning id`,
  );
  const lenders = localQuery<{ id: number }>(`select id from public.lenders where client_id = ${clientId} and name in ('${LANTERN}', '${QUARRY}') order by id`);
  // fix round 1 (EN804): the first offer has the lender's disclosure attached, as staff attach it. The row comes first and the offer is
  // inserted with it, since a published offer never changes (private.offers_guard); its name passes vault_documents_file_name_check (a
  // number before the extension). Round 2 (EN807): the file is really sealed, so with the client's consent the route opens it, and only
  // EN804's check can make its 404s (a row with no key is a 404 too)
  const [disclosure] = localQuery<{ id: number; storage_path: string }>(
    `insert into public.vault_documents (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, storage_path)
     select o.client_id, o.contact_id, o.id, 'lender_disclosure', 'lender-disclosure-1.pdf', 'application/pdf', ${PDF.length}, 'stored', 'staff', o.client_id || '/' || gen_random_uuid()
     from public.opportunities o where o.id = ${deal} returning id, storage_path`,
  );
  await sealVaultFile(clientId, disclosure!, "lender_disclosure", PDF);
  const offers: number[] = [];
  for (const [i, lender] of lenders.entries()) {
    const [submission] = localQuery<{ id: number }>(
      `insert into public.submissions (client_id, opportunity_id, lender_id, product, authorization_ids, status, submitted_at) values (${clientId}, ${deal}, ${lender.id}, 'Term loan', '{}', 'offer', now() - interval '3 days') returning id`,
    );
    const [offer] = localQuery<{ id: number }>(
      `insert into public.offers (client_id, opportunity_id, submission_id, amount_cents, net_disbursed_cents, total_repayment_cents, payment_cents, payment_frequency, term_months, rate_text, expires_on, published_at, disclosure_document_id)
       values (${clientId}, ${deal}, ${submission!.id}, ${6_000_000 - i * 1_000_000}, ${5_880_000 - i * 1_000_000}, 7200000, 120000, 'each week', 12, '1.2 factor', current_date + 6, now() - interval '1 day', ${i === 0 ? disclosure!.id : "null"}) returning id`,
    );
    offers.push(offer!.id);
  }
  localQuery(`update public.document_requests set status = 'accepted' where id = ${statements} returning id`);
  localQuery(
    older
      ? `update public.opportunities o set pipeline_id = s.pipeline_id, stage_id = s.id
         from (select s.id, s.pipeline_id from public.pipeline_stages s join public.pipelines p on p.id = s.pipeline_id
               where p.client_id = ${clientId} and p.key = 'renewals' order by s.position limit 1) s where o.id = ${deal} returning o.id`
      : `update public.opportunities o set stage_id = s.id from public.pipeline_stages s join public.pipelines p on p.id = s.pipeline_id
         where o.id = ${deal} and p.client_id = o.client_id and p.key = 'business_funding' and s.key = 'decisions_in' returning o.id`,
  );
  return { ...link, offers };
}

test.beforeAll(async () => {
  deleteE2eAuthorizations();
  await deleteClientsNamed(CLIENT);
  owner = await signedUp(ownerEmail, { role: "owner" });
  clientId = await createPackClient(owner, CLIENT, "funding");
  localQuery(
    `insert into public.broker_profiles (client_id, legal_name, address, phone) values (${clientId}, 'E2E QF6 Lenders LLC', '1 Main St, Springfield, IL 62701', '+15555550100')
     on conflict (client_id) do update set legal_name = excluded.legal_name returning id`,
  );
  localQuery(`insert into public.lenders (client_id, name, class, status) values (${clientId}, '${LANTERN}', 'term', 'active'), (${clientId}, '${QUARRY}', 'term', 'active') returning id`);
});
test.afterAll(async () => {
  deleteE2eAuthorizations();
  await deleteClientsNamed(CLIENT);
  await deleteUserByEmail(ownerEmail);
});

test("an offer card names its lender only while the client's data sharing covers it: Offer n from a lender before, the name after, again after a revocation", async ({ browser, page }) => {
  test.setTimeout(240_000);
  const link = await offersFile();
  const revoked = () => localQuery<{ n: number }>(`select count(*)::int as n from public.authorizations where client_id = ${clientId} and kind = 'data_sharing' and status = 'revoked'`)[0]!.n;

  // before the client agrees to share: no lender named, at 1440 and 390
  const client = await open(browser, link.token, 1440);
  const phone = await open(browser, link.token, 390);
  await shot(client, "offer-card-before-agree-1440");
  await shot(phone, "offer-card-before-agree-390");
  await expectCards(client, UNNAMED, []);
  await expectCards(phone, UNNAMED, []);
  await expect(client.getByRole("button", { name: withHidden(LINK_COPY.chooseOffer, "Offer 2 from a lender") })).toHaveCount(1); // the hidden words too
  await expectDisclosureWaits(client, link.token, link.offers[0]!);

  // the client ticks the data-sharing box and confirms: both lenders are named, without a reload
  await agree(client);
  await expectCards(client, [LANTERN, QUARRY], [LANTERN, QUARRY]);
  await expect(client.getByRole("button", { name: withHidden(LINK_COPY.openDisclosure, LANTERN) })).toBeVisible(); // EN804: now there, no reload
  await expect(client.getByText(DISCLOSURE_WAITS)).toHaveCount(0);
  const opened = await askDisclosure(client, link.token, link.offers[0]!); // round 2 (EN807): the same request now opens the file
  expect([opened.status(), typeof (await opened.json()).url]).toEqual([200, "string"]);
  await shot(client, "offer-card-shared-1440");

  // staff, on the deal page: Enter in the revocation's note records nothing, also after a reload
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginWithMfa(page, owner);
  await page.goto(`/clients/${clientId}/opportunities/${link.dealId}`);
  await hydrated(page);
  const given = () => page.getByRole("list", { name: "Authorizations given" }).getByRole("listitem").filter({ hasText: AUTH_KIND_LABELS.data_sharing });
  await openPhase(page, "Apply");
  await expect(given()).toContainText("In force");
  await given().locator("summary", { hasText: "Revoke" }).click();
  await given().getByLabel(`Note on revoking ${AUTH_KIND_LABELS.data_sharing} (optional)`).click();
  await page.keyboard.type("The client asked by phone");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(3_000); // a revocation set off by the Enter answers inside this
  await shot(page, "revocation-after-enter-1440");
  expect(revoked()).toBe(0);
  await page.reload();
  await hydrated(page);
  await openPhase(page, "Apply");
  await expect(given()).toContainText("In force");
  await client.reload();
  await hydrated(client);
  await expectCards(client, [LANTERN, QUARRY], [LANTERN, QUARRY]);

  // then the button records it (FUN-061's path): after a reload the link panel says so, and the client's page names no lender again
  await given().locator("summary", { hasText: "Revoke" }).click();
  await given().getByLabel(`Note on revoking ${AUTH_KIND_LABELS.data_sharing} (optional)`).click();
  await page.keyboard.type("The client asked by phone");
  await given().getByRole("button", { name: "Record the revocation" }).click();
  await expect(given()).toContainText("No longer in force");
  expect(revoked()).toBe(1);
  await page.reload();
  await hydrated(page);
  await openPhase(page, "Apply");
  await expect(given()).toContainText("No longer in force");
  for (const view of [client, phone]) {
    await view.reload();
    await hydrated(view);
    await expectCards(view, UNNAMED, []);
  }
  await expectDisclosureWaits(client, link.token, link.offers[0]!);
  await shot(client, "offer-card-after-revoke-1440");
  await shot(phone, "offer-card-after-revoke-390");

  // Send back to the client: Enter in Why replace sends nothing back, also after a reload; the button does, and the client reads the reason
  const statementsRow = () =>
    localQuery<{ status: string; reason: string | null }>(
      `select r.status, r.reason from public.document_requests r join public.document_links l on l.id = r.link_id where l.opportunity_id = ${link.dealId} and r.title = 'Bank statements'`,
    );
  const statements = () => page.getByRole("list", { name: "Documents asked for" }).getByRole("listitem").filter({ has: page.getByText("Bank statements", { exact: true }) });
  await openPhase(page, "Documents");
  await expect(statements()).toContainText("Accepted");
  await statements().locator("summary", { hasText: "Please replace" }).click();
  await statements().getByLabel("Why replace Bank statements").click();
  await page.keyboard.type("Page 2 is missing");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(3_000);
  await shot(page, "send-back-after-enter-1440");
  expect(statementsRow()).toEqual([{ status: "accepted", reason: null }]);
  await page.reload();
  await hydrated(page);
  await openPhase(page, "Documents");
  await expect(statements()).toContainText("Accepted");
  await statements().locator("summary", { hasText: "Please replace" }).click();
  await statements().getByLabel("Why replace Bank statements").click();
  await page.keyboard.type("Page 2 is missing");
  await statements().getByRole("button", { name: "Send back to the client" }).click();
  await expect(statements()).toContainText("Reason given: Page 2 is missing");
  expect(statementsRow()).toEqual([{ status: "replace", reason: "Page 2 is missing" }]);
  await page.reload();
  await hydrated(page);
  await openPhase(page, "Documents");
  await expect(statements()).toContainText("Asked to replace");
  await client.reload();
  await hydrated(client);
  await expect(client.locator("main")).toContainText("Page 2 is missing");
  await client.context().close();
  await phone.context().close();
});

test("on the older link page (a deal outside the funding route) the names show once the client agrees, without a reload", async ({ browser }) => {
  test.setTimeout(120_000);
  const link = await offersFile(true);
  const client = await open(browser, link.token, 1440);
  await expect(client.getByRole("heading", { level: 1 })).toHaveText(`${LINK_COPY.heading} ${CLIENT}`); // the older page, not the file view
  await expectCards(client, UNNAMED, []);
  await agree(client);
  await expectCards(client, [LANTERN, QUARRY], [LANTERN, QUARRY]);
  await shot(client, "offer-card-older-page-shared-1440");
  await client.context().close();
});
