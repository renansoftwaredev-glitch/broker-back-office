begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(140);

-- Self-contained: these fixtures must be the only tenant data, whatever the local database already holds (e2e or integration
-- runs, manual use). Deleting every agency deletes all client data with it (on delete cascade); the rollback at the end puts it back.
-- The delete sits in a guard block that refuses to run outside this file's transaction: statement_timestamp() equals
-- transaction_timestamp() for a statement that is not inside a transaction (autocommit) and for a file sent as one message.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task RXa-1 (spec rx-receptionist-spec.md revision 2.2, §5, §6, §7.7, §9.6, §14, §15): the receptionist's data. Its settings, sessions
-- and blocked callers; the calls, phone_numbers and call_transcripts changes; call_record re-created for caller_verified; the outcomes;
-- receptionist_session_begin (entitlements, the AI cap, a minute left read only, the blocked list and the per-caller limit; it never marks
-- the call answered, Nm1); the socket claim (the one-time key, one socket per session, the first claim marks the call answered and takes
-- the first minute), the key rotation and its generation (NI1), the key step's answered mark, and the generation-checked close.
-- Fixtures (superuser; rolled back at the end):
-- M = owner of agency 1   S = staff of agency 1, assigned to A   M2 = owner of agency 2   X = agency 3, a demo agency
-- Agency 1: A (Starter, so AI Plus: the receptionist and 300 minutes; America/Chicago; contact Ann +13125550111), F (funding pack),
-- H (a pack flagged hipaa after the client was made), N (no plan), Z (Starter, put in Deleted later), B1 (no plan, Stripe's AI add-on: AI
-- but no receptionist), B2 (the receptionist add-on bought alone, no AI tier).
-- Agency 2 (its offer has no AI Plus minutes limit): C (Starter: no limit), I (Starter, internal: Trifecta's own line).
-- Agency 3 (demo): D (Starter).
-- Every client has one number with calls on and the receptionist always answering, a live receptionist that does not record, and its
-- own Twilio account.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444');
insert into agencies (name, is_demo) values ('agency-1', false), ('agency-2', false), ('agency-3', true);
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into agency_offer (agency_id, addons) select id, '{"ai": {"growth": {"caps": {"ai_voice_minutes": null}}}}' from agencies where name = 'agency-2';
insert into packs (key, version, archetype, name, definition) values ('rx-test-health', 1, 'a', 'Health', '{}');
insert into clients (agency_id, name, pack_key, pack_version, timezone)
  select a.id, v.c, v.p, v.pv, 'America/Chicago' from agencies a
  join (values ('agency-1', 'A', null, null), ('agency-1', 'F', 'funding', null), ('agency-1', 'H', 'rx-test-health', 1), ('agency-1', 'N', null, null),
               ('agency-1', 'Z', null, null), ('agency-1', 'B1', null, null), ('agency-1', 'B2', null, null), ('agency-2', 'C', null, null), ('agency-2', 'I', null, null), ('agency-3', 'D', null, null)) v (n, c, p, pv)
  on v.n = a.name;
update packs set definition = '{"compliance_flags": ["hipaa"]}' where key = 'rx-test-health';
insert into client_plans (client_id, plan_key, internal) select id, 'starter', name = 'I' from clients where name not in ('N', 'B1', 'B2');
insert into client_billing (client_id, ai_addon) select id, 'growth' from clients where name = 'B1';
insert into client_plans (client_id, plan_key, addons) select id, null, '{ai_agents}' from clients where name = 'B2';
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';
insert into contacts (client_id, first_name, phone) select id, 'Ann', '+13125550111' from clients where name = 'A';
insert into phone_numbers (client_id, provider, e164, provider_ref, voice_on, receptionist_mode)
  select id, 'twilio', '+1312555' || lpad((id % 10000)::text, 4, '0'), 'PN' || md5(id::text), true, 'always' from clients;
insert into messaging_settings (client_id, twilio_account_sid) select id, 'AC' || md5(id::text) from clients;
insert into receptionist_settings (client_id, status, record) select id, 'live', false from clients;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'F') as f, (select id from clients where name = 'H') as h,
       (select id from clients where name = 'N') as n, (select id from clients where name = 'Z') as z, (select id from clients where name = 'C') as c,
       (select id from clients where name = 'I') as i, (select id from clients where name = 'D') as d,
       (select id from clients where name = 'B1') as b1, (select id from clients where name = 'B2') as b2,
       (select k.id from contacts k join clients c on c.id = k.client_id where c.name = 'A') as k,
       (select 'AC' || md5(id::text) from clients where name = 'A') as acct,
       '11111111-1111-1111-1111-111111111111'::uuid as m, '44444444-4444-4444-4444-444444444444'::uuid as s,
       '22222222-2222-2222-2222-222222222222'::uuid as m2;
grant select on fx to authenticated, service_role;

-- call(client, sid, contact): a call in on the client's number, as the voice route's `in` records it; its id
create function pg_temp.call(p_client bigint, p_sid text, p_contact bigint default null) returns bigint language sql as $$
  select public.call_record(p_client, jsonb_strip_nulls(jsonb_build_object('provider', 'twilio', 'provider_call_id', p_sid, 'direction', 'in', 'contact_id', p_contact,
    'phone_number_id', (select id from public.phone_numbers where client_id = p_client), 'started_at', now())));
