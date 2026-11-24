-- Task AIO-1 Part A (Rulings EN1000, EN1007): AI guardrails.
--  B3 one kill switch per client: public.client_ai_off (a row is "AI off"; who and when), turned off and on by an owner or admin through
--     public.ai_switch_set (audited: ai.turned_off, ai.turned_on). Every model door asks public.ai_run_begin first, which refuses AI001 while
--     AI is off (fail closed: no row, no call). ai_step_facts says it too ('ai_off'), so callers stop before they read or count anything, and
--     the receptionist's entitlement check (private.receptionist_blocked) answers AI001, so a call takes the number's own way.
--  B4 a run ledger: public.ai_runs, a row before each model call (client, door, model, started_at; public.ai_run_begin) and its result after
--     (finished_at, status, tokens, cost in millionths of a cent as ai_usage keeps it, error code; public.ai_run_finish). No prompt or answer
--     text. Owners and admins read it (AI activity). Kept 13 months, like messages (private.ai_runs_trim, daily).
--  B12: ai_step_facts also answers the client's time zone ('timezone'), so each date-aware prompt carries today's date where the business is.
--  C609: public.demo_line_open (whether the signed-in owner owns our own agency); demo_prospect_live and demo_chat_begin refuse a client
--     outside our own agency (private.is_own_agency_client).
-- Re-created from their newest bodies with only these changes (grants as they are now): public.ai_step_facts and
-- private.receptionist_blocked (20261122104608_f2_p_own_agency.sql), public.demo_prospect_live and public.demo_chat_begin
-- (20261113064139_demo_line.sql).

-- ---------------------------------------------------------------- B3 the switch

create table public.client_ai_off (
  client_id bigint primary key references public.clients (id) on delete cascade,
  turned_off_at timestamptz not null default now(),
  turned_off_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index client_ai_off_turned_off_by on public.client_ai_off (turned_off_by);
create trigger set_updated_at before update on public.client_ai_off for each row execute function private.set_updated_at();
alter table public.client_ai_off enable row level security;
revoke all on public.client_ai_off from public, anon, authenticated, service_role;
-- every member who reaches the client sees "AI off"; only ai_switch_set writes it
grant select on public.client_ai_off to authenticated, service_role;
create policy client_ai_off_select on public.client_ai_off for select to authenticated
  using (client_id = any (array(select private.accessible_client_ids())));

create function private.ai_switched_off(p_client_id bigint) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.client_ai_off o where o.client_id = p_client_id);
$$;
revoke execute on function private.ai_switched_off(bigint) from public, anon, authenticated, service_role;

