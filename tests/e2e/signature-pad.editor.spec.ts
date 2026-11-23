import { PDFDocument } from "@pdfme/pdf-lib";
import type { Locator } from "@playwright/test";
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
  await page.getByRole("dialog", { name: "Check before you sign" }).getByRole("button", { name: "Sign now" }).click(); // Task ES-2b: the Finish dialog
  await expect(page).toHaveURL(/\?done=signed$/);

  await page.reload(); // the signed page has no form or button left to wait for
  await expect(page.getByRole("status")).toHaveText("Thank you. You signed this document.");
  await expect(page.getByRole("link", { name: "Download signed copy" })).toBeVisible();
  expect((await signingMethods(clientId)).at(-1)).toBe("drawn");
});

// ES-2a fix round 1 (item 15, review m10): the pad at twice the screen's density, with the mouse. A click leaves a dot; a stroke dragged
// out of the pad is kept and ends there (moving back in draws nothing); a resize draws every stroke again at the pad's new size; the
// canvas has the pad's shown size times the density (the 1200 x 400 cap is not reached here). Pixels are read from the canvas (a page script that only reads).
test.describe("at twice the screen's density", () => {
  test.use({ deviceScaleFactor: 2 });

  // whether the canvas has ink at a share of its width and height
  const inked = (pad: Locator, x: number, y: number) =>
    pad.evaluate((canvas: HTMLCanvasElement, at: number[]) => canvas.getContext("2d")!.getImageData(at[0]! * canvas.width, at[1]! * canvas.height, 1, 1).data[3]! > 0, [x, y]);
  const width = (pad: Locator) => pad.evaluate((canvas: HTMLCanvasElement) => canvas.width);
  const height = (pad: Locator) => pad.evaluate((canvas: HTMLCanvasElement) => canvas.height);
  // the canvas is the pad's shown width inside its 1 px border, times the density, and a third as tall
  const followsPad = async (pad: Locator) => {
    const shown = (await pad.boundingBox())!;
    await expect.poll(() => width(pad)).toBeCloseTo((shown.width - 2) * 2, 0);
    expect(await height(pad)).toBeCloseTo((await width(pad)) / 3, 0);
  };

  test("a dot on a click, a stroke kept when it leaves the pad, a sharp redraw after a resize", async ({ page }) => {
    const token = await seedSigningRequest(clientId, await contract());
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/s/${token}`);
    await hydrated(page);
    await page.getByLabel(/I agree to use electronic records/).click();
    await page.getByLabel("Type your name").click();
    await page.keyboard.type("Casey Signer");
    await page.getByRole("button", { name: "Draw instead" }).click();
    const pad = page.getByLabel("Signature drawing area");
    await pad.scrollIntoViewIfNeeded();
    const box = (await pad.boundingBox())!;
    await followsPad(pad);

    // a click (no move) is a dot
    await page.mouse.click(box.x + box.width * 0.2, box.y + box.height * 0.5);
    await expect(page.getByText("Drawing ready.")).toBeVisible();
    expect(await inked(pad, 0.2, 0.5)).toBe(true);

    // a stroke that leaves the pad ends there and is kept; moving back in with the button up draws nothing
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.3);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.3, { steps: 5 });
    await page.mouse.move(box.x + box.width + 60, box.y + box.height * 0.3, { steps: 5 });
    await page.mouse.up();
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.8, { steps: 5 });
    expect(await inked(pad, 0.6, 0.3)).toBe(true);
    expect(await inked(pad, 0.6, 0.8)).toBe(false);
    const before = await page.locator("input[name=signature]").inputValue();
    expect(before).toMatch(/^data:image\/png;base64,/);

    // narrower: the canvas follows the pad and both strokes are drawn again where they were
    await page.setViewportSize({ width: 390, height: 844 });
    expect((await pad.boundingBox())!.width).toBeGreaterThan(0);
    await followsPad(pad);
    expect(await inked(pad, 0.2, 0.5)).toBe(true);
    expect(await inked(pad, 0.6, 0.3)).toBe(true);
    expect(await inked(pad, 0.6, 0.8)).toBe(false);
    const after = await page.locator("input[name=signature]").inputValue();
    expect(after).toMatch(/^data:image\/png;base64,/);
    expect(after).not.toBe(before); // the saved drawing is the redrawn canvas

    await page.getByRole("button", { name: "Sign and agree" }).click();
    await page.getByRole("dialog", { name: "Check before you sign" }).getByRole("button", { name: "Sign now" }).click(); // Task ES-2b: the Finish dialog
    await expect(page).toHaveURL(/\?done=signed$/);
    expect((await signingMethods(clientId)).at(-1)).toBe("drawn");
  });
});
