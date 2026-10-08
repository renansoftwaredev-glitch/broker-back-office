-- ghl_location_unique (final review I1, ruling 47): a GHL location belongs to one client, and changing a client's location
-- starts its GHL mapping over. Earlier migrations stay as committed.
--
-- 1. A unique index on ghl_connections(ghl_location_id): two clients can no longer be connected to the same GHL sub-account,
--    so one client's contacts can never be pushed into another client's GHL. ghl_connection_save raises 23505 for a location
--    another client has; saveGhlConnection turns it into "This GHL location is already connected to another client".
-- 2. ghl_connection_save: when the location differs from the one the client is connected to, the client's sync_map rows (the
--    GHL ids of the old sub-account) are deleted in the same transaction, so the next export or import starts from scratch in
--    the new sub-account. Nothing is deleted in either sub-account. While a sync job of the client is queued or running the
--    location cannot change (CR004): the job would carry on with a cursor that belongs to the old mapping. The client row is
--    locked first (for no key update: inserts that reference the client are not blocked), which also serialises two saves for
--    one client, so the advisory lock is gone; a client deleted at the same moment is CR003 rather than a foreign-key error.
--
-- Same rules as before: security definer, empty search_path, schema-qualified names, execute for service_role only.
-- Errors the server code tells apart by SQLSTATE: CR003 the client does not exist, CR004 a sync job is queued or running,
-- 22023 the token or location id is empty, 23505 the location is connected to another client.

create unique index ghl_connections_location_idx on public.ghl_connections (ghl_location_id);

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

  -- One writer per client, and the client cannot be deleted halfway through.
  perform 1 from public.clients where id = p_client_id for no key update;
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
