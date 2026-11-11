begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(40);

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

-- Task R6f-3 (P1 of task-r6f-2-review.md, Ruling EN498): Health is Trifecta's own. Health words name clients, so only owners (with MFA) of
-- the agency private.platform_settings.own_agency_id names read the problems or get their alerts, and only its owners and admins mark one
-- done. Fixtures (superuser; rolled back at the end), each agency with its own alert client:
-- T owner, TA admin, TS staff of Trifecta (the platform's own agency)   D owner of the demo agency   O owner, OA admin of another agency
delete from public.health_problems;
delete from public.notifications;
delete from cron.job_run_details;
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'), ('33333333-3333-3333-3333-333333333333'),
  ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555'), ('66666666-6666-6666-6666-666666666666');
insert into agencies (name, is_demo) values ('Trifecta', false), ('Demo', true), ('Other', false);
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('Trifecta', '11111111-1111-1111-1111-111111111111', 'owner'), ('Trifecta', '22222222-2222-2222-2222-222222222222', 'admin'),
               ('Trifecta', '33333333-3333-3333-3333-333333333333', 'staff'), ('Demo', '44444444-4444-4444-4444-444444444444', 'owner'),
               ('Other', '55555555-5555-5555-5555-555555555555', 'owner'), ('Other', '66666666-6666-6666-6666-666666666666', 'admin')) v (n, u, r)
    on v.n = a.name;
insert into clients (agency_id, name, created_at)
  select a.id, v.c, now() - interval '1 day' from agencies a
  join (values ('Trifecta', 'Kite Plumbing'), ('Demo', 'Demo Spa'), ('Other', 'Other Dental')) v (n, c) on v.n = a.name;
update agencies a set alert_client_id = (select c.id from clients c where c.agency_id = a.id);
update private.platform_settings set own_agency_id = (select id from agencies where name = 'Trifecta') where true;
-- Kite Plumbing's Resend replies went off an hour ago: a Health problem that names the client
insert into connections (client_id, provider, status, account_ref, scopes, replies_off_at)
  select id, 'resend', 'connected', 'hello@kite.example', '{}', now() - interval '1 hour' from clients where name = 'Kite Plumbing';
create temp table fx as
  select id as kite, to_char((now() - interval '1 hour') at time zone coalesce(nullif(timezone, ''), 'UTC'), 'Mon FMDD') as since
  from clients where name = 'Kite Plumbing';
grant select on fx to authenticated, service_role;
create function pg_temp.as_user(p_user text, p_aal text default 'aal2') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'session_id', p_user, 'aal', p_aal)::text, true) $$;
create function pg_temp.alerts(p_user uuid) returns int language sql as $$
  select count(*)::int from public.notifications where user_id = p_user and engine_key like 'health:%' $$;

-- ---------------------------------------------------------------- who is the platform's owner
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select is(public.is_platform_owner(), true, 'Trifecta''s owner is the platform''s owner');
reset role;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111', 'aal1');
set local role authenticated;
select is(public.is_platform_owner(), false, 'not without MFA');
reset role;
create function pg_temp.owner_is(p_user text) returns boolean language plpgsql as $$
begin
  perform pg_temp.as_user(p_user);
  return public.is_platform_owner();
end $$;
select is(array[pg_temp.owner_is('22222222-2222-2222-2222-222222222222'), pg_temp.owner_is('33333333-3333-3333-3333-333333333333'),
                pg_temp.owner_is('44444444-4444-4444-4444-444444444444'), pg_temp.owner_is('55555555-5555-5555-5555-555555555555')],
          array[false, false, false, false], 'nor Trifecta''s admin or staff, the demo agency''s owner or another agency''s owner');

-- ---------------------------------------------------------------- reading Health
select private.health_check();
select is((select count(*)::int from health_problems where key = 'resend_replies_off:' || (select kite from fx) and resolved_at is null), 1,
  'the check opens the problem, naming the client');
create temp table every_one as select count(*)::int as n from health_problems;
grant select on every_one to authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select is((select words from health_problems where key = 'resend_replies_off:' || (select kite from fx)),
  'Replies to Kite Plumbing''s email are no longer read (since ' || (select since from fx) || '): Resend no longer finds the '
  || 'record for replies at its domain host.', 'Trifecta''s owner reads it');
select is((select count(*)::int from health_problems), (select n from every_one), 'and every other problem');
reset role;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select is((select count(*)::int from health_problems), 0, 'the demo agency''s owner reads none');
reset role;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
set local role authenticated;
select is((select count(*)::int from health_problems), 0, 'another agency''s owner reads none');
reset role;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
set local role authenticated;
select is((select count(*)::int from health_problems), 0, 'Trifecta''s admin reads none (owners only, as before)');
reset role;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111', 'aal1');
set local role authenticated;
select is((select count(*)::int from health_problems), 0, 'nor its owner without MFA');
reset role;
update private.platform_settings set own_agency_id = null where true;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select is((select count(*)::int from health_problems), 0, 'while no agency is the platform''s, nobody reads Health');
reset role;
update private.platform_settings set own_agency_id = (select id from agencies where name = 'Trifecta') where true;

