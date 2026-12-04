begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_ai_rules.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(97);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 43a (spec §4.6, §12.2 to §12.4; Review Focus 3; rulings T43a-a to T43a-c; carries G3A-c, G3A-d M-3, Task 10, G3C-c): program
-- candidates, details and verification. Fixtures (superuser; rolled back): agency A has AO (owner), AA (admin) and AS (staff) and the funding
-- client FA, whose company is Harbor Bakery; agency B has BA (admin) and FB; 6666 is signed in and in no agency (the nearest a partner comes).
-- A state funder; a public grant with program details; an award listing read in full and one award of the state funder under it.
insert into auth.users (id) values ('22222222-2222-2222-2222-222222222222'), ('33333333-3333-3333-3333-333333333333'),
  ('44444444-4444-4444-4444-444444444444'), ('55555555-5555-5555-5555-555555555555'), ('66666666-6666-6666-6666-666666666666');
insert into agencies (name) values ('agency-a'), ('agency-b');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-a', '33333333-3333-3333-3333-333333333333', 'owner'), ('agency-a', '22222222-2222-2222-2222-222222222222', 'admin'),
               ('agency-a', '55555555-5555-5555-5555-555555555555', 'staff'), ('agency-b', '44444444-4444-4444-4444-444444444444', 'admin')) v (n, u, r)
    on v.n = a.name;
insert into clients (agency_id, name, pack_key) select id, case name when 'agency-a' then 'FA' else 'FB' end, 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '55555555-5555-5555-5555-555555555555' from clients where name = 'FA';
insert into companies (client_id, name) select id, case name when 'FA' then 'Harbor Bakery' else 'K-FB' end from clients;
insert into grant_workspaces (client_id, company_id) select client_id, id from companies;
insert into grant_funders (funder_key, name, kind, data_origin, retrieved_from) values ('us:t43-state', 'State Office of Small Business', 'state_agency', 'live', 'tests');
insert into grant_opportunities (source_key, source_id, data_origin, retrieved_from, title, official_url, source_status, content_hash)
  values ('grants_gov', 'g43-public', 'live', 'https://api.grants.gov', 'A public grant', 'https://grants.gov/search-results-detail/g43-public', 'posted', 'h43');
insert into grant_program_details (opportunity_id, payment_basis) select id, 'reimbursement' from grant_opportunities where source_id = 'g43-public';
insert into grant_award_listings (listing, listed_at, detail_done_at, data_origin, retrieved_from)
  values ('93.999', now() - interval '1 hour', now(), 'live', 'https://api.usaspending.gov');
insert into grant_awards (source_id, funder_id, assistance_listings, official_url, content_hash, retrieved_from, data_origin)
  select 'A43-1', id, '{93.999}', 'https://www.usaspending.gov/award/A43-1', 'h', 'https://api.usaspending.gov', 'live' from grant_funders where funder_key = 'us:t43-state';

create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
-- security definer: these look up rows the caller may not read
create function pg_temp.agency(p_name text) returns bigint language sql security definer as $$ select id from public.agencies where name = p_name $$;
-- Task 44 fix round 2 (T44-d): a lead names the client it is added from
create function pg_temp.fa() returns bigint language sql security definer as $$ select id from public.clients where name = 'FA' $$;
create function pg_temp.at_fa() returns jsonb language sql as $$ select jsonb_build_object('client_id', pg_temp.fa()) $$;
grant execute on function pg_temp.fa(), pg_temp.at_fa() to authenticated, service_role;
create function pg_temp.cand(p_title text) returns bigint language sql security definer as $$ select id from public.grant_program_candidates where title = p_title $$;
create function pg_temp.opp() returns bigint language sql security definer as $$
  select opportunity_id from public.grant_program_candidates where title = 'Main Street Grant' $$;
create function pg_temp.public_opp() returns bigint language sql security definer as $$ select id from public.grant_opportunities where source_id = 'g43-public' $$;
create function pg_temp.state_funder() returns bigint language sql security definer as $$ select id from public.grant_funders where funder_key = 'us:t43-state' $$;
create function pg_temp.words(n int) returns text language sql as $$ select string_agg('word' || i, ' ') from generate_series(1, n) i $$;
-- a complete Open verification of the lead p_title; p_more replaces top-level keys, and a key set to null is left out
create function pg_temp.open_p(p_title text, p_more jsonb default '{}') returns jsonb language sql as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'candidate_id', pg_temp.cand(p_title), 'status_set', 'open',
    'evidence', jsonb_build_array(jsonb_build_object('url', 'https://www.business.example.gov/main-street',
      'quote', 'Applications are open now and close on December 15, 2026.', 'seen_at', now() - interval '1 hour')),
    'for_profit_quote', 'Small businesses with fewer than 50 employees may apply.', 'for_profit_url', 'https://business.example.gov/main-street',
    'grant', jsonb_build_object('title', 'Main Street Grant', 'official_url', 'https://business.example.gov/main-street', 'close_date', '2026-12-15',
                                'award_ceiling_cents', 1000000, 'assistance_listings', jsonb_build_array('93.999')),
    'details', jsonb_build_object('funder_id', pg_temp.state_funder(), 'coverage', 'state', 'eligible_expense_types', jsonb_build_array('website', 'marketing'),
                                  'expense_quote', 'Funds may pay for a new website or for marketing.', 'payment_basis', 'reimbursement',
                                  'funds_limited', true, 'funds_quote', 'Grants are awarded until funds are exhausted.'),
    'rules', jsonb_build_array(jsonb_build_object('kind', 'max_employees', 'rule', jsonb_build_object('max', 49),
      'requirement_text', 'Small businesses with fewer than 50 employees may apply.', 'citation_url', 'https://business.example.gov/main-street',
      'citation_section', 'Who may apply'))) || p_more);
