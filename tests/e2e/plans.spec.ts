import { expect, type Locator, type Page, test } from "@playwright/test";
import { buildProposal, type ProposalContent } from "../../src/lib/proposals/build";
import { CATALOG } from "../../src/lib/proposals/catalog";
import { FEE_WORDS, feeMeaning, MONEY_WORDS } from "../../src/lib/funding/money";
import { OFFER_HELP } from "../../src/lib/proposals/offer";
import { addDays, localDate } from "../../src/lib/time";
import { draft, live, offer, roiPack } from "../fixtures/proposal";
import { auditRows, axe, type Credentials, fillNewClient, hydrated, loginWithMfa, openMarkFunded, openMore, openPart, openPhase, phase, script } from "./helpers";
import {
  addLocation,
  addMemberToAgency,
  assignClients,
  createMemberInEmptyAgency,
  createPackClient,
  deleteAgenciesOf,
  deleteAgency,
  deleteUserByEmail,
  enrollTotp,
  putOnPlan,
  saveOffer as seedOffer,
  seedDeal,
  seedDealMoney,
  seedFeeConsent,
  seedFundingLenders,
  seedSentProposal,
  storeFundingConfirmation,
  useAllowance,
} from "./users";

// This spec's own agency and members, each with their own TOTP factor, as proposals.spec.ts: its plans and allowances reach no other spec.
// Owner M makes the clients and edits Plans and prices; admin D reads them; staff S, assigned to the clients, reads their pages. The agency
// has no saved offer until the last tests save one, so until then the defaults apply: Starter comes with AI Plus, 1,500 written replies and
// drafts a month and 300 receptionist minutes per location.
const ownerEmail = "e2e-plans@example.com";
const adminEmail = "e2e-plans-admin@example.com";
const staffEmail = "e2e-plans-staff@example.com";
let agencyId = 0;
let owner: Credentials;
let admin: Credentials;
let staff: Credentials;
let noPlan = 0;
let nearCap = 0;
let atCap = 0;

