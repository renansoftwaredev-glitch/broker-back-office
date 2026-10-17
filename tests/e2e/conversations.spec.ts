import { expect, type Page, test } from "@playwright/test";
import { type MockResendAccount, startResendMock } from "../integration/mocks/resend";
import { RESEND_MOCK_PORT } from "./app-url";
import { axe, type Credentials, hydrated, loginWithMfa } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, seedBulkConversations, seedConversations, seedSigningSender, signedUp, textFromNewContact } from "./users";

// The Conversations inbox (Task R4a-1, GHL-PARITY §E). This spec's owner joins the suite's single agency with an HVAC client on no plan (the
// inbox is core, Ruling EN260) whose three
// customers are stored as the app stores them (seedConversations): Rosa's text (the owner's own contact, unread), Theo's missed call (no owner,
// tagged New lead, unread) and an email to Uma (no owner, read). At 1440 the list, the thread and the contact are three panes; opening a
// thread clears its dot and the menu badge drops; every tab and chip; a reply through the contact page's form shows in the thread; at 390
// the list fills the screen and a conversation opens on its own. axe and no sideways scroll throughout.
const ownerEmail = "e2e-conversations-owner@example.com";
const CLIENT = "E2E Conversations";
const BULK = "E2E Conversations Bulk"; // 55 conversations, for Load more
let owner: Credentials;
let clientId = 0;
let people: Awaited<ReturnType<typeof seedConversations>>;