$$;
create function pg_temp.verify(p jsonb) returns bigint language sql as $$ select public.grant_program_verify(p) $$;
create function pg_temp.told(p_user text, p_like text) returns text[] language sql security definer as $$
  select coalesce(array_agg(n.text order by n.id), '{}') from public.notifications n where n.user_id = p_user::uuid and n.engine_key like p_like $$;
create function pg_temp.reads() returns int[] language sql as $$
  select array[(select count(*) from public.grant_program_candidates), (select count(*) from public.grant_program_verifications),
               (select count(*) from public.grant_program_details)]::int[] $$;
grant execute on function pg_temp.as_user(text), pg_temp.agency(text), pg_temp.cand(text), pg_temp.opp(), pg_temp.public_opp(), pg_temp.state_funder(),
  pg_temp.words(int), pg_temp.open_p(text, jsonb), pg_temp.verify(jsonb), pg_temp.told(text, text), pg_temp.reads() to authenticated, service_role;

-- ---------------------------------------------------------------- the services we sell and the states we cover (grant_settings)

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok(format($$select public.grant_settings_services_save(%s, '{"service_expense_types": ["website"]}')$$, pg_temp.agency('agency-a')),
  'GR004', 'Only owners and admins can do this for grants.', 'staff cannot save the services (GR004)');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok(format($$select public.grant_settings_services_save(%s, '{"coverage_states": ["CA"]}')$$, pg_temp.agency('agency-a')),
  '42501', null, 'another agency''s admin cannot save them');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select lives_ok(format($$select public.grant_settings_services_save(%s, '{"service_expense_types": ["website", "marketing", "website"], "coverage_states": ["ca", "TX"]}')$$,
  pg_temp.agency('agency-a')), 'an admin saves what the agency sells and the states it covers');
select throws_ok(format($$select public.grant_settings_services_save(%s, '{"service_expense_types": ["printing"]}')$$, pg_temp.agency('agency-a')),
  '23514', null, 'a service outside the expense types is refused');
select throws_ok(format($$select public.grant_settings_services_save(%s, '{"coverage_states": ["ZZ"]}')$$, pg_temp.agency('agency-a')),
  '23514', null, 'fix round 1 (M-7): a covered state is one of the STATES list');
reset role;
select results_eq($$select service_expense_types, coverage_states, unscanned_policy from grant_settings$$,
  $$values ('{marketing,website}'::text[], '{CA,TX}'::text[], 'ask'::text)$$, 'stored once each, in order, beside the unscanned-file rule (still ask)');
select is((select count(*)::int from audit_log where action = 'grant_settings.services_save'), 1, 'the save is audited as grant_settings.services_save');

-- ---------------------------------------------------------------- program leads (grant_program_candidates)

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select ok(public.grant_program_candidate_add(jsonb_build_object('client_id', pg_temp.fa(), 'title', 'Main Street Grant', 'funder_name', 'State Office of Small Business',
  'jurisdiction', 'ca', 'coverage', 'state', 'lead_url', 'https://news.example.com/main-street', 'lead_source', 'news',
  'official_url', 'https://business.example.gov/main-street', 'note', 'Seen in the business section.')) > 0, 'any staff member adds a program lead');
select public.grant_program_candidate_add(jsonb_build_object('client_id', pg_temp.fa(), 'title', v.t, 'lead_url', 'https://news.example.com/' || v.k, 'lead_source', 'staff'))
  from (values ('Storefront Grant', 'storefront'), ('Old Lead', 'old'), ('Late lead', 'late'), ('Fresh lead', 'fresh')) v (t, k);
reset role;
select is((select count(*)::int from grant_opportunities where source_key = 'staff'), 0, 'a lead is never a grant: no grant_opportunities row');
select is((select jurisdiction || ' ' || status || ' ' || tries from grant_program_candidates where title = 'Main Street Grant'), 'CA new 0',
  'it starts new, with no tries, its state code in capitals');
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok($$select public.grant_program_candidate_add(pg_temp.at_fa() || '{"title": "X", "lead_url": "https://a.example.com", "lead_source": "staff", "note": "Owner SSN 123-45-6789"}')$$,
  'CR020', null, 'a note holding an SSN is refused');
select throws_ok($$select public.grant_program_candidate_add(pg_temp.at_fa() || '{"title": "X", "lead_url": "https://a.example.com", "lead_source": "staff", "note": "EIN 12-3456789 on file"}')$$,
  'CR020', null, 'a note holding an EIN is refused');
select throws_ok($$select public.grant_program_candidate_add(pg_temp.at_fa() || '{"title": "X", "lead_url": "https://a.example.com", "lead_source": "staff", "note": "Harbor Bakery asked about it"}')$$,
  'GR055', 'A note on a program is read by everyone in your agency. Leave out the customer''s name.',
  'a note naming one of the agency''s customers is refused in its own words: every staff member reads a lead (T43a-a; fix round 1, M-8)');
