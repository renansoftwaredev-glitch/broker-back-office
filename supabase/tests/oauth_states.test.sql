begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(57);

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

-- OAuth states and the poll seam (engine Task 20). Fixtures (superuser; rolled back at the end):
-- M = owner of agency 1   D = admin of agency 1   S = staff of agency 1, assigned to A   M2 = owner of agency 2, the demo agency
-- Clients A and A2 (agency 1) and C (agency 2, a demo client), back-dated one day (EF10). now() is this transaction's start for the whole
-- file, so a lease of now() + 120 s is live in every test below, and a time before now() is past.
delete from private.oauth_states;
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555');
insert into agencies (name, is_demo) values ('agency-1', false), ('agency-2', true);
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, created_at)
  select a.id, v.c, now() - interval '1 day'
  from agencies a join (values ('agency-1', 'A'), ('agency-1', 'A2'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'A2') as a2,
       (select id from clients where name = 'C') as c,
       null::text as st, null::text as st2, null::text as st3, null::text as st4, null::text as st5,
       null::bigint as c1, null::timestamptz as lock1;
grant select, update on fx to authenticated, service_role;

-- ---------------------------------------------------------------- oauth_state_create: owners and admins, after MFA, never a demo client

set local role authenticated;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
select throws_ok($$select oauth_state_create((select a from fx), 'google', '{gmail}')$$, 'CR007', null, 'staff cannot start a connection');
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
select throws_ok($$select oauth_state_create((select a from fx), 'google', '{gmail}')$$, '42501', null,
  'a member who cannot reach the client cannot start one');
select throws_ok($$select oauth_state_create((select c from fx), 'google', '{gmail}')$$, 'EN004', null,
  'a demo client never connects to an outside account');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
select throws_ok($$select oauth_state_create((select a from fx), 'google', '{gmail}')$$, '42501', null, 'an owner without MFA cannot start one');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
select throws_ok($$select oauth_state_create((select a from fx), 'Google!', '{gmail}')$$, '22023', null, 'the provider is a key');
select throws_ok($$select oauth_state_create((select a from fx), 'google', '{}')$$, '22023', null, 'at least one scope is asked for');
select throws_ok($$select oauth_state_create((select a from fx), 'google', '{"https://www.googleapis.com/auth/gmail.send"}')$$, '22023', null,
  'scopes are the app''s own keys, never a provider''s address');
reset role;
select is((select count(*) from private.oauth_states), 0::bigint, 'nothing is stored for a refused start');

set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
update fx set st = oauth_state_create(fx.a, 'google', '{gmail,calendar}');
select ok((select st ~ '^[A-Za-z0-9_-]{43}$' from fx), 'the state is 32 random bytes in base64url, no padding');
reset role;
select is((select array[(state_sha256 = sha256(convert_to((select st from fx), 'UTF8')))::text, user_id::text, client_id::text, provider, scopes::text]
           from private.oauth_states),
  array['true', '11111111-1111-1111-1111-111111111111', (select a from fx)::text, 'google', '{gmail,calendar}'],
  'only the SHA-256 of the state is stored, with the member, the client, the provider and the scopes asked for');
select ok((select expires_at = now() + interval '10 minutes' from private.oauth_states), 'a state lasts 10 minutes');
select is((select count(*) from information_schema.columns where table_schema = 'private' and table_name = 'oauth_states' and data_type = 'text'
           and column_name not in ('provider')), 0::bigint, 'no column could hold the state itself');

-- an admin makes one too; a second start keeps the first state
set local role authenticated;
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
update fx set st5 = oauth_state_create(fx.a, 'google', '{gmail}');
reset role;
select is((select count(*) from private.oauth_states), 2::bigint, 'an admin starts one as well, and each start has its own state');

-- ---------------------------------------------------------------- oauth_state_consume: bound to the member, single use, 10 minutes

set local role authenticated;
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
select is((select count(*) from oauth_state_consume((select st from fx))), 0::bigint, 'another user cannot consume a state');
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
select is((select count(*) from oauth_state_consume((select st from fx))), 0::bigint, 'nor can staff of the same client');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
select is((select array[client_id::text, provider, scopes::text] from oauth_state_consume((select st from fx))),
  array[(select a from fx)::text, 'google', '{gmail,calendar}'], 'its owner can, once, and learns the client, the provider and the scopes');
select is((select count(*) from oauth_state_consume((select st from fx))), 0::bigint, 'a state is single use');
reset role;
select is((select count(*) from private.oauth_states where state_sha256 = sha256(convert_to((select st from fx), 'UTF8'))), 0::bigint,
  'a used state is deleted');

-- a foreign attempt does not spend the state; an expired one is refused and spent; a malformed one is simply refused
set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
update fx set st2 = oauth_state_create(fx.a, 'google', '{gmail}'), st3 = oauth_state_create(fx.a, 'google', '{gmail}'),
              st4 = oauth_state_create(fx.a, 'google', '{gmail}');
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
select is((select count(*) from oauth_state_consume((select st2 from fx))), 0::bigint, 'another agency''s owner cannot consume it either');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
select is((select count(*) from oauth_state_consume((select st2 from fx))), 1::bigint, 'a refused attempt by someone else does not spend it');
reset role;
update private.oauth_states set expires_at = now() - interval '1 second' where state_sha256 = sha256(convert_to((select st3 from fx), 'UTF8'));
set local role authenticated;
select is((select count(*) from oauth_state_consume((select st3 from fx))), 0::bigint, 'an expired state is refused');
reset role;
select is((select count(*) from private.oauth_states where state_sha256 = sha256(convert_to((select st3 from fx), 'UTF8'))), 0::bigint,
  'and spent');
set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
select is((select count(*) from oauth_state_consume((select st4 from fx))), 0::bigint, 'its owner without MFA cannot use it');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
select is((select count(*) from oauth_state_consume((select st4 from fx))), 0::bigint, 'and that attempt spent it');
select is((select count(*) from oauth_state_consume('not a state')), 0::bigint, 'a malformed state is refused without an error');
select is((select count(*) from oauth_state_consume(null)), 0::bigint, 'so is none');
-- the admin who started st5 is made staff before coming back: refused
reset role;
update agency_members set role = 'staff' where user_id = '55555555-5555-5555-5555-555555555555';
set local role authenticated;
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
select is((select count(*) from oauth_state_consume((select st5 from fx))), 0::bigint,
  'a member who is no longer an owner or admin of the client cannot finish the connection');
reset role;
update agency_members set role = 'admin' where user_id = '55555555-5555-5555-5555-555555555555';

-- a new start clears expired states
update private.oauth_states set expires_at = now() - interval '1 minute';
set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
select lives_ok($$select oauth_state_create((select a from fx), 'google', '{gmail}')$$, 'a new start');
reset role;
select is((select count(*) from private.oauth_states), 1::bigint, 'clears the expired states');

-- grants
select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
           from unnest(array['public.oauth_state_create(bigint, text, text[])', 'public.oauth_state_consume(text)']) f,
                unnest(array['anon', 'authenticated']) r),
  array[false, true, false, true], 'members start and finish a connection; anon does neither');
