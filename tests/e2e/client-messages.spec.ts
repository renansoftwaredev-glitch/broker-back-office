import { expect, test } from "@playwright/test";
import { axe, type Credentials, headerPanel, hydrated, localQuery, loginWithMfa, openMore } from "./helpers";
import { type MockGhl, startMockGhl } from "./mock-ghl";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, saveGhlConnection, seedDeal, signedUp } from "./users";

// Funding client messages (engine Task 72, EN11): on a funding deal, "Send a status update" queues F's "An update on your file"; the engine's
// tick texts it through the client's own GoHighLevel account (the mock of mock-ghl.ts; playwright.config.ts gives the app GHL_BASE_URL), and
// the deal's History shows the text. F1-6a: on a lender deal the button is the header's, and History is under More. The contact has a phone, SMS consent and this deal (gate 2a), in a zone where texts may go now.
const ownerEmail = "e2e-client-messages-owner@example.com";
const CLIENT = "E2E Client Messages";
let owner: Credentials;
let clientId = 0;
let dealId = 0;
let mock: MockGhl;

const ZONES = ["Pacific/Honolulu", "America/Los_Angeles", "America/Chicago", "America/Sao_Paulo", "Europe/London", "Europe/Moscow", "Asia/Kolkata", "Asia/Shanghai", "Australia/Sydney", "Pacific/Auckland"];
const openZone = () => {
  const hour = (timeZone: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(new Date()));
  const zone = ZONES.find((z) => hour(z) >= 12 && hour(z) <= 18);
  if (!zone) throw new Error("no zone is between 12:00 and 18:59 now");
  return zone;
};

test.describe.serial("client messages", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    await deleteUserByEmail(ownerEmail);
    mock = await startMockGhl();
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
    await saveGhlConnection(clientId, "loc-e2e-client-messages", "pit-e2e-client-messages");
    dealId = await seedDeal(clientId, {
      name: "Ana's file", stageKey: "new_application", pipelineKey: "business_funding", custom: {}, company: "Ana Bakery", contactFirst: "Ana", contactLast: "File", ownerEmail,
    });
    localQuery(`
      insert into public.messaging_settings (client_id, sms_provider, a2p_status, a2p_provider) values (${clientId}, 'ghl', 'approved', 'ghl')
        on conflict (client_id) do update set sms_provider = 'ghl', a2p_status = 'approved', a2p_provider = 'ghl' returning client_id`);
    // the texting switch on (Turn on in Connections), as ghl-texting.spec.ts turns it on through the screen
    localQuery(`insert into public.connections (client_id, provider, status) values (${clientId}, 'ghl', 'connected') returning id`);
    localQuery(`update public.contacts set phone = '+12125550199', timezone = '${openZone()}'
        where id = (select contact_id from public.opportunities where id = ${dealId}) returning id`);
    localQuery(`insert into public.consents (client_id, contact_id, channel, purpose, status, source, captured_at)
        select client_id, contact_id, 'sms', 'transactional', 'granted', 'form', now() - interval '1 minute' from public.opportunities where id = ${dealId} returning id`);
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(ownerEmail);
    await mock?.close();
  });

  test("staff send a status update from a funding deal and the timeline shows it", async ({ page }) => {
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/opportunities/${dealId}`);
    await hydrated(page);
    await page.getByRole("button", { name: "Send a status update", exact: true }).click();
    const panel = await headerPanel(page, "Send a status update");
    await expect(panel.getByText("Sends “An update on your file” to the deal’s contact: a text, or an email when a text cannot go.")).toBeVisible();
    await panel.getByRole("button", { name: "Send", exact: true }).click();
    await expect(panel.getByRole("status")).toHaveText("Queued to send. It shows in History once sent. If it cannot go, you get a task to send it yourself.");
    await axe(page);

    // the engine's tick (the cron's, every 30 seconds) sends it
    for (let i = 0; i < 4 && mock.sent.length === 0; i += 1) {
      expect((await page.request.post("/api/engine", { headers: { Authorization: `Bearer ${process.env.WORKER_SECRET}` } })).status()).toBe(200);
    }
    expect(mock.sent).toHaveLength(1);
    expect(mock.sent[0]!.message).toContain("Hi Ana, E2E Client Messages has an update on your file.");

    await page.reload();
    await hydrated(page);
    await openMore(page);
    const line = page.getByRole("region", { name: "History" }).getByRole("listitem").filter({ hasText: "Text message" });
    await expect(line).toContainText("Hi Ana");
    await expect(line).toContainText("Sent");
    await axe(page);
    expect(localQuery<{ n: number }>(`select count(*)::int as n from public.tasks where client_id = ${clientId} and title like 'Send the client:%'`)).toEqual([{ n: 0 }]);
  });
});
