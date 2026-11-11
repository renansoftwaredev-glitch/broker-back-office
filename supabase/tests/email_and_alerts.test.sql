begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(49);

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

-- Email, links and the daily "Workflow failing" alert (engine Task 21). Fixtures (superuser; rolled back at the end):
-- M = owner of agency 1   D = admin of agency 1   S = staff of agency 1, assigned to A   M2 = owner of agency 2   M3 = owner of agency 3 (demo)
-- Clients A and A2 (agency 1), C (agency 2), Z (agency 3, demo), back-dated one day (EF10).
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'm@example.test'),
  ('22222222-2222-2222-2222-222222222222', 'm2@example.test'),
  ('33333333-3333-3333-3333-333333333333', 'm3@example.test'),
  ('44444444-4444-4444-4444-444444444444', 's@example.test'),
  ('55555555-5555-5555-5555-555555555555', 'd@example.test');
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
insert into clients (agency_id, name, timezone, created_at)
  select a.id, v.c, 'America/New_York', now() - interval '1 day'
  from agencies a join (values ('agency-1', 'A'), ('agency-1', 'A2'), ('agency-2', 'C'), ('agency-3', 'Z')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';
insert into contacts (client_id, first_name, email) select id, 'Ana', 'ana@example.test' from clients where name in ('A', 'C', 'Z');
-- one workflow per client with a problem (a failed run), one healthy one in A, one in A's trash with a failed run
insert into workflows (client_id, name, draft, enabled)
  select c.id, v.w, '{}', true from clients c join (values ('A', 'Broken A'), ('A', 'Fine A'), ('A', 'Trashed A'), ('C', 'Broken C'), ('Z', 'Broken Z')) v (c, w) on v.c = c.name;
update workflows set deleted_at = now() where name = 'Trashed A';
insert into workflow_versions (client_id, workflow_id, version, definition) select client_id, id, 1, '{}' from workflows;
update workflows w set current_version_id = (select v.id from workflow_versions v where v.workflow_id = w.id);
insert into enrollments (client_id, workflow_id, version_id, subject_type, subject_id, status, error_code)
  select w.client_id, w.id, w.current_version_id, 'client', w.client_id, 'failed', 'NOT_BUILT' from workflows w
  where w.name in ('Broken A', 'Trashed A', 'Broken C', 'Broken Z');
-- a set-aside event for Broken A in the last 24 hours (private.engine_problems): Broken A has two problems
update workflows set trigger_kinds = '{contact.created}' where name = 'Broken A';
insert into private.automation_events (client_id, kind, source, external_id, processed_at, error_code)
  select id, 'contact.created', 'test', 'set-aside-1', now(), 'INVALID_DEFINITION' from clients where name = 'A';

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'A2') as a2,
       (select id from clients where name = 'C') as c, (select id from clients where name = 'Z') as z,
       (select id from agencies where name = 'agency-1') as ag1,
       (select id from workflows where name = 'Broken A') as wa, (select id from workflows where name = 'Broken C') as wc,
       (select id from contacts where client_id = (select id from clients where name = 'A')) as ka;
grant select on fx to authenticated, service_role;

-- ---------------------------------------------------------------- agencies.alert_client_id (EF28)

select fk_ok('public', 'agencies', 'alert_client_id', 'public', 'clients', 'id', 'the alert client is a client');
select is((select confdeltype from pg_constraint where conrelid = 'public.agencies'::regclass and contype = 'f'
           and conkey = array[(select attnum from pg_attribute where attrelid = 'public.agencies'::regclass and attname = 'alert_client_id')]),
  'n', 'deleting the client clears it (on delete set null)');
select is((select indexdef ~ '\(alert_client_id\)' from pg_indexes where schemaname = 'public' and indexname = 'agencies_alert_client_id_idx'), true,
  'its foreign key has its index (EF28)');

-- ---------------------------------------------------------------- agency_set_alert_client: an owner of that client's agency, after MFA

