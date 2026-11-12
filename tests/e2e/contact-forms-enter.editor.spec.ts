import { mkdirSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { type MockResendAccount, type ResendMock, startResendMock } from "../integration/mocks/resend";
import { startStripeMock, type StripeMock } from "../integration/mocks/stripe";
import { RESEND_MOCK_PORT, STRIPE_MOCK_PORT, STRIPE_TEST } from "./app-url";
import { type Credentials, headerPanel, hydrated, localQuery, loginWithMfa } from "./helpers";
import { addContact, connectStripeAccount, createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp, seedSigningSender } from "./users";

// Task QF-6 fix round 1 (review concern c): the contact page's two other forms that send to the customer never send on Enter, as the invoice
// editor. "Request a payment": Enter in the amount, in what it is for, and on the Email choice sends no payment request. "Send a message":
// Enter in the subject sends no email. In each, nothing is sent or recorded, also after a reload; then a press of Send sends, and after a
// reload the request or the message is on the contact's Activity (and the request in its Invoices), where it shows today. Real input only:
// clicks and page.keyboard. This spec's own owner joins the suite's single agency, with an HVAC client whose email goes to the Resend mock and
// whose payment links come from its own Stripe account in the Stripe mock. Screenshots for the design record.
const ownerEmail = "e2e-qf6-forms-owner@example.com";
const CLIENT = "E2E QF6 Forms";
const DOMAIN = "mail.e2e-qf6-forms.example.test";
const ACCOUNT = "acct_e2eqf6forms0001";
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/qf-6"; // the ledger's design record: never staged
let owner: Credentials;
let clientId = 0;
let contactId = 0;
let resend: ResendMock;
let account: MockResendAccount;
let stripe: StripeMock;

// what reached the contact: the messages recorded, the payment links made, the emails sent
const sentSoFar = () => ({
  messages: localQuery<{ n: number }>(`select count(*)::int as n from public.messages where client_id = ${clientId} and contact_id = ${contactId}`)[0]!.n,
  links: localQuery<{ n: number }>(`select count(*)::int as n from public.invoices where client_id = ${clientId} and kind = 'payment_link'`)[0]!.n,
  emails: account.emails.length,
});
async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}-${test.info().project.name}.png`, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
async function open(page: Page) {
  await page.goto(`/clients/${clientId}/contacts/${contactId}`);
  await hydrated(page);
}
async function typeInto(page: Page, field: Locator, text: string) {
  await field.click();
  await page.keyboard.type(text);
}
const activity = (page: Page) => page.getByRole("region", { name: "Activity" });
const requestForm = (page: Page) => page.getByRole("region", { name: "Invoices" }).locator("details", { has: page.locator("summary", { hasText: "Request a payment" }) });

test.describe("Enter never sends a payment request or a message", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT);
    resend = await startResendMock({ port: RESEND_MOCK_PORT });
    account = resend.addAccount();
    account.domains.push({ id: "00000000-0000-4000-8000-000000000607", name: DOMAIN, status: "verified", records: [], dnsAdded: true, verifyCalls: 0 });
    stripe = await startStripeMock({ port: STRIPE_MOCK_PORT, key: STRIPE_TEST.key });
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "hvac");
    contactId = await addContact(clientId, "Pia", "Forms"); // no phone: both forms start on email
    await seedSigningSender(clientId, contactId, "pia.forms@example.test", { key: account.key, from: `billing@${DOMAIN}` });
    await connectStripeAccount(clientId, ACCOUNT);
    stripe.connected.add(ACCOUNT);
    localQuery(
      `insert into public.payment_settings (client_id, default_provider) values (${clientId}, 'stripe') on conflict (client_id) do update set default_provider = excluded.default_provider returning client_id`,
    );
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await resend?.close();
    await stripe?.close();
    await deleteUserByEmail(ownerEmail);
  });

  test("Request a payment at 1440: Enter in its fields and on Email sends nothing, also after a reload; Send sends", async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await open(page);
    const before = sentSoFar();
    let form = requestForm(page);
    await form.locator("summary").click();
    await typeInto(page, form.getByLabel("Amount", { exact: true }), "75");
    await typeInto(page, form.getByLabel("What it is for"), "Duct sealing");
    for (const field of [form.getByLabel("Amount", { exact: true }), form.getByLabel("What it is for"), form.getByRole("radio", { name: "Email" })]) {
      await field.click();
      await page.keyboard.press("Enter");
    }
    await page.waitForTimeout(3_000); // a send set off by the Enter answers inside this
    await shot(page, "request-payment-after-enter-1440");
    await expect(form.getByRole("status")).toHaveText("");
    await expect(form.getByRole("alert")).toHaveCount(0);
    expect(sentSoFar()).toEqual(before);
    expect(stripe.links.size).toBe(0);
    await page.reload();
    await hydrated(page);
    await expect(activity(page)).not.toContainText("Payment request");
    await expect(page.getByRole("region", { name: "Invoices" })).not.toContainText("Duct sealing");

    // Send sends; after a reload the request is on the Activity and in the Invoices
    form = requestForm(page);
    await form.locator("summary").click();
    await typeInto(page, form.getByLabel("Amount", { exact: true }), "75");
    await typeInto(page, form.getByLabel("What it is for"), "Duct sealing");
    await form.getByRole("button", { name: "Send", exact: true }).click();
    await expect(form.getByRole("status")).toHaveText("Sent.");
    expect(sentSoFar()).toEqual({ messages: before.messages + 1, links: before.links + 1, emails: before.emails + 1 });
    await page.reload();
    await hydrated(page);
    await expect(activity(page)).toContainText("Payment request: Duct sealing · Sent");
    await expect(page.getByRole("region", { name: "Invoices" })).toContainText("Duct sealing");
  });

  test("Send a message at 390: Enter in the subject sends nothing, also after a reload; Send sends", async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await loginWithMfa(page, owner);
    await open(page);
    const before = sentSoFar();
    await page.getByRole("button", { name: "Send a message", exact: true }).click();
    let panel = await headerPanel(page, "Send a message");
    await expect(panel.getByRole("radio", { name: "Email" })).toBeChecked(); // no phone: email
    await typeInto(page, panel.getByLabel("Subject"), "Visit booked");
    await typeInto(page, panel.getByLabel("Message"), "Your visit is on Friday.");
    await panel.getByLabel("Subject").click();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(3_000);
    await shot(page, "send-message-after-enter-390");
    await expect(panel).toBeVisible();
    await expect(panel.getByRole("status")).toHaveText("");
    expect(sentSoFar()).toEqual(before);
    await page.reload();
    await hydrated(page);
    await expect(activity(page)).not.toContainText("Visit booked");

    await page.getByRole("button", { name: "Send a message", exact: true }).click();
    panel = await headerPanel(page, "Send a message");
    await typeInto(page, panel.getByLabel("Subject"), "Visit booked");
    await typeInto(page, panel.getByLabel("Message"), "Your visit is on Friday.");
    await panel.getByRole("button", { name: "Send", exact: true }).click();
    await expect(panel.getByRole("status")).toHaveText("Sent.");
    expect(sentSoFar()).toEqual({ ...before, messages: before.messages + 1, emails: before.emails + 1 });
    await page.reload();
    await hydrated(page);
    await expect(activity(page)).toContainText("Visit booked · Sent");
  });
});
