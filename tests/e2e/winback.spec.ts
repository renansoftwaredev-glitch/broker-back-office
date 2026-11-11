import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { winbackJobs } from "./review-fixtures";
import { createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp, putOnPlan } from "./users";

// Task R6a-8 (lead engine spec rev 8 "Win-back audiences"; EN426 Q9; EN428 C17; fix round 1, EN455): the Win-back screen in a client
// account. This spec's own owner and a staff member assigned only to a second client join the suite's agency. The first client is on a plan
// (the campaigns module); its customers, all made here with the superuser, each with a completed visit 19 months ago: Ana (email marketing
// consent), Ben (an address and a phone, no consent), Bo (a phone only), Cy (no address, no phone) and Eve (consent, but a visit booked next
// week), and Dee (17 months, consent). The owner picks "No visit in 18 months" and sees 4 match, 1 can be emailed, 2 can be called and 1 can't
// be reached, at 1440 and 390 px with axe; when the count fails the screen says so (M2). The second client (no plan) shows no Win-back; staff
// of the second client get a 404 at the first client's Win-back. Task R6b-4 (EN428 C17): the owner starts the win-back, and only the one
// emailable customer (Ana) is enrolled, in one bulk start.
const ownerEmail = "e2e-winback-owner@example.com";
const otherEmail = "e2e-winback-other@example.com";
const CLIENT = "E2E Winback Heating";
const OTHER = "E2E Winback Other";
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/r6a-8"; // the ledger's design record: never staged
const PREVIEW = "public.winback_preview(bigint, jsonb)";
const START_SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/r6b-4"; // Task R6b-4's Start; never staged
// a statement that returns no rows (a grant), as the superuser: localQuery reads rows as JSON
const localStatement = (sql: string) =>
  execFileSync(process.execPath, ["node_modules/supabase/dist/supabase.js", "db", "query", "--local", "--agent", "no", sql], { encoding: "utf8", stdio: "pipe" });
let owner: Credentials;
let other: Credentials;
let clientId = 0;
let otherId = 0;

async function member(email: string, options: Parameters<typeof createMember>[1]): Promise<Credentials> {
  const made = await createMember(email, options);
  return { email, password: made.password, totpSecret: await enrollTotp(email, made.password) };
}

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}

