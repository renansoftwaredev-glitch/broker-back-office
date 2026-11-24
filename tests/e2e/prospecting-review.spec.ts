import { expect, type Locator, type Page, test } from "@playwright/test";
import { type AnthropicMock, startAnthropicMock } from "../integration/mocks/anthropic";
import { ANTHROPIC_MOCK_PORT } from "./app-url";
import { axe, type Credentials, hydrated, loginWithMfa } from "./helpers";
import { noteOf, revisionsOf, seedReviewDraft, seedReviewRun, type SeededDraft, userIdOf, voiceOf } from "./review-fixtures";
import { createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp, makePlatformOwner, putOnPlan, restorePlatformOwner, seedProspectingAccount } from "./users";

// Task R6b-4 (lead engine spec rev 8 "The structured editor", "Voice, LinkedIn"; Screen decisions 2 and 4; EN428 C5, C23; carry C215; the
// mock design/mocks/r6/to-review.html), in this spec's own ai-agency account made Trifecta's own. Four Ready leads, each with its first
// email as the writer saved it: Kestrel Air's flagged by the Fact check, Heronview Heating's whose Fact check could not run, Coral Key Air's
// passed and edited by a person (all three in To review), and Marlowe Cooling's passed and untouched (in Leads, not To review). To review
// shows them closed: Approve exists only on an opened email that passed, by keyboard alone too. In the structured editor, editing a fact
// row's words keeps its bound finding and saves revision 2, checked on the Claude stand-in; "Many Tampa contractors use our booking" is
// refused by the Rules check in words as it is typed; Add a fact adds a fact to bind. "Can't approve yet: second check pending" until Check
// again passes. A LinkedIn note is built, checked, copied, marked sent and its reply logged. The writing voice saves on Settings → Sending
// and resets. axe and no sideways scroll at 1440 and 390. Another account has no To review.
// Fix round 1 (Ruling EN467): the section's tabs and the menu's count (B14, B16); Leads' banner, search, "Review it", "Edit email" and the
// drawer (B6); an email quoting a site check over 30 days old says so and has no Approve (B4); the editor by keyboard alone, its lists acting
// only on their buttons (B5); what backs a phrase, what is not offered, "Remove the sentence" beside a sentence's reason, Skip this lead (B16)
// and a skipped lead's email read-only (B11); a note: no pending words before it is saved, no Copy until both checks pass (B3, B8).
const ownerEmail = "e2e-review-owner@example.com";
const OWN = "E2E Review Trifecta";
const OTHER = "E2E Review Client";
const CHECKER = "claude-haiku-5-5";
let owner: Credentials;
let clientId = 0;
let otherId = 0;
let before: number | null | undefined; // C506: undefined until makePlatformOwner has run; then the owner it replaced (null: none)
let claude: AnthropicMock;
let checkerDown = false;
const drafts: Record<"flagged" | "pending" | "edited" | "passed" | "keys" | "skip" | "stale", SeededDraft> = {} as never;
let runId = 0;
const STALE = "Needs a fresh check: it quotes a fact that is out of date or no longer open.";

