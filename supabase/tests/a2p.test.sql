begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(48);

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

-- A2P help (engine Task 29): the client's registration form (owners and admins), its status written by the service role, and
-- a2p_status_set, which sets gate 5's status and tells the client and the agency's onboarding deal when it changes.
-- Fixtures (superuser; rolled back at the end):
-- M = owner of agency 1   D = admin of agency 1   S = staff of agency 1, assigned to A   M2 = owner of agency 2
-- Clients A, B and HQ (agency 1; HQ is its alert client and holds A's onboarding deal), C (agency 2), back-dated one day (EF10).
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
  from agencies a join (values ('agency-1', 'A'), ('agency-1', 'B'), ('agency-1', 'HQ'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';
update agencies set alert_client_id = (select id from clients where name = 'HQ') where name = 'agency-1';
insert into pipelines (client_id, key, name) select id, 'delivery', 'Onboarding' from clients where name in ('HQ', 'B');
insert into pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'paid', 'Paid' from pipelines;
insert into contacts (client_id, first_name) select id, 'Owner of A' from clients where name in ('HQ', 'B');
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select p.client_id, p.id, s.id, k.id, 'A onboarding'
  from pipelines p join pipeline_stages s on s.pipeline_id = p.id join contacts k on k.client_id = p.client_id;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'B') as b,
       (select id from clients where name = 'HQ') as hq, (select id from clients where name = 'C') as c,
       (select o.id from opportunities o join clients c on c.id = o.client_id where c.name = 'HQ') as deal,
       (select o.id from opportunities o join clients c on c.id = o.client_id where c.name = 'B') as other_deal,
       (select contact_id from opportunities o join clients c on c.id = o.client_id where c.name = 'HQ') as deal_contact;
grant select on fx to authenticated, service_role;
insert into client_billing (client_id, onboarding_opportunity_id) select a, deal from fx;
insert into messaging_settings (client_id, sms_provider) select a, 'twilio' from fx;

-- the A2P events of a client, newest first: subject, contact and the label the run gets
create function pg_temp.a2p_events(p_client bigint) returns table (subject_type text, subject_id bigint, contact_id bigint, label text)
language sql as $$
  select e.subject_type, e.subject_id, e.contact_id, e.payload #>> '{vars,status_label}'
  from private.automation_events e where e.client_id = p_client and e.kind = 'a2p.status_changed' order by e.id desc;
$$;

-- ---------------------------------------------------------------- the table and the columns (superuser)

select has_table('public', 'a2p_registrations', 'the registration table exists');
select col_is_pk('public', 'a2p_registrations', 'client_id', 'one registration per client');
select throws_ok($$insert into a2p_registrations (client_id, form, brand_type) select a, '{}', 'enterprise' from fx$$, '23514', null,
  'the brand type is one of the three');
select ok(exists (select 1 from pg_indexes where schemaname = 'public' and tablename = 'a2p_registrations' and indexdef like '%(fees_accepted_by)%'),
  'fees_accepted_by is indexed (EF28)');
select ok(exists (select 1 from pg_indexes where schemaname = 'public' and tablename = 'client_billing' and indexdef like '%(onboarding_opportunity_id)%'),
  'client_billing.onboarding_opportunity_id is indexed (EF28)');
select throws_ok($$insert into a2p_registrations (client_id, form, brand_type, twilio_account_sid) select b, '{}', 'standard', 'AC123' from fx$$, '23514', null,
  'the registration''s account has Twilio''s shape');
select is((select array_agg(column_name::text order by column_name) from information_schema.column_privileges
           where table_schema = 'public' and table_name = 'a2p_registrations' and grantee = 'authenticated' and privilege_type = 'UPDATE'),
  array['brand_type', 'form'], 'members update the form and the brand type only; everything else is the service role''s');

-- ---------------------------------------------------------------- owners and admins write the form; staff do not

set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
select lives_ok($$insert into a2p_registrations (client_id, form, brand_type) select a, '{"legal_name": "Acme LLC"}', 'standard' from fx$$,
  'an owner saves the form');
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
select lives_ok($$update a2p_registrations set form = '{"legal_name": "Acme Heating LLC"}', brand_type = 'low_volume_standard' where client_id = (select a from fx)$$,
  'an admin edits it');
select throws_ok($$update a2p_registrations set brand_status = 'APPROVED' where client_id = (select a from fx)$$, '42501', null,
  'an admin cannot write the status');
select throws_ok($$update a2p_registrations set fees_accepted_at = now() where client_id = (select a from fx)$$, '42501', null,
  'nor the fee tick (the service role records it after the admin check)');
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal1"}';
select is((select count(*) from a2p_registrations), 0::bigint, 'an admin without MFA reads nothing');
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
select is((select count(*) from a2p_registrations), 0::bigint, 'staff cannot read the form (it holds the EIN and the representative)');
select throws_ok($$insert into a2p_registrations (client_id, form, brand_type) select b, '{}', 'standard' from fx$$, '42501', null,
  'staff cannot write the form');
update a2p_registrations set form = '{"legal_name": "Staff wrote this"}' where client_id = (select a from fx);
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
select is((select count(*) from a2p_registrations), 0::bigint, 'another agency reads nothing');
reset role;
select is((select form ->> 'legal_name' from a2p_registrations where client_id = (select a from fx)), 'Acme Heating LLC', 'the staff update changed nothing');

-- ---------------------------------------------------------------- a2p_status_set (service role)

select is((select array_agg(r::text order by r) from unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, 'public.a2p_status_set(bigint, text, text)', 'execute')),
  array['service_role'], 'only the service role calls a2p_status_set');
select ok((select prosecdef and proowner = 'postgres'::regrole and proconfig = array['search_path=""']
           from pg_proc where oid = 'public.a2p_status_set(bigint, text, text)'::regprocedure), 'a postgres-owned definer with an empty search_path');

set local role service_role;
select ok(a2p_status_set((select a from fx), 'submitted', 'Submitted'), 'a change answers true');
reset role;
select is((select array[a2p_status, a2p_provider] from messaging_settings where client_id = (select a from fx)), array['submitted', 'twilio'],
  'gate 5''s status is set, with the provider twilio');
select is((select array[subject_type, subject_id::text, label] from pg_temp.a2p_events((select a from fx)) limit 1),
  array['client', (select a from fx)::text, 'Submitted'], 'the client gets a2p.status_changed with the label');
select is((select array[subject_type, subject_id::text, contact_id::text, label] from pg_temp.a2p_events((select hq from fx)) limit 1),
  array['opportunity', (select deal from fx)::text, (select deal_contact from fx)::text, 'Submitted'],
  'and the agency''s alert client gets it on the onboarding deal');

set local role service_role;
select ok(not a2p_status_set((select a from fx), 'submitted', 'Submitted'), 'the same status again answers false');
reset role;
select is((select count(*) from pg_temp.a2p_events((select a from fx))), 1::bigint, 'and emits nothing: once per change');
select is((select count(*) from pg_temp.a2p_events((select hq from fx))), 1::bigint, 'in either client');

set local role service_role;
select ok(a2p_status_set((select a from fx), 'approved', 'Approved'), 'approval is a change');
select throws_ok($$select a2p_status_set((select a from fx), 'maybe', 'Maybe')$$, '22023', null, 'an unknown status is refused');
reset role;
select is((select label from pg_temp.a2p_events((select hq from fx)) limit 1), 'Approved', 'the deal hears of the approval');
select is((select a2p_status from messaging_settings where client_id = (select a from fx)), 'approved', 'approval opens gate 5');

-- a client with no sending settings yet gets a row
set local role service_role;
select ok(a2p_status_set((select b from fx), 'submitted', 'Submitted'), 'a client with no sending settings gets a row');
reset role;
select is((select array[a2p_status, a2p_provider] from messaging_settings where client_id = (select b from fx)), array['submitted', 'twilio'], 'with the status');
select is((select count(*) from pg_temp.a2p_events((select hq from fx))), 2::bigint, 'B has no onboarding deal: the agency hears of A only');

-- a deal that is not the alert client's is never touched (a billing record cannot steer events into another client)
update client_billing set onboarding_opportunity_id = (select other_deal from fx) where client_id = (select a from fx);
set local role service_role;
select ok(a2p_status_set((select a from fx), 'rejected', 'Rejected'), 'a rejection is a change');
reset role;
select is((select count(*) from pg_temp.a2p_events((select hq from fx))), 2::bigint, 'and a deal outside the alert client hears nothing');
select is((select count(*) from pg_temp.a2p_events((select b from fx))), 1::bigint, 'B''s own deal hears nothing either (B''s event is its own)');

-- ---------------------------------------------------------------- fix round 1 (review I1, M2, M3, M4, M7)

select throws_ok($$update a2p_registrations set fees_brand_type = 'enterprise' where client_id = (select a from fx)$$, '23514', null,
  'the brand type the fees were accepted for is one of the three (I1)');
select ok(exists (select 1 from pg_indexes where schemaname = 'public' and tablename = 'a2p_registrations' and indexdef like '%(status_set_by)%'),
  'status_set_by is indexed (EF28, M3)');
select is((select brand_resubmissions from a2p_registrations where client_id = (select a from fx)), 0, 'brand resubmissions start at 0 (M7)');
select is((select count(*) from information_schema.column_privileges
           where table_schema = 'public' and table_name = 'a2p_registrations' and grantee = 'authenticated' and privilege_type in ('INSERT', 'UPDATE')
             and column_name in ('fees_brand_type', 'status_set_by', 'status_set_at', 'brand_resubmissions')),
  0::bigint, 'members write none of the new columns');

-- M2: a client texting through GoHighLevel keeps GoHighLevel's registration in gate 5
insert into clients (agency_id, name, created_at) select agency_id, 'G', now() - interval '1 day' from clients where name = 'A';
insert into messaging_settings (client_id, sms_provider, a2p_status, a2p_provider) select id, 'ghl', 'approved', 'ghl' from clients where name = 'G';
set local role service_role;
select ok(not a2p_status_set((select id from clients where name = 'G'), 'submitted', 'Submitted'), 'a GoHighLevel texter''s status is not set from Twilio');
reset role;
select is((select array[a2p_status, a2p_provider] from messaging_settings s join clients c on c.id = s.client_id where c.name = 'G'), array['approved', 'ghl'],
  'its provider and status stay GoHighLevel''s');

-- M4: a Disconnect tells the client and the onboarding deal that gate 5 is back to not started
update client_billing set onboarding_opportunity_id = (select deal from fx) where client_id = (select a from fx);
insert into connections (client_id, provider, status) select a, 'twilio', 'connected' from fx;
delete from connections where client_id = (select a from fx) and provider = 'twilio';
select is((select a2p_status from messaging_settings where client_id = (select a from fx)), 'not_started', 'a Disconnect resets gate 5');
select is((select label from pg_temp.a2p_events((select hq from fx)) limit 1), 'Not started', 'and the onboarding deal hears it');
select is((select label from pg_temp.a2p_events((select a from fx)) limit 1), 'Not started', 'and the client');

-- a Deleted client emits nothing (EN100-EN102); a Deleted alert client hears nothing
update client_billing set onboarding_opportunity_id = (select deal from fx) where client_id = (select a from fx);
update clients set deleted_at = now() where id = (select hq from fx);
set local role service_role;
select ok(a2p_status_set((select a from fx), 'suspended', 'Suspended'), 'a suspension is a change');
reset role;
select is((select count(*) from pg_temp.a2p_events((select hq from fx))), 3::bigint, 'a Deleted alert client hears nothing');
update clients set deleted_at = now() where id = (select a from fx);
set local role service_role;
select ok(a2p_status_set((select a from fx), 'approved', 'Approved'), 'a Deleted client''s status still changes');
reset role;
select is((select count(*) from pg_temp.a2p_events((select a from fx))), 5::bigint, 'but a Deleted client emits nothing');

select * from finish();
rollback;
