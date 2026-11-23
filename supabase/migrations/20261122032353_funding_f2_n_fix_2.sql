-- Task F2-N fix round 2 (re-review task-f2-n-rereview.md I1, M2, M3, M5, M6; Ruling EN968). Renan asleep; decided on facts (EN971).
--  * private.funding_offer_match(text) (no API role): the first stretch of a text that reads as an offer, or null; up to 40 characters,
--    without a trailing period or comma. Now also: a number followed by k, grand, thousand, million, mil, dollar(s), bucks or usd (spaces
--    allowed); usd then digits; digits then $; a comma-thousands number such as 50,000 (in a funding text it is an amount); spaces before %;
--    offer, offers, offered, offering; approve, approved, approval, approvals and qualify, qualifies, qualified, qualifying, qualification,
--    each with pre- or pre; rate(s), factor(s), payback and term sheet(s) as before. The hidden characters dropped first are the comment's:
--    soft hyphen, U+034F, U+180E, U+200B-200F, U+202A-202E, U+2060-2064, U+2066-2069, U+FE00-FE0F, U+FEFF and the tag block
--    U+E0000-E007F. Deliberate dodges (0ffer, Cyrillic letters, spelled-out numbers) are accepted, as ruled.
--    shortcut: any number with k or mil counts as money (5k steps, 1234 K Street); narrow it if staff hit it.
--  * private.funding_offer_words(text) re-created as "funding_offer_match is not null" (same signature and grants).
--  * public.message_begin (newest body: 20261122010811_funding_f2_n_fix_1.sql) re-created: the typed check moves to the top, before the
--    Auto-pilot, receptionist and template checks, so its own words answer each case (M5). Nothing else changes.
--  * private.send_gate (newest body: 20261122010811_funding_f2_n_fix_1.sql) re-created, same 11 arguments: FUNDING_TEXT_OFFER carries
--    {"detail": {"match": ...}}, which message_begin returns as it is, for the refusal's words (M3).
--  * private.scheduled_message_check (newest body: 20261017065032_conversation_composer.sql), which scheduled_message_add and
--    scheduled_message_edit both call: a funding text that reads as an offer is refused FN012 (the match as the detail) when it is
--    scheduled or edited, so Send later never fails on it later (M6).
-- search_path = '' everywhere; grants restated; no new overloads.

-- ---------------------------------------------------------------- funding_offer_match, funding_offer_words

create function private.funding_offer_match(p_body text) returns text
language sql immutable set search_path = ''
as $$
  select left(rtrim((regexp_match(s,
    '(\$\s*[0-9][0-9,.]*|[0-9][0-9,.]*\s*\$|\m[0-9]+(?:[.,][0-9]+)*\s*(?:k|grand|thousand|million|mil|dollars?|bucks|usd)\M|\musd\s*[0-9][0-9,.]*'
    '|\m[0-9]{1,3}(?:,[0-9]{3})+\M|[0-9]+(?:[.,][0-9]+)?\s*%'
    '|\m(?:percent|offer(?:s|ed|ing)?|(?:pre-?)?approv(?:e|ed|al|als)|(?:pre-?)?qualif(?:y|ies|ied|ying|ication)|rates?|factors?|payback|term\s+sheets?)\M)',
    'i'))[1], '.,'), 40)
  from (select regexp_replace(normalize(coalesce(p_body, ''), NFKC),
                              '[\u00AD\u034F\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFE00-\uFE0F\uFEFF\U000E0000-\U000E007F]', '', 'g') as s) t;
$$;
revoke execute on function private.funding_offer_match(text) from public, anon, authenticated, service_role;

create or replace function private.funding_offer_words(p_body text) returns boolean
language sql immutable set search_path = ''
as $$
  select private.funding_offer_match(p_body) is not null;
