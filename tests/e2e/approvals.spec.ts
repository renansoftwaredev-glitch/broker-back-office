import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { type Credentials, hydrated, loginWithMfa } from "./helpers";
import { addContact, createClientAsAdmin, createMember, deleteClientsNamed, deleteUserByEmail, enrollTotp, runWaitAndVars, seedApprovalWait } from "./users";

// The approval step (engine Task 32). This spec's own owner and staff member (each with a TOTP factor of their own) join the suite's
// single agency, with a client that has one run waiting for an owner's or admin's approval of an AI-drafted reply. The sidebar's
// "Approvals" says one is waiting; the owner reads the draft, edits a word and approves it in one click; the count goes away. Staff, who
// cannot decide an owner-or-admin approval, see nothing waiting.
const ownerEmail = "e2e-approvals-owner@example.com";
const staffEmail = "e2e-approvals-staff@example.com";
const CLIENT = "E2E Approvals";
const DRAFT = "Thanks for the kind words, Ana! We loved working on your furnace.";
let owner: Credentials;
let staff: Credentials;
let clientId = 0;
let runId = 0;
let anaId = 0;

async function axe(page: Page) {
  const { violations } = await new AxeBuilder({ page }).exclude("nextjs-portal").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
}

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}

test.describe.serial("approvals", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createClientAsAdmin(CLIENT);
    const assigned = await createMember(staffEmail, { role: "staff", clientIds: [clientId] });
    staff = { email: staffEmail, password: assigned.password, totpSecret: await enrollTotp(staffEmail, assigned.password) };
    anaId = await addContact(clientId, "Ana", "Approves", "ana@example.test");
    runId = await seedApprovalWait(clientId, anaId, DRAFT);
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(staffEmail);
    await deleteUserByEmail(ownerEmail);
  });

  test("staff cannot decide an owner-or-admin approval, so nothing waits for them", async ({ page }) => {
    await loginWithMfa(page, staff);
    await open(page, `/clients/${clientId}/approvals`);
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Approvals", exact: true })).toBeVisible();
    await expect(page.getByText("Nothing waiting for approval", { exact: true })).toBeVisible();
    // review M7: the contact page offers Approvals only to someone who can decide the run's approval
    await open(page, `/clients/${clientId}/contacts/${anaId}`);
    await expect(page.getByRole("list", { name: "Workflow runs" })).toContainText("Reply with approval");
    await expect(page.getByRole("link", { name: "Waiting for approval: open Approvals" })).toHaveCount(0);
  });

  test("an owner approves a waiting message from the Approvals page", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/contacts/${anaId}`);
    await expect(page.getByRole("link", { name: "Waiting for approval: open Approvals" })).toHaveAttribute("href", `/clients/${clientId}/approvals`);
    await open(page, `/clients/${clientId}`);
    const nav = page.getByRole("navigation", { name: "Main" });
    // the sidebar count tells them something is waiting
    await nav.getByRole("link", { name: "Approvals (1 waiting)" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Approvals");
    await hydrated(page);
    const card = page.getByRole("article", { name: "Message for Ana Approves" });
    await expect(card).toContainText("Workflow: Reply with approval");
    const box = card.getByLabel("Message for Ana Approves");
    await expect(box).toHaveValue(DRAFT);
    await axe(page);
    // one word edited, then one click
    await box.fill(DRAFT.replace("loved", "enjoyed"));
    await card.getByRole("button", { name: "Approve and send" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Approved" })).toHaveText("Approved: the message for Ana Approves goes out within a minute.");
    await expect(page.getByText("Nothing waiting for approval", { exact: true })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Approvals", exact: true })).toBeVisible();
    const { wait, vars } = await runWaitAndVars(runId);
    expect(wait.fired).toBe("approval.decided");
    expect(vars.approved).toEqual({ reply: DRAFT.replace("loved", "enjoyed") });
  });

  test("the Approvals page works at 375 px without sideways scroll", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/approvals`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Approvals");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await axe(page);
  });
});
