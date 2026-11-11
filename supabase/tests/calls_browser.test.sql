begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(53);

-- Self-contained (as calls_outbound.test.sql): every agency deleted inside this file's transaction, put back by the rollback.
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Task R4b-2: calls in the browser. call_start's way (phone or browser), the inbound Dial's member list (call_browser_members), the
-- per-client calling key and app's one-at-a-time lease (call_voice_claim, call_voice_store) and Disconnect dropping their Vault secret.
-- Fixtures (superuser; rolled back at the end):
-- agency 1: owner m (browser), admin ad (both, no cell), staff s assigned to A (browser), staff s2 assigned to nothing (browser), staff s3
-- assigned to A (phone, a cell); clients A (number n, Ann) and B. Agency 2 (demo): owner m2 (browser), client C (Cy).
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'owner@a.example'), ('22222222-2222-2222-2222-222222222222', 'owner@c.example'),
  ('33333333-3333-3333-3333-333333333333', 'admin@a.example'), ('44444444-4444-4444-4444-444444444444', 'staff@a.example'),
  ('55555555-5555-5555-5555-555555555555', 'other@a.example'), ('66666666-6666-6666-6666-666666666666', 'phone@a.example');
insert into agencies (name, is_demo) values ('agency-1', false), ('agency-2', true);
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '33333333-3333-3333-3333-333333333333', 'admin'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'), ('agency-1', '55555555-5555-5555-5555-555555555555', 'staff'),
               ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'), ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r)
    on v.n = a.name;
