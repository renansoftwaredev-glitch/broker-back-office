import { PDFDocument } from "@pdfme/pdf-lib";
import { expect, type Page, test } from "@playwright/test";
import { type MockResendAccount, type ResendMock, startResendMock } from "../integration/mocks/resend";
import { RESEND_MOCK_PORT } from "./app-url";
import { axe, type Credentials, expand, hydrated, loginWithMfa } from "./helpers";
import { createMember, createPackClient, dealContact, dealStage, deleteClientsNamed, deleteUserByEmail, enrollTotp, seedDeal, seedSigningSender } from "./users";

// Documents & Contracts, fields and templates (engine Task 85b): an owner places fields on a PDF with the keyboard alone and saves a
// template (the client signs and fills a company name, the owner countersigns); it is sent from the deal in one choice and one click; the
// client fills their field and signs, the owner countersigns from their own link, and with "Contract signed: deal won" turned On the deal
// moves to Won. The editor and the signer page pass axe at 375 px. Email goes through the Resend mock.
const CLIENT = "E2E Signing Fields";
const DOMAIN = "e2e-fields.example.test";
const SIGNER = "casey.fields@example.com";
const ownerEmail = "e2e-fields-owner@example.com";
const TEMPLATE = "E2E Service agreement";
let owner: Credentials;
let resend: ResendMock;
let account: MockResendAccount;
let clientId = 0;
let dealId = 0;
let templatePath = "";

async function contract(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  // Letter (612 x 792 points): 1 % of the height is 7.9 points, under the 8 a text box needs (fix round 1, item 6)
  doc.addPage([612, 792]).drawText("Service agreement page 1", { x: 72, y: 700, size: 12 });
  doc.addPage([612, 792]).drawText("Service agreement page 2", { x: 72, y: 700, size: 12 });
  return Buffer.from(await doc.save());
}
const tokenTo = (to: string) => /\/s\/([A-Za-z0-9_-]{43})/.exec(account.emails.findLast((e) => e.to.includes(to))?.text ?? "")?.[1] ?? "";
const engineTick = (page: Page) => page.request.post("/api/engine", { headers: { Authorization: `Bearer ${process.env.WORKER_SECRET}` } });

// Keyboard only: focus the control, then keys.
async function press(page: Page, label: string, ...keys: string[]) {
  const button = page.getByRole("button", { name: label, exact: true });
  await ((await button.count()) > 0 ? button : page.getByLabel(label, { exact: true })).focus();
  for (const key of keys) await page.keyboard.press(key);
}

