begin;
create extension if not exists pgtap with schema extensions;
-- the access helpers need the token's session alive (auth.sessions), as in grants_p3_sources.test.sql. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(44);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Phase 3 Task 51 (spec §18.1; task-51-carries.md): the Phase 4 handoff's database side. public.grant_packet_flags (security invoker, the
-- packet's flags through the three private helpers) and public.grant_page_read_open (the worker's page read: service role only, the vault's
-- machine_read row with reason grant_page_read, GR041 for reviewer comments, GR015 for a disposed document). Fixtures (superuser; rolled
-- back): agency A has AO (owner) and AS (staff, assigned to the funding client F and on its workspace Wx); agency B has BO (owner). F has
-- companies X (Wx) and Y (Wy) with contacts cX and cY, and one application in each workspace (Ax, Ay) on the grant h-1.
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('44444444-4444-4444-4444-444444444444'),
  ('22222222-2222-2222-2222-222222222222');
insert into agencies (name) values ('agency-a'), ('agency-b');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-a', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-a', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-b', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key) select id, 'F', 'funding' from agencies where name = 'agency-a';
insert into client_plans (client_id, internal) select id, true from clients where name = 'F';
insert into client_assignments (agency_id, client_id, user_id)
  select c.agency_id, c.id, '44444444-4444-4444-4444-444444444444'::uuid from clients c where c.name = 'F';
insert into companies (client_id, name) select c.id, v.n from clients c, (values ('X'), ('Y')) v (n) where c.name = 'F';
insert into contacts (client_id, company_id, first_name) select client_id, id, 'c' || name from companies where name in ('X', 'Y');

create temp table fx as
select (select id from clients where name = 'F') as f, (select id from companies where name = 'X') as x, (select id from companies where name = 'Y') as y,
       (select id from contacts where first_name = 'cX') as cx, (select id from contacts where first_name = 'cY') as cy,
       (select id from agencies where name = 'agency-a') as a;
grant select on fx to authenticated, service_role;
create temp table ids (name text, id bigint);
grant select, insert on ids to authenticated, service_role;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
grant execute on function pg_temp.id(text) to authenticated, service_role;
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2', 'amr',
    jsonb_build_array(jsonb_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint)))::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated;
-- an upload begun by the caller into a workspace and arrived, by name: its vault row id as <name>, its link id as g<name>
create function pg_temp.upload(p_name text, p_kind text, p_workspace text default 'Wx') returns void language sql as $$
  insert into ids select v.n, v.i from grant_document_begin(pg_temp.id(p_workspace), p_kind, 'application/pdf', 2048, '\x01dd', 'v1') b,
    lateral (values (p_name, b.id), ('g' || p_name, b.grant_document_id)) v (n, i);
  select vault_document_complete(pg_temp.id(p_name));
$$;
grant execute on function pg_temp.upload(text, text, text) to authenticated;
-- the vault's page-read rows of one vault document
create function pg_temp.reads(p_vault bigint) returns bigint language sql security definer as $$
  select count(*) from public.vault_access_log where item_kind = 'document' and item_id = p_vault and action = 'machine_read' and reason = 'grant_page_read'
$$;
grant execute on function pg_temp.reads(bigint) to authenticated, service_role;

set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'Wx', grant_workspace_create(f, x, cx, array['44444444-4444-4444-4444-444444444444']::uuid[]) from fx;
insert into ids select 'Wy', grant_workspace_create(f, y, cy, array[]::uuid[]) from fx;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select pg_temp.upload('B1', 'business_plan');
select pg_temp.upload('R1', 'reviewer_feedback');
select pg_temp.upload('P1', 'past_application');
select pg_temp.upload('G1', 'business_plan'); -- disposed of below
select pg_temp.upload('S1', 'business_plan'); -- its scan states below
reset role;
-- no scanner is connected, so every file is unscanned: the agency reads them (allow), except where a case below sets its rule
insert into grant_settings (agency_id, unscanned_policy) select a, 'allow' from fx;
insert into grant_opportunities (source_key, source_id, data_origin, retrieved_from, title, official_url, source_status, content_hash)
  values ('grants_gov', 'h-1', 'live', 'https://api.grants.gov', 'A grant', 'https://grants.gov/search-results-detail/h-1', 'posted', 'h-h-1');
insert into grant_applications (client_id, workspace_id, opportunity_id, stage, eligibility_decision)
  select w.client_id, w.id, o.id, 'eligibility_review', 'needs_verification'
  from grant_workspaces w, grant_opportunities o where w.id in (pg_temp.id('Wx'), pg_temp.id('Wy')) and o.source_id = 'h-1';
insert into ids select case when workspace_id = pg_temp.id('Wx') then 'Ax' else 'Ay' end, id from grant_applications;
do $$ begin
  perform set_config('app.grant_disposing', 'on', true);
  update public.vault_documents set status = 'disposed', disposed_at = now() where id = pg_temp.id('G1');
