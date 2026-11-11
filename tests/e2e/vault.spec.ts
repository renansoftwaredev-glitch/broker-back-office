import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { fromBase64, unseal, unwrapKey } from "../../src/lib/vault/crypto";
import { documentContext } from "../../src/lib/vault/files";
import { ageMfa, axe, type Credentials, hydrated, localQuery, loginWithMfa, PDF, stepUp } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, grantAccess, seedDeal, signedUp, totp, vaultObject } from "./users";

// The vault in the app (Funding Task 8). This spec's own owner and staff member (each with a TOTP factor of their own) join the suite's
// single agency; the staff member is assigned to this spec's funding client, with no vault grant. Files are sealed in the browser and
// go straight to Storage; opening one needs a reason and MFA verified in the last 5 minutes, so the owner's verify is aged first and the
// open asks for a fresh code (step-up). No step sets a legal hold (ruling FR22).
const ownerEmail = "e2e-vault-owner@example.com";
const staffEmail = "e2e-vault-staff@example.com";
const CLIENT = "E2E Vault";
const ORIGINAL = "Chase statement March 2026.pdf";
let owner: Credentials;
let staff: Credentials;
let clientId = 0;
let dealId = 0;

async function openDeal(page: Page) {
  await page.goto(`/clients/${clientId}/opportunities/${dealId}`);
  await hydrated(page);
  return page.getByRole("region", { name: "Documents" });
}

async function switchTo(page: Page, who: Credentials) {
  await page.context().clearCookies();
  await loginWithMfa(page, who);
}

