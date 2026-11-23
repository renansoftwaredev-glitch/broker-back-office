import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { type Browser, expect, type Locator, type Page, test } from "@playwright/test";
import { type MockResendAccount, type ResendMock, startResendMock } from "../integration/mocks/resend";
import { claimProblems } from "../../src/lib/funding/claims";
import { INTAKE_WORDS } from "../../src/lib/funding/intake";
import { FEE_AGREEMENT_SHA256 } from "../../src/lib/funding/fee-agreement";
import { LINK_COPY } from "../../src/lib/funding/link-copy";
import { RESEND_MOCK_PORT } from "./app-url";
import { axe, type Credentials, deleteE2eAuthorizations, hydrated, localQuery, loginWithMfa, PAGE_LOAD_MS, PDF } from "./helpers";
import { connectResendSender, createPackClient, deleteClientsNamed, deleteUserByEmail, publishAuthorizationTexts, signedUp, SUBMISSION_TEXTS } from "./users";

// The online application (Task F1-4, funding spec §11, §12, §13.4, §17.4, §20, §21; EN662, C417, C419, EN673 (4) and (5)): step 1 on the
// public page, then "Check your email" for a new email and an email on file alike, never a portal; then steps 2 to 5 from the emailed link
// (read from the Resend mock after the engine's tick, as §15.5 sends it), at 390 px: step 2's held boxes shown, one unticked, and the same
// boxes on the preferences; the notes; Save and finish later; the uploads and the secure details; sign and send on the page. Then the staff
// form, FUND/apply. axe at 1440 and 390, no sideways scroll, 44 px phone buttons. Screenshots for the design record.
const ownerEmail = "e2e-funding-apply-owner@example.com";
const CLIENT = "E2E Funding Apply";
const SLUG = "e2e-funding-apply";
const DOMAIN = "apply.e2e.example";
const APPLICANT = "dana.applyfield@example.com";
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/f1-4"; // the ledger's design record: never staged
const SHOTS_10 = ".superpowers/sdd/2026-10-09-automation-engine/design/built/f1-10"; // Task F1-10's: never staged
const SHOTS_11 = ".superpowers/sdd/2026-10-09-automation-engine/design/built/f1-11"; // Task F1-11's: never staged
const CERTIFICATION = "The facts above are true and complete to the best of my knowledge.";
const CHECK_BODY = "If we can continue your application, a link is on its way. It can take a few minutes, and it may land in spam.";
const SHARING = { title: "Share my application", body: "Send it, with my bank statements, to business lenders for this request. Trifecta names each lender to me first." };
const SOFT_PULL = { title: "A soft credit check on me", body: "It does not change my credit score." };
let owner: Credentials;
let clientId = 0;
let resend: ResendMock;
let account: MockResendAccount;
let token = "";

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
async function shot11(page: Page, name: string) {
  mkdirSync(SHOTS_11, { recursive: true });
  await page.screenshot({ path: `${SHOTS_11}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
async function shot10(page: Page, name: string) {
  mkdirSync(SHOTS_10, { recursive: true });
  await page.screenshot({ path: `${SHOTS_10}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
// Task F1-10 (C460): a page's words as one line, each label and value pair as "Label: Value" (as the text kept at sign words them)
const words = (html: string) =>
  html
    .replace(/<\/dt>\s*<dd[^>]*>/g, ": ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
async function open(browser: Browser, path: string, width = 1440, controls = true) {
  const page = await (await browser.newContext({ viewport: { width, height: 900 } })).newPage();
  await page.goto(path);
  if (controls) await hydrated(page); // a page with no form or button (Check your email) has nothing to hydrate
  return page;
}
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
// §17.7: every action button in the page is at least 44 px tall on a phone
async function phoneButtons(page: Page) {
  for (const button of await page.locator("main").getByRole("button").all()) {
    if (await button.isVisible()) expect((await button.boundingBox())!.height, await button.innerText()).toBeGreaterThanOrEqual(44);
  }
}
async function checked(page: Page, width: number, name: string) {
  expect(claimProblems(await page.locator("main").innerText())).toEqual([]);
  expect(await fits(page)).toBe(true);
  if (width === 390) await phoneButtons(page);
  await axe(page);
  await shot(page, `${name}-${width}`);
}
const card = (page: Page) => page.locator("main form").first();

// Task F2-C1: step 2's new required questions, answered the short way (rent, payments up to date, not seasonal, no advances)
async function fillStepTwoMore(step: Locator) {
  await step.getByLabel("Business street address").fill("40 Lake Street");
  await step.getByLabel("City", { exact: true }).fill("Chicago");
  await step.getByLabel("ZIP code").fill("60601");
  await step.getByLabel("Sales in the last 12 months").fill("360,000");
  await step.getByRole("radio", { name: "Neither" }).check();
  await step.getByRole("radiogroup", { name: "Are your sales seasonal?" }).getByRole("radio", { name: "No" }).check();
  await step.getByRole("radiogroup", { name: "Do you have loans or advances now?" }).getByRole("radio", { name: "No" }).check();
}

async function fillStepOne(page: Page, who: { first: string; email: string }) {
  await page.getByLabel("First name", { exact: true }).fill(who.first);
  await page.getByLabel("Last name", { exact: true }).fill("Applyfield");
  await page.getByLabel("Email", { exact: true }).fill(who.email);
  await page.getByLabel("Phone", { exact: true }).fill("(407) 555-0186");
  await page.getByLabel("Your share of the business").fill("80");
}

test.describe.serial("the online application", () => {
  test.beforeAll(async () => {
    deleteE2eAuthorizations(); // left by an interrupted run (signing records the permissions)
    await deleteClientsNamed(CLIENT);
    resend = await startResendMock({ port: RESEND_MOCK_PORT });
    account = resend.addAccount();
    account.domains.push({ id: "00000000-0000-4000-8000-000000000004", name: DOMAIN, status: "verified", records: [], dnsAdded: true, verifyCalls: 0 });
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
    await connectResendSender(clientId, { key: account.key, from: `office@${DOMAIN}` });
    const sha = (body: string) => `sha256(convert_to('${body.replaceAll("'", "''")}', 'UTF8'))`;
    localQuery(`update public.clients set booking_slug = '${SLUG}' where id = ${clientId} returning id`);
    localQuery(
      `insert into public.broker_profiles (client_id, legal_name, address, phone) values (${clientId}, 'E2E Funding Apply LLC', '1 Main St, Chicago, IL 60601', '+13125550100')
       on conflict (client_id) do update set legal_name = excluded.legal_name returning id`,
    );
    // the two permissions step 5 asks with the signature (§12, §14.4): published, so the application's link holds them
    localQuery(
      `insert into public.authorization_texts (client_id, kind, title, body, body_sha256) values
         (${clientId}, 'data_sharing', '${SHARING.title}', '${SHARING.body}', ${sha(SHARING.body)}),
         (${clientId}, 'credit_pull', '${SOFT_PULL.title}', '${SOFT_PULL.body}', ${sha(SOFT_PULL.body)}) returning id`,
    );
    // one lender the client works with (active, with an agreement), whose stated minimums make step 2's notes (§11.3)
    const demo = `'{"source": "Demo data, not a real lender", "verified_on": "2026-10-01"}'::jsonb`;
    const [lender] = localQuery<{ id: number }>(`insert into public.lenders (client_id, name, class, status) values (${clientId}, 'Harbor Capital (Demo)', 'term', 'active') returning id`);
    localQuery(`insert into public.lender_agreements (client_id, lender_id, signed_on) values (${clientId}, ${lender!.id}, '2026-10-01') returning id`);
    localQuery(
      `insert into public.lender_criteria (client_id, lender_id, product, min_months, min_monthly_revenue_cents, sources)
       values (${clientId}, ${lender!.id}, 'Term loan', 12, 2000000, jsonb_build_object('min_months', ${demo}, 'min_monthly_revenue_cents', ${demo})) returning id`,
    );
  });
  test.afterAll(async () => {
    deleteE2eAuthorizations();
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(ownerEmail);
    await resend?.close();
  });

  test("step 1 at 1440 and 390: the intro, About you, one submit; Check your email for a new email and an email on file alike", async ({ browser }) => {
    test.setTimeout(240_000); // two widths with axe and screenshots, two submits; EN688 gates run under game load
    for (const width of [1440, 390]) {
      const page = await open(browser, `/apply/${SLUG}`, width);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Apply for business funding");
      if (width === 1440) await expect(page.getByRole("list", { name: "Application steps" }).locator('[aria-current="step"]')).toContainText("About you");
      else await expect(page.getByText("Step 1 of 5")).toBeVisible();
      await expect(page.getByRole("button", { name: "Save and finish later" })).toHaveCount(0); // C417
      await expect(page.locator("main").getByRole("button")).toHaveCount(1); // one submit
      await checked(page, width, "step-1");
      await page.context().close();
    }
    // §17.7: no sideways scroll at 320 px or at 200% text
    const narrow = await open(browser, `/apply/${SLUG}`, 320);
    expect(await fits(narrow)).toBe(true);
    await narrow.setViewportSize({ width: 640, height: 800 }); // 200% zoom of a 1280 px window
    await narrow.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    expect(await fits(narrow)).toBe(true);
    await narrow.context().close();

    // nothing typed: each field says what it needs, tied to it, and nothing is sent
    const page = await open(browser, `/apply/${SLUG}`, 390);
    const posts: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST") posts.push(new URL(r.url()).pathname);
    });
    await page.getByRole("button", { name: "Continue" }).click();
    const first = page.getByLabel("First name", { exact: true });
    await expect(first).toHaveAttribute("aria-invalid", "true");
    await expect(first).toBeFocused();
    const error = page.getByText("Enter your first name", { exact: true });
    await expect(error).toBeVisible();
    await expect(first).toHaveAttribute("aria-describedby", new RegExp(`\\b${await error.getAttribute("id")}\\b`));
    expect(posts).toEqual([]);

    // a new person, both boxes ticked: Check your email, and the page never moves into a file (EN662)
    await fillStepOne(page, { first: "Dana", email: APPLICANT });
    await page.getByLabel(INTAKE_WORDS.marketing).check();
    await page.getByLabel(INTAKE_WORDS.texts).check();
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page).toHaveURL(new RegExp(`/apply/${SLUG}\\?sent=1$`), { timeout: PAGE_LOAD_MS });
    await expect(page.getByRole("heading", { level: 2 })).toHaveText("Check your email");
    await expect(page.getByText(CHECK_BODY, { exact: true })).toBeVisible();
    expect(posts).toEqual([`/apply/${SLUG}/send`]);
    await expect(page.locator('a[href*="/d/"]')).toHaveCount(0);
    await checked(page, 390, "check-email");
    await page.context().close();
    const wide = await open(browser, `/apply/${SLUG}?sent=1`, 1440, false);
    await expect(wide.getByRole("heading", { level: 2 })).toHaveText("Check your email");
    await checked(wide, 1440, "check-email");
    await wide.context().close();

    const [person] = localQuery<{ id: number }>(`select id from public.contacts where client_id = ${clientId} and email = '${APPLICANT}'`);
    expect(person).toBeDefined();
    // no token to the browser that submitted: the file's link has none until its email is sent
    expect(localQuery(`select t.reason from private.document_link_tokens t join public.document_links l on l.id = t.link_id where l.contact_id = ${person!.id}`)).toEqual([]);

    // an email on file: the same page, nothing written on that contact, one more continue email to the address on file (C1)
    const again = await open(browser, `/apply/${SLUG}`, 1440);
    await fillStepOne(again, { first: "Mallory", email: APPLICANT.toUpperCase() });
    // both boxes ticked again: a later submit that leaves one unticked drops it (EN667), and the next test needs them held
    await again.getByLabel(INTAKE_WORDS.marketing).check();
    await again.getByLabel(INTAKE_WORDS.texts).check();
    await again.getByRole("button", { name: "Continue" }).click();
    await expect(again).toHaveURL(new RegExp(`/apply/${SLUG}\\?sent=1$`), { timeout: PAGE_LOAD_MS });
    await expect(again.getByRole("heading", { level: 2 })).toHaveText("Check your email");
    await again.context().close();
    expect(localQuery(`select first_name from public.contacts where client_id = ${clientId} and lower(email) = '${APPLICANT}'`)).toEqual([{ first_name: "Dana" }]);
    expect(localQuery<{ n: number }>(`select count(*)::int as n from public.client_messages where client_id = ${clientId} and template = 'application_continue'`)).toEqual([{ n: 2 }]);
  });

  test("steps 2 to 5 from the emailed link at 390: held boxes, notes, Save and finish later, uploads, secure details, sign and send", async ({ browser, request }) => {
    test.setTimeout(480_000); // two widths, five pages with axe and screenshots, a sign; EN688 gates run under game load
    // the engine's tick sends the continue emails (§15.5); the link is read from the mock's inbox
    for (let i = 0; i < 6 && account.emails.filter((e) => e.to.includes(APPLICANT)).length < 2; i += 1) {
      expect((await request.post("/api/engine", { headers: { Authorization: `Bearer ${process.env.WORKER_SECRET}` } })).status()).toBe(200);
    }
    const emails = account.emails.filter((e) => e.to.includes(APPLICANT));
    expect(emails.map((e) => e.subject)).toEqual([`Continue your application with ${CLIENT}`, `Continue your application with ${CLIENT}`]);
    token = emails.at(-1)!.text.match(/\/d\/([A-Za-z0-9_-]{43})/)![1]!;

    // 1440 first, before step 2 confirms the held boxes: the side route and the boxes ticked
    const wide = await open(browser, `/d/${token}`, 1440);
    await expect(wide.getByRole("list", { name: "Application steps" }).locator('[aria-current="step"]')).toContainText("Your business");
    await expect(wide.getByRole("heading", { level: 2, name: "Your business" })).toBeVisible();
    await checked(wide, 1440, "step-2");
    await wide.context().close();

    const page = await open(browser, `/d/${token}`, 390);
    const posts: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST") posts.push(new URL(r.url()).pathname.replace(token, "<token>"));
    });
    await expect(page.getByText("Step 2 of 5")).toBeVisible();
    // C419: step 2 shows the boxes held from step 1, ticked
    const held = page.getByRole("group", { name: "You ticked these when you started" }).first();
    await expect(held.getByRole("checkbox", { name: INTAKE_WORDS.marketing })).toBeChecked();
    await expect(held.getByRole("checkbox", { name: INTAKE_WORDS.texts })).toBeChecked();
    // and the preferences show the same boxes the same way
    await page.getByRole("button", { name: "Email and text preferences" }).click();
    const prefs = page.locator("#link-preferences");
    await expect(prefs.getByRole("checkbox", { name: INTAKE_WORDS.marketing })).toBeChecked();
    await expect(prefs.getByRole("checkbox", { name: INTAKE_WORDS.texts })).toBeChecked();
    await expect(prefs.getByRole("radiogroup")).toHaveCount(0);
    await prefs.scrollIntoViewIfNeeded();
    await checked(page, 390, "preferences-held");

    // fix round 1 (EN707, review I1): a No in the footer stands when step 2 then unticks the other held box. Texts agreed on record before
    // this visit (staff's consent card stands in), so the texts box is no longer held and the footer asks Yes or No, starting from Yes
    localQuery(
      `insert into public.consents (client_id, contact_id, channel, purpose, status, source, captured_at)
       select c.client_id, c.id, 'sms', 'transactional', 'granted', 'form', now() from public.contacts c where c.client_id = ${clientId} and c.email = '${APPLICANT}' returning id`,
    );
    await page.reload();
    await hydrated(page);
    await expect(held.getByRole("checkbox")).toHaveCount(1);
    await page.getByRole("button", { name: "Email and text preferences" }).click();
    const texts = prefs.getByRole("radiogroup", { name: "Texts about your file" });
    await expect(texts.getByRole("radio", { name: "Yes" })).toBeChecked();
    await texts.getByRole("radio", { name: "No" }).check();
    await prefs.getByRole("button", { name: "Save my preferences" }).click();
    await expect(prefs.getByText("Your preferences were saved.")).toBeVisible({ timeout: PAGE_LOAD_MS });
    const cut = localQuery<{ cut: number }>(`select max(id)::int as cut from public.consents where client_id = ${clientId}`)[0]!.cut;
    await page.getByRole("button", { name: "Email and text preferences" }).click();

    // the answers, with §11.3's notes under the answers they concern; the marketing box unticked
    await held.getByRole("checkbox", { name: INTAKE_WORDS.marketing }).uncheck();
    const step = card(page);
    await step.getByLabel("Legal business name").fill("Brightline Plumbing LLC");
    await step.getByLabel("Kind of business").selectOption("LLC");
    await step.getByLabel("Industry", { exact: true }).fill("Plumbing");
    await step.getByLabel("State", { exact: true }).selectOption("FL");
    const now = new Date();
    await step.getByLabel("Month", { exact: true }).selectOption(String(now.getUTCMonth() + 1).padStart(2, "0"));
    await step.getByLabel("Year", { exact: true }).fill(String(now.getUTCFullYear()));
    const months = page.locator("p[id]", { hasText: "The lenders we work with ask for at least 1 year in business. You can still apply, and we will tell you what you can do next." });
    await expect(months).toBeVisible();
    await expect(step.getByLabel("Year", { exact: true })).toHaveAttribute("aria-describedby", new RegExp(`\\b${await months.getAttribute("id")}\\b`));
    await step.getByLabel("Average monthly sales").fill("$9,000");
    await expect(page.getByText("The lenders we work with ask for at least $20,000 a month in sales. You can still apply, and we will tell you what you can do next.")).toBeVisible();
    await step.getByLabel("Personal credit score, roughly").selectOption("700-749");
    // Task F2-C1 (funding F-2 spec §6.2, §6.5): Where the business is, then Money and place of business, the optional ones folded
    const where = step.getByRole("group", { name: "Where the business is" });
    await expect(where.getByText("Lenders ask these first.")).toBeVisible();
    await where.getByLabel("Business street address").fill("12 Harbor Way");
    await where.getByLabel("City", { exact: true }).fill("Tampa");
    await where.getByLabel("ZIP code").fill("33602");
    await expect(where.getByLabel("State where the business was formed")).toHaveValue("FL"); // it starts as the state above
    await expect(where.getByLabel("Website (optional)")).toBeHidden(); // folded until opened
    await where.getByText("Add a business phone or website (optional)").click();
    await where.getByLabel("Website (optional)").fill("https://www.brightlineplumbing.com/");
    const money = step.getByRole("group", { name: "Money and place of business" });
    await money.getByLabel("Sales in the last 12 months").fill("108,000");
    await money.getByRole("radio", { name: "We rent it" }).check();
    await money.getByRole("radiogroup", { name: "Are the payments up to date?" }).getByRole("radio", { name: "Yes" }).check();
    await money.getByLabel("Landlord or mortgage company (optional)").fill("Bay Realty");
    await money.getByRole("radiogroup", { name: "Are your sales seasonal?" }).getByRole("radio", { name: "No" }).check();
    await money.getByRole("radiogroup", { name: "Do you have loans or advances now?" }).getByRole("radio", { name: "Yes" }).check();
    await money.getByLabel("Lender", { exact: true }).fill("Summit Ridge Capital");
    await money.getByLabel("Balance now").fill("14,200");
    // EN897 M5: a new row takes focus on its Lender; removing it hands focus back to the row before
    await money.getByRole("button", { name: "Add another loan or advance" }).click();
    await expect(money.getByLabel("Lender", { exact: true }).nth(1)).toBeFocused();
    await money.getByRole("button", { name: "Remove loan or advance 2" }).click();
    await expect(money.getByLabel("Lender", { exact: true })).toBeFocused();
    await checked(page, 390, "step-2");

    // Save and finish later: the link goes to the email on file (link_new), the same answer either way
    await page.getByRole("button", { name: "Save and finish later" }).click();
    await expect(page.getByText("If we can send a new link, it is on its way to the email we have on file. It can take a few minutes, and it may land in spam.")).toBeVisible();
    expect(localQuery<{ n: number }>(`select count(*)::int as n from public.client_messages where client_id = ${clientId} and template = 'link_new' and approval = 'system'`)).toEqual([
      { n: 1 },
    ]);

    // Continue: the unticked box is saved as a no first (the preferences save, stating the footer's No again), then the answers
    await step.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("heading", { level: 2, name: "What you need" })).toBeVisible({ timeout: PAGE_LOAD_MS });
    expect(posts).toEqual(["/d/<token>/preferences", "/d/<token>/new-link", "/d/<token>/preferences", "/d/<token>/answers"]);
    // I1: no texts or email-marketing grant was written after the footer's No
    expect(
      localQuery(
        `select channel, purpose from public.consents where client_id = ${clientId} and id > ${cut} and status = 'granted'
           and ((channel = 'sms' and purpose = 'transactional') or (channel = 'email' and purpose = 'marketing'))`,
      ),
    ).toEqual([]);
    const consents = localQuery<{ channel: string; purpose: string; status: string }>(
      `select distinct on (k.channel, k.purpose) k.channel, k.purpose, k.status from public.consents k join public.contacts c on c.id = k.contact_id
       where c.client_id = ${clientId} and c.email = '${APPLICANT}' and (k.purpose = 'marketing' or k.channel = 'sms')
       order by k.channel, k.purpose, k.captured_at desc, k.id desc`,
    );
    expect(consents).toEqual([
      { channel: "email", purpose: "marketing", status: "revoked" },
      { channel: "sms", purpose: "transactional", status: "revoked" },
      { channel: "voice", purpose: "marketing", status: "revoked" }, // EN684: a No to email marketing ends the held calls box too
    ]);

    // step 3
    const need = card(page);
    await expect(page.getByText("Step 3 of 5")).toBeVisible();
    await need.getByLabel("Amount", { exact: true }).fill("60,000");
    await need.getByLabel("What the money is for").fill("A second van");
    await need.getByLabel("Kind of funding").selectOption("Term loan");
    await need.getByLabel(INTAKE_WORDS.businessPurpose).check();
    await checked(page, 390, "step-3");
    await need.getByRole("button", { name: "Continue" }).click();

    // step 4: the statements' card and the secure details (§13.4): what was typed comes back only as its last 4
    await expect(page.getByRole("heading", { level: 2, name: "Statements and your details" })).toBeVisible({ timeout: PAGE_LOAD_MS });
    const statements = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Business bank statements, last 3 months, all pages" }) });
    await statements.getByLabel("Choose a file").setInputFiles({ name: "statement.pdf", mimeType: "application/pdf", buffer: PDF });
    await statements.getByRole("button", { name: /^Upload/ }).click();
    await expect(statements.getByRole("status")).toHaveText("We received your file.", { timeout: PAGE_LOAD_MS });
    const details = page.getByRole("region", { name: "Your identity numbers (secure)" });
    await details.getByLabel("Social Security number", { exact: true }).fill("123-45-6789");
    await details.getByLabel("Date of birth").fill("1980-04-12");
    await details.getByLabel("Business EIN").fill("12-3456789");
    await details.getByRole("button", { name: "Save my numbers" }).click();
    await expect(details.getByText("Saved, ending 6789.")).toHaveCount(2, { timeout: PAGE_LOAD_MS }); // the SSN and the EIN
    await expect(details.getByLabel("Social Security number", { exact: true })).toHaveValue("");
    expect(await page.content()).not.toContain("123-45-6789");
    expect(page.url()).toBe(`${new URL(page.url()).origin}/d/${token}`); // nothing typed in the address
    // Task F2-C1: Your home address, above the secure details; Continue refuses it empty, then saves it
    const home = page.getByRole("group", { name: "Your home address" });
    await checked(page, 390, "step-4");
    await page.getByRole("button", { name: "Continue" }).last().click();
    await expect(home.getByText("Enter the street address")).toBeVisible();
    await home.getByLabel("Street address").fill("8 Palm Court");
    await home.getByLabel("City", { exact: true }).fill("Tampa");
    await home.getByLabel("State", { exact: true }).selectOption("FL");
    await home.getByLabel("ZIP code").fill("33606");
    await page.getByRole("button", { name: "Continue" }).last().click();

    // step 5: a page to sign
    await expect(page.getByRole("heading", { level: 2, name: "Application for business funding" })).toBeVisible();
    await expect(page.getByText("Brightline Plumbing LLC · $60,000")).toBeVisible();
    await page.getByText("Review answers").click();
    await expect(page.getByText("A second van")).toBeVisible();
    await page.getByText("What this means").click();
    await expect(page.locator("#sign-disclosure")).toContainText("You can have this application on paper instead of signing it electronically.");
    // C460: the application's own words as its PDF prints them: owners and shares, the identity numbers as their last 4 only, and the
    // certification, which also stands by the signature
    const sign = page.locator('form[aria-labelledby="apply-step-title"]');
    for (const line of ["Dana Applyfield (applicant): 80%", "SSN: on file, ending 6789", "EIN: on file, ending 6789", "Use of the money: A second van"]) await expect(sign).toContainText(line);
    // Task F2-C1: the new answers, as the PDF prints them
    for (const line of [
      "Business address: 12 Harbor Way, Tampa, FL 33602", "Website: brightlineplumbing.com", "State where the business was formed: FL", "Home address: 8 Palm Court, Tampa, FL 33606",
      "Sales in the last 12 months, as you told us: $108,000.00", "Loan or advance: Summit Ridge Capital, $14,200.00 still owed", "Place of business: Rented",
      "Landlord or mortgage company: Bay Realty",
    ]) {
      await expect(sign).toContainText(line);
    }
    // Task F2-D (EN918, M8): the advance step 2 posted is a row of the deal's current advances, the client's, made by no person
    expect(localQuery<{ lender_name: string; balance_cents: number; source: string; created_by: string | null }>(
      `select a.lender_name, a.balance_cents, a.source, a.created_by from public.funding_advances a where a.client_id = ${clientId} order by a.id`,
    )).toEqual([{ lender_name: "Summit Ridge Capital", balance_cents: 1_420_000, source: "client", created_by: null }]);
    await expect(sign.locator("details").filter({ hasText: CERTIFICATION })).toHaveCount(1);
    await expect(sign.locator(":scope > p", { hasText: CERTIFICATION })).toBeVisible();
    expect(await sign.innerHTML()).not.toContain("123-45-6789");
    await checked(page, 390, "step-5");
    await shot10(page, "step-5-document-390");

    // the same file at 1440: it opens on the step still to do (an ID to upload), then Continue and Back walk the steps
    const later = await open(browser, `/d/${token}`, 1440);
    await expect(later.getByRole("heading", { level: 2, name: "Statements and your details" })).toBeVisible();
    await checked(later, 1440, "step-4");
    await later.getByRole("button", { name: "Continue" }).last().click();
    await expect(later.getByRole("heading", { level: 2, name: "Application for business funding" })).toBeVisible();
    await checked(later, 1440, "step-5");
    await later.getByRole("button", { name: "Back" }).last().click();
    await later.getByRole("button", { name: "Back" }).last().click();
    await expect(later.getByRole("heading", { level: 2, name: "What you need" })).toBeVisible();
    await expect(later.getByLabel("Amount", { exact: true })).toHaveValue("60,000");
    await checked(later, 1440, "step-3");
    await later.setViewportSize({ width: 640, height: 800 }); // 200% text on a step's card (§17.7)
    await later.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    expect(await fits(later)).toBe(true);
    await shot(later, "step-3-200-percent");
    await later.context().close();

    // ES-2a fix round 1 (item 1): before signing, the code emailed to the applicant, by plain form posts; the page comes back on step 5
    const confirm = page.getByRole("region", { name: "Confirm it is you" });
    await confirm.getByRole("button", { name: "Email me a code" }).click();
    await expect(confirm.getByRole("status")).toHaveText("We emailed you a code. It works for 10 minutes.", { timeout: PAGE_LOAD_MS });
    const codeEmail = account.emails.findLast((e) => e.to.includes(APPLICANT) && e.subject.startsWith("Your code to sign with"))!;
    await confirm.getByLabel(/^The 6-digit code we emailed to /).fill(/\b(\d{6})\b/.exec(codeEmail.text)![1]!);
    await confirm.getByRole("button", { name: "Confirm the code" }).click();
    await expect(page.getByText(/^Done: you typed the code we emailed to /)).toBeVisible({ timeout: PAGE_LOAD_MS });
    await expect(page.getByRole("heading", { level: 2, name: "Application for business funding" })).toBeVisible();
    expect(await fits(page)).toBe(true);
    await phoneButtons(page);
    await axe(page);

    // sign and send: the e-records box first, then the typed name; the page becomes the file
    // F2-B (§5.2 (c)): the fee agreement is signed with it: the client's own initials next to each of its 7 points, by keyboard only
    await expect(sign.getByRole("heading", { level: 3, name: LINK_COPY.agreementTitle })).toBeVisible();
    await page.locator("#sign-initials-1").focus();
    for (let n = 1; n <= 7; n += 1) {
      await page.keyboard.type("D.A.");
      if (n < 7) await page.keyboard.press("Tab");
    }
    await expect(page.locator("#sign-initials-7")).toBeFocused();
    await expect(page.locator("#sign-initials-7")).toHaveValue("D.A.");
    for (const name of [SHARING.title, SOFT_PULL.title]) await page.getByRole("checkbox", { name: new RegExp(name) }).check();
    await page.getByLabel("Signature: type your full name").fill("Dana Applyfield");
    await page.getByRole("button", { name: "Sign and send" }).click();
    await expect(page.getByText("Tick the box to agree to use electronic records and signatures for this application.")).toBeVisible({ timeout: PAGE_LOAD_MS });
    await page.getByRole("checkbox", { name: "I agree to use electronic records and signatures for this application." }).check();
    // Task F1-8 (C472): Sign and send posts the hash of the lines the page shows; staff change an answer after the page loaded, so the route
    // refuses (409) before anything is written, and the page says so in its own words and loads the lines again, the ticks and name kept
    const posted: { shown?: unknown }[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && new URL(r.url()).pathname.endsWith("/sign")) posted.push(r.postDataJSON() as { shown?: unknown });
    });
    localQuery(
      `update public.opportunities o set custom = o.custom || '{"use_of_funds": "A second van and its tools"}'::jsonb from public.contacts c where c.id = o.contact_id and c.client_id = ${clientId} and c.email = '${APPLICANT}' returning o.id`,
    );
    await page.getByRole("button", { name: "Sign and send" }).click();
    await expect(page.locator("#sign-status")).toHaveText(LINK_COPY.signChanged, { timeout: PAGE_LOAD_MS });
    await expect(sign).toContainText("Use of the money: A second van and its tools", { timeout: PAGE_LOAD_MS });
    await expect(page.getByRole("button", { name: "Sign and send" })).toBeEnabled();
    const written = `select count(*)::int as n from public.signing_requests r join public.contacts c on c.id = r.contact_id where r.client_id = ${clientId} and c.email = '${APPLICANT}'`;
    expect(localQuery(written)).toEqual([{ n: 0 }]); // nothing written
    // Task F1-11 (C478): staff add a permission box (the fee terms) after the page loaded. Sign and send is refused with BOXES before anything
    // is written, and the page loads its lines again as it does on CHANGED, so the new box shows, unticked, before the page can sign
    // F2-B: another fee's text, never the fee agreement's (which the applicant's link already asks)
    const other = `kind = 'fee_terms' and body_sha256 <> decode('${FEE_AGREEMENT_SHA256}', 'hex')`;
    const feeText = () => localQuery<{ title: string }>(`select title from public.authorization_texts where client_id = ${clientId} and ${other} order by version desc limit 1`);
    if (feeText().length === 0) await publishAuthorizationTexts(clientId, { fee_terms: SUBMISSION_TEXTS.fee_terms });
    localQuery(
      `with l as (select l.id, l.client_id from public.document_links l join public.contacts c on c.id = l.contact_id
                  where c.client_id = ${clientId} and c.email = '${APPLICANT}' and l.revoked_at is null order by l.id desc limit 1),
            t as (select t.id from public.authorization_texts t where t.client_id = ${clientId} and t.${other} order by t.version desc limit 1)
       insert into public.document_requests (client_id, link_id, kind, position, authorization_kind, text_id, scope)
       select l.client_id, l.id, 'authorization', (select max(r.position) + 1 from public.document_requests r where r.link_id = l.id), 'fee_terms', t.id,
              '{"fee_bp": 300, "fee_basis": "funded_amount"}'::jsonb
       from l, t returning id`,
    );
    const fee = page.getByRole("checkbox", { name: feeText()[0]!.title, exact: true });
    await expect(fee).toHaveCount(0); // not on the page as loaded
    await page.getByRole("button", { name: "Sign and send" }).click();
    await expect(page.locator("#sign-status")).toHaveText(LINK_COPY.signBoxAdded, { timeout: PAGE_LOAD_MS });
    await expect(fee).not.toBeChecked({ timeout: PAGE_LOAD_MS }); // shown now, unticked
    // F1-11's review M2 (WCAG 3.3.1): the added box is the one marked and focused, so the refusal points to it; the ticks and name stay
    await expect(fee).toBeFocused();
    await expect(fee).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByLabel(LINK_COPY.signature)).toHaveValue("Dana Applyfield");
    await expect(sign).toContainText(`${LINK_COPY.scopeFee}3% ${LINK_COPY.feeOfFunded}, ${LINK_COPY.feeAfterFunding}`);
    await expect(page.getByRole("button", { name: "Sign and send" })).toBeEnabled();
    await axe(page);
    await shot11(page, "step-5-box-added-390");
    expect(localQuery(written)).toEqual([{ n: 0 }]); // nothing written
    await fee.check();
    // fix round 1 (EN771, B4): staff take the fee box off the link after it was ticked. The route answers BOXES (a ticked box is gone), the page
    // loads again and adds nothing, so it says the page changed and to read the boxes again, never that a box was added; with every box left
    // ticked, focus goes to Sign and send. Nothing is written, and the name stays
    localQuery(
      `delete from public.document_requests r using public.document_links l, public.contacts c
       where l.id = r.link_id and c.id = l.contact_id and c.client_id = ${clientId} and c.email = '${APPLICANT}' and r.kind = 'authorization' and r.authorization_kind = 'fee_terms'
         and not r.scope ? 'agreement_version' returning r.id`,
    );
    await page.getByRole("button", { name: "Sign and send" }).click();
    await expect(fee).toHaveCount(0, { timeout: PAGE_LOAD_MS });
    await expect(page.locator("#sign-status")).toHaveText(LINK_COPY.signBoxesChanged);
    await expect(page.getByRole("button", { name: "Sign and send" })).toBeFocused();
    await expect(page.getByLabel(LINK_COPY.signature)).toHaveValue("Dana Applyfield");
    expect(localQuery(written)).toEqual([{ n: 0 }]); // nothing written
    const shown = await page.locator("#sign-disclosure li").allTextContents();
    const signedPage = words(await sign.innerHTML()); // C460: what the page showed, Review answers and What this means open
    const lines = await sign.locator("details").first().locator("p").allTextContents(); // Review answers, line by line
    await page.getByRole("button", { name: "Sign and send" }).click();
    await expect(page.locator("main").getByRole("heading", { level: 2 }).first()).toHaveText("We have your application", { timeout: 60_000 });
    // C472: each press posted the hash of the lines then shown; the last, of exactly the lines the page showed when it signed (C478: the
    // second and third presses, refused with BOXES, already had the lines loaded after CHANGED)
    expect(posted).toHaveLength(4);
    expect(posted[0]!.shown).toMatch(/^[0-9a-f]{64}$/);
    expect(posted[3]!.shown).toBe(createHash("sha256").update(JSON.stringify([lines, shown])).digest("hex"));
    expect(posted[1]!.shown).not.toBe(posted[0]!.shown);
    // C460 (release condition): every line kept with the signature (the text View shows, C441) was on the page; nothing the page did not show
    const [kept] = localQuery<{ lines: string[] }>(
      `select to_json(t.lines) as lines from private.funding_application_texts t join public.signing_requests r on r.client_id = t.client_id and r.id = t.request_id
       join public.contacts c on c.id = r.contact_id where r.client_id = ${clientId} and c.email = '${APPLICANT}' and r.status = 'signed'`,
    );
    expect(kept!.lines).toContain(CERTIFICATION);
    for (const line of kept!.lines) expect(signedPage, line).toContain(line.replace(/\s+/g, " "));
    // C441: What you signed's application card, View on that exact text
    const application = page.getByRole("region", { name: "What you signed" }).getByRole("listitem").filter({ has: page.getByText("Application", { exact: true }) });
    await application.locator("summary", { hasText: "View" }).click();
    for (const line of [CERTIFICATION, "Business funding application", "SSN: on file, ending 6789", "I agree to use electronic records and signatures for this application."]) await expect(application).toContainText(line);
    await expect(application).not.toContainText("Text version");
    await axe(page);
    await shot10(page, "signed-application-390");
    // C425, C448 (EN724): the lines the page showed are the ones signing recorded the consent to (their SHA-256), the email to ask included
    expect(shown.join(" ")).toContain(`email office@${DOMAIN}`);
    // F2-B: the application's and the fee agreement's, one consent each to the same lines
    const consented = { sha: createHash("sha256").update(shown.join("\n"), "utf8").digest("hex") };
    expect(localQuery(`select detail ->> 'disclosure_sha256' as sha from public.signing_events where client_id = ${clientId} and kind = 'consented'`)).toEqual([consented, consented]);
    // F2-B: the fee agreement signed with it: its grant, and What you signed's card
    expect(
      localQuery(`select a.scope ->> 'fee_bp' as bp from public.authorizations a join public.contacts c on c.id = a.contact_id where c.client_id = ${clientId} and c.email = '${APPLICANT}' and a.kind = 'fee_terms'`),
    ).toEqual([{ bp: "1000" }]);
    await expect(page.getByRole("region", { name: "What you signed" }).getByText(LINK_COPY.agreementTitle, { exact: true })).toBeVisible();
    expect(
      localQuery(
        `select r.status from public.document_requests r join public.document_links l on l.id = r.link_id join public.contacts c on c.id = l.contact_id
         where c.client_id = ${clientId} and c.email = '${APPLICANT}' and r.kind = 'application'`,
      ),
    ).toEqual([{ status: "done" }]);
    await page.context().close();
  });

  // EN710 (re-review N1): C419's main path end to end. A second applicant ticks only the texts box on step 1 and continues on step 2 with
  // it left ticked: step 2 posts only its answers, and they confirm the held box with step 1's own evidence (never "portal preferences")
  test("step 2 with every held box left ticked posts only its answers, which confirm the box from step 1", async ({ browser, request }) => {
    test.setTimeout(240_000); // a submit, the engine's tick, step 2 with its save; EN688 gates run under game load
    const second = "robin.textsonly@example.com";
    const start = await open(browser, `/apply/${SLUG}`, 390);
    await fillStepOne(start, { first: "Robin", email: second });
    await start.getByLabel(INTAKE_WORDS.texts).check();
    await start.getByRole("button", { name: "Continue" }).click();
    await expect(start).toHaveURL(new RegExp(`/apply/${SLUG}\\?sent=1$`), { timeout: PAGE_LOAD_MS });
    await start.context().close();
    for (let i = 0; i < 6 && !account.emails.some((e) => e.to.includes(second)); i += 1) {
      expect((await request.post("/api/engine", { headers: { Authorization: `Bearer ${process.env.WORKER_SECRET}` } })).status()).toBe(200);
    }
    const link = account.emails.find((e) => e.to.includes(second))!.text.match(/\/d\/([A-Za-z0-9_-]{43})/)![1]!;

    const page = await open(browser, `/d/${link}`, 390);
    const posts: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST") posts.push(new URL(r.url()).pathname.replace(link, "<token>"));
    });
    const held = page.getByRole("group", { name: "You ticked these when you started" }).first();
    await expect(held.getByRole("checkbox")).toHaveCount(1);
    await expect(held.getByRole("checkbox", { name: INTAKE_WORDS.texts })).toBeChecked();
    const step = card(page);
    await step.getByLabel("Legal business name").fill("Textsonly Cafe LLC");
    await step.getByLabel("Kind of business").selectOption("LLC");
    await step.getByLabel("Industry", { exact: true }).fill("Cafe");
    await step.getByLabel("State", { exact: true }).selectOption("IL");
    await step.getByLabel("Month", { exact: true }).selectOption("01");
    await step.getByLabel("Year", { exact: true }).fill("2020");
    await step.getByLabel("Average monthly sales").fill("$30,000");
    await step.getByLabel("Personal credit score, roughly").selectOption("700-749");
    await fillStepTwoMore(step);
    await step.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("heading", { level: 2, name: "What you need" })).toBeVisible({ timeout: PAGE_LOAD_MS });
    expect(posts).toEqual(["/d/<token>/answers"]); // no preferences save: nothing was unticked
    expect(
      localQuery(
        `select k.status, k.source from public.consents k join public.contacts c on c.id = k.contact_id
         where c.client_id = ${clientId} and c.email = '${second}' and k.channel = 'sms' and k.purpose = 'transactional'
         order by k.captured_at desc, k.id desc limit 1`,
      ),
    ).toEqual([{ status: "granted", source: "online application" }]);
    await page.context().close();
  });

  // Task F1-10, C452 (EN710 N2): step 2 asks only its held boxes, so it sends null for a question it did not ask, and an opt-out made
  // elsewhere while the page was open (here the unsubscribe link's revoked row) stands; before, step 2 stated page load's Yes again
  test("C452: step 2 leaves a question it did not ask as it is, so an unsubscribe made while the page was open stands", async ({ browser, request }) => {
    test.setTimeout(240_000); // a submit, the engine's tick, step 2 with its save; EN688 gates run under game load
    const third = "sam.unsubscribed@example.com";
    const start = await open(browser, `/apply/${SLUG}`, 390);
    await fillStepOne(start, { first: "Sam", email: third });
    await start.getByLabel(INTAKE_WORDS.texts).check();
    await start.getByRole("button", { name: "Continue" }).click();
    await expect(start).toHaveURL(new RegExp(`/apply/${SLUG}\\?sent=1$`), { timeout: PAGE_LOAD_MS });
    await start.context().close();
    for (let i = 0; i < 6 && !account.emails.some((e) => e.to.includes(third)); i += 1) {
      expect((await request.post("/api/engine", { headers: { Authorization: `Bearer ${process.env.WORKER_SECRET}` } })).status()).toBe(200);
    }
    const link = account.emails.find((e) => e.to.includes(third))!.text.match(/\/d\/([A-Za-z0-9_-]{43})/)![1]!;
    const contact = `(select id from public.contacts where client_id = ${clientId} and email = '${third}')`;
    // email marketing agreed on record before this visit (staff's consent card stands in): not held, so step 2 does not ask it
    localQuery(`insert into public.consents (client_id, contact_id, channel, purpose, status, source, captured_at) select ${clientId}, ${contact}, 'email', 'marketing', 'granted', 'form', now() - interval '1 day' returning id`);

    const page = await open(browser, `/d/${link}`, 390);
    const sent: unknown[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && new URL(r.url()).pathname.endsWith("/preferences")) sent.push(r.postDataJSON());
    });
    const held = page.getByRole("group", { name: "You ticked these when you started" }).first();
    await expect(held.getByRole("checkbox")).toHaveCount(1);
    // while the page is open, the person unsubscribes from an email (its link writes the revoked row)
    localQuery(`insert into public.consents (client_id, contact_id, channel, purpose, status, source, captured_at) select ${clientId}, ${contact}, 'email', 'marketing', 'revoked', 'unsubscribe_link', now() returning id`);
    const cut = localQuery<{ cut: number }>(`select max(id)::int as cut from public.consents where client_id = ${clientId}`)[0]!.cut;
    // step 2 unticks the texts box, so it saves the preferences before its answers
    await held.getByRole("checkbox", { name: INTAKE_WORDS.texts }).uncheck();
    const step = card(page);
    await step.getByLabel("Legal business name").fill("Unsubscribed Deli LLC");
    await step.getByLabel("Kind of business").selectOption("LLC");
    await step.getByLabel("Industry", { exact: true }).fill("Deli");
    await step.getByLabel("State", { exact: true }).selectOption("IL");
    await step.getByLabel("Month", { exact: true }).selectOption("01");
    await step.getByLabel("Year", { exact: true }).fill("2020");
    await step.getByLabel("Average monthly sales").fill("$30,000");
    await step.getByLabel("Personal credit score, roughly").selectOption("700-749");
    await fillStepTwoMore(step);
    await step.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("heading", { level: 2, name: "What you need" })).toBeVisible({ timeout: PAGE_LOAD_MS });
    expect(sent).toEqual([{ emailMarketing: null, texts: false }]);
    // the unsubscribe stands: no email marketing grant after it, and its row is still the newest
    expect(localQuery(`select status from public.consents where client_id = ${clientId} and id > ${cut} and channel = 'email' and purpose = 'marketing'`)).toEqual([]);
    expect(
      localQuery(`select status from public.consents where contact_id = ${contact} and channel = 'email' and purpose = 'marketing' order by captured_at desc, id desc limit 1`),
    ).toEqual([{ status: "revoked" }]);
    await page.context().close();
  });

  test("the staff form: the same questions for a file taken by phone, each lender in or out, saved as a business funding deal", async ({ browser }) => {
    test.setTimeout(240_000); // two sign-ins with MFA, axe and a save
    for (const width of [1440, 390]) {
      const page = await (await browser.newContext({ viewport: { width, height: 900 } })).newPage();
      await loginWithMfa(page, owner);
      await page.goto(`/clients/${clientId}/funding/apply`);
      await hydrated(page);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("New application");
      if (width === 390) {
        await shot(page, "staff-apply-390");
        await axe(page);
        expect(await fits(page)).toBe(true);
        await page.context().close();
        continue;
      }
      await page.getByLabel("First name", { exact: true }).fill("Robin");
      await page.getByLabel("Last name", { exact: true }).fill("Phonecall");
      await page.getByLabel("Email", { exact: true }).fill("robin.phonecall@example.com");
      await page.getByLabel("Phone", { exact: true }).fill("(312) 555-0144");
      await page.getByLabel("Share of the business").fill("100");
      await page.getByLabel("Legal business name").fill("Phonecall Bakery LLC");
      await page.getByLabel("Kind of business").selectOption("LLC");
      await page.getByLabel("Industry", { exact: true }).fill("Bakery");
      await page.getByRole("group", { name: "Where the business is" }).getByLabel("State", { exact: true }).selectOption("IL");
      await page.getByLabel("Month", { exact: true }).selectOption("01");
      await page.getByLabel("Year", { exact: true }).fill("2020");
      await page.getByLabel("Average monthly sales").fill("15,000");
      // F2-H (Nice to have 2): no count of advances is asked; the deal's advances card holds the rows
      await expect(page.getByRole("radiogroup", { name: "An open advance or business loan right now?" })).toHaveCount(0);
      await page.getByLabel("Personal credit score, roughly").selectOption("650-699");
      // Task F2-C1: the new questions, all optional for staff; three typed here
      await page.getByLabel("Business street address").fill("9 Lake Street");
      await page.getByLabel("Sales in the last 12 months").fill("180,000");
      await page.getByRole("group", { name: "Home address (optional)" }).getByLabel("ZIP code").fill("60614");
      await page.getByLabel("Amount", { exact: true }).fill("40,000");
      await page.getByLabel("What the money is for").fill("A new oven");
      await page.getByLabel("Kind of funding").selectOption("Term loan");
      await page.getByLabel(INTAKE_WORDS.businessPurpose).check();
      // the lender list: Harbor is out on its first failing rule, in the deal page's words
      const lenders = page.getByRole("region", { name: "Lenders you work with" });
      await expect(lenders.getByRole("listitem").filter({ hasText: "Harbor Capital (Demo)" })).toContainText("needs $20,000 a month in revenue; this file shows $15,000 a month");
      await axe(page);
      await shot(page, "staff-apply-1440");
      await page.getByRole("button", { name: "Save the application" }).click();
      await expect(page).toHaveURL(/\/clients\/\d+\/opportunities\/\d+$/, { timeout: PAGE_LOAD_MS });
      const dealId = Number(new URL(page.url()).pathname.split("/").at(-1));
      expect(
        localQuery(
          `select o.name, p.key as pipeline, s.key as stage, o.custom ->> 'monthly_revenue_stated' as sales, o.custom ->> 'amount_requested' as amount, c.email
           from public.opportunities o join public.pipelines p on p.id = o.pipeline_id join public.pipeline_stages s on s.id = o.stage_id join public.contacts c on c.id = o.contact_id
           where o.id = ${dealId}`,
        ),
      ).toEqual([{ name: "Phonecall Bakery LLC", pipeline: "business_funding", stage: "new_application", sales: "1500000", amount: "4000000", email: "robin.phonecall@example.com" }]);
      expect(
        localQuery(
          `select o.custom ->> 'annual_revenue_stated' as annual, x.custom ->> 'business_street' as street, c.custom ->> 'home_zip' as zip
           from public.opportunities o join public.contacts c on c.id = o.contact_id join public.companies x on x.id = o.company_id where o.id = ${dealId}`,
        ),
      ).toEqual([{ annual: "18000000", street: "9 Lake Street", zip: "60614" }]);
      // F2-H (Must fix 1): the phone file has the applicant's link, issued, and the Apply phase offers it (Send the application, or Get the link)
      expect(
        localQuery(
          `select l.source, l.issued_at is not null as issued, exists (select 1 from public.document_requests r where r.link_id = l.id and r.kind = 'application') as asks
           from public.document_links l where l.opportunity_id = ${dealId}`,
        ),
      ).toEqual([{ source: "staff", issued: true, asks: true }]);
      await page.context().close();
    }
  });

  // QF-3 SL4 (QA-2 findings-leaks.md): the per-address cap counts every try, refused ones too; the per-client cap counts only saved
  // applications, so junk from many addresses no longer closes the form for real applicants
  test("SL4: 300 junk tries from other addresses leave the form open; one address is still held to 5 tries an hour", async ({ browser, request }) => {
    localQuery(`delete from private.funding_intake_hits where client_id = ${clientId} returning id`);
    localQuery(`insert into private.funding_intake_hits (client_id, ip_hash) select ${clientId}, sha256(convert_to('junk-' || g, 'UTF8')) from generate_series(1, 300) g returning id`);
    const context = await browser.newContext({ viewport: { width: 390, height: 900 }, extraHTTPHeaders: { "X-Forwarded-For": "198.51.100.61" } });
    const page = await context.newPage();
    await page.goto(`/apply/${SLUG}`);
    await hydrated(page);
    await fillStepOne(page, { first: "Rae", email: "e2e-sl4-rae@example.com" });
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page).toHaveURL(new RegExp(`/apply/${SLUG}\\?sent=1$`), { timeout: PAGE_LOAD_MS });
    const origin = new URL(page.url()).origin;
    await context.close();

    // five refused tries from one address (junk answers), then a good one from that address: Too many tries
    const post = (data: Record<string, string>) =>
      request.post(`/apply/${SLUG}/send`, { headers: { origin, "x-forwarded-for": "198.51.100.62" }, form: data, maxRedirects: 0 });
    for (let i = 0; i < 5; i++) expect((await post({ first_name: "", email: "not an email" })).status()).toBe(400);
    const busy = await post({ first_name: "Sam", last_name: "Applyfield", email: "e2e-sl4-sam@example.com", phone: "(407) 555-0187", ownership_percent: "70" });
    expect(busy.status()).toBe(303);
    expect(busy.headers().location).toBe(`/apply/${SLUG}?busy=1`);
    localQuery(`delete from private.funding_intake_hits where client_id = ${clientId} returning id`);
  });
});
