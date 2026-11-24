import { mkdirSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { claimProblems } from "@/lib/funding/claims";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa, PAGE_LOAD_MS } from "./helpers";
import { deleteClientsNamed, deleteUserByEmail, makeSingleAgencyOwn, restoreOwnAgency, signedUp } from "./users";

// Task DS-5 (demo-sprint-spec.md §5 Flow C, §6, §8): the full office, as the owner uses it on a discovery call, by real input only (clicks
// and the keys). One form entry (Demo line → New, Start, Save), then Full office: nine tiles named by the owner's problem, each with the
// business; the receptionist tile opens Try it (DS-3's route); each of the other eight opens in one click, under the Demo data band, with
// Next and Back through its steps, Next part and All parts. Staff get a 404. Axe and no sideways scroll at 1440 and 390, every fixed word
// through claimProblems (no tool names, no promises); screenshots go to the design record. Task DS-6 (EN818): four more parts before Results
// (estimates and e-sign, dispatch and scheduling, payments and payment plans, marketing), thirteen in all; Next part walks them to Results,
// and no step of them names financing, a loan, credit or a lender (funding-offer-policy).
const ownerEmail = "e2e-demo-office-owner@example.com";
const staffEmail = "e2e-demo-office-staff@example.com";
const NAME = "E2E Office Valley Heating";
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/ds-6"; // the ledger's design record: never staged
const BAND = `Demo data: a sample of how this works for ${NAME}. Not real customers or results.`;
const PARTS = [
  ["receptionist", "We miss calls, or nobody answers after hours", "The receptionist"],
  ["text-back", "Missed callers go to the next guy", "Missed-call text-back"],
  ["speed-to-lead", "Web leads sit for hours", "Speed to lead"],
  ["quote-follow-up", "Quotes go quiet", "Quote follow-up"],
  ["reminders", "No-shows and forgotten appointments", "Reminders and no-show rebook"],
  ["reviews", "Our reviews are thin, or bad", "Review requests and replies"],
  ["invoices", "Customers pay late", "Invoice reminders"],
  ["inbox-brief", "I'm buried in the inbox", "Inbox and morning brief"],
  ["estimates", "Quotes take forever and people don't sign", "Estimates and e-sign"],
  ["dispatch", "My techs' days are chaos", "Dispatch and scheduling"],
  ["payments", "Getting paid is a hassle, and big jobs stall", "Payments and payment plans"],
  ["marketing", "Slow season, and old customers never come back", "Marketing"],
  ["results", "I don't know what's working", "Results page"],
] as const;
let owner: Credentials;
let staff: Credentials;
let id = 0;
let ownBefore: number | null | undefined;