test.describe.serial("win-back", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    await deleteClientsNamed(OTHER);
    owner = await member(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "hvac");
    await putOnPlan(clientId, { plan_key: "starter" }); // every plan holds the campaigns module
    otherId = await createPackClient(owner, OTHER, "hvac");
    other = await member(otherEmail, { role: "staff", clientIds: [otherId] });
    localQuery(`
      with k as (
        insert into public.contacts (client_id, first_name, last_name, email, phone)
        values (${clientId}, 'Ana', 'Winback', 'ana.winback@example.test', null), (${clientId}, 'Ben', 'Winback', 'ben.winback@example.test', '+15555550121'),
               (${clientId}, 'Bo', 'Winback', null, '+15555550122'), (${clientId}, 'Cy', 'Winback', null, null),
               (${clientId}, 'Dee', 'Winback', 'dee.winback@example.test', null), (${clientId}, 'Eve', 'Winback', 'eve.winback@example.test', '+15555550123')
        returning id, first_name
      ), visits as (
        insert into public.appointments (client_id, contact_id, title, starts_at, ends_at, status)
        select ${clientId}, k.id, 'Furnace tune-up', v.at, v.at + interval '1 hour', v.status
        from k cross join lateral (values (now() - case k.first_name when 'Dee' then interval '17 months' else interval '19 months' end, 'completed'),
                                          (case when k.first_name = 'Eve' then now() + interval '7 days' end, 'booked')) v (at, status)
        where v.at is not null
        returning id
      )
      insert into public.consents (client_id, contact_id, channel, purpose, status, source)
      select ${clientId}, k.id, 'email', 'marketing', 'granted', 'import' from k where k.first_name in ('Ana', 'Dee', 'Eve')
      returning id`);
  });
  test.afterAll(async () => {
    localStatement(`grant execute on function ${PREVIEW} to authenticated`); // in case the failed-count test stopped half-way
    await deleteClientsNamed(CLIENT);
    await deleteClientsNamed(OTHER);
    for (const email of [otherEmail, ownerEmail]) await deleteUserByEmail(email);
  });

  test("the owner picks \"No visit in 18 months\" and sees who can be emailed, who can be called and who neither", async ({ page }) => {
    await loginWithMfa(page, owner);
    for (const [width, height] of [[1440, 900], [390, 844]] as const) {
      await page.setViewportSize({ width, height });
      await page.goto(`/clients/${clientId}/win-back`);
      await hydrated(page);
      await expect(page.getByRole("heading", { level: 1, name: "Win-back" })).toBeVisible();
      if (width === 1440) await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Win-back" })).toHaveAttribute("aria-current", "page");
      await expect(page.getByText("Pick an audience to see how many customers it reaches.")).toBeVisible();
      await axe(page);
      const audiences = page.getByRole("list", { name: "Audiences" });
      await expect(audiences.getByRole("link")).toHaveText([
        /^No visit in 18 months/, /^Open deal older than 30 days with no reply/, /^Lost more than 90 days ago/, /^No reply in 90 days/,
      ]);
      await audiences.getByRole("link", { name: /^No visit in 18 months/ }).click();
      await expect(page).toHaveURL(/\/win-back\?audience=no_visit$/);
      await hydrated(page);
      await expect(audiences.getByRole("link", { name: /^No visit in 18 months/ })).toHaveAttribute("aria-current", "true");
      const split = page.getByRole("region", { name: "Who it reaches" });
      await expect(split).toContainText("4 match. 1 can be emailed. 2 can be called (call list). 1 can't be reached by email or phone.");
      await expect(split.getByRole("term")).toHaveText(["Match", "Can be emailed", "Call list", "Can't reach"]);
      await expect(split.getByRole("definition")).toHaveText(["4", "1", "2", "1"]);
      await expect(page.locator("html")).toHaveJSProperty("scrollWidth", width); // nothing scrolls sideways
      await axe(page);
      await shot(page, `winback-${width}`);
    }
  });

  test("when the count fails, the screen says so and nothing else breaks (M2)", async ({ page }) => {
    await loginWithMfa(page, owner);
    localStatement(`revoke execute on function ${PREVIEW} from authenticated`);
    try {
      await page.goto(`/clients/${clientId}/win-back?audience=no_visit`);
      await hydrated(page);
      const alert = page.getByRole("alert").filter({ hasText: "We couldn't count this audience." });
      await expect(alert).toContainText("Try again in a moment.");
      await expect(page.getByRole("list", { name: "Audiences" }).getByRole("link")).toHaveCount(4);
      await expect(page.getByRole("region", { name: "Who it reaches" })).toHaveCount(0);
      await axe(page);
      await shot(page, "winback-failed-1440");
    } finally {
      localStatement(`grant execute on function ${PREVIEW} to authenticated`);
    }
  });

  test("a client without the campaigns module shows no Win-back; staff of another client get a 404", async ({ page }) => {
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${otherId}/win-back`);
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 1, name: "Not in your plan" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Win-back" })).toHaveCount(0);

    await page.context().clearCookies();
    await loginWithMfa(page, other);
    const response = await page.goto(`/clients/${clientId}/win-back?audience=no_visit`);
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1, name: "We could not find that page" })).toBeVisible();
    await expect(page.getByText("can be emailed")).toHaveCount(0);
  });

  test("Start win-back enrols the customers who can be emailed, after a question that says how many (EN428 C17)", async ({ page }) => {
    await page.context().clearCookies();
    await loginWithMfa(page, owner);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/clients/${clientId}/win-back?audience=no_visit`);
    await hydrated(page);
    await expect(page.getByRole("region", { name: "Who it reaches" })).toContainText("1 can be emailed.");
    for (const [width, height] of [[390, 844], [1440, 900]] as const) {
      await page.setViewportSize({ width, height });
      await expect(page.getByRole("button", { name: "Start win-back" })).toBeEnabled();
      await expect(page.locator("html")).toHaveJSProperty("scrollWidth", width);
      await axe(page);
      await page.screenshot({ path: `${START_SHOTS}/winback-start-${width}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
    }
    await page.getByRole("button", { name: "Start win-back" }).click();
    const dialog = page.getByRole("dialog", { name: "Start the win-back for 1 customer?" });
    await expect(dialog).toContainText("It emails only the customers who said yes to marketing email");
    await axe(page);
    await dialog.getByRole("button", { name: "Start" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Started for 1 customer." })).toBeVisible();
    await expect(page.getByRole("link", { name: "Open the workflow" })).toHaveAttribute("href", new RegExp(`^/clients/${clientId}/workflows/[0-9]+$`));
    await expect(page.getByRole("button", { name: "Start win-back" })).toBeDisabled();
    expect(winbackJobs(clientId)).toEqual([{ total: 1, selection_label: "Win-back" }]);
    await page.screenshot({ path: `${START_SHOTS}/winback-started-1440.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
    // fix round 1 (EN467, B2): while it runs, the screen says so from its first draw, and Start stays off
    // merge gate (EN469, N1): the day in the client's own zone
    const { timezone } = localQuery<{ timezone: string }>(`select timezone from public.clients where id = ${Number(clientId)}`)[0]!;
    const day = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: timezone }).format(new Date());
    await page.reload();
    await hydrated(page);
    await expect(page.getByRole("status").filter({ hasText: `Already running: started ${day} for 1 customer. Another can start when it finishes.` })).toBeVisible();
    await expect(page.getByRole("button", { name: "Start win-back" })).toBeDisabled();
    expect(winbackJobs(clientId)).toHaveLength(1);
  });
});