select is((select array_agg(p.proname || ':' || p.prosecdef || ':' || (p.proconfig @> array['search_path=""']) order by p.proname)
           from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('oauth_state_create', 'oauth_state_consume')),
  array['oauth_state_consume:true:true', 'oauth_state_create:true:true'], 'both are security definers with an empty search_path');
select is((select array[has_table_privilege('authenticated', 'private.oauth_states', 'select'), has_table_privilege('service_role', 'private.oauth_states', 'select'),
                        has_table_privilege('anon', 'private.oauth_states', 'select')]),
  array[false, false, false], 'no API role reads the states');

-- ---------------------------------------------------------------- connection.connected is audited (provider only, by the member)

insert into connections (client_id, provider, status, scopes, vault_secret_name, connected_by)
  select a, 'google', 'connected', '{https://www.googleapis.com/auth/gmail.send}', 'conn_google_' || a, '11111111-1111-1111-1111-111111111111' from fx;
select is((select array[action, object_type, object_id, coalesce(before::text, 'none'), after::text, actor_user_id::text, client_id::text]
           from audit_log order by id desc limit 1),
  array['connection.connected', 'connection', (select id from connections where provider = 'google' and client_id = (select a from fx))::text, 'none',
        '{"provider": "google"}', '11111111-1111-1111-1111-111111111111', (select a from fx)::text],
  'connecting is audited with the provider and the member, never the scopes or a secret');
