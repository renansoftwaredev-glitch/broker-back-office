import { expect, type Locator, type Page, test } from "@playwright/test";
import { type AnthropicMock, startAnthropicMock } from "../integration/mocks/anthropic";
import { type MockAccount, startTwilioMock, type TwilioMock } from "../integration/mocks/twilio";
import { ANTHROPIC_MOCK_PORT, TWILIO_MOCK_PORT } from "./app-url";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa, PAGE_LOAD_MS } from "./helpers";
import {
  callsOfContact, contactEmailOf, createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, endCallsOf, enrollTotp, erasureRows, firstEmailsOf, leadFactsOf,
  makePlatformOwner, prospectingLeads, putOnPlan, removePlaceRecords, restorePlatformOwner, seedCallingClient, seedFindingLeads, seedFlaggedLead, seedPlaceRecords,
  seedEndedLead, seedProspectingAccount, seedSentEmail, seedUnwrittenLead, seenReasons, setCallMode, setContactZone,
} from "./users";

// The prospecting screens (Task R6a-7; lead engine spec rev 8 "Screens", Screen decisions 1, 4, 5, 11, 13, 14; EN428 C3, C14; EN434 M1;
// Ruling EN458; the mocks design/mocks/r6/new-run.html, leads.html and lead-drawer.html), in this spec's own ai-agency account made
// Trifecta's own (the platform setting names its agency for this file). A run made through the six steps of New run; its preview runs the free
// steps on the area's open map data and writes nothing; a Texas county is refused in words. The run's leads its pipeline left being checked
// (seeded: the pull itself needs real websites and a weekday morning, which the integration tests cover) reach Ready with the kick after
// Start, each with its contact and its first email, written and checked on the Claude stand-in (ANTHROPIC_MOCK_PORT). Approve exists only on
// an opened email: 3 opened, "Approve all shown" approves exactly those 3. Skip asks a reason and writes the business's seen keys; Check
// these keeps a lead with the licence a person checked; the lead drawer's Test call starts a test call (the Twilio mock) and, with its
// outcome, shows the 48-hour call-back watch; Erase removes the lead, and the contact and company it made (asked by default), with an audit
// row, and says what stayed and why. A lead whose first email could not be written says so. axe and no sideways scroll at 1440 and 390;
// Leads by keyboard only. Another account has no Prospecting at all.
const ownerEmail = "e2e-prospecting-owner@example.com";
const OWN = "E2E Prospecting Trifecta";
const OTHER = "E2E Prospecting Client";
const RUN = "E2E Glades HVAC";
const AREA = "glades-county-fl";
const TAG = "e2e-r6a7";
const READY = ["Sawgrass Cooling", "Okeechobee Air", "Moore Haven Heating", "Lakeport Comfort"];
const FLAGGED = "Clewiston AC Repair Pros";
const CELL = "+13125550188";
const NUMBER = "+13125550177";
const CHECKER = "claude-haiku-5-5";
let owner: Credentials;
let clientId = 0;
let otherId = 0;
let runId = 0;
let before: number | null | undefined; // C506: undefined until makePlatformOwner has run; then the owner it replaced (null: none)
let claude: AnthropicMock;
let twilio: TwilioMock;
let account: MockAccount;

