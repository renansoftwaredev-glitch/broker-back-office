-- Engine Task 92-11 (C72, C115): vault files no longer needed leave Storage.
--  * private.vault_removals: the Storage objects to remove, each with its client. The database cannot remove a file (storage.protect_delete;
--    20261009164124_vault_dispose.sql), so it lists them here and the daily vault run (pg_cron's vault-dispose at 04:23 UTC calls
--    POST /api/vault/dispose; src/lib/vault/dispose.ts, removeListed) removes them through the Storage API with the service role, in
--    batches. vault_removals_due lists them (never a path a vault document still has); vault_removals_done, for one client, drops each
--    path whose object is gone. A path stays listed until its object is gone, so a run that stops part way is finished by the next.
--  * C115: when a client row is deleted (the nightly purge, private.purge_deleted_clients, deletes it and every row of it by cascade, the
--    vault's keys included), every object in its own folder of the vault bucket ('<client id>/<uuid>', the vault's path shape) is listed,
--    and the client in private.purged_clients with its agency. Once its last object is gone, client.files_removed is audited with the
--    count only (never a path or a file name). A follow-up step of the vault run, not of the purge: SQL cannot call the Storage API.
--  * C72: private.signing_written_sweep(), nightly at 04:11 UTC as signing-written-sweep (after the purge, before the vault run): a file
--    rendered from a written template (signing_written_files) that no template has any more and that no request, signer or other record
--    points at is deleted (its key goes with the row; the vault's delete guard logs the disposal, by the system) and its object listed.
--    Each delete is checked by the foreign keys in a subtransaction of its own: a file something began to point at since the listing stays.

create table private.vault_removals (
  storage_path text primary key,
  client_id bigint not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint vault_removals_path_check check (storage_path ~ '^[1-9][0-9]*/[0-9a-f-]{36}$' and split_part(storage_path, '/', 1) = client_id::text)
);
create index vault_removals_client_idx on private.vault_removals (client_id, storage_path);
create trigger set_updated_at before update on private.vault_removals for each row execute function private.set_updated_at();
alter table private.vault_removals enable row level security; -- no policy: closed even if a grant ever slips
revoke all on private.vault_removals from public, anon, authenticated, service_role;

-- A deleted client whose vault objects are listed for removal: its agency (for the audit) and how many are gone so far.
create table private.purged_clients (
  client_id bigint primary key,
  agency_id bigint not null,
  removed int not null default 0 check (removed >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger set_updated_at before update on private.purged_clients for each row execute function private.set_updated_at();
alter table private.purged_clients enable row level security;
revoke all on private.purged_clients from public, anon, authenticated, service_role;

-- C115: once per delete statement, every object in each deleted client's own folder. 'like <id>/%' never reaches another folder (an id
-- is digits only, and the slash ends it), and the name must have the vault's path shape.
-- ponytail: a pattern from a column cannot use the name index, so each delete statement scans the vault's objects once (the purge deletes
-- one client a statement); a range on name collate "C" ('<id>/' to '<id>0') if the bucket grows into the millions.
create function private.clients_list_files() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into private.vault_removals (storage_path, client_id)
  select o.name, g.id
  from gone g
  join storage.objects o on o.bucket_id = 'vault' and o.name like g.id::text || '/%'
  where o.name ~ ('^' || g.id::text || '/[0-9a-f-]{36}$')
  on conflict (storage_path) do nothing;
  insert into private.purged_clients (client_id, agency_id)
  select g.id, g.agency_id from gone g where exists (select 1 from private.vault_removals r where r.client_id = g.id)
  on conflict (client_id) do nothing;
  return null;
end;
$$;
revoke execute on function private.clients_list_files() from public, anon, authenticated, service_role;
create trigger clients_list_files after delete on public.clients referencing old table as gone
  for each statement execute function private.clients_list_files();

-- C72: the nightly sweep. Returns how many files it deleted.
-- ponytail: at most 1000 a night; the rest wait for the next night.
create function private.signing_written_sweep() returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v record;
  v_count int := 0;
begin
  for v in
    select d.client_id, d.id, d.storage_path
    from public.signing_written_files w
    join public.vault_documents d on d.client_id = w.client_id and d.id = w.document_id
    where not d.legal_hold
      -- what points at a contract file; every foreign key that refuses a delete is checked again by the delete itself
      and not exists (select 1 from public.signing_templates t where t.client_id = d.client_id and t.document_id = d.id)
      and not exists (select 1 from public.signing_requests r where r.client_id = d.client_id and d.id in (r.original_document_id, r.signed_document_id))
      -- these would not refuse it (on delete set null, or no foreign key); a lender agreement's file is never a contract (lender_agreement_retain)
      and not exists (select 1 from public.document_requests x where x.client_id = d.client_id and x.vault_document_id = d.id)
      and not exists (select 1 from public.registrations x where x.client_id = d.client_id and x.vault_document_id = d.id)
      and not exists (select 1 from public.submissions x where x.client_id = d.client_id and d.id = any (x.document_ids))
    order by d.id
    limit 1000
  loop
    begin
      delete from public.vault_documents d where d.id = v.id and d.client_id = v.client_id;
      if found then
        insert into private.vault_removals (storage_path, client_id) values (v.storage_path, v.client_id) on conflict (storage_path) do nothing;
        v_count := v_count + 1;
      end if;
    exception when foreign_key_violation or object_not_in_prerequisite_state or check_violation then
      null; -- something points at it now (23503), a legal hold was set (55000) or its path is not a vault path (23514): it stays, row, key and object
    end;
  end loop;
  return v_count;
end;
$$;
revoke execute on function private.signing_written_sweep() from public, anon, authenticated, service_role;

-- Up to p_limit (at most 1000) objects to remove, every client's, by client: the daily run's one unscoped listing besides
-- vault_dispose_due (ruling 54). A path a vault document still has is never listed.
create function public.vault_removals_due(p_limit int) returns table (client_id bigint, storage_path text)
language sql stable security definer set search_path = ''
as $$
  select r.client_id, r.storage_path
  from private.vault_removals r
  where not exists (select 1 from public.vault_documents d where d.storage_path = r.storage_path)
  order by r.client_id, r.storage_path
  limit least(greatest(p_limit, 0), 1000);
$$;

-- After the Storage API removed them: drops this client's listed paths among p_paths whose object is gone, and returns how many. A deleted
-- client's count grows; once none of its paths is left, client.files_removed is audited (the count only, by the system) and it is done.
create function public.vault_removals_done(p_client_id bigint, p_paths text[]) returns int
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_count int;
  v_purged private.purged_clients;
begin
  delete from private.vault_removals r
  where r.client_id = p_client_id and r.storage_path = any (p_paths)
    and not exists (select 1 from storage.objects o where o.bucket_id = 'vault' and o.name = r.storage_path);
  get diagnostics v_count = row_count;
  update private.purged_clients p set removed = p.removed + v_count where p.client_id = p_client_id returning * into v_purged;
  if found and not exists (select 1 from private.vault_removals r where r.client_id = p_client_id) then
    if exists (select 1 from public.agencies a where a.id = v_purged.agency_id) then -- a deleted agency took its audit log with it
      perform private.audit(v_purged.agency_id, p_client_id, 'client.files_removed', 'client', p_client_id::text, null,
                            jsonb_build_object('files', v_purged.removed), null);
    end if;
    delete from private.purged_clients p where p.client_id = p_client_id;
  end if;
  return v_count;
end;
$$;

revoke execute on function public.vault_removals_due(int), public.vault_removals_done(bigint, text[]) from public, anon, authenticated;
grant execute on function public.vault_removals_due(int), public.vault_removals_done(bigint, text[]) to service_role;

-- Scheduling a name that exists replaces its schedule, so this can be applied again safely.
select cron.schedule('signing-written-sweep', '11 4 * * *', 'select private.signing_written_sweep()');
