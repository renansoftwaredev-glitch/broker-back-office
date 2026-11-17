begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_sources.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(115);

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
select public.grant_knowledge_version_save(pg_temp.version(pg_temp.item('https://www.nsf.gov/c.pdf'), 'n1'));
reset role;
-- (Task 13b: a link-only item has no version to save, ruling T8-a; the version kept without text is the I7 case's licensed document below)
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
-- Task 7 fix round 1 (20261115000700): the reused version takes the new fetch's validators and time, so the next check can get a 304
set local role service_role;
select public.grant_knowledge_version_save(pg_temp.version(pg_temp.item('https://www.nsf.gov/c.pdf'), 'n1')
  || jsonb_build_object('etag', '"e2"', 'last_modified', 'Tue, 03 Nov 2026 10:00:00 GMT', 'retrieved_at', '2026-11-16T09:00:00Z'));
reset role;
select results_eq($$select count(*)::int, max(etag), max(last_modified), max(retrieved_at) from grant_knowledge_versions
                    where item_id = pg_temp.item('https://www.nsf.gov/c.pdf')$$,
  $$values (1, '"e2"', 'Tue, 03 Nov 2026 10:00:00 GMT', '2026-11-16T09:00:00Z'::timestamptz)$$,
  'the same text again keeps one version and takes the new ETag, Last-Modified and retrieval time');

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

-- ================================================================ fix round 1 (task-5-review.md; migration 20261115000510)

-- I1, M1, M9: an address is read the same way by the fetcher (WHATWG) and by SQL, so a lookalike host is never public domain
set local role service_role;
select public.grant_knowledge_item_auto(jsonb_build_object('opportunity_id', pg_temp.grant_id('p3k-1'), 'source_url', v.u, 'title', 'Lookalike',
  'data_origin', 'live', 'retrieved_from', 'https://api.grants.gov'))
  from (values ('https://nih.gov.evil.com/a.pdf'), ('https://xnsf.gov/a.pdf'), ('https://WWW.NSF.GOV/upper.pdf')) v (u);
select throws_ok($$select public.grant_knowledge_item_auto(jsonb_build_object('opportunity_id', pg_temp.grant_id('p3k-1'), 'source_url', 'https://www.nsf.gov./dot.pdf',
  'title', 'x', 'data_origin', 'live', 'retrieved_from', 'https://api.grants.gov'))$$, '22023', null, 'a host with a trailing dot is refused');
select throws_ok($$select public.grant_knowledge_item_auto(jsonb_build_object('opportunity_id', pg_temp.grant_id('p3k-1'),
  'source_url', 'https://www.energy.ca.gov' || chr(92) || '@nsf.gov/x.pdf', 'title', 'x', 'data_origin', 'live', 'retrieved_from', 'https://api.grants.gov'))$$,
  '22023', null, 'a backslash before an @ (the fetcher reads www.energy.ca.gov, not nsf.gov) is refused');
reset role;
select is(array[(select licence_status from grant_knowledge_items where source_url = 'https://nih.gov.evil.com/a.pdf'),
                (select licence_status from grant_knowledge_items where source_url = 'https://xnsf.gov/a.pdf'),
                (select licence_status || ' ' || licence_basis from grant_knowledge_items where source_url = 'https://WWW.NSF.GOV/upper.pdf')],
  array['link_only', 'link_only', 'public_domain_us_gov 17 U.S.C. 105; federal notice from www.nsf.gov'],
  'nih.gov.evil.com and xnsf.gov are link_only; an upper-case federal host is public domain, named in lower case');
select throws_ok($$insert into grant_knowledge_items (scope, doc_type, title, source_url, licence_status, evidence_label, data_origin, retrieved_from)
  values ('global', 'other', 'x', 'https://www.energy.ca.gov' || chr(92) || '@nsf.gov/x', 'link_only', 'verified', 'live', 'https://x.gov')$$,
  '23514', null, 'a source_url with a backslash is refused by the table');
select throws_ok($$insert into grant_knowledge_items (scope, doc_type, title, source_url, mirror_url, licence_status, evidence_label, data_origin, retrieved_from)
  values ('global', 'other', 'x', 'https://x.gov/m', 'https://mirror.org' || chr(92) || 'x', 'link_only', 'verified', 'live', 'https://x.gov')$$,
  '23514', null, 'a mirror_url with a backslash is refused by the table');
select throws_ok($$insert into grant_knowledge_items (scope, doc_type, title, source_url, licence_status, evidence_label, data_origin, retrieved_from)
  values ('global', 'other', 'x', 'https://evil.com@www.nsf.gov/x', 'link_only', 'verified', 'live', 'https://x.gov')$$,
  '23514', null, 'a source_url with user info is refused by the table');
select throws_ok($$insert into grant_knowledge_versions (item_id, text_hash, text_status, page_starts, retrieved_from, data_origin)
  select id, repeat('a', 64), 'read', '{0}', 'tests', 'fixture' from grant_knowledge_items where source_url = 'https://xnsf.gov/a.pdf'$$,
  'GR008', null, 'a fixture version without the seed flag raises GR008');

-- I4, M5: the table's own checks
select throws_ok($$insert into grant_knowledge_items (scope, doc_type, title, source_url, licence_status, evidence_label, data_origin, retrieved_from)
  values ('global', 'other', 'x', 'https://x.gov/b', 'public_domain_us_gov', 'verified', 'live', 'https://x.gov')$$,
  '23514', null, 'licence_basis may be null only for link_only and excluded');
select throws_ok($$insert into grant_knowledge_items (owner_agency_id, scope, doc_type, title, source_url, licence_status, licence_basis, evidence_label, data_origin,
  retrieved_from) values (pg_temp.agency('agency-a'), 'global', 'other', 'x', 'https://x.gov/c', 'agency_owned', 'ours', 'verified', 'live', 'https://x.gov')$$,
  '23514', null, 'agency_owned is refused on an item with a source_url');

-- M9: agency B's admin on agency A's item is told it does not exist (the id comes through a definer helper: B cannot read it)
create function pg_temp.a_item() returns bigint language sql security definer as $$
  select id from public.grant_knowledge_items where source_url = 'https://aggregator.example.com/faq' $$;
grant execute on function pg_temp.a_item() to authenticated;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select public.grant_knowledge_item_review(pg_temp.a_item(), '{"licence_status": "link_only"}'::jsonb)$$, 'P0002', null,
  'agency B''s admin cannot review agency A''s item (P0002)');
