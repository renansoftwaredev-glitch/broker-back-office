import { expect, type Locator, type Page, test } from "@playwright/test";
import { type Credentials, hydrated, loginWithMfa, PAGE_LOAD_MS } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp } from "./users";

// Task QF-7: QA-3 phase B's workflow builder editor items that passed, ported as editor specs (Chromium, Firefox and WebKit,
// playwright.editors.config.ts), driven by the mouse and page.keyboard only and checked after a reload: a step added by its typed words, the
// arrow and Enter (AUT-023), and the message editor's values (AUT-026). This spec's own owner and HVAC client; each test starts its own
// workflow by hand ("You start it").
const CLIENT = "E2E Automate Editors";
const ownerEmail = "e2e-automate-editor-owner@example.com";
let owner: Credentials;
let clientId = 0;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// a card's panel: a side panel on a wide screen
const panel = (page: Page, name: RegExp) => page.getByRole("complementary", { name }).or(page.getByRole("dialog", { name }));
const steps = (page: Page) => page.getByRole("list", { name: "Steps", exact: true });
const saved = (page: Page) => page.getByRole("status").filter({ hasText: /^(Saved|Saving…)$/ }).first();

async function typeInto(page: Page, field: Locator, text: string) {
  await field.click();
  await page.keyboard.type(text);
}
// a new workflow that a person starts ("You start it")
async function newWorkflow(page: Page) {
  await page.goto(`/clients/${clientId}/workflows/new`);
  await hydrated(page);
  await page.getByRole("button", { name: "You start it" }).click();
  await expect(page).toHaveURL(/\/workflows\/\d+\?start=1$/, { timeout: PAGE_LOAD_MS }); // a page load: the workflow is made first
  await hydrated(page);
}
// "+", then the step found by typing its words and moving to it with the arrow, then Enter; returns the step's panel
async function addStep(page: Page, plus: Locator, words: string, title: string): Promise<Locator> {
  await plus.click();
  const search = page.getByRole("combobox", { name: "Search steps to add" });
  await expect(search).toBeFocused();
  await page.keyboard.type(words);
  const titleOf = async () => {
    const active = await search.getAttribute("aria-activedescendant");
    return active ? ((await page.locator(`[id="${active}-t"]`).textContent()) ?? "").trim() : "";
  };
  for (let i = 0; i < 10 && (await titleOf()) !== title; i++) await page.keyboard.press("ArrowDown");
  expect(await titleOf()).toBe(title);
  await page.keyboard.press("Enter");
  const opened = panel(page, new RegExp(`^Step \\d+: ${escape(title)}$`));
  await expect(opened).toBeVisible();
  return opened;
}
// the auto-save that follows an edit (a delay after the last key, then the save)
async function savedNow(page: Page) {
  await expect(saved(page)).toHaveText("Saved", { timeout: PAGE_LOAD_MS });
}

