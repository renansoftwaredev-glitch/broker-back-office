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

-- Grant intelligence residual fixes before Phase 3 (fix-wave re-review I-N1, I-N2; foundation check E1, D1).
--  * I-N1: the daily re-check queues a check over 20 hours old, so yesterday's scheduled check (saved minutes after 08:00) is queued again.
--  * I-N2: private.grant_text_key breaks the text only at block tags, as sourceText does, so Word-style list HTML keys as the page reads it.
--  * E1: grant_check_save refuses an Eligible check (GR047) unless it names its agency's approved, complete review of the record's current
--    version, names that version, the record is live, and a Grants.gov record was read in full.
--  * D1: the grant_facts guards and grant_facts_save_extracted also refuse a spaced or dashed EIN (private.grant_sensitive_kind); the
--    shared private.sensitive_kind is unchanged (the funding module stores EINs).
-- Fixtures (superuser; rolled back): agency 1 with O1 (owner) and S (staff, on W), agency 2 with O2 (owner); client F (funding, an own
-- account so the grant desk is on), company X with contact cX, workspace W; a grant upload U1 into W, stored.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a join
    (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'), ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
            ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (ag, u, r) on v.ag = a.name;
insert into clients (agency_id, name, pack_key) select id, 'F', 'funding' from agencies where name = 'agency-1';
insert into client_plans (client_id, internal) select id, true from clients where name = 'F';
insert into client_assignments (agency_id, client_id, user_id) select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444' from clients c where c.name = 'F';
insert into companies (client_id, name) select id, 'Xylo Farms' from clients where name = 'F';
insert into contacts (client_id, company_id, first_name) select client_id, id, 'cX' from companies where name = 'Xylo Farms';
create temp table fx as
select (select id from agencies where name = 'agency-1') as ag1, (select id from agencies where name = 'agency-2') as ag2,
       (select id from clients where name = 'F') as f, (select id from companies where name = 'Xylo Farms') as x, (select id from contacts where first_name = 'cX') as cx;
grant select on fx to authenticated, service_role;
create temp table ids (name text, id bigint);
grant select, insert on ids to authenticated, service_role;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2', 'amr',
    jsonb_build_array(jsonb_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint)))::text, true);
$$;
-- the eligibility text as Word writes a list: a marker in its own inline element, conditional comments; and its sentences as reviewSentences
-- gives them (tests/unit/grants/sentences.test.ts holds the same text, sentences and key)
create function pg_temp.word_text() returns text language sql immutable as $$
  select '<p class="MsoListParagraph"><span>1.</span><span>&nbsp;</span>Nonprofits may apply.</p>'
      || '<p class="MsoListParagraph"><!--[if !supportLists]--><b>(a)</b><!--[endif]--> Small businesses in Texas.</p>'
      || '<p><span>2.</span>Joined</p>'
$$;
create function pg_temp.word_sentences() returns jsonb language sql immutable as $$
  select '["Nonprofits may apply.", "Small businesses in Texas.", "2.Joined"]'::jsonb