$$;
-- begin(client, sid, from, contact): a new call, then receptionist_session_begin for it
create function pg_temp.begin(p_client bigint, p_sid text, p_from text default '+13125550111', p_contact bigint default null) returns jsonb language sql as $$
  select public.receptionist_session_begin(p_client, pg_temp.call(p_client, p_sid, p_contact), p_from);
$$;
-- the session row of a begin's answer, and Twilio's end of a call (the `status` step)
create function pg_temp.row(p_begun jsonb) returns public.receptionist_sessions language sql as $$
  select * from public.receptionist_sessions where id = (p_begun ->> 'session')::uuid;
$$;
create function pg_temp.ended(p_client bigint, p_sid text) returns bigint language sql as $$
  select public.call_record(p_client, jsonb_build_object('provider', 'twilio', 'provider_call_id', p_sid, 'direction', 'in', 'duration_seconds', 30, 'answered', false));
$$;
-- this month's receptionist minutes taken, and the claimed sessions of a caller for the per-caller limit (superuser fixtures)
create function pg_temp.minutes(p_client bigint) returns bigint language sql as $$
  select coalesce((select used from public.usage_counters where client_id = p_client and metric = 'ai_voice_minutes' and month = private.usage_month(p_client)), 0);
$$;
create function pg_temp.used(p_client bigint, p_used bigint) returns void language sql as $$
  insert into public.usage_counters (client_id, metric, month, used) values (p_client, 'ai_voice_minutes', private.usage_month(p_client), p_used)
  on conflict (client_id, metric, month) do update set used = excluded.used;
$$;
create function pg_temp.past(p_client bigint, p_sid text, p_from text, p_minutes int, p_at timestamptz default now()) returns void language sql as $$
  insert into public.receptionist_sessions (client_id, call_id, kind, caller_sha256, key_sha256, notice_sent_at, minutes_taken, started_at)
  values (p_client, pg_temp.call(p_client, p_sid), 'live', private.phone_hash(coalesce(p_from, 'withheld')), sha256('k'::bytea), p_at, p_minutes, p_at);
$$;
grant execute on function pg_temp.call(bigint, text, bigint), pg_temp.begin(bigint, text, text, bigint) to service_role;

-- ---------------------------------------------------------------- tables, grants and who reads them

select is((select array_agg(relname::text order by relname) from pg_class where oid in ('public.receptionist_settings'::regclass, 'public.receptionist_sessions'::regclass) and relrowsecurity),
  array['receptionist_sessions', 'receptionist_settings'], 'row-level security is on for both new public tables');
select is((select array_agg(has_table_privilege(r, 'private.blocked_callers', 'select,insert,update,delete') order by r) from unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, false], 'the blocked list is private: no API role reads or writes it');
select is((select relrowsecurity from pg_class where oid = 'private.blocked_callers'::regclass)
          and not exists (select 1 from pg_policies where schemaname = 'private' and tablename = 'blocked_callers'),
  true, 'row-level security is on for the blocked list, with no policy: closed even if a grant ever slips (fix m1)');
select is(array[has_column_privilege('authenticated', 'public.receptionist_sessions', 'key_sha256', 'select'),
                has_column_privilege('authenticated', 'public.receptionist_sessions', 'turns', 'select'),
                has_column_privilege('authenticated', 'public.receptionist_sessions', 'caller_sha256', 'select'),
                has_column_privilege('anon', 'public.receptionist_sessions', 'outcome', 'select'),
                has_column_privilege('authenticated', 'public.receptionist_sessions', 'outcome', 'select'),
                has_column_privilege('authenticated', 'public.receptionist_sessions', 'client_id', 'select')],
  array[false, false, false, false, true, true], 'members read a session but never its key hash, its turns or the caller''s hash (§15.2)');
select is(array[has_table_privilege('authenticated', 'public.receptionist_sessions', 'insert,update,delete'),
                has_table_privilege('authenticated', 'public.receptionist_settings', 'insert,update,delete'),
                has_table_privilege('authenticated', 'public.receptionist_settings', 'select')],
  array[false, false, true], 'members read the settings and write neither table (every write is a definer''s)');
select is((select array_agg(has_table_privilege('service_role', t, v) order by t, v)
           from unnest(array['public.receptionist_sessions', 'public.receptionist_settings']) t, unnest(array['delete', 'insert', 'select', 'update']) v),
  array[false, false, true, false, false, false, true, false],
  'the service role reads both tables and writes neither: only definers write, so NI1''s generation check is the database''s (fix m8)');

select pg_temp.begin((select a from fx), 'CAR1', '+13125550111', (select k from fx));
select pg_temp.begin((select c from fx), 'CAR2');
select pg_temp.begin((select i from fx), 'CAR3');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select is(array[(select count(*) from receptionist_settings where client_id = (select a from fx)), (select count(*) from receptionist_sessions where client_id = (select a from fx)),
                (select count(*) from receptionist_settings where client_id in ((select c from fx), (select i from fx))),
                (select count(*) from receptionist_sessions where client_id in ((select c from fx), (select i from fx)))],
  array[1, 1, 0, 0]::bigint[], 'an owner reads their client''s settings and sessions and none of another agency''s');
