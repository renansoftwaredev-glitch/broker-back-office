begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_drafted_rules.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(46);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 28a (rulings G3B-a and G3B-b; Gate 3B review I-1; Task 26 review M-1, re-review N-1): approval integrity in the database.
--  * A drafted rule an agency approved goes back to pending, with the note "The funder research changed. Check this rule again.", as soon as
--    its statement (kind, rule and quote) leaves the research: a new version is saved without it (every agency's rules), or the agency's
--    staff remove it (that agency's). A rule whose statement stays keeps its decision; a rejected one keeps its rejection and gets the note
--    (T25-b); a live grant never resets for research that is not live (T25-b N-1). The owners and admins are told; the re-check runs.
--  * Save review merges the stored removals with the ones it is sent, so a colleague's removal made between the action's read and its write
--    is never lost.
--  * A version records the award records its patterns were computed over (pattern_award_ids), whether or not they gave a pattern.
-- Fixtures (superuser; rolled back): agency A has AO (owner), AA (admin) and AS (staff, assigned to the funding client FA); agency B has BA
-- (admin) and BS (staff, assigned to FB). Grant ai-pub is public and live, and FA and FB each have an open application on it. Its NOFO has one
-- section whose sentences the statements quote. Grant ai-pat is public and live, with no application.
insert into auth.users (id) values ('33333333-3333-3333-3333-333333333333'), ('22222222-2222-2222-2222-222222222222'),
  ('55555555-5555-5555-5555-555555555555'), ('44444444-4444-4444-4444-444444444444'), ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-a'), ('agency-b');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-a', '33333333-3333-3333-3333-333333333333', 'owner'),
               ('agency-a', '22222222-2222-2222-2222-222222222222', 'admin'),
               ('agency-a', '55555555-5555-5555-5555-555555555555', 'staff'),
               ('agency-b', '44444444-4444-4444-4444-444444444444', 'admin'),
               ('agency-b', '77777777-7777-7777-7777-777777777777', 'staff')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key) select id, case name when 'agency-a' then 'FA' else 'FB' end, 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c
  join (values ('FA', '55555555-5555-5555-5555-555555555555'), ('FB', '77777777-7777-7777-7777-777777777777')) v (n, u) on v.n = c.name;
insert into companies (client_id, name) select id, 'K-' || name from clients;
insert into grant_workspaces (client_id, company_id) select client_id, id from companies;
insert into grant_workspace_staff (client_id, workspace_id, user_id)
  select w.client_id, w.id, a.user_id from grant_workspaces w join client_assignments a on a.client_id = w.client_id;

select public.grant_opportunity_upsert(jsonb_build_object('source_key', 'grants_gov', 'source_id', v.src, 'data_origin', 'live',
  'retrieved_from', 'https://api.grants.gov', 'title', v.title, 'official_url', 'https://grants.gov/search-results-detail/' || v.src,
  'source_status', 'posted', 'detail', true))
from (values ('ai-pub', 'An integrity grant'), ('ai-pat', 'A pattern grant')) v (src, title);
insert into grant_applications (client_id, workspace_id, opportunity_id)
  select w.client_id, w.id, o.id from grant_workspaces w cross join grant_opportunities o where o.source_id = 'ai-pub';

insert into grant_knowledge_items (scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label, data_origin, retrieved_from)
  select 'program', id, 'nofo', case source_id when 'ai-pub' then 'AI NOFO' else 'AP NOFO' end, 'https://grants.gov/' || source_id || '/nofo',
         'public_domain_us_gov', '17 U.S.C. 105', 'verified', 'live', 'https://example.gov'
  from grant_opportunities where source_id in ('ai-pub', 'ai-pat');
