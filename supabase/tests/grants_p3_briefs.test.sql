begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_ai_rules.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(109);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 29 (spec §4.7, §10.2, §13.2; Review Focus 4; task-29-carries.md): the evidence-gone rule, the banned words in SQL, strategy
-- briefs, their claims and references, the label rules (private.grant_claim_valid) and the brief writers.
-- Fixtures (superuser; rolled back): agency A has AA (admin), AS (staff, assigned to the funding client FA and on its workspace W1), A2 (staff,
-- assigned to FA, on its second workspace W2 only) and AU (staff, assigned to nothing); agency B has BA (admin) and the funding client FB with
-- workspace WB; NP is signed in and in no agency (the nearest a partner comes). Grants, all public: b-pub (researched: profile P1, approved
-- by A), b-two (P2, approved), b-closed, b-old (A approved version 1, now superseded; version 2 is not approved), b-sim (live, with simulated
-- research approved), b-fix (test data, its own test research approved). W1 has an application at strategy_in_progress on each; W2 has an
-- INELIGIBLE one on b-pub and one at eligibility_review on b-two.

-- ---------------------------------------------------------------- the shared case tables

-- the evidence-gone rule; tests/unit/grants/evidence.test.ts runs evidenceGone over these same cases
select is(
  array(select c ->> 'name' from jsonb_array_elements($evidence_cases$[
    { "name": "a document fact whose document was disposed of", "document_id": 70, "quote": "[document disposed]", "gone": true },
    { "name": "a document fact with its quote", "document_id": 70, "quote": "We employ 12 people.", "gone": false },
    { "name": "no document, and the marker typed as the quote", "document_id": null, "quote": "[document disposed]", "gone": false },
    { "name": "no document and no quote", "document_id": null, "quote": null, "gone": false },
    { "name": "a document and no quote (an edit that kept the document)", "document_id": 70, "quote": null, "gone": false },
    { "name": "the marker with a space after it", "document_id": 70, "quote": "[document disposed] ", "gone": false },
    { "name": "the marker in capitals", "document_id": 70, "quote": "[Document Disposed]", "gone": false },
    { "name": "the marker inside a longer quote", "document_id": 70, "quote": "See [document disposed]", "gone": false }
  ]$evidence_cases$::jsonb) c
        where private.grant_fact_evidence_gone(jsonb_populate_record(null::public.grant_facts, c - 'name' - 'gone')) is distinct from (c ->> 'gone')::boolean),
  '{}'::text[], 'private.grant_fact_evidence_gone answers every shared case: a document and the marker, nothing else');

-- the banned words; tests/unit/grants/brief-sql-lists.test.ts runs bannedWords over these same cases
select is(
  array(select c ->> 'text' from jsonb_array_elements($banned_cases$[
    { "text": "We guarantee an award.", "banned": true },
    { "text": "Funding is Guaranteed for this project.", "banned": true },
    { "text": "This will win.", "banned": true },
    { "text": "this will win", "banned": true },
    { "text": "The project is likely to win support.", "banned": true },
    { "text": "Your chances are good.", "banned": true },
    { "text": "The chance of an award is high.", "banned": true },
    { "text": "The odds favor this applicant.", "banned": true },
    { "text": "an odds-on choice", "banned": true },
    { "text": "There is a high probability of approval.", "banned": true },
    { "text": "An 80% success rate", "banned": true },
    { "text": "An approval rate near 30%", "banned": true },
    { "text": "Approval needs a 25% match", "banned": true },
    { "text": "Read the winning application first.", "banned": true },
    { "text": "A successful proposal from 2024", "banned": true },
    { "text": "Past winners include three firms.", "banned": true },
    { "text": "NSF expects to fund about 20% of proposals.", "banned": true },
    { "text": "Roughly 15 percent of applicants are funded.", "banned": true },
    { "text": "The program's success rate is high.", "banned": true },
    { "text": "The funding rate fell in 2025.", "banned": true },
    { "text": "Its award rate is published each year.", "banned": true },
    { "text": "about 20% of proposals are funded", "banned": true },
    { "text": "a 15 percent success rate", "banned": true },
    { "text": "20 percent of applicants", "banned": true },
    { "text": "éodds", "banned": true },
    { "text": "The chancellor of the university signs the letter.", "banned": false },
    { "text": "Oddsfield County is in the service area.", "banned": false },
    { "text": "1odds and _odds", "banned": false },
    { "text": "The award records show 12 recipients in 2025.", "banned": false },
    { "text": "Cost share is 50% of the project.", "banned": false },
    { "text": "The funder requires a 20% match.", "banned": false },
    { "text": "Applicants must provide a 20% match.", "banned": false },
    { "text": "The program requires a 25% cost share from applicants.", "banned": false },
    { "text": "Applications are reviewed in two rounds.", "banned": false },
    { "text": "The indirect cost rate is 10%.", "banned": false },
    { "text": "15 percent\nof applicants", "banned": false },
    { "text": "Success depends on the narrative.", "banned": false },
    { "text": "50%\nof applicants report success", "banned": false },
    { "text": "50%\r success", "banned": false },
    { "text": "50%\u2028success", "banned": false },
    { "text": "success\u2029 at 50%", "banned": false },
    { "text": "", "banned": false }
  ]$banned_cases$::jsonb) c
        where private.grant_banned_words(c ->> 'text') is distinct from (c ->> 'banned')::boolean),
  '{}'::text[], 'private.grant_banned_words answers every shared case as bannedWords does');

-- ---------------------------------------------------------------- fixtures

insert into auth.users (id) values ('22222222-2222-2222-2222-222222222222'), ('55555555-5555-5555-5555-555555555555'),
  ('66666666-6666-6666-6666-666666666666'), ('88888888-8888-8888-8888-888888888888'), ('44444444-4444-4444-4444-444444444444'),
  ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-a'), ('agency-b');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-a', '22222222-2222-2222-2222-222222222222', 'admin'),
               ('agency-a', '55555555-5555-5555-5555-555555555555', 'staff'),
               ('agency-a', '66666666-6666-6666-6666-666666666666', 'staff'),
               ('agency-a', '88888888-8888-8888-8888-888888888888', 'staff'),
               ('agency-b', '44444444-4444-4444-4444-444444444444', 'admin')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key) select id, case name when 'agency-a' then 'FA' else 'FB' end, 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c
  join (values ('FA', '55555555-5555-5555-5555-555555555555'), ('FA', '88888888-8888-8888-8888-888888888888')) v (n, u) on v.n = c.name;
insert into companies (client_id, name)
  select id, v.k from clients c join (values ('FA', 'K1'), ('FA', 'K2'), ('FB', 'KB')) v (n, k) on v.n = c.name;
insert into grant_workspaces (client_id, company_id) select client_id, id from companies where name in ('K1', 'K2', 'KB');
insert into grant_workspace_staff (client_id, workspace_id, user_id)
  select w.client_id, w.id, v.u::uuid from grant_workspaces w join companies k on k.id = w.company_id
  join (values ('K1', '55555555-5555-5555-5555-555555555555'), ('K2', '88888888-8888-8888-8888-888888888888')) v (k, u) on v.k = k.name;

insert into grant_opportunities (source_key, source_id, data_origin, retrieved_from, title, official_url, source_status, content_hash)
  select 'grants_gov', v.s, 'live', 'https://api.grants.gov', v.t, 'https://grants.gov/search-results-detail/' || v.s, v.st, 'h-' || v.s
  from (values ('b-pub', 'A public grant', 'posted'), ('b-two', 'A second grant', 'posted'), ('b-closed', 'A closed grant', 'closed'),
               ('b-old', 'A grant with older research', 'posted'), ('b-sim', 'A grant with simulated research', 'posted')) v (s, t, st);
select set_config('app.grants_seed', 'on', true);
insert into grant_opportunities (source_key, source_id, data_origin, retrieved_from, title, official_url, source_status, content_hash)
  values ('grants_gov', 'b-fix', 'fixture', 'tests', 'A test grant', 'https://grants.gov/search-results-detail/b-fix', 'posted', 'h-b-fix');
select set_config('app.grants_seed', '', true);
insert into grant_applications (client_id, workspace_id, opportunity_id, stage, eligibility_decision)
  select w.client_id, w.id, o.id, v.stage, v.decision
  from (values ('K1', 'b-pub', 'strategy_in_progress', 'needs_verification'), ('K1', 'b-two', 'strategy_in_progress', 'needs_verification'),
               ('K1', 'b-closed', 'strategy_in_progress', 'needs_verification'), ('K1', 'b-old', 'strategy_in_progress', 'needs_verification'),
               ('K1', 'b-sim', 'strategy_in_progress', 'needs_verification'), ('K1', 'b-fix', 'strategy_in_progress', 'needs_verification'),
               ('K2', 'b-pub', 'strategy_in_progress', 'ineligible'), ('K2', 'b-two', 'eligibility_review', 'needs_verification')) v (k, g, stage, decision)
  join companies k on k.name = v.k join grant_workspaces w on w.company_id = k.id join grant_opportunities o on o.source_id = v.g;