select throws_ok($$select key_sha256 from receptionist_sessions$$, '42501', null, '... never the key''s hash');
select throws_ok($$update receptionist_settings set status = 'live'$$, '42501', null, 'an owner changes no setting directly');
select throws_ok($$insert into receptionist_sessions (client_id, kind) select a, 'test_text' from fx$$, '42501', null, 'nor writes a session');
reset role;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select is((select count(*) from receptionist_sessions), 1::bigint, 'staff assigned to A read A''s sessions');
reset role;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal1"}';
set local role authenticated;
select is((select count(*) from receptionist_sessions) + (select count(*) from receptionist_settings), 0::bigint, 'without MFA nothing');
reset role;
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
set local role authenticated;
select is(array[(select count(*) from receptionist_settings), (select count(*) from receptionist_sessions)], array[2, 1]::bigint[],
  'agency 2''s owner reads C''s and I''s settings, and only the session I began (C was refused)');
reset role;

-- ---------------------------------------------------------------- columns and checks

select is((select receptionist_mode || text_optin_listed::text from phone_numbers p where p.client_id = (select a from fx)), 'alwaysfalse', 'a number''s mode and its texting switch');
insert into phone_numbers (client_id, provider, e164, provider_ref) select a, 'twilio', '+13125559999', 'PNnew' from fx;
select is((select receptionist_mode from phone_numbers where provider_ref = 'PNnew'), 'off', 'a number starts with the receptionist off');
select throws_ok($$update phone_numbers set receptionist_mode = 'sometimes' where provider_ref = 'PNnew'$$, '23514', null, 'modes are off, backup, after_hours and always');
select lives_ok($$update phone_numbers set receptionist_mode = m from (values ('backup'), ('after_hours'), ('always'), ('off')) v (m) where provider_ref = 'PNnew'$$, '... each one is taken');
delete from phone_numbers where provider_ref = 'PNnew';

select is((select array_agg(m[1] order by m[1]) from pg_constraint, regexp_matches(pg_get_constraintdef(oid), '''([a-z_]+)''', 'g') m where conname = 'calls_outcome_choice'),
  array['answered', 'booked', 'connected', 'do_not_call', 'emergency', 'hung_up', 'left_voicemail', 'message_taken', 'no_answer', 'spam', 'transferred', 'wrong_number'],
  'a call''s outcome is one of the six a person picks or the seven the receptionist sets (RECEPTIONIST_OUTCOMES; booked is both)');
select is((select array_agg(m[1] order by m[1]) from pg_constraint, regexp_matches(pg_get_constraintdef(oid), '''([a-z_]+)''', 'g') m
           where conname = 'receptionist_sessions_outcome_check'),
  array['answered', 'booked', 'emergency', 'hung_up', 'message_taken', 'spam', 'transferred'], 'a session''s outcome is one of the seven (RECEPTIONIST_OUTCOMES)');
select lives_ok($$update calls set outcome = 'message_taken' where provider_call_id = 'CAR1'$$, 'the receptionist''s outcome is taken');
select throws_ok($$update calls set outcome = 'voicemail' where provider_call_id = 'CAR1'$$, '23514', null, 'an unknown outcome is refused');
select throws_ok($$update calls set handled_by = 'person' where provider_call_id = 'CAR1'$$, '23514', null, 'handled_by names the receptionist only');
select is((select caller_verified::text || coalesce(handled_by, '-') || coalesce(recording_hidden_at::text, '-') from calls where provider_call_id = 'CAR2'), 'false--',
  'a call is not verified, handled or hidden until something says so');

insert into call_transcripts (call_id, client_id, source_ref) select id, client_id, 'RE' || md5(id::text) from calls where provider_call_id = 'CAR1';
select is((select origin from call_transcripts where call_id = (select id from calls where provider_call_id = 'CAR1')), 'recording', 'a transcript is a recording''s by default');
select throws_ok($$insert into call_transcripts (call_id, client_id, source_ref) select id, client_id, null from calls where provider_call_id = 'CAR2'$$, '23514', null,
  'a recording''s transcript names its recording');
select lives_ok($$insert into call_transcripts (call_id, client_id, origin, source_ref) select id, client_id, 'receptionist', null from calls where provider_call_id = 'CAR2'$$,
  'the receptionist''s transcript has no recording id (§15.1)');
select throws_ok($$insert into call_transcripts (call_id, client_id, origin, source_ref) select id, client_id, 'chat', null from calls where provider_call_id = 'CAR3'$$, '23514', null,
  'origins are recording and receptionist');

select throws_ok($$update receptionist_settings set record = true, retention = null where client_id = (select a from fx)$$, '23514', null,
  'a live receptionist that records needs the owner''s retention choice (EN514 Q3: no preset)');
select lives_ok($$update receptionist_settings set record = true, retention = '13_months' where client_id = (select a from fx)$$, '... with one it records');
select lives_ok($$update receptionist_settings set status = 'draft', retention = null where client_id = (select a from fx)$$, 'a draft may record with no choice yet');
select throws_ok($$update receptionist_settings set status = 'live' where client_id = (select a from fx)$$, '23514', null, '... and cannot go live so');
select lives_ok($$update receptionist_settings set status = 'live', record = false where client_id = (select a from fx)$$, 'a receptionist that does not record needs no choice');
select throws_ok($$update receptionist_settings set retention = '30_days' where client_id = (select a from fx)$$, '23514', null, 'retention is 90 days, 13 months or keep');
select throws_ok($$update receptionist_settings set status = 'paused' where client_id = (select a from fx)$$, '23514', null, 'a pause has its reason');
select throws_ok($$update receptionist_settings set paused_reason = 'owner' where client_id = (select a from fx)$$, '23514', null, '... and only a pause has one');
select throws_ok($$update receptionist_settings set on_call = array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid()] where client_id = (select a from fx)$$,
  '23514', null, 'at most 3 on-call people');
