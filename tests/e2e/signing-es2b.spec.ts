import { PDFDocument } from "@pdfme/pdf-lib";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { type MockResendAccount, type ResendMock, startResendMock } from "../integration/mocks/resend";
import { RESEND_MOCK_PORT } from "./app-url";
import { axe, type Credentials, expand, hydrated, loginWithMfa, PAGE_LOAD_MS, signAndAgree } from "./helpers";
import { addSigningField, createMember, createPackClient, dealContact, deleteClientsNamed, deleteUserByEmail, enrollTotp, seedDeal, seedSigningRequest, seedSigningSender } from "./users";

// Task ES-2b: the staff and signer experience. Two owners sign at the same time, then an accountant: sent from the deal as a one-off send
// of an uploaded PDF with fields placed on its pages; the first owner signs on a phone through the signer layer (the pages with their
// fields, what is left, Next, a press on each signature box, the Finish dialog, the button off while sending), the second on a desktop; the
// accountant's turn comes after both. The same page signs with JavaScript off at both widths. The Documents page shows cards with filters;
// the request is saved as a template; the template editor places a field with a click, resizes it by a corner, zooms, and saves as you go,
// refusing a second tab's older save in words. Screenshots for Renan go to the ledger's design/built/es-2b (never staged).
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/es-2b"; // the ledger's design record: never staged
const CLIENT = "E2E Signing ES-2b";
const DOMAIN = "e2e-es2b.example.test";
const ANN = "ann.owner@example.com";
const BO = "bo.owner@example.com";
const CY = "cy.accountant@example.com";
const ownerEmail = "e2e-es2b-owner@example.com";
const TITLE = "Owners agreement";
let owner: Credentials;
let resend: ResendMock;
let account: MockResendAccount;
let clientId = 0;
let dealId = 0;
let requestPath = "";

