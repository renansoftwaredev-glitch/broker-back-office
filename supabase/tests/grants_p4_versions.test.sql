begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(72);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Grant writer Phase 4 Task 9 (spec §5.2, §10.1 to §10.4; rulings T6-M9, T7-c): section versions, their cites, information requests and
-- staff saves, with the structural sentence rules run again in SQL. Fixtures (superuser; rolled back): agency 1 with O owner, S1 and S2
-- staff assigned to client F (funding), U staff not assigned; companies X and Y of F, workspace Wx (S1) and Wy (S2); on a fixture grant an
-- application in each, each with a fixture input (Ix carries the refs and quote limits of the structural cases below, Iy two refs of its
-- own) and a proposal (Px confirmed, Py not). Px's sections: narrative (at most 10 words), summary (at most 20 characters), other (no limit);
-- Py's: narrative. Agency 2: O2 owner of client G. P: signed in, member of no agency (the nearest a partner comes).
--
-- The three tables below are shared case tables. tests/unit/grants/writer/sql-twins.test.ts reads each dollar-quoted literal (tags counts,
-- check and words) and checks it: the counts equal tests/fixtures/grants/writer/count-cases.json, the check cases equal the structural
-- cases of check-cases.json (with the refs they cite and the ctx quote limits), and on every word sample bannedIn gives the hit, every
-- pattern of BANNED_WORDS being the first match of some sample, so the SQL word list cannot drift from the TypeScript one. Sync S2 (rulings
-- S2-a, S2-f, S2-g): the promise, odds, rate and award words are Phase 3's (bannedWords, private.grant_banned_words), and their hit is the
-- shortest stretch Phase 3's check refuses; BANNED_WORDS holds only Phase 4's additions.
create temp table counts_t as select $counts$[
    { "name": "a decimal is one word", "paragraphs": [["It is 3.5 percent."]], "words": 4, "characters": 18 },
    { "name": "one space between sentences, one newline between paragraphs", "paragraphs": [["Springfield Food Bank served 1,020 clients.", "It is open."], ["We will train 40 workers."]], "words": 14, "characters": 81 },
    { "name": "an apostrophe splits a word; a symbol is a character but no word", "paragraphs": [["We don't stop.", "Families 👪 served."]], "words": 6, "characters": 33 },
    { "name": "letters with accents are letters", "paragraphs": [["Café naïve façade."]], "words": 3, "characters": 18 },
    { "name": "Japanese words between spaces", "paragraphs": [["日本語 テキスト です。"]], "words": 3, "characters": 12 },
    { "name": "superscripts, fractions, Roman and circled numerals are numbers", "paragraphs": [["Area 5 km² and ½ cup.", "Phase Ⅻ ends; step ① starts."]], "words": 12, "characters": 50 },
    { "name": "grouped digits and a decimal stay one word; a trailing point or comma does not join", "paragraphs": [["Totals: 1,200,000 and 3.5.", "Lists: 1, 2, 3."]], "words": 8, "characters": 42 },
    { "name": "an emoji joined by zero-width joiners is several characters and no word", "paragraphs": [["A family 👨‍👩‍👧 is 3 people."]], "words": 5, "characters": 27 },
    { "name": "hyphens and dashes split words", "paragraphs": [["A well-known K-12 program — 2022–2024."]], "words": 8, "characters": 38 },
    { "name": "a no-break space and a zero-width space split words", "paragraphs": [["one\u00a0two\u200bthree"]], "words": 3, "characters": 13 },
    { "name": "ideographic numerals are numbers", "paragraphs": [["〇 and 二〇二三 and 〡〢"]], "words": 5, "characters": 17 },
    { "name": "an underscore and a curly apostrophe split words", "paragraphs": [["snake_case and it’s"]], "words": 5, "characters": 19 },
    { "name": "a point between a letter and a digit", "paragraphs": [["Item a.5 and 5.a and 1.2.3."]], "words": 7, "characters": 27 },
    { "name": "full-width and Arabic-Indic digits are numbers, joined by a point; no-break spaces split words", "paragraphs": [["Totals １２ and ١٢ and １.５\u00a0per\u00a0site."]], "words": 8, "characters": 34 }
  ]$counts$::jsonb as j;
