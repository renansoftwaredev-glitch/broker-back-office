-- ghl_connection_save: review round 1 of sync_infra (the first migration stays as committed).
--
-- 1. The token and the connection are saved in one function, so one transaction: ghl_token_store (Vault only) is
--    replaced by ghl_connection_save, which writes the Vault secret AND the ghl_connections row. A failure in either
--    leaves neither half written (the action used to store the token, then upsert the row in a second call).
-- 2. claim_sync_job returns `setof public.sync_jobs`: nothing to claim is an empty result, not a row of nulls.
--    (This text also replaces the comment on claim_sync_job in sync_infra, which said the worker could renew its lock
--    by claiming again. It cannot: a job whose lock is held is skipped.)
--
-- Same rules as before: security definer, empty search_path, schema-qualified names, execute for service_role only.
-- Errors the server code tells apart by SQLSTATE: CR003 the client does not exist, 22023 the token or location id is empty.

-- ---------------------------------------------------------------- 1. save token and connection together

drop function public.ghl_token_store(bigint, text);

create function public.ghl_connection_save(p_client_id bigint, p_location_id text, p_token text) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := 'ghl_token_' || p_client_id;
  v_id uuid;
begin
  if p_token is null or btrim(p_token) = '' then
    raise exception 'token is empty' using errcode = '22023';
  end if;
  if p_location_id is null or btrim(p_location_id) = '' then
    raise exception 'location id is empty' using errcode = '22023';
  end if;
  if not exists (select 1 from public.clients where id = p_client_id) then
    raise exception 'client not found' using errcode = 'CR003';
  end if;

  -- One writer per client: two saves at once must not both create the secret (its name is unique).
  perform pg_advisory_xact_lock(hashtextextended('ghl_connection_save:' || p_client_id, 0));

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

-- ---------------------------------------------------------------- 2. claim: zero or one row

drop function public.claim_sync_job();

-- The next job to run: the lowest id (the oldest; created_at is writable by members, the id is not) among the jobs
-- that are queued or running, whose lock is free or has run out, and whose client's GHL connection is 'connected'.
-- `for update skip locked` lets two workers claim different jobs and never the same one. The claim marks the job
-- running, keeps the first started_at, and locks it for 90 seconds. The job is the worker's until the lock runs out:
-- claiming again skips it, so a worker that needs longer extends its own lock (update locked_until), and one that
-- is done releases it (locked_until = null). A worker that dies just lets the lock run out; the next claim picks the
-- job up and the worker continues from the cursor saved with the job.
-- Returns no row when there is nothing to run.
create function public.claim_sync_job() returns setof public.sync_jobs
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.sync_jobs;
begin
  select j.* into v_job
  from public.sync_jobs j
  join public.ghl_connections c on c.client_id = j.client_id and c.status = 'connected'
  where j.status in ('queued', 'running')
    and (j.locked_until is null or j.locked_until < now())
  order by j.id
  limit 1
  for update of j skip locked;

  if not found then
    return;
  end if;

  update public.sync_jobs
  set status = 'running',
      started_at = coalesce(started_at, now()),
      locked_until = now() + interval '90 seconds'
  where id = v_job.id
  returning * into v_job;
  return next v_job;
end;
$$;

revoke execute on function public.claim_sync_job() from public, anon, authenticated;
grant execute on function public.claim_sync_job() to service_role;
