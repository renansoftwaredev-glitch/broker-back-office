begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_knowledge.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(33);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;
do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.grant_knowledge_items;
end $$;

-- Phase 3 Task 8 (spec §7.2, §7.4): grant_knowledge_search. Fixtures (superuser; rolled back): agency P is the platform's own (PO its owner);
-- agency A has AO (owner) and AS (staff); agency B has BA (admin); TW is staff of both A and B. official_documents is approved, so the
-- service role saves versions. Fix round 1 (task-8-review.md; ruling T8-a): a link-only item is never searched; an open licence's quote
-- carries its attribution (I-2); agency_id keeps the search to one agency (M-7); the query is cut at 200 characters (M-10).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('33333333-3333-3333-3333-333333333333'),
  ('55555555-5555-5555-5555-555555555555'), ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-p'), ('agency-a'), ('agency-b');
update private.platform_settings set own_agency_id = (select id from agencies where name = 'agency-p');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-p', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-a', '33333333-3333-3333-3333-333333333333', 'owner'),
               ('agency-a', '55555555-5555-5555-5555-555555555555', 'staff'),
               ('agency-b', '44444444-4444-4444-4444-444444444444', 'admin'),
               ('agency-a', '66666666-6666-6666-6666-666666666666', 'staff'),
               ('agency-b', '66666666-6666-6666-6666-666666666666', 'staff')) v (n, u, r) on v.n = a.name;
update grant_sources set approved_at = now(), approved_by = '11111111-1111-1111-1111-111111111111' where key = 'official_documents';
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated;
create function pg_temp.item(p_title text) returns bigint language sql security definer as $$ select id from public.grant_knowledge_items where title = p_title $$;
grant execute on function pg_temp.item(text) to authenticated, service_role;
create function pg_temp.h(p text) returns text language sql as $$ select encode(sha256(convert_to(p, 'UTF8')), 'hex') $$;
grant execute on function pg_temp.h(text) to authenticated, service_role;
-- an agency's section ids, read past row-level security (M-3: the comparison must not run under the caller's own policy)
create function pg_temp.agency_sections(p_agency text) returns bigint[] language sql security definer as $$
  select coalesce(array_agg(s.id), '{}') from public.grant_knowledge_sections s join public.agencies a on a.id = s.owner_agency_id where a.name = p_agency $$;
grant execute on function pg_temp.agency_sections(text) to authenticated;
-- a reviewed item, as its licence check leaves it (the writers' rules are grants_p3_knowledge.test.sql's)
create function pg_temp.add(p_title text, p_url text, p_status text, p_extra jsonb default '{}') returns bigint language sql as $$
  insert into public.grant_knowledge_items (owner_agency_id, scope, funder_id, doc_type, title, source_url, licence_status, licence_basis, licence_reference,
                                            licence_scope, licence_expires_on, max_quote_words, evidence_label, reviewed_by, reviewed_at, data_origin,
                                            retrieved_from, attribution_text)
  values ((p_extra ->> 'owner_agency_id')::bigint, coalesce(p_extra ->> 'scope', 'global'), (p_extra ->> 'funder_id')::bigint,
          coalesce(p_extra ->> 'doc_type', 'policy_guide'), p_title, p_url, p_status,
          case when p_status = 'public_domain_us_gov' then '17 U.S.C. 105; federal notice' when p_status = 'licensed' then 'Agreement 7'
               when p_status = 'open_licence' then 'CC BY 4.0' end,
          p_extra ->> 'licence_reference', array(select jsonb_array_elements_text(p_extra -> 'licence_scope')),
          (p_extra ->> 'licence_expires_on')::date, case when p_status = 'link_only' then 0 end, 'verified',
          case when coalesce((p_extra ->> 'unreviewed')::boolean, false) then null else '11111111-1111-1111-1111-111111111111'::uuid end,
          case when coalesce((p_extra ->> 'unreviewed')::boolean, false) then null else now() end, 'live', 'https://example.gov', p_extra ->> 'attribution_text')
  returning id;
