import { expect, type Page, test } from "@playwright/test";
import { claimProblems } from "../../src/lib/funding/claims";
import { dayWords } from "../../src/lib/funding/lenders";
import { MONEY_WORDS, NO_FEE_TEXT } from "../../src/lib/funding/money";
import { READINESS_LABEL, READINESS_WORDS } from "../../src/lib/funding/readiness";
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
const deals = { bakery: 0, sba: 0, credit: 0, fee: 0, none: 0, other: 0 };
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
    // the Review phase, behind this deal's current phase, so opened first)
    await openPhase(page, "Review");
    const readiness = page.getByRole("region", { name: READINESS_WORDS.title });
    await expect(readiness).toContainText(READINESS_LABEL);
    await expect(readiness.getByRole("heading", { level: 3 }).filter({ hasText: /^Business: \d+ of 6 ready$/ })).toHaveCount(1);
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
    for (const words of ["Agreed fee10% of the net disbursed", "Base (net disbursed)$50,000", "Fee$5,000", "StatusTo invoice", `Lender${EXAMPLE}`, "Expected$1,500", "PayoutNot due yet", MONEY_WORDS.invoiceTool]) {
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
    for (const value of ["amount_cents", "expected_cents", "base_cents", "invoice_ref", "fee_reason", "To invoice", "$1,500", "$5,000", MONEY_WORDS.invoiceTool]) {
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

    // FX-0: the fee line keeps the agreed fee; its form changes the invoice and payment fields only
    const feeForm = await expand(page, MONEY_WORDS.editFee);
    await expect(feeForm.getByLabel(/rate/i)).toHaveCount(0);
    await feeForm.getByLabel(MONEY_WORDS.invoiceRef).fill("INV-1042");
    await feeForm.getByRole("button", { name: MONEY_WORDS.saveFee }).click();
    await expect(status).toHaveText(MONEY_WORDS.feeSaved);
    await expect(money).toContainText("Agreed fee10% of the net disbursed");
    await expect(money).toContainText("Fee$5,000");
    expect(localQuery<{ rate_bp: number; amount_cents: number; invoice_ref: string }>(`select rate_bp, amount_cents, invoice_ref from public.deal_fees where opportunity_id = ${deals.bakery}`)).toEqual([
      { rate_bp: 1000, amount_cents: 500_000, invoice_ref: "INV-1042" },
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
    await expect(money).toContainText("Agreed fee$2,500, an amount");
    await expect(money).toContainText("Fee$2,500");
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