select throws_ok($$select public.grant_knowledge_item_exclude(pg_temp.a_item(), 'no')$$, 'P0002', null, 'agency B''s admin cannot exclude agency A''s item (P0002)');
select throws_ok($$select public.grant_knowledge_item_revoke(pg_temp.a_item())$$, 'P0002', null, 'agency B''s admin cannot revoke agency A''s item (P0002)');
reset role;

-- I3: a reported item is reviewed once a person read the official page and records it
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select public.grant_knowledge_item_review(pg_temp.a_item(), '{"licence_status": "link_only", "evidence_label": "reported"}'::jsonb)$$,
  '22023', null, 'a review can only record verified or verified_mirror');
select lives_ok($$select public.grant_knowledge_item_review(pg_temp.a_item(), '{"licence_status": "link_only", "evidence_label": "verified"}'::jsonb)$$,
  'a reported item is reviewed once the review records that the official page was read');
reset role;
select results_eq($$select i.evidence_label, i.reviewed_by is not null, a.before ->> 'evidence_label', a.after ->> 'evidence_label'
                    from grant_knowledge_items i join audit_log a on a.object_id = i.id::text and a.action = 'grant_knowledge.review'
                    where i.id = pg_temp.a_item()$$,
  $$values ('verified'::text, true, 'reported'::text, 'verified'::text)$$, 'the label is now verified, the item reviewed, and the change audited');

-- I5, M6: spec §7.2's Needs, by status
create function pg_temp.review(p jsonb) returns void language sql as $$
  select public.grant_knowledge_item_review((select id from public.grant_knowledge_items where title = 'Review target'), p) $$;
