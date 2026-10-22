-- Task R4c-2 (Auto-pilot with handover, Rulings EN339 and EN354; docs/superpowers/specs/2026-10-16-conversations-design.md, "R4c"):
--  1. client_business_hours: each weekday's open ranges in the client's time zone (no row for a day = closed; closed days count as closed,
--     read with client_closed_days). Members read them; owners and admins replace the week through business_hours_set.
--  2. messages: ai_assist may also be 'auto' (sent by Auto-pilot; message_begin writes it as the message begins), ai_nonce (the
--     suggestion's single-use nonce, unique: one suggestion marks at most one message) and ai_sources (what an Auto-pilot reply used: the
--     input keys and the thread's message ids, never the prompt). scheduled_messages keeps a suggestion's ai_assist and ai_nonce for Send
--     later; the drain copies them to the message.
--  3. The unlock count (EN339): sent, delivered or demo messages with ai_assist suggested or edited, one per nonce; rows from before the
--     nonce at most once per (member, contact, channel, day in the client's zone). ai_replies_unlock reads it for members.
--  4. client_ai_replies: the per-client switches "Auto-pilot for texts" (only at 20) and "Suggest a reply when a text comes in", off by
--     default, set by owners and admins through ai_replies_set; never for a funding or credit-repair client, a healthcare pack, a client
--     without AI or a demo agency.
--  5. conversations.ai_pause / ai_paused_at: Auto-pilot paused in one conversation, by a person ('paused', conversation_ai_pause) or by a
--     handover (its reason). A handover pause lasts until a team member replies; the app reads that from the messages.
--  6. private.ai_reply_queue: a conversation with a new text, waiting its settle time [A] (so a burst gets one answer), claimed with a
--     2-minute lease (ai_reply_claim, cross-client, service role), let go by ai_reply_done. Given up after 3 stopped tries [A]. Ruling EN358:
--     a burst that comes while the business is closed or in the contact's quiet hours waits (ai_reply_done with a wait time) and is
--     answered once both allow, if it is under 12 hours old [A] and no team member has replied since; at 12 hours it is handed over.
--  7. ai_reply_handover: the pause, the tag "needs_a_person" and a task for the contact's owner (or each agency owner when unassigned).
--  8. conversation_suggestions: the one waiting auto-suggestion per conversation (the words, which passed the reply checks, and its nonce).
-- Re-created: message_begin and scheduled_message_edit (from their newest bodies, grants restated). send_gate, call_record and
-- health_check are untouched. No overloads.

-- ---------------------------------------------------------------- 1. business hours

create table public.client_business_hours (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  weekday smallint not null check (weekday between 0 and 6), -- 0 Sunday, as extract(dow) and Date.getDay()
  opens time not null,
  closes time not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (closes > opens),
  unique (client_id, weekday, opens)
);
create trigger audit_settings after insert or update or delete on public.client_business_hours
  for each row execute function private.audit_settings();
create trigger set_updated_at before update on public.client_business_hours for each row execute function private.set_updated_at();
alter table public.client_business_hours enable row level security;
revoke all on public.client_business_hours from anon, authenticated, service_role;
grant select on public.client_business_hours to authenticated;
grant select, insert, update, delete on public.client_business_hours to service_role;
create policy client_business_hours_select on public.client_business_hours for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

-- The week as [{weekday, opens "HH:MM", closes "HH:MM"}], at most 3 ranges a day [A]; ranges of one day never overlap. Replaces the week.
create function public.business_hours_set(p_client_id bigint, p_hours jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v jsonb;
begin
  perform private.require_client_admin(p_client_id);
  if p_hours is null or jsonb_typeof(p_hours) <> 'array' or jsonb_array_length(p_hours) > 21 then
    raise exception 'business hours must be a list of up to 21 ranges' using errcode = 'AR003';
  end if;
  for v in select * from jsonb_array_elements(p_hours) loop
    if jsonb_typeof(v) <> 'object' or jsonb_typeof(v -> 'weekday') <> 'number' or (v ->> 'weekday') !~ '^[0-6]$'
       or coalesce(v ->> 'opens', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or coalesce(v ->> 'closes', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
       or (v ->> 'closes')::time <= (v ->> 'opens')::time then
      raise exception 'a range needs a day and an opening before its closing' using errcode = 'AR003';
    end if;
  end loop;
  delete from public.client_business_hours h where h.client_id = p_client_id;
  insert into public.client_business_hours (client_id, weekday, opens, closes)
  select p_client_id, (e ->> 'weekday')::smallint, (e ->> 'opens')::time, (e ->> 'closes')::time from jsonb_array_elements(p_hours) e;
  if exists (select 1 from public.client_business_hours a join public.client_business_hours b
               on b.client_id = a.client_id and b.weekday = a.weekday and b.id <> a.id and b.opens < a.closes and a.opens < b.closes
             where a.client_id = p_client_id)
     or exists (select 1 from public.client_business_hours h where h.client_id = p_client_id group by h.weekday having count(*) > 3) then
    raise exception 'ranges of one day overlap' using errcode = 'AR003';
  end if;
exception
  when unique_violation then
    raise exception 'ranges of one day overlap' using errcode = 'AR003';
end;
$$;
revoke execute on function public.business_hours_set(bigint, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.business_hours_set(bigint, jsonb) to authenticated;

-- ---------------------------------------------------------------- 2. messages and Send later

alter table public.messages drop constraint messages_ai_assist_check;
alter table public.messages add constraint messages_ai_assist_check check (ai_assist in ('suggested', 'edited', 'auto')) not valid;
alter table public.messages validate constraint messages_ai_assist_check;
alter table public.messages
  add column ai_nonce uuid,
  add column ai_sources jsonb constraint messages_ai_sources_check check (jsonb_typeof(ai_sources) = 'object' and octet_length(ai_sources::text) <= 4096);
create unique index messages_ai_nonce_key on public.messages (ai_nonce) where ai_nonce is not null;
create index messages_ai_assist_idx on public.messages (client_id) where ai_assist in ('suggested', 'edited');

alter table public.scheduled_messages
  add column ai_assist text constraint scheduled_messages_ai_assist_check check (ai_assist in ('suggested', 'edited')),
  add column ai_nonce uuid,
  add constraint scheduled_messages_ai_check check ((ai_assist is null) = (ai_nonce is null));

-- message_begin, re-created from its newest body (20261014050227_one_off_messages.sql) with its grants restated: Auto-pilot's send carries
-- ai_assist 'auto' and ai_sources in p_send, written with the message as it begins (the same claim, under the contact's send lock, before
-- any provider call), so an Auto-pilot message is never unmarked and counts toward its daily limit at once; a failed send keeps the mark
-- (message_finish sets it failed). Anything else marked here is refused (22023): a suggestion's mark is set after the begin, as before.
-- Review I3: an Auto-pilot send names the text it answers (`reply_to`, the burst's newest text id); a team member's message to the contact
-- after that text (one sent while the model was writing) stops it ({go: false, reason: STAFF_REPLIED}). Read under the contact's send lock,
-- which every member's send takes too, so the check is exact.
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
begin
  if p_send is null or jsonb_typeof(p_send) <> 'object' or v_channel is null or v_channel not in ('sms', 'email')
     or v_purpose is null or v_purpose not in ('marketing', 'transactional') or p_send ->> 'body' is null
     or p_send ->> 'request_id' is null then
    raise exception 'p_send is not a customer message with a request id' using errcode = '22023';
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
  if v_assist = 'auto' and exists (select 1 from public.messages m
                                   where m.client_id = p_client_id and m.contact_id = p_contact_id and m.direction = 'out'
                                     and m.sent_by is not null and m.id > (p_send ->> 'reply_to')::bigint) then
    return jsonb_build_object('go', false, 'decision', 'block', 'reason', 'STAFF_REPLIED');
  end if;
  v_gate := private.send_gate(p_client_id, p_contact_id, v_channel, v_purpose, null, p_send ->> 'kind', p_send ->> 'content_class',
                              coalesce((p_send ->> 'send_anyway')::boolean, false), now());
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
                               ai_assist, ai_sources)
  values (p_client_id, p_contact_id, v_channel, 'out', v_purpose, p_send ->> 'kind', 'sending', p_send ->> 'provider', p_send ->> 'subject',
          p_send ->> 'body', v_request, v_user, v_assist, case when v_assist is not null then p_send -> 'ai_sources' end)
  returning id into v_message;
  return jsonb_build_object('go', true, 'message_id', v_message, 'first_sms', coalesce((v_gate ->> 'first_sms')::boolean, false),
                            'to', to_jsonb(case when v_channel = 'sms' then v_phone else v_email end));
end;
$$;
revoke execute on function public.message_begin(bigint, bigint, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.message_begin(bigint, bigint, jsonb) to service_role;

-- scheduled_message_edit, re-created from its newest body (20261017065032_conversation_composer.sql) with its grants restated (review m6):
-- editing a scheduled suggestion's words marks it edited.
create or replace function public.scheduled_message_edit(p_id bigint, p_subject text, p_body text, p_cc text[], p_bcc text[], p_send_at timestamptz)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  r public.scheduled_messages := private.scheduled_message_mine(p_id, true);
  v_until timestamptz;
begin
  perform private.scheduled_message_check(r.client_id, r.channel, r.from_number, p_subject, p_body, p_cc, p_bcc, p_send_at);
  if r.channel = 'sms' then
    v_until := private.scheduled_quiet_until(r.client_id, r.contact_id, p_send_at);
    if v_until is not null then
      return jsonb_build_object('quiet_until', v_until);
    end if;
  end if;
  update public.scheduled_messages s
  set subject = coalesce(p_subject, ''), body = p_body, cc = coalesce(p_cc, '{}'), bcc = coalesce(p_bcc, '{}'), send_at = p_send_at, error_code = null,
      -- Task R4c-2 review m6: a suggestion whose words change is edited (as Send's assistOf reads it), never still "suggested"
      ai_assist = case when s.ai_assist = 'suggested' and btrim(s.body) is distinct from btrim(p_body) then 'edited' else s.ai_assist end
  where s.id = r.id;
  return jsonb_build_object('id', r.id);
end;
$$;
revoke execute on function public.scheduled_message_edit(bigint, text, text, text[], text[], timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.scheduled_message_edit(bigint, text, text, text[], text[], timestamptz) to authenticated;

-- ---------------------------------------------------------------- 3. the unlock count

create function private.ai_unlock_count(p_client_id bigint) returns int
language sql stable security definer set search_path = ''
as $$
  select count(distinct coalesce(m.ai_nonce::text,
           concat_ws(':', m.sent_by::text, m.contact_id::text, m.channel, ((m.created_at at time zone c.timezone)::date)::text)))::int
  from public.messages m
  join public.clients c on c.id = m.client_id
  where m.client_id = p_client_id and m.ai_assist in ('suggested', 'edited') and m.status in ('sent', 'delivered', 'demo');
$$;
revoke execute on function private.ai_unlock_count(bigint) from public, anon, authenticated, service_role;

create function public.ai_replies_unlock(p_client_id bigint) returns int
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  return private.ai_unlock_count(p_client_id);
end;
$$;
revoke execute on function public.ai_replies_unlock(bigint) from public, anon, authenticated, service_role;
grant execute on function public.ai_replies_unlock(bigint) to authenticated;

-- ---------------------------------------------------------------- 4. the switches

create table public.client_ai_replies (
  client_id bigint primary key references public.clients (id) on delete cascade,
  auto_pilot boolean not null default false,
  auto_suggest boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- who changed a switch is in the audit log (audit_settings records the actor)
create trigger audit_settings after insert or update or delete on public.client_ai_replies
  for each row execute function private.audit_settings();
create trigger set_updated_at before update on public.client_ai_replies for each row execute function private.set_updated_at();
alter table public.client_ai_replies enable row level security;
revoke all on public.client_ai_replies from anon, authenticated, service_role;
grant select on public.client_ai_replies to authenticated;
grant select, insert, update, delete on public.client_ai_replies to service_role;
create policy client_ai_replies_select on public.client_ai_replies for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

-- AR001: not for this client (funding or credit repair, healthcare, no AI, a demo agency); AR002: Auto-pilot before 20 suggested replies.
-- Turning a switch off is always allowed: review m8, only a switch going from off to on is checked, so a client that lost AI (or whose count
-- fell) can still turn one off, and one that stays on is left as it is (the sweep never answers for a client it is not for).
create function public.ai_replies_set(p_client_id bigint, p_auto_pilot boolean, p_auto_suggest boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_facts jsonb;
  v_pack text;
  v_demo boolean;
  v_pilot boolean;
  v_suggest boolean;
begin
  perform private.require_client_admin(p_client_id);
  if p_auto_pilot is null or p_auto_suggest is null then
    raise exception 'both switches are required' using errcode = '22023';
  end if;
  select r.auto_pilot, r.auto_suggest into v_pilot, v_suggest from public.client_ai_replies r where r.client_id = p_client_id for update;
  if (p_auto_pilot and not coalesce(v_pilot, false)) or (p_auto_suggest and not coalesce(v_suggest, false)) then
    select c.pack_key, a.is_demo into v_pack, v_demo from public.clients c join public.agencies a on a.id = c.agency_id where c.id = p_client_id;
    v_facts := public.ai_step_facts(p_client_id);
    if v_pack in ('funding', 'credit-repair') or v_demo or not coalesce((v_facts ->> 'addon')::boolean, false) or coalesce((v_facts ->> 'hipaa')::boolean, false) then
      raise exception 'AI replies are not available for this client' using errcode = 'AR001';
    end if;
  end if;
  if p_auto_pilot and not coalesce(v_pilot, false) and private.ai_unlock_count(p_client_id) < 20 then -- [A] EN339
    raise exception 'Auto-pilot unlocks after 20 suggested replies are sent' using errcode = 'AR002';
  end if;
  insert into public.client_ai_replies as r (client_id, auto_pilot, auto_suggest)
  values (p_client_id, p_auto_pilot, p_auto_suggest)
  on conflict (client_id) do update set auto_pilot = excluded.auto_pilot, auto_suggest = excluded.auto_suggest;
end;
$$;
revoke execute on function public.ai_replies_set(bigint, boolean, boolean) from public, anon, authenticated, service_role;
grant execute on function public.ai_replies_set(bigint, boolean, boolean) to authenticated;

-- ---------------------------------------------------------------- 5. the pause in a conversation

alter table public.conversations
  add column ai_pause text constraint conversations_ai_pause_check check (ai_pause in ('paused', 'person', 'unsure', 'checks', 'limit', 'topic', 'used_up', 'late', 'claim', 'blocked', 'failed',
                                                                         'crossed', 'cap', 'unknown', 'unsent')),
  add column ai_paused_at timestamptz,
  add constraint conversations_ai_paused_check check ((ai_pause is null) = (ai_paused_at is null));

-- "Pause Auto-pilot here" (on) and "Turn Auto-pilot back on here" (off, which also ends a handover's pause). Any member who reaches the
-- conversation; one they do not reach reads as one that does not exist (CV001).
create function public.conversation_ai_pause(p_id bigint, p_on boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint := private.conversation_mine(p_id);
begin
  if p_on is null then
    raise exception 'p_on is required' using errcode = '22023';
  end if;
  update public.conversations c
  set ai_pause = case when p_on then 'paused' end, ai_paused_at = case when p_on then now() end
  where c.id = v_id;
end;
$$;
revoke execute on function public.conversation_ai_pause(bigint, boolean) from public, anon, authenticated, service_role;
grant execute on function public.conversation_ai_pause(bigint, boolean) to authenticated;

-- ---------------------------------------------------------------- 6. the queue

create table private.ai_reply_queue (
  conversation_id bigint primary key references public.conversations (id) on delete cascade,
  client_id bigint not null references public.clients (id) on delete cascade,
  queued_at timestamptz not null,
  due_at timestamptz not null,
  locked_until timestamptz,
  tries int not null default 0 check (tries >= 0),
  taken_for bigint -- the burst's newest text id whose written reply the plan already counted (ai_reply_take)
);
create index ai_reply_queue_due_idx on private.ai_reply_queue (due_at);
revoke all on private.ai_reply_queue from public, anon, authenticated, service_role;

-- A text in (handleInboundSms, for a reply only): queue its conversation when either switch is on; true when queued. Each text moves the
-- due time to settle seconds after it (60 [A] from the app), so a burst is answered once. clock_timestamp: a claim's lease in the same
-- transaction compares with it (pgTAP).
create function public.ai_reply_queue_add(p_client_id bigint, p_contact_id bigint, p_settle_seconds int) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_conv bigint;
begin
  if p_settle_seconds is null or p_settle_seconds not between 0 and 600 then
    raise exception 'p_settle_seconds must be 0 to 600' using errcode = '22023';
  end if;
  if not exists (select 1 from public.client_ai_replies r where r.client_id = p_client_id and (r.auto_pilot or r.auto_suggest)) then
    return false;
  end if;
  select c.id into v_conv from public.conversations c where c.client_id = p_client_id and c.contact_id = p_contact_id;
  if v_conv is null then
    return false;
  end if;
  insert into private.ai_reply_queue as q (conversation_id, client_id, queued_at, due_at)
  values (v_conv, p_client_id, clock_timestamp(), clock_timestamp() + make_interval(secs => p_settle_seconds))
  on conflict (conversation_id) do update set queued_at = excluded.queued_at, due_at = excluded.due_at, tries = 0;
  return true;
end;
$$;
revoke execute on function public.ai_reply_queue_add(bigint, bigint, int) from public, anon, authenticated, service_role;
grant execute on function public.ai_reply_queue_add(bigint, bigint, int) to service_role;

-- The due conversations, across clients, each with a 2-minute lease: [{conversation_id, client_id, contact_id, locked_until, quiet_until,
-- late}]. A row whose client is deleted or paused, or whose contact stopped texts or has Do not disturb for texts, is dropped (nothing could
-- be sent, and no AI is spent on it). `quiet_until`: the end of the contact's quiet hours when they are on now, else null (Auto-pilot
-- waits for it, EN358; a suggestion may still be written). `late`: the burst's newest text is 12 hours old or more [A] (EN358: Auto-pilot
-- hands it over instead of answering). A row tried 3 times [A] without being let go is given up; with Auto-pilot on and the conversation
-- not paused (by a person, a handover, or a team member's reply within 24 hours), it is handed over first ('failed', review m2: never
-- dropped with no one told), keyed on the contact's newest text.
create function public.ai_reply_claim(p_limit int) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
  g record;
  v_out jsonb := '[]';
  v_lock timestamptz;
begin
  if p_limit is null or p_limit < 1 then
    raise exception 'p_limit must be 1 or more' using errcode = '22023';
  end if;
  for g in
    select q.conversation_id, q.client_id, v.contact_id, k.first_name
    from private.ai_reply_queue q
    join public.conversations v on v.id = q.conversation_id
    join public.contacts k on k.id = v.contact_id
    join public.client_ai_replies s on s.client_id = q.client_id and s.auto_pilot
    where q.tries >= 3 and q.locked_until < clock_timestamp() and v.ai_pause is null
      -- re-review r1-7: nor within 24 hours of a team member's reply (Auto-pilot is paused there too)
      and not exists (select 1 from public.messages m
                      where m.client_id = q.client_id and m.contact_id = v.contact_id and m.direction = 'out' and m.sent_by is not null
                        and m.created_at > clock_timestamp() - interval '24 hours')
  loop
    perform public.ai_reply_handover(g.client_id, g.conversation_id, 'failed',
                                     'Reply to ' || coalesce(left(nullif(btrim(g.first_name), ''), 100), 'this contact') || ': it could not answer after 3 tries',
                                     coalesce((select max(m.id) from public.messages m where m.contact_id = g.contact_id and m.direction = 'in'), 0)::text);
  end loop;
  delete from private.ai_reply_queue q where q.tries >= 3 and q.locked_until < clock_timestamp();
  for r in
    select q.conversation_id, q.client_id, q.queued_at, v.contact_id, k.phone
    from private.ai_reply_queue q
    join public.conversations v on v.id = q.conversation_id
    join public.contacts k on k.id = v.contact_id and k.client_id = v.client_id
    where q.due_at <= clock_timestamp() and (q.locked_until is null or q.locked_until < clock_timestamp())
    order by q.due_at
    limit p_limit
    for update of q skip locked
  loop
    if exists (select 1 from public.clients c where c.id = r.client_id and c.deleted_at is not null)
       or exists (select 1 from public.messaging_settings m where m.client_id = r.client_id and m.paused_reason is not null)
       or exists (select 1 from public.contact_dnd d where d.client_id = r.client_id and d.contact_id = r.contact_id and d.channel = 'sms')
       or (r.phone is not null and exists (select 1 from private.sms_suppressions x
                                           where x.client_id = r.client_id and x.phone_sha256 = private.phone_hash(r.phone) and x.lifted_at is null)) then
      delete from private.ai_reply_queue q where q.conversation_id = r.conversation_id;
      continue;
    end if;
    v_lock := clock_timestamp() + interval '2 minutes';
    update private.ai_reply_queue q set locked_until = v_lock, tries = q.tries + 1 where q.conversation_id = r.conversation_id;
    v_out := v_out || jsonb_build_object('conversation_id', r.conversation_id, 'client_id', r.client_id, 'contact_id', r.contact_id, 'locked_until', v_lock,
                                         'quiet_until', private.scheduled_quiet_until(r.client_id, r.contact_id, now()),
                                         'late', r.queued_at <= clock_timestamp() - interval '12 hours');
  end loop;
  return v_out;
end;
$$;
revoke execute on function public.ai_reply_claim(int) from public, anon, authenticated, service_role;
grant execute on function public.ai_reply_claim(int) to service_role;

-- Let go of a claim: true when removed; false when a text came in since the claim (it stays queued for that one) or the lease was lost.
-- EN358: with p_wait_until (the business closed or the contact's quiet hours on), the row stays queued, due at p_wait_until but never later
-- than 12 hours [A] after the burst's newest text (then the claim reads it as late and Auto-pilot hands it over); true when kept so.
create function public.ai_reply_done(p_client_id bigint, p_conversation_id bigint, p_lock timestamptz, p_wait_until timestamptz) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  if p_wait_until is not null then
    update private.ai_reply_queue q
    set due_at = least(p_wait_until, q.queued_at + interval '12 hours'), locked_until = null, tries = 0
    where q.conversation_id = p_conversation_id and q.client_id = p_client_id and q.locked_until = p_lock
      and q.queued_at <= p_lock - interval '2 minutes';
    if found then
      return true;
    end if;
    update private.ai_reply_queue q set locked_until = null
    where q.conversation_id = p_conversation_id and q.client_id = p_client_id and q.locked_until = p_lock;
    return false;
  end if;
  delete from private.ai_reply_queue q
  where q.conversation_id = p_conversation_id and q.client_id = p_client_id and q.locked_until = p_lock and q.queued_at <= p_lock - interval '2 minutes';
  if found then
    return true;
  end if;
  update private.ai_reply_queue q set locked_until = null
  where q.conversation_id = p_conversation_id and q.client_id = p_client_id and q.locked_until = p_lock;
  return false;
end;
$$;
revoke execute on function public.ai_reply_done(bigint, bigint, timestamptz, timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.ai_reply_done(bigint, bigint, timestamptz, timestamptz) to service_role;

-- The plan's written reply for a burst, taken once (usage_take 'ai_messages'): p_key is the burst's newest text id, so a retry of the same
-- burst (Claude did not answer, the lease ran out, claimed again) reuses the take, and a new text makes a new burst. 'ok' or 'limit' as
-- usage_take; 'ok' for a burst already taken. AR004 when the claim's lease was lost.
create function public.ai_reply_take(p_client_id bigint, p_conversation_id bigint, p_lock timestamptz, p_key bigint) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_taken bigint;
  v_result text;
begin
  if p_key is null then
    raise exception 'p_key is required' using errcode = '22023';
  end if;
  select q.taken_for into v_taken from private.ai_reply_queue q
  where q.conversation_id = p_conversation_id and q.client_id = p_client_id and q.locked_until = p_lock
  for update;
  if not found then
    raise exception 'the claim was lost' using errcode = 'AR004';
  end if;
  if v_taken = p_key then
    return 'ok';
  end if;
  v_result := private.usage_take(p_client_id, 'ai_messages', 1, false);
  if v_result = 'ok' then
    update private.ai_reply_queue q set taken_for = p_key where q.conversation_id = p_conversation_id;
  end if;
  return v_result;
end;
$$;
revoke execute on function public.ai_reply_take(bigint, bigint, timestamptz, bigint) from public, anon, authenticated, service_role;
grant execute on function public.ai_reply_take(bigint, bigint, timestamptz, bigint) to service_role;

-- ---------------------------------------------------------------- 7. the handover

-- `p_key`: the newest text's id, so a retried handover makes no second task. The tag is added once (a contact keeps at most 50 tags, as
-- tag_add) and offered in the inbox's tag filter.
create function public.ai_reply_handover(p_client_id bigint, p_conversation_id bigint, p_reason text, p_title text, p_key text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_contact bigint;
  v_owner uuid;
begin
  if p_reason is null or p_reason not in ('person', 'unsure', 'checks', 'limit', 'topic', 'used_up', 'late', 'claim', 'blocked', 'failed', 'crossed',
                                         'cap', 'unknown', 'unsent') then
    raise exception 'unknown handover reason' using errcode = '22023';
  end if;
  if p_title is null or char_length(btrim(p_title)) not between 1 and 200 or p_key is null or p_key !~ '^[A-Za-z0-9_-]{1,40}$' then
    raise exception 'a handover needs a title and a key' using errcode = '22023';
  end if;
  select v.contact_id into v_contact from public.conversations v where v.id = p_conversation_id and v.client_id = p_client_id for update;
  if v_contact is null then
    raise exception 'conversation not found' using errcode = 'CV001';
  end if;
  update public.conversations v set ai_pause = p_reason, ai_paused_at = now() where v.id = p_conversation_id;
  update public.contacts k set tags = k.tags || 'needs_a_person'::text
  where k.id = v_contact and k.client_id = p_client_id and not 'needs_a_person' = any (k.tags) and cardinality(k.tags) < 50;
  select k.owner_user_id into v_owner from public.contacts k where k.id = v_contact;
  update public.clients c set tag_options = c.tag_options || 'needs_a_person'::text where c.id = p_client_id and not 'needs_a_person' = any (c.tag_options);
  insert into public.tasks (client_id, contact_id, title, due_at, assignee_user_id, engine_key)
  select p_client_id, v_contact, btrim(p_title), now(), x.u, 'ai-handover:' || p_conversation_id || ':' || p_key || ':' || x.u
  from (select v_owner as u where v_owner is not null
        union all
        select m.user_id from public.agency_members m join public.clients c on c.agency_id = m.agency_id
        where c.id = p_client_id and m.role = 'owner' and v_owner is null) x
  on conflict (client_id, engine_key) do nothing;
end;
$$;
revoke execute on function public.ai_reply_handover(bigint, bigint, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.ai_reply_handover(bigint, bigint, text, text, text) to service_role;

-- ---------------------------------------------------------------- 8. the waiting suggestion

create table public.conversation_suggestions (
  conversation_id bigint primary key references public.conversations (id) on delete cascade,
  client_id bigint not null references public.clients (id) on delete cascade,
  body text not null check (char_length(body) between 1 and 320),
  nonce uuid not null unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index conversation_suggestions_client_idx on public.conversation_suggestions (client_id);
create trigger set_updated_at before update on public.conversation_suggestions for each row execute function private.set_updated_at();
alter table public.conversation_suggestions enable row level security;
revoke all on public.conversation_suggestions from anon, authenticated, service_role;
grant select on public.conversation_suggestions to authenticated;
grant select, insert, update, delete on public.conversation_suggestions to service_role;
create policy conversation_suggestions_select on public.conversation_suggestions for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

-- Stores the suggestion (replacing the last one) and touches the conversation, so an open inbox refreshes and shows it.
create function public.ai_suggestion_store(p_client_id bigint, p_conversation_id bigint, p_body text, p_nonce uuid) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.conversations v where v.id = p_conversation_id and v.client_id = p_client_id) then
    raise exception 'conversation not found' using errcode = 'CV001';
  end if;
  insert into public.conversation_suggestions as s (conversation_id, client_id, body, nonce)
  values (p_conversation_id, p_client_id, p_body, p_nonce)
  on conflict (conversation_id) do update set body = excluded.body, nonce = excluded.nonce, created_at = now();
  update public.conversations v set updated_at = now() where v.id = p_conversation_id;
end;
$$;
revoke execute on function public.ai_suggestion_store(bigint, bigint, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.ai_suggestion_store(bigint, bigint, text, uuid) to service_role;
