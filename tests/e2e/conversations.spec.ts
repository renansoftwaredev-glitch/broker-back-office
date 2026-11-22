import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { type MockResendAccount, startResendMock } from "../integration/mocks/resend";
import { RESEND_MOCK_PORT } from "./app-url";
import { axe, type Credentials, hydrated, loginWithMfa, PAGE_LOAD_MS } from "./helpers";
import {
  createMemberInDemoAgency,
  createPackClient,
  deleteAgency,
  emailConnected,
  deleteClientsNamed,
  deleteUserByEmail,
  enrollTotp,
  seedBulkConversations,
  seedComposer,
  seedConversations,
  seedDemoConversation,
  seedFundingTexter,
  seedInboundText,
  seedSigningSender,
  seedTeamInbox,
  signedUp,
  textFromNewContact,
} from "./users";

// The Conversations inbox (Task R4a-1, GHL-PARITY §E). This spec's owner joins the suite's single agency with an HVAC client on no plan (the
// inbox is core, Ruling EN260) whose three
// customers are stored as the app stores them (seedConversations): Rosa's text (the owner's own contact, unread), Theo's missed call (no owner,
// tagged New lead, unread) and an email to Uma (no owner, read). At 1440 the list, the thread and the contact are three panes; opening a
// thread clears its dot and the menu badge drops; every tab and chip; a reply through the contact page's form shows in the thread; at 390
// the list fills the screen and a conversation opens on its own. axe and no sideways scroll throughout.
const ownerEmail = "e2e-conversations-owner@example.com";
const CLIENT = "E2E Conversations";
const BULK = "E2E Conversations Bulk"; // 55 conversations, for Load more
const COMPOSER = "E2E Composer"; // Task R4a-2: texting on, Dex (texted in) and Cara (emailed last)
let owner: Credentials;
let clientId = 0;
let people: Awaited<ReturnType<typeof seedConversations>>;
let composerClient = 0;
let composerPeople: Awaited<ReturnType<typeof seedComposer>>;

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
const composerInbox = () => `/clients/${composerClient}/conversations`;
const composerOf = (page: Page, name: string) => page.getByRole("form", { name: `Reply to ${name}` });
// A slow phone (Task C152): each animation frame comes 300 ms late, so keys typed meanwhile go first. A picker's insert must leave the caret
// where the next key goes at once, not a frame later (the flakes at 71–100% CPU: " /" found no reply, and "about" lost its "a").
const lateFrames = (page: Page) =>
  page.evaluate(() => {
    const frame = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (run) => frame(() => void window.setTimeout(() => run(performance.now()), 300));
  });
// a frame through the late frames: any frame asked for before it has run
const nextFrame = (page: Page) => page.evaluate(() => new Promise<void>((done) => window.requestAnimationFrame(() => done())));

