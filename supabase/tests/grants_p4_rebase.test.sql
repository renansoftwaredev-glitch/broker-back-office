begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id.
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

-- Grant writer Phase 4 Task 12 (spec §10.6): new research during writing. Fixtures (superuser; rolled back): agency 1 with O owner, S staff
-- assigned to client F (funding) and its workspace W, U staff not assigned; a fixture grant and an application at drafting with input A
-- (refs fact:-101, claim:-301, fact:-103, item:-1, the Narrative's 500-word limit) and a confirmed proposal P on it, sections Narrative
-- (source fact:-101, criterion claim:-301, limit item:-1), Summary (source claim:-301) and Other (source fact:-103). S writes Narrative
-- (citing fact:-101, claim:-301 with budget:7, and fact:-103) and Summary (claim:-301) by hand on A. Then input B supersedes A: fact:-101
-- has a new text, claim:-301 the same, fact:-103 is gone, fact:-104 is new, and item:-1 states 600 words.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('44444444-4444-4444-4444-444444444444'),
  ('77777777-7777-7777-7777-777777777777');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a,
    (values ('11111111-1111-1111-1111-111111111111', 'owner'), ('44444444-4444-4444-4444-444444444444', 'staff'),
            ('77777777-7777-7777-7777-777777777777', 'staff')) v (u, r);
insert into clients (agency_id, name, pack_key) select id, 'F', 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients;
insert into companies (client_id, name) select id, 'X' from clients;
insert into grant_workspaces (client_id, company_id) select client_id, id from companies;
insert into grant_workspace_staff (client_id, workspace_id, user_id) select client_id, id, '44444444-4444-4444-4444-444444444444' from grant_workspaces;
select set_config('app.grants_seed', 'on', true);
insert into grant_opportunities (source_key, source_id, data_origin, title, official_url, source_status, content_hash)
  values ('grants_gov', 'p4-rebase-fixture', 'fixture', 'TEST DATA: A grant', 'https://example.org/test-data/p4r', 'posted', 'h1');
insert into grant_applications (client_id, workspace_id, opportunity_id, stage)
  select w.client_id, w.id, o.id, 'drafting' from grant_workspaces w, grant_opportunities o where o.source_id = 'p4-rebase-fixture';
insert into grant_writer_inputs (client_id, workspace_id, application_id, contract_version, origin, data_origin, versions, packet, packet_hash, ai_scope, ai_rule)
  select a.client_id, a.workspace_id, a.id, 'writer-packet/1', 'fixture', 'fixture', '{}',
         '{"packet": {"requirements": {"submission": [{"id": -1, "value": {"kind": "word_limit", "number": 500, "unit": "words"}}]}}}',
         repeat('a', 64), 'full_drafting', 'allowed'
  from grant_applications a;
select set_config('app.grants_seed', 'off', true);
insert into grant_writer_refs (client_id, workspace_id, input_id, ref_key, kind, claim_type, label, text, text_hash, usable_for)
  select i.client_id, i.workspace_id, i.id, v.k, split_part(v.k, ':', 1), v.ct, v.t, v.t, v.h, v.u from grant_writer_inputs i,
    (values ('fact:-101', 'verified_fact', 'Springfield Food Bank served 1,020 clients in 2023.', repeat('1', 64), 'fact'),
            ('claim:-301', 'reasonable_analysis', 'We will train 40 health workers.', repeat('2', 64), 'plan'),
            ('fact:-103', 'verified_fact', 'The food bank opened in 1998.', repeat('3', 64), 'fact'),
            ('item:-1', 'official_requirement', 'The Narrative may not exceed 500 words.', repeat('6', 64), 'fact')) v (k, ct, t, h, u);
insert into grant_proposals (client_id, workspace_id, application_id, input_id, data_origin, plan_confirmed_by, plan_confirmed_at, plan_hash)
  select i.client_id, i.workspace_id, i.application_id, i.id, 'fixture', '44444444-4444-4444-4444-444444444444', now(), repeat('d', 64) from grant_writer_inputs i;
insert into grant_proposal_sections (client_id, workspace_id, proposal_id, position, section_key, title, source_ref_keys, criterion_ref_keys, limit_kind,
                                     limit_value, limit_ref_key)
  select p.client_id, p.workspace_id, p.id, v.pos, v.k, v.t, v.src, v.crit, v.lk, v.lv, v.lr from grant_proposals p,
    (values (1, 'narrative', 'Narrative', array['fact:-101'], array['claim:-301'], 'words', 500, 'item:-1'),
            (2, 'summary', 'Summary', array['claim:-301'], '{}'::text[], null, null, null),
            (3, 'other', 'Other', array['fact:-103'], '{}'::text[], null, null, null)) v (pos, k, t, src, crit, lk, lv, lr);

create temp table fx as
select p.id as px, p.input_id as ia, p.client_id as cx, p.application_id as ax, p.workspace_id as wx,
       (select s.id from grant_proposal_sections s where s.proposal_id = p.id and s.position = 1) as s1,
       (select s.id from grant_proposal_sections s where s.proposal_id = p.id and s.position = 2) as s2,
       (select s.id from grant_proposal_sections s where s.proposal_id = p.id and s.position = 3) as s3
from grant_proposals p;
grant select on fx to authenticated, service_role;
create temp table bd (name text primary key, j jsonb);
grant select on bd to authenticated, service_role;
insert into bd values
  -- Narrative as written on A
  ('n1', '{"paragraphs": [{"sentences": [
             {"id": 1, "text": "Springfield Food Bank served 1,020 clients in 2023.", "kind": "fact", "cites": ["fact:-101"]},
             {"id": 2, "text": "We will train 40 health workers.", "kind": "plan", "cites": ["claim:-301", "budget:7"]},
             {"id": 3, "text": "The food bank opened in 1998.", "kind": "fact", "cites": ["fact:-103"]}]}]}'),
  -- rebaseBody's answer on B: fact:-101 (new text) and fact:-103 (gone) taken out; claim:-301 (same text) and the budget line carried
  ('n2', '{"paragraphs": [{"sentences": [
             {"id": 1, "text": "Springfield Food Bank served 1,020 clients in 2023.", "kind": "fact", "cites": []},
             {"id": 2, "text": "We will train 40 health workers.", "kind": "plan", "cites": ["claim:-301", "budget:7"]},
             {"id": 3, "text": "The food bank opened in 1998.", "kind": "fact", "cites": []}]}]}'),
  -- fact:-103 kept: a ref of A only
  ('only_a', '{"paragraphs": [{"sentences": [
             {"id": 1, "text": "Springfield Food Bank served 1,020 clients in 2023.", "kind": "fact", "cites": []},
             {"id": 2, "text": "We will train 40 health workers.", "kind": "plan", "cites": ["claim:-301", "budget:7"]},
             {"id": 3, "text": "The food bank opened in 1998.", "kind": "fact", "cites": ["fact:-103"]}]}]}'),
  -- fact:-101 kept although its text changed
  ('changed_kept', '{"paragraphs": [{"sentences": [
             {"id": 1, "text": "Springfield Food Bank served 1,020 clients in 2023.", "kind": "fact", "cites": ["fact:-101"]},
             {"id": 2, "text": "We will train 40 health workers.", "kind": "plan", "cites": ["claim:-301", "budget:7"]},
             {"id": 3, "text": "The food bank opened in 1998.", "kind": "fact", "cites": []}]}]}'),
  -- the right cites, but a sentence reworded
  ('reworded', '{"paragraphs": [{"sentences": [
             {"id": 1, "text": "Springfield Food Bank served 1,020 clients in 2023.", "kind": "fact", "cites": []},
             {"id": 2, "text": "We will train 41 health workers.", "kind": "plan", "cites": ["claim:-301", "budget:7"]},
             {"id": 3, "text": "The food bank opened in 1998.", "kind": "fact", "cites": []}]}]}'),
  -- n2 with sentence 3 reworded by hand, sentence 1 left as it was
  ('n3', '{"paragraphs": [{"sentences": [
             {"id": 1, "text": "Springfield Food Bank served 1,020 clients in 2023.", "kind": "fact", "cites": []},
             {"id": 2, "text": "We will train 40 health workers.", "kind": "plan", "cites": ["claim:-301", "budget:7"]},
             {"id": 3, "text": "The food bank opened its doors in 1998.", "kind": "fact", "cites": []}]}]}'),
  ('summary', '{"paragraphs": [{"sentences": [{"id": 1, "text": "We will train 40 health workers.", "kind": "plan", "cites": ["claim:-301"]}]}]}'),
  ('short', '{"paragraphs": [{"sentences": [{"id": 1, "text": "This section describes the need.", "kind": "framing", "cites": []}]}]}');
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
create function pg_temp.b(p_name text) returns jsonb language sql as $$ select j from bd where name = p_name $$;
create function pg_temp.changed(p_ids int[]) returns jsonb language sql as $$
  select coalesce(jsonb_agg(jsonb_build_object('sentenceId', i, 'rule', 'source_changed', 'detail', 'The research changed: a source changed.') order by i), '[]')
  from unnest(p_ids) i