-- One press: AI off (p_on false) or back on (true) for the client; owners and admins only (CR007). Answers whether anything changed; a change
-- is audited with who did it (the audit row's actor and time).
create function public.ai_switch_set(p_client_id bigint, p_on boolean) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency bigint;
  v_changed int;
begin
  perform private.require_client_admin(p_client_id);
  if p_on is null then
    raise exception 'say whether AI is on or off' using errcode = '22023';
  end if;
  select c.agency_id into v_agency from public.clients c where c.id = p_client_id;
  if p_on then
    delete from public.client_ai_off o where o.client_id = p_client_id;
  else
    insert into public.client_ai_off (client_id, turned_off_by) values (p_client_id, (select auth.uid())) on conflict (client_id) do nothing;
  end if;
  get diagnostics v_changed = row_count;
  if v_changed > 0 then
    perform private.audit(v_agency, p_client_id, case when p_on then 'ai.turned_on' else 'ai.turned_off' end, 'clients', p_client_id::text,
                          jsonb_build_object('ai', case when p_on then 'off' else 'on' end), jsonb_build_object('ai', case when p_on then 'on' else 'off' end),
                          (select auth.uid()));
  end if;
  return v_changed > 0;
end;
$$;
revoke execute on function public.ai_switch_set(bigint, boolean) from public, anon, authenticated, service_role;
grant execute on function public.ai_switch_set(bigint, boolean) to authenticated;

-- ---------------------------------------------------------------- B4 the ledger

create table public.ai_runs (
  id bigint generated always as identity primary key,
  client_id bigint not null references public.clients (id) on delete cascade,
  door text not null check (door ~ '^[a-z][a-z_]{0,39}$'),
  model text not null check (model ~ '^claude-[a-z0-9-]{1,60}$'),
  started_at timestamptz not null default now(),
  -- the client's own month (private.usage_month, as ai_usage keeps it), set again when the result is written
  month date not null,
  finished_at timestamptz,
  status text check (status in ('ok', 'refused', 'error', 'timeout', 'cancelled')),
  input_tokens bigint not null default 0 check (input_tokens >= 0),
  output_tokens bigint not null default 0 check (output_tokens >= 0),
  cost_microcents bigint not null default 0 check (cost_microcents >= 0),
  error_code text check (error_code ~ '^[A-Za-z][A-Za-z0-9_]{0,59}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status is null) = (finished_at is null))
);
create trigger set_updated_at before update on public.ai_runs for each row execute function private.set_updated_at();
create index ai_runs_client_started on public.ai_runs (client_id, started_at desc, id desc);
create index ai_runs_started on public.ai_runs (started_at);
alter table public.ai_runs enable row level security;
revoke all on public.ai_runs from public, anon, authenticated, service_role;
-- written by ai_run_begin and ai_run_finish only (and trimmed by private.ai_runs_trim), the service role included
grant select on public.ai_runs to authenticated, service_role;
create policy ai_runs_select on public.ai_runs for select to authenticated
  using (client_id = any (array(select private.admin_client_ids())));

-- Before each model call (service role): refused AI001 while AI is off for the client, so nothing is written and nothing is called. The row's
-- id (an unknown client fails on the foreign key).
create function public.ai_run_begin(p_client_id bigint, p_door text, p_model text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
begin
  if p_client_id is null or coalesce(p_door, '') !~ '^[a-z][a-z_]{0,39}$' or coalesce(p_model, '') !~ '^claude-[a-z0-9-]{1,60}$' then
    raise exception 'ai_run_begin needs a client, a door and a Claude model' using errcode = '22023';
  end if;
  if private.ai_switched_off(p_client_id) then
    raise exception 'AI is off for this client.' using errcode = 'AI001';
  end if;
  insert into public.ai_runs (client_id, door, model, month)
  values (p_client_id, p_door, p_model, coalesce(private.usage_month(p_client_id), date_trunc('month', now())::date))
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.ai_run_begin(bigint, text, text) from public, anon, authenticated, service_role;
grant execute on function public.ai_run_begin(bigint, text, text) to service_role;

-- After it (service role): the result, once. The model that answered (a fallback may have), the tokens, the cost and the error code only.
create function public.ai_run_finish(p_client_id bigint, p_id bigint, p_status text, p_model text, p_input bigint, p_output bigint, p_cost bigint, p_error text)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  if p_client_id is null or p_id is null or coalesce(p_status, '') not in ('ok', 'refused', 'error', 'timeout', 'cancelled')
     or coalesce(p_model, '') !~ '^claude-[a-z0-9-]{1,60}$' or p_input is null or p_input < 0 or p_output is null or p_output < 0
     or p_cost is null or p_cost < 0 or (p_status in ('ok', 'cancelled')) <> (p_error is null) then
    raise exception 'ai_run_finish needs a run, a status, a Claude model, counts of zero or more and an error code only for a failure' using errcode = '22023';
  end if;
  update public.ai_runs r
  set finished_at = now(), month = private.usage_month(p_client_id), status = p_status, model = p_model, input_tokens = p_input,
      output_tokens = p_output, cost_microcents = p_cost, error_code = p_error
  where r.id = p_id and r.client_id = p_client_id and r.finished_at is null;
  return found;
end;
$$;
revoke execute on function public.ai_run_finish(bigint, bigint, text, text, bigint, bigint, bigint, text) from public, anon, authenticated, service_role;
grant execute on function public.ai_run_finish(bigint, bigint, text, text, bigint, bigint, bigint, text) to service_role;

-- 13 months, like messages
create function private.ai_runs_trim() returns void
language sql set search_path = ''
as $$
  delete from public.ai_runs r where r.started_at < now() - interval '13 months';
$$;
revoke execute on function private.ai_runs_trim() from public, anon, authenticated, service_role;
select cron.schedule('ai-runs-trim', '19 4 * * *', 'select private.ai_runs_trim()');

-- ---------------------------------------------------------------- re-created from their newest bodies

-- public.ai_step_facts: as in 20261122104608_f2_p_own_agency.sql (its newest body), with 'ai_off' (B3) and 'timezone' (B12) added only.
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
    'timezone', c.timezone)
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

-- private.receptionist_blocked: as in 20261122104608_f2_p_own_agency.sql (its newest body), with the AIO-1 B3 line first only.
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

-- ---------------------------------------------------------------- C609 the demo line is our own agency's only

-- Whether the signed-in member owns our own agency (private.platform_agency_id: own_agency_id, never a demo agency; false while it is unset).
-- It says nothing about any other agency: the demo line's page and Start ask it before anything is made.
create function public.demo_line_open() returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(private.platform_agency_id() in (select private.agency_ids_with_role(array['owner'])), false);
$$;
revoke execute on function public.demo_line_open() from public, anon, authenticated, service_role;
grant execute on function public.demo_line_open() to authenticated;

-- public.demo_prospect_live: as in 20261113064139_demo_line.sql (its newest body), with the C609 refusal only.
create or replace function public.demo_prospect_live(p_client_id bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_agency_id bigint;
  v_id bigint;
begin
  perform private.require_client_access(p_client_id);
  select c.agency_id into v_agency_id from public.clients c where c.id = p_client_id;
  if v_agency_id not in (select private.agency_ids_with_role(array['owner'])) then
    raise exception 'Only an agency owner can set up the demo line.' using errcode = 'DM001';
  end if;
  if not private.is_own_agency_client(p_client_id) then -- C609: a row outside our own agency (one saved before C608) never goes live
    raise exception 'The demo line is not available for this agency.' using errcode = 'DM005';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('demo_prospects:' || v_agency_id, 0));
  select d.id into v_id from public.demo_prospects d where d.client_id = p_client_id and d.agency_id = v_agency_id;
  if v_id is null then
    raise exception 'This client has no demo line.' using errcode = 'DM002';
  end if;
  update public.demo_prospects d set live = false where d.agency_id = v_agency_id and d.live and d.id <> v_id;
  update public.demo_prospects d set live = true where d.id = v_id and not d.live;
  return v_id;
end;
$$;
revoke execute on function public.demo_prospect_live(bigint) from public, anon, service_role;
grant execute on function public.demo_prospect_live(bigint) to authenticated;

-- public.demo_chat_begin: as in 20261113064139_demo_line.sql (its newest body), with the C609 refusal only.
create or replace function public.demo_chat_begin(p_client_id bigint, p_first_name text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_client public.clients;
  v_name text := coalesce(nullif(btrim(p_first_name), ''), 'Demo caller');
  v_phone text;
  v_bulk text;
  v_contact bigint;
  v_call bigint;
  v_session uuid;
begin
  if p_client_id is null or v_name !~ '^[[:alpha:]]([[:alpha:]''’ -]{0,48}[[:alpha:]])?$' then
    raise exception 'a client, and a first name of letters (at most 50) or none' using errcode = '22023';
  end if;
  select * into v_client from public.clients c where c.id = p_client_id;
  if v_client.deleted_at is not null then
    return null; -- EN100: nothing is written for a client in Deleted
  end if;
  if not exists (select 1 from public.demo_prospects d join public.agencies a on a.id = d.agency_id
                 where d.client_id = p_client_id and d.agency_id = v_client.agency_id and not a.is_demo) then
    raise exception 'This client has no demo line.' using errcode = 'DM002';
  end if;
  if not private.is_own_agency_client(p_client_id) then -- C609: a row outside our own agency (one saved before C608) starts no chat
    raise exception 'The demo line is not available for this agency.' using errcode = 'DM005';
  end if;

  -- D-g: only a fictional number, the first one free, under import_contacts' own per-client lock (taken before the match, as
  -- receptionist_book does), so two chats never share one
  perform pg_advisory_xact_lock(hashtextextended('import_contacts:' || p_client_id, 0));
  select n.phone into v_phone
  from (select '+1610555' || lpad(i::text, 4, '0') as phone, i from generate_series(100, 199) i) n
  where not exists (select 1 from public.contacts k where k.client_id = p_client_id and k.phone = n.phone)
  order by n.i limit 1;
  if v_phone is null then
    raise exception 'This demo has used its 100 chats. Start a new prospect for more.' using errcode = 'DM004';
  end if;
  v_bulk := current_setting('engine.bulk', true);
  select i.contact_id into v_contact
  from public.import_contacts(p_client_id, jsonb_build_array(jsonb_build_object('first_name', v_name, 'phone', v_phone, 'source', 'Typed demo', 'lead', true)), true) i;
  -- the import turns engine.bulk on for the rest of the transaction; the chat's own events must still fire
  perform set_config('engine.bulk', coalesce(v_bulk, ''), true);

  -- answered in its first write: a call never unanswered is no missed call and gives no consent (call_record)
  v_call := public.call_record(p_client_id, jsonb_build_object('provider', 'demo', 'provider_call_id', gen_random_uuid()::text, 'direction', 'in',
                                                             'contact_id', v_contact, 'answered', true, 'contact_new', true, 'started_at', now()));
  update public.calls c set handled_by = 'receptionist' where c.id = v_call and c.client_id = p_client_id;
  insert into public.receptionist_sessions (client_id, call_id, contact_id, kind, caller_sha256, caller_verified, key_sha256, key_used_at,
                                            notice_sent_at, socket_gen)
  values (p_client_id, v_call, v_contact, 'live', private.phone_hash(v_phone), false, sha256(extensions.gen_random_bytes(32)), now(), now(), 1)
  returning id into v_session;
  return jsonb_build_object('session', v_session, 'gen', 1, 'call', v_call, 'contact', v_contact);
end;
$$;
revoke execute on function public.demo_chat_begin(bigint, text) from public, anon, authenticated;
grant execute on function public.demo_chat_begin(bigint, text) to service_role;
