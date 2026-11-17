import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { AUTH_KIND_LABELS } from "../../src/lib/funding/authorizations";
import { claimProblems } from "../../src/lib/funding/claims";
import { MONEY_WORDS } from "../../src/lib/funding/money";
import { CHOICE_FIRST, DECLINE_CODE_WORDS, NO_DISCLOSURE_CHOICES, NO_DISCLOSURE_WORDS, OFFER_WORDS, STIP_STATUS_WORDS } from "../../src/lib/funding/offers";
import { JOINED_WORDS, MATCH_WORDS, PACKAGE_WORDS, SEND_WORDS, SUBMISSION_STATUS_WORDS } from "../../src/lib/funding/submissions";
import { LINK_COPY } from "../../src/lib/funding/templates";
import { ageMfa, axe, type Credentials, deleteE2eAuthorizations, expand, hydrated, localQuery, loginWithMfa, menuAction, openMore, openPhase, PDF, phase } from "./helpers";
import {
  createPackClient, deleteClientsNamed, deleteUserByEmail, linkToken, publishAuthorizationTexts, seedDeal, seedFeeConsent, seedFundingLenders, seedSubmissionLenders,
  signedUp, SUBMISSION_TEXTS,
} from "./users";

// The matching panel, packaging and submit on a funding deal (Funding Task 24, spec §5.4, §5.5). This spec's own owner (with a TOTP factor
// of its own, signed in once in a context of its own: a code is not used twice) makes a funding client with five fictional lenders
// (seedFundingLenders, seedSubmissionLenders), a business funding deal with figures and a personal funding deal. The client gives the four
// authorizations the package check reads through the document link, so those authorizations are removed as the superuser before the
// client is (FR26: deleteE2eAuthorizations, also run by global setup after a crashed run). No step sets a legal hold (FR22).
// Task 25 goes on with the same deal: stips asked of the client on the link, an offer with its disclosure to view (C416), the client's choice
// before the lender's acceptance (FR47), and a decline with its reason and the next lenders that fit.
const ownerEmail = "e2e-submissions-owner@example.com";
const CLIENT = "E2E Submissions";
const EXAMPLE = "Example Capital (Demo)";
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/f1-5a"; // Task F1-5a's offers on the link: the ledger's design record, never staged
const CHOICE_SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/f2-2a"; // F2-2a's form, dialog and link: the design record, never staged
const PRESS_SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/f2-2b"; // F2-2b's press: the design record, never staged
const shot = (page: Page, name: string) => page.screenshot({ path: `${CHOICE_SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
let owner: Credentials;
let clientId = 0;
let dealId = 0;
let personalId = 0;
let lenders: { active: number; paused: number };
let staff: Page | null = null;
let linkUrl = ""; // the deal's link made in test 2, still open for Task 25's tests
let offerLinkUrl = ""; // the link the disclosure test's offer made, still open for EN642's

// F1-6a: the deal page is the route; the lenders and their submissions are its Lenders phase, opened (it is current at Matching)
async function dealPage(id = dealId) {
  await staff!.goto(`/clients/${clientId}/opportunities/${id}`);
  await hydrated(staff!);
  return openPhase(staff!, "Lenders");
}
// a lender you have joined, in the ranked list; one not joined yet, in the folded list under it
const lenderItem = (section: ReturnType<Page["getByRole"]>, name: string) =>
  section.getByRole("list", { name: JOINED_WORDS.list }).getByRole("listitem").filter({ has: staff!.getByText(name, { exact: true }) });
const otherItem = (section: ReturnType<Page["getByRole"]>, name: string) =>
  section.getByRole("list", { name: /^Lenders you have not joined yet/ }).getByRole("listitem").filter({ has: staff!.getByText(name, { exact: true }) });
// the Offers phase, opened, and an offer's card in it
const offersPhase = () => openPhase(staff!, "Offers");
const card = (lender: string) => phase(staff!, "Offers").getByRole("article", { name: `Offer from ${lender}` });
// a submission of Example Capital's on the deal, by the status its line starts with ("Submitted · Lender portal · …")
// Each joined lender's submissions fold into its row (F1-6a fix round 1, EN654 (f)): every row's disclosure opened, then the lists of
// the submissions ("Submissions: Example Capital (Demo)", and "Other submissions" for a lender no longer in the list)
async function openRows(section: ReturnType<Page["getByRole"]>) {
  const closed = section.locator("details:not([open])", { has: staff!.locator("summary", { hasText: /^(Answer, conditions, withdraw|Send the package)$/ }) });
  for (let n = await closed.count(); n > 0; n = await closed.count()) await closed.first().locator(":scope > summary").click();
}
// F2-2b: tick each lender's Send to, then press the bar's Package for {n} lenders; the dialog it opens
async function press(section: ReturnType<Page["getByRole"]>, names: string[]) {
  for (const name of names) await section.getByRole("checkbox", { name: `${SEND_WORDS.sendTo} ${name}` }).check();
  await section.getByRole("button", { name: SEND_WORDS.press(names.length) }).click();
  const dialog = staff!.getByRole("dialog", { name: SEND_WORDS.press(names.length) });
  await expect(dialog).toBeVisible();
  return dialog;
}
const packageButton = (dialog: ReturnType<Page["getByRole"]>) => dialog.getByRole("button", { name: SEND_WORDS.package, exact: true });
const submissionLists = (section: ReturnType<Page["getByRole"]>) => section.getByRole("list", { name: /^(Submissions: |Other submissions$)/ });
const logItem = async (section: ReturnType<Page["getByRole"]>, status: string) => {
  await openRows(section);
  return submissionLists(section)
    .getByRole("listitem")
    .filter({ has: staff!.getByRole("heading", { name: `${EXAMPLE}: Merchant cash advance` }) })
    .filter({ has: staff!.getByText(new RegExp(`^${status} ·`)) });
};

test.describe.serial("matching, packaging and submit", () => {
  test.beforeAll(async () => {
    deleteE2eAuthorizations(); // left by an interrupted run
    await deleteClientsNamed(CLIENT);
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
    lenders = await seedFundingLenders(clientId);
    await seedSubmissionLenders(clientId);
    await publishAuthorizationTexts(clientId, SUBMISSION_TEXTS);
    dealId = await seedDeal(clientId, {
      name: "Bakery expansion", stageKey: "matching", pipelineKey: "business_funding", company: "Acme Bakery LLC", contactFirst: "Robin", contactLast: "Baker", ownerEmail,
      custom: { product: "Merchant cash advance", amount_requested: 5_000_000, months_in_business: 12, avg_monthly_deposits: 2_000_000, state: "TX", industry: "Restaurants" },
    });
    personalId = await seedDeal(clientId, {
      name: "Debt consolidation", stageKey: "pre_qualified", pipelineKey: "personal_funding", company: "Sam Lee household", contactFirst: "Sam", contactLast: "Lee", ownerEmail,
      custom: { product: "Personal loan", amount_requested: 1_500_000, annual_income_stated: 5_000_000, monthly_debt_stated: 200_000 },
    });
  });
  test.afterAll(async () => {
    await staff?.context().close();
    deleteE2eAuthorizations();
    await deleteClientsNamed(CLIENT); // its vault file too
    await deleteUserByEmail(ownerEmail);
  });

  test("the matching panel lists a fit, an exclusion in words and an unknown", async ({ browser }) => {
    staff = await (await browser.newContext()).newPage();
    await loginWithMfa(staff, owner);
    const section = await dealPage();
    await expect(section.getByRole("list", { name: JOINED_WORDS.list })).toBeVisible();

    // F1-6a: the lenders you have joined, ranked (an active lender with a signed agreement: the list's own name says it), fits first
    const fit = lenderItem(section, EXAMPLE);
    await expect(fit).toContainText(`${MATCH_WORDS.fits}, rank 1: 12 months in business (needs 6)`);
    await expect(fit).toContainText(JOINED_WORDS.notSent);
    await expect(fit.getByRole("checkbox", { name: `${SEND_WORDS.sendTo} ${EXAMPLE}` })).toBeVisible(); // F2-2b: ticked, then one press
    await expect(section.getByText(SEND_WORDS.pick)).toBeVisible(); // the bar says what opens it
    await expect(lenderItem(section, "Third Lender (Demo)")).toContainText(`${JOINED_WORDS.out}: needs 24 months in business; this file has 12`);
    await expect(lenderItem(section, "Third Lender (Demo)").getByRole("checkbox")).toHaveCount(0);

    await expand(staff!, JOINED_WORDS.others(1)); // the lenders not joined yet, folded under the list
    const unknown = otherItem(section, "Fourth Lender (Demo)");
    await expect(unknown).toContainText(`${MATCH_WORDS.missing}: credit range`);
    await expect(unknown.getByRole("link", { name: "see how to join" })).toHaveAttribute("href", `/clients/${clientId}/funding/programs?program=fourth_demo#program-fourth_demo`); // its tab and details open (98-3 review m2)
    await expect(unknown.locator("summary")).toHaveCount(0); // FR45: a lender files cannot go to yet has no package
    await expect(lenderItem(section, "Personal Lender (Demo)")).toContainText(`${MATCH_WORDS.missing}: criteria for Merchant cash advance not entered`);
    await expect(section.getByText("Sample Funding (Demo)")).toHaveCount(0); // FR40: paused, so left out of matching

    const text = await section.innerText();
    for (const code of ["mca", "prospect", "min_months", "packaged", "_cents"]) expect(text).not.toContain(code);
    expect(claimProblems(text)).toEqual([]);
    await axe(staff);
  });

  test("packaging asks the client's consent first, and packages once the client accepts on the link", async ({ browser }) => {
    let section = await dealPage();
    let fit = lenderItem(section, EXAMPLE);
    let dialog = await press(section, [EXAMPLE]);
    await expect(dialog).toContainText(SEND_WORDS.product("Merchant cash advance")); // the deal's product
    // F2-J (ruling EN941, 2): Robin has not allowed Example Capital to receive the application yet, so the dialog leads with that and its
    // one ask, offers no package that would fail, and the press makes no task
    await expect(dialog).toContainText(SEND_WORDS.waiting("Robin", [EXAMPLE]));
    await expect(dialog).toContainText("Add Robin's email to ask them to allow these lenders."); // F2-H's ask, for a contact with no email
    await expect(packageButton(dialog)).toHaveCount(0);
    await axe(staff!);
    await dialog.getByRole("button", { name: SEND_WORDS.close }).click();
    await expect(dialog).toBeHidden();
    expect(localQuery<{ n: number }>(`select count(*)::int as n from public.submissions s join public.clients c on c.id = s.client_id where c.name = '${CLIENT}'`)).toEqual([{ n: 0 }]);
    expect(localQuery<{ n: number }>(`select count(*)::int as n from public.tasks where client_id = ${clientId} and title like 'Get the client''s %'`)).toEqual([{ n: 0 }]);

    // staff ask for the four through the link, naming the lenders (carry 5), and a bank statement (in the Documents phase, F1-6a)
    await openPhase(staff!, "Documents");
    const form = await expand(staff!, "Request documents");
    await form.getByRole("button", { name: "Add a document" }).click();
    await form.getByLabel("What the client uploads").fill("Bank statements");
    await form.getByLabel("Type").selectOption("bank_statement");
    for (const kind of ["data_sharing", "credit_pull", "application", "fee_terms"] as const) await form.getByRole("checkbox", { name: AUTH_KIND_LABELS[kind] }).check();
    // FX-0 (C397): the fee consent names this client's fee, here an amount
    await form.getByRole("radio", { name: "Another fee" }).check(); // F2-B: Which fee starts on the fee agreement
    await form.getByRole("radio", { name: "An amount" }).check();
    await form.getByLabel("Fee (dollars)").fill("1,500");
    const pick = (legend: string, name: string) => form.getByRole("group", { name: legend }).getByRole("checkbox", { name, exact: true }).check();
    await pick("Lenders it may go to", EXAMPLE);
    await pick("Lenders it may go to", "Sample Funding (Demo)");
    await pick("Lenders that may check (optional)", EXAMPLE);
    await pick("Lenders that receive the application", EXAMPLE);
    await expect(form.getByLabel("Product")).toHaveValue("Merchant cash advance");
    await form.getByRole("button", { name: "Make the link" }).click();
    await expect(form.getByRole("status")).toHaveText("Link made. Copy it from the box above: it is shown only once.");
    const url = await phase(staff!, "Documents").getByLabel("Document link").inputValue();
    linkUrl = url;

    // the client reads the lenders by name before each tick, agrees to all four and uploads the statement
    const client = await (await browser.newContext()).newPage();
    await client.goto(url);
    await hydrated(client);
    const sharing = client.getByRole("article", { name: SUBMISSION_TEXTS.data_sharing.title });
    await expect(sharing).toContainText(`${LINK_COPY.scopeLenderNames}${EXAMPLE}, Sample Funding (Demo)`);
    // fix round 1, M6: each box says what the client agrees the lender may do
    await expect(client.getByRole("article", { name: SUBMISSION_TEXTS.credit_pull.title })).toContainText(`${LINK_COPY.scopeLenderNamesPull}${EXAMPLE}`);
    await expect(client.getByRole("article", { name: SUBMISSION_TEXTS.application.title })).toContainText(`${LINK_COPY.scopeLenderNamesApplication}${EXAMPLE}`);
    await expect(client.getByText(LINK_COPY.scopeLenderNames, { exact: true })).toHaveCount(1); // the data-sharing box only
    await expect(client.getByRole("article", { name: SUBMISSION_TEXTS.fee_terms.title })).toContainText(`${LINK_COPY.scopeFee}$1,500.00, ${LINK_COPY.feeAfterFunding}`);
    const kinds = ["data_sharing", "credit_pull", "application", "fee_terms"] as const;
    for (const kind of kinds) await client.getByRole("article", { name: SUBMISSION_TEXTS[kind].title }).getByRole("checkbox").check();
    await client.getByRole("button", { name: LINK_COPY.confirm }).click(); // one Confirm for every ticked box (Task 36)
    await expect(client.getByRole("region", { name: LINK_COPY.authorizations }).getByRole("status")).toHaveText(LINK_COPY.choicesSaved);
    for (const kind of kinds) await expect(client.getByRole("article", { name: SUBMISSION_TEXTS[kind].title })).toContainText(LINK_COPY.agreed);
    const statement = client.getByRole("listitem").filter({ has: client.getByRole("heading", { name: "Bank statements" }) });
    await statement.getByLabel(LINK_COPY.uploadLabel).setInputFiles({ name: "March statement.pdf", mimeType: "application/pdf", buffer: PDF });
    await statement.getByRole("button", { name: /^Upload/ }).click();
    await expect(statement.getByRole("status")).toHaveText(LINK_COPY.uploaded);
    await client.context().close();

    // now the consent is in, the check passes and the package is made
    section = await dealPage();
    fit = lenderItem(section, EXAMPLE);
    dialog = await press(section, [EXAMPLE]);
    await expect(dialog.getByRole("group", { name: EXAMPLE }).getByRole("radio", { name: "Lender portal" })).toBeChecked(); // its own channel
    await packageButton(dialog).click();
    await expect(dialog.getByRole("heading", { name: SEND_WORDS.made(1, 1) })).toBeFocused();
    await expect(dialog.getByRole("listitem").filter({ hasText: `${EXAMPLE} ·` })).toContainText(`${EXAMPLE} · Lender portal`);
    await expect(dialog).toContainText(SEND_WORDS.next);
    // Open the package: the dialog closes, and the package opens in the lender's row with its summary focused
    await dialog.getByRole("button", { name: `${PACKAGE_WORDS.open}: ${EXAMPLE}` }).click();
    await expect(dialog).toBeHidden();
    await expect(fit.getByRole("region", { name: `Package for ${EXAMPLE}` })).toBeVisible();
    await expect(fit.locator("details[open] > summary", { hasText: PACKAGE_WORDS.open })).toBeFocused();
    await expect(fit).toContainText("Packaged, not sent yet"); // its status chip
    await expect(fit.getByRole("checkbox", { name: `${SEND_WORDS.sendTo} ${EXAMPLE}` })).toHaveCount(0); // one open submission per lender; its own folds into the row
    await expect(await logItem(section, "Packaged, not sent yet")).toContainText("Lender portal");
    const [row] = localQuery<{ status: string; channel: string; grants: number }>(
      `select s.status, s.channel, cardinality(s.authorization_ids) as grants from public.submissions s join public.clients c on c.id = s.client_id where c.name = '${CLIENT}'`,
    );
    expect(row).toEqual({ status: "packaged", channel: "portal", grants: 4 });
    await axe(staff!);
  });

  test("each document download in a package is a logged vault open with the lender's name", async () => {
    await ageMfa(staff!, owner.email); // C490 (EN779): signed in "long ago", the code is needed once per sign-in, so the download asks for none
    const section = await dealPage();
    const sent = await logItem(section, "Packaged, not sent yet");
    await sent.locator("summary", { hasText: PACKAGE_WORDS.open }).click();
    const pack = sent.getByRole("region", { name: `Package for ${EXAMPLE}` });
    await expect(pack.getByRole("heading", { name: PACKAGE_WORDS.answers })).toBeVisible();
    await expect(pack.getByRole("button", { name: "Copy Business name" })).toBeVisible();
    await expect(pack.getByRole("button", { name: "Copy Amount requested" })).toBeVisible();
    await expect(pack).toContainText("$50,000.00");
    await expect(pack).toContainText("Bank statement: bank-statement-1.pdf");
    expect(await pack.innerText()).not.toMatch(/zip|download all/i);

    await pack.getByRole("button", { name: "Download bank-statement-1.pdf" }).click();
    const dialog = staff!.getByRole("dialog", { name: "Open bank-statement-1.pdf" });
    await expect(dialog.getByLabel("Submission to a lender")).toBeChecked();
    const download = staff!.waitForEvent("download");
    await dialog.getByRole("button", { name: "Open", exact: true }).click();
    expect((await download).suggestedFilename()).toBe("bank-statement-1.pdf");
    await expect(dialog.getByLabel("6-digit code")).toHaveCount(0); // no step-up
    await expect(dialog.getByRole("status")).toHaveText("Downloaded bank-statement-1.pdf.");
    await dialog.getByRole("button", { name: "Close" }).click();
    const logged = localQuery<{ action: string; reason: string; reason_text: string; refusal: string | null; file_name: string }>(
      `select l.action, l.reason, l.reason_text, l.refusal, d.file_name from public.vault_access_log l join public.vault_documents d on d.id = l.item_id where l.client_id = ${clientId} and l.item_kind = 'document' and l.action in ('download', 'failed_attempt') order by l.id`,
    );
    // C490 (EN779): the code is asked once per sign-in, so there is no STEP_UP refusal before the download any more
    expect(logged).toEqual([
      { action: "download", reason: "submission", reason_text: `Submission to ${EXAMPLE}`, refusal: null, file_name: "bank-statement-1.pdf" },
    ]);

    // Mark submitted records the files and answers ticked as used
    await pack.getByRole("checkbox", { name: `${PACKAGE_WORDS.used}: Contact name` }).uncheck();
    await pack.getByRole("button", { name: PACKAGE_WORDS.markSubmitted }).click();
    const done = await logItem(section, "Submitted");
    await expect(done.getByRole("status").filter({ hasText: PACKAGE_WORDS.marked })).toBeFocused();
    await expect(done).toContainText("Submitted · Lender portal");
    const [row] = localQuery<{ status: string; documents: string[]; keys: string[] }>(
      `select s.status, array(select d.file_name from public.vault_documents d where d.id = any (s.document_ids)) as documents, s.field_keys as keys from public.submissions s join public.clients c on c.id = s.client_id where c.name = '${CLIENT}'`,
    );
    expect(row).toEqual({ status: "submitted", documents: ["bank-statement-1.pdf"], keys: expect.arrayContaining(["business_name", "amount_requested", "product"]) });
    expect(row!.keys).not.toContain("contact_name");
    await openMore(staff!);
    await expect(staff!.getByRole("region", { name: "Tasks" })).toContainText(`Follow up: ${EXAMPLE}, Merchant cash advance submission`);
  });

  test("the email package has no send button and no attachment", async () => {
    // a stacking situation (carry 8): Example Capital bans double funding and the statements show a position
    localQuery(`update public.lenders set bans_double_funding = true where id = ${lenders.active} returning id`);
    localQuery(`update public.opportunities set custom = custom || '{"positions": 1}' where id = ${dealId} returning id`);
    let section = await dealPage();
    // a submission is withdrawn while its status allows it (FR46), and the lender can be packaged again
    const sent = await logItem(section, "Submitted");
    await sent.locator("summary", { hasText: PACKAGE_WORDS.withdraw }).click();
    await sent.getByRole("button", { name: `${PACKAGE_WORDS.withdrawButton}: ${EXAMPLE}` }).click();
    const withdrawn = await logItem(section, "Withdrawn");
    await expect(withdrawn.getByRole("status").filter({ hasText: PACKAGE_WORDS.withdrawn })).toBeFocused();
    await expect(withdrawn.locator("summary")).toHaveCount(0);

    const dialog = await press(section, [EXAMPLE]);
    await dialog.getByRole("radio", { name: "Email" }).check();
    await expect(dialog).toContainText(`${MATCH_WORDS.stacking}: ${EXAMPLE} bans double funding and this file shows 1 position`);
    await packageButton(dialog).click();
    const ack = dialog.getByRole("checkbox", { name: MATCH_WORDS.acknowledge });
    await expect(dialog.getByText(SEND_WORDS.ackNeeded)).toBeVisible(); // required whenever the stacking line shows
    await expect(ack).toBeFocused();
    await ack.check();
    await packageButton(dialog).click();
    await expect(dialog.getByRole("heading", { name: SEND_WORDS.made(1, 1) })).toBeFocused();
    await expect(dialog.getByRole("listitem").filter({ hasText: `${EXAMPLE} ·` })).toContainText(`${EXAMPLE} · Email`);
    await dialog.getByRole("button", { name: SEND_WORDS.close }).click();
    expect(
      localQuery<{ acknowledged: boolean }>(`select stacking_ack_by is not null as acknowledged from public.submissions where opportunity_id = ${dealId} and status = 'packaged'`),
    ).toEqual([{ acknowledged: true }]);

    section = await dealPage();
    const packaged = await logItem(section, "Packaged, not sent yet");
    await expect(packaged).toContainText("Packaged, not sent yet · Email");
    await packaged.locator("summary", { hasText: PACKAGE_WORDS.open }).click();
    const pack = packaged.getByRole("region", { name: `Package for ${EXAMPLE}` });
    const note = await pack.getByLabel(PACKAGE_WORDS.coverNote).inputValue();
    expect(note).toContain(`Hello ${EXAMPLE} team,`);
    expect(note).toContain("- Bank statement (bank-statement-1.pdf)");
    expect(note).toContain("- Business name: Acme Bakery LLC");
    expect(note).toContain("- Amount requested: $50,000.00");
    // fix round 1, M5: the note follows the answers ticked as used, in email too
    await pack.getByRole("checkbox", { name: `${PACKAGE_WORDS.used}: Amount requested` }).uncheck();
    expect(await pack.getByLabel(PACKAGE_WORDS.coverNote).inputValue()).not.toContain("Amount requested");
    expect(claimProblems(note)).toEqual([]);
    await expect(pack.getByText(PACKAGE_WORDS.coverHint)).toBeVisible();
    await expect(pack.getByRole("button", { name: PACKAGE_WORDS.copyNote })).toBeVisible();
    await expect(pack.getByRole("button", { name: "Download bank-statement-1.pdf" })).toBeVisible(); // attached by the person, from their own mailbox
    await expect(pack.getByRole("button", { name: /send/i })).toHaveCount(0);
    await expect(pack.locator('input[type="file"], a[href^="mailto:"]')).toHaveCount(0);
    expect(await pack.innerText()).not.toMatch(/attachment|\bsend\b/i);
    await axe(staff!);
  });

  test("once a lender is chosen, the readiness card judges debt-to-income and documents against that lender", async () => {
    await dealPage(personalId);
    await openPhase(staff!, "Review"); // F1-6a: the checklist is the Readiness Review phase's
    const checklist = staff!.getByRole("region", { name: "Readiness checklist" });
    await expect(checklist).toContainText("Debt-to-income: needs a chosen lender");
    await expect(checklist).toContainText("Minimum income: needs a chosen lender");
    await expect(checklist).toContainText("Documents for the lender: needs a chosen lender");

    // the deal's open submission chooses the lender; seeded as the superuser (the package itself is the test above)
    localQuery(
      `insert into public.submissions (client_id, opportunity_id, lender_id, product, authorization_ids) select l.client_id, ${personalId}, l.id, 'Personal loan', '{}' from public.lenders l where l.client_id = ${clientId} and l.name = 'Personal Lender (Demo)' returning id`,
    );
    const section = await dealPage(personalId);
    await openPhase(staff!, "Review");
    await expect(checklist).toContainText("Debt-to-income is 48%, above Personal Lender (Demo)'s stated maximum of 40%");
    await expect(checklist).toContainText("Stated annual income of $50,000.00 is below Personal Lender (Demo)'s stated minimum of $60,000.00");
    await expect(checklist).toContainText("Documents for Personal Lender (Demo) are not all on file: Bank statement, Tax return");
    expect(await checklist.innerText()).not.toMatch(/bank_statement|tax_return/);
    await openRows(section);
    await expect(submissionLists(section)).toContainText("Personal Lender (Demo): Personal loan");
    await axe(staff!);
  });

  test("a lender paused after a submission keeps that open submission on the deal, and drops out of new matches", async () => {
    await staff!.goto(`/clients/${clientId}/funding/lenders/${lenders.active}`);
    await hydrated(staff!);
    await menuAction(staff!, /^More actions for /, "Pause"); // Task 98-3c: in the header's ⋮, and it asks first
    await staff!.getByRole("dialog").getByRole("button", { name: "Yes, pause" }).click();
    await expect(staff!.getByRole("status").filter({ hasText: "Status changed." })).toBeVisible();

    const section = await dealPage();
    const packaged = await logItem(section, "Packaged, not sent yet");
    await expect(packaged).toContainText("Packaged, not sent yet · Email"); // the open submission stays on the deal
    await expect(section.getByRole("list", { name: JOINED_WORDS.list }).getByText(EXAMPLE, { exact: true })).toHaveCount(0); // a paused lender is in no match
    // the database checks again at the send: a paused lender's package is not sent, and its own message says why
    await packaged.locator("summary", { hasText: PACKAGE_WORDS.open }).click();
    await packaged.getByRole("button", { name: PACKAGE_WORDS.markSubmitted }).click();
    await expect(packaged.getByRole("alert")).toHaveText("The package check did not pass. Open the deal to see what is missing.");
    expect(localQuery<{ status: string }>(`select s.status from public.submissions s join public.lenders l on l.id = s.lender_id where l.client_id = ${clientId} and l.id = ${lenders.active} order by s.id`)).toEqual([
      { status: "withdrawn" },
      { status: "packaged" },
    ]);
  });

  // ---------------------------------------------------------------- Task 25: stips to the client's link, offers, the lender's answers

  // the open submission of Example Capital, by its status words, and a block of it (a <details> by its summary)
  const sentItem = (section: ReturnType<Page["getByRole"]>, status = "Submitted") => logItem(section, status); // async
  const block = (item: ReturnType<Page["getByRole"]>, summary: string) =>
    item.locator("details", { has: staff!.locator("summary", { hasText: new RegExp(`^${summary.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) }) });
  async function addStip(item: ReturnType<Page["getByRole"]>, title: string) {
    const add = block(item, OFFER_WORDS.addStip);
    await add.locator("summary").click();
    await add.getByLabel(OFFER_WORDS.stipTitle).fill(title);
    await add.getByRole("button", { name: OFFER_WORDS.saveStip }).click();
    const stip = item.getByRole("list", { name: OFFER_WORDS.stips }).getByRole("listitem").filter({ hasText: title });
    await expect(stip).toContainText(STIP_STATUS_WORDS.requested);
    return stip;
  }
  const reminder = () =>
    localQuery<{ title: string; done: boolean }>(
      `select t.title, t.done_at is not null as done from public.tasks t join public.document_links l on l.reminder_task_id = t.id where l.opportunity_id = ${dealId} and l.revoked_at is null`,
    );

  test("a stip asked of the client appears on their link and its upload marks it received", async ({ browser }) => {
    // the paused lender is made active again, and its email package was sent (as the superuser: the send itself is test 3)
    await staff!.goto(`/clients/${clientId}/funding/lenders/${lenders.active}`);
    await hydrated(staff!);
    await staff!.getByRole("button", { name: "Mark as active", exact: true }).click(); // a paused lender's next step, in the header (Task 98-3c)
    await expect(staff!.getByRole("status").filter({ hasText: "Status changed." })).toBeVisible();
    localQuery(`update public.submissions set status = 'submitted', submitted_at = now() where opportunity_id = ${dealId} and status = 'packaged' returning id`);
    let section = await dealPage();
    await addStip(await sentItem(section), "Voided business check");
    // F1-10 fix round 1 (EN745, I1, C464): no condition has an Ask of its own; Missing's one press asks it, through the Send dialog
    await expect(staff!.locator("button", { hasText: OFFER_WORDS.askClient })).toHaveCount(0);
    const missing = staff!.getByRole("region", { name: /^Missing · / });
    await missing.getByRole("button", { name: "Ask Robin for voided business check" }).click();
    const dialog = staff!.getByRole("dialog", { name: "Ask Robin for voided business check" });
    await expect(dialog).toContainText("needs one more item: Voided business check");
    await dialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(missing.getByRole("status")).toContainText("Sent for 1 item.");
    section = await dealPage();
    await expect((await sentItem(section)).getByRole("list", { name: OFFER_WORDS.stips }).getByRole("listitem").filter({ hasText: "Voided business check" })).toContainText(
      STIP_STATUS_WORDS.asked_of_client,
    );
    expect(localQuery(`select count(*)::int as n from public.document_links where opportunity_id = ${dealId} and revoked_at is null`)).toEqual([{ n: 1 }]); // test 2's link took it
    expect(reminder()).toEqual([{ title: "Documents still missing: 1 of 2", done: false }]); // carry 4: the stip reopens the reminder
    await openMore(staff!);
    // F1-2b (EN703): asking is the approval: the email and its reminders on day 1, 3 and 7 are queued, a person's, for the stip, and no task
    expect(localQuery<{ approval: string; status: string; days: number; items: string; tasks: number }>(
      `select m.approval, m.status, round(extract(epoch from m.due_at - m.approved_at) / 86400)::int as days, array_to_string(m.item_keys, ',') as items,
              (select count(*)::int from public.tasks t where t.opportunity_id = ${dealId} and t.title like 'Send the client:%') as tasks
       from public.client_messages m where m.opportunity_id = ${dealId} and m.template = 'stip_requested' and m.approved_by is not null order by m.id`,
    )).toEqual([0, 1, 3, 7].map((days) => ({ approval: "person", status: "queued", days, items: "other", tasks: 0 })));
    await axe(staff!);

    // the client sees it on their link, and uploads it
    const client = await (await browser.newContext()).newPage();
    await client.goto(linkUrl);
    await hydrated(client);
    const item = client.getByRole("listitem").filter({ has: client.getByRole("heading", { name: "Voided business check" }) });
    await item.getByLabel(LINK_COPY.uploadLabel).setInputFiles({ name: "check.pdf", mimeType: "application/pdf", buffer: PDF });
    await item.getByRole("button", { name: /^Upload/ }).click();
    await expect(item.getByRole("status")).toHaveText(LINK_COPY.uploaded);
    await client.context().close();

    section = await dealPage();
    await expect((await sentItem(section)).getByRole("list", { name: OFFER_WORDS.stips }).getByRole("listitem").filter({ hasText: "Voided business check" })).toContainText(
      STIP_STATUS_WORDS.received,
    );
    expect(reminder()).toEqual([{ title: "Documents still missing: 0 of 2", done: true }]);
  });

  // F1-10 fix round 1 (EN745, I1): with no open link, Missing's one press makes a new link for the condition, and the approved email chain
  // goes on that link (the system sends it with the link's own token, so no link is shown to copy)
  test("asking for a condition with no open link makes a new link, which the approved email chain carries", async () => {
    localQuery(`update public.document_links set revoked_at = now() where opportunity_id = ${dealId} and revoked_at is null returning id`);
    const section = await dealPage();
    await addStip(await sentItem(section), "Signed lease");
    const missing = staff!.getByRole("region", { name: /^Missing · / });
    await missing.getByRole("button", { name: "Ask Robin for signed lease" }).click();
    const dialog = staff!.getByRole("dialog", { name: "Ask Robin for signed lease" });
    await expect(dialog).toContainText(`${CLIENT} needs one more item for your file: Signed lease`);
    await dialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(missing.getByRole("status")).toContainText("Sent for 1 item.");
    const [made] = localQuery<{ id: number; title: string }>(
      `select l.id, r.title from public.document_links l join public.document_requests r on r.link_id = l.id where l.opportunity_id = ${dealId} and l.revoked_at is null and r.kind = 'stip'`,
    );
    expect(made!.title).toBe("Signed lease");
    expect(
      localQuery(`select count(*)::int as n from public.client_messages where opportunity_id = ${dealId} and template = 'stip_requested' and status = 'queued' and link_id = ${made!.id}`),
    ).toEqual([{ n: 4 }]); // now and day 1, 3 and 7
    expect(reminder()).toEqual([{ title: "Documents still missing: 1 of 1", done: false }]); // the new link's own reminder
    await expect(section.getByLabel("Document link")).toHaveCount(0);
  });

  test("with the lender's disclosure attached, the client sees the figures and the choice at once, may view the disclosure, and chooses", async ({ browser }) => {
    test.setTimeout(120_000);
    localQuery(`update public.document_links set revoked_at = now() where opportunity_id = ${dealId} and revoked_at is null returning id`); // carry 3
    let section = await dealPage();
    let sent = await sentItem(section);
    // F2-J (ruling EN941, 3): Record an offer sits on the lender's row; the Offers phase publishes
    const record = section.getByLabel(`${OFFER_WORDS.addOffer}: ${EXAMPLE}`, { exact: true });
    await record.click();
    const add = record.locator("xpath=.."); // its <details>
    await add.getByLabel("Amount", { exact: true }).fill("50000");
    await add.getByLabel(MONEY_WORDS.net, { exact: true }).fill("48500");
    await add.getByLabel("Total payback", { exact: true }).fill("60000");
    await add.locator("summary", { hasText: OFFER_WORDS.moreFromLender }).click(); // F2-2a: the lender's own words are folded
    await add.getByLabel("Holdback, as stated", { exact: true }).fill("10% of daily card sales");
    await add.getByLabel("Rate or factor, as stated", { exact: true }).fill("1.20 factor");
    await add.getByRole("button", { name: OFFER_WORDS.saveOffer }).click();
    await offersPhase();
    const offers = phase(staff!, "Offers").getByRole("list", { name: "Offers" });
    await expect(offers.getByRole("listitem")).toHaveCount(1);
    await expect(card(EXAMPLE)).toContainText(OFFER_WORDS.draft);
    await expect(card(EXAMPLE)).toContainText("Total cost (computed)$11,500"); // $60,000 minus $48,500, in the page's money style (EN654 (h))

    // EN642: the disclosure is optional, as is a reason; the lender sends its disclosure to the client itself
    const publish = block(card(EXAMPLE), OFFER_WORDS.publish);
    await publish.locator("summary").click();
    await expect(publish).toContainText(OFFER_WORDS.publishHint);
    await expect(publish.getByLabel(OFFER_WORDS.reason).locator("option")).toHaveText([OFFER_WORDS.noReason, ...NO_DISCLOSURE_CHOICES.map((r) => NO_DISCLOSURE_WORDS[r])]);

    // the lender's disclosure goes to the vault, and publishes the offer onto a new link, shown once (carry 3)
    const documents = await openPhase(staff!, "Documents");
    await documents.getByText("Upload a document", { exact: true }).click();
    await documents.getByLabel("Document type").selectOption({ label: "Lender disclosure" });
    await documents.getByLabel("File", { exact: true }).setInputFiles({ name: "Example disclosure.pdf", mimeType: "application/pdf", buffer: PDF });
    await documents.getByRole("button", { name: "Upload" }).click();
    await expect(documents.getByRole("status").filter({ hasText: "File saved to the vault." })).toBeVisible();
    section = await dealPage();
    sent = await sentItem(section, SUBMISSION_STATUS_WORDS.offer!); // F2-J (ruling EN941, 3): the offer recorded is the lender's answer too
    const shown = await offersPhase();
    const gate = block(card(EXAMPLE), OFFER_WORDS.publish);
    await gate.locator("summary").click();
    await gate.getByLabel(OFFER_WORDS.disclosure).selectOption({ label: "lender-disclosure-1.pdf" });
    await gate.getByRole("button", { name: OFFER_WORDS.publishButton }).click();
    await expect(shown.getByRole("status").filter({ hasText: OFFER_WORDS.publishedDone })).toBeVisible();
    const url = await shown.getByLabel("Document link").inputValue();
    offerLinkUrl = url;
    expect(await shown.getByLabel("Message to send from your own email or phone").inputValue()).toContain(`${CLIENT} has an offer for you to review.`);
    await expect(card(EXAMPLE)).toContainText("On Robin's link");
    await expect(card(EXAMPLE)).toContainText(`${OFFER_WORDS.disclosure}: lender-disclosure-1.pdf`);

    // FR47: the lender's acceptance waits for the client's choice
    const answer = block(sent, OFFER_WORDS.answer);
    await answer.locator("summary").click();
    await answer.getByLabel(OFFER_WORDS.answerLabel).selectOption({ label: SUBMISSION_STATUS_WORDS.accepted! });
    await answer.getByRole("button", { name: `${OFFER_WORDS.saveAnswer}: ${EXAMPLE}` }).click();
    await expect(answer.getByRole("alert")).toHaveText(CHOICE_FIRST);

    // the client: the lender's figures and the choice at once, the attached disclosure there to view, never first (C416, Task F1-5a)
    for (const width of [1440, 390]) {
      const look = await (await browser.newContext({ viewport: { width, height: 900 } })).newPage();
      await look.goto(url);
      await hydrated(look);
      const onLink = look.getByRole("article", { name: EXAMPLE });
      for (const words of ["$50,000", "10% of daily card sales", "1.20 factor", LINK_COPY.figureTotalCost, "$11,500", LINK_COPY.lenderAcceptance]) await expect(onLink).toContainText(words);
      await expect(onLink).not.toContainText("Read this offer's disclosure before its figures"); // the disclosure-first lead is gone (C416)
      await expect(onLink.getByRole("button", { name: new RegExp(`^${LINK_COPY.chooseOffer}`) })).toBeVisible();
      await expect(onLink.getByRole("button", { name: new RegExp(`^${LINK_COPY.openDisclosure}`) })).toBeVisible();
      if (width === 390) for (const button of await onLink.getByRole("button").all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      expect(await look.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await axe(look);
      mkdirSync(SHOTS, { recursive: true });
      await look.screenshot({ path: `${SHOTS}/offers-${width}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
      await look.context().close();
    }
    const client = await (await browser.newContext()).newPage();
    await client.goto(url);
    await hydrated(client);
    const offer = client.getByRole("article", { name: EXAMPLE });
    await expect(client.getByRole("heading", { level: 2, name: LINK_COPY.offers })).toBeVisible();
    await offer.getByRole("button", { name: new RegExp(`^${LINK_COPY.openDisclosure}`) }).click();
    await expect(offer.locator(`iframe[title="${LINK_COPY.disclosureFrame}"]`)).toHaveAttribute("src", /^blob:/);
    await expect(offer.getByRole("link", { name: LINK_COPY.disclosureTab })).toHaveAttribute("href", /^blob:/);
    for (const words of ["$50,000", "10% of daily card sales", "1.20 factor", LINK_COPY.figureTotalCost, "$11,500", LINK_COPY.lenderAcceptance]) await expect(offer).toContainText(words);
    expect(claimProblems(await offer.innerText())).toEqual([]);
    await axe(client, "iframe"); // the disclosure itself is the lender's PDF in the browser's own viewer
    await offer.getByRole("button", { name: new RegExp(`^${LINK_COPY.chooseOffer}`) }).click();
    await expect(offer.getByRole("status")).toHaveText(LINK_COPY.chosen);
    await client.context().close();
    expect(
      localQuery<{ choice: string; agent: boolean; opened: number }>(
        `select o.client_choice as choice, o.chosen_user_agent is not null as agent, (select count(*)::int from public.vault_access_log g where g.item_id = o.disclosure_document_id and g.action = 'download' and g.user_id is null) as opened from public.offers o where o.opportunity_id = ${dealId}`,
      ),
    ).toEqual([{ choice: "accepted", agent: true, opened: 1 }]);

    // with the client's choice on record, the lender's acceptance is recorded
    section = await dealPage();
    sent = await sentItem(section, SUBMISSION_STATUS_WORDS.offer!);
    await offersPhase();
    await expect(card(EXAMPLE)).toContainText(OFFER_WORDS.chose);
    const accept = block(sent, OFFER_WORDS.answer);
    await accept.locator("summary").click();
    await accept.getByLabel(OFFER_WORDS.answerLabel).selectOption({ label: SUBMISSION_STATUS_WORDS.accepted! });
    await accept.getByRole("button", { name: `${OFFER_WORDS.saveAnswer}: ${EXAMPLE}` }).click();
    await expect((await sentItem(section, SUBMISSION_STATUS_WORDS.accepted)).getByRole("status").filter({ hasText: OFFER_WORDS.answerSaved })).toBeFocused();
    await expect(await sentItem(section, SUBMISSION_STATUS_WORDS.accepted)).toContainText("Submit to decision: 0 days");
    await axe(staff!);
  });

  test("a decline needs a reason code and lists the next lenders that fit", async () => {
    // Third Lender also had the file (sent, as the superuser); it declines
    localQuery(
      `insert into public.submissions (client_id, opportunity_id, lender_id, product, authorization_ids, status, submitted_at) select client_id, ${dealId}, id, 'Merchant cash advance', '{}', 'submitted', now() from public.lenders where client_id = ${clientId} and name = 'Third Lender (Demo)' returning id`,
    );
    const section = await dealPage();
    await expect(section.getByRole("heading", { name: MATCH_WORDS.next })).toHaveCount(0); // no decline yet
    await openRows(section);
    const third = submissionLists(section)
      .getByRole("listitem")
      .filter({ has: staff!.getByRole("heading", { name: "Third Lender (Demo): Merchant cash advance" }) });
    const answer = block(third, OFFER_WORDS.answer);
    await answer.locator("summary").click();
    await answer.getByLabel(OFFER_WORDS.answerLabel).selectOption({ label: SUBMISSION_STATUS_WORDS.declined! });
    await answer.getByRole("button", { name: `${OFFER_WORDS.saveAnswer}: Third Lender (Demo)` }).click();
    const reason = answer.getByLabel(OFFER_WORDS.declineLabel);
    await expect(reason).toBeFocused();
    await expect(answer.getByText("Choose why the lender declined")).toBeVisible();
    await reason.selectOption({ label: DECLINE_CODE_WORDS.time_in_business });
    await answer.getByRole("button", { name: `${OFFER_WORDS.saveAnswer}: Third Lender (Demo)` }).click();
    await expect(third).toContainText(`${OFFER_WORDS.declined}: ${DECLINE_CODE_WORDS.time_in_business}`);
    await expect(third).toContainText("Declined · Lender portal");
    expect(localQuery<{ code: string }>(`select s.decline_code as code from public.submissions s join public.lenders l on l.id = s.lender_id where l.client_id = ${clientId} and l.name = 'Third Lender (Demo)'`)).toEqual([
      { code: "time_in_business" },
    ]);
    const next = section.getByRole("heading", { name: MATCH_WORDS.next }).locator("..");
    await expect(next.getByRole("listitem")).toHaveText([EXAMPLE]);
    await axe(staff!);
  });

  // EN642 (Renan: "lets just leave it out for now since the lender will send it"): no disclosure gate
  test("an offer with no disclosure and no reason reaches the client's link, figures first, and is chosen there", async ({ browser }) => {
    localQuery(
      `with s as (insert into public.submissions (client_id, opportunity_id, lender_id, product, authorization_ids, status, submitted_at) select client_id, ${dealId}, id, 'Merchant cash advance', '{}', 'offer', now() from public.lenders where client_id = ${clientId} and name = 'Sample Funding (Demo)' returning id, client_id)
       insert into public.offers (client_id, submission_id, opportunity_id, amount_cents, net_disbursed_cents, total_repayment_cents) select client_id, id, ${dealId}, 4000000, 3900000, 4800000 from s returning id`,
    );
    await dealPage();
    const shown = await offersPhase();
    const publish = block(card("Sample Funding (Demo)"), OFFER_WORDS.publish);
    await publish.locator("summary").click();
    await publish.getByRole("button", { name: OFFER_WORDS.publishButton }).click();
    await expect(shown.getByRole("status").filter({ hasText: OFFER_WORDS.publishedDone })).toBeVisible();
    expect(localQuery<{ published: boolean; disclosure: boolean; reason: boolean }>(
      `select f.published_at is not null as published, f.disclosure_document_id is not null as disclosure, f.no_disclosure_reason is not null as reason from public.offers f where f.opportunity_id = ${dealId} and f.amount_cents = 4000000`,
    )).toEqual([{ published: true, disclosure: false, reason: false }]);

    const client = await (await browser.newContext()).newPage();
    await client.goto(offerLinkUrl);
    await hydrated(client);
    const offer = client.getByRole("article", { name: "Sample Funding (Demo)" });
    await expect(offer).toContainText("$40,000"); // no disclosure to open first (F1-10: the file view writes money with no cents as "$40,000")
    await expect(offer.getByRole("button", { name: new RegExp(`^${LINK_COPY.openDisclosure}`) })).toHaveCount(0);
    await offer.getByRole("button", { name: new RegExp(`^${LINK_COPY.chooseOffer}`) }).click();
    await expect(offer.getByRole("status")).toHaveText(LINK_COPY.chosen);
    await axe(client);
    await client.context().close();
    expect(localQuery<{ choice: string }>(`select client_choice as choice from public.offers where opportunity_id = ${dealId} and amount_cents = 4000000`)).toEqual([{ choice: "accepted" }]);
  });

  // F2-2a (funding F-2 spec §9.2, §9.6): the client decides by phone; staff record it on the offer's card, and may undo it until the lender's
  // acceptance. The card and the client's link show how often it is paid with "about $X a month", and the link says the choice was made on
  // a call. The offer form and the client's cards at 390 px, with axe.
  test("F2-2a: staff record a choice made on a call and undo it; the link shows about a month and the call", async ({ browser }) => {
    test.setTimeout(120_000);
    localQuery(
      `with s as (insert into public.submissions (client_id, opportunity_id, lender_id, product, authorization_ids, status, submitted_at) select client_id, ${dealId}, id, 'Merchant cash advance', '{}', 'offer', now() from public.lenders where client_id = ${clientId} and name = 'Fourth Lender (Demo)' returning id, client_id)
       insert into public.offers (client_id, submission_id, opportunity_id, amount_cents, net_disbursed_cents, total_repayment_cents, payment_cents, payment_every, published_at)
       select client_id, id, ${dealId}, 7000000, 6900000, 8400000, 38900, 'daily', now() from s returning id`,
    );
    const monthly = "About $8,169 a month · payment × payments in an average month, an estimate";
    await dealPage();
    const shown = await offersPhase();
    const fourth = card("Fourth Lender (Demo)");
    await expect(fourth).toContainText(`Payment$389 · Daily (business days)${monthly}`);
    await expect(card(EXAMPLE).getByRole("button", { name: new RegExp(`^${OFFER_WORDS.recordChoice}`) })).toHaveCount(0); // its submission is accepted

    // the dialog: what they decided and what they said, both needed
    await fourth.getByRole("button", { name: `${OFFER_WORDS.recordChoice}: Fourth Lender (Demo)` }).click();
    const dialog = staff!.getByRole("dialog", { name: "What did Robin decide?" });
    await expect(dialog).toBeVisible();
    await axe(staff!);
    mkdirSync(CHOICE_SHOTS, { recursive: true });
    await shot(staff!, "choice-dialog-1280");
    await dialog.getByRole("button", { name: OFFER_WORDS.saveChoice }).click();
    await expect(dialog.getByText("Choose what they decided")).toBeVisible();
    await dialog.getByRole("radio", { name: OFFER_WORDS.choseThis }).check();
    await dialog.getByLabel(OFFER_WORDS.choiceNote).fill("Said yes on the 2 pm call");
    await dialog.getByRole("button", { name: OFFER_WORDS.saveChoice }).click();
    await expect(dialog).toBeHidden();
    // fix round 1 (EN883, I2): the chip is one short line; who recorded it, on the line by Undo this choice
    await expect(fourth.locator('[data-slot="chip"]')).toHaveText(OFFER_WORDS.choseOnCall);
    await expect(fourth).toContainText(/Recorded from a call by e2e-submissions-owner@example\.com, \w{3} \d{1,2}, \d{4}/);
    await expect(fourth.getByRole("button", { name: `${OFFER_WORDS.recordChoice}: Fourth Lender (Demo)` })).toHaveCount(0);
    await fourth.screenshot({ path: `${CHOICE_SHOTS}/card-chosen-on-call.png`, animations: "disabled" });
    expect(localQuery<{ choice: string; by: boolean; note: string }>(
      `select client_choice as choice, chosen_by is not null as by, chosen_note as note from public.offers where opportunity_id = ${dealId} and amount_cents = 7000000`,
    )).toEqual([{ choice: "accepted", by: true, note: "Said yes on the 2 pm call" }]);
    expect(localQuery(`select body ->> 'text' as text from public.activities where opportunity_id = ${dealId} and type = 'system' and body ->> 'text' like 'Recorded from a call%'`)).toEqual([
      { text: "Recorded from a call: Robin chose Fourth Lender (Demo)'s offer. Said yes on the 2 pm call" },
    ]);

    // the client's link: How often, about a month, and the choice made on a call; at 1440 and 390 px
    for (const width of [1440, 390]) {
      const client = await (await browser.newContext({ viewport: { width, height: 900 } })).newPage();
      await client.goto(offerLinkUrl);
      await hydrated(client);
      const offer = client.getByRole("article").filter({ hasText: monthly });
      await expect(offer).toContainText("Daily (business days)");
      await expect(offer.getByRole("status")).toHaveText(/^You chose (Fourth Lender \(Demo\)'s|this) offer on a call on \w{3} \d{1,2}\.$/);
      await expect(offer.getByRole("button", { name: new RegExp(`^${LINK_COPY.chooseOffer}`) })).toHaveCount(0);
      expect(claimProblems(await offer.innerText())).toEqual([]);
      expect(await client.content()).not.toContain("2 pm call"); // fix round 1 (EN883, M7): what staff wrote never reaches the client
      expect(await client.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await axe(client);
      await shot(client, `link-on-call-${width}`);
      await client.context().close();
    }

    // Undo, until the lender's acceptance: the client can choose on the link again
    await fourth.getByRole("button", { name: `${OFFER_WORDS.undoChoice}: Fourth Lender (Demo)` }).click();
    await expect(shown.getByRole("status").filter({ hasText: OFFER_WORDS.choiceUndone })).toBeVisible();
    await expect(fourth.getByRole("button", { name: `${OFFER_WORDS.recordChoice}: Fourth Lender (Demo)` })).toBeVisible();
    expect(localQuery<{ choice: string | null; by: string | null }>(`select client_choice as choice, chosen_by as by from public.offers where opportunity_id = ${dealId} and amount_cents = 7000000`)).toEqual([
      { choice: null, by: null },
    ]);

    // the offer form at 390 px: its two groups, the folded one opened, with axe
    await staff!.setViewportSize({ width: 390, height: 900 });
    // F2-J (ruling EN941, 3): Record an offer sits on the lender's own submissions, in Lenders
    const lendersPhase = await openPhase(staff!, "Lenders");
    const record = lendersPhase.getByLabel(`${OFFER_WORDS.addOffer}: Fourth Lender (Demo)`, { exact: true });
    await record.click();
    const add = record.locator("xpath=.."); // its <details>
    await expect(add.getByRole("group", { name: OFFER_WORDS.lenderOffers })).toBeVisible();
    await add.locator("summary", { hasText: OFFER_WORDS.moreFromLender }).click();
    await expect(add.getByRole("group", { name: OFFER_WORDS.lenderWords })).toBeVisible();
    await expect(add.getByLabel(OFFER_WORDS.howOften)).toBeVisible();
    expect(await staff!.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await axe(staff!);
    await add.screenshot({ path: `${CHOICE_SHOTS}/offer-form-390.png`, animations: "disabled" });
    await staff!.setViewportSize({ width: 1280, height: 720 });
    await add.screenshot({ path: `${CHOICE_SHOTS}/offer-form-1280.png`, animations: "disabled" });
    await add.locator(":scope > summary").click();
  });

  test("the Closing stage shows the expected funding date (fix round 1, M11)", async () => {
    await dealPage();
    await openMore(staff!); // F1-6a: Details is under More
    const details = staff!.getByRole("region", { name: "Details" });
    await expect(details).toContainText("Stage");
    await expect(details).not.toContainText("Expected funding date"); // not on another stage
    localQuery(
      `update public.opportunities o set stage_id = s.id from public.pipeline_stages s where o.id = ${dealId} and s.pipeline_id = o.pipeline_id and s.key = 'closing' returning o.id`,
    );
    await dealPage();
    await openMore(staff!);
    await expect(details).toContainText("Closing");
    const funding = details.locator("dt", { hasText: "Expected funding date" }).locator("xpath=following-sibling::dd[1]");
    await expect(funding).toHaveText("Not set yet");
    localQuery(`update public.opportunities set custom = custom || '{"expected_funding_on": "2026-11-02"}' where id = ${dealId} returning id`);
    await dealPage();
    await openMore(staff!);
    await expect(funding).toHaveText("2026-11-02");
    await axe(staff!);
  });

  // F2-2b (F-2 spec §9.3, §9.4): three lenders in one press; each stands alone, so the one that fails its check says why and the others
  // package, each listing the signed application copy and naming the 20%+ owner who has not signed. Last: its two lenders join the list.
  test("F2-2b: three lenders in one press; the one that fails says why, and the others package with the signed copy", async () => {
    test.setTimeout(150_000);
    const demo = `'{"source": "Demo data, not a real lender", "verified_on": "2026-10-01"}'::jsonb`;
    const made = localQuery<{ id: number; name: string }>(
      `insert into public.lenders (client_id, name, class, status, channel) values (${clientId}, 'Harbor Capital (Demo)', 'mca', 'active', 'portal'), (${clientId}, 'Pinecrest Funding (Demo)', 'mca', 'active', 'email') returning id, name`,
    );
    const harbor = made.find((l) => l.name === "Harbor Capital (Demo)")!.id;
    const ids = made.map((l) => l.id).join(", ");
    localQuery(
      `insert into public.lender_criteria (client_id, lender_id, product, min_months, pull_type, sources) select client_id, id, 'Merchant cash advance', 6, 'soft', jsonb_build_object('min_months', ${demo}, 'pull_type', ${demo}) from public.lenders where id in (${ids}) returning id`,
    );
    localQuery(`insert into public.lender_agreements (client_id, lender_id, signed_on) select client_id, id, '2026-10-01' from public.lenders where id in (${ids}) returning id`);
    const deal = await seedDeal(clientId, {
      name: "Bakery second shop", stageKey: "matching", pipelineKey: "business_funding", company: "Whitfield Bakery LLC", contactFirst: "Dana", contactLast: "Whitfield", ownerEmail,
      custom: { product: "Merchant cash advance", amount_requested: 6_000_000, months_in_business: 12, avg_monthly_deposits: 2_000_000, state: "TX", industry: "Restaurants" },
    });
    // Dana owns 60% and Luis Ortiz 40%; Dana signed the application, Luis has not
    const [dana] = localQuery<{ id: number; company_id: number }>(
      `update public.contacts c set custom = '{"ownership_percent": 60}', email = 'dana.whitfield@example.com' from public.opportunities o where o.id = ${deal} and c.id = o.contact_id returning c.id, c.company_id`,
    );
    localQuery(`insert into public.contacts (client_id, first_name, last_name, company_id, custom) values (${clientId}, 'Luis', 'Ortiz', ${dana!.company_id}, '{"ownership_percent": 40}') returning id`);
    const file = (name: string) =>
      localQuery<{ id: number }>(
        `insert into public.vault_documents (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, storage_path) select o.client_id, o.contact_id, o.id, 'contract', '${name}', 'application/pdf', 1000, 'stored', 'staff', o.client_id || '/${randomUUID()}' from public.opportunities o where o.id = ${deal} returning id`,
      )[0]!.id;
    const original = file("application-1.pdf");
    const signed = file("application-2.pdf");
    const [request] = localQuery<{ id: number }>(
      `insert into public.signing_requests (client_id, contact_id, opportunity_id, title, source, original_document_id, original_sha256, page_count, purpose, status, sent_at, signed_at, signed_document_id, signed_sha256) values (${clientId}, ${dana!.id}, ${deal}, 'Application for business funding', 'upload', ${original}, sha256(convert_to('${original}', 'UTF8')), 2, 'funding_application', 'signed', now() - interval '3 days', now() - interval '1 day', ${signed}, sha256(convert_to('${signed}', 'UTF8'))) returning id`,
    );
    localQuery(
      `insert into public.signing_signers (client_id, request_id, contact_id, name, email, token_hash, expires_at, status, signed_at, signed_name, method) values (${clientId}, ${request!.id}, ${dana!.id}, 'Dana Whitfield', 'dana.whitfield@example.com', sha256(convert_to('${randomUUID()}', 'UTF8')), now() + interval '20 days', 'signed', now() - interval '1 day', 'Dana Whitfield', 'typed') returning id`,
    );
    // Dana's sharing and credit consents name Example Capital and Harbor, not Pinecrest (setup, as the superuser, captured long ago: FR26 holds
    // no delete); F2-H: the application consent is asked with the press's own button below
    const named = `${lenders.active}, ${harbor}`;
    localQuery(
      `insert into public.authorizations (client_id, contact_id, opportunity_id, kind, text_id, text_sha256, status, scope, captured_at)
       select o.client_id, o.contact_id, o.id, k.kind, t.id, t.body_sha256, 'granted', k.scope, now() - interval '6 years'
       from public.opportunities o
       cross join (values ('data_sharing', '{"lender_ids": [${named}]}'::jsonb), ('credit_pull', '{"pull_type": "soft", "lender_ids": [${named}]}'::jsonb)) k (kind, scope)
       join lateral (select t.id, t.body_sha256 from public.authorization_texts t where t.client_id = o.client_id and t.kind = k.kind order by t.version desc limit 1) t on true
       where o.id = ${deal} returning id`,
    );
    await seedFeeConsent(clientId, deal, { fee_bp: 1000, fee_basis: "funded_amount" });

    const section = await dealPage(deal);
    const three = [EXAMPLE, "Harbor Capital (Demo)", "Pinecrest Funding (Demo)"];
    for (const name of three) await section.getByRole("checkbox", { name: `${SEND_WORDS.sendTo} ${name}` }).check();
    await expect(section).toContainText(SEND_WORDS.goesTo(three)); // the bar names who gets the file
    mkdirSync(PRESS_SHOTS, { recursive: true });
    await section.screenshot({ path: `${PRESS_SHOTS}/lenders-ticked-1280.png`, animations: "disabled" });
    const dialog = await press(section, three);
    await expect(dialog).toContainText(SEND_WORDS.product("Merchant cash advance"));
    // F2-J (ruling EN941, 2): no lender has Dana's application consent yet, so the dialog reads that first and leads with it and its one ask,
    // for all three at once; no package is tried, so none fails and no task is made
    await expect(dialog).toContainText("Dana has not allowed these lenders yet: ");
    for (const name of three) await expect(dialog).toContainText(name);
    await expect(packageButton(dialog)).toHaveCount(0);
    await axe(staff!);
    // the ask at 390 px: no sideways scroll, axe
    await staff!.setViewportSize({ width: 390, height: 900 });
    expect(await staff!.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await axe(staff!);
    await dialog.screenshot({ path: `${PRESS_SHOTS}/consent-first-390.png`, animations: "disabled" });
    await staff!.setViewportSize({ width: 1280, height: 720 });
    await dialog.getByRole("button", { name: "Ask Dana to allow these lenders" }).click();
    const consent = staff!.getByRole("dialog", { name: "Ask Dana to allow these lenders" });
    await expect(consent).toContainText("Dana Whitfield · dana.whitfield@example.com");
    await expect(consent).toContainText("Please allow us to send your application");
    expect(claimProblems(await consent.innerText())).toEqual([]);
    await axe(staff!);
    await consent.screenshot({ path: `${PRESS_SHOTS}/consent-ask-1280.png`, animations: "disabled" });
    await consent.getByRole("button", { name: "Send", exact: true }).click();
    await expect(dialog.getByRole("status").filter({ hasText: "Sent to Dana. The email goes within the minute. Package again once Dana agrees." })).toBeVisible({ timeout: 30_000 });
    const [asked] = localQuery<{ id: number; link: number; names: string[]; queued: number }>(
      `select r.id, r.link_id as link, array(select jsonb_array_elements_text(r.scope -> 'lender_names')) as names,
              (select count(*)::int from public.client_messages m where m.link_id = r.link_id and m.template = 'lenders_consent_ready') as queued
       from public.document_requests r join public.document_links l on l.id = r.link_id where l.opportunity_id = ${deal} and r.authorization_kind = 'application'`,
    );
    expect([...asked!.names].sort()).toEqual([...three].sort()); // one request names every lender; the client's page names them
    expect(asked!.queued).toBe(1);
    // fix round 1 (EN933, 7): Dana opens her link, reads each lender named on the box, and agrees in one step (Confirm my choices); then the
    // press goes again
    const token = await linkToken(clientId, asked!.link);
    const client = await (await staff!.context().browser()!.newContext({ viewport: { width: 390, height: 900 } })).newPage();
    await client.goto(`/d/${token}`);
    await hydrated(client);
    const box = client.locator("article", { has: client.locator(`#authorization-${asked!.id}-title`) });
    for (const name of three) await expect(box).toContainText(name);
    expect(await client.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await axe(client);
    await box.getByRole("checkbox").check();
    await client.getByRole("button", { name: LINK_COPY.confirm }).click();
    await expect.poll(() => localQuery<{ status: string }>(`select status from public.document_requests where id = ${asked!.id}`)[0]!.status, { timeout: 30_000 }).toBe("done");
    await client.context().close();
    await dialog.getByRole("button", { name: SEND_WORDS.close }).click();
    await expect(dialog).toBeHidden();
    const repress = await press(section, three);
    await expect(repress.getByRole("group", { name: "Pinecrest Funding (Demo)" }).getByRole("radio", { name: "Email" })).toBeChecked(); // its own channel
    // F2-C2 (§9.3): the dialog names the 20%+ owner who has not signed, as the package does; no gate
    await expect(repress).toContainText("Luis Ortiz (40%) has not signed. Some lenders ask for every owner's signature.");
    // Example Capital bans double funding (since the email package above) and this press sends the file to others too: one tick
    await expect(repress).toContainText(`${MATCH_WORDS.stacking}: ${SEND_WORDS.others(EXAMPLE)}`);
    await repress.getByRole("checkbox", { name: MATCH_WORDS.acknowledge }).check();
    await axe(staff!);
    await repress.screenshot({ path: `${PRESS_SHOTS}/press-dialog-1280.png`, animations: "disabled" });
    await packageButton(repress).click();

    await expect(dialog.getByRole("heading", { name: SEND_WORDS.made(2, 3) })).toBeFocused(); // the same dialog's name: the press's new one
    const line = (name: string) => dialog.getByRole("listitem").filter({ hasText: `${name} ·` }); // the lender's line, not a missing item that names it
    await expect(line("Harbor Capital (Demo)")).toContainText("Harbor Capital (Demo) · Lender portal");
    await expect(line(EXAMPLE)).toContainText(`${EXAMPLE} · Lender portal`);
    const refused = line("Pinecrest Funding (Demo)");
    await expect(refused).toContainText(`Pinecrest Funding (Demo) · ${SEND_WORDS.notPackaged}:`);
    await expect(refused.getByRole("listitem").first()).toHaveText("Get the client's authorization to share their file with Pinecrest Funding (Demo)"); // each missing item on a line
    await expect(dialog).toContainText(SEND_WORDS.next);
    expect(claimProblems(await dialog.innerText())).toEqual([]);
    await axe(staff!);
    await dialog.screenshot({ path: `${PRESS_SHOTS}/press-result-1280.png`, animations: "disabled" });
    // banning lenders last: Example Capital is packaged after Harbor, so its acknowledgement is recorded where the stacking is
    expect(
      localQuery<{ name: string; status: string; channel: string; ack: boolean }>(
        `select l.name, s.status, s.channel, s.stacking_ack_by is not null as ack from public.submissions s join public.lenders l on l.id = s.lender_id where s.opportunity_id = ${deal} order by s.id`,
      ),
    ).toEqual([
      { name: "Harbor Capital (Demo)", status: "packaged", channel: "portal", ack: false },
      { name: EXAMPLE, status: "packaged", channel: "portal", ack: true },
    ]);

    // Open the package: Harbor's lists Dana's signed copy, never the copy as sent, and names Luis
    await dialog.getByRole("button", { name: `${PACKAGE_WORDS.open}: Harbor Capital (Demo)` }).click();
    await expect(dialog).toBeHidden();
    const harborRow = lenderItem(section, "Harbor Capital (Demo)");
    const pack = harborRow.getByRole("region", { name: "Package for Harbor Capital (Demo)" });
    await expect(pack).toBeVisible();
    await expect(harborRow.locator("details[open] > summary", { hasText: PACKAGE_WORDS.open })).toBeFocused();
    await expect(pack).toContainText(`${PACKAGE_WORDS.signedBy} Dana Whitfield: application-2.pdf`);
    await expect(pack).not.toContainText("application-1.pdf");
    await expect(pack).toContainText("Luis Ortiz (40%) has not signed. Some lenders ask for every owner's signature.");
    await expect(pack.getByRole("button", { name: PACKAGE_WORDS.markSubmitted })).toBeEnabled(); // no gate

    // at 390 px: Pinecrest is still ticked; the bar, the dialog and its result fit the width
    await staff!.setViewportSize({ width: 390, height: 900 });
    await expect(section.getByRole("checkbox", { name: `${SEND_WORDS.sendTo} Pinecrest Funding (Demo)` })).toBeChecked();
    expect(await staff!.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await section.screenshot({ path: `${PRESS_SHOTS}/lenders-ticked-390.png`, animations: "disabled" });
    const again = await press(section, ["Pinecrest Funding (Demo)"]);
    expect(await staff!.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await axe(staff!);
    await again.screenshot({ path: `${PRESS_SHOTS}/press-dialog-390.png`, animations: "disabled" });
    await packageButton(again).click();
    await expect(again.getByRole("heading", { name: SEND_WORDS.made(0, 1) })).toBeFocused();
    expect(await staff!.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await axe(staff!);
    await again.screenshot({ path: `${PRESS_SHOTS}/press-result-390.png`, animations: "disabled" });
    await again.getByRole("button", { name: SEND_WORDS.close }).click();
    await expect(again).toBeHidden();
    await staff!.setViewportSize({ width: 1280, height: 720 });
  });
});
