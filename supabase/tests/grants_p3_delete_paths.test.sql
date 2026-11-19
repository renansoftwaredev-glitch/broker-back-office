begin;
create extension if not exists pgtap with schema extensions;
select plan(33);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 23b: deleting a client or an agency with grant data works. A delete reaches the grant tables on several cascade paths at once
-- (an agency's clients, workspaces, documents, applications, private grants and research), and a key checked as soon as one path's delete
-- ended refused rows another path was about to remove. Which path runs first follows the internal trigger names, so it differs between
-- databases: the order tests below run each unlucky order by hand. Fixtures (superuser; rolled back): one agency per case, each with a funding
-- client, its company and grant workspace, and one public grant.
create temp table ids (k text primary key, id bigint);
create function pg_temp.id(p_k text) returns bigint language sql as $$ select id from ids where k = p_k $$;
-- an agency with a funding client, its company and its grant workspace (ids <k>.agency, <k>.client, <k>.company, <k>.ws)
create function pg_temp.account(p_k text) returns void language plpgsql as $$
declare v_agency bigint; v_client bigint; v_company bigint; v_ws bigint;
begin
  insert into public.agencies (name) values ('del-' || p_k) returning id into v_agency;
  insert into public.clients (agency_id, name, pack_key) values (v_agency, 'Del ' || p_k, 'funding') returning id into v_client;
  insert into public.companies (client_id, name) values (v_client, 'Del ' || p_k || ' Co') returning id into v_company;
  insert into public.grant_workspaces (client_id, company_id) values (v_client, v_company) returning id into v_ws;
  insert into ids values (p_k || '.agency', v_agency), (p_k || '.client', v_client), (p_k || '.company', v_company), (p_k || '.ws', v_ws);
end $$;
-- an application of the case's workspace on a grant, its check, and a confirmed fact the check's finding cites (ids <k>.app, <k>.fact)
create function pg_temp.cited_fact(p_k text, p_opportunity bigint) returns void language plpgsql as $$
declare v_app bigint; v_check bigint; v_fact bigint;
begin
  insert into public.grant_applications (client_id, workspace_id, opportunity_id) values (pg_temp.id(p_k || '.client'), pg_temp.id(p_k || '.ws'), p_opportunity)
    returning id into v_app;
  insert into public.grant_facts (client_id, workspace_id, field_key, claim, value, source, state, confirmed_by, confirmed_at, confirm_note)
    values (pg_temp.id(p_k || '.client'), pg_temp.id(p_k || '.ws'), 'entity_type', 'An LLC', '"llc"', 'staff_entry', 'confirmed',
            '11111111-1111-1111-1111-111111111111', now(), 'Seen on the state filing')
    returning id into v_fact;
  insert into public.grant_eligibility_checks (client_id, workspace_id, application_id, opportunity_id, decision, opportunity_status, opportunity_hash,
                                               engine_version, trigger, checked_at)
    values (pg_temp.id(p_k || '.client'), pg_temp.id(p_k || '.ws'), v_app, p_opportunity, 'needs_verification', 'open', 'h1', 'grants-eligibility-1',
            'manual', now())
    returning id into v_check;
  insert into public.grant_eligibility_findings (workspace_id, check_id, kind, outcome, severity, requirement_text, citation_url, fact_id, explanation)
    values (pg_temp.id(p_k || '.ws'), v_check, 'for_profit', 'met', 'hard', 'For-profit businesses may apply.', 'https://grants.gov/del', v_fact,
            'An LLC is a for-profit business.');
  insert into ids values (p_k || '.app', v_app), (p_k || '.fact', v_fact);
end $$;
-- a vault document of the case's company linked to its workspace as grant evidence (id <k>.doc)
create function pg_temp.linked_doc(p_k text) returns void language plpgsql as $$
declare v_doc bigint;
begin
  insert into public.vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
    values (pg_temp.id(p_k || '.client'), pg_temp.id(p_k || '.company'), 'grant_evidence', 'filing-1.pdf', 'application/pdf', 10, 'stored', 'staff',
            pg_temp.id(p_k || '.client') || '/' || gen_random_uuid())
    returning id into v_doc;
  insert into public.grant_documents (client_id, company_id, workspace_id, vault_document_id, kind)
    values (pg_temp.id(p_k || '.client'), pg_temp.id(p_k || '.company'), pg_temp.id(p_k || '.ws'), v_doc, 'other');
  insert into ids values (p_k || '.doc', v_doc);
end $$;
-- runs the statements in this order, then checks every deferred key as commit does, then undoes it all (constraint mode included) by raising
-- 'checked'. A key that refuses on the way raises its own error instead.
create function pg_temp.in_order(variadic p_sql text[]) returns void language plpgsql as $$
declare v text;
begin
  foreach v in array p_sql loop execute v; end loop;
  set constraints all immediate;
  raise exception 'checked';
end $$;
-- every grant row that belongs to a client, a workspace or an agency, as 'table.column count'
create function pg_temp.grant_rows_left() returns text[] language plpgsql as $$
declare r record; n bigint; v text[] := '{}';
begin
  for r in select c.table_name, c.column_name from information_schema.columns c
           join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
           where c.table_schema = 'public' and c.table_name like 'grant\_%' and c.column_name in ('client_id', 'workspace_id', 'owner_agency_id', 'agency_id')
           order by 1, 2 loop
    execute format('select count(*) from public.%I where %I is not null', r.table_name, r.column_name) into n;
    if n > 0 then v := v || (r.table_name || '.' || r.column_name || ' ' || n); end if;
  end loop;
  return v;
end $$;

insert into grant_opportunities (source_key, source_id, data_origin, retrieved_from, title, official_url, source_status, content_hash)
  values ('grants_gov', 'del-open', 'live', 'https://api.grants.gov', 'A public grant', 'https://grants.gov/search-results-detail/del-open', 'posted', 'h1');
insert into ids select 'open', id from grant_opportunities where source_id = 'del-open';

-- find: a finding cites a confirmed fact (the key the bug report names). purge: the same, on a client in Deleted for 31 days.
select pg_temp.account('find');
select pg_temp.cited_fact('find', pg_temp.id('open'));
select pg_temp.account('purge');
select pg_temp.cited_fact('purge', pg_temp.id('open'));
update clients set deleted_at = now() - interval '31 days' where id = pg_temp.id('purge.client');
-- super: an edit and the fact it supersedes
select pg_temp.account('super');
with r as (insert into grant_facts (client_id, workspace_id, field_key, claim, value, source)
    values (pg_temp.id('super.client'), pg_temp.id('super.ws'), 'employees', 'Ten staff', '{"count": 10, "basis": "payroll"}', 'staff_entry') returning id)
insert into ids select 'super.old', id from r;
insert into grant_facts (client_id, workspace_id, field_key, claim, value, source, supersedes_id)
  values (pg_temp.id('super.client'), pg_temp.id('super.ws'), 'employees', 'Twelve staff', '{"count": 12, "basis": "payroll"}', 'staff_entry',
          pg_temp.id('super.old'));
-- doc: a fact quoting a linked document, disposed of since
select pg_temp.account('doc');
select pg_temp.linked_doc('doc');
insert into grant_facts (client_id, workspace_id, claim, source, document_id, location, quote)
  values (pg_temp.id('doc.client'), pg_temp.id('doc.ws'), 'An LLC', 'document', pg_temp.id('doc.doc'), 'page 1', 'Del doc Co is a limited liability company.');
-- run: a fact an extraction run read from a linked document, disposed of since
select pg_temp.account('run');
select pg_temp.linked_doc('run');
with r as (insert into grant_ai_runs (client_id, workspace_id, document_id, outcome) values (pg_temp.id('run.client'), pg_temp.id('run.ws'), pg_temp.id('run.doc'), 'ok') returning id)
insert into ids select 'run.run', id from r;
insert into grant_facts (client_id, workspace_id, claim, source, document_id, location, quote, ai_run_id, extraction_confidence)
  values (pg_temp.id('run.client'), pg_temp.id('run.ws'), 'An LLC', 'document', pg_temp.id('run.doc'), 'page 1', 'Del run Co is a limited liability company.',
          pg_temp.id('run.run'), 0.9);
-- sweep: a written contract file used as grant evidence and quoted by a fact, disposed of since, that the nightly sweep of written files lists
select pg_temp.account('sweep');
with r as (insert into vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
  values (pg_temp.id('sweep.client'), pg_temp.id('sweep.company'), 'contract', 'contract-1.pdf', 'application/pdf', 10, 'stored', 'staff',
          pg_temp.id('sweep.client') || '/' || gen_random_uuid()) returning id)
insert into ids select 'sweep.doc', id from r;
insert into grant_documents (client_id, company_id, workspace_id, vault_document_id, kind)
  values (pg_temp.id('sweep.client'), pg_temp.id('sweep.company'), pg_temp.id('sweep.ws'), pg_temp.id('sweep.doc'), 'other');
insert into grant_facts (client_id, workspace_id, claim, source, document_id, location, quote)
  values (pg_temp.id('sweep.client'), pg_temp.id('sweep.ws'), 'An LLC', 'document', pg_temp.id('sweep.doc'), 'page 1', 'Del sweep Co is a limited liability company.');
insert into signing_written_files (document_id, client_id) values (pg_temp.id('sweep.doc'), pg_temp.id('sweep.client'));
-- a grant document stays until an approved disposal marks it disposed (before that GR003 refuses its client's delete); its link stays
select set_config('app.grant_disposing', 'on', true);
update vault_documents set status = 'disposed', disposed_at = now() where id in (pg_temp.id('doc.doc'), pg_temp.id('run.doc'), pg_temp.id('sweep.doc'));
select set_config('app.grant_disposing', '', true);
-- app: a strategy run and a retention assignment of one application
select pg_temp.account('app');
with r as (insert into grant_applications (client_id, workspace_id, opportunity_id) values (pg_temp.id('app.client'), pg_temp.id('app.ws'), pg_temp.id('open')) returning id)
insert into ids select 'app.app', id from r;
insert into grant_research_runs (client_id, workspace_id, application_id, workflow, step, prompt_version, outcome)
  values (pg_temp.id('app.client'), pg_temp.id('app.ws'), pg_temp.id('app.app'), 'strategy_brief', 'brief', 'brief-1', 'ok');
insert into grant_retention_assignments (client_id, workspace_id, policy_id, application_id)
  select pg_temp.id('app.client'), pg_temp.id('app.ws'), p.id, pg_temp.id('app.app') from grant_retention_policies p
  where p.owner_agency_id = pg_temp.id('app.agency');
-- know: an agency's private grant with its research: a document (current version, section), the item it replaced, an AI-use rule and the
-- rule it replaced, both citing the section, and a profile whose statement cites it
select pg_temp.account('know');
with r as (insert into grant_opportunities (source_key, source_id, owner_agency_id, data_origin, retrieved_from, title, official_url, source_status, content_hash,
                                   review_state)
  values ('staff', 'del-know', pg_temp.id('know.agency'), 'live', 'https://grants.example.gov', 'A private grant', 'https://grants.example.gov/del-know',
          'open', 'x', 'pending') returning id)
insert into ids select 'know.opp', id from r;
insert into grant_knowledge_items (owner_agency_id, scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label,
                                   data_origin, retrieved_from)
  select pg_temp.id('know.agency'), 'program', pg_temp.id('know.opp'), 'nofo', v.t, v.u, 'public_domain_us_gov', '17 U.S.C. 105', 'verified', 'live',
         'https://grants.example.gov'
  from (values ('DEL nofo', 'https://grants.example.gov/del-know/nofo'), ('DEL old nofo', 'https://grants.example.gov/del-know/nofo-old')) v (t, u);
insert into ids select 'know.item', id from grant_knowledge_items where title = 'DEL nofo';
update grant_knowledge_items set superseded_by = pg_temp.id('know.item') where title = 'DEL old nofo';
with r as (insert into grant_knowledge_versions (item_id, owner_agency_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  values (pg_temp.id('know.item'), pg_temp.id('know.agency'), repeat('a', 64), 'read', true, '{0}', 'https://grants.example.gov', 'live') returning id)
insert into ids select 'know.version', id from r;
update grant_knowledge_items set current_version_id = pg_temp.id('know.version') where id = pg_temp.id('know.item');
with r as (insert into grant_knowledge_sections (version_id, item_id, owner_agency_id, section_no, heading, char_start, char_end, section_hash, text)
  values (pg_temp.id('know.version'), pg_temp.id('know.item'), pg_temp.id('know.agency'), 1, 'Use of AI', 0, 60, repeat('b', 64),
          'Applicants may use AI tools to prepare any part of this application.') returning id)
insert into ids select 'know.section', id from r;
insert into grant_ai_use_rules (opportunity_id, owner_agency_id, rule, section_id, item_id, quote, source_url)
  values (pg_temp.id('know.opp'), pg_temp.id('know.agency'), 'allowed', pg_temp.id('know.section'), pg_temp.id('know.item'),
          'Applicants may use AI tools to prepare any part of this application.', 'https://grants.example.gov/del-know/nofo');
insert into grant_ai_use_rules (opportunity_id, owner_agency_id, rule, section_id, item_id, quote, source_url, superseded_by, superseded_at, superseded_note)
  select opportunity_id, owner_agency_id, 'prohibited', section_id, item_id, quote, source_url, id, now(), 'Read again' from grant_ai_use_rules
  where opportunity_id = pg_temp.id('know.opp');
with r as (insert into grant_funder_profiles (opportunity_id, owner_agency_id, version, status, inputs_hash, source_version_ids, data_origin)
  values (pg_temp.id('know.opp'), pg_temp.id('know.agency'), 1, 'ready', repeat('c', 64), array[pg_temp.id('know.version')], 'live') returning id)
insert into ids select 'know.profile', id from r;
insert into grant_profile_items (profile_id, position, origin, part, claim_type, text, section_id, quote, char_start, char_end)
  values (pg_temp.id('know.profile'), 0, 'extract', 'ai_use_rule', 'official_requirement', 'Applicants may use AI tools for any part.',
          pg_temp.id('know.section'), 'Applicants may use AI tools to prepare any part of this application.', 0, 60);
-- priv: the agency's own client applies to the agency's private grant
select pg_temp.account('priv');
with r as (insert into grant_opportunities (source_key, source_id, owner_agency_id, data_origin, retrieved_from, title, official_url, source_status, content_hash,
                                   review_state)
  values ('staff', 'del-priv', pg_temp.id('priv.agency'), 'live', 'https://grants.example.gov', 'Another private grant',
          'https://grants.example.gov/del-priv', 'open', 'x', 'pending') returning id)
insert into ids select 'priv.opp', id from r;
insert into grant_applications (client_id, workspace_id, opportunity_id) values (pg_temp.id('priv.client'), pg_temp.id('priv.ws'), pg_temp.id('priv.opp'));

select is(array[(select count(*) from grant_eligibility_findings where fact_id is not null),
                (select count(*) from grant_facts where supersedes_id is not null),
                (select count(*) from grant_facts where document_id is not null),
                (select count(*) from grant_facts where ai_run_id is not null),
                (select count(*) from grant_research_runs where application_id is not null),
                (select count(*) from grant_retention_assignments where application_id is not null),
                (select count(*) from grant_knowledge_items
                 where owner_agency_id = pg_temp.id('know.agency') and (superseded_by is not null or current_version_id is not null)),
                (select count(*) from grant_ai_use_rules where owner_agency_id is not null),
                (select count(*) from grant_profile_items where section_id is not null),
                (select count(*) from grant_applications a join grant_opportunities o on o.id = a.opportunity_id where o.owner_agency_id is not null)],
  array[2, 1, 3, 1, 1, 1, 2, 2, 1, 1]::bigint[], 'the fixture holds every link a delete crosses');

-- ---------------------------------------------------------------- the nightly sweep of written contract files

-- the sweep checks the fact keys at once, so the file a fact quotes is refused and kept, not removed and failed at commit; it sets them
-- back to deferred, which the order tests below need
select is(private.signing_written_sweep(), 0, 'the written-file sweep removes no disposed contract file a fact quotes');
select is((select count(*) from vault_documents where id = pg_temp.id('sweep.doc')), 1::bigint, '... and keeps it');

-- ---------------------------------------------------------------- the keys keep their meaning

select throws_ok($$select pg_temp.in_order('delete from public.grant_facts where id = ' || pg_temp.id('find.fact'))$$, '23503', null,
  'a fact a finding cites still cannot be deleted on its own (R1)');
select throws_ok($$select pg_temp.in_order('delete from public.grant_documents where vault_document_id = ' || pg_temp.id('doc.doc'))$$, '23503', null,
  'a document link a fact quotes still stays');
select throws_ok($$select pg_temp.in_order('delete from public.grant_opportunities where id = ' || pg_temp.id('priv.opp'))$$, '23503', null,
  'a grant with applications still cannot be deleted');

-- ---------------------------------------------------------------- each unlucky order, the rest following in the same transaction

select throws_ok($$select pg_temp.in_order('delete from public.grant_facts where workspace_id = ' || pg_temp.id('find.ws'),
                                           'delete from public.grant_eligibility_checks where workspace_id = ' || pg_temp.id('find.ws'))$$,
  'P0001', 'checked', 'a workspace''s facts can go before the findings that cite them');
select throws_ok($$select pg_temp.in_order('delete from public.grant_documents where workspace_id = ' || pg_temp.id('doc.ws'),
                                           'delete from public.grant_facts where workspace_id = ' || pg_temp.id('doc.ws'))$$,
  'P0001', 'checked', 'its document links can go before the facts that quote them');
select throws_ok($$select pg_temp.in_order('delete from public.grant_ai_runs where workspace_id = ' || pg_temp.id('run.ws'),
                                           'delete from public.grant_facts where workspace_id = ' || pg_temp.id('run.ws'))$$,
  'P0001', 'checked', 'its extraction runs can go before the facts they read');
select throws_ok($$select pg_temp.in_order('delete from public.grant_retention_assignments where workspace_id = ' || pg_temp.id('app.ws'),
                                           'delete from public.grant_applications where id = ' || pg_temp.id('app.app'),
                                           'delete from public.grant_research_runs where workspace_id = ' || pg_temp.id('app.ws'))$$,
  'P0001', 'checked', 'its application can go before the application''s strategy run');
select throws_ok($$select pg_temp.in_order('delete from public.grant_research_runs where workspace_id = ' || pg_temp.id('app.ws'),
                                           'delete from public.grant_applications where id = ' || pg_temp.id('app.app'),
                                           'delete from public.grant_retention_assignments where workspace_id = ' || pg_temp.id('app.ws'))$$,
  'P0001', 'checked', '... and before the application''s retention rule');
select throws_ok($$select pg_temp.in_order('delete from public.grant_profile_items where profile_id = ' || pg_temp.id('know.profile'),
                                           'delete from public.grant_knowledge_sections where id = ' || pg_temp.id('know.section'),
                                           'delete from public.grant_ai_use_rules where owner_agency_id = ' || pg_temp.id('know.agency'))$$,
  'P0001', 'checked', 'an agency''s document section can go before the AI-use rules that cite it');
select throws_ok($$select pg_temp.in_order('delete from public.grant_ai_use_rules where owner_agency_id = ' || pg_temp.id('know.agency'),
                                           'delete from public.grant_knowledge_sections where id = ' || pg_temp.id('know.section'),
                                           'delete from public.grant_profile_items where profile_id = ' || pg_temp.id('know.profile'))$$,
  'P0001', 'checked', '... and before the profile statement that cites it');
select throws_ok($$select pg_temp.in_order('delete from public.grant_ai_use_rules where owner_agency_id = ' || pg_temp.id('know.agency'),
                                           'delete from public.grant_profile_items where profile_id = ' || pg_temp.id('know.profile'),
                                           'delete from public.grant_knowledge_versions where id = ' || pg_temp.id('know.version'),
                                           'delete from public.grant_knowledge_items where owner_agency_id = ' || pg_temp.id('know.agency'))$$,
  'P0001', 'checked', 'a document''s current version can go before the document');
select throws_ok($$select pg_temp.in_order('delete from public.grant_profile_items where profile_id = ' || pg_temp.id('know.profile'),
                                           'delete from public.grant_knowledge_items where owner_agency_id = ' || pg_temp.id('know.agency'),
                                           'delete from public.grant_ai_use_rules where owner_agency_id = ' || pg_temp.id('know.agency'))$$,
  'P0001', 'checked', 'a document can go before the AI-use rules that cite it');
select throws_ok($$select pg_temp.in_order('delete from public.grant_opportunities where id = ' || pg_temp.id('priv.opp'),
                                           'delete from public.grant_applications where opportunity_id = ' || pg_temp.id('priv.opp'))$$,
  'P0001', 'checked', 'an agency''s private grant can go before its client''s application on it');

-- ---------------------------------------------------------------- a company delete with a disposed grant document (Task 28c, T23b M-8)

-- comp: a company whose grant document was disposed of (so its delete is no longer refused, GR003) and is quoted by a fact. Its delete
-- reaches the document twice: the vault's company key sets the document's company to null, and the workspace's cascade removes its link.
-- If the set null runs first, the link's key to the document's company is checked while the link is still there.
select pg_temp.account('comp');
select pg_temp.linked_doc('comp');
insert into grant_facts (client_id, workspace_id, claim, source, document_id, location, quote)
  values (pg_temp.id('comp.client'), pg_temp.id('comp.ws'), 'An LLC', 'document', pg_temp.id('comp.doc'), 'page 1', 'Del comp Co is a limited liability company.');
select set_config('app.grant_disposing', 'on', true);
update vault_documents set status = 'disposed', disposed_at = now() where id = pg_temp.id('comp.doc');
select set_config('app.grant_disposing', '', true);

select throws_ok($$select pg_temp.in_order(
    'update public.vault_documents set company_id = null where client_id = ' || pg_temp.id('comp.client') || ' and company_id = ' || pg_temp.id('comp.company'),
    'delete from public.grant_workspaces where id = ' || pg_temp.id('comp.ws'),
    'delete from public.companies where id = ' || pg_temp.id('comp.company'))$$,
  'P0001', 'checked', 'a company''s disposed document can lose its company before its workspace and its link go');
select throws_ok($$select pg_temp.in_order(
    'delete from public.grant_workspaces where id = ' || pg_temp.id('comp.ws'),
    'update public.vault_documents set company_id = null where client_id = ' || pg_temp.id('comp.client') || ' and company_id = ' || pg_temp.id('comp.company'),
    'delete from public.companies where id = ' || pg_temp.id('comp.company'))$$,
  'P0001', 'checked', '... and after them');
select lives_ok($$delete from public.companies where id = pg_temp.id('comp.company')$$, 'a company whose disposed grant document a fact quotes is deleted');
select is((select company_id from vault_documents where id = pg_temp.id('comp.doc')), null::bigint, '... and its document stays in the vault, with no company');
select lives_ok($$delete from public.agencies where id = pg_temp.id('comp.agency')$$, 'and its agency after it');

-- ---------------------------------------------------------------- the deletes

select lives_ok($$delete from public.agencies where id = pg_temp.id('find.agency')$$, 'an agency whose client has a finding citing a fact is deleted');
select is((select code from private.purge_deleted_clients() where client_id = pg_temp.id('purge.client')), 'PURGED',
  'the nightly purge removes a deleted client with a finding citing a fact');
select lives_ok($$delete from public.agencies where id = pg_temp.id('purge.agency')$$, 'and its agency after it');
select lives_ok($$delete from public.agencies where id = pg_temp.id('super.agency')$$, 'an agency whose client has an edited fact is deleted');
select lives_ok($$delete from public.agencies where id = pg_temp.id('doc.agency')$$, 'an agency whose client has a fact quoting a disposed document is deleted');
select lives_ok($$delete from public.agencies where id = pg_temp.id('run.agency')$$, 'an agency whose client has a fact an extraction run read is deleted');
select lives_ok($$delete from public.agencies where id = pg_temp.id('app.agency')$$,
  'an agency whose client has a strategy run and a retention rule of one application is deleted');
select lives_ok($$delete from public.agencies where id = pg_temp.id('know.agency')$$, 'an agency with research on its private grant is deleted');
select lives_ok($$delete from public.agencies where id = pg_temp.id('priv.agency')$$, 'an agency whose client applied to its private grant is deleted');
select lives_ok($$delete from public.agencies where id = pg_temp.id('sweep.agency')$$, 'an agency whose client kept a contract file a fact quotes is deleted');
-- what commit checks: every deferred key, after the cascades are done
select lives_ok($$set constraints all immediate$$, 'every key holds once the deletes are done');
select is(pg_temp.grant_rows_left(), '{}'::text[], 'no grant row of any client, workspace or agency is left');

select * from finish();
rollback;
