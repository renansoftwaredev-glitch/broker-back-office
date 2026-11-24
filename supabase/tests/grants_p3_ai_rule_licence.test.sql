begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_ai_rules.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(17);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 16 (task-16-carries.md items 1, 5 and 6; rulings T15-g, T15-i): the rule writers respect the cited item's licence on the
-- stored-text path (GR032), the coverage the Task 15 re-review asked for, and the notice on supersede. Fixtures (superuser; rolled back):
-- agency P is the platform's own (PO its owner); agency A has AO (owner), AA (admin) and AS (staff) and the funding client FA; agency B has BA
-- (admin), the funding client FB and its own private grant lic-b. The public grant lic-1 (funder us:l-leaf) has its own documents: agency A's
-- two licensed ones, one for storing but not quoting and one for storing and quoting, one public domain with a 6-word quote limit, a link-only page
-- (never fetched) and one public domain document that becomes link-only after a rule is recorded from it.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('33333333-3333-3333-3333-333333333333'), ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555');
insert into agencies (name) values ('agency-p'), ('agency-a'), ('agency-b');
update private.platform_settings set own_agency_id = (select id from agencies where name = 'agency-p');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-p', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-a', '33333333-3333-3333-3333-333333333333', 'owner'),
               ('agency-a', '22222222-2222-2222-2222-222222222222', 'admin'),
               ('agency-a', '55555555-5555-5555-5555-555555555555', 'staff'),
               ('agency-b', '44444444-4444-4444-4444-444444444444', 'admin')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key) select id, case name when 'agency-a' then 'FA' else 'FB' end, 'funding' from agencies where name in ('agency-a', 'agency-b');

insert into grant_funders (funder_key, name, kind, data_origin, retrieved_from) values ('us:l-leaf', 'Licence Institute', 'federal_agency', 'live', 'tests');
insert into grant_funder_codes (source_key, code, funder_id) select 'grants_gov', 'L-LEAF', id from grant_funders where funder_key = 'us:l-leaf';
select public.grant_opportunity_upsert(jsonb_build_object('source_key', 'grants_gov', 'source_id', 'lic-1', 'data_origin', 'live',
  'retrieved_from', 'https://api.grants.gov', 'title', 'A licence grant', 'funder_code', 'L-LEAF',
  'official_url', 'https://grants.gov/search-results-detail/lic-1', 'source_status', 'posted'));
-- agency B's own grant, entered by its staff (private: agency A cannot see it)
insert into grant_opportunities (source_key, source_id, owner_agency_id, data_origin, retrieved_from, title, official_url, source_status, content_hash,
                                 review_state)
  select 'staff', 'lic-b', id, 'live', 'https://www.energy.ca.gov', 'Agency B private grant', 'https://www.energy.ca.gov/lic-b', 'open', 'x', 'pending'
  from agencies where name = 'agency-b';

insert into grant_knowledge_items (owner_agency_id, scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, licence_reference,
                                   licence_scope, licence_expires_on, max_quote_words, evidence_label, data_origin, retrieved_from)
  select case when v.status = 'licensed' then aa.id end, 'program', o.id, v.doc, v.title, v.url, v.status, v.basis, v.ref, v.scope::text[], v.expires::date, v.max_words, 'verified', 'live', 'https://example.gov'
  from (values ('nofo', 'LIC stored not quoted', 'https://lic.example.gov/stored', 'licensed', 'A test agreement', 'Kept in a test', '{store}', '2099-01-01', null::int),
               ('nofo', 'LIC stored and quoted', 'https://lic.example.gov/quoted', 'licensed', 'A test agreement', 'Kept in a test', '{store,quote}', '2099-01-01', null),
               ('notice', 'LIC limited', 'https://lic.example.gov/limited', 'public_domain_us_gov', '17 U.S.C. 105', null, null, null, 6),
               ('program_page', 'LIC link page', 'https://lic.example.gov/link', 'link_only', null, null, null, null, 30),
               ('faq', 'LIC turned', 'https://lic.example.gov/turned', 'public_domain_us_gov', '17 U.S.C. 105', null, null, null, null)
       ) v (doc, title, url, status, basis, ref, scope, expires, max_words)
  cross join grant_opportunities o cross join (select id from agencies where name = 'agency-a') aa where o.source_id = 'lic-1';