$$;
create function pg_temp.current(p_section bigint) returns bigint language sql as $$
  select s.current_version_id from public.grant_proposal_sections s where s.id = p_section
$$;
grant execute on function pg_temp.as_user(text), pg_temp.b(text), pg_temp.changed(int[]), pg_temp.current(bigint) to authenticated, service_role;

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select grant_section_version_save(s1, pg_temp.b('n1'), 'manual_edit', null, '[]'), grant_section_version_save(s2, pg_temp.b('summary'), 'manual_edit', null, '[]')
from fx;
reset role;
create temp table v1 as select v.id, v.section_id from grant_section_versions v;
grant select on v1 to authenticated, service_role;

-- ---------------------------------------------------------------- who may call

select is(array[has_function_privilege('authenticated', 'public.grant_section_rebase(bigint, jsonb, jsonb)', 'execute'),
                has_function_privilege('service_role', 'public.grant_section_rebase(bigint, jsonb, jsonb)', 'execute'),
                has_function_privilege('anon', 'public.grant_section_rebase(bigint, jsonb, jsonb)', 'execute'),
                has_function_privilege('authenticated', 'public.grant_writing_input_move(bigint)', 'execute'),
                has_function_privilege('service_role', 'public.grant_writing_input_move(bigint)', 'execute'),
                has_function_privilege('anon', 'public.grant_writing_input_move(bigint)', 'execute')],
  array[true, false, false, true, false, false], 'members move the writing and rebase sections; no other role does');
