import { expect, test } from "@playwright/test";
import { axe, hydrated, loginWithMfa } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp, superuser, superuserRows } from "./users";

// Task AIO-1 Part A (B3, B4): an owner opens the client's Settings, AI and presses "Turn AI off": the page says AI is off with who and when,
// and every member who reaches the client sees "AI off" above its pages (staff included, who cannot open the page). AI activity lists what
// ran, newest first, filtered by what and by result, with this month's total, and never a prompt or an answer. One press turns it back on.
const ownerEmail = "e2e-ai-switch-owner@example.com";
const staffEmail = "e2e-ai-switch-staff@example.com";
const CLIENT = "E2E AI Switch";
let clientId: number;
let owner: Awaited<ReturnType<typeof signedUp>>;
let staff: Awaited<ReturnType<typeof signedUp>>;

test.describe.serial("Settings, AI", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT);
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "hvac");
    staff = await signedUp(staffEmail, { role: "staff", clientIds: [clientId] });
    // the ledger as the doors write it: three calls this month (the newest a refusal) and the month's use, which the ledger's sums agree with
    superuser(`insert into public.ai_runs (client_id, door, model, started_at, month, finished_at, status, input_tokens, output_tokens, cost_microcents, error_code)
      select ${clientId}, v.door, 'claude-haiku-5-5', now() - v.ago, private.usage_month(${clientId}), now() - v.ago + interval '2 seconds', v.status, v.i, v.o, v.cost, v.code
      from (values ('call_summary', interval '3 hours', 'ok', 900, 60, 1200000::bigint, null), ('suggest', interval '2 hours', 'ok', 400, 30, 500000::bigint, null),
                   ('autopilot', interval '1 hour', 'refused', 300, 5, 300000::bigint, 'AI_REFUSED')) v (door, ago, status, i, o, cost, code)`);
    superuser(`insert into public.ai_usage (client_id, month, cost_microcents, calls) values (${clientId}, private.usage_month(${clientId}), 2000000, 3)`);
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(ownerEmail);
    await deleteUserByEmail(staffEmail);
  });

  test("the owner turns AI off with one press; the client says AI off; AI activity lists the runs with the month's total; back on", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/settings/ai`);
    await hydrated(page);
    await expect(page.getByRole("heading", { name: "AI is on" })).toBeVisible();
    await expect(page.getByTestId("ai-off-notice")).toHaveCount(0);
    // AI activity: newest first, the month's total, no prompt or answer column
    const table = page.getByRole("table", { name: /AI activity/ });
    await expect(table.getByRole("row")).toHaveCount(4);
    await expect(table.getByRole("row").nth(1)).toContainText("Auto-pilot");
    await expect(table.getByRole("row").nth(1)).toContainText("Refused");
    await expect(table.getByRole("row").nth(3)).toContainText("Call summary");
    await expect(page.getByTestId("ai-month")).toHaveText("This month: 3 calls, $0.02.");
    await expect(table.getByRole("columnheader")).toHaveText(["When", "What", "Result", "Tokens in", "Tokens out", "Cost"]);
    await axe(page);
    // the filters
    await page.getByLabel("What", { exact: true }).selectOption("suggest");
    await page.getByRole("button", { name: "Show" }).click();
    await expect(page).toHaveURL(/door=suggest/);
    await expect(table.getByRole("row")).toHaveCount(2);
    await expect(table.getByRole("row").nth(1)).toContainText("Suggested reply");
    await page.getByLabel("What", { exact: true }).selectOption("");
    await page.getByLabel("Result", { exact: true }).selectOption("timeout");
    await page.getByRole("button", { name: "Show" }).click();
    await expect(page.getByText("Nothing AI ran matches these choices.")).toBeVisible();

    // one press: AI off, with who and when; every page of the client says so
    await page.getByRole("button", { name: "Turn AI off" }).click();
    await expect(page.getByRole("status").filter({ hasText: "AI is off. No AI runs for this client until it is turned back on." })).toBeVisible();
    await expect(page.getByRole("heading", { name: "AI is off" })).toBeVisible();
    await expect(page.getByText(new RegExp(`Turned off .* by ${ownerEmail}\\.`))).toBeVisible();
    await expect(page.getByTestId("ai-off-notice")).toContainText("AI off.");
    await page.goto(`/clients/${clientId}/contacts`);
    await expect(page.getByTestId("ai-off-notice")).toBeVisible();
    await axe(page);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "the notice does not scroll sideways at 390 px").toBe(true);
    await page.setViewportSize({ width: 1440, height: 900 });
    expect(superuserRows(`select actor_user_id is not null as who from public.audit_log where client_id = ${clientId} and action = 'ai.turned_off'`)).toEqual([{ who: true }]);
  });

  test("staff see AI off on the client but cannot open Settings, AI", async ({ page }) => {
    await loginWithMfa(page, staff);
    await page.goto(`/clients/${clientId}/contacts`);
    await expect(page.getByTestId("ai-off-notice")).toContainText("in Settings, AI.");
    await expect(page.getByTestId("ai-off-notice").getByRole("link")).toHaveCount(0);
    const settings = await page.goto(`/clients/${clientId}/settings/ai`);
    expect(settings?.status()).toBe(404);
  });

  test("the owner turns AI back on with one press", async ({ page }) => {
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/settings/ai`);
    await hydrated(page);
    await page.getByRole("button", { name: "Turn AI back on" }).click();
    await expect(page.getByRole("status").filter({ hasText: "AI is back on." })).toBeVisible();
    await expect(page.getByRole("heading", { name: "AI is on" })).toBeVisible();
    await expect(page.getByTestId("ai-off-notice")).toHaveCount(0);
    expect(superuserRows(`select action from public.audit_log where client_id = ${clientId} and action like 'ai.turned_%' order by id`)).toEqual([{ action: "ai.turned_off" }, { action: "ai.turned_on" }]);
  });

  // AIO-1 fix round 1, item 12: one switch per AI job, each with its sentence; one job off leaves the others on; each flip audited
  test("the owner turns one AI job off and back on; the other jobs stay on; each flip is audited", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/settings/ai`);
    await hydrated(page);
    const jobs = page.getByRole("region", { name: "AI jobs" });
    // the jobs every client has (an hvac client: no statement reading, audit, outreach or demo line), and Settings, AI replies' two switches
    // as they are there: Auto-pilot and the suggestion when a text comes in, each off until turned on
    await expect(jobs.getByRole("switch")).toHaveCount(7);
    await expect(jobs.getByRole("switch", { name: "Auto-pilot" })).not.toBeChecked();
    await expect(jobs.getByRole("switch", { name: "Suggest a reply when a text comes in" })).not.toBeChecked();
    await expect(jobs.getByText("Writes a three-line summary of each recorded call and voicemail for the team.")).toBeVisible();
    await jobs.getByRole("switch", { name: "Call summaries" }).click();
    await expect(jobs.getByRole("status")).toHaveText("Call summaries is off.");
    await page.reload();
    await hydrated(page);
    await expect(jobs.getByRole("switch", { name: "Call summaries" })).not.toBeChecked();
    for (const other of ["Suggested replies", "Receptionist", "Workflow AI steps", "Review replies"]) await expect(jobs.getByRole("switch", { name: other })).toBeChecked();
    expect(superuserRows(`select job from public.client_ai_jobs_off where client_id = ${clientId}`)).toEqual([{ job: "call_summary" }]);
    await axe(page);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "the jobs do not scroll sideways at 390 px").toBe(true);
    await page.setViewportSize({ width: 1440, height: 900 });
    await jobs.getByRole("switch", { name: "Call summaries" }).click();
    await expect(jobs.getByRole("status")).toHaveText("Call summaries is on.");
    expect(superuserRows(`select job from public.client_ai_jobs_off where client_id = ${clientId}`)).toEqual([]);
    expect(superuserRows(`select action, after ->> 'job' as job from public.audit_log where client_id = ${clientId} and action like 'ai.job_%' order by id`)).toEqual([
      { action: "ai.job_turned_off", job: "call_summary" },
      { action: "ai.job_turned_on", job: "call_summary" },
    ]);
  });
});