grant execute on function pg_temp.review(jsonb) to authenticated;
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select public.grant_knowledge_item_add(jsonb_build_object('agency_id', pg_temp.agency('agency-a'), 'scope', 'global', 'doc_type', 'policy_guide',
  'title', 'Review target', 'source_url', 'https://www.example.org/target', 'evidence_label', 'verified'));
select throws_ok($$select pg_temp.review('{"licence_status": "open_licence", "licence_basis": "CC BY 4.0", "attribution_text": "By X",
  "licence_scope": ["store", "quote", "summarize", "model_processing"]}')$$, 'GR032', null, 'open_licence needs the licence URL');
select throws_ok($$select pg_temp.review('{"licence_status": "open_licence", "licence_basis": "CC BY 4.0", "licence_reference": "https://creativecommons.org/licenses/by/4.0/",
  "licence_scope": ["store", "quote", "summarize", "model_processing"]}')$$, 'GR032', null, 'open_licence needs the attribution text');
select throws_ok($$select pg_temp.review('{"licence_status": "open_licence", "licence_basis": "CC BY 4.0", "licence_reference": "https://creativecommons.org/licenses/by/4.0/",
  "attribution_text": "By X", "licence_scope": ["store", "quote"]}')$$, '22023', null, 'open_licence with a partial scope is refused');
select throws_ok($$select pg_temp.review('{"licence_status": "licensed", "licence_basis": "Agreement", "licence_reference": "Contract 7 in the drive",
  "licence_scope": ["store"]}')$$, 'GR032', null, 'licensed needs its term (licence_expires_on)');
select throws_ok($$select pg_temp.review('{"licence_status": "permission_on_file", "licence_basis": "Signed permission", "licence_reference": "Letter in the drive",
  "licence_scope": ["quote"]}')$$, 'GR032', null, 'permission_on_file needs its expiry');
select throws_ok($$select pg_temp.review('{"licence_status": "public_domain_us_gov", "licence_basis": "17 U.S.C. 105; federal notice"}')$$, 'GR032', null,
  'public_domain_us_gov needs the recorded third-party check (third_party_flags, empty when none was found)');
select throws_ok($$select pg_temp.review('{"licence_status": "public_domain_us_gov", "licence_basis": "Government work", "third_party_flags": []}')$$, 'GR032', null,
  'public_domain_us_gov needs the 17 U.S.C. 105 basis');
select throws_ok($$select pg_temp.review('{"licence_status": "agency_owned", "licence_basis": "Ours"}')$$, '23514', null,
  'a review cannot make a fetched item agency_owned (playbooks only)');
select lives_ok($$select pg_temp.review('{"licence_status": "public_domain_us_gov", "licence_basis": "17 U.S.C. 105; federal notice", "third_party_flags": []}')$$,
  'a complete public-domain review is saved');
select is((select coalesce(max_quote_words::text, 'none') from grant_knowledge_items where title = 'Review target'), 'none',
  'a new status takes its default quote limit (public domain: none), unless the review gives one');
select lives_ok($$select pg_temp.review('{"licence_status": "licensed", "licence_basis": "Agreement", "licence_reference": "Contract 7 in the drive",
  "licence_scope": ["store", "quote"], "licence_expires_on": "2099-01-01"}')$$, 'a complete licensed review is saved');
select pg_temp.review('{"licence_status": "link_only"}');
select is((select max_quote_words from grant_knowledge_items where title = 'Review target'), 0, 'link_only takes 0 quote words by default');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select public.grant_knowledge_item_review(pg_temp.item('https://xnsf.gov/a.pdf'), '{"licence_status": "licensed", "licence_basis": "Agreement",
  "licence_reference": "Contract 8", "licence_scope": ["store"], "licence_expires_on": "2099-01-01"}'::jsonb)$$, '22023', null,
  'licensed is refused on a shared item (it is one agency''s)');
reset role;

-- M4: a review never clears excluded; taking an item off the excluded list is its own audited step
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select public.grant_knowledge_item_review(pg_temp.item('https://www.example.org/guide'), '{"licence_status": "link_only"}'::jsonb)$$,
  '22023', null, 'an excluded item cannot be reviewed');
select public.grant_knowledge_item_unexclude(pg_temp.item('https://www.example.org/guide'));
reset role;
select results_eq($$select i.licence_status, i.excluded_reason is null, i.reviewed_by is null, a.before ->> 'excluded_reason'
                    from grant_knowledge_items i join audit_log a on a.object_id = i.id::text and a.action = 'grant_knowledge.unexclude'
                    where i.id = pg_temp.item('https://www.example.org/guide')$$,
  $$values ('link_only'::text, true, true, 'A FOIA-released application, no permission on file'::text)$$,
  'unexcluding returns the item to link_only, waiting for review, audited with the old reason');

-- I2, I6: a playbook's text is stored only while its licence allows it, and an earlier text saved again is current again
create function pg_temp.pb(p_id bigint, p_title text, p_text text) returns jsonb language sql as $$
  select jsonb_strip_nulls(jsonb_build_object('id', p_id, 'agency_id', (select id from public.agencies where name = 'agency-a'), 'title', p_title,
    'sections', jsonb_build_array(jsonb_build_object('heading', 'Notes', 'text', p_text)))) $$;
grant execute on function pg_temp.pb(bigint, text, text) to authenticated;
create function pg_temp.pb_id(p_title text) returns bigint language sql as $$ select id from public.grant_knowledge_items where title = p_title $$;
grant execute on function pg_temp.pb_id(text) to authenticated;
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select public.grant_knowledge_playbook_save(pg_temp.pb(null, 'Second playbook', 'First words.'));
select public.grant_knowledge_item_review(pg_temp.pb_id('Second playbook'), '{"licence_status": "link_only"}'::jsonb);
select throws_ok($$select public.grant_knowledge_playbook_save(pg_temp.pb(pg_temp.pb_id('Second playbook'), 'Second playbook', 'New words.'))$$,
  'GR032', null, 'a link_only playbook saved again gets no text back');
select public.grant_knowledge_item_revoke(pg_temp.pb_id('Our SBIR playbook'));
select throws_ok($$select public.grant_knowledge_playbook_save(pg_temp.pb(pg_temp.pb_id('Our SBIR playbook'), 'Our SBIR playbook', 'New words.'))$$,
  'GR032', null, 'a revoked playbook saved again gets no text back');
select public.grant_knowledge_playbook_save(pg_temp.pb(null, 'Revert playbook', 'Alpha text.'));
select public.grant_knowledge_playbook_save(pg_temp.pb(pg_temp.pb_id('Revert playbook'), 'Revert playbook', 'Beta text.'));
select public.grant_knowledge_playbook_save(pg_temp.pb(pg_temp.pb_id('Revert playbook'), 'Revert playbook', 'Alpha text.'));
reset role;
select is((select count(*)::int from grant_knowledge_sections where item_id in (pg_temp.pb_id('Second playbook'), pg_temp.pb_id('Our SBIR playbook'))
           and text is not null), 0, 'neither the link_only nor the revoked playbook holds text');
-- (fix round 2: a playbook's text_hash also covers its headings and kinds, so A is identified as the item's first version)
select results_eq($$select i.current_version_id = (select min(w.id) from grant_knowledge_versions w where w.item_id = i.id),
                           (select count(*)::int from grant_knowledge_versions w where w.item_id = i.id)
                    from grant_knowledge_items i where i.title = 'Revert playbook'$$,
  $$values (true, 2)$$, 'saving A, then B, then A leaves A current, with two versions');

-- I7: once the licence allows store, the unchanged document's text is stored when it is saved again. Task 13b: on agency A's licensed
-- document that may be summarized but not stored (a link-only item is never fetched, so it has no version: ruling T8-a)
create function pg_temp.summary_only(p_title text, p_url text) returns void language sql as $$
  insert into public.grant_knowledge_items (owner_agency_id, scope, doc_type, title, source_url, licence_status, licence_basis, licence_reference, licence_scope,
                                            licence_expires_on, evidence_label, reviewed_by, reviewed_at, data_origin, retrieved_from)
  select a.id, 'global', 'policy_guide', p_title, p_url, 'licensed', 'Agreement 7', 'Contract 7', '{summarize}', '2099-01-01', 'verified',
         '22222222-2222-2222-2222-222222222222'::uuid, now(), 'live', 'https://www.example.org'
  from public.agencies a where a.name = 'agency-a' $$;
create function pg_temp.store_too(p_url text) returns void language sql as $$
  select public.grant_knowledge_item_review((select id from public.grant_knowledge_items where source_url = p_url), '{"licence_status": "licensed",
    "licence_basis": "Agreement 7", "licence_reference": "Contract 7", "licence_scope": ["store", "quote", "summarize", "model_processing"],
    "licence_expires_on": "2099-01-01"}'::jsonb) $$;
grant execute on function pg_temp.store_too(text) to authenticated;
select pg_temp.summary_only('Summary-only guide', 'https://www.example.org/summary.pdf');
set local role service_role;
select public.grant_knowledge_version_save(pg_temp.version(pg_temp.item('https://www.example.org/summary.pdf'), 's1'));
reset role;
select results_eq($$select count(*)::int, count(*) filter (where s.text is null)::int, bool_and(s.section_hash is not null), bool_and(not v.text_stored)
                    from grant_knowledge_sections s join grant_knowledge_versions v on v.id = s.version_id
                    where s.item_id = pg_temp.item('https://www.example.org/summary.pdf')$$,
  $$values (2, 2, true, true)$$, 'a version of an item whose licence does not allow store keeps its sections with no text and with their hashes');
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select pg_temp.store_too('https://www.example.org/summary.pdf');
reset role;
set local role service_role;
select public.grant_knowledge_version_save(pg_temp.version(pg_temp.item('https://www.example.org/summary.pdf'), 's1'));
reset role;
select results_eq($$select count(*) filter (where s.text is not null)::int, bool_and(v.text_stored), count(distinct v.id)::int
                    from grant_knowledge_sections s join grant_knowledge_versions v on v.id = s.version_id
                    where s.item_id = pg_temp.item('https://www.example.org/summary.pdf')$$,
  $$values (2, true, 1)$$, 'the same text saved once its licence allows store stores its sections'' text, in the same version');

-- ================================================================ fix round 2 (task-5-rereview.md; migration 20261115000520)

-- 1: verified_mirror names the mirror that was read
select throws_ok($$insert into grant_knowledge_items (scope, doc_type, title, source_url, licence_status, evidence_label, data_origin, retrieved_from)
  values ('global', 'other', 'x', 'https://x.gov/vm', 'link_only', 'verified_mirror', 'live', 'https://x.gov')$$,
  '23514', null, 'the table refuses verified_mirror without a mirror_url');
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select pg_temp.review('{"licence_status": "link_only", "evidence_label": "verified_mirror"}')$$, '22023', null,
  'a review cannot record verified_mirror on an item with no mirror_url');
select throws_ok($$select public.grant_knowledge_item_add(jsonb_build_object('agency_id', pg_temp.agency('agency-a'), 'scope', 'global', 'doc_type', 'other',
  'title', 'x', 'source_url', 'https://www.example.org/vm', 'evidence_label', 'verified_mirror'))$$, '22023', null,
  'an item cannot be added as verified_mirror with no mirror_url');

-- 3: an address the table would refuse is refused by the writer first, with 22023
select throws_ok($$select public.grant_knowledge_item_add(jsonb_build_object('agency_id', pg_temp.agency('agency-a'), 'scope', 'global', 'doc_type', 'other',
  'title', 'x', 'source_url', 'https://www.example.org/caf' || chr(233) || '.pdf', 'evidence_label', 'verified'))$$, '22023', null,
  'item_add refuses a raw non-ASCII address with 22023');
select throws_ok($$select public.grant_knowledge_item_add(jsonb_build_object('agency_id', pg_temp.agency('agency-a'), 'scope', 'global', 'doc_type', 'other',
  'title', 'x', 'source_url', 'https://www.example.org/m', 'mirror_url', 'https://mirror.org' || chr(92) || 'x', 'evidence_label', 'verified'))$$,
  '22023', null, 'item_add refuses a mirror_url the table would refuse, with 22023');

-- 4: unexclude follows the other writers' refusals
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select public.grant_knowledge_item_unexclude(pg_temp.item('https://www.example.org/guide'))$$, 'GR004', null, 'staff cannot unexclude');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select public.grant_knowledge_item_unexclude(pg_temp.a_item())$$, 'P0002', null, 'agency B''s admin cannot unexclude agency A''s item (P0002)');
select throws_ok($$select public.grant_knowledge_item_unexclude(pg_temp.item('https://xnsf.gov/a.pdf'))$$, 'GR030', null,
  'only the platform owner can unexclude a shared item');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select public.grant_knowledge_item_unexclude(pg_temp.item('https://www.example.org/target'))$$, '22023', null,
  'an item that is not excluded cannot be unexcluded');