insert into grant_knowledge_versions (item_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  select id, encode(sha256(convert_to(source_url, 'UTF8')), 'hex'), 'read', true, '{0}', 'https://example.gov', 'live'
  from grant_knowledge_items where title in ('AI NOFO', 'AP NOFO');
insert into grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, i.id, 1, 'Section C. Eligibility', 0, char_length(t.body), encode(sha256(convert_to(t.body, 'UTF8')), 'hex'), t.body
  from grant_knowledge_items i join grant_knowledge_versions v on v.item_id = i.id
  join (values ('AI NOFO', 'Only small businesses may apply for this program award. Applicants must be located in Ohio or Pennsylvania to apply. '
                      || 'Applicants may have no more than fifty employees in total. Applications must not exceed 15 pages in length overall. '
                      || 'Each applicant must show community support from local leaders.'),
               ('AP NOFO', 'Each applicant must describe the project plan in the narrative. Reports are due every quarter to the program office.')) t (title, body)
    on t.title = i.title;
update grant_knowledge_items i set current_version_id = v.id from grant_knowledge_versions v where v.item_id = i.id and i.title in ('AI NOFO', 'AP NOFO');

create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
create function pg_temp.as_service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role": "service_role"}', true) $$;
-- security definer: these look up rows the caller may not read
create function pg_temp.agency(p_name text) returns bigint language sql security definer as $$ select id from public.agencies where name = p_name $$;
create function pg_temp.client(p_name text) returns bigint language sql security definer as $$ select id from public.clients where name = p_name $$;
create function pg_temp.grant_id(p_source_id text default 'ai-pub') returns bigint language sql security definer as $$
  select id from public.grant_opportunities where source_id = p_source_id $$;
create function pg_temp.profile(p_version int, p_grant text default 'ai-pub') returns bigint language sql security definer as $$
  select id from public.grant_funder_profiles where opportunity_id = pg_temp.grant_id(p_grant) and version = p_version $$;
create function pg_temp.item(p_profile bigint, p_position int) returns bigint language sql security definer as $$
  select id from public.grant_profile_items where profile_id = p_profile and position = p_position and owner_agency_id is null $$;
-- an agency's drafted rule from the statement quoting p_quote
create function pg_temp.rule(p_agency text, p_quote text) returns bigint language sql security definer as $$
  select q.id from public.grant_requirements q
  where q.owner_agency_id = pg_temp.agency(p_agency) and q.origin = 'document_extract' and q.requirement_text = p_quote $$;
create function pg_temp.state(p_agency text, p_quote text) returns text language sql security definer as $$
  select q.review_state || ' ' || (q.approved_hash is not null) || ': ' || coalesce(q.review_note, '-') from public.grant_requirements q
  where q.id = pg_temp.rule(p_agency, p_quote) $$;
-- an official requirement as the worker extracts it, quoting p_title's section (offsets set by code)
create function pg_temp.req(p_pos int, p_part text, p_text text, p_quote text, p_value jsonb, p_title text default 'AI NOFO') returns jsonb
language sql security definer as $$
  select jsonb_build_object('position', p_pos, 'origin', 'extract', 'part', p_part, 'claim_type', 'official_requirement', 'text', p_text,
    'value', p_value, 'section_id', s.id, 'quote', p_quote, 'char_start', strpos(s.text, p_quote) - 1,
    'char_end', strpos(s.text, p_quote) - 1 + char_length(p_quote), 'page', 1, 'occurrences', 1, 'support', 'code')
  from public.grant_knowledge_sections s join public.grant_knowledge_items i on i.id = s.item_id where i.title = p_title;
$$;
-- the statements by letter: s0 who may apply, s1 where, s2 how many employees (eligibility); s3 the page limit, s4 community support (not)
create function pg_temp.items(p_letters text[]) returns jsonb language sql security definer as $$
  select coalesce(jsonb_agg(case l
    when 's0' then pg_temp.req(n::int - 1, 'eligibility', 'Only small businesses may apply.', 'Only small businesses may apply for this program award.',
                               '{"kind": "applicant_type", "rule": {"codes": ["23"]}}')
    when 's1' then pg_temp.req(n::int - 1, 'eligibility', 'Applicants must be in Ohio or Pennsylvania.', 'Applicants must be located in Ohio or Pennsylvania to apply.',
                               '{"kind": "location", "rule": {"states": ["OH", "PA"]}}')
    when 's2' then pg_temp.req(n::int - 1, 'eligibility', 'Applicants have at most fifty employees.', 'Applicants may have no more than fifty employees in total.',
                               '{"kind": "max_employees", "rule": {"max": 50}}')
    when 's3' then pg_temp.req(n::int - 1, 'submission_rule', 'Applications have a page limit.', 'Applications must not exceed 15 pages in length overall.',
                               '{"kind": "page_limit", "number": 15, "unit": "pages", "name": null, "doc_kind": null}')
    else pg_temp.req(n::int - 1, 'application_instruction', 'Applicants show community support.', 'Each applicant must show community support from local leaders.', null)
  end order by n), '[]') from unnest(p_letters) with ordinality u (l, n);
$$;
create function pg_temp.research(p_letters text[], p_origin text default 'live') returns jsonb language sql security definer as $$
  select jsonb_build_object('opportunity_id', pg_temp.grant_id(), 'data_origin', p_origin, 'items', pg_temp.items(p_letters),
    'source_version_ids', jsonb_build_array((select current_version_id from public.grant_knowledge_items where title = 'AI NOFO')),
    'sections_read', 1, 'sections_total', 1);
$$;
-- ai-pat's research: one statement, its words chosen by p_text so a new text is a new version
create function pg_temp.pat_research(p_text text, p_extra jsonb default '{}') returns jsonb language sql security definer as $$
  select jsonb_build_object('opportunity_id', pg_temp.grant_id('ai-pat'), 'data_origin', 'live',
    'items', jsonb_build_array(pg_temp.req(0, 'application_instruction', p_text, 'Each applicant must describe the project plan in the narrative.', null, 'AP NOFO')),
    'source_version_ids', jsonb_build_array((select current_version_id from public.grant_knowledge_items where title = 'AP NOFO')),
    'sections_read', 1, 'sections_total', 1) || p_extra;
$$;
create function pg_temp.link_awards(p_from int, p_to int) returns void language sql security definer as $$
  insert into public.grant_awards (source_id, recipient_name, recipient_classes, amount_obligated_cents, fiscal_year, assistance_listings, official_url,
                                   retrieved_from, data_origin, content_hash)
  select 'ai-pat-' || i, 'Recipient ' || i, '{small_business}', 1000000 * i, 2025, '{47.084}', 'https://www.usaspending.gov/award/ai-pat-' || i,
         'https://api.usaspending.gov', 'simulated', '' from generate_series(p_from, p_to) i;
  insert into public.grant_award_links (award_id, opportunity_id, match_level)
  select id, pg_temp.grant_id('ai-pat'), 'program' from public.grant_awards where source_id like 'ai-pat-%' on conflict do nothing;
$$;
create function pg_temp.linked() returns bigint[] language sql security definer as $$
  select array_agg(award_id order by award_id) from public.grant_award_links where opportunity_id = pg_temp.grant_id('ai-pat') $$;
create function pg_temp.told(p_profile bigint) returns setof text language sql security definer as $$
  select c.name || ' ' || n.user_id || ': ' || n.text || ' -> ' || n.link from public.notifications n join public.clients c on c.id = n.client_id
  where n.engine_key like 'grant_review:drafted_rules_reset:' || p_profile || ':%' order by c.name, n.user_id $$;
grant execute on function pg_temp.as_user(text), pg_temp.as_service(), pg_temp.agency(text), pg_temp.client(text), pg_temp.grant_id(text),
  pg_temp.profile(int, text), pg_temp.item(bigint, int), pg_temp.rule(text, text), pg_temp.state(text, text),
  pg_temp.req(int, text, text, text, jsonb, text), pg_temp.items(text[]), pg_temp.research(text[], text), pg_temp.pat_research(text, jsonb),
  pg_temp.link_awards(int, int), pg_temp.linked(), pg_temp.told(bigint) to authenticated, service_role;

-- ---------------------------------------------------------------- version 1, approved by both agencies, its rules decided

select pg_temp.as_service();
set local role service_role;
select isnt(public.grant_profile_save(pg_temp.research(array['s0', 's1', 's2', 's3'])), null::bigint, 'the worker saves version 1 of ai-pub''s research');
reset role;
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select public.grant_profile_review_save(pg_temp.profile(1), '{"licence_checked": true}');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select public.grant_profile_review_approve(pg_temp.profile(1));
select public.grant_requirement_decide(pg_temp.rule('agency-a', 'Only small businesses may apply for this program award.'), true, null);
select public.grant_requirement_decide(pg_temp.rule('agency-a', 'Applicants must be located in Ohio or Pennsylvania to apply.'), false, 'The NOFO names three states.');
select public.grant_requirement_decide(pg_temp.rule('agency-a', 'Applicants may have no more than fifty employees in total.'), true, null);
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select public.grant_profile_review_save(pg_temp.profile(1), '{"licence_checked": true}');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select public.grant_profile_review_approve(pg_temp.profile(1));
select public.grant_requirement_decide(pg_temp.rule('agency-b', 'Applicants may have no more than fifty employees in total.'), true, null);
reset role;
select results_eq($$select o.n, pg_temp.state(o.a, o.q) from (values
    (1, 'agency-a', 'Only small businesses may apply for this program award.'), (2, 'agency-a', 'Applicants must be located in Ohio or Pennsylvania to apply.'),
    (3, 'agency-a', 'Applicants may have no more than fifty employees in total.'), (4, 'agency-b', 'Applicants may have no more than fifty employees in total.')) o (n, a, q)
    order by o.n$$,
  $$values (1, 'approved true: -'::text), (2, 'rejected false: The NOFO names three states.'), (3, 'approved true: -'), (4, 'approved true: -')$$,
  'the setup: agency A approved who may apply and the employee limit and rejected the states; agency B approved the employee limit');

-- ---------------------------------------------------------------- the same research again changes no rule

select pg_temp.as_service();
set local role service_role;
select is(public.grant_profile_save(pg_temp.research(array['s0', 's1', 's2', 's3'])), pg_temp.profile(1), 'the same research again writes no version');
reset role;
select is(pg_temp.state('agency-a', 'Applicants may have no more than fifty employees in total.'), 'approved true: -',
  'and resets no rule: the approval still covers the version');

-- ---------------------------------------------------------------- a new version without a statement (I-1, at save)

delete from grant_jobs where kind = 'recheck' and status = 'queued' and client_id in (pg_temp.client('FA'), pg_temp.client('FB'));
select pg_temp.as_service();
set local role service_role;
select isnt(public.grant_profile_save(pg_temp.research(array['s0', 's3'])), pg_temp.profile(1), 'the funder''s amended research, without the states or the employee limit, is version 2');
reset role;
select is(pg_temp.state('agency-a', 'Applicants may have no more than fifty employees in total.'), 'pending false: The funder research changed. Check this rule again.',
  'agency A''s approved rule whose statement version 2 dropped is pending again, with the note, before anyone approves version 2');
select is(pg_temp.state('agency-b', 'Applicants may have no more than fifty employees in total.'), 'pending false: The funder research changed. Check this rule again.',
  'and so is agency B''s: the save resets every agency''s rules');
select is(pg_temp.state('agency-a', 'Applicants must be located in Ohio or Pennsylvania to apply.'), 'rejected false: The funder research changed. Check this rule again.',
  'a rejected rule whose statement is gone keeps its rejection and gets the note (T25-b)');
select is(pg_temp.state('agency-b', 'Applicants must be located in Ohio or Pennsylvania to apply.'), 'pending false: The funder research changed. Check this rule again.',
  'a pending one gets the note');
select is(pg_temp.state('agency-a', 'Only small businesses may apply for this program award.'), 'approved true: -',
  'a rule whose statement version 2 still states keeps its decision');
select results_eq($$select c.name, j.payload ->> 'trigger' from grant_jobs j join clients c on c.id = j.client_id
                    where j.kind = 'recheck' and j.status = 'queued' and c.name in ('FA', 'FB') group by 1, 2 order by c.name$$,
  $$values ('FA'::text, 'review_approved'::text), ('FB', 'review_approved')$$,
  'the reset rules re-check both agencies'' open applications (a pending rule gives NEEDS VERIFICATION, never INELIGIBLE)');
select results_eq($$select * from pg_temp.told(pg_temp.profile(2))$$,
  $$values ('FA 22222222-2222-2222-2222-222222222222: Some drafted rules need checking again: the funder research changed. -> /clients/' || pg_temp.client('FA') || '/grants/' || pg_temp.grant_id() || '/requirements'),
           ('FA 33333333-3333-3333-3333-333333333333: Some drafted rules need checking again: the funder research changed. -> /clients/' || pg_temp.client('FA') || '/grants/' || pg_temp.grant_id() || '/requirements'),
           ('FB 44444444-4444-4444-4444-444444444444: Some drafted rules need checking again: the funder research changed. -> /clients/' || pg_temp.client('FB') || '/grants/' || pg_temp.grant_id() || '/requirements')$$,
  'each agency whose approved rule was reset tells its owners and admins');

-- ---------------------------------------------------------------- staff remove a statement (I-1, at item_remove)

set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select public.grant_profile_review_save(pg_temp.profile(2), '{"licence_checked": true}');
select public.grant_profile_review_approve(pg_temp.profile(2));
select public.grant_requirement_decide(pg_temp.rule('agency-a', 'Applicants may have no more than fifty employees in total.'), true, null);
select is(pg_temp.state('agency-a', 'Applicants may have no more than fifty employees in total.'), 'approved true: -',
  'an admin approves the employee limit again, though version 2 no longer states it');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select public.grant_profile_item_remove(pg_temp.item(pg_temp.profile(2), 1), 'K-FA has more pages than this allows.')$$,
  'GR059', 'This note is read by everyone in your agency. Leave out the customer''s name.',
  'FR-2 L-4: a removal note, which every owner, admin and staff member of the agency reads, may not name one of its customers (GR059)');
