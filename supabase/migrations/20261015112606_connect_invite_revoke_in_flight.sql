-- Automation engine Task 69, re-review 1 N1: "Cancel the invite" also holds while the client's try is in flight (its state taken, so the
-- invite is marked used, with no account noted yet). Without it the Cancel changed nothing, and connect_invite_reopen (which refuses a
-- cancelled invite) opened the link again after a failed try. Earlier migrations are not edited.

-- As 20261015091446_connect_invites.sql, plus: an invite used with no account noted can be cancelled too.
create or replace function public.connect_invite_revoke(p_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_client bigint := (select i.client_id from public.connect_invites i where i.id = p_id);
  v_provider text;
begin
  perform private.require_client_admin(v_client);
  if (select auth.jwt() ->> 'aal') is distinct from 'aal2' then
    raise exception 'MFA required' using errcode = '42501';
  end if;
  update public.connect_invites i set revoked_at = now()
  where i.id = p_id and (i.used_at is null or i.account_ref is null) and i.revoked_at is null
  returning i.provider into v_provider;
  if v_provider is not null then
    perform private.audit(c.agency_id, c.id, 'connection.invite_revoked', 'connect_invite', p_id::text, null,
                          jsonb_build_object('provider', v_provider), (select auth.uid()))
    from public.clients c where c.id = v_client;
  end if;
end;
$$;

revoke execute on function public.connect_invite_revoke(bigint) from public, anon;
grant execute on function public.connect_invite_revoke(bigint) to authenticated;
