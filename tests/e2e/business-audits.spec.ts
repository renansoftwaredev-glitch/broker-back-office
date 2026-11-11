import { expect, type Page, test } from "@playwright/test";
import { claimProblems } from "@/lib/funding/claims";
import { type AnthropicMock, startAnthropicMock } from "../integration/mocks/anthropic";
import { MARKER, type PlacesMock, startPlacesMock } from "../integration/mocks/places";
import { type SiteMock, startSiteMock } from "../integration/mocks/site";
import { ANTHROPIC_MOCK_PORT, AUDIT_SITE_MOCK_PORT, PLACES_MOCK_PORT } from "./app-url";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa, menuAction, PAGE_LOAD_MS } from "./helpers";
import { createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp, putOnPlan } from "./users";

// The audit screens (Audit Task 8). This spec's own owner, a staff member assigned to the agency's own ai-agency account and one assigned to
// nothing join the suite's single agency. The audit's site is the site mock (tests/integration/mocks/site.ts, AUDIT_SITE_MOCK_PORT; the app
// was started with AUDIT_SITE_BASE_URL pointing at it and no Google key, playwright.config.ts): the owner starts an audit from a website,
// the kick after the start and the worker route fill the checks and findings, a finding is dismissed with its reason, staff assigned see
// the audit while staff not assigned get a 404, an opted-out site is refused, the owner deletes the audit, and New audit from a deal names
// the deal and fills in its business's website.
// Batch C (Tasks 9, 10, 11, 13): from a deal, the place step finds the business on Google (the Places mock, PLACES_MOCK_PORT) and keeps only its
// id; the live Google panel reads on a click only; the answer sample runs on the Claude stand-in (ANTHROPIC_MOCK_PORT); staff log a missed
// call with a screenshot and a reviews check; the owner reviews, shows an assumption gain and freezes; the printed report is one Letter page
// with no AI or tool word and Google's attribution; the deal page shows the Audit section.
const ownerEmail = "e2e-audits-owner@example.com";
const staffEmail = "e2e-audits-staff@example.com";
const otherEmail = "e2e-audits-other@example.com";
const CLIENT = "E2E Audit Agency";
const SITE = "https://lumen-e2e.example/";
const OPTED_OUT = "optedout-e2e.example";
const BOOKING = "We did not find a way to book online on the 1 page we read";
let owner: Credentials;
let staff: Credentials;
let other: Credentials;
let clientId = 0;
let site: SiteMock;
let places: PlacesMock;
let claude: AnthropicMock;
let auditPath = "";
const GLOW = "https://glow-e2e.example/";
const GLOW_BOOKING = "We did not find a way to book online on the 1 page we read";
let glowPath = "";
let glowDeal = 0;
// a 1 x 1 PNG, a person's screenshot of their phone's call log
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}

async function member(email: string, options: Parameters<typeof createMember>[1]): Promise<Credentials> {
  const made = await createMember(email, options);
  return { email, password: made.password, totpSecret: await enrollTotp(email, made.password) };
}

