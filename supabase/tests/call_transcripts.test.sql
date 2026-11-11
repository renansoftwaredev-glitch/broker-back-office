begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(46);

-- Self-contained (as calls.test.sql): every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task R4b-3: a call's transcript and AI summary (public.call_transcripts). Members of the call's client read it, as they read the call;
-- only the service role writes it; it goes with its call (the 13-month trim, a deleted client's purge).
-- Fixtures (superuser; rolled back at the end), clients back-dated one day (EF10):
-- agency 1: owner m (client A, a funding client F too), staff s assigned to A, staff s2 assigned to nothing; agency 2: owner m2 (client C).
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'owner@a.example'), ('22222222-2222-2222-2222-222222222222', 'owner@c.example'),
  ('44444444-4444-4444-4444-444444444444', 'staff@a.example'), ('55555555-5555-5555-5555-555555555555', 'other@a.example');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-1', '55555555-5555-5555-5555-555555555555', 'staff'), ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r)
    on v.n = a.name;
insert into clients (agency_id, name, created_at)
  select a.id, v.c, now() - interval '1 day' from agencies a join (values ('agency-1', 'A'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c where c.name = 'A';
insert into calls (client_id, provider, provider_call_id, direction, answered, recording_ref, created_at)
  select c.id, 'twilio', 'CA' || md5(v.k), 'in', true, 'RE' || md5(v.k), v.at from clients c
  join (values ('A', 'a1', now()), ('A', 'a2', now()), ('A', 'old', now() - interval '14 months'), ('C', 'c1', now()), ('C', 'c2', now())) v (cn, k, at) on v.cn = c.name;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'C') as c,
       (select id from calls where provider_call_id = 'CA' || md5('a1')) as a1, (select id from calls where provider_call_id = 'CA' || md5('a2')) as a2,
       (select id from calls where provider_call_id = 'CA' || md5('old')) as old, (select id from calls where provider_call_id = 'CA' || md5('c1')) as c1, (select id from calls where provider_call_id = 'CA' || md5('c2')) as c2,
       '11111111-1111-1111-1111-111111111111'::uuid as m, '22222222-2222-2222-2222-222222222222'::uuid as m2,
       '44444444-4444-4444-4444-444444444444'::uuid as s, '55555555-5555-5555-5555-555555555555'::uuid as s2;
grant select on fx to authenticated, service_role, anon;

create function pg_temp.as_user(p_user uuid, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true);
$$;
grant execute on function pg_temp.as_user(uuid, text) to authenticated;
-- how many transcripts `p_user` reads
create function pg_temp.seen(p_user uuid, p_aal text default 'aal2') returns bigint language plpgsql as $$
declare v bigint;
begin
  perform pg_temp.as_user(p_user, p_aal);
  set local role authenticated;
  select count(*) into v from public.call_transcripts;
  reset role;
  return v;
end;
$$;
grant execute on function pg_temp.seen(uuid, text) to authenticated;

-- the service role writes them: a finished one with a summary on A, one still transcribing on A, the old call's on A, one on C
set local role service_role;
insert into call_transcripts (call_id, client_id, source_ref, transcript_sid, status, body, summary)
  select a1, a, 'RE' || md5('a1'), 'GT' || md5('a1'), 'done', E'Contact: Hi, the AC blows warm air.\nTeam: We can come Thursday.',
         E'The AC blows warm air.\nA visit on Thursday.\nText the booking.' from fx;
insert into call_transcripts (call_id, client_id, source_ref, transcript_sid) select a2, a, 'RE' || md5('a2'), 'GT' || md5('a2') from fx;
insert into call_transcripts (call_id, client_id, source_ref, status, body, summary_skip) select old, a, 'RE' || md5('old'), 'done', 'Contact: Hello.', 'AI_PACK_EXCLUDED' from fx;
insert into call_transcripts (call_id, client_id, source_ref, status, failure) select c1, c, 'RE' || md5('c1'), 'failed', 'TWILIO_20404' from fx;
reset role;

-- ---------------------------------------------------------------- the table

select has_table('public', 'call_transcripts', 'call_transcripts exists');
select is((select relrowsecurity from pg_class where oid = 'public.call_transcripts'::regclass), true, 'row-level security is on');
select is((select status from call_transcripts where call_id = (select a2 from fx)), 'requested', 'a new transcript is requested until its callback');

-- ---------------------------------------------------------------- who reads them (as the calls)

select is(pg_temp.seen((select m from fx)), 3::bigint, 'the owner reads the three on A');
select is(pg_temp.seen((select s from fx)), 3::bigint, 'staff assigned to A read them (calls are not money: no grant needed)');
select is(pg_temp.seen((select s2 from fx)), 0::bigint, 'staff assigned to nothing read none');
select is(pg_temp.seen((select m2 from fx)), 1::bigint, 'the other agency''s owner reads only C''s');
select is(pg_temp.seen((select m from fx), 'aal1'), 0::bigint, 'before MFA: none');
set local role anon;
select throws_ok('select count(*) from public.call_transcripts', '42501', null, 'anon cannot read them');
reset role;

-- ---------------------------------------------------------------- only the service role writes

select pg_temp.as_user((select m from fx));
set local role authenticated;
select throws_ok($$insert into call_transcripts (call_id, client_id, source_ref) select a2, a, 'RE' || md5('x') from fx$$, '42501', null, 'members cannot add one');
select throws_ok($$update call_transcripts set summary = 'x' where call_id = (select a1 from fx)$$, '42501', null, 'members cannot change one');
select throws_ok($$delete from call_transcripts where call_id = (select a1 from fx)$$, '42501', null, 'members cannot delete one');
reset role;

-- ---------------------------------------------------------------- the rules a row keeps

select throws_ok($$insert into call_transcripts (call_id, client_id, source_ref) select a1, a, 'RE' || md5('a1') from fx$$, '23505', null,
  'one transcript per call (a repeated recording callback adds none)');
select throws_ok($$insert into call_transcripts (call_id, client_id, source_ref) select c2, a, 'RE' || md5('z') from fx$$, '23503', null,
  'the call must be the same client''s');
select throws_ok($$update call_transcripts set transcript_sid = 'GT' || md5('a1') where call_id = (select c1 from fx)$$, '23505', null,
  'a transcript id names one call only');
select throws_ok($$update call_transcripts set source_ref = 'RE123' where call_id = (select a2 from fx)$$, '23514', null, 'the recording id is Twilio''s RE id');
select throws_ok($$update call_transcripts set transcript_sid = 'GT' where call_id = (select a2 from fx)$$, '23514', null, 'the transcript id is Twilio''s GT id');
select throws_ok($$update call_transcripts set status = 'lost' where call_id = (select a2 from fx)$$, '23514', null, 'status is requested, done or failed');
select throws_ok($$update call_transcripts set body = 'Contact: hi' where call_id = (select a2 from fx)$$, '23514', null, 'no text before it is done');
select throws_ok($$update call_transcripts set summary = E'a\nb\nc' where call_id = (select a2 from fx)$$, '23514', null, 'no summary before it is done');
select throws_ok($$update call_transcripts set summary = E'only\ntwo' where call_id = (select a1 from fx)$$, '23514', null, 'a summary is three lines');
select throws_ok($$update call_transcripts set summary_skip = 'AI_CAP_REACHED' where call_id = (select a1 from fx)$$, '23514', null,
  'a summary and a reason for none never together');
select throws_ok($$update call_transcripts set summary_skip = 'no summary' where call_id = (select old from fx)$$, '23514', null, 'the reason is a code, never words');
select throws_ok($$update call_transcripts set failure = 'TWILIO_1' where call_id = (select a1 from fx)$$, '23514', null, 'a failure only on a failed one');
select throws_ok($$update call_transcripts set body = repeat('x', 60001) where call_id = (select a1 from fx)$$, '23514', null, 'the text has a ceiling');
select lives_ok($$update call_transcripts set body = '' where call_id = (select old from fx)$$, 'a recording where nobody spoke has empty text');

-- ---------------------------------------------------------------- grants

select ok(has_table_privilege('authenticated', 'public.call_transcripts', 'select'), 'authenticated: select');
select ok(not has_table_privilege('authenticated', 'public.call_transcripts', 'insert,update,delete'), 'authenticated: nothing else');
select ok(not has_table_privilege('anon', 'public.call_transcripts', 'select,insert,update,delete'), 'anon: nothing');
select ok(has_table_privilege('service_role', 'public.call_transcripts', 'select,insert,update,delete'), 'service role: all four');

-- ---------------------------------------------------------------- retention: with the call

select private.calls_trim();
select is((select count(*) from call_transcripts where call_id = (select old from fx)), 0::bigint, 'the 13-month trim takes the transcript with its call');
select is((select count(*) from call_transcripts where call_id = (select a1 from fx)), 1::bigint, 'a newer call keeps its transcript');
delete from calls where id = (select a2 from fx);
select is((select count(*) from call_transcripts where call_id = (select a2 from fx)), 0::bigint, 'a call removed takes its transcript');
update clients set deleted_at = now() - interval '31 days' where id = (select c from fx);
select is((select code from private.purge_deleted_clients() where client_id = (select c from fx)), 'PURGED', 'the purge removes the deleted client');
select is((select count(*) from call_transcripts where client_id = (select c from fx)), 0::bigint, 'and its calls'' transcripts with it');
select is((select count(*) from call_transcripts where client_id = (select a from fx)), 1::bigint, 'another client''s stay');

-- ---------------------------------------------------------------- fix round 1, EN325/EN326: each number's transcript switch

insert into packs (key, version, name, archetype, definition) values ('r4b3-med', 1, 'R4b-3 med', 'visit', '{"compliance_flags": ["hipaa"], "extensions": {}}');
-- Med stands for a client once the healthcare cell exists: the guard that keeps hipaa packs off clients (BA006) is off for this insert only.
alter table clients disable trigger refuse_healthcare_pack;
insert into clients (agency_id, name, pack_key, pack_version, created_at) select id, 'Med', 'r4b3-med', 1, now() - interval '1 day' from agencies where name = 'agency-1';
alter table clients enable trigger refuse_healthcare_pack;
insert into phone_numbers (client_id, provider, e164, provider_ref) select id, 'twilio', '+13125550401', 'PN' || md5('a401') from clients where name = 'A';
insert into phone_numbers (client_id, provider, e164, provider_ref) select id, 'twilio', '+13125550402', 'PN' || md5('m402') from clients where name = 'Med';
select is((select transcribe_calls from phone_numbers where e164 = '+13125550401'), true, 'a number writes out its recordings by default (EN325)');
select is((select transcribe_calls from phone_numbers where e164 = '+13125550402'), false, 'a hipaa client''s number does not, until the owner turns it on (EN326)');
select public.number_calls_set((select id from clients where name = 'Med'), (select id from phone_numbers where e164 = '+13125550402'), false, '{}', 20, null, null,
                               '11111111-1111-1111-1111-111111111111', null, null, true);
select is((select transcribe_calls from phone_numbers where e164 = '+13125550402'), true, 'the owner turns it on for a hipaa client''s number');
select is((select attnotnull from pg_attribute where attrelid = 'public.phone_numbers'::regclass and attname = 'transcribe_calls'), true, 'the switch is never empty');
select public.number_calls_set((select id from clients where name = 'A'), (select id from phone_numbers where e164 = '+13125550401'), false, '{}', 20, null, null,
                               '11111111-1111-1111-1111-111111111111', null, null, false);
select is((select transcribe_calls from phone_numbers where e164 = '+13125550401'), false, 'number_calls_set turns it off');
select public.number_calls_set((select id from clients where name = 'A'), (select id from phone_numbers where e164 = '+13125550401'), false, '{}', 20, null, null,
                               '11111111-1111-1111-1111-111111111111');
select is((select transcribe_calls from phone_numbers where e164 = '+13125550401'), false, 'left out, it stays as it was');
select ok(not has_function_privilege('authenticated', 'public.number_calls_set(bigint, bigint, boolean, text[], int, text, jsonb, uuid, boolean, text, boolean)', 'execute')
          and has_function_privilege('service_role', 'public.number_calls_set(bigint, bigint, boolean, text[], int, text, jsonb, uuid, boolean, text, boolean)', 'execute'),
  'number_calls_set: the service role only');
select is((select count(*) from pg_proc where proname = 'number_calls_set'), 1::bigint, 'no overload is left');
select ok(not has_function_privilege('authenticated', 'private.pack_hipaa(bigint)', 'execute') and not has_function_privilege('service_role', 'private.pack_hipaa(bigint)', 'execute'),
  'pack_hipaa is for the database itself');
select is((select prosecdef from pg_proc where oid = 'private.phone_numbers_transcribe_default()'::regprocedure), true, 'the default is set by a definer trigger (it reads the pack)');

select * from finish();
rollback;
