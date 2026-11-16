begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(37);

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
  delete from public.grant_opportunities;
  delete from public.grant_jobs;
end $$;

-- Grant intelligence final review, fix wave A (decision safety: R2, F1, F2). The database derives a requirement review's completeness and
-- binds it to the version the reviewer read (F-A5), refuses to complete or approve a review of a Grants.gov record never read in full
-- (F-A1), queues the re-check of the grant's open applications whenever its rules or its review change (F-A3), re-checks every open
-- application daily once its check is a day old (F-A4), refuses a program size rule that does not say whether affiliates count (F-A7), and
-- keeps a staff rule once (the unique index) and the GR013 belt on ties (Minor 3).
-- Fixtures (superuser; rolled back): agency 1 with O (owner) and S (staff, on W), client F (funding), company Xylo Farms (W, contact cX).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a,
  (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff')) v (u, r);
insert into clients (agency_id, name, pack_key) select id, 'F', 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients;
insert into companies (client_id, name) select id, 'Xylo Farms' from clients;
insert into contacts (client_id, company_id, first_name) select client_id, id, 'cX' from companies;
create temp table fx as
select (select id from agencies) as ag, (select id from clients) as f, (select id from companies) as x, (select id from contacts) as cx;
grant select on fx to authenticated, service_role;
create temp table ids (name text, id bigint);
grant select, insert on ids to authenticated, service_role;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
-- the eligibility text of "full": markup, an entity, a list and a numbered item; and its sentences as reviewSentences gives them
create function pg_temp.full_text() returns text language sql immutable as $$
  select '<p>Eligible applicants:</p><ul><li>Small businesses located in Texas.</li><li>Nonprofits &amp; cooperatives.</li></ul>' || E'\n\n'
         || '1. Applicants must have 50 or fewer employees. Sec. 4 applies.'
$$;
create function pg_temp.full_sentences() returns jsonb language sql immutable as $$
  select '["Eligible applicants:", "Small businesses located in Texas.", "Nonprofits & cooperatives.", "Applicants must have 50 or fewer employees.", "Sec. 4 applies."]'::jsonb
$$;
create function pg_temp.marker_text() returns text language sql immutable as $$
  select '(a) Applicants must be in Texas.' || E'\n\n' || 'b) A cost share of 10% applies. See https://example.org/nofo for details.'
$$;
create function pg_temp.marker_sentences() returns jsonb language sql immutable as $$
  select '["Applicants must be in Texas.", "A cost share of 10% applies.", "See https://example.org/nofo for details."]'::jsonb
$$;
create function pg_temp.none(p jsonb) returns jsonb language sql immutable as $$
  select coalesce(jsonb_agg(jsonb_build_object('quote', s)), '[]') from jsonb_array_elements_text(p) s
$$;
create function pg_temp.rec(p_id text, p jsonb default '{}') returns jsonb language sql immutable as $$
  select jsonb_build_object('source_key', 'grants_gov', 'source_id', p_id, 'data_origin', 'live', 'retrieved_from', 'https://api.grants.gov',
           'record_type', 'opportunity', 'title', 'Rural business grant ' || p_id, 'official_url', 'https://grants.gov/search-results-detail/' || p_id,
           'instruments', array['grant'], 'source_status', 'posted', 'close_date', '2027-06-01', 'close_time_basis', 'unknown',
           'applicant_codes', array['22', '23'], 'attachments', '[]'::jsonb) || p
$$;
-- every listed source of a record, read today: its page, each attachment and the linked page
create function pg_temp.read_all(p_grant bigint) returns jsonb language sql stable security definer as $$
  select jsonb_build_array(jsonb_build_object('url', o.official_url, 'name', 'source', 'retrieved_on', current_date::text))
    || coalesce((select jsonb_agg(jsonb_build_object('url', x.a ->> 'url', 'name', 'source', 'retrieved_on', current_date::text) order by x.n)
                 from jsonb_array_elements(o.attachments) with ordinality x (a, n)), '[]')
    || case when o.additional_info_url is null then '[]'::jsonb
            else jsonb_build_array(jsonb_build_object('url', o.additional_info_url, 'name', 'source', 'retrieved_on', current_date::text)) end
  from public.grant_opportunities o where o.id = p_grant
$$;
create function pg_temp.hash(p_grant bigint) returns text language sql stable security definer as $$
  select content_hash from public.grant_opportunities where id = p_grant
$$;
-- a review as the action saves one, for the version current now (p's keys added or replacing)
create function pg_temp.save(p_grant bigint, p jsonb default '{}') returns bigint language sql as $$
  select grant_requirement_review_save(jsonb_build_object('agency_id', (select ag from fx), 'opportunity_id', p_grant, 'content_hash', pg_temp.hash(p_grant),
    'sources_read', pg_temp.read_all(p_grant)) || p)
$$;
create function pg_temp.review_row(p_id bigint) returns text language sql stable security definer as $$
  select row(r.outcome, r.eligibility_text_resolved, r.approved_at is not null)::text from public.grant_requirement_reviews r where r.id = p_id
$$;
create function pg_temp.rule(p_grant bigint, p_kind text, p_rule jsonb, p_text text) returns bigint language sql as $$
  select grant_requirement_add(p_grant, jsonb_build_object('agency_id', (select ag from fx), 'kind', p_kind, 'rule', p_rule, 'requirement_text', p_text,
                                                           'citation_url', 'https://grants.gov/nofo.pdf', 'citation_section', 'Section C.1'))
$$;
create function pg_temp.chk(p_at timestamptz, p_trigger text default 'fact_change') returns jsonb language sql stable as $$
  select jsonb_build_object('decision', 'needs_verification', 'reasons', '["not_reviewed"]'::jsonb, 'opportunity_status', 'open', 'readiness', 'on_track',
           'days_left', 100, 'requirement_review_id', null, 'opportunity_hash', 'h', 'facts_used', '[]'::jsonb, 'engine_version', 'grants-eligibility-1',
           'trigger', p_trigger, 'checked_by', null, 'checked_at', p_at, 'findings', '[]'::jsonb, 'what_changed', 'the check was run again')
$$;
-- the re-check jobs queued for applications, by name
create function pg_temp.queued() returns text[] language sql security definer as $$
  select coalesce(array_agg(a.name order by a.name), '{}') from public.grant_jobs j join ids a on a.id = (j.payload ->> 'application_id')::bigint
  where j.kind = 'recheck' and j.status = 'queued' and a.name like 'app%';
$$;
create function pg_temp.clear_jobs() returns void language plpgsql security definer as $$ begin
  if statement_timestamp() = transaction_timestamp() then raise exception 'run inside the test file''s transaction'; end if;
  delete from public.grant_jobs;
end $$;
grant execute on all functions in schema pg_temp to authenticated, service_role;

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'W', grant_workspace_create(f, x, cx, array['44444444-4444-4444-4444-444444444444']::uuid[]) from fx;
reset role;
set local role service_role;
-- "bare": a search hit only, never read in full (no codes, no text, no attachments); the others read in full
insert into ids select 'bare', id from grant_opportunity_upsert(pg_temp.rec('d1', '{"applicant_codes": []}'));
insert into ids select 'full', id from grant_opportunity_upsert(pg_temp.rec('d2', jsonb_build_object('detail', true, 'eligibility_text', pg_temp.full_text(),
  'attachments', '[{"name": "Funding announcement", "url": "https://grants.gov/nofo-d2.pdf"}]'::jsonb, 'additional_info_url', 'https://agency.gov/eligibility')));
insert into ids select 'markers', id from grant_opportunity_upsert(pg_temp.rec('d3', jsonb_build_object('detail', true, 'eligibility_text', pg_temp.marker_text())));
insert into ids select 'closing', id from grant_opportunity_upsert(pg_temp.rec('d4', '{"detail": true}'));
insert into ids select 'fresh', id from grant_opportunity_upsert(pg_temp.rec('d5', '{"detail": true}'));
reset role;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'appB', grant_application_start(pg_temp.id('W'), pg_temp.id('bare'));
insert into ids select 'appF', grant_application_start(pg_temp.id('W'), pg_temp.id('full'));
insert into ids select 'appM', grant_application_start(pg_temp.id('W'), pg_temp.id('markers'));
insert into ids select 'appC', grant_application_start(pg_temp.id('W'), pg_temp.id('closing'));
insert into ids select 'appR', grant_application_start(pg_temp.id('W'), pg_temp.id('fresh'));
reset role;
set local role service_role;
select grant_opportunity_upsert(pg_temp.rec('d4', '{"detail": true, "source_status": "closed"}')); -- "closing" closes at its source
reset role;

-- ---------------------------------------------------------------- F-A5 (I-2): the database derives completeness
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_requirement_review_save(jsonb_build_object('agency_id', (select ag from fx), 'opportunity_id', pg_temp.id('full'),
  'sources_read', pg_temp.read_all(pg_temp.id('full'))))$$, '22023', null, 'a save names the version of the grant it read');
select throws_ok($$select pg_temp.save(pg_temp.id('full'), '{"outcome": "complete"}')$$, '22023', 'Unknown field: outcome', 'the caller''s outcome is not taken');
select throws_ok($$select pg_temp.save(pg_temp.id('full'), '{"eligibility_text_resolved": true}')$$, '22023', 'Unknown field: eligibility_text_resolved',
  'nor its word on the eligibility text');
select throws_ok($$select pg_temp.save(pg_temp.id('full'), '{"content_hash": "an-older-version"}')$$, 'GR013', null,
  'a save for a version that is no longer current is refused (GR013)');

insert into ids select 'vF', pg_temp.save(pg_temp.id('full'), jsonb_build_object('sentences', pg_temp.full_sentences(), 'no_requirement', pg_temp.none(pg_temp.full_sentences())));
select is(pg_temp.review_row(pg_temp.id('vF')), '(complete,t,f)', 'every source read and every sentence of the text resolved: complete');
select is((select sentences from grant_requirement_reviews where id = pg_temp.id('vF')), pg_temp.full_sentences(), 'the save keeps the sentences it resolved');
select pg_temp.save(pg_temp.id('full'), jsonb_build_object('sentences', pg_temp.full_sentences() - 4, 'no_requirement', pg_temp.none(pg_temp.full_sentences() - 4)));
select is(pg_temp.review_row(pg_temp.id('vF')), '(incomplete,f,f)', 'a sentence left out of the list leaves the text unresolved');
select pg_temp.save(pg_temp.id('full'), jsonb_build_object('sentences', pg_temp.full_sentences(), 'no_requirement', pg_temp.none(pg_temp.full_sentences() - 4)));
select is(pg_temp.review_row(pg_temp.id('vF')), '(incomplete,f,f)', 'a sentence with neither a rule nor a "no requirement" leaves it unresolved');
select pg_temp.save(pg_temp.id('full'), jsonb_build_object('sentences', (pg_temp.full_sentences() - 4) || '["Sec. 5 applies."]',
  'no_requirement', pg_temp.none((pg_temp.full_sentences() - 4) || '["Sec. 5 applies."]')));
select is(pg_temp.review_row(pg_temp.id('vF')), '(incomplete,f,f)', 'a sentence that is not the funder''s words leaves it unresolved');
select pg_temp.save(pg_temp.id('full'), jsonb_build_object('sources_read', pg_temp.read_all(pg_temp.id('full')) - 1, 'sentences', pg_temp.full_sentences(),
  'no_requirement', pg_temp.none(pg_temp.full_sentences())));
select is(pg_temp.review_row(pg_temp.id('vF')), '(incomplete,t,f)', 'a listed source not read leaves it incomplete');
select pg_temp.save(pg_temp.id('full'), jsonb_build_object('sources_read', pg_temp.read_all(pg_temp.id('full')) - 2,
  'missing_sources', '[{"url": "https://agency.gov/eligibility", "name": "The linked eligibility page", "reason": "The page is down"}]'::jsonb,
  'sentences', pg_temp.full_sentences(), 'no_requirement', pg_temp.none(pg_temp.full_sentences())));
select is(pg_temp.review_row(pg_temp.id('vF')), '(incomplete,t,f)', 'a source that could not be got leaves it incomplete');
insert into ids select 'vM', pg_temp.save(pg_temp.id('markers'), jsonb_build_object('sentences', pg_temp.marker_sentences(), 'no_requirement', pg_temp.none(pg_temp.marker_sentences())));
select is(pg_temp.review_row(pg_temp.id('vM')), '(complete,t,f)', 'list markers the sentences leave out do not count against them');
reset role;
select is(private.grant_text_key('<p>(a) Foo &amp; <b>bar</b>.</p><script>evil()</script><!-- note -->'), 'foobar',
  'the text''s key: markup, scripts, comments, entities and list markers out, letters and digits only');
select is(private.grant_text_key(E'1. One.\n2. Two.'), 'one2two', 'a numbered line counts as a list item only after a blank line or a block, as the page splits it');

-- ---------------------------------------------------------------- F-A1 (C-1): a Grants.gov record never read in full
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select pg_temp.save(pg_temp.id('bare'))$$, 'GR007', 'This review cannot be approved while official documents are missing.',
  'the probe: a review of a record never read in full cannot be completed');
