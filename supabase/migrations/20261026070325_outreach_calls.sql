-- Task R6a-6 (lead engine spec "Phone rules" and "Evidence tiers"; Rulings EN416, EN419, EN425; EN428 C1, C13, C14): test calls from the
-- dialer, phone blocks, the national do-not-call registry and the Texas and Florida call settings, all enforced inside call_start.
--  * public.calls.purpose: 'test' (a genuine question, no offer: lawyer packet item 6) or 'sales'; null for every other call. A contact who
--    is a lead of a prospecting run is called for sales unless the call says it is a test (so a Call button elsewhere cannot skip a rule);
--    a test call is for such a lead only (22023).
--  * call_start (newest body: 20261022144221_call_abroad.sql; dropped and created with p_purpose, so there is never a second overload;
--    grants restated) refuses, in this order:
--      OB013 a number with a phone block (the client's own or the platform's), whatever the call is for;
--      OB017 a test call, OB016 a sales call, to a Texas prospect while state_settings.texas_prospecting is off (EN416: no Texas
--            prospecting of any kind, test calls included);
--      OB019 every sales call to a Florida prospect while state_settings.florida_sales_calls is off, booked or not (EN425, EN428 C1);
--      OB023 a test or sales call outside 8 a.m. to 9 p.m. in the contact's zone (47 CFR 64.1200(c)(1)); never past it with Call anyway;
--      OB022 a sales call whose area code has no registry list downloaded in the last 31 days (the 64.1200(c)(2) safe harbor);
--      OB021 a sales call to a number on that list.
--    A prospect is in Texas or Florida when the number's area code is (NANPA's NPA report, https://reports.nanpa.com/public/npa_report.csv,
--    file date 10/26/2026: every code whose LOCATION is TX or FL), the contact's address state is, or a place record of its lead is.
--  * call_connect (newest body: 20261022144221_call_abroad.sql; same signature, grants restated): a test call is never recorded. The
--    dialer has no voicemail drop, so a test call leaves none.
--  * call_outcome_set (newest body: 20261017212339_calls_outbound.sql; dropped and created, same arguments, now returning jsonb): a sixth
--    outcome, do_not_call ("Do not call"), writes a client phone block through private.outreach_block_write (EN428 C29). A test call's
--    outcome is logged on its lead's open full audit through business_audit_test_log (the audit tool's person-check log; a light audit
--    takes no additions; a wrong number removes it again) with the call on the row (business_audit_tests.call_id), and on the lead's facts (kind test_call); it returns the audit so
--    the action rebuilds that audit's findings.
--  * The registry (private.dnc_imports, dnc_numbers, dnc_lists; no API grant): an owner of Trifecta's own account uploads the lists Renan's
--    SAN downloads (dnc_import_start, _add in chunks, _finish); a finished upload replaces its area codes' numbers. dnc_list_status reads
--    them for Settings, Phone numbers.
--  * The jobs' definers (service role only): outreach_callback_watch and outreach_callback_set (the callback job: a missed dialer test call
--    is watched 48 clock hours for a call in from that line), dnc_check (the dnc job: tells Trifecta's owners once when a list is about to
--    stop counting and once when it has).

-- ---------------------------------------------------------------- calls: purpose and the Do not call outcome

alter table public.calls add column purpose text check (purpose in ('test', 'sales'));
comment on column public.calls.purpose is
  'Task R6a-6: test (a test call: never recorded, its outcome logged on the lead''s audit) or sales (registry and state rules); null otherwise.';
alter table public.calls drop constraint calls_outcome_choice;
alter table public.calls add constraint calls_outcome_choice
  check (outcome is null or outcome in ('connected', 'left_voicemail', 'no_answer', 'wrong_number', 'booked', 'do_not_call'));

-- a dialer test's own call: one row per call
alter table public.business_audit_tests add column call_id bigint;
alter table public.business_audit_tests add constraint business_audit_tests_call_fkey
  foreign key (client_id, call_id) references public.calls (client_id, id) on delete set null (call_id);
create unique index business_audit_tests_call_idx on public.business_audit_tests (client_id, call_id);

-- ---------------------------------------------------------------- the national do-not-call registry

