import { expect, type Page, test } from "@playwright/test";
import { hydrated, localQuery, loginWithMfa, owner } from "./helpers";
import { createPackClient, deleteClientsNamed, seedFundingLenders } from "./users";

// Task 99: every loading state shows its page's title the moment a link is clicked. The page's data is held back with the test-only header
// (x-test-slow-render; `next dev` honours it, a production build refuses it), so what shows long before the data can only be the loading
// state: the busy region with the page's title. One HVAC client (a contact, a deal and a workflow) and one funding client (two lenders, a partner).
const CLIENT = "E2E Loading States";
const FUNDING = "E2E Loading States Funding";
const SLOW = { "x-test-slow-render": "2000" };
let clientId = 0;
let fundingId = 0;
// localQuery answers rows: every statement here returns one
const sql = (text: string) => localQuery(`${text} returning 1 as done`);

type Case = { from: () => string; click: (page: Page) => ReturnType<Page["getByRole"]>; title: string; inside?: string };
const nav = (page: Page) => page.getByRole("navigation", { name: "Main" });
const menu = (name: string) => (page: Page) => nav(page).getByRole("link", { name, exact: true });
const link = (name: string) => (page: Page) => page.getByRole("main").getByRole("link", { name, exact: true }).first();
const home = () => `/clients/${clientId}`;
const funding = () => `/clients/${fundingId}`;
const hq = () => `${funding()}/funding`;

const CASES: Case[] = [
  { from: home, click: menu("Contacts"), title: "Contacts" },
  { from: () => `${home()}/contacts`, click: link("Lena Loader"), title: "Contact" },
  { from: home, click: menu("Deals"), title: "Deals" },
  { from: home, click: menu("Calendar"), title: "Calendar" }, // Task R5a-3
  { from: () => `${home()}/pipelines?view=list`, click: link("Loader deal"), title: "Deal" },
  { from: home, click: menu("Workflows"), title: "Workflows" },
  { from: () => `${home()}/workflows`, click: link("Loader workflow"), title: "Workflow" },
  { from: home, click: menu("Payments"), title: "Payments" },
  { from: home, click: menu("Documents"), title: "Documents" },
  { from: home, click: menu("Results"), title: "Results" },
  { from: () => `${home()}/contacts`, click: menu("Home"), title: "Home" },
  // the tab's part loads inside Settings, whose header stays
  {
    from: () => `${home()}/settings/locations`,
    click: (page) => page.getByRole("navigation", { name: "Settings pages" }).getByRole("link", { name: "Tags", exact: true }),
    title: "Settings",
    inside: "settings",
  },
  { from: home, click: menu("Agency HQ"), title: "Agency HQ" },
  { from: () => "/hq", click: menu("Clients"), title: "Clients" },
  { from: () => "/hq", click: (page) => page.getByRole("link", { name: /^My tasks/ }).first(), title: "My tasks" },
  // inside the Funding pages, whose layout (the funding pack's 404 check) stays; entering them, a prefetched link shows the same state
  { from: () => `${funding()}/funding/lenders`, click: menu("Funding HQ"), title: "Funding HQ" },
  { from: hq, click: menu("Lenders"), title: "Lenders" },
  { from: () => `${funding()}/funding/lenders`, click: link("Example Capital (Demo)"), title: "Lender" },
  { from: hq, click: menu("Programs"), title: "Programs" },
  { from: hq, click: menu("Broker profile"), title: "Broker profile" },
  { from: hq, click: menu("Partners"), title: "Partners" },
  { from: () => `${funding()}/funding/partners`, click: link("Pat Loader"), title: "Partner" },
  { from: () => `${funding()}/funding/partners`, click: link("Commissions"), title: "Commissions" },
];

