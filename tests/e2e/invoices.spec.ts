import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { type MockResendAccount, type ResendMock, startResendMock } from "../integration/mocks/resend";
import { RESEND_MOCK_PORT } from "./app-url";
import { type Credentials, expectInvoiceRow, headerPanel, hydrated, localQuery, loginWithMfa, menuAction } from "./helpers";
import { addContact, createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp, seedFeeDeal, seedSigningSender } from "./users";

// Invoices you can run (engine Task 34a). This spec's own owner and staff member join the suite's single agency, with an HVAC client (email
// through the Resend mock) and a funding client. The owner sets the invoice defaults, gives the contact an address, makes an invoice (a
// draft), changes it and sends it; the customer opens its page with no session; the Invoices page shows the totals, filters, exports and
// lists the payment; a copy is made and voided; a funding fee line is invoiced in one click, and staff without the money permission see
// none of it (EN10).
const ownerEmail = "e2e-invoices-owner@example.com";
const staffEmail = "e2e-invoices-staff@example.com";
const CLIENT = "E2E Invoices";
const FUNDING = "E2E Invoices Funding";
const DOMAIN = "mail.e2e-invoices.example.test";
let owner: Credentials;
let staff: Credentials;
let clientId = 0;
let fundingId = 0;
let contactId = 0;
let resend: ResendMock;
let account: MockResendAccount;
let number = "";

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}
async function axe(page: Page) {
  const { violations } = await new AxeBuilder({ page }).exclude("nextjs-portal").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
}
const invoicesOf = (page: Page) => page.getByRole("region", { name: "Invoices" });

// C99 (Task 92-12): at this width, "How it is paid" does not move when the editor's options arrive, so a click on Repeat while it loads
// takes. The options are held back (the test-only slow header) so the editor is measured before and after they arrive. Leaves it open.
async function steadyWhileLoading(page: Page, width: 390 | 1440) {
  await page.setViewportSize(width === 390 ? { width, height: 844 } : { width, height: 900 });
  await page.setExtraHTTPHeaders({ "x-test-slow-render": "5000" });
  await invoicesOf(page).getByRole("button", { name: "New invoice" }).click();
  const editor = page.getByRole("dialog", { name: "New invoice" });
  const repeat = editor.getByText("Repeat", { exact: true });
  await expect(repeat).toBeVisible();
  const loading = await repeat.boundingBox();
  await expect(editor.getByLabel("Title", { exact: true }), "measured before the options arrived").toHaveCount(0);
  // the hold is 5 s, so this wait gets more than that
  await expect(editor.getByLabel("Title", { exact: true })).toBeVisible({ timeout: 15_000 });
  await page.setExtraHTTPHeaders({});
  expect(await repeat.boundingBox(), `Repeat at ${width} px`).toEqual(loading);
  return editor;
}