select throws_ok($$select public.grant_program_candidate_add(pg_temp.at_fa() || '{"title": "X", "lead_url": "https://a.example.com", "lead_source": "radio"}')$$,
  '23514', null, 'where a lead came from is one of the listed sources');
select throws_ok($$select public.grant_program_candidate_add(pg_temp.at_fa() || '{"title": "X", "lead_url": "https://a.example.com", "lead_source": "staff", "jurisdiction": "ZZ"}')$$,
  '23514', null, 'fix round 1 (M-7): a lead''s state is one of the STATES list');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$select public.grant_program_candidate_add(pg_temp.at_fa() || '{"title": "X", "lead_url": "https://a.example.com", "lead_source": "staff"}')$$,
  '42501', null, 'a session in no agency adds none');
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select public.grant_program_candidate_set(pg_temp.cand('Old Lead'), '{"status": "unverifiable"}');
select public.grant_program_candidate_set(pg_temp.cand('Old Lead'), '{"status": "unverifiable"}');
select is((select status || ' ' || tries from grant_program_candidates where title = 'Old Lead'), 'unverifiable 2', 'each unverifiable try counts');
select public.grant_program_candidate_set(pg_temp.cand('Old Lead'), '{"status": "unverifiable"}');
select is((select status || ' ' || tries from grant_program_candidates where title = 'Old Lead'), 'dismissed 3', 'the third unverifiable try dismisses the lead (spec §12.3)');
select throws_ok(format($$select public.grant_program_candidate_set(%s, '{"status": "verified"}')$$, pg_temp.cand('Fresh lead')),
  '22023', null, 'a lead becomes verified only through its verification');
select lives_ok(format($$select public.grant_program_candidate_set(%s, '{"status": "in_review", "assigned_to": "55555555-5555-5555-5555-555555555555"}')$$,
  pg_temp.cand('Fresh lead')), 'staff take a lead into review and assign it');
select throws_ok(format($$select public.grant_program_candidate_set(%s, '{"assigned_to": "44444444-4444-4444-4444-444444444444"}')$$, pg_temp.cand('Fresh lead')),
  '22023', null, 'a lead is assigned only to a member of its agency');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok(format($$select public.grant_program_candidate_set(%s, '{"status": "dismissed"}')$$, pg_temp.cand('Fresh lead')),
  '42501', null, 'another agency cannot change the lead');
reset role;
select is((select array[count(*) filter (where action = 'grant_program.candidate_add'), count(*) filter (where action = 'grant_program.candidate_set')]::int[] from audit_log),
  array[5, 4], 'each add and each change is audited');

-- ---------------------------------------------------------------- Open needs its evidence (GR039, Review Focus 3)

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok(format('select pg_temp.verify(%L)', pg_temp.open_p('Main Street Grant', jsonb_build_object('evidence', jsonb_build_array(
    jsonb_build_object('quote', 'Applications are open now.', 'seen_at', now()))))),
  'GR039', 'A program can be marked open only with its official page, the sentence that says it is open, and the date you saw it.',
  'Open without the official page''s address raises GR039');
select throws_ok(format('select pg_temp.verify(%L)', pg_temp.open_p('Main Street Grant', jsonb_build_object('evidence', jsonb_build_array(
    jsonb_build_object('url', 'https://business.example.gov/main-street', 'seen_at', now()))))),
  'GR039', null, 'Open without the quoted sentence raises GR039');
select throws_ok(format('select pg_temp.verify(%L)', pg_temp.open_p('Main Street Grant', jsonb_build_object('evidence', jsonb_build_array(
    jsonb_build_object('url', 'https://business.example.gov/main-street', 'quote', 'Applications are open now.'))))),
  'GR039', null, 'Open without the date the page was seen raises GR039');
select throws_ok(format('select pg_temp.verify(%L)', pg_temp.open_p('Main Street Grant', '{"for_profit_quote": null}')),
  'GR039', null, 'Open without the for-profit sentence raises GR039');
select throws_ok(format('select pg_temp.verify(%L)', pg_temp.open_p('Main Street Grant', jsonb_build_object('evidence', jsonb_build_array(
    jsonb_build_object('url', 'https://business.example.gov/main-street', 'quote', pg_temp.words(31), 'seen_at', now()))))),
  'GR039', null, 'a 31-word quote raises GR039');
select throws_ok(format('select pg_temp.verify(%L)', pg_temp.open_p('Main Street Grant', '{"evidence": []}')),
  'GR039', null, 'Open with no evidence at all raises GR039');
select throws_ok(format('select pg_temp.verify(%L)', pg_temp.open_p('Main Street Grant', jsonb_build_object('evidence', jsonb_build_array(
    jsonb_build_object('url', 'https://grants-aggregator.example.com/main-street', 'quote', 'Applications are open now.', 'seen_at', now()))))),
  'GR039', null, 'an aggregator''s page is not the program''s official page (spec §12.4 step 1): GR039');
select throws_ok(format('select pg_temp.verify(%L)', pg_temp.open_p('Main Street Grant', '{"contact_note": "Harbor Bakery asked us to check it."}')),
  'GR055', null, 'fix round 1 (M-8): a staff note naming one of the agency''s customers is refused');