select lives_ok($$select public.grant_profile_item_remove(pg_temp.item(pg_temp.profile(2), 1), 'The page limit is not a rule here.')$$,
  'staff remove the page-limit statement');
select is(pg_temp.state('agency-a', 'Applicants may have no more than fifty employees in total.'), 'approved true: -',
  'a removal of another statement leaves that decision alone');
select lives_ok($$select public.grant_profile_item_remove(pg_temp.item(pg_temp.profile(2), 0), 'Who may apply is wider than this.')$$,
  'staff remove the who-may-apply statement');
select is(pg_temp.state('agency-a', 'Only small businesses may apply for this program award.'), 'pending false: The funder research changed. Check this rule again.',
  'agency A''s approved rule from the removed statement is pending again at once, with the note');
select is(pg_temp.state('agency-b', 'Only small businesses may apply for this program award.'), 'pending false: -',
  'agency B''s rule from the same statement is untouched: the removal is agency A''s only');
reset role;
select is((select array_agg(n.repeats order by n.user_id) from notifications n
           where n.engine_key like 'grant_review:drafted_rules_reset:' || pg_temp.profile(2) || ':%' and n.client_id = pg_temp.client('FA')), array[2, 2],
  'agency A''s owner and admin are told again (the staff member removing it is neither)');

