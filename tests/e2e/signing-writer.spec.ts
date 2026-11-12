import { expect, type Locator, type Page, test } from "@playwright/test";
import { hydrated, loginWithMfa, owner } from "./helpers";
import { createPackClient, deleteClientsNamed } from "./users";

// Task QF-5: the document writer used as a person uses it, with the mouse and the keyboard only (never fill, never setting its HTML): a
// click anywhere on the page puts the caret there; values go into words and in a row and never touch; the caret never stays inside a value;
// Backspace removes a value whole; bold, italic and both lists; a signing box, a page break and a logo; the preview; and a saved template
// opens again exactly as written. The page has the preview's width and a Letter page's shape, at 1440 and at 390. It passes in Chromium,
// Firefox and WebKit (run it with a config that has the three as projects).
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
        if (child.nodeType === Node.TEXT_NODE) return child.textContent!.replace(/ /g, " ");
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
    "- First bullet",
    "- Second bullet",
    "1. Step one",
    "*Bold words* plain _italic words_",
    "Signature box for signer 1 (Client)",
  ]);
  expect(before[0]).toMatch(/^logo data:image\/png;base64,/);

  // 7. the preview and back
  await page.getByRole("tab", { name: "Preview pages" }).click();
  await expect(page.getByText("Page 1 of 2")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Signature · 1")).toBeVisible();
  await page.getByRole("tab", { name: "Write" }).click();
  await expect(text).toBeVisible();

  // 8. saved, reloaded, the same document
  await page.getByLabel("This document is none of the kinds listed below, which cannot be signed this way.").click();
  await page.getByRole("button", { name: "Save template" }).click();
  await expect(page).toHaveURL(/\/documents\/templates\/\d+\?saved=1$/, { timeout: 20_000 });
  await page.reload();
  await hydrated(page);
  await expect(page.getByLabel("Write it here")).toBeChecked();
  expect(await written(page)).toEqual(before);
});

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
  expect(await lineOf(page, "Dear ")).toBe("Dear [contact.first_name] [business.phone] X");
  // a click in the page's top margin types at the start of the text
  await sheet.evaluate((element) => element.scrollIntoView({ block: "center" }));
  const top = (await sheet.boundingBox())!;
  await page.mouse.click(top.x + top.width / 2, top.y + 6);
  await page.keyboard.type("Hi ");
  expect(await lineOf(page, "Dear ")).toBe("Hi Dear [contact.first_name] [business.phone] X");
  // a click on a value's left half (on its words, not its edge) types before it
  const phone = (await text.locator("[data-merge='business.phone']").boundingBox())!;
  await page.mouse.click(phone.x + phone.width * 0.35, phone.y + phone.height / 2);
  await page.keyboard.type("+");
  expect(await lineOf(page, "Dear ")).toBe("Hi Dear [contact.first_name] +[business.phone] X");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.getByRole("tab", { name: "Preview pages" }).click();
  await expect(page.getByText("Page 1 of 1")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("tab", { name: "Write" }).click();
  await page.getByLabel("This document is none of the kinds listed below, which cannot be signed this way.").click();
  await page.getByRole("button", { name: "Save template" }).click();
  await expect(page.locator("#template-error")).toHaveText("Add a signature box for signer 1 (Client).");
});
