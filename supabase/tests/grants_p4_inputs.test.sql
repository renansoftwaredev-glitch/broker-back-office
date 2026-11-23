begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(54);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Grant writer Phase 4 Task 3 (spec §5.1, §6.3; contract §5, §9): frozen writer inputs and their refs. Fixtures (superuser; rolled back):
-- agency 1 with O owner, S1 and S2 staff assigned to client F (funding), U staff not assigned; companies X and Y of F, workspace Wx (S1)
-- and Wy (S2); on a fixture grant an application in each workspace (Ax, Ay), and in Wx one on a live grant (Al). Agency 2: O2 owner of
-- client G. P: signed in with a live session, member of no agency (the nearest a partner comes).
-- The packet below is hand-built to reach every branch of the walk; tests/integration/grants/writer-seed.test.ts proves the walk equal
-- to refsOf on every fixture.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('33333333-3333-3333-3333-333333333333'), ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666'),
  ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-1', '66666666-6666-6666-6666-666666666666', 'staff'),
               ('agency-1', '77777777-7777-7777-7777-777777777777', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key)
  select a.id, v.c, 'funding' from agencies a join (values ('agency-1', 'F'), ('agency-2', 'G')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, v.u::uuid from clients c,
    (values ('44444444-4444-4444-4444-444444444444'), ('66666666-6666-6666-6666-666666666666')) v (u) where c.name = 'F';
insert into companies (client_id, name)
  select c.id, v.n from clients c join (values ('F', 'X'), ('F', 'Y'), ('G', 'Z')) v (c, n) on v.c = c.name;
insert into grant_workspaces (client_id, company_id) select client_id, id from companies;
insert into grant_workspace_staff (client_id, workspace_id, user_id)
  select w.client_id, w.id, v.u::uuid from grant_workspaces w join companies k on k.id = w.company_id
  join (values ('X', '44444444-4444-4444-4444-444444444444'), ('Y', '66666666-6666-6666-6666-666666666666')) v (n, u) on v.n = k.name;
select set_config('app.grants_seed', 'on', true);
insert into grant_opportunities (source_key, source_id, data_origin, title, official_url, source_status, content_hash)
  values ('grants_gov', 'p4-inputs-fixture', 'fixture', 'TEST DATA: A grant', 'https://example.org/test-data/1', 'posted', 'h1'),
         ('grants_gov', 'p4-inputs-live', 'live', 'A grant', 'https://grants.gov/search-results-detail/2', 'posted', 'h2');
select set_config('app.grants_seed', 'off', true);
insert into grant_applications (client_id, workspace_id, opportunity_id, stage)
  select w.client_id, w.id, o.id, 'strategy_approval' from grant_workspaces w join companies k on k.id = w.company_id, grant_opportunities o
  where k.name in ('X', 'Y') and o.source_id = 'p4-inputs-fixture'
     or k.name = 'X' and o.source_id = 'p4-inputs-live';

create temp table fx as
select (select a.id from grant_applications a join grant_workspaces w on w.id = a.workspace_id join companies k on k.id = w.company_id
        join grant_opportunities o on o.id = a.opportunity_id where k.name = 'X' and o.data_origin = 'fixture') as ax,
       (select a.id from grant_applications a join grant_workspaces w on w.id = a.workspace_id join companies k on k.id = w.company_id
        where k.name = 'Y') as ay,
       (select a.id from grant_applications a join grant_opportunities o on o.id = a.opportunity_id where o.data_origin = 'live') as al;
grant select on fx to authenticated, service_role;
create temp table ids (name text, id bigint);
grant select, insert on ids to authenticated, service_role;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
grant execute on function pg_temp.id(text) to authenticated, service_role;
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated;
create function pg_temp.hash(p text) returns text language sql immutable as $$ select encode(sha256(convert_to(normalize(p, NFC), 'UTF8')), 'hex') $$;

-- A fixture input whose walk meets every branch: a fact with a quote, a finding with a 310-character text (the label is cut to 300), a
-- rule cited to guidance section -20, a submission item cited to example section -21, an unpublished rubric's note, an analysis item;
-- claims in strengths (one cited twice, one a pattern) and one in objectives that positioning repeats (the first, a plan ref, stays); an
-- award with no title; an example -21 with no text; guidance section -20 with a 4,500-character text (stored cut to 4,000); a section
-- -22 only the AI rule cites; a document and an own past application.
create temp table pk as select jsonb_set(jsonb_set($j${
  "recorded": "hand-written 2026-11-17 by the Phase 4 build", "fixture": true,
  "fixtureLabel": "TEST DATA: hand-written stand-in for a Phase 3 packet",
  "contractVersion": "writer-packet/1", "origin": "fixture", "dataOrigin": "fixture", "takenAt": "2026-11-17T00:00:00+00:00",
  "opportunity": {"id": -3, "title": "A grant", "dataOrigin": "fixture"},
  "packet": {
    "application": {"id": -1, "workspaceId": -2, "opportunityId": -3},
    "versions": {"opportunityHash": "o1", "profileInputsHash": "p1", "briefInputsHash": "b1", "checkId": -4, "engineVersion": "e1", "assessVersion": "a1"},
    "aiUse": {"rule": "disclosure_required", "ruleId": -60, "scope": "full_drafting", "disclosureText": null,
              "citation": {"sectionId": -22, "quote": "AI use must be disclosed.", "page": 1, "title": "AI policy", "url": null,
                           "retrievedAt": "2026-11-01T00:00:00+00:00", "licenceStatus": "public_domain_us_gov"}},
    "eligibility": {"decision": "eligible", "checkedAt": "2026-11-01T00:00:00+00:00",
                    "findings": [{"id": -2, "requirementId": null, "kind": "k", "outcome": "met", "text": "LONG", "factId": null, "claim_type": "verified_fact"}]},
    "requirements": {
      "rules": [{"id": -3, "kind": "k", "rule": {}, "text": "Rule three", "severity": "hard", "claim_type": "official_requirement",
                 "citation": {"sectionId": -20, "quote": "rq", "page": null, "title": "Notice", "url": null, "retrievedAt": "2026-11-01T00:00:00+00:00", "licenceStatus": "public_domain_us_gov"}}],
      "submission": [{"id": -4, "part": "submission_rule", "claim_type": "official_requirement", "text": "Ten pages", "value": {}, "awardIds": [], "buildsOn": [],
                      "citation": {"sectionId": -21, "quote": "sq", "page": 2, "title": "Sample cite", "url": null, "retrievedAt": "2026-11-01T00:00:00+00:00", "licenceStatus": "public_domain_us_gov"}}],
      "instructions": [], "budgetRules": [], "deadline": {"closeAt": null, "basis": "unknown", "text": null}},
    "rubric": {"published": false, "note": {"id": -6, "part": "criterion", "claim_type": "missing_evidence", "text": "No criteria published", "value": null, "citation": null, "awardIds": [], "buildsOn": []}},
    "funder": {"mission": [], "priorities": [], "purpose": [], "restrictions": [], "reviewerGuidance": [], "outcomes": [],
               "analysis": [{"id": -5, "part": "mission", "claim_type": "reasonable_analysis", "text": "Reads as rural", "value": null, "citation": null, "awardIds": [], "buildsOn": []}]},
    "awards": {"comparables": [{"id": -10, "claim_type": "verified_fact", "title": null, "recipientName": "R", "amountObligatedCents": 500, "awardDate": "2026-01-02",
                                "officialUrl": "https://example.org/a", "retrievedAt": "2026-11-01T00:00:00+00:00"}], "patterns": [], "note": "n"},
    "strategy": {"briefId": -11, "approvedAt": "2026-11-01T00:00:00+00:00", "approvedBy": "x", "recommendation": "proceed", "professionalReview": "waived",
      "sections": {"eligibility": [], "mission_fit": [], "criteria": [], "comparable_awards": [], "weaknesses": [], "missing_evidence": [], "budget": [], "risks": [], "recommendation": [],
        "strengths": [
          {"id": -8, "claim_type": "verified_fact", "text": "S claim", "needs": "none", "neededFactKey": null, "neededDocKind": null, "neededOther": null, "refs": [],
           "citations": [{"sectionId": -20, "quote": "c1", "page": null, "title": "Notice", "url": null, "retrievedAt": "2026-11-01T00:00:00+00:00", "licenceStatus": "public_domain_us_gov"},
                         {"sectionId": -20, "quote": "c2", "page": null, "title": "Notice", "url": null, "retrievedAt": "2026-11-01T00:00:00+00:00", "licenceStatus": "public_domain_us_gov"}]},
          {"id": -9, "claim_type": "historical_pattern", "text": "P claim", "needs": "none", "neededFactKey": null, "neededDocKind": null, "neededOther": null, "refs": [], "citations": []}],
        "objectives": [{"id": -7, "claim_type": "reasonable_analysis", "text": "O claim", "needs": "none", "neededFactKey": null, "neededDocKind": null, "neededOther": null, "refs": [], "citations": []}],
        "positioning": [{"id": -7, "claim_type": "reasonable_analysis", "text": "O claim", "needs": "none", "neededFactKey": null, "neededDocKind": null, "neededOther": null, "refs": [], "citations": []}]}},
    "client": {
      "facts": [{"id": -1, "claim_type": "verified_fact", "fieldKey": "legal_name", "value": "Acme LLC", "claim": "Fact one", "source": "document", "documentId": -30,
                 "location": null, "quote": "Q1", "confirmedAt": "2026-11-01T00:00:00+00:00"}],
      "claimsWithoutEvidence": [],
      "documents": [{"id": -30, "kind": "business_plan", "pages": 3, "docDate": null, "validUntil": null}],
      "ownPastApplications": [{"id": -31, "kind": "past_application", "pages": null, "docDate": "2025-05-01", "validUntil": null}]},
    "guidance": {
      "examples": [{"sectionId": -21, "title": "Sample", "heading": "Aims", "licenceStatus": "link_only", "url": null, "summaryNote": null, "maxQuoteWords": null, "text": null}],
      "sections": [{"id": -20, "title": "Notice", "heading": "Review", "licenceStatus": "public_domain_us_gov", "url": null, "retrievedAt": "2026-11-01T00:00:00+00:00",
                    "page": null, "maxQuoteWords": null, "text": "LONG"}]},
    "assessments": {"id": -12, "researchConfidence": "test_data", "reasons": []}}
}$j$::jsonb, '{packet,eligibility,findings,0,text}', to_jsonb(repeat('f', 310))),
  '{packet,guidance,sections,0,text}', to_jsonb(repeat('g', 4500))) as j;
grant select on pk to authenticated, service_role;

-- ---------------------------------------------------------------- who may call the writers

select is(has_function_privilege('authenticated', 'public.grant_writer_input_seed(bigint, jsonb)', 'execute')
          or has_function_privilege('anon', 'public.grant_writer_input_seed(bigint, jsonb)', 'execute'), false,
  'neither authenticated nor anon may execute grant_writer_input_seed');
select is(array[has_function_privilege('authenticated', 'public.grant_writer_input_take(bigint, bigint, jsonb, uuid)', 'execute'),
                has_function_privilege('anon', 'public.grant_writer_input_take(bigint, bigint, jsonb, uuid)', 'execute'),
                has_function_privilege('service_role', 'public.grant_writer_input_take(bigint, bigint, jsonb, uuid)', 'execute')],
  array[false, false, true], 'only the service role executes grant_writer_input_take, the member passed in (ruling T26a-c)');

-- ---------------------------------------------------------------- test data only from the seed (GR008)

select throws_ok($$insert into grant_writer_inputs (client_id, workspace_id, application_id, contract_version, origin, data_origin, versions, packet,
                                                    packet_hash, ai_scope, ai_rule)
                   select client_id, workspace_id, id, 'writer-packet/1', 'fixture', 'fixture', '{}', '{}', repeat('a', 64), 'full_drafting', 'allowed'
                   from grant_applications where id = (select ax from fx)$$,
  'GR008', null, 'a fixture row without the seed''s setting is refused, whoever writes it');
set local role service_role;
select throws_ok($$select grant_writer_input_seed(ax, j) from fx, pk$$, 'GR008', null, 'the seed function needs the seed''s setting too');
reset role;

-- ---------------------------------------------------------------- the seed freezes the input and its refs

select set_config('app.grants_seed', 'on', true);
set local role service_role;
select lives_ok($$insert into ids select 'first', grant_writer_input_seed(ax, j) from fx, pk$$, 'the seed writes a fixture input');
reset role;
select is((select array[origin, data_origin, contract_version, ai_scope, ai_rule, ai_rule_id::text, (taken_by is null)::text,
                        (superseded_at is null)::text, versions ->> 'opportunityHash', (packet = (select j from pk))::text]
           from grant_writer_inputs where id = pg_temp.id('first')),
  array['fixture', 'fixture', 'writer-packet/1', 'full_drafting', 'disclosure_required', '-60', 'true', 'true', 'o1', 'true'],
  'the row keeps the whole input, its versions and what the AI rule said');
select is(private.grant_json_canonical('{"b": 1, "aa": "é\n\"", "a": [2, {"d": "x", "c": null}, []], "e": {}}'),
  '{"a":[2,{"c":null,"d":"x"},[]],"aa":"é\n\"","b":1,"e":{}}', 'canonical JSON: keys sorted, no spaces, arrays in order');
select is((select packet_hash from grant_writer_inputs where id = pg_temp.id('first')),
  encode(sha256(convert_to(private.grant_json_canonical((select j from pk)), 'UTF8')), 'hex'), 'packet_hash is the sha-256 of the canonical JSON');
select is((select array_agg(ref_key order by id) from grant_writer_refs where input_id = pg_temp.id('first')),
  array['fact:-1', 'finding:-2', 'requirement:-3', 'item:-4', 'item:-6', 'item:-5', 'claim:-8', 'claim:-9', 'claim:-7', 'award:-10',
        'section:-21', 'section:-20', 'section:-22', 'document:-30', 'document:-31'],
  'one ref per distinct citable row, in the walk order: the brief''s sections in order, a repeated claim and section once');
select results_eq(
  $$select ref_key, kind, claim_type, usable_for from grant_writer_refs where input_id = pg_temp.id('first') order by id$$,
  $$values ('fact:-1', 'fact', 'verified_fact', 'fact'), ('finding:-2', 'finding', 'verified_fact', 'fact'),
           ('requirement:-3', 'requirement', 'official_requirement', 'fact'), ('item:-4', 'item', 'official_requirement', 'fact'),
           ('item:-6', 'item', 'missing_evidence', 'basis_only'), ('item:-5', 'item', 'reasonable_analysis', 'basis_only'),
           ('claim:-8', 'claim', 'verified_fact', 'fact'), ('claim:-9', 'claim', 'historical_pattern', 'basis_only'),
           ('claim:-7', 'claim', 'reasonable_analysis', 'plan'), ('award:-10', 'award', 'verified_fact', 'fact'),
           ('section:-21', 'section', 'document', 'document'), ('section:-20', 'section', 'official_requirement', 'fact'),
           ('section:-22', 'section', 'official_requirement', 'fact'), ('document:-30', 'document', 'document', 'document'),
           ('document:-31', 'document', 'document', 'document')$$,
  'each ref''s kind, label type and what it may support (spec §8): an example stays a document, the objectives claim a plan ref');
select results_eq(
  $$select label, text from grant_writer_refs where input_id = pg_temp.id('first') and ref_key not in ('finding:-2', 'section:-20') order by id$$,
  $$values ('Fact one', E'Fact one\nQ1'), ('Rule three', E'Rule three\nrq'), ('Ten pages', E'Ten pages\nsq'),
           ('No criteria published', 'No criteria published'), ('Reads as rural', 'Reads as rural'), ('S claim', E'S claim\nc1\nc2'),
           ('P claim', 'P claim'), ('O claim', 'O claim'), ('Award record', E'R\n500\n2026-01-02'), ('Sample: Aims', ''), ('AI policy', ''),
           ('Business plan', ''), ('Past application, 2025-05-01', '')$$,
  'labels and texts: parts one per line, an untitled award, an example''s heading, a bare citation, a document''s kind and date');
select is((select array[char_length(label), char_length(text)] from grant_writer_refs where input_id = pg_temp.id('first') and ref_key = 'finding:-2'),
  array[300, 310], 'a label is cut to 300 characters');
select is((select array[label, char_length(text)::text, (text = 'Review' || E'\n' || repeat('g', 3993))::text, text_hash]
           from grant_writer_refs where input_id = pg_temp.id('first') and ref_key = 'section:-20'),
  array['Notice: Review', '4000', 'true', pg_temp.hash('Review' || E'\n' || repeat('g', 4500))],
  'a guidance section keeps its own heading and text over a citation''s title; the text is stored cut to 4,000, the hash is of all of it');
select is((select count(*) from grant_writer_refs r where r.input_id = pg_temp.id('first') and r.text_hash <> pg_temp.hash(r.text)
             and r.ref_key <> 'section:-20'), 0::bigint, 'every other hash is the sha-256 of the NFC text');
select set_eq(
  $$select ref_key, kind, claim_type, label, text, text_hash, usable_for from grant_writer_refs where input_id = pg_temp.id('first')$$,
  $$select ref_key, kind, claim_type, label, left(text, 4000), text_hash, usable_for from private.grant_writer_refs_of((select j from pk))$$,
  'the stored refs are exactly the walk of the stored packet');

-- ---------------------------------------------------------------- one current input per application

set local role service_role;
select lives_ok($$insert into ids select 'second', grant_writer_input_seed(ax, j) from fx, pk$$, 'a second seed of the same application');
reset role;
select is((select array[(superseded_at is not null)::text, superseded_by::text] from grant_writer_inputs where id = pg_temp.id('first')),
  array['true', pg_temp.id('second')::text], 'it supersedes the first: superseded_at and superseded_by are set');
select is((select array_agg(id) from grant_writer_inputs where application_id = (select ax from fx) and superseded_at is null),
  array[pg_temp.id('second')], 'one current input per application');
select is((select count(*) from grant_writer_refs where input_id = pg_temp.id('second')), 15::bigint, 'the new input has its own refs');
select throws_ok($$insert into grant_writer_inputs (client_id, workspace_id, application_id, contract_version, origin, data_origin, versions, packet,
                                                    packet_hash, ai_scope, ai_rule)
                   select client_id, workspace_id, id, 'writer-packet/1', 'fixture', 'fixture', '{}', '{}', repeat('a', 64), 'full_drafting', 'allowed'
                   from grant_applications where id = (select ax from fx)$$,
  '23505', null, 'a second current input is refused');

-- ---------------------------------------------------------------- the checks

select throws_ok($$insert into grant_writer_refs (client_id, workspace_id, input_id, ref_key, kind, claim_type, label, text, text_hash, usable_for)
                   select client_id, workspace_id, input_id, ref_key, kind, claim_type, label, text, text_hash, usable_for
                   from grant_writer_refs where input_id = pg_temp.id('second') and ref_key = 'fact:-1'$$,
  '23505', null, 'a ref key is unique within its input');
select throws_ok($$insert into grant_writer_inputs (client_id, workspace_id, application_id, contract_version, origin, data_origin, versions, packet,
                                                    packet_hash, ai_scope, ai_rule)
                   select client_id, workspace_id, id, 'writer-packet/1', 'phase3', 'fixture', '{}', '{}', repeat('a', 64), 'full_drafting', 'allowed'
                   from grant_applications where id = (select ay from fx)$$,
  '23514', null, 'a phase3 input is never fixture data');
select throws_ok($$insert into grant_writer_inputs (client_id, workspace_id, application_id, contract_version, origin, data_origin, versions, packet,
                                                    packet_hash, ai_scope, ai_rule)
                   select client_id, workspace_id, id, 'writer-packet/1', 'fixture', 'live', '{}', '{}', repeat('a', 64), 'full_drafting', 'allowed'
                   from grant_applications where id = (select ay from fx)$$,
  '23514', null, 'a fixture input is never live');
select throws_ok($$insert into grant_writer_inputs (client_id, workspace_id, application_id, contract_version, origin, data_origin, versions, packet,
                                                    packet_hash, ai_scope, ai_rule)
                   select client_id, workspace_id, id, 'writer-packet/2', 'phase3', 'live', '{}', '{}', repeat('a', 64), 'full_drafting', 'allowed'
                   from grant_applications where id = (select ay from fx)$$,
  '23514', null, 'a contract version the writer does not read is refused');
select throws_ok($$insert into grant_writer_refs (client_id, workspace_id, input_id, ref_key, kind, claim_type, label, text, text_hash, usable_for)
                   select client_id, workspace_id, input_id, 'fact:-99', 'claim', claim_type, label, text, text_hash, usable_for
                   from grant_writer_refs where input_id = pg_temp.id('second') and ref_key = 'fact:-1'$$,
  '23514', null, 'a ref''s key names its kind');
set local role service_role;
select throws_ok($$select grant_writer_input_seed(ay, jsonb_set(jsonb_set(j, '{origin}', '"phase3"'), '{dataOrigin}', '"live"')) from fx, pk$$,
  '22023', null, 'the seed never writes a live input');
select throws_ok($$select grant_writer_input_seed(al, j) from fx, pk$$, '22023', null, 'a fixture never stands on a live grant');
select throws_ok($$select grant_writer_input_seed(ay, jsonb_set(j, '{packet,big}', to_jsonb(repeat('x', 2000000)))) from fx, pk$$,
  '22023', null, 'a packet over 2,000,000 bytes is refused');
select throws_ok($$select grant_writer_input_seed(-1, j) from pk$$, 'P0002', null, 'an application that does not exist');
select throws_ok($$select grant_writer_input_seed(ay, '[]') from fx$$, '22023', null, 'an input is a JSON object with a packet');
reset role;
select is((select count(*) from grant_writer_inputs where application_id = (select ay from fx)), 0::bigint, 'nothing was written for the refused seeds');

-- ---------------------------------------------------------------- the take (Task 26c, ruling T26a-c)

-- The take is the service role's, with the client and the acting member passed in: a member's own call is refused by permission, and the
-- body checks that the actor reaches the application by grant_writing_start's rule before anything is read. It never takes a fixture: for
-- an actor who reaches Ax (a fixture grant) it refuses GR100. grants_p4_live.test.sql takes a live input through it.
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_writer_input_take(a.client_id, a.id, j, '44444444-4444-4444-4444-444444444444') from fx, pk, grant_applications a where a.id = ax$$,
  '42501', 'permission denied for function grant_writer_input_take', 'staff on the workspace cannot call the take themselves (T26a-c)');
