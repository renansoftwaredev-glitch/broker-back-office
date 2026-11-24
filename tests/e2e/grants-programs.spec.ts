import { expect, type Page, test } from "@playwright/test";
import { dayIn } from "@/lib/format";
import { addDays, localDate } from "@/lib/time";
import { type AnthropicMock, startAnthropicMock } from "../integration/mocks/anthropic";
import { ANTHROPIC_MOCK_PORT } from "./app-url";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa, openMenu } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp, superuser } from "./users";

// Programs to verify (grant intelligence Phase 3 Task 44, spec §12.2 to §12.4, §15.7, §16.1, §16.3; task-44-carries.md; rulings T44-a, T44-b).
// This spec's owner, admin A and staff S (assigned to its client) join the suite's single agency. S sees Programs to verify in the menu with its
// count, finds the queue empty ("No program leads waiting."), opens "Add a program lead" from the Finder and adds a lead, which lands in the
// queue with the page's status line. On the lead's verification screen the seven checklist steps read as the spec writes them; Open with no
// sentence is refused in GR039's words and writes nothing; the complete check lands in the queue and tells the owner and the admin. The Phase 2
// manual form now ends on the new grant's verification screen, where S checks it too (carry 2: a hand-entered Open grant is verified and
// approved end to end). On Review, A sees staff's evidence beside Approve (carry 10), a grant with no check refused in GR039's words with where
// staff record it (carry 9), the three program sections with items, and a stale Open program waiting for staff's new check (carry 11). An
// approved program shows in the Finder as Open with its last-verified day; a lead never shows there (T44-a). Once the monitor flags it, the queue
// shows it with its flag in words and the Finder as Unverified. No model call is made (the stand-in counts 0 requests). axe passes on every page.
const ownerEmail = "e2e-grant-programs-owner@example.com";
const adminEmail = "e2e-grant-programs-admin@example.com";
const staffEmail = "e2e-grant-programs-staff@example.com";
const CLIENT = "E2E Grant Programs";
const LEAD = "Main Street Storefront Grant (synthetic e2e programs)";
const LEAD2 = "Harbor Export Voucher (synthetic e2e programs)";
const MANUAL = "Riverside Small Business Grant (synthetic e2e programs)";
const UNCHECKED = "Lakeside Equipment Grant (synthetic e2e programs)";
const OFFICIAL = "https://www.example.gov/e2e-programs/main-street";
const MANUAL_URL = "https://www.example.gov/e2e-programs/riverside";
const FOUND = "https://news.example.org/e2e-programs/main-street";
const OPEN_QUOTE = "Applications are open now and close on the date below (synthetic).";
const WHO = "Small businesses with fewer than 50 employees may apply (synthetic).";
const GR039 = "A program can be marked open only with its official page, the sentence that says it is open, and the date you saw it.";
const STEPS = [
  "Open the official page: the program owner's own site. An aggregator, an SBDC page or a news article does not count.",
  "Find the sentence that says applications are open, or the dates. Paste it exactly.",
  "Find who may apply. Paste the sentence that covers for-profit businesses.",
  "Fill only the limits the program states. Leave the rest blank: blank means \"not stated\".",
  "If the page disagrees with itself, or says \"until funds are exhausted\" without saying funds remain, call or email the program office. Record who answered and when. Until then choose Unverifiable, or keep \"Funds limited\" ticked.",
  "Tick the expense types the program names, and paste those words.",
  "Save. An owner or admin approves it.",
];
const SHOTS = ".superpowers/sdd/2026-11-15-grant-intelligence-phase-3/screens"; // the ledger's design record: never staged
const TZ = "America/Chicago"; // createPackClient's zone
const today = localDate(new Date(), TZ);
const closes = addDays(today, 60);
let owner: Credentials;
let admin: Credentials;
let staff: Credentials;
let claude: AnthropicMock;
let clientId = 0;
let base = "";
let programId = 0;
let manualId = 0;
let lead2Id = 0;

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}