select is((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'private' and p.proname in ('grant_writer_rebase', 'grant_writer_rebase_flagged')
             and not (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')
                      or has_function_privilege('service_role', p.oid, 'execute'))),
  2::bigint, 'the rebase twin and its flag check exist and no API role calls them');

-- ---------------------------------------------------------------- the research is current: nothing to move

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select grant_writing_input_move(ax) from fx), (select ia from fx), 'research still current: the move returns the proposal''s input');
select throws_ok($$select grant_section_rebase(s1, pg_temp.b('n1'), '[]') from fx$$, '22023', 'This section has no text on earlier research to move.',
  'a section on the proposal''s research: nothing to rebase (22023)');
reset role;
select is((select count(*) from audit_log where action = 'grant_writing.input_move'), 0::bigint, 'a move that changes nothing is not audited');

-- ---------------------------------------------------------------- new research (input B supersedes A)

select set_config('app.grants_seed', 'on', true);
update grant_writer_inputs set superseded_at = now() where id = (select ia from fx);
insert into grant_writer_inputs (client_id, workspace_id, application_id, contract_version, origin, data_origin, versions, packet, packet_hash, ai_scope, ai_rule)
  select client_id, workspace_id, application_id, 'writer-packet/1', 'fixture', 'fixture', '{}',
         '{"packet": {"requirements": {"submission": [{"id": -1, "value": {"kind": "word_limit", "number": 600, "unit": "words"}}]}}}',
         repeat('b', 64), 'full_drafting', 'allowed'
  from grant_writer_inputs where id = (select ia from fx);
