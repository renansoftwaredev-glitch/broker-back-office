begin;
create extension if not exists pgtap with schema extensions;
-- QF-3 SA2: the access helpers need the token's session alive (auth.sessions). Every user gets a session whose id is the user's id,
-- and the claims below carry it as session_id; users added later get theirs from this trigger. Rolled back with the file.
create function pg_temp.live_session() returns trigger language plpgsql as $$ begin insert into auth.sessions (id, user_id) values (new.id, new.id) on conflict do nothing; return new; end $$;
create trigger live_session after insert on auth.users for each row execute function pg_temp.live_session();
insert into auth.sessions (id, user_id) select id, id from auth.users on conflict do nothing;
select plan(90);

do $$ begin
  if statement_timestamp() = transaction_timestamp() then
    raise exception 'run inside the test file''s transaction';
  end if;
  delete from public.agencies;
end $$;

-- Grant intelligence Task 4 (spec §4.3.2, §11; R4, F5): retention policies, the effective keep-until date, the owner's or admin's
-- disposal, and the five guards that keep a protected grant document from every delete. Fixtures (superuser; rolled back):
-- agency 1: O owner, S staff assigned to client F; companies X and Y in F, contacts cX (X) and cY (Y), and X's deal, lost on 2024-01-01,
-- with contact cX. Agency 2: O2 owner of client G. F's vault documents: Dx (cX's business document received on 2024-06-01, linked to Wx;
-- the vault keeps it to 2026-06-01), De (grant evidence bound to X, not linked), Dg (grant evidence on cY, linked to Wy, its
-- file in storage, cited by a document fact, a staff entry with no quote and a corrected staff entry that kept its quote, ruling T3-a)
-- and Dn (a business document of no company: not protected, the control).
insert into auth.users (id) values ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222'),
  ('44444444-4444-4444-4444-444444444444');
insert into agencies (name) values ('agency-1'), ('agency-2');
insert into agency_members (agency_id, user_id, role)
  select a.id, v.u::uuid, v.r from agencies a
  join (values ('agency-1', '11111111-1111-1111-1111-111111111111', 'owner'),
               ('agency-1', '44444444-4444-4444-4444-444444444444', 'staff'),
               ('agency-2', '22222222-2222-2222-2222-222222222222', 'owner')) v (n, u, r) on v.n = a.name;
insert into clients (agency_id, name, pack_key)
  select a.id, v.c, 'funding' from agencies a join (values ('agency-1', 'F'), ('agency-2', 'G')) v (n, c) on v.n = a.name;
insert into client_assignments (agency_id, client_id, user_id) select agency_id, id, '44444444-4444-4444-4444-444444444444' from clients where name = 'F';
insert into companies (client_id, name) select c.id, v.n from clients c, (values ('X'), ('Y')) v (n) where c.name = 'F';
insert into contacts (client_id, company_id, first_name) select client_id, id, 'c' || name from companies;
insert into pipelines (client_id, key, name) select id, 'sales', 'Sales' from clients where name = 'F';
insert into pipeline_stages (client_id, pipeline_id, key, name, kind) select p.client_id, p.id, v.k, v.k, v.k from pipelines p, (values ('open'), ('lost')) v (k);
insert into opportunities (client_id, pipeline_id, stage_id, company_id, contact_id, name, status, closed_at)
  select s.client_id, s.pipeline_id, s.id, k.company_id, k.id, 'deal X', 'lost', '2024-01-01 12:00+00'
  from pipeline_stages s join contacts k on k.client_id = s.client_id and k.first_name = 'cX' where s.kind = 'lost';