$$;
-- a fetched version of the item, one section per [heading, kind, text]
create function pg_temp.ver(p_item bigint, p_sections jsonb) returns bigint language sql as $$
  select public.grant_knowledge_version_save(jsonb_build_object('item_id', p_item, 'url_fetched', 'https://example.gov/doc', 'http_status', 200,
    'mime', 'text/html', 'bytes', 100, 'raw_sha256', pg_temp.h(p_sections::text || 'raw'), 'text_hash', pg_temp.h(p_sections::text), 'text_status', 'read',
    'pages', 1, 'page_starts', jsonb_build_array(0), 'retrieved_from', 'https://example.gov', 'data_origin', 'live',
    'sections', (select jsonb_agg(jsonb_build_object('section_no', n, 'heading', s ->> 0, 'section_kind', s ->> 1, 'page_from', 1, 'page_to', 1,
                                                     'char_start', 0, 'char_end', char_length(s ->> 2), 'section_hash', pg_temp.h(s ->> 2), 'text', s ->> 2))
                 from jsonb_array_elements(p_sections) with ordinality x (s, n))));
$$;
grant execute on function pg_temp.ver(bigint, jsonb) to service_role;
-- the search's rows in a short form, for comparing
create function pg_temp.titles(p_query text, p_filters jsonb default '{}') returns text[] language sql as $$
  select coalesce(array_agg(distinct title order by title), '{}') from public.grant_knowledge_search(p_query, p_filters);
$$;
grant execute on function pg_temp.titles(text, jsonb) to authenticated;

select pg_temp.add('Uniform guidance', 'https://www.hhs.gov/guide.pdf', 'public_domain_us_gov',
  jsonb_build_object('scope', 'funder', 'funder_id', (select id from grant_funders where funder_key = 'us:hhs')));
-- Task 13b: the writer refuses a link-only item's version, so this page is read first and its check moved to link only after (it keeps its headings)
select pg_temp.add('State program page', 'https://www.energy.ca.gov/p.html', 'public_domain_us_gov', '{}');
select pg_temp.add('Old guide', 'https://www.nsf.gov/old.pdf', 'public_domain_us_gov', '{"doc_type": "nofo"}');
select pg_temp.add('New guide', 'https://www.nsf.gov/new.pdf', 'public_domain_us_gov', '{"doc_type": "nofo"}');
update grant_knowledge_items set superseded_by = pg_temp.item('New guide') where id = pg_temp.item('Old guide');
select pg_temp.add('Unreviewed notice', 'https://www.nsf.gov/notice.pdf', 'public_domain_us_gov', '{"unreviewed": true}');
select pg_temp.add('Licensed handbook', 'https://www.example.org/handbook', 'licensed', jsonb_build_object('owner_agency_id', (select id from agencies where name = 'agency-a'),
  'licence_reference', 'Contract 7', 'licence_scope', jsonb_build_array('store', 'summarize'), 'licence_expires_on', '2099-01-01'));
select pg_temp.add('Versioned guide', 'https://www.nsf.gov/versioned.pdf', 'public_domain_us_gov', '{}');
select pg_temp.add('Open handbook', 'https://www.example.org/open', 'open_licence', jsonb_build_object('licence_reference', 'https://creativecommons.org/licenses/by/4.0/',
  'licence_scope', jsonb_build_array('store', 'quote', 'summarize', 'model_processing'), 'attribution_text', 'Example Foundation, CC BY 4.0'));

set local role service_role;
select pg_temp.ver(pg_temp.item('Uniform guidance'), '[["Eligibility", "eligibility", "Small businesses may apply."], ["Cost sharing", "budget", "Cost sharing is not required for this program."]]');
select pg_temp.ver(pg_temp.item('State program page'), '[["Cost sharing rules", "budget", "Applicants match one dollar for every two."]]');
select pg_temp.ver(pg_temp.item('Old guide'), '[["Budget", "budget", "Cost sharing of 20 percent was required."]]');
select pg_temp.ver(pg_temp.item('New guide'), '[["Budget", "budget", "Cost sharing applies to equipment only."]]');
select pg_temp.ver(pg_temp.item('Unreviewed notice'), '[["Cost sharing", "budget", "Cost sharing waived."]]');
select pg_temp.ver(pg_temp.item('Licensed handbook'), '[["Chapter 3", "budget", "Cost sharing explained in plain words."]]');
select pg_temp.ver(pg_temp.item('Versioned guide'), '[["Matching funds", "budget", "Matching funds old wording."]]');
select pg_temp.ver(pg_temp.item('Versioned guide'), '[["Matching funds", "budget", "Matching funds new wording."]]');
select pg_temp.ver(pg_temp.item('Open handbook'), '[["Match rules", "budget", "Cost sharing may come from partners."]]');
reset role;
update grant_knowledge_items set licence_status = 'link_only', licence_basis = null, max_quote_words = 0 where id = pg_temp.item('State program page');