test.describe.serial("plans and entitlements", () => {
  test.beforeAll(async () => {
    script("seed-packs");
    const created = await createMemberInEmptyAgency(ownerEmail); // names the agency, so global setup removes it after a crashed run
    agencyId = created.agencyId;
    owner = { email: ownerEmail, password: created.password, totpSecret: await enrollTotp(ownerEmail, created.password) };
    const adminMember = await addMemberToAgency(adminEmail, agencyId, "admin");
    admin = { email: adminEmail, password: adminMember.password, totpSecret: await enrollTotp(adminEmail, adminMember.password) };
    const staffMember = await addMemberToAgency(staffEmail, agencyId, "staff");
    staff = { email: staffEmail, password: staffMember.password, totpSecret: await enrollTotp(staffEmail, staffMember.password) };
    // Made after the launch backfill, so none has a plan row until putOnPlan writes one. One client for each test that counts use.
    [noPlan, nearCap, atCap] = [await createPackClient(owner, "E2E Plans none", "hvac"), await createPackClient(owner, "E2E Plans near", "hvac"), await createPackClient(owner, "E2E Plans full", "hvac")];
    await assignClients(staffEmail, [noPlan, nearCap, atCap]);
  });
  test.afterAll(async () => {
    if (agencyId) await deleteAgency(agencyId); // its clients and plans go with it
    await deleteAgenciesOf(ownerEmail); // C468: also when beforeAll timed out before it knew the agency's id
    for (const email of [staffEmail, adminEmail, ownerEmail]) await deleteUserByEmail(email);
  });

  // The notice's lines are status messages; this is the one for the written-replies allowance.
  const allowance = (page: Page) => page.getByRole("status").filter({ hasText: "Written replies and drafts" });

  test("a client with no plan keeps its contacts, pipelines and settings", async ({ page }) => {
    await putOnPlan(noPlan, { plan_key: null });
    await loginWithMfa(page, staff);
    await page.goto(`/clients/${noPlan}`);
    const menu = page.getByRole("navigation", { name: "Main" });
    for (const name of ["Home", "Contacts", "Deals", "Settings"]) await expect(menu.getByRole("link", { name, exact: true })).toBeVisible();
    await menu.getByRole("link", { name: "Contacts", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${noPlan}/contacts$`));
    await expect(page.getByRole("heading", { level: 1, name: "Contacts" })).toBeVisible();
    await menu.getByRole("link", { name: "Deals", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${noPlan}/pipelines$`));
    await expect(page.getByRole("heading", { level: 1, name: "Deals" })).toBeVisible();
    await menu.getByRole("link", { name: "Settings", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${noPlan}/settings$`));
    await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  });

  test("staff see the near-cap notice in client words", async ({ page }) => {
    await putOnPlan(nearCap, { plan_key: "starter" });
    await useAllowance(nearCap, "ai_messages", 1200);
    await loginWithMfa(page, staff);
    await page.goto(`/clients/${nearCap}`);
    await expect(allowance(page)).toHaveText("Written replies and drafts: 1,200 of 1,500 used this month.");
    await expect(page.getByRole("status").filter({ hasText: "Receptionist minutes" })).toHaveCount(0); // none of the 300 minutes used
    // Task 96e (decision 3): below 90% the notice is on Home and Plan only; from 90% the client layout carries it to every page
    await page.goto(`/clients/${nearCap}/contacts`);
    await expect(page.getByRole("heading", { level: 1, name: "Contacts" })).toBeVisible();
    await expect(allowance(page)).toHaveCount(0);
    await useAllowance(nearCap, "ai_messages", 200); // 1,400 of 1,500: past 90%
    await page.reload();
    await expect(allowance(page)).toHaveText("Written replies and drafts: 1,400 of 1,500 used this month.");
    await page.goto(`/clients/${nearCap}`);
    await expect(allowance(page)).toHaveCount(1); // once, not twice
  });

  test("at the cap the notice says when more come", async ({ page }) => {
    await putOnPlan(atCap, { plan_key: "starter" });
    await useAllowance(atCap, "ai_messages", 1500);
    await loginWithMfa(page, staff);
    await page.goto(`/clients/${atCap}`);
    await expect(allowance(page)).toHaveText("Written replies and drafts: all 1,500 for this month are used. More come on the 1st, or sooner if the plan changes.");
  });

  test("a client without an AI tier sees no notice", async ({ page }) => {
    await useAllowance(noPlan, "ai_messages", 1200); // use is counted, but with no plan there is no tier, so the cap is 0
    await putOnPlan(noPlan, { plan_key: null });
    await loginWithMfa(page, staff);
    await page.goto(`/clients/${noPlan}`);
    await expect(page.getByRole("heading", { level: 1, name: "E2E Plans none" })).toBeVisible(); // Home: the client's name (QA-1 G25)
    await expect(allowance(page)).toHaveCount(0);
  });

  // ---- Plans and prices (Task 5). The agency has no saved offer yet: the first save makes the row, and every later one changes it.
  const openOffer = async (page: Page, who: Credentials) => {
    await loginWithMfa(page, who);
    await page.goto("/agency/offer");
    await hydrated(page);
  };
  const saveOffer = async (page: Page) => {
    await page.getByRole("button", { name: "Save plans and prices" }).click();
    await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  };
  // Ruling EN368 made the calendar core, so the plan module these tests untick and price is Courses (included in every plan, like Calendar was)
  const COURSES = "Courses and membership content (Coming soon)";

  test("an owner unticks Courses from Starter, renames AI Pro, lowers a cap, prices an add-on with its setup fee and a service, and they stay after a reload", async ({ page }) => {
    await openOffer(page, owner);
    const starter = page.getByRole("group", { name: "Starter" });
    const growth = page.getByRole("group", { name: "Growth" });
    const includes = (plan: Locator) => plan.getByRole("group", { name: "What this plan includes" });
    const aiAddon = page.getByRole("group", { name: "AI add-on", exact: true });
    const courses = page.getByRole("group", { name: "Add-ons", exact: true }).getByRole("group", { name: COURSES });
    const content = page.getByRole("group", { name: "Services", exact: true }).getByRole("group", { name: "Content done for you" });

    // The launch setup: core modules read as text, every other module has a box, and a planned one says Coming soon.
    await openPart(page, "Starter"); // Task 98-4a: one part open at a time
    await expect(includes(starter)).toContainText(OFFER_HELP.includes);
    await expect(includes(starter).getByText("CRM and pipelines: Always included")).toBeVisible();
    await expect(includes(starter).getByRole("checkbox", { name: "CRM and pipelines" })).toHaveCount(0);
    await expect(includes(starter).getByLabel(COURSES)).toBeChecked();
    await expect(starter.getByLabel("AI tier included")).toHaveValue("growth");
    await expect(starter.getByLabel("AI tier included")).toHaveAccessibleDescription(OFFER_HELP.aiTier);
    await openPart(page, "Growth");
    await expect(growth.getByLabel("AI tier included")).toHaveValue("unlimited");
    await openPart(page, "AI add-on");
    await expect(aiAddon).toContainText(OFFER_HELP.aiAddon);
    await expect(aiAddon.getByLabel("Display name").nth(0)).toHaveValue("AI Plus");
    await expect(aiAddon.getByLabel("Display name").nth(1)).toHaveValue("AI Pro");
    await expect(aiAddon.getByLabel("AI messages and drafts").nth(1)).toHaveValue("5000");

    // First save: Courses leaves Starter and is sold on its own for $19.00 a month and $49.00 once; content done for you goes to $550.00.
    await openPart(page, "Starter");
    await includes(starter).getByLabel(COURSES).uncheck();
    await openPart(page, "Add-ons");
    await courses.getByLabel("Monthly price per location ($)").fill("19");
    await courses.getByLabel("One-time setup fee ($)").fill("49");
    await openPart(page, "Services");
    await content.getByLabel("Monthly price ($)").fill("550");
    await saveOffer(page);
    await page.reload();
    await hydrated(page);
    // the rows say each part in one line, before anything is opened
    await expect(page.getByRole("listitem").filter({ has: page.getByRole("heading", { level: 3, name: "Add-ons" }) })).toContainText("Courses and membership content $19 a month, $49 setup");
    await openPart(page, "Starter");
    await expect(includes(starter).getByLabel(COURSES)).not.toBeChecked();
    await openPart(page, "Growth");
    await expect(includes(growth).getByLabel(COURSES)).toBeChecked(); // only Starter changed
    await openPart(page, "Add-ons");
    await expect(courses.getByLabel("Monthly price per location ($)")).toHaveValue("19.00");
    await expect(courses.getByLabel("One-time setup fee ($)")).toHaveValue("49.00");
    await openPart(page, "Services");
    await expect(content.getByLabel("Monthly price ($)")).toHaveValue("550.00");
    await expect(content.getByLabel("Setup fee ($)")).toHaveValue("197.00"); // the launch price, saved with the rest

    // Second save: AI Pro becomes AI Max with a lower message cap per location; a blank cap means no cap.
    await openPart(page, "AI add-on");
    await aiAddon.getByLabel("Display name").nth(1).fill("AI Max");
    await aiAddon.getByLabel("AI messages and drafts").nth(1).fill("4000");
    await aiAddon.getByLabel("AI receptionist minutes").nth(1).fill("");
    await saveOffer(page);
    await page.reload();
    await hydrated(page);
    await openPart(page, "AI add-on");
    await expect(aiAddon.getByLabel("Display name").nth(1)).toHaveValue("AI Max");
    await expect(aiAddon.getByLabel("AI messages and drafts").nth(1)).toHaveValue("4000");
    await expect(aiAddon.getByLabel("AI receptionist minutes").nth(1)).toHaveValue("");
    await expect(aiAddon.getByLabel("AI messages and drafts").nth(0)).toHaveValue("1500"); // AI Plus keeps its caps
    await openPart(page, "Growth");
    await expect(growth.getByLabel("AI tier included").locator("option")).toHaveText(["None", "AI Plus", "AI Max"]);
    await expect(growth.getByLabel("AI tier included")).toHaveValue("unlimited");
    await openPart(page, "Starter");
    await expect(includes(starter).getByLabel(COURSES)).not.toBeChecked();
    await openPart(page, "Add-ons");
    await expect(courses.getByLabel("Monthly price per location ($)")).toHaveValue("19.00");

    // The Audit log names the first save (it made the row) and the second (it changed it).
    await page.goto("/agency/audit");
    const log = page.getByRole("table", { name: "Audit log entries" });
    await expect(auditRows(log, "settings.agency_offer.insert")).toContainText("Added plans and prices");
    await expect(auditRows(log, "settings.agency_offer.update")).toContainText("Changed plans and prices");
  });

  // Task 98-4 fix round 1 (I1): the save bar stays at the bottom at every width (sticky on a wide screen, pinned on a phone); tabbing down an
  // open plan never leaves the focused field under it (WCAG 2.4.11)
  test("tabbing down an open plan never leaves the focused field under the save bar, at 1440 and 390", async ({ page }) => {
    await openOffer(page, owner);
    const bar = page.locator("[data-sticky-bar]");
    for (const [width, height] of [[1440, 900], [390, 844]] as const) {
      await page.setViewportSize({ width, height });
      await openPart(page, "Growth");
      await page.getByRole("group", { name: "Growth" }).getByLabel("Name", { exact: true }).focus();
      for (let i = 0; i < 30; i++) {
        await page.keyboard.press("Tab");
        const field = await page.evaluate(() => {
          const box = document.activeElement!.getBoundingClientRect();
          return { top: box.top, bottom: box.bottom, inBar: !!document.activeElement!.closest("[data-sticky-bar]") };
        });
        const cover = (await bar.boundingBox())!;
        expect(field.inBar, `${width}: tab ${i}`).toBe(false); // the plan's own fields, not the bar
        expect(field.bottom, `${width}: tab ${i} ends above the bar`).toBeLessThanOrEqual(cover.y + 1);
      }
    }
  });

  test("changing a plan's price leaves an existing client's fee as it was", async ({ page }) => {
    const client = await createPackClient(owner, "E2E Plans fee", "hvac");
    await putOnPlan(client, { plan_key: "starter" });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${client}/settings/billing`);
    await hydrated(page);
    await page.getByLabel("Monthly fee ($)").fill("497");
    await page.getByRole("button", { name: "Save billing" }).click();
    await expect(page.getByText("Saved.", { exact: true })).toBeVisible();

    // Starter goes to $547.00: the fee and the one line that makes it up (the lines add up to the fee).
    await page.goto("/agency/offer");
    await hydrated(page);
    const starter = page.getByRole("group", { name: "Starter" });
    await openPart(page, "Starter");
    await starter.getByLabel("Monthly fee per location ($)").fill("547");
    await starter.getByLabel("Monthly price per location ($)").first().fill("547");
    await saveOffer(page);
    await page.reload();
    await hydrated(page);
    await openPart(page, "Starter");
    await expect(starter.getByLabel("Monthly fee per location ($)")).toHaveValue("547.00");

    await page.goto(`/clients/${client}/settings/billing`);
    await expect(page.getByLabel("Monthly fee ($)")).toHaveValue("497.00"); // the client keeps its fee (FR69)
    await expect(page.getByText("Plan price now: $547.00")).toBeVisible(); // the gap shows: Starter is $547.00 now (PL7)
  });

  test("a plan line on a live module the plan does not include is refused at What this plan includes, and nothing is saved", async ({ page }) => {
    await openOffer(page, owner);
    const starter = page.getByRole("group", { name: "Starter" });
    const includes = starter.getByRole("group", { name: "What this plan includes" });
    await openPart(page, "Starter");
    await starter.getByLabel("Module").first().selectOption({ label: "Lender matching, submissions and commissions" });
    await page.getByRole("button", { name: "Save plans and prices" }).click();
    await expect(page.getByText("Check the highlighted fields.", { exact: true })).toBeVisible();
    await expect(includes.getByText("This plan has a line on Lender matching, submissions and commissions but does not include it. Tick it under What this plan includes, or remove the line.")).toBeVisible();
    await expect(includes.getByRole("checkbox").first()).toBeFocused(); // the first box carries the error
    await expect(page.getByText("Saved.", { exact: true })).toHaveCount(0);
    await page.reload(); // nothing was written
    await hydrated(page);
    await openPart(page, "Starter");
    await expect(starter.getByLabel("Module").first()).toHaveValue("crm");
  });

  test("an admin sees what each plan includes and the AI add-on, read-only", async ({ page }) => {
    await openOffer(page, admin);
    const starter = page.getByRole("group", { name: "Starter" });
    const includes = starter.getByRole("group", { name: "What this plan includes" });
    const aiAddon = page.getByRole("group", { name: "AI add-on", exact: true });
    await openPart(page, "Starter"); // Task 98-4a: an admin opens a part with View
    await expect(includes.getByLabel(COURSES)).not.toBeChecked(); // the owner's saved change
    await expect(includes.getByLabel(COURSES)).toBeDisabled();
    await expect(includes.getByLabel("Lender matching, submissions and commissions")).toBeDisabled();
    await expect(starter.getByLabel("AI tier included")).toBeDisabled();
    await openPart(page, "AI add-on");
    await expect(aiAddon.getByLabel("Display name").nth(1)).toHaveValue("AI Max");
    await expect(aiAddon.getByLabel("Display name").nth(1)).toBeDisabled();
    await expect(aiAddon.getByLabel("AI messages and drafts").nth(1)).toBeDisabled();
    await openPart(page, "Add-ons");
    await expect(page.getByRole("group", { name: "Add-ons", exact: true }).getByLabel("Monthly price per location ($)").first()).toBeDisabled();
    await openPart(page, "Services");
    await expect(page.getByRole("group", { name: "Services", exact: true }).getByLabel("Monthly price ($)").first()).toBeDisabled();
    // No control of the form is left enabled but the View buttons that open its parts, and there is no way to save.
    await expect(page.locator("form").filter({ has: page.locator("#offer-starter") }).locator("input:enabled, select:enabled, textarea:enabled, button:enabled:not([aria-controls^='offer-'])")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Save plans and prices" })).toHaveCount(0);
  });

  // ---- The Plan tab (Task 6). seedOffer writes the launch setup plus the prices a test needs, so each test below reads the offer it names.
  const planTab = (clientId: number) => `/clients/${clientId}/settings/plan`;
  const tabs = (page: Page) => page.getByRole("navigation", { name: "Settings pages" });
  const MONEY = "Monthly fee ($)";
  const LENDER_HUB = "Lender matching, submissions and commissions";

  test("an admin puts a client on Starter with the lender hub add-on and AI Pro, and the fee follows the plan", async ({ page }) => {
    await seedOffer(agencyId, { addons: { lender_hub: 9700 } }); // the launch prices plus a lender hub add-on at $97.00
    const client = await createPackClient(owner, "E2E Plans starter", "hvac");
    await loginWithMfa(page, admin);
    await page.goto(`/clients/${client}/settings/billing`);
    await expect(tabs(page).getByRole("list", { name: "Plan and billing" }).getByRole("link")).toHaveText(["Plan", "Billing"]); // grouped (Task 96f)
    await expect(page.getByText("No plan price yet")).toBeVisible();
    await expect(page.getByRole("row", { name: "AI messages and drafts 0 No AI tier" })).toBeVisible(); // no plan, so no AI tier: a cap of 0
    await tabs(page).getByRole("link", { name: "Plan", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${client}/settings/plan$`));
    await hydrated(page);
    await expect(page.getByText("No plan yet: only the CRM and automations are on.")).toBeVisible();
    await expect(page.getByLabel("Trifecta's own business: everything on, no caps.")).toHaveCount(0); // owners only

    // Nothing is chosen at first: saving without a plan says so.
    await page.getByRole("button", { name: "Save the plan" }).click();
    await expect(page.getByText("Choose a plan", { exact: true })).toBeVisible();

    const starter = page.getByLabel("Starter: $497.00 a month per location");
    await starter.check();
    await expect(page.getByText("Choose a plan", { exact: true })).toHaveCount(0); // choosing a plan clears the alert
    await expect(starter).not.toHaveAttribute("aria-invalid", "true");

    // One radio per outcome (PL11): the plan's own tier is "Included in the plan", and only a tier above it is offered, as the difference.
    const aiRadios = page.locator('input[name="ai_tier"]');
    await expect(aiRadios).toHaveCount(2);
    await expect(page.getByRole("radio", { name: /^AI Plus/ })).toHaveCount(0);
    await page.getByLabel("Growth: $997.00 a month per location").check(); // Growth includes AI Pro: nothing above it
    await expect(aiRadios).toHaveCount(1);
    await expect(page.getByLabel("Included in the plan: AI Pro")).toBeChecked();
    await starter.check();

    await page.getByLabel(`${LENDER_HUB}: $97.00 a month per location`).check();
    await expect(page.getByLabel("Included in the plan: AI Plus")).toBeChecked();
    await expect(page.getByText("AI receptionist (with AI Plus): $497.00")).toBeVisible(); // the tier's setup fee, to bill by hand (PL9)
    await page.getByLabel("AI Pro instead of AI Plus: $47.00 more a month per location").check(); // the difference, per location (FR73)
    await expect(page.getByText("AI receptionist (with AI Pro): $497.00")).toBeVisible();
    await expect(page.getByLabel("Set the monthly fee to the plan price ($641.00)")).toBeChecked(); // no fee yet: the plan price is chosen at first
    await expect(page.getByText("Starter plan: $497.00")).toBeVisible(); // the plan's setup fee, to bill by hand
    await page.getByRole("button", { name: "Save the plan" }).click();
    await expect(page.getByText("Saved. The monthly fee is now the plan price.")).toBeVisible();

    // On now: the saved setup, and the AI use against AI Pro's caps for one location.
    await expect(page.getByRole("row", { name: new RegExp(`^${LENDER_HUB} Add-on`) })).toBeVisible();
    await expect(page.getByRole("row", { name: "AI receptionist AI tier, coming soon" })).toBeVisible();
    await expect(page.getByRole("row", { name: "Courses and membership content In the plan, coming soon" })).toBeVisible();
    await expect(page.getByRole("row", { name: "CRM and pipelines Core" })).toBeVisible();
    await expect(page.getByRole("row", { name: "AI messages and drafts 0 5,000" })).toBeVisible();
    await axe(page);

    // Billing: the fee followed the plan, and the plan price now is the same; its AI use too.
    await page.goto(`/clients/${client}/settings/billing`);
    await expect(page.getByLabel(MONEY)).toHaveValue("641.00");
    await expect(page.getByText("Plan price now: $641.00")).toBeVisible();
    await expect(page.getByRole("row", { name: "AI messages and drafts 0 5,000" })).toBeVisible();
    await expect(page.getByRole("row", { name: "AI receptionist minutes 0 1,500" })).toBeVisible();
    await axe(page);

    // The Audit log names what changed, in words.
    await page.goto(`/agency/audit?client=${client}`);
    const log = page.getByRole("table", { name: "Audit log entries" });
    await expect(auditRows(log, "plan.assigned")).toContainText("Changed the plan");
    await expect(auditRows(log, "plan.addon_added")).toContainText("Added an add-on");
    await expect(auditRows(log, "plan.ai_tier_set")).toContainText("Changed the AI add-on");
  });

  test("keeping the fee is chosen at first when the fee was negotiated, and a plan change then leaves it", async ({ page }) => {
    const client = await createPackClient(owner, "E2E Plans negotiated", "hvac");
    await putOnPlan(client, { plan_key: "starter" });
    await loginWithMfa(page, admin);
    await page.goto(`/clients/${client}/settings/billing`);
    await hydrated(page);
    await page.getByLabel(MONEY).fill("450");
    await page.getByRole("button", { name: "Save billing" }).click();
    await expect(page.getByText("Saved.", { exact: true })).toBeVisible();

    await page.goto(planTab(client));
    await hydrated(page);
    await expect(page.getByLabel("Keep the current fee ($450.00)")).toBeChecked(); // $450.00 is not what Starter makes ($497.00)
    await expect(page.getByLabel("Set the monthly fee to the plan price ($497.00)")).not.toBeChecked();
    await page.getByLabel(`${LENDER_HUB}: $97.00 a month per location`).check();
    await expect(page.getByLabel("Set the monthly fee to the plan price ($594.00)")).toBeVisible(); // the choice follows the add-on
    await page.getByRole("button", { name: "Save the plan" }).click();
    await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
    await expect(page.getByText("The monthly fee is now the plan price.")).toHaveCount(0);

    await page.goto(`/clients/${client}/settings/billing`);
    await expect(page.getByLabel(MONEY)).toHaveValue("450.00"); // kept
    await expect(page.getByText("Plan price now: $594.00")).toBeVisible(); // and the gap shows

    // Choosing the plan price over the negotiated fee changes it.
    await page.goto(planTab(client));
    await hydrated(page);
    await expect(page.getByLabel("Keep the current fee ($450.00)")).toBeChecked();
    await page.getByLabel("Set the monthly fee to the plan price ($594.00)").check();
    await page.getByRole("button", { name: "Save the plan" }).click();
    await expect(page.getByText("Saved. The monthly fee is now the plan price.")).toBeVisible();
    await page.goto(`/clients/${client}/settings/billing`);
    await expect(page.getByLabel(MONEY)).toHaveValue("594.00");
    await expect(page.getByText("Plan price now: $594.00")).toBeVisible();
  });

  test("an own account has no fee choice, no setup fees and no plan price, and saving its plan writes no fee", async ({ page }) => {
    const client = await createPackClient(owner, "E2E Plans own billed", "hvac");
    await putOnPlan(client, { plan_key: "starter", internal: true }); // never billed (PL10)
    await loginWithMfa(page, admin);
    await page.goto(planTab(client));
    await hydrated(page);
    await expect(page.getByLabel("Starter: $497.00 a month per location")).toBeChecked();
    await expect(page.getByRole("group", { name: "Monthly fee" })).toHaveCount(0);
    await expect(page.getByRole("group", { name: "One-time setup" })).toHaveCount(0);
    await page.getByLabel(`${LENDER_HUB}: $97.00 a month per location`).check();
    await page.getByRole("button", { name: "Save the plan" }).click();
    await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
    await page.goto(`/clients/${client}/settings/billing`);
    await expect(page.getByLabel(MONEY)).toHaveValue("0.00"); // no fee was written, so it does not count in Agency HQ's revenue
    await expect(page.getByText("Plan price now")).toHaveCount(0);
    await expect(page.getByText("No plan price yet")).toHaveCount(0);
    await expect(page.getByRole("row", { name: "AI messages and drafts 0 No cap" })).toBeVisible();
  });

  test("a Plan tab left open cannot give a fee to an account an owner has since marked as own", async ({ page }) => {
    const client = await createPackClient(owner, "E2E Plans stale tab", "hvac");
    await putOnPlan(client, { plan_key: "starter" });
    await loginWithMfa(page, admin);
    await page.goto(planTab(client));
    await hydrated(page);
    await expect(page.getByLabel("Set the monthly fee to the plan price ($497.00)")).toBeChecked(); // the tab still offers the plan fee
    await putOnPlan(client, { plan_key: "starter", internal: true }); // an owner marks the account while it is open
    await page.getByRole("button", { name: "Save the plan" }).click();
    await expect(page.getByText("Saved.", { exact: true })).toBeVisible(); // saved, and the fee was not set
    await page.goto(`/clients/${client}/settings/billing`);
    await expect(page.getByLabel(MONEY)).toHaveValue("0.00");
  });

  test("a client with more than one location keeps its fee at first, and is told why", async ({ page }) => {
    const client = await createPackClient(owner, "E2E Plans two sites", "hvac");
    await putOnPlan(client, { plan_key: "starter" });
    await addLocation(client, "Second office"); // 2 x $497.00 now
    await loginWithMfa(page, admin);
    await page.goto(planTab(client));
    await hydrated(page);
    await expect(page.getByLabel("Keep the current fee ($0.00)")).toBeChecked(); // no fee yet, but added locations are priced by hand
    await expect(page.getByLabel("Set the monthly fee to the plan price ($994.00)")).toBeVisible();
    await expect(page.getByText("Added locations are priced by hand for now: record this client's fee on Billing.")).toBeVisible();
  });

  test("staff see no Plan tab and get a 404 at its address", async ({ page }) => {
    await loginWithMfa(page, staff);
    await page.goto(`/clients/${noPlan}/settings/locations`);
    await expect(tabs(page).getByRole("link", { name: "Locations", exact: true })).toBeVisible();
    await expect(tabs(page).getByRole("link", { name: "Billing", exact: true })).toHaveCount(0);
    await expect(tabs(page).getByRole("link", { name: "Plan", exact: true })).toHaveCount(0);
    await page.goto(planTab(noPlan));
    await expect(page.getByRole("heading", { level: 1, name: "We could not find that page" })).toBeVisible();
  });

  test("only an owner sees the own-account switch, and marking one turns everything on with no caps", async ({ page }) => {
    const client = await createPackClient(owner, "E2E Plans own", "hvac");
    const own = page.getByLabel("Trifecta's own business: everything on, no caps.");
    await loginWithMfa(page, admin);
    await page.goto(planTab(client));
    await hydrated(page);
    await expect(page.getByRole("button", { name: "Save the plan" })).toBeVisible();
    await expect(own).toHaveCount(0);

    await page.context().clearCookies();
    await loginWithMfa(page, owner);
    await page.goto(planTab(client));
    await hydrated(page);
    await expect(own).not.toBeChecked();
    await expect(page.getByRole("row", { name: new RegExp(`^${LENDER_HUB} Not in the plan`) })).toBeVisible();
    await own.check();
    await page.getByRole("button", { name: "Save the own-account setting" }).click();
    await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
    await expect(page.getByText("This is Trifecta's own business account: every module is on and nothing is capped.")).toBeVisible();
    await expect(page.getByRole("row", { name: new RegExp(`^${LENDER_HUB} Own account`) })).toBeVisible();
    await expect(page.getByRole("row", { name: "AI messages and drafts 0 No cap" })).toBeVisible();
    await page.goto("/agency/audit");
    await expect(auditRows(page.getByRole("table", { name: "Audit log entries" }), "plan.internal_set").first()).toContainText("Changed the own-account setting");
  });

  // ---- New clients on a plan (Task 7). Each test reads the offer it names (seedOffer starts from the launch plans and prices), so none
  // depends on what the tests above saved.
  const PLAN_SELECT = "Plan (required)";
  const OWN_LINE = "Trifecta's own account: every module, no plan fee.";
  const INTERNAL_PACK = "Funding brokerage (internal)";
  // The New client form, filled and sent; the plan is left as it stands. Each test says where the form should lead.
  const createClient = (page: Page, name: string, pack: string) => fillNewClient(page, name, { zone: "America/Chicago", pack });
  const idFromUrl = (page: Page) => Number(/\/clients\/(\d+)/.exec(page.url())![1]);

  // A sent proposal, as seeded straight into the database (the send screen is covered by proposals.spec): the sent version is built from
  // `sent`, the saved draft is `saved`. A draft edited after the send must not change what the prospect was shown (PL13).
  const sentProposal = async (name: string, sent: Partial<typeof draft>, saved: typeof draft) => {
    const today = localDate(new Date(), "America/Chicago");
    const build = (id: number): ProposalContent =>
      buildProposal({ number: id, draft: { ...draft, ...sent }, pack: roiPack("hvac"), offer, agencyName: "E2E Agency", catalog: CATALOG, modules: live("crm", "ai_agents"), today }).content!;
    const agencyClient = await createPackClient(owner, name, "ai-agency");
    const dealId = await seedDeal(agencyClient, { name: `${name} deal`, stageKey: "discovery_held", custom: {}, company: `${name} Co`, contactFirst: "Pat", contactLast: "Hartley", ownerEmail });
    await seedSentProposal(agencyClient, dealId, ownerEmail, build, addDays(today, 30), saved);
    return `/clients/${agencyClient}/opportunities/${dealId}`;
  };
  const acceptLinks = (page: Page) => page.getByRole("region", { name: "Proposal" }).getByRole("link", { name: /^Accepted\?/ });

  test("a new client from a sent proposal lands on the sent version's Option A, not the draft's, with that plan's fee", async ({ page }) => {
    await seedOffer(agencyId, {}); // Starter $497.00, Growth $997.00, Complete $2,297.00
    // Sent with Option A Complete; the draft says Growth since (an edit after the send).
    const deal = await sentProposal("E2E Plans proposals", { option_a: "complete" }, { ...draft, option_a: "growth" });

    await loginWithMfa(page, owner);
    await page.goto(deal);
    // The sent version's Option A first, then Starter (Option B)
    await expect(acceptLinks(page)).toHaveText(["Accepted? Create the client on Complete", "Accepted? Create the client on Starter"]);
    await acceptLinks(page).first().click();
    await expect(page).toHaveURL(/\/clients\/new\?plan=complete$/);
    await hydrated(page);
    const plan = page.getByLabel(PLAN_SELECT);
    await expect(plan).toHaveValue("complete");
    await expect(plan.locator("option")).toHaveText(["Starter", "Growth", "Complete"]);
    await createClient(page, "E2E Plans accepted", "HVAC");
    await expect(page).toHaveURL(/\/clients\/\d+$/); // its Home (QA-1 G4)
    const client = idFromUrl(page);

    await page.goto(planTab(client));
    await hydrated(page);
    await expect(page.getByLabel("Complete: $2,297.00 a month per location")).toBeChecked();
    await expect(page.getByLabel("Set the monthly fee to the plan price ($2,297.00)")).toBeChecked(); // the fee followed the plan
    await expect(page.getByText("No plan yet")).toHaveCount(0);
    await page.goto(`/clients/${client}/settings/billing`);
    await expect(page.getByLabel(MONEY)).toHaveValue("2297.00");
    await expect(page.getByText("Plan price now: $2,297.00")).toBeVisible();
    await page.goto(`/agency/audit?client=${client}`);
    await expect(auditRows(page.getByRole("table", { name: "Audit log entries" }), "plan.assigned")).toContainText("Changed the plan");

    // Growth as sent: the other plan the first test could have meant
    const growth = await sentProposal("E2E Plans proposals growth", { option_a: "growth" }, { ...draft, option_a: "complete" });
    await page.goto(growth);
    await expect(acceptLinks(page)).toHaveText(["Accepted? Create the client on Growth", "Accepted? Create the client on Starter"]);
  });

  test("a sent version that names no Option A offers only Starter", async ({ page }) => {
    await seedOffer(agencyId, {});
    const deal = await sentProposal("E2E Plans breakdown", { include_options: false }, { ...draft, option_a: "growth" }); // a send without options
    await loginWithMfa(page, owner);
    await page.goto(deal);
    await expect(acceptLinks(page)).toHaveText(["Accepted? Create the client on Starter"]);
    await acceptLinks(page).click();
    await expect(page).toHaveURL(/\/clients\/new\?plan=starter$/);
  });

  test("an unknown ?plan= is ignored, Starter stays chosen, and a client made as it stands is on Starter with its fee", async ({ page }) => {
    await seedOffer(agencyId, {});
    await loginWithMfa(page, owner);
    await page.goto("/clients/new?plan=gold");
    await hydrated(page);
    await expect(page.getByLabel(PLAN_SELECT)).toHaveValue("starter");
    await page.goto("/clients/new?plan=complete&plan=growth"); // a key twice is no key
    await expect(page.getByLabel(PLAN_SELECT)).toHaveValue("starter");
    await page.goto("/clients/new?plan=complete");
    await expect(page.getByLabel(PLAN_SELECT)).toHaveValue("complete");
    await page.goto("/clients/new?plan=gold");
    await hydrated(page);
    await createClient(page, "E2E Plans default", "HVAC");
    await expect(page).toHaveURL(/\/clients\/\d+$/);
    const client = idFromUrl(page);
    await page.goto(planTab(client));
    await expect(page.getByLabel("Starter: $497.00 a month per location")).toBeChecked();
    await page.goto(`/clients/${client}/settings/billing`);
    await expect(page.getByLabel(MONEY)).toHaveValue("497.00");
  });

  test("an owner's new client on an internal pack is Trifecta's own account: no plan choice, no plan fee", async ({ page }) => {
    await loginWithMfa(page, owner);
    await page.goto("/clients/new");
    await hydrated(page);
    const plan = page.getByLabel(PLAN_SELECT);
    const pack = page.getByLabel("Industry pack (required)");
    await expect(plan).toBeVisible();
    await expect(page.getByText(OWN_LINE)).toHaveCount(0);
    await pack.selectOption({ label: INTERNAL_PACK });
    await expect(page.getByText(OWN_LINE)).toBeVisible(); // in place of the Plan select
    await expect(plan).toBeHidden();
    await axe(page);
    await pack.selectOption({ label: "HVAC" });
    await expect(page.getByText(OWN_LINE)).toHaveCount(0);
    await expect(plan).toBeVisible();
    await createClient(page, "E2E Plans own pack", INTERNAL_PACK);
    await expect(page).toHaveURL(/\/clients\/\d+$/); // the owner could mark it, so nothing needs a second look
    const client = idFromUrl(page);

    await page.goto(planTab(client));
    await expect(page.getByText("This is Trifecta's own business account: every module is on and nothing is capped.")).toBeVisible();
    await page.goto(`/clients/${client}/settings/billing`);
    await expect(page.getByLabel(MONEY)).toHaveValue("0.00"); // never a plan fee: it would count in Agency HQ's revenue
    await expect(page.getByText("Plan price now")).toHaveCount(0);
  });

  test("an admin's new client on an internal pack is created, and the Plan tab asks an owner to mark it", async ({ page }) => {
    await loginWithMfa(page, admin);
    await page.goto("/clients/new");
    await hydrated(page);
    await createClient(page, "E2E Plans own by admin", INTERNAL_PACK);
    await expect(page).toHaveURL(/\/clients\/\d+\/settings\/plan\?notice=own$/); // an admin may not mark an own account (PL003)
    const client = idFromUrl(page);
    await expect(page.getByRole("status").filter({ hasText: "The client was created. An owner must mark it as Trifecta's own account here." })).toBeVisible();
    await expect(page.getByText("No plan yet: only the CRM and automations are on.")).toBeVisible(); // no plan, so no plan fee either
    await expect(page.getByLabel("Trifecta's own business: everything on, no caps.")).toHaveCount(0); // owners only
    await page.goto(`/clients/${client}/settings/billing`);
    await expect(page.getByLabel(MONEY)).toHaveValue("0.00");
  });

  test("the Plan tab shows the New client form's notice only while it is true, and nothing for any other value", async ({ page }) => {
    const withPlan = await createPackClient(owner, "E2E Plans notice plan", "hvac");
    await putOnPlan(withPlan, { plan_key: "starter" });
    const own = await createPackClient(owner, "E2E Plans notice own", "hvac");
    await putOnPlan(own, { plan_key: null, internal: true });
    await loginWithMfa(page, owner);
    const notice = page.getByRole("status").filter({ hasText: "The client was created" });
    const PLAN_NOTICE = "The client was created, but its plan could not be set. Set it here.";
    const OWN_NOTICE = "The client was created. An owner must mark it as Trifecta's own account here.";
    // A client with no plan that is not an own account: both are true
    await page.goto(`${planTab(noPlan)}?notice=plan`);
    await expect(notice).toHaveText(PLAN_NOTICE);
    await page.goto(`${planTab(noPlan)}?notice=own`);
    await expect(notice).toHaveText(OWN_NOTICE);
    // Its plan was set since: "plan" is no longer true, "own" still is
    await page.goto(`${planTab(withPlan)}?notice=plan`);
    await expect(page.getByRole("button", { name: "Save the plan" })).toBeVisible();
    await expect(notice).toHaveCount(0);
    await page.goto(`${planTab(withPlan)}?notice=own`);
    await expect(notice).toHaveText(OWN_NOTICE);
    // An owner marked it since: neither is true
    for (const asked of ["plan", "own"]) {
      await page.goto(`${planTab(own)}?notice=${asked}`);
      await expect(page.getByText("This is Trifecta's own business account")).toBeVisible();
      await expect(notice).toHaveCount(0);
    }
    for (const other of ["gold", "toString", "__proto__"]) {
      await page.goto(`${planTab(noPlan)}?notice=${other}`);
      await expect(page.getByRole("button", { name: "Save the plan" })).toBeVisible();
      await expect(notice).toHaveCount(0);
    }
  });

  // ---- The lender hub as the first gated module (Task 8). createPackClient makes a funding client Trifecta's own account (PL6); putOnPlan
  // then puts it on Starter with no add-on, as an outside broker would be, so its lender pages lock. Staff S is assigned to it. The desktop
  // rail and the mobile menu sheet share one item list (clientNav), so the menu is checked in both.
  let lenderClient = 0;
  let lenderId = 0;
  const lenderPages = (id: number) => ["funding/lenders", `funding/lenders/${lenderId}`, "funding/programs", "funding/profile"].map((p) => `/clients/${id}/${p}`);
  const lenderMenu = async (page: Page, shown: boolean) => {
    const check = async (menu: Locator) => {
      await expect(menu.getByRole("link", { name: "Funding HQ", exact: true })).toBeVisible(); // Funding HQ stays on the pack
      for (const name of ["Lenders", "Programs", "Broker profile"]) {
        if (shown) await expect(menu.getByRole("link", { name, exact: true })).toBeVisible();
        else await expect(menu.getByRole("link", { name, exact: true })).toHaveCount(0);
      }
    };
    await check(page.locator("aside").getByRole("navigation", { name: "Main" }));
    await page.setViewportSize({ width: 375, height: 812 });
    await page.getByRole("button", { name: "Open navigation" }).click();
    await check(page.getByRole("dialog", { name: "Navigation" }).getByRole("navigation", { name: "Main" }));
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 1280, height: 720 });
  };
  const LOCKED = { level: 1, name: "Not in your plan" } as const;
  const ASK = "An owner or admin of your agency can add it.";

  test("staff see no lender pages in the menu and the locked page at a lender address", async ({ page }) => {
    lenderClient = await createPackClient(owner, "E2E Plans lender hub", "funding");
    lenderId = (await seedFundingLenders(lenderClient)).active;
    await putOnPlan(lenderClient, { plan_key: "starter" });
    await assignClients(staffEmail, [lenderClient]);
    await loginWithMfa(page, staff);
    await page.goto(`/clients/${lenderClient}/funding`);
    await expect(page.getByRole("heading", { level: 1, name: "Funding HQ" })).toBeVisible();
    await hydrated(page);
    await lenderMenu(page, false);
    for (const address of lenderPages(lenderClient)) {
      await page.goto(address);
      await expect(page.getByRole("heading", LOCKED)).toBeVisible();
      await expect(page.getByText(ASK)).toBeVisible();
      await expect(page.getByRole("link", { name: "Change the plan" })).toHaveCount(0);
      await expect(page.getByText("Example Capital (Demo)")).toHaveCount(0); // nothing of the hidden lenders
    }
  });

  test("after the add-on, the same staff member opens the lender page", async ({ page }) => {
    await putOnPlan(lenderClient, { plan_key: "starter", addons: ["lender_hub"] });
    await loginWithMfa(page, staff);
    await page.goto(lenderPages(lenderClient)[0]!);
    await expect(page.getByRole("heading", { level: 1, name: "Lenders" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Example Capital (Demo)" })).toBeVisible(); // nothing was deleted
    await hydrated(page);
    await lenderMenu(page, true);
    const titles = ["Example Capital (Demo)", "Programs", "Broker profile"]; // a lender's page is headed by its name
    for (const [i, address] of lenderPages(lenderClient).slice(1).entries()) {
      await page.goto(address);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(titles[i]!);
    }
  });

  test("an owner on the locked page gets the Change the plan link", async ({ page }) => {
    await putOnPlan(lenderClient, { plan_key: "starter" });
    await loginWithMfa(page, owner);
    await page.goto(lenderPages(lenderClient)[2]!);
    await expect(page.getByRole("heading", LOCKED)).toBeVisible();
    await expect(page.getByRole("link", { name: "Change the plan" })).toHaveAttribute("href", planTab(lenderClient));
    await expect(page.getByText(ASK)).toHaveCount(0);
    await axe(page);
  });

  // Funding HQ's figures with a value: each is one link named by its figure (hq-panels.tsx)
  const tile = (page: Page, label: string) => page.getByRole("link", { name: new RegExp(`^${label}\\b`) });
  const COMMISSION_TILES = ["Commissions expected", "Commissions received", "Commissions late"];

  test("without the lender hub a funding deal shows only its fee line and Funding HQ no lender panels; the add-on brings them back", async ({ page }) => {
    // Still on Starter with no add-on. A deal at Closing (Mark funded's stage) with a fee line and its lender's commission on file.
    const dealId = await seedDeal(lenderClient, {
      name: "E2E Plans lender hub deal", stageKey: "closing", pipelineKey: "business_funding", custom: {}, company: "Lender Hub Bakery", contactFirst: "Robin",
      contactLast: "Baker", ownerEmail,
    });
    await seedDealMoney(lenderClient, dealId, lenderId);
    const sections = (page: Page) => ({
      lenders: page.getByRole("heading", { level: 2, name: "Lender scorecard", exact: true }), // Funding HQ's (F1-9: the route's scorecard)
      // F1-6a: the deal page is the route; its Lenders phase holds the lender list with the hub, a line without it
      dealLenders: phase(page, "Lenders").getByText("Only lenders you have joined are listed."),
      noHub: phase(page, "Lenders").getByText("The lender hub is not on this client’s plan", { exact: false }),
      markFunded: page.getByRole("link", { name: "Mark funded", exact: true }).first(),
      money: page.getByRole("region", { name: "Money", exact: true }),
      fee: page.getByRole("heading", { name: FEE_WORDS.heading, exact: true }), // F2-A: "Our fee"
      commission: page.getByRole("heading", { name: "Lender commission", exact: true }),
      // Task 98-3a: upkeep is a line of Needs you (Example Capital has no contact on record), which stays on the pack
      upkeep: page.getByRole("region", { name: /^Needs you/ }).getByText("Upkeep", { exact: true }).first(),
      stuck: page.getByRole("heading", { level: 2, name: /^Needs you/ }),
    });
    const s = sections(page);
    await loginWithMfa(page, owner); // an owner holds the money power, so the page loads the Money section
    await page.goto(`/clients/${lenderClient}/opportunities/${dealId}`);
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 1, name: "Lender Hub Bakery" })).toBeVisible(); // F1-6a: the business is the page's heading
    await expect(s.money).toBeVisible();
    await expect(s.fee).toBeVisible();
    await expect(page.getByText("$4,850", { exact: true })).toBeVisible(); // the fee line stays on the funding pack
    await expect(s.markFunded).toBeVisible(); // Mark funded is core on the funding pack (PL16)
    await openPhase(page, "Lenders");
    await expect(s.noHub).toBeVisible();
    for (const hidden of [s.dealLenders, s.commission]) await expect(hidden).toHaveCount(0);
    await page.goto(`/clients/${lenderClient}/funding`);
    await expect(page.getByRole("heading", { level: 1, name: "Funding HQ" })).toBeVisible();
    await expect(s.stuck).toBeVisible(); // Funding HQ stays on the pack
    await expect(tile(page, "Fees outstanding")).toBeVisible(); // so do its fee figures; the commission figures are the hub's
    for (const hidden of [s.lenders, s.upkeep]) await expect(hidden).toHaveCount(0);
    for (const label of COMMISSION_TILES) await expect(page.getByRole("region", { name: "Numbers" })).not.toContainText(label);

    await putOnPlan(lenderClient, { plan_key: "starter", addons: ["lender_hub"] });
    await page.goto(`/clients/${lenderClient}/opportunities/${dealId}`);
    await hydrated(page);
    await openPhase(page, "Lenders");
    for (const shown of [s.dealLenders, s.markFunded, s.money, s.fee, s.commission]) await expect(shown).toBeVisible();
    await page.goto(`/clients/${lenderClient}/funding`);
    for (const shown of [s.lenders, s.upkeep, s.stuck]) await expect(shown).toBeVisible();
    // F1-9: with the hub Funding HQ is the route; an owner holds the money grant, so the commissions by month show
    await expect(page.getByRole("region", { name: "Commissions, promised and paid" })).toBeVisible();
  });

  test("without the lender hub an owner marks a funding deal Funded with no lender, and gets its fee line on the deal and in Funding HQ", async ({ page }) => {
    await putOnPlan(lenderClient, { plan_key: "starter" }); // back to Starter with no add-on
    const dealId = await seedDeal(lenderClient, {
      name: "E2E Plans core funded deal", stageKey: "closing", pipelineKey: "business_funding", custom: { product: "Term loan" }, company: "Core Funded Bakery",
      contactFirst: "Robin", contactLast: "Funded", ownerEmail,
    });
    await storeFundingConfirmation(lenderClient, dealId);
    await seedFeeConsent(lenderClient, dealId, { fee_bp: 1000, fee_basis: "net_disbursed" }); // FX-0: the fee the client agreed to
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${lenderClient}/opportunities/${dealId}`);
    await hydrated(page);
    const form = await openMarkFunded(page);
    await expect(form.getByLabel(MONEY_WORDS.lender)).toHaveCount(0); // no lender, so no commission
    await expect(form.getByLabel(/fee/i)).toHaveCount(0); // FX-0: the fee is the one the client's consent names
    await form.getByLabel(MONEY_WORDS.funded, { exact: true }).fill("40,000");
    await form.getByLabel(MONEY_WORDS.net, { exact: true }).fill("40000");
    await form.getByRole("button", { name: MONEY_WORDS.mark }).click();
    await expect(page.getByRole("status").filter({ hasText: MONEY_WORDS.marked })).toHaveText(`${MONEY_WORDS.marked} ${MONEY_WORDS.feeMade}`);
    await openMore(page);
    await expect(page.getByRole("region", { name: "Details" })).toContainText("Funded");
    const money = page.getByRole("region", { name: MONEY_WORDS.section });
    // F2-A: the fee row is the heading, the amount, its state and its one-line meaning (feeMeaning), as the deal page draws them
    const meaning = feeMeaning({ rate_bp: 1000, basis: "net_disbursed", base_cents: 4_000_000, fixed_cents: null, terms: null, due_on: null });
    await expect(money).toContainText(`${FEE_WORDS.heading}$4,000${FEE_WORDS.notBilled}${meaning}`);
    await expect(page.getByRole("heading", { name: "Lender commission", exact: true })).toHaveCount(0);
    await page.goto(`/clients/${lenderClient}/funding`);
    await expect(tile(page, "Fees outstanding")).toHaveAccessibleName(/^Fees outstanding \$8,850\./); // this fee line and the earlier deal's $4,850
    for (const label of COMMISSION_TILES) await expect(tile(page, label)).toHaveCount(0);
    // the won deal counts as funded (Task 98-3a: a row of the funded files list)
    await expect(page.getByRole("table", { name: "Files funded this year" }).getByRole("row").filter({ hasText: "E2E Plans core funded deal" })).toContainText("$40,000");
  });
});
