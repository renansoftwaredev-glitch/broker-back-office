import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { type MockResendAccount, type ResendMock, startResendMock } from "../integration/mocks/resend";
import { RESEND_MOCK_PORT } from "./app-url";
import { type Credentials, expectInvoiceRow, hydrated, loginWithMfa, menuAction } from "./helpers";
import { addContact, createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp, seedSigningSender } from "./users";

// Estimates with accept and decline (engine Task 36). This spec's own owner joins the suite's single agency, with an HVAC client (email
// through the Resend mock). The owner makes an estimate in the invoice editor ("New estimate": a 30% deposit and two payments, counted from
// the day it is accepted) and sends it; the customer opens its link on a phone at 375 px with no session and accepts it with one button,
// and the page links the invoice it made, split as the estimate said; a second estimate is declined with a reason the owner then reads.
const ownerEmail = "e2e-estimates-owner@example.com";
const CLIENT = "E2E Estimates";
const DOMAIN = "mail.e2e-estimates.example.test";
let owner: Credentials;
let clientId = 0;
let contactId = 0;
let resend: ResendMock;
let account: MockResendAccount;

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}
async function axe(page: Page) {
  const { violations } = await new AxeBuilder({ page }).exclude("nextjs-portal").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
}
const invoicesOf = (page: Page) => page.getByRole("region", { name: "Invoices" });
const linkIn = (text: string) => /https?:\/\/\S+\/e\/[A-Za-z0-9_-]{43}/.exec(text)![0];

// "New estimate", its lines, then "Send as estimate"; returns its number and the link the email carries
async function sendEstimate(page: Page, what: string, price: string, split: boolean): Promise<{ number: string; link: string }> {
  const invoices = invoicesOf(page);
  await invoices.getByRole("button", { name: "New estimate" }).click();
  const editor = page.getByRole("dialog", { name: "New estimate" });
  await expect(editor.getByRole("radio", { name: "Estimate" })).toBeChecked();
  await expect(editor.getByRole("heading", { level: 2 })).toHaveText("New estimate for Ivy Estimate"); // Task 92-5 (C89)
  await editor.getByLabel("Line 1: what it is").fill(what);
  await editor.getByLabel("Line 1: price").fill(price);
  await expect(editor.getByRole("radio", { name: "Repeat" })).toHaveCount(0); // an estimate is never repeated
  if (split) {
    await editor.getByText("Split into payments").click();
    await expect(editor.getByLabel("Deposit due")).toHaveCount(0); // its dates count from the day it is accepted
    const table = editor.getByRole("table", { name: "The payments the customer sees" });
    await expect(table.getByRole("row").nth(1)).toContainText("When accepted");
    await expect(table.getByRole("row").nth(2)).toContainText("30 days after");
    await expect(editor.getByText("If accepted, in 3 payments: $900.00 due that day, then 2 of $1,050.00, 30 days apart.")).toBeVisible();
  }
  await expect(editor.getByLabel("Valid until (optional)")).toBeVisible();
  await expect(editor.getByLabel("Title")).toHaveValue("Estimate");
  await editor.getByRole("button", { name: "Send as estimate" }).click();
  const notice = invoices.getByText(/^EST-\d{4} was sent by email\.$/);
  await expect(notice).toBeFocused();
  const number = (await notice.textContent())!.match(/EST-\d{4}/)![0];
  const mail = account.emails.at(-1)!;
  expect(mail.subject).toBe(`Estimate ${number} from ${CLIENT}`);
  return { number, link: linkIn(mail.text) };
}

