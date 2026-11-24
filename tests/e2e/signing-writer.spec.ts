import { expect, type Locator, type Page, test } from "@playwright/test";
import { hydrated, loginWithMfa, owner, PAGE_LOAD_MS } from "./helpers";
import { createPackClient, deleteClientsNamed } from "./users";

// Task QF-5: the document writer used as a person uses it, with the mouse and the keyboard only (never fill, never setting its HTML): a
// click anywhere on the page puts the caret there; values go into words and in a row and never touch; the caret never stays inside a value;
// Backspace removes a value whole; bold, italic and both lists; a signing box, a page break and a logo; the preview; and a saved template
// opens again exactly as written. The page has the preview's width and a Letter page's shape, at 1440 and at 390. It passes in Chromium,
// Firefox and WebKit: `npm run test:e2e:writer` (playwright.writer.config.ts) runs it in the three.
const CLIENT = "E2E Signing Writer";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64");
let clientId = 0;

test.beforeAll(async () => {
  await deleteClientsNamed(CLIENT);
  clientId = await createPackClient(owner(), CLIENT, "ai-agency");
});
test.afterAll(async () => {
  await deleteClientsNamed(CLIENT);
});

async function typeInto(page: Page, field: Locator, words: string) {
  await field.click();
  await page.keyboard.type(words);
}
async function value(page: Page, name: string) {
  await page.getByRole("button", { name: "Insert a value" }).click();
  await page.getByRole("group", { name: "Insert a value" }).getByRole("button", { name, exact: true }).click();
}
// a real click on the letter `at` of the first `word` in the box (the letter's place is only read from the page)
async function clickLetter(page: Page, box: Locator, word: string, at: number) {
  const point = await box.evaluate(
    (root, [w, i]) => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const found = node.textContent!.indexOf(w as string);
        if (found < 0 || node.parentElement!.closest("[data-merge]")) continue;
        node.parentElement!.scrollIntoView({ block: "center" }); // in sight, as a person scrolls to it (never under the sticky toolbar)
        const range = document.createRange();
        range.setStart(node, found + (i as number));
        range.setEnd(node, found + (i as number) + 1);
        const rect = range.getBoundingClientRect();
        return { x: rect.left + 1, y: rect.top + rect.height / 2 };
      }
      return null;
    },
    [word, at],
  );
  await page.mouse.click(point!.x, point!.y);
}
// the document as it stands, read from the page: each part in order; text as words, *bold*, _italic_, [value], "/" for a line break, a
// list's items as "- " or "1. " lines; boxes and page breaks by their names; the logo by its address (its bytes)
async function written(page: Page) {
  return page.locator("#writer-page").evaluate((sheet) => {
    const inline = (node: Node): string =>
      Array.from(node.childNodes, (child) => {
        if (child.nodeType === Node.TEXT_NODE) return child.textContent!.replaceAll(String.fromCharCode(0xa0), " ");
        if (!(child instanceof HTMLElement)) return "";
        if (child.dataset.merge) return `[${child.dataset.merge}]`;
        if (child.tagName === "BR") return "/";
        if (child.tagName === "B" || child.tagName === "STRONG") return `*${inline(child)}*`;
        if (child.tagName === "I" || child.tagName === "EM") return `_${inline(child)}_`;
        if (["P", "H3", "H4", "DIV", "UL", "OL", "LI"].includes(child.tagName)) return ""; // a block inside a block is listed on its own
        return inline(child);
      }).join("");
    const parts: string[] = [];
    for (const item of sheet.querySelectorAll<HTMLElement>('[role="textbox"], [role="group"][id^="witem-"], img[alt="Your logo"]')) {
      if (item instanceof HTMLImageElement) parts.push(`logo ${item.src}`);
      else if (item.getAttribute("role") === "group") parts.push(item.getAttribute("aria-label")!);
      else
        for (const block of item.querySelectorAll("p, h3, h4, li"))
          parts.push(`${block.tagName === "LI" ? (block.parentElement!.tagName === "OL" ? "1. " : "- ") : ""}${inline(block).replace(/\/$/, "").trimEnd()}`);
    }
    return parts.filter((p) => p !== "");
  });
}
const lineOf = async (page: Page, start: string) => (await written(page)).find((p) => p.startsWith(start) || p.includes(start));