create temp table chk as select $check${"refs": [
  {"key":"fact:-101","kind":"fact","claimType":"verified_fact","label":"Clients served","usableFor":"fact","text":"Clients served in 2023\nSpringfield Food Bank served 1,020 clients in 2023."},
  {"key":"item:-201","kind":"item","claimType":"historical_pattern","label":"Partners pattern","usableFor":"basis_only","text":"Past awards went to applicants with 3 partners."},
  {"key":"claim:-301","kind":"claim","claimType":"verified_fact","label":"Training objective","usableFor":"plan","text":"We will train 40 health workers by 2027."},
  {"key":"section:-401","kind":"section","claimType":"official_requirement","label":"Reviewer guidance","usableFor":"fact","text":"Reviewer guidance\nReviewers look for a clear plan to reach rural families in every county served."},
  {"key":"section:-402","kind":"section","claimType":"official_requirement","label":"State program page","usableFor":"fact","text":"State program page"},
  {"key":"document:-501","kind":"document","claimType":"document","label":"Business plan","usableFor":"document","text":""}
], "maxQuoteWords": {"section:-401":8,"section:-402":0}, "cases": [
  {"name":"a fact sentence with no cite","sentences":[{"id":1,"text":"The food bank serves the county.","kind":"fact","cites":[]},{"id":2,"text":"This section describes the need.","kind":"framing","cites":[]}],"fails":[{"sentenceId":1,"rules":["cite_missing"]}]},
  {"name":"a cite that is not a ref of the input","sentences":[{"id":1,"text":"The food bank serves the county.","kind":"fact","cites":["fact:-101","fact:-999"]}],"fails":[{"sentenceId":1,"rules":["cite_unknown"]}]},
  {"name":"a budget line that is not in the budget","sentences":[{"id":1,"text":"The request covers outreach staff.","kind":"fact","cites":["budget:-77"]}],"fails":[{"sentenceId":1,"rules":["cite_unknown","cite_missing"]}]},
  {"name":"a fact sentence citing only a pattern","sentences":[{"id":1,"text":"The applicants work with partners.","kind":"fact","cites":["item:-201"]}],"fails":[{"sentenceId":1,"rules":["basis_only_cited","cite_missing"]}]},
  {"name":"a plan sentence citing a pattern beside its plan source","sentences":[{"id":1,"text":"We will work with local partners.","kind":"plan","cites":["claim:-301","item:-201"]}],"fails":[{"sentenceId":1,"rules":["basis_only_cited"]}]},
  {"name":"a customer document cited beside a fact","sentences":[{"id":1,"text":"The food bank serves the county.","kind":"fact","cites":["fact:-101","document:-501"]}],"fails":[{"sentenceId":1,"rules":["basis_only_cited"]}]},
  {"name":"likely to win","sentences":[{"id":1,"text":"This plan is likely to win.","kind":"framing","cites":[]}],"fails":[{"sentenceId":1,"rules":["banned_word"]}]},
  {"name":"an AI vendor's name","sentences":[{"id":1,"text":"This section was drafted with ChatGPT.","kind":"framing","cites":[]}],"fails":[{"sentenceId":1,"rules":["banned_word"]}]},
  {"name":"a quote longer than its item's max_quote_words","sentences":[{"id":1,"text":"The guidance says \"Reviewers look for a clear plan to reach rural families in every county served.\"","kind":"fact","cites":["section:-401"]}],"fails":[{"sentenceId":1,"rules":["quote_too_long"]}]},
  {"name":"a quote within its item's max_quote_words","sentences":[{"id":1,"text":"Reviewers look for “a clear plan to reach rural families”.","kind":"fact","cites":["section:-401"]}],"fails":[]},
  {"name":"a quote from a link_only item","sentences":[{"id":1,"text":"The state page asks for \"a plan\".","kind":"fact","cites":["fact:-101","section:-402"]}],"fails":[{"sentenceId":1,"rules":["link_only_quoted"]}]},
  {"name":"quotes whose words no-break spaces join, one over and one within its limit (a full-width number in it)","sentences":[{"id":1,"text":"The guidance says \"Reviewers\u00a0look\u00a0for\u00a0a\u00a0clear\u00a0plan\u00a0to\u00a0reach\u00a0rural\u00a0families.\"","kind":"fact","cites":["section:-401"]},{"id":2,"text":"Reviewers look for “a\u00a0clear\u00a0plan\u00a0in\u00a0１２\u00a0counties”.","kind":"fact","cites":["section:-401"]}],"fails":[{"sentenceId":1,"rules":["quote_too_long"]}]},
  {"name":"a gap naming two needs","sentences":[{"id":1,"text":"Information needed: the staff count and the audit.","kind":"gap","cites":[],"gap":{"factKey":"employees","docKind":"financial_statement"}}],"fails":[{"sentenceId":1,"rules":["gap_shape"]}]},
  {"name":"a gap naming one need","sentences":[{"id":1,"text":"Information needed: the number of staff.","kind":"gap","cites":[],"gap":{"factKey":"employees"}}],"fails":[]},
  {"name":"a gap naming an unknown fact","sentences":[{"id":1,"text":"Information needed: the founding story.","kind":"gap","cites":[],"gap":{"factKey":"founding_story"}}],"fails":[{"sentenceId":1,"rules":["gap_shape"]}]},
  {"name":"a gap sentence that names no need","sentences":[{"id":1,"text":"Information needed: more detail.","kind":"gap","cites":[]}],"fails":[{"sentenceId":1,"rules":["gap_shape"]}]},
  {"name":"a need on a sentence that is not a gap","sentences":[{"id":1,"text":"The food bank serves the county.","kind":"fact","cites":["fact:-101"],"gap":{"other":"the county map"}}],"fails":[{"sentenceId":1,"rules":["gap_shape"]}]},
  {"name":"a number found only in a pattern","sentences":[{"id":1,"text":"Springfield Food Bank works with 3 partners.","kind":"fact","cites":["fact:-101","item:-201"]}],"fails":[{"sentenceId":1,"rules":["basis_only_cited"]}]}
]}$check$::jsonb as j;
create temp table words_t as select $words$[
    {"text": "Funding is guaranteed.", "hit": "guaranteed"},
    {"text": "GUARANTEES apply.", "hit": "GUARANTEES"},
    {"text": "We will win.", "hit": "will win"},
    {"text": "This plan is likely to win.", "hit": "likely to win"},
    {"text": "Our chances are good.", "hit": "chances"},
    {"text": "A chance to apply.", "hit": "chance"},
    {"text": "The odds favour us.", "hit": "odds"},
    {"text": "éodds", "hit": "odds"},
    {"text": "A high probability.", "hit": "probability"},
    {"text": "Read winning applications.", "hit": "winning applications"},
    {"text": "A successful proposal says so.", "hit": "successful proposal"},
    {"text": "Past winners include us.", "hit": "winners"},
    {"text": "Winnersville", "hit": "Winnersville"},
    {"text": "We will winter here.", "hit": "will winter"},
    {"text": "A 90% success rate.", "hit": "% success"},
    {"text": "The success rate is high.", "hit": "success rate"},
    {"text": "The funding rate was low.", "hit": "funding rate"},
    {"text": "An award rate of one in five.", "hit": "award rate"},
    {"text": "About 20% of proposals are funded.", "hit": "% of proposals"},
    {"text": "Only 20 percent of the applicants were funded.", "hit": "percent of the applicants"},
    {"text": "Approval came within days for 90% of them.", "hit": "Approval came within days for 90%"},
    {"text": "The odds are guaranteed.", "hit": "odds"},
    {"text": "Claude says the odds are good.", "hit": "odds"},
    {"text": "Families 👪 have good odds.", "hit": "odds"},
    {"text": "A 90% 👪 success rate.", "hit": "% 👪 success"},
    {"text": "Drafted with Claude.", "hit": "Claude"},
    {"text": "Anthropic tools", "hit": "Anthropic"},
    {"text": "OpenAI tools", "hit": "OpenAI"},
    {"text": "Written in ChatGPT.", "hit": "ChatGPT"},
    {"text": "GPT-4 text", "hit": "GPT"},
    {"text": "Gemini drafts", "hit": "Gemini"},
    {"text": "A Copilot draft", "hit": "Copilot"},
    {"text": "A co-pilot draft", "hit": "co-pilot"},
    {"text": "AI-generated text", "hit": "AI-generated"},
    {"text": "ai written words", "hit": "ai written"},
    {"text": "It was written by an AI.", "hit": "written by an AI"},
    {"text": "Text generated by AI here.", "hit": "generated by AI"},
    {"text": "Probabilities differ.", "hit": "Probabilities"},
    {"text": "The winner was named.", "hit": "winner"},
    {"text": "95 percent approval", "hit": "percent approval"},
    {"text": "35 per cent of approvals", "hit": "per cent of approvals"},
    {"text": "Approval in 80 percent of cases.", "hit": "Approval in 80 percent"},
    {"text": "Approval came for 35 per cent of them.", "hit": "Approval came for 35 per cent"},
    {"text": "The state approved 95% of last year's applicants.", "hit": "approved 95%"},
    {"text": "Funders approved 90% of requests like ours.", "hit": "approved 90%"},
    {"text": "We were approved 90% of the time.", "hit": "approved 90%"},
    {"text": "It was approved after the budget and a work plan for 25%.", "hit": "approved after the budget and a work plan for 25%"},
    {"text": "Approval 👪 for 35 per cent.", "hit": "Approval 👪 for 35 per cent"},
    {"text": "A guarantor signs.", "hit": null},
    {"text": "The chancellor spoke.", "hit": null},
    {"text": "An oddsmaker", "hit": null},
    {"text": "odds_x", "hit": null},
    {"text": "Claudette wrote it.", "hit": null},
    {"text": "egpt", "hit": null},
    {"text": "AIgenerated", "hit": null},
    {"text": "Winnerton", "hit": null},
    {"text": "35% of households", "hit": null},
    {"text": "Applicants must provide a 20% match.", "hit": null},
    {"text": "The 8.0% rate of total direct costs matches the source. However, the rate agreement and approving agency are missing.", "hit": null},
    {"text": "It was approved after the budget and a work plan for 125%.", "hit": null},
    {"text": "Our success grew.", "hit": null},
    {"text": "The percentage of approvals", "hit": null},
    {"text": "The board approved it.", "hit": null},
    {"text": "Families 👪 served.", "hit": null}
  ]$words$::jsonb as j;