test.describe.serial("invoices", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteClientsNamed(FUNDING);
    resend = await startResendMock({ port: RESEND_MOCK_PORT });
    account = resend.addAccount();
    account.domains.push({ id: "00000000-0000-4000-8000-000000000341", name: DOMAIN, status: "verified", records: [], dnsAdded: true, verifyCalls: 0 });
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "hvac");
    fundingId = await createPackClient(owner, FUNDING, "funding");
    const assigned = await createMember(staffEmail, { role: "staff", clientIds: [clientId, fundingId] });
    staff = { email: staffEmail, password: assigned.password, totpSecret: await enrollTotp(staffEmail, assigned.password) };
    contactId = await addContact(clientId, "Ivy", "Invoice");
    await seedSigningSender(clientId, contactId, "ivy.invoice@example.test", { key: account.key, from: `billing@${DOMAIN}` });
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteClientsNamed(FUNDING);
    await resend?.close();
    await deleteUserByEmail(staffEmail);
    await deleteUserByEmail(ownerEmail);
  });

  test("an owner sets the invoice defaults: a prefix for new numbers, days until due, terms and the business name", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/settings/payments`);
    const form = page.locator("form").filter({ has: page.getByRole("heading", { name: "Invoices" }) });
    await form.getByLabel("Number prefix", { exact: true }).fill("acme-");
    await form.getByLabel("Days until due").fill("14");
    await form.getByLabel("Terms and notes (optional)").fill("Pay by check to Acme Heating.");
    await form.getByLabel("Business name (optional)").fill("Acme Heating");
    await form.getByRole("button", { name: "Save the invoice settings" }).click();
    await expect(form.getByRole("status")).toHaveText("Saved.");
    await page.reload();
    await expect(form.getByLabel("Number prefix", { exact: true })).toHaveValue("ACME-");
    // Task 36 review I-2: the estimates' own prefix (never the invoice prefix) and how long a new estimate is valid
    await form.getByLabel("Estimate number prefix").fill("acme-");
    await form.getByRole("button", { name: "Save the invoice settings" }).click();
    await expect(form.getByText("Use a prefix different from the invoice prefix.")).toBeVisible();
    await form.getByLabel("Estimate number prefix").fill("q-");
    await form.getByLabel("Days an estimate is valid").fill("21");
    await form.getByRole("button", { name: "Save the invoice settings" }).click();
    await expect(form.getByRole("status")).toHaveText("Saved.");
    await page.reload();
    await expect(form.getByLabel("Estimate number prefix")).toHaveValue("Q-");
    await expect(form.getByLabel("Days an estimate is valid")).toHaveValue("21");
    await axe(page);
  });

  test("an owner gives the contact an address, then makes, changes and sends an invoice; the customer's page shows it", async ({ page, browser }) => {
    // a stated budget (C140): settings, an address, the editor, a change, Send and the customer's page with axe, then a reload loop for
    // "Invoice N opened"; under load (100% CPU from apps outside the build) that last loop ran out of the default 30 s once
    test.setTimeout(60_000);
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/contacts/${contactId}`);
    const details = page.getByRole("region", { name: "Details" });
    await menuAction(page, /^More actions for /, "Edit contact"); // Task 98-2b: in the header's ⋮, opened under the header
    const edit = await headerPanel(page, "Edit contact");
    await edit.getByLabel("Street").fill("9 Elm St");
    await edit.getByLabel("City").fill("Austin");
    await edit.getByLabel("State").fill("TX");
    await edit.getByLabel("ZIP code").fill("78701");
    await edit.getByRole("button", { name: "Save changes" }).click();
    await expect(details).toContainText("9 Elm St, Austin, TX 78701");

    const invoices = invoicesOf(page);
    // C99 fix round 1 (I1): on a phone, with no tax rates yet, their words wrap to two lines; their room is kept while the editor loads
    const phone = await steadyWhileLoading(page, 390);
    await expect(phone.getByText("No tax rates yet. Owners and admins add them in Settings → Payments.")).toBeVisible();
    await phone.getByRole("button", { name: "Close" }).click();
    await expect(phone).toBeHidden();
    await page.setViewportSize({ width: 1280, height: 720 });
    // Task 34b: "New invoice" opens the invoice editor
    await invoices.getByRole("button", { name: "New invoice" }).click();
    const editor = page.getByRole("dialog", { name: "New invoice" });
    await expect(editor.getByLabel("Line 1: what it is")).toBeFocused();
    await editor.getByLabel("Line 1: what it is").fill("Boiler service");
    await editor.getByLabel("Line 1: price").fill("450");
    await editor.getByRole("button", { name: "Save draft" }).click();
    await expect(invoices.getByText(/^ACME-\d{4} saved as a draft \(\$450\.00\)\.$/)).toBeFocused();
    const row = invoices.getByRole("listitem").filter({ hasText: "Boiler service" }).first();
    number = (await row.textContent())!.match(/ACME-\d{4}/)![0]; // the new prefix, on the client's own sequence
    await expectInvoiceRow(row, "Draft", "$450.00");
    await axe(page);

    // changed while a draft: 480
    await menuAction(page, `Actions for ${number}`, `Change ${number}`); // Task 98-2b: a draft shows Send; the rest is in its ⋮
    const change = page.getByRole("dialog", { name: `Change ${number}` });
    await expect(change.getByLabel("Line 1: what it is")).toHaveValue("Boiler service");
    await change.getByLabel("Line 1: price").fill("480");
    await change.getByRole("button", { name: "Save draft" }).click();
    await expect(invoices.getByText(`${number} saved as a draft ($480.00).`)).toBeFocused();
    await expectInvoiceRow(row, "Draft", "$480.00");

    // sent by email (Ivy has no phone): the invoice opens, and the email holds its link
    await row.getByRole("button", { name: `Send ${number}`, exact: true }).click();
    await row.getByRole("button", { name: "Send", exact: true }).click();
    await expect(invoices.getByText(`${number} was sent by email.`)).toBeFocused();
    await expectInvoiceRow(row, "Due", "$480.00");
    await row.getByRole("button", { name: `Actions for ${number}` }).click();
    // Task 92-12: the menu first. It opens a moment after the click: before it, the check below passed on no menu at all, and Escape
    // pressed then was lost, so the menu opened afterwards and stayed open.
    await expect(page.getByRole("menu")).toBeVisible();
    await expect(page.getByRole("menuitem", { name: `Change ${number}` })).toHaveCount(0); // sent: no longer changed
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    const mail = account.emails.at(-1)!;
    expect(mail).toMatchObject({ to: ["ivy.invoice@example.test"], subject: `Invoice ${number} from ${CLIENT}` }); // {{business.name}}: the client's name, as every message
    expect(mail.text).toContain("Boiler service: $480.00, due");
    const link = /https?:\/\/\S+\/i\/[A-Za-z0-9_-]{43}/.exec(mail.text)![0];

    // the customer, with no session
    const fresh = await browser.newContext(); // no session: the token is the only check
    const customer = await fresh.newPage();
    try {
      await customer.goto(link);
      await expect(customer.getByRole("heading", { level: 1 })).toHaveText(`Invoice ${number}`);
      const body = customer.locator("main");
      for (const words of ["Acme Heating", "Ivy Invoice", "9 Elm St", "Austin, TX 78701", "Amount due$480.00", "Pay by check to Acme Heating.", "To pay, contact Acme Heating"]) {
        await expect(body).toContainText(words);
      }
      await expect(customer.getByRole("link", { name: /^Pay / })).toHaveCount(0); // Manual: no pay button
      await expect(customer.getByRole("button", { name: "Print or save as PDF" })).toBeVisible();
      await axe(customer);
    } finally {
      await fresh.close();
    }
    // its first view is on the timeline
    await expect.poll(async () => (await page.reload(), await page.getByRole("region", { name: "Activity" }).textContent())).toContain(`Invoice ${number} opened`);
  });

  test("the Invoices page shows the totals, filters, exports the list and shows the payment", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/contacts/${contactId}`);
    const invoices = invoicesOf(page);
    await invoices.getByRole("button", { name: `Record a payment on ${number}` }).click();
    await invoices.getByLabel("Amount paid", { exact: true }).fill("100");
    await invoices.getByRole("button", { name: "Save", exact: true }).click();
    await expect(invoices.getByText(`${number}: $100.00 recorded.`)).toBeVisible();

    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Payments" }).click(); // "Payments" on screen (Task 96g)
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Payments");
    const totals = page.getByRole("region", { name: "Totals" });
    await expect(totals.getByRole("listitem").filter({ hasText: /^Due/ })).toContainText("$380.00");
    await expect(totals.getByRole("listitem").filter({ hasText: /^Due/ })).toContainText("1 invoice");
    await expect(totals.getByRole("listitem").filter({ hasText: "Received" })).toContainText("$100.00");
    const list = page.getByRole("table", { name: "Invoices, newest first" });
    await expect(list.getByRole("row").filter({ hasText: number })).toContainText("Partly paid");
    await expect(page.getByRole("table", { name: "Payments, newest first, with refunds" })).toContainText("Manual, Cash");
    await axe(page);

    const filter = page.getByRole("form", { name: "Filter invoices" });
    // Task 98-2e (S6): the filters apply as they are chosen; there is no Apply button
    await expect(filter.getByRole("button", { name: "Apply" })).toHaveCount(0);
    await filter.getByLabel("Status").focus();
    await filter.getByLabel("Status").selectOption({ label: "Overdue" });
    await expect(page.getByText("No invoices match these filters", { exact: true })).toBeVisible();
    // 98-2 review I-2: the result is said in a status line the server fills, so a screen reader hears it
    await expect(page.locator('[data-slot="filter-result"]')).toHaveText("No invoices match these filters.");
    await expect(page.locator('[data-slot="filter-result"]')).toHaveAttribute("role", "status");
    await expect(filter.getByLabel("Status")).toBeFocused(); // the form is not drawn again, so focus stays in the field
    await filter.getByRole("button", { name: "Clear filters" }).click();
    await expect(page).not.toHaveURL(/status=overdue/);
    await expect(filter.getByLabel("Status")).toHaveValue(""); // the fields show what applies after the clear
    await filter.getByLabel("Number or what it is for").fill("Boiler");
    await expect(page).toHaveURL(/[?&]q=Boiler/);
    await expect(list.getByRole("row").filter({ hasText: number })).toBeVisible();
    await expect(page.locator('[data-slot="filter-result"]')).toHaveText("1 invoice matches these filters.");

    const download = page.waitForEvent("download");
    await page.getByRole("link", { name: "Export CSV" }).click();
    const csv = await readFile((await (await download).path())!, "utf8");
    expect(csv.split("\r\n")[0]).toBe("Number,Type,Customer,What it is for,Issued,Due,Total,Paid,Amount due,Status");
    expect(csv).toContain(`${number},Invoice,Ivy Invoice,Boiler service,`);
    expect(csv).toContain(",480.00,100.00,380.00,Partly paid");
  });

  // a copy, marked as sent with no message (review M5), its link copied, then voided: the customer's page then says only that it was voided,
  // with the business name (review M7)
  test("a copy is marked as sent, its link copied, then voided; its page then shows only that it was voided", async ({ page, browser }) => {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/contacts/${contactId}`);
    const invoices = invoicesOf(page);
    await menuAction(page, `Actions for ${number}`, `Make a copy of ${number}`);
    const copied = invoices.getByText(/^ACME-\d{4} was made as a draft from /);
    await expect(copied).toBeFocused();
    const copy = (await copied.textContent())!.match(/^ACME-\d{4}/)![0];
    const sent = account.emails.length;
    await menuAction(page, `Actions for ${copy}`, `Mark as sent: ${copy}`);
    await expect(invoices.getByText(`${copy} is marked as sent. No message went to the customer.`)).toBeFocused();
    const row = invoices.getByRole("listitem").filter({ hasText: copy }).first();
    await expectInvoiceRow(row, "Due", "$480.00");
    expect(account.emails).toHaveLength(sent);
    await menuAction(page, `Actions for ${copy}`, `Copy link to ${copy}`);
    await expect(invoices.getByText(`${copy}: the customer's link is copied.`)).toBeVisible();
    const link = await page.evaluate(() => navigator.clipboard.readText());
    expect(link).toMatch(/\/i\/[A-Za-z0-9_-]{43}$/);
    page.once("dialog", (dialog) => void dialog.accept());
    await menuAction(page, `Actions for ${copy}`, `Void ${copy}`);
    await expect(invoices.getByText(`${copy} is void.`)).toBeFocused();
    await expect(row).toContainText("Void");
    await axe(page);

    const fresh = await browser.newContext();
    try {
      const customer = await fresh.newPage();
      await customer.goto(link);
      await expect(customer.getByRole("heading", { level: 1 })).toHaveText("Acme Heating");
      await expect(customer.locator("main")).toHaveText("Acme HeatingThis invoice was voided.");
      await axe(customer);
    } finally {
      await fresh.close();
    }
  });

  test("a funding fee line is invoiced in one click; staff without the money permission see none of it", async ({ page }) => {
    const { dealId } = await seedFeeDeal(fundingId, 2_500_000);
    await loginWithMfa(page, owner);
    await open(page, `/clients/${fundingId}/opportunities/${dealId}`);
    const money = page.getByRole("region", { name: "Money", exact: true });
    await money.getByRole("button", { name: "Invoice this fee" }).click();
    await expect(money.getByText("A draft invoice was made for this fee. Send it from Invoices on this page.")).toBeVisible();
    await expect(money).toContainText("Invoiced");
    // EN664: on the deal page Invoices sit under More, folded; the link after the message opens it and brings Invoices into view
    await money.getByRole("link", { name: "Go to Invoices" }).last().click();
    await expect(page.getByRole("heading", { name: "Invoices", exact: true })).toBeInViewport();
    await expect(invoicesOf(page)).toContainText("Client fee");
    await expectInvoiceRow(invoicesOf(page).getByRole("listitem").filter({ hasText: "Client fee" }).first(), "Draft", "$2,500.00");
    await expect(money.getByRole("button", { name: "Invoice this fee" })).toHaveCount(0);
    await axe(page);
    // its invoice voided, the fee can be invoiced again (EN191, review I1)
    const fee = invoicesOf(page).getByRole("listitem").filter({ hasText: "Client fee" }).first();
    const feeNumber = (await fee.textContent())!.match(/INV-\d{4}/)![0];
    page.once("dialog", (dialog) => void dialog.accept());
    await menuAction(page, `Actions for ${feeNumber}`, `Void ${feeNumber}`);
    await expect(invoicesOf(page).getByText(`${feeNumber} is void.`)).toBeFocused();
    await money.getByRole("button", { name: "Invoice this fee" }).click();
    await expect(money.getByText("A draft invoice was made for this fee. Send it from Invoices on this page.")).toBeVisible();
    await expect(invoicesOf(page).getByRole("listitem").filter({ hasText: "Client fee" }).filter({ has: page.locator('[data-slot="chip"]', { hasText: "Draft" }) })).toHaveCount(1);
    // FX-0 fix round 2 (EN646, I1): with a late-fee policy on, the fee invoice's editor says nothing of a late fee (none is ever charged on it)
    localQuery(
      `insert into public.payment_settings (client_id, late_fee) values (${fundingId}, '{"kind": "flat", "cents": 2500, "grace_days": 0}')
       on conflict (client_id) do update set late_fee = excluded.late_fee returning client_id`,
    );
    const draft = invoicesOf(page).getByRole("listitem").filter({ hasText: "Client fee" }).filter({ has: page.locator('[data-slot="chip"]', { hasText: "Draft" }) });
    const draftNumber = (await draft.textContent())!.match(/INV-\d{4}/)![0];
    await menuAction(page, `Actions for ${draftNumber}`, `Change ${draftNumber}`);
    const editor = page.getByRole("dialog");
    await expect(editor.getByText("Terms and notes", { exact: true })).toBeVisible(); // the client's settings are loaded
    await expect(editor).toContainText("A fee invoice is not taxed.");
    await expect(editor).not.toContainText("If it is paid late");
    await page.keyboard.press("Escape");
    localQuery(`update public.payment_settings set late_fee = null where client_id = ${fundingId} returning client_id`);

    await page.context().clearCookies();
    await loginWithMfa(page, staff);
    await open(page, `/clients/${fundingId}/invoices`);
    await expect(page.getByText("Only owners, admins and staff with the money permission see this client's invoices.")).toBeVisible();
    await expect(page.locator("main")).not.toContainText("2,500");
    const exported = await page.request.get(`/clients/${fundingId}/invoices/export`);
    expect(exported.status()).toBe(403);
  });

  // Task 34b, the plan's usability acceptance: an owner builds a two-line invoice with a coupon and tax and sends it in under a minute, the
  // totals changing while typing; the customer's page shows each part. Tax rates, a saved item and a coupon are set first in Settings.
  test("an owner sends a two-line invoice with tax and a coupon", async ({ page, browser }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/settings/payments`);
    const taxes = page.getByRole("region", { name: "Tax rates" });
    for (const [label, rate] of [["State tax", "8.875"], ["City tax", "1"]] as const) {
      await taxes.getByLabel("Name").fill(label);
      await taxes.getByLabel("Rate (%)").fill(rate);
      await taxes.getByRole("button", { name: "Add the rate" }).click();
      await expect(taxes.getByRole("status")).toHaveText(`${label} added.`);
    }
    const items = page.getByRole("region", { name: "Saved items" });
    await items.getByLabel("Item").fill("Furnace tune-up");
    await items.getByLabel("Price ($)").fill("150");
    await items.getByRole("button", { name: "Save the item" }).click();
    await expect(items.getByRole("status")).toHaveText("Furnace tune-up saved.");
    const coupons = page.getByRole("region", { name: "Coupons" });
    await coupons.getByRole("button", { name: "New coupon" }).click();
    await coupons.getByLabel("Code").fill("save5");
    await coupons.getByLabel("Amount ($)").fill("5");
    await coupons.getByRole("button", { name: "Add the coupon" }).click();
    await expect(coupons.getByRole("status")).toHaveText("SAVE5 added. It is on.");
    await expect(coupons.getByRole("listitem").filter({ hasText: "SAVE5" })).toContainText("$5.00 off");
    await expect(page.locator("main")).not.toContainText(/surcharg/i); // no surcharge control anywhere (M23)
    await axe(page);

    await open(page, `/clients/${clientId}/contacts/${contactId}`);
    const started = Date.now();
    await invoicesOf(page).getByRole("button", { name: "New invoice" }).click();
    const editor = page.getByRole("dialog", { name: "New invoice" });
    const totals = editor.getByLabel("Totals");
    await editor.getByLabel("Add a saved item").selectOption({ label: "Furnace tune-up · $150.00" });
    await editor.getByLabel("Line 2: quantity").fill("2");
    await editor.getByLabel("Line 1: what it is").fill("Air filter");
    await editor.getByLabel("Line 1: price").fill("25");
    await editor.getByRole("checkbox", { name: "Line 1: taxed" }).uncheck();
    await expect(totals).toContainText("Subtotal$325.00");
    await editor.getByText("Percent", { exact: true }).click();
    await editor.getByLabel("Discount percent").fill("10");
    await editor.getByLabel("Coupon code (optional)").fill("save5");
    await editor.getByRole("button", { name: "Apply" }).click();
    await expect(editor.getByRole("button", { name: "Take off the coupon SAVE5" })).toBeFocused();
    await expect(totals).toContainText("Coupon SAVE5−$5.00");
    await expect(totals).toContainText("State tax 8.875%$23.55");
    await expect(totals).toContainText("Total$313.70"); // the totals changed while typing
    // Task 92-5 (C89): the heading names the customer; on a phone the total stays in view at the bottom while the lines are typed
    await expect(editor.getByRole("heading", { level: 2 })).toHaveText("New invoice for Ivy Invoice");
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: 390, height: 844 });
    await editor.getByLabel("Line 1: what it is").scrollIntoViewIfNeeded();
    await expect(editor.locator("[data-pinned-total]")).toHaveText("Total$313.70");
    await expect(editor.locator("[data-pinned-total]")).toBeInViewport();
    // Task 92-5 fix round 1 (review M-6, WCAG 2.4.11): a field sitting under the pinned total is scrolled clear of it when it takes focus
    const title = editor.getByLabel("Title", { exact: true });
    await title.evaluate((field) => {
      const dialog = field.closest("dialog")!;
      dialog.scrollTop += field.getBoundingClientRect().bottom - (dialog.getBoundingClientRect().bottom - 10); // its bottom 10 px above the dialog's
    });
    await title.focus();
    const [field, bar] = [(await title.boundingBox())!, (await editor.locator("[data-pinned-total]").boundingBox())!];
    expect(field.y + field.height).toBeLessThanOrEqual(bar.y);
    await page.setViewportSize(size);
    await axe(page);
    await editor.getByRole("button", { name: "Save and send" }).click();
    const notice = invoicesOf(page).getByText(/^ACME-\d{4} was sent by email\.$/);
    await expect(notice).toBeFocused();
    expect(Date.now() - started).toBeLessThan(60_000);
    const sent = (await notice.textContent())!.match(/ACME-\d{4}/)![0];
    const row = invoicesOf(page).getByRole("listitem").filter({ hasText: sent }).first();
    await expect(row).toContainText("Air filter and 1 more");
    await expectInvoiceRow(row, "Due", "$313.70");

    const link = /https?:\/\/\S+\/i\/[A-Za-z0-9_-]{43}/.exec(account.emails.at(-1)!.text)![0];
    const fresh = await browser.newContext();
    const customer = await fresh.newPage();
    try {
      await customer.goto(link);
      const paper = customer.getByLabel("Totals");
      await expect(paper).toContainText("Subtotal$325.00");
      await expect(paper).toContainText("Discount 10%−$32.50");
      await expect(paper).toContainText("Coupon SAVE5−$5.00");
      await expect(paper).toContainText("City tax 1%$2.65");
      await expect(paper).toContainText("Amount due$313.70");
      await expect(customer.getByRole("row").filter({ hasText: "Furnace tune-up" })).toContainText("$300.00");
    } finally {
      await fresh.close();
    }
    // Task 92-5 (C92): Settings counts the coupon's use in the database (coupon_uses)
    await open(page, `/clients/${clientId}/settings/payments`);
    await expect(page.getByRole("region", { name: "Coupons" }).getByRole("listitem").filter({ hasText: "SAVE5" })).toContainText("Used 1");
  });

  // Task 35, the usability acceptance: one form splits the invoice into a 30% deposit and two payments, and shows the three amounts and
  // dates before it is sent; each payment is listed under the invoice and on the customer's page.
  test("an owner splits an invoice into a deposit and two payments", async ({ page, browser }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/contacts/${contactId}`);
    await invoicesOf(page).getByRole("button", { name: "New invoice" }).click();
    const editor = page.getByRole("dialog", { name: "New invoice" });
    await editor.getByLabel("Line 1: what it is").fill("Kitchen remodel, phase 1");
    await editor.getByLabel("Line 1: price").fill("3,000");
    await editor.getByRole("checkbox", { name: "Line 1: taxed" }).uncheck();
    await expect(editor.getByLabel("Totals")).toContainText("Total$3,000.00");
    await editor.getByText("Split into payments", { exact: true }).click();
    await editor.getByLabel("Deposit (%)").fill("30");
    await editor.getByLabel("Payments after it").fill("2");
    await editor.getByLabel("Days between").fill("30");
    const plan = editor.getByRole("table", { name: "The payments the customer sees" });
    await expect(plan.getByRole("row")).toHaveCount(5); // the head, three payments, In all
    await expect(plan.getByRole("row").nth(1)).toContainText(/Deposit \(30%\).*\$900\.00/);
    await expect(plan.getByRole("row").nth(2)).toContainText(/Payment 2 of 3.*\$1,050\.00/);
    await expect(plan.getByRole("row").nth(3)).toContainText(/Payment 3 of 3.*\$1,050\.00/);
    await expect(plan.getByRole("row").nth(4)).toContainText("In all$3,000.00");
    await expect(editor.getByText(/^In 3 payments: \$900\.00 due .+, then 2 of \$1,050\.00\.$/)).toBeVisible();
    await expect(editor.getByLabel("Due date (optional)")).toHaveCount(0); // each payment has its own
    await axe(page);
    await editor.getByRole("button", { name: "Save and send" }).click();
    const notice = invoicesOf(page).getByText(/^ACME-\d{4} was sent by email\.$/);
    await expect(notice).toBeFocused();
    const sent = (await notice.textContent())!.match(/ACME-\d{4}/)![0];
    const row = invoicesOf(page).getByRole("listitem").filter({ hasText: `${sent} · Kitchen remodel` }).first();
    await expectInvoiceRow(row, "Due", "$3,000.00 · in 3 payments");
    const payments = row.getByRole("list", { name: `The payments of ${sent}` });
    await expect(payments.getByRole("listitem")).toHaveCount(3);
    await expect(payments.getByRole("listitem").first()).toContainText("Due · $900.00"); // one word per state, as Payments says it (98-2 review I-4)
    expect(account.emails.at(-1)!.text).toContain("$3,000.00 in 3 payments; the first, $900.00, is due");

    const link = /https?:\/\/\S+\/i\/[A-Za-z0-9_-]{43}/.exec(account.emails.at(-1)!.text)![0];
    const fresh = await browser.newContext();
    const customer = await fresh.newPage();
    try {
      await customer.goto(link);
      const parts = customer.getByRole("table", { name: "The payments of this invoice" });
      await expect(parts.getByRole("row")).toHaveCount(4);
      await expect(parts.getByRole("row").nth(1)).toContainText(/Deposit.*\$900\.00.*Open/);
      await expect(customer.getByText("In 3 payments")).toBeVisible();
    } finally {
      await fresh.close();
    }
  });

  // Task 35: Repeat shows the next invoices' dates and amounts before sending; the list says how often and when the next is due, and it
  // can be stopped.
  test("an owner repeats an invoice every month, sees the next invoices before sending, then stops it", async ({ page }) => {
    // a stated budget (Task 92-12 fix round 2): two deliberate 5 s holds of the editor's options (the C99 checks at 390 and 1440) plus
    // the page builds of a run under load; at about 98% CPU it ran out of the default 30 s once
    test.setTimeout(60_000);
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/contacts/${contactId}`);
    // C99: with two tax rates, which wrap beside "Prices include tax" on a phone, then on a computer. The helper also waits for the editor's
    // options (the Title field comes with them; Task 92-5 fix round 1: Repeat chosen before they arrived did not take)
    const phone = await steadyWhileLoading(page, 390);
    await expect(phone.getByRole("checkbox", { name: /^City tax/ })).toBeVisible();
    await phone.getByRole("button", { name: "Close" }).click();
    await expect(phone).toBeHidden();
    const editor = await steadyWhileLoading(page, 1440);
    await editor.getByLabel("Line 1: what it is").fill("Maintenance plan");
    await editor.getByLabel("Line 1: price").fill("49");
    await editor.getByRole("checkbox", { name: "Line 1: taxed" }).uncheck();
    await editor.getByText("Repeat", { exact: true }).click();
    await editor.getByLabel("First due date (optional)").fill("2027-01-31");
    await editor.getByLabel("After a number of invoices").check();
    await editor.getByLabel("Invoices in all").fill("6");
    const next = editor.getByRole("table", { name: "The next invoices" });
    await expect(next.getByRole("row").nth(1)).toContainText(/Jan 31, 2027.*Now.*\$49\.00/);
    await expect(next.getByRole("row").nth(2)).toContainText(/Feb 28, 2027.*Feb 21, 2027.*\$49\.00/); // the month's last day, sent 7 days before
    await expect(editor.getByText(/6 invoices in all, the last due Jun 30, 2027\./)).toBeVisible();
    await axe(page);
    await editor.getByRole("button", { name: "Save and send" }).click();
    const notice = invoicesOf(page).getByText(/^ACME-\d{4} was sent by email\.$/);
    await expect(notice).toBeFocused();
    const sent = (await notice.textContent())!.match(/ACME-\d{4}/)![0];
    const row = invoicesOf(page).getByRole("listitem").filter({ hasText: `${sent} · Maintenance plan` }).first();
    await expect(row).toContainText("Repeats every month · next due Feb 28, 2027");
    page.once("dialog", (dialog) => void dialog.accept());
    await row.getByRole("button", { name: `Stop repeating ${sent}` }).click();
    await expect(invoicesOf(page).getByText(`${sent} no longer repeats.`)).toBeFocused();
    await expect(row).toContainText("Repeated every month · stopped");
  });
});
