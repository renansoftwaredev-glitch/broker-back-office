import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa, PAGE_LOAD_MS } from "./helpers";
import { createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp, makePlatformOwner, putOnPlan, restorePlatformOwner } from "./users";

// The Replies board (Task R6d-1; lead engine spec rev 8 R6d; the approved mock design/mocks/r6/replies.html) in Trifecta's own account (an
// internal ai-agency account of the agency the platform setting names, for this file), from fixtures (what the poll writes: replies with their
// mailbox and label, a bounce on its send, a spam pause): no replies yet with a mailbox we can't read; then Needs you with the 2-business-hour
// clock (no business hours: 2 hours flat), the email each answers and the reply; a person's label, which acts at once (not interested blocks
// the address) and moves the reply to Closed; Waiting on them; a spam reply that paused a mailbox; Closed with what each label did and an
// address that bounced. axe at 1440 and 390 px, nothing sideways at 390. 404 in an account that is not Trifecta's own.
// Task R6d-2: the yes flow on a prospect's positive reply: "Draft the answer" makes the deal at Replied / Interested and the full audit with
// optional tasks, and drafts the answer (both checks; the agency is a demo for that test, so no model is called and nothing leaves); the
// answer in Needs you with Send only once both passed; its editor (no Approve: it is sent from Replies); Send through the gate in the reply's
// thread, which moves the reply to Waiting on them; then the prospect books with a one-time link and the booked step says "Video call:
// <link>, or call us at <number>" (EN425), and the board shows it Booked. A "not now" reply says the day it asked us to wait until.
// Screenshots of the answer in Needs you, its editor and the booking confirmation at 1440 and 390 (the ledger's design record).
const ownerEmail = "e2e-outreach-replies-owner@example.com";
const OWN = "E2E Replies Trifecta";
const OTHER = "E2E Replies AI Agency Client";
const DOMAIN = "e2e-replies-outreach.example";
let owner: Credentials;
let clientId = 0;
let ownerBefore: number | null = null;
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/r6d-2"; // the ledger's design record: never staged
const SHOTS_R6F = ".superpowers/sdd/2026-10-09-automation-engine/design/built/r6f-1";
const MEETING = "https://meet.example.test/trifecta-discovery";
// a statement that returns no rows (a function re-created), as the superuser: localQuery reads rows as JSON (winback.spec.ts's)
const localStatement = (sql: string) =>
  execFileSync(process.execPath, ["node_modules/supabase/dist/supabase.js", "db", "query", "--local", "--agent", "no", sql], { encoding: "utf8", stdio: "pipe" });
// the send window stood in for (open) for the answer's test, as the integration tests do, and put back after
const WINDOW = readFileSync(join(process.cwd(), "supabase/migrations/20261027064349_outreach_gate.sql"), "utf8")
  .match(/create function private\.outreach_window_opens[\s\S]*?\r?\n\$\$;\r?\n/)![0]
  .replace("create function", "create or replace function");

const noSidewaysScroll = async (page: Page) =>
  expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), { message: "the Replies board does not scroll sideways at 390 px" }).toBe(true);