grant select on counts_t, chk, words_t to authenticated, service_role;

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
  values ('grants_gov', 'p4-versions-fixture', 'fixture', 'TEST DATA: A grant', 'https://example.org/test-data/1', 'posted', 'h1');
insert into grant_applications (client_id, workspace_id, opportunity_id, stage)
  select w.client_id, w.id, o.id, 'drafting' from grant_workspaces w join companies k on k.id = w.company_id, grant_opportunities o
  where k.name in ('X', 'Y') and o.source_id = 'p4-versions-fixture'; -- only this test's grant: an integration run may leave seeded ones
-- Ix's packet carries the guidance sections whose quote limits the structural cases use: a limit of 0 is a link_only section
insert into grant_writer_inputs (client_id, workspace_id, application_id, contract_version, origin, data_origin, versions, packet, packet_hash, ai_scope, ai_rule)
  select a.client_id, a.workspace_id, a.id, 'writer-packet/1', 'fixture', 'fixture', '{}',
         case when k.name = 'X' then jsonb_build_object('packet', jsonb_build_object('guidance', jsonb_build_object('examples', '[]'::jsonb,
           'sections', (select jsonb_agg(jsonb_build_object('id', split_part(m.key, ':', 2)::int,
                                                            'licenceStatus', case when m.value = '0' then 'link_only' else 'public_domain_us_gov' end,
                                                            'maxQuoteWords', m.value))
                        from chk, jsonb_each(chk.j -> 'maxQuoteWords') m))))
              else '{}'::jsonb end,
         repeat('a', 64), 'full_drafting', 'allowed'
  from grant_applications a join grant_workspaces w on w.id = a.workspace_id join companies k on k.id = w.company_id;
