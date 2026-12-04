import { expect, type Page, test } from "@playwright/test";
import { type MockResendAccount, type ResendMock, startResendMock } from "../integration/mocks/resend";
import { RESEND_MOCK_PORT } from "./app-url";
import { axe, type Credentials, hydrated, loginWithMfa, PAGE_LOAD_MS, PDF, signAndAgree } from "./helpers";
import { clearPartnerSignInTries, createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp, seedEmailSender, superuser } from "./users";

// Broker P1 Task 9 (spec 6.6): the agent's journey end to end. The owner turns on agent signup; an agent asks to join, confirms by email
// and is approved; signs the agreement and the W-9 with their taxpayer ID; sends a file and uploads a bank statement. The owners get the
// new-file email, the business owner gets "Finish your funding application", Funding HQ lists the file. A stip asked of the owner shows on
// the agent's page, who uploads it; a published offer shows its terms and never the lender; funded with the broker's fee paid, the agent
// sees their commission paid. Every new screen passes axe; the agent's screens fit 390 px. Steps that P1 did not add (the owner's own
// application, an offer's entry, Mark funded, a payout) are set in the database, as their own specs drive them on screen.
const ownerEmail = "e2e-agents-owner@example.com";
const CLIENT = "E2E Agents";
const DOMAIN = "e2e-agents.example.test";
const AGENT = "ana@harborline.example.com";
const BUSINESS = "Copperline Bakery LLC";
const DANA = "dana@copperline.example.com";
let owner: Credentials;
let clientId = 0;
let code = "";
let resend: ResendMock;
let account: MockResendAccount;

const sql = (text: string) => {
  try {
    superuser(text);
  } catch (error) {
    throw new Error(`setup SQL failed: ${String((error as { stdout?: unknown }).stdout ?? error).slice(0, 800)}`);
  }
};
const fits = async (page: Page, width: number) => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
const mailTo = (to: string, subject: string | RegExp) =>
  account.emails.filter((e) => e.to.includes(to)).find((e) => (typeof subject === "string" ? e.subject === subject : subject.test(e.subject)));
async function waitMail(to: string, subject: string | RegExp, tick?: () => Promise<void>) {
  for (let i = 0; i < 40; i++) {
    const found = mailTo(to, subject);
    if (found) return found;
    if (tick) await tick();
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`no email "${String(subject)}"`);
}

