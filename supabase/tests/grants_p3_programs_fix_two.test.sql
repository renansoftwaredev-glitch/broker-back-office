begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_ai_rules.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(11);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 44 fix round 1 (ruling T44-c; task-44-review.md I-1, M-7, M-8): 20261124100147.
--  * I-1: a grant entered by hand and then checked tells owners and admins once: grant_program_verify, on a grant that exists, deletes that grant's
--    unread "A grant is waiting for review" notices, as it already did for a grant it creates (ruling T43a-c). A notice someone read stays.
--  * M-7: grant_program_candidate_add files a lead under the agency of the client p.client_id names (the caller must reach that client as staff
--    or above), not the caller's lowest-numbered agency; without client_id it is refused (fix round 2, T44-d).
--  * M-8: the daily re-check reminder of a program opens its verification screen (/programs/grant/<id>).
-- Fixtures (superuser; rolled back): agency A has AO (owner), AA (admin) and AS (staff, assigned to FA) and the funding client FA; agency B has
-- BA (admin) and the funding client FB; XM is staff in both agencies (A first, so A is its lowest-numbered one) and assigned to FB only.
insert into auth.users (id) values ('22222222-2222-2222-2222-222222222222'), ('33333333-3333-3333-3333-333333333333'),
  ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555'), ('88888888-8888-8888-8888-888888888888');
insert into agencies (name) values ('agency-a');
insert into agencies (name) values ('agency-b');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-a', '33333333-3333-3333-3333-333333333333', 'owner'), ('agency-a', '22222222-2222-2222-2222-222222222222', 'admin'),
               ('agency-a', '55555555-5555-5555-5555-555555555555', 'staff'), ('agency-a', '88888888-8888-8888-8888-888888888888', 'staff'),
               ('agency-b', '44444444-4444-4444-4444-444444444444', 'admin'), ('agency-b', '88888888-8888-8888-8888-888888888888', 'staff')) v (n, u, r)
    on v.n = a.name;
insert into clients (agency_id, name, pack_key) select id, case name when 'agency-a' then 'FA' else 'FB' end, 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '55555555-5555-5555-5555-555555555555' from clients where name = 'FA';
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '88888888-8888-8888-8888-888888888888' from clients where name = 'FB';

create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
-- security definer: these look up rows the caller may not read
create function pg_temp.client(p_name text) returns bigint language sql security definer as $$ select id from public.clients where name = p_name $$;
create function pg_temp.agency(p_name text) returns bigint language sql security definer as $$ select id from public.agencies where name = p_name $$;
create function pg_temp.lead_agency(p_title text) returns bigint language sql security definer as $$
  select owner_agency_id from public.grant_program_candidates where title = p_title $$;
create function pg_temp.grant_id(p_title text) returns bigint language sql security definer as $$ select id from public.grant_opportunities where title = p_title $$;
create function pg_temp.told(p_user text, p_like text) returns text[] language sql security definer as $$
  select coalesce(array_agg(n.text order by n.id), '{}') from public.notifications n where n.user_id = p_user::uuid and n.engine_key like p_like $$;
create function pg_temp.read_all(p_user text, p_like text) returns void language sql security definer as $$
  update public.notifications set read_at = now() where user_id = p_user::uuid and engine_key like p_like $$;
grant execute on function pg_temp.as_user(text), pg_temp.client(text), pg_temp.agency(text), pg_temp.lead_agency(text), pg_temp.grant_id(text),
  pg_temp.told(text, text), pg_temp.read_all(text, text) to authenticated;

-- ---------------------------------------------------------------- I-1: one notice per grant entered by hand

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select public.grant_opportunity_add_staff(jsonb_build_object('agency_id', pg_temp.agency('agency-a'), 'title', 'Hand Grant', 'funder_name', 'City Office',
  'official_url', 'https://www.city.example.gov/hand-grant', 'instruments', jsonb_build_array('grant'), 'source_status', 'open', 'close_date', '2027-03-01',
  'close_date_text', 'Due March 1, 2027.', 'rolling', false, 'close_time_basis', 'unknown'));