const main = (page: Page) => page.locator("main");
const tiles = (page: Page) => main(page).getByRole("list", { name: "Parts of the office" }).getByRole("listitem");
const tile = (page: Page, ownerSays: string) => tiles(page).filter({ has: page.getByRole("link", { name: ownerSays, exact: true }) });
const caption = (page: Page) => main(page).getByTestId("step-count");
const NEW_PARTS = PARTS.slice(8, 12);
// the unit test's funding words (EN823, DS-6 review M6), on what the page shows
const FUNDING = /financ|\blend|\bloans?\b|credit|\bapr\b|interest|funding|borrow|over time|monthly|pay later|money down|same as cash|qualif|\bbnpl\b/i;
// EN823: the plan is never open-ended (Truth in Lending), and marketing names only people who said yes (DS-6 review I1)
const PROMISED: Record<string, string> = { payments: "the rest in up to four parts you set", marketing: "past customers who said yes to your emails" };
async function shot(page: Page, name: string) {
  if (!["", "chromium"].includes(test.info().project.name)) return; // one set, from Chromium, when the spec runs in three browsers
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
// EN819 (DS-5 review M1, M6): the overview claims no outcome, and each tile's link says whether its part is live or sample data
async function overviewWords(page: Page) {
  await expect.soft(main(page).locator("[data-slot=page-header]")).toContainText("Your office, part by part. Open the part for what's slowing you down.");
  for (const [i, [key, ownerSays]] of PARTS.entries()) {
    await expect.soft(tiles(page).nth(i).getByRole("link"), ownerSays).toHaveAccessibleDescription(new RegExp(`^${key === "receptionist" ? "Live" : "Sample data"} `));
  }
}
// EN819 (DS-5 review M2): on a 390 x 844 phone the sample screen starts above the fold, with room to see it change on Next step
async function aboveFold(page: Page, what: string) {
  const top = (await main(page).getByRole("region", { name: "Sample screen" }).boundingBox())!.y;
  expect.soft(top, `${what}: the sample screen's top at 390`).toBeLessThan(844 - 160);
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
// Reaches the control with Tab (Shift+Tab for one before the focus: Firefox does not wrap from the page's end back to its start).
// Playwright's WebKit on Windows tabs to text fields only (no link or button), so there the control gets focus directly and the keys still
// do the rest; Chromium and Firefox prove the Tab order (as demo-line.spec.ts).
async function tabTo(page: Page, target: Locator, key: "Tab" | "Shift+Tab" = "Tab") {
  for (let i = 0; i < 160 && !(await target.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press(key);
  if (test.info().project.use.browserName === "webkit" && !(await target.evaluate((el) => el === document.activeElement))) await target.focus();
  await expect(target).toBeFocused();
}

test.describe.serial("the full office", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(`${NAME} (Demo)`); // left by an interrupted run
    owner = await signedUp(ownerEmail, { role: "owner" });
    staff = await signedUp(staffEmail, { role: "staff" });
    ownBefore = await makeSingleAgencyOwn(); // C608: the demo line is our own agency's only
  });
  test.afterAll(async () => {
    if (ownBefore !== undefined) restoreOwnAgency(ownBefore);
    await deleteClientsNamed(`${NAME} (Demo)`);
    for (const email of [ownerEmail, staffEmail]) await deleteUserByEmail(email);
  });

  test("after one form entry, Full office shows the thirteen parts by the owner's problem, each with the business", async ({ page }) => {
    test.setTimeout(180_000);
    await loginWithMfa(page, owner);
    await hydrated(page);
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Demo line", exact: true }).click();
    await expect(page).toHaveURL(/\/agency\/demo$/, { timeout: PAGE_LOAD_MS });
    await hydrated(page);
    await main(page).getByRole("link", { name: "New prospect" }).first().click();
    await expect(page).toHaveURL(/\/agency\/demo\/new$/, { timeout: PAGE_LOAD_MS });
    await hydrated(page);
    await typeInto(page, page.getByLabel("Business name"), NAME);
    await typeInto(page, page.getByLabel("Business phone"), "(610) 555-0142");
    await page.getByRole("radio", { name: "HVAC" }).click();
    await typeInto(page, page.getByLabel("Town or area"), "Allentown, Bethlehem and Easton");
    await page.getByRole("button", { name: "Start" }).click();
    await expect(main(page).getByRole("status").filter({ hasText: "No website given: fill in the hours and services." })).toBeVisible({ timeout: PAGE_LOAD_MS });
    await page.getByLabel("Monday: Open").click();
    await page.getByRole("radio", { name: "Diagnostic fee" }).click();
    await typeInto(page, page.getByLabel("Fee in dollars"), "89");
    await page.getByRole("button", { name: "Save and make live" }).click();
    await expect(page).toHaveURL(/\/agency\/demo$/, { timeout: PAGE_LOAD_MS });
    await hydrated(page);
    id = localQuery<{ id: number }>(`select id from public.demo_prospects where business_name = '${NAME}'`)[0]!.id;

    const row = main(page).getByRole("listitem").filter({ has: page.getByRole("heading", { name: NAME, exact: true }) });
    await row.getByRole("link", { name: "Full office" }).click();
    await expect(page).toHaveURL(new RegExp(`/agency/demo/${id}$`), { timeout: PAGE_LOAD_MS });
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(NAME);
    await expect(main(page).locator("[data-slot=page-header]")).toContainText("HVAC · Allentown");
    await expect(tiles(page)).toHaveCount(PARTS.length);
    for (const [i, [key, ownerSays, title]] of PARTS.entries()) {
      const one = tiles(page).nth(i);
      await expect(one.getByRole("link")).toHaveText(ownerSays);
      await expect(one, ownerSays).toContainText(title);
      await expect(one, ownerSays).toContainText(NAME);
      await expect(one.getByRole("link")).toHaveAttribute("href", `/agency/demo/${id}/${key}`);
      await expect(one.locator("[data-slot=chip]"), ownerSays).toHaveText(key === "receptionist" ? "Live" : "Sample data");
    }
    await expect(main(page).getByText(BAND)).toHaveCount(0); // the overview is not a sample screen; each sample part carries the band
  });

  test("each sample part opens in one click under the Demo data band, with Next and Back through its steps, Next part and All parts", async ({ page }) => {
    test.setTimeout(420_000);
    await loginWithMfa(page, owner);
    await page.goto(`/agency/demo/${id}`);
    await hydrated(page);
    for (const [i, [key, ownerSays, title]] of PARTS.entries()) {
      if (key === "receptionist") continue;
      await tile(page, ownerSays).getByRole("link").click();
      await expect(page).toHaveURL(new RegExp(`/agency/demo/${id}/${key}$`), { timeout: PAGE_LOAD_MS });
      await hydrated(page);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
      await expect(main(page).getByRole("note").filter({ hasText: BAND })).toHaveCount(1);
      const screen = main(page).getByRole("region", { name: "Sample screen" });
      await expect(screen).toContainText("Sample data");
      await expect(caption(page)).toHaveText(/^Step 1 of \d$/);
      const steps = Number((await caption(page).innerText()).match(/of (\d)/)![1]);
      // the business on the sample screen itself, on one of its steps: not the back link or the band (EN819, DS-5 review M5)
      const seen: string[] = [];
      for (let n = 1; n <= steps; n++) {
        await main(page).getByRole("list", { name: "Steps" }).getByRole("button").nth(n - 1).click();
        await expect(caption(page)).toHaveText(`Step ${n} of ${steps}`);
        seen.push(await screen.innerText());
      }
      expect(seen.join("\n"), key).toContain(NAME);
      await main(page).getByRole("list", { name: "Steps" }).getByRole("button").first().click();
      await expect(caption(page)).toHaveText(`Step 1 of ${steps}`);
      await main(page).getByRole("button", { name: "Next step" }).click();
      await expect(caption(page)).toHaveText(`Step 2 of ${steps}`);
      await expect(main(page).getByRole("list", { name: "Steps" }).getByRole("button").nth(1)).toHaveAttribute("aria-current", "step");
      await main(page).getByRole("button", { name: "Previous step" }).click();
      await expect(caption(page)).toHaveText(`Step 1 of ${steps}`);
      await main(page).getByRole("list", { name: "Steps" }).getByRole("button").last().click();
      await expect(caption(page)).toHaveText(`Step ${steps} of ${steps}`);
      await expect(main(page).getByRole("button", { name: "Next step" })).toHaveAttribute("aria-disabled", "true");
      const next = PARTS[i + 1];
      if (next) await expect(main(page).getByRole("link", { name: `Next part: ${next[2]}` })).toHaveAttribute("href", `/agency/demo/${id}/${next[0]}`);
      else await expect(main(page).getByRole("link", { name: /^Next part/ })).toHaveCount(0);
      await main(page).getByRole("link", { name: "All parts" }).click();
      await expect(page).toHaveURL(new RegExp(`/agency/demo/${id}$`), { timeout: PAGE_LOAD_MS });
      await hydrated(page);
    }
    // Next part, by a click
    await tile(page, "Missed callers go to the next guy").getByRole("link").click();
    await expect(page).toHaveURL(new RegExp(`/agency/demo/${id}/text-back$`), { timeout: PAGE_LOAD_MS });
    await hydrated(page);
    await main(page).getByRole("link", { name: "Next part: Speed to lead" }).click();
    await expect(page).toHaveURL(new RegExp(`/agency/demo/${id}/speed-to-lead$`), { timeout: PAGE_LOAD_MS });
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Speed to lead");
  });

  test("the four new parts open in one click under the band, and Next part walks from Estimates to Results", async ({ page }) => {
    test.setTimeout(180_000);
    await loginWithMfa(page, owner);
    await page.goto(`/agency/demo/${id}`);
    await hydrated(page);
    await tile(page, NEW_PARTS[0]![1]).getByRole("link").click();
    for (const [key, , title] of [...NEW_PARTS, PARTS[12]]) {
      await expect(page).toHaveURL(new RegExp(`/agency/demo/${id}/${key}$`), { timeout: PAGE_LOAD_MS });
      await hydrated(page);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
      await expect(main(page).getByRole("note").filter({ hasText: BAND })).toHaveCount(1);
      if (PROMISED[key]) await expect(main(page).locator("[data-slot=page-header]"), key).toContainText(PROMISED[key]);
      const screen = main(page).getByRole("region", { name: "Sample screen" });
      await expect(screen).toContainText("Sample data");
      // every step, by Next step: the business on the sample screen itself, and no funding word on any screen
      const steps = Number((await caption(page).innerText()).match(/of (\d)/)![1]);
      const seen = [await screen.innerText()];
      for (let n = 1; n < steps; n++) {
        expect(await main(page).innerText(), `${key} step ${n}`).not.toMatch(FUNDING);
        await main(page).getByRole("button", { name: "Next step" }).click();
        await expect(caption(page)).toHaveText(`Step ${n + 1} of ${steps}`);
        seen.push(await screen.innerText());
      }
      expect(await main(page).innerText(), key).not.toMatch(FUNDING);
      expect(seen.join("\n"), key).toContain(NAME);
      if (key !== "results") await main(page).getByRole("link", { name: /^Next part: / }).click();
    }
    await expect(main(page).getByRole("link", { name: /^Next part/ })).toHaveCount(0);
    // the other three, each in one click from the overview
    for (const [key, ownerSays] of NEW_PARTS.slice(1)) {
      await main(page).getByRole("link", { name: "All parts" }).click();
      await expect(page).toHaveURL(new RegExp(`/agency/demo/${id}$`), { timeout: PAGE_LOAD_MS });
      await hydrated(page);
      await tile(page, ownerSays).getByRole("link").click();
      await expect(page).toHaveURL(new RegExp(`/agency/demo/${id}/${key}$`), { timeout: PAGE_LOAD_MS });
      await hydrated(page);
      await expect(main(page).getByRole("note").filter({ hasText: BAND })).toHaveCount(1);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(PARTS.find(([k]) => k === key)![2]);
    }
  });

  test("with the keys only: a new part, its steps and Next part", async ({ page }) => {
    test.setTimeout(180_000);
    await loginWithMfa(page, owner);
    await page.goto(`/agency/demo/${id}`);
    await hydrated(page);
    await tabTo(page, tile(page, "Getting paid is a hassle, and big jobs stall").getByRole("link"));
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`/agency/demo/${id}/payments$`), { timeout: PAGE_LOAD_MS });
    await hydrated(page);
    await tabTo(page, main(page).getByRole("button", { name: "Next step" }));
    await page.keyboard.press("Enter");
    await expect(caption(page)).toHaveText(/^Step 2 of /);
    await page.keyboard.press("Space");
    await expect(caption(page)).toHaveText(/^Step 3 of /);
    await tabTo(page, main(page).getByRole("link", { name: "Next part: Marketing" }));
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`/agency/demo/${id}/marketing$`), { timeout: PAGE_LOAD_MS });
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Marketing");
  });

  test("with the keys only: Full office, a part, its steps and Next part", async ({ page }) => {
    test.setTimeout(180_000);
    await loginWithMfa(page, owner);
    await page.goto("/agency/demo");
    await hydrated(page);
    await tabTo(page, main(page).getByRole("listitem").filter({ hasText: NAME }).getByRole("link", { name: "Full office" }));
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`/agency/demo/${id}$`), { timeout: PAGE_LOAD_MS });
    await hydrated(page);
    await tabTo(page, tile(page, "Quotes go quiet").getByRole("link"));
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`/agency/demo/${id}/quote-follow-up$`), { timeout: PAGE_LOAD_MS });
    await hydrated(page);
    const nextStep = main(page).getByRole("button", { name: "Next step" });
    await tabTo(page, nextStep);
    await page.keyboard.press("Enter");
    await expect(caption(page)).toHaveText(/^Step 2 of /);
    await page.keyboard.press("Enter");
    await expect(caption(page)).toHaveText(/^Step 3 of /);
    await tabTo(page, main(page).getByRole("button", { name: "Previous step" }), "Shift+Tab");
    await page.keyboard.press("Space");
    await expect(caption(page)).toHaveText(/^Step 2 of /);
    await tabTo(page, main(page).getByRole("list", { name: "Steps" }).getByRole("button").nth(3), "Shift+Tab");
    await page.keyboard.press("Enter");
    await expect(caption(page)).toHaveText(/^Step 4 of /);
    await tabTo(page, main(page).getByRole("link", { name: "Next part: Reminders and no-show rebook" }));
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`/agency/demo/${id}/reminders$`), { timeout: PAGE_LOAD_MS });
  });

  test("owners only: staff get a 404 at the overview and a part; an unknown part is a 404", async ({ page }) => {
    await loginWithMfa(page, staff);
    for (const path of [`/agency/demo/${id}`, `/agency/demo/${id}/text-back`]) expect((await page.goto(path))?.status(), `staff ${path}`).toBe(404);
    await page.context().clearCookies();
    await loginWithMfa(page, owner);
    for (const path of [`/agency/demo/${id}/nope`, `/agency/demo/0`, `/agency/demo/x/text-back`]) expect((await page.goto(path))?.status(), `owner ${path}`).toBe(404);
  });

  test("the overview and seven parts pass axe with no sideways scroll at 1440 and 390", async ({ page }) => {
    test.setTimeout(360_000);
    await loginWithMfa(page, owner);
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      // a new part's later step, whose screen differs: the signature, the job's photos, the payment plan, the drafted post
      for (const [key, step, name] of [["estimates", 4, "signed"], ["dispatch", 4, "photos"], ["payments", 4, "plan"], ["marketing", 3, "post"]] as const) {
        await page.goto(`/agency/demo/${id}/${key}`);
        await hydrated(page);
        await main(page).getByRole("list", { name: "Steps" }).getByRole("button").nth(step - 1).click();
        await expect(caption(page)).toHaveText(new RegExp(`^Step ${step} of `));
        await checks(page, `${key} step ${step} at ${width}`);
        await shot(page, `${key}-${name}-${width}`);
      }
      for (const [path, name] of [
        ["", "overview"],
        ["/text-back", "text-back"],
        ["/quote-follow-up", "quote-follow-up"],
        ["/estimates", "estimates"],
        ["/dispatch", "dispatch"],
        ["/payments", "payments"],
        ["/marketing", "marketing"],
        ["/results", "results"],
      ] as const) {
        await page.goto(`/agency/demo/${id}${path}`);
        await hydrated(page);
        if (!path) await overviewWords(page);
        else if (width === 390) await aboveFold(page, name);
        await checks(page, `${name} at ${width}`);
        await shot(page, `${name}-${width}`);
      }
      // a later step, whose screen differs
      await main(page).getByRole("button", { name: "Next step" }).click();
      await expect(caption(page)).toHaveText(/^Step 2 of /);
      await checks(page, `results step 2 at ${width}`);
    }
  });
});