update connections set status = 'invalid', last_error_code = 'GOOGLE_AUTH_REVOKED' where provider = 'google';
select is((select count(*) from audit_log where action = 'connection.connected'), 1::bigint, 'the engine marking it invalid is not a connect');
update connections set status = 'connected', last_error_code = null, connected_by = '55555555-5555-5555-5555-555555555555' where provider = 'google';
select is((select array_agg(actor_user_id::text order by id) from audit_log where action = 'connection.connected'),
  array['11111111-1111-1111-1111-111111111111', '55555555-5555-5555-5555-555555555555'], 'reconnecting is audited again, with who did it');

-- ---------------------------------------------------------------- the poll seam (service role)

-- c1: A's Google, connected and due. Others are not claimed: A's Microsoft is invalid, A2's Google is due later, A's Twilio has no poll
-- (next_poll_at null), and C's Google belongs to the demo agency.
update connections set next_poll_at = now() - interval '1 minute', poll_cursor = 'c-0' where provider = 'google';
insert into connections (client_id, provider, status, next_poll_at)
  select a, 'microsoft', 'invalid', now() - interval '1 minute' from fx
  union all select a2, 'google', 'connected', now() + interval '5 minutes' from fx
  union all select a, 'twilio', 'connected', null from fx
  union all select c, 'google', 'connected', now() - interval '1 minute' from fx;
update fx set c1 = (select id from connections where client_id = fx.a and provider = 'google');

set local role service_role;
select is((select array_agg(id || ':' || provider || ':' || (poll_locked_until = now() + interval '120 seconds')) from engine_claim_polls(10)),
  array[(select c1 from fx) || ':google:true'], 'only connected, due connections outside the demo agency are claimed, each with a 120 s lease');
select is((select count(*) from engine_claim_polls(10)), 0::bigint, 'a leased connection is not claimed again');
reset role;
update fx set lock1 = (select poll_locked_until from connections where id = fx.c1);
set local role service_role;
select is(engine_poll_done((select a from fx), (select c1 from fx), (select lock1 from fx) - interval '1 second', now() + interval '1 minute', 'c-x', null), false,
  'a lock that is not the lease saves nothing');
select is(engine_poll_done((select a2 from fx), (select c1 from fx), (select lock1 from fx), now() + interval '1 minute', 'c-x', null), false,
  'nor does another client''s id');
select is((select poll_cursor from connections where id = (select c1 from fx)), 'c-0', 'the cursor is unchanged');
select is(engine_poll_done((select a from fx), (select c1 from fx), (select lock1 from fx), now() + interval '1 minute', 'c-1', null), true,
  'the lease holder saves its cursor');
select is((select array[poll_cursor, (next_poll_at = now() + interval '1 minute')::text, coalesce(poll_locked_until::text, 'free'), coalesce(last_error_code, 'none')]
           from connections where id = (select c1 from fx)),
  array['c-1', 'true', 'free', 'none'], 'the cursor and the next poll time are saved and the lease is freed');
select is(engine_poll_done((select a from fx), (select c1 from fx), (select lock1 from fx), now() + interval '1 minute', 'c-2', null), false,
  'a lease that was freed cannot save again');

-- a stale lease (run out, nobody took it since) cannot save a cursor either; the next claim takes the connection again
reset role;
update connections set poll_locked_until = now() - interval '1 second', next_poll_at = now() - interval '1 second' where id = (select c1 from fx);
update fx set lock1 = now() - interval '1 second';
set local role service_role;
select is(engine_poll_done((select a from fx), (select c1 from fx), (select lock1 from fx), now() + interval '1 minute', 'c-stale', null), false,
  'a stale lock cannot save a cursor');
