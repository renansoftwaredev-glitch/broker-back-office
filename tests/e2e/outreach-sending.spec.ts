import { expect, type Page, test } from "@playwright/test";
import { type DnsMock, startDnsMock, workspaceDomain } from "../integration/mocks/dns";
import { startGmailMock } from "../integration/mocks/gmail";
import { DNS_MOCK_PORT, GOOGLE_MOCK_PORT, GOOGLE_MOCK_URL, GOOGLE_TEST_CLIENT } from "./app-url";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa, PAGE_LOAD_MS } from "./helpers";
import { createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp, makePlatformOwner, putOnPlan, restorePlatformOwner } from "./users";

// Settings → Sending (Task R6c-2; lead engine spec rev 8 "Sending setup"; EN428 C23; the approved mockup design/mocks/r6/settings-sending.html),
// in Trifecta's own account (an internal ai-agency account of the agency the platform setting names, for this file): the page and lane 2's
// VoiceSection slot; "Add a domain" with its records checked live against the DNS stand-in (mocks/dns.ts on DNS_MOCK_PORT; the app was
// started with DNS_BASE_URL pointing at it): a Google Workspace domain green, one without DKIM and DMARC red with what to add, then green after
// Check again; "Connect a mailbox" refuses a sender's name with a word prospecting email never uses, then connects a real person's mailbox
// through the outreach workspace's sign-in page (the Google mock with Gmail, on GOOGLE_MOCK_PORT, standing in for the outreach app too). axe
// at 1440 and 390 px, and nothing scrolls sideways at 390 px.
const ownerEmail = "e2e-outreach-sending-owner@example.com";
const OWN = "E2E Sending Trifecta";
const CLIENT = "E2E Sending AI Agency Client"; // fix round 1 (EN456 I1): an ai-agency account that is not Trifecta's own
const GREEN = "e2e-green-outreach.example";
const RED = "e2e-red-outreach.example";
const SLOW = "e2e-slow-outreach.example"; // its lookups fail (EN456 M8)
let owner: Credentials;
let clientId = 0;
let dns: DnsMock;
let ownerBefore: number | null = null;

const noSidewaysScroll = async (page: Page) =>
  expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), { message: "Settings → Sending does not scroll sideways at 390 px" }).toBe(true);

