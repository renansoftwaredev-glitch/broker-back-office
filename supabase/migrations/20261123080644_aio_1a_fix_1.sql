-- Task AIO-1 Part A fix round 1 (Ruling EN1009; reviews task-aio-1a-security-review.md and task-aio-1a-review.md) and item 12 (Renan,
-- 2026-11-23: "yes add a switch for each job").
--  12 a switch per AI job, per client: public.client_ai_jobs_off (a row is that job off; who and when), turned off and on by an owner or admin
--     through public.ai_job_set (audited: ai.job_turned_off, ai.job_turned_on). Auto-pilot's job is its own switch, client_ai_replies.auto_pilot
--     (ai_replies_set), never a second one. private.ai_job_off reads either. public.ai_run_begin now takes the door's job and refuses AI002
--     while that job is off (AI001, all AI off, still wins); a job it does not know is refused (22023: fail closed). ai_step_facts answers
--     'jobs_off', so callers stop before they read or count anything.
--  L1 (security): message_begin refuses Auto-pilot's own send (ai_assist 'auto') while AI is off (AI001) or Auto-pilot is off (AI002), and
--     ai_suggestion_store an auto-suggestion while AI or Suggested replies is off, so an answer in flight is never sent or offered.
--  L7 (correctness): private.receptionist_live refuses AI001, and AI002 while the call's job (the receptionist, or the Demo line for a typed
--     demo) is off, so a tool asked for in a running turn does not run; private.receptionist_blocked answers AI002 while the receptionist is off.
--  L1 (correctness): private.ai_runs_sweep, every 15 minutes, closes a run with no result after 30 minutes as timeout NO_RESULT.
--  L2 (correctness): ai_runs indexes for the month's count and the What filter.
-- Re-created from their newest bodies with only these changes (grants as they are now): public.ai_run_begin (dropped and made again with
-- p_job; 20261123053417_aio_1a_ai_guardrails.sql), public.ai_step_facts and private.receptionist_blocked (20261123053417), public.message_begin
-- and private.receptionist_live (20261122104608_f2_p_own_agency.sql), public.ai_suggestion_store (20261123010000_c600_fix_1.sql).

-- ---------------------------------------------------------------- 12 a switch per AI job

-- The AI jobs, each door's one (src/lib/ai/activity-words.ts AI_DOOR_JOBS is the map; AI_JOBS their names and sentences).
create function private.ai_job_known(p_job text) returns boolean
language sql immutable set search_path = ''
as $$
  select coalesce(p_job in ('suggest', 'autopilot', 'receptionist', 'call_summary', 'workflow', 'review_replies', 'statement', 'audit', 'outreach',
                            'demo_line'), false);
$$;
revoke execute on function private.ai_job_known(text) from public, anon, authenticated, service_role;

create table public.client_ai_jobs_off (
  client_id bigint not null references public.clients (id) on delete cascade,
  -- Auto-pilot's job is client_ai_replies.auto_pilot (ai_replies_set), never a row here
  job text not null check (job <> 'autopilot' and private.ai_job_known(job)),
  turned_off_at timestamptz not null default now(),
  turned_off_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (client_id, job)
);
create index client_ai_jobs_off_turned_off_by on public.client_ai_jobs_off (turned_off_by);
create trigger set_updated_at before update on public.client_ai_jobs_off for each row execute function private.set_updated_at();
alter table public.client_ai_jobs_off enable row level security;
revoke all on public.client_ai_jobs_off from public, anon, authenticated, service_role;
-- owners and admins read them (Settings, AI); only ai_job_set writes them
grant select on public.client_ai_jobs_off to authenticated, service_role;
create policy client_ai_jobs_off_select on public.client_ai_jobs_off for select to authenticated
  using (client_id = any (array(select private.admin_client_ids())));

