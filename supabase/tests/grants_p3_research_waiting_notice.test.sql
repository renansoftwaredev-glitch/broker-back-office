begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_drafted_rules.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(13);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 26b item 5 (spec §15.2: "Told: owners and admins when a review waits"): saving an agency's review of funder research tells that
-- agency's owners and admins, never the person saving and never another agency, "Funder research for <grant> is waiting for your approval",
-- linking to the grant's Funder research page. Saving again asks again (the same notice, unread). Fixtures (superuser; rolled back): agency A
-- has AO (owner), AA (admin) and AS (staff, assigned to the funding client FA); agency B has BA (admin) and BS (staff, assigned to FB). Grant
-- rw-pub is public and read in full; its NOFO has one section, and the worker's research quotes it.
insert into auth.users (id) values ('a0000000-0000-0000-0000-000000000001'), ('a0000000-0000-0000-0000-000000000002'),
  ('a0000000-0000-0000-0000-000000000003'), ('b0000000-0000-0000-0000-000000000001'), ('b0000000-0000-0000-0000-000000000003');
insert into agencies (name) values ('agency-a'), ('agency-b');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-a', 'a0000000-0000-0000-0000-000000000001', 'owner'),
               ('agency-a', 'a0000000-0000-0000-0000-000000000002', 'admin'),
               ('agency-a', 'a0000000-0000-0000-0000-000000000003', 'staff'),
               ('agency-b', 'b0000000-0000-0000-0000-000000000001', 'admin'),
               ('agency-b', 'b0000000-0000-0000-0000-000000000003', 'staff')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key) select id, case name when 'agency-a' then 'FA' else 'FB' end, 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c
  join (values ('FA', 'a0000000-0000-0000-0000-000000000003'), ('FB', 'b0000000-0000-0000-0000-000000000003')) v (n, u) on v.n = c.name;

select public.grant_opportunity_upsert(jsonb_build_object('source_key', 'grants_gov', 'source_id', 'rw-pub', 'data_origin', 'live',
  'retrieved_from', 'https://api.grants.gov', 'title', 'A research grant', 'official_url', 'https://grants.gov/search-results-detail/rw-pub',
  'source_status', 'posted', 'detail', true));
insert into grant_knowledge_items (scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label, data_origin, retrieved_from)
  select 'program', id, 'nofo', 'RW NOFO', 'https://grants.gov/rw-pub/nofo', 'public_domain_us_gov', '17 U.S.C. 105', 'verified', 'live', 'https://example.gov'
  from grant_opportunities where source_id = 'rw-pub';
