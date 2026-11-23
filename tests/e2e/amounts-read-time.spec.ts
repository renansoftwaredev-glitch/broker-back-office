import { expect, type Page, test } from "@playwright/test";
import { axe, type Credentials, hydrated, loginWithMfa, PAGE_LOAD_MS } from "./helpers";
import {
  addMemberToAgency,
  AMOUNT_TEXTS,
  createMemberInEmptyAgency,
  createPackClient,
  deleteAgency,
  deleteUserByEmail,
  enrollTotp,
  makePlatformOwner,
  restorePlatformOwner,
  seedAmountThread,
} from "./users";

// C600 (rulings EN994, EN998): our own agency's funding client keeps real amounts in its stored invoice copies since Release 10.16 (F2-P). A
// staff member without the money grant opens the contact's conversation and the contact page and reads "[amount]" where the stored text has
// a figure (the thread, the list's preview, the timeline); the owner, who holds the money power, reads the figures in the same places. This
// spec's owner has an agency of their own (global setup removes it after a crashed run), named Trifecta's own for the spec and put back.
const ownerEmail = "e2e-amounts-owner@example.com";
const staffEmail = "e2e-amounts-staff@example.com";
const MASKED = { subject: "Invoice INV-7 for [amount]", body: "Hi Ana, your invoice for [amount] is due Friday.", in: "I can send [amount] today" };
let owner: Credentials;
let staff: Credentials;
let agencyId = 0;
let clientId = 0;
let seeded: { contactId: number; conversationId: number };
let before: number | null = null;
let named = false;

const thread = (page: Page) => page.getByRole("region", { name: "Messages and calls with Ana Amounts, oldest first" });
async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}

test.describe.serial("amounts at read time on our own funding client", () => {
  test.beforeAll(async () => {
    const created = await createMemberInEmptyAgency(ownerEmail);
    agencyId = created.agencyId;
    owner = { email: ownerEmail, password: created.password, totpSecret: await enrollTotp(ownerEmail, created.password) };
    clientId = await createPackClient(owner, "E2E Amounts Funding", "funding");
    const { password } = await addMemberToAgency(staffEmail, agencyId, "staff", [clientId]);
    staff = { email: staffEmail, password, totpSecret: await enrollTotp(staffEmail, password) };
    seeded = await seedAmountThread(clientId);
    before = await makePlatformOwner(clientId);
    named = true;
  });
  test.afterAll(async () => {
    if (named) await restorePlatformOwner(before, ownerEmail);
    if (agencyId) await deleteAgency(agencyId);
    await deleteUserByEmail(staffEmail);
    await deleteUserByEmail(ownerEmail);
  });

  test("staff without the money grant read [amount] in Conversations and on the contact page", async ({ page }) => {
    await loginWithMfa(page, staff);
    await open(page, `/clients/${clientId}/conversations?c=${seeded.conversationId}`);
    await expect(thread(page)).toBeVisible({ timeout: PAGE_LOAD_MS });
    await expect(thread(page)).toContainText(MASKED.body);
    await expect(thread(page)).toContainText(MASKED.in);
    await expect(thread(page)).not.toContainText("$");
    await expect(thread(page)).not.toContainText("50 dollars");
    const row = page.getByRole("list", { name: "Conversations" }).getByRole("link", { name: /^Ana Amounts/ });
    await expect(row).toHaveAttribute("aria-label", new RegExp(`^Ana Amounts: ${MASKED.in.replace(/[[\]]/g, "\\$&")}`));
    await axe(page);

    await open(page, `/clients/${clientId}/contacts/${seeded.contactId}`);
    const timeline = page.getByRole("region", { name: "Activity" });
    await expect(timeline.getByRole("listitem").filter({ hasText: MASKED.subject })).toHaveCount(1, { timeout: PAGE_LOAD_MS });
    await expect(timeline.getByRole("listitem").filter({ hasText: MASKED.in })).toHaveCount(1);
    await expect(page.getByText("$1,200.00")).toHaveCount(0);
    await expect(page.getByText("50 dollars")).toHaveCount(0);
  });

  test("the owner reads the figures in the same places", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/conversations?c=${seeded.conversationId}`);
    await expect(thread(page)).toBeVisible({ timeout: PAGE_LOAD_MS });
    await expect(thread(page)).toContainText(AMOUNT_TEXTS.body);
    await expect(thread(page)).toContainText(AMOUNT_TEXTS.in);
    const row = page.getByRole("list", { name: "Conversations" }).getByRole("link", { name: /^Ana Amounts/ });
    await expect(row).toHaveAttribute("aria-label", new RegExp(`^Ana Amounts: ${AMOUNT_TEXTS.in}`));

    await open(page, `/clients/${clientId}/contacts/${seeded.contactId}`);
    const timeline = page.getByRole("region", { name: "Activity" });
    await expect(timeline.getByRole("listitem").filter({ hasText: AMOUNT_TEXTS.subject })).toHaveCount(1, { timeout: PAGE_LOAD_MS });
    await expect(timeline.getByRole("listitem").filter({ hasText: AMOUNT_TEXTS.in })).toHaveCount(1);
  });
});
