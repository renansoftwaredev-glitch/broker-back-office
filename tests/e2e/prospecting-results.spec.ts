import { expect, type Page, test } from "@playwright/test";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa, PAGE_LOAD_MS } from "./helpers";
import {
  createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp, makePlatformOwner, putOnPlan, restorePlatformOwner, seedProspectingAccount, superuser,
} from "./users";

// Task R6e-1 (lead engine spec rev 8 "R6e — Results and costs", Screen decision 15, Ruling EN417; carry C233; the approved mockups
// design/mocks/r6/results.html and todays-sends.html), in the spec's own account made Trifecta's own: Results with the funnel, this month's
// costs entered on Settings, Sending and measured, cost per booked call with money only and with person time, the by-source rows (a rate
// only from 100 contacted), a weekly suggestion used; Sending today's failed gate 2 with an owner's choice (a new offer opens round 2) and
// Pause run and Resume run; Stop email asks first (fix round 3, EN490: Cancel keeps the domain, Stop email for good retires it). axe at
// 1440 and 390, nothing sideways at 390. An ai-agency account that is not Trifecta's own answers 404.
const ownerEmail = "e2e-prospecting-results-owner@example.com";
const OWN = "E2E Results Trifecta";
const OTHER = "E2E Results Client";
const RUN = "E2E Results Run";
const OFFER = "We set up online booking that works any hour.";
let owner: Credentials;
let clientId = 0;
let otherId = 0;
let runId = 0;
let domainId = 0;
let before: number | null | undefined; // C506: undefined until makePlatformOwner has run; then the owner it replaced (null: none)

const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/r6e-1"; // the ledger's design record: never staged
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
const retired = () => localQuery<{ retired: boolean }>(`select retired_at is not null as retired from public.sender_domains where id = ${domainId}`)[0]!.retired;
async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}

