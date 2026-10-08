-- ghl_connection_save: close the CR004 race (core CRM final review, parked item P4). Earlier migrations stay as committed.
--
-- 20261008062852_ghl_location_unique locked the client row `for no key update`. That does not conflict with the KEY SHARE lock a
-- sync_jobs insert takes on the client row (its foreign key), so this could happen:
--   1. ghl_connection_save sees that no job of the client is queued or running, and goes on to change the location;
--   2. at the same moment a job is queued (a sync_jobs insert, committed before the save ends);
--   3. the save clears sync_map and stores the new location, and the job runs against a mapping it was not queued for.
-- `for update` conflicts with KEY SHARE: a job insert that starts after the lock waits until the save has committed (the job is then
-- queued for the new location), and a save that starts while a job insert is in flight waits for it, then sees the job and refuses.
-- The `exists` check below is a new statement after the lock, so under READ COMMITTED it sees the job the lock waited for.
-- The cost: inserts that reference the client (contacts, jobs) wait for the duration of one save, which is a few milliseconds.
--
-- Only the lock mode changes. The function keeps its signature, so `create or replace` is enough, and the security settings and the
-- grants are restated as in the earlier versions: security definer, empty search_path, schema-qualified names, execute for service_role
-- only. Errors the server code tells apart by SQLSTATE: CR003 the client does not exist, CR004 a sync job is queued or running,
-- 22023 the token or location id is empty, 23505 the location is connected to another client.

create or replace function public.ghl_connection_save(p_client_id bigint, p_location_id text, p_token text) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := 'ghl_token_' || p_client_id;
  v_id uuid;
  v_old_location text;
begin
  if p_token is null or btrim(p_token) = '' then
    raise exception 'token is empty' using errcode = '22023';
  end if;
  if p_location_id is null or btrim(p_location_id) = '' then
    raise exception 'location id is empty' using errcode = '22023';
  end if;

  -- One writer per client, no job can be queued for the client while we decide (for update, not for no key update: see above),
  -- and the client cannot be deleted halfway through.
  perform 1 from public.clients where id = p_client_id for update;
  if not found then
    raise exception 'client not found' using errcode = 'CR003';
  end if;

  select c.ghl_location_id into v_old_location from public.ghl_connections c where c.client_id = p_client_id;
  if v_old_location is not null and v_old_location <> p_location_id then
    if exists (select 1 from public.sync_jobs j where j.client_id = p_client_id and j.status in ('queued', 'running')) then
      raise exception 'a sync job is queued or running' using errcode = 'CR004';
    end if;
    delete from public.sync_map m where m.client_id = p_client_id;
  end if;

  select s.id into v_id from vault.secrets s where s.name = v_name;
  if v_id is null then
    v_id := vault.create_secret(p_token, v_name, 'GHL private integration token');
  else
    perform vault.update_secret(v_id, p_token);
  end if;

  -- Saving a token is what makes a connection usable again, so the status goes back to connected.
  -- requests_today and requests_day are the worker's counters and stay as they are.
  insert into public.ghl_connections (client_id, ghl_location_id, auth_type, vault_secret_id, status, last_checked_at)
  values (p_client_id, p_location_id, 'pit', v_id, 'connected', now())
  on conflict (client_id) do update
  set ghl_location_id = excluded.ghl_location_id,
      auth_type = excluded.auth_type,
      vault_secret_id = excluded.vault_secret_id,
      status = excluded.status,
      last_checked_at = excluded.last_checked_at;
end;
$$;

revoke execute on function public.ghl_connection_save(bigint, text, text) from public, anon, authenticated;
grant execute on function public.ghl_connection_save(bigint, text, text) to service_role;
