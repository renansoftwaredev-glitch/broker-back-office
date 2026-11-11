begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(32);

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

-- "Mark replied" and the daily summary's numbers (engine Task 23). Fixtures (superuser; rolled back at the end):
-- M = owner of agency 1   S = staff of agency 1, assigned to A only   M2 = owner of agency 2
-- Clients A (New York), A2 and X (in Deleted) of agency 1, C of agency 2; back-dated one day (EF10).
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'm@example.test'),
  ('22222222-2222-2222-2222-222222222222', 'm2@example.test'),
  ('44444444-4444-4444-4444-444444444444', 's@example.test');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r
  from agencies a
  join (values
    ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
    ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
    ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, timezone, created_at)
  select a.id, v.c, 'America/New_York', now() - interval '1 day'
  from agencies a join (values ('agency-1', 'A'), ('agency-1', 'A2'), ('agency-1', 'X'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
update clients set deleted_at = now(), deleted_from_status = status, status = 'archived' where name = 'X';
insert into client_assignments (agency_id, client_id, user_id)
  select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'A';
insert into contacts (client_id, first_name, created_at) select id, 'Ana', now() - interval '30 days' from clients;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'A2') as a2,
       (select id from clients where name = 'X') as x, (select id from clients where name = 'C') as c,
       (select k.id from contacts k join clients c on c.id = k.client_id where c.name = 'A') as ka,
       (select k.id from contacts k join clients c on c.id = k.client_id where c.name = 'A2') as ka2,
       (select k.id from contacts k join clients c on c.id = k.client_id where c.name = 'X') as kx,
       (select k.id from contacts k join clients c on c.id = k.client_id where c.name = 'C') as kc;
grant select on fx to authenticated, service_role;

-- ---------------------------------------------------------------- contact_mark_replied

select is((select prosecdef from pg_proc where oid = 'public.contact_mark_replied(bigint)'::regprocedure), true, 'contact_mark_replied is a definer');
select is((select proconfig from pg_proc where oid = 'public.contact_mark_replied(bigint)'::regprocedure), array['search_path=""'], 'with an empty search_path');
select is(has_function_privilege('authenticated', 'public.contact_mark_replied(bigint)', 'execute'), true, 'members may call it');
select is(has_function_privilege('anon', 'public.contact_mark_replied(bigint)', 'execute'), false, 'anon may not');
select is(has_function_privilege('service_role', 'public.contact_mark_replied(bigint)', 'execute'), false, 'the service role may not (a person presses it)');

set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
select lives_ok($$select contact_mark_replied((select ka from fx))$$, 'the owner marks a reply');
select lives_ok($$select contact_mark_replied((select ka from fx))$$, 'and presses again');
reset role;
select is((select count(*) from private.automation_events where client_id = (select a from fx) and kind = 'message.replied'), 2::bigint,
  'one message.replied per press');
select is((select array_agg(distinct source || ':' || subject_type || ':' || (subject_id = (select ka from fx))::text || ':' || (contact_id = (select ka from fx))::text)
           from private.automation_events where client_id = (select a from fx) and kind = 'message.replied'),
  array['user:contact:true:true'], 'from a person (source user), for the contact');
select is((select array_agg(distinct payload -> 'actor') from private.automation_events where client_id = (select a from fx) and kind = 'message.replied'),
  array['"11111111-1111-1111-1111-111111111111"'::jsonb], 'naming who pressed it');
select is((select count(*) from audit_log where action = 'contact.marked_replied' and client_id = (select a from fx) and object_type = 'contacts'
             and object_id = (select ka from fx)::text and actor_user_id = '11111111-1111-1111-1111-111111111111'), 2::bigint,
  'each press is audited with ids only');

set local role authenticated;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
select lives_ok($$select contact_mark_replied((select ka from fx))$$, 'staff assigned to the client may press it');
select throws_ok($$select contact_mark_replied((select ka2 from fx))$$, '42501', null, 'staff not assigned to the client may not');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal1"}';
select throws_ok($$select contact_mark_replied((select ka from fx))$$, '42501', null, 'not after MFA: refused');
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","session_id":"22222222-2222-2222-2222-222222222222","aal":"aal2"}';
select throws_ok($$select contact_mark_replied((select ka from fx))$$, '42501', null, 'the owner of another agency cannot reach the contact');
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
select throws_ok($$select contact_mark_replied((select kx from fx))$$, '42501', null, 'a client in Deleted is out of reach (EN100)');
select throws_ok($$select contact_mark_replied(-1)$$, '42501', null, 'a contact that does not exist is out of reach');
reset role;
select is((select count(*) from private.automation_events where kind = 'message.replied'), 3::bigint, 'the refused presses emitted nothing');

-- ---------------------------------------------------------------- client_daily_digest

-- The day of the summary is Tuesday 2026-02-10 in New York (standard time all month): "yesterday" is Monday the 9th, "today" the 10th
-- (local midnights).
insert into contacts (client_id, first_name, created_at, imported_at)
  select (select a from fx), 'lead', v.at, v.imp
  from (values
    ('2026-02-09 00:01-05'::timestamptz, null::timestamptz), -- yesterday: a lead
    ('2026-02-09 23:59-05', null),                           -- yesterday: a lead
    ('2026-02-08 23:59-05', null),                           -- the day before: not counted
    ('2026-02-10 00:01-05', null),                           -- today: not counted
    ('2026-02-09 12:00-05', now())) v (at, imp);             -- imported: not a lead
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients where name in ('A', 'X');
insert into pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'new', 'New' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, name, value_cents, status, closed_at)
  select p.client_id, p.id, s.id, 'deal', v.cents, v.st, v.closed
  from pipelines p join pipeline_stages s on s.pipeline_id = p.id
  cross join (values
    (120000, 'won', '2026-02-09 12:00-05'::timestamptz), -- yesterday
    (500, 'won', '2026-02-09 23:30-05'),                 -- yesterday
    (9000, 'won', '2026-02-10 08:00-05'),                -- today: not yet
    (7000, 'lost', '2026-02-09 12:00-05'),               -- lost
    (3000, 'open', null)) v (cents, st, closed)
  where p.client_id = (select a from fx);