select set_config('app.grants_seed', 'off', true);
alter table fx add column ib bigint;
update fx set ib = (select i.id from grant_writer_inputs i where i.application_id = fx.ax and i.superseded_at is null);
update grant_writer_inputs set superseded_by = (select ib from fx) where id = (select ia from fx);
insert into grant_writer_refs (client_id, workspace_id, input_id, ref_key, kind, claim_type, label, text, text_hash, usable_for)
  select fx.cx, fx.wx, fx.ib, v.k, split_part(v.k, ':', 1), v.ct, v.t, v.t, v.h, v.u from fx,
    (values ('fact:-101', 'verified_fact', 'Springfield Food Bank served 1,240 clients in 2024.', repeat('4', 64), 'fact'),
            ('claim:-301', 'reasonable_analysis', 'We will train 40 health workers.', repeat('2', 64), 'plan'),
            ('fact:-104', 'verified_fact', 'The food bank has 12 staff.', repeat('5', 64), 'fact'),
            ('item:-1', 'official_requirement', 'The Narrative may not exceed 600 words.', repeat('7', 64), 'fact')) v (k, ct, t, h, u);

-- ---------------------------------------------------------------- stale requests end with the research-changed words

-- a section asked to be written and one asked for notes, as their jobs leave them before they run
update grant_proposal_sections set write_requested_at = now(), write_requested_by = '44444444-4444-4444-4444-444444444444' where id = (select s2 from fx);
update grant_proposal_sections set notes_requested_at = now(), notes_requested_by = '44444444-4444-4444-4444-444444444444' where id = (select s3 from fx);
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_writing_input_move(ax) from fx$$, '55000', null, 'a section still being written on the old research: the move waits (55000)');
reset role;
insert into grant_writing_runs (client_id, workspace_id, application_id, proposal_id, section_id, workflow, prompt_version, outcome, error_code)
  select fx.cx, fx.wx, fx.ax, fx.px, fx.s3, 'plan', 'plan-1', 'stale', 'GR101' from fx;
set local role service_role;
select grant_section_write_end(cx, s2, 'stale'), grant_plan_notes_save(s3, null, (select max(id) from grant_writing_runs)) from fx;
reset role;
select is((select array_agg(coalesce(s.write_error, '-') || ' ' || coalesce(s.notes_error, '-') || ' ' || (s.write_requested_at is null and s.notes_requested_at is null)
                            order by s.position)
           from grant_proposal_sections s where s.proposal_id = (select px from fx)),
  array['- - true', 'stale - true', '- stale true'], 'the write request ends stale, and the notes request ends stale through its stale run');
select is((select array_agg(n.text order by n.engine_key) from notifications n where n.engine_key like 'grant_section_write:%' or n.engine_key like 'grant_plan_notes:%'),
  array['Some plan notes for TEST DATA: A grant were not written. The research changed. Take the new research to go on.',
        'Section Summary was not written. The research changed. Take the new research to go on.'],
  'the requester is told the research changed, in the fixed words');

-- ---------------------------------------------------------------- moving the writing onto B

set local role authenticated;
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select throws_ok($$select grant_writing_input_move(ax) from fx$$, '42501', null, 'unassigned staff cannot move the writing: 42501');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_section_rebase(s1, pg_temp.b('n2'), pg_temp.changed('{1,3}')) from fx$$, '22023', 'This section has no text on earlier research to move.',
  'before the move the section is on the proposal''s research: nothing to rebase (22023)');
