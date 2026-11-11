begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(73);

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

-- Connect invite links (engine Task 69). Fixtures (superuser; rolled back at the end):
-- M = owner of agency 1   D = admin of agency 1   S = staff of agency 1, assigned to A   M2 = owner of agency 2   X = owner of agency 3 (demo)
-- Clients A and A2 (agency 1), C (agency 2) and Z (agency 3, a demo client), back-dated one day (EF10).
delete from private.oauth_states;
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('33333333-3333-3333-3333-333333333333'),
  ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555');
insert into agencies (name, is_demo) values ('agency-1', false), ('agency-2', false), ('agency-3', true);
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-1', '55555555-5555-5555-5555-555555555555', 'admin'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner'),
    ('agency-3', '33333333-3333-3333-3333-333333333333', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, created_at)
  select a.id, v.c, now() - interval '1 day'
  from agencies a join (values ('agency-1', 'A'), ('agency-1', 'A2'), ('agency-2', 'C'), ('agency-3', 'Z')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'A2') as a2,
       (select id from clients where name = 'C') as c, (select id from clients where name = 'Z') as z,
       null::bigint as i1, null::bigint as i2, null::bigint as i3, null::text as st, null::text as st2, null::text as st3;
grant select, update on fx to authenticated, service_role;

-- ---------------------------------------------------------------- connect_invite_create: owners and admins, after MFA, never a demo client

set local role authenticated;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
select throws_ok($$select connect_invite_create((select a from fx), 'google', '{gmail}')$$, 'CR007', null, 'staff cannot create an invite');
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
select throws_ok($$select connect_invite_create((select a from fx), 'google', '{gmail}')$$, '42501', null,
  'a member who cannot reach the client cannot create one');
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","session_id":"33333333-3333-3333-3333-333333333333","aal":"aal2"}';
select throws_ok($$select connect_invite_create((select z from fx), 'google', '{gmail}')$$, 'EN004', null,
  'a demo client never connects to an outside account');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
select throws_ok($$select connect_invite_create((select a from fx), 'google', '{gmail}')$$, '42501', null, 'an owner without MFA cannot create one');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
select throws_ok($$select connect_invite_create((select a from fx), 'Google!', '{gmail}')$$, '22023', null, 'the provider is a key');
select throws_ok($$select connect_invite_create((select a from fx), 'google', '{}')$$, '22023', null, 'at least one scope is asked for');
select throws_ok($$select connect_invite_create((select a from fx), 'google', '{"https://www.googleapis.com/auth/gmail.send"}')$$, '22023', null,
  'scopes are the app''s own keys, never a provider''s address');
reset role;
select is((select count(*) from connect_invites), 0::bigint, 'nothing is stored for a refused invite');

set local role authenticated;
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
update fx set i1 = connect_invite_create(fx.a, 'google', '{gmail,calendar}');
select ok((select i1 from fx) is not null, 'an admin creates one');
reset role;
select ok(not exists (select 1 from information_schema.columns where table_name = 'connect_invites' and column_name ~ '^token$|^link'),
  'only the hash is stored');
select is((select array[provider, scopes::text, (octet_length(token_sha256) = 32)::text, (expires_at = now() + interval '7 days')::text,
                        (used_at is null and revoked_at is null and account_ref is null)::text, created_by::text]
           from connect_invites where id = (select i1 from fx)),
  array['google', '{gmail,calendar}', 'true', 'true', 'true', '55555555-5555-5555-5555-555555555555'],
  'the invite is for the client and provider, 7 days, open, made by the member, with a hash nobody holds');
select is((select array[action, object_type, object_id, coalesce(after::text, ''), actor_user_id::text] from audit_log where action = 'connection.invite_created'),
  array['connection.invite_created', 'connect_invite', (select i1 from fx)::text, '{"provider": "google"}', '55555555-5555-5555-5555-555555555555'],
  'creating one is audited with ids and the provider only');

set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
update fx set i2 = connect_invite_create(fx.a, 'google', '{gmail}');
select is((select count(*) from connect_invites where used_at is null and revoked_at is null), 1::bigint,
  'a second invite for the same provider revokes the first');
select ok((select revoked_at is not null from connect_invites where id = (select i1 from fx)), 'the first invite is the revoked one');
update fx set i3 = connect_invite_create(fx.a, 'stripe', '{read_write}');
select is((select count(*) from connect_invites where used_at is null and revoked_at is null), 2::bigint,
  'an invite for another provider stands beside it');
