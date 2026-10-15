import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { axe, type Credentials, hydrated, loginWithMfa } from "./helpers";
import { createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp, putOnPlan, seedReviewRun, setAiAddon, workflowIdByKey } from "./users";

// The AI steps in the builder and the AI spending cap (engine Task 33). An HVAC client gets the pack's "Reply to new reviews" (a draft by
// AI, an owner's approval, the reply on Google): with no AI on its plan and no AI add-on its card and panel say what it needs; on the
// Starter plan (AI Plus, EN217) the panel shows this month's AI spending against the cap, which an owner sets in Sending rules. "Wait for
// approval" is in the step picker and its panel (EN216); the run log of a review workflow names each run by its review (review I3).
// Screenshots at 1440 and 390 for the design record.
const ownerEmail = "e2e-ai-owner@example.com";
const CLIENT = "E2E AI steps";
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/33"; // the ledger's design record: never staged
let owner: Credentials;
let clientId = 0;
let workflowId = 0;

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}
const card = (page: Page, title = "Write a reply with AI") => page.getByRole("button", { name: new RegExp(`^Step \\d+: ${title}$`) });

test.describe.serial("AI steps", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT);
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "hvac");
    workflowId = await workflowIdByKey(clientId, "review_reply");
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(ownerEmail);
  });

  test("with no AI on its plan and no add-on, the AI step says so on its card and in its panel, pointing at the plan", async ({ page }) => {
    await setAiAddon(clientId, null);
    await loginWithMfa(page, owner);
    for (const [width, height] of [[1440, 900], [390, 844]] as const) {
      await page.setViewportSize({ width, height });
      await open(page, `/clients/${clientId}/workflows/${workflowId}`);
      await expect(card(page)).toContainText("Needs AI Plus or AI Pro");
      await expect(card(page)).toHaveAccessibleDescription(/Needs AI Plus or AI Pro/);
      await card(page).click();
      const panel = page.locator("#step-panel");
      await expect(panel.getByRole("heading", { name: "Write a reply with AI" })).toBeVisible();
      await expect(panel.getByRole("note")).toContainText("This step will not run until the client has AI Plus or AI Pro on its plan, or the AI add-on.");
      await expect(panel.getByRole("note").getByRole("link", { name: "plan" })).toHaveAttribute("href", `/clients/${clientId}/settings/plan`);
      await expect(panel.getByRole("group", { name: "What the AI may read" }).getByRole("checkbox", { name: "Review text" })).toBeChecked();
      await expect(panel.getByText("The AI never writes amounts, asks for card numbers or promises results")).toBeVisible();
      await shot(page, `ai-step-no-addon-${width}`);
      if (width === 1440) await axe(page);
    }
  });

  test("on the Starter plan (AI Plus), the panel shows this month's AI spending against the cap", async ({ page }) => {
    await putOnPlan(clientId, { plan_key: "starter" });
    await setAiAddon(clientId, null, 340);
    await loginWithMfa(page, owner);
    for (const [width, height] of [[1440, 900], [390, 844]] as const) {
      await page.setViewportSize({ width, height });
      await open(page, `/clients/${clientId}/workflows/${workflowId}`);
      await expect(card(page)).not.toContainText("Needs AI Plus or AI Pro");
      await card(page).click();
      const panel = page.locator("#step-panel");
      await expect(panel.getByText("$3.40 of $20.00")).toBeVisible();
      await expect(panel.getByRole("meter", { name: "AI this month" })).toHaveAttribute("aria-valuetext", "$3.40 of $20.00 used");
      await expect(panel.getByRole("link", { name: "Sending rules" })).toHaveAttribute("href", `/clients/${clientId}/settings/connections#rules-title`);
      await expect(panel.getByLabel("Model")).toHaveValue("default"); // review M5: Standard, not "Choose one"
      await shot(page, `ai-step-${width}`);
      if (width === 1440) await axe(page);
    }
  });

  test("Wait for approval: its panel names the drafts, who approves and how long; the picker offers it", async ({ page }) => {
    await loginWithMfa(page, owner);
    for (const [width, height] of [[1440, 900], [390, 844]] as const) {
      await page.setViewportSize({ width, height });
      await open(page, `/clients/${clientId}/workflows/${workflowId}`);
      await card(page, "Wait for an approval").click();
      const panel = page.locator("#step-panel");
      await expect(panel.getByRole("group", { name: "Drafts to review" }).getByRole("checkbox", { name: 'The draft "reply"' })).toBeChecked();
      await expect(panel.getByLabel("Who approves")).toHaveValue("");
      await expect(panel.getByRole("option", { name: "Any owner or admin" })).toHaveCount(1);
      await expect(panel.getByLabel("Wait at most (hours)")).toHaveValue("72");
      // the viewport only: a full-page capture of a scrolled builder draws its sticky header mid-page
      await page.screenshot({ path: `${SHOTS}/approval-panel-${width}.png`, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
      // from the top: scrolled to the approval, a "+" of the flow sits under the builder's sticky header, which axe reads as too small
      await page.evaluate(() => window.scrollTo(0, 0));
      if (width === 1440) await axe(page);
    }
    // a new one from the picker, at the end: waits 3 days for an owner or admin, the draft to tick
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, `/clients/${clientId}/workflows/${workflowId}`);
    await page.getByRole("list", { name: "Steps", exact: true }).getByRole("button", { name: /^Add a step/ }).last().click();
    await page.getByRole("listbox", { name: "Steps to add" }).getByRole("option", { name: "Wait for approval", exact: true }).click();
    const panel = page.locator("#step-panel");
    await expect(panel.getByRole("heading", { name: "Wait for an approval" })).toBeVisible();
    await expect(panel.getByRole("checkbox", { name: 'The draft "reply"' })).not.toBeChecked();
    await expect(panel.getByLabel("Wait at most (hours)")).toHaveValue("72");
  });

  test("the run log of a review workflow names each run by its review, with no contact search", async ({ page }) => {
    await seedReviewRun(clientId, workflowId);
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/workflows/${workflowId}/runs`);
    const table = page.getByRole("table", { name: "Runs" });
    await expect(table.getByRole("columnheader", { name: "Review" })).toBeVisible();
    await expect(table.getByRole("columnheader", { name: "Contact" })).toHaveCount(0);
    await expect(table.getByRole("rowheader")).toContainText(/Review from .*, 5 of 5/);
    await expect(page.getByRole("heading", { name: "Find a contact's runs" })).toHaveCount(0);
    await shot(page, "review-run-log-1440");
  });

  test("an owner sets the AI spending cap in Sending rules, beside this month's use", async ({ page }) => {
    await putOnPlan(clientId, { plan_key: "starter" });
    await setAiAddon(clientId, null, 340);
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/settings/connections`);
    const cap = page.getByLabel("AI spending cap each month, in dollars");
    await expect(cap).toHaveValue("20.00");
    await expect(cap).toHaveAccessibleDescription(/\$3\.40 of \$20\.00 used this month\. AI tier: AI Plus\./);
    await cap.fill("twenty");
    await page.getByRole("button", { name: "Save sending rules" }).click();
    await expect(page.getByText("Enter an amount in dollars, like 20.00")).toBeVisible();
    await cap.fill("50");
    await page.getByRole("button", { name: "Save sending rules" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Saved the sending rules." })).toBeVisible();
    await page.reload();
    await hydrated(page);
    await expect(cap).toHaveValue("50.00");
    await expect(cap).toHaveAccessibleDescription(/\$3\.40 of \$50\.00 used this month/);
    for (const [width, height] of [[1440, 900], [390, 844]] as const) {
      await page.setViewportSize({ width, height });
      await cap.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await page.screenshot({ path: `${SHOTS}/ai-cap-${width}.png`, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
    }
    await axe(page);
  });
});