insert into vault_documents (client_id, contact_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select c.id, v.contact, v.company, v.class, v.name, 'application/pdf', 10, 'stored', 'staff', c.id || '/' || gen_random_uuid()
  from clients c, (values
    ('business_document', 'business-document-1.pdf', (select id from contacts where first_name = 'cX'), null::bigint),
    ('grant_evidence', 'grant-evidence-1.pdf', null, (select id from companies where name = 'X')),
    ('grant_evidence', 'grant-evidence-2.pdf', (select id from contacts where first_name = 'cY'), (select id from companies where name = 'Y')),
    ('business_document', 'business-document-2.pdf', null, null)) v (class, name, contact, company)
  where c.name = 'F';
update vault_documents set received_on = '2024-06-01' where file_name = 'business-document-1.pdf';
insert into private.vault_secrets (client_id, document_id, wrapped_key, kek_version) select client_id, id, '\x01aa', 'v1' from vault_documents;
insert into storage.objects (bucket_id, name) select 'vault', storage_path from vault_documents where file_name = 'grant-evidence-2.pdf';

create temp table fx as
select (select id from clients where name = 'F') as f,
       (select id from agencies where name = 'agency-1') as agency, (select id from agencies where name = 'agency-2') as agency2,
       (select id from companies where name = 'X') as x, (select id from companies where name = 'Y') as y,
       (select id from contacts where first_name = 'cX') as cx, (select id from contacts where first_name = 'cY') as cy,
       (select id from opportunities where name = 'deal X') as deal,
       (select id from pipeline_stages where kind = 'open') as open_stage, (select id from pipeline_stages where kind = 'lost') as lost_stage,
       (select id from vault_documents where file_name = 'business-document-1.pdf') as dx,
       (select id from vault_documents where file_name = 'grant-evidence-1.pdf') as de,
       (select id from vault_documents where file_name = 'grant-evidence-2.pdf') as dg,
       (select id from vault_documents where file_name = 'business-document-2.pdf') as dn;
grant select on fx to authenticated, service_role;
create temp table ids (name text, id bigint);
grant select, insert on ids to authenticated;
create function pg_temp.id(p_name text) returns bigint language sql stable as $$ select id from ids where name = p_name $$;
grant execute on function pg_temp.id(text) to authenticated;
create function pg_temp.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'session_id', p_id, 'aal', 'aal2')::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated;

select is((select retain_until from vault_documents where id = (select dx from fx)), '2026-06-01'::date,
  'the vault keeps Dx two years after it was received (after cX''s deal closed)');

-- the workspaces and links, as the owner
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'Wx', grant_workspace_create(f, x, cx, array['44444444-4444-4444-4444-444444444444']::uuid[]) from fx;
insert into ids select 'Wy', grant_workspace_create(f, y, cy, array[]::uuid[]) from fx;
select grant_document_link(pg_temp.id('Wx'), dx, 'business_plan') from fx;
select grant_document_link(pg_temp.id('Wy'), dg, 'award_notice') from fx;
reset role;
insert into grant_facts (client_id, workspace_id, claim, source, document_id, location, quote)
  select f, pg_temp.id('Wy'), 'Award made', 'document', dg, 'page 1', 'The award was made on 1 May.' from fx;
insert into grant_facts (client_id, workspace_id, claim, source, document_id) select f, pg_temp.id('Wy'), 'Award amount', 'staff_entry', dg from fx;
insert into grant_facts (client_id, workspace_id, claim, source, document_id, location, quote)
  select f, pg_temp.id('Wy'), 'Award made in May', 'staff_entry', dg, 'page 1', 'The award was made on 1 May.' from fx;
-- every date has passed, so only the guards keep them (set past the date trigger, which would put grant evidence back to its own)
alter table vault_documents disable trigger vault_documents_grant_retain;
update vault_documents set retain_until = current_date - 10;
alter table vault_documents enable trigger vault_documents_grant_retain;

-- ---------------------------------------------------------------- what is protected, and the vault's own jobs skip it (guard 4)

select is((select array[private.grant_document_protected(dx), private.grant_document_protected(de), private.grant_document_protected(dg),
                        private.grant_document_protected(dn)] from fx),
  array[true, true, true, false], 'linked and grant-evidence documents are protected; an ordinary one is not');
set local role service_role;
select is((select array_agg(id order by id) from vault_dispose_due(100) where kind = 'document'), (select array[dn] from fx),
  'the automatic disposal lists no grant evidence and no linked document, only the ordinary one');
reset role;
-- other runs' queued removals (e2e disposals) are not this test's: the queue starts empty here, as in vault_removals.test.sql
delete from private.vault_removals;
insert into private.vault_removals (storage_path, client_id) select storage_path, client_id from vault_documents where id = (select de from fx);
set local role service_role;
select is((select count(*) from vault_removals_due(100)), 0::bigint, 'the removal queue skips a protected document''s object');
select throws_ok($$select vault_mark_disposed((select f from fx), 'document', (select de from fx))$$, 'GR003', null,
  'the vault''s own disposal of a protected document is refused even when called directly');