select throws_ok($$insert into connect_invites (client_id, provider, scopes, token_sha256, expires_at)
                   values ((select a from fx), 'google', '{gmail}', sha256('x'::bytea), now() + interval '1 day')$$, '42501', null,
  'a member cannot write an invite directly');
select throws_ok($$update connect_invites set token_sha256 = sha256('mine'::bytea)$$, '42501', null, 'a member cannot set an invite''s hash');
reset role;
select throws_ok($$insert into connect_invites (client_id, provider, scopes, token_sha256, expires_at)
                   values ((select a from fx), 'google', '{gmail}', sha256('x'::bytea), now() + interval '1 day')$$, '23505', null,
  'one open invite per client and provider, held by the database too');

-- ---------------------------------------------------------------- who reads invites: owners and admins of the client only

set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
select is((select count(*) from connect_invites), 3::bigint, 'the owner reads the client''s invites');
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
select is((select count(*) from connect_invites), 0::bigint, 'assigned staff read no invites');
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
select is((select count(*) from connect_invites), 0::bigint, 'another agency sees no invites');
reset role;

-- ---------------------------------------------------------------- the service role's steps: never a member's or anon's

select is(
  (select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
   from unnest(array['public.connect_invite_issue_token(bigint, bigint, bytea)', 'public.connect_invite_resolve(bytea)',
                     'public.connect_invite_state(bigint)', 'public.connect_invite_finish(text, text)',
                     'public.connect_invite_connected(bigint, bigint, text)', 'public.connect_invite_reopen(bigint, bigint)']) f,
        unnest(array['anon', 'authenticated']) r),
  array_fill(false, array[12]), 'issue, resolve, state, finish, connected and reopen are never a member''s or anon''s');
select is(
  (select array_agg(has_function_privilege('service_role', f, 'execute') order by f)
   from unnest(array['public.connect_invite_issue_token(bigint, bigint, bytea)', 'public.connect_invite_resolve(bytea)',
                     'public.connect_invite_state(bigint)', 'public.connect_invite_finish(text, text)',
                     'public.connect_invite_connected(bigint, bigint, text)', 'public.connect_invite_reopen(bigint, bigint)']) f),
  array_fill(true, array[6]), 'the service role runs them');
select is(
  (select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
   from unnest(array['public.connect_invite_create(bigint, text, text[])', 'public.connect_invite_revoke(bigint)']) f,
        unnest(array['anon', 'authenticated']) r),
  array[false, true, false, true], 'members create and revoke invites; anon never');
select is((select count(*) from pg_proc where proname like 'connect\_invite\_%'), 8::bigint, 'one body per invite function (no overloads)');

-- ---------------------------------------------------------------- connect_invite_issue_token (service role): the server's token

set local role service_role;
select throws_ok($$select connect_invite_issue_token((select a from fx), (select i2 from fx), '\x00'::bytea)$$, '22023', null, 'a hash is 32 bytes');
select throws_ok($$select connect_invite_issue_token((select a2 from fx), (select i2 from fx), sha256('t2'::bytea))$$, '22023', null,
  'the invite must be the client''s');
select throws_ok($$select connect_invite_issue_token((select a from fx), (select i1 from fx), sha256('t1'::bytea))$$, '22023', null,
  'a revoked invite is never issued');
select lives_ok($$select connect_invite_issue_token((select a from fx), (select i2 from fx), sha256('t2'::bytea))$$, 'an open invite is issued');
select lives_ok($$select connect_invite_issue_token((select a from fx), (select i3 from fx), sha256('t3'::bytea))$$, 'the Stripe invite too');

-- ---------------------------------------------------------------- connect_invite_resolve (service role): open invites only

select is((select array[id::text, client_id::text, provider, scopes::text, business] from connect_invite_resolve(sha256('t2'::bytea))),
  array[(select i2 from fx)::text, (select a from fx)::text, 'google', '{gmail}', 'A'], 'an open invite resolves to its client, provider and business');
select is((select count(*) from connect_invite_resolve(sha256('t1'::bytea))), 0::bigint, 'a hash that was never issued finds nothing');
select is((select count(*) from connect_invite_resolve(sha256('nope'::bytea))), 0::bigint, 'an unknown hash finds nothing');
select is((select count(*) from connect_invite_resolve(null)), 0::bigint, 'no hash finds nothing');

