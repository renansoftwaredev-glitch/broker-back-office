import { mkdirSync, readFileSync } from "node:fs";
import { type Browser, expect, type Locator, type Page, test } from "@playwright/test";
import { type AnthropicMock, startAnthropicMock } from "../integration/mocks/anthropic";
import { ADVANCE_WORDS } from "../../src/lib/funding/advances";
import { claimProblems } from "../../src/lib/funding/claims";
import { GROWTH_WORDS } from "../../src/lib/funding/gaps";
import { INTAKE_WORDS } from "../../src/lib/funding/intake";
import { LINK_COPY } from "../../src/lib/funding/link-copy";
import { FEE_WORDS, MONEY_WORDS } from "../../src/lib/funding/money";
import { OFFER_WORDS } from "../../src/lib/funding/offers";
import { READINESS_WORDS } from "../../src/lib/funding/readiness";
import { RENEWAL_WORDS } from "../../src/lib/funding/renewals";
import { MATCH_WORDS, PACKAGE_WORDS, SEND_WORDS } from "../../src/lib/funding/submissions";
import { WATCH_WORDS } from "../../src/lib/funding/watch";
import { ANTHROPIC_MOCK_PORT } from "./app-url";
import { axe, type Credentials, expand, hydrated, localQuery, loginWithMfa, openMarkFunded, openPhase, PAGE_LOAD_MS, PDF, phase, script } from "./helpers";
import { addMemberToAgency, deleteUserByEmail, enrollTotp } from "./users";

// Task W-1 (rulings EN936 to EN940; funding F-2 spec §16 as amended): the 10/10 walk-through, kept as a test. The co-owner walks §16's 12 steps
// in order on the C581 walk-through set, at 1440 and at 390 px, with only what is on screen: buttons, links and fields by their visible
// names, and the client's and the owner's pages opened through the app's own Copy link (EN938: a demo agency's client copies, as its sends
// are recorded and never sent). No SQL, no direct route posts, no hidden URLs in the steps, with three named exceptions: the setup (the demo
// agency this spec's own admin joins, as demo-funding.spec.ts does; demo:reset); the statement reader's scheduled job, which this spec
// stands in for (EN939; below); and step 7's day 10 business days back, read from private.add_business_days (EN942 (1): it reads a date and
// changes nothing; src/lib/time/business-days.ts counts forward only and has no holiday calendar, so it cannot give the database's day).
// Each step ends on a full-page screenshot for Renan (docs/walkthrough/funding-f2/<width>/NN-step.png, git-ignored: run the spec to see
// them), axe on each new screen, and its time in the run's output. Each width starts on a fresh demo, and the last one leaves a fresh demo
// behind. F2-J (ruling EN941) shortened the flows: the press asks the lenders' consent first, Record an offer sits on the lender's row,
// Confirm all, the move to Closing in one press, a condition added at Closing counts before funding, and Paid on starts at today.
const email = "e2e-walkthrough@example.com";
const CLIENT = "Trifecta Funding (Demo)";
const SHOTS = "docs/walkthrough/funding-f2";
const WIDTHS = [1440, 390] as const;
const BUSINESS = "Copperline Bakery LLC";
const DANA = { first: "Dana", last: "Copperline", email: "dana.copperline@example.com" };
const LUIS = { first: "Luis", last: "Ortega", email: "luis.ortega@example.com" };
const LENDERS = ["Example Capital (Demo)", "Fictional Lending (Demo)", "Sample Funding (Demo)"] as const;
// the bank statement the client uploads, and what the statement reader's stand-in for Claude reads in it (tests/fixtures/statements)
const STATEMENT = readFileSync("tests/fixtures/statements/three-months.pdf");
const TRUTH = (JSON.parse(readFileSync("tests/fixtures/statements/three-months.json", "utf8")) as { answer: unknown }).answer;