$$;
-- a Grants.gov record read in full, as the worker sends it (p's keys added or replacing)
create function pg_temp.rec(p_id text, p jsonb default '{}') returns jsonb language sql immutable as $$
  select jsonb_build_object('source_key', 'grants_gov', 'source_id', p_id, 'data_origin', 'live', 'retrieved_from', 'https://api.grants.gov',
           'record_type', 'opportunity', 'title', 'Rural business grant ' || p_id, 'official_url', 'https://grants.gov/search-results-detail/' || p_id,
           'instruments', array['grant'], 'source_status', 'posted', 'close_date', '2027-06-01', 'close_time_basis', 'unknown',
           'applicant_codes', array['22', '23'], 'eligibility_text', 'For-profit businesses.', 'attachments', '[]'::jsonb, 'detail', true) || p
$$;
create function pg_temp.hash(p_grant bigint) returns text language sql stable security definer as $$
  select content_hash from public.grant_opportunities where id = p_grant
$$;
create function pg_temp.page(p_grant bigint) returns text language sql stable security definer as $$
  select official_url from public.grant_opportunities where id = p_grant
$$;
-- a complete review as the action saves one, for the version current now: the record's page read, each sentence "no requirement"
create function pg_temp.save(p_grant bigint, p_agency bigint, p_sentences jsonb default '["For-profit businesses."]') returns bigint language sql as $$
  select grant_requirement_review_save(jsonb_build_object('agency_id', p_agency, 'opportunity_id', p_grant, 'content_hash', pg_temp.hash(p_grant),
    'sources_read', jsonb_build_array(jsonb_build_object('url', pg_temp.page(p_grant), 'retrieved_on', current_date::text)),
    'sentences', p_sentences, 'no_requirement', (select jsonb_agg(jsonb_build_object('quote', s)) from jsonb_array_elements_text(p_sentences) s)))
$$;
create function pg_temp.review_row(p_id bigint) returns text language sql stable security definer as $$
  select row(r.outcome, r.eligibility_text_resolved, r.approved_at is not null)::text from public.grant_requirement_reviews r where r.id = p_id
$$;
-- a check as runCheck saves it
create function pg_temp.chk(p_decision text, p_review bigint, p_hash text, p_at timestamptz default now()) returns jsonb language sql stable as $$
  select jsonb_build_object('decision', p_decision, 'reasons', case when p_decision = 'needs_verification' then '["not_reviewed"]'::jsonb else '[]'::jsonb end,
           'opportunity_status', 'open', 'readiness', 'on_track', 'days_left', 100, 'requirement_review_id', p_review, 'opportunity_hash', p_hash,
           'facts_used', '[]'::jsonb, 'engine_version', 'grants-eligibility-1', 'trigger', 'manual', 'checked_by', null, 'checked_at', p_at,
           'findings', '[]'::jsonb, 'what_changed', 'the check was run again')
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
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select v.n, v.i from grant_document_begin(pg_temp.id('W'), 'financial_statement', 'application/pdf', 2048, '\x01dd', 'v1') b,
  lateral (values ('U1', b.id), ('gU1', b.grant_document_id)) v (n, i);
select vault_document_complete(pg_temp.id('U1'));
reset role;

set local role service_role;
insert into ids select v.n, u.id from (values ('ok', 'r1'), ('pending', 'r2'), ('changed', 'r3'), ('incomplete', 'r4'),
  ('nodetail', 'r5'), ('q1', 'r7'), ('q2', 'r8')) v (n, s), lateral grant_opportunity_upsert(pg_temp.rec(v.s)) u;
insert into ids select 'word', id from grant_opportunity_upsert(pg_temp.rec('r9', jsonb_build_object('eligibility_text', pg_temp.word_text())));
reset role;
select set_config('app.grants_seed', 'on', true); -- the seed scripts write test data
insert into ids select 'fixture', id from grant_opportunity_upsert(pg_temp.rec('r6', '{"data_origin": "fixture", "title": "TEST DATA: Rural business grant"}'));
select set_config('app.grants_seed', '', true);

-- applications (staff), and the reviews: agency 1's prepared by S and approved by O1, one by agency 2
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'app_' || n, grant_application_start(pg_temp.id('W'), pg_temp.id(n))
  from unnest(array['ok', 'pending', 'changed', 'incomplete', 'nodetail', 'fixture', 'q1', 'q2']) n;
insert into ids select 'rv_' || n, pg_temp.save(pg_temp.id(n), ag1) from fx, unnest(array['ok', 'pending', 'changed', 'incomplete', 'nodetail', 'fixture']) n;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select grant_requirement_review_approve(pg_temp.id('rv_' || n)) from unnest(array['ok', 'changed', 'incomplete', 'nodetail', 'fixture']) n;
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
insert into ids select 'rv_ag2', pg_temp.save(pg_temp.id('ok'), ag2) from fx;
select grant_requirement_review_approve(pg_temp.id('rv_ag2'));
reset role;
set local role service_role;
select grant_opportunity_upsert(pg_temp.rec('r3', '{"title": "Rural business grant r3, as amended"}')); -- "changed" moves to a new version
reset role;
update grant_requirement_reviews set outcome = 'incomplete' where id = pg_temp.id('rv_incomplete'); -- approved, then marked incomplete some other way
update grant_opportunities set detail_retrieved_at = null where id = pg_temp.id('nodetail'); -- a record the belt must not take as read in full

-- ---------------------------------------------------------------- E1: an Eligible check only as the engine can reach it

select isnt(pg_temp.hash(pg_temp.id('changed')), (select content_hash from grant_requirement_reviews where id = pg_temp.id('rv_changed')),
  'the fixture: "changed" moved to a version its approved review did not read');
set local role service_role;
select throws_ok($$select grant_check_save(pg_temp.id('app_ok'), pg_temp.chk('eligible', null, pg_temp.hash(pg_temp.id('ok'))))$$, 'GR047',
  'An Eligible check names its agency''s approved, complete review of this version of the grant.', 'an Eligible check naming no review is refused (GR047)');
select throws_ok($$select grant_check_save(pg_temp.id('app_pending'), pg_temp.chk('eligible', pg_temp.id('rv_pending'), pg_temp.hash(pg_temp.id('pending'))))$$, 'GR047',
  'An Eligible check names its agency''s approved, complete review of this version of the grant.', 'nor one naming a review not approved');
select throws_ok($$select grant_check_save(pg_temp.id('app_ok'), pg_temp.chk('eligible', pg_temp.id('rv_ag2'), pg_temp.hash(pg_temp.id('ok'))))$$, 'GR047',
  'An Eligible check names its agency''s approved, complete review of this version of the grant.', 'nor one naming another agency''s approved review');
select throws_ok($$select grant_check_save(pg_temp.id('app_ok'), pg_temp.chk('eligible', pg_temp.id('rv_changed'), pg_temp.hash(pg_temp.id('ok'))))$$, 'GR047',
  'An Eligible check names its agency''s approved, complete review of this version of the grant.', 'nor one naming another grant''s review');
select throws_ok($$select grant_check_save(pg_temp.id('app_changed'), pg_temp.chk('eligible', pg_temp.id('rv_changed'), pg_temp.hash(pg_temp.id('changed'))))$$, 'GR047',
  'An Eligible check names its agency''s approved, complete review of this version of the grant.', 'nor one naming a review of an earlier version');
select throws_ok($$select grant_check_save(pg_temp.id('app_incomplete'), pg_temp.chk('eligible', pg_temp.id('rv_incomplete'), pg_temp.hash(pg_temp.id('incomplete'))))$$, 'GR047',
  'An Eligible check names its agency''s approved, complete review of this version of the grant.', 'nor one naming an approved review that is not complete');
select throws_ok($$select grant_check_save(pg_temp.id('app_ok'), pg_temp.chk('eligible', pg_temp.id('rv_ok'), 'not-the-hash'))$$, 'GR047',
  'An Eligible check names the version of the grant it read.', 'nor one that read another version of the grant');
select throws_ok($$select grant_check_save(pg_temp.id('app_fixture'), pg_temp.chk('eligible', pg_temp.id('rv_fixture'), pg_temp.hash(pg_temp.id('fixture'))))$$, 'GR047',
  'Test data is never Eligible.', 'nor one on test data (F4)');
select throws_ok($$select grant_check_save(pg_temp.id('app_nodetail'), pg_temp.chk('eligible', pg_temp.id('rv_nodetail'), pg_temp.hash(pg_temp.id('nodetail'))))$$, 'GR047',
  'A Grants.gov record never read in full is never Eligible.', 'nor one on a Grants.gov record never read in full (F-A1)');
reset role;
select is((select count(*) from grant_eligibility_checks), 0::bigint, 'a refused check writes nothing');
set local role service_role;
select lives_ok($$insert into ids select 'k_ok', grant_check_save(pg_temp.id('app_ok'), pg_temp.chk('eligible', pg_temp.id('rv_ok'), pg_temp.hash(pg_temp.id('ok'))))$$,
  'an Eligible check naming its agency''s approved, complete review of the live record''s current version, read in full, is saved');
select lives_ok($$select grant_check_save(pg_temp.id('app_pending'), pg_temp.chk('needs_verification', null, 'h'))$$,
  'the belt is for Eligible only: Needs verification needs no review');
select lives_ok($$select grant_check_save(pg_temp.id('app_fixture'), pg_temp.chk('needs_verification', pg_temp.id('rv_fixture'), pg_temp.hash(pg_temp.id('fixture'))))$$,
  'and test data is still checked, as Needs verification');
reset role;
select is((select row(eligibility_decision, latest_check_id)::text from grant_applications where id = pg_temp.id('app_ok')),
  row('eligible', pg_temp.id('k_ok'))::text, 'the accepted check is the application''s result');

-- ---------------------------------------------------------------- I-N1: the daily re-check, at its boundary

set local role service_role;
select grant_check_save(pg_temp.id('app_q1'), pg_temp.chk('needs_verification', null, 'h', now() - interval '20 hours 30 minutes'));
select grant_check_save(pg_temp.id('app_q2'), pg_temp.chk('needs_verification', null, 'h', now() - interval '19 hours 30 minutes'));
reset role;
select pg_temp.clear_jobs();
select is(private.grant_rechecks_daily(), 1, 'one application is due');
select is(pg_temp.queued(), array['app_q1'],
  'a check 20 hours 30 minutes old is queued again (so yesterday''s scheduled check is); one 19 hours 30 minutes old is not, nor any checked just now');

-- ---------------------------------------------------------------- I-N2: the text key breaks only at block tags, as the page does

select is(private.grant_text_key(pg_temp.word_text()), 'nonprofitsmayapplysmallbusinessesintexas2joined',
  'Word-style list HTML: a marker in its own inline element is dropped, as sourceText and the sentence splitter drop it');
select is(private.grant_text_key('<p>(a) Foo &amp; <b>bar</b>.</p><script>evil()</script><!-- note -->'), 'foobar',
  'markup, scripts, comments, entities and list markers still out');
select is(private.grant_text_key('<p>A<span>1.</span> b</p><div>c</div><section>(b) d</section><ul><li><i>e)</i> f</li></ul>'), 'a1bcdf',
  'an inline element joins its text to the line, a block element breaks it, and a marker counts only at the start of its line');
select is(private.grant_text_key(E'a<!-- x -->\n<span></span>\nb) c'), 'abc',
  'a blank line split by an inline tag or a comment is no break (sourceText reads them as one text): "b)" is not at a line''s start');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
insert into ids select 'rv_word', pg_temp.save(pg_temp.id('word'), ag1, pg_temp.word_sentences()) from fx;
reset role;
select is(pg_temp.review_row(pg_temp.id('rv_word')), '(complete,t,f)', 'so a review of that text, with the sentences the page shows, completes');

-- ---------------------------------------------------------------- D1: a spaced or dashed EIN in a grant fact

select is(private.grant_sensitive_kind('EIN 12 3456789'), 'ein', 'a spaced EIN is one');
select is(private.grant_sensitive_kind('Tax ID 12-3456789.'), 'ein', 'so is a dashed one');
select is(private.grant_sensitive_kind('SSN 123-45-6789'), 'ssn', 'an SSN is still an SSN');
select is(private.grant_sensitive_kind('Card 4111 1111 1111 1111'), 'card', 'and a card number a card number');
select is(array[private.grant_sensitive_kind('Founded in 2019 with 12 staff'), private.grant_sensitive_kind('Call (312) 555-1234'),
                private.grant_sensitive_kind('Receipts 2023-2025'), private.grant_sensitive_kind('Ref 123-4567890'), private.grant_sensitive_kind('A12-3456789')],
  array[null, null, null, null, null]::text[], 'a year, a phone number, a year range, a 3-7 number or a code is none (the worker''s pattern)');
select is(private.sensitive_kind('EIN 12-3456789'), null, 'the shared guard is unchanged: the funding module stores EINs');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_fact_add(pg_temp.id('W'), null, 'The EIN is 12 3456789', null, 'staff_entry', false, null)$$,
  'CR020', null, 'a spaced EIN in a claim is refused');
