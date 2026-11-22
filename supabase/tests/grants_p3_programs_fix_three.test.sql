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

-- Phase 3 Task 44 fix round 2 (ruling T44-d): 20261115004420.
--  * private.grant_review_notices: a grant entered by hand and rejected before anyone checked it tells its author the one step its page shows, to
--    check its official page again, never "add it again with the correction" (which made a second record of the same grant). A program's words
--    and every other notice are unchanged.
--  * grant_program_candidate_add: a lead always names its client; a call without one is refused (22023, the function's bad-input words), so no
--    path files a lead under the caller's lowest-numbered agency.
-- Fixtures (superuser; rolled back): agency A has AO (owner) and AS (staff, assigned to FA) and the funding client FA.
insert into auth.users (id) values ('33333333-3333-3333-3333-333333333333'), ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-a');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('33333333-3333-3333-3333-333333333333', 'owner'), ('55555555-5555-5555-5555-555555555555', 'staff')) v (u, r) on true;
insert into clients (agency_id, name, pack_key) select id, 'FA', 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '55555555-5555-5555-5555-555555555555' from clients;

create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
-- security definer: these look up rows the caller may not read
create function pg_temp.fa() returns bigint language sql security definer as $$ select id from public.clients where name = 'FA' $$;
create function pg_temp.agency() returns bigint language sql security definer as $$ select id from public.agencies where name = 'agency-a' $$;
create function pg_temp.opp(p_title text) returns bigint language sql security definer as $$ select id from public.grant_opportunities where title = p_title $$;
create function pg_temp.told(p_like text) returns text[] language sql security definer as $$
  select coalesce(array_agg(n.text order by n.id), '{}') from public.notifications n
  where n.user_id = '55555555-5555-5555-5555-555555555555' and n.engine_key like p_like $$;
create function pg_temp.manual(p_title text, p_status text) returns bigint language sql as $$
  select public.grant_opportunity_add_staff(jsonb_build_object('agency_id', pg_temp.agency(), 'title', p_title,
    'official_url', 'https://www.city.example.gov/' || md5(p_title), 'source_status', p_status)) $$;
create function pg_temp.lead(p jsonb) returns bigint language sql as $$ select public.grant_program_candidate_add(p) $$;
grant execute on all functions in schema pg_temp to authenticated;

-- ---------------------------------------------------------------- the rejection of a grant nobody checked

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select pg_temp.manual('Open Hand Grant', 'open');
select pg_temp.manual('Closed Hand Grant', 'closed');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select public.grant_opportunity_review(pg_temp.opp('Open Hand Grant'), 'rejected', 'Not the program''s own page.');
select public.grant_opportunity_review(pg_temp.opp('Closed Hand Grant'), 'rejected', 'The page says it reopens in spring.');
reset role;
select is(pg_temp.told('grant_review:grant_rejected:' || pg_temp.opp('Open Hand Grant') || ':%'),
  array['Open Hand Grant was rejected in review. To show as Open it needs a check of its official page: the sentence saying it is open, the date you saw the page and the sentence on who may apply. Open it to read the reviewer''s note, then check its official page again.'],
  'T44-d: an Open grant entered by hand and rejected before any check: what the check needs, then the one step its page shows');
select is(pg_temp.told('grant_review:grant_rejected:' || pg_temp.opp('Closed Hand Grant') || ':%'),
  array['Closed Hand Grant was rejected in review. Open it to read the reviewer''s note, then check its official page again.'],
  'a Closed one, which needs no evidence: the same one step');
select is((select count(*)::int from notifications where text like '%add it again%'), 0, 'no notice tells anyone to add a grant again');

-- ---------------------------------------------------------------- a lead always names its client

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select pg_temp.lead('{"title": "No client", "lead_url": "https://news.example.org/a", "lead_source": "news"}')$$,
  '22023', 'A program lead takes its name, where it was found and how, and an optional note.', 'T44-d: a lead with no client is refused');
select throws_ok($$select pg_temp.lead('{"client_id": null, "title": "Null client", "lead_url": "https://news.example.org/b", "lead_source": "news"}')$$,
  '22023', 'A program lead takes its name, where it was found and how, and an optional note.', 'and so is a client of null');
select ok(pg_temp.lead(jsonb_build_object('client_id', pg_temp.fa(), 'title', 'With client', 'lead_url', 'https://news.example.org/c', 'lead_source', 'news')) > 0,
  'a lead naming its client is added');
reset role;
select is((select array_agg(title order by id) from grant_program_candidates), array['With client'], 'only the lead that names its client was filed');

select * from finish();
rollback;