const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/r6b-4"; // the ledger's design record: never staged
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `${SHOTS}/${name}-${page.viewportSize()!.width}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
const noSidewaysScroll = (page: Page) =>
  expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), { message: "the page does not scroll sideways at 390 px" }).toBe(true);
const bothWidths = async (page: Page, name: string, check: () => Promise<void>) => {
  await axe(page);
  await shot(page, name);
  await page.setViewportSize({ width: 390, height: 844 });
  await check();
  await noSidewaysScroll(page);
  await axe(page);
  await shot(page, name);
  await page.setViewportSize({ width: 1440, height: 900 });
};
const review = () => `/clients/${clientId}/prospecting/review`;
// the editor itself (on a wide screen the queue beside it names each draft's state too)
const editorOf = (page: Page): Locator => page.getByRole("region", { name: "The email's sentences" });
const draftCard = (page: Page, name: string): Locator => page.getByRole("list", { name: "Drafts to review" }).getByRole("listitem").filter({ has: page.getByRole("heading", { name }) });

test.describe.serial("To review and the structured editor", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(OWN);
    await deleteClientsNamed(OTHER);
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, OWN, "ai-agency");
    await putOnPlan(clientId, { internal: true });
    before = await makePlatformOwner(clientId);
    otherId = await createPackClient(owner, OTHER, "ai-agency");
    await seedProspectingAccount(clientId, ownerEmail);
    runId = seedReviewRun(clientId, ownerEmail);
    drafts.flagged = seedReviewDraft(clientId, runId, ownerEmail, "Kestrel Air", "Rafael", "unsupported");
    drafts.pending = seedReviewDraft(clientId, runId, ownerEmail, "Heronview Heating", "Lena", "unavailable");
    drafts.edited = seedReviewDraft(clientId, runId, ownerEmail, "Coral Key Air", "Omar", "supported", ownerEmail);
    drafts.passed = seedReviewDraft(clientId, runId, ownerEmail, "Marlowe Cooling", "Ivy", "supported");
    drafts.keys = seedReviewDraft(clientId, runId, ownerEmail, "Osprey Comfort", "Nia", "unsupported"); // the keyboard-only editor
    drafts.skip = seedReviewDraft(clientId, runId, ownerEmail, "Pelican Cooling", "Theo", "unsupported"); // Skip this lead
    drafts.stale = seedReviewDraft(clientId, runId, ownerEmail, "Tarpon Heat", "Rosa", "supported", undefined, "31 days"); // in Leads, stale
    // the Fact check's two passes on the Claude stand-in: every line supported, or down (an error) while checkerDown is set
    claude = await startAnthropicMock({ port: ANTHROPIC_MOCK_PORT });
    claude.reply = (raw) => {
      const body = raw as unknown as { model: string; messages: { content: string }[] };
      if (body.model !== CHECKER) return { status: 400, body: { type: "error", error: { type: "invalid_request_error", message: "no writer in this spec" } } };
      if (checkerDown) return { status: 500, body: { type: "error", error: { type: "api_error", message: "down" } } };
      const input = JSON.parse(body.messages[0]!.content.replace(/^<input>\n/, "").replace(/\n<\/input>$/, "")) as { items?: { item: number }[] };
      const answer = input.items ? { verdicts: input.items.map((i) => ({ item: i.item, verdict: "supported", reason: "Its fact says this." })) } : { verdict: "supported", reason: "Every claim is in the facts." };
      return { status: 200, body: { id: "msg_e2e", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: JSON.stringify(answer) }],
        stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1_500, output_tokens: 200 } } };
    };
  });
  test.afterAll(async () => {
    if (before !== undefined) await restorePlatformOwner(before, ownerEmail); // C506: a beforeAll that failed earlier changed no owner
    await deleteClientsNamed(OWN);
    await deleteClientsNamed(OTHER);
    await deleteUserByEmail(ownerEmail);
    await claude?.close();
  });

  test("To review: flagged, pending and edited drafts, closed; Approve only on an opened email that passed, by keyboard alone", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(review());
    await hydrated(page);
    await expect(page.getByRole("heading", { name: "To review", level: 1 })).toBeVisible();
    const list = page.getByRole("list", { name: "Drafts to review" });
    // Marlowe's and Tarpon's (passed, untouched) wait in Leads
    await expect(list.getByRole("heading", { level: 3 })).toHaveText(["Kestrel Air", "Heronview Heating", "Coral Key Air", "Osprey Comfort", "Pelican Cooling"]);
    await expect(page.getByRole("heading", { name: "To review: 5" })).toBeVisible();
    // B16: the section's tabs; B14: the menu counts the leads waiting (all seven Ready)
    await expect(page.getByRole("navigation", { name: "Prospecting pages" }).getByRole("link", { name: "To review 5" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Prospecting (7 waiting)" })).toBeVisible();
    await expect(draftCard(page, "Kestrel Air")).toContainText("Fact check: not supported");
    await expect(draftCard(page, "Heronview Heating")).toContainText("Second check pending");
    await expect(draftCard(page, "Coral Key Air")).toContainText("First email · edited");
    await expect(page.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0); // nothing is open
    await expect(page.getByRole("button", { name: "Approve all shown (0)" })).toBeDisabled();
    await bothWidths(page, "to-review", async () => expect(page.getByRole("heading", { name: "To review", level: 1 })).toBeVisible());

    // opened but not passed: still no Approve
    await draftCard(page, "Kestrel Air").getByRole("button", { name: "Read email" }).click();
    await expect(draftCard(page, "Kestrel Air")).toContainText("The email as a whole: Nothing on the sheet says customers book somewhere else.");
    await expect(draftCard(page, "Kestrel Air").getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);

    // keyboard only: open Coral Key Air's email, then approve it
    const coral = draftCard(page, "Coral Key Air");
    await coral.getByRole("button", { name: "Read email" }).focus();
    await page.keyboard.press("Enter");
    await expect(coral.getByText(drafts.edited.subject)).toBeVisible();
    await expect(page.getByRole("button", { name: "Approve all shown (1)" })).toBeEnabled();
    await page.keyboard.press("Tab");
    await expect(coral.getByRole("button", { name: "Approve", exact: true })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Coral Key Air: approved.")).toBeVisible();
    await expect.poll(() => revisionsOf(drafts.edited.leadId).at(-1)!.approved).toBe(true);
    await expect(list.getByRole("heading", { level: 3 })).toHaveText(["Kestrel Air", "Heronview Heating", "Osprey Comfort", "Pelican Cooling"]);
  });

  test("Leads: the waiting banner, search, Review it and Edit email, the drawer; an email quoting a 31-day-old site check says so and has no Approve", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    const leads = `/clients/${clientId}/prospecting/runs/${runId}/leads?tab=ready`;
    await page.goto(leads);
    await hydrated(page);
    await expect(page.getByText("2 finished leads are waiting, each with its first email.")).toBeVisible(); // Marlowe's and Tarpon's
    const ready = page.getByRole("list", { name: "Ready to approve" });
    const item = (name: string) => ready.getByRole("listitem").filter({ has: page.getByRole("heading", { name }) });
    await expect(item("Kestrel Air")).toContainText("Its email is in To review. Review it");
    await expect(item("Kestrel Air").getByRole("button", { name: "Read email" })).toHaveCount(0);
    await expect(item("Kestrel Air").getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
    await expect(item("Marlowe Cooling").getByRole("link", { name: "Edit the email to Marlowe Cooling" })).toHaveAttribute("href", `${review()}/${drafts.passed.checkId}`);
    // B4: stale, said, and opened it still has no Approve
    await expect(item("Tarpon Heat")).toContainText(STALE);
    await item("Tarpon Heat").getByRole("button", { name: "Read email" }).click();
    await expect(item("Tarpon Heat").getByText(drafts.stale.subject)).toBeVisible();
    await expect(item("Tarpon Heat").getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
    await page.getByLabel("Search leads").fill("marlowe");
    await expect(ready.getByRole("heading", { level: 3 })).toHaveText(["Marlowe Cooling"]);
    await page.getByLabel("Search leads").fill("");
    await item("Kestrel Air").getByRole("link", { name: "Review the email to Kestrel Air" }).click();
    await expect(page.getByRole("heading", { name: "First email to Kestrel Air", level: 1 })).toBeVisible();

    // the drawer: its email is in To review (no Approve), and a LinkedIn note can be written
    await page.goto(`${leads}&lead=${drafts.flagged.leadId}`);
    await hydrated(page);
    const drawer = page.getByRole("region", { name: "Lead details" });
    await expect(drawer).toContainText("Its email is in To review. Review it");
    await expect(drawer.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
    await expect(drawer.getByRole("link", { name: "Write a LinkedIn note" })).toHaveAttribute("href", `${review()}/note/${drafts.flagged.leadId}`);
    // B4 in the editor: the words, and no Approve
    await page.goto(`${review()}/${drafts.stale.checkId}`);
    await hydrated(page);
    await expect(editorOf(page).getByText(`${STALE} Edit it to leave that fact out, or skip the lead.`)).toBeVisible();
    await expect(editorOf(page).getByText("Fact check: passed")).toBeVisible();
    await expect(page.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
  });

  test("the structured editor: a fact row's new words keep its bound fact and save revision 2; a claim with no company fact is refused in words; Add a fact", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(review());
    await hydrated(page);
    await page.getByRole("link", { name: "Edit the email to Kestrel Air" }).click();
    await expect(page.getByRole("heading", { name: "First email to Kestrel Air", level: 1 })).toBeVisible();
    await hydrated(page);
    const sentences = page.getByRole("list", { name: "Sentences of the email" });
    await expect(sentences.getByRole("listitem", { name: /^Sentence \d/ })).toHaveCount(3);
    await expect(editorOf(page).getByText("Fact check: not supported")).toBeVisible();
    await expect(page.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
    // B16: what backs a phrase, the claims not offered for want of a company fact, and Remove the sentence beside a sentence's reason
    await expect(page.getByRole("list", { name: "What backs sentence 1" })).toContainText("The business's name, from its listing");
    await expect(editorOf(page).getByText(/is not offered: no company fact says Trifecta/).first()).toBeVisible();
    const row2 = sentences.getByRole("listitem", { name: "Sentence 2: fact sentence" });
    await expect(row2.getByRole("alert")).toContainText("Fact check: The sheet does not say the site was read this week.");
    await expect(row2.getByRole("button", { name: "Remove the sentence", exact: true })).toBeVisible();
    await bothWidths(page, "editor", async () => expect(page.getByRole("heading", { name: "First email to Kestrel Air", level: 1 })).toBeVisible());

    // edit the fact row's words: its bound finding stays beside it; Save is revision 2, checked again
    await page.getByLabel("Words of sentence 2").fill("There is no way to book online on your site.");
    await expect(page.getByRole("list", { name: "Facts bound to sentence 2" })).toContainText("We did not find a way to book online");
    await expect(editorOf(page).getByText("Rules check: passed")).toBeVisible();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Saved as version 2.")).toBeVisible();
    await expect(page).toHaveURL(/\/prospecting\/review\/\d+\?saved=1$/);
    const [first, second] = revisionsOf(drafts.flagged.leadId);
    expect([first!.newest, second!.revision, second!.newest, second!.edited_by]).toEqual([false, 2, true, userIdOf(ownerEmail)]);
    expect(second!.structure.sentences[1]).toEqual({ text: "There is no way to book online on your site.", facts: [`finding:${drafts.flagged.findingId}`] });
    await hydrated(page);
    await expect(editorOf(page).getByText("Fact check: passed")).toBeVisible();
    await expect(page.getByRole("button", { name: "Approve", exact: true })).toBeVisible();

    // a sentence that speaks for Trifecta with no company fact behind it: refused as it is typed, in words; Approve waits for Save
    await page.getByRole("button", { name: "Add a fact sentence" }).click();
    await page.getByLabel("Words of sentence 4").fill("Many Tampa contractors use our booking");
    await page.getByLabel("Another fact for sentence 4").selectOption({ label: "Fact 1: We did not find a way to book online on the pages we read." });
    await page.getByRole("button", { name: "Bind the chosen fact to sentence 4" }).click();
    const added = sentences.getByRole("listitem", { name: "Sentence 4: fact sentence" });
    await expect(added.getByRole("alert")).toContainText("This sentence speaks for Trifecta but has no company fact behind it.");
    await expect(editorOf(page).getByText(/^Rules check: \d+ problems?$/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Remove sentence 4" }).click();
    await expect(editorOf(page).getByText("Rules check: passed")).toBeVisible();

    // Add a fact: what a person saw, with its day; it can then be bound
    await page.getByRole("button", { name: "Add a fact", exact: true }).click();
    await page.getByLabel("What you saw").fill("Checked the site again at 8:30 am: still no way to book online.");
    await page.getByRole("button", { name: "Add fact" }).click();
    await expect(page.getByText(/^Fact \d+ added\. Bind it to a sentence\.$/)).toBeVisible();
    await expect(page.getByLabel("Another fact for sentence 2").getByRole("option", { name: /Checked the site again at 8:30 am/ })).toHaveCount(1);

    await page.getByRole("button", { name: "Approve", exact: true }).click();
    await expect(page.getByText("Approved. It goes as its run sends; it can no longer be edited.")).toBeVisible();
    expect(revisionsOf(drafts.flagged.leadId).at(-1)!.approved).toBe(true);
  });

  test("Can't approve yet: second check pending, until Check again passes", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`${review()}/${drafts.pending.checkId}`);
    await hydrated(page);
    await expect(editorOf(page).getByText("Can't approve yet: second check pending.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
    checkerDown = true; // still down: still pending, on the next version
    await page.getByRole("button", { name: "Check again" }).click();
    await expect(page.getByText("Saved as version 2.")).toBeVisible();
    await hydrated(page);
    await expect(editorOf(page).getByText("Can't approve yet: second check pending.")).toBeVisible();
    checkerDown = false;
    await page.getByRole("button", { name: "Check again" }).click();
    await expect(page.getByText("Saved as version 3.")).toBeVisible();
    await hydrated(page);
    await expect(editorOf(page).getByText("Fact check: passed")).toBeVisible();
    await expect(editorOf(page).getByText("Can't approve yet: second check pending.")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Approve", exact: true })).toBeVisible();
    await axe(page);
  });

  test("the editor by keyboard alone: a list choice adds nothing until its button; add, bind, move and remove rows with focus kept; Save", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`${review()}/${drafts.keys.checkId}`);
    await hydrated(page);
    const rows = page.getByRole("list", { name: "Sentences of the email" }).getByRole("listitem", { name: /^Sentence \d/ });
    await expect(rows).toHaveCount(3);
    // arrowing through the phrase list chooses one; only "Add the phrase" adds it
    await page.getByLabel("A phrase to add").focus();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await expect(page.getByLabel("A phrase to add")).not.toHaveValue("");
    await expect(rows).toHaveCount(3);
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Add the phrase" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(rows).toHaveCount(4);
    await expect(page.getByRole("button", { name: "Move sentence 4 up" })).toBeFocused(); // focus goes to the new row
    // a fact sentence: its words, then a fact chosen and bound by keyboard
    await page.getByRole("button", { name: "Add a fact sentence" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByLabel("Words of sentence 5")).toBeFocused();
    await page.keyboard.type("There is no online booking on your site.");
    await page.keyboard.press("Tab");
    await expect(page.getByLabel("Another fact for sentence 5")).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("list", { name: "Facts bound to sentence 5" }).getByRole("listitem")).toHaveCount(0); // chosen, not bound
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Bind the chosen fact to sentence 5" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("list", { name: "Facts bound to sentence 5" })).toContainText("We did not find a way to book online");
    // move it up twice, before the close: focus stays on its Move up button
    await page.getByRole("button", { name: "Move sentence 5 up" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Sentence 5 moved up: it is sentence 4 now.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Move sentence 4 up" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "Move sentence 3 up" })).toBeFocused();
    await expect(page.getByLabel("Words of sentence 3")).toHaveValue("There is no online booking on your site.");
    // remove the phrase row added first (now sentence 5): focus goes to the list of sentences
    await page.getByRole("button", { name: "Remove sentence 5" }).focus();
    await page.keyboard.press("Enter");
    await expect(rows).toHaveCount(4);
    await expect(page.getByRole("list", { name: "Sentences of the email" })).toBeFocused();
    await expect(editorOf(page).getByText("Rules check: passed")).toBeVisible();
    await page.getByRole("button", { name: "Save", exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Saved as version 2.")).toBeVisible();
    expect(revisionsOf(drafts.keys.leadId).at(-1)!.structure.sentences[2]).toEqual({ text: "There is no online booking on your site.", facts: [`finding:${drafts.keys.findingId}`] });
  });

  test("Skip this lead from the editor: asked why, then gone from To review; its email reads only", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`${review()}/${drafts.skip.checkId}`);
    await hydrated(page);
    await page.getByRole("button", { name: "Skip this lead" }).click();
    const dialog = page.getByRole("dialog", { name: "Skip Pelican Cooling?" });
    await dialog.getByLabel("Not our kind of business").check();
    await dialog.getByRole("button", { name: "Skip", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/prospecting/review$`));
    await expect(page.getByRole("list", { name: "Drafts to review" }).getByRole("heading", { name: "Pelican Cooling" })).toHaveCount(0);
    await page.goto(`${review()}/${drafts.skip.checkId}`);
    await expect(page.getByText("This lead was skipped, so its email is not sent and cannot be edited.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
  });

  test("a LinkedIn note: built and checked, copied, marked sent, its reply logged", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`${review()}/note/${drafts.passed.leadId}`);
    await hydrated(page);
    await expect(page.getByRole("heading", { name: "LinkedIn note to Marlowe Cooling", level: 1 })).toBeVisible();
    await expect(page.getByText(/second check pending/)).toHaveCount(0); // B8: nothing is pending before a note is saved
    await page.getByRole("button", { name: "Add a fact sentence" }).click();
    const sentences = page.getByRole("list", { name: "Sentences of the note" });
    const last = await sentences.getByRole("listitem", { name: /^Sentence \d+:/ }).count();
    await page.getByLabel(`Words of sentence ${last}`).fill("Your site has no way to book online.");
    await page.getByLabel(`Another fact for sentence ${last}`).selectOption({ label: "Fact 1: We did not find a way to book online on the pages we read." });
    await page.getByRole("button", { name: `Bind the chosen fact to sentence ${last}` }).click();
    await page.getByLabel("Their LinkedIn profile link").fill("https://www.linkedin.com/in/ivy-marlowe");
    await expect(page.getByText("Rules check: passed")).toBeVisible();
    // B3: saved while the Fact check is down: no Copy, said why; B8: the note's own pending words, with Check again
    checkerDown = true;
    await page.getByRole("button", { name: "Save note" }).click();
    await expect(page.getByText("Note saved.")).toBeVisible();
    const task = page.getByRole("list", { name: "LinkedIn notes" }).getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Send this note to Ivy on LinkedIn yourself" }) });
    await expect(task).toContainText("Copy and Mark sent come once both checks pass.");
    await expect(task).toContainText("The Fact check could not run, so this note cannot be marked sent yet. Check it again.");
    await expect(task.getByRole("button", { name: "Copy the note to Ivy" })).toHaveCount(0);
    await expect(page.getByText("Can't mark sent yet: second check pending.")).toBeVisible();
    checkerDown = false;
    await page.getByRole("button", { name: "Check again" }).click();
    await expect(page.getByText("Can't mark sent yet: second check pending.")).toHaveCount(0);
    await expect(task.getByRole("heading", { name: "Send this note to Ivy on LinkedIn yourself" })).toBeVisible();
    await expect(task).toContainText("Checks passed");
    await bothWidths(page, "linkedin-note", async () => expect(page.getByRole("heading", { name: "LinkedIn note to Marlowe Cooling", level: 1 })).toBeVisible());
    await task.getByRole("button", { name: "Copy the note to Ivy" }).click();
    await expect(page.getByText("Marlowe Cooling: note copied.")).toBeVisible();
    // Windows' clipboard ends lines with CR LF
    expect((await page.evaluate(() => navigator.clipboard.readText())).replaceAll("\r\n", "\n")).toBe(noteOf(drafts.passed.leadId)!.note);
    expect(noteOf(drafts.passed.leadId)!.note).toBe("Hi Ivy,\n\nI'm Dana at Trifecta. Your site has no way to book online.");
    await task.getByRole("button", { name: "Mark the note to Ivy sent" }).click();
    await expect(page.getByText("Marlowe Cooling: marked sent.")).toBeVisible();
    await page.getByRole("list", { name: "LinkedIn notes" }).getByRole("button", { name: "Log Ivy's reply" }).click();
    await page.getByLabel("What Ivy answered").fill("Sure, send what you found.");
    await page.getByRole("button", { name: "Save reply" }).click();
    await expect(page.getByText("Marlowe Cooling: reply logged.")).toBeVisible();
    await expect(task).toContainText("Replied");
    await expect(task).toContainText("They answered: Sure, send what you found.");
    expect(noteOf(drafts.passed.leadId)).toMatchObject({ passed: true, sent: true, reply_note: "Sure, send what you found.", profile_url: "https://www.linkedin.com/in/ivy-marlowe" });
  });

  test("the writing voice saves on Settings → Sending, and Reset clears it", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/settings/sending`);
    await hydrated(page);
    const voice = page.getByRole("region", { name: "Writing voice" });
    await expect(voice).toBeVisible();
    const samples = ["Hi Pat, I read your booking page this morning and had one question.", "Thanks for writing back so quickly, that helps a lot.", "Short note: we looked at your site today."];
    for (const [i, text] of samples.entries()) await voice.getByLabel(`Sample ${i + 1}`).fill(text);
    await voice.getByLabel("Do", { exact: true }).fill("Short sentences\nOne question at most");
    await voice.getByLabel("Don't").fill("No exclamation marks");
    await voice.getByRole("button", { name: "Save voice" }).click();
    await expect(voice.getByText("Voice saved. New drafts are written in it.")).toBeVisible();
    expect(voiceOf(clientId)).toEqual({ samples, do: ["Short sentences", "One question at most"], dont: ["No exclamation marks"] });
    await page.reload();
    await hydrated(page);
    await expect(voice.getByLabel("Sample 2")).toHaveValue(samples[1]!);
    await bothWidths(page, "settings-voice", async () => expect(voice).toBeVisible());
    await voice.getByRole("button", { name: "Reset" }).click();
    await page.getByRole("dialog", { name: "Reset the voice?" }).getByRole("button", { name: "Reset" }).click();
    await expect(voice.getByText("Voice reset.", { exact: false })).toBeVisible();
    expect(voiceOf(clientId)).toBeNull();
  });

  // fix round 1 (EN467, B6): Duplicate run, and Sending and caps under the account's own mode (by hand: the column's default)
  test("Duplicate run opens a new draft named (copy) at its trades and areas; Automatic stays off under the account's by-hand mode, said in words", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/prospecting/runs/${runId}`);
    await hydrated(page);
    await page.getByRole("link", { name: "Duplicate run" }).click();
    await expect(page.getByRole("heading", { name: "Trades, area and schedule", level: 2 })).toBeVisible();
    await hydrated(page);
    await expect(page.getByLabel("Name", { exact: true })).toHaveValue("E2E Review run (copy)");
    for (const next of ["Next: Sources", "Next: Evidence and target", "Next: Sending and caps"]) {
      await page.getByRole("button", { name: next }).click();
      await expect(page.getByRole("button", { name: next })).toHaveCount(0);
    }
    await expect(page.getByRole("heading", { name: "Sending and caps", level: 2 })).toBeVisible();
    await expect(page.getByText("This account's prospecting email is set to by hand in Settings, Sending, so a run can be by hand or off.")).toBeVisible();
    await expect(page.getByRole("radio", { name: /^Automatic/ })).toBeDisabled();
    await expect(page.getByRole("radio", { name: /^By hand/ })).toBeChecked();
  });

  test("another account has no To review", async ({ page }) => {
    await loginWithMfa(page, owner);
    const response = await page.goto(`/clients/${otherId}/prospecting/review`);
    expect(response?.status()).toBe(404);
    expect((await page.goto(`/clients/${otherId}/prospecting/review/${drafts.pending.checkId}`))?.status()).toBe(404);
  });
});