// The run and its month (UTC): 121 leads, each emailed once from the account's mailbox (a library offer in each first email), the last one's
// website found by a person; 6 interested replies; one call booked and held; gate 1 passed and gate 2 failed on the domain; one open weekly
// suggestion. Every time is in this month, so the month's counts hold at any hour.
function seedResults(): void {
  superuser(`do $$
  declare
    v_client bigint := ${clientId};
    v_box bigint := (select id from public.sender_mailboxes where client_id = ${clientId} order by id limit 1);
    v_domain bigint := (select domain_id from public.sender_mailboxes where client_id = ${clientId} order by id limit 1);
    v_owner uuid := (select person_id from public.sender_mailboxes where client_id = ${clientId} order by id limit 1);
    v_run bigint;
    v_workflow bigint;
    v_company bigint;
    v_contact bigint;
    v_lead bigint;
    v_check bigint;
    t timestamptz := greatest(now() - interval '3 hours', date_trunc('month', now(), 'UTC'));
    i int;
  begin
    insert into public.workflows (client_id, name, draft, enabled, trigger_kinds) values (v_client, 'E2E results sequence', '{}', true, '{manual}') returning id into v_workflow;
    insert into public.workflow_versions (client_id, workflow_id, version, definition) values (v_client, v_workflow, 1,
      '{"nodes": [{"id": "n_pdraft01", "type": "action", "kind": "ai_draft", "params": {"name": "first", "mode": "outreach", "step": 1}},
                  {"id": "n_psend001", "type": "action", "kind": "send_email", "purpose": "marketing", "params": {}}]}');
    update public.workflows set current_version_id = (select max(id) from public.workflow_versions where workflow_id = v_workflow) where id = v_workflow;
    insert into public.outbound_runs (client_id, kind, name, status, email_mode, workflow_id, created_by, find_counts)
    values (v_client, 'prospecting', '${RUN}', 'running', 'by_hand', v_workflow, v_owner,
            '{"total": {"candidates": 400, "qualified": 180, "addressed": 140, "finished": 125, "didnt": {"no_site": 150, "dead_site": 40}}, "by_person": 4}')
    returning id into v_run;
    insert into public.companies (client_id, name, domain) values (v_client, 'E2E Results Co', 'e2e-results.example') returning id into v_company;
    for i in 1 .. 121 loop
      insert into public.contacts (client_id, first_name, email, timezone, company_id)
      values (v_client, 'Lead' || i, 'lead' || i || '@e2e-results.example', 'America/New_York', v_company) returning id into v_contact;
      insert into public.outbound_leads (client_id, run_id, company_id, contact_id, state, strength, tier, email, address_source, mailbox_id)
      values (v_client, v_run, v_company, v_contact, 'contacted', case when i % 4 = 0 then 4 else 3 end, case when i % 2 = 0 then 'only_phone' else 'no_booking' end,
              'lead' || i || '@e2e-results.example', 'site', v_box) returning id into v_lead;
      if i = 121 then
        insert into public.lead_facts (client_id, lead_id, kind, value, source_kind) values (v_client, v_lead, 'website', '{"label": "Website", "url": "https://found.example/"}', 'person');
      end if;
      insert into public.outreach_checks (client_id, lead_id, kind, step, revision, content_sha256, structure, company_name, sender_id, rules_result, fact_result,
                                          approved_by, approved_at, subject, body)
      values (v_client, v_lead, 'draft', 1, 1, encode(sha256(convert_to('About E2E' || E'\\n\\n' || 'Body ' || i, 'UTF8')), 'hex'),
              '{"subject": {"text": "About E2E", "facts": []}, "sentences": [{"phrase": "greet_team", "slots": [{"name": "business_name", "value": "E2E Results Co"}]},
                {"phrase": "offer_booking", "slots": []}]}', 'Trifecta', v_owner, 'passed', 'supported', v_owner, t, 'About E2E', 'Body ' || i)
      returning id into v_check;
      insert into public.messages (client_id, contact_id, channel, direction, purpose, status, provider, provider_id, subject, body, mailbox_id, content_sha256, check_id, created_at)
      values (v_client, v_contact, 'email', 'out', 'outreach', 'sent', 'gmail', 'e2e-results-' || v_client || '-' || i, 'About E2E', 'Body ' || i, v_box,
              encode(sha256(convert_to('e2e-results-' || v_client || '-' || i, 'UTF8')), 'hex'), v_check, t + i * interval '1 second');
      if i <= 6 then
        insert into public.messages (client_id, contact_id, channel, direction, status, provider, provider_id, subject, body, mailbox_id, reply_label, label_by, created_at)
        values (v_client, v_contact, 'email', 'in', 'received', 'gmail', 'e2e-results-r-' || v_client || '-' || i, 'Re: About E2E', 'Yes, tell me more', v_box, 'interested', 'model',
                t + interval '1 hour');
      end if;
      if i = 1 then
        insert into public.appointments (client_id, contact_id, title, starts_at, ends_at, status, source, booked_via, timezone, created_at)
        values (v_client, v_contact, 'Discovery call', now() - interval '20 minutes', now() - interval '5 minutes', 'completed', 'manual', 'booking_page', 'America/New_York',
                t + interval '61 minutes');
      end if;
    end loop;
    insert into public.outreach_gates (client_id, domain_id, gate, round, result, counts, decided_at) values
      (v_client, v_domain, 1, 1, 'pass', '{"sends": 200, "bounces": {}, "spam_replies": 0, "major_seed_spam": 0}', now() - interval '20 days'),
      (v_client, v_domain, 2, 1, 'fail', '{"sends": 1000, "size": 1000, "cohort": 121, "ready": 121, "waiting": 0, "positive": 1, "booked": 0}', now() - interval '1 day');
    insert into public.outreach_suggestions (client_id, run_id, step, phrase, counts, sample_now, sample_suggested, week)
    values (v_client, v_run, 1, 'offer_booking',
            '{"words": "Email 1 with \\"${OFFER}\\" got 1 reply in 120 sends (0.8%); without it, 9 in 150 (6.0%). Try email 1 without it."}',
            'Hi E2E Results Co team,' || E'\\n\\n' || 'Your site has no way to book online. ${OFFER}', 'Hi E2E Results Co team,' || E'\\n\\n' || 'Your site has no way to book online.',
            current_date);
  end $$`);
  runId = localQuery<{ id: number }>(`select id from public.outbound_runs where client_id = ${clientId} and name = '${RUN}'`)[0]!.id;
  domainId = localQuery<{ id: number }>(`select domain_id as id from public.sender_mailboxes where client_id = ${clientId} order by id limit 1`)[0]!.id;
}