test.describe.serial("fields and templates", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT);
    resend = await startResendMock({ port: RESEND_MOCK_PORT });
    account = resend.addAccount();
    account.domains.push({ id: "00000000-0000-4000-8000-000000000003", name: DOMAIN, status: "verified", records: [], dnsAdded: true, verifyCalls: 0 });
    const made = await createMember(ownerEmail, { role: "owner", clientIds: [] });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "ai-agency");
    dealId = await seedDeal(clientId, { name: "E2E Fields deal", stageKey: "contract_out", custom: {}, company: "Casey Co", contactFirst: "Casey", contactLast: "Fields", ownerEmail });
    await seedSigningSender(clientId, await dealContact(dealId), SIGNER, { key: account.key, from: `office@${DOMAIN}` });
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(ownerEmail);
    await resend.close();
  });

  test("an owner places fields with the keyboard only and saves a template", async ({ page }) => {
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/documents`);
    await page.getByRole("link", { name: "Templates" }).click();
    await page.getByRole("link", { name: "New template" }).click();
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("New template");

    await page.getByLabel("Template name").focus();
    await page.keyboard.type(TEMPLATE);
    await page.keyboard.press("Tab");
    await page.keyboard.type("Service agreement");
    await page.getByLabel("Or upload a PDF").setInputFiles({ name: "agreement.pdf", mimeType: "application/pdf", buffer: await contract() });
    await expect(page.getByText("Page 2 of 2")).toBeVisible();

    // the client is signer 1; the owner countersigns
    await press(page, "Role, signer 1", "Control+a");
    await page.keyboard.type("Client");
    await page.getByRole("button", { name: "Add a signer" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByLabel("Role, signer 2")).toBeFocused();
    await page.keyboard.type("Countersigner");
    await page.getByLabel("Who signs, signer 2").selectOption({ label: `Team member: ${ownerEmail}` });

    // the client's signature: Add field puts it in the page's centre with focus on it; arrows move it 1 %, Shift+arrow 10 %
    await press(page, "Add field", "Enter");
    const clientSignature = page.getByRole("button", { name: "Signature for signer 1 (Client), page 1", exact: true });
    await expect(clientSignature).toBeFocused();
    await expect(page.getByLabel("From top (%)")).toHaveValue("47");
    for (let i = 0; i < 3; i += 1) await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Shift+ArrowLeft");
    await expect(page.getByLabel("From top (%)")).toHaveValue("50");
    await expect(page.getByLabel("From left (%)")).toHaveValue("25");

    // the client's company name, a text field on page 1, labelled
    await press(page, "Kind of field to add", "ArrowDown", "ArrowDown", "ArrowDown", "ArrowDown"); // Signature, Initials, Name, Date signed, Text
    await expect(page.getByLabel("Kind of field to add")).toHaveValue("text");
    await press(page, "Add field", "Enter");
    await expect(page.getByRole("button", { name: "Text for signer 1 (Client), page 1", exact: true })).toBeFocused();
    await page.keyboard.press("Shift+ArrowUp");
    await page.getByLabel("Label (optional)").focus();
    await page.keyboard.type("Company name");

    // the countersigner's signature on page 2
    await press(page, "Kind of field to add", "Home");
    await press(page, "Who fills it", "ArrowDown");
    await press(page, "On page", "ArrowUp");
    await expect(page.getByLabel("On page")).toHaveValue("2");
    await press(page, "Add field", "Enter");
    const counter = page.getByRole("button", { name: "Signature for signer 2 (Countersigner), page 2", exact: true });
    await expect(counter).toBeFocused();
    await page.keyboard.press("Shift+ArrowDown");
    await expect(page.getByText("Fields placed: 3 of at most 100")).toBeVisible();

    await press(page, "This document is none of the kinds listed below, which cannot be signed this way.", "Space");
    await press(page, "Save template", "Enter");
    await expect(page).toHaveURL(/\/documents\/templates\/\d+\?saved=1$/);
    await expect(page.getByRole("status").filter({ hasText: "Saved the template." }).first()).toBeVisible();
    templatePath = new URL(page.url()).pathname;
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(TEMPLATE);
    await expect(page.getByText("Fields placed: 3 of at most 100")).toBeVisible();
    await expect(page.getByRole("button", { name: "Company name for signer 1 (Client), page 1", exact: true })).toBeVisible();
  });

  // ES-2a fix round 1 (item 6, review R2): a box that prints text must hold one line at 6 pt; the editor says so before saving
  test("the editor refuses to save a text box too small to print a line, and says how tall to make it", async ({ page }) => {
    await loginWithMfa(page, owner);
    await page.goto(templatePath);
    await hydrated(page);
    await expect(page.getByText("Page 1 of 2")).toBeVisible();
    await page.getByRole("button", { name: "Company name for signer 1 (Client), page 1", exact: true }).first().click();
    await press(page, "Height (%)", "Control+a");
    await page.keyboard.type("1");
    await expect(page.getByLabel("Height (%)")).toHaveValue("1");
    await press(page, "Save template", "Enter");
    await expect(page.getByText('"Company name, page 1" is too small to print a line of text. Make it at least 8 points tall (about 3 mm). On this page that is 1.1 % of its height or more.')).toBeVisible();
  });

  // ES-2a fix round 1b: and wide enough for one character at 6 pt
  test("the editor refuses to save a text box too narrow to print one character, and says how wide to make it", async ({ page }) => {
    await loginWithMfa(page, owner);
    await page.goto(templatePath);
    await hydrated(page);
    await expect(page.getByText("Page 1 of 2")).toBeVisible();
    await page.getByRole("button", { name: "Company name for signer 1 (Client), page 1", exact: true }).first().click();
    await press(page, "Width (%)", "Control+a");
    await page.keyboard.type("1");
    await expect(page.getByLabel("Width (%)")).toHaveValue("1");
    await press(page, "Save template", "Enter");
    await expect(page.getByText('"Company name, page 1" is too narrow to print one character. Make it at least 8 points wide (about 3 mm). On this page that is 1.4 % of its width or more.')).toBeVisible();
  });

  test("a client signs, then the countersigner signs, and the deal moves to won", async ({ page, browser }) => {
    test.setTimeout(120_000);
    await loginWithMfa(page, owner);
    // "Contract signed: deal won" On (installed Off by the agency pack)
    await page.goto(`/clients/${clientId}/workflows`);
    await hydrated(page);
    await page.getByRole("switch", { name: "Contract signed: deal won is off" }).click();
    await page.getByRole("button", { name: "Turn on" }).click();
    await expect(page.getByRole("switch", { name: "Contract signed: deal won is on" })).toBeChecked();

    // one choice and one click from the deal. C504: the list refreshes after Turn on, and the deal page after Send. A goto in that tab while a
    // refresh runs is interrupted (Firefox, WebKit), and on next dev a refresh can stream past the test's time (Chromium, signing.spec.ts), so
    // the deal opens in a new tab of the same session, here and at the end
    const deal = await page.context().newPage();
    await deal.goto(`/clients/${clientId}/opportunities/${dealId}`);
    await hydrated(deal);
    const form = await expand(deal, "Send for signature");
    await form.getByLabel("Template").selectOption({ label: TEMPLATE });
    await form.getByRole("button", { name: "Send for signature" }).click();
    await expect(form.getByRole("status").first()).toHaveText("Sent for signature.");

    // the client fills their own field and signs; a required field left empty is said in words
    const client = await browser.newContext();
    const sign = await client.newPage();
    await sign.goto(`/s/${tokenTo(SIGNER)}`);
    await hydrated(sign); // C504: a click while the page is still loading can miss the box (seen in WebKit, and in Chromium too)
    await expect(sign.getByText("Signature, page 1: your signature goes here when you sign")).toBeVisible();
    await expect(sign.getByText(/Countersigner|signer 2/)).toHaveCount(0); // only their own fields
    await sign.getByLabel(/I agree to use electronic records/).check();
    await sign.getByLabel("Company name, page 1").fill("Casey Co LLC");
    await sign.getByLabel("Type your name").fill("Casey Fields");
    await sign.getByRole("button", { name: "Sign and agree" }).click();
    await expect(sign.getByRole("status").first()).toHaveText("Signed 1 of 2. You will get the signed copy by email when everyone has signed.");
    await client.close();

    // the owner countersigns from their own emailed link
    const own = await browser.newContext();
    const counter = await own.newPage();
    await counter.goto(`/s/${tokenTo(ownerEmail)}`);
    await hydrated(counter);
    // fix round 1 (I1): what the client typed is shown before the countersigner signs
    await expect(counter.getByText("Filled by signer 1 (Client): Company name, page 1: Casey Co LLC")).toBeVisible();
    await counter.getByLabel(/I agree to use electronic records/).check();
    await counter.getByLabel("Type your name").fill("Owner Countersigner");
    await counter.getByRole("button", { name: "Sign and agree" }).click();
    await expect(counter.getByRole("status").first()).toHaveText("Thank you. You signed this document.");
    await own.close();

    // the workflow moves the deal to Won (an engine tick or two)
    for (let i = 0; i < 4 && (await dealStage(dealId)).stage !== "won"; i += 1) expect((await engineTick(page)).status()).toBe(200);
    expect(await dealStage(dealId)).toEqual({ status: "won", stage: "won" });
    const won = await page.context().newPage();
    await won.goto(`/clients/${clientId}/opportunities/${dealId}`);
    // the request page lists each signer's fields, filled
    await won.getByRole("region", { name: "Documents for signature" }).getByRole("link", { name: "Service agreement" }).click();
    const signers = won.getByRole("region", { name: "Signers" });
    await expect(signers).toContainText("Company name, page 1: Casey Co LLC");
    await expect(signers).toContainText("Signature, page 2: Owner Countersigner");
    await expect(won.getByRole("region", { name: "Status" })).toContainText(TEMPLATE);
  });

  test("the field editor and signer page pass axe at 375 px", async ({ page, browser }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await loginWithMfa(page, owner);
    await page.goto(templatePath);
    await hydrated(page);
    await expect(page.getByText("Page 1 of 2")).toBeVisible();
    await page.getByRole("button", { name: "Signature for signer 1 (Client), page 1", exact: true }).focus();
    await expect(page.getByLabel("Page of this field")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await axe(page);

    await page.goto(`/clients/${clientId}/opportunities/${dealId}`);
    await hydrated(page);
    const form = await expand(page, "Send for signature");
    await form.getByLabel("Template").selectOption({ label: TEMPLATE });
    await form.getByRole("button", { name: "Send for signature" }).click();
    await expect(form.getByRole("status").first()).toHaveText("Sent for signature.");
    const signer = await browser.newContext({ viewport: { width: 375, height: 812 } });
    const sign = await signer.newPage();
    await sign.goto(`/s/${tokenTo(SIGNER)}`);
    await hydrated(sign);
    await expect(sign.getByLabel("Company name, page 1")).toBeVisible();
    await expect(sign.getByRole("heading", { level: 1 })).toHaveCount(1);
    expect(await sign.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await axe(sign);
    await signer.close();
  });
});