select is((select grant_writing_input_move(ax) from fx), (select ib from fx), 'assigned staff move the writing onto the current input');
select is((select grant_writing_input_move(ax) from fx), (select ib from fx), 'the same call again returns it');
reset role;
select is((select array[(p.input_id = fx.ib)::text, (select count(*) from audit_log a where a.action = 'grant_writing.input_move')::text,
                        (select (a.before ->> 'input_id' = fx.ia::text and a.after ->> 'input_id' = fx.ib::text)::text || ' ' || (a.after - 'input_id')::text
                         from audit_log a where a.action = 'grant_writing.input_move')]
           from grant_proposals p, fx where p.id = fx.px),
  array['true', '1', 'true {"limits": 1, "plan_changed_refs": 3, "confirmation_cleared": true}'], 'the proposal is on B, audited once from A to B');
select is((select array_agg(n.user_id::text || ' ' || n.text || ' ' || n.link) from notifications n where n.engine_key like 'grant_writing_input:%'),
  (select array['44444444-4444-4444-4444-444444444444 The writing for TEST DATA: A grant now uses new research. Sentences whose source changed are marked. '
                || 'Some sources of the plan changed: check the plan and confirm it again. /clients/' || cx || '/grants/applications/' || ax || '/writing'] from fx),
  'the workspace''s staff are told, with the plan to check and a link to the Writing page');

-- ruling T12-b: the plan's keys B dropped or changed are listed and its confirmation goes; the limit follows B; keys that carry stay
select is((select p.plan_changed_refs from grant_proposals p, fx where p.id = fx.px),
  (select jsonb_build_array(jsonb_build_object('sectionId', s1, 'refKey', 'fact:-101', 'change', 'changed'),
                            jsonb_build_object('sectionId', s1, 'refKey', 'item:-1', 'change', 'changed'),
                            jsonb_build_object('sectionId', s3, 'refKey', 'fact:-103', 'change', 'missing')) from fx),
  'changed and missing keys listed for the Plan page, in plan order; claim:-301 carried and is not');
select is((select array[(p.plan_confirmed_at is null and p.plan_confirmed_by is null and p.plan_hash is null)::text,
                        (select string_agg(s.title || ' ' || coalesce(s.limit_kind || ' ' || s.limit_value || ' ' || s.limit_ref_key, '-') || ' '
                                           || array_to_string(s.source_ref_keys || s.criterion_ref_keys, ','), '; ' order by s.position)
                         from grant_proposal_sections s where s.proposal_id = p.id)]
           from grant_proposals p, fx where p.id = fx.px),
  array['true', 'Narrative words 600 item:-1 fact:-101,claim:-301; Summary - claim:-301; Other - fact:-103'],
  'the plan is no longer confirmed, the limit is B''s 600 words, and every key stays for staff to check');

-- ---------------------------------------------------------------- rebasing (whatever the plan's confirmation)

set local role authenticated;
select pg_temp.as_user('77777777-7777-7777-7777-777777777777');
select throws_ok($$select grant_section_rebase(s1, pg_temp.b('n2'), pg_temp.changed('{1,3}')) from fx$$, '42501', null, 'unassigned staff cannot rebase: 42501');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_section_rebase(s3, pg_temp.b('short'), '[]') from fx$$, '22023', 'This section has no text on earlier research to move.', 'a section with no text: 22023');
select throws_ok($$select grant_section_rebase(s1, pg_temp.b('only_a'), pg_temp.changed('{1}')) from fx$$, 'GR117',
  'This source is not part of the research this text was written from.', 'a cite of a ref only in A: GR117');
select throws_ok($$select grant_section_rebase(s1, pg_temp.b('changed_kept'), pg_temp.changed('{3}')) from fx$$, '22023',
  'This is not the section''s current text with its changed sources taken out. Open it again.', 'a cite whose text changed kept: 22023');
select throws_ok($$select grant_section_rebase(s1, pg_temp.b('reworded'), pg_temp.changed('{1,3}')) from fx$$, '22023',
  'This is not the section''s current text with its changed sources taken out. Open it again.', 'a sentence reworded on the way: 22023');