reset role;

-- ---------------------------------------------------------------- deletes (guards 1-3, 5)

select throws_ok($$delete from companies where id = (select x from fx)$$, 'GR003', 'This company has grant documents that must still be kept.',
  'deleting company X with a protected document is refused');
select throws_ok($$delete from clients where id = (select f from fx)$$, 'GR003', null, 'deleting client F (the cascade path) is refused');
select is((select array[(select count(*) from vault_documents where id in (dx, de, dg)), (select count(*) from grant_documents)] from fx),
  array[3, 2]::bigint[], '... and every document row and link is still there');
-- guard 1 on its own inside the cascade: with guards 2 and 3 off, the vault row's trigger still refuses. Task 28c: the links' key to their
-- document is checked at commit now; ALTER TABLE refuses to run while its checks of the links made above wait, so they run here first
set constraints public.grant_documents_client_id_company_id_vault_document_id_fkey immediate;
alter table clients disable trigger clients_grant_kept;
alter table companies disable trigger companies_grant_kept;
alter table grant_workspaces disable trigger grant_workspaces_kept;
alter table grant_documents disable trigger grant_documents_kept;
select throws_ok($$delete from clients where id = (select f from fx)$$, 'GR003', null,
  'with only guard 1 on, the client cascade is still refused at the vault row');
alter table clients enable trigger clients_grant_kept;
alter table companies enable trigger companies_grant_kept;
alter table grant_workspaces enable trigger grant_workspaces_kept;
alter table grant_documents enable trigger grant_documents_kept;
set constraints public.grant_documents_client_id_company_id_vault_document_id_fkey deferred;
select throws_ok($$delete from agencies where id = (select agency from fx)$$, 'GR003', null, 'an agency delete cascading to F is refused too');
select throws_ok($$delete from grant_workspaces where id = pg_temp.id('Wx')$$, 'GR003', null, 'deleting workspace Wx is refused');
select throws_ok($$delete from vault_documents where id = (select dx from fx)$$, 'GR003', null, 'a direct delete of linked Dx, as superuser, is refused');
select throws_ok($$delete from vault_documents where id = (select de from fx)$$, 'GR003', null, '... and of unlinked grant evidence De');
select throws_ok($$delete from grant_documents where vault_document_id = (select dx from fx)$$, 'GR003', null,
  'a raw delete of a link outside disposal is refused');
set local role service_role;
select throws_ok($$delete from vault_documents where id = (select dx from fx)$$, 'GR003', null, 'the service role''s delete is refused');
select throws_ok($$update vault_documents set status = 'disposed', disposed_at = now() where id = (select dx from fx)$$, 'GR003', null,
  '... and so is its disposing of one by hand');
select throws_ok($$update vault_documents set class = 'business_document' where id = (select de from fx)$$, 'GR003', null,
  '... or taking De out of grant evidence, which would leave it deletable');
reset role;
set local role authenticated;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$delete from vault_documents where id = (select dx from fx)$$,
  case when has_table_privilege('authenticated', 'public.vault_documents', 'delete') then 'GR003' else '42501' end, null,
  'the owner cannot delete a protected vault document');
select throws_ok($$delete from grant_documents where vault_document_id = (select dx from fx)$$,
  case when has_table_privilege('authenticated', 'public.grant_documents', 'delete') then 'GR003' else '42501' end, null,
  '... nor its link');
reset role;
select is((select array_agg(has_table_privilege(r, t, 'truncate')) from unnest(array['authenticated', 'service_role']) r,
           unnest(array['public.vault_documents', 'public.grant_documents']) t),
  array[false, false, false, false], 'no API role can truncate either table');
select is((select array_agg(has_any_column_privilege(r, 'public.grant_documents', 'update') order by r) from unnest(array['anon', 'authenticated', 'service_role']) r),
  array[false, false, false], 'no API role can update a link, so none can be repointed without a delete');
select is((select count(*) from vault_documents, fx where id in (dx, de, dg)), 3::bigint, 'every protected document is still there');

