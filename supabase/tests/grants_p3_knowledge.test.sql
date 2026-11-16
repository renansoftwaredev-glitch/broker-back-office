begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_sources.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(60);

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

-- Phase 3 Task 5 (spec §4.2, §7.2; rulings P3-12, P7): the knowledge store and its licence model. Fixtures (superuser; rolled back): agency P
-- is the platform's own (PO its owner); agency A has AO (owner), AA (admin) and AS (staff) and a funding client; agency B has BA (admin);
-- 6666 is a session in no agency. official_documents starts unapproved here.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('33333333-3333-3333-3333-333333333333'), ('55555555-5555-5555-5555-555555555555'), ('44444444-4444-4444-4444-444444444444'),
  ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-p'), ('agency-a'), ('agency-b');
update private.platform_settings set own_agency_id = (select id from agencies where name = 'agency-p');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-p', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-a', '33333333-3333-3333-3333-333333333333', 'owner'),
               ('agency-a', '22222222-2222-2222-2222-222222222222', 'admin'),
               ('agency-a', '55555555-5555-5555-5555-555555555555', 'staff'),
               ('agency-b', '44444444-4444-4444-4444-444444444444', 'admin')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key) select id, 'FA', 'funding' from agencies where name = 'agency-a';
update grant_sources set approved_by = null, approved_at = null where key = 'official_documents';
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated;
create function pg_temp.agency(p_name text) returns bigint language sql as $$ select id from public.agencies where name = p_name $$;
grant execute on function pg_temp.agency(text) to authenticated, service_role;
create function pg_temp.item(p_url text) returns bigint language sql as $$ select id from public.grant_knowledge_items where source_url = p_url $$;
grant execute on function pg_temp.item(text) to authenticated, service_role;
create function pg_temp.h(p text) returns text language sql as $$ select encode(sha256(convert_to(p, 'UTF8')), 'hex') $$;
grant execute on function pg_temp.h(text) to authenticated, service_role;
-- a fetched version with two sections, both with text
create function pg_temp.version(p_item bigint, p_body text) returns jsonb language sql as $$
  select jsonb_build_object('item_id', p_item, 'url_fetched', 'https://example.gov/doc.pdf', 'http_status', 200, 'mime', 'application/pdf',
    'bytes', 100, 'raw_sha256', pg_temp.h(p_body || 'raw'), 'text_hash', pg_temp.h(p_body), 'text_status', 'read', 'pages', 2,
    'page_starts', jsonb_build_array(0, 40), 'retrieved_from', 'https://example.gov', 'data_origin', 'live',
    'sections', jsonb_build_array(
      jsonb_build_object('section_no', 1, 'heading', 'Eligibility', 'section_kind', 'eligibility', 'page_from', 1, 'page_to', 1, 'char_start', 0,
                         'char_end', 39, 'section_hash', pg_temp.h(p_body || '1'), 'text', 'Small businesses may apply. ' || p_body),
      jsonb_build_object('section_no', 2, 'heading', 'Cost sharing', 'section_kind', 'budget', 'page_from', 2, 'page_to', 2, 'char_start', 40,
                         'char_end', 80, 'section_hash', pg_temp.h(p_body || '2'), 'text', 'Cost sharing is not required.')));
$$;
grant execute on function pg_temp.version(bigint, text) to authenticated, service_role;

-- a public grant, and agency A's own (staff-entered, private) grant
select public.grant_opportunity_upsert('{"source_key": "grants_gov", "source_id": "p3k-1", "data_origin": "live", "retrieved_from": "https://api.grants.gov",
  "title": "A public grant", "funder_code": "NSF", "official_url": "https://grants.gov/search-results-detail/1", "source_status": "posted"}'::jsonb);
insert into grant_opportunities (source_key, source_id, owner_agency_id, data_origin, retrieved_from, title, official_url, source_status, content_hash,
                                 review_state)
  select 'staff', 'p3k-private', id, 'live', 'https://www.energy.ca.gov', 'A private grant', 'https://www.energy.ca.gov/p', 'open', 'x', 'pending'
  from agencies where name = 'agency-a';
