import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { type MockResendAccount, type ResendMock, startResendMock } from "../integration/mocks/resend";
import { RESEND_MOCK_PORT } from "./app-url";
import { axe, type Credentials, expand, hydrated, loginWithMfa, PAGE_LOAD_MS } from "./helpers";
import { createMember, createPackClient, dealContact, deleteClientsNamed, deleteUserByEmail, enrollTotp, seedDeal, seedSigningSender } from "./users";

// Write your own document, and photos of the pages (engine Task 88, EN176): an owner writes a document in the template page (a heading, bold
// text, a value from the record, a signing box), previews it at page size and saves it; it is sent from the deal and the signer sees the
// value filled in. Photos of two pages (one turned by its camera) become a two-page PDF with the first page upright. Axe at 375 px.
// Screenshots at 1440 and 390 go to SHOTS_88 (untracked).
const CLIENT = "E2E Signing Write";
const DOMAIN = "e2e-write.example.test";
const SIGNER = "casey.write@example.com";
const ownerEmail = "e2e-write-owner@example.com";
const TEMPLATE = "E2E Written agreement";
const SHOTS = process.env.SHOTS_88 ?? "docs/screenshots/signing-88"; // untracked: never staged
let owner: Credentials;
let resend: ResendMock;
let account: MockResendAccount;
let clientId = 0;
let dealId = 0;
let templatePath = "";

// a 200 x 100 photo of a page (ffmpeg's, a plain JPEG)
const PAGE_JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAgAAAQABAAD//gAPTGF2YzYzLjEuMTAxAP/bAEMACBAQExATFhYWFhYWGhgaGxsbGhoaGhsbGx0dHSIiIh0dHRsbHR0gICIiJSYlIyMiIyYmKCgoMDAuLjg4OkVFU//EAE0AAQEAAAAAAAAAAAAAAAAAAAAGAQEBAQAAAAAAAAAAAAAAAAAABQYQAQAAAAAAAAAAAAAAAAAAAAARAQAAAAAAAAAAAAAAAAAAAAD/wAARCABkAMgDASIAAhEAAxEA/9oADAMBAAIRAxEAPwCUAa9HAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAf//Z",
  "base64",
);
// the same photo as a phone would send it held upright: EXIF orientation 6 (turn 90 degrees clockwise to show it)
function turned(jpeg: Buffer): Buffer {
  const exif = Buffer.from([
    ...Buffer.from("Exif\0\0"),
    ...Buffer.from("MM"), 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, // big-endian TIFF, IFD0 at 8
    0x00, 0x01, // one entry
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x06, 0x00, 0x00, // Orientation (SHORT) = 6
    0x00, 0x00, 0x00, 0x00, // no next IFD
  ]);
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, (exif.length + 2) >> 8, (exif.length + 2) & 0xff]), exif]);
  return Buffer.concat([jpeg.subarray(0, 2), app1, jpeg.subarray(2)]);
}

const tokenTo = (to: string) => /\/s\/([A-Za-z0-9_-]{43})/.exec(account.emails.findLast((e) => e.to.includes(to))?.text ?? "")?.[1] ?? "";
async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}

