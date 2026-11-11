import { expect, type Page, test } from "@playwright/test";
import { type DnsMock, startDnsMock, workspaceDomain } from "../integration/mocks/dns";
import { startGmailMock } from "../integration/mocks/gmail";
import { DNS_MOCK_PORT, GOOGLE_MOCK_PORT, GOOGLE_MOCK_URL, GOOGLE_TEST_CLIENT } from "./app-url";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa, PAGE_LOAD_MS } from "./helpers";
import { createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp, makePlatformOwner, putOnPlan, restorePlatformOwner } from "./users";

// Settings → Sending (Task R6c-2; lead engine spec rev 8 "Sending setup"; EN428 C23; the approved mockup design/mocks/r6/settings-sending.html),
// in Trifecta's own account (an internal ai-agency account of the agency the platform setting names, for this file): the page and lane 2's
// VoiceSection slot; "Add a domain" with its records checked live against the DNS stand-in (mocks/dns.ts on DNS_MOCK_PORT; the app was
// started with DNS_BASE_URL pointing at it): a Google Workspace domain green, one without DKIM and DMARC red with what to add, then green after
// Check again; "Connect a mailbox" refuses a sender's name with a word prospecting email never uses, then connects a real person's mailbox
// through the outreach workspace's sign-in page (the Google mock with Gmail, on GOOGLE_MOCK_PORT, standing in for the outreach app too). axe
// at 1440 and 390 px, and nothing scrolls sideways at 390 px.
// Task R6c-3: the account's prospecting email mode, Stop all, the footer's postal address (a restricted word refused), each domain's link
// address ("Links not aligned yet") and Waiting for Send (an approved first email of a run that sends by hand, and its Send).
// Task R6c-4: Waiting for Send moved to Sending today, grouped by mailbox (C226); Sending today's ramp, a slowed mailbox with its counts, a
// paused one with per-lead and bulk Move and Resume, gate 2 pending with its leads still waiting; Settings → Sending's seed test entry, Google's
// spam rate and the person-time rate; a new mailbox's health in words (warming up). axe at 1440 and 390, nothing sideways at 390.
const ownerEmail = "e2e-outreach-sending-owner@example.com";
const OWN = "E2E Sending Trifecta";
const CLIENT = "E2E Sending AI Agency Client"; // fix round 1 (EN456 I1): an ai-agency account that is not Trifecta's own
const GREEN = "e2e-green-outreach.example";
const RED = "e2e-red-outreach.example";
const SLOW = "e2e-slow-outreach.example"; // its lookups fail (EN456 M8)
let owner: Credentials;
let clientId = 0;
let dns: DnsMock;
let ownerBefore: number | null = null;

const noSidewaysScroll = async (page: Page) =>
  expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), { message: "Settings → Sending does not scroll sideways at 390 px" }).toBe(true);

