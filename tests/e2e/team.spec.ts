import { expect, type Page, test } from "@playwright/test";
import { auditRows, axe, createClientInUi, type Credentials, hydrated, localQuery, loginWithMfa, savePassword, script, submitCode } from "./helpers";
import { type MockGhl, startMockGhl } from "./mock-ghl";
import { clearMail, createMemberInEmptyAgency, deleteAgency, deleteClientsNamed, deleteUserByEmail, randomPassword, signedUp, totp, waitForTokenLink } from "./users";

// The Team and Audit log screens and what staff see (Task 24). This spec's own admin joins the suite's single agency (whose owner is the
// global setup's e2e owner), so the Owner role is never offered. The invited staff member reaches one client; the other staff member none.
// The dev server sends GHL calls to the mock of mock-ghl.ts (playwright.config.ts), so connecting a client to GHL reaches no real GHL.
const adminEmail = "e2e-team-admin@example.com";
const staffEmail = "e2e-team-staff@example.com";
const zeroEmail = "e2e-team-zero@example.com";
const otherEmail = "e2e-team-other@example.com"; // QF-3 SA1: someone of another agency
const CLIENT_A = "E2E Team A";
const CLIENT_B = "E2E Team B";
const LOCATION = `e2eTeam${Date.now()}`; // run-stamped: a GoHighLevel location belongs to one client only
const TOKEN = "e2e-fake-token-0123456789";
let admin: Credentials;
let zero: Credentials;
let mock: MockGhl;
let clientA = 0;

const memberRow = (page: Page, email: string) => page.getByRole("table", { name: "Team members" }).getByRole("row").filter({ hasText: email });
// a field's "Details" (its key, to read: Task 98-4e) is the one disclosure staff may open
const noControls = (page: Page) => expect(page.locator("main").locator("button, input, select, textarea, summary:not([aria-label^='Details of '])")).toHaveCount(0);

