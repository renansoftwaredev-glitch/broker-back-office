import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { DEMO_WORDS } from "../../src/lib/demo/words";
import { dayWords as day } from "../../src/lib/format";
import { MONEY_WORDS } from "../../src/lib/funding/money";
import { RENEWAL_WORDS } from "../../src/lib/funding/renewals";
import { addDays, localDate } from "../../src/lib/time";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa, openMarkFunded } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, putOnPlan, seedClosingDeal, seedDeal, seedFundedDeal, seedFundingLenders, signedUp, storeFundingConfirmation } from "./users";

// Renewals (funding F-2 spec §10.3, F2-F, C569): Mark funded with Example Capital's offer ($81,000 payback at $600 a business day, funded
// 100 days ago) sets the renewal check at the payment that reaches 50% paid down and one balance task; the Funded phase's Paid down block
// and Funding HQ say the estimate; Confirm the balance takes the lender's $31,590 (61%); the renewal email shows only with the contact's
// email marketing consent, and never on a typed demo client; Start the renewal opens a new deal at Apply, and the file leaves HQ's list.
// Expected days come from the database's own functions (G4: business days are counted in SQL). Seeded as the superuser or the service
// role. Screenshots at 1440 and 390 px go to the ledger's design record (never staged).
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/f2-f";
const CLIENT = "E2E Funding Renewals";
const DEMO = "E2E Funding Renewals Demo";
const CORE = "E2E Funding Renewals Core"; // fix round 1 (EN928, I1): a client without the lender hub
const OWNER = "e2e-renewals-owner@example.com";
const EXAMPLE = "Example Capital (Demo)";
const BUSINESS = "Acme Bakery Seven LLC";

let owner: Credentials;
let page: Page;
let clientId = 0;
let demoClient = 0;
let coreClient = 0;
const deals = { file: 0, demo: 0, core: 0, noPayback: 0, noRow: 0 };
let today = "";
let fundedOn = "";
let dates = { eligible_on: "", ask_on: "" };
let estimate = 0; // the estimate today, in whole percent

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
const headline = () => page.locator("#deal-headline");
const block = () => page.getByRole("region", { name: RENEWAL_WORDS.title, exact: true });
// a closing file with Example Capital's accepted offer on its accepted submission and the funding confirmation, Robin with an address
async function closingFile(client: number, lender: number, company: string) {
  const id = await seedClosingDeal(client, { name: `${company} funding`, product: "Merchant cash advance", ownerEmail: OWNER, company, lenderId: lender });
  await storeFundingConfirmation(client, id);
  localQuery(
    `insert into public.offers (client_id, opportunity_id, submission_id, amount_cents, net_disbursed_cents, total_repayment_cents, payment_cents, payment_every, lender_fees_cents, no_disclosure_reason, published_at, client_choice, chosen_at) select s.client_id, s.opportunity_id, s.id, 6000000, 5800000, 8100000, 60000, 'daily', 0, 'no_state_rule', now(), 'accepted', now() from public.submissions s where s.opportunity_id = ${id} returning id`,
  );
  localQuery(`update public.contacts c set email = 'robin.closing@example.com' from public.opportunities o where o.id = ${id} and c.id = o.contact_id returning c.id`);
  return id;
}
// Mark funded as the owner presses it, funded 100 days ago
async function markFunded(client: number, id: number) {
  await open(`/clients/${client}/opportunities/${id}`);
  const form = await openMarkFunded(page);
  await form.getByLabel(MONEY_WORDS.fundedOn).fill(fundedOn);
  await form.getByLabel(MONEY_WORDS.funded, { exact: true }).fill("60,000.00");
  await form.getByLabel(MONEY_WORDS.net, { exact: true }).fill("58,000.00");
  await form.getByRole("button", { name: MONEY_WORDS.mark }).click();
  await expect(page.getByRole("status").filter({ hasText: MONEY_WORDS.marked })).toBeVisible();
}
const consent = (id: number) =>
  localQuery(
    `insert into public.consents (client_id, contact_id, channel, purpose, status) select o.client_id, o.contact_id, 'email', 'marketing', 'granted' from public.opportunities o where o.id = ${id} returning id`,
  );

