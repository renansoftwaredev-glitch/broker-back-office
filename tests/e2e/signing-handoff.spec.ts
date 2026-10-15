import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { PDFDocument } from "@pdfme/pdf-lib";
import { expect, type Page, test } from "@playwright/test";
import { type MockResendAccount, type ResendMock, startResendMock } from "../integration/mocks/resend";
import { RESEND_MOCK_PORT } from "./app-url";
import { axe, type Credentials, expand, hydrated, localQuery, loginWithMfa } from "./helpers";
import { addContact, createMember, createPackClient, dealContact, deleteClientsNamed, deleteUserByEmail, enrollTotp, seedDeal, seedSigningSender } from "./users";

// Signing hand-off and bulk send (Task 87, EN175): on a phone, the signer hands the document to someone else, who gets their own link and
// signs; the owner replaces the signer whose turn it is from the request page; the owner sends a template to several contacts and watches
// the progress page. Email goes through the Resend mock. Screenshots at 1440 and 390 go to docs/screenshots/signing-87 (never staged).
const CLIENT = "E2E Signing Handoff";
const DOMAIN = "e2e-handoff.example.test";
const SIGNER = "casey.handoff@example.com";
const JO = "jo.lane@example.com";
const ownerEmail = "e2e-handoff-owner@example.com";
const SHOTS = "docs/screenshots/signing-87"; // untracked: never staged
let owner: Credentials;
let resend: ResendMock;
let account: MockResendAccount;
let clientId = 0;
let dealId = 0;
let contractBytes: Buffer;

async function contract(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]).drawText("Service agreement page 1", { x: 72, y: 700, size: 12 });
  return Buffer.from(await doc.save());
}
const tokenTo = (to: string) => /\/s\/([A-Za-z0-9_-]{43})/.exec(account.emails.findLast((e) => e.to.includes(to))?.text ?? "")?.[1] ?? "";
const engineTick = (page: Page) => page.request.post("/api/engine", { headers: { Authorization: `Bearer ${process.env.WORKER_SECRET}` } });
async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}

// From the deal: the contract titled `title`, to the deal's contact alone.
async function sendFromDeal(page: Page, title: string) {
  await page.goto(`/clients/${clientId}/opportunities/${dealId}`);
  await hydrated(page);
  const form = await expand(page, "Send for signature");
  await form.getByLabel("Title").fill(title);
  await form.getByLabel("Upload a PDF").check();
  await form.getByLabel("PDF file").setInputFiles({ name: "contract.pdf", mimeType: "application/pdf", buffer: contractBytes });
  await form.getByLabel(/This document is none of the kinds listed below/).check();
  await form.getByRole("button", { name: "Send for signature" }).click();
  await expect(form.getByRole("status").first()).toHaveText("Sent for signature.");
}

