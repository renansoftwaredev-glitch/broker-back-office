import { mkdirSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { claimProblems } from "@/lib/funding/claims";
import { type AnthropicMock, startAnthropicMock } from "../integration/mocks/anthropic";
import { type SiteMock, startSiteMock } from "../integration/mocks/site";
import { ANTHROPIC_MOCK_PORT, AUDIT_SITE_MOCK_PORT } from "./app-url";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa, PAGE_LOAD_MS } from "./helpers";
import { createClientAsAdmin, deleteClientsNamed, deleteUserByEmail, makeSingleAgencyOwn, restoreOwnAgency, signedUp } from "./users";

// Task DS-4 (demo-sprint-spec.md §2 D-b to D-e, §5 Flow A): the demo line, as the owner uses it, by real input only (clicks and the keys).
// Agency → Demo line → New: name, phone, website, trade, town, Start; the website (the site mock) is read and its facts (the Claude
// stand-in's answer) fill the full form; Save makes the prospect live, first in the list, with Try it. A second prospect, set up with the
// keys only, goes live; Make live on the first switches back. The switcher never lists a demo prospect's client. Admins and staff see no
// Demo line and get a 404. Axe and no sideways scroll at 1440 and 390, every fixed word through claimProblems (no tool names, no promises);
// screenshots go to the design record.
const ownerEmail = "e2e-demo-line-owner@example.com";
const adminEmail = "e2e-demo-line-admin@example.com";
const staffEmail = "e2e-demo-line-staff@example.com";
const VALLEY = "E2E Demo Line Valley";
const RIDGE = "E2E Demo Line Ridge";
const PLAIN = "E2E Demo Line Plain";
const HALF = "E2E Demo Line Half"; // stopped after step 1: no calendar, no settings
const HOST = "valley-demo-line-e2e.example";
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/ds-4"; // the ledger's design record: never staged
const FACTS = {
  hours: [1, 2, 3, 4, 5].map((day) => ({ day, opens: "08:00", closes: "17:00" })),
  services: ["Furnace repair", "AC tune-up", "Heat pump service"],
  area: "Allentown, Bethlehem and Easton",
};
let owner: Credentials;
let adminUser: Credentials;
let staff: Credentials;
let ownBefore: number | null | undefined;
let site: SiteMock;
let claude: AnthropicMock;

