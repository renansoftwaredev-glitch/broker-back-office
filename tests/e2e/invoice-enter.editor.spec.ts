import { mkdirSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { type MockResendAccount, type ResendMock, startResendMock } from "../integration/mocks/resend";
import { RESEND_MOCK_PORT } from "./app-url";
import { type Credentials, expectInvoiceRow, hydrated, localQuery, loginWithMfa } from "./helpers";
import { addContact, createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp, seedSigningSender } from "./users";

// Task QF-6 (QA-3 row 1, GETPAID-F01): Enter in a field of the invoice editor never sends. Before, Enter in "what it is", the quantity, the
// price or the Title sent the invoice by email: the browser's Enter in a field clicks the form's default button, Save and send. Here a new
// invoice, a new estimate and ⋮ Change on a draft each take typing and Enter in their fields with the dialog left open, nothing saved or
// sent and no message recorded; Save and send and Send as estimate still send. Real input only: clicks and page.keyboard. This spec's own
// owner joins the suite's single agency, with an HVAC client whose email goes to the Resend mock. Screenshots for the design record.
// Fix round 1: Enter on the two dropdowns ("Add a saved item", "How often") sends nothing either (review I1), and each test checks the
// contact page again after a reload (review M5).
const ownerEmail = "e2e-qf6-enter-owner@example.com";
const CLIENT = "E2E QF6 Enter";
const DOMAIN = "mail.e2e-qf6-enter.example.test";
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/qf-6"; // the ledger's design record: never staged
let owner: Credentials;
let clientId = 0;
let contactId = 0;
let resend: ResendMock;
let account: MockResendAccount;

const invoicesOf = (page: Page) => page.getByRole("region", { name: "Invoices" });
// what was saved and sent for the contact: invoices by kind and status, and the messages recorded
const saved = () =>
  localQuery<{ kind: string; status: string }>(`select kind, status from public.invoices where client_id = ${clientId} and contact_id = ${contactId} order by id`);
const messages = () => localQuery<{ n: number }>(`select count(*)::int as n from public.messages where client_id = ${clientId} and contact_id = ${contactId}`)[0]!.n;
// the contact page again, from the server
async function reload(page: Page) {
  await page.reload();
  await hydrated(page);
}
const rowOf = (page: Page, number: string) => invoicesOf(page).getByRole("listitem").filter({ hasText: number }).first();

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}-${test.info().project.name}.png`, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
// Each field typed first (a click, then real key presses, replacing what it held), so that a send set off by Enter would go through: a save
// refused for a missing price keeps the dialog open and busy, and a busy Save and send takes no Enter. Then Enter in each field, and a
// moment for anything it set off (the shot shows the screen then): the dialog is still open, every field holds what was typed, and no
// save is under way.
async function enterInEach(page: Page, editor: Locator, fields: [string, string][], name: string) {
  for (const [label, text] of fields) {
    await editor.getByLabel(label, { exact: true }).click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type(text);
  }
  for (const [label] of fields) {
    await editor.getByLabel(label, { exact: true }).click();
    await page.keyboard.press("Enter");
    await expect(editor, `Enter in ${label}`).toBeVisible();
  }
  await page.waitForTimeout(3_000); // a send set off by the Enter answers inside this (the bug closed the dialog in about a second)
  await shot(page, name);
  await expect(editor).toBeVisible();
  for (const [label, text] of fields) await expect(editor.getByLabel(label, { exact: true })).toHaveValue(text);
  await expect(editor.getByRole("button", { name: /^(Save and send|Send as estimate)$/ })).toBeEnabled(); // no save under way
}

test.describe("Enter in the invoice editor never sends", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT);
    resend = await startResendMock({ port: RESEND_MOCK_PORT });
    account = resend.addAccount();
    account.domains.push({ id: "00000000-0000-4000-8000-000000000606", name: DOMAIN, status: "verified", records: [], dnsAdded: true, verifyCalls: 0 });
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "hvac");
    contactId = await addContact(clientId, "Ivy", "Enter");
    await seedSigningSender(clientId, contactId, "ivy.enter@example.test", { key: account.key, from: `billing@${DOMAIN}` });
    localQuery(`insert into public.invoice_items (client_id, name, unit_cents, taxable) values (${clientId}, 'Air filter', 2500, true) returning id`); // "Add a saved item"
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await resend?.close();
    await deleteUserByEmail(ownerEmail);
  });

  test("a new invoice at 1440: Enter in what it is, the quantity, the price and the Title sends nothing; Save and send sends", async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/contacts/${contactId}`);
    await hydrated(page);
    const invoices = invoicesOf(page);
    await invoices.getByRole("button", { name: "New invoice" }).click();
    const editor = page.getByRole("dialog", { name: "New invoice" });
    await expect(editor.getByLabel("Title", { exact: true })).toBeVisible(); // the options are in
    const before = { saved: saved().length, messages: messages(), emails: account.emails.length };
    await enterInEach(page, editor, [["Line 1: what it is", "Boiler service"], ["Line 1: quantity", "2"], ["Line 1: price", "450"], ["Title", "Service call"]], "invoice-after-enter-1440");
    expect({ saved: saved().length, messages: messages(), emails: account.emails.length }).toEqual(before); // not even a draft

    // Save and send still sends, with what was typed
    await editor.getByRole("button", { name: "Save and send" }).click();
    await expect(invoices.getByText(/^INV-\d{4} was sent by email\.$/)).toBeFocused();
    await expect(editor).toBeHidden();
    expect(saved().at(-1)).toEqual({ kind: "invoice", status: "open" });
    expect({ saved: saved().length, messages: messages(), emails: account.emails.length }).toEqual({ saved: before.saved + 1, messages: before.messages + 1, emails: before.emails + 1 });
    expect(account.emails.at(-1)!.text).toContain("Boiler service");
    const number = (await invoices.getByText(/^INV-\d{4} was sent by email\.$/).textContent())!.match(/INV-\d{4}/)![0];
    await reload(page);
    await expectInvoiceRow(rowOf(page, number), "Due", "$900.00");
    await expect(page.getByRole("region", { name: "Activity" }).getByText(`Service call ${number} from ${CLIENT} · Sent`)).toHaveCount(1);
  });

  test("a new estimate at 390: Enter in its fields sends nothing; Send as estimate sends", async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/contacts/${contactId}`);
    await hydrated(page);
    const invoices = invoicesOf(page);
    await invoices.getByRole("button", { name: "New estimate" }).click();
    const editor = page.getByRole("dialog", { name: "New estimate" });
    await expect(editor.getByLabel("Title", { exact: true })).toBeVisible();
    const before = { saved: saved().length, messages: messages(), emails: account.emails.length };
    await enterInEach(page, editor, [["Line 1: what it is", "Roof repair"], ["Line 1: price", "1200"]], "estimate-after-enter-390");
    expect({ saved: saved().length, messages: messages(), emails: account.emails.length }).toEqual(before);

    await editor.getByRole("button", { name: "Send as estimate" }).click();
    const sentNotice = invoices.getByText(/^EST-\d{4} was sent by email\.$/);
    await expect(sentNotice).toBeFocused();
    expect(saved().at(-1)).toEqual({ kind: "estimate", status: "open" });
    expect(messages()).toBe(before.messages + 1);
    expect(account.emails.length).toBe(before.emails + 1);
    const number = (await sentNotice.textContent())!.match(/EST-\d{4}/)![0];
    await reload(page);
    await expect(rowOf(page, number)).toContainText("Roof repair");
    await expect(rowOf(page, number)).toContainText("$1,200.00");
  });

  test("Change on a draft (⋮) at 1440 and 390: Enter in the price sends nothing and keeps the draft", async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/contacts/${contactId}`);
    await hydrated(page);
    const invoices = invoicesOf(page);
    await invoices.getByRole("button", { name: "New invoice" }).click();
    const editor = page.getByRole("dialog", { name: "New invoice" });
    await expect(editor.getByLabel("Title", { exact: true })).toBeVisible();
    await editor.getByLabel("Line 1: what it is", { exact: true }).click();
    await page.keyboard.type("Filter change");
    await editor.getByLabel("Line 1: price", { exact: true }).click();
    await page.keyboard.type("300");
    await editor.getByRole("button", { name: "Save draft" }).click();
    const notice = invoices.getByText(/^INV-\d{4} saved as a draft \(\$300\.00\)\.$/);
    await expect(notice).toBeFocused();
    const number = (await notice.textContent())!.match(/INV-\d{4}/)![0];
    const before = { messages: messages(), emails: account.emails.length };

    for (const [width, height, price] of [[1440, 900, "350"], [390, 844, "375"]] as const) {
      await page.setViewportSize({ width, height });
      await invoices.getByRole("button", { name: `Actions for ${number}` }).click();
      await page.getByRole("menuitem", { name: `Change ${number}` }).click();
      const change = page.getByRole("dialog", { name: `Change ${number}` });
      await expect(change.getByLabel("Line 1: what it is", { exact: true })).toHaveValue("Filter change");
      await expect(change.getByLabel("Title", { exact: true })).toBeVisible(); // the options are in: until then Save and send is off
      await enterInEach(page, change, [["Line 1: price", price]], `change-after-enter-${width}`);
      expect(saved().at(-1)).toEqual({ kind: "invoice", status: "draft" });
      expect({ messages: messages(), emails: account.emails.length }).toEqual(before);
      await change.getByRole("button", { name: "Save draft" }).click();
      await expect(invoices.getByText(`${number} saved as a draft ($${price}.00).`)).toBeFocused();
    }
    expect(saved().at(-1)).toEqual({ kind: "invoice", status: "draft" });
    expect({ messages: messages(), emails: account.emails.length }).toEqual(before);
    await reload(page);
    await expectInvoiceRow(rowOf(page, number), "Draft", "$375.00");
  });

  test("Change on a draft at 1440: Enter on Add a saved item and on How often sends nothing; after a reload it is still a draft", async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/contacts/${contactId}`);
    await hydrated(page);
    const invoices = invoicesOf(page);
    await invoices.getByRole("button", { name: "New invoice" }).click();
    const editor = page.getByRole("dialog", { name: "New invoice" });
    await expect(editor.getByLabel("Title", { exact: true })).toBeVisible();
    await editor.getByLabel("Line 1: what it is", { exact: true }).click();
    await page.keyboard.type("Duct cleaning");
    await editor.getByLabel("Line 1: price", { exact: true }).click();
    await page.keyboard.type("200");
    await editor.getByRole("button", { name: "Save draft" }).click();
    const notice = invoices.getByText(/^INV-\d{4} saved as a draft \(\$200\.00\)\.$/);
    await expect(notice).toBeFocused();
    const number = (await notice.textContent())!.match(/INV-\d{4}/)![0];
    const before = { messages: messages(), emails: account.emails.length };

    await invoices.getByRole("button", { name: `Actions for ${number}` }).click();
    await page.getByRole("menuitem", { name: `Change ${number}` }).click();
    const change = page.getByRole("dialog", { name: `Change ${number}` });
    await expect(change.getByLabel("Title", { exact: true })).toBeVisible(); // the options are in: until then Save and send is off
    // "Add a saved item", reached by its keys from the price (the taxed box, then Add a line, then the dropdown), and Enter on it
    await change.getByLabel("Line 1: price", { exact: true }).click();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(change.getByRole("combobox", { name: "Add a saved item" })).toBeFocused();
    await page.keyboard.press("Enter");
    // "How often", on a repeating invoice: its label pressed focuses it, then Enter
    await change.getByText("Repeat", { exact: true }).click();
    await change.locator('label[for="plan-frequency"]').click();
    await expect(change.getByLabel("How often")).toBeFocused();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(3_000); // a send set off by the Enter answers inside this
    await shot(page, "change-dropdowns-after-enter-1440");
    await expect(change).toBeVisible();
    await expect(change.getByRole("button", { name: "Save and send" })).toBeEnabled(); // no save under way
    expect(saved().at(-1)).toEqual({ kind: "invoice", status: "draft" });
    expect({ messages: messages(), emails: account.emails.length }).toEqual(before);
    await change.getByRole("button", { name: "Close" }).click();
    await reload(page);
    await expectInvoiceRow(rowOf(page, number), "Draft", "$200.00");
    await expect(page.getByRole("region", { name: "Activity" })).not.toContainText(number);
  });
});