-- b-pub's documents: the NOFO in an older and a newer version, a page that allows 5 quoted words, a page that states an award amount, and
-- a page only research no one approved read (the superseded version 1)
insert into grant_knowledge_items (scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, max_quote_words, evidence_label,
                                   data_origin, retrieved_from)
  select 'program', o.id, v.doc, v.title, v.url, 'public_domain_us_gov', '17 U.S.C. 105', v.words, 'verified', 'live', 'https://grants.gov'
  from (values ('nofo', 'B NOFO', 'https://grants.gov/b-pub/nofo', null), ('guidance_page', 'B limited page', 'https://grants.gov/b-pub/guide', 5),
               ('guidance_page', 'B unread page', 'https://grants.gov/b-pub/unread', null),
               ('guidance_page', 'B awards page', 'https://grants.gov/b-pub/awards', null)) v (doc, title, url, words)
  cross join grant_opportunities o where o.source_id = 'b-pub';
insert into grant_knowledge_versions (item_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  select i.id, encode(sha256(convert_to(i.title || v.n, 'UTF8')), 'hex'), 'read', true, '{0}', 'https://grants.gov', 'live'
  from grant_knowledge_items i join (values ('B NOFO', 'old'), ('B NOFO', 'new'), ('B limited page', 'one'), ('B unread page', 'one'),
                                           ('B awards page', 'one')) v (t, n) on v.t = i.title;
insert into grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, v.item_id, 1, 'Program rules', 0, char_length(t.body), encode(sha256(convert_to(t.body, 'UTF8')), 'hex'), t.body
  from grant_knowledge_versions v join grant_knowledge_items i on i.id = v.item_id
  join (values ('B NOFO', 'old', 'Applications are scored on the project narrative and the team. Only small businesses located in the United States may apply.'),
               ('B NOFO', 'new', 'Only small businesses located in the United States may apply. Applications are scored on the project narrative and the budget.'),
               ('B limited page', 'one', 'Applicants should read every part of this guidance page before they start.'),
               ('B unread page', 'one', 'This page was never read by any research on this grant.'),
               ('B awards page', 'one', 'Awards of up to $50,000 are made to each small business selected for funding.')) t (title, n, body)
    on t.title = i.title and v.text_hash = encode(sha256(convert_to(i.title || t.n, 'UTF8')), 'hex');

create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
create function pg_temp.as_service() returns void language sql as $$ select set_config('request.jwt.claims', '{"role": "service_role"}', true) $$;
-- security definer: these look up rows the caller may not read
create function pg_temp.agency(p_name text) returns bigint language sql security definer as $$ select id from public.agencies where name = p_name $$;
create function pg_temp.ws(p_company text) returns bigint language sql security definer as $$
  select w.id from public.grant_workspaces w join public.companies k on k.id = w.company_id where k.name = p_company $$;
create function pg_temp.grant_id(p_source_id text) returns bigint language sql security definer as $$
  select id from public.grant_opportunities where source_id = p_source_id $$;
create function pg_temp.app(p_company text, p_grant text) returns bigint language sql security definer as $$
  select a.id from public.grant_applications a where a.workspace_id = pg_temp.ws(p_company) and a.opportunity_id = pg_temp.grant_id(p_grant) $$;
create function pg_temp.section(p_title text, p_n text) returns bigint language sql security definer as $$
  select s.id from public.grant_knowledge_sections s join public.grant_knowledge_items i on i.id = s.item_id join public.grant_knowledge_versions v on v.id = s.version_id
  where i.title = p_title and v.text_hash = encode(sha256(convert_to(i.title || p_n, 'UTF8')), 'hex') $$;
create function pg_temp.version(p_title text, p_n text) returns bigint language sql security definer as $$
  select v.id from public.grant_knowledge_versions v join public.grant_knowledge_items i on i.id = v.item_id
  where i.title = p_title and v.text_hash = encode(sha256(convert_to(i.title || p_n, 'UTF8')), 'hex') $$;
create function pg_temp.award(p_n int) returns bigint language sql security definer as $$
  select id from public.grant_awards where source_id = 'b-aw-' || p_n $$;
create function pg_temp.profile(p_grant text, p_version int) returns bigint language sql security definer as $$
  select f.id from public.grant_funder_profiles f where f.opportunity_id = pg_temp.grant_id(p_grant) and f.version = p_version $$;
create function pg_temp.item(p_position int) returns bigint language sql security definer as $$
  select id from public.grant_profile_items where profile_id = pg_temp.profile('b-pub', 2) and position = p_position $$;
create function pg_temp.fact(p_claim text) returns bigint language sql security definer as $$ select id from public.grant_facts where claim = p_claim $$;
create function pg_temp.req(p_text text) returns bigint language sql security definer as $$ select id from public.grant_requirements where requirement_text = p_text $$;
create function pg_temp.brief(p_company text, p_grant text) returns bigint language sql security definer as $$
  select max(id) from public.grant_strategy_briefs where application_id = pg_temp.app(p_company, p_grant) $$;
create function pg_temp.claim(p_text text) returns bigint language sql security definer as $$ select id from public.grant_brief_claims where text = p_text $$;

-- the research: b-pub's version 2 (P1) read the NOFO's new version and the limited page; agency A approved it and removed one statement
insert into grant_awards (source_id, official_url, content_hash, retrieved_from, data_origin)
  select 'b-aw-' || g, 'https://www.usaspending.gov/award/b-aw-' || g, 'x', 'https://api.usaspending.gov', 'live' from generate_series(1, 4) g;
-- Task 42c (Gate 3C M-1): the first three are b-pub's linked set, which a code pattern cites whole
insert into grant_award_links (award_id, opportunity_id, match_level)
  select a.id, o.id, 'program' from grant_awards a, grant_opportunities o where a.source_id in ('b-aw-1', 'b-aw-2', 'b-aw-3') and o.source_id = 'b-pub';
select set_config('app.grants_seed', 'on', true);
insert into grant_funder_profiles (opportunity_id, version, status, inputs_hash, source_version_ids, data_origin)
  select pg_temp.grant_id(v.g), v.n, v.status, repeat(v.h, 64), v.versions, v.origin
  from (values ('b-pub', 1, 'superseded', 'a', array[pg_temp.version('B unread page', 'one')], 'live'),
               ('b-pub', 2, 'ready', 'c', array[pg_temp.version('B NOFO', 'new'), pg_temp.version('B limited page', 'one'),
                                                 pg_temp.version('B awards page', 'one')], 'live'),
               ('b-two', 1, 'ready', 'd', '{}', 'live'), ('b-old', 1, 'superseded', 'e', '{}', 'live'), ('b-old', 2, 'ready', 'f', '{}', 'live'),
               ('b-sim', 1, 'ready', '1', '{}', 'simulated'), ('b-fix', 1, 'ready', '2', '{}', 'fixture')) v (g, n, status, h, versions, origin);
select set_config('app.grants_seed', '', true);
insert into grant_profile_items (profile_id, position, origin, part, claim_type, text, section_id, quote, char_start, char_end, page, award_ids, n, value,
                                 builds_on, confidence, owner_agency_id)
  select pg_temp.profile('b-pub', 2), v.pos, v.origin, v.part, v.ct, v.text, v.sid, v.quote, 0, char_length(v.quote), 1, coalesce(v.awards, '{}'), v.n,
         v.value, '{}', v.conf, v.owner
  from (values
    (0, 'extract', 'eligibility', 'official_requirement', 'Only small businesses in the United States may apply.', pg_temp.section('B NOFO', 'new'),
     'Only small businesses located in the United States may apply.', null::bigint[], null::int, null::jsonb, null, null::bigint),
    -- carried forward from version 1 on the same-hash path: it still cites the NOFO's older version (T22 M-1, task-29-carries.md note 2)
    (1, 'extract', 'criterion', 'official_requirement', 'The narrative and the team are scored.', pg_temp.section('B NOFO', 'old'),
     'Applications are scored on the project narrative and the team.', null, null, null, null, null),
    (2, 'code', 'historical_award', 'historical_pattern', 'In the award records retrieved, 2 of 3 went to small businesses.', null, null,
     array[pg_temp.award(1), pg_temp.award(2), pg_temp.award(3)], 2,
     jsonb_build_object('pattern_kind', 'recipient_class_share', 'query', '{}'::jsonb, 'm', 3, 'n', 2, 'numbers', '{"share": 0.67}'::jsonb, 'capped', false),
     null, null),
    (4, 'extract', 'mission', 'official_requirement', 'Small businesses in the United States.', pg_temp.section('B NOFO', 'new'),
     'Only small businesses located in the United States may apply.', null, null, null, null, null)
  ) v (pos, origin, part, ct, text, sid, quote, awards, n, value, conf, owner);
-- b-two's research holds one statement of its own, and so does b-pub's superseded version 1
insert into grant_profile_items (profile_id, position, origin, part, claim_type, text)
  values (pg_temp.profile('b-two', 1), 0, 'code', 'criterion', 'missing_evidence', 'This funder publishes no scoring criteria in the documents read.'),
         (pg_temp.profile('b-pub', 1), 0, 'code', 'criterion', 'missing_evidence', 'An older version found no scoring criteria.');
-- the analysis: 3 and agency B's own 5 build on the requirement (0), 6 on the analysis (3)
insert into grant_profile_items (profile_id, position, origin, part, claim_type, text, builds_on, confidence, owner_agency_id)
  values (pg_temp.profile('b-pub', 2), 3, 'infer', 'priority', 'reasonable_analysis', 'The funder may value firms that are small.', array[pg_temp.item(0)], 'medium', null),
         (pg_temp.profile('b-pub', 2), 5, 'staff', 'priority', 'reasonable_analysis', 'Agency B reads the funder as open to everyone.', array[pg_temp.item(0)], 'low',
          pg_temp.agency('agency-b'));
insert into grant_profile_items (profile_id, position, origin, part, claim_type, text, builds_on, confidence)
  values (pg_temp.profile('b-pub', 2), 6, 'infer', 'priority', 'reasonable_analysis', 'That may also favour new firms.', array[pg_temp.item(3)], 'low');
insert into grant_profile_reviews (owner_agency_id, profile_id, inputs_hash, removed_item_ids, licence_checked, reviewed_at, approved_at)
  select pg_temp.agency('agency-a'), f.id, f.inputs_hash, case when f.id = pg_temp.profile('b-pub', 2) then array[pg_temp.item(4)] else '{}' end, true, now(), now()
  from grant_funder_profiles f where f.status = 'ready' and f.id <> pg_temp.profile('b-old', 2) or f.id = pg_temp.profile('b-old', 1);

-- b-pub's rules: one from the official record (approved), agency A's pending rule, A's rule approved for an older version, and B's own
insert into grant_requirements (opportunity_id, owner_agency_id, kind, requirement_text, citation_url, citation_section, origin, review_state,
                                derived_from_hash, approved_hash)
  select pg_temp.grant_id('b-pub'), v.owner, 'applicant_type', v.t, 'https://grants.gov/b-pub', v.sec, v.origin, v.state, v.derived, v.approved
  from (values (null::bigint, 'Small businesses may apply', null, 'source_field', 'approved', 'h-b-pub', null),
               (pg_temp.agency('agency-a'), 'A pending rule', 'Section 3', 'staff', 'pending', null, null),
               (pg_temp.agency('agency-a'), 'A rule approved for an older version', 'Section 3', 'staff', 'approved', null, 'h-before'),
               (pg_temp.agency('agency-b'), 'Agency B''s rule', 'Section 3', 'staff', 'approved', null, 'h-b-pub')) v (owner, t, sec, origin, state, derived, approved);

-- W1's facts: usable, unconfirmed, evidence gone (its document disposed of), past its last day, rejected, and one an edit replaced; and one of W2.
-- Task 42d (Minor 8, ruling T42b-b): the gone fact is the older of the two confirmed state facts, so the usable one is its key's newest, the one
-- fact of the key a verified fact may cite (a newer fact that lost its document would leave the key unknown)
insert into vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select w.client_id, w.company_id, 'grant_evidence', 'filing-1.pdf', 'application/pdf', 10, 'stored', 'staff', w.client_id || '/' || gen_random_uuid()
  from grant_workspaces w where w.id = pg_temp.ws('K1');
insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind)
  select d.client_id, d.company_id, pg_temp.ws('K1'), d.id, 'other' from vault_documents d where d.file_name = 'filing-1.pdf';