-- security definer: agency B's test passes the real id of A's private grant, which B cannot read
create function pg_temp.grant_id(p_source_id text) returns bigint language sql security definer as $$ select id from public.grant_opportunities where source_id = p_source_id $$;
grant execute on function pg_temp.grant_id(text) to authenticated, service_role;

-- ---------------------------------------------------------------- columns and checks

select col_not_null('public', 'grant_knowledge_items', 'data_origin', 'items: data_origin is not null');
select col_not_null('public', 'grant_knowledge_items', 'retrieved_from', 'items: retrieved_from is not null');
select col_not_null('public', 'grant_knowledge_versions', 'data_origin', 'versions: data_origin is not null');
select col_not_null('public', 'grant_knowledge_versions', 'retrieved_from', 'versions: retrieved_from is not null');
select col_not_null('public', 'grant_knowledge_versions', 'text_hash', 'versions: text_hash is not null');
select col_not_null('public', 'grant_knowledge_versions', 'page_starts', 'versions: page_starts is not null (P3-12)');
select col_not_null('public', 'grant_knowledge_sections', 'section_hash', 'sections: section_hash is not null');
select throws_ok($$insert into grant_knowledge_items (scope, doc_type, title, source_url, licence_status, evidence_label, data_origin, retrieved_from)
  values ('global', 'other', 'x', 'https://x.gov/a', 'link_only', 'verified', 'fixture', 'tests')$$,
  'GR008', null, 'a fixture item without the seed flag raises GR008');
select throws_ok($$insert into grant_knowledge_items (scope, doc_type, title, source_url, licence_status, evidence_label, data_origin, retrieved_from)
  values ('global', 'other', 'x', 'https://x.gov/a', 'excluded', 'verified', 'live', 'https://x.gov')$$,
  '23514', null, 'an excluded item without excluded_reason is refused');
select throws_ok($$insert into grant_knowledge_items (scope, doc_type, title, source_url, licence_status, licence_basis, evidence_label, data_origin, retrieved_from)
  values ('global', 'other', 'x', 'https://x.gov/a', 'licensed', 'agreement 1', 'verified', 'live', 'https://x.gov')$$,
  '23514', null, 'a licensed item must belong to an agency');
select throws_ok($$insert into grant_knowledge_items (scope, doc_type, title, source_url, licence_status, evidence_label, data_origin, retrieved_from)
  values ('program', 'nofo', 'x', 'https://x.gov/a', 'link_only', 'verified', 'live', 'https://x.gov')$$,
  '23514', null, 'a program item needs its grant');

-- ---------------------------------------------------------------- grant_knowledge_item_auto (service role)

set local role service_role;
select public.grant_knowledge_item_auto(jsonb_build_object('opportunity_id', pg_temp.grant_id('p3k-1'), 'source_url', v.u, 'title', v.t, 'doc_type', 'nofo',
  'freshness_days', 90, 'data_origin', 'live', 'retrieved_from', 'https://api.grants.gov'))
  from (values ('https://www.energy.ca.gov/a.pdf', 'State page'), ('https://example.org/b.pdf', 'Other page'), ('https://www.nsf.gov/c.pdf', 'NSF page')) v (u, t);
reset role;
select is((select licence_status || ' ' || max_quote_words || ' ' || licence_basis from grant_knowledge_items where source_url = 'https://www.energy.ca.gov/a.pdf'),
  'link_only 30 Not a federal work (www.energy.ca.gov): link only', 'an attachment on energy.ca.gov enters as link_only with 30-word quotes');
select is((select licence_status || ' ' || max_quote_words from grant_knowledge_items where source_url = 'https://example.org/b.pdf'),
  'link_only 30', 'an attachment on example.org enters as link_only with 30-word quotes');
select is((select licence_status || ' ' || coalesce(max_quote_words::text, 'none') || ' ' || licence_basis || ' ' || coalesce(reviewed_by::text, 'unreviewed')
           from grant_knowledge_items where source_url = 'https://www.nsf.gov/c.pdf'),
  'public_domain_us_gov none 17 U.S.C. 105; federal notice from www.nsf.gov unreviewed', 'an attachment on nsf.gov enters as public domain, not reviewed');