test.describe.serial("Settings → Sending", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(OWN); // left by an interrupted run
    await deleteClientsNamed(CLIENT);
    dns = await startDnsMock({ port: DNS_MOCK_PORT });
    workspaceDomain(dns, GREEN);
    workspaceDomain(dns, RED, ["dkim", "dmarc"]);
    workspaceDomain(dns, SLOW);
    dns.failing.add(SLOW);
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, OWN, "ai-agency");
    await putOnPlan(clientId, { internal: true });
    ownerBefore = await makePlatformOwner(clientId);
  });
  test.afterAll(async () => {
    await restorePlatformOwner(ownerBefore, ownerEmail);
    await deleteClientsNamed(OWN);
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(ownerEmail);
    await dns.close();
  });

  test("the page and its voice slot; a domain's records green and red, with what to add; axe at 1440 and 390", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/settings/sending`);
    await hydrated(page);
    await expect(page.getByRole("heading", { name: "Sending", level: 2, exact: true })).toBeVisible();
    await expect(page.getByRole("navigation", { name: /settings/i }).getByRole("link", { name: "Sending", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(page.locator('[data-slot="voice-section"]')).toBeAttached(); // EN428 C23: lane 2's VoiceSection renders here (nothing until R6b-4)
    await expect(page.getByText("Prospecting email is off until an outreach mailbox is connected.")).toBeVisible();
    await expect(page.getByText("No outreach domains yet.")).toBeVisible();
    await expect(page.getByText("Connect mailboxes once a domain's records pass.")).toBeVisible();
    await axe(page);

    // green: Google Workspace's four records
    const add = page.getByLabel("Add a domain");
    await add.fill(GREEN);
    await page.getByRole("button", { name: "Add a domain" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Domain added. Its records pass." })).toBeVisible({ timeout: PAGE_LOAD_MS });
    const domains = page.getByRole("list", { name: "Outreach domains" });
    const green = domains.getByRole("listitem").filter({ has: page.getByRole("heading", { name: GREEN }) });
    await expect(green.getByText("Records pass")).toBeVisible();
    await expect(green.getByRole("list", { name: `Records of ${GREEN}` }).getByRole("listitem")).toHaveText(["MX", "SPF", "DKIM, 2048-bit", "DMARC: none"]);
    await expect(green.getByRole("table")).toHaveCount(0); // nothing to add

    // red: no DKIM, no DMARC; what to add, each record passing or not found
    await add.fill(RED);
    await page.getByRole("button", { name: "Add a domain" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Domain added. Some records are missing: see what to add below." })).toBeVisible({ timeout: PAGE_LOAD_MS });
    const red = domains.getByRole("listitem").filter({ has: page.getByRole("heading", { name: RED }) });
    await expect(red.getByText("2 records missing")).toBeVisible();
    await expect(red.getByRole("list", { name: `Records of ${RED}` }).getByRole("listitem")).toHaveText(["MX", "SPF", "DKIM: not found", "DMARC: not found"]);
    await expect(red).toContainText("2 records are missing. Mailboxes on this domain can be connected once all four pass.");
    const records = red.getByRole("table", { name: `Records to add for ${RED}` });
    await expect(records.getByRole("row")).toHaveCount(5);
    await expect(records.getByRole("row", { name: /^MX/ })).toContainText("Passing");
    await expect(records.getByRole("row", { name: /^DKIM/ })).toContainText("Not found");
    await expect(records.getByRole("row", { name: /^DKIM/ })).toContainText("google._domainkey TXT");
    await expect(records.getByRole("row", { name: /^DMARC/ })).toContainText("Not found");
    await expect(records.getByRole("row", { name: /^DMARC/ })).toContainText(`v=DMARC1; p=none; rua=mailto:dmarc@${RED}`);
    await expect(records.getByRole("row", { name: /^SPF/ })).toContainText("v=spf1 include:_spf.google.com ~all");
    await axe(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await noSidewaysScroll(page);
    await axe(page);
    await page.setViewportSize({ width: 1440, height: 900 });

    // each row's buttons name their domain (EN456 M9)
    await expect(red.getByRole("button", { name: `Remove ${RED}`, exact: true })).toBeVisible();
    // a lookup that fails still adds the domain, not checked yet, with Check again (EN456 M8)
    await add.fill(SLOW);
    await page.getByRole("button", { name: "Add a domain" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Domain added. The records could not be looked up just now. Try again in a minute." })).toBeVisible({ timeout: PAGE_LOAD_MS });
    const slow = domains.getByRole("listitem").filter({ has: page.getByRole("heading", { name: SLOW }) });
    await expect(slow.getByText("Not checked yet")).toBeVisible();
    await expect(slow.getByRole("button", { name: `Check again ${SLOW}`, exact: true })).toBeVisible();
    await slow.getByRole("button", { name: `Remove ${SLOW}`, exact: true }).click();
    await expect(slow).toHaveCount(0);

    // the owner adds the two records; Check again finds them
    workspaceDomain(dns, RED);
    await red.getByRole("button", { name: `Check again ${RED}`, exact: true }).click();
    await expect(red.getByText("Records pass")).toBeVisible({ timeout: PAGE_LOAD_MS });
    await expect(red.getByRole("table")).toHaveCount(0);
  });

  // fix round 1 (EN456 I1): Settings → Sending is Trifecta's own account's only, by the database's own test
  test("an AI agency client that is not Trifecta's own account has no Sending: not in its menu, 404 at its address", async ({ page }) => {
    const other = await createPackClient(owner, CLIENT, "ai-agency");
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${other}/settings/locations`);
    const menu = page.getByRole("navigation", { name: "Settings pages" });
    await expect(menu.getByRole("link", { name: "Locations", exact: true })).toBeVisible();
    await expect(menu.getByRole("link", { name: "Sending", exact: true })).toHaveCount(0);
    const response = await page.goto(`/clients/${other}/settings/sending`);
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1, name: "We could not find that page" })).toBeVisible();
    // the own account's menu has it
    await page.goto(`/clients/${clientId}/settings/locations`);
    await expect(page.getByRole("navigation", { name: "Settings pages" }).getByRole("link", { name: "Sending", exact: true })).toBeVisible();
  });

  test("Connect a mailbox: a restricted word in the sender's name is refused; a real person's mailbox connects through the sign-in page", async ({ page }) => {
    const google = await startGmailMock({ port: GOOGLE_MOCK_PORT, clientId: GOOGLE_TEST_CLIENT.id, clientSecret: GOOGLE_TEST_CLIENT.secret });
    google.consent = "page"; // the sign-in page with its Allow button
    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      await loginWithMfa(page, owner);
      await page.goto(`/clients/${clientId}/settings/sending`);
      await hydrated(page);
      const form = page.getByRole("form", { name: "Connect a mailbox" });
      await form.getByLabel("Domain").selectOption({ label: GREEN });
      await form.getByLabel("Who writes from it").selectOption({ label: ownerEmail });
      await form.getByLabel("First name").fill("Fund");
      await form.getByLabel("Last name").fill("Hale");
      await form.getByRole("button", { name: "Connect a mailbox" }).click();
      await expect(form.getByText('Prospecting email never uses the word "fund", so it cannot be in the sender\'s name.')).toBeVisible();
      await expect(form.getByLabel("First name")).toBeFocused();
      expect(google.authorizations).toHaveLength(0); // nothing was made, nobody was sent anywhere
      await axe(page);

      await form.getByLabel("First name").fill("Jordan");
      google.accountEmail = `jordan@${GREEN}`;
      await form.getByRole("button", { name: "Connect a mailbox" }).click(); // click 1
      await expect(page).toHaveURL(new RegExp(`^${GOOGLE_MOCK_URL}/o/oauth2/v2/auth\\?`), { timeout: PAGE_LOAD_MS });
      expect(google.authorizations[0]).toMatchObject({ scope: "https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly openid email" });
      await page.getByRole("button", { name: "Allow", exact: true }).click(); // click 2
      await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/settings/sending\\?connected=mailbox$`), { timeout: PAGE_LOAD_MS });
      await hydrated(page);
      await expect(page.getByRole("status").filter({ hasText: "Mailbox connected." })).toBeVisible();
      const row = page.getByRole("table", { name: "Outreach mailboxes, their health and today's cap" }).getByRole("row", { name: new RegExp(`jordan@${GREEN}`) });
      await expect(row).toContainText("Jordan Hale");
      await expect(row).toContainText("Warming up, day 1 of 14"); // Task R6c-4: the ramp counts from the mailbox's own connect (C224)
      await expect(row).toContainText("None yet"); // no cap until the health job sets one
      expect(google.profileReads).toHaveLength(1); // read once as it connected
      await axe(page);
      // fix round 1 (EN456 M3): a send whose token Google refused marks the mailbox unreadable; the page then says so, with Reconnect
      localQuery(`update public.sender_mailboxes set readable = false where address = 'jordan@${GREEN}' returning id`);
      await page.reload();
      await hydrated(page);
      await expect(row).toContainText("Broken: reconnect");
      await expect(row.getByRole("button", { name: `Reconnect jordan@${GREEN}`, exact: true })).toBeVisible();
      await page.setViewportSize({ width: 390, height: 844 });
      await noSidewaysScroll(page);
      await axe(page);
    } finally {
      await google.close();
    }
  });

  test("Task R6c-3: the mode, Stop all, the footer's postal address, the link address and Waiting for Send with its Send; axe at 1440 and 390", async ({ page }) => {
    // an approved first email of a released lead, in a running run that sends by hand, from the mailbox connected above
    const [box] = localQuery<{ id: number }>(`select id from public.sender_mailboxes where client_id = ${clientId} and address = 'jordan@${GREEN}'`);
    const [made] = localQuery<{ id: number }>(`with co as (insert into public.companies (client_id, name, domain) values (${clientId}, 'Kestrel Air & Heat', 'kestrel-air.example') returning id),
      k as (insert into public.contacts (client_id, first_name, email, company_id) select ${clientId}, 'Maria', 'maria@kestrel-air.example', id from co returning id, company_id),
      r as (insert into public.outbound_runs (client_id, kind, name, status, email_mode) values (${clientId}, 'prospecting', 'Tampa HVAC', 'running', 'by_hand') returning id),
      l as (insert into public.outbound_leads (client_id, run_id, company_id, contact_id, state, email, mailbox_id, released_at)
            select ${clientId}, r.id, k.company_id, k.id, 'approved', 'maria@kestrel-air.example', ${box!.id}, now() from r, k returning id)
      insert into public.outreach_checks (client_id, lead_id, kind, step, revision, content_sha256, structure, company_name, rules_result, fact_result, approved_at, subject, body)
      select ${clientId}, l.id, 'draft', 1, 1, encode(sha256(convert_to('About Kestrel' || chr(10) || chr(10) || 'Hi Maria.', 'UTF8')), 'hex'), '{}', 'Trifecta', 'passed', 'supported', now(),
             'About Kestrel', 'Hi Maria.' from l returning id`);
    expect(made!.id).toBeGreaterThan(0);
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/settings/sending`);
    await hydrated(page);

    // the mode: by hand until an owner or admin changes it
    const mode = page.getByRole("region", { name: "Prospecting email" });
    await expect(mode.getByRole("radio", { name: /^By hand/ })).toBeChecked();
    await mode.getByRole("radio", { name: /^Automatic/ }).check();
    await mode.getByRole("button", { name: "Save the mode" }).click();
    await expect(mode.getByRole("status")).toHaveText("Saved. Runs set to automatic now send inside the window.", { timeout: PAGE_LOAD_MS });
    await mode.getByRole("radio", { name: /^By hand/ }).check();
    await mode.getByRole("button", { name: "Save the mode" }).click();
    await expect(mode.getByRole("status")).toHaveText("Saved. Every run is at this mode or lower now.", { timeout: PAGE_LOAD_MS });

    // Waiting for Send: on Sending today, grouped by mailbox (Task R6c-4, C226); Settings → Sending links to it. The approved email, from its
    // mailbox; Send records who pressed it
    await page.getByRole("region", { name: "Waiting for Send" }).getByRole("link", { name: "Open Sending today" }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/prospecting/sending$`), { timeout: PAGE_LOAD_MS });
    await hydrated(page);
    const waiting = page.getByRole("table", { name: `Approved emails from jordan@${GREEN} waiting for a person to press Send` });
    const row = waiting.getByRole("row", { name: /Kestrel Air & Heat/ });
    await expect(row).toContainText("First email.");
    await expect(row).toContainText(`jordan@${GREEN}`);
    await expect(row).toContainText("Waiting for Send");
    await expect(page.getByRole("heading", { name: "Waiting for you to press Send: 1" })).toBeVisible();
    await axe(page);
    await row.getByRole("button", { name: "Send the email to Kestrel Air & Heat", exact: true }).click();
    await expect(row).toContainText("Send pressed by you", { timeout: PAGE_LOAD_MS });
    await expect(row.getByRole("button", { name: /^Send the email/ })).toHaveCount(0);
    await page.goto(`/clients/${clientId}/settings/sending`);
    await hydrated(page);

    // Stop all, on and off again; while it is on, Send is off and Waiting for Send says so (fix round 1, EN457 M4)
    const [second] = localQuery<{ id: number }>(`with l as (insert into public.outbound_leads (client_id, run_id, company_id, contact_id, state, email, mailbox_id, released_at)
        select client_id, run_id, company_id, contact_id, 'approved', email, mailbox_id, now() from public.outbound_leads where id = (select lead_id from public.outreach_checks where id = ${made!.id}) returning id, client_id)
      insert into public.outreach_checks (client_id, lead_id, kind, step, revision, content_sha256, structure, company_name, rules_result, fact_result, approved_at, subject, body)
      select client_id, id, 'draft', 1, 1, encode(sha256(convert_to('About Kestrel' || chr(10) || chr(10) || 'Hi again.', 'UTF8')), 'hex'), '{}', 'Trifecta', 'passed', 'supported', now(),
             'About Kestrel', 'Hi again.' from l returning id`);
    expect(second!.id).toBeGreaterThan(0);
    const stop = page.getByRole("region", { name: "Stop all prospecting email" });
    await stop.getByRole("button", { name: "Stop all prospecting email", exact: true }).click();
    await expect(stop.getByRole("status")).toContainText("All prospecting email is stopped.", { timeout: PAGE_LOAD_MS });
    expect(localQuery<{ outreach_stopped: boolean }>(`select outreach_stopped from public.messaging_settings where client_id = ${clientId}`)[0]!.outreach_stopped).toBe(true);
    await page.goto(`/clients/${clientId}/prospecting/sending`);
    await hydrated(page);
    const waitingRegion = page.getByRole("region", { name: /^Waiting for you to press Send/ });
    await expect(waitingRegion.getByRole("status")).toHaveText("Stop all prospecting email is on, so Send is off. Turn sending back on to send these.");
    await expect(waitingRegion.getByRole("button", { name: /^Send the email/ })).toBeDisabled();
    await axe(page);
    await page.goto(`/clients/${clientId}/settings/sending`);
    await hydrated(page);
    await stop.getByRole("button", { name: "Turn sending back on" }).click();
    await expect(stop.getByRole("button", { name: "Stop all prospecting email", exact: true })).toBeVisible({ timeout: PAGE_LOAD_MS });

    // the footer's postal address: a word prospecting email never uses is refused; one line is kept
    const footer = page.getByRole("region", { name: "Footer" });
    await footer.getByLabel("Postal address for the footer").fill("1 Funding Plaza, Tampa, FL 33601");
    await footer.getByRole("button", { name: "Save the address" }).click();
    await expect(footer.getByText('Prospecting email never uses the word "fund", so it cannot be in the postal address.')).toBeVisible();
    await footer.getByLabel("Postal address for the footer").fill("PO Box 2210, Tampa, FL 33601");
    await footer.getByRole("button", { name: "Save the address" }).click();
    await expect(footer.getByRole("status")).toHaveText("Postal address saved. Every prospecting email's footer uses it.", { timeout: PAGE_LOAD_MS });

    // each domain's link address: not aligned yet, with what to add
    const domains = page.getByRole("list", { name: "Outreach domains" });
    await expect(domains.getByRole("listitem").filter({ has: page.getByRole("heading", { name: GREEN }) })).toContainText(`Links not aligned yet. Unsubscribe links in its emails use the app's own address`);
    await axe(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await noSidewaysScroll(page);
    await axe(page);
  });

  // Task R6c-4 (spec "Today's sends", Screen decision 12): Sending today, from fixtures (the health and gates jobs' writes): a ramping mailbox
  // with its next step, a slowed one with its counts, a paused one with per-lead and bulk Move and Resume, gate 2 pending with 70 leads
  // still waiting; axe at 1440 and 390, nothing sideways at 390; Sending today answers 404 in an account that is not Trifecta's own.
  test("Task R6c-4: Sending today: the ramp, a slowed mailbox with counts, a paused one with per-lead and bulk Move, gate 2 pending; axe at 1440 and 390", async ({ page }) => {
    const owner1 = (localQuery<{ id: string }>(`select id from auth.users where email = '${ownerEmail}'`))[0]!.id;
    localQuery(`with d as (insert into public.sender_domains (client_id, domain, records) values
        (${clientId}, 'e2e-ramp-outreach.example', '{"mx": true, "spf": true, "dkim": true, "dmarc": "none"}'),
        (${clientId}, 'e2e-held-outreach.example', '{"mx": true, "spf": true, "dkim": true, "dmarc": "none"}') returning id, domain)
      insert into public.sender_mailboxes (client_id, domain_id, person_id, first_name, last_name, address, status, readable, connected_at, ramp_cap, ramp_at, cap_today,
                                           slowed_until, slowed_reason, signals, paused_reason, paused_kind)
      select ${clientId}, d.id, '${owner1}', v.f, v.l, v.a, 'connected', true, now() - (v.age || ' days')::interval, v.ramp, now() - interval '3 days', v.cap,
             case when v.slow then now() + interval '6 days' end, case when v.slow then 'bounces' end,
             jsonb_build_object('sends', 300, 'bounces', case when v.slow then 4 else 0 end, 'stops', 0), v.paused, case when v.paused is not null then 'spam_reply' end
      from d join (values
        ('e2e-ramp-outreach.example', 'Jordan', 'Hale', 'ramp@e2e-ramp-outreach.example', 24, 10, 10, false, null),
        ('e2e-ramp-outreach.example', 'Priya', 'Nand', 'slow@e2e-ramp-outreach.example', 90, 25, 12, true, null),
        ('e2e-held-outreach.example', 'Priya', 'Nand', 'paused@e2e-held-outreach.example', 90, 25, 0, false, 'A reply called our email spam.'),
        ('e2e-held-outreach.example', 'Jordan', 'Hale', 'healthy@e2e-held-outreach.example', 90, 25, 25, false, null)) v (dn, f, l, a, age, ramp, cap, slow, paused) on v.dn = d.domain
      returning id`);
    localQuery(`update public.sender_mailboxes set paused_at = now() - interval '1 day' where address = 'paused@e2e-held-outreach.example' returning id`);
    localQuery(`insert into public.outreach_gates (client_id, domain_id, gate, result, counts, decided_at)
      select ${clientId}, id, 1, 'pass', '{"sends": 200, "bounces": {"site": 2}, "spam_replies": 0, "spam_rate": null, "major_seed_spam": 0}'::jsonb, now() - interval '30 days'
      from public.sender_domains where domain = 'e2e-ramp-outreach.example'
      union all
      select ${clientId}, id, 2, 'pending', '{"sends": 1000, "cohort": 357, "ready": 287, "waiting": 70, "positive": 9, "booked": 5, "judged_on": null}'::jsonb, null
      from public.sender_domains where domain = 'e2e-ramp-outreach.example'
      union all
      select ${clientId}, id, 1, 'pending', '{"sends": 143, "bounces": {"site": 3}, "spam_replies": 0, "spam_rate": null, "major_seed_spam": 0}'::jsonb, null
      from public.sender_domains where domain = 'e2e-held-outreach.example' returning id`);
    // two leads emailed from the paused mailbox, each in its live run of a prospecting workflow, waiting between steps
    localQuery(`with w as (insert into public.workflows (client_id, name, draft, enabled, trigger_kinds) values (${clientId}, 'Prospecting, 3 emails (moves)', '{}', true, '{manual}') returning id),
      v as (insert into public.workflow_versions (client_id, workflow_id, version, definition)
            select ${clientId}, w.id, 1, '{"nodes": [{"id": "n_pwait001", "type": "wait", "wait": {"kind": "business_days", "days": 3}}]}' from w returning id, workflow_id),
      u as (update public.workflows x set current_version_id = v.id from v where x.id = v.workflow_id returning x.id),
      r as (insert into public.outbound_runs (client_id, kind, name, status, email_mode, workflow_id) select ${clientId}, 'prospecting', 'Moves', 'running', 'by_hand', w.id from w returning id, workflow_id),
      co as (insert into public.companies (client_id, name, domain) values (${clientId}, 'Gulfside Plumbing', 'gulfside.example'), (${clientId}, 'Coral Key Air', 'coralkey.example') returning id, name, domain),
      k as (insert into public.contacts (client_id, first_name, email, company_id) select ${clientId}, 'Lee', 'lee@' || co.domain, co.id from co returning id, company_id),
      l as (insert into public.outbound_leads (client_id, run_id, company_id, contact_id, state, email, mailbox_id, released_at)
            select ${clientId}, r.id, k.company_id, k.id, 'contacted', 'lee@x.example', (select id from public.sender_mailboxes where address = 'paused@e2e-held-outreach.example'), now() - interval '4 days'
            from r, k returning contact_id)
      insert into public.enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, status, node_id, next_run_at)
      select ${clientId}, w.id, v.id, l.contact_id, 'contact', l.contact_id, 'active', 'n_pwait001', now() + interval '2 days' from w, v, l returning id`);
    // fix round 2 (EN465 N1, N4): an address source the standing rule stopped, shown once for the account
    localQuery(`insert into public.outreach_source_stops (client_id, address_source, reason) values (${clientId}, 'upload', 'bounces') returning id`);

    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/prospecting/sending`);
    await hydrated(page);
    await expect(page.getByRole("heading", { name: "Sending today", level: 1 })).toBeVisible();
    await expect(page.getByText(/sent for the account today, .* with room for \d+ \(cap 100; one mailbox slowed, one paused\)\. Window: 9 am to 5 pm in each lead's time zone\./)).toBeVisible();
    const ramp = page.getByRole("region", { name: "e2e-ramp-outreach.example" });
    const ramping = ramp.getByRole("listitem", { name: "ramp@e2e-ramp-outreach.example" });
    await expect(ramping).toContainText("Ramping: 10 a day");
    await expect(ramping).toContainText("0 of 10 sent");
    await expect(ramping).toContainText(/Goes to 15 a day on \w+, \w+ \d+ if this week stays clean and a seed test passes first\./);
    const slowed = ramp.getByRole("listitem", { name: "slow@e2e-ramp-outreach.example" });
    await expect(slowed).toContainText("Slowed: bounces");
    await expect(slowed).toContainText(/4 hard bounces or rejections in the last 50 sends, so the cap is halved to 12 a day until \w+ \d+\. 6 in the last 50 would pause the mailbox\./);
    const stops = page.getByRole("region", { name: "Stopped address sources: 1" });
    await expect(stops).toContainText(/Uploaded addresses stopped on \w+ \d+: more than 10 hard bounces in a domain's last 200 sends\./);
    await expect(stops).toContainText("0 Ready leads wait.");
    await expect(stops).toContainText("Lift only after the cause is fixed.");
    await expect(ramp).not.toContainText("Uploaded addresses"); // N4: once, for the account, not under a domain
    await expect(ramp).toContainText("Gate 1 passed");
    await expect(ramp).toContainText("Gate 2: 1,000 of 1,000 sends");
    await expect(ramp).toContainText("Gate 2 pending: 287 of 357 leads ready to judge; 70 still in their sequence or reply window.");
    await expect(ramp).toContainText("9 so far, needs at least 2");
    const held = page.getByRole("region", { name: "e2e-held-outreach.example" });
    await expect(held).toContainText("Gate 1: 143 of 200 sends");
    const paused = held.getByRole("listitem", { name: "paused@e2e-held-outreach.example" });
    await expect(paused).toContainText("Paused: needs you");
    // fix round 1 (EN463 D6): when held leads end is the job's own date, from when each was held
    await expect(paused).toContainText(/Paused \w+ \d+ at .*: A reply called our email spam\. Held leads end 5 business days after each was held(; the first on \w+, \w+ \d+)?\. Resume starts the 5 days again\./);
    await expect(paused).toContainText(/Moves to healthy@e2e-held-outreach\.example \(room for \d+ today\)\./); // D11: the target's room
    await axe(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await noSidewaysScroll(page);
    await axe(page);
    await page.setViewportSize({ width: 1440, height: 900 });

    // per lead: one moves to the healthy mailbox on the same domain
    await paused.getByText("Or move one at a time (2)").click();
    await paused.getByRole("button", { name: "Move Coral Key Air to healthy@e2e-held-outreach.example", exact: true }).click();
    await expect(paused.getByRole("status")).toHaveText("Coral Key Air moved to healthy@e2e-held-outreach.example. Its next email is written from that mailbox.", { timeout: PAGE_LOAD_MS });
    // in bulk: the rest
    await paused.getByRole("button", { name: "Move its waiting lead to healthy@e2e-held-outreach.example" }).click();
    await expect(paused.getByRole("status")).toHaveText("1 lead moved to healthy@e2e-held-outreach.example. Its next email is written from that mailbox.", { timeout: PAGE_LOAD_MS });
    expect(localQuery<{ n: number }>(`select count(*)::int as n from public.outbound_leads l join public.sender_mailboxes b on b.id = l.mailbox_id
      where l.client_id = ${clientId} and b.address = 'healthy@e2e-held-outreach.example'`)[0]!.n).toBe(2);
    await expect(paused).toContainText("No waiting lead to move", { timeout: PAGE_LOAD_MS });
    // Resume: the pause ends
    await paused.getByRole("button", { name: "Resume paused@e2e-held-outreach.example" }).click();
    await expect(held.getByRole("listitem", { name: "paused@e2e-held-outreach.example" })).not.toContainText("Paused: needs you", { timeout: PAGE_LOAD_MS });
    expect(localQuery<{ paused_reason: string | null }>(`select paused_reason from public.sender_mailboxes where address = 'paused@e2e-held-outreach.example'`)[0]!.paused_reason).toBeNull();
    await axe(page);
    // N1: an owner or admin lifts the stop
    await stops.getByRole("button", { name: "Lift the stop on Uploaded addresses" }).click();
    await expect(page.getByRole("region", { name: /Stopped address sources/ })).toHaveCount(0, { timeout: PAGE_LOAD_MS });
    expect(localQuery<{ lifted: boolean }>(`select lifted_at is not null as lifted from public.outreach_source_stops where client_id = ${clientId} and address_source = 'upload'`)[0]!.lifted).toBe(true);

    // never in an account that is not Trifecta's own
    const other = (localQuery<{ id: number }>(`select id from public.clients where name = '${CLIENT}'`))[0]?.id ?? (await createPackClient(owner, CLIENT, "ai-agency"));
    const response = await page.goto(`/clients/${other}/prospecting/sending`);
    expect(response?.status()).toBe(404);
  });

  test("Task R6c-4: Settings → Sending: a seed test, Google's spam rate and the person-time rate; axe at 1440 and 390", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/settings/sending`);
    await hydrated(page);
    await expect(page.getByRole("region", { name: "Ramp and caps" })).toContainText("Week 7 on");
    const seeds = page.getByRole("form", { name: "Record a seed test" });
    await seeds.getByLabel("Mailbox that sent it").selectOption({ label: "ramp@e2e-ramp-outreach.example" });
    for (const name of ["Gmail 1", "Google Workspace", "Outlook.com 1", "Outlook.com 2", "Microsoft 365 business", "GoDaddy mailbox", "Yahoo"]) {
      await seeds.getByRole("group", { name }).getByRole("radio", { name: "Inbox" }).check();
    }
    await seeds.getByRole("group", { name: "Gmail 2" }).getByRole("radio", { name: "Spam" }).check();
    await expect(seeds).toContainText("1 in Spam: ramp held");
    await axe(page);
    await seeds.getByRole("button", { name: "Save result" }).click();
    await expect(seeds.getByRole("status")).toContainText("Seed test saved: 1 in Spam.", { timeout: PAGE_LOAD_MS });
    await expect(page.getByRole("list", { name: "Recent seed tests" })).toContainText("1 of 8 in Spam: ramp held");

    const rate = page.getByRole("form", { name: "Google's spam rate, weekly" });
    await rate.getByLabel("Domain").selectOption({ label: "e2e-ramp-outreach.example" });
    await rate.getByLabel("Spam rate, in percent").fill("0.5%");
    await rate.getByRole("button", { name: "Save" }).click();
    await expect(rate.getByText("Enter the number Google shows, like 0.04, with no % sign")).toBeVisible();
    await rate.getByLabel("Spam rate, in percent").fill("0.04");
    await rate.getByRole("button", { name: "Save" }).click();
    await expect(rate.getByRole("status")).toHaveText("Saved. The domain's mailboxes were checked against it now.", { timeout: PAGE_LOAD_MS });
    await expect(page.getByRole("list", { name: "Recent spam rates" })).toContainText("0.04%");

    const time = page.getByRole("region", { name: "Person time" });
    await expect(time.getByLabel("Dollars an hour")).toHaveValue("25");
    await time.getByLabel("Dollars an hour").fill("32.50");
    await time.getByRole("button", { name: "Save the rate" }).click();
    await expect(time.getByRole("status")).toHaveText("Saved. Cost per booked call with person time uses it.", { timeout: PAGE_LOAD_MS });
    expect(localQuery<{ rate_cents_per_hour: number }>(`select rate_cents_per_hour from public.messaging_settings where client_id = ${clientId}`)[0]!.rate_cents_per_hour).toBe(3250);
    await axe(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await noSidewaysScroll(page);
    await axe(page);
  });
});