select throws_ok($$select grant_fact_add(pg_temp.id('W'), 'activities', 'Bakes bread', '"Bakes bread; EIN 12-3456789"', 'staff_entry', false, null)$$,
  'CR020', null, 'a dashed EIN in a value is refused');
select lives_ok($$insert into ids select 'f1', grant_fact_add(pg_temp.id('W'), 'state', 'Based in Texas', '"TX"', 'staff_entry', false, null)$$,
  'a fact with no such number is added');
select throws_ok($$select grant_fact_confirm(pg_temp.id('f1'), 'Checked against EIN 12-3456789')$$, 'CR020', null, 'nor in a confirm note');
select throws_ok($$select grant_fact_reject(pg_temp.id('f1'), 'Wrong: EIN 12 3456789')$$, 'CR020', null, 'nor in a reject note');
reset role;
select throws_ok($$insert into grant_facts (client_id, workspace_id, claim, source, document_id, location, quote)
                   select f, pg_temp.id('W'), 'A number on the statement', 'document', pg_temp.id('U1'), 'page 1', 'Employer ID 12 3456789 on file' from fx$$,
  'CR020', null, 'an EIN in a quote is refused, whoever writes it');
select is((select count(*) from pg_trigger t where t.tgrelid = 'public.grant_facts'::regclass and t.tgname like 'reject_sensitive%' and not t.tgisinternal
             and t.tgfoid = 'private.grant_reject_sensitive()'::regprocedure),
  5::bigint, 'the five guards (claim, quote, value, confirm_note, reject_note) run the grant check');

