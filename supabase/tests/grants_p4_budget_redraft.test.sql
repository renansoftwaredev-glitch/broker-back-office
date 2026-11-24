begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(26);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Grant writer Phase 4 fix wave FW-d2 (ruling FW-d2; whole-branch review M2): a budget link names a sentence by its id, so a save whose
-- body does not keep its parent's sentence ids (a model answer numbered from 1, a restored version, a start over) clears the section's
-- links and returns a confirmed budget to draft; a save that keeps each kept sentence's id (a hand edit, a rebase, "Use this wording")
-- keeps them, but (ruling FW-d2-b) a link to a sentence the save took out goes, so an id reused later never inherits it. Fixtures (superuser; rolled back): agency 1 with S staff assigned to client F (funding) and its workspace W; funder us:t-p4l
-- (grants_gov code T-P4L) with an approved allowed AI rule, so model text passes the gate; a fixture grant of it; an application at
-- drafting with a fixture input I (ref fact:-101) and a proposal P whose plan is confirmed, with sections A (sentences 1 and 2) and B
-- (sentence 1), each with a hand-written first version; P's current budget with lines L1 and L2; answered section_write runs of A.
insert into auth.users (id) values ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1');
insert into agency_members (agency_id, user_id, role) select id, '44444444-4444-4444-4444-444444444444', 'staff' from agencies;
insert into clients (agency_id, name, pack_key) select id, 'F', 'funding' from agencies;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients;
insert into companies (client_id, name) select id, 'X' from clients;
insert into grant_workspaces (client_id, company_id) select client_id, id from companies;
insert into grant_workspace_staff (client_id, workspace_id, user_id) select client_id, id, '44444444-4444-4444-4444-444444444444' from grant_workspaces;
insert into grant_funders (funder_key, name, kind, data_origin, retrieved_from) values ('us:t-p4l', 'Test Funder', 'federal_agency', 'live', 'tests');
insert into grant_funder_codes (source_key, code, funder_id) select 'grants_gov', 'T-P4L', id from grant_funders where funder_key = 'us:t-p4l';
select set_config('app.grants_seed', 'on', true);
insert into grant_opportunities (source_key, source_id, data_origin, title, official_url, source_status, content_hash, funder_code)
  values ('grants_gov', 'p4-links-fixture', 'fixture', 'TEST DATA: A grant', 'https://example.org/test-data/p4l', 'posted', 'h1', 'T-P4L');
insert into grant_applications (client_id, workspace_id, opportunity_id, stage)
  select w.client_id, w.id, o.id, 'drafting' from grant_workspaces w, grant_opportunities o where o.source_id = 'p4-links-fixture';
insert into grant_writer_inputs (client_id, workspace_id, application_id, contract_version, origin, data_origin, versions, packet, packet_hash, ai_scope, ai_rule)
  select a.client_id, a.workspace_id, a.id, 'writer-packet/1', 'fixture', 'fixture', '{}', '{}', repeat('a', 64), 'full_drafting', 'allowed'
  from grant_applications a;
select set_config('app.grants_seed', 'off', true);
insert into grant_writer_refs (client_id, workspace_id, input_id, ref_key, kind, claim_type, label, text, text_hash, usable_for)
  select i.client_id, i.workspace_id, i.id, 'fact:-101', 'fact', 'verified_fact', 'A fact', 'Springfield Food Bank served 1,020 clients in 2023.',
         repeat('b', 64), 'fact'
  from grant_writer_inputs i;
insert into grant_proposals (client_id, workspace_id, application_id, input_id, data_origin, plan_confirmed_by, plan_confirmed_at, plan_hash)
  select i.client_id, i.workspace_id, i.application_id, i.id, 'fixture', '44444444-4444-4444-4444-444444444444', now(), repeat('d', 64) from grant_writer_inputs i;