insert into ids select 'vB', pg_temp.save(pg_temp.id('bare'), '{"sources_read": []}');
select is(pg_temp.review_row(pg_temp.id('vB')), '(incomplete,t,f)', 'it can still be saved while incomplete');
reset role;
update grant_requirement_reviews set sources_read = pg_temp.read_all(pg_temp.id('bare')), outcome = 'complete', eligibility_text_resolved = true
where id = pg_temp.id('vB');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select grant_requirement_review_approve(pg_temp.id('vB'))$$, 'GR007', 'This review cannot be approved while official documents are missing.',
  'and a review marked complete some other way is not approved');
reset role;
set local role service_role;
select grant_opportunity_upsert(pg_temp.rec('d1', '{"applicant_codes": [], "detail": true}')); -- the detail fetch reads it in full
reset role;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select pg_temp.save(pg_temp.id('bare'));
select is(pg_temp.review_row(pg_temp.id('vB')), '(complete,t,f)', 'once read in full, the same review completes');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select lives_ok($$select grant_requirement_review_approve(pg_temp.id('vB'))$$, 'and is approved');

-- ---------------------------------------------------------------- F-A3 (C-3): what re-checks the grant's open applications
select pg_temp.save(pg_temp.id('full'), jsonb_build_object('sentences', pg_temp.full_sentences(), 'no_requirement', pg_temp.none(pg_temp.full_sentences())));
select pg_temp.clear_jobs();
select grant_requirement_review_approve(pg_temp.id('vF'));
select is(pg_temp.queued(), array['appF'], 'a review approved queues its open applications'' re-check');
select pg_temp.clear_jobs();
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select pg_temp.save(pg_temp.id('full'), jsonb_build_object('sentences', pg_temp.full_sentences(), 'no_requirement', pg_temp.none(pg_temp.full_sentences())));
select is(pg_temp.queued(), array['appF'], 'an approved review saved again loses its approval and queues them (C-3)');
select pg_temp.clear_jobs();
insert into ids select 'r1', pg_temp.rule(pg_temp.id('full'), 'max_employees', '{"max": 50}', 'Applicants must have 50 or fewer employees.');
select is(pg_temp.queued(), array['appF'], 'a staff rule added queues them (C-3)');
select pg_temp.clear_jobs();
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select grant_requirement_decide(pg_temp.id('r1'), true, null);
select is(pg_temp.queued(), array['appF'], 'a staff rule approved queues them');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'r2', pg_temp.rule(pg_temp.id('full'), 'location', '{"states": ["TX"]}', 'Small businesses located in Texas.');
select pg_temp.clear_jobs();
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select grant_requirement_decide(pg_temp.id('r2'), false, 'It says Oklahoma.');
select is(pg_temp.queued(), array['appF'], 'a staff rule rejected queues them');
select pg_temp.clear_jobs();
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select pg_temp.rule(pg_temp.id('closing'), 'max_employees', '{"max": 50}', 'Applicants must have 50 or fewer employees.');
select is(pg_temp.queued(), '{}'::text[], 'never an application on a closed grant (T23-c)');
reset role;

