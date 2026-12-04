import { createHmac } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { startAnetMock } from "../integration/mocks/authorizenet";
import { startGoogleMock } from "../integration/mocks/google";
import { type MockResendAccount, startResendMock } from "../integration/mocks/resend";
import { startStripeMock, type StripeMock } from "../integration/mocks/stripe";
import { ANET_MOCK_PORT, GOOGLE_MOCK_PORT, GOOGLE_TEST_CLIENT, RESEND_MOCK_PORT, STRIPE_MOCK_PORT, STRIPE_TEST } from "./app-url";
import { type Credentials, expectInvoiceRow, headerPanel, hydrated, localQuery, loginWithMfa, menuAction, openConnection } from "./helpers";
import {
  addContact, connectGoogleWithToken, connectionOf, connectStripeAccount, createMember, createPackClient, dealStage, deleteClientsNamed, deleteUserByEmail, enrollTotp, paymentDefault,
  seedInvoicedDeals, seedProviderInvoice, seedSigningSender, seedSubscription,
} from "./users";

// Invoices and payments by hand (engine Task 24). This spec's own owner and staff member (each with a TOTP factor of their own) join the
// suite's single agency, with an HVAC client whose contact has two deals and an open invoice on each. Staff record cash in two clicks after
// typing the amount ("Record a payment", "Save"), and the deal shows Paid and the timeline line without a reload; the owner sets the
// default provider (owners and admins only); a deal page lists that deal's invoices only (GHL row B21).
const ownerEmail = "e2e-payments-owner@example.com";
const staffEmail = "e2e-payments-staff@example.com";
const CLIENT = "E2E Payments";
const FUNDING = "E2E Payments Funding";
const CREDIT = "E2E Payments Credit";
const ACCOUNT = "acct_e2epayments0001"; // the client's own Stripe account (Task 26), in the Stripe mock on STRIPE_MOCK_PORT
let owner: Credentials;
let staff: Credentials;
let clientId = 0;
let fundingId = 0; // made by the funding test below; Authorize.net's test uses it
const MOVED = "E2E Payments moved to credit repair"; // C01's client
let seeded: Awaited<ReturnType<typeof seedInvoicedDeals>>;
let stripe: StripeMock;

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}

async function axe(page: Page) {
  const { violations } = await new AxeBuilder({ page }).exclude("nextjs-portal").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
}

