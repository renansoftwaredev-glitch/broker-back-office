import { mkdirSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { claimProblems } from "@/lib/funding/claims";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { addMemberToAgency, createMember, createPackClient, deleteClientsNamed, deleteOpportunitiesNamed, deleteUserByEmail, enrollTotp, putOnPlan, seedDeal } from "./users";

// Task AR-2 (ai-readiness-spec.md revision 2.1, §5, §6, §10.2, §12, §16, §19): the Owner interview card and form, in the demo agency's own
// account ("Trifecta (Demo)", as `npm run demo:seed` leaves it), because private.is_trifecta_account is false while own_agency_id is null
// (M3). This spec's own admin joins the demo agency and leaves it afterwards; its own HVAC prospect (a deal, its company and a full audit)
// and a med spa's audit are added to the demo account and removed afterwards, so nothing of the demo is changed. At 390 px with the keyboard
// only: a draft, a failed finish (the list of problems takes focus and links each field), the finish, Edit and Clear; the deal's line follows
// each step. BA009's not-offered state on the med spa; the card hidden in an account that is neither Trifecta's nor a demo agency's; staff
// not assigned get a 404. axe on the card and the form at each step; nothing scrolls sideways at 375 and 390. Screenshots go to the design
// record (never staged).
const adminEmail = "e2e-interview-admin@example.com";
const staffEmail = "e2e-interview-staff@example.com";
const otherEmail = "e2e-interview-other@example.com";
const SHOP = "E2E Interview Heating (Demo)";
const SPA = "E2E Interview Spa (Demo)";
const DEAL = "E2E Interview Heating (Demo) deal";
const OTHER = "E2E Interview Other Agency";
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/ar-2"; // the ledger's design record: never staged
let admin: Credentials;
let staff: Credentials;
let other: Credentials;
let clientId = 0;
let dealId = 0;
let shopPath = "";
let spaPath = "";
let otherPath = "";

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}
async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
// axe, plain words on the card, and nothing sideways
async function checks(page: Page, card: Locator) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "nothing scrolls sideways").toBe(true);
  await axe(page);
  expect(claimProblems(await card.innerText())).toEqual([]);
}
// presses Tab (or Shift+Tab) until the target has focus (at most 150 times)
async function tabTo(page: Page, target: Locator, key = "Tab") {
  for (let i = 0; i < 150 && !(await target.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press(key);
  await expect(target).toBeFocused();
}
// a radio group is one tab stop: from the radio with focus, the arrow keys move to (and check) the target
async function arrowTo(page: Page, target: Locator, key = "ArrowDown") {
  for (let i = 0; i < 20 && !(await target.isChecked()); i++) await page.keyboard.press(key);
  await expect(target).toBeChecked();
  await expect(target).toBeFocused();
}
const stored = (auditId: number) =>
  localQuery<{ status: string; how: string | null; answers: Record<string, unknown> }>(`select status, how, answers from public.business_audit_interviews where audit_id = ${auditId}`);
const auditOf = (path: string) => Number(path.split("/").at(-1));
// a full audit of the company, as business_audit_start leaves it once its checks are done (superuser; the company is this spec's own)
function seedAudit(client: number, company: number, packKey: string | null, deal: number | null = null): string {
  const [row] = localQuery<{ id: number }>(`
    insert into public.business_audits (client_id, company_id, opportunity_id, url, pack_key, status)
    values (${client}, ${company}, ${deal ?? "null"}, 'https://interview-e2e.example/', ${packKey ? `'${packKey}'` : "null"}, 'running') returning id`);
  return `/clients/${client}/business-audits/${row!.id}`;
}
function cleanup() {
  localQuery(`delete from public.contacts where last_name = 'Interview (Demo)' returning id`);
  localQuery(`delete from public.companies where name in ('${SHOP}', '${SPA}') returning id`); // their audits and interviews go with them
}

test.describe.serial("the owner interview", () => {
  test.beforeAll(async () => {
    const [demo] = localQuery<{ agency: number; client: number }>(`
      select c.agency_id as agency, c.id as client from public.clients c join public.agencies g on g.id = c.agency_id
      where g.is_demo and c.name = 'Trifecta (Demo)'`);
    if (!demo) throw new Error("No demo account: run npm run demo:seed (or demo:reset) before this spec");
    clientId = demo.client;
    await deleteOpportunitiesNamed(DEAL); // left by an interrupted run
    cleanup();
    await deleteClientsNamed(OTHER);
    const made = await addMemberToAgency(adminEmail, demo.agency, "admin");
    admin = { email: adminEmail, password: made.password, totpSecret: await enrollTotp(adminEmail, made.password) };
    const unassigned = await addMemberToAgency(staffEmail, demo.agency, "staff", []);
    staff = { email: staffEmail, password: unassigned.password, totpSecret: await enrollTotp(staffEmail, unassigned.password) };
    dealId = await seedDeal(clientId, { name: DEAL, stageKey: "discovery_held", custom: {}, company: SHOP, contactFirst: "Ivy", contactLast: "Interview (Demo)", ownerEmail: adminEmail });
    const [shop] = localQuery<{ id: number }>(`select company_id as id from public.opportunities where id = ${dealId}`);
    shopPath = seedAudit(clientId, shop!.id, "hvac", dealId);
    const [spa] = localQuery<{ id: number }>(`insert into public.companies (client_id, name) values (${clientId}, '${SPA}') returning id`);
    spaPath = seedAudit(clientId, spa!.id, "med-spa");
    // an agency's own ai-agency account that is neither Trifecta's (own_agency_id is null) nor a demo agency's
    const owner = await createMember(otherEmail, { role: "owner" });
    other = { email: otherEmail, password: owner.password, totpSecret: await enrollTotp(otherEmail, owner.password) };
    const otherClient = await createPackClient(other, OTHER, "ai-agency");
    await putOnPlan(otherClient, { internal: true });
    const [company] = localQuery<{ id: number }>(`insert into public.companies (client_id, name) values (${otherClient}, 'Other Heating') returning id`);
    otherPath = seedAudit(otherClient, company!.id, "hvac");
  });
  test.afterAll(async () => {
    await deleteOpportunitiesNamed(DEAL);
    cleanup();
    await deleteClientsNamed(OTHER);
    for (const email of [adminEmail, staffEmail, otherEmail]) await deleteUserByEmail(email); // the memberships go with the users
  });

  test("at 390 with the keyboard only: a draft, a failed finish, the finish, Edit and Clear, and the deal's line at each step", async ({ page }) => {
    test.setTimeout(180_000);
    const auditId = auditOf(shopPath);
    await page.setViewportSize({ width: 390, height: 844 });
    await loginWithMfa(page, admin);
    await open(page, `/clients/${clientId}/opportunities/${dealId}`);
    await expect(page.getByText("Owner interview: not taken.", { exact: true })).toBeVisible();
    await open(page, shopPath);
    const card = page.getByRole("region", { name: "Owner interview" });
    await expect(card).toContainText("About 15 minutes on a call with the owner");
    await checks(page, card);
    await shot(page, "not-taken-390");

    await card.getByRole("button", { name: "Take the owner interview" }).focus();
    await page.keyboard.press("Enter");
    const form = card.getByRole("form", { name: "The owner's answers" });
    await expect(form).toBeVisible();
    await expect(form.getByRole("group", { name: "Before we start" })).toBeVisible();
    // the audit's industry (HVAC) sets the business type, so it is not asked
    await expect(form.getByRole("group", { name: "Which of these fits best?" })).toHaveCount(0);
    await expect(form.getByRole("radio", { name: "Phone", exact: true })).toBeFocused(); // opening the form moves focus into it
    await page.keyboard.press("Space");
    await tabTo(page, form.getByRole("checkbox", { name: "The owner agreed to answer these questions and knows the answers stay with this audit." }));
    await page.keyboard.press("Space");
    // the hours field appears under its task once ticked, in its place in the form
    const answeringHours = form.getByRole("textbox", { name: "Answering calls and taking messages: About how many hours a week?" });
    await expect(answeringHours).toHaveCount(0);
    await tabTo(page, form.getByRole("checkbox", { name: "Answering calls and taking messages" }));
    await page.keyboard.press("Space");
    await expect(answeringHours).toHaveAttribute("inputmode", "decimal");
    await page.keyboard.press("Tab");
    await expect(answeringHours).toBeFocused();
    await page.keyboard.type("6");
    await tabTo(page, form.getByRole("checkbox", { name: "Sending invoices and chasing payments" }));
    await page.keyboard.press("Space");
    // a conditional question appears only when its task is ticked
    await expect(form.getByRole("group", { name: "Which card processor do you use?" })).toBeVisible();
    await expect(form.getByRole("group", { name: "Where are your books kept?" })).toHaveCount(0);
    await checks(page, card);
    await shot(page, "form-390");
    await tabTo(page, form.getByRole("button", { name: "Save draft" }));
    await page.keyboard.press("Enter");
    await expect(form.getByRole("status")).toHaveText("Saved. Keep going, or choose Save and finish once every answer is in.");
    await expect(card).toContainText(/In progress\s*Saved .+\./);
    expect(stored(auditId)).toEqual([{ status: "draft", how: "phone", answers: { tasks: ["answering", "billing"], hours_answering: 6 } }]);

    // a failed finish: the problems listed at the top take focus, and each links to its field
    await tabTo(page, form.getByRole("button", { name: "Save and finish" }));
    await page.keyboard.press("Enter");
    const problems = card.getByRole("alert").filter({ hasText: "Fix these to save:" });
    await expect(problems).toBeFocused();
    // fix round 1 (M4): the list is the only alert; each field's error is linked to its field, not announced again
    await expect(card.getByRole("alert")).toHaveCount(1);
    // fix round 1 (M1): in the form's own order (the billing hours sit above the total office hours)
    await expect(problems.getByRole("listitem")).toHaveText([
      "Confirm this business is not a health provider first.",
      "Enter the hours a week for: Sending invoices and chasing payments.",
      "Enter the total office hours in a normal week.",
      "Choose what matters most right now.",
    ]);
    const billingHours = form.getByRole("textbox", { name: "Sending invoices and chasing payments: About how many hours a week?" });
    await expect(billingHours).toHaveAttribute("aria-invalid", "true");
    await expect(billingHours).toHaveAccessibleDescription("Enter the hours a week for: Sending invoices and chasing payments.");
    await checks(page, card);
    await shot(page, "failed-save-390");
    await tabTo(page, problems.getByRole("link", { name: "Enter the hours a week for: Sending invoices and chasing payments." }));
    await page.keyboard.press("Enter");
    await expect(billingHours).toBeFocused();
    await page.keyboard.type("4.5");
    expect(stored(auditId)[0]!.status).toBe("draft"); // nothing was saved by the failed finish

    await tabTo(page, form.getByRole("checkbox", { name: "This business is not a doctor, dentist, therapist or other health provider." }), "Shift+Tab");
    await page.keyboard.press("Space");
    await tabTo(page, form.getByRole("textbox", { name: /how many hours do you and your team spend on office work in total/ }));
    await page.keyboard.type("32");
    await tabTo(page, form.getByRole("radio", { name: "Buy back your time" }));
    await arrowTo(page, form.getByRole("radio", { name: "Make more money" }));
    await tabTo(page, form.getByRole("button", { name: "Save and finish" }));
    await page.keyboard.press("Enter");
    await expect(card.locator('p[tabindex="-1"]')).toHaveText(/^Finished\s*[A-Z][a-z]{2} \d{1,2}, \d{4}, .+, by phone\.$/); // fix round 1 (N1): "Finished" once
    await expect(card.locator('p[tabindex="-1"]')).toBeFocused(); // focus stays in the card, on its new state
    await expect(card.getByRole("listitem")).toHaveText(["Answering calls and taking messages · 6 hours a week", "Sending invoices and chasing payments · 4.5 hours a week"]);
    await expect(card).toContainText("32 hours a week");
    expect(stored(auditId)).toEqual([{
      status: "done", how: "phone", answers: { tasks: ["answering", "billing"], hours_answering: 6, hours_billing: 4.5, office_hours_week: 32, goal: "money" },
    }]);
    await checks(page, card);
    await shot(page, "finished-390");
    for (const [width, height] of [[1440, 900], [375, 812]] as const) {
      await page.setViewportSize({ width, height });
      await shot(page, `finished-${width}`);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, `/clients/${clientId}/opportunities/${dealId}`);
    await expect(page.getByText(/^Owner interview: finished [A-Z][a-z]{2} \d{1,2}, \d{4}\.$/)).toBeVisible(); // fix round 1 (N2): the date only

    // Edit: the answers are kept; unticking a task takes its hours away
    await open(page, shopPath);
    await card.getByRole("button", { name: "Edit the answers" }).focus();
    await page.keyboard.press("Enter");
    await expect(form.getByRole("textbox", { name: /how many hours do you and your team spend on office work in total/ })).toHaveValue("32");
    await expect(billingHours).toHaveValue("4.5");
    await tabTo(page, form.getByRole("checkbox", { name: "Sending invoices and chasing payments" }));
    await page.keyboard.press("Space");
    await expect(billingHours).toHaveCount(0);
    // fix round 1 (M6): Save draft on a finished interview says, in words, that it is a draft again
    await tabTo(page, form.getByRole("button", { name: "Save draft" }));
    await page.keyboard.press("Enter");
    await expect(form.getByRole("status")).toHaveText("Saved as a draft: the interview is not finished any more. Choose Save and finish to finish it again.");
    await expect(card).toContainText(/In progress\s*Saved .+\./);
    expect(stored(auditId)[0]!.status).toBe("draft");
    await tabTo(page, form.getByRole("button", { name: "Save and finish" }));
    await page.keyboard.press("Enter");
    await expect(card.getByRole("listitem")).toHaveText(["Answering calls and taking messages · 6 hours a week"]);
    expect(stored(auditId)[0]!.answers).toEqual({ tasks: ["answering"], hours_answering: 6, office_hours_week: 32, goal: "money" });

    // Clear, after a question
    await tabTo(page, card.getByRole("button", { name: "Clear" }));
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Clear the owner interview?" });
    await expect(dialog).toBeVisible();
    await axe(page);
    await tabTo(page, dialog.getByRole("button", { name: "Clear the answers" }));
    await page.keyboard.press("Enter");
    await expect(card.getByRole("button", { name: "Take the owner interview" })).toBeVisible();
    await expect(card.locator('p[tabindex="-1"]')).toBeFocused();
    expect(stored(auditId)).toEqual([]);
    await open(page, `/clients/${clientId}/opportunities/${dealId}`);
    await expect(page.getByText("Owner interview: not taken.", { exact: true })).toBeVisible();
  });

  test("at 1440 and 375: the card's form opens in one column, nothing sideways", async ({ page }) => {
    await loginWithMfa(page, admin);
    for (const [width, height] of [[1440, 900], [375, 812]] as const) {
      await page.setViewportSize({ width, height });
      await open(page, shopPath);
      const card = page.getByRole("region", { name: "Owner interview" });
      await shot(page, `not-taken-${width}`);
      await card.getByRole("button", { name: "Take the owner interview" }).click();
      await card.getByRole("checkbox", { name: "Answering calls and taking messages" }).check();
      await card.getByRole("checkbox", { name: "Replying to customer messages" }).check();
      await expect(card.getByRole("group", { name: "Which messages should we answer for you?" })).toBeVisible();
      await checks(page, card);
      await shot(page, `form-${width}`);
    }
  });

  // fix round 1 (M5): Cancel throws nothing away without asking, and on a phone it sits apart from Save and finish
  test("at 390: Cancel closes at once when nothing changed, and asks first when something did", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await loginWithMfa(page, admin);
    await open(page, shopPath);
    const card = page.getByRole("region", { name: "Owner interview" });
    const form = card.getByRole("form", { name: "The owner's answers" });
    const take = card.getByRole("button", { name: "Take the owner interview" });
    await take.click();
    const finish = (await form.getByRole("button", { name: "Save and finish" }).boundingBox())!;
    const cancel = (await form.getByRole("button", { name: "Cancel" }).boundingBox())!;
    expect(cancel.y, "Cancel sits on its own line below Save and finish").toBeGreaterThanOrEqual(finish.y + finish.height + 8);
    await form.getByRole("button", { name: "Cancel" }).click();
    await expect(form).toHaveCount(0); // nothing changed: closed, no question
    await take.click();
    await form.getByRole("checkbox", { name: "Answering calls and taking messages" }).check();
    await form.getByRole("button", { name: "Cancel" }).click();
    const leave = page.getByRole("dialog", { name: "Leave without saving?" });
    await expect(leave).toBeVisible();
    await axe(page);
    await leave.getByRole("button", { name: "Keep editing" }).click();
    await expect(form.getByRole("checkbox", { name: "Answering calls and taking messages" })).toBeChecked();
    await form.getByRole("button", { name: "Cancel" }).click();
    await leave.getByRole("button", { name: "Leave without saving" }).click();
    await expect(form).toHaveCount(0);
    await expect(take).toBeVisible();
    expect(stored(auditOf(shopPath))).toEqual([]);
  });

  test("a health business's audit: BA009's words and no form", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await loginWithMfa(page, admin);
    await open(page, spaPath);
    const card = page.getByRole("region", { name: "Owner interview" });
    await expect(card).toContainText("Not offered");
    await expect(card).toContainText("The owner interview isn't offered for health businesses.");
    await expect(card.getByRole("button")).toHaveCount(0);
    await checks(page, card);
    await shot(page, "not-offered-390");
  });

  test("an account that is neither Trifecta's nor a demo agency's shows no card", async ({ page }) => {
    await loginWithMfa(page, other);
    await open(page, otherPath);
    await expect(page.getByRole("region", { name: "Person checks" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Owner interview" })).toHaveCount(0);
  });

  test("staff not assigned to the account get a 404", async ({ page }) => {
    await loginWithMfa(page, staff);
    expect((await page.goto(shopPath))?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1, name: "We could not find that page" })).toBeVisible();
  });
});
