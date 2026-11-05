-- Task RXb-2 (spec rx-receptionist-spec.md revision 2.2, §8.4 text_link, §10.8, §15.1, §15.3, §15.4, §16.2; C2, I11, I12, NI2, NI3, Nm2,
-- Nm4, Nm5; Rulings EN514-EN516, EN550): texts on a call, and carry C345. Only adds or re-makes what a live call uses with the same
-- arguments (§15.8: a socket on an older deployment keeps working).
--  * private.receptionist_text_consents: a caller's spoken yes to a text, kept as its own evidence (the session, the contact, the hash of
--    the number the call came from, the call, its attestation, code's question and the caller's answer, both masked, the time), one row a
--    call. Plain ids and no foreign keys (Nm2), so erase, purge and contact deletion never touch it; no API role reads or writes it.
--    Never written to public.consents (C2): the contact page and dnd.ts read that table and would show staff a standing consent.
--    texts_sent (at most 3) is raised by message_begin after the gate's send, never by the gate and never on a hold (NI3).
--  * public.receptionist_text_begin (service role): the yes and the link, for the receptionist's live text tool. A live session of this client
--    at its socket's generation (RC023), never a funding or healthcare client (RC001), the call's own contact (RC021), a caller Twilio
--    attested exactly (TN-Validation-Passed-A) whose contact's phone is the call's From (RC027), on a number whose texting campaign lists
--    phone-call sign-ups (text_optin_listed, RC019), a client that texts through that number's own phone account, Twilio (fix round 1,
--    EN556 I1: GoHighLevel would send it from another number under another campaign; RC029), and a link to send (RC028): the service's
--    booking page, else the default one; the
--    caller's next visit that can still move; their visit waiting for its deposit. Answers the number to text from (the one the call came in
--    on, Nm4), the business and the link's path or visit.
--  * private.send_gate (10 arguments) re-created from its newest body (20261030180200_health_privacy.sql), gate 3 only: a send carrying
--    {"receptionist_session": id} goes only under that call's own yes, through private.receptionist_text_ok: the session live (not ended,
--    its call not over), to the same contact and phone, at most 3, whatever other consent the contact holds. A revoke, Do not disturb, a STOP,
--    quiet hours and every other gate still apply. Its 9-argument wrapper is unchanged (no overload). engine_begin is not re-made: it calls the
--    gate with its own last argument, so a workflow never carries a session.
--  * public.message_begin re-created from its newest body (20261030195335_booking_payments.sql): receptionist_session, which only the
--    receptionist's live text tool passes (src/lib/receptionist/texts.ts), never with a person, Auto-pilot or a system mark, only as a
--    transactional text from the number the call came in on (22023 otherwise); it goes to the gate, and the call's texts are counted after
--    the gate's send, under the contact's lock (NI3).
--  * public.receptionist_text_held (service role): on any hold or block, the team task with the request (what was asked for, which link),
--    once a call and kind, for the contact's owner, else the person who takes the receptionist's messages, else the agency's first owner; no
--    due date (EN545). Nothing is queued to send later (NI3). Fix round 1 (EN556 M3): also for a session that ended after its yes was kept
--    (the caller said yes and hung up before the text could go), at any generation; it makes only the task, never a send.
--  * public.receptionist_texts_page (service role, for the public page /b/<booking slug>/texts that the texting campaign cites, Nm5, read as
--    the booking page reads its own: anon executes proposal_view only, Ruling 52): the business's name, and nothing else; null for an unknown
--    slug, a client in Deleted, a funding, credit-repair or healthcare client, or one with no receptionist set up (fix round 1, EN556 M2: no
--    settings row).
--  * Carry C345: public.receptionist_find_times re-made (a new column, so dropped first) with `address`, a time on a customer-address
--    calendar, so the receptionist asks for the address before the read-back; public.receptionist_book re-created from its newest body
--    (20261104180214_receptionist_booking.sql) refuses such a calendar with no address (RC030, fix round 1 EN556 N5: BK005's words name a
--    contact). Grants restated.
-- Every refusal raises its code (CODE_MESSAGES) and writes nothing.

-- ---------------------------------------------------------------- the call's yes

create table private.receptionist_text_consents (
  id bigint generated always as identity primary key,
  client_id bigint not null, -- plain ids, no foreign keys (Nm2)
  session_id uuid not null unique,
  contact_id bigint not null,
  phone_sha256 bytea not null check (octet_length(phone_sha256) = 32), -- private.phone_hash of the number the call came from
  call_sid text not null check (char_length(call_sid) between 1 and 100),
  stir_verstat text not null check (stir_verstat = 'TN-Validation-Passed-A'), -- NI2: the only attestation a text is offered on
  question text not null check (char_length(question) between 1 and 300), -- masked
  answer text not null check (char_length(answer) between 1 and 300), -- masked
  at timestamptz not null default now(),
  texts_sent int not null default 0 check (texts_sent between 0 and 3)
);
create index receptionist_text_consents_client_id_contact_id_idx on private.receptionist_text_consents (client_id, contact_id);
alter table private.receptionist_text_consents enable row level security; -- no policy: closed even if a grant ever slips
revoke all on private.receptionist_text_consents from public, anon, authenticated, service_role;