-- ---------------------------------------------------------------- the alerts
select ok(pg_temp.alerts('11111111-1111-1111-1111-111111111111') >= 1
          and exists (select 1 from notifications n join health_problems h on n.engine_key = 'health:' || h.id || ':11111111-1111-1111-1111-111111111111'
                      where h.key = 'resend_replies_off:' || (select kite from fx)),
  'the health check alerts Trifecta''s owner');
select is(pg_temp.alerts('44444444-4444-4444-4444-444444444444') + pg_temp.alerts('55555555-5555-5555-5555-555555555555'), 0,
  'and no owner of the demo or another agency, though each chose an alert client');
set local role service_role;
select lives_ok($$select public.webhook_failure_record('stripe', (select kite from fx), 'evt_1A2b3C', 'DB_23505', 'payment')$$, 'a money failure is recorded');
reset role;
select is((select count(*)::int from notifications n join health_problems h on n.engine_key like 'health:' || h.id || ':%'
           where h.key like 'payment\_unrecorded:%' and n.user_id = '11111111-1111-1111-1111-111111111111'), 1,
  'its problem alerts Trifecta''s owner');
select is(pg_temp.alerts('44444444-4444-4444-4444-444444444444') + pg_temp.alerts('55555555-5555-5555-5555-555555555555'), 0,
  'and nobody else');

-- ---------------------------------------------------------------- Mark done
create temp table money as select id from health_problems where key like 'payment\_unrecorded:%';
grant select on money to authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
set local role authenticated;
select throws_ok($$select public.health_problem_done((select id from money))$$, 'CR007', null, 'another agency''s owner cannot mark it done');
reset role;
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
set local role authenticated;
select throws_ok($$select public.health_problem_done((select id from money))$$, 'CR007', null, 'nor its admin');
reset role;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select throws_ok($$select public.health_problem_done((select id from money))$$, 'CR007', null, 'nor the demo agency''s owner');
reset role;
select is((select resolved_at from health_problems where id = (select id from money)), null, 'so it stays open');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
set local role authenticated;
select is(public.health_problem_done((select id from money)), true, 'Trifecta''s admin marks it done');
reset role;
select is((select agency_id from audit_log where action = 'health.problem_done'), (select id from agencies where name = 'Trifecta'),
  'audited in Trifecta''s agency');

-- ---------------------------------------------------------------- app errors (fix round, EN502 M2)
insert into app_errors (fingerprint, source, kind, route, name) values (md5('health privacy'), 'server', 'render', '/', 'Error');
create temp table errors_all as select count(*)::int as n from app_errors;
grant select on errors_all to authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
set local role authenticated;
select is((select count(*)::int from app_errors), (select n from errors_all), 'M2: Trifecta''s owner reads every app error');
reset role;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
set local role authenticated;
select is((select count(*)::int from app_errors), 0, 'M2: another agency''s owner reads none');
reset role;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select is((select count(*)::int from app_errors), 0, 'M2: nor the demo agency''s owner');
reset role;

-- ---------------------------------------------------------------- the demo agency as the platform's own (fix round, EN502 I1)
-- Locally the demo seed makes the demo agency the platform's own (seed-demo.ts, EN434). Health is nobody's then: a demo login shown to a
-- prospect never reads another agency's client names, and nobody is alerted (the problems stay unalerted until a real agency is set, M7).
-- (each alert's key: notification_add folds an alert of the same words into the last one, so its row alone may not show it went)
create temp table alerts_before as select count(*)::int as n from private.notification_keys where engine_key like 'health:%';
update private.platform_settings set own_agency_id = (select id from agencies where name = 'Demo') where true;
select is(pg_temp.owner_is('44444444-4444-4444-4444-444444444444'), false, 'I1: the demo agency''s owner is not the platform''s owner, though it is the own one');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
set local role authenticated;
select is((select count(*)::int from health_problems), 0, 'I1: and reads no Health problem');
select is((select count(*)::int from app_errors), 0, 'I1: and no app error');
select throws_ok($$select public.health_problem_done((select id from money))$$, 'CR007', null, 'I1: nor marks one done');
reset role;
-- a money webhook's problem and one the health check finds (Demo Spa's replies went off), each opened while the demo is the own agency
set local role service_role;
select public.webhook_failure_record('stripe', (select kite from fx), 'evt_demo_own', 'DB_23505', 'payment');
reset role;
insert into connections (client_id, provider, status, account_ref, scopes, replies_off_at)
  select id, 'resend', 'connected', 'hello@spa.example', '{}', now() - interval '1 hour' from clients where name = 'Demo Spa';
select private.health_check();
select is((select count(*)::int from private.notification_keys where engine_key like 'health:%'), (select n from alerts_before),
  'I1: no alert goes to anybody, the demo agency''s owner included');

