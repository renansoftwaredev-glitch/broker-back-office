import { expect, test } from "@playwright/test";
import { loginWithMfa, script } from "./helpers";
import { deleteClientsNamed } from "./users";

const clientName = `E2E HVAC ${Date.now()}`;
const contactName = "Pat Rivera";
const note = "Called about the spring tune-up";
let contactsUrl = ""; // set by the first test, used by the rest

// One client built through the real screens, then used by every test below.
test.describe.serial("clients and contacts", () => {
  test.beforeAll(() => {
    script("seed-packs"); // the pack picker reads the packs table; seeding is idempotent
  });
  test.afterAll(async () => {
    await deleteClientsNamed(clientName);
  });
  test.beforeEach(async ({ page }) => {
    await loginWithMfa(page);
  });

  test("creates a client with the HVAC pack, a contact with a custom field, and a note", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/clients$/); // the home page is the client list

    // client
    await page.getByRole("link", { name: "New client" }).click();
    await page.getByLabel("Name", { exact: true }).fill(clientName);
    await page.getByLabel("Time zone").selectOption("America/New_York");
    await page.getByLabel("Location name").fill("Main office");
    await page.getByLabel("Industry pack").selectOption({ label: "HVAC" });
    await page.getByRole("button", { name: "Create client" }).click();
    await expect(page).toHaveURL(/\/clients\/\d+\/contacts$/);
    contactsUrl = new URL(page.url()).pathname;
    await expect(page.getByRole("link", { name: clientName })).toBeVisible();
    await page.goto("/clients");
    await expect(page.getByRole("link", { name: clientName })).toBeVisible();

    // contact, with fields the HVAC pack defined
    await page.goto(contactsUrl);
    await page.getByRole("link", { name: "Add contact" }).click();
    await page.getByLabel("First name").fill("Pat");
    await page.getByLabel("Last name").fill("Rivera");
    await page.getByLabel("Email", { exact: true }).fill("pat.rivera@example.com");
    await page.getByLabel("Phone", { exact: true }).fill("(212) 456-7890");
    await page.getByLabel("Tags", { exact: false }).fill("maintenance_member");
    await page.getByLabel("Maintenance plan").fill("Gold plan");
    await page.getByLabel("Equipment brand").selectOption("Carrier");
    await page.getByRole("button", { name: "Save contact" }).click();
    await expect(page.getByRole("heading", { name: contactName })).toBeVisible();
    await expect(page.getByText("Gold plan")).toBeVisible();
    await expect(page.getByText("Carrier")).toBeVisible();
    await expect(page.getByText("(212) 456-7890")).toBeVisible();

    // note
    await page.getByLabel("Note", { exact: true }).fill(note);
    await page.getByRole("button", { name: "Add note" }).click();
    await expect(page.getByText(note)).toBeVisible();
    await expect(page.getByLabel("Note", { exact: true })).toHaveValue("");

    // the contact is in the client's list
    await page.goto(contactsUrl);
    await expect(page.getByRole("link", { name: contactName })).toBeVisible();
  });

  test("an invalid phone shows an error next to the phone field", async ({ page }) => {
    await page.goto(`${contactsUrl}/new`);
    await page.getByLabel("First name").fill("Sam");
    await page.getByLabel("Phone", { exact: true }).fill("not a phone");
    await page.getByRole("button", { name: "Save contact" }).click();
    const phone = page.getByLabel("Phone", { exact: true });
    await expect(phone).toHaveAttribute("aria-invalid", "true");
    await expect(phone).toHaveAccessibleDescription("Phone not valid");
    await expect(page).toHaveURL(/\/contacts\/new$/);
  });

  test("search, tag filter and segment picker narrow the contact list", async ({ page }) => {
    const row = page.getByRole("link", { name: contactName });
    const search = async (term: string) => {
      await page.goto(contactsUrl);
      await page.getByLabel("Search").fill(term);
      await page.getByRole("button", { name: "Apply" }).click();
    };

    for (const term of ["rivera", "pat riv", "PAT.RIVERA@EXAMPLE", "212456"]) {
      await search(term);
      await expect(row, `search "${term}"`).toBeVisible();
    }
    await search("zzz, (nobody)");
    await expect(row).toBeHidden();
    await expect(page.getByText("No contacts match")).toBeVisible();

    await page.goto(contactsUrl);
    await page.getByLabel("Tag").selectOption("maintenance_member");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(row).toBeVisible();

    await page.goto(contactsUrl);
    await page.getByLabel("Segment").selectOption({ label: "Maintenance plan members" });
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(row).toBeVisible();
    await page.getByLabel("Segment").selectOption({ label: "Past customers without a plan" });
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(row).toBeHidden();
    await expect(page.getByText("No contacts match these filters.")).toBeVisible(); // an empty result, not a failed query
  });

  test("adds a task and marks it done, and records a consent", async ({ page }) => {
    await page.goto(contactsUrl);
    await page.getByRole("link", { name: contactName }).click();

    await page.getByLabel("Task", { exact: true }).fill("Send the quote");
    await page.getByRole("button", { name: "Add task" }).click();
    await expect(page.getByText("Send the quote")).toBeVisible();
    await page.getByRole("button", { name: "Mark done: Send the quote" }).click();
    await expect(page.getByText(/^Done /)).toBeVisible();
    await expect(page.getByRole("button", { name: "Mark done: Send the quote" })).toBeHidden();

    await page.getByLabel("Status", { exact: true }).selectOption("granted");
    await page.getByRole("button", { name: "Record consent" }).click();
    await expect(page.getByRole("table", { name: "Consent in force" })).toContainText("granted");
  });

  test("deleting a contact asks first, then removes it", async ({ page }) => {
    await page.goto(contactsUrl);
    await page.getByRole("link", { name: contactName }).click();
    await expect(page.getByRole("heading", { name: contactName })).toBeVisible();

    await page.getByRole("button", { name: "Delete contact" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("heading", { name: contactName })).toBeVisible();

    await page.getByRole("button", { name: "Delete contact" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete contact" }).click();
    await expect(page).toHaveURL(new RegExp(`${contactsUrl}$`));
    await expect(page.getByRole("link", { name: contactName })).toBeHidden();
  });
});