reset role;

-- 3 (service role) and 2: item_auto refuses a raw non-ASCII address with 22023; text_stored is true only when a section holds text
set local role service_role;
select throws_ok($$select public.grant_knowledge_item_auto(jsonb_build_object('opportunity_id', pg_temp.grant_id('p3k-1'),
  'source_url', 'https://www.nsf.gov/caf' || chr(233) || '.pdf', 'title', 'x', 'data_origin', 'live', 'retrieved_from', 'https://api.grants.gov'))$$,
  '22023', null, 'item_auto refuses a raw non-ASCII address with 22023');
select public.grant_knowledge_version_save(pg_temp.version(pg_temp.item('https://WWW.NSF.GOV/upper.pdf'), 'e1') - 'sections' || '{"text_status": "no_text"}'::jsonb);
reset role;
-- (Task 13b: a licensed document that may not be stored stands in for the link-only one, which is never fetched)
select pg_temp.summary_only('Repeat', 'https://www.example.org/repeat.pdf');
set local role service_role;
select public.grant_knowledge_version_save(pg_temp.version(pg_temp.item('https://www.example.org/repeat.pdf'), 'r1'));
reset role;
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select pg_temp.store_too('https://www.example.org/repeat.pdf');
reset role;
set local role service_role;
select public.grant_knowledge_version_save(pg_temp.version(pg_temp.item('https://www.example.org/repeat.pdf'), 'r1') - 'sections');
reset role;
select is(array[(select bool_or(text_stored) from grant_knowledge_versions where item_id = pg_temp.item('https://WWW.NSF.GOV/upper.pdf')),
                (select bool_or(text_stored) from grant_knowledge_versions where item_id = pg_temp.item('https://www.example.org/repeat.pdf'))],
  array[false, false], 'text_stored stays false while no section holds text (a version with no sections; the same text again with no sections)');