test.describe.serial("agents", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT);
    await clearPartnerSignInTries();
    resend = await startResendMock({ port: RESEND_MOCK_PORT });
    account = resend.addAccount();
    account.domains.push({ id: "00000000-0000-4000-8000-0000000000a1", name: DOMAIN, status: "verified", records: [], dnsAdded: true, verifyCalls: 0 });
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "funding");
    await seedEmailSender(clientId, { key: account.key, from: `office@${DOMAIN}` });
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(ownerEmail);
    await resend.close();
  });

  test("an agent signs up, is approved, signs, sends a file and follows it to a paid commission", async ({ page, browser, request }) => {
    test.setTimeout(360_000);
    const tick = async () => void expect((await request.post("/api/engine", { headers: { Authorization: `Bearer ${process.env.WORKER_SECRET}` } })).status()).toBe(200);

    // the owner starts the program, adds the starter documents and turns on agent signup
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/funding/partners`);
    await hydrated(page);
    await page.getByRole("button", { name: "Start the program" }).click();
    await expect(page.getByText("Partners sign in at")).toBeVisible();
    await page.getByText("Partner agreement and W-9", { exact: true }).click();
    await page.getByRole("button", { name: "Add the starter documents" }).click();
    await expect(page.getByRole("status").filter({ hasText: "starter agreements" })).toBeVisible();
    await page.getByText("Program settings", { exact: true }).click();
    await page.getByLabel("Let agents sign up").check();
    await expect(page.getByText(/Agents ask to join at .*\/partners\/[a-z0-9]+\/join\./)).toBeVisible();
    code = /\/partners\/([a-z0-9]+)\/join/.exec(await page.getByText(/Agents ask to join at/).innerText())![1]!;
    await axe(page);

    // the agent asks to join, on a phone, and confirms by the emailed link
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const phone = await context.newPage();
    await phone.goto(`/partners/${code}/join`);
    await expect(phone.getByRole("heading", { level: 1 })).toHaveText(`Become a partner of ${CLIENT}`);
    await axe(phone);
    await fits(phone, 390);
    await phone.getByLabel("Your name").fill("Ana Torres");
    await phone.getByLabel("Company").fill("Harborline Capital");
    await phone.getByLabel("Email").fill(AGENT);
    await phone.getByLabel("Phone").fill("(305) 555-0142");
    await phone.getByRole("button", { name: "Send my request" }).click();
    await expect(phone.getByRole("status")).toHaveText("Check your email. If this address can sign up, we sent a link to confirm it.");
    const confirm = await waitMail(AGENT, `Confirm your partner request for ${CLIENT}`);
    await phone.goto(/https?:\/\/\S+\/partners\/[a-z0-9]+\/join\/[A-Za-z0-9_-]{43}/.exec(confirm.text)![0]);
    await axe(phone);
    await phone.getByRole("button", { name: "Confirm my email" }).click();
    await expect(phone.getByRole("status")).toHaveText(`Thanks. ${CLIENT} will review your request and email you.`);

    // the owner approves: the agent gets the invite, the agreement and the W-9
    await waitMail(ownerEmail, "New partner request: Ana Torres, Harborline Capital");
    await page.reload();
    await hydrated(page);
    const waiting = page.getByRole("region", { name: "Waiting for approval" });
    await expect(waiting).toContainText("Ana Torres, Harborline Capital");
    await axe(page);
    await waiting.getByRole("button", { name: "Approve Ana Torres" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Ana Torres is a partner now." })).toContainText("The agreement and W-9 are on their way.");
    const invite = await waitMail(AGENT, `${CLIENT} added you as a partner`);

    // the agent signs in, signs the agreement, saves the taxpayer ID and signs the W-9
    await phone.goto(/https?:\/\/\S+\/partners\/[a-z0-9]+\/sign-in\/[A-Za-z0-9_-]{43}/.exec(invite.text)![0]);
    await phone.getByRole("button", { name: "Sign in" }).click();
    await phone.goto(`/partners/${code}/documents`);
    await hydrated(phone);
    await phone.getByRole("button", { name: "Sign the agreement" }).click();
    await expect(phone).toHaveURL(/\/s\/[A-Za-z0-9_-]{43}$/);
    await hydrated(phone);
    await phone.getByLabel(/I agree to use electronic records/).check();
    await phone.getByLabel(/^Partner business name, page \d+$/).fill("Harborline Capital LLC");
    await phone.getByLabel("Type your name").fill("Ana Torres");
    await signAndAgree(phone);
    await expect(phone.getByRole("status").first()).toHaveText("Thank you. You signed this document.");
    await phone.goto(`/partners/${code}/documents`);
    await hydrated(phone);
    const w9 = phone.getByRole("region", { name: "W-9 tax form" });
    await w9.getByLabel("Employer ID number (EIN)").check();
    await w9.getByLabel("The number, 9 digits").fill("12-3456789");
    await w9.getByRole("button", { name: "Save taxpayer ID" }).click();
    await expect(phone.getByRole("status")).toHaveText("Taxpayer ID saved.");
    await w9.getByRole("button", { name: "Sign the W-9" }).click();
    await expect(phone).toHaveURL(/\/s\/[A-Za-z0-9_-]{43}$/);
    await hydrated(phone);
    await phone.getByLabel(/I agree to use electronic records/).check();
    await phone.getByLabel(/^Name as shown on your income tax return, page \d+$/).fill("Ana Torres");
    await phone.getByLabel(/^Tax classification: .*, page \d+$/).fill("LLC (S corporation)");
    await phone.getByLabel(/^Address \(number, street, and apt\. or suite\), page \d+$/).fill("200 Harbor Way");
    await phone.getByLabel(/^City, state and ZIP code, page \d+$/).fill("Miami, FL 33101");
    await phone.getByLabel("Type your name").fill("Ana Torres");
    await signAndAgree(phone);
    await expect(phone.getByRole("status").first()).toHaveText("Thank you. You signed this document.");

    // the agent sends a file and uploads a bank statement
    await phone.goto(`/partners/${code}`);
    await phone.getByRole("navigation", { name: "Partner portal" }).getByRole("link", { name: "Send a file" }).click();
    await expect(phone.getByRole("heading", { level: 1 })).toHaveText("Send a file");
    await hydrated(phone);
    await axe(phone);
    await fits(phone, 390);
    await phone.getByLabel("Business name").fill(BUSINESS);
    await phone.getByLabel("Owner's first name").fill("Dana");
    await phone.getByLabel("Owner's last name").fill("Copperline");
    await phone.getByLabel("Owner's email").fill(DANA);
    await phone.getByLabel("Owner's phone").fill("(212) 555-0187");
    await phone.getByLabel("Amount wanted").fill("60,000");
    await phone.getByLabel("What the money is for").selectOption("Equipment");
    for (const box of await phone.getByRole("checkbox").all()) await box.check();
    await phone.getByRole("button", { name: "Send the file" }).click();
    await expect(phone.getByRole("heading", { level: 1 })).toHaveText(BUSINESS, { timeout: PAGE_LOAD_MS });
    await expect(phone.getByRole("status").filter({ hasText: "We received your file." })).toBeVisible();
    await hydrated(phone);
    await axe(phone);
    await fits(phone, 390);
    const statements = phone.locator("form").filter({ hasText: /Waiting on: .*bank statements/i }).first();
    await statements.locator('input[type="file"]').setInputFiles({ name: "statement.pdf", mimeType: "application/pdf", buffer: PDF });
    await statements.getByRole("button", { name: "Upload" }).click();
    await expect(phone.getByText("What you uploaded")).toBeVisible({ timeout: PAGE_LOAD_MS });

    // the broker's side: the new-file email, the owner's application email, Funding HQ's Sent by agents
    await waitMail(ownerEmail, `New file from Harborline Capital: ${BUSINESS}`);
    await waitMail(DANA, /^Finish your funding application with /, tick);
    await page.goto(`/clients/${clientId}/funding`);
    const sent = page.getByRole("region", { name: "Sent by agents" });
    await expect(sent).toContainText(BUSINESS);
    await expect(sent).toContainText("from Harborline Capital");
    await axe(page);

    // a stip asked of the owner shows on the agent's page; the agent uploads it
    sql(`insert into document_requests (client_id, link_id, kind, position, title, class)
               select l.client_id, l.id, 'stip', 45, 'Voided check', 'business_document' from document_links l
               join opportunities o on o.id = l.opportunity_id where o.client_id = ${clientId} and o.name = '${BUSINESS}' and l.source = 'partner'`);
    await waitMail(AGENT, `Waiting on: Voided check for ${BUSINESS}`, tick);
    await phone.reload();
    await hydrated(phone);
    const stip = phone.locator("form").filter({ hasText: "Waiting on: Voided check" });
    await stip.locator('input[type="file"]').setInputFiles({ name: "check.pdf", mimeType: "application/pdf", buffer: PDF });
    await stip.getByRole("button", { name: "Upload" }).click();
    await expect(phone.locator("form").filter({ hasText: "Waiting on: Voided check" })).toHaveCount(0, { timeout: PAGE_LOAD_MS });

    // a published offer: its terms on the agent's page and in their email, never the lender
    sql(`do $$ begin
               insert into public.lenders (client_id, name, class) values (${clientId}, 'ZZ Secret Lender', 'term');
               insert into public.submissions (client_id, opportunity_id, lender_id, product, authorization_ids)
                 select ${clientId}, o.id, l.id, 'Term loan', '{}' from public.opportunities o, public.lenders l
                 where o.client_id = ${clientId} and o.name = '${BUSINESS}' and l.client_id = ${clientId} and l.name = 'ZZ Secret Lender';
               insert into public.offers (client_id, submission_id, opportunity_id, amount_cents, term_months, payment_cents, payment_frequency, total_repayment_cents, published_at)
                 select client_id, id, opportunity_id, 6000000, 12, 60000, 'weekly', 7200000, now() from public.submissions
                 where client_id = ${clientId} and opportunity_id = (select id from public.opportunities where client_id = ${clientId} and name = '${BUSINESS}');
               end $$`);
    const offerMail = await waitMail(AGENT, `Offer in for ${BUSINESS}`, tick);
    expect(offerMail.text).not.toContain("ZZ Secret Lender");
    await phone.reload();
    const offers = phone.getByRole("region", { name: "Offers" });
    await expect(offers).toContainText("Amount: $60,000.00");
    await expect(offers).toContainText("Payment: $600.00 weekly");
    expect(await phone.locator("main").innerText()).not.toContain("ZZ Secret Lender");

    // funded, the broker's fee paid, the commission paid: the agent sees it paid
    sql(`do $$ begin
               -- Mark funded's and the fee's own guards have their own specs; off for this setup only
               alter table public.opportunities disable trigger funding_won_guard;
               alter table public.deal_fees disable trigger deal_fees_guard;
               update public.opportunities set status = 'won', custom = custom || '{"funded_amount": 6000000, "funded_on": "2026-12-04"}'::jsonb
                 where client_id = ${clientId} and name = '${BUSINESS}';
               insert into public.deal_fees (client_id, opportunity_id, base_cents, rate_bp, status, paid_on, paid_cents)
                 select ${clientId}, id, 6000000, 1000, 'paid', current_date, 600000 from public.opportunities where client_id = ${clientId} and name = '${BUSINESS}';
               alter table public.opportunities enable trigger funding_won_guard;
               alter table public.deal_fees enable trigger deal_fees_guard;
               insert into public.commission_rules (client_id, kind, rate_bp) values (${clientId}, 'percent', 1000) on conflict do nothing;
               update public.referrals set funded_at = now() where client_id = ${clientId} and business_name = '${BUSINESS}';
               insert into public.payouts (client_id, partner_id, total_cents, paid_on, method)
                 select ${clientId}, partner_id, 60000, current_date, 'check' from public.referrals where client_id = ${clientId} and business_name = '${BUSINESS}';
               insert into public.commission_lines (client_id, partner_id, referral_id, opportunity_id, kind, amount_cents, status, payout_id)
                 select r.client_id, r.partner_id, r.id, r.opportunity_id, 'earned', 60000, 'paid', (select max(p.id) from public.payouts p where p.client_id = ${clientId})
                 from public.referrals r where r.client_id = ${clientId} and r.business_name = '${BUSINESS}';
               end $$`);
    await waitMail(AGENT, `Funded: ${BUSINESS}`, tick);
    await waitMail(AGENT, "Commission paid: $600.00", tick);
    await phone.reload();
    await expect(phone.getByRole("region", { name: "Where it stands" })).toContainText("Funded");
    await expect(phone.getByRole("region", { name: "Your commission" })).toContainText("Paid: $600.00");
    await axe(phone);
    await fits(phone, 390);
    await context.close();
  });
});