-- ---------------------------------------------------------------- connect_invite_state (service role): one live state per invite

update fx set st = connect_invite_state(fx.i2);
select ok((select st ~ '^[A-Za-z0-9_-]{43}$' from fx), 'the state is 32 random bytes in base64url, no padding');
reset role;
select is((select array[(user_id is null)::text, invite_id::text, client_id::text, provider, scopes::text, (expires_at = now() + interval '10 minutes')::text]
           from private.oauth_states where state_sha256 = sha256(convert_to((select st from fx), 'UTF8'))),
  array['true', (select i2 from fx)::text, (select a from fx)::text, 'google', '{gmail}', 'true'],
  'the state is bound to the invite (no member), its client, provider and scopes, for 10 minutes');
select throws_ok($$insert into private.oauth_states (state_sha256, client_id, provider, scopes, expires_at)
                   values (sha256('both-null'::bytea), (select a from fx), 'google', '{gmail}', now())$$, '23514', null,
  'a state belongs to a member or to an invite, never neither');
set local role service_role;
update fx set st2 = connect_invite_state(fx.i2);
reset role;
select is((select count(*) from private.oauth_states where invite_id = (select i2 from fx)), 1::bigint, 'a new state for the invite replaces the old one');
set local role service_role;
select is(connect_invite_state((select i1 from fx)), null, 'a revoked invite gets no state');

-- ---------------------------------------------------------------- a signed-in member cannot use an invite's state

set local role authenticated;
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
select is((select count(*) from oauth_state_consume((select st2 from fx))), 0::bigint, 'a signed-in user cannot consume an invite state');
reset role;
select is((select count(*) from private.oauth_states where invite_id = (select i2 from fx)), 1::bigint, 'and the state is still there');

-- ---------------------------------------------------------------- connect_invite_finish (service role): once, while the invite is open

set local role service_role;
select is((select count(*) from connect_invite_finish((select st from fx), 'google')), 0::bigint, 'a replaced state finishes nothing');
select is((select count(*) from connect_invite_finish((select st2 from fx), 'stripe')), 0::bigint, 'a state brought to another provider''s callback is not taken');
select is((select array[id::text, client_id::text, provider, scopes::text] from connect_invite_finish((select st2 from fx), 'google')),
  array[(select i2 from fx)::text, (select a from fx)::text, 'google', '{gmail}'], 'an invite state finishes once');
select is((select count(*) from connect_invite_finish((select st2 from fx), 'google')), 0::bigint, 'the same state cannot finish again');
select ok((select used_at is not null from connect_invites where id = (select i2 from fx)), 'the invite is used');
select is((select count(*) from connect_invite_resolve(sha256('t2'::bytea))), 0::bigint, 'a used invite no longer resolves');
select is(connect_invite_state((select i2 from fx)), null, 'a used invite cannot connect again');
select is((select count(*) from connect_invite_finish('not a state', 'google')), 0::bigint, 'a malformed state finishes nothing, without an error');

-- connect_invite_reopen (service role): a try that did not connect opens the invite again, never beside another open one
select is(connect_invite_reopen((select a2 from fx), (select i2 from fx)), false, 'another client''s invite is never reopened');
reset role;
insert into connect_invites (client_id, provider, scopes, token_sha256, expires_at) values ((select a from fx), 'google', '{gmail}', sha256('t4'::bytea), now() + interval '1 day');
set local role service_role;
select is(connect_invite_reopen((select a from fx), (select i2 from fx)), false, 'a reopen never makes two open invites for the client and provider');
reset role;
update connect_invites set revoked_at = now() where token_sha256 = sha256('t4'::bytea);
set local role service_role;
select is(connect_invite_reopen((select a from fx), (select i2 from fx)), true, 'a used invite with no account opens again');
select is((select count(*) from connect_invite_resolve(sha256('t2'::bytea))), 1::bigint, 'and its link works again');
select is(connect_invite_reopen((select a from fx), (select i1 from fx)), false, 'a cancelled invite is never reopened');
update fx set st = connect_invite_state(fx.i2);
select is((select count(*) from connect_invite_finish((select st from fx), 'google')), 1::bigint, 'the second try finishes');

