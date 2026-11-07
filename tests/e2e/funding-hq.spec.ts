import { expect, type Locator, type Page, test } from "@playwright/test";
import { AUTH_KIND_LABELS } from "../../src/lib/funding/authorizations";
import { FEES_COLLECTED_LABEL } from "../../src/lib/funding/hq";
import { MONEY_WORDS } from "../../src/lib/funding/money";
import { CHOICE_FIRST, OFFER_WORDS } from "../../src/lib/funding/offers";
import { MATCH_WORDS, PACKAGE_WORDS, SUBMISSION_STATUS_WORDS } from "../../src/lib/funding/submissions";
import { LINK_COPY } from "../../src/lib/funding/templates";
import { localDate } from "../../src/lib/time";
import { axe, type Credentials, deleteE2eAuthorizations, expand, headerPanel, hydrated, localQuery, loginWithMfa, menuAction, openMarkFunded, openMore, openMoveForm, openPhase, PDF, phase } from "./helpers";
import {
  assignClients, createClientAsAdmin, createPackClient, deleteClientsNamed, deleteUserByEmail, publishAuthorizationTexts, seedDeal,
  seedFundingLenders, signedUp, stateExampleSoftPull, SUBMISSION_TEXTS, waitPastPeriodBoundary,
} from "./users";

// Funding HQ and Dave's path (Funding Task 29, spec §9.3, §12). This spec's own owner (Dave, an owner) and staff member S (assigned, no
// money grant), each with a TOTP factor of their own and signed in once in a context of their own. Dave makes the funding client on the
// New client form; S takes the application and asks for the documents and the five authorizations; the client answers on the link in a
// context with no login; Dave takes the file through every gate built since the plan: an active lender with its signed agreement (FR45),
// the package check, the disclosure opened before the choice (FR48), the client's choice before the lender's acceptance (FR47), accepted
// before funded (FR46b) and the funded figures locked once marked (FR50). The authorizations are removed as the superuser before the
// client is (FR26); no step sets a legal hold (FR22).
const CLIENT = "E2E Funding HQ";
const CREDIT = "E2E Funding HQ Credit";
const PLAIN = "E2E Funding HQ Plain";
const EXAMPLE = "Example Capital (Demo)";
const DEAL = "Bakery expansion";
const STALLED = "Stalled bakery file";
const emails = { owner: "e2e-fundinghq-owner@example.com", staff: "e2e-fundinghq-staff@example.com" };
const people = {} as Record<keyof typeof emails, Credentials>;
const pages: Partial<Record<keyof typeof emails, Page>> = {};
// the five business-track authorizations, in the link's order (spec §7)
const TEXTS = { e_records: { title: "Electronic records", body: "I agree to get the records of my file electronically." }, ...SUBMISSION_TEXTS };
const KINDS = ["e_records", "data_sharing", "credit_pull", "application", "fee_terms"] as const;
// FX-0 (FR59): the fee consent names the fee, which only a money holder sets: S asks for the other four, Dave for the fee terms
const STAFF_KINDS = KINDS.filter((kind) => kind !== "fee_terms");
// money a staff member without the grant must never receive, as words or as data (FR49, carry 2)
const MONEY_MARKERS = [
  "Fees invoiced", FEES_COLLECTED_LABEL, "Fees outstanding", "Commissions expected", "Commissions received", "Commissions late", "$5,000", "fees_outstanding_cents",
  "commissions_expected_cents", "hasFees",
];
// the vault alert line's own words (Funding HQ's Needs you), which a staff member without the vault power must never receive
const VAULT_MARKERS = ["Vault alert", "21 vault opens", "More than 20 in one hour is flagged"];
let clientId = 0;
let creditId = 0;
let plainId = 0;
let dealId = 0;
let lenderId = 0;
let today = "";