-- the nightly sweep of unused written-contract files skips protected ones: 1000 of them (its nightly limit) leave room for the rest
insert into vault_documents (client_id, company_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select f, x, 'grant_evidence', 'grant-evidence-' || n || '.pdf', 'application/pdf', 10, 'stored', 'staff', f || '/' || gen_random_uuid()
  from fx, generate_series(1000, 1999) n;
insert into vault_documents (client_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select f, 'contract', 'contract-1.pdf', 'application/pdf', 10, 'stored', 'staff', f || '/' || gen_random_uuid() from fx;
insert into signing_written_files (document_id, client_id)
  select id, client_id from vault_documents where file_name = 'contract-1.pdf' or file_name ~ '^grant-evidence-1[0-9]{3}\.pdf$';
select is(private.signing_written_sweep(), 1, 'the written-file sweep passes over 1000 protected files and removes the one it may');
select is((select count(*) from vault_documents where file_name ~ '^grant-evidence-1[0-9]{3}\.pdf$'), 1000::bigint, '... and keeps all 1000');

-- Dr, a business document on X's deal, linked to Wx: the vault's date for it (2026-01-01) has passed
insert into vault_documents (client_id, opportunity_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select f, deal, 'business_document', 'business-document-4.pdf', 'application/pdf', 10, 'stored', 'staff', f || '/' || gen_random_uuid() from fx;
insert into ids select 'Dr', id from vault_documents where file_name = 'business-document-4.pdf';
set local role authenticated;
select grant_document_link(pg_temp.id('Wx'), pg_temp.id('Dr'), 'other');
reset role;

-- the vault's own date triggers (ruling T4-e): a reopened deal and a contact delete leave Dx at its effective date
update opportunities set stage_id = (select open_stage from fx), status = 'open', closed_at = null where id = (select deal from fx);
select is((select retain_until from vault_documents where id = (select dx from fx)), current_date - 10,
  'reopening cX''s deal (the vault clears the date of a document in use) leaves Dx at its effective date');
select is((select retain_until from vault_documents where id = pg_temp.id('Dr')), '2026-01-01'::date,
  '... and Dr at its restored date, which has passed');
set local role authenticated;
select throws_ok($$select grant_dispose_confirm(pg_temp.id('Dr'), 'Retention ended')$$, 'GR003', null,
  'but Dr is not disposed while its deal is open again: the vault would keep it (ruling T4-g)');
reset role;
select lives_ok($$delete from contacts where id = (select cx from fx)$$, 'deleting Dx''s contact works');
select is((select array[contact_id, company_id] from vault_documents where id = (select dx from fx)), (select array[null, x] from fx),
  '... Dx stays, with no contact and company X kept');
select is((select retain_until from vault_documents where id = (select dx from fx)), current_date - 10,
  '... and the vault''s recompute for the lost contact does not move its date either');

-- ---------------------------------------------------------------- policies and assignments

select is((select array_agg(name || ' ' || active || ' ' || basis order by owner_agency_id) from grant_retention_policies),
  array['Example: confirm before use false agency'], 'one example per agency on first use (Wx''s creation), off; Wy added none; agency 2 has none');
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_retention_policy_save((select agency from fx), null, 'Federal awards', 'federal', '2 CFR 200.334', null, 36,
  'final_financial_report', 'all', null, true)$$, 'GR004', 'Only owners and admins can do this for grants.', 'staff cannot save a policy');
select is((select count(*) from grant_retention_policies), 1::bigint, 'staff read their agency''s policies');
select is((select count(*) from grant_retention_assignments), 0::bigint, 'staff read the assignments of their workspace (none yet)');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select is((select count(*) from grant_retention_policies), 0::bigint, 'another agency reads none of them');
select throws_ok($$select grant_retention_policy_save((select agency from fx), null, 'x', 'agency', null, null, 1, 'custom_date', 'all', null, false)$$,
  '42501', null, 'nor saves one');
insert into ids select 'P2', grant_retention_policy_save(agency2, null, 'Other agency', 'agency', null, null, 12, 'custom_date', 'all', null, true) from fx;
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
insert into ids select 'P1', grant_retention_policy_save(agency, null, 'Federal awards', 'federal', '2 CFR 200.334',
  'https://www.ecfr.gov/current/title-2/section-200.334', 36, 'final_financial_report', 'all', null, true) from fx;
select is((select approved_by::text || ' ' || (approved_at is not null) || ' ' || created_by::text from grant_retention_policies where id = pg_temp.id('P1')),
  '11111111-1111-1111-1111-111111111111 true 11111111-1111-1111-1111-111111111111', 'an active policy carries who approved it and when');
select throws_ok($$select grant_retention_policy_save((select agency from fx), null, 'x', 'agency', null, null, 0, 'custom_date', 'all', null, false)$$,
  '23514', null, 'a period is at least a month');
select throws_ok($$select grant_retention_policy_save((select agency from fx), null, 'x', 'agency', null, null, 12, 'custom_date', 'kind', null, false)$$,
  '23514', null, 'a policy for one kind names the kind');
select throws_ok($$select grant_retention_assign(pg_temp.id('Wy'), pg_temp.id('P2'), (select dg from fx), null, true)$$, 'GR025', null,
  'another agency''s policy cannot be assigned');
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_retention_assign(pg_temp.id('Wx'), pg_temp.id('P1'), null, null, true)$$, 'GR004', null, 'staff cannot assign one');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');

-- ---------------------------------------------------------------- disposal (Dg, grant evidence of Wy)

select lives_ok($$select grant_retention_assign(pg_temp.id('Wy'), pg_temp.id('P1'), (select dg from fx), null, true)$$,
  'the owner assigns the federal rule to Dg, its event date not known yet');
select is((select retain_until from vault_documents where id = (select dg from fx)), null::date, 'Dg''s keep-until is unknown, so it is kept');
select throws_ok($$select grant_dispose_confirm((select dg from fx), 'Retention ended')$$, 'GR003', null, 'disposal is refused while the date is unknown');
select lives_ok($$select grant_retention_assign(pg_temp.id('Wy'), pg_temp.id('P1'), (select dg from fx), current_date - 1, true)$$,
  'the owner enters the final financial report date');
select is((select retain_until from vault_documents where id = (select dg from fx)), ((current_date - 1) + interval '36 months')::date,
  'Dg is kept 36 months from it');
reset role;
delete from contacts where id = (select cy from fx);
select is((select array[(contact_id is null)::text, retain_until::text] from vault_documents where id = (select dg from fx)),
  array['true', ((current_date - 1) + interval '36 months')::date::text],
  'deleting Dg''s contact (the vault''s recompute clears grant evidence''s date) leaves Dg at its effective date');
set local role authenticated;
select throws_ok($$select grant_dispose_confirm((select dg from fx), 'Retention ended')$$, 'GR003', null, 'disposal is refused before the date');
select lives_ok($$select grant_retention_assign(pg_temp.id('Wy'), pg_temp.id('P1'), (select dg from fx), (current_date - interval '37 months')::date, true)$$,
  'the date is corrected to 37 months ago');
select is((select retain_until from vault_documents where id = (select dg from fx)),
  ((current_date - interval '37 months')::date + interval '36 months')::date, 'grant evidence follows the corrected date');
-- a second, shorter rule on all of Wy: it applies, but the federal rule decides
insert into ids select 'P5', grant_retention_policy_save(agency, null, 'Funder terms', 'funder', null, null, 12, 'custom_date', 'all', null, true) from fx;
select grant_retention_assign(pg_temp.id('Wy'), pg_temp.id('P5'), null, '2020-01-01', true);
reset role;
update vault_documents set legal_hold = true where id = (select dg from fx);
set local role authenticated;
select throws_ok($$select grant_dispose_confirm((select dg from fx), 'Retention ended')$$, 'GR003', null, 'disposal is refused under a legal hold');
reset role;
update vault_documents set legal_hold = false where id = (select dg from fx);
set local role authenticated;
select pg_temp.as_user('44444444-4444-4444-4444-444444444444');
select throws_ok($$select grant_dispose_confirm((select dg from fx), 'Retention ended')$$, 'GR004', null, 'staff cannot confirm a disposal');
select pg_temp.as_user('22222222-2222-2222-2222-222222222222');
select throws_ok($$select grant_dispose_confirm((select dg from fx), 'Retention ended')$$, '42501', null, 'nor another agency');
select pg_temp.as_user('11111111-1111-1111-1111-111111111111');
select throws_ok($$select grant_dispose_confirm((select dg from fx), '  ')$$, 'GR022', null, 'a disposal says why');
select lives_ok($$select grant_dispose_confirm((select dg from fx), 'Retention ended')$$, 'after the date with no hold, the owner disposes of Dg');
reset role;
select is((select status || ' ' || (disposed_at is not null) from vault_documents where id = (select dg from fx)), 'disposed true',
  'Dg is disposed through the vault''s own path (a soft delete)');
select is((select count(*) from private.vault_secrets where document_id = (select dg from fx)), 0::bigint, '... its key is gone');
select is((select array_agg(coalesce(quote, 'null') order by id) from grant_facts where document_id = (select dg from fx)),
  array['[document disposed]', 'null', '[document disposed]'],
  'the quote of every fact citing Dg is blanked, the corrected staff entry''s too; a fact with no quote keeps none');
select is((select count(*) from grant_facts where document_id = (select dg from fx)), 3::bigint, '... and the facts themselves stay');
set local role service_role;
select ok((select dg from fx) in (select id from vault_dispose_due(100) where kind = 'document'),
  'once disposed, Dg is listed by the disposed-with-its-file branch, so the daily run removes the file');
reset role;
select is(coalesce(current_setting('app.grant_disposing', true), ''), '', 'the disposal flag is off again after the call, in the same transaction');
select throws_ok($$delete from vault_documents where id = (select de from fx)$$, 'GR003', null, '... so a later delete of De is still refused');
select is((select after - 'note' from audit_log where action = 'grant_document.dispose' and object_id = (select dg from fx)::text),
  (select jsonb_build_object('vault_document_id', dg, 'keep_until', ((current_date - interval '37 months')::date + interval '36 months')::date,
                             'policy_ids', jsonb_build_array(pg_temp.id('P1'), pg_temp.id('P5')),
                             'deciding_policy_ids', jsonb_build_array(pg_temp.id('P1')),
                             'fact_ids', (select jsonb_agg(id order by id) from grant_facts where document_id = dg and quote is not null)) from fx),
  'the disposal is audited with ids, the date, every policy that applied and the one that decided, never a quote');
select is((select array_agg(action order by id) from audit_log where action like 'grant_retention.%' or action = 'grant_document.dispose'),
  array['grant_retention.policy_save', 'grant_retention.policy_save', 'grant_retention.policy_save', 'grant_retention.assign', 'grant_retention.assign',
        'grant_retention.assign', 'grant_retention.policy_save', 'grant_retention.assign', 'grant_document.dispose'],
  'the example, each save, each assignment and the disposal are audited');
set local role authenticated;
select throws_ok($$select grant_dispose_confirm((select dg from fx), 'again')$$, '22023', null, 'a disposed document is not disposed again');
reset role;
-- only after the approved disposal can the rows go
select lives_ok($$delete from companies where id = (select y from fx)$$, 'company Y, whose only document is disposed, can now be deleted');
select lives_ok($$delete from vault_documents where id = (select dg from fx)$$, '... and so can Dg''s row');

-- ---------------------------------------------------------------- a linked loan document (Dx): never before the vault's own date

update vault_documents set retain_until = '2030-01-01' where id = (select dx from fx);
set local role authenticated;
select lives_ok($$select grant_retention_assign(pg_temp.id('Wx'), pg_temp.id('P1'), null, '2020-01-01', true)$$,
  'the federal rule on all of Wx, its date long past');
select is((select retain_until from vault_documents where id = (select dx from fx)), '2030-01-01'::date, 'the vault''s own later date stays');
select throws_ok($$select grant_dispose_confirm((select dx from fx), 'Retention ended')$$, 'GR003', null,
  'a loan document whose vault date is later than the policy''s is not disposed');
reset role;
-- documents linked later: grant evidence of X, and a business document on X's deal (open again, so the vault has no date for it)
insert into vault_documents (client_id, company_id, opportunity_id, class, file_name, mime, size_bytes, status, source, storage_path)
  select f, v.company, v.deal, v.class, v.name, 'application/pdf', 10, 'stored', 'staff', f || '/' || gen_random_uuid()
  from fx, (values ('grant_evidence', 'grant-evidence-3.pdf', (select x from fx), null::bigint),
                   ('business_document', 'business-document-3.pdf', null, (select deal from fx)),
                   ('business_document', 'business-document-5.pdf', (select x from fx), null)) v (class, name, company, deal);
insert into ids select 'Dl', id from vault_documents where file_name = 'grant-evidence-3.pdf';
insert into ids select 'Dm', id from vault_documents where file_name = 'business-document-3.pdf';
insert into ids select 'Dv', id from vault_documents where file_name = 'business-document-5.pdf';
set local role authenticated;
select grant_document_link(pg_temp.id('Wx'), pg_temp.id('Dl'), 'other');
select grant_document_link(pg_temp.id('Wx'), pg_temp.id('Dm'), 'other');
select grant_document_link(pg_temp.id('Wx'), pg_temp.id('Dv'), 'other');
select is((select retain_until from vault_documents where id = pg_temp.id('Dl')), '2023-01-01'::date,
  'grant evidence linked later takes the workspace''s federal rule at once');
reset role;
select is((select array[private.grant_retention_recompute(pg_temp.id('Dm'))::text, retain_until::text] from vault_documents where id = pg_temp.id('Dm')),
  array[null, null]::text[], 'a loan document the vault never had a date for (its deal is open) is kept, its keep-until unknown');
select is((select row(until, unknown)::text from private.grant_retention_keep(pg_temp.id('Dv'))), row(null::date, true)::text,
  'a linked document never received (no contact, no deal, no received date) reads unknown, so it is kept');
-- X's deal closes again: the vault no longer keeps Dr, and its date has passed
update opportunities set stage_id = (select lost_stage from fx), status = 'lost', closed_at = '2024-01-01 12:00+00' where id = (select deal from fx);
set local role authenticated;
select lives_ok($$select grant_dispose_confirm(pg_temp.id('Dr'), 'Deal closed, retention ended')$$,
  'once the deal is closed again and the date has passed, Dr is disposed');
reset role;
set local role authenticated;
insert into ids select 'P3', grant_retention_policy_save(agency, null, 'Contract', 'contract', 'Section 9', null, 120, 'contract_end', 'all', null, true) from fx;
select grant_retention_assign(pg_temp.id('Wx'), pg_temp.id('P3'), null, '2025-01-01', true);
select is((select retain_until from vault_documents where id = (select dx from fx)), '2035-01-01'::date, 'a longer rule moves it later');
select grant_retention_assign(pg_temp.id('Wx'), pg_temp.id('P3'), null, null, false);
select is((select retain_until from vault_documents where id = (select dx from fx)), '2035-01-01'::date,
  'removing that rule never moves a linked loan document earlier');
reset role;
update vault_documents set retain_until = '2027-01-01' where id = (select dx from fx);
select is((select retain_until from vault_documents where id = (select dx from fx)), '2035-01-01'::date,
  'a lower date written over it goes back: a linked loan document never ends below its previous effective date');
set local role authenticated;
select grant_retention_assign(pg_temp.id('Wx'), (select id from grant_retention_policies where name = 'Example: confirm before use'), null, null, true);
insert into ids select 'P4', grant_retention_policy_save(agency, null, 'Budgets', 'funder', null, null, 12, 'award_closeout', 'kind', 'project_budget', true) from fx;
select grant_retention_assign(pg_temp.id('Wx'), pg_temp.id('P4'), null, null, true);
reset role;
select is(private.grant_retention_recompute((select dx from fx)), '2035-01-01'::date,
  'an inactive policy and a policy for another kind do not apply, even with unknown dates');
set local role authenticated;
select grant_retention_policy_save(agency, pg_temp.id('P4'), 'Budgets', 'funder', null, null, 12, 'award_closeout', 'all', null, true) from fx;
select is((select retain_until from vault_documents where id = (select dx from fx)), '2035-01-01'::date,
  'once P4 applies to all, its unknown date keeps Dx as it is');
reset role;
select is(private.grant_retention_recompute((select dx from fx)), null::date, '... and its keep-until reads unknown');

-- ---------------------------------------------------------------- the nightly purge says why it keeps F

update clients set deleted_at = now() - interval '31 days', deleted_from_status = 'active', status = 'archived' where id = (select f from fx);
select is((select array_agg(p.code) from private.purge_deleted_clients() p), array['GR003'], 'the purge keeps F, which owns protected grant documents');
select is((select kept_reason from clients where id = (select f from fx)), 'Kept: it holds grant documents that must still be kept',
  '... and says why in words');

-- ---------------------------------------------------------------- the SQL mirror of effectiveKeepUntil (tests/unit/grants/retention.test.ts)

select is((select until from private.grant_keep_until(array[1, 2], array[36, 84], array['2026-01-01', '2026-06-01']::date[], null)),
  '2033-06-01'::date, 'takes the latest date of all rules');
select is((select row(until, unknown, reasons)::text from private.grant_keep_until(array[1], array[36], array[null]::date[], '2027-01-01')),
  row(null::date, true, array[1]::bigint[])::text, 'is unknown while any event date is unknown');
select is((select until from private.grant_keep_until(array[1], array[1], array['2026-01-01']::date[], '2030-01-01')), '2030-01-01'::date,
  'never shortens the vault''s own date');
select is((select row(until, unknown, reasons)::text from private.grant_keep_until(array[3, 2, 3], array[1, 1, 1],
             array['2026-01-31', '2026-01-31', '2026-01-31']::date[], '2026-02-01')),
  row('2026-02-28'::date, false, array[2, 3]::bigint[])::text, 'names the rules that set the date, once each, and clamps to the month''s end');
select is((select row(until, unknown, reasons)::text from private.grant_keep_until(array[]::bigint[], array[]::int[], array[]::date[], null)),
  row(null::date, false, array[]::bigint[])::text, 'no rule and no vault date: no date and no reason');

-- ---------------------------------------------------------------- privileges and definer hygiene

select is((select array_agg(f || ' ' || r order by f, r)
           from unnest(array['private.grant_keep_until(bigint[], int[], date[], date)', 'private.grant_document_protected(bigint)',
                             'private.grant_retention_keep(bigint)', 'private.grant_retention_recompute(bigint)', 'private.grant_retention_linked()',
                             'private.grant_retention_kept_date()', 'private.grant_document_kept()', 'private.grant_retention_example()',
                             'private.vault_document_company_kept()', 'private.signing_written_sweep()', 'private.purge_deleted_clients()']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, f, 'execute')),
  null, 'no API role calls this migration''s private functions');
select is((select array_agg(f || ' ' || r order by f, r)
           -- Task 20 re-created the two with a last, defaulted parameter (applies_stage, application_id)
           from unnest(array['public.grant_retention_policy_save(bigint, bigint, text, text, text, text, int, text, text, text, boolean, text)',
                             'public.grant_retention_assign(bigint, bigint, bigint, date, boolean, bigint)', 'public.grant_dispose_confirm(bigint, text)',
                             'public.vault_dispose_due(int, text, bigint)']) f,
                unnest(array['anon', 'authenticated', 'service_role']) r
           where has_function_privilege(r, f, 'execute')),
  array['public.grant_dispose_confirm(bigint, text) authenticated', 'public.grant_retention_assign(bigint, bigint, bigint, date, boolean, bigint) authenticated',
        'public.grant_retention_policy_save(bigint, bigint, text, text, text, text, int, text, text, text, boolean, text) authenticated',
        'public.vault_dispose_due(int, text, bigint) service_role'],
  'the three user functions are callable by authenticated only; the disposal listing stays the service role''s');
select is((select count(*) from pg_proc p
           where p.proname in ('grant_document_protected', 'grant_retention_keep', 'grant_retention_recompute', 'grant_retention_linked',
                               'grant_retention_kept_date', 'grant_document_kept', 'grant_retention_example', 'grant_retention_policy_save',
                               'grant_retention_assign', 'grant_dispose_confirm', 'vault_dispose_due', 'vault_document_company_kept',
                               'signing_written_sweep', 'purge_deleted_clients')
             and p.prosecdef and p.proconfig @> array['search_path=""']),
  14::bigint, 'every definer of this migration has an empty search_path');

select * from finish();
rollback;