test.describe.serial("estimates", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT);
    resend = await startResendMock({ port: RESEND_MOCK_PORT });
    account = resend.addAccount();
    account.domains.push({ id: "00000000-0000-4000-8000-000000000361", name: DOMAIN, status: "verified", records: [], dnsAdded: true, verifyCalls: 0 });
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "hvac");
    contactId = await addContact(clientId, "Ivy", "Estimate");
    await seedSigningSender(clientId, contactId, "ivy.estimate@example.test", { key: account.key, from: `billing@${DOMAIN}` });
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await resend?.close();
    await deleteUserByEmail(ownerEmail);
  });

  test("a customer accepts an estimate from its link; the URL holds only the token; axe passes at 375 px", async ({ page, browser }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/contacts/${contactId}`);
    const { number, link } = await sendEstimate(page, "Furnace replacement", "3000", true);
    const row = invoicesOf(page).getByRole("listitem").filter({ hasText: "Furnace replacement" }).first();
    await expect(row).toContainText("Estimate");
    await expectInvoiceRow(row, "Open", /\$3,000\.00 · valid until .* · a 30% deposit, then 2 payments/);
    await expect(row.getByRole("button", { name: `Record a payment on ${number}` })).toHaveCount(0); // an estimate takes no payment
    // Task 98-2b: Withdraw waits in the estimate's ⋮ menu
    await row.getByRole("button", { name: `Actions for ${number}` }).click();
    // the menu first (Task 92-12, as C139): it opens a moment after the click, and the check that an item is missing passed on no menu at all
    await expect(page.getByRole("menuitem", { name: `Withdraw ${number}` })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: `Record a payment on ${number}` })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0); // closed (the page behind an open menu is hidden from assistive tech)
    await axe(page);
    // Task 92-5 (C97): an open estimate is extended from its ⋮, valid for the client's default days more
    await menuAction(page, `Actions for ${number}`, `Extend ${number}`);
    await expect(invoicesOf(page).getByText(new RegExp(`^${number} is now valid until [A-Z][a-z]{2} \\d{1,2}, \\d{4}\\.$`))).toBeFocused();

    // the customer, on a phone, with no session: the token is the only check
    const phone = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
    const customer = await phone.newPage();
    try {
      await customer.goto(link);
      await expect(customer.getByRole("heading", { level: 1 })).toHaveText(`Estimate ${number}`);
      const body = customer.locator("main");
      for (const words of [CLIENT, "Ivy Estimate", "Furnace replacement", "Total$3,000.00", "If you accept, you pay in 3 payments", "A deposit of $900.00 (30%), due when you accept"]) {
        await expect(body).toContainText(words);
      }
      expect(await customer.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375); // no sideways scroll
      await axe(customer);
      await customer.getByRole("button", { name: "Accept the estimate" }).click(); // one button
      await expect(customer.getByRole("status")).toContainText("You accepted this estimate on");
      expect(customer.url()).toBe(link); // back on the page: the address holds only the token
      await axe(customer);
      await customer.getByRole("link", { name: /^View and pay invoice / }).click();
      await expect(customer.getByRole("heading", { level: 1 })).toHaveText(/^Invoice \S+$/);
      await expect(customer.getByRole("table", { name: "The payments of this invoice" }).getByRole("row")).toHaveCount(4); // the header and 3 payments
    } finally {
      await phone.close();
    }

    // the owner's list: accepted, and the invoice it became
    await page.reload();
    await hydrated(page);
    await expect(invoicesOf(page).getByRole("listitem").filter({ hasText: number }).first()).toContainText(/Accepted .* · became invoice/);
  });

  test("a customer declines an estimate with a reason; the owner reads it", async ({ page, browser }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/contacts/${contactId}`);
    const { number, link } = await sendEstimate(page, "Duct cleaning", "400", false);
    const phone = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
    const customer = await phone.newPage();
    try {
      await customer.goto(link);
      await customer.getByText("Decline it").click();
      await customer.getByLabel(`Tell ${CLIENT} why (optional)`).fill("We went with a smaller job for now.");
      await customer.getByRole("button", { name: "Decline the estimate" }).click();
      await expect(customer.getByRole("status")).toContainText("You declined this estimate on");
      await expect(customer.getByRole("button", { name: "Accept the estimate" })).toHaveCount(0);
      await axe(customer);
    } finally {
      await phone.close();
    }
    await page.reload();
    await hydrated(page);
    const row = invoicesOf(page).getByRole("listitem").filter({ hasText: number }).first();
    await expect(row).toContainText("Declined");
    await expect(row).toContainText("Their reason: “We went with a smaller job for now.”");
    // Task 92-5 (C97): a declined estimate's next action is a copy, a new draft estimate
    await row.getByRole("button", { name: `Make a copy of ${number}` }).click();
    const notice = invoicesOf(page).getByText(new RegExp(`^EST-\\d{4} was made as a draft from ${number}\\.$`));
    await expect(notice).toBeFocused();
    const copy = (await notice.textContent())!.match(/EST-\d{4}/)![0];
    await expectInvoiceRow(invoicesOf(page).getByRole("listitem").filter({ hasText: copy }).first(), "Draft", /\$400\.00 · valid until /);
  });
});