insert into grant_proposal_sections (client_id, workspace_id, proposal_id, position, section_key, title, source_ref_keys)
  select p.client_id, p.workspace_id, p.id, v.pos, v.k, v.t, array['fact:-101'] from grant_proposals p,
    (values (1, 'need', 'Need'), (2, 'budget-justification', 'Budget justification')) v (pos, k, t);
create temp table bd (name text primary key, j jsonb);
grant select on bd to authenticated, service_role;
insert into bd values
  ('first', '{"paragraphs": [{"sentences": [{"id": 1, "text": "A coordinator runs the outreach.", "kind": "plan", "cites": []},
                                            {"id": 2, "text": "The team travels to each county.", "kind": "plan", "cites": []}]}]}'),
  ('b', '{"paragraphs": [{"sentences": [{"id": 1, "text": "The coordinator is paid for the year.", "kind": "plan", "cites": []}]}]}'),
  -- a model answer: numbered from 1 (bodyOf), so its ids are the old ones on unrelated sentences
  ('fresh', '{"paragraphs": [{"sentences": [{"id": 1, "text": "The food bank needs a second van.", "kind": "plan", "cites": []},
                                            {"id": 2, "text": "Volunteers sort the donations.", "kind": "plan", "cites": []}]}]}'),
  -- a person's edit: sentence 2 changed in place, sentence 1 kept with its id
  ('kept', '{"paragraphs": [{"sentences": [{"id": 1, "text": "A coordinator runs the outreach.", "kind": "plan", "cites": []},
                                           {"id": 2, "text": "The team visits each county twice.", "kind": "plan", "cites": []}]}]}'),
  -- "Use this wording": sentence 1's text replaced, its id kept
  ('suggestion', '{"paragraphs": [{"sentences": [{"id": 1, "text": "A full-time coordinator runs the outreach.", "kind": "plan", "cites": []},
                                                 {"id": 2, "text": "The team travels to each county.", "kind": "plan", "cites": []}]}]}'),
  -- a person's edit that takes out sentence 2, the highest id (the editor gives the next sentence it adds that id again)
  ('dropped', '{"paragraphs": [{"sentences": [{"id": 1, "text": "A coordinator runs the outreach.", "kind": "plan", "cites": []}]}]}'),
  ('empty', '{"paragraphs": []}');
insert into grant_section_versions (client_id, workspace_id, section_id, version_no, input_id, action, author_kind, body, body_hash, word_count, char_count,
                                    ai_derived)
  select s.client_id, s.workspace_id, s.id, 1, p.input_id, 'manual_edit', 'staff', case s.position when 1 then bd.j else (select j from bd where name = 'b') end,
         repeat('c', 64), 10, 60, false
  from grant_proposal_sections s join grant_proposals p on p.id = s.proposal_id, bd where bd.name = 'first';
update grant_proposal_sections s set current_version_id = v.id from grant_section_versions v where v.section_id = s.id;
-- the funder's notice the AI rule cites, and the rule (T15-e: an allowed rule needs stored text)
insert into grant_knowledge_items (scope, funder_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label, data_origin, retrieved_from)
  select 'funder', id, 'notice', 'P4L AI notice', 'https://example.org/p4l/ai-notice', 'public_domain_us_gov', '17 U.S.C. 105', 'verified', 'live', 'tests'
  from grant_funders where funder_key = 'us:t-p4l';