reset role;
create function pg_temp.take(p_actor uuid, p_client_id bigint default null) returns text language plpgsql as $$
begin
  perform public.grant_writer_input_take(coalesce(p_client_id, a.client_id), a.id, pk.j, p_actor) from fx, pk, public.grant_applications a where a.id = fx.ax;
  return 'ok';
exception when others then
  return sqlstate || ' ' || coalesce(nullif(sqlerrm, ''), '');
end $$;
grant execute on function pg_temp.take(uuid, bigint) to service_role;
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
set local role service_role;
select is(pg_temp.take('44444444-4444-4444-4444-444444444444'), 'GR100 The research for this application is not ready for writing.',
  'the service role, for staff on the workspace: a fixture input is never taken (GR100)');
select is(pg_temp.take('11111111-1111-1111-1111-111111111111'), 'GR100 The research for this application is not ready for writing.',
  'for an owner of the agency: GR100 too');
select is(pg_temp.take('66666666-6666-6666-6666-666666666666'), '42501 application not found', 'for staff on another workspace of the client: 42501 first');
select is(pg_temp.take('77777777-7777-7777-7777-777777777777'), '42501 application not found', 'for unassigned staff: 42501');
select is(pg_temp.take('22222222-2222-2222-2222-222222222222'), '42501 application not found', 'for a member of another agency: 42501');
select is(pg_temp.take(null), '42501 application not found', 'with no actor: 42501');
select is(pg_temp.take('44444444-4444-4444-4444-444444444444', (select id from clients where name = 'G')), '42501 application not found',
  'naming another client than the application''s: 42501');