-- ---------------------------------------------------------------- F-A4 (I-1): the daily re-check
set local role service_role;
select grant_check_save(pg_temp.id('appF'), pg_temp.chk(now() - interval '30 hours'));
select grant_check_save(pg_temp.id('appB'), pg_temp.chk(now() - interval '26 hours'));
select grant_check_save(pg_temp.id('appR'), pg_temp.chk(now() - interval '2 hours'));
reset role;
update grant_applications set created_at = now() - interval '3 days' where id in (pg_temp.id('appM'), pg_temp.id('appC')); -- never checked, started 3 days ago
select is((select schedule from cron.job where jobname = 'grants-recheck-daily'), '0 8 * * *', 'the daily re-check runs every morning after the syncs');
select pg_temp.clear_jobs();
select is(private.grant_rechecks_daily(2), 2, 'it takes the oldest checks first, up to its limit');
select is(pg_temp.queued(), array['appF', 'appM'], 'the never-checked one started 3 days ago, then the one checked 30 hours ago');
select pg_temp.clear_jobs();
select is(private.grant_rechecks_daily(), 3, 'every open application checked over 20 hours ago, at most 1,000');
select is(pg_temp.queued(), array['appB', 'appF', 'appM'], 'never one checked within the day, nor one on a closed grant');
select is((select string_agg(distinct payload ->> 'trigger', ',') from grant_jobs where kind = 'recheck'), 'scheduled', 'each as the scheduled re-check');
set local role service_role;
select lives_ok($$select grant_check_save(pg_temp.id('appF'), pg_temp.chk(now(), 'scheduled'))$$, 'a check saves with that trigger');
reset role;
select pg_temp.clear_jobs();
insert into grant_jobs (kind, payload, client_id, status, finished_at, attempts)
select 'recheck', jsonb_build_object('application_id', pg_temp.id('appB'), 'trigger', 'scheduled'), f, 'failed', now(), 5 from fx;
select private.grant_rechecks_retry();
select is((select payload ->> 'trigger' from grant_jobs where kind = 'recheck' and status = 'queued'), 'scheduled', 'a failed one is retried as it was');