-- 5: a playbook save that changes only a heading or a section kind is a new version
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select public.grant_knowledge_playbook_save(pg_temp.pb(null, 'Heading playbook', 'Same words.'));
select public.grant_knowledge_playbook_save(jsonb_build_object('id', pg_temp.pb_id('Heading playbook'), 'agency_id', pg_temp.agency('agency-a'),
  'title', 'Heading playbook', 'sections', jsonb_build_array(jsonb_build_object('heading', 'Changed heading', 'text', 'Same words.'))));
select public.grant_knowledge_playbook_save(jsonb_build_object('id', pg_temp.pb_id('Heading playbook'), 'agency_id', pg_temp.agency('agency-a'),
  'title', 'Heading playbook', 'sections', jsonb_build_array(jsonb_build_object('heading', 'Changed heading', 'text', 'Same words.', 'section_kind', 'budget'))));
reset role;
select results_eq($$select (select count(*)::int from grant_knowledge_versions v where v.item_id = i.id), s.heading, s.section_kind
                    from grant_knowledge_items i join grant_knowledge_sections s on s.version_id = i.current_version_id where i.title = 'Heading playbook'$$,
  $$values (3, 'Changed heading'::text, 'budget'::text)$$, 'a heading change and then a kind change each make a new, current version');

-- ================================================================ Task 13b (migration 20261115001320; rulings T8-a, T9-e, T13-a)

