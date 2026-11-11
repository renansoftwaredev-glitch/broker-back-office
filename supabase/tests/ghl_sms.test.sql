begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(13);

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

-- GoHighLevel texting (engine Task 70): the owner's or admin's confirmation that the client's own GoHighLevel location shows its own
-- approved campaign (EN134). Fixtures (superuser; rolled back at the end):
-- M = owner of agency 1   D = admin of agency 1   S = staff of agency 1, assigned to A   M2 = owner of agency 2
-- Client A texts through GoHighLevel; client T (agency 1) texts through Twilio with an approved Twilio registration. Back-dated (EF10).
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444'),
  ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-1'), ('agency-2');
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
  from agencies a join (values ('agency-1', 'A'), ('agency-1', 'T')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';

create temp table fx as select (select id from clients where name = 'A') as a, (select id from clients where name = 'T') as t;
grant select on fx to authenticated;

insert into messaging_settings (client_id, sms_provider, a2p_status, a2p_provider)
select a, 'ghl', 'approved', 'twilio' from fx
union all select t, 'twilio', 'approved', 'twilio' from fx;

-- ---------------------------------------------------------------- who may confirm

set local role authenticated;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
select throws_ok($$select ghl_a2p_confirm((select a from fx), true)$$, 'CR007', null, 'staff cannot confirm A2P');
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
select throws_ok($$select ghl_a2p_confirm((select a from fx), true)$$, '42501', null, 'another agency cannot confirm A2P');
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal1"}';
select throws_ok($$select ghl_a2p_confirm((select a from fx), true)$$, '42501', null, 'an admin without MFA cannot confirm A2P');
reset role;
select is((select a2p_status || ':' || a2p_provider from messaging_settings where client_id = (select a from fx)), 'approved:twilio',
  'a refused confirm changes nothing (the Twilio approval stays Twilio''s, so gate 5 still blocks GoHighLevel texts)');

set local role authenticated;
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
select lives_ok($$select ghl_a2p_confirm((select a from fx), true)$$, 'an admin confirms GHL A2P');
reset role;
select is((select a2p_status || ':' || a2p_provider from messaging_settings where client_id = (select a from fx)), 'approved:ghl', 'the approval belongs to GHL only');
select is((select action from audit_log order by id desc limit 1), 'messaging.ghl_a2p_confirmed', 'it is audited');
select is((select row(actor_user_id, client_id = (select a from fx), after)::text from audit_log order by id desc limit 1),
  row('55555555-5555-5555-5555-555555555555'::uuid, true, '{"approved": true}'::jsonb)::text, 'with the member as actor and the answer only');

set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
select lives_ok($$select ghl_a2p_confirm((select a from fx), false)$$, 'the owner takes the confirmation back');
reset role;
select is((select a2p_status || ':' || a2p_provider from messaging_settings where client_id = (select a from fx)), 'not_started:ghl', 'unticked is not started');

set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
select throws_ok($$select ghl_a2p_confirm((select t from fx), true)$$, '22023', null, 'a client texting through Twilio cannot get a GoHighLevel confirmation');
reset role;
select is((select a2p_status || ':' || a2p_provider from messaging_settings where client_id = (select t from fx)), 'approved:twilio', 'its Twilio approval stays');

select is((select row(p.prosecdef, pg_get_userbyid(p.proowner), p.proconfig = array['search_path=""'],
                      has_function_privilege('authenticated', p.oid, 'execute'), has_function_privilege('anon', p.oid, 'execute'),
                      has_function_privilege('service_role', p.oid, 'execute'))::text
           from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'ghl_a2p_confirm'),
  row(true, 'postgres', true, true, false, false)::text, 'a postgres-owned definer with an empty search_path, for members only');

select * from finish();
rollback;