test.describe.serial("the vault", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
    staff = await signedUp(staffEmail, { role: "staff", clientIds: [clientId] });
    dealId = await seedDeal(clientId, { name: "Vault deal", stageKey: "new_lead", custom: {}, company: "Vault Bakery", contactFirst: "Robin", contactLast: "Vault", ownerEmail });
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT); // its vault files too
    await deleteUserByEmail(staffEmail);
    await deleteUserByEmail(ownerEmail);
  });

  test("an owner uploads a bank statement; the list shows bank-statement-1.pdf, never the original name", async ({ page }) => {
    await loginWithMfa(page, owner);
    const documents = await openDeal(page);
    await expect(documents.getByText("No documents yet.")).toBeVisible();
    await documents.getByText("Upload a document", { exact: true }).click();
    await documents.getByLabel("Document type").selectOption({ label: "Bank statement" });
    await documents.getByLabel("File", { exact: true }).setInputFiles({ name: ORIGINAL, mimeType: "application/pdf", buffer: PDF });
    await documents.getByRole("button", { name: "Upload" }).click();
    await expect(documents.getByRole("status").filter({ hasText: "File saved to the vault." })).toBeVisible();

    const row = documents.getByRole("list", { name: "Documents" }).getByRole("listitem").filter({ hasText: "bank-statement-1.pdf" }); // Task 98-3c: a list
    await expect(row).toContainText("Bank statement");
    await expect(row).toContainText(ownerEmail);
    await expect(row).toContainText("Stored");
    await page.reload();
    await hydrated(page);
    await expect(row).toBeVisible();
    expect(await page.content()).not.toContain("Chase statement");
    await axe(page);

    // What the browser stored is the file sealed under its own row (ruling FR19): the stored object, with the data key the database keeps
    // wrapped under this run's KEK, opens with documentContext(id, class) and with nothing else.
    const [stored] = localQuery<{ id: number; storage_path: string; wrapped_key: string }>(
      `select d.id, d.storage_path, encode(s.wrapped_key, 'base64') as wrapped_key from public.vault_documents d join private.vault_secrets s on s.document_id = d.id join public.clients c on c.id = d.client_id where c.name = '${CLIENT}'`,
    );
    const dataKey = await unwrapKey(fromBase64(process.env.VAULT_KEK_V1!), fromBase64(stored!.wrapped_key));
    const sealed = await vaultObject(stored!.storage_path);
    expect(Buffer.from(await unseal(dataKey, sealed, documentContext(stored!.id, "bank_statement")))).toEqual(PDF);
    await expect(unseal(dataKey, sealed, documentContext(stored!.id + 1, "bank_statement"))).rejects.toThrow("cannot decrypt");
    await expect(unseal(dataKey, sealed)).rejects.toThrow("cannot decrypt");
  });

  test("staff without the vault grant sees the list but no Open button; after step-up the owner opens a document", async ({ page }) => {
    test.setTimeout(120_000); // stepUp waits up to 30 seconds for a new code
    await loginWithMfa(page, staff);
    let documents = await openDeal(page);
    await expect(documents.getByRole("listitem").filter({ hasText: "bank-statement-1.pdf" })).toBeVisible();
    await expect(documents.getByRole("button", { name: /^Open/ })).toHaveCount(0);

    await switchTo(page, owner);
    await ageMfa(page, owner.email); // signed in "long ago": the open must ask for a fresh code
    documents = await openDeal(page);
    const open = documents.getByRole("button", { name: "Open bank-statement-1.pdf" });
    await open.click();
    const dialog = page.getByRole("dialog", { name: "Open bank-statement-1.pdf" });
    await dialog.getByLabel("Review").check();
    await dialog.getByRole("button", { name: "Open", exact: true }).click();
    await expect(dialog.getByLabel("6-digit code")).toBeFocused(); // the server said STEP_UP
    await expect(dialog.getByRole("status")).toHaveText("Enter a code from your authenticator app to continue.");
    // C172 review M2: the step-up's read of the authenticators getting no answer says so, not "no authenticator app set up"; the code is
    // never sent (the read comes first), so stepUp below still uses a code of its own
    const dropUserRead = /\/auth\/v1\/user$/;
    await page.route(dropUserRead, (route) => (route.request().method() === "GET" ? route.abort("connectionreset") : route.continue()));
    await dialog.getByLabel("6-digit code").fill(totp(owner.totpSecret).generate());
    await dialog.getByRole("button", { name: /^Verify/ }).click();
    await expect(dialog.getByRole("alert").filter({ hasText: "Could not check the code right now. Try again." })).toBeVisible();
    await page.unroute(dropUserRead);

    const download = page.waitForEvent("download", { timeout: 60_000 });
    await stepUp(page, owner); // the retry reaches the server with the fresh token, or the code would be asked again
    const file = await download;
    expect(file.suggestedFilename()).toBe("bank-statement-1.pdf");
    expect(readFileSync(await file.path())).toEqual(PDF);
    await expect(dialog.getByRole("status")).toHaveText("Downloaded bank-statement-1.pdf.");
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toBeHidden();
    await expect(open).toBeFocused();
  });

  test("an owner saves an SSN; the contact shows •••• 6789, and revealing it needs a reason", async ({ page }) => {
    await loginWithMfa(page, owner);
    await openDeal(page);
    await page.getByRole("link", { name: "Robin Vault" }).click();
    await hydrated(page);
    const documents = page.getByRole("region", { name: "Documents" });
    await expect(documents.getByRole("listitem").filter({ hasText: "bank-statement-1.pdf" })).toBeVisible(); // the deal's file is the contact's too

    await documents.getByText("Save a number", { exact: true }).click();
    await documents.getByLabel("Kind of number").selectOption({ label: "SSN" });
    await documents.getByLabel("Number", { exact: true }).fill("123-45-6789");
    await documents.getByRole("button", { name: "Save number" }).click();
    const ssn = documents.getByRole("table", { name: "Numbers" }).getByRole("row").filter({ hasText: "SSN" });
    await expect(ssn).toContainText("•••• 6789");
    expect(await page.content()).not.toMatch(/123-?45-?6789/);

    await ssn.getByRole("button", { name: "Reveal SSN" }).click();
    const dialog = page.getByRole("dialog", { name: "Reveal SSN" });
    await expect(dialog.getByRole("radio", { name: "Review" })).toBeVisible();
    await axe(page); // the reason form
    await dialog.getByRole("button", { name: "Reveal", exact: true }).click();
    await expect(dialog.getByText("Choose why you are opening it")).toBeVisible();
    await expect(dialog.getByRole("radio", { name: "Review" })).toBeFocused(); // a failure puts focus on the reason
    await dialog.getByLabel("Other").check();
    await dialog.getByRole("button", { name: "Reveal", exact: true }).click();
    await expect(dialog.getByText("Say why you are opening it")).toBeVisible();
    await expect(dialog.getByLabel("Reason", { exact: true })).toBeFocused();
    await dialog.getByLabel("Reason", { exact: true }).fill("Lender asked to confirm SSN 123-45-6789");
    await dialog.getByRole("button", { name: "Reveal", exact: true }).click();
    await expect(dialog.getByText("Leave numbers such as an SSN out of the reason.")).toBeVisible(); // the database refuses it (REASON)
    await expect(dialog.getByLabel("Reason", { exact: true })).toBeFocused();
    await dialog.getByLabel("Reason", { exact: true }).fill("The lender asked to confirm it");
    await dialog.getByRole("button", { name: "Reveal", exact: true }).click();
    await expect(dialog.getByText("123456789")).toBeVisible();
    await axe(page);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(page.getByText("123456789")).toHaveCount(0); // shown only while the dialog is open

    // staff without the grant: the number masked, no Reveal, and no way to replace it (FR20)
    await switchTo(page, staff);
    await openDeal(page);
    await page.getByRole("link", { name: "Robin Vault" }).click();
    await hydrated(page);
    await expect(page.getByRole("table", { name: "Numbers" }).getByRole("row").filter({ hasText: "SSN" })).toContainText("•••• 6789");
    await expect(page.getByRole("button", { name: /^Reveal/ })).toHaveCount(0);
    await page.getByText("Save a number", { exact: true }).click();
    await expect(page.getByLabel("Kind of number").locator("option", { hasText: "SSN" })).toHaveCount(0);
  });

  // Task 36 (FR58): the access log, for owners and admins only (the log's own policy): who, when, which item by class and number, the
  // action and the reason, newest first; never a file name, a value or a stored path
  test("an owner reads the vault access log from Funding HQ; staff, even with the vault grant, get a 404", async ({ page }) => {
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/funding`);
    await page.getByRole("region", { name: /^Needs you/ }).getByRole("link", { name: "See the full vault access log" }).click(); // Task 98-3a
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/settings/vault-log$`));
    await expect(page.getByRole("navigation", { name: "Settings pages" }).getByRole("link", { name: "Vault log", exact: true })).toHaveAttribute("aria-current", "page");
    const log = page.getByRole("table", { name: "Vault access log" });
    const rows = log.getByRole("row").filter({ hasNot: page.getByRole("columnheader") });
    // the newest; each row also names the deal or contact the item belongs to (fix round 1, M1)
    await expect(rows.first()).toContainText(`${ownerEmail}SSN 1Contact: Robin VaultRevealedOther: The lender asked to confirm it`);
    // the reason with the number in it: refused, and the number never kept
    await expect(rows.filter({ hasText: "SSN 1" }).filter({ hasText: "Refused: the reason was missing or not accepted" })).toHaveCount(1);
    await expect(rows.filter({ hasText: "Uploaded" }).filter({ hasText: "SSN 1" })).toHaveCount(1);
    await expect(rows.filter({ hasText: "Bank statement 1" }).filter({ hasText: "DownloadedReview" })).toHaveCount(1);
    await expect(rows.filter({ hasText: "Bank statement 1" }).filter({ hasText: "Refused: a fresh sign-in code was needed" })).toHaveCount(1);
    await expect(rows.last()).toContainText(`${ownerEmail}Bank statement 1Deal: Vault dealUploaded`); // the oldest
    await expect(rows).toHaveCount(6);
    const [stored] = localQuery<{ storage_path: string }>(
      `select d.storage_path from public.vault_documents d join public.clients c on c.id = d.client_id where c.name = '${CLIENT}'`,
    );
    const html = await page.content();
    for (const leak of ["bank-statement-1.pdf", "Chase statement", "123456789", "123-45-6789", stored!.storage_path]) expect(html, leak).not.toContain(leak);
    await axe(page);
    // QA-1 A20, F36: at 390 px each entry is a phone row (no sideways scroller a keyboard cannot reach), its words never broken letter by letter
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "the vault log scrolls sideways at 390").toBe(true);
    await expect(rows.first()).toHaveCSS("display", "flex");
    expect(await log.evaluate((table) => table.parentElement!.scrollWidth <= table.parentElement!.clientWidth), "the table's card scrolls sideways").toBe(true);
    const who = rows.first().getByText(ownerEmail, { exact: true });
    expect((await who.boundingBox())!.width, "the email has room on its line").toBeGreaterThan(150);
    await axe(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    // fix round 1, M2: a page number past any offset the log can have shows no rows, not an error page
    const far = await page.goto(`/clients/${clientId}/settings/vault-log?page=9999999999`);
    expect(far?.status()).toBe(200);
    await expect(page.getByText("No older entries.")).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Vault access log pages" }).getByRole("link", { name: "Newer entries" })).toBeVisible();

    for (const grant of [false, true]) {
      if (grant) await grantAccess(clientId, staffEmail, ["vault"]); // the vault grant opens items, not the log
      await switchTo(page, staff);
      const response = await page.goto(`/clients/${clientId}/settings/vault-log`);
      expect(response?.status(), `vault grant: ${grant}`).toBe(404);
      await expect(page.getByRole("table", { name: "Vault access log" })).toHaveCount(0);
    }
  });
});