set local role authenticated;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
select throws_ok($$select agency_set_alert_client((select a from fx))$$, 'CR007', null, 'staff cannot choose the alert client');
set local request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","session_id":"55555555-5555-5555-5555-555555555555","aal":"aal2"}';
select throws_ok($$select agency_set_alert_client((select a from fx))$$, 'CR007', null, 'an admin cannot either: owners only');
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
select throws_ok($$select agency_set_alert_client((select a from fx))$$, '42501', null, 'the owner of another agency cannot reach the client');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
select throws_ok($$select agency_set_alert_client((select a from fx))$$, '42501', null, 'an owner without MFA cannot');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
select lives_ok($$select agency_set_alert_client((select a2 from fx))$$, 'the owner chooses A2');
select lives_ok($$select agency_set_alert_client((select a from fx))$$, 'then A');
reset role;
select is((select alert_client_id from agencies where name = 'agency-1'), (select a from fx), 'the agency''s alerts go through A''s email');
select is((select array_agg(array[action, object_type, coalesce(before ->> 'alert_client_id', ''), after ->> 'alert_client_id', actor_user_id::text] order by id)
           from audit_log where action = 'agency.alert_client_set'),
  array[array['agency.alert_client_set', 'agencies', '', (select a2 from fx)::text, '11111111-1111-1111-1111-111111111111'],
        array['agency.alert_client_set', 'agencies', (select a2 from fx)::text, (select a from fx)::text, '11111111-1111-1111-1111-111111111111']],
  'each choice is audited with ids only, the owner as actor');
update agencies set alert_client_id = (select c from fx) where name = 'agency-2';
update agencies set alert_client_id = (select z from fx) where name = 'agency-3';
-- the alert clients send through Gmail (fix round 1, I2: an alert client with no email sender gives no rows)
insert into messaging_settings (client_id, email_provider) select id, 'gmail' from clients where name in ('A', 'C', 'Z');

-- ---------------------------------------------------------------- engine_due_alerts and engine_alert_sent (service role)

set local role service_role;
select is((select array_agg(array[client_id::text, workflow_name, problems::text, alert_client_id::text] order by workflow_name) from engine_due_alerts()),
  array[array[(select a from fx)::text, 'Broken A', '2', (select a from fx)::text], array[(select c from fx)::text, 'Broken C', '1', (select c from fx)::text]],
  'each failing workflow of an agency with an alert client, with its problem count; never a healthy one, one in the trash or a demo agency''s');
select is(engine_alert_sent((select a from fx), (select wa from fx)), true, 'the first mark of the day claims the alert');
select is(engine_alert_sent((select a from fx), (select wa from fx)), false,
  'a second mark the same day claims nothing (fix round 1, I1: two overlapping ticks send it once)');
select is((select array_agg(workflow_name) from engine_due_alerts()), array['Broken C'], 'a workflow alerted today is not due again today');
reset role;
select is((select alerted_on from workflows where name = 'Broken A'), (now() at time zone 'America/New_York')::date, 'alerted_on is the client''s own date');
set local role service_role;
select is(engine_alert_sent((select a from fx), (select wc from fx)), false, 'another client''s workflow cannot be claimed through this id');
reset role;
select is((select alerted_on from workflows where name = 'Broken C'), null::date, 'a workflow of another client is not changed through this one''s id');
update workflows set alerted_on = alerted_on - 1 where name = 'Broken A';
set local role service_role;
select is((select array_agg(workflow_name order by workflow_name) from engine_due_alerts()), array['Broken A', 'Broken C'], 'yesterday''s alert makes it due again today');
reset role;
update messaging_settings set email_provider = null where client_id = (select c from fx);
set local role service_role;
select is((select array_agg(workflow_name) from engine_due_alerts()), array['Broken A'],
  'an alert client with no email sender gives no rows (fix round 1, I2: they never fill the window)');
reset role;
update messaging_settings set email_provider = 'gmail' where client_id = (select c from fx);
update agencies set alert_client_id = null where name = 'agency-2';
set local role service_role;
select is((select array_agg(workflow_name) from engine_due_alerts()), array['Broken A'], 'an agency with no alert client gets none');
reset role;
delete from clients where name = 'A2';
select is((select alert_client_id from agencies where name = 'agency-1'), (select a from fx), 'deleting another client leaves the choice');

-- ---------------------------------------------------------------- engine_owners_and_admins (service role)

