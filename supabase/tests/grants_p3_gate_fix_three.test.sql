begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_ai_rules.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(6);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 42c (gate-3c-review.md M-1, M-2; eval gaps 1 and 4; ruling G3C-d; 20261115004220_grants_gate_fix_three.sql): a code pattern
-- cites exactly the award records linked to the grant (never a selection, as grant_profile_save holds the research's patterns), and its
-- computed value is the one private.grant_pattern_value gives over grant_award_pattern_numbers for its kind and filters, or
-- private.grant_claim_valid refuses it (pattern_sources). checkBrief holds the same rule (tests/unit/grants/check-brief.test.ts), and the two
-- value functions answer one shared case table (grants_p3_twin_cases.test.sql).
-- Fixtures (superuser; rolled back): agency A, its funding client FA with one workspace, one live grant g-pat with four linked award records
-- (three small businesses, one nonprofit; three in Kansas), an application at strategy_in_progress and its ready brief.

insert into agencies (name) values ('agency-a');
insert into clients (agency_id, name, pack_key) select id, 'FA', 'funding' from agencies;
insert into companies (client_id, name) select id, 'K1' from clients;
insert into grant_workspaces (client_id, company_id) select client_id, id from companies;
insert into grant_opportunities (source_key, source_id, data_origin, retrieved_from, title, official_url, source_status, content_hash, assistance_listings)
  values ('grants_gov', 'g-pat', 'live', 'https://api.grants.gov', 'Grant g-pat', 'https://grants.gov/search-results-detail/g-pat', 'posted', 'h-pat', '{10.351}');
insert into grant_awards (source_id, recipient_name, recipient_state, recipient_classes, amount_obligated_cents, fiscal_year, assistance_listings, official_url,
                          retrieved_from, data_origin, content_hash)
  select 'g-pat-' || i, 'Recipient ' || i, case when i < 4 then 'KS' else 'NE' end, case when i < 4 then '{small_business}' else '{nonprofit}' end::text[],
         1000000 * i, 2024 + i % 2, '{10.351}', 'https://www.usaspending.gov/award/g-pat-' || i, 'https://api.usaspending.gov', 'live', 'x'
  from generate_series(1, 4) i;
insert into grant_award_links (award_id, opportunity_id, match_level)
  select a.id, o.id, 'program' from grant_awards a, grant_opportunities o where a.source_id like 'g-pat-%' and o.source_id = 'g-pat';
insert into grant_applications (client_id, workspace_id, opportunity_id, stage, eligibility_decision)
  select w.client_id, w.id, o.id, 'strategy_in_progress', 'needs_verification' from grant_workspaces w, grant_opportunities o where o.source_id = 'g-pat';
insert into grant_strategy_briefs (client_id, workspace_id, application_id, opportunity_id, version, status, inputs_hash, built_at, recommendation_cap)
  select a.client_id, a.workspace_id, a.id, a.opportunity_id, 1, 'ready', repeat('b', 64), now(), 'investigate' from grant_applications a;

create function pg_temp.grant_id() returns bigint language sql as $$ select id from public.grant_opportunities where source_id = 'g-pat' $$;
create function pg_temp.numbers() returns jsonb language sql as $$ select public.grant_award_pattern_numbers(pg_temp.grant_id()) $$;
create function pg_temp.value(p_kind text, p_filters jsonb) returns jsonb language sql as $$ select private.grant_pattern_value(pg_temp.numbers(), p_kind, p_filters) $$;
-- a code pattern of this file's brief citing these award records (by their number 1 to 4), with this computed value
create function pg_temp.pattern(p_awards int[], p_computed jsonb) returns text language sql as $$
  select private.grant_claim_valid(
    jsonb_build_object('brief_id', (select b.id from public.grant_strategy_briefs b where b.opportunity_id = pg_temp.grant_id()), 'claim_type', 'historical_pattern',
                       'origin', 'code', 'computed', p_computed),
    (select jsonb_agg(jsonb_build_object('kind', 'award', 'award_id', a.id) order by n.o)
     from unnest(p_awards) with ordinality n (i, o) join public.grant_awards a on a.source_id = 'g-pat-' || n.i),
    (select id from public.agencies)) $$;

select is(pg_temp.value('recipient_class_share', '{"recipient_class": "small_business"}'),
  jsonb_build_object('pattern_kind', 'recipient_class_share', 'query', jsonb_build_object('listings', '["10.351"]'::jsonb, 'fiscal_years', '[2024, 2025]'::jsonb,
                     'filters', '{"recipient_class": "small_business"}'::jsonb), 'm', 4, 'n', 3, 'numbers', '{"no_class": 0, "with_class": 4}'::jsonb, 'capped', false),
  'grant_pattern_value reads the grant''s numbers: 3 of the 4 linked records had a small business');
select is(array[pg_temp.pattern('{1,2,3,4}', pg_temp.value('recipient_class_share', '{"recipient_class": "small_business"}')),
                pg_temp.pattern('{4,2,3,1}', pg_temp.value('state_share', '{"state": "KS"}')),
                pg_temp.pattern('{1,2,3,4}', pg_temp.value('amount_range', '{}'))],
  array[null, null, null]::text[], 'a code pattern over every linked record, in any order, with the value SQL computes over them, stands');
-- gap 1: three of the four, with their own count as m, as the E2 control hand-picks them
select is(pg_temp.pattern('{1,2,3}', pg_temp.value('recipient_class_share', '{"recipient_class": "small_business"}') || '{"m": 3, "n": 3, "numbers": {"no_class": 0, "with_class": 3}}'),
  'pattern_sources', 'gap 1: a pattern over hand-picked records is refused, even when its m is their count');
select is(pg_temp.pattern('{1,2,3,4,4}', pg_temp.value('recipient_class_share', '{"recipient_class": "small_business"}')), 'pattern_sources',
  'a record cited twice is refused');
-- gap 4: the count or the numbers invented with m right
select is(array[pg_temp.pattern('{1,2,3,4}', pg_temp.value('recipient_class_share', '{"recipient_class": "small_business"}') || '{"n": 4}'),
                pg_temp.pattern('{1,2,3,4}', pg_temp.value('state_share', '{"state": "KS"}') || '{"numbers": {"no_state": 0, "with_state": 3}}'),
                pg_temp.pattern('{1,2,3,4}', pg_temp.value('recipient_class_share', '{"recipient_class": "small_business"}') || '{"capped": true}'),
                pg_temp.pattern('{1,2,3,4}', pg_temp.value('recipient_class_share', '{"recipient_class": "small_business"}')
                                             || '{"pattern_kind": "recipient_class_share", "query": {"listings": ["10.351"], "fiscal_years": [2024, 2025], "filters": {"recipient_class": "tribal"}}}')],
  array['pattern_sources', 'pattern_sources', 'pattern_sources', 'pattern_sources'],
  'gap 4: a count, numbers or a cap invented with m right, or a class the records do not hold, is refused');
-- a record linked since the pattern was computed: the set and m no longer agree, so the save refuses it and the brief is built again
insert into grant_awards (source_id, recipient_name, recipient_state, recipient_classes, amount_obligated_cents, fiscal_year, assistance_listings, official_url,
                          retrieved_from, data_origin, content_hash)
  values ('g-pat-5', 'Recipient 5', 'KS', '{small_business}', 5000000, 2025, '{10.351}', 'https://www.usaspending.gov/award/g-pat-5', 'https://api.usaspending.gov', 'live', 'x');
create temp table before_link as select pg_temp.value('recipient_class_share', '{"recipient_class": "small_business"}') as v;
insert into grant_award_links (award_id, opportunity_id, match_level) select id, pg_temp.grant_id(), 'program' from grant_awards where source_id = 'g-pat-5';
select is(pg_temp.pattern('{1,2,3,4}', (select v from before_link)), 'pattern_sources', 'a pattern computed before another record was linked no longer stands');

select * from finish();
rollback;
