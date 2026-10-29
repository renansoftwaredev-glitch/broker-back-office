-- Task R6f-1 (lead engine spec rev 8 R6d "Reading" and "The yes flow", Screen decision 7; carries C244, C247, C248, C252, C264, C265; lane 1
-- code OB059): the answer path and the gate 2 hold before go-live.
--  * C247 and C248: a reply keeps its Gmail thread and its sender's address hash (private.outreach_reply_origin) and the email it answers,
--    the one in its own thread when that thread holds an email of its mailbox to the same contact (messages.answered_id): public.
--    outreach_reply_record (newest body 20261028031742_outreach_replies.sql; grants restated). The answer goes in that email's thread
--    (private.outreach_answer_thread, newest body 20261029032540_outreach_answers.sql) and only to the address that wrote: private.send_gate
--    (newest body 20261029032540_outreach_answers.sql; grants restated) refuses any other (OB059).
--  * C252: a reply that becomes the contact's newest and changes the wait the gate reads (private.outreach_wait_of, which the gate now reads
--    too) wakes the contact's prospecting follow-ups held for the wait (OB054), as outreach_reply_wait does.
--  * C244: an answer the gate held is sent by itself once it may go (outreach_checks.send_at and send_code; src/lib/outreach/answers.ts keeps
--    them after each Send): public.outreach_answers_due lists the due ones for the answers job, public.outreach_answer_send_later (service
--    role) takes one through the same checks as a person's Send, for the person who pressed it, and the send then goes through message_begin
--    and the gate as ever; anything changed puts it back in Needs you with the reason. public.outreach_answer_send_cancel: a person cancels it.
--  * C264 and C265: public.outreach_gate2_choose (newest body 20261029061925_outreach_results.sql; grants restated): before a begun-nothing
--    sequence is removed its open approval tasks are closed, as the close-approval trigger closes them on an update; the removed ids are
--    audited (removed_enrollments); a demo agency's send and one that went undelivered count as begun, as the gate counts sends.
--  * Fix round (Ruling EN491): the C252 wake moves to public.outreach_reply_settle (newest body 20261028031742; grants restated), once the label
--    lands (I1); a later send waits at most 3 business days [A] after the press (OB060), a held or blocked try leaves no unused link, and each
--    try is audited with its outcome (outreach.answer_send_later_tried) (M2); only public.outreach_answer_later_set (service role) writes what
--    a Send leaves for later (M3); a reply someone else at the business wrote is told apart from an edited address (OB062, M4); a later send
--    never goes once the contact wrote again (OB061, M5).
--  * Fold (Ruling EN492): only a reply a person wrote counts for OB061 (an out-of-office or automatic reply does not; one not labelled yet
--    does) (N2); the 3 business days are kept as the answer's deadline (send_until), and a hold time past it is stored as back in Needs you
--    with OB060 (N3).
-- Codes: OB059 (an answer only to the address that wrote: the contact's email was edited since), OB060 (a later send waited too long), OB061
-- (they wrote again since), OB062 (someone else at the business wrote the reply).

-- ---------------------------------------------------------------- what a reply keeps (carries C247, C248)

alter table public.messages add column answered_id bigint,
  add constraint messages_answered_fkey foreign key (client_id, answered_id) references public.messages (client_id, id) on delete set null (answered_id);
create index messages_answered_idx on public.messages (client_id, answered_id) where answered_id is not null;
comment on column public.messages.answered_id is
  'R6f-1 (carry C247): on a prospect''s reply, the outreach email it answers: the one in its own Gmail thread when that thread holds an email of its mailbox to the same contact, else the newest to its address. Its answer goes in that email''s thread.';

-- The Gmail thread a reply came in and its sender's address hash (private.email_hash of the canonical address), as the poll read them; the
-- answer goes only to that address (send_gate, OB059). Written only by public.outreach_reply_record.
create table private.outreach_reply_origin (
  client_id bigint not null,
  message_id bigint not null,
  thread_id text check (thread_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  email_sha256 bytea check (octet_length(email_sha256) = 32),
  primary key (client_id, message_id),
  foreign key (client_id, message_id) references public.messages (client_id, id) on delete cascade
);
revoke all on private.outreach_reply_origin from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- a held answer's later send (carry C244)

alter table public.outreach_checks add column send_at timestamptz, add column send_code text check (send_code ~ '^[A-Z0-9_]{1,64}$'),
  add column send_until timestamptz;
create index outreach_checks_send_at_idx on public.outreach_checks (send_at) where send_at is not null;
comment on column public.outreach_checks.send_at is
  'R6f-1 (carry C244): an answer the gate held after a person''s Send goes by itself from this time (the hold''s), through the same checks and the gate; null when nothing waits.';
comment on column public.outreach_checks.send_code is
  'R6f-1 (carry C244): the gate''s hold its later send waits for, or, with no send_at, why the answer is back in Needs you (a gate code or a refusal); null once it went.';
comment on column public.outreach_checks.send_until is
  'R6f-1 fix round (EN491 M2, EN492 N3): until when its later send may go by itself: 3 business days [A] after a person last pressed Send.';

-- ---------------------------------------------------------------- the wait the gate reads (carry C252)

-- The day the contact's newest reply in an outreach mailbox asked us to wait until (Task R6d-2's OB054), or null: the gate's reading.
create function private.outreach_wait_of(p_client_id bigint, p_contact_id bigint) returns date
language sql stable set search_path = ''
as $$
  select m.waits_until from public.messages m
  where m.client_id = p_client_id and m.contact_id = p_contact_id and m.direction = 'in' and m.mailbox_id is not null
  order by m.created_at desc, m.id desc limit 1;
$$;
revoke execute on function private.outreach_wait_of(bigint, bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- replies (re-created from 20261028031742_outreach_replies.sql)

-- As there, and (Task R6f-1) the reply keeps the email it answers in its own Gmail thread (C247), its thread and its sender's address hash
-- (C248).
create or replace function public.outreach_reply_record(p_client_id bigint, p_mailbox_id bigint, p_reply jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_send public.messages;
  v_in_thread public.messages;
  v_id bigint;
  v_label text;
  v_at timestamptz;
begin
  if jsonb_typeof(p_reply) is distinct from 'object' or coalesce(p_reply ->> 'provider_id', '') !~ '^[A-Za-z0-9_-]{1,100}$' then
    raise exception 'not a reply' using errcode = '22023';
  end if;
  v_at := least(coalesce((p_reply ->> 'received_at')::timestamptz, now()), now());
  v_send := private.outreach_answered_send(p_client_id, p_mailbox_id, p_reply ->> 'from', p_reply ->> 'thread_id', v_at);
  if v_send.id is null then
    return null;
  end if;
  -- Task R6f-1 (carry C247): the email it answers is the one in its own Gmail thread when that thread holds an email of this mailbox to the
  -- same contact, else the one above (the newest to its address)
  v_in_thread := private.outreach_answered_send(p_client_id, p_mailbox_id, null, p_reply ->> 'thread_id', v_at);
  insert into public.messages (client_id, contact_id, channel, direction, status, provider, provider_id, mailbox_id, subject, body, created_at, answered_id)
  values (p_client_id, v_send.contact_id, 'email', 'in', 'received', 'gmail', p_reply ->> 'provider_id', p_mailbox_id,
          left(p_reply ->> 'subject', 300), left(coalesce(p_reply ->> 'body', ''), 4000), v_at,
          case when v_in_thread.contact_id = v_send.contact_id then v_in_thread.id else v_send.id end)
  on conflict (client_id, provider, provider_id) do nothing
  returning id into v_id;
  if v_id is null then
    select m.id, m.reply_label into v_id, v_label from public.messages m
    where m.client_id = p_client_id and m.provider = 'gmail' and m.provider_id = p_reply ->> 'provider_id' and m.direction = 'in' and m.mailbox_id = p_mailbox_id;
    if v_id is null then
      return null; -- that id is another row's (not this mailbox's reply): nothing is stored
    end if;
  else
    -- Task R6f-1 (carries C247, C248): its Gmail thread and its sender's address hash, kept with it (an answer goes only to that address)
    insert into private.outreach_reply_origin (client_id, message_id, thread_id, email_sha256)
    values (p_client_id, v_id, case when p_reply ->> 'thread_id' ~ '^[A-Za-z0-9_-]{1,100}$' then p_reply ->> 'thread_id' end,
            private.email_hash(private.email_canonical(p_reply ->> 'from')));
  end if;
  return jsonb_build_object('message_id', v_id, 'contact_id', v_send.contact_id, 'label', v_label);
end;
$$;
revoke execute on function public.outreach_reply_record(bigint, bigint, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.outreach_reply_record(bigint, bigint, jsonb) to service_role;

-- As there, and (Task R6f-1 fix round, EN491 I1; carry C252) once the label lands, the contact's newest reply labelled an automatic reply wakes
-- the follow-ups held for an earlier reply's wait.
create or replace function public.outreach_reply_settle(p_client_id bigint, p_message_id bigint, p_label text, p_label_by text) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v public.messages;
begin
  if (p_label is null) <> (p_label_by is null) or p_label_by not in ('rule', 'model') then
    raise exception 'a label comes with who gave it' using errcode = '22023';
  end if;
  select * into v from public.messages m where m.client_id = p_client_id and m.id = p_message_id and m.direction = 'in' and m.mailbox_id is not null for update;
  if not found then
    raise exception 'reply not found' using errcode = '42501';
  end if;
  if v.reply_label is null and p_label is not null then
    update public.messages m set reply_label = p_label, label_by = p_label_by where m.id = v.id;
    v.reply_label := p_label;
  end if;
  perform private.outreach_reply_effects(p_client_id, v.id, v.reply_label);
  if v.reply_label is null or v.reply_label not in ('out_of_office', 'auto_reply') then
    perform public.engine_event_add(p_client_id, 'message.replied', 'gmail', v.provider_id, 'contact', v.contact_id, v.contact_id, '{"match": {"channel": "email"}}'::jsonb);
  end if;
  -- Task R6f-1 fix round (Ruling EN491 I1; carry C252): once the label lands, the contact's newest reply labelled an automatic reply voids the
  -- wait an earlier reply asked for (it asks none, and the sequence goes on): the prospecting follow-ups held for that wait (OB054) wake, so
  -- the gate decides them again now. Any other label with no wait ends the sequence (message.replied above), so nothing is woken for it; a
  -- not-now or out-of-office label's own day wakes them in outreach_reply_wait
  if v.reply_label = 'auto_reply'
     and v.id = (select m.id from public.messages m where m.client_id = p_client_id and m.contact_id = v.contact_id and m.direction = 'in' and m.mailbox_id is not null
                 order by m.created_at desc, m.id desc limit 1) then
    update public.enrollments e set next_run_at = now()
    where e.client_id = p_client_id and e.contact_id = v.contact_id and e.status = 'active' and e.error_code = 'OB054'
      and e.workflow_id in (select r.workflow_id from public.outbound_runs r where r.client_id = p_client_id and r.kind = 'prospecting');
  end if;
  return v.reply_label;
end;
$$;
revoke execute on function public.outreach_reply_settle(bigint, bigint, text, text) from public, anon, authenticated, service_role;
grant execute on function public.outreach_reply_settle(bigint, bigint, text, text) to service_role;

-- ---------------------------------------------------------------- the answer's thread (re-created from 20261029032540_outreach_answers.sql)

-- The Gmail thread an answer to reply p_reply_id goes in (carry C227): the thread of the email that reply answered (its link's thread, else
-- its own id: a first email starts its thread [A]); Task R6f-1 (C247): that email is the one the reply kept (messages.answered_id: in its own
-- thread when that holds an email of ours to them), else, for a reply kept before, the newest from its mailbox to its contact's address; null
-- when there is none. The gate and a person's Send read it alike.
create or replace function private.outreach_answer_thread(p_client_id bigint, p_reply_id bigint) returns text
language sql stable set search_path = ''
as $$
  select coalesce((select l.thread_id from private.outreach_links l where l.client_id = p_client_id and l.message_id = s.id), s.provider_id)
  from public.messages r
  join public.contacts k on k.client_id = r.client_id and k.id = r.contact_id
  cross join lateral (select a.id, a.provider_id from public.messages a where a.client_id = r.client_id and a.id = r.answered_id
                      union all
                      select n.id, n.provider_id from private.outreach_answered_send(p_client_id, r.mailbox_id, k.email, null, r.created_at) n
                      where r.answered_id is null
                      limit 1) s
  where r.client_id = p_client_id and r.id = p_reply_id and s.id is not null; -- the gate checks it is a reply
$$;
revoke execute on function private.outreach_answer_thread(bigint, bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- the send gate (re-created from 20261029032540_outreach_answers.sql)

-- As there, with the answer only to the address that wrote (C248, OB059) and the wait read by private.outreach_wait_of (C252).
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

-- ---------------------------------------------------------------- a held answer sent by itself (carry C244)

-- The answers job's list (service role): Trifecta's own account's answers the gate held whose later send is due by p_at (the newest
-- revision, a person's Send pressed), the oldest first, 50 a run [A].
create function public.outreach_answers_due(p_at timestamptz) returns table (client_id bigint, check_id bigint)
language sql stable security definer set search_path = ''
as $$
  select c.client_id, c.id from public.outreach_checks c
  join public.clients k on k.id = c.client_id and k.deleted_at is null
  where c.send_at <= p_at and c.kind = 'answer' and c.superseded_by is null and c.sent_by is not null and private.is_trifecta_account(c.client_id)
  order by c.send_at, c.id
  limit 50;
$$;

-- A held answer's later send (service role, through scopedDb): once its time came, the same checks as a person's Send (outreach_answer_send)
-- for the person who pressed it: they may still send it (owners, admins, the run's reviewers, the reply mailbox's own person) and still work
-- on the account (CR007); the newest revision (55000) that passed both checks (OB024), quotes only current facts (OB033) and has not gone
-- (55000), to a reply that still asks for an answer (OB055). Fix round (EN491): within 3 business days [A] of the press (OB060, M2), and
-- never once the contact wrote again (OB061, M5: the board offers their newer reply). It is taken once (send_at cleared; a refusal takes
-- nothing, and its caller puts the answer back in Needs you with the code) and makes its one-time booking link as Send does; its caller
-- keeps the try's outcome (outreach_answer_later_set, which audits it). Answers outreach_answer_send's object and user_id (who pressed Send),
-- or null when nothing is due (cancelled, taken, or not its time yet); its caller then begins the send through message_begin and the gate.
create function public.outreach_answer_send_later(p_client_id bigint, p_check_id bigint, p_link_hash bytea) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v public.outreach_checks;
  v_lead public.outbound_leads;
  v_run public.outbound_runs;
  v_reply public.messages;
  v_calendar public.calendars;
  v_link boolean := false;
begin
  perform private.require_own_account(p_client_id); -- OB001
  select * into v from public.outreach_checks c where c.client_id = p_client_id and c.id = p_check_id and c.kind = 'answer' for update;
  if not found or v.send_at is null or v.send_at > now() then
    return null;
  end if;
  select * into v_lead from public.outbound_leads l where l.client_id = p_client_id and l.id = v.lead_id;
  select * into v_run from public.outbound_runs r where r.client_id = p_client_id and r.id = v_lead.run_id;
  select * into v_reply from public.messages m where m.client_id = p_client_id and m.id = v.reply_message_id;
  if v.sent_by is null or p_client_id not in (select private.client_ids_of(v.sent_by))
     or not (exists (select 1 from public.clients k join public.agency_members g on g.agency_id = k.agency_id
                     where k.id = p_client_id and g.user_id = v.sent_by and g.role in ('owner', 'admin'))
             or v.sent_by = any (coalesce(v_run.reviewers, '{}'))
             or exists (select 1 from public.sender_mailboxes b where b.client_id = p_client_id and b.id = v_reply.mailbox_id and b.person_id = v.sent_by)) then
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
  if not coalesce(v_reply.reply_label in ('interested', 'wants_time', 'question')
                  or (v_reply.reply_label = 'not_now' and v_reply.waits_until <= (now() at time zone (select c.timezone from public.clients c where c.id = p_client_id))::date),
                  false) then
    raise exception 'This reply asks for no answer now.' using errcode = 'OB055';
  end if;
  -- fix round (EN491 M2): a later send waits at most 3 business days [A] after the press (its deadline, send_until)
  if v.send_until is null or now() > v.send_until then
    raise exception 'It waited too long to go by itself.' using errcode = 'OB060';
  end if;
  -- fix round (EN491 M5): never once the contact wrote again (their newer reply is answered instead)
  if exists (select 1 from public.messages m where m.client_id = p_client_id and m.contact_id = v_reply.contact_id and m.direction = 'in'
             and m.mailbox_id is not null and (m.created_at, m.id) > (v_reply.created_at, v_reply.id)
             -- fold (EN492 N2): a reply a person wrote (or one not labelled yet), never an out-of-office or automatic reply
             and (m.reply_label is null or m.reply_label not in ('out_of_office', 'auto_reply'))) then
    raise exception 'They wrote again since.' using errcode = 'OB061';
  end if;
  if p_link_hash is not null and octet_length(p_link_hash) <> 32 then
    raise exception 'a token hash' using errcode = '22023';
  end if;
  update public.outreach_checks c set send_at = null where c.id = v.id;
  select * into v_calendar from public.calendars k where k.client_id = p_client_id and k.id = v_run.calendar_id;
  if p_link_hash is not null and v_calendar.id is not null and private.booking_page_open(v_calendar) then
    insert into private.booking_once (token_hash, client_id, calendar_id, contact_id, created_by, expires_at)
    values (p_link_hash, p_client_id, v_calendar.id, v_lead.contact_id, v.sent_by, now() + interval '7 days');
    v_link := true;
  end if;
  return jsonb_build_object('lead_id', v.lead_id, 'contact_id', v_lead.contact_id, 'mailbox_id', v_reply.mailbox_id, 'subject', v.subject, 'body', v.body,
                            'link', v_link, 'reply_provider_id', v_reply.provider_id, 'thread_id', private.outreach_answer_thread(p_client_id, v_reply.id),
                            'company_name', v.company_name, 'user_id', v.sent_by);
end;
$$;
revoke execute on function public.outreach_answers_due(timestamptz), public.outreach_answer_send_later(bigint, bigint, bytea) from public, anon, authenticated;
grant execute on function public.outreach_answers_due(timestamptz), public.outreach_answer_send_later(bigint, bigint, bytea) to service_role;

-- Fix round (EN491 M2, M3): what a Send on answer p_check_id leaves for later (service role, through scopedDb: answers.ts keepLater, its one
-- writer): p_at, the time a hold lets it go by itself (null: none), and p_code, the hold it waits for or why it is back in Needs you (null
-- once it went); written only on the newest revision of an answer a person pressed Send on. p_try: 'press' (a person's Send; the 3 business
-- days a later send may take count from now) or 'later' (the answers job's try, audited with its outcome: outreach.answer_send_later_tried).
-- p_link_hash: the try's one-time link when nothing went (held, blocked, failed), deleted unless someone booked with it. Fold (EN492 N3): a press
-- keeps its deadline (send_until, 3 business days on); a hold time past the deadline is stored as back in Needs you with OB060.
create function public.outreach_answer_later_set(p_client_id bigint, p_check_id bigint, p_at timestamptz, p_code text, p_try text, p_link_hash bytea)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.outreach_checks;
  v_found boolean;
  v_until timestamptz;
  v_late boolean;
begin
  perform private.require_own_account(p_client_id); -- OB001
  if p_try is null or p_try not in ('press', 'later') or p_code !~ '^[A-Z0-9_]{1,64}$' then
    raise exception 'a press or a later try, with a code' using errcode = '22023';
  end if;
  select * into v from public.outreach_checks c where c.client_id = p_client_id and c.id = p_check_id and c.kind = 'answer' for update;
  v_found := found;
  if p_link_hash is not null then
    delete from private.booking_once o where o.client_id = p_client_id and o.token_hash = p_link_hash and o.used_at is null;
  end if;
  if not v_found or v.superseded_by is not null or v.sent_by is null then
    return;
  end if;
  v_until := case when p_try = 'press' then private.add_business_days(now(), 3, (select c.timezone from public.clients c where c.id = p_client_id)) else v.send_until end;
  v_late := p_at is not null and (v_until is null or p_at > v_until);
  update public.outreach_checks c
  set send_at = case when v_late then null else p_at end, send_code = case when v_late then 'OB060' else p_code end, send_until = v_until
  where c.id = v.id;
  if p_try = 'later' then
    perform private.audit(k.agency_id, k.id, 'outreach.answer_send_later_tried', 'outreach_check', v.id::text, null,
                          jsonb_build_object('lead_id', v.lead_id, 'reply_message_id', v.reply_message_id,
                                             'outcome', case when v_late then 'OB060' else coalesce(p_code, 'sent') end, 'next', case when v_late then null else p_at end), v.sent_by)
    from public.clients k where k.id = p_client_id;
  end if;
end;
$$;
revoke execute on function public.outreach_answer_later_set(bigint, bigint, timestamptz, text, text, bytea) from public, anon, authenticated;
grant execute on function public.outreach_answer_later_set(bigint, bigint, timestamptz, text, text, bytea) to service_role;

-- A person cancels a held answer's later send: those who may send it (outreach_answer_send's CR007); 55000 when none waits (it went, it is
-- going now, or it was cancelled). Audited.
create function public.outreach_answer_send_cancel(p_client_id bigint, p_check_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.outreach_checks;
  v_run public.outbound_runs;
  v_reply public.messages;
  v_me uuid := (select auth.uid());
begin
  perform private.require_client_access(p_client_id); -- membership, then aal2
  perform private.require_own_account(p_client_id);
  select * into v from public.outreach_checks c where c.client_id = p_client_id and c.id = p_check_id and c.kind = 'answer' for update;
  if not found then
    raise exception 'check not found' using errcode = '42501';
  end if;
  select r.* into v_run from public.outbound_leads l join public.outbound_runs r on r.client_id = l.client_id and r.id = l.run_id
  where l.client_id = p_client_id and l.id = v.lead_id;
  select * into v_reply from public.messages m where m.client_id = p_client_id and m.id = v.reply_message_id;
  if not (private.is_client_admin(p_client_id) or v_me = any (coalesce(v_run.reviewers, '{}'))
          or exists (select 1 from public.sender_mailboxes b where b.client_id = p_client_id and b.id = v_reply.mailbox_id and b.person_id = v_me)) then
    raise exception 'Only owners, admins, the run''s reviewers and the mailbox''s own person send its answers.' using errcode = 'CR007';
  end if;
  if v.send_at is null then
    raise exception 'Nothing waits to be sent: it went or is going now, or was cancelled.' using errcode = '55000';
  end if;
  update public.outreach_checks c set send_at = null, send_code = null where c.id = v.id;
  perform private.audit(k.agency_id, k.id, 'outreach.answer_send_cancelled', 'outreach_check', v.id::text, null,
                        jsonb_build_object('lead_id', v.lead_id, 'reply_message_id', v.reply_message_id, 'held', v.send_code), v_me)
  from public.clients k where k.id = p_client_id;
end;
$$;
revoke execute on function public.outreach_answer_send_cancel(bigint, bigint) from public, anon;
grant execute on function public.outreach_answer_send_cancel(bigint, bigint) to authenticated;

-- ---------------------------------------------------------------- gate 2's choice (re-created from 20261029061925_outreach_results.sql)

-- As there, and (Task R6f-1) a removed sequence's open approval tasks are closed first (C264), the removed sequences are audited
-- (removed_enrollments) and a demo agency's send and one that went undelivered count as begun (C265).
create or replace function public.outreach_gate2_choose(p_client_id bigint, p_domain_id bigint, p_choice text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v public.outreach_gates;
  v_from timestamptz;
  v_phrase text;
  v_held bigint[] := '{}';
  v_reset bigint[] := '{}';
  v_removed bigint[] := '{}';
  v_later boolean;
  v_e record;
begin
  perform private.require_client_owner(p_client_id);
  perform private.require_own_account(p_client_id);
  if p_choice is null or p_choice not in ('new_offer', 'strength_4', 'stop_email') then
    raise exception 'choose new_offer, strength_4 or stop_email' using errcode = '22023';
  end if;
  select * into v from public.outreach_gates g where g.client_id = p_client_id and g.domain_id = p_domain_id and g.gate = 2
  order by g.round desc limit 1 for update;
  if exists (select 1 from public.sender_domains d where d.client_id = p_client_id and d.id = p_domain_id and d.retired_at is not null) then
    raise exception 'Only a failed gate 2 waiting for an owner''s choice takes one.' using errcode = 'OB056';
  end if;
  -- EN489: a later round pending (its round not written yet after the choice that opened it, or written and still pending) takes stop_email
  v_later := found and (v.choice in ('new_offer', 'strength_4') or (v.result = 'pending' and v.round > 1));
  if p_choice = 'stop_email' and v_later then
    update public.sender_domains d set retired_at = now() where d.client_id = p_client_id and d.id = p_domain_id;
    update public.sender_mailboxes b set paused_kind = 'gate_stop' where b.client_id = p_client_id and b.domain_id = p_domain_id;
    perform private.audit(k.agency_id, k.id, 'outreach.gate2_chosen', 'sender_domain', p_domain_id::text, null,
                          jsonb_build_object('round', case when v.choice is null then v.round else v.round + 1 end, 'choice', 'stop_email', 'pending', true), (select auth.uid()))
    from public.clients k where k.id = p_client_id;
    return;
  end if;
  if not found or v.result <> 'fail' or v.choice is not null then
    raise exception 'Only a failed gate 2 waiting for an owner''s choice takes one.' using errcode = 'OB056';
  end if;
  if p_choice = 'new_offer' then
    -- the round's sends began after the choice that opened it (none for round 1)
    select max(g.chosen_at) into v_from from public.outreach_gates g where g.client_id = p_client_id and g.domain_id = p_domain_id and g.gate = 2
      and g.choice in ('new_offer', 'strength_4');
    select x.phrase into v_phrase
    from (select s ->> 'phrase' as phrase, count(*) as n
          from public.messages m
          join public.sender_mailboxes b on b.client_id = m.client_id and b.id = m.mailbox_id and b.domain_id = p_domain_id
          join public.outreach_checks c on c.client_id = m.client_id and c.id = m.check_id and c.kind = 'draft' and c.step = 1
          cross join lateral jsonb_array_elements(coalesce(c.structure -> 'sentences', '[]'::jsonb)) s
          where m.client_id = p_client_id and m.purpose = 'outreach' and m.direction = 'out' and m.status in ('sent', 'delivered', 'undelivered', 'unknown')
            and m.created_at > coalesce(v_from, '-infinity') and jsonb_typeof(s) = 'object' and s ->> 'phrase' like 'offer\_%'
          group by 1) x
    order by x.n desc, x.phrase limit 1;
    if v_phrase is null then
      raise exception 'No offer phrase went in this round''s first emails, so there is no offer to change.' using errcode = 'OB057';
    end if;
    -- fix round 3 (EN490 M-c): the runs are locked in their id order, as the release locks them, so the two never wait on each other
    perform 1 from public.outbound_runs r where r.client_id = p_client_id and r.kind = 'prospecting' and r.status <> 'done' order by r.id for update;
    update public.outbound_runs r
    set avoid_phrases = jsonb_set(r.avoid_phrases, '{1}', (select coalesce(jsonb_agg(distinct e), '[]'::jsonb)
                                                          from jsonb_array_elements_text(coalesce(r.avoid_phrases -> '1', '[]'::jsonb) || to_jsonb(v_phrase)) e))
    where r.client_id = p_client_id and r.kind = 'prospecting' and r.status <> 'done';
    -- fix round (EN488 I1; fix round 2, EN489): a first email written before the choice with that offer, and not gone (its lead Ready, Kept
    -- or approved: a lead whose first email went is contacted), is held for a new draft: a new revision supersedes it with the same text,
    -- refused by the Rules check with the reason and not approved (the original row is kept as it was); an approved lead is Ready again, a
    -- released one with its release undone and its sequence ended where no message of it began, so a person writes the new draft
    select coalesce(array_agg(c.id order by c.id), '{}') into v_held
    from public.outreach_checks c
    join public.outbound_leads l on l.client_id = c.client_id and l.id = c.lead_id
    join public.outbound_runs r on r.client_id = l.client_id and r.id = l.run_id and r.kind = 'prospecting'
    where c.client_id = p_client_id and c.kind = 'draft' and c.step = 1 and c.superseded_by is null and l.state in ('ready', 'kept', 'approved')
      and exists (select 1 from jsonb_array_elements(coalesce(c.structure -> 'sentences', '[]'::jsonb)) s where jsonb_typeof(s) = 'object' and s ->> 'phrase' = v_phrase);
    insert into public.outreach_checks (client_id, lead_id, kind, step, revision, content_sha256, structure, company_name, sender_id, previous_message_id, rules_result,
                                        rules_problems, fact_result, fact_reasons, subject, body, fact_input_sha256)
    select c.client_id, c.lead_id, 'draft', 1, c.revision + 1, c.content_sha256, c.structure, c.company_name, c.sender_id, c.previous_message_id, 'refused',
           jsonb_build_array(jsonb_build_object('code', 'PHRASE_UNAVAILABLE', 'at', 'draft',
             'message', 'An owner changed the offer at gate 2: first emails leave this offer out. Edit the email to write it again.')),
           c.fact_result, c.fact_reasons, c.subject, c.body, c.fact_input_sha256
    from public.outreach_checks c where c.id = any (v_held);
    update public.outreach_checks o set superseded_by = n.id
    from public.outreach_checks n
    where o.id = any (v_held) and n.client_id = o.client_id and n.lead_id = o.lead_id and n.kind = 'draft' and n.step = 1 and n.revision = o.revision + 1;
    -- the approved leads Ready again: every one not released, and a released one whose sequence began no message (one that did keeps going;
    -- fix round 3, EN490 M-a: begun is sending, sent, delivered or unknown, never a send that failed; Task R6f-1, C265: a demo agency's send
    -- and one that went undelivered too, as the gate counts sends)
    select coalesce(array_agg(l.id), '{}') into v_reset
    from public.outbound_leads l join public.outbound_runs r on r.client_id = l.client_id and r.id = l.run_id
    where l.client_id = p_client_id and l.id in (select c.lead_id from public.outreach_checks c where c.id = any (v_held)) and l.state = 'approved'
      and not exists (select 1 from public.enrollments e
                      where e.client_id = l.client_id and e.workflow_id = r.workflow_id and e.contact_id = l.contact_id and e.status in ('active', 'paused') and not e.test
                        and exists (select 1 from public.messages m where m.client_id = e.client_id and m.enrollment_id = e.id
                                    and m.status in ('sending', 'sent', 'delivered', 'undelivered', 'unknown', 'demo')));
    -- Ready first, so removing the sequence below does not end the lead (private.outreach_lead_ended reads a released, approved lead)
    update public.outbound_leads l set state = 'ready', released_at = null, mailbox_id = case when l.released_at is not null then null else l.mailbox_id end
    where l.id = any (v_reset);
    -- fix round 3 (Ruling EN490 R3, option a): its sequence, which began nothing, is removed with its steps and history, so its next release
    -- starts it again (the prospecting sequence never lets a contact in twice: engine_match_events, untouched)
    for v_e in
      select e.id from public.enrollments e
      join public.outbound_leads l on l.client_id = e.client_id and l.contact_id = e.contact_id
      join public.outbound_runs r on r.client_id = l.client_id and r.id = l.run_id and r.workflow_id = e.workflow_id
      where l.id = any (v_reset) and e.status in ('active', 'paused') and not e.test
      order by e.id
      for update of e
    loop
      -- Task R6f-1 (C264): its open approval tasks are closed first, as the close-approval trigger closes them when a run leaves an approval
      -- (a delete fires no update); C265: and its id audited
      update public.tasks t set done_at = now()
      where t.client_id = p_client_id and t.engine_key like 'approval:' || v_e.id || ':%' and t.done_at is null;
      v_removed := v_removed || v_e.id;
      delete from public.enrollment_events h where h.client_id = p_client_id and h.enrollment_id = v_e.id;
      delete from public.enrollments x where x.id = v_e.id; -- its step runs go with it (on delete cascade)
    end loop;
    -- and its release's event (outbound_release keys it release:<lead>), so its next release starts its sequence again
    delete from private.automation_events ev
    where ev.client_id = p_client_id and ev.source = 'outreach' and ev.external_id in (select 'release:' || x from unnest(v_reset) x);
  end if;
  update public.outreach_gates g set choice = p_choice, choice_phrase = v_phrase, chosen_by = (select auth.uid()), chosen_at = now() where g.id = v.id;
  if p_choice = 'stop_email' then
    update public.sender_domains d set retired_at = now() where d.client_id = p_client_id and d.id = p_domain_id;
    update public.sender_mailboxes b set paused_kind = 'gate_stop' -- the pause trigger writes the retired words
    where b.client_id = p_client_id and b.domain_id = p_domain_id;
  end if;
  perform private.audit(k.agency_id, k.id, 'outreach.gate2_chosen', 'sender_domain', p_domain_id::text, null,
                        jsonb_build_object('round', v.round, 'choice', p_choice, 'phrase', v_phrase, 'held_checks', to_jsonb(v_held),
                                           'reset_leads', to_jsonb(v_reset), 'removed_enrollments', to_jsonb(v_removed)), (select auth.uid()))
  from public.clients k where k.id = p_client_id;
end;
$$;
revoke execute on function public.outreach_gate2_choose(bigint, bigint, text) from public, anon, service_role;
grant execute on function public.outreach_gate2_choose(bigint, bigint, text) to authenticated;