insert into grant_knowledge_versions (item_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  select id, repeat('e', 64), 'read', true, '{0}', 'tests', 'live' from grant_knowledge_items where title = 'P4L AI notice';
insert into grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, v.item_id, 1, 'Use of AI', 0, 90, repeat('f', 64), 'Applicants may use AI tools to prepare any part of this application and stay responsible for it.'
  from grant_knowledge_versions v join grant_knowledge_items i on i.id = v.item_id where i.title = 'P4L AI notice';
update grant_knowledge_items i set current_version_id = v.id from grant_knowledge_versions v where v.item_id = i.id and i.title = 'P4L AI notice';
insert into grant_ai_use_rules (funder_id, rule, item_id, section_id, quote, source_url, approved_at)
  select f.id, 'allowed', s.item_id, s.id, 'Applicants may use AI tools to prepare any part of this application', 'https://example.org/p4l/ai-notice', now()
  from grant_funders f, grant_knowledge_sections s join grant_knowledge_items i on i.id = s.item_id
  where f.funder_key = 'us:t-p4l' and i.title = 'P4L AI notice';
-- the budget: two lines, and a budget before it (no longer current) with one line
insert into grant_budgets (client_id, workspace_id, proposal_id, version_no, input_id, periods, current)
  select p.client_id, p.workspace_id, p.id, v.n, p.input_id, 1, v.c from grant_proposals p, (values (1, false), (2, true)) v (n, c);
insert into grant_budget_lines (client_id, workspace_id, budget_id, position, period, category, description, quantity_hundredths, unit_cost_cents,
                                funding_source, basis_kind)
  select b.client_id, b.workspace_id, b.id, v.pos, 1, v.cat, v.d, 100, v.u, 'request', 'staff_entry'
  from grant_budgets b join (values (2, 1, 'personnel', 'L1', 6000000), (2, 2, 'travel', 'L2', 150000), (1, 1, 'travel', 'L3', 100000)) v (bv, pos, cat, d, u)
    on v.bv = b.version_no;
insert into grant_writing_runs (client_id, workspace_id, application_id, proposal_id, section_id, workflow, prompt_version, outcome)
  select p.client_id, p.workspace_id, p.application_id, p.id, s.id, 'section_write', 'write-1', 'ok'
  from grant_proposals p join grant_proposal_sections s on s.proposal_id = p.id and s.position = 1, generate_series(1, 2);

create temp table fx as
select p.id as px, p.workspace_id as wx, p.client_id as cx,
       (select s.id from grant_proposal_sections s where s.proposal_id = p.id and s.position = 1) as sa,
       (select s.id from grant_proposal_sections s where s.proposal_id = p.id and s.position = 2) as sb,
       (select b.id from grant_budgets b where b.proposal_id = p.id and b.current) as b,
       (select l.id from grant_budget_lines l where l.description = 'L1') as l1,
       (select l.id from grant_budget_lines l where l.description = 'L2') as l2,
       (select l.id from grant_budget_lines l where l.description = 'L3') as l3,
       (select min(r.id) from grant_writing_runs r) as ra, -- the shared writer's model cases
       (select max(r.id) from grant_writing_runs r) as rs, -- the model save's
       (select v.id from grant_section_versions v join grant_proposal_sections s on s.id = v.section_id where s.proposal_id = p.id and s.position = 1) as a1
from grant_proposals p;
grant select on fx to authenticated, service_role;
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
create function pg_temp.b(p_name text) returns jsonb language sql as $$ select j from bd where name = p_name $$;
-- As each case starts: L1 linked to A's sentence 1 and B's sentence 1, L2 to A's sentence 2, the budget confirmed
create function pg_temp.relink() returns void language sql security definer as $$
  delete from public.grant_budget_links;
  insert into public.grant_budget_links (client_id, workspace_id, line_id, section_id, sentence_id)
    select fx.cx, fx.wx, v.l, v.s, v.n from fx, lateral (values (fx.l1, fx.sa, 1), (fx.l1, fx.sb, 1), (fx.l2, fx.sa, 2)) v (l, s, n);
  update public.grant_budgets set status = 'confirmed', confirmed_by = '44444444-4444-4444-4444-444444444444', confirmed_at = now() where id = (select b from fx);
$$;
-- What a case leaves: A's links, B's links and the current budget's status
create function pg_temp.left_over() returns text language sql security definer as $$
  select (select count(*) from public.grant_budget_links k where k.section_id = fx.sa) || ',' || (select count(*) from public.grant_budget_links k where k.section_id = fx.sb)
         || ',' || (select b.status from public.grant_budgets b where b.id = fx.b)
  from fx
$$;
-- One save of A through the shared version write, as its callers make it, after relink: p_parent current (A's current version), first (A's
-- first version: a revert names the version it copies) or none (a first draft, a start over)
create function pg_temp.write(p_action text, p_author text, p_body jsonb, p_parent text) returns text language plpgsql as $$
declare
  v_s public.grant_proposal_sections;
  v_p public.grant_proposals;
begin
  perform pg_temp.relink();
  select s.* into v_s from public.grant_proposal_sections s where s.id = (select sa from fx);
  select p.* into v_p from public.grant_proposals p where p.id = (select px from fx);
  perform private.grant_section_version_write(v_s, v_p, p_body, p_action, p_author, case when p_author = 'model' then (select ra from fx) end,
    case p_parent when 'current' then v_s.current_version_id when 'first' then (select a1 from fx) end, '[]', 0, '44444444-4444-4444-4444-444444444444');
  return pg_temp.left_over();
end $$;
create function pg_temp.refusal(p_sql text) returns text language plpgsql as $$
declare
  v_hint text;
begin
  execute p_sql;
  return 'none';
exception when others then
  get stacked diagnostics v_hint = pg_exception_hint;
  return sqlstate || ':' || v_hint;
end $$;
grant execute on function pg_temp.as_user(text), pg_temp.b(text), pg_temp.relink(), pg_temp.left_over(), pg_temp.refusal(text) to authenticated, service_role;

-- ---------------------------------------------------------------- every version action, at the shared writer

-- want: A's links, B's links, the budget's status. A clearing save takes both of A's links and returns the budget to draft; B's stay.
create temp table cases (n int, name text, action text, author text, body text, parent text, want text);
insert into cases values
  (1, 'a first model draft', 'draft', 'model', 'fresh', 'none', '0,1,draft'),
  (2, 'a new draft (Regenerate)', 'regenerate', 'model', 'fresh', 'current', '0,1,draft'),
  (3, 'Improve clarity (a model answer, numbered afresh)', 'improve_clarity', 'model', 'fresh', 'current', '0,1,draft'),
  (4, 'Strengthen evidence (a model answer, numbered afresh)', 'strengthen_evidence', 'model', 'fresh', 'current', '0,1,draft'),
  (5, 'Align to criteria (a model answer, numbered afresh)', 'align_criteria', 'model', 'fresh', 'current', '0,1,draft'),
  (6, 'a restored earlier version (its own ids)', 'revert', 'staff', 'first', 'first', '0,1,draft'),
  (7, 'a start over by hand (no parent)', 'manual_edit', 'staff', 'empty', 'none', '0,1,draft'),
  (8, 'a hand edit (each kept sentence keeps its id)', 'manual_edit', 'staff', 'kept', 'current', '2,1,confirmed'),
  (9, 'a rebase (the same sentences, changed sources taken out)', 'rebase', 'staff', 'first', 'current', '2,1,confirmed'),
  (10, 'Use this wording (one sentence replaced in place)', 'review_suggestion', 'model', 'suggestion', 'current', '2,1,confirmed'),
  (11, 'a hand edit that takes out sentence 2 (FW-d2-b: its link goes, sentence 1''s stays)', 'manual_edit', 'staff', 'dropped', 'current', '1,1,draft');
create temp table runs as select c.n, c.name, pg_temp.write(c.action, c.author, bd.j, c.parent) as got, c.want from cases c join bd on bd.name = c.body;
select is((select jsonb_agg(r.name || ': ' || r.got order by r.n) from runs r where r.got is distinct from r.want), null,
  'FW-d2: a model answer, a revert and a start over clear the section''s links and return the confirmed budget to draft; a hand edit, a rebase and Use this wording keep them');
select is((select count(*) from runs), 11::bigint, 'on all eleven version saves');
select is((select array_agg(a.after ->> 'action' order by a.after ->> 'action') from audit_log a where a.action = 'grant_budget.links_clear'),
  array['align_criteria', 'draft', 'improve_clarity', 'manual_edit', 'manual_edit', 'regenerate', 'revert', 'strengthen_evidence'],
  'each save that clears a link is audited once, naming its action; a save that keeps every link writes no such row');
select is((select jsonb_agg(jsonb_build_object('type', a.object_type, 'id', a.object_id, 'before', a.before, 'links', a.after -> 'links', 'toDraft', a.after -> 'budget_to_draft',
                                               'version', v.action || ':' || coalesce(v.parent_version_id::text, 'none'), 'actor', a.actor_user_id))
           from audit_log a join grant_section_versions v on v.id = (a.after ->> 'version_id')::bigint
           where a.action = 'grant_budget.links_clear' and a.after ->> 'action' = 'manual_edit' and v.parent_version_id is null),
  (select jsonb_build_array(jsonb_build_object('type', 'grant_section', 'id', sa::text, 'before', '{"links": 2}'::jsonb, 'links', 0, 'toDraft', true,
                                               'version', 'manual_edit:none', 'actor', '44444444-4444-4444-4444-444444444444')) from fx),
  'the row is the section''s: the links cleared, the links left, the version that cleared them, whether the budget went back to draft, and who saved');
select is((select jsonb_agg(jsonb_build_object('before', a.before, 'links', a.after -> 'links', 'toDraft', a.after -> 'budget_to_draft'))
           from audit_log a join grant_section_versions v on v.id = (a.after ->> 'version_id')::bigint
           where a.action = 'grant_budget.links_clear' and a.after ->> 'action' = 'manual_edit' and v.parent_version_id is not null),
  '[{"before": {"links": 1}, "links": 1, "toDraft": true}]'::jsonb,
  'FW-d2-b: the hand edit that took out sentence 2 is audited with the one link it cleared and the one left');

-- ---------------------------------------------------------------- through the savers

-- the model's new draft (the write_section job's save)
select pg_temp.relink();
update grant_proposal_sections set write_requested_by = '44444444-4444-4444-4444-444444444444', write_requested_at = now() where id = (select sa from fx);
set local role service_role;
select lives_ok($$select grant_section_version_save_model(sa, pg_temp.b('fresh'), 'regenerate', rs,
                    (select s.current_version_id from grant_proposal_sections s where s.id = sa), '[]', 0) from fx$$,
  'the model saves a new draft of A');
