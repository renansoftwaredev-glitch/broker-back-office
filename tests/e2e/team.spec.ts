import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { type Credentials, expand, hydrated, loginWithMfa, savePassword, script, submitCode } from "./helpers";
import { type MockGhl, startMockGhl } from "./mock-ghl";
import { clearMail, createMember, deleteClientsNamed, deleteUserByEmail, enrollTotp, randomPassword, totp, waitForTokenLink } from "./users";

// The Team and Audit log screens and what staff see (Task 24). This spec's own admin joins the suite's single agency (whose owner is the
// global setup's e2e owner), so the Owner role is never offered. The invited staff member reaches one client; the other staff member none.
// The dev server sends GHL calls to the mock of mock-ghl.ts (playwright.config.ts), so connecting a client to GHL reaches no real GHL.
const adminEmail = "e2e-team-admin@example.com";
const staffEmail = "e2e-team-staff@example.com";
const zeroEmail = "e2e-team-zero@example.com";
const CLIENT_A = "E2E Team A";
const CLIENT_B = "E2E Team B";
const LOCATION = `e2eTeam${Date.now()}`; // run-stamped: a GHL location belongs to one client only
const TOKEN = "e2e-fake-token-0123456789";
let admin: Credentials;
let zero: Credentials;
let mock: MockGhl;
let clientA = 0;

const memberRow = (page: Page, email: string) => page.getByRole("table", { name: "Team members" }).getByRole("row").filter({ hasText: email });
const noControls = (page: Page) => expect(page.locator("main").locator("button, input, select, textarea, summary")).toHaveCount(0);

async function axe(page: Page) {
  const { violations } = await new AxeBuilder({ page }).exclude("nextjs-portal").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
}

test.describe.serial("team and audit log", () => {
  test.beforeAll(async () => {
    script("seed-packs");
    mock = await startMockGhl();
    for (const name of [CLIENT_A, CLIENT_B]) await deleteClientsNamed(name); // left by an interrupted run
    await deleteUserByEmail(staffEmail);
    await clearMail(staffEmail);
    const created = await createMember(adminEmail, { role: "admin" });
    admin = { email: adminEmail, password: created.password, totpSecret: await enrollTotp(adminEmail, created.password) };
    const none = await createMember(zeroEmail, { role: "staff" });
    zero = { email: zeroEmail, password: none.password, totpSecret: await enrollTotp(zeroEmail, none.password) };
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

  test("admin creates two clients, renames a pipeline of the first and connects it to GHL", async ({ page }) => {
    await loginWithMfa(page, admin);
    for (const name of [CLIENT_A, CLIENT_B]) {
      await page.goto("/clients/new");
      await hydrated(page);
      await page.getByLabel("Name (required)", { exact: true }).fill(name);
      await page.getByLabel("Time zone (required)").selectOption("America/Chicago");
      await page.getByLabel("Location name (required)").fill("Main office");
      await page.getByLabel("Industry pack (required)").selectOption({ label: "HVAC" });
      await page.getByRole("button", { name: "Create client" }).click();
      await expect(page).toHaveURL(/\/clients\/\d+\/contacts$/);
      if (name === CLIENT_A) clientA = Number(/\/clients\/(\d+)\//.exec(page.url())![1]);
    }

    await page.goto(`/clients/${clientA}/settings/pipelines`);
    await hydrated(page);
    const rename = await expand(page, "Rename pipeline Service and install");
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
    await expect(page.getByRole("status").filter({ hasText: `Invite sent to ${staffEmail}.` })).toBeVisible();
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
    await expect(page.getByText("Start export to GHL", { exact: true })).toBeVisible();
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
    await page.getByLabel("Area").selectOption("team");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/area=team/);
    const invited = log.getByRole("row").filter({ hasText: "member.invited" }).filter({ hasText: staffEmail });
    await expect(invited).toHaveCount(1); // inviting again sent an email and wrote nothing
    await expect(invited).toContainText("Invited a member"); // the action in words, its code beside it
    await expect(invited).toContainText(adminEmail); // who invited
    await expect(log.getByRole("row").filter({ hasText: "settings." })).toHaveCount(0);

    await page.getByLabel("Area").selectOption("settings");
    await page.getByLabel("Client", { exact: true }).selectOption({ label: CLIENT_A });
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/area=settings/);
    const renamed = log.getByRole("row").filter({ hasText: "settings.pipelines.update" });
    await expect(renamed).toHaveCount(1);
    await expect(renamed).toContainText(adminEmail);
    await renamed.getByText("Show changes").click();
    await expect(renamed).toContainText("name: Service and install → Service and repair");
    // The GHL save lists the location it connected, never the token.
    const connected = log.getByRole("row").filter({ hasText: "ghl.connection_saved" });
    await expect(connected).toHaveCount(1);
    await connected.getByText("Show changes").click();
    await expect(connected).toContainText(`ghl_location_id: (empty) → ${LOCATION}`);
    expect(await page.content()).not.toContain(TOKEN);
    await expect(log.getByRole("row").filter({ hasText: "member." })).toHaveCount(0);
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

    await row.getByRole("button", { name: `Remove ${zeroEmail}` }).click();
    await page.getByRole("dialog", { name: `Remove ${zeroEmail} from the team?` }).getByRole("button", { name: "Remove member" }).click();
    const removed = page.getByRole("status").filter({ hasText: `${zeroEmail} was removed from the team.` });
    await expect(removed).toBeVisible();
    await expect(removed).toBeFocused(); // the row and its button are gone
    await expect(row).toHaveCount(0);
  });
});
