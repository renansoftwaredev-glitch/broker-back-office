import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { type Credentials, hydrated, loginWithMfa } from "./helpers";
import { createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp, seedInvoicedDeals } from "./users";

// Lead scoring (engine Task 71). This spec's own owner and staff member join the suite's single agency, with an HVAC client whose contact
// has an open invoice. The owner starts scoring with one click; the contact pays (cash, recorded by hand); once the engine has processed
// the payment, the contact page shows "Score" 20 with its reason. Staff read the rules as sentences and change nothing.
const ownerEmail = "e2e-scoring-owner@example.com";
const staffEmail = "e2e-scoring-staff@example.com";
const CLIENT = "E2E Scoring";
let owner: Credentials;
let staff: Credentials;
let clientId = 0;
let seeded: Awaited<ReturnType<typeof seedInvoicedDeals>>;

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}

async function axe(page: Page) {
  const { violations } = await new AxeBuilder({ page }).exclude("nextjs-portal").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
}

test.describe.serial("lead scoring", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "hvac");
    const assigned = await createMember(staffEmail, { role: "staff", clientIds: [clientId] });
    staff = { email: staffEmail, password: assigned.password, totpSecret: await enrollTotp(staffEmail, assigned.password) };
    seeded = await seedInvoicedDeals(clientId);
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(staffEmail);
    await deleteUserByEmail(ownerEmail);
  });

  test("an owner starts with the suggested rules, a contact pays, and the contact page shows the score with its reason", async ({ page }) => {
    test.setTimeout(120_000);
    await loginWithMfa(page, owner);
    // before any rule: the contact page says scoring is not set up, and links to it
    await open(page, `/clients/${clientId}/contacts/${seeded.contactId}`);
    const score = page.getByRole("region", { name: "Score", exact: true });
    await expect(score).toContainText("0 points");
    await expect(score.getByRole("link", { name: "Set up scoring" })).toHaveAttribute("href", `/clients/${clientId}/settings/scoring`);

    await open(page, `/clients/${clientId}/settings/scoring`);
    await expect(page.getByRole("navigation", { name: "Settings pages" }).getByRole("link", { name: "Scoring", exact: true })).toHaveAttribute("aria-current", "page");
    await axe(page);
    await page.getByRole("button", { name: "Start with the suggested rules" }).click(); // the one click
    await expect(page.getByRole("button", { name: "Start with the suggested rules" })).toHaveCount(0);
    const rules = page.getByRole("region", { name: "Scoring rules" });
    await expect(rules.getByLabel("Points when someone books an appointment", { exact: true })).toHaveValue("10");
    await expect(rules.getByLabel("Points when someone pays", { exact: true })).toHaveValue("20");
    await expect(rules.getByLabel("Points when someone clicks a link", { exact: true })).toHaveValue("5");
    await expect(rules.getByRole("switch", { name: "Score when someone pays" })).toHaveAttribute("aria-checked", "true");
    await expect(rules.getByRole("switch", { name: "Score when someone replies" })).toHaveAttribute("aria-checked", "false");
    // fix round 1 (M4): a rule with no points shows an empty box, not a grey 0
    await expect(rules.getByLabel("Points when someone leaves a review", { exact: true })).toHaveValue("");
    await expect(rules.getByLabel("Points when someone leaves a review", { exact: true })).not.toHaveAttribute("placeholder");

    // a rule switched on needs points; then replies take 5 away, saved with the rest
    await rules.getByRole("switch", { name: "Score when someone replies" }).click();
    await rules.getByRole("button", { name: "Save rules" }).click();
    await expect(rules.getByLabel("Points when someone replies", { exact: true })).toBeFocused();
    await expect(rules.getByText("Enter the points, or switch it off")).toBeVisible();
    await rules.getByLabel("Add or take away points when someone replies", { exact: true }).selectOption("take");
    // fix round 1 (M3): a sign typed in the box is refused in words, never saved as the opposite
    await rules.getByLabel("Points when someone replies", { exact: true }).fill("-5");
    await rules.getByRole("button", { name: "Save rules" }).click();
    await expect(rules.getByText("Enter a whole number from 1 to 100, with no sign. Choose add or take away.")).toBeVisible();
    await expect(rules.getByLabel("Points when someone replies", { exact: true })).toBeFocused();
    await rules.getByLabel("Points when someone replies", { exact: true }).fill("5");
    await rules.getByRole("button", { name: "Save rules" }).click();
    await expect(rules.getByRole("status")).toHaveText("Saved. The rules count events from now on.");
    await axe(page);

    // the contact pays: cash, recorded by hand on the contact page
    await open(page, `/clients/${clientId}/contacts/${seeded.contactId}`);
    const invoices = page.getByRole("region", { name: "Invoices" });
    const [number] = seeded.numbers;
    await invoices.getByRole("button", { name: `Record a payment on ${number}` }).click();
    await invoices.getByRole("button", { name: "Save", exact: true }).click();
    await expect(invoices.getByText(`${number}: $1,250.00 recorded.`)).toBeVisible();

    // the engine processes the payment (the cron's tick, every 30 seconds; called here so the test does not wait)
    await expect
      .poll(async () => {
        expect((await page.request.post("/api/engine", { headers: { Authorization: `Bearer ${process.env.WORKER_SECRET}` } })).status()).toBe(200);
        await page.reload();
        return (await score.textContent()) ?? "";
      }, { timeout: 60_000 })
      .toContain("20 points");
    await score.getByText("Why", { exact: true }).click();
    await expect(score.getByRole("listitem")).toHaveCount(1);
    await expect(score.getByRole("listitem").first()).toContainText(/\+20 paid\s*[A-Z][a-z]{2} \d{1,2}/);
    await axe(page);
  });

  test("staff read the rules as sentences and change nothing", async ({ page }) => {
    await loginWithMfa(page, staff);
    await open(page, `/clients/${clientId}/settings/scoring`);
    const rules = page.getByRole("region", { name: "Scoring rules" });
    await expect(rules.getByRole("listitem")).toHaveText([
      /When someone books an appointment, add 10 points\.\s*On/,
      /When someone pays, add 20 points\.\s*On/,
      /When someone clicks a link, add 5 points\.\s*On/,
      /When someone replies, take away 5 points\.\s*On/,
    ]);
    await expect(page.getByRole("button", { name: "Save rules" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Start with the suggested rules" })).toHaveCount(0);
    await axe(page);
  });
});
