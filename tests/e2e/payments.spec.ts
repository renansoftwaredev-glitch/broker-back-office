import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { startGoogleMock } from "../integration/mocks/google";
import { startStripeMock, type StripeMock } from "../integration/mocks/stripe";
import { GOOGLE_MOCK_PORT, GOOGLE_TEST_CLIENT, STRIPE_MOCK_PORT, STRIPE_TEST } from "./app-url";
import { type Credentials, hydrated, loginWithMfa } from "./helpers";
import {
  connectGoogleWithToken, connectionOf, connectStripeAccount, createMember, createPackClient, dealStage, deleteClientsNamed, deleteUserByEmail, enrollTotp, paymentDefault,
  seedInvoicedDeals,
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
    await expect(invoices).toContainText("Open · $1,250.00 · paid $0.00");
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
    await expect(invoices).toContainText("Paid · $1,250.00 · paid $1,250.00");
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
    const tab = page.getByRole("navigation", { name: "Settings pages" }).getByRole("link", { name: "Payments", exact: true });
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
    await expect(page.getByRole("navigation", { name: "Settings pages" }).getByRole("link", { name: "Payments", exact: true })).toHaveCount(0);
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
    await page.getByRole("button", { name: `Remove the $1,250.00 payment on ${first}` }).click();
    await expect(page.getByRole("region", { name: "Invoices" })).toContainText("Open · $1,250.00 · paid $0.00");
    await expect(page.getByRole("region", { name: "History" })).toContainText("Payment removed: $1,250.00 (Manual), recorded by mistake");
  });

  // Task 26: the owner chooses Stripe (connected on the client's own account) as the default in one select, then makes an invoice; Stripe's
  // hosted page (made on that account) is its pay link on the contact page
  test("an owner creates an invoice with Stripe as default and sees its pay link", async ({ page }) => {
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
    await invoices.locator("summary", { hasText: "New invoice" }).click();
    await invoices.getByLabel("What it is for").fill("Duct cleaning");
    await invoices.getByLabel("Amount", { exact: true }).fill("300");
    await invoices.getByRole("button", { name: "Make the invoice" }).click();
    const pay = invoices.getByRole("link", { name: /^Pay link for INV-\d{4}/ });
    await expect(pay).toBeVisible();
    const made = [...stripe.invoices.values()].find((i) => i.account === ACCOUNT)!;
    await expect(pay).toHaveAttribute("href", made.hosted_invoice_url!);
    await expect(invoices).toContainText("Duct cleaning");
    await expect(invoices).toContainText(`Stripe ${made.number}`);
    expect(stripe.requests.filter((r) => r.method === "POST" && r.path.startsWith("/v1/")).every((r) => r.account === ACCOUNT)).toBe(true);
    await axe(page);
  });

  // EN3, A7: Stripe is never offered to a funding or credit-repair client, so there is nothing wrong to pick
  test("a credit-repair or funding client's Connections page shows no Stripe card and its payment settings list no Stripe", async ({ page }) => {
    const funding = await createPackClient(owner, FUNDING, "funding");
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
      await card.getByRole("button", { name: "Disconnect", exact: true }).click();
      const yes = card.getByRole("button", { name: "Yes, disconnect Google" });
      await expect(yes).toBeFocused();
      await yes.click();
      const said = card.getByRole("status").filter({ hasText: "Disconnected. We deleted the saved Google access." });
      await expect(said).toContainText("To remove Trifecta completely, check third-party access in your Google account.");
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