-- since disposed of, as the marker the gone fact carries says (a disposed document no longer holds up its client's delete, GR003)
select set_config('app.grant_disposing', 'on', true);
update vault_documents set status = 'disposed', disposed_at = now() where file_name = 'filing-1.pdf';
select set_config('app.grant_disposing', '', true);
insert into grant_facts (client_id, workspace_id, field_key, claim, value, source, document_id, location, quote, state, confirmed_by, confirmed_at,
                         confirm_note, rejected_by, rejected_at, valid_until, created_at)
  select w.client_id, w.id, 'state', v.claim, '"TX"', v.src, case when v.src = 'document' then (select id from vault_documents where file_name = 'filing-1.pdf') end,
         case when v.src = 'document' then 'page 1' end, case when v.src = 'document' then '[document disposed]' end, v.state,
         case when v.state <> 'unconfirmed' then '55555555-5555-5555-5555-555555555555'::uuid end, case when v.state <> 'unconfirmed' then now() end,
         case when v.state <> 'unconfirmed' then 'Seen on the filing' end,
         case when v.state = 'rejected' then '55555555-5555-5555-5555-555555555555'::uuid end, case when v.state = 'rejected' then now() end, v.until,
         now() - case when v.claim = 'Gone fact' then interval '1 day' else interval '0' end
  from (values ('K1', 'Usable fact', 'staff_entry', 'confirmed', null::date), ('K1', 'Unconfirmed fact', 'staff_entry', 'unconfirmed', null),
               ('K1', 'Gone fact', 'document', 'confirmed', null), ('K1', 'Lapsed fact', 'staff_entry', 'confirmed', '2020-01-01'),
               ('K1', 'Rejected fact', 'staff_entry', 'rejected', null), ('K1', 'Replaced fact', 'staff_entry', 'confirmed', null),
               ('K2', 'W2 fact', 'staff_entry', 'confirmed', null)) v (k, claim, src, state, until)
  join grant_workspaces w on w.id = pg_temp.ws(v.k);
insert into grant_facts (client_id, workspace_id, field_key, claim, value, source, supersedes_id)
  select client_id, workspace_id, 'state', 'The edit', '"OK"', 'staff_entry', id from grant_facts where claim = 'Replaced fact';
-- a check of W1's application on b-pub with one unknown finding
insert into grant_eligibility_checks (client_id, workspace_id, application_id, opportunity_id, decision, opportunity_status, opportunity_hash,
                                      engine_version, trigger, checked_at)
  select client_id, workspace_id, id, opportunity_id, 'needs_verification', 'open', 'h-b-pub', 'grants-eligibility-1', 'manual', now()
  from grant_applications where id = pg_temp.app('K1', 'b-pub');
update grant_applications a set latest_check_id = c.id from grant_eligibility_checks c where c.application_id = a.id;
insert into grant_eligibility_findings (workspace_id, check_id, kind, outcome, severity, requirement_text, citation_url, explanation)
  select workspace_id, id, 'review', 'unknown', 'hard', 'A review', 'https://grants.gov/b-pub', 'Not reviewed yet' from grant_eligibility_checks;

-- ---------------------------------------------------------------- grant_brief_request

-- final review I-1 (b): the facts above queued re-checks, which the worker has run by now (no brief is asked for while one waits, GR058)
update grant_jobs set status = 'done' where kind = 'recheck';
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok($$select grant_brief_request(pg_temp.app('K1', 'b-pub'))$$, 'the assigned staff member asks for a brief');
reset role;
select is(
  (select array[b.status, b.version::text, (b.profile_id = pg_temp.profile('b-pub', 2))::text, b.profile_inputs_hash, b.opportunity_hash, b.test_data::text,
                b.requested_by::text, (b.eligibility_check_id is not null)::text, b.inputs_hash]
   from grant_strategy_briefs b where b.application_id = pg_temp.app('K1', 'b-pub')),
  array['building', '1', 'true', repeat('c', 64), 'h-b-pub', 'false', '55555555-5555-5555-5555-555555555555', 'true', null],
  'the brief is building, version 1, on the approved research, with the grant''s version, the requester and the latest check');
select is(
  (select array_agg(j.kind || ' ' || j.payload::text || ' ' || j.dedupe_key) from grant_jobs j where j.kind = 'build_brief'),
  array['build_brief {"call": 0, "brief_id": ' || pg_temp.brief('K1', 'b-pub') || '} brief:' || pg_temp.brief('K1', 'b-pub') || ':0'],
  'one build_brief job is queued for its first call');
select is((select count(*)::int from audit_log where action = 'grant_brief.request' and object_id = pg_temp.brief('K1', 'b-pub')::text), 1,
  'the request is in the audit log');
set local role authenticated;
select is(grant_brief_request(pg_temp.app('K1', 'b-pub')), pg_temp.brief('K1', 'b-pub'), 'asking again while it builds returns the same brief');
select throws_ok($$select grant_brief_request(pg_temp.app('K1', 'b-closed'))$$, 'GR006', null, 'a Closed grant: GR006');
select throws_ok($$select grant_brief_request(pg_temp.app('K1', 'b-old'))$$, 'GR050', null,
  'research approved only in an older version: GR050 (task-29-carries.md note 6; fix round 1, ruling T29-a (b))');
select throws_ok($$select grant_brief_request(pg_temp.app('K1', 'b-sim'))$$, 'GR051', null,
  'a live grant whose approved research is test data: GR051 (note 5; fix round 1, M-3)');
select lives_ok($$select grant_brief_request(pg_temp.app('K1', 'b-fix'))$$, 'a test grant builds from its own test research');
select throws_ok($$select grant_brief_request(pg_temp.app('K2', 'b-two'))$$, '42501', null, 'staff not on the workspace cannot ask');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$select grant_brief_request(pg_temp.app('K1', 'b-pub'))$$, '42501', null, 'staff assigned to nothing cannot ask');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select grant_brief_request(pg_temp.app('K2', 'b-pub'))$$, 'GR034', null, 'an INELIGIBLE customer: GR034');
select throws_ok($$select grant_brief_request(pg_temp.app('K2', 'b-two'))$$, '22023', null, 'an application not at strategy_in_progress is refused');
reset role;
select is((select test_data from grant_strategy_briefs where id = pg_temp.brief('K1', 'b-fix')), true, 'the test grant''s brief is marked test data');