select throws_ok($$select grant_section_rebase(s1, pg_temp.b('n2'), pg_temp.changed('{1}')) from fx$$, '22023',
  'This is not the section''s current text with its changed sources taken out. Open it again.', 'a sentence that lost a cite with no source_changed flag: 22023');
select throws_ok($$select grant_section_rebase(s1, pg_temp.b('n2'), pg_temp.changed('{1,2,3}')) from fx$$, '22023',
  'This is not the section''s current text with its changed sources taken out. Open it again.', 'a source_changed flag on a sentence that lost none: 22023');
select lives_ok($$select grant_section_rebase(s1, pg_temp.b('n2'), pg_temp.changed('{1,3}')) from fx$$,
  'rebaseBody''s body and flags: saved, with the plan not yet confirmed again');
reset role;
create temp table v2 as select v.* from grant_section_versions v where v.id = pg_temp.current((select s1 from fx));
grant select on v2 to authenticated, service_role;
select is((select array[v.version_no::text, v.action, v.author_kind, v.ai_derived::text, (v.input_id = fx.ib)::text,
                        (v.parent_version_id = (select id from v1 where section_id = fx.s1))::text, (v.created_by = '44444444-4444-4444-4444-444444444444')::text,
                        (v.body = pg_temp.b('n2'))::text]
           from v2 v, fx),
  array['2', 'rebase', 'staff', 'false', 'true', 'true', 'true', 'true'],
  'version 2: a rebase on B on top of version 1, by the staff member, hand-written as its parent was');
select is((select jsonb_path_query_array(flags, '$[*].sentenceId')::text || ' ' || jsonb_path_query_array(flags, '$[*].rule')::text from v2),
  '[1, 1, 2, 3, 3] ["cite_missing", "source_changed", "cite_unknown", "cite_missing", "source_changed"]',
  'each sentence that lost a cite is flagged source_changed, after the rules SQL sets (a fact with no source, the budget line not yet built)');
select is((select array_agg(c.sentence_id || ':' || c.ref_key || ':' || (c.input_id = fx.ib)) from grant_section_cites c, fx where c.version_id = (select id from v2)),
  array['2:claim:-301:true'], 'a cite row only for the carried ref, on B');
select is((select array[(a.before ->> 'input_id' = fx.ia::text)::text, (a.after ->> 'input_id' = fx.ib::text)::text, a.after ->> 'version_no', a.after ->> 'flags']
           from audit_log a, fx where a.action = 'grant_section.rebase'),
  array['true', 'true', '2', '5'], 'the rebase is audited from A to B');

-- ---------------------------------------------------------------- confirming the plan again (T12-b)

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_plan_confirm(px) from fx$$, 'GR117', null, 'a source B dropped (Other''s fact:-103) still named: the plan is not confirmed (GR117)');
select lives_ok($$select grant_plan_save(px, jsonb_build_array(jsonb_build_object('id', s3, 'sourceRefKeys', jsonb_build_array('fact:-104')))) from fx$$,
  'staff point Other at a source of B');
select lives_ok($$select grant_plan_confirm(px) from fx$$, 'the plan is confirmed again');
reset role;
select is((select array[(p.plan_confirmed_at is not null)::text, p.plan_changed_refs::text] from grant_proposals p, fx where p.id = fx.px),
  array['true', '[]'], 'confirming clears the list');

-- text still on A: no hand edit on top of it until it is rebased (GR101); a section with no text is written as before
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_section_version_save(s2, pg_temp.b('short'), 'manual_edit', pg_temp.current(s2), '[]') from fx$$, 'GR101',
  'The research changed since this text was written. Take the new research before going on.', 'a hand edit on text written on old research: GR101');
select throws_ok($$select grant_section_version_save(s3, pg_temp.b('short'), 'manual_edit', null, pg_temp.changed('{1}')) from fx$$, '22023',
  'These flags are not in the expected form.', 'a source_changed flag on a hand edit: 22023');
