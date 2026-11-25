import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { TERMS } from "@/lib/grants/ops/words";
import { addDays, localDate, wallClockToIso } from "@/lib/time";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa, script } from "./helpers";
import { addMemberToAgency, deleteUserByEmail, enrollTotp, superuser } from "./users";

// Grant platform Phase 5 Task 12 (spec §4.4, §8, §10): the agency board, its Deadlines tab and My grant work, on the operations fixture
// `npm run seed:grants-ops` writes into the demo's funding client (run here first, so each run starts afresh), plus one more test-data
// grant this spec writes with a deadline 20 days out (5:00 PM New York) and an application on it in the same workspace. The admin of this
// spec chooses themselves as its lead and plans its dates on the application page (spec §9.1, §9.2); the board, Deadlines and My grant
// work then show the results. A second staff member, assigned to the client account but to no workspace, sees an empty board (spec §8).
// Screenshots go to the ledger's screens folder (git-ignored, never staged).
const adminEmail = "e2e-grant-board-admin@example.com";
const staffEmail = "e2e-grant-board-staff@example.com";
const COMPANY = "Juniper Bakery Ops (synthetic test data)";
const SOON_ID = "fixture-board-20";
const SOON = "TEST DATA: Board Window Grant (synthetic)";
const JOURNEY = "TEST DATA: Neighborhood Food Business Grant (synthetic)";
const SHOTS = ".superpowers/sdd/2026-11-16-grant-operations-phase-5/screens";
const NY = "America/New_York";
let admin: Credentials;
let staff: Credentials;
let clientId = 0;
let soonAppId = 0;

const open = async (page: Page, path: string) => {
  await page.goto(`/clients/${clientId}/grants/${path}`);
  await hydrated(page);
};
const column = (page: Page, title: string) => page.getByRole("region", { name: title, exact: true });
const card = (page: Page, title: string) => page.getByRole("listitem", { name: title, exact: true });

