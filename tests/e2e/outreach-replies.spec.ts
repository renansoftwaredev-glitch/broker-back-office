import { expect, type Page, test } from "@playwright/test";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa, PAGE_LOAD_MS } from "./helpers";
import { createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp, makePlatformOwner, putOnPlan, restorePlatformOwner } from "./users";

// The Replies board (Task R6d-1; lead engine spec rev 8 R6d; the approved mock design/mocks/r6/replies.html) in Trifecta's own account (an
// internal ai-agency account of the agency the platform setting names, for this file), from fixtures (what the poll writes: replies with their
// mailbox and label, a bounce on its send, a spam pause): no replies yet with a mailbox we can't read; then Needs you with the 2-business-hour
// clock (no business hours: 2 hours flat), the email each answers and the reply; a person's label, which acts at once (not interested blocks
// the address) and moves the reply to Closed; Waiting on them; a spam reply that paused a mailbox; Closed with what each label did and an
// address that bounced. axe at 1440 and 390 px, nothing sideways at 390. 404 in an account that is not Trifecta's own.
const ownerEmail = "e2e-outreach-replies-owner@example.com";
const OWN = "E2E Replies Trifecta";
const OTHER = "E2E Replies AI Agency Client";
const DOMAIN = "e2e-replies-outreach.example";
let owner: Credentials;
let clientId = 0;
let ownerBefore: number | null = null;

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

  test("an AI agency account that is not Trifecta's own has no Replies: 404 at its address", async ({ page }) => {
    const other = await createPackClient(owner, OTHER, "ai-agency");
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    const response = await page.goto(`/clients/${other}/prospecting/replies`);
    expect(response?.status()).toBe(404);
    await expect(page.getByText("This page could not be found.")).toBeVisible();
  });
});