test.describe.serial("Prospecting results", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(OWN);
    await deleteClientsNamed(OTHER);
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, OWN, "ai-agency");
    await putOnPlan(clientId, { internal: true });
    before = await makePlatformOwner(clientId);
    otherId = await createPackClient(owner, OTHER, "ai-agency"); // an ai-agency account that is not Trifecta's own
    await seedProspectingAccount(clientId, ownerEmail);
    seedResults();
  });
  test.afterAll(async () => {
    if (before !== undefined) await restorePlatformOwner(before, ownerEmail); // C506: a beforeAll that failed earlier changed no owner
    await deleteClientsNamed(OWN);
    await deleteClientsNamed(OTHER);
    await deleteUserByEmail(ownerEmail);
  });

  test("Results: the funnel, costs entered and measured, cost per booked call with and without person time, the by-source rows, a suggestion used; axe at 1440 and 390", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    // the month's costs, entered on Settings, Sending: seats and domains; the seed inboxes left blank (not entered)
    await open(page, `/clients/${clientId}/settings/sending`);
    const costs = page.getByRole("region", { name: "Costs you pay each month" });
    await costs.getByLabel("Workspace seats, $ a month").fill("28");
    await costs.getByLabel("Domains, $ a month").fill("3");
    await costs.getByRole("button", { name: "Save the costs" }).click();
    await expect(costs.getByRole("status")).toHaveText("Saved. Results counts them as entered costs.", { timeout: PAGE_LOAD_MS });

    await open(page, `/clients/${clientId}/prospecting/results`);
    await expect(page.getByRole("heading", { level: 1, name: "Results" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Prospecting pages" }).getByRole("link", { name: "Results" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByText(/^1 booked call from 121 businesses contacted since the first send on [A-Z][a-z]{2} \d{1,2}\. Since [A-Z][a-z]{2} 1 \(UTC\), a booked call cost \$31\.00 in money, \$47\.81 with person time\.$/)).toBeVisible();
    const finding = page.getByRole("list", { name: "Finding" }).getByRole("listitem");
    await expect(finding).toHaveText([/Businesses pulled\s*400/, /Fit the run\s*180\s*45%/, /Email on their own site\s*140\s*78%/, /Finished leads\s*125\s*89%/]);
    const outreach = page.getByRole("list", { name: "Outreach" }).getByRole("listitem");
    await expect(outreach).toHaveText([/Ever approved\s*121/, /Contacted\s*121\s*100%/, /Replied\s*6\s*5\.0%/, /Positive\s*6$/, /Booked\s*1$/, /Call held\s*1$/, /Proposal sent\s*0$/, /Won\s*0$/]);
    await expect(page.getByText("121 emails sent. Won: 0 deals, $0.00. Booked, did not join: 0.")).toBeVisible();

    const table = page.getByRole("table", { name: "Costs this month" });
    await expect(table.getByRole("row", { name: /Outreach workspace seats/ })).toContainText(/Entered\s*\$28\.00/);
    await expect(table.getByRole("row", { name: /Outreach domains/ })).toContainText(/Entered\s*\$3\.00/);
    await expect(table.getByRole("row", { name: /Seed inboxes/ })).toContainText(/Not entered\s*—/);
    await expect(table.getByRole("row", { name: /AI writing and checks/ })).toContainText(/Measured\s*\$0\.00/);
    await expect(table.getByRole("row", { name: /Paid contact data/ })).toContainText(/Off\s*Off/);
    await expect(table.getByRole("row", { name: /^Total/ })).toContainText(/Without what is not entered\s*\$31\.00/);
    await expect(page.getByText("Money only").locator("..")).toContainText("$31.00");
    await expect(page.getByText("With person time", { exact: true }).locator("..")).toContainText("$47.81");
    await expect(page.getByText(/^\$31\.00 of money, plus about 0\.7 hours of person time at \$25\.00 an hour, \$16\.81\./)).toBeVisible();
    await expect(page.getByText("Not entered: Seed inboxes. The total and the cost per booked call leave them out.")).toBeVisible();
    await expect(page.getByText("The costs above include the agency's site checks and all of the account's AI use.")).toBeVisible(); // EN488 M5
    await expect(page.getByText(/Person time is counted, not timed \(estimates\): 121 approvals at 20 seconds/)).toBeVisible(); // EN488 M6

    // by source (Screen decision 15): exactly these rows while paid contact data is off; a rate only from 100 contacted
    const sources = page.getByRole("table", { name: "Results by source" });
    await expect(sources.getByRole("rowheader")).toHaveText(["Open map data", "Uploads", "Site found by a person"]);
    await expect(sources.getByRole("row", { name: /Open map data/ })).toContainText("5.0%");
    await expect(sources.getByRole("row", { name: /Uploads/ })).toContainText("Too few to judge (0 of 100)");
    await expect(sources.getByRole("row", { name: /Site found by a person/ })).toContainText("Too few to judge (1 of 100)");
    const strength = page.getByRole("table", { name: "Results by evidence strength" });
    await expect(strength.getByRole("rowheader")).toHaveText(["3: automatic findings", "4: a person's call or reviews seen"]);
    await expect(strength.getByRole("row", { name: /^3: automatic/ })).toContainText("Too few to judge (91 of 100)"); // under 100 contacted: no rate
    await expect(strength.getByRole("row", { name: /^4: a person/ })).toContainText("Too few to judge (30 of 100)");
    await expect(page.getByRole("table", { name: "Results by hook" }).getByRole("rowheader")).toHaveText(["No online booking", "Only a phone after hours"]);
    const gates = page.getByRole("list", { name: "Pilot gates" });
    await expect(gates).toContainText("Gate 1 passed");
    await expect(gates).toContainText("Gate 2 failed: 1 positive reply and 0 booked calls in 1,000 sends");

    const suggestion = page.getByRole("list", { name: "Suggested changes" }).getByRole("listitem");
    await expect(suggestion).toContainText(`Email 1 with "${OFFER}" got 1 reply in 120 sends (0.8%); without it, 9 in 150 (6.0%). Try email 1 without it.`);
    await bothWidths(page, "results", async () => {
      await expect(page.getByRole("table", { name: "Results by source" })).toBeVisible();
    });
    await suggestion.getByRole("button", { name: "Use the suggestion" }).click();
    await expect(page.getByText("No change suggested. Grading runs every Monday on each step with 100 or more sends.")).toBeVisible({ timeout: PAGE_LOAD_MS });
    expect(localQuery<{ avoid: unknown }>(`select avoid_phrases as avoid from public.outbound_runs where id = ${runId}`)[0]!.avoid).toEqual({ 1: ["offer_booking"] });
  });

  test("Sending today: a failed gate 2 waits for an owner's choice; Change the offer opens round 2; Pause run and Resume run; axe at 1440 and 390", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/prospecting/sending`);
    await expect(page.getByText(/^Gate 2 failed: 1 positive reply and 0 booked calls in 1,000 sends .* holds at its cap until an owner chooses what happens next\.$/)).toBeVisible();
    const choice = page.getByRole("group", { name: /What happens next for/ });
    await expect(choice.getByRole("radio")).toHaveCount(3);
    await expect(choice).toContainText("About 24 person-hours once (about 71 leads at 20 minutes each, an estimate), about $600 at $25 an hour.");
    await bothWidths(page, "sending-gate2", async () => {
      await expect(choice).toBeVisible();
    });
    // EN488 M1: stop email asks first, as Retire this domain does; Cancel keeps the choice open
    await choice.getByRole("radio", { name: /Stop email on this domain/ }).check();
    await page.getByRole("button", { name: "Choose" }).click();
    const confirm = page.getByRole("group", { name: /^Stop email on / });
    await expect(confirm).toContainText("for good? Prospecting email from it stays off, and this cannot be undone.");
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await expect(confirm).toBeHidden();
    expect(retired()).toBe(false); // EN490: Cancel keeps the domain
    await choice.getByRole("radio", { name: /Change the offer and send another 1,000/ }).check();
    await page.getByRole("button", { name: "Choose" }).click();
    await expect(page.getByText("first emails of every run leave out the online booking offer. Gate 2 is judged again on the next 1,000 sends.", { exact: false }))
      .toBeVisible({ timeout: PAGE_LOAD_MS }); // EN488 M2, M3
    await expect(page.getByRole("heading", { name: "Gate 2, round 2: 0 of 1,000 sends" })).toBeVisible();
    expect(localQuery<{ choice: string; phrase: string }>(`select choice, choice_phrase as phrase from public.outreach_gates where domain_id = ${domainId} and gate = 2`))
      .toEqual([{ choice: "new_offer", phrase: "offer_booking" }]);

    // Pause a run, then resume it
    const runs = page.getByRole("list", { name: "Running and paused runs" });
    await runs.getByRole("button", { name: `Pause ${RUN}` }).click();
    await expect(runs).toContainText("Paused by a person. Its run is off: nothing sends and no new leads are found.", { timeout: PAGE_LOAD_MS });
    expect(localQuery<{ status: string }>(`select status from public.outbound_runs where id = ${runId}`)[0]!.status).toBe("paused");
    await bothWidths(page, "sending-paused-run", async () => {
      await expect(runs).toBeVisible();
    });
    await runs.getByRole("button", { name: `Resume ${RUN}` }).click();
    await expect(runs).toContainText("Running", { timeout: PAGE_LOAD_MS });
    expect(localQuery<{ status: string }>(`select status from public.outbound_runs where id = ${runId}`)[0]!.status).toBe("running");
  });

  // fix round 3 (EN490): round 2 is pending, so an owner may stop email on the domain instead; it asks first, as the choice does
  test("Sending today: Stop email on a pending round asks first; Cancel keeps the domain, Stop email for good retires it", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/prospecting/sending`);
    await expect(page.getByRole("heading", { name: "Gate 2, round 2: 0 of 1,000 sends" })).toBeVisible();
    const confirm = page.getByRole("group", { name: /^Stop email on / });
    await page.getByRole("button", { name: "Stop email on this domain" }).click();
    await expect(confirm).toContainText("for good? Prospecting email from it stays off, and this cannot be undone.");
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await expect(confirm).toBeHidden();
    expect(retired()).toBe(false);
    await page.getByRole("button", { name: "Stop email on this domain" }).click();
    await confirm.getByRole("button", { name: "Stop email for good" }).click();
    await expect(page.getByText(/^An owner stopped email on this domain on .+: prospecting email from it is off for good\. Replies are still read\.$/))
      .toBeVisible({ timeout: PAGE_LOAD_MS });
    expect(retired()).toBe(true);
    await expect(page.getByRole("button", { name: "Stop email on this domain" })).toHaveCount(0);
  });

  test("an ai-agency account that is not Trifecta's own has no Results: 404 at its address", async ({ page }) => {
    await loginWithMfa(page, owner);
    const response = await page.goto(`/clients/${otherId}/prospecting/results`);
    expect(response?.status()).toBe(404);
  });
});
