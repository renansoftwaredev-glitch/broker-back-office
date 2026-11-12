import { expect, type Request, test } from "@playwright/test";
import { localQuery, loginWithMfa, owner } from "./helpers";
import { createPackClient, deleteClientsNamed } from "./users";

// Task QF-4 (QA-2 P2): a row's link prefetches its page on hover only (RowLink), so a list does not render every visible row's page on the
// server; the menu keeps its prefetch. Only a production build prefetches (`next dev` never does), so this spec runs against `next start`
// with E2E_PRODUCTION=1 (docs/go-live.md §6) and skips under the suite's `next dev`.
const CLIENT = "E2E Prefetch";
const ROWS = 30;
let clientId = 0;

test.skip(process.env.E2E_PRODUCTION !== "1", "only a production build prefetches");

test.beforeAll(async () => {
  test.setTimeout(120_000);
  await deleteClientsNamed(CLIENT);
  clientId = await createPackClient(owner(), CLIENT, "hvac");
  localQuery(
    `insert into public.contacts (client_id, first_name, last_name) select ${clientId}, 'Row', 'Contact ' || n from generate_series(1, ${ROWS}) n returning 1 as done`,
  );
});
test.afterAll(async () => {
  await deleteClientsNamed(CLIENT);
});

test("the contacts list at 1440 px prefetches no row's page until it is hovered; the menu still prefetches", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginWithMfa(page);
  const prefetched: string[] = [];
  const onRequest = (request: Request) => {
    if (request.headers()["next-router-prefetch"]) prefetched.push(new URL(request.url()).pathname);
  };
  page.on("request", onRequest);
  // the pointer away from the list: sign-in's last click leaves it where a row is drawn, and Firefox reports a hover on the row that
  // appears under a still pointer (a real hover, so a prefetch), which is not what this counts
  await page.mouse.move(1, 1);
  await page.goto(`/clients/${clientId}/contacts`);
  await page.waitForTimeout(8_000); // as QA-2 counted: 8 s after load
  const row = new RegExp(`^/clients/${clientId}/contacts/\\d+$`);
  const links = page.locator(`main a[href^="/clients/${clientId}/contacts/"]`).filter({ hasText: "Row" });
  const onScreen = await links.evaluateAll((all) => all.filter((a) => a.getBoundingClientRect().top < window.innerHeight).length);
  test.info().annotations.push({ type: "prefetches after load", description: `${prefetched.length} (${onScreen} rows on screen): ${prefetched.join(" ")}` });
  expect(onScreen).toBeGreaterThan(5);
  expect(prefetched.filter((path) => row.test(path))).toEqual([]); // QA-2: one per row on screen before
  expect(prefetched.some((path) => path.startsWith(`/clients/${clientId}/`) && !row.test(path))).toBe(true); // the menu's links still do
  // a hover asks for that row's page (the pointer may cross a neighbour on its way: that one too, never the whole list)
  const first = links.first();
  const href = (await first.getAttribute("href"))!;
  await first.hover();
  await expect.poll(() => prefetched.filter((path) => row.test(path))).toContain(href);
  expect(new Set(prefetched.filter((path) => row.test(path))).size).toBeLessThanOrEqual(2);
});