select throws_ok($$update receptionist_settings set key_2 = '{}' where client_id = (select a from fx)$$, '23514', null, 'key 2 names its kind (fix m4)');
select throws_ok($$update receptionist_settings set key_3 = '{"to": "team"}' where client_id = (select a from fx)$$, '23514', null, 'key 3 names its kind (fix m4)');
select throws_ok($$update receptionist_sessions set next = '{}' where call_id = (select id from calls where provider_call_id = 'CAR1')$$, '23514', null,
  'a session''s next names its kind (fix m4)');
select throws_ok($$update receptionist_sessions set socket_open_at = now(), key_used_at = null where call_id = (select id from calls where provider_call_id = 'CAR1')$$, '23514', null,
  'a socket is never open on an unspent key (fix m6: the claim''s lock is the database''s)');
select is(array[(select column_default::text from information_schema.columns where table_schema = 'public' and table_name = 'receptionist_settings' and column_name = 'record'),
                coalesce((select column_default::text from information_schema.columns where table_schema = 'public' and table_name = 'receptionist_settings' and column_name = 'retention'), 'none')],
  array['true', 'none'], 'recording is on by default and retention has no default');

-- ---------------------------------------------------------------- call_record keeps caller_verified (re-created from its newest body)

select is((select array_agg(has_function_privilege(r, 'public.call_record(bigint, jsonb)', 'execute') order by r) from unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, true], 'call_record stays the service role''s');
select public.call_record((select a from fx), '{"provider": "twilio", "provider_call_id": "CAV1", "direction": "in", "caller_verified": true}');
select public.call_record((select a from fx), '{"provider": "twilio", "provider_call_id": "CAV1", "direction": "in", "duration_seconds": 5}');
select is((select caller_verified::text || duration_seconds from calls where provider_call_id = 'CAV1'), 'true5', 'call_record stores caller_verified, and a later callback keeps it');
select public.call_record((select a from fx), '{"provider": "twilio", "provider_call_id": "CAV2", "direction": "in", "caller_verified": false}');
select is((select caller_verified from calls where provider_call_id = 'CAV2'), false, '... and false when `in` says so');

-- ---------------------------------------------------------------- receptionist_session_begin

select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
           from unnest(array['public.receptionist_session_begin(bigint, bigint, text)', 'public.receptionist_socket_claim(bigint, uuid, text, text, text)',
                             'public.receptionist_key_rotate(bigint, uuid)', 'public.receptionist_key_answered(bigint, uuid)', 'public.receptionist_socket_close(bigint, uuid, integer)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, true, false, false, true, false, false, true, false, false, true, false, false, true], 'the session functions are the service role''s only');
select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
           from unnest(array['private.receptionist_blocked(bigint)', 'private.receptionist_answer(uuid)']) f, unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, false, false, false, false], 'their private helpers are no API role''s');
select is((select count(*) from pg_proc where proname in ('receptionist_session_begin', 'receptionist_socket_claim', 'receptionist_key_rotate', 'receptionist_key_answered',
                                                          'receptionist_socket_close', 'receptionist_blocked', 'receptionist_answer', 'call_record')
             and prosecdef and proconfig @> array['search_path=""']), 8::bigint, 'each is a security definer with an empty search_path');

set local role service_role;
select lives_ok($$select pg_temp.begin((select i from fx), 'CAB0')$$, 'the service role begins a session');
reset role;
create temp table b1 as select pg_temp.begin((select a from fx), 'CAB1', '+13125550111', (select k from fx)) as r;
select is((select r ?& array['session', 'key'] and not r ? 'handoff' and r ->> 'key' ~ '^[0-9a-f]{64}$' from b1), true, 'a session and its one-time key (64 hex)');
select is((select array[(p).kind, (p).client_id::text, (p).contact_id::text, (p).call_id::text, (p).socket_gen::text, (p).minutes_taken::text, (p).caller_verified::text]
           from (select pg_temp.row(r) as p from b1) x),
  array['live', (select a from fx)::text, (select k from fx)::text, (select id from calls where provider_call_id = 'CAB1')::text, '0', '0', 'false'],
  'the session names the client, the call and its contact, starts at generation 0 with no minute taken');
select is((select (p).key_sha256 = sha256(convert_to(r ->> 'key', 'UTF8')) and (p).caller_sha256 = private.phone_hash('+13125550111') from (select r, pg_temp.row(r) as p from b1) x),
  true, 'only the key''s hash is kept, and the caller''s number only as its hash');
select is((select ((p).notice_sent_at is not null and (p).key_used_at is null and (p).socket_open_at is null and (p).ended_at is null)::text from (select pg_temp.row(r) as p from b1) x),
  'true', 'the notice goes first (NC1); no key used, no socket, not ended');
select is((select coalesce(answered::text, 'null') || coalesce(handled_by, '-') from calls where provider_call_id = 'CAB1'), 'null-',
  'begin does not mark the call answered or handled (Nm1)');
select is(pg_temp.minutes((select a from fx)), 0::bigint, '... and takes no minute: it only checks one is left');
select pg_temp.call((select a from fx), 'CAB2'), public.call_record((select a from fx), '{"provider": "twilio", "provider_call_id": "CAB2", "caller_verified": true}');
select is((pg_temp.row(public.receptionist_session_begin((select a from fx), (select id from calls where provider_call_id = 'CAB2'), '+13125550112'))).caller_verified, true,
  'the call''s verified caller is the session''s');