const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
// the screen as the co-owner (or the client) sees it now: the words through the claims check, no sideways scroll, axe, then the screenshot
async function seen(page: Page, width: number, name: string) {
  expect(claimProblems(await page.locator("main").innerText()), name).toEqual([]);
  expect(await fits(page), `${name} at ${width}: no sideways scroll`).toBe(true);
  await axe(page);
  mkdirSync(`${SHOTS}/${width}`, { recursive: true });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.screenshot({ path: `${SHOTS}/${width}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
// a step, timed: its seconds go to the run's output (the report reads them)
async function step(width: number, name: string, body: () => Promise<void>) {
  const started = Date.now();
  await test.step(name, body);
  console.log(`walk-through ${width} px, ${name}: ${((Date.now() - started) / 1000).toFixed(1)} s`);
}
// a page of the client's or an owner's, opened in a browser of their own (no sign-in) from the link the app shows
async function visitor(browser: Browser, url: string, width: number) {
  const page = await (await browser.newContext({ viewport: { width, height: 900 } })).newPage();
  await page.goto(url);
  await hydrated(page);
  return page;
}
// the link the app shows once with Copy link: pressed, and read back from the clipboard, as the co-owner pastes it
async function copied(where: Locator) {
  await where.getByRole("button", { name: "Copy link" }).click();
  await expect(where.getByText("Link copied.")).toBeVisible();
  return where.page().evaluate(() => navigator.clipboard.readText());
}
// ES-2a fix round 4b (EN1003): the demo agency's client is shown its code on the page (no email goes), so the code step goes by hand: ask
// for the code, read it off the page, type it
async function typeShownCode(page: Page) {
  const step = page.getByRole("region", { name: "Confirm it is you" });
  await step.getByRole("button", { name: "Email me a code" }).click();
  const shown = step.getByText(/^This is a demo client, so no email goes out\. Your code is \d{6}\. A real client gets it by email\.$/);
  await expect(shown).toBeVisible({ timeout: PAGE_LOAD_MS });
  await step.getByLabel("The 6-digit code shown above").fill(/Your code is (\d{6})\./.exec((await shown.textContent()) ?? "")![1]!);
  await step.getByRole("button", { name: "Confirm the code" }).click();
  await expect(step.getByText(/^Done: you typed the code /)).toBeVisible({ timeout: PAGE_LOAD_MS });
}
const deal = (page: Page) => page.getByRole("main");
// the deal's own page again, as the co-owner reloads it after a step
async function reload(page: Page) {
  await page.reload();
  await hydrated(page);
}
const exact = (words: string) => new RegExp(`^${words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
// the disclosure with this summary inside `scope`, opened (a form that starts closed)
async function disclosure(scope: Locator, summary: string): Promise<Locator> {
  const details = scope.locator("details", { has: scope.page().locator(":scope > summary", { hasText: exact(summary) }) }).first();
  if (!(await details.evaluate((element) => (element as HTMLDetailsElement).open))) await details.locator(":scope > summary").click();
  await expect(details).toHaveJSProperty("open", true);
  return details;
}
// the Lenders phase with every lender's row opened: each lender's submissions fold into its row (EN654 (f))
async function lenderRows(page: Page): Promise<Locator> {
  const lenders = await openPhase(page, "Lenders");
  const closed = lenders.locator("details:not([open])", { has: page.locator(":scope > summary", { hasText: /^(Answer, conditions, withdraw|Send the package)$/ }) });
  for (let n = await closed.count(); n > 0; n = await closed.count()) await closed.first().locator(":scope > summary").click();
  return lenders;
}
const submission = (lenders: Locator, name: string) => lenders.getByRole("list", { name: `Submissions: ${name}` }).getByRole("listitem").first();
// a page of the client's menu (a phone opens the menu first): the link in its group
async function menu(page: Page, group: string, link: string) {
  const open = page.getByRole("button", { name: /^Open navigation/ });
  if (await open.isVisible()) await open.click();
  const nav = page.getByRole("navigation", { name: "Main" });
  const folded = nav.getByRole("button", { name: group, exact: true });
  if ((await folded.getAttribute("aria-expanded")) !== "true") await folded.click();
  await nav.getByRole("link", { name: link, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(link === "Deals" ? /Deals/ : link, { timeout: PAGE_LOAD_MS });
  await hydrated(page);
}
// a contact's page from Contacts, by the name the list shows
async function contact(page: Page, name: string) {
  await menu(page, "Customers", "Contacts");
  await page.getByRole("main").getByRole("link", { name, exact: true }).first().click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(name, { timeout: PAGE_LOAD_MS });
  await hydrated(page);
}

for (const width of WIDTHS) {
  test.describe.serial(`the 10/10 walk-through at ${width} px`, () => {
    let admin: Credentials;
    let page: Page;
    let claude: AnthropicMock;
    test.beforeAll(async ({ browser }) => {
      test.setTimeout(600_000);
      script("seed-demo", "reset"); // a fresh walk-through set: each width walks the same files
      const [demo] = localQuery<{ agency: number }>(`select c.agency_id as agency from public.clients c join public.agencies g on g.id = c.agency_id where g.is_demo and c.name = '${CLIENT}'`);
      if (!demo) throw new Error("No funding demo after demo:reset");
      const made = await addMemberToAgency(email, demo.agency, "admin"); // the co-owner holds the money and vault grants
      admin = { email, password: made.password, totpSecret: await enrollTotp(email, made.password) };
      // the statement reader's Claude: its stand-in answers with the fixture's truth for that PDF, and nothing for any other
      claude = await startAnthropicMock({ port: ANTHROPIC_MOCK_PORT });
      const pdf = STATEMENT.toString("base64");
      claude.reply = (body) => {
        const sent = (body as { messages?: { content?: { source?: { data?: string } }[] }[] }).messages?.[0]?.content?.[0]?.source?.data;
        return {
          status: 200,
          body: {
            id: "msg_statement", type: "message", role: "assistant", model: body.model, stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 15_000, output_tokens: 2_000 },
            content: [{ type: "text", text: JSON.stringify(sent === pdf ? TRUTH : {}) }],
          },
        };
      };
      const context = await browser.newContext({ viewport: { width, height: 900 } });
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      page = await context.newPage();
      await loginWithMfa(page, admin);
    });
    test.afterAll(async () => {
      test.setTimeout(600_000);
      await page?.context().close();
      await claude?.close();
      await deleteUserByEmail(email); // the membership goes with the user
      if (width === WIDTHS.at(-1)) script("seed-demo", "reset"); // a fresh demo for the specs after
    });

    // Funding HQ from the client's menu; from Agency HQ (where signing in lands), All clients and the client first
    async function fundingHq() {
      if (!/\/clients\/\d+/.test(page.url())) {
        await page.getByRole("link", { name: "All clients" }).click();
        await expect(page).toHaveURL(/\/clients$/, { timeout: PAGE_LOAD_MS });
        await hydrated(page);
        await page.getByRole("main").getByRole("link", { name: CLIENT, exact: true }).click();
        await expect(page).toHaveURL(/\/clients\/\d+$/, { timeout: PAGE_LOAD_MS });
        await hydrated(page);
      }
      await menu(page, "Funding", "Funding HQ");
    }

    test("1. Start a new business funding file from Funding HQ", async () => {
      await step(width, "01-new-file", async () => {
        await fundingHq();
        await page.getByRole("link", { name: "New deal" }).click();
        await expect(page.getByRole("heading", { level: 1 })).toHaveText("New application", { timeout: PAGE_LOAD_MS });
        await hydrated(page);
        await page.getByLabel("First name", { exact: true }).fill(DANA.first);
        await page.getByLabel("Last name", { exact: true }).fill(DANA.last);
        await page.getByLabel("Email", { exact: true }).fill(DANA.email);
        await page.getByLabel("Phone", { exact: true }).fill("(212) 555-0187");
        await page.getByLabel("Share of the business").fill("60");
        await page.getByLabel("Legal business name").fill(BUSINESS);
        await page.getByLabel("Kind of business").selectOption("LLC");
        await page.getByLabel("Industry", { exact: true }).fill("Bakery");
        await page.getByRole("group", { name: "Where the business is" }).getByLabel("State", { exact: true }).selectOption("NY");
        await page.getByLabel("Month", { exact: true }).selectOption("03");
        await page.getByLabel("Year", { exact: true }).fill("2019");
        await page.getByLabel("Average monthly sales").fill("40,000");
        await page.getByLabel("Personal credit score, roughly").selectOption("700-749");
        await page.getByLabel("Amount", { exact: true }).fill("60,000");
        await page.getByLabel("What the money is for").fill("A second oven and a delivery van");
        await page.getByLabel("Kind of funding").selectOption("Term loan");
        await page.getByLabel(INTAKE_WORDS.businessPurpose).check();
        await expect(page.getByRole("region", { name: "Lenders you work with" }).getByRole("listitem")).toHaveCount(3);
        await seen(page, width, "01-new-file-form");
        await page.getByRole("button", { name: "Save the application" }).click();
        await expect(page).toHaveURL(/\/clients\/\d+\/opportunities\/\d+$/, { timeout: PAGE_LOAD_MS });
        await hydrated(page);
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(BUSINESS);
        await expect(page.getByRole("heading", { level: 2, name: "Application started. Dana signs next." })).toBeVisible();
        // W-1 (c), EN942 (3): the headline's step is the page's one primary button; on a copy-link client it reads Get the link (F2-J 7).
        // EN944 (9): found by role and name; no other button or link in main is painted with its fill
        const primary = page.getByRole("region", { name: "Application started. Dana signs next." }).getByRole("link", { name: "Get the link" });
        await expect(primary).toBeVisible();
        const fill = await primary.evaluate((e) => getComputedStyle(e).backgroundColor);
        const filled = await deal(page)
          .getByRole("button")
          .or(deal(page).getByRole("link"))
          .evaluateAll((all, paint) => all.filter((e) => e.checkVisibility() && getComputedStyle(e).backgroundColor === paint).length, fill);
        expect(filled).toBe(1);
        await seen(page, width, "01-new-file");
      });
    });

    test("2. As the client: fill the application, a 40% second owner, one current advance, the 7 initials, sign", async ({ browser }) => {
      test.setTimeout(300_000);
      await step(width, "02-client-application", async () => {
        const apply = await openPhase(page, "Apply");
        await apply.getByRole("button", { name: "Get the link" }).click();
        const url = await copied(apply);
        const client = await visitor(browser, url, width);
        // step 2: what the phone call did not cover; Luis, 40%; one advance the business still pays
        await expect(client.getByRole("heading", { level: 2, name: "Your business" })).toBeVisible({ timeout: PAGE_LOAD_MS });
        await seen(client, width, "02-client-step-2");
        const where = client.getByRole("group", { name: "Where the business is" });
        await where.getByLabel("Business street address").fill("214 Grand Street");
        await where.getByLabel("City", { exact: true }).fill("Brooklyn");
        await where.getByLabel("ZIP code").fill("11211");
        const money = client.getByRole("group", { name: "Money and place of business" });
        await money.getByLabel("Sales in the last 12 months").fill("480,000");
        await money.getByRole("radio", { name: "We rent it" }).check();
        await money.getByRole("radiogroup", { name: "Are the payments up to date?" }).getByRole("radio", { name: "Yes" }).check();
        await money.getByRole("radiogroup", { name: "Are your sales seasonal?" }).getByRole("radio", { name: "No" }).check();
        await money.getByRole("radiogroup", { name: "Do you have loans or advances now?" }).getByRole("radio", { name: "Yes" }).check();
        await money.getByLabel("Lender", { exact: true }).fill("Summit Ridge Capital");
        await money.getByLabel("Balance now").fill("14,200");
        await client.getByRole("button", { name: LINK_COPY.addOwner }).click();
        await client.getByLabel(LINK_COPY.ownerName).fill(`${LUIS.first} ${LUIS.last}`);
        await client.getByLabel(LINK_COPY.ownerEmail).fill(LUIS.email);
        await client.getByLabel(LINK_COPY.ownerShare).fill("40");
        await client.getByRole("button", { name: LINK_COPY.continue }).click();
        // step 3: as the phone call left it
        await expect(client.getByRole("heading", { level: 2, name: "What you need" })).toBeVisible({ timeout: PAGE_LOAD_MS });
        await client.getByRole("button", { name: LINK_COPY.continue }).click();
        // step 4: the statements, a photo ID, the home address and the secure numbers
        await expect(client.getByRole("heading", { level: 2, name: "Statements and your details" })).toBeVisible({ timeout: PAGE_LOAD_MS });
        const item = (title: string) => client.getByRole("listitem").filter({ has: client.getByRole("heading", { name: title }) });
        const statements = item("Business bank statements, last 3 months, all pages");
        await statements.getByLabel("Choose a file").setInputFiles({ name: "Copperline statements Jun-Aug.pdf", mimeType: "application/pdf", buffer: STATEMENT });
        await statements.getByRole("button", { name: /^Upload/ }).click();
        await expect(statements.getByRole("status")).toHaveText("We received your file.", { timeout: PAGE_LOAD_MS });
        const id = item("Your photo ID"); // F2-J (7): her own; Luis's is asked on his own link
        await id.getByLabel("Choose a file").setInputFiles({ name: "Dana driver license.pdf", mimeType: "application/pdf", buffer: PDF });
        await id.getByRole("button", { name: /^Upload/ }).click();
        await expect(id.getByRole("status")).toHaveText("We received your file.", { timeout: PAGE_LOAD_MS });
        const home = client.getByRole("group", { name: "Your home address" });
        await home.getByLabel("Street address").fill("88 Bedford Avenue");
        await home.getByLabel("City", { exact: true }).fill("Brooklyn");
        await home.getByLabel("State", { exact: true }).selectOption("NY");
        await home.getByLabel("ZIP code").fill("11249");
        const details = client.getByRole("region", { name: "Your identity numbers (secure)" });
        await details.getByLabel("Social Security number", { exact: true }).fill("123-45-6789");
        await details.getByLabel("Date of birth").fill("1984-05-02");
        await details.getByLabel("Business EIN").fill("12-3456789");
        await details.getByRole("button", { name: "Save my numbers" }).click();
        await expect(details.getByText("Saved, ending 6789.")).toHaveCount(2, { timeout: PAGE_LOAD_MS });
        await seen(client, width, "02-client-step-4");
        await client.getByRole("button", { name: LINK_COPY.continue }).last().click();
        // step 5: the application and the fee agreement's 7 points, initialled; the permission boxes; the e-records box; the name
        await expect(client.getByRole("heading", { level: 2, name: LINK_COPY.signTitle })).toBeVisible({ timeout: PAGE_LOAD_MS });
        await typeShownCode(client); // ES-2a fix round 1 (item 1): the code first; 4b: shown on the page, as for every demo client
        const sign = client.getByRole("form", { name: LINK_COPY.signTitle });
        const initials = sign.getByLabel(LINK_COPY.agreementInitials);
        await expect(initials).toHaveCount(7);
        for (let n = 0; n < 7; n += 1) await initials.nth(n).fill("DC");
        for (const box of await sign.getByRole("checkbox").all()) await box.check(); // each permission box, and the e-records box
        await sign.getByLabel(LINK_COPY.eRecords).check();
        await sign.getByLabel(LINK_COPY.signature).fill(`${DANA.first} ${DANA.last}`);
        await seen(client, width, "02-client-sign");
        await sign.getByRole("button", { name: LINK_COPY.signSend }).click();
        await expect(client.getByRole("heading", { level: 2, name: "We have your application" })).toBeVisible({ timeout: 60_000 });
        await seen(client, width, "02-client-signed");
        await client.context().close();
        await reload(page);
        await expect(deal(page)).toContainText("Dana signed");
        await seen(page, width, "02-client-application");
      });
    });

    test("3. As the second owner: add details and sign", async ({ browser }) => {
      test.setTimeout(240_000);
      await step(width, "03-owner-signs", async () => {
        const apply = await openPhase(page, "Apply");
        const owners = apply.getByRole("region", { name: "Owners who sign" });
        await owners.getByRole("button", { name: `Ask ${LUIS.first} to add their details and sign` }).click();
        const url = await copied(owners);
        const luis = await visitor(browser, url, width);
        await expect(luis.getByRole("heading", { level: 1 })).toHaveText(LINK_COPY.ownerTitle);
        await luis.getByLabel("Street address").fill("12 Kent Avenue");
        await luis.getByLabel("City", { exact: true }).fill("Brooklyn");
        await luis.getByLabel("State", { exact: true }).selectOption("NY");
        await luis.getByLabel("ZIP code").fill("11249");
        await luis.getByRole("button", { name: LINK_COPY.continue }).click();
        const details = luis.getByRole("region", { name: LINK_COPY.detailsTitle });
        await details.getByLabel(LINK_COPY.ssn, { exact: true }).fill("321-54-9876");
        await details.getByLabel(LINK_COPY.dob).fill("1982-09-14");
        await details.getByRole("button", { name: LINK_COPY.detailsSave }).click();
        await expect(details.getByText("Saved, ending 9876.")).toBeVisible({ timeout: PAGE_LOAD_MS });
        // F2-J (7): his own photo ID, asked on his own link beside his numbers
        const id = luis.getByRole("list", { name: LINK_COPY.ownerDocuments }).getByRole("listitem").filter({ has: luis.getByRole("heading", { name: "Your photo ID" }) });
        await id.getByLabel("Choose a file").setInputFiles({ name: "Luis passport.pdf", mimeType: "application/pdf", buffer: PDF });
        await id.getByRole("button", { name: /^Upload/ }).click();
        await expect(id.getByRole("status")).toHaveText("We received your file.", { timeout: PAGE_LOAD_MS });
        await seen(luis, width, "03-owner-id");
        await luis.getByRole("button", { name: LINK_COPY.continue }).click();
        await expect(luis.getByRole("heading", { level: 2, name: LINK_COPY.signTitle })).toBeVisible({ timeout: PAGE_LOAD_MS });
        await typeShownCode(luis); // ES-2a fix round 1 (item 1): the code first; 4b: shown on the page, as for every demo client
        const sign = luis.getByRole("form", { name: LINK_COPY.signTitle });
        for (const box of await sign.getByRole("checkbox").all()) await box.check(); // each permission box, and the e-records box
        await sign.getByLabel(LINK_COPY.eRecords).check();
        await sign.getByLabel(LINK_COPY.signature).fill(`${LUIS.first} ${LUIS.last}`);
        await seen(luis, width, "03-owner-sign");
        await sign.getByRole("button", { name: LINK_COPY.signSend }).click();
        await expect(luis.getByText(/^You signed your copy on /)).toBeVisible({ timeout: 60_000 });
        await seen(luis, width, "03-owner-signed");
        await luis.context().close();
        await reload(page);
        await openPhase(page, "Apply");
        await expect(page.getByRole("region", { name: "Owners who sign" })).toContainText(/Luis Ortega · 40% · signed/);
        await seen(page, width, "03-owner-signs");
      });
    });

    test("4. Accept the documents, read the statements, confirm the numbers, add a suggested advance", async ({ request }) => {
      test.setTimeout(300_000);
      await step(width, "04-review", async () => {
        const documents = await openPhase(page, "Documents");
        const accept = documents.getByRole("button", { name: /^Accept / });
        await expect(accept).toHaveCount(3); // the statements, Dana's photo ID, and Luis's own from his link (EN944 (9))
        for (let left = await accept.count(); left > 0; left -= 1) {
          await accept.first().click();
          await expect(accept).toHaveCount(left - 1, { timeout: PAGE_LOAD_MS });
        }
        const review = await openPhase(page, "Review");
        await review.getByRole("button", { name: "Read statements" }).click();
        const read = page.getByRole("dialog", { name: "Read 1 statement" });
        await read.getByRole("button", { name: "Read", exact: true }).click();
        await expect(phase(page, "Review").getByRole("status").first()).toContainText("1 statement is waiting to be read.");
        // EN939: the statement reader runs from its scheduled job (pg_cron, every minute, with the worker's secret), which a local stack has no
        // address for. This stands in for that job, as tests/integration/funding-statements.test.ts runs it; it is not a co-owner's action
        for (let run = 0; run < 6; run += 1) {
          const answer = await request.post("/api/statement-worker", { headers: { Authorization: `Bearer ${process.env.WORKER_SECRET}` } });
          expect(answer.status()).toBe(200);
          if (((await answer.json()) as { read: number | null }).read === null) break;
        }
        await reload(page);
        const numbers = await openPhase(page, "Review");
        await expect(numbers).toContainText(/6 to check · 0 of 6 confirmed/);
        await numbers.getByRole("button", { name: "Confirm all", exact: true }).click(); // F2-J (4): one press
        await expect(numbers.getByRole("status").filter({ hasText: "Confirmed 6 numbers as read." })).toBeVisible({ timeout: PAGE_LOAD_MS });
        await expect(numbers).toContainText("6 of 6 confirmed", { timeout: PAGE_LOAD_MS });
        const advances = page.getByRole("region", { name: ADVANCE_WORDS.title });
        await advances.getByRole("button", { name: new RegExp(`^${ADVANCE_WORDS.addSuggestion}: `) }).first().click();
        await expect(advances.getByRole("list", { name: ADVANCE_WORDS.title }).getByRole("listitem")).toHaveCount(2);
        // F2-J (5), "numbers in, lenders lead": the headline leads with the lenders, and the header's button goes where it does
        await reload(page);
        await expect(page.getByRole("heading", { level: 2, name: "3 lenders fit. Send the file next." })).toBeVisible();
        await expect(page.getByRole("button", { name: /^Move to Lenders/ })).toBeVisible();
        // F2-J (7): the signed copies by their title and signer
        const files = (await openPhase(page, "Documents")).getByRole("region", { name: "Files on this deal" }).getByRole("list", { name: "Documents" });
        await expect(files).toContainText(`signed by ${DANA.first} ${DANA.last}`);
        await expect(files).toContainText(`signed by ${LUIS.first} ${LUIS.last}`);
        await seen(page, width, "04-review");
      });
    });

    test("5. Package for the 3 lenders in one press; mark each submitted", async ({ browser }) => {
      test.setTimeout(300_000);
      await step(width, "05-lenders", async () => {
        // tick each lender's Send to, then one press for the three
        const press = async () => {
          const lenders = await openPhase(page, "Lenders");
          for (const name of LENDERS) await lenders.getByRole("checkbox", { name: `${SEND_WORDS.sendTo} ${name}` }).check();
          await lenders.getByRole("button", { name: SEND_WORDS.press(3) }).click();
          const dialog = page.getByRole("dialog", { name: SEND_WORDS.press(3) });
          await expect(dialog).toBeVisible();
          await expect(dialog.getByText(SEND_WORDS.checking)).toHaveCount(0, { timeout: PAGE_LOAD_MS });
          return dialog;
        };
        // F2-J (2): Dana has not allowed the three yet, so the dialog leads with that and its one ask, and offers no package that would fail
        let dialog = await press();
        const waiting = dialog.getByText(`${DANA.first} has not allowed these lenders yet: `);
        for (const name of LENDERS) await expect(waiting).toContainText(name);
        await expect(dialog.getByRole("button", { name: SEND_WORDS.package, exact: true })).toHaveCount(0);
        await seen(page, width, "05-consent-needed");
        // the client agrees to each lender by name on her own page, opened through Copy link (EN938); then the press goes again
        await dialog.getByRole("button", { name: `Ask ${DANA.first} to allow these lenders` }).click();
        const url = await copied(dialog);
        const client = await visitor(browser, url, width);
        const box = client.locator("article").filter({ hasText: LENDERS[0] }).filter({ hasText: LENDERS[1] });
        for (const tick of await box.getByRole("checkbox").all()) await tick.check();
        await seen(client, width, "05-client-allows-lenders");
        await client.getByRole("button", { name: LINK_COPY.confirm }).click();
        await expect(box.getByRole("checkbox")).toHaveCount(0, { timeout: PAGE_LOAD_MS });
        await client.context().close();
        await dialog.getByRole("button", { name: SEND_WORDS.close }).click();
        await reload(page);
        dialog = await press();
        await dialog.getByRole("checkbox", { name: MATCH_WORDS.acknowledge }).check(); // Sample Funding bans double funding: the stacking is acknowledged
        await dialog.getByRole("button", { name: SEND_WORDS.package, exact: true }).click();
        await expect(dialog.getByRole("heading", { name: SEND_WORDS.made(3, 3) })).toBeVisible();
        await seen(page, width, "05-packaged");
        await dialog.getByRole("button", { name: SEND_WORDS.close }).click();
        // each package sent from the lender's portal or the co-owner's mailbox, then Mark submitted on its row
        for (const name of LENDERS) {
          await reload(page);
          const item = submission(await lenderRows(page), name);
          await item.locator("summary", { hasText: PACKAGE_WORDS.open }).click();
          await item.getByRole("region", { name: `Package for ${name}` }).getByRole("button", { name: PACKAGE_WORDS.markSubmitted }).click();
          await expect(item.getByRole("status").filter({ hasText: PACKAGE_WORDS.marked })).toBeVisible({ timeout: PAGE_LOAD_MS });
        }
        await reload(page);
        await lenderRows(page);
        await seen(page, width, "05-lenders");
      });
    });

    test("6. Record two offers in the short form; publish; record the client's choice from a call", async () => {
      test.setTimeout(300_000);
      await step(width, "06-offers", async () => {
        const figures: [string, string, string, string, string][] = [
          ["Example Capital (Demo)", "60000", "58800", "72000", "1385"],
          ["Fictional Lending (Demo)", "55000", "54000", "66000", "1270"],
        ];
        // F2-J (3): Record an offer on each lender's row, one click away; the offer is the lender's answer too. The short form: amount,
        // what reaches the bank, the payback, and the payment and how often (in the form's first group already: W-1 left them blank)
        for (const [name, amount, net, payback, payment] of figures) {
          await reload(page);
          const lenders = await openPhase(page, "Lenders");
          await lenders.getByLabel(`${OFFER_WORDS.addOffer}: ${name}`, { exact: true }).click();
          // the opened form: the one visible "What the lender offers" group, and its Save (the folded forms' are hidden)
          const add = lenders.getByRole("group", { name: OFFER_WORDS.lenderOffers });
          await add.getByLabel("Amount", { exact: true }).fill(amount);
          await add.getByLabel(MONEY_WORDS.net, { exact: true }).fill(net);
          await add.getByLabel("Total payback", { exact: true }).fill(payback);
          await add.getByLabel("Payment amount", { exact: true }).fill(payment);
          await add.getByLabel(OFFER_WORDS.howOften).selectOption({ label: "Weekly" });
          await lenders.getByRole("button", { name: OFFER_WORDS.saveOffer }).click();
          await expect(page.getByRole("article", { name: `Offer from ${name}` })).toContainText(OFFER_WORDS.draft, { timeout: PAGE_LOAD_MS });
        }
        await reload(page);
        let offers = await openPhase(page, "Offers");
        // publish each to Dana's link (the lenders send their own disclosures)
        for (const [name] of figures) {
          const card = offers.getByRole("article", { name: `Offer from ${name}` });
          const publish = await disclosure(card, OFFER_WORDS.publish);
          await publish.getByRole("button", { name: OFFER_WORDS.publishButton }).click();
          await expect(card).toContainText(`On ${DANA.first}'s link`, { timeout: PAGE_LOAD_MS });
        }
        // Dana says yes to Example Capital on a call
        await reload(page);
        offers = await openPhase(page, "Offers");
        const chosen = offers.getByRole("article", { name: "Offer from Example Capital (Demo)" });
        await chosen.getByRole("button", { name: `${OFFER_WORDS.recordChoice}: Example Capital (Demo)` }).click();
        const dialog = page.getByRole("dialog", { name: `What did ${DANA.first} decide?` });
        await dialog.getByRole("radio", { name: OFFER_WORDS.choseThis }).check();
        await dialog.getByLabel(OFFER_WORDS.choiceNote).fill("Said yes to Example Capital on the 3 pm call");
        await seen(page, width, "06-choice");
        await dialog.getByRole("button", { name: OFFER_WORDS.saveChoice }).click();
        await expect(dialog).toBeHidden({ timeout: PAGE_LOAD_MS });
        await expect(chosen).toContainText(OFFER_WORDS.choseOnCall);
        // F2-J (5): the headline's next step and the header's stage button agree: Closing
        await reload(page);
        await expect(page.getByRole("heading", { level: 2, name: `${DANA.first} chose Example Capital (Demo). Move the file to Closing next.` })).toBeVisible();
        await expect(page.getByRole("button", { name: "Move to Closing" })).toHaveCount(2); // the headline's and the header's
        await seen(page, width, "06-offers");
      });
    });

    test("7. Clear a closing condition; Mark funded with Funded on 10 business days back", async () => {
      test.setTimeout(300_000);
      await step(width, "07-funded", async () => {
        // F2-J (5): the move to Closing in one press, from the headline
        const headline = page.getByRole("region", { name: `${DANA.first} chose Example Capital (Demo). Move the file to Closing next.` });
        await headline.getByRole("button", { name: "Move to Closing" }).click();
        // at Closing, the headline's next step is Mark funded (the page reads the move in)
        await expect(page.getByRole("heading", { level: 2, name: `${DANA.first} chose Example Capital (Demo). Mark funded when the money lands.` })).toBeVisible({ timeout: PAGE_LOAD_MS });
        // F2-J (1): Example Capital's condition, added on its row now that Dana chose it, is needed before funding: the headline asks to
        // clear it and Funded lists it under Conditions to fund
        await reload(page);
        let item = submission(await lenderRows(page), "Example Capital (Demo)");
        const add = await disclosure(item, OFFER_WORDS.addStip);
        await add.getByLabel(OFFER_WORDS.stipTitle).fill("A voided business check");
        await add.getByRole("button", { name: OFFER_WORDS.saveStip }).click();
        await expect(item.getByRole("list", { name: OFFER_WORDS.stips })).toContainText("A voided business check", { timeout: PAGE_LOAD_MS });
        await reload(page);
        await expect(page.getByRole("heading", { level: 2, name: `${DANA.first} chose Example Capital (Demo). Clear 1 closing condition next.` })).toBeVisible();
        await expect((await openPhase(page, "Closing")).getByRole("list", { name: "Conditions to fund" })).toContainText("A voided business check");
        await seen(page, width, "07-closing-condition");
        item = submission(await lenderRows(page), "Example Capital (Demo)");
        const change = await disclosure(item, `${OFFER_WORDS.changeStip}: A voided business check`);
        await change.getByLabel(OFFER_WORDS.stipStatus).selectOption({ label: "Cleared" });
        await change.getByRole("button", { name: OFFER_WORDS.saveStip }).click();
        await expect(change).toHaveJSProperty("open", false, { timeout: PAGE_LOAD_MS }); // the form closes once the change is saved
        await reload(page);
        await expect(page.getByRole("heading", { level: 2, name: `${DANA.first} chose Example Capital (Demo). Mark funded when the money lands.` })).toBeVisible();
        // Mark funded: the wire's confirmation, then the day the money arrived, 10 business days back
        const funded = await openMarkFunded(page);
        // 10 business days back on the client's calendar (weekends and US federal holidays out), as the co-owner counts it on a calendar
        const [{ on }] = localQuery<{ on: string }>(
          `select private.add_business_days(private.client_today(c.id), -10)::text as on from public.clients c join public.agencies g on g.id = c.agency_id where g.is_demo and c.name = '${CLIENT}'`,
        ) as [{ on: string }];
        // the walk-through's file has no confirmation yet: it is uploaded here (EN942 (6): one outcome)
        const confirmation = funded.getByRole("region", { name: MONEY_WORDS.confirmation });
        await confirmation.getByLabel("File", { exact: true }).setInputFiles({ name: "Example Capital wire.pdf", mimeType: "application/pdf", buffer: PDF });
        await confirmation.getByRole("button", { name: "Upload" }).click();
        await expect(confirmation).toContainText(MONEY_WORDS.confirmOnFile, { timeout: PAGE_LOAD_MS });
        await funded.getByLabel(MONEY_WORDS.fundedOn).fill(on);
        await expect(funded.getByLabel(MONEY_WORDS.funded, { exact: true })).toHaveValue("60000.00");
        await seen(page, width, "07-mark-funded");
        await funded.getByRole("button", { name: MONEY_WORDS.mark }).click();
        await expect(page.getByRole("status").filter({ hasText: MONEY_WORDS.marked })).toBeVisible({ timeout: PAGE_LOAD_MS });
        await reload(page);
        await expect(page.getByRole("heading", { level: 2, name: /\$6,000 fee/ })).toBeVisible();
        await seen(page, width, "07-funded");
      });
    });

    test("8. Record the bill; see Mark paid's warning; add the late fee; record a part payment, then the rest", async () => {
      test.setTimeout(240_000);
      await step(width, "08-fee-paid", async () => {
        const money = page.getByRole("region", { name: MONEY_WORDS.section });
        const bill = await expand(page, FEE_WORDS.recordBill);
        await bill.getByLabel(FEE_WORDS.reference).fill("FA-W1-001");
        await bill.getByRole("button", { name: FEE_WORDS.save, exact: true }).click();
        await expect(money.getByRole("status")).toHaveText(FEE_WORDS.billSaved);
        // the day the client paid: today, on the client's calendar (New York), typed as the co-owner types it
        const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
        let paid = await expand(page, FEE_WORDS.markPaid);
        await expect(paid.getByLabel(FEE_WORDS.paidOn)).toHaveValue(today); // F2-J (6): it starts at today
        await paid.getByRole("button", { name: FEE_WORDS.savePayment }).click();
        const warning = paid.getByRole("alert").filter({ has: page.getByRole("button", { name: FEE_WORDS.addFirst }) });
        await expect(warning).toBeVisible({ timeout: PAGE_LOAD_MS });
        await seen(page, width, "08-late-fee-warning");
        await warning.getByRole("button", { name: FEE_WORDS.addFirst }).click();
        await paid.getByLabel(FEE_WORDS.amountNow).fill("3000");
        await paid.getByRole("button", { name: FEE_WORDS.savePayment }).click();
        await expect(money).toContainText(FEE_WORDS.partPaid, { timeout: PAGE_LOAD_MS });
        await reload(page);
        paid = await expand(page, FEE_WORDS.markPaid);
        await expect(paid.getByLabel(FEE_WORDS.paidOn)).toHaveValue(today);
        await paid.getByRole("button", { name: FEE_WORDS.savePayment }).click();
        await expect(page.getByRole("region", { name: MONEY_WORDS.section }).getByRole("status")).toHaveText(FEE_WORDS.paidSaved(0));
        await reload(page);
        await expect(page.getByRole("heading", { level: 2, name: /Fee paid/ })).toBeVisible();
        await seen(page, width, "08-fee-paid");
      });
    });

    // steps 9 and 10 open the seeded files from Funding HQ, as the co-owner finds them; 11 and 12 from Contacts
    test("9. On the seeded funded file: confirm the balance, email about a renewal, start the renewal", async () => {
      test.setTimeout(240_000);
      await step(width, "09-renewal", async () => {
        await fundingHq();
        await page.getByRole("region", { name: /^Needs you/ }).getByRole("link", { name: /^Open the file: .*Roaster expansion: Calloway$/ }).click();
        await hydrated(page);
        await page.getByRole("button", { name: RENEWAL_WORDS.confirm }).click();
        const dialog = page.getByRole("dialog", { name: RENEWAL_WORDS.confirm });
        await dialog.getByLabel(RENEWAL_WORDS.balance("Sample Funding (Demo)")).fill("23,200");
        await dialog.getByRole("button", { name: RENEWAL_WORDS.save }).click();
        await expect(dialog).toBeHidden();
        await page.getByRole("button", { name: RENEWAL_WORDS.email("Rosa") }).click();
        const email = page.getByRole("dialog", { name: RENEWAL_WORDS.email("Rosa") });
        await seen(page, width, "09-renewal-email");
        await email.getByRole("button", { name: "Send", exact: true }).click();
        await expect(email).toBeHidden({ timeout: PAGE_LOAD_MS });
        await page.getByRole("button", { name: RENEWAL_WORDS.start }).click();
        await page.waitForURL((u) => /\/opportunities\/\d+$/.test(u.pathname), { timeout: PAGE_LOAD_MS });
        await hydrated(page);
        await expect(page.getByRole("heading", { level: 2, name: /^Renewal of/ })).toBeVisible();
        await seen(page, width, "09-renewal");
      });
    });

    test("10. On the seeded closed file: record Nothing found at midway; the watch stays open", async () => {
      await step(width, "10-watch", async () => {
        await fundingHq();
        await page.getByRole("region", { name: WATCH_WORDS.title }).getByRole("link", { name: /Wren Landscape Supply/ }).click();
        await hydrated(page);
        await page.getByRole("link", { name: WATCH_WORDS.record }).click();
        const panel = page.getByRole("region", { name: WATCH_WORDS.dialog });
        await panel.getByLabel(WATCH_WORDS.nothing).check();
        await panel.getByRole("button", { name: WATCH_WORDS.save }).click();
        await expect(panel.getByRole("status")).toContainText("The watch stays open");
        // F2-J (7): the headline names the next check and its day, and Record what you found waits for it
        await reload(page);
        await expect(page.getByRole("heading", { level: 2, name: /Last check due [A-Z][a-z]{2} \d{1,2}, \d{4}\.$/ })).toBeVisible();
        await expect(page.getByRole("link", { name: WATCH_WORDS.record })).toHaveCount(0);
        await seen(page, width, "10-watch");
      });
    });

    test("11. On the declined file: email the growth steps; set a recheck date", async () => {
      await step(width, "11-growth", async () => {
        await contact(page, "Ines Farraday");
        await page.getByRole("main").getByRole("link", { name: /^Wide-format printer/ }).first().click();
        await expect(page.getByRole("heading", { level: 1 })).toHaveText("Farraday Print Shop LLC (Demo)", { timeout: PAGE_LOAD_MS });
        await hydrated(page);
        await expect(page.getByRole("heading", { level: 2, name: GROWTH_WORDS.title("Farraday Print Shop LLC (Demo)", false) })).toBeVisible();
        await page.getByRole("button", { name: GROWTH_WORDS.email("Ines") }).click();
        const dialog = page.getByRole("dialog", { name: GROWTH_WORDS.email("Ines") });
        await dialog.getByRole("button", { name: "Send", exact: true }).click();
        await expect(dialog).toBeHidden({ timeout: PAGE_LOAD_MS });
        const card = page.getByRole("region", { name: GROWTH_WORDS.title("Farraday Print Shop LLC (Demo)", false) });
        const day = new Date(Date.now() + 120 * 86_400_000).toISOString().slice(0, 10);
        await card.getByLabel("Check again on").fill(day);
        await card.getByRole("button", { name: GROWTH_WORDS.recheck(day) }).click();
        await expect(card.getByRole("status")).toContainText("Added the task");
        await seen(page, width, "11-growth");
      });
    });

    test("12. Type a credit score in the readiness inputs on the applicant's contact page; see it on the card", async () => {
      await step(width, "12-credit-score", async () => {
        await contact(page, `${DANA.first} ${DANA.last}`);
        const card = page.getByRole("region", { name: READINESS_WORDS.title });
        const inputs = await disclosure(card, READINESS_WORDS.update);
        await inputs.getByLabel("Score", { exact: true }).fill("721");
        await inputs.getByLabel("Score bureau").selectOption({ index: 1 });
        await inputs.getByLabel("Score model").fill("FICO 8");
        await seen(page, width, "12-score-typed");
        await inputs.getByRole("button", { name: READINESS_WORDS.save }).click();
        await expect(card).toContainText(/Score on file.*721/, { timeout: PAGE_LOAD_MS });
        // F2-J (2): the press asked the consent first, so no "Get the client's application authorization" task was made
        await expect(page.getByRole("main")).not.toContainText("Get the client's application authorization");
        await seen(page, width, "12-credit-score");
      });
    });
  });
}
