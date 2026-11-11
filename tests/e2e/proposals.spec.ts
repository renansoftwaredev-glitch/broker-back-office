import { expect, type Locator, test } from "@playwright/test";
import { buildReadiness } from "../../src/lib/business-audit/readiness";
import type { InterviewAnswers } from "../../src/lib/business-audit/readiness-registry";
import { buildProposal, DEAD_LINK_MESSAGE, NO_TIME, NOT_COUNTED, SECTION_TITLES, TIME_HOURS_HIDDEN, type ProposalContent } from "../../src/lib/proposals/build";
import { CATALOG } from "../../src/lib/proposals/catalog";
import type { SourceRef } from "../../src/lib/proposals/figures";
import { OFFER_HELP } from "../../src/lib/proposals/offer";
import { addDays, localDate } from "../../src/lib/time";
import { draft, live, offer, roiPack } from "../fixtures/proposal";
import { APP_URL } from "./app-url";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa, openPart, script } from "./helpers";
import {
  addMemberToAgency,
  assignClients,
  createMemberInEmptyAgency,
  createPackClient,
  deleteAgenciesOf,
  deleteAgency,
  deleteUserByEmail,
  enrollTotp,
  proposalState,
  seedDeal,
  seedSentProposal,
  setProposalLink,
} from "./users";

const AR5_SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/ar-5"; // the ledger's design record: never staged

// This spec's own agency and members, each with their own TOTP factor (F16). The shared local agency's Plans and prices are never touched.
const ownerEmail = "e2e-proposals@example.com";
const adminEmail = "e2e-proposals-admin@example.com";
const staffEmail = "e2e-proposals-staff@example.com";
let agencyId = 0;
let owner: Credentials;
let admin: Credentials;
let staff: Credentials;