reset role;
select is(pg_temp.left_over(), '0,1,draft', 'M2: Regenerate clears A''s links (B''s stay) and returns the confirmed budget to draft');
select is((select a.actor_user_id::text from audit_log a where a.action = 'grant_budget.links_clear' and (a.after ->> 'version_id')::bigint
             = (select s.current_version_id from grant_proposal_sections s where s.id = (select sa from fx))),
  '44444444-4444-4444-4444-444444444444', 'audited in the name of the person who asked for the draft');
-- the lines return to unlinked: L2 (A's only) needs a link or a note before the budget is confirmed again, and the move waits for it
select throws_ok($$select private.grant_writer_ready_check(p) from grant_proposals p where p.id = (select px from fx)$$, 'GR107', null,
  'the move to internal review is refused until the budget is confirmed again (GR107)');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(pg_temp.refusal($$select grant_budget_confirm((select b from fx), '[]')$$), '22023:note_missing',
  'confirming again asks a note for the line the redraft left unlinked');
select lives_ok($$select grant_budget_link_set((select l2 from fx), jsonb_build_array(jsonb_build_object('sectionId', (select sa from fx), 'sentenceId', 2)))$$,
  'staff link the line to a sentence of the new draft');
select lives_ok($$select grant_budget_confirm((select b from fx), '[]')$$, 'and the budget is confirmed again');

-- staff saves
select pg_temp.relink();
select lives_ok($$select grant_section_version_save(sa, pg_temp.b('kept'), 'manual_edit', (select s.current_version_id from grant_proposal_sections s where s.id = sa), '[]') from fx$$,
  'staff save a hand edit of A');
select is(pg_temp.left_over(), '2,1,confirmed', 'a hand edit keeps A''s links and the budget confirmed');
select lives_ok($$select grant_section_version_save(sa, null, 'revert', a1, '[]') from fx$$, 'staff restore A''s first version');
select is(pg_temp.left_over(), '0,1,draft', 'a restore clears A''s links and returns the budget to draft');
-- ruling FW-d2-b (review I1): A's text is sentences 1 and 2 again (the restore); a hand edit that takes out sentence 2 takes its link, and
-- the sentence the editor adds later with the same id is not linked by it
select pg_temp.relink();
select lives_ok($$select grant_section_version_save(sa, pg_temp.b('dropped'), 'manual_edit', (select s.current_version_id from grant_proposal_sections s where s.id = sa), '[]') from fx$$,
  'staff save a hand edit of A that takes out sentence 2');
select is(array[pg_temp.left_over(), (select count(*) from grant_budget_links k where k.line_id = (select l2 from fx))::text], array['1,1,draft', '0'],
  'FW-d2-b: sentence 2''s link goes (L2 has none), sentence 1''s stays, and the confirmed budget returns to draft');
select lives_ok($$select grant_section_version_save(sa, pg_temp.b('kept'), 'manual_edit', (select s.current_version_id from grant_proposal_sections s where s.id = sa), '[]') from fx$$,
  'staff add a sentence that takes id 2 again');
select is(array[(select count(*) from grant_budget_links k where k.line_id = (select l2 from fx))::text, pg_temp.refusal($$select grant_budget_confirm((select b from fx), '[]')$$)],
  array['0', '22023:note_missing'], 'I1: the new sentence 2 explains nothing: L2 stays unlinked and needs its link or note');
reset role;
-- a budget already in draft stays in draft
select pg_temp.relink();
update grant_budgets set status = 'draft', confirmed_by = null, confirmed_at = null where id = (select b from fx);
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_section_version_save(sa, null, 'revert', a1, '[]') from fx$$, 'staff restore A''s first version, the budget in draft');
reset role;
select is(array[pg_temp.left_over(), (select a.after ->> 'budget_to_draft' from audit_log a where a.action = 'grant_budget.links_clear' order by a.id desc limit 1)],
  array['0,1,draft', 'false'], 'M2: A''s links are cleared and the budget stays in draft (budget_to_draft false)');
-- a save that would clear, on a section with no link, writes no audit row
create temp table seen as select max(a.id) as id from audit_log a;
grant select on seen to authenticated;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_section_version_save(sa, null, 'revert', a1, '[]') from fx$$, 'staff restore A''s first version, A having no link');
reset role;
select is((select count(*) from audit_log a where a.action = 'grant_budget.links_clear' and a.id > (select id from seen)), 0::bigint,
  'M2: no link cleared, no grant_budget.links_clear row');
-- a link to a line of an earlier budget is cleared too, and leaves the current budget as it is
select pg_temp.relink();
delete from grant_budget_links where section_id = (select sa from fx);
insert into grant_budget_links (client_id, workspace_id, line_id, section_id, sentence_id) select cx, wx, l3, sa, 1 from fx;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select lives_ok($$select grant_section_version_save(sa, null, 'revert', a1, '[]') from fx$$, 'staff restore A''s first version again');
reset role;
select is(array[pg_temp.left_over(), (select a.after ->> 'budget_to_draft' from audit_log a where a.action = 'grant_budget.links_clear' order by a.id desc limit 1)],
  array['0,1,confirmed', 'false'], 'only a link to a line of an earlier budget was cleared: the current budget stays confirmed');

select * from finish();
rollback;
