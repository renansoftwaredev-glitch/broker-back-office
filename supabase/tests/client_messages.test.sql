begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(29);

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

-- Client messages (engine Task 72): the queue, the claim, the outcome, the trim and Task 38's stuck sweep. Fixtures (superuser; rolled
-- back at the end), clients back-dated one day (EF10):
-- M = owner of agency 1   S = staff of agency 1, assigned to F   S0 = staff of agency 1, assigned to nothing   O = outsider (no agency)
-- F: funding client (pack funding), contact fk with a deal fd. P: funding client, paused, contact pk with one due message.
-- A: a client on no pack (not status-only), contact ak.
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('33333333-3333-3333-3333-333333333333'),
  ('44444444-4444-4444-4444-444444444444'),
  ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff'),
               ('77777777-7777-7777-7777-777777777777', 'staff')) v (u, r) on true;
insert into clients (agency_id, name, pack_key, timezone, created_at)
  select a.id, v.c, v.p, 'America/Chicago', now() - interval '1 day' from agencies a
  join (values ('F', 'funding'), ('P', 'funding'), ('A', null)) v (c, p) on true;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c where c.name = 'F';
insert into contacts (client_id, first_name, phone) select id, lower(name) || 'k', '+13125550111' from clients;
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients where name = 'F';
insert into pipeline_stages (client_id, pipeline_id, key, name, kind, position) select client_id, id, 'new', 'New', 'open', 0 from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select s.client_id, s.pipeline_id, s.id, k.id, 'Deal' from pipeline_stages s join contacts k on k.client_id = s.client_id;
insert into messaging_settings (client_id, paused_reason) select id, 'Paused for a check' from clients where name = 'P';
insert into client_messages (client_id, contact_id, template, content_class, fallback_title, due_at)
  select client_id, id, 'status_update', 'status', 'Send the client: An update on your file', now() - interval '1 minute' from contacts where first_name = 'pk';

create temp table fx as
select (select id from clients where name = 'F') as f, (select id from clients where name = 'P') as p, (select id from clients where name = 'A') as a,
       (select id from contacts where first_name = 'fk') as fk, (select id from contacts where first_name = 'ak') as ak,
       (select id from opportunities) as fd;
grant select on fx to authenticated, service_role;
create temp table claimed (id bigint, client_id bigint, locked_until timestamptz);
grant select, insert, delete on claimed to service_role;

-- done_as_task(): client_message_done(..., 'task', ...) twice with the claimed lock; how many tasks carry the message's engine_key
create function pg_temp.done_as_task() returns int language plpgsql as $$
declare c claimed;
begin
  select * into c from claimed limit 1;
  perform client_message_done(c.client_id, c.id, c.locked_until, 'task', null, 'NO_CONSENT');
  perform client_message_done(c.client_id, c.id, c.locked_until, 'task', null, 'NO_CONSENT');
  return (select count(*)::int from tasks t where t.engine_key = 'client_message:' || c.id);
end;
$$;
grant execute on function pg_temp.done_as_task() to service_role;

-- ---------------------------------------------------------------- the table

select throws_ok($$insert into client_messages (client_id, contact_id, template, content_class, "values", fallback_title, due_at)
                   select f, fk, 'status_update', 'status', '{"link":"https://x/d/t"}', 't', now() from fx$$,
                 '23514', null, 'a stored client message can never hold a link');
select throws_ok($$insert into client_messages (client_id, contact_id, template, content_class, "values", fallback_title, due_at)
                   select f, fk, 'status_update', 'status', '{"stip":"SSN 123-45-6789"}', 't', now() from fx$$,
                 'CR020', null, 'nor a sensitive number');
select throws_ok($$insert into client_messages (client_id, contact_id, template, content_class, fallback_title, due_at)
                   select f, fk, 'status_update', 'marketing', 't', now() from fx$$,
                 '23514', null, 'a message is status, document, stip, appointment or offer only (F2-A0: offer, two emails the gate never texts, FR80)');

-- ---------------------------------------------------------------- queue

set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select ok(client_message_queue((select f from fx), (select fk from fx), (select fd from fx), 'status_update', 'status', '{}',
                               'Send the client: An update on your file', now(), '44444444-4444-4444-4444-444444444444') is not null,
          'staff on the client can queue');
select throws_ok($$select client_message_queue((select f from fx), (select fk from fx), (select fd from fx), 'status_update', 'status', '{}', 't', now(), null)$$,
                 '23505', null, 'one status update waits per deal (review m5)');
select is((select count(*) from client_messages), 1::bigint, 'staff read their client''s messages only');
select throws_ok($$select client_message_queue((select f from fx), (select fk from fx), null, 'status_update', 'status', '{}', 't', now(),
                                                '77777777-7777-7777-7777-777777777777')$$,
                 'EN001', null, 'the fallback task goes only to someone who works on the client');
select throws_ok($$insert into client_messages (client_id, contact_id, template, content_class, fallback_title, due_at)
                   select f, fk, 'status_update', 'status', 't', now() from fx$$, '42501', null, 'members write no rows directly');
select throws_ok($$select engine_claim_client_messages(10)$$, '42501', null, 'members cannot claim');
reset role;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select client_message_queue((select a from fx), (select ak from fx), null, 'status_update', 'status', '{}', 't', now(), null)$$,
                 '22023', null, 'only a funding or credit-repair client has client messages');
reset role;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal1"}';
set local role authenticated;
select throws_ok($$select client_message_queue((select f from fx), (select fk from fx), null, 'status_update', 'status', '{}', 't', now(), null)$$,
                 '42501', null, 'queueing needs MFA');
