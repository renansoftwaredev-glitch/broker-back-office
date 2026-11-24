import { expect, test, type Page } from "@playwright/test";
import { expectColor } from "./helpers/color";
import { createClientInUi, type Credentials, headerPanel, hydrated, localQuery, loginWithMfa, menuAction, script } from "./helpers";
import { contactTags, deleteClientsNamed, deleteUserByEmail, seedInboundText, signedUp } from "./users";

const memberEmail = "e2e-clients@example.com"; // this spec's own member, with its own TOTP factor
const clientName = `E2E HVAC ${Date.now()}`;
const contactName = "Pat Rivera";
const note = "Called about the spring tune-up";
let member: Credentials;
let contactsUrl = ""; // set by the first test, used by the rest

// Opens a page and waits until its forms are live, so nothing is typed into a form that is not hydrated yet.
async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}

// The contact page keeps its add forms closed; this opens one (the summary is the disclosure's title, not a button).
const openForm = (page: Page, title: string) => page.locator("summary", { hasText: title }).click();

// One client built through the real screens, then used by every test below.
test.describe.serial("clients and contacts", () => {
  test.beforeAll(async () => {
    script("seed-packs"); // the pack picker reads the packs table; seeding is idempotent
    member = await signedUp(memberEmail);
  });
  test.afterAll(async () => {
    await deleteClientsNamed(clientName);
    await deleteUserByEmail(memberEmail);
  });
  test.beforeEach(async ({ page }) => {
    await loginWithMfa(page, member);
  });

  test("creates a client with the HVAC pack, a contact with a custom field, and a note", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/hq$/); // the home page is HQ
    await page.goto("/clients");

    // client
    await page.getByRole("link", { name: "New client" }).click();
    await hydrated(page);
    contactsUrl = await createClientInUi(page, clientName);
    await expect(page.getByRole("button", { name: `Switch client. Current client: ${clientName}` })).toBeVisible(); // the switcher names it (Task 96)
    // QA-1 G4, G25: it opens on its Home, the setup checklist, whose h1 is the client's name with the greeting under it
    await expect(page.getByRole("region", { name: `Get ${clientName} ready to run on its own` })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(clientName);
    await expect(page.locator('[data-slot="page-header"] h1 + p')).toHaveText(/^Good (morning|afternoon|evening) · /);
    await page.goto("/clients");
    await expect(page.getByRole("link", { name: clientName })).toBeVisible();

    // contact, with fields the HVAC pack defined
    await open(page, contactsUrl);
    await page.getByRole("link", { name: "Add contact" }).click();
    await hydrated(page);
    await page.getByLabel("First name").fill("Pat");
    await page.getByLabel("Last name").fill("Rivera");
    await page.getByLabel("Email", { exact: true }).fill("pat.rivera@example.com");
    await page.getByLabel("Phone", { exact: true }).fill("(212) 456-7890");
    // the tag picker (Task QF-2, QA-1 C1): typed as words, the pack's maintenance_member is chosen (the Tag filter below finds it)
    const tags = page.getByLabel("Tags", { exact: true });
    await tags.fill("Maintenance member");
    await expect(page.getByRole("option", { name: "Maintenance member", exact: true })).toBeVisible();
    await tags.press("Enter");
    await expect(page.getByRole("list", { name: "Tags chosen" }).getByText("Maintenance member", { exact: true })).toBeVisible();
    await expect(tags).toHaveValue("");
    await expect(tags).toBeFocused();
    await page.getByLabel("Maintenance plan").fill("Gold plan");
    await page.getByLabel("Equipment brand").selectOption("Carrier");
    await page.getByRole("button", { name: "Save contact" }).click();
    await expect(page.getByRole("heading", { name: contactName })).toBeVisible();
    const fields = page.getByRole("region", { name: "Custom fields" }); // the edit form's options are text too
    await expect(fields.getByText("Gold plan")).toBeVisible();
    await expect(fields.getByText("Carrier")).toBeVisible();
    await expect(page.getByText("(212) 456-7890")).toBeVisible();

    // note
    await hydrated(page);
    await expect(page.getByLabel("Note", { exact: true })).toBeHidden(); // closed until asked for
    // Task 98-2b: Add note is a header button; it opens the form under the header with focus in it
    await page.getByRole("button", { name: "Add note", exact: true }).click();
    await expect(page.getByLabel("Note", { exact: true })).toBeFocused();
    await page.getByLabel("Note", { exact: true }).fill(note);
    await page.getByRole("button", { name: "Save note" }).click();
    await expect(page.getByText(note)).toBeVisible();
    await expect(page.getByLabel("Note", { exact: true })).toHaveValue("");

    // the contact is in the client's list
    await page.goto(contactsUrl);
    await expect(page.getByRole("link", { name: contactName })).toBeVisible();
  });

  // QA-1 G5: the slowest field of the form, preselected to the browser's own zone, with the US zones first in the Clients list's words
  test("QA-1 G5: New client's time zone starts on the browser's zone, US zones first in words; none chosen asks for one", async ({ page }) => {
    await open(page, "/clients/new");
    const zone = page.getByLabel("Time zone (required)");
    await expect(zone).toHaveValue(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone));
    await expect(zone.locator("optgroup").first()).toHaveAttribute("label", "United States");
    await expect(zone.locator("optgroup").first().locator("option")).toHaveText([
      "New York (Eastern)",
      "Chicago (Central)",
      "Denver (Mountain)",
      "Phoenix (Mountain Standard)",
      "Los Angeles (Pacific)",
      "Anchorage (Alaska)",
      "Honolulu (Hawaii-Aleutian Standard)",
    ]);
    await expect(zone.locator('option[value="Africa/Abidjan"]')).toHaveText(/^Abidjan/); // the rest in words too, never Area/City
    await zone.selectOption("America/Chicago");
    await expect(zone).toHaveValue("America/Chicago");
    // none chosen (the form's own first option, which only a script can pick): the field asks for one in plain words; nothing is made
    await zone.evaluate((select: HTMLSelectElement) => {
      select.value = "";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await page.getByRole("button", { name: "Create client" }).click();
    await expect(zone).toHaveAccessibleDescription("Choose a time zone");
    await expect(page).toHaveURL(/\/clients\/new$/);
  });

  test("an invalid phone shows an error next to the phone field", async ({ page }) => {
    await open(page, `${contactsUrl}/new`);
    await page.getByLabel("First name").fill("Sam");
    await page.getByLabel("Phone", { exact: true }).fill("not a phone");
    await page.getByRole("button", { name: "Save contact" }).click();
    const phone = page.getByLabel("Phone", { exact: true });
    await expect(phone).toHaveAttribute("aria-invalid", "true");
    await expect(phone).toHaveAccessibleDescription("Phone not valid");
    await expect(phone).toBeFocused(); // focus moves to the first field in error
    await expect(page).toHaveURL(/\/contacts\/new$/);
  });

  test("search, tag filter and segment picker narrow the contact list", async ({ page }) => {
    const row = page.getByRole("link", { name: contactName });
    // Task 98-2a: the search runs as you type (and at once on Enter); there is no Search button. C543: each term is typed until its answer
    // is said. Under next dev, React's Strict Mode runs a new page's effects twice, and the second run's cleanup clears a search typed just
    // before it (WebKit types there most often; a built app runs them once), so that search is typed again. Fix round 1 (review M5): at
    // most 3 times (fix round 2, re-review m3: one open can lose one search), so a search that keeps losing what was typed still fails
    const search = async (term: string, answer: string) => {
      await open(page, contactsUrl);
      const box = page.getByLabel("Search", { exact: true });
      for (let tries = 1; ; tries++) {
        await box.fill("");
        await box.fill(term);
        if (await page.getByText(answer, { exact: true }).waitFor({ timeout: 10_000 }).then(() => true, () => false)) return;
        if (tries === 3) throw new Error(`the search for "${term}" did not answer "${answer}" in ${tries} tries`);
      }
    };
    await open(page, contactsUrl);
    await expect(page.getByRole("button", { name: "Search", exact: true })).toHaveCount(0);

    for (const term of ["rivera", "pat riv", "PAT.RIVERA@EXAMPLE", "212456"]) {
      await search(term, "1 contact on page 1.");
      await expect(row, `search "${term}"`).toBeVisible();
      // the text stays out of the address bar (and so out of request logs and history)
      expect(page.url()).toBe(new URL(contactsUrl, page.url()).href);
    }
    await search("zzz, (nobody)", "No contacts match your search.");
    await expect(row).toBeHidden();
    await expect(page.getByText("No contacts match your search.")).toBeVisible();
    await page.getByLabel("Search", { exact: true }).fill("");
    await expect(row).toBeVisible(); // an empty search shows the page's own list again

    await open(page, contactsUrl);
    await hydrated(page);
    await expect(page.getByLabel("Tag", { exact: true }).locator("option", { hasText: "Maintenance member" })).toHaveCount(1); // a tag shows as words (S7)
    await page.getByLabel("Tag", { exact: true }).focus();
    await page.getByLabel("Tag", { exact: true }).selectOption("maintenance_member"); // applies at once (S6): no Apply button
    await expect(page.getByRole("button", { name: "Apply" })).toHaveCount(0);
    await expect(row).toBeVisible();
    // 98-2 review I-2: the result is said in a status line the server fills; focus stays in the select
    await expect(page.locator('[data-slot="filter-result"]')).toHaveText("1 contact matches: tag Maintenance member.");
    await expect(page.locator('[data-slot="filter-result"]')).toHaveAttribute("role", "status");
    await expect(page.getByLabel("Tag", { exact: true })).toBeFocused();
    await expect(page).toHaveURL(/[?&]tag=maintenance_member/);
    // a search inside the tag filter
    await hydrated(page);
    await page.getByLabel("Search", { exact: true }).fill("rivera");
    await expect(row).toBeVisible();
    await page.getByLabel("Search", { exact: true }).fill("zzz");
    await page.getByLabel("Search", { exact: true }).press("Enter");
    await expect(page.getByText("No contacts match your search.")).toBeVisible();

    await open(page, contactsUrl);
    await hydrated(page);
    await page.getByLabel("Segment").selectOption({ label: "Maintenance plan members" });
    await expect(page).toHaveURL(/[?&]segment=\d+/);
    await expect(row).toBeVisible();
    await page.getByLabel("Segment").selectOption({ label: "Past customers without a plan" });
    await expect(row).toBeHidden();
    await expect(page.getByText("No contacts match these filters", { exact: true })).toBeVisible(); // an empty result, not a failed query
  });

  test("edits a contact and shows the new values", async ({ page }) => {
    await open(page, contactsUrl);
    await page.getByRole("link", { name: contactName }).click();
    await expect(page).toHaveURL(/\/contacts\/\d+$/); // QF-4 (P2): a row's page is fetched at the click, not before it
    await hydrated(page);
    // QF-2 review I3: a stored word tag whose words match an option ("New Lead", the pack's new_lead), as the lead webhook writes it, comes back
    // as stored on a save: no tag event but the one for the tag added
    await page.waitForURL(/\/contacts\/\d+$/);
    const patId = Number(/\/contacts\/(\d+)/.exec(page.url())![1]);
    localQuery(`update public.contacts set tags = tags || '{New Lead}'::text[] where id = ${patId} returning id`);
    const tagEvents = () =>
      localQuery<{ kind: string; tag: string }>(
        `select kind, payload #>> '{match,tag}' as tag from private.automation_events where subject_type = 'contact' and subject_id = ${patId} and kind like 'contact.tag%' order by id`,
      );
    const eventsBefore = tagEvents().length;
    await page.reload();
    await hydrated(page);

    await menuAction(page, `More actions for ${contactName}`, "Edit contact"); // Task 98-2b: in the header's ⋮ menu
    await headerPanel(page, "Edit contact");
    // the form starts with the stored values
    await expect(page.getByLabel("Phone", { exact: true })).toHaveValue("(212) 456-7890");
    await expect(page.getByLabel("Maintenance plan")).toHaveValue("Gold plan");
    await expect(page.getByLabel("Equipment brand")).toHaveValue("Carrier");

    await page.getByLabel("Phone", { exact: true }).fill("415 456 7890");
    await page.getByLabel("Maintenance plan").fill("Silver plan");
    // the stored tag is a chip; a new tag is added from the list as a key (Task QF-2, QA-1 C1)
    await expect(page.getByRole("button", { name: "Remove tag Maintenance member" })).toBeVisible();
    await page.getByLabel("Tags", { exact: true }).fill("Spring promo");
    await page.getByRole("option", { name: "Add new tag “Spring promo”" }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("(415) 456-7890")).toBeVisible();
    await expect(page.getByText("Silver plan")).toBeVisible();
    await expect(page.getByText("Gold plan")).toBeHidden();
    await expect(page.getByRole("region", { name: "Custom fields" }).getByText("Carrier")).toBeVisible(); // fields left alone keep their values
    await expect(page.getByText("(212) 456-7890")).toBeHidden();
    await expect(page.getByRole("region", { name: "Details" }).getByText("Spring promo", { exact: true })).toBeVisible();
    expect(await contactTags(patId)).toEqual(["maintenance_member", "New Lead", "spring_promo"]);
    expect(tagEvents().slice(eventsBefore)).toEqual([{ kind: "contact.tag_added", tag: "spring_promo" }]);
    // the Tag filter offers a tag the contacts carry, not only the client's tag options
    await open(page, contactsUrl);
    await page.getByLabel("Tag", { exact: true }).selectOption({ label: "Spring promo" });
    await expect(page.locator('[data-slot="filter-result"]')).toHaveText("1 contact matches: tag Spring promo.");
  });

  // Task QF-2 (QA-1 C2): Add contact says whose the email or phone already is, and offers their page or adding anyway
  test("Add contact asks first when the email or phone is already a contact's", async ({ page }) => {
    await open(page, `${contactsUrl}/new`);
    await page.getByLabel("First name").fill("Patricia");
    await page.getByLabel("Email", { exact: true }).fill("PAT.RIVERA@example.com");
    await page.getByRole("button", { name: "Save contact" }).click();
    const asked = page.getByRole("alert").filter({ hasText: "already has" });
    await expect(asked).toHaveText(/^Pat Rivera already has this email\. Open their page, or add anyway\./);
    await expect(page).toHaveURL(/\/contacts\/new$/); // nothing saved
    await asked.getByRole("link", { name: "Open their page" }).click();
    await expect(page.getByRole("heading", { name: contactName })).toBeVisible();

    await open(page, `${contactsUrl}/new`);
    await page.getByLabel("First name").fill("Sam");
    await page.getByLabel("Last name").fill("Second");
    await page.getByLabel("Phone", { exact: true }).fill("(415) 456-7890");
    await page.getByRole("button", { name: "Save contact" }).click();
    await expect(asked).toHaveText(/^Pat Rivera already has this phone number\./);
    await asked.getByRole("button", { name: "Add anyway" }).click();
    await expect(page.getByRole("heading", { name: "Sam Second" })).toBeVisible();
  });

  // QF-2 review I2: no option is active until ↑/↓ reaches one, so Enter in an empty tag field sends the form, as in any other field
  test("Enter in an empty tag field sends the form and adds no tag", async ({ page }) => {
    await open(page, `${contactsUrl}/new`);
    await page.getByLabel("First name").fill("Enter");
    await page.getByLabel("Last name").fill("Only");
    const tags = page.getByLabel("Tags", { exact: true });
    await tags.focus();
    await expect(page.getByRole("listbox", { name: "Tags to add" })).toBeVisible(); // the client's tags are listed
    await expect(tags).not.toHaveAttribute("aria-activedescendant");
    await tags.press("Enter");
    await expect(page.getByRole("heading", { name: "Enter Only" })).toBeVisible();
    await page.waitForURL(/\/contacts\/\d+$/);
    expect(await contactTags(Number(/\/contacts\/(\d+)/.exec(page.url())![1]))).toEqual([]);
  });

  test("adds a task due in the client's time zone and marks it done, and records a consent", async ({ page }) => {
    await open(page, contactsUrl);
    await page.getByRole("link", { name: contactName }).click();
    await hydrated(page);

    await page.getByRole("button", { name: "New task", exact: true }).click(); // Task 98-2b: a header button
    await page.getByLabel("Task", { exact: true }).fill("Send the quote");
    await page.getByLabel(/^Due \(optional, America\/New_York time\)/).fill("2026-12-01T09:00");
    await page.getByRole("button", { name: "Add task" }).click();
    await expect(page.getByText("Send the quote")).toBeVisible();
    // typed as 9:00 in the client's zone, shown as 9:00 in the client's zone
    await expect(page.getByText("Due Dec 1, 2026, 9:00 AM EST")).toBeVisible();
    await page.getByRole("button", { name: "Mark done: Send the quote" }).click();
    await expect(page.getByText(/^Done /)).toBeVisible();
    await expect(page.getByRole("button", { name: "Mark done: Send the quote" })).toBeHidden();

    await openForm(page, "Record consent");
    await page.getByLabel("Status", { exact: true }).selectOption("granted");
    await page.getByRole("button", { name: "Record consent" }).click();
    await expect(page.getByRole("list", { name: "Consent in force" })).toContainText("Granted"); // Task 98-2b: in the Contact rules card
  });

  // Task 102: a customer's text, stored as the inbound route stores it, is on the timeline as received; a STOP shows as it came
  test("a customer's text reply shows on the timeline as received", async ({ page }) => {
    await open(page, contactsUrl);
    await page.getByRole("link", { name: contactName }).click();
    await expect(page.getByRole("heading", { name: contactName })).toBeVisible();
    const [, clientId, contactId] = /\/clients\/(\d+)\/contacts\/(\d+)/.exec(page.url())!;
    await seedInboundText(Number(clientId), Number(contactId), "Yes, Tuesday works");
    await seedInboundText(Number(clientId), Number(contactId), "STOP");
    await page.reload();
    const timeline = page.getByRole("region", { name: "Activity" });
    const reply = timeline.getByRole("listitem").filter({ hasText: "Yes, Tuesday works · Received" });
    await expect(reply).toContainText("Text message, ");
    await expect(reply.locator("time")).toBeVisible();
    await expect(timeline.getByRole("listitem").filter({ hasText: "STOP · Received" })).toHaveCount(1);
  });

  test("deleting a contact asks first, then removes it", async ({ page }) => {
    await open(page, contactsUrl);
    await page.getByRole("link", { name: contactName }).click();
    await expect(page.getByRole("heading", { name: contactName })).toBeVisible();

    await hydrated(page);
    // Task 98-2b: no Delete button on the page; Send a message is the first action, Delete contact waits in the header's ⋮ menu
    await expect(page.getByRole("button", { name: "Delete contact" })).toHaveCount(0);
    const actions = page.locator('[data-slot="page-header"]').getByRole("button");
    // Task R4b-4: Call shows beside the phone in the header even before calling is set up (pressing it says what is missing)
    await expect(actions.first()).toHaveText("Call");
    await expect(actions.nth(1)).toHaveText("Send a message");
    const more = page.getByRole("button", { name: `More actions for ${contactName}` });
    await menuAction(page, `More actions for ${contactName}`, "Delete contact");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    // Keyboard focus on the destructive button is drawn at full strength (WCAG 1.4.11), not as a faint tinted ring.
    const confirm = dialog.getByRole("button", { name: "Delete contact" });
    await dialog.getByRole("button", { name: "Cancel" }).focus();
    await page.keyboard.press("Tab"); // a key press makes the focus a keyboard focus (:focus-visible)
    await expect(confirm).toBeFocused();
    // The ring is a solid 2px outline in the full-strength brass of --ring (no transparency part), 2px clear of the button.
    await expect(confirm).toHaveCSS("outline-style", "solid");
    await expect(confirm).toHaveCSS("outline-width", "2px");
    await expect(confirm).toHaveCSS("outline-offset", "2px");
    await expectColor(confirm, "outline-color", "oklch(0.53 0.1 72)");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    await expect(more).toBeFocused(); // focus goes back to ⋮
    await expect(page.getByRole("heading", { name: contactName })).toBeVisible();

    await menuAction(page, `More actions for ${contactName}`, "Delete contact");
    await page.getByRole("dialog").getByRole("button", { name: "Delete contact" }).click();
    await expect(page).toHaveURL(new RegExp(`${contactsUrl}$`));
    await expect(page.getByRole("link", { name: contactName })).toBeHidden();
  });
});