select throws_ok(format('select pg_temp.verify(%L)', pg_temp.open_p('Main Street Grant', jsonb_build_object('status_set', 'closed',
    'details', jsonb_build_object('expense_quote', pg_temp.words(31))))),
  'GR054', 'A quote from a program''s page can be at most 30 words. Paste only the sentence that says it.',
  'fix round 1 (M-4): a 31-word quote on a Closed check gets words of its own, not Open''s');
select throws_ok(format('select pg_temp.verify(%L)', pg_temp.open_p('Main Street Grant', '{"details": {"funds_limited": true}}')),
  '22023', null, 'Funds limited needs the program''s own words that say so');
select throws_ok(format('select pg_temp.verify(%L)', pg_temp.open_p('Old Lead')), '22023', null, 'a dismissed lead is not verified');
reset role;
select is(array[(select count(*) from grant_opportunities where source_key = 'staff'), (select count(*) from grant_program_verifications)]::int[], array[0, 0],
  'no refused verification wrote a grant or a verification');

-- ---------------------------------------------------------------- Unverifiable saves what was tried

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok(format('select pg_temp.verify(%L)', jsonb_build_object('candidate_id', pg_temp.cand('Storefront Grant'), 'status_set', 'unverifiable',
  'contact_note', 'Called the office; asked for SSN 123-45-6789.')), 'CR020', null, 'a contact note holding an SSN is refused');
select throws_ok(format('select pg_temp.verify(%L)', jsonb_build_object('candidate_id', pg_temp.cand('Storefront Grant'), 'status_set', 'unverifiable',
  'contact_note', 'Their EIN is 12-3456789.')), 'CR020', null, 'a contact note holding an EIN is refused');
select lives_ok(format('select pg_temp.verify(%L)', jsonb_build_object('candidate_id', pg_temp.cand('Storefront Grant'), 'status_set', 'unverifiable',
  'evidence', jsonb_build_array(jsonb_build_object('url', 'https://storefront.example.gov/grants')),
  'contact_note', 'Called the program office on Monday; no answer yet.')), 'status unverifiable saves with only what was tried');
reset role;
select results_eq($$select v.status_set, v.opportunity_id is null, v.evidence, c.status, c.tries, (select count(*)::int from grant_opportunities where source_key = 'staff')
                    from grant_program_verifications v join grant_program_candidates c on c.id = v.candidate_id$$,
  $$values ('unverifiable'::text, true, '[{"url": "https://storefront.example.gov/grants"}]'::jsonb, 'unverifiable'::text, 1, 0)$$,
  'it keeps the page tried and the note, counts a try on the lead, and makes no grant');

-- ---------------------------------------------------------------- Open, with its evidence

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok(format('select pg_temp.verify(%L)', pg_temp.open_p('Main Street Grant')), 'staff verify the lead as Open with its evidence');
select is(public.grant_funder_of(pg_temp.opp()), pg_temp.state_funder(),
  'G3A-c: a staff grant''s funder is its program details'' funder (grant_funder_of falls back to it), so the AI-rule gate reads it');
reset role;
select results_eq($$select o.source_key, o.review_state, o.source_status, o.owner_agency_id = (select id from agencies where name = 'agency-a'), o.title, o.data_origin
                    from grant_opportunities o where o.id = pg_temp.opp()$$,
  $$values ('staff'::text, 'pending'::text, 'open'::text, true, 'Main Street Grant'::text, 'live'::text)$$,
  'the grant exists as the agency''s staff grant, pending review, Open as the page says');
select is((select status || ' ' || (opportunity_id is not null) from grant_program_candidates where title = 'Main Street Grant'), 'verified true',
  'the lead is verified, with its grant');
select results_eq($$select d.owner_agency_id = o.owner_agency_id, d.funder_id = pg_temp.state_funder(), d.eligible_expense_types, d.payment_basis, d.funds_limited, d.funds_quote,
                           d.reapply_limit is null, d.quotes_required is null, d.provider_list_url is null, d.approved_provider_required, d.window_type
                    from grant_program_details d join grant_opportunities o on o.id = d.opportunity_id where d.opportunity_id = pg_temp.opp()$$,
  $$values (true, true, '{website,marketing}'::text[], 'reimbursement'::text, true, 'Grants are awarded until funds are exhausted.'::text, true, true, true,
            'not_stated'::text, 'not_stated'::text)$$,
  'its details: owner copied from the grant, the program''s words, and each limit it left out stored null or not stated');
select results_eq($$select v.status_set, v.verified_by, jsonb_array_length(v.evidence), v.evidence -> 0 ->> 'quote', v.for_profit_quote, v.candidate_id = pg_temp.cand('Main Street Grant')
                    from grant_program_verifications v where v.opportunity_id = pg_temp.opp()$$,
  $$values ('open'::text, '55555555-5555-5555-5555-555555555555'::uuid, 1, 'Applications are open now and close on December 15, 2026.'::text,
            'Small businesses with fewer than 50 employees may apply.'::text, true)$$, 'a verification row holds the evidence, who saved it and the lead');
