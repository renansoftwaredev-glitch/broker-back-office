import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { dayWords } from "../../src/lib/format";
import { LINK_COPY } from "../../src/lib/funding/templates";
import { WATCH_WORDS } from "../../src/lib/funding/watch";
import { newLinkToken } from "../../src/lib/proposals/token";
import { addDays, localDate } from "../../src/lib/time";
import { axe, type Credentials, deleteE2eAuthorizations, hydrated, localQuery, loginWithMfa, menuAction, openMoveForm, phase } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, seedClosingDeal, seedFeeConsent, seedFundingLenders, seedSubmissionLenders, signedUp } from "./users";

// The 120-day watch (funding F-2 spec §8, F2-E): a business funding file that went to lenders closes under the signed fee agreement; Funding
// HQ lists it under "Closed files we are watching" (the lenders it went to that did not decline, until when, the next check); staff record
// "They funded with one of these lenders", and the fee line lands in Fees owed. On the deal, "Nothing found" at midway keeps the watch open.
// EN921: a file the client closed on their own link (Close my file) says so; a due check's card and row; the fee's next step and the Funded
// phase after a watch fee; a watch ended with nothing found still takes the fee.
// Everything is seeded as the superuser or the service role. Screenshots at 1440 and 390 px go to the ledger's design record (never staged).
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/f2-e";
const CLIENT = "E2E Funding Watch";
const OWNER = "e2e-watch-owner@example.com";
const AGREEMENT = { fee_bp: 1000, fee_basis: "funded_amount", due_business_days: 2, late_cents_per_business_day: 2500, late_max_business_days: 100, agreement_version: 1 } as const;
const EXAMPLE = "Example Capital (Demo)";

let owner: Credentials;
let page: Page;
let clientId = 0;
const deals = { fee: 0, mid: 0, close: 0 };
let token = ""; // the client's own link on the "close" file
let today = "";

async function open(path: string, width = 1440) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(path);
  await hydrated(page);
}
async function shot(name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
const noSideways = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "no sideways scroll").toBe(true);
const headline = () => page.getByRole("heading", { level: 2 }).and(page.locator("#deal-headline"));
const watches = () => page.getByRole("region", { name: WATCH_WORDS.title });