end $$;

-- ---------------------------------------------------------------- grant_page_read_open: the worker's page read

select is(has_function_privilege('authenticated', 'public.grant_page_read_open(bigint, bigint)', 'execute'), false, 'no member may open a page read');
select is(has_function_privilege('anon', 'public.grant_page_read_open(bigint, bigint)', 'execute'), false, 'nor anyone signed out');
select is(has_function_privilege('service_role', 'public.grant_page_read_open(bigint, bigint)', 'execute'), true, 'the worker (service role) may');
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select * from grant_page_read_open(pg_temp.id('Wx'), pg_temp.id('gB1'))$$, '42501', null, 'an owner''s call is refused');
reset role;

set local role service_role;
select is((select count(*) from grant_page_read_open(pg_temp.id('Wx'), pg_temp.id('gB1'))), 1::bigint, 'the worker opens a stored business plan of the workspace');
select is((select row(vault_document_id = pg_temp.id('B1'), wrapped_key is not null, kek_version, client_id = (select f from fx))::text
           from grant_page_read_open(pg_temp.id('Wx'), pg_temp.id('gB1'))), '(t,t,v1,t)', 'with its file''s wrapped key and client');
reset role;
select is(pg_temp.reads(pg_temp.id('B1')), 2::bigint, 'each open writes one machine_read row with reason grant_page_read');
select is((select user_id from vault_access_log where item_id = pg_temp.id('B1') and reason = 'grant_page_read' order by id limit 1),
  '44444444-4444-4444-4444-444444444444'::uuid, 'naming the person who linked the document');

set local role service_role;
select throws_ok($$select * from grant_page_read_open(pg_temp.id('Wx'), pg_temp.id('gR1'))$$, 'GR041', null, 'reviewer comments are refused (GR041)');
select throws_ok($$select * from grant_page_read_open(pg_temp.id('Wx'), pg_temp.id('gG1'))$$, 'GR015', null, 'a disposed document is refused (GR015)');
select throws_ok($$select * from grant_page_read_open(pg_temp.id('Wx'), pg_temp.id('gP1'))$$, '42501', null,
  'a past application with no permission in force is refused');
select is((select count(*) from grant_page_read_open(pg_temp.id('Wy'), pg_temp.id('gB1'))), 0::bigint, 'another workspace''s document opens nothing');
select is((select count(*) from grant_page_read_open(pg_temp.id('Wx'), 0)), 0::bigint, 'nor does an unknown one');
reset role;
-- T51-d I-1: extraction's scan rule, before any key or log row: infected and failed scans never; an unscanned file by the agency's rule
update grant_documents set scan_status = 'infected' where id = pg_temp.id('gS1');
set local role service_role;
select throws_ok($$select * from grant_page_read_open(pg_temp.id('Wx'), pg_temp.id('gS1'))$$, '42501', 'This file did not pass the malware check. It is never read.',
  'a file that did not pass the malware check is refused');
reset role;
update grant_documents set scan_status = 'scan_failed' where id = pg_temp.id('gS1');
set local role service_role;
select throws_ok($$select * from grant_page_read_open(pg_temp.id('Wx'), pg_temp.id('gS1'))$$, '42501', 'This file did not pass the malware check. It is never read.',
  'nor one whose malware check could not finish');
reset role;
update grant_documents set scan_status = 'unscanned' where id = pg_temp.id('gS1');
update grant_settings set unscanned_policy = 'block' where agency_id = (select a from fx);
set local role service_role;
select throws_ok($$select * from grant_page_read_open(pg_temp.id('Wx'), pg_temp.id('gS1'))$$, 'GR010', null, 'an unscanned file under block is refused (GR010)');
reset role;
update grant_settings set unscanned_policy = 'ask' where agency_id = (select a from fx);
set local role service_role;
select throws_ok($$select * from grant_page_read_open(pg_temp.id('Wx'), pg_temp.id('gS1'))$$, 'GR009', null,
  'an unscanned file under ask, with nobody having chosen Read it anyway, is refused (GR009)');
reset role;
update grant_documents set unscanned_ack_by = '44444444-4444-4444-4444-444444444444', unscanned_ack_at = now() where id = pg_temp.id('gS1');
set local role service_role;
select is((select row(count(*), bool_and(policy = 'ask' and acked))::text from grant_page_read_open(pg_temp.id('Wx'), pg_temp.id('gS1'))), '(1,t)',
  'once someone chose Read it anyway, it opens, with the agency''s rule and the choice for the worker''s own scan');
