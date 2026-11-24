import { mkdirSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { AUTH_KIND_LABELS } from "../../src/lib/funding/authorizations";
import { INTAKE_WORDS } from "../../src/lib/funding/intake";
import { MONEY_WORDS } from "../../src/lib/funding/money";
import { CHOICE_FIRST, OFFER_WORDS } from "../../src/lib/funding/offers";
import { MATCH_WORDS, PACKAGE_WORDS, SEND_WORDS, SUBMISSION_STATUS_WORDS } from "../../src/lib/funding/submissions";
import { LINK_COPY } from "../../src/lib/funding/templates";
import { addDays, localDate } from "../../src/lib/time";
import {
  axe, type Credentials, deleteE2eAuthorizations, expand, headerPanel, hydrated, localQuery, loginWithMfa, menuAction, openMarkFunded, openMore, openMoveForm, openPhase,
  PAGE_LOAD_MS, PDF, phase,
} from "./helpers";
import {
  assignClients, createClientAsAdmin, createPackClient, deleteClientsNamed, deleteUserByEmail, publishAuthorizationTexts, putOnPlan, seedDeal,
  seedFundingLenders, signedUp, stateExampleSoftPull, SUBMISSION_TEXTS, waitPastPeriodBoundary,
} from "./users";

// Funding HQ and Dave's path (Funding Task 29, spec §9.3, §12). This spec's own owner (Dave, an owner) and staff member S (assigned, no
// money grant), each with a TOTP factor of their own and signed in once in a context of their own. Dave makes the funding client on the
// New client form; S takes the application and asks for the documents and the five authorizations; the client answers on the link in a
// context with no login; Dave takes the file through every gate built since the plan: an active lender with its signed agreement (FR45),
// the package check, the disclosure opened before the choice (FR48), the client's choice before the lender's acceptance (FR47), accepted
// before funded (FR46b) and the funded figures locked once marked (FR50). The authorizations are removed as the superuser before the
// client is (FR26); no step sets a legal hold (FR22).
// F1-9 (funding spec §17.2, rewritten): Funding HQ as a route on F1-2c's reads: the month's sentence (dollars for a money holder, a count
// for everyone else), the facts and each stop's line, All processors, the needs-you cards (the stuck file the one Agency HQ names),
// commissions by month and the scorecard's money columns hidden without the grant (absent from the HTML and the RSC payload), the
// scorecard's period, New deal to the staff form with a client's own required field (C453), and the page at 390 px, 200% text and axe.
const CLIENT = "E2E Funding HQ";
const CREDIT = "E2E Funding HQ Credit";
const PLAIN = "E2E Funding HQ Plain";
const EXAMPLE = "Example Capital (Demo)";
const DEAL = "Bakery expansion";
const STALLED = "Stalled bakery file";
const WAITING = "Waiting bakery file"; // Task F1-10: a file whose statement numbers wait to be confirmed
const emails = { owner: "e2e-fundinghq-owner@example.com", staff: "e2e-fundinghq-staff@example.com" };
const people = {} as Record<keyof typeof emails, Credentials>;
const pages: Partial<Record<keyof typeof emails, Page>> = {};
// the five business-track authorizations, in the link's order (spec §7)
const TEXTS = { e_records: { title: "Electronic records", body: "I agree to get the records of my file electronically." }, ...SUBMISSION_TEXTS };
const KINDS = ["e_records", "data_sharing", "credit_pull", "application", "fee_terms"] as const;
// FX-0 (FR59): the fee consent names the fee, which only a money holder sets: S asks for the other four, Dave for the fee terms
const STAFF_KINDS = KINDS.filter((kind) => kind !== "fee_terms");
// money a staff member without the grant must never receive, as words or as data (FR49, carry 2; F1-9: the funded dollars, the commissions
// by month, the fees to invoice, the scorecard's money columns and the late commission, as words or as the reads' keys)
const MONEY_MARKERS = [
  "Commissions, promised and paid", "Fees to invoice", "Commission promised", "$50,000", "$5,000", "funded_cents", "promised_cents", "paid_cents", "late_commissions",
  "to_invoice", "owes a",
  // F2-A: Fees owed and its card
  "Fees owed", "to bill or collect", "fees-owed", "late_so_far_cents",
  // fix round 1 M4 (EN719): the lender upkeep line's 30-day funded dollars and the agreement's volume minimum
  "$1,000,000", "volume minimum of",
];
// fix round 1 I2 (EN719): a program open to this broker (its one gate, a submission in the last 30 days, which Dave's path sends), of a lender
// the client has not joined
const JOIN = { lender: "E2E Join Capital", program: "E2E Join Capital ISO program" };
// the vault alert line's own words (Funding HQ's Needs you), which a staff member without the vault power must never receive
const VAULT_MARKERS = ["Vault alert", "21 vault opens", "More than 20 in one hour is flagged"];
let clientId = 0;
let creditId = 0;
let plainId = 0;
let dealId = 0;
let lenderId = 0;
let stalledId = 0;
let today = "";
const FIELD_CO = "Fieldcheck Bakery LLC";
// F1-9's screenshots: the ledger's design record, never staged
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/f1-9";
async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
// Task F1-10's screenshots, the same way
const SHOTS_10 = ".superpowers/sdd/2026-10-09-automation-engine/design/built/f1-10";
async function shot10(page: Page, name: string) {
  mkdirSync(SHOTS_10, { recursive: true });
  await page.screenshot({ path: `${SHOTS_10}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
// the no-hub page's line (HQ_WORDS.noHub)
const HQ_NO_HUB = "The route, the commissions and the lender scorecard come with the lender hub, which is not on this client's plan.";
// "Nov 19, 2026": a calendar day as the page words it
const dayText = (iso: string) => new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(iso));
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
// "November": the month of the client's today (America/Chicago)
const monthName = () => new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" }).format(new Date(`${today.slice(0, 7)}-01T12:00:00Z`));
const businessFunding = () => localQuery<{ id: number }>(`select id from public.pipelines where client_id = ${clientId} and key = 'business_funding'`)[0]!.id;
const userId = (email: string) => localQuery<{ id: string }>(`select id::text from auth.users where email = '${email}'`)[0]!.id;
// F1-9: the headline card (the month's sentence is its heading), a stop of the route, and a lender's row of the scorecard
const headline = (page: Page) => page.getByRole("region", { name: /funded (so far|yet) in/ });
const stop = (page: Page, phaseName: string) => page.getByRole("list", { name: "Open files by phase" }).getByRole("link", { name: new RegExp(`^Phase \\d of 6, ${phaseName}\\b`) });
const scoreRow = (page: Page, lender: string) =>
  page.getByRole("table", { name: /^Lender scorecard/ }).getByRole("row").filter({ has: page.getByRole("rowheader", { name: new RegExp(`^${lender.replace(/[()]/g, "\\$&")}`) }) });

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

  test("Dave's path: application, link upload and authorizations, matching, package, submission, offer with its disclosure, funded, and Funding HQ's sentence, commissions and scorecard", async ({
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
    await expect(page).toHaveURL(/\/clients\/\d+$/); // its Home (QA-1 G4)
    clientId = Number(/\/clients\/(\d+)$/.exec(page.url())![1]);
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
    await form.getByRole("radio", { name: "Another fee" }).check(); // F2-B: Which fee starts on the fee agreement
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
    // F2-2b: ticked, then one press of the bar; the dialog says what was packaged
    await fit.getByRole("checkbox", { name: `${SEND_WORDS.sendTo} ${EXAMPLE}` }).check();
    await lenders(page).getByRole("button", { name: SEND_WORDS.press(1) }).click();
    const press = page.getByRole("dialog", { name: SEND_WORDS.press(1) });
    await expect(press.getByRole("radio", { name: "Lender portal" })).toBeChecked();
    await press.getByRole("button", { name: SEND_WORDS.package, exact: true }).click();
    await expect(press.getByRole("heading", { name: SEND_WORDS.made(1, 1) })).toBeFocused();
    await press.getByRole("button", { name: SEND_WORDS.close }).click();
    // fix round 1 (EN890, M4): every lender left was packaged, so the bar has gone and focus goes to the phase's heading
    await expect(lenders(page).getByRole("button", { name: /^Package for / })).toHaveCount(0);
    await expect(lenders(page).getByRole("heading", { level: 2 }).first()).toBeFocused();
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
    // F2-J (ruling EN941, 3): Record an offer sits on the lender's row; the Offers phase publishes
    const row = await openPhase(page, "Lenders");
    const record = row.getByLabel(`${OFFER_WORDS.addOffer}: ${EXAMPLE}`, { exact: true });
    await record.click();
    const add = record.locator("xpath=.."); // its <details>
    await add.getByLabel("Amount", { exact: true }).fill("50000");
    await add.getByLabel(MONEY_WORDS.net, { exact: true }).fill("50000");
    await add.getByLabel("Total payback", { exact: true }).fill("62500");
    await add.locator("summary", { hasText: OFFER_WORDS.moreFromLender }).click(); // F2-2a: the lender's own words are folded
    await add.getByLabel("Holdback, as stated", { exact: true }).fill("12% of daily card sales");
    await add.getByLabel("Rate or factor, as stated", { exact: true }).fill("1.25 factor");
    await add.getByRole("button", { name: OFFER_WORDS.saveOffer }).click();
    const offers = await openPhase(page, "Offers");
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

    // the client, on the same link: the figures and the choice at once, the attached disclosure there to view, never first (C416); the choice
    client = await (await browser.newContext()).newPage();
    await client.goto(linkUrl);
    await hydrated(client);
    const offer = client.getByRole("article", { name: EXAMPLE });
    await expect(offer).toContainText("$50,000"); // F1-10: the file view writes money with no cents as "$50,000"
    await expect(offer.getByRole("button", { name: new RegExp(`^${LINK_COPY.openDisclosure}`) })).toBeVisible();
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
    // Task QF-2 (QA-1 F5): the confirmation uploaded in Documents is named; the amounts start at the offer the client chose
    await expect(mark.getByRole("region", { name: MONEY_WORDS.confirmation })).toContainText(`${MONEY_WORDS.confirmOnFile} funding-confirmation-1.pdf.`);
    await expect(mark.getByLabel(MONEY_WORDS.funded, { exact: true })).toHaveValue("50000.00");
    await expect(mark.getByLabel(MONEY_WORDS.net, { exact: true })).toHaveValue("50000.00");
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
    // UI-1 fix round 1 (EN860, I4): on a deal page the menu opens the group holding it (Customers); Funding opens with its heading
    await nav.getByRole("button", { name: /^Funding/ }).click();
    await expect(nav.getByRole("link").nth(2)).toHaveText("Funding HQ");
    await nav.getByRole("link", { name: "Funding HQ", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${hqPath()}$`));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Funding HQ");
    await expect(nav.getByRole("link", { name: "Funding HQ", exact: true })).toHaveAttribute("aria-current", "page");
    await hydrated(page);
    // F1-9 (§17.2): the month in one sentence, in dollars for a money holder; the funded file is no longer open, so the route counts none
    await expect(page.getByRole("heading", { level: 2, name: `$50,000 funded so far in ${monthName()}.` })).toBeVisible();
    await expect(headline(page)).toContainText("No files are open.");
    await expect(stop(page, "Funded")).toContainText("None open; 1 funded this month");
    await expect(stop(page, "Funded")).toHaveAttribute("href", `/clients/${clientId}/pipelines?pipeline=${businessFunding()}&phase=funded`);
    // commissions by the month the file funded
    const ledger = page.getByRole("table", { name: /^Commissions by the month the files funded/ });
    await expect(ledger.getByRole("row").filter({ has: page.getByRole("rowheader", { name: new RegExp(`^${monthName()}`) }) })).toContainText("$50,000");
    // F2-A: Fees owed replaces "Fees to invoice from ...": the fee not billed yet (10% of the net disbursed), its next step on the deal, and
    // the needs-you card that counts it
    await expect(page.getByRole("region", { name: "Commissions, promised and paid" })).not.toContainText("Fees to invoice");
    const owed = page.getByRole("region", { name: "Fees owed" });
    await expect(owed).toContainText("Fees from funded files not paid yet, oldest due first.");
    await expect(owed.getByRole("listitem")).toHaveCount(1);
    await expect(owed.getByRole("listitem")).toContainText("Dana Baker$5,000 fee");
    await expect(owed.getByRole("listitem")).toContainText("Not billed yet");
    await expect(owed.getByRole("link", { name: "Record the bill you sent for Dana Baker" })).toHaveAttribute("href", `/clients/${clientId}/opportunities/${dealId}#phase-funded`);
    await expect(page.locator("#needs")).toContainText("1 fee to bill or collect");
    await expect(page.locator("#needs")).toContainText("Dana Baker's $5,000 fee is not billed yet.");
    await expect(page.locator("#needs").getByRole("link", { name: /See the fees/ })).toHaveAttribute("href", "#fees-owed");
    // the scorecard: components only, the money columns for a money holder
    const example = scoreRow(page, EXAMPLE);
    await expect(example).toContainText("100%");
    await expect(example).toContainText("1 of 1");
    await expect(example).toContainText("$50,000");
    await expect(example).toContainText("1 file");
    await expect(page.getByRole("table", { name: /^Lender scorecard/ }).getByRole("columnheader", { name: "Commission promised" })).toBeVisible();
    await expect(page.getByRole("region", { name: /^Needs you/ }).getByRole("link", { name: /^Open the file/ })).toHaveCount(0); // no file is stuck
    // Task F1-11 (C482, EN757): no state deadline card, button or "Not applying" list, though this client has Texas's and California's due
    await expect(page.getByRole("region", { name: /^Needs you/ })).not.toContainText(/State deadline|Texas: |California: |Mark as done|Does not apply|Not applying/);
    await axe(page);
  });

  test("staff without the money grant: counts, never dollars; the stuck file is the one Agency HQ names, with the same reason", async () => {
    // a file 10 days in Docs Needed, and a burst of 21 vault opens by Dave this hour (as the superuser: the log is append-only)
    stalledId = await seedDeal(clientId, {
      name: STALLED, stageKey: "docs_needed", pipelineKey: "business_funding", company: "Acme Bakery Two LLC", contactFirst: "Robin", contactLast: "Slow",
      ownerEmail: emails.owner, custom: {},
    });
    // noon on the Chicago calendar day 10 days back, so a daylight-saving change cannot make the gap 9 or 11 days
    localQuery(
      `update public.opportunities set created_at = ((now() at time zone 'America/Chicago')::date - 10 + time '12:00') at time zone 'America/Chicago' where id = ${stalledId} returning id`,
    );
    localQuery(
      `insert into public.vault_access_log (client_id, user_id, item_kind, item_id, action, reason) select ${clientId}, u.id, 'document', 1, 'download', 'review' from auth.users u cross join generate_series(1, 21) where u.email = '${emails.owner}' returning id`,
    );
    // fix round 1 (EN719): I2 one Open now program of a prospect lender; M3 the broker's insurance ends in 10 days (an upkeep line from the one
    // broker profile read; no address, so that card stays); M4 Example Capital's agreement asks $1,000,000 a month, above its $50,000
    localQuery(
      `with l as (insert into public.lenders (client_id, name, class, status) values (${clientId}, '${JOIN.lender}', 'mca', 'prospect') returning id)
       insert into public.lender_programs (client_id, lender_id, key, name, products, gates)
       select ${clientId}, l.id, 'e2e_join', '${JOIN.program}', '{"Merchant cash advance"}',
              '[{"kind": "monthly_submissions", "value": 1, "source": "E2E", "url": "https://example.com/join", "verified_on": "2026-10-01"}]'::jsonb from l returning id`,
    );
    localQuery(`insert into public.broker_profiles (client_id, insurance_expires_on) values (${clientId}, '${addDays(today, 10)}') returning client_id`);
    localQuery(`update public.lender_agreements set volume_minimum_cents = 100000000 where lender_id = ${lenderId} returning id`);

    const staff = await open("staff", hqPath());
    await expect(staff.getByRole("heading", { level: 1 })).toHaveText("Funding HQ");
    // the sentence counts for a member without the money grant; the facts name the stuck file's days in its stage (C437)
    await expect(staff.getByRole("heading", { level: 2, name: `1 file funded so far in ${monthName()}.` })).toBeVisible();
    await expect(headline(staff)).toContainText("1 file is open. One has sat 10 days in Docs Needed.");
    // UI-1 (EN858): the open files' count opens them, on the Business funding board
    await expect(headline(staff).getByRole("link", { name: "1 file", exact: true })).toHaveAttribute("href", `/clients/${clientId}/pipelines?pipeline=${businessFunding()}`);
    await expect(stop(staff, "Documents")).toContainText("1 stuck, 10 days");
    await expect(stop(staff, "Documents")).toHaveAccessibleName(/^Phase 2 of 6, Documents, needs you: 1 open file/);
    // the stuck file is a card of Needs you, with one button to the file
    const needs = staff.getByRole("region", { name: /^Needs you/ });
    const stuck = needs.getByRole("listitem").filter({ hasText: STALLED });
    await expect(stuck).toContainText("10 days in Docs Needed.");
    await expect(stuck.getByRole("link", { name: `Open the file: Docs Needed, ${STALLED}` })).toHaveAttribute("href", `/clients/${clientId}/opportunities/${stalledId}`);
    await expect(needs.getByText("Vault alert", { exact: true })).toHaveCount(0);
    // M3: the broker's insurance, from the broker profile the page reads once; M4: the volume line with no dollar
    await expect(needs).toContainText(`Insurance expires ${dayText(addDays(today, 10))}.`);
    await expect(needs).toContainText(`Funding with ${EXAMPLE} in the last 30 days is below the agreement's volume minimum.`);
    // I2: the next lender to join, with its button
    await expect(staff.getByText(`Next lender to join: ${JOIN.lender}.`)).toBeVisible();
    await expect(staff.getByRole("button", { name: `Start the application: ${JOIN.program}` })).toBeVisible();
    // no money section, and the scorecard without its money columns (absent, not blank)
    await expect(staff.getByRole("region", { name: "Commissions, promised and paid" })).toHaveCount(0);
    await expect(staff.getByRole("table", { name: /^Lender scorecard/ }).getByRole("columnheader", { name: "Commission promised" })).toHaveCount(0);
    await expect(scoreRow(staff, EXAMPLE)).toContainText("1 file");
    await shot(staff, "hq-staff-1440");
    // carry 2: no money in the HTML or in the RSC payload
    const flight = (page: Page) => page.evaluate(async (url) => (await fetch(url, { headers: { RSC: "1" } })).text(), hqPath());
    for (const body of [await staff.content(), await flight(staff)]) {
      expect(body).toContain(STALLED); // the fetch worked
      for (const marker of MONEY_MARKERS) expect(body, marker).not.toContain(marker);
      for (const marker of VAULT_MARKERS) expect(body, marker).not.toContain(marker);
    }

    // Dave (positive control): the money and the vault alert, with who, when and how many, and nothing about what was opened
    const owner = await open("owner", hqPath());
    for (const body of [await owner.content(), await flight(owner)]) for (const marker of ["Commissions, promised and paid", "$50,000", "volume minimum of $1,000,000", ...VAULT_MARKERS]) expect(body, marker).toContain(marker);
    const alert = owner.getByRole("region", { name: /^Needs you/ }).getByRole("listitem").filter({ hasText: "Vault alert" });
    await expect(alert).toContainText(new RegExp(`${emails.owner.replace(/[.]/g, "\\.")}21 vault opens in the hour from \\w{3} \\d+, \\d{4}, \\d+:00 [AP]M C[DS]T\\. More than 20 in one hour is flagged\\.`));
    await expect(alert.getByRole("link", { name: /^Open the vault log/ })).toHaveAttribute("href", `/clients/${clientId}/settings/vault-log`);
    await shot(owner, "hq-money-1440");

    // Agency HQ flags the client for staff, who still see no money there, and names the same file with the same reason (§17.2, F1-2c parity)
    const hq = await open("staff", "/hq");
    const row = hq.getByRole("row").filter({ has: hq.getByRole("rowheader", { name: CLIENT }) });
    await expect(row).toContainText("Funding files stuck");
    await expect(hq.getByRole("region", { name: /^Needs you/ }).getByRole("listitem").filter({ hasText: CLIENT }).filter({ hasText: STALLED })).toContainText(`${STALLED}: 10 days in Docs Needed.`);
    await expect(hq.getByRole("link", { name: /^Monthly recurring revenue/ })).toHaveCount(0);
  });

  test("All processors: one owner's route, sentence, stuck file and needs; the money and the scorecard stay client-wide", async () => {
    localQuery(`update public.opportunities o set owner_user_id = u.id from auth.users u where u.email = '${emails.staff}' and o.id = ${dealId} returning o.id`); // the funded file is S's; the stalled one Dave's
    const page = await open("owner", hqPath());
    const processor = page.getByRole("combobox", { name: "Processor" });
    await expect(processor).toHaveValue("");
    await processor.selectOption({ label: emails.staff });
    await expect(page).toHaveURL(/[?&]owner=[0-9a-f-]{36}/);
    await expect(page.getByRole("heading", { level: 2, name: `$50,000 funded so far in ${monthName()}.` })).toBeVisible();
    await expect(headline(page)).toContainText("No files are open.");
    await expect(page.getByRole("region", { name: /^Needs you/ }).getByRole("listitem").filter({ hasText: STALLED })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Commissions, promised and paid" })).toContainText("$50,000"); // client-wide
    await expect(scoreRow(page, EXAMPLE)).toContainText("1 of 1");
    await shot(page, "hq-money-processor-1440");

    await page.getByRole("combobox", { name: "Processor" }).selectOption({ label: emails.owner });
    await expect(page.getByRole("heading", { level: 2, name: `Nothing funded yet in ${monthName()}.` })).toBeVisible();
    await expect(headline(page)).toContainText("1 file is open. One has sat 10 days in Docs Needed.");
    await expect(page.getByRole("region", { name: /^Needs you/ }).getByRole("listitem").filter({ hasText: STALLED })).toBeVisible();
    await expect(page.getByRole("region", { name: "Commissions, promised and paid" })).toContainText("$50,000"); // still client-wide

    // each stop opens the deals board at that phase's stages
    await stop(page, "Documents").click();
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/pipelines\\?pipeline=${businessFunding()}&phase=documents$`));
    await expect(page.getByText("Showing the Documents phase", { exact: false })).toBeVisible();
    await expect(page.getByText(STALLED, { exact: true })).toBeVisible();
    await expect(page.getByText(DEAL, { exact: true })).toHaveCount(0); // funded: another phase
    await expect(page.getByText(/newest 500/)).toHaveCount(0);
    // M2 (EN719), then Task QF-4 (QA-2 SC1): 501 newer closed deals no longer push the stalled file off the phase's board; each column reads its
    // own newest cards and the board has no 500 cap, so there is no note to give
    localQuery(
      `insert into public.opportunities (client_id, pipeline_id, stage_id, name, status)
       select ${clientId}, s.pipeline_id, s.id, 'E2E cap filler ' || g, 'lost' from public.pipeline_stages s cross join generate_series(1, 501) g
       where s.pipeline_id = ${businessFunding()} and s.kind = 'lost' and s.position = (select min(position) from public.pipeline_stages where pipeline_id = ${businessFunding()} and kind = 'lost')
       returning id`,
    );
    await page.reload();
    await expect(page.getByText(STALLED, { exact: true })).toBeVisible();
    await expect(page.getByText(/newest 500/)).toHaveCount(0);
    localQuery(`delete from public.opportunities where client_id = ${clientId} and name like 'E2E cap filler %' returning id`);

    // staff, with the processor set too
    const staff = await open("staff", `${hqPath()}?owner=${userId(emails.owner)}`);
    await expect(staff.getByRole("heading", { level: 2, name: `Nothing funded yet in ${monthName()}.` })).toBeVisible();
    await expect(staff.getByRole("combobox", { name: "Processor" })).toHaveValue(userId(emails.owner));
    await shot(staff, "hq-staff-processor-1440");
    // an id that is no user id is All processors
    const odd = await open("owner", `${hqPath()}?owner=not-a-user`);
    await expect(odd.getByRole("combobox", { name: "Processor" })).toHaveValue("");
  });

  test("the scorecard's period: Jan 1 to today by default, another period by its dates, a period that cannot be read said so", async () => {
    const page = await open("owner", hqPath());
    const card = page.getByRole("region", { name: "Lender scorecard" });
    await expect(card).toContainText("Jan 1 – ");
    await card.getByLabel("From").fill("2025-01-01");
    await card.getByLabel("To", { exact: true }).fill("2025-12-31");
    await expect(page).toHaveURL(/from=2025-01-01&to=2025-12-31/);
    await expect(card).toContainText("Jan 1 – Dec 31, 2025");
    await expect(scoreRow(page, EXAMPLE)).toContainText("No submissions");
    await page.goto(`${hqPath()}?from=2025-12-31&to=2025-01-01`);
    await hydrated(page);
    await expect(page.getByRole("form", { name: "Scorecard period" }).getByRole("status")).toHaveText("Those dates could not be read as a period, so the scorecard shows Jan 1 to today.");
    await expect(scoreRow(page, EXAMPLE)).toContainText("1 of 1");
    await axe(page);
  });

  test("C453: New deal opens the staff form, which asks the client's own required field and saves nothing until it is answered", async () => {
    localQuery(
      `insert into public.field_definitions (client_id, object, key, label, type, options, required, position)
       values (${clientId}, 'opportunity', 'lead_source', 'Lead source', 'dropdown', '["Phone", "Partner"]', true, 999) returning id`,
    );
    const page = await open("owner", hqPath());
    // F2-H (Nice to have 1): the public online application's link, with Copy, for every member who reaches the client
    const online = page.getByRole("region", { name: "Your online application" });
    await expect(online).toContainText(/\/apply\/[a-z0-9-]+/);
    await expect(online.getByRole("button", { name: "Copy the online application link" })).toBeVisible();
    await page.getByRole("link", { name: "New deal" }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/funding/apply$`));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("New application");
    await hydrated(page);
    await page.getByLabel("First name", { exact: true }).fill("Robin");
    await page.getByLabel("Last name", { exact: true }).fill("Fieldcheck");
    await page.getByLabel("Email", { exact: true }).fill("robin.fieldcheck@example.com");
    await page.getByLabel("Phone", { exact: true }).fill("(312) 555-0145");
    await page.getByLabel("Share of the business").fill("100");
    await page.getByLabel("Legal business name").fill(FIELD_CO);
    await page.getByLabel("Kind of business").selectOption("LLC");
    await page.getByLabel("Industry", { exact: true }).fill("Bakery");
    // F2-C1: the staff form has a State in the home address too; the business's is in its own group
    await page.getByRole("group", { name: "Where the business is" }).getByLabel("State", { exact: true }).selectOption("IL");
    await page.getByLabel("Month", { exact: true }).selectOption("01");
    await page.getByLabel("Year", { exact: true }).fill("2020");
    await page.getByLabel("Average monthly sales").fill("15,000");
    // F2-H (Nice to have 2): no count of advances is asked; the deal's advances card holds the rows
    await expect(page.getByRole("radiogroup", { name: "An open advance or business loan right now?" })).toHaveCount(0);
    await page.getByLabel("Personal credit score, roughly").selectOption("650-699");
    await page.getByLabel("Amount", { exact: true }).fill("40,000");
    await page.getByLabel("What the money is for").fill("A new oven");
    await page.getByLabel("Kind of funding").selectOption("Term loan");
    await page.getByLabel(INTAKE_WORDS.businessPurpose).check();
    const source = page.getByLabel("Lead source (required)");
    await page.getByRole("button", { name: "Save the application" }).click();
    await expect(source).toHaveAttribute("aria-invalid", "true");
    await expect(source).toBeFocused();
    await expect(source).toHaveAccessibleDescription("Required");
    expect(localQuery<{ n: number }>(`select count(*)::int as n from public.companies where client_id = ${clientId} and name = '${FIELD_CO}'`)).toEqual([{ n: 0 }]);
    await shot(page, "staff-form-required-field-1440");
    await axe(page);
    await source.selectOption("Phone");
    await page.getByRole("button", { name: "Save the application" }).click();
    await expect(page).toHaveURL(/\/clients\/\d+\/opportunities\/\d+$/, { timeout: PAGE_LOAD_MS });
    const made = Number(new URL(page.url()).pathname.split("/").at(-1));
    expect(
      localQuery<{ source: string; companies: number }>(
        `select o.custom ->> 'lead_source' as source, (select count(*)::int from public.companies where client_id = ${clientId} and name = '${FIELD_CO}') as companies from public.opportunities o where o.id = ${made}`,
      ),
    ).toEqual([{ source: "Phone", companies: 1 }]);
    // F2-H (Must fix 1): the phone file has the applicant's link, as the online application makes one, issued, and no advances count
    const links = localQuery<{ source: string; issued: boolean; asks: string; count: unknown }>(
      `select l.source, l.issued_at is not null as issued, (select string_agg(coalesce(r.authorization_kind, r.item_key, r.kind), ',' order by r.position) from public.document_requests r where r.link_id = l.id) as asks,
              o.custom -> 'existing_advances' as count
       from public.document_links l join public.opportunities o on o.id = l.opportunity_id where l.opportunity_id = ${made}`,
    );
    expect(links).toMatchObject([{ source: "staff", issued: true, count: null }]);
    expect(links[0]!.asks).toMatch(/^details,bank_statements,owner_id,.*fee_terms,application$/); // the sharing and credit boxes ride when their texts are published
    localQuery(`delete from public.field_definitions where client_id = ${clientId} and key = 'lead_source' returning id`);
  });

  test("Funding HQ is a 404 for any client not on the funding pack, and only funding clients list it", async () => {
    const page = pages.owner!;
    for (const id of [creditId, plainId]) expect((await page.goto(`/clients/${id}/funding`))?.status(), `client ${id}`).toBe(404);
    await open("owner", `/clients/${creditId}`);
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Funding HQ" })).toHaveCount(0);
    await open("owner", `/clients/${clientId}`);
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Funding HQ" })).toHaveCount(1);
  });

  test("at 390 px no sideways scroll, the route down the card and phone actions 44 px; 200% text fits; every control 24 px; axe at 390 and 1440", async () => {
    test.setTimeout(240_000);
    for (const who of ["owner", "staff"] as const) {
      const page = pages[who]!;
      for (const [suffix, path] of [["", hqPath()], ["-processor", `${hqPath()}?owner=${userId(emails.owner)}`]] as const) {
        await page.setViewportSize({ width: 390, height: 844 });
        await open(who, path);
        await expect(page.getByRole("heading", { level: 1 })).toHaveText("Funding HQ");
        expect(await fits(page), `${who}${suffix} at 390 px`).toBe(true);
        // the route is a list down the card
        const [first, second] = [await stop(page, "Apply").boundingBox(), await stop(page, "Documents").boundingBox()];
        expect(second!.y, "the stops go down the card").toBeGreaterThanOrEqual(first!.y + first!.height - 1);
        for (const action of [page.getByRole("link", { name: "New deal" }), page.getByRole("button", { name: /^Start the application/ })]) {
          expect((await action.boundingBox())!.height).toBeGreaterThanOrEqual(44); // fix round 1 I2: the program seeded above, so both are there
        }
        // F2-A: Fees owed at 390 px, for the money holder only
        await expect(page.getByRole("region", { name: "Fees owed" })).toHaveCount(who === "owner" ? 1 : 0);
        await shot(page, `hq-${who === "owner" ? "money" : "staff"}${suffix}-390`);
        if (!suffix) await axe(page);
      }
      // 200% text at a 640 px window (a 1280 px window zoomed): the page still fits
      await page.setViewportSize({ width: 640, height: 800 });
      await open(who, hqPath());
      await page.evaluate(() => {
        document.documentElement.style.fontSize = "200%";
      });
      expect(await fits(page), `${who} at 200% text`).toBe(true);
      if (who === "owner") await shot(page, "hq-money-200-percent");
      await page.setViewportSize({ width: 1440, height: 900 });
      await open(who, hqPath());
      expect(await fits(page), `${who} at 1440 px`).toBe(true);
      // every control is at least 24 px (WCAG 2.5.8); a link inline in a line of text is the rule's own exception (a scorecard row's name,
      // whose row is the target)
      for (const control of await page.locator("main").locator("a, button, select, input:not([type=hidden])").all()) {
        if (!(await control.isVisible()) || (await control.evaluate((el) => getComputedStyle(el).display === "inline"))) continue;
        const box = (await control.boundingBox())!;
        expect(Math.min(box.width, box.height), await control.evaluate((el) => el.outerHTML.slice(0, 120))).toBeGreaterThanOrEqual(24);
      }
      await axe(page);
    }
    // I2: Start the application tracks it and marks the lender applying, so no program is offered next
    const page = await open("owner", hqPath());
    await page.getByRole("button", { name: `Start the application: ${JOIN.program}` }).click();
    await expect(page.getByRole("status").filter({ hasText: "Application started. It is tracked as a deal." })).toBeFocused();
    await expect(page.getByText("No program is open to you now. Programs says what each one still needs.")).toBeVisible();
    await expect(page.getByText(`Next lender to join: ${JOIN.lender}.`)).toHaveCount(0);
  });

  // Task F1-10 (§17.2 item 3): numbers waiting to be confirmed, from F1-3b's figuresWaiting: one card for the file that has waited longest,
  // one action that opens that deal's Review. Statement rows are the vault grant's (G1): staff without it get no card. All processors
  // keeps one owner's.
  test("Needs you: the statement numbers waiting to be confirmed, one card, Review the numbers; vault holders only", async () => {
    // a file in Review of its own (so this test needs no earlier one's state): its statement, stored by staff and read by the reader, its
    // six numbers not confirmed yet
    const waitingId = await seedDeal(clientId, {
      name: WAITING, stageKey: "in_review", pipelineKey: "business_funding", company: "Acme Bakery Three LLC", contactFirst: "Robin", contactLast: "Wait",
      ownerEmail: emails.owner, custom: {},
    });
    const [document] = localQuery<{ id: number }>(
      `insert into public.vault_documents (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, storage_path)
       select o.client_id, o.contact_id, o.id, 'bank_statement', 'statement-1.pdf', 'application/pdf', 1000, 'stored', 'staff', o.client_id || '/e2e-hq-statement' from public.opportunities o where o.id = ${waitingId} returning id`,
    );
    const [read] = localQuery<{ id: number }>(
      `insert into public.statement_reads (client_id, opportunity_id, vault_document_id, status, requested_by, file_sha256, page_count, pages_scanned, read_at)
       values (${clientId}, ${waitingId}, ${document!.id}, 'read', '${userId(emails.owner)}', sha256(convert_to('e2e-hq', 'UTF8')), 2, '{1,2}', now() - interval '1 minute') returning id`,
    );
    localQuery(
      `insert into public.statement_periods (client_id, read_id, opportunity_id, account_last4, period_start, period_end, deposits_cents, deposits_page, withdrawals_cents, withdrawals_page, balance_sum_cents, balance_days, balance_pages)
       values (${clientId}, ${read!.id}, ${waitingId}, '1234', date_trunc('month', current_date - interval '1 month')::date, (date_trunc('month', current_date) - interval '1 day')::date, 4000000, 1, 3500000, 1, 30000000, 30, '{2}') returning id`,
    );
    const owner = await open("owner", hqPath());
    const card = owner.getByRole("region", { name: /^Needs you/ }).getByRole("listitem").filter({ hasText: "Statement numbers" });
    await expect(card).toContainText(WAITING);
    await expect(card).toContainText(`6 numbers wait to be confirmed since ${dayText(today)}.`);
    const review = card.getByRole("link", { name: /^Review the numbers/ });
    await expect(review).toHaveAttribute("href", `/clients/${clientId}/opportunities/${waitingId}#phase-review`);
    await axe(owner);
    await shot10(owner, "hq-numbers-waiting-1440");
    // the one action opens the deal at its Review
    await review.click();
    // the deal opens its Review phase and moves focus to its heading; the fragment then comes off the address (phase.tsx useFragment)
    await expect(owner.getByRole("heading", { level: 2, name: /^Phase [1-6] of 6, Review(,|:|$)/ })).toBeFocused({ timeout: 15_000 });
    await expect(owner).toHaveURL(new RegExp(`/opportunities/${waitingId}$`));
    // All processors: the file is Dave's, so S's view has no card and Dave's has it
    await open("owner", `${hqPath()}?owner=${userId(emails.staff)}`);
    await expect(owner.getByRole("region", { name: /^Needs you/ }).getByText("Statement numbers", { exact: true })).toHaveCount(0);
    await open("owner", `${hqPath()}?owner=${userId(emails.owner)}`);
    await expect(owner.getByRole("region", { name: /^Needs you/ }).getByText("Statement numbers", { exact: true })).toHaveCount(1);
    // G1: staff without the vault grant read no statement row, so no card and nothing of it in the page or its payload
    const staff = await open("staff", hqPath());
    await expect(staff.getByRole("region", { name: /^Needs you/ })).toBeVisible();
    await expect(staff.getByText("Statement numbers", { exact: true })).toHaveCount(0);
    for (const body of [await staff.content(), await staff.evaluate(async (url) => (await fetch(url, { headers: { RSC: "1" } })).text(), hqPath())]) expect(body).not.toContain("Review the numbers");
    // at 390 the card's action is a full-width 44 px button, and the page still fits
    await owner.setViewportSize({ width: 390, height: 844 });
    await open("owner", hqPath());
    expect(await fits(owner)).toBe(true);
    expect((await owner.getByRole("link", { name: /^Review the numbers/ }).boundingBox())!.height).toBeGreaterThanOrEqual(44); // M7: §17.7's phone action
    await shot10(owner, "hq-numbers-waiting-390");
    await owner.setViewportSize({ width: 1440, height: 900 });
  });

  // C458 (F1-9 re-review R1): Funding HQ without the lender hub, signed in as a member without the money grant: the funded tiles count files,
  // the funded list has no Funded column, and no funded dollar reaches the HTML or the RSC payload (a money={true} mutant on the page dies)
  test("without the lender hub, staff without the money grant: files counted, never a funded dollar in the page or its payload", async () => {
    const [plan] = localQuery<{ plan_key: string | null; addons: string[]; ai_tier: string | null; internal: boolean }>(
      `select plan_key, to_json(addons) as addons, ai_tier, internal from public.client_plans where client_id = ${clientId}`,
    );
    await putOnPlan(clientId, { plan_key: "starter", addons: [] }); // the lender hub off
    try {
      const staff = await open("staff", hqPath());
      await expect(staff.getByText(HQ_NO_HUB)).toBeVisible();
      const numbers = staff.getByRole("region", { name: "Numbers" });
      await expect(numbers.getByRole("link", { name: /^Funded this year\b/ })).toContainText("1 file");
      const funded = staff.getByRole("table", { name: "Files funded this year" });
      await expect(funded.getByRole("row").filter({ hasText: DEAL })).toHaveCount(1);
      await expect(funded.getByRole("columnheader", { name: "Funded", exact: true })).toHaveCount(0);
      const flight = (page: Page) => page.evaluate(async (url) => (await fetch(url, { headers: { RSC: "1" } })).text(), hqPath());
      for (const body of [await staff.content(), await flight(staff)]) {
        expect(body).toContain(DEAL); // the fetch worked
        for (const marker of ["$50,000", "$5,000", "Fees outstanding", "funded_cents"]) expect(body, marker).not.toContain(marker);
      }
      await axe(staff);
      await shot10(staff, "hq-no-hub-staff-1440");
      // Dave (positive control): the same page with the money grant shows the dollars
      const owner = await open("owner", hqPath());
      for (const body of [await owner.content(), await flight(owner)]) expect(body, "$50,000").toContain("$50,000");
    } finally {
      // the plan as it was (no row: none again)
      if (plan) await putOnPlan(clientId, { plan_key: plan.plan_key as "starter" | null, addons: plan.addons, ai_tier: plan.ai_tier as "growth" | null, internal: plan.internal });
      else localQuery(`delete from public.client_plans where client_id = ${clientId} returning client_id`);
    }
  });
});