async function shots(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  const style = "nextjs-portal { display: none !important; }";
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style });
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${SHOTS}/${name}-phone.png`, fullPage: true, animations: "disabled", style });
  if (size) await page.setViewportSize(size);
}

test.describe.serial("grant board, deadlines and my grant work", () => {
  test.beforeAll(async () => {
    script("seed-grants-ops"); // drops the previous run's company, so its application on this spec's grant goes with it
    superuser(`delete from public.grant_opportunities where source_key = 'grants_gov' and source_id = '${SOON_ID}'`);
    const closeAt = wallClockToIso(`${addDays(localDate(new Date(), NY), 20)}T17:00`, NY)!;
    const record = {
      source_key: "grants_gov", source_id: SOON_ID, record_type: "opportunity", data_origin: "fixture", retrieved_from: "tests/e2e/grants-ops-board.spec.ts",
      title: SOON, funder_name: "Department of Synthetic Commerce (test data)", official_url: `https://example.org/test-data/grants/${SOON_ID}`,
      description: "Written by the board spec. Not a real funding opportunity.", instruments: ["grant"], source_status: "posted", applicant_codes: ["22", "23"],
      close_at: closeAt, close_date: localDate(new Date(closeAt), NY), close_tz: NY, close_time_basis: "stated", attachments: [], detail: true,
    };
    superuser(`do $seed$ begin
      perform set_config('app.grants_seed', 'on', true);
      perform public.grant_opportunity_upsert('${JSON.stringify(record).replaceAll("'", "''")}'::jsonb);
    end $seed$;`);
    const [found] = localQuery<{ agency: number; client: number; ws: number; grant: number; owner: string }>(`
      select c.agency_id as agency, c.id as client, w.id as ws,
        (select o.id from grant_opportunities o where o.source_key = 'grants_gov' and o.source_id = '${SOON_ID}') as grant,
        (select m.user_id from agency_members m where m.agency_id = c.agency_id and m.role = 'owner' order by m.created_at limit 1) as owner
      from clients c join agencies g on g.id = c.agency_id join companies k on k.client_id = c.id join grant_workspaces w on w.company_id = k.id
      where g.is_demo and c.name = 'Trifecta Funding (Demo)' and k.name = '${COMPANY}'`);
    clientId = found!.client;
    soonAppId = localQuery<{ id: number }>(`insert into grant_applications (client_id, workspace_id, opportunity_id, stage, created_by)
      values (${clientId}, ${found!.ws}, ${found!.grant}, 'eligibility_review', '${found!.owner}') returning id`)[0]!.id;
    const made = await addMemberToAgency(adminEmail, found!.agency, "admin");
    admin = { ...made, totpSecret: await enrollTotp(made.email, made.password) };
    // assigned to the client account, but to no grant workspace
    const made2 = await addMemberToAgency(staffEmail, found!.agency, "staff", [clientId]);
    staff = { ...made2, totpSecret: await enrollTotp(made2.email, made2.password) };
  });
  test.afterAll(async () => {
    // the milestones' CRM tasks first: the milestones go with the application, their tasks would stay (review M10)
    superuser(`delete from public.tasks t using public.grant_milestones m where m.application_id = ${soonAppId} and t.client_id = m.client_id and t.id = m.task_id`);
    superuser(`delete from public.grant_applications where id = ${soonAppId}`);
    superuser(`delete from public.grant_opportunities where source_key = 'grants_gov' and source_id = '${SOON_ID}'`);
    for (const email of [staffEmail, adminEmail]) await deleteUserByEmail(email);
  });

  test("the board shows each application in its column; the lead and deadline filters narrow it", async ({ page }) => {
    test.setTimeout(240_000);
    await loginWithMfa(page, admin);
    // flows 9.1 and 9.2 on the application page: the lead, then the four planned dates
    await open(page, `applications/${soonAppId}`);
    const team = page.getByRole("region", { name: "Team and dates", exact: true });
    await team.getByLabel("Lead", { exact: true }).selectOption({ label: adminEmail });
    await team.getByRole("button", { name: "Choose lead" }).click();
    await expect(team.getByRole("status")).toHaveText("Saved. The new lead is told.");
    await team.getByRole("button", { name: "Plan the dates" }).click();
    await expect(team.getByRole("status")).toHaveText("Planned 4 dates.");

    await open(page, "board");
    await expect(page.getByRole("heading", { level: 1, name: "Applications" })).toBeVisible();
    const nav = page.getByRole("navigation", { name: "Main" });
    for (const name of ["Applications", "My grant work", "Review"]) await expect(nav.getByRole("link", { name, exact: true })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Applications", exact: true })).toHaveAttribute("aria-current", "page");

    const finding = column(page, "Finding and checking");
    await expect(finding.getByRole("button", { name: "Finding and checking" })).toHaveAccessibleDescription(TERMS.column_finding);
    const journey = finding.getByRole("listitem", { name: JOURNEY, exact: true });
    await expect(journey).toContainText("Test data");
    await expect(journey).toContainText(COMPANY);
    await expect(journey).toContainText("time not stated");
    await expect(journey).toContainText("No lead");
    const soon = finding.getByRole("listitem", { name: SOON, exact: true });
    await expect(soon).toContainText("Test data");
    await expect(soon).toContainText(adminEmail);
    await expect(soon).toContainText(/5:00 PM ET/);
    await expect(soon).toContainText(/Next.*Client documents due, .* ET/);
    await expect(soon).toContainText("No required items yet");
    await expect(soon.getByRole("link", { name: SOON })).toHaveAttribute("href", `/clients/${clientId}/grants/applications/${soonAppId}`);
    await expect(column(page, "Client review")).toContainText("TEST DATA"); // the platform-track application of the fixture
    await expect(page.getByRole("button", { name: "deadline", exact: true })).toHaveAccessibleDescription(TERMS.deadline);
    await axe(page);
    await shots(page, "ops-board");

    // the lead filter: only the applications this admin leads
    const filters = page.getByRole("form", { name: "Filter the board" });
    await filters.getByLabel("Lead").selectOption({ label: adminEmail });
    await expect(page).toHaveURL(/lead=/);
    await expect(card(page, JOURNEY)).toHaveCount(0);
    await expect(card(page, SOON)).toBeVisible();
    await filters.getByLabel("Lead").selectOption({ label: "No lead" });
    await expect(card(page, SOON)).toHaveCount(0);
    await expect(card(page, JOURNEY)).toBeVisible();
    await filters.getByRole("button", { name: "Clear filters" }).click();
    await expect(card(page, SOON)).toBeVisible();
    await expect(card(page, JOURNEY)).toBeVisible();

    // Show withdrawn adds the Withdrawn column, which is hidden otherwise (stage 2, T12 M8)
    await expect(column(page, "Withdrawn")).toHaveCount(0);
    await filters.getByLabel("Show withdrawn").check();
    await expect(page).toHaveURL(/withdrawn=on/);
    await expect(column(page, "Withdrawn")).toBeVisible();
    await expect(column(page, "Withdrawn").getByRole("button", { name: "Withdrawn" })).toHaveAccessibleDescription(TERMS.column_withdrawn);
    await expect(card(page, SOON)).toBeVisible();
    await filters.getByRole("button", { name: "Clear filters" }).click();
    await expect(column(page, "Withdrawn")).toHaveCount(0);

    // the deadline filter: 20 days out is not within 7 days, and is within 30
    await filters.getByLabel("Funder's deadline").selectOption({ label: "Within 7 days" });
    await expect(page).toHaveURL(/within=7/);
    await expect(card(page, SOON)).toHaveCount(0);
    await expect(card(page, JOURNEY)).toHaveCount(0);
    await filters.getByLabel("Funder's deadline").selectOption({ label: "Within 30 days" });
    await expect(page).toHaveURL(/within=30/);
    await expect(card(page, SOON)).toBeVisible();
    await expect(card(page, JOURNEY)).toHaveCount(0); // 2029
    await axe(page);
  });

  test("Deadlines lists the funder's deadline and the planned milestones by week", async ({ page }) => {
    await loginWithMfa(page, admin);
    await open(page, "board/deadlines");
    await expect(page.getByRole("heading", { level: 1, name: "Deadlines" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Application views" }).getByRole("link", { name: "Deadlines" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("button", { name: "milestones", exact: true })).toHaveAccessibleDescription(TERMS.milestone);
    // the plan's four dates (days 6, 13, 16 and 18 from today), then the deadline on day 20: at least two weeks, in date order
    expect(await page.getByRole("list", { name: /^Week of [A-Z][a-z]{2} \d{1,2}, \d{4}$/ }).count()).toBeGreaterThanOrEqual(2);
    const ours = page.getByRole("listitem").filter({ hasText: SOON });
    await expect(ours).toHaveCount(5);
    await expect(ours.first()).toContainText(/Client documents due.*5:00 PM ET/);
    await expect(ours.nth(1)).toContainText("Internal review done");
    await expect(ours.nth(2)).toContainText("Client approval received");
    await expect(ours.nth(3)).toContainText("Submit by");
    await expect(ours.nth(4)).toContainText(/Funder's deadline.*5:00 PM ET/);
    for (let i = 0; i < 4; i += 1) await expect(ours.nth(i)).toContainText(adminEmail);
    await expect(ours.filter({ hasNotText: "Test data" })).toHaveCount(0);
    await axe(page);
    await shots(page, "ops-deadlines");
  });

  test("My grant work shows the admin's tasks and the application they lead; the one at client review waits on no one here", async ({ page }) => {
    await loginWithMfa(page, admin);
    await open(page, "my-work");
    await expect(page.getByRole("heading", { level: 1, name: "My grant work" })).toBeVisible();
    const tasks = page.getByRole("list", { name: "My milestone tasks" });
    await expect(tasks.getByRole("listitem")).toHaveCount(4);
    await expect(tasks.getByRole("listitem").first()).toContainText(/Client documents due.*Due .* 5:00 PM ET/);
    await expect(tasks.getByRole("listitem").filter({ hasNotText: SOON })).toHaveCount(0);
    await expect(page.getByRole("list", { name: "Applications I lead" })).toContainText(SOON);
    // stage 2 (T11 M9): the platform-track application's version is approved inside the agency, so no approval waits on the admin
    await expect(page.getByRole("list", { name: "Approvals waiting on me" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "lead", exact: true })).toHaveAccessibleDescription(TERMS.lead);
    await axe(page);
    await shots(page, "ops-my-work");

    // Mark done ticks the CRM task, and the list keeps the rest
    await tasks.getByRole("button", { name: "Mark done: Client documents due" }).click();
    await expect(tasks.getByRole("listitem")).toHaveCount(3);
    await expect(tasks.getByRole("listitem").first()).toContainText("Internal review done");
    await axe(page);
  });

  test("staff assigned to no workspace see an empty board, no dates and no work; the menu has the two pages", async ({ page }) => {
    await loginWithMfa(page, staff);
    await open(page, "board");
    await expect(page.getByText("No applications yet", { exact: true })).toBeVisible();
    await expect(page.getByText("Start one from the Grant Finder.", { exact: true })).toBeVisible();
    await expect(page.getByText(COMPANY)).toHaveCount(0);
    const nav = page.getByRole("navigation", { name: "Main" });
    for (const name of ["Applications", "My grant work"]) await expect(nav.getByRole("link", { name, exact: true })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Review", exact: true })).toHaveCount(0);
    await axe(page);
    await open(page, "board/deadlines");
    await expect(page.getByText("No dates planned", { exact: true })).toBeVisible();
    await expect(page.getByText(SOON)).toHaveCount(0);
    await axe(page);
    await open(page, "my-work");
    await expect(page.getByText("Nothing waiting on you", { exact: true })).toBeVisible();
    await axe(page);
  });
});