async function contract(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]).drawText("Owners agreement page 1", { x: 72, y: 700, size: 14 });
  doc.addPage([612, 792]).drawText("Owners agreement page 2", { x: 72, y: 700, size: 14 });
  return Buffer.from(await doc.save());
}
const tokenTo = (to: string) => /\/s\/([A-Za-z0-9_-]{43})/.exec(account.emails.findLast((e) => e.to.includes(to))?.text ?? "")?.[1] ?? "";
const mailsTo = (to: string, subject: string) => account.emails.filter((e) => e.to.includes(to) && e.subject === subject);
const shot = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/after-${name}.png`, fullPage: true });
const firstPage = (scope: Page | Locator) => scope.getByRole("list", { name: "Pages of the document" }).getByRole("listitem").first().locator("div.relative");

test.describe.serial("ES-2b: groups, the signer layer, the editor and Documents", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT);
    resend = await startResendMock({ port: RESEND_MOCK_PORT });
    account = resend.addAccount();
    account.domains.push({ id: "00000000-0000-4000-8000-0000000000e2", name: DOMAIN, status: "verified", records: [], dnsAdded: true, verifyCalls: 0 });
    const made = await createMember(ownerEmail, { role: "owner", clientIds: [] });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "ai-agency");
    dealId = await seedDeal(clientId, { name: "E2E Owners deal", stageKey: "contract_out", custom: {}, company: "Lee Co", contactFirst: "Ann", contactLast: "Owner", ownerEmail });
    await seedSigningSender(clientId, await dealContact(dealId), ANN, { key: account.key, from: `office@${DOMAIN}` });
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(ownerEmail);
    await resend.close();
  });

  test("a one-off send with fields placed on its pages: two owners at the same time, then the accountant", async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/opportunities/${dealId}`);
    await hydrated(page);
    const form = await expand(page, "Send for signature");
    await form.getByLabel("Title").fill(TITLE);
    await form.getByLabel("Upload a PDF").check();
    await form.getByLabel("PDF file").setInputFiles({ name: "owners.pdf", mimeType: "application/pdf", buffer: await contract() });
    await form.getByLabel("Role, signer 1").fill("Owner");
    for (const [n, role, name, email] of [[2, "Owner", "Bo Owner", BO], [3, "Accountant", "Cy Accountant", CY]] as const) {
      await form.getByRole("button", { name: "Add a signer" }).click();
      await form.getByLabel(`Role, signer ${n}`).fill(role);
      await form.getByLabel(`Who signs, signer ${n}`).selectOption({ label: "Someone else (name and email)" });
      await form.getByLabel(`Name, signer ${n}`).fill(name);
      await form.getByLabel(`Email, signer ${n}`).fill(email);
    }
    await form.getByLabel("Signs at the same time as signer 1").check(); // Bo with Ann

    // the fields, on this browser's own copy of the PDF: a signature for each signer and the company name for Ann
    await form.getByLabel(/^Place fields on the pages/).check();
    await expect(form.getByText("Page 2 of 2")).toBeVisible({ timeout: PAGE_LOAD_MS });
    const add = async (kind: string, who: number, pageNo: number) => {
      await form.getByLabel("Kind of field to add").selectOption({ label: kind });
      await form.getByLabel("Who fills it").selectOption({ index: who - 1 });
      await form.getByLabel("On page").fill(String(pageNo));
      await form.getByRole("button", { name: "Add field" }).click();
    };
    await add("Signature", 1, 1);
    await form.getByLabel("From top (%)").fill("70");
    await add("Text", 1, 1);
    await form.getByLabel("From top (%)").fill("30");
    await form.getByLabel("Label (optional)").fill("Company name");
    await add("Initials", 1, 2);
    await form.getByLabel("From top (%)").fill("85");
    await add("Signature", 2, 1);
    await form.getByLabel("From top (%)").fill("80");
    await add("Signature", 3, 2);
    await expect(form.getByText("Fields placed: 5 of at most 100")).toBeVisible();
    // fix round 1 (correctness 9): the placed fields live only in this form until Send: a link to another page asks first, and staying keeps them
    let asked = "";
    page.once("dialog", (dialog) => {
      asked = dialog.message();
      void dialog.dismiss();
    });
    await page.getByRole("navigation", { name: "Main" }).getByRole("link").first().click();
    await expect.poll(() => asked).toBe("Leave this page? The fields you placed on the pages are not sent yet, and they would be lost.");
    await expect(page).toHaveURL(new RegExp(`/opportunities/${dealId}$`));
    await expect(form.getByText("Fields placed: 5 of at most 100")).toBeVisible();
    await form.getByLabel(/This document is none of the kinds listed below/).check();
    await form.getByRole("button", { name: "Send for signature" }).click();
    await expect(form.getByRole("status").first()).toHaveText("Sent for signature.", { timeout: PAGE_LOAD_MS });

    // both owners get their own link at once; the accountant waits
    expect(mailsTo(ANN, `Please sign: ${TITLE}`)).toHaveLength(1);
    expect(mailsTo(BO, `Please sign: ${TITLE}`)).toHaveLength(1);
    expect(account.emails.filter((e) => e.to.includes(CY))).toHaveLength(0);

    const docs = await page.context().newPage();
    await docs.goto(`/clients/${clientId}/documents`);
    await hydrated(docs);
    await docs.getByRole("link", { name: TITLE }).click();
    await expect(docs).toHaveURL(/\/documents\/\d+$/);
    await expect(docs.getByRole("region", { name: "Signers" })).toContainText("Signer 1 and signer 2 sign at the same time, then signer 3 signs.");
    // fix round 1 (correctness 5): a new deadline reaches both owners, and says so
    await expect(docs.getByText("The last day the links of the signers whose turn it is work, tomorrow to 60 days from now.", { exact: false })).toBeVisible();
    requestPath = new URL(docs.url()).pathname;
    await docs.close();
  });

  test("the first owner signs on a phone through the signer layer", async ({ browser }) => {
    test.setTimeout(180_000);
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const sign = await phone.newPage();
    await sign.goto(`/s/${tokenTo(ANN)}`);
    await hydrated(sign);
    // the pages with Ann's own fields, at phone width
    await expect(sign.getByRole("heading", { name: "Your fields on the pages" })).toBeVisible();
    await expect(sign.getByText("Page 2 of 2")).toBeVisible({ timeout: PAGE_LOAD_MS });
    await expect(sign.getByRole("button", { name: "Sign here: Signature, page 1", exact: true })).toBeVisible();
    await expect(sign.getByRole("button", { name: /Signature, page 1/ })).toHaveCount(1); // never Bo's or Cy's
    await expect(sign.getByText("5 left", { exact: true })).toBeVisible(); // the company name, the name, two boxes, the consent
    expect(await sign.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    // fix round 1 (correctness 2): each Sign here box takes a finger (44 by 44 px or more), its words whole
    for (const name of ["Sign here: Signature, page 1", "Sign here: Initials, page 2"]) {
      const box = sign.getByRole("button", { name, exact: true });
      await box.scrollIntoViewIfNeeded();
      const at = (await box.boundingBox())!;
      expect(Math.min(at.width, at.height)).toBeGreaterThanOrEqual(44);
      expect(await box.evaluate((b) => [...b.querySelectorAll("span")].every((t) => t.scrollWidth <= t.clientWidth + 1 && t.scrollHeight <= b.clientHeight))).toBe(true);
    }
    await shot(sign, "signer-390");
    await axe(sign);

    // Next goes to the first thing left: the company name
    await sign.getByRole("button", { name: /^Next: / }).click();
    await expect(sign.getByLabel("Company name, page 1")).toBeFocused();
    await sign.getByLabel("Company name, page 1").fill("Lee Co LLC");
    // a box pressed before there is a name asks for the name, and places nothing
    await sign.getByRole("button", { name: "Sign here: Signature, page 1", exact: true }).click();
    await expect(sign.getByText("Type your name first: it is your signature. Then press Sign here.")).toBeVisible();
    await expect(sign.getByLabel("Type your name")).toBeFocused();
    await sign.getByLabel("Type your name").fill("Ann Owner");
    // Sign and agree with boxes still to press says what is left, and sends nothing
    await sign.getByLabel(/I agree to use electronic records/).check();
    await sign.getByRole("button", { name: "Sign and agree" }).click();
    await expect(sign.getByText("2 left: Sign here: Signature, page 1; Sign here: Initials, page 2.")).toBeVisible();
    await expect(sign).not.toHaveURL(/done=/);
    // a press each: the same signature, never silently
    await sign.getByRole("button", { name: "Sign here: Signature, page 1", exact: true }).click();
    await expect(sign.getByRole("button", { name: "Signature, page 1: signed. Press to take your signature out." })).toHaveAttribute("aria-pressed", "true");
    // the bar's Next presses the next box (a small one on a phone), and says it
    await sign.getByRole("button", { name: "Next: Sign here: Initials, page 2" }).click();
    await expect(sign.getByRole("button", { name: "Initials, page 2: signed. Press to take your signature out." })).toHaveAttribute("aria-pressed", "true");
    await expect(sign.getByText("Signed here: Initials, page 2. Ready to sign.")).toBeVisible();
    await expect(sign.getByText("Ready to sign", { exact: true })).toBeVisible();
    await shot(sign, "signer-ready-390");

    // the Finish dialog lists what will be signed; while it sends, the button is off
    await sign.getByRole("button", { name: "Sign and agree" }).click();
    const finish = sign.getByRole("dialog", { name: "Check before you sign" });
    await expect(finish).toContainText("Company name, page 1: Lee Co LLC");
    await expect(finish).toContainText("Initials, page 2: AO");
    await expect(finish).toContainText("Signature, page 1: Ann Owner, your typed name");
    await shot(sign, "signer-finish-390");
    await axe(sign);
    // the post that goes: its sign button is off by then (noted in this tab's storage, read after the page changed)
    await sign.evaluate(() =>
      document.addEventListener("submit", (event) => {
        if (event.defaultPrevented) return;
        const button = document.querySelector<HTMLButtonElement>('form[action$="/sign"] button[type="submit"]');
        sessionStorage.setItem("es2b-off", String(!!button?.disabled));
      }),
    );
    await finish.getByRole("button", { name: "Sign now" }).click();
    await expect(sign).toHaveURL(/\?done=signed$/, { timeout: PAGE_LOAD_MS });
    expect(await sign.evaluate(() => sessionStorage.getItem("es2b-off"))).toBe("true");
    await expect(sign.getByRole("status").first()).toHaveText("Signed 1 of 3. You will get the signed copy by email when everyone has signed.");
    expect(account.emails.filter((e) => e.to.includes(CY))).toHaveLength(0); // Bo still signs
    await phone.close();
  });

  test("the second owner signs on a desktop; the accountant's turn comes; entries not sent are warned about", async ({ browser }) => {
    test.setTimeout(180_000);
    const desk = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const sign = await desk.newPage();
    await sign.goto(`/s/${tokenTo(BO)}`);
    await hydrated(sign);
    await expect(sign.getByText("Page 2 of 2")).toBeVisible({ timeout: PAGE_LOAD_MS });
    await expect(sign.getByText("Filled by signer 1 (Owner): Company name, page 1: Lee Co LLC")).toBeVisible();
    await shot(sign, "signer-1440");
    // typed and not sent: leaving asks first (a click first: a browser asks only once the person used the page)
    await sign.getByLabel("Type your name").click();
    await sign.getByLabel("Type your name").fill("Bo Owner");
    let asked = "";
    sign.once("dialog", (dialog) => {
      asked = dialog.type();
      void dialog.dismiss();
    });
    await sign.close({ runBeforeUnload: true });
    await expect.poll(() => asked).toBe("beforeunload");
    const again = await desk.newPage();
    await again.goto(`/s/${tokenTo(BO)}`);
    await hydrated(again);
    await again.getByLabel(/I agree to use electronic records/).check();
    await again.getByLabel("Type your name").fill("Bo Owner");
    await signAndAgree(again);
    await expect(again).toHaveURL(/\?done=signed$/, { timeout: PAGE_LOAD_MS });
    await expect.poll(() => mailsTo(CY, `Your turn to sign: ${TITLE}`).length).toBe(1);
    await desk.close();
  });

  test("with JavaScript off the same page signs as before, at a phone's width and a desktop's", async ({ browser }) => {
    for (const [width, height, name] of [[390, 844, "nojs-390"], [1440, 900, "nojs-1440"]] as const) {
      const token = await seedSigningRequest(clientId, await contract());
      addSigningField(token, "signature", { x: 0.1, y: 0.8, w: 0.3, h: 0.06 });
      const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width, height } });
      const sign = await context.newPage();
      await sign.goto(`/s/${token}`);
      await expect(sign.getByText("Signature, page 1: your signature goes here when you sign")).toBeVisible();
      await expect(sign.getByRole("heading", { name: "Your fields on the pages" })).toHaveCount(0); // the layer is a script's
      await expect(sign.getByText(/\d+ left/)).toHaveCount(0);
      await shot(sign, `signer-${name}`);
      await sign.getByLabel(/I agree to use electronic records/).check();
      await sign.getByLabel("Type your name").fill("Casey Signer");
      await sign.getByRole("button", { name: "Sign and agree" }).click();
      await expect(sign).toHaveURL(/\?done=signed$/);
      await context.close();
    }
  });

  test("fix round 1: when the pages cannot be shown, signing does not wait on them: the signature goes in each box when they sign", async ({ browser }) => {
    test.setTimeout(120_000);
    const token = await seedSigningRequest(clientId, await contract());
    addSigningField(token, "signature", { x: 0.1, y: 0.8, w: 0.3, h: 0.06 });
    addSigningField(token, "initials", { x: 0.7, y: 0.9, w: 0.12, h: 0.04 });
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const sign = await phone.newPage();
    await sign.route(/\/document\?in=page$/, (route) => route.fulfill({ status: 500, contentType: "text/plain", body: "" }));
    await sign.goto(`/s/${token}`);
    await hydrated(sign);
    await expect(sign.getByText("The pages could not be shown.")).toBeVisible({ timeout: PAGE_LOAD_MS });
    await expect(sign.getByText("When you sign, your signature goes in each signature box. You can sign without the pages.")).toBeVisible();
    await expect(sign.getByRole("button", { name: /^Sign here: / })).toHaveCount(0);
    await expect(sign.getByText("2 left", { exact: true })).toBeVisible(); // the consent and the name: no box to press
    await sign.getByLabel(/I agree to use electronic records/).check();
    await sign.getByLabel("Type your name").fill("Casey Signer");
    await expect(sign.getByText("Ready to sign", { exact: true })).toBeVisible();
    await sign.getByRole("button", { name: "Sign and agree" }).click();
    const finish = sign.getByRole("dialog", { name: "Check before you sign" });
    await expect(finish).toContainText("Signature, page 1: Casey Signer, your typed name");
    await expect(finish).toContainText("Initials, page 1: CS");
    await finish.getByRole("button", { name: "Sign now" }).click();
    await expect(sign).toHaveURL(/\?done=signed$/, { timeout: PAGE_LOAD_MS });
    await phone.close();
  });

  test("Documents shows each request as a card, with filters", async ({ page }) => {
    await loginWithMfa(page, owner);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/clients/${clientId}/documents`);
    await hydrated(page);
    const cards = page.getByRole("list", { name: "Documents sent for signature" }).locator(":scope > li"); // a card (its signers are a list of its own)
    const card = cards.filter({ hasText: TITLE });
    await expect(card).toContainText("Signer 1 and signer 2 sign at the same time, then signer 3 signs.");
    await expect(card).toContainText("1. Ann Owner (Owner): Signed");
    await expect(card).toContainText("3. Cy Accountant (Accountant): Link sent");
    await expect(card).toContainText("Waiting for Cy Accountant to sign.");
    await expect(card).toContainText(/Last activity/);
    await shot(page, "documents-1440");
    await axe(page);
    // a signer's name, then a template that none of them came from
    await page.getByLabel("Signer's name or email").fill("cy.accountant");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/signer=cy.accountant/);
    await expect(cards).toHaveCount(1);
    await expect(page.getByText("1 document match.")).toBeVisible();
    await page.getByLabel("Template").selectOption({ label: "Sent without a template" });
    await page.getByLabel("Status").selectOption({ label: "Signed" });
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page.getByText("No documents match these filters")).toBeVisible();
    await page.getByRole("link", { name: "Clear filters" }).click();
    await expect(cards.filter({ hasText: TITLE })).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await shot(page, "documents-390");
  });

  test("the sent request is saved as a template, then the editor places by a click, resizes, zooms and saves as you go", async ({ page }) => {
    test.setTimeout(240_000);
    await loginWithMfa(page, owner);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(requestPath);
    await hydrated(page);
    await shot(page, "request-1440");
    await page.getByRole("button", { name: "Save as a template" }).click();
    await page.getByLabel("Template name").fill("Two owners then the accountant");
    await page.getByLabel(/This document is none of the kinds listed below/).check();
    // fix round 1 (security M1): each signer it keeps by name and email is named, with a tick of its own; the pages are copied as they are
    await expect(page.getByText("Whatever is printed on the pages is copied as it is, into every document sent from this template.")).toBeVisible();
    await page.getByRole("button", { name: "Save as a template" }).click();
    await expect(page.getByText("Tick each signer named here: each one will be asked to sign every document sent from this template.")).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`${requestPath}$`));
    await page.getByLabel(`Bo Owner, ${BO} will be asked to sign every document sent from this template.`).check();
    await page.getByLabel(`Cy Accountant, ${CY} will be asked to sign every document sent from this template.`).check();
    await page.getByRole("button", { name: "Save as a template" }).click();
    await expect(page).toHaveURL(/\/documents\/templates\/\d+\?saved=1$/, { timeout: PAGE_LOAD_MS });
    const templatePath = new URL(page.url()).pathname;
    await hydrated(page);
    await expect(page.getByText("Page 2 of 2")).toBeVisible({ timeout: PAGE_LOAD_MS });
    await expect(page.getByText("Fields placed: 5 of at most 100")).toBeVisible();
    await expect(page.getByLabel("Signs at the same time as signer 1")).toBeChecked();
    await expect(page.getByLabel("Signs at the same time as signer 2")).not.toBeChecked();

    // press a kind, then click the page where it goes
    await page.getByLabel(/This document is none of the kinds listed below/).check(); // saving as you go starts once it is ticked
    await page.getByRole("group", { name: "Kinds of field: press one, then click a page" }).getByRole("button", { name: "Date signed" }).click();
    await page.getByLabel("Who fills it").selectOption({ index: 0 });
    const sheet = firstPage(page);
    await sheet.scrollIntoViewIfNeeded();
    const box = (await sheet.boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.6, box.y + box.height * 0.5);
    const placed = page.getByRole("button", { name: "Date signed for signer 1 (Owner), page 1", exact: true });
    await expect(placed).toBeVisible();
    await expect(page.getByText("Fields placed: 6 of at most 100")).toBeVisible();
    expect(Number(await page.getByLabel("From left (%)").inputValue())).toBeCloseTo(50, 0); // centred on the click: 60 % less half of 20 %
    // a corner handle makes it wider
    const widthBefore = Number(await page.getByLabel("Width (%)").inputValue());
    const handle = page.locator('[data-handle="se"]');
    const at = (await handle.boundingBox())!;
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
    await page.mouse.down();
    await page.mouse.move(at.x + 120, at.y + 20, { steps: 8 });
    await page.mouse.up();
    await expect.poll(async () => Number(await page.getByLabel("Width (%)").inputValue())).toBeGreaterThan(widthBefore + 10);
    // and dragged far the other way it stops at the floor the save checks (61 points for a date: 10 % of a Letter page)
    const now = (await handle.boundingBox())!;
    await page.mouse.move(now.x + now.width / 2, now.y + now.height / 2);
    await page.mouse.down();
    await page.mouse.move(now.x - 900, now.y - 300, { steps: 8 });
    await page.mouse.up();
    await expect.poll(async () => Number(await page.getByLabel("Width (%)").inputValue())).toBeGreaterThanOrEqual(10);
    // zoom
    await page.getByRole("button", { name: "Zoom in" }).click();
    await expect(page.getByText("125 %", { exact: true })).toBeVisible();
    // the last change's save (a moment after it) has landed before the second tab opens
    await page.waitForTimeout(3_500);
    await expect(page.getByText("Saving…")).toHaveCount(0, { timeout: PAGE_LOAD_MS });
    await expect(page.getByText(/^All changes saved at /)).toBeVisible({ timeout: PAGE_LOAD_MS });
    await shot(page, "editor-1440");

    // a second tab saves; this tab's next save is refused in words and overwrites nothing
    const other = await page.context().newPage();
    await other.setViewportSize({ width: 1440, height: 900 });
    await other.goto(templatePath);
    await hydrated(other);
    await expect(other.getByText("Page 2 of 2")).toBeVisible({ timeout: PAGE_LOAD_MS });
    await other.getByLabel(/This document is none of the kinds listed below/).check();
    await other.getByLabel("Template name").fill("Saved in the second tab");
    await expect(other.getByText(/^All changes saved at /)).toBeVisible({ timeout: PAGE_LOAD_MS });
    await other.close();
    await page.getByLabel("Template name").fill("Saved in the first tab");
    await expect(page.getByText("This template was saved in another tab or by someone else since you opened it. Nothing here was saved: reload the page to see their changes.")).toBeVisible({ timeout: PAGE_LOAD_MS });
    await expect(page.getByRole("button", { name: "Save template" })).toBeDisabled();
    await shot(page, "editor-conflict-1440");
    await page.getByRole("button", { name: "Reload to see the saved version" }).click();
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Saved in the second tab");
  });
});