reset role;
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","session_id":"33333333-3333-3333-3333-333333333333","aal":"aal2"}';
set local role authenticated;
select throws_ok($$select client_message_queue((select f from fx), (select fk from fx), null, 'status_update', 'status', '{}', 't', now(), null)$$,
                 '42501', null, 'an outsider cannot');
select is((select count(*) from client_messages), 0::bigint, 'an outsider reads none');
reset role;

-- ---------------------------------------------------------------- claim

set local role service_role;
insert into claimed select id, client_id, locked_until from engine_claim_client_messages(10);
select is((select count(*) from claimed), 1::bigint, 'the claim takes due messages once and skips a paused client');
select is((select count(*) from engine_claim_client_messages(10)), 0::bigint, 'a leased message is not claimed again');
select is((select array[c.client_id, x.attempts::bigint] from claimed c join client_messages x on x.id = c.id), array[(select f from fx), 1::bigint],
          'it is the funding client''s, leased once');
select ok((select locked_until between now() + interval '119 seconds' and now() + interval '121 seconds' from claimed), 'for 120 seconds');

-- ---------------------------------------------------------------- outcomes

select is(client_message_done((select client_id from claimed), (select id from claimed), now(), 'sent', null, null), false,
          'a stale lock changes nothing');
select throws_ok($$select client_message_done((select client_id from claimed), (select id from claimed), (select locked_until from claimed), 'sending', null, null)$$,
                 '22023', null, 'any other status is refused');
select throws_ok($$select client_message_done((select client_id from claimed), (select id from claimed), (select locked_until from claimed), 'held', null, 'QUIET_HOURS')$$,
                 '22023', null, 'a hold needs its time');
select is(client_message_done((select client_id from claimed), (select id from claimed), (select locked_until from claimed), 'held', null, 'QUIET_HOURS',
                              now() + interval '9 hours'), true, 'a held message is queued again');
select is((select array[status, reason_code, (due_at = now() + interval '9 hours')::text, (locked_until is null)::text, attempts::text]
           from client_messages where id = (select id from claimed)),
          array['queued', 'QUIET_HOURS', 'true', 'true', '0'], '... for the gate''s time, with its lease freed');
update client_messages set due_at = now() - interval '1 second' where id = (select id from claimed);
delete from claimed;
insert into claimed select id, client_id, locked_until from engine_claim_client_messages(10);
select is(pg_temp.done_as_task(), 1, 'a fallback makes one task, even when called twice');
select is((select array[t.title, t.contact_id::text, t.opportunity_id::text, t.assignee_user_id::text, (t.due_at <= now())::text, m.status, m.reason_code, (m.task_id = t.id)::text]
           from tasks t join client_messages m on t.engine_key = 'client_message:' || m.id),
          array['Send the client: An update on your file', (select fk from fx)::text, (select fd from fx)::text, '44444444-4444-4444-4444-444444444444',
                'true', 'task', 'NO_CONSENT', 'true'],
          'the task is F''s: its title, the contact and deal, the assignee, due now');
reset role;

-- a sent message's timeline line goes on the deal
insert into messages (client_id, contact_id, channel, direction, purpose, status, body) select f, fk, 'sms', 'out', 'transactional', 'sent', 'Hi' from fx;
insert into activities (client_id, contact_id, type, body) select client_id, contact_id, 'sms', jsonb_build_object('message_id', id) from messages;
insert into client_messages (client_id, contact_id, opportunity_id, template, content_class, fallback_title, due_at)
  select f, fk, fd, 'status_update', 'status', 'Send the client: An update on your file', now() - interval '2 hours' from fx;
set local role service_role;
delete from claimed;
insert into claimed select id, client_id, locked_until from engine_claim_client_messages(1);
select is(client_message_done((select client_id from claimed), (select id from claimed), (select locked_until from claimed), 'sent', (select id from messages), null),
          true, 'a sent message is recorded');
reset role;
select is((select opportunity_id from activities), (select fd from fx), 'and the deal''s timeline shows it');

-- ---------------------------------------------------------------- the trim and the stuck sweep

select is((select schedule || ' ' || command from cron.job where jobname = 'client-messages-trim'), '57 3 * * * select private.client_messages_trim()',
          'client messages are trimmed daily, after 5 years');
insert into messages (client_id, contact_id, channel, direction, purpose, status, body, created_at)
  select f, fk, 'sms', 'out', 'transactional', 'sending', 'Hi', now() - v.age from fx, (values (interval '16 minutes'), (interval '5 minutes')) v (age);
select private.messages_stuck_sweep();
select is((select array_agg(status || ':' || coalesce(error_code, '-') order by created_at) from messages where body = 'Hi' and status <> 'sent'),
          array['unknown:INTERRUPTED', 'sending:-'], 'a one-off message still sending after 15 minutes becomes unknown; a newer one is left');
-- EN190: the sweep takes at most 500 a run, the ids claimed once (CTE, skip locked)
insert into messages (client_id, contact_id, channel, direction, purpose, status, body, created_at)
  select f, fk, 'email', 'out', 'transactional', 'sending', 'Stuck', now() - interval '20 minutes' from fx, generate_series(1, 501);
select private.messages_stuck_sweep();
select is((select count(*) filter (where status = 'unknown') || '/' || count(*) filter (where status = 'sending') from messages where body = 'Stuck'), '500/1',
          'the sweep changes at most 500 messages a run');

select * from finish();
rollback;
