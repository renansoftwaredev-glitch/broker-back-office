import { mkdirSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { claimProblems } from "@/lib/funding/claims";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp } from "./users";

// Task RXd-4 (spec rx-receptionist-spec.md §2 row F2, §17): Settings, Phone numbers, "Bring your own number". At 375 with the keyboard only
// and axe at each step: a checklist started for a number, steps marked with who and when, a note with a pasted PIN stored and shown masked,
// the cancel step locked until test calls pass, then open and marked; nothing scrolls sideways at 390 either (fix round 1, N2). At 1440:
// the checklist under way; a step marked done from a page loaded before another admin's note keeps that note (fix round 1, M2), and a note
// saved there keeps another admin's later mark (fix round 2, R3). Staff read it with no buttons.
// Every word passes claimProblems, nothing scrolls sideways; screenshots go to the design record.
const CLIENT = "E2E Number Porting";
const ownerEmail = "e2e-porting-owner@example.com";
const staffEmail = "e2e-porting-staff@example.com";
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/rxd-4"; // the ledger's design record: never staged
const CANCEL = "Only then: cancel the old service";
let owner: Credentials;
let staff: Credentials;
let clientId = 0;

const sql = <T>(query: string) => localQuery<T>(query);
async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
async function checks(page: Page, what: string, words: Locator) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${what} does not scroll sideways`).toBe(true);
  await axe(page);
  expect(claimProblems(await words.innerText())).toEqual([]);
}
async function tabTo(page: Page, target: Locator) {
  for (let i = 0; i < 200 && !(await target.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(target).toBeFocused();
}

test.describe.serial("bring your own number", () => {
  test.beforeAll(async () => {
    test.setTimeout(120_000);
    await deleteClientsNamed(CLIENT);
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "hvac");
    staff = await signedUp(staffEmail, { role: "staff", clientIds: [clientId] });
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(ownerEmail);
    await deleteUserByEmail(staffEmail);
  });

  test("at 375 with the keyboard only: a checklist started, steps marked, a PIN masked, the cancel step locked then open", async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 375, height: 812 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/settings/phone-numbers`);
    await hydrated(page);
    const porting = page.getByRole("region", { name: "Bring your own number" });
    await expect(porting.getByText("Never write a PIN, a tax ID, or a card or bank number here")).toBeVisible();
    await expect(porting.getByText("Nothing is uploaded here.")).toBeVisible();
    await checks(page, "the empty checklist", porting);
    await shot(page, "porting-empty-375");

    // a wrong number is refused on its field; the number as people write it starts the checklist, whose heading takes focus
    await tabTo(page, porting.getByLabel("Number to bring"));
    await page.keyboard.type("PIN 4821");
    await page.keyboard.press("Enter");
    await expect(porting.getByText("Enter a phone number, like (813) 555-0142.")).toBeVisible();
    await expect(porting.getByLabel("Number to bring")).toBeFocused();
    await page.keyboard.press("Control+A");
    await page.keyboard.type("(813) 555-0142");
    await page.keyboard.press("Enter");
    const checklist = porting.getByRole("region", { name: "(813) 555-0142" });
    await expect(checklist.getByRole("heading", { name: "(813) 555-0142" })).toBeFocused();
    await expect(checklist.getByText("0 of 10 done")).toBeVisible();
    await expect(checklist.getByRole("listitem")).toHaveCount(10);

    // the cancel step: locked, with no button to mark it, and its words say why
    const cancel = checklist.getByRole("listitem").filter({ hasText: CANCEL });
    await expect(cancel.getByText("Locked", { exact: true })).toBeVisible();
    await expect(cancel.getByText("Locked until test calls pass. Cancelling the old service first can lose the number for good.")).toBeVisible();
    await expect(cancel.getByRole("button", { name: `Mark done: ${CANCEL}` })).toHaveCount(0);
    await checks(page, "a new checklist", porting);
    await shot(page, "porting-new-375");

    // forwarding marked done: who and when
    await tabTo(page, checklist.getByRole("button", { name: "Mark done: Calls forward here first" }));
    await page.keyboard.press("Enter");
    await expect(checklist.getByRole("status").filter({ hasText: "Marked done: Calls forward here first." })).toBeVisible();
    const forwarding = checklist.getByRole("listitem").filter({ hasText: "Calls forward here first" });
    await expect(forwarding.getByText(new RegExp(`^Done by ${ownerEmail} on [A-Z][a-z]{2} \\d{1,2}, \\d{4}\\.$`))).toBeVisible();
    await expect(checklist.getByRole("button", { name: "Mark not done: Calls forward here first" })).toBeFocused();

    // a note with a pasted PIN: stored and shown masked; focus back on its button
    await tabTo(page, checklist.getByRole("button", { name: "Add note: The number and its current carrier" }));
    await page.keyboard.press("Enter");
    await expect(checklist.getByLabel("Note", { exact: true })).toBeFocused();
    await page.keyboard.type("Acme Phone, transfer PIN 4821 77");
    await page.keyboard.press("Enter");
    await expect(checklist.getByText("Note: Acme Phone, transfer PIN [number removed]")).toBeVisible();
    await expect(checklist.getByRole("button", { name: "Edit note: The number and its current carrier" })).toBeFocused();
    expect(sql<{ note: string }>(`select note from number_port_steps where client_id = ${clientId} and step = 'carrier'`)).toEqual([
      { note: "Acme Phone, transfer PIN [number removed]" },
    ]);
    await checks(page, "a note saved", porting);

    // test calls pass: the cancel step opens, and is marked
    await tabTo(page, checklist.getByRole("button", { name: "Mark done: Test calls pass on the new line" }));
    await page.keyboard.press("Enter");
    await expect(checklist.getByRole("status").filter({ hasText: "Marked done: Test calls pass on the new line." })).toBeVisible();
    await expect(cancel.getByText("Locked", { exact: true })).toHaveCount(0);
    await tabTo(page, cancel.getByRole("button", { name: `Mark done: ${CANCEL}` }));
    await checks(page, "the cancel step open", porting);
    await shot(page, "porting-open-375");
    await page.keyboard.press("Enter");
    await expect(checklist.getByRole("status").filter({ hasText: `Marked done: ${CANCEL}.` })).toBeVisible();
    await expect(checklist.getByText("3 of 10 done")).toBeVisible();
    expect(sql<{ step: string }>(`select step from number_port_steps where client_id = ${clientId} and done_at is not null order by step`)).toEqual([
      { step: "cancel" }, { step: "forwarding" }, { step: "test_calls" },
    ]);
    await checks(page, "the checklist done to the end", porting);
    await shot(page, "porting-done-375");
    // fix round 1, N2 (EN553): no sideways scroll at 390 either
    await page.setViewportSize({ width: 390, height: 844 });
    await checks(page, "the checklist at 390", porting);
  });

  test("at 1440: the checklist under way; staff read it with no buttons", async ({ page }) => {
    test.setTimeout(120_000);
    sql(`update number_port_steps set done_at = null, done_by = null where client_id = ${clientId} and step in ('cancel', 'test_calls') returning step`);
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/settings/phone-numbers`);
    await hydrated(page);
    const porting = page.getByRole("region", { name: "Bring your own number" });
    await expect(porting.getByText("1 of 10 done")).toBeVisible();
    await checks(page, "the checklist at 1440", porting);
    await shot(page, "porting-1440");

    // fix round 1, M2 (EN553): another admin saves a note after this page loaded; marking the step done here keeps that note
    sql(`update number_port_steps set note = 'The bill is with Ana' where client_id = ${clientId} and step = 'bill' returning step`);
    await tabTo(page, porting.getByRole("button", { name: "Mark done: A recent bill" }));
    await page.keyboard.press("Enter");
    await expect(porting.getByRole("status").filter({ hasText: "Marked done: A recent bill." })).toBeVisible();
    expect(sql<{ note: string; done: boolean }>(`select note, done_at is not null as done from number_port_steps where client_id = ${clientId} and step = 'bill'`)).toEqual([
      { note: "The bill is with Ana", done: true },
    ]);
    // fix round 2, R3 (EN557): another admin marks a step done after this page loaded; a note saved here keeps that mark
    sql(`update number_port_steps set done_at = now(), done_by = (select id from auth.users where email = '${ownerEmail}') where client_id = ${clientId} and step = 'pin' returning step`);
    await tabTo(page, porting.getByRole("button", { name: "Add note: The account PIN or transfer PIN" }));
    await page.keyboard.press("Enter");
    await page.keyboard.type("Ana asks the carrier");
    await page.keyboard.press("Enter");
    await expect(porting.getByRole("status").filter({ hasText: "Note saved: The account PIN or transfer PIN." })).toBeVisible();
    expect(sql<{ note: string; done: boolean }>(`select note, done_at is not null as done from number_port_steps where client_id = ${clientId} and step = 'pin'`)).toEqual([
      { note: "Ana asks the carrier", done: true },
    ]);

    await page.context().clearCookies();
    await loginWithMfa(page, staff);
    await page.goto(`/clients/${clientId}/settings/phone-numbers`);
    await hydrated(page);
    const read = page.getByRole("region", { name: "Bring your own number" });
    await expect(read.getByText("Owners and admins mark these steps.")).toBeVisible();
    await expect(read.getByText("Note: Acme Phone, transfer PIN [number removed]")).toBeVisible();
    await expect(read.getByRole("button")).toHaveCount(0);
    await checks(page, "the checklist for staff", read);
    await shot(page, "porting-staff-1440");
  });
});