select is((select string_agg(kind || ' ' || origin || ' ' || review_state || ' ' || needs_fact_key, ', ') from grant_requirements where opportunity_id = pg_temp.opp()),
  'max_employees staff pending employees', 'its rules are staff rules, pending review, read by the engine (their need stored)');
select is(array[pg_temp.told('33333333-3333-3333-3333-333333333333', 'grant_program:verify:%'), pg_temp.told('22222222-2222-2222-2222-222222222222', 'grant_program:verify:%')],
  array[array['A program is waiting for review: Main Street Grant. Open Review, compare it with its official page, and approve or reject it.'],
        array['A program is waiting for review: Main Street Grant. Open Review, compare it with its official page, and approve or reject it.']],
  'T43a-c: the owner and the admin are each told once that the program is waiting for review, and what to open');
select is(array[cardinality(pg_temp.told('55555555-5555-5555-5555-555555555555', 'grant_program:%')),
                (select count(*)::int from notifications where engine_key like 'grant_review:grant:%')], array[0, 0],
  'the author is not told of their own work, and the generic "grant is waiting" notice is not sent beside it');
select is((select match_level from grant_award_links where opportunity_id = pg_temp.opp()), 'program',
  'Task 10 carry: the details'' funder gives the staff grant §9.2''s program link to an award of that funder under its listing');
select is((select count(*)::int from audit_log where action = 'grant_program.verify'), 2, 'each verification is audited as grant_program.verify');

-- ---------------------------------------------------------------- a re-verification

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok(format('select pg_temp.verify(%L)', pg_temp.open_p('Main Street Grant', jsonb_build_object('candidate_id', null, 'opportunity_id', pg_temp.opp(),
  'details', jsonb_build_object('payment_basis', 'advance'),
  'evidence', jsonb_build_array(jsonb_build_object('url', 'https://business.example.gov/main-street',
    'quote', 'Harbor Bakery and other small businesses may apply now.', 'seen_at', now() - interval '1 hour'))))),
  'staff verify the program again from its grant');
reset role;
select is((select v.evidence -> 0 ->> 'quote' from grant_program_verifications v where v.opportunity_id = pg_temp.opp() order by v.id desc limit 1),
  'Harbor Bakery and other small businesses may apply now.',
  'fix round 1 (M-8): a quote copied from the official page is kept as it is written, even when it names one of the agency''s customers');
select results_eq($$select d.funds_limited, d.funds_quote, d.payment_basis, d.eligible_expense_types, o.review_state,
                           (select count(*)::int from grant_requirements q where q.opportunity_id = o.id)
                    from grant_program_details d join grant_opportunities o on o.id = d.opportunity_id where d.opportunity_id = pg_temp.opp()$$,
  $$values (true, 'Grants are awarded until funds are exhausted.'::text, 'advance'::text, '{website,marketing}'::text[], 'pending'::text, 1)$$,
  'Funds limited stays ticked through a re-verification that does not unset it; what it leaves out is kept, and the same rule is not added twice');
select is(cardinality(pg_temp.told('22222222-2222-2222-2222-222222222222', 'grant_program:verify:%')), 2, 'one notice for each verification');

-- ---------------------------------------------------------------- the brief's funds risk cites the program (carry 4, G3C-c)

insert into grant_applications (client_id, workspace_id, opportunity_id)
  select w.client_id, w.id, pg_temp.opp() from grant_workspaces w join companies k on k.id = w.company_id where k.name = 'Harbor Bakery';
insert into grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, recommendation_cap, requested_by)
  select a.client_id, a.workspace_id, a.id, a.opportunity_id, 1, 'building', repeat('d', 64), 'investigate', '22222222-2222-2222-2222-222222222222'
  from grant_applications a where a.opportunity_id = pg_temp.opp();
create function pg_temp.brief() returns bigint language sql as $$ select id from public.grant_strategy_briefs where opportunity_id = pg_temp.opp() and version = 1 $$;
create function pg_temp.funds_claim(p_origin text, p_program bigint) returns text language sql as $$
  select private.grant_claim_valid(jsonb_build_object('brief_id', pg_temp.brief(), 'claim_type', 'missing_evidence', 'origin', p_origin,
      'text', 'This program pays only while its funds last, so when the application goes in matters.', 'computed', null, 'needed_fact_key', null,
      'needed_doc_kind', null, 'needed_other', 'Confirmation from the program office that funds remain'),
    jsonb_build_array(jsonb_build_object('kind', 'program', 'program_id', p_program)), (select id from public.agencies where name = 'agency-a')) $$;
select lives_ok(format($$select grant_brief_save(%s, %L)$$, pg_temp.brief(), jsonb_build_object(
    'claims', jsonb_build_array(jsonb_build_object('key', 'code.risks.funds', 'section', 'risks', 'claim_type', 'missing_evidence', 'origin', 'code',
      'text', 'This program pays only while its funds last, so when the application goes in matters.', 'needed_other', 'Confirmation from the program office that funds remain',
      'needs', 'agency', 'refs', jsonb_build_array(jsonb_build_object('kind', 'program', 'id', pg_temp.opp())))),
    'section_notes', (select jsonb_object_agg(s, 'no_supported_claims') from unnest(array['eligibility', 'mission_fit', 'criteria', 'comparable_awards', 'strengths',
                                                                                          'weaknesses', 'missing_evidence', 'objectives', 'positioning', 'budget', 'recommendation']) s),
    'dropped', 0, 'recommendation_proposed', null, 'recommendation_cap', 'investigate', 'prompt_version', 'brief-2', 'schema_version', 's1')),
  'G3C-c: code''s funds-limited risk saves citing the program''s details as its cause, as the agency''s work');