select set_config('app.grants_seed', 'off', true);
insert into grant_writer_refs (client_id, workspace_id, input_id, ref_key, kind, claim_type, label, text, text_hash, usable_for)
  select i.client_id, i.workspace_id, i.id, r.key, r.kind, r."claimType", r.label, r.text, encode(sha256(convert_to(r.text, 'UTF8')), 'hex'), r."usableFor"
  from grant_writer_inputs i join grant_workspaces w on w.id = i.workspace_id join companies c on c.id = w.company_id and c.name = 'X',
    chk, jsonb_to_recordset(chk.j -> 'refs') r (key text, kind text, "claimType" text, label text, text text, "usableFor" text);
insert into grant_writer_refs (client_id, workspace_id, input_id, ref_key, kind, claim_type, label, text, text_hash, usable_for)
  select i.client_id, i.workspace_id, i.id, v.k, 'fact', 'verified_fact', 'A fact', 'A fact', repeat('b', 64), 'fact'
  from grant_writer_inputs i join grant_workspaces w on w.id = i.workspace_id join companies c on c.id = w.company_id and c.name = 'Y',
    (values ('fact:-101'), ('fact:-999')) v (k);
insert into grant_proposals (client_id, workspace_id, application_id, input_id, data_origin, plan_confirmed_by, plan_confirmed_at, plan_hash)
  select i.client_id, i.workspace_id, i.application_id, i.id, 'fixture',
         case when c.name = 'X' then '44444444-4444-4444-4444-444444444444'::uuid end, case when c.name = 'X' then now() end,
         case when c.name = 'X' then repeat('d', 64) end
  from grant_writer_inputs i join grant_workspaces w on w.id = i.workspace_id join companies c on c.id = w.company_id;
insert into grant_proposal_sections (client_id, workspace_id, proposal_id, position, section_key, title, source_ref_keys, limit_kind, limit_value, limit_ref_key)
  select p.client_id, p.workspace_id, p.id, v.pos, v.k, v.t, array['fact:-101'], v.lk, v.lv, v.lr
  from grant_proposals p join grant_workspaces w on w.id = p.workspace_id join companies c on c.id = w.company_id
  join (values ('X', 1, 'narrative', 'Narrative', 'words', 10, 'item:-1'), ('X', 2, 'summary', 'Summary', 'characters', 20, 'item:-2'),
               ('X', 3, 'other', 'Other', null, null, null), ('Y', 1, 'narrative', 'Narrative', null, null, null)) v (n, pos, k, t, lk, lv, lr)
    on v.n = c.name;

create temp table fx as
with p as (
  select max(p.id) filter (where k.name = 'X') as px, max(p.id) filter (where k.name = 'Y') as py,
         max(p.input_id) filter (where k.name = 'X') as ix, max(p.input_id) filter (where k.name = 'Y') as iy,
         max(p.workspace_id) filter (where k.name = 'X') as wx, max(p.workspace_id) filter (where k.name = 'Y') as wy
  from grant_proposals p join grant_workspaces w on w.id = p.workspace_id join companies k on k.id = w.company_id)
select p.*, (select s.id from grant_proposal_sections s where s.proposal_id = p.px and s.position = 1) as sx1,
       (select s.id from grant_proposal_sections s where s.proposal_id = p.px and s.position = 2) as sx2,
       (select s.id from grant_proposal_sections s where s.proposal_id = p.py) as sy
from p;
grant select on fx to authenticated, service_role;
-- the bodies and trace flags the saves below send
create temp table bd (name text primary key, j jsonb);
grant select on bd to authenticated, service_role;
insert into bd values
  ('b1', '{"paragraphs": [{"sentences": [
             {"id": 1, "text": "Springfield Food Bank served 1,200 clients in 2023.", "kind": "fact", "cites": ["fact:-101", "fact:-999"]},
             {"id": 2, "text": "We will train 40 health workers.", "kind": "plan", "cites": ["claim:-301"]}]},
           {"sentences": [{"id": 3, "text": "Information needed: the number of staff.", "kind": "gap", "cites": [], "gap": {"factKey": "employees"}}]}]}'),
  ('t1', '[{"sentenceId": 1, "rule": "number_untraced", "detail": "Not in the cited sources as the same kind of number (count, amount, percentage, year or date), with the same qualifier: 1,200."}]'),
  ('b2', '{"paragraphs": [{"sentences": [{"id": 1, "text": "Information needed: the number of staff.", "kind": "gap", "cites": [], "gap": {"factKey": "employees"}}]}]}'),
  ('banned', '{"paragraphs": [{"sentences": [{"id": 1, "text": "Funding is guaranteed.", "kind": "framing", "cites": []}]}]}'),
  ('short', '{"paragraphs": [{"sentences": [{"id": 1, "text": "This section describes the need.", "kind": "framing", "cites": []}]}]}');
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
create function pg_temp.b(p_name text) returns jsonb language sql as $$ select j from bd where name = p_name $$;
grant execute on function pg_temp.as_user(text), pg_temp.b(text) to authenticated, service_role;