-- ---------------------------------------------------------------- a live grant never resets for test research (T25-b N-1)

select pg_temp.as_service();
set local role service_role;
select isnt(public.grant_profile_save(pg_temp.research(array['s3', 's4'], 'simulated')), pg_temp.profile(2), 'simulated research on the live grant is version 3');
reset role;
select is(pg_temp.state('agency-a', 'Applicants may have no more than fifty employees in total.'), 'approved true: -',
  'it resets no rule of the live grant, though it states no eligibility at all');

-- ---------------------------------------------------------------- Save review keeps every removal; only Remove removes (Task 26 review M-1; ruling T28a-a I-A)

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select public.grant_profile_item_remove(pg_temp.item(pg_temp.profile(3), 0), 'The page limit is not a rule here.');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select lives_ok($$select public.grant_profile_review_save(pg_temp.profile(3), '{"licence_checked": true, "removed": []}')$$,
  'an admin saves the review from a page read before the colleague''s removal (an empty list)');
reset role;
select is((select removed_item_ids from grant_profile_reviews where owner_agency_id = pg_temp.agency('agency-a') and profile_id = pg_temp.profile(3)),
  array[pg_temp.item(pg_temp.profile(3), 0)], 'the colleague''s removal stands');
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select public.grant_profile_review_save(pg_temp.profile(3), jsonb_build_object('licence_checked', false, 'removed', jsonb_build_array(
    jsonb_build_object('item_id', pg_temp.item(pg_temp.profile(3), 1), 'note', 'Community support is not asked for.'))))$$, '22023', null,
  'a save that lists a removal is refused: Remove, which resets the drafted rules, is the one way to remove a statement');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select public.grant_profile_item_remove(pg_temp.item(pg_temp.profile(3), 1), 'Community support is not asked for.');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select lives_ok($$select public.grant_profile_review_save(pg_temp.profile(3), '{"licence_checked": false}')$$, 'the admin saves the review again');
