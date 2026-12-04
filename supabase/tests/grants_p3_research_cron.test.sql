begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_awards.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(51);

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
  delete from public.grant_awards;
  delete from public.grant_award_listings;
  delete from public.grant_jobs;
end $$;

-- Phase 3 Task 13 (spec §4.9, §6.7, §7.3, §9.2, §15.5; rulings T10-e, T10-g, T5-a, T8-a, T9-e): award links that follow their grant, the
-- award sync's enrich list, the daily research schedule and its purge. Fixtures (superuser; rolled back): agency A with O (owner) and two
-- funding clients C1 and C2. Grant rc-open has open applications in C1 (1 day old) and C2 (3 days old, so C2 pays) and a withdrawn one in C1
-- older than both; grant rc-withdrawn has only a withdrawn application. Fix round 1: agency B (BA its admin) has client CB with an open
-- application on rc-open (2 days old), and the cron's sources start unapproved.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('44444444-4444-4444-4444-444444444444'),
  ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-a'), ('agency-b');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-a', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-b', '44444444-4444-4444-4444-444444444444', 'admin')) v (n, u, r)
    on v.n = a.name;
insert into clients (agency_id, name, pack_key)
  select a.id, v.n, 'funding' from agencies a join (values ('agency-a', 'C1'), ('agency-a', 'C2'), ('agency-b', 'CB')) v (a, n) on v.a = a.name;
insert into companies (client_id, name) select c.id, v.n from clients c join (values ('C1', 'k1'), ('C1', 'k3'), ('C2', 'k2'), ('CB', 'kb')) v (c, n) on v.c = c.name;
-- Gate 3A M-4: the award writers check their source's approval, so USAspending and NIH RePORTER are approved while the fixtures are written;
-- USAspending is unapproved again before the first daily run below
update grant_sources set approved_at = null, approved_by = null where key = 'official_documents';
update grant_sources set approved_at = now(), approved_by = gen_random_uuid() where key in ('usaspending', 'nih_reporter');
insert into grant_workspaces (client_id, company_id) select client_id, id from companies;
create temp table ids (name text, id bigint);
grant select, insert on ids to authenticated, service_role;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
insert into ids select 'C' || right(name, 1), id from clients;
insert into ids select 'W' || right(k.name, 1), w.id from grant_workspaces w join companies k on k.id = w.company_id;
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
create function pg_temp.f(p_key text) returns bigint language sql stable as $$ select id from public.grant_funders where funder_key = p_key $$;
create function pg_temp.d(p_key text) returns bigint[] language sql stable as $$ select public.grant_funder_descendants(pg_temp.f(p_key)) $$;
create function pg_temp.grant(p_id text, p jsonb) returns bigint language sql as $$
  select id from public.grant_opportunity_upsert(jsonb_build_object('source_key', 'grants_gov', 'source_id', p_id, 'data_origin', 'live',
    'retrieved_from', 'https://api.grants.gov', 'title', 'Grant ' || p_id, 'official_url', 'https://grants.gov/search-results-detail/' || p_id,
    'source_status', 'posted') || p)
$$;
create function pg_temp.award(p_id text, p jsonb) returns bigint language sql as $$
  select id from public.grant_award_upsert(jsonb_build_object('source_id', p_id, 'award_type', '04', 'official_url', 'https://www.usaspending.gov/award/' || p_id,
    'data_origin', 'live', 'retrieved_from', 'https://api.usaspending.gov') || p)