create table private.dnc_imports (
  id bigint generated always as identity primary key,
  downloaded_on date not null,
  started_by uuid not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
create table private.dnc_numbers (
  phone10 text not null check (phone10 ~ '^[2-9][0-9]{2}[2-9][0-9]{6}$'),
  import_id bigint not null references private.dnc_imports (id) on delete cascade,
  primary key (phone10, import_id)
);
create index dnc_numbers_import_idx on private.dnc_numbers (import_id);
create table private.dnc_lists (
  area_code text primary key check (area_code ~ '^[2-9][0-9]{2}$'),
  import_id bigint not null references private.dnc_imports (id),
  downloaded_on date not null,
  numbers integer not null check (numbers >= 0),
  updated_at timestamptz not null default now()
);
create index dnc_lists_import_idx on private.dnc_lists (import_id);
revoke all on private.dnc_imports, private.dnc_numbers, private.dnc_lists from public, anon, authenticated, service_role;
comment on table private.dnc_lists is
  'Task R6a-6: the national registry lists an owner uploaded, one per area code. A list counts for 31 days from its download (OB022).';

-- An area code's list counts while it was downloaded no more than 31 days ago (by UTC's date, which is never behind the US's).
create function private.dnc_current(p_area text) returns boolean
language sql stable set search_path = ''
as $$
  select exists (select 1 from private.dnc_lists l where l.area_code = p_area and l.downloaded_on >= current_date - 31);
$$;
revoke execute on function private.dnc_current(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- where a prospect is, and when it may be called

-- 'TX' or 'FL' for a +1 number whose area code NANPA assigns to Texas or Florida (the report named above); null otherwise.
create function private.area_code_state(p_phone text) returns text
language sql immutable parallel safe set search_path = ''
as $$
  select case
    when p_phone !~ '^\+1[0-9]{10}$' then null
    when substr(p_phone, 3, 3) = any (array['210', '214', '254', '281', '325', '346', '361', '409', '430', '432', '469', '512', '621', '682', '713',
      '726', '737', '806', '817', '830', '832', '903', '915', '936', '940', '945', '956', '972', '979']) then 'TX'
    when substr(p_phone, 3, 3) = any (array['239', '305', '321', '324', '352', '386', '407', '448', '561', '645', '656', '689', '727', '728', '754',
      '772', '786', '813', '850', '863', '904', '941', '954']) then 'FL'
  end;
$$;
revoke execute on function private.area_code_state(text) from public, anon, authenticated, service_role;

-- Whether the contact is in the state ('TX' or 'FL'): its number's area code, its address state, or a place record of its lead.
create function private.prospect_in(p_client_id bigint, p_contact_id bigint, p_phone text, p_state text) returns boolean
language sql stable set search_path = ''
as $$
  select coalesce(private.area_code_state(p_phone) = p_state, false)
      or exists (select 1 from public.contacts k
                 where k.id = p_contact_id and k.client_id = p_client_id
                   and upper(btrim(k.address_state)) in (p_state, case p_state when 'TX' then 'TEXAS' when 'FL' then 'FLORIDA' end))
      or exists (select 1 from public.outbound_leads l join private.place_records p on p.id = any (l.place_record_ids)
                 where l.client_id = p_client_id and l.contact_id = p_contact_id and upper(p.state) = p_state);
$$;
revoke execute on function private.prospect_in(bigint, bigint, text, text) from public, anon, authenticated, service_role;

-- 8 a.m. to 9 p.m. where the contact is: its zone; with none, a continental US number must be inside them in both New York and Los Angeles
-- (the quiet hours' rule); any other number with no zone is never inside them.
create function private.call_hours_open(p_zone text, p_phone text, p_at timestamptz) returns boolean
language plpgsql stable set search_path = ''
as $$
begin
  if private.is_zone_name(p_zone) then
    return (p_at at time zone p_zone)::time >= '08:00' and (p_at at time zone p_zone)::time < '21:00';
  end if;
  if private.zone_needed(p_phone) then
    return false;
  end if;
  return (p_at at time zone 'America/New_York')::time >= '08:00' and (p_at at time zone 'America/New_York')::time < '21:00'
     and (p_at at time zone 'America/Los_Angeles')::time >= '08:00' and (p_at at time zone 'America/Los_Angeles')::time < '21:00';
end;
$$;
revoke execute on function private.call_hours_open(text, text, timestamptz) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------- call_start, with its purpose

drop function public.call_start(bigint, bigint, bigint, text, boolean, text);

-- As in 20261022144221_call_abroad.sql, except: p_purpose, the phone block, the state settings, calling hours and the registry (above),
-- and the call keeps its purpose.
create function public.call_start(p_client_id bigint, p_contact_id bigint, p_phone_number_id bigint, p_key_sha256 text,
                                  p_anyway boolean default false, p_way text default 'phone', p_purpose text default null) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_phone text;
  v_zone text;
  v_first text;
  v_demo boolean;
  v_cell text;
  v_gate jsonb;
  v_closed boolean := false;
  v_quiet boolean := false;
  v_s public.messaging_settings;
  v_local timestamp;
  v_why text;
  v_call bigint;
  v_purpose text := p_purpose;
  v_prospect boolean;
  v_states jsonb;
begin
  select k.phone, k.timezone, k.first_name into v_phone, v_zone, v_first from public.contacts k
  where k.id = p_contact_id and k.client_id = p_client_id and k.client_id = any (array(select private.accessible_client_ids()));
  if not found then
    raise exception 'contact not found' using errcode = 'CL001';
  end if;
  -- one ringing call per person (fix round 1, M-1): two tabs, Call and Call back, or a retry wait for each other here
  perform pg_advisory_xact_lock(hashtextextended('call_start:' || (select auth.uid())::text, 0));
  if exists (select 1 from public.calls x
             where x.placed_by = (select auth.uid()) and x.direction = 'out' and x.status in ('ringing_agent', 'connecting')
               and x.created_at > now() - interval '45 seconds') then
    raise exception 'a call is ringing' using errcode = 'CL008';
  end if;
  if v_phone is null then
    raise exception 'no phone' using errcode = 'CL003';
  end if;
  -- Task R4b-4 fix round 1 (Ruling EN350): US and Canada geographic numbers only
  -- Task C174 (C169): with the client's switch (outside the +1 area once an owner allows it; every +1 number keeps the list, EN361)
  if private.call_refused(v_phone, coalesce((select s.calls_abroad from public.messaging_settings s where s.client_id = p_client_id), false)) then
    raise exception 'not a number calls go to' using errcode = 'CL010';
  end if;
  if p_key_sha256 is null or p_key_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'not a call key' using errcode = '22023';
  end if;
  if p_way is null or p_way not in ('phone', 'browser') then
    raise exception 'not a way to call' using errcode = '22023';
  end if;
  if p_purpose is not null and p_purpose not in ('test', 'sales') then
    raise exception 'not a call purpose' using errcode = '22023';
  end if;
  -- Task R6a-6: a number that asked not to be called is never called, whatever the call is for
  if private.outreach_blocked(p_client_id, null, null, v_phone) is not null then
    raise exception 'This number asked not to be called.' using errcode = 'OB013';
  end if;
  -- a prospect of a prospecting run is called for sales unless the call says it is a test (EN425, EN428 C1); a test call is for a
  -- prospect only (it is never recorded, so it is no way around a number's recording elsewhere)
  v_prospect := exists (select 1 from public.outbound_leads l join public.outbound_runs r on r.client_id = l.client_id and r.id = l.run_id
                        where l.client_id = p_client_id and l.contact_id = p_contact_id and r.kind = 'prospecting');
  if p_purpose = 'test' and not v_prospect then
    raise exception 'a test call is for a prospect' using errcode = '22023';
  end if;
  if v_purpose is null and v_prospect then
    v_purpose := 'sales';
  end if;
  if v_purpose is not null then
    select m.state_settings into v_states from public.messaging_settings m where m.client_id = p_client_id;
    if not coalesce((v_states ->> 'texas_prospecting')::boolean, false) and private.prospect_in(p_client_id, p_contact_id, v_phone, 'TX') then
      if v_purpose = 'test' then
        raise exception 'Texas is off: prospecting in Texas needs Trifecta''s Texas registration or counsel''s written confirmation first.' using errcode = 'OB017';
      end if;
      raise exception 'Sales calls to Texas need registration first.' using errcode = 'OB016';
    end if;
    if v_purpose = 'sales' and not coalesce((v_states ->> 'florida_sales_calls')::boolean, false)
       and private.prospect_in(p_client_id, p_contact_id, v_phone, 'FL') then
      raise exception 'Sales calls into Florida wait for counsel''s written answer.' using errcode = 'OB019';
    end if;
    if not private.call_hours_open(v_zone, v_phone, now()) then
      raise exception 'outside calling hours' using errcode = 'OB023';
    end if;
    if v_purpose = 'sales' then
      if v_phone !~ '^\+1[0-9]{10}$' or not private.dnc_current(substr(v_phone, 3, 3)) then
        raise exception 'no current do-not-call list' using errcode = 'OB022';
      end if;
      if exists (select 1 from private.dnc_numbers n where n.phone10 = right(v_phone, 10)) then
        raise exception 'on the do-not-call registry' using errcode = 'OB021';
      end if;
    end if;
  end if;
  select coalesce(a.is_demo, false) into v_demo from public.clients c join public.agencies a on a.id = c.agency_id where c.id = p_client_id;
  if p_way = 'phone' then
    select s.cell_e164 into v_cell from public.user_call_settings s where s.user_id = (select auth.uid()) and s.mode in ('phone', 'both');
    if v_cell is null and not v_demo then
      raise exception 'no cell' using errcode = 'CL002';
    end if;
    -- fix round 2, I-2 (b): the person's own cell is the first leg Twilio rings, so it is a call too (EN350)
    if v_cell is not null and not v_demo and private.call_destination_refused(v_cell) then
      raise exception 'not a cell calls go to' using errcode = 'CL011';
    end if;
  elsif not v_demo and not exists (select 1 from public.user_call_settings s where s.user_id = (select auth.uid()) and s.mode in ('browser', 'both')) then
    raise exception 'no calls in the browser' using errcode = 'CL009';
  end if;
  if not v_demo and not exists (select 1 from public.phone_numbers n where n.id = p_phone_number_id and n.client_id = p_client_id and n.provider = 'twilio') then
    raise exception 'number not found' using errcode = 'CL004';
  end if;
  -- every gate runs for a demo agency too (EN283); "Call anyway" skips only the closed-day hold, as a member's own text does (EN187)
  v_gate := private.send_gate(p_client_id, p_contact_id, 'voice', 'transactional', null, 'call', null, coalesce(p_anyway, false), now());
  if v_gate ->> 'reason' = 'CLOSED_DAY' then
    v_closed := true;
  elsif v_gate ->> 'decision' is distinct from 'send' then
    return jsonb_strip_nulls(jsonb_build_object('refused', coalesce(v_gate ->> 'reason', 'GATE_ERROR'), 'until', v_gate -> 'until'));
  end if;
  if not coalesce(p_anyway, false) then
    select * into v_s from public.messaging_settings m where m.client_id = p_client_id;
    if found then -- a client with no texting window asks nothing
      begin
        v_quiet := private.quiet_until(v_zone, v_phone, now(), v_s) is not null;
      exception when sqlstate 'ZN001' then
        v_quiet := false; -- a number whose zone cannot be told (outside North America) and no zone set: nothing to ask (fix round 2, N-9)
      end;
    end if;
    if v_quiet and private.is_zone_name(v_zone) then
      v_local := now() at time zone v_zone;
      v_why := case when v_local::time >= v_s.quiet_end then 'after' when extract(isodow from v_local) = 7 then 'sunday' else 'before' end;
    end if;
    if v_closed or v_quiet then
      return jsonb_build_object('ask', true, 'closed', v_closed, 'quiet', v_quiet, 'first_name', v_first,
                                'local', to_char(v_local, 'FMHH12:MI AM'), 'why', v_why);
    end if;
  end if;
  insert into public.calls (client_id, contact_id, phone_number_id, provider, provider_call_id, direction, started_at, placed_by, status, out_key_sha256, way, purpose)
  values (p_client_id, p_contact_id, case when v_demo then null else p_phone_number_id end, case when v_demo then 'demo' else 'twilio' end,
          'pending-' || gen_random_uuid()::text, 'out', now(), (select auth.uid()), case when v_demo then 'demo' else 'ringing_agent' end,
          case when v_demo then null else p_key_sha256 end, p_way, v_purpose)
  returning id into v_call;
  insert into public.activities (client_id, contact_id, type, body) values (p_client_id, p_contact_id, 'call', jsonb_build_object('call_id', v_call));
  return jsonb_build_object('call_id', v_call, 'demo', v_demo) || case when p_way = 'phone' then jsonb_build_object('cell', v_cell) else '{}'::jsonb end;
end;
$$;
revoke execute on function public.call_start(bigint, bigint, bigint, text, boolean, text, text) from public, anon;
grant execute on function public.call_start(bigint, bigint, bigint, text, boolean, text, text) to authenticated;

-- As in 20261022144221_call_abroad.sql, except: a test call is never recorded (the number's own setting applies to every other call).
create or replace function public.call_connect(p_client_id bigint, p_call_id bigint, p_call_sid text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  c public.calls;
  v_dial jsonb;
begin
  if p_call_sid is null or p_call_sid !~ '^CA[0-9a-f]{32}$' then
    raise exception 'not a call' using errcode = '22023';
  end if;
  select * into c from public.calls x where x.id = p_call_id and x.client_id = p_client_id and x.direction = 'out' for update;
  if c.id is null or c.status is distinct from 'ringing_agent' or (c.provider_call_id not like 'pending-%' and c.provider_call_id <> p_call_sid) then
    return null;
  end if;
  select jsonb_build_object('to', k.phone, 'first_name', k.first_name, 'from', n.e164,
                            'record_calls', n.record_calls and c.purpose is distinct from 'test', 'record_notice', n.record_notice)
  into v_dial
  from public.contacts k
  join public.phone_numbers n on n.id = c.phone_number_id and n.client_id = c.client_id
  where k.id = c.contact_id and k.client_id = c.client_id and k.phone is not null
    and not private.call_refused(k.phone, coalesce((select s.calls_abroad from public.messaging_settings s where s.client_id = c.client_id), false));
  if v_dial is null then
    return null;
  end if;
  update public.calls x set status = 'connecting', provider_call_id = p_call_sid where x.id = c.id;
  return v_dial;
end;
$$;
revoke execute on function public.call_connect(bigint, bigint, text) from public, anon, authenticated;
grant execute on function public.call_connect(bigint, bigint, text) to service_role;

-- ---------------------------------------------------------------- outcomes: Do not call, and a test call's audit row

drop function public.call_outcome_set(bigint, text);

-- As in 20261017212339_calls_outbound.sql, except: the sixth outcome do_not_call writes a client phone block through the single writer,
-- and a test call's outcome is logged on its lead's open audit and facts. Returns {client_id, audit_id} when the audit's rows changed (the
-- action then rebuilds its findings), else null.
create function public.call_outcome_set(p_call_id bigint, p_outcome text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  c public.calls;
  v_caller text;
  v_phone text;
  v_lead bigint;
  v_audit bigint;
  v_test bigint;
  v_result text;
begin
  select * into c from public.calls x where x.id = p_call_id and x.client_id = any (array(select private.accessible_client_ids())) for update;
  if c.id is null then
    raise exception 'call not found' using errcode = 'CL005';
  end if;
  if p_outcome is null or p_outcome not in ('connected', 'left_voicemail', 'no_answer', 'wrong_number', 'booked', 'do_not_call') then
    raise exception 'not an outcome' using errcode = '22023';
  end if;
  if c.contact_id is null
     or not (case when c.direction = 'out' then coalesce(c.status in ('ended', 'not_connected', 'demo'), false)
                  else coalesce(c.answered, false) and c.duration_seconds is not null end)
     or (c.outcome_at is null and c.created_at + make_interval(secs => coalesce(c.duration_seconds, 0)) < now() - interval '24 hours') then
    raise exception 'no outcome for this call' using errcode = 'CL006';
  end if;
  if c.outcome is not distinct from p_outcome then
    return null;
  end if;
  if c.outcome_at is not null and c.outcome_at < now() - interval '15 minutes' then
    raise exception 'outcome can no longer change' using errcode = 'CL007';
  end if;
  update public.calls x set outcome = p_outcome, outcome_by = (select auth.uid()), outcome_at = coalesce(x.outcome_at, now()) where x.id = c.id;
  select k.phone, coalesce(nullif(btrim(k.first_name), ''), k.phone, 'a caller') into v_phone, v_caller
  from public.contacts k where k.id = c.contact_id and k.client_id = c.client_id;
  perform private.engine_emit(c.client_id, 'call.outcome', 'contact', c.contact_id, c.contact_id,
    jsonb_build_object('match', jsonb_build_object('outcome', p_outcome, 'direction', c.direction),
                       'vars', jsonb_build_object('caller', v_caller, 'call_id', c.id::text,
                                                  'outcome', case p_outcome when 'connected' then 'Connected' when 'left_voicemail' then 'Left voicemail'
                                                                            when 'no_answer' then 'No answer' when 'wrong_number' then 'Wrong number'
                                                                            when 'do_not_call' then 'Do not call' else 'Booked' end)));
  -- Task R6a-6: the number is never called again from this client (a block is never deleted; changing the outcome keeps it)
  if p_outcome = 'do_not_call' and v_phone is not null then
    perform private.outreach_block_write('client', c.client_id, 'phone', v_phone, 'do_not_call');
  end if;
  if c.purpose is distinct from 'test' then
    return null;
  end if;
  select l.id, l.audit_id into v_lead, v_audit from public.outbound_leads l
  where l.client_id = c.client_id and l.contact_id = c.contact_id order by l.id desc limit 1;
  if v_lead is null then
    return null;
  end if;
  delete from public.lead_facts f where f.client_id = c.client_id and f.lead_id = v_lead and f.kind = 'test_call' and f.value ->> 'call_id' = c.id::text;
  insert into public.lead_facts (client_id, lead_id, kind, value, source_kind, recorded_by)
  values (c.client_id, v_lead, 'test_call', jsonb_build_object('call_id', c.id, 'outcome', p_outcome, 'placed_at', coalesce(c.started_at, c.created_at)),
          'person', (select auth.uid()));
  if v_audit is null or not exists (select 1 from public.business_audits a
                                    where a.id = v_audit and a.client_id = c.client_id and a.mode = 'full' and a.status in ('running', 'review')) then
    return null; -- a reviewed audit, and a light one (20261026035730_business_audit_light.sql), take no new rows
  end if;
  -- the audit's words for what happened; a wrong number was no test of this business
  v_result := case p_outcome when 'no_answer' then 'rang_out' when 'left_voicemail' then 'voicemail' when 'wrong_number' then null else 'answered_live' end;
  select t.id into v_test from public.business_audit_tests t where t.client_id = c.client_id and t.call_id = c.id;
  if v_result is null then
    delete from public.business_audit_tests t where t.id = v_test;
  elsif v_test is null then
    v_test := public.business_audit_test_log(c.client_id, v_audit, 'call', v_phone, coalesce(c.started_at, c.created_at), null, v_result, null, null, null, null);
    update public.business_audit_tests t set call_id = c.id where t.id = v_test;
  else
    update public.business_audit_tests t set outcome = v_result where t.id = v_test;
  end if;
  return jsonb_build_object('client_id', c.client_id, 'audit_id', v_audit);
end;
$$;
revoke execute on function public.call_outcome_set(bigint, text) from public, anon;
grant execute on function public.call_outcome_set(bigint, text) to authenticated;

-- ---------------------------------------------------------------- the registry's people functions (an owner of Trifecta's own account)

-- Reach, owner (CR007), Trifecta's own account (OB001), and with an upload: one this person started and has not finished (22023).
create function private.dnc_open_import(p_client_id bigint, p_import_id bigint) returns void
language plpgsql stable set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  perform private.require_client_owner(p_client_id);
  perform private.require_own_account(p_client_id);
  if p_import_id is not null and not exists (select 1 from private.dnc_imports i
                                             where i.id = p_import_id and i.started_by = (select auth.uid()) and i.finished_at is null) then
    raise exception 'This upload is not open. Start it again.' using errcode = '22023';
  end if;
end;
$$;
revoke execute on function private.dnc_open_import(bigint, bigint) from public, anon, authenticated, service_role;

-- An upload of the lists downloaded on p_downloaded_on (no later than today, no more than 31 days ago).
create function public.dnc_import_start(p_client_id bigint, p_downloaded_on date) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v bigint;
begin
  perform private.dnc_open_import(p_client_id, null);
  if p_downloaded_on is null or p_downloaded_on > current_date or p_downloaded_on < current_date - 31 then
    raise exception 'Upload a list downloaded in the last 31 days.' using errcode = '22023';
  end if;
  -- an upload left unfinished for a day is dropped (its numbers never counted for a list)
  delete from private.dnc_imports i where i.finished_at is null and i.started_at < now() - interval '1 day';
  insert into private.dnc_imports (downloaded_on, started_by) values (p_downloaded_on, (select auth.uid())) returning id into v;
  return v;
end;
$$;
revoke execute on function public.dnc_import_start(bigint, date) from public, anon;
grant execute on function public.dnc_import_start(bigint, date) to authenticated;

-- Up to 50,000 numbers of the upload, 10 digits each (the action sends the file in chunks); a number twice counts once.
create function public.dnc_import_add(p_client_id bigint, p_import_id bigint, p_numbers text[]) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v integer;
begin
  perform private.dnc_open_import(p_client_id, p_import_id);
  if coalesce(cardinality(p_numbers), 0) not between 1 and 50000
     or exists (select 1 from unnest(p_numbers) u (n) where n is null or n !~ '^[2-9][0-9]{2}[2-9][0-9]{6}$') then
    raise exception 'Send 1 to 50,000 numbers of 10 digits.' using errcode = '22023';
  end if;
  insert into private.dnc_numbers (phone10, import_id) select distinct u.n, p_import_id from unnest(p_numbers) u (n) on conflict do nothing;
  get diagnostics v = row_count;
  return v;
end;
$$;
revoke execute on function public.dnc_import_add(bigint, bigint, text[]) from public, anon;
grant execute on function public.dnc_import_add(bigint, bigint, text[]) to authenticated;

-- The upload ends: each area code it holds gets its list (this download's date and count), and that area code's numbers from any other
-- upload go. {area_codes, numbers}.
create function public.dnc_import_finish(p_client_id bigint, p_import_id bigint) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_on date;
  v_areas text[];
  v_area text;
  v_count integer;
  v_total integer := 0;
begin
  perform private.dnc_open_import(p_client_id, p_import_id);
  perform pg_advisory_xact_lock(hashtextextended('dnc_import', 0)); -- one upload ends at a time
  select i.downloaded_on into v_on from private.dnc_imports i where i.id = p_import_id;
  v_areas := array(select distinct left(n.phone10, 3) from private.dnc_numbers n where n.import_id = p_import_id order by 1);
  if cardinality(v_areas) = 0 then
    raise exception 'The file has no numbers.' using errcode = '22023';
  end if;
  foreach v_area in array v_areas loop
    delete from private.dnc_numbers n
    where n.phone10 between v_area || '0000000' and v_area || '9999999' and n.import_id <> p_import_id;
    select count(*) into v_count from private.dnc_numbers n where n.import_id = p_import_id and n.phone10 between v_area || '0000000' and v_area || '9999999';
    insert into private.dnc_lists (area_code, import_id, downloaded_on, numbers) values (v_area, p_import_id, v_on, v_count)
    on conflict (area_code) do update set import_id = excluded.import_id, downloaded_on = excluded.downloaded_on, numbers = excluded.numbers, updated_at = now();
    v_total := v_total + v_count;
  end loop;
  update private.dnc_imports i set finished_at = now() where i.id = p_import_id;
  return jsonb_build_object('area_codes', to_jsonb(v_areas), 'numbers', v_total);
end;
$$;
revoke execute on function public.dnc_import_finish(bigint, bigint) from public, anon;
grant execute on function public.dnc_import_finish(bigint, bigint) to authenticated;

-- Settings, Phone numbers: the lists, for any member of Trifecta's own account; null for every other account (the page shows nothing).
create function public.dnc_list_status(p_client_id bigint) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  if not private.is_trifecta_account(p_client_id) then
    return null;
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('area_code', l.area_code, 'downloaded_on', l.downloaded_on, 'numbers', l.numbers,
                                                       'current', l.downloaded_on >= current_date - 31) order by l.area_code)
                   from private.dnc_lists l), '[]');
end;
$$;
revoke execute on function public.dnc_list_status(bigint) from public, anon;
grant execute on function public.dnc_list_status(bigint) to authenticated;

-- ---------------------------------------------------------------- the jobs' definers (service role only)

-- The dnc job: lists that stop counting within 3 days [A] (soon) and lists that stopped (stale), each told once to every owner of
-- Trifecta's own account, with the page to fix it. {soon, stale}: the area codes.
create function public.dnc_check(p_today date default current_date) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_soon text[] := array(select l.area_code from private.dnc_lists l where l.downloaded_on between p_today - 31 and p_today - 28 order by 1);
  v_stale text[] := array(select l.area_code from private.dnc_lists l where l.downloaded_on < p_today - 31 order by 1);
  r record;
begin
  for r in
    select c.id as client_id, m.user_id, l.area_code, l.downloaded_on, l.downloaded_on < p_today - 31 as stale
    from public.clients c
    join public.agency_members m on m.agency_id = c.agency_id and m.role = 'owner'
    cross join private.dnc_lists l
    where c.deleted_at is null and private.is_trifecta_account(c.id) and l.downloaded_on <= p_today - 28
  loop
    perform public.notification_add(r.client_id, r.user_id,
      case when r.stale
        then format('The do-not-call list for area code %s is over 31 days old. Sales calls to it are stopped until an owner uploads a new one.', r.area_code)
        else format('The do-not-call list for area code %s stops counting on %s. Upload a new one before then, or sales calls to it stop.',
                    r.area_code, to_char(r.downloaded_on + 32, 'FMMon FMDD')) end,
      '/clients/' || r.client_id || '/settings/phone-numbers',
      format('dnc:%s:%s:%s:%s', r.user_id, r.area_code, r.downloaded_on, case when r.stale then 'stale' else 'soon' end));
  end loop;
  return jsonb_build_object('soon', to_jsonb(v_soon), 'stale', to_jsonb(v_stale));
end;
$$;
revoke execute on function public.dnc_check(date) from public, anon, authenticated;
grant execute on function public.dnc_check(date) to service_role;

-- The callback job's watch: each missed dialer test call on an open audit with no call back and no end recorded yet, with its main line's
-- last 10 digits, the client's zone and the calls in from that line since the test (the job decides with classifyCallback).
create function public.outreach_callback_watch()
returns table (client_id bigint, test_id bigint, audit_id bigint, placed_at timestamptz, phone10 text, zone text, calls jsonb)
language sql stable security definer set search_path = ''
as $$
  select t.client_id, t.id, t.audit_id, t.placed_at, right(t.to_number, 10), c.timezone,
         coalesce((select jsonb_agg(jsonb_build_object('direction', x.direction, 'phone10', right(k.phone, 10), 'at', coalesce(x.started_at, x.created_at))
                                    order by coalesce(x.started_at, x.created_at))
                   from public.calls x join public.contacts k on k.id = x.contact_id and k.client_id = x.client_id
                   where x.client_id = t.client_id and x.direction = 'in' and right(k.phone, 10) = right(t.to_number, 10)
                     and coalesce(x.started_at, x.created_at) > t.placed_at), '[]')
  from public.business_audit_tests t
  join public.clients c on c.id = t.client_id and c.deleted_at is null
  join public.business_audits a on a.id = t.audit_id and a.client_id = t.client_id and a.status in ('running', 'review')
  where t.call_id is not null and t.channel = 'call' and t.outcome in ('rang_out', 'voicemail', 'busy', 'phone_menu')
    and t.reply_at is null and t.checked_until is null
  order by t.placed_at
  limit 500;
$$;
revoke execute on function public.outreach_callback_watch() from public, anon, authenticated;
grant execute on function public.outreach_callback_watch() to service_role;

-- The watch's answer for one test: the call back's time, or the end of 48 hours with none. Once; the lead's fact (call_back) with it.
-- Returns the audit (its findings are rebuilt), else null.
create function public.outreach_callback_set(p_client_id bigint, p_test_id bigint, p_reply_at timestamptz, p_checked_until timestamptz) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_audit bigint;
  v_call bigint;
begin
  if (p_reply_at is null) = (p_checked_until is null) then
    raise exception 'a call back or the end of the watch' using errcode = '22023';
  end if;
  update public.business_audit_tests t set reply_at = p_reply_at, checked_until = p_checked_until
  where t.id = p_test_id and t.client_id = p_client_id and t.call_id is not null and t.reply_at is null and t.checked_until is null
  returning t.audit_id, t.call_id into v_audit, v_call;
  if v_audit is null then
    return null;
  end if;
  insert into public.lead_facts (client_id, lead_id, kind, value, source_kind)
  select l.client_id, l.id, 'call_back', jsonb_build_object('call_id', v_call, 'called_back', p_reply_at is not null, 'at', coalesce(p_reply_at, p_checked_until)), 'crm'
  from public.calls x join public.outbound_leads l on l.client_id = x.client_id and l.contact_id = x.contact_id
  where x.id = v_call and x.client_id = p_client_id
  order by l.id desc limit 1;
  return v_audit;
end;
$$;
revoke execute on function public.outreach_callback_set(bigint, bigint, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.outreach_callback_set(bigint, bigint, timestamptz, timestamptz) to service_role;
