begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_ai_rules.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(7);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 16 fix round 1 (review M2, ruling T16-b): public.grant_source_state, a source's state and last success for any agency member,
-- so staff read "Award records from USAspending could not be refreshed since <date>" too. Only those two values: never the error code, the
-- reason or the setup (ruling T24-d). Fixtures (superuser; rolled back): agency A with staff AS; 6666 is a session in no agency.
insert into auth.users (id) values ('55555555-5555-5555-5555-555555555555'), ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-a');
insert into agency_members (agency_id, user_id, role) select id, '55555555-5555-5555-5555-555555555555', 'staff' from agencies where name = 'agency-a';
update grant_sources set status = 'failing', status_reason = 'raw reason', last_error_code = 'http_503', last_success_at = '2026-11-10T17:00:00Z' where key = 'usaspending';

create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated;

select is(pg_get_function_result('public.grant_source_state(text)'::regprocedure), 'TABLE(status text, last_success_at timestamp with time zone)',
  'it returns the state and the last success only: no error code, reason or setup');
select is((select array[p.prosecdef::text, array_to_string(p.proconfig, ',')] from pg_proc p where p.oid = 'public.grant_source_state(text)'::regprocedure),
  array['true', 'search_path=""'], 'security definer, with search_path empty');
select is(array[has_function_privilege('authenticated', 'public.grant_source_state(text)', 'execute'), has_function_privilege('anon', 'public.grant_source_state(text)', 'execute')],
  array[true, false], 'members call it; anonymous may not');

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is((select count(*)::int from grant_sources), 0, 'staff still read no grant_sources row (the table stays owners'' and admins'')');
select results_eq($$select status, last_success_at from public.grant_source_state('usaspending')$$,
  $$values ('failing'::text, '2026-11-10T17:00:00Z'::timestamptz)$$, 'staff read USAspending failing, and since when');
select is((select count(*)::int from public.grant_source_state('no_such_source')), 0, 'an unknown source is no row');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is((select count(*)::int from public.grant_source_state('usaspending')), 0, 'a session in no agency reads nothing');
reset role;

select * from finish();
rollback;