$$;
revoke execute on function private.funding_offer_words(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- message_begin (newest body: 20261122010811_funding_f2_n_fix_1.sql)

-- As there, with the typed check first (Task F2-N fix round 2, marked).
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
  -- Ruling EN968 (F2-N fix round 1): `typed` marks a person's own typed text (the composer's and the contact page's Send, and Send later;
  -- server code only: src/lib/actions/messages.ts, src/lib/conversations/drain.ts): a member's transactional text of no kind, never
  -- Auto-pilot's, a template's, a system's or a receptionist's. The gate reads it for a funding client only (its body, for the offer words).
  -- Fix round 2 (re-review M5): checked first, before the Auto-pilot, receptionist and template checks, so its own words answer each case
  if p_send ? 'typed' and ((p_send -> 'typed') is distinct from 'true'::jsonb or (p_send ->> 'user_id') is null or v_assist is not null
                           or v_channel <> 'sms' or v_purpose <> 'transactional' or p_send ? 'template' or p_send ? 'system'
                           or p_send ? 'receptionist_session' or p_send ->> 'kind' is not null) then
    raise exception 'a typed text is a person''s own transactional text, from server code only' using errcode = '22023';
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
  -- Task F1-1 (§10): the template key is server code's own, a queued client message's (src/lib/connectors/client-messages.ts): never with a
  -- person or Auto-pilot, and text
  if p_send ? 'template' and (v_user is not null or v_assist is not null or jsonb_typeof(p_send -> 'template') <> 'string') then
    raise exception 'a template key is a queued client message''s own, from server code only' using errcode = '22023';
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
                              when p_send ? 'typed' then jsonb_build_object('typed', p_send ->> 'body') -- Ruling EN968
                              end,
                              p_send ->> 'template');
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

-- ---------------------------------------------------------------- send_gate (newest body: 20261122010811_funding_f2_n_fix_1.sql)

-- As there, with the offer's match in the refusal (Task F2-N fix round 2, marked).
create or replace function private.send_gate(p_client_id bigint, p_contact_id bigint, p_channel text, p_purpose text, p_workflow_id bigint,
                                  p_kind text, p_content_class text, p_send_anyway boolean, p_at timestamptz, p_outreach jsonb,
                                  p_template text default null) returns jsonb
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
  v_typed boolean;
  v_match text;