-- The gate's check of a receptionist's text: the call's yes for this contact and the phone it goes to (a contact with no phone matches none),
-- its session a live call's (never a test's; fix round 1, EN556 N1), not ended and its call not over, fewer than 3 texts sent (only
-- receptionist_text_begin writes a yes, and only for a live session's own contact).
create function private.receptionist_text_ok(p_client_id bigint, p_contact_id bigint, p_phone text, p_session uuid) returns boolean
language sql stable set search_path = ''
as $$
  select exists (
    select 1 from private.receptionist_text_consents t
    join public.receptionist_sessions s on s.id = t.session_id and s.client_id = t.client_id
    join public.calls c on c.id = s.call_id and c.client_id = s.client_id
    where t.client_id = p_client_id and t.session_id = p_session and t.contact_id = p_contact_id
      and s.kind = 'live' and s.ended_at is null and c.duration_seconds is null
      and t.phone_sha256 = private.phone_hash(p_phone) and t.texts_sent < 3);
$$;
revoke execute on function private.receptionist_text_ok(bigint, bigint, text, uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- send_gate (newest body: 20261030180200_health_privacy.sql)

-- As there, with gate 3's receptionist text (Task RXb-2, marked).
create or replace function private.send_gate(p_client_id bigint, p_contact_id bigint, p_channel text, p_purpose text, p_workflow_id bigint,
                                  p_kind text, p_content_class text, p_send_anyway boolean, p_at timestamptz, p_outreach jsonb) returns jsonb
language plpgsql set search_path = ''
as $$
declare
  c_counted constant text[] := array['sending', 'sent', 'delivered', 'unknown', 'demo'];
  c_modes constant text[] := array['off', 'by_hand', 'automatic'];
  v_sms boolean := p_channel = 'sms';
  v_s public.messaging_settings;
  v_phone text;
  v_email text;
  v_zone text;
  v_first boolean;
  v_consent text;
  v_until timestamptz;
  v_marketing int;
  v_marketing_oldest timestamptz;
  v_texts int;
  v_texts_oldest timestamptz;
  v_chase_oldest timestamptz;
  v_check public.outreach_checks;
  v_lead public.outbound_leads;
  v_run public.outbound_runs;
  v_box public.sender_mailboxes;
  v_domain public.sender_domains;
  v_site text;
  v_mode text;
  v_day timestamptz;
  v_prefix text;
  v_suffix text;
  v_rest text;
  v_at int;
  v_link text;
  v_read text;
  v_reply public.messages;
  v_thread text;
  v_booking text;
  v_wait date;
begin
  if p_client_id is null or p_contact_id is null or p_at is null or p_channel is null or p_channel not in ('sms', 'email', 'voice')
     or p_purpose is null or p_purpose not in ('marketing', 'transactional', 'outreach') then
    raise exception 'not a customer message' using errcode = '22023';
  end if;
  select k.phone, k.timezone, k.email into strict v_phone, v_zone, v_email from public.contacts k where k.id = p_contact_id and k.client_id = p_client_id;
  select * into v_s from public.messaging_settings m where m.client_id = p_client_id;

  -- ---------------------------------------------------------------- Task R6c-3: the outreach branch, in the spec's order
  if p_purpose = 'outreach' then
    if p_channel <> 'email' or jsonb_typeof(p_outreach) is distinct from 'object' then
      raise exception 'outreach is an email with its check and mailbox' using errcode = '22023'; -- a gate error: held, then blocked
    end if;
    select * into v_check from public.outreach_checks c where c.client_id = p_client_id and c.id = (p_outreach ->> 'check_id')::bigint;
    select * into v_lead from public.outbound_leads l where l.client_id = p_client_id and l.id = v_check.lead_id;
    select * into v_run from public.outbound_runs r where r.client_id = p_client_id and r.id = v_lead.run_id;
    select * into v_box from public.sender_mailboxes b where b.client_id = p_client_id and b.id = (p_outreach ->> 'mailbox_id')::bigint;
    select * into v_domain from public.sender_domains d where d.client_id = p_client_id and d.id = v_box.domain_id;
    select k.domain into v_site from public.companies k where k.client_id = p_client_id and k.id = v_lead.company_id;
    -- 1 holds: Stop all (EN428 C7), then the counsel holds
    if coalesce(v_s.outreach_stopped, false) then
      return private.gate_result('hold', 'OUTREACH_STOPPED', p_at + interval '1 hour', null, false);
    end if;
    if coalesce((v_s.holds ->> 'all')::boolean, false) or coalesce(v_s.holds -> 'workflows' @> to_jsonb(v_run.workflow_id), false) then
      return private.gate_result('block', 'COUNSEL_HOLD', null, 'task', false);
    end if;
    -- 2 Do not disturb for email
    if exists (select 1 from public.contact_dnd d where d.client_id = p_client_id and d.contact_id = p_contact_id and d.channel = 'email') then
      return private.gate_result('block', 'DND', null, 'none', false);
    end if;
    -- 3 a revoked email consent, of either purpose (its newest row); no consent row at all does not block outreach
    if exists (select 1 from (select distinct on (c.purpose) c.status from public.consents c
                              where c.client_id = p_client_id and c.contact_id = p_contact_id and c.channel = 'email'
                              order by c.purpose, c.captured_at desc, c.id desc) n
               where n.status = 'revoked') then
      return private.gate_result('block', 'OPTED_OUT', null, 'none', false);
    end if;
    -- 4 an address to send to, its bounces, and the outreach blocks (address, its domain; the client's and the platform's)
    if v_email is null then
      return private.gate_result('block', 'NO_EMAIL', null, 'task', false);
    end if;
    if exists (select 1 from private.email_suppressions x where x.client_id = p_client_id and x.email_sha256 = private.email_hash(v_email)) then
      return private.gate_result('block', 'EMAIL_BOUNCED', null, 'none', false);
    end if;
    -- (fix round 1, EN457 M2: and the business's own website domain, "Do not contact this business")
    if private.outreach_blocked(p_client_id, v_email, v_site, null) is not null then
      return private.gate_result('block', 'OUTREACH_BLOCKED', null, 'none', false);
    end if;
    -- Task R6c-4 fix round 3 (EN466 P1): a lead's first email waits while its address source is stopped (released before the stop or
    -- not): a hold that retries, so C226 ends it after 5 business days unless an owner or admin lifts the stop first
    if exists (select 1 from public.outreach_source_stops s where s.client_id = p_client_id
               and s.address_source = coalesce(v_lead.address_source, 'unknown') and s.lifted_at is null)
       and not exists (select 1 from public.messages m where m.client_id = p_client_id and m.contact_id = p_contact_id and m.purpose = 'outreach'
                       and m.direction = 'out' and m.status = any (c_counted)) then
      return private.gate_result('hold', 'OB049', p_at + interval '1 hour', null, false);
    end if;
    -- Task R6d-2 (carry C227): an answer goes only to a reply from this contact, from the mailbox that received it, in the Gmail thread of
    -- the send that reply answered (private.outreach_answer_thread), and its booking link is on the app's own address, an unused, unexpired
    -- one-time link of the run's calendar made for this contact
    if v_check.kind = 'answer' then
      select * into v_reply from public.messages m where m.client_id = p_client_id and m.id = v_check.reply_message_id;
      v_thread := private.outreach_answer_thread(p_client_id, v_reply.id);
      if v_reply.direction is distinct from 'in' or v_reply.contact_id is distinct from p_contact_id or v_reply.mailbox_id is distinct from v_box.id
         or v_thread is null or (p_outreach ->> 'thread_id') is distinct from v_thread then
        return private.gate_result('block', 'OUTREACH_ANSWER', null, 'task', false);
      end if;
      -- Task R6f-1 (carry C248): and only to the address that wrote it (its sender's hash, kept with the reply). Fix round (EN491 M4): a reply
      -- someone else at the business wrote (the contact's address is still the one the email it answers went to) is OB062; an address edited
      -- since, or a reply whose sender was not kept, OB059
      if not exists (select 1 from private.outreach_reply_origin o where o.client_id = p_client_id and o.message_id = v_reply.id
                     and o.email_sha256 = private.email_hash(private.email_canonical(v_email))) then
        return private.gate_result('block',
          case when exists (select 1 from private.outreach_reply_origin o where o.client_id = p_client_id and o.message_id = v_reply.id and o.email_sha256 is not null)
                    and private.email_hash(private.email_canonical(v_email))
                        = (select private.outreach_send_address(s) from public.messages s where s.client_id = p_client_id and s.id = v_reply.answered_id)
               then 'OB062' else 'OB059' end, null, 'task', false);
      end if;
      v_booking := substring(p_outreach ->> 'booking_link' from '/b/t/([A-Za-z0-9_-]{43})$');
      if p_outreach ->> 'booking_link' is not null
         and (v_booking is null
              or (p_outreach ->> 'booking_link') is distinct from (select ps.app_origin from private.platform_settings ps) || '/b/t/' || v_booking
              or not exists (select 1 from private.booking_once o
                             where o.client_id = p_client_id and o.contact_id = p_contact_id and o.calendar_id = v_run.calendar_id and o.used_at is null
                               and o.expires_at > p_at and o.token_hash = sha256(convert_to(v_booking, 'UTF8')))) then
        return private.gate_result('block', 'OUTREACH_ANSWER', null, 'task', false);
      end if;
    end if;
    -- Task R6d-2 (carry C236): a first email or an answer waits while a fact it quotes is no longer on its lead's sheet (a finding measured
    -- more than 30 days ago or no longer open, an expired fact), by R6b-4's one rule; a lead held so long ends after 5 business days (C226)
    if (v_check.step = 1 or v_check.kind = 'answer')
       and exists (select 1 from private.outreach_facts_not_current(p_client_id, v_check.lead_id, v_check.structure)) then
      return private.gate_result('hold', 'OB033', p_at + interval '1 day', null, false);
    end if;
    -- Task R6d-2 (R6d-1 not built 3): a follow-up waits until the day after the one the contact's newest reply asked us to wait until (an
    -- out-of-office return, a "not now" date, or the default when no date could be read: outreach_reply_wait). Task R6f-1 (C252): read by
    -- private.outreach_wait_of, which a new reply compares to wake the follow-ups held for it
    v_wait := private.outreach_wait_of(p_client_id, p_contact_id);
    if v_check.kind = 'draft' and v_wait is not null then
      v_until := (v_wait + 1)::timestamp at time zone coalesce(v_zone, (select c.timezone from public.clients c where c.id = p_client_id));
      if v_until > p_at then
        return private.gate_result('hold', 'OB054', v_until, null, false);
      end if;
    end if;
    -- 5 the mode: the account's is a ceiling over the run's (Screen decision 6); by hand, the person who pressed Send for this email. Task
    -- R6d-2: an answer is always by hand, whatever the mode (it answers a person who wrote to us: Phone first still answers them)
    if v_check.kind = 'answer' then
      if v_check.sent_by is null or (p_outreach ->> 'user_id') is distinct from v_check.sent_by::text then
        return private.gate_result('hold', 'WAITING_FOR_SEND', p_at + interval '1 day', null, false);
      end if;
    else
      v_mode := c_modes[least(coalesce(array_position(c_modes, v_s.outreach_email_mode), 2), coalesce(array_position(c_modes, v_run.email_mode), 1))];
      if v_mode = 'off' then
        return private.gate_result('hold', 'OB015', p_at + interval '1 day', null, false);
      end if;
      if v_mode = 'by_hand' and (v_check.sent_by is null or (p_outreach ->> 'user_id') is distinct from v_check.sent_by::text) then
        return private.gate_result('hold', 'WAITING_FOR_SEND', p_at + interval '1 day', null, false);
      end if;
    end if;
    -- 6 a mailbox the app can read (OB015), not paused (OB011, EN428 C32); R6d-1 fix round 2 (EN470 Z6): and whose poll has not failed for
    -- the last 30 minutes (OB015); (Z5, fix round 1's review Y11) once the poll read the mail it missed (a reconnect's or an out-of-date
    -- cursor's: OB052)
    if v_box.id is null or v_box.status <> 'connected' or not v_box.readable or v_box.poll_failing_since <= p_at - interval '30 minutes' then
      return private.gate_result('hold', 'OB015', p_at + interval '1 hour', null, false);
    end if;
    if v_box.backlog_pending then
      return private.gate_result('hold', 'OB052', p_at + interval '1 hour', null, false);
    end if;
    if v_box.paused_reason is not null then -- fix round 1 (EN457 M3): with the pause's reason
      return private.gate_result('hold', 'OB011', p_at + interval '1 hour', null, false) || jsonb_build_object('detail', jsonb_build_object('reason', v_box.paused_reason));
    end if;
    -- 7 closed days, then the window in the lead's zone (the account's when the contact has none)
    v_until := private.closed_until(p_client_id, p_at);
    if v_until is not null then
      return private.gate_result('hold', 'CLOSED_DAY', v_until, null, false);
    end if;
    v_until := private.outreach_window_opens(p_at, coalesce(v_zone, (select c.timezone from public.clients c where c.id = p_client_id)));
    if v_until is not null then
      return private.gate_result('hold', 'OUTREACH_WINDOW', v_until, null, false);
    end if;
    -- 8 the three caps, under the lock. Task R6d-2 (Screen decision 7): an answer counts in the mailbox's day (it is an outreach message)
    -- but is never held by the caps; cold sends yield to it
    v_day := private.outreach_day(p_client_id, p_at);
    if v_check.kind is distinct from 'answer' and not public.sender_mailbox_take(v_box.id, p_at) then
      return private.gate_result('hold', 'OUTREACH_CAP', v_day + interval '1 day', null, false);
    end if;
    -- 9 the content: one recipient; no same-day duplicate from this mailbox; the sender the draft was written for (C225); the exact footer
    -- with this message's token (C217); no "Re:" on a first message
    if coalesce((p_outreach ->> 'extra')::boolean, true) or v_email ~ '[,;<>[:space:]]' then
      return private.gate_result('block', 'OUTREACH_RECIPIENTS', null, 'task', false);
    end if;
    if exists (select 1 from public.messages m
               where m.client_id = p_client_id and m.mailbox_id = v_box.id and m.purpose = 'outreach' and m.direction = 'out'
                 and m.status = any (c_counted) and m.content_sha256 = v_check.content_sha256 and m.created_at >= v_day) then
      return private.gate_result('hold', 'OUTREACH_DUPLICATE', v_day + interval '1 day', null, false);
    end if;
    if v_box.person_id is distinct from v_check.sender_id
       or exists (select 1 from jsonb_path_query(v_check.structure, '$.**.slots[*] ? (@.name == "sender_first_name")') s
                  where s ->> 'value' is distinct from v_box.first_name) then
      return private.gate_result('block', 'OB029', null, 'task', false);
    end if;
    -- the footer, exactly (spec "Footer"; EN424): the mailbox's person, the check's company_name, the account's postal address, the lead's
    -- site, the day we read it (fix round 1, EN457 M1: the newest site-read finding of the lead's company, its day in New York as the fact
    -- sheet dates it, written as the renderer writes it), and this message's own link: on u.<domain> once that alias answered, else on the
    -- app's own origin (EN457 M1). Task R6d-2 fix round 2 (EN482 R1): an answer names the newest read whatever its age, so a reply answered
    -- weeks after its site was read still says the day we looked (the facts it quotes still go through OB033 above)
    -- ponytail: the site checks are src/lib/business-audit/checks.ts LIGHT_CHECKS, copied (the integration send test fails if they part)
    select to_char((max(f.measured_at) at time zone 'America/New_York')::date, 'Mon FMDD, YYYY') into v_read
    from private.business_audit_findings_v2(p_client_id, v_lead.company_id) f
    where (not f.stale or v_check.kind = 'answer') and f.check_key = any (array['speed', 'search', 'booking', 'tools', 'offers', 'basics', 'industry']);
    v_prefix := v_box.first_name || ' ' || v_box.last_name || ', ' || v_check.company_name || ', ' || v_s.postal_address
                || '. This is a sales email from ' || v_check.company_name || '. Why you got it: we looked at ' || v_site || ' on ';
    v_suffix := '. Not interested? Reply "stop" or use this link and we will not email you again: ';
    v_rest := substr(p_outreach ->> 'footer', char_length(v_prefix) + 1);
    v_at := coalesce(strpos(v_rest, v_suffix), 0);
    v_link := case when v_at > 0 then substr(v_rest, v_at + char_length(v_suffix)) end;
    if v_prefix is null or left(p_outreach ->> 'footer', char_length(v_prefix)) is distinct from v_prefix or v_at = 0
       or left(v_rest, v_at - 1) is distinct from v_read
       or coalesce(p_outreach ->> 'token', '') !~ '^[A-Za-z0-9_-]{43}$'
       or v_link is distinct from ((case when v_domain.links_aligned_at is not null then 'https://u.' || v_domain.domain
                                         else (select ps.app_origin from private.platform_settings ps) end) || '/u/' || (p_outreach ->> 'token') || '.') then
      return private.gate_result('block', 'OUTREACH_FOOTER', null, 'task', false);
    end if;
    if (p_outreach ->> 'subject') ~* '^\s*(re|fwd?)\s*:'
       and not exists (select 1 from public.messages m where m.client_id = p_client_id and m.contact_id = p_contact_id and m.purpose = 'outreach'
                                                         and m.direction = 'out' and m.status = any (c_counted)) then
      return private.gate_result('block', 'OUTREACH_RE_FIRST', null, 'task', false);
    end if;
    -- 10 the sending name (EN424)
    if private.outreach_name_restricted(v_check.company_name) then
      return private.gate_result('block', 'OB020', null, 'task', false);
    end if;
    return private.gate_result('send', null, null, null, false);
  end if;

  -- EN189: only a text that went counts as the first one (sent, delivered, demo); one stuck in sending or unknown does not cost the next
  -- text its business name and STOP line. The caps below still count c_counted.
  v_first := not exists (select 1 from public.messages m
                         where m.client_id = p_client_id and m.contact_id = p_contact_id and m.channel = 'sms' and m.direction = 'out'
                           and m.status in ('sent', 'delivered', 'demo'));

  -- 1 (Task 93, EN179: a transactional text in a workflow that only a missed call starts is the missed-call reply and passes; every gate
  -- below still applies to it. Task R4b-1: After a call (call.outcome) is no call trigger here: its texts meet the gates below as any other)
  if v_sms and not (p_purpose = 'transactional' and exists (select 1 from public.workflows w
                                                             where w.id = p_workflow_id and w.client_id = p_client_id
                                                               and cardinality(w.trigger_kinds) > 0 and w.trigger_kinds <@ array['call.missed']))
     and (exists (select 1 from public.workflows w, unnest(w.trigger_kinds) t (kind)
                        where w.id = p_workflow_id and w.client_id = p_client_id and t.kind like 'call.%' and t.kind <> 'call.outcome')
                or exists (select 1 from public.enrollments r
                           where r.client_id = p_client_id and r.workflow_id = p_workflow_id and r.contact_id = p_contact_id and r.from_call
                             and r.status in ('active', 'paused', 'failed'))) then
    return private.gate_result('block', 'TEXT_BACK_BLOCKED', null, 'task', v_first);
  end if;
  -- 2
  if coalesce((v_s.holds ->> 'all')::boolean, false) or coalesce(v_s.holds -> 'workflows' @> to_jsonb(p_workflow_id), false) then
    return private.gate_result('block', 'COUNSEL_HOLD', null, 'task', v_first);
  end if;
  -- 2b Do not disturb (Task 28b): the contact's switch for this channel blocks every customer message on it; consents stay as they are
  if exists (select 1 from public.contact_dnd d where d.client_id = p_client_id and d.contact_id = p_contact_id and d.channel = p_channel) then
    return private.gate_result('block', 'DND', null, case when v_sms then 'email' else 'none' end, v_first);
  end if;
  -- 2a
  if v_sms and private.status_only_sms(p_client_id) then
    if v_s.sms_provider is distinct from 'ghl' then
      return private.gate_result('block', 'SMS_PROVIDER_NOT_ALLOWED', null, 'email', v_first);
    end if;
    if p_purpose <> 'transactional' or p_content_class is null or p_content_class not in ('status', 'document', 'stip', 'appointment') then
      return private.gate_result('block', 'SMS_CONTENT_CLASS', null, 'email', v_first);
    end if;
    if not exists (select 1 from public.opportunities o where o.client_id = p_client_id and o.contact_id = p_contact_id) then
      return private.gate_result('block', 'SMS_NOT_A_CLIENT', null, 'email', v_first);
    end if;
  end if;
  -- 3 (Ruling EN311: the missed-call reply's consent never counts for a workflow After a call; the exception is one reply)
  select c.status into v_consent
  from public.consents c
  where c.client_id = p_client_id and c.contact_id = p_contact_id and c.channel = p_channel and c.purpose = p_purpose
    and not (coalesce(c.source, '') = 'missed_call' and exists (select 1 from public.workflows w
                                                   where w.id = p_workflow_id and w.client_id = p_client_id and 'call.outcome' = any (w.trigger_kinds)))
  order by c.captured_at desc, c.id desc
  limit 1;
  if v_consent = 'revoked' then
    return private.gate_result('block', 'OPTED_OUT', null, case when v_sms then 'email' else 'none' end, v_first);
  end if;
  -- Task RXb-2 (§10.8; C2, NI3): a receptionist's text on a call ({"receptionist_session": id}, which only message_begin passes, for the
  -- receptionist's live text tool) goes only under that call's own yes: that session, live, to the same contact and phone, at most 3,
  -- whatever other consent the contact holds; a revoke (above), Do not disturb, a STOP and every later gate still apply. A workflow never
  -- carries it (engine_begin passes its own last argument).
  if p_outreach ? 'receptionist_session' then
    if not (v_sms and p_purpose = 'transactional'
            and private.receptionist_text_ok(p_client_id, p_contact_id, v_phone, (p_outreach ->> 'receptionist_session')::uuid)) then
      return private.gate_result('block', 'NO_CONSENT', null, 'task', v_first);
    end if;
  elsif v_consent is null and (v_sms or p_purpose = 'marketing') then
    return private.gate_result('block', 'NO_CONSENT', null, case when v_sms then 'email' else 'task' end, v_first);
  end if;
  -- 4 (a text needs a number to check)
  if v_sms and v_phone is null then
    return private.gate_result('block', 'NO_PHONE', null, 'email', v_first);
  end if;
  if v_sms and exists (select 1 from private.sms_suppressions x
                       where x.client_id = p_client_id and x.phone_sha256 = private.phone_hash(v_phone) and x.lifted_at is null) then
    return private.gate_result('block', 'OPTED_OUT', null, 'email', v_first);
  end if;
  -- 4b (Task 58, EN139) an address that bounced for good: no email to it from this client until the contact's address changes
  if p_channel = 'email' and v_email is not null and exists (select 1 from private.email_suppressions x
                                                   where x.client_id = p_client_id and x.email_sha256 = private.email_hash(v_email)) then
    return private.gate_result('block', 'EMAIL_BOUNCED', null, 'none', v_first);
  end if;
  -- 4c Task R6f-3 (carry C249): an email to a prospect of Trifecta's own account who is no customer and has booked no call goes only as the
  -- answer on Replies (the prospecting engine's own, above), whoever sends it: a workflow's email step or Auto-pilot too, in OB053's words,
  -- with a task for a person (a person's own is refused before this, by message_begin). Fix round (EN503): but a system email that the
  -- prospect's own action or a sales step starts (p_outreach {"system": true}, which only trusted callers pass: the signing emails, the
  -- engine's invoice send, a run the contact's own form or a booking event started)
  if p_channel = 'email' and (p_outreach -> 'system') is distinct from 'true'::jsonb and private.outreach_answered_only(p_client_id, p_contact_id) then
    return private.gate_result('block', 'OB053', null, 'task', v_first);
  end if;
  -- 5
  if v_sms and not coalesce(v_s.a2p_status = 'approved' and v_s.a2p_provider = v_s.sms_provider, false) then
    return private.gate_result('block', 'A2P_NOT_APPROVED', null, 'email', v_first);
  end if;
  -- 6
  if not coalesce(p_send_anyway, false) then
    v_until := private.closed_until(p_client_id, p_at);
    if v_until is not null then
      return private.gate_result('hold', 'CLOSED_DAY', v_until, null, v_first);
    end if;
  end if;
  if v_sms then
    v_until := private.quiet_until(v_zone, v_phone, p_at, v_s);
    if v_until is not null then
      return private.gate_result('hold', 'QUIET_HOURS', v_until, null, v_first);
    end if;
  end if;
  -- 7
  if v_sms or p_kind = 'chase' then
    select count(*) filter (where m.channel = 'sms' and m.purpose = 'marketing'),
           min(m.created_at) filter (where m.channel = 'sms' and m.purpose = 'marketing'),
           count(*) filter (where m.channel = 'sms'),
           min(m.created_at) filter (where m.channel = 'sms'),
           min(m.created_at) filter (where m.kind = 'chase')
    into v_marketing, v_marketing_oldest, v_texts, v_texts_oldest, v_chase_oldest
    from public.messages m
    where m.client_id = p_client_id and m.contact_id = p_contact_id and m.direction = 'out' and m.status = any (c_counted)
      and m.created_at > p_at - interval '24 hours';
    -- a cap of 0 with nothing counted holds a day at a time
    if v_sms and p_purpose = 'marketing' and v_marketing >= v_s.marketing_sms_per_day then
      return private.gate_result('hold', 'CAP_MARKETING', coalesce(v_marketing_oldest, p_at) + interval '24 hours', null, v_first);
    end if;
    if v_sms and v_texts >= v_s.sms_per_day then
      return private.gate_result('hold', 'CAP_SMS', coalesce(v_texts_oldest, p_at) + interval '24 hours', null, v_first);
    end if;
    if p_kind = 'chase' and v_chase_oldest is not null then
      return private.gate_result('hold', 'CAP_CHASE', v_chase_oldest + interval '24 hours', null, v_first);
    end if;
  end if;
  return private.gate_result('send', null, null, null, v_first);
exception
  when sqlstate 'ZN001' then
    return private.gate_result('hold', 'ZONE_NEEDED', p_at + interval '24 hours', 'task', v_first);
  when others then
    return private.gate_result('hold', 'GATE_ERROR', coalesce(p_at, now()) + interval '15 minutes', null, v_first);
end;
$$;
revoke execute on function private.send_gate(bigint, bigint, text, text, bigint, text, text, boolean, timestamptz, jsonb) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- message_begin (newest body: 20261030195335_booking_payments.sql)

-- As there, with the receptionist's text (Task RXb-2, marked).
create or replace function public.message_begin(p_client_id bigint, p_contact_id bigint, p_send jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_channel text := p_send ->> 'channel';
  v_purpose text := p_send ->> 'purpose';
  v_assist text := p_send ->> 'ai_assist';
  v_request uuid;
  v_user uuid;
  v_phone text;
  v_email text;
  v_gate jsonb;
  v_found public.messages;
  v_message bigint;
  v_check public.outreach_checks;
  v_lead public.outbound_leads;
  v_parts text[];
  v_booking text;
  v_system boolean;
  v_lifecycle boolean;
  v_session uuid;
begin
  if p_send is null or jsonb_typeof(p_send) <> 'object' or v_channel is null or v_channel not in ('sms', 'email')
     or v_purpose is null or v_purpose not in ('marketing', 'transactional', 'outreach') or p_send ->> 'body' is null
     or p_send ->> 'request_id' is null then
    raise exception 'p_send is not a customer message with a request id' using errcode = '22023';
  end if;
  -- Task R6c-1: outreach is email only
  if v_purpose = 'outreach' and v_channel <> 'email' then
    raise exception 'Outreach is sent by email only.' using errcode = '22023';
  end if;
  -- fix round 1 (EN454 M5): an outreach email never goes as send anyway
  if v_purpose = 'outreach' and coalesce((p_send ->> 'send_anyway')::boolean, false) then
    raise exception 'Outreach never goes as send anyway.' using errcode = '22023';
  end if;
  -- Task R4c-2: only Auto-pilot's own send (no member) is marked here, with what it used
  if v_assist is not null and (v_assist <> 'auto' or p_send ->> 'user_id' is not null or coalesce(jsonb_typeof(p_send -> 'ai_sources'), '') <> 'object'
                               or coalesce(p_send ->> 'reply_to', '') !~ '^[0-9]{1,18}$') then
    raise exception 'only Auto-pilot''s own send is marked as it begins, with what it used and the text it answers' using errcode = '22023';
  end if;
  v_request := (p_send ->> 'request_id')::uuid;
  v_user := (p_send ->> 'user_id')::uuid;
  -- R6f-3 fix round (EN503): the engine's own invoice send (src/lib/payments/send.ts, server code) is a system email, which the send gate
  -- lets reach a prospect (C249); never Auto-pilot's (a person's own email to a prospect is refused below, before the gate)
  -- R5d-1 (EN505 (6)): so is a booking's own lifecycle email (its refund; its deposit link, a member's Ask included), from server code
  -- only (booking/pay.ts, actions/calendars.ts), and only for the contact's own appointment that holds a deposit; never Auto-pilot's
  v_lifecycle := coalesce(p_send ->> 'system' = 'booking', false) and v_assist is null;
  if v_lifecycle and not (coalesce(p_send ->> 'appointment_id', '') ~ '^[1-9][0-9]{0,17}$'
                          and exists (select 1 from public.appointments a join public.booking_payments b on b.appointment_id = a.id
                                      where a.client_id = p_client_id and a.id = (p_send ->> 'appointment_id')::bigint and a.contact_id = p_contact_id)) then
    raise exception 'a booking email names the contact''s own booking that holds a deposit' using errcode = '22023';
  end if;
  v_system := (coalesce(p_send ->> 'system' = 'invoice', false) and v_assist is null) or v_lifecycle;
  -- Task RXb-2 (§10.8; C2, Nm4): a receptionist's text on a call, which only the receptionist's live text tool asks for (server code,
  -- src/lib/receptionist/texts.ts): never with a person, Auto-pilot or a system mark; a transactional text, from the number the call came in
  -- on. The gate takes the call's yes for it only, and it is counted after the gate's send (below, NI3)
  if p_send ? 'receptionist_session' then
    if v_user is not null or v_assist is not null or p_send ? 'system' or v_channel <> 'sms' or v_purpose <> 'transactional'
       or coalesce(p_send ->> 'receptionist_session', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'a receptionist''s text is the call''s own, from server code only' using errcode = '22023';
    end if;
    v_session := (p_send ->> 'receptionist_session')::uuid;
    if (p_send ->> 'from') is distinct from (select n.e164 from public.receptionist_sessions s
                                             join public.calls c on c.id = s.call_id and c.client_id = s.client_id
                                             join public.phone_numbers n on n.id = c.phone_number_id and n.client_id = c.client_id
                                             where s.id = v_session and s.client_id = p_client_id) then
      raise exception 'a receptionist''s text goes from the number the call came in on' using errcode = '22023';
    end if;
  end if;
  if not exists (select 1 from public.clients c where c.id = p_client_id and c.deleted_at is null) then
    raise exception 'The client was not found' using errcode = '23503';
  end if;
  if v_user is not null and p_client_id not in (select private.client_ids_of(v_user)) then
    raise exception 'That person does not work on this client.' using errcode = 'EN001';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('send:' || p_contact_id, 0));
  select * into v_found from public.messages m where m.client_id = p_client_id and m.request_id = v_request;
  if found then
    return jsonb_build_object('existing', v_found.status, 'message_id', v_found.id);
  end if;
  -- locked for share to the end of this call: the address the gate checks is the one returned
  select k.phone, k.email into v_phone, v_email from public.contacts k where k.id = p_contact_id and k.client_id = p_client_id for share;
  if not found then
    raise exception 'The contact was not found' using errcode = '23503';
  end if;
  -- Task R6d-2 (R6d-1 concern 5): a person's own email to a prospect of Trifecta's own account who has booked no call goes only as the
  -- answer on Replies, from the outreach mailbox and through its gate
  -- R5d-1 (EN505 (6)): a booking's own deposit link a member asks for is its lifecycle, not a person's own email: it goes through the gate
  if v_user is not null and v_channel = 'email' and v_purpose <> 'outreach' and not v_lifecycle and private.outreach_answered_only(p_client_id, p_contact_id) then
    raise exception 'This prospect is answered from Prospecting, Replies.' using errcode = 'OB053';
  end if;
  -- Task R6c-1 (EN428 C4): an outreach email is the text of a passed check of this contact's lead, from a mailbox, with the footer
  if v_purpose = 'outreach' then
    if coalesce(p_send ->> 'check_id', '') ~ '^[1-9][0-9]{0,17}$' then
      select * into v_check from public.outreach_checks c where c.client_id = p_client_id and c.id = (p_send ->> 'check_id')::bigint for share;
      select * into v_lead from public.outbound_leads l where l.client_id = p_client_id and l.id = v_check.lead_id;
    end if;
    -- fix round 1 (EN453, EN454 I1): approved by a person (approved_at; approved_by is set null when a login is removed)
    if v_check.id is null or not v_check.passed or v_check.approved_at is null or v_lead.contact_id is distinct from p_contact_id then
      raise exception 'Outreach needs a passed and approved check of this contact''s lead.' using errcode = 'OB010';
    end if;
    -- the footer is the body's last paragraph; the hash is of the subject, a blank line and the body above it. Task R6d-2: an answer may
    -- carry its one-time booking link as a paragraph of its own just above the footer (made when it is sent, so never checked or stored
    -- in the clear); the gate checks the link
    if v_check.kind = 'answer' then
      v_parts := regexp_match(p_send ->> 'body', '^(.*)\n\n(If it helps to talk it through, pick a time that suits you: (https?://[^[:space:]]+)\. The link works for one booking within 7 days\.)\n\n([^\n]*)$');
      if v_parts is not null then
        v_booking := v_parts[3];
        v_parts := array[v_parts[1], v_parts[4]];
      end if;
    end if;
    v_parts := coalesce(v_parts, regexp_match(p_send ->> 'body', '^(.*)\n\n([^\n]*)$'));
    if v_parts is null or v_check.content_sha256 is distinct from
         encode(sha256(convert_to((p_send ->> 'subject') || E'\n\n' || v_parts[1], 'UTF8')), 'hex') then
      raise exception 'Outreach is sent exactly as checked.' using errcode = 'OB010';
    end if;
    if coalesce(p_send ->> 'mailbox_id', '') !~ '^[1-9][0-9]{0,17}$' then
      raise exception 'Outreach is sent from a mailbox.' using errcode = 'OB010';
    end if;
    -- spec "Footer": "{Person}, {company_name}, {postal address}. This is a sales email from {company_name}. Why you got it: we looked at
    -- {site} on {date}. Not interested? Reply "stop" or use this link and we will not email you again: {link}." (R6c-3 checks its token)
    if v_parts[2] ~ '[[:cntrl:]]' or strpos(v_parts[2], ', ' || v_check.company_name || ', ') < 2
       or strpos(v_parts[2], '. This is a sales email from ' || v_check.company_name || '. Why you got it: we looked at ') = 0
       or v_parts[2] !~ '\. Not interested\? Reply "stop" or use this link and we will not email you again: https?://[^[:space:]]+\.$'
       -- fix round 1 (EN454 M1): the postal address, between the sender line and the sales sentence, is not blank (carry C217: R6c-3
       -- compares the whole footer, the postal address and the site and day included, and checks its words)
       or btrim(split_part(substr(v_parts[2], strpos(v_parts[2], ', ' || v_check.company_name || ', ') + char_length(v_check.company_name) + 4),
                           '. This is a sales email from ', 1)) = '' then
      raise exception 'Outreach ends with the footer.' using errcode = 'OB010';
    end if;
  end if;
  if v_assist = 'auto' and exists (select 1 from public.messages m
                                   where m.client_id = p_client_id and m.contact_id = p_contact_id and m.direction = 'out'
                                     and m.sent_by is not null and m.id > (p_send ->> 'reply_to')::bigint) then
    return jsonb_build_object('go', false, 'decision', 'block', 'reason', 'STAFF_REPLIED');
  end if;
  -- Task R6c-3: the gate's outreach branch reads the outreach email (its check, mailbox, subject, footer and token, who pressed Send); Task
  -- R6d-2: an answer's Gmail thread and booking link
  v_gate := private.send_gate(p_client_id, p_contact_id, v_channel, v_purpose, null, p_send ->> 'kind', p_send ->> 'content_class',
                              coalesce((p_send ->> 'send_anyway')::boolean, false), now(),
                              case when v_purpose = 'outreach' then
                                jsonb_build_object('check_id', v_check.id, 'mailbox_id', (p_send ->> 'mailbox_id')::bigint, 'subject', p_send ->> 'subject',
                                                   'footer', v_parts[2], 'token', p_send ->> 'unsubscribe_token', 'user_id', v_user,
                                                   'extra', p_send ?| array['to', 'cc', 'bcc'], 'thread_id', p_send ->> 'thread_id', 'booking_link', v_booking)
                              when v_system then '{"system": true}'::jsonb
                              when v_session is not null then jsonb_build_object('receptionist_session', v_session)
                              end);
  -- the gate checks a text's number (NO_PHONE); an email needs an address too
  if v_gate ->> 'decision' = 'send' and v_channel = 'email' and v_email is null then
    v_gate := v_gate || '{"decision": "block", "reason": "NO_EMAIL", "fallback": "task"}';
  end if;
  if v_gate ->> 'decision' is distinct from 'send' then
    return jsonb_build_object('go', false) || v_gate;
  end if;
  -- Ruling EN363: Auto-pilot never takes the contact's last text of the day (send_gate's CAP_SMS count over 24 hours), so the person it hands
  -- over to can always reply ({go: false, reason: LAST_TEXT})
  if v_assist = 'auto' and v_channel = 'sms'
     and (select count(*) from public.messages m
          where m.client_id = p_client_id and m.contact_id = p_contact_id and m.direction = 'out' and m.channel = 'sms'
            and m.status = any (array['sending', 'sent', 'delivered', 'unknown', 'demo']) and m.created_at > now() - interval '24 hours') + 1
         >= (select s.sms_per_day from public.messaging_settings s where s.client_id = p_client_id) then
    return jsonb_build_object('go', false, 'decision', 'block', 'reason', 'LAST_TEXT');
  end if;
  -- Task RXb-2 (NI3): the call's texts are counted here, after the gate's send and under the contact's lock (so the gate's "fewer than 3"
  -- holds), never in the gate and never on a hold
  if v_session is not null then
    update private.receptionist_text_consents t set texts_sent = t.texts_sent + 1
    where t.client_id = p_client_id and t.session_id = v_session and t.contact_id = p_contact_id;
  end if;

  -- the redact_message trigger stores the masked copy (Task 5)
  insert into public.messages (client_id, contact_id, channel, direction, purpose, kind, status, provider, subject, body, request_id, sent_by,
                               ai_assist, ai_sources, check_id, content_sha256, mailbox_id, address_source)
  values (p_client_id, p_contact_id, v_channel, 'out', v_purpose, p_send ->> 'kind', 'sending', p_send ->> 'provider', p_send ->> 'subject',
          p_send ->> 'body', v_request, v_user, v_assist, case when v_assist is not null then p_send -> 'ai_sources' end,
          v_check.id, v_check.content_sha256, case when v_purpose = 'outreach' then (p_send ->> 'mailbox_id')::bigint end, v_lead.address_source)
  returning id into v_message;
  -- Task R6c-3: the message's unsubscribe link (its token's hash and the block hash of the address it goes to; never expires). The lead is
  -- contacted once the email went (fix round 1, EN457 M10: private.outreach_lead_contacted)
  if v_purpose = 'outreach' and coalesce(p_send ->> 'unsubscribe_token', '') ~ '^[A-Za-z0-9_-]{43}$' then
    insert into private.outreach_links (token_sha256, client_id, message_id, email_sha256)
    values (sha256(convert_to(p_send ->> 'unsubscribe_token', 'UTF8')), p_client_id, v_message, private.email_hash(private.email_canonical(v_email)));
  end if;
  -- carry C216: a demo agency's outreach is recorded as a demo send, as every demo send is (message_finish's demo path: status demo, sent_at,
  -- the timeline line), and is never handed to a sender: no go and no address
  if v_purpose = 'outreach' and exists (select 1 from public.clients c join public.agencies g on g.id = c.agency_id where c.id = p_client_id and g.is_demo) then
    perform public.message_finish(p_client_id, v_message, 'sent', 'demo', null);
    return jsonb_build_object('go', false, 'decision', 'demo', 'message_id', v_message);
  end if;
  return jsonb_build_object('go', true, 'message_id', v_message, 'first_sms', coalesce((v_gate ->> 'first_sms')::boolean, false),
                            'to', to_jsonb(case when v_channel = 'sms' then v_phone else v_email end));
