-- Task R6d-2 (lead engine spec rev 8 R6d "The yes flow" and "Booking", Screen decisions 7 and 8; Rulings EN418, EN425; EN428 C1, C4, C9,
-- C28, C31; carries C227, C236; R6d-1 concern 5 and not built 3): the answer to a positive reply, its deal, its booking and what follows.
--  * public.outreach_yes_start (service role): a reply labelled interested, wants a time or has a question puts its lead's deal in Sales at
--    "Replied / Interested" (once per lead, owned by the run's owner); the caller then starts the full audit (business_audit_reply_start:
--    the person tasks the run owner's and optional, EN428 C28) and drafts the answer (outreach_checks kind answer, src/lib/outreach/answers.ts).
--  * public.outreach_answer_send (people): a person sends an answer that passed both checks and quotes only current facts: owners, admins, the
--    run's reviewers and the person whose mailbox received the reply; it records them as approver and sender and makes the answer's one-time
--    booking link (as booking_once_make makes one: the run's calendar while its page books, this contact, one booking or 7 days [A]).
--  * public.message_begin (newest body 20261027064349_outreach_gate.sql; grants restated): an answer may carry that link as its own paragraph
--    above the footer, outside the checked text; and (R6d-1 concern 5) a person's own email to a prospect of Trifecta's own account who is no
--    customer and has booked no call is refused (OB053): such a prospect is answered from Replies.
--  * private.send_gate (newest body 20261028031742_outreach_replies.sql; grants restated): carry C227: an answer goes only to a reply from that
--    contact, from the mailbox that received it, in the Gmail thread of the send it answered, with a valid one-time link of the run's
--    calendar (OUTREACH_ANSWER); it is sent by a person whatever the mode; it counts in the mailbox's day but no cap holds it; every hold,
--    block, Do not disturb, consent, address, window and content rule still applies. Carry C236: a first email or an answer waits (OB033)
--    while a fact it quotes is not current (R6b-4's private.outreach_facts_not_current). R6d-1 not built 3: a follow-up waits (OB054) until
--    the day after the date the contact's newest reply asked us to wait until (messages.waits_until, public.outreach_reply_wait).
--  * public.outreach_draft_revise (newest body 20261026120058_outreach_engine_hooks.sql; grants restated): the editor opens an answer too,
--    until it went.
--  * Appointments of a prospect with a deal (spec R6d "Booking"): the booking goes on the deal with a prep task for its owner; completed, the
--    deal moves to "Discovery held" with the task "Send the proposal".
--  * public.outbound_held_end (newest body 20261027124254_outreach_deliverability.sql; grants restated): an OB054 wait, which the prospect
--    asked for, never ends the lead as a stuck hold (C226) does.
--  * Fix round (Ruling EN479): private.outreach_hold_ends (newest body 20261027124254_outreach_deliverability.sql; grants restated): the wait a
--    reply asked for (OB054) is a boundary, so a hold after it counts from its own first line (I1). outreach_reply_wait wakes the contact's
--    prospecting follow-up held for the wait when the day changes or clears (I2), and opens a finished task again only on a new day (M3).
--    outreach_answer_send answers a positive reply, or a not-now reply once its day has come (OB055, I3), and audits the press
--    (outreach.answer_send_pressed, M9). public.outreach_answer_link: whether Send adds a link, for the board (M4). The booking line says
--    the link's 7 days (M5).
--  * Fix round 2 (Ruling EN482): OB055 is never open on a NULL label or day (R2); an answer's footer names the newest site read whatever its
--    age, in the gate as in the app (R1).
-- Codes: OB053 (a person's own email to a prospect), OB054 (a follow-up waiting for the date a reply gave), OB055 (no answer to this reply now),
-- OUTREACH_ANSWER; OB033 as R6b-4's.

-- ---------------------------------------------------------------- the date a reply asked us to wait until

alter table public.messages add column waits_until date;
comment on column public.messages.waits_until is
  'R6d-2: on a prospect''s "not now" or out-of-office reply, the day it asked us to wait until (read from its text, else the default); follow-ups wait until the day after.';

-- ---------------------------------------------------------------- helpers (not definers; their definer callers checked access)

-- The contact's newest lead of a prospecting run (Trifecta's own account only has them), or a row of nulls.
create function private.outreach_lead_of(p_client_id bigint, p_contact_id bigint) returns public.outbound_leads
language sql stable set search_path = ''
as $$
  select l.* from public.outbound_leads l join public.outbound_runs r on r.client_id = l.client_id and r.id = l.run_id
  where l.client_id = p_client_id and l.contact_id = p_contact_id and r.kind = 'prospecting'
  order by l.id desc limit 1;
$$;
revoke execute on function private.outreach_lead_of(bigint, bigint) from public, anon, authenticated, service_role;

-- R6d-1 concern 5: a prospect (a lead of a prospecting run) who is no customer (no won deal) and has booked no call (an appointment not
-- cancelled) is written to only through the answer path.
create function private.outreach_answered_only(p_client_id bigint, p_contact_id bigint) returns boolean
language sql stable set search_path = ''
as $$
  select (private.outreach_lead_of(p_client_id, p_contact_id)).id is not null
     and not exists (select 1 from public.opportunities o where o.client_id = p_client_id and o.contact_id = p_contact_id and o.status = 'won')
     and not exists (select 1 from public.appointments a where a.client_id = p_client_id and a.contact_id = p_contact_id and a.status <> 'cancelled');
$$;
revoke execute on function private.outreach_answered_only(bigint, bigint) from public, anon, authenticated, service_role;

-- Whether an answer to this reply went or may have (a message of any revision of its check, begun and not failed).
create function private.outreach_answer_went(p_client_id bigint, p_reply_id bigint) returns boolean
language sql stable set search_path = ''
as $$
  select exists (select 1 from public.messages m join public.outreach_checks c on c.client_id = m.client_id and c.id = m.check_id
                 where m.client_id = p_client_id and c.kind = 'answer' and c.reply_message_id = p_reply_id
                   and m.status in ('sending', 'sent', 'delivered', 'unknown', 'demo'));
$$;
revoke execute on function private.outreach_answer_went(bigint, bigint) from public, anon, authenticated, service_role;

-- The Gmail thread an answer to reply p_reply_id goes in (carry C227): the thread of the send that reply answered, from the reply's mailbox to
-- its contact (the send's link's thread, else the send's own id: a first email starts its thread [A]); null when there is none. The gate and
-- a person's Send read it alike.
create function private.outreach_answer_thread(p_client_id bigint, p_reply_id bigint) returns text
language sql stable set search_path = ''
as $$
  select coalesce((select l.thread_id from private.outreach_links l where l.client_id = p_client_id and l.message_id = s.id), s.provider_id)
  from public.messages r
  join public.contacts k on k.client_id = r.client_id and k.id = r.contact_id
  cross join lateral private.outreach_answered_send(p_client_id, r.mailbox_id, k.email, null, r.created_at) s
  where r.client_id = p_client_id and r.id = p_reply_id and s.id is not null; -- the gate checks it is a reply
$$;
revoke execute on function private.outreach_answer_thread(bigint, bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- message_begin (re-created from 20261027064349_outreach_gate.sql)

-- As there, with the answer's booking link paragraph and the guard for a person's own email to a prospect (OB053).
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
  if v_user is not null and v_channel = 'email' and v_purpose <> 'outreach' and private.outreach_answered_only(p_client_id, p_contact_id) then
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

-- ---------------------------------------------------------------- the send gate (re-created from 20261028031742_outreach_replies.sql)

-- As there, with the answer's path (C227), facts no longer current (C236) and the wait a reply asked for (OB054).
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
    -- out-of-office return, a "not now" date, or the default when no date could be read: outreach_reply_wait)
    select m.waits_until into v_wait from public.messages m
    where m.client_id = p_client_id and m.contact_id = p_contact_id and m.direction = 'in' and m.mailbox_id is not null
    order by m.created_at desc, m.id desc limit 1;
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
  if v_consent is null and (v_sms or p_purpose = 'marketing') then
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

-- ---------------------------------------------------------------- the editor (re-created from 20261026120058_outreach_engine_hooks.sql)

-- As there, and an answer opens until it went.
create or replace function public.outreach_draft_revise(p_client_id bigint, p_check_id bigint, p_structure jsonb) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v public.outreach_checks;
begin
  perform private.require_client_access(p_client_id); -- membership, then aal2
  perform private.require_own_account(p_client_id);
  if jsonb_typeof(p_structure) is distinct from 'object' or octet_length(p_structure::text) > 20000 then
    raise exception 'A draft is a subject and its sentences.' using errcode = '22023';
  end if;
  select * into v from public.outreach_checks c where c.client_id = p_client_id and c.id = p_check_id;
  if not found then
    raise exception 'check not found' using errcode = '42501';
  end if;
  -- Task R6d-2: an answer is edited until it went (an approved answer the gate held is edited into a new, unapproved revision)
  if v.kind = 'answer' then
    if private.outreach_answer_went(p_client_id, v.reply_message_id) then
      raise exception 'This answer was sent already.' using errcode = '55000';
    end if;
  elsif v.approved_at is not null or v.sent_by is not null then
    raise exception 'This email was approved already.' using errcode = '55000';
  end if;
  if v.superseded_by is not null then
    raise exception 'This version was changed since. Reload to see the newest.' using errcode = '55000';
  end if;
  return jsonb_build_object('lead_id', v.lead_id, 'step', v.step, 'enrollment_id', v.enrollment_id, 'node_id', v.node_id, 'visit_no', v.visit_no,
                            'sender_id', v.sender_id, 'previous_message_id', v.previous_message_id, 'kind', v.kind, 'reply_message_id', v.reply_message_id);
end;
$$;
revoke execute on function public.outreach_draft_revise(bigint, bigint, jsonb) from public, anon;
grant execute on function public.outreach_draft_revise(bigint, bigint, jsonb) to authenticated;

-- ---------------------------------------------------------------- the "yes" flow's deal

-- The poll's (or a person's relabel's) next step for a reply labelled interested, wants a time or has a question (service role, through
-- scopedDb): its lead's deal in Sales at "Replied / Interested", owned by the run's owner, made once per lead (a lead whose deal is gone gets
-- a new one). Answers {lead_id, company_id, owner, calendar_id, opportunity_id, made, received_at}; null for any other reply, or a reply of no
-- prospecting lead. No deal is made when the account has no such stage (opportunity_id null).
create function public.outreach_yes_start(p_client_id bigint, p_message_id bigint) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v public.messages;
  v_lead public.outbound_leads;
  v_run public.outbound_runs;
  v_stage public.pipeline_stages;
  v_deal bigint;
  v_made boolean := false;
begin
  perform private.require_own_account(p_client_id); -- OB001
  select * into v from public.messages m where m.client_id = p_client_id and m.id = p_message_id and m.direction = 'in' and m.mailbox_id is not null;
  if not found or v.reply_label is null or v.reply_label not in ('interested', 'wants_time', 'question') then
    return null;
  end if;
  v_lead := private.outreach_lead_of(p_client_id, v.contact_id);
  if v_lead.id is null then
    return null;
  end if;
  select * into v_lead from public.outbound_leads l where l.id = v_lead.id for update; -- two polls of one lead queue here
  select * into v_run from public.outbound_runs r where r.client_id = p_client_id and r.id = v_lead.run_id;
  v_deal := v_lead.opportunity_id;
  if v_deal is null then
    select s.* into v_stage from public.pipeline_stages s join public.pipelines p on p.client_id = s.client_id and p.id = s.pipeline_id
    where s.client_id = p_client_id and p.key = 'sales' and s.key = 'replied';
    if v_stage.id is not null then
      insert into public.opportunities (client_id, pipeline_id, stage_id, contact_id, company_id, name, owner_user_id)
      values (p_client_id, v_stage.pipeline_id, v_stage.id, v.contact_id, v_lead.company_id,
              coalesce(nullif(btrim((select k.name from public.companies k where k.client_id = p_client_id and k.id = v_lead.company_id)), ''), 'A prospect'),
              v_run.created_by)
      returning id into v_deal;
      update public.outbound_leads l set opportunity_id = v_deal where l.id = v_lead.id;
      v_made := true;
    end if;
  end if;
  return jsonb_build_object('lead_id', v_lead.id, 'company_id', v_lead.company_id, 'owner', v_run.created_by, 'calendar_id', v_run.calendar_id,
                            'opportunity_id', v_deal, 'made', v_made, 'received_at', v.created_at);
end;
$$;
revoke execute on function public.outreach_yes_start(bigint, bigint) from public, anon, authenticated;
grant execute on function public.outreach_yes_start(bigint, bigint) to service_role;

-- ---------------------------------------------------------------- a person sends an answer

-- A person's Send on an answer (Screen decision 7; carry C227): the newest revision of an answer that passed both checks (OB024) and quotes
-- only current facts (OB033), not sent yet (55000), to a reply labelled interested, wants a time or has a question, or (fix round, EN479 I3)
-- not now once the day it gave has come in the account's zone (OB055 for any other); owners, admins, the run's reviewers and the person
-- whose mailbox received the reply
-- (CR007 for anyone else). It records them as the answer's approver (the first time) and sender, and makes its one-time booking link from
-- p_link_hash (the server's token's sha256) for the run's calendar while its page books, for this contact, one booking or 7 days [A], as
-- booking_once_make does. The service role then begins the send (message_begin and the gate). Answers {lead_id, contact_id, mailbox_id,
-- subject, body, link (whether a link was made), reply_provider_id, thread_id (outreach_answer_thread), company_name}. Pressing Send again after the gate held it records the sender again
-- and makes a new link (the unused one expires).
create function public.outreach_answer_send(p_client_id bigint, p_check_id bigint, p_link_hash bytea) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v public.outreach_checks;
  v_lead public.outbound_leads;
  v_run public.outbound_runs;
  v_reply public.messages;
  v_calendar public.calendars;
  v_me uuid := (select auth.uid());
  v_link boolean := false;
begin
  perform private.require_client_access(p_client_id); -- membership, then aal2
  perform private.require_own_account(p_client_id);
  select * into v from public.outreach_checks c where c.client_id = p_client_id and c.id = p_check_id and c.kind = 'answer' for update;
  if not found then
    raise exception 'check not found' using errcode = '42501';
  end if;
  select * into v_lead from public.outbound_leads l where l.client_id = p_client_id and l.id = v.lead_id;
  select * into v_run from public.outbound_runs r where r.client_id = p_client_id and r.id = v_lead.run_id;
  select * into v_reply from public.messages m where m.client_id = p_client_id and m.id = v.reply_message_id;
  if not (private.is_client_admin(p_client_id) or v_me = any (coalesce(v_run.reviewers, '{}'))
          or exists (select 1 from public.sender_mailboxes b where b.client_id = p_client_id and b.id = v_reply.mailbox_id and b.person_id = v_me)) then
    raise exception 'Only owners, admins, the run''s reviewers and the mailbox''s own person send its answers.' using errcode = 'CR007';
  end if;
  if v.superseded_by is not null then
    raise exception 'This version was changed since. Reload to see the newest.' using errcode = '55000';
  end if;
  if not v.passed or v.subject is null then
    raise exception 'This answer has not passed both checks.' using errcode = 'OB024';
  end if;
  if exists (select 1 from private.outreach_facts_not_current(p_client_id, v.lead_id, v.structure)) then
    raise exception 'This answer quotes a fact that is out of date or no longer open.' using errcode = 'OB033';
  end if;
  if private.outreach_answer_went(p_client_id, v.reply_message_id) then
    raise exception 'This answer was sent already.' using errcode = '55000';
  end if;
  -- fix round 2 (EN482 R2): a NULL label or day is no answer's reply (never open on a NULL)
  if not coalesce(v_reply.reply_label in ('interested', 'wants_time', 'question')
                  or (v_reply.reply_label = 'not_now' and v_reply.waits_until <= (now() at time zone (select c.timezone from public.clients c where c.id = p_client_id))::date),
                  false) then
    raise exception 'This reply asks for no answer now.' using errcode = 'OB055';
  end if;
  if p_link_hash is not null and octet_length(p_link_hash) <> 32 then
    raise exception 'a token hash' using errcode = '22023';
  end if;
  update public.outreach_checks c set approved_by = coalesce(c.approved_by, v_me), approved_at = coalesce(c.approved_at, now()), sent_by = v_me where c.id = v.id;
  select * into v_calendar from public.calendars k where k.client_id = p_client_id and k.id = v_run.calendar_id;
  if p_link_hash is not null and v_calendar.id is not null and private.booking_page_open(v_calendar) then
    insert into private.booking_once (token_hash, client_id, calendar_id, contact_id, created_by, expires_at)
    values (p_link_hash, p_client_id, v_calendar.id, v_lead.contact_id, v_me, now() + interval '7 days');
    v_link := true;
  end if;
  perform private.audit(k.agency_id, k.id, 'outreach.answer_send_pressed', 'outreach_check', v.id::text, null, -- the gate then decides (EN479 M9)
                        jsonb_build_object('lead_id', v.lead_id, 'reply_message_id', v.reply_message_id, 'link', v_link), v_me)
  from public.clients k where k.id = p_client_id;
  return jsonb_build_object('lead_id', v.lead_id, 'contact_id', v_lead.contact_id, 'mailbox_id', v_reply.mailbox_id, 'subject', v.subject, 'body', v.body,
                            'link', v_link, 'reply_provider_id', v_reply.provider_id, 'thread_id', private.outreach_answer_thread(p_client_id, v_reply.id),
                            'company_name', v.company_name);
end;
$$;
revoke execute on function public.outreach_answer_send(bigint, bigint, bytea) from public, anon;
grant execute on function public.outreach_answer_send(bigint, bigint, bytea) to authenticated;

-- Fix round (EN479 M4): whether Send on answer p_check_id adds a booking link (the run's calendar books now), as outreach_answer_send decides
-- it; for the Replies board and the answer's editor. Members (membership, aal2) of Trifecta's own account.
create function public.outreach_answer_link(p_client_id bigint, p_check_id bigint) returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_calendar public.calendars;
begin
  perform private.require_client_access(p_client_id); -- membership, then aal2
  perform private.require_own_account(p_client_id);
  select k.* into v_calendar from public.outreach_checks c
  join public.outbound_leads l on l.client_id = c.client_id and l.id = c.lead_id
  join public.outbound_runs r on r.client_id = l.client_id and r.id = l.run_id
  join public.calendars k on k.client_id = r.client_id and k.id = r.calendar_id
  where c.client_id = p_client_id and c.id = p_check_id and c.kind = 'answer';
  return v_calendar.id is not null and private.booking_page_open(v_calendar);
end;
$$;
revoke execute on function public.outreach_answer_link(bigint, bigint) from public, anon;
grant execute on function public.outreach_answer_link(bigint, bigint) to authenticated;

-- ---------------------------------------------------------------- the wait a reply asked for (R6d-1 not built 3)

-- The day a prospect's "not now" or out-of-office reply asked us to wait until (service role, through scopedDb: the poll's reading of the
-- text, or a person's relabel's): stored on the reply; any other label clears it. A "not now" also gives the run's owner a task for that
-- day, 9 a.m. in the account's zone ("a person writes when they asked", from Prospecting, Replies), one per reply, moved with a new date and
-- done when the label goes. Fix round (EN479): a finished task opens again only on a new day (M3); a changed or cleared day wakes the
-- contact's prospecting follow-ups held for the wait (OB054), so the gate decides them again now (I2).
create function public.outreach_reply_wait(p_client_id bigint, p_message_id bigint, p_until date) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.messages;
  v_lead public.outbound_leads;
  v_until date;
  v_zone text := (select c.timezone from public.clients c where c.id = p_client_id);
  v_name text;
begin
  perform private.require_own_account(p_client_id); -- OB001
  select * into v from public.messages m where m.client_id = p_client_id and m.id = p_message_id and m.direction = 'in' and m.mailbox_id is not null for update;
  if not found then
    raise exception 'reply not found' using errcode = '42501';
  end if;
  if v.reply_label in ('not_now', 'out_of_office') then
    -- a day of slack either side: the date is read in the contact's zone, else the account's
    if p_until is null or p_until < (v.created_at at time zone v_zone)::date - 1 or p_until > (v.created_at at time zone v_zone)::date + 401 then
      raise exception 'a day from the reply to 400 days after it' using errcode = '22023';
    end if;
    v_until := p_until;
  end if;
  update public.messages m set waits_until = v_until where m.id = v.id;
  if v.waits_until is distinct from v_until then
    update public.enrollments e set next_run_at = now()
    where e.client_id = p_client_id and e.contact_id = v.contact_id and e.status = 'active' and e.error_code = 'OB054'
      and e.workflow_id in (select r.workflow_id from public.outbound_runs r where r.client_id = p_client_id and r.kind = 'prospecting');
  end if;
  if v.reply_label = 'not_now' then
    v_lead := private.outreach_lead_of(p_client_id, v.contact_id);
    select nullif(btrim(k.name), '') into v_name from public.companies k where k.client_id = p_client_id and k.id = v_lead.company_id;
    insert into public.tasks as t (client_id, contact_id, opportunity_id, assignee_user_id, title, due_at, engine_key)
    values (p_client_id, v.contact_id, v_lead.opportunity_id, (select r.created_by from public.outbound_runs r where r.client_id = p_client_id and r.id = v_lead.run_id),
            'Write to ' || coalesce(v_name, 'the prospect') || ' again from Replies: they asked us to wait until now', (v_until::timestamp + time '09:00') at time zone v_zone,
            'outreach_wait:' || v.id)
    on conflict (client_id, engine_key) do update set due_at = excluded.due_at, done_at = null where t.due_at is distinct from excluded.due_at;
  else
    update public.tasks t set done_at = now() where t.client_id = p_client_id and t.engine_key = 'outreach_wait:' || v.id and t.done_at is null;
  end if;
end;
$$;
revoke execute on function public.outreach_reply_wait(bigint, bigint, date) from public, anon, authenticated;
grant execute on function public.outreach_reply_wait(bigint, bigint, date) to service_role;

-- ---------------------------------------------------------------- the booked call and after (spec R6d "Booking")

-- A call a prospect books goes on their deal (the open deal their lead made, when the booking names none).
create function private.outreach_appointment_deal() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_lead public.outbound_leads := private.outreach_lead_of(new.client_id, new.contact_id);
begin
  if new.opportunity_id is null and v_lead.opportunity_id is not null
     and exists (select 1 from public.opportunities o where o.client_id = new.client_id and o.id = v_lead.opportunity_id and o.status = 'open') then
    new.opportunity_id := v_lead.opportunity_id;
  end if;
  return new;
end;
$$;
revoke execute on function private.outreach_appointment_deal() from public, anon, authenticated, service_role;
create trigger outreach_appointment_deal before insert on public.appointments for each row execute function private.outreach_appointment_deal();

-- Then, on a prospect's deal (the deal their lead made): a booking gives the deal's owner a prep task (read the site check's findings); a
-- completed call moves a deal before "Discovery held" there, with the task "Send the proposal" (its "Use audit findings" is on the proposal,
-- once the full audit is reviewed). Each task once (its key).
create function private.outreach_appointment_after() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_deal public.opportunities;
  v_held public.pipeline_stages;
  v_name text;
begin
  select o.* into v_deal from public.opportunities o
  where o.client_id = new.client_id and o.id = new.opportunity_id and o.id = (private.outreach_lead_of(new.client_id, new.contact_id)).opportunity_id;
  if v_deal.id is null or v_deal.status <> 'open' then
    return null;
  end if;
  select nullif(btrim(k.name), '') into v_name from public.companies k where k.client_id = new.client_id and k.id = v_deal.company_id;
  v_name := coalesce(v_name, v_deal.name);
  if tg_op = 'INSERT' and new.status in ('booked', 'confirmed') then
    insert into public.tasks (client_id, contact_id, opportunity_id, assignee_user_id, title, due_at, engine_key)
    values (new.client_id, new.contact_id, v_deal.id, v_deal.owner_user_id,
            'Prepare for the discovery call with ' || v_name || ': read the site check''s findings first', new.starts_at, 'outreach_prep:' || new.id)
    on conflict (client_id, engine_key) do nothing;
  elsif tg_op = 'UPDATE' and new.status = 'completed' and old.status is distinct from 'completed' then
    select s.* into v_held from public.pipeline_stages s where s.client_id = new.client_id and s.pipeline_id = v_deal.pipeline_id and s.key = 'discovery_held';
    if v_held.id is not null and (select s.position from public.pipeline_stages s where s.id = v_deal.stage_id) < v_held.position then
      update public.opportunities o set stage_id = v_held.id where o.id = v_deal.id;
    end if;
    insert into public.tasks (client_id, contact_id, opportunity_id, assignee_user_id, title, due_at, engine_key)
    values (new.client_id, new.contact_id, v_deal.id, v_deal.owner_user_id, 'Send the proposal to ' || v_name || ': Use audit findings on its proposal adds the reviewed site check',
            now() + interval '1 day', 'outreach_proposal:' || v_deal.id)
    on conflict (client_id, engine_key) do nothing;
  end if;
  return null;
end;
$$;
revoke execute on function private.outreach_appointment_after() from public, anon, authenticated, service_role;
create trigger outreach_appointment_after after insert or update of status on public.appointments for each row execute function private.outreach_appointment_after();

-- ---------------------------------------------------------------- holds that end (re-created from 20261027124254_outreach_deliverability.sql)

-- As there (when a held run ends: 5 business days, in the account's zone, after the later of its first held line since its last other line
-- and its mailbox's Resume), except (fix round, EN479 I1) that a held line for the wait a reply asked for (OB054) is a boundary like any other
-- line: a hold after the wait lifts counts from its own first line, never from the wait's.
create or replace function private.outreach_hold_ends(p_client bigint, p_enrollment bigint, p_mailbox bigint) returns timestamptz
language sql stable set search_path = ''
as $$
  select private.add_business_days(greatest(h.since, b.resumed_at), 5, c.timezone)
  from public.clients c
  cross join lateral (
    select min(ev.created_at) as since from public.enrollment_events ev
    where ev.client_id = p_client and ev.enrollment_id = p_enrollment and ev.kind = 'held'
      and ev.created_at > coalesce((select max(x.created_at) from public.enrollment_events x
                                    where x.client_id = p_client and x.enrollment_id = p_enrollment
                                      and (x.kind <> 'held' or x.reason_code = 'OB054')), '-infinity')) h
  left join public.sender_mailboxes b on b.client_id = p_client and b.id = p_mailbox
  where c.id = p_client and h.since is not null;
$$;
revoke execute on function private.outreach_hold_ends(bigint, bigint, bigint) from public, anon, authenticated, service_role;

-- As there, except a follow-up waiting for the date the prospect's reply gave (OB054): the prospect asked for that wait, so it never ends
-- the lead as a stuck hold does.
create or replace function public.outbound_held_end(p_at timestamptz) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
  v_count int := 0;
begin
  for r in
    select e.id, e.error_code, l.id as lead_id, private.outreach_hold_ends(e.client_id, e.id, l.mailbox_id) as ends
    from public.outbound_runs o
    join public.clients c on c.id = o.client_id and c.deleted_at is null
    join public.enrollments e on e.client_id = o.client_id and e.workflow_id = o.workflow_id and e.status = 'active' and e.error_code is not null and not e.test
    join public.outbound_leads l on l.client_id = o.client_id and l.run_id = o.id and l.contact_id = e.contact_id and l.state in ('approved', 'contacted')
    where o.kind = 'prospecting' and private.is_trifecta_account(o.client_id)
      and e.error_code is distinct from 'OB054' -- Task R6d-2: a wait the prospect asked for is not a stuck hold
      and private.outreach_hold_ends(e.client_id, e.id, l.mailbox_id) <= p_at
      and (e.locked_until is null or e.locked_until < now())
      and not exists (select 1 from public.step_runs x where x.enrollment_id = e.id and x.node_id = e.node_id and x.visit_no = e.visit_no and x.status = 'started')
    for update of e skip locked
  loop
    update public.enrollments x set status = 'exited', error_code = 'HELD_TOO_LONG', ended_at = now(), locked_until = null where x.id = r.id;
    perform private.engine_history(r.id, 'exited', 'HELD_TOO_LONG', null, jsonb_build_object('held', r.error_code, 'ends', r.ends));
    update public.outbound_leads l set state = 'ended', reason = 'held_too_long:' || left(lower(r.error_code), 40) where l.id = r.lead_id;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
revoke execute on function public.outbound_held_end(timestamptz) from public, anon, authenticated;
grant execute on function public.outbound_held_end(timestamptz) to service_role;
