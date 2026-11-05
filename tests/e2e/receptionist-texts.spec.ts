import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { claimProblems } from "@/lib/funding/claims";
import { LINES } from "@/lib/receptionist/lines";
import { axe, localQuery } from "./helpers";

// Task RXb-2 (spec rx-receptionist-spec.md §10.8, §20 item 4; Nm5): the public page a client's texting campaign cites for phone-call
// sign-ups, by the client's booking slug (/b/<slug>/texts): the business's name, the question the receptionist asks, and what the first
// text looks like with its opt-out line. Nothing private: no number, address, person or record. No session. At 375 and 1440: axe, nothing
// scrolls sideways, every word passes claimProblems; the keyboard reaches nothing hidden. A slug that is no business's, or a funding
// client's (the receptionist never texts for it), or one with no receptionist set up (fix round 1, EN556 M2), reads the same "not available"
// page; 390 too (N2). Screenshots go to the design record.
const AGENCY = "E2E Receptionist texts agency";
const SLUG = "e2e-texts-harbor-air";
const FUNDING_SLUG = "e2e-texts-fund-co";
const NO_RECEPTIONIST_SLUG = "e2e-texts-bay-plumbing";
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/rxb-2"; // the ledger's design record: never staged

const sql = <T>(query: string) => localQuery<T>(query);
async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
async function checks(page: Page, what: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${what} does not scroll sideways`).toBe(true);
  await axe(page);
  expect(claimProblems(await page.locator("main").innerText())).toEqual([]);
}

test.describe.serial("the receptionist's texting page", () => {
  test.beforeAll(() => {
    sql(`delete from agencies where name = '${AGENCY}' returning id`);
    const agency = sql<{ id: number }>(`insert into agencies (name) values ('${AGENCY}') returning id`)[0]!.id;
    sql(`insert into clients (agency_id, name, timezone, booking_slug, pack_key) values
           (${agency}, 'Harbor Air', 'America/Chicago', '${SLUG}', null), (${agency}, 'Fund Co', 'America/Chicago', '${FUNDING_SLUG}', 'funding'),
           (${agency}, 'Bay Plumbing', 'America/Chicago', '${NO_RECEPTIONIST_SLUG}', null) returning id`);
    // fix round 1 (EN556 M2): the page is for a client that has set up the receptionist (its settings row, any status)
    sql(`insert into receptionist_settings (client_id) select id from clients where booking_slug in ('${SLUG}', '${FUNDING_SLUG}') returning client_id`);
  });
  test.afterAll(() => {
    sql(`delete from agencies where name = '${AGENCY}' returning id`);
  });

  test("at 375 with the keyboard only: the business, the question, the first text and how to stop; nothing private", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const response = await page.goto(`/b/${SLUG}/texts`);
    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle("Texts after a call · Harbor Air");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Texts from Harbor Air after a phone call");
    const main = page.locator("main");
    await expect(main).toContainText(LINES.textConsent);
    await expect(main).toContainText("Harbor Air: here is the booking page you asked for: [link] Reply STOP to opt out.");
    await expect(main).toContainText("Reply STOP to any text");
    // nothing private: no phone number, email, street address or person's name
    expect(await main.innerText()).not.toMatch(/\d{3}[\s.-]?\d{4}|@|\bSt\b|\bAve\b/);
    // the page is read with the keyboard alone: nothing on it takes focus that cannot be seen (Next's dev tools, a dev server's own, aside)
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press("Tab");
      const hidden = await page.evaluate(() => {
        const a = document.activeElement as HTMLElement | null;
        if (!a || a === document.body || a.tagName === "NEXTJS-PORTAL") return null;
        const r = a.getBoundingClientRect();
        return r.width === 0 || r.height === 0 ? a.outerHTML.slice(0, 120) : null;
      });
      expect(hidden).toBeNull();
    }
    await checks(page, "the texting page at 375");
    await shot(page, "texts-page-375");
    // fix round 1 (EN556 N2): and at 390
    await page.setViewportSize({ width: 390, height: 844 });
    await checks(page, "the texting page at 390");
  });

  test("at 1440", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/b/${SLUG}/texts`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await checks(page, "the texting page at 1440");
    await shot(page, "texts-page-1440");
  });

  test("a slug that is no business's, a funding client's, or one with no receptionist reads the same page that is not available", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    for (const slug of ["e2e-texts-no-such-business", FUNDING_SLUG, NO_RECEPTIONIST_SLUG]) {
      const response = await page.goto(`/b/${slug}/texts`);
      expect(response?.status(), slug).toBe(404);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("This page is not available");
      await expect(page.locator("main")).not.toContainText(/Fund Co|Bay Plumbing/);
    }
    await checks(page, "the page that is not available at 375");
    await shot(page, "texts-page-not-available-375");
  });
});
