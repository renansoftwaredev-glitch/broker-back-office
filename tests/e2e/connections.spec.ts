import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { signStandardWebhook } from "../../src/lib/automation/webhooks";
import { startCalendlyMock } from "../integration/mocks/calendly";
import { startGoogleMock } from "../integration/mocks/google";
import { APP_URL, CALENDLY_MOCK_PORT, GOOGLE_MOCK_PORT, GOOGLE_MOCK_URL, GOOGLE_TEST_CLIENT } from "./app-url";
import { type Credentials, expand, headerPanel, hydrated, loginWithMfa, menuAction, openConnection, changeButtons } from "./helpers";
import { createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp, heldWorkflowIds, seedPublishedWorkflow, setWorkflowDeleted } from "./users";

// A client's Connections and Closed days settings (engine Task 15). This spec's own owner and assigned staff member (each with a TOTP factor
// of their own) join the suite's single agency, with an HVAC client. The owner adds an inbound webhook and a form posts a signed lead to it;
// the secret shows once; a yearly closed day takes three fields and Save; staff read every card and change nothing; pausing a client's
// workflows shows on its Workflows list until they are resumed. The owner connects Google in two clicks (Task 20): "Connect Google", then
// Google's own Allow on the Google mock (tests/integration/mocks/google.ts, on GOOGLE_MOCK_PORT; the app was started pointing at it).
const ownerEmail = "e2e-connections-owner@example.com";
const staffEmail = "e2e-connections-staff@example.com";
const CLIENT = "E2E Connections";
const stamp = Date.now();
let owner: Credentials;
let staff: Credentials;
let clientId = 0;

async function axe(page: Page) {
  const { violations } = await new AxeBuilder({ page }).exclude("nextjs-portal").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
}

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}

const connections = () => `/clients/${clientId}/settings/connections`;
const closedDays = () => `/clients/${clientId}/settings/closed-days`;