select throws_ok($$select grant_section_rebase(s1, pg_temp.b('n2'), '[]') from fx$$, '22023', 'This section has no text on earlier research to move.', 'a section already on B: 22023');
select lives_ok($$select grant_section_rebase(s2, pg_temp.b('summary'), '[]') from fx$$, 'a section whose sources all carry: rebased with no flag');
select lives_ok($$select grant_section_version_save(s2, pg_temp.b('short'), 'manual_edit', pg_temp.current(s2), '[]') from fx$$,
  'once rebased, hand edits go on as before');

-- ---------------------------------------------------------------- source_changed through later saves (T12-c)

select lives_ok($$select grant_section_version_save(s1, pg_temp.b('n3'), 'manual_edit', pg_temp.current(s1), '[]') from fx$$,
  'a hand edit rewording sentence 3 only');
reset role;
select is((select jsonb_path_query_array(v.flags, '$[*].sentenceId')::text || ' ' || jsonb_path_query_array(v.flags, '$[*].rule')::text
                  || ' ' || (v.flags -> 1 = (select x.flags -> 1 from v2 x))::text
           from grant_section_versions v where v.id = pg_temp.current((select s1 from fx))),
  '[1, 1, 2, 3] ["cite_missing", "source_changed", "cite_unknown", "cite_missing"] true',
  'the untouched sentence 1 keeps its source_changed flag as it was; the edited sentence 3 loses it, and the other flags are worked out again');

-- ---------------------------------------------------------------- restoring a version written on A (T12-a)

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_section_version_save(s1, null, 'revert', (select id from v1 where section_id = s1), '[]') from fx$$, '22023',
  'These flags are not in the expected form.', 'a revert of text on A without rebaseBody''s flags: 22023');
select lives_ok($$select grant_section_version_save(s1, null, 'revert', (select id from v1 where section_id = s1), pg_temp.changed('{1,3}')) from fx$$,
  'a revert of text on A with rebaseBody''s flags');
reset role;
create temp table v4 as select v.* from grant_section_versions v where v.id = pg_temp.current((select s1 from fx));
grant select on v4 to authenticated, service_role;
select is((select array[v.action, (v.input_id = fx.ib)::text, (v.parent_version_id = (select id from v1 where section_id = fx.s1))::text, (v.body = pg_temp.b('n2'))::text,
                        jsonb_path_query_array(v.flags, '$[*].sentenceId')::text || ' ' || jsonb_path_query_array(v.flags, '$[*].rule')::text,
                        (select string_agg(c.ref_key, ',') from grant_section_cites c where c.version_id = v.id)]
           from v4 v, fx),
  array['revert', 'true', 'true', 'true', '[1, 1, 2, 3, 3] ["cite_missing", "source_changed", "cite_unknown", "cite_missing", "source_changed"]', 'claim:-301'],
  'the restored text comes back on B with fact:-101 and fact:-103 taken out and flagged, as a rebase would');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_section_version_save(s1, null, 'revert', (select id from v2), '[]') from fx$$, 'a revert of the rebase, on B already');
reset role;
select is((select jsonb_path_query_array(v.flags, '$[*].rule')::text from grant_section_versions v where v.id = pg_temp.current((select s1 from fx))),
  '["cite_missing", "source_changed", "cite_unknown", "cite_missing", "source_changed"]', 'its source_changed flags come back with it');

-- fix round 1 (review I1): the flag follows the sentence's content (text with single spaces, kind, cites), not its id, which a model
-- answer gives afresh; each save below goes on top of the one before (flagged now: sentences 1 and 3, the two facts with no source)
create function pg_temp.flagged() returns text language sql as $$
  select jsonb_path_query_array(v.flags, '$[*] ? (@.rule == "source_changed").sentenceId')::text || ' '
         || (select count(distinct f ->> 'detail') from jsonb_array_elements(v.flags) f where f ->> 'rule' = 'source_changed')
  from public.grant_section_versions v, fx where v.id = pg_temp.current(fx.s1)