select is(pg_temp.begin((select i from fx), 'CAB3') ? 'session', true, 'Trifecta''s own line answers with no minutes limit (internal)');

select is(pg_temp.begin((select f from fx), 'CAX1') ->> 'handoff', 'RC001', 'a funding client gets no receptionist (RC001)');
select is(pg_temp.begin((select h from fx), 'CAX2') ->> 'handoff', 'RC001', 'nor a healthcare one (RC001)');
select is(pg_temp.begin((select n from fx), 'CAX3') ->> 'handoff', 'RC002', 'a client with no plan: RC002');
select is(pg_temp.begin((select c from fx), 'CAX4') ->> 'handoff', 'RC018', 'a plan with no receptionist minutes limit: RC018 (EN514 Q5)');
select is(pg_temp.begin((select d from fx), 'CAX5') ->> 'handoff', 'demo', 'a demo agency never answers a real call');
select is(pg_temp.begin((select b1 from fx), 'CAX10') ->> 'handoff', 'RC002', 'AI through Stripe''s add-on but no receptionist in the plan: RC002');
select is(pg_temp.begin((select b2 from fx), 'CAX11') ->> 'handoff', 'RC002', 'the receptionist add-on with no AI tier: RC002');

insert into ai_usage (client_id, month, cost_microcents, calls) select a, private.usage_month(a), 2000 * 1000000 - 1, 1 from fx;
select is(pg_temp.begin((select a from fx), 'CAX6') ? 'session', true, 'under the $20 AI cap: answered');
update ai_usage set cost_microcents = 2000 * 1000000 where client_id = (select a from fx);
select is(pg_temp.begin((select a from fx), 'CAX7') ->> 'handoff', 'RC006', 'the AI cap reached: RC006');
delete from ai_usage where client_id = (select a from fx);
select pg_temp.used((select a from fx), 299);
select is(pg_temp.begin((select a from fx), 'CAX8') ? 'session', true, 'the last minute of 300 left: answered');
select pg_temp.used((select a from fx), 300);
select is(pg_temp.begin((select a from fx), 'CAX9') ->> 'handoff', 'RC005', 'no minute left: RC005');
select is(pg_temp.minutes((select a from fx)), 300::bigint, '... and the meter is only read');
select pg_temp.used((select a from fx), 0);

update receptionist_settings set status = 'draft' where client_id = (select a from fx);
select is(pg_temp.begin((select a from fx), 'CAY1') ->> 'handoff', 'not_live', 'a draft receptionist does not answer');
update receptionist_settings set status = 'paused', paused_reason = 'owner' where client_id = (select a from fx);
select is(pg_temp.begin((select a from fx), 'CAY2') ->> 'handoff', 'paused', 'nor a paused one');
update receptionist_settings set status = 'live', paused_reason = null where client_id = (select a from fx);
delete from receptionist_settings where client_id = (select n from fx);
insert into client_plans (client_id, plan_key) select n, 'starter' from fx;
select is(pg_temp.begin((select n from fx), 'CAY3') ->> 'handoff', 'not_live', 'nor a client with no receptionist set up');
update phone_numbers set receptionist_mode = 'off' where client_id = (select a from fx);
select is(pg_temp.begin((select a from fx), 'CAY4') ->> 'handoff', 'not_live', 'nor on a number whose receptionist is off');
update phone_numbers set receptionist_mode = 'backup', voice_on = false where client_id = (select a from fx);
select is(pg_temp.begin((select a from fx), 'CAY5') ->> 'handoff', 'not_live', 'nor on a number with calls off');
update phone_numbers set voice_on = true where client_id = (select a from fx);
select is(pg_temp.begin((select a from fx), 'CAY6') ? 'session', true, 'backup mode answers a call nobody took');
select pg_temp.call((select a from fx), 'CAY7');
select public.call_record((select a from fx), '{"provider": "twilio", "provider_call_id": "CAY7", "answered": true}');
select is(public.receptionist_session_begin((select a from fx), (select id from calls where provider_call_id = 'CAY7'), '+13125550111') ->> 'handoff', 'call_over',
  'a call a person answered gets no session');
select pg_temp.call((select a from fx), 'CAY8');
select public.call_record((select a from fx), '{"provider": "twilio", "provider_call_id": "CAY8", "duration_seconds": 12}');
select is(public.receptionist_session_begin((select a from fx), (select id from calls where provider_call_id = 'CAY8'), '+13125550111') ->> 'handoff', 'call_over',
  'nor a call that has ended (`after` begins none for it)');
select throws_ok($$select public.receptionist_session_begin((select c from fx), (select id from calls where provider_call_id = 'CAY8'), null)$$, 'P0002', null,
  'another client''s call is no call');
select throws_ok($$select public.receptionist_session_begin((select a from fx), (select id from calls where provider_call_id = 'CAY8'), '3125550111')$$, '22023', null,
  'a caller''s number is E.164 or withheld (null)');
create temp table zcall as select pg_temp.call((select z from fx), 'CAZ1') as id;
update clients set deleted_at = now(), deleted_from_status = 'active', status = 'archived' where name = 'Z';
select is(public.receptionist_session_begin((select z from fx), (select id from zcall), '+13125550111') ->> 'handoff', 'not_live', 'a client in Deleted does not answer (EN100)');
select is((select count(*) from receptionist_sessions where client_id = (select z from fx)), 0::bigint, '... and nothing is written');

