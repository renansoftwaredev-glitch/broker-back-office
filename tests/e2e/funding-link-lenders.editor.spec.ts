import { mkdirSync } from "node:fs";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { AUTH_KIND_LABELS } from "../../src/lib/funding/authorizations";
import { LINK_COPY } from "../../src/lib/funding/link-copy";
import { type Credentials, deleteE2eAuthorizations, hydrated, localQuery, loginWithMfa, openPhase, PAGE_LOAD_MS } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, LINK_TEXTS, seedDocumentLink, signedUp } from "./users";

// Task QF-6 (QA-3 row 2, PUBLIC-F04; funding spec §13.5): a lender's name reaches the client only once the client agreed to share with that
// lender. Before, the offer cards on the client's link named each lender from the start, and still after staff recorded the client's
// revocation. Here a file at Decisions In with two published offers from two term lenders, on a link whose data-sharing box covers term
// loan lenders by kind (so the box itself names no lender): before the client agrees each card reads "A lender" and the page holds neither
// name; once the client ticks the box and confirms, both cards are named; once staff record the revocation on the deal page (the FUN-061
// path), both read "A lender" again and the page holds neither name. Real input only: clicks and page.keyboard. Screenshots for the design
// record.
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
// the offer cards' titles, and whether the page (its HTML, the hidden words and the page's data included) holds either lender's name
async function cards(page: Page) {
  const offers = page.getByRole("region", { name: LINK_COPY.offers });
  await expect(offers.getByRole("article")).toHaveCount(2);
  const html = await page.content();
  return { titles: await offers.getByRole("article").getByRole("heading", { level: 3 }).allInnerTexts(), named: [LANTERN, QUARRY].filter((n) => html.includes(n)) };
}

// the file: Decisions In, two published offers (submissions and offers come from the lender side, so by SQL), and the link's data-sharing
// box replaced by one covering term loan lenders (what a client is asked never changes, so the seeded box is swapped before anything)
async function offersFile() {
  const link = await seedDocumentLink(clientId);
  const deal = link.dealId;
  const [, sharing] = localQuery<{ id: number }>(
    `select r.id from public.document_requests r join public.document_links k on k.id = r.link_id where k.opportunity_id = ${deal} order by r.position`,
  ).map((r) => r.id);
  const scope = JSON.stringify({ lender_classes: ["Term loan lenders"], data_classes: ["Bank statements", "Application"] });
  localQuery(
    `with gone as (delete from public.document_requests where id = ${sharing} returning client_id, link_id, title, authorization_kind, text_id)
     insert into public.document_requests (client_id, link_id, kind, position, title, authorization_kind, text_id, scope) select client_id, link_id, 'authorization', 2, title, authorization_kind, text_id, '${scope}' from gone returning id`,
  );
  const lenders = localQuery<{ id: number }>(`select id from public.lenders where client_id = ${clientId} and name in ('${LANTERN}', '${QUARRY}') order by id`);
  for (const [i, lender] of lenders.entries()) {
    const [submission] = localQuery<{ id: number }>(
      `insert into public.submissions (client_id, opportunity_id, lender_id, product, authorization_ids, status, submitted_at) values (${clientId}, ${deal}, ${lender.id}, 'Term loan', '{}', 'offer', now() - interval '3 days') returning id`,
    );
    localQuery(
      `insert into public.offers (client_id, opportunity_id, submission_id, amount_cents, net_disbursed_cents, total_repayment_cents, payment_cents, payment_frequency, term_months, rate_text, expires_on, published_at)
       values (${clientId}, ${deal}, ${submission!.id}, ${6_000_000 - i * 1_000_000}, ${5_880_000 - i * 1_000_000}, 7200000, 120000, 'each week', 12, '1.2 factor', current_date + 6, now() - interval '1 day') returning id`,
    );
  }
  localQuery(
    `update public.opportunities o set stage_id = s.id from public.pipeline_stages s join public.pipelines p on p.id = s.pipeline_id
     where o.id = ${deal} and p.client_id = o.client_id and p.key = 'business_funding' and s.key = 'decisions_in' returning o.id`,
  );
  return link;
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

test("an offer card names its lender only while the client's data sharing covers it: A lender before, the name after, A lender after a revocation", async ({ browser, page }) => {
  test.setTimeout(180_000);
  const link = await offersFile();

  // before the client agrees to share: no lender named, at 1440 and 390
  const client = await open(browser, link.token, 1440);
  const phone = await open(browser, link.token, 390);
  await shot(client, "offer-card-before-agree-1440");
  await shot(phone, "offer-card-before-agree-390");
  expect(await cards(client)).toEqual({ titles: ["A lender", "A lender"], named: [] });
  expect(await cards(phone)).toEqual({ titles: ["A lender", "A lender"], named: [] });

  // the client ticks the data-sharing box and confirms: both lenders are named
  await client.getByRole("checkbox", { name: new RegExp(LINK_TEXTS.data_sharing.title) }).click();
  await client.getByRole("button", { name: LINK_COPY.confirm }).click();
  await expect(client.getByText(LINK_COPY.choicesSaved)).toBeVisible({ timeout: PAGE_LOAD_MS });
  await client.reload();
  await hydrated(client);
  expect(await cards(client)).toEqual({ titles: [LANTERN, QUARRY], named: [LANTERN, QUARRY] });
  await shot(client, "offer-card-shared-1440");

  // staff record the client's revocation on the deal page (FUN-061's path)
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginWithMfa(page, owner);
  await page.goto(`/clients/${clientId}/opportunities/${link.dealId}`);
  await hydrated(page);
  const given = (await openPhase(page, "Apply")).getByRole("list", { name: "Authorizations given" }).getByRole("listitem").filter({ hasText: AUTH_KIND_LABELS.data_sharing });
  await expect(given).toContainText("In force");
  await given.locator("summary", { hasText: "Revoke" }).click();
  await given.getByLabel(`Note on revoking ${AUTH_KIND_LABELS.data_sharing} (optional)`).click();
  await page.keyboard.type("The client asked by phone");
  await given.getByRole("button", { name: "Record the revocation" }).click();
  await expect(given).toContainText("No longer in force");

  // the client's page: A lender again, and neither name anywhere in it
  for (const view of [client, phone]) {
    await view.reload();
    await hydrated(view);
    expect(await cards(view)).toEqual({ titles: ["A lender", "A lender"], named: [] });
  }
  await shot(client, "offer-card-after-revoke-1440");
  await shot(phone, "offer-card-after-revoke-390");
  await client.context().close();
  await phone.context().close();
});