insert into grant_knowledge_versions (item_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  select id, encode(sha256(convert_to(source_url, 'UTF8')), 'hex'), 'read', true, '{0}', 'https://example.gov', 'live' from grant_knowledge_items where title = 'RW NOFO';
insert into grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, i.id, 1, 'Section C. Eligibility', 0, 55, encode(sha256(convert_to('rw', 'UTF8')), 'hex'), 'Only small businesses may apply for this program award.'
  from grant_knowledge_items i join grant_knowledge_versions v on v.item_id = i.id where i.title = 'RW NOFO';
update grant_knowledge_items i set current_version_id = v.id from grant_knowledge_versions v where v.item_id = i.id and i.title = 'RW NOFO';

create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
-- security definer: these look up rows the caller may not read
create function pg_temp.profile() returns bigint language sql security definer as $$
  select f.id from public.grant_funder_profiles f join public.grant_opportunities o on o.id = f.opportunity_id where o.source_id = 'rw-pub' $$;
create function pg_temp.told(p_user text) returns setof text language sql security definer as $$
  select n.text || ' -> ' || n.link || ' (' || n.repeats || ', ' || case when n.read_at is null then 'unread' else 'read' end || ')'
  from public.notifications n where n.user_id = p_user::uuid and n.engine_key like 'grant_review:research:%' order by n.id $$;
grant execute on function pg_temp.as_user(text), pg_temp.profile(), pg_temp.told(text) to authenticated, service_role;

-- the worker's research, one eligibility statement quoting the NOFO
set local role service_role;
select isnt(public.grant_profile_save(jsonb_build_object('opportunity_id', (select id from public.grant_opportunities where source_id = 'rw-pub'),
  'data_origin', 'live', 'source_version_ids', jsonb_build_array((select current_version_id from public.grant_knowledge_items where title = 'RW NOFO')),
  'sections_read', 1, 'sections_total', 1,
  'items', jsonb_build_array(jsonb_build_object('position', 0, 'origin', 'extract', 'part', 'eligibility', 'claim_type', 'official_requirement',
    'text', 'Only small businesses may apply.', 'value', '{"kind": "applicant_type", "rule": {"codes": ["23"]}}'::jsonb,
    'section_id', (select s.id from public.grant_knowledge_sections s join public.grant_knowledge_items i on i.id = s.item_id where i.title = 'RW NOFO'),
    'quote', 'Only small businesses may apply for this program award.', 'char_start', 0, 'char_end', 55, 'page', 1, 'occurrences', 1, 'support', 'code')))),
  null::bigint, 'the worker saves rw-pub''s research');
reset role;

-- ---------------------------------------------------------------- agency A's staff save its review

set local role authenticated;
select pg_temp.as_user('a0000000-0000-0000-0000-000000000003');
select lives_ok($$select public.grant_profile_review_save(pg_temp.profile(), '{"licence_checked": true}')$$, 'agency A''s staff save its review of the research');
reset role;
select is(array(select pg_temp.told('a0000000-0000-0000-0000-000000000001')),
  array['Funder research for A research grant is waiting for your approval -> /clients/' || (select id from clients where name = 'FA') || '/grants/'
        || (select id from grant_opportunities where source_id = 'rw-pub') || '/research (1, unread)'],
  'agency A''s owner is told the research waits for approval, linked to its Funder research page');
select is(array(select pg_temp.told('a0000000-0000-0000-0000-000000000002')),
  array(select pg_temp.told('a0000000-0000-0000-0000-000000000001')), 'and so is its admin');
select is(array(select pg_temp.told('a0000000-0000-0000-0000-000000000003')), '{}'::text[], 'the staff member who saved it is not told');
select is(array(select pg_temp.told(u) from unnest(array['b0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000003']) u), '{}'::text[],
  'nobody of agency B is told of agency A''s review');

-- ---------------------------------------------------------------- agency B's staff save its own review of the same research

set local role authenticated;
select pg_temp.as_user('b0000000-0000-0000-0000-000000000003');
select lives_ok($$select public.grant_profile_review_save(pg_temp.profile(), '{"licence_checked": true}')$$, 'agency B''s staff save its own review');
reset role;
select is((select count(*)::int from public.notifications n where n.user_id = 'b0000000-0000-0000-0000-000000000001' and n.client_id = (select id from clients where name = 'FB')
             and n.text = 'Funder research for A research grant is waiting for your approval'), 1, 'agency B''s admin is told, under agency B''s client');
select is(array(select pg_temp.told('a0000000-0000-0000-0000-000000000001')),
  array['Funder research for A research grant is waiting for your approval -> /clients/' || (select id from clients where name = 'FA') || '/grants/'
        || (select id from grant_opportunities where source_id = 'rw-pub') || '/research (1, unread)'],
  'agency A''s owner is not told again of agency B''s review');

-- ---------------------------------------------------------------- an admin saves again: the review waits again

update public.notifications set read_at = now() where user_id = 'a0000000-0000-0000-0000-000000000001' and engine_key like 'grant_review:research:%';
set local role authenticated;
select pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
select lives_ok($$select public.grant_profile_review_save(pg_temp.profile(), '{"licence_checked": true}')$$, 'agency A''s admin saves the review again');
reset role;
select is(array(select pg_temp.told('a0000000-0000-0000-0000-000000000001')),
  array['Funder research for A research grant is waiting for your approval -> /clients/' || (select id from clients where name = 'FA') || '/grants/'
        || (select id from grant_opportunities where source_id = 'rw-pub') || '/research (2, unread)'],
  'the owner''s notice is the same one, asking again and unread');
select is(array(select pg_temp.told('a0000000-0000-0000-0000-000000000002')),
  array['Funder research for A research grant is waiting for your approval -> /clients/' || (select id from clients where name = 'FA') || '/grants/'
        || (select id from grant_opportunities where source_id = 'rw-pub') || '/research (1, unread)'],
  'the admin who saved it is not told of their own save');

-- ---------------------------------------------------------------- the re-created function

select is((select p.prosecdef::text || ' ' || array_to_string(p.proconfig, ',') || ' '
             || array_to_string(array(select r from unnest(array['anon', 'authenticated', 'service_role']) r
                                      where has_function_privilege(r, p.oid, 'execute') order by r), ',')
           from pg_proc p where p.oid = 'public.grant_profile_review_save(bigint, jsonb)'::regprocedure),
  'true search_path="" authenticated', 'grant_profile_review_save stays security definer with an empty search_path, called by members only');

select * from finish();
rollback;