-- ---------------------------------------------------------------- grant_claim_valid (I6)

-- a claim of the b-pub brief, as agency A checks it, and one reference
create function pg_temp.cv(p_type text, p_origin text, p_refs jsonb, p_extra jsonb default '{}') returns text language sql security definer as $$
  select private.grant_claim_valid(jsonb_build_object('brief_id', pg_temp.brief('K1', 'b-pub'), 'claim_type', p_type, 'origin', p_origin) || p_extra,
                                   p_refs, pg_temp.agency('agency-a')) $$;
create function pg_temp.r(p_kind text, p_id bigint, p_quote text default null) returns jsonb language sql as $$
  select jsonb_build_object('kind', p_kind, case p_kind when 'claim' then 'ref_claim_id' else p_kind || '_id' end, p_id, 'quote', p_quote) $$;
create function pg_temp.awards(variadic p_n int[]) returns jsonb language sql as $$
  select jsonb_agg(pg_temp.r('award', pg_temp.award(n))) from unnest(p_n) n $$;

select is(
  array[pg_temp.cv('verified_fact', 'model', jsonb_build_array(pg_temp.r('fact', pg_temp.fact('Usable fact')))),
        pg_temp.cv('verified_fact', 'code', jsonb_build_array(pg_temp.r('finding', (select id from grant_eligibility_findings)))),
        pg_temp.cv('verified_fact', 'code', pg_temp.awards(1)),
        pg_temp.cv('official_requirement', 'model', jsonb_build_array(pg_temp.r('section', pg_temp.section('B NOFO', 'new'), 'Only small businesses located in the United States'))),
        pg_temp.cv('official_requirement', 'code', jsonb_build_array(pg_temp.r('requirement', pg_temp.req('Small businesses may apply')))),
        pg_temp.cv('official_requirement', 'model', jsonb_build_array(pg_temp.r('profile_item', pg_temp.item(0)))),
        pg_temp.cv('official_requirement', 'model', jsonb_build_array(pg_temp.r('section', pg_temp.section('B limited page', 'one'), 'Applicants should read every part'))),
        -- Task 42c (Gate 3C M-1, M-2): over the grant's whole linked set, with the value SQL computes over it
        pg_temp.cv('historical_pattern', 'code', pg_temp.awards(1, 2, 3), jsonb_build_object('computed', private.grant_pattern_value(
          public.grant_award_pattern_numbers(pg_temp.grant_id('b-pub')), 'awards_per_fiscal_year', '{}'))),
        pg_temp.cv('historical_pattern', 'code', jsonb_build_array(pg_temp.r('profile_item', pg_temp.item(2))),
                   '{"computed": {"m": 3, "n": 2, "numbers": {"share": 0.67}}}'),
        pg_temp.cv('reasonable_analysis', 'model', jsonb_build_array(pg_temp.r('profile_item', pg_temp.item(0)))),
        pg_temp.cv('missing_evidence', 'code', jsonb_build_array(pg_temp.r('fact', pg_temp.fact('Gone fact'))), '{"needed_doc_kind": "registration"}'),
        pg_temp.cv('missing_evidence', 'code', jsonb_build_array(pg_temp.r('finding', (select id from grant_eligibility_findings))), '{"needed_fact_key": "employees"}'),
        pg_temp.cv('missing_evidence', 'model', jsonb_build_array(pg_temp.r('section', pg_temp.section('B NOFO', 'new'))), '{"needed_other": "A letter from the bank"}')],
  array[null, null, null, null, null, null, null, null, null, null, null, null, null]::text[],
  'claims that fit their labels: a usable fact, a finding or an award; a section quote, an approved rule or official statement; a pattern by code over the grant''s linked awards with SQL''s value, or copying the research''s; analysis on a requirement; code''s fact- and finding-cited missing evidence, and a model''s on a section');
select is(pg_temp.cv('verified_fact', 'model', jsonb_build_array(pg_temp.r('profile_item', pg_temp.item(0)))), 'no_fact_finding_or_award',
  'a verified fact citing no fact, finding or award fails');
select is(pg_temp.cv('verified_fact', 'model', jsonb_build_array(pg_temp.r('fact', pg_temp.fact('Unconfirmed fact')))), 'fact_not_usable',
  'a verified fact citing an unconfirmed fact fails');
select is(pg_temp.cv('verified_fact', 'model', jsonb_build_array(pg_temp.r('fact', pg_temp.fact('Gone fact')))), 'fact_not_usable',
  'a verified fact citing a fact whose evidence is gone fails');
select is(
  array[pg_temp.cv('verified_fact', 'model', jsonb_build_array(pg_temp.r('fact', pg_temp.fact('Lapsed fact')))),
        pg_temp.cv('verified_fact', 'model', jsonb_build_array(pg_temp.r('fact', pg_temp.fact('Rejected fact')))),
        pg_temp.cv('verified_fact', 'model', jsonb_build_array(pg_temp.r('fact', pg_temp.fact('Replaced fact')))),
        pg_temp.cv('verified_fact', 'model', jsonb_build_array(pg_temp.r('fact', pg_temp.fact('Usable fact')), pg_temp.r('fact', pg_temp.fact('Unconfirmed fact'))))],
  array['fact_not_usable', 'fact_not_usable', 'fact_not_usable', 'fact_not_usable'],
  'nor one past its last day, rejected or replaced by an edit, nor a usable fact beside an unconfirmed one');
select is(pg_temp.cv('verified_fact', 'model', jsonb_build_array(pg_temp.r('fact', pg_temp.fact('W2 fact')))), 'fact_not_found',
  'a fact of another workspace is not found');
select is(
  pg_temp.cv('official_requirement', 'model', jsonb_build_array(pg_temp.r('section', pg_temp.section('B NOFO', 'new')),
                                                                 pg_temp.r('requirement', pg_temp.req('Small businesses may apply')) - 'requirement_id' || '{"requirement_id": null}',
                                                                 pg_temp.r('profile_item', pg_temp.item(3)))),
  'requirement_not_approved', 'a reference with no target fails');
select is(pg_temp.cv('official_requirement', 'model', jsonb_build_array(pg_temp.r('section', pg_temp.section('B NOFO', 'new')), pg_temp.r('profile_item', pg_temp.item(3)))),
  'no_official_source', 'an official requirement with no section quote, approved rule or official statement fails');
select is(
  array[pg_temp.cv('official_requirement', 'staff', jsonb_build_array(pg_temp.r('requirement', pg_temp.req('A pending rule')))),
        pg_temp.cv('official_requirement', 'staff', jsonb_build_array(pg_temp.r('requirement', pg_temp.req('A rule approved for an older version')))),
        pg_temp.cv('official_requirement', 'staff', jsonb_build_array(pg_temp.r('requirement', pg_temp.req('Agency B''s rule'))))],
  array['requirement_not_approved', 'requirement_not_approved', 'requirement_not_approved'],
  'a pending rule, one approved for an older version of the grant, and another agency''s rule are not approved requirements');
select is(pg_temp.cv('official_requirement', 'model', jsonb_build_array(pg_temp.r('section', pg_temp.section('B limited page', 'one'), 'Applicants should read every part of'))),
  'section_quote_licence', 'a quote longer than its document allows fails');
-- fix round 1 (I-1): a section quote is held to its section as grant_profile_item_add holds a staff statement's
select is(
  array[pg_temp.cv('official_requirement', 'staff', jsonb_build_array(pg_temp.r('section', pg_temp.section('B NOFO', 'new'), 'Only small businesses located'))),
        pg_temp.cv('official_requirement', 'staff', jsonb_build_array(pg_temp.r('section', pg_temp.section('B NOFO', 'new'),
                                                                      'Only large businesses located in the United States may apply'))),
        pg_temp.cv('official_requirement', 'staff', jsonb_build_array(pg_temp.r('section', pg_temp.section('B awards page', 'one'),
                                                                      'Awards of up to $50,000 are made to each small business')),
                   '{"text": "Awards of up to $500,000 are made to each small business."}'),
        pg_temp.cv('official_requirement', 'staff', jsonb_build_array(pg_temp.r('section', pg_temp.section('B awards page', 'one'),
                                                                      'Awards of up to $50,000 are made to each small business')),
                   '{"text": "Each small business may receive up to $50,000."}')],
  array['section_quote_short', 'section_quote_not_found', 'claim_numbers', null],
  'fix round 1 (I-1): a quote under 30 characters, one not in its section, or one that does not write the claim''s numbers ("$500,000" against "$50,000") fails; one that does stands');
select is(
  array[pg_temp.cv('official_requirement', 'model', jsonb_build_array(pg_temp.r('profile_item', pg_temp.item(1)))),
        pg_temp.cv('official_requirement', 'model', jsonb_build_array(pg_temp.r('section', pg_temp.section('B NOFO', 'old'), 'Applications are scored'))),
        pg_temp.cv('official_requirement', 'model', jsonb_build_array(pg_temp.r('section', pg_temp.section('B unread page', 'one'), 'This page was never read')))],
  array[null, 'section_not_in_research', 'section_not_in_research'],
  'carry 2: a carried-forward statement citing an older version stands; a section of a version no approved research read does not (here only the superseded version read it)');