begin
  if p_client_id is null or p_contact_id is null or p_at is null or p_channel is null or p_channel not in ('sms', 'email', 'voice')
     or p_purpose is null or p_purpose not in ('marketing', 'transactional', 'outreach') then
    raise exception 'not a customer message' using errcode = '22023';
  end if;
  -- Task DS-9 (C541): a typed demo client's contacts hold made-up numbers and its calls rang the owner's own phone: nothing goes, whoever sends
  if exists (select 1 from public.demo_prospects d where d.client_id = p_client_id) then
    return private.gate_result('block', 'DEMO_CLIENT', null, 'none', false);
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
    -- Ruling EN962 (F2-N): a funding client may text through its own Twilio too; credit repair through GoHighLevel only (private.twilio_off).
    -- The content rules below are unchanged for every provider
    if v_s.sms_provider is distinct from 'ghl' and (v_s.sms_provider is distinct from 'twilio' or private.twilio_off(p_client_id)) then
      return private.gate_result('block', 'SMS_PROVIDER_NOT_ALLOWED', null, 'email', v_first);
    end if;
    if p_purpose <> 'transactional' or p_content_class is null or p_content_class not in ('status', 'document', 'stip', 'appointment') then
      return private.gate_result('block', 'SMS_CONTENT_CLASS', null, 'email', v_first);
    end if;
    -- Ruling EN968 (F2-N fix round 1): a person's own typed text on a funding account ({"typed": its body}, which only message_begin
    -- passes, for a member's own Send or Send later) goes to anyone who agreed to texts, with or without a deal, unless it reads as an offer
    -- (private.funding_offer_words: FUNDING_TEXT_OFFER, by email). Consent, STOP and every later gate still apply; credit repair is not touched
    v_typed := coalesce(jsonb_typeof(p_outreach -> 'typed') = 'string' and (select c.pack_key from public.clients c where c.id = p_client_id) = 'funding', false);
    if not v_typed and not exists (select 1 from public.opportunities o where o.client_id = p_client_id and o.contact_id = p_contact_id) then
      return private.gate_result('block', 'SMS_NOT_A_CLIENT', null, 'email', v_first);
    end if;
    -- Task F1-1 (§10): any other funding text is a status update or an appointment reminder from its fixed template (the queued client
    -- message's key, which only message_begin passes), else email; credit repair is not touched. Consent and STOP are gates 3 and 4 below
    if (select c.pack_key from public.clients c where c.id = p_client_id) = 'funding'
       and p_template is distinct from 'status_update' and p_template is distinct from 'appointment_reminder' then
      if not v_typed then
        return private.gate_result('block', 'FUNDING_TEXT_NOT_ALLOWED', null, 'email', v_first);
      end if;
      -- fix round 2 (re-review M3): with what tripped it, the first match, for the refusal's words
      v_match := private.funding_offer_match(p_outreach ->> 'typed');
      if v_match is not null then
        return private.gate_result('block', 'FUNDING_TEXT_OFFER', null, 'email', v_first) || jsonb_build_object('detail', jsonb_build_object('match', v_match));
      end if;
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
revoke execute on function private.send_gate(bigint, bigint, text, text, bigint, text, text, boolean, timestamptz, jsonb, text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- scheduled_message_check (newest body: 20261017065032_conversation_composer.sql)

-- As there, with a funding offer text refused up front (Task F2-N fix round 2, marked).
create or replace function private.scheduled_message_check(p_client_id bigint, p_channel text, p_from_number text, p_subject text, p_body text,
                                                p_cc text[], p_bcc text[], p_send_at timestamptz) returns void
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_match text;
begin
  if p_channel is null or p_channel not in ('sms', 'email') or p_body is null or char_length(btrim(p_body)) not between 1 and 5000
     or char_length(coalesce(p_subject, '')) > 200 or (p_channel = 'email' and btrim(coalesce(p_subject, '')) = '')
     or cardinality(coalesce(p_cc, '{}')) > 10 or cardinality(coalesce(p_bcc, '{}')) > 10
     or (p_channel = 'sms' and (cardinality(coalesce(p_cc, '{}')) > 0 or cardinality(coalesce(p_bcc, '{}')) > 0 or coalesce(p_subject, '') <> ''))
     or (p_channel = 'email' and p_from_number is not null)
     or exists (select 1 from unnest(coalesce(p_cc, '{}') || coalesce(p_bcc, '{}')) a (address)
                where a.address is null or a.address !~ '^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$' or char_length(a.address) > 254) then
    raise exception 'not a message the composer sends' using errcode = '22023';
  end if;
  if p_from_number is not null and not exists (select 1 from public.phone_numbers n where n.client_id = p_client_id and n.e164 = p_from_number) then
    raise exception 'not one of the client''s numbers' using errcode = 'CV005';
  end if;
  if p_send_at is null or p_send_at <= now() or p_send_at > now() + interval '1 year' then
    raise exception 'send_at is not in the next year' using errcode = 'CV003';
  end if;
  -- Task F2-N fix round 2 (re-review M6; Ruling EN968): a funding text that reads as an offer is refused when it is scheduled or edited, in
  -- the words its send would give (FN012, the first match as the detail), so it never fails later
  if p_channel = 'sms' and (select c.pack_key from public.clients c where c.id = p_client_id) = 'funding' then
    v_match := private.funding_offer_match(p_body);
    if v_match is not null then
      raise exception 'a funding text reads as an offer' using errcode = 'FN012', detail = v_match;
    end if;
  end if;
end;
$$;
revoke execute on function private.scheduled_message_check(bigint, text, text, text, text, text[], text[], timestamptz) from public, anon, authenticated, service_role;
