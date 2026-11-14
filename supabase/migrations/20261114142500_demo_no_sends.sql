-- Task DS-9 (C541, Ruling EN843): a typed demo client (one with a demo_prospects row) reaches no one, whoever presses what. Only adds checks.
--  * public.client_is_demo (members, MFA; the service role): whether the client is a demo prospect's, for any member who reaches it (an
--    unreachable client answers false). demo_prospects stays owner-read; the contact page and the client layout ask this instead, so admins
--    and staff see the same as the owner: no Call, no Send a message, no top-bar phone button, no payment, signature or invoice send.
--  * private.send_gate (newest body: 20261107075035_funding_f1_texts.sql) re-created, same 11 arguments: first, a demo client's message or
--    call is blocked, DEMO_CLIENT, with no fallback (no email offer, no task). Every send and call goes through this gate (call_start,
--    message_begin, engine_begin, signing_message_begin, receptionist_text_begin, the outreach and booking functions), so a workflow,
--    Auto-pilot or a booking's text in a demo client is refused too. The typed demo's cards and in-app alerts are no sends and never reach it.
--    Every other client is exactly as before.
-- search_path = ''; grants restated.

-- ---------------------------------------------------------------- client_is_demo

create function public.client_is_demo(p_client_id bigint) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.demo_prospects d where d.client_id = p_client_id)
         and (coalesce(current_setting('role', true), '') <> 'authenticated' or private.has_client_access(p_client_id));
$$;
revoke execute on function public.client_is_demo(bigint) from public, anon, authenticated, service_role;
grant execute on function public.client_is_demo(bigint) to authenticated, service_role;

-- ---------------------------------------------------------------- send_gate (newest body: 20261107075035_funding_f1_texts.sql)

-- As there, with the demo client's block first (Task DS-9, marked).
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
    if v_s.sms_provider is distinct from 'ghl' then
      return private.gate_result('block', 'SMS_PROVIDER_NOT_ALLOWED', null, 'email', v_first);
    end if;
    if p_purpose <> 'transactional' or p_content_class is null or p_content_class not in ('status', 'document', 'stip', 'appointment') then
      return private.gate_result('block', 'SMS_CONTENT_CLASS', null, 'email', v_first);
    end if;
    if not exists (select 1 from public.opportunities o where o.client_id = p_client_id and o.contact_id = p_contact_id) then
      return private.gate_result('block', 'SMS_NOT_A_CLIENT', null, 'email', v_first);
    end if;
    -- Task F1-1 (§10): a funding client's text is a status update or an appointment reminder from its fixed template (the queued client
    -- message's key, which only message_begin passes), else email; credit repair is not touched. Consent and STOP are gates 3 and 4 below
    if (select c.pack_key from public.clients c where c.id = p_client_id) = 'funding'
       and p_template is distinct from 'status_update' and p_template is distinct from 'appointment_reminder' then
      return private.gate_result('block', 'FUNDING_TEXT_NOT_ALLOWED', null, 'email', v_first);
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