-- the automatic writer keeps a sample application link only, on a federal host too, with no words to quote (spec §5.8 "No text is copied")
set local role service_role;
select public.grant_knowledge_item_auto(jsonb_build_object('opportunity_id', pg_temp.grant_id('p3k-1'), 'source_url', 'https://www.nih.gov/t13b-sample.pdf',
  'title', 'A sample', 'doc_type', 'sample_application', 'data_origin', 'live', 'retrieved_from', 'https://api.grants.gov'));
reset role;
select is((select licence_status || ' ' || max_quote_words || ' ' || licence_basis from grant_knowledge_items where source_url = 'https://www.nih.gov/t13b-sample.pdf'),
  'link_only 0 A sample application is its applicant''s work (www.nih.gov): link only', 'a sample application registered on nih.gov enters link only');

-- the version writer refuses what is never fetched: a link-only item, a sample application whatever licence its row holds (one written past
-- the writers, as an older row could be), and an excluded item
insert into grant_knowledge_items (scope, doc_type, title, source_url, licence_status, licence_basis, excluded_reason, evidence_label, data_origin, retrieved_from)
  values ('global', 'sample_application', 'An older sample row', 'https://www.nih.gov/t13b-old-sample.pdf', 'public_domain_us_gov',
          '17 U.S.C. 105; federal notice from www.nih.gov', null, 'verified', 'live', 'https://www.nih.gov'),
         ('global', 'policy_guide', 'An excluded guide', 'https://www.nsf.gov/t13b-excluded.pdf', 'excluded', null, 'Not a document we use', 'verified', 'live',
          'https://www.nsf.gov');