select is(
  array[pg_temp.cv('historical_pattern', 'code', pg_temp.awards(1, 2), '{"computed": {"m": 2, "n": 1}}'),
        pg_temp.cv('historical_pattern', 'code', pg_temp.awards(1, 1, 2), '{"computed": {"m": 3, "n": 1}}'),
        pg_temp.cv('historical_pattern', 'code', pg_temp.awards(1, 1, 2, 3), '{"computed": {"m": 4, "n": 1}}'),
        pg_temp.cv('historical_pattern', 'code', pg_temp.awards(1, 2, 3), '{"computed": {"m": 4, "n": 1}}'),
        pg_temp.cv('historical_pattern', 'code', jsonb_build_array(pg_temp.r('profile_item', pg_temp.item(2))), '{"computed": {"m": 3, "n": 1, "numbers": {"share": 0.67}}}'),
        pg_temp.cv('historical_pattern', 'code', pg_temp.awards(1, 2, 3), '{"computed": {"n": 1}}')],
  array['pattern_sources', 'pattern_sources', 'pattern_sources', 'pattern_sources', 'pattern_sources', 'pattern_sources'],
  'a pattern over 2 awards, over repeated ids, whose m differs from its awards, or whose numbers differ from the research''s, fails');
select is(
  array[pg_temp.cv('historical_pattern', 'model', pg_temp.awards(1, 2, 3), '{"computed": {"m": 3, "n": 2}}'),
        pg_temp.cv('historical_pattern', 'code', pg_temp.awards(1, 2, 3))],
  array['pattern_not_by_code', 'pattern_not_computed'], 'a pattern the model wrote, or one with nothing computed, fails');
select is(
  array[pg_temp.cv('reasonable_analysis', 'model', jsonb_build_array(pg_temp.r('profile_item', pg_temp.item(3)))),
        pg_temp.cv('reasonable_analysis', 'model', jsonb_build_array(pg_temp.r('profile_item', pg_temp.item(6)), pg_temp.r('fact', pg_temp.fact('Usable fact'))))],
  array['analysis_basis', 'analysis_basis'], 'analysis citing only analysis (a fact is not a basis for it) fails');
select is(
  array[pg_temp.cv('missing_evidence', 'code', '[]', '{"needed_doc_kind": "registration"}'),
        pg_temp.cv('missing_evidence', 'code', jsonb_build_array(pg_temp.r('requirement', pg_temp.req('Small businesses may apply'))),
                   '{"needed_fact_key": "employees", "needed_doc_kind": "registration"}'),
        pg_temp.cv('missing_evidence', 'code', jsonb_build_array(pg_temp.r('requirement', pg_temp.req('Small businesses may apply')))),
        pg_temp.cv('missing_evidence', 'model', jsonb_build_array(pg_temp.r('fact', pg_temp.fact('Unconfirmed fact'))), '{"needed_fact_key": "employees"}')],
  array['missing_cause', 'missing_names_one', 'missing_names_one', 'missing_cause'],
  'missing evidence that cites nothing, names two needs or none, or (from the model) cites only a fact, fails');
select is(
  array[pg_temp.cv('official_requirement', 'model', jsonb_build_array(pg_temp.r('profile_item', pg_temp.item(4)))),
        pg_temp.cv('reasonable_analysis', 'model', jsonb_build_array(pg_temp.r('profile_item', pg_temp.item(5)))),
        pg_temp.cv('missing_evidence', 'code', jsonb_build_array(pg_temp.r('profile_item', (select id from grant_profile_items where profile_id = pg_temp.profile('b-two', 1)))),
                   '{"needed_other": "Scoring criteria"}'),
        pg_temp.cv('missing_evidence', 'code', jsonb_build_array(pg_temp.r('profile_item', (select id from grant_profile_items where profile_id = pg_temp.profile('b-pub', 1)))),
                   '{"needed_other": "Scoring criteria"}')],
  array['profile_item_not_approved', 'profile_item_not_approved', 'profile_item_not_approved', 'profile_item_not_approved'],
  'a statement the agency removed, another agency''s own, one of another grant''s research, or one of a version no one approved, fails');
select is(pg_temp.cv('fact_check', 'model', '[]'), 'unknown_label', 'an unknown label fails');

-- ---------------------------------------------------------------- the worker: reuse, drafts and the save

set local role service_role;
select pg_temp.as_service();
select is(grant_brief_reuse(pg_temp.brief('K1', 'b-pub'), repeat('9', 64)), null::bigint, 'no earlier brief with these inputs: nothing to reuse');
select lives_ok($$select grant_brief_draft_put(pg_temp.brief('K1', 'b-pub'), 1, '[{"key": "m1", "text": "kept"}]', 2)$$, 'call 1''s kept claims are stored');
select lives_ok($$select grant_brief_draft_put(pg_temp.brief('K1', 'b-pub'), 1, '[]', 9)$$, 'a second put for call 1 is taken without error');
select throws_ok($$select grant_brief_draft_put(pg_temp.brief('K1', 'b-pub'), 4, '[]', 0)$$, '22023', null, 'there is no call 4');
reset role;
select is((select draft_claims::text from grant_strategy_briefs where id = pg_temp.brief('K1', 'b-pub')),
  '{"1": {"claims": [{"key": "m1", "text": "kept"}], "dropped": 2}}', 'the second put for the same call changed nothing');
select is((select inputs_hash from grant_strategy_briefs where id = pg_temp.brief('K1', 'b-pub')), repeat('9', 64), 'the building brief takes the inputs hash');

-- the save: one claim per section that has one, the rest each with its reason
create function pg_temp.save_p(p_claims jsonb) returns jsonb language sql as $$
  select jsonb_build_object('claims', p_claims, 'dropped', 2, 'recommendation_proposed', 'investigate', 'recommendation_cap', 'investigate',
    'prompt_version', 'brief-1', 'schema_version', 's1', 'facts_used', jsonb_build_array(jsonb_build_object('id', pg_temp.fact('Usable fact'), 'state', 'confirmed')),
    'awards_used', '[]'::jsonb, 'missing_keys', '["employees"]'::jsonb, 'professional_points', '["federal_award"]'::jsonb,
    'section_notes', (select jsonb_object_agg(s, case when s = 'weaknesses' then 'all_claims_dropped' else 'no_supported_claims' end)
                      from unnest(array['mission_fit', 'strengths', 'weaknesses', 'positioning', 'risks', 'recommendation']) s))
$$;
create function pg_temp.claims_ok() returns jsonb language sql security definer as $$
  select jsonb_build_array(
    jsonb_build_object('key', 'e1', 'section', 'eligibility', 'claim_type', 'verified_fact', 'origin', 'code', 'text', 'The customer is based in Texas.',
      'refs', jsonb_build_array(jsonb_build_object('kind', 'fact', 'id', pg_temp.fact('Usable fact')),
                                jsonb_build_object('kind', 'requirement', 'id', pg_temp.req('Small businesses may apply')))),
    jsonb_build_object('key', 'c1', 'section', 'criteria', 'claim_type', 'official_requirement', 'origin', 'code', 'text', 'Only small businesses may apply.',
      'refs', jsonb_build_array(jsonb_build_object('kind', 'section', 'id', pg_temp.section('B NOFO', 'new'),
                                                   'quote', 'Only small businesses located in the United States', 'char_start', 0, 'char_end', 50))),
    jsonb_build_object('key', 'c2', 'section', 'criteria', 'claim_type', 'reasonable_analysis', 'origin', 'model', 'confidence', 'medium',
      'text', 'The narrative should open with the customer''s location.', 'refs', jsonb_build_array(jsonb_build_object('kind', 'claim', 'id', 'c1'))),
    jsonb_build_object('key', 'c3', 'section', 'criteria', 'claim_type', 'reasonable_analysis', 'origin', 'model', 'confidence', 'low',
      'text', 'The opening page should name the state.', 'refs', jsonb_build_array(jsonb_build_object('kind', 'claim', 'id', 'c2'),
                                                                                    jsonb_build_object('kind', 'profile_item', 'id', pg_temp.item(0)))),
    jsonb_build_object('key', 'p1', 'section', 'comparable_awards', 'claim_type', 'historical_pattern', 'origin', 'code',
      'text', 'In the award records retrieved, 2 of 3 went to small businesses.', 'computed', jsonb_build_object('m', 3, 'n', 2, 'numbers', jsonb_build_object('share', 0.67)),
      'refs', jsonb_build_array(jsonb_build_object('kind', 'profile_item', 'id', pg_temp.item(2)))),
    jsonb_build_object('key', 'x1', 'section', 'missing_evidence', 'claim_type', 'missing_evidence', 'origin', 'code', 'needed_doc_kind', 'registration',
      'text', 'The document behind this fact was disposed of. Ask the client for it again.',
      'refs', jsonb_build_array(jsonb_build_object('kind', 'fact', 'id', pg_temp.fact('Gone fact')))),
    jsonb_build_object('key', 'x2', 'section', 'missing_evidence', 'claim_type', 'missing_evidence', 'origin', 'code', 'needed_fact_key', 'employees',
      'text', 'The eligibility check could not tell the number of employees.',
      'refs', jsonb_build_array(jsonb_build_object('kind', 'finding', 'id', (select id from grant_eligibility_findings)))),
    jsonb_build_object('key', 'o1', 'section', 'objectives', 'claim_type', 'missing_evidence', 'origin', 'model', 'needs', 'ask_client', 'needed_other', 'Two measurable goals',
      'text', 'Ask the client which outcomes they can measure.', 'refs', jsonb_build_array(jsonb_build_object('kind', 'profile_item', 'id', pg_temp.item(1)))),
    jsonb_build_object('key', 'b1', 'section', 'budget', 'claim_type', 'official_requirement', 'origin', 'code', 'needs', 'grant_professional',
      'text', 'The research says only small businesses may apply.', 'refs', jsonb_build_array(jsonb_build_object('kind', 'profile_item', 'id', pg_temp.item(0)))))