test.describe.serial("conversations", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    await deleteClientsNamed(BULK);
    await deleteClientsNamed(COMPOSER);
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "hvac");
    people = await seedConversations(clientId, ownerEmail);
    composerClient = await createPackClient(owner, COMPOSER, "hvac"); // the pack's saved replies come with it
    composerPeople = await seedComposer(composerClient);
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteClientsNamed(BULK);
    await deleteClientsNamed(COMPOSER);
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
    await page.getByLabel("Search conversations by name, phone, email or message").fill("555-0162");
    await expect.poll(() => shownNames(page)).toEqual(["Theo Missed"]);
    expect(page.url()).not.toContain("0162");
    await page.getByLabel("Search conversations by name, phone, email or message").fill("");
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

  test("a reply through the composer shows in the thread, with its CC", async ({ page }) => {
    const resend = await startResendMock({ port: RESEND_MOCK_PORT });
    try {
      const domain = "mail.e2e-conversations.example.test";
      const account: MockResendAccount = resend.addAccount();
      account.domains.push({ id: "00000000-0000-4000-8000-0000000004a1", name: domain, status: "verified", records: [], dnsAdded: true, verifyCalls: 0 });
      await seedSigningSender(clientId, people.uma, "uma.e2e@example.test", { key: account.key, from: `hello@${domain}` });
      await page.setViewportSize({ width: 1440, height: 900 });
      await loginWithMfa(page, owner);
      await open(page, `${inbox()}?c=${await conversationOf(page, "Uma Emailed")}`);
      const reply = page.getByRole("form", { name: "Reply to Uma Emailed" });
      await expect(reply.getByRole("radio", { name: "Email" })).toBeChecked(); // Uma has no phone
      await expect(reply.getByRole("radio", { name: "Text" })).toBeDisabled();
      await expect(reply).toContainText("Text is off: no phone number.");
      await expect(reply.getByLabel("Subject")).toHaveValue("Re: Your estimate"); // a reply to the last email
      await reply.getByLabel("Subject").fill("Thursday visit");
      await reply.getByRole("button", { name: "Add CC or BCC" }).click();
      await reply.getByLabel("CC", { exact: true }).fill("nope");
      await reply.getByLabel("Message").fill("We can come Thursday at 9.");
      await reply.getByRole("button", { name: "Send", exact: true }).click();
      await expect(reply.getByLabel("CC", { exact: true })).toHaveAccessibleDescription(/This is not an email address: nope/); // tied to its field
      await reply.getByLabel("CC", { exact: true }).fill("office.e2e@example.test");
      await reply.getByRole("button", { name: "Send", exact: true }).click();
      await expect(reply.getByRole("status")).toHaveText("Sent.");
      const thread = page.getByRole("region", { name: /^Messages and calls with Uma Emailed/ });
      await expect(thread).toContainText("We can come Thursday at 9.");
      await expect(thread).toContainText(`Sent by ${ownerEmail}`);
      await expect(thread).toContainText("CC: office.e2e@example.test"); // fix round 1, M2: kept on the sent message
      await expect(row(page, "Uma Emailed")).toContainText("We can come Thursday at 9.");
      expect(account.emails.at(-1)).toMatchObject({ to: ["uma.e2e@example.test"], subject: "Thursday visit" });
      expect(JSON.parse(account.emails.at(-1)!.body)).toMatchObject({ cc: ["office.e2e@example.test"] });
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

  // ---------------------------------------------------------------- the composer (Task R4a-2)

  test("the composer starts on the last channel; / inserts a saved reply; the counter counts; a draft survives leaving", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    // fix round 4, R2 (M5): with no email account connected, Email is off and says why, as Text does
    await emailConnected(composerClient, false);
    try {
      await open(page, `${composerInbox()}?c=${await conversationId(page, composerInbox(), "Cara Both")}`);
      const off = composerOf(page, "Cara Both");
      await expect(off.getByRole("radio", { name: "Email" })).toBeDisabled();
      await expect(off).toContainText("Email is off: email is not connected.");
      await expect(off.getByRole("radio", { name: "Text" })).toBeChecked(); // she was emailed last; Text is what she can get
    } finally {
      await emailConnected(composerClient, true);
    }
    await open(page, `${composerInbox()}?c=${await conversationId(page, composerInbox(), "Dex Texter")}`);
    const dex = composerOf(page, "Dex Texter");
    await expect(dex.getByRole("radio", { name: "Text" })).toBeChecked(); // he texted last
    await expect(dex.getByRole("radio", { name: "Email" })).toBeDisabled();
    await expect(dex).toContainText("Email is off: no email address.");
    await expect(dex.getByLabel("From")).toHaveValue(composerPeople.number); // the number he texted
    const box = dex.getByRole("combobox", { name: "Message" });

    // "/" at the start of a word opens the saved replies; the arrow keys move, Enter inserts, Escape closes
    await lateFrames(page);
    await box.click();
    await box.pressSequentially("Hi /on");
    const replies = page.getByRole("listbox", { name: "Saved replies" });
    await expect(box).toHaveAttribute("aria-expanded", "true");
    await expect(replies.getByRole("option")).toHaveText([/On our way/]);
    await expect(box).toHaveAttribute("aria-activedescendant", (await replies.getByRole("option").first().getAttribute("id"))!);
    await axe(page);
    // Task C158 (C152 review m1): the Enter that confirms a word in an input method (Japanese, Chinese, a phone's suggestion) is the
    // keyboard's, not the picker's: nothing is inserted and the list stays open
    await box.evaluate((el) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true })));
    await expect(box).toHaveValue("Hi /on");
    await expect(box).toHaveAttribute("aria-expanded", "true");
    // fix round 1 (review I2): Safari sends that Enter after the composition ended, with isComposing false and key code 229
    await box.evaluate((el) => {
      const safari = new KeyboardEvent("keydown", { key: "Enter", isComposing: false, bubbles: true, cancelable: true });
      Object.defineProperty(safari, "keyCode", { value: 229 });
      el.dispatchEvent(safari);
    });
    await expect(box).toHaveValue("Hi /on");
    await expect(box).toHaveAttribute("aria-expanded", "true");
    await box.press("Enter");
    await expect(box).toHaveValue("Hi Hi {{contact.first_name}}, this is {{business.name}}. We are on our way now. See you soon.");
    await expect(box).toHaveAttribute("aria-expanded", "false");
    await box.pressSequentially(" ");
    await nextFrame(page); // the caret stays after the space a frame later
    await box.pressSequentially("/");
    await expect(replies.getByRole("option")).toHaveCount(5); // every reply for texts (none of the pack's is for email only)
    await box.press("ArrowDown");
    await expect(box).toHaveAttribute("aria-activedescendant", (await replies.getByRole("option").nth(1).getAttribute("id"))!);
    await box.press("Escape");
    await expect(box).toHaveAttribute("aria-expanded", "false");
    await expect(replies).toBeHidden();

    // the counter: Dex has had no text yet, so it counts the business name and STOP line the send adds (fix round 1, M1); a screen reader
    // hears only the number of texts, when it changes (M6)
    const counter = dex.locator("p.tabular-nums");
    const heard = dex.locator("[data-slot='texts-live']");
    await expect(heard).toHaveAttribute("aria-live", "polite");
    await expect(counter).not.toHaveAttribute("aria-live");
    await box.fill("Hi");
    await expect(counter).toHaveText("1 text · 121 left (includes the business name and STOP line)"); // "E2E Composer: " + 2 + the STOP line
    await expect(heard).toHaveText("1 text");
    await box.fill("a".repeat(140));
    await expect(counter).toHaveText("2 texts (includes the business name and STOP line)");
    await expect(heard).toHaveText("2 texts");
    await box.fill("Thanks \u{1F600}");
    await expect(counter).toHaveText("1 text · 24 left (includes the business name and STOP line)"); // an emoji makes it a UCS-2 text of 70
    await box.fill("See bit.ly/x");
    await expect(dex).toContainText("Carriers often filter texts with public short links.");

    // a draft per conversation and channel, back after leaving
    await box.fill("Draft for Dex");
    await row(page, "Cara Both").click();
    const cara = composerOf(page, "Cara Both");
    await expect(cara.getByRole("radio", { name: "Email" })).toBeChecked(); // she was emailed last
    await expect(cara.getByLabel("Subject")).toHaveValue("Re: Your estimate");
    await expect(cara.getByRole("combobox", { name: "Message" })).toHaveValue("");
    await row(page, "Dex Texter").click();
    await expect(composerOf(page, "Dex Texter").getByRole("combobox", { name: "Message" })).toHaveValue("Draft for Dex");
    await expect(composerOf(page, "Dex Texter").getByText("Your unsent draft is back.")).toBeVisible();
    await page.reload();
    await hydrated(page);
    await expect(composerOf(page, "Dex Texter").getByRole("combobox", { name: "Message" })).toHaveValue("Draft for Dex");
    await axe(page);
  });

  test("a refused text keeps its words and says why; Send later shows Scheduled for, and Cancel removes it", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await open(page, `${composerInbox()}?c=${await conversationId(page, composerInbox(), "Dex Texter")}`);
    const dex = composerOf(page, "Dex Texter");
    const box = dex.getByRole("combobox", { name: "Message" });
    await box.fill("Can we do 3 PM?");
    await box.press("Control+Enter"); // Send
    await expect(dex.getByRole("alert")).toHaveText("This contact has not agreed to texts.");
    await expect(box).toHaveValue("Can we do 3 PM?");
    await axe(page);

    await dex.getByRole("button", { name: "Send later" }).click();
    const when = dex.getByLabel("Date and time (Chicago time)");
    await expect(when).toHaveValue(/^\d{4}-\d{2}-\d{2}T\d{2}:00$/);
    await expect(dex.getByText(/^Goes (Today|Tomorrow) \d{1,2}:00 (AM|PM), Chicago time$/)).toBeVisible();
    // fix round 1, I1: with Send later open, Ctrl+Enter schedules, as the Schedule button does; nothing goes now
    await box.press("Control+Enter");
    await expect(dex.getByText("Scheduled.", { exact: true })).toBeVisible();
    await expect(dex.getByRole("alert")).toHaveCount(0);
    await expect(box).toHaveValue("");
    const thread = page.getByRole("region", { name: /^Messages and calls with Dex Texter/ });
    await expect(thread).toContainText("Can we do 3 PM?");
    await expect(thread.getByText(/^Scheduled for (Today|Tomorrow) \d{1,2}:00 (AM|PM), Chicago time$/)).toBeVisible();
    await expect(row(page, "Dex Texter")).toContainText("Is Friday open?"); // the list's preview waits until it is sent
    await axe(page);

    // fix round 1, M3: Edit changes the words and the time in place
    await thread.getByRole("button", { name: "Edit the scheduled text to Dex" }).click();
    const edit = thread.getByRole("form", { name: "Edit the scheduled text" });
    const at = edit.getByLabel("Date and time (Chicago time)");
    // C212: half an hour earlier, as typed, never later. Dex lives where it is afternoon now (12:00-17:59, seedComposer) and the default is at
    // least an hour from now, so the new time is still ahead, after 12:30 there and before the quiet hours start at 20:00 (any day, Sunday's
    // 12:00 start too). An hour later could land at 20:00 or after: refused, by the time of day alone.
    const moved = new Date(Date.parse(`${await at.inputValue()}:00Z`) - 1_800_000).toISOString().slice(0, 16);
    const hour = Number(moved.slice(11, 13));
    await edit.getByLabel("Message").fill("Can we do 4 PM?");
    await at.fill(moved);
    await axe(page);
    await edit.getByRole("button", { name: "Save" }).click();
    await expect(thread).toContainText("Can we do 4 PM?");
    await expect(thread).not.toContainText("Can we do 3 PM?");
    await expect(thread.getByText(new RegExp(`^Scheduled for (Today|Tomorrow) ${hour % 12 || 12}:30 ${hour < 12 ? "AM" : "PM"}, Chicago time$`))).toBeVisible();

    await thread.getByRole("button", { name: "Cancel the scheduled text to Dex" }).click();
    await expect(thread).not.toContainText("Can we do 4 PM?");
    await expect(thread.getByText(/^Scheduled for/)).toHaveCount(0);
  });

  test("Saved replies: add one in Settings, then / inserts it", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${composerClient}/settings/saved-replies`);
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 2, name: "Saved replies" })).toBeVisible();
    await expect(page.getByRole("list", { name: "Visits" })).toContainText("On our way"); // the pack's own
    const add = page.getByRole("form", { name: "Add a saved reply" });
    await add.getByLabel("Name (required)").fill("Gate code");
    await add.getByLabel("Folder").fill("Visits");
    await add.getByLabel("Use it for").selectOption("sms");
    await add.getByLabel("Reply (required)").fill("The gate code is 4321.");
    await add.getByRole("button", { name: "Add saved reply" }).click();
    await expect(page.getByRole("list", { name: "Visits" })).toContainText("The gate code is 4321.");
    await add.getByLabel("Name (required)").fill("Gate code");
    await add.getByLabel("Reply (required)").fill("Again");
    await add.getByRole("button", { name: "Add saved reply" }).click();
    await expect(add.getByLabel("Name (required)")).toHaveAccessibleDescription(/A saved reply already has this name/);
    // fix round 1, I2: a Social Security number is refused on the field that holds it
    await add.getByLabel("Name (required)").fill("Gate code 2");
    await add.getByLabel("Reply (required)").fill("My SSN is 078-05-1120");
    await add.getByRole("button", { name: "Add saved reply" }).click();
    await expect(add.getByLabel("Reply (required)")).toHaveAccessibleDescription(/Sensitive number: store it in the vault/);
    await page.getByRole("button", { name: "Edit Gate code" }).click();
    const edit = page.getByRole("form", { name: "Edit Gate code" });
    await edit.getByLabel("Reply (required)").fill("The gate code is 9876.");
    await edit.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("list", { name: "Visits" })).toContainText("The gate code is 9876.");
    await axe(page);

    await open(page, `${composerInbox()}?c=${await conversationId(page, composerInbox(), "Dex Texter")}`);
    const box = composerOf(page, "Dex Texter").getByRole("combobox", { name: "Message" });
    await box.fill("");
    await box.pressSequentially("/gate");
    await page.getByRole("option", { name: /Gate code/ }).click();
    await expect(box).toHaveValue("The gate code is 9876.");
    await box.fill("");

    await page.goto(`/clients/${composerClient}/settings/saved-replies`);
    await hydrated(page);
    await page.getByRole("button", { name: "Delete Gate code" }).click();
    await page.getByRole("button", { name: "Delete Gate code: press again to confirm" }).click();
    await expect(page.getByText("The gate code is 9876.")).toHaveCount(0);
  });

  test("the composer at 390: no sideways scroll", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await loginWithMfa(page, owner);
    await page.goto(`${composerInbox()}?c=${await conversationId(page, composerInbox(), "Cara Both")}`); // the thread alone: no page heading
    await hydrated(page);
    const cara = composerOf(page, "Cara Both");
    await expect(cara).toBeVisible();
    await cara.getByRole("button", { name: "Add CC or BCC" }).click();
    expect(await fits(page)).toBe(true);
    await cara.locator("label", { hasText: /^Text$/ }).click(); // the switch's visible part (the radio itself is visually hidden)
    await expect(cara.getByRole("radio", { name: "Text" })).toBeChecked();
    await cara.getByRole("button", { name: "Send later" }).click();
    expect(await fits(page)).toBe(true);
    await axe(page);
  });

  // Fix round 2, Ruling EN283: a demo agency (the suite's own, as demo-badge.spec makes it, never the demo script's) texts and emails as if
  // connected: Text is on with "Demo number", and a send is recorded "Demo: not sent", never sent
  test("a demo agency's composer offers Text and records a send as Demo: not sent", async ({ page }) => {
    const demoEmail = "e2e-conversations-demo@example.com";
    const made = await createMemberInDemoAgency(demoEmail);
    try {
      const demo = { email: demoEmail, password: made.password, totpSecret: await enrollTotp(demoEmail, made.password) };
      await seedDemoConversation(made.clientId);
      await page.setViewportSize({ width: 1440, height: 900 });
      await loginWithMfa(page, demo);
      const demoInbox = `/clients/${made.clientId}/conversations`;
      await open(page, `${demoInbox}?c=${await conversationId(page, demoInbox, "Mara Demo")}`);
      await expect(page.getByText("Texting is not connected yet.")).toBeVisible(); // the notice still says so
      const mara = composerOf(page, "Mara Demo");
      await expect(mara.getByRole("radio", { name: "Email" })).toBeChecked(); // emailed last
      await expect(mara.getByRole("radio", { name: "Text" })).toBeEnabled();
      await mara.locator("label", { hasText: /^Text$/ }).click();
      await expect(mara.getByLabel("From")).toHaveText("Demo number");
      // fix round 3 (EN284): with the demo's approved texting, a text meets every gate and is recorded, never sent
      await mara.getByRole("combobox", { name: "Message" }).fill("We can come at 9.");
      await mara.getByRole("button", { name: "Send", exact: true }).click();
      await expect(mara.getByText("Demo: not sent.", { exact: true })).toBeVisible();
      const texted = page.getByRole("region", { name: /^Messages and calls with Mara Demo/ });
      await expect(texted).toContainText("We can come at 9."); // with the business name and STOP line its first text gets
      await expect(texted.getByText("Demo: not sent", { exact: true })).toHaveCount(2); // the seeded email and this text
      // fix round 4, R3 (M7): words typed as a text and sent as an email never come back as a Text draft
      await mara.getByRole("combobox", { name: "Message" }).fill("See you Thursday.");
      await mara.locator("label", { hasText: /^Email$/ }).click();
      await expect(mara.getByRole("combobox", { name: "Message" })).toHaveValue("See you Thursday."); // the words go with the switch
      await mara.getByLabel("Subject").fill("Your visit");
      await mara.getByRole("button", { name: "Send", exact: true }).click();
      const thread = page.getByRole("region", { name: /^Messages and calls with Mara Demo/ });
      await expect(thread).toContainText("See you Thursday.");
      await expect(thread.getByText("Demo: not sent", { exact: true })).toHaveCount(3);
      await expect(mara.getByRole("combobox", { name: "Message" })).toHaveValue("");
      await mara.locator("label", { hasText: /^Text$/ }).click();
      await expect(mara.getByRole("radio", { name: "Text" })).toBeChecked();
      await expect(mara.getByRole("combobox", { name: "Message" })).toHaveValue(""); // no draft of the words that went
      await page.reload();
      await hydrated(page);
      await expect(composerOf(page, "Mara Demo").getByText("Your unsent draft is back.")).toHaveCount(0);
      await composerOf(page, "Mara Demo").locator("label", { hasText: /^Text$/ }).click();
      await expect(composerOf(page, "Mara Demo").getByRole("combobox", { name: "Message" })).toHaveValue("");
      await axe(page);
    } finally {
      await deleteAgency(made.agencyId);
      await deleteUserByEmail(demoEmail);
    }
  });

  // F2-N fix round 1 (Ruling EN968; Renan: "Yes i should be able to text call anyone i want"): on a funding account a person's own text goes
  // to anyone who agreed to texts; one that reads as an offer is refused in plain words; with no text consent, "They agreed to texts" records
  // it in one press and sends. A demo agency's client, so every gate runs and the send is recorded, never sent.
  test("a funding account's own texts: the rule above Send, an offer refused, and They agreed to texts records the consent and sends", async ({ page }) => {
    const demoEmail = "e2e-conversations-funding@example.com";
    const made = await createMemberInDemoAgency(demoEmail);
    try {
      const demo = { email: demoEmail, password: made.password, totpSecret: await enrollTotp(demoEmail, made.password) };
      await seedFundingTexter(made.clientId); // the client on the funding pack, and Fay, who texted in and never agreed to texts
      await seedDemoConversation(made.clientId); // Mara agreed to texts
      await page.setViewportSize({ width: 1440, height: 900 });
      await loginWithMfa(page, demo);
      const demoInbox = `/clients/${made.clientId}/conversations`;
      await open(page, `${demoInbox}?c=${await conversationId(page, demoInbox, "Mara Demo")}`);
      const mara = composerOf(page, "Mara Demo");
      await mara.locator("label", { hasText: /^Text$/ }).click();
      await expect(mara.getByText("Texts go only to people who agreed to texts. Send offers and amounts by email.")).toBeVisible();
      await mara.getByRole("combobox", { name: "Message" }).fill("Your offer: $50,000 at a 1.35 factor");
      await mara.getByRole("button", { name: "Send", exact: true }).click();
      await expect(mara.getByRole("alert")).toContainText('Send offers and amounts by email, not text. (It mentions "offer".)'); // fix round 2, M3
      await mara.getByRole("combobox", { name: "Message" }).fill("Got your statements, thanks.");
      await mara.getByRole("button", { name: "Send", exact: true }).click();
      await expect(mara.getByText("Demo: not sent.", { exact: true })).toBeVisible();
      await axe(page);

      await open(page, `${demoInbox}?c=${await conversationId(page, demoInbox, "Fay Funding")}`);
      const box = composerOf(page, "Fay Funding");
      await box.getByRole("combobox", { name: "Message" }).fill("Can you send the June statement?");
      await box.getByRole("button", { name: "Send", exact: true }).click();
      await expect(box.getByRole("alert")).toHaveText("This contact has not agreed to texts.");
      await axe(page);
      await box.getByRole("button", { name: "They agreed to texts" }).click();
      await expect(box.getByText("Demo: not sent.", { exact: true })).toBeVisible();
      await expect(page.getByRole("region", { name: /^Messages and calls with Fay Funding/ })).toContainText("Can you send the June statement?");
      await expect(box.getByRole("button", { name: "They agreed to texts" })).toHaveCount(0);
      await page.setViewportSize({ width: 390, height: 844 });
      expect(await fits(page), "no sideways scroll at 390 px").toBe(true);
    } finally {
      await deleteAgency(made.agencyId);
      await deleteUserByEmail(demoEmail);
    }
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

// The id of a contact's conversation in the inbox at `path`, from its row's link.
async function conversationId(page: Page, path: string, name: string): Promise<string> {
  await page.goto(path);
  await hydrated(page);
  const href = await row(page, name).getAttribute("href");
  return /c=(\d+)/.exec(href ?? "")![1]!;
}

// The id of a contact's conversation, from its row's link.
async function conversationOf(page: Page, name: string): Promise<string> {
  await page.goto(inbox());
  await hydrated(page);
  const href = await row(page, name).getAttribute("href");
  return /c=(\d+)/.exec(href ?? "")![1]!;
}

// Task R4a-3 (GHL-PARITY E2, E10, E14, E17): notes with @mentions, message search, bulk actions with bulk assign, Export conversation (CSV)
// and live updates. Its own owner, an assigned staff member to mention and assign, and an HVAC client whose four customers nobody owns: Ann,
// Ben and Cy texted (unread), Dot was emailed (seedTeamInbox).
const teamOwnerEmail = "e2e-conversations-team-owner@example.com";
const teamStaffEmail = "e2e-conversations-team-staff@example.com";
const TEAM = "E2E Conversations Team";

test.describe.serial("conversations: notes, search, bulk actions, export, live updates", () => {
  let teamOwner: Credentials;
  let teamStaff: Credentials;
  let teamClient = 0;
  let team: Awaited<ReturnType<typeof seedTeamInbox>>;
  const teamInbox = () => `/clients/${teamClient}/conversations`;

  test.beforeAll(async () => {
    await deleteClientsNamed(TEAM);
    teamOwner = await signedUp(teamOwnerEmail, { role: "owner" });
    teamClient = await createPackClient(teamOwner, TEAM, "hvac");
    teamStaff = await signedUp(teamStaffEmail, { role: "staff", clientIds: [teamClient] });
    team = await seedTeamInbox(teamClient);
  });
  test.afterAll(async () => {
    await deleteClientsNamed(TEAM);
    await deleteUserByEmail(teamStaffEmail);
    await deleteUserByEmail(teamOwnerEmail);
  });

  test("a note with an @mention shows in the thread as an internal note and in the mentioned person's bell", async ({ page, browser }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, teamOwner);
    await open(page, `${teamInbox()}?c=${await conversationId(page, teamInbox(), "Ann Rattle")}`);
    const ann = composerOf(page, "Ann Rattle");
    await ann.locator("label", { hasText: /^Note$/ }).click(); // the switch's visible part (the radio is visually hidden)
    await expect(ann.getByRole("radio", { name: "Note" })).toBeChecked();
    await lateFrames(page);
    const box = ann.getByRole("combobox", { name: "Note for your team" });
    await box.fill("Call her back after 3 ");
    await box.press("End");
    await box.pressSequentially("@staff");
    const people = ann.getByRole("listbox", { name: "Team members" });
    await expect(people.getByRole("option", { name: teamStaffEmail })).toBeVisible();
    await expect(box).toHaveAttribute("aria-activedescendant", /.+/);
    await axe(page); // the open picker
    await box.press("Enter");
    await box.pressSequentially("a");
    await nextFrame(page); // the caret stays after the "a" a frame later
    await box.pressSequentially("bout the rattle, please");
    await expect(box).toHaveValue(`Call her back after 3 @${teamStaffEmail} about the rattle, please`);
    await ann.getByRole("button", { name: "Add note" }).click();
    await expect(ann.getByRole("status")).toHaveText("Note added.");
    const thread = page.getByRole("region", { name: /^Messages and calls with Ann Rattle/ });
    const note = thread.getByRole("listitem").filter({ hasText: "Internal note" });
    await expect(note).toContainText("by You");
    await expect(note).toContainText(`Call her back after 3 @${teamStaffEmail} about the rattle, please`);
    await expect(note.getByRole("button", { name: "Edit the note" })).toBeVisible(); // its author, within 15 minutes
    // Ruling EN264: a note never moves the list (the row still shows the customer's text) and never goes to the customer
    await expect(row(page, "Ann Rattle")).toContainText("My furnace makes a rattling noise");
    await axe(page);
    // fix round 1, N-3: a deleted note leaves "Note deleted", and focus goes to it (the buttons it was on are gone)
    await box.fill("Wrong thread, sorry");
    await ann.getByRole("button", { name: "Add note" }).click();
    const wrong = thread.getByRole("listitem").filter({ hasText: "Wrong thread" });
    await wrong.getByRole("button", { name: "Edit the note" }).click(); // its author edits it: the box closes on Save
    await wrong.getByRole("form", { name: "Edit the note" }).getByLabel("Note").fill("Wrong thread, sorry again");
    await wrong.getByRole("button", { name: "Save" }).click();
    await expect(wrong.getByRole("form", { name: "Edit the note" })).toHaveCount(0);
    await expect(wrong).toContainText("Wrong thread, sorry again");
    await expect(wrong).toContainText("· edited");
    await wrong.getByRole("button", { name: "Delete the note" }).click();
    await wrong.getByRole("button", { name: "Delete note" }).click();
    await expect(thread.getByText("Note deleted", { exact: true })).toBeFocused();
    await expect(thread).not.toContainText("Wrong thread");

    // the person mentioned sees it in their bell, linked to the conversation
    const other = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const staffPage = await other.newPage();
      await loginWithMfa(staffPage, teamStaff);
      const bell = staffPage.getByRole("button", { name: "Alerts, 1 unread" });
      await bell.click();
      const alert = staffPage.getByRole("list", { name: "Latest alerts" }).getByRole("link", { name: new RegExp(`^${teamOwnerEmail} mentioned you in a note about Ann Rattle`) });
      await expect(alert).toBeVisible();
      await alert.click();
      await expect(staffPage).toHaveURL(new RegExp(`/clients/${teamClient}/conversations\\?c=\\d+`), { timeout: PAGE_LOAD_MS }); // a page load
      const theirs = staffPage.getByRole("region", { name: /^Messages and calls with Ann Rattle/ }).getByRole("listitem").filter({ hasText: "Call her back" });
      await expect(theirs).toContainText(`by ${teamOwnerEmail}`);
      await expect(staffPage.getByRole("button", { name: "Edit the note" })).toHaveCount(0); // not theirs to change
    } finally {
      await other.close();
    }
  });

  test("searching a word that is only in a message, or only in a note, finds the conversation with the words marked", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, teamOwner);
    await open(page, teamInbox());
    const search = page.getByLabel("Search conversations by name, phone, email or message");
    await search.fill("rattl");
    await expect.poll(() => shownNames(page)).toEqual(["Ann Rattle"]);
    await expect(row(page, "Ann Rattle").locator("mark")).toHaveText(["rattle"]); // the newest text that matches: the note ("rattle")
    await expect(page.getByRole("status").filter({ hasText: "1 conversation matches." })).toBeVisible();
    await search.fill("rattling");
    await expect(row(page, "Ann Rattle").locator("mark")).toHaveText(["rattling"]); // only her text has the whole word
    await search.fill("come Tues");
    await expect.poll(() => shownNames(page)).toEqual(["Ben Tuesday"]); // every word, the last a prefix
    await search.fill("please");
    await expect.poll(() => shownNames(page)).toEqual(["Ann Rattle"]); // only in the note
    await expect(row(page, "Ann Rattle").locator("mark")).toHaveText(["please"]);
    await axe(page);
    await search.fill("");
    await expect.poll(() => shownNames(page)).toHaveLength(4);
  });

  test("three chosen and marked read at once; then all on the page assigned, and one back to nobody", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, teamOwner);
    await open(page, teamInbox());
    const tabs = page.getByRole("tablist", { name: "Whose conversations" });
    await expect(tabs.getByRole("tab", { name: "All, 2 unread" })).toBeVisible(); // Ben and Cy (Ann was read when the note was written)
    await expect(badge(page)).toHaveAccessibleName("Conversations (2 unread)");
    const bar = page.getByRole("toolbar", { name: "Act on the chosen conversations" });
    for (const name of ["Ann Rattle", "Ben Tuesday", "Cy Thanks"]) await page.getByRole("checkbox", { name: `Select ${name}` }).check();
    await expect(bar).toContainText("3 selected");
    await expect(bar.locator("[data-slot=selected-count]")).toHaveAttribute("aria-live", "polite"); // fix round 1, M-3: said as it changes
    await axe(page); // the toolbar open
    await bar.getByRole("button", { name: "Mark read" }).click();
    await expect(page.getByRole("status").filter({ hasText: "3 marked read." })).toBeVisible();
    await expect(page.locator("#inbox-rows [data-slot=unread-dot]")).toHaveCount(0);
    await expect(tabs.getByRole("tab", { name: "All" })).toHaveAccessibleName("All");
    await expect(badge(page)).toHaveAccessibleName("Conversations");
    await expect(bar.getByRole("checkbox", { name: "Select all on this page" })).toBeFocused(); // focus stays in the toolbar
    await expect(bar.getByRole("button", { name: "Mark read" })).toHaveCount(0); // the choice is cleared

    await bar.getByRole("checkbox", { name: "Select all on this page" }).check();
    await expect(bar).toContainText("4 selected");
    await bar.getByRole("button", { name: "Assign to…" }).click();
    await page.getByRole("menuitem", { name: teamStaffEmail }).click();
    await expect(page.getByRole("status").filter({ hasText: `4 assigned to ${teamStaffEmail}.` })).toBeVisible();
    await tabs.getByRole("tab", { name: "Unassigned" }).click();
    await expect(page.getByText("No conversations here")).toBeVisible();
    await tabs.getByRole("tab", { name: "All" }).click();
    await expect.poll(() => shownNames(page)).toHaveLength(4);
    await row(page, "Dot Mailed").click();
    const header = page.locator("header").filter({ has: page.getByRole("heading", { level: 2, name: "Dot Mailed" }) });
    await expect(header).toContainText(`Owner: ${teamStaffEmail}`);
    await page.getByRole("checkbox", { name: "Select Dot Mailed" }).check();
    await bar.getByRole("button", { name: "Assign to…" }).click();
    await page.getByRole("menuitem", { name: "Nobody" }).click();
    await expect(page.getByRole("status").filter({ hasText: "1 assigned to nobody." })).toBeVisible();
    await expect(header).toContainText("No owner");
  });

  test("Export conversation downloads a CSV with the messages and the internal note", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, teamOwner);
    await open(page, `${teamInbox()}?c=${await conversationId(page, teamInbox(), "Ann Rattle")}`);
    await page.getByRole("button", { name: "More for this conversation" }).click();
    const download = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: "Export conversation (CSV)" }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^conversation-\d{4}-\d{2}-\d{2}\.csv$/);
    const lines = (await readFile((await file.path())!, "utf8")).trimEnd().split("\r\n");
    expect(lines[0]).toBe("Date and time (Chicago time),Direction,Channel,From,To,Status,Subject,Text,Who sent it");
    expect(lines[1]).toContain(",Incoming,Text,(312) 555-0191,");
    expect(lines[1]).toContain(",My furnace makes a rattling noise,Ann Rattle");
    expect(lines[2]).toContain(`,Internal note,Note,${teamOwnerEmail},,Internal note,,"Call her back after 3 @${teamStaffEmail} about the rattle, please",${teamOwnerEmail}`);
    expect(lines[3]).toContain(`,Internal note,Note,${teamOwnerEmail},,"Internal note, edited",,Note deleted,${teamOwnerEmail}`); // edited, then deleted
    expect(lines).toHaveLength(4);
    expect(page.url()).not.toContain("export"); // the page stays where it was
    // fix round 1, M-4: a refused export is said in the thread's alert and the inbox stays (the route answered 404 here)
    await page.route("**/conversations/export", (route) => route.fulfill({ status: 404, contentType: "text/plain; charset=utf-8", body: "Not found." }));
    await page.getByRole("button", { name: "More for this conversation" }).click();
    await page.getByRole("menuitem", { name: "Export conversation (CSV)" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "This conversation was not found. Open the inbox again." })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "Conversations" })).toBeVisible();
    await page.unroute("**/conversations/export");
  });

  test("a second browser sees a new text come in, in the list and the open thread, without reloading", async ({ page, browser }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, teamOwner);
    const id = await conversationId(page, teamInbox(), "Ben Tuesday");
    const other = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const watcher = await other.newPage();
      await loginWithMfa(watcher, teamStaff);
      await open(watcher, `${teamInbox()}?c=${id}`);
      await watcher.evaluate(() => Object.assign(window, { notReloaded: true }));
      await expect.poll(() => shownNames(watcher)).toEqual(["Ann Rattle", "Ben Tuesday", "Cy Thanks", "Dot Mailed"]);
      await expect(watcher.locator("[data-live=on]")).toBeAttached({ timeout: 15_000 }); // the subscription is live
      await seedInboundText(teamClient, team.cy, "Running ten minutes late");
      await seedInboundText(teamClient, team.ben, "Is 9 too early?");
      await expect(row(watcher, "Ben Tuesday")).toContainText("Is 9 too early?", { timeout: 15_000 });
      await expect.poll(() => shownNames(watcher), { timeout: 15_000 }).toEqual(["Ben Tuesday", "Cy Thanks", "Ann Rattle", "Dot Mailed"]);
      await expect(watcher.getByRole("region", { name: /^Messages and calls with Ben Tuesday/ })).toContainText("Is 9 too early?");
      await expect(row(watcher, "Cy Thanks")).toHaveAttribute("data-unread", "true"); // the dot follows too
      expect(await watcher.evaluate(() => (window as unknown as { notReloaded?: boolean }).notReloaded)).toBe(true);
    } finally {
      await other.close();
    }
  });

  test("at 390 the toolbar, a search's marked words and the Note tab fit with no sideways scroll", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await loginWithMfa(page, teamOwner);
    await open(page, teamInbox());
    await page.getByRole("checkbox", { name: "Select Ann Rattle" }).check();
    const bar = page.getByRole("toolbar", { name: "Act on the chosen conversations" });
    await expect(bar.getByRole("button", { name: "Archive" })).toBeVisible();
    expect(await fits(page)).toBe(true);
    await bar.getByRole("button", { name: "Archive" }).focus();
    await page.keyboard.press("ArrowLeft"); // the toolbar's arrow keys
    await expect(bar.getByRole("button", { name: "Unstar" })).toBeFocused();
    // one tab stop, the control last focused (C142 k): Tab leaves the toolbar, Shift+Tab comes back to Unstar
    await expect(bar.locator('[tabindex="0"]')).toHaveCount(1);
    await expect(bar.getByRole("button", { name: "Unstar" })).toHaveAttribute("tabindex", "0");
    await page.keyboard.press("Tab");
    await expect(bar.locator(":focus")).toHaveCount(0);
    await page.keyboard.press("Shift+Tab");
    await expect(bar.getByRole("button", { name: "Unstar" })).toBeFocused();
    await axe(page);
    await page.getByLabel("Search conversations by name, phone, email or message").fill("rattling noise");
    await expect(row(page, "Ann Rattle").locator("mark")).toHaveText(["rattling", "noise"]);
    expect(await fits(page)).toBe(true);
    await axe(page);
    await row(page, "Ann Rattle").click();
    const ann = composerOf(page, "Ann Rattle");
    await ann.locator("label", { hasText: /^Note$/ }).click();
    await expect(ann.getByRole("button", { name: "Add note" })).toBeVisible();
    expect(await fits(page)).toBe(true);
    await axe(page);
  });
});