insert into grant_knowledge_versions (item_id, owner_agency_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  select id, owner_agency_id, encode(sha256(convert_to(source_url, 'UTF8')), 'hex'), 'read', true, '{0}', 'https://example.gov', 'live'
  from grant_knowledge_items where title like 'LIC %' and title <> 'LIC link page';
insert into grant_knowledge_sections (version_id, item_id, owner_agency_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, i.id, i.owner_agency_id, 1, 'Use of AI', 0, char_length(t.body), encode(sha256(convert_to(t.body, 'UTF8')), 'hex'), t.body
  from grant_knowledge_items i join grant_knowledge_versions v on v.item_id = i.id
  join (values ('LIC stored not quoted', 'Applicants may use AI tools to help prepare any part of this application.'),
               ('LIC stored and quoted', 'Applicants may use AI tools to help prepare any part of this application.'),
               ('LIC limited', 'Applicants must disclose generative assistance tools. State in the narrative which AI tools were used and for what purpose.'),
               ('LIC turned', 'Applicants may use AI tools to help prepare any part of this application.')) t (title, body)
    on t.title = i.title;
update grant_knowledge_items i set current_version_id = v.id from grant_knowledge_versions v where v.item_id = i.id and i.title like 'LIC %';

create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
create function pg_temp.agency(p_name text) returns bigint language sql as $$ select id from public.agencies where name = p_name $$;
-- security definer: these look up rows the caller may not read
create function pg_temp.grant_id(p_source_id text) returns bigint language sql security definer as $$ select id from public.grant_opportunities where source_id = p_source_id $$;
create function pg_temp.item(p_title text) returns bigint language sql security definer as $$ select id from public.grant_knowledge_items where title = p_title $$;
create function pg_temp.section(p_title text) returns bigint language sql security definer as $$
  select s.id from public.grant_knowledge_sections s join public.grant_knowledge_items i on i.id = s.item_id and i.current_version_id = s.version_id
  where i.title = p_title and s.section_no = 1;
$$;
-- a program-level rule on lic-1 by agency A, citing the item's first section (or the item itself when p_by_item)
create function pg_temp.record(p_rule text, p_title text, p_quote text, p_disclosure text default null, p_by_item boolean default false) returns bigint language sql as $$
  select public.grant_ai_rule_record(jsonb_build_object('agency_id', pg_temp.agency('agency-a'), 'opportunity_id', pg_temp.grant_id('lic-1'), 'rule', p_rule,
    'quote', p_quote, 'disclosure_text', p_disclosure)
    || case when p_by_item then jsonb_build_object('item_id', pg_temp.item(p_title)) else jsonb_build_object('section_id', pg_temp.section(p_title)) end);
$$;
grant execute on function pg_temp.as_user(text), pg_temp.agency(text), pg_temp.grant_id(text), pg_temp.item(text), pg_temp.section(text),
  pg_temp.record(text, text, text, text, boolean) to authenticated;

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');

-- ---------------------------------------------------------------- carry 5: the licence on the stored-text path (GR032)

select throws_ok($$select pg_temp.record('allowed', 'LIC stored not quoted', 'Applicants may use AI tools to help prepare any part of this application.')$$,
  'GR032', 'This document''s license does not let us quote these words.',
  'a quote from a document whose licence lets us store its text but not quote it is refused (GR032)');
select ok(pg_temp.record('allowed', 'LIC stored and quoted', 'Applicants may use AI tools to help prepare any part of this application.') > 0,
  'the same words from a document licensed for quoting are recorded');
select throws_ok($$select pg_temp.record('disclosure_required', 'LIC limited',
  'Applicants must disclose generative assistance tools. State in the narrative which AI tools were used')$$,
  'GR032', null, 'a quote longer than the document''s quote limit (6 words) is refused (GR032)');
select ok(pg_temp.record('disclosure_required', 'LIC limited', 'Applicants must disclose generative assistance tools.') > 0,
  'a quote within the limit (6 words) is recorded');
select throws_ok($$select pg_temp.record('disclosure_required', 'LIC limited', 'Applicants must disclose generative assistance tools.',
  'State in the narrative which AI tools were used and for what purpose.')$$,
  'GR032', null, 'a disclosure text longer than the quote limit is refused too (GR032)');

-- ---------------------------------------------------------------- carry 6: coverage

select throws_ok($$select public.grant_ai_rule_record(jsonb_build_object('agency_id', pg_temp.agency('agency-a'), 'opportunity_id', pg_temp.grant_id('lic-b'),
  'rule', 'prohibited', 'item_id', pg_temp.item('LIC link page'), 'quote', 'Applications written in whole or in part by AI tools will not be accepted.'))$$,
  'GR021', null, 'a rule on another agency''s private grant is refused as a grant not found (GR021)');
select throws_ok($$select pg_temp.record('prohibited', 'LIC link page', 'Applications written in whole or in part by AI tools will not be accepted.',
  'State in the narrative which AI tools were used and for what purpose.', true)$$,
  'GR048', null, 'a prohibited rule from a link-only document cannot carry a disclosure text (GR048)');
select ok(pg_temp.record('prohibited', 'LIC link page', 'Applications written in whole or in part by AI tools will not be accepted.', null, true) > 0,
  'without the disclosure text, the prohibited rule is recorded from the link-only document');

-- a pending allowed rule from stored text, whose document then becomes link-only (its stored text is dropped by the text guard)
select ok(pg_temp.record('allowed', 'LIC turned', 'Applicants may use AI tools to help prepare any part of this application.') > 0,
  'an allowed rule is recorded from the stored text');
reset role;
update grant_knowledge_items set licence_status = 'link_only', licence_basis = null, max_quote_words = 30 where title = 'LIC turned';
select is((select count(*)::int from grant_knowledge_sections where item_id = pg_temp.item('LIC turned') and text is not null), 0,
  'the document''s stored text is gone once it is link-only');
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select public.grant_ai_rule_approve((select id from grant_ai_use_rules where item_id = pg_temp.item('LIC turned')))$$,
  'GR048', null, 'approving the pending rule after its document became link-only is refused (GR048)');
select is((select approved_at from grant_ai_use_rules where item_id = pg_temp.item('LIC turned')), null, 'and the rule stays unapproved');

-- ---------------------------------------------------------------- carry 1: a supersede tells the owners and admins

select lives_ok($$select public.grant_ai_rule_approve((select id from grant_ai_use_rules where item_id = pg_temp.item('LIC stored and quoted')))$$,
  'the admin approves the allowed rule recorded from the quotable document');
select throws_ok($$select public.grant_ai_rule_supersede((select id from grant_ai_use_rules where item_id = pg_temp.item('LIC stored and quoted')),
  jsonb_build_object('rule', 'disclosure_required', 'section_id', pg_temp.section('LIC stored not quoted'),
                     'quote', 'Applicants may use AI tools to help prepare any part of this application.'), 'The funder now asks for disclosure.')$$,
  'GR032', null, 'a replacement quoting a document whose licence does not allow quoting is refused (GR032)');
select ok(public.grant_ai_rule_supersede((select id from grant_ai_use_rules where item_id = pg_temp.item('LIC stored and quoted')),
  jsonb_build_object('rule', 'prohibited', 'item_id', pg_temp.item('LIC link page'),
                     'quote', 'Applications written in whole or in part by AI tools will not be accepted.'), 'The funder now forbids it.') > 0,
  'the admin replaces it with a prohibited rule');
reset role;
select results_eq($$select array_agg(n.user_id::text order by n.user_id), min(n.link), min(n.text) from notifications n
                    where n.engine_key like 'grant_ai_rule_replaced:%'$$,
  $$values (array['33333333-3333-3333-3333-333333333333'],
            '/clients/' || (select id from clients where name = 'FA') || '/grants/' || pg_temp.grant_id('lic-1') || '/research',
            'An AI rule was replaced: A licence grant.')$$,
  'the agency''s other owners and admins (the owner; not the admin who replaced it) are told, with a link to the grant''s research page');
select is((select count(*)::int from notifications n where n.engine_key like 'grant_ai_rule_replaced:%'
           and n.user_id in ('44444444-4444-4444-4444-444444444444', '11111111-1111-1111-1111-111111111111')), 0,
  'nobody outside the agency is told');

select * from finish();
rollback;