$$;

set local role service_role;
select pg_temp.as_service();
select throws_ok(
  format($$select grant_brief_save(%s, %L)$$, pg_temp.brief('K1', 'b-pub'),
         pg_temp.save_p(pg_temp.claims_ok() || jsonb_build_array(jsonb_build_object('key', 'bad', 'section', 'strengths', 'claim_type', 'verified_fact',
           'origin', 'model', 'text', 'The customer has 12 staff.', 'refs', jsonb_build_array(jsonb_build_object('kind', 'fact', 'id', pg_temp.fact('Unconfirmed fact'))))))
         - 'section_notes' || jsonb_build_object('section_notes', (pg_temp.save_p('[]') -> 'section_notes') - 'strengths')),
  '23514', null, 'one claim that does not fit its label refuses the whole save');
select throws_ok(
  format($$select grant_brief_save(%s, %L)$$, pg_temp.brief('K1', 'b-pub'),
         pg_temp.save_p(pg_temp.claims_ok() || jsonb_build_array(jsonb_build_object('key', 'w', 'section', 'strengths', 'claim_type', 'verified_fact', 'origin', 'model',
           'text', 'This will win.', 'refs', jsonb_build_array(jsonb_build_object('kind', 'fact', 'id', pg_temp.fact('Usable fact'))))))
         - 'section_notes' || jsonb_build_object('section_notes', (pg_temp.save_p('[]') -> 'section_notes') - 'strengths')),
  'GR044', null, 'a promise in a claim refuses the save');
select throws_ok(format($$select grant_brief_save(%s, %L)$$, pg_temp.brief('K1', 'b-pub'), pg_temp.save_p(pg_temp.claims_ok()) - 'section_notes'),
  '22023', null, 'a section with no claim and no reason is refused');
select throws_ok(
  format($$select grant_brief_save(%s, %L)$$, pg_temp.brief('K1', 'b-pub'),
         jsonb_set(pg_temp.save_p(pg_temp.claims_ok()), '{claims,8,needs}', '"none"')),
  '23514', null, 'a budget claim is always for a grant professional (spec §10.1)');
reset role;
select is((select array[status, (select count(*) from grant_brief_claims c where c.brief_id = b.id)::text] from grant_strategy_briefs b
           where b.id = pg_temp.brief('K1', 'b-pub')), array['building', '0'], 'after the refusals the brief is still building, with no claims');
set local role service_role;
select pg_temp.as_service();
select lives_ok(format($$select grant_brief_save(%s, %L)$$, pg_temp.brief('K1', 'b-pub'), pg_temp.save_p(pg_temp.claims_ok())),
  'the brief saves, with a reason for each empty section');
select throws_ok(format($$select grant_brief_save(%s, %L)$$, pg_temp.brief('K1', 'b-pub'), pg_temp.save_p(pg_temp.claims_ok())),
  '22023', null, 'a brief is saved once');
reset role;
select is(
  (select array[b.status, (b.built_at is not null)::text, b.dropped::text, b.section_notes ->> 'weaknesses', b.section_notes ->> 'risks', b.draft_claims::text,
                b.recommendation_cap, b.professional_points::text, b.missing_keys::text]
   from grant_strategy_briefs b where b.id = pg_temp.brief('K1', 'b-pub')),
  array['ready', 'true', '2', 'all_claims_dropped', 'no_supported_claims', '{}', 'investigate', '["federal_award"]', '{employees}'],
  'it is ready: built, its dropped count, a reason per empty section, the drafts cleared, the cap and the professional points');
select is(
  (select array_agg(c.section || ':' || c.position || ':' || c.claim_type || ':' || c.origin || ':' || c.needs order by c.id) from grant_brief_claims c
   where c.brief_id = pg_temp.brief('K1', 'b-pub')),
  array['eligibility:0:verified_fact:code:none', 'criteria:0:official_requirement:code:none', 'criteria:1:reasonable_analysis:model:none',
        'criteria:2:reasonable_analysis:model:none', 'comparable_awards:0:historical_pattern:code:none', 'missing_evidence:0:missing_evidence:code:none', 'missing_evidence:1:missing_evidence:code:none',
        'objectives:0:missing_evidence:model:ask_client',
        'budget:0:official_requirement:code:grant_professional'],
  'each claim is stored in its section, in order');
select is(
  (select ref_claim_id from grant_brief_claim_refs where claim_id = pg_temp.claim('The narrative should open with the customer''s location.')),
  pg_temp.claim('Only small businesses may apply.'), 'an analysis cites the claim it builds on by its key in the save, stored as its id');
select is(
  (select array[n.text, n.link] from notifications n where n.user_id = '55555555-5555-5555-5555-555555555555' and n.engine_key like 'grant_brief_ready:%'),
  array['The strategy brief for A public grant is ready. 2 statements were removed because they could not be traced to a source.',
        '/clients/' || (select id from clients where name = 'FA') || '/grants/applications/' || pg_temp.app('K1', 'b-pub') || '/strategy'],
  'the requester is told the brief is ready, with the count of removed statements');

-- Review Focus 4: a brief is reused only within its own application
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok($$select grant_brief_request(pg_temp.app('K1', 'b-pub'))$$, 'a new brief on the same application');
select lives_ok($$select grant_brief_request(pg_temp.app('K1', 'b-two'))$$, 'a brief on the customer''s other application');
reset role;
create temp table rb as select pg_temp.brief('K1', 'b-pub') as again, pg_temp.brief('K1', 'b-two') as other,
  (select min(id) from grant_strategy_briefs where application_id = pg_temp.app('K1', 'b-pub')) as first;
grant select on rb to service_role, authenticated;
set local role service_role;
select pg_temp.as_service();
select is(grant_brief_reuse((select again from rb), repeat('9', 64)), (select first from rb),
  'the same application with the same inputs gets its existing brief');
select is(grant_brief_reuse((select other from rb), repeat('9', 64)), null::bigint,
  'another application of the same workspace with equal inputs gets none: no brief across applications');
reset role;
select is((select array_agg(application_id = pg_temp.app('K1', 'b-two') order by id) from grant_strategy_briefs where id in ((select again from rb), (select other from rb))),
  array[true], 'the reused building row is gone, and the other application''s brief still builds');

-- fix round 1 (I-2): a brief that cannot be built ends failed with its code; its requester is told, and the next request starts a new one
create temp table fb as select pg_temp.brief('K1', 'b-fix') as failed;
grant select on fb to service_role, authenticated;
set local role service_role;
select pg_temp.as_service();
select throws_ok(format($$select grant_brief_fail(%s, 'tired')$$, (select failed from fb)), '22023', null, 'a failure code outside the list is refused');
select throws_ok(format($$select grant_brief_fail(%s, 'job_failed')$$, (select first from rb)), '22023', null, 'only a brief being built can fail');
select lives_ok(format($$select grant_brief_fail(%s, 'inputs_changed')$$, (select failed from fb)), 'a building brief fails, with its code');
reset role;
select is((select array[b.status, b.fail_code] from grant_strategy_briefs b where b.id = (select failed from fb)), array['failed', 'inputs_changed'],
  'it is failed, with why');
select is((select text from notifications where engine_key = 'grant_brief_failed:' || (select failed from fb) || ':55555555-5555-5555-5555-555555555555'),
  -- final review I-1 (c): inputs_changed is left for a change before call 0, where the research and the grant's record are compared
  'The strategy brief for A test grant could not be built: the funder research or the grant''s official record changed before it started. Ask for it again.',
  'its requester is told, with the next step');
-- fix round 2 (ruling T29-b, N-2): the owners and admins hear of every failure, not only the AI limit (spec §15.1)
select is((select array_agg(n.user_id::text order by n.user_id) from notifications n where n.engine_key like 'grant_brief_failed:' || (select failed from fb) || ':%'),
  array['22222222-2222-2222-2222-222222222222', '55555555-5555-5555-5555-555555555555'], 'fix round 2 (N-2): a failure on changed inputs reaches the owners and admins as well as the requester');
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select lives_ok($$select grant_brief_request(pg_temp.app('K1', 'b-fix'))$$, 'asking again after a failure');
reset role;
select is((select array_agg(b.status || ' ' || b.version order by b.version) from grant_strategy_briefs b where b.application_id = pg_temp.app('K1', 'b-fix')),
  array['failed 1', 'building 2'], 'starts version 2 instead of returning the failed brief');
