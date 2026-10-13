import { PDFDocument } from "@pdfme/pdf-lib";
import { expect, type Page, test } from "@playwright/test";
import { type MockResendAccount, type ResendMock, startResendMock } from "../integration/mocks/resend";
import { RESEND_MOCK_PORT } from "./app-url";
import { axe, type Credentials, expand, hydrated, loginWithMfa } from "./helpers";
import { createMember, createPackClient, dealContact, deleteClientsNamed, deleteUserByEmail, enrollTotp, seedDeal, seedSigningSender } from "./users";

// Documents & Contracts with several signers (engine Task 85a): an owner adds themself as countersigner in the send form with the keyboard,
// the contact signs, the deal shows "Signed 1 of 2", the owner signs from their own emailed link and the deal shows Signed. A host runs
// in-person signing on their own device; a signer declines and the request page says so. Email goes through the Resend mock.
const CLIENT = "E2E Signing Signers";
const DOMAIN = "e2e-signers.example.test";
const SIGNER = "casey.multi@example.com";
const ownerEmail = "e2e-signers-owner@example.com";
let owner: Credentials;
let resend: ResendMock;
let account: MockResendAccount;
let clientId = 0;
let dealId = 0;

async function contract(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.addPage().drawText("Agreement page 1", { x: 72, y: 700, size: 12 });
  return Buffer.from(await doc.save());
}
const tokenTo = (to: string) => /\/s\/([A-Za-z0-9_-]{43})/.exec(account.emails.findLast((e) => e.to.includes(to))?.text ?? "")?.[1] ?? "";
const signingSection = (page: Page) => page.getByRole("region", { name: "Documents for signature" });

// From the deal: a PDF titled `title`, to the contact and, when `countersign`, the owner after them (added with the keyboard).
async function sendFromDeal(page: Page, title: string, countersign: boolean) {
  await page.goto(`/clients/${clientId}/opportunities/${dealId}`);
  await hydrated(page);
  const form = await expand(page, "Send for signature");
  await form.getByLabel("Title").fill(title);
  await form.getByLabel("Upload a PDF").check();
  await form.getByLabel("PDF file").setInputFiles({ name: "contract.pdf", mimeType: "application/pdf", buffer: await contract() });
  if (countersign) {
    await form.getByRole("button", { name: "Add a signer" }).focus();
    await page.keyboard.press("Enter");
    await expect(form.getByLabel("Role, signer 2")).toBeFocused();
    await page.keyboard.type("Countersigner");
    await page.keyboard.press("Tab");
    await expect(form.getByLabel("Who signs, signer 2")).toBeFocused();
    await form.getByLabel("Who signs, signer 2").selectOption({ label: `Team member: ${ownerEmail}` });
  }
  await form.getByLabel(/This document is none of the kinds listed below/).check();
  await form.getByRole("button", { name: "Send for signature" }).click();
  await expect(form.getByRole("status").first()).toHaveText("Sent for signature.");
}

// The contact signs on their link in a fresh browser, with no login.
async function contactSigns(page: Page, token: string) {
  const signer = await page.context().browser()!.newContext();
  const sign = await signer.newPage();
  await sign.goto(`/s/${token}`);
  await sign.getByLabel(/I agree to use electronic records/).check();
  await sign.getByLabel("Type your name").fill("Casey Multi");
  await sign.getByRole("button", { name: "Sign and agree" }).click();
  await expect(sign).toHaveURL(/\?done=signed$/);
  await expect(sign.getByRole("status").first()).toHaveText("Signed 1 of 2. You will get the signed copy by email when everyone has signed.");
  await signer.close();
}

