import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { type ResendMock, startResendMock } from "../integration/mocks/resend";
import { RESEND_MOCK_PORT } from "./app-url";
import { type Credentials, hydrated, loginWithMfa, openConnection } from "./helpers";
import { createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp } from "./users";

// The Resend card (engine Task 58): an owner pastes the client's own Full access key, its domain and the From address and presses Connect;
// the card lists each DNS record exactly as Resend gave it with a Copy button each; "Check again" says the domain is waiting until the
// records are there, then "Verified"; the Sending rules card then says which account sends the client's email. Resend is the mock
// (tests/integration/mocks/resend.ts) on RESEND_MOCK_PORT; the app was started with RESEND_BASE_URL pointing at it (playwright.config.ts).
const ownerEmail = "e2e-resend-owner@example.com";
const CLIENT = "E2E Resend";
const DOMAIN = "mail.e2e-resend.example.test";
const BILLED = "Emails are billed by Resend to your Resend account.";
let owner: Credentials;
let clientId = 0;
let resend: ResendMock;

const card = (page: Page) =>
  page.getByRole("list", { name: "Connections" }).getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Resend email", exact: true }) });

test.describe.serial("resend", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    resend = await startResendMock({ port: RESEND_MOCK_PORT });
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "hvac");
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(ownerEmail);
    await resend.close();
  });

  test("an owner connects Resend, copies the DNS records and sees Verified after the check", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const account = resend.addAccount();
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/settings/connections`);
    await hydrated(page);
    const resendCard = card(page);
    await openConnection(resendCard); // the forms open on demand (Task 96f; one row per account, Task 98-4e)
    await expect(resendCard).toContainText("Not connected");
    await expect(resendCard).toContainText(BILLED);

    // paste the key, the domain and the From address; Connect
    await resendCard.getByLabel("API key").fill(account.key);
    await resendCard.getByLabel("Domain").fill(DOMAIN);
    await resendCard.getByLabel("From address").fill(`hello@${DOMAIN}`);
    await resendCard.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(resendCard.getByRole("status").filter({ hasText: "Resend connected. Add these records at your domain host, then press Check again." })).toBeVisible();
    await expect(resendCard.getByLabel("API key")).toHaveValue(""); // never kept on the page
    await expect(resendCard).toContainText("Waiting for your DNS records");

    // every record as Resend gave it, each with its own Copy button
    const records = resendCard.getByRole("list", { name: "DNS records to add" }).getByRole("listitem");
    await expect(records).toHaveCount(3);
    const [dkim] = account.domains[0]!.records;
    await expect(records.first()).toContainText("TXT");
    await expect(records.first()).toContainText(dkim!.name);
    await expect(records.nth(1)).toContainText("Priority 10");
    await records.first().getByRole("button", { name: "Copy the value of TXT record resend._domainkey" }).click();
    await expect(resendCard.getByRole("status").filter({ hasText: "Copied the value of TXT record resend._domainkey." })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(dkim!.value);

    // Check again: still waiting; the owner adds the records at the domain host; Check again: Verified
    await resendCard.getByRole("button", { name: "Check again" }).click();
    await expect(resendCard.getByRole("status").filter({ hasText: "Waiting for your DNS records" })).toBeVisible();
    account.domains[0]!.dnsAdded = true;
    await resendCard.getByRole("button", { name: "Check again" }).click();
    await expect(resendCard.getByRole("status").filter({ hasText: "Verified" })).toBeVisible();
    await expect(resendCard.getByText("Connected", { exact: true })).toBeVisible();

    // the Sending rules card says which account sends the client's email
    const sender = page.getByLabel("Send email through");
    await expect(sender).toHaveValue("resend");
    await expect(sender.locator("option:checked")).toHaveText(`Resend: from ${DOMAIN}, for workflows and bulk mail`);

    expect(await page.content()).not.toContain(account.key);
    const { violations } = await new AxeBuilder({ page }).exclude("nextjs-portal").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(violations.map((v) => v.id)).toEqual([]);
    await page.setViewportSize({ width: 375, height: 812 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "the card does not scroll sideways").toBe(true);
  });
});