select is((select r.kind || ' ' || (r.program_id = pg_temp.opp()) from grant_brief_claim_refs r where r.brief_id = pg_temp.brief()), 'program true',
  'the reference names the program''s details');
select is(array[pg_temp.funds_claim('model', pg_temp.opp()), pg_temp.funds_claim('code', pg_temp.public_opp())], array['ref_kind', 'program_not_found'],
  'only code cites a program, and only the brief''s own grant whose details say funds are limited');
-- a later ready brief of the same grant that cites no program (built while funds were not limited, say)
insert into grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, built_at, recommendation_cap, requested_by)
  select client_id, workspace_id, application_id, opportunity_id, 2, 'ready', repeat('e', 64), now(), 'investigate', requested_by
  from grant_strategy_briefs where id = pg_temp.brief();
update grant_program_details set funds_quote = 'Grants are made until all funds are spent.' where opportunity_id = pg_temp.opp();
select is(array(select status from grant_strategy_briefs where opportunity_id = pg_temp.opp() order by version), array['stale', 'stale'],
  'every built brief of the grant goes stale when what its program says about funds changes, so none is reused without its funds risk');

-- fix round 1 (M-2, ruling T42c-d): a change during the build never throws the paid work away: the brief is saved, then marked stale
create function pg_temp.building(p_version int) returns bigint language sql as $$
  insert into public.grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, recommendation_cap, requested_by)
  select client_id, workspace_id, application_id, opportunity_id, p_version, 'building', repeat(chr(96 + p_version), 64), 'investigate', requested_by
  from public.grant_strategy_briefs where id = pg_temp.brief()
  returning id $$;
-- a save of code's funds risk (p_funds), or of a note for each section
create function pg_temp.save_p(p_funds boolean) returns jsonb language sql as $$
  select jsonb_build_object(
    'claims', case when p_funds then jsonb_build_array(jsonb_build_object('key', 'code.risks.funds', 'section', 'risks', 'claim_type', 'missing_evidence',
      'origin', 'code', 'text', 'This program pays only while its funds last, so when the application goes in matters.',
      'needed_other', 'Confirmation from the program office that funds remain', 'needs', 'agency',
      'refs', jsonb_build_array(jsonb_build_object('kind', 'program', 'id', pg_temp.opp())))) else '[]'::jsonb end,
    'section_notes', (select jsonb_object_agg(s, 'no_supported_claims') from unnest(array['eligibility', 'mission_fit', 'criteria', 'comparable_awards', 'strengths',
                        'weaknesses', 'missing_evidence', 'objectives', 'positioning', 'budget', 'recommendation', 'risks']) s where p_funds is false or s <> 'risks'),
    'dropped', 0, 'recommendation_proposed', null, 'recommendation_cap', 'investigate', 'prompt_version', 'brief-2', 'schema_version', 's1') $$;
create function pg_temp.status_of(p_version int) returns text language sql as $$
  select status || ': ' || coalesce(stale_reason, '-') from public.grant_strategy_briefs where opportunity_id = pg_temp.opp() and version = p_version $$;
select pg_temp.building(3);
update grant_program_details set funds_limited = false, funds_quote = null where opportunity_id = pg_temp.opp(); -- unticked while it was built
select lives_ok(format($$select grant_brief_save(%s, %L)$$, (select id from grant_strategy_briefs where opportunity_id = pg_temp.opp() and version = 3), pg_temp.save_p(true)),
  'M-2: a build whose program stopped saying funds are limited while it ran is saved, not refused');
select is(pg_temp.status_of(3), 'stale: What the program says about its funds changed while it was built.', 'and it is marked out of date at once');
select pg_temp.building(4);
update grant_program_details set funds_limited = true, funds_quote = 'Grants are awarded until funds are exhausted.' where opportunity_id = pg_temp.opp();
select lives_ok(format($$select grant_brief_save(%s, %L)$$, (select id from grant_strategy_briefs where opportunity_id = pg_temp.opp() and version = 4), pg_temp.save_p(false)),
  'M-2: a build that read the program before funds were limited is saved');
select is(pg_temp.status_of(4), 'stale: What the program says about its funds changed while it was built.',
  'and it is marked out of date, so its missing funds risk is never reused');
-- fix round 1 (M-3): the details' funder changes (a re-verification names another funder): the grant's built briefs were read under the old one
insert into grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, built_at, recommendation_cap, requested_by)
  select client_id, workspace_id, application_id, opportunity_id, 5, 'ready', repeat('f', 64), now(), 'investigate', requested_by from grant_strategy_briefs where id = pg_temp.brief();
update grant_program_details set funder_id = null where opportunity_id = pg_temp.opp();
select is(pg_temp.status_of(5), 'stale: The program''s funder changed since it was built.', 'M-3: a change of the details'' funder stales the grant''s built briefs');
update grant_program_details set funder_id = pg_temp.state_funder() where opportunity_id = pg_temp.opp();

