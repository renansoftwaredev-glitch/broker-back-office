import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { ADVANCE_WORDS } from "../../src/lib/funding/advances";
import { claimProblems } from "../../src/lib/funding/claims";
import { dayWords } from "../../src/lib/funding/lenders";
import { FEE_WORDS, MONEY_WORDS, NO_FEE_TEXT } from "../../src/lib/funding/money";
import { OFFER_WORDS } from "../../src/lib/funding/offers";
import { READINESS_LABEL, READINESS_WORDS } from "../../src/lib/funding/readiness";
import { dayWords as day } from "../../src/lib/format";
import { localDate } from "../../src/lib/time";
import { axe, type Credentials, deleteE2eAuthorizations, expand, hydrated, localQuery, loginWithMfa, openMarkFunded, openMore, openMoveForm, openPhase, PDF } from "./helpers";
import {
  createPackClient, deleteClientsNamed, deleteDealAs, deleteUserByEmail, grantAccess, seedClosingDeal, seedDeal, seedFeeConsent, seedFundingLenders, signedUp,
  storeFundingConfirmation,
} from "./users";

// Money on the deal and Mark funded (Funding Task 27, spec §9). This spec's own owner, staff member S (assigned, no money grant) and staff
// member G (assigned, with the money grant), each with a TOTP factor of their own and signed in once in a context of their own, work one
// funding client with the fictional lenders of seedFundingLenders. Example Capital's commission rule (3% of the funded amount) gets a
// 30-day payout, so marking a deal makes the late-payout task. Submissions are seeded as the superuser with no authorizations, the funding
// confirmation goes in as the service role, and no step sets a legal hold; authorizations are removed as the superuser anyway (FR22, FR26).
// FX-0: each fee deal's contact has a fee consent naming the fee (10% of the net disbursed on Bakery expansion, $2,500 on Bakery fee);
// Bakery no fee has none.
const CLIENT = "E2E Funding Money";
const OTHER = "E2E Funding Money Other Pack"; // a client on another pack with a pipeline keyed business_funding (FR60, concern 3)
const EXAMPLE = "Example Capital (Demo)";
const emails = { owner: "e2e-money-owner@example.com", staff: "e2e-money-staff@example.com", grant: "e2e-money-grant@example.com" };
const people: Record<keyof typeof emails, Credentials> = {} as Record<keyof typeof emails, Credentials>;
const pages: Partial<Record<keyof typeof emails, Page>> = {};
let clientId = 0;
const deals = { bakery: 0, sba: 0, credit: 0, fee: 0, none: 0, other: 0, late: 0, advances: 0, chosen: 0 };
const SHOTS_D = ".superpowers/sdd/2026-10-09-automation-engine/design/built/f2-d"; // Task F2-D's: never staged
let otherId = 0;
let today = "";

async function dealPage(who: keyof typeof emails, id: number) {
  const page = pages[who]!;
  await page.goto(`/clients/${clientId}/opportunities/${id}`);
  await hydrated(page);
  return page;
}

async function markFunded(page: Page, funded: string, net: string) {
  const form = await openMarkFunded(page);
  await expect(form.getByLabel(MONEY_WORDS.lender)).toHaveValue(String((await lenderId())));
  await expect(form.getByLabel(MONEY_WORDS.fundedOn)).toHaveValue(today);
  await form.getByLabel(MONEY_WORDS.funded, { exact: true }).fill(funded);
  await form.getByLabel(MONEY_WORDS.net, { exact: true }).fill(net);
  await form.getByRole("button", { name: MONEY_WORDS.mark }).click();
  return form;
}
const lenderId = async () => localQuery<{ id: number }>(`select id from public.lenders where client_id = ${clientId} and name = '${EXAMPLE}'`)[0]!.id;
const stageOptions = async (page: Page) => (await openMoveForm(page)).getByLabel("Move to stage").locator("option").allTextContents(); // behind ⋮ (Task 98-2c)