reset role;

-- ---------------------------------------------------------------- who reads (the five-role read test)

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(array[(select count(*) from grant_writer_inputs), (select count(*) from grant_writer_refs)], array[2, 30]::bigint[],
  'an owner of the client''s agency reads both inputs and their refs');
select throws_ok($$insert into grant_writer_refs (client_id, workspace_id, input_id, ref_key, kind, claim_type, label, text, text_hash, usable_for)
                   select client_id, workspace_id, input_id, 'fact:-98', kind, claim_type, label, text, text_hash, usable_for
                   from grant_writer_refs where ref_key = 'fact:-1' limit 1$$, '42501', null, 'members never write refs directly');
select throws_ok($$update grant_writer_inputs set superseded_at = null$$, '42501', null, 'members never change an input');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(array[(select count(*) from grant_writer_inputs), (select count(*) from grant_writer_refs)], array[2, 30]::bigint[],
  'staff on the workspace read them');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is((select count(*) from grant_writer_inputs), 0::bigint, 'staff on another workspace of the same client account read no input');
select is((select count(*) from grant_writer_refs), 0::bigint, 'nor any ref');
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select is((select count(*) from grant_writer_inputs), 0::bigint, 'unassigned staff of the agency read no input');
select is((select count(*) from grant_writer_refs), 0::bigint, 'nor any ref');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is((select count(*) from grant_writer_inputs), 0::bigint, 'a member of another agency reads no input');
select is((select count(*) from grant_writer_refs), 0::bigint, 'nor any ref');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select is((select count(*) from grant_writer_inputs), 0::bigint, 'a session in no agency (a partner) reads no input');
select is((select count(*) from grant_writer_refs), 0::bigint, 'nor any ref');
reset role;
set local role anon;
select throws_ok($$select count(*) from grant_writer_inputs$$, '42501', null, 'anonymous reads no input');
select throws_ok($$select count(*) from grant_writer_refs$$, '42501', null, 'nor any ref');
reset role;

-- ---------------------------------------------------------------- the rows go with their application

delete from grant_applications where id = (select ax from fx);
select is(array[(select count(*) from grant_writer_inputs), (select count(*) from grant_writer_refs)], array[0, 0]::bigint[],
  'deleting the application removes its inputs and refs');

select * from finish();
rollback;