insert into clients (agency_id, name, created_at)
  select a.id, v.c, now() - interval '1 day' from agencies a join (values ('agency-1', 'A'), ('agency-1', 'B'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c
  cross join (values ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666')) v (u) where c.name = 'A';
insert into contacts (client_id, first_name, phone, timezone)
  select c.id, v.f, v.p, null from clients c join (values ('A', 'Ann', '+13125550111'), ('C', 'Cy', '+13125550113')) v (cn, f, p) on v.cn = c.name;
-- Ann and Cy live where it is afternoon now, so no quiet-hours question is asked (one of these ten zones always qualifies)
update contacts set timezone = (select z from unnest(array['Pacific/Honolulu', 'America/Los_Angeles', 'America/Chicago', 'America/Sao_Paulo', 'Europe/London',
                                                            'Europe/Moscow', 'Asia/Kolkata', 'Asia/Shanghai', 'Australia/Sydney', 'Pacific/Auckland']) z
                                where extract(hour from now() at time zone z) between 12 and 17 limit 1);
insert into phone_numbers (client_id, provider, e164, provider_ref) select id, 'twilio', '+1312555' || lpad((id % 10000)::text, 4, '0'), 'PN' || md5(id::text) from clients;
insert into user_call_settings (user_id, mode, cell_e164) values
  ('11111111-1111-1111-1111-111111111111', 'browser', null), ('33333333-3333-3333-3333-333333333333', 'both', null),
  ('44444444-4444-4444-4444-444444444444', 'browser', null), ('55555555-5555-5555-5555-555555555555', 'browser', null),
  ('66666666-6666-6666-6666-666666666666', 'phone', '+13125550193'), ('22222222-2222-2222-2222-222222222222', 'browser', null);

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'B') as b, (select id from clients where name = 'C') as c,
       (select id from contacts where first_name = 'Ann') as k, (select id from contacts where first_name = 'Cy') as cy,
       (select n.id from phone_numbers n join clients c on c.id = n.client_id where c.name = 'A') as n,
       (select n.id from phone_numbers n join clients c on c.id = n.client_id where c.name = 'C') as nc,
       '11111111-1111-1111-1111-111111111111'::uuid as m, '22222222-2222-2222-2222-222222222222'::uuid as m2,
       '33333333-3333-3333-3333-333333333333'::uuid as ad, '44444444-4444-4444-4444-444444444444'::uuid as s,
       '55555555-5555-5555-5555-555555555555'::uuid as s2, '66666666-6666-6666-6666-666666666666'::uuid as s3,
       repeat('cd', 32) as key;
grant select on fx to authenticated, service_role;

create function pg_temp.as_user(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', 'aal2')::text, true);
$$;
grant execute on function pg_temp.as_user(uuid) to authenticated;
-- call_start as `p_user` for contact p_contact of p_client, from its number, the given way
create function pg_temp.start(p_user uuid, p_way text, p_client bigint default null, p_contact bigint default null, p_number bigint default null) returns jsonb
language plpgsql as $$
begin
  perform pg_temp.as_user(p_user);
  set local role authenticated;
  return public.call_start(coalesce(p_client, (select a from fx)), coalesce(p_contact, (select k from fx)), coalesce(p_number, (select n from fx)),
                           (select key from fx), false, p_way);
end;
$$;
grant execute on function pg_temp.start(uuid, text, bigint, bigint, bigint) to authenticated;
-- a call finished, so the person's next one is not CL008's second ringing call
create function pg_temp.finish(p_call jsonb) returns void language sql as $$
  update public.calls set status = 'ended' where id = (p_call ->> 'call_id')::bigint;
$$;

-- ---------------------------------------------------------------- call_start's way

select is(pg_temp.start((select s from fx), 'browser') - 'call_id', '{"demo": false}'::jsonb,
  'browser: a person in Browser mode with no cell starts a call, and no cell comes back');
reset role;
select is((select jsonb_build_object('way', way, 'status', status, 'key', out_key_sha256 = (select key from fx), 'placed_by', placed_by = (select s from fx), 'dir', direction)
           from calls where contact_id = (select k from fx) order by id desc limit 1),
  '{"way": "browser", "status": "ringing_agent", "key": true, "placed_by": true, "dir": "out"}'::jsonb,
  'the call is a call out the browser makes: ringing, with the key''s hash, by them');
select throws_ok($$select pg_temp.start((select s from fx), 'browser')$$, 'CL008', null, 'one ringing call per person, the browser''s too');
reset role;
select pg_temp.finish(jsonb_build_object('call_id', (select max(id) from calls)));
select throws_ok($$select pg_temp.start((select s3 from fx), 'browser')$$, 'CL009', null, 'My phone only: no call in the browser (CL009)');
reset role;
select is(pg_temp.start((select s3 from fx), 'phone') ->> 'cell', '+13125550193', 'and My phone rings their cell, as before');
reset role;
select is((select way from calls order by id desc limit 1), 'phone', 'a call by phone says so');
select is(pg_temp.start((select ad from fx), 'browser') ->> 'demo', 'false', 'Both with no cell: the browser works');
reset role;
select pg_temp.finish(jsonb_build_object('call_id', (select max(id) from calls)));
select throws_ok($$select pg_temp.start((select ad from fx), 'phone')$$, 'CL002', null, 'Both with no cell: My phone needs the cell (CL002)');
reset role;
select throws_ok($$select pg_temp.start((select m from fx), 'pager')$$, '22023', null, 'a way that is neither: refused');
reset role;
select is(pg_temp.start((select m2 from fx), 'browser', (select c from fx), (select cy from fx), (select nc from fx)) ->> 'demo', 'true',
  'a demo agency''s browser call is a demo call (EN283)');
reset role;
select is((select status || '/' || way || '/' || (out_key_sha256 is null)::text from calls where contact_id = (select cy from fx)), 'demo/browser/true',
  'recorded as a demo, with no key');
select throws_ok($$select pg_temp.start((select s2 from fx), 'browser')$$, 'CL001', null, 'unassigned staff reach no contact, by browser either');
reset role;

-- ---------------------------------------------------------------- the inbound Dial's members

select is((select array_agg(u order by u) from public.call_browser_members((select a from fx)) u),
  array['11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333', '44444444-4444-4444-4444-444444444444']::uuid[],
  'client A rings its owner, its admin and its assigned staff in Browser or Both; never unassigned staff or My phone only');
select is((select array_agg(u order by u) from public.call_browser_members((select b from fx)) u),
  array['11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333']::uuid[], 'client B: staff assigned elsewhere are not rung');
select is((select array_agg(u) from public.call_browser_members((select c from fx)) u), array['22222222-2222-2222-2222-222222222222']::uuid[],
  'another agency''s client rings its own people only');
-- EN316: assigned people first, then the others, each by most recently active (last sign-in), so a busy agency's owners never crowd
-- out the client's own staff
update auth.users set last_sign_in_at = now() - interval '1 minute' where id = (select m from fx);
update auth.users set last_sign_in_at = now() - interval '1 hour' where id = (select s from fx);
select is((select array_agg(u) from public.call_browser_members((select a from fx)) u),
  array['44444444-4444-4444-4444-444444444444', '11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333']::uuid[],
  'EN316: the assigned staff first, then the owner (signed in a minute ago), then the admin (never signed in)');
insert into auth.users (id, email, last_sign_in_at)
  select ('00000000-0000-0000-0000-0000000000' || lpad(i::text, 2, '0'))::uuid, 'many' || i || '@a.example', now() - i * interval '1 day' from generate_series(10, 21) i;
insert into agency_members (agency_id, user_id, role) select (select agency_id from clients where name = 'A'), id, 'staff' from auth.users where email like 'many%';
insert into client_assignments (agency_id, client_id, user_id) select (select agency_id from clients where name = 'A'), (select a from fx), id from auth.users where email like 'many%';
insert into user_call_settings (user_id, mode) select id, 'browser' from auth.users where email like 'many%';
select is((select count(*) from public.call_browser_members((select a from fx))), 10::bigint, 'at most 10 [A] people are rung');
select is((select array_agg(u) from public.call_browser_members((select a from fx)) u),
  array['44444444-4444-4444-4444-444444444444'::uuid] || array(select ('00000000-0000-0000-0000-0000000000' || i)::uuid from generate_series(10, 18) i),
  'EN316: thirteen assigned people fill the ten before any owner or admin, the most recently active first');
update clients set deleted_at = now() where name = 'B';
select is((select count(*) from public.call_browser_members((select b from fx))), 0::bigint, 'a client in Deleted rings nobody');
update clients set deleted_at = null where name = 'B';
select pg_temp.as_user((select m from fx));
set local role authenticated;
select throws_ok($$select public.call_browser_members((select a from fx))$$, '42501', null, 'members cannot read the list (service role only)');
reset role;

-- ---------------------------------------------------------------- the calling key and app: one at a time per client

insert into connections (client_id, provider, status, vault_secret_name) select a, 'twilio', 'connected', 'conn_twilio_' || a from fx;
set local role service_role;
select is(public.call_voice_claim((select a from fx), '00000000-0000-0000-0000-00000000000a'), 'mine', 'the first request takes the client''s lease');
select is(public.call_voice_claim((select a from fx), '00000000-0000-0000-0000-00000000000b'), 'busy', 'a second request waits while it runs');
select is(public.call_voice_claim((select a from fx), '00000000-0000-0000-0000-00000000000a'), 'mine', 'the holder may ask again');
select is(public.call_voice_store((select a from fx), '00000000-0000-0000-0000-00000000000b', '{"api_key_sid": "SKb"}'), false,
  'only the lease holder stores');
select is(public.call_voice_store((select a from fx), '00000000-0000-0000-0000-00000000000a',
                                  '{"api_key_sid": "SK1", "api_key_secret": "s1", "app_sid": "AP1"}'), true, 'the holder stores the key and app');
select is(public.connection_secret_read((select a from fx), 'conn_twilio_voice_' || (select a from fx)) :: jsonb ->> 'app_sid', 'AP1',
  'in Vault, as conn_twilio_voice_<client>');
select is(public.call_voice_claim((select a from fx), '00000000-0000-0000-0000-00000000000b'), 'ready', 'then the waiting request reads it');
reset role;
select is((select count(*) from private.voice_leases), 0::bigint, 'and the lease is let go');
set local role service_role;
select is(public.call_voice_claim((select a from fx), '00000000-0000-0000-0000-00000000000b', 'SKother'), 'ready',
  'a request that found another key gone leaves this one');
select is(public.call_voice_claim((select a from fx), '00000000-0000-0000-0000-00000000000b', 'SK1'), 'mine',
  'one that found this key gone drops it and makes the next');
select is(public.connection_secret_read((select a from fx), 'conn_twilio_voice_' || (select a from fx)), null, 'the gone key is out of Vault');
reset role;
update private.voice_leases set until = now() - interval '1 second';
set local role service_role;
select is(public.call_voice_claim((select a from fx), '00000000-0000-0000-0000-00000000000c'), 'mine', 'a lease past its 60 s [A] is taken over');
select is(public.call_voice_store((select a from fx), '00000000-0000-0000-0000-00000000000f', null), false, 'N-4: a non-holder cannot let the lease go');
select is(public.call_voice_claim((select a from fx), '00000000-0000-0000-0000-00000000000f'), 'busy', 'so it still runs');
select is(public.call_voice_store((select a from fx), '00000000-0000-0000-0000-00000000000c', null), false,
  'N-4: a holder whose making failed lets its lease go (no secret)');
select is(public.call_voice_claim((select a from fx), '00000000-0000-0000-0000-00000000000f'), 'mine', 'and the next request makes them at once');
select is(public.call_voice_claim((select a from fx), '00000000-0000-0000-0000-00000000000c'), 'busy', 'while the failed one waits like any other');
reset role;
update private.voice_leases set lease = '00000000-0000-0000-0000-00000000000c' where client_id = (select a from fx);
set local role service_role;
select is(public.call_voice_claim((select b from fx), '00000000-0000-0000-0000-00000000000e'), 'mine', 'client B''s lease is its own');
select is(public.call_voice_store((select b from fx), '00000000-0000-0000-0000-00000000000e', '{"api_key_sid": "SK2"}'), false,
  'but nothing is stored for a client with no Twilio connection');
reset role;
select pg_temp.as_user((select m from fx));
set local role authenticated;
select throws_ok($$select public.call_voice_claim((select a from fx), gen_random_uuid())$$, '42501', null, 'members cannot take the lease');
select throws_ok($$select public.call_voice_store((select a from fx), gen_random_uuid(), '{}')$$, '42501', null, 'or store the key');
reset role;

-- ---------------------------------------------------------------- Disconnect drops the key's secret

set local role service_role;
select is(public.call_voice_store((select a from fx), '00000000-0000-0000-0000-00000000000c', '{"api_key_sid": "SK3", "api_key_secret": "s3", "app_sid": "AP3"}'),
  true, 'a key and app stored again');
reset role;
insert into private.voice_leases (client_id, lease, until) select a, '00000000-0000-0000-0000-00000000000d', now() + interval '1 minute' from fx;
select is((select count(*) from vault.secrets where name = 'conn_twilio_voice_' || (select a from fx)), 1::bigint, 'and a lease running (a re-make)');
delete from connections where client_id = (select a from fx) and provider = 'twilio';
select is((select count(*) from vault.secrets where name = 'conn_twilio_voice_' || (select a from fx)), 0::bigint,
  'deleting the Twilio connection drops the calling key''s secret in the same transaction');
select is((select count(*) from private.voice_leases where client_id = (select a from fx)), 0::bigint, 'and its lease');
-- M-1: Disconnect takes the same per-client lock as the store, so a store racing it either commits first (and its secret is deleted here)
-- or waits, then finds no connection and stores nothing
insert into connections (client_id, provider, status, vault_secret_name) select c, 'twilio', 'connected', 'conn_twilio_' || c from fx;
delete from connections where client_id = (select c from fx) and provider = 'twilio';
select ok(exists (select 1 from pg_locks l, fx
                  where l.locktype = 'advisory' and l.pid = pg_backend_pid() and l.granted and l.objsubid = 1
                    and l.classid = ((hashtextextended('call_voice:' || fx.c, 0) >> 32) & 4294967295)::oid
                    and l.objid = (hashtextextended('call_voice:' || fx.c, 0) & 4294967295)::oid),
  'M-1: deleting the Twilio connection holds the client''s calling-key lock');

-- ---------------------------------------------------------------- the columns and the functions

select is((select count(*) from calls where direction = 'out' and way is null), 0::bigint, 'every call out names its way');
select is((select count(*) from calls where direction = 'in' and way is not null), 0::bigint, 'a call in has none');
select col_is_null('public', 'calls', 'answered_by', 'answered_by: who answered a call in, in the browser');
select is((select count(*) from pg_proc where proname = 'call_start' and pronamespace = 'public'::regnamespace), 1::bigint, 'one call_start (no overload)');
select is((select count(*) from pg_proc p
           where p.oid in ('public.call_start(bigint, bigint, bigint, text, boolean, text, text)'::regprocedure, 'public.call_browser_members(bigint)'::regprocedure,
                           'public.call_voice_claim(bigint, uuid, text)'::regprocedure, 'public.call_voice_store(bigint, uuid, text)'::regprocedure,
                           'private.twilio_disconnected()'::regprocedure)
             and p.prosecdef and p.proowner = 'postgres'::regrole and p.proconfig @> array['search_path=""']),
  5::bigint, 'postgres-owned definers with an empty search_path');
select is((select array_agg(f || ':' || r order by f, r) from unnest(array['anon', 'authenticated', 'service_role']) r,
             unnest(array['public.call_start(bigint, bigint, bigint, text, boolean, text, text)', 'public.call_browser_members(bigint)',
                          'public.call_voice_claim(bigint, uuid, text)', 'public.call_voice_store(bigint, uuid, text)', 'private.twilio_disconnected()']) f
           where has_function_privilege(r, f, 'execute')),
  array['public.call_browser_members(bigint):service_role', 'public.call_start(bigint, bigint, bigint, text, boolean, text, text):authenticated',
        'public.call_voice_claim(bigint, uuid, text):service_role', 'public.call_voice_store(bigint, uuid, text):service_role'],
  'members start calls; only the service role reads the members and holds the key; the trigger is nobody''s');
select is((select count(*) from information_schema.role_table_grants where table_schema = 'private' and table_name = 'voice_leases'
             and grantee in ('anon', 'authenticated', 'service_role')), 0::bigint, 'the lease table is no API role''s');

select * from finish();
rollback;