-- ---------------------------------------------------------------- the tables and their functions

select is((select array_agg(c.relrowsecurity order by c.relname) from pg_class c
           where c.oid in ('public.grant_section_versions'::regclass, 'public.grant_section_cites'::regclass, 'public.grant_writer_requests'::regclass)),
  array[true, true, true], 'row-level security is on for the three tables');
select is(array(select table_name || ':' || grantee || ':' || privilege_type from information_schema.role_table_grants
                where table_schema = 'public' and table_name in ('grant_section_versions', 'grant_section_cites', 'grant_writer_requests')
                  and grantee in ('anon', 'authenticated', 'service_role') order by 1),
  array['grant_section_cites:authenticated:SELECT', 'grant_section_cites:service_role:SELECT', 'grant_section_versions:authenticated:SELECT',
        'grant_section_versions:service_role:SELECT', 'grant_writer_requests:authenticated:SELECT', 'grant_writer_requests:service_role:SELECT'],
  'members and the service role may only select');
select is(array[has_function_privilege('authenticated', 'public.grant_section_version_save(bigint, jsonb, text, bigint, jsonb)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_writer_request_add(bigint, jsonb, text)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_writer_request_set(bigint, text, text)', 'execute'),
                has_function_privilege('anon', 'public.grant_section_version_save(bigint, jsonb, text, bigint, jsonb)', 'execute'),
                has_function_privilege('anon', 'public.grant_writer_request_add(bigint, jsonb, text)', 'execute'),
                has_function_privilege('service_role', 'public.grant_section_version_save(bigint, jsonb, text, bigint, jsonb)', 'execute'),
                has_function_privilege('service_role', 'public.grant_writer_request_set(bigint, text, text)', 'execute')],
  array[true, true, true, false, false, false, false], 'members execute the three staff writers; anonymous and the service role do not');
select is((select array_agg(p.proname::text order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'private' and p.proname in ('grant_writer_banned', 'grant_writer_counts', 'grant_writer_body_valid', 'grant_writer_gap_ok',
                                                         'grant_writer_body_form_ok', 'grant_writer_quote_limit', 'grant_writer_limit', 'grant_utf16_length',
                                                         'grant_section_versions_kept', 'grant_writer_fact_keys', 'grant_writer_doc_kinds',
                                                         'grant_writer_banned_refuse', 'grant_writer_request_reach', 'grant_js_space', 'grant_js_number')
             and not (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')
                      or has_function_privilege('service_role', p.oid, 'execute'))),
  array['grant_js_number', 'grant_js_space', 'grant_section_versions_kept', 'grant_utf16_length', 'grant_writer_banned', 'grant_writer_banned_refuse', 'grant_writer_body_form_ok',
        'grant_writer_body_valid', 'grant_writer_counts', 'grant_writer_doc_kinds', 'grant_writer_fact_keys', 'grant_writer_gap_ok',
        'grant_writer_limit', 'grant_writer_quote_limit', 'grant_writer_request_reach']::text[],
  'the SQL helpers exist and no API role calls them');

-- ---------------------------------------------------------------- the shared case tables

select is((select jsonb_agg(c.name) from counts_t, jsonb_to_recordset(counts_t.j) c (name text, paragraphs jsonb, words int, characters int),
             lateral private.grant_writer_counts(jsonb_build_object('paragraphs',
               (select jsonb_agg(jsonb_build_object('sentences',
                         (select jsonb_agg(jsonb_build_object('id', t.n, 'text', t.t, 'kind', 'framing', 'cites', '[]'::jsonb) order by t.n)
                          from jsonb_array_elements_text(p.p) with ordinality t (t, n))) order by p.n)
                from jsonb_array_elements(c.paragraphs) with ordinality p (p, n)))) n
           where (n.words, n.characters) is distinct from (c.words, c.characters)), null,
  'private.grant_writer_counts gives every count of count-cases.json, as counts does');
select is((select array[n.words, n.characters] from private.grant_writer_counts('{"paragraphs": []}') n), array[0, 0], 'an empty body counts nothing');
select is((select jsonb_agg(w) from words_t, jsonb_to_recordset(words_t.j) w (text text, hit text)
           where private.grant_writer_banned(w.text) is distinct from w.hit), null,
  'private.grant_writer_banned gives bannedIn''s hit on every sample: Phase 3''s words and each pattern of BANNED_WORDS (T6-M9, S2-a, S2-f, S2-g)');
select is((select array_agg(m[1] order by m[1]) from pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([^'']+)''', 'g') m
           where c.conname = 'grant_facts_field_key_check'),
  (select array_agg(k order by k) from unnest(private.grant_writer_fact_keys()) k), 'a gap names a fact of the fact list');
select is((select array_agg(m[1] order by m[1]) from pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([^'']+)''', 'g') m
           where c.conname = 'grant_documents_kind_check' and m[1] <> 'platform_export'),
  (select array_agg(k order by k) from unnest(private.grant_writer_doc_kinds()) k), 'or a document kind of the upload list (GRANT_DOC_KINDS)');