-- agency A's own playbook, through its writer
set local role authenticated;
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select public.grant_knowledge_playbook_save(jsonb_build_object('agency_id', (select id from agencies where name = 'agency-a'), 'title', 'A playbook',
  'sections', jsonb_build_array(jsonb_build_object('heading', 'Cost sharing tips', 'section_kind', 'budget', 'text', 'Ask the funder about cost sharing early.'))));
reset role;

-- ---------------------------------------------------------------- the function

select is((select prosecdef from pg_proc where oid = 'public.grant_knowledge_search(text, jsonb, integer)'::regprocedure), false,
  'the search is security invoker, so row-level security applies to the caller');
select ok(not has_function_privilege('anon', 'public.grant_knowledge_search(text, jsonb, integer)', 'execute')
          and has_function_privilege('authenticated', 'public.grant_knowledge_search(text, jsonb, integer)', 'execute'),
  'members may search; anonymous callers may not');

-- ---------------------------------------------------------------- what agency A's staff find

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select ok(not ('State program page' = any (pg_temp.titles('cost sharing'))),
  'a link_only item is never searched, even by a heading it kept: the Documents list shows its title, link and note (T8-a)');
select ok((select headline like '%' || chr(2) || 'Cost' || chr(3) || ' ' || chr(2) || 'sharing' || chr(3) || '%'
           from public.grant_knowledge_search('cost sharing', '{}') where title = 'Uniform guidance' and heading = 'Cost sharing'),
  'a public-domain item''s section has a headline, its matched words marked');
select results_eq($$select source_url, retrieved_at is not null, data_origin, superseded_by_title is null, attribution_text is null
                    from public.grant_knowledge_search('cost sharing', '{}') where title = 'Uniform guidance' and heading = 'Cost sharing'$$,
  $$values ('https://www.hhs.gov/guide.pdf'::text, true, 'live'::text, true, true)$$, 'a hit carries its source address, retrieval date and origin');
select results_eq($$select headline is not null, attribution_text from public.grant_knowledge_search('cost sharing', '{}') where title = 'Open handbook'$$,
  $$values (true, 'Example Foundation, CC BY 4.0'::text)$$, 'an open licence''s quote comes with its attribution (I-2)');
select results_eq($$select headline is null from public.grant_knowledge_search('cost sharing', '{}') where title = 'Licensed handbook'$$,
  $$values (true)$$, 'a licensed item whose scope leaves out quote has its text stored but no headline');
select is((select count(*)::int from grant_knowledge_sections where item_id = pg_temp.item('Licensed handbook') and text is not null), 1,
  '(its text is stored: the scope allows store)');
select ok(not ('Old guide' = any (pg_temp.titles('cost sharing'))), 'a superseded item is left out by default');
select results_eq($$select superseded_by_title from public.grant_knowledge_search('cost sharing', '{"include_superseded": true}') where title = 'Old guide'$$,
  $$values ('New guide'::text)$$, 'asked for history, a superseded item is found with the title that replaced it');
select ok(not ('Unreviewed notice' = any (pg_temp.titles('cost sharing'))), 'an item without its licence check is not searched');
select ok('A playbook' = any (pg_temp.titles('cost sharing')), 'agency A''s staff find agency A''s playbook');
select results_eq($$select heading, headline is not null from public.grant_knowledge_search('matching funds', '{}') where title = 'Versioned guide'$$,
  $$values ('Matching funds'::text, true)$$, 'only the current version''s sections are searched');
