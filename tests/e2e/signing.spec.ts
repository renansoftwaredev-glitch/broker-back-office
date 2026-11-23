import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { PDFDocument } from "@pdfme/pdf-lib";
import { expect, type Page, test } from "@playwright/test";
import { type MockResendAccount, type ResendMock, startResendMock } from "../integration/mocks/resend";
import { RESEND_MOCK_PORT } from "./app-url";
import { ageMfa, axe, type Credentials, expand, hydrated, loginWithMfa, PAGE_LOAD_MS, signAndAgree } from "./helpers";
import { closeClientToday, createMember, createPackClient, dealContact, deleteClientsNamed, deleteUserByEmail, enrollTotp, seedDeal, seedSigningSender } from "./users";

// Documents & Contracts, the staff side (engine Task 84b): an owner sends a PDF from a deal in one form and one click, the contact signs on
// the signer link, the deal shows Signed, and the signed copy opens for the owner with the sign-in's code (Ruling EN149; C490). Staff without the vault
// grant see the status but not the copy; staff not assigned to the client see nothing of it. A request whose email was held says so with
// Send again. Email goes through the Resend mock (RESEND_MOCK_PORT; the app was started with RESEND_BASE_URL pointing at it).
const CLIENT = "E2E Signing Staff";
const DOMAIN = "e2e-signing.example.test";
const TITLE = "E2E Service agreement";
const SIGNER = "casey.signer@example.com";
const ownerEmail = "e2e-signing-owner@example.com";
const staffEmail = "e2e-signing-staff@example.com";
const outsiderEmail = "e2e-signing-outsider@example.com";
let owner: Credentials;
let staff: Credentials;
let outsider: Credentials;
let resend: ResendMock;
let account: MockResendAccount;
let clientId = 0;
let dealId = 0;
let requestPath = "";

async function contract(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.addPage().drawText("Agreement page 1", { x: 72, y: 700, size: 12 });
  return Buffer.from(await doc.save());
}
const lastToken = () => /\/s\/([A-Za-z0-9_-]{43})/.exec(account.emails.at(-1)?.text ?? "")?.[1] ?? "";
const member = async (email: string, role: "owner" | "staff", clientIds: number[] = []): Promise<Credentials> => {
  const made = await createMember(email, { role, clientIds });
  return { email, password: made.password, totpSecret: await enrollTotp(email, made.password) };
};
const signingSection = (page: Page) => page.getByRole("region", { name: "Documents for signature" });