const inbox = () => `/clients/${clientId}/conversations`;
async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
  await expect(page.getByRole("heading", { level: 1, name: "Conversations" })).toBeAttached();
}
const list = (page: Page) => page.getByRole("list", { name: "Conversations" });
const row = (page: Page, name: string) => list(page).getByRole("link", { name: new RegExp(`^${name}`) });
const shownNames = (page: Page) => page.locator("#inbox-rows a[aria-label]").evaluateAll((links) => links.map((l) => l.getAttribute("aria-label")!.split(",")[0]));
const badge = (page: Page) => page.getByRole("navigation", { name: "Main" }).first().getByRole("link", { name: /^Conversations/ });
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test.describe.serial("conversations", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    await deleteClientsNamed(BULK);
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "hvac");
    people = await seedConversations(clientId, ownerEmail);
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteClientsNamed(BULK);
    await deleteUserByEmail(ownerEmail);
  });

  test("three panes at 1440; opening a thread clears its dot and the badge drops", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await open(page, inbox());

    // the tabs with their unread counts, newest first, the two unread ones named so
    const tabs = page.getByRole("tablist", { name: "Whose conversations" });
    await expect(tabs.getByRole("tab", { name: "All, 2 unread" })).toHaveAttribute("aria-selected", "true");
    await expect(tabs.getByRole("tab", { name: "Mine, 1 unread" })).toBeVisible();
    await expect(tabs.getByRole("tab", { name: "Unassigned, 1 unread" })).toBeVisible();
    expect(await shownNames(page)).toEqual(["Rosa Inbound", "Theo Missed", "Uma Emailed"]);
    await expect(row(page, "Rosa Inbound, unread, Text")).toBeVisible();
    await expect(row(page, "Theo Missed, unread, Call")).toContainText("Missed call");
    await expect(row(page, "Uma Emailed, Email")).toContainText("Here is the estimate we talked about.");
    await expect(badge(page)).toHaveAccessibleName("Conversations (2 unread)");
    await expect(page.getByText("Choose a conversation")).toBeVisible();
    await axe(page);

    await row(page, "Rosa Inbound").click();
    await expect(page).toHaveURL(new RegExp(`\\?c=\\d+$`));
    const thread = page.getByRole("region", { name: "Messages and calls with Rosa Inbound, oldest first" });
    await expect(thread).toContainText("Text from Rosa");
    await expect(thread).toContainText("Can you come Thursday morning?");
    await expect(page.getByRole("heading", { level: 2, name: "Rosa Inbound" }).first()).toBeVisible();
    const details = page.getByRole("complementary", { name: "About Rosa Inbound" });
    await expect(details).toBeVisible(); // the third pane, beside the thread
    await expect(details).toContainText("(312) 555-0161");
    await expect(details.getByLabel("Owner")).toHaveValue(/./);
    await expect(details.getByRole("link", { name: "Open the contact page" })).toHaveAttribute("href", `/clients/${clientId}/contacts/${people.rosa}`);
    // all three panes side by side
    const boxes = await Promise.all(
      [page.getByRole("region", { name: "Conversations list" }), page.locator("section[aria-labelledby='thread-name']"), details].map((l) => l.boundingBox()),
    );
    expect(boxes[0]!.x + boxes[0]!.width).toBeLessThanOrEqual(boxes[1]!.x + 1);
    expect(boxes[1]!.x + boxes[1]!.width).toBeLessThanOrEqual(boxes[2]!.x + 1);

    // read: the dot goes, the tab count and the menu badge drop
    await expect(row(page, "Rosa Inbound, Text")).toBeVisible();
    await expect(row(page, "Rosa Inbound")).toHaveAttribute("aria-current", "page");
    await expect(badge(page)).toHaveAccessibleName("Conversations (1 unread)");
    await expect(tabs.getByRole("tab", { name: "All, 1 unread" })).toBeVisible();
    await expect(tabs.getByRole("tab", { name: "Mine" })).toBeVisible();
    expect(await fits(page)).toBe(true);
    await axe(page);

    // the link opens the same conversation
    await page.reload();
    await hydrated(page);
    await expect(page.getByRole("region", { name: "Messages and calls with Rosa Inbound, oldest first" })).toBeVisible();

    // Mark unread, by keyboard: back to the list with focus on the row and the change said; the dot and the badge come back (re-review R1-L1)
    await page.getByRole("button", { name: "Mark unread" }).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`${inbox()}$`));
    await expect(row(page, "Rosa Inbound, unread")).toBeVisible();
    await expect(row(page, "Rosa Inbound")).toBeFocused();
    await expect(page.getByText("Marked unread.")).toBeVisible();
    await expect(badge(page)).toHaveAccessibleName("Conversations (2 unread)");
  });

  test("each tab and chip", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await open(page, inbox());
    const tabs = page.getByRole("tablist", { name: "Whose conversations" });

    await tabs.getByRole("tab", { name: /^Mine/ }).click();
    await expect(tabs.getByRole("tab", { name: /^Mine/ })).toHaveAttribute("aria-selected", "true");
    await expect.poll(() => shownNames(page)).toEqual(["Rosa Inbound"]);
    await tabs.getByRole("tab", { name: /^Unassigned/ }).click();
    await expect.poll(() => shownNames(page)).toEqual(["Theo Missed", "Uma Emailed"]);
    await tabs.getByRole("tab", { name: /^All/ }).click();
    await expect.poll(() => shownNames(page)).toEqual(["Rosa Inbound", "Theo Missed", "Uma Emailed"]);

    const chips = page.getByRole("group", { name: "Show only" });
    // a chip, pressed or not, once the page has applied it
    const toggle = async (name: string, on: boolean) => {
      await chips.getByRole("button", { name }).click();
      await expect(chips.getByRole("button", { name })).toHaveAttribute("aria-pressed", String(on));
    };
    await toggle("Unread", true);
    await expect.poll(() => shownNames(page)).toEqual(["Rosa Inbound", "Theo Missed"]);
    await toggle("Unread", false);
    await toggle("Awaiting reply", true);
    await expect.poll(() => shownNames(page)).toEqual(["Rosa Inbound", "Theo Missed"]); // Uma's last is ours
    await toggle("Awaiting reply", false);
    await expect.poll(() => shownNames(page)).toEqual(["Rosa Inbound", "Theo Missed", "Uma Emailed"]);

    // Starred: none yet; star Theo from his thread
    await toggle("Starred", true);
    await expect(page.getByText("No conversations match these filters")).toBeVisible();
    await toggle("Starred", false);
    await expect.poll(() => shownNames(page)).toHaveLength(3);

    // two chips pressed at once, before the first has applied: both apply (pre-review fix 2)
    await chips.getByRole("button", { name: "Unread" }).click();
    await chips.getByRole("button", { name: "Awaiting reply" }).click();
    await expect(page).toHaveURL(/\?unread=1&awaiting=1$/);
    await expect.poll(() => shownNames(page)).toEqual(["Rosa Inbound", "Theo Missed"]);
    await page.reload();
    await hydrated(page);
    await expect(chips.getByRole("button", { name: "Unread" })).toHaveAttribute("aria-pressed", "true");
    await expect(chips.getByRole("button", { name: "Awaiting reply" })).toHaveAttribute("aria-pressed", "true");
    // a chip then a row at once: the row opens with the chip applied (review L2)
    await chips.getByRole("button", { name: "Unread" }).click();
    await row(page, "Rosa Inbound").click();
    await expect(page).toHaveURL(/\?awaiting=1&c=\d+$/);
    await expect(chips.getByRole("button", { name: "Unread" })).toHaveAttribute("aria-pressed", "false");
    await expect.poll(() => shownNames(page)).toEqual(["Rosa Inbound", "Theo Missed"]);
    await page.goto(`${inbox()}?unread=1&awaiting=1`);
    await hydrated(page);
    // and a chip then a menu choice at once
    await chips.getByRole("button", { name: "Unread" }).click();
    await page.getByRole("button", { name: "Channel: All channels" }).click();
    await page.getByRole("menuitem", { name: "Calls" }).click();
    await expect(page).toHaveURL(/\?awaiting=1&channel=call$/);
    await expect.poll(() => shownNames(page)).toEqual(["Theo Missed"]);
    await chips.getByRole("button", { name: "Awaiting reply" }).click();
    await page.getByRole("button", { name: "Channel: Calls" }).click();
    await page.getByRole("menuitem", { name: "All channels" }).click();
    await expect(page).toHaveURL(new RegExp(`${inbox()}$`));
    await expect.poll(() => shownNames(page)).toHaveLength(3);
    await row(page, "Theo Missed").click();
    await expect(page.getByRole("region", { name: /^Messages and calls with Theo Missed/ })).toContainText("Missed call");
    await expect(page.getByRole("region", { name: /^Messages and calls with Theo Missed/ })).toContainText("Incoming call, not answered");
    await page.getByRole("button", { name: "Star", exact: true }).click();
    await expect(page.getByRole("button", { name: "Star", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "Star", exact: true })).toBeFocused(); // kept while the star is saved (review L5)
    await expect(row(page, "Theo Missed, starred")).toBeVisible();
    // another conversation shows its own star, not Theo's (review M3)
    await row(page, "Uma Emailed").click();
    await expect(page.getByRole("region", { name: /^Messages and calls with Uma Emailed/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "Star", exact: true })).toHaveAttribute("aria-pressed", "false");
    await row(page, "Theo Missed").click();
    await expect(page.getByRole("button", { name: "Star", exact: true })).toHaveAttribute("aria-pressed", "true");
    await page.goto(inbox());
    await hydrated(page);
    await toggle("Starred", true);
    await expect.poll(() => shownNames(page)).toEqual(["Theo Missed"]);
    await toggle("Starred", false);

    // the channel and tag menus: a choice is applied once the menu's button names it
    const choose = async (menu: "Channel" | "Tag", from: string, item: string, to: string) => {
      await page.getByRole("button", { name: `${menu}: ${from}` }).click();
      await page.getByRole("menuitem", { name: item }).click();
      await expect(page.getByRole("button", { name: `${menu}: ${to}` })).toBeVisible();
    };
    await choose("Channel", "All channels", "Calls", "Calls");
    await expect.poll(() => shownNames(page)).toEqual(["Theo Missed"]);
    await choose("Channel", "Calls", "Emails", "Emails");
    await expect.poll(() => shownNames(page)).toEqual(["Uma Emailed"]);
    await choose("Channel", "Emails", "All channels", "All channels");
    await choose("Tag", "any", "New lead", "New lead");
    await expect.poll(() => shownNames(page)).toEqual(["Theo Missed"]);
    await choose("Tag", "New lead", "Any tag", "any");
    await expect.poll(() => shownNames(page)).toHaveLength(3);

    // the search (never in the address)
    await page.getByLabel("Search conversations by name, phone or email").fill("555-0162");
    await expect.poll(() => shownNames(page)).toEqual(["Theo Missed"]);
    expect(page.url()).not.toContain("0162");
    await page.getByLabel("Search conversations by name, phone or email").fill("");
    await expect.poll(() => shownNames(page)).toHaveLength(3);

    // archive Uma: she leaves All and shows under archived
    const openThread = async (name: string) => {
      await row(page, name).click();
      await expect(page.getByRole("region", { name: new RegExp(`^Messages and calls with ${name}`) })).toBeVisible();
    };
    await openThread("Uma Emailed");
    await page.getByRole("button", { name: "Archive" }).focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => shownNames(page)).toEqual(["Rosa Inbound", "Theo Missed"]);
    await expect(row(page, "Theo Missed")).toBeFocused(); // Uma was the last row: focus goes to the row now last (re-review R1-L1)
    await expect(page.getByText("Archived. Show archived lists it.")).toBeVisible();
    await page.getByRole("link", { name: "Show archived" }).click();
    await expect.poll(() => shownNames(page)).toEqual(["Uma Emailed"]);
    await openThread("Uma Emailed");
    await page.getByRole("button", { name: "Bring back" }).focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => shownNames(page)).toEqual([]);
    await expect(page.getByRole("tab", { name: /^All/ })).toBeFocused(); // no row left: the tabs
    await expect(page.getByText("Brought back to the inbox.")).toBeVisible();
    await page.getByRole("link", { name: "Back to all" }).click();
    await expect.poll(() => shownNames(page)).toEqual(["Rosa Inbound", "Theo Missed", "Uma Emailed"]);
    await axe(page);
  });

  test("a reply through the contact page's form shows in the thread", async ({ page }) => {
    const resend = await startResendMock({ port: RESEND_MOCK_PORT });
    try {
      const domain = "mail.e2e-conversations.example.test";
      const account: MockResendAccount = resend.addAccount();
      account.domains.push({ id: "00000000-0000-4000-8000-0000000004a1", name: domain, status: "verified", records: [], dnsAdded: true, verifyCalls: 0 });
      await seedSigningSender(clientId, people.uma, "uma.e2e@example.test", { key: account.key, from: `hello@${domain}` });
      await page.setViewportSize({ width: 1440, height: 900 });
      await loginWithMfa(page, owner);
      await open(page, `${inbox()}?c=${await conversationOf(page, "Uma Emailed")}`);
      const reply = page.locator("form", { has: page.getByLabel("Message") });
      await expect(reply.getByRole("radio", { name: "Email" })).toBeChecked(); // Uma has no phone
      await reply.getByLabel("Subject").fill("Thursday visit");
      await reply.getByLabel("Message").fill("We can come Thursday at 9.");
      await reply.getByRole("button", { name: "Send", exact: true }).click();
      await expect(reply.getByRole("status")).toHaveText("Sent.");
      const thread = page.getByRole("region", { name: /^Messages and calls with Uma Emailed/ });
      await expect(thread).toContainText("We can come Thursday at 9.");
      await expect(thread).toContainText(`Sent by ${ownerEmail}`);
      await expect(row(page, "Uma Emailed")).toContainText("We can come Thursday at 9.");
      expect(account.emails.at(-1)).toMatchObject({ to: ["uma.e2e@example.test"], subject: "Thursday visit" });
      await axe(page);
    } finally {
      await resend.close();
    }
  });

  test("at 390 the list fills the screen and a conversation opens on its own", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await loginWithMfa(page, owner);
    await open(page, inbox());
    await expect(list(page)).toBeVisible();
    await expect(page.getByText("Choose a conversation")).toBeHidden();
    expect(await fits(page)).toBe(true);
    await axe(page);

    await row(page, "Theo Missed").click();
    await expect(page.getByRole("heading", { level: 1, name: "Conversations" })).toBeHidden(); // the thread has the screen
    await expect(list(page)).toBeHidden();
    const thread = page.getByRole("region", { name: /^Messages and calls with Theo Missed/ });
    await expect(thread).toBeVisible();
    await expect(page.getByRole("complementary", { name: "About Theo Missed" })).toBeHidden();
    await page.getByRole("button", { name: "Details" }).click();
    const details = page.getByRole("complementary", { name: "About Theo Missed" });
    await expect(details).toBeVisible();
    await expect(details.getByRole("button", { name: "Close details" })).toBeFocused();
    await expect(details).toContainText("New lead");
    expect(await fits(page)).toBe(true);
    await axe(page);
    await page.keyboard.press("Escape");
    await expect(details).toBeHidden();
    await expect(page.getByRole("button", { name: "Details" })).toBeFocused();
    expect(await fits(page)).toBe(true);

    await page.getByRole("link", { name: "Back to Conversations" }).click();
    await expect(list(page)).toBeVisible();
    await expect(thread).toBeHidden();

    // Mark unread on a phone, by keyboard: the list returns with focus on the row (re-review R1-L1)
    await row(page, "Theo Missed").click();
    await page.getByRole("button", { name: "Mark unread" }).focus();
    await page.keyboard.press("Enter");
    await expect(list(page)).toBeVisible();
    await expect(row(page, "Theo Missed")).toBeFocused();
    await expect(page.getByText("Marked unread.")).toBeVisible();

    // by keyboard (review M4): Enter on a row puts focus on the thread's heading; Enter on the back link puts it back on that row
    await row(page, "Rosa Inbound").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { level: 2, name: "Rosa Inbound" }).first()).toBeFocused();
    await page.getByRole("link", { name: "Back to Conversations" }).focus();
    await page.keyboard.press("Enter");
    await expect(list(page)).toBeVisible();
    await expect(row(page, "Rosa Inbound")).toBeFocused();
  });

  // review L1 / re-review R1-L2: Load more, then a refresh whose first page gains a row: no row falls between the pages
  test("Load more stays whole when a refresh brings a new conversation", async ({ page }) => {
    const bulk = await createPackClient(owner, BULK, "hvac");
    await seedBulkConversations(bulk, 55);
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await open(page, `/clients/${bulk}/conversations`);
    await expect.poll(() => shownNames(page)).toHaveLength(50);
    await page.getByRole("button", { name: "Load more" }).click();
    await expect.poll(() => shownNames(page)).toHaveLength(55);
    await expect(page.getByRole("button", { name: "Load more" })).toHaveCount(0); // exactly 55: no more
    await textFromNewContact(bulk, "Newcomer");
    await row(page, "Bulk 3,").click(); // opening a conversation draws the page again, now with the newcomer first
    await expect.poll(async () => (await shownNames(page))[0]).toBe("Newcomer");
    const loadMore = page.getByRole("button", { name: "Load more" });
    if (await loadMore.isVisible()) await loadMore.click();
    await expect.poll(() => shownNames(page)).toHaveLength(56);
    const names = await shownNames(page);
    expect(new Set(names).size).toBe(56);
    expect(names).toContain("Bulk 50"); // the old first page's last row, which the refresh pushed to the second page
    expect(names).toContain("Bulk 55");
  });
});

// The id of a contact's conversation, from its row's link.
async function conversationOf(page: Page, name: string): Promise<string> {
  await page.goto(inbox());
  await hydrated(page);
  const href = await row(page, name).getAttribute("href");
  return /c=(\d+)/.exec(href ?? "")![1]!;
}