test.describe.serial("loading states", () => {
  test.beforeAll(async () => {
    test.setTimeout(120_000);
    for (const name of [CLIENT, FUNDING]) await deleteClientsNamed(name); // left by an interrupted run
    clientId = await createPackClient(owner(), CLIENT, "hvac");
    fundingId = await createPackClient(owner(), FUNDING, "funding");
    sql(`insert into public.contacts (client_id, first_name, last_name) values (${clientId}, 'Lena', 'Loader')`);
    sql(
      `insert into public.opportunities (client_id, pipeline_id, stage_id, name, value_cents)
       select s.client_id, s.pipeline_id, s.id, 'Loader deal', 0 from public.pipeline_stages s where s.client_id = ${clientId} order by s.pipeline_id, s.position limit 1`,
    );
    sql(
      `insert into public.workflows (client_id, name, draft)
       values (${clientId}, 'Loader workflow', '{"schema": 1, "triggers": [{"id": "t_manual01", "kind": "manual", "params": {}}], "nodes": []}')`,
    );
    await seedFundingLenders(fundingId);
    sql(`insert into public.partner_programs (client_id, name) values (${fundingId}, 'Loader partners')`);
    sql(`insert into public.partners (client_id, code, name, kind) values (${fundingId}, 'LD-1', 'Pat Loader', 'iso')`);
    sql(`insert into public.contacts (client_id, first_name, last_name) values (${fundingId}, 'Olive', 'Other')`);
  });
  // Ruling EN246 (review m4): under a loading state a record page's not-found answers 200 with noindex. A contact that does not exist and
  // one of another client must look the same, so the address tells nothing about what exists elsewhere.
  test("a missing contact and another client's contact show the same not-found page", async ({ page }) => {
    await loginWithMfa(page);
    const [other] = localQuery<{ id: number }>(`select id from public.contacts where client_id = ${fundingId} limit 1`);
    const statuses: (number | undefined)[] = [];
    for (const id of [2_000_000_000, other!.id]) {
      const response = await page.goto(`${home()}/contacts/${id}`);
      await expect(page.getByRole("heading", { level: 1, name: "We could not find that page" })).toBeVisible();
      await expect(page.locator('meta[name="robots"][content*="noindex"]').first()).toBeAttached();
      await expect(page.getByText("Olive")).toHaveCount(0);
      statuses.push(response?.status());
    }
    expect(statuses[0]).toBe(statuses[1]);
  });

  test.afterAll(async () => {
    for (const name of [CLIENT, FUNDING]) await deleteClientsNamed(name);
  });

  // C133 (Task 92-12): timed against the page's own data, not the clock. The data is held 2 s; the loading state must be up for at least
  // 1 s of that before the page replaces it, which it can only be if it did not wait for the data. A fixed 300 ms from the click failed
  // with the CPU at 100% (a `next dev` round trip slows with it); a busy machine slows both moments here alike.
  test("each page's loading state shows its title the moment a link is clicked, well before its data", async ({ page }) => {
    test.setTimeout(300_000);
    await loginWithMfa(page);
    for (const { from, click, title, inside } of CASES) {
      // `next dev` builds a route on its first visit: follow the link once at full speed, so the timed click below meets the loading state
      // only (a first build takes seconds under load: these waits get a build's time)
      await page.setExtraHTTPHeaders({});
      await page.goto(from());
      await hydrated(page);
      const start = page.url();
      await click(page).click();
      await expect(page).not.toHaveURL(start, { timeout: 15_000 });
      await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 15_000 });
      await hydrated(page);
      await page.goto(from());
      await hydrated(page);
      await page.setExtraHTTPHeaders(SLOW);
      await click(page).click();
      const busy = page.locator('[aria-busy="true"]');
      // waitFor watches the page itself (each frame), so `shown` is when the loading state appeared, not when a poll noticed it
      await (inside ? busy.getByRole("status").filter({ hasText: `Loading ${inside}` }) : busy.getByRole("heading", { level: 1, name: title, exact: true })).waitFor({ timeout: 15_000 });
      const shown = Date.now();
      if (inside) {
        await expect(busy.getByRole("status")).toHaveText(`Loading ${inside}`); // the exact words (the wait above matched part of them)
        await expect(page.getByRole("heading", { level: 1, name: title, exact: true })).toBeVisible();
      }
      // then the page takes its place
      await busy.first().waitFor({ state: "detached", timeout: 15_000 });
      expect(Date.now() - shown, `${title}'s loading state was up before its data`).toBeGreaterThan(1_000);
    }
    await page.setExtraHTTPHeaders({});
  });
});
