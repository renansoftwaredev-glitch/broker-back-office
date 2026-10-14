-- Engine Task 26: Disconnect for every connection (EN28 16). connection_disconnect was built by Task 27 to this task's interface (EN99);
-- this re-creates it from its only body (20261013022932_twilio_own_account.sql), grants restated, with one change (Task 27 review M9):
--  * A connected Stripe account is told first. disconnectProvider calls Stripe's POST /oauth/deauthorize, then (service role, after the
--    owner or admin check) marks the row invalid with STRIPE_DISCONNECTING, then calls this function. A member calling this function
--    directly cannot skip Stripe: a stripe row still 'connected' with an account raises PY003. A row Stripe already stopped (invalid) or a
--    connect that never finished (pending, no account) goes at once.
-- Any other provider's row goes whatever its status (a pending row too, with its saved secret: Task 20's carry).

create or replace function public.connection_disconnect(p_client_id bigint, p_provider text) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_id bigint;
begin
  perform private.require_client_admin(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  if p_provider = 'stripe' and exists (select 1 from public.connections c
                                       where c.client_id = p_client_id and c.provider = 'stripe' and c.status = 'connected' and c.account_ref is not null) then
    raise exception 'Disconnect Stripe from its card, so Stripe is told first.' using errcode = 'PY003';
  end if;
  -- the delete triggers remove the Vault secret (and, for Twilio, the numbers and the account ids) in this transaction
  delete from public.connections c where c.client_id = p_client_id and c.provider = p_provider returning c.id into v_id;
  if v_id is null then
    return false;
  end if;
  perform private.audit(c.agency_id, c.id, 'connection.disconnected', 'connection', v_id::text, null,
                        jsonb_build_object('provider', p_provider), (select auth.uid()))
  from public.clients c
  where c.id = p_client_id;
  return true;
end;
$$;
revoke execute on function public.connection_disconnect(bigint, text) from public, anon, service_role;
grant execute on function public.connection_disconnect(bigint, text) to authenticated;