select is(pg_temp.told('33333333-3333-3333-3333-333333333333', 'grant_review:grant:%'), array['A grant is waiting for review: Hand Grant.'],
  'adding a grant by hand tells the owner it waits (the Phase 2 notice)');
select pg_temp.read_all('22222222-2222-2222-2222-222222222222', 'grant_review:grant:%');
select ok(public.grant_program_verify(jsonb_build_object('opportunity_id', pg_temp.grant_id('Hand Grant'), 'status_set', 'open',
  'evidence', jsonb_build_array(jsonb_build_object('url', 'https://city.example.gov/hand-grant', 'quote', 'Applications are open until March 1, 2027.',
                                                   'seen_at', now() - interval '1 hour')),
  'for_profit_quote', 'Small businesses in the city may apply.')) > 0, 'staff check it against its official page on its verification screen');
select is(pg_temp.told('33333333-3333-3333-3333-333333333333', 'grant_review:grant:%'), '{}'::text[],
  'I-1: the check takes back the owner''s unread "A grant is waiting for review"');
select is(pg_temp.told('33333333-3333-3333-3333-333333333333', 'grant_program:verify:%'),
  array['A program is waiting for review: Hand Grant. Open Review, compare it with its official page, and approve or reject it.'],
  'and the owner is told once, by the program''s own notice');
select is(pg_temp.told('22222222-2222-2222-2222-222222222222', 'grant_review:grant:%'), array['A grant is waiting for review: Hand Grant.'],
  'a notice the admin already read stays, as read');
select is(pg_temp.told('55555555-5555-5555-5555-555555555555', 'grant_program:verify:%'), '{}'::text[], 'the author is not told of their own check');

-- ---------------------------------------------------------------- M-7: a lead goes to the client's agency

select pg_temp.as_user('88888888-8888-8888-8888-888888888888');
select public.grant_program_candidate_add(jsonb_build_object('client_id', pg_temp.client('FB'), 'title', 'Lead for B', 'lead_url', 'https://news.example.org/b',
  'lead_source', 'news'));
select is(pg_temp.lead_agency('Lead for B'), pg_temp.agency('agency-b'), 'M-7: a member of two agencies files the lead under the agency of the client named');
select throws_ok($$select public.grant_program_candidate_add(jsonb_build_object('title', 'Lead without a client', 'lead_url', 'https://news.example.org/a',
  'lead_source', 'news'))$$, '22023', null, 'with no client named it is refused (fix round 2, T44-d): never the caller''s lowest-numbered agency');
select throws_ok($$select public.grant_program_candidate_add(jsonb_build_object('client_id', pg_temp.client('FA'), 'title', 'Lead for A',
  'lead_url', 'https://news.example.org/x', 'lead_source', 'news'))$$, '42501', 'client not found', 'a client the caller does not reach is refused');
select throws_ok($$select public.grant_program_candidate_add(jsonb_build_object('client_id', 'FB', 'title', 'Lead', 'lead_url', 'https://news.example.org/y',
  'lead_source', 'news'))$$, '22023', null, 'client_id is a number');
reset role;

-- ---------------------------------------------------------------- M-8: the program re-check reminder opens the verification screen

update grant_opportunities set review_state = 'approved', recheck_due = now() + interval '1 day' where title = 'Hand Grant';
select set_config('request.jwt.claims', '', true);
select private.grant_programs_daily();
select is((select n.link from notifications n where n.user_id = '33333333-3333-3333-3333-333333333333' and n.engine_key like 'grant_program:recheck:%'),
  '/clients/' || pg_temp.client('FA') || '/grants/programs/grant/' || pg_temp.grant_id('Hand Grant'),
  'M-8: the daily re-check reminder links the program''s verification screen');

select * from finish();
rollback;