test.describe.serial("Settings → Sending", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(OWN); // left by an interrupted run
    await deleteClientsNamed(CLIENT);
    dns = await startDnsMock({ port: DNS_MOCK_PORT });
    workspaceDomain(dns, GREEN);
    workspaceDomain(dns, RED, ["dkim", "dmarc"]);
    workspaceDomain(dns, SLOW);
    dns.failing.add(SLOW);
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, OWN, "ai-agency");
    await putOnPlan(clientId, { internal: true });
    ownerBefore = await makePlatformOwner(clientId);
  });
  test.afterAll(async () => {
    await restorePlatformOwner(ownerBefore, ownerEmail);
    await deleteClientsNamed(OWN);
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(ownerEmail);
    await dns.close();
  });

  test("the page and its voice slot; a domain's records green and red, with what to add; axe at 1440 and 390", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/settings/sending`);
    await hydrated(page);
    await expect(page.getByRole("heading", { name: "Sending", level: 2, exact: true })).toBeVisible();
    await expect(page.getByRole("navigation", { name: /settings/i }).getByRole("link", { name: "Sending", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(page.locator('[data-slot="voice-section"]')).toBeAttached(); // EN428 C23: lane 2's VoiceSection renders here (nothing until R6b-4)
    await expect(page.getByText("Prospecting email is off until an outreach mailbox is connected.")).toBeVisible();
    await expect(page.getByText("No outreach domains yet.")).toBeVisible();
    await expect(page.getByText("Connect mailboxes once a domain's records pass.")).toBeVisible();
    await axe(page);

    // green: Google Workspace's four records
    const add = page.getByLabel("Add a domain");
    await add.fill(GREEN);
    await page.getByRole("button", { name: "Add a domain" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Domain added. Its records pass." })).toBeVisible({ timeout: PAGE_LOAD_MS });
    const domains = page.getByRole("list", { name: "Outreach domains" });
    const green = domains.getByRole("listitem").filter({ has: page.getByRole("heading", { name: GREEN }) });
    await expect(green.getByText("Records pass")).toBeVisible();
    await expect(green.getByRole("list", { name: `Records of ${GREEN}` }).getByRole("listitem")).toHaveText(["MX", "SPF", "DKIM, 2048-bit", "DMARC: none"]);
    await expect(green.getByRole("table")).toHaveCount(0); // nothing to add

    // red: no DKIM, no DMARC; what to add, each record passing or not found
    await add.fill(RED);
    await page.getByRole("button", { name: "Add a domain" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Domain added. Some records are missing: see what to add below." })).toBeVisible({ timeout: PAGE_LOAD_MS });
    const red = domains.getByRole("listitem").filter({ has: page.getByRole("heading", { name: RED }) });
    await expect(red.getByText("2 records missing")).toBeVisible();
    await expect(red.getByRole("list", { name: `Records of ${RED}` }).getByRole("listitem")).toHaveText(["MX", "SPF", "DKIM: not found", "DMARC: not found"]);
    await expect(red).toContainText("2 records are missing. Mailboxes on this domain can be connected once all four pass.");
    const records = red.getByRole("table", { name: `Records to add for ${RED}` });
    await expect(records.getByRole("row")).toHaveCount(5);
    await expect(records.getByRole("row", { name: /^MX/ })).toContainText("Passing");
    await expect(records.getByRole("row", { name: /^DKIM/ })).toContainText("Not found");
    await expect(records.getByRole("row", { name: /^DKIM/ })).toContainText("google._domainkey TXT");
    await expect(records.getByRole("row", { name: /^DMARC/ })).toContainText("Not found");
    await expect(records.getByRole("row", { name: /^DMARC/ })).toContainText(`v=DMARC1; p=none; rua=mailto:dmarc@${RED}`);
    await expect(records.getByRole("row", { name: /^SPF/ })).toContainText("v=spf1 include:_spf.google.com ~all");
    await axe(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await noSidewaysScroll(page);
    await axe(page);
    await page.setViewportSize({ width: 1440, height: 900 });

    // each row's buttons name their domain (EN456 M9)
    await expect(red.getByRole("button", { name: `Remove ${RED}`, exact: true })).toBeVisible();
    // a lookup that fails still adds the domain, not checked yet, with Check again (EN456 M8)
    await add.fill(SLOW);
    await page.getByRole("button", { name: "Add a domain" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Domain added. The records could not be looked up just now. Try again in a minute." })).toBeVisible({ timeout: PAGE_LOAD_MS });
    const slow = domains.getByRole("listitem").filter({ has: page.getByRole("heading", { name: SLOW }) });
    await expect(slow.getByText("Not checked yet")).toBeVisible();
    await expect(slow.getByRole("button", { name: `Check again ${SLOW}`, exact: true })).toBeVisible();
    await slow.getByRole("button", { name: `Remove ${SLOW}`, exact: true }).click();
    await expect(slow).toHaveCount(0);

    // the owner adds the two records; Check again finds them
    workspaceDomain(dns, RED);
    await red.getByRole("button", { name: `Check again ${RED}`, exact: true }).click();
    await expect(red.getByText("Records pass")).toBeVisible({ timeout: PAGE_LOAD_MS });
    await expect(red.getByRole("table")).toHaveCount(0);
  });

  // fix round 1 (EN456 I1): Settings → Sending is Trifecta's own account's only, by the database's own test
  test("an AI agency client that is not Trifecta's own account has no Sending: not in its menu, 404 at its address", async ({ page }) => {
    const other = await createPackClient(owner, CLIENT, "ai-agency");
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${other}/settings/locations`);
    const menu = page.getByRole("navigation", { name: "Settings pages" });
    await expect(menu.getByRole("link", { name: "Locations", exact: true })).toBeVisible();
    await expect(menu.getByRole("link", { name: "Sending", exact: true })).toHaveCount(0);
    const response = await page.goto(`/clients/${other}/settings/sending`);
    expect(response?.status()).toBe(404);
    await expect(page.getByText("This page could not be found.")).toBeVisible();
    // the own account's menu has it
    await page.goto(`/clients/${clientId}/settings/locations`);
    await expect(page.getByRole("navigation", { name: "Settings pages" }).getByRole("link", { name: "Sending", exact: true })).toBeVisible();
  });

  test("Connect a mailbox: a restricted word in the sender's name is refused; a real person's mailbox connects through the sign-in page", async ({ page }) => {
    const google = await startGmailMock({ port: GOOGLE_MOCK_PORT, clientId: GOOGLE_TEST_CLIENT.id, clientSecret: GOOGLE_TEST_CLIENT.secret });
    google.consent = "page"; // the sign-in page with its Allow button
    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      await loginWithMfa(page, owner);
      await page.goto(`/clients/${clientId}/settings/sending`);
      await hydrated(page);
      const form = page.getByRole("form", { name: "Connect a mailbox" });
      await form.getByLabel("Domain").selectOption({ label: GREEN });
      await form.getByLabel("Who writes from it").selectOption({ label: ownerEmail });
      await form.getByLabel("First name").fill("Fund");
      await form.getByLabel("Last name").fill("Hale");
      await form.getByRole("button", { name: "Connect a mailbox" }).click();
      await expect(form.getByText('Prospecting email never uses the word "fund", so it cannot be in the sender\'s name.')).toBeVisible();
      await expect(form.getByLabel("First name")).toBeFocused();
      expect(google.authorizations).toHaveLength(0); // nothing was made, nobody was sent anywhere
      await axe(page);

      await form.getByLabel("First name").fill("Jordan");
      google.accountEmail = `jordan@${GREEN}`;
      await form.getByRole("button", { name: "Connect a mailbox" }).click(); // click 1
      await expect(page).toHaveURL(new RegExp(`^${GOOGLE_MOCK_URL}/o/oauth2/v2/auth\\?`), { timeout: PAGE_LOAD_MS });
      expect(google.authorizations[0]).toMatchObject({ scope: "https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly openid email" });
      await page.getByRole("button", { name: "Allow", exact: true }).click(); // click 2
      await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/settings/sending\\?connected=mailbox$`), { timeout: PAGE_LOAD_MS });
      await hydrated(page);
      await expect(page.getByRole("status").filter({ hasText: "Mailbox connected." })).toBeVisible();
      const row = page.getByRole("table", { name: "Outreach mailboxes, their health and today's cap" }).getByRole("row", { name: new RegExp(`jordan@${GREEN}`) });
      await expect(row).toContainText("Jordan Hale");
      await expect(row).toContainText("Connected");
      await expect(row).toContainText("None yet"); // no cap until the health job sets one
      expect(google.profileReads).toHaveLength(1); // read once as it connected
      await axe(page);
      // fix round 1 (EN456 M3): a send whose token Google refused marks the mailbox unreadable; the page then says so, with Reconnect
      localQuery(`update public.sender_mailboxes set readable = false where address = 'jordan@${GREEN}' returning id`);
      await page.reload();
      await hydrated(page);
      await expect(row).toContainText("Broken: reconnect");
      await expect(row.getByRole("button", { name: `Reconnect jordan@${GREEN}`, exact: true })).toBeVisible();
      await page.setViewportSize({ width: 390, height: 844 });
      await noSidewaysScroll(page);
      await axe(page);
    } finally {
      await google.close();
    }
  });
});