select is((select jsonb_agg(x.name) from (
             select c ->> 'name' as name,
                    (select coalesce(jsonb_agg(jsonb_build_object('sentenceId', f -> 'sentenceId', 'rule', f -> 'rule') order by fn), '[]')
                     from jsonb_array_elements(private.grant_writer_body_valid(jsonb_build_object('paragraphs', jsonb_build_array(jsonb_build_object('sentences', c -> 'sentences'))),
                                                                               (select ix from fx), (select px from fx))) with ordinality f (f, fn)) as got,
                    (select coalesce(jsonb_agg(jsonb_build_object('sentenceId', e -> 'sentenceId', 'rule', r) order by en, rn), '[]')
                     from jsonb_array_elements(c -> 'fails') with ordinality e (e, en), jsonb_array_elements(e -> 'rules') with ordinality r (r, rn)) as want
             from chk, jsonb_array_elements(chk.j -> 'cases') c) x
           where x.got <> x.want), null,
  'every structural case of check-cases.json gives exactly its structural fails, in checkDraft''s order');
select is(private.grant_writer_body_valid(jsonb_build_object('paragraphs', jsonb_build_array(jsonb_build_object('sentences', chk.j #> '{cases,1,sentences}'))),
                                          (select ix from fx), (select px from fx)),
  '[{"sentenceId": 1, "rule": "cite_unknown", "detail": "Not a source of this research or a line of the budget: fact:-999."}]'::jsonb,
  'a flag says what is wrong in checkDraft''s words') from chk;
select throws_ok($$select private.grant_writer_body_valid('{"paragraphs": [{"sentences": [{"id": 1, "text": "A.", "kind": "framing", "cites": [], "x": 1}]}]}',
                                                         (select ix from fx), (select px from fx))$$, '22023', null, 'a sentence with a key SectionBodySchema does not know: 22023');
select throws_ok($$select private.grant_writer_body_valid('{"paragraphs": [{"sentences": [{"id": 1, "text": "A.", "kind": "framing", "cites": []}]},
                                                                           {"sentences": [{"id": 1, "text": "B.", "kind": "framing", "cites": []}]}]}',
                                                         (select ix from fx), (select px from fx))$$, '22023', null, 'two sentences with one id: 22023');
select throws_ok($$select private.grant_writer_body_valid(jsonb_build_object('paragraphs', jsonb_build_array(jsonb_build_object('sentences',
                     jsonb_build_array(jsonb_build_object('id', 1, 'text', repeat('👪', 601), 'kind', 'framing', 'cites', '[]'::jsonb))))),
                     (select ix from fx), (select px from fx))$$, '22023', null,
  'a text over 1,200 characters as TypeScript counts them (UTF-16), though 601 code points: 22023');

-- ---------------------------------------------------------------- staff saves: refusals

set local role authenticated;
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select throws_ok($$select grant_section_version_save(sx1, pg_temp.b('b1'), 'manual_edit', null, '[]') from fx$$, '42501', null,
  'unassigned staff cannot save: 42501');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$select grant_section_version_save(sx1, pg_temp.b('b1'), 'manual_edit', null, '[]') from fx$$, '42501', null,
  'staff on another workspace cannot: 42501');
select throws_ok($$select grant_section_version_save(sy, pg_temp.b('b1'), 'manual_edit', null, '[]') from fx$$, 'GR103',
  'Confirm the application plan before writing sections.', 'a plan not yet confirmed: GR103');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_section_version_save(sx1, pg_temp.b('banned'), 'manual_edit', null, '[]') from fx$$, 'GR044', null,
  'a staff body with "guaranteed": GR044');
select throws_ok($$select grant_section_version_save(sx1, pg_temp.b('b1'), 'draft', null, '[]') from fx$$, '22023', null,
  'staff save only a hand edit or a revert: 22023');
select throws_ok($$select grant_section_version_save(sx1, pg_temp.b('b1'), 'manual_edit', null,
                     '[{"sentenceId": 1, "rule": "cite_missing", "detail": "A fact sentence needs a verified source or a budget line."}]') from fx$$,
  '22023', null, 'a structural flag passed in (SQL sets those): 22023');
select throws_ok($$select grant_section_version_save(sx1, pg_temp.b('b1'), 'manual_edit', null, '[{"sentenceId": 9, "rule": "name_untraced", "detail": "Acme."}]') from fx$$,
  '22023', null, 'a trace flag for a sentence the body does not hold: 22023');
reset role;
select is((select count(*) from grant_section_versions), 0::bigint, 'no refused save wrote a version');

-- ---------------------------------------------------------------- staff saves

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_section_version_save(sx1, pg_temp.b('b1'), 'manual_edit', null, pg_temp.b('t1')) from fx$$, 'assigned staff save a section');
reset role;
create temp table v1 as select v.* from grant_section_versions v where v.section_id = (select sx1 from fx);
grant select on v1 to authenticated, service_role;
select is((select array[v.version_no::text, v.action, v.author_kind, v.created_by::text, (v.input_id = (select ix from fx))::text, (v.parent_version_id is null)::text,
                        v.word_count::text, v.char_count::text, v.over_limit::text, v.dropped::text] from v1 v),
  array['1', 'manual_edit', 'staff', '44444444-4444-4444-4444-444444444444', 'true', 'true', '20', '125', 'true', '0'],
  'version 1: a staff hand edit against the proposal''s input, counted in SQL, over its 10-word limit');