test.describe.serial("signing for staff", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    resend = await startResendMock({ port: RESEND_MOCK_PORT });
    account = resend.addAccount();
    account.domains.push({ id: "00000000-0000-4000-8000-000000000001", name: DOMAIN, status: "verified", records: [], dnsAdded: true, verifyCalls: 0 });
    owner = await member(ownerEmail, "owner");
    clientId = await createPackClient(owner, CLIENT, "ai-agency");
    dealId = await seedDeal(clientId, { name: "E2E Signing deal", stageKey: "contract_out", custom: {}, company: "Casey Co", contactFirst: "Casey", contactLast: "Signer", ownerEmail });
    await seedSigningSender(clientId, await dealContact(dealId), SIGNER, { key: account.key, from: `office@${DOMAIN}` });
    staff = await member(staffEmail, "staff", [clientId]);
    outsider = await member(outsiderEmail, "staff");
  });
  test.afterAll(async () => {
    await closeClientToday(clientId, false).catch(() => {});
    await deleteClientsNamed(CLIENT);
    for (const email of [ownerEmail, staffEmail, outsiderEmail]) await deleteUserByEmail(email);
    await resend.close();
  });

  test("an owner sends a PDF from a deal and the contact signs with a typed name", async ({ page, browser }) => {
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/opportunities/${dealId}`);
    await hydrated(page);
    const form = await expand(page, "Send for signature");
    await expect(form.getByText(`To Casey Signer (${SIGNER})`)).toBeVisible();
    await expect(form.getByLabel("Deal")).toHaveValue(String(dealId)); // the deal is preset
    await form.getByLabel("Title").fill(TITLE);
    await form.getByLabel("Upload a PDF").check();
    await form.getByLabel("PDF file").setInputFiles({ name: "contract.pdf", mimeType: "application/pdf", buffer: await contract() });
    const tick = form.getByLabel(/This document is none of the kinds listed below/);
    await expect(tick).not.toBeChecked(); // the exclusions tick starts unticked, with the kinds in words
    await expect(form.getByRole("listitem").filter({ hasText: "needs a notary or witness" })).toBeVisible();
    await tick.check();
    await form.getByRole("button", { name: "Send for signature" }).click();
    await expect(form.getByRole("status")).toHaveText("Sent for signature.");
    expect(account.emails.at(-1)).toMatchObject({ to: [SIGNER], subject: `Please sign: ${TITLE}` });
    await expect(signingSection(page).getByRole("row").filter({ hasText: TITLE })).toContainText("Sent");

    // the contact signs, with no login
    const token = lastToken();
    const signer = await browser.newContext();
    const sign = await signer.newPage();
    await sign.goto(`/s/${token}`);
    await hydrated(sign);
    await sign.getByLabel(/I agree to use electronic records/).check();
    await sign.getByLabel("Type your name").fill("Casey Signer");
    await signAndAgree(sign);
    await expect(sign).toHaveURL(/\?done=signed$/);
    await signer.close();
  });

  test("the deal shows Signed within a tick and the owner opens the signed copy with fresh MFA", async ({ page }) => {
    test.setTimeout(120_000); // it signs in and downloads (Task 34a review carry)
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/opportunities/${dealId}`);
    const row = signingSection(page).getByRole("row").filter({ hasText: TITLE });
    await expect(row).toContainText("Signed");
    await row.getByRole("link", { name: TITLE }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(TITLE);
    requestPath = new URL(page.url()).pathname;
    // the history, with time, IP and device
    const history = page.getByRole("region", { name: "History" });
    for (const what of ["Link made", "Email sent", "Signing page opened", "Agreed to electronic records", "Signed"]) await expect(history.getByText(what, { exact: true }).first()).toBeVisible();
    const fingerprint = (await page.getByText(/^[0-9a-f]{64}$/).nth(1).textContent())!;

    // the last code was entered long ago: C490 (EN779) asks for it once per sign-in, so the file downloads with no new code
    await ageMfa(page, ownerEmail);
    await page.reload();
    await hydrated(page);
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download signed copy" }).click()]);
    await expect(page.getByLabel("6-digit code")).toHaveCount(0);
    const bytes = readFileSync((await download.path())!);
    expect(bytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(fingerprint);
    await expect(page.getByRole("status").filter({ hasText: "Downloaded the signed copy." })).toBeVisible();
  });

  test("staff without the vault grant see the status but not the copy", async ({ page }) => {
    await loginWithMfa(page, staff);
    await page.goto(requestPath);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(TITLE);
    await expect(page.getByRole("region", { name: "Status" })).toContainText("Signed");
    await expect(page.getByText("Ask an owner for the signed copy.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Download signed copy" })).toHaveCount(0);
    const answer = await page.request.get(`${requestPath}/signed`);
    expect(answer.status()).toBe(403);
    expect(await answer.text()).toBe("Ask an owner for the signed copy.");
  });

  test("staff not assigned to the client cannot see its documents", async ({ page }) => {
    await loginWithMfa(page, outsider);
    for (const path of [`/clients/${clientId}/documents`, requestPath]) expect((await page.goto(path))?.status(), path).toBe(404);
    expect((await page.request.get(`${requestPath}/signed`)).status()).toBe(404);
  });

  test("a request that was not emailed shows Not sent yet with Send again", async ({ page }) => {
    await closeClientToday(clientId, true);
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/opportunities/${dealId}`);
    await hydrated(page);
    const form = await expand(page, "Send for signature");
    await form.getByLabel("Title").fill("E2E Typed agreement");
    await form.getByLabel("Write the text").check();
    await form.getByLabel("Text", { exact: true }).fill("1. The work.\n2. The price.");
    await form.getByLabel(/This document is none of the kinds listed below/).check();
    await form.getByRole("button", { name: "Send for signature" }).click();
    await expect(form.getByRole("status")).toHaveText("Saved, but the email has not gone yet. Open the document to see why; it is tried again within the hour.");

    // C504: the deal page refreshes after the send. A goto in this tab while that runs is interrupted (Firefox, WebKit), and on next dev the
    // refresh can keep streaming past the test's time (Chromium), so the Documents tab opens in a new tab of the same session.
    const docs = await page.context().newPage();
    await docs.goto(`/clients/${clientId}/documents`);
    await hydrated(docs);
    // Task ES-2b (item 4): each request is a card
    const row = docs.getByRole("list", { name: "Documents sent for signature" }).getByRole("listitem").filter({ hasText: "E2E Typed agreement" });
    await expect(row).toContainText("Not sent yet: the business is closed that day");
    await closeClientToday(clientId, false);
    const sent = account.emails.length;
    await row.getByRole("button", { name: "Send again E2E Typed agreement" }).click();
    // Task 92-12: a timeout is the cause of this wait's budget. Send again makes a new link and emails it (a server round trip, then the
    // list's refresh), which under a full run's load passed 5 s. Its words stay after the refresh, which ends the row's wait.
    await expect(row.getByRole("status")).toHaveText("Sent again. The earlier link no longer works.", { timeout: PAGE_LOAD_MS });
    expect(account.emails.length).toBe(sent + 1);
    // the refreshed row no longer waits for its email (no Send again, no "Not sent yet"), and the words are still there
    await expect(row.getByRole("button", { name: "Send again E2E Typed agreement" })).toHaveCount(0, { timeout: PAGE_LOAD_MS });
    await expect(row).not.toContainText("Not sent yet");
    await expect(row.getByRole("status")).toHaveText("Sent again. The earlier link no longer works.");
    await expect(row.getByRole("status")).toBeFocused(); // fix round 1 (M4): focus is on the words, not back at the top of the page
  });

  test("the Documents tab, send form and request page pass axe at 375 px", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await loginWithMfa(page, owner);
    for (const path of [`/clients/${clientId}/documents`, `/clients/${clientId}/opportunities/${dealId}`, requestPath]) {
      await page.goto(path);
      await hydrated(page);
      if (path.includes("/opportunities/")) {
        const form = await expand(page, "Send for signature");
        await form.getByRole("button", { name: "Send for signature" }).click(); // its errors, shown
        await expect(form.getByText("Give the document a title")).toBeVisible();
      }
      await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), path).toBe(true);
      await axe(page);
    }
    // keyboard only: the Documents tab's filter
    await page.goto(`/clients/${clientId}/documents`);
    await hydrated(page);
    await page.getByLabel("Status").focus();
    await page.getByLabel("Status").selectOption("signed");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\?status=signed&/); // Task ES-2b: the other filters travel too, empty
    const cards = page.getByRole("list", { name: "Documents sent for signature" }).getByRole("listitem");
    await expect(cards.filter({ hasText: TITLE })).toBeVisible();
    await expect(cards.filter({ hasText: "E2E Typed agreement" })).toHaveCount(0);
  });
});