set local role service_role;
select is(public.grant_knowledge_item_auto(jsonb_build_object('opportunity_id', pg_temp.grant_id('p3k-1'), 'source_url', 'https://www.nsf.gov/c.pdf',
  'title', 'Again', 'data_origin', 'live', 'retrieved_from', 'https://api.grants.gov')), pg_temp.item('https://www.nsf.gov/c.pdf'),
  'registering the same address again returns the same item');
reset role;

-- ---------------------------------------------------------------- grant_knowledge_version_save (service role)

set local role service_role;
select throws_ok($$select public.grant_knowledge_version_save(pg_temp.version(pg_temp.item('https://www.nsf.gov/c.pdf'), 'n1'))$$,
  'GR029', null, 'a version is refused while official_documents is not approved');
reset role;
update grant_sources set approved_at = now(), approved_by = '11111111-1111-1111-1111-111111111111' where key = 'official_documents';
set local role service_role;
select public.grant_knowledge_version_save(pg_temp.version(pg_temp.item('https://www.energy.ca.gov/a.pdf'), 's1'));
select public.grant_knowledge_version_save(pg_temp.version(pg_temp.item('https://www.nsf.gov/c.pdf'), 'n1'));
reset role;
select results_eq($$select count(*)::int, count(*) filter (where s.text is null)::int, bool_and(s.section_hash is not null), bool_and(not v.text_stored)
                    from grant_knowledge_sections s join grant_knowledge_versions v on v.id = s.version_id
                    where s.item_id = pg_temp.item('https://www.energy.ca.gov/a.pdf')$$,
  $$values (2, 2, true, true)$$, 'a link_only item''s version stores its sections with no text and with their hashes');
select results_eq($$select count(*)::int, count(*) filter (where s.text is not null)::int, bool_and(v.text_stored)
                    from grant_knowledge_sections s join grant_knowledge_versions v on v.id = s.version_id
                    where s.item_id = pg_temp.item('https://www.nsf.gov/c.pdf')$$,
  $$values (2, 2, true)$$, 'a public-domain item''s version stores the text');
select ok((select bool_or(search @@ websearch_to_tsquery('english', 'cost sharing')) from grant_knowledge_sections
           where item_id = pg_temp.item('https://www.nsf.gov/c.pdf')), 'the stored sections are searchable');
select is((select current_version_id from grant_knowledge_items where id = pg_temp.item('https://www.nsf.gov/c.pdf')),
  (select id from grant_knowledge_versions where item_id = pg_temp.item('https://www.nsf.gov/c.pdf')), 'the version is the item''s current one');
set local role service_role;
select is(public.grant_knowledge_version_save(pg_temp.version(pg_temp.item('https://www.nsf.gov/c.pdf'), 'n1')),
  (select id from grant_knowledge_versions where item_id = pg_temp.item('https://www.nsf.gov/c.pdf')), 'the same text again returns the stored version');
reset role;
select is((select count(*)::int from grant_knowledge_versions where item_id = pg_temp.item('https://www.nsf.gov/c.pdf')), 1, 'and adds no version');

-- grant_knowledge_item_checked
set local role service_role;
select public.grant_knowledge_item_checked(pg_temp.item('https://www.nsf.gov/c.pdf'), 'http_404');
reset role;
select results_eq($$select last_checked_at = now(), last_check_code, next_check_at = now() + interval '90 days' from grant_knowledge_items
                    where id = pg_temp.item('https://www.nsf.gov/c.pdf')$$,
  $$values (true, 'http_404'::text, true)$$, 'a fetch attempt records when, its code and the next check');

-- ---------------------------------------------------------------- the platform owner's review of a shared item

select is(private.grant_knowledge_retrievable((select i from grant_knowledge_items i where id = pg_temp.item('https://www.nsf.gov/c.pdf')), pg_temp.agency('agency-b')),
  false, 'an auto-registered item is not retrievable before a review');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select public.grant_knowledge_item_review(pg_temp.item('https://www.nsf.gov/c.pdf'),
  '{"licence_status": "public_domain_us_gov", "licence_basis": "17 U.S.C. 105"}'::jsonb)$$, 'GR030', null, 'another agency''s admin cannot review a shared item');
select throws_ok($$select public.grant_knowledge_item_exclude(pg_temp.item('https://www.nsf.gov/c.pdf'), 'no')$$, 'GR030', null,
  'another agency''s admin cannot exclude a shared item');