-- an expired state finishes nothing and leaves the invite open
update fx set st3 = connect_invite_state(fx.i3);
reset role;
update private.oauth_states set expires_at = now() - interval '1 second' where invite_id = (select i3 from fx);
set local role service_role;
select is((select count(*) from connect_invite_finish((select st3 from fx), 'stripe')), 0::bigint, 'a state past its 10 minutes finishes nothing');
select ok((select used_at is null from connect_invites where id = (select i3 from fx)), 'and the invite stays open');

-- ---------------------------------------------------------------- connect_invite_connected (service role): the account, once, audited

select lives_ok($$select connect_invite_connected((select a from fx), (select i2 from fx), 'owner@client.example')$$, 'the connected account is noted');
select lives_ok($$select connect_invite_connected((select a from fx), (select i2 from fx), 'other@client.example')$$, 'a second note changes nothing');
reset role;
select is((select account_ref from connect_invites where id = (select i2 from fx)), 'owner@client.example', 'the first account stays');
select is((select array[action, object_id, coalesce(after::text, ''), coalesce(actor_user_id::text, 'none')] from audit_log where action = 'connection.connected_by_invite'),
  array['connection.connected_by_invite', (select i2 from fx)::text, '{"provider": "google"}', 'none'],
  'the connection through the invite is audited once, with ids and the provider only (no account, no member)');
set local role service_role;
select is(connect_invite_reopen((select a from fx), (select i2 from fx)), false, 'a connected invite stays used');
select throws_ok($$select connect_invite_connected((select a from fx), (select i3 from fx), 'acct_1')$$, '22023', null, 'an unused invite is not connected');

-- ---------------------------------------------------------------- connect_invite_revoke: owners and admins, audited

set local role authenticated;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
select throws_ok($$select connect_invite_revoke((select i3 from fx))$$, 'CR007', null, 'staff cannot cancel an invite');
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
select throws_ok($$select connect_invite_revoke((select i3 from fx))$$, '42501', null, 'another agency cannot cancel one');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
select lives_ok($$select connect_invite_revoke((select i3 from fx))$$, 'the owner cancels the invite');
reset role;
select is((select count(*) from audit_log where action = 'connection.invite_revoked' and object_id = (select i3::text from fx)), 1::bigint,
  'cancelling it is audited');
set local role service_role;
select is((select count(*) from connect_invite_resolve(sha256('t3'::bytea))), 0::bigint, 'a cancelled invite no longer resolves');

-- a client in Deleted: its invites resolve no more
reset role;
update connect_invites set revoked_at = null where id = (select i3 from fx);
update clients set deleted_at = now(), deleted_from_status = status, status = 'archived' where id = (select a from fx);
set local role service_role;
select is((select count(*) from connect_invite_resolve(sha256('t3'::bytea))), 0::bigint, 'an invite of a client in Deleted resolves to nothing');
reset role;

-- a Cancel while the client's try is in flight (the state taken, no account yet) holds, and the reopen after a failed try refuses it (re-review N1)
insert into connect_invites (client_id, provider, scopes, token_sha256, expires_at, used_at)
  values ((select a2 from fx), 'google', '{gmail}', sha256('t5'::bytea), now() + interval '1 day', now());
set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
select lives_ok($$select connect_invite_revoke((select id from connect_invites where token_sha256 = sha256('t5'::bytea)))$$,
  'the owner cancels an invite whose try is in flight');
reset role;
select ok((select revoked_at is not null from connect_invites where token_sha256 = sha256('t5'::bytea)), 'and it is cancelled');
set local role service_role;
select is(connect_invite_reopen((select a2 from fx), (select id from connect_invites where token_sha256 = sha256('t5'::bytea))), false,
  'a try that fails after the Cancel does not open it again');
-- a used invite past its 7 days is not reopened (re-review N2)
reset role;
insert into connect_invites (client_id, provider, scopes, token_sha256, expires_at, used_at)
  values ((select a2 from fx), 'stripe', '{read_write}', sha256('t6'::bytea), now() - interval '1 second', now() - interval '1 minute');
set local role service_role;
select is(connect_invite_reopen((select a2 from fx), (select id from connect_invites where token_sha256 = sha256('t6'::bytea))), false,
  'a used invite past its 7 days is not reopened');
reset role;

select * from finish();
rollback;
