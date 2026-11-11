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
// record. Task RXc-2: the questions it couldn't answer, last (their own test).
const CLIENT = "E2E Receptionist Knowledge";
const ownerEmail = "e2e-knowledge-owner@example.com";
const staffEmail = "e2e-knowledge-staff@example.com";
const HOST = "joes-knowledge-e2e.example";
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/rxc-1"; // the ledger's design record: never staged
const GAP_SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/rxc-2"; // Task RXc-2's
let owner: Credentials;
let staff: Credentials;
let clientId = 0;
let site: SiteMock;

const sql = <T>(query: string) => localQuery<T>(query);
async function shot(page: Page, name: string, dir = SHOTS) {
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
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
    await expect(dialog.getByRole("checkbox", { name: "Used on calls and in automatic texts" })).toBeChecked(); // Ruling EN584 (M2)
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
    await expect(page.getByRole("heading", { level: 1, name: "We could not find that page" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Knowledge" })).toHaveCount(0);
    await page.goto(`/clients/${clientId}/settings`);
    await hydrated(page);
    await expect(page.getByRole("link", { name: /^Knowledge/ })).toHaveCount(0);
  });
  // Task RXc-2 (spec §8.6, §17): the questions it could not answer. Seeded as the gap writer leaves them (a call's session and a text, both
  // the client's): most asked first, how often and where last asked. At 375 with the keyboard only and axe at each step: "Add this answer"
  // opens the question dialog with the gap's words, refuses a price, saves the answer on and answers the gap (focus to the list's heading);
  // Dismiss asks first and takes the question off the list. At 1440: the list left. Fix round 1 (EN542): the client's one task the new gaps
  // made, on My tasks at 1440 and 375, opens them.
  test("the questions it couldn't answer: Add this answer refused for a price then saved, Dismiss; at 375 with the keyboard, and at 1440", async ({ page }) => {
    test.setTimeout(180_000);
    sql(`with k as (insert into contacts (client_id, first_name, phone) values (${clientId}, 'Gia', '+18135550199') returning id),
         m as (insert into messages (client_id, contact_id, channel, direction, status, body) select ${clientId}, id, 'sms', 'in', 'received', 'Do you do roofs?' from k returning id),
         c as (insert into calls (client_id, provider, provider_call_id, direction) values (${clientId}, 'twilio', 'CAe2eknowledgegaps', 'in') returning id)
         insert into receptionist_sessions (client_id, call_id, kind, key_sha256, key_used_at) select ${clientId}, id, 'live', sha256('e2e-gaps'::bytea), now() from c returning id`);
    // written by the gap writer's definer, as a call and texts leave them (fix round 1, EN542: a new gap makes the client's one task too);
    // how often and when each was last asked set after
    for (const [q, src] of [["Do you clean gutters?", "voice"], ["Can I bring my dog to the shop?", "voice"], ["Do you serve zip [number]?", "chat"], ["Do you do roofs?", "autopilot"]]) {
      sql(`select receptionist_gap_add(${clientId}, '${src}', '${q}', ${src === "voice" ? `(select id from receptionist_sessions where client_id = ${clientId})` : "null"},
                                       ${src === "voice" ? "0" : "null"}, ${src === "voice" ? "null" : `(select id from messages where client_id = ${clientId} and direction = 'in')`}) as id`);
    }
    sql(`update receptionist_gaps g set times_asked = v.n, last_at = now() - make_interval(hours => v.h)
         from (values ('Do you clean gutters?', 4, 2), ('Can I bring my dog to the shop?', 2, 30), ('Do you serve zip [number]?', 2, 50), ('Do you do roofs?', 1, 5)) v (q, n, h)
         where g.client_id = ${clientId} and g.question = v.q returning g.id`);
    const gapRows = () => sql<{ question: string; status: string; answered: boolean }>(
      `select question, status, knowledge_id is not null as answered from receptionist_gaps where client_id = ${clientId} order by id`,
    );
    await page.setViewportSize({ width: 375, height: 812 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/settings/receptionist-knowledge`);
    await hydrated(page);
    const knowledge = page.getByRole("region", { name: "Knowledge" });
    const gaps = knowledge.getByRole("region", { name: "Questions it couldn't answer" });
    // a question's row (on a phone the table's header row is not shown): most asked first
    const listed = gaps.getByRole("table", { name: "Questions it couldn't answer" }).getByRole("row").filter({ has: page.getByRole("button", { name: /^Add this answer: / }) });
    await expect(listed).toHaveCount(4);
    await expect(listed.nth(0)).toContainText("Do you clean gutters?");
    await expect(listed.nth(0)).toContainText("Asked 4 times");
    await expect(listed.nth(0)).toContainText("Last on a call,");
    await expect(listed.nth(1)).toContainText("Can I bring my dog to the shop?");
    await expect(listed.nth(2)).toContainText("Last in chat,");
    await expect(listed.nth(3)).toContainText("Asked once");
    await expect(listed.nth(3)).toContainText("Last by text,");
    await checks(page, "the questions it couldn't answer", knowledge);
    await shot(page, "gaps-375", GAP_SHOTS);

    // Add this answer: the gap's words in the question; a price refused; then saved, on, and the gap answered
    await tabTo(page, gaps.getByRole("button", { name: "Add this answer: Do you clean gutters?" }));
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Add this answer" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel("Question")).toHaveValue("Do you clean gutters?");
    await expect(dialog.getByRole("checkbox")).toHaveCount(0);
    await tabTo(page, dialog.getByLabel("Answer"));
    await page.keyboard.type("Yes, from $99 a visit.");
    await tabTo(page, dialog.getByRole("button", { name: "Save answer" }));
    await page.keyboard.press("Enter");
    await expect(dialog.getByText("Answers can't hold prices or amounts of money.")).toBeVisible();
    await expect(dialog.getByLabel("Answer")).toBeFocused();
    await checks(page, "a refused answer", dialog);
    await shot(page, "gaps-answer-refused-375", GAP_SHOTS);
    await page.keyboard.press("Control+A");
    await page.keyboard.type("Yes, every spring and fall.");
    await tabTo(page, dialog.getByRole("button", { name: "Save answer" }));
    await page.keyboard.press("Enter");
    await expect(dialog).toBeHidden();
    await expect(knowledge.getByRole("status").filter({ hasText: "Answer added. It is used from the next call or text." })).toBeVisible(); // Ruling EN588 (R4)
    await expect(gaps.getByRole("heading", { name: "Questions it couldn't answer" })).toBeFocused();
    await expect(listed).toHaveCount(3);
    await expect(knowledge.getByRole("region", { name: "Questions and answers" }).getByRole("row").filter({ hasText: "Do you clean gutters?" })).toContainText("On");
    expect(sql<{ question: string; body: string; status: string }>(`select question, body, status from receptionist_knowledge where client_id = ${clientId} and question = 'Do you clean gutters?'`))
      .toEqual([{ question: "Do you clean gutters?", body: "Yes, every spring and fall.", status: "active" }]);

    // Dismiss asks first, saying when it could come back (fix round 1, EN542 m6), then the question leaves the list
    await tabTo(page, gaps.getByRole("button", { name: "Dismiss: Do you do roofs?" }));
    await page.keyboard.press("Enter");
    const confirm = page.getByRole("dialog", { name: "Dismiss this question?" });
    await expect(confirm).toContainText('"Do you do roofs?" leaves this list until it is asked again after the call or text it was last asked in is deleted.');
    await checks(page, "the dismiss dialog", confirm);
    await shot(page, "gaps-dismiss-375", GAP_SHOTS);
    await tabTo(page, confirm.getByRole("button", { name: "Dismiss", exact: true }));
    await page.keyboard.press("Enter");
    await expect(confirm).toBeHidden();
    await expect(knowledge.getByRole("status").filter({ hasText: "Dismissed." })).toBeVisible();
    await expect(gaps.getByRole("heading", { name: "Questions it couldn't answer" })).toBeFocused();
    await expect(listed).toHaveCount(2);
    expect(gapRows()).toEqual([
      { question: "Do you clean gutters?", status: "answered", answered: true },
      { question: "Can I bring my dog to the shop?", status: "open", answered: false },
      { question: "Do you serve zip [number]?", status: "open", answered: false },
      { question: "Do you do roofs?", status: "dismissed", answered: false },
    ]);
    await checks(page, "the list after an answer and a dismissal", knowledge);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.reload();
    await hydrated(page);
    await expect(listed).toHaveCount(2);
    await checks(page, "the questions it couldn't answer at 1440", knowledge);
    await shot(page, "gaps-1440", GAP_SHOTS);

    // Fix round 1 (EN542 decision 1): the four new gaps made the client's one open task, words-free, for the agency's first owner (pgTAP
    // pins who); handed to this owner here so My tasks shows it. Its link opens the questions on the Knowledge page.
    expect(sql<{ title: string; contact_id: number | null }>(`select title, contact_id from tasks where client_id = ${clientId} and engine_key = 'receptionist_gaps'`))
      .toEqual([{ title: "Add answers to the questions the receptionist couldn't answer", contact_id: null }]);
    sql(`update tasks set assignee_user_id = (select id from auth.users where email = '${ownerEmail}') where client_id = ${clientId} and engine_key = 'receptionist_gaps' returning id`);
    await page.goto("/tasks");
    await hydrated(page);
    const task = page.getByRole("list", { name: "Open tasks" }).getByRole("listitem").filter({ hasText: "Add answers to the questions the receptionist couldn't answer" });
    await expect(task).toHaveCount(1);
    await expect(task).toContainText("No due date"); // fix round 2 (EN545 a): never "Overdue" the moment it is made
    const link = task.getByRole("link", { name: "Answer them on Knowledge" });
    await expect(link).toHaveAttribute("href", `/clients/${clientId}/settings/receptionist-knowledge#knowledge-gaps`);
    await checks(page, "the gaps' task at 1440", task);
    await shot(page, "gaps-task-1440", GAP_SHOTS);
    await page.setViewportSize({ width: 375, height: 812 });
    await checks(page, "the gaps' task", task);
    await shot(page, "gaps-task-375", GAP_SHOTS);
    await tabTo(page, link);
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/settings/receptionist-knowledge#knowledge-gaps$`));
    await hydrated(page);
    await expect(page.getByRole("heading", { name: "Questions it couldn't answer" })).toBeInViewport();
  });
});