test.describe.serial("team and audit log", () => {
  test.beforeAll(async () => {
    script("seed-packs");
    mock = await startMockGhl();
    for (const name of [CLIENT_A, CLIENT_B]) await deleteClientsNamed(name); // left by an interrupted run
    await deleteUserByEmail(staffEmail);
    await clearMail(staffEmail);
    admin = await signedUp(adminEmail, { role: "admin" });
    zero = await signedUp(zeroEmail, { role: "staff" });
  });
  test.afterAll(async () => {
    await mock?.close();
    for (const name of [CLIENT_A, CLIENT_B]) await deleteClientsNamed(name);
    for (const email of [staffEmail, zeroEmail, adminEmail]) await deleteUserByEmail(email);
  });

  test("admin: the Team page offers Invite member, without the Owner role", async ({ page }) => {
    await loginWithMfa(page, admin);
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Team", exact: true }).click();
    await expect(page).toHaveURL(/\/agency\/team$/);
    await expect(page.getByRole("heading", { level: 1, name: "Team" })).toBeVisible();
    await hydrated(page);
    // An admin cannot change or remove the owner; the row says why instead of offering it.
    await expect(memberRow(page, "e2e-owner@example.com")).toContainText("Only an owner can change or remove an owner.");
    await expect(memberRow(page, "e2e-owner@example.com").getByRole("button")).toHaveCount(0);
    // Nobody changes their own role or removes themselves here (TR8).
    await expect(memberRow(page, adminEmail)).toContainText("This is you. Another owner or admin can change your role.");
    await expect(memberRow(page, adminEmail).getByRole("button")).toHaveCount(0);
    await axe(page);

    const open = page.getByRole("button", { name: "Invite member" });
    await open.click();
    const dialog = page.getByRole("dialog", { name: "Invite member" });
    const role = dialog.getByLabel("Role");
    await expect(role.locator("option")).toHaveText(["Admin", "Staff"]);
    await expect(role).toHaveValue("staff");
    await expect(dialog.getByRole("group", { name: "Clients they can see" })).toBeVisible();
    await axe(page);
    await role.selectOption("admin");
    await expect(dialog.getByRole("group", { name: "Clients they can see" })).toHaveCount(0); // owners and admins see every client
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(open).toBeFocused();
  });

  test("admin creates two clients, renames a pipeline of the first and connects it to GoHighLevel", async ({ page }) => {
    await loginWithMfa(page, admin);
    for (const name of [CLIENT_A, CLIENT_B]) {
      await page.goto("/clients/new");
      await hydrated(page);
      await createClientInUi(page, name, { zone: "America/Chicago" });
      if (name === CLIENT_A) clientA = Number(/\/clients\/(\d+)/.exec(page.url())![1]);
    }

    await page.goto(`/clients/${clientA}/settings/pipelines`);
    await hydrated(page);
    await page.getByRole("button", { name: "More actions for pipeline Service and install" }).click(); // Task 98-4e: in the pipeline's menu
    await page.getByRole("menuitem", { name: "Rename pipeline" }).click();
    const rename = page.getByRole("region", { name: "Rename pipeline Service and install" });
    await rename.getByLabel("Name (required)").fill("Service and repair");
    await rename.getByRole("button", { name: "Save name" }).click();
    await expect(page.getByRole("region", { name: "Service and repair", exact: true })).toBeVisible();

    await page.goto(`/clients/${clientA}/settings/ghl`);
    await hydrated(page);
    await page.getByLabel("Location ID (required)").fill(LOCATION);
    await page.getByLabel("Private integration token (required)").fill(TOKEN);
    await page.getByRole("button", { name: "Save connection" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Connected to E2E Mock Location" })).toBeVisible();
    await page.waitForLoadState("networkidle"); // the save ends with a refresh; let it finish before the page closes
  });

  test("admin invites staff to one client; the staff member accepts, sees only that client and cannot change its settings", async ({ page }) => {
    await loginWithMfa(page, admin);
    await page.goto("/agency/team");
    await hydrated(page);
    await page.getByRole("button", { name: "Invite member" }).click();
    const dialog = page.getByRole("dialog", { name: "Invite member" });
    await dialog.getByLabel("Email (required)").fill(staffEmail);
    await dialog.getByRole("group", { name: "Clients they can see" }).getByLabel(CLIENT_A, { exact: true }).check();
    await dialog.getByRole("button", { name: "Send invite" }).click();
    await expect(page.getByRole("status").filter({ hasText: `${staffEmail} is invited. Someone new gets an email to set a password. Someone with an account signs in with it.` })).toBeVisible(); // QF-3 SA1: one sentence for every invite
    await expect(dialog).toBeHidden();
    const row = memberRow(page, staffEmail);
    await expect(row).toContainText("Invite sent");
    await expect(row).toContainText("Staff");
    await expect(row).toContainText(CLIENT_A);
    await expect(row).not.toContainText(CLIENT_B);

    // Invite again sends a second email; the link in it is the one used.
    await clearMail(staffEmail);
    await row.getByRole("button", { name: `Invite again: ${staffEmail}` }).click();
    await expect(page.getByRole("status").filter({ hasText: `Invite sent again to ${staffEmail}.` })).toBeVisible();
    const link = await waitForTokenLink(staffEmail);

    await page.context().clearCookies();
    await page.goto(link);
    await expect(page).toHaveURL(/\/set-password$/);
    await savePassword(page, randomPassword());
    await expect(page).toHaveURL(/\/mfa\/enroll$/);
    const secret = (await page.getByTestId("totp-secret").innerText()).trim();
    await submitCode(page, totp(secret).generate());
    await expect(page).toHaveURL(/\/hq$/);
    await expect(page.getByText("1 active client", { exact: true })).toBeVisible();

    await page.goto("/clients");
    await expect(page.getByRole("table", { name: "Clients" }).getByRole("rowheader")).toHaveText([CLIENT_A]);
    await expect(page.getByRole("link", { name: "New client" })).toHaveCount(0);
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Team", exact: true })).toHaveCount(0);

    // Settings are read-only for staff, the GHL connection included; Sync stays usable (spec §8.1).
    await page.goto(`/clients/${clientA}/settings/fields`);
    await expect(page.getByRole("heading", { name: "Contact fields" })).toBeVisible();
    await expect(page.getByText("Only owners and admins can change them.", { exact: false })).toBeVisible();
    await noControls(page);
    await page.goto(`/clients/${clientA}/settings/pipelines`);
    await expect(page.getByRole("region", { name: "Service and repair", exact: true })).toBeVisible();
    await noControls(page);
    await page.goto(`/clients/${clientA}/settings/ghl`);
    await expect(page.getByText("Connected", { exact: true })).toBeVisible();
    await expect(page.getByText(LOCATION, { exact: true })).toBeVisible();
    await noControls(page);
    await page.goto(`/clients/${clientA}/settings/sync`);
    await expect(page.getByText("Start export to GoHighLevel", { exact: true })).toBeVisible();
  });

  // QF-3 SA1 (QA-2 findings-access.md): someone who belongs to another agency is never added, and the inviter reads the very same words as
  // for any invite, so the Team page tells nobody whether an account exists. The person keeps their own agency.
  test("admin invites someone of another agency: the same words, nobody added, and they keep their own agency", async ({ page }) => {
    const other = await createMemberInEmptyAgency(otherEmail);
    try {
      await loginWithMfa(page, admin);
      await page.goto("/agency/team");
      await hydrated(page);
      await page.getByRole("button", { name: "Invite member" }).click();
      const dialog = page.getByRole("dialog", { name: "Invite member" });
      await dialog.getByLabel("Email (required)").fill(otherEmail);
      await dialog.getByLabel("Role").selectOption("admin");
      await dialog.getByRole("button", { name: "Send invite" }).click();
      await expect(page.getByRole("status").filter({ hasText: `${otherEmail} is invited. Someone new gets an email to set a password. Someone with an account signs in with it.` })).toBeVisible();
      await expect(dialog).toBeHidden();
      await page.reload();
      await hydrated(page);
      await expect(memberRow(page, otherEmail)).toHaveCount(0);
      expect(localQuery<{ agency_id: number }>(`select m.agency_id from public.agency_members m join auth.users u on u.id = m.user_id where u.email = '${otherEmail}'`)).toEqual([
        { agency_id: other.agencyId },
      ]);
    } finally {
      await deleteUserByEmail(otherEmail);
      await deleteAgency(other.agencyId);
    }
  });

  test("staff with no assignment sees the empty state", async ({ page }) => {
    await loginWithMfa(page, zero); // lands on /hq
    for (const path of ["/hq", "/clients"]) {
      if (path !== "/hq") await page.goto(path);
      await expect(page.getByText("No clients are assigned to you yet", { exact: true })).toBeVisible();
      await expect(page.getByText("Ask an owner or admin.", { exact: true })).toBeVisible();
    }
    await expect(page.getByRole("link", { name: "New client" })).toHaveCount(0);
    expect((await page.goto("/clients/new"))?.status()).toBe(404);
    expect((await page.goto("/agency/team"))?.status()).toBe(404);
    expect((await page.goto("/agency/audit"))?.status()).toBe(404);
  });

  test("admin: the audit log lists the invite under Team and the pipeline rename under Settings", async ({ page }) => {
    await loginWithMfa(page, admin);
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Audit log", exact: true }).click();
    await expect(page).toHaveURL(/\/agency\/audit$/);
    await expect(page.getByRole("heading", { level: 1, name: "Audit log" })).toBeVisible();
    await expect(page.getByLabel("Area")).toHaveValue("all");
    await axe(page);

    const log = page.getByRole("table", { name: "Audit log entries" });
    // Task 98-4c: a filter applies as it is chosen (no Apply); the action is a sentence, its code only the tooltip; rows sit under their day
    await hydrated(page);
    await expect(page.getByRole("button", { name: "Apply" })).toHaveCount(0);
    await page.getByLabel("Area").selectOption("team");
    await expect(page).toHaveURL(/area=team/);
    const invited = auditRows(log, "member.invited").filter({ hasText: staffEmail });
    await expect(invited).toHaveCount(1); // inviting again sent an email and wrote nothing
    await expect(invited).toContainText("Invited a member"); // the action in words
    await expect(invited.locator('[data-code="member.invited"]')).not.toHaveAttribute("title"); // the code is no tooltip either (fix round 1, N2)
    await expect(invited).toContainText(adminEmail); // who invited
    await expect(log.getByRole("columnheader", { name: /^Today, [A-Z][a-z]{2} \d{1,2}, \d{4}$/ })).toHaveCount(1);
    const codes = await log.locator("[data-code]").evaluateAll((all) => all.map((el) => el.getAttribute("data-code")!));
    const text = await log.innerText();
    for (const code of codes) expect(text, code).not.toContain(code); // no dotted code on screen
    await expect(auditRows(log, "settings.")).toHaveCount(0);

    await page.getByLabel("Area").selectOption("settings");
    await expect(page).toHaveURL(/area=settings/);
    await page.getByLabel("Client", { exact: true }).selectOption({ label: CLIENT_A });
    await expect(page).toHaveURL(/client=\d+/);
    const renamed = auditRows(log, "settings.pipelines.update");
    await expect(renamed).toHaveCount(1);
    await expect(renamed).toContainText(adminEmail);
    await renamed.getByText("Show changes").click();
    await expect(renamed).toContainText("name: Service and install → Service and repair");
    // The GHL save lists the location it connected, never the token.
    const connected = auditRows(log, "ghl.connection_saved");
    await expect(connected).toHaveCount(1);
    await connected.getByText("Show changes").click();
    await expect(connected).toContainText(`ghl_location_id: (empty) → ${LOCATION}`);
    expect(await page.content()).not.toContain(TOKEN);
    await expect(auditRows(log, "member.")).toHaveCount(0);
    // About links to where the change lives: the pipeline rename to the client's pipeline settings
    await expect(renamed.getByRole("link", { name: "Pipeline" })).toHaveAttribute("href", /\/clients\/\d+\/settings\/pipelines$/);
    await axe(page);
  });

  test("admin assigns a client, changes a role and removes a member; each change is announced", async ({ page }) => {
    await loginWithMfa(page, admin);
    await page.goto("/agency/team");
    await hydrated(page);
    const row = memberRow(page, zeroEmail);
    await expect(row).toContainText("None yet");

    await row.getByRole("button", { name: `Assign clients to ${zeroEmail}` }).click();
    const assign = page.getByRole("dialog", { name: `Clients ${zeroEmail} can see` });
    await assign.getByLabel(CLIENT_B, { exact: true }).check();
    await assign.getByRole("button", { name: "Save clients" }).click();
    await expect(page.getByRole("status").filter({ hasText: `Saved the clients ${zeroEmail} can see.` })).toBeVisible();
    await expect(row).toContainText(CLIENT_B);

    const changeRole = row.getByRole("button", { name: `Change role of ${zeroEmail}` });
    await changeRole.click();
    const change = page.getByRole("dialog", { name: `Change the role of ${zeroEmail}` });
    const newRole = change.getByLabel("New role");
    await expect(newRole.locator("option")).toHaveText(["Choose a role", "Admin"]); // not the current role, and no Owner for an admin
    await expect(newRole).toHaveValue(""); // nothing is chosen for them
    await change.getByRole("button", { name: "Change role" }).click();
    await expect(change.getByRole("alert")).toHaveText("Choose a role");
    await newRole.selectOption("admin");
    await change.getByRole("button", { name: "Change role" }).click();
    await expect(page.getByRole("status").filter({ hasText: `Role of ${zeroEmail} changed to Admin.` })).toBeVisible();
    await expect(row).toContainText("All clients");
    await expect(changeRole).toBeFocused(); // closing the dialog hands focus back to its button

    // Task 98-4: Remove waits in the row's menu
    await expect(row.getByRole("button", { name: /^Remove/ })).toHaveCount(0);
    await row.getByRole("button", { name: `More actions for ${zeroEmail}` }).click();
    await page.getByRole("menuitem", { name: "Remove from the team" }).click();
    await page.getByRole("dialog", { name: `Remove ${zeroEmail} from the team?` }).getByRole("button", { name: "Remove member" }).click();
    const removed = page.getByRole("status").filter({ hasText: `${zeroEmail} was removed from the team.` });
    await expect(removed).toBeVisible();
    await expect(removed).toBeFocused(); // the row and its button are gone
    await expect(row).toHaveCount(0);
  });
});