test.describe.serial("renewals at 50% paid down", () => {
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(180_000);
    await deleteClientsNamed(CLIENT);
    await deleteClientsNamed(DEMO);
    await deleteClientsNamed(CORE);
    owner = await signedUp(OWNER, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
    today = localDate(new Date(), "America/Chicago");
    fundedOn = addDays(today, -100);
    [dates] = localQuery<{ eligible_on: string; ask_on: string }>(`select eligible_on::text, ask_on::text from private.funding_renewal_dates('daily', '${fundedOn}', 8100000, 60000)`) as [typeof dates];
    estimate = Math.floor(
      localQuery<{ bp: number }>(`select private.paid_down_bp(least(private.funding_payments_made('daily', '${fundedOn}', '${today}')::bigint * 60000, 8100000), 8100000) as bp`)[0]!.bp / 100,
    );
    const { active } = await seedFundingLenders(clientId);
    deals.file = await closingFile(clientId, active, BUSINESS);
    // a typed demo client (DS-9): its deal sends nothing
    demoClient = await createPackClient(owner, DEMO, "funding");
    const demoLenders = await seedFundingLenders(demoClient);
    localQuery(`insert into public.demo_prospects (agency_id, client_id, business_name, trade, area) select agency_id, id, '${DEMO}', 'plumbing', 'Tampa' from public.clients where id = ${demoClient} returning id`);
    deals.demo = await closingFile(demoClient, demoLenders.active, "Demo Bakery LLC");
    // fix round 1 (EN928): a funding with no offer (our row has no payback), one with no row of ours, and a client without the lender hub
    deals.noPayback = await seedFundedDeal(owner, clientId, active, 5_000_000);
    deals.noRow = await seedFundedDeal(owner, clientId, active, 5_000_000);
    localQuery(`delete from public.funding_advances where opportunity_id = ${deals.noRow} and source = 'funded_here' returning id`);
    coreClient = await createPackClient(owner, CORE, "funding");
    await putOnPlan(coreClient, { plan_key: "starter" });
    deals.core = await seedDeal(coreClient, {
      name: "Core funded file", stageKey: "closing", pipelineKey: "business_funding", custom: { product: "Term loan" }, company: "Core Bakery LLC", contactFirst: "Robin",
      contactLast: "Core", ownerEmail: OWNER,
    });
    await storeFundingConfirmation(coreClient, deals.core);
    page = await (await browser.newContext()).newPage();
    await loginWithMfa(page, owner);
  });
  test.afterAll(async () => {
    await page?.context().close();
    await deleteClientsNamed(CLIENT);
    await deleteClientsNamed(DEMO);
    await deleteClientsNamed(CORE);
    await deleteUserByEmail(OWNER);
  });

  test("Mark funded with a schedule: the renewal check at 50% paid down, one balance task, the estimate on the deal and in HQ", async () => {
    test.setTimeout(120_000);
    await markFunded(clientId, deals.file);
    expect(localQuery<{ check: string }>(`select custom ->> 'renewal_check_on' as check from public.opportunities where id = ${deals.file}`)).toEqual([{ check: dates.eligible_on }]);
    expect(
      localQuery<{ title: string; due: string }>(
        `select title, (due_at at time zone 'America/Chicago')::date::text as due from public.tasks where opportunity_id = ${deals.file} and (title like '%renewal%' or title like '%balance%') order by id`,
      ),
    ).toEqual([{ title: `Ask ${EXAMPLE} for ${BUSINESS}'s balance`, due: dates.ask_on }]);
    await open(`/clients/${clientId}/opportunities/${deals.file}`);
    await expect(headline()).toHaveText(`Funded ${day(fundedOn)}. Renewal check ${day(dates.eligible_on)}: confirm the balance with ${EXAMPLE} first.`);
    await expect(page.getByRole("link", { name: RENEWAL_WORDS.confirm, exact: true })).toHaveAttribute("href", "#renewal");
    await expect(block()).toContainText(`About ${estimate}% paid down · an estimate from the offer's payments, not the lender's figure.`);
    await expect(block()).toContainText(`Lenders often look at a renewal at 50% paid down. Renewal check: ${day(dates.eligible_on)}.`);
    await expect(block()).toContainText(RENEWAL_WORDS.confirmFirst(EXAMPLE));
    await expect(block().getByRole("button", { name: /^Email / })).toHaveCount(0);
    await expect(block().getByRole("button")).toHaveText([RENEWAL_WORDS.confirm, RENEWAL_WORDS.start]);
    await noSideways();
    await axe(page);
    await block().screenshot({ path: `${SHOTS}/paid-down-1440.png`, animations: "disabled" });
    await open(`/clients/${clientId}/opportunities/${deals.file}`, 390);
    await expect(block()).toBeVisible();
    await noSideways();
    await axe(page);
    await block().screenshot({ path: `${SHOTS}/paid-down-390.png`, animations: "disabled" });

    // Funding HQ: today's list, the row with its estimate
    await open(`/clients/${clientId}/funding`);
    const renewals = page.getByRole("region", { name: "Renewals coming due" });
    await expect(renewals.getByRole("listitem")).toHaveCount(1);
    await expect(renewals.getByRole("listitem")).toContainText(`${BUSINESS} funding`);
    await expect(renewals.getByRole("listitem")).toContainText(`Funded with ${EXAMPLE} · about ${estimate}% paid down (estimate)`);
    await noSideways();
    await axe(page);
    await renewals.screenshot({ path: `${SHOTS}/hq-renewals-1440.png`, animations: "disabled" });
    await open(`/clients/${clientId}/funding`, 390);
    await expect(renewals.getByRole("listitem")).toContainText("paid down (estimate)");
    await noSideways();
    await axe(page);
    await renewals.screenshot({ path: `${SHOTS}/hq-renewals-390.png`, animations: "disabled" });
  });

  test("Confirm the balance: the lender's figure; the email waits for the contact's consent, then goes through the Send dialog", async () => {
    test.setTimeout(120_000);
    await open(`/clients/${clientId}/opportunities/${deals.file}`);
    await block().getByRole("button", { name: RENEWAL_WORDS.confirm }).click();
    const dialog = page.getByRole("dialog", { name: RENEWAL_WORDS.confirm });
    await expect(dialog).toContainText(RENEWAL_WORDS.hint);
    await expect(dialog.getByLabel(RENEWAL_WORDS.asOf)).toHaveValue(today);
    await axe(page);
    // a day not after the funding is refused in words
    await dialog.getByLabel(RENEWAL_WORDS.balance(EXAMPLE)).fill("31,590");
    await dialog.getByLabel(RENEWAL_WORDS.asOf).fill(fundedOn);
    await dialog.getByRole("button", { name: RENEWAL_WORDS.save }).click();
    await expect(dialog.getByRole("alert")).toHaveText("Use a day after the funded day, today or earlier.");
    await dialog.getByLabel(RENEWAL_WORDS.asOf).fill(today);
    await dialog.getByRole("button", { name: RENEWAL_WORDS.save }).click();
    await expect(dialog).toBeHidden();
    await expect(block().getByRole("status")).toHaveText(`Saved the balance ${EXAMPLE} gave you.`);
    await expect(block()).toContainText(`61% paid down · ${EXAMPLE} confirmed a $31,590 balance on ${day(today)}.`);
    expect(localQuery<{ done: boolean }>(`select done_at is not null as done from public.tasks where opportunity_id = ${deals.file} and title like 'Ask %balance'`)).toEqual([{ done: true }]);
    // due, but Robin has not agreed to emails about other funding: call, or start the renewal
    await expect(block()).toContainText("Robin has not agreed to emails about other funding. Call instead.");
    await expect(block().getByRole("button")).toHaveText([RENEWAL_WORDS.start, RENEWAL_WORDS.confirm]);
    // fix round 2 (EN929): Robin has no phone, so the headline says what its button does
    await expect(headline()).toHaveText(`Funded ${day(fundedOn)}. Start the renewal once Robin says yes.`);

    consent(deals.file);
    await open(`/clients/${clientId}/opportunities/${deals.file}`);
    await expect(headline()).toHaveText(`Funded ${day(fundedOn)}. Email Robin about a renewal next.`);
    await block().getByRole("button", { name: RENEWAL_WORDS.email("Robin") }).click();
    const email = page.getByRole("dialog", { name: RENEWAL_WORDS.email("Robin") });
    await expect(email).toContainText("Robin Closing · robin.closing@example.com");
    await expect(email).toContainText("Checking in about your business funding");
    await expect(email).toContainText("This is not an offer or an approval.");
    await noSideways();
    await axe(page);
    await email.screenshot({ path: `${SHOTS}/email-1440.png`, animations: "disabled" });
    await email.getByRole("button", { name: "Send", exact: true }).click();
    await expect(email).toBeHidden();
    await expect(block().getByRole("status")).toHaveText("Approved the email to Robin. It goes within the minute.");
    expect(localQuery<{ template: string; status: string }>(`select template, status from public.client_messages where opportunity_id = ${deals.file}`)).toEqual([
      { template: "renewal_ready", status: "queued" },
    ]);
  });

  test("a typed demo client's file says why it emails nothing, even once the renewal is due", async () => {
    test.setTimeout(120_000);
    await markFunded(demoClient, deals.demo);
    localQuery(`update public.funding_advances set balance_cents = 3159000, as_of = '${today}' where opportunity_id = ${deals.demo} and source = 'funded_here' returning id`);
    consent(deals.demo);
    await open(`/clients/${demoClient}/opportunities/${deals.demo}`);
    await expect(block()).toContainText("61% paid down");
    await expect(block()).toContainText(DEMO_WORDS.noLive);
    await expect(block().getByRole("button", { name: /^Email / })).toHaveCount(0);
  });

  // fix round 1 (EN928, I1, M9): the block's other states, each with axe at 390 px
  test("the block without the lender hub, with no payback on our row, and with no row of ours: the right words, Start the renewal", async () => {
    test.setTimeout(150_000);
    const buttons = () => block().getByRole("button");
    // with the hub, our row has no payback (funded with no offer): where to add it
    await open(`/clients/${clientId}/opportunities/${deals.noPayback}`, 390);
    await expect(block()).toContainText("Cannot estimate: our funding's row has no payback.");
    await expect(block()).toContainText(RENEWAL_WORDS.addPayback);
    await expect(buttons()).toHaveText([RENEWAL_WORDS.confirm, RENEWAL_WORDS.start]);
    await noSideways();
    await axe(page);
    await block().screenshot({ path: `${SHOTS}/no-payback-390.png`, animations: "disabled" });
    // no row of ours: Start the renewal only
    await open(`/clients/${clientId}/opportunities/${deals.noRow}`, 390);
    await expect(block()).toContainText("There is no record of our funding's payments on this file.");
    await expect(block()).not.toContainText("Lenders often look"); // no renewal check to speak of, and no email words
    await expect(buttons()).toHaveText([RENEWAL_WORDS.start]);
    await noSideways();
    await axe(page);
    await block().screenshot({ path: `${SHOTS}/no-row-390.png`, animations: "disabled" });
    // without the lender hub: the line and Start the renewal, no email words
    await markFunded(coreClient, deals.core);
    await open(`/clients/${coreClient}/opportunities/${deals.core}`, 390);
    await expect(block()).toContainText("Cannot estimate: our funding's row has no payback.");
    for (const words of ["Lenders often look", "Confirm the balance with", "has not agreed", RENEWAL_WORDS.addPayback]) await expect(block()).not.toContainText(words);
    await expect(buttons()).toHaveText([RENEWAL_WORDS.start]);
    await noSideways();
    await axe(page);
    await block().screenshot({ path: `${SHOTS}/no-hub-390.png`, animations: "disabled" });
  });

  test("Start the renewal: a new deal at Apply with the file's facts and advances; the file leaves HQ's list", async () => {
    test.setTimeout(120_000);
    await open(`/clients/${clientId}/opportunities/${deals.file}`);
    await block().getByRole("button", { name: RENEWAL_WORDS.start }).click();
    await page.waitForURL((url) => /\/opportunities\/\d+$/.test(url.pathname) && !url.pathname.endsWith(`/${deals.file}`));
    await hydrated(page);
    const renewal = Number(new URL(page.url()).pathname.split("/").at(-1));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(BUSINESS);
    await expect(headline()).toHaveText(`Renewal of the ${day(fundedOn)} funding with ${EXAMPLE}. Send the application next.`);
    expect(
      localQuery<{ name: string; stage: string; of: number; lender: string; source: string; balance: number }>(
        `select o.name, s.key as stage, (o.custom ->> 'renewal_of_deal')::bigint as of, a.lender_name as lender, a.source, a.balance_cents as balance from public.opportunities o join public.pipeline_stages s on s.id = o.stage_id join public.funding_advances a on a.opportunity_id = o.id where o.id = ${renewal}`,
      ),
    ).toEqual([{ name: `Renewal: ${BUSINESS}`, stage: "new_application", of: deals.file, lender: EXAMPLE, source: "lender", balance: 3_159_000 }]);
    // F2-H (Must fix 1): the renewal is a new application with the applicant's own link, issued, so Send the application or Copy link works
    expect(
      localQuery<{ asks: boolean; issued: boolean }>(
        `select exists (select 1 from public.document_requests r where r.link_id = l.id and r.kind = 'application') as asks, l.issued_at is not null as issued from public.document_links l where l.opportunity_id = ${renewal}`,
      ),
    ).toEqual([{ asks: true, issued: true }]);
    await axe(page);
    await shot("renewal-deal-1440");

    await open(`/clients/${clientId}/opportunities/${deals.file}`);
    await expect(block().getByRole("link", { name: `Renewal: ${BUSINESS}` })).toHaveAttribute("href", `/clients/${clientId}/opportunities/${renewal}`);
    await expect(block().getByRole("button", { name: RENEWAL_WORDS.start })).toHaveCount(0);
    await expect(headline()).toHaveText(`Funded ${day(fundedOn)}. Renewal started as a new deal.`);
    // fix round 1 (M7): Open the renewal goes to the renewal deal itself
    await expect(page.getByRole("link", { name: RENEWAL_WORDS.open, exact: true })).toHaveAttribute("href", `/clients/${clientId}/opportunities/${renewal}`);
    await open(`/clients/${clientId}/funding`);
    await expect(page.getByRole("region", { name: "Renewals coming due" })).toContainText("No renewal check is due in the next 30 days.");
  });
});