-- ---------------------------------------------------------------- the daily reminders (grants-programs-daily)

select set_config('request.jwt.claims', '', true); -- as pg_cron runs it: nobody is acting
update grant_opportunities set review_state = 'approved', recheck_due = now() + interval '1 day' where id = pg_temp.opp();
update grant_program_candidates set created_at = now() - interval '10 days' where title = 'Late lead';
select is(private.grant_programs_daily(), 2, 'one program due tomorrow and one lead waiting more than 5 business days');
select is(pg_temp.told('22222222-2222-2222-2222-222222222222', 'grant_program:recheck:%'),
  array['Main Street Grant is due for a check of its official page by ' || to_char(((now() + interval '1 day') at time zone 'UTC')::date, 'FMMonth FMDD, YYYY')
        || '. Open it, compare the page with what we recorded, and verify it again.'], 'the admin is told once which program to check, and by when');
select is(array[cardinality(pg_temp.told('22222222-2222-2222-2222-222222222222', 'grant_program:candidate_waiting:' || pg_temp.cand('Late lead') || ':%')),
                cardinality(pg_temp.told('22222222-2222-2222-2222-222222222222', 'grant_program:candidate_waiting:' || pg_temp.cand('Fresh lead') || ':%')),
                cardinality(pg_temp.told('55555555-5555-5555-5555-555555555555', 'grant_program:candidate_waiting:%')),
                cardinality(pg_temp.told('55555555-5555-5555-5555-555555555555', 'grant_program:recheck:%'))], array[1, 0, 0, 1],
  'a lead older than 5 business days is named to owners and admins, one added today is not; the program''s author is told of its re-check too (fix round 1, M-5)');
select is(private.grant_programs_daily(), 0, 'a second run the same day tells nobody');
select is((select array[count(*), max(repeats)]::int[] from notifications where engine_key like 'grant_program:recheck:%' or engine_key like 'grant_program:candidate_waiting:%'),
  array[5, 1], 'and no notice is repeated or marked unread (the owner''s and the admin''s two and the author''s one each count once)');
-- fix round 1 (M-5): one re-check reminder per program a day across both jobs: the Phase 2 staff-grant job leaves a program to this one
update grant_opportunities set recheck_due = now() - interval '1 hour' where id = pg_temp.opp();
select is(private.grant_staff_recheck_notices(), 0, 'M-5: the staff-grant re-check job tells nobody of a program past its re-check');
select is((select count(*)::int from notifications where engine_key like 'grant_review:recheck:%'), 0, 'so its author gets this job''s one reminder only');
select is((select count(*)::int from cron.job where jobname = 'grants-programs-daily'), 0, 'the broker product does not schedule grants-programs-daily');

-- ---------------------------------------------------------------- re-check windows (spec §12.3)

select is(private.grant_program_recheck_due('open', '2026-11-22T12:00:00Z', null, null), '2026-11-29T12:00:00Z'::timestamptz, 'Open: 7 days after seen_at');
select is(private.grant_program_recheck_due('open', '2026-11-22T12:00:00Z', '2026-12-02', null), '2026-11-23T12:00:00Z'::timestamptz,
  'Open with the close date 10 days away: 1 day after seen_at');
select is(private.grant_program_recheck_due('closed', '2026-11-22T12:00:00Z', null, null), '2026-12-22T12:00:00Z'::timestamptz, 'Closed: 30 days');
select is(array[private.grant_program_recheck_due('upcoming', '2026-11-22T12:00:00Z', null, '2026-11-25'),
                private.grant_program_recheck_due('upcoming', '2026-11-22T12:00:00Z', null, '2027-01-10'),
                private.grant_program_recheck_due('open', '2026-11-22T12:00:00Z', '2026-12-20', null)],
  array['2026-11-25T00:00:00Z', '2026-11-29T12:00:00Z', '2026-11-29T12:00:00Z']::timestamptz[],
  'Upcoming: the open date when it is sooner than 7 days, else 7 days; a close date 28 days away keeps Open''s 7');

-- ---------------------------------------------------------------- a monitor flag only moves a program down

set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok(format('select public.grant_program_flag(%s, ''{status_word}'')', pg_temp.opp()), '42501', null, 'members cannot flag (service role only)');
reset role;
set local role service_role;
select lives_ok(format('select public.grant_program_flag(%s, ''{status_word}'')', pg_temp.opp()), 'the service role flags a program');
select throws_ok(format('select public.grant_program_flag(%s, ''{weather}'')', pg_temp.opp()), '22023', null, 'a flag is one of the listed kinds');
reset role;
select results_eq($$select o.source_status, o.close_date, o.award_ceiling_cents, o.review_state, d.flags, d.flagged_at is not null, o.recheck_due <= now()
                    from grant_opportunities o join grant_program_details d on d.opportunity_id = o.id where o.id = pg_temp.opp()$$,
  $$values ('open'::text, '2026-12-15'::date, 1000000::bigint, 'approved'::text, '{status_word}'::text[], true, true)$$,
  'down only: the status, the dates and the amounts are unchanged; the flag is set and recheck_due moves to now, so it shows Unverified');