const main = (page: Page) => page.locator("main");
const row = (page: Page, name: string) => main(page).getByRole("listitem").filter({ has: page.getByRole("heading", { name, exact: true }) });
const prospectRow = (name: string) => localQuery<{ id: number; live: boolean; client_id: number }>(`select id, live, client_id from public.demo_prospects where business_name = '${name}'`)[0];
async function shot(page: Page, name: string) {
  if (!["", "chromium"].includes(test.info().project.name)) return; // one set, from Chromium, when the spec runs in three browsers
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
async function checks(page: Page, what: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${what} does not scroll sideways`).toBe(true);
  await axe(page);
  expect(claimProblems(await main(page).innerText()).filter((p) => !/E2E/.test(p)), what).toEqual([]);
}
// the field, clicked, then typed into with the keys
async function typeInto(page: Page, field: Locator, text: string) {
  await field.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Backspace");
  await page.keyboard.type(text);
}
// Reaches the control with Tab. Playwright's WebKit on Windows tabs to text fields only (no link, button or choice, nor on Alt+Tab), so
// there the control gets focus directly and the keys still do the rest; Chromium and Firefox prove the Tab order.
async function tabTo(page: Page, target: Locator) {
  for (let i = 0; i < 160 && !(await target.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
  if (test.info().project.use.browserName === "webkit" && !(await target.evaluate((el) => el === document.activeElement))) await target.focus();
  await expect(target).toBeFocused();
}

test.describe.serial("the demo line", () => {
  test.beforeAll(async () => {
    for (const name of [`${VALLEY} (Demo)`, `${RIDGE} (Demo)`, PLAIN, `${HALF} (Demo)`]) await deleteClientsNamed(name); // left by an interrupted run
    owner = await signedUp(ownerEmail, { role: "owner" });
    adminUser = await signedUp(adminEmail, { role: "admin" });
    staff = await signedUp(staffEmail, { role: "staff" });
    await createClientAsAdmin(PLAIN);
    ownBefore = await makeSingleAgencyOwn(); // C608: the demo line is our own agency's only
    site = await startSiteMock({ port: AUDIT_SITE_MOCK_PORT });
    site.html(`https://${HOST}/`, `<title>Valley Heating</title><nav><a href="/services">Services</a><a href="/contact">Contact</a></nav>
      <main><p>Heating and cooling for the Lehigh Valley since 1998.</p></main>`);
    site.html(`https://${HOST}/services`, "<title>Services</title><main><p>Furnace repair, AC tune-ups and heat pump service.</p></main>");
    site.html(`https://${HOST}/contact`, "<title>Contact</title><main><p>Open Monday to Friday, 8 to 5.</p></main>");
    claude = await startAnthropicMock({ port: ANTHROPIC_MOCK_PORT });
    claude.answer = FACTS as unknown as Record<string, string>;
  });
  test.afterAll(async () => {
    if (ownBefore !== undefined) restoreOwnAgency(ownBefore);
    await site?.close();
    await claude?.close();
    for (const name of [`${VALLEY} (Demo)`, `${RIDGE} (Demo)`, PLAIN, `${HALF} (Demo)`]) await deleteClientsNamed(name);
    for (const email of [ownerEmail, adminEmail, staffEmail]) await deleteUserByEmail(email);
  });

  test("Flow A: Demo line → New, Start reads the website into the form, Save makes the prospect live first in the list", async ({ page }) => {
    test.setTimeout(180_000);
    await loginWithMfa(page, owner);
    await hydrated(page);
    const began = Date.now();
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Demo line", exact: true }).click();
    await expect(page).toHaveURL(/\/agency\/demo$/, { timeout: PAGE_LOAD_MS });
    await hydrated(page);
    await main(page).getByRole("link", { name: "New prospect" }).first().click();
    await expect(page).toHaveURL(/\/agency\/demo\/new$/, { timeout: PAGE_LOAD_MS });
    await hydrated(page);
    await typeInto(page, page.getByLabel("Business name"), VALLEY);
    await typeInto(page, page.getByLabel("Business phone"), "(610) 555-0142");
    await typeInto(page, page.getByLabel("Website (optional)"), HOST);
    await page.getByRole("radio", { name: "HVAC" }).click();
    await typeInto(page, page.getByLabel("Town or area"), "Allentown");
    await page.getByRole("button", { name: "Start" }).click();

    // the full form, pre-filled from the website, at its own address
    await expect(main(page).getByRole("status").filter({ hasText: "From the website: check these." })).toBeVisible({ timeout: PAGE_LOAD_MS });
    await expect(main(page).getByRole("status").filter({ hasText: "From the website: check these." })).toBeFocused(); // EN817 (review M1)
    await expect(page).toHaveURL(/\/agency\/demo\/\d+\/edit$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Set up ${VALLEY}`);
    await expect(page.getByLabel("Monday opens")).toHaveValue("08:00");
    await expect(page.getByLabel("Saturday: Open")).not.toBeChecked();
    await expect(page.getByLabel("Top services, one a line")).toHaveValue(FACTS.services.join("\n"));
    await expect(page.getByLabel("Town or area")).toHaveValue(FACTS.area);
    await expect(page.getByLabel("Words that make a call urgent, one a line")).toHaveValue(/^no heat\nheat is out/);
    await page.getByRole("radio", { name: "Diagnostic fee" }).click();
    await typeInto(page, page.getByLabel("Fee in dollars"), "89");
    await typeInto(page, page.getByLabel("On-call number"), "(610) 555-0199");
    await page.getByRole("button", { name: "Save and make live" }).click();

    await expect(page).toHaveURL(/\/agency\/demo$/, { timeout: PAGE_LOAD_MS });
    test.info().annotations.push({ type: "flow-a", description: `${Date.now() - began} ms from Demo line to the saved prospect, typing at machine speed` });
    const first = main(page).getByRole("listitem").first();
    await expect(first.getByRole("heading")).toHaveText(VALLEY);
    await expect(first).toContainText("Live");
    const prospect = prospectRow(VALLEY)!;
    expect(prospect.live).toBe(true);
    await expect(first.getByRole("link", { name: "Try it" })).toHaveAttribute("href", `/agency/demo/${prospect.id}/receptionist`);
    // what Save wrote: the calendar and the settings
    expect(localQuery<{ n: number }>(`select count(*)::int as n from public.calendars where client_id = ${prospect.client_id} and slug = 'service-visits' and active`)[0]!.n).toBe(1);
    expect(localQuery<{ fee_cents: number }>(`select fee_cents from public.demo_prospects where id = ${prospect.id}`)[0]!.fee_cents).toBe(8900);
    expect(localQuery<{ n: number }>(`select count(*)::int as n from public.receptionist_settings where client_id = ${prospect.client_id}`)[0]!.n).toBe(1);
  });

  test("with the keys only, a second prospect is set up and goes live; Make live on the first switches back", async ({ page }) => {
    test.setTimeout(180_000);
    await loginWithMfa(page, owner);
    await page.goto("/agency/demo");
    await hydrated(page);
    const create = main(page).getByRole("link", { name: "New prospect" }).first();
    await tabTo(page, create);
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/agency\/demo\/new$/, { timeout: PAGE_LOAD_MS });
    await hydrated(page);
    await tabTo(page, page.getByLabel("Business name"));
    await page.keyboard.type(RIDGE);
    await tabTo(page, page.getByLabel("Business phone"));
    await page.keyboard.type("(484) 555-0177");
    await tabTo(page, page.getByRole("radio", { name: "HVAC" })); // past the website, left blank
    await page.keyboard.press("ArrowDown"); // Plumbing
    await expect(page.getByRole("radio", { name: "Plumbing" })).toBeChecked();
    await tabTo(page, page.getByLabel("Town or area"));
    await page.keyboard.type("Reading");
    await tabTo(page, page.getByRole("button", { name: "Start" }));
    await page.keyboard.press("Enter");

    // no website: the form to fill in, with the pack's services
    await expect(main(page).getByRole("status").filter({ hasText: "No website given: fill in the hours and services." })).toBeVisible({ timeout: PAGE_LOAD_MS });
    await expect(page.getByLabel("Top services, one a line")).toHaveValue("Service call\nMaintenance inspection\nInstall estimate");
    const tuesday = page.getByLabel("Tuesday: Open");
    await tabTo(page, tuesday);
    await page.keyboard.press("Space");
    await expect(page.getByLabel("Tuesday opens")).toHaveValue("09:00");
    await tabTo(page, page.getByRole("button", { name: "Save and make live" }));
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/agency\/demo$/, { timeout: PAGE_LOAD_MS });
    await hydrated(page);
    await expect(main(page).getByRole("listitem").first().getByRole("heading")).toHaveText(RIDGE);
    expect([prospectRow(RIDGE)!.live, prospectRow(VALLEY)!.live]).toEqual([true, false]);

    const makeLive = row(page, VALLEY).getByRole("button", { name: "Make live" });
    await tabTo(page, makeLive);
    await page.keyboard.press("Enter");
    await expect(main(page).getByRole("listitem").first().getByRole("heading")).toHaveText(VALLEY);
    await expect(row(page, VALLEY)).toContainText("Live");
    await expect(row(page, RIDGE).getByRole("button", { name: "Make live" })).toBeVisible();
    expect([prospectRow(RIDGE)!.live, prospectRow(VALLEY)!.live]).toEqual([false, true]);
  });

  test("the client switcher lists no demo prospect's client; All clients still does", async ({ page }) => {
    await loginWithMfa(page, owner);
    await hydrated(page);
    const sidebar = page.locator("aside");
    await sidebar.getByRole("button", { name: "Choose a client" }).click();
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitem", { name: PLAIN })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: new RegExp(`${VALLEY}|${RIDGE}`) })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.goto("/clients");
    await expect(main(page).getByText(`${VALLEY} (Demo)`)).toBeVisible({ timeout: PAGE_LOAD_MS });
  });

  test("admins and staff see no Demo line and get a 404 at its pages", async ({ page }) => {
    const id = prospectRow(VALLEY)!.id;
    for (const member of [adminUser, staff]) {
      await loginWithMfa(page, member);
      await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "HQ", exact: true })).toBeVisible();
      await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Demo line", exact: true })).toHaveCount(0);
      for (const path of ["/agency/demo", "/agency/demo/new", `/agency/demo/${id}/edit`]) expect((await page.goto(path))?.status(), `${member.email} ${path}`).toBe(404);
      await page.context().clearCookies();
    }
  });

  test("the list, the first step and the full form pass axe with no sideways scroll at 1440 and 390", async ({ page }) => {
    test.setTimeout(180_000);
    // EN812 M8: a prospect stopped after step 1 (its row only, as Start leaves it) offers Finish setup, never Try it or Make live
    const half = await createClientAsAdmin(`${HALF} (Demo)`);
    localQuery(`insert into public.demo_prospects (agency_id, client_id, business_name, trade, area) select agency_id, id, '${HALF}', 'roofing', 'Easton' from public.clients where id = ${half} returning id`);
    await loginWithMfa(page, owner);
    const id = prospectRow(VALLEY)!.id;
    await page.goto("/agency/demo");
    await hydrated(page);
    await expect(row(page, HALF)).toContainText("Setup not finished");
    await expect(row(page, HALF).getByRole("link", { name: "Finish setup" })).toHaveAttribute("href", `/agency/demo/${prospectRow(HALF)!.id}/edit`);
    await expect(row(page, HALF).getByRole("link", { name: "Try it" })).toHaveCount(0);
    await expect(row(page, HALF).getByRole("button", { name: "Make live" })).toHaveCount(0);
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      for (const [path, name] of [["/agency/demo", "list"], ["/agency/demo/new", "new"], [`/agency/demo/${id}/edit`, "edit"]] as const) {
        await page.goto(path);
        await hydrated(page);
        await checks(page, `${name} at ${width}`);
        await shot(page, `${name}-${width}`);
      }
      // the first step's errors, said beside each field
      await page.goto("/agency/demo/new");
      await hydrated(page);
      await page.getByRole("button", { name: "Start" }).click();
      await expect(page.getByLabel("Business name")).toBeFocused();
      await expect(main(page).getByText("Enter the business's name")).toBeVisible();
      await expect(main(page).getByText("Choose the trade")).toBeVisible();
      await checks(page, `new with errors at ${width}`);
      await shot(page, `new-errors-${width}`);
    }
  });
});
