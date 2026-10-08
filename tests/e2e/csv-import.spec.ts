import { expect, test, type Page } from "@playwright/test";
import { type Credentials, hydrated, loginWithMfa, script } from "./helpers";
import { createMember, deleteClientsNamed, deleteUserByEmail, enrollTotp } from "./users";

// The CSV import screen end to end (final review I6): upload, column mapping, preview, import, summary, and the contacts it made.

const memberEmail = "e2e-csv@example.com"; // this spec's own member, with its own TOTP factor
const clientName = `E2E CSV ${Date.now()}`;
const manyTags = Array.from({ length: 53 }, (_, i) => `t${i}`).join(";");
// Row 2 has a phone that is not valid; row 3 repeats row 1's email in other letter case; row 4 has 53 tags; row 5 has only a name.
// "Plan" is not named like any field, so it is matched to the Maintenance plan custom field by hand; "Notes" is not imported.
const csv = [
  "First name,Last name,Email,Phone,Tags,Plan,Notes",
  "Ann,Lee,ann.lee@example.com,(212) 555-1234,vip;hot,Gold plan,left-out-note",
  "Bob,Stone,bob.stone@example.com,call me,,,",
  "Annie,,ANN.LEE@EXAMPLE.COM,,new,,",
  `Cy,Many,cy.many@example.com,(312) 555-0142,${manyTags},,`,
  "Dee,,,,,,",
].join("\n");
let member: Credentials;

// The import page has no <form>, so the hydration helper does not apply: wait until React has taken over the file input.
async function openImport(page: Page, contactsUrl: string) {
  await page.goto(`${contactsUrl}/import`);
  await page.waitForFunction(() => {
    const input = document.querySelector("#csv-file");
    return input !== null && Object.keys(input).some((key) => key.startsWith("__reactProps$"));
  });
}

test.describe.serial("CSV import", () => {
  test.beforeAll(async () => {
    script("seed-packs"); // the pack picker reads the packs table; seeding is idempotent
    const { password } = await createMember(memberEmail);
    member = { email: memberEmail, password, totpSecret: await enrollTotp(memberEmail, password) };
  });
  test.afterAll(async () => {
    await deleteClientsNamed(clientName);
    await deleteUserByEmail(memberEmail);
  });

  test("maps columns, previews, imports, and reports what it did row by row", async ({ page }) => {
    await loginWithMfa(page, member);

    // a client with the HVAC pack, whose Maintenance plan field is a mapping target
    await page.goto("/clients/new");
    await hydrated(page);
    await page.getByLabel("Name (required)", { exact: true }).fill(clientName);
    await page.getByLabel("Time zone (required)").selectOption("America/New_York");
    await page.getByLabel("Location name (required)").fill("Main office");
    await page.getByLabel("Industry pack (required)").selectOption({ label: "HVAC" });
    await page.getByRole("button", { name: "Create client" }).click();
    await expect(page).toHaveURL(/\/clients\/\d+\/contacts$/);
    const contactsUrl = new URL(page.url()).pathname;

    // upload
    await openImport(page, contactsUrl);
    await page.getByLabel("CSV file").setInputFiles({ name: "contacts.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });

    // mapping: columns named like a field are matched already; the rest are chosen
    const mapping = page.getByRole("region", { name: "Match columns to contact fields" });
    await expect(mapping.getByRole("combobox", { name: /^Email e\.g\./ })).toHaveValue("email");
    await expect(mapping.getByRole("combobox", { name: /^Tags e\.g\./ })).toHaveValue("tags");
    await expect(mapping.getByRole("combobox", { name: /^Plan e\.g\./ })).toHaveValue("");
    await mapping.getByRole("combobox", { name: /^Plan e\.g\./ }).selectOption({ label: "Maintenance plan" });
    await expect(mapping.getByRole("combobox", { name: /^Notes e\.g\./ })).toHaveValue("");

    // preview: the mapped columns under their field names, and nothing of the column left out
    const preview = page.getByRole("region", { name: "Preview" });
    await expect(preview.getByRole("table")).toContainText("First 5 of 5 rows");
    await expect(preview.getByRole("columnheader")).toHaveText(["First name", "Last name", "Email", "Phone", "Tags", "Maintenance plan"]);
    await expect(preview.getByRole("row").nth(1)).toContainText("Gold plan");
    await expect(preview).not.toContainText("left-out-note");

    // import
    await page.getByRole("button", { name: "Import 5 rows" }).click();
    await expect(page.getByRole("heading", { name: "Import finished" })).toBeVisible();
    await expect(page.getByText("4 created, 1 updated, 0 skipped.")).toBeVisible();
    await expect(page.getByRole("status", { name: "Import finished" }).getByRole("listitem")).toHaveText([
      "Row 2: Phone not valid, left empty",
      "Row 4: tags: only the first 50 tags kept, 3 left out",
    ]);

    // the contacts are in the list, and the search (search_contacts, a POST) finds them; the text never reaches the address bar
    await page.goto(contactsUrl);
    for (const name of ["Ann Lee", "Bob Stone", "Cy Many", "Dee"]) await expect(page.getByRole("link", { name, exact: true })).toBeVisible();
    await hydrated(page);
    await page.getByLabel("Search", { exact: true }).fill("ANN.LEE@");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "1 contact on page 1." })).toBeVisible();
    await expect(page.getByRole("link", { name: "Ann Lee", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Bob Stone", exact: true })).toBeHidden();
    expect(page.url()).toBe(new URL(contactsUrl, page.url()).href);

    // the second Ann row was merged into the first: its name did not replace Ann, its tag was added, the custom value is there
    await page.getByRole("link", { name: "Ann Lee", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Ann Lee" })).toBeVisible();
    await expect(page.getByText("(212) 555-1234")).toBeVisible();
    await expect(page.getByText("vip, hot, new", { exact: true }).first()).toBeVisible();
    await expect(page.getByRole("region", { name: "Custom fields" }).getByText("Gold plan")).toBeVisible();
  });
});