test.describe.serial("several signers", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT);
    resend = await startResendMock({ port: RESEND_MOCK_PORT });
    account = resend.addAccount();
    account.domains.push({ id: "00000000-0000-4000-8000-000000000002", name: DOMAIN, status: "verified", records: [], dnsAdded: true, verifyCalls: 0 });
    const made = await createMember(ownerEmail, { role: "owner", clientIds: [] });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "ai-agency");
    dealId = await seedDeal(clientId, { name: "E2E Signers deal", stageKey: "contract_out", custom: {}, company: "Casey Co", contactFirst: "Casey", contactLast: "Multi", ownerEmail });
    await seedSigningSender(clientId, await dealContact(dealId), SIGNER, { key: account.key, from: `office@${DOMAIN}` });
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(ownerEmail);
    await resend.close();
  });

  test("the deal shows Signed 1 of 2 between turns", async ({ page }) => {
    await loginWithMfa(page, owner);
    await sendFromDeal(page, "E2E Two signers", true);
    expect(account.emails.filter((e) => e.to.includes(ownerEmail))).toHaveLength(0); // the countersigner waits for their turn
    await contactSigns(page, tokenTo(SIGNER));
    await page.reload();
    await expect(signingSection(page).getByRole("row").filter({ hasText: "E2E Two signers" })).toContainText("Signed 1 of 2");
  });

  test("a client signs, then the owner countersigns from their own link, and the deal shows Signed", async ({ page, browser }) => {
    const turn = account.emails.findLast((e) => e.to.includes(ownerEmail))!;
    expect(turn.subject).toBe("Your turn to sign: E2E Two signers");
    const own = await browser.newContext();
    const sign = await own.newPage();
    await sign.goto(`/s/${tokenTo(ownerEmail)}`);
    await sign.getByLabel(/I agree to use electronic records/).check();
    await sign.getByLabel("Type your name").fill("Owner Countersigner");
    await sign.getByRole("button", { name: "Sign and agree" }).click();
    await expect(sign.getByRole("status").first()).toHaveText("Thank you. You signed this document.");
    await own.close();
    expect(account.emails.filter((e) => e.subject === "Signed: E2E Two signers").map((e) => e.to[0]).sort()).toEqual([SIGNER, ownerEmail].sort());

    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/opportunities/${dealId}`);
    const row = signingSection(page).getByRole("row").filter({ hasText: "E2E Two signers" });
    await expect(row).toContainText("Signed");
    await expect(row).not.toContainText("Signed 1 of 2");
    await row.getByRole("link", { name: "E2E Two signers" }).click();
    const signers = page.getByRole("region", { name: "Signers" });
    await expect(signers.getByRole("listitem")).toHaveCount(2);
    await expect(signers.getByRole("listitem").nth(0)).toContainText("1. Client");
    await expect(signers.getByRole("listitem").nth(1)).toContainText("2. Countersigner");
    await expect(signers.getByText("Signed", { exact: true })).toHaveCount(2);
  });

  test("a host runs in-person signing", async ({ page, context }) => {
    await loginWithMfa(page, owner);
    await sendFromDeal(page, "E2E In person", false);
    await signingSection(page).getByRole("link", { name: "E2E In person" }).click();
    await hydrated(page);
    const signers = page.getByRole("region", { name: "Signers" });
    await signers.getByRole("button", { name: /^Sign in person/ }).click(); // one
    const [device] = await Promise.all([context.waitForEvent("page"), signers.getByRole("link", { name: /^Open the signing page/ }).click()]); // two
    await hydrated(device);
    await expect(device.getByText(`You are signing in person on ${CLIENT}'s device.`)).toBeVisible();
    await device.getByLabel(/I agree to use electronic records/).check();
    await device.getByLabel("Type your name").fill("Casey Multi");
    await device.getByRole("button", { name: "Sign and agree" }).click();
    await expect(device.getByRole("heading", { level: 1 })).toHaveText("Thank you for signing");
    await expect(device.getByRole("status")).toContainText("Please hand the device back.");
    await page.reload();
    await expect(page.getByRole("region", { name: "Status" })).toContainText("Signed");
    await expect(page.getByRole("region", { name: "History" })).toContainText(`Signed in person, hosted by ${ownerEmail}`);
  });

  test("the signer declines and the request page says Declined", async ({ page, browser }) => {
    await loginWithMfa(page, owner);
    await sendFromDeal(page, "E2E Decline", false);
    const signer = await browser.newContext();
    const sign = await signer.newPage();
    await sign.goto(`/s/${tokenTo(SIGNER)}`);
    await sign.getByText("I do not want to sign").click();
    await sign.getByLabel("Why (optional)").fill("The dates are wrong");
    await sign.getByRole("button", { name: "Decline to sign" }).click();
    await expect(sign.getByRole("heading", { level: 1 })).toHaveText("You declined to sign");
    await signer.close();
    await page.goto(`/clients/${clientId}/opportunities/${dealId}`);
    await signingSection(page).getByRole("link", { name: "E2E Decline" }).click();
    await expect(page.getByRole("region", { name: "Status" })).toContainText("Declined");
    await expect(page.getByRole("region", { name: "Signers" })).toContainText("The dates are wrong");
  });

  test("the send form with two signers and the signer page pass axe at 375 px", async ({ page, browser }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/opportunities/${dealId}`);
    await hydrated(page);
    const form = await expand(page, "Send for signature");
    await form.getByRole("button", { name: "Add a signer" }).click();
    await form.getByLabel("Who signs, signer 2").selectOption({ label: "Someone else (name and email)" });
    await expect(form.getByLabel("Name, signer 2")).toBeVisible();
    await form.getByRole("button", { name: "Move up signer 2" }).click();
    await expect(form.getByLabel("Who signs, signer 1")).toHaveValue("other");
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await axe(page);

    await sendFromDeal(page, "E2E Axe", false);
    const signer = await browser.newContext({ viewport: { width: 375, height: 812 } });
    const sign = await signer.newPage();
    await sign.goto(`/s/${tokenTo(SIGNER)}`);
    await hydrated(sign);
    await sign.getByText("I do not want to sign").click();
    await expect(sign.getByRole("heading", { level: 1 })).toHaveCount(1);
    expect(await sign.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await axe(sign);
    await signer.close();
  });
});