test.describe.serial("money on the deal", () => {
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(180_000);
    deleteE2eAuthorizations();
    await deleteClientsNamed(CLIENT);
    await deleteClientsNamed(OTHER);
    people.owner = await signedUp(emails.owner, { role: "owner" });
    clientId = await createPackClient(people.owner, CLIENT, "funding");
    today = localDate(new Date(), "America/Chicago");
    for (const who of ["staff", "grant"] as const) {
      people[who] = await signedUp(emails[who], { role: "staff", clientIds: [clientId] });
    }
    await grantAccess(clientId, emails.grant, ["money"]);
    const { active } = await seedFundingLenders(clientId);
    localQuery(`update public.lender_commission_rules set payout_days = 30 where client_id = ${clientId} returning id`);
    deals.bakery = await seedClosingDeal(clientId, { name: "Bakery expansion", product: "Merchant cash advance", ownerEmail: emails.owner, company: "Acme Bakery LLC", lenderId: active });
    deals.sba = await seedClosingDeal(clientId, { name: "Bakery SBA loan", product: "SBA", ownerEmail: emails.owner, company: "Acme Bakery Two LLC", lenderId: active });
    await storeFundingConfirmation(clientId, deals.sba);
    deals.fee = await seedClosingDeal(clientId, { name: "Bakery fee", product: "Merchant cash advance", ownerEmail: emails.owner, company: "Acme Bakery Three LLC", lenderId: active });
    await storeFundingConfirmation(clientId, deals.fee);
    deals.none = await seedClosingDeal(clientId, { name: "Bakery no fee", product: "Merchant cash advance", ownerEmail: emails.owner, company: "Acme Bakery Four LLC", lenderId: active });
    await storeFundingConfirmation(clientId, deals.none);
    await seedFeeConsent(clientId, deals.bakery, { fee_bp: 1000, fee_basis: "net_disbursed" });
    await seedFeeConsent(clientId, deals.fee, { fee_cents: 250_000 });
    // F2-A: a file under the fee agreement's terms (10% of the funded amount, due in 2 business days, $25 a business day late up to 100)
    deals.late = await seedClosingDeal(clientId, { name: "Bakery late fee", product: "Merchant cash advance", ownerEmail: emails.owner, company: "Acme Bakery Five LLC", lenderId: active });
    await storeFundingConfirmation(clientId, deals.late);
    await seedFeeConsent(clientId, deals.late, {
      fee_bp: 1000, fee_basis: "funded_amount", due_business_days: 2, late_cents_per_business_day: 2500, late_max_business_days: 100, agreement_version: 1,
    });
    // F2-D (§7.3): a file whose applicant listed Summit Ridge Capital on step 2 (the row the answers route leaves: the client's, no person's),
    // with Example Capital's offer still being entered on its accepted submission
    deals.advances = await seedClosingDeal(clientId, { name: "Bakery advances", product: "Merchant cash advance", ownerEmail: emails.owner, company: "Acme Bakery Six LLC", lenderId: active });
    await storeFundingConfirmation(clientId, deals.advances);
    localQuery(
      `insert into public.funding_advances (client_id, opportunity_id, lender_name, balance_cents, payment_cents, payment_every, source, as_of, created_by) values (${clientId}, ${deals.advances}, 'Summit Ridge Capital', 1420000, 38900, 'daily', 'client', '2026-10-30', null) returning id`,
    );
    localQuery(
      `insert into public.offers (client_id, opportunity_id, submission_id, amount_cents, net_disbursed_cents, total_repayment_cents, payment_cents, payment_every, lender_fees_cents) select s.client_id, s.opportunity_id, s.id, 6000000, 4055000, 8100000, 60000, 'daily', 0 from public.submissions s where s.opportunity_id = ${deals.advances} returning id`,
    );
    otherId = await createPackClient(people.owner, OTHER, "hvac");
    [{ id: deals.other }] = localQuery<{ id: number }>(
      `with p as (insert into public.pipelines (client_id, key, name) values (${otherId}, 'business_funding', 'Business funding') returning id, client_id),
       s as (insert into public.pipeline_stages (client_id, pipeline_id, key, name, position, kind)
             select p.client_id, p.id, v.k, v.n, v.pos, v.kind from p, (values ('closing', 'Closing', 0, 'open'), ('funded', 'Funded', 1, 'won')) v (k, n, pos, kind)
             returning id, client_id, pipeline_id, key)
       insert into public.opportunities (client_id, pipeline_id, stage_id, name) select client_id, pipeline_id, id, 'Other pack deal' from s where key = 'closing' returning id`,
    ) as [{ id: number }];
    deals.credit = await seedDeal(clientId, {
      name: "Credit build", stageKey: "intake", pipelineKey: "business_credit", company: "Acme Credit LLC", contactFirst: "Robin", contactLast: "Credit", ownerEmail: emails.owner, custom: {},
    });
    for (const who of ["owner", "staff", "grant"] as const) {
      pages[who] = await (await browser.newContext()).newPage();
      await loginWithMfa(pages[who]!, people[who]);
    }
  });
  test.afterAll(async () => {
    for (const page of Object.values(pages)) await page?.context().close();
    deleteE2eAuthorizations();
    await deleteClientsNamed(CLIENT); // its deals, money rows and vault rows
    await deleteClientsNamed(OTHER);
    for (const email of Object.values(emails)) await deleteUserByEmail(email);
  });

  test("the move form offers no won stage on a funding deal, and does on other pipelines", async () => {
    const page = await dealPage("owner", deals.bakery);
    const funding = await stageOptions(page);
    expect(funding).toContain("Closing");
    expect(funding).not.toContain("Funded");
    // Task 36 (FR58): a business funding deal shows the readiness checklist, its business lane, under the label word for word (F1-6a: in
    // the Review phase, behind this deal's current phase, so opened first); EN951: three judged items, the business credit steps shown
    await openPhase(page, "Review");
    const readiness = page.getByRole("region", { name: READINESS_WORDS.title });
    await expect(readiness).toContainText(READINESS_LABEL);
    await expect(readiness.getByRole("heading", { level: 3 }).filter({ hasText: /^Business: \d+ of 3 ready$/ })).toHaveCount(1);
    await expect(readiness).not.toContainText("Personal:");
    await dealPage("owner", deals.credit);
    expect(await stageOptions(page)).toContain("Fundable");
    await expect(page.getByRole("region", { name: READINESS_WORDS.title })).toContainText("Personal:"); // a business credit deal shows both lanes
    // a move keeps its result line once the page has refreshed onto the new stage (fix round 1, M1)
    await (await openMoveForm(page)).getByLabel("Move to stage").selectOption({ label: "Entity and EIN" });
    await page.getByRole("button", { name: "Move", exact: true }).click();
    await expect(page.getByRole("region", { name: "History" })).toContainText("Moved from Intake to Entity and EIN");
    // the move's own line, in its panel under the header (Task 98-2c)
    await expect(page.getByRole("region", { name: "Move to another stage" }).getByRole("status").filter({ hasText: /^Moved to / })).toHaveText("Moved to Entity and EIN.");
    await expect(page.getByRole("button", { name: "Move", exact: true })).toBeDisabled();
  });

  test("Mark funded at Closing creates the To invoice fee of $5,000.00 on a $50,000 deal", async () => {
    const page = await dealPage("owner", deals.bakery);
    // F1-6a: Mark funded is the headline card's action at Closing (a link that opens the header's panel), and in the header's ⋮
    await expect(page.getByRole("link", { name: MONEY_WORDS.markFunded, exact: true }).first()).toHaveAttribute("href", "#panel-funded");
    // the lender's confirmation is not in the vault yet: CR025 in words, focus kept in the form
    let form = await markFunded(page, "50,000.00", "50000");
    const refused = form.getByRole("alert");
    await expect(refused).toHaveText("Save the lender's funding confirmation in the vault first.");
    await expect(refused.locator("..")).toBeFocused();
    // Task QF-2 (QA-1 F5): the panel said first that the confirmation is needed, and holds its upload (the deal's vault, one type)
    const confirmation = form.getByRole("region", { name: MONEY_WORDS.confirmation });
    await expect(confirmation).toContainText(MONEY_WORDS.confirmNeeded);
    // QF-2 review M4: with the panel open, its upload and the Documents phase's are both on the page; no element id is used twice
    const ids = await page.evaluate(() => [...document.querySelectorAll("[id]")].map((element) => element.id));
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
    await expect(confirmation.getByLabel("Document type")).toHaveValue("funding_confirmation");
    await confirmation.getByLabel("File", { exact: true }).setInputFiles({ name: "wire.pdf", mimeType: "application/pdf", buffer: PDF });
    await confirmation.getByRole("button", { name: "Upload" }).click();
    await expect(confirmation).toContainText(`${MONEY_WORDS.confirmOnFile} funding-confirmation-1.pdf.`);

    form = await markFunded(page, "50,000.00", "50000");
    const done = page.getByRole("status").filter({ hasText: MONEY_WORDS.marked });
    await expect(done).toHaveText(`${MONEY_WORDS.marked} ${MONEY_WORDS.feeMade} ${MONEY_WORDS.commissionMade}`);
    await expect(done).toBeFocused();
    await openMore(page);
    await expect(page.getByRole("region", { name: "Details" })).toContainText("Funded");
    // the deal is won: no Mark funded to open, and its panel keeps only its result line, no form
    await expect(page.getByRole("link", { name: MONEY_WORDS.markFunded, exact: true })).toHaveCount(0);
    await expect(page.getByRole("region", { name: MONEY_WORDS.markFunded, exact: true }).locator("form")).toHaveCount(0);
    // fix round 1, M1: the move form follows the deal to Funded, so one click cannot send it back to Closing
    await expect((await openMoveForm(page)).getByLabel("Move to stage").locator("option:checked")).toHaveText("Funded");
    await expect(page.getByRole("button", { name: "Move", exact: true })).toBeDisabled();

    const money = page.getByRole("region", { name: MONEY_WORDS.section });
    // F2-A: Our fee on an older consent (no due days): the amount, its meaning, not billed yet with no late fee, and its one path
    for (const words of [
      FEE_WORDS.heading, "$5,000", "10% of the $50,000 net disbursed, as the client agreed.", FEE_WORDS.notBilled, FEE_WORDS.noDue, FEE_WORDS.recordBill, `Lender${EXAMPLE}`,
      "Expected$1,500", "PayoutNot due yet",
    ]) {
      await expect(money).toContainText(words);
    }
    expect(claimProblems(await money.innerText())).toEqual([]);
    expect(localQuery<{ amount_cents: number; status: string }>(`select amount_cents, status from public.deal_fees where opportunity_id = ${deals.bakery}`)).toEqual([
      { amount_cents: 500_000, status: "to_invoice" },
    ]);
    await expect(page.getByRole("region", { name: "Tasks" })).toContainText(`Check the commission from ${EXAMPLE} arrived`);
    await axe(page);
  });

  test("an SBA deal shows its no-fee reason instead of a fee line", async () => {
    const page = await dealPage("owner", deals.sba);
    await markFunded(page, "250000", "250000");
    await expect(page.getByRole("status").filter({ hasText: MONEY_WORDS.marked })).toContainText(NO_FEE_TEXT.sba);
    const money = page.getByRole("region", { name: MONEY_WORDS.section });
    await expect(money).toContainText(NO_FEE_TEXT.sba);
    await expect(money).not.toContainText("Agreed fee");
    expect(localQuery<{ n: number }>(`select count(*)::int as n from public.deal_fees where opportunity_id = ${deals.sba}`)).toEqual([{ n: 0 }]);
  });

  test("staff without the money grant sees no Money section", async () => {
    const page = await dealPage("staff", deals.bakery);
    await openMore(page);
    await expect(page.getByRole("region", { name: "Details" })).toContainText("Funded");
    await expect(page.getByRole("region", { name: MONEY_WORDS.section })).toHaveCount(0);
    // the page (its HTML and the server component payload in it) carries no fee or commission value at all
    const payload = await page.content();
    for (const value of ["amount_cents", "expected_cents", "base_cents", "invoice_ref", "fee_reason", "late_fee_cents", "$1,500", "$5,000", FEE_WORDS.notBilled, FEE_WORDS.recordBill]) {
      expect(payload).not.toContain(value);
    }
    await axe(page);
  });

  test("a funded deal cannot be deleted, and says so in its own words (carry 9)", async () => {
    // the app shows CODE_MESSAGES.CR034 for this code (unit: tests/unit/actions/money.test.ts); common.ts cannot load outside Next
    expect(await deleteDealAs(people.owner, deals.bakery)).toBe("CR034");
    expect(localQuery<{ n: number }>(`select count(*)::int as n from public.opportunities where id = ${deals.bakery}`)).toEqual([{ n: 1 }]);
  });

  test("a short payout keeps the late-payout task open; the full total closes it (F2-3)", async () => {
    const page = await dealPage("grant", deals.bakery);
    const money = page.getByRole("region", { name: MONEY_WORDS.section });
    const task = () =>
      localQuery<{ done: boolean }>(`select done_at is not null as done from public.tasks where opportunity_id = ${deals.bakery} and title = 'Check the commission from ${EXAMPLE} arrived'`);
    expect(task()).toEqual([{ done: false }]);

    const payout = await expand(page, MONEY_WORDS.recordPayout);
    await payout.getByLabel(MONEY_WORDS.amountReceived).fill("1,450");
    await payout.getByLabel(MONEY_WORDS.receivedOn).fill(today);
    await payout.getByRole("button", { name: MONEY_WORDS.savePayout }).click();
    const status = money.getByRole("status");
    await expect(status).toHaveText("Short by $50: $1,450 of $1,500 received.");
    await expect(status).toBeFocused();
    await expect(money).toContainText(`PayoutReceived ${dayWords(today)}`);
    await expect(money).toContainText("Variance$50 less than expected");
    expect(task()).toEqual([{ done: false }]);
    // the total received so far reaches the expected amount: the task closes
    await expand(page, MONEY_WORDS.recordPayout);
    await payout.getByLabel(MONEY_WORDS.amountReceived).fill("1,500");
    await payout.getByRole("button", { name: MONEY_WORDS.savePayout }).click();
    await expect(money).toContainText("VarianceAs expected");
    await expect(status).toHaveText(MONEY_WORDS.payoutSaved);
    await expect(status).toBeFocused();
    expect(task()).toEqual([{ done: true }]);
    // fix round 1, M5: a corrected payout says the same words, and they are announced again
    await expand(page, MONEY_WORDS.recordPayout);
    await payout.getByRole("button", { name: MONEY_WORDS.savePayout }).click();
    await expect(status).toHaveText(MONEY_WORDS.payoutSaved);
    await expect(status).toBeFocused();

    // a clawback asks first
    const clawback = await expand(page, MONEY_WORDS.recordClawback);
    await clawback.getByLabel(MONEY_WORDS.amount, { exact: true }).fill("100");
    await clawback.getByLabel(MONEY_WORDS.on, { exact: true }).fill(today);
    await clawback.getByLabel(MONEY_WORDS.reason).fill("The client paid off early");
    await clawback.getByRole("button", { name: MONEY_WORDS.clawbackButton }).click();
    const yes = clawback.getByRole("button", { name: MONEY_WORDS.confirm });
    await expect(yes).toBeFocused();
    await expect(clawback).toContainText(MONEY_WORDS.clawbackConfirm);
    await yes.click();
    await expect(status).toHaveText(MONEY_WORDS.clawbackSaved);
    // FR53: a second clawback is its own event (fix round 1, M6: Enter in a field asks first too)
    await expand(page, MONEY_WORDS.recordClawback);
    await clawback.getByLabel(MONEY_WORDS.amount, { exact: true }).fill("200");
    await clawback.getByLabel(MONEY_WORDS.reason).fill("The rest, in one go");
    await clawback.getByLabel(MONEY_WORDS.reason).press("Enter");
    await expect(yes).toBeFocused();
    await yes.click();
    await expect(status).toHaveText(MONEY_WORDS.clawbackSaved);
    await expect(status).toBeFocused();
    const events = money.getByRole("list", { name: MONEY_WORDS.events }).getByRole("listitem");
    await expect(events).toHaveText([
      `Clawed back $100 on ${dayWords(today)}: The client paid off early`,
      `Clawed back $200 on ${dayWords(today)}: The rest, in one go`,
    ]);
    await expect(money).toContainText("Clawed back$300");

    const returned = await expand(page, MONEY_WORDS.recordReturned);
    await returned.getByLabel(MONEY_WORDS.amount, { exact: true }).fill("100");
    await returned.getByLabel(MONEY_WORDS.on, { exact: true }).fill(today);
    await returned.getByRole("button", { name: MONEY_WORDS.returnedButton }).click();
    await returned.getByRole("button", { name: MONEY_WORDS.confirm }).click();
    await expect(status).toHaveText(MONEY_WORDS.returnedSaved);
    await expect(events).toHaveCount(3);
    await expect(events.nth(2)).toHaveText(`Returned $100 on ${dayWords(today)}`);
    await expect(money).toContainText("Returned after repayment$100");
    expect(localQuery<{ kind: string; cents: number }>(`select e.kind, e.cents from public.commission_events e join public.commissions m on m.id = e.commission_id where m.opportunity_id = ${deals.bakery} order by e.id`)).toEqual([
      { kind: "clawback", cents: 10_000 },
      { kind: "clawback", cents: 20_000 },
      { kind: "returned", cents: 10_000 },
    ]);

    // F2-A: one path for the fee; the bill is recorded with its FastAppPros reference, the agreed fee unchanged (FX-0)
    await expect(money).not.toContainText("Change the fee line");
    const bill = await expand(page, FEE_WORDS.recordBill);
    await expect(bill.getByLabel(/rate/i)).toHaveCount(0);
    await expect(bill.getByLabel(FEE_WORDS.billedOn)).toHaveValue(today);
    await bill.getByLabel(FEE_WORDS.reference).fill("INV-1042");
    await bill.getByRole("button", { name: FEE_WORDS.save, exact: true }).click();
    await expect(status).toHaveText(FEE_WORDS.billSaved);
    await expect(money).toContainText(`Billed ${dayWords(today)}`);
    await expect(money).toContainText("Owed $5,000");
    expect(localQuery<{ rate_bp: number; amount_cents: number; invoice_ref: string; status: string }>(`select rate_bp, amount_cents, invoice_ref, status from public.deal_fees where opportunity_id = ${deals.bakery}`)).toEqual([
      { rate_bp: 1000, amount_cents: 500_000, invoice_ref: "INV-1042", status: "invoiced" },
    ]);
    await axe(page);
  });

  // FX-0 (C397, C398): no fee field at Mark funded and no default fee page; the fee line is the fee the client's consent names, or none
  test("Mark funded asks nobody for a fee; the fee line is the amount the client agreed to, and a client with no fee consent gets none", async () => {
    let page = await dealPage("staff", deals.fee);
    let form = await openMarkFunded(page);
    await expect(form.getByLabel(MONEY_WORDS.funded, { exact: true })).toBeVisible();
    await expect(form.getByLabel(/fee/i)).toHaveCount(0);
    expect((await page.goto(`/clients/${clientId}/settings/fees`))!.status()).toBe(404);

    page = pages.owner!;
    await page.goto(`/clients/${clientId}/settings/locations`);
    await expect(page.getByRole("navigation", { name: "Settings pages" }).getByRole("link", { name: "Fees", exact: true })).toHaveCount(0);

    // the owner marks the deal funded: the fee is the $2,500 the client agreed to, whatever the amounts
    page = await dealPage("owner", deals.fee);
    form = await openMarkFunded(page);
    await expect(form.getByLabel(/fee/i)).toHaveCount(0);
    await form.getByLabel(MONEY_WORDS.funded, { exact: true }).fill("40,000");
    await form.getByLabel(MONEY_WORDS.net, { exact: true }).fill("40,000");
    await form.getByRole("button", { name: MONEY_WORDS.mark }).click();
    await expect(page.getByRole("status").filter({ hasText: MONEY_WORDS.marked })).toBeFocused();
    let money = page.getByRole("region", { name: MONEY_WORDS.section });
    await expect(money).toContainText(`${FEE_WORDS.heading}$2,500`);
    await expect(money).toContainText("A fixed amount, as the client agreed.");
    expect(localQuery<{ rate_bp: number | null; fixed_cents: number; amount_cents: number }>(`select rate_bp, fixed_cents, amount_cents from public.deal_fees where opportunity_id = ${deals.fee}`)).toEqual([
      { rate_bp: null, fixed_cents: 250_000, amount_cents: 250_000 },
    ]);
    await axe(page);

    // no fee consent names a fee: no fee line, and the reason in words
    page = await dealPage("owner", deals.none);
    await markFunded(page, "30,000", "30,000");
    await expect(page.getByRole("status").filter({ hasText: MONEY_WORDS.marked })).toContainText(NO_FEE_TEXT.no_fee_agreed);
    money = page.getByRole("region", { name: MONEY_WORDS.section });
    await expect(money).toContainText(NO_FEE_TEXT.no_fee_agreed);
    expect(localQuery<{ n: number }>(`select count(*)::int as n from public.deal_fees where opportunity_id = ${deals.none}`)).toEqual([{ n: 0 }]);
  });

  // F2-A (funding F-2 spec §5.3, §5.6): getting paid. Mark funded 10 business days back makes a $6,000 fee due 2 business days later, so
  // it is late; the bill is recorded; Mark paid warns of the late fee not added; Add the late fee first; a part payment; then the rest, and
  // the fee leaves Fees owed. Business days are counted in SQL (G4), so the test reads them from there too.
  test("getting paid: the bill, the late-fee warning, the late fee, a part payment and the rest; then Fees owed is empty", async () => {
    test.setTimeout(240_000); // a long path on a loaded PC (EN841, EN844)
    const page = await dealPage("owner", deals.late);
    const [{ funded, due, late }] = localQuery<{ funded: string; due: string; late: number }>(
      `with d as (select private.add_business_days((now() at time zone 'America/Chicago')::date, -10) as funded)
       select d.funded::text as funded, private.add_business_days(d.funded, 2)::text as due,
              private.business_days_between(private.add_business_days(d.funded, 2), (now() at time zone 'America/Chicago')::date) as late from d`,
    ) as [{ funded: string; due: string; late: number }];
    const dollars = (cents: number) => `$${(cents / 100).toLocaleString("en-US")}`;
    const lateCents = 2500 * Math.min(late, 100);
    const days = (n: number) => `${n} business ${n === 1 ? "day" : "days"}`;
    const form = await openMarkFunded(page);
    await form.getByLabel(MONEY_WORDS.fundedOn).fill(funded);
    await form.getByLabel(MONEY_WORDS.funded, { exact: true }).fill("60,000");
    await form.getByLabel(MONEY_WORDS.net, { exact: true }).fill("58,000");
    await form.getByRole("button", { name: MONEY_WORDS.mark }).click();
    await expect(page.getByRole("status").filter({ hasText: MONEY_WORDS.marked })).toBeFocused();
    expect(localQuery<{ amount_cents: number; due_on: string }>(`select amount_cents, due_on::text from public.deal_fees where opportunity_id = ${deals.late}`)).toEqual([
      { amount_cents: 600_000, due_on: due },
    ]);

    // not billed, and late: the headline says to bill it; the Money section says how late and the late fee so far
    await page.reload();
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 2, name: `The $6,000 fee is ${days(late)} late. Bill it in your invoicing tool next.` })).toBeVisible();
    const money = page.getByRole("region", { name: MONEY_WORDS.section });
    await expect(money).toContainText("10% of the $60,000 funded, as the fee agreement says. Due 2 business days after the money arrived.");
    await expect(money).toContainText(`Not billed · late ${days(late)}`);
    await expect(money).toContainText(`Late fee so far: ${dollars(lateCents)}`);

    // Record the bill you sent
    const bill = await expand(page, FEE_WORDS.recordBill);
    await bill.getByLabel(FEE_WORDS.reference).fill("FA-3001");
    await bill.getByRole("button", { name: FEE_WORDS.save, exact: true }).click();
    const status = money.getByRole("status");
    await expect(status).toHaveText(FEE_WORDS.billSaved);
    await expect(money).toContainText(`Late · ${days(late)}`);
    await expect(money).toContainText(`Late fee so far: ${dollars(lateCents)} · $25 for each business day late, up to 100 days ($2,500). Not added yet.`);
    await expect(money).toContainText("Owed $6,000");

    // Mark paid, today: the warning, then Add the late fee first; the $6,000 typed stays, the form says what is owed now and returns to the
    // amount (fix round 1, EN894, I2), and saving it is the default path: $6,000 paid, the late fee still owed
    let paid = await expand(page, FEE_WORDS.markPaid);
    await expect(paid.getByLabel(FEE_WORDS.amountNow)).toHaveValue("6000.00");
    await paid.getByLabel(FEE_WORDS.paidOn).fill(today);
    await paid.getByRole("button", { name: FEE_WORDS.savePayment }).click();
    const warning = paid.getByRole("alert");
    await expect(warning).toContainText(FEE_WORDS.lateWarning(lateCents));
    await expect(warning.getByText(FEE_WORDS.lateWarning(lateCents))).toBeFocused();
    expect(localQuery<{ paid: number | null }>(`select paid_cents as paid from public.deal_fees where opportunity_id = ${deals.late}`)).toEqual([{ paid: null }]);
    await warning.getByRole("button", { name: FEE_WORDS.addFirst }).click();
    const owedCents = 600_000 + lateCents;
    await expect(paid.getByText(FEE_WORDS.lateAddedOwed(owedCents))).toBeVisible();
    await expect(paid.getByLabel(FEE_WORDS.amountNow)).toHaveValue("6000.00");
    await expect(paid.getByLabel(FEE_WORDS.amountNow)).toBeFocused();
    await expect(paid.getByRole("alert")).toHaveCount(0);
    await expect(money).toContainText(`Late fee so far: ${dollars(lateCents)} · $25 for each business day late, up to 100 days ($2,500). Added.`);

    // axe at 390 px with the Mark paid and Void forms open (fix round 1, EN894)
    await page.setViewportSize({ width: 390, height: 844 });
    const voiding = await expand(page, FEE_WORDS.voidFee);
    await expect(voiding.getByText("Everyone on your team can read this. Leave amounts out.")).toBeVisible();
    await expect(paid.getByLabel(FEE_WORDS.amountNow)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await axe(page);
    await voiding.locator("summary").click();
    await page.setViewportSize({ width: 1440, height: 900 });

    await paid.getByRole("button", { name: FEE_WORDS.savePayment }).click();
    await expect(status).toHaveText(FEE_WORDS.paidSaved(lateCents));
    await expect(status).toBeFocused();
    await expect(money).toContainText(FEE_WORDS.partPaid);
    await expect(money).toContainText(`Owed ${dollars(lateCents)} of ${dollars(owedCents)}`);
    const rest = lateCents;
    await axe(page);

    // Fees owed still lists it; then the rest is paid and it leaves
    const hq = `/clients/${clientId}/funding`;
    await page.goto(hq);
    await hydrated(page);
    // the fee itself is paid, its late fee still owed: Part paid there too (fix round 1, EN894, minor 6)
    await expect(page.getByRole("region", { name: "Fees owed" }).getByRole("listitem").filter({ hasText: "Acme Bakery Five LLC" })).toContainText("Part paid");
    await page.goto(`/clients/${clientId}/opportunities/${deals.late}`);
    await hydrated(page);
    paid = await expand(page, FEE_WORDS.markPaid);
    await expect(paid.getByLabel(FEE_WORDS.amountNow)).toHaveValue((rest / 100).toFixed(2));
    await paid.getByLabel(FEE_WORDS.paidOn).fill(today);
    await paid.getByRole("button", { name: FEE_WORDS.savePayment }).click();
    const section = page.getByRole("region", { name: MONEY_WORDS.section });
    await expect(section.getByRole("status")).toHaveText(FEE_WORDS.paidSaved(0));
    await expect(section).toContainText(`Paid ${dayWords(today)}`);
    expect(localQuery<{ status: string; paid_cents: number; late_stops_on: string }>(
      `select status, paid_cents, late_stops_on::text from public.deal_fees where opportunity_id = ${deals.late}`,
    )).toEqual([{ status: "paid", paid_cents: owedCents, late_stops_on: today }]);
    await page.reload();
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 2, name: `Funded ${dayWords(funded)}. Fee paid ${dayWords(today)}.` })).toBeVisible();
    // at 390 px the page fits with no sideways scroll, and axe passes
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await hydrated(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await axe(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(hq);
    await hydrated(page);
    await expect(page.getByRole("region", { name: "Fees owed" })).not.toContainText("Acme Bakery Five LLC");
  });

  // Task F2-D (funding F-2 spec §7.3, §7.4): step 2's advance on the card, one added by staff, an offer that pays off the larger (its balance
  // fills the payoff) while the other is marked paid off (Minor 9), then Mark funded: the advance paid off by Example Capital's funding and
  // our own funding's row. axe and 390 px on the card and the offer form.
  test("F2-D: current advances: the client's, Add an advance, Pays off, Mark paid off, then Mark funded's paid off and our row", async () => {
    test.setTimeout(120_000);
    const page = await dealPage("owner", deals.advances);
    await openPhase(page, "Review");
    const card = page.getByRole("region", { name: ADVANCE_WORDS.title });
    const rows = card.getByRole("list", { name: ADVANCE_WORDS.title }).getByRole("listitem");
    await expect(card).toContainText(ADVANCE_WORDS.lead);
    await expect(rows).toHaveText(["Summit Ridge Capital · $14,200 still owed (Robin said, Oct 30, 2026) · $389 a business dayEditMark paid off"]);
    await expect(card).toContainText("Owed now: $14,200 · about $8,169 a month in payments");
    // Add an advance: a lender's letter, $5,000 at $210 a business day
    const add = await expand(page, ADVANCE_WORDS.add);
    await add.getByLabel(ADVANCE_WORDS.lender, { exact: true }).fill("Cedar Funding"); // exact: "Terms, in the lender's words" holds the word too
    await add.getByLabel(ADVANCE_WORDS.source).selectOption({ label: ADVANCE_WORDS.sources.lender });
    await add.getByLabel(ADVANCE_WORDS.balance, { exact: true }).fill("5000");
    await add.getByLabel(ADVANCE_WORDS.payment, { exact: true }).fill("210");
    await add.getByLabel(ADVANCE_WORDS.every).selectOption("daily");
    await add.getByRole("button", { name: ADVANCE_WORDS.save }).click();
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(1)).toContainText(`Cedar Funding · $5,000 still owed (the lender's letter, ${day(today)}) · $210 a business day`);
    await expect(card).toContainText("Owed now: $19,200 · about $12,579 a month in payments");
    // Edit takes the newer figure the lender gave
    await rows.nth(1).getByRole("button", { name: `${ADVANCE_WORDS.edit}: Cedar Funding` }).click();
    await rows.nth(1).getByLabel(ADVANCE_WORDS.balance, { exact: true }).fill("5250");
    await rows.nth(1).getByRole("button", { name: ADVANCE_WORDS.save }).click();
    await expect(rows.nth(1)).toContainText("Cedar Funding · $5,250 still owed");
    await axe(page);

    // the offer pays off Summit: its balance fills the payoff; paying off Summit and Cedar: the total typed, and Cedar marked paid off once
    // it funds (EN918, I1)
    await openPhase(page, "Offers");
    // its own disclosure, not expand's: the form inside holds More from the lender's
    const summary = page.getByRole("list", { name: "Offers" }).locator("summary", { hasText: new RegExp(`^${OFFER_WORDS.editOffer}$`) });
    await summary.click();
    const edit = summary.locator("..");
    const which = edit.getByLabel(OFFER_WORDS.payoffWhich);
    await expect(which.locator("option")).toHaveText([OFFER_WORDS.payoffWhichNone, "$14,200 · Summit Ridge Capital", "$5,250 · Cedar Funding"]); // EN918 (M4)
    await which.selectOption({ label: "$14,200 · Summit Ridge Capital" });
    const payoff = edit.getByLabel(OFFER_WORDS.payoff, { exact: true });
    await expect(payoff).toHaveValue("14200.00");
    await payoff.fill("19450");
    await axe(page);
    // the form with its choice at 390 px: no sideways scroll, axe
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    mkdirSync(SHOTS_D, { recursive: true });
    await edit.screenshot({ path: `${SHOTS_D}/offer-form-390.png`, animations: "disabled" });
    await axe(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await edit.getByRole("button", { name: OFFER_WORDS.saveOffer }).click();
    await expect
      .poll(() =>
        localQuery<{ payoff_cents: number; lender: string }>(
          `select o.payoff_cents, a.lender_name as lender from public.offers o join public.funding_advances a on a.id = o.payoff_advance_id where o.opportunity_id = ${deals.advances}`,
        ),
      )
      .toEqual([{ payoff_cents: 1_945_000, lender: "Summit Ridge Capital" }]);
    // the client chooses it on their link (seeded as the link leaves it), then Mark funded
    localQuery(
      `update public.offers set no_disclosure_reason = 'no_state_rule', published_at = now(), client_choice = 'accepted', chosen_at = now() where opportunity_id = ${deals.advances} returning id`,
    );
    await page.reload();
    await hydrated(page);
    await markFunded(page, "60,000.00", "40550");
    await expect(page.getByRole("status").filter({ hasText: MONEY_WORDS.marked })).toBeFocused();
    await page.reload();
    await hydrated(page);
    await openPhase(page, "Review");
    // Remove only on the row staff added (I2); the client's row and our funding's have none
    await expect(rows).toHaveText([
      `Summit Ridge Capital · Paid off by ${EXAMPLE}'s funding, ${day(today)}Edit`,
      `Cedar Funding · $5,250 still owed (the lender's letter, ${day(today)}) · $210 a business dayEditMark paid offRemove`,
      `${EXAMPLE} · $81,000 still owed (our funding, ${day(today)}) · $600 a business dayEditMark paid off`,
    ]);
    // the offer funded: Cedar, which it also paid off, is marked paid off by hand (Minor 9)
    await rows.nth(1).getByRole("button", { name: `${ADVANCE_WORDS.paidOff}: Cedar Funding` }).click();
    await expect(rows.nth(1)).toHaveText(`Cedar Funding · Paid off, ${day(today)}EditStill openRemove`);
    await expect(card).toContainText("Owed now: $81,000 · about $12,600 a month in payments");
    await card.screenshot({ path: `${SHOTS_D}/advances-1440.png`, animations: "disabled" });
    // 390 px with Still open and Remove on the card: no sideways scroll; axe with Add an advance and an Edit open
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await hydrated(page);
    await openPhase(page, "Review");
    await expect(rows.nth(1).getByRole("button", { name: `${ADVANCE_WORDS.stillOpen}: Cedar Funding` })).toBeVisible();
    await expect(rows.nth(1).getByRole("button", { name: `${ADVANCE_WORDS.remove}: Cedar Funding` })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await axe(page);
    await expand(page, ADVANCE_WORDS.add);
    await rows.nth(2).getByRole("button", { name: `${ADVANCE_WORDS.edit}: ${EXAMPLE}` }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await card.screenshot({ path: `${SHOTS_D}/advances-390.png`, animations: "disabled" });
    await axe(page);
    // Save takes focus back to the row's Edit (M7)
    await rows.nth(2).getByRole("button", { name: ADVANCE_WORDS.save }).click();
    await expect(rows.nth(2).getByRole("button", { name: `${ADVANCE_WORDS.edit}: ${EXAMPLE}` })).toBeFocused();
    await page.setViewportSize({ width: 1440, height: 900 });
    // Still open takes the mark back (I1); Remove, after its question, takes the row away (I2)
    await rows.nth(1).getByRole("button", { name: `${ADVANCE_WORDS.stillOpen}: Cedar Funding` }).click();
    await expect(rows.nth(1)).toContainText("Cedar Funding · $5,250 still owed");
    page.once("dialog", (dialog) => void dialog.accept());
    await rows.nth(1).getByRole("button", { name: `${ADVANCE_WORDS.remove}: Cedar Funding` }).click();
    await expect(rows).toHaveCount(2);
    await expect(card.getByRole("list", { name: ADVANCE_WORDS.title })).not.toContainText("Cedar Funding");
    await expect(card.getByRole("status")).toHaveText("Cedar Funding is removed.");
  });

  // F2-H (Must fix 3): the client's choice is the one record: before Closing the headline says to move the file there, and Move works; at
  // Closing, Mark funded opens with the chosen lender and its amounts, and sets that submission to funded; nobody marks it accepted
  test("F2-H: the client's choice opens Mark funded; the headline never says Move at Closing", async () => {
    const lender = await lenderId();
    deals.chosen = await seedClosingDeal(clientId, { name: "Bakery chosen", product: "Merchant cash advance", ownerEmail: emails.owner, company: "Acme Bakery Seven LLC", lenderId: lender, status: "offer" });
    await storeFundingConfirmation(clientId, deals.chosen);
    localQuery(
      `insert into public.offers (client_id, opportunity_id, submission_id, amount_cents, net_disbursed_cents, total_repayment_cents, payment_cents, payment_every, lender_fees_cents, no_disclosure_reason, published_at, client_choice, chosen_at)
       select s.client_id, s.opportunity_id, s.id, 5000000, 4850000, 6500000, 50000, 'daily', 0, 'no_state_rule', now(), 'accepted', now() from public.submissions s where s.opportunity_id = ${deals.chosen} returning id`,
    );
    localQuery(`update public.opportunities o set stage_id = s.id from public.pipeline_stages s where o.id = ${deals.chosen} and s.pipeline_id = o.pipeline_id and s.key = 'decisions_in' returning o.id`);
    const page = await dealPage("owner", deals.chosen);
    const headline = page.getByRole("heading", { level: 2, name: `Robin chose ${EXAMPLE}. Move the file to Closing next.` });
    await expect(headline).toBeVisible();
    // F2-J (ruling EN941, 5): the headline's move and the header's stage button are one rule, both to Closing in one press
    await expect(page.getByRole("button", { name: "Move to Closing", exact: true })).toHaveCount(2);
    await (await openMoveForm(page)).getByLabel("Move to stage").selectOption({ label: "Closing" });
    await page.getByRole("button", { name: "Move", exact: true }).click();
    await expect(page.getByRole("region", { name: "Move to another stage" }).getByRole("status").filter({ hasText: /^Moved to / })).toHaveText("Moved to Closing.");
    await dealPage("owner", deals.chosen);
    await expect(page.getByRole("heading", { level: 2, name: `Robin chose ${EXAMPLE}. Mark funded when the money lands.` })).toBeVisible();
    await expect(page.getByRole("region", { name: `Robin chose ${EXAMPLE}. Mark funded when the money lands.` }).getByRole("link", { name: "Mark funded", exact: true }))
      .toHaveAttribute("href", "#panel-funded");
    await expect(page.getByText(MONEY_WORDS.waitAccepted)).toHaveCount(0);
    const form = await openMarkFunded(page);
    await expect(form.getByLabel(MONEY_WORDS.funded, { exact: true })).toHaveValue("50000.00"); // the chosen offer's amounts
    await expect(form.getByLabel(MONEY_WORDS.net, { exact: true })).toHaveValue("48500.00");
    await axe(page);
    await form.getByRole("button", { name: MONEY_WORDS.mark }).click();
    await expect(page.getByRole("status").filter({ hasText: MONEY_WORDS.marked })).toBeFocused();
    expect(localQuery(`select s.status, o.status as deal from public.submissions s join public.opportunities o on o.id = s.opportunity_id where s.opportunity_id = ${deals.chosen}`)).toEqual([
      { status: "funded", deal: "won" },
    ]);
  });

  // Task 36 (FR60, concern 3): the deal page's won stage and Mark funded follow the client's pack, not the pipeline's key
  test("a client on another pack with a pipeline keyed business_funding moves its deal to Funded with no Mark funded", async () => {
    const page = pages.owner!;
    await page.goto(`/clients/${otherId}/opportunities/${deals.other}`);
    await hydrated(page);
    expect(await stageOptions(page)).toEqual(expect.arrayContaining(["Closing", "Funded"]));
    await expect(page.getByRole("button", { name: MONEY_WORDS.markFunded, exact: true })).toHaveCount(0);
    await (await openMoveForm(page)).getByLabel("Move to stage").selectOption({ label: "Funded" });
    await page.getByRole("button", { name: "Move", exact: true }).click();
    await expect(page.getByRole("region", { name: "Move to another stage" }).getByRole("status").filter({ hasText: /^Moved to / })).toHaveText("Moved to Funded.");
    expect(localQuery<{ status: string }>(`select status from public.opportunities where id = ${deals.other}`)).toEqual([{ status: "won" }]);
  });
});