select is((select v.body_hash from v1 v), (select encode(sha256(convert_to(private.grant_json_canonical(v.body), 'UTF8')), 'hex') from v1 v),
  'body_hash is the sha-256 of the body''s canonical JSON');
select is((select jsonb_agg(jsonb_build_object('sentenceId', f -> 'sentenceId', 'rule', f -> 'rule')) from v1 v, jsonb_array_elements(v.flags) f),
  '[{"sentenceId": 1, "rule": "cite_unknown"}, {"sentenceId": 1, "rule": "number_untraced"}]'::jsonb,
  'flags: the structural ones from SQL and the trace flag from TypeScript, in rule order');
select is((select array_agg(c.sentence_id || ':' || c.ref_key order by c.sentence_id, c.ref_key) from grant_section_cites c where c.version_id = (select id from v1)),
  array['1:fact:-101', '2:claim:-301'], 'a cite row for each source of the input a sentence names; a key of no ref has none');
select is((select current_version_id from grant_proposal_sections where id = (select sx1 from fx)), (select id from v1), 'the section points at its new version');
select is((select array_agg(array[r.needed_fact_key, r.question, r.status, r.created_by::text]) from grant_writer_requests r where r.section_id = (select sx1 from fx)),
  array[array['employees', 'Information needed: the number of staff.', 'open', '44444444-4444-4444-4444-444444444444']],
  'the gap sentence opens one request for what it needs');
select is((select count(*) from audit_log where action = 'grant_section.save' and object_id = (select sx1 from fx)::text), 1::bigint, 'the save is audited');

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_section_version_save(sx1, pg_temp.b('b2'), 'manual_edit', null, '[]') from fx$$, '40001',
  'This section changed while you were editing. Open it again.', 'a save from a page read before version 1: 40001');
select lives_ok($$select grant_section_version_save(sx1, pg_temp.b('b2'), 'manual_edit', (select id from v1), '[]') from fx$$, 'a save on top of version 1');
reset role;
select is((select array[v.version_no::text, (v.parent_version_id = (select id from v1))::text, v.word_count::text, v.over_limit::text, v.flags::text]
           from grant_section_versions v where v.section_id = (select sx1 from fx) and v.version_no = 2),
  array['2', 'true', '6', 'false', '[]'], 'version 2: the next number, its parent, within the limit');
select is((select count(*) from grant_writer_requests r where r.section_id = (select sx1 from fx)), 1::bigint,
  'the same need again opens no second request while one is open');

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_section_version_save(sx1, pg_temp.b('b2'), 'revert', (select id from v1), '[]') from fx$$, '22023', null,
  'a revert takes no body (it copies the named version): 22023');
select lives_ok($$select grant_section_version_save(sx2, pg_temp.b('short'), 'manual_edit', null, '[]') from fx$$, 'a save on the summary');
select throws_ok($$select grant_section_version_save(sx1, null, 'revert', (select max(id) from grant_section_versions where section_id = sx2), '[]') from fx$$,
  '22023', null, 'a revert to a version of another section: 22023');
select lives_ok($$select grant_section_version_save(sx1, null, 'revert', (select id from v1), pg_temp.b('t1')) from fx$$, 'staff go back to version 1');
reset role;
select is((select array[v.version_no::text, v.action, (v.parent_version_id = (select id from v1))::text, (v.body = (select body from v1))::text,
                        (select count(*) from grant_section_cites c where c.version_id = v.id)::text]
           from grant_section_versions v where v.section_id = (select sx1 from fx) and v.version_no = 3),
  array['3', 'revert', 'true', 'true', '2'], 'version 3 copies version 1''s body as a new number, with its cites');
select is((select count(*) from audit_log where action = 'grant_section.revert' and object_id = (select sx1 from fx)::text), 1::bigint, 'the revert is audited');
select is((select array[v.char_count::text, v.over_limit::text] from grant_section_versions v where v.section_id = (select sx2 from fx)),
  array['32', 'true'], 'a characters limit compares the characters');
select throws_ok($$update grant_proposal_sections set current_version_id = (select max(id) from grant_section_versions where section_id = (select sx2 from fx))
                   where id = (select sx1 from fx)$$, '23503', null, 'a section''s current version is one of its own');

-- ---------------------------------------------------------------- the cites' keys (superuser)

select throws_ok($$insert into grant_section_cites (client_id, workspace_id, version_id, input_id, sentence_id, ref_key)
                   select v.client_id, v.workspace_id, v.id, v.input_id, 1, 'fact:-999' from v1 v$$, '23503', null,
  'a cite to a ref only another input has: 23503');
select throws_ok($$insert into grant_section_cites (client_id, workspace_id, version_id, input_id, sentence_id, ref_key)
                   select v.client_id, v.workspace_id, v.id, (select iy from fx), 9, 'fact:-101' from v1 v$$, '23503', null,
  'a cite to a ref of an input that is not its version''s: 23503');
select throws_ok($$insert into grant_section_cites (client_id, workspace_id, version_id, input_id, sentence_id, ref_key)
                   select v.client_id, (select wy from fx), v.id, (select iy from fx), 9, 'fact:-101' from v1 v$$, '23503', null,
  'a cite to another workspace''s input: 23503');
