import { PDFDocument } from "@pdfme/pdf-lib";
import { expect, test } from "@playwright/test";
import { hydrated } from "./helpers";
import { createClientAsAdmin, deleteClientsNamed, seedSigningRequest, signingMethods } from "./users";

// Task QF-7: QA-3 phase B's PUB-038 (passed), ported as an editor spec (Chromium, Firefox and WebKit, playwright.editors.config.ts): the
// signer's link, the box ticked and the name typed, Draw instead, a stroke drawn with the mouse, Sign and agree; after a reload the page
// says it is signed, and the request records its signature as drawn. Each browser seeds its own request with the service role.
const CLIENT = "E2E Signature Pad Editors";
let clientId = 0;

async function contract(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (const n of [1, 2]) doc.addPage().drawText(`Agreement page ${n}`, { x: 72, y: 700, size: 12 });
  return doc.save();
}

test.beforeAll(async () => {
  await deleteClientsNamed(CLIENT); // left by an interrupted run
  clientId = await createClientAsAdmin(CLIENT);
});
test.afterAll(async () => {
  await deleteClientsNamed(CLIENT);
});

test("a signature drawn with the mouse signs the document, and it reads signed after a reload", async ({ page }) => {
  const token = await seedSigningRequest(clientId, await contract());
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/s/${token}`);
  await hydrated(page);
  await page.getByLabel(/I agree to use electronic records/).click();
  await expect(page.getByLabel(/I agree to use electronic records/)).toBeChecked();
  await page.getByLabel("Type your name").click();
  await page.keyboard.type("Casey Signer");
  await page.getByRole("button", { name: "Draw instead" }).click();
  await expect(page.getByText("Nothing drawn yet.")).toBeVisible();
  const pad = page.getByLabel("Signature drawing area");
  await pad.scrollIntoViewIfNeeded();
  const box = (await pad.boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + box.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(box.x + 20 + i * 20, box.y + box.height / 2 + (i % 2 ? 15 : -15), { steps: 2 });
  await page.mouse.up();
  await expect(page.getByText("Drawing ready.")).toBeVisible();
  await page.getByRole("button", { name: "Sign and agree" }).click();
  await expect(page).toHaveURL(/\?done=signed$/);

  await page.reload(); // the signed page has no form or button left to wait for
  await expect(page.getByRole("status")).toHaveText("Thank you. You signed this document.");
  await expect(page.getByRole("link", { name: "Download signed copy" })).toBeVisible();
  expect((await signingMethods(clientId)).at(-1)).toBe("drawn");
});