-- Gate 3A M-2: an open licence that allows nothing (no commercial use or derivatives: the form records it with an empty scope) is link only
insert into grant_knowledge_items (scope, doc_type, title, source_url, licence_status, licence_basis, licence_scope, evidence_label, data_origin, retrieved_from)
  values ('global', 'policy_guide', 'An open licence with an empty scope', 'https://www.example.org/g3a-open-empty.pdf', 'open_licence', 'CC BY-NC 4.0', '{}',
          'verified', 'live', 'https://www.example.org'),
         ('global', 'policy_guide', 'An open licence with no scope', 'https://www.example.org/g3a-open-null.pdf', 'open_licence', 'CC BY-NC 4.0', null,
          'verified', 'live', 'https://www.example.org');
set local role service_role;
select throws_ok($$select public.grant_knowledge_version_save(pg_temp.version(pg_temp.item('https://www.example.org/g3a-open-empty.pdf'), 'g3a'))$$,
  'GR032', null, 'M-2: the version writer refuses an open licence with an empty scope, as link only');
select throws_ok($$select public.grant_knowledge_version_save(pg_temp.version(pg_temp.item('https://www.example.org/g3a-open-null.pdf'), 'g3a'))$$,
  'GR032', null, 'M-2: and one with no scope');
select throws_ok($$select public.grant_knowledge_version_save(pg_temp.version(pg_temp.item('https://example.org/b.pdf'), 't13b'))$$,
  'GR032', 'This item has no recorded licence, so its text cannot be stored or used.', 'the version writer refuses a link-only item (T8-a)');
select throws_ok($$select public.grant_knowledge_version_save(pg_temp.version(pg_temp.item('https://www.nih.gov/t13b-old-sample.pdf'), 't13b'))$$,
  'GR032', null, 'and a sample application, though its row says public domain (T9-e)');
select throws_ok($$select public.grant_knowledge_version_save(pg_temp.version(pg_temp.item('https://www.nsf.gov/t13b-excluded.pdf'), 't13b'))$$,
  'GR032', null, 'and an excluded item');
reset role;
select is((select count(*)::int from grant_knowledge_versions v join grant_knowledge_items i on i.id = v.item_id
           where i.source_url in ('https://example.org/b.pdf', 'https://www.nih.gov/t13b-old-sample.pdf', 'https://www.nsf.gov/t13b-excluded.pdf')), 0,
  'none of the three has a version');

-- ---------------------------------------------------------------- the gate (kept for Task 18)

select is((select count(*)::int from grant_knowledge_sections s join grant_knowledge_items i on i.id = s.item_id
           where s.text is not null and i.licence_status in ('link_only', 'excluded')), 0, 'no link_only or excluded item has stored text');

select * from finish();
rollback;