test.describe("workflow builder editors", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "hvac");
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(ownerEmail);
  });
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
  });

  // AUT-023: typed words, the arrow and Enter add the step; words that match nothing say so; Escape gives focus back to the "+"
  test("a step added by its typed words and the keys, on the workflow after a reload", async ({ page }) => {
    await newWorkflow(page);
    await page.getByRole("button", { name: "Add a step at the start" }).click();
    const search = page.getByRole("combobox", { name: "Search steps to add" });
    await expect(search).toBeFocused();
    await page.keyboard.type("wai");
    await expect(page.getByRole("listbox", { name: "Steps to add" }).getByRole("option").first()).toBeVisible();
    await page.keyboard.press("ArrowDown");
    const active = await search.getAttribute("aria-activedescendant");
    expect(active).toBeTruthy();
    const title = ((await page.locator(`[id="${active}-t"]`).textContent()) ?? "").trim();
    expect(title).toMatch(/wait/i); // the typed words chose the step, not the list's first one
    await page.keyboard.press("Enter");
    await expect(panel(page, new RegExp(`^Step 1: ${escape(title)}$`))).toBeVisible();
    await page.getByRole("button", { name: "Close the panel" }).click();

    const plus = steps(page).getByRole("button", { name: /^Add a step/ }).last();
    await plus.click();
    await expect(search).toBeFocused();
    await page.keyboard.type("zzqq");
    await expect(page.getByText("Nothing matches. Try another word, like “text” or “wait”.")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(plus).toBeFocused();

    await savedNow(page);
    await page.reload();
    await hydrated(page);
    await expect(page.getByRole("button", { name: `Step 1: ${title}`, exact: true })).toBeVisible();
  });

  // AUT-026: Personalize puts a value at the caret; a value typed in full becomes a chip; Backspace takes a chip as one; Ctrl+B adds no
  // bold; the panel's heading copied with its HTML and pasted as plain text; all of it kept after a reload
  test("the message editor: values by Personalize and typed in full, Backspace, Ctrl+B and a paste, the same after a reload", async ({ page }) => {
    await newWorkflow(page);
    const step = await addStep(page, page.getByRole("button", { name: "Add a step at the start" }), "email", "Send an email");
    const subject = step.getByLabel("Subject");
    const body = step.getByLabel("Message", { exact: true });
    await typeInto(page, subject, "Hello there");
    await typeInto(page, body, "Hi ");
    await step.getByRole("button", { name: /^Personalize.*Message$/ }).click();
    await page.getByRole("menuitem", { name: "Contact first name" }).click();
    await expect(body).toBeFocused(); // back at the caret, after the value
    await page.keyboard.type(", thanks for calling.");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Line two.");
    await expect(body).toHaveAttribute("data-value", "Hi {{contact.first_name}}, thanks for calling.\nLine two.");

    await page.keyboard.press("Enter");
    await page.keyboard.type("Bye {{contact.first_name}}!");
    await expect(body.locator(".value-chip")).toHaveCount(2); // typed in full, it becomes a chip
    await page.keyboard.press("Backspace"); // the !
    await page.keyboard.press("Backspace"); // the chip, as one
    await expect(body.locator(".value-chip")).toHaveCount(1);
    await page.keyboard.type("for now");
    await page.keyboard.press("ControlOrMeta+b");
    await page.keyboard.type("!");
    await expect(body.locator("b, strong")).toHaveCount(0);
    await expect(body).toHaveAttribute("data-value", "Hi {{contact.first_name}}, thanks for calling.\nLine two.\nBye for now!");

    // the panel's heading, a rich source (its copy carries its HTML), selected with the mouse, copied with the keys and pasted at the end:
    // plain text
    const heading = step.getByRole("heading", { level: 2 }).first();
    const words = ((await heading.textContent()) ?? "").trim();
    await heading.click({ clickCount: 3 });
    await page.keyboard.press("ControlOrMeta+c");
    await body.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.press("Enter");
    await page.keyboard.press("ControlOrMeta+v");
    // a triple click takes the block, so some browsers copy a line break after the words
    await expect(body).toHaveAttribute("data-value", new RegExp(`^${escape("Hi {{contact.first_name}}, thanks for calling.\nLine two.\nBye for now!\n")}${escape(words)}\\n?$`));
    await expect(body.locator(":scope *:not(br):not(.value-chip)")).toHaveCount(0); // only words, chips and line breaks: no heading came in
    const message = (await body.getAttribute("data-value"))!;

    await savedNow(page);
    await page.reload();
    await hydrated(page);
    await page.getByRole("button", { name: "Step 1: Send an email", exact: true }).click();
    const again = panel(page, /^Step 1: Send an email$/);
    await expect(again.getByLabel("Subject")).toHaveValue("Hello there");
    await expect(again.getByLabel("Message", { exact: true })).toHaveAttribute("data-value", message);
    await expect(again.getByLabel("Message", { exact: true }).locator(".value-chip")).toHaveCount(1);
  });
});
