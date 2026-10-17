-- Engine Task 92-11 fix round 1 (review M-1, Ruling EN307): the orphan pass. A vault object whose client folder has no client row any more
-- (a client deleted before 20261017182834_vault_removals.sql reached the database, or a late upload to a client deleted outside the purge)
-- was never listed by the delete's trigger. private.vault_list_orphans() lists every such object in private.vault_removals, the same
-- idempotent list the daily vault run removes from (src/lib/vault/dispose.ts, removeListed). Scoped to the vault bucket and its path shape
-- '<client id>/<uuid>'; a folder whose client row exists is never listed (client ids are never reused, and an object reaches a folder
-- only through a vault row of that client, so a folder with no client row is one whose client is gone). An orphan has no agency on record,
-- so it gets no client.files_removed audit row. Run once here, at deploy, and nightly at 04:05 UTC as vault-orphans (after the purge,
-- before the 04:23 vault run). It reads storage.objects as postgres, which needs rolbypassrls (go-live §3), as the purge's listing does.

create function private.vault_list_orphans() returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_count int;
begin
  insert into private.vault_removals (storage_path, client_id)
  select o.name, split_part(o.name, '/', 1)::bigint
  from storage.objects o
  where o.bucket_id = 'vault' and o.name ~ '^[1-9][0-9]{0,17}/[0-9a-f-]{36}$'
    and not exists (select 1 from public.clients c where c.id = split_part(o.name, '/', 1)::bigint)
  on conflict (storage_path) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke execute on function private.vault_list_orphans() from public, anon, authenticated, service_role;

-- once, at deploy: the backlog
select private.vault_list_orphans();

-- Scheduling a name that exists replaces its schedule, so this can be applied again safely.
select cron.schedule('vault-orphans', '5 4 * * *', 'select private.vault_list_orphans()');
