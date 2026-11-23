import { PDFDocument } from "@pdfme/pdf-lib";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { type Credentials, hydrated, loginWithMfa, PAGE_LOAD_MS } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp } from "./users";

// Task QF-7: QA-3 phase B's PAY-054 (passed), ported as an editor spec (Chromium, Firefox and WebKit, playwright.editors.config.ts): a
// template from an uploaded PDF (picked in the file chooser), a Signature field dragged from the list of kinds onto page 1 with the mouse,
// then moved with the pointer and the arrow keys, saved, and in the same place after a reload. This spec's own owner and client.
const CLIENT = "E2E Field Drag Editors";
const ownerEmail = "e2e-field-drag-editor-owner@example.com";
const FIELD = "Signature for signer 1 (Client), page 1";
let owner: Credentials;
let clientId = 0;

async function contract(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.addPage().drawText("Service agreement page 1", { x: 72, y: 700, size: 12 });
  doc.addPage().drawText("Service agreement page 2", { x: 72, y: 700, size: 12 });
  return Buffer.from(await doc.save());
}
async function typeInto(page: Page, field: Locator, text: string) {
  await field.click();
  await page.keyboard.type(text);
}
const left = (page: Page) => page.getByLabel("From left (%)");
const top = (page: Page) => page.getByLabel("From top (%)");

test.describe("the signing field editor", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "ai-agency");
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(ownerEmail);
  });

  test("a field dragged onto a page, moved by the pointer and the keys, saved, in the same place after a reload", async ({ page, browserName }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/documents/templates/new`);
    await hydrated(page);
    await typeInto(page, page.getByLabel("Template name"), `E2E ${browserName} drag template`);
    await typeInto(page, page.getByLabel("Document title"), "Service agreement");
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByLabel("Or upload a PDF").click()]);
    await chooser.setFiles({ name: "agreement.pdf", mimeType: "application/pdf", buffer: await contract() });
    await expect(page.getByText("Page 2 of 2")).toBeVisible({ timeout: PAGE_LOAD_MS }); // uploaded, then drawn page by page
    await page.getByLabel("Role, signer 1").click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Client");

    const field = page.getByRole("button", { name: FIELD, exact: true });
    if (browserName === "webkit") {
      // Playwright's WebKit on Windows never starts an HTML5 drag (the mouse moves, no dragstart fires), so in WebKit the field is placed
      // the keyboard's way: Add field puts it in the page's centre with focus on it
      await page.getByRole("button", { name: "Add field" }).focus();
      await page.keyboard.press("Enter");
      await expect(field).toBeFocused();
    } else {
      const kind = page.getByRole("group", { name: "Kinds of field: press one, then click a page" }).getByRole("button", { name: "Signature", exact: true });
      const firstPage = page.getByRole("list", { name: "Pages of the document" }).getByRole("listitem").first().locator("div.relative");
      await kind.scrollIntoViewIfNeeded();
      const from = (await kind.boundingBox())!;
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(from.x + from.width / 2 + 10, from.y + from.height / 2 + 10, { steps: 3 }); // a native drag starts after a little move
      // the page is below the list of kinds: the wheel scrolls it up mid-drag, as a person does, until the drop point is on screen
      const inView = (b: { y: number; height: number } | null) => b !== null && b.y >= 0 && b.y + b.height * 0.4 <= 860;
      const settled = async () => {
        // a wheel scroll can still be moving the page: read its place until two reads agree
        let box = (await firstPage.boundingBox())!;
        for (let i = 0; i < 20; i++) {
          await page.waitForTimeout(100);
          const now = (await firstPage.boundingBox())!;
          if (now.y === box.y) break;
          box = now;
        }
        return box;
      };
      for (let i = 0; i < 12 && !inView(await settled()); i++) await page.mouse.wheel(0, 150);
      const onto = await settled();
      await page.mouse.move(onto.x + onto.width * 0.3, onto.y + onto.height * 0.4, { steps: 15 });
      await page.mouse.up();
      await expect(field).toBeVisible();
      // its centre is where it was dropped: 30 % in and 40 % down the page
      const [dropped, sheet] = [(await field.boundingBox())!, (await firstPage.boundingBox())!];
      expect((dropped.x + dropped.width / 2 - sheet.x) / sheet.width).toBeCloseTo(0.3, 2);
      expect((dropped.y + dropped.height / 2 - sheet.y) / sheet.height).toBeCloseTo(0.4, 2);
    }
    await expect(page.getByText("Fields placed: 1 of at most 100")).toBeVisible();

    // the pointer: pressed on the field, moved right, let go
    const leftBefore = Number(await left(page).inputValue());
    const box = (await field.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2, { steps: 10 });
    await page.mouse.up();
    await expect.poll(async () => Number(await left(page).inputValue())).toBeGreaterThan(leftBefore + 5);
    // the keys: three steps down, 1 % each
    await field.focus();
    const topBefore = Number(await top(page).inputValue());
    for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowDown");
    await expect.poll(async () => Number(await top(page).inputValue())).toBeCloseTo(topBefore + 3, 1);
    const placed = { left: await left(page).inputValue(), top: await top(page).inputValue() };

    await page.getByText("This document is none of the kinds listed below, which cannot be signed this way.").click();
    await page.getByRole("button", { name: "Save template" }).click();
    await expect(page).toHaveURL(/\/documents\/templates\/\d+\?saved=1$/, { timeout: PAGE_LOAD_MS });
    await page.reload();
    await hydrated(page);
    await expect(page.getByText("Page 2 of 2")).toBeVisible({ timeout: PAGE_LOAD_MS });
    await expect(page.getByText("Fields placed: 1 of at most 100")).toBeVisible();
    await page.getByRole("button", { name: `Choose ${FIELD}`, exact: true }).click();
    await expect(left(page)).toHaveValue(placed.left);
    await expect(top(page)).toHaveValue(placed.top);
  });
});