select is((select count(*) from engine_claim_polls(10)), 1::bigint, 'a lease that ran out is claimed again');
reset role;
update fx set lock1 = (select poll_locked_until from connections where id = fx.c1);
set local role service_role;
select is(engine_poll_done((select a from fx), (select c1 from fx), (select lock1 from fx), now() + interval '5 minutes', 'c-ignored', 'GOOGLE_HTTP_500'), true,
  'a failed poll is recorded');
select is((select array[poll_cursor, last_error_code, (next_poll_at = now() + interval '5 minutes')::text] from connections where id = (select c1 from fx)),
  array['c-1', 'GOOGLE_HTTP_500', 'true'], 'a failed poll keeps its cursor and stores a code, never a provider''s text');
-- a poll that ends after a send found the connection stopped (status invalid with its code, fix round 1 M5)
reset role;
update connections set poll_locked_until = now() + interval '1 minute', status = 'invalid', last_error_code = 'GOOGLE_AUTH_REVOKED'
where id = (select c1 from fx);
update fx set lock1 = now() + interval '1 minute';
set local role service_role;
select is(engine_poll_done((select a from fx), (select c1 from fx), (select lock1 from fx), now() + interval '5 minutes', 'c-2', null), true,
  'a poll that ends after the connection was stopped still frees its lease');
select is((select array[status, last_error_code, poll_cursor] from connections where id = (select c1 from fx)),
  array['invalid', 'GOOGLE_AUTH_REVOKED', 'c-2'], 'and keeps the code that stopped the connection, so the card still says why');
reset role;
update connections set status = 'connected', last_error_code = null where id = (select c1 from fx);
update connections set poll_locked_until = now() + interval '1 minute' where id = (select c1 from fx);
set local role service_role;
select throws_ok($$select engine_poll_done((select a from fx), (select c1 from fx), now() + interval '1 minute', null, null, 'Google said: bad')$$, '22023', null,
  'an error is a code, never words');
select throws_ok($$select * from engine_claim_polls(0)$$, '22023', null, 'the batch is at least 1');
reset role;
select is((select poll_locked_until = now() + interval '1 minute' from connections where id = (select c1 from fx)), true, 'a refused call changes nothing');
-- Task 34a item 0 (EN190): three polls due, a batch of 1 leases exactly one (the ids are claimed once, in a CTE)
savepoint batch;
update connections set poll_locked_until = null, next_poll_at = now() - interval '1 minute', status = 'connected'
where client_id in (select a from fx union all select a2 from fx) and provider in ('google', 'microsoft');
set local role service_role;
select is((select count(*) from engine_claim_polls(1)), 1::bigint, 'three polls due and a batch of 1 lease exactly one');
reset role;
rollback to savepoint batch;

-- members never claim or finish polls
set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
select throws_ok($$select * from engine_claim_polls(10)$$, '42501', null, 'a member cannot claim polls');
reset role;
select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
           from unnest(array['public.engine_claim_polls(integer)',
                             'public.engine_poll_done(bigint, bigint, timestamp with time zone, timestamp with time zone, text, text)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, true, false, false, true], 'only the service role claims and finishes polls');
select is((select array_agg(p.proname || ':' || p.prosecdef || ':' || (p.proconfig @> array['search_path=""']) order by p.proname)
           from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('engine_claim_polls', 'engine_poll_done')),
  array['engine_claim_polls:true:true', 'engine_poll_done:true:true'], 'both are security definers with an empty search_path');
select is((select count(*) from pg_proc p where p.oid = 'private.connection_connected_audit()'::regprocedure and p.prosecdef
           and p.proconfig @> array['search_path=""'] and not has_function_privilege('service_role', p.oid, 'execute')
           and not has_function_privilege('authenticated', p.oid, 'execute')), 1::bigint,
  'the audit trigger is a definer no API role calls');

select * from finish();
rollback;