test.describe.serial("connections", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "hvac");
    const assigned = await createMember(staffEmail, { role: "staff", clientIds: [clientId] });
    staff = { email: staffEmail, password: assigned.password, totpSecret: await enrollTotp(staffEmail, assigned.password) };
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(staffEmail);
    await deleteUserByEmail(ownerEmail);
  });

  test("an owner creates an inbound endpoint and a signed POST to it creates a contact", async ({ page, request, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/settings/locations`);
    await page.getByRole("navigation", { name: "Settings pages" }).getByRole("link", { name: "Connections", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/settings/connections$`));
    await hydrated(page);
    const cards = page.getByRole("list", { name: "Connections" });
    await expect(cards.getByRole("listitem").filter({ hasText: "Webhooks in" })).toContainText("Not connected");
    await expect(cards.getByRole("listitem").filter({ hasText: "Webhooks in" })).toContainText("Receive leads from forms and other tools, such as Zapier, Make, n8n and Google Ads lead forms.");
    await expect(cards.getByRole("listitem").filter({ hasText: "Webhooks out" })).toContainText("Send records to Zapier, Make, n8n or any tool.");

    // 2 clicks after typing a name: Add inbound webhook, Create
    const add = await expand(page, "Add inbound webhook"); // click 1
    await add.getByLabel("Name", { exact: true }).fill("Website form");
    await expect(add.getByLabel(/^These are leads/)).toBeChecked();
    await add.getByRole("button", { name: "Create", exact: true }).click(); // click 2
    const shown = page.getByRole("region", { name: /^Added Website form\./ });
    await expect(shown).toContainText("Copy it now: it will not be shown again.");
    const address = await shown.getByLabel("Address", { exact: true }).inputValue();
    const secret = await shown.getByLabel("Secret", { exact: true }).inputValue();
    expect(address).toMatch(/^https?:\/\/[^/]+\/api\/hooks\/in\/[A-Za-z0-9_-]{24}$/);
    expect(secret).toMatch(/^whsec_/);
    await expect(shown.getByLabel("Secret", { exact: true })).toBeFocused();
    await shown.getByRole("button", { name: "Copy the secret" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Copied the secret." })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(secret);
    await shown.getByRole("button", { name: "Copy the address", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Copied the address." })).toBeVisible();
    await expect(cards.getByRole("listitem").filter({ hasText: "Webhooks in" })).toContainText("Connected");

    const now = Math.floor(Date.now() / 1000);
    const body = JSON.stringify({ first_name: "Wendy", email: `wendy.${stamp}@example.com` });
    const res = await request.post(address, {
      data: body,
      headers: { "content-type": "application/json", "webhook-id": "msg_e2e", "webhook-timestamp": `${now}`, "webhook-signature": signStandardWebhook(secret, "msg_e2e", now, body) },
    });
    expect(res.status()).toBe(200);
    await open(page, `/clients/${clientId}/contacts`);
    await expect(page.getByRole("link", { name: "Wendy", exact: true })).toBeVisible();
  });

  // Task 45: a tool's setup in plain words, its address, header and key each with Copy, and its last post in words
  test("an owner sets up Zapier and a lead posted with the header key shows as received", async ({ page, request, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await loginWithMfa(page, owner);
    await open(page, connections());
    const sources = page.getByRole("region", { name: "Bring in leads from other tools" });
    const zapier = sources.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Zapier", exact: true }) });
    await expect(zapier).toContainText("Not set up");
    await zapier.getByRole("button", { name: "Set up" }).click(); // click 1
    await expect(zapier.getByRole("button", { name: "Hide setup" })).toHaveAttribute("aria-expanded", "true");
    await expect(zapier.getByRole("listitem").filter({ hasText: "Webhooks by Zapier" })).toBeVisible();
    await zapier.getByRole("button", { name: "Make the address and key" }).click(); // click 2
    const shown = zapier.getByRole("region", { name: /^Zapier is set up\./ });
    const address = await shown.getByLabel("Address", { exact: true }).inputValue();
    const key = await shown.getByLabel("Key", { exact: true }).inputValue();
    expect(address).toMatch(/\/api\/hooks\/in\/[A-Za-z0-9_-]{24}$/);
    expect(address).not.toContain(key.slice(6, 20)); // never a key in the address
    await expect(shown.getByLabel("Key", { exact: true })).toBeFocused();
    await shown.getByRole("button", { name: "Copy the key" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Copied the key." })).toBeVisible();
    await expect(zapier).toContainText("Waiting for a test lead");
    await expect(zapier.getByLabel(/^Header name/)).toHaveValue("x-trifecta-key");
    // fix round 1: the address shows once while the new key is shown (M2); the names to send are code, copied exactly (M4)
    await expect(zapier.getByRole("textbox", { name: /^Address/ })).toHaveCount(1);
    await expect(zapier.locator("ol code", { hasText: /^first_name$/ })).toBeVisible();
    await expect(zapier).toContainText("It sends a real lead");

    // what Zapier's POST sends: the sample, with the key in x-trifecta-key; a wrong key is refused and nothing is saved. The open card
    // follows each post on its own, with no reload, and the key stays on screen meanwhile (fix round 1, I4)
    const sample = JSON.parse(await zapier.locator("pre").textContent() ?? "{}") as Record<string, unknown>;
    expect((await request.post(address, { data: { ...sample, id: "wrong" }, headers: { "x-trifecta-key": "nope" } })).status()).toBe(401);
    await expect(zapier).toContainText("Last post refused", { timeout: 15_000 });
    await expect(zapier).toContainText("the key did not match");
    expect((await request.post(address, { data: { ...sample, email: `maria.${stamp}@example.com` }, headers: { "x-trifecta-key": key } })).status()).toBe(200);
    await expect(zapier).toContainText(/Lead received \w{3} \d{1,2}, \d{1,2}:\d{2} [AP]M\. It was saved\./, { timeout: 15_000 });
    await expect(zapier).toContainText("Receiving leads");
    await expect(shown.getByLabel("Key", { exact: true })).toHaveValue(key);
    await page.reload();
    await hydrated(page);
    await expect(zapier).toContainText("Receiving leads");
    await zapier.getByRole("button", { name: "Show setup" }).click();
    await expect(page.getByLabel("Key", { exact: true })).toHaveCount(0); // shown once only
    await axe(page);
    await open(page, `/clients/${clientId}/contacts`);
    await expect(page.getByRole("link", { name: "Maria Lopez", exact: true })).toBeVisible();
  });

  // Task 47: Google Ads takes a webhook URL and a key; its "Send test data" lead is saved, tagged and starts nothing
  test("an owner sets up Google Ads lead forms and Google's test data shows as received", async ({ page, request }) => {
    await loginWithMfa(page, owner);
    await open(page, connections());
    const google = page.getByRole("region", { name: "Bring in leads from other tools" }).getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Google Ads lead forms" }) });
    await google.getByRole("button", { name: "Set up" }).click();
    await google.getByRole("button", { name: "Make the address and key" }).click();
    const shown = google.getByRole("region", { name: /^Google Ads lead forms is set up\./ });
    const address = await shown.getByLabel("Webhook URL", { exact: true }).inputValue();
    const key = await shown.getByLabel("Key", { exact: true }).inputValue();
    await expect(google).toContainText("Waiting for a test lead.");
    await expect(google.getByLabel(/^Header name/)).toHaveCount(0); // Google sends the key in its body

    const sample = JSON.parse(await google.locator("pre").textContent() ?? "{}") as Record<string, unknown>;
    const test = { ...sample, lead_id: `TeSter-${stamp}`, is_test: true, google_key: key, user_column_data: [{ column_id: "FULL_NAME", string_value: "Test Lead" }, { column_id: "EMAIL", string_value: `test.${stamp}@example.com` }] };
    expect((await request.post(address, { data: { ...test, google_key: "wrong" } })).status()).toBe(401);
    expect((await request.post(address, { data: test })).status()).toBe(200);
    // no reload (fix round 1, I4); a test is said as a test, never as a live lead, and the card keeps waiting (fix round 2, N1)
    await expect(google).toContainText("Test lead received", { timeout: 15_000 });
    await expect(google).toContainText("saved with the tag test_lead, and it started nothing.");
    await expect(google).not.toContainText("Take “test” out"); // Google marks its own tests
    await expect(google.getByRole("button", { name: "Check again" })).toBeVisible();
    await open(page, `/clients/${clientId}/contacts`);
    await expect(page.getByRole("link", { name: "Test Lead", exact: true })).toBeVisible(); // its test_lead tag: hooks-google-ads.test.ts
  });

  test("the secret is not shown again after a reload", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, connections());
    const card = page.getByRole("region", { name: "Website form", exact: true });
    await expect(card).toContainText("Receives leads");
    await expect(card).toContainText(/Delivered \w{3} \d{1,2}, \d{1,2}:\d{2} [AP]M \(answer 200\)/);
    await expect(card.getByLabel(/^Address/)).toHaveValue(/\/api\/hooks\/in\/[A-Za-z0-9_-]{24}$/); // the address stays, with its Copy button
    await expect(page.getByText("Copy it now: it will not be shown again.")).toHaveCount(0);
    await expect(page.getByLabel("Secret", { exact: true })).toHaveCount(0);
    expect(await page.content()).not.toContain("whsec_");

    // a mapping with no name, email or phone is refused, and says so beside the paths, which take focus
    const edit = await expand(page, "Edit Website form");
    for (const label of ["First name", "Last name", "Email", "Phone", "Source"]) await edit.getByLabel(label, { exact: true }).fill("");
    await edit.getByRole("button", { name: "Save changes" }).click();
    await expect(edit.getByRole("group", { name: "Where each value is" })).toContainText("Map at least a first name, last name, email or phone");
    await expect(edit.getByLabel("First name", { exact: true })).toBeFocused();
    await page.reload();
    await hydrated(page);
    await expect((await expand(page, "Edit Website form")).getByLabel("Email", { exact: true })).toHaveValue("email"); // nothing was saved
  });

  test("an owner adds an outbound webhook and makes a new secret for it", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, connections());
    const add = await expand(page, "Add outbound webhook");
    await add.getByLabel("Name", { exact: true }).fill("Zapier");
    await add.getByLabel("Address", { exact: true }).fill("https://hooks.example.com/catch/123/abc?team=x");
    await add.getByLabel("Contact email").check();
    await add.getByRole("button", { name: "Create", exact: true }).click();
    const shown = page.getByRole("region", { name: /^Added Zapier\./ });
    await expect(shown).toContainText("Copy it now: it will not be shown again.");
    const first = await shown.getByLabel("Secret", { exact: true }).inputValue();
    expect(first).toMatch(/^whsec_/);
    await shown.getByRole("button", { name: "I have copied it" }).click();
    await expect(page.getByRole("heading", { name: "Webhooks", exact: true })).toBeFocused(); // focus does not fall to the page when the box goes

    const card = page.getByRole("region", { name: "Zapier", exact: true });
    await expect(card).toContainText("Sends data");
    await expect(card).toContainText("Sends toexample.com"); // the domain only (EN60)
    const edit = await expand(page, "Edit Zapier");
    await expect(edit.getByLabel("Address", { exact: true })).toHaveValue("https://hooks.example.com/catch/123/abc?team=x"); // the owner's to change
    await expect(edit.getByLabel("Contact email")).toBeChecked();

    const rotate = await expand(page, "New secret for Zapier");
    await rotate.getByRole("button", { name: "Make a new secret" }).click();
    const again = page.getByRole("region", { name: "New secret for Zapier." });
    await expect(again.getByLabel("Secret", { exact: true })).toBeFocused();
    const second = await again.getByLabel("Secret", { exact: true }).inputValue();
    expect(second).toMatch(/^whsec_/);
    expect(second).not.toBe(first);
  });

  test("an owner sets a contact's time zone, and the field says what Not set means", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/contacts`);
    await page.getByRole("link", { name: "Wendy", exact: true }).click();
    await hydrated(page);
    const details = page.getByRole("region", { name: "Details" });
    await expect(details).toContainText("Not set: texts go only 12:00–8:00 PM Eastern");
    await menuAction(page, "More actions for Wendy", "Change time zone"); // Task 98-2b: in the header's ⋮ menu
    const form = await headerPanel(page, "Change time zone");
    await form.getByLabel("Time zone").selectOption("America/Chicago");
    await form.getByRole("button", { name: "Save time zone" }).click();
    await expect(form.getByRole("status")).toHaveText("Saved: America/Chicago.");
    await expect(details).toContainText("America/Chicago");
  });

  test("an owner adds a yearly closed day", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, connections());
    await page.getByRole("navigation", { name: "Settings pages" }).getByRole("link", { name: "Closed days", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/settings/closed-days$`));
    await hydrated(page);
    await expect(page.getByText("Workflows set to pause on closed days wait; messages wait unless a step says Send anyway.")).toBeVisible();
    await expect(page.getByText("No closed days yet.")).toBeVisible();
    // three fields and Save
    await page.getByLabel("Label", { exact: true }).fill("Christmas");
    await page.getByLabel("From", { exact: true }).fill("2026-12-25");
    await page.getByLabel("Repeat every year").check();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("status")).toHaveText("Added Christmas.");
    const row = page.getByRole("row", { name: /Christmas/ });
    await expect(row).toContainText("Dec 25");
    await expect(row).toContainText("Every year");

    // a range that ends before it starts is refused on its field
    await page.getByLabel("Label", { exact: true }).fill("Inventory");
    await page.getByLabel("From", { exact: true }).fill("2026-11-10");
    await page.getByLabel("To", { exact: true }).fill("2026-11-09");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByLabel("To", { exact: true })).toBeFocused();
    await expect(page.getByText("End on or after the first day")).toBeVisible();
    await page.getByLabel("To", { exact: true }).fill("2026-11-12");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("status")).toHaveText("Added Inventory.");
    await menuAction(page, "More actions for Inventory", "Delete closed day"); // Task 98-4: in the row's menu, and it asks first (fix round 1, M5)
    const question = page.getByRole("dialog", { name: "Delete Inventory?" });
    await question.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("button", { name: "More actions for Inventory" })).toBeFocused(); // Cancel gives focus back to the menu
    await menuAction(page, "More actions for Inventory", "Delete closed day");
    await question.getByRole("button", { name: "Delete closed day" }).click();
    await expect(page.getByRole("status")).toHaveText("Deleted Inventory.");
    await expect(page.getByRole("row", { name: /Inventory/ })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Closed days", exact: true })).toBeFocused();
  });

  test("an owner connects Google in two clicks and lands back on the page with Google connected", async ({ page }) => {
    const google = await startGoogleMock({ port: GOOGLE_MOCK_PORT, clientId: GOOGLE_TEST_CLIENT.id, clientSecret: GOOGLE_TEST_CLIENT.secret });
    google.consent = "page"; // Google's own page, with its Allow button
    try {
      await loginWithMfa(page, owner);
      await open(page, connections());
      const card = page.getByRole("list", { name: "Connections" }).getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Google", exact: true }) });
      await expect(card).toContainText("Not connected");
      // Task 98-4e: the row says the first sentence; the rest opens under it
      await expect(card).toContainText("Sends workflow emails from the client's own Gmail.");
      await expect(card).toContainText("Google lets a personal Gmail account send 500 emails a day and a Google Workspace user 2,000, counted together with their own email. An email that bounces comes back to that inbox, not to this app. Bookings in the client's Google Calendar come in as appointments within about 5 minutes when a guest is one of the client's contacts; other events stay private. Events a workflow adds to the calendar send the guest no Google invite.");
      await expect(card).toContainText("Google does not charge for this.");

      await card.getByRole("button", { name: "Connect Google", exact: true }).click(); // click 1
      await expect(page).toHaveURL(new RegExp(`^${GOOGLE_MOCK_URL}/o/oauth2/v2/auth\\?`));
      const allow = page.getByRole("button", { name: "Allow", exact: true });
      const callback = (await allow.getAttribute("href"))!;
      await allow.click(); // click 2: Google's own Allow
      await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/settings/connections\\?connected=google$`));
      await hydrated(page);
      await expect(page.getByRole("status").filter({ hasText: "Google connected." })).toBeVisible();
      await expect(card).toContainText("Connected");
      await expect(card).toContainText("Allowed: send email from Gmail, add events to Google Calendar, keep busy times in Google Calendar out of booking times.");
      await openConnection(card); // Manage (Task 98-4e)
      await expect(card.getByRole("button", { name: "Connect Google again", exact: true })).toBeVisible();
      // Google was asked for offline access, the consent screen, the three scopes (busy times: Task R5b-1) and the state, and the code was sent back once
      expect(google.authorizations).toHaveLength(1);
      expect(google.authorizations[0]).toMatchObject({
        access_type: "offline",
        prompt: "consent",
        include_granted_scopes: "true",
        scope: "https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.events.freebusy openid email",
        redirect_uri: `${APP_URL}/api/oauth/google/callback`,
      });
      expect(google.tokenRequests.map((r) => r.grant_type)).toEqual(["authorization_code"]);
      expect(page.url()).not.toMatch(/code=|state=/); // the code and the state never stay in the app's address
      await axe(page);

      // the same Google answer again (Back, a reload): the state is spent, so nothing is stored and the page says why
      await page.goto(callback);
      await hydrated(page);
      await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/settings/connections\\?error=state$`));
      await expect(page.getByRole("alert").filter({ hasText: "That Google sign-in expired or was already used, so nothing was saved." })).toBeVisible();
      expect(google.tokenRequests).toHaveLength(1);
    } finally {
      await google.close();
    }
  });

  // Task 48: paste a Calendly token, a booking arrives through the signed webhook, the card says when; Disconnect removes our webhook
  test("an owner connects Calendly with a token and a booking shows as received", async ({ page, request }) => {
    const calendly = await startCalendlyMock({ port: CALENDLY_MOCK_PORT });
    try {
      const account = calendly.addAccount();
      await loginWithMfa(page, owner);
      await open(page, connections());
      const card = page.getByRole("list", { name: "Connections" }).getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Calendly", exact: true }) });
      await expect(card).toContainText("Not connected");
      await expect(card).toContainText("Invitees get no texts from your workflows until they agree to texts.");
      await expect(card.getByRole("button", { name: "Connect Calendly" })).toHaveAttribute("aria-expanded", "false");
      await openConnection(card);
      const token = card.getByLabel("Personal access token");
      await token.fill(account.token);
      await card.getByRole("button", { name: "Connect", exact: true }).click();
      await expect(card.getByRole("status").filter({ hasText: "Calendly connected. New bookings come in within a minute." })).toBeFocused();
      await expect(token).toHaveValue(""); // never kept on the page
      await expect(card).toContainText("Waiting for the first booking.");
      expect(account.webhooks).toHaveLength(1);
      const hook = account.webhooks[0]!.callback_url;
      expect(hook).toMatch(new RegExp(`^${APP_URL}/api/hooks/calendly/[A-Za-z0-9_-]{32}$`)); // a random key, never the connection's number
      await expect(card).toContainText("Only bookings on the pages of the person who makes the token come in.");

      // a wrong signature is refused; Calendly's own signed booking is saved
      const start = Date.now() + 3 * 86_400_000;
      const booking = { start: new Date(start).toISOString(), end: new Date(start + 3_600_000).toISOString(), email: `e2e-calendly-${stamp}@example.com` };
      const forged = calendly.deliver(account, "invitee.created", booking, { key: "not-ours" });
      expect((await request.post(hook, { headers: forged.headers, data: forged.raw })).status()).toBe(401);
      const signed = calendly.deliver(account, "invitee.created", booking);
      expect((await request.post(hook, { headers: signed.headers, data: signed.raw })).status()).toBe(200);
      await page.reload();
      await hydrated(page);
      await expect(card).toContainText("Connected");
      await expect(card).toContainText(/Last booking received [A-Z][a-z]{2} \d{1,2}, \d{4}/);
      await axe(page);
      await openConnection(card); // Manage (Task 98-4e)

      await card.getByRole("button", { name: "Disconnect", exact: true }).click();
      await card.getByRole("button", { name: "Yes, disconnect Calendly", exact: true }).click();
      await expect(card.getByRole("status").filter({ hasText: "Disconnected. We asked Calendly to remove our webhook" })).toBeVisible();
      await expect(card).toContainText("Not connected");
      expect(account.webhooks).toEqual([]);
    } finally {
      await calendly.close();
    }
  });

  test("staff see the cards and no buttons that change them", async ({ page }) => {
    await loginWithMfa(page, staff);
    await open(page, connections());
    const tabs = page.getByRole("navigation", { name: "Settings pages" });
    await expect(tabs.getByRole("link", { name: "Connections", exact: true })).toBeVisible();
    await expect(tabs.getByRole("link", { name: "Closed days", exact: true })).toBeVisible();
    await expect(page.getByRole("list", { name: "Connections", exact: true }).getByRole("listitem")).toHaveCount(9); // GoHighLevel texting (engine Task 70), Resend email (Task 58), Stripe (Task 26), Authorize.net (Task 41) and Calendly (Task 48) join
    // the Calendly card in words (disconnected by the owner above), with no token field for staff
    await expect(page.getByRole("list", { name: "Connections" }).getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Calendly", exact: true }) })).toContainText("Not connected");
    // the Google card in words (connected by the owner above), with no Connect button for staff
    const google = page.getByRole("list", { name: "Connections" }).getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Google", exact: true }) });
    await expect(google).toContainText("Connected");
    await expect(google).toContainText("Allowed: send email from Gmail, add events to Google Calendar, keep busy times in Google Calendar out of booking times.");
    await expect(changeButtons(page.getByRole("list", { name: "Connections" }))).toHaveCount(0); // only "Details for …", to read
    await expect(page.getByRole("region", { name: "Website form", exact: true })).toContainText("On");
    // an outbound address is a credential (EN59): staff see its host, never the address
    await expect(page.getByRole("region", { name: "Zapier", exact: true })).toContainText("Sends toexample.com");
    expect(await page.content()).not.toMatch(/hooks\.example\.com|catch\/123|team=x/); // not the host (EN60), the path or the query
    await expect(page.getByRole("region", { name: "Sending rules" })).toContainText("9:00 AM to 8:00 PM, from 12:00 PM on Sundays, in the contact's time zone");
    await expect(page.getByRole("region", { name: "Workflows for this client" })).toContainText("Workflows run as usual.");
    await expect(page.getByRole("region", { name: "Links in messages" })).toContainText("Booking link");
    // the only buttons in the settings are Copy buttons, the lead sources' setup to read (Task 45) and each account's Details (Task 98-4e);
    // nothing switches, saves, adds or deletes
    const names = await page.locator("main section").getByRole("button").allInnerTexts();
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) expect(name).toMatch(/^(Copy|Set up|Show setup|Details)/);
    await expect(page.getByRole("switch")).toHaveCount(0);
    await expect(page.locator("main details").filter({ hasNotText: "Sample lead" })).toHaveCount(0);
    const zapier = page.getByRole("region", { name: "Bring in leads from other tools" }).getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Zapier", exact: true }) });
    await zapier.getByRole("button", { name: "Show setup" }).click();
    await expect(zapier).toContainText("Lost it? An owner or admin can make a new one.");
    await expect(zapier.getByRole("button", { name: /^Make/ })).toHaveCount(0);
    await expect(page.locator("main input:not([readonly]), main select, main textarea")).toHaveCount(0);

    await open(page, closedDays());
    await expect(page.getByRole("row", { name: /Christmas/ })).toContainText("Every year");
    await expect(page.locator("main section").getByRole("button")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Add a closed day" })).toHaveCount(0);
  });

  test("an owner pauses a client's workflows with a reason and resumes them", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, connections());
    const pause = page.getByRole("region", { name: "Workflows for this client" });
    await expect(pause).toContainText("Workflows run as usual.");
    await pause.getByRole("button", { name: "Pause all workflows" }).click();
    await expect(pause.getByLabel("Reason")).toBeFocused();
    await expect(pause).toContainText("Enter why the workflows are paused");
    await pause.getByLabel("Reason").fill("Owner on holiday");
    await pause.getByRole("button", { name: "Pause all workflows" }).click();
    await expect(pause.getByRole("status")).toHaveText("Paused every workflow of this client.");
    await expect(pause).toContainText("Workflows are paused for this client: Owner on holiday. Nothing runs until they are resumed.");

    await open(page, `/clients/${clientId}/workflows`);
    const banner = "Workflows are paused for this client: Owner on holiday. Nothing runs until they are resumed.";
    await expect(page.getByRole("region", { name: "Paused" })).toHaveText(banner);

    await open(page, connections());
    await page.getByRole("region", { name: "Workflows for this client" }).getByRole("button", { name: "Resume" }).click(); // one click
    await expect(page.getByRole("region", { name: "Workflows for this client" })).toContainText("Workflows run as usual.");
    await open(page, `/clients/${clientId}/workflows`);
    await expect(page.getByText(banner)).toHaveCount(0);

    // the sending rules: stricter only
    await open(page, connections());
    const rules = page.getByRole("region", { name: "Sending rules" });
    await rules.getByLabel("Texts per contact a day, in all").fill("");
    await rules.getByRole("button", { name: "Save sending rules" }).click();
    await expect(rules.getByLabel("Texts per contact a day, in all")).toBeFocused();
    await expect(rules).toContainText("Enter a whole number"); // an emptied limit is no number, never 0
    await rules.getByLabel("Texts per contact a day, in all").fill("5");
    await rules.getByLabel("Texts stop at").fill("21:00");
    await rules.getByRole("button", { name: "Save sending rules" }).click();
    await expect(rules.getByLabel("Texts stop at")).toBeFocused();
    await expect(rules).toContainText("You can make the window shorter, not longer.");
    await rules.getByLabel("Texts stop at").fill("19:00");
    await rules.getByLabel("Pause all messages for this client").check();
    await rules.getByRole("button", { name: "Save sending rules" }).click();
    await expect(rules.getByRole("status")).toHaveText("Saved the sending rules.");
    await page.reload();
    await hydrated(page);
    await expect(page.getByRole("region", { name: "Sending rules" }).getByLabel("Texts stop at")).toHaveValue("19:00");
    await expect(page.getByRole("region", { name: "Sending rules" }).getByLabel("Pause all messages for this client")).toBeChecked();
  });

  // Final review C-I1: the form offers only live workflows, so a save must not drop the counsel hold on one that is in Deleted; restored
  // (and later switched on), it is still held.
  test("a counsel hold on a workflow stays while the workflow is in Deleted, and after it is restored", async ({ page }) => {
    const promoId = await seedPublishedWorkflow(clientId, "Spring promo");
    await loginWithMfa(page, owner);
    await open(page, connections());
    const rules = page.getByRole("region", { name: "Sending rules" });
    const held = rules.getByRole("group", { name: "Hold the messages of these workflows" });
    await held.getByLabel("Spring promo", { exact: true }).check();
    await rules.getByRole("button", { name: "Save sending rules" }).click();
    await expect(rules.getByRole("status")).toHaveText("Saved the sending rules.");
    expect(await heldWorkflowIds(clientId)).toContain(promoId);

    // in Deleted it has no box, and the form says it is still held
    await setWorkflowDeleted(promoId, true);
    await open(page, connections());
    await expect(held.getByLabel("Spring promo", { exact: true })).toHaveCount(0);
    await expect(held).toContainText("Also held: Spring promo (in Deleted). A workflow in Deleted keeps its hold; restore it to clear the hold.");
    // saving anything else keeps the hold
    await rules.getByLabel("Texts stop at").fill("18:30");
    await rules.getByRole("button", { name: "Save sending rules" }).click();
    await expect(rules.getByRole("status")).toHaveText("Saved the sending rules.");
    expect(await heldWorkflowIds(clientId)).toContain(promoId);

    // restored, it is still held: its box is ticked again
    await setWorkflowDeleted(promoId, false);
    await open(page, connections());
    await expect(held.getByLabel("Spring promo", { exact: true })).toBeChecked();
    await expect(held).not.toContainText("in Deleted");
  });

  test("settings pages work at 375 px and pass axe", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await loginWithMfa(page, owner);
    for (const path of [connections(), closedDays()]) {
      await open(page, path);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Settings");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${path} does not scroll sideways`).toBe(true);
      await axe(page);
    }
    await open(page, connections());
    await expand(page, "Add inbound webhook");
    await expand(page, "Add outbound webhook");
    await expand(page, "Edit Website form");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "the open forms do not scroll sideways").toBe(true);
    await axe(page);
  });
});