test("a person writes a document by hand, previews it and saves it, and it opens again exactly as written", async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginWithMfa(page);
  await page.goto(`/clients/${clientId}/documents/templates/new`);
  await hydrated(page);
  await typeInto(page, page.getByLabel("Template name"), "E2E Written by hand");
  await typeInto(page, page.getByLabel("Document title"), "Service agreement");
  await page.getByLabel("Write it here").click();

  // the page: as wide as the preview's pages, at least as tall as a Letter page of that width
  const sheet = page.locator("#writer-page");
  await sheet.evaluate((element) => element.scrollIntoView({ block: "center" }));
  const box = (await sheet.boundingBox())!;
  expect(Math.round(box.width)).toBe(704);
  expect(box.height).toBeGreaterThanOrEqual((box.width * 792) / 612 - 1);

  // 1. a click in the middle of the page, then typing
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.type("Service agreement");
  const text = page.getByRole("textbox", { name: "Document text, part 1" });
  await expect(text).toContainText("Service agreement");
  await page.keyboard.press("Enter");
  await page.keyboard.type("This agreement is between us.");

  // 2. and 3. a value in the middle of a word, typing after it, then Backspace takes the letter and the value whole
  await clickLetter(page, text, "agreement is", 5);
  await value(page, "First name");
  await page.keyboard.type("X");
  expect(await lineOf(page, "This agree")).toBe("This agree[contact.first_name]Xment is between us.");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  expect(await lineOf(page, "This agree")).toBe("This agreement is between us.");

  // a value at the end of a line, typed after; 4. two values in a row never touch; typing after them, before them, and on one
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Dear ");
  await value(page, "First name");
  await page.keyboard.type(", welcome.");
  expect(await lineOf(page, "Dear ")).toBe("Dear [contact.first_name], welcome.");
  await page.keyboard.press("Enter");
  await value(page, "First name");
  await value(page, "Business phone");
  expect(await lineOf(page, "[contact.first_name] [business.phone]")).toBe("[contact.first_name] [business.phone]");
  await page.keyboard.type(" is the line");
  await page.keyboard.press("Home");
  await page.keyboard.type("Call ");
  expect(await lineOf(page, "Call ")).toBe("Call [contact.first_name] [business.phone] is the line");
  await text.locator("[data-merge='business.phone']").evaluate((element) => element.scrollIntoView({ block: "center" })); // in sight, as a person sees it
  const phone = (await text.locator("[data-merge='business.phone']").boundingBox())!;
  await page.mouse.click(phone.x + phone.width - 4, phone.y + phone.height / 2);
  await page.keyboard.type("!");
  expect(await lineOf(page, "Call ")).toBe("Call [contact.first_name] [business.phone]! is the line");

  // fix round 1 (I2): End from a line that starts with a value reaches the line's end, not the value's
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await value(page, "First name");
  await page.keyboard.type(", welcome back.");
  await page.keyboard.press("Home");
  await page.keyboard.press("End");
  await page.keyboard.type("X");
  expect(await lineOf(page, ", welcome back")).toBe("[contact.first_name], welcome back.X");
  // a line that ends with a value and a typed space (fix round 1, M1: once reopened, Home still works on it in Firefox)
  await page.keyboard.press("Enter");
  await page.keyboard.type("Signed by ");
  await value(page, "First name");
  await page.keyboard.type(" ");

  // 5. both lists, then bold and italic (the buttons say when they are on)
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Bulleted list" }).click();
  await page.keyboard.type("First bullet");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Second bullet");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Numbered list" }).click();
  await page.keyboard.type("Step one");
  await expect(text.locator("ul > li")).toHaveCount(2);
  await expect(text.locator("ol > li")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Bold" }).click();
  await expect(page.getByRole("button", { name: "Bold" })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.type("Bold words");
  await page.getByRole("button", { name: "Bold" }).click();
  await page.keyboard.type(" plain ");
  await page.getByRole("button", { name: "Italic" }).click();
  await page.keyboard.type("italic words");
  await page.getByRole("button", { name: "Italic" }).click();
  expect(await lineOf(page, "*Bold")).toBe("*Bold words* plain _italic words_");

  // 6. a signing box at the end, a page break after the "Dear" line, a logo
  await page.getByRole("button", { name: "Add a signing box" }).click();
  await page.getByRole("group", { name: "Add a signing box" }).getByRole("button", { name: "Add it after this paragraph" }).click();
  await expect(page.getByRole("group", { name: "Signature box for signer 1 (Client)" })).toBeFocused();
  await clickLetter(page, text, "welcome", 2);
  await page.getByRole("button", { name: "Page break" }).click();
  await expect(page.getByRole("group", { name: "Page break" })).toBeFocused();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Logo", exact: true }).click();
  await (await chooser).setFiles({ name: "logo.png", mimeType: "image/png", buffer: PNG });
  await expect(page.getByRole("img", { name: "Your logo" })).toBeVisible();
  const before = await written(page);
  expect(before.slice(1)).toEqual([
    "Service agreement",
    "This agreement is between us.",
    "Dear [contact.first_name], welcome.",
    "Page break",
    "Call [contact.first_name] [business.phone]! is the line",
    "[contact.first_name], welcome back.X",
    "Signed by [contact.first_name]",
    "- First bullet",
    "- Second bullet",
    "1. Step one",
    "*Bold words* plain _italic words_",
    "Signature box for signer 1 (Client)",
  ]);
  expect(before[0]).toMatch(/^logo data:image\/png;base64,/);

  // 7. the preview and back
  await page.getByRole("tab", { name: "Preview pages" }).click();
  await expect(page.getByText("Page 1 of 2")).toBeVisible({ timeout: PAGE_LOAD_MS });
  await expect(page.getByText("Signature · 1")).toBeVisible();
  await page.getByRole("tab", { name: "Write" }).click();
  await expect(text).toBeVisible();

  // 8. saved, reloaded, the same document
  await page.getByLabel("This document is none of the kinds listed below, which cannot be signed this way.").click();
  await page.getByRole("button", { name: "Save template" }).click();
  await expect(page).toHaveURL(/\/documents\/templates\/\d+\?saved=1$/, { timeout: PAGE_LOAD_MS });
  await page.reload();
  await hydrated(page);
  await expect(page.getByLabel("Write it here")).toBeChecked();
  expect(await written(page)).toEqual(before);

  // fix round 1 (I2, M1), on the reopened page: End from a line that starts with a value; Home from the end of one that ends with a value
  await clickLetter(page, sheet, "back", 1);
  await page.keyboard.press("Home");
  await page.keyboard.press("End");
  await page.keyboard.type("Y");
  expect(await lineOf(page, ", welcome back")).toBe("[contact.first_name], welcome back.XY");
  const signed = sheet.locator("p", { hasText: "Signed by" });
  await signed.evaluate((element) => element.scrollIntoView({ block: "center" }));
  const end = (await signed.boundingBox())!;
  await page.mouse.click(end.x + end.width - 2, end.y + end.height / 2);
  await page.keyboard.press("Home");
  await page.keyboard.type("Z");
  expect(await lineOf(page, "Signed by")).toBe("ZSigned by [contact.first_name]");

  // ES-2b fix round 1 (correctness 3): a saved template saves as you go once the box is ticked, the writer's button edits too: the line says
  // so from the change until its save lands, and leaving before then asks first
  await page.getByLabel("This document is none of the kinds listed below, which cannot be signed this way.").click();
  await expect(page.getByText(/^All changes saved at /)).toBeVisible({ timeout: PAGE_LOAD_MS });
  const pageBreak = page.getByRole("group", { name: "Page break" });
  await pageBreak.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await pageBreak.getByRole("button", { name: "Move down" }).click();
  await expect(page.getByText("Not saved yet: it saves a moment after your last change.")).toBeVisible();
  let asked = "";
  page.once("dialog", (dialog) => {
    asked = dialog.message();
    void dialog.dismiss();
  });
  const here = page.url();
  await page.getByRole("navigation", { name: "Main" }).getByRole("link").first().click();
  await expect.poll(() => asked).toBe("Leave this page? Your last change is not saved yet.");
  expect(page.url()).toBe(here);
  await expect(page.getByText(/^All changes saved at /)).toBeVisible({ timeout: PAGE_LOAD_MS });
  const moved = await written(page);
  await page.reload();
  await hydrated(page);
  expect(await written(page)).toEqual(moved);
  expect(moved.slice(-2)).toEqual(["Page break", "Signature box for signer 1 (Client)"]); // moved down past the next part, and saved
});

