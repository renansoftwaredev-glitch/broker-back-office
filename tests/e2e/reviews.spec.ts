import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { startGbpMock } from "../integration/mocks/gbp";
import { GOOGLE_MOCK_PORT, GOOGLE_TEST_CLIENT } from "./app-url";
import { type Credentials, hydrated, loginWithMfa } from "./helpers";
import { createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp, seedReviews } from "./users";

// Google Business Profile reviews (engine Task 31). This spec's own owner (with a TOTP factor of their own) joins the suite's single agency,
// with an HVAC client. The dashboard shows "New reviews (last 30 days)" with Google's own rating as one cell that opens the reviews; the
// owner connects Business Profile on the Connections page (Google's Allow on the mock, tests/integration/mocks/gbp.ts, on GOOGLE_MOCK_PORT),
// chooses the location Google lists, and replies to a review in 2 steps (type, "Post reply"): Google gets the reply once. The owner's
// switch for workflow replies (EN171) says who changed it.
const ownerEmail = "e2e-reviews-owner@example.com";
const CLIENT = "E2E Reviews";
const LOCATION = "accounts/101/locations/201";
let owner: Credentials;
let clientId = 0;

async function axe(page: Page) {
  const { violations } = await new AxeBuilder({ page }).exclude("nextjs-portal").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
}

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}

test.describe.serial("reviews", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "hvac");
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(ownerEmail);
  });

  test("the dashboard shows new reviews this month", async ({ page }) => {
    await seedReviews(clientId, { ref: LOCATION, title: "Main St Plumbing", average: 4.8, total: 120 }, [
      { id: "d1", name: "Ana Lopez", stars: 5, comment: "On time and tidy.", daysAgo: 1 },
      { id: "d2", name: "Bo Lee", stars: 5, comment: "Fixed it fast.", daysAgo: 3 },
      { id: "d3", name: "Cy Park", stars: 4, comment: "Good work.", daysAgo: 10 },
      { id: "d4", name: "Di Ross", stars: 5, comment: "Friendly crew.", daysAgo: 29 },
      { id: "d5", name: "Ed Moss", stars: 3, comment: "Took a while.", daysAgo: 45 }, // written before the last 30 days
    ]);
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}`);
    const cell = page.getByRole("region", { name: "Key numbers" }).getByRole("link", { name: /^New reviews \(last 30 days\)/ });
    await expect(cell).toHaveAccessibleName("New reviews (last 30 days) 4, Google rating 4.8 from 120 reviews. Open the reviews");
    await expect(cell).toContainText("Google rating 4.8 from 120 reviews");
    await axe(page);
    await cell.click();
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/reviews$`));
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 1, name: "Reviews" })).toBeVisible();
    await expect(page.getByText("New reviews (last 30 days): 4 · Google rating 4.8 from 120 reviews")).toBeVisible();
    const first = page.getByRole("article", { name: "Review by Ana Lopez" });
    await expect(first).toContainText("5 of 5");
    await expect(first).toContainText("On time and tidy.");
    await expect(page.getByRole("article")).toHaveCount(5); // newest first, the older one too while it is kept
    await expect(page.getByRole("article").last()).toContainText("Ed Moss");
  });

  test("an owner replies to a review from the reviews list and the reply is posted once", async ({ page }) => {
    const google = await startGbpMock({ port: GOOGLE_MOCK_PORT, clientId: GOOGLE_TEST_CLIENT.id, clientSecret: GOOGLE_TEST_CLIENT.secret });
    google.accounts = [{ name: "accounts/101", locations: [{ name: "locations/201", title: "Main St Plumbing" }] }];
    google.put(LOCATION, "r1", { name: "Fay Hart", comment: "Quick and careful." });
    try {
      await loginWithMfa(page, owner);
      await open(page, `/clients/${clientId}/settings/connections`);
      const profile = page.getByRole("region", { name: "Google Business Profile reviews" });
      await profile.getByRole("button", { name: "Connect Business Profile" }).click(); // Google's Allow answers at once on the mock
      await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/settings/connections\\?connected=google$`));
      await hydrated(page);
      expect(google.authorizations.at(-1)).toMatchObject({ scope: "https://www.googleapis.com/auth/business.manage openid email", include_granted_scopes: "true" });
      await profile.getByRole("button", { name: "Change locations" }).click(); // the dashboard test chose this location already
      await expect(profile.getByRole("status")).toHaveText("Google lists 1 location.");
      await expect(profile.getByRole("checkbox", { name: /Main St Plumbing/ })).toBeChecked();
      await profile.getByRole("button", { name: "Save locations" }).click();
      await expect(profile.getByRole("status")).toHaveText("Saved. Reviews of 1 location come in within about 5 minutes.");
      await axe(page);

      // the poll stores Google's review (as tests/integration/connectors-gbp.test.ts runs it); the owner replies on the Reviews page
      await seedReviews(clientId, { ref: LOCATION, title: "Main St Plumbing", average: 4.8, total: 121 }, [{ id: "r1", name: "Fay Hart", stars: 5, comment: "Quick and careful.", daysAgo: 0 }]);
      await open(page, `/clients/${clientId}/reviews`);
      const review = page.getByRole("listitem").filter({ has: page.getByRole("article", { name: "Review by Fay Hart" }) });
      await review.getByRole("textbox", { name: "Reply to Fay Hart" }).fill("Thank you, Fay!"); // step 1
      await review.getByRole("button", { name: "Post reply" }).click(); // step 2
      await expect(page.getByRole("region", { name: "Reviews, newest first" }).getByRole("status")).toHaveText("Your reply to Fay Hart was posted on Google.");
      await expect(review).toContainText("Your reply · Waiting for Google to approve the reply");
      await expect(review).toContainText("Thank you, Fay!");
      await expect(review.getByRole("button", { name: "Post reply" })).toHaveCount(0);
      expect(google.replies).toEqual([{ review: `${LOCATION}/reviews/r1`, body: { comment: "Thank you, Fay!" } }]);
      await axe(page);

      // workflows may post replies only after the owner says so (EN171); the switch says who changed it
      const auto = page.getByRole("region", { name: "Let workflows post review replies" });
      await expect(auto).toContainText("Off:");
      await auto.getByRole("button", { name: "Turn on" }).click();
      await expect(auto.getByRole("status")).toHaveText("Workflows can now post review replies.");
      await expect(auto).toContainText("Turned on by you on");
      await page.reload();
      await hydrated(page);
      await expect(page.getByRole("button", { name: "Post reply" })).toHaveCount(5); // the five from the dashboard test still have none
      expect(google.replies).toHaveLength(1);
    } finally {
      await google.close();
    }
  });
});
