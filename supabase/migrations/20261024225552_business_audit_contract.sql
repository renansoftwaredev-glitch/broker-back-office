-- Audit Task 15 (audit spec §9, §11; plan refresh §T15): the finding contract outbound (2e) reads, and the evidence files' retention.
--  * public.business_audit_findings_for_company: the contract OB §3c asked for, version 1. The open gaps of the company's newest reviewed
--    audit, each with its id, kind, severity, measured_at, its proof (evidence ids), its plain sentence (prospect-safe), its stable key
--    (src/lib/business-audit/checks.ts FINDINGS; a key is never renamed or reused: a change of meaning is a new key) and check, and
--    `stale` once measured more than 30 days ago (FINDING_RECHECK_DAYS: outbound checks again before quoting it). `v` is the contract's
--    version: a change to these columns or their meaning is a new version. Live Google findings are never stored, so never in it.
--    For members who reach the client (owners, admins and staff assigned to Trifecta's account), like every audit read.
--  * Evidence files leave Storage the vault's way (20261017182834_vault_removals.sql, 20261017200203_vault_orphans.sql); the vault code is
--    untouched. The database cannot remove an object (storage.protect_delete), so private.audit_evidence_removals lists them, filled by:
--      - the 13-month expiry (spec §9; RETENTION_MONTHS): a screenshot's path and a quote older than 13 months are cleared, and the row
--        stays, so its finding keeps its dated proof; the file it named is listed;
--      - a clients after-delete trigger: the purge (private.purge_deleted_clients) deletes a client's rows by cascade and leaves its
--        objects, so every object in its folder of the bucket is listed in the delete's own statement;
--      - the orphan pass over audit-evidence/<client>/<audit>/<uuid>.<ext>: an object no evidence row names, whose audit is gone (a deleted
--        audit or company) or that is more than a day old [A] (an upload begun and never recorded, a screenshot whose check was not saved).
--    The expiry and the orphan pass run nightly at 03:05 UTC (audit-evidence-retention), and once here for the backlog. A client in Deleted
--    (trash, restorable) is skipped by both. They read storage.objects as postgres, which needs rolbypassrls (docs/go-live.md §3), as the
--    vault's passes do. The audit worker's runs in the 03:00 UTC hour (src/lib/business-audit/server.ts, removeListedEvidence) remove the
--    listed objects through the Storage API with the service role, then business_audit_removals_done, for one client through scopedDb,
--    drops each path whose object is gone. A Storage error keeps the rows, so the next run tries again; running twice removes nothing twice.

-- ---------------------------------------------------------------- the finding contract

create function public.business_audit_findings_for_company(p_client_id bigint, p_company_id bigint)
returns table (v smallint, id bigint, kind text, severity smallint, measured_at timestamptz, evidence_ids bigint[], sentence text, key text, check_key text,
               audit_id bigint, stale boolean)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_client_access(p_client_id);
  return query
  select 1::smallint, f.id, f.kind, f.severity, f.measured_at, f.evidence_ids, f.sentence, f.key, f.check_key, f.audit_id,
         f.measured_at < now() - interval '30 days'
  from public.business_audit_findings f
  where f.client_id = p_client_id and f.kind = 'lack' and f.status = 'open'
    and f.audit_id = (select a.id from public.business_audits a
                      where a.client_id = p_client_id and a.company_id = p_company_id and a.status = 'done'
                      order by a.reviewed_at desc, a.id desc limit 1)
  order by f.severity desc, f.id;
end;
$$;
revoke execute on function public.business_audit_findings_for_company(bigint, bigint) from public, anon;
grant execute on function public.business_audit_findings_for_company(bigint, bigint) to authenticated;

-- ---------------------------------------------------------------- the removal list

-- '<client id>/<audit id>/<uuid>.<png|jpg|jpeg|webp>', the bucket's path shape (business_audit_evidence_storage_path_check)
create table private.audit_evidence_removals (
  storage_path text primary key,
  client_id bigint not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint audit_evidence_removals_path_check check (
    storage_path ~ '^[1-9][0-9]*/[1-9][0-9]*/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpe?g|webp)$'
    and split_part(storage_path, '/', 1) = client_id::text)
);
create index audit_evidence_removals_client_idx on private.audit_evidence_removals (client_id, storage_path);
create trigger set_updated_at before update on private.audit_evidence_removals for each row execute function private.set_updated_at();
alter table private.audit_evidence_removals enable row level security; -- no policy: closed even if a grant ever slips
revoke all on private.audit_evidence_removals from public, anon, authenticated, service_role;

-- Once per delete statement: every object in each deleted client's own folder of the bucket. 'like <id>/%' never reaches another folder
-- (an id is digits only, and the slash ends it), and the name must have the bucket's path shape.
-- ponytail: a pattern from a column cannot use the name index, so each delete statement scans the bucket's objects once (the purge deletes
-- one client a statement); a range on name collate "C" if the bucket grows into the millions.
create function private.business_audit_clients_list_files() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into private.audit_evidence_removals (storage_path, client_id)
  select o.name, g.id
  from gone g
  join storage.objects o on o.bucket_id = 'audit-evidence' and o.name like g.id::text || '/%'
  where o.name ~ ('^' || g.id::text || '/[1-9][0-9]*/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpe?g|webp)$')
  on conflict (storage_path) do nothing;
  return null;
