begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_drafted_rules.test.sql. Rolled back with the file.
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

-- Phase 3 Task 26b fix round 1 (task-26b-review.md I-2; ruling T26b-a): a rejected drafted rule resolved no sentence, so it no longer reopens
-- the agency's requirement review (C-1) nor asks for the review to be saved again (GR013): the review stays approvable. A rejected staff
-- rule still does both. Fixtures (superuser; rolled back): agency A has AA (admin) and AS (staff, assigned to the funding client FA). Grant
-- ro-pub is public, live and read in full; the worker's research quotes its NOFO; agency A's requirement review of it is complete, saved a
-- minute ago. A has one drafted rule D and one staff rule S on it, both pending.
insert into auth.users (id) values ('a0000000-0000-0000-0000-000000000002'), ('a0000000-0000-0000-0000-000000000003');
insert into agencies (name) values ('agency-a');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  cross join (values ('a0000000-0000-0000-0000-000000000002', 'admin'), ('a0000000-0000-0000-0000-000000000003', 'staff')) v (u, r);
insert into clients (agency_id, name, pack_key) select id, 'FA', 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, 'a0000000-0000-0000-0000-000000000003' from clients;

select public.grant_opportunity_upsert(jsonb_build_object('source_key', 'grants_gov', 'source_id', 'ro-pub', 'data_origin', 'live',
  'retrieved_from', 'https://api.grants.gov', 'title', 'A reopen grant', 'official_url', 'https://grants.gov/search-results-detail/ro-pub',
  'source_status', 'posted', 'detail', true));
insert into grant_knowledge_items (scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label, data_origin, retrieved_from)
  select 'program', id, 'nofo', 'RO NOFO', 'https://grants.gov/ro-pub/nofo', 'public_domain_us_gov', '17 U.S.C. 105', 'verified', 'live', 'https://example.gov'
  from grant_opportunities where source_id = 'ro-pub';
