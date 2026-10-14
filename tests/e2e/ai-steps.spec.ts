import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { axe, type Credentials, hydrated, loginWithMfa } from "./helpers";
import { createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp, setAiAddon, workflowIdByKey } from "./users";

// The AI steps in the builder and the AI spending cap (engine Task 33). An HVAC client gets the pack's "Reply to new reviews" (a draft by
// AI, an owner's approval, the reply on Google): without the AI add-on its card and panel say "Needs the AI add-on"; with it, the panel
// shows this month's AI spending against the cap, which an owner sets in Sending rules. Screenshots at 1440 and 390 for the design record.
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
const card = (page: Page) => page.getByRole("button", { name: /^Step \d+: Write a reply with AI$/ });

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

  test("without the AI add-on, the AI step says so on its card and in its panel", async ({ page }) => {
    await setAiAddon(clientId, null);
    await loginWithMfa(page, owner);
    for (const [width, height] of [[1440, 900], [390, 844]] as const) {
      await page.setViewportSize({ width, height });
      await open(page, `/clients/${clientId}/workflows/${workflowId}`);
      await expect(card(page)).toContainText("Needs the AI add-on");
      await expect(card(page)).toHaveAccessibleDescription(/Needs the AI add-on/);
      await card(page).click();
      const panel = page.locator("#step-panel");
      await expect(panel.getByRole("heading", { name: "Write a reply with AI" })).toBeVisible();
      await expect(panel.getByRole("note")).toContainText("Needs the AI add-on. This step will not run until the client has the AI add-on");
      await expect(panel.getByRole("group", { name: "What the AI may read" }).getByRole("checkbox", { name: "Review text" })).toBeChecked();
      await expect(panel.getByText("The AI never writes amounts, asks for card numbers or promises results")).toBeVisible();
      await shot(page, `ai-step-no-addon-${width}`);
      if (width === 1440) await axe(page);
    }
  });

  test("with the add-on, the panel shows this month's AI spending against the cap", async ({ page }) => {
    await setAiAddon(clientId, "growth", 340);
    await loginWithMfa(page, owner);
    for (const [width, height] of [[1440, 900], [390, 844]] as const) {
      await page.setViewportSize({ width, height });
      await open(page, `/clients/${clientId}/workflows/${workflowId}`);
      await expect(card(page)).not.toContainText("Needs the AI add-on");
      await card(page).click();
      const panel = page.locator("#step-panel");
      await expect(panel.getByText("$3.40 of $20.00")).toBeVisible();
      await expect(panel.getByRole("meter", { name: "AI this month" })).toHaveAttribute("aria-valuetext", "$3.40 of $20.00 used");
      await shot(page, `ai-step-${width}`);
      if (width === 1440) await axe(page);
    }
  });

  test("an owner sets the AI spending cap in Sending rules, beside this month's use", async ({ page }) => {
    await setAiAddon(clientId, "growth", 340);
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/settings/connections`);
    const cap = page.getByLabel("AI spending cap each month, in dollars");
    await expect(cap).toHaveValue("20.00");
    await expect(cap).toHaveAccessibleDescription(/\$3\.40 of \$20\.00 used this month\. AI add-on: Growth\./);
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
