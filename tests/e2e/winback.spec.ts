import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp, putOnPlan } from "./users";

// Task R6a-8 (lead engine spec rev 8 "Win-back audiences"; EN426 Q9; EN428 C17): the Win-back screen in a client account. This spec's own
// owner and a staff member assigned only to a second client join the suite's agency. The first client is on a plan (the campaigns module);
// its customers, all made here with the superuser: Ana (a completed visit 19 months ago, email marketing consent), Ben (19 months, an
// address but no consent), Cy (19 months, no address) and Dee (17 months, consent). The owner picks "No visit in 18 months" and sees 3 match,
// 1 can be emailed and 2 are the call list, at 1440 and 390 px with axe; the second client (no plan) shows no Win-back; staff of the second
// client get a 404 at the first client's Win-back.
const ownerEmail = "e2e-winback-owner@example.com";
const otherEmail = "e2e-winback-other@example.com";
const CLIENT = "E2E Winback Heating";
const OTHER = "E2E Winback Other";
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/r6a-8"; // the ledger's design record: never staged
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
        insert into public.contacts (client_id, first_name, last_name, email)
        values (${clientId}, 'Ana', 'Winback', 'ana.winback@example.test'), (${clientId}, 'Ben', 'Winback', 'ben.winback@example.test'),
               (${clientId}, 'Cy', 'Winback', null), (${clientId}, 'Dee', 'Winback', 'dee.winback@example.test')
        returning id, first_name
      ), visits as (
        insert into public.appointments (client_id, contact_id, title, starts_at, ends_at, status)
        select ${clientId}, k.id, 'Furnace tune-up', v.at, v.at + interval '1 hour', 'completed'
        from k cross join lateral (select now() - case k.first_name when 'Dee' then interval '17 months' else interval '19 months' end as at) v
        returning id
      )
      insert into public.consents (client_id, contact_id, channel, purpose, status, source)
      select ${clientId}, k.id, 'email', 'marketing', 'granted', 'import' from k where k.first_name in ('Ana', 'Dee')
      returning id`);
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteClientsNamed(OTHER);
    for (const email of [otherEmail, ownerEmail]) await deleteUserByEmail(email);
  });

  test("the owner picks \"No visit in 18 months\" and sees how many match, can be emailed and are the call list", async ({ page }) => {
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
        /^No visit in 18 months/, /^Open estimate older than 30 days with no reply/, /^Lost more than 90 days ago/, /^No reply in 90 days/,
      ]);
      await audiences.getByRole("link", { name: /^No visit in 18 months/ }).click();
      await expect(page).toHaveURL(/\/win-back\?audience=no_visit$/);
      await hydrated(page);
      await expect(audiences.getByRole("link", { name: /^No visit in 18 months/ })).toHaveAttribute("aria-current", "true");
      const split = page.getByRole("region", { name: "Who it reaches" });
      await expect(split).toContainText("3 match. 1 can be emailed. 2 have no email permission (call list).");
      await expect(split.getByRole("definition")).toHaveText(["3", "1", "2"]);
      await expect(split.getByRole("term")).toHaveText(["Match", "Can be emailed", "Call list"]);
      await expect(page.locator("html")).toHaveJSProperty("scrollWidth", width); // nothing scrolls sideways
      await axe(page);
      await shot(page, `winback-${width}`);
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
    await expect(page.getByText("This page could not be found.")).toBeVisible();
    await expect(page.getByText("can be emailed")).toHaveCount(0);
  });
});