test.describe.serial("audits", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    localQuery(`delete from public.business_audit_optouts where domain = '${OPTED_OUT}' returning id`);
    owner = await member(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "ai-agency");
    await putOnPlan(clientId, { internal: true }); // the agency's own account (refresh G7)
    staff = await member(staffEmail, { role: "staff", clientIds: [clientId] });
    other = await member(otherEmail, { role: "staff", clientIds: [] });
    site = await startSiteMock({ port: AUDIT_SITE_MOCK_PORT });
    const text = "Lumen Aesthetics cares for every client with skill. Our nurses and aestheticians welcome you to our Austin studio every day of the week.";
    site.pages.set(`${SITE}robots.txt`, { status: 200, headers: { "content-type": "text/plain" }, body: "User-agent: *\nAllow: /\n" });
    site.html(SITE, `<html><head><title>Lumen Aesthetics</title><meta name="description" content="Med spa in Austin"></head><body><h1>Lumen</h1><p>${text}</p><p>Call 512-555-0100</p></body></html>`);
    site.pages.set("http://lumen-e2e.example/robots.txt", { status: 301, headers: { location: `${SITE}robots.txt` } });
    site.pages.set("http://lumen-e2e.example/", { status: 301, headers: { location: SITE } });
    site.pages.set(`${GLOW}robots.txt`, { status: 200, headers: { "content-type": "text/plain" }, body: "User-agent: *\nAllow: /\n" });
    // fix round 1, M11: a priced tool's script (HubSpot's), so the save table has a row on the printed report and at 390 px
    site.html(GLOW, `<html><head><title>Glow Med Spa</title><script src="https://js.hs-scripts.com/123.js"></script></head><body><h1>Glow Med Spa</h1><p>${text}</p><p><a href="tel:+15125550100">512-555-0100</a></p></body></html>`);
    site.pages.set("http://glow-e2e.example/", { status: 301, headers: { location: GLOW } });
    places = await startPlacesMock({ port: PLACES_MOCK_PORT });
    claude = await startAnthropicMock({ port: ANTHROPIC_MOCK_PORT });
    // the answer sample: an answer that names other spas, with a cited page and two searches
    claude.reply = (body) => ({ status: 200, body: {
      id: "msg_e2e", type: "message", role: "assistant", model: body.model, stop_reason: "end_turn", stop_sequence: null,
      usage: { input_tokens: 900, output_tokens: 60, server_tool_use: { web_search_requests: 2, web_fetch_requests: 0 } },
      content: [{ type: "text", text: "Radiance Clinic offers this.", citations: [{ type: "web_search_result_location", url: "https://directory-e2e.example/spas", title: "Spas", cited_text: "Radiance", encrypted_index: "x" }] }],
    } });
  });
  test.afterAll(async () => {
    localQuery(`delete from public.business_audit_optouts where domain = '${OPTED_OUT}' returning id`);
    await deleteClientsNamed(CLIENT);
    for (const email of [otherEmail, staffEmail, ownerEmail]) await deleteUserByEmail(email);
    await site?.close();
    await places?.close();
    await claude?.close();
  });

  test("the owner starts an audit from a website; the worker fills the checks and the findings, each with its proof", async ({ page, request }) => {
    test.setTimeout(120_000);
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/business-audits`);
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Audits" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByText("No audits yet")).toBeVisible();
    await axe(page);
    await page.getByRole("link", { name: "New audit" }).click();
    await expect(page).toHaveURL(/\/business-audits\/new$/);
    await hydrated(page);
    await axe(page);
    // a bad address is refused in words, before anything starts
    await page.getByLabel("Website (required)").fill("ftp://lumen-e2e.example");
    await page.getByRole("button", { name: "Start audit" }).click();
    await expect(page.getByText("Enter the website address, like https://example.com")).toBeVisible();
    await page.getByLabel("Website (required)").fill("lumen-e2e.example");
    await page.getByLabel("Business name").fill("Lumen Aesthetics");
    await page.getByLabel("Industry").selectOption({ label: "Med spa" });
    await page.getByRole("button", { name: "Start audit" }).click();
    await expect(page).toHaveURL(/\/business-audits\/\d+$/, { timeout: 20_000 });
    auditPath = new URL(page.url()).pathname;
    await hydrated(page);
    await expect(page.getByRole("heading", { level: 1, name: "Lumen Aesthetics" })).toBeVisible();

    // the cron's call: the worker runs what the kick after the start left (no Google key here, so the speed test is skipped as not set up)
    const checks = page.getByRole("region", { name: "Checks" });
    await expect(async () => {
      const worker = await request.post("/api/audit-worker", { headers: { Authorization: `Bearer ${process.env.WORKER_SECRET}` } });
      expect(worker.status()).toBe(200);
      await page.reload();
      await expect(checks.getByRole("listitem").filter({ hasText: "Site speed and mobile" })).toContainText("Skipped", { timeout: 1_000 });
      await expect(checks.getByRole("listitem").filter({ hasText: "Online booking and after-hours" })).toContainText("Done", { timeout: 1_000 });
    }).toPass({ timeout: 60_000, intervals: [1_000, 2_000, 3_000] });
    await hydrated(page);
    for (const [name, words] of [["Search basics", "Done"], ["Tools on the site", "Done"], ["Industry checks", "Done"], ["Test call and text", "Waiting on a person"], ["Reviews", "No Google listing was chosen"]]) {
      await expect(checks.getByRole("listitem").filter({ hasText: name! }), name).toContainText(words!);
    }
    await expect(checks.getByRole("listitem").filter({ hasText: "Site speed and mobile" })).toContainText("Not set up yet");
    await expect(page.getByRole("status").filter({ hasText: "Every automated check has finished" })).toBeVisible();
    // the gap is in its part, with the pages it was judged on as its proof
    const booking = page.getByRole("region", { name: "Online booking and after-hours" }).getByRole("article").filter({ hasText: BOOKING });
    await booking.getByText("Proof").click();
    await expect(booking.getByText(/^Pages read /)).toBeVisible();
    await expect(booking.getByRole("listitem")).toHaveText(["lumen-e2e.example"]);
    await expect(page.getByRole("region", { name: "Prices, financing and memberships" })).toContainText("We did not find a financing option");
    await axe(page);
  });

  test("a dismissed finding needs a reason, leaves the list and can be opened again", async ({ page }) => {
    test.setTimeout(60_000); // C380: a sign-in and three waits on the server, each a page load's time; 25 s to over 30 s at 3x CPU load
    await loginWithMfa(page, owner);
    await open(page, auditPath);
    const found = page.getByRole("region", { name: "What we found" });
    await found.getByRole("button", { name: `Dismiss: ${BOOKING}` }).click();
    await expect(page.getByLabel("Why is this wrong?")).toBeFocused();
    // C380: the reason's error waits on a server action; the dismissed list and the reopened finding on a server action and then the whole
    // audit page read again (router.refresh): a page's data after a click, which under load in `next dev` went past the 5 s a UI change gets.
    await found.getByRole("button", { name: "Dismiss", exact: true }).click();
    await expect(found.getByText("Say why, in 3 to 300 characters")).toBeVisible({ timeout: PAGE_LOAD_MS });
    await page.getByLabel("Why is this wrong?").fill("The booking page is linked in the footer");
    await found.getByRole("button", { name: "Dismiss", exact: true }).click();
    await expect(found.getByText("Dismissed (1)")).toBeVisible({ timeout: PAGE_LOAD_MS });
    await expect(page.getByRole("region", { name: "Online booking and after-hours" }).getByText(BOOKING)).toHaveCount(0);
    await found.getByText("Dismissed (1)").click();
    await expect(found).toContainText("Why: The booking page is linked in the footer");
    await axe(page);
    await found.getByRole("button", { name: `Open again: ${BOOKING}` }).click();
    await expect(page.getByRole("region", { name: "Online booking and after-hours" }).getByText(BOOKING)).toBeVisible({ timeout: PAGE_LOAD_MS });
    await expect(found.getByText(/Dismissed \(/)).toHaveCount(0);
  });

  test("staff assigned to the agency's own account see the audit; staff not assigned get a 404 at the audits page", async ({ page }) => {
    await loginWithMfa(page, staff);
    await open(page, `/clients/${clientId}/business-audits`);
    await expect(page.getByRole("link", { name: "Lumen Aesthetics" })).toBeVisible();
    await page.getByRole("link", { name: "Lumen Aesthetics" }).click();
    await expect(page).toHaveURL(auditPath);
    await hydrated(page);
    await expect(page.getByRole("button", { name: "More actions for this audit" })).toHaveCount(0); // Delete is the owners' and admins'
    expect((await page.goto("/agency/site-optouts"))?.status()).toBe(404);

    await page.context().clearCookies();
    await loginWithMfa(page, other);
    const response = await page.goto(`/clients/${clientId}/business-audits`);
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1, name: "We could not find that page" })).toBeVisible();
  });

  test("the owner adds a site opt-out, and a new audit of that site (or one under it) is refused in words", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, "/agency/site-optouts");
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Site opt-outs" })).toHaveAttribute("aria-current", "page");
    await page.getByLabel("Site (required)").fill(`https://www.${OPTED_OUT}/contact`);
    await page.getByLabel("Why").fill("Asked by email");
    await page.getByRole("button", { name: "Add site" }).click();
    await expect(page.getByText("Added. No new audit reads that site or any site under it.")).toBeVisible();
    await expect(page.getByRole("rowheader", { name: OPTED_OUT })).toBeVisible();
    await axe(page);

    await open(page, `/clients/${clientId}/business-audits/new`);
    await page.getByLabel("Website (required)").fill(`shop.${OPTED_OUT}`);
    await page.getByLabel("Business name").fill("Quiet Spa");
    await page.getByRole("button", { name: "Start audit" }).click();
    await expect(page.getByText("This site asked not to be read.")).toBeVisible();

    await open(page, "/agency/site-optouts");
    await menuAction(page, `More actions for ${OPTED_OUT}`, "Remove from the list");
    await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
    await expect(page.getByText(`Removed ${OPTED_OUT}. Audits may read it again.`)).toBeVisible();
  });

  test("the owner deletes the audit, and the list is empty again", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, auditPath);
    await menuAction(page, "More actions for this audit", "Delete audit");
    // fix round 1, M9: the question says what goes now and what stays; Task 15: the nightly pass lists its files and the 03:00 UTC worker runs remove them
    await expect(page.getByRole("dialog")).toContainText(
      "Its checks, findings and proof go now, and any screenshot files it saved leave storage within two days. The company and its deal stay.",
    );
    await page.getByRole("dialog").getByRole("button", { name: "Delete audit" }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/business-audits$`));
    await expect(page.getByText("No audits yet")).toBeVisible();
  });

  // fix round 1, M6: New audit from a deal takes the deal's company (through the deal's company link) as the business, and its website
  test("New audit from a deal names the deal and its business, and fills in the business's website", async ({ page }) => {
    const [deal] = localQuery<{ id: number }>(`
      with p as (insert into public.pipelines (client_id, key, name) values (${clientId}, 'e2e-audit', 'E2E audit deals') returning id, client_id),
           s as (insert into public.pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'new', 'New' from p returning id, pipeline_id, client_id),
           co as (insert into public.companies (client_id, name, domain) values (${clientId}, 'Harbor Plumbing', 'harbor-e2e.example') returning id)
      insert into public.opportunities (client_id, pipeline_id, stage_id, company_id, name)
      select s.client_id, s.pipeline_id, s.id, co.id, 'Harbor deal' from s, co returning id`);
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/business-audits/new?deal=${deal!.id}`);
    await expect(page.getByText("For the deal Harbor deal, business Harbor Plumbing.")).toBeVisible();
    await expect(page.getByLabel("Website (required)")).toHaveValue("https://harbor-e2e.example");
    await expect(page.getByLabel("Business name")).toHaveCount(0); // the deal's company is the business
    await axe(page);
  });

  test("New audit from a deal finds the place on Google and keeps only its id; the live panel reads Google on a click only, with attribution", async ({ page, request }) => {
    test.setTimeout(150_000);
    const [deal] = localQuery<{ id: number }>(`
      with p as (insert into public.pipelines (client_id, key, name) values (${clientId}, 'e2e-audit-c', 'E2E audit C deals') returning id, client_id),
           s as (insert into public.pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'new', 'New' from p returning id, pipeline_id, client_id),
           co as (insert into public.companies (client_id, name, domain) values (${clientId}, 'Glow Med Spa', 'glow-e2e.example') returning id)
      insert into public.opportunities (client_id, pipeline_id, stage_id, company_id, name)
      select s.client_id, s.pipeline_id, s.id, co.id, 'Glow deal' from s, co returning id`);
    glowDeal = deal!.id;
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/business-audits/new?deal=${glowDeal}`);
    await page.getByLabel("City").fill("Austin, TX");
    await page.getByLabel("Industry").selectOption({ label: "Med spa" });
    await page.getByRole("button", { name: "Find on Google" }).click();
    await expect(page.getByText("Google listed 1 match. Choose the business's own listing.")).toBeVisible();
    await expect(page.getByText("Listings from Google Maps")).toBeVisible(); // Google's attribution where its data shows
    await axe(page);
    await page.getByRole("radio", { name: new RegExp(MARKER.name) }).check();
    await page.getByRole("button", { name: "Start audit" }).click();
    await expect(page).toHaveURL(/\/business-audits\/\d+$/, { timeout: 20_000 });
    glowPath = new URL(page.url()).pathname;
    const auditId = Number(glowPath.split("/").pop());
    // only the place's id is kept, with the city the person typed
    expect(localQuery<{ place_id: string; city: string }>(`select place_id, city from public.business_audits where id = ${auditId}`)).toEqual([{ place_id: "ChIJ_marker_1", city: "Austin, TX" }]);
    expect(places.requests.map((r) => r.path)).toEqual(["/v1/places:searchText"]);

    // the worker runs the rest; the answer sample asks the Claude stand-in (the city is set)
    const checks = page.getByRole("region", { name: "Checks" });
    await expect(async () => {
      const worker = await request.post("/api/audit-worker", { headers: { Authorization: `Bearer ${process.env.WORKER_SECRET}` } });
      expect(worker.status()).toBe(200);
      await page.reload();
      await expect(checks.getByRole("listitem").filter({ hasText: "Assistant answers" })).toContainText("Done", { timeout: 1_000 });
      await expect(checks.getByRole("listitem").filter({ hasText: "Online booking and after-hours" })).toContainText("Done", { timeout: 1_000 });
      // Task AU-1 (EN637): the speed check is claimed once the booking check has finished, so on a later worker run (as the Lumen loop waits)
      await expect(checks.getByRole("listitem").filter({ hasText: "Site speed and mobile" })).toContainText("Skipped", { timeout: 1_000 });
    }).toPass({ timeout: 90_000, intervals: [1_000, 2_000, 3_000] });
    await hydrated(page);
    expect(claude.requests.length).toBe(3);
    const answers = page.getByRole("region", { name: "Assistant answers" }).getByRole("article").filter({ hasText: "your business was not named in the answers" });
    await answers.getByText("Proof").click();
    await expect(answers.getByText(/^Answer details \(internal\)/).first()).toBeVisible(); // the cited pages stay on the internal page
    await expect(answers.getByRole("link", { name: "directory-e2e.example/spas" }).first()).toBeVisible();

    // rendering the page asked Google nothing; Show Google data asks it, and a reload does not ask again
    expect(places.requests).toHaveLength(1);
    const google = page.getByRole("region", { name: "On Google Maps now", exact: true });
    await google.getByRole("button", { name: "Show Google data" }).click();
    await expect(google).toContainText(MARKER.name);
    await expect(google).toContainText(/Google Maps · Google data shown live on/);
    await expect(google.getByRole("link", { name: /Open the listing/ })).toHaveAttribute("href", /^https:\/\//);
    expect(places.requests.map((r) => r.path)).toEqual(["/v1/places:searchText", "/v1/places/ChIJ_marker_1", "/v1/places:searchText"]);
    await axe(page);
    await page.reload();
    await hydrated(page);
    expect(places.requests).toHaveLength(3);
    // no Places value was written: the listing's marker name is nowhere in the audit's rows
    expect(localQuery<{ n: number }>(`select count(*)::int as n from public.business_audit_findings where audit_id = ${auditId} and sentence like '%MARKER%'`)).toEqual([{ n: 0 }]);
  });

  test("staff log a missed call with a screenshot and a reviews check; the gaps appear with the person's evidence and the call-back task exists", async ({ page }) => {
    test.setTimeout(90_000);
    await loginWithMfa(page, staff);
    await open(page, glowPath);
    const people = page.getByRole("region", { name: "Person checks" });
    const call = people.getByRole("region", { name: "Test call" });
    await expect(call).toContainText("Call from an ordinary phone, not the app's Call button.");
    await expect(call).toContainText('If a person answers, ask: "Do you have consult openings this week?"');
    await expect(call.getByLabel("Number called")).toHaveValue("+15125550100"); // the site's own number
    await call.getByLabel("Outside the business's hours?").selectOption({ label: "No, during its hours" });
    await call.getByLabel("What happened").selectOption({ label: "Rang out" });
    await call.getByLabel("Screenshot (optional)").setInputFiles({ name: "call-log.png", mimeType: "image/png", buffer: PNG });
    await call.getByRole("button", { name: "Log the test call" }).click();
    await expect(call.getByText("The test call is logged.")).toBeVisible({ timeout: 20_000 });
    const response = page.getByRole("region", { name: "Test call and text" }).getByRole("article").filter({ hasText: /^Our call on .+ rang out\./ });
    await expect(response).toBeVisible();
    await response.getByText("Proof").click();
    await expect(response.getByRole("button", { name: "View screenshot" })).toBeVisible();
    const auditId = Number(glowPath.split("/").pop());
    expect(localQuery<{ n: number }>(`select count(*)::int as n from public.business_audit_evidence where audit_id = ${auditId} and storage_path like '${clientId}/${auditId}/%.png'`)).toEqual([{ n: 1 }]);
    expect(localQuery<{ n: number }>(`select count(*)::int as n from public.tasks where client_id = ${clientId} and title = 'Audit: check for a call back (Glow Med Spa)'`)).toEqual([{ n: 1 }]);

    const reviews = people.getByRole("region", { name: "Google reviews" });
    await expect(reviews.getByRole("link", { name: /Open the Google listing/ })).toHaveAttribute("href", /query_place_id=ChIJ_marker_1/);
    await reviews.getByLabel("Number of reviews").fill("40");
    await reviews.getByLabel("Owner replies among the 10 newest reviews").fill("3");
    await reviews.getByRole("button", { name: "Save the reviews check" }).click();
    await expect(reviews.getByText("Saved. The findings are updated.")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("region", { name: "Reviews", exact: true })).toContainText("3 of your 10 newest reviews have a reply");
    await axe(page);
  });

  test("review: dismiss one gap, show one assumption gain, freeze; the deal timeline says Audit reviewed", async ({ page }) => {
    test.setTimeout(90_000);
    await loginWithMfa(page, owner);
    await open(page, glowPath);
    const found = page.getByRole("region", { name: "What we found" });
    await found.getByRole("button", { name: `Dismiss: ${GLOW_BOOKING}` }).click();
    await page.getByLabel("Why is this wrong?").fill("They book by phone on purpose");
    await found.getByRole("button", { name: "Dismiss", exact: true }).click();
    await expect(found.getByText("Dismissed (1)")).toBeVisible({ timeout: PAGE_LOAD_MS }); // C380: a server action, then the page read again
    const review = page.getByRole("region", { name: "Review and freeze the report" });
    await expect(review.getByRole("heading", { name: /^Business check: Glow Med Spa/ })).toBeVisible();
    await expect(review).not.toContainText("a month at stake"); // the assumption-based gain stays hidden until shown
    await review.getByLabel('Show "Inquiries and booking requests that wait for a reply"').check();
    await expect(page).toHaveURL(/show=faster_lead_response/);
    await expect(review).toContainText("Assumption.");
    await expect(review).toContainText("a month at stake (estimate, assumption). Not a promise."); // fix round 1, I3: the headline says so
    await expect(review).toContainText(/Inquiries and booking requests that wait for a reply: .+ \[\d+\] Assumption\./); // and the gain cites its figure
    await axe(page);
    await review.getByRole("button", { name: "Freeze report" }).click();
    await expect(page.getByText(/^Reviewed .+\. The report is frozen\.$/)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("link", { name: "Open the printed report" })).toBeVisible();
    await open(page, `/clients/${clientId}/opportunities/${glowDeal}`);
    await expect(page.getByText(/Audit reviewed: \d+ gaps? found/)).toBeVisible();
  });

  test("the printed report: one Letter page, no dismissed gap, no AI or tool word, Google's attribution, axe, and nothing sideways at 390 px", async ({ page }) => {
    test.setTimeout(90_000);
    await loginWithMfa(page, owner);
    await open(page, `${glowPath}/report`);
    const report = page.getByRole("article");
    await expect(page.getByRole("heading", { level: 1, name: "Business check: Glow Med Spa" })).toBeVisible();
    await expect(page.locator("h1")).toHaveCount(1);
    await expect(report).not.toContainText(GLOW_BOOKING); // dismissed before the freeze
    await expect(report).toContainText(/Our call on .+ rang out\./);
    await expect(report).toContainText(/Google Maps · Google data shown live on/);
    // the save table has its row, with the price's unit and label (fix round 1, I2 and M11)
    const tools = report.getByRole("region", { name: "Tools and prices" });
    await expect(tools.getByRole("row", { name: /HubSpot/ })).toContainText(/per seat/);
    await expect(tools.getByRole("row", { name: /HubSpot/ })).toContainText("Not counted: not checked on the vendor's page"); // fix round 2, R-M3
    await expect(tools.getByRole("row", { name: /HubSpot/ })).not.toContainText(/\[\d+\]/); // and no source number
    expect(claimProblems(await page.locator("main").innerText())).toEqual([]);
    await expect(page.getByRole("button", { name: "Download PDF" })).toBeVisible();
    await axe(page);
    const pdf = await page.pdf({ format: "Letter", preferCSSPageSize: true, printBackground: true });
    expect((pdf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? []).length).toBe(1);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await hydrated(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await expect(page.getByRole("region", { name: "Tools and prices" }).getByRole("row", { name: /HubSpot/ })).toBeVisible();
    await axe(page); // with the save table's rows at 390 px (M11)

    // fix round 1, M12: the printed report is a 404 to staff not assigned to the account
    await page.context().clearCookies();
    await loginWithMfa(page, other);
    expect((await page.goto(`${glowPath}/report`))?.status()).toBe(404);
  });

  test("the deal page shows the Audit section with Open, Print report and Run again", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/opportunities/${glowDeal}`);
    const section = page.getByRole("region", { name: "Audit", exact: true });
    await expect(section).toContainText(/Reviewed .+: \d+ gaps?\./);
    await expect(section.getByRole("link", { name: "Print report" })).toHaveAttribute("href", `${glowPath}/report`);
    await expect(section.getByRole("link", { name: "Open the audit" })).toHaveAttribute("href", glowPath);
    await expect(section.getByRole("link", { name: "Run again" })).toHaveAttribute("href", `/clients/${clientId}/business-audits/new?deal=${glowDeal}`);
    await axe(page);
  });
  // Audit Task 15 (spec §12): the cost panel on the audits list, for owners and admins only. The counts are the agency's this month (other
  // runs of this spec this month count too), so the words are checked, not the numbers.
  test("owner sees the cost panel with audits this month and Google calls per SKU; staff do not", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/business-audits`);
    const panel = page.getByRole("region", { name: "Costs this month" });
    await expect(panel).toContainText(/Audits started\s*\d+ of 200/);
    await expect(panel).toContainText(/Assistant answers, per audit\s*(About \$\d+\.\d\d|None ran yet)/);
    await expect(panel).toContainText(/AI use on this account\s*\$\d+\.\d\d/);
    for (const name of ["Finding the listing (Text Search Pro)", "Listing details (Place Details Enterprise)", "Nearby places (Text Search Enterprise)"]) {
      await expect(panel.getByRole("listitem").filter({ hasText: name })).toContainText(/\d[\d,]* of [\d,]+ free calls; then \$\d+\.00 per 1,000\./);
    }
    // the place step and Show Google data above were counted
    await expect(panel.getByRole("listitem").filter({ hasText: "Listing details (Place Details Enterprise)" })).not.toContainText(/^Listing details \(Place Details Enterprise\)0 of/);
    await expect(panel.getByRole("link", { name: "Google's Maps pricing page" })).toHaveAttribute("href", "https://developers.google.com/maps/billing-and-pricing/pricing");
    await axe(page);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.context().clearCookies();
    await loginWithMfa(page, staff);
    await open(page, `/clients/${clientId}/business-audits`);
    await expect(page.getByRole("heading", { level: 1, name: "Audits" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Costs this month" })).toHaveCount(0);
  });
});