test.describe.serial("proposals", () => {
  test.beforeAll(async () => {
    script("seed-packs");
    const created = await createMemberInEmptyAgency(ownerEmail); // names the agency, so global setup removes it after a crashed run
    agencyId = created.agencyId;
    owner = { email: ownerEmail, password: created.password, totpSecret: await enrollTotp(ownerEmail, created.password) };
    const adminMember = await addMemberToAgency(adminEmail, agencyId, "admin");
    admin = { email: adminEmail, password: adminMember.password, totpSecret: await enrollTotp(adminEmail, adminMember.password) };
    const staffMember = await addMemberToAgency(staffEmail, agencyId, "staff");
    staff = { email: staffEmail, password: staffMember.password, totpSecret: await enrollTotp(staffEmail, staffMember.password) };
  });
  test.afterAll(async () => {
    if (agencyId) await deleteAgency(agencyId); // its offer, clients, deals and proposals go with it
    await deleteAgenciesOf(ownerEmail); // C468: also when beforeAll timed out before it knew the agency's id
    for (const email of [staffEmail, adminEmail, ownerEmail]) await deleteUserByEmail(email);
  });

  test("owner sets plan prices, and they stay after a reload", async ({ page }) => {
    await loginWithMfa(page, owner);
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Plans and prices", exact: true }).click();
    await expect(page).toHaveURL(/\/agency\/offer$/);
    await hydrated(page);
    // How proposals use these prices, in words, before anything is typed (Task 98-4a: behind its disclosure).
    const how = page.getByRole("region", { name: "How proposals use these prices" });
    for (const text of OFFER_HELP.intro) await expect(how).toContainText(text);
    // Task 98-4a: every plan and part starts closed, and opens one at a time
    await expect(page.locator("button[aria-controls^='offer-'][aria-expanded='true']")).toHaveCount(0);
    const starter = page.getByRole("group", { name: "Starter" }), growth = page.getByRole("group", { name: "Growth" });
    await openPart(page, "Starter");
    await expect(starter).toContainText(OFFER_HELP.starter);
    await openPart(page, "Growth");
    await expect(growth).toContainText(OFFER_HELP.optionA);
    await expect(starter).toHaveCount(0); // one plan open at a time
    await openPart(page, "Approved answers");
    await expect(page.getByRole("group", { name: "Approved answers" })).toContainText(OFFER_HELP.faq);
    const growthPreview = page.getByRole("region", { name: "Preview: Growth on a proposal" });
    const starterPreview = page.getByRole("region", { name: "Preview: Starter on a proposal" });
    // A plan's line check as shown, and the polite copy that screen readers hear once typing stops.
    const check = (plan: Locator) => plan.locator('p[aria-hidden="true"]').filter({ hasText: /^Lines add up to / });
    const spoken = (plan: Locator) => plan.locator('p[aria-live="polite"]');
    // With no plan marked, a proposal badges Option A, so the Growth and Complete previews show it and Starter's does not (PG20).
    await expect(page.getByText("Recommended", { exact: true })).toHaveCount(2); // the previews, open or closed
    await openPart(page, "Starter");
    await expect(starterPreview.getByText("Recommended", { exact: true })).toHaveCount(0);
    await expect(starterPreview.getByRole("heading", { level: 3, name: "Option B: Starter" })).toBeVisible();
    await openPart(page, "Growth");
    await expect(growthPreview.getByRole("heading", { level: 3, name: "Option A: Growth" })).toBeVisible();
    const fillLine = async (plan: Locator, group: string, title: string, price: string) => {
      await plan.getByLabel("Group title").first().fill(group);
      await plan.getByLabel("Title", { exact: true }).first().fill(title);
      await plan.getByLabel("What it does").first().fill(`${title}: what it does`);
      await plan.getByLabel("Why it is in here").first().fill(`${title}: why`);
      await plan.getByLabel("Monthly price per location ($)").first().fill(price);
    };
    await openPart(page, "Starter");
    await starter.getByLabel("Monthly fee per location ($)").fill("497");
    await starter.getByLabel("Setup fee per location ($)").fill("497");
    await fillLine(starter, "Your new platform", "Every lead in one place", "497");
    await expect(page.getByText("Unsaved changes", { exact: true })).toBeVisible(); // the save bar says so
    await openPart(page, "Growth");
    await growth.getByLabel("Monthly fee per location ($)").fill("1497");
    await growth.getByLabel("Setup fee per location ($)").fill("2500");
    await fillLine(growth, "Your new platform", "Every lead in one place", "1000");
    // The check and the preview follow each keystroke; the spoken copy waits until typing stops (about 800 ms).
    const short = "Lines add up to $1,000.00 of $1,497.00 a month. $497.00 still to place.";
    expect(await spoken(growth).textContent()).not.toBe(short);
    await expect(check(growth)).toHaveText(short);
    await expect(spoken(growth)).toHaveText(short);
    await expect(growthPreview.getByRole("rowheader", { name: /^Every lead in one place/ })).toBeVisible();
    await expect(growthPreview.getByRole("rowgroup").filter({ hasText: "Your new platform" })).toContainText("$1,000.00");
    await expect(growthPreview).toContainText("Setup per location: $2,500.00");
    // The summary card follows too
    await expect(page.getByRole("article", { name: "Growth" })).toContainText("$1,497a month per location"); // whole dollars (fix round 1, M4)
    // Recommend Starter: its preview takes the badge, and so will the proposals sent from now on.
    await openPart(page, "Starter");
    await starter.getByLabel("Recommend this plan on proposals").check();
    await expect(starterPreview.getByText("Recommended", { exact: true })).toBeVisible();
    await expect(page.getByText("Recommended", { exact: true })).toHaveCount(1);
    await expect(page.getByRole("article", { name: "Starter" })).toContainText("Recommended on proposals");
    await openPart(page, "Terms");
    await page.getByLabel("Booking link").fill("https://cal.example.com/e2e");
    await page.getByLabel("Reply email").fill("e2e-proposals@example.com");
    await page.getByRole("button", { name: "Save plans and prices" }).click();
    // a failed save opens the first part with a field in error: Growth's line prices
    await expect(growth.getByText("The line prices add up to $1,000.00; the monthly fee is $1,497.00. Make them equal.")).toBeVisible();
    await growth.getByLabel("Monthly price per location ($)").first().fill("1497");
    await expect(check(growth)).toHaveText("Lines add up to $1,497.00 of $1,497.00 a month. They match.");
    await page.getByRole("button", { name: "Save plans and prices" }).click();
    await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
    await page.reload();
    await hydrated(page);
    await openPart(page, "Starter");
    await expect(starter.getByLabel("Monthly fee per location ($)")).toHaveValue("497.00");
    await expect(starter.getByLabel("Recommend this plan on proposals")).toBeChecked(); // saved with the plans
    await openPart(page, "Growth");
    await expect(growth.getByLabel("Monthly price per location ($)").first()).toHaveValue("1497.00");
    await expect(growth.getByLabel("Module").first()).toHaveValue("crm");
    await expect(growth.getByLabel("Recommend this plan on proposals")).not.toBeChecked();
    await openPart(page, "Annual prepay");
    await expect(page.getByLabel("Annual prepay discount (%)")).toHaveValue("16.67");
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Plans and prices", exact: true })).toHaveAttribute("aria-current", "page");

    // Adding a row moves focus into it; removing one updates the total and moves focus to the next row, or to "Add a line" (PG12).
    await openPart(page, "Growth");
    const total = check(growth);
    await growth.getByRole("button", { name: "Add a line" }).first().click();
    await expect(growth.getByLabel("Module").nth(2)).toBeFocused(); // the saved line, the blank line, then the new one
    await growth.getByLabel("Monthly price per location ($)").nth(1).fill("3");
    await expect(total).toHaveText("Lines add up to $1,500.00 of $1,497.00 a month. $3.00 over the fee.");
    await growth.getByRole("button", { name: "Remove line 2", exact: true }).click();
    await expect(total).toHaveText("Lines add up to $1,497.00 of $1,497.00 a month. They match.");
    await expect(growth.getByLabel("Module").nth(1)).toBeFocused(); // the line that was third is now second
    await growth.getByRole("button", { name: "Remove line 2", exact: true }).click();
    await expect(growth.getByRole("button", { name: "Add a line" }).first()).toBeFocused();
    await growth.getByRole("button", { name: "Add a group" }).click();
    await expect(growth.getByLabel("Group title").nth(2)).toBeFocused();
    await growth.getByRole("button", { name: "Remove group 3", exact: true }).click();
    await expect(growth.getByRole("button", { name: "Add a group" })).toBeFocused();
    await expect(total).toHaveText("Lines add up to $1,497.00 of $1,497.00 a month. They match."); // nothing above was saved

    // A group with typed lines asks before it goes, with focus on No; No keeps it and hands focus back (P3).
    await growth.getByRole("button", { name: "Add a group" }).click();
    const third = growth.getByRole("group", { name: "Group 3", exact: true });
    await third.getByLabel("Title", { exact: true }).fill("Kept for now");
    await growth.getByRole("button", { name: "Remove group 3", exact: true }).click();
    const question = growth.getByRole("group", { name: "Remove group 3 and its lines?" });
    await expect(question.getByRole("button", { name: "No", exact: true })).toBeFocused();
    await question.getByRole("button", { name: "No", exact: true }).click();
    await expect(growth.getByRole("button", { name: "Remove group 3", exact: true })).toBeFocused();
    await expect(third.getByLabel("Title", { exact: true })).toHaveValue("Kept for now");
    await growth.getByRole("button", { name: "Remove group 3", exact: true }).click();
    await question.getByRole("button", { name: "Yes, remove" }).click();
    await expect(growth.getByRole("button", { name: "Add a group" })).toBeFocused();
    await expect(growth.getByLabel("Group title")).toHaveCount(2);

    // Unticking the box clears the mark (not saved here): with none marked, both Option A previews carry the badge, Starter's none.
    await hydrated(page);
    await openPart(page, "Starter");
    await starter.getByLabel("Recommend this plan on proposals").uncheck();
    await expect(page.getByText("Recommended", { exact: true })).toHaveCount(2);
    await expect(starterPreview.getByText("Recommended", { exact: true })).toHaveCount(0);
    // A box per plan, in reading order: with Starter marked, Tab from Growth's Name reaches Growth's box, and Space moves the mark there.
    await starter.getByLabel("Recommend this plan on proposals").check();
    await openPart(page, "Growth");
    await growth.getByLabel("Name", { exact: true }).focus();
    await page.keyboard.press("Tab");
    await expect(growth.getByLabel("Recommend this plan on proposals")).toBeFocused();
    await page.keyboard.press("Space");
    await expect(growth.getByLabel("Recommend this plan on proposals")).toBeChecked();
    await expect(page.getByText("Recommended", { exact: true })).toHaveCount(1);
    await openPart(page, "Starter");
    await expect(starter.getByLabel("Recommend this plan on proposals")).not.toBeChecked();
    await starter.getByLabel("Recommend this plan on proposals").check();
    await axe(page);

    // Plan texts a prospect reads carry the reminder (M2).
    await openPart(page, "Growth");
    await expect(growth.getByLabel("Usage")).toHaveAccessibleDescription("No promises of revenue, jobs or return.");
    await expect(growth.getByLabel("What it does").first()).toHaveAccessibleDescription("No promises of revenue, jobs or return.");

    // After a removal only the errors on groups and lines are hidden; any other error stays until the next save (P1).
    const second = growth.getByRole("group", { name: "Group 2", exact: true });
    await openPart(page, "Terms");
    await page.getByLabel("Pilot (days)").fill("two weeks");
    await openPart(page, "Growth");
    await second.getByLabel("Title", { exact: true }).fill("Half a line");
    await page.getByRole("button", { name: "Save plans and prices" }).click();
    await expect(second.getByText("Fill this in or clear the line").first()).toBeVisible(); // Growth comes first, so it is the part open
    await expect(second.getByText("Name this group or clear its lines")).toBeVisible();
    const terms = page.getByRole("listitem").filter({ has: page.getByRole("heading", { level: 3, name: "Terms" }) });
    await expect(terms.getByText("Check this", { exact: true })).toBeVisible(); // the closed part says it has an error
    await second.getByRole("button", { name: "Remove line 1", exact: true }).click();
    await expect(growth.getByText("Fill this in or clear the line")).toHaveCount(0);
    await expect(growth.getByText("Name this group or clear its lines")).toHaveCount(0);
    await openPart(page, "Terms");
    await expect(page.getByText("Enter a whole number", { exact: true })).toBeVisible();
    await expect(page.getByLabel("Pilot (days)")).toHaveAttribute("aria-invalid", "true");
  });

  test("admin reads plans and prices but cannot change them", async ({ page }) => {
    await loginWithMfa(page, admin);
    await page.goto("/agency/offer");
    await hydrated(page);
    await openPart(page, "Starter"); // View, for an admin
    await expect(page.getByRole("group", { name: "Starter" }).getByLabel("Monthly fee per location ($)")).toHaveValue("497.00"); // the owner's saved offer
    await expect(page.getByRole("group", { name: "Starter" }).getByLabel("Monthly fee per location ($)")).toBeDisabled();
    await expect(page.getByText("Only an owner can change plans and prices.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Save plans and prices" })).toHaveCount(0);
    await expect(page.getByRole("group", { name: "Starter" }).getByLabel("Recommend this plan on proposals")).toBeDisabled();
    await expect(page.getByRole("region", { name: "Preview: Starter on a proposal" }).getByText("Recommended", { exact: true })).toBeVisible();
    await expect(page.getByRole("group", { name: "Starter" }).getByLabel("Recommend this plan on proposals")).toBeChecked();
  });

  test("staff: no Plans and prices item and a 404 at /agency/offer", async ({ page }) => {
    await loginWithMfa(page, staff);
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "HQ", exact: true })).toBeVisible(); // the sidebar has rendered
    await expect(page.getByRole("link", { name: "Plans and prices" })).toHaveCount(0);
    await page.goto("/agency/offer");
    await expect(page.getByRole("heading", { level: 1, name: "We could not find that page" })).toBeVisible();
    await expect(page.getByLabel("Monthly fee per location ($)")).toHaveCount(0);
  });

  // The private link (/p/<token>), opened in fresh browser contexts with no login. The proposals are seeded straight into the database
  // from Task 6's fixture (the send screen is Task 12).
  test.describe("the private link", () => {
    const today = localDate(new Date(), "America/Chicago");
    const build = (id: number, payUrl?: string): ProposalContent =>
      buildProposal({ number: id, draft, pack: roiPack("hvac"), offer, agencyName: "E2E Agency", catalog: CATALOG, modules: live("crm", "ai_agents"), today, payUrl }).content!;
    let clientId = 0;
    let seeded: { proposalId: number; token: string };
    const deal = (name: string, company: string) =>
      seedDeal(clientId, { name, stageKey: "discovery_held", custom: {}, company, contactFirst: "Pat", contactLast: "Hartley", ownerEmail: owner.email });

    test.beforeAll(async () => {
      clientId = await createPackClient(owner, "E2E Proposals", "ai-agency");
      seeded = await seedSentProposal(clientId, await deal("Seeded HVAC", "Hartley HVAC"), owner.email, build, addDays(today, 30));
    });

    test("a link without login shows the cover, at a glance and the numbered sections, with labels, sources and the privacy headers", async ({ browser }) => {
      const page = await (await browser.newContext()).newPage();
      const response = (await page.goto(`/p/${seeded.token}`))!;
      expect(response.status()).toBe(200);
      expect(response.headers()["x-robots-tag"]).toBe("noindex, nofollow");
      expect(response.headers()["referrer-policy"]).toBe("no-referrer");
      expect(response.headers()["content-security-policy"]).toMatch(/^default-src 'self'; .*; frame-ancestors 'none'$/); // the app's policy, never framed (Task 92-2)
      expect(response.headers()["x-frame-options"]).toBe("DENY");
      test.info().annotations.push({ type: "cache-control", description: response.headers()["cache-control"] ?? "" }); // record what arrived
      expect(response.headers()["cache-control"]).toMatch(/no-store/); // dev cannot send "private" (F5); the unit test and go-live cover it
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex, nofollow");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Proposal for Hartley HVAC");
      // PG18: the dark cover holds the title, the lead line and the proposal number; the Accept page is print only.
      const cover = page.locator("article > header");
      await expect(cover.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(cover).toContainText("Up to $7,100 a month at stake (estimate)");
      await expect(cover).toContainText(`Proposal#${seeded.proposalId}`);
      await expect(page.getByRole("heading", { level: 2 })).toHaveText(["At a glance", ...Object.values(SECTION_TITLES).map((t, i) => `0${i + 1} ${t}`)]);
      const glance = page.getByRole("region", { name: "At a glance" });
      await expect(glance).toContainText("$1,400 to $7,100");
      await expect(glance).toContainText("20 h to 40 h");
      for (const ends of ["Conservative $1,400 Base $7,100", "Conservative 20 h Base 40 h"]) await expect(glance).toContainText(ends); // each range bar's ends, in words
      await expect(page.getByText("Recommended", { exact: true })).toHaveCount(1);
      await expect(page.getByRole("heading", { name: "Accept" })).toBeHidden();
      for (const label of ["Your figure", "Assumption", "Computed"]) await expect(page.getByText(label, { exact: true }).first()).toBeVisible();
      // PG16: a need whose evidence is not verified keeps its row, with no reason text: the hours row, and the calls row since EN405
      await expect(page.getByRole("cell", { name: "No published figure yet", exact: true })).toHaveCount(2);
      await expect(page.getByRole("cell", { name: "No published figure yet", exact: true }).first()).toBeVisible();
      await expect(page.getByText("Hours saved are an assumption until your team logs them")).toHaveCount(0);
      await expect(page.getByRole("link", { name: "Source 1", exact: true }).first()).toHaveAttribute("href", "#source-1");
      expect(await page.evaluate(() => [...document.scripts].filter((s) => s.src && new URL(s.src).origin !== location.origin).length)).toBe(0);
    });

    // Task 25: a proposal sent with "Pay the setup fee" offers the setup fee's Stripe payment link first; card details stay on Stripe's page
    test("the public proposal shows Pay the setup fee", async ({ browser }) => {
      const url = "https://buy.stripe.com/test_e2e_setup_fee";
      const paid = await seedSentProposal(clientId, await deal("Pay setup", "Pay Co"), owner.email, (id) => build(id, url), addDays(today, 30));
      const page = await (await browser.newContext()).newPage();
      await page.goto(`/p/${paid.token}`);
      const pay = page.getByRole("link", { name: "Pay the setup fee" });
      await expect(pay).toBeVisible();
      await expect(pay).toHaveAttribute("href", url);
      await expect(page.locator(".pv-actions a").first()).toHaveText("Pay the setup fee");
      // one sent without a link has no such button
      await page.goto(`/p/${seeded.token}`);
      await expect(page.getByRole("link", { name: "Book a call" })).toBeVisible();
      await expect(page.getByRole("link", { name: "Pay the setup fee" })).toHaveCount(0);
    });

    test("a request without scripts records no visit; the browser's open records one, with a timeline entry and a follow-up task", async ({ browser, request }) => {
      // its own proposal on its own deal, so no other test's open of the shared link can count here (F6)
      const own = await seedSentProposal(clientId, await deal("Visit count", "Visit Co"), owner.email, build, addDays(today, 30));
      expect((await request.get(`/p/${own.token}`)).status()).toBe(200);
      expect((await proposalState(own.proposalId)).visit_count).toBe(0);
      const page = await (await browser.newContext()).newPage();
      await page.goto(`/p/${own.token}`);
      await expect.poll(async () => (await proposalState(own.proposalId)).visit_count).toBe(1);
      const state = await proposalState(own.proposalId);
      expect(state.activities).toContain("Proposal v1 opened (visit 1)");
      expect(state.tasks.map((t) => t.title)).toEqual(["Proposal opened: follow up"]);
      await page.reload();
      await page.waitForTimeout(1_000);
      expect((await proposalState(own.proposalId)).visit_count).toBe(1);
    });

    test("a dead link answers 404 with the one message: malformed, unknown, turned off, expired or replaced", async ({ browser, request }) => {
      // Each change on its own proposal and deal, live (200, fetched without scripts) until the change.
      const dead: { proposalId: number; token: string }[] = [];
      for (const change of [{ revoked: true }, { expired: true }, { replaced: true }] as const) {
        const name = Object.keys(change)[0]!;
        const seededLink = await seedSentProposal(clientId, await deal(`Link ${name}`, `${name} Co`), owner.email, build, addDays(today, 30));
        expect((await request.get(`/p/${seededLink.token}`)).status(), `${name}, before`).toBe(200);
        await setProposalLink(seededLink.proposalId, change);
        dead.push(seededLink);
      }
      const page = await (await browser.newContext()).newPage();
      for (const token of ["abc", "Trifecta_proposal-link_fixture_token_000009", ...dead.map((d) => d.token)]) {
        expect((await page.goto(`/p/${token}`))!.status(), token).toBe(404);
        await expect(page.getByRole("heading", { level: 1 })).toHaveText("Link not active");
        await expect(page.getByText(DEAD_LINK_MESSAGE)).toBeVisible();
        await expect(page.locator("main")).toHaveText(`Link not active${DEAD_LINK_MESSAGE}`); // the same page for every dead link
      }
      for (const { proposalId } of dead) expect((await proposalState(proposalId)).visit_count).toBe(0);
    });

    test("at 320 and 375 px nothing scrolls sideways; print shows the Accept page, hides the buttons and prints source links; the PDF has pages and no link", async ({ browser }) => {
      const page = await (await browser.newContext({ viewport: { width: 375, height: 812 } })).newPage();
      await page.goto(`/p/${seeded.token}`);
      await expect(page.getByRole("button", { name: "Download PDF" })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.setViewportSize({ width: 320, height: 800 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.emulateMedia({ media: "print" });
      await expect(page.getByRole("button", { name: "Download PDF" })).toBeHidden();
      await expect(page.getByRole("link", { name: "Book a call" })).toBeHidden();
      await expect(page.getByRole("link", { name: "Back to the text" }).first()).toBeHidden();
      await expect(page.getByText("https://www.homeadvisor.com/cost/heating-and-cooling", { exact: true }).first()).toBeVisible(); // Source 1 since EN405
      const accept = page.getByRole("region", { name: "Accept" });
      await expect(accept).toBeVisible();
      await expect(accept).toContainText("Tick one plan, sign and date this page, and send it back to E2E Agency.");
      await expect(accept.locator("strong").filter({ hasText: /^Option [AB]: / })).toHaveText(["Option A: Growth", "Option B: Starter"]); // one box each
      for (const line of ["Signature", "Name and title", "Date"]) await expect(accept.getByText(line, { exact: true })).toBeVisible();
      // PG19, the guard against a printed URL: no page has a margin, so the browser has no room for its own header or footer (the URL,
      // and so the token). The running footer is the page's own, fixed to every page, and names the proposal with nothing else.
      const margins = await page.evaluate(() => [...document.styleSheets].flatMap((s) => [...s.cssRules]).filter((r) => r instanceof CSSPageRule).map((r) => r.style.margin));
      expect(margins.length).toBeGreaterThan(0);
      for (const margin of margins) expect(margin).toBe("0px");
      const footer = page.locator(".pv-runFoot");
      await expect(footer).toBeVisible();
      await expect(footer).toHaveCSS("position", "fixed");
      await expect(footer).toHaveText(`Trifecta · Proposal #${seeded.proposalId}`);
      expect(await footer.textContent()).not.toMatch(/https?:|\/p\/|localhost/);
      expect(await footer.textContent()).not.toContain(seeded.token);
      // A real PDF: the cover, the glance, the sections and the Accept page are at least 4 pages. Its text is compressed, so the byte
      // check below sees only what stays readable (link annotations and document metadata): neither may hold the link or its token.
      await page.setViewportSize({ width: 1280, height: 800 });
      const pdf = (await page.pdf({ preferCSSPageSize: true, printBackground: true })).toString("latin1");
      expect(pdf.match(/\/Type\s*\/Page(?!s)/g)?.length ?? 0).toBeGreaterThanOrEqual(4);
      expect(pdf).not.toContain(seeded.token);
      expect(pdf).not.toContain(`${new URL(APP_URL).host}/p/`);
    });

    test("the page passes an axe WCAG 2.2 AA scan, in the light theme even with the dark cookie", async ({ browser }) => {
      const plain = await (await browser.newContext()).newPage();
      await plain.goto(`/p/${seeded.token}`);
      const light = await plain.locator("[data-proposal]").evaluate((e) => getComputedStyle(e).backgroundColor);
      const context = await browser.newContext();
      await context.addCookies([{ name: "theme", value: "dark", url: APP_URL }]);
      const page = await context.newPage();
      await page.goto(`/p/${seeded.token}`);
      await expect(page.locator("html")).toHaveClass(/\bdark\b/); // the cookie took effect, so the light theme below is the page's own
      expect(await page.locator("[data-proposal]").evaluate((e) => getComputedStyle(e).backgroundColor)).toBe(light);
      // Around the page too: the document's color scheme (scrollbar, overscroll) and the body behind it stay light.
      expect(await page.evaluate(() => [getComputedStyle(document.documentElement).colorScheme, getComputedStyle(document.body).backgroundColor])).toEqual(["light", light]);
      await axe(page);
    });

    test("what-if: a slider recomputes in the browser, labelled Your what-if; the sent figures stay and nothing is saved", async ({ browser }) => {
      const page = await (await browser.newContext()).newPage();
      await page.goto(`/p/${seeded.token}`);
      await page.waitForLoadState("networkidle"); // the view beacon has gone out
      await hydrated(page);
      const before = await proposalState(seeded.proposalId);
      const writes: string[] = [];
      page.on("request", (r) => {
        if (r.method() !== "GET") writes.push(r.url());
      });
      const panel = page.getByRole("region", { name: "Try your own numbers" });
      await expect(panel).toContainText("No what-if yet.");
      await panel.getByLabel("Inbound calls per month").fill("750");
      await expect(panel).toContainText("Your what-if $2,244 to $10,773 (Assumption), sent $1,496 to $7,182 (Assumption)");
      await expect(page.getByRole("region", { name: "At a glance" })).toContainText("$1,400 to $7,100"); // the frozen headline is untouched
      expect(writes).toEqual([]);
      expect(await proposalState(seeded.proposalId)).toEqual(before);
      // The keyboard moves a slider too, its value in words; hours are costed at the shown wage.
      const hours = panel.getByLabel("Office hours saved per month");
      await hours.focus();
      await page.keyboard.press("ArrowLeft");
      await expect(hours).toHaveAttribute("aria-valuetext", "39 hours");
      await expect(panel).toContainText("Hours given back: Your what-if 39 h, sent 20 h to 40 h (Assumption)"); // the prospect's hours; ours as sent
      await expect(panel).toContainText("Time value: Your what-if $780 to $975 (Assumption), sent $400 to $1,000 (Assumption)"); // our assumed wage
      await expect(panel.getByText("Your figure", { exact: true })).toHaveCount(2);
      // At 320 px the panel fits without scrolling sideways.
      await page.setViewportSize({ width: 320, height: 800 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.setViewportSize({ width: 1280, height: 720 });
      await panel.getByRole("button", { name: "Back to the sent figures" }).click();
      await expect(panel).toContainText("No what-if yet.");
      await panel.getByLabel("Inbound calls per month").fill("750");
      await page.reload();
      await expect(page.getByRole("region", { name: "Try your own numbers" })).toContainText("No what-if yet.");
      await page.emulateMedia({ media: "print" });
      await expect(page.getByRole("region", { name: "Try your own numbers" })).toBeHidden();
      await page.emulateMedia({ media: "screen" });
      await axe(page);
    });
  });

  // The editor on the deal and the send screen (Task 12), on this spec's own client, deal and the owner's saved plans and prices (test 1).
  test.describe("the editor and the send", () => {
    let clientId = 0;
    let dealId = 0;
    let link = "";
    const LINK = /\/p\/[A-Za-z0-9_-]{43}$/;

    test.beforeAll(async () => {
      clientId = await createPackClient(owner, "E2E Proposal Editor", "ai-agency");
      await assignClients(staffEmail, [clientId]); // so the staff checks test the role, not a missing assignment (rulings TR6, A20)
      dealId = await seedDeal(clientId, {
        name: "Hartley HVAC replacement",
        stageKey: "discovery_held",
        custom: { industry: "HVAC", locations: 2, monthly_inbound_calls: 500, average_job_value: 35_000 },
        company: "Hartley HVAC",
        contactFirst: "Pat",
        contactLast: "Hartley",
        ownerEmail: owner.email,
      });
    });

    test("owner creates a proposal from the deal, previews it, sends it and copies the link", async ({ page, context }) => {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await loginWithMfa(page, owner);
      await page.goto(`/clients/${clientId}/opportunities/${dealId}`);
      await hydrated(page);
      const section = page.getByRole("region", { name: "Proposal" });
      await expect(section).toContainText("No proposal yet.");
      await section.getByRole("link", { name: "Create proposal" }).click();
      await expect(page).toHaveURL(/\/proposal$/);
      await hydrated(page);
      await expect(page.getByLabel("Business name")).toHaveValue("Hartley HVAC");
      await expect(page.getByLabel("Person's name")).toHaveValue("Pat Hartley");
      await expect(page.getByLabel("Locations")).toHaveValue("2");
      await expect(page.getByLabel("Inbound calls per month")).toHaveValue("500");
      await expect(page.getByLabel("Value of a recovered job ($)")).toHaveValue("350.00");
      const preview = page.getByRole("region", { name: "Preview" });
      await expect(preview.getByRole("heading", { name: "Money you could recover (estimate)" })).toBeVisible();
      // PG16: the team sees a need's unverified reason, marked; the preview shows the prospect's words instead.
      await expect(page.getByRole("group", { name: "Needs without a published figure" })).toContainText("Hours saved are an assumption until your team logs them");
      await expect(page.getByRole("group", { name: "Needs without a published figure" })).toContainText("Not shown to the prospect: source not verified");
      // re-review R-3: the calls reason was read on a call-tracking vendor's page (EN405), and the team is told so
      await expect(page.getByRole("group", { name: "Needs without a published figure" }).getByRole("listitem").filter({ hasText: "52% of home-services callers reach a person" }))
        .toContainText("Not shown to the prospect: a vendor's own figure, so not cited");
      await expect(preview.getByRole("cell", { name: "No published figure yet", exact: true })).toHaveCount(2); // hours, and calls since EN405
      // PG5b and PG8: every HVAC estimate rests on an assumption, so it stays out until it is switched on; the editor asks for the figures.
      const assumed = page.getByRole("group", { name: "Estimates on our assumptions" });
      await expect(assumed).toContainText("What is their figure for share of calls not reaching a person?");
      await expect(preview.getByRole("heading", { name: "When these ship (not counted)" })).toHaveCount(0);
      await assumed.getByLabel('Show "Calls nobody answers (mid-job, nights, summer)"').check();
      await expect(assumed).not.toContainText("What is their figure for share of calls not reaching a person?");
      await expect(preview.getByRole("heading", { name: "When these ship (not counted)" }).first()).toBeVisible();
      // With the wage shown, the time estimate's one switch also shows its dollars on our assumed wage, and says so (PG3).
      await page.getByLabel("Show the hourly wage in the proposal").check();
      await expect(assumed.getByLabel('Show "Office hours on phones, reminders and follow-up" and its dollar value on our assumed hourly wage')).toBeVisible();
      await page.getByLabel("Show the hourly wage in the proposal").uncheck();
      await expect(preview.getByText("Total per location, per month").first()).toBeVisible(); // the saved Growth and Starter lines (Task 10)
      await expect(preview.locator(".pv-rec .pv-planH")).toHaveText("Option B: Starter"); // the plan the owner recommends on Plans and prices
      await expect(page.getByRole("button", { name: "Send proposal" })).toBeDisabled(); // nothing saved yet
      // Current tools: a per-user price times the quantity; a tool priced per account stays at 1; a price we cannot cite needs theirs.
      await page.getByRole("button", { name: "Add a tool" }).click();
      const tool = page.getByRole("group", { name: "Tool 1" });
      const pick = tool.getByLabel("Tool", { exact: true });
      await expect(pick).toBeFocused();
      await pick.selectOption("nextiva-engage");
      await tool.getByLabel("Quantity").fill("3");
      await expect(tool.getByText("$75 a month")).toBeVisible();
      await pick.selectOption("highlevel-ai-employee-growth");
      await expect(tool.getByLabel("Quantity")).toBeDisabled();
      await expect(tool.getByLabel("Quantity")).toHaveValue("1");
      await expect(tool.getByText("$50 a month")).toBeVisible();
      await pick.selectOption("hubspot-customer-platform-starter");
      await expect(tool.getByText("Your figure needed", { exact: true })).toBeVisible();
      await expect(tool).toContainText("Price not checked: enter what they pay."); // EN406: a catalog row with no price we can cite
      await expect(page.getByRole("list", { name: "Before you send" })).toContainText("Enter what they pay for HubSpot (Customer Platform Starter)");
      await tool.getByRole("button", { name: "Remove tool 1" }).click();
      await expect(page.getByRole("button", { name: "Add a tool" })).toBeFocused();
      // The builder's figure errors show under their fields as they are typed, and block the send.
      const before = page.getByRole("list", { name: "Before you send" });
      const hours = page.getByLabel("Staff hours a month on phones and follow-up");
      await hours.fill("lots");
      await expect(page.getByText("Enter a number, 0 or more")).toBeVisible();
      await expect(hours).toHaveAttribute("aria-invalid", "true");
      await expect(before).toContainText("Fix the highlighted figures.");
      await hours.fill("");
      const mct = { date: page.getByLabel("Test date"), placed: page.getByLabel("Calls placed"), answered: page.getByLabel("Calls answered") };
      await mct.date.fill(addDays(localDate(new Date(), "America/Chicago"), 2));
      await mct.placed.fill("10");
      await mct.answered.fill("4");
      await expect(page.getByText("The test date cannot be after today.")).toBeVisible();
      for (const input of Object.values(mct)) await input.fill("");
      await expect(before).not.toContainText("Fix the highlighted figures.");
      await page.getByLabel("Note", { exact: true }).fill("Version one note"); // exact: the preview's aside "A note from …" also matches once a note exists (F27)
      await page.getByRole("button", { name: "Save proposal" }).click();
      await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Send proposal" }).click();
      await expect(page.getByText("Sent version 1.")).toBeVisible();
      const field = page.getByLabel("Proposal link");
      await expect(field).toHaveValue(LINK);
      link = await field.inputValue();
      await page.getByRole("button", { name: "Copy link" }).click();
      await expect(page.getByText("Copied.", { exact: true })).toBeVisible();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);
      await page.goto(`/clients/${clientId}/opportunities/${dealId}`);
      await expect(page.getByRole("region", { name: "Proposal" })).toContainText(/Sent v1 \w{3} \d{1,2}, valid until \w{3} \d{1,2}; not opened yet/);
      await expect(page.getByRole("region", { name: "History" })).toContainText("Proposal v1 sent");
      await expect(page.getByRole("region", { name: "Details" })).toContainText("Proposal sent");
    });

    test("the link shows version 1, then version 2 after the next send", async ({ page, browser }) => {
      const prospect = await (await browser.newContext()).newPage();
      await prospect.goto(link);
      await expect(prospect.getByText("Version one note")).toBeVisible();
      await loginWithMfa(page, owner);
      await page.goto(`/clients/${clientId}/opportunities/${dealId}/proposal`);
      await hydrated(page);
      await expect(page.getByLabel("Note", { exact: true })).toHaveValue("Version one note"); // the saved draft, not a new prefill
      await page.getByLabel("Note", { exact: true }).fill("Version two note");
      await expect(page.getByRole("button", { name: "Send proposal" })).toBeDisabled();
      await expect(page.getByText("Save your changes before sending")).toBeVisible();
      await page.getByRole("button", { name: "Save proposal" }).click();
      await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Send proposal" }).click();
      await expect(page.getByText("The link you already shared now shows version 2.")).toBeVisible();
      await expect(page.getByLabel("Proposal link")).toHaveCount(0); // the link stays the same, so it is not shown again
      await prospect.reload();
      await expect(prospect.getByText("Version two note")).toBeVisible();
      await expect(prospect.getByText("Version one note")).toHaveCount(0);
      await expect(page.getByRole("region", { name: "Sent versions" }).locator("summary")).toHaveText([/^Version 2, sent \w{3} \d{1,2}, valid until \w{3} \d{1,2}$/, /^Version 1, sent /]);
    });

    test("turning the link off shows the message; a new link works and the old one stays dead", async ({ page, browser }) => {
      await loginWithMfa(page, owner);
      await page.goto(`/clients/${clientId}/opportunities/${dealId}`);
      await hydrated(page);
      const section = page.getByRole("region", { name: "Proposal" });
      await section.getByRole("button", { name: "Turn off link" }).click();
      await expect(section.getByText("Link turned off.", { exact: true })).toBeVisible();
      await expect(section.getByRole("button", { name: "New link" })).toBeFocused(); // the button pressed is gone
      await expect(section).toContainText("; link turned off");
      await expect(section.getByRole("button", { name: "Turn off link" })).toHaveCount(0);
      const prospect = await (await browser.newContext()).newPage();
      expect((await prospect.goto(link))!.status()).toBe(404);
      await expect(prospect.getByText(DEAD_LINK_MESSAGE)).toBeVisible();
      await hydrated(page);
      await section.getByRole("button", { name: "New link" }).click();
      await expect(section.getByText("New link made. Copy it below.", { exact: true })).toBeVisible();
      const field = section.getByLabel("Proposal link");
      await expect(field).toHaveValue(LINK);
      const fresh = await field.inputValue();
      expect(fresh).not.toBe(link);
      await expect(section.getByRole("button", { name: "Turn off link" })).toBeVisible(); // on again
      expect((await prospect.goto(fresh))!.status()).toBe(200);
      await expect(prospect.getByText("Version two note")).toBeVisible();
      expect((await prospect.goto(link))!.status()).toBe(404);
      await expect(prospect.getByText(DEAD_LINK_MESSAGE)).toBeVisible();
    });

    test("a saved draft that cannot be read is filled in from the deal again and must be saved before sending", async ({ page }) => {
      const today = localDate(new Date(), "America/Chicago");
      const other = await seedDeal(clientId, { name: "Unreadable draft", stageKey: "discovery_held", custom: { industry: "HVAC" }, company: "Draft Co", contactFirst: "Sam", contactLast: "Lee", ownerEmail: owner.email });
      // Its draft is the column default {}, which draftSchema refuses.
      const build = (id: number) => buildProposal({ number: id, draft, pack: roiPack("hvac"), offer, agencyName: "E2E Agency", catalog: CATALOG, modules: live("crm"), today }).content!;
      await seedSentProposal(clientId, other, owner.email, build, addDays(today, 30));
      await loginWithMfa(page, owner);
      await page.goto(`/clients/${clientId}/opportunities/${other}/proposal`);
      await hydrated(page);
      const notice = page.getByText("The saved draft could not be read, so the form was filled in from the deal again. Save to keep it.");
      await expect(notice).toBeVisible();
      await expect(page.getByLabel("Business name")).toHaveValue("Draft Co");
      await expect(page.getByRole("button", { name: "Send proposal" })).toBeDisabled();
      await expect(page.getByText("Save your changes before sending")).toBeVisible();
      await page.getByRole("button", { name: "Save proposal" }).click();
      await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
      await expect(notice).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Send proposal" })).toBeEnabled();
    });

    // Audit Task 14 (spec §10): a reviewed audit of the deal's business (seeded as the review freezes one: the frozen report, a tool it saw)
    // feeds the proposal. The editor's "Use audit findings" puts its gaps first and its tool in Current tools; the send reads the audit
    // again through row-level security, and the prospect reads What we found as section 01, each gap labelled Seen with its source.
    test("the proposal editor uses the audit findings and the sent proposal shows What we found first", async ({ page, browser }) => {
      const deal = await seedDeal(clientId, { name: "Bright Air deal", stageKey: "discovery_held", custom: { industry: "HVAC" }, company: "Bright Air", contactFirst: "Kim", contactLast: "Ng", ownerEmail: owner.email });
      const BOOK = "We did not find a way to book online on the 4 pages we read.";
      const CALL = "Our call on Oct 20, 2026 at 2:14 pm rang out.";
      const report = {
        v: 1, business: "Bright Air", url: "https://bright-e2e.example/", city: null, checked_on: "2026-10-20", prepared_by: "E2E Agency",
        glance: { gaps: 2, save: null, largest_gain: null }, needs: [], gains: [], not_checked: [], more: 0, method: "How we checked: what each gap names.", evidence_page: null,
        lacks: [{ n: 1, key: "call_not_answered", sentence: CALL, source: 1 }, { n: 2, key: "no_online_booking", sentence: BOOK, source: 2 }],
        save: [{ tool: "Calendly", seen_on: "bright-e2e.example", price: { value: 1000, unit: "money", kind: "sourced", source: 3 }, unit: "per seat", per_user: true, price_label: "List price", counted: true, reason: null }],
        save_total: null, save_total_unit: null,
        sources: [
          { name: "Our test calls and texts", url: null, date: "Oct 20, 2026", kind: "what we observed" },
          { name: "The pages of your site we read", url: "https://bright-e2e.example/", date: "Oct 20, 2026", kind: "what we observed" },
          { name: "Calendly Standard, list price", url: "https://calendly.com/pricing", date: "Oct 8, 2026", kind: "catalog price" },
        ],
      };
      localQuery(`
        with a as (insert into public.business_audits (client_id, company_id, url, status, started_at, reviewed_at, report)
                   select o.client_id, o.company_id, 'https://bright-e2e.example/', 'done', now() - interval '1 day', now(), '${JSON.stringify(report)}'::jsonb
                   from public.opportunities o where o.id = ${deal} returning id, client_id, company_id),
             e as (insert into public.business_audit_evidence (client_id, audit_id, check_key, kind, url, captured_at)
                   select client_id, id, 'tools', 'page', 'https://bright-e2e.example/', now() - interval '1 day' from a returning id, client_id, audit_id)
        insert into public.business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, tool, evidence_ids, measured_at)
        select e.client_id, e.audit_id, a.company_id, 'tools', 'tool_seen', 'info', 1, 'We saw a booking tool on your home page.',
               '{"name":"Calendly","catalog":"Calendly"}'::jsonb, array[e.id], now() - interval '1 day' from e, a
        union all
        select e.client_id, e.audit_id, a.company_id, 'tools', 'tool_seen', 'info', 1, 'We saw a field-service tool on your home page.',
               '{"name":"ServiceTitan","catalog":"ServiceTitan"}'::jsonb, array[e.id], now() - interval '1 day' from e, a returning id`);
      await loginWithMfa(page, owner);
      await page.goto(`/clients/${clientId}/opportunities/${deal}/proposal`);
      await hydrated(page);
      const check = page.getByRole("group", { name: "Business check" });
      await check.getByRole("button", { name: /^Use audit findings \(reviewed \w{3} \d{1,2}, \d{4}\)$/ }).click();
      // EN406: every tool it saw, the one the report did not price too, which asks for the prospect's figure
      await expect(check.getByRole("status")).toHaveText("Added 2 findings and 2 tools from the audit. Save to keep them.");
      await expect(check.getByRole("button", { name: "Stop using the audit findings" })).toBeFocused(); // the button pressed is gone
      await expect(check).toContainText("Using 2 findings from the audit.");
      await expect(page.getByRole("group", { name: "Tool 1" }).getByLabel("Tool", { exact: true })).toHaveValue("calendly-standard");
      const unpriced = page.getByRole("group", { name: "Tool 2" });
      await expect(unpriced.getByLabel("Tool", { exact: true })).toHaveValue("servicetitan-starter-essentials-the-works");
      await expect(unpriced).toContainText("Price not checked: enter what they pay.");
      await unpriced.getByLabel("Monthly cost per unit ($)").fill("250");
      const preview = page.getByRole("region", { name: "Preview" });
      await expect(preview.getByRole("heading", { level: 3 }).nth(1)).toHaveText("01 What we found");
      await axe(page);
      await page.getByRole("button", { name: "Save proposal" }).click();
      await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Send proposal" }).click();
      await expect(page.getByText("Sent version 1.")).toBeVisible();
      const sent = await page.getByLabel("Proposal link").inputValue();

      const prospect = await (await browser.newContext()).newPage();
      await prospect.goto(sent);
      await hydrated(prospect);
      const headings = prospect.getByRole("heading", { level: 2 });
      await expect(headings.nth(1)).toHaveText("01 What we found");
      await expect(headings.nth(2)).toHaveText("02 What you need and why");
      const found = prospect.getByRole("region", { name: "01 What we found" });
      // EN407: each item reads its own day, the sentence none
      await expect(found).toContainText("What we observed when we checked your business.");
      await expect(found.getByRole("listitem")).toHaveText([`${CALL} Seen Oct 20, 2026 Source 1`, `${BOOK} Seen Oct 20, 2026 Source 2`]);
      await expect(prospect.getByRole("region", { name: "At a glance" }).getByRole("definition").filter({ hasText: "something we observed on your site, in a test or on a public listing." })).toBeVisible();
      await expect(prospect.locator("#source-1")).toContainText("Our test calls and texts, what we observed, Oct 20, 2026");
      await expect(prospect.getByText("The figures in section 3 are estimates", { exact: false })).toBeVisible();
      await axe(prospect);
      await prospect.setViewportSize({ width: 390, height: 844 });
      expect(await prospect.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    });

    // Task AR-5 (ai-readiness-spec.md revision 2.1 §10.3; M4: the frozen report is seeded directly): a reviewed audit whose report has page 2
    // (the owner interview's readiness part, hours switch off). "Use audit findings" fills only blank figures with the owner's own (130 hours
    // a month, $22 an hour), never one typed first, and Before you send says why Time given back is left out.
    test("Use audit findings fills the blank staff hours and wage from page 2, keeps a typed one, and warns that Time given back is left out", async ({ page }) => {
      const deal = await seedDeal(clientId, { name: "Gulf Air deal", stageKey: "discovery_held", custom: { industry: "HVAC" }, company: "Gulf Air", contactFirst: "Lee", contactLast: "Park", ownerEmail: owner.email });
      const sources: SourceRef[] = [{ name: "The pages of your site we read", url: "https://gulf-e2e.example/", date: "Oct 20, 2026", kind: "what we observed" }];
      const answers: InterviewAnswers = {
        office_hours_week: 30, wage: 22, tasks: ["answering", "quotes"], hours_answering: 10, hours_quotes: 3, first_task: "quotes", business_line: "business_number",
        customer_records: "software", list_export: "yes", price_list: "yes", handover_person: "yes", kickoff: "yes", goal: "money",
      };
      const readiness = buildReadiness({ answers, business_type: "job_estimate", told_on: "Oct 20, 2026", shown: false, open_gaps: [], cite: (ref) => sources.push(ref) });
      const report = {
        v: 1, business: "Gulf Air", url: "https://gulf-e2e.example/", city: null, checked_on: "2026-10-20", prepared_by: "E2E Agency",
        glance: { gaps: 1, save: null, largest_gain: null }, needs: [], gains: [], not_checked: [], more: 0, method: "How we checked: what each gap names.", evidence_page: null,
        lacks: [{ n: 1, key: "no_online_booking", sentence: "We did not find a way to book online on the 4 pages we read.", source: 1 }],
        save: [], save_total: null, save_total_unit: null, sources, readiness,
      };
      localQuery(`
        insert into public.business_audits (client_id, company_id, url, status, started_at, reviewed_at, report)
        select o.client_id, o.company_id, 'https://gulf-e2e.example/', 'done', now() - interval '1 day', now(), '${JSON.stringify(report).replaceAll("'", "''")}'::jsonb
        from public.opportunities o where o.id = ${deal} returning id`);
      await loginWithMfa(page, owner);
      await page.goto(`/clients/${clientId}/opportunities/${deal}/proposal`);
      await hydrated(page);
      const hours = page.getByLabel("Staff hours a month on phones and follow-up");
      const wage = page.getByLabel("Hourly wage ($)");
      const check = page.getByRole("group", { name: "Business check" });
      await hours.fill("90");
      await expect(wage).toHaveValue("");
      await check.getByRole("button", { name: /^Use audit findings \(reviewed / }).click();
      await expect(check).toContainText("Using 1 finding from the audit.");
      await expect(hours).toHaveValue("90"); // typed first: kept
      await expect(wage).toHaveValue("22.00"); // blank: the owner's own wage
      // fix round 1 M2: the status names what was filled
      await expect(check.getByRole("status")).toHaveText("Added 1 finding and 0 tools from the audit. Filled in the hourly wage from the owner interview. Save to keep them.");
      const before = page.getByRole("list", { name: "Before you send" });
      await expect(before.getByRole("listitem").filter({ hasText: TIME_HOURS_HIDDEN })).toHaveText(`Check: ${TIME_HOURS_HIDDEN}`);
      // fix round 1 I1: the preview's Time given back reads the glance cell's words, never "needs your team's hours"
      const time = page.getByRole("region", { name: "Preview" }).getByRole("region", { name: new RegExp(`^\\d\\d ${SECTION_TITLES.time}$`) });
      await expect(time).toContainText(NOT_COUNTED);
      await expect(time).not.toContainText(NO_TIME);
      await axe(page);
      // used again with the staff hours cleared: they take the owner's 130 a month, and the wage now filled stays
      await hours.fill("");
      await wage.fill("31.25");
      await check.getByRole("button", { name: "Stop using the audit findings" }).click();
      await check.getByRole("button", { name: /^Use audit findings \(reviewed / }).click();
      await expect(hours).toHaveValue("130");
      await expect(wage).toHaveValue("31.25");
      await expect(check.getByRole("status")).toHaveText("Added 1 finding and 0 tools from the audit. Filled in the staff hours from the owner interview. Save to keep them.");
      await expect(before.getByRole("listitem").filter({ hasText: TIME_HOURS_HIDDEN })).toHaveCount(1);
      // the design record: the preview's Time given back in case 2, at 1440 and 390
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await expect(time).toContainText(NOT_COUNTED);
        await time.screenshot({ path: `${AR5_SHOTS}/preview-time-case-2-${width}.png`, animations: "disabled" });
      }
    });

    // FR33: the funding pack is internal, so the industry picker never offers it. Its ROI block stays in code, and the unit tests still
    // build its proposal directly (Your figure once every figure is in; only the first time estimate renders).
    test("funding is internal: the industry picker does not offer it, and offers the other industries", async ({ page }) => {
      const deal = await seedDeal(clientId, { name: "Lakeside Funding", stageKey: "discovery_held", custom: {}, company: "Lakeside Funding", contactFirst: "Ana", contactLast: "Ruiz", ownerEmail: owner.email });
      await loginWithMfa(page, owner);
      await page.goto(`/clients/${clientId}/opportunities/${deal}/proposal`);
      await hydrated(page);
      const industry = page.getByLabel("Industry");
      await expect(industry.locator('option[value="funding"]')).toHaveCount(0);
      await expect(industry.locator('option[value="credit-repair"]')).toHaveCount(0);
      expect(await industry.locator("option").allTextContents()).not.toContainEqual(expect.stringMatching(/Funding|Credit repair/));
      await expect(industry.locator('option[value="hvac"]')).toHaveCount(1);
    });

    test("admin can open the editor; staff sees no Proposal section and gets a 404 at the editor", async ({ page }) => {
      await loginWithMfa(page, admin);
      await page.goto(`/clients/${clientId}/opportunities/${dealId}/proposal`);
      await expect(page.getByRole("button", { name: "Save proposal" })).toBeVisible();
      await hydrated(page);
      await page.getByText(/^Version 2, sent /).click(); // the sent version opens, read-only
      const versions = page.getByRole("region", { name: "Sent versions" });
      await expect(versions.getByText("Version two note")).toBeVisible();
      // One h1 on the page: the preview's title is an h2, each version's an h3 under "Sent versions", and their ids and anchors are their own.
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(["Proposal: Hartley HVAC replacement"]);
      await expect(page.getByRole("region", { name: "Preview" }).getByRole("heading", { level: 2, name: "Proposal for Hartley HVAC" })).toBeVisible();
      await expect(versions.getByRole("heading", { level: 3, name: "Proposal for Hartley HVAC" })).toBeVisible();
      await expect(versions.getByRole("heading", { level: 4, name: "08 Sources", exact: true }).first()).toBeVisible();
      await expect(versions.getByRole("heading", { level: 2 })).toHaveText(["Sent versions"]);
      const cite = versions.getByRole("link", { name: "Source 1", exact: true }).first();
      await expect(cite).toHaveAttribute("href", "#v2-source-1");
      await expect(versions.locator('[id="v2-source-1"]')).toHaveCount(1);
      await expect(page.locator('[id="source-1"]')).toHaveCount(0);
      await axe(page);
      await page.context().clearCookies();
      await loginWithMfa(page, staff);
      await page.goto(`/clients/${clientId}/opportunities/${dealId}`);
      await expect(page.getByRole("region", { name: "History" })).toContainText("Proposal v2 sent"); // staff see the timeline, with no prices
      await expect(page.getByRole("region", { name: "Proposal" })).toHaveCount(0);
      await page.goto(`/clients/${clientId}/opportunities/${dealId}/proposal`);
      await expect(page.getByRole("heading", { level: 1, name: "We could not find that page" })).toBeVisible();
    });
  });
});