test.describe.serial("the 120-day watch on a closed business funding file", () => {
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(180_000);
    deleteE2eAuthorizations();
    await deleteClientsNamed(CLIENT);
    owner = await signedUp(OWNER, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
    today = localDate(new Date(), "America/Chicago");
    const { active } = await seedFundingLenders(clientId);
    const { third } = await seedSubmissionLenders(clientId);
    // sent to Example Capital (still open) and Third Lender (declined), under Robin's signed fee agreement
    deals.fee = await seedClosingDeal(clientId, { name: "Brightline equipment", product: "Merchant cash advance", ownerEmail: OWNER, company: "Brightline Plumbing LLC (Demo)", lenderId: active, status: "submitted" });
    localQuery(
      `insert into public.submissions (client_id, opportunity_id, lender_id, product, authorization_ids, status, decline_code, submitted_at) values (${clientId}, ${deals.fee}, ${third}, 'Merchant cash advance', '{}', 'declined', 'credit', now()) returning id`,
    );
    await seedFeeConsent(clientId, deals.fee, AGREEMENT);
    // a second file, closed already (as moving it to Changed Mind closes it)
    deals.mid = await seedClosingDeal(clientId, { name: "Lakeshore truck", product: "Merchant cash advance", ownerEmail: OWNER, company: "Lakeshore Bakery LLC (Demo)", lenderId: active, status: "submitted" });
    await seedFeeConsent(clientId, deals.mid, AGREEMENT);
    localQuery(
      `update public.opportunities o set stage_id = s.id, status = 'lost', closed_at = now() from public.pipeline_stages s where o.id = ${deals.mid} and s.pipeline_id = o.pipeline_id and s.key = 'changed_mind' returning o.id`,
    );
    // a third file, with the client's own link (one document asked), which the client closes there
    deals.close = await seedClosingDeal(clientId, { name: "Northside van", product: "Merchant cash advance", ownerEmail: OWNER, company: "Northside Movers LLC (Demo)", lenderId: active, status: "submitted" });
    await seedFeeConsent(clientId, deals.close, AGREEMENT);
    const link = newLinkToken();
    token = link.token;
    localQuery(
      `with l as (insert into public.document_links (client_id, contact_id, opportunity_id, token_hash, expires_at)
                  select client_id, contact_id, id, decode('${link.hash.slice(2)}', 'hex'), now() + interval '14 days' from public.opportunities where id = ${deals.close} returning id, client_id)
       insert into public.document_requests (client_id, link_id, kind, position, title, class, scope) select client_id, id, 'document', 1, 'Bank statements', 'bank_statement', '{}' from l returning id`,
    );
    page = await (await browser.newContext()).newPage();
    await loginWithMfa(page, owner);
  });
  test.afterAll(async () => {
    await page?.context().close();
    deleteE2eAuthorizations();
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(OWNER);
  });

  test("closing the file opens the watch: the lost headline names it, and Funding HQ lists it", async () => {
    await open(`/clients/${clientId}/opportunities/${deals.fee}`);
    const move = await openMoveForm(page);
    await move.getByLabel("Move to stage").selectOption({ label: "Changed Mind" });
    await move.getByRole("button", { name: "Move", exact: true }).click();
    await expect(move.getByRole("status").filter({ hasText: /^Moved to / })).toHaveText("Moved to Changed Mind.");
    const ends = dayWords(addDays(today, 120));
    await open(`/clients/${clientId}/opportunities/${deals.fee}`);
    // F2-J (ruling EN941, 7): the watch's next check and its day
    await expect(headline()).toHaveText(`Closed: Changed Mind. Watching until ${ends} for funding from ${EXAMPLE}. Midway check due ${dayWords(addDays(today, 60))}.`);
    await expect(page.getByRole("link", { name: WATCH_WORDS.record })).toHaveAttribute("href", "#panel-watch");
    // the two tasks, for the deal's owner: midway and on the last day
    expect(
      localQuery<{ title: string; local: string }>(
        `select title, to_char(due_at at time zone 'America/Chicago', 'YYYY-MM-DD HH24:MI') as local from public.tasks where opportunity_id = ${deals.fee} and title like '%Brightline%' order by due_at`,
      ),
    ).toEqual([
      { title: `Ask ${EXAMPLE} whether Brightline Plumbing LLC (Demo) funded with them`, local: `${addDays(today, 60)} 17:00` },
      { title: `Last check for Brightline Plumbing LLC (Demo): did it fund with ${EXAMPLE}? The 120 days end today.`, local: `${addDays(today, 120)} 17:00` },
    ]);
    await noSideways();
    await axe(page);
    await shot("lost-1440");
    await open(`/clients/${clientId}/opportunities/${deals.fee}`, 390);
    await expect(headline()).toContainText("Watching until");
    await noSideways();
    await axe(page);
    await shot("lost-390");

    await open(`/clients/${clientId}/funding`);
    const list = watches();
    await expect(list).toContainText(WATCH_WORDS.lead);
    const row = list.getByRole("listitem").filter({ hasText: "Brightline Plumbing LLC (Demo)" });
    await expect(row).toContainText(`Sent to ${EXAMPLE} · watching until ${ends}`); // Third Lender declined, so it is not watched
    await expect(row).toContainText(`Midway check due ${dayWords(addDays(today, 60))}`);
    await expect(row.getByRole("button", { name: `${WATCH_WORDS.record} for Brightline Plumbing LLC (Demo)` })).toBeVisible();
    await noSideways();
    await axe(page);
    await shot("hq-1440");
    await open(`/clients/${clientId}/funding`, 390);
    await expect(watches().getByRole("listitem")).toHaveCount(2);
    await noSideways();
    await axe(page);
    await shot("hq-390");
  });

  test("they funded with one of these lenders: the fee line lands in Fees owed", async () => {
    await open(`/clients/${clientId}/funding`);
    await watches().getByRole("button", { name: `${WATCH_WORDS.record} for Brightline Plumbing LLC (Demo)` }).click();
    const dialog = page.getByRole("dialog", { name: WATCH_WORDS.dialog });
    await dialog.getByLabel(WATCH_WORDS.funded).check();
    await expect(dialog.getByLabel(WATCH_WORDS.lender).locator("option")).toHaveText([EXAMPLE]);
    await expect(dialog.getByLabel(WATCH_WORDS.fundedOn)).toHaveValue(today);
    await dialog.getByLabel(WATCH_WORDS.amount).fill("50,000");
    await axe(page);
    await shot("dialog-1440");
    await dialog.getByRole("button", { name: WATCH_WORDS.save }).click();
    await expect(dialog.getByRole("status")).toHaveText(WATCH_WORDS.savedFee("Brightline Plumbing LLC (Demo)", EXAMPLE));
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(dialog).toBeHidden();
    const fees = page.getByRole("region", { name: "Fees owed" });
    const fee = fees.getByRole("listitem").filter({ hasText: "Brightline Plumbing LLC (Demo)" });
    await expect(fee).toContainText("$5,000 fee");
    await expect(fee).toContainText("Not billed yet");
    await expect(watches().getByRole("listitem").filter({ hasText: "Brightline Plumbing LLC (Demo)" })).toHaveCount(0); // the watch ended
    await open(`/clients/${clientId}/opportunities/${deals.fee}`);
    // EN921 (I1): the fee's next step after the watch's line (the owner holds the money grant)
    await expect(headline()).toHaveText(
      new RegExp(`^Closed: Changed Mind\\. Funded with Example Capital \\(Demo\\) on ${dayWords(today)}: fee line made\\. Bill the \\$5,000 fee in FastAppPros next: due [A-Z][a-z]{2} \\d{1,2}, \\d{4}\\.$`),
    );
    await expect(page.getByRole("link", { name: "Record the bill you sent" })).toBeVisible(); // the fee's own path (F2-A)
    // EN921 (M2): the sixth phase says who funded it, not "Not funded yet"; F2-L (C587): named Closing, as nothing was marked funded here
    await expect(phase(page, "Closing")).toContainText(`Funded with ${EXAMPLE} on ${dayWords(today)} (120-day watch)`);
    await expect(phase(page, "Closing")).not.toContainText("Not funded yet");
  });

  test("on the deal: Nothing found at midway closes only the midway task, and the watch stays open", async () => {
    await open(`/clients/${clientId}/opportunities/${deals.mid}`);
    await page.getByRole("link", { name: WATCH_WORDS.record }).click();
    const panel = page.getByRole("region", { name: WATCH_WORDS.dialog });
    await panel.getByLabel(WATCH_WORDS.nothing).check();
    await panel.getByRole("button", { name: WATCH_WORDS.save }).click();
    const ends = dayWords(addDays(today, 120));
    await expect(panel.getByRole("status")).toHaveText(WATCH_WORDS.savedMidway(ends));
    // EN921 (M3): the hint now says Nothing found ends the watch only from the last day on; a second press saves nothing new
    await expect(panel).toContainText(`The midway check is saved. From ${ends} on, Nothing found ends the watch.`);
    await panel.getByLabel(WATCH_WORDS.nothing).check();
    await panel.getByRole("button", { name: WATCH_WORDS.save }).click();
    await expect(panel.getByRole("status")).toHaveText(WATCH_WORDS.savedAlready);
    // F2-J (ruling EN941, 7): the midway check saved, the headline names the last check and its day, and Record what you found waits for it
    await expect(headline()).toHaveText(`Closed: Changed Mind. Watching until ${ends} for funding from ${EXAMPLE}. Last check due ${ends}.`);
    await expect(page.getByRole("link", { name: WATCH_WORDS.record })).toHaveCount(0);
    expect(localQuery<{ title: string; done: boolean }>(`select title, done_at is not null as done from public.tasks where opportunity_id = ${deals.mid} and title like '%Lakeshore%' order by due_at`)).toEqual([
      { title: `Ask ${EXAMPLE} whether Lakeshore Bakery LLC (Demo) funded with them`, done: true },
      { title: `Last check for Lakeshore Bakery LLC (Demo): did it fund with ${EXAMPLE}? The 120 days end today.`, done: false },
    ]);
    await open(`/clients/${clientId}/funding`);
    await expect(watches().getByRole("listitem").filter({ hasText: "Lakeshore Bakery LLC (Demo)" })).toContainText(`Last check due ${ends}`);
  });

  test("EN921 (M9): the client closes the file on their link: the headline says so; a check falls due: the card, the row, the dialog at 390", async ({ browser }) => {
    const client = await (await browser.newContext({ viewport: { width: 390, height: 900 } })).newPage();
    await client.goto(`/d/${token}`);
    await hydrated(client);
    await client.getByRole("button", { name: LINK_COPY.closeFile }).click();
    await client.getByRole("dialog", { name: LINK_COPY.closeTitle }).getByRole("button", { name: LINK_COPY.closeConfirm }).click();
    await expect(client.getByRole("heading", { name: LINK_COPY.closedTitle })).toBeVisible();
    await client.context().close();
    await open(`/clients/${clientId}/opportunities/${deals.close}`);
    await expect(headline()).toHaveText(
      `Closed: Changed Mind (closed by the client). Watching until ${dayWords(addDays(today, 120))} for funding from ${EXAMPLE}. Midway check due ${dayWords(addDays(today, 60))}.`,
    );

    // 61 days on: the midway check is a day past due
    localQuery(`update public.funding_watches set starts_on = starts_on - 61, ends_on = ends_on - 61 where opportunity_id = ${deals.close} returning id`);
    await open(`/clients/${clientId}/funding`);
    const card = page.getByRole("region", { name: /^Needs you/ }).getByRole("listitem").filter({ hasText: "check due" });
    await expect(card.getByRole("link", { name: `${WATCH_WORDS.cardAction}: ${WATCH_WORDS.card}, 1 check due` })).toHaveAttribute("href", "#watches");
    await expect(card).toContainText(`Ask ${EXAMPLE} whether Northside Movers LLC (Demo) funded with them.`);
    const row = watches().getByRole("listitem").filter({ hasText: "Northside Movers LLC (Demo)" });
    await expect(row).toContainText(`Midway check was due ${dayWords(addDays(today, -1))}`);
    await axe(page);
    await shot("hq-due-1440");
    await open(`/clients/${clientId}/funding`, 390);
    await watches().getByRole("button", { name: `${WATCH_WORDS.record} for Northside Movers LLC (Demo)` }).click();
    const dialog = page.getByRole("dialog", { name: WATCH_WORDS.dialog });
    await dialog.getByLabel(WATCH_WORDS.funded).check();
    // EN921 (M4): the funded day is at most today and the watch's last day
    await expect(dialog.getByLabel(WATCH_WORDS.fundedOn)).toHaveAttribute("max", today);
    await noSideways();
    await axe(page);
    await shot("dialog-390");
  });

  test("EN921 (M5): a watch ended with nothing found still takes the fee, from the deal", async () => {
    localQuery(`update public.funding_watches set outcome = 'none', outcome_on = '${today}' where opportunity_id = ${deals.mid} returning id`);
    await open(`/clients/${clientId}/opportunities/${deals.mid}`);
    await expect(headline()).toContainText(`Closed: Changed Mind. Watch ended ${dayWords(today)}: nothing found.`);
    await menuAction(page, /^More actions for /, WATCH_WORDS.record);
    const panel = page.getByRole("region", { name: WATCH_WORDS.dialog });
    await expect(panel.getByLabel(WATCH_WORDS.nothing)).toHaveCount(0); // it already ended with nothing found
    await panel.getByLabel(WATCH_WORDS.funded).check();
    await panel.getByLabel(WATCH_WORDS.amount).fill("40,000");
    await panel.getByRole("button", { name: WATCH_WORDS.save }).click();
    await expect(panel.getByRole("status")).toHaveText(WATCH_WORDS.savedFee("Lakeshore Bakery LLC (Demo)", EXAMPLE));
    await expect(headline()).toContainText(`Funded with ${EXAMPLE} on ${dayWords(today)}: fee line made.`);
  });
});