select throws_ok($$select public.grant_knowledge_item_revoke(pg_temp.item('https://www.nsf.gov/c.pdf'))$$, 'GR030', null,
  'another agency''s admin cannot revoke a shared item');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select public.grant_knowledge_item_review(pg_temp.item('https://www.nsf.gov/c.pdf'),
  '{"licence_status": "public_domain_us_gov", "licence_basis": "17 U.S.C. 105; federal notice from www.nsf.gov", "third_party_flags": ["logo"]}'::jsonb);
reset role;
select is(private.grant_knowledge_retrievable((select i from grant_knowledge_items i where id = pg_temp.item('https://www.nsf.gov/c.pdf')), pg_temp.agency('agency-b')),
  true, 'the platform owner''s review of a shared item makes it reviewed for agency B too');
select is((select action || ' ' || agency_id from audit_log where object_type = 'grant_knowledge_item' and object_id = pg_temp.item('https://www.nsf.gov/c.pdf')::text),
  'grant_knowledge.review ' || pg_temp.agency('agency-p'), 'the review of a shared item is audited on the platform''s own agency');

-- ---------------------------------------------------------------- revoke

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select public.grant_knowledge_item_revoke(pg_temp.item('https://www.nsf.gov/c.pdf'));
reset role;
select results_eq($$select count(*) filter (where s.text is null)::int, count(*) filter (where s.section_hash = pg_temp.h('n1' || s.section_no))::int,
                           bool_and(not v.text_stored)
                    from grant_knowledge_sections s join grant_knowledge_versions v on v.id = s.version_id
                    where s.item_id = pg_temp.item('https://www.nsf.gov/c.pdf')$$,
  $$values (2, 2, true)$$, 'revoking deletes the stored text and keeps each section_hash');
select is(private.grant_knowledge_retrievable((select i from grant_knowledge_items i where id = pg_temp.item('https://www.nsf.gov/c.pdf')), pg_temp.agency('agency-b')),
  false, 'a revoked item is not retrievable');

-- ---------------------------------------------------------------- an agency's items: add, review, exclude

set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select ok(public.grant_knowledge_item_add(jsonb_build_object('agency_id', pg_temp.agency('agency-a'), 'scope', 'program', 'opportunity_id', pg_temp.grant_id('p3k-1'),
  'doc_type', 'faq', 'title', 'A reported FAQ', 'source_url', 'https://aggregator.example.com/faq', 'evidence_label', 'reported')) > 0,
  'an admin adds an item for the agency');
select ok(public.grant_knowledge_item_add(jsonb_build_object('agency_id', pg_temp.agency('agency-a'), 'scope', 'global', 'doc_type', 'policy_guide',
  'title', 'A guide', 'source_url', 'https://www.example.org/guide', 'evidence_label', 'verified', 'summary_note', 'Covers budgets.')) > 0,
  'an admin adds a verified item');
select throws_ok($$select public.grant_knowledge_item_review(pg_temp.item('https://aggregator.example.com/faq'),
  '{"licence_status": "link_only", "licence_basis": "link only"}'::jsonb)$$, 'GR045', null, 'a reported item cannot be reviewed (GR045)');
select throws_ok($$select public.grant_knowledge_item_review(pg_temp.item('https://www.example.org/guide'), '{"licence_status": "open_licence"}'::jsonb)$$,
  'GR032', null, 'a review with no licence_basis raises GR032');
select throws_ok($$select public.grant_knowledge_item_review(pg_temp.item('https://www.example.org/guide'),
  '{"licence_status": "licensed", "licence_basis": "Agreement", "licence_scope": ["store"]}'::jsonb)$$,
  'GR032', null, 'a licensed review with no licence_reference raises GR032');
select throws_ok($$select public.grant_knowledge_item_exclude(pg_temp.item('https://www.example.org/guide'), '  ')$$, '22023', null,
  'excluding without a reason is refused');
select public.grant_knowledge_item_exclude(pg_temp.item('https://www.example.org/guide'), 'A FOIA-released application, no permission on file');
reset role;
select is((select licence_status || ' ' || coalesce(reviewed_by::text, 'unreviewed') from grant_knowledge_items where id = pg_temp.item('https://www.example.org/guide')),
  'excluded unreviewed', 'an excluded item is excluded and carries no review');