reset role;
select is((select array[array_to_string(removed_item_ids, ','), removed_notes ->> pg_temp.item(pg_temp.profile(3), 0)::text,
                        removed_notes ->> pg_temp.item(pg_temp.profile(3), 1)::text, licence_checked::text]
           from grant_profile_reviews where owner_agency_id = pg_temp.agency('agency-a') and profile_id = pg_temp.profile(3)),
  array[pg_temp.item(pg_temp.profile(3), 0) || ',' || pg_temp.item(pg_temp.profile(3), 1), 'The page limit is not a rule here.',
        'Community support is not asked for.', 'false'],
  'keeps both removals with their notes, and takes the save''s licence answer');
-- Task 28c fix round 1 (ruling T28c-a): approval counts as the licence review (spec §8.3 step 3), so a review saved without the tick is
-- refused by the database too, not only by the page's disabled button
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select public.grant_profile_review_approve(pg_temp.profile(3))$$, 'GR049',
  'Tick that each source is the funder''s own document, then save the review before approving.',
  'an admin cannot approve a review saved without the licence tick (GR049)');
reset role;
select is((select approved_at from grant_profile_reviews where owner_agency_id = pg_temp.agency('agency-a') and profile_id = pg_temp.profile(3)),
  null::timestamptz, '... and the review stays unapproved');

