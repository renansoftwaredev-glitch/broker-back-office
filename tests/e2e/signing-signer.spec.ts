import { readFileSync } from "node:fs";
import { PDFDocument } from "@pdfme/pdf-lib";
import { expect, test } from "@playwright/test";
import { axe, hydrated, signAndAgree } from "./helpers";
import { addSigningField, corruptSignedCopy, createClientAsAdmin, deleteClientsNamed, makePlatformOwner, restoreOwnAgency, seedSigningRequest, setDemoClient, setSigningAccessCode, setSigningEmailCode, signingEventKinds, signingMethods } from "./users";

// The signer link, /s/<token> (engine Task 84a), opened in fresh browser contexts with no login. Each test seeds its own request with the
// service role (the send form is Task 84b).
const CLIENT = "E2E Signing";
const TITLE = "E2E Service agreement";
let clientId = 0;

async function contract(pages = 2): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i += 1) doc.addPage().drawText(`Agreement page ${i + 1}`, { x: 72, y: 700, size: 12 });
  return doc.save();
}

test.beforeAll(async () => {
  await deleteClientsNamed(CLIENT);
  clientId = await createClientAsAdmin(CLIENT);
});
test.afterAll(async () => {
  await deleteClientsNamed(CLIENT);
});

test("the contact signs with a typed name without JavaScript", async ({ browser }) => {
  const token = await seedSigningRequest(clientId, await contract());
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(`/s/${token}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(TITLE);
  await expect(page.getByText(`${CLIENT} sent you this document to sign.`)).toBeVisible();
  await expect(page.getByRole("button", { name: "Draw instead" })).toHaveCount(0); // no button that would do nothing
  await page.getByLabel("I agree to use electronic records and signatures for this document, and I could open and read it above.").check();
  await page.getByLabel("Type your name").fill("Casey Signer");
  await page.getByRole("button", { name: "Sign and agree" }).click();
  await expect(page).toHaveURL(new RegExp(`/s/${token}\\?done=signed$`));
  await expect(page.getByRole("status")).toHaveText("Thank you. You signed this document.");
  await expect(page.getByRole("link", { name: "Download signed copy" })).toBeVisible();
  await context.close();
});

test("a drawn signature signs and the signer downloads the copy", async ({ browser }) => {
  const token = await seedSigningRequest(clientId, await contract());
  const context = await browser.newContext({ acceptDownloads: true });
  const page = await context.newPage();
  await page.goto(`/s/${token}`);
  await hydrated(page);
  // a wide screen shows the document in the page, and the record says it was shown there (review I3)
  await expect(page.locator("iframe")).toHaveCount(1);
  await expect.poll(() => signingEventKinds(token)).toContain("opened:iframe");
  await page.getByLabel(/I agree to use electronic records/).check();
  await page.getByLabel("Type your name").fill("Casey Signer");
  await page.getByRole("button", { name: "Draw instead" }).click();
  const pad = page.getByLabel("Signature drawing area");
  const box = (await pad.boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + box.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 10; i += 1) await page.mouse.move(box.x + 20 + i * 20, box.y + box.height / 2 + (i % 2 ? 15 : -15));
  await page.mouse.up();
  await expect(page.getByText("Drawing ready.")).toBeVisible();
  await signAndAgree(page);
  await expect(page).toHaveURL(/\?done=signed$/);
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download signed copy" }).click()]);
  const bytes = readFileSync((await download.path())!);
  expect(bytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");
  expect((await PDFDocument.load(bytes)).getPageCount()).toBe(4); // the 2 pages, a signature page and the certificate
  await expect(page.getByText(/^[0-9a-f]{64}$/)).toBeVisible(); // the signed copy's SHA-256
  expect((await signingMethods(clientId)).at(-1)).toBe("drawn");
  await context.close();
});

test("the signing page works at 375 px, leads with Open the document, and passes axe", async ({ browser }) => {
  const token = await seedSigningRequest(clientId, await contract());
  const context = await browser.newContext({ viewport: { width: 375, height: 812 } });
  const page = await context.newPage();
  await page.goto(`/s/${token}`);
  await hydrated(page);
  const first = page.getByRole("main").getByRole("link").first();
  await expect(first).toHaveText("Open the document");
  await expect(first).toBeVisible();
  await expect(page.locator("iframe")).toHaveCount(0); // no frame on a phone: nothing loads the document behind the signer's back (review I3)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await expect.poll(() => signingEventKinds(token)).toContain("viewed");
  expect(await signingEventKinds(token)).not.toContain("opened");
  // the signer opens it: now it is recorded, as opened
  const [tab] = await Promise.all([context.waitForEvent("page"), first.click()]);
  await expect.poll(() => signingEventKinds(token)).toContain("opened:document");
  await tab.close();
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await axe(page);
  // keyboard only: tick, type, sign
  await page.getByLabel(/I agree to use electronic records/).focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("Tab");
  await page.keyboard.type("Casey Signer");
  await page.getByRole("button", { name: "Sign and agree" }).focus();
  await page.keyboard.press("Enter");
  // Task ES-2b: the Finish dialog lists what will be signed, with Sign now focused, and passes axe; Enter signs
  const finish = page.getByRole("dialog", { name: "Check before you sign" });
  await expect(finish).toContainText("You sign as Casey Signer, with your typed name.");
  await expect(finish.getByRole("button", { name: "Sign now" })).toBeFocused();
  await axe(page);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\?done=signed$/);
  await axe(page);
  await context.close();
});

// ES-2b fix round 1 (correctness 4): keyboard only through the Sign here boxes: a box by Enter on it, the next by Enter on the bar's Next,
// which then hands the focus to the sign button; the Finish dialog; Enter signs
test("keyboard only, through the Sign here boxes", async ({ browser }) => {
  const token = await seedSigningRequest(clientId, await contract());
  addSigningField(token, "signature", { x: 0.1, y: 0.8, w: 0.3, h: 0.06 });
  addSigningField(token, "initials", { x: 0.6, y: 0.9, w: 0.15, h: 0.05 });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.goto(`/s/${token}`);
  await hydrated(page);
  await expect(page.getByText("Page 2 of 2")).toBeVisible({ timeout: 60_000 });
  await page.getByLabel(/I agree to use electronic records/).focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("Tab");
  await page.keyboard.type("Casey Signer");
  await page.getByRole("button", { name: "Sign here: Signature, page 1", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Signature, page 1: signed. Press to take your signature out." })).toHaveAttribute("aria-pressed", "true");
  const next = page.getByRole("button", { name: "Next: Sign here: Initials, page 1" });
  await next.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Initials, page 1: signed. Press to take your signature out." })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Sign and agree" })).toBeFocused();
  await page.keyboard.press("Enter");
  const finish = page.getByRole("dialog", { name: "Check before you sign" });
  await expect(finish).toContainText("Initials, page 1: CS");
  await expect(finish.getByRole("button", { name: "Sign now" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\?done=signed$/);
  await context.close();
});

test("the signer page and the document carry their header sets", async ({ request }) => {
  const token = await seedSigningRequest(clientId, await contract());
  const pageHeaders = (await request.get(`/s/${token}`)).headers();
  expect(pageHeaders["x-robots-tag"]).toBe("noindex, nofollow");
  expect(pageHeaders["referrer-policy"]).toBe("no-referrer");
  expect(pageHeaders["cache-control"]).toMatch(/no-store/); // dev cannot send "private" (F5); the unit test covers it
  expect(pageHeaders["content-security-policy"]).toMatch(/^default-src 'self'; .*; frame-ancestors 'none'$/); // the app's policy, never framed (Task 92-2)
  expect(pageHeaders["x-frame-options"]).toBe("DENY");
  const document = await request.get(`/s/${token}/document`);
  expect(document.status()).toBe(200);
  const documentHeaders = document.headers();
  expect(documentHeaders["content-security-policy"]).toBe("frame-ancestors 'self'");
  expect(documentHeaders["x-frame-options"]).toBe("SAMEORIGIN");
  expect(documentHeaders["x-content-type-options"]).toBe("nosniff");
  expect(documentHeaders["content-type"]).toBe("application/pdf");
  expect(documentHeaders["content-disposition"]).toBe('inline; filename="document.pdf"');
  expect(documentHeaders["x-robots-tag"]).toBe("noindex, nofollow");
  const sign = await request.post(`/s/${token}/sign`, { form: { name: "x" }, maxRedirects: 0 });
  expect(sign.headers()["x-frame-options"]).toBe("DENY");
  expect((await request.get(`/s/${"x".repeat(43)}`)).status()).toBe(404);
  // a signed copy that changed in storage is refused in words, as text
  await request.post(`/s/${token}/sign`, { form: { consent: "on", name: "Casey Signer", method: "typed" }, maxRedirects: 0 });
  await corruptSignedCopy(token);
  const changed = await request.get(`/s/${token}/document`);
  expect(changed.status()).toBe(409);
  expect(changed.headers()["content-type"]).toBe("text/plain; charset=utf-8");
  expect(await changed.text()).toBe(`This file has changed since it was signed. Contact ${CLIENT}.`);
});

// Task ES-2a (item 8): a signer with an access code sees only the code step, a plain form that works without JavaScript, until it passes.
test("an access code: only the code step until the code passes, without JavaScript, and it passes axe", async ({ browser }) => {
  const token = await seedSigningRequest(clientId, await contract());
  setSigningAccessCode(token, "BLUE7731");
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(`/s/${token}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(TITLE);
  await expect(page.getByRole("heading", { level: 2, name: "Confirm it is you" })).toBeVisible();
  await expect(page.locator("iframe")).toHaveCount(0); // no document, no fields, no signing form
  await expect(page.getByLabel("Type your name")).toHaveCount(0);
  const direct = await page.request.get(`/s/${token}/document`, { maxRedirects: 0 });
  expect([direct.status(), direct.headers().location]).toEqual([303, `/s/${token}?error=IDENTITY`]);
  await page.getByLabel("Access code").fill("blue 7730");
  await page.getByRole("button", { name: "Open the document" }).click();
  await expect(page).toHaveURL(new RegExp(`/s/${token}\\?error=CODE_WRONG$`));
  await expect(page.getByRole("status")).toHaveText("That code is not right. Check it and try again.");
  await expect(page.getByText("4 tries left before this link locks.")).toBeVisible();
  await page.getByLabel("Access code").fill("blue-7731");
  await page.getByRole("button", { name: "Open the document" }).click();
  await expect(page).toHaveURL(new RegExp(`/s/${token}\\?done=identity$`));
  await page.getByLabel("I agree to use electronic records and signatures for this document, and I could open and read it above.").check();
  await page.getByLabel("Type your name").fill("Casey Signer");
  await page.getByRole("button", { name: "Sign and agree" }).click();
  await expect(page).toHaveURL(/\?done=signed$/);
  expect(await signingEventKinds(token)).toEqual(expect.arrayContaining(["identity_failed", "identity_passed", "signed"]));
  await context.close();

  // with JavaScript, the code step passes axe, and opening it records nothing (a link scanner's GET)
  const other = await seedSigningRequest(clientId, await contract());
  setSigningAccessCode(other, "GREEN42");
  const js = await browser.newContext();
  const shown = await js.newPage();
  await shown.goto(`/s/${other}`);
  await hydrated(shown);
  await expect(shown.getByLabel("Access code")).toBeVisible();
  await axe(shown);
  expect(await signingEventKinds(other)).toEqual(["sent"]);
  await js.close();
});

// ES-2a fix round 2 (I2): a name never blocks the signing (it prints smaller, then cut, and the certificate holds it whole), typed or drawn,
// so it is never marked (fix round 1's m3 re-check on Draw instead and Type instead has no name to mark any more)
test("a name longer than its box is never marked, typed or drawn", async ({ browser }) => {
  const token = await seedSigningRequest(clientId, await contract());
  addSigningField(token, "signature", { x: 0.1, y: 0.8, w: 0.1, h: 0.03 });
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/s/${token}`);
  await hydrated(page);
  const name = page.getByLabel("Type your name");
  await name.fill("Casey Signerwithaverylongname Andanotherlongfamilyname Thirdname Fourthname");
  await page.waitForTimeout(1_000); // past the fit check's 700 ms wait
  await expect(name).not.toHaveAttribute("aria-invalid", "true");
  await page.getByRole("button", { name: "Draw instead" }).click();
  await page.getByRole("button", { name: "Type instead" }).click();
  await page.waitForTimeout(1_000);
  await expect(name).not.toHaveAttribute("aria-invalid", "true");
  await expect(page.getByText(/too long to print/)).toHaveCount(0);
  await context.close();
});

// ES-2a fix round 1 (item 15, review m10): a stroke the browser cancels (a scroll, a palm, a call) is kept as drawn, and later moves with
// the button still down draw nothing. The browser's pointercancel cannot come from the mouse, so it is sent to the pad here.
test("a stroke the browser cancels is kept, and nothing more is drawn until the next press", async ({ browser }) => {
  const token = await seedSigningRequest(clientId, await contract());
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/s/${token}`);
  await hydrated(page);
  await page.getByRole("button", { name: "Draw instead" }).click();
  const pad = page.getByLabel("Signature drawing area");
  await pad.scrollIntoViewIfNeeded();
  const box = (await pad.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.5, { steps: 5 });
  await pad.dispatchEvent("pointercancel", { pointerId: 1, pointerType: "mouse", isPrimary: true });
  await expect(page.getByText("Drawing ready.")).toBeVisible();
  await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.5, { steps: 5 });
  await page.mouse.up();
  const ink = (x: number) =>
    pad.evaluate((canvas: HTMLCanvasElement, at: number) => canvas.getContext("2d")!.getImageData(at * canvas.width, canvas.height / 2, 1, 1).data[3]! > 0, x);
  expect(await ink(0.3)).toBe(true);
  expect(await ink(0.7)).toBe(false);
  await context.close();
});