select results_eq($$select array_agg(distinct n.user_id::text), count(*)::int, min(n.link), min(n.text) from notifications n
                    where n.engine_key like 'grant_knowledge_review:%'$$,
  $$values (array['33333333-3333-3333-3333-333333333333'], 2, '/clients/' || (select id from clients where name = 'FA') || '/grants/knowledge',
            'A knowledge item is waiting for licence review: A guide.')$$,
  'each added item tells the agency''s owners and admins (not the admin who added it, not staff) that it waits for licence review');

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select public.grant_knowledge_item_add(jsonb_build_object('agency_id', pg_temp.agency('agency-a'), 'scope', 'global', 'doc_type', 'other',
  'title', 'x', 'source_url', 'https://www.example.org/s', 'evidence_label', 'verified'))$$, 'GR004', null, 'staff cannot add an item');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select public.grant_knowledge_item_add(jsonb_build_object('scope', 'global', 'doc_type', 'other', 'title', 'x',
  'source_url', 'https://www.example.org/shared', 'evidence_label', 'verified'))$$, 'GR030', null, 'an agency admin cannot add a shared item');
select throws_ok($$select public.grant_knowledge_item_add(jsonb_build_object('agency_id', pg_temp.agency('agency-a'), 'scope', 'global', 'doc_type', 'other',
  'title', 'x', 'source_url', 'https://www.example.org/ssn', 'evidence_label', 'verified', 'summary_note', 'Owner SSN 123-45-6789'))$$,
  'CR020', null, 'a summary_note holding an SSN is refused');
select throws_ok($$select public.grant_knowledge_item_add(jsonb_build_object('agency_id', pg_temp.agency('agency-a'), 'scope', 'global', 'doc_type', 'other',
  'title', 'x', 'source_url', 'https://www.example.org/ein', 'evidence_label', 'verified', 'summary_note', 'EIN 12-3456789'))$$,
  'CR020', null, 'a summary_note holding an EIN is refused');
select throws_ok($$insert into grant_knowledge_items (scope, doc_type, title, source_url, licence_status, evidence_label, data_origin, retrieved_from)
  values ('global', 'other', 'x', 'https://x.gov/a', 'link_only', 'verified', 'live', 'https://x.gov')$$, '42501', null, 'a member cannot insert an item');
select throws_ok($$select public.grant_knowledge_version_save(pg_temp.version(1, 'm'))$$, '42501', null, 'a member cannot call grant_knowledge_version_save');
reset role;

-- ---------------------------------------------------------------- an agency's private grant

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select public.grant_knowledge_item_add(jsonb_build_object('agency_id', pg_temp.agency('agency-b'), 'scope', 'program',
  'opportunity_id', pg_temp.grant_id('p3k-private'), 'doc_type', 'nofo', 'title', 'x', 'source_url', 'https://www.energy.ca.gov/x', 'evidence_label', 'verified'))$$,
  'GR021', null, 'agency B cannot register an item for agency A''s private grant');
reset role;
set local role service_role;
select public.grant_knowledge_item_auto(jsonb_build_object('opportunity_id', pg_temp.grant_id('p3k-private'), 'source_url', 'https://www.nsf.gov/private.pdf',
  'title', 'Private attachment', 'data_origin', 'live', 'retrieved_from', 'https://www.energy.ca.gov'));
select public.grant_knowledge_version_save(pg_temp.version((select id from grant_knowledge_items where source_url = 'https://www.nsf.gov/private.pdf'), 'p1'));
reset role;
select is((select owner_agency_id from grant_knowledge_items where source_url = 'https://www.nsf.gov/private.pdf'), pg_temp.agency('agency-a'),
  'an item registered for agency A''s private grant is agency A''s');
create function pg_temp.private_rows() returns int[] language sql as $$
  select array[(select count(*)::int from public.grant_knowledge_items where source_url = 'https://www.nsf.gov/private.pdf'),
               (select count(*)::int from public.grant_knowledge_versions v where v.retrieved_from = 'https://example.gov' and v.owner_agency_id is not null),
               (select count(*)::int from public.grant_knowledge_sections s where s.owner_agency_id is not null)];