select throws_ok($$insert into grant_section_cites (client_id, workspace_id, version_id, input_id, sentence_id, ref_key, budget_line_id)
                   select v.client_id, v.workspace_id, v.id, v.input_id, 1, null, 5 from v1 v$$, '23503', null,
  'a budget line cite names a line of the workspace''s budget (Task 14, T9-a: the key replaced the null check): 23503');

-- ---------------------------------------------------------------- versions are never changed or deleted

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$update grant_section_versions set over_limit = false$$, '42501', null, 'members cannot update a version');
select throws_ok($$delete from grant_section_versions$$, '42501', null, 'or delete one');
reset role;
set local role service_role;
select throws_ok($$update grant_section_versions set over_limit = false$$, '42501', null, 'nor can the service role update one');
select throws_ok($$delete from grant_section_versions$$, '42501', null, 'or delete one');
reset role;
select throws_ok($$update grant_section_versions set over_limit = false where id = (select id from v1)$$, '42501',
  'Section versions are never changed or deleted.', 'the trigger refuses an update by any role, the writers'' owner included');
select throws_ok($$delete from grant_section_versions where id = (select id from v1)$$, '42501',
  'Section versions are never changed or deleted.', 'and a delete');

-- ---------------------------------------------------------------- information requests

set local role authenticated;
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select throws_ok($$select grant_writer_request_add(sx1, '{"docKind": "financial_statement"}', 'Send the last audited statements.') from fx$$, '42501', null,
  'unassigned staff cannot ask: 42501');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_writer_request_add(sx1, '{"docKind": "financial_statement", "factKey": "employees"}', 'Send both.') from fx$$, '22023', null,
  'a request names exactly one need: 22023');
select throws_ok($$select grant_writer_request_add(sx1, '{"docKind": "financial_statement"}', 'This raises your chances.') from fx$$, 'GR044', null,
  'a question with an odds word: GR044');
select lives_ok($$select grant_writer_request_add(sx1, '{"docKind": "financial_statement"}', 'Send the last audited statements.') from fx$$,
  'assigned staff ask for missing information');
reset role;
create temp table rq as select r.* from grant_writer_requests r where r.needed_doc_kind = 'financial_statement';
grant select on rq to authenticated;
select is((select array[r.proposal_id = (select px from fx), r.section_id = (select sx1 from fx), r.status = 'open', r.created_by = '44444444-4444-4444-4444-444444444444']
           from rq r), array[true, true, true, true], 'the request is open on the section''s proposal');
select is((select count(*) from audit_log where action = 'grant_writer_request.add'), 1::bigint, 'the request is audited');
set local role authenticated;
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select throws_ok($$select grant_writer_request_set((select id from rq), 'answered', 'Sent on Monday.')$$, '42501', null,
  'staff on another workspace cannot answer it: 42501');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_writer_request_set((select id from rq), 'answered', null)$$, '22023', null, 'an answer needs a note: 22023');
select throws_ok($$select grant_writer_request_set((select id from rq), 'closed', null)$$, '22023', null, 'a status of another list: 22023');
select lives_ok($$select grant_writer_request_set((select id from rq), 'answered', 'The client sent them on Monday.')$$, 'staff mark the request answered');
reset role;
select is((select array[r.status, r.answered_note, (select count(*) from audit_log where action = 'grant_writer_request.set')::text]
           from grant_writer_requests r where r.id = (select id from rq)),
  array['answered', 'The client sent them on Monday.', '1'], 'the answer and its note are kept, and audited');

-- ---------------------------------------------------------------- who reads (the five-role read test)

create function pg_temp.seen() returns bigint[] language sql as $$
  select array[(select count(*) from public.grant_section_versions where workspace_id = (select wx from fx)),
               (select count(*) from public.grant_section_cites where workspace_id = (select wx from fx)),
               (select count(*) from public.grant_writer_requests where workspace_id = (select wx from fx))]
$$;
grant execute on function pg_temp.seen() to authenticated, anon;
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select is(pg_temp.seen(), array[4, 4, 2]::bigint[], 'an owner reads every version, cite and request of the agency');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.seen(), array[4, 4, 2]::bigint[], 'staff on the workspace read its versions, cites and requests');
select pg_temp.as_user('66666666-6666-6666-6666-666666666666');
select is(pg_temp.seen(), array[0, 0, 0]::bigint[], 'staff on another workspace of the client read none of them');
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select is(pg_temp.seen(), array[0, 0, 0]::bigint[], 'unassigned staff of the agency read none');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is(pg_temp.seen(), array[0, 0, 0]::bigint[], 'a member of another agency reads none');
select pg_temp.as_user('33333333-3333-3333-3333-333333333333');
select is(pg_temp.seen(), array[0, 0, 0]::bigint[], 'a session in no agency (a partner) reads none');
reset role;
set local role anon;
select throws_ok($$select count(*) from grant_section_versions$$, '42501', null, 'anonymous reads none');
reset role;

-- ---------------------------------------------------------------- a client's removal takes its versions

select lives_ok($$delete from grant_workspaces where id = (select wx from fx)$$, 'removing a workspace cascades into its versions');
select is((select count(*) from grant_section_versions), 0::bigint, 'and they go with it');

select * from finish();
rollback;