with r as (insert into grant_ai_runs (client_id, workspace_id, document_id, outcome, withheld, cost_microcents)
            select f, pg_temp.id('W'), pg_temp.id('U1'), 'ok', 0, 5000 from fx returning id)
insert into ids select 'run', id from r;
set local role service_role;
select is(grant_facts_save_extracted(pg_temp.id('run'), $j$[
    {"field_key": null, "claim": "The bakery has 12 staff.", "value": null, "location": "page 1", "quote": "We employ 12 people", "extraction_confidence": 0.9},
    {"field_key": null, "claim": "The EIN is 12 3456789.", "value": null, "location": "page 1", "quote": "Our employer number", "extraction_confidence": 0.9},
    {"field_key": null, "claim": "The employer number is on file.", "value": null, "location": "page 2", "quote": "EIN 12-3456789", "extraction_confidence": 0.9},
    {"field_key": "activities", "claim": "It bakes bread.", "value": "Bakes bread, 12-3456789", "location": "page 2", "quote": "We bake bread daily", "extraction_confidence": 0.9}
  ]$j$::jsonb), 1, 'the extraction save keeps the one fact with no EIN and skips the three that hold one');
reset role;
select is((select row(facts, withheld)::text from grant_ai_runs where id = pg_temp.id('run')), row(1, 3)::text, 'the run counts the three as withheld');

select * from finish();
rollback;