async function shots(page: Page, name: string) {
  const style = "nextjs-portal { display: none !important; }";
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style });
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${SHOTS}/${name}-phone.png`, fullPage: true, animations: "disabled", style });
  if (size) await page.setViewportSize(size);
}

// a review notice is filed under each person's first funding client of the agency, so it is counted in every client of the agency
const told = (email: string, text: string) =>
  localQuery<{ n: number }>(`select count(*)::int as n from notifications n join auth.users u on u.id = n.user_id
    where u.email = '${email}' and n.text = '${text.replaceAll("'", "''")}'
      and n.client_id in (select id from clients where agency_id = (select agency_id from clients where id = ${clientId}))`)[0]!.n;
const one = <T>(sql: string) => localQuery<T>(sql)[0]!;
const status = (page: Page) => page.locator("#action-status");
const menu = (page: Page) => page.getByRole("navigation", { name: "Main" });
const finderRow = (page: Page, title: string) => page.getByRole("main").getByRole("row").filter({ has: page.getByRole("link", { name: title, exact: true }) });

async function search(page: Page, words: string) {
  await open(page, base);
  await page.getByRole("searchbox", { name: "Search grants" }).fill(words);
  await expect(page).toHaveURL(new RegExp(`q=${encodeURIComponent(words).replaceAll("%20", "\\+")}`));
}

async function removeAll() {
  superuser(`delete from public.grant_program_candidates where title like '%(synthetic e2e programs)'`);
  superuser(`delete from public.grant_opportunities where source_key = 'staff' and title like '%(synthetic e2e programs)'`);
  await deleteClientsNamed(CLIENT);
}

test.describe.serial("programs to verify", () => {
  test.beforeAll(async () => {
    await removeAll(); // left by an interrupted run
    claude = await startAnthropicMock({ port: ANTHROPIC_MOCK_PORT });
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
    admin = await signedUp(adminEmail, { role: "admin" });
    staff = await signedUp(staffEmail, { role: "staff", clientIds: [clientId] });
    base = `/clients/${clientId}/grants`;
  });
  test.afterAll(async () => {
    await claude?.close();
    await removeAll();
    for (const email of [staffEmail, adminEmail, ownerEmail]) await deleteUserByEmail(email);
  });

  test("staff see Programs to verify, empty at first, add a lead from the Finder's Add a program lead, and the menu counts it", async ({ page }) => {
    await loginWithMfa(page, staff);
    await open(page, base);
    await openMenu(page); // UI-1: the menu's other groups are folded
    await menu(page).getByRole("link", { name: "Programs to verify", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${base}/programs$`));
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Programs to verify");
    await expect(page.getByRole("main")).toContainText("No program leads waiting.");
    await axe(page);
    await shots(page, "programs-queue-empty");

    // ruling T44-b: a secondary action on the Finder, opening the lead form on the queue
    await open(page, base);
    await page.getByRole("main").getByRole("link", { name: "Add a program lead" }).click();
    await expect(page).toHaveURL(new RegExp(`${base}/programs#add-lead$`));
    await hydrated(page);
    const form = page.getByRole("region", { name: "Add a program lead" });
    await form.getByLabel("Program name").fill(LEAD);
    await form.getByLabel("Funder (optional)").fill("Texas Office of Small Business (synthetic)");
    await form.getByLabel("Where you found it (https)").fill(FOUND);
    await form.getByLabel("How it was found").selectOption({ label: "A news article" });
    await form.getByLabel("Official page (optional)").fill(OFFICIAL);
    await form.getByLabel("State (optional)").selectOption("TX");
    await form.getByLabel("Kind of program (optional)").selectOption({ label: "State program" });
    await form.getByRole("button", { name: "Add the lead" }).click();
    await expect(status(page)).toHaveText(`Added ${LEAD} to Programs to verify. Next, staff check it against its official page.`);
    await expect(status(page)).toBeFocused();
    const leads = page.getByRole("region", { name: /^Program leads to check/ });
    await expect(leads.getByRole("link", { name: LEAD, exact: true })).toBeVisible();
    await expect(leads).toContainText("found through a news article");
    expect(one<{ status: string }>(`select status from grant_program_candidates where title = '${LEAD}'`).status).toBe("new");
    await axe(page);

    // the menu's count, read again on the next page
    await open(page, `${base}/programs`);
    await expect(menu(page).getByRole("link", { name: "Programs to verify (1 waiting)" })).toBeVisible();
  });

  test("the verification screen shows the seven steps; Open with no sentence is refused in GR039's words and writes nothing; the complete check lands in the queue", async ({ page }) => {
    await loginWithMfa(page, staff);
    await open(page, `${base}/programs`);
    await page.getByRole("region", { name: /^Program leads to check/ }).getByRole("link", { name: LEAD, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${base}/programs/\\d+$`));
    await hydrated(page);
    const candidateId = Number(new URL(page.url()).pathname.split("/").at(-1));
    const main = page.getByRole("main");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(LEAD);
    const steps = main.getByRole("list", { name: "The seven checks" }).getByRole("listitem");
    await expect(steps).toHaveCount(7);
    for (const [i, words] of STEPS.entries()) await expect(steps.nth(i)).toContainText(words, { useInnerText: true });
    await expect(main.getByRole("button", { name: "Save" })).toHaveCount(1); // the screen's one primary action
    await expect(main.getByLabel("Official page (https)")).toHaveValue(OFFICIAL);
    // fix round 1 (M-5): under Step 4's fixed words, where the limits on who may apply go
    await expect(steps.nth(3)).toContainText("Limits on place, size or industry are rules: write them on the grant's requirement review once this check is saved.");
    await axe(page);
    await shots(page, "program-verify-lead");

    await main.getByRole("radio", { name: "Open", exact: true }).check();
    await main.getByLabel("Closes").fill(closes);
    await main.getByLabel("The sentence on who may apply").fill(WHO);
    await main.getByRole("button", { name: "Save" }).click();
    await expect(main.getByRole("alert")).toHaveText(GR039);
    await main.getByRole("alert").scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SHOTS}/program-verify-gr039.png`, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
    expect(one<{ n: number; s: string }>(`select (select count(*)::int from grant_program_verifications where candidate_id = ${candidateId}) as n,
      (select status from grant_program_candidates where id = ${candidateId}) as s`)).toEqual({ n: 0, s: "new" });
    expect(one<{ n: number }>(`select count(*)::int as n from grant_opportunities where title = '${LEAD}'`).n).toBe(0);
    await axe(page);

    await main.getByLabel("The sentence, pasted exactly").fill(OPEN_QUOTE);
    await main.getByLabel("How it pays").selectOption("reimbursement");
    await main.getByRole("group", { name: "Expense types it pays for" }).getByLabel("A website").check();
    await main.getByLabel("Its words on what it pays for (optional)").fill("Funds may pay for a new storefront website (synthetic).");
    await main.getByRole("button", { name: "Save" }).click();
    await expect(page).toHaveURL(new RegExp(`${base}/programs$`));
    await expect(status(page)).toHaveText(`Saved the check of ${LEAD}. It waits for an owner or admin to approve it on Review before the Grant Finder shows it as checked.`);
    await expect(page.getByRole("region", { name: /^Program leads to check/ }).getByRole("link", { name: LEAD, exact: true })).toHaveCount(0);
    const saved = one<{ status: string; opp: number; review: string; set: string; types: string[]; basis: string }>(`
      select c.status, c.opportunity_id as opp, o.review_state as review, v.status_set as set, d.eligible_expense_types as types, d.payment_basis as basis
      from grant_program_candidates c join grant_opportunities o on o.id = c.opportunity_id join grant_program_verifications v on v.candidate_id = c.id
      join grant_program_details d on d.opportunity_id = o.id where c.id = ${candidateId}`);
    programId = saved.opp;
    expect(saved).toMatchObject({ status: "verified", review: "pending", set: "open", types: ["website"], basis: "reimbursement" });
    const notice = `A program is waiting for review: ${LEAD}. Open Review, compare it with its official page, and approve or reject it.`;
    expect([told(ownerEmail, notice), told(adminEmail, notice), told(staffEmail, notice)]).toEqual([1, 1, 0]);
    await axe(page);
  });

  test("the Phase 2 manual form ends on the new grant's verification screen, where staff check it", async ({ page }) => {
    await loginWithMfa(page, staff);
    await open(page, `${base}/new`);
    const form = page.getByRole("main");
    await form.getByLabel("Official page (https)").fill(MANUAL_URL);
    await form.getByLabel("Program name").fill(MANUAL);
    await form.getByLabel("Funder", { exact: true }).fill("Riverside Economic Office (synthetic)");
    await form.getByLabel("Status").selectOption({ label: "Open" });
    await form.getByLabel("Close date").fill(closes);
    await form.getByLabel("The funder's deadline words").fill("Applications are due on the close date (synthetic).");
    await form.getByRole("button", { name: "Add grant" }).click();
    await expect(page).toHaveURL(new RegExp(`${base}/programs/grant/\\d+$`));
    await hydrated(page);
    manualId = Number(new URL(page.url()).pathname.split("/").at(-1));
    await expect(status(page)).toHaveText(`Added ${MANUAL}. Now check it against its official page: follow the steps below, then save.`);
    const main = page.getByRole("main");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(MANUAL);
    await expect(main.getByRole("region", { name: "The program now" })).toContainText("No check of its official page is recorded yet.");
    await expect(main.getByLabel("Official page (https)")).toHaveValue(MANUAL_URL);
    await expect(main.getByLabel("Closes")).toHaveValue(closes);
    await axe(page);
    await shots(page, "program-verify-manual");

    await main.getByRole("radio", { name: "Open", exact: true }).check();
    await main.getByLabel("The sentence, pasted exactly").fill(OPEN_QUOTE);
    await main.getByLabel("The sentence on who may apply").fill(WHO);
    await main.getByRole("button", { name: "Save" }).click();
    await expect(page).toHaveURL(new RegExp(`${base}/programs$`));
    await expect(status(page)).toContainText(`Saved the check of ${MANUAL}.`);
    expect(one<{ n: number }>(`select count(*)::int as n from grant_program_verifications v join grant_program_details d on d.opportunity_id = v.opportunity_id
      where v.opportunity_id = ${manualId} and v.status_set = 'open'`).n).toBe(1);
    // fix round 1 (I-1): one notice per grant: the check takes back "A grant is waiting for review" and says it once
    expect([told(ownerEmail, `A grant is waiting for review: ${MANUAL}.`),
      told(ownerEmail, `A program is waiting for review: ${MANUAL}. Open Review, compare it with its official page, and approve or reject it.`)]).toEqual([0, 1]);
  });

  test("an admin approves on Review beside staff's evidence; the program shows Open in the Finder, a lead never; once flagged, every section shows it", async ({ page }) => {
    // a lead nobody checked yet, and a grant entered by hand with no check, as Phase 2's form left them
    lead2Id = one<{ id: number }>(`insert into grant_program_candidates (owner_agency_id, title, lead_url, lead_source)
      select agency_id, '${LEAD2}', 'https://news.example.org/e2e-programs/export', 'client' from clients where id = ${clientId} returning id`).id;
    superuser(`insert into grant_opportunities (source_key, source_id, owner_agency_id, data_origin, retrieved_from, title, official_url, source_status, close_date, content_hash, review_state, created_by)
      select 'staff', gen_random_uuid()::text, c.agency_id, 'live', 'https://www.example.gov', '${UNCHECKED}', 'https://www.example.gov/e2e-programs/lakeside', 'open', '${closes}', 'e2e-programs', 'pending', u.id
      from clients c, auth.users u where c.id = ${clientId} and u.email = '${staffEmail}'`);
    await loginWithMfa(page, admin);
    await open(page, `${base}/review`);
    const programs = page.getByRole("region", { name: /^Programs waiting for review/ });
    const item = programs.getByRole("listitem").filter({ has: page.getByRole("link", { name: LEAD, exact: true }) });
    // carry 10: what staff recorded, beside Approve and Reject
    await expect(item).toContainText(`Staff's check: Open, on ${dayIn(new Date().toISOString(), TZ)} by ${staffEmail}`);
    await expect(item).toContainText(`“${OPEN_QUOTE}”`);
    await expect(item.getByRole("link", { name: OFFICIAL }).last()).toHaveAttribute("href", OFFICIAL);
    await expect(item).toContainText(`, seen ${dayIn(new Date().toISOString(), TZ)}`);
    await expect(item).toContainText(`Who may apply: “${WHO}”`);
    await expect(item.getByRole("link", { name: "Open its verification screen" })).toHaveAttribute("href", `${base}/programs/grant/${programId}`);
    // carry 9: a grant with no check says where staff record it, with the link; FR-3 (L26): the database refuses its approval (GR039), so
    // Approve is off and says why, and Reject still works
    const grants = page.getByRole("region", { name: /^Grants waiting for review/ });
    const unchecked = grants.getByRole("listitem").filter({ has: page.getByRole("link", { name: UNCHECKED, exact: true }) });
    await expect(unchecked).toContainText("No check of its official page is recorded yet.");
    const approve = unchecked.getByRole("button", { name: "Approve" });
    await expect(approve).toBeDisabled();
    await expect(approve).toHaveAccessibleDescription("Approve opens once staff record a check of its official page.");
    await expect(unchecked.getByRole("button", { name: "Reject" })).toBeEnabled();
    await expect(unchecked.getByRole("link", { name: "Open its verification screen" })).toHaveCount(1);
    // the leads say who checks them and open their verification screen
    const leads = page.getByRole("region", { name: /^Program leads to check/ });
    await expect(leads).toContainText("Any staff member checks each one on Programs to verify");
    await expect(leads.getByRole("link", { name: LEAD2, exact: true })).toHaveAttribute("href", `${base}/programs/${lead2Id}`);
    await axe(page);

    await item.getByLabel("Note").fill("Compared with the official page: open, small businesses (synthetic).");
    await item.getByRole("button", { name: "Approve" }).click();
    await expect(programs.getByRole("status")).toContainText(`Approved ${LEAD}`);

    // ruling T44-a: Open, with its last-verified day; a lead is never in the Finder
    await search(page, "Main Street Storefront");
    await expect(finderRow(page, LEAD).locator("[data-slot=grant-status]")).toHaveText("Open");
    await expect(finderRow(page, LEAD)).toContainText(`last verified ${dayIn(new Date().toISOString(), TZ)}`);
    await axe(page);
    // fix round 1 (M-11): an approved, current program's screen says first what a new check does
    await open(page, `${base}/programs/grant/${programId}`);
    await expect(page.getByRole("region", { name: "The program now" })).toContainText(
      "Saving a new check sends it back to Review: until an owner or admin approves it again, the Grant Finder shows it as Unverified.");
    await search(page, "Harbor Export Voucher");
    await expect(page.getByRole("main")).toContainText("No grant matches");
    await expect(page.getByRole("main").getByRole("link", { name: LEAD2, exact: true })).toHaveCount(0);

    // the monitor flags the approved program; the manual grant still waits: the three program sections each hold an item (carry 10)
    superuser(`select public.grant_program_flag(${programId}, array['status_word'])`);
    await open(page, `${base}/review`);
    await expect(page.getByRole("region", { name: /^Programs waiting for review/ }).getByRole("link", { name: MANUAL, exact: true })).toBeVisible();
    const flagged = page.getByRole("region", { name: /^Programs whose page changed/ });
    await expect(flagged.getByRole("link", { name: LEAD, exact: true })).toBeVisible();
    await expect(flagged).toContainText("its status words changed");
    // Task 48a (M-3): only an Open or Upcoming program shows Unverified (a Closed one stays Closed)
    await expect(flagged).toContainText("An Open or Upcoming one shows as Unverified in the Grant Finder until it is checked again and approved.");
    await expect(flagged.getByRole("link", { name: `Open its verification screen: ${LEAD}` })).toHaveAttribute("href", `${base}/programs/grant/${programId}`);
    await expect(page.getByRole("region", { name: /^Program leads to check/ }).getByRole("link", { name: LEAD2, exact: true })).toBeVisible();
    await axe(page);
    await shots(page, "programs-review");

    // Task 48a (M-3): a waiting program whose page changed says so beside its decision (set here, then cleared, so the approval below stands)
    superuser(`update grant_program_details set flagged_at = now(), flags = '{date_changed}' where opportunity_id = ${manualId}`);
    await open(page, `${base}/review`);
    await expect(page.getByRole("region", { name: /^Programs waiting for review/ }).getByRole("listitem").filter({ has: page.getByRole("link", { name: MANUAL, exact: true }) }))
      .toContainText(`Flagged ${dayIn(new Date().toISOString(), TZ)}: its dates changed`);
    superuser(`update grant_program_details set flagged_at = null, flags = '{}' where opportunity_id = ${manualId}`);
    await open(page, `${base}/review`);

    // carry 11: an approved Open program past its re-check waits for staff's new check, with no Approve again
    const manual = page.getByRole("region", { name: /^Programs waiting for review/ }).getByRole("listitem").filter({ has: page.getByRole("link", { name: MANUAL, exact: true }) });
    await manual.getByLabel("Note").fill("Compared with the official page (synthetic).");
    await manual.getByRole("button", { name: "Approve" }).click();
    await expect(page.getByRole("region", { name: /^Programs waiting for review/ }).getByRole("status")).toContainText(`Approved ${MANUAL}`);
    superuser(`update grant_opportunities set recheck_due = now() - interval '1 day' where id = ${manualId}`);
    await open(page, `${base}/review`);
    const due = page.getByRole("region", { name: /^Re-checks due/ }).getByRole("listitem").filter({ has: page.getByRole("link", { name: MANUAL, exact: true }) });
    await expect(due).toContainText("Waiting for staff to check its official page again.");
    await expect(due.getByRole("link", { name: "Open its verification screen" })).toHaveAttribute("href", `${base}/programs/grant/${manualId}`);
    await expect(due.getByRole("button", { name: "Approve again" })).toHaveCount(0);
    await axe(page);

    // the flagged program shows as Unverified in the Finder
    await search(page, "Main Street Storefront");
    await expect(finderRow(page, LEAD).locator("[data-slot=grant-status]")).toHaveText("Unverified");
  });

  test("staff see the flagged program in the queue with its flag in words, counted, and open its verification screen; no model was called", async ({ page }) => {
    await loginWithMfa(page, staff);
    await open(page, `${base}/programs`);
    const flagged = page.getByRole("region", { name: /^Programs whose page changed/ });
    await expect(flagged.getByRole("link", { name: LEAD, exact: true })).toHaveAttribute("href", `${base}/programs/grant/${programId}`);
    await expect(flagged).toContainText(`Flagged ${dayIn(new Date().toISOString(), TZ)}: its status words changed`);
    await expect(flagged).toContainText("An Open or Upcoming one shows as Unverified in the Grant Finder until it is checked again and approved."); // Task 48a (M-3)
    await expect(menu(page).getByRole("link", { name: "Programs to verify (2 waiting)" })).toBeVisible(); // LEAD2 and the flagged program
    await axe(page);
    await shots(page, "programs-queue");
    await flagged.getByRole("link", { name: LEAD, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${base}/programs/grant/${programId}$`));
    await hydrated(page);
    const now = page.getByRole("region", { name: "The program now" });
    await expect(now).toContainText("Needs a new check: its page was flagged as changed on"); // FR-3 (L23): its one lead line
    await expect(now).toContainText("its status words changed");
    await expect(now.locator("[data-slot=grant-status]")).toHaveText("Unverified");
    await axe(page);
    await shots(page, "program-verify-flagged");
    expect(claude.requests).toHaveLength(0); // spec §12.4: no model reads the page
  });
});