select ok((select headline like '%new' || '%' from public.grant_knowledge_search('matching funds', '{}') where title = 'Versioned guide'),
  '(the current version''s text)');

-- filters
select results_eq($$select distinct s.section_kind from public.grant_knowledge_search('cost sharing or small businesses', '{"section_kind": ["eligibility"]}') r
                    join grant_knowledge_sections s on s.id = r.section_id$$,
  $$values ('eligibility'::text)$$, 'section_kind {eligibility} returns only eligibility sections');
select ok((select count(distinct s.section_kind) from public.grant_knowledge_search('cost sharing or small businesses', '{}') r
           join grant_knowledge_sections s on s.id = r.section_id) > 1, '(without it, other kinds are found too)');
select is(pg_temp.titles('cost sharing', jsonb_build_object('funder_id', (select id from grant_funders where funder_key = 'us:hhs-nih'))),
  array['Uniform guidance'], 'a funder finds the items of its parents too (NIH finds the HHS guidance)');
select is(pg_temp.titles('cost sharing', jsonb_build_object('funder_id', (select id from grant_funders where funder_key = 'us:nsf'))),
  '{}'::text[], 'another funder does not find them');
select is(pg_temp.titles('cost sharing', '{"licence_status": ["licensed"]}'), array['Licensed handbook'], 'licence_status filters by licence');
select is(pg_temp.titles('cost sharing', '{"doc_type": ["playbook"]}'), array['A playbook'], 'doc_type filters by document type');
select is(pg_temp.titles('cost sharing', '{"scope": "funder"}'), array['Uniform guidance'], 'scope filters by scope');
select is((select count(*)::int from public.grant_knowledge_search('cost sharing', '{}', 1)), 1, 'p_limit caps the rows');
select is((select count(*)::int from public.grant_knowledge_search('  ', '{}')), 0, 'a blank query finds nothing');
select ok((select count(*) from public.grant_knowledge_search('cost ' || repeat('or zzzq ', 30), '{}')) > 0, '(an either-word query finds a word in its first 200 characters)');
select is((select count(*)::int from public.grant_knowledge_search(repeat('zzzq or ', 30) || 'cost', '{}')), 0,
  'the query is cut at 200 characters: a word after them is not searched (M-10)');
select ok((select count(*) from public.grant_knowledge_search('cost sharing', '{}') where section_id = any (pg_temp.agency_sections('agency-a'))) > 0,
  '(agency A''s staff find agency A''s own sections)');

-- a member of two agencies: agency_id keeps the search to the client's agency (M-7)
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select ok(not ('A playbook' = any (pg_temp.titles('cost sharing', jsonb_build_object('agency_id', (select id from agencies where name = 'agency-b'))))),
  'searching for agency B leaves out agency A''s own items, though the caller is in both');
select ok('A playbook' = any (pg_temp.titles('cost sharing', jsonb_build_object('agency_id', (select id from agencies where name = 'agency-a')))),
  '(searching for agency A finds them)');

-- ---------------------------------------------------------------- another agency, and a revoked licence

select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select ok(not ('A playbook' = any (pg_temp.titles('cost sharing'))) and not ('Licensed handbook' = any (pg_temp.titles('cost sharing'))),
  'agency B''s search never returns agency A''s playbook or licensed item');
select ok('Uniform guidance' = any (pg_temp.titles('cost sharing')), '(agency B finds the shared items)');
select is((select count(*)::int from public.grant_knowledge_search('cost sharing', '{}') where section_id = any (pg_temp.agency_sections('agency-a'))), 0,
  'no section of agency A at all, compared with A''s section ids read past row-level security (M-3)');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select public.grant_knowledge_item_revoke(pg_temp.item('Licensed handbook'));
select ok(not ('Licensed handbook' = any (pg_temp.titles('cost sharing'))), 'a revoked item is no longer searched');
reset role;
set local role anon;
select throws_ok($$select * from public.grant_knowledge_search('cost sharing', '{}')$$, '42501', null, 'an anonymous caller is refused');
reset role;

select * from finish();
rollback;