test.describe.serial("hand-off and bulk send", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT);
    resend = await startResendMock({ port: RESEND_MOCK_PORT });
    account = resend.addAccount();
    account.domains.push({ id: "00000000-0000-4000-8000-000000000087", name: DOMAIN, status: "verified", records: [], dnsAdded: true, verifyCalls: 0 });
    const made = await createMember(ownerEmail, { role: "owner", clientIds: [] });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "ai-agency");
    dealId = await seedDeal(clientId, { name: "E2E Handoff deal", stageKey: "contract_out", custom: {}, company: "Casey Co", contactFirst: "Casey", contactLast: "Handoff", ownerEmail });
    await seedSigningSender(clientId, await dealContact(dealId), SIGNER, { key: account.key, from: `office@${DOMAIN}` });
    contractBytes = await contract();
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(ownerEmail);
    await resend.close();
  });

  test("on a phone, the signer hands it to someone else, whose own link opens and signs", async ({ page, browser }) => {
    await loginWithMfa(page, owner);
    await sendFromDeal(page, "E2E Handoff");
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const sign = await phone.newPage();
    const first = tokenTo(SIGNER);
    await sign.goto(`/s/${first}`);
    await hydrated(sign);
    await sign.getByText("Someone else should sign this").click();
    await sign.getByLabel("Their full name").fill("Jo Lane");
    await sign.getByLabel("Their email").fill(JO);
    await sign.getByLabel("Why you are handing it on").fill("Jo signs contracts for our company.");
    await expect(sign.getByRole("heading", { level: 1 })).toHaveCount(1);
    expect(await sign.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await axe(sign);
    await shot(sign, "sign-hand-off-390");
    await sign.getByRole("button", { name: "Hand it to them" }).click();
    await expect(sign.getByRole("heading", { level: 1 })).toHaveText("Handed to Jo Lane");
    await expect(sign.getByRole("status")).toContainText(`We emailed Jo Lane a link to sign "E2E Handoff".`);
    await shot(sign, "sign-handed-end-390");
    await sign.setViewportSize({ width: 1440, height: 900 });
    await shot(sign, "sign-handed-end-1440");
    await sign.setViewportSize({ width: 390, height: 844 });
    // the old link is dead; Jo's own opens and signs
    expect((await sign.goto(`/s/${first}`))?.status()).toBe(404);
    const email = account.emails.findLast((e) => e.to.includes(JO))!;
    expect(email.subject).toBe("Please sign: E2E Handoff");
    expect(email.text).toContain("Casey Handoff passed it on to you to sign.");
    await sign.goto(`/s/${tokenTo(JO)}`);
    await sign.getByLabel(/I agree to use electronic records/).check();
    await sign.getByLabel("Type your name").fill("Jo Lane");
    await sign.getByRole("button", { name: "Sign and agree" }).click();
    await expect(sign.getByRole("status").first()).toHaveText("Thank you. You signed this document.");
    await phone.close();

    // the request page tells the story
    await page.goto(`/clients/${clientId}/opportunities/${dealId}`);
    await page.getByRole("region", { name: "Documents for signature" }).getByRole("link", { name: "E2E Handoff" }).click();
    await expect(page.getByRole("region", { name: "History" })).toContainText("Casey Handoff handed it to Jo Lane (jo.lane@example.com): Jo signs contracts for our company.");
    await expect(page.getByRole("region", { name: "Signers" })).toContainText("1. Client: Jo Lane");
  });

  test("the owner replaces the signer whose turn it is", async ({ page }) => {
    await loginWithMfa(page, owner);
    await sendFromDeal(page, "E2E Replace");
    const first = tokenTo(SIGNER);
    // the signing page on a desktop, with "Someone else should sign this" open (nothing sent)
    const desk = await page.context().browser()!.newContext({ viewport: { width: 1440, height: 900 } });
    const signer = await desk.newPage();
    await signer.goto(`/s/${first}`);
    await hydrated(signer);
    await signer.getByText("Someone else should sign this").click();
    await expect(signer.getByLabel("Their full name")).toBeVisible();
    await shot(signer, "sign-hand-off-1440");
    await desk.close();
    await page.getByRole("region", { name: "Documents for signature" }).getByRole("link", { name: "E2E Replace" }).click();
    await hydrated(page);
    const signers = page.getByRole("region", { name: "Signers" });
    await signers.getByRole("button", { name: /^Replace signer 1/ }).click();
    const dialog = page.getByRole("dialog", { name: "Replace signer 1 (Client)" });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("New signer's full name").fill("Di Fox");
    await dialog.getByLabel("New signer's email").fill("di.fox@example.com");
    await dialog.getByLabel("Why").fill("Casey asked us to send it to Di.");
    await axe(page);
    await shot(page, "replace-signer-1440");
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await shot(page, "replace-signer-390");
    await page.setViewportSize({ width: 1440, height: 900 });
    await dialog.getByRole("button", { name: "Replace and email Di" }).click();
    await expect(signers.getByRole("status").first()).toHaveText("Replaced. Di Fox was emailed a link, and the earlier link stopped working.");
    expect(account.emails.findLast((e) => e.to.includes("di.fox@example.com"))!.subject).toBe("Please sign: E2E Replace");
    expect((await page.request.get(`/s/${first}`)).status()).toBe(404);
    await expect(signers).toContainText("1. Client: Di Fox");
    await expect(page.getByRole("region", { name: "History" })).toContainText(`replaced Casey Handoff with Di Fox (di.fox@example.com): Casey asked us to send it to Di.`);
  });

  test("the owner sends a template to several contacts and watches it go", async ({ page }) => {
    // a template on the contract the first test sent (its file is stored and sealed), with the contact as its one signer
    const sha = createHash("sha256").update(contractBytes).digest("hex");
    localQuery(
      `with d as (select original_document_id as id from public.signing_requests where client_id = ${clientId} and title = 'E2E Handoff'),
       t as (insert into public.signing_templates (client_id, name, title, document_id, original_sha256, page_count, roles)
             select ${clientId}, 'Service agreement', 'E2E Bulk agreement', d.id, decode('${sha}', 'hex'), 1, '[{"position": 1, "role": "Client", "signer": "contact"}]' from d returning id)
       insert into public.signing_fields (client_id, template_id, signer_position, kind, page, x, y, w, h) select ${clientId}, t.id, 1, 'signature', 1, 0.1, 0.8, 0.3, 0.05 from t returning id`,
    );
    await addContact(clientId, "Ann", "Bulkmail", "ann.bulkmail@example.com");
    await addContact(clientId, "Ben", "Bulkmail", "ben.bulkmail@example.com");
    await addContact(clientId, "Nob", "Bulkmail", null);

    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/documents`);
    await page.getByRole("link", { name: "Send to many" }).click();
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Send to many");
    await expect(page.getByLabel("Which template")).toHaveValue(/\d+/); // the one template is chosen
    await page.getByLabel("Find contacts").fill("Bulkmail");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    for (const name of ["Ann Bulkmail", "Ben Bulkmail", "Nob Bulkmail"]) await page.getByRole("checkbox", { name: new RegExp(name) }).check();
    await page.getByLabel("Only on these days and hours").uncheck(); // any time, so the test does not depend on the clock
    const check = page.getByRole("complementary", { name: "Check, then send" });
    await expect(check).toContainText("Will get the document2");
    await expect(check).toContainText("No email address, skipped1");
    await check.getByText("See who is skipped").click();
    await expect(check).toContainText("Nob Bulkmail: no email address");
    await axe(page);
    await shot(page, "bulk-send-1440");
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await shot(page, "bulk-send-390");
    await page.setViewportSize({ width: 1440, height: 900 });
    await check.getByRole("button", { name: "Send to 2 contacts" }).click();

    await expect(page.getByRole("heading", { level: 1 })).toHaveText("E2E Bulk agreement to 3 contacts");
    await expect.poll(async () => (await engineTick(page)).status()).toBe(200);
    await expect
      .poll(async () => {
        await page.reload();
        return page.getByRole("region", { name: "Progress" }).getByRole("status").innerText();
      })
      .toMatch(/Sent\s*2[\s\S]*Skipped\s*1/);
    expect(account.emails.filter((e) => e.subject === "Please sign: E2E Bulk agreement").map((e) => e.to[0]).sort()).toEqual(["ann.bulkmail@example.com", "ben.bulkmail@example.com"]);
    const contacts = page.getByRole("region", { name: "Each contact" });
    await expect(contacts.getByRole("row").filter({ hasText: "Nob Bulkmail" })).toContainText("They have no email address");
    await axe(page);
    await shot(page, "bulk-progress-1440");
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await shot(page, "bulk-progress-390");
    await page.setViewportSize({ width: 1440, height: 900 });
    // Pause and Resume
    await page.getByRole("button", { name: "Pause sending" }).click();
    await expect(page.getByRole("button", { name: "Resume sending" })).toBeVisible();
    await page.getByRole("button", { name: "Resume sending" }).click();
    await expect(page.getByRole("button", { name: "Pause sending" })).toBeVisible();
  });
});