set local role service_role;
select pg_temp.as_service();
select lives_ok(format($$select grant_brief_fail(%s, 'cap_reached')$$, pg_temp.brief('K1', 'b-fix')), 'a brief over the monthly AI limit fails');
reset role;
select is((select array_agg(n.user_id::text || ' ' || n.text order by n.user_id) from notifications n
           where n.engine_key like 'grant_brief_failed:' || pg_temp.brief('K1', 'b-fix') || ':%'),
  array['22222222-2222-2222-2222-222222222222 The strategy brief for A test grant could not be built. This client account has reached its monthly AI limit. An owner or admin can raise it in Settings.',
        '55555555-5555-5555-5555-555555555555 The strategy brief for A test grant could not be built. This client account has reached its monthly AI limit. An owner or admin can raise it in Settings.'],
  'over the AI limit the owners and admins are told as well as the requester');
-- fix round 2 (N-2): versions 3 and 4 fail as system faults the requester cannot fix by asking again
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select grant_brief_request(pg_temp.app('K1', 'b-fix'));
reset role;
set local role service_role;
select pg_temp.as_service();
select grant_brief_fail(pg_temp.brief('K1', 'b-fix'), 'job_failed');
reset role;
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select grant_brief_request(pg_temp.app('K1', 'b-fix'));
reset role;
set local role service_role;
select pg_temp.as_service();
select grant_brief_fail(pg_temp.brief('K1', 'b-fix'), 'save_refused');
reset role;
select is(
  (select array_agg(b.fail_code || ' ' || (select array_agg(n.user_id::text order by n.user_id) from notifications n
                                           where n.engine_key like 'grant_brief_failed:' || b.id || ':%')::text order by b.version)
   from grant_strategy_briefs b where b.application_id = pg_temp.app('K1', 'b-fix') and b.version in (3, 4)),
  array['job_failed {22222222-2222-2222-2222-222222222222,55555555-5555-5555-5555-555555555555}', 'save_refused {22222222-2222-2222-2222-222222222222,55555555-5555-5555-5555-555555555555}'],
  'fix round 2 (N-2): a failed job and a refused save reach the owners and admins as well as the requester');

-- ---------------------------------------------------------------- references: one target, each a real one (spec §4.7)

insert into grant_brief_claims (client_id, workspace_id, brief_id, section, position, claim_type, text, origin)
  select client_id, workspace_id, id, 'risks', 0, 'reasonable_analysis', 'A claim of another brief.', 'model' from grant_strategy_briefs where id = (select other from rb);
create function pg_temp.ref_sql(p_set text) returns text language sql security definer as $$
  select format('insert into grant_brief_claim_refs (client_id, workspace_id, brief_id, claim_id, %s) select client_id, workspace_id, brief_id, id, %s from grant_brief_claims where text = %L',
                split_part(p_set, '=', 1), split_part(p_set, '=', 2), 'The customer is based in Texas.') $$;
set constraints grant_brief_claim_refs_workspace_id_fact_id_fkey immediate;
select throws_ok(pg_temp.ref_sql('kind, fact_id=''fact'', ' || pg_temp.fact('W2 fact')), '23503', null, 'a reference to another workspace''s fact fails');
set constraints grant_brief_claim_refs_workspace_id_fact_id_fkey deferred;
select throws_ok(pg_temp.ref_sql('kind, award_id=''award'', -1'), '23503', null, 'a reference to an award that does not exist fails');
select throws_ok(pg_temp.ref_sql('kind, ref_claim_id=''claim'', ' || pg_temp.claim('A claim of another brief.')), '23503', null,
  'a claim reference to a claim of another brief fails');
select throws_ok(pg_temp.ref_sql('kind, fact_id, award_id=''fact'', ' || pg_temp.fact('Usable fact') || ', ' || pg_temp.award(1)), '23514', null,
  'a reference with two targets fails');
select throws_ok(pg_temp.ref_sql('kind, award_id=''fact'', ' || pg_temp.award(1)), '23514', null, 'a reference whose target is not of its kind fails');
select throws_ok(pg_temp.ref_sql('kind, award_id=''document'', ' || pg_temp.award(1)), '23514', null, 'a reference kind outside the list fails');
select throws_ok($$insert into grant_brief_claims (client_id, workspace_id, brief_id, section, position, claim_type, text, origin, needed_other)
                   select client_id, workspace_id, id, 'risks', 9, 'verified_fact', 'The customer is in Texas.', 'model', 'A letter' from grant_strategy_briefs
                   where id = (select first from rb)$$,
  '23514', null, 'fix round 1 (M-5): only a missing-evidence claim names what is missing');
-- the claim of another brief served the key test only (it cites nothing, so that brief could not be saved with it)
delete from grant_brief_claims where text = 'A claim of another brief.';

-- ---------------------------------------------------------------- staff edits

set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select throws_ok(format($$select grant_brief_claim_add(%s, %L)$$, (select first from rb), jsonb_build_object('section', 'strengths', 'claim_type', 'verified_fact',
    'text', 'With this record, this will win.', 'refs', jsonb_build_array(jsonb_build_object('kind', 'fact', 'id', pg_temp.fact('Usable fact'))))),
  'GR044', null, '"this will win" is refused: GR044');
select throws_ok(format($$select grant_brief_claim_add(%s, %L)$$, (select first from rb), jsonb_build_object('section', 'strengths', 'claim_type', 'verified_fact',
    'text', 'The customer has staff.', 'refs', jsonb_build_array(jsonb_build_object('kind', 'fact', 'id', pg_temp.fact('Unconfirmed fact'))))),
  '23514', null, 'a staff claim whose sources do not fit its label is refused');
select throws_ok(format($$select grant_brief_claim_add(%s, %L)$$, (select first from rb), jsonb_build_object('section', 'comparable_awards', 'claim_type', 'historical_pattern',
    'text', 'Most awards went to small firms.', 'refs', (select jsonb_agg(jsonb_build_object('kind', 'award', 'id', pg_temp.award(n))) from generate_series(1, 3) n))),
  '23514', null, 'staff cannot write a pattern (only code does)');
select is(grant_brief_claim_add((select first from rb), jsonb_build_object('section', 'budget', 'claim_type', 'verified_fact', 'text', 'The customer is in Texas, so the state match applies.',
    'refs', jsonb_build_array(jsonb_build_object('kind', 'fact', 'id', pg_temp.fact('Usable fact'))))),
  pg_temp.claim('The customer is in Texas, so the state match applies.'), 'a staff claim with a usable fact is added');
select throws_ok(format($$select grant_brief_claim_add(%s, %L)$$, (select other from rb), jsonb_build_object('section', 'budget', 'claim_type', 'verified_fact',
    'text', 'x', 'refs', jsonb_build_array(jsonb_build_object('kind', 'fact', 'id', pg_temp.fact('Usable fact'))))),
  '22023', null, 'a brief still building takes no staff claim');
select throws_ok(format($$select grant_brief_claim_add(%s, %L)$$, (select first from rb), jsonb_build_object('section', 'criteria', 'claim_type', 'official_requirement',
    'text', 'Awards of up to $500,000 are made to each small business.', 'refs', jsonb_build_array(jsonb_build_object('kind', 'section',
      'id', pg_temp.section('B awards page', 'one'), 'quote', 'Awards of up to $50,000 are made to each small business')))),
  '23514', null, 'fix round 1 (I-1, Review Focus 1): a staff "official requirement" whose quote does not write its amount is refused');
select ok(grant_brief_claim_add((select first from rb), jsonb_build_object('section', 'missing_evidence', 'claim_type', 'missing_evidence',
    'needed_fact_key', 'matching_funds', 'text', 'Ask the client how the match will be paid.',
    'refs', jsonb_build_array(jsonb_build_object('kind', 'profile_item', 'id', pg_temp.item(0))))) is not null,
  'fix round 1, ruling T29-a (a): a missing-evidence claim names any fact key, not only the six the engine reads');
select throws_ok(format($$select grant_brief_claim_remove(%s, 'We guarantee the funder agrees.')$$, pg_temp.claim('Only small businesses may apply.')),
  'GR044', null, 'a removal note with a promise is refused');
select lives_ok(format($$select grant_brief_claim_remove(%s, 'The quote is about another program.')$$, pg_temp.claim('Only small businesses may apply.')),
  'a claim is removed with a note');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok(format($$select grant_brief_claim_remove(%s, 'Not mine to remove.')$$, pg_temp.claim('The customer is based in Texas.')),
  '42501', null, 'staff assigned to nothing cannot remove a claim');
reset role;
select is(
  (select array[c.origin, c.section, c.position::text, c.needs] from grant_brief_claims c where c.text = 'The customer is in Texas, so the state match applies.'),
  array['staff', 'budget', '1', 'grant_professional'], 'the added claim is staff''s, last in its section, and a budget claim is for a grant professional');
select is(
  (select array[(removed_at is not null)::text, remove_note, removed_by::text] from grant_brief_claims where text = 'Only small businesses may apply.'),
  array['true', 'The quote is about another program.', '55555555-5555-5555-5555-555555555555'], 'the removed claim keeps its words, with who removed it and why');
