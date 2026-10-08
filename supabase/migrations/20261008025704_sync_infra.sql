-- sync_infra (spec section 7): everything the GHL sync needs inside the database.
--
-- 1. sync_jobs insert policy: a member may only enqueue a clean job. The first policy let them choose cursor, locked_until,
--    started_at, finished_at, error and counts, so a job could be inserted pre-locked or positioned past the work
--    (deferred item from the RLS review).
-- 2. ghl_token_store / ghl_token_read: the GHL token lives in Supabase Vault as the secret `ghl_token_<client id>`.
--    Updating replaces that secret (vault.update_secret); there is never a second secret for a client.
-- 3. claim_sync_job: the worker takes the next job to run.
-- 4. A trigger deletes a client's Vault secret together with its ghl_connections row (a deleted client keeps no token).
--
-- The three functions are security definer and callable by service_role only. Every function in public must revoke
-- execute from public and anon itself (PUBLIC has it by default; rls.test.sql fails until it does).
--
-- Errors the server code tells apart by SQLSTATE, never by message text:
--   CR003  ghl_token_store: the client does not exist (CR001 and CR002 belong to move_opportunity)
--   22023  ghl_token_store: the token is empty

-- ---------------------------------------------------------------- 1. enqueue only clean jobs

drop policy sync_jobs_insert on public.sync_jobs;
create policy sync_jobs_insert on public.sync_jobs for insert to authenticated
  with check (
    status = 'queued'
    and created_by = (select auth.uid())
    and cursor is null
    and locked_until is null
    and started_at is null
    and finished_at is null
    and error is null
    and counts = '{}'::jsonb
    and client_id = any (array(select private.accessible_client_ids())));

-- ---------------------------------------------------------------- 2. token vault

create function public.ghl_token_store(p_client_id bigint, p_token text) returns uuid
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
  if not exists (select 1 from public.clients where id = p_client_id) then
    raise exception 'client not found' using errcode = 'CR003';
  end if;

  -- One writer per client: two saves at once must not both create the secret (its name is unique).
  perform pg_advisory_xact_lock(hashtextextended('ghl_token_store:' || p_client_id, 0));

  select s.id into v_id from vault.secrets s where s.name = v_name;
  if v_id is null then
    v_id := vault.create_secret(p_token, v_name, 'GHL private integration token');
  else
    perform vault.update_secret(v_id, p_token);
  end if;
  return v_id;
end;
$$;

-- The stored token, or null when the client has none.
create function public.ghl_token_read(p_client_id bigint) returns text
language sql
stable
security definer
set search_path = ''
as $$
  select d.decrypted_secret from vault.decrypted_secrets d where d.name = 'ghl_token_' || p_client_id;
$$;

create function private.delete_ghl_secret() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from vault.secrets where name = 'ghl_token_' || old.client_id;
  return old;
end;
$$;
revoke execute on function private.delete_ghl_secret() from public, anon, authenticated;

create trigger delete_ghl_secret after delete on public.ghl_connections
  for each row execute function private.delete_ghl_secret();

-- ---------------------------------------------------------------- 3. claim a job

-- The next job to run: the lowest id (the oldest; created_at is writable, the id is not) among the jobs that are
-- queued or running and whose lock is free or has run out, and whose client's GHL connection is 'connected'.
-- `for update skip locked` lets two workers claim different jobs and never the same one. The claim marks the job
-- running, keeps the first started_at, and locks it for 90 seconds; the worker renews the lock by claiming again
-- or lets it run out when it dies, and then the job is picked up from its saved cursor.
-- Returns null when there is nothing to run. (Through PostgREST that arrives as a row whose columns are all null.)
create function public.claim_sync_job() returns public.sync_jobs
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
    return null;
  end if;

  update public.sync_jobs
  set status = 'running',
      started_at = coalesce(started_at, now()),
      locked_until = now() + interval '90 seconds'
  where id = v_job.id
  returning * into v_job;
  return v_job;
end;
$$;

-- ---------------------------------------------------------------- grants

revoke execute on function public.ghl_token_store(bigint, text) from public, anon, authenticated;
revoke execute on function public.ghl_token_read(bigint) from public, anon, authenticated;
revoke execute on function public.claim_sync_job() from public, anon, authenticated;
grant execute on function public.ghl_token_store(bigint, text) to service_role;
grant execute on function public.ghl_token_read(bigint) to service_role;
grant execute on function public.claim_sync_job() to service_role;