const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/r6a-7"; // the ledger's design record: never staged
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `${SHOTS}/${name}-${page.viewportSize()!.width}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
const noSidewaysScroll = (page: Page) =>
  expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), { message: "the page does not scroll sideways at 390 px" }).toBe(true);
// axe and a screenshot at 1440, then the same at 390 with nothing scrolling sideways, then back to 1440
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
const leadsPage = (tab = "ready") => `/clients/${clientId}/prospecting/runs/${runId}/leads?tab=${tab}`;
const card = (page: Page, name: string): Locator => page.getByRole("list", { name: "Ready to approve" }).getByRole("listitem").filter({ has: page.getByRole("heading", { name }) });
// where it is afternoon now, so a test call is inside 8 a.m. to 9 p.m. where the business is (OB023)
const afternoon = () => {
  const zones = ["Pacific/Honolulu", "America/Los_Angeles", "America/Chicago", "America/New_York", "America/Sao_Paulo", "Europe/London", "Europe/Moscow", "Asia/Kolkata", "Asia/Shanghai", "Australia/Sydney", "Pacific/Auckland"];
  const hour = (timeZone: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(new Date()));
  return zones.find((z) => hour(z) >= 12 && hour(z) <= 17)!;
};

test.describe.serial("Prospecting", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(OWN);
    await deleteClientsNamed(OTHER);
    removePlaceRecords(TAG);
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, OWN, "ai-agency");
    await putOnPlan(clientId, { internal: true });
    before = await makePlatformOwner(clientId);
    otherId = await createPackClient(owner, OTHER, "ai-agency"); // an ai-agency account that is not Trifecta's own
    await seedProspectingAccount(clientId, ownerEmail);
    // the area's open map data for the preview: two with no website, one closed, one chain
    seedPlaceRecords(AREA, TAG, [
      { name: "Palmdale Air", phone: "+18635551001" },
      { name: "Lakeport Plumbing and Air", phone: "+18635551002" },
      { name: "Old Fort Cooling", phone: "+18635551003", website: "https://old-fort-cooling.example", closed: true },
      { name: "Comfort Chain of Glades", phone: "+18635551004", website: "https://chain-glades.example", brand: "Comfort Chain" },
    ]);
    // the first emails: a clean draft bound to the lead's finding; the Fact check supports it
    claude = await startAnthropicMock({ port: ANTHROPIC_MOCK_PORT });
    claude.reply = (raw) => {
      const body = raw as unknown as { model: string; messages: { content: string }[] };
      type Filled = { id: string; slots: { name: string; value: string }[] };
      const input = JSON.parse(body.messages[0]!.content.replace(/^<input>\n/, "").replace(/\n<\/input>$/, "")) as
        { items?: { item: number }[]; facts?: { id: string }[]; phrases?: Filled[]; subjects?: Filled[] };
      const filled = (list: Filled[] | undefined, id: string) => {
        const found = list?.find((p) => p.id === id);
        return found ? { phrase: found.id, slots: found.slots } : null;
      };
      const answer = body.model === CHECKER
        ? input.items ? { verdicts: input.items.map((i) => ({ item: i.item, verdict: "supported", reason: "Its fact says this." })) } : { verdict: "supported", reason: "Every claim is in the facts." }
        : {
            subject: filled(input.subjects, "subject_site"),
            sentences: [
              filled(input.phrases, "greet_team"),
              filled(input.phrases, "intro"),
              { text: "Your site has no way to book online.", facts: [input.facts?.find((f) => f.id.startsWith("finding:"))?.id] },
              filled(input.phrases, "close_reply"),
            ].filter(Boolean),
          };
      return { status: 200, body: { id: "msg_e2e", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: JSON.stringify(answer) }],
        stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1_500, output_tokens: 200 } } };
    };
    // test calls: the account's Twilio number and the owner's cell
    twilio = await startTwilioMock({ port: TWILIO_MOCK_PORT });
    account = twilio.addAccount();
    twilio.addNumber(account, NUMBER);
    await seedCallingClient(clientId, account, NUMBER);
    await setCallMode(ownerEmail, "phone", CELL);
  });
  test.afterAll(async () => {
    if (before !== undefined) await restorePlatformOwner(before, ownerEmail); // C506: a beforeAll that failed earlier changed no owner
    removePlaceRecords(TAG);
    await deleteClientsNamed(OWN);
    await deleteClientsNamed(OTHER);
    await deleteUserByEmail(ownerEmail);
    await claude?.close();
    await twilio?.close();
  });

  test("New run in six steps: a Texas county is refused in words, the preview runs the free steps and writes nothing, then Start", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/prospecting`);
    await hydrated(page);
    await expect(page.getByRole("heading", { name: "Prospecting", level: 1 })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Prospecting" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByText("No runs yet")).toBeVisible();
    await bothWidths(page, "prospecting-home", async () => expect(page.getByRole("heading", { name: "Prospecting", level: 1 })).toBeVisible());
    await page.getByRole("link", { name: "New run" }).first().click();

    // 1. kind
    await expect(page.getByRole("heading", { name: "New run", level: 1 })).toBeVisible();
    await page.getByRole("radio", { name: /^Prospecting/ }).check();
    await page.getByRole("button", { name: "Next: Trades and area" }).click();
    // 2. trades, area and schedule: Next asks for what is missing
    await page.getByRole("button", { name: "Next: Sources" }).click();
    const fix = page.getByRole("alert").filter({ hasText: "things to fix" });
    await expect(fix).toContainText("Name the run");
    await expect(fix).toContainText("Pick at least one trade");
    await expect(fix).toContainText("Add at least one area");
    await page.getByLabel("Name").fill(RUN);
    await page.getByRole("checkbox", { name: "HVAC" }).check();
    const areas = page.getByLabel("Add an area");
    await expect(areas.getByRole("option", { name: "Harris County, TX: Unavailable, Texas needs registration first" })).toBeDisabled();
    await areas.selectOption({ label: "Glades County, FL" });
    await page.getByRole("button", { name: "Add area" }).click();
    await expect(page.getByRole("list", { name: "Areas, in the order to work through" }).getByRole("listitem")).toHaveText([/Glades County, FL/]);
    await page.getByRole("button", { name: "Next: Sources" }).click();
    // 3. sources: open map data and the licence records; paid contact data is not on
    await expect(page.getByRole("checkbox", { name: /^Open map data/ })).toBeChecked();
    await expect(page.getByRole("checkbox", { name: /^State licence records/ })).toBeChecked();
    await expect(page.getByText("Paid contact data is not turned on.")).toBeVisible();
    await page.getByRole("button", { name: "Next: Evidence and target" }).click();
    // 4. evidence and target
    await expect(page.getByRole("radio", { name: /^Strength 3 and up/ })).toBeChecked();
    await page.getByLabel("Finished leads a week").fill("20");
    await page.getByRole("button", { name: "Next: Sending and caps" }).click();
    // 5. sending and caps
    await expect(page.getByRole("radio", { name: /^By hand/ })).toBeChecked();
    await page.getByRole("button", { name: "Next: Preview" }).click();
    // 6. the preview: the free steps on the area's businesses; nothing written
    await page.getByRole("button", { name: "Preview today's finding" }).click();
    const preview = page.getByRole("region", { name: "Preview today's finding" });
    await expect(preview).toContainText("Free steps ran on 4 of today's businesses.", { timeout: PAGE_LOAD_MS });
    await expect(preview).toContainText("Nothing paid ran, nothing was written or sent, and no one was contacted.");
    await expect(preview.getByRole("listitem").filter({ hasText: "No website of its own" })).toContainText("2");
    await expect(preview.getByRole("listitem").filter({ hasText: "Closed" })).toContainText("1");
    await expect(preview.getByRole("listitem").filter({ hasText: "Chain or national brand" })).toContainText("1");
    await expect(preview).toContainText("Paid contact data is not turned on.");
    runId = Number(new URL(page.url()).searchParams.get("run"));
    expect(runId).toBeGreaterThan(0);
    expect(await prospectingLeads(runId)).toEqual([]);
    await bothWidths(page, "new-run-preview", async () => expect(preview).toBeVisible());

    // the pipeline left four leads being checked (the kick after Start settles them); Start: the run's page, Running
    await seedFindingLeads(clientId, runId, READY);
    await page.getByRole("button", { name: "Start run" }).click();
    await expect(page.getByRole("heading", { name: RUN, level: 1 })).toBeVisible({ timeout: PAGE_LOAD_MS });
    await expect(page.getByText("Running", { exact: true })).toBeVisible();
    await bothWidths(page, "run", async () => expect(page.getByRole("heading", { name: RUN, level: 1 })).toBeVisible());
  });

  test("the kick after Start puts each lead in Ready with its first email; Approve only on an opened email; Approve all shown approves exactly 3", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await expect.poll(async () => (await firstEmailsOf(runId)).filter((e) => e.passed).length, { timeout: 60_000 }).toBe(4);
    expect((await prospectingLeads(runId)).map((l) => [l.state, l.contact_id !== null])).toEqual(READY.map(() => ["ready", true]));
    await page.goto(leadsPage());
    await hydrated(page);
    await expect(page.getByRole("heading", { name: "Leads", level: 1 })).toBeVisible();
    for (const name of READY) await expect(card(page, name)).toBeVisible();
    // collapsed: no Approve anywhere until an email is opened
    await expect(page.getByRole("list", { name: "Ready to approve" }).getByRole("button", { name: /^Approve/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Approve all shown/ })).toBeDisabled();
    for (const name of READY.slice(0, 3)) {
      await card(page, name).getByRole("button", { name: "Read email" }).click();
      await expect(card(page, name).getByText("Rules check passed")).toBeVisible();
      await expect(card(page, name).getByRole("button", { name: "Approve" })).toBeVisible();
    }
    await expect(card(page, READY[3]!).getByRole("button", { name: "Approve" })).toHaveCount(0);
    await bothWidths(page, "leads-ready", async () => expect(card(page, READY[0]!)).toBeVisible());
    await page.getByRole("button", { name: "Approve all shown (3)" }).click();
    const confirm = page.getByRole("dialog", { name: "Approve 3 emails?" });
    await expect(confirm.getByRole("listitem")).toHaveText(READY.slice(0, 3));
    await confirm.getByRole("button", { name: "Approve 3" }).click();
    await expect(page.getByRole("status").filter({ hasText: "3 emails approved." })).toBeVisible({ timeout: PAGE_LOAD_MS });
    const emails = await firstEmailsOf(runId);
    expect(emails.map((e) => e.approved_at !== null)).toEqual([true, true, true, false]);
    expect((await prospectingLeads(runId)).map((l) => l.state)).toEqual(["approved", "approved", "approved", "ready"]);
    // R6c-4 (the merge's C232): while the leads' address source is stopped, each says so on the Ready list, among the approved and in its drawer
    localQuery(`insert into public.outreach_source_stops (client_id, address_source, reason) values (${clientId}, 'unknown', 'bounces') returning id`);
    await page.reload();
    await hydrated(page);
    await expect(card(page, READY[3]!)).toContainText("Its address source is stopped: its first email waits until the stop is lifted on Sending today.");
    await expect(page.getByRole("list", { name: "Approved, waiting to go" })).toContainText("Its address source is stopped: it waits until the stop is lifted on Sending today.");
    await page.getByRole("list", { name: "Approved, waiting to go" }).getByRole("link", { name: `Open the lead: ${READY[0]}` }).click();
    await expect(page.getByText("Its address source is stopped", { exact: true })).toBeVisible({ timeout: PAGE_LOAD_MS });
    localQuery(`delete from public.outreach_source_stops where client_id = ${clientId} returning id`);
  });

  test("Leads by keyboard only: open an email, close the skip question with Escape, then Skip with a reason; its business is seen", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(leadsPage());
    await hydrated(page);
    const last = card(page, READY[3]!);
    // Tab to the lead's Read email and open it with the keyboard
    const read = last.getByRole("button", { name: "Read email" });
    for (let i = 0; i < 80 && !(await read.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
    await expect(read).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(last.getByRole("button", { name: "Hide email" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(last.getByRole("button", { name: "Approve" })).toBeFocused();
    await page.keyboard.press("Tab");
    const skip = last.getByRole("button", { name: "Skip" });
    await expect(skip).toBeFocused();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: `Skip ${READY[3]}?` });
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(skip).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(dialog.getByRole("radio", { name: "Not our kind of business" })).toBeFocused();
    await page.keyboard.press("ArrowDown"); // Wrong or lead-gen site
    await page.keyboard.press("ArrowDown"); // Address looks wrong
    await page.keyboard.press("ArrowDown"); // Weak finding
    await expect(dialog.getByRole("radio", { name: "Weak finding" })).toBeChecked();
    await dialog.getByRole("button", { name: "Skip" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("status").filter({ hasText: `${READY[3]} skipped.` })).toBeVisible({ timeout: PAGE_LOAD_MS });
    await expect(card(page, READY[3]!)).toHaveCount(0);
    const skipped = (await prospectingLeads(runId)).find((l) => l.name === READY[3])!;
    expect(skipped.state).toBe("skipped");
    // its keys in the seen ledger, with the person's reason: the pull never finds it again for 12 months (fix round 1, EN462, R12: that
    // the pull skips a seen business is outbound_pipeline's pgTAP #62-65; a pull here needs a weekday morning)
    expect(new Set(await seenReasons(skipped.id))).toEqual(new Set(["weak_finding"]));
  });

  test("Check these: I checked the licence, keep records the licence the person typed", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const flagged = await seedFlaggedLead(clientId, runId, FLAGGED);
    await loginWithMfa(page, owner);
    await page.goto(leadsPage("check"));
    await hydrated(page);
    const item = page.getByRole("list", { name: "Check these" }).getByRole("listitem").filter({ has: page.getByRole("heading", { name: FLAGGED }) });
    await expect(item).toContainText("It looks like a lead-generation site");
    await expect(item.getByRole("button", { name: "Keep" })).toBeVisible();
    await bothWidths(page, "check-these", async () => expect(item).toBeVisible());
    await item.getByRole("button", { name: "I checked the licence" }).click();
    await item.getByLabel("Licence board").fill("Florida DBPR");
    await item.getByLabel("Licence number").fill("CAC1820417");
    await item.getByRole("button", { name: "I checked the licence, keep" }).click();
    await expect(page.getByRole("status").filter({ hasText: `${FLAGGED} kept.` })).toBeVisible({ timeout: PAGE_LOAD_MS });
    await expect(page.getByRole("list", { name: "Check these" })).toHaveCount(0);
    expect((await prospectingLeads(runId)).find((l) => l.id === flagged)!.state).toBe("kept");
    const licence = (await leadFactsOf(flagged)).find((f) => f.kind === "licence");
    expect(licence).toMatchObject({ source_kind: "person", value: { board: "Florida DBPR", number: "CAC1820417" } });

    // R6c-3 (EN460 I3, Ruling EN461): a released lead whose run ended before its email went reads "Ended:" with its reason in words
    await seedEndedLead(clientId, runId, "Muse Valley Air", "outreach_blocked");
    await page.goto(leadsPage());
    await hydrated(page);
    await expect(page.getByRole("list", { name: "Ended before its email went" }).getByRole("listitem").filter({ hasText: "Muse Valley Air" }))
      .toContainText("Ended: its address or its domain asked not to get prospecting email");
    // fix round 1 (EN462, R1): a Ready lead whose 2 model calls gave nothing usable says it could not be written, never "being written"
    await seedUnwrittenLead(clientId, runId, "Buckhead Ridge Air");
    await page.reload();
    await hydrated(page);
    await expect(card(page, "Buckhead Ridge Air")).toContainText("We could not write this email.");
    await expect(card(page, "Buckhead Ridge Air")).not.toContainText("being written");
  });

  test("the lead drawer: facts with their sources, Test call starts a test call, and its outcome starts the call-back watch", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const lead = (await prospectingLeads(runId)).find((l) => l.name === READY[0])!;
    await setContactZone(lead.contact_id!, afternoon());
    await loginWithMfa(page, owner);
    await page.goto(leadsPage());
    await hydrated(page);
    // approved, it waits under "Approved, waiting to go"
    await page.getByRole("list", { name: "Approved, waiting to go" }).getByRole("link", { name: `Open the lead: ${READY[0]}` }).click();
    const drawer = page.getByRole("region", { name: "Lead details" });
    await expect(drawer.getByRole("heading", { name: READY[0], level: 2 })).toBeVisible();
    const facts = drawer.getByRole("list", { name: "Facts, with where each came from" });
    await expect(facts).toContainText("Open map data");
    await expect(facts).toContainText("Data from Meta, Microsoft");
    await expect(facts).toContainText("Light site check");
    await expect(drawer).toContainText("Strength 3");
    await bothWidths(page, "lead-drawer", async () => expect(drawer).toBeVisible());

    await drawer.getByRole("button", { name: "Test call (863) 555-2000" }).click();
    await expect.poll(async () => (await callsOfContact(lead.contact_id!)).map((c) => c.purpose), { timeout: PAGE_LOAD_MS }).toEqual(["test"]);
    await endCallsOf(ownerEmail);
    await page.reload();
    await hydrated(page);
    await drawer.getByRole("group", { name: "Outcome of this call" }).getByRole("button", { name: "No answer" }).click();
    await expect(drawer.getByRole("status").filter({ hasText: "Outcome saved" })).toBeVisible({ timeout: PAGE_LOAD_MS });
    await page.reload();
    await hydrated(page);
    await expect(drawer.getByText("Watching for a call back")).toBeVisible();
    await expect(drawer).toContainText(/4[78] h \d+ min left/);
  });

  test("Erase asks first, removes the contact and company the lead made unless told not to, says what stayed, and is recorded with no address", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const lead = (await prospectingLeads(runId)).find((l) => l.name === READY[2])!;
    const address = (await contactEmailOf(lead.contact_id!))!;
    await loginWithMfa(page, owner);
    await page.goto(`${leadsPage()}&lead=${lead.id}`);
    await hydrated(page);
    const drawer = page.getByRole("region", { name: "Lead details" });
    await drawer.getByRole("button", { name: "Erase" }).click();
    const dialog = page.getByRole("dialog", { name: `Erase ${READY[2]}?` });
    await expect(dialog.getByRole("button", { name: "Erase" })).toBeDisabled();
    // fix round 1 (EN462): the box starts ticked (Q4); unticked, the dialog says the contact stays (R2)
    const remove = dialog.getByRole("checkbox", { name: "Also remove the contact and the company this lead made" });
    await expect(remove).toBeChecked();
    await expect(dialog).not.toContainText("stays in Contacts");
    await remove.uncheck();
    await expect(dialog).toContainText(`Unticked, the contact ${address} stays in Contacts, and so does the company.`);
    await remove.check();
    await dialog.getByRole("checkbox", { name: "I understand this can't be undone" }).check();
    await dialog.getByRole("button", { name: "Erase" }).click();
    const done = page.getByRole("status").filter({ hasText: "The lead was erased." });
    await expect(done).toBeVisible({ timeout: PAGE_LOAD_MS });
    await expect(done).toContainText("Its contact was removed from Contacts.");
    await expect(done).toContainText("Its company was removed from Companies.");
    expect((await prospectingLeads(runId)).map((l) => l.name)).not.toContain(READY[2]);
    const [row] = erasureRows(lead.id);
    expect(row!.after).toEqual({ contact_removed: true, company_removed: true, contact_kept: null, company_kept: null });
    expect(JSON.stringify(row)).not.toContain("@");

    // a lead whose contact was sent an email: asked to go, the contact stays, and the page says why (R2)
    const emailed = (await prospectingLeads(runId)).find((l) => l.name === READY[1])!;
    await seedSentEmail(clientId, emailed.contact_id!);
    await page.goto(`${leadsPage()}&lead=${emailed.id}`);
    await hydrated(page);
    await drawer.getByRole("button", { name: "Erase" }).click();
    const second = page.getByRole("dialog", { name: `Erase ${READY[1]}?` });
    await second.getByRole("checkbox", { name: "I understand this can't be undone" }).check();
    await second.getByRole("button", { name: "Erase" }).click();
    const kept = page.getByRole("status").filter({ hasText: "The lead was erased." });
    await expect(kept).toContainText("Its contact stays in Contacts: a message was sent to it or came from it, and send records are kept for the sending limits.",
      { timeout: PAGE_LOAD_MS });
    await expect(kept).toContainText("Its company stays in Companies: a contact still belongs to it.");
    expect(await contactEmailOf(emailed.contact_id!)).not.toBeNull();
  });

  test("Settings → Data sources names the sources, the company facts and the credits; another account has no Prospecting", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/settings/data-sources`);
    await hydrated(page);
    await expect(page.getByRole("heading", { name: "Data sources", level: 2 })).toBeVisible();
    await expect(page.getByText("Overture Maps Foundation")).toBeVisible();
    await expect(page.getByText("Florida Department of Business and Professional Regulation")).toBeVisible();
    await expect(page.getByRole("table", { name: "Company facts" })).toContainText("Trifecta");
    await bothWidths(page, "data-sources", async () => expect(page.getByRole("heading", { name: "Data sources", level: 2 })).toBeVisible());

    for (const path of ["prospecting", "prospecting/new", `prospecting/runs/${runId}`, "settings/data-sources"]) {
      const response = await page.goto(`/clients/${otherId}/${path}`);
      expect(response?.status(), path).toBe(404);
    }
    await page.goto(`/clients/${otherId}`);
    await hydrated(page);
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Prospecting" })).toHaveCount(0);
  });
});