-- blocked callers and the per-caller limit (§9.6: 3 calls or 30 minutes a day, the client's day; withheld numbers share one bucket)
insert into private.blocked_callers (client_id, number_sha256, last4, contact_id) select a, private.phone_hash('+13125550188'), '0188', null from fx;
select is(pg_temp.begin((select a from fx), 'CAL1', '+13125550188') ->> 'handoff', 'RC015', 'a blocked number gets no receptionist (RC015)');
select is(pg_temp.begin((select i from fx), 'CAL2', '+13125550188') ? 'session', true, '... only at the client that blocked it');
select pg_temp.past((select a from fx), 'CAL3', '+13125550177', 1), pg_temp.past((select a from fx), 'CAL4', '+13125550177', 1);
select pg_temp.past((select a from fx), 'CAL5', '+13125550177', 0);
select pg_temp.past((select a from fx), 'CAL6', '+13125550177', 9, (date_trunc('day', now() at time zone 'America/Chicago') at time zone 'America/Chicago') - interval '1 second');
select pg_temp.past((select a from fx), 'CAL7', '+13125550176', 9);
select pg_temp.past((select i from fx), 'CAL8', '+13125550177', 9);
select is(pg_temp.begin((select a from fx), 'CAL9', '+13125550177') ? 'session', true,
  'two answered calls today: a third is answered (a call never answered, yesterday''s, another caller''s and another client''s do not count)');
select pg_temp.past((select a from fx), 'CAL10', '+13125550177', 1, date_trunc('day', now() at time zone 'America/Chicago') at time zone 'America/Chicago');
select is(pg_temp.begin((select a from fx), 'CAL11', '+13125550177') ->> 'handoff', 'caller_limit', 'a fourth call that day takes today''s path');
select pg_temp.past((select a from fx), 'CAL12', '+13125550175', 29);
select is(pg_temp.begin((select a from fx), 'CAL13', '+13125550175') ? 'session', true, '29 minutes today: answered');
select pg_temp.past((select a from fx), 'CAL14', '+13125550175', 1);
select is(pg_temp.begin((select a from fx), 'CAL15', '+13125550175') ->> 'handoff', 'caller_limit', '30 minutes today: today''s path');
select public.receptionist_key_answered((select a from fx), (pg_temp.begin((select a from fx), sid, null) ->> 'session')::uuid) from unnest(array['CAL16', 'CAL17', 'CAL18']) sid;
select is(pg_temp.begin((select a from fx), 'CAL19', null) ->> 'handoff', 'caller_limit', 'withheld numbers share one bucket');
insert into receptionist_sessions (client_id, call_id, kind, caller_sha256, key_sha256, notice_sent_at, minutes_taken)
  select a, pg_temp.call(a, 'CAL21'), 'test_call', private.phone_hash('+13125550174'), sha256('k'::bytea), now(), 30 from fx;
select is(pg_temp.begin((select a from fx), 'CAL20', '+13125550174') ? 'session', true, '... which no numbered caller shares, and a test call counts for nothing');
select is((select array_agg(c.provider_call_id order by c.provider_call_id) from calls c join receptionist_sessions s on s.call_id = c.id
           where c.provider_call_id in ('CAX1', 'CAX2', 'CAX3', 'CAX4', 'CAX5', 'CAX7', 'CAX9', 'CAX10', 'CAX11', 'CAY1', 'CAY2', 'CAY3', 'CAY4', 'CAY5', 'CAY7',
                                        'CAY8', 'CAZ1', 'CAL1', 'CAL11', 'CAL15', 'CAL19')),
  null, 'a hand-off writes no session, whatever its code (RC001, RC002, RC018, demo, RC006, RC005, not_live, paused, call_over, RC015, caller_limit; fix m7)');
create temp table again as select pg_temp.begin((select a from fx), 'CAG1') as r;
select is(public.receptionist_session_begin((select a from fx), (select id from calls where provider_call_id = 'CAG1'), '+13125550111'), '{"handoff": "call_over"}'::jsonb,
  'a second start for the same call is a hand-off, never a unique-key error (fix m5)');
select is((select count(*) from receptionist_sessions where call_id = (select id from calls where provider_call_id = 'CAG1')), 1::bigint, '... and the call keeps its one session');

-- ---------------------------------------------------------------- the socket claim (§7.7) and the answered mark (Nm1)

select pg_temp.used((select a from fx), 0);
create temp table s1 as select pg_temp.begin((select a from fx), 'CAS1', '+13125550111', (select k from fx)) as r;
create function pg_temp.claim(p_client bigint, p_begun jsonb, p_key text, p_sid text, p_acct text) returns int language sql as $$
  select public.receptionist_socket_claim(p_client, (p_begun ->> 'session')::uuid, p_key, p_sid, p_acct);
$$;
grant select on s1 to service_role;
grant execute on function pg_temp.claim(bigint, jsonb, text, text, text) to service_role;
select is(pg_temp.claim((select a from fx), r, case when left(r ->> 'key', 1) = 'f' then 'e' else 'f' end || substr(r ->> 'key', 2), 'CAS1', (select acct from fx)), null, 'a wrong key opens no socket') from s1;
select is(pg_temp.claim((select a from fx), r, r ->> 'key', 'CAB1', (select acct from fx)), null, 'nor another call''s CallSid') from s1;
select is(pg_temp.claim((select a from fx), r, r ->> 'key', 'CAS1', 'AC' || md5('x')), null, 'nor another Twilio account') from s1;
select is(pg_temp.claim((select c from fx), r, r ->> 'key', 'CAS1', (select acct from fx)), null, 'nor another client''s session') from s1;
select is((select coalesce(answered::text, 'null') from calls where provider_call_id = 'CAS1') || pg_temp.minutes((select a from fx)), 'null0',
  'a refused claim marks nothing and takes no minute');
set local role service_role;
select is(pg_temp.claim((select a from fx), r, r ->> 'key', 'CAS1', (select acct from fx)), 0, 'the right key, call and account open the socket at generation 0') from s1;
reset role;
select is((select answered::text || handled_by from calls where provider_call_id = 'CAS1'), 'truereceptionist', 'the first claim marks the call answered by the receptionist');
select is(pg_temp.minutes((select a from fx)) || '/' || (select (pg_temp.row(r)).minutes_taken from s1), '1/1', '... and takes the first minute');
select is((select ((p).key_used_at is not null and (p).socket_open_at is not null)::text from (select pg_temp.row(r) as p from s1) x), 'true', 'the key is spent and the socket held');
select is(pg_temp.claim((select a from fx), r, r ->> 'key', 'CAS1', (select acct from fx)), null, 'a replayed upgrade opens no second socket') from s1;
create temp table s2 as select pg_temp.begin((select a from fx), 'CAS2', '+13125550111', (select k from fx)) as r;
select pg_temp.ended((select a from fx), 'CAS2');
select is((select count(*) from private.automation_events where kind = 'call.missed' and external_id = 'call:CAS2'), 1::bigint,
  'a caller who hangs up during the notice (never claimed) is a missed call (Nm1)');
update receptionist_sessions set ended_at = now() where id = (select (r ->> 'session')::uuid from s2);
select is(pg_temp.claim((select a from fx), r, r ->> 'key', 'CAS2', (select acct from fx)), null, 'an ended session opens no socket') from s2;
create temp table s3 as select pg_temp.begin((select a from fx), 'CAS3', '+13125550111', (select k from fx)) as r;
select pg_temp.used((select a from fx), 300);
select is(pg_temp.claim((select a from fx), r, r ->> 'key', 'CAS3', (select acct from fx)), null, 'the minutes ran out between begin and the claim: no socket') from s3;
select is((select coalesce(answered::text, 'null') from calls where provider_call_id = 'CAS3') || (select (pg_temp.row(r)).minutes_taken from s3) || pg_temp.minutes((select a from fx)),
  'null0300', '... the call stays unanswered and nothing is taken');
select is((select ((p).key_used_at is null and (p).socket_open_at is null)::text from (select pg_temp.row(r) as p from s3) x), 'true',
  '... and the key stays unspent, the lock clear (fix m7)');
select pg_temp.used((select a from fx), 1);

-- ---------------------------------------------------------------- the key rotation and the generation (NI1)

create function pg_temp.rotate(p_client bigint, p_begun jsonb) returns text language sql as $$
  select public.receptionist_key_rotate(p_client, (p_begun ->> 'session')::uuid);
$$;
create temp table k1 as select pg_temp.rotate((select a from fx), r) as k from s1;
select is((select k ~ '^[0-9a-f]{64}$' and k <> (select r ->> 'key' from s1) from k1), true, 'relay''s rotation mints a new key while the lock is still set');
select is((select array[(p).socket_gen::text, ((p).socket_open_at is null)::text, ((p).key_used_at is null)::text, ((p).key_sha256 = sha256(convert_to((select k from k1), 'UTF8')))::text]
           from (select pg_temp.row(r) as p from s1) x),
  array['1', 'true', 'true', 'true'], '... clears the lock, bumps the generation and keeps only the new key''s hash');
select is(pg_temp.claim((select a from fx), r, r ->> 'key', 'CAS1', (select acct from fx)), null, 'the old key is dead') from s1;
select is(pg_temp.claim((select a from fx), r, (select k from k1), 'CAS1', (select acct from fx)), 1, 'the new key reconnects at generation 1') from s1;
select is(pg_temp.minutes((select a from fx)) || '/' || (select (pg_temp.row(r)).minutes_taken from s1), '1/1', 'a reconnect takes no first minute again');
select is(public.receptionist_socket_close((select a from fx), (r ->> 'session')::uuid, 0), false, 'the cut-off socket (generation 0) cannot release the new one''s lock') from s1;
select is((select (pg_temp.row(r)).socket_open_at is not null from s1), true, '... the lock stays');
select is(public.receptionist_socket_close((select c from fx), (r ->> 'session')::uuid, 1), false, 'nor can another client') from s1;
select is(public.receptionist_socket_close((select a from fx), (r ->> 'session')::uuid, 1), true, 'the current socket releases it on close') from s1;
select is((select (pg_temp.row(r)).socket_open_at is null from s1), true, '... the lock is clear');
select is(pg_temp.claim((select a from fx), r, (select k from k1), 'CAS1', (select acct from fx)), null, 'a spent key stays spent after the close') from s1;
select is(pg_temp.rotate((select c from fx), r), null, 'another client cannot rotate the key') from s1;
select is(pg_temp.rotate((select a from fx), r), null, 'an ended session gets no new key') from s2;
update receptionist_sessions set notice_sent_at = null where id = (select (r ->> 'session')::uuid from s3);
select is(pg_temp.rotate((select a from fx), r), null, 'nor one whose notice was never sent (NC1)') from s3;
select is(public.receptionist_socket_claim((select a from fx), (r ->> 'session')::uuid, r ->> 'key', 'CAS3', (select acct from fx)), null,
  '... and such a session opens no socket') from s3;
select is(public.receptionist_key_answered((select a from fx), (r ->> 'session')::uuid), false, '... nor is marked by a key') from s3;

-- ---------------------------------------------------------------- the key step's answered mark (Nm1: a key before any claim)

create temp table s4 as select pg_temp.begin((select a from fx), 'CAK1', '+13125550111', (select k from fx)) as r;
select is(public.receptionist_key_answered((select c from fx), (r ->> 'session')::uuid), false, 'another client cannot mark it') from s4;
select is(public.receptionist_key_answered((select a from fx), (r ->> 'session')::uuid), true, 'a key pressed before the socket marks the call') from s4;
select is((select answered::text || handled_by from calls where provider_call_id = 'CAK1') || pg_temp.minutes((select a from fx)), 'truereceptionist2',
  '... answered by the receptionist, its first minute taken');
select is(public.receptionist_key_answered((select a from fx), (r ->> 'session')::uuid), true, 'a second key marks nothing new') from s4;
select is(pg_temp.claim((select a from fx), r, r ->> 'key', 'CAK1', (select acct from fx)), 0, 'the socket opens after the key step') from s4;
select is(pg_temp.minutes((select a from fx)) || '/' || (select (pg_temp.row(r)).minutes_taken from s4), '2/1', '... and takes no second first minute');
create temp table s5 as select pg_temp.begin((select a from fx), 'CAK2', '+13125550111', (select k from fx)) as r;
select pg_temp.used((select a from fx), 300);
select is(public.receptionist_key_answered((select a from fx), (r ->> 'session')::uuid), false, 'no minute left at the key step: not marked') from s5;
select is((select coalesce(answered::text, 'null') from calls where provider_call_id = 'CAK2'), 'null', '... the call stays unanswered');
select pg_temp.used((select a from fx), 2);
select is(public.receptionist_key_answered((select a from fx), (r ->> 'session')::uuid), false, 'an ended session is not marked') from s2;
select is(pg_temp.minutes((select a from fx)), 2::bigint, '... and takes nothing');

-- Twilio's end of a call the receptionist answered (after its reconnect above)
select pg_temp.ended((select a from fx), 'CAS1');
select is((select answered from calls where provider_call_id = 'CAS1'), true, 'Twilio''s end of the call keeps it answered');
select is((select count(*) from private.automation_events where kind = 'call.missed' and external_id = 'call:CAS1'), 0::bigint, '... and it is no missed call');

-- fix m3: the hang-up recorded first (status set the call's length) wins over a late claim or key: the call stays a missed one
create temp table s6 as select pg_temp.begin((select a from fx), 'CAH1', '+13125550111', (select k from fx)) as r;
create temp table s7 as select pg_temp.begin((select a from fx), 'CAH2', '+13125550111', (select k from fx)) as r;
select pg_temp.ended((select a from fx), 'CAH1'), pg_temp.ended((select a from fx), 'CAH2');
select is(pg_temp.claim((select a from fx), r, r ->> 'key', 'CAH1', (select acct from fx)), null, 'a claim after the recorded hang-up opens no socket (fix m3)') from s6;
select is(public.receptionist_key_answered((select a from fx), (r ->> 'session')::uuid), false, 'a key after the recorded hang-up marks nothing (fix m3)') from s7;
select is((select string_agg(coalesce(answered::text, 'null') || coalesce(handled_by, '-'), ',' order by provider_call_id) from calls where provider_call_id in ('CAH1', 'CAH2'))
          || '/' || pg_temp.minutes((select a from fx)) || '/' || (select ((pg_temp.row(r)).key_used_at is null)::text from s6),
  'false-,false-/2/true', '... both calls stay missed, no minute is taken and the key stays unspent');
select is((select count(*) from private.automation_events where kind = 'call.missed' and external_id in ('call:CAH1', 'call:CAH2')), 2::bigint, '... and each is a missed call');

-- fix m2: a test call (§11.3) opens its socket but takes no plan minute and marks no call
insert into receptionist_sessions (client_id, call_id, kind, caller_sha256, key_sha256, notice_sent_at)
  select a, pg_temp.call(a, 'CAT1'), 'test_call', private.phone_hash('+13125550111'), sha256(convert_to(repeat('t', 64), 'UTF8')), now() from fx;
select is(public.receptionist_socket_claim((select a from fx), (select id from receptionist_sessions where call_id = (select id from calls where provider_call_id = 'CAT1')),
                                           repeat('t', 64), 'CAT1', (select acct from fx)), 0, 'a test call''s socket opens (fix m2)');
select is((select coalesce(answered::text, 'null') || coalesce(handled_by, '-') from calls where provider_call_id = 'CAT1') || '/' || pg_temp.minutes((select a from fx))
          || '/' || (select minutes_taken from receptionist_sessions where call_id = (select id from calls where provider_call_id = 'CAT1')),
  'null-/2/0', '... with no plan minute taken and its call not marked (fix m2)');

select * from finish();
rollback;
