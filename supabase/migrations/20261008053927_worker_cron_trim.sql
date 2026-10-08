-- worker_cron_trim (Task 17, fix round 1): private.call_sync_worker trims the Vault values the way the route trims WORKER_SECRET.
--
-- worker_cron removed spaces around worker_url and worker_secret (btrim with its default, which is spaces only). A secret that was
-- pasted with a line break at its end (the usual way a value gets one) was sent with the break in the Authorization header and in
-- the address, where pg_net refuses it. The route trims all white space from WORKER_SECRET, so the two must trim the same way.
-- Everything else is as it was: the function does nothing when either secret is missing or empty, and nobody but the cron job
-- (which runs as the database owner) can call it.

create or replace function private.call_sync_worker() returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
begin
  select btrim(d.decrypted_secret, E' \t\r\n') into v_url from vault.decrypted_secrets d where d.name = 'worker_url';
  select btrim(d.decrypted_secret, E' \t\r\n') into v_secret from vault.decrypted_secrets d where d.name = 'worker_secret';
  if coalesce(v_url, '') = '' or coalesce(v_secret, '') = '' then
    return null;
  end if;
  return net.http_post(
    url := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000);
end;
$$;

revoke execute on function private.call_sync_worker() from public, anon, authenticated, service_role;