async function open(who: keyof typeof emails, path: string) {
  const page = pages[who]!;
  await page.goto(path);
  await hydrated(page);
  return page;
}
const dealPage = (who: keyof typeof emails = "owner") => open(who, `/clients/${clientId}/opportunities/${dealId}`);
const hqPath = () => `/clients/${clientId}/funding`;
// F1-6a: the deal page is the route; the lenders, the offers and the documents are its phases (opened where a step needs one)
const lenders = (page: Page) => phase(page, "Lenders");
// Example Capital's submission on the deal, by the status its line starts with ("Submitted · Lender portal · …"), in its row of the
// Lenders phase (fix round 1, EN654 (f)), which openRows opens
const sentItem = (page: Page, status: string) =>
  lenders(page)
    .getByRole("list", { name: `Submissions: ${EXAMPLE}` })
    .getByRole("listitem")
    .filter({ has: page.getByRole("heading", { name: `${EXAMPLE}: Merchant cash advance` }) })
    .filter({ has: page.getByText(new RegExp(`^${status} ·`)) });
const block = (page: Page, item: ReturnType<typeof sentItem>, summary: string) =>
  item.locator("details", { has: page.locator("summary", { hasText: new RegExp(`^${summary.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) }) });
const tile = (page: Page, name: string) => page.getByRole("region", { name: "Numbers" }).getByRole("link", { name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\$]/g, "\\$&")}\\. `) });

async function openRows(page: Page) {
  const closed = lenders(page).locator("details:not([open])", { has: page.locator("summary", { hasText: /^(Answer, conditions, withdraw|Send the package)$/ }) });
  for (let n = await closed.count(); n > 0; n = await closed.count()) await closed.first().locator(":scope > summary").click();
}

async function answer(page: Page, status: string) {
  await openPhase(page, "Lenders");
  await openRows(page);
  const item = sentItem(page, "(Submitted|Offer received)");
  const form = block(page, item, OFFER_WORDS.answer);
  await form.locator("summary").click();
  await form.getByLabel(OFFER_WORDS.answerLabel).selectOption({ label: status });
  await form.getByRole("button", { name: `${OFFER_WORDS.saveAnswer}: ${EXAMPLE}` }).click();
  return form;
}

async function upload(documents: Locator, type: string, name: string) {
  await documents.getByText("Upload a document", { exact: true }).click();
  await documents.getByLabel("Document type").selectOption({ label: type });
  await documents.getByLabel("File", { exact: true }).setInputFiles({ name, mimeType: "application/pdf", buffer: PDF });
  await documents.getByRole("button", { name: "Upload" }).click();
  await expect(documents.getByRole("status").filter({ hasText: "File saved to the vault." })).toBeVisible();
}

async function moveTo(page: Page, stage: string) {
  const panel = await openMoveForm(page); // behind the header's ⋮ (Task 98-2c)
  await panel.getByLabel("Move to stage").selectOption({ label: stage });
  await panel.getByRole("button", { name: "Move", exact: true }).click();
  await expect(panel.locator("form", { has: page.getByLabel("Move to stage") }).getByRole("status")).toHaveText(`Moved to ${stage}.`);
}

test.describe.serial("Funding HQ", () => {
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(12 * 60_000); // may wait up to 10 minutes for a month boundary in Chicago to pass, so "this month" holds
    deleteE2eAuthorizations(); // left by an interrupted run
    for (const name of [CLIENT, CREDIT, PLAIN]) await deleteClientsNamed(name);
    for (const who of ["owner", "staff"] as const) {
      people[who] = await signedUp(emails[who], { role: who });
    }
    creditId = await createPackClient(people.owner, CREDIT, "credit-repair");
    plainId = await createClientAsAdmin(PLAIN);
    await waitPastPeriodBoundary(["America/Chicago"]);
    for (const who of ["owner", "staff"] as const) {
      pages[who] = await (await browser.newContext()).newPage();
      await loginWithMfa(pages[who]!, people[who]);
    }
  });
  test.afterAll(async () => {
    for (const page of Object.values(pages)) await page?.context().close();
    deleteE2eAuthorizations();
    for (const name of [CLIENT, CREDIT, PLAIN]) await deleteClientsNamed(name); // deals, money rows, links, vault rows and files
    for (const email of Object.values(emails)) await deleteUserByEmail(email);
  });

  test("Dave's path: application, link upload and authorizations, matching, package, submission, offer with its disclosure, funded, and the HQ tiles", async ({
    browser,
  }) => {
    test.setTimeout(5 * 60_000);
    // Dave makes the funding client on the New client form
    let page = await open("owner", "/clients/new");
    await page.getByLabel("Name (required)", { exact: true }).fill(CLIENT);
    await page.getByLabel("Time zone (required)").selectOption("America/Chicago");
    await page.getByLabel("Location name (required)").fill("Main office");
    const pack = page.getByLabel("Industry pack (required)");
    await pack.selectOption((await pack.locator("option[value^='funding@']").getAttribute("value"))!);
    await page.getByRole("button", { name: "Create client" }).click();
    await expect(page).toHaveURL(/\/clients\/\d+\/contacts$/);
    clientId = Number(/\/clients\/(\d+)\//.exec(page.url())![1]);
    today = localDate(new Date(), "America/Chicago");
    lenderId = (await seedFundingLenders(clientId)).active;
    await stateExampleSoftPull(clientId);
    await publishAuthorizationTexts(clientId, TEXTS);
    await assignClients(emails.staff, [clientId]);

    // S takes the application: a contact, then the deal at New Application with the facts the lenders' criteria read
    page = await open("staff", `/clients/${clientId}/contacts/new`);
    await page.getByLabel("First name").fill("Dana");
    await page.getByLabel("Last name").fill("Baker");
    await page.getByLabel("Email", { exact: true }).fill("dana.baker@example.com");
    await page.getByRole("button", { name: "Save contact" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Dana Baker" })).toBeVisible();
    await hydrated(page);
    await page.getByText("New deal", { exact: true }).click();
    const [stage] = localQuery<{ id: number }>(
      `select s.id from public.pipeline_stages s join public.pipelines p on p.id = s.pipeline_id where p.client_id = ${clientId} and p.key = 'business_funding' and s.key = 'new_application'`,
    );
    await page.getByLabel("Deal name").fill(DEAL);
    await page.getByLabel("Pipeline and stage").selectOption(String(stage!.id));
    await page.getByLabel("Product", { exact: true }).selectOption("Merchant cash advance");
    await page.getByLabel("Amount requested (USD)", { exact: true }).fill("50000");
    await page.getByLabel("Months in business", { exact: true }).fill("12");
    await page.getByLabel("Average monthly deposits (USD)", { exact: true }).fill("20000");
    await page.getByLabel(/^State \(business/).selectOption("TX");
    await page.getByRole("button", { name: "Add deal" }).click();
    await page.getByRole("link", { name: DEAL }).click();
    await expect(page.getByRole("heading", { level: 1, name: DEAL })).toBeVisible();
    dealId = Number(/\/opportunities\/(\d+)/.exec(page.url())![1]);
    await hydrated(page);
    await openMore(page);
    await expect(page.getByRole("region", { name: "Details" })).toContainText("New Application");
    await openPhase(page, "Documents");

    // S asks for the bank statements and four authorizations, naming Example Capital in each recipient list (carry 1, Consent); the fee
    // terms are not S's to set (FX-0, FR59)
    let form = await expand(page, "Request documents");
    await form.getByRole("button", { name: "Add a document" }).click();
    await form.getByLabel("What the client uploads").fill("Bank statements");
    await form.getByLabel("Type").selectOption("bank_statement");
    await expect(form.getByRole("checkbox", { name: AUTH_KIND_LABELS.fee_terms })).toHaveCount(0);
    await expect(form).toContainText("Fee terms are set by owners, admins and staff with money access.");
    for (const kind of STAFF_KINDS) await form.getByRole("checkbox", { name: AUTH_KIND_LABELS[kind] }).check();
    for (const legend of ["Lenders it may go to", "Lenders that may check (optional)", "Lenders that receive the application"]) {
      await form.getByRole("group", { name: legend }).getByRole("checkbox", { name: EXAMPLE, exact: true }).check();
    }
    await expect(form.getByLabel("Product")).toHaveValue("Merchant cash advance");
    await form.getByRole("button", { name: "Make the link" }).click();
    await expect(form.getByRole("status")).toHaveText("Link made. Copy it from the box above: it is shown only once.");
    const linkUrl = await phase(page, "Documents").getByLabel("Document link").inputValue();

    // Dave asks for the fee terms on a link of their own, naming this client's fee: 10% of the net disbursed
    page = await dealPage();
    await openPhase(page, "Documents");
    form = await expand(page, "Request documents");
    await form.getByRole("checkbox", { name: AUTH_KIND_LABELS.fee_terms }).check();
    await form.getByLabel("Fee (%)").fill("10");
    await form.getByLabel("A percent of").selectOption("net_disbursed");
    await form.getByRole("button", { name: "Make the link" }).click();
    await expect(form.getByRole("status")).toHaveText("Link made. Copy it from the box above: it is shown only once.");
    const feeUrl = await phase(page, "Documents").getByLabel("Document link").inputValue();

    // the client, with no login: the lender named before each tick, all five accepted, the statement uploaded
    let client = await (await browser.newContext()).newPage();
    await client.goto(linkUrl);
    await hydrated(client);
    const box = (kind: (typeof KINDS)[number]) => client.getByRole("article", { name: TEXTS[kind].title });
    await expect(box("data_sharing")).toContainText(`${LINK_COPY.scopeLenderNames}${EXAMPLE}`);
    await expect(box("credit_pull")).toContainText(`${LINK_COPY.scopeLenderNamesPull}${EXAMPLE}`);
    await expect(box("application")).toContainText(`${LINK_COPY.scopeLenderNamesApplication}${EXAMPLE}`);
    for (const kind of STAFF_KINDS) await box(kind).getByRole("checkbox").check();
    await client.getByRole("button", { name: LINK_COPY.confirm }).click(); // one Confirm for every ticked box (Task 36)
    await expect(client.getByRole("region", { name: LINK_COPY.authorizations }).getByRole("status")).toHaveText(LINK_COPY.choicesSaved);
    for (const kind of STAFF_KINDS) await expect(box(kind)).toContainText(LINK_COPY.agreed);
    const statement = client.getByRole("listitem").filter({ has: client.getByRole("heading", { name: "Bank statements" }) });
    await statement.getByLabel(LINK_COPY.uploadLabel).setInputFiles({ name: "March statement.pdf", mimeType: "application/pdf", buffer: PDF });
    await statement.getByRole("button", { name: /^Upload/ }).click();
    await expect(statement.getByRole("status")).toHaveText(LINK_COPY.uploaded);
    // the fee terms, on Dave's link: the fee in words, billed only after funding
    await client.goto(feeUrl);
    await hydrated(client);
    await expect(box("fee_terms")).toContainText(`${LINK_COPY.scopeFee}10% of the amount paid out to you, ${LINK_COPY.feeAfterFunding}`);
    await box("fee_terms").getByRole("checkbox").check();
    await client.getByRole("button", { name: LINK_COPY.confirm }).click();
    await expect(box("fee_terms")).toContainText(LINK_COPY.agreed);
    await client.context().close();
    expect(localQuery<{ kind: string }>(`select kind from public.authorizations where opportunity_id = ${dealId} order by kind`).map((a) => a.kind)).toEqual(
      [...KINDS].sort(),
    );

    // FR45: Example Capital is active, and Dave puts its signed agreement in the vault and on the agreement before anything is packaged
    page = await open("owner", `/clients/${clientId}/funding/lenders/${lenderId}`);
    await upload(page.getByRole("region", { name: "Agreements" }), "Lender agreement", "Signed with Example.pdf");
    const edit = await expand(page, "Edit agreement 1");
    await edit.getByLabel("Signed agreement file").selectOption({ label: "lender-agreement-1.pdf" });
    await edit.getByRole("button", { name: "Save agreement" }).click();
    await expect(edit.getByRole("status").filter({ hasText: "Saved the agreement." })).toBeVisible();
    await expect(page.getByRole("region", { name: "Agreements" }).getByRole("article", { name: "Agreement 1" })).toContainText(
      "Active. Signed file: lender-agreement-1.pdf",
    );

    // Matching: Example Capital fits; its package (portal) passes the check now that the client has agreed; Dave marks it submitted
    page = await dealPage();
    await moveTo(page, "Matching");
    const fit = lenders(page)
      .getByRole("list", { name: "Lenders you have joined" })
      .getByRole("listitem")
      .filter({ has: page.getByText(EXAMPLE, { exact: true }) });
    await expect(fit).toContainText(`${MATCH_WORDS.fits}, rank 1: 12 months in business (needs 6)`);
    await fit.locator("summary", { hasText: `Package for ${EXAMPLE}` }).click();
    await expect(fit.getByRole("radio", { name: "Lender portal" })).toBeChecked();
    await fit.getByRole("button", { name: MATCH_WORDS.make }).click();
    await expect(fit.getByRole("status").filter({ hasText: MATCH_WORDS.packaged })).toBeVisible(); // the row's own line (its submissions have theirs)
    page = await dealPage();
    await openRows(page);
    const packaged = sentItem(page, SUBMISSION_STATUS_WORDS.packaged!);
    await packaged.locator("summary", { hasText: PACKAGE_WORDS.open }).click();
    await packaged.getByRole("region", { name: `Package for ${EXAMPLE}` }).getByRole("button", { name: PACKAGE_WORDS.markSubmitted }).click();
    await expect(sentItem(page, "Submitted").getByRole("status").filter({ hasText: PACKAGE_WORDS.marked })).toBeFocused();
    expect(localQuery<{ grants: number }>(`select cardinality(authorization_ids) as grants from public.submissions where opportunity_id = ${dealId}`)).toEqual([
      { grants: 4 }, // data sharing, credit pull, application and fee terms: the package check's four
    ]);

    // the lender's answer: an offer; the offer recorded, its disclosure uploaded and the offer published onto the client's open link
    await answer(page, SUBMISSION_STATUS_WORDS.offer!);
    await expect(sentItem(page, SUBMISSION_STATUS_WORDS.offer!).getByRole("status").filter({ hasText: OFFER_WORDS.answerSaved })).toBeFocused();
    page = await dealPage();
    const offers = await openPhase(page, "Offers");
    const add = block(page, offers, `${OFFER_WORDS.addOffer}: ${EXAMPLE}`);
    await add.locator("summary").click();
    await add.getByLabel("Amount", { exact: true }).fill("50000");
    await add.getByLabel("Net disbursed", { exact: true }).fill("50000");
    await add.getByLabel("Total repayment or purchased amount", { exact: true }).fill("62500");
    await add.getByLabel("Holdback, as stated", { exact: true }).fill("12% of daily card sales");
    await add.getByLabel("Rate or factor, as stated", { exact: true }).fill("1.25 factor");
    await add.getByLabel(OFFER_WORDS.basis, { exact: true }).fill("50000");
    await add.getByRole("button", { name: OFFER_WORDS.saveOffer }).click();
    const card = offers.getByRole("article", { name: `Offer from ${EXAMPLE}` });
    await expect(card).toContainText(OFFER_WORDS.draft);
    await upload(await openPhase(page, "Documents"), "Lender disclosure", "Example disclosure.pdf");
    page = await dealPage();
    const publish = block(page, card, OFFER_WORDS.publish);
    await publish.locator("summary").click();
    await publish.getByLabel(OFFER_WORDS.disclosure).selectOption({ label: "lender-disclosure-1.pdf" });
    await publish.getByRole("button", { name: OFFER_WORDS.publishButton }).click();
    await expect(offers.getByRole("status").filter({ hasText: OFFER_WORDS.publishedDone })).toBeVisible();

    // FR47: the lender's acceptance waits for the client's choice
    await expect((await answer(page, SUBMISSION_STATUS_WORDS.accepted!)).getByRole("alert")).toHaveText(CHOICE_FIRST);
    expect(localQuery<{ status: string }>(`select status from public.submissions where opportunity_id = ${dealId}`)).toEqual([{ status: "offer" }]);

    // the client, on the same link: FR48, the disclosure opened before the choice is offered; then the choice
    client = await (await browser.newContext()).newPage();
    await client.goto(linkUrl);
    await hydrated(client);
    const offer = client.getByRole("article", { name: EXAMPLE });
    await expect(offer.getByRole("button", { name: new RegExp(`^${LINK_COPY.chooseOffer}`) })).toHaveCount(0);
    await offer.getByRole("button", { name: new RegExp(`^${LINK_COPY.openDisclosure}`) }).click();
    await expect(offer).toContainText("$50,000.00");
    await offer.getByRole("button", { name: new RegExp(`^${LINK_COPY.chooseOffer}`) }).click();
    await expect(offer.getByRole("status")).toHaveText(LINK_COPY.chosen);
    await client.context().close();

    // FR46b: the submission goes accepted before Mark funded; then Closing, the funding confirmation and Mark funded $50,000
    page = await dealPage();
    await answer(page, SUBMISSION_STATUS_WORDS.accepted!);
    await expect(sentItem(page, SUBMISSION_STATUS_WORDS.accepted!).getByRole("status").filter({ hasText: OFFER_WORDS.answerSaved })).toBeFocused();
    await moveTo(page, "Closing");
    await upload(await openPhase(page, "Documents"), "Funding confirmation", "Funded wire.pdf");
    page = await dealPage();
    const mark = await openMarkFunded(page);
    await expect(mark.getByLabel(MONEY_WORDS.lender)).toHaveValue(String(lenderId));
    await expect(mark.getByLabel(MONEY_WORDS.fundedOn)).toHaveValue(today);
    await mark.getByLabel(MONEY_WORDS.funded, { exact: true }).fill("50,000");
    await mark.getByLabel(MONEY_WORDS.net, { exact: true }).fill("50000");
    await mark.getByRole("button", { name: MONEY_WORDS.mark }).click();
    await expect(page.getByRole("status").filter({ hasText: MONEY_WORDS.marked })).toHaveText(`${MONEY_WORDS.marked} ${MONEY_WORDS.feeMade} ${MONEY_WORDS.commissionMade}`);
    await openMore(page);
    await expect(page.getByRole("region", { name: "Details" })).toContainText("Funded");

    // FR50: the funded figures are locked once marked
    page = await dealPage();
    await menuAction(page, /^More actions for /, "Edit deal"); // Task 98-2c: in the header's ⋮
    const change = await headerPanel(page, "Edit deal");
    await change.getByLabel("Funded amount (USD)", { exact: true }).fill("60000");
    await change.getByRole("button", { name: "Save changes" }).click();
    await expect(change.getByRole("alert")).toContainText("The funding figures are locked once the deal is marked funded");
    expect(localQuery<{ cents: number; fee: number; status: string }>(
      `select (o.custom ->> 'funded_amount')::bigint as cents, f.amount_cents as fee, s.status from public.opportunities o join public.deal_fees f on f.opportunity_id = o.id join public.submissions s on s.opportunity_id = o.id where o.id = ${dealId}`,
    )).toEqual([{ cents: 5_000_000, fee: 500_000, status: "funded" }]);

    // Funding HQ, first in the funding client's sidebar after Home and its Results (Task 96: the funding group comes before Customers;
    // Task 91: Results sits with Home)
    const nav = page.getByRole("navigation", { name: "Main" });
    await expect(nav.getByRole("link").nth(2)).toHaveText("Funding HQ");
    await nav.getByRole("link", { name: "Funding HQ", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${hqPath()}$`));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Funding HQ");
    await expect(nav.getByRole("link", { name: "Funding HQ", exact: true })).toHaveAttribute("aria-current", "page");
    await hydrated(page);
    await expect(tile(page, "Funded this month $50,000")).toHaveAttribute("href", `${hqPath()}#funded`);
    await expect(tile(page, "Fees outstanding $5,000")).toBeVisible();
    await expect(tile(page, "Funded this year $50,000")).toBeVisible();
    await expect(tile(page, "Complete documents within 7 days, links made this month 1 of 1")).toBeVisible();
    // Task 98-3a: at most four full-size tiles; the fifth figure is on the small Also line, still a link named by its figure; a 0 (fees
    // invoiced this month, though a fee exists) is named on the Nothing yet line, never a $0 tile
    const numbers = page.getByRole("region", { name: "Numbers" });
    await expect(numbers.locator('[data-slot="tile"]')).toHaveCount(4);
    await expect(tile(page, "Median days from application to funded, this year Same day")).toBeVisible();
    await expect(numbers.getByRole("link", { name: /^Fees invoiced/ })).toHaveCount(0);
    await expect(numbers.getByText(/^Nothing yet: /)).toContainText("Fees invoiced, this month");
    expect(await numbers.innerText()).not.toMatch(/\$0(?![\d,.])/);
    const fundedFile = page.getByRole("table", { name: "Files funded this year" }).getByRole("row").filter({ has: page.getByRole("rowheader", { name: DEAL }) });
    await expect(fundedFile.getByRole("link", { name: DEAL })).toHaveAttribute("href", `/clients/${clientId}/opportunities/${dealId}`);
    await expect(fundedFile).toContainText("$50,000");
    await expect(page.getByRole("region", { name: /^Needs you/ }).getByRole("link", { name: /^Open the file/ })).toHaveCount(0); // no file is stuck
    const scorecard = page.getByRole("table", { name: /^Lender scorecard/ });
    const example = scorecard.getByRole("row").filter({ has: page.getByRole("rowheader", { name: new RegExp(`^${EXAMPLE.replace(/[()]/g, "\\$&")}`) }) });
    await expect(example.getByRole("rowheader")).toHaveText(`${EXAMPLE}Active`);
    await expect(example.getByRole("cell")).toHaveText(["1", "1 of 1 (100%)", "1 of 1 (100%)", "1 of 1 (100%)", "0", "0 days", "0 days", "0", "none"], { useInnerText: true });
    await axe(page);
  });

  test("staff without the money grant sees no money tiles, and the Agency HQ shows Funding files stuck", async () => {
    // a file 10 days in Docs Needed, and a burst of 21 vault opens by Dave this hour (as the superuser: the log is append-only)
    const stalled = await seedDeal(clientId, {
      name: STALLED, stageKey: "docs_needed", pipelineKey: "business_funding", company: "Acme Bakery Two LLC", contactFirst: "Robin", contactLast: "Slow",
      ownerEmail: emails.owner, custom: {},
    });
    // noon on the Chicago calendar day 10 days back, so a daylight-saving change cannot make the gap 9 or 11 days
    localQuery(
      `update public.opportunities set created_at = ((now() at time zone 'America/Chicago')::date - 10 + time '12:00') at time zone 'America/Chicago' where id = ${stalled} returning id`,
    );
    localQuery(
      `insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action, reason) select ${clientId}, u.id, 'document', 1, 'download', 'review' from auth.users u cross join generate_series(1, 21) where u.email = '${emails.owner}' returning id`,
    );

    const staff = await open("staff", hqPath());
    await expect(staff.getByRole("heading", { level: 1 })).toHaveText("Funding HQ");
    await expect(tile(staff, "Funded this month $50,000")).toBeVisible(); // the files' own figures, which every member reads
    await expect(staff.getByRole("region", { name: "Numbers" }).getByRole("link")).toHaveCount(4);
    // Task 98-3a: the stuck file is a line of Needs you, first on the page, with one button to the file
    const needs = staff.getByRole("region", { name: /^Needs you/ });
    const stuck = needs.getByRole("listitem").filter({ hasText: STALLED });
    await expect(stuck).toContainText("10 days in Docs Needed");
    await expect(stuck.getByRole("link", { name: `Open the file: Docs Needed, ${STALLED}` })).toHaveAttribute("href", `/clients/${clientId}/opportunities/${stalled}`);
    await expect(needs.getByText("Vault alert", { exact: true })).toHaveCount(0);
    // carry 2: no money in the HTML or in the RSC payload, as Task 27's review probe read them
    const flight = (page: Page) => page.evaluate(async (url) => (await fetch(url, { headers: { RSC: "1" } })).text(), hqPath());
    for (const body of [await staff.content(), await flight(staff)]) {
      expect(body).toContain(STALLED); // the fetch worked
      for (const marker of MONEY_MARKERS) expect(body, marker).not.toContain(marker);
      // the vault alert is the owners' and admins' (98-3 review m4: these markers are the line's own words, so the check can fail)
      for (const marker of VAULT_MARKERS) expect(body, marker).not.toContain(marker);
    }

    // Dave (positive control): the money and the vault alert, with who, when and how many, and nothing about what was opened
    const owner = await open("owner", hqPath());
    for (const body of [await owner.content(), await flight(owner)]) for (const marker of ["Fees outstanding", "$5,000", ...VAULT_MARKERS]) expect(body, marker).toContain(marker);
    const alert = owner.getByRole("region", { name: /^Needs you/ }).getByRole("listitem").filter({ hasText: "Vault alert" });
    await expect(alert).toContainText(new RegExp(`${emails.owner.replace(/[.]/g, "\\.")}21 vault opens in the hour from \\w{3} \\d+, \\d{4}, \\d+:00 [AP]M C[DS]T\\. More than 20 in one hour is flagged\\.`));
    await expect(alert.getByRole("link", { name: /^Open the vault log/ })).toHaveAttribute("href", `/clients/${clientId}/settings/vault-log`);

    // the Agency HQ flags the client for staff, who still see no money there
    const hq = await open("staff", "/hq");
    const row = hq.getByRole("row").filter({ has: hq.getByRole("rowheader", { name: CLIENT }) });
    await expect(row).toContainText("Funding files stuck");
    await expect(hq.getByRole("link", { name: /^Monthly recurring revenue/ })).toHaveCount(0);
  });

  test("Funding HQ is a 404 for any client not on the funding pack, and only funding clients list it", async () => {
    const page = pages.owner!;
    for (const id of [creditId, plainId]) expect((await page.goto(`/clients/${id}/funding`))?.status(), `client ${id}`).toBe(404);
    await open("owner", `/clients/${creditId}`);
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Funding HQ" })).toHaveCount(0);
    await open("owner", `/clients/${clientId}`);
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Funding HQ" })).toHaveCount(1);
  });

  test("Funding HQ at 375 px has no sideways scroll and scores no axe violation", async () => {
    const page = pages.owner!;
    await page.setViewportSize({ width: 375, height: 812 });
    await open("owner", hqPath());
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Funding HQ");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "the page does not scroll sideways").toBe(true);
    // Task 98-3a: the scorecard's rows stack on a phone, so its card does not scroll either
    const card = page.getByRole("table", { name: /^Lender scorecard/ }).locator("..");
    expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth), "the scorecard fits its card").toBe(true);
    await expect(page.getByRole("table", { name: /^Lender scorecard/ }).getByRole("row").first()).toHaveCSS("display", "flex");
    await axe(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await open("owner", hqPath());
    expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth), "the scorecard fits 1440 px without a cut column").toBe(true);
    await axe(page);
  });
});