// Fix round 1 (I1, M5): Chromium and WebKit's list commands nested the list and everything after it in one paragraph, so a box or a break
// went after all of it, and the style menu read the wrong line. Each lands after the paragraph or list the caret is in.
test("a box and a page break land after the list or paragraph the caret is in, and the style menu shows a heading after a list", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginWithMfa(page);
  await page.goto(`/clients/${clientId}/documents/templates/new`);
  await hydrated(page);
  await page.getByLabel("Write it here").click();
  const sheet = page.locator("#writer-page");
  await sheet.evaluate((element) => element.scrollIntoView({ block: "center" }));
  const box = (await sheet.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.type("Intro");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Bulleted list" }).click();
  await page.keyboard.type("First bullet");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Second bullet");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Terms apply.");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Payment is due.");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Last words.");
  expect(await written(page)).toEqual(["Intro", "- First bullet", "- Second bullet", "Terms apply.", "Payment is due.", "Last words."]);

  // M5: the panels are as wide as the page
  await page.getByRole("button", { name: "Insert a value" }).click();
  expect(Math.round((await page.getByRole("group", { name: "Insert a value" }).boundingBox())!.width)).toBe(Math.round(box.width));
  await page.keyboard.press("Escape");

  await clickLetter(page, sheet, "Second bullet", 3);
  await page.getByRole("button", { name: "Add a signing box" }).click();
  const panel = page.getByRole("group", { name: "Add a signing box" });
  expect(Math.round((await panel.boundingBox())!.width)).toBe(Math.round(box.width));
  await panel.getByRole("button", { name: "Add it after this paragraph" }).click();
  await expect(page.getByRole("group", { name: "Signature box for signer 1 (Client)" })).toBeFocused();
  expect(await written(page)).toEqual(["Intro", "- First bullet", "- Second bullet", "Signature box for signer 1 (Client)", "Terms apply.", "Payment is due.", "Last words."]);

  await clickLetter(page, sheet, "Terms", 2);
  await page.getByRole("button", { name: "Page break" }).click();
  await expect(page.getByRole("group", { name: "Page break" })).toBeFocused();
  expect(await written(page)).toEqual(["Intro", "- First bullet", "- Second bullet", "Signature box for signer 1 (Client)", "Terms apply.", "Page break", "Payment is due.", "Last words."]);

  // a heading on the line after the list: the style menu, by keyboard, then it shows Heading whenever the caret is back on that line
  await clickLetter(page, sheet, "Payment", 2);
  const style = page.getByLabel("Text style");
  await expect(style).toHaveValue("paragraph");
  await style.focus();
  await page.keyboard.press("ArrowDown");
  await expect(sheet.locator("h3")).toHaveText("Payment is due.");
  await clickLetter(page, sheet, "Last", 2);
  await expect(style).toHaveValue("paragraph");
  await clickLetter(page, sheet, "Payment", 2);
  await expect(style).toHaveValue("heading");
});