end;
$$;
revoke execute on function public.message_begin(bigint, bigint, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.message_begin(bigint, bigint, jsonb) to service_role;

-- ---------------------------------------------------------------- the yes and the link

create function public.receptionist_text_begin(p_client_id bigint, p_session uuid, p_gen int, p_kind text, p_service bigint, p_question text,
                                               p_answer text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  s public.receptionist_sessions;
  w record;
  v_call public.calls;
  v_number public.phone_numbers;
  v_path text;
  v_appointment bigint;
begin
  if p_client_id is null or p_session is null or p_gen is null or p_kind is null or p_kind not in ('booking', 'reschedule', 'pay')
     or (p_service is not null and p_kind <> 'booking') or nullif(btrim(p_question), '') is null or nullif(btrim(p_answer), '') is null then
    raise exception 'a client, a session and its generation, a link, and code''s question with the caller''s answer' using errcode = '22023';
  end if;
  s := private.receptionist_live(p_client_id, p_session, p_gen);
  select * into w from private.receptionist_writer(p_client_id, p_session, p_gen);
  -- NI2, §10.10: Twilio attested the call exactly (TN-Validation-Passed-A, set by `in`), and the contact's phone is the call's From
  if not coalesce(w.o_verified, false) then
    raise exception 'Texts go only to a caller whose number is confirmed.' using errcode = 'RC027';
  end if;
  select * into v_call from public.calls c where c.id = w.o_call_id and c.client_id = p_client_id;
  select * into v_number from public.phone_numbers n where n.id = v_call.phone_number_id and n.client_id = p_client_id;
  -- I11: the number's texting campaign lists phone-call sign-ups (agency staff turn it on)
  if not coalesce(v_number.text_optin_listed, false) then
    raise exception 'Texts need the texting campaign to list phone-call sign-ups first.' using errcode = 'RC019';
  end if;
  -- Fix round 1 (EN556 I1, Nm4): the text goes from the number the call came in on, so only through that number's own phone account
  -- (phone_numbers are Twilio's); a client texting through GoHighLevel would send it from GoHighLevel's number, under a campaign nobody
  -- checked lists phone-call sign-ups
  if not exists (select 1 from public.messaging_settings m where m.client_id = p_client_id and m.sms_provider = 'twilio') then
    raise exception 'Texts on a call go only through the phone account the call came in on.' using errcode = 'RC029';
  end if;
  if p_kind = 'booking' then
    -- the service's own booking page, else the client's default one, on the app's own address
    select '/b/' || c.booking_slug || '/' || k.slug into v_path
    from public.clients c join public.calendars k on k.client_id = c.id
    where c.id = p_client_id and p_service is not null and k.service_id = p_service and private.booking_page_open(k)
    order by k.id limit 1;
    v_path := coalesce(v_path, public.client_booking_path(p_client_id));
  elsif p_kind = 'reschedule' then
    -- the caller's next visit that its change link can still move (the calendar's own policy)
    select a.id into v_appointment
    from public.appointments a left join public.calendars k on k.client_id = a.client_id and k.id = a.calendar_id
    where a.client_id = p_client_id and a.contact_id = w.o_contact_id and private.booking_change_state(a, k, 'reschedule') = 'open'
    order by a.starts_at, a.id limit 1;
  else
    -- the caller's visit waiting for its deposit (R5d-1's pay page)
    select a.id into v_appointment
    from public.appointments a join public.booking_payments b on b.appointment_id = a.id and b.client_id = a.client_id
    where a.client_id = p_client_id and a.contact_id = w.o_contact_id and b.state = 'pending' and (b.hold_until is null or b.hold_until > now())
      and a.status in ('booked', 'confirmed') and a.starts_at > now()
    order by a.starts_at, a.id limit 1;
  end if;
  if v_path is null and v_appointment is null then
    raise exception 'There is no link to send for that request.' using errcode = 'RC028';
  end if;
  -- the yes, once a call: masked before it is cut (EN548)
  insert into private.receptionist_text_consents (client_id, session_id, contact_id, phone_sha256, call_sid, stir_verstat, question, answer)
  values (p_client_id, p_session, w.o_contact_id, s.caller_sha256, v_call.provider_call_id, 'TN-Validation-Passed-A',
          left(private.mask_sensitive(btrim(p_question)), 300), left(private.mask_sensitive(btrim(p_answer)), 300))
  on conflict (session_id) do nothing;
  return (select jsonb_build_object('contact_id', w.o_contact_id, 'from', v_number.e164, 'business', c.name, 'timezone', c.timezone, 'pack_key', c.pack_key,
                                    'demo', coalesce(g.is_demo, false), 'path', v_path, 'appointment_id', v_appointment)
          from public.clients c left join public.agencies g on g.id = c.agency_id where c.id = p_client_id);
end;
$$;
revoke execute on function public.receptionist_text_begin(bigint, uuid, int, text, bigint, text, text) from public, anon, authenticated;
grant execute on function public.receptionist_text_begin(bigint, uuid, int, text, bigint, text, text) to service_role;

-- ---------------------------------------------------------------- a hold: the team task (NI3)

create function public.receptionist_text_held(p_client_id bigint, p_session uuid, p_gen int, p_kind text, p_service bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  s public.receptionist_sessions;
  v_key text := 'receptionist_text:' || p_session || ':' || p_kind;
  v_id bigint;
begin
  if p_client_id is null or p_session is null or p_gen is null or p_kind is null or p_kind not in ('booking', 'reschedule', 'pay') then
    raise exception 'a client, a session and its generation, and a link' using errcode = '22023';
  end if;
  begin
    s := private.receptionist_live(p_client_id, p_session, p_gen);
  exception when sqlstate 'RC023' then
    -- fix round 1 (EN556 M3): the call ended after its yes was kept (the caller said yes and hung up before the text could go): the task is
    -- still made, at any generation; only the task, never a send (the gate refuses an ended session)
    select x.* into s from public.receptionist_sessions x join public.clients c on c.id = x.client_id
    -- (the yes kept before the call's end: an ended call only, since a null end compares to nothing)
    where x.id = p_session and x.client_id = p_client_id and x.kind = 'live' and c.deleted_at is null
      and exists (select 1 from private.receptionist_text_consents t where t.client_id = p_client_id and t.session_id = x.id and t.at <= x.ended_at);
    if not found then
      raise exception 'This call has ended.' using errcode = 'RC023';
    end if;
  end;
  insert into public.tasks (client_id, contact_id, title, due_at, assignee_user_id, engine_key)
  select p_client_id, k.id,
         format('Follow up with %s: on a call, they asked for a text with %s, and it could not be sent.', coalesce(nullif(btrim(k.first_name), ''), 'the caller'),
                case p_kind when 'booking' then 'the booking page' || coalesce(' for ' || v.name, '') when 'reschedule' then 'the link to change their visit'
                            else 'the link to pay for their visit' end),
         null,
         coalesce(k.owner_user_id, r.message_to,
                  (select m.user_id from public.clients c join public.agency_members m on m.agency_id = c.agency_id and m.role = 'owner'
                   where c.id = p_client_id order by m.created_at, m.id limit 1)),
         v_key
  from (select 1) one
  left join public.contacts k on k.client_id = p_client_id and k.id = s.contact_id
  left join public.services v on v.client_id = p_client_id and v.id = p_service and p_kind = 'booking'
  left join public.receptionist_settings r on r.client_id = p_client_id
  on conflict (client_id, engine_key) do nothing
  returning id into v_id;
  return coalesce(v_id, (select t.id from public.tasks t where t.client_id = p_client_id and t.engine_key = v_key));
end;
$$;
revoke execute on function public.receptionist_text_held(bigint, uuid, int, text, bigint) from public, anon, authenticated;
grant execute on function public.receptionist_text_held(bigint, uuid, int, text, bigint) to service_role;

-- ---------------------------------------------------------------- the public page by the booking slug (Nm5)

create function public.receptionist_texts_page(p_slug text) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('business', c.name)
  from public.clients c
  where p_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and c.booking_slug = p_slug and c.deleted_at is null
    and not private.status_only_sms(c.id) and not private.pack_hipaa(c.id)
    and exists (select 1 from public.receptionist_settings r where r.client_id = c.id);
$$;
revoke execute on function public.receptionist_texts_page(text) from public, anon, authenticated;
grant execute on function public.receptionist_texts_page(text) to service_role;

-- ---------------------------------------------------------------- C345: find_times says a time is at the caller's address

-- As in 20261104180214_receptionist_booking.sql, with `address` (a customer-address calendar). A new column, so dropped first (no overload).
drop function public.receptionist_find_times(bigint, uuid, int, bigint, date);
create function public.receptionist_find_times(p_client_id bigint, p_session uuid, p_gen int, p_service bigint, p_from_day date)
returns table (calendar_id bigint, starts_at timestamptz, service_id bigint, fee boolean, address boolean)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  v_tz text;
  v_today date;
  v_from date;
begin
  if p_client_id is null or p_session is null or p_gen is null then
    raise exception 'a client, a session and its generation' using errcode = '22023';
  end if;
  perform private.receptionist_live(p_client_id, p_session, p_gen);
  if p_service is not null and not exists (select 1 from public.services x where x.client_id = p_client_id and x.id = p_service and x.active) then
    raise exception 'service not offered' using errcode = 'BK008';
  end if;
  select k.timezone into v_tz from public.clients k where k.id = p_client_id;
  v_today := (now() at time zone v_tz)::date;
  v_from := greatest(p_from_day, v_today); -- EN547 I1: no day or a past day is today
  return query
  with cal as (
    -- the owner's calendars of this client, in the owner's order; the service each would book
    select c.id, case when c.type = 'service_menu' then p_service else c.service_id end as svc, array_position(r.allowed_calendars, c.id) as n,
           c.location_kind = 'customer_address' as home
    from public.receptionist_settings r
    join public.calendars c on c.client_id = r.client_id and c.id = any (r.allowed_calendars)
    where r.client_id = p_client_id and c.active and c.type in ('personal', 'round_robin', 'service_menu')
      and (p_service is null or c.type = 'service_menu' or c.service_id = p_service)
  ),
  bookable as (
    select cal.*, coalesce(v.price_cents, 0) > 0 as fee from cal left join public.services v on v.client_id = p_client_id and v.id = cal.svc
    where cal.svc is null or (v.active and v.deposit_cents is null and v.deposit_percent_bp is null)
  ),
  free as (
    -- ponytail: 14 days of every listed calendar's slots; a narrower window per calendar if lists grow long
    select distinct on (f.starts_at) b.id, f.starts_at, b.svc, b.fee, b.home
    from bookable b
    cross join lateral private.calendar_slots_for(b.id, v_from::timestamp at time zone v_tz, (v_from + 14)::timestamp at time zone v_tz, v_tz, null, b.svc) f
    where f.reason is null
    order by f.starts_at, b.n
  ),
  spread as (
    select x.*, row_number() over (partition by (x.starts_at at time zone v_tz)::date, extract(hour from x.starts_at at time zone v_tz) < 12
                                   order by x.starts_at) as k
    from free x
  )
  select y.id, y.starts_at, y.svc, y.fee, y.home from spread y where y.k = 1 order by y.starts_at limit 3;
end;
$$;
revoke execute on function public.receptionist_find_times(bigint, uuid, int, bigint, date) from public, anon, authenticated;
grant execute on function public.receptionist_find_times(bigint, uuid, int, bigint, date) to service_role;

-- As in 20261104180214_receptionist_booking.sql (EN548's body), with the address a customer-address calendar needs (RC030, marked).
create or replace function public.receptionist_book(p_client_id bigint, p_session uuid, p_gen int, p_calendar bigint, p_starts_at timestamptz,
                                         p_service bigint, p_phone text, p_address text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  s public.receptionist_sessions;
  c public.calendars;
  v_call public.calls;
  v_service bigint;
  v_contact bigint;
  v_new boolean := false;
  v_bulk text;
  -- EN547 m1: the caller's own words, whitespace and control characters made single spaces, at most 300 characters. EN548 N1: masked
  -- before the cut, so a card number across character 300 is never kept in part where the notes guard cannot see it
  v_address text := nullif(btrim(left(btrim(private.mask_sensitive(regexp_replace(p_address, '[[:space:][:cntrl:]]+', ' ', 'g'))), 300)), '');
  v_id bigint;
begin
  if p_client_id is null or p_session is null or p_gen is null or p_calendar is null or p_starts_at is null then
    raise exception 'a client, a session and its generation, a calendar and a time' using errcode = '22023';
  end if;
  s := private.receptionist_live(p_client_id, p_session, p_gen);
  -- one booking a call (§8.4), under the session's lock
  if s.appointment_id is not null then
    raise exception 'This call already booked a visit.' using errcode = 'RC026';
  end if;
  select * into c from public.calendars k where k.id = p_calendar and k.client_id = p_client_id;
  if not found or not c.active or c.type not in ('personal', 'round_robin', 'service_menu')
     or not exists (select 1 from public.receptionist_settings r where r.client_id = p_client_id and p_calendar = any (r.allowed_calendars)) then
    raise exception 'That calendar isn''t on the receptionist''s list.' using errcode = 'RC024';
  end if;
  -- I6: a deposit is taken by the service's booking page, never on a call (the service appointment_book would book)
  v_service := case when c.type = 'service_menu' then p_service else coalesce(p_service, c.service_id) end;
  if exists (select 1 from public.services v where v.client_id = p_client_id and v.id = v_service
             and (v.deposit_cents is not null or v.deposit_percent_bp is not null)) then
    raise exception 'A visit with a deposit is booked on the booking page.' using errcode = 'RC025';
  end if;
  -- Carry C345 (EN550): a visit at the caller's address is booked only with it, as the booking page asks for it (RC030, fix round 1 EN556 N5)
  if c.location_kind = 'customer_address' and v_address is null then
    raise exception 'A visit at the caller''s address needs the address first.' using errcode = 'RC030';
  end if;

  -- the call's own contact, which is the session's; a call with none takes the number typed (C312)
  select * into v_call from public.calls k where k.id = s.call_id and k.client_id = p_client_id for update;
  if v_call.contact_id is distinct from s.contact_id then
    raise exception 'The receptionist can''t change this caller''s record.' using errcode = 'RC021';
  end if;
  v_contact := s.contact_id;
  if v_contact is null then
    if p_phone is null or p_phone !~ '^\+1[2-9][0-9]{2}[2-9][0-9]{6}$' then
      raise exception 'a contact, or the number typed' using errcode = 'BK005';
    end if;
    -- as the voice route's contactFor: the client's oldest contact with the number, never changed; else a lead made by import_contacts
    -- (its per-client lock matches the number again), which starts no "Contact created" run. EN547 m6: that lock is taken before the match, so
    -- a contact another import makes meanwhile is matched here, never filled in by the import (EN548 N2)
    perform pg_advisory_xact_lock(hashtextextended('import_contacts:' || p_client_id, 0));
    select k.id into v_contact from public.contacts k where k.client_id = p_client_id and k.phone = p_phone order by k.id limit 1;
    if v_contact is null then
      v_bulk := current_setting('engine.bulk', true);
      select i.contact_id, i.created into v_contact, v_new
      from public.import_contacts(p_client_id, jsonb_build_array(jsonb_build_object('phone', p_phone, 'source', 'Phone call', 'lead', true)), true) i;
      -- the import turns engine.bulk on for the rest of the transaction; the booking's own events must still fire
      perform set_config('engine.bulk', coalesce(v_bulk, ''), true);
    end if;
  end if;

  v_id := public.appointment_book(c.id, p_starts_at, v_contact, null, v_service, null, 'ai',
                                  case when v_address is not null then 'Address the caller gave: ' || v_address end);
  -- EN547 m8: a customer-address calendar's visit takes place at the caller's address, as booking_page_book sets it
  if c.location_kind = 'customer_address' and v_address is not null then
    update public.appointments a set location_text = v_address where a.id = v_id and a.client_id = p_client_id;
  end if;

  if s.contact_id is null then
    -- C335: the call and the session get the contact; contact_new true only when this call made it
    update public.calls k set contact_id = v_contact, contact_new = v_new where k.id = v_call.id and k.client_id = p_client_id;
    update public.receptionist_sessions x set contact_id = v_contact where x.id = s.id and x.client_id = p_client_id;
    -- the call on the contact's timeline, as call_record puts a call that comes with its contact
    insert into public.activities (client_id, contact_id, type, body) values (p_client_id, v_contact, 'call', jsonb_build_object('call_id', v_call.id));
  end if;
  update public.receptionist_sessions x set appointment_id = v_id where x.id = s.id and x.client_id = p_client_id;
  return v_id;
end;
$$;
revoke execute on function public.receptionist_book(bigint, uuid, int, bigint, timestamptz, bigint, text, text) from public, anon, authenticated;
grant execute on function public.receptionist_book(bigint, uuid, int, bigint, timestamptz, bigint, text, text) to service_role;
