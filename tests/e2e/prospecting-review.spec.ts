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
const ownerEmail = "e2e-review-owner@example.com";
const OWN = "E2E Review Trifecta";
const OTHER = "E2E Review Client";
const CHECKER = "claude-haiku-5-5";
let owner: Credentials;
let clientId = 0;
let otherId = 0;
let before: number | null = null;
let claude: AnthropicMock;
let checkerDown = false;
const drafts: Record<"flagged" | "pending" | "edited" | "passed", SeededDraft> = {} as never;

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
    const runId = seedReviewRun(clientId, ownerEmail);
    drafts.flagged = seedReviewDraft(clientId, runId, ownerEmail, "Kestrel Air", "Rafael", "unsupported");
    drafts.pending = seedReviewDraft(clientId, runId, ownerEmail, "Heronview Heating", "Lena", "unavailable");
    drafts.edited = seedReviewDraft(clientId, runId, ownerEmail, "Coral Key Air", "Omar", "supported", ownerEmail);
    drafts.passed = seedReviewDraft(clientId, runId, ownerEmail, "Marlowe Cooling", "Ivy", "supported");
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
    await restorePlatformOwner(before, ownerEmail);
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
    await expect(list.getByRole("heading", { level: 3 })).toHaveText(["Kestrel Air", "Heronview Heating", "Coral Key Air"]); // Marlowe's waits in Leads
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
    await expect(list.getByRole("heading", { level: 3 })).toHaveText(["Kestrel Air", "Heronview Heating"]);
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
    await page.getByLabel("Bind another fact to sentence 4").selectOption({ label: "Fact 1: We did not find a way to book online on the pages we read." });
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
    await expect(page.getByLabel("Bind another fact to sentence 2").getByRole("option", { name: /Checked the site again at 8:30 am/ })).toHaveCount(1);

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

  test("a LinkedIn note: built and checked, copied, marked sent, its reply logged", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`${review()}/note/${drafts.passed.leadId}`);
    await hydrated(page);
    await expect(page.getByRole("heading", { name: "LinkedIn note to Marlowe Cooling", level: 1 })).toBeVisible();
    await page.getByRole("button", { name: "Add a fact sentence" }).click();
    const sentences = page.getByRole("list", { name: "Sentences of the note" });
    const last = await sentences.getByRole("listitem", { name: /^Sentence \d+:/ }).count();
    await page.getByLabel(`Words of sentence ${last}`).fill("Your site has no way to book online.");
    await page.getByLabel(`Bind another fact to sentence ${last}`).selectOption({ label: "Fact 1: We did not find a way to book online on the pages we read." });
    await page.getByLabel("Their LinkedIn profile link").fill("https://www.linkedin.com/in/ivy-marlowe");
    await expect(page.getByText("Rules check: passed")).toBeVisible();
    await page.getByRole("button", { name: "Save note" }).click();
    await expect(page.getByText("Note saved.")).toBeVisible();
    const task = page.getByRole("list", { name: "LinkedIn notes" }).getByRole("listitem");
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

  test("another account has no To review", async ({ page }) => {
    await loginWithMfa(page, owner);
    const response = await page.goto(`/clients/${otherId}/prospecting/review`);
    expect(response?.status()).toBe(404);
    expect((await page.goto(`/clients/${otherId}/prospecting/review/${drafts.pending.checkId}`))?.status()).toBe(404);
  });
});