insert into grant_knowledge_versions (item_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  select id, encode(sha256(convert_to(source_url, 'UTF8')), 'hex'), 'read', true, '{0}', 'https://example.gov', 'live' from grant_knowledge_items where title = 'RO NOFO';
insert into grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, i.id, 1, 'Section C. Eligibility', 0, 55, encode(sha256(convert_to('ro', 'UTF8')), 'hex'), 'Only small businesses may apply for this program award.'
  from grant_knowledge_items i join grant_knowledge_versions v on v.item_id = i.id where i.title = 'RO NOFO';
update grant_knowledge_items i set current_version_id = v.id from grant_knowledge_versions v where v.item_id = i.id and i.title = 'RO NOFO';
set local role service_role;
select public.grant_profile_save(jsonb_build_object('opportunity_id', (select id from public.grant_opportunities where source_id = 'ro-pub'),
  'data_origin', 'live', 'source_version_ids', jsonb_build_array((select current_version_id from public.grant_knowledge_items where title = 'RO NOFO')),
  'sections_read', 1, 'sections_total', 1,
  'items', jsonb_build_array(jsonb_build_object('position', 0, 'origin', 'extract', 'part', 'eligibility', 'claim_type', 'official_requirement',
    'text', 'Only small businesses may apply.', 'value', '{"kind": "applicant_type", "rule": {"codes": ["23"]}}'::jsonb,
    'section_id', (select s.id from public.grant_knowledge_sections s join public.grant_knowledge_items i on i.id = s.item_id where i.title = 'RO NOFO'),
    'quote', 'Only small businesses may apply for this program award.', 'char_start', 0, 'char_end', 55, 'page', 1, 'occurrences', 1, 'support', 'code'))));
reset role;

-- D as grant_profile_review_approve drafts it, and S as a staff save adds it; then the agency's complete review, saved a minute ago
insert into grant_requirements (opportunity_id, owner_agency_id, kind, rule, requirement_text, citation_url, citation_section, severity, origin,
                                review_state, derived_from_hash, profile_item_id)
  select o.id, a.id, 'applicant_type', '{"codes": ["23"]}', i.quote, 'https://grants.gov/ro-pub/nofo', 'Section C. Eligibility, page 1', 'hard',
         'document_extract', 'pending', o.content_hash, i.id
  from grant_opportunities o cross join agencies a join grant_profile_items i on i.position = 0
  where o.source_id = 'ro-pub' and i.profile_id = (select f.id from grant_funder_profiles f where f.opportunity_id = o.id);
create function pg_temp.staff_rule(p_text text) returns void language sql as $$
  insert into grant_requirements (opportunity_id, owner_agency_id, kind, rule, requirement_text, citation_url, citation_section, severity, origin, review_state)
  select o.id, a.id, 'location', '{"states": ["OH"], "basis": "state"}', p_text, o.official_url, 'Eligibility', 'hard', 'staff', 'pending'
  from grant_opportunities o cross join agencies a where o.source_id = 'ro-pub';
$$;
select pg_temp.staff_rule('Applicants must be located in Ohio.');
insert into grant_requirement_reviews (owner_agency_id, opportunity_id, content_hash, sources_read, eligibility_text_resolved, outcome, reviewed_by, reviewed_at)
  select a.id, o.id, o.content_hash, '[{"url": "https://grants.gov/search-results-detail/ro-pub"}]', true, 'complete',
         'a0000000-0000-0000-0000-000000000003', now() - interval '1 minute'
  from grant_opportunities o cross join agencies a where o.source_id = 'ro-pub';

create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
-- security definer: these look up rows the caller may not read
create function pg_temp.rule(p_origin text, p_text text default null) returns bigint language sql security definer as $$
  select id from public.grant_requirements where origin = p_origin and (p_text is null or requirement_text = p_text) $$;
create function pg_temp.review() returns bigint language sql security definer as $$ select id from public.grant_requirement_reviews $$;
create function pg_temp.review_state() returns text language sql security definer as $$
  select outcome || ' ' || eligibility_text_resolved || ' ' || (approved_at is not null) from public.grant_requirement_reviews $$;
create function pg_temp.reopened() returns int language sql security definer as $$
  select count(*)::int from public.audit_log where action = 'grant_requirement_review.reopen' $$;
grant execute on function pg_temp.as_user(text), pg_temp.rule(text, text), pg_temp.review(), pg_temp.review_state(), pg_temp.reopened()
  to authenticated, service_role;

-- ---------------------------------------------------------------- a rejected drafted rule leaves the review as it was saved

set local role authenticated;
select pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
select lives_ok($$select public.grant_requirement_decide(pg_temp.rule('staff'), true, null)$$, 'the admin approves the staff rule');
select lives_ok($$select public.grant_requirement_decide(pg_temp.rule('document_extract'), false, 'The NOFO admits nonprofits too.')$$,
  'and rejects the drafted rule, with a note');
select is(pg_temp.review_state(), 'complete true false', 'the rejected drafted rule leaves the review complete, its sentences resolved');
select is(pg_temp.reopened(), 0, 'and records no reopening');
select lives_ok($$select public.grant_requirement_review_approve(pg_temp.review())$$,
  'the review is approved without being saved again: no GR013 for a drafted rule rejected after the save');
select is(pg_temp.review_state(), 'complete true true', 'and it is approved');
reset role;

-- ---------------------------------------------------------------- a rejected staff rule still reopens it (C-1)

select pg_temp.staff_rule('Applicants must be located in Ohio or Indiana.');
set local role authenticated;
select pg_temp.as_user('a0000000-0000-0000-0000-000000000002');
select lives_ok($$select public.grant_requirement_decide(pg_temp.rule('staff', 'Applicants must be located in Ohio or Indiana.'), false, 'The page says Ohio only.')$$,
  'the admin rejects a new staff rule');
select is(pg_temp.review_state(), 'incomplete false false', 'the rejected staff rule reopens the review: incomplete, a sentence open, no longer approved');
select is(pg_temp.reopened(), 1, 'and the reopening is recorded');
select throws_ok($$select public.grant_requirement_review_approve(pg_temp.review())$$, 'GR013', null,
  'approving it asks for the review to be saved again (GR013), as before');
reset role;

-- ---------------------------------------------------------------- the re-created functions

select is((select array_agg(p.proname || ' ' || p.prosecdef || ' ' || array_to_string(p.proconfig, ',') || ' '
                            || array_to_string(array(select r from unnest(array['anon', 'authenticated']) r where has_function_privilege(r, p.oid, 'execute') order by r), ',')
                            order by p.proname)
           from pg_proc p where p.oid in ('public.grant_requirement_decide(bigint, boolean, text)'::regprocedure,
                                          'public.grant_requirement_review_approve(bigint)'::regprocedure)),
  array['grant_requirement_decide true search_path="" authenticated', 'grant_requirement_review_approve true search_path="" authenticated'],
  'both stay security definer with an empty search_path, called by members and never anonymously');

select * from finish();
rollback;
