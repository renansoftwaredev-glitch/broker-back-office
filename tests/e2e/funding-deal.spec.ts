import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { claimProblems } from "../../src/lib/funding/claims";
import { FEE_WORDS, MONEY_WORDS } from "../../src/lib/funding/money";
import { OFFER_WORDS } from "../../src/lib/funding/offers";
import { dayWords } from "../../src/lib/format";
import { localDate } from "../../src/lib/time";
import { ageMfa, axe, type Credentials, headerPanel, hydrated, localQuery, loginWithMfa, menuAction, openMoveForm, openPhase, phase } from "./helpers";
import {
  createPackClient, deleteClientsNamed, deleteUserByEmail, linkToken, publishAuthorizationTexts, putOnPlan, seedDeal, seedFundedDeal, seedFundingLenders, seedSubmissionLenders, signedUp, SUBMISSION_TEXTS,
} from "./users";

// The funding deal page as a route, look C (F1-6a, spec §17.0, §17.1, §17.7), on today's data. This spec's own owner (every power, money
// too) and a staff member assigned to the client without the money grant, each with a TOTP factor of their own and signed in once in a
// context of their own, read the deals of one funding client: one in Documents, one in Offers, one Funded, one Lost, and (fix round 1,
// EN654) one moved to Matching with nothing on record (its passed stops) and one whose offer waits on items (the headline's link). Everything is
// seeded as the superuser or the service role (no authorization is given, so nothing holds the client from being deleted). Screenshots at
// 1440 and 390 px go to the ledger's design record (never staged).
// F1-6b (spec §14.3, §15.2, §16.4, §17.1, C428, C429, C433, C455): the Missing band and its Send dialog with Cancel reminders, Review on the
// reader (statements read as the worker saves them, never a model), the offers' new figures with the money rows for the money grant only,
// the conditions to fund, the application's one record and a staff request a portal sign left live. Screenshots go to f1-6b.
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/f1-6b";
const CLIENT = "E2E Funding Deal Route";
const NO_HUB = "E2E Funding Deal No Hub"; // EN904: a funding client whose plan has no lender hub
const emails = { owner: "e2e-route-owner@example.com", staff: "e2e-route-staff@example.com" };
const people: Record<keyof typeof emails, Credentials> = {} as Record<keyof typeof emails, Credentials>;
const pages: Partial<Record<keyof typeof emails, Page>> = {};
let clientId = 0;
const deals = { documents: 0, offers: 0, funded: 0, lost: 0, passed: 0, waiting: 0, apply: 0, signed: 0, review: 0, closing: 0, fresh: 0 };
const review = { docs: [] as number[], unread: 0, extra: 0, live: 0 };
let ownerId = "";
let docsLink = 0; // the Documents deal's first link
const lenderIds = { active: 0, third: 0 }; // Task F1-10: the two lenders the conditions come from
const SHOTS_10 = ".superpowers/sdd/2026-10-09-automation-engine/design/built/f1-10"; // Task F1-10's: never staged
const SHOTS_8 = ".superpowers/sdd/2026-10-09-automation-engine/design/built/f1-8"; // Task F1-8's: never staged
const SHOTS_11 = ".superpowers/sdd/2026-10-09-automation-engine/design/built/f1-11"; // Task F1-11's: never staged
async function shot11(page: Page, name: string) {
  mkdirSync(SHOTS_11, { recursive: true });
  await page.screenshot({ path: `${SHOTS_11}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
// a stored bank statement (or contract) row of a deal: no file, as the reader's seeded reads need none
const vaultRow = (dealId: number, cls: string, name: string) =>
  localQuery<{ id: number }>(
    `insert into public.vault_documents (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, storage_path) select o.client_id, o.contact_id, o.id, '${cls}', '${name}', 'application/pdf', 1000, 'stored', 'staff', o.client_id || '/${randomUUID()}' from public.opportunities o where o.id = ${dealId} returning id`,
  )[0]!.id;
// a read the worker saved, with one period (deposits, non-sales deposits and an NSF date as given)
const savedRead = (dealId: number, documentId: number, month: string, deposits: number, nsf: string | null) => {
  const [read] = localQuery<{ id: number }>(
    `insert into public.statement_reads (client_id, opportunity_id, vault_document_id, status, requested_by, file_sha256, page_count, pages_scanned, read_at) values (${clientId}, ${dealId}, ${documentId}, 'read', '${ownerId}', sha256(convert_to('${documentId}', 'UTF8')), 4, '{1,2,3,4}', now() - interval '1 day') returning id`,
  );
  const end = localQuery<{ d: string }>(`select (date '${month}-01' + interval '1 month' - interval '1 day')::date::text as d`)[0]!.d;
  localQuery(
    `insert into public.statement_periods (client_id, read_id, opportunity_id, account_last4, period_start, period_end, beginning_cents, beginning_page, ending_cents, ending_page, deposits_cents, deposits_page, withdrawals_cents, withdrawals_page, non_sales_cents, non_sales_pages, balance_sum_cents, balance_days, balance_pages, lowest_balance_cents, nsf_dates, nsf_pages) values (${clientId}, ${read!.id}, ${dealId}, '1234', '${month}-01', '${end}', 1000000, 1, 1000000, 2, ${deposits}, 1, ${deposits}, 1, 600000, '{2}', ${30 * 1_285_000}, 30, '{2,3}', 200000, ${nsf ? `'{${nsf}}', '{3}'` : `'{}', '{}'`}) returning id`,
  );
  return read!.id;
};
let today = "";
// C571: Dana's signature time, worked out once: the seed writes it and the Signed test reads its Chicago date, so the two can never fall
// either side of midnight
const signedAt = new Date(Date.now() - 86_400_000).toISOString();
// C465: the statements item is held only by read statements of the 3 months before the client's month, so the Review deal's months move
// with the client's today (Chicago): months[1..3] are the 3 read, months[0] the older month a later read adds (I2)
let months: string[] = [];
const monthShort = (ym: string, year = true) => new Intl.DateTimeFormat("en-US", { month: "short", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" }).format(new Date(`${ym}-01T00:00:00Z`));
// "Aug–Oct 2026", or "Nov 2026–Jan 2027" across a year end
const monthSpan = (from: string, to: string) => `${monthShort(from, from.slice(0, 4) !== to.slice(0, 4))}–${monthShort(to)}`;

const DANA = { company: "Brightline Plumbing LLC (Demo)", contactFirst: "Dana", contactLast: "Whitfield" };
const ASK = { product: "Merchant cash advance", amount_requested: 6_000_000, months_in_business: 38, state: "FL", industry: "Plumbing", monthly_revenue_stated: 9_000_000 };

async function open(who: keyof typeof emails, id: number, width = 1440) {
  const page = pages[who]!;
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`/clients/${clientId}/opportunities/${id}`);
  await hydrated(page);
  return page;
}
const noSideways = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "no sideways scroll").toBe(true);
async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
// each stop's state, from the words a screen reader hears ("Phase 2 of 6, Documents, current: 1 of 3 accepted")
const states = async (page: Page) =>
  (await page.getByRole("list", { name: /^The file's route/ }).getByRole("listitem").allTextContents()).map((t) => t.match(/, (done|current|needs you|not yet|closed|passed): /)?.[1] ?? t);
// a lender's submissions on the deal: in its row of the Lenders phase, under one disclosure (EN654 (f)), opened
async function submissionsOf(page: Page, lender: string) {
  const row = phase(page, "Lenders").getByRole("list", { name: "Lenders you have joined" }).getByRole("listitem").filter({ has: page.getByText(lender, { exact: true }) });
  const details = row.locator("details", { has: page.locator("summary", { hasText: /^(Answer, conditions, withdraw|Send the package)$/ }) });
  if (!(await details.evaluate((d) => (d as HTMLDetailsElement).open))) await details.locator(":scope > summary").click();
  return phase(page, "Lenders").getByRole("list", { name: `Submissions: ${lender}` });
}

test.describe.serial("the funding deal page as a route", () => {
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(180_000);
    await deleteClientsNamed(CLIENT);
    people.owner = await signedUp(emails.owner, { role: "owner" });
    clientId = await createPackClient(people.owner, CLIENT, "funding");
    people.staff = await signedUp(emails.staff, { role: "staff", clientIds: [clientId] });
    today = localDate(new Date(), "America/Chicago");
    months = [4, 3, 2, 1].map((back) => {
      const d = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
      d.setUTCMonth(d.getUTCMonth() - back);
      return d.toISOString().slice(0, 7);
    });
    const { active } = await seedFundingLenders(clientId);
    const { third } = await seedSubmissionLenders(clientId);
    Object.assign(lenderIds, { active, third });
    const contact = (id: number) =>
      localQuery<{ id: number }>(`update public.contacts c set email = 'dana.whitfield@example.com', phone = '+14075550186' from public.opportunities o where o.id = ${id} and c.id = o.contact_id returning c.id`);

    // Documents: a link asking for three items, one accepted, one received (a person must look), one still needed
    deals.documents = await seedDeal(clientId, { name: "Brightline working capital", stageKey: "docs_needed", pipelineKey: "business_funding", ownerEmail: emails.owner, custom: ASK, ...DANA });
    contact(deals.documents);
    const [link] = localQuery<{ id: number }>(
      `insert into public.document_links (client_id, contact_id, opportunity_id, token_hash, expires_at) select o.client_id, o.contact_id, o.id, sha256(convert_to('${deals.documents}-route', 'UTF8')), now() + interval '14 days' from public.opportunities o where o.id = ${deals.documents} returning id`,
    );
    localQuery(
      `insert into public.document_requests (client_id, link_id, kind, position, title, class, scope, status) values
        (${clientId}, ${link!.id}, 'document', 1, 'Bank statements', 'bank_statement', '{}', 'accepted'),
        (${clientId}, ${link!.id}, 'document', 2, 'Photo ID', 'identity', '{}', 'received'),
        (${clientId}, ${link!.id}, 'document', 3, 'Articles of organization', 'business_document', '{}', 'needed') returning id`,
    );
    // F1-6b: the catalogue's items they ask for (F1-2b), as a staff link made today records them
    docsLink = link!.id;
    localQuery(
      `update public.document_requests r set item_key = case r.position when 1 then 'bank_statements' when 2 then 'owner_id' else 'articles' end, received_at = case r.position when 2 then now() - interval '1 day' end where r.link_id = ${link!.id} returning r.id`,
    );

    // Offers: Example Capital's offer on Dana's link (F1-6b: its factor and an APR estimate as numbers, beside its words); Third Lender's
    // recorded, waiting on two items asked of Dana (F2-1: it pays off a current advance, $8,400 of its $60,000)
    deals.offers = await seedDeal(clientId, {
      name: "Brightline expansion", stageKey: "decisions_in", pipelineKey: "business_funding", ownerEmail: emails.owner, custom: { ...ASK, avg_monthly_deposits: 8_420_000, avg_daily_balance: 1_285_000, nsfs_90d: 2 }, ...DANA,
    });
    contact(deals.offers);
    const submission = (lender: number, status: string) =>
      localQuery<{ id: number }>(
        `insert into public.submissions (client_id, opportunity_id, lender_id, product, authorization_ids, status, submitted_at) values (${clientId}, ${deals.offers}, ${lender}, 'Merchant cash advance', '{}', '${status}', now() - interval '3 days') returning id`,
      )[0]!.id;
    const harbor = submission(active, "offer");
    const bayview = submission(third, "stips_requested");
    localQuery(
      `insert into public.offers (client_id, opportunity_id, submission_id, amount_cents, net_disbursed_cents, total_repayment_cents, payment_cents, payment_frequency, term_months, rate_text, holdback_text, expires_on, published_at, factor_rate, apr_bp, apr_basis, lender_fees_cents, payoff_cents) values
        (${clientId}, ${deals.offers}, ${harbor}, 6000000, 5880000, 7920000, 56571, 'each business day', 7, '1.32 factor', 'None, fixed payment', current_date + 6, now() - interval '1 day', 1.32, 4599, 'estimate', null, null),
        (${clientId}, ${deals.offers}, ${bayview}, 6000000, 5040000, 8100000, null, '10% of deposits', null, '1.35 factor', '10% of deposits', current_date + 8, null, null, null, null, 120000, 840000) returning id`,
    );
    localQuery(
      `insert into public.submission_stips (client_id, submission_id, title, status) values (${clientId}, ${bayview}, 'Voided business check', 'asked_of_client'), (${clientId}, ${bayview}, 'Letter from the landlord', 'requested') returning id`,
    );

    // Funded: marked funded today through the app's own function, then a fee line to invoice and a commission (money)
    deals.funded = await seedFundedDeal(people.owner, clientId, active, 5_000_000);
    localQuery(
      `insert into public.deal_fees (client_id, opportunity_id, base_cents, rate_bp) values (${clientId}, ${deals.funded}, 5000000, 300) on conflict do nothing returning id`,
    );
    localQuery(`insert into public.commissions (client_id, opportunity_id, lender_id, expected_cents) values (${clientId}, ${deals.funded}, ${active}, 150000) on conflict do nothing returning id`);

    // Lost: the client changed their mind
    deals.lost = await seedDeal(clientId, { name: "Brightline equipment", stageKey: "changed_mind", pipelineKey: "business_funding", ownerEmail: emails.owner, custom: ASK, ...DANA });

    // Passed (EN654 (a)): moved straight to Matching, with nothing on record behind it
    deals.passed = await seedDeal(clientId, { name: "Brightline van", stageKey: "matching", pipelineKey: "business_funding", ownerEmail: emails.owner, custom: ASK, ...DANA });
    contact(deals.passed);

    // Waiting (review m1, m9): Third Lender's offer, not on Dana's link, waits on two items; the headline's "Ask Dana" goes to Lenders
    deals.waiting = await seedDeal(clientId, { name: "Brightline truck", stageKey: "decisions_in", pipelineKey: "business_funding", ownerEmail: emails.owner, custom: ASK, ...DANA });
    contact(deals.waiting);
    const [held] = localQuery<{ id: number }>(
      `insert into public.submissions (client_id, opportunity_id, lender_id, product, authorization_ids, status, submitted_at) values (${clientId}, ${deals.waiting}, ${third}, 'Merchant cash advance', '{}', 'stips_requested', now() - interval '2 days') returning id`,
    );
    localQuery(`insert into public.offers (client_id, opportunity_id, submission_id, amount_cents, net_disbursed_cents, total_repayment_cents) values (${clientId}, ${deals.waiting}, ${held!.id}, 6500000, 5497500, 8970000) returning id`);
    localQuery(
      `insert into public.submission_stips (client_id, submission_id, title, status) values (${clientId}, ${held!.id}, 'Voided business check', 'asked_of_client'), (${clientId}, ${held!.id}, 'Letter from the landlord', 'requested') returning id`,
    );

    ownerId = localQuery<{ id: string }>(`select id from auth.users where email = '${emails.owner}'`)[0]!.id;

    // Fresh (fix round 1, I3): staff-entered in Docs Needed, nothing asked yet
    deals.fresh = await seedDeal(clientId, { name: "Brightline fresh", stageKey: "docs_needed", pipelineKey: "business_funding", ownerEmail: emails.owner, custom: ASK, ...DANA });
    contact(deals.fresh);

    // Apply (F1-6b): nothing signed; the headline sends the application from the header's ⋮
    deals.apply = await seedDeal(clientId, { name: "Brightline new van", stageKey: "new_application", pipelineKey: "business_funding", ownerEmail: emails.owner, custom: ASK, ...DANA });
    contact(deals.apply);

    // Signed (C433, C428, C429): an application staff emailed on Nov 1 and still waiting, then Dana's own signature on other answers in the
    // portal: the signing request is the record, and the emailed one is left live (it reminds every 3 days) for staff to void
    deals.signed = await seedDeal(clientId, { name: "Brightline signed", stageKey: "new_application", pipelineKey: "business_funding", ownerEmail: emails.owner, custom: ASK, ...DANA });
    const dana = contact(deals.signed)[0]!.id;
    const request = (status: "sent" | "signed", sentBy: string | null) => {
      const original = vaultRow(deals.signed, "contract", `application-${status === "sent" ? 1 : 2}.pdf`);
      const signed = status === "signed" ? vaultRow(deals.signed, "contract", "application-3.pdf") : null;
      const [r] = localQuery<{ id: number }>(
        `insert into public.signing_requests (client_id, contact_id, opportunity_id, title, source, original_document_id, original_sha256, page_count, purpose, status, sent_by, sent_at, signed_at, signed_document_id, signed_sha256) values (${clientId}, ${dana}, ${deals.signed}, 'Application for business funding', 'upload', ${original}, sha256(convert_to('${original}', 'UTF8')), 2, 'funding_application', '${status}', ${sentBy ? `'${sentBy}'` : "null"}, now() - interval '3 days', ${signed ? `'${signedAt}'` : "null"}, ${signed ?? "null"}, ${signed ? `sha256(convert_to('${signed}', 'UTF8'))` : "null"}) returning id`,
      );
      localQuery(
        `insert into public.signing_signers (client_id, request_id, contact_id, name, email, token_hash, expires_at, status, signed_at, signed_name, method) values (${clientId}, ${r!.id}, ${dana}, 'Dana Whitfield', 'dana.whitfield@example.com', sha256(convert_to('${randomUUID()}', 'UTF8')), now() + interval '20 days', '${status}', ${status === "signed" ? `'${signedAt}', 'Dana Whitfield', 'typed'` : "null, null, null"}) returning id`,
      );
      return r!.id;
    };
    review.live = request("sent", ownerId);
    request("signed", null);

    // Review (F1-6b, §16.4): three statements read as the worker saves them (no model, no file), a fourth not read, one flag with its page
    deals.review = await seedDeal(clientId, { name: "Brightline review", stageKey: "in_review", pipelineKey: "business_funding", ownerEmail: emails.owner, custom: ASK, ...DANA });
    contact(deals.review);
    review.docs = [1, 2, 3].map((n) => vaultRow(deals.review, "bank_statement", `statement-${n}.pdf`));
    review.unread = vaultRow(deals.review, "bank_statement", "statement-4.pdf");
    review.extra = vaultRow(deals.review, "bank_statement", "statement-5.pdf");
    savedRead(deals.review, review.docs[0]!, months[1]!, 9_000_000, null);
    const sep = savedRead(deals.review, review.docs[1]!, months[2]!, 9_000_000, `${months[2]}-14`);
    savedRead(deals.review, review.docs[2]!, months[3]!, 9_060_000, null);
    localQuery(`insert into public.statement_flags (client_id, read_id, kind, page, detail) values (${clientId}, ${sep}, 'nsf_not_read', 3, 'Possible NSF line not read on page 3 (1 on the page, 0 listed).') returning id`);

    // Closing (§14.2): Dana chose Example Capital, whose condition to fund is still open
    deals.closing = await seedDeal(clientId, { name: "Brightline closing", stageKey: "closing", pipelineKey: "business_funding", ownerEmail: emails.owner, custom: ASK, ...DANA });
    contact(deals.closing);
    const [chosen] = localQuery<{ id: number }>(
      `insert into public.submissions (client_id, opportunity_id, lender_id, product, authorization_ids, status, submitted_at) values (${clientId}, ${deals.closing}, ${active}, 'Merchant cash advance', '{}', 'accepted', now() - interval '5 days') returning id`,
    );
    localQuery(`insert into public.submission_stips (client_id, submission_id, title, item_key, phase, status) values (${clientId}, ${chosen!.id}, 'A voided business check', 'voided_check', 'funding', 'requested') returning id`);

    for (const who of ["owner", "staff"] as const) {
      pages[who] = await (await browser.newContext()).newPage();
      await loginWithMfa(pages[who]!, people[who]);
    }
  });
  test.afterAll(async () => {
    for (const page of Object.values(pages)) await page?.context().close();
    await deleteClientsNamed(CLIENT);
    await deleteClientsNamed(NO_HUB);
    for (const email of Object.values(emails)) await deleteUserByEmail(email);
  });

  test("Documents: the current phase is open, the one behind folds to a line with Open, the ones ahead say when they open", async () => {
    const page = await open("owner", deals.documents);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(DANA.company);
    // F1-6b (§14.3): the six items every merchant cash advance needs; one accepted, one in to check, four to go
    await expect(page.getByRole("heading", { level: 2, name: "4 documents to go. Dana uploads next." })).toBeVisible();
    await expect(page.getByRole("region", { name: "4 documents to go. Dana uploads next." })).toContainText(`${DANA.company} asked for $60,000.`);
    await expect(page.getByRole("link", { name: "Ask Dana" })).toHaveAttribute("href", "#missing");
    // the route: an ordered list, each stop's state named (§17.7)
    const route = page.getByRole("list", { name: "The file's route, phase 2 of 6" });
    await expect(route.getByRole("listitem")).toHaveCount(6);
    await expect(route.locator('li[aria-current="step"]')).toContainText("Documents");
    expect(await states(page)).toEqual(["passed", "current", "not yet", "not yet", "not yet", "not yet"]); // nothing signed: passed, not ticked

    const documents = phase(page, "Documents");
    await expect(documents.getByRole("button", { name: /^(Open|Fold) Documents$/ })).toHaveCount(0); // the current phase is always open
    await expect(documents).toContainText("1 of 6 accepted");
    await expect(documents.getByRole("list", { name: "Documents asked for" })).toContainText("Photo ID");
    await expect(documents.getByRole("button", { name: "Accept Photo ID" })).toBeVisible(); // today's review, moved here
    await expect(documents.getByRole("region", { name: "Files on this deal" })).toBeVisible(); // the vault, moved here

    // Apply is behind and needs nobody: one line (how it was passed) and Open, a button that says whether its card is open
    const apply = phase(page, "Apply");
    await expect(apply).toHaveAccessibleName("Phase 1 of 6, Apply, passed"); // every state named (EN654 (b))
    const toggle = apply.getByRole("button", { name: "Open Apply" });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(apply).toContainText("Passed without a signed application");
    await expect(apply.getByRole("region", { name: "The ask" })).toBeHidden();
    await toggle.click();
    await expect(apply.getByRole("button", { name: "Fold Apply" })).toHaveAttribute("aria-expanded", "true");
    await expect(apply.getByRole("region", { name: "The ask" })).toContainText("Amount requested$60,000"); // one money style (EN654 (h))
    await expect(apply.getByRole("region", { name: "The people" })).toContainText("Funding updates go by email or a call. Dana has not agreed to texts.");
    await expect(apply.getByRole("region", { name: "Documents for signature" })).toBeVisible();

    // ahead: folded, with when it opens
    await expect(phase(page, "Lenders")).toContainText("Opens when the file is reviewed.");
    await expect(phase(page, "Closing")).toContainText("Opens when Dana picks an offer"); // F2-L (C587): the sixth phase reads Closing until Mark funded
    expect(claimProblems(await page.getByRole("main").innerText())).toEqual([]);
    await noSideways(page);
    await axe(page);
    await shot(page, "documents-1440");

    await open("owner", deals.documents, 390);
    await noSideways(page);
    // on a phone the header's buttons are full width and 44 px (EN654 (j)); no text consent, so the status update goes by email (EN654 (d))
    const update = page.getByRole("button", { name: "Email a status update", exact: true });
    const box = (await update.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.width).toBeGreaterThan(300);
    await axe(page);
    await shot(page, "documents-390");
  });

  test("Offers: the sentence and its call, the facts line, Lenders open for its open conditions, the offers side by side", async () => {
    const page = await open("owner", deals.offers);
    const card = page.getByRole("region", { name: "One offer in. Dana chooses next." });
    await expect(card).toContainText(`${DANA.company} asked for $60,000. The most cash so far is $58,800 from Example Capital (Demo). Third Lender (Demo)'s offer waits on 2 items from Dana.`);
    await expect(card.getByRole("link", { name: "Call Dana · (407) 555-0186" })).toHaveAttribute("href", "tel:+14075550186");
    await expect(card.getByRole("link", { name: "Email Dana" })).toHaveAttribute("href", /\/contacts\/\d+\?channel=email#panel-message$/); // on email (EN654 (c))
    expect(await states(page)).toEqual(["passed", "passed", "passed", "needs you", "current", "not yet"]);
    // F2-L (C587): before Dana chose, the sixth stop and phase read Closing, and no stage button offers Closing
    await expect(page.getByRole("list", { name: "The file's route, phase 5 of 6" }).getByRole("listitem").last()).toContainText("Closing");
    await expect(phase(page, "Closing")).toHaveCount(1);
    await expect(page.getByRole("button", { name: /^Move to .*Closing/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Move to .*Offer Accepted/ })).toHaveCount(0); // F2-M (EN956 1): its record, the choice, is not there

    const lenders = phase(page, "Lenders");
    await expect(lenders).toHaveAccessibleName("Phase 4 of 6, Lenders, needs you: Who got the file");
    await expect(lenders.getByRole("button", { name: "Fold Lenders" })).toHaveAttribute("aria-expanded", "true"); // open: its conditions need a person
    await expect(lenders.getByRole("list", { name: "Lenders you have joined" })).toContainText("Example Capital (Demo)");
    await expect(lenders.getByRole("list", { name: "Lenders you have joined" })).toContainText("Conditions requested · 2 open");
    await expect(await submissionsOf(page, "Third Lender (Demo)")).toContainText("Voided business check"); // in its row (EN654 (f))

    const offers = phase(page, "Offers");
    await expect(offers).toContainText("$58,800most cash to Dana, from Example Capital (Demo)");
    const harbor = offers.getByRole("article", { name: "Offer from Example Capital (Demo)" });
    await expect(harbor).toContainText("On Dana's link");
    await expect(harbor).toContainText(`${MONEY_WORDS.net}$58,800`); // F2-1 fix round 2: one name for the net
    await expect(harbor).toContainText("Total cost (computed)$20,400");
    await expect(harbor).toContainText("Not stated by the lender: fees,"); // one line for what the lender leaves out (EN654 (i))
    const bayview = offers.getByRole("article", { name: "Offer from Third Lender (Demo)" });
    await expect(bayview).toContainText("Not shown to the client yet");
    await expect(bayview).toContainText("Total cost (computed)$22,200 · $0.37 per $1"); // F2-1: $81,000 − $50,400 − the $8,400 payoff
    await expect(bayview.locator("summary", { hasText: "Publish to the client" })).toHaveCount(1); // today's publish, on its card
    // F2-J (ruling EN941, 3): Record an offer sits on the lender's row in Lenders, one click away; the Offers phase holds the cards
    await expect(offers.getByLabel(/^Record an offer/)).toHaveCount(0);
    await expect(lenders.getByLabel("Record an offer: Third Lender (Demo)", { exact: true })).toHaveCount(1);
    // F2-1 (EN868, fix round 2): the offer form's net field, renamed, with its hint
    const recordSummary = lenders.getByLabel("Record an offer: Third Lender (Demo)", { exact: true });
    await recordSummary.click();
    const form = recordSummary.locator("xpath=..");
    const net = form.getByLabel(MONEY_WORDS.net, { exact: true });
    await expect(net).toHaveAccessibleDescription(MONEY_WORDS.netHint); // the warning under it is empty
    // C566 (2): the warning under the net describes the field too, once the figures do not add up ($58,800 + the $8,400 payoff > $60,000)
    await form.getByLabel("Amount", { exact: true }).fill("60000");
    await form.getByLabel(OFFER_WORDS.payoff, { exact: true }).fill("8400");
    await form.getByLabel("Total payback", { exact: true }).fill("81000");
    await net.fill("58800");
    await expect(net).toHaveAccessibleDescription(`${MONEY_WORDS.netHint} ${OFFER_WORDS.figuresDoNotAddUp}`);
    await net.fill("50400");
    await expect(net).toHaveAccessibleDescription(MONEY_WORDS.netHint);
    await recordSummary.click();
    expect(claimProblems(await page.getByRole("main").innerText())).toEqual([]);
    await noSideways(page);
    await axe(page);
  });

  // 200% text (§17.7): the deal page's own content reflows inside the main column. The app's top bar is the shell's, not this page's: at
  // 200% text its account name runs past the edge (a concern in the F1-6a report), so the check is the main column's.
  test("200% text: the Offers page reflows inside its column", async () => {
    const page = await open("owner", deals.offers, 1280);
    await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    const past = await page.evaluate(() => {
      const main = document.querySelector("main")!.getBoundingClientRect().right;
      // what shows: words for screen readers only sit in a 1 px clipped box and run past nothing
      return [...document.querySelectorAll("main *")]
        .filter((e) => !e.closest(".sr-only") && e.getBoundingClientRect().right > main + 1)
        .map((e) => `${e.tagName} ${(e.textContent ?? "").slice(0, 40)}`);
    });
    expect(past).toEqual([]);
  });

  test("Funded, with the money grant: billing the fee is the next step, and the money rows show", async () => {
    const page = await open("owner", deals.funded);
    const funded = `Funded ${dayWords(today)}.`;
    // F2-A (spec §5.3): the fee's next step; this line rests on no consent with a due date, so none is named
    await expect(page.getByRole("heading", { level: 2, name: `${funded} Bill the $1,500 fee in your invoicing tool next.` })).toBeVisible();
    await expect(page.getByRole("link", { name: "Record the bill you sent" }).first()).toHaveAttribute("href", "#phase-funded");
    expect(await states(page)).toEqual(["passed", "passed", "passed", "passed", "passed", "done"]); // a direct deal: only Funded on record
    await expect(phase(page, "Funded")).toHaveAccessibleName("Phase 6 of 6, Funded, done"); // F2-L fix 1 (EN953 5): Funded once Mark funded is done
    const money = phase(page, "Funded").getByRole("region", { name: MONEY_WORDS.section });
    await expect(money).toContainText("Not billed yet");
    await expect(page.getByRole("region", { name: /^Missing · / })).toHaveCount(0); // a funded file asks nothing more (fix round 1, M6)
    await noSideways(page);
    await axe(page);
    await shot(page, "funded-1440");
    await open("owner", deals.funded, 390);
    await noSideways(page);
    await axe(page);
    await shot(page, "funded-390");
  });

  test("Funded, without the money grant: no fee step, no money rows, nothing of them in the page", async () => {
    const page = await open("staff", deals.funded);
    await expect(page.getByRole("heading", { level: 2, name: `Funded ${dayWords(today)}.` })).toBeVisible();
    await expect(page.getByRole("link", { name: "Record the bill you sent" })).toHaveCount(0);
    await expect(page.getByRole("region", { name: MONEY_WORDS.section })).toHaveCount(0);
    const payload = await page.content();
    for (const value of ["Not billed yet", "expected_cents", "base_cents", "late_fee_cents", FEE_WORDS.recordBill]) expect(payload).not.toContain(value);
    await axe(page);
    await shot(page, "funded-staff-1440"); // F1-6b: each phase with and without the money grant
  });

  test("Passed: a deal moved to Matching with nothing on record shows its passed stops, each saying how it was passed", async () => {
    const page = await open("owner", deals.passed);
    expect(await states(page)).toEqual(["passed", "passed", "passed", "current", "not yet", "not yet"]);
    const route = page.getByRole("list", { name: "The file's route, phase 4 of 6" });
    await expect(route).toContainText("Passed without a signed application");
    await expect(route).toContainText("Passed with 0 of 6 accepted"); // F1-6b (§14.3): the six items every merchant cash advance needs
    await expect(route.locator('li[aria-current="step"]')).toContainText("Now"); // the current stop in words too (EN654 (b))
    await expect(phase(page, "Documents")).toContainText("Passed with 0 of 6 accepted");
    await noSideways(page);
    await axe(page);
    await shot(page, "passed-1440");
    await open("owner", deals.passed, 390);
    await noSideways(page);
    await axe(page);
    await shot(page, "passed-390");
  });

  // review m1, m9: a headline action is a link to its phase; it opens the phase each time it is pressed, also after the person folded it
  test("the headline's action opens its phase, and again after the phase was folded", async () => {
    const page = await open("owner", deals.waiting);
    await expect(page.getByRole("heading", { level: 2, name: "Third Lender (Demo) needs 2 items. Dana uploads next." })).toBeVisible();
    const ask = page.getByRole("link", { name: "Ask Dana" });
    await expect(ask).toHaveAttribute("href", "#phase-lenders");
    const lenders = phase(page, "Lenders");
    const fold = lenders.getByRole("button", { name: "Fold Lenders" });
    for (let press = 1; press <= 2; press += 1) {
      await fold.click(); // the person folds it
      await expect(lenders.getByRole("button", { name: "Open Lenders" })).toHaveAttribute("aria-expanded", "false");
      await ask.click();
      await expect(fold, `press ${press}`).toHaveAttribute("aria-expanded", "true");
      await expect(page).toHaveURL(/\/opportunities\/\d+$/); // the fragment is off the address, so the next press works
    }
  });

  // F2-L fix round 1 (EN953 6, C587): the check above at Decisions In held on the old code too. At Offer Accepted, before Dana chose, the
  // stage after the file's own is Closing, and the header must not offer it (moveTarget's `chosen`). F2-M (EN956 1): no button offers Offer
  // Accepted before a choice either, so the waiting deal gets there by Move to another stage.
  test("C587: at Offer Accepted before Dana chose, no stage button offers Closing", async () => {
    let page = await open("owner", deals.waiting);
    await expect(page.getByRole("button", { name: /^Move to .*Offer Accepted/ })).toHaveCount(0);
    const move = await openMoveForm(page);
    await move.getByLabel("Move to stage").selectOption({ label: "Offer Accepted" });
    await move.getByRole("button", { name: "Move", exact: true }).click();
    await expect(move.getByRole("status").filter({ hasText: /^Moved to / })).toHaveText("Moved to Offer Accepted.");
    page = await open("owner", deals.waiting);
    await expect(page.getByText(/Offer Accepted, day \d+ · Business funding · /)).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Third Lender (Demo) needs 2 items. Dana uploads next." })).toBeVisible(); // no choice yet
    await expect(page.getByRole("button", { name: /^Move to .*Closing/ })).toHaveCount(0);
  });

  test("The full history opens More, and again after More was folded", async () => {
    const page = await open("owner", deals.funded);
    const all = page.getByRole("link", { name: "The full history" });
    const more = page.getByRole("region", { name: "More", exact: true });
    for (let press = 1; press <= 2; press += 1) {
      await all.click();
      await expect(page.getByRole("region", { name: "History", exact: true }), `press ${press}`).toBeVisible();
      await more.getByRole("button", { name: "Fold" }).click();
      await expect(page.getByRole("region", { name: "History", exact: true })).toBeHidden();
    }
  });

  // F1-6b (§17.1 item 3, §15.2): the Missing band; Ask and Remind open the Send dialog, whose Send is the approval; Cancel reminders
  test("Missing: one Ask for every item not asked yet makes one link and one email chain; Remind; Cancel reminders; the links that count", async () => {
    test.setTimeout(120_000); // several saves and reloads
    // a staff-entered file with nothing asked: its five catalogue items are asked in one press (fix round 1, EN729, I3)
    const page = await open("owner", deals.fresh);
    // F2-B: the fee agreement is one of them, its own card with its own Ask (never in the documents press)
    const fresh = page.getByRole("region", { name: "Missing · 7 items, all for the application" });
    await expect(fresh.getByRole("button", { name: /^Ask Dana: / })).toHaveCount(0); // no Ask per catalogue item
    await fresh.getByRole("button", { name: "Ask Dana for these 5 items" }).click();
    const dialog = page.getByRole("dialog", { name: "Ask Dana for these 5 items" });
    await expect(dialog).toContainText("Dana Whitfield · dana.whitfield@example.com");
    await expect(dialog).toContainText("Documents still missing: 5 of 5");
    await expect(dialog.getByRole("list", { name: "The items asked" }).getByRole("listitem")).toHaveText([
      "Business bank statements, last 3 months, all pages",
      "A photo ID for each owner",
      "Articles of organization or incorporation",
      "The IRS letter with your EIN",
      "Operating agreement",
    ]);
    await expect(dialog).toContainText("You can upload them here: [your link]");
    await expect(dialog.getByRole("checkbox", { name: "Remind by email on day 1, 3 and 7 until it is uploaded" })).toBeChecked();
    expect(claimProblems(await dialog.innerText())).toEqual([]);
    await axe(page);
    await shot(page, "send-dialog-1440");
    await dialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(fresh.getByRole("status")).toContainText("Sent for 5 items. The email goes within the minute, and the reminders on day 1, 3 and 7");
    // one link asking for the five, one approval: four messages (now and day 1, 3, 7) on that link, each naming all five
    const links = localQuery<{ id: number; n: number }>(
      `select l.id, (select count(*)::int from public.document_requests q where q.link_id = l.id) as n from public.document_links l where l.opportunity_id = ${deals.fresh}`,
    );
    expect(links.map((l) => l.n)).toEqual([5]);
    const chain = localQuery<{ n: number; links: number; keys: number; approval: string }>(
      `select count(*)::int as n, count(distinct link_id)::int as links, min(cardinality(item_keys))::int as keys, min(approval) as approval from public.client_messages where opportunity_id = ${deals.fresh} and template = 'documents_missing' and status = 'queued'`,
    )[0]!;
    expect(chain).toEqual({ n: 4, links: 1, keys: 5, approval: "person" });
    await expect(fresh.getByRole("button", { name: /^Remind: / })).toHaveCount(5); // each asked on the link now

    // F2-B (§5.2 (b), §5.4): the fee agreement's card, "Not signed yet", and its one button: the Send dialog with fee_agreement_ready (no
    // reminders), and Send asks it on Dana's newest open link (the one just made) and approves the email
    const agreement = fresh.getByRole("list", { name: "Missing items" }).getByRole("listitem").filter({ hasText: "Fee agreement" });
    await expect(agreement).toContainText("Not signed yet");
    await agreement.getByRole("button", { name: "Ask Dana to sign the fee agreement" }).click();
    const ask = page.getByRole("dialog", { name: "Ask Dana to sign the fee agreement" });
    await expect(ask).toContainText("Please sign our fee agreement");
    await expect(ask).toContainText("please read and sign");
    await expect(ask.getByRole("checkbox")).toHaveCount(0); // no reminders
    expect(claimProblems(await ask.innerText())).toEqual([]);
    await axe(page);
    await ask.getByRole("button", { name: "Send", exact: true }).click();
    await expect(ask).toBeHidden();
    await expect(fresh.getByRole("status")).toContainText("Sent for the fee agreement. The email goes within the minute.");
    expect(
      localQuery<{ n: number }>(
        `select count(*)::int as n from public.document_requests q join public.document_links l on l.id = q.link_id where l.opportunity_id = ${deals.fresh} and q.authorization_kind = 'fee_terms' and q.scope ? 'agreement_version' and q.link_id = ${links[0]!.id}`,
      )[0]!.n,
    ).toBe(1);
    expect(localQuery<{ n: number }>(`select count(*)::int as n from public.client_messages where opportunity_id = ${deals.fresh} and template = 'fee_agreement_ready' and status = 'queued'`)[0]!.n).toBe(1);
    await expect(agreement).toContainText(/Not signed yet · asked on Dana's link [A-Z][a-z]{2} \d{1,2}, \d{4}/);

    // Cancel reminders, from the header's ⋮
    await page.getByRole("button", { name: /^More actions for / }).click();
    await page.getByRole("menuitem", { name: "Cancel reminders" }).click();
    const panel = await headerPanel(page, "Cancel reminders");
    await expect(panel).toContainText("Documents needed: Business bank statements, last 3 months, all pages, A photo ID for each owner");
    await expect(panel).toContainText("4 still to go");
    await panel.getByRole("button", { name: /^Cancel reminders: Documents needed: / }).click();
    await expect(panel.getByRole("status")).toContainText("Cancelled 4 messages");
    expect(localQuery<{ n: number }>(`select count(*)::int as n from public.client_messages where opportunity_id = ${deals.fresh} and status = 'cancelled'`)[0]!.n).toBe(4);

    // the Documents deal: one received (no button), the identity numbers (never on a staff link), one asked (Remind), two to ask together
    await open("owner", deals.documents);
    const band = page.getByRole("region", { name: "Missing · 6 items, all for the application" });
    const cards = band.getByRole("list", { name: "Missing items" }).getByRole("listitem");
    await expect(cards).toHaveCount(6); // F2-B: the fee agreement too
    await expect(cards.filter({ hasText: "A photo ID for each owner" })).toContainText("Received");
    await expect(cards.filter({ hasText: "A photo ID for each owner" }).getByRole("button")).toHaveCount(0); // a person accepts it in Documents
    // F2-H; F2-L (C588 (b)): the card's exact title, as hasText's substring match would also take "Your identity numbers (secure)"
    const numbers = cards.filter({ has: page.getByRole("heading", { level: 3, name: "Identity numbers (secure)", exact: true }) });
    await expect(numbers).toHaveCount(1);
    await expect(numbers).toContainText("Not asked yet · the application's link in Apply asks for them");
    await expect(cards.filter({ hasText: "Articles of organization or incorporation" })).toContainText(/Asked on Dana's link [A-Z][a-z]{2} \d{1,2}, \d{4}/);
    await expect(band.getByRole("button", { name: "Remind: Articles of organization or incorporation" })).toBeVisible();
    await band.getByRole("button", { name: "Ask Dana for these 2 items" }).click();
    const two = page.getByRole("dialog", { name: "Ask Dana for these 2 items" });
    await expect(two).toContainText("Documents still missing: 2 of 2");
    await two.getByRole("button", { name: "Send", exact: true }).click();
    await expect(two).toBeHidden();

    // a refusal in its own words (FN010): the link that asks for the articles turned off after the page loaded (the new one stays), then Remind
    await page.reload();
    await hydrated(page);
    localQuery(`update public.document_links set revoked_at = now() where id = ${docsLink} returning id`);
    await page.getByRole("button", { name: "Remind: Articles of organization or incorporation" }).click();
    const remind = page.getByRole("dialog", { name: "Remind Dana: Articles of organization or incorporation" });
    await remind.getByRole("button", { name: "Send", exact: true }).click();
    await expect(remind.getByRole("alert")).toHaveText("No open link of this deal asks for these items. Ask for them on the client's link first.");
    await remind.getByRole("button", { name: "Cancel" }).click();

    // fix round 1 (I2): with that link off, its accepted bank statements stay accepted and its received photo ID stays received; the
    // articles asked only there go back to not asked, to ask again (never a Remind the database refuses)
    await page.reload();
    await hydrated(page);
    await expect(cards.filter({ hasText: "Business bank statements" })).toHaveCount(0);
    await expect(cards.filter({ hasText: "A photo ID for each owner" })).toContainText("Received");
    await expect(cards.filter({ hasText: "Articles of organization or incorporation" })).toContainText("Not asked yet");
    await expect(band.getByRole("button", { name: "Remind: Articles of organization or incorporation" })).toHaveCount(0);
    await expect(band.getByRole("button", { name: "Ask Dana for articles of organization or incorporation" })).toBeVisible(); // one item: named (fix round 2, N6)

    await open("owner", deals.documents, 390);
    await noSideways(page);
    for (const button of await page.getByRole("region", { name: /^Missing · / }).getByRole("button").all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await axe(page);
    await shot(page, "missing-390");
  });

  // F1-6b (§16.1, §16.4, §16.5): Review on the reader, read by the worker's own save (never a model)
  test("Review: five cards and six numbers with their pages; Confirm, a refusal after a newer read (FN008), Correct, Read statements", async () => {
    test.setTimeout(120_000); // several saves and reloads; the step-up waits for the next 30-second code
    const page = await open("owner", deals.review);
    await expect(page.getByRole("heading", { level: 2, name: "Statements are in. Read them next." })).toBeVisible(); // statement-4 and 5 unread
    // UI-1 (EN858): a move that leaves the phase names the phase it goes to
    await expect(page.getByText(/^Review · In Review, day \d+ · Business funding · /)).toBeVisible();
    await expect(page.getByRole("button", { name: "Move to Lenders · Matching", exact: true })).toBeVisible();
    const reviewPhase = phase(page, "Review");
    await expect(reviewPhase).toContainText(`$84,200true monthly revenue, ${monthSpan(months[1]!, months[3]!)}`);
    await expect(reviewPhase).toContainText("Read from 3 statements. A person confirms each number before a lender sees it.");
    await expect(reviewPhase).toContainText("6 to check · 0 of 6 confirmed");
    const cards = reviewPhase.getByRole("list", { name: "What the statements say" }).getByRole("listitem");
    await expect(cards).toHaveCount(5);
    await expect(cards.nth(0)).toContainText(
      `From pages 1–2 of statement-1.pdf, ${monthShort(months[1]!)}; pages 1–2 of statement-2.pdf, ${monthShort(months[2]!)}; pages 1–2 of statement-3.pdf, ${monthShort(months[3]!)}`,
    );
    await expect(cards.nth(0)).toContainText("Leaves out $18,000 of deposits that are not sales");
    await expect(cards.nth(2)).toContainText(dayWords(`${months[2]}-14`));
    await expect(cards.nth(3)).toContainText("None found on pages 1–4 of statement-1.pdf; pages 1–4 of statement-2.pdf; pages 1–4 of statement-3.pdf");
    await expect(reviewPhase.getByRole("region", { name: "Check this" })).toContainText("Possible NSF line not read on page 3");
    await expect(reviewPhase.getByRole("button", { name: "Open page 3 of statement-2.pdf" })).toBeVisible();
    expect(claimProblems(await reviewPhase.innerText())).toEqual([]);
    expect(await reviewPhase.innerText()).not.toMatch(/\b(?:AI|Claude|Anthropic)\b/);
    await noSideways(page);
    await axe(page);
    await shot(page, "review-1440");

    // Confirm: the proposal as worked out on the server; the deal's field takes it
    await reviewPhase.getByRole("button", { name: "Confirm $84,200 for Average" }).click();
    await expect(cards.nth(0)).toContainText(`Confirmed by ${emails.owner}, ${dayWords(today)}`);
    await expect(reviewPhase).toContainText("5 to check · 1 of 6 confirmed");
    expect(localQuery<{ v: number }>(`select (custom->>'avg_monthly_deposits')::bigint as v from public.opportunities where id = ${deals.review}`)[0]!.v).toBe(8_420_000);

    // C455: a read saved after the page loaded refuses the next confirm with FN008, on the database's own clock
    localQuery(
      `insert into public.statement_reads (client_id, opportunity_id, vault_document_id, status, requested_by, file_sha256, page_count, read_at) values (${clientId}, ${deals.review}, ${review.extra}, 'read', '${ownerId}', sha256(convert_to('extra', 'UTF8')), 1, now()) returning id`,
    );
    await reviewPhase.getByRole("button", { name: "Confirm $84,000 for Lowest month" }).click();
    await expect(cards.nth(0).getByRole("alert")).toHaveText("This number changed since the page loaded. Check it again.");
    // fix round 1 (M3): the refusal loaded the page again (the new read and its time), so the same press now works, with no reload
    const average = cards.nth(0).getByRole("group", { name: "Average", exact: true });
    const lowest = cards.nth(0).getByRole("group", { name: "Lowest month", exact: true });
    await expect(async () => {
      const again = lowest.getByRole("button", { name: "Confirm $84,000 for Lowest month" });
      if ((await again.count()) > 0) await again.click({ timeout: 2_000 });
      await expect(lowest.getByText(/^Confirmed by /)).toHaveCount(1, { timeout: 2_000 }); // confirmed after that read
    }).toPass({ timeout: 15_000 });
    // F1-10 fix round 1 (EN745, I2, I3): the average, confirmed before that read, is back for a check, as Funding HQ counts it: the value
    // confirmed then, what the statements give now, and Confirm
    await expect(average).toContainText(`Statements read or removed since it was confirmed on ${dayWords(today)}`);
    await expect(average).toContainText("The statements still give $84,200"); // Task F1-8 (C471): the number proposed when it was confirmed
    await average.getByRole("button", { name: "Confirm $84,200 for Average" }).click();
    await expect(average.getByText(/^Confirmed by /)).toHaveCount(1);
    await expect(cards.nth(0).getByText(/^Confirmed by /)).toHaveCount(2);

    // Correct, after a reload: another value with a note, recorded as corrected
    await page.reload();
    await hydrated(page);
    const nsf = phase(page, "Review").getByRole("list", { name: "What the statements say" }).getByRole("listitem").nth(2);
    await nsf.getByRole("button", { name: "Correct NSFs, last 90 days" }).click();
    await nsf.getByLabel("The right number").fill("2");
    await nsf.getByLabel("Why (optional)").fill("One more on the page the scan flagged");
    await nsf.getByRole("button", { name: "Save the number" }).click();
    await expect(nsf).toContainText(`Confirmed by ${emails.owner}, ${dayWords(today)} · corrected`);
    expect(localQuery<{ v: number; c: boolean }>(`select value::int as v, corrected as c from public.statement_figures where opportunity_id = ${deals.review} and key = 'nsfs_90d'`)[0]).toEqual({ v: 2, c: true });

    // Read statements: a vault open; C490 (EN779) asks for the code once per sign-in, so a code entered long ago is enough; then the file waits
    await ageMfa(page, emails.owner);
    await page.reload();
    await hydrated(page);
    const files = phase(page, "Review").getByRole("list", { name: "Bank statements on this deal" });
    await phase(page, "Review").getByRole("button", { name: "Read statements" }).click();
    const read = page.getByRole("dialog", { name: "Read 1 statement" });
    await expect(read).toContainText("statement-4.pdf");
    await read.getByRole("button", { name: "Read", exact: true }).click();
    await expect(phase(page, "Review").getByRole("status").first()).toContainText("1 statement is waiting to be read.");
    await expect(files.getByRole("listitem").filter({ hasText: "statement-4.pdf" })).toContainText("Waiting to be read");
    expect(localQuery<{ n: number }>(`select count(*)::int as n from public.vault_access_log where item_kind = 'document' and item_id = ${review.unread} and action = 'machine_read' and reason = 'review'`)[0]!.n).toBe(1);

    await open("owner", deals.review, 390);
    await noSideways(page);
    await axe(page);
    await shot(page, "review-390");
  });

  test("Review without the vault grant: no reads, no buttons, today's typed numbers", async () => {
    const page = await open("staff", deals.review);
    await expect(page.getByRole("button", { name: "Read statements" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Confirm / })).toHaveCount(0);
    expect(await page.content()).not.toContain(`statement-2.pdf, ${monthShort(months[2]!)}`);
  });

  // Task F1-10 fix round 1 (EN745, I2, I3, M7): a statement read after the numbers were confirmed brings them back for a check on the deal
  // page and in Funding HQ alike (one rule); the corrected NSFs show their corrected value and what the statements give now, with Confirm
  // and Keep, which keeps the correction against the new read (fix round 2, EN747, N2: each button names its number)
  test("I2, I3: a later read brings the numbers back on the deal page and in Funding HQ alike; Keep keeps a correction, seen", async () => {
    // a sixth statement, stored by staff and read now by the reader's save: an older month (4 months back), so no number's proposal moves
    const july = vaultRow(deals.review, "bank_statement", "statement-6.pdf");
    const [later] = localQuery<{ id: number }>(
      `insert into public.statement_reads (client_id, opportunity_id, vault_document_id, status, requested_by, file_sha256, page_count, pages_scanned, read_at) values (${clientId}, ${deals.review}, ${july}, 'read', '${ownerId}', sha256(convert_to('later-${july}', 'UTF8')), 2, '{1,2}', now()) returning id`,
    );
    localQuery(
      `insert into public.statement_periods (client_id, read_id, opportunity_id, account_last4, period_start, period_end, deposits_cents, deposits_page, withdrawals_cents, withdrawals_page, balance_sum_cents, balance_days, balance_pages) values (${clientId}, ${later!.id}, ${deals.review}, '1234', '${months[0]}-01', (date '${months[0]}-01' + interval '1 month' - interval '1 day')::date, 9000000, 1, 9000000, 1, ${31 * 1_285_000}, 31, '{2}') returning id`,
    );
    const page = await open("owner", deals.review);
    const reviewPhase = phase(page, "Review");
    await expect(reviewPhase).toContainText("6 to check · 0 of 6 confirmed");
    const nsf = reviewPhase.getByRole("list", { name: "What the statements say" }).getByRole("listitem").nth(2);
    await expect(nsf).toContainText(`Statements read or removed since it was corrected on ${dayWords(today)}`);
    await expect(nsf).toContainText("The statements still give 1"); // C471: what they gave when it was corrected
    await expect(nsf.getByRole("button", { name: "Confirm 1 for NSFs, last 90 days" })).toHaveText("Confirm 1");
    await expect(nsf.getByRole("button", { name: "Keep 2 for NSFs, last 90 days" })).toHaveText("Keep 2");
    await axe(page);
    mkdirSync(SHOTS_10, { recursive: true });
    await page.screenshot({ path: `${SHOTS_10}/deal-recheck-1440.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
    // Funding HQ's card counts the same six
    const hq = pages.owner!;
    await hq.goto(`/clients/${clientId}/funding`);
    await hydrated(hq);
    const card = hq.getByRole("region", { name: /^Needs you/ }).getByRole("listitem").filter({ hasText: "Statement numbers" });
    await expect(card).toContainText("Brightline review");
    await expect(card).toContainText("6 numbers wait to be confirmed");
    // Keep: the correction kept, with its note, stamped against the new read; both pages count one fewer
    await open("owner", deals.review);
    await phase(page, "Review").getByRole("list", { name: "What the statements say" }).getByRole("listitem").nth(2).getByRole("button", { name: "Keep 2 for NSFs, last 90 days" }).click();
    await expect(phase(page, "Review")).toContainText("5 to check · 1 of 6 confirmed");
    expect(
      localQuery<{ v: number; c: boolean; note: string; after: boolean }>(
        `select f.value::int as v, f.corrected as c, f.note, f.confirmed_at > r.read_at as after from public.statement_figures f, public.statement_reads r where f.opportunity_id = ${deals.review} and f.key = 'nsfs_90d' and r.id = ${later!.id}`,
      ),
    ).toEqual([{ v: 2, c: true, note: "One more on the page the scan flagged", after: true }]);
    await hq.goto(`/clients/${clientId}/funding`);
    await hydrated(hq);
    await expect(hq.getByRole("region", { name: /^Needs you/ }).getByRole("listitem").filter({ hasText: "Statement numbers" })).toContainText("5 numbers wait to be confirmed");

    // Task F1-8 (C471): a second account's statement for the newest month, read now, moves the average ($84,200 when it was confirmed) but
    // not the lowest month: Changed for the one, still for the other; both wait for a person, as Funding HQ counts them
    const second = vaultRow(deals.review, "bank_statement", "statement-7.pdf");
    const [newer] = localQuery<{ id: number }>(
      `insert into public.statement_reads (client_id, opportunity_id, vault_document_id, status, requested_by, file_sha256, page_count, pages_scanned, read_at) values (${clientId}, ${deals.review}, ${second}, 'read', '${ownerId}', sha256(convert_to('newer-${second}', 'UTF8')), 2, '{1,2}', now()) returning id`,
    );
    localQuery(
      `insert into public.statement_periods (client_id, read_id, opportunity_id, account_last4, period_start, period_end, deposits_cents, deposits_page, withdrawals_cents, withdrawals_page, balance_sum_cents, balance_days, balance_pages) values (${clientId}, ${newer!.id}, ${deals.review}, '5678', '${months[3]}-01', (date '${months[3]}-01' + interval '1 month' - interval '1 day')::date, 3000000, 1, 3000000, 1, ${30 * 1_285_000}, 30, '{2}') returning id`,
    );
    await open("owner", deals.review);
    const revenue = phase(page, "Review").getByRole("list", { name: "What the statements say" }).getByRole("listitem").nth(0);
    await expect(revenue.getByRole("group", { name: "Average", exact: true })).toContainText(`Changed since it was confirmed on ${dayWords(today)}`);
    await expect(revenue.getByRole("group", { name: "Average", exact: true })).toContainText("The statements now give $94,200");
    await expect(revenue.getByRole("group", { name: "Lowest month", exact: true })).toContainText(`Statements read or removed since it was confirmed on ${dayWords(today)}`);
    await expect(revenue.getByRole("group", { name: "Lowest month", exact: true })).toContainText("The statements still give $84,000");
    await expect(phase(page, "Review")).toContainText("6 to check · 0 of 6 confirmed");
    await axe(page);
    mkdirSync(SHOTS_8, { recursive: true });
    await page.screenshot({ path: `${SHOTS_8}/deal-review-changed-1440.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
  });

  // F1-6b (§17.1 phase 5, §17.6 R5, R6): the new figures, number over text, and the locked money rows for the money grant only
  test("Offers: the new figures as stated, the line under the cards, and the money rows only with the money grant", async () => {
    const page = await open("owner", deals.offers);
    const harbor = phase(page, "Offers").getByRole("article", { name: "Offer from Example Capital (Demo)" });
    await expect(harbor).toContainText("Factor1.32as stated: 1.32 factor");
    await expect(harbor).toContainText("APR estimate, as stated45.99%");
    await expect(harbor).toContainText("Total cost (computed)$20,400 · $0.34 per $1");
    const money = harbor.getByRole("definition").filter({ hasText: "No fee agreed" });
    await expect(money).toHaveCount(1);
    await expect(harbor).toContainText("Our commission$1,800estimate, 3 points"); // the seeded agreement's rule: 3% of the amount funded
    await expect(phase(page, "Offers")).toContainText(
      "Most cash: Example Capital (Demo), $58,800 · Lowest total cost: Example Capital (Demo), $0.34 per $1 · Fee and commission rows show only to people with money access.",
    );
    await shot(page, "offers-1440");
    await open("owner", deals.offers, 390);
    await noSideways(page);
    await axe(page);
    await shot(page, "offers-390");

    const staff = await open("staff", deals.offers);
    await expect(phase(staff, "Offers").getByRole("article", { name: "Offer from Example Capital (Demo)" })).toContainText("Factor1.32");
    const payload = await staff.content();
    for (const word of ["Our fee, as agreed", "Our commission", "No fee agreed"]) expect(payload).not.toContain(word); // absent, not blank
    await expect(phase(staff, "Offers")).toContainText("Fee and commission rows show only to people with money access.");
    await axe(staff);
    await shot(staff, "offers-staff-1440");
    await open("staff", deals.offers, 390);
    await noSideways(staff);
    await shot(staff, "offers-staff-390");
  });

  // F1-6b (§14.2, §17.1's table): the client chose; its condition to fund comes first at Closing
  test("Closing: the conditions to fund, and the headline asks for them", async () => {
    const page = await open("owner", deals.closing);
    await expect(page.getByRole("heading", { level: 2, name: "Dana chose Example Capital (Demo). Clear 1 closing condition next." })).toBeVisible();
    await expect(page.getByText(/^Closing, day \d+ · Business funding · /)).toBeVisible(); // F2-K (C586): never Funded before Mark funded
    await expect(phase(page, "Closing")).toHaveAccessibleName("Phase 6 of 6, Closing, current"); // F2-L fix 1 (EN953 5): its title is Closing too, no ": Funded"
    await expect(page.getByRole("link", { name: "Ask Dana" })).toHaveAttribute("href", "#missing");
    const conditions = phase(page, "Closing").getByRole("region", { name: "Conditions to fund" });
    await expect(conditions).toContainText("A voided business check");
    await expect(conditions).toContainText("Requested");
    await expect(page.getByRole("region", { name: /^Missing · / }).getByRole("button", { name: "Ask Dana for a voided business check" })).toBeVisible(); // asked through its stip (C464: one press)
    await noSideways(page);
    await axe(page);
    await shot(page, "closing-1440");
    await open("owner", deals.closing, 390);
    await noSideways(page);
    await axe(page);
    await shot(page, "closing-390");
  });

  // Task F1-10: C463 (release condition) what the deal's vault holds counts as given on the deal page, as on the portal and at send; C464
  // (release condition) the lenders' conditions not asked yet go in one press: one link and one email chain that counts the real items
  test("C463: the vault's statements and ID count as given; C464: three lender items asked in one press, one link, one email chain", async () => {
    test.setTimeout(120_000);
    // C463: the Review deal's three statements, stored by staff and read, hold the bank statements; an ID staff store holds the photo ID
    const page = await open("owner", deals.review);
    const items = page.getByRole("region", { name: /^Missing · / }).getByRole("list", { name: "Missing items" });
    await expect(items).toContainText("A photo ID for each owner");
    await expect(items).not.toContainText("Business bank statements");
    vaultRow(deals.review, "identity", "identity-1.pdf");
    await page.reload();
    await hydrated(page);
    await expect(items).not.toContainText("A photo ID for each owner");
    // the same for staff without the vault grant (deal_items_held gives item keys only)
    const staff = await open("staff", deals.review);
    await expect(staff.getByRole("region", { name: /^Missing · / }).getByRole("list", { name: "Missing items" })).not.toContainText("Business bank statements");

    // C464: Harbor asks for a voided check and a landlord letter, Third Lender for a letter on the March dip; none asked yet
    const deal = await seedDeal(clientId, { name: "Brightline conditions", stageKey: "decisions_in", pipelineKey: "business_funding", ownerEmail: emails.owner, custom: ASK, ...DANA });
    localQuery(`update public.contacts c set email = 'dana.whitfield@example.com', phone = '+14075550186' from public.opportunities o where o.id = ${deal} and c.id = o.contact_id returning c.id`);
    const [harbor, other] = [lenderIds.active, lenderIds.third].map(
      (lender) =>
        localQuery<{ id: number }>(
          `insert into public.submissions (client_id, opportunity_id, lender_id, product, authorization_ids, status, submitted_at) values (${clientId}, ${deal}, ${lender}, 'Merchant cash advance', '{}', 'stips_requested', now() - interval '2 days') returning id`,
        )[0]!.id,
    );
    // fix round 1 (EN745, M2): Third Lender asks for a voided check too. Fix round 2 (EN747, N1): one item, ONE request on the link, so the
    // client sees one card, the email counts it once and one upload stops it. Task F1-8 (C474): both conditions go in the press; the second
    // shares the first's request, so both are marked asked
    const stips = localQuery<{ id: number }>(
      `insert into public.submission_stips (client_id, submission_id, title, item_key, status) values
         (${clientId}, ${harbor}, 'A voided business check', 'voided_check', 'requested'),
         (${clientId}, ${harbor}, 'A letter from your landlord', 'landlord_letter', 'requested'),
         (${clientId}, ${other}, 'Letter explaining the March dip', null, 'requested'),
         (${clientId}, ${other}, 'A voided business check', 'voided_check', 'requested') returning id`,
    ).map((s) => s.id);
    await open("owner", deal);
    const missing = page.getByRole("region", { name: /^Missing · / });
    await expect(missing.getByRole("button", { name: /^Ask Dana: / })).toHaveCount(0); // no Ask per condition
    // fix round 1 (EN745, I1): nor in Lenders, under each submission: the list says where asking happens
    await openPhase(page, "Lenders");
    await expect(page.locator("button", { hasText: "Ask the client" })).toHaveCount(0);
    await expect(phase(page, "Lenders").getByText("Ask Dana for these from Missing, at the top of the page", { exact: false }).first()).toBeAttached();
    await missing.getByRole("button", { name: "Ask Dana for these 3 lender items" }).click();
    const dialog = page.getByRole("dialog", { name: "Ask Dana for these 3 lender items" });
    await expect(dialog).toContainText("needs 3 more items"); // as the email counts: the voided check once
    const asked = dialog.getByRole("list", { name: "The items asked" }).getByRole("listitem");
    await expect(asked).toHaveCount(3);
    for (const title of ["A voided business check", "A letter from your landlord", "Letter explaining the March dip"]) await expect(dialog.getByRole("list", { name: "The items asked" })).toContainText(title);
    expect(claimProblems(await dialog.innerText())).toEqual([]);
    await axe(page);
    mkdirSync(SHOTS_10, { recursive: true });
    await page.screenshot({ path: `${SHOTS_10}/deal-conditions-one-press-1440.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
    await dialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(missing.getByRole("status")).toContainText("Sent for 3 items. The email goes within the minute");
    // one link holding the three, one card each (the voided check once), one approval: four messages (now and day 1, 3, 7) on that link,
    // each counting the three
    expect(
      localQuery(
        `select q.item_key, count(*)::int as n from public.document_requests q join public.document_links l on l.id = q.link_id where l.opportunity_id = ${deal} and q.stip_id = any ('{${stips.join(",")}}') group by q.item_key order by q.item_key`,
      ),
    ).toEqual([
      { item_key: "landlord_letter", n: 1 },
      { item_key: "other", n: 1 },
      { item_key: "voided_check", n: 1 },
    ]);
    expect(
      localQuery(
        `select count(*)::int as n, count(distinct link_id)::int as links, min(cardinality(item_keys))::int as keys, min(approval) as approval from public.client_messages where opportunity_id = ${deal} and template = 'stip_requested' and status = 'queued'`,
      ),
    ).toEqual([{ n: 4, links: 1, keys: 3, approval: "person" }]);
    // C474: the other lender's voided check is asked too, sharing the one request on the link
    expect(
      localQuery(`select status, count(*)::int as n from public.submission_stips where id = any ('{${stips.join(",")}}') group by status order by status`),
    ).toEqual([{ status: "asked_of_client", n: 4 }]);
    expect(
      localQuery(
        `select count(*)::int as n from public.submission_stips s join public.document_requests q on q.id = s.shared_request_id where s.id = ${stips[3]} and q.stip_id = ${stips[0]}`,
      ),
    ).toEqual([{ n: 1 }]);
    await expect(missing.getByRole("button", { name: /^Remind: / })).toHaveCount(3); // each asked on the link now
    await expect(missing.getByRole("list", { name: "Missing items" }).getByRole("listitem").filter({ hasText: "A voided business check" })).toHaveCount(1);
    // N4: no press left for that condition, so Lenders no longer points to one
    await expect(phase(page, "Lenders").getByText("Letter explaining the March dip").first()).toBeAttached();
    await expect(phase(page, "Lenders").getByText("Ask Dana for these from Missing", { exact: false })).toHaveCount(0);
    await open("owner", deal, 390);
    await noSideways(page);
    await axe(page);
    await page.screenshot({ path: `${SHOTS_10}/deal-conditions-asked-390.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });

    // EN729: the contact line reads Do not disturb from F1-1's loader: texts agreed, then switched off for this contact
    const own = `select o.client_id, o.contact_id from public.opportunities o where o.id = ${deal}`;
    localQuery(`insert into public.consents (client_id, contact_id, channel, purpose, status, source, captured_at) select client_id, contact_id, 'sms', 'transactional', 'granted', 'form', now() from (${own}) o returning id`);
    await open("owner", deal);
    await expect(page.getByText(/^Status updates may also go by text: Dana agreed on /).last()).toBeVisible(); // the file so far (phase 1, folded, says it too)
    localQuery(`insert into public.contact_dnd (client_id, contact_id, channel, source) select client_id, contact_id, 'sms', 'manual' from (${own}) o returning id`);
    await open("owner", deal);
    await expect(page.getByText("Funding updates go by email or a call. Dana has not agreed to texts.").last()).toBeVisible();
    await expect(page.getByText(/^Status updates may also go by text/)).toHaveCount(0);
  });

  // Task F1-11 (C480, lane 2's part; F1-8's review M3), as F2-J fix round 1 (EN944, 1) left it: on a co-owner deal Dana's own photo ID is in,
  // and Sam's is asked on his own link (owner_link_ask's "Your photo ID"), so the photo ID reads asked of Sam, with no Remind of Dana's;
  // the lender's photo ID condition, still Requested, is Dana's, and the band's lenders' press asks it (F1-2h keeps base items and
  // conditions as separate requests). Task F1-11 part B (C480's rest, F1-2j's review M2; F1-11's review M1): the card says the lender's item
  // is not asked yet; after the press, Remind previews and queues the stip email naming the condition
  test("C480: a lender's photo ID condition, while the co-owner's own ID waits on his link, is asked from the band", async () => {
    const deal = await seedDeal(clientId, { name: "Brightline co-owned", stageKey: "decisions_in", pipelineKey: "business_funding", ownerEmail: emails.owner, custom: ASK, ...DANA });
    const own = `from public.opportunities o join public.contacts c on c.id = o.contact_id where o.id = ${deal}`;
    localQuery(`update public.contacts c set email = 'dana.whitfield@example.com', phone = '+14075550186' from public.opportunities o where o.id = ${deal} and c.id = o.contact_id returning c.id`);
    // the co-owner, as step 2 records one: another contact of the business with a share
    const [sam] = localQuery<{ id: number }>(
      `insert into public.contacts (client_id, first_name, last_name, email, company_id, custom) select c.client_id, 'Sam', 'Partner', 'sam.partner@example.com', c.company_id, '{"ownership_percent": 40}'::jsonb ${own} returning id`,
    );
    // Dana's photo ID accepted on her link; Sam's own link, as owner_link_ask makes it: his photo ID and his signature
    const [link, samLink] = localQuery<{ id: number }>(
      `insert into public.document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, issued_at)
       select o.client_id, v.contact, o.id, sha256(convert_to('${deal}-co-owned-' || v.contact, 'UTF8')), now() + interval '14 days', now()
       from public.opportunities o cross join (values (1, (select contact_id from public.opportunities where id = ${deal})), (2, ${sam!.id})) v (n, contact)
       where o.id = ${deal} order by v.n returning id`,
    );
    localQuery(
      `insert into public.document_requests (client_id, link_id, kind, position, title, class, item_key, scope, status) values
        (${clientId}, ${link!.id}, 'document', 1, 'Your photo ID', 'identity', 'owner_id', '{}', 'accepted'),
        (${clientId}, ${samLink!.id}, 'document', 1, 'Your photo ID', 'identity', 'owner_id', '{}', 'needed'),
        (${clientId}, ${samLink!.id}, 'application', 2, 'Review and sign your application', null, null, '{}', 'needed') returning id`,
    );
    // Sam's link handed out, as the owner's email does it (a token row): F2-K (C585 (1)), a link nobody was handed asks nothing yet
    localQuery(
      `insert into private.document_link_tokens (client_id, link_id, token_hash, expires_at, reason)
       values (${clientId}, ${samLink!.id}, sha256(convert_to('${deal}-co-owned-sam-token', 'UTF8')), now() + interval '14 days', 'email') returning id`,
    );
    const [submission] = localQuery<{ id: number }>(
      `insert into public.submissions (client_id, opportunity_id, lender_id, product, authorization_ids, status, submitted_at) values (${clientId}, ${deal}, ${lenderIds.active}, 'Merchant cash advance', '{}', 'stips_requested', now() - interval '2 days') returning id`,
    );
    const [stip] = localQuery<{ id: number }>(
      `insert into public.submission_stips (client_id, submission_id, title, item_key, status) values (${clientId}, ${submission!.id}, 'A photo ID', 'owner_id', 'requested') returning id`,
    );
    const page = await open("owner", deal);
    const missing = page.getByRole("region", { name: /^Missing · / });
    const card = missing.getByRole("list", { name: "Missing items" }).getByRole("listitem").filter({ hasText: "A photo ID for each owner" });
    await expect(card).toContainText("Asked of Sam on their own link");
    await expect(card).toContainText(" · for the application · not asked yet for Example Capital (Demo)"); // M1
    await expect(card.getByRole("button", { name: /^Remind: / })).toHaveCount(0); // Sam's own ID is never Dana's to be reminded of
    await shot11(page, "deal-condition-behind-request-1440");
    const queued = (template: string) =>
      localQuery<{ n: number }>(`select count(*)::int as n from public.client_messages where opportunity_id = ${deal} and template = '${template}' and status = 'queued'`)[0]!.n;
    const remind = async (subject: string) => {
      await card.getByRole("button", { name: /^Remind: / }).click();
      const sendDialog = page.getByRole("dialog", { name: "Remind Dana: A photo ID for each owner" });
      await expect(sendDialog).toContainText(`Subject${subject}`);
      expect(claimProblems(await sendDialog.innerText())).toEqual([]);
      await sendDialog.getByRole("button", { name: "Send", exact: true }).click();
      await expect(sendDialog).toBeHidden();
      await expect(missing.getByRole("status")).toContainText("Sent for A photo ID for each owner");
    };
    await missing.getByRole("button", { name: "Ask Dana for a photo ID for each owner" }).click();
    const dialog = page.getByRole("dialog", { name: "Ask Dana for a photo ID for each owner" });
    // fix round 1 (EN771, B1): the press lists the condition by its own title, as stip_ask_client writes its request and the email says it
    await expect(dialog.getByRole("list", { name: "The items asked" }).getByRole("listitem")).toHaveText(["A photo ID"]);
    await expect(dialog).toContainText(`Subject${CLIENT} needs one more item: A photo ID`);
    expect(claimProblems(await dialog.innerText())).toEqual([]);
    await axe(page);
    await shot11(page, "deal-condition-ask-1440");
    await dialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(missing.getByRole("status")).toContainText("Sent for ");
    // the condition reached the client: asked of the client, on one open link, with one approval's email chain
    expect(localQuery(`select status from public.submission_stips where id = ${stip!.id}`)).toEqual([{ status: "asked_of_client" }]);
    expect(
      localQuery(
        `select count(*)::int as n, count(distinct link_id)::int as links, min(approval) as approval from public.client_messages where opportunity_id = ${deal} and template = 'stip_requested' and status = 'queued'`,
      ),
    ).toEqual([{ n: 4, links: 1, approval: "person" }]);
    await expect(missing.getByRole("button", { name: "Ask Dana for a photo ID for each owner" })).toHaveCount(0); // nothing left to ask
    await expect(card.getByRole("button", { name: /^Remind: / })).toBeVisible();
    // M1: the condition is on the link now, so the card names the lender as asked; C480's rest: Remind is the stip email, naming it
    await expect(card).toContainText(" · for the application and Example Capital (Demo)");
    await expect(card).not.toContainText("not asked yet");
    await remind(`${CLIENT} needs one more item: A photo ID`);
    expect([queued("documents_missing"), queued("stip_requested")]).toEqual([0, 8]);
  });

  // Fix round 1 (EN771, B2): a lender's title-only items on two open links (each press makes a link). The approval sends on the newest open
  // link that asks the key and names that link's items only, so Remind on the older link's card previews the newer link's item: the dialog
  // shows what goes (C485, lane 1, lets the approval name its link later)
  test("B2: Remind on a title-only item previews the newest open link's items, the one link the email reads", async () => {
    const deal = await seedDeal(clientId, { name: "Brightline two links", stageKey: "decisions_in", pipelineKey: "business_funding", ownerEmail: emails.owner, custom: ASK, ...DANA });
    const own = `from public.opportunities o where o.id = ${deal}`;
    localQuery(`update public.contacts c set email = 'dana.whitfield@example.com' from public.opportunities o where o.id = ${deal} and c.id = o.contact_id returning c.id`);
    const [submission] = localQuery<{ id: number }>(
      `insert into public.submissions (client_id, opportunity_id, lender_id, product, authorization_ids, status, submitted_at) values (${clientId}, ${deal}, ${lenderIds.active}, 'Merchant cash advance', '{}', 'stips_requested', now() - interval '3 days') returning id`,
    );
    const [lease, letter] = localQuery<{ id: number }>(
      `insert into public.submission_stips (client_id, submission_id, title, item_key, status) values
         (${clientId}, ${submission!.id}, 'Lease for the shop', null, 'asked_of_client'), (${clientId}, ${submission!.id}, 'Letter on the March dip', null, 'asked_of_client') returning id`,
    );
    const link = (name: string, made: string) =>
      localQuery<{ id: number }>(
        `insert into public.document_links (client_id, contact_id, opportunity_id, token_hash, expires_at, issued_at, created_at) select o.client_id, o.contact_id, o.id, sha256(convert_to('${deal}-${name}', 'UTF8')), now() + interval '14 days', ${made}, ${made} ${own} returning id`,
      )[0]!.id;
    const [older, newer] = [link("older", "now() - interval '2 days'"), link("newer", "now() - interval '1 day'")];
    localQuery(
      `insert into public.document_requests (client_id, link_id, kind, position, title, class, item_key, stip_id, status) values
         (${clientId}, ${older}, 'stip', 1, 'Lease for the shop', 'business_document', 'other', ${lease!.id}, 'needed'),
         (${clientId}, ${newer}, 'stip', 1, 'Letter on the March dip', 'business_document', 'other', ${letter!.id}, 'needed') returning id`,
    );
    const page = await open("owner", deal);
    const missing = page.getByRole("region", { name: /^Missing · / });
    const card = missing.getByRole("list", { name: "Missing items" }).getByRole("listitem").filter({ hasText: "Lease for the shop" });
    await card.getByRole("button", { name: /^Remind: / }).click();
    const dialog = page.getByRole("dialog", { name: "Remind Dana: Lease for the shop" });
    await expect(dialog).toContainText(`Subject${CLIENT} needs one more item: Letter on the March dip`);
    await expect(dialog).toContainText("The email lists every open item from the lender on the link.");
    expect(claimProblems(await dialog.innerText())).toEqual([]);
    await axe(page);
    await shot11(page, "fix-1-remind-newest-link-1440");
    await dialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(dialog).toBeHidden();
    // the approval chose the newer link, as previewed
    expect(
      localQuery(`select count(*)::int as n, min(link_id) as link from public.client_messages where opportunity_id = ${deal} and template = 'stip_requested' and status = 'queued'`),
    ).toEqual([{ n: 4, link: newer }]);
  });

  // F1-6b (C412): Apply, not signed: the headline's action opens the Apply phase. F2-H (Must fix 1): Send the application there sends the
  // applicant's link (application_ready, the Send dialog); the e-sign stays in the header's panel
  test("Apply: Send the application, from the headline to the Apply phase's Send dialog", async () => {
    const page = await open("owner", deals.apply);
    await expect(page.getByRole("heading", { level: 2, name: "Application started. Dana signs next." })).toBeVisible();
    // UI-1 (EN858): one vocabulary: the header says the phase first and the stage as its detail, the move names where the deal goes in
    // the same words, and no stage bar sits under the header (the route shows the progress)
    await expect(page.getByText(/^Apply · New Application, day \d+ · Business funding · /)).toBeVisible();
    await expect(page.getByRole("button", { name: "Move to Pre-qualified", exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "Where this deal is" })).toHaveCount(0);
    const send = page.getByRole("region", { name: "Application started. Dana signs next." }).getByRole("link", { name: "Send the application", exact: true });
    await expect(send).toHaveAttribute("href", "#phase-apply");
    await send.click();
    const application = page.locator("#phase-apply").getByRole("region", { name: "The application" });
    await expect(application).toContainText("Not sent to sign yet.");
    await application.getByRole("button", { name: "Send the application", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Send Dana the application" });
    await expect(dialog).toContainText("Dana Whitfield · dana.whitfield@example.com");
    await expect(dialog).toContainText(`Your application with ${CLIENT} is ready to sign`);
    expect(claimProblems(await dialog.innerText())).toEqual([]);
    await axe(page);
    await shot(page, "apply-send-1440");
    await dialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(application.getByRole("status").filter({ hasText: "Sent to Dana. The email goes within the minute." })).toBeVisible({ timeout: 30_000 });
    // the applicant's link, as the online application makes one, and the email queued on it
    expect(
      localQuery<{ template: string; asks: boolean; issued: boolean }>(
        `select m.template, exists (select 1 from public.document_requests r where r.link_id = l.id and r.kind = 'application') as asks, l.issued_at is not null as issued
         from public.client_messages m join public.document_links l on l.id = m.link_id where m.opportunity_id = ${deals.apply}`,
      ),
    ).toEqual([{ template: "application_ready", asks: true, issued: true }]);
    // fix round 1 (EN933, 2): the panel and the headline say it was emailed, and Send again; (1) the link's items are not asked until its
    // token is handed out (the email's own, a minute later): they point at the application's link in Apply
    const emailed = `Emailed ${dayWords(today)}, waiting for Dana.`;
    await open("owner", deals.apply);
    await expect(page.getByRole("heading", { level: 2, name: `Application emailed ${dayWords(today)}. Dana signs next.` })).toBeVisible();
    await openPhase(page, "Apply");
    await expect(application).toContainText(emailed);
    await expect(application.getByRole("button", { name: "Send again", exact: true })).toBeVisible();
    const missing = page.getByRole("list", { name: "Missing items" }).getByRole("listitem");
    const statements = missing.filter({ hasText: "Business bank statements" });
    await expect(statements).toContainText("Not asked yet · the application's link in Apply asks for them");
    await expect(statements.getByRole("link", { name: "the application's link in Apply" })).toHaveAttribute("href", "#phase-apply");
    await expect(statements.getByRole("button")).toHaveCount(0); // no second link beside the application's
    const [made] = localQuery<{ id: number }>(`select l.id from public.document_links l where l.opportunity_id = ${deals.apply}`);
    await linkToken(clientId, made!.id); // the email went: its token is in Dana's hands
    await open("owner", deals.apply);
    await expect(statements).toContainText(`Asked on Dana's link ${dayWords(today)}`);
    // the e-sign stays in the header's panel, under ⋮
    await menuAction(page, /^More actions for /, "Send the application to sign");
    const panel = await headerPanel(page, "Send the application to sign");
    await expect(panel).toContainText(emailed);
    await expect(panel.getByRole("button", { name: "Send the application to sign" })).toBeVisible();
    await noSideways(page);
    await axe(page);
    await shot(page, "apply-1440");
    await open("owner", deals.apply, 390);
    await openPhase(page, "Apply");
    await noSideways(page);
    await axe(page);
    await shot(page, "apply-390");
  });

  // C433, C428, C429: the signing request is the record; a staff-emailed one a portal sign left live shows with Void; no Replace on it
  test("Signed: the application's signing request is the record; the emailed one left live shows with Void, and has no Replace", async () => {
    const page = await open("owner", deals.signed);
    expect(await states(page)).toEqual(["done", "current", "not yet", "not yet", "not yet", "not yet"]); // signed: Apply proved, Documents next
    // fix round 1 (EN860, I1): the header leads with the phase the route marks Now; the stage is behind it, and the move names its phase
    await expect(page.getByText(/^Documents · stage still New Application, day \d+ · Business funding · /)).toBeVisible();
    // F2-J (ruling EN941, 5): the move goes where the headline's step is, so the stage catches up with the route
    await expect(page.getByRole("button", { name: "Move to Docs Needed", exact: true })).toBeVisible();
    const apply = await openPhase(page, "Apply");
    const application = apply.getByRole("region", { name: "The application" });
    await expect(application).toContainText(`Dana signed the application on ${dayWords(localDate(new Date(signedAt), "America/Chicago"))}.`);
    await expect(application).toContainText("still waits for a signature and reminds Dana every 3 days");
    await expect(application.getByRole("button", { name: "Void" })).toBeVisible();
    await expect(application.getByRole("link", { name: "Sign again" })).toHaveAttribute("href", "#panel-application");
    await shot(page, "signed-1440");

    await page.goto(`/clients/${clientId}/documents/${review.live}`);
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Application for business funding");
    await expect(page.getByRole("button", { name: /^Replace signer/ })).toHaveCount(0); // the database refuses it (SG020)
  });

  test("Lost: the route greys out with no current stop, and the headline says why it closed", async () => {
    const page = await open("owner", deals.lost);
    await expect(page.getByRole("heading", { level: 2, name: "Closed: Changed Mind." })).toBeVisible();
    const route = page.getByRole("list", { name: "The file's route: closed" });
    await expect(route.locator('li[aria-current="step"]')).toHaveCount(0);
    expect(await states(page)).toEqual(Array(6).fill("closed"));
    // UI-1 (EN858): a lost stage is in no phase, so the header names the stage alone; no stage bar (QF-2's rail stays on other deals)
    await expect(page.getByText(/^Changed Mind, day \d+ · Business funding · /)).toBeVisible();
    await expect(page.getByRole("region", { name: "Where this deal is" })).toHaveCount(0);
    // F2-M (EN956 2): the sixth phase reads Funded, a stop the file did not reach; only an open, unfunded file reads Closing
    await expect(route.getByRole("listitem").last()).toContainText("Funded");
    await expect(phase(page, "Funded")).toHaveAccessibleName("Phase 6 of 6, Funded, closed"); // its area and its title
    await expect(phase(page, "Closing")).toHaveCount(0);
    for (const area of ["Apply", "Documents", "Review", "Lenders", "Offers", "Funded"])
      await expect(phase(page, area).getByRole("button", { name: `Open ${area}` })).toHaveAttribute("aria-expanded", "false");
    await expect(phase(page, "Funded")).toContainText("Closed before funding.");
    // a folded phase opens with its button
    const lenders = await openPhase(page, "Lenders");
    await expect(lenders.getByRole("list", { name: "Lenders you have joined" })).toBeVisible();
    await noSideways(page);
    await axe(page);
    await shot(page, "lost-1440");
    await open("owner", deals.lost, 390);
    await noSideways(page);
    await axe(page);
    await shot(page, "lost-390");
  });

  // EN904: a client without the lender hub sends no client email (the approval needs the hub), so Ask Dana asks the fee agreement and shows
  // its link once, with Copy link and the message to send from your own email or phone, filled from fee_agreement_ready
  test("EN904: without the lender hub, Ask Dana shows the fee agreement's link once with the message to send", async () => {
    await deleteClientsNamed(NO_HUB);
    const noHub = await createPackClient(people.owner, NO_HUB, "funding");
    await putOnPlan(noHub, { plan_key: null, internal: false }); // the core only: no lender hub
    const deal = await seedDeal(noHub, { name: "Brightline, no hub", stageKey: "docs_needed", pipelineKey: "business_funding", ownerEmail: emails.owner, custom: ASK, ...DANA });
    localQuery(`update public.contacts c set email = 'dana.whitfield@example.com' from public.opportunities o where o.id = ${deal} and c.id = o.contact_id returning c.id`);
    const page = pages.owner!;
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/clients/${noHub}/opportunities/${deal}`);
      await hydrated(page);
      const band = page.getByRole("region", { name: /^Missing · / });
      const agreement = band.getByRole("list", { name: "Missing items" }).getByRole("listitem").filter({ hasText: "Fee agreement" });
      await expect(agreement).toContainText("Not signed yet");
      await expect(band.getByRole("button", { name: /^Ask Dana for / })).toHaveCount(0); // the documents press needs the hub
      if (width === 390) {
        await noSideways(page);
        await axe(page);
        continue;
      }
      await agreement.getByRole("button", { name: "Ask Dana to sign the fee agreement" }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0); // no Send dialog
      await expect(band.getByRole("button", { name: "Copy link" })).toBeVisible();
      const url = await band.getByLabel("Document link").inputValue();
      expect(url).toMatch(/\/d\/[A-Za-z0-9_-]{43}$/);
      await expect(band.getByLabel("Message to send from your own email or phone")).toHaveValue(
        `Hi Dana, please read and sign ${NO_HUB}'s fee agreement for your funding file here: ${url}`,
      );
      expect(
        localQuery<{ n: number }>(
          `select count(*)::int as n from public.document_requests r join public.document_links l on l.id = r.link_id where l.opportunity_id = ${deal} and r.authorization_kind = 'fee_terms' and r.status = 'needed'`,
        )[0]!.n,
      ).toBe(1);
      await axe(page);
      await shot11(page, "en904-no-hub-copy-1440");
    }
  });

  // Task F2-C2 (funding F-2 spec §6.3, §6.4): the Apply phase lists each owner with 20% or more and where their signature stands, one button
  // each; an owner with no email says so with Edit contact; one under 20% is listed only. Missing names the owners who have not signed.
  // Ask Luis opens the Send dialog with owner_sign_ready to him, and Send asks him on his own link and queues the email.
  test("F2-C2: Apply lists each 20%+ owner with one Ask each; Ask Luis sends owner_sign_ready to him; Missing names him", async () => {
    test.setTimeout(150_000);
    const deal = await seedDeal(clientId, { name: "Brightline owners", stageKey: "new_application", pipelineKey: "business_funding", ownerEmail: emails.owner, custom: ASK, ...DANA });
    const [dana] = localQuery<{ id: number; company_id: number }>(
      `update public.contacts c set custom = '{"ownership_percent": 60}', email = 'dana.owners@example.com' from public.opportunities o where o.id = ${deal} and c.id = o.contact_id returning c.id, c.company_id`,
    );
    const others = localQuery<{ id: number; first_name: string }>(
      `insert into public.contacts (client_id, first_name, last_name, email, company_id, custom) values
         (${clientId}, 'Luis', 'Ortiz', 'luis.ortiz.owners@example.com', ${dana!.company_id}, '{"ownership_percent": 40}'),
         (${clientId}, 'Bo', 'Reyes', null, ${dana!.company_id}, '{"ownership_percent": 25}'),
         (${clientId}, 'Ana', 'Cole', 'ana.cole.owners@example.com', ${dana!.company_id}, '{"ownership_percent": 10}') returning id, first_name`,
    );
    const luis = others.find((k) => k.first_name === "Luis")!.id;
    const have = localQuery<{ kind: string }>(`select distinct kind from public.authorization_texts where client_id = ${clientId} and kind in ('data_sharing', 'credit_pull')`).map((t) => t.kind);
    const texts = Object.fromEntries(Object.entries({ data_sharing: SUBMISSION_TEXTS.data_sharing, credit_pull: SUBMISSION_TEXTS.credit_pull }).filter(([kind]) => !have.includes(kind)));
    if (Object.keys(texts).length > 0) await publishAuthorizationTexts(clientId, texts);

    const page = await open("owner", deal);
    const apply = await openPhase(page, "Apply");
    const owners = apply.getByRole("region", { name: "Owners who sign" });
    await expect(owners.getByRole("listitem")).toHaveText([
      "Dana Whitfield · 60% · not signed yet",
      /^Luis Ortiz · 40% · not asked yet/,
      /^Bo Reyes · 25% · Add Bo's email to ask them\.Edit contact$/,
    ]);
    await expect(owners.getByRole("link", { name: "Edit contact" })).toHaveAttribute("href", `/clients/${clientId}/contacts/${others.find((k) => k.first_name === "Bo")!.id}`);
    await expect(owners).toContainText("Owners with less than 20% are listed only.");
    const card = page.getByRole("list", { name: "Missing items" }).getByRole("listitem").filter({ hasText: "Signature from each owner with 20% or more" });
    await expect(card).toContainText("Luis Ortiz and Bo Reyes have not signed the application");
    // EN908 (M4): each owner's row says only who and where it stands, the card's sentence once
    await expect(card.getByRole("list", { name: "Owners who have not signed" }).getByRole("listitem").first()).toContainText("Luis Ortiz · not asked yet");
    await expect(card.getByText("has not signed the application")).toHaveCount(0);
    await expect(card.getByRole("button", { name: "Ask Luis to add their details and sign" })).toBeVisible();
    expect(claimProblems(await owners.innerText())).toEqual([]);
    await noSideways(page);
    await axe(page);
    await shot11(page, "f2-c2-apply-owners-1440");

    // Ask Luis: the email exactly as it goes, to him; Send asks him on his own link and queues it (the send gate sends it)
    await owners.getByRole("button", { name: "Ask Luis to add their details and sign" }).click();
    const dialog = page.getByRole("dialog", { name: "Ask Luis to sign the application" });
    await expect(dialog).toContainText("Luis Ortiz · luis.ortiz.owners@example.com");
    await expect(dialog).toContainText("Please add your details and sign");
    await expect(dialog).toContainText(`Hi Luis, you are listed as an owner on a business funding application with ${CLIENT}. Please add your details and sign here: [your link]`);
    await axe(page);
    await dialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(owners.getByRole("status").filter({ hasText: "Sent to Luis. The email goes within the minute." })).toBeVisible({ timeout: 30_000 });
    expect(
      localQuery<{ template: string; to_luis: boolean; his_link: boolean }>(
        `select m.template, m.contact_id = ${luis} as to_luis, l.contact_id = ${luis} as his_link from public.client_messages m join public.document_links l on l.id = m.link_id where m.opportunity_id = ${deal}`,
      ),
    ).toEqual([{ template: "owner_sign_ready", to_luis: true, his_link: true }]);
    expect(localQuery(`select 1 from public.document_requests r join public.document_links l on l.id = r.link_id where l.contact_id = ${luis} and r.authorization_kind = 'fee_terms'`)).toEqual([]);
    await expect(owners.getByRole("listitem").nth(1)).toContainText(`Luis Ortiz · 40% · asked ${dayWords(localDate(new Date(), "America/Chicago"))}`);

    // F2-H (Should fix 2): Add an owner, as a phone file needs: a contact of the deal's company with the share, then Ask Mia works on it
    await owners.getByText("Add an owner", { exact: true }).click();
    await owners.getByRole("button", { name: "Add the owner" }).click();
    await expect(owners.getByLabel("First name")).toHaveAccessibleDescription("Enter the owner's first name");
    await owners.getByLabel("First name").fill("Mia");
    await owners.getByLabel("Last name").fill("Lane");
    await owners.getByLabel("Email").fill("mia.lane.owners@example.com");
    await owners.getByLabel("Ownership (%)").fill("30");
    await axe(page);
    await owners.getByRole("button", { name: "Add the owner" }).click();
    await expect(owners.getByRole("status").filter({ hasText: "Added Mia. Ask Mia from the list above." })).toBeVisible({ timeout: 30_000 });
    await expect(owners.getByRole("listitem").filter({ hasText: "Mia Lane · 30% · not asked yet" })).toBeVisible();
    await expect(owners.getByRole("button", { name: "Ask Mia to add their details and sign" })).toBeVisible();
    expect(localQuery(`select custom -> 'ownership_percent' as share from public.contacts where email = 'mia.lane.owners@example.com' and company_id = ${dana!.company_id}`)).toEqual([{ share: 30 }]);

    await open("owner", deal, 390);
    await openPhase(page, "Apply");
    await page.getByRole("region", { name: "Owners who sign" }).getByText("Add an owner", { exact: true }).click();
    await noSideways(page);
    await axe(page);
    await shot11(page, "f2-c2-apply-owners-390");
  });
});