reset role;
select is(pg_temp.reads(pg_temp.id('S1')), 1::bigint, 'only the read that opened is logged');
update grant_settings set unscanned_policy = 'allow' where agency_id = (select a from fx);
select is(pg_temp.reads(pg_temp.id('R1')) + pg_temp.reads(pg_temp.id('G1')) + pg_temp.reads(pg_temp.id('P1')), 0::bigint, 'a refused read logs nothing');
select is(pg_temp.reads(pg_temp.id('B1')), 2::bigint, 'nor does a read of another workspace');
select throws_ok($$insert into vault_access_log (client_id, user_id, item_kind, item_id, action, reason)
  values ((select f from fx), '44444444-4444-4444-4444-444444444444', 'document', pg_temp.id('B1'), 'machine_read', 'grant_page_reading')$$, '23514', null,
  'the log takes no other new reason');

-- ---------------------------------------------------------------- grant_packet_flags: the packet's flags, as the caller reads them

select is((select prosecdef from pg_proc where oid = 'public.grant_packet_flags(bigint)'::regprocedure), false, 'grant_packet_flags is security invoker');
select is(has_function_privilege('authenticated', 'public.grant_packet_flags(bigint)', 'execute'), true, 'members may call it');
select is(has_function_privilege('anon', 'public.grant_packet_flags(bigint)', 'execute'), false, 'nobody signed out may');
select is(has_function_privilege('service_role', 'public.grant_packet_flags(bigint)', 'execute'), false, 'nor the service role, whose helpers it cannot call (M-1)');
select is(has_function_privilege('authenticated', 'private.grant_may_cover_services(bigint, bigint)', 'execute'), false,
  'the services helper itself stays closed to members');

set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(grant_packet_flags(pg_temp.id('Ax')) - 'retrievable_item_ids' - 'stored_document_ids',
  '{"may_cover_services": false, "disclosure_reviewed": false, "consented_document_ids": [], "disclosure_rule_ids": []}'::jsonb,
  'a member of the workspace reads the flags: nothing sold, no disclosure, no permission, no AI disclosure rule');
select is((select row(f @> jsonb_build_array(pg_temp.id('gB1'), pg_temp.id('gR1'), pg_temp.id('gP1')), f @> jsonb_build_array(pg_temp.id('gG1')))::text
           from (select grant_packet_flags(pg_temp.id('Ax')) -> 'stored_document_ids' as f) x), '(t,f)',
  'the workspace''s stored documents are listed; a disposed one is not (M-2)');
select is(grant_packet_flags(pg_temp.id('Ay')), null, 'nothing for an application of a workspace the member is not on');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is(grant_packet_flags(pg_temp.id('Ax')), null, 'nor for another agency''s owner');
reset role;

-- the agency sells software and the program pays for it: may cover our services, and the disclosure's review counts
insert into grant_settings (agency_id, service_expense_types) select a, array['software'] from fx
  on conflict (agency_id) do update set service_expense_types = excluded.service_expense_types;
insert into grant_program_details (opportunity_id, eligible_expense_types) select id, array['software', 'equipment'] from grant_opportunities where source_id = 'h-1';
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(grant_packet_flags(pg_temp.id('Ax')) -> 'may_cover_services', 'true'::jsonb, 'a program that pays for what the agency sells may cover our services');
select is(grant_packet_flags(pg_temp.id('Ax')) -> 'disclosure_reviewed', 'false'::jsonb, 'with no disclosure recorded, none is reviewed');
reset role;
insert into grant_service_disclosures (client_id, workspace_id, opportunity_id, disclosure_version, client_person_name, told_how, told_at)
  select f, pg_temp.id('Wx'), (select id from grant_opportunities where source_id = 'h-1'), 1, 'Dana Lee', 'phone', now() from fx;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(grant_packet_flags(pg_temp.id('Ax')) -> 'disclosure_reviewed', 'false'::jsonb, 'a recorded disclosure with no second review is not reviewed');
reset role;
update grant_service_disclosures set second_reviewer = '11111111-1111-1111-1111-111111111111', second_reviewed_at = now()
  where workspace_id = pg_temp.id('Wx');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(grant_packet_flags(pg_temp.id('Ax')) -> 'disclosure_reviewed', 'true'::jsonb, 'a second review makes it reviewed');
reset role;
update grant_service_disclosures set disclosure_version = 2 where workspace_id = pg_temp.id('Wx');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(grant_packet_flags(pg_temp.id('Ax')) -> 'disclosure_reviewed', 'false'::jsonb, 'only a disclosure of the current version counts');
reset role;

