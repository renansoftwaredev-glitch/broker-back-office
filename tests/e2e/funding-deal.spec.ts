import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { claimProblems } from "../../src/lib/funding/claims";
import { MONEY_WORDS } from "../../src/lib/funding/money";
import { dayWords } from "../../src/lib/format";
import { localDate } from "../../src/lib/time";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa, openPhase, phase } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, seedDeal, seedFundedDeal, seedFundingLenders, seedSubmissionLenders, signedUp } from "./users";

// The funding deal page as a route, look C (F1-6a, spec §17.0, §17.1, §17.7), on today's data. This spec's own owner (every power, money
// too) and a staff member assigned to the client without the money grant, each with a TOTP factor of their own and signed in once in a
// context of their own, read the deals of one funding client: one in Documents, one in Offers, one Funded, one Lost, and (fix round 1,
// EN654) one moved to Matching with nothing on record (its passed stops) and one whose offer waits on items (the headline's link). Everything is
// seeded as the superuser or the service role (no authorization is given, so nothing holds the client from being deleted). Screenshots at
// 1440 and 390 px go to the ledger's design record (never staged).
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/f1-6a";
const CLIENT = "E2E Funding Deal Route";
const emails = { owner: "e2e-route-owner@example.com", staff: "e2e-route-staff@example.com" };
const people: Record<keyof typeof emails, Credentials> = {} as Record<keyof typeof emails, Credentials>;
const pages: Partial<Record<keyof typeof emails, Page>> = {};
let clientId = 0;
const deals = { documents: 0, offers: 0, funded: 0, lost: 0, passed: 0, waiting: 0 };
let today = "";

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
    const { active } = await seedFundingLenders(clientId);
    const { third } = await seedSubmissionLenders(clientId);
    const contact = (id: number) =>
      localQuery(`update public.contacts c set email = 'dana.whitfield@example.com', phone = '+14075550186' from public.opportunities o where o.id = ${id} and c.id = o.contact_id returning c.id`);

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
        (${clientId}, ${link!.id}, 'document', 3, 'Voided business check', 'business_document', '{}', 'needed') returning id`,
    );

    // Offers: Example Capital's offer on Dana's link; Third Lender's recorded, waiting on two items asked of Dana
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
      `insert into public.offers (client_id, opportunity_id, submission_id, amount_cents, net_disbursed_cents, total_repayment_cents, payment_cents, payment_frequency, term_months, rate_text, holdback_text, expires_on, published_at) values
        (${clientId}, ${deals.offers}, ${harbor}, 6000000, 5880000, 7920000, 56571, 'each business day', 7, '1.32 factor', 'None, fixed payment', current_date + 6, now() - interval '1 day'),
        (${clientId}, ${deals.offers}, ${bayview}, 6500000, 5497500, 8970000, null, '10% of deposits', null, '1.38 factor', '10% of deposits', current_date + 8, null) returning id`,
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

    for (const who of ["owner", "staff"] as const) {
      pages[who] = await (await browser.newContext()).newPage();
      await loginWithMfa(pages[who]!, people[who]);
    }
  });
  test.afterAll(async () => {
    for (const page of Object.values(pages)) await page?.context().close();
    await deleteClientsNamed(CLIENT);
    for (const email of Object.values(emails)) await deleteUserByEmail(email);
  });

  test("Documents: the current phase is open, the one behind folds to a line with Open, the ones ahead say when they open", async () => {
    const page = await open("owner", deals.documents);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(DANA.company);
    await expect(page.getByRole("heading", { level: 2, name: "1 document to go. Dana uploads next." })).toBeVisible();
    await expect(page.getByRole("region", { name: "1 document to go. Dana uploads next." })).toContainText(`${DANA.company} asked for $60,000.`);
    await expect(page.getByRole("link", { name: "Open documents" })).toHaveAttribute("href", "#phase-documents");
    // the route: an ordered list, each stop's state named (§17.7)
    const route = page.getByRole("list", { name: "The file's route, phase 2 of 6" });
    await expect(route.getByRole("listitem")).toHaveCount(6);
    await expect(route.locator('li[aria-current="step"]')).toContainText("Documents");
    expect(await states(page)).toEqual(["passed", "current", "not yet", "not yet", "not yet", "not yet"]); // nothing signed: passed, not ticked

    const documents = phase(page, "Documents");
    await expect(documents.getByRole("button", { name: /^(Open|Fold) Documents$/ })).toHaveCount(0); // the current phase is always open
    await expect(documents).toContainText("1 of 3 accepted");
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
    await expect(phase(page, "Funded")).toContainText("Opens when Dana picks an offer");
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
    await expect(harbor).toContainText("Net to client$58,800");
    await expect(harbor).toContainText("Total cost (computed)$20,400");
    await expect(harbor).toContainText("Not stated by the lender: fees,"); // one line for what the lender leaves out (EN654 (i))
    const bayview = offers.getByRole("article", { name: "Offer from Third Lender (Demo)" });
    await expect(bayview).toContainText("Not shown to the client yet");
    await expect(bayview.locator("summary", { hasText: "Publish to the client" })).toHaveCount(1); // today's publish, on its card
    await expect(offers.locator("summary", { hasText: "Record an offer: Third Lender (Demo)" })).toHaveCount(1);
    expect(claimProblems(await page.getByRole("main").innerText())).toEqual([]);
    await noSideways(page);
    await axe(page);
    await shot(page, "offers-1440");

    await open("owner", deals.offers, 390);
    await noSideways(page);
    await axe(page);
    await shot(page, "offers-390");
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

  test("Funded, with the money grant: the fee to invoice is the next step, and the money rows show", async () => {
    const page = await open("owner", deals.funded);
    const funded = `Funded ${dayWords(today)}.`;
    await expect(page.getByRole("heading", { level: 2, name: `${funded} Invoice the fee next.` })).toBeVisible();
    await expect(page.getByRole("link", { name: "Invoice this fee" })).toHaveAttribute("href", "#phase-funded");
    expect(await states(page)).toEqual(["passed", "passed", "passed", "passed", "passed", "done"]); // a direct deal: only Funded on record
    const money = phase(page, "Funded").getByRole("region", { name: MONEY_WORDS.section });
    await expect(money).toContainText("StatusTo invoice");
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
    await expect(page.getByRole("link", { name: "Invoice this fee" })).toHaveCount(0);
    await expect(page.getByRole("region", { name: MONEY_WORDS.section })).toHaveCount(0);
    const payload = await page.content();
    for (const value of ["To invoice", "expected_cents", "base_cents", MONEY_WORDS.invoiceTool]) expect(payload).not.toContain(value);
    await axe(page);
  });

  test("Passed: a deal moved to Matching with nothing on record shows its passed stops, each saying how it was passed", async () => {
    const page = await open("owner", deals.passed);
    expect(await states(page)).toEqual(["passed", "passed", "passed", "current", "not yet", "not yet"]);
    const route = page.getByRole("list", { name: "The file's route, phase 4 of 6" });
    await expect(route).toContainText("Passed without a signed application");
    await expect(route).toContainText("Passed with nothing asked");
    await expect(route.locator('li[aria-current="step"]')).toContainText("Now"); // the current stop in words too (EN654 (b))
    await expect(phase(page, "Documents")).toContainText("Passed with nothing asked");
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

  test("Lost: the route greys out with no current stop, and the headline says why it closed", async () => {
    const page = await open("owner", deals.lost);
    await expect(page.getByRole("heading", { level: 2, name: "Closed: Changed Mind." })).toBeVisible();
    const route = page.getByRole("list", { name: "The file's route: closed" });
    await expect(route.locator('li[aria-current="step"]')).toHaveCount(0);
    expect(await states(page)).toEqual(Array(6).fill("closed"));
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
});