$$;
grant execute on function pg_temp.private_rows() to authenticated;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.private_rows(), array[0, 0, 0], 'agency B reads none of it: the item, its versions or its sections');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is(pg_temp.private_rows(), array[1, 1, 2], 'agency A''s staff read the item, its version and its sections');
reset role;

-- ---------------------------------------------------------------- playbooks

set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select public.grant_knowledge_playbook_save(jsonb_build_object('agency_id', pg_temp.agency('agency-a'), 'title', 'x',
  'sections', jsonb_build_array(jsonb_build_object('heading', 'Who', 'text', 'Call 123-45-6789'))))$$, 'CR020', null, 'a playbook holding an SSN is refused');
select ok(public.grant_knowledge_playbook_save(jsonb_build_object('agency_id', pg_temp.agency('agency-a'), 'title', 'Our SBIR playbook',
  'sections', jsonb_build_array(jsonb_build_object('heading', 'Start early', 'text', 'Register in SAM first.', 'section_kind', 'submission'),
                                jsonb_build_object('heading', 'Budget', 'text', 'Keep indirect costs within the cap.')))) > 0, 'an admin saves a playbook');
reset role;
select results_eq($$select i.licence_status, coalesce(i.source_url, 'none'), i.retrieved_from, v.retrieved_from, v.text_stored, i.reviewed_by::text
                    from grant_knowledge_items i join grant_knowledge_versions v on v.id = i.current_version_id where i.title = 'Our SBIR playbook'$$,
  $$values ('agency_owned'::text, 'none'::text, 'agency'::text, 'agency'::text, true, '22222222-2222-2222-2222-222222222222'::text)$$,
  'a playbook saves agency_owned with no source_url, retrieved_from agency and its writer as reviewer');
select results_eq($$select s.section_no, s.section_kind, s.char_start, s.char_end, s.text from grant_knowledge_sections s
                    join grant_knowledge_items i on i.id = s.item_id where i.title = 'Our SBIR playbook' order by s.section_no$$,
  $$values (1, 'submission'::text, 0, 22, 'Register in SAM first.'::text), (2, 'other'::text, 24, 59, 'Keep indirect costs within the cap.'::text)$$,
  'its text is split into sections with their offsets in the joined text');
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is(public.grant_knowledge_playbook_save(jsonb_build_object('id', (select id from grant_knowledge_items where title = 'Our SBIR playbook'),
  'agency_id', pg_temp.agency('agency-a'), 'title', 'Our SBIR playbook',
  'sections', jsonb_build_array(jsonb_build_object('heading', 'Start early', 'text', 'Register in SAM first.', 'section_kind', 'submission'),
                                jsonb_build_object('heading', 'Budget', 'text', 'Keep indirect costs within the cap.')))),
  (select id from grant_knowledge_items where title = 'Our SBIR playbook'), 'saving the same playbook again keeps its item');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(array[(select count(*)::int from grant_knowledge_items where doc_type = 'playbook'),
                (select count(*)::int from grant_knowledge_sections where owner_agency_id = pg_temp.agency('agency-a'))],
  array[0, 0], 'another agency''s admin cannot read an agency-owned playbook or its sections');
reset role;
select is((select count(*)::int from grant_knowledge_versions v join grant_knowledge_items i on i.id = v.item_id where i.title = 'Our SBIR playbook'), 1,
  'the same text again adds no version');

-- ---------------------------------------------------------------- who reads

set local role anon;
select throws_ok($$select count(*) from grant_knowledge_items$$, '42501', null, 'anonymous cannot read the items');
reset role;
set local role authenticated;
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is(array[(select count(*)::int from grant_knowledge_items), (select count(*)::int from grant_knowledge_versions),
                (select count(*)::int from grant_knowledge_sections)], array[0, 0, 0], 'a session in no agency reads nothing');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select count(*)::int from grant_knowledge_items where owner_agency_id is null), 3, 'any agency member reads the shared items');
reset role;

-- ---------------------------------------------------------------- the gate (kept for Task 18)

select is((select count(*)::int from grant_knowledge_sections s join grant_knowledge_items i on i.id = s.item_id
           where s.text is not null and i.licence_status in ('link_only', 'excluded')), 0, 'no link_only or excluded item has stored text');

select * from finish();
rollback;