-- Whether the job is off for the client: Auto-pilot's own switch (off unless turned on, as ever), else a row. Every job but Auto-pilot is on
-- by default, so nothing changes until an owner or admin turns one off.
create function private.ai_job_off(p_client_id bigint, p_job text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select case when p_job = 'autopilot'
              then not coalesce((select r.auto_pilot from public.client_ai_replies r where r.client_id = p_client_id), false)
              else exists (select 1 from public.client_ai_jobs_off o where o.client_id = p_client_id and o.job = p_job) end;
$$;
revoke execute on function private.ai_job_off(bigint, text) from public, anon, authenticated, service_role;

-- One switch: the job off (p_on false) or back on (true) for the client; owners and admins only (CR007). Auto-pilot is ai_replies_set's
-- (22023 here). Answers whether anything changed; a change is audited with who did it and which job.
create function public.ai_job_set(p_client_id bigint, p_job text, p_on boolean) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint;
  v_changed int;
begin
  perform private.require_client_admin(p_client_id);
  if p_on is null or not private.ai_job_known(p_job) or p_job = 'autopilot' then
    raise exception 'say which AI job (Auto-pilot has its own switch) and whether it is on' using errcode = '22023';
  end if;
  select c.agency_id into v_agency from public.clients c where c.id = p_client_id;
  if p_on then
    delete from public.client_ai_jobs_off o where o.client_id = p_client_id and o.job = p_job;
  else
    insert into public.client_ai_jobs_off (client_id, job, turned_off_by) values (p_client_id, p_job, (select auth.uid())) on conflict (client_id, job) do nothing;
  end if;
  get diagnostics v_changed = row_count;
  if v_changed > 0 then
    perform private.audit(v_agency, p_client_id, case when p_on then 'ai.job_turned_on' else 'ai.job_turned_off' end, 'clients', p_client_id::text,
                          jsonb_build_object('job', p_job, 'on', not p_on), jsonb_build_object('job', p_job, 'on', p_on), (select auth.uid()));
  end if;
  return v_changed > 0;
end;
$$;
revoke execute on function public.ai_job_set(bigint, text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.ai_job_set(bigint, text, boolean) to authenticated;

-- public.ai_run_begin: as in 20261123053417_aio_1a_ai_guardrails.sql (its newest body), with p_job, its check and the AI002 refusal only.
drop function public.ai_run_begin(bigint, text, text);
create function public.ai_run_begin(p_client_id bigint, p_door text, p_job text, p_model text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
begin
  if p_client_id is null or coalesce(p_door, '') !~ '^[a-z][a-z_]{0,39}$' or coalesce(p_model, '') !~ '^claude-[a-z0-9-]{1,60}$' then
    raise exception 'ai_run_begin needs a client, a door and a Claude model' using errcode = '22023';
  end if;
  -- item 12: a door that cannot name its job calls nothing (fail closed)
  if not private.ai_job_known(p_job) then
    raise exception 'ai_run_begin needs the door''s AI job' using errcode = '22023';
  end if;
  if private.ai_switched_off(p_client_id) then
    raise exception 'AI is off for this client.' using errcode = 'AI001';
  end if;
  if private.ai_job_off(p_client_id, p_job) then
    raise exception 'This AI job is off for this client.' using errcode = 'AI002';
  end if;
  insert into public.ai_runs (client_id, door, model, month)
  values (p_client_id, p_door, p_model, coalesce(private.usage_month(p_client_id), date_trunc('month', now())::date))
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.ai_run_begin(bigint, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.ai_run_begin(bigint, text, text, text) to service_role;

-- public.ai_step_facts: as in 20261123053417_aio_1a_ai_guardrails.sql (its newest body), with 'jobs_off' added only.
create or replace function public.ai_step_facts(p_client_id bigint) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'addon', s.v ->> 'ai_tier' is not null or b.ai_addon is not null or a.alert_client_id is not distinct from c.id or private.is_own_agency_client(c.id),
    'tier', coalesce(s.v ->> 'ai_tier', b.ai_addon),
    'plan_counts', s.v ->> 'ai_tier' is not null or coalesce((s.v ->> 'internal')::boolean, false),
    'hipaa', coalesce(p.definition -> 'compliance_flags', '[]'::jsonb) ? 'hipaa',
    'never', case when jsonb_typeof(p.definition #> '{extensions,ai_scripts,never}') = 'array' then p.definition #> '{extensions,ai_scripts,never}' else '[]'::jsonb end,
    'jobs', case when jsonb_typeof(p.definition #> '{extensions,ai_scripts,jobs}') = 'array' then p.definition #> '{extensions,ai_scripts,jobs}' else '[]'::jsonb end,
    'used_microcents', coalesce(u.cost_microcents, 0),
    -- Ruling EN970 (F2-P): no monthly cap on our own agency's clients (null); ai_usage_add and usage_take still count their use
    'cap_cents', case when private.is_own_agency_client(c.id) then null else coalesce(m.ai_monthly_cap_cents, 2000) end,
    -- AIO-1 B3: an owner or admin turned all AI off for the client; B12: the client's time zone, for today's date in a prompt
    'ai_off', private.ai_switched_off(c.id),
    'timezone', c.timezone,
    -- AIO-1 fix round 1, item 12: the jobs an owner or admin turned off (Auto-pilot's own switch is client_ai_replies')
    'jobs_off', coalesce((select jsonb_agg(o.job order by o.job) from public.client_ai_jobs_off o where o.client_id = c.id), '[]'::jsonb))
  from public.clients c
  join public.agencies a on a.id = c.agency_id
  cross join lateral (select private.client_setup(c.id) as v) s
  left join public.client_billing b on b.client_id = c.id
  left join public.packs p on p.key = c.pack_key and p.version = c.pack_version
  left join public.messaging_settings m on m.client_id = c.id
  left join public.ai_usage u on u.client_id = c.id and u.month = private.usage_month(c.id)
  where c.id = p_client_id;
$$;
revoke execute on function public.ai_step_facts(bigint) from public, anon, authenticated, service_role;
grant execute on function public.ai_step_facts(bigint) to service_role;

-- private.receptionist_blocked: as in 20261123053417_aio_1a_ai_guardrails.sql (its newest body), with the item 12 line second only.
create or replace function private.receptionist_blocked(p_client_id bigint) returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_setup jsonb;
  v_facts jsonb;
  v_internal boolean;
  v_cap jsonb;
begin
  if private.ai_switched_off(p_client_id) then -- AIO-1 B3: AI off for the client: the call takes the number's own way
    return 'AI001';
  end if;
  if private.ai_job_off(p_client_id, 'receptionist') then -- AIO-1 item 12: the receptionist's job off: the same way
    return 'AI002';
  end if;
  if private.ai_off(p_client_id) or private.pack_hipaa(p_client_id) then -- Ruling EN970 (F2-P)
    return 'RC001';
  end if;
  v_setup := private.client_setup(p_client_id);
  v_facts := public.ai_step_facts(p_client_id);
  if v_setup is null or not private.client_has_module(p_client_id, 'ai_agents') or not coalesce((v_facts ->> 'addon')::boolean, false) then
    return 'RC002';
  end if;
  v_internal := coalesce((v_setup ->> 'internal')::boolean, false) or private.is_own_agency_client(p_client_id); -- EN970: no minutes cap on ours
  v_cap := v_setup -> 'caps' -> 'ai_voice_minutes'; -- a JSON null is no limit; missing is 0 (usage_take's rules)
  if not v_internal and jsonb_typeof(v_cap) = 'null' then
    return 'RC018';
  end if;
  if (v_facts ->> 'used_microcents')::bigint >= (v_facts ->> 'cap_cents')::bigint * 1000000 then
    return 'RC006';
  end if;
  if not v_internal
     and coalesce((select u.used from public.usage_counters u
                   where u.client_id = p_client_id and u.metric = 'ai_voice_minutes' and u.month = private.usage_month(p_client_id)), 0)
         >= coalesce(case when jsonb_typeof(v_cap) = 'number' then (v_cap #>> '{}')::numeric end, 0) then
    return 'RC005';
  end if;
  return null;
end;
$$;
revoke execute on function private.receptionist_blocked(bigint) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- L7 the receptionist's tools

-- private.receptionist_live: as in 20261122104608_f2_p_own_agency.sql (its newest body), with the AIO-1 refusals after the session check only.
create or replace function private.receptionist_live(p_client_id bigint, p_session uuid, p_gen int) returns public.receptionist_sessions
language plpgsql security definer set search_path = ''
as $$
declare
  s public.receptionist_sessions;
begin
  select * into s from public.receptionist_sessions x where x.id = p_session and x.client_id = p_client_id for update;
  if not found or s.kind <> 'live' or s.ended_at is not null or s.key_used_at is null or s.socket_gen is distinct from p_gen
     or exists (select 1 from public.clients x where x.id = p_client_id and x.deleted_at is not null) then
    raise exception 'This call has ended.' using errcode = 'RC023';
  end if;
  -- AIO-1 fix round 1 (review L7): AI turned off, or this call's job (a typed demo's is the Demo line), while the call runs: no tool runs
  if private.ai_switched_off(p_client_id) then
    raise exception 'AI is off for this client.' using errcode = 'AI001';
  end if;
  if private.ai_job_off(p_client_id, case when exists (select 1 from public.calls c where c.id = s.call_id and c.client_id = p_client_id and c.provider = 'demo')
                                          then 'demo_line' else 'receptionist' end) then
    raise exception 'This AI job is off for this client.' using errcode = 'AI002';
  end if;
  if private.ai_off(p_client_id) or private.pack_hipaa(p_client_id) then -- Ruling EN970 (F2-P)
    raise exception 'The receptionist isn''t available for this kind of business.' using errcode = 'RC001';
  end if;
  return s;
end;
$$;
revoke execute on function private.receptionist_live(bigint, uuid, int) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- L1 Auto-pilot and the auto-suggestion in flight

-- public.ai_suggestion_store: as in 20261123010000_c600_fix_1.sql (its newest body), with the AIO-1 refusals first only.
create or replace function public.ai_suggestion_store(p_client_id bigint, p_conversation_id bigint, p_body text, p_nonce uuid) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  -- AIO-1 fix round 1 (security L1): AI, or Suggested replies, turned off while the suggestion was written: none is offered
  if private.ai_switched_off(p_client_id) then
    raise exception 'AI is off for this client.' using errcode = 'AI001';
  end if;
  if private.ai_job_off(p_client_id, 'suggest') then
    raise exception 'This AI job is off for this client.' using errcode = 'AI002';
  end if;
  if private.own_funding_client(p_client_id) and private.mask_amounts(p_body) is distinct from p_body then
    raise exception 'the suggestion holds an amount' using errcode = 'AR005';
  end if;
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

-- public.message_begin: as in 20261122104608_f2_p_own_agency.sql (its newest body), with the AIO-1 refusal after the request id's own row only.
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
  -- AIO-1 fix round 1 (security L1): Auto-pilot's answer in flight when AI, or Auto-pilot, was turned off: nothing is sent
  if v_assist = 'auto' and private.ai_switched_off(p_client_id) then
    raise exception 'AI is off for this client.' using errcode = 'AI001';
  end if;
  if v_assist = 'auto' and private.ai_job_off(p_client_id, 'autopilot') then
    raise exception 'This AI job is off for this client.' using errcode = 'AI002';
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
                              -- Ruling EN970 (F2-P): Auto-pilot's text, for the gate's offer check on our own agency's funding client
                              when v_assist = 'auto' and v_channel = 'sms' then jsonb_build_object('auto', p_send ->> 'body')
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

-- ---------------------------------------------------------------- correctness L1 and L2: the ledger's stuck rows and its indexes

-- A run with no result 30 minutes after it began (a function stopped at its limit, a crash, a stream dropped without its return) is closed
-- as a timeout with NO_RESULT, so AI activity never shows it as running for ever. The longest call is the statement reader's 240 s.
create function private.ai_runs_sweep() returns void
language sql set search_path = ''
as $$
  update public.ai_runs r set finished_at = now(), status = 'timeout', error_code = 'NO_RESULT'
  where r.finished_at is null and r.started_at < now() - interval '30 minutes';
$$;
revoke execute on function private.ai_runs_sweep() from public, anon, authenticated, service_role;
create index ai_runs_open on public.ai_runs (started_at) where finished_at is null;
select cron.schedule('ai-runs-sweep', '*/15 * * * *', 'select private.ai_runs_sweep()');

-- AI activity's month count (client_id, month) and its What filter, newest first
create index ai_runs_client_month on public.ai_runs (client_id, month);
create index ai_runs_client_door_started on public.ai_runs (client_id, door, started_at desc, id desc);
