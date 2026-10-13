begin;
create extension if not exists pgtap with schema extensions;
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

-- Task 81: a workflow's sending hours ("Mon–Fri 9 to 5"): private.window_open_at answers null inside the window, else the next opening,
-- in the zone given; public.engine_window_open_at is the engine's wrapper (service role, the client's zone when none is given).
-- Fixtures (superuser; rolled back at the end): client A (America/Chicago, back-dated).
insert into agencies (name) values ('agency-1');
insert into clients (agency_id, name, timezone, created_at) select id, 'A', 'America/Chicago', now() - interval '1 day' from agencies;

select is(private.window_open_at('{1,2,3,4,5}', '09:00', '17:00', 'America/Chicago', '2026-10-17 15:00Z'), '2026-10-19 14:00:00+00', 'Mon–Fri 9–5 Chicago: Saturday 10:00 opens Monday 09:00');
select is(private.window_open_at('{1,2,3,4,5}', '09:00', '17:00', 'America/Chicago', '2026-10-14 15:00Z'), null, 'inside the window is null');
select is(private.window_open_at('{1,2,3,4,5}', '09:00', '17:00', 'America/Chicago', '2026-03-06 23:30Z'), '2026-03-09 14:00:00+00', 'Friday 17:30 before spring-forward opens Monday 09:00 CDT');
select ok(not has_function_privilege('authenticated', 'public.engine_window_open_at(bigint,jsonb,text,timestamptz)', 'execute'), 'the wrapper is for the service role only');

select is(private.window_open_at('{1,2,3,4,5}', '09:00', '17:00', 'America/Chicago', '2026-10-14 22:00Z'), '2026-10-15 14:00:00+00', 'the end itself is outside: Wednesday 17:00 opens Thursday 09:00');
select is(private.window_open_at('{1,2,3,4,5}', '09:00', '17:00', 'America/Chicago', '2026-10-14 12:00Z'), '2026-10-14 14:00:00+00', 'before the start on an open day opens the same day');
select is(private.window_open_at('{3}', '09:00', '17:00', 'America/Chicago', '2026-10-14 23:00Z'), '2026-10-21 14:00:00+00', 'one day a week, just past its end: the same weekday next week');
select throws_ok($$ select private.window_open_at('{}', '09:00', '17:00', 'America/Chicago', now()) $$, '22023', null, 'a window with no day is refused');
select throws_ok($$ select private.window_open_at('{1}', '17:00', '09:00', 'America/Chicago', now()) $$, '22023', null, 'an end before the start is refused');

select is(public.engine_window_open_at((select id from clients), '{"weekdays":[1,2,3,4,5],"start":"09:00","end":"17:00"}', null, '2026-10-17 15:00Z'),
          '2026-10-19 14:00:00+00', 'no zone given: the client''s');
select is(public.engine_window_open_at((select id from clients), '{"weekdays":[1,2,3,4,5],"start":"09:00","end":"17:00"}', 'America/Los_Angeles', '2026-10-17 15:00Z'),
          '2026-10-19 16:00:00+00', 'the contact''s zone when given');

select ok(has_function_privilege('service_role', 'public.engine_window_open_at(bigint,jsonb,text,timestamptz)', 'execute')
          and not has_function_privilege('anon', 'public.engine_window_open_at(bigint,jsonb,text,timestamptz)', 'execute')
          and (select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid = 'public.engine_window_open_at(bigint,jsonb,text,timestamptz)'::regprocedure),
          'the wrapper: the service role executes it, a definer with an empty search_path');
select ok(not has_function_privilege('service_role', 'private.window_open_at(int[],time,time,text,timestamptz)', 'execute')
          and not has_function_privilege('authenticated', 'private.window_open_at(int[],time,time,text,timestamptz)', 'execute')
          and (select proconfig @> array['search_path=""'] from pg_proc where oid = 'private.window_open_at(int[],time,time,text,timestamptz)'::regprocedure),
          'the private function: no API role executes it, empty search_path');

select * from finish();
rollback;