$$;
create function pg_temp.done(p_listing text, p_listed_at timestamptz default now() - interval '1 minute') returns void language sql as $$
  select public.grant_award_listing_done(jsonb_build_object('listing', p_listing, 'capped', false, 'data_origin', 'live',
    'retrieved_from', 'https://api.usaspending.gov', 'listed_at', to_char(p_listed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')))
$$;
create function pg_temp.links(p_grant text) returns text[] language sql stable as $$
  select coalesce(array_agg(a.source_id || ' ' || l.match_level order by a.source_id), '{}') from public.grant_award_links l
  join public.grant_awards a on a.id = l.award_id where l.opportunity_id = pg_temp.id(p_grant)
$$;
-- a knowledge item of the test's own (an address under the test's path), its licence and scope as given
create function pg_temp.item(p_name text, p_scope text, p_doc text, p_licence text default 'public_domain_us_gov', p_grant text default 'rc-open',
                             p_owner text default null)
returns void language sql as $$
  with i as (
    insert into public.grant_knowledge_items (owner_agency_id, scope, opportunity_id, funder_id, doc_type, title, source_url, licence_status,
                                              licence_basis, evidence_label, data_origin, retrieved_from, excluded_reason)
    values ((select a.id from public.agencies a where a.name = p_owner), p_scope, case when p_scope = 'program' then pg_temp.id(p_grant) end,
            case when p_scope = 'funder' then pg_temp.f('us:nsf') end,
            p_doc, p_name, 'https://www.nsf.gov/rc-test/' || p_name, p_licence, '17 U.S.C. 105; federal notice from www.nsf.gov', 'verified', 'live',
            'https://www.nsf.gov', case when p_licence = 'excluded' then 'Not a document we use' end)
    returning id)
  insert into ids select p_name, id from i
$$;
-- a version with one section of stored text, written as if read while its licence allowed storing
create function pg_temp.stored(p_item text) returns void language sql as $$
  with v as (
    insert into public.grant_knowledge_versions (item_id, owner_agency_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
    select i.id, i.owner_agency_id, encode(sha256(convert_to(p_item, 'UTF8')), 'hex'), 'read', true, '{0}', 'https://www.nsf.gov', 'live'
    from public.grant_knowledge_items i where i.id = pg_temp.id(p_item)
    returning id, item_id, owner_agency_id)
  insert into public.grant_knowledge_sections (version_id, item_id, owner_agency_id, section_no, char_start, char_end, section_hash, text)
  select v.id, v.item_id, v.owner_agency_id, 1, 0, 10, encode(sha256(convert_to(p_item || '1', 'UTF8')), 'hex'), 'Some text.' from v
$$;
create function pg_temp.queued(p_kind text) returns text[] language sql stable as $$
  select coalesce(array_agg(j.dedupe_key || ' ' || coalesce((select n.name from ids n where n.id = j.client_id and n.name like 'C%'), '-') order by j.dedupe_key), '{}')
  from public.grant_jobs j where j.kind = p_kind and j.status = 'queued' and j.run_after <= now()
$$;
grant execute on all functions in schema pg_temp to authenticated, service_role;

-- the grants of the cron's cases: rc-open (its listings: one never read, one read 40 days ago, one read 5 days ago, one with a letter) and
-- rc-withdrawn (one listing, never read)
insert into ids select 'rc-open', pg_temp.grant('rc-open', '{"funder_code": "NSF", "assistance_listings": ["97.301", "97.302", "97.303", "84.305A"]}');
insert into ids select 'rc-withdrawn', pg_temp.grant('rc-withdrawn', '{"assistance_listings": ["97.401"]}');
insert into grant_applications (client_id, workspace_id, opportunity_id, stage, created_at) values
  (pg_temp.id('C2'), pg_temp.id('W2'), pg_temp.id('rc-open'), 'discovered', now() - interval '3 days'),
  (pg_temp.id('C1'), pg_temp.id('W1'), pg_temp.id('rc-open'), 'strategy_in_progress', now() - interval '1 day'),
  (pg_temp.id('C1'), pg_temp.id('W3'), pg_temp.id('rc-open'), 'withdrawn', now() - interval '10 days'),
  (pg_temp.id('C1'), pg_temp.id('W1'), pg_temp.id('rc-withdrawn'), 'withdrawn', now() - interval '5 days'),
  (pg_temp.id('CB'), pg_temp.id('Wb'), pg_temp.id('rc-open'), 'eligibility_review', now() - interval '2 days');
insert into grant_award_listings (listing, listed_at, detail_done_at, capped, data_origin, retrieved_from) values
  ('97.302', now() - interval '41 days', now() - interval '40 days', false, 'live', 'https://api.usaspending.gov'),
  ('97.303', now() - interval '6 days', now() - interval '5 days', false, 'live', 'https://api.usaspending.gov');

-- ---------------------------------------------------------------- the link rule (spec §9.2): the shared case table of linkLevel
-- (tests/unit/grants/award-match.test.ts): award number, listings and funder, grant number, listings, and its funder with its descendants

select is((select array_agg(private.grant_award_link_level(c.an, c.al, pg_temp.f(c.af), c.gn, c.gl, coalesce(pg_temp.d(c.gf), '{}')) order by c.n)
           from (values
             (1, '24-580', '{}'::text[], null, 'NSF 24-580', '{}'::text[], null),
             (2, '24-580', '{47.084}', 'us:nsf', '24-580', '{47.084}', 'us:nsf'),
             (3, '24-580', '{47.084}', 'us:nsf', 'NSF 25-001', '{47.084}', 'us:nsf'),
             (4, null, '{93.855}', 'us:hhs-nih', null, '{93.855}', 'us:hhs'),
             (5, null, '{93.855}', 'us:hhs', null, '{93.855}', 'us:hhs-nih'),
             (6, null, '{93.855}', 'us:hhs-nih', null, '{93.855}', 'us:hhs-nih'),
             (7, null, '{47.084,47.041}', 'us:nsf', null, '{47.041}', 'us:nsf'),
             (8, null, '{47.084,47.041}', 'us:nsf', null, '{47.084}', 'us:nsf'),
             (9, null, '{47.084}', 'us:hhs', null, '{47.084}', 'us:nsf'),
             (10, null, '{47.084}', null, null, '{47.084}', 'us:nsf'),
             (11, null, '{47.084}', 'us:nsf', null, '{47.084}', null),
             (12, null, '{}', 'us:nsf', null, '{}', 'us:nsf'),
             (13, '24-580', '{47.084}', 'us:nsf', '25-001', '{47.041}', 'us:nsf'),
             (14, 'pa-24-245', '{}', null, ' PA-24-245 ', '{}', null)) c (n, an, al, af, gn, gl, gf)),
  array['exact', 'exact', 'program', 'program', null, 'program', 'program', 'program', null, null, null, null, null, 'exact'],
  'the SQL rule gives linkLevel''s level on all 14 shared cases, a grant of a child funder among them (cases 5 and 6)');

-- ---------------------------------------------------------------- links follow the latest pass and the grant (carries 1, 2 and 7)

insert into ids select 'A1', pg_temp.award('ASST_T13_A1', '{"award_number": "2600001", "assistance_listings": ["97.501"],
  "awarding_agency": "National Science Foundation", "awarding_sub_agency": "National Science Foundation"}');
select public.grant_award_upsert('{"source_id": "ASST_T13_A1", "detail": true, "opportunity_number": "26-111"}');
-- an award with no listing that carries a grant's number: no pass ever holds it (T10-e), so it is never linked, not even exact
insert into ids select 'A2', pg_temp.award('ASST_T13_A2', '{"award_number": "2600002", "awarding_agency": "National Science Foundation"}');
select public.grant_award_upsert('{"source_id": "ASST_T13_A2", "detail": true, "opportunity_number": "26-777"}');
insert into ids select 'rc-link', pg_temp.grant('rc-link', '{"funder_code": "NSF", "assistance_listings": ["97.501"]}');
insert into ids select 'rc-num', pg_temp.grant('rc-num', '{"funder_code": "NSF", "opportunity_number": "NSF 26-777", "assistance_listings": ["97.501"]}');
select throws_ok($$select pg_temp.done('97.501', now() + interval '1 minute')$$, '22023', null, 'a pass that starts after now is refused (carry 1)');
select pg_temp.done('97.501');
select is(pg_temp.links('rc-link'), array['ASST_T13_A1 program'], 'a done pass links its award by the shared listing and funder');
select is(pg_temp.links('rc-num'), array['ASST_T13_A1 program'], 'an award with no listing gets no link by its number alone (carry 2)');
update grant_opportunities set assistance_listings = '{97.502}' where id = pg_temp.id('rc-link');
select is(pg_temp.links('rc-link'), '{}'::text[], 'a grant that drops the listing loses its links at once (carry 7)');
update grant_opportunities set opportunity_number = 'NSF 26-111' where id = pg_temp.id('rc-link');
select is(pg_temp.links('rc-link'), array['ASST_T13_A1 exact'], 'a grant that takes the award''s number links it exact at once');
insert into ids select 'rc-new', pg_temp.grant('rc-new', '{"funder_code": "NSF", "assistance_listings": ["97.501"]}');
select is(pg_temp.links('rc-new'), array['ASST_T13_A1 program'], 'a new grant holding a done listing is linked as it is saved');
insert into ids select 'rc-fund', pg_temp.grant('rc-fund', '{"funder_code": "T13X", "assistance_listings": ["97.501"]}');
select is(pg_temp.links('rc-fund'), '{}'::text[], 'a grant whose funder is not known gets no program link');
update grant_opportunities set funder_code = 'NSF' where id = pg_temp.id('rc-fund');
select is(pg_temp.links('rc-fund'), array['ASST_T13_A1 program'], 'a grant whose funder changes has its links rebuilt at once (M-8)');

-- ---------------------------------------------------------------- the enrich list (grant_award_enrich_due)

insert into ids select 'rc-nih', pg_temp.grant('rc-nih', '{"funder_code": "HHS-NIH11", "assistance_listings": ["97.601"]}');
insert into ids select 'N1', pg_temp.award('ASST_T13_N1', '{"award_number": "R41AI188982", "assistance_listings": ["97.601"],
  "awarding_agency": "Department of Health and Human Services", "awarding_sub_agency": "National Institutes of Health"}');
insert into ids select 'N2', pg_temp.award('ASST_T13_N2', '{"award_number": "R44MH140727", "assistance_listings": ["97.601"],
  "awarding_agency": "Department of Health and Human Services", "awarding_sub_agency": "National Institutes of Health"}');
insert into ids select 'N3', pg_temp.award('ASST_T13_N3', '{"award_number": "NU38OT000123", "assistance_listings": ["97.601"],
  "awarding_agency": "Department of Health and Human Services", "awarding_sub_agency": "Centers for Disease Control and Prevention"}');
select public.grant_award_enrich('{"award_number": "R44MH140727", "source": "nih_reporter", "data_origin": "live", "activity_code": "R44"}');
insert into ids select 'S1', pg_temp.award('ASST_T13_S1', '{"award_number": "2600009", "assistance_listings": ["97.401"],
  "awarding_agency": "National Science Foundation", "awarding_sub_agency": "National Science Foundation"}');
set local role service_role;
select results_eq($$select id, award_number, source from public.grant_award_enrich_due('97.601', 0, 25)$$,
  $$values (pg_temp.id('N1'), 'R41AI188982'::text, 'nih_reporter'::text)$$,
  'an NIH grant''s listing lists its NIH awards with no added fields yet: never one already added to, nor one of another HHS office');
select is((select count(*)::int from public.grant_award_enrich_due('97.601', pg_temp.id('N1'), 25)), 0, 'the list starts after the given award');
select results_eq($$select id, source from public.grant_award_enrich_due('97.501', 0, 25)$$, $$values (pg_temp.id('A1'), 'nsf_awards'::text)$$,
  'an NSF grant''s listing lists its NSF awards');
select is((select count(*)::int from public.grant_award_enrich_due('97.401', 0, 25)), 0, 'a listing no NIH or NSF grant holds lists none');
reset role;
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select * from public.grant_award_enrich_due('97.601', 0, 25)$$, '42501', null, 'a member cannot read the enrich list');
reset role;

-- ---------------------------------------------------------------- the knowledge items the cron considers

select pg_temp.item('new', 'program', 'other');                          -- never fetched
select pg_temp.item('fresh', 'program', 'nofo');                         -- fetched today, next check in 7 days
select pg_temp.item('due', 'program', 'nofo');                           -- its next check passed
select pg_temp.item('unapproved', 'program', 'other');                   -- tried before the source was approved: nothing was fetched
select pg_temp.item('checked-other', 'program', 'other');                -- fetched through the fetcher's own writer (below)
select pg_temp.item('checked-nofo', 'program', 'nofo');
select pg_temp.item('link', 'program', 'nofo', 'link_only');
select pg_temp.item('excluded', 'program', 'nofo', 'excluded');
select pg_temp.item('revoked', 'program', 'nofo');
select pg_temp.item('sample', 'program', 'sample_application');
select pg_temp.item('expired', 'program', 'nofo');
select pg_temp.item('funder', 'funder', 'policy_guide');
select pg_temp.item('global', 'global', 'regulation');
select pg_temp.item('withdrawn', 'program', 'nofo', 'public_domain_us_gov', 'rc-withdrawn');
select pg_temp.item('b-own', 'program', 'nofo', 'public_domain_us_gov', 'rc-open', 'agency-b'); -- agency B's own, never fetched (M-6)
select pg_temp.item('unapproved-nofo', 'program', 'nofo');               -- checked before the source was approved (M-1, below)
select pg_temp.item('global-other', 'global', 'other');                  -- a shared item of a type with no rule (below)
select pg_temp.item('g-due', 'global', 'regulation');                    -- reviewed, its next check passed (T13-b)
select pg_temp.item('g-link', 'global', 'regulation', 'link_only');      -- reviewed, link only, its next check passed
select pg_temp.item('f-later', 'funder', 'policy_guide');                -- reviewed, its next check still ahead
-- Gate 3A M-2: an open licence that allows nothing (no scope, or an empty one) is link only, so neither branch fetches it
select pg_temp.item('open-null', 'program', 'nofo', 'open_licence');
select pg_temp.item('open-empty', 'program', 'nofo', 'open_licence');
select pg_temp.item('g-open-empty', 'global', 'regulation', 'open_licence'); -- reviewed, its next check passed
update grant_knowledge_items set licence_scope = '{}' where id in (pg_temp.id('open-empty'), pg_temp.id('g-open-empty'));
update grant_knowledge_items set reviewed_by = gen_random_uuid(), reviewed_at = now()
  where id in (pg_temp.id('g-due'), pg_temp.id('g-link'), pg_temp.id('f-later'), pg_temp.id('g-open-empty'));
update grant_knowledge_items set last_checked_at = now() - interval '200 days', last_check_code = 'ok', next_check_at = now() - interval '1 day'
  where id in (pg_temp.id('g-due'), pg_temp.id('g-link'), pg_temp.id('g-open-empty'));
update grant_knowledge_items set last_checked_at = now() - interval '10 days', last_check_code = 'ok', next_check_at = now() + interval '80 days'
  where id = pg_temp.id('f-later');
update grant_knowledge_items set last_checked_at = now(), last_check_code = 'ok', next_check_at = now() + interval '7 days' where id = pg_temp.id('fresh');
update grant_knowledge_items set last_checked_at = now() - interval '8 days', last_check_code = 'ok', next_check_at = now() - interval '1 hour' where id = pg_temp.id('due');
update grant_knowledge_items set last_checked_at = now() - interval '1 day', last_check_code = 'source_not_approved' where id = pg_temp.id('unapproved');
update grant_knowledge_items set revoked_at = now() where id = pg_temp.id('revoked');
update grant_knowledge_items set licence_expires_on = current_date - 1 where id = pg_temp.id('expired');
set local role service_role;
select public.grant_knowledge_item_checked(pg_temp.id('checked-other'), 'ok');
select public.grant_knowledge_item_checked(pg_temp.id('checked-nofo'), 'ok');
select public.grant_knowledge_item_checked(pg_temp.id('global-other'), 'ok');
select public.grant_knowledge_item_checked(pg_temp.id('unapproved-nofo'), 'source_not_approved');
reset role;
select is((select next_check_at from grant_knowledge_items where id = pg_temp.id('checked-nofo')), now() + interval '7 days',
  'a NOFO of a grant with an open application is checked again in 7 days, its freshness rule (carry 19)');
select is((select next_check_at from grant_knowledge_items where id = pg_temp.id('checked-other')), now() + interval '7 days',
  'a grant''s own document of a type with no rule is checked again weekly (T13-c)');
select is((select next_check_at from grant_knowledge_items where id = pg_temp.id('global-other')), null,
  'a shared item of a type with no rule is not checked on a schedule');
select is((select row(last_check_code, next_check_at)::text from grant_knowledge_items where id = pg_temp.id('unapproved-nofo')), '(source_not_approved,)',
  'a check before the source was approved records its code and sets no next check (M-1)');
select is(array[private.grant_freshness_days('other', true, 'program'), private.grant_freshness_days('other', false, 'program'),
                private.grant_freshness_days('program_page', false, 'program'), private.grant_freshness_days('other', true, 'global'),
                private.grant_freshness_days('other', false, 'funder'), private.grant_freshness_days('nofo', false, 'program'),
                private.grant_freshness_days('policy_guide', false, 'program'), private.grant_freshness_days('sample_application', true, 'program'),
                private.grant_freshness_days('playbook', true, 'program'), private.grant_freshness_days('nofo', true, 'global'),
                private.grant_freshness_days('regulation', false, 'global')],
  array[7, 7, 7, null, null, null, 90, null, null, 7, 180],
  'the SQL freshness rule is freshnessDays of knowledge/licence.ts, case for case (tests/unit/grants/licence.test.ts)');

-- licensed text: one whose term ended (no update ran, so the text guard never fired) and one still in its term (carry 18)
with i as (
  insert into grant_knowledge_items (owner_agency_id, scope, doc_type, title, source_url, licence_status, licence_basis, licence_reference,
                                     licence_scope, licence_expires_on, evidence_label, data_origin, retrieved_from)
  select a.id, 'global', 'policy_guide', v.n, 'https://www.example.org/rc-test/' || v.n, 'licensed', 'Our agreement', 'Agreement 7',
         '{store,quote}', v.d, 'verified', 'live', 'https://www.example.org'
  from agencies a, (values ('lic-old', current_date - 1), ('lic-ok', current_date + 30)) v (n, d)
  returning id, title)
insert into ids select title, id from i;
select pg_temp.stored('lic-old');
select pg_temp.stored('lic-ok');

-- ---------------------------------------------------------------- the daily research run

select is((select count(*)::int from cron.job where jobname = 'grants-research-daily'), 0, 'the broker product does not schedule grants-research-daily');
update grant_sources set approved_at = null, approved_by = null where key = 'usaspending';
delete from grant_jobs;
select private.grant_research_daily();
select is((select count(*)::int from grant_jobs), 0, 'nothing is queued while neither source is approved (I-1)');
select is((select count(*)::int from notifications n join clients c on c.id = n.client_id where c.name in ('C1', 'C2', 'CB')), 0,
  'so no one is told of a failure they cannot act on');
update grant_sources set approved_at = now(), approved_by = gen_random_uuid() where key = 'usaspending';
select private.grant_research_daily();
select is((select array_agg(distinct kind) from grant_jobs), array['sync_awards'], 'with only USAspending approved, only the award syncs are queued');
update grant_sources set approved_at = now(), approved_by = gen_random_uuid() where key = 'official_documents';
delete from grant_jobs;
select private.grant_research_daily();
select is(pg_temp.queued('fetch_official_document'),
  (select array_agg(v.k || ' ' || v.c order by v.k) from (values ('fetch_doc:' || pg_temp.id('due'), 'C2'), ('fetch_doc:' || pg_temp.id('new'), 'C2'),
     ('fetch_doc:' || pg_temp.id('unapproved'), 'C2'), ('fetch_doc:' || pg_temp.id('unapproved-nofo'), 'C2'), ('fetch_doc:' || pg_temp.id('b-own'), 'CB'),
     ('fetch_doc:' || pg_temp.id('g-due'), '-')) v (k, c)),
  'it fetches the due program items of a grant with an open application (an agency''s own under its client) and the due shared items');
select is((select array_agg(j.dedupe_key order by j.dedupe_key) from grant_jobs j where j.kind = 'fetch_official_document'),
  (select array_agg('fetch_doc:' || x order by 'fetch_doc:' || x) from unnest(array[pg_temp.id('due'), pg_temp.id('new'), pg_temp.id('unapproved'),
     pg_temp.id('unapproved-nofo'), pg_temp.id('b-own'), pg_temp.id('g-due')]) x),
  'never a fresh, link-only, excluded, revoked, sample or expired item, an unreviewed or never-fetched shared one, nor one of a grant with no open application');
select is((select client_id from grant_jobs where dedupe_key = 'fetch_doc:' || pg_temp.id('g-due')), null::bigint,
  'a shared item past its next check is fetched with no client (T13-b)');
select ok(not exists (select 1 from grant_jobs where dedupe_key in ('fetch_doc:' || pg_temp.id('g-link'), 'fetch_doc:' || pg_temp.id('f-later'))),
  'never a link-only shared item, nor one whose next check is still ahead');
select ok(not exists (select 1 from grant_jobs where dedupe_key in ('fetch_doc:' || pg_temp.id('open-null'), 'fetch_doc:' || pg_temp.id('open-empty'),
                                                                     'fetch_doc:' || pg_temp.id('g-open-empty'))),
  'M-2: never an open licence that allows nothing, a grant''s own (no scope or an empty one) or a shared one');
select is(pg_temp.queued('sync_awards'), array['sync_awards:97.301:list:0 C2', 'sync_awards:97.302:list:0 C2'],
  'one award sync per listing never read or read over 30 days ago, charged to the client of the oldest open application');
select is((select array_agg(payload order by dedupe_key) from grant_jobs where kind = 'sync_awards'),
  array['{"listing": "97.301", "phase": "list", "n": 0}'::jsonb, '{"listing": "97.302", "phase": "list", "n": 0}'::jsonb],
  'each starts at the first list page');
select is((select count(*)::int from grant_jobs where payload ->> 'listing' in ('97.401', '97.303', '84.305A')), 0,
  'none for a grant whose only application is withdrawn, a listing read 5 days ago, or a listing not written NN.NNN');
select is((select count(*)::int from grant_jobs), 8, 'nothing else is queued');
select private.grant_research_daily();
select is((select count(*)::int from grant_jobs), 8, 'a second run the same day adds none');
select is((select array_agg(s.text order by i.name) from grant_knowledge_sections s join ids i on i.id = s.item_id where i.name like 'lic-%'),
  array['Some text.', null], 'it purges the stored text of a licence whose term ended and keeps one still in its term (carry 18)');
select is((select array_agg(v.text_stored order by i.name) from grant_knowledge_versions v join ids i on i.id = v.item_id where i.name like 'lic-%'),
  array[true, false], 'and marks that version as holding no text');
select is((select count(*)::int from grant_knowledge_sections s join ids i on i.id = s.item_id where i.name like 'lic-%'), 2,
  'the sections themselves stay (their hashes and offsets)');

-- a pass's job fetched since: no longer due once its next check is set, and a listing just read is not due either
update grant_knowledge_items set last_checked_at = now(), last_check_code = 'ok', next_check_at = now() + interval '7 days' where id = pg_temp.id('due');
select pg_temp.done('97.301');
delete from grant_jobs;
select private.grant_research_daily();
select is(pg_temp.queued('sync_awards'), array['sync_awards:97.302:list:0 C2'], 'a listing whose pass finished today is not queued again');
select ok(not exists (select 1 from grant_jobs where dedupe_key = 'fetch_doc:' || pg_temp.id('due')), 'a just-fetched item is not queued the same day');
delete from grant_jobs;
insert into grant_jobs (kind, payload, status, dedupe_key, attempts, locked_until, started_at)
  values ('sync_awards', '{"listing": "97.302", "phase": "detail", "n": 3, "listed_at": "2026-11-16T07:00:00Z", "capped": false, "after": 10}', 'running',
          'sync_awards:97.302:detail:3', 1, now() + interval '6 minutes', now());
select private.grant_research_daily();
select is((select count(*)::int from grant_jobs where payload ->> 'listing' = '97.302'), 1,
  'no new pass of a listing while a step of its pass is queued or running (M-2)');
update grant_applications set stage = 'withdrawn' where opportunity_id = pg_temp.id('rc-open');
delete from grant_jobs;
select private.grant_research_daily();
select is((select array_agg(dedupe_key) from grant_jobs), array['fetch_doc:' || pg_temp.id('g-due')],
  'once every application on the grant is withdrawn, only the shared item is queued');

-- ---------------------------------------------------------------- a failed award sync tells owners and admins once a day (spec §15.5)

with j as (insert into grant_jobs (kind, payload, client_id, status, last_error_code, attempts, finished_at)
           values ('sync_awards', '{"listing": "97.301", "phase": "detail", "n": 2}', pg_temp.id('C2'), 'failed', 'http_500', 6, now()) returning *)
select private.grant_job_failed(j) from j;
with j as (insert into grant_jobs (kind, payload, client_id, status, last_error_code, attempts, finished_at)
           values ('sync_awards', '{"listing": "97.302", "phase": "list", "n": 0}', pg_temp.id('C2'), 'failed', 'http_500', 6, now()) returning *)
select private.grant_job_failed(j) from j;
select results_eq($$select text, link, repeats from notifications where client_id = pg_temp.id('C2') and engine_key like 'grant_job_failed:sync_awards:%'$$,
  $$values ('Award records could not be read (error http_500). The award records already stored are kept, and the daily research run tries again.'::text,
            '/clients/' || pg_temp.id('C2') || '/grants/sources', 1)$$,
  'the owner is told once (repeats 1) for the day''s two failures, in words, with the Sources page');
with j as (insert into grant_jobs (kind, payload, client_id, status, last_error_code, attempts, finished_at)
           values ('sync_awards', '{"listing": "97.301", "phase": "enrich", "n": 0}', pg_temp.id('C2'), 'failed', 'shape', 6, now()) returning *)
select private.grant_job_failed(j) from j;
select is((select text from notifications where client_id = pg_temp.id('C2') and engine_key like 'grant_job_failed:sync_awards_additions:%'),
  'Extra details for award records from NIH or NSF could not be read (error shape). The award records themselves are stored and linked; these details are tried again at the next refresh.',
  'a failed NIH or NSF addition says so in its own words (M-5)');

-- ================================================================ Task 13b (migration 20261124100045; rulings T13-a, T13-e)
-- rc-open's applications are all withdrawn now; rc-withdrawn gets an open one below.

-- 8: a grant's document checked while its grant had no open application is fetched once one opens (concern 3)
set local role service_role;
select public.grant_knowledge_item_checked(pg_temp.id('withdrawn'), 'ok');
reset role;
select is((select next_check_at from grant_knowledge_items where id = pg_temp.id('withdrawn')), null::timestamptz,
  'a NOFO checked while its grant has no open application gets no next check (its 7 days run only while the grant is pursued)');
-- 5: a playbook of that grant (agency A's; the table keeps every playbook without an address)
with i as (
  insert into grant_knowledge_items (owner_agency_id, scope, opportunity_id, doc_type, title, licence_status, licence_basis, evidence_label, reviewed_by,
                                     reviewed_at, data_origin, retrieved_from)
  select a.id, 'program', pg_temp.id('rc-withdrawn'), 'playbook', 'rc playbook', 'agency_owned', 'Our own words', 'verified',
         '11111111-1111-1111-1111-111111111111'::uuid, now(), 'live', 'agency'
  from agencies a where a.name = 'agency-a'
  returning id)
insert into ids select 'playbook', id from i;
-- 6: reviewed shared items with no next check: one checked before the source was approved, one of a type with no rule
select pg_temp.item('g-unapproved', 'global', 'regulation');
select pg_temp.item('g-norule', 'global', 'other');
update grant_knowledge_items set reviewed_by = gen_random_uuid(), reviewed_at = now() where id in (pg_temp.id('g-unapproved'), pg_temp.id('g-norule'));
set local role service_role;
select public.grant_knowledge_item_checked(pg_temp.id('g-unapproved'), 'source_not_approved');
select public.grant_knowledge_item_checked(pg_temp.id('g-norule'), 'ok');
reset role;
insert into grant_applications (client_id, workspace_id, opportunity_id, stage, created_at)
  values (pg_temp.id('C1'), pg_temp.id('W3'), pg_temp.id('rc-withdrawn'), 'discovered', now());
delete from grant_jobs;
select private.grant_research_daily();
select ok(exists (select 1 from grant_jobs where dedupe_key = 'fetch_doc:' || pg_temp.id('withdrawn') and client_id = pg_temp.id('C1')),
  'once an application opens, a grant document checked before is fetched under its client (8)');
select ok(exists (select 1 from grant_jobs where dedupe_key = 'fetch_doc:' || pg_temp.id('g-unapproved') and client_id is null),
  'a reviewed shared item checked before the source was approved is fetched once it is, with no client (6)');
select ok(not exists (select 1 from grant_jobs where dedupe_key = 'fetch_doc:' || pg_temp.id('g-norule')),
  'a shared item with no next check for any other reason is not (6)');
select ok(not exists (select 1 from grant_jobs where dedupe_key = 'fetch_doc:' || pg_temp.id('playbook')),
  'a playbook is never fetched, though its grant has an open application (5; spec §7.3)');

-- 7: a shared document's failed fetch (no client) tells the platform agency's owners and admins only, never another agency's
update private.platform_settings set own_agency_id = (select id from agencies where name = 'agency-a');
with j as (insert into grant_jobs (kind, payload, client_id, status, last_error_code, attempts, finished_at)
           values ('fetch_official_document', jsonb_build_object('item_id', pg_temp.id('g-due')), null, 'failed', 'http_500', 6, now()) returning *)
select private.grant_job_failed(j) from j;
select is((select array_agg(n.user_id::text order by n.user_id) from notifications n where n.engine_key like 'grant_job_failed:fetch_official_document:%'),
  array['11111111-1111-1111-1111-111111111111'],
  'a shared document''s failed fetch tells the platform agency''s owner (agency A), not agency B''s admin (7)');

-- Task 13b fix round 1 (ruling T13-f, review I-1): an agency's own funder or global item is fetched with no client too (the shared branch);
-- its failure tells that agency's owners and admins, not the platform agency's
select pg_temp.item('b-funder', 'funder', 'policy_guide', 'public_domain_us_gov', 'rc-open', 'agency-b');
delete from notifications where engine_key like 'grant_job_failed:fetch_official_document:%';
with j as (insert into grant_jobs (kind, payload, client_id, status, last_error_code, attempts, finished_at)
           values ('fetch_official_document', jsonb_build_object('item_id', pg_temp.id('b-funder')), null, 'failed', 'http_500', 6, now()) returning *)
select private.grant_job_failed(j) from j;
select is((select array_agg(n.user_id::text order by n.user_id) from notifications n where n.engine_key like 'grant_job_failed:fetch_official_document:%'),
  array['44444444-4444-4444-4444-444444444444'],
  'agency B''s own funder document''s failed fetch tells agency B''s admin, not the platform agency''s owner (I-1)');
-- with no platform agency set, a shared document's failed fetch tells nobody (nobody could review it)
delete from notifications where engine_key like 'grant_job_failed:fetch_official_document:%';
update private.platform_settings set own_agency_id = null;
with j as (insert into grant_jobs (kind, payload, client_id, status, last_error_code, attempts, finished_at)
           values ('fetch_official_document', jsonb_build_object('item_id', pg_temp.id('g-due')), null, 'failed', 'http_500', 6, now()) returning *)
select private.grant_job_failed(j) from j;
select is((select count(*)::int from notifications n where n.engine_key like 'grant_job_failed:fetch_official_document:%'), 0,
  'with no platform agency, a shared document''s failed fetch tells nobody');
-- any other public job still tells the owners and admins of every agency with an active grant workspace, as before
with j as (insert into grant_jobs (kind, payload, client_id, status, last_error_code, attempts, finished_at)
           values ('expire_facts', '{}', null, 'failed', 'DB_57014', 6, now()) returning *)
select private.grant_job_failed(j) from j;
select is((select array_agg(n.user_id::text order by n.user_id) from notifications n where n.engine_key like 'grant_job_failed:expire_facts:%'),
  array['11111111-1111-1111-1111-111111111111', '44444444-4444-4444-4444-444444444444'],
  'another public job (expired facts) still tells agency A''s owner and agency B''s admin');

select * from finish();
rollback;