test.describe.serial("Replies", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(OWN);
    await deleteClientsNamed(OTHER);
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, OWN, "ai-agency");
    await putOnPlan(clientId, { internal: true });
    ownerBefore = await makePlatformOwner(clientId);
    // the account's outreach mailboxes: Dana's reads, Priya's is paused by a spam reply, Jordan's can't be read; no business hours (2 hours flat)
    localQuery(`delete from public.client_business_hours where client_id = ${clientId} returning client_id`);
    localQuery(`with d as (insert into public.sender_domains (client_id, domain, records) values (${clientId}, '${DOMAIN}', '{"mx": true, "spf": true, "dkim": true, "dmarc": "none"}') returning id)
      insert into public.sender_mailboxes (client_id, domain_id, first_name, last_name, address, status, readable, connected_at, last_poll_at, paused_reason, paused_kind)
      select ${clientId}, d.id, v.f, v.l, v.a || '@${DOMAIN}', 'connected', v.r, now() - interval '30 days', '2026-10-27 15:20:00+00', v.p, case when v.p is not null then 'spam_reply' end
      from d, (values ('Dana', 'Reyes', 'dana', true, null), ('Priya', 'Nand', 'priya', true, 'A reply called our email spam.'), ('Jordan', 'Hale', 'jordan', false, null)) v (f, l, a, r, p)
      returning id`);
  });
  test.afterAll(async () => {
    await restorePlatformOwner(ownerBefore, ownerEmail);
    await deleteClientsNamed(OWN);
    await deleteClientsNamed(OTHER);
    await deleteUserByEmail(ownerEmail);
  });

  test("no replies yet: what was sent, and a mailbox we can't read says so with Reconnect; axe", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/prospecting/replies`);
    await hydrated(page);
    await expect(page.getByRole("heading", { name: "Replies", level: 1 })).toBeVisible();
    await expect(page.getByText("No replies yet", { exact: true })).toBeVisible();
    await expect(page.getByText("0 prospecting emails sent so far. Replies, bounces and stop requests show here within 5 minutes of arriving.")).toBeVisible();
    const alert = page.getByRole("status").filter({ hasText: `jordan@${DOMAIN}` });
    await expect(alert).toContainText(`We can't read jordan@${DOMAIN} since Oct 27, 2026`);
    await expect(alert).toContainText("Replies to it show here once it is reconnected: it is read again from where it stopped, up to 30 days back. Sending from it is held meanwhile.");
    await expect(alert.getByRole("link", { name: "Reconnect" })).toHaveAttribute("href", `/clients/${clientId}/settings/sending`);
    await axe(page);
  });

  test("Needs you, a person's label, Waiting on them, a spam pause and Closed; axe at 1440 and 390", async ({ page }) => {
    const me = localQuery<{ id: string }>(`select id from auth.users where email = '${ownerEmail}'`)[0]!.id;
    // the prospects, each emailed 3 days ago from its mailbox, and their newest replies (what the poll stores), minutes ago
    localQuery(`with v (company, first, label, box, ago, body) as (values
        ('Copperline Mechanical', 'Dee', 'question', 'dana', 30, 'Sure, what did you find? We''ve been meaning to redo the website before spring.'),
        ('Anchor Line Plumbing', 'Marco', 'wants_time', 'dana', 10, 'Can you do Thursday morning? Before 11 if possible.'),
        ('Banyan Comfort', 'Sheryl', 'interested', 'dana', 180, 'Yes, send it over. We lose calls on weekends.'),
        ('Harbor Air', 'Maria', null, 'dana', 5, 'Who is this?'),
        ('Coquina Plumbing', 'Luis', 'question', 'dana', 2880, 'What did you see?'),
        ('Bayou Bend Plumbing', 'Wade', 'not_now', 'dana', 1440, 'Write again in February.'),
        ('Gulfside Plumbing', 'Gus', 'spam', 'priya', 60, 'This is spam. Remove us and don''t email again.'),
        ('Sea Oat Air', 'Kim', 'not_interested', 'dana', 300, 'Thanks, not for us.'),
        ('Tidepool Plumbing', 'Tess', 'wrong_person', 'dana', 400, 'Wrong person, sorry.'),
        ('Pinfish HVAC', 'Paul', 'out_of_office', 'dana', 500, 'I am out of the office until Monday.'),
        ('Bramble Pipe and Drain', 'Andre', 'stop', 'dana', 600, 'Stop.'),
        ('Mangrove Air', 'Rosa', 'not_now', 'dana', 700, 'Not now. Stop by the shop in spring.'),
        ('Sandbar Heating', 'Hal', 'stop', 'dana', 800, 'Stop.'),
        ('Pinecrest Cooling', 'Pat', 'bounce', 'dana', 0, null)),
      co as (insert into public.companies (client_id, name, domain) select ${clientId}, v.company, lower(regexp_replace(v.company, '[^A-Za-z]', '', 'g')) || '.example' from v returning id, name, domain),
      k as (insert into public.contacts (client_id, first_name, email, company_id) select ${clientId}, v.first, lower(v.first) || '@' || co.domain, co.id from v join co on co.name = v.company
            returning id, company_id, first_name),
      s as (insert into public.messages (client_id, contact_id, channel, direction, purpose, status, provider, provider_id, subject, body, mailbox_id, content_sha256, created_at,
                                         bounced_at, bounce_code)
            select ${clientId}, k.id, 'email', 'out', 'outreach', 'sent', 'gmail', 'e2e-send-' || k.id, 'Question about booking at ' || co.name,
                   'Hi ' || k.first_name || ',' || chr(10) || chr(10) || 'We looked at ' || co.domain || ' on Monday: there is no way to book online.', b.id,
                   encode(sha256(convert_to('e2e-replies-' || k.id, 'UTF8')), 'hex'), now() - interval '3 days',
                   case when v.label = 'bounce' then now() - interval '2 days' end, case when v.label = 'bounce' then 'GMAIL_BOUNCED' end
            from k join co on co.id = k.company_id join v on v.company = co.name join public.sender_mailboxes b on b.client_id = ${clientId} and b.address = v.box || '@${DOMAIN}'
            returning contact_id, mailbox_id)
      insert into public.messages (client_id, contact_id, channel, direction, status, provider, provider_id, subject, body, mailbox_id, reply_label, label_by, created_at)
      select ${clientId}, k.id, 'email', 'in', 'received', 'gmail', 'e2e-reply-' || k.id, 'Re: Question', v.body, s.mailbox_id, v.label, case when v.label = 'stop' then 'rule' when v.label is not null then 'model' end,
             now() - (v.ago || ' minutes')::interval
      from k join co on co.id = k.company_id join v on v.company = co.name join s on s.contact_id = k.id where v.label is distinct from 'bounce'
      returning id`);
    // the stop words blocked Andre's address (fix round 1: an owner may lift it)
    localQuery(`select private.outreach_block_write('client', ${clientId}, 'email', 'andre@bramblepipeanddrain.example', 'stop_reply')`);
    // fix round 2 (EN470 Z7): the stop words read Rosa's reply as stop, and a person relabelled it Not now; the block stands
    localQuery(`select private.outreach_block_write('client', ${clientId}, 'email', 'rosa@mangroveair.example', 'stop_reply')`);
    // EN472 W3: Hal's stop-word block, and a person's Do not contact on the same address: no lift, and the board says why
    localQuery(`select private.outreach_block_write('client', ${clientId}, 'email', 'hal@sandbarheating.example', 'stop_reply'),
      private.outreach_block_write('client', ${clientId}, 'email', 'hal@sandbarheating.example', 'manual')`);
    localQuery(`with m as (update public.messages set label_by = 'person' where client_id = ${clientId} and body = 'Not now. Stop by the shop in spring.' returning id)
      insert into public.audit_log (agency_id, client_id, action, object_type, object_id, before, after)
      select c.agency_id, c.id, 'outreach.reply_labelled', 'message', m.id::text, '{"label": "stop", "by": "rule"}', '{"label": "not_now"}' from m, public.clients c
      where c.id = ${clientId} returning id`);
    // the owner answered Coquina yesterday (by hand); the sequence's own emails are never an answer
    localQuery(`insert into public.messages (client_id, contact_id, channel, direction, purpose, status, subject, body, sent_by, created_at)
      select ${clientId}, k.id, 'email', 'out', 'transactional', 'sent', 'Re: Question', 'Here is what we saw.', '${me}', now() - interval '1 day'
      from public.contacts k where k.client_id = ${clientId} and k.first_name = 'Luis' returning id`);

    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/prospecting/replies`);
    await hydrated(page);
    await expect(page.getByText("4 replies need an answer.")).toBeVisible();
    await expect(page.getByText("The aim is a person's answer within 2 business hours; 1 is past it.")).toBeVisible();
    const groups = page.getByRole("navigation", { name: "Reply groups" });
    await expect(groups.getByRole("link")).toHaveText(["Needs you4", "Waiting on them3", "Booked0", "Closed7"]);

    // Needs you: the most urgent first, each with its clock; Banyan Comfort is past the 2 hours and open
    const list = page.getByRole("list", { name: "Replies that need an answer" });
    await expect(list.getByRole("listitem")).toHaveCount(4);
    await expect(list.getByRole("listitem").first()).toContainText("Banyan Comfort");
    await expect(list.getByRole("listitem").first()).toContainText("Past 2 business hours");
    await expect(list.getByRole("listitem").nth(1)).toContainText(/Copperline Mechanical1 h (29|30) min left/);
    await expect(list.getByRole("listitem").nth(3)).toContainText("Not labelled yet");
    await expect(page.getByRole("heading", { name: "Banyan Comfort", level: 3 })).toBeVisible();
    await list.getByRole("link", { name: /Copperline Mechanical/ }).click();
    const open = page.getByRole("article", { name: "Copperline Mechanical" });
    await expect(open).toContainText("Dee, at dee@copperlinemechanical.example");
    await expect(open).toContainText(/1 h (29|30) min left to answer/);
    await expect(open).toContainText("Follow-ups stopped");
    await expect(open.getByText("Dana Reyes")).toBeVisible();
    await open.getByText("the email they answered").click();
    await expect(open).toContainText("Question about booking at Copperline Mechanical");
    await expect(open).toContainText("Sure, what did you find? We've been meaning to redo the website before spring.");
    await expect(open).toContainText("Replies from prospects are never answered automatically. A person sends every answer.");
    await expect(open.getByLabel("Label", { exact: true })).toHaveValue("question");

    // Waiting on them, the spam pause, Closed
    const waiting = page.getByRole("region", { name: /Waiting on them/ });
    await expect(waiting.getByRole("listitem").filter({ hasText: "Coquina Plumbing" })).toContainText(/Answer sent .* by you\. No reply yet\./);
    await expect(waiting.getByRole("listitem").filter({ hasText: "Bayou Bend Plumbing" })).toContainText("Asked us to write again later.");
    // fix round 2 (EN470 Z7): a relabelled rule stop says its block stands, and an owner may lift it
    const mangrove = waiting.getByRole("listitem").filter({ hasText: "Mangrove Air" });
    await expect(mangrove).toContainText("Blocked by the stop words");
    await expect(mangrove.getByRole("button", { name: "Not a stop? Lift the block" })).toBeVisible();
    await expect(waiting.getByRole("listitem").filter({ hasText: "Bayou Bend Plumbing" })).not.toContainText("Blocked by the stop words");
    await expect(page.getByRole("region", { name: /Booked/ })).toContainText("No call booked from a reply yet.");
    const spam = page.getByRole("region", { name: /A spam reply that paused a mailbox/ });
    await expect(spam).toContainText(`The sender is blocked for every account, and priya@${DOMAIN} is paused until a person reviews it.`);
    await expect(spam.getByRole("link", { name: "Review the mailbox" })).toHaveAttribute("href", `/clients/${clientId}/prospecting/sending`);
    await expect(spam).toContainText("its block for every account is lifted, unless another reply or an erasure still asks for it."); // EN470 Z9
    const closed = page.getByRole("region", { name: /Closed, by label/ });
    await expect(closed.getByRole("listitem").filter({ hasText: "Sea Oat Air" })).toContainText("Never emailed again by any run. The lead ends.");
    await expect(closed.getByRole("listitem").filter({ hasText: "Pinfish HVAC" })).toContainText("An automatic answer: the sequence goes on.");
    const bramble = closed.getByRole("listitem").filter({ hasText: "Bramble Pipe and Drain" });
    await expect(bramble).toContainText("Said stop. The address is blocked for good before the next send.");
    await expect(bramble).toContainText(/Andre replied .*, read as stop by the stop words/); // fix round 1 (EN468 Y6): a stop shows its text
    const sandbar = closed.getByRole("listitem").filter({ hasText: "Sandbar Heating" });
    await expect(sandbar).toContainText("No lift: this address is blocked for another reason too. Added to Do not contact by a person."); // EN472 W3
    await expect(sandbar.getByRole("button", { name: "Not a stop? Lift the block" })).toHaveCount(0);
    await expect(spam.getByLabel("Label", { exact: true })).toHaveValue("spam"); // fix round 1 (EN468 Y4): the spam card's label form
    await expect(closed.getByRole("listitem").filter({ hasText: "Pinecrest Cooling" })).toContainText("The address no longer exists. Counted toward the mailbox's bounces");
    await axe(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await noSidewaysScroll(page);
    await axe(page);
    await page.setViewportSize({ width: 1440, height: 900 });

    // fix round 1 (review Y14): spam asks first, saying what it does; Cancel saves nothing
    await open.getByLabel("Label", { exact: true }).selectOption("spam");
    await open.getByRole("button", { name: "Save label" }).click();
    const ask = open.getByRole("group", { name: "Confirm the label for Copperline Mechanical" });
    await expect(ask).toContainText("Its address is blocked for every account, and its mailbox is paused until a person resumes it.");
    await ask.getByRole("button", { name: "Cancel" }).click();
    await expect(ask).toHaveCount(0);
    // a person's label acts at once: not interested blocks the address for every run, and the reply moves to Closed
    await open.getByLabel("Label", { exact: true }).selectOption("not_interested");
    await open.getByRole("button", { name: "Save label" }).click();
    await expect(page.getByText("3 replies need an answer.")).toBeVisible({ timeout: PAGE_LOAD_MS });
    await expect(closed.getByRole("listitem").filter({ hasText: "Copperline Mechanical" })).toContainText("Never emailed again by any run.");
    expect(localQuery<{ source: string | null }>(`select private.outreach_blocked(${clientId}, 'dee@copperlinemechanical.example', null, '+12125550100') as source`)[0]!.source).toBe("not_interested");
    expect(localQuery<{ n: number }>(`select count(*)::int as n from public.audit_log where client_id = ${clientId} and action = 'outreach.reply_labelled' and after ->> 'label' = 'not_interested'`)[0]!.n).toBe(1);

    // fix round 1 (EN468 Y6 + Q2): the owner lifts the block the stop words wrote, with what the reply really says; it moves to Needs you
    await bramble.getByRole("button", { name: "Not a stop? Lift the block" }).click();
    const lift = bramble.getByRole("form", { name: "Lift the stop for Bramble Pipe and Drain" });
    await expect(lift).toContainText("Lift only if the reply was not a request to stop.");
    await lift.getByLabel("What the reply says").selectOption("interested");
    await lift.getByRole("button", { name: "Lift the block" }).click();
    await expect(page.getByText("4 replies need an answer.")).toBeVisible({ timeout: PAGE_LOAD_MS });
    await expect(list.getByRole("link", { name: /Bramble Pipe and Drain/ })).toBeVisible();
    expect(localQuery<{ source: string | null }>(`select private.outreach_blocked(${clientId}, 'andre@bramblepipeanddrain.example', null, '+12125550100') as source`)[0]!.source).toBeNull();
    expect(localQuery<{ n: number }>(`select count(*)::int as n from public.audit_log where client_id = ${clientId} and action = 'outreach.stop_lifted'`)[0]!.n).toBe(1);
  });

  test("the yes flow: the drafted answer in Needs you, its editor, Send in the thread, and the booked call's confirmation; axe at 1440 and 390", async ({ page, browser }) => {
    test.setTimeout(240_000);
    const me = localQuery<{ id: string }>(`select id from auth.users where email = '${ownerEmail}'`)[0]!.id;
    const agency = localQuery<{ id: number }>(`select agency_id as id from public.clients where id = ${clientId}`)[0]!.id;
    // the account: its booking slug, its number, its postal address; Dana's mailbox is the owner's; a discovery calendar (video, its fixed
    // meeting link) bookable every day; a running run that books it; and a prospect, Osprey Air, emailed from Dana's mailbox, who replied
    localQuery(`update public.clients set booking_slug = 'e2e-replies-trifecta' where id = ${clientId} returning id`);
    localQuery(`update public.locations set phone = '+18135550142' where client_id = ${clientId} returning id`);
    localQuery(`insert into public.messaging_settings (client_id, postal_address) values (${clientId}, '100 Main St, Tampa, FL 33602')
      on conflict (client_id) do update set postal_address = excluded.postal_address returning client_id`);
    localQuery(`update public.sender_mailboxes set person_id = '${me}' where client_id = ${clientId} and address = 'dana@${DOMAIN}' returning id`);
    const schedule = localQuery<{ id: number }>(`insert into public.availability_schedules (client_id, owner_user_id, name, timezone) values (${clientId}, '${me}', 'Week', 'America/New_York') returning id`)[0]!.id;
    localQuery(`insert into public.availability_rules (client_id, schedule_id, weekday, opens, closes) select ${clientId}, ${schedule}, d, '00:00', '23:30' from generate_series(0, 6) d returning id`);
    const calendar = localQuery<{ id: number }>(`insert into public.calendars (client_id, name, slug, type, owner_user_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead, location_kind, location_text)
      values (${clientId}, 'Discovery call', 'discovery-call', 'personal', '${me}', 30, 30, 0, 30, 'video', '${MEETING}') returning id`)[0]!.id;
    localQuery(`insert into public.calendar_members (client_id, calendar_id, user_id, schedule_id) values (${clientId}, ${calendar}, '${me}', ${schedule}) returning calendar_id`);
    const run = localQuery<{ id: number }>(`insert into public.outbound_runs (client_id, kind, name, status, email_mode, created_by, calendar_id)
      values (${clientId}, 'prospecting', 'Tampa HVAC', 'running', 'by_hand', '${me}', ${calendar}) returning id`)[0]!.id;
    const [osprey] = localQuery<{ contact: number; lead: number; reply: number }>(`
      with co as (insert into public.companies (client_id, name, domain) values (${clientId}, 'Osprey Air', 'ospreyair.example') returning id),
      k as (insert into public.contacts (client_id, first_name, email, timezone, company_id) select ${clientId}, 'Nell', 'nell@ospreyair.example', 'America/New_York', co.id from co returning id, company_id),
      b as (select id from public.sender_mailboxes where client_id = ${clientId} and address = 'dana@${DOMAIN}'),
      l as (insert into public.outbound_leads (client_id, run_id, company_id, contact_id, state, email, address_source, mailbox_id)
            select ${clientId}, ${run}, k.company_id, k.id, 'contacted', 'nell@ospreyair.example', 'site', b.id from k, b returning id, contact_id),
      a as (insert into public.business_audits (client_id, company_id, url, mode, status) select ${clientId}, k.company_id, 'https://ospreyair.example/', 'light', 'auto_done' from k returning id, company_id),
      e as (insert into public.business_audit_evidence (client_id, audit_id, check_key, kind, pages, captured_at)
            select ${clientId}, a.id, 'booking', 'pages_read', array['https://ospreyair.example/'], now() - interval '1 day' from a returning id, audit_id),
      f as (insert into public.business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, evidence_ids, measured_at)
            select ${clientId}, a.id, a.company_id, 'booking', 'no_online_booking', 'lack', 3, 'We did not find a way to book online on the pages we read.', array[e.id], now() - interval '1 day'
            from a join e on e.audit_id = a.id returning id),
      s as (insert into public.messages (client_id, contact_id, channel, direction, purpose, status, provider, provider_id, subject, body, mailbox_id, content_sha256, created_at)
            select ${clientId}, k.id, 'email', 'out', 'outreach', 'sent', 'gmail', 'e2e-osprey-send', 'About the Osprey Air website', 'Hi Nell,', b.id,
                   encode(sha256(convert_to('e2e-osprey', 'UTF8')), 'hex'), now() - interval '2 days' from k, b returning id),
      r as (insert into public.messages (client_id, contact_id, channel, direction, status, provider, provider_id, subject, body, mailbox_id, reply_label, label_by, created_at)
            select ${clientId}, k.id, 'email', 'in', 'received', 'gmail', 'e2e-osprey-reply', 'Re: About the Osprey Air website', 'Yes, please send what you found. Mornings work best.', b.id,
                   'interested', 'model', now() - interval '20 minutes' from k, b, s returning id),
      -- Task R6f-1 (carry C248): its sender's address hash, as the poll keeps it (an answer goes only to that address)
      o as (insert into private.outreach_reply_origin (client_id, message_id, email_sha256)
            select ${clientId}, r.id, private.email_hash(private.email_canonical('nell@ospreyair.example')) from r returning message_id),
      _ as (select (select count(*) from f) + (select count(*) from o))
      select k.id as contact, l.id as lead, r.id as reply from k, l, r`);
    // the footer's unsubscribe link on the domain's own alias (an https address: the app here is on http, which the gate never takes for a link)
    localQuery(`update public.sender_domains set links_aligned_at = now() where client_id = ${clientId} and domain = '${DOMAIN}' returning id`);
    localStatement("create or replace function private.outreach_window_opens(p_at timestamptz, p_zone text) returns timestamptz language sql as $$ select null::timestamptz $$");
    localQuery(`update public.agencies set is_demo = true where id = ${agency} returning id`); // no model is called and nothing leaves: a demo's checks and sends
    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      await loginWithMfa(page, owner);
      await page.goto(`/clients/${clientId}/prospecting/replies?reply=${osprey!.reply}#open-reply`);
      await hydrated(page);
      const open = page.getByRole("article", { name: "Osprey Air" });
      const answer = open.getByRole("region", { name: /^Your answer/ });
      await expect(answer).toContainText("No answer is drafted yet. Drafting it makes their deal in Sales and starts the full site check too.");
      await answer.getByRole("button", { name: "Draft the answer" }).click();
      await expect(answer.getByText("Both checks passed.")).toBeVisible({ timeout: PAGE_LOAD_MS });
      await expect(answer).toContainText("Your answer, from Dana Reyes");
      await expect(answer).toContainText("Re: About the Osprey Air website");
      await expect(answer).toContainText("Hi Nell,");
      await expect(answer).toContainText("Thanks for getting back to me.");
      await expect(answer).toContainText("We did not find a way to book online on the pages we read.");
      await expect(answer).toContainText("Send adds a link that books one call on the run's calendar (it works once, for 7 days), then the footer.");
      // the deal at Replied / Interested, the owner's; the full audit's person tasks the owner's and optional (EN428 C28)
      expect(localQuery<{ stage: string; owner: string }>(`select s.key as stage, o.owner_user_id::text as owner from public.outbound_leads l join public.opportunities o on o.id = l.opportunity_id
        join public.pipeline_stages s on s.id = o.stage_id where l.id = ${osprey!.lead}`)).toEqual([{ stage: "replied", owner: me }]);
      expect(localQuery<{ optional: boolean; by: string }>(`select tasks_optional as optional, requested_by::text as by from public.business_audits
        where client_id = ${clientId} and mode = 'full' and company_id = (select company_id from public.outbound_leads where id = ${osprey!.lead})`)).toEqual([{ optional: true, by: me }]);
      await axe(page);
      await open.screenshot({ path: `${SHOTS}/answer-needs-you-1440.png` });

      // its editor: R6b-4's rows, the booking link and the footer added at Send, no Approve
      await answer.getByRole("link", { name: "Edit" }).click();
      await expect(page.getByRole("heading", { name: "Answer to Osprey Air", level: 1 })).toBeVisible({ timeout: PAGE_LOAD_MS });
      await hydrated(page);
      await expect(page.getByText("Booking link, added when it sends (not editable):")).toBeVisible();
      await expect(page.getByText(/It is sent from Replies once both checks pass\./)).toBeVisible();
      await expect(page.getByRole("button", { name: "Approve" })).toHaveCount(0);
      await axe(page);
      await page.screenshot({ path: `${SHOTS}/answer-editor-1440.png`, fullPage: true });
      await page.setViewportSize({ width: 390, height: 844 });
      await noSidewaysScroll(page);
      await axe(page);
      await page.screenshot({ path: `${SHOTS}/answer-editor-390.png`, fullPage: true });
      await page.getByRole("link", { name: "Replies", exact: true }).first().click();
      await expect(open).toBeVisible({ timeout: PAGE_LOAD_MS });
      await hydrated(page);
      await noSidewaysScroll(page);
      await axe(page);
      await open.screenshot({ path: `${SHOTS}/answer-needs-you-390.png` });

      // Send goes through the gate (C227): the one-time link must be on the app's own https address, and this app runs on http, so the gate
      // refuses it and the card says why; with no calendar on the run there is no link, and the answer goes
      await page.setViewportSize({ width: 1440, height: 900 });
      await answer.getByRole("button", { name: "Send" }).click();
      await expect(answer).toContainText("Not sent: an answer goes only to a reply from this prospect, from the mailbox that got it, in its thread, with a one-time link of the run's calendar.",
        { timeout: PAGE_LOAD_MS });
      localQuery(`update public.outbound_runs set calendar_id = null where id = ${run} returning id`);
      await page.reload();
      await hydrated(page);
      await expect(answer).toContainText("Send adds the footer. No booking link: the run has no calendar whose booking page is on.");
      await answer.getByRole("button", { name: "Send" }).click();
      await expect(page.getByRole("status").filter({ hasText: "Answer to Osprey Air recorded as sent. This is demo data, so nothing left the app." })).toBeVisible({ timeout: PAGE_LOAD_MS });
      const waiting = page.getByRole("region", { name: /Waiting on them/ });
      await expect(waiting.getByRole("listitem").filter({ hasText: "Osprey Air" })).toContainText(/Answer sent .* by you\. No reply yet\./, { timeout: PAGE_LOAD_MS });
      expect(localQuery<{ n: number }>(`select count(*)::int as n from public.messages m join public.outreach_checks c on c.id = m.check_id
        where m.contact_id = ${osprey!.contact} and m.purpose = 'outreach' and m.status = 'demo' and c.kind = 'answer'`)).toEqual([{ n: 1 }]); // a demo agency's send: recorded, never handed to Gmail
      localQuery(`update public.outbound_runs set calendar_id = ${calendar} where id = ${run} returning id`); // the run books this calendar again

      // the prospect books with a one-time link of the run's calendar: the confirmation is a video call, or they call us (EN425)
      const token = "e2eRepliesOspreyBookingLink0123456789abcdef"; // 43 characters, as the server's are
      localQuery(`insert into private.booking_once (token_hash, client_id, calendar_id, contact_id, expires_at)
        values (sha256(convert_to('${token}', 'UTF8')), ${clientId}, ${calendar}, ${osprey!.contact}, now() + interval '7 days') returning client_id`);
      localQuery("delete from private.booking_hits returning id");
      // the prospect's own browser (signed out, in New York), as booking-after.spec.ts books
      const visitor = await browser.newContext({ timezoneId: "America/New_York", viewport: { width: 1440, height: 900 } });
      try {
        const book = await visitor.newPage();
        await book.goto(`${new URL(page.url()).origin}/b/t/${token}`);
        await expect(book).toHaveURL(/tz=America%2FNew_York/);
        await hydrated(book);
        const loaded = Date.now();
        await book.getByRole("grid").getByRole("button", { name: /, (open|selected)$/ }).first().click();
        const time = book.getByRole("group", { name: /Morning|Afternoon|Evening/ }).first().getByRole("button").first();
        const label = (await time.innerText()).trim();
        await time.click();
        await book.getByRole("button", { name: `Continue with ${label}` }).click();
        await book.getByLabel("Full name").fill("Nell Hart");
        await book.getByLabel("Mobile phone").fill("(813) 555-0177");
        await book.getByLabel("Email", { exact: true }).fill("nell@ospreyair.example");
        await new Promise((resolve) => setTimeout(resolve, Math.max(0, 3_000 - (Date.now() - loaded))));
        await book.getByRole("button", { name: "Book this time" }).click();
        await expect(book.getByRole("heading", { name: "You're booked" })).toBeVisible({ timeout: PAGE_LOAD_MS });
        const where = book.locator("dl").filter({ hasText: "Where" });
        await expect(where).toContainText(`Video call: ${MEETING}, or call us at (813) 555-0142`);
        await expect(where.getByRole("link", { name: MEETING })).toHaveAttribute("href", MEETING);
        await axe(book);
        await book.screenshot({ path: `${SHOTS}/booking-confirmation-1440.png`, fullPage: true });
        await book.setViewportSize({ width: 390, height: 844 });
        await expect.poll(() => book.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        await axe(book);
        await book.screenshot({ path: `${SHOTS}/booking-confirmation-390.png`, fullPage: true });
      } finally {
        await visitor.close();
      }
      // the call is on their deal, with a prep task for its owner; the board shows it Booked
      expect(localQuery<{ on: boolean; prep: number }>(`select a.opportunity_id = l.opportunity_id as on,
          (select count(*)::int from public.tasks t where t.engine_key = 'outreach_prep:' || a.id and t.assignee_user_id = '${me}') as prep
        from public.appointments a, public.outbound_leads l where a.contact_id = ${osprey!.contact} and l.id = ${osprey!.lead}`)).toEqual([{ on: true, prep: 1 }]);
      await page.goto(`/clients/${clientId}/prospecting/replies`);
      await hydrated(page);
      await expect(page.getByRole("region", { name: /Booked/ }).getByRole("listitem").filter({ hasText: "Osprey Air" })).toContainText("Call booked for");
    } finally {
      localQuery(`update public.agencies set is_demo = false where id = ${agency} returning id`);
      localStatement(WINDOW);
    }
  });

  // Task R6f-1 (carry C244): an answer the gate held (the window shut) goes by itself when the window opens; the card says so and offers
  // Cancel the later send in place of Send; cancelled, Send is back. axe at 1440 and 390, nothing sideways at 390.
  test("a held answer: Send when the window opens, and Cancel the later send; axe at 1440 and 390", async ({ page }) => {
    test.setTimeout(180_000);
    const me = localQuery<{ id: string }>(`select id from auth.users where email = '${ownerEmail}'`)[0]!.id;
    const agency = localQuery<{ id: number }>(`select agency_id as id from public.clients where id = ${clientId}`)[0]!.id;
    // the account's postal address and link alias; Dana's mailbox is the owner's; a run with no calendar (so Send adds no link); and a
    // prospect, Pelican Air, emailed from Dana's mailbox, who replied
    localQuery(`insert into public.messaging_settings (client_id, postal_address) values (${clientId}, '100 Main St, Tampa, FL 33602')
      on conflict (client_id) do update set postal_address = excluded.postal_address returning client_id`);
    localQuery(`update public.sender_mailboxes set person_id = '${me}' where client_id = ${clientId} and address = 'dana@${DOMAIN}' returning id`);
    localQuery(`update public.sender_domains set links_aligned_at = now() where client_id = ${clientId} and domain = '${DOMAIN}' returning id`);
    const run = localQuery<{ id: number }>(`insert into public.outbound_runs (client_id, kind, name, status, email_mode, created_by)
      values (${clientId}, 'prospecting', 'Sarasota HVAC', 'running', 'by_hand', '${me}') returning id`)[0]!.id;
    const [pelican] = localQuery<{ reply: number }>(`
      with co as (insert into public.companies (client_id, name, domain) values (${clientId}, 'Pelican Air', 'pelicanair.example') returning id),
      k as (insert into public.contacts (client_id, first_name, email, timezone, company_id) select ${clientId}, 'Nora', 'nora@pelicanair.example', 'America/New_York', co.id from co returning id, company_id),
      b as (select id from public.sender_mailboxes where client_id = ${clientId} and address = 'dana@${DOMAIN}'),
      l as (insert into public.outbound_leads (client_id, run_id, company_id, contact_id, state, email, address_source, mailbox_id)
            select ${clientId}, ${run}, k.company_id, k.id, 'contacted', 'nora@pelicanair.example', 'site', b.id from k, b returning id),
      a as (insert into public.business_audits (client_id, company_id, url, mode, status) select ${clientId}, k.company_id, 'https://pelicanair.example/', 'light', 'auto_done' from k returning id, company_id),
      e as (insert into public.business_audit_evidence (client_id, audit_id, check_key, kind, pages, captured_at)
            select ${clientId}, a.id, 'booking', 'pages_read', array['https://pelicanair.example/'], now() - interval '1 day' from a returning id, audit_id),
      f as (insert into public.business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, evidence_ids, measured_at)
            select ${clientId}, a.id, a.company_id, 'booking', 'no_online_booking', 'lack', 3, 'We did not find a way to book online on the pages we read.', array[e.id], now() - interval '1 day'
            from a join e on e.audit_id = a.id returning id),
      s as (insert into public.messages (client_id, contact_id, channel, direction, purpose, status, provider, provider_id, subject, body, mailbox_id, content_sha256, created_at)
            select ${clientId}, k.id, 'email', 'out', 'outreach', 'sent', 'gmail', 'e2e-pelican-send', 'About the Pelican Air website', 'Hi Nora,', b.id,
                   encode(sha256(convert_to('e2e-pelican', 'UTF8')), 'hex'), now() - interval '2 days' from k, b returning id),
      r as (insert into public.messages (client_id, contact_id, channel, direction, status, provider, provider_id, subject, body, mailbox_id, reply_label, label_by, created_at)
            select ${clientId}, k.id, 'email', 'in', 'received', 'gmail', 'e2e-pelican-reply', 'Re: About the Pelican Air website', 'Yes, send what you found.', b.id,
                   'interested', 'model', now() - interval '10 minutes' from k, b, s returning id),
      o as (insert into private.outreach_reply_origin (client_id, message_id, email_sha256)
            select ${clientId}, r.id, private.email_hash(private.email_canonical('nora@pelicanair.example')) from r returning message_id),
      _ as (select (select count(*) from f) + (select count(*) from o) + (select count(*) from l))
      select r.id as reply from r`);
    // the window shut until an hour on: the gate holds the answer
    localStatement("create or replace function private.outreach_window_opens(p_at timestamptz, p_zone text) returns timestamptz language sql as $$ select p_at + interval '1 hour' $$");
    localQuery(`update public.agencies set is_demo = true where id = ${agency} returning id`); // no model is called and nothing leaves
    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      await loginWithMfa(page, owner);
      await page.goto(`/clients/${clientId}/prospecting/replies?reply=${pelican!.reply}#open-reply`);
      await hydrated(page);
      const open = page.getByRole("article", { name: "Pelican Air" });
      const answer = open.getByRole("region", { name: /^Your answer/ });
      await answer.getByRole("button", { name: "Draft the answer" }).click();
      await expect(answer.getByText("Both checks passed.")).toBeVisible({ timeout: PAGE_LOAD_MS });
      await answer.getByRole("button", { name: "Send" }).click();
      await expect(answer.getByRole("status").filter({ hasText: "Not sent yet: prospecting email goes Monday to Friday" }))
        .toContainText(/Send when the window opens: it goes by itself from .+, through both checks and the sending rules again\. Cancel stops that\./, { timeout: PAGE_LOAD_MS });
      // fix round (EN491 M1): no reload: the card shows the later send and Cancel works at once
      await expect(answer).toContainText(/Send when the window opens: it goes by itself from .+, through both checks and the sending rules again\. Held now: prospecting email goes Monday to Friday/);
      // fold (EN492 N3): and until when it goes by itself (3 business days after the press)
      await expect(answer).toContainText(/It goes by itself until .+; after that, press Send again\./);
      await expect(answer.getByRole("button", { name: "Send", exact: true })).toHaveCount(0);
      const cancel = answer.getByRole("button", { name: "Cancel the later send" });
      await expect(cancel).toBeEnabled();
      expect(localQuery<{ code: string; later: boolean }>(`select send_code as code, send_at > now() as later from public.outreach_checks
        where reply_message_id = ${pelican!.reply} and kind = 'answer' and superseded_by is null`)).toEqual([{ code: "OUTREACH_WINDOW", later: true }]);
      await axe(page);
      await open.screenshot({ path: `${SHOTS_R6F}/answer-held-1440.png` });
      await page.setViewportSize({ width: 390, height: 844 });
      await noSidewaysScroll(page);
      await axe(page);
      await open.screenshot({ path: `${SHOTS_R6F}/answer-held-390.png` });
      // cancelled: it no longer goes by itself, and Send is back
      await cancel.click();
      await expect(answer.getByRole("status").filter({ hasText: "The later send is cancelled. Press Send to send it yourself." })).toBeVisible({ timeout: PAGE_LOAD_MS });
      await expect(answer.getByRole("button", { name: "Send", exact: true })).toBeEnabled({ timeout: PAGE_LOAD_MS });
      await expect(answer.getByRole("button", { name: "Cancel the later send" })).toHaveCount(0);
      await expect(answer).not.toContainText("Send when the window opens");
      expect(localQuery<{ n: number }>(`select count(*)::int as n from public.outreach_checks where reply_message_id = ${pelican!.reply} and send_at is not null`)).toEqual([{ n: 0 }]);
      await noSidewaysScroll(page);
      await axe(page);
    } finally {
      localQuery(`update public.agencies set is_demo = false where id = ${agency} returning id`);
      localStatement(WINDOW);
    }
  });

  test("a not-now reply says the day it asked us to wait until, or that no date could be read (R6d-1 not built 3)", async ({ page }) => {
    // Wade's reply named February; Rosa's named no date (what the poll or a person's label stores: the day, read or the default)
    localQuery(`update public.messages set waits_until = make_date(extract(year from now())::int + 1, 2, 1) where client_id = ${clientId} and body = 'Write again in February.' returning id`);
    localQuery(`update public.messages set waits_until = (created_at at time zone 'America/New_York')::date + 30 where client_id = ${clientId} and body = 'Not now. Stop by the shop in spring.' returning id`);
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/prospecting/replies`);
    await hydrated(page);
    const waiting = page.getByRole("region", { name: /Waiting on them/ });
    const next = new Date().getFullYear() + 1;
    await expect(waiting.getByRole("listitem").filter({ hasText: "Bayou Bend Plumbing" }))
      .toContainText(`Asked us to wait until Feb 1, ${next}: nothing goes before Feb 2, ${next}, and the run's owner has a task that day to write again.`);
    await expect(waiting.getByRole("listitem").filter({ hasText: "Mangrove Air" })).toContainText("We could not read a date in the reply, so it waits the usual 30 days: nothing goes before");
  });

  test("an AI agency account that is not Trifecta's own has no Replies: 404 at its address", async ({ page }) => {
    const other = await createPackClient(owner, OTHER, "ai-agency");
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    const response = await page.goto(`/clients/${other}/prospecting/replies`);
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1, name: "We could not find that page" })).toBeVisible();
  });
});
