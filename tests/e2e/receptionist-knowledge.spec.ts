import { mkdirSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { claimProblems } from "@/lib/funding/claims";
import { type SiteMock, startSiteMock } from "../integration/mocks/site";
import { AUDIT_SITE_MOCK_PORT } from "./app-url";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp } from "./users";

// Task RXc-1 (spec rx-receptionist-spec.md §8.6, §17): Settings, Receptionist, Knowledge. At 375 with the keyboard only and axe at each step:
// a question refused for its price and saved without it, a note, a page of the client's own site read from the site mock (its price and
// phone number left out), another site refused, a page read again, turned off and removed. At 1440: the screen with each kind and a page that
// can't be read. Staff get a 404. Every word this task added passes claimProblems, nothing scrolls sideways; screenshots go to the design
// record.
const CLIENT = "E2E Receptionist Knowledge";
const ownerEmail = "e2e-knowledge-owner@example.com";
const staffEmail = "e2e-knowledge-staff@example.com";
const HOST = "joes-knowledge-e2e.example";
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/rxc-1"; // the ledger's design record: never staged
let owner: Credentials;
let staff: Credentials;
let clientId = 0;
let site: SiteMock;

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
  for (let i = 0; i < 120 && !(await target.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(target).toBeFocused();
}
// an open menu: the arrow keys move to the item
async function menuTo(page: Page, name: string) {
  const item = page.getByRole("menuitem", { name, exact: true });
  await expect(page.getByRole("menu")).toBeVisible();
  for (let i = 0; i < 10 && !(await item.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("ArrowDown");
  await expect(item).toBeFocused();
}
const rows = () => sql<{ kind: string; status: string; body: string; source_url: string | null }>(
  `select kind, status, body, source_url from receptionist_knowledge where client_id = ${clientId} order by id`,
);

test.describe.serial("receptionist knowledge", () => {
  test.beforeAll(async () => {
    test.setTimeout(120_000);
    await deleteClientsNamed(CLIENT);
    site = await startSiteMock({ port: AUDIT_SITE_MOCK_PORT });
    site.html(`https://${HOST}/services`, `<html><head><title>Services | Joe's Heating</title></head><body><nav>Home Services Contact</nav><main>
      <h1>Heating and cooling</h1><p>We repair furnaces and heat pumps across Tampa. A tune-up is $89. Call 813-555-0142 to book.</p>
      <p>Emergency visits run day and night.</p></main><footer>Copyright</footer></body></html>`);
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "hvac");
    staff = await signedUp(staffEmail, { role: "staff", clientIds: [clientId] });
    sql(`insert into client_business_hours (client_id, weekday, opens, closes) select ${clientId}, d, '08:00', '17:00' from generate_series(1, 5) d returning id`);
  });
  test.afterAll(async () => {
    await site?.close();
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(ownerEmail);
    await deleteUserByEmail(staffEmail);
  });

  test("at 375 with the keyboard only: a question, a note and a page added; a page read again, turned off and removed", async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 375, height: 812 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/settings/receptionist-knowledge`);
    await hydrated(page);
    const knowledge = page.getByRole("region", { name: "Knowledge" });
    await expect(knowledge.getByText("0 of 60,000 characters used.")).toBeVisible();
    await expect(knowledge.getByRole("region", { name: "Business details it reads" })).toContainText("Monday 8:00 AM to 5:00 PM");
    await checks(page, "the empty Knowledge screen", knowledge);
    await shot(page, "knowledge-empty-375");

    // a question: refused with its price, saved without it
    await tabTo(page, knowledge.getByRole("button", { name: "Add a question" }));
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Add a question" });
    await expect(dialog).toBeVisible();
    await tabTo(page, dialog.getByLabel("Question"));
    await page.keyboard.type("Do you serve Brandon?");
    await tabTo(page, dialog.getByLabel("Answer"));
    await page.keyboard.type("Yes, a visit there is $49.");
    await tabTo(page, dialog.getByRole("button", { name: "Save question" }));
    await page.keyboard.press("Enter");
    await expect(dialog.getByText("Answers can't hold prices or amounts of money.")).toBeVisible();
    await expect(dialog.getByLabel("Answer")).toBeFocused();
    await checks(page, "the refused question", dialog);
    await shot(page, "knowledge-question-refused-375");
    await page.keyboard.press("Control+A");
    await page.keyboard.type("Yes, all of Hillsborough County.");
    await tabTo(page, dialog.getByRole("button", { name: "Save question" }));
    await page.keyboard.press("Enter");
    await expect(dialog).toBeHidden();
    await expect(knowledge.getByRole("status").filter({ hasText: "Question added." })).toBeVisible();

    // a note
    await tabTo(page, knowledge.getByRole("button", { name: "Add a note" }));
    await page.keyboard.press("Enter");
    const note = page.getByRole("dialog", { name: "Add a note" });
    await tabTo(page, note.getByLabel("Title (optional)"));
    await page.keyboard.type("Parking");
    await tabTo(page, note.getByLabel("Note"));
    await page.keyboard.type("Park behind the shop.");
    await tabTo(page, note.getByRole("button", { name: "Save note" }));
    await page.keyboard.press("Enter");
    await expect(note).toBeHidden();
    await expect(knowledge.getByRole("status").filter({ hasText: "Note added." })).toBeVisible();

    // a page of the client's own site: read now, its price and phone number left out
    const pages = knowledge.getByRole("region", { name: "Pages of your website" });
    await tabTo(page, pages.getByLabel("Page address"));
    await page.keyboard.type(`${HOST}/services`);
    await tabTo(page, pages.getByRole("button", { name: "Add page" }));
    await page.keyboard.press("Enter");
    await expect(knowledge.getByRole("status").filter({ hasText: /^Added Services \| Joe's Heating: \d+ characters kept\.$/ })).toBeVisible({ timeout: 30_000 });
    expect(rows()).toEqual([
      { kind: "faq", status: "active", body: "Yes, all of Hillsborough County.", source_url: null },
      { kind: "note", status: "active", body: "Park behind the shop.", source_url: null },
      { kind: "page", status: "active", body: "Heating and cooling\nWe repair furnaces and heat pumps across Tampa.\nEmergency visits run day and night.", source_url: `https://${HOST}/services` },
    ]);
    // another site is refused before any read
    await tabTo(page, pages.getByLabel("Page address"));
    await page.keyboard.type("other-site-e2e.example/about");
    await tabTo(page, pages.getByRole("button", { name: "Add page" }));
    await page.keyboard.press("Enter");
    await expect(pages.getByText("Only pages on your own website can be added.")).toBeVisible();
    expect(site.asked.some((a) => a.url.includes("other-site-e2e"))).toBe(false);
    await checks(page, "the Knowledge screen with entries", knowledge);
    await shot(page, "knowledge-375");

    // read again, turned off (⋮), removed (⋮, then the dialog)
    site.html(`https://${HOST}/services`, "<html><head><title>Services</title></head><body><main><p>We repair furnaces in Tampa and Brandon.</p></main></body></html>");
    const row = pages.getByRole("row").filter({ hasText: "Services" });
    await tabTo(page, row.getByRole("button", { name: "Read now: Services | Joe's Heating" }));
    await page.keyboard.press("Enter");
    await expect(knowledge.getByRole("status").filter({ hasText: "Read Services | Joe's Heating again." })).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => rows()[2]!.body).toBe("We repair furnaces in Tampa and Brandon.");
    const more = pages.getByRole("button", { name: "More for Services" });
    await tabTo(page, more);
    await page.keyboard.press("Enter");
    await menuTo(page, "Turn off");
    await page.keyboard.press("Enter");
    await expect(knowledge.getByRole("status").filter({ hasText: "Services is off." })).toBeVisible();
    await expect(pages.getByRole("row").filter({ hasText: "Services" })).toContainText("Off");
    await tabTo(page, more);
    await page.keyboard.press("Enter");
    await menuTo(page, "Remove");
    await page.keyboard.press("Enter");
    const confirm = page.getByRole("dialog", { name: "Remove Services?" });
    await expect(confirm).toBeVisible();
    await tabTo(page, confirm.getByRole("button", { name: "Remove", exact: true }));
    await page.keyboard.press("Enter");
    await expect(confirm).toBeHidden();
    await expect.poll(() => rows().map((r) => r.kind)).toEqual(["faq", "note"]);
  });

  test("at 1440: each kind, a page that can't be read with its reason, the room used", async ({ page }) => {
    sql(`insert into receptionist_knowledge (client_id, kind, title, body, source_url, refresh, status, fetched_at, checked_at, failure, failures)
         values (${clientId}, 'page', 'About us', 'Family owned since 1990.', 'https://${HOST}/about', 'monthly', 'failed', now() - interval '9 days', now() - interval '1 day', 'READER_HTTP_404', 2),
                (${clientId}, 'page', 'Service area', 'We serve Tampa, Brandon and Riverview.', 'https://${HOST}/area', 'weekly', 'active', now() - interval '2 days', now() - interval '2 days', null, 0)
         returning id`);
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/settings/receptionist-knowledge`);
    await hydrated(page);
    const knowledge = page.getByRole("region", { name: "Knowledge" });
    const failed = knowledge.getByRole("row").filter({ hasText: "About us" });
    await expect(failed).toContainText("Can't be read");
    await expect(failed).toContainText("Last try: The page wasn't found. It is left out until it can be read again.");
    await expect(knowledge.getByRole("row").filter({ hasText: "Service area" })).toContainText("Every week");
    await checks(page, "the Knowledge screen at 1440", knowledge);
    await shot(page, "knowledge-1440");
  });

  test("staff get a 404, and the menu does not offer it", async ({ page }) => {
    await loginWithMfa(page, staff);
    await page.goto(`/clients/${clientId}/settings/receptionist-knowledge`);
    // the page's loading state streams first, so the not-found page comes with a 200: its words say it
    await expect(page.getByText(/404|could not be found/i).first()).toBeVisible();
    await expect(page.getByRole("region", { name: "Knowledge" })).toHaveCount(0);
    await page.goto(`/clients/${clientId}/settings`);
    await hydrated(page);
    await expect(page.getByRole("link", { name: /^Knowledge/ })).toHaveCount(0);
  });
});
