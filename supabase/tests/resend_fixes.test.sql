begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(17);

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

-- Task 58 fix round 1. Review M3: a spam complaint about an email no message of the client matches (an unknown outcome, a message removed
-- by retention) still revokes the contact's email marketing, found by the recipient address within the client; other unmatched events
-- write nothing. Review C1: engine_hold keeps the time an idempotency key first reached the provider (wait.key_first_at), the earliest one,
-- across later holds, and the step's end clears it. Fixtures (superuser; rolled back at the end), clients back-dated one day (EF10).
insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name, created_at) select a.id, v.c, now() - interval '1 day' from agencies a, (values ('A'), ('C')) v (c);
insert into contacts (client_id, first_name, email)
  select c.id, v.f, v.e from clients c
  join (values ('A', 'kA', 'ka@example.test'), ('C', 'kC', 'ka@example.test')) v (n, f, e) on v.n = c.name;
create temp table fx as
select (select id from clients where name = 'A') as a, (select id from contacts where first_name = 'kA') as ka, (select id from contacts where first_name = 'kC') as kc;

-- ---------------------------------------------------------------- a complaint with no message

select is(public.resend_event((select a from fx), 'msg_c1', 'email.complained', 'em-gone', ' KA@Example.test', null), 'applied',
  'a complaint about an email with no message applies by the recipient address');
select is((select status || '/' || source || '/' || purpose || '/' || channel from consents where contact_id = (select ka from fx) order by id desc limit 1),
  'revoked/complaint/marketing/email', '… revoking that contact''s email marketing');
select is((select count(*) from consents where contact_id = (select kc from fx)), 0::bigint, 'another client''s contact with the same address is untouched');
select is(public.resend_event((select a from fx), 'msg_c1', 'email.complained', 'em-gone', 'ka@example.test', null), 'duplicate', 'the same event again is a duplicate');
select is((select count(*) from consents where contact_id = (select ka from fx)), 1::bigint, '… and records nothing twice');
select is(public.resend_event((select a from fx), 'msg_c2', 'email.complained', 'em-gone', 'nobody@example.test', null), 'unknown',
  'a complaint for an address no contact has is unknown');
select is(public.resend_event((select a from fx), 'msg_b1', 'email.bounced', 'em-gone', 'ka@example.test', 'Permanent'), 'unknown',
  'any other event with no message is unknown');
select is((select count(*) from private.email_suppressions), 0::bigint, '… and suppresses nothing');

-- ---------------------------------------------------------------- the key's first time on the run

set local engine.bulk = off;
insert into workflows (client_id, name, draft, enabled, trigger_kinds)
  select a, 'W', '{"schema": 1, "settings": {}, "goals": [], "triggers": [{"id": "t_manual01", "kind": "manual", "params": {}}], "nodes": [{"id": "n_step01", "type": "exit"}]}', false, '{manual}' from fx;
insert into workflow_versions (client_id, workflow_id, version, definition) select w.client_id, w.id, 1, w.draft from workflows w;
insert into enrollments (client_id, workflow_id, version_id, contact_id, subject_type, subject_id, node_id, visit_no, next_run_at, locked_until)
  select w.client_id, w.id, v.id, (select ka from fx), 'contact', (select ka from fx), 'n_step01', 1, now(), now() + interval '2 minutes'
  from workflows w join workflow_versions v on v.workflow_id = w.id;
create function pg_temp.hold(p_reason text, p_key timestamptz) returns boolean language sql as $$
  select public.engine_hold(e.client_id, e.id, e.locked_until, now() + interval '1 minute', p_reason, '{}', 0, false, false, p_key)
  from public.enrollments e;
$$;
create function pg_temp.relock() returns void language sql as $$ update public.enrollments set locked_until = clock_timestamp() + interval '2 minutes' $$;

select ok(pg_temp.hold('TRANSIENT', '2026-10-13 10:00Z'), 'a hold with the key''s first time');
select pg_temp.relock();
select ok(pg_temp.hold('SEND_WINDOW', null), 'a later hold with none');
select pg_temp.relock();
select ok(pg_temp.hold('TRANSIENT', '2026-10-14 10:00Z'), 'a later hold with a later time');
select is((select wait ->> 'key_first_at' from enrollments)::timestamptz, '2026-10-13 10:00Z'::timestamptz, 'the earliest time is kept across holds');

-- fix round 2: a person's Retry starts a new step key (a new visit), so the old key's time goes with it; the step's end clears it too
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111');
insert into agency_members (agency_id, user_id, role) select id, '11111111-1111-1111-1111-111111111111', 'owner' from agencies;
update enrollments set status = 'failed', error_code = 'RESEND_HTTP_500';
create function pg_temp.as_owner() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', '11111111-1111-1111-1111-111111111111', 'session_id', '11111111-1111-1111-1111-111111111111', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
do $$ begin perform pg_temp.as_owner(); end $$;
select is(public.enrollment_retry(array(select id from enrollments)), 1, 'the owner retries the run');
reset role;
select is((select (wait ? 'key_first_at') or visit_no <> 2 from enrollments), false, 'after a Retry (a new visit) the wait keeps no key time');
update enrollments set status = 'active', error_code = null;
select pg_temp.relock();
select ok(pg_temp.hold('TRANSIENT', '2026-10-15 10:00Z'), 'a new key time on the new visit');
select pg_temp.relock();
select is((select (public.engine_apply(e.client_id, e.id, e.locked_until, e.node_id, e.visit_no, '{"kind": "none"}', '{"node_id": "n_next01"}') ->> 'applied')
           from enrollments e), 'true', 'the step ends');
select is((select wait ? 'key_first_at' from enrollments), false, 'the step''s end clears the key time');

select * from finish();
rollback;