// Fix round 2 (R1, R3): the browsers' own list commands, left as they are, so Ctrl+Z gives the words back, and a selection of two lines
// stays selected. (R4, a line that ends with a value, is carried as C508: Chromium and WebKit take a value out of the line's list item.)
test("a list can be undone with Ctrl+Z and keeps a selection of two lines", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginWithMfa(page);
  await page.goto(`/clients/${clientId}/documents/templates/new`);
  await hydrated(page);
  await page.getByLabel("Write it here").click();
  const sheet = page.locator("#writer-page");
  await sheet.evaluate((element) => element.scrollIntoView({ block: "center" }));
  const box = (await sheet.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.type("Intro");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Some text");
  for (const [button, mark] of [["Bulleted list", "- "], ["Numbered list", "1. "]] as const) {
    await page.getByRole("button", { name: button }).click();
    expect(await written(page)).toEqual(["Intro", `${mark}Some text`]);
    await page.keyboard.press("Control+z");
    await expect.poll(() => written(page)).toEqual(["Intro", "Some text"]);
  }

  // two lines selected stay selected through a list command, and Ctrl+Z gives both back
  await page.keyboard.press("Control+a");
  await page.getByRole("button", { name: "Numbered list" }).click();
  expect(await written(page)).toEqual(["1. Intro", "1. Some text"]);
  expect(await page.evaluate(() => document.getSelection()!.toString())).toMatch(/Intro[\s\S]*Some text/);
  await page.keyboard.press("Control+z");
  await expect.poll(() => written(page)).toEqual(["Intro", "Some text"]);
});

