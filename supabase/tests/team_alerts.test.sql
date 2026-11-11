begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(45);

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

-- Team alerts in the app (engine Task 82, ruling EN136: no texts to the team yet): the notifications table and who reads it (a member, their
-- own alerts, of clients they reach), notification_add (the engine's: once per step key, the same text from the same workflow within
-- 10 minutes shown once with a count, at most 50 a member an hour a client and the rest in one line, nothing for a Deleted client or a
-- member who no longer reaches it, the stored text redacted), engine_assigned_member (the deal's or the contact's owner, while they reach
-- the client) and the daily trim.
-- Fixtures (superuser; rolled back at the end), clients back-dated one day (EF10):
-- M = owner of agency 1 (client A)   S = staff of agency 1, assigned to A   S0 = staff of agency 1, no assignment   M2 = owner of agency 2 (C)
-- kS: A's contact owned by S; kZ: owned by S0; kN: no owner. dM: A's deal owned by M (contact kN); dN: a deal with no owner (contact kS).
insert into auth.users (id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444'),
  ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, created_at)
  select a.id, v.c, now() - interval '1 day' from agencies a join (values ('agency-1', 'A'), ('agency-2', 'C')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c where c.name = 'A';
insert into contacts (client_id, first_name, owner_user_id)
  select c.id, v.f, v.o::uuid from clients c
  join (values ('kS', '44444444-4444-4444-4444-444444444444'), ('kZ', '66666666-6666-6666-6666-666666666666'), ('kN', null)) v (f, o) on true
  where c.name = 'A';
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients where name = 'A';
insert into pipeline_stages (client_id, pipeline_id, key, name) select client_id, id, 'new', 'New' from pipelines;
insert into opportunities (client_id, pipeline_id, stage_id, contact_id, name, owner_user_id)
  select p.client_id, p.id, s.id, k.id, v.n, v.o::uuid
  from pipelines p join pipeline_stages s on s.pipeline_id = p.id
  join (values ('dM', 'kN', '11111111-1111-1111-1111-111111111111'), ('dN', 'kS', null)) v (n, k, o) on true
  join contacts k on k.first_name = v.k;

create temp table fx as
select (select id from clients where name = 'A') as a, (select id from clients where name = 'C') as c,
       (select id from contacts where first_name = 'kS') as ks, (select id from contacts where first_name = 'kZ') as kz,
       (select id from contacts where first_name = 'kN') as kn,
       (select id from opportunities where name = 'dM') as dm, (select id from opportunities where name = 'dN') as dn,
       '11111111-1111-1111-1111-111111111111'::uuid as m, '44444444-4444-4444-4444-444444444444'::uuid as s,
       '66666666-6666-6666-6666-666666666666'::uuid as s0, '22222222-2222-2222-2222-222222222222'::uuid as m2;
grant select on fx to authenticated, service_role;

-- add(user, text, key, workflow): notification_add for client A as the engine (service_role) calls it
create function pg_temp.add(p_user uuid, p_text text, p_key text, p_workflow bigint default 7) returns void language sql as $$
  select public.notification_add((select a from fx), p_user, p_text, '/clients/' || (select a from fx) || '/contacts/1', p_key, p_workflow);
$$;
grant execute on function pg_temp.add(uuid, text, text, bigint) to service_role;
-- the member's alerts in A as "text×repeats", oldest first
create function pg_temp.alerts(p_user uuid) returns text language sql as $$
  select coalesce(string_agg(text || '×' || repeats, ' | ' order by id), '') from public.notifications where user_id = p_user and client_id = (select a from fx);
$$;
grant execute on function pg_temp.alerts(uuid) to service_role;

-- ---------------------------------------------------------------- the table

select throws_ok($$insert into notifications (client_id, user_id, text, engine_key) select a, s, repeat('x', 301), 'k' from fx$$, '23514', null,
  'an alert''s text is at most 300 characters');
select throws_ok($$insert into notifications (client_id, user_id, text, link, engine_key) select a, s, 'Hi', 'https://elsewhere.test/x', 'k' from fx$$, '23514', null,
  'an alert links only to a page of a client in the app');
select is((select count(*) from pg_indexes where schemaname = 'public' and tablename = 'notifications' and indexdef like '%(user_id)%'), 1::bigint,
  'user_id has an index');
select ok(not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'agency_members' and column_name like 'alert%'),
  'no alert phone is stored for anyone: texts to the team are not built (EN136)');

-- ---------------------------------------------------------------- notification_add: once, de-duplicated, capped (the engine)