select is((select array_agg(action order by id) from audit_log where action like 'grant_brief_claim.%'),
  array['grant_brief_claim.add', 'grant_brief_claim.add', 'grant_brief_claim.remove'], 'each edit is in the audit log');
-- fix round 1, ruling T29-a (d): the removal reaches every claim built on the removed one, through a chain, and no other
select is(
  (select array_agg(c.text || ': ' || coalesce(c.remove_note, 'kept') || ' ' || coalesce(c.removed_by::text, '') order by c.id) from grant_brief_claims c
   where c.brief_id = (select first from rb) and c.section in ('eligibility', 'criteria')),
  array['The customer is based in Texas.: kept ', 'Only small businesses may apply.: The quote is about another program. 55555555-5555-5555-5555-555555555555',
        'The narrative should open with the customer''s location.: Removed because the statement it builds on was removed. 55555555-5555-5555-5555-555555555555',
        'The opening page should name the state.: Removed because the statement it builds on was removed. 55555555-5555-5555-5555-555555555555'],
  'the analysis on the removed claim and the analysis on that analysis go with it; an unrelated claim stays');
select is((select after -> 'chained' from audit_log where action = 'grant_brief_claim.remove'),
  jsonb_build_array(pg_temp.claim('The narrative should open with the customer''s location.'), pg_temp.claim('The opening page should name the state.')),
  'the audit row names the claims removed with it');
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is(pg_temp.cv('reasonable_analysis', 'model', jsonb_build_array(pg_temp.r('claim', pg_temp.claim('Only small businesses may apply.')))), 'claim_not_found',
  'a removed claim is no basis for another');
reset role;

-- ---------------------------------------------------------------- who reads (the five-role read test)

create function pg_temp.seen() returns int[] language sql as $$
  select array[(select count(*)::int from grant_strategy_briefs), (select count(*)::int from grant_brief_claims), (select count(*)::int from grant_brief_claim_refs)] $$;
create temp table seen_counts as
  select array[(select count(*)::int from grant_strategy_briefs where workspace_id = pg_temp.ws('K1')),
               (select count(*)::int from grant_brief_claims where workspace_id = pg_temp.ws('K1')),
               (select count(*)::int from grant_brief_claim_refs where workspace_id = pg_temp.ws('K1'))] as w1;
grant select on seen_counts to authenticated;
set local role authenticated;
select pg_temp.as_user('55555555-5555-5555-5555-555555555555');
select is(pg_temp.seen(), (select w1 from seen_counts), 'the assigned staff member reads the workspace''s briefs, claims and references');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is(pg_temp.seen(), array[0, 0, 0], 'unassigned staff of the agency read none');
select pg_temp.as_user('88888888-8888-8888-8888-888888888888');
select is(pg_temp.seen(), array[0, 0, 0], 'staff assigned to another workspace of the same client account read none');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.seen(), array[0, 0, 0], 'a member of another agency reads none');
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select is(pg_temp.seen(), array[0, 0, 0], 'a signed-in person in no agency (as a partner) reads none');
reset role;
set local role anon;
select throws_ok($$select count(*) from grant_strategy_briefs$$, '42501', null, 'anonymous cannot read briefs');
reset role;
select ok((select w1[1] >= 3 and w1[2] >= 8 and w1[3] >= 8 from seen_counts), 'the counts read are of real rows');

-- ---------------------------------------------------------------- staleness, the run's key and deleting

set local role service_role;
select pg_temp.as_service();
select is(grant_briefs_mark_stale(array[(select first from rb), (select other from rb)], 'A fact this brief used changed.'), 1,
  'marking stale takes the ready brief and leaves the building one');
reset role;
select is((select array[status, stale_reason] from grant_strategy_briefs where id = (select first from rb)), array['stale', 'A fact this brief used changed.'],
  'the stale brief says why');
set local role service_role;
select pg_temp.as_service();
select throws_ok(format($$select grant_research_run_add(%L)$$, jsonb_build_object('client_id', (select id from clients where name = 'FA'),
  'workspace_id', pg_temp.ws('K1'), 'workflow', 'strategy_brief', 'step', 'brief', 'prompt_version', 'brief-1', 'outcome', 'ok', 'cost_microcents', 0, 'brief_id', -1)),
  '23503', null, 'a research run names only a brief that exists (task-29-carries.md note 1)');
select throws_ok(format($$select grant_research_run_add(%L)$$, jsonb_build_object('client_id', (select id from clients where name = 'FA'),
  'workspace_id', pg_temp.ws('K2'), 'workflow', 'strategy_brief', 'step', 'brief', 'prompt_version', 'brief-1', 'outcome', 'ok', 'cost_microcents', 0,
  'brief_id', (select first from rb))),
  '23503', null, 'fix round 1, ruling T29-a (e): a research run of another workspace of the same client cannot name the brief');
select ok(grant_research_run_add(jsonb_build_object('client_id', (select id from clients where name = 'FA'), 'workspace_id', pg_temp.ws('K1'),
  'workflow', 'strategy_brief', 'step', 'brief', 'prompt_version', 'brief-1', 'outcome', 'ok', 'cost_microcents', 0, 'brief_id', (select first from rb))) is not null,
  'a run of the brief''s own workspace names it');
select throws_ok(format($$select grant_research_run_add(%L)$$, jsonb_build_object('client_id', (select id from clients where name = 'FA'),
  'workflow', 'source_extract', 'step', 'extract', 'prompt_version', 'extract-2', 'outcome', 'ok', 'cost_microcents', 0, 'brief_id', (select first from rb))),
  '23514', null, 'fix round 2 (ruling T29-b, N-1): only a strategy-brief run names a brief (a public step''s run has no workspace for the key to check)');
reset role;
create temp table runs as
  select public.grant_research_run_add(jsonb_build_object('client_id', (select id from clients where name = 'FA'), 'workspace_id', pg_temp.ws('K2'),
           'workflow', 'strategy_brief', 'step', 'brief', 'prompt_version', 'brief-1', 'outcome', 'ok', 'cost_microcents', 0)) as other_ws,
         public.grant_research_run_add(jsonb_build_object('client_id', (select id from clients where name = 'FA'), 'workflow', 'support_check',
           'step', 'support', 'prompt_version', 'support-1', 'outcome', 'ok', 'cost_microcents', 0)) as public_run;
grant select on runs to service_role;
create function pg_temp.empty_save(p_run bigint) returns jsonb language sql as $$
  select jsonb_build_object('claims', '[]'::jsonb, 'dropped', 0, 'recommendation_cap', 'investigate', 'research_run_id', p_run,
    'section_notes', (select jsonb_object_agg(s, 'inputs_missing') from unnest(array['eligibility', 'mission_fit', 'criteria', 'comparable_awards', 'strengths', 'weaknesses', 'missing_evidence', 'objectives', 'positioning', 'budget', 'risks', 'recommendation']) s)) $$;
set local role service_role;
select pg_temp.as_service();
select throws_ok(format($$select grant_brief_save(%s, %L)$$, (select other from rb), pg_temp.empty_save((select other_ws from runs))), '23503', null,
  'fix round 1 (e): a brief names only a research run of its own workspace');
select throws_ok(format($$select grant_brief_save(%s, %L)$$, (select other from rb), pg_temp.empty_save((select public_run from runs))), '23503', null,
  '... never a public step''s run');
reset role;
-- a delete reaches the references and what they cite on several cascade paths; the keys that guard a citation are checked at commit, after
-- every path is done (the pattern of grants_p3_delete_paths.test.sql): these run the unlucky orders by hand, then check every deferred key
create function pg_temp.in_order(variadic p_sql text[]) returns void language plpgsql as $$
declare v text;
begin
  foreach v in array p_sql loop execute v; end loop;
  set constraints all immediate;
  raise exception 'checked';
end $$;
select throws_ok(format($$select pg_temp.in_order('delete from public.grant_facts where workspace_id = %1$s', 'delete from public.grant_eligibility_checks where workspace_id = %1$s',
                                                   'delete from public.grant_brief_claim_refs where workspace_id = %1$s')$$, pg_temp.ws('K1')),
  'P0001', 'checked', 'a workspace''s facts and findings can go before the references that cite them');
select throws_ok(format($$select pg_temp.in_order('delete from public.grant_funder_profiles where opportunity_id = %1$s',
                                                   'delete from public.grant_requirements where opportunity_id = %1$s',
                                                   'delete from public.grant_knowledge_items where opportunity_id = %1$s',
                                                   'delete from public.grant_brief_claim_refs where workspace_id = %2$s')$$, pg_temp.grant_id('b-pub'), pg_temp.ws('K1')),
  'P0001', 'checked', 'a grant''s research, sections and rules can go before the references that cite them');
select throws_ok($$select pg_temp.in_order('delete from public.clients where name = ''FA''')$$, 'P0001', 'checked',
  'a client with briefs, claims and references can be deleted');
select throws_ok($$select pg_temp.in_order('delete from public.grant_facts where claim = ''Usable fact''')$$, '23503', null,
  'a fact a reference cites is never deleted on its own');

select * from finish();
rollback;