// Fix round 3 (N1): on lines that end with a value, Chromium's list commands delete the values and WebKit's can delete a line. Such a
// change is undone at once and a note says what works; every value and word stays. Firefox makes the list.
test("a list never takes a value away: lines that end with a value keep it, and a note says what to do", async ({ page, browserName }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginWithMfa(page);
  const sheet = page.locator("#writer-page");
  const values = sheet.locator("[data-merge]");
  const note = page.getByRole("status").filter({ hasText: "That would remove a value. Type a word or a full stop after the value, then try again." });
  const guarded = browserName !== "firefox";
  async function fresh() {
    await page.goto(`/clients/${clientId}/documents/templates/new`);
    await hydrated(page);
    await page.getByLabel("Write it here").click();
    await sheet.evaluate((element) => element.scrollIntoView({ block: "center" }));
    const box = (await sheet.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  }
  const words = async () => (await written(page)).join(" | ");

  // one line, a click in its words
  await fresh();
  await page.keyboard.type("Dear ");
  await value(page, "First name");
  await clickLetter(page, sheet, "Dear", 1);
  await page.getByRole("button", { name: "Bulleted list" }).click();
  await expect(values).toHaveCount(1);
  expect(await words()).toContain("Dear"); // WebKit moves the value out of the new bullet (carried, C508), but keeps it
  if (browserName === "chromium") await expect(note).toBeVisible();

  // three lines that each end with a value, all selected
  await fresh();
  await page.keyboard.type("Client: ");
  await value(page, "First name");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Business: ");
  await value(page, "Business name");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Phone: ");
  await value(page, "Business phone");
  await page.keyboard.press("Control+a");
  await page.getByRole("button", { name: "Bulleted list" }).click();
  await expect(values).toHaveCount(3);
  const lines = ["Client: [contact.first_name]", "Business: [business.name]", "Phone: [business.phone]"];
  if (guarded) {
    await expect(note).toBeVisible();
    expect(await written(page)).toEqual(lines);
  } else expect(await written(page)).toEqual(lines.map((line) => `- ${line}`));

  // the note's advice: a full stop after the value, and the line becomes a bullet with its value
  await fresh();
  await page.keyboard.type("Phone: ");
  await value(page, "Business phone");
  await page.keyboard.type(".");
  await clickLetter(page, sheet, "Phone", 2);
  await page.getByRole("button", { name: "Bulleted list" }).click();
  await expect(values).toHaveCount(1);
  expect(await written(page)).toEqual(["- Phone: [business.phone]."]);
  await expect(note).toBeHidden();

  // a list turned off on lines that end with values
  await fresh();
  await page.getByRole("button", { name: "Bulleted list" }).click();
  await page.keyboard.type("Client: ");
  await value(page, "First name");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Phone: ");
  await value(page, "Business phone");
  expect(await written(page)).toEqual(["- Client: [contact.first_name]", "- Phone: [business.phone]"]);
  await page.keyboard.press("Control+a");
  await page.getByRole("button", { name: "Bulleted list" }).click();
  await expect(values).toHaveCount(2);
  // the words and values in order, whatever blocks the browser left them in (Firefox leaves them loose in the section)
  const all = () =>
    sheet.evaluate((element) => {
      const copy = element.cloneNode(true) as HTMLElement;
      copy.querySelectorAll<HTMLElement>("[data-merge]").forEach((v) => v.replaceWith(`[${v.dataset.merge}]`));
      return copy.textContent!.replaceAll(String.fromCharCode(0xa0), " ");
    });
  expect(await all()).toMatch(/Client: \[contact\.first_name\][\s\S]*Phone: \[business\.phone\]/);
});

// Fix round 4 (T1): the guard's note and the two panels stick with the toolbar, so they open in sight however far down the page the caret
// is (they sat in the page's flow under the sticking toolbar, far above the screen: the buttons seemed to do nothing).
for (const [width, height] of [[1440, 900], [390, 844]] as const) {
  test(`the note and the panels open in sight with the caret low on a long page, at ${width}`, async ({ page, browserName }) => {
    test.setTimeout(150_000);
    await page.setViewportSize({ width, height });
    await loginWithMfa(page);
    await page.goto(`/clients/${clientId}/documents/templates/new`);
    await hydrated(page);
    await page.getByLabel("Write it here").click();
    const sheet = page.locator("#writer-page");
    await sheet.evaluate((element) => element.scrollIntoView({ block: "center" }));
    const box = (await sheet.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    for (let line = 1; line <= 24; line++) {
      await page.keyboard.type(`Line ${line} of the terms.`);
      await page.keyboard.press("Enter");
    }
    await page.keyboard.type("Client: ");
    // each panel, opened from the toolbar with the caret down here, is in sight (the toolbar button closes it again)
    for (const name of ["Insert a value", "Add a signing box"]) {
      await page.getByRole("button", { name, exact: true }).click();
      await expect(page.getByRole("group", { name })).toBeInViewport({ ratio: 0.95 });
      await page.getByRole("button", { name, exact: true }).click();
      await expect(page.getByRole("group", { name })).toHaveCount(0);
    }
    // the guard's note: the line ends with a value, a click in its words, Bulleted list (Chromium's command would delete the value)
    await value(page, "First name");
    await clickLetter(page, sheet, "Client", 2);
    await page.getByRole("button", { name: "Bulleted list" }).click();
    await expect(sheet.locator("[data-merge]")).toHaveCount(1);
    if (browserName === "chromium") await expect(page.getByRole("status").filter({ hasText: "That would remove a value. Type a word or a full stop after the value, then try again." })).toBeInViewport({ ratio: 0.95 });
  });
}

test("on a phone the page keeps a page's shape, values stay inside it, the caret after them types, and a missing box is said plainly", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await loginWithMfa(page);
  await page.goto(`/clients/${clientId}/documents/templates/new`);
  await hydrated(page);
  await typeInto(page, page.getByLabel("Template name"), "E2E Written on a phone");
  await typeInto(page, page.getByLabel("Document title"), "Agreement");
  await page.getByLabel("Write it here").click();
  const sheet = page.locator("#writer-page");
  await sheet.evaluate((element) => element.scrollIntoView({ block: "center" }));
  const box = (await sheet.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual((box.width * 792) / 612 - 1);

  await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.75);
  await page.keyboard.type("Dear ");
  await value(page, "First name");
  await value(page, "Business phone");
  const text = page.getByRole("textbox", { name: "Document text, part 1" });
  for (const chip of await text.locator("[data-merge]").all()) {
    const at = (await chip.boundingBox())!;
    expect(at.x + at.width).toBeLessThanOrEqual(box.x + box.width);
  }
  await page.keyboard.press("Control+End");
  await page.keyboard.type("X");
  // fix round 1 (M2): typed later at the line's end, right after the value, with no stray space
  expect(await lineOf(page, "Dear ")).toBe("Dear [contact.first_name] [business.phone]X");
  // a click in the page's top margin types at the start of the text
  await sheet.evaluate((element) => element.scrollIntoView({ block: "center" }));
  const top = (await sheet.boundingBox())!;
  await page.mouse.click(top.x + top.width / 2, top.y + 6);
  await page.keyboard.type("Hi ");
  expect(await lineOf(page, "Dear ")).toBe("Hi Dear [contact.first_name] [business.phone]X");
  // a click on a value's left half (on its words, not its edge) types before it
  const phone = (await text.locator("[data-merge='business.phone']").boundingBox())!;
  await page.mouse.click(phone.x + phone.width * 0.35, phone.y + phone.height / 2);
  await page.keyboard.type("+");
  expect(await lineOf(page, "Dear ")).toBe("Hi Dear [contact.first_name] +[business.phone]X");
  // fix round 1 (I3): Shift+click on a value extends the selection; a right-click on a value keeps it (Copy has something to copy)
  const selected = () => page.evaluate(() => document.getSelection()!.toString());
  await page.keyboard.press("Home");
  const later = (await text.locator("[data-merge='business.phone']").boundingBox())!;
  await page.keyboard.down("Shift");
  await page.mouse.click(later.x + later.width * 0.8, later.y + later.height / 2);
  await page.keyboard.up("Shift");
  expect(await selected()).toContain("Business phone");
  await page.keyboard.press("Control+a");
  const all = await selected();
  expect(all).toContain("Contact first name");
  const first = (await text.locator("[data-merge='contact.first_name']").boundingBox())!;
  await page.mouse.click(first.x + first.width / 2, first.y + first.height / 2, { button: "right" });
  expect(await selected()).toBe(all);
  await page.keyboard.press("Escape");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.getByRole("tab", { name: "Preview pages" }).click();
  await expect(page.getByText("Page 1 of 1")).toBeVisible({ timeout: PAGE_LOAD_MS });
  await page.getByRole("tab", { name: "Write" }).click();
  await page.getByLabel("This document is none of the kinds listed below, which cannot be signed this way.").click();
  await page.getByRole("button", { name: "Save template" }).click();
  // fix round 1 (M4): the words of the button, and a way to it
  // fix round 2 (R2): why, then the button's words and the panel's choice
  await expect(page.locator("#template-error")).toHaveText("Signer 1 (Client) needs a place to sign. Use Add a signing box and choose Signature.");
  await page.getByRole("button", { name: "Go to Add a signing box" }).click();
  await expect(page.getByRole("button", { name: "Add a signing box", exact: true })).toBeFocused();
});