-- ---------------------------------------------------------------- problems opened while nobody can be told (fix round, EN502 M7)
update private.platform_settings set own_agency_id = null where true;
set local role service_role;
select public.webhook_failure_record('stripe', (select kite from fx), 'evt_no_own', 'DB_23505', 'payment');
-- (and a webhook that failed the same way a fourth time within the hour: a problem only a person closes, too)
select public.webhook_failure_record('twilio', (select kite from fx), null, 'DB_22023', null) from generate_series(1, 4);
reset role;
insert into connections (client_id, provider, status, account_ref, scopes, replies_off_at)
  select id, 'resend', 'connected', 'hello@dental.example', '{}', now() - interval '1 hour' from clients where name = 'Other Dental';
select private.health_check();
create temp table waiting as
  select h.id from health_problems h
  where h.resolved_at is null and (h.todo like '%evt\_demo\_own%' or h.todo like '%evt\_no\_own%' or h.key = 'webhook_repeat:twilio.DB_22023'
                                   or h.key in (select 'resend_replies_off:' || c.id from clients c where c.name in ('Demo Spa', 'Other Dental')));
select is((select array[count(*)::int, count(*) filter (where h.alerted_at is null)::int] from health_problems h where h.id in (select id from waiting)),
  array[5, 5], 'M7: the five problems are open, none of them marked alerted');
select is((select count(*)::int from private.notification_keys where engine_key like 'health:%'), (select n from alerts_before), 'M7: and nobody was alerted');
update private.platform_settings set own_agency_id = (select id from agencies where name = 'Trifecta') where true;
select private.health_check();
create function pg_temp.waiting_alerts() returns int[] language sql as $$
  select array[count(*)::int, count(distinct k.engine_key)::int, count(*) filter (where k.engine_key <> 'health:' || w.id || ':11111111-1111-1111-1111-111111111111')::int]
  from private.notification_keys k join waiting w on k.engine_key like 'health:' || w.id || ':%' $$;
select is(pg_temp.waiting_alerts(), array[5, 5, 0], 'M7: once a real agency is the own one, the next check alerts each of them to Trifecta''s owner, nobody else');
select is((select count(*)::int from health_problems h where h.id in (select id from waiting) and h.alerted_at is null), 0, 'M7: and marks them alerted');
select private.health_check();
select is(pg_temp.waiting_alerts(), array[5, 5, 0], 'M7: no alert goes twice');
-- fix round 2 (EN504, re-review R2): an alert client in Deleted tells nobody (notification_add skips it), so the problem stays unalerted
-- until the client is back, then alerts on the next check
update clients set deleted_at = now() where name = 'Kite Plumbing';
set local role service_role;
select public.webhook_failure_record('stripe', (select kite from fx), 'evt_client_gone', 'DB_23502', 'payment');
reset role;
create temp table gone as select h.id from health_problems h where h.resolved_at is null and h.todo like '%evt\_client\_gone%';
select is((select array[count(*)::int, count(*) filter (where h.alerted_at is null)::int,
                        (select count(*)::int from private.notification_keys k, gone g where k.engine_key like 'health:' || g.id || ':%')]
           from health_problems h where h.id in (select id from gone)),
          array[1, 1, 0], 'R2: with the alert client in Deleted, a new problem opens unalerted and nobody is told');
update clients set deleted_at = null where name = 'Kite Plumbing';
select private.health_check();
select is((select array[count(*)::int, count(*) filter (where k.engine_key = 'health:' || g.id || ':11111111-1111-1111-1111-111111111111')::int]
           from private.notification_keys k, gone g where k.engine_key like 'health:' || g.id || ':%'),
          array[1, 1], 'R2: once the client is back, the next check alerts Trifecta''s owner');

-- ---------------------------------------------------------------- Health words for any member of Trifecta's own account (EN502 M1)
-- public.outreach_attention (HQ's "Outreach needs you", Sending today) shows the open problems of the account's own domains, mailboxes and
-- light checks, and the platform's imports, to any member of Trifecta's own account: none of those words names a client. A Health kind
-- added to its filter must name no client either, so its keys are pinned here.
select set_eq($$select distinct m[1] from regexp_matches(pg_get_functiondef('public.outreach_attention(bigint)'::regprocedure), '''([a-z][^'' ]*):', 'g') m$$,
  array['links_not_aligned', 'outreach_dns', 'outreach_light_stuck', 'outreach_poll_silent', 'outreach\_import\_failed'],
  'M1: outreach_attention reads only Health kinds whose words name no client');

-- ---------------------------------------------------------------- grants
select is((select array_agg(has_function_privilege(r, 'public.is_platform_owner()', 'execute') order by r)
           from unnest(array['anon', 'authenticated', 'service_role']) r), array[false, true, false], 'members ask whether they are the platform''s owner');
select is((select p.prosecdef and p.proconfig @> array['search_path=""'] from pg_proc p where p.oid = 'public.is_platform_owner()'::regprocedure), true,
  'a definer with an empty search_path');

select * from finish();
rollback;