test.describe.serial("payments", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    await deleteClientsNamed(FUNDING);
    await deleteClientsNamed(CREDIT);
    await deleteClientsNamed(MOVED);
    stripe = await startStripeMock({ port: STRIPE_MOCK_PORT, key: STRIPE_TEST.key });
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "hvac");
    const assigned = await createMember(staffEmail, { role: "staff", clientIds: [clientId] });
    staff = { email: staffEmail, password: assigned.password, totpSecret: await enrollTotp(staffEmail, assigned.password) };
    seeded = await seedInvoicedDeals(clientId);
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteClientsNamed(FUNDING);
    await deleteClientsNamed(CREDIT);
    await deleteClientsNamed(MOVED);
    await stripe?.close();
    await deleteUserByEmail(staffEmail);
    await deleteUserByEmail(ownerEmail);
  });

  test("staff record a cash payment and the deal shows Paid", async ({ page }) => {
    await loginWithMfa(page, staff);
    await open(page, `/clients/${clientId}/opportunities/${seeded.deals[0]}`);
    const invoices = page.getByRole("region", { name: "Invoices" });
    const [number] = seeded.numbers;
    await expect(invoices).toContainText(`${number} · Furnace repair`);
    await expectInvoiceRow(invoices.getByRole("listitem").filter({ hasText: number }).first(), "Due", "$1,250.00 · paid $0.00"); // as Payments says it (98-2 review I-4)
    const record = invoices.getByRole("button", { name: `Record a payment on ${number}` });
    const amount = invoices.getByLabel("Amount paid", { exact: true });
    // the form opens on the amount, and Cancel gives focus back to the button (WCAG 2.4.3)
    await record.click();
    await expect(amount).toBeFocused();
    await invoices.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(record).toBeFocused();
    await record.click(); // 1
    await expect(amount).toHaveValue("1250.00"); // the amount due is there already
    await amount.fill("1250");
    await expect(invoices.getByLabel("Paid by")).toHaveValue("cash");
    await axe(page);
    await invoices.getByRole("button", { name: "Save", exact: true }).click(); // 2
    await expect(invoices.getByText(`${number}: $1,250.00 recorded.`)).toBeFocused(); // the button is gone: focus is on what happened
    await expectInvoiceRow(invoices.getByRole("listitem").filter({ hasText: number }).first(), "Paid", "$1,250.00 · paid $1,250.00");
    await expect(invoices).toContainText("$1,250.00 by cash");
    // the deal is won, and its history has the payment, without a reload
    await expect(page.getByRole("region", { name: "History" })).toContainText("Payment received: $1,250.00 (Manual)");
    await expect(invoices.getByRole("button", { name: `Record a payment on ${number}` })).toHaveCount(0);
    // staff do not remove payments: owners and admins do
    await expect(invoices.getByRole("button", { name: /^Remove the/ })).toHaveCount(0);
    expect((await dealStage(seeded.deals[0])).status).toBe("won"); // in its pipeline's won stage (HVAC calls it Sold)
    await page.reload();
    await expect(page.locator('[data-slot="status-badge"]').filter({ hasText: /^Won$/ }).first()).toBeVisible();
  });

  test("an owner sets the default provider to Manual", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/settings/payments`);
    const tab = page.getByRole("navigation", { name: "Settings pages" }).getByRole("link", { name: "Payment settings", exact: true }); // QA-1 fix round 1, I1
    await expect(tab).toHaveAttribute("aria-current", "page");
    const provider = page.getByLabel("Default payment provider");
    await expect(provider.locator("option")).toHaveText(["Manual (cash, check)"]); // nothing else is connected
    await provider.selectOption({ label: "Manual (cash, check)" });
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
    expect(await paymentDefault(clientId)).toBe("manual");
    await axe(page);
  });

  test("staff see no Payments tab and cannot open it", async ({ page }) => {
    await loginWithMfa(page, staff);
    await open(page, `/clients/${clientId}/settings/locations`);
    await expect(page.getByRole("navigation", { name: "Settings pages" }).getByRole("link", { name: "Payment settings", exact: true })).toHaveCount(0);
    const response = await page.goto(`/clients/${clientId}/settings/payments`);
    expect(response?.status()).toBe(404);
  });

  test("a deal page lists only that deal's invoices", async ({ page }) => {
    await loginWithMfa(page, owner);
    const [first, second] = seeded.numbers;
    await open(page, `/clients/${clientId}/opportunities/${seeded.deals[1]}`);
    const invoices = page.getByRole("region", { name: "Invoices" });
    await expect(invoices).toContainText(`${second} · AC install`);
    await expect(invoices).not.toContainText(first);
    // the contact page lists both, newest first
    await open(page, `/clients/${clientId}/contacts/${seeded.contactId}`);
    await expect(page.getByRole("region", { name: "Invoices" }).getByRole("list", { name: "Invoices" }).locator("> li")).toHaveCount(2);
    // an owner can remove the cash payment recorded by mistake
    await open(page, `/clients/${clientId}/opportunities/${seeded.deals[0]}`);
    page.once("dialog", (dialog) => void dialog.accept());
    await expect(page.getByRole("button", { name: `Remove the $1,250.00 payment on ${first}` })).toHaveCount(0); // in the invoice's ⋮ (98-2 review M-7)
    await menuAction(page, `Actions for ${first}`, `Remove the $1,250.00 payment on ${first}`);
    await expect(page.getByText(`${first}: the $1,250.00 payment was removed.`)).toBeFocused(); // the button is gone (Task 24 review, EN160c)
    await expectInvoiceRow(page.getByRole("region", { name: "Invoices" }).getByRole("listitem").filter({ hasText: first }).first(), "Due", "$1,250.00 · paid $0.00");
    await expect(page.getByRole("region", { name: "History" })).toContainText("Payment removed: $1,250.00 (Manual), recorded by mistake");
  });

  // Task 26: the owner chooses Stripe (connected on the client's own account) as the default in one select, then makes an invoice. Task 34a:
  // it is a draft until it is sent (the next test sends it), so nothing reaches Stripe yet
  test("an owner chooses Stripe as default and makes an invoice, a draft until it is sent", async ({ page }) => {
    await connectStripeAccount(clientId, ACCOUNT);
    stripe.connected.add(ACCOUNT);
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/settings/payments`);
    const provider = page.getByLabel("Default payment provider");
    await expect(provider.locator("option")).toHaveText(["Manual (cash, check)", "Stripe"]);
    await provider.selectOption({ label: "Stripe" });
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
    expect(await paymentDefault(clientId)).toBe("stripe");

    await open(page, `/clients/${clientId}/contacts/${seeded.contactId}`);
    const invoices = page.getByRole("region", { name: "Invoices" });
    await invoices.getByRole("button", { name: "New invoice" }).click(); // Task 34b: the invoice editor
    const editor = page.getByRole("dialog", { name: "New invoice" });
    await editor.getByLabel("Line 1: what it is").fill("Duct cleaning");
    await editor.getByLabel("Line 1: price").fill("300");
    await editor.getByRole("button", { name: "Save draft" }).click();
    await expect(invoices.getByText(/ saved as a draft \(\$300\.00\)\.$/)).toBeFocused();
    await expect(invoices).toContainText("Duct cleaning");
    await expectInvoiceRow(invoices.getByRole("listitem").filter({ hasText: "Duct cleaning" }).first(), "Draft", "$300.00");
    await expect(invoices.getByRole("link", { name: /^Pay link for/ })).toHaveCount(0);
    expect([...stripe.invoices.values()].filter((i) => i.account === ACCOUNT)).toEqual([]);
    await axe(page);
  });

  // Task 38: "Request a payment" is three fields and Send; the email carries the client's own Stripe payment link, and the timeline shows it.
  // "Send a message": a text the sending rules refuse (no SMS consent) says why and offers the email in one click. Email goes through the
  // Resend mock (the app was started with RESEND_BASE_URL pointing at it).
  test("staff request a payment by email from the contact page", async ({ page, browser }) => {
    const resend = await startResendMock({ port: RESEND_MOCK_PORT });
    try {
      const domain = "mail.e2e-payments.example.test";
      const account: MockResendAccount = resend.addAccount();
      account.domains.push({ id: "00000000-0000-4000-8000-000000000038", name: domain, status: "verified", records: [], dnsAdded: true, verifyCalls: 0 });
      await seedSigningSender(clientId, seeded.contactId, "pia.payments@example.test", { key: account.key, from: `billing@${domain}` });
      await loginWithMfa(page, staff);
      await open(page, `/clients/${clientId}/contacts/${seeded.contactId}`);

      const invoices = page.getByRole("region", { name: "Invoices" });
      const request = invoices.locator("details", { has: page.locator("summary", { hasText: "Request a payment" }) });
      await request.locator("summary").click();
      await request.getByLabel("Amount", { exact: true }).fill("75");
      await request.getByLabel("What it is for").fill("Duct sealing");
      await expect(request.getByRole("radio", { name: "Email" })).toBeChecked(); // Pia has no phone number: email is chosen
      await request.getByRole("button", { name: "Send", exact: true }).click();
      await expect(request.getByRole("status")).toHaveText("Sent.");
      const link = [...stripe.links.values()].find((l) => l.account === ACCOUNT)!;
      expect(account.emails.at(-1)).toMatchObject({ to: ["pia.payments@example.test"], subject: "Payment request: Duct sealing" });
      expect(account.emails.at(-1)!.text).toContain(link.url);
      expect(account.emails.at(-1)!.text).toContain("$75.00");
      const timeline = page.getByRole("region", { name: "Activity" });
      await expect(timeline).toContainText("Payment request: Duct sealing · Sent");
      await expect(invoices).toContainText("Duct sealing");
      await axe(page);

      // a text with no SMS consent: the reason, and the email in one click
      // Task 98-2b: Send a message is the header's primary button; its form opens under the header
      await page.getByRole("button", { name: "Send a message", exact: true }).click();
      const message = await headerPanel(page, "Send a message");
      await message.getByRole("radio", { name: "Text" }).check();
      await message.getByLabel("Message").fill("Your duct sealing is booked for Friday.");
      await message.getByRole("button", { name: "Send", exact: true }).click();
      await expect(message.getByRole("alert")).toHaveText("This contact has not agreed to texts. Send it by email instead?");
      await message.getByRole("button", { name: "Send it by email" }).click();
      await expect(message.getByRole("status")).toHaveText("Sent.");
      await expect(message.getByRole("status")).toBeFocused(); // the button is gone: focus is on what happened
      expect(account.emails.at(-1)).toMatchObject({ to: ["pia.payments@example.test"], subject: "Your duct sealing is booked for Friday." });
      await expect(timeline).toContainText("Your duct sealing is booked for Friday. · Sent");
      await axe(page);

      // Task 34a: the Duct cleaning draft is sent by email: Stripe makes its page on the client's account, the email has the /i/ link, and
      // the customer's page has the pay button
      const draftRow = invoices.getByRole("listitem").filter({ hasText: "Duct cleaning" }).first();
      const number = (await draftRow.textContent())!.match(/INV-\d{4}/)![0];
      await draftRow.getByRole("button", { name: `Send ${number}`, exact: true }).click();
      await expect(draftRow).toContainText("Sent by email: this contact has no phone number.");
      await expect(draftRow.getByRole("button", { name: "Send", exact: true })).toBeFocused(); // the form opens on Send
      await draftRow.getByRole("button", { name: "Send", exact: true }).click();
      await expect(invoices.getByText(`${number} was sent by email.`)).toBeFocused();
      const made = [...stripe.invoices.values()].find((i) => i.account === ACCOUNT)!;
      const pay = invoices.getByRole("link", { name: `Pay link for ${number}` });
      await expect(pay).toHaveAttribute("href", made.hosted_invoice_url!);
      await expect(invoices).toContainText(`Stripe ${made.number}`);
      expect(stripe.requests.filter((r) => r.method === "POST" && r.path.startsWith("/v1/")).every((r) => r.account === ACCOUNT)).toBe(true);
      const mail = account.emails.at(-1)!;
      expect(mail.subject).toBe(`Invoice ${number} from ${CLIENT}`);
      const invoiceLink = /https?:\/\/\S+\/i\/[A-Za-z0-9_-]{43}/.exec(mail.text)![0];
      await expect(timeline).toContainText(`Invoice ${number} from ${CLIENT} · Sent`);
      await expect(timeline).not.toContainText(invoiceLink); // stored copies mask the link (EN14; the integration test reads the stored body)
      const fresh = await browser.newContext(); // no session: the token is the only check
      const customer = await fresh.newPage(); // no session: the token is the only check
      try {
        await customer.goto(invoiceLink);
        await expect(customer.getByRole("heading", { level: 1 })).toHaveText(`Invoice ${number}`);
        await expect(customer.getByRole("link", { name: "Pay $300.00" })).toHaveAttribute("href", made.hosted_invoice_url!);
        await expect(customer.getByRole("button", { name: "Print or save as PDF" })).toBeVisible();
        await axe(customer);
      } finally {
        await fresh.close();
      }
    } finally {
      await resend.close();
    }
  });

  // EN3, A7: Stripe is never offered to a funding or credit-repair client, so there is nothing wrong to pick
  test("a credit-repair or funding client's Connections page shows no Stripe card and its payment settings list no Stripe", async ({ page }) => {
    const funding = (fundingId = await createPackClient(owner, FUNDING, "funding"));
    const credit = await createPackClient(owner, CREDIT, "credit-repair");
    await loginWithMfa(page, owner);
    for (const c of [funding, credit]) {
      await open(page, `/clients/${c}/settings/connections`);
      const cards = page.getByRole("list", { name: "Connections" });
      await expect(cards.getByRole("heading", { name: "Google", exact: true })).toBeVisible();
      await expect(cards.getByRole("heading", { name: "Stripe", exact: true })).toHaveCount(0);
      await open(page, `/clients/${c}/settings/payments`);
      await expect(page.getByLabel("Default payment provider").locator("option")).toHaveText(["Manual (cash, check)"]);
    }
    // review M5: the contact's message form says what texts may say; Ruling EN968 (F2-N fix round 1): on funding a person's own text goes to
    // anyone who agreed to texts, with no offer or amount
    await open(page, `/clients/${funding}/contacts/${await addContact(funding, "Fay", "Funding")}`);
    await hydrated(page);
    await page.getByRole("button", { name: "Send a message", exact: true }).click();
    const message = await headerPanel(page, "Send a message");
    await expect(message).toContainText("Texts go only to people who agreed to texts. Send offers and amounts by email.");
  });

  // C01 (Task 98-4e): a client moved to credit repair after its Stripe account was connected. The pack hides Stripe, but a connected account
  // must always be disconnectable: the row shows while it is connected, with only Disconnect (no Connect, no invite), and goes once it is gone.
  test("a Stripe account still connected on a credit-repair client keeps its row, with Disconnect only", async ({ page }) => {
    const account = "acct_e2ec01credit0001";
    const moved = await createPackClient(owner, MOVED, "hvac");
    stripe.connected.add(account);
    await connectStripeAccount(moved, account);
    localQuery(`update public.clients set pack_key = 'credit-repair' where id = ${moved} returning id`); // later moved to credit repair
    await loginWithMfa(page, owner);
    await open(page, `/clients/${moved}/settings/connections`);
    const cards = page.getByRole("list", { name: "Connections" });
    const card = cards.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Stripe", exact: true }) });
    await expect(card).toContainText("Connected");
    await expect(card.getByRole("button", { name: /^Connect Stripe/ })).toHaveCount(0); // never offered to this pack
    await openConnection(card);
    await expect(card).toContainText("This client's industry pack does not use Stripe. Disconnect it to remove the access it still has.");
    await expect(card.getByRole("button", { name: "Send an invite link" })).toHaveCount(0);
    await axe(page);
    await card.getByRole("button", { name: "Disconnect", exact: true }).click();
    await card.getByRole("button", { name: "Yes, disconnect Stripe" }).click();
    // the row goes with the connection once the page is read again; the list's own line says what happened and keeps focus (fix round 1, I3)
    await expect(cards.getByRole("heading", { name: "Stripe", exact: true })).toHaveCount(0);
    const said = page.getByRole("status").filter({ hasText: "Disconnected Stripe. To remove this app completely, check the connected apps in your Stripe dashboard." });
    await expect(said).toBeFocused();
    expect(await connectionOf(moved, "stripe")).toBeNull();
    expect(stripe.connected.has(account)).toBe(false); // Stripe was told
    await open(page, `/clients/${moved}/settings/connections`);
    await expect(cards.getByRole("heading", { name: "Stripe", exact: true })).toHaveCount(0); // hidden again, as there is nothing to remove
  });

  // Task 41: the funding client's card route. The owner pastes the three keys in one form; Authorize.net becomes the default; the customer's
  // pay page names the business only and holds no card field, and its Pay button posts a fresh form token to Authorize.net's page (the mock)
  test("an owner connects Authorize.net for a funding client, and the customer's pay page holds no card field", async ({ page, browser }) => {
    const anet = await startAnetMock({ port: ANET_MOCK_PORT });
    try {
      const funding = fundingId;
      const account = anet.addAccount();
      await loginWithMfa(page, owner);
      await open(page, `/clients/${funding}/settings/connections`);
      const card = page.getByRole("list", { name: "Connections" }).getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Authorize.net", exact: true }) });
      await openConnection(card); // the forms open on demand (Task 96f; one row per account, Task 98-4e)
      await expect(card).toContainText("Card fees are charged by Authorize.net to your merchant account. This app takes no fee.");
      await card.getByLabel("API Login ID").fill(account.loginId);
      await card.getByLabel("Transaction Key").fill(account.transactionKey);
      await card.getByLabel("Signature Key").fill(account.signatureKey);
      await card.getByRole("button", { name: "Connect", exact: true }).click();
      await expect(card.getByRole("status").filter({ hasText: "Authorize.net connected. It is now the default payment provider." })).toBeFocused(); // review M1
      await expect(card.locator('[data-slot="chip"]')).toHaveText("Connected"); // the status chip beside the name (Task 96f)
      await expect(card.getByLabel("Transaction Key")).toHaveValue(""); // the keys are never kept on the page
      await axe(page);
      expect(await paymentDefault(funding)).toBe("authorize_net");
      expect(account.webhooks).toHaveLength(1);

      // an open invoice on Authorize.net for our reference, with no key, and its old-style /pay/ link (made before SEC-2: the secret's HMAC of the
      // ids alone, which such an invoice keeps; keyed links are checked in tests/integration/payments-authorizenet.test.ts)
      const ref = "T0E2E000000000000001";
      await seedProviderInvoice(funding, "authorize_net", ref, 25_000, "Client fee");
      const body = Buffer.from(`${funding}.${ref}`).toString("base64url");
      const token = `${body}.${createHmac("sha256", process.env.LINK_TOKEN_SECRET!).update(`pay.${body}`).digest("base64url")}`;
      const context = await browser.newContext(); // no session: the customer's own browser
      const customer = await context.newPage();
      try {
        await customer.goto(`/pay/${token}`);
        await expect(customer.getByRole("heading", { level: 1 })).toHaveText(`Pay ${FUNDING}`);
        await expect(customer.getByText("Amount due: $250.00")).toBeVisible();
        await expect(customer.getByRole("textbox")).toHaveCount(0);
        await expect(customer.locator("input")).toHaveCount(0);
        await expect(customer.getByText(/Authorize|Trifecta/)).toHaveCount(0);
        await axe(customer);
        await customer.getByRole("button", { name: "Pay $250.00" }).click();
        await expect(customer.getByText("Form token accepted")).toBeVisible();
        expect(anet.formPosts).toHaveLength(1);
        expect([...anet.tokens.values()].map((t) => (t.body.transactionRequest as { amount: string }).amount)).toEqual(["250.00"]);
      } finally {
        await context.close();
      }
    } finally {
      await anet.close();
    }
  });

  // Task 37: a subscription at the client's Stripe account shows on its contact's page and on Payments, apart from repeating invoices; the
  // owner cancels it at the end of the paid period in two clicks, after a confirm in words, and Stripe is asked once
  test("an owner cancels a subscription at the end of its paid period, after a confirm in words", async ({ page }) => {
    stripe.connected.add(ACCOUNT);
    const sub = "sub_e2epayments0001";
    stripe.subscriptions.set(sub, { id: sub, object: "subscription", customer: "cus_e2e_subscriber", status: "active", account: ACCOUNT, description: "Gold membership", items: [{ ...stripe.item({}, 4_900), current_period_end: Math.floor(Date.now() / 1000) + 20 * 86_400, quantity: 1 }] });
    const contactId = await addContact(clientId, "Mara", "Quinn", "mara.quinn@example.test");
    await seedSubscription(clientId, "mara.quinn@example.test", sub);
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/contacts/${contactId}`);
    const region = page.getByRole("region", { name: "Subscriptions" });
    await expect(region).toContainText("Gold membership");
    await expect(region).toContainText("Active");
    await expect(region).toContainText(/\$49\.00 a\smonth · Stripe · renews /); // "a month" joined by a non-breaking space (re-review N-4)
    await expect(region).toContainText("Repeating invoices are different");
    await axe(page);
    await region.getByRole("button", { name: "Cancel subscription: Gold membership" }).click(); // 1
    const form = region.getByRole("form", { name: "Cancel Gold membership" });
    await expect(form.getByText("When should Mara's Gold membership end?")).toBeFocused();
    await expect(form.getByRole("radio", { name: /At the end of the paid period/ })).toBeChecked();
    await expect(form).toContainText("Mara keeps it until then. Stripe charges nothing more.");
    await axe(page);
    // Keep it changes nothing and gives focus back
    await form.getByRole("button", { name: "Keep it" }).click();
    await expect(region.getByRole("button", { name: "Cancel subscription: Gold membership" })).toBeFocused();
    await region.getByRole("button", { name: "Cancel subscription: Gold membership" }).click();
    await region.getByRole("button", { name: "Cancel subscription", exact: true }).click(); // 2
    await expect(region.getByRole("status")).toContainText("Gold membership ends on");
    await expect(region.getByRole("status")).toBeFocused();
    await expect(region).toContainText(/Ends [A-Z][a-z]{2} \d{1,2}/);
    await expect(region).toContainText("no charge after");
    expect(stripe.requests.filter((r) => r.method === "POST" && r.path === `/v1/subscriptions/${sub}`)).toHaveLength(1);
    expect(stripe.subscriptions.get(sub)!.cancel_at_period_end).toBe(true);
    // Payments lists it with its customer, apart from the invoices
    await open(page, `/clients/${clientId}/invoices`);
    const table = page.getByRole("table", { name: "Subscriptions, running first" });
    await expect(table.getByRole("row", { name: /Mara Quinn/ })).toContainText("Gold membership");
    await expect(table.getByRole("row", { name: /Mara Quinn/ })).toContainText("$49.00 a month");
    await axe(page);
  });

  // EN28 16: one button and a confirm; the card then says in one sentence what to check at Google
  test("an owner disconnects Google and the card says what to check in the Google account", async ({ page }) => {
    const google = await startGoogleMock({ port: GOOGLE_MOCK_PORT, clientId: GOOGLE_TEST_CLIENT.id, clientSecret: GOOGLE_TEST_CLIENT.secret });
    try {
      const token = "1//e2e-payments-refresh-token";
      await connectGoogleWithToken(clientId, token);
      await loginWithMfa(page, owner);
      await open(page, `/clients/${clientId}/settings/connections`);
      const card = page.getByRole("list", { name: "Connections" }).getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Google", exact: true }) });
      await expect(card).toContainText("Connected");
      await openConnection(card); // Manage (Task 98-4e)
      await card.getByRole("button", { name: "Disconnect", exact: true }).click();
      const yes = card.getByRole("button", { name: "Yes, disconnect Google" });
      await expect(yes).toBeFocused();
      await yes.click();
      const said = card.getByRole("status").filter({ hasText: "Disconnected. We deleted the saved Google access." });
      await expect(said).toContainText("To remove this app completely, check third-party access in your Google account.");
      await expect(said).toBeFocused();
      await expect(card).toContainText("Not connected");
      await expect(card.getByRole("button", { name: "Disconnect", exact: true })).toHaveCount(0);
      expect(await connectionOf(clientId, "google")).toBeNull();
      expect(google.revocations).toEqual([token]);
      await axe(page);
    } finally {
      await google.close();
    }
  });
});