-- ---------------------------------------------------------------- superseding the current version resets the rules (ruling T28a-a, Minor)

select pg_temp.as_service();
set local role service_role;
select isnt(public.grant_profile_save(pg_temp.research(array['s0', 's1', 's2', 's3'])), pg_temp.profile(3), 'live research stating every statement again is version 4');
reset role;
select is(pg_temp.state('agency-a', 'Applicants may have no more than fifty employees in total.'), 'approved true: -',
  'it keeps the employee limit''s decision: version 4 states it');
select pg_temp.as_service();
set local role service_role;
select lives_ok($$select public.grant_profile_supersede(pg_temp.profile(4))$$, 'the worker supersedes version 4, leaving the grant no ready research');
reset role;
select is(pg_temp.state('agency-a', 'Applicants may have no more than fifty employees in total.'), 'pending false: The funder research changed. Check this rule again.',
  'with no research stating it, the approved rule waits for a person again');
select is((select count(*)::int from pg_temp.told(pg_temp.profile(4))), 2, 'and agency A''s owner and admin are told');

-- ---------------------------------------------------------------- the award records a version's patterns were computed over (T26 N-1)

select col_is_null('public', 'grant_funder_profiles', 'pattern_award_ids', 'grant_funder_profiles.pattern_award_ids is nullable (not recorded before Task 28a)');
select pg_temp.link_awards(1, 3);
select pg_temp.as_service();
set local role service_role;
select throws_ok($$select public.grant_profile_save(pg_temp.pat_research('Applicants describe the plan.', '{"patterns_computed": "yes"}'))$$, '22023', null,
  'patterns_computed is true or false');
