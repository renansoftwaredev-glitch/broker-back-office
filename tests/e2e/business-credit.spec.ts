import { expect, type Page, test } from "@playwright/test";
import { axe, type Credentials, expand, hydrated, loginWithMfa, PDF } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, seedDeal, signedUp } from "./users";

// Business credit building (Funding Task 14, spec §4.3). This spec's own owner (with a TOTP factor of their own) joins the suite's single
// agency, with a funding client whose business credit deal sits at the Tier 2 stage. What a vendor says it reports and what was seen on a
// bureau file show in separate lists; the Tier 2 checklist stays closed until 2 tradelines are verified on file (TIER2_MIN_VERIFIED). The
// readiness checklist (Task 15) counts what is ready. No step sets a legal hold or gives an authorization.
const ownerEmail = "e2e-business-credit-owner@example.com";
const CLIENT = "E2E Business Credit";
let owner: Credentials;
let clientId = 0;
let dealId = 0;

async function openDeal(page: Page) {
  await page.goto(`/clients/${clientId}/opportunities/${dealId}`);
  await hydrated(page);
  return { tradelines: page.getByRole("region", { name: "Tradelines" }), tasks: page.getByRole("region", { name: "Tasks" }) };
}

test.describe.serial("business credit tradelines", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
    dealId = await seedDeal(clientId, {
      name: "Credit build",
      pipelineKey: "business_credit",
      stageKey: "tier_2",
      custom: {},
      company: "Credit Bakery",
      contactFirst: "Robin",
      contactLast: "Credit",
      ownerEmail,
    });
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT); // its vault file too
    await deleteUserByEmail(ownerEmail);
  });

  test("claimed and verified bureaus show in separate lists, with the vendor-reported estimate", async ({ page }) => {
    await loginWithMfa(page, owner);
    const { tradelines, tasks } = await openDeal(page);
    await expect(tasks.getByText("Tier 2 opens after 2 verified tradelines (0 so far)", { exact: true })).toBeVisible();
    await expect(tasks.getByRole("button", { name: /for this stage$/ })).toHaveCount(0);
    await expect(tradelines.getByText("No tradelines yet.")).toBeVisible();

    const add = await expand(page, "Add a tradeline");
    await add.getByLabel("Vendor").fill("Uline");
    await add.getByLabel("Type").selectOption({ label: "Net terms (vendor account)" });
    await add.getByLabel("Approved on").fill("2026-09-01");
    await add.getByLabel("Credit limit").fill("5000");
    await add.getByRole("checkbox", { name: "D&B" }).check();
    await add.getByRole("checkbox", { name: "Experian" }).check();
    await add.getByLabel("Where the claim came from").fill("Vendor's website");
    await add.getByRole("button", { name: "Add tradeline" }).click();

    const uline = tradelines.getByRole("article", { name: "Uline" });
    const claimed = uline.getByRole("list", { name: "Claimed by the vendor" }).getByRole("listitem");
    const verified = uline.getByRole("list", { name: "Verified on file" }).getByRole("listitem");
    await expect(claimed).toHaveText(["Vendor says: D&B", "Vendor says: Experian"]);
    await expect(uline.getByText("Source of the claim: Vendor's website")).toBeVisible();
    await expect(verified).toHaveText(["Not seen on a bureau file yet"]);
    await expect(uline.getByText("Expected to appear by Nov 30, 2026 (vendor-reported estimate)", { exact: true })).toBeVisible();
    await expect(uline.getByText("$5,000.00")).toBeVisible();
    const check = tasks.getByRole("listitem").filter({ hasText: "Check the business credit files for Uline" });
    await expect(check).toContainText("Due Nov 30, 2026");

    // the credit report it is seen on goes to the vault first
    const documents = page.getByRole("region", { name: "Documents" });
    await documents.getByText("Upload a document", { exact: true }).click();
    await documents.getByLabel("Document type").selectOption({ label: "Credit report" });
    await documents.getByLabel("File", { exact: true }).setInputFiles({ name: "Dun report.pdf", mimeType: "application/pdf", buffer: PDF });
    await documents.getByRole("button", { name: "Upload" }).click();
    await expect(documents.getByRole("status").filter({ hasText: "File saved to the vault." })).toBeVisible();

    const verify = await expand(page, "Record a verified report for Uline");
    await verify.getByLabel("Bureau").selectOption({ label: "D&B" });
    await verify.getByLabel("Date seen on the file").fill("2026-10-01");
    await verify.getByLabel("Report it was seen on").selectOption({ label: "credit-report-1.pdf" });
    await verify.getByRole("button", { name: "Record as verified" }).click();

    await expect(verified).toHaveText(["D&B, seen Oct 1, 2026, on credit-report-1.pdf"]);
    await expect(claimed).toHaveText(["Vendor says: D&B", "Vendor says: Experian"]); // the claim is never merged into the verified list
    await expect(check).toContainText("Done"); // the first verified report closes the file check
    await expect(tasks.getByText("Tier 2 opens after 2 verified tradelines (1 so far)", { exact: true })).toBeVisible();
    await expect(tasks.getByRole("button", { name: /for this stage$/ })).toHaveCount(0);
    await page.reload();
    await hydrated(page);
    await expect(verified).toHaveText(["D&B, seen Oct 1, 2026, on credit-report-1.pdf"]);
    await axe(page);
  });

  test("the Tier 2 checklist appears after the second verified tradeline", async ({ page }) => {
    await loginWithMfa(page, owner);
    const { tradelines, tasks } = await openDeal(page);
    const add = await expand(page, "Add a tradeline");
    await add.getByLabel("Vendor").fill("Quill");
    await add.getByRole("button", { name: "Add tradeline" }).click();
    const quill = tradelines.getByRole("article", { name: "Quill" });
    await expect(quill.getByRole("list", { name: "Claimed by the vendor" }).getByRole("listitem")).toHaveText(["The vendor has not said"]);
    await expect(quill.getByText(/Expected to appear by/)).toHaveCount(0); // not approved yet
    await expect(tasks.getByText("Tier 2 opens after 2 verified tradelines (1 so far)", { exact: true })).toBeVisible();

    const verify = await expand(page, "Record a verified report for Quill");
    await verify.getByLabel("Bureau").selectOption({ label: "Experian" });
    await verify.getByLabel("Date seen on the file").fill("2026-10-02");
    await verify.getByRole("button", { name: "Record as verified" }).click(); // "No saved report" is the default: then say where (FR34)
    await expect(verify.getByText("Choose the report you saw it on, or say where you saw it")).toBeVisible();
    await expect(verify.getByLabel("Where you saw it")).toBeFocused();
    await verify.getByLabel("Where you saw it").fill("Experian business report, pulled by staff");
    await verify.getByRole("button", { name: "Record as verified" }).click();
    const quillVerified = quill.getByRole("list", { name: "Verified on file" }).getByRole("listitem");
    await expect(quillVerified).toHaveText(["Experian, seen Oct 2, 2026: Experian business report, pulled by staff"]);

    await expect(tasks.getByText(/Tier 2 opens after/)).toHaveCount(0);
    await tasks.getByRole("button", { name: "Add the 1 task for this stage" }).click();
    await expect(tasks.getByRole("status")).toHaveText("Added 1 task.");
    await expect(tasks.getByText("Apply for tier 2 accounts")).toBeVisible();
    await axe(page);

    // FR35: an owner removes a verified report; Tier 2 closes again
    const remove = await expand(page, "Remove the Experian report for Quill");
    await expect(remove).toContainText("The removal is recorded in the audit log.");
    await remove.getByRole("button", { name: "Remove for good" }).click();
    await expect(tradelines.getByRole("status").filter({ hasText: "Removed the Experian report for Quill." })).toBeVisible();
    await expect(quillVerified).toHaveText(["Not seen on a bureau file yet"]);
    await expect(tasks.getByText("Tier 2 opens after 2 verified tradelines (1 so far)", { exact: true })).toBeVisible();
    await expect(tasks.getByRole("button", { name: /for this stage$/ })).toHaveCount(0);
  });

  // Funding Task 15 (spec §8): counts and words, never a score; Uline is the deal's one verified tradeline after the tests above.
  test("the readiness card shows the label, Personal: N of M ready and the blockers in words", async ({ page }) => {
    const label =
      "Trifecta readiness checklist. An internal Trifecta convention. It is not a credit score, not a lender or issuer score, and not a prediction or promise of approval.";
    await loginWithMfa(page, owner);
    await openDeal(page);
    const card = page.getByRole("region", { name: "Readiness checklist" });
    await expect(card.locator("p").first()).toHaveText(label); // the label first
    const items = (lane: string, list: string) => card.getByRole("region", { name: lane }).getByRole("list", { name: list }).getByRole("listitem");
    // Task 98-3e: each blocker is a row with where to fix it; its words are the blocker's own
    const blockers = (lane: string) => items(lane, "Blockers").locator('[data-slot="blocker"]');
    await expect(blockers("Personal: 0 of 8 ready")).toHaveText(["No soft-pull authorization on file"]);
    await expect(items("Personal: 0 of 8 ready", "Blockers").getByRole("link", { name: "Request documents" })).toHaveAttribute("href", "#documents");
    await expect(items("Business: 0 of 6 ready", "Blockers").getByRole("link", { name: "Open tradelines" })).toHaveAttribute("href", "#tradelines");
    // 98-3 review m1: the bureau scores are this deal's own fields, so the blocker opens the header's Edit deal panel; nothing is a dead end
    await items("Business: 0 of 6 ready", "Blockers").getByRole("link", { name: "Edit deal" }).click();
    const edit = page.getByRole("region", { name: "Edit deal", exact: true });
    await expect(edit).toBeVisible();
    await edit.getByRole("button", { name: "Close" }).click();
    await expect(edit).toHaveCount(0);
    await expect(items("Personal: 0 of 8 ready", "Not judged yet")).toContainText(["Total utilization: not entered yet", "Debt-to-income: needs a chosen lender"]);
    await expect(blockers("Business: 0 of 6 ready")).toHaveText(["1 verified tradeline, 2 needed", "No business bureau score on file yet"]);

    const form = await expand(page, "Update the checklist inputs");
    await form.getByLabel("Total utilization (%)").fill("150");
    await form.getByRole("button", { name: "Save inputs" }).click();
    await expect(form.getByText("Enter a number from 0 to 100")).toBeVisible();
    await expect(form.getByLabel("Total utilization (%)")).toBeFocused();

    // a blank score with its bureau and model is refused on the score, and nothing is saved
    await form.getByLabel("Total utilization (%)").fill("31");
    await form.getByLabel("Score bureau").selectOption({ label: "Experian" });
    await form.getByLabel("Score model").fill("FICO 8");
    await form.getByRole("button", { name: "Save inputs" }).click();
    await expect(form.getByText("Enter the score as a whole number")).toBeVisible();
    await expect(form.getByLabel("Score", { exact: true })).toBeFocused();
    await expect(blockers("Personal: 0 of 8 ready")).toHaveText(["No soft-pull authorization on file"]);

    await form.getByLabel("Score", { exact: true }).fill("712");
    await form.getByLabel("Business entity formed").selectOption({ label: "Yes" });
    await form.getByLabel("EIN issued").selectOption({ label: "Yes" });
    await form.getByLabel("Business bank account open").selectOption({ label: "Yes" });
    await form.getByLabel("Hard inquiries in the last 12 months").fill("2");
    await form.getByRole("button", { name: "Save inputs" }).click();
    await expect(form.getByRole("status")).toHaveText("Saved the readiness inputs.");
    const asOf = String.raw`\(as of [A-Z][a-z]{2} \d{1,2}, \d{4}\)$`;
    await expect(blockers("Personal: 0 of 8 ready")).toHaveText(["Total utilization is 31%, above 30%", "No soft-pull authorization on file"]);
    await expect(items("Personal: 0 of 8 ready", "Shown without pass or fail")).toHaveText([
      new RegExp(`^Hard inquiries in the last 12 months: 2 ${asOf}`),
      new RegExp(`^Score on file: 712, Experian, FICO 8 ${asOf}`),
    ]);
    await expect(blockers("Business: 1 of 6 ready")).toHaveText(["1 verified tradeline, 2 needed", "No business bureau score on file yet"]);
    await expect(card).not.toContainText(/out of 100|\/100|percent/i);
    await axe(page);

    // clearing the saved score
    await form.getByRole("checkbox", { name: "Clear the saved value of Score" }).check();
    await form.getByRole("button", { name: "Save inputs" }).click();
    await expect(items("Personal: 0 of 8 ready", "Shown without pass or fail")).toHaveText([new RegExp(`^Hard inquiries in the last 12 months: 2 ${asOf}`)]);
    await expect(form.getByRole("checkbox", { name: "Clear the saved value of Score" })).toHaveCount(0);
    await expect(form.getByLabel("Score", { exact: true })).toHaveAccessibleDescription("Not entered yet");

    // the same checklist on the contact
    await page.locator('[data-slot="page-header"]').getByRole("link", { name: "Robin Credit" }).click(); // the contact is in the deal's header (Task 98-2c)
    await hydrated(page);
    const contactCard = page.getByRole("region", { name: "Readiness checklist" });
    await expect(contactCard.getByRole("region", { name: "Business: 1 of 6 ready" })).toBeVisible();
    await expect(contactCard.getByRole("region", { name: "Personal: 0 of 8 ready" }).getByRole("list", { name: "Blockers" })).toContainText("Total utilization is 31%, above 30%");
    await axe(page);
  });
});