test.describe.serial("write your own document", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT);
    resend = await startResendMock({ port: RESEND_MOCK_PORT });
    account = resend.addAccount();
    account.domains.push({ id: "00000000-0000-4000-8000-000000000088", name: DOMAIN, status: "verified", records: [], dnsAdded: true, verifyCalls: 0 });
    const made = await createMember(ownerEmail, { role: "owner", clientIds: [] });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "ai-agency");
    dealId = await seedDeal(clientId, { name: "E2E Write deal", stageKey: "contract_out", custom: {}, company: "Casey Co", contactFirst: "Casey", contactLast: "Write", ownerEmail });
    await seedSigningSender(clientId, await dealContact(dealId), SIGNER, { key: account.key, from: `office@${DOMAIN}` });
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(ownerEmail);
    await resend.close();
  });

  test("an owner writes a document with a value from the record and a signing box, previews it and saves it", async ({ page, browserName }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/documents/templates/new`);
    await hydrated(page);
    await page.getByLabel("Template name").fill(TEMPLATE);
    await page.getByLabel("Document title").fill("Service agreement");
    await page.getByLabel("Write it here").check();

    const text = page.getByRole("textbox", { name: "Document text, part 1" });
    await text.click();
    await page.keyboard.type("Service agreement");
    await page.getByLabel("Text style").selectOption("heading");
    await expect(text.locator("h3")).toHaveText("Service agreement");
    await text.press("End");
    await text.press("Enter");
    await page.keyboard.type("This agreement is with ");
    await page.getByRole("button", { name: "Insert a value" }).click();
    await page.getByRole("group", { name: "Insert a value" }).getByRole("button", { name: "First name" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Inserted Contact first name." })).toBeAttached();
    // Task 92-11 (C75): a chip copied gives its label only, never its hidden words; the caret goes back after it. C504: a real copy with the
    // keys (Firefox takes no data from a synthetic ClipboardEvent), read where the writer's copy handler leaves it, after it has run
    await page.evaluate(() => {
      const copied = window as unknown as { copied?: string };
      window.addEventListener("copy", (event) => void (copied.copied = event.clipboardData?.getData("text/plain")), { once: true });
    });
    await page.keyboard.press("Shift+ArrowLeft"); // the chip just inserted, as one
    await page.keyboard.press("ControlOrMeta+c");
    expect(await page.evaluate(() => (window as unknown as { copied?: string }).copied)).toBe("Contact first name");
    await page.keyboard.press("ArrowRight"); // the caret back after it
    await page.keyboard.type(". ");
    // C504: Playwright's Firefox applies no Ctrl+B in an editable box (a plain contenteditable does the same), so there the toolbar's Bold
    const bold = () => (browserName === "firefox" ? page.getByRole("button", { name: "Bold" }).click() : page.keyboard.press("Control+b"));
    await bold();
    await page.keyboard.type("Payment is due on signing.");
    await bold();
    await expect(text.locator("strong, b").first()).toHaveText("Payment is due on signing.");
    // pasted HTML keeps its words only
    if (browserName === "firefox") {
      // C504: Firefox takes no data from a synthetic ClipboardEvent, so there the bold words are copied for real (the clipboard holds them as
      // HTML too) and pasted at the start of the line: they come in plain
      for (let i = 0; i < "Payment is due on signing.".length; i += 1) await page.keyboard.press("Shift+ArrowLeft");
      await page.keyboard.press("ControlOrMeta+c");
      await page.keyboard.press("Home");
      await page.keyboard.press("ControlOrMeta+v");
      await expect(text).toContainText("Payment is due on signing.This agreement is with");
      await expect(text.locator("strong, b")).toHaveText(["Payment is due on signing."]);
    } else {
      await page.evaluate(() => {
        const data = new DataTransfer();
        data.setData("text/html", '<img src=x onerror="window.pwned=1"><b>Pasted</b>');
        data.setData("text/plain", " Pasted");
        document.activeElement!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
      });
      await expect(text).toContainText("Pasted");
    }
    expect(await text.locator("img").count()).toBe(0);

    await page.getByRole("button", { name: "Add a signing box" }).click();
    const box = page.getByRole("group", { name: "Add a signing box" });
    await box.getByLabel("Label under it (optional)").fill("Your signature");
    await shot(page, "write-signing-box-1440");
    await box.getByRole("button", { name: "Add it after this paragraph" }).click();
    const signature = page.getByRole("group", { name: "Signature box for signer 1 (Client)" });
    await expect(signature).toBeFocused();
    await expect(page.getByRole("status").filter({ hasText: "Added Signature box for signer 1 (Client)." })).toBeAttached();

    // the toolbar is one tab stop; arrow keys move inside it
    await page.getByLabel("Text style").focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("button", { name: "Bold" })).toBeFocused();
    await page.getByRole("button", { name: "Insert a value" }).click();
    await shot(page, "write-document-1440");
    // fix round 1 (Minor 3): Escape inside the panel closes it and puts focus back on its button
    await page.getByRole("group", { name: "Insert a value" }).getByRole("button", { name: "Last name" }).focus();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Insert a value" })).toBeFocused();
    await expect(page.getByRole("group", { name: "Insert a value" })).toHaveCount(0);
    // Task 92-11 (C74): and the toolbar's one tab stop moved there with it (Bold had it from the arrow key)
    await expect(page.getByRole("button", { name: "Insert a value" })).toHaveAttribute("tabindex", "0");
    await expect(page.getByRole("toolbar", { name: "Writing tools" }).locator('[data-tool][tabindex="0"]')).toHaveCount(1);
    // the tabs move with the arrow keys
    await page.getByRole("tab", { name: "Write" }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("tab", { name: "Preview pages" })).toBeFocused();
    await expect(page.getByRole("tab", { name: "Preview pages" })).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowLeft");
    await expect(page.getByRole("tab", { name: "Write" })).toHaveAttribute("aria-selected", "true");

    await page.getByRole("tab", { name: "Preview pages" }).click();
    await expect(page.getByText("Page 1 of 1")).toBeVisible();
    await expect(page.getByText("Signature · 1")).toBeVisible();
    await expect(page.getByText("First name", { exact: true }).last()).toBeVisible();
    await shot(page, "write-preview-1440");
    await page.getByRole("tab", { name: "Write" }).click();

    await page.getByLabel("This document is none of the kinds listed below, which cannot be signed this way.").check();
    await page.getByRole("button", { name: "Save template" }).click();
    await expect(page).toHaveURL(/\/documents\/templates\/\d+\?saved=1$/, { timeout: PAGE_LOAD_MS });
    templatePath = new URL(page.url()).pathname;
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(TEMPLATE);
    await expect(page.getByText("Version 1. Documents already sent keep the version they were sent with.")).toBeVisible();
    await expect(page.getByLabel("Write it here")).toBeChecked();
    await expect(page.getByRole("textbox", { name: "Document text, part 1" }).locator("[data-merge='contact.first_name']")).toContainText("Contact first name");
    await expect(page.getByRole("group", { name: "Signature box for signer 1 (Client)" })).toBeVisible();
    expect(await page.evaluate(() => (window as { pwned?: number }).pwned)).toBeUndefined();

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole("textbox", { name: "Document text, part 1" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await shot(page, "write-document-390");
    await page.getByRole("tab", { name: "Preview pages" }).click();
    await expect(page.getByText("Page 1 of 1")).toBeVisible();
    await shot(page, "write-preview-390");
    await page.getByRole("tab", { name: "Write" }).click();
    const boxGroup = page.getByRole("group", { name: "Signature box for signer 1 (Client)" });
    await boxGroup.getByRole("button", { name: /^Edit/ }).click();
    await expect(page.getByLabel("Label under it (optional)").last()).toBeVisible();
    await page.getByRole("group", { name: "Signature box for signer 1 (Client)" }).scrollIntoViewIfNeeded();
    await shot(page, "write-signing-box-390");
  });

  // fix round 1 (I1, Minor 1): switching "The document" and back keeps what was written; characters the PDF cannot print are named
  test("writing survives a switch to Upload a PDF and back, and unprintable characters are named", async ({ page }) => {
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/documents/templates/new`);
    await hydrated(page);
    await page.getByLabel("Write it here").check();
    const text = page.getByRole("textbox", { name: "Document text, part 1" });
    await text.click();
    await page.keyboard.type("Two pages of careful terms for Łódź.");
    // Task 92-11 (C75): the note is a polite live region
    await expect(page.getByRole("status").filter({ hasText: "These print as ? in the PDF: Ł ź" })).toBeVisible(); // short: it is read whole (C142 m)
    // C142 (m): the chip's hidden words typed by hand are copied as typed
    await page.keyboard.type(" Rate (filled in from the record).");
    // C504: a real copy with the keys, read after the writer's copy handler has run (Firefox takes no data from a synthetic ClipboardEvent)
    await page.evaluate(() => {
      const copied = window as unknown as { copied?: string };
      window.addEventListener("copy", (event) => void (copied.copied = event.clipboardData?.getData("text/plain")), { once: true });
    });
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("ControlOrMeta+c");
    await page.keyboard.press("ControlOrMeta+End");
    expect(await page.evaluate(() => (window as unknown as { copied?: string }).copied)).toContain("Rate (filled in from the record).");
    await page.getByLabel("Upload a PDF or photos").check();
    await expect(text).toBeHidden();
    await expect(page.getByLabel("Or photos or scans of the pages")).toBeVisible();
    await page.getByLabel("Write it here").check();
    await expect(text).toContainText("Two pages of careful terms for Łódź.");
  });

  test("the written template is sent from the deal and the signer sees the value filled in", async ({ page, browser }) => {
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/opportunities/${dealId}`);
    await hydrated(page);
    const form = await expand(page, "Send for signature");
    await form.getByLabel("Template").selectOption({ label: TEMPLATE });
    await form.getByRole("button", { name: "Send for signature" }).click();
    await expect(form.getByRole("status").first()).toHaveText("Sent for signature.");

    const context = await browser.newContext();
    const sign = await context.newPage();
    await sign.goto(`/s/${tokenTo(SIGNER)}`);
    await hydrated(sign); // C504: a click while the page is still loading can miss the box (seen in WebKit, and in Chromium too)
    await expect(sign.getByText("Filled in from the record: Contact first name, page 1: Casey")).toBeVisible();
    await sign.getByLabel(/I agree to use electronic records/).check();
    await sign.getByLabel("Type your name").fill("Casey Write");
    await sign.getByRole("button", { name: "Sign and agree" }).click();
    await expect(sign.getByRole("status").first()).toHaveText("Thank you. You signed this document.");
    await context.close();
  });

  test("photos of two pages become a two-page PDF, the turned one upright, ready for its fields", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/documents/templates/new`);
    await hydrated(page);
    await page.getByLabel("Template name").fill("E2E Photographed lease");
    await page.getByLabel("Document title").fill("Equipment lease");
    await page.getByLabel("Or photos or scans of the pages").setInputFiles([
      { name: "IMG_0001.jpg", mimeType: "image/jpeg", buffer: turned(PAGE_JPEG) },
      { name: "IMG_0002.jpg", mimeType: "image/jpeg", buffer: PAGE_JPEG },
    ]);
    await expect(page.getByText("Made a 2-page PDF from your photos. Place the fields on its pages below.")).toBeVisible({ timeout: PAGE_LOAD_MS });
    await expect(page.getByText("Page 2 of 2")).toBeVisible();
    // the camera's turn is applied: page 1 is portrait, page 2 (a wide photo) landscape
    const pages = page.getByRole("list", { name: "Pages of the document" }).locator("li > div");
    await expect(pages.nth(0)).toHaveCSS("aspect-ratio", "612 / 792");
    await expect(pages.nth(1)).toHaveCSS("aspect-ratio", "792 / 612");
    await shot(page, "photo-upload-1440");
    // a file that is not a photo is refused by its bytes, whatever its name
    await page.getByLabel("Or photos or scans of the pages").setInputFiles([{ name: "page.jpg", mimeType: "image/jpeg", buffer: Buffer.from("%PDF-1.7 not a photo") }]);
    await expect(page.getByText("Choose JPG or PNG photos. For a PDF, use Or upload a PDF.")).toBeVisible();

    await page.getByRole("button", { name: "Add field" }).click();
    await page.getByLabel("This document is none of the kinds listed below, which cannot be signed this way.").check();
    await page.getByRole("button", { name: "Save template" }).click();
    await expect(page).toHaveURL(/\/documents\/templates\/\d+\?saved=1$/, { timeout: PAGE_LOAD_MS });
    await expect(page.getByText("Fields placed: 1 of at most 100")).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/clients/${clientId}/documents/templates/new`);
    await hydrated(page);
    await page.getByLabel("Or photos or scans of the pages").setInputFiles([{ name: "IMG_0003.jpg", mimeType: "image/jpeg", buffer: turned(PAGE_JPEG) }]);
    await expect(page.getByText("Page 1 of 1")).toBeVisible({ timeout: PAGE_LOAD_MS });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await shot(page, "photo-upload-390");
  });

  test("the writer passes axe at 375 px", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await loginWithMfa(page, owner);
    await page.goto(templatePath);
    await hydrated(page);
    await expect(page.getByRole("textbox", { name: "Document text, part 1" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByRole("button", { name: "Add a signing box" }).click();
    await axe(page);
  });
});