select isnt(public.grant_profile_save(pg_temp.pat_research('Applicants describe the plan.', '{"patterns_computed": true}')), null::bigint,
  'a first build computes the patterns over three masked records and finds none');
reset role;
select is((select pattern_award_ids from grant_funder_profiles where id = pg_temp.profile(1, 'ai-pat')), pg_temp.linked(),
  'the version records the three records, though it holds no pattern');
select pg_temp.link_awards(4, 4);
select pg_temp.as_service();
set local role service_role;
select is(public.grant_profile_save(pg_temp.pat_research('Applicants describe the plan.', '{"patterns_computed": true}')), pg_temp.profile(1, 'ai-pat'),
  'a refresh that computes none again, with the same statements, writes no version');
reset role;
select is((select cardinality(pattern_award_ids) from grant_funder_profiles where id = pg_temp.profile(1, 'ai-pat')), 4,
  'and the version records the four records the refresh computed over');
select pg_temp.link_awards(5, 5);
select pg_temp.as_service();
set local role service_role;
select isnt(public.grant_profile_save(pg_temp.pat_research('Each applicant describes the plan.')), pg_temp.profile(1, 'ai-pat'),
  'a re-read with a new statement and the patterns carried is version 2');
reset role;
select is((select cardinality(pattern_award_ids) from grant_funder_profiles where id = pg_temp.profile(2, 'ai-pat')), 4,
  'it carries the set the patterns were computed over, not the five linked now');

-- ---------------------------------------------------------------- the re-created functions and the helper

select is((select array_agg(p.proname || ' ' || p.prosecdef || ' ' || array_to_string(p.proconfig, ',') order by p.proname)
           from pg_proc p where p.oid in ('public.grant_profile_save(jsonb)'::regprocedure, 'public.grant_profile_item_remove(bigint, text)'::regprocedure,
                                          'public.grant_profile_review_save(bigint, jsonb)'::regprocedure,
                                          'private.grant_drafted_rules_reset(bigint, bigint, text, jsonb, text, text)'::regprocedure)),
  array['grant_drafted_rules_reset true search_path=""', 'grant_profile_item_remove true search_path=""', 'grant_profile_review_save true search_path=""',
        'grant_profile_save true search_path=""'],
  'the writers and the reset helper are security definer with an empty search_path');
select is((select array_agg(f || ' ' || r order by f, r)
           from unnest(array['public.grant_profile_save(jsonb)', 'public.grant_profile_item_remove(bigint, text)', 'public.grant_profile_review_save(bigint, jsonb)',
                             'private.grant_drafted_rules_reset(bigint, bigint, text, jsonb, text, text)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, f, 'execute')),
  array['public.grant_profile_item_remove(bigint, text) authenticated', 'public.grant_profile_review_save(bigint, jsonb) authenticated',
        'public.grant_profile_save(jsonb) service_role'],
  'the worker saves, members review and remove, and no API role calls the helper');
-- Task 28c fix round 1: grant_profile_review_approve, re-created whole, keeps its security, search_path and grants
select is((select p.prosecdef || ' ' || array_to_string(p.proconfig, ',') from pg_proc p where p.oid = 'public.grant_profile_review_approve(bigint)'::regprocedure),
  'true search_path=""', 'grant_profile_review_approve is security definer with an empty search_path');
select is((select array_agg(r order by r) from unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, 'public.grant_profile_review_approve(bigint)', 'execute')),
  array['authenticated'], '... and only members call it');

select * from finish();
rollback;