set local role service_role;
select is((select array_agg(u::text order by u) from engine_owners_and_admins((select a from fx)) u),
  array['11111111-1111-1111-1111-111111111111', '55555555-5555-5555-5555-555555555555'], 'the owners and admins of the client''s agency, never staff');
select is((select array_agg(u::text) from engine_owners_and_admins((select c from fx)) u), array['22222222-2222-2222-2222-222222222222'], 'per agency');
reset role;

-- ---------------------------------------------------------------- grants and definers

select is((select array_agg(array[p.proname::text, p.prosecdef::text, coalesce(array_to_string(p.proconfig, ','), '')] order by p.proname)
           from pg_proc p where p.pronamespace = 'public'::regnamespace
             and p.proname in ('agency_set_alert_client', 'engine_due_alerts', 'engine_alert_sent', 'engine_owners_and_admins')),
  array[array['agency_set_alert_client', 'true', 'search_path=""'], array['engine_alert_sent', 'true', 'search_path=""'],
        array['engine_due_alerts', 'true', 'search_path=""'], array['engine_owners_and_admins', 'true', 'search_path=""']],
  'each is a definer with an empty search_path');
select is((select array_agg(array[f, r, has_function_privilege(r, f, 'execute')::text] order by f, r)
           from unnest(array['public.agency_set_alert_client(bigint)', 'public.engine_due_alerts()', 'public.engine_alert_sent(bigint, bigint)',
                             'public.engine_owners_and_admins(bigint)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r),
  array[array['public.agency_set_alert_client(bigint)', 'anon', 'false'], array['public.agency_set_alert_client(bigint)', 'authenticated', 'true'],
        array['public.agency_set_alert_client(bigint)', 'service_role', 'false'],
        array['public.engine_alert_sent(bigint, bigint)', 'anon', 'false'], array['public.engine_alert_sent(bigint, bigint)', 'authenticated', 'false'],
        array['public.engine_alert_sent(bigint, bigint)', 'service_role', 'true'],
        array['public.engine_due_alerts()', 'anon', 'false'], array['public.engine_due_alerts()', 'authenticated', 'false'],
        array['public.engine_due_alerts()', 'service_role', 'true'],
        array['public.engine_owners_and_admins(bigint)', 'anon', 'false'], array['public.engine_owners_and_admins(bigint)', 'authenticated', 'false'],
        array['public.engine_owners_and_admins(bigint)', 'service_role', 'true']],
  'the member function for members; the engine''s three for the service role only');
select is(has_function_privilege('service_role', 'private.engine_problems()', 'execute'), false, 'the unfiltered problem list is no API role''s');
select is(has_function_privilege('authenticated', 'private.engine_problems()', 'execute'), false, 'nor a member''s');

-- ---------------------------------------------------------------- hq_engine_problems still answers per caller

set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
select is((select array_agg(array[workflow_id::text, reason, problems::text]) from hq_engine_problems()),
  array[array[(select wa from fx)::text, 'set_aside', '1']], 'the owner sees the set-aside event of the client they reach');
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
select is((select count(*) from hq_engine_problems()), 0::bigint, 'another agency''s owner sees none of it');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
select is((select count(*) from hq_engine_problems()), 0::bigint, 'nor does an owner without MFA');
reset role;

-- ---------------------------------------------------------------- stored bodies keep no unsubscribe or review link (EN95)

insert into messages (client_id, contact_id, channel, direction, purpose, status, subject, body)
select (select a from fx), (select ka from fx), 'email', 'out', 'marketing', 'sending', 'Hi https://app.example.test/r/eyJjIjoxLCJrIjoyfQ.' || repeat('A', 43),
       'Review: https://app.example.test/r/eyJjIjoxLCJrIjoyfQ.' || repeat('B', 43) || E'\n\nUnsubscribe: https://app.example.test/u/eyJjIjoxLCJrIjoyfQ.' || repeat('C', 43)
       || ' and app.example.test%2Fu%2FeyJjIjoxLCJrIjoyfQ.' || repeat('D', 43);
select is((select array[subject, body] from messages where client_id = (select a from fx)),
  array['Hi [review link]', E'Review: [review link]\n\nUnsubscribe: [unsubscribe link] and [unsubscribe link]'], 'the stored copy reads [review link] and [unsubscribe link]');
select is(private.redact_text('https://app.example.test/d/' || repeat('x', 43) || ' https://app.example.test/p/' || repeat('y', 43)),
  '[document link] [proposal link]', 'document and proposal links are still taken out');
select is(private.redact_text('see https://example.test/u/profile and /r/reviews'), 'see https://example.test/u/profile and /r/reviews', 'a path that only looks like one stays');

-- ---------------------------------------------------------------- a link unsubscribe is the contact's own act (carry 4)

insert into consents (client_id, contact_id, channel, purpose, status, source, captured_at)
  values ((select a from fx), (select ka from fx), 'email', 'marketing', 'granted', 'form', now() - interval '2 days'),
         ((select a from fx), (select ka from fx), 'email', 'marketing', 'revoked', 'unsubscribe_link', now() - interval '1 day');
set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
select throws_ok($$insert into consents (client_id, contact_id, channel, purpose, status, source)
                   values ((select a from fx), (select ka from fx), 'email', 'marketing', 'granted', 'manual')$$, 'EN005', null,
  'a member cannot undo a contact''s link unsubscribe');
select lives_ok($$insert into consents (client_id, contact_id, channel, purpose, status, source)
                  values ((select a from fx), (select ka from fx), 'email', 'transactional', 'granted', 'manual')$$, 'other consents stay theirs to record');
select lives_ok($$insert into consents (client_id, contact_id, channel, purpose, status, source)
                  values ((select a from fx), (select ka from fx), 'sms', 'marketing', 'granted', 'manual')$$, 'texts too');
select lives_ok($$insert into consents (client_id, contact_id, channel, purpose, status, source)
                  values ((select a from fx), (select ka from fx), 'email', 'marketing', 'revoked', 'manual')$$, 'a member may still revoke');
select throws_ok($$insert into consents (client_id, contact_id, channel, purpose, status, source)
                   values ((select a from fx), (select ka from fx), 'email', 'marketing', 'granted', 'manual')$$, 'EN005', null,
  'a later revoke by a member does not open the door (the link unsubscribe is still the last grant decision of the contact)');
reset role;
-- the contact signs up again themselves (a form through a webhook, the service role): then members record consents as before
set local role service_role;
select lives_ok($$insert into consents (client_id, contact_id, channel, purpose, status, source)
                  values ((select a from fx), (select ka from fx), 'email', 'marketing', 'granted', 'webhook')$$, 'the contact''s own sign-up counts');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
select lives_ok($$insert into consents (client_id, contact_id, channel, purpose, status, source)
                  values ((select a from fx), (select ka from fx), 'email', 'marketing', 'revoked', 'manual')$$, 'a member revokes again');
select lives_ok($$insert into consents (client_id, contact_id, channel, purpose, status, source)
                  values ((select a from fx), (select ka from fx), 'email', 'marketing', 'granted', 'manual')$$,
  'and may grant again: the contact''s own sign-up came after the link unsubscribe');
select throws_ok($$insert into consents (client_id, contact_id, channel, purpose, status, source)
                   values ((select a from fx), (select ka from fx), 'email', 'marketing', 'revoked', 'unsubscribe_link')$$, '42501', null,
  'a member cannot record a link unsubscribe: only the link records it (fix round 1, M7)');
reset role;
select is((select count(*) from consents where source = 'unsubscribe_link'), 1::bigint, 'the link unsubscribe row stays');
select is(has_function_privilege('authenticated', 'private.consents_unsubscribe_guard()', 'execute'), false, 'the guard is no API role''s to call');
select is((select prosecdef from pg_proc where oid = 'private.consents_unsubscribe_guard()'::regprocedure), false,
  'the guard runs as the caller, so it can tell a member from the engine');

-- ---------------------------------------------------------------- a demo agency's alert client is never used

set local role service_role;
select is((select count(*) from engine_due_alerts() where client_id = (select z from fx)), 0::bigint, 'a demo agency never gets an alert email');
reset role;
select is((select count(*) from agencies where alert_client_id is not null), 2::bigint, 'two agencies have an alert client');
select is((select count(*) from audit_log where action = 'agency.alert_client_set' and client_id = (select a from fx)), 1::bigint,
  'an audit row names the client chosen');

select * from finish();
rollback;