end;
$$;
revoke execute on function private.business_audit_clients_list_files() from public, anon, authenticated, service_role;
create trigger business_audit_clients_list_files after delete on public.clients referencing old table as gone
  for each statement execute function private.business_audit_clients_list_files();

-- The nightly pass: the 13-month expiry, then the orphans. Returns how many objects it listed.
create function private.business_audit_retention() returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_count int;
  v_orphans int;
begin
  -- RETENTION_MONTHS (spec §9): a screenshot's path and a quote older than 13 months go, and the file it named is listed; the row, its
  -- date and its finding stay
  with expired as (
    select e.id, e.client_id, e.storage_path from public.business_audit_evidence e
    where e.captured_at < now() - interval '13 months' and (e.storage_path is not null or e.quote is not null)
      and not exists (select 1 from public.clients c where c.id = e.client_id and c.deleted_at is not null)
    for update
  ), cleared as (
    update public.business_audit_evidence e set storage_path = null, quote = null from expired x where e.id = x.id
    returning x.client_id, x.storage_path
  )
  insert into private.audit_evidence_removals (storage_path, client_id)
  select c.storage_path, c.client_id from cleared c
  where exists (select 1 from storage.objects o where o.bucket_id = 'audit-evidence' and o.name = c.storage_path)
  on conflict (storage_path) do nothing;
  get diagnostics v_count = row_count;
  -- the orphans: no evidence row names the object, and its audit is gone or it is more than a day old [A]
  insert into private.audit_evidence_removals (storage_path, client_id)
  select o.name, split_part(o.name, '/', 1)::bigint
  from storage.objects o
  where o.bucket_id = 'audit-evidence'
    and o.name ~ '^[1-9][0-9]{0,17}/[1-9][0-9]{0,17}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpe?g|webp)$'
    and not exists (select 1 from public.business_audit_evidence e where e.storage_path = o.name)
    and not exists (select 1 from public.clients c where c.id = split_part(o.name, '/', 1)::bigint and c.deleted_at is not null)
    and (o.created_at < now() - interval '1 day'
         or not exists (select 1 from public.business_audits a
                        where a.client_id = split_part(o.name, '/', 1)::bigint and a.id = split_part(o.name, '/', 2)::bigint))
  on conflict (storage_path) do nothing;
  get diagnostics v_orphans = row_count;
  return v_count + v_orphans;
end;
$$;
revoke execute on function private.business_audit_retention() from public, anon, authenticated, service_role;

-- Up to p_limit (at most 1000) objects to remove, every client's, by client: the worker's second cross-client call beside
-- business_audit_claim (Ruling EN367; pinned in tests/unit/admin-client-guard.test.ts). A path an evidence row names again is never listed,
-- nor one of a client in Deleted (it may be restored).
create function public.business_audit_removals_due(p_limit int) returns table (client_id bigint, storage_path text)
language sql stable security definer set search_path = ''
as $$
  select r.client_id, r.storage_path
  from private.audit_evidence_removals r
  where not exists (select 1 from public.business_audit_evidence e where e.storage_path = r.storage_path)
    and not exists (select 1 from public.clients c where c.id = r.client_id and c.deleted_at is not null)
  order by r.client_id, r.storage_path
  limit least(greatest(p_limit, 0), 1000);
$$;

-- After the Storage API removed them: drops this client's listed paths among p_paths whose object is gone, and returns how many.
create function public.business_audit_removals_done(p_client_id bigint, p_paths text[]) returns int
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_count int;
begin
  delete from private.audit_evidence_removals r
  where r.client_id = p_client_id and r.storage_path = any (p_paths)
    and not exists (select 1 from storage.objects o where o.bucket_id = 'audit-evidence' and o.name = r.storage_path);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke execute on function public.business_audit_removals_due(int), public.business_audit_removals_done(bigint, text[]) from public, anon, authenticated;
grant execute on function public.business_audit_removals_due(int), public.business_audit_removals_done(bigint, text[]) to service_role;

-- once, at deploy: the backlog (the files of audits deleted before this migration)
select private.business_audit_retention();

-- Scheduling a name that exists replaces its schedule, so this can be applied again safely.
select cron.schedule('audit-evidence-retention', '5 3 * * *', 'select private.business_audit_retention()');