-- a past application's permission (spec §4.8): in force for future applications, then revoked
insert into grant_document_consents (client_id, workspace_id, document_id, purpose, scope, signer_name, signer_role, signed_on, applicant_not_reviewer,
                                     evidence_document_id)
  select f, pg_temp.id('Wx'), pg_temp.id('gP1'), 'past_application_reuse', 'future_applications', 'Dana Lee', 'Owner', '2026-11-01', true, pg_temp.id('gB1') from fx;
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(grant_packet_flags(pg_temp.id('Ax')) -> 'consented_document_ids', jsonb_build_array(pg_temp.id('gP1')), 'a past application with permission in force is listed');
reset role;
set local role service_role;
select is((select count(*) from grant_page_read_open(pg_temp.id('Wx'), pg_temp.id('gP1'))), 1::bigint, 'and the worker may read its pages');
reset role;
update grant_document_consents set revoked_at = now() where document_id = pg_temp.id('gP1');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(grant_packet_flags(pg_temp.id('Ax')) -> 'consented_document_ids', '[]'::jsonb, 'a revoked permission removes it');
reset role;
set local role service_role;
select throws_ok($$select * from grant_page_read_open(pg_temp.id('Wx'), pg_temp.id('gP1'))$$, '42501', null, 'and its pages are refused again');
reset role;

-- a knowledge item the agency may retrieve for this grant, and one superseded
insert into grant_knowledge_items (scope, opportunity_id, doc_type, title, source_url, licence_status, licence_basis, evidence_label, data_origin, retrieved_from,
                                   reviewed_by, reviewed_at)
  select 'program', id, 'reviewer_guidance', v.t, 'https://www.grants.gov/h-1/' || v.n, 'public_domain_us_gov', '17 U.S.C. 105', 'verified', 'live',
         'https://www.grants.gov', '11111111-1111-1111-1111-111111111111', now()
  from grant_opportunities, (values ('Kept guidance', 'kept'), ('Old guidance', 'old')) v (t, n) where source_id = 'h-1';
update grant_knowledge_items set superseded_by = (select id from grant_knowledge_items where title = 'Kept guidance') where title = 'Old guidance';
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is((select row(f @> jsonb_build_array(k.id), f @> jsonb_build_array(o.id))::text
           from (select grant_packet_flags(pg_temp.id('Ax')) -> 'retrievable_item_ids' as f) x,
                grant_knowledge_items k, grant_knowledge_items o where k.title = 'Kept guidance' and o.title = 'Old guidance'), '(t,f)',
  'the grant''s reviewed knowledge is retrievable; a superseded item is not');
reset role;

-- ruling T51-b (the T32 carry): every fresh disclosure rule that applies, in id order; a stale one stays out
insert into grant_knowledge_versions (item_id, text_hash, text_status, text_stored, page_starts, retrieved_from, data_origin)
  select id, encode(sha256(convert_to('kept', 'UTF8')), 'hex'), 'read', true, '{0}', 'https://www.grants.gov', 'live' from grant_knowledge_items where title = 'Kept guidance';
insert into grant_knowledge_sections (version_id, item_id, section_no, heading, char_start, char_end, section_hash, text)
  select v.id, v.item_id, 1, 'AI use', 0, 40, encode(sha256(convert_to('kept', 'UTF8')), 'hex'), 'Say which AI tools helped write the application.'
  from grant_knowledge_versions v join grant_knowledge_items i on i.id = v.item_id where i.title = 'Kept guidance';
insert into grant_ai_use_rules (opportunity_id, owner_agency_id, rule, section_id, quote, source_url, disclosure_text, item_id, approved_at)
  select o.id, (select a from fx), x.r, s.id, 'Say which AI tools helped write the application.', 'https://www.grants.gov/h-1/kept', x.d, s.item_id, now()
  from grant_opportunities o, grant_knowledge_sections s, (values ('disclosure_encouraged', 'Name the AI tools used.'),
       ('disclosure_required', 'Say how AI tools were used.'), ('allowed', null)) x (r, d)
  where o.source_id = 'h-1' and s.heading = 'AI use';
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(grant_packet_flags(pg_temp.id('Ax')) -> 'disclosure_rule_ids',
  (select jsonb_agg(id order by id) from grant_ai_use_rules where rule in ('disclosure_encouraged', 'disclosure_required')),
  'two fresh disclosure rules both count, in id order; a rule that asks no disclosure does not');
reset role;
update grant_ai_use_rules set source_changed_at = now(), source_changed_reason = 'source_changed' where rule = 'disclosure_required';
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(grant_packet_flags(pg_temp.id('Ax')) -> 'disclosure_rule_ids', (select jsonb_agg(id) from grant_ai_use_rules where rule = 'disclosure_encouraged'),
  'a stale one beside a fresh one: only the fresh one');
reset role;
update grant_knowledge_items set licence_expires_on = current_date - 1 where title = 'Kept guidance';
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select is(grant_packet_flags(pg_temp.id('Ax')) -> 'disclosure_rule_ids', '[]'::jsonb, 'nor a rule whose source''s licence has ended');
reset role;

select * from finish();
rollback;
