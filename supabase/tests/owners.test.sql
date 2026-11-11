begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(31);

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

-- Owners and task edits (Task 86, ruling EN157): owner_guard (a member may make only someone who reaches the client an owner or a task's
-- assignee), the timeline lines of an owner change and a task edit, and search_contacts' owner filter.
-- Fixtures (superuser; rolled back at the end), clients back-dated one day:
-- M = owner of agency 1 (clients A and B)   S = staff of agency 1, assigned to A only   S0 = staff of agency 1, no assignment
-- M2 = owner of agency 2 (client C)
-- kA, kA2: A's contacts (kA2 owned by S0, an owner who has left); kB: B's contact; dA: A's deal on kA; tA: an open task on kA and dA;
-- tDone: a done task on kA.
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'm@example.test'),
  ('22222222-2222-2222-2222-222222222222', 'm2@example.test'),
  ('44444444-4444-4444-4444-444444444444', 's@example.test'),
  ('66666666-6666-6666-6666-666666666666', 's0@example.test');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, created_at)
  select a.id, v.c, now() - interval '1 day' from agencies a join (values ('agency-1', 'A'), ('agency-1', 'B'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c where c.name = 'A';
insert into contacts (client_id, first_name, owner_user_id)
  select c.id, v.f, v.o::uuid from clients c
  join (values ('A', 'kA', null), ('A', 'kA2', '66666666-6666-6666-6666-666666666666'), ('B', 'kB', null)) v (cl, f, o) on v.cl = c.name;
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients where name = 'A';
insert into pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'new', 'New' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name)
  select p.client_id, p.id, s.id, k.id, 'dA' from pipelines p join pipeline_stages s on s.pipeline_id = p.id join contacts k on k.first_name = 'kA';
insert into tasks (client_id, contact_id, opportunity_id, title, done_at)
  select o.client_id, o.contact_id, o.id, v.t, v.d from opportunities o cross join (values ('tA', null::timestamptz), ('tDone', now())) v (t, d);

create temp table fx as
select (select id from clients where name = 'A') as a,
       (select id from contacts where first_name = 'kA') as ka, (select id from contacts where first_name = 'kA2') as ka2,
       (select id from contacts where first_name = 'kB') as kb, (select id from opportunities where name = 'dA') as da,
       (select id from tasks where title = 'tA') as ta, (select id from tasks where title = 'tDone') as tdone,
       '11111111-1111-1111-1111-111111111111'::uuid as m, '44444444-4444-4444-4444-444444444444'::uuid as s,
       '66666666-6666-6666-6666-666666666666'::uuid as s0, '22222222-2222-2222-2222-222222222222'::uuid as m2;
grant select on fx to authenticated;
-- the timeline texts of a contact, oldest first
create function pg_temp.lines(p_contact bigint) returns text language sql security definer as $$
  select coalesce(string_agg(body ->> 'text', ' | ' order by id), '') from public.activities where contact_id = p_contact and type = 'system';
$$;
grant execute on function pg_temp.lines(bigint) to authenticated;

-- ---------------------------------------------------------------- the functions

select ok(not has_function_privilege('authenticated', 'private.owner_guard()', 'execute')
          and not has_function_privilege('authenticated', 'private.owner_timeline()', 'execute')
          and not has_function_privilege('authenticated', 'private.task_timeline()', 'execute')
          and not has_function_privilege('authenticated', 'private.member_words(uuid)', 'execute'),
  'members cannot call the owner and timeline functions');
select ok((select bool_and(prosecdef) from pg_proc where oid in ('private.owner_guard()'::regprocedure, 'private.owner_timeline()'::regprocedure,
                                                                 'private.task_timeline()'::regprocedure)),
  'the trigger functions are security definer');

-- ---------------------------------------------------------------- a contact's owner, as S (staff on A)

set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;

select lives_ok($$update contacts set owner_user_id = (select m from fx) where id = (select ka from fx)$$, 'staff on the client can make its agency owner the owner');
select is((select owner_user_id from contacts where id = (select ka from fx)), (select m from fx), 'the owner is saved');
select is(pg_temp.lines((select ka from fx)), 'Owner changed to m@example.test', 'the timeline says who the owner is now');
select is((select actor_user_id from activities where contact_id = (select ka from fx) and type = 'system'), (select s from fx), 'the line names who changed it');
select throws_ok($$update contacts set owner_user_id = (select s0 from fx) where id = (select ka from fx)$$, 'CR038', null,
  'staff of the agency not assigned to the client cannot be its owner');
select throws_ok($$update contacts set owner_user_id = (select m2 from fx) where id = (select ka from fx)$$, 'CR038', null,
  'a member of another agency cannot be the owner');
select throws_ok($$insert into contacts (client_id, first_name, owner_user_id) select a, 'new', s0 from fx$$, 'CR038', null,
  'a new contact cannot be given an owner who does not reach the client either');
select lives_ok($$update contacts set owner_user_id = null where id = (select ka from fx)$$, 'the owner can be removed');
select is(pg_temp.lines((select ka from fx)), 'Owner changed to m@example.test | Owner removed', 'the timeline says the owner was removed');
select lives_ok($$update contacts set first_name = 'kA2 renamed', owner_user_id = owner_user_id where id = (select ka2 from fx)$$,
  'a contact whose owner has left can still be edited, the owner left as it is');
select is((select count(*) from activities where contact_id = (select ka2 from fx)), 0::bigint, 'an owner left as it is writes no line');

-- B is not S's client: row-level security gives S no row to change
select is((select count(*) from (select 1 from contacts where id = (select kb from fx)) x), 0::bigint, 'staff do not see a client they are not assigned to');
update contacts set owner_user_id = (select s from fx) where id = (select kb from fx);

-- ---------------------------------------------------------------- a deal's owner

select throws_ok($$update opportunities set owner_user_id = (select s0 from fx) where id = (select da from fx)$$, 'CR038', null,
  'a deal''s owner must reach the client too');
select lives_ok($$update opportunities set owner_user_id = (select s from fx) where id = (select da from fx)$$, 'staff can make themselves a deal''s owner');
select is((select array[body ->> 'text', (opportunity_id = (select da from fx))::text] from activities where opportunity_id = (select da from fx) and type = 'system'),
  array['Deal owner changed to s@example.test', 'true'], 'the deal''s history, and its contact''s timeline, say who owns the deal');

-- ---------------------------------------------------------------- task edits

select throws_ok($$update tasks set assignee_user_id = (select s0 from fx) where id = (select ta from fx)$$, 'CR038', null,
  'a task cannot be given to someone who does not reach the client');
select lives_ok($$update tasks set title = 'Call back', due_at = '2026-12-01T15:00:00Z', assignee_user_id = (select m from fx) where id = (select ta from fx)$$,
  'staff can edit an open task''s title, due date and assignee');
select is((select body ->> 'text' from activities where type = 'system' and body ->> 'text' like 'Task%' order by id desc limit 1),
  'Task edited: Call back (title, due date changed, assigned to m@example.test)', 'the timeline says what changed on the task');
select lives_ok($$update tasks set due_at = null, assignee_user_id = null where id = (select ta from fx)$$, 'the due date and the assignee can be cleared');
select is((select body ->> 'text' from activities where type = 'system' and body ->> 'text' like 'Task%' order by id desc limit 1),
  'Task edited: Call back (due date removed, nobody assigned)', 'the timeline says they were cleared');
update tasks set title = 'tDone renamed' where id = (select tdone from fx);
select is((select count(*) from activities where body ->> 'text' like '%tDone%'), 0::bigint, 'a done task writes no edit line');
select lives_ok($$insert into tasks (client_id, contact_id, title, assignee_user_id) select a, ka, 'For a deal owner who left', s0 from fx$$,
  'a new task is not checked here (a deal''s owner who has left may get one; the app checks the person a member picks)');

-- ---------------------------------------------------------------- the contacts list's owner filter

update contacts set owner_user_id = (select s from fx) where id = (select ka from fx);
insert into contacts (client_id, first_name) select a, 'kNone' from fx;
select is((select array_agg(first_name order by id) from search_contacts((select a from fx), '', '', 0, (select s from fx))), array['kA'],
  'the list can show one person''s contacts');
select is((select array_agg(first_name order by id) from search_contacts((select a from fx), '', '', 0, null, true)), array['kNone'],
  'and the contacts with no owner');
reset role;
select is((select owner_user_id from search_contacts((select a from fx), 'kA', '', 0) where first_name = 'kA'), (select s from fx),
  'each row carries its owner, and the old four arguments still work');

-- ---------------------------------------------------------------- outside a member's session

select is((select owner_user_id from contacts where id = (select kb from fx)), null, 'the update S sent for a client they do not reach changed nothing');
select lives_ok($$update contacts set owner_user_id = (select s0 from fx) where id = (select kb from fx)$$,
  'the engine and the server''s own code are not checked here (they check reach themselves)');

-- a rule's own change of a task (the document reminder's recount, fired by a request's status) writes no "Task edited" line; a
-- member's direct edit still does (above) (review I1)
insert into document_links (client_id, contact_id, token_hash, expires_at) select a, ka, sha256('owners'::bytea), now() + interval '1 day' from fx;
insert into tasks (client_id, contact_id, title) select a, ka, 'Reminder' from fx;
select set_config('trifecta.link_reminder', (select max(id) from document_links)::text, true);
update document_links set reminder_task_id = (select id from tasks where title = 'Reminder') where id = (select max(id) from document_links);
select set_config('trifecta.link_reminder', '', true);
insert into document_requests (client_id, link_id, kind, position, title, class)
  select a, (select max(id) from document_links), 'document', 1, 'Bank statements', 'bank_statement' from fx;
update document_requests set status = 'received' where title = 'Bank statements';
select is((select title from tasks t join document_links l on l.reminder_task_id = t.id), 'Documents still missing: 0 of 1',
  'the reminder recount retitled its task');
select is((select count(*) from activities where body ->> 'text' like 'Task edited: Documents%'), 0::bigint,
  'and wrote no "Task edited" line: nobody edited it');

select * from finish();
rollback;
