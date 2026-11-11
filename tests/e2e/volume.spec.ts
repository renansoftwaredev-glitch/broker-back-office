import { expect, test } from "@playwright/test";
import { hydrated, localQuery, loginWithMfa, owner } from "./helpers";
import { createPackClient, deleteClientsNamed } from "./users";

// Task QF-4 (QA-2 SC1, SC3, SC4, SC9): Deals and Contacts at volume. One HVAC client with 600 deals in its first pipeline (past the old 500
// limit, spread over its open stages) and 120 contacts made one minute apart.
const CLIENT = "E2E Volume";
const DEALS = 600;
let clientId = 0;
let pipelineId = 0;

type Stage = { id: number; name: string; deals: number; value_cents: number };
const money = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });

test.describe.serial("Deals and Contacts at volume", () => {
  test.beforeAll(async () => {
    test.setTimeout(120_000);
    await deleteClientsNamed(CLIENT);
    clientId = await createPackClient(owner(), CLIENT, "hvac");
    pipelineId = localQuery<{ id: number }>(`select id from public.pipelines where client_id = ${clientId} order by position, id limit 1`)[0]!.id;
    localQuery(`
      with open as (select id, pipeline_id, row_number() over (order by position, id) - 1 as n, count(*) over () as stages
                    from public.pipeline_stages where client_id = ${clientId} and pipeline_id = ${pipelineId} and kind = 'open')
      insert into public.opportunities (client_id, pipeline_id, stage_id, name, value_cents)
      select ${clientId}, o.pipeline_id, o.id, 'Volume deal ' || g, g * 100
      from generate_series(1, ${DEALS}) g join open o on o.n = g % o.stages
      order by g -- ids in the order of the names: deal 600 is the newest
      returning 1 as done`);
    localQuery(`
      insert into public.contacts (client_id, first_name, last_name, created_at)
      select ${clientId}, 'Volume', 'Contact ' || lpad(g::text, 3, '0'), now() - (121 - g) * interval '1 minute' from generate_series(1, 120) g
      order by g desc -- ids against the dates: the list orders by the date, not the id
      returning 1 as done`);
    localQuery(`update public.contacts set tags = '{vip}' where client_id = ${clientId} and last_name in ('Contact 001', 'Contact 120') returning 1 as done`);
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
  });

  // SC1: every column's count and value cover every deal of the pipeline, each column shows its newest 20 with Show more, and the line about
  // the newest 500 is gone
  test("SC1: the board's counts and values come from every deal, past the old 500; each column shows its newest 20 and Show more", async ({ page }) => {
    const truth = localQuery<Stage>(`
      select s.id, s.name, count(o.id)::int as deals, coalesce(sum(o.value_cents), 0)::bigint as value_cents
      from public.pipeline_stages s left join public.opportunities o on o.stage_id = s.id
      where s.client_id = ${clientId} and s.pipeline_id = ${pipelineId} group by s.id, s.name, s.position order by s.position, s.id`);
    expect(truth.reduce((n, s) => n + Number(s.deals), 0)).toBe(DEALS);
    await loginWithMfa(page);
    await page.goto(`/clients/${clientId}/pipelines?pipeline=${pipelineId}`);
    await hydrated(page);
    await expect(page.getByText(/newest 500/)).toHaveCount(0);
    for (const stage of truth) {
      const column = page.locator(`#col-${stage.id}`);
      await expect(column.locator("h2 + span"), stage.name).toHaveText(`${Number(stage.deals).toLocaleString("en-US")} ${Number(stage.deals) === 1 ? "deal" : "deals"}`);
      await expect(column.getByText(money(Number(stage.value_cents)), { exact: true }), stage.name).toBeVisible();
      await expect(column.getByRole("listitem"), stage.name).toHaveCount(Math.min(20, Number(stage.deals)));
    }
    const busiest = truth.reduce((a, b) => (Number(b.deals) > Number(a.deals) ? b : a));
    const column = page.locator(`#col-${busiest.id}`);
    await column.getByRole("button", { name: `Show more of ${busiest.name}` }).click();
    await expect(column.getByRole("listitem")).toHaveCount(Math.min(40, Number(busiest.deals)));
    // the next 20 are the column's next-newest, in order
    const ids = localQuery<{ id: number }>(`select id from public.opportunities where stage_id = ${busiest.id} order by id desc limit 40`).map((r) => r.id);
    expect(await column.locator("li a[href*='/opportunities/']").evaluateAll((all) => all.map((a) => Number(a.getAttribute("href")!.split("/").at(-1))))).toEqual(ids);
  });

  // SC1: the list pages at 50, newest first, and its last page holds the oldest deal of the pipeline
  test("SC1: the list pages at 50 deals and reaches the pipeline's oldest deal", async ({ page }) => {
    await loginWithMfa(page);
    await page.goto(`/clients/${clientId}/pipelines?pipeline=${pipelineId}&view=list`);
    const rows = page.getByRole("table", { name: /^Deals in / }).locator("tbody tr");
    await expect(rows).toHaveCount(50);
    await expect(rows.first()).toContainText(`Volume deal ${DEALS}`);
    await expect(page.getByText(/newest 500/)).toHaveCount(0);
    for (let n = 2; n <= DEALS / 50; n++) {
      await page.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: "Next page" }).click();
      await expect(page.getByRole("navigation", { name: "Pages" })).toContainText(`Page ${n}`);
    }
    await expect(rows.last()).toContainText("Volume deal 1");
    await expect(page.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: "Next page" })).toHaveCount(0);
    // and back
    await page.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: "Previous page" }).click();
    await expect(rows.first()).toContainText(`Volume deal ${2 * 50}`);
  });

  // SC9: on a phone the list fits the screen: each row stacks its name, then its stage, with its value beside the name; "No owner" never wraps
  test("SC9: the deals list at 390 px has no sideways scroll, stacks each row and keeps No owner whole", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await loginWithMfa(page);
    await page.goto(`/clients/${clientId}/pipelines?pipeline=${pipelineId}&view=list`);
    const row = page.getByRole("table", { name: /^Deals in / }).locator("tbody tr").first();
    await expect(row).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    // nor inside the list's own box (QA-2: Status and Value were off its right edge)
    const table = page.getByRole("table", { name: /^Deals in / });
    expect(await table.evaluate((t) => t.parentElement!.scrollWidth - t.parentElement!.clientWidth)).toBeLessThanOrEqual(0);
    for (const part of [row.getByRole("link", { name: `Volume deal ${DEALS}` }), row.locator('[data-phone="meta"]').first(), row.locator('[data-phone="aside"]')]) {
      const box = (await part.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(390);
    }
    const name = (await row.locator('[data-phone="title"]').boundingBox())!;
    const stage = (await row.locator('[data-phone="meta"]').first().boundingBox())!;
    expect(stage.y).toBeGreaterThanOrEqual(name.y + name.height - 1); // the stage sits under the name
    const noOwner = row.locator('[data-slot="no-owner"]');
    await expect(noOwner).toHaveText("No owner");
    expect(await noOwner.evaluate((el) => getComputedStyle(el).whiteSpace)).toBe("nowrap");
  });

  // SC4: Contacts newest first, with a total, paged by keyset; the tag filter (QF-2's tags in use) keeps working with its own total
  test("SC4: Contacts lists the newest first with a total, pages forward and back, and filters by tag", async ({ page }) => {
    await loginWithMfa(page);
    await page.goto(`/clients/${clientId}/contacts`);
    const names = page.locator('main a[href*="/contacts/"]').filter({ hasText: "Volume Contact" });
    await expect(names).toHaveCount(50);
    await expect(names.first()).toHaveText("Volume Contact 120");
    const pages = page.getByRole("navigation", { name: "Pages" });
    await expect(pages.locator('[data-slot="contacts-total"]')).toHaveText("120 contacts");
    await pages.getByRole("link", { name: "Next page" }).click();
    await expect(page).toHaveURL(/after=\d+.*page=2/);
    await expect(names.first()).toHaveText("Volume Contact 070");
    await pages.getByRole("link", { name: "Next page" }).click();
    await expect(names).toHaveCount(20);
    await expect(names.last()).toHaveText("Volume Contact 001");
    await expect(pages.getByRole("link", { name: "Next page" })).toHaveCount(0);
    await pages.getByRole("link", { name: "Previous page" }).click();
    await expect(page).toHaveURL(/before=\d+.*page=2/);
    await expect(names.first()).toHaveText("Volume Contact 070");
    await pages.getByRole("link", { name: "Previous page" }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/contacts$`));
    await expect(names.first()).toHaveText("Volume Contact 120");
    // fix round 1 (Minor 3): a link whose cursor contact was deleted opens the first page, never an empty one
    await page.goto(`/clients/${clientId}/contacts?after=999999999&page=3`);
    await expect(names.first()).toHaveText("Volume Contact 120");
    await expect(pages.getByRole("link", { name: "Previous page" })).toHaveCount(0);
    await expect(pages).toContainText("Page 1");
    // the tag filter: the tags the contacts carry (client_tags_in_use), and its total
    await page.goto(`/clients/${clientId}/contacts?tag=vip`);
    await expect(names).toHaveText(["Volume Contact 120", "Volume Contact 001"]);
    await expect(pages.locator('[data-slot="contacts-total"]')).toHaveText("2 contacts");
    await expect(page.getByRole("status").filter({ hasText: "match" })).toHaveText(/^2 contacts match: tag /);
  });
});