set local role service_role;
select lives_ok($$select pg_temp.add((select s from fx), 'New lead: Ana', 'run1:n1:1:s')$$, 'the engine adds an alert for a member of the client');
select pg_temp.add((select s from fx), 'New lead: Ana', 'run1:n1:1:s');
select is(pg_temp.alerts((select s from fx)), 'New lead: Ana×1', 'a retried step adds nothing: one alert per step key');
reset role;
update notifications set read_at = now();
set local role service_role;
select pg_temp.add((select s from fx), 'New lead: Ana', 'run2:n1:1:s');
select is(pg_temp.alerts((select s from fx)), 'New lead: Ana×2', 'the same text from the same workflow within 10 minutes is one alert with a count');
select is((select count(*) from notifications where user_id = (select s from fx) and read_at is null), 1::bigint, '... and it is unread again');
select pg_temp.add((select s from fx), 'New lead: Ana', 'run3:n1:1:s', 8);
select pg_temp.add((select s from fx), 'New lead: Bo', 'run4:n1:1:s');
select is(pg_temp.alerts((select s from fx)), 'New lead: Ana×2 | New lead: Ana×1 | New lead: Bo×1', 'another workflow, or another text, is its own alert');
reset role;
update notifications set created_at = now() - interval '11 minutes' where user_id = (select s from fx);
set local role service_role;
select pg_temp.add((select s from fx), 'New lead: Bo', 'run5:n1:1:s');
select is(pg_temp.alerts((select s from fx)), 'New lead: Ana×2 | New lead: Ana×1 | New lead: Bo×1 | New lead: Bo×1', 'after 10 minutes the same text is a new alert');
select pg_temp.add((select s0 from fx), 'New lead: Ana', 'run1:n1:1:s0');
select is(pg_temp.alerts((select s0 from fx)), '', 'a member who does not reach the client gets no alert');
select throws_ok($$select public.notification_add((select a from fx), (select s from fx), 'Hi', '/clients/' || (select c from fx) || '/contacts/1', 'x1')$$, '22023', null,
  'an alert links only to a page of its own client');
select throws_ok($$select public.notification_add((select a from fx), (select s from fx), '   ', null, 'x2')$$, '22023', null, 'an alert has words');
select pg_temp.add((select m from fx), 'SSN 123-45-6789, card 4111 1111 1111 1111, file https://app.test/d/' || repeat('A', 43), 'red:1');
select is((select text ~ '6789|1111|AAAA' from notifications where engine_key = 'red:1'), false,
  'the stored text never holds an SSN, a card number or a link token');
select is((select link from notifications where engine_key = 'red:1'), '/clients/' || (select a from fx) || '/contacts/1', 'the alert keeps its link in the app');
-- review M3: unsubscribe and review link tokens are masked too (private.redact_text, every caller)
select pg_temp.add((select m from fx), 'Opt out: https://app.test/u/eyJjIjoxfQ.' || repeat('B', 43) || ' review /r/eyJjIjoxfQ.' || repeat('C', 43), 'red:2');
select is((select text from notifications where engine_key = 'red:2'), 'Opt out: [unsubscribe link] review [review link]',
  'the stored text never holds an unsubscribe or a review link token');
-- review M1: the same text from the same workflow merges only for the same page; another lead's alert stays its own, with its own link
select public.notification_add((select a from fx), (select m from fx), 'Same words', '/clients/' || (select a from fx) || '/contacts/1', 'link:1');
select public.notification_add((select a from fx), (select m from fx), 'Same words', '/clients/' || (select a from fx) || '/contacts/2', 'link:2');
select is((select string_agg(link || '×' || repeats, ' | ' order by id) from notifications where text = 'Same words'),
  '/clients/' || (select a from fx) || '/contacts/1×1 | /clients/' || (select a from fx) || '/contacts/2×1', 'the same text with another link is another alert');
select public.notification_add((select a from fx), (select m from fx), 'Same words', '/clients/' || (select a from fx) || '/contacts/2', 'link:3');
select is((select repeats from notifications where text = 'Same words' and link like '%/contacts/2'), 2, 'the same text and link is one alert with a count');
select is((select count(*) from notifications where text = 'Same words'), 2::bigint, '... and no third row');
-- the cap: M has 4 alerts this hour; 46 more fill it, and the 47th and 48th go into one line
do $$ begin for i in 1..48 loop perform pg_temp.add((select m from fx), 'Lead ' || i, 'cap:' || i); end loop; end $$;
select is((select count(*) from notifications where user_id = (select m from fx) and engine_key not like 'more:%'), 50::bigint,
  'at most 50 alerts a member an hour for a client');
select is((select repeats || ' ' || (read_at is null) from notifications where user_id = (select m from fx) and engine_key like 'more:%'), '2 true',
  'the rest are counted in one line');
select pg_temp.add((select m from fx), 'Lead 49', 'cap:49');
select is((select count(*) from notifications where user_id = (select m from fx)), 51::bigint, '... which stays one line');
reset role;
update clients set deleted_at = now(), deleted_from_status = 'active', status = 'archived' where name = 'C';
set local role service_role;
select public.notification_add((select c from fx), (select m2 from fx), 'Hi', null, 'gone:1');
select is((select count(*) from notifications where client_id = (select c from fx)), 0::bigint, 'a client in Deleted gets no alerts');