-- ---------------------------------------------------------------- F-A7 (I-4), Minor 3 and the unique staff rule
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select pg_temp.rule(pg_temp.id('markers'), 'small_business_size', '{"standard": "program", "basis": "employees", "max_employees": 500}',
  'Applicants must have 500 or fewer employees.')$$, '23514', null, 'a program size rule must say whether affiliates count');
select lives_ok($$select pg_temp.rule(pg_temp.id('markers'), 'small_business_size', '{"standard": "program", "basis": "employees", "max_employees": 500,
  "include_affiliates": false}', 'Applicants must have 500 or fewer employees.')$$, 'it may say they do not');
select throws_ok($$select pg_temp.rule(pg_temp.id('markers'), 'small_business_size', '{"standard": "program", "basis": "employees", "max_employees": 500,
  "include_affiliates": false}', 'Applicants must have 500 or fewer employees.')$$, '23505', null, 'the same staff rule twice is one rule');
insert into ids select 'r3', pg_temp.rule(pg_temp.id('markers'), 'location', '{"states": ["TX"]}', 'Applicants must be in Texas.');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select grant_requirement_decide(id, false, 'Not this rule.') from grant_requirements where opportunity_id = pg_temp.id('markers') and review_state = 'pending';
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select pg_temp.save(pg_temp.id('markers'), jsonb_build_object('sentences', pg_temp.marker_sentences(), 'no_requirement', pg_temp.none(pg_temp.marker_sentences())));
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select grant_requirement_review_approve(pg_temp.id('vM'))$$, 'GR013', null,
  'Minor 3: a rule rejected at the same moment as the save counts as after it, so the review is saved again first');
reset role;

select * from finish();
rollback;