// ES-2a fix round 3 (D1): a typed demo client emails no one, so its signer sees the code on the page and opens the document with it; a real
// client's signer never sees a code on the page (here no email sender is set up, so the page says the code could not be emailed). C608: a
// typed demo client shows its code only in our own agency, so the client's agency is named ours for the demo half and put back after.
test("the code step shows a demo client's code on the page, and never a real client's", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  const real = await seedSigningRequest(clientId, await contract());
  setSigningEmailCode(real);
  await page.goto(`/s/${real}`);
  await hydrated(page);
  await page.getByRole("button", { name: "Email me a code" }).click();
  await expect(page.getByRole("status")).toHaveText(/./);
  await expect(page.locator("main")).not.toContainText(/\b\d{6}\b/);
  expect((await context.cookies()).map((c) => c.name)).not.toContain("signer_demo_code");

  const demo = await seedSigningRequest(clientId, await contract());
  setSigningEmailCode(demo);
  setDemoClient(clientId, true);
  let ownBefore: number | null | undefined;
  try {
    ownBefore = await makePlatformOwner(clientId);
    await page.goto(`/s/${demo}`);
    await hydrated(page);
    await page.getByRole("button", { name: "Email me a code" }).click();
    const shown = page.getByText(/^This is a demo client, so no email goes out\. Your code is \d{6}\. A real client gets it by email\.$/);
    await expect(shown).toBeVisible();
    await expect(page.getByRole("status")).toHaveText("Your demo code is shown below. It works for 10 minutes."); // C607: never "we emailed"
    const code = /\d{6}/.exec(await shown.innerText())![0];
    await page.getByLabel("The 6-digit code shown above").fill(code);
    await page.getByRole("button", { name: "Open the document" }).first().click();
    await expect(page.getByLabel("Type your name")).toBeVisible();
  } finally {
    if (ownBefore !== undefined) restoreOwnAgency(ownBefore);
    setDemoClient(clientId, false);
  }
  await context.close();
});