$$;
create function pg_temp.save_s1(p_sentences text) returns void language plpgsql as $$
begin
  set local role authenticated;
  perform pg_temp.as_user('44444444-4444-4444-4444-444444444444');
  perform public.grant_section_version_save(fx.s1, ('{"paragraphs": [{"sentences": [' || p_sentences || ']}]}')::jsonb, 'manual_edit', pg_temp.current(fx.s1), '[]')
  from fx;
  reset role;
end $$;
select pg_temp.save_s1('{"id": 1, "text": "This section sets out the need.", "kind": "framing", "cites": []},
                        {"id": 2, "text": "Springfield Food Bank served 1,020 clients in 2023.", "kind": "fact", "cites": []},
                        {"id": 3, "text": "We will train 40 health workers.", "kind": "plan", "cites": ["claim:-301", "budget:7"]},
                        {"id": 4, "text": "The food bank opened in 1998.", "kind": "fact", "cites": []}');
select is(pg_temp.flagged(), '[2, 4] 1', 'a sentence put before the flagged ones: the flags move with their sentences to ids 2 and 4');
select pg_temp.save_s1('{"id": 1, "text": "The food bank opened in 1998.", "kind": "fact", "cites": []},
                        {"id": 2, "text": "Springfield Food Bank served 1,020 clients in 2023.", "kind": "fact", "cites": []},
                        {"id": 3, "text": "This section sets out the need.", "kind": "framing", "cites": []},
                        {"id": 4, "text": "We will train 40 health workers.", "kind": "plan", "cites": ["budget:7", "claim:-301"]}');
select is(pg_temp.flagged(), '[1, 2] 1', 'the sentences reordered: the flags follow them');
select pg_temp.save_s1('{"id": 10, "text": "Springfield  Food Bank served 1,020 clients in 2023.", "kind": "fact", "cites": []},
                        {"id": 20, "text": "This section sets out the need.", "kind": "framing", "cites": []},
                        {"id": 30, "text": "The food bank first opened in 1998.", "kind": "fact", "cites": []}');
select is(pg_temp.flagged(), '[10] 1', 'ids with gaps and other spaces keep the flag; the reworded sentence loses it');
select pg_temp.save_s1('{"id": 3, "text": "Springfield Food Bank served 1,020 clients in 2023.", "kind": "fact", "cites": []},
                        {"id": 7, "text": "Springfield Food Bank served 1,020 clients in 2023.", "kind": "fact", "cites": []},
                        {"id": 9, "text": "Springfield Food Bank served 1,020 clients in 2023.", "kind": "plan", "cites": []}');
select is(pg_temp.flagged(), '[3, 7] 1', 'every sentence that repeats the flagged one is flagged; one of another kind is not');

select is((select array_agg(s.title || ' ' || v.version_no || ' ' || v.action || ' ' || (v.input_id = fx.ib) order by s.position, v.version_no)
           from grant_section_versions v join grant_proposal_sections s on s.id = v.section_id, fx),
  array['Narrative 1 manual_edit false', 'Narrative 2 rebase true', 'Narrative 3 manual_edit true', 'Narrative 4 revert true', 'Narrative 5 revert true',
        'Narrative 6 manual_edit true', 'Narrative 7 manual_edit true', 'Narrative 8 manual_edit true', 'Narrative 9 manual_edit true',
        'Summary 1 manual_edit false', 'Summary 2 rebase true', 'Summary 3 manual_edit true'],
  'every version kept; the new ones on B');
select is((select array_agg(s.title order by s.position) from grant_proposal_sections s
           where s.proposal_id = (select px from fx) and s.current_version_id is not null
             and (select v.input_id from grant_section_versions v where v.id = s.current_version_id) <> (select ib from fx)),
  null::text[], 'no section is left on the old research');

-- a stale end is a run outcome and a request end the checks know; nothing else
select throws_ok($$insert into grant_writing_runs (client_id, workspace_id, workflow, outcome) select cx, wx, 'plan', 'late' from fx$$, '23514', null,
  'a run outcome other than the known ones: 23514');

select * from finish();
rollback;
