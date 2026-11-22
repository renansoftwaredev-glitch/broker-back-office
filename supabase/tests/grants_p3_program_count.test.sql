begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_ai_rules.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(16);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 44 (spec §12.2, §15.7, §16.1; task-44-carries.md carry 4): public.grant_program_queue_count, the menu's count on Programs to
-- verify: the agency's leads new or in review, plus its approved programs whose official page was flagged and that are not retired. Any staff of
-- the client's agency who reaches the client gets it (grant_review_counts stays owners and admins only); anyone else gets 0. Fixtures
-- (superuser; rolled back): agency A has AO (owner), AA (admin), AS (staff, assigned to FA) and AU (staff, assigned to nothing) and the funding
-- client FA; agency B has BA (admin) and FB; 6666 is signed in and in no agency (the nearest a partner comes). A's leads: one new, one in review
-- (both counted), one tried and not verified, one dismissed, one a duplicate and one verified into a grant. A's programs: approved and flagged
-- (counted), approved, flagged and retired, pending and flagged, and approved with no flag. B has one new lead.
insert into auth.users (id) values ('22222222-2222-2222-2222-222222222222'), ('33333333-3333-3333-3333-333333333333'),
  ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555'), ('66666666-6666-6666-6666-666666666666'),
  ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-a'), ('agency-b');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-a', '33333333-3333-3333-3333-333333333333', 'owner'), ('agency-a', '22222222-2222-2222-2222-222222222222', 'admin'),
               ('agency-a', '55555555-5555-5555-5555-555555555555', 'staff'), ('agency-a', '77777777-7777-7777-7777-777777777777', 'staff'),
               ('agency-b', '44444444-4444-4444-4444-444444444444', 'admin')) v (n, u, r)
    on v.n = a.name;
insert into clients (agency_id, name, pack_key) select id, case name when 'agency-a' then 'FA' else 'FB' end, 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '55555555-5555-5555-5555-555555555555' from clients where name = 'FA';

insert into grant_opportunities (source_key, source_id, owner_agency_id, data_origin, retrieved_from, title, official_url, source_status, content_hash,
                                 review_state, recheck_due)
  select 'staff', v.s, a.id, 'live', 'https://example.gov', 'Program ' || v.s, 'https://example.gov/' || v.s, 'open', 'h-' || v.s, v.state,
         case v.state when 'approved' then now() + interval '7 days' end
  from agencies a cross join (values ('pc-flagged', 'approved'), ('pc-retired', 'approved'), ('pc-pending', 'pending'), ('pc-plain', 'approved'),
                                     ('pc-verified', 'pending')) v (s, state)
  where a.name = 'agency-a';
insert into grant_program_details (opportunity_id, flagged_at, flags, retired_at, retired_reason)
  select o.id, case when o.source_id in ('pc-flagged', 'pc-retired', 'pc-pending') then now() - interval '1 hour' end,
         case when o.source_id in ('pc-flagged', 'pc-retired', 'pc-pending') then '{status_word}'::text[] else '{}' end,
         case o.source_id when 'pc-retired' then now() end, case o.source_id when 'pc-retired' then 'The page now says the program ended.' end
  from grant_opportunities o where o.source_id like 'pc-%';
insert into grant_program_candidates (owner_agency_id, title, lead_url, lead_source, status, opportunity_id, tries)
  select a.id, v.t, 'https://example.org/leads/' || v.t, 'staff', v.status, (select id from grant_opportunities where source_id = v.opp), v.tries
  from agencies a join (values ('agency-a', 'lead-new', 'new', null, 0), ('agency-a', 'lead-review', 'in_review', null, 0),
                               ('agency-a', 'lead-tried', 'unverifiable', null, 1), ('agency-a', 'lead-dismissed', 'dismissed', null, 3),
                               ('agency-a', 'lead-duplicate', 'duplicate', null, 0), ('agency-a', 'lead-verified', 'verified', 'pc-verified', 0),
                               ('agency-b', 'lead-b', 'new', null, 0)) v (n, t, status, opp, tries) on v.n = a.name;

create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
-- security definer: these look up rows the caller may not read
create function pg_temp.client(p_name text) returns bigint language sql security definer as $$ select id from public.clients where name = p_name $$;
create function pg_temp.cand(p_title text) returns bigint language sql security definer as $$ select id from public.grant_program_candidates where title = p_title $$;
create function pg_temp.count(p_client text) returns int language sql as $$ select public.grant_program_queue_count(pg_temp.client(p_client)) $$;
grant execute on function pg_temp.as_user(text), pg_temp.client(text), pg_temp.cand(text), pg_temp.count(text) to authenticated, anon;

-- ---------------------------------------------------------------- the function itself

select ok((select p.prosecdef and p.proconfig = array['search_path=""'] from pg_proc p where p.oid = 'public.grant_program_queue_count(bigint)'::regprocedure),
  'security definer, with an empty search path');
select is(array[has_function_privilege('authenticated', 'public.grant_program_queue_count(bigint)', 'execute'),
                has_function_privilege('anon', 'public.grant_program_queue_count(bigint)', 'execute'),
                has_function_privilege('service_role', 'public.grant_program_queue_count(bigint)', 'execute')],
  array[true, false, false], 'signed-in members call it; anon and the service role do not');

-- ---------------------------------------------------------------- any staff of the client's agency who reaches the client

set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select is(pg_temp.count('FA'), 3, 'the owner counts the lead that is new, the one in review and the approved program whose page was flagged');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is(pg_temp.count('FA'), 3, 'an admin counts the same');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is(pg_temp.count('FA'), 3, 'staff assigned to the client count the same (grant_review_counts refuses them, GR004)');
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select is(pg_temp.count('FA'), 0, 'staff of the agency who do not reach the client get 0, as for a client they cannot open');

-- ---------------------------------------------------------------- anyone else gets 0

select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is(pg_temp.count('FA'), 0, 'a signed-in person in no agency (as a partner) gets 0');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.count('FA'), 0, 'a member of another agency gets 0 for agency A''s client');
select is(pg_temp.count('FB'), 1, 'and counts only agency B''s own lead on its own client');
select is(public.grant_program_queue_count(0), 0, 'a client that does not exist counts 0');
select set_config('request.jwt.claims', jsonb_build_object('sub', '33333333-3333-3333-3333-333333333333', 'session_id', '33333333-3333-3333-3333-333333333333', 'aal', 'aal1')::text, true);
select is(pg_temp.count('FA'), 0, 'a session without its second factor gets 0');
reset role;
set local role anon;
select throws_ok($$select public.grant_program_queue_count(1)$$, '42501', null, 'anon cannot call it');
reset role;

-- ---------------------------------------------------------------- the count follows the queue

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select public.grant_program_candidate_set(pg_temp.cand('lead-new'), '{"status": "dismissed"}');
select is(pg_temp.count('FA'), 2, 'a lead staff dismiss leaves the count');
select public.grant_program_candidate_add(jsonb_build_object('client_id', pg_temp.client('FA'), 'title', 'lead-added', 'lead_url', 'https://example.org/leads/lead-added', 'lead_source', 'news'));
select is(pg_temp.count('FA'), 3, 'a lead staff add joins it');
reset role;
select public.grant_program_flag((select id from grant_opportunities where source_id = 'pc-plain'), '{date_changed}');
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is(pg_temp.count('FA'), 4, 'an approved program the monitor flags joins it');
reset role;
update grant_opportunities set review_state = 'pending' where source_id = 'pc-flagged';
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is(pg_temp.count('FA'), 3, 'a flagged program checked again and waiting for review (pending) leaves it: it waits on Review');
reset role;

select * from finish();
rollback;
