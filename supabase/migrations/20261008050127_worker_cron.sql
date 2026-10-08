-- worker_cron (Task 17): calls the sync worker (POST /api/worker) every minute.
--
-- pg_cron runs the job; pg_net sends the HTTP request. The worker's address and shared secret are read from Supabase Vault at
-- the moment of the call, from two secrets that each environment creates itself (see the README):
--   worker_url     the full address, for example https://app.example.com/api/worker
--   worker_secret  the same value as the WORKER_SECRET environment variable of the app
-- When either secret is missing or empty the call does nothing: no request and no error, so an environment that has no worker
-- (a fresh local database) does not fill cron.job_run_details with failures.

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- Returns the pg_net request id, or null when nothing was called. pg_net sends the request after the transaction commits.
-- The timeout is long on purpose: a worker run takes up to 45 seconds, and the connection must stay open for it.
create function private.call_sync_worker() returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
begin
  select d.decrypted_secret into v_url from vault.decrypted_secrets d where d.name = 'worker_url';
  select d.decrypted_secret into v_secret from vault.decrypted_secrets d where d.name = 'worker_secret';
  if btrim(coalesce(v_url, '')) = '' or btrim(coalesce(v_secret, '')) = '' then
    return null;
  end if;
  return net.http_post(
    url := btrim(v_url),
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || btrim(v_secret)),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000);
end;
$$;

revoke execute on function private.call_sync_worker() from public, anon, authenticated, service_role;

-- Scheduling a name that exists replaces its schedule, so this migration can be applied again safely.
select cron.schedule('sync-worker', '* * * * *', 'select private.call_sync_worker()');