-- ---------------------------------------------------------------- retiring a program

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok(format($$select public.grant_program_retire(%s, '  ')$$, pg_temp.opp()), '22023', null, 'retiring says why');
select lives_ok(format($$select public.grant_program_retire(%s, 'The page now says the program has ended.')$$, pg_temp.opp()), 'staff retire a program that ended');
select throws_ok(format($$select public.grant_program_retire(%s, 'Again.')$$, pg_temp.opp()), '22023', null, 'a retired program is not retired twice');
reset role;
select results_eq($$select d.retired_at is not null, d.retired_reason, o.source_status, o.recheck_due is null,
                           (select count(*)::int from grant_program_verifications v where v.opportunity_id = o.id and v.status_set = 'retired')
                    from grant_program_details d join grant_opportunities o on o.id = d.opportunity_id where o.id = pg_temp.opp()$$,
  $$values (true, 'The page now says the program has ended.'::text, 'closed'::text, true, 1)$$,
  'a retired program has retired_at set and source_status closed, no re-check, and its history says so');
select is((select count(*)::int from audit_log where action = 'grant_program.retire'), 1, 'retiring is audited as grant_program.retire');

-- ---------------------------------------------------------------- who reads (T43a-b)

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is(pg_temp.reads(), array[5, 4, 2], 'agency A''s staff read its leads, its verifications, and the details of its program and the public grant');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.reads(), array[0, 0, 1], 'agency B reads none of agency A''s leads, verifications or details, and a public grant''s details');
select is((select opportunity_id from grant_program_details), pg_temp.public_opp(), 'the one row agency B reads is the public grant''s');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is(pg_temp.reads(), array[0, 0, 0], 'a signed-in person in no agency (as a partner) reads none');
select throws_ok($$select pg_temp.verify(jsonb_build_object('opportunity_id', pg_temp.opp(), 'status_set', 'closed'))$$, '42501', null,
  'and verifies nothing');
reset role;
set local role service_role;
select throws_ok($$select public.grant_program_verify('{"opportunity_id": 1, "status_set": "closed"}')$$, '42501', null,
  'the member writers are the members'' alone: the service role cannot call them (ruling P7)');
reset role;
set local role anon;
select throws_ok('select count(*) from public.grant_program_candidates', '42501', null, 'anonymous reads no lead');
select throws_ok('select count(*) from public.grant_program_details', '42501', null, 'nor any details');
reset role;

-- ---------------------------------------------------------------- the licence class of a state or city page (carry 2, G3A-d M-3)

select is(array(select private.grant_knowledge_state_local_host(h) from unnest(array['www.energy.ca.gov', 'business.ca.gov', 'ca.gov', 'boston.gov',
    'www.state.nj.us', 'ci.berkeley.ca.us', 'epa.gov', 'www.nsf.gov', 'grants.nih.gov', 'www.army.mil', 'www.fs.fed.us', 'example.org', 'example.us',
    'nsf.gov.example.org', 'www.sbir.gov', 'essentials.neh.gov', 'id.doe.gov', 'neup.inl.gov', 'health.gov']) h),
  array[true, true, true, true, true, true, true, false, false, false, false, false, false, false, false, false, false, true, true],
  'a state, county or city host: a .gov host the federal list does not name, or the .us locality namespace (stateLocalHost''s cases); fix round 1 (M-1): the federal list now names sbir.gov, neh.gov and doe.gov');
select is(array(select private.grant_knowledge_federal_host(h) from unnest(array['www.sbir.gov', 'essentials.neh.gov', 'id.doe.gov', 'neup.inl.gov', 'epa.gov']) h),
  array[true, true, true, false, false], 'M-1: the federal bodies the repo names are federal; a contractor-run lab and an unlisted host are not');
set local role authenticated;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select public.grant_knowledge_item_add(jsonb_build_object('agency_id', pg_temp.agency('agency-a'), 'scope', 'global', 'doc_type', 'program_page',
  'title', 'T43 ' || v.k, 'source_url', v.u, 'evidence_label', 'verified'))
  from (values ('state', 'https://business.ca.gov/main-street-43'), ('federal', 'https://www.sba.gov/main-street-43'), ('other', 'https://www.example.org/main-street-43')) v (k, u);
create function pg_temp.kitem(p_title text) returns bigint language sql security definer as $$ select id from public.grant_knowledge_items where title = p_title $$;
grant execute on function pg_temp.kitem(text) to authenticated;
select throws_ok(format($$select public.grant_knowledge_item_review(%s, '{"licence_status": "public_domain_us_gov", "licence_basis": "17 U.S.C. 105; state page", "third_party_flags": []}')$$,
  pg_temp.kitem('T43 state')), 'GR032', 'This item has no recorded license, so its text cannot be stored or used.',
  'a state page is never recorded as public domain under 17 U.S.C. 105 (GR032)');
select lives_ok(format($$select public.grant_knowledge_item_review(%s, '{"licence_status": "public_domain_us_gov", "licence_basis": "17 U.S.C. 105; federal page from www.sba.gov", "third_party_flags": []}')$$,
  pg_temp.kitem('T43 federal')), 'a federal body''s page still is');
select lives_ok(format($$select public.grant_knowledge_item_review(%s, '{"licence_status": "link_only"}')$$, pg_temp.kitem('T43 state')),
  'the state page is recorded as link only');
reset role;

select * from finish();
rollback;
