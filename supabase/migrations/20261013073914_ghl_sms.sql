-- Automation engine Task 70: texting through the client's own connected GoHighLevel account.
--  * ghl_a2p_confirm: no GoHighLevel API reads a location's texting registration (task-70-verify.md row 26, EN134), so an owner or admin
--    confirms by hand that the client's own GoHighLevel location shows its own approved campaign and that the sending number shows
--    "A2P Verified" (row 28). Trifecta's own approval never counts (EN28 13). Owners and admins after MFA (staff CR007); only for a client
--    whose sending settings text through GoHighLevel (22023 otherwise), so a Twilio client's gate 5 is never taken by a stray confirm.
--    Sets a2p_status approved or not_started with a2p_provider 'ghl', and audits messaging.ghl_a2p_confirmed with the member as actor.
--  * Nothing else: the GoHighLevel texting connection is a connections row (provider 'ghl', no Vault secret of its own: the core sync token
--    is read through ghl_token_read), turned off through connection_disconnect (Task 27), audited by the connections triggers (Task 20).

create function public.ghl_a2p_confirm(p_client_id bigint, p_approved boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_status text := case when p_approved then 'approved' else 'not_started' end;
begin
  perform private.require_client_admin(p_client_id);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  if p_approved is null then
    raise exception 'say whether the campaign is approved' using errcode = '22023';
  end if;
  update public.messaging_settings s set a2p_status = v_status, a2p_provider = 'ghl'
  where s.client_id = p_client_id and s.sms_provider = 'ghl';
  if not found then
    raise exception 'GoHighLevel texting is not chosen for this client' using errcode = '22023';
  end if;
  perform private.audit(c.agency_id, c.id, 'messaging.ghl_a2p_confirmed', 'client', c.id::text, null,
                        jsonb_build_object('approved', p_approved), (select auth.uid()))
  from public.clients c
  where c.id = p_client_id;
end;
$$;
revoke execute on function public.ghl_a2p_confirm(bigint, boolean) from public, anon, authenticated, service_role;
grant execute on function public.ghl_a2p_confirm(bigint, boolean) to authenticated;