-- ---------------------------------------------------------------- engine_assigned_member

select is(public.engine_assigned_member((select a from fx), (select ks from fx), null), (select s from fx), 'the contact''s owner is the assigned person');
select is(public.engine_assigned_member((select a from fx), (select kn from fx), (select dm from fx)), (select m from fx), 'for a deal, the deal''s owner');
select is(public.engine_assigned_member((select a from fx), (select kz from fx), null), null, 'an owner who no longer reaches the client is nobody');
select is(public.engine_assigned_member((select a from fx), (select kn from fx), null), null, 'a contact with no owner has nobody');
select is(public.engine_assigned_member((select a from fx), (select ks from fx), (select dn from fx)), null, 'a deal with no owner has nobody');
select is(public.engine_assigned_member((select c from fx), (select ks from fx), null), null, 'another client''s contact has nobody');
reset role;

select is(
  (select array_agg(has_function_privilege(r, f, 'execute') order by f, r)
   from unnest(array['public.notification_add(bigint, uuid, text, text, text, bigint)', 'public.engine_assigned_member(bigint, bigint, bigint)']) f,
        unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, true, false, false, true], 'notification_add and engine_assigned_member are the engine''s only');
select is(
  (select count(*) from pg_proc p
   where p.oid in ('public.notification_add(bigint, uuid, text, text, text, bigint)'::regprocedure, 'public.engine_assigned_member(bigint, bigint, bigint)'::regprocedure,
                   'private.alerts_trim()'::regprocedure)
     and p.prosecdef = (p.proname <> 'alerts_trim') and p.proconfig @> array['search_path=""']),
  3::bigint, 'the functions have an empty search_path; the engine''s two are definers');

-- ---------------------------------------------------------------- members read their own alerts and mark them read

-- S has 4 alerts in A and M 51; one more of S0 in A, a client S0 does not reach
insert into notifications (client_id, user_id, text, engine_key) select a, s0, 'Hidden', 'fx:s0' from fx;
update clients set deleted_at = null, deleted_from_status = null, status = 'active' where name = 'C';
insert into notifications (client_id, user_id, text, engine_key) select c, m2, 'Theirs', 'fx:m2' from fx;
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal2"}';
set local role authenticated;
select is((select count(*) from notifications), 4::bigint, 'a member reads only their own alerts');
select is((select count(*) from notifications where read_at is null), 4::bigint, 'all unread');
select lives_ok($$update notifications set read_at = now() where read_at is null$$, 'a member marks their alerts read');
select is((select count(*) from notifications where read_at is null), 0::bigint, '... all of them, in one go');
select throws_ok($$update notifications set text = 'x'$$, '42501', null, 'alerts cannot be edited, only marked read');
select throws_ok($$insert into notifications (client_id, user_id, text, engine_key) select a, s, 'x', 'mine' from fx$$, '42501', null, 'members add no alerts');
select throws_ok($$delete from notifications$$, '42501', null, 'members delete no alerts');
reset role;
select is((select count(*) from notifications where user_id = (select m from fx) and read_at is not null), 0::bigint, 'nobody marks another member''s alerts read');
set local request.jwt.claims = '{"sub":"44444444-4444-4444-4444-444444444444","session_id":"44444444-4444-4444-4444-444444444444","aal":"aal1"}';
set local role authenticated;
select is((select count(*) from notifications), 0::bigint, 'without MFA a member reads no alerts');
reset role;
set local request.jwt.claims = '{"sub":"66666666-6666-6666-6666-666666666666","session_id":"66666666-6666-6666-6666-666666666666","aal":"aal2"}';
set local role authenticated;
select is((select count(*) from notifications), 0::bigint, 'an alert of a client the member no longer reaches is hidden');
reset role;
update clients set deleted_at = now(), deleted_from_status = 'active', status = 'archived' where name = 'A';
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","session_id":"11111111-1111-1111-1111-111111111111","aal":"aal2"}';
set local role authenticated;
select is((select count(*) from notifications), 0::bigint, 'alerts of a client in Deleted are hidden');
reset role;

-- ---------------------------------------------------------------- the daily trim

select is((select schedule || ' ' || command from cron.job where jobname = 'alerts-trim'), '47 3 * * * select private.alerts_trim()', 'old alerts are trimmed daily');
update notifications set last_at = now() - interval '14 months' where engine_key = 'fx:m2';
update private.notification_keys set created_at = now() - interval '8 days' where engine_key = 'run1:n1:1:s';
select private.alerts_trim();
select is((select count(*) from notifications where engine_key in ('fx:m2', 'fx:s0')), 1::bigint, 'an alert older than 13 months is removed, a newer one stays');
select is((select count(*) from private.notification_keys where engine_key like 'run%:n1:1:s'), 4::bigint, 'step keys are kept 7 days');

select * from finish();
rollback;
