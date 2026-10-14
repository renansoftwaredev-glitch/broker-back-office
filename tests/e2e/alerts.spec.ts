import { expect, test } from "@playwright/test";
import { axe, hydrated, localQuery, loginWithMfa, owner } from "./helpers";
import { createClientAsAdmin, deleteClientsNamed } from "./users";

// Team alerts in the app (engine Task 82, ruling EN136: texts to the team are not built yet). Usability acceptance: the bell in the top bar
// says how many alerts are unread, shows a new one when opened, and the Alerts page marks them all read in one click. The alerts are added
// through notification_add, the function the engine's "Notify the team" step calls.
const CLIENT = "E2E Team Alerts";
let clientId = 0;
let userId = "";
let added = 0;

function addAlert(text: string) {
  localQuery(`select public.notification_add(${clientId}, '${userId}', '${text}', '/clients/${clientId}/workflows', 'e2e:${Date.now()}:${++added}') as made`);
}

test.describe.serial("team alerts", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT);
    clientId = await createClientAsAdmin(CLIENT);
    userId = localQuery<{ id: string }>(`select id from auth.users where email = '${owner().email}'`)[0]!.id;
    localQuery(`delete from public.notifications where user_id = '${userId}' returning id`);
    addAlert("New lead: Dana");
    addAlert("New lead: Sam");
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
  });
  test.beforeEach(async ({ page }) => {
    await loginWithMfa(page);
  });

  test("a member sees a new alert under the bell and marks them all read in one click", async ({ page }) => {
    await page.goto(`/clients/${clientId}`);
    await hydrated(page);
    const bell = page.getByRole("button", { name: "Alerts, 2 unread" });
    await expect(bell).toBeVisible();

    addAlert("New lead: Kim"); // while the page is open: opening the bell shows it
    await bell.click();
    const list = page.getByRole("dialog", { name: "Alerts" });
    await expect(list.getByText("New lead: Kim")).toBeVisible();
    await expect(list.getByText("New lead: Dana")).toBeVisible();
    await expect(page.getByRole("button", { name: "Alerts, 3 unread" })).toBeVisible();
    await axe(page);

    await list.getByRole("link", { name: "See all alerts" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Alerts" })).toBeVisible();
    await expect(list).toBeHidden();
    const alerts = page.getByRole("list", { name: "Alerts", exact: true });
    await expect(alerts.getByRole("listitem")).toHaveCount(3);
    await expect(alerts.getByRole("listitem").first()).toContainText("New lead: Kim");
    await expect(alerts.getByRole("link", { name: "New lead: Kim" })).toHaveAttribute("href", `/clients/${clientId}/workflows`);
    await expect(alerts.getByRole("listitem").first()).toContainText(CLIENT);

    // by keyboard; the button stays where the focus is, now dimmed (review M2, WCAG 2.4.3)
    const markAll = page.getByRole("button", { name: "Mark all read" });
    await markAll.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("status").filter({ hasText: "All alerts are marked read." })).toBeVisible();
    await expect(page.getByRole("button", { name: "Alerts", exact: true })).toBeVisible();
    await expect(markAll).toHaveAttribute("aria-disabled", "true");
    await expect(markAll).toBeFocused();
    await page.keyboard.press("Enter"); // nothing left to mark: no second request, no error
    await expect(page.locator("#alerts-error")).toHaveCount(0);
  });

  test("the alerts page works at 375 px and passes axe", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    addAlert("A new lead came in from the website form with a long note that has to wrap on a phone screen");
    await page.goto("/alerts");
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 1, name: "Alerts" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "the page does not scroll sideways").toBe(true);
    await axe(page);
    // below 768 px the bell is in the menu sheet (Task 96 review I1), with its count
    await page.getByRole("button", { name: "Open navigation" }).click();
    const bell = page.getByRole("dialog", { name: "Navigation" }).getByRole("button", { name: "Alerts, 1 unread" });
    await expect(bell).toBeVisible();
    const box = await bell.boundingBox();
    expect(Math.min(box!.width, box!.height)).toBeGreaterThanOrEqual(24);
    await bell.click();
    await expect(page.getByRole("dialog", { name: "Alerts" })).toBeVisible(); // the list opens inside the sheet
  });
});
