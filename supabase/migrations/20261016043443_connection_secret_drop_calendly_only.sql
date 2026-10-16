-- Task 92-1 fix round 4 (re-review 2 R2-m1): public.connection_secret_drop took any name connection_secret_name_check takes, so a
-- "Webhooks in" endpoint's secret (conn_hook_<id>, which no connection row ever names) could be deleted while the endpoint is live. It
-- exists only for a Calendly connect whose row was disconnected while Calendly answered, so it now takes exactly that client's Calendly
-- token name (conn_calendly_<client>) and refuses anything else with 22023. Re-created from its newest body
-- (20261016033709_webhook_alert_kinds.sql); only the name check changes; grants restated as they were.

create or replace function public.connection_secret_drop(p_client_id bigint, p_name text) returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.connection_secret_name_check(p_client_id, p_name);
  if p_name is distinct from 'conn_calendly_' || p_client_id then
    raise exception 'not a connection secret this function drops' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('connection_secret_store:' || p_name, 0)); -- one writer per name, as the store
  delete from vault.secrets s where s.name = p_name and not exists (select 1 from public.connections c where c.vault_secret_name = p_name);
  return found;
end;
$$;
revoke execute on function public.connection_secret_drop(bigint, text) from public, anon, authenticated;
grant execute on function public.connection_secret_drop(bigint, text) to service_role;
