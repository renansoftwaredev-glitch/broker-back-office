import { mkdirSync } from "node:fs";
import { type Browser, expect, type Locator, type Page, test } from "@playwright/test";
import { INTAKE_WORDS } from "../../src/lib/funding/intake";
import { APPLY_COPY } from "../../src/lib/funding/apply-copy";
import { LINK_COPY } from "../../src/lib/funding/link-copy";
import { type Credentials, deleteE2eAuthorizations, hydrated, localQuery, PAGE_LOAD_MS } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, seedDocumentLink, signedUp } from "./users";

// Task QF-6 (QA-3 rows 8 and 54, PUBLIC-F03 and F07): the online application's Back keeps what was typed. Before, step 3's amount and what
// the money is for were empty again after Back then Continue, and the Save and finish later notice stayed on the steps after it. Here the
// client, on a link whose step 2 is already answered (the page opens on step 3), types step 3, presses Save and finish later, Back, then
// Continue: what was typed is kept and the notice is gone; then on to steps 4 and 5, where it is gone too. At 1440 by mouse and at 390 by
// touch; typing through page.keyboard only. Screenshots for the design record. Fix round 1 (review M5): the saved answers are checked
// again after a reload.
const ownerEmail = "e2e-qf6-apply-owner@example.com";
const CLIENT = "E2E QF6 Apply Back";
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/qf-6"; // the ledger's design record: never staged
// step 2 as the applicant answered it, saved through the link's own route before the page opens (the page then starts on step 3)
const STEP_2 = {
  legal_name: "Brightline Plumbing LLC", dba: "", entity_type: "LLC", industry: "Plumbing", state: "IL", started: "2019-01",
  monthly_sales_cents: 4_500_000, credit_range: "700-749",
  // Task F2-C1: the questions step 2 now requires, answered the short way
  business_street: "40 Lake Street", business_city: "Chicago", business_zip: "60601", incorporation_state: "IL", annual_sales_cents: 54_000_000, property_type: "Neither",
  seasonal: false, has_advances: false,
};
const HOME = { home_street: "8 Elm Place", home_city: "Chicago", home_state: "IL", home_zip: "60614" }; // Task F2-C1: step 4's address, saved
let owner: Credentials;
let clientId = 0;

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}-${test.info().project.name}.png`, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
// an unfinished application on a new link of its own, step 2 saved
async function applying(browser: Browser): Promise<string> {
  const link = await seedDocumentLink(clientId);
  localQuery(
    `insert into public.document_requests (client_id, link_id, kind, position) select r.client_id, r.link_id, 'application', 4 from public.document_requests r
     join public.document_links l on l.id = r.link_id where l.opportunity_id = ${link.dealId} and r.position = 1 returning id`,
  );
  const context = await browser.newContext();
  const answered = await context.request.post(`/d/${link.token}/answers`, { data: { step: 2, answers: STEP_2 } });
  expect(answered.ok(), await answered.text()).toBe(true);
  const home = await context.request.post(`/d/${link.token}/answers`, { data: { step: 4, answers: HOME } });
  expect(home.ok(), await home.text()).toBe(true);
  await context.close();
  return link.token;
}

for (const [width, touch] of [[1440, false], [390, true]] as const) {
  test(`step 3 typed, Back, Continue: the amount and what it is for are kept; the notice leaves with the step (${width}, ${touch ? "touch" : "mouse"})`, async ({ browser }) => {
    test.setTimeout(120_000);
    const token = await applying(browser);
    const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, hasTouch: touch });
    const page = await context.newPage();
    const press = (target: Locator) => (touch ? target.tap() : target.click());
    await page.goto(`/d/${token}`);
    await hydrated(page);
    const title = page.locator("#apply-step-title");
    const notice = page.getByText(LINK_COPY.newLinkSent);
    const card = page.locator("main form").first();
    const next = page.getByRole("button", { name: LINK_COPY.continue, exact: true }); // each step's own Continue (one at a time)
    await expect(title).toHaveText(LINK_COPY.applyStepNeed);

    await press(card.getByLabel(LINK_COPY.amount, { exact: true }));
    await page.keyboard.type("60000");
    await press(card.getByLabel(LINK_COPY.useOfFunds));
    await page.keyboard.type("A second van");
    await press(card.getByLabel(INTAKE_WORDS.businessPurpose));
    // the kind of funding by its keys: from the box just pressed, Shift+Tab reaches the list above it (its label pressed does not focus it
    // in WebKit by touch), and its first letters choose
    await page.keyboard.press("Shift+Tab");
    await expect(card.getByLabel(LINK_COPY.kind)).toBeFocused();
    await page.keyboard.type("Term");
    await expect(card.getByLabel(LINK_COPY.kind)).toHaveValue("Term loan");
    await press(page.getByRole("button", { name: LINK_COPY.saveLater }));
    await expect(notice).toBeVisible({ timeout: PAGE_LOAD_MS });

    await press(card.getByRole("button", { name: LINK_COPY.back, exact: true }));
    await expect(title).toHaveText(LINK_COPY.applyStepBusiness);
    await expect.soft(notice).toHaveCount(0); // F07: the notice was about the step just left (soft: F03's checks below still run)
    await expect(card.getByLabel("Legal business name")).toHaveValue(STEP_2.legal_name);
    await press(next);
    await expect(title).toHaveText(LINK_COPY.applyStepNeed, { timeout: PAGE_LOAD_MS });
    await shot(page, `step3-after-back-${width}`);
    await expect.soft(card.getByLabel(LINK_COPY.amount, { exact: true })).toHaveValue("60000");
    await expect.soft(card.getByLabel(LINK_COPY.useOfFunds)).toHaveValue("A second van");
    await expect.soft(card.getByLabel(INTAKE_WORDS.businessPurpose)).toBeChecked();
    await expect.soft(card.getByLabel(LINK_COPY.kind)).toHaveValue("Term loan");
    await expect.soft(notice).toHaveCount(0);

    // then on: the kept answers pass step 3's check and save (Continue moves on only then), and the notice stays gone on steps 4 and 5
    await press(page.getByRole("button", { name: LINK_COPY.saveLater }));
    await expect(notice).toBeVisible({ timeout: PAGE_LOAD_MS });
    await press(next);
    await expect(title).toHaveText(APPLY_COPY.stepStatements, { timeout: PAGE_LOAD_MS });
    await expect(notice).toHaveCount(0);
    await press(page.getByRole("button", { name: LINK_COPY.saveLater }));
    await expect(notice).toBeVisible({ timeout: PAGE_LOAD_MS });
    await press(next);
    await expect(title).toHaveText(LINK_COPY.signTitle, { timeout: PAGE_LOAD_MS });
    await expect(notice).toHaveCount(0);

    // fix round 1 (review M5): what step 3 saved, from the server: after a reload the page opens on step 4, and Back shows the saved answers.
    // Step 4's Continue reloads the application's words (router.refresh, C460) and Sign and send waits for it; Firefox aborts a page reload
    // made while that runs (NS_BINDING_ABORTED), so the reload waits for the button
    await expect(page.getByRole("button", { name: LINK_COPY.signSend })).toBeEnabled({ timeout: PAGE_LOAD_MS });
    await page.reload();
    await hydrated(page);
    await expect(title).toHaveText(APPLY_COPY.stepStatements);
    await press(page.getByRole("button", { name: LINK_COPY.back, exact: true }));
    await expect(title).toHaveText(LINK_COPY.applyStepNeed);
    await expect(card.getByLabel(LINK_COPY.amount, { exact: true })).toHaveValue("60,000");
    await expect(card.getByLabel(LINK_COPY.useOfFunds)).toHaveValue("A second van");
    await expect(card.getByLabel(LINK_COPY.kind)).toHaveValue("Term loan");
    await expect(card.getByLabel(INTAKE_WORDS.businessPurpose)).toBeChecked();
    await context.close();
  });
}

test.beforeAll(async () => {
  deleteE2eAuthorizations();
  await deleteClientsNamed(CLIENT);
  owner = await signedUp(ownerEmail, { role: "owner" });
  clientId = await createPackClient(owner, CLIENT, "funding");
  localQuery(
    `insert into public.broker_profiles (client_id, legal_name, address, phone) values (${clientId}, 'E2E QF6 Apply LLC', '1 Main St, Chicago, IL 60601', '+13125550100')
     on conflict (client_id) do update set legal_name = excluded.legal_name returning id`,
  );
});
test.afterAll(async () => {
  deleteE2eAuthorizations();
  await deleteClientsNamed(CLIENT);
  await deleteUserByEmail(ownerEmail);
});