insert into tasks (client_id, title, due_at, done_at)
  select (select a from fx), 'task', v.due, v.done
  from (values
    ('2026-02-10 09:00-05'::timestamptz, null::timestamptz), -- due today
    ('2026-02-10 23:59-05', null),                           -- due today
    ('2026-02-11 00:01-05', null),                           -- tomorrow: not counted
    ('2026-02-10 10:00-05', now()),                          -- done: not counted
    ('2026-02-09 10:00-05', null),                           -- overdue
    ('2026-01-01 10:00-05', null),                           -- overdue
    ('2026-02-08 10:00-05', now()),                          -- done: not overdue
    (null, null)) v (due, done);                             -- no due time: neither
-- the client in Deleted has a lead yesterday, which no summary reports
insert into contacts (client_id, first_name, created_at) select (select x from fx), 'lead', '2026-02-09 12:00-05';
-- Task 101: money in yesterday (net of what was refunded of it since) and the replies waiting now
insert into payments (client_id, provider, provider_payment_id, amount_cents, refunded_cents, status, paid_at)
  select (select a from fx), 'manual', v.ref, v.cents, v.refunded, v.st, v.paid
  from (values
    ('p1', 10000, 2500, 'partially_refunded', '2026-02-09 09:00-05'::timestamptz), -- yesterday: 75.00 net
    ('p2', 4000, 0, 'succeeded', '2026-02-09 23:59-05'),                          -- yesterday: 40.00
    ('p3', 3000, 3000, 'refunded', '2026-02-09 12:00-05'),                        -- yesterday, all given back: 0
    ('p4', 9000, 0, 'succeeded', '2026-02-10 00:01-05'),                          -- today: not yet
    ('p5', 5000, 0, 'failed', null)) v (ref, cents, refunded, st, paid);          -- failed: not money in
insert into conversations (client_id, contact_id, last_at, last_direction, last_channel, archived_at)
  select k.client_id, k.id, now(), v.dir, 'sms', v.archived
  from (select client_id, id, row_number() over (order by id) as n from contacts where client_id = (select a from fx)) k
  join (values (1, 'in', null::timestamptz), (2, 'in', null), (3, 'out', null), (4, 'in', now())) v (n, dir, archived) on v.n = k.n;

select is((select prosecdef from pg_proc where oid = 'public.client_daily_digest(bigint, date)'::regprocedure), false, 'client_daily_digest runs as its caller');
select is((select proconfig from pg_proc where oid = 'public.client_daily_digest(bigint, date)'::regprocedure), array['search_path=""'], 'with an empty search_path');
select is(has_function_privilege('service_role', 'public.client_daily_digest(bigint, date)', 'execute'), true, 'the engine (service role) may call it');
select is(has_function_privilege('authenticated', 'public.client_daily_digest(bigint, date)', 'execute'), false, 'members may not');
select is(has_function_privilege('anon', 'public.client_daily_digest(bigint, date)', 'execute'), false, 'anon may not');

set local role service_role;
select results_eq($$select * from client_daily_digest((select a from fx), '2026-02-10')$$,
  $$values (2, 2, 120500::bigint, 2, 2, 11500::bigint, 2)$$,
  'yesterday''s leads, won deals and money in, today''s open tasks and the open ones already late, in the client''s own day, and the replies waiting');
select results_eq($$select collected_cents from client_daily_digest((select a from fx), '2026-02-11')$$,
  $$values (9000::bigint)$$, 'Task 101: money in is the day''s, net of refunds');
select is((select pg_get_function_result('public.client_daily_digest(bigint, date)'::regprocedure)),
  'TABLE(new_leads integer, deals_won integer, won_cents bigint, tasks_due integer, tasks_overdue integer, collected_cents bigint, replies_waiting integer)',
  'Task 101: one function, its columns as the step reads them');
select results_eq($$select new_leads, deals_won, won_cents from client_daily_digest((select a from fx), '2026-02-11')$$,
  $$values (1, 1, 9000::bigint)$$, 'the next day counts the next day');
select results_eq($$select tasks_due, tasks_overdue from client_daily_digest((select a from fx), '2026-02-11')$$,
  $$values (1, 4)$$, 'and what was due on the 10th is late on the 11th');
select results_eq($$select * from client_daily_digest((select c from fx), '2026-02-10')$$,
  $$values (0, 0, 0::bigint, 0, 0, 0::bigint, 0)$$, 'a client with nothing gets all zeros');
select is((select count(*) from client_daily_digest((select x from fx), '2026-02-10')), 0::bigint, 'a client in Deleted gets no row (EN100)');
select is((select count(*) from client_daily_digest(-1, '2026-02-10')), 0::bigint, 'nor does a client that does not exist');
reset role;

-- a client in another zone counts its own midnights: in Los Angeles every instant above is three hours earlier on the clock, so the lead at
-- 00:01 New York time on the 9th falls on the 8th and the one at 00:01 on the 10th on the 9th; the task due at 00:01 on the 11th is due on the 10th
update clients set timezone = 'America/Los_Angeles' where id = (select a from fx);
set local role service_role;
select results_eq($$select new_leads, tasks_due, tasks_overdue from client_daily_digest((select a from fx), '2026-02-10')$$,
  $$values (2, 3, 2)$$, 'in Los Angeles, Los Angeles midnights');
reset role;

select * from finish();
rollback;
